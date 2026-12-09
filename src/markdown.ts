import { parseYaml, stringifyYaml } from "obsidian";
import { DETAIL_FIELDS, Details, EVENT_PARTS, EVENT_TYPES, LifeEvent } from "./fields";
import { safePosition } from "./image";
import { slugify, uniqueId } from "./service";
import { FamilyTreeFile, Gender, normalizeTree, Person, SpouseRelation, SpouseStatus, TreeGroup } from "./types";

/**
 * The tree note format. Plain Markdown that reads fine without the plugin:
 *
 *   ---
 *   family-tree: 1
 *   groups:
 *     - id: tudors
 *       name: Tudors
 *       color: "#e5484d"
 *   ---
 *
 *   ## Henry VIII
 *   - id: henry-viii
 *   - gender: male
 *   - born: 1491
 *   - died: 1547
 *   - parents: [[#Henry VII]], [[#Elizabeth of York]]
 *   - adoptive parent: [[#Elizabeth of York]], 1492   (or "foster parent"; the date is optional)
 *   - spouse: [[#Catherine of Aragon]], divorced, from 1509, to 1533
 *   - groups: Tudors
 *   - note: [[Henry VIII]]
 *   - photo: ![[henry-viii.jpg]]
 *   - occupation: king            (and the other fields listed in fields.ts)
 *   - event: Residence
 *     - date: 1515
 *     - place: Hampton Court
 *   - sources: [[birth-record.pdf]], https://example.org/census
 *
 *   Anything else written here is the person's own notes and is kept as-is.
 *
 * The property list ends at the first blank line or non-list line. Lines the
 * plugin doesn't understand stay in the list as written. Parents, spouses and
 * groups may also be written as an indented list under their key. A line that
 * cannot be used (a repeat, for example) is renamed "duplicate …", "ignored …"
 * or "unused …", so it stays visible without ever taking effect.
 *
 * One "## Heading" per person. The `id` line is what other people point to;
 * links use the heading so they are clickable in Obsidian.
 *
 * A person can instead have their own note. The tree then only links to it,
 * in its properties (`person-notes: ["[[People/Ann]]"]`), and relatives point
 * to the note (`[[People/Ann]]`). The person note is the only copy of that
 * person's information, as properties, with their story as the note's text:
 *
 *   ---
 *   family-tree-id: ann
 *   tree: "[[Family Trees/Tudors]]"
 *   name: Ann
 *   born: "1501"
 *   parents:
 *     - "[[Family Trees/Tudors#Henry VII]]"
 *   spouses:                       (whole links, so Obsidian shows them as links; the
 *     - "[[People/Bob|Bob (divorced, from 1520)]]"     details are the display text)
 *   adoptive parents:
 *     - "[[People/Cy|Cy (1502)]]"  (the date of the adoption)
 *   events:
 *     - "Residence · date: 1520 · place: Kent"
 *   children:                      (a mirror for linking back; rewritten on every save)
 *     - "[[Family Trees/Tudors#Cy]]"
 *   ---
 *
 *   Ann's story.
 */

export const TREE_KEY = "family-tree";
export const FORMAT_VERSION = 1;
/** Tree property listing the people who have their own note. */
export const NOTES_KEY = "person-notes";
/** Person-note property holding the person's id; it also marks the note as a person note. */
export const PERSON_KEY = "family-tree-id";

/** Where a tree's person notes live; the store reads them and the reader resolves links against them. */
export interface PersonNoteInput {
  /** The link as written in the tree's properties, without brackets. */
  link: string;
  /** The note's path, or null when the link leads nowhere. */
  path: string | null;
  /** The note's text, or null when it could not be read. */
  text: string | null;
}

export interface WriteOptions {
  /** Link text for the tree note itself, used by person notes to link back. */
  treeLink?: string;
  /** Link text for a note path; the default is the path without ".md". */
  linkTo?: (path: string) => string;
}

const STATUSES: SpouseStatus[] = ["married", "divorced", "widowed", "partner", "engaged"];
const GENDER_IN: Record<string, Gender> = { m: "M", male: "M", man: "M", f: "F", female: "F", woman: "F", x: "X", other: "X" };
const GENDER_OUT: Record<Gender, string> = { M: "male", F: "female", X: "other" };

/** Every key the plugin reads, mapped to its main name. */
const KEYS: Record<string, string> = {
  id: "id", name: "name", gender: "gender", born: "born", birth: "born", died: "died", death: "died",
  parents: "parents", parent: "parents", "adoptive parent": "adoptive parent", "foster parent": "foster parent", spouse: "spouse", spouses: "spouse",groups: "groups", group: "groups", sources: "sources", source: "sources",
  note: "note", color: "color", "color-slot": "color-slot", photo: "photo", image: "photo",
  "photo-position": "photo-position", "photo-zoom": "photo-zoom", "photo-whole": "photo-whole",
  event: "event", events: "event",
  "adoptive parents": "adoptive parent", "foster parents": "foster parent",
};
for (const field of DETAIL_FIELDS) {
  for (const word of [field.key, ...("aliases" in field ? field.aliases : [])]) KEYS[word] = field.key;
}
/** Properties of trees and person notes that are not person details, but still taken. */
const RESERVED = new Set([TREE_KEY, NOTES_KEY, PERSON_KEY, "tree", "children", "spouse details", "parent details", "tags", "tag", "aliases", "alias", "cssclasses", "cssclass", "custom-fields"]);

/** True for a property name Chronicle (or Obsidian) already gives a meaning, in any capitals. */
export function isKnownKey(name: string): boolean {
  const lower = name.trim().toLowerCase();
  return lower in KEYS || RESERVED.has(lower);
}

/** Keys that may hold several values, on several lines. Every other key holds one. */
const LISTS = new Set(["parents", "adoptive parent", "foster parent", "spouse", "groups", "sources"]);
/** Keys for parents who are not biological, by kind. */
const PARENT_LINK_KEYS = { "adoptive parent": "adoptive", "foster parent": "foster" } as const;

/** What a single value must look like to be understood. Keys not listed accept any text. */
const VALID: Record<string, (value: string) => boolean> = {
  gender: (v) => v.toLowerCase() in GENDER_IN,
  "color-slot": (v) => parseSlot(v) !== undefined,
  "photo-position": (v) => safePosition(v) === v,
  "photo-zoom": (v) => Number.isFinite(Number(v)),
  "photo-whole": (v) => /^(yes|true|1|no|false|0)$/i.test(v),
};

/** "- key: value". Keys may use any language and contain spaces. */
const PROP = /^[-*+]\s+(\p{L}[\p{L}\p{M}\p{N}_ -]*?)\s*:(.*)$/u;
const BULLET = /^[-*+](\s+|$)/;
const LINK = /!?\[\[([^\]]+)\]\]/;
/** One source: a [[link]], a [markdown](link) or a web address. */
const SOURCE = String.raw`!?\[\[[^\]]+\]\]|!?\[[^\]]*\]\((?:[^()]|\([^()]*\))+\)|https?://[^\s,]+`;
/** A value made only of sources. Anything else is the user's own text and is left alone. */
const SOURCES = new RegExp(`^(?:${SOURCE})(?:\\s*,\\s*(?:${SOURCE}))*$`);

