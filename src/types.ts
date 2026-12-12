import { copyEvents, Details, LifeEvent, pickDetails } from "./fields";
import { safePosition, safeZoom } from "./image";

export type Gender = "M" | "F" | "X";
export type SpouseStatus = "married" | "divorced" | "widowed" | "partner" | "engaged";
/** Position of one of the palette's three extra colours. */
export type ColorSlot = 0 | 1 | 2;

export interface SpouseRelation {
  id: string;
  status: SpouseStatus;
  startDate?: string;
  endDate?: string;
  /** Words on the spouse line the plugin doesn't know, kept as written. */
  extra?: string[];
  /** Only mirrors a guest's spouse line (written in the guest's tree), so it is not written here. */
  linked?: boolean;
}

/** Where a guest card really lives: the tree and the person's id there. */
export interface GuestOf {
  tree: string;
  id: string;
  /** The guest's relations here when read, to see at save time whether they changed. */
  loaded?: string;
}

/** How a child is related to one parent. "biological" is the default and is never stored. */
export type ParentKind = "biological" | "adoptive" | "foster";

/** A parent who is not a biological parent, with the date of the adoption or placement. */
export interface ParentLink {
  id: string;
  kind: Exclude<ParentKind, "biological">;
  date?: string;
}

/** A named, coloured set of people (like a Canvas group, but for cards anywhere in the tree). */
export interface TreeGroup {
  id: string;
  name: string;
  color: string;
  /** Other settings written on the group in the properties, kept as written. */
  meta?: Record<string, unknown>;
}

/** Besides these, a person has the optional text fields listed in fields.ts. */
export interface Person extends Details {
  id: string;
  name: string;
  gender?: Gender;
  birth?: string;
  death?: string;
  note?: string;
  color?: string; // custom hex colour
  colorSlot?: ColorSlot; // palette colour; follows the selected palette
  image?: string;
  imagePosition?: string; // where the picture is cropped, e.g. "50% 50%"
  imageZoom?: number; // above 1 when zoomed in
  showWholeImage?: boolean; // fit the whole image instead of cropping it
  parents: string[];
  /** Adoptive or foster parents; each id is also in parents. */
  parentLinks?: ParentLink[];
  spouses: SpouseRelation[];
  groups?: string[]; // TreeGroup ids
  events?: LifeEvent[];
  /** Attached files and web pages: vault paths, web addresses or links as written. */
  sources?: string[];
  /** Free text under the person's heading in the tree note, kept exactly as written. */
  body?: string;
  /** Property lines the plugin doesn't know (e.g. "- occupation: baker"), kept as written. */
  extra?: string[];
  /** Indented lines written under a known property (keyed by its main name), kept as written. */
  details?: Record<string, string[]>;
  /**
   * Vault path of the person's own note, when they have one. That note is then
   * the only copy of their information: its properties hold the details and its
   * text is the person's `body`.
   */
  file?: string;
  /** Other properties of the person's own note (tags, aliases…), kept as written. */
  noteMeta?: Record<string, unknown>;
  /**
   * Set on a person of another tree shown here because of a link (a "guest").
   * Guests are never written into this tree; their id is the link to them.
   */
  guest?: GuestOf;
}

export interface FamilyTreeFile {
  version: 1;
  people: Person[];
  groups: TreeGroup[];
  /** Text between the frontmatter and the first person (e.g. a title), kept as written. */
  preamble?: string;
  /** Other frontmatter properties (tags, aliases…), kept as written. */
  meta?: Record<string, unknown>;
  /** Links to person notes that could not be read; kept so the tree never loses them. */
  unloadedNotes?: string[];
  /** References to people of other trees, kept as written; they are written back as links. */
  foreignRefs?: string[];
  /** Problems found while reading the note (never saved). */
  warnings?: string[];
}

export function emptyTree(): FamilyTreeFile {
  return { version: 1, people: [], groups: [] };
}

function stringArray(value: unknown): string[] {
  return Array.isArray(value) ? value.filter((v): v is string => typeof v === "string") : [];
}

