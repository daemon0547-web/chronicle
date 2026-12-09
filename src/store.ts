import { App, base64ToArrayBuffer, normalizePath, TFile } from "obsidian";
import { getCustomValue, setCustomValue, treeFields } from "./customFields";
import { Direction, FileChange, TreeHistory } from "./history";
import {
  hasBrokenFrontmatter,
  headingsFor,
  isTreeNote,
  PERSON_KEY,
  PersonNoteInput,
  personNoteLinks,
  parseTreeMarkdown,
  personNoteWriter,
  serializePersonNote,
  serializeTree,
  splitFrontmatter,
  TREE_KEY,
  WriteOptions,
} from "./markdown";
import { addParent, addSpouse, createPerson, findPerson, noteLink, readableIds, removePerson, slugify, uniqueId } from "./service";
import { emptyTree, FamilyTreeFile, normalizeTree, Person } from "./types";

/** Extensions of tree files written by older versions (JSON inside). */
const LEGACY_EXT = ["familytree", "json"];
/** Folder next to a tree that holds its pictures and files, unless settings name another. */
const ASSETS = "assets";

/** Where a tree lists the trees it shares people with. */
const LINKED_KEY = "linked-trees";
/** Folder name of the plugin, where backups of linked trees are kept. */
const PLUGIN_ID = "chronicle";
/** Backups kept per tree. */
const BACKUPS_KEPT = 20;

/**
 * Everything a tree holds, as text to compare: `skip` leaves out the relations of
 * those people. Links to other trees and person-note link texts are left out:
 * they come from where the tree is read, not from what it says.
 */
function treeShape(tree: FamilyTreeFile, skip?: Set<string>): string {
  const { [LINKED_KEY]: _linked, ...meta } = tree.meta ?? {};
  const people = tree.people.map(({ note: _note, ...p }) =>
    skip?.has(p.id) ? { ...p, parents: [], parentLinks: undefined, spouses: [] } : p
  );
  return JSON.stringify({ meta: skip ? meta : tree.meta ?? {}, people, groups: tree.groups, preamble: tree.preamble ?? "" });
}

/** Headings of the people written in the tree note itself (not guests, not those with a note of their own). */
const localHeadings = (tree: FamilyTreeFile): Map<string, string> => headingsFor(tree.people.filter((p) => !p.file && !p.guest));

/** "Trees/B#Ben|Ben" → file "Trees/B", heading "Ben". */
function splitRef(ref: string): { file: string; head: string } {
  const target = ref.split("|")[0].trim();
  const hash = target.indexOf("#");
  return hash < 0 ? { file: target, head: "" } : { file: target.slice(0, hash).trim(), head: target.slice(hash + 1).trim() };
}

/** Adds a tree to another's `linked-trees`; true when it was not there yet. */
function addLinkedTree(tree: FamilyTreeFile, link: string): boolean {
  const meta = { ...(tree.meta ?? {}) };
  const list = Array.isArray(meta[LINKED_KEY]) ? (meta[LINKED_KEY] as unknown[]).filter((x): x is string => typeof x === "string") : [];
  const plain = (x: string) => x.replace(/^\s*\[\[|\]\]\s*$/g, "").split("|")[0].trim().toLowerCase();
  if (list.some((x) => plain(x) === link.toLowerCase())) return false;
  meta[LINKED_KEY] = [...list, `[[${link}]]`];
  tree.meta = meta;
  return true;
}

/** Key of a tree's link to a person note. */
const noteKey = (treePath: string, link: string): string => `${treePath}\n${link.replace(/\.md$/i, "").toLowerCase()}`;