// ---------------------------------------------------------------- reading

export function isTreeNote(text: string): boolean {
  const fm = splitFrontmatter(text).frontmatter;
  return !!fm && TREE_KEY in fm;
}

interface Section {
  heading: string;
  lines: string[];
  line: number;
}

/** Splits the note into the text before the first person and one "## " section per person. */
function splitSections(body: string, firstLine: number, warnings: string[]) {
  const lines = body.split("\n");
  const preamble: string[] = [];
  const sections: Section[] = [];
  let fenceEnd = -1;
  let unclosed = false;
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (i > fenceEnd) {
      const open = /^\s*(`{3,}(?=[^`]*$)|~{3,})/.exec(line);
      if (open) {
        const close = new RegExp(`^\\s*${open[1][0]}{${open[1].length},}\\s*$`);
        let end = i + 1;
        while (end < lines.length && !close.test(lines[end])) end++;
        // A block that is never closed is ignored, so it cannot swallow everyone below it.
        // After it, only a heading followed by an id line is taken as a person.
        if (end === lines.length) {
          warnings.push(`Line ${firstLine + i}: this code block is never closed.`);
          unclosed = true;
        } else fenceEnd = end;
      }
    }
    const h = i > fenceEnd ? /^##(?!#)\s+(.+?)(?:\s+#+)?\s*$/.exec(line) : null;
    if (h && (!unclosed || hasId(lines, i + 1))) sections.push({ heading: h[1].trim(), lines: [], line: firstLine + i });
    else if (sections.length) sections[sections.length - 1].lines.push(line);
    else preamble.push(line);
  }
  return { preamble, sections };
}

/** True when the list starting at `from` has an id line. */
function hasId(lines: string[], from: number): boolean {
  let i = from;
  while (i < lines.length && !lines[i].trim()) i++;
  for (; i < lines.length && lines[i].trim(); i++) if (/^\s*[-*+]\s+id\s*:/i.test(lines[i])) return true;
  return false;
}

/** Renames a list line ("- born: 1901" → "- duplicate born: 1901") so it is never read as a property again. */
function inert(label: string, line: string): string {
  return line.replace(/^(\s*[-*+]\s+)/, `$1${label} `);
}

interface Prop {
  key: string; // main name
  value: string;
  line: string; // as written
  children: string[]; // indented lines under it
}

/**
 * Reads the list at the top of a person's section. It ends at the first blank or
 * non-list line; what follows is the person's notes.
 */
function readProps(lines: string[]) {
  const props: Prop[] = [];
  const extra: string[] = [];
  let i = 0;
  while (i < lines.length && !lines[i].trim()) i++;
  const indentOf = (line: string) => line.length - line.trimStart().length;
  let base: number | undefined;
  let last: Prop | undefined;
  for (; i < lines.length && lines[i].trim(); i++) {
    const line = lines[i];
    const text = line.trimStart();
    if (base !== undefined && indentOf(line) > base) {
      if (last) last.children.push(line);
      else extra.push(line);
      continue;
    }
    if (!BULLET.test(text)) break;
    base ??= indentOf(line);
    const m = PROP.exec(text);
    const key = m ? KEYS[m[1].toLowerCase()] : undefined;
    last = key ? { key, value: m![2].trim(), line, children: [] } : undefined;
    if (last) props.push(last);
    else extra.push(line);
  }
  return { props, extra, body: trimBlankLines(lines.slice(i)).join("\n") };
}

/** "- event: Census" with "- date:", "- place:" and "- description:" indented under it. */
function readEvent(prop: Prop): LifeEvent {
  const known = EVENT_TYPES.find(([type]) => type.toLowerCase() === prop.value.toLowerCase());
  const event: LifeEvent = { type: known?.[0] ?? prop.value };
  const extra: string[] = [];
  const indentOf = (line: string) => line.length - line.trimStart().length;
  for (const line of prop.children) {
    const m = indentOf(line) <= indentOf(prop.children[0]) ? PROP.exec(line.trimStart()) : null;
    const part = EVENT_PARTS.find((p) => p === m?.[1].toLowerCase());
    const value = m?.[2].trim();
    if (!part || !value) extra.push(line);
    else if (event[part]) extra.push(inert("duplicate", line));
    else event[part] = value;
  }
  if (extra.length) event.extra = extra;
  return event;
}

export interface ReadOptions {
  /** True for a reference to a person of another tree; it is kept as written (without brackets). */
  isForeign?: (ref: string) => boolean;
}