export function normalizeTree(raw: unknown): FamilyTreeFile {
  const root = (raw ?? {}) as Record<string, unknown>;
  const rawPeople = Array.isArray(root.people) ? root.people : [];
  const people: Person[] = [];

  for (const item of rawPeople) {
    if (!item || typeof item !== "object") continue;
    const p = item as Record<string, unknown>;
    if (typeof p.id !== "string" || !p.id) continue;
    
    const gender = p.gender === "M" || p.gender === "F" || p.gender === "X" ? p.gender : undefined;
    
    const rawSpouses = Array.isArray(p.spouses) ? p.spouses : [];
    const spouses: SpouseRelation[] = [];
    for (const s of rawSpouses) {
      if (typeof s === "string") {
        spouses.push({ id: s, status: "married" });
      } else if (s && typeof s === "object" && typeof (s as any).id === "string") {
        spouses.push({
          id: (s as any).id,
          status: (s as any).status || "married",
          startDate: typeof (s as any).startDate === "string" ? (s as any).startDate : undefined,
          endDate: typeof (s as any).endDate === "string" ? (s as any).endDate : undefined,
          ...(stringArray((s as any).extra).length ? { extra: stringArray((s as any).extra) } : {}),
        });
      }
    }

    const parents = stringArray(p.parents);
    const parentLinks: ParentLink[] = [];
    for (const l of Array.isArray(p.parentLinks) ? p.parentLinks : []) {
      const link = (l ?? {}) as Record<string, unknown>;
      if (typeof link.id !== "string" || !parents.includes(link.id) || parentLinks.some((x) => x.id === link.id)) continue;
      if (link.kind !== "adoptive" && link.kind !== "foster") continue;
      parentLinks.push({ id: link.id, kind: link.kind, ...(typeof link.date === "string" && link.date ? { date: link.date } : {}) });
    }

    const events = copyEvents(p.events);
    people.push({
      ...pickDetails(p),
      ...(events.length ? { events } : {}),
      id: p.id,
      name: typeof p.name === "string" && p.name.trim() ? p.name : "Unnamed",
      gender,
      birth: typeof p.birth === "string" ? p.birth : undefined,
      death: typeof p.death === "string" ? p.death : undefined,
      note: typeof p.note === "string" ? p.note : undefined,
      color: typeof p.color === "string" ? p.color : undefined,
      colorSlot: p.colorSlot === 0 || p.colorSlot === 1 || p.colorSlot === 2 ? p.colorSlot : undefined,
      image: typeof p.image === "string" ? p.image : undefined,
      imagePosition: safePosition(p.imagePosition),
      imageZoom: safeZoom(p.imageZoom),
      showWholeImage: p.showWholeImage === true ? true : undefined,
      parents,
      ...(parentLinks.length ? { parentLinks } : {}),
      spouses,
      groups: stringArray(p.groups).length ? stringArray(p.groups) : undefined,
      ...(stringArray(p.sources).length ? { sources: stringArray(p.sources) } : {}),
      body: typeof p.body === "string" && p.body.trim() ? p.body : undefined,
      extra: stringArray(p.extra).length ? stringArray(p.extra) : undefined,
      ...(p.details && typeof p.details === "object" ? { details: p.details as Record<string, string[]> } : {}),
      ...(typeof p.file === "string" && p.file ? { file: p.file } : {}),
      ...(p.noteMeta && typeof p.noteMeta === "object" && Object.keys(p.noteMeta).length ? { noteMeta: p.noteMeta as Record<string, unknown> } : {}),
    });
  }

  const groups: TreeGroup[] = [];
  for (const g of Array.isArray(root.groups) ? root.groups : []) {
    if (!g || typeof g !== "object") continue;
    const r = g as Record<string, unknown>;
    if (typeof r.id !== "string" || !r.id) continue;
    groups.push({
      id: r.id,
      name: typeof r.name === "string" && r.name.trim() ? r.name : "Group",
      color: typeof r.color === "string" ? r.color : "#7c6cf0",
      ...(r.meta && typeof r.meta === "object" ? { meta: r.meta as Record<string, unknown> } : {}),
    });
  }
  // drop references to groups that no longer exist
  const valid = new Set(groups.map((g) => g.id));
  for (const p of people) {
    if (p.groups) p.groups = p.groups.filter((id) => valid.has(id));
    if (p.groups && !p.groups.length) p.groups = undefined;
  }

  return {
    version: 1,
    people,
    groups,
    preamble: typeof root.preamble === "string" ? root.preamble : undefined,
    meta: root.meta && typeof root.meta === "object" ? (root.meta as Record<string, unknown>) : undefined,
    ...(stringArray(root.unloadedNotes).length ? { unloadedNotes: stringArray(root.unloadedNotes) } : {}),
    ...(stringArray(root.foreignRefs).length ? { foreignRefs: stringArray(root.foreignRefs) } : {}),
    warnings: stringArray(root.warnings).length ? stringArray(root.warnings) : undefined,
  };
}