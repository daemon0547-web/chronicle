import { copyEvents, pickDetails } from "./fields";
import { FamilyTreeFile, ParentKind, Person, SpouseRelation, TreeGroup } from "./types";

export interface BranchOptions {
  rootId?: string;
  ancestors?: number;
  descendants?: number;
  /** Group id or name: only show members of this group. */
  group?: string;
}

/** "Catalina de Aragón" → "catalina-de-aragon". Ids are written into the tree file, so keep them readable. */
export function slugify(text: string, fallback = "person"): string {
  const slug = text
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
  return slug || fallback;
}

/** `base`, or `base-2`, `base-3`… whichever is not taken yet. */
export function uniqueId(base: string, taken: Set<string>): string {
  let id = base;
  for (let n = 2; taken.has(id); n++) id = `${base}-${n}`;
  return id;
}

/** True for the random ids older versions generated (uuids and `p-…`). */
function isRandomId(id: string): boolean {
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id) || /^p-[a-z0-9]+-[a-z0-9]+$/.test(id);
}

/**
 * Replaces random ids with readable ones (people and groups), updating every reference.
 * Returns old → new id for people, so callers can tell the user what changed.
 */
export function readableIds(tree: FamilyTreeFile): Map<string, string> {
  const people = new Map<string, string>();
  const takenP = new Set(tree.people.filter((p) => !isRandomId(p.id)).map((p) => p.id));
  for (const p of tree.people) {
    if (!isRandomId(p.id)) continue;
    const id = uniqueId(slugify(p.name), takenP);
    takenP.add(id);
    people.set(p.id, id);
  }
  const groups = new Map<string, string>();
  const takenG = new Set(tree.groups.filter((g) => !isRandomId(g.id)).map((g) => g.id));
  for (const g of tree.groups) {
    if (!isRandomId(g.id)) continue;
    const id = uniqueId(slugify(g.name, "group"), takenG);
    takenG.add(id);
    groups.set(g.id, id);
  }
  const mp = (id: string) => people.get(id) ?? id;
  const mg = (id: string) => groups.get(id) ?? id;
  for (const p of tree.people) {
    p.id = mp(p.id);
    p.parents = p.parents.map(mp);
    for (const s of p.spouses) s.id = mp(s.id);
    if (p.groups) p.groups = p.groups.map(mg);
  }
  for (const g of tree.groups) g.id = mg(g.id);
  return people;
}

export function findPerson(tree: FamilyTreeFile, id: string): Person | undefined {
  return tree.people.find((p) => p.id === id);
}

function requirePerson(tree: FamilyTreeFile, id: string): Person {
  const person = findPerson(tree, id);
  if (!person) throw new Error("Person not found.");
  return person;
}

export function childrenOf(tree: FamilyTreeFile, id: string): Person[] {
  return tree.people.filter((p) => p.parents.includes(id));
}

/** True for an http(s) address, as opposed to an uploaded image stored as a data URL. */
export function isWebLink(value: string): boolean {
  return /^https?:\/\/\S+$/i.test(value);
}

/** A complete link wins and an emptied link box removes a linked image; half-typed text changes nothing. */
export function resolveImage(current: string, linkText: string): string {
  const link = linkText.trim();
  if (isWebLink(link)) return link;
  return !link && isWebLink(current) ? "" : current;
}

/** The link inside a "Linked note" value, which may be a path, a name or a [[wikilink|alias]]. */
export function noteLink(note: string | undefined): string {
  return (note ?? "").trim().replace(/^\[\[(.*)\]\]$/, "$1").split("|")[0].trim();
}

/** What a source points to and how to show it. */
export function sourceLink(source: string): { target: string; label: string; web: boolean } {
  const markdown = /^!?\[([^\]]*)\]\(<?(.+?)>?\)$/.exec(source);
  const [path, alias] = markdown
    ? [markdown[2], markdown[1]]
    : source.replace(/^!?\[\[(.*)\]\]$/, "$1").split("|");
  const web = /^https?:\/\//i.test(path);
  const target = markdown && !web ? path.replace(/%20/g, " ") : path.trim();
  return { target, label: alias?.trim() || (web ? target : target.split("/").pop()!), web };
}

export function createPerson(data: Partial<Person> = {}): Person {
  const events = copyEvents(data.events);
  return {
    ...pickDetails(data),
    ...(events.length ? { events } : {}),
    id: data.id ?? "", // filled with a readable id by addPerson
    name: data.name?.trim() || "Unnamed",
    gender: data.gender,
    birth: data.birth?.trim() || undefined,
    death: data.death?.trim() || undefined,
    note: data.note?.trim() || undefined,
    color: data.color,
    colorSlot: data.colorSlot,
    image: data.image,
    imagePosition: data.imagePosition,
    imageZoom: data.imageZoom,
    showWholeImage: data.showWholeImage,
    parents: data.parents ? [...data.parents] : [],
    spouses: data.spouses ? [...data.spouses] : [],
    groups: data.groups?.length ? [...data.groups] : undefined,
  };
}