export function parseTreeMarkdown(text: string, notes: PersonNoteInput[] = [], opts: ReadOptions = {}): FamilyTreeFile {
  const warnings: string[] = [];
  const { frontmatter, body } = splitFrontmatter(text);
  const fm = frontmatter ?? {};

  const { groups, unreadable } = readGroups(fm.groups);
  const meta: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(fm)) if (k !== TREE_KEY && k !== "groups" && k !== NOTES_KEY) meta[k] = v;
  if (unreadable !== undefined) {
    meta.groups = unreadable;
    warnings.push(`The "groups" property is not a list; it was left as written.`);
  }

  // line numbers for warnings
  const firstLine = normalizeText(text).split("\n").length - body.split("\n").length + 1;
  const { preamble, sections } = splitSections(body, firstLine, warnings);

  // first pass: properties, ids, headings
  interface Raw {
    person: Person;
    /** Empty for people in their own note: links to them use the note. */
    heading: string;
    /** Where the person is written, for warnings: "Line 12" or "Note People/Ann". */
    at: string;
    refs: Prop[];
  }
  interface Entry {
    heading: string;
    at: string;
    props: Prop[];
    extra: string[];
    body: string;
    note?: { link: string; path: string; meta: Record<string, unknown> };
  }
  const read: Entry[] = sections.map((sec) => ({ heading: sec.heading, at: `Line ${sec.line}`, ...readProps(sec.lines) }));

  // people in their own notes, in the order the tree lists them
  const unloadedNotes: string[] = [];
  // the first note given for each link
  const noteFor = new Map<string, PersonNoteInput>();
  for (const n of notes) if (!noteFor.has(n.link)) noteFor.set(n.link, n);
  for (const link of personNoteLinks(text)) {
    const input = noteFor.get(link);
    const shown = `the note "${link}"`;
    if (!input?.path || input.text === null) {
      warnings.push(`${shown[0].toUpperCase()}${shown.slice(1)} was not found; the person in it is not shown, and the link is kept.`);
      unloadedNotes.push(link);
      continue;
    }
    const note = splitFrontmatter(input.text);
    if (note.broken) {
      warnings.push(`The properties of ${shown} are not valid YAML; the person in it is not shown until they are fixed.`);
      unloadedNotes.push(link);
      continue;
    }
    const at = `Note ${link}`;
    const { props, meta } = readNoteProps(note.frontmatter ?? {}, at, warnings);
    const basename = input.path.split("/").pop()!.replace(/\.md$/i, "");
    read.push({ heading: basename, at, props, extra: [], body: trimBlankLines(note.body.split("\n")).join("\n"), note: { link, path: input.path, meta } });
  }
  const idOf = (props: Prop[]) => props.find((p) => p.key === "id" && p.value)?.value;
  // ids written in the note are reserved first, so a new section can never take one over
  const written = new Set(read.map((r) => idOf(r.props)).filter((id): id is string => !!id));
  const raws: Raw[] = [];
  const takenP = new Set<string>();
  for (const { heading, at, props, extra, body: bodyText, note } of read) {
    if (!note && !props.length && !extra.length && written.size) {
      warnings.push(`${at}: "${heading}" has no details and was read as a person. For a heading inside someone's notes, use ###.`);
    }
    const single = new Map<string, string>();
    const used: Prop[] = [];
    const refs: Prop[] = [];
    const keep = (p: Prop, label?: string) => {
      extra.push(label ? inert(label, p.line) : p.line);
      for (const child of p.children) extra.push(child);
    };
    const details: Record<string, string[]> = {};
    const events: LifeEvent[] = [];
    for (const p of props) {
      if (p.key === "event") {
        if (p.value) events.push(readEvent(p));
        else keep(p);
        continue;
      }
      if (LISTS.has(p.key)) {
        const items = p.children.map((c) => c.trim().replace(BULLET, "").trim());
        // an indented list is only read when every item is clearly a value
        const isValue = (item: string, i: number) =>
          BULLET.test(p.children[i].trim()) &&
          (p.key === "groups" ? !!findGroupRef(groups, item) : p.key === "sources" ? SOURCES.test(item) : item.startsWith("[["));
        if (p.key === "sources" && (p.value ? !SOURCES.test(p.value) : !items.every(isValue))) {
          keep(p); // plain text such as "- source: parish register"
        } else if (p.value) {
          refs.push(p);
        } else if (items.length && items.every(isValue)) {
          // "- parents:" followed by an indented list
          for (const value of items) refs.push({ key: p.key, value, line: `- ${p.key}: ${value}`, children: [] });
        } else if (items.length) {
          warnings.push(`${at}: the list under ${p.key} was not understood; it was left as written.`);
          keep(p);
        }
        continue;
      }
      if (!p.value) {
        if (p.children.length) keep(p);
      } else if (VALID[p.key] && !VALID[p.key](p.value)) {
        warnings.push(`${at}: "${p.value}" is not a value the plugin understands for ${p.key}; the line was kept.`);
        keep(p);
      } else if (single.has(p.key)) {
        const repeat = single.get(p.key) === p.value;
        if (!repeat) warnings.push(`${at}: ${p.key} is written twice; "${single.get(p.key)}" is used.`);
        if (!repeat || p.children.length) keep(p, "duplicate");
      } else {
        single.set(p.key, p.value);
        used.push(p);
        if (p.children.length) details[p.key] = p.children;
      }
    }
    // photo settings mean nothing without a photo, and would be dropped on save
    if (!single.has("photo")) {
      for (const p of used) {
        if (!p.key.startsWith("photo-")) continue;
        single.delete(p.key);
        delete details[p.key];
        keep(p, "unused");
      }
    }
    const get = (key: string) => single.get(key);

    const idLine = get("id");
    const name = get("name") || stripIdSuffix(heading, idLine);
    const reserved = () => new Set([...written, ...takenP]);
    let id = idLine ?? uniqueId(slugify(name), reserved());
    if (takenP.has(id)) {
      const fresh = uniqueId(id, reserved());
      warnings.push(`${at}: id "${id}" is used twice; this one was read as "${fresh}".`);
      id = fresh;
    }
    takenP.add(id);

    const info: Details = {};
    for (const field of DETAIL_FIELDS) info[field.prop] = get(field.key);

    const person: Person = {
      ...info,
      events: events.length ? events : undefined,
      id,
      name,
      gender: GENDER_IN[(get("gender") ?? "").toLowerCase()],
      birth: get("born"),
      death: get("died"),
      note: unwrapLink(get("note")) || undefined,
      color: get("color"),
      colorSlot: parseSlot(get("color-slot")),
      image: parsePhoto(get("photo")),
      imagePosition: get("photo-position"),
      imageZoom: get("photo-zoom") ? Number(get("photo-zoom")) : undefined,
      showWholeImage: /^(yes|true|1)$/i.test(get("photo-whole") ?? "") || undefined,
      parents: [],
      spouses: [],
      body: bodyText || undefined,
      extra: extra.length ? extra : undefined,
      details: Object.keys(details).length ? details : undefined,
    };
    if (note) {
      person.file = note.path;
      person.note = note.link;
      if (Object.keys(note.meta).length) person.noteMeta = note.meta;
    }
    raws.push({ person, heading: note ? "" : heading, at, refs });
  }

  // second pass: resolve references (heading link → id → name)
  const byHeading = new Map<string, string[]>();
  const byNote = new Map<string, string | null>();
  for (const r of raws) {
    if (!r.person.file) continue;
    const path = r.person.file.replace(/\.md$/i, "").toLowerCase();
    byNote.set(path, r.person.id);
    const base = path.split("/").pop()!;
    if (base !== path) byNote.set(base, byNote.has(base) ? null : r.person.id); // null = ambiguous
  }
  for (const r of raws) {
    if (!r.heading) continue;
    const k = r.heading.toLowerCase();
    byHeading.set(k, [...(byHeading.get(k) ?? []), r.person.id]);
  }
  const byId = new Set(raws.map((r) => r.person.id));
  const byName = new Map<string, string | null>();
  for (const r of raws) {
    const k = r.person.name.toLowerCase();
    byName.set(k, byName.has(k) ? null : r.person.id); // null = ambiguous
  }
  const foreignRefs = new Set<string>();
  const resolve = (ref: string, where: string): string | undefined => {
    if (opts.isForeign?.(ref)) {
      const kept = ref.split("|")[0].trim();
      foreignRefs.add(kept);
      return kept;
    }
    // [[People/Ann]]: a person with their own note
    const noteRef = ref.split("|")[0].trim().replace(/\.md$/i, "").toLowerCase();
    if (!noteRef.includes("#") && byNote.get(noteRef)) return byNote.get(noteRef)!;
    const target = ref.replace(/^[^#]*#/, "").split("|")[0].trim();
    if (!target) return undefined;
    const slug = slugify(target);
    const headed = byHeading.get(target.toLowerCase());
    if (headed && headed.length > 1) warnings.push(`${where}: more than one person is headed "${target}"; the first is used.`);
    const hit =
      headed?.[0] ??
      (byId.has(target) ? target : undefined) ??
      byName.get(target.toLowerCase()) ??
      (byId.has(slug) ? slug : undefined) ?? // link to a heading that was renamed by hand
      idInParens(target, byId) ?? // "Name (id)" heading that was renamed by hand
      undefined;
    if (!hit) warnings.push(`${where}: no person called "${target}".`);
    return hit ?? target; // unresolved refs are kept so nothing written by hand is lost
  };
  // comma-separated; each item is a [[link]] or plain text (id or name)
  const split = (value: string): string[] =>
    value
      .split(/,(?![^[]*\]\])/)
      .map((item) => (LINK.exec(item)?.[1] ?? item).trim())
      .filter(Boolean);

  /** Spouse relations whose line didn't say a status ("married" is only the default). */
  const unstated = new Set<SpouseRelation>();
  for (const r of raws) {
    const person = r.person;
    const keep = (line: string) => void (person.extra = [...(person.extra ?? []), line]);
    const attach = (key: string, lines: string[]) => {
      if (!lines.length) return;
      const details = (person.details ??= {});
      details[key] = (details[key] ?? []).concat(lines);
    };
    for (const prop of r.refs) {
      const linkKind = PARENT_LINK_KEYS[prop.key as keyof typeof PARENT_LINK_KEYS];
      if (prop.key !== "spouse" && !linkKind) attach(prop.key, prop.children);
      if (linkKind) {
        const parsed = parseParentLink(prop.value);
        const id = parsed && resolve(parsed.ref, r.at);
        const same = id ? person.parentLinks?.find((l) => l.id === id) : undefined;
        if (!id) {
          keep(`- ignored ${prop.key}: ${prop.value}`);
        } else if (id === person.id) {
          warnings.push(`${r.at}: ${person.name} is listed as their own parent.`);
          keep(`- ignored ${prop.key}: ${prop.value}`);
          prop.children.forEach(keep);
        } else if (same) {
          warnings.push(`${r.at}: ${prop.key} is written twice for the same person; the first line is used.`);
          keep(`- duplicate ${prop.key}: ${prop.value}`);
          prop.children.forEach(keep);
        } else {
          if (!person.parents.includes(id)) person.parents.push(id);
          person.parentLinks = [...(person.parentLinks ?? []), { id, kind: linkKind, ...(parsed!.date ? { date: parsed!.date } : {}) }];
          attach(`${prop.key} ${id}`, prop.children);
        }
      } else if (prop.key === "parents") {
        for (const ref of split(prop.value)) {
          const id = resolve(ref, r.at);
          if (id === person.id) {
            warnings.push(`${r.at}: ${person.name} is listed as their own parent.`);
            keep(`- ignored parents: ${ref}`);
          } else if (id && !person.parents.includes(id)) person.parents.push(id);
        }
      } else if (prop.key === "spouse") {
        const parts = splitSpouses(prop.value);
        for (const [index, part] of parts.entries()) {
          const notes = index === parts.length - 1 ? prop.children : [];
          const parsed = parseSpouse(part, (ref) => resolve(ref, r.at));
          if (!parsed) continue;
          const { rel, stated } = parsed;
          if (rel.extra) warnings.push(`${r.at}: "${rel.extra.join(", ")}" is not a relationship status the plugin knows.`);
          const same = person.spouses.find((s) => s.id === rel.id);
          if (rel.id === person.id) {
            warnings.push(`${r.at}: ${person.name} is listed as their own spouse.`);
            keep(`- ignored spouse: ${part}`);
            notes.forEach(keep);
          } else if (!same) {
            person.spouses.push(rel);
            attach(`spouse ${rel.id}`, notes);
            if (!stated) unstated.add(rel);
          } else if (JSON.stringify(same) !== JSON.stringify(rel)) {
            warnings.push(`${r.at}: a spouse is listed more than once; the first line is used.`);
            keep(`- duplicate spouse: ${part}`);
            notes.forEach(keep);
          } else attach(`spouse ${rel.id}`, notes);
        }
      } else if (prop.key === "sources") {
        for (const item of prop.value.match(new RegExp(SOURCE, "g")) ?? []) {
          // [[file]] is stored as the file; other forms are kept as written
          const source = item.startsWith("[[") ? item.slice(2, -2) : item;
          if (!person.sources?.includes(source)) person.sources = [...(person.sources ?? []), source];
        }
      } else {
        const unknown: string[] = [];
        for (const g of prop.value.split(",").map((v) => v.trim()).filter(Boolean)) {
          const hit = findGroupRef(groups, g);
          if (!hit) unknown.push(g);
          else if (!person.groups?.includes(hit.id)) person.groups = [...(person.groups ?? []), hit.id];
        }
        if (unknown.length) {
          warnings.push(`${r.at}: unknown group "${unknown.join(", ")}" (add it to the groups in the frontmatter).`);
          keep(`- groups: ${unknown.join(", ")}`);
        }
      }
    }
  }

  // spouse links only need to be written on one side; mirror and complete them
  const people = raws.map((r) => r.person);
  const find = new Map(people.map((p) => [p.id, p]));
  for (const p of people) {
    for (const s of p.spouses) {
      const other = find.get(s.id);
      if (!other) continue;
      const back = other.spouses.find((x) => x.id === p.id);
      if (!back) {
        const copy = { ...s, id: p.id };
        other.spouses.push(copy);
        if (unstated.has(s)) unstated.add(copy);
        continue;
      }
      if (unstated.has(back) && !unstated.has(s)) {
        back.status = s.status;
        unstated.delete(back);
      }
      if (!back.startDate && s.startDate) back.startDate = s.startDate;
      if (!back.endDate && s.endDate) back.endDate = s.endDate;
      const differ =
        (!unstated.has(s) && back.status !== s.status) ||
        (!!s.startDate && back.startDate !== s.startDate) ||
        (!!s.endDate && back.endDate !== s.endDate);
      if (differ && p.id < other.id) warnings.push(`${p.name} and ${other.name} disagree about their relationship.`);
    }
  }

  for (const p of people) {
    if (isOwnAncestor(p, find)) warnings.push(`${p.name} is listed as their own ancestor; check the parents.`);
  }

  return normalizeTree({
    version: 1,
    people,
    groups,
    preamble: trimBlankLines(preamble).join("\n") || undefined,
    meta: Object.keys(meta).length ? meta : undefined,
    unloadedNotes,
    foreignRefs: [...foreignRefs],
    warnings,
  });
}

