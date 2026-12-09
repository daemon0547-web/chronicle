/**
 * Family tree → GEDCOM 5.5.1 (UTF-8, CRLF), the version nearly every genealogy program reads.
 * Values are standardized on the way out: dates in GEDCOM form, names with /surname/,
 * long or multi-line text split with CONC/CONT, and "@" written as "@@".
 */
import { DateOrder } from "../dates";
import { DetailProp, LifeEvent } from "../fields";
import { sortByDate } from "../order";
import { findPerson, parentKind, sourceLink } from "../service";
import { FamilyTreeFile, Person, SpouseRelation } from "../types";
import { toGedcomDate } from "./dates";
import { ATTRIBUTES, EVENTS, FIELD_ATTRIBUTES, importGedcomText } from "./import";

export interface ExportOptions {
  /** How numeric dates such as 03/12/26 are read (the plugin setting). */
  order: DateOrder;
  /** The export date written in the header. */
  today?: Date;
  /** Plugin version, written in the header. */
  version?: string;
}

export interface ExportResult {
  text: string;
  /** Values that had to be changed to fit the standard, in plain words. */
  notes: string[];
}

const MONTHS = ["JAN", "FEB", "MAR", "APR", "MAY", "JUN", "JUL", "AUG", "SEP", "OCT", "NOV", "DEC"];
/** Standard tags only; any other life event is written as EVEN with a TYPE. */
const STANDARD_EVENTS = new Set(["BIRT", "CHR", "BAPM", "DEAT", "BURI", "CREM", "ADOP", "BARM", "BASM", "BLES", "CHRA", "CONF", "FCOM", "ORDN", "NATU", "EMIG", "IMMI", "CENS", "PROB", "WILL", "GRAD", "RETI", "RESI"]);
/** Fields written as FACT with a TYPE, and the TYPE used (read back by the import). */
const FACT_FIELDS: [DetailProp, string][] = [
  ["height", "Height"], ["weight", "Weight"], ["species", "Species"], ["socioeconomicStatus", "Socioeconomic status"],
];
const SURNAME_PARTICLES = new Set(["van", "von", "de", "da", "das", "dos", "del", "della", "der", "den", "di", "du", "la", "le", "ten", "ter", "bin", "ibn", "al", "el", "mac", "st.", "y"]);
const SUFFIX_WORD = /^(?:[IVX]+|Jr\.?|Sr\.?)$/;

/** "Ludwig van Beethoven" → given "Ludwig", surname "van Beethoven"; "Henry VIII" has no surname. */
export function splitName(name: string): { given: string; surname: string; after: string } {
  const words = name.trim().split(/\s+/).filter(Boolean);
  let after = "";
  if (words.length > 1 && SUFFIX_WORD.test(words[words.length - 1])) after = words.pop()!;
  if (words.length < 2) return { given: words.join(" "), surname: "", after };
  let start = words.length - 1;
  while (start > 1 && SURNAME_PARTICLES.has(words[start - 1].toLowerCase())) start--;
  return { given: words.slice(0, start).join(" "), surname: words.slice(start).join(" "), after };
}

/** Splits a long value where no space or @ sits on either side of the cut. */
function chunks(text: string, max = 200): string[] {
  const out: string[] = [];
  let rest = text;
  while (rest.length > max) {
    let cut = max;
    while (cut > max / 2 && (/[\s@]/.test(rest[cut - 1]) || /[\s@]/.test(rest[cut]))) cut--;
    if (cut <= max / 2) cut = max;
    out.push(rest.slice(0, cut));
    rest = rest.slice(cut);
  }
  out.push(rest);
  return out;
}