export function addPerson(tree: FamilyTreeFile, person: Person): void {
  if (!person.id) person.id = uniqueId(slugify(person.name), new Set(tree.people.map((p) => p.id)));
  if (tree.people.some((p) => p.id === person.id)) throw new Error("Duplicate person id.");
  tree.people.push(person);
}

export function isAncestor(tree: FamilyTreeFile, ancestorId: string, nodeId: string): boolean {
  const seen = new Set<string>();
  const stack = [nodeId];
  while (stack.length) {
    const id = stack.pop()!;
    if (id === ancestorId) return true;
    if (seen.has(id)) continue;
    seen.add(id);
    const person = findPerson(tree, id);
    if (person) stack.push(...person.parents);
  }
  return false;
}

export function addParent(tree: FamilyTreeFile, childId: string, parentId: string): void {
  const child = requirePerson(tree, childId);
  const parent = requirePerson(tree, parentId);
  if (child.id === parent.id) throw new Error("A person cannot be their own parent.");
  if (child.parents.includes(parentId)) return;
  if (isAncestor(tree, childId, parentId)) throw new Error("That would create a cycle in the tree.");
  child.parents.push(parentId);
}

export function addSpouse(tree: FamilyTreeFile, aId: string, bId: string): void {
  const a = requirePerson(tree, aId);
  const b = requirePerson(tree, bId);
  if (a.id === b.id) throw new Error("A person cannot be their own spouse.");
  if (!a.spouses.some((s) => s.id === bId)) a.spouses.push({ id: bId, status: "married" });
  if (!b.spouses.some((s) => s.id === aId)) b.spouses.push({ id: aId, status: "married" });
}

/**
 * Gives a child two married parents: "Mom" and "Dad", or only the one that is missing.
 * Returns the new people; a child that already has two parents gets none.
 */
export function addMissingParents(tree: FamilyTreeFile, childId: string): Person[] {
  const child = requirePerson(tree, childId);
  const existing = child.parents.flatMap((id) => findPerson(tree, id) ?? []);
  if (existing.length >= 2) return [];

  const mom: Partial<Person> = { name: "Mom", gender: "F" };
  const dad: Partial<Person> = { name: "Dad", gender: "M" };
  let missing = [mom, dad];
  if (existing.length) {
    const have = existing[0].gender;
    missing = [have === "F" ? dad : have === "M" ? mom : { name: "Parent" }];
  }

  const added = missing.map((data) => createPerson(data));
  for (const parent of added) {
    addPerson(tree, parent);
    addParent(tree, childId, parent.id);
  }
  const [first, second] = [...existing, ...added];
  addSpouse(tree, first.id, second.id);
  return added;
}

export function unlinkParent(tree: FamilyTreeFile, childId: string, parentId: string): void {
  const child = findPerson(tree, childId);
  if (!child) return;
  child.parents = child.parents.filter((id) => id !== parentId);
  dropParentLinks(child, (id) => id === parentId);
}

/** Removes the adoptive/foster entries that match; the field goes away when empty. */
function dropParentLinks(person: Person, drop: (id: string) => boolean): void {
  if (!person.parentLinks) return;
  const kept = person.parentLinks.filter((l) => !drop(l.id));
  if (kept.length) person.parentLinks = kept;
  else delete person.parentLinks;
}

/** How a child is related to one of their parents. */
export function parentKind(child: Person, parentId: string): ParentKind {
  return child.parentLinks?.find((l) => l.id === parentId)?.kind ?? "biological";
}

/** Sets a parent as biological, adoptive or foster, with the date of the adoption or placement. */
export function setParentLink(tree: FamilyTreeFile, childId: string, parentId: string, kind: ParentKind, date?: string): void {
  const child = requirePerson(tree, childId);
  if (!child.parents.includes(parentId)) throw new Error("That person is not a parent of this child.");
  dropParentLinks(child, (id) => id === parentId);
  if (kind === "biological") return;
  const trimmed = date?.trim();
  child.parentLinks = [...(child.parentLinks ?? []), { id: parentId, kind, ...(trimmed ? { date: trimmed } : {}) }];
}

export function unlinkSpouse(tree: FamilyTreeFile, aId: string, bId: string): void {
  for (const [x, y] of [
    [aId, bId],
    [bId, aId],
  ]) {
    const person = findPerson(tree, x);
    if (person) person.spouses = person.spouses.filter((s) => s.id !== y);
  }
}

export function removePerson(tree: FamilyTreeFile, id: string): void {
  tree.people = tree.people.filter((p) => p.id !== id);
  for (const person of tree.people) {
    person.parents = person.parents.filter((x) => x !== id);
    dropParentLinks(person, (x) => x === id);
    person.spouses = person.spouses.filter((x) => x.id !== id);
  }
}