/** Separates the parts of a life event written as one line in a person note. */
const EVENT_SEP = " · ";

/**
 * "[[Henry VIII|Henry VIII (divorced, from 1533)]]" → "[[Henry VIII]], divorced, from 1533":
 * the details in a link's display text, in the form the tree note uses. Display text
 * without details in brackets at the end is just a name, and is dropped.
 */
function fromDisplayText(item: string): string {
  const m = /^\s*\[\[([^\]|]+)\|([^\]]*)\]\]\s*$/.exec(item);
  if (!m) return item;
  const shown = m[2].trim();
  const open = shown.indexOf("(");
  const rest = open >= 0 && shown.endsWith(")") ? shown.slice(open + 1, -1).trim() : "";
  return rest ? `[[${m[1]}]], ${rest}` : `[[${m[1]}]]`;
}

/** The person-note links in a tree's properties, without brackets or display text. */
export function personNoteLinks(text: string): string[] {
  const value = splitFrontmatter(text).frontmatter?.[NOTES_KEY];
  const list = Array.isArray(value) ? value : typeof value === "string" ? [value] : [];
  const links: string[] = [];
  for (const item of list) {
    if (typeof item !== "string") continue;
    const link = (/^\s*\[\[([^\]]+)\]\]\s*$/.exec(item)?.[1] ?? item).split("|")[0].trim();
    if (link && !links.includes(link)) links.push(link);
  }
  return links;
}

