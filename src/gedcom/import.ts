/**
 * GEDCOM → family tree. Every line of the file ends up in one of two places: in the tree,
 * or in the list of items to review. Lines are marked as used while they are read, and a
 * final sweep lists every line nobody used, so nothing can disappear silently.
 */
import { DETAIL_FIELDS, DetailProp, LifeEvent } from "../fields";
import { addSpouse, createPerson, parentKind, setParentLink, slugify, uniqueId } from "../service";
import { emptyTree, FamilyTreeFile, Gender, normalizeTree, ParentKind, Person, SpouseRelation, SpouseStatus } from "../types";
import { fromGedcomDate } from "./dates";
import { decodeGedcom, GedNode, rawLines, readGedcom } from "./read";

/**
 * faulty: a value that is wrong, kept as written or left out (with the reason).
 * unread: data the tree has no place for.
 * repaired: a broken line that was fixed while reading.
 * housekeeping: record-keeping data (change dates, record numbers) the tree does not need.
 */
export type ImportItemKind = "faulty" | "unread" | "repaired" | "housekeeping";

export interface ImportItem {
  kind: ImportItemKind;
  /** Line number in the file, from 1; 0 for the file as a whole. */
  line: number;
  /** Who or what the line belongs to, e.g. a person's name. */
  where: string;
  personId?: string;
  /** The lines exactly as written in the file. */
  text: string[];
  reason: string;
}

export interface ImportResult {
  tree: FamilyTreeFile;
  items: ImportItem[];
  encoding: string;
  /** The program that wrote the file and the GEDCOM version, when the header says. */
  source?: string;
  version?: string;
  families: number;
}

/** Record types that describe the file itself, not the family. */
const FILE_RECORDS = new Set(["HEAD", "TRLR", "SUBM", "SUBN"]);
const HOUSEKEEPING = new Set(["CHAN", "CREA", "RIN", "_UID", "UID", "REFN", "RFN", "AFN", "_UPD", "EXID", "_FSFTID", "_AIDN"]);

/** Individual events, as the life event type shown in the form. */
export const EVENTS: Record<string, string> = {
  BIRT: "Birth", CHR: "Christening", BAPM: "Baptism", DEAT: "Death", BURI: "Burial", CREM: "Cremation",
  ADOP: "Adoption", BARM: "Bar mitzvah", BASM: "Bas mitzvah", BLES: "Blessing", CHRA: "Adult christening",
  CONF: "Confirmation", FCOM: "First communion", ORDN: "Ordination", NATU: "Naturalization",
  EMIG: "Emigration", IMMI: "Immigration", CENS: "Census", PROB: "Probate", WILL: "Will",
  GRAD: "Graduation", RETI: "Retirement", RESI: "Residence", EVEN: "Event",
  _MILT: "Military service", _MILI: "Military service", MILI: "Military service", _MDCL: "Medical",
  _DEG: "Degree", _ELEC: "Election", _EMPLOY: "Employment", _DNA: "DNA test",
};
/** Attributes with a text value that have no field of their own. */
export const ATTRIBUTES: Record<string, string> = {
  CAST: "Caste", DSCR: "Physical description", IDNO: "Identity number", NCHI: "Number of children",
  NMR: "Number of marriages", PROP: "Property", SSN: "Social security number", TITL: "Title",
};
/** Attributes stored in a person field. */
export const FIELD_ATTRIBUTES: Record<string, DetailProp> = { OCCU: "occupation", RELI: "religion", EDUC: "education", NATI: "nationality" };
/** Family events, as the life event type given to both partners. */
export const FAMILY_EVENTS: Record<string, string> = {
  MARR: "Marriage", DIV: "Divorce", ANUL: "Annulment", ENGA: "Engagement", MARB: "Marriage banns",
  MARC: "Marriage contract", MARL: "Marriage license", MARS: "Marriage settlement", DIVF: "Divorce filed",
  _SEPR: "Separation", CENS: "Census", RESI: "Residence", EVEN: "Event",
};

const isPointer = (value: string) => /^@[^@\s]+@$/.test(value.trim());