/** A single file or folder name that works on disk and inside [[links]]. */
function safeName(name: string): string {
  return name.replace(/[\\/:*?"<>|#^[\]\x00-\x1f]/g, "-").replace(/^\.+/, "").trim() || "file";
}

/** A folder path inside the vault: no empty, "." or ".." parts. */
function cleanFolder(path: string): string {
  return path
    .split(/[\\/]/)
    .map((part) => part.trim())
    .filter((part) => part && part !== "." && part !== "..")
    .map(safeName)
    .join("/");
}

/**
 * Trees are Markdown notes with `family-tree: 1` in the frontmatter.
 * Photos and attached files are normal files in the vault, referenced from the
 * note and kept in "<assets folder>/<tree name>/".
 */
export class TreeStore {
  /** Last pending change per tree, so changes run one after another. */
  private queues = new Map<string, Promise<unknown>>();
  /** Undo and redo of saves, per tree. */
  readonly history = new TreeHistory();
  /** Which tree each person note belongs to, so editing a note can redraw its tree. */
  private noteOwners = new Map<string, string>();
  /** The last text seen of each person note, by tree and link, so a deleted note can be put back. */
  private knownNotes = new Map<string, { path: string; text: string }>();
  /** Changes to linked trees that saves started, still being written. */
  private followUps: Promise<void>[] = [];
  /** Called when a change to a linked tree was refused or put back, so the user can be told. */
  onLinkedWriteFailed?: (treePath: string, error: Error) => void;
  /** Called after Chronicle changed a linked tree on its own, so it can be redrawn. */
  onWrittenElsewhere?: (treePath: string) => void;
  /** Which trees each tree is linked with, both ways, as far as this session has read. */
  private links = new Map<string, Set<string>>();
  /** Notes Chronicle itself sent to the trash (undo), so their deletion is not reported as a problem. */
  private ownDeletes = new Set<string>();

  constructor(private app: App, private getFolderPath: () => string, private getAssetsPath: () => string = () => "") {}

  folder(): string {
    const trimmed = this.getFolderPath().trim().replace(/^\/+|\/+$/g, "");
    return trimmed || "Family Trees";
  }

  /** True if Obsidian's metadata says this note is a tree. */
  isTree(file: TFile | null | undefined): file is TFile {
    if (!file || file.extension !== "md") return false;
    const fm = this.app.metadataCache.getFileCache(file)?.frontmatter;
    return !!fm && TREE_KEY in fm;
  }

  isTreePath(path: string): boolean {
    return this.isTree(this.app.vault.getFileByPath(normalizePath(path)));
  }

  /** Every tree note in the vault, wherever it lives. */
  listTrees(): TFile[] {
    return this.app.vault
      .getMarkdownFiles()
      .filter((f) => this.isTree(f))
      .sort((a, b) => a.basename.localeCompare(b.basename));
  }

  async ensureFolder(path = this.folder()): Promise<void> {
    let current = "";
    for (const part of path.split("/")) {
      current = current ? `${current}/${part}` : part;
      if (this.app.vault.getAbstractFileByPath(current)) continue;
      try {
        await this.app.vault.createFolder(current);
      } catch (error) {
        // it can exist under different capitals, which is the same folder on most computers
        if (!/already exists/i.test((error as Error).message)) throw error;
      }
    }
  }

  /** Where a tree's pictures and files go. */
  assetsFolderFor(treePath: string): string {
    const parts = normalizePath(treePath).split("/");
    const tree = parts.pop()!.replace(/\.[^.]+$/, "");
    const base = cleanFolder(this.getAssetsPath()) || [...parts, ASSETS].join("/");
    return `${base}/${safeName(tree)}`;
  }

  /** Copies a file into the tree's folder without replacing anything, and returns its path. */
  async saveAsset(treePath: string, name: string, data: ArrayBuffer): Promise<string> {
    const folder = this.assetsFolderFor(treePath);
    await this.ensureFolder(folder);
    const safe = safeName(name);
    const dot = safe.lastIndexOf(".");
    const [stem, ext] = dot > 0 ? [safe.slice(0, dot), safe.slice(dot)] : [safe, ""];
    const taken = new Set(this.app.vault.getFiles().map((f) => f.path.toLowerCase()));
    let path = normalizePath(`${folder}/${safe}`);
    for (let n = 2; taken.has(path.toLowerCase()); n++) path = normalizePath(`${folder}/${stem} ${n}${ext}`);
    await this.app.vault.createBinary(path, data);
    return path;
  }

  /** Copies files into the tree's folder and lists them as sources of one person. */
  addSources(treePath: string, personId: string, files: { name: string; data: ArrayBuffer }[]): Promise<void> {
    const key = normalizePath(treePath);
    return this.enqueue(key, async () => {
      const tree = await this.read(key);
      const person = findPerson(tree, personId);
      if (!person) throw new Error("Person not found.");
      for (const file of files) {
        const path = await this.saveAsset(key, file.name, file.data);
        person.sources = [...(person.sources ?? []), path];
      }
      await this.write(key, tree);
    });
  }

  private freePath(dir: string, base: string, ext: string): string {
    const prefix = dir && dir !== "/" ? `${dir}/` : "";
    let path = normalizePath(`${prefix}${base}.${ext}`);
    for (let n = 2; this.app.vault.getAbstractFileByPath(path); n++) path = normalizePath(`${prefix}${base} ${n}.${ext}`);
    return path;
  }

  /** A new tree note (empty, or holding an imported tree); never replaces a file. */
  async create(name: string, tree: FamilyTreeFile = emptyTree()): Promise<string> {
    await this.ensureFolder();
    const safe = name.trim().replace(/[\\/:*?"<>|#^[\]]/g, "-").replace(/\s+/g, " ") || "Family tree";
    const path = this.freePath(this.folder(), safe, "md");
    await this.app.vault.create(path, serializeTree(tree));
    return path;
  }

  /** A new note next to a tree, with a free name; returns its path. */
  async createNote(treePath: string, base: string, content: string): Promise<string> {
    const dir = normalizePath(treePath).split("/").slice(0, -1).join("/");
    const path = this.freePath(dir, base.replace(/[\\/:*?"<>|#^[\]]/g, "-"), "md");
    await this.app.vault.create(path, content);
    return path;
  }

  /** Writes a text file, replacing it if it exists. */
  async writeText(path: string, content: string): Promise<void> {
    const normalized = normalizePath(path);
    const file = this.app.vault.getFileByPath(normalized);
    if (file) await this.app.vault.modify(file, content);
    else await this.app.vault.create(normalized, content);
  }

  /**
   * Reads a tree, with the people of linked trees it is related to as guests
   * (see readGuests): each tree shows the relations written in the other.
   */
  async read(path: string): Promise<FamilyTreeFile> {
    const key = normalizePath(path);
    // linked tree notes are read once, though both steps below need them
    const texts = new Map<string, string>();
    const { tree, linked } = await this.readPlain(key, false, texts);
    return linked.length ? this.readGuests(key, tree, linked, texts) : tree;
  }

  /** A tree as written in its note, without guests, and the trees it lists as linked. */
  private async readPlain(path: string, ownersKnown = false, texts?: Map<string, string>): Promise<{ tree: FamilyTreeFile; linked: string[] }> {
    const file = this.app.vault.getFileByPath(normalizePath(path));
    if (!file) throw new Error(`Tree file not found: ${path}`);
    const text = texts?.get(file.path) ?? (await this.app.vault.read(file));
    if (LEGACY_EXT.includes(file.extension)) return { tree: readLegacy(text, path), linked: [] };
    if (hasBrokenFrontmatter(text)) throw new Error(`The properties of ${path} are not valid YAML; open it as Markdown to fix them`);
    if (!isTreeNote(text)) throw new Error(`${path} is not a family tree (missing "${TREE_KEY}" in its properties)`);
    const linked = this.linkedPaths(text, file.path);
    for (const other of linked) {
      if (!this.links.has(file.path)) this.links.set(file.path, new Set());
      if (!this.links.has(other)) this.links.set(other, new Set());
      this.links.get(file.path)!.add(other);
      this.links.get(other)!.add(file.path);
    }
    // links to a linked tree's person notes are only recognised once those notes are known
    if (!ownersKnown) for (const other of linked) await this.registerNotes(other, texts);
    const notes: PersonNoteInput[] = [];
    for (const link of personNoteLinks(text)) {
      const note = this.noteFile(link, file.path);
      const noteText = note ? await this.app.vault.read(note) : null;
      notes.push({ link, path: note?.path ?? null, text: noteText });
      if (note) this.noteOwners.set(note.path, file.path);
      if (note && noteText !== null) this.knownNotes.set(noteKey(file.path, link), { path: note.path, text: noteText });
    }
    const own = new Set(notes.map((n) => n.path).filter((n): n is string => !!n));
    const isForeign = (ref: string) => this.isForeignRef(ref, file.path, own, linked);
    return { tree: parseTreeMarkdown(text, notes, { isForeign }), linked };
  }

  // ---------------------------------------------------------------- links between trees

  /** The trees linked with this one, so a change here can redraw them. */
  linkedTo(treePath: string): string[] {
    return [...(this.links.get(normalizePath(treePath)) ?? [])];
  }

  /** The trees a tree note lists in `linked-trees`, as paths. */
  private linkedPaths(text: string, from: string): string[] {
    const value = splitFrontmatter(text).frontmatter?.[LINKED_KEY];
    const paths: string[] = [];
    for (const item of Array.isArray(value) ? value : typeof value === "string" ? [value] : []) {
      if (typeof item !== "string") continue;
      const link = item.replace(/^\s*\[\[|\]\]\s*$/g, "").split("|")[0].trim();
      const file = link ? this.noteFile(link, from) : null;
      if (file && file.path !== from && !paths.includes(file.path)) paths.push(file.path);
    }
    return paths;
  }

  /** Notes which person notes belong to a tree, without reading the tree. */
  private async registerNotes(treePath: string, texts?: Map<string, string>): Promise<void> {
    const file = this.app.vault.getFileByPath(treePath);
    if (!file || file.extension !== "md") return;
    const text = await this.app.vault.read(file);
    texts?.set(file.path, text);
    for (const link of personNoteLinks(text)) {
      const note = this.noteFile(link, treePath);
      if (note && !this.noteOwners.has(note.path)) this.noteOwners.set(note.path, treePath);
    }
  }

  /** True for a link to a person of a linked tree: `[[Tree#Heading]]` or their own note. */
  private isForeignRef(ref: string, self: string, own: Set<string>, linked: string[]): boolean {
    const { file: filePart, head } = splitRef(ref);
    if (!filePart) return false;
    const file = this.noteFile(filePart, self);
    if (!file || file.path === self || own.has(file.path)) return false;
    if (head) return linked.includes(file.path);
    const owner = this.noteOwners.get(file.path);
    return !!owner && linked.includes(owner);
  }

  /** The person of tree `targetPath` a link written in `from` leads to. */
  private targetIn(ref: string, from: string, targetPath: string, target: FamilyTreeFile, headings = localHeadings(target)): string | undefined {
    const { file: filePart, head } = splitRef(ref);
    const file = filePart ? this.noteFile(filePart, from) : null;
    if (!file) return undefined;
    const locals = target.people.filter((p) => !p.guest);
    if (!head) return locals.find((p) => p.file === file.path)?.id;
    if (file.path !== targetPath) return undefined;
    const h = head.toLowerCase();
    for (const [id, heading] of headings) if (heading.toLowerCase() === h) return id;
    if (locals.some((p) => p.id === head)) return head;
    const slug = slugify(head);
    if (locals.some((p) => p.id === slug)) return slug;
    const named = locals.filter((p) => p.name.toLowerCase() === h);
    return named.length === 1 ? named[0].id : undefined;
  }

  /** The link to a person of tree `treePath`, as written from `from`. */
  private refTo(person: Person, treePath: string, tree: FamilyTreeFile, from: string, headings = localHeadings(tree)): string {
    if (person.file) return this.linkText(person.file, from);
    const heading = headings.get(person.id) ?? person.name;
    return `${this.linkText(treePath, from)}#${heading}`;
  }

  /**
   * Adds the people of linked trees that are related to this tree's people, as
   * guests: those this tree links to, and those whose own tree links to someone
   * here. A guest's id is the link to them; it carries only the relations with
   * this tree's people. Spouse lines are mirrored, marked so they are not written twice.
   */
  private async readGuests(path: string, tree: FamilyTreeFile, linked: string[], texts?: Map<string, string>): Promise<FamilyTreeFile> {
    const locals = tree.people.filter((p) => !p.guest);
    const localIds = new Set(locals.map((p) => p.id));
    // only guests are added below, so this tree's own headings stay the same
    const ourHeadings = localHeadings(tree);
    for (const other of linked) {
      let theirs: FamilyTreeFile;
      try {
        theirs = (await this.readPlain(other, true, texts)).tree;
      } catch {
        continue; // a missing or broken linked tree just shows no guests
      }
      const theirIds = new Set(theirs.people.map((p) => p.id));
      const theirHeadings = localHeadings(theirs);
      const guests = new Map<string, Person>();
      const guestOf = (id: string): Person => {
        const found = guests.get(id);
        if (found) return found;
        const src = findPerson(theirs, id)!;
        const guest: Person = {
          ...src,
          id: this.refTo(src, other, theirs, path, theirHeadings),
          parents: [],
          parentLinks: undefined,
          spouses: [],
          groups: undefined,
          details: undefined,
          body: undefined,
          sources: undefined,
          file: undefined,
          guest: { tree: other, id },
        };
        tree.people.push(guest);
        guests.set(id, guest);
        return guest;
      };
      // links written here, to their people
      const here = (ref: string): string => {
        if (localIds.has(ref)) return ref;
        const id = this.targetIn(ref, path, other, theirs, theirHeadings);
        return id ? guestOf(id).id : ref;
      };
      for (const p of locals) {
        p.parents = [...new Set(p.parents.map(here))];
        if (p.parentLinks) p.parentLinks = p.parentLinks.map((l) => ({ ...l, id: here(l.id) }));
        p.spouses = p.spouses.map((s) => ({ ...s, id: here(s.id) }));
      }
      // links written there, to people here
      const there = (ref: string) => (theirIds.has(ref) ? undefined : this.targetIn(ref, other, path, tree, ourHeadings));
      for (const q of theirs.people) {
        for (const ref of q.parents) {
          const id = there(ref);
          if (id && !guestOf(q.id).parents.includes(id)) guestOf(q.id).parents.push(id);
        }
        for (const l of q.parentLinks ?? []) {
          const id = there(l.id);
          if (id) guestOf(q.id).parentLinks = [...(guestOf(q.id).parentLinks ?? []), { ...l, id }];
        }
        for (const s of q.spouses) {
          const id = there(s.id);
          if (id && !guestOf(q.id).spouses.some((x) => x.id === id)) guestOf(q.id).spouses.push({ ...s, id });
        }
      }
    }
    // spouses show on both sides, whichever tree wrote the line
    const byId = new Map(tree.people.map((p) => [p.id, p]));
    for (const p of tree.people) {
      for (const s of p.spouses) {
        const other = byId.get(s.id);
        if (!other || !!other.guest === !!p.guest || s.linked) continue;
        if (!other.spouses.some((x) => x.id === p.id)) other.spouses.push({ ...s, id: p.id, linked: true });
      }
    }
    const refs = this.refsOf(path, tree);
    for (const p of tree.people) if (p.guest) p.guest.loaded = this.guestWritten(p, refs);
    return tree;
  }

  /**
   * A guest's relations with this tree's people live in the guest's own tree.
   * When they changed here (linked or unlinked), that tree is rewritten to match.
   */
  private writeGuests(path: string, tree: FamilyTreeFile): void {
    const refs = this.refsOf(path, tree);
    const changed = tree.people.filter((p) => p.guest && p.guest.loaded !== undefined && this.guestWritten(p, refs) !== p.guest.loaded);
    for (const other of [...new Set(changed.map((g) => g.guest!.tree))]) {
      const ref = refs(other);
      const wanted = changed
        .filter((g) => g.guest!.tree === other)
        .map((g) => ({
          id: g.guest!.id,
          parents: g.parents.map(ref).filter((r): r is string => !!r),
          links: (g.parentLinks ?? []).map((l) => ({ ...l, id: ref(l.id) ?? "" })).filter((l) => l.id),
          spouses: g.spouses.filter((sp) => !sp.linked).map((sp) => ({ ...sp, id: ref(sp.id) ?? "" })).filter((sp) => sp.id),
        }));
      // in the other tree's own queue, on its latest text, so its own changes are never lost
      this.later(other, () =>
        this.writeLinked(other, wanted.map((w) => w.id), (theirs) => {
        const theirIds = new Set(theirs.people.map((q) => q.id));
        // every link into this tree, even to someone deleted or renamed here since
        const toHere = (r: string) => !theirIds.has(r) && this.pointsInto(r, other, path);
        for (const w of wanted) {
          const q = findPerson(theirs, w.id);
          if (!q) continue;
          const kept = q.parents.filter((r) => !toHere(r));
          q.parents = [...kept, ...w.parents.filter((r) => !kept.includes(r))];
          q.parentLinks = [...(q.parentLinks ?? []).filter((l) => !toHere(l.id)), ...w.links];
          if (!q.parentLinks.length) q.parentLinks = undefined;
          q.spouses = [...q.spouses.filter((sp) => !toHere(sp.id)), ...w.spouses];
          theirs.foreignRefs = [...new Set([...(theirs.foreignRefs ?? []), ...w.parents, ...w.links.map((l) => l.id), ...w.spouses.map((sp) => sp.id)])];
        }
        addLinkedTree(theirs, this.linkText(path, other));
        })
      );
    }
  }

  /**
   * The only way Chronicle writes into a tree because of a change made in another.
   * `change` may touch only the relations of the people `ids` and the tree's
   * `linked-trees`. A copy of the tree's files is kept first; if the saved files
   * then read back as anything but the intended change, they are put back as they were.
   */
  private async writeLinked(other: string, ids: string[], change: (theirs: FamilyTreeFile) => void): Promise<void> {
    const theirs = (await this.readPlain(other)).tree;
    const original = treeShape(theirs);
    const before = treeShape(theirs, new Set(ids));
    change(theirs);
    if (treeShape(theirs, new Set(ids)) !== before) throw new Error(`a change to ${other} would have touched more than the linked relations`);
    const intended = treeShape(theirs);
    if (intended === original) return; // nothing to write
    const files = [other, ...theirs.people.map((q) => q.file).filter((f): f is string => !!f)];
    const copy = await this.backup(other, files);
    await this.write(other, theirs);
    if (treeShape((await this.readPlain(other)).tree) === intended) return;
    for (const { path, text } of copy) {
      const file = this.app.vault.getFileByPath(path);
      if (file && text !== null) await this.app.vault.modify(file, text);
    }
    throw new Error(`${other} did not save as intended, so it was put back as it was`);
  }

  /** Copies a tree's files into the plugin's backups folder, keeping only the newest copies of each tree. */
  private async backup(treePath: string, paths: string[]): Promise<{ path: string; text: string | null }[]> {
    const files: { path: string; text: string | null }[] = [];
    for (const path of paths) {
      const file = this.app.vault.getFileByPath(path);
      files.push({ path, text: file ? await this.app.vault.read(file) : null });
    }
    const adapter = this.app.vault.adapter;
    const dir = normalizePath(`${this.app.vault.configDir}/plugins/${PLUGIN_ID}/backups`);
    if (!(await adapter.exists(dir))) await adapter.mkdir(dir);
    const name = treePath.replace(/.md$/, "").replace(/[\/:*?"<>|]/g, "_");
    const stamp = new Date().toISOString().replace(/[:.]/g, "-");
    let target = `${dir}/${name} ${stamp}.json`;
    for (let n = 2; await adapter.exists(target); n++) target = `${dir}/${name} ${stamp} ${n}.json`;
    await adapter.write(target, JSON.stringify({ tree: treePath, time: new Date().toISOString(), files }, null, 1));
    // file names sort by time, so the oldest come first
    const own = (await adapter.list(dir)).files.filter((f) => f.slice(dir.length + 1).startsWith(`${name} `)).sort();
    for (const old of own.slice(0, Math.max(0, own.length - BACKUPS_KEPT))) await adapter.remove(old);
    return files;
  }

  /** A guest's relations with this tree's people, as their own tree writes them: a rename here changes it. */
  private guestWritten(g: Person, refs: (other: string) => (id: string) => string | undefined): string {
    const ref = refs(g.guest!.tree);
    return JSON.stringify([
      g.parents.map(ref),
      (g.parentLinks ?? []).map((l) => ({ ...l, id: ref(l.id) })),
      g.spouses.filter((sp) => !sp.linked).map((sp) => ({ ...sp, id: ref(sp.id) })),
    ]);
  }

  /**
   * For each other tree, turns an id of this tree's people into the link that tree
   * writes to them. Worked out once per tree; the tree's own people must not change meanwhile.
   */
  private refsOf(path: string, tree: FamilyTreeFile): (other: string) => (id: string) => string | undefined {
    const locals = new Map<string, Person>();
    for (const p of tree.people) if (!p.guest && !locals.has(p.id)) locals.set(p.id, p);
    const headings = localHeadings(tree);
    const byTree = new Map<string, (id: string) => string | undefined>();
    return (other) => {
      let ref = byTree.get(other);
      if (!ref) {
        const known = new Map<string, string | undefined>();
        ref = (id) => {
          if (!known.has(id)) {
            const person = locals.get(id);
            known.set(id, person ? this.refTo(person, path, tree, other, headings) : undefined);
          }
          return known.get(id);
        };
        byTree.set(other, ref);
      }
      return ref;
    };
  }

  /** True for a link, written in `from`, that leads into tree `target` (to anyone, present or not). */
  private pointsInto(ref: string, from: string, target: string): boolean {
    const { file: filePart, head } = splitRef(ref);
    const file = filePart ? this.noteFile(filePart, from) : null;
    if (!file) return false;
    return head ? file.path === target : this.noteOwners.get(file.path) === target;
  }

  /** Runs a change to another tree in that tree's queue, without waiting for it here. */
  private later(key: string, run: () => Promise<void>): void {
    const done = this.enqueue(key, run).then(
      () => this.onWrittenElsewhere?.(key),
      (error) => {
        console.error(`Chronicle: could not update the linked tree ${key}`, error);
        this.onLinkedWriteFailed?.(key, error as Error);
      }
    );
    this.followUps.push(done);
  }

  /** Waits until changes to linked trees started by earlier saves are written. */
  async settle(): Promise<void> {
    while (this.followUps.length) await Promise.all(this.followUps.splice(0));
  }

  /**
   * Relates a person to a person of another tree. The relation is written once,
   * by the one who holds it (the child, or the person it was added to for a
   * spouse), and both trees list each other as linked.
   */
  linkAcross(treePath: string, personId: string, kind: "parent" | "child" | "spouse", otherTree: string, otherId: string): Promise<void> {
    const key = normalizePath(treePath);
    const other = normalizePath(otherTree);
    if (key === other) return Promise.reject(new Error("Pick a person of another tree."));
    return this.enqueue(key, async () => {
      // both trees list each other first, so the other person can be read as a guest
      const { tree: theirs } = await this.readPlain(other);
      if (!findPerson(theirs, otherId)) throw new Error("That person is not in the other tree any more.");
      this.later(other, () => this.writeLinked(other, [], (fresh) => void addLinkedTree(fresh, this.linkText(key, other))));
      const plain = await this.readPlain(key);
      if (addLinkedTree(plain.tree, this.linkText(other, key))) await this.write(key, plain.tree);

      const tree = await this.read(key);
      if (!findPerson(tree, personId)) throw new Error("Person not found.");
      let guest = tree.people.find((p) => p.guest?.tree === other && p.guest.id === otherId);
      if (!guest) {
        const src = findPerson(theirs, otherId)!;
        guest = { ...createPerson({ ...src }), id: this.refTo(src, other, theirs, key), guest: { tree: other, id: otherId } };
        guest.guest!.loaded = this.guestWritten(guest, this.refsOf(key, tree));
        tree.people.push(guest);
      }
      if (kind === "parent") addParent(tree, personId, guest.id);
      else if (kind === "child") addParent(tree, guest.id, personId);
      else addSpouse(tree, personId, guest.id);
      await this.write(key, tree);
    }).then(() => this.settle());
  }

  /** The tree a person note belongs to, as far as this session has seen. */
  treeOfNote(path: string): string | undefined {
    return this.noteOwners.get(normalizePath(path));
  }

  renameNote(oldPath: string, newPath: string): void {
    const owner = this.noteOwners.get(oldPath);
    if (owner === undefined) return;
    this.noteOwners.delete(oldPath);
    this.noteOwners.set(newPath, owner);
  }

  /** The note a link leads to, seen from `from`; Obsidian's own rules first. */
  private noteFile(link: string, from: string): TFile | null {
    const cache = this.app.metadataCache as { getFirstLinkpathDest?: (link: string, from: string) => TFile | null };
    const hit = cache.getFirstLinkpathDest?.(link, from);
    if (hit) return hit;
    const path = normalizePath(/\.md$/i.test(link) ? link : `${link}.md`);
    return this.app.vault.getFileByPath(path);
  }

  /** The shortest link Obsidian would write for a note, seen from `from`. */
  private linkText(path: string, from: string): string {
    const cache = this.app.metadataCache as { fileToLinktext?: (file: TFile, from: string, omitMd?: boolean) => string };
    const file = this.app.vault.getFileByPath(path);
    return file && cache.fileToLinktext ? cache.fileToLinktext(file, from, true) : path.replace(/\.md$/i, "");
  }

  /**
   * Gives a person their own note and saves the tree, which then links to it.
   * A linked note that already exists becomes the person note, keeping its text
   * and properties; otherwise a new note is made in `folder` (by default a
   * "People" folder next to the tree), never replacing a file.
   */
  createPersonNote(treePath: string, personId: string, folder = "", customFields: string[] = []): Promise<{ path: string; conflicts: string[] }> {
    const key = normalizePath(treePath);
    return this.enqueue(key, async () => {
      const tree = await this.read(key);
      const person = findPerson(tree, personId);
      if (!person) throw new Error("Person not found.");
      if (person.file) return { path: person.file, conflicts: [] };

      const conflicts: string[] = [];
      const linked = person.note ? this.noteFile(noteLink(person.note), key) : null;
      let path: string;
      if (linked && linked.extension === "md" && linked.path !== key && !this.noteOwners.has(linked.path)) {
        const text = await this.app.vault.read(linked);
        const { frontmatter, body, broken } = splitFrontmatter(text);
        if (broken) throw new Error(`The properties of ${linked.path} are not valid YAML; fix them first.`);
        if (frontmatter && (TREE_KEY in frontmatter || PERSON_KEY in frontmatter)) {
          throw new Error(`${linked.path} already belongs to a family tree.`);
        }
        // the note's own properties are kept; where the tree has the same one, the tree's value wins
        person.noteMeta = { ...frontmatter };
        const story = body.trim();
        person.body = [story, person.body?.trim()].filter(Boolean).join("\n\n") || undefined;
        path = linked.path;
      } else {
        const dir = cleanFolder(folder) || [...key.split("/").slice(0, -1), "People"].join("/");
        await this.ensureFolder(dir);
        path = this.freePath(dir, safeName(person.name), "md");
      }
      // custom field values become note properties instead of lines in the note's text
      const names = [...customFields, ...treeFields(tree).map((f) => f.name)];
      const values = names.map((name) => [name, getCustomValue(person, name)] as const).filter(([, v]) => v);
      for (const [name] of values) setCustomValue(person, name, "");
      person.file = path;
      for (const [name, value] of values) setCustomValue(person, name, value);
      await this.write(key, tree);
      // what the person note says now, read back: values the tree replaced are reported
      const saved = splitFrontmatter(this.app.vault.getFileByPath(path) ? await this.app.vault.read(this.app.vault.getFileByPath(path)!) : "").frontmatter ?? {};
      for (const [k, v] of Object.entries(person.noteMeta ?? {})) {
        if (k in saved && JSON.stringify(saved[k]) !== JSON.stringify(v)) conflicts.push(`${k}: the note said ${JSON.stringify(v)}, the tree's value was kept`);
      }
      return { path, conflicts };
    });
  }

  /** True once for a note Chronicle sent to the trash itself; such a deletion is not a problem to report. */
  takeOwnDelete(path: string): boolean {
    return this.ownDeletes.delete(normalizePath(path));
  }

  /**
   * Puts back a person note that the tree links to but that is gone. The text it
   * last had is used when Chronicle saw it this session; otherwise a new note named
   * after the link is made, so relatives that link to it find a person again.
   * Never replaces a file. Returns the note's path.
   */
  restoreNote(treePath: string, link: string, folder = ""): Promise<string> {
    const key = normalizePath(treePath);
    return this.enqueue(key, async () => {
      const existing = this.noteFile(link, key);
      if (existing) throw new Error(`${existing.path} already exists; open it to fix it.`);
      const known = this.knownNotes.get(noteKey(key, link));
      let path: string;
      let text: string;
      if (known) {
        ({ path, text } = known);
      } else {
        const tree = await this.read(key);
        const name = link.split("/").pop()!.replace(/\.md$/i, "");
        const dir = link.includes("/")
          ? link.split("/").slice(0, -1).join("/")
          : cleanFolder(folder) || [...key.split("/").slice(0, -1), "People"].join("/");
        path = normalizePath(`${dir}/${name}.md`);
        const person = createPerson({ name });
        person.id = uniqueId(slugify(name), new Set(tree.people.map((p) => p.id)));
        text = serializePersonNote(tree, person, { treeLink: this.linkText(key, key) });
      }
      if (this.app.vault.getFileByPath(path)) throw new Error(`${path} already exists; open it to fix it.`);
      await this.ensureFolder(path.split("/").slice(0, -1).join("/"));
      await this.app.vault.create(path, text);
      this.noteOwners.set(path, key);
      return path;
    });
  }

  /**
   * Takes a person whose note is gone out of the tree for good: the tree stops
   * linking to the note, and relatives stop linking to the person.
   */
  removeMissingNote(treePath: string, link: string): Promise<void> {
    const key = normalizePath(treePath);
    return this.enqueue(key, async () => {
      const tree = await this.read(key);
      const same = (a: string, b: string) => a.replace(/\.md$/i, "").toLowerCase() === b.replace(/\.md$/i, "").toLowerCase();
      tree.unloadedNotes = tree.unloadedNotes?.filter((l) => !same(l, link));
      if (!tree.unloadedNotes?.length) delete tree.unloadedNotes;
      // relatives' links to the missing note were kept as written, so they match no one
      const ids = new Set(tree.people.map((p) => p.id));
      const names = [link, link.split("/").pop()!];
      const dangling = new Set<string>();
      for (const p of tree.people) {
        for (const ref of [...p.parents, ...p.spouses.map((s) => s.id), ...(p.parentLinks ?? []).map((l) => l.id)]) {
          if (!ids.has(ref) && names.some((n) => same(ref, n))) dangling.add(ref);
        }
      }
      for (const ref of dangling) removePerson(tree, ref);
      this.knownNotes.delete(noteKey(key, link));
      await this.write(key, tree);
    });
  }

  /** Undoes or redoes the last save of a tree, unless a file it touched was changed since. */
  applyHistory(treePath: string, direction: Direction): Promise<"done" | "nothing" | "changed"> {
    const key = normalizePath(treePath);
    return this.enqueue(key, async () => {
      const replays = this.history.next(key, direction);
      if (!replays) return "nothing";
      for (const r of replays) {
        const file = this.app.vault.getFileByPath(r.path);
        const current = file ? await this.app.vault.read(file) : null;
        if (current !== r.expected) {
          this.history.forget(key);
          return "changed";
        }
      }
      for (const r of replays) {
        const file = this.app.vault.getFileByPath(r.path);
        if (r.target === null) {
          if (file) {
            if (r.path !== key) this.ownDeletes.add(r.path);
            await this.app.vault.trash(file, true);
          }
          this.noteOwners.delete(r.path);
        } else if (file) await this.app.vault.modify(file, r.target);
        else {
          await this.ensureFolder(r.path.split("/").slice(0, -1).join("/"));
          await this.app.vault.create(r.path, r.target);
        }
      }
      this.history.done(key, direction);
      return "done";
    });
  }

  /**
   * Applies a change to the latest saved tree. Use this instead of writing a tree
   * that was read earlier, which would undo whatever was saved in between.
   */
  update(path: string, mutate: (tree: FamilyTreeFile) => void): Promise<FamilyTreeFile> {
    const key = normalizePath(path);
    return this.enqueue(key, async () => {
      const tree = await this.read(key);
      mutate(tree);
      await this.write(key, tree);
      return tree;
    }).then(async (tree) => {
      await this.settle();
      return tree;
    });
  }

  private enqueue<T>(key: string, run: () => Promise<T>): Promise<T> {
    const result = (this.queues.get(key) ?? Promise.resolve()).then(run, run);
    this.queues.set(key, result);
    return result;
  }

  /**
   * Saves a tree: the tree note, and the note of every person who has one.
   * Only files whose text changes are written; together they are one undo step.
   */
  async write(path: string, tree: FamilyTreeFile): Promise<void> {
    const normalized = normalizePath(path);
    this.writeGuests(normalized, tree);
    await this.extractPhotos(tree, normalized);
    const treeExisted = !!this.app.vault.getFileByPath(normalized);

    // person notes that don't exist yet are made first, so links to them come out short
    const created = new Set<string>();
    for (const p of tree.people) {
      if (!p.file || this.app.vault.getFileByPath(p.file)) continue;
      await this.ensureFolder(p.file.split("/").slice(0, -1).join("/"));
      await this.app.vault.create(p.file, "");
      created.add(p.file);
    }
    const opts: WriteOptions = { treeLink: this.linkText(normalized, normalized), linkTo: (note) => this.linkText(note, normalized) };
    for (const p of tree.people) if (p.file) p.note = opts.linkTo!(p.file);

    const noteText = personNoteWriter(tree, opts);
    const outputs = [
      ...tree.people.filter((p) => p.file).map((p) => ({ path: p.file!, text: noteText(p) })),
      { path: normalized, text: serializeTree(tree, opts) },
    ];
    const changes: FileChange[] = [];
    for (const out of outputs) {
      const file = this.app.vault.getFileByPath(out.path);
      const before = created.has(out.path) ? null : file ? await this.app.vault.read(file) : null;
      if (out.path !== normalized) {
        this.noteOwners.set(out.path, normalized);
        this.knownNotes.set(noteKey(normalized, opts.linkTo!(out.path)), { path: out.path, text: out.text });
      }
      if (before === out.text) continue;
      if (file) await this.app.vault.modify(file, out.text);
      else await this.app.vault.create(out.path, out.text);
      changes.push({ path: out.path, before, after: out.text });
    }
    if (treeExisted) this.history.record(normalized, changes);
  }

  /**
   * Uploaded photos arrive as data URLs. Before saving, each one becomes a real
   * image file in the tree's folder and the person points to it.
   */
  private async extractPhotos(tree: FamilyTreeFile, treePath: string): Promise<void> {
    for (const p of tree.people) {
      const m = /^data:image\/([a-z0-9+.-]+);base64,(.*)$/is.exec(p.image ?? "");
      if (!m) continue;
      const ext = m[1].toLowerCase() === "jpeg" ? "jpg" : m[1].toLowerCase().replace(/\+.*$/, "");
      p.image = await this.saveAsset(treePath, `${p.id}.${ext}`, base64ToArrayBuffer(m[2]));
    }
  }

  /** True for a file inside a tree's assets folder: an attachment, whatever its type. */
  private isAsset(path: string): boolean {
    const base = cleanFolder(this.getAssetsPath());
    if (base && path.startsWith(`${base}/`) && path.slice(base.length + 1).includes("/")) return true;
    return new RegExp(`(^|/)${ASSETS}/[^/]+/`, "i").test(path);
  }

  /**
   * One-time upgrade: `.familytree` trees anywhere, and `.json` trees in the trees
   * folder, become Markdown tree notes next to where they were. Random ids become
   * readable ones and embedded photos become files. The old file goes to the
   * system trash, so it can still be recovered.
   */
  async migrateLegacy(): Promise<string[]> {
    const prefix = `${this.folder()}/`;
    const old = this.app.vault
      .getFiles()
      .filter((f) => f.extension === "familytree" || (f.extension === "json" && f.path.startsWith(prefix)))
      .filter((f) => !this.isAsset(f.path));
    const converted: string[] = [];
    for (const file of old) {
      let tree: FamilyTreeFile;
      let count: number;
      try {
        const text = await this.app.vault.read(file);
        tree = readLegacy(text, file.path);
        count = (JSON.parse(text) as { people: unknown[] }).people.length;
      } catch {
        continue; // not a tree
      }
      // Never trash an original that cannot be converted completely.
      if (tree.people.length !== count) {
        console.warn(`Chronicle: ${file.path} was not converted, because some people in it have no id.`);
        continue;
      }
      try {
        readableIds(tree);
        if (parseTreeMarkdown(serializeTree(tree)).people.length !== count) {
          console.warn(`Chronicle: ${file.path} cannot be converted exactly, so it was left as it is.`);
          continue;
        }
        const target = this.freePath(file.parent?.path ?? "", file.basename, "md");
        await this.write(target, tree);
        await this.app.vault.trash(file, true);
        converted.push(target);
      } catch (error) {
        console.error(`Chronicle: could not convert ${file.path}`, error);
      }
    }
    return converted;
  }
}

function readLegacy(text: string, path: string): FamilyTreeFile {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    throw new Error(`Invalid JSON in ${path}`);
  }
  if (!raw || typeof raw !== "object" || !Array.isArray((raw as { people?: unknown }).people)) {
    throw new Error(`${path} is not a family tree`);
  }
  return normalizeTree(raw);
}