/** A property value as text: numbers and dates typed without quotes count too. */
function propText(value: unknown): string | undefined {
  if (typeof value === "string") return value.trim() || undefined;
  if (typeof value === "number" || typeof value === "boolean") return String(value);
  if (value instanceof Date && !Number.isNaN(value.getTime())) return value.toISOString().slice(0, 10);
  return undefined;
}

/**
 * Turns a person note's properties into the same property lines a tree section
 * has, so both are read by one set of rules. Properties the plugin doesn't use,
 * and values it can't use, stay with the note as they are.
 */
function readNoteProps(fm: Record<string, unknown>, at: string, warnings: string[]): { props: Prop[]; meta: Record<string, unknown> } {
  const props: Prop[] = [];
  const meta: Record<string, unknown> = {};
  const unusable = (k: string, v: unknown, why: string) => {
    warnings.push(`${at}: ${why}; the property "${k}" was left as written.`);
    meta[k] = v;
  };
  // "spouse details" and "parent details" add dates and the like to relatives listed by link
  const line = (key: string, value: string) => `- ${key}: ${value}`;
  const linkKey = (value: string) => (/^\s*\[\[([^\]]+)\]\]/.exec(value)?.[1] ?? value).split("|")[0].trim().toLowerCase();
  const pureLink = (value: string) => /^\s*\[\[[^\]]+\]\]\s*$/.test(value);
  const details = { spouse: new Map<string, { ref: string; rest: string }>(), parent: new Map<string, { ref: string; rest: string; entry: unknown }>() };
  for (const [k, v] of Object.entries(fm)) {
    const kind = k.toLowerCase() === "spouse details" ? "spouse" : k.toLowerCase() === "parent details" ? "parent" : undefined;
    if (!kind || v === null || v === undefined) continue;
    const entries = Array.isArray(v) ? v : [v];
    const refOf = (e: unknown) => (e && typeof e === "object" ? propText((e as Record<string, unknown>)[kind]) : undefined);
    if (!entries.every(refOf)) {
      unusable(k, v, `each entry needs a "${kind}" link`);
      continue;
    }
    for (const entry of entries as Record<string, unknown>[]) {
      const ref = refOf(entry)!;
      const parts =
        kind === "spouse"
          ? [propText(entry.status), entry.from !== undefined ? `from ${propText(entry.from) ?? ""}` : undefined, entry.to !== undefined ? `to ${propText(entry.to) ?? ""}` : undefined, propText(entry.other)]
          : [propText(entry.date)];
      const rest = parts.filter((x): x is string => !!x && !/^(from|to) $/.test(x)).join(", ");
      details[kind].set(linkKey(ref), { ref, rest, entry });
    }
  }
  const withDetails = (key: string, written: string): string => {
    const kind = key === "spouse" ? "spouse" : key === "adoptive parent" || key === "foster parent" ? "parent" : undefined;
    const item = kind ? fromDisplayText(written) : written;
    const found = kind && pureLink(item) ? details[kind].get(linkKey(item)) : undefined;
    if (!kind || !found) return item;
    details[kind].delete(linkKey(item));
    return found.rest ? `${item.trim()}, ${found.rest}` : item;
  };

  for (const [k, v] of Object.entries(fm)) {
    const lower = k.toLowerCase();
    if (lower === "tree" || lower === "children") continue; // mirrors, rewritten on save
    if (lower === "spouse details" || lower === "parent details") continue; // read above
    const key = lower === PERSON_KEY ? "id" : KEYS[lower];
    if (!key || key === "note") {
      meta[k] = v;
      continue;
    }
    if (v === null || v === undefined || v === "") continue;
    if (key === "event") {
      // "Census · date: 1911 · place: Kent", or (written by earlier versions) a record with a type
      const list = Array.isArray(v) ? v : [v];
      const typeOf = (e: unknown): string | undefined => {
        if (typeof e === "string") return propText(e.split(EVENT_SEP)[0]);
        if (!e || typeof e !== "object") return undefined;
        const record = e as Record<string, unknown>;
        return propText(record.type ?? record.name);
      };
      if (!list.every(typeOf)) {
        unusable(k, v, "each event needs a type");
        continue;
      }
      for (const e of list) {
        const type = typeOf(e)!;
        const children: string[] = [];
        if (typeof e === "string") {
          for (const part of e.split(EVENT_SEP).slice(1)) if (part.trim()) children.push(`  - ${part.trim()}`);
        } else {
          for (const [part, value] of Object.entries(e as Record<string, unknown>)) {
            if (part === "type" || part === "name") continue;
            const text = propText(value);
            if (text !== undefined) children.push(`  - ${part}: ${text.replace(/[\r\n]+/g, " ")}`);
          }
        }
        props.push({ key, value: type, line: line(key, type), children });
      }
      continue;
    }
    if (LISTS.has(key)) {
      const list = (Array.isArray(v) ? v : [v]).map(propText);
      if (list.some((item) => item === undefined)) {
        unusable(k, v, `${k} should be a list of text`);
        continue;
      }
      for (const item of list as string[]) {
        const value = withDetails(key, item);
        props.push({ key, value, line: line(key, value), children: [] });
      }
      continue;
    }
    const value = propText(v);
    if (value === undefined) unusable(k, v, `${k} should be a single value`);
    else if (VALID[key] && !VALID[key](value)) unusable(k, v, `"${value}" is not a value the plugin understands for ${key}`);
    else props.push({ key, value, line: line(key, value), children: [] });
  }
  // details of a spouse missing from the list still say they are married
  for (const { ref, rest } of details.spouse.values()) {
    const value = rest ? `${ref}, ${rest}` : ref;
    props.push({ key: "spouse", value, line: line("spouse", value), children: [] });
  }
  // a date for a parent who is not listed as adoptive or foster can't be placed: it stays in the note
  const unplaced = [...details.parent.values()];
  if (unplaced.length) {
    const key = Object.keys(fm).find((k) => k.toLowerCase() === "parent details")!;
    warnings.push(`${at}: ${unplaced.map((d) => d.ref).join(", ")} in "${key}" is not listed as an adoptive or foster parent; the entry was left as written.`);
    meta[key] = unplaced.map((d) => d.entry);
  }
  return { props, meta };
}