export function exportGedcom(tree: FamilyTreeFile, options: ExportOptions): ExportResult {
  const out: string[] = [];
  const notes: string[] = [];
  const put = (level: number, tag: string, value = "", xref?: string) => {
    const clean = value.replace(/\r\n?/g, "\n").replace(/\t/g, " ").replace(/[\u0000-\u0008\u000B-\u001F\u007F]/g, "");
    const pointer = /^@[A-Z0-9]+@$/.test(clean);
    clean.split("\n").forEach((text, i) => {
      const escaped = pointer ? text : text.replace(/@/g, "@@");
      chunks(escaped).forEach((chunk, j) => {
        const head = i === 0 && j === 0 ? `${level}${xref ? ` ${xref}` : ""} ${tag}` : `${level + 1} ${j === 0 ? "CONT" : "CONC"}`;
        out.push(chunk ? `${head} ${chunk}` : head);
      });
    });
  };
  const putDate = (level: number, text: string | undefined, who: string, what: string) => {
    if (!text?.trim()) return;
    const { value, standard } = toGedcomDate(text, options.order);
    if (!standard) notes.push(`${who}: "${text.trim()}" (${what}) is not a date other programs can read, so it was written as a date phrase they show as written.`);
    put(level, "DATE", value);
  };

  // ---- ids
  const indi = new Map(tree.people.map((p, i) => [p.id, `@I${i + 1}@`]));
  const byId = new Map(tree.people.map((p) => [p.id, p]));

  // ---- families: every couple, and every set of parents with children
  interface Family { xref: string; parents: Person[]; relation?: SpouseRelation; children: Person[] }
  const families: Family[] = [];
  const familyOf = new Map<string, Family>();
  const keyOf = (ids: string[]) => [...ids].sort().join("|");
  const family = (parents: Person[]): Family => {
    const key = keyOf(parents.map((p) => p.id));
    let fam = familyOf.get(key);
    if (!fam) {
      fam = { xref: `@F${families.length + 1}@`, parents, children: [] };
      families.push(fam);
      familyOf.set(key, fam);
    }
    return fam;
  };
  for (const p of tree.people) {
    for (const s of p.spouses) {
      const other = byId.get(s.id);
      if (!other || familyOf.has(keyOf([p.id, other.id]))) continue;
      family([p, other]).relation = s;
    }
  }
  const areSpouses = (a: string, b: string) => byId.get(a)?.spouses.some((s) => s.id === b) ?? false;
  for (const child of tree.people) {
    const parents = child.parents.map((id) => byId.get(id)).filter((p): p is Person => !!p);
    if (parents.length > 2) notes.push(`${child.name} has more than two parents; GEDCOM families have at most two, so the others were written as separate one-parent families.`);
    const remaining = [...parents];
    while (remaining.length) {
      const a = remaining.shift()!;
      const pairIndex = remaining.findIndex((b) => areSpouses(a.id, b.id));
      const b = pairIndex >= 0 ? remaining.splice(pairIndex, 1)[0] : parents.length <= 2 ? remaining.shift() : undefined;
      family(b ? [a, b] : [a]).children.push(child);
    }
  }
  /** HUSB and WIFE by gender; GEDCOM 5.5.1 has no other way to name the two partners. */
  const roles = (fam: Family): { husb?: Person; wife?: Person } => {
    const [a, b] = fam.parents;
    if (!b) return a.gender === "F" ? { wife: a } : { husb: a };
    if (a.gender === "F" && b.gender !== "F") return { husb: b, wife: a };
    if (a.gender === b.gender && a.gender) notes.push(`${a.name} and ${b.name}: GEDCOM 5.5.1 names the partners of a family HUSB and WIFE, so ${a.name} is written as HUSB.`);
    return { husb: a, wife: b };
  };
  const familyRoles = new Map(families.map((f) => [f, roles(f)]));
  const childFamilies = new Map<Person, Family[]>();
  const parentFamilies = new Map<Person, Family[]>();
  for (const fam of families) {
    for (const c of fam.children) childFamilies.set(c, [...(childFamilies.get(c) ?? []), fam]);
    for (const p of fam.parents) parentFamilies.set(p, [...(parentFamilies.get(p) ?? []), fam]);
  }

  /** A marriage event created for this couple (it holds the place of the marriage). */
  const isCoupleEvent = (event: LifeEvent, other: Person, type: string) =>
    event.type === type && (event.description === `with ${other.name}` || event.description?.startsWith(`with ${other.name}; `));
  const skippedEvents = new Set<LifeEvent>();

  // ---- header
  const today = options.today ?? new Date();
  put(0, "HEAD");
  put(1, "GEDC");
  put(2, "VERS", "5.5.1");
  put(2, "FORM", "LINEAGE-LINKED");
  put(1, "SOUR", "CHRONICLE");
  put(2, "NAME", "Chronicle");
  if (options.version) put(2, "VERS", options.version);
  put(1, "DATE", `${today.getUTCDate()} ${MONTHS[today.getUTCMonth()]} ${today.getUTCFullYear()}`);
  put(1, "SUBM", "@U1@");
  put(1, "CHAR", "UTF-8");
  put(0, "SUBM", "", "@U1@");
  put(1, "NAME", "Chronicle user");

  // ---- couple events first, so the same event is not written twice
  for (const fam of families) {
    const [a, b] = fam.parents;
    if (!b) continue;
    for (const type of ["Marriage", "Divorce", "Engagement"]) {
      for (const [p, other] of [[a, b], [b, a]]) for (const e of p.events ?? []) if (isCoupleEvent(e, other, type)) skippedEvents.add(e);
    }
  }
  const coupleEvent = (fam: Family, type: string): LifeEvent | undefined => {
    const [a, b] = fam.parents;
    return b ? (a.events ?? []).find((e) => isCoupleEvent(e, b, type)) ?? (b.events ?? []).find((e) => isCoupleEvent(e, a, type)) : undefined;
  };

  // ---- people
  for (const p of tree.people) {
    const who = p.name;
    const name = splitName(p.name);
    put(0, "INDI", "", indi.get(p.id));
    put(1, "NAME", [name.given, name.surname && `/${name.surname}/`, name.after].filter(Boolean).join(" "));
    if (p.prefix) put(2, "NPFX", p.prefix);
    if (name.given) put(2, "GIVN", name.given);
    if (p.nickname) put(2, "NICK", p.nickname);
    if (name.surname) put(2, "SURN", name.surname);
    if (p.suffix) put(2, "NSFX", p.suffix);
    if (p.birthName) {
      const birth = splitName(p.birthName);
      put(1, "NAME", [birth.given, birth.surname && `/${birth.surname}/`, birth.after].filter(Boolean).join(" "));
      put(2, "TYPE", "birth");
    }
    if (p.gender === "X") notes.push(`${who}: gender "other" was written as U (unknown), because GEDCOM 5.5.1 only has M, F and U.`);
    put(1, "SEX", p.gender === "M" || p.gender === "F" ? p.gender : "U");

    if (p.birth || p.birthPlace) {
      put(1, "BIRT");
      putDate(2, p.birth, who, "birth");
      if (p.birthPlace) put(2, "PLAC", p.birthPlace);
    }
    for (const e of p.events ?? []) {
      if (skippedEvents.has(e)) continue;
      writeEvent(e, who);
    }
    if (p.death || p.deathPlace || p.causeOfDeath) {
      const deceasedOnly = !p.deathPlace && !p.causeOfDeath && (!p.death || /^(deceased|dead|y|yes)$/i.test(p.death.trim()));
      put(1, "DEAT", deceasedOnly ? "Y" : "");
      if (!deceasedOnly) putDate(2, p.death, who, "death");
      if (p.deathPlace) put(2, "PLAC", p.deathPlace);
      if (p.causeOfDeath) put(2, "CAUS", p.causeOfDeath);
    }
    if (p.burialDate || p.burialPlace || p.funeral) {
      put(1, "BURI");
      putDate(2, p.burialDate, who, "burial");
      if (p.burialPlace) put(2, "PLAC", p.burialPlace);
      if (p.funeral) put(2, "NOTE", p.funeral);
    }
    for (const [tag, prop] of Object.entries(FIELD_ATTRIBUTES)) if (p[prop]) put(1, tag, p[prop]);
    for (const [prop, type] of FACT_FIELDS) {
      if (!p[prop]) continue;
      put(1, "FACT", p[prop]);
      put(2, "TYPE", type);
    }

    // parents
    for (const fam of childFamilies.get(p) ?? []) {
      put(1, "FAMC", fam.xref);
      const kinds = fam.parents.map((parent) => parentKind(p, parent.id));
      if (kinds.every((k) => k === "adoptive")) put(2, "PEDI", "adopted");
      else if (kinds.every((k) => k === "foster")) put(2, "PEDI", "foster");
    }
    for (const fam of childFamilies.get(p) ?? []) {
      const { husb, wife } = familyRoles.get(fam)!;
      const adopters = [husb, wife].filter((x): x is Person => !!x && parentKind(p, x.id) === "adoptive");
      const fosterers = [husb, wife].filter((x): x is Person => !!x && parentKind(p, x.id) === "foster");
      const dateOf = (list: Person[]) => list.map((x) => p.parentLinks?.find((l) => l.id === x.id)?.date).find(Boolean);
      if (adopters.length) {
        put(1, "ADOP");
        putDate(2, dateOf(adopters), who, "adoption");
        put(2, "FAMC", fam.xref);
        put(3, "ADOP", adopters.length === 2 || !(husb && wife) ? "BOTH" : adopters[0] === husb ? "HUSB" : "WIFE");
      }
      const fosterDate = dateOf(fosterers);
      if (fosterDate) {
        put(1, "EVEN");
        put(2, "TYPE", "Foster placement");
        putDate(2, fosterDate, who, "foster placement");
      }
    }
    for (const fam of parentFamilies.get(p) ?? []) put(1, "FAMS", fam.xref);

    // notes: the person's own notes, and property lines the plugin keeps as written
    const extra = (p.extra ?? []).map((line) => line.replace(/^\s*[-*+]\s+/, "")).filter(Boolean);
    if (p.body?.trim()) put(1, "NOTE", p.body.trimEnd());
    if (extra.length) put(1, "NOTE", extra.join("\n"));

    // pictures and attached files
    const files = [...(p.image ? [p.image] : []), ...(p.sources ?? [])];
    for (const file of files) {
      const { target, label, web } = sourceLink(file);
      const ext = /\.([a-z0-9]{2,5})(?:[?#].*)?$/i.exec(target)?.[1].toLowerCase();
      put(1, "OBJE");
      put(2, "FILE", target);
      put(3, "FORM", ext === "jpeg" ? "jpg" : ext === "tiff" ? "tif" : ext ?? (web ? "url" : "unknown"));
      if (label && label !== target && label !== target.split("/").pop()) put(2, "TITL", label);
    }
  }

  function writeEvent(e: LifeEvent, who: string) {
    const known = Object.entries(EVENTS).find(([tag, label]) => label.toLowerCase() === e.type.toLowerCase() && STANDARD_EVENTS.has(tag))?.[0];
    const attribute = Object.entries(ATTRIBUTES).find(([, label]) => label.toLowerCase() === e.type.toLowerCase())?.[0];
    if (attribute && e.description && !e.date && !e.place) {
      put(1, attribute, e.description);
      return;
    }
    put(1, known ?? "EVEN");
    if (!known) put(2, "TYPE", e.type);
    putDate(2, e.date, who, e.type.toLowerCase());
    if (e.place) put(2, "PLAC", e.place);
    if (e.description) put(2, "NOTE", e.description);
  }

  // ---- families
  for (const fam of families) {
    const { husb, wife } = familyRoles.get(fam)!;
    const who = fam.parents.map((p) => p.name).join(" and ");
    put(0, "FAM", "", fam.xref);
    if (husb) put(1, "HUSB", indi.get(husb.id));
    if (wife) put(1, "WIFE", indi.get(wife.id));
    for (const child of sortByDate(fam.children, (c) => c.birth)) {
      put(1, "CHIL", indi.get(child.id));
      const relTag = (parent: Person | undefined, tag: string) => {
        const kind = parent && parentKind(child, parent.id);
        if (kind && kind !== "biological") put(2, tag, kind === "adoptive" ? "Adopted" : "Foster");
      };
      relTag(husb, "_FREL");
      relTag(wife, "_MREL");
    }
    const rel = fam.relation;
    if (!rel) continue;
    const marriage = coupleEvent(fam, "Marriage");
    const placeAndNote = (event: LifeEvent | undefined) => {
      if (event?.place) put(2, "PLAC", event.place);
      const note = event?.description?.split("; ").slice(1).join("; ");
      if (note) put(2, "NOTE", note);
    };
    if (rel.status === "engaged") {
      put(1, "ENGA");
      putDate(2, rel.startDate ?? coupleEvent(fam, "Engagement")?.date, who, "engagement");
      placeAndNote(coupleEvent(fam, "Engagement"));
    } else {
      put(1, "MARR");
      if (rel.status === "partner") put(2, "TYPE", "Partners");
      putDate(2, rel.startDate ?? marriage?.date, who, "marriage");
      placeAndNote(marriage);
      const engagement = coupleEvent(fam, "Engagement");
      if (engagement) {
        put(1, "ENGA");
        putDate(2, engagement.date, who, "engagement");
        placeAndNote(engagement);
      }
    }
    if (rel.status === "divorced") {
      const divorce = coupleEvent(fam, "Divorce");
      put(1, "DIV", rel.endDate || divorce?.date || divorce?.place ? "" : "Y");
      putDate(2, rel.endDate ?? divorce?.date, who, "divorce");
      placeAndNote(divorce);
    } else if (rel.status === "widowed") {
      put(1, "EVEN");
      put(2, "TYPE", "Widowed");
      putDate(2, rel.endDate, who, "end of the marriage");
    } else if (rel.endDate) {
      put(1, "EVEN");
      put(2, "TYPE", "Relationship ended");
      putDate(2, rel.endDate, who, "end of the relationship");
    }
  }

  put(0, "TRLR");
  const text = out.join("\r\n") + "\r\n";

  // ---- self-check: the file must read back as the same family
  if (tree.groups.length || tree.people.some((p) => p.color || p.colorSlot !== undefined || p.groups?.length || p.note)) {
    notes.push("Groups, card colours and linked notes are Chronicle settings with no place in GEDCOM, so they are not in the file.");
  }
  const back = importGedcomText(text).tree;
  const count = (t: FamilyTreeFile) => [t.people.length, t.people.reduce((n, p) => n + p.parents.length, 0), t.people.reduce((n, p) => n + p.spouses.length, 0)];
  const [a, b] = [count(tree).join("/"), count(back).join("/")];
  const missingParents = tree.people.reduce((n, p) => n + p.parents.filter((id) => !findPerson(tree, id)).length, 0);
  if (a !== b && missingParents === 0) notes.push(`Self-check: reading the file back gave a different number of people, parents or partners (${a} → ${b}). Please report this.`);
  return { text, notes };
}

/** File-safe GEDCOM export name for a tree note. */
export function gedcomFileName(treeName: string): string {
  return `${treeName.replace(/[\\/:*?"<>|#^[\]]/g, "-").trim() || "Family tree"}.ged`;
}