/** Reads a .ged file's bytes. */
export function importGedcom(data: ArrayBuffer | Uint8Array): ImportResult {
  const decoded = decodeGedcom(data);
  const result = importGedcomText(decoded.text);
  result.encoding = decoded.encoding;
  result.items.unshift(...decoded.issues.map((i) => ({ kind: "repaired" as const, line: i.line, where: "File", text: i.text ? [i.text] : [], reason: i.reason })));
  return result;
}

export function importGedcomText(text: string): ImportResult {
  const { records, issues } = readGedcom(text);
  const items: ImportItem[] = issues.map((i) => ({ kind: "repaired", line: i.line, where: "File", text: [i.text], reason: i.reason }));
  const tree = emptyTree();
  const used = new Set<GedNode>();
  const use = <T extends GedNode | undefined>(node: T): T => {
    if (node) used.add(node);
    return node;
  };
  const first = (node: GedNode, tag: string) => node.children.find((c) => c.tag === tag);
  const all = (node: GedNode, tag: string) => node.children.filter((c) => c.tag === tag);
  const report = (kind: ImportItemKind, node: GedNode, where: string, reason: string, personId?: string, whole = false) =>
    items.push({ kind, line: node.line, where, text: whole ? rawLines(node) : node.raw, reason, ...(personId ? { personId } : {}) });

  // ---- record ids
  const byXref = new Map<string, GedNode>();
  for (const r of records) {
    if (!r.xref) continue;
    if (byXref.has(r.xref)) report("faulty", r, `Record ${r.xref}`, `The id ${r.xref} is used by more than one record. This copy was still imported, but links to ${r.xref} go to the first one.`);
    else byXref.set(r.xref, r);
  }
  const target = (node: GedNode, tag: string, where: string, personId?: string): GedNode | undefined => {
    const hit = byXref.get(node.value.trim().toUpperCase());
    if (hit?.tag === tag) return hit;
    report("faulty", node, where, hit ? `${node.value} is a ${hit.tag} record, not a ${tag}; the link was left out.` : `${node.value} is not in the file; the link was left out.`, personId);
    return undefined;
  };

  // ---- shared pieces
  const date = (node: GedNode | undefined, where: string, personId?: string): string | undefined => {
    if (!node) return undefined;
    use(node);
    const { text: shown, standard } = fromGedcomDate(node.value);
    if (!standard) report("faulty", node, where, `"${node.value.trim()}" is not a standard GEDCOM date; it was kept as written.`, personId);
    return shown || undefined;
  };
  const noteText = (node: GedNode, where: string, personId?: string): string | undefined => {
    use(node);
    if (!isPointer(node.value)) return node.value.trim() || undefined;
    const record = target(node, "NOTE", where, personId);
    return use(record)?.value.trim() || undefined;
  };
  const sourceTitle = (record: GedNode): string => {
    const title = use(first(record, "TITL")) ?? use(first(record, "ABBR"));
    const author = use(first(record, "AUTH"));
    return [title?.value.trim(), author?.value.trim() && `by ${author.value.trim()}`].filter(Boolean).join(" ") || `Source ${record.xref ?? ""}`.trim();
  };
  const citation = (node: GedNode, where: string, personId?: string): string => {
    use(node);
    let title = node.value.trim();
    if (isPointer(title)) {
      const record = use(target(node, "SOUR", where, personId));
      title = record ? sourceTitle(record) : title;
    }
    const page = use(first(node, "PAGE"))?.value.trim();
    return [title, page].filter(Boolean).join(", ");
  };
  const media = (node: GedNode, where: string, personId?: string): string[] => {
    use(node);
    let record: GedNode | undefined = node;
    if (isPointer(node.value)) record = use(target(node, "OBJE", where, personId));
    if (!record) return [node.value];
    const title = use(first(record, "TITL"))?.value.trim();
    return all(record, "FILE").map((file) => {
      use(file);
      use(first(file, "FORM"));
      const fileTitle = use(first(file, "TITL"))?.value.trim() ?? title;
      return fileTitle ? `${file.value.trim()} (${fileTitle})` : file.value.trim();
    });
  };
  const address = (node: GedNode | undefined): string | undefined => {
    if (!node) return undefined;
    use(node);
    const parts = [node.value.trim(), ...node.children.map((c) => (use(c), c.value.trim()))];
    return parts.filter(Boolean).join(", ") || undefined;
  };

  /** Notes, sources and media of each person, written into their notes at the end. */
  const extras = new Map<Person, { notes: string[]; sources: string[]; media: string[] }>();
  const extrasOf = (p: Person) => extras.get(p) ?? extras.set(p, { notes: [], sources: [], media: [] }).get(p)!;

  /**
   * Date, place and description of an event line, marking what was read. Sources and notes
   * under it go to the person's notes and sources.
   */
  const readEvent = (node: GedNode, type: string, where: string, people: Person[]): LifeEvent => {
    use(node);
    const description: string[] = [];
    const value = node.value.trim();
    if (value && value.toUpperCase() !== "Y" && !isPointer(value)) description.push(value);
    const typeNode = use(first(node, "TYPE"));
    let eventType = type;
    if (typeNode?.value.trim()) {
      if (node.tag === "EVEN" || node.tag === "FACT") eventType = typeNode.value.trim();
      else description.push(typeNode.value.trim());
    }
    const shown = date(first(node, "DATE"), where, people[0]?.id);
    const plac = use(first(node, "PLAC"));
    if (plac) plac.children.filter((c) => c.tag === "FORM").forEach(use);
    const addr = address(first(node, "ADDR"));
    const place = plac?.value.trim() || addr;
    if (plac?.value.trim() && addr) description.push(addr);
    // the cause of a death has its own field
    for (const tag of node.tag === "DEAT" ? ["AGNC", "RELI"] : ["CAUS", "AGNC", "RELI"]) {
      const part = use(first(node, tag))?.value.trim();
      if (part) description.push(part);
    }
    const age = use(first(node, "AGE"))?.value.trim();
    if (age) description.push(`age ${age}`);
    for (const n of all(node, "NOTE")) {
      const note = noteText(n, where, people[0]?.id);
      if (note) description.push(note);
    }
    for (const s of all(node, "SOUR")) {
      const cited = citation(s, where, people[0]?.id);
      for (const p of people) extrasOf(p).sources.push(`${cited} (${eventType})`);
    }
    for (const o of all(node, "OBJE")) for (const p of people) extrasOf(p).media.push(...media(o, where, p.id));
    return {
      type: eventType,
      ...(shown ? { date: shown } : {}),
      ...(place ? { place } : {}),
      ...(description.length ? { description: description.join("; ") } : {}),
    };
  };

  const addField = (person: Person, prop: DetailProp, value: string) => {
    const existing = person[prop];
    person[prop] = existing ? `${existing}; ${value}` : value;
  };
  const addEvent = (person: Person, event: LifeEvent) => {
    person.events = [...(person.events ?? []), event];
  };
  const fieldForType = (type: string): DetailProp | undefined => {
    const t = type.trim().toLowerCase();
    const aliases: Record<string, DetailProp> = { race: "species", "social status": "socioeconomicStatus", "socio-economic status": "socioeconomicStatus", "religious affiliation": "religion" };
    return DETAIL_FIELDS.find((f) => f.key === t || f.label.toLowerCase() === t || ("aliases" in f && (f.aliases as readonly string[]).includes(t)))?.prop ?? aliases[t];
  };

  // ---- names
  interface Name { full: string; prefix?: string; suffix?: string; nick?: string; type?: string }
  const readName = (node: GedNode): Name => {
    use(node);
    const sub = (tag: string) => use(first(node, tag))?.value.trim() || undefined;
    const [givn, surn, npfx, nsfx, nick, spfx, type] = ["GIVN", "SURN", "NPFX", "NSFX", "NICK", "SPFX", "TYPE"].map(sub);
    const m = /^([^/]*)\/([^/]*)\/?(.*)$/.exec(node.value);
    let given = (m ? m[1] : node.value).trim() || givn || "";
    const surname = (m ? m[2] : "").trim() || [spfx, surn].filter(Boolean).join(" ");
    let after = (m ? m[3] : "").trim();
    let suffix = nsfx;
    if (after && (!suffix || after === suffix)) {
      suffix = after;
      after = "";
    }
    if (!m && !node.value.trim()) given = givn ?? "";
    const full = [given, surname, after].filter(Boolean).join(" ").replace(/\s+/g, " ").trim();
    return { full, ...(npfx ? { prefix: npfx } : {}), ...(suffix ? { suffix } : {}), ...(nick ? { nick } : {}), ...(type ? { type: type.toLowerCase() } : {}) };
  };

  // ---- people
  const personOf = new Map<GedNode, Person>();
  const byId = new Map<string, Person>();
  const takenIds = new Set<string>();
  const idOf = new Map<string, string>();
  const famcLinks: { person: Person; node: GedNode; where: string }[] = [];
  const adoptions: { person: Person; node: GedNode; where: string }[] = [];
  const fosterPlacements: { person: Person; node: GedNode; where: string }[] = [];
  const typeOf = (node: GedNode) => (first(node, "TYPE")?.value ?? "").trim().toLowerCase();

  for (const r of records) {
    if (r.tag !== "INDI") continue;
    use(r);
    const names = all(r, "NAME").map(readName);
    const main = names.find((n) => n.full);
    const person = createPerson({ name: main?.full || "Unnamed" });
    if (main?.prefix) person.prefix = main.prefix;
    if (main?.suffix) person.suffix = main.suffix;
    const nicknames = names.flatMap((n) => (n.nick ? [n.nick] : []));
    for (const n of names) {
      if (n === main || !n.full) continue;
      if ((n.type === "birth" || n.type === "maiden") && !person.birthName) person.birthName = n.full;
      else nicknames.push(n.full);
    }
    if (nicknames.length) person.nickname = nicknames.join(", ");
    // ids and lookups are kept here: searching the whole list for every link is far too slow for big files
    person.id = uniqueId(slugify(person.name), takenIds);
    takenIds.add(person.id);
    tree.people.push(person);
    byId.set(person.id, person);
    personOf.set(r, person);
    if (r.xref && byXref.get(r.xref) === r) idOf.set(r.xref, person.id);
    const where = person.name;
    if (!main) report("faulty", r, where, "This person has no name; they were imported as \"Unnamed\".", person.id);
    if (!r.xref) report("faulty", r, where, "This person record has no id (like @I1@), so no family can link to them. They were imported on their own.", person.id);

    const seen = new Set<string>();
    for (const c of r.children) {
      const tag = c.tag;
      if (tag === "NAME") continue;
      if (tag === "SEX") {
        use(c);
        const v = c.value.trim().toUpperCase();
        const gender: Record<string, Gender | null> = { M: "M", MALE: "M", F: "F", FEMALE: "F", X: "X", U: null, UNKNOWN: null, "": null };
        if (v in gender) {
          if (gender[v]) person.gender = gender[v]!;
        } else report("faulty", c, where, `"${c.value.trim()}" is not a GEDCOM sex (M, F, X or U); gender was left empty.`, person.id);
      } else if ((tag === "BIRT" || tag === "DEAT" || tag === "BURI") && !seen.has(tag)) {
        seen.add(tag);
        const cause = tag === "DEAT" ? use(first(c, "CAUS"))?.value.trim() : undefined;
        if (cause) person.causeOfDeath = cause;
        const event = readEvent(c, EVENTS[tag], where, [person]);
        const [dateProp, placeProp] = tag === "BIRT" ? (["birth", "birthPlace"] as const) : tag === "DEAT" ? (["death", "deathPlace"] as const) : (["burialDate", "burialPlace"] as const);
        if (event.date) person[dateProp] = event.date;
        if (event.place) person[placeProp] = event.place;
        if (tag === "DEAT" && !event.date && !event.place && !cause) person.death = "deceased";
        // whatever else was said about it stays as a life event
        if (event.description) {
          if (tag === "BURI") person.funeral = event.description;
          else addEvent(person, event);
        }
      } else if (tag === "EVEN" && typeOf(c) === "foster placement") {
        fosterPlacements.push({ person, node: c, where });
      } else if (tag === "ADOP" && first(c, "FAMC")) {
        adoptions.push({ person, node: c, where });
      } else if (tag in EVENTS || tag === "FACT") {
        const field = tag === "FACT" ? fieldForType(first(c, "TYPE")?.value ?? "") : undefined;
        if (field && c.value.trim() && !first(c, "DATE") && !first(c, "PLAC")) {
          use(c);
          use(first(c, "TYPE"));
          addField(person, field, c.value.trim());
        } else addEvent(person, readEvent(c, EVENTS[tag] ?? "Fact", where, [person]));
      } else if (tag in FIELD_ATTRIBUTES) {
        const event = readEvent(c, tag, where, [person]);
        const when = [event.date, event.place].filter(Boolean).join(", ");
        const value = [event.description, when && `(${when})`].filter(Boolean).join(" ");
        if (value) addField(person, FIELD_ATTRIBUTES[tag], value);
      } else if (tag === "TITL" && !person.prefix && !c.children.length) {
        use(c);
        person.prefix = c.value.trim();
      } else if (tag in ATTRIBUTES) {
        addEvent(person, readEvent(c, ATTRIBUTES[tag], where, [person]));
      } else if (tag === "FAMS") {
        use(c);
        if (!byXref.has(c.value.trim().toUpperCase())) report("faulty", c, where, `${c.value} is not in the file; the link was left out.`, person.id);
      } else if (tag === "FAMC") {
        use(c);
        famcLinks.push({ person, node: c, where });
      } else if (tag === "NOTE") {
        const note = noteText(c, where, person.id);
        if (note) extrasOf(person).notes.push(note);
      } else if (tag === "SOUR") {
        extrasOf(person).sources.push(citation(c, where, person.id));
      } else if (tag === "OBJE") {
        for (const file of media(c, where, person.id)) {
          if (/^https?:\/\//i.test(file)) person.sources = [...(person.sources ?? []), file];
          else extrasOf(person).media.push(file);
        }
      }
      // anything else is listed by the sweep at the end
    }
  }

  // ---- families
  const familyParents = new Map<string, string[]>();
  let families = 0;
  const kindWord = (value: string): ParentKind | "other" => {
    const v = value.trim().toLowerCase();
    if (/^adopt/.test(v)) return "adoptive";
    if (/^foster/.test(v)) return "foster";
    if (/^(birth|natural|biological|bio)$/.test(v) || !v) return "biological";
    return "other";
  };
  /** True when `ancestorId` is `id` or one of its ancestors. */
  const descendsFrom = (id: string, ancestorId: string): boolean => {
    const seen = new Set<string>();
    const stack = [id];
    while (stack.length) {
      const current = stack.pop()!;
      if (current === ancestorId) return true;
      if (seen.has(current)) continue;
      seen.add(current);
      stack.push(...(byId.get(current)?.parents ?? []));
    }
    return false;
  };
  const link = (childId: string, parentId: string, node: GedNode, where: string): boolean => {
    const child = byId.get(childId)!;
    const parent = byId.get(parentId)!;
    if (child.parents.includes(parentId)) return true;
    if (descendsFrom(parentId, childId)) {
      const reason = childId === parentId ? "a person cannot be their own parent" : `that would make ${child.name} their own ancestor (a cycle in the tree)`;
      report("faulty", node, where, `${parent.name} was not linked as a parent of ${child.name}: ${reason}.`, childId);
      return false;
    }
    child.parents.push(parentId);
    return true;
  };
  const setRelation = (aId: string, bId: string, patch: Partial<SpouseRelation>) => {
    for (const [x, y] of [[aId, bId], [bId, aId]]) {
      const rel = byId.get(x)?.spouses.find((s) => s.id === y);
      if (!rel) continue;
      for (const [k, v] of Object.entries(patch)) if (v !== undefined) (rel as unknown as Record<string, unknown>)[k] = v;
    }
  };

  for (const r of records) {
    if (r.tag !== "FAM") continue;
    use(r);
    families++;
    const where0 = `Family ${r.xref ?? ""}`.trim();
    const partner = (tag: string): Person | undefined => {
      const nodes = all(r, tag);
      nodes.slice(1).forEach((n) => report("faulty", n, where0, `A family can only have one ${tag}; this one was not linked.`));
      const node = use(nodes[0]);
      if (!node) return undefined;
      const rec = target(node, "INDI", where0);
      return rec ? personOf.get(rec) : undefined;
    };
    const parents = [partner("HUSB"), partner("WIFE")].filter((p): p is Person => !!p);
    const where = parents.length ? `Family of ${parents.map((p) => p.name).join(" and ")}` : where0;
    if (r.xref) familyParents.set(r.xref, parents.map((p) => p.id));

    // couple
    const [a, b] = parents;
    const withOther = (p: Person) => (p === a ? b : a);
    if (a && b) addSpouse(tree, a.id, b.id);
    let status: SpouseStatus | undefined;
    let start: string | undefined;
    let end: string | undefined;
    let married = false;
    for (const c of r.children) {
      if (!(c.tag in FAMILY_EVENTS)) continue;
      const event = readEvent(c, FAMILY_EVENTS[c.tag], where, parents);
      const kept = { ...event };
      let needsEvent = !!(event.place || event.description);
      if (c.tag === "MARR" && !married) {
        married = true;
        const type = (first(c, "TYPE")?.value ?? "").toLowerCase();
        status = /partner|common|unmarried|cohabit|domestic/.test(type) ? "partner" : status === "divorced" ? status : "married";
        start = event.date;
        delete kept.description;
        if (type && event.description === first(c, "TYPE")!.value.trim()) needsEvent = !!event.place;
        else if (event.description) kept.description = event.description;
      } else if (c.tag === "ENGA" && !married && !start) {
        status = status ?? "engaged";
        start = event.date;
      } else if (c.tag === "EVEN" && (typeOf(c) === "widowed" || typeOf(c) === "relationship ended")) {
        if (typeOf(c) === "widowed") status = "widowed";
        end = end ?? event.date;
      } else if (c.tag === "DIV" || c.tag === "ANUL") {
        status = "divorced";
        end = end ?? event.date;
        needsEvent = needsEvent || c.tag === "ANUL";
      } else needsEvent = true;
      if (!needsEvent) continue;
      for (const p of parents) {
        const other = withOther(p);
        const description = [other ? `with ${other.name}` : "", kept.description].filter(Boolean).join("; ");
        addEvent(p, { type: kept.type, ...(kept.date ? { date: kept.date } : {}), ...(kept.place ? { place: kept.place } : {}), ...(description ? { description } : {}) });
      }
    }
    if (a && b) setRelation(a.id, b.id, { ...(status ? { status } : {}), ...(start ? { startDate: start } : {}), ...(end ? { endDate: end } : {}) });

    for (const n of all(r, "NOTE")) {
      const note = noteText(n, where, a?.id);
      if (note) for (const p of parents) extrasOf(p).notes.push(withOther(p) ? `Family note (with ${withOther(p)!.name}): ${note}` : `Family note: ${note}`);
    }
    for (const s of all(r, "SOUR")) {
      const cited = citation(s, where, a?.id);
      for (const p of parents) extrasOf(p).sources.push(`${cited} (family)`);
    }

    // children
    for (const c of all(r, "CHIL")) {
      use(c);
      const rec = target(c, "INDI", where);
      const child = rec && personOf.get(rec);
      if (!child) continue;
      for (const [tag, parent] of [["_FREL", a], ["_MREL", b]] as const) {
        const linked = parent && link(child.id, parent.id, c, where);
        const rel = use(first(c, tag));
        if (!rel || !parent || !linked) continue;
        const kind = kindWord(rel.value);
        if (kind === "other") report("faulty", rel, where, `"${rel.value.trim()}" is not a parent category the plugin knows (birth, adopted or foster); ${parent.name} was linked as a biological parent.`, child.id);
        else setParentLink(tree, child.id, parent.id, kind);
      }
    }
  }

  // ---- links written on the child: FAMC with a pedigree, and adoptions
  for (const { person, node, where } of famcLinks) {
    const parents = familyParents.get(node.value.trim().toUpperCase());
    if (!parents) {
      report("faulty", node, where, `${node.value} is not a family in the file; the link to the parents was left out.`, person.id);
      continue;
    }
    const linked = parents.filter((id) => link(person.id, id, node, where));
    const pedi = use(first(node, "PEDI"));
    if (!pedi) continue;
    const kind = kindWord(pedi.value);
    if (kind === "other") {
      report("faulty", pedi, where, `"${pedi.value.trim()}" is not a parent category the plugin knows (birth, adopted or foster); the parents were linked as biological.`, person.id);
      continue;
    }
    for (const id of linked) if (parentKind(person, id) === "biological") setParentLink(tree, person.id, id, kind);
  }
  for (const { person, node, where } of adoptions) {
    use(node);
    const famc = use(first(node, "FAMC"))!;
    const parents = familyParents.get(famc.value.trim().toUpperCase());
    const event = readEvent(node, "Adoption", where, [person]);
    if (!parents) {
      report("faulty", famc, where, `${famc.value} is not a family in the file; the adoption was kept as a life event.`, person.id);
      addEvent(person, event);
      continue;
    }
    const who = (use(first(famc, "ADOP"))?.value.trim().toUpperCase() || "BOTH");
    const fam = records.find((r) => r.tag === "FAM" && r.xref === famc.value.trim().toUpperCase())!;
    const pick = (tag: string) => {
      const rec = byXref.get(first(fam, tag)?.value.trim().toUpperCase() ?? "");
      return rec ? personOf.get(rec)?.id : undefined;
    };
    const adopters = (who === "HUSB" ? [pick("HUSB")] : who === "WIFE" ? [pick("WIFE")] : parents).filter((id): id is string => !!id);
    for (const id of adopters) if (link(person.id, id, node, where)) setParentLink(tree, person.id, id, "adoptive", event.date);
    if (event.place || event.description) addEvent(person, event);
  }

  // a foster placement date belongs to the foster parents
  for (const { person, node, where } of fosterPlacements) {
    const event = readEvent(node, "Foster placement", where, [person]);
    const links = (person.parentLinks ?? []).filter((l) => l.kind === "foster" && !l.date);
    if (event.date) for (const l of links) setParentLink(tree, person.id, l.id, "foster", event.date);
    if (!links.length || !event.date || event.place || event.description) addEvent(person, event);
  }

  // ---- notes, sources and media go into each person's notes
  const safe = (text: string) => text.split("\n").map((l) => (/^\s*#/.test(l) ? `\\${l.trimStart()}` : l.trimEnd())).join("\n");
  for (const [person, x] of extras) {
    const parts: string[] = x.notes.map(safe);
    if (x.sources.length) parts.push(["### Sources", ...x.sources.map((s) => `- ${safe(s).replace(/\n/g, " ")}`)].join("\n"));
    if (x.media.length) parts.push(["### Media files", ...x.media.map((m) => `- ${safe(m).replace(/\n/g, " ")}`)].join("\n"));
    const body = parts.join("\n\n").replace(/^\n+|\s+$/g, "");
    if (body) person.body = body;
  }

  // ---- sweep: every line nobody read is listed
  const names = new Map<GedNode, { where: string; personId?: string }>();
  for (const [r, p] of personOf) names.set(r, { where: p.name, personId: p.id });
  const describe = (r: GedNode) => {
    const known = names.get(r);
    if (known) return known;
    if (r.tag === "FAM") {
      const ids = familyParents.get(r.xref ?? "") ?? [];
      return { where: ids.length ? `Family of ${ids.map((id) => byId.get(id)!.name).join(" and ")}` : `Family ${r.xref ?? ""}`.trim() };
    }
    return { where: `${r.tag} record ${r.xref ?? ""}`.trim() };
  };
  const sweep = (node: GedNode, where: string, personId?: string) => {
    for (const c of node.children) {
      if (used.has(c)) sweep(c, where, personId);
      else if (HOUSEKEEPING.has(c.tag)) report("housekeeping", c, where, "Record-keeping data (change dates, record numbers); the tree does not need it.", personId, true);
      else report("unread", c, where, `The tree has no place for GEDCOM "${c.tag}" here.`, personId, true);
    }
  };
  let source: string | undefined;
  let version: string | undefined;
  for (const r of records) {
    if (r.tag === "HEAD") {
      const sour = first(r, "SOUR");
      source = [first(sour ?? r, "NAME")?.value || sour?.value, first(sour ?? r, "VERS")?.value].filter(Boolean).join(" ") || undefined;
      version = first(first(r, "GEDC") ?? r, "VERS")?.value;
      continue;
    }
    if (FILE_RECORDS.has(r.tag)) continue;
    const { where, personId } = describe(r);
    if (!used.has(r)) {
      const why = ["NOTE", "SOUR", "OBJE"].includes(r.tag) ? "Nobody in the file links to it." : `GEDCOM "${r.tag}" records are not imported.`;
      report("unread", r, where, why, undefined, true);
    } else sweep(r, where, personId);
  }

  items.sort((x, y) => x.line - y.line);
  return { tree: normalizeTree(tree), items, encoding: "UTF-8", families, ...(source ? { source } : {}), ...(version ? { version } : {}) };
}