/** Groups are a list of {id, name, color}; a plain name is accepted too. */
function readGroups(value: unknown): { groups: TreeGroup[]; unreadable?: unknown } {
  const groups: TreeGroup[] = [];
  if (value === undefined || value === null) return { groups };
  const list = typeof value === "string" ? [value] : value;
  if (!Array.isArray(list)) return { groups, unreadable: value };
  const taken = new Set<string>();
  const text = (v: unknown) => (typeof v === "string" || typeof v === "number" ? String(v).trim() : "");
  for (const g of list) {
    if (!g || (typeof g !== "object" && typeof g !== "string")) continue;
    const { id: rawId, name: rawName, color, ...rest } = (typeof g === "string" ? { name: g } : g) as Record<string, unknown>;
    const name = text(rawName) || text(rawId) || "Group";
    const id = uniqueId(text(rawId) || slugify(name, "group"), taken);
    taken.add(id);
    groups.push({ id, name, color: typeof color === "string" ? color : "#7c6cf0", ...(Object.keys(rest).length ? { meta: rest } : {}) });
  }
  return { groups };
}

/** The group a "- groups:" item points to: by id, otherwise by name. */
function findGroupRef(groups: TreeGroup[], ref: string): TreeGroup | undefined {
  return groups.find((g) => g.id === ref) ?? groups.find((g) => g.name.toLowerCase() === ref.toLowerCase());
}

function isOwnAncestor(person: Person, byId: Map<string, Person>): boolean {
  const seen = new Set<string>();
  const stack = [...person.parents];
  while (stack.length) {
    const id = stack.pop()!;
    if (id === person.id) return true;
    if (seen.has(id)) continue;
    seen.add(id);
    stack.push(...(byId.get(id)?.parents ?? []));
  }
  return false;
}

/** "[[#A]], divorced, [[#B]]" is two relationships. A link inside a date ("from [[1920]]") is not. */
function splitSpouses(value: string): string[] {
  const starts: number[] = [];
  const links = new RegExp(LINK.source, "g");
  for (let m = links.exec(value); m; m = links.exec(value)) {
    const another = !starts.length || m[1].includes("#"); // "[[1920]]" is a date
    if (another && /(^|[,;])\s*$/.test(value.slice(0, m.index))) starts.push(m.index);
  }
  if (starts.length < 2) return [value];
  return starts.map((start, i) => value.slice(i ? start : 0, starts[i + 1]).replace(/[,;]\s*$/, ""));
}

/** "[[#Anne]], 12 May 1990": the parent, then the date of the adoption or placement. */
function parseParentLink(value: string): { ref: string; date?: string } | undefined {
  const link = LINK.exec(value);
  const ref = link ? link[1] : value.split(",")[0];
  const rest = link ? value.slice(link.index + link[0].length) : value.split(",").slice(1).join(",");
  if (!ref.trim()) return undefined;
  const date = rest.replace(/^s*,/, "").trim();
  return { ref: ref.trim(), ...(date ? { date } : {}) };
}