export function subtree(tree: FamilyTreeFile, opts: BranchOptions): FamilyTreeFile {
  if (!opts.rootId) return tree;
  // root may be an id or, for hand-written embeds, a name
  const key = opts.rootId.trim().toLowerCase();
  const root = findPerson(tree, opts.rootId) ?? tree.people.find((p) => p.name.trim().toLowerCase() === key);
  if (!root) return tree;

  const byId = new Map(tree.people.map((p) => [p.id, p]));
  const included = new Set<string>([root.id]);

  let frontier: Person[] = [root];
  const up = opts.ancestors ?? Infinity;
  for (let depth = 0; depth < up && frontier.length; depth++) {
    const next: Person[] = [];
    for (const person of frontier) {
      for (const parentId of person.parents) {
        const parent = byId.get(parentId);
        if (parent && !included.has(parent.id)) {
          included.add(parent.id);
          next.push(parent);
        }
      }
    }
    frontier = next;
  }

  frontier = [root];
  const down = opts.descendants ?? Infinity;
  for (let depth = 0; depth < down && frontier.length; depth++) {
    const next: Person[] = [];
    for (const person of frontier) {
      for (const child of childrenOf(tree, person.id)) {
        if (!included.has(child.id)) {
          included.add(child.id);
          next.push(child);
        }
      }
    }
    frontier = next;
  }

  for (const id of [...included]) {
    const person = byId.get(id)!;
    for (const spouse of person.spouses) {
      if (byId.has(spouse.id)) included.add(spouse.id);
    }
  }

  return {
    version: 1,
    groups: tree.groups,
    people: tree.people
      .filter((p) => included.has(p.id))
      .map((p) => onlyLinksTo(p, included)),
  };
}
/** A copy of the person whose family links only point at the people kept. */
function onlyLinksTo(p: Person, included: Set<string>): Person {
  const { parentLinks, ...rest } = p;
  const kept = parentLinks?.filter((l) => included.has(l.id));
  return {
    ...rest,
    ...(kept?.length ? { parentLinks: kept } : {}),
    parents: p.parents.filter((id) => included.has(id)),
    spouses: p.spouses.filter((s) => included.has(s.id)),
  };
}

/** Updates a couple's relationship on BOTH people so the data never diverges. */
export function updateSpouseRelation(
  tree: FamilyTreeFile,
  aId: string,
  bId: string,
  patch: Pick<SpouseRelation, "status" | "startDate" | "endDate">
): void {
  for (const [x, y] of [
    [aId, bId],
    [bId, aId],
  ]) {
    const person = findPerson(tree, x);
    if (!person) continue;
    let rel = person.spouses.find((s) => s.id === y);
    if (!rel) {
      rel = { id: y, status: patch.status };
      person.spouses.push(rel);
    }
    rel.status = patch.status;
    rel.startDate = patch.startDate;
    rel.endDate = patch.endDate;
  }
}


// ---------- groups ----------

const GROUP_PALETTE = ["#e5484d", "#3e8ef7", "#30a46c", "#f5a524", "#8e4ec6", "#12a594", "#d6409f", "#6e56cf"];

export function findGroup(tree: FamilyTreeFile, ref: string): TreeGroup | undefined {
  const key = ref.trim().toLowerCase();
  return tree.groups.find((g) => g.id === ref) ?? tree.groups.find((g) => g.name.trim().toLowerCase() === key);
}

export function createGroup(tree: FamilyTreeFile, name: string, color?: string): TreeGroup {
  const group: TreeGroup = {
    id: uniqueId(slugify(name, "group"), new Set(tree.groups.map((g) => g.id))),
    name: name.trim() || "Group",
    color: color ?? GROUP_PALETTE[tree.groups.length % GROUP_PALETTE.length],
  };
  tree.groups.push(group);
  return group;
}

export function removeGroup(tree: FamilyTreeFile, groupId: string): void {
  tree.groups = tree.groups.filter((g) => g.id !== groupId);
  for (const p of tree.people) {
    if (!p.groups) continue;
    p.groups = p.groups.filter((id) => id !== groupId);
    if (!p.groups.length) p.groups = undefined;
  }
}

/** Keeps only members of a group, plus the links between them. */
export function groupView(tree: FamilyTreeFile, ref: string): FamilyTreeFile {
  const group = findGroup(tree, ref);
  if (!group) return { ...tree, people: [] };
  const included = new Set(tree.people.filter((p) => p.groups?.includes(group.id)).map((p) => p.id));
  return {
    version: 1,
    groups: tree.groups,
    people: tree.people
      .filter((p) => included.has(p.id))
      .map((p) => onlyLinksTo(p, included)),
  };
}

/** Everything a view/embed can filter by: branch first, then group. */
export function applyView(tree: FamilyTreeFile, opts: BranchOptions): FamilyTreeFile {
  const branch = subtree(tree, opts);
  return opts.group ? groupView(branch, opts.group) : branch;
}