function parseSpouse(value: string, resolve: (ref: string) => string | undefined): { rel: SpouseRelation; stated: boolean } | undefined {
  const link = LINK.exec(value);
  let rest = value;
  let ref: string | undefined;
  if (link) {
    ref = link[1];
    rest = value.slice(link.index + link[0].length);
  } else {
    const [first, ...others] = value.split(",");
    ref = first;
    rest = others.join(",");
  }
  const id = ref ? resolve(ref.trim()) : undefined;
  if (!id) return undefined;
  const rel: SpouseRelation = { id, status: "married" };
  let stated = false;
  let open: "startDate" | "endDate" | undefined; // the "from"/"to" date still being read
  const parts = rest.split(",").map((p) => p.trim()).filter(Boolean);
  const keyworded = parts.some((p) => /^(from|to)\s/i.test(p));
  for (const part of parts) {
    const status = STATUSES.find((s) => s === part.toLowerCase());
    const keyword = /^(from|to)\s+(.*)$/i.exec(part);
    if (status) {
      rel.status = status;
      stated = true;
      open = undefined;
    } else if (keyword) {
      open = keyword[1].toLowerCase() === "from" ? "startDate" : "endDate";
      rel[open] = keyword[2].trim();
    } else if (open) rel[open] += `, ${part}`; // "March 5, 1920"
    else if (!keyworded && /[\d?]|\[\[/.test(part) && !rel.startDate) rel.startDate = part;
    else if (!keyworded && /[\d?]|\[\[/.test(part) && !rel.endDate) rel.endDate = part;
    else rel.extra = [...(rel.extra ?? []), part];
  }
  return { rel, stated };
}

function parsePhoto(value: string | undefined): string | undefined {
  if (!value) return undefined;
  const wiki = /!?\[\[([^\]|]+)(\|[^\]]*)?\]\]/.exec(value);
  if (wiki) return wiki[1].trim();
  const md = /^!?\[[^\]]*\]\(\s*<?(\S+?)>?(?:\s+"[^"]*")?\s*\)$/.exec(value);
  if (md) return md[1];
  return value.trim() || undefined;
}

function parseSlot(value: string | undefined): 0 | 1 | 2 | undefined {
  const n = Number(value);
  return n === 1 || n === 2 || n === 3 ? ((n - 1) as 0 | 1 | 2) : undefined;
}

function unwrapLink(value: string | undefined): string | undefined {
  if (!value) return undefined;
  const m = /\[\[([^\]]+)\]\]/.exec(value);
  return (m ? m[1] : value).trim();
}

function idInParens(target: string, ids: Set<string>): string | undefined {
  const m = /\(([^()]+)\)\s*$/.exec(target);
  return m && ids.has(m[1].trim()) ? m[1].trim() : undefined;
}

function stripIdSuffix(heading: string, id: string | undefined): string {
  if (id) {
    const suffix = ` (${id})`;
    if (heading.endsWith(suffix)) return heading.slice(0, -suffix.length).trim();
  }
  return heading;
}

// ---------------------------------------------------------------- writing

/** How people are linked from a tree note or a person note. */
function linker(tree: FamilyTreeFile, opts: WriteOptions, fromTree: boolean) {
  const linkTo = opts.linkTo ?? ((path: string) => path.replace(/\.md$/i, ""));
  const byId = new Map(tree.people.map((p) => [p.id, p]));
  const headings = headingsFor(tree.people.filter((p) => !p.file && !p.guest));
  const treeLink = fromTree ? "" : opts.treeLink ?? "";
  const foreign = new Set(tree.foreignRefs ?? []);
  // A missing person keeps their reference; brackets stop a comma from splitting it in two.
  const link = (id: string): string => {
    if (byId.get(id)?.guest || foreign.has(id)) return `[[${id}]]`;
    const file = byId.get(id)?.file;
    if (file) return `[[${linkTo(file)}]]`;
    if (headings.has(id)) return `[[${treeLink}#${headings.get(id)}]]`;
    return id.includes(",") ? `[[#${id}]]` : id;
  };
  const groupRef = (id: string) => {
    const group = tree.groups.find((g) => g.id === id);
    // the name reads best, but only when it leads back to this very group
    return group && !group.name.includes(",") && findGroupRef(tree.groups, group.name) === group ? group.name : id;
  };
  return { link, linkTo, headings, groupRef };
}

const sourceText = (v: string) => (/^(https?:\/\/|!?\[)/i.test(v) ? v : `[[${v}]]`);

/**
 * A person's own note: every detail as properties, and their story as the text.
 * Lines kept as written from the tree (unknown list lines, notes under a
 * property or an event) go into the text, so nothing is lost.
 */
export function serializePersonNote(tree: FamilyTreeFile, p: Person, opts: WriteOptions = {}): string {
  return personNoteWriter(tree, opts)(p);
}

/**
 * Writes the notes of many people of one tree: what every note needs to look up
 * (links, names, children) is worked out once. The tree must not change in between.
 */
export function personNoteWriter(tree: FamilyTreeFile, opts: WriteOptions = {}): (p: Person) => string {
  const { link, groupRef } = linker(tree, opts, false);
  // the first person with an id, as a search from the start finds them
  const nameOf = new Map<string, string>();
  for (const x of tree.people) if (!nameOf.has(x.id)) nameOf.set(x.id, x.name);
  // children in tree order, each once
  const childrenOf = new Map<string, string[]>();
  for (const c of tree.people) {
    for (const parent of new Set(c.parents)) {
      const list = childrenOf.get(parent);
      if (list) list.push(c.id);
      else childrenOf.set(parent, [c.id]);
    }
  }
  return (p) => writePersonNote(tree, p, opts, link, groupRef, nameOf, childrenOf);
}

function writePersonNote(
  tree: FamilyTreeFile,
  p: Person,
  opts: WriteOptions,
  link: (id: string) => string,
  groupRef: (id: string) => string,
  nameOf: Map<string, string>,
  childrenOf: Map<string, string[]>
): string {
  const fm: Record<string, unknown> = { [PERSON_KEY]: p.id };
  if (opts.treeLink) fm.tree = `[[${opts.treeLink}]]`;
  const set = (key: string, value: unknown) => {
    if (value === undefined || value === "" || (Array.isArray(value) && !value.length)) return;
    fm[key] = value;
  };
  set("name", p.name);
  set("gender", p.gender ? GENDER_OUT[p.gender] : undefined);
  set("born", p.birth);
  set("died", p.death);
  for (const field of DETAIL_FIELDS) set(field.key, p[field.prop]);
  set("parents", p.parents.map(link));
  // Obsidian only sees a list item as a link when it is nothing but the link, and can't
  // show lists of records. So details (status, dates) go in the link's display text:
  // [[Henry VIII|Henry VIII (divorced, from 1533)]].
  const shown = (id: string, details: string[]): string => {
    const plain = link(id);
    if (!details.length) return plain;
    const target = /^\[\[([^\]|]+)\]\]$/.exec(plain)?.[1];
    // a missing person, or details that can't sit inside a link, are written as text after it
    if (!target || details.some((d) => /[[\]|]/.test(d))) return [plain, ...details].join(", ");
    const name = (nameOf.get(id) ?? "").replace(/[()[\]|#]/g, "").replace(/\s+/g, " ").trim() || "link";
    return `[[${target}|${name} (${details.join(", ")})]]`;
  };
  for (const kind of ["adoptive", "foster"] as const) {
    set(`${kind} parents`, (p.parentLinks ?? []).filter((l) => l.kind === kind).map((l) => shown(l.id, l.date ? [l.date] : [])));
  }
  set(
    "spouses",
    p.spouses.filter((s) => !s.linked).map((s) =>
      shown(s.id, [
        // "married" is the default and is left out
        ...(s.status !== "married" ? [s.status] : []),
        ...(s.extra ?? []),
        ...(s.startDate ? [`from ${s.startDate}`] : []),
        ...(s.endDate ? [`to ${s.endDate}`] : []),
      ])
    )
  );
  set("children", (childrenOf.get(p.id) ?? []).map(link));
  set("groups", (p.groups ?? []).map(groupRef));
  set("sources", (p.sources ?? []).map(sourceText));
  set("color", p.color);
  set("color-slot", p.colorSlot !== undefined ? p.colorSlot + 1 : undefined);
  if (p.image) {
    set("photo", /^https?:\/\//i.test(p.image) ? p.image : `[[${p.image}]]`);
    if (p.imagePosition && p.imagePosition !== "50% 50%") set("photo-position", p.imagePosition);
    if (p.imageZoom) set("photo-zoom", Math.round(p.imageZoom * 100) / 100);
    if (p.showWholeImage) set("photo-whole", true);
  }
  set(
    "events",
    // one line of text each, which Obsidian can show: "Residence · date: 1920 · place: Kent"
    (p.events ?? []).map((e) =>
      [e.type, ...EVENT_PARTS.filter((part) => e[part]).map((part) => `${part}: ${e[part]}`)]
        .map((x) => x.replace(/[\r\n]+/g, " "))
        .join(EVENT_SEP)
    )
  );
  for (const [k, v] of Object.entries(p.noteMeta ?? {})) {
    // a list the plugin could only partly use keeps the rest after what it wrote
    if (!(k in fm)) fm[k] = v;
    else if (Array.isArray(fm[k]) && Array.isArray(v)) fm[k] = [...(fm[k] as unknown[]), ...v];
  }

  const kept: string[] = [...(p.extra ?? [])];
  for (const [key, lines] of Object.entries(p.details ?? {})) kept.push(`- ${key.split(" ")[0]} details:`, ...lines);
  for (const e of p.events ?? []) if (e.extra?.length) kept.push(`- event ${e.type} details:`, ...e.extra);
  const text = [kept.join("\n"), p.body?.trimEnd() ?? ""].filter(Boolean).join("\n\n");
  return `---\n${stringifyYaml(fm).trimEnd()}\n---\n${text ? `\n${text}\n` : ""}`;
}

export function serializeTree(tree: FamilyTreeFile, opts: WriteOptions = {}): string {
  const { link, linkTo, headings, groupRef } = linker(tree, opts, true);
  const fm: Record<string, unknown> = { [TREE_KEY]: FORMAT_VERSION };
  if (tree.groups.length) fm.groups = tree.groups.map((g) => ({ id: g.id, name: g.name, color: g.color, ...g.meta }));
  const notes = [...tree.people.filter((p) => p.file && !p.guest).map((p) => linkTo(p.file!)), ...(tree.unloadedNotes ?? [])];
  if (notes.length) fm[NOTES_KEY] = notes.map((l) => `[[${l}]]`);
  for (const [k, v] of Object.entries(tree.meta ?? {})) if (!(k in fm)) fm[k] = v;

  // No blank-line clean-up at the end: the introduction and notes are written exactly as they are.
  const out: string[] = ["---", stringifyYaml(fm).trimEnd(), "---", ""];
  if (tree.preamble?.trim()) out.push(tree.preamble.trimEnd(), "");

  for (const p of tree.people) {
    if (p.file || p.guest) continue; // in their own note, or in another tree
    out.push(`## ${headings.get(p.id)}`);
    const details: Record<string, string[]> = { ...p.details };
    const prop = (key: string, value: string | undefined, notes = key) => {
      if (value === undefined || value === "") return;
      out.push(`- ${key}: ${value.replace(/[\r\n]+/g, " ")}`);
      for (const line of details[notes] ?? []) out.push(line);
      delete details[notes];
    };
    prop("id", p.id);
    if (headings.get(p.id) !== p.name && headings.get(p.id) !== `${p.name} (${p.id})`) prop("name", p.name);
    prop("gender", p.gender ? GENDER_OUT[p.gender] : undefined);
    prop("born", p.birth);
    prop("died", p.death);
    for (const field of DETAIL_FIELDS) prop(field.key, p[field.prop]);
    if (p.parents.length) prop("parents", p.parents.map(link).join(", "));
    for (const l of p.parentLinks ?? []) {
      const key = `${l.kind} parent`;
      prop(key, [link(l.id), l.date].filter(Boolean).join(", "), `${key} ${l.id}`);
    }
    for (const s of p.spouses) {
      if (s.linked) continue;
      const parts = [link(s.id), s.status, ...(s.extra ?? [])];
      if (s.startDate) parts.push(`from ${s.startDate}`);
      if (s.endDate) parts.push(`to ${s.endDate}`);
      prop("spouse", parts.join(", "), `spouse ${s.id}`);
    }
    if (p.groups?.length) prop("groups", p.groups.map(groupRef).join(", "));
    if (p.sources?.length) prop("sources", p.sources.map(sourceText).join(", "));
    prop("note", p.note ? `[[${p.note.replace(/^\[\[|\]\]$/g, "")}]]` : undefined);
    prop("color", p.color);
    prop("color-slot", p.colorSlot !== undefined ? String(p.colorSlot + 1) : undefined);
    if (p.image) {
      prop("photo", /^https?:\/\//i.test(p.image) ? `![](${p.image})` : `![[${p.image}]]`);
      if (p.imagePosition && p.imagePosition !== "50% 50%") prop("photo-position", p.imagePosition);
      if (p.imageZoom) prop("photo-zoom", String(Math.round(p.imageZoom * 100) / 100));
      if (p.showWholeImage) prop("photo-whole", "yes");
    }
    for (const event of p.events ?? []) {
      const oneLine = (value: string) => value.replace(/[\r\n]+/g, " ");
      out.push(`- event: ${oneLine(event.type)}`);
      for (const part of EVENT_PARTS) if (event[part]) out.push(`  - ${part}: ${oneLine(event[part]!)}`);
      for (const line of event.extra ?? []) out.push(line);
    }
    // indented lines whose property is gone stay in the note under a label
    for (const [key, lines] of Object.entries(details)) {
      out.push(`- ${key.split(" ")[0]} details:`);
      for (const line of lines) out.push(line);
    }
    for (const line of p.extra ?? []) out.push(line);
    if (p.body?.trim()) out.push("", p.body.trimEnd());
    out.push("");
  }
  return out.join("\n").trimEnd() + "\n";
}

/** Heading per person: the name, made unique and safe to use inside [[#links]]. */
export function headingsFor(people: Person[]): Map<string, string> {
  const res = new Map<string, string>();
  const clean = (s: string) => s.replace(/[#|^[\]]/g, "").replace(/\s+/g, " ").trim() || "Unnamed";
  const count = new Map<string, number>();
  for (const p of people) count.set(clean(p.name).toLowerCase(), (count.get(clean(p.name).toLowerCase()) ?? 0) + 1);
  const used = new Set<string>();
  for (const p of people) {
    const base = clean(p.name);
    let heading = count.get(base.toLowerCase())! > 1 ? `${base} (${p.id})` : base;
    while (used.has(heading.toLowerCase())) heading = `${heading} (${clean(p.id)})`;
    used.add(heading.toLowerCase());
    res.set(p.id, heading);
  }
  return res;
}

// ---------------------------------------------------------------- helpers

/** Same line endings everywhere, and no byte order mark. */
function normalizeText(text: string): string {
  return text.replace(/^﻿/, "").replace(/\r\n?/g, "\n");
}

/** True when the note has properties that cannot be read at all. */
export function hasBrokenFrontmatter(text: string): boolean {
  return splitFrontmatter(text).broken;
}

/**
 * Reading one tree asks for its properties several times (is it a tree, which
 * notes and trees it links to, then the tree itself): the YAML of the last few
 * notes is parsed once, and each caller gets its own copy to change freely.
 */
const parsedYaml = new Map<string, { fm: unknown; broken: boolean }>();
const PARSED_KEPT = 16;

function parseProperties(yaml: string): { fm: unknown; broken: boolean } {
  let parsed = parsedYaml.get(yaml);
  if (!parsed) {
    try {
      parsed = { fm: parseYaml(yaml), broken: false };
    } catch {
      parsed = { fm: null, broken: true };
    }
    if (parsedYaml.size >= PARSED_KEPT) parsedYaml.delete(parsedYaml.keys().next().value!);
    parsedYaml.set(yaml, parsed);
  }
  return { fm: parsed.fm && typeof parsed.fm === "object" ? structuredClone(parsed.fm) : parsed.fm, broken: parsed.broken };
}

export function splitFrontmatter(text: string): { frontmatter: Record<string, unknown> | null; body: string; broken: boolean } {
  const normalized = normalizeText(text);
  const m = /^---\n([\s\S]*?)\n---[ \t]*(?:\n|$)/.exec(normalized);
  if (!m) return { frontmatter: null, body: normalized, broken: false };
  const { fm, broken } = parseProperties(m[1]);
  return {
    frontmatter: fm && typeof fm === "object" ? (fm as Record<string, unknown>) : {},
    body: normalized.slice(m[0].length),
    broken,
  };
}

function trimBlankLines(lines: string[]): string[] {
  let a = 0;
  let b = lines.length;
  while (a < b && !lines[a].trim()) a++;
  while (b > a && !lines[b - 1].trim()) b--;
  return lines.slice(a, b);
}
