import { DATE_ORDERS, DateOrder, DEFAULT_DATE_SETTINGS, setDateSettings } from "./dates";
import { HoverParent, MarkdownPostProcessorContext, MarkdownRenderChild, MarkdownView, Notice, Plugin, TFile, ViewState, WorkspaceLeaf, normalizePath, parseYaml } from "obsidian";
import { exportGedcom, gedcomFileName } from "./gedcom/export";
import { importGedcom } from "./gedcom/import";
import { importReport } from "./gedcom/report";
import { DEFAULT_CARD_FIELDS } from "./cardFields";
import { DEFAULT_TOOLBAR_ITEMS, readToolbarItems } from "./toolbar";
import type { TabId } from "./fields";
import { DEFAULT_TAB_ORDER, readTabOrder } from "./formTabs";
import { CustomField, fieldsFor, readFields } from "./customFields";
import { registerTreeCommands } from "./commands";
import { RelativeKind, renderTree } from "./render";
import { ChooseParentModal } from "./ui/ChooseParentModal";
import { BranchOptions, findPerson, removePerson, sourceLink } from "./service";
import { describeRelationship } from "./relationship";
import { PickPersonModal } from "./ui/PickPersonModal";
import { CardColors, DEFAULT_GENDER_COLORS, ExtraColors, GenderColors, PALETTES } from "./palettes";
import { FamilyTreeSettingTab } from "./settings";
import { TreeStore } from "./store";
import { FamilyTreeFile, Person } from "./types";
import { INFO_VIEW_TYPE, InfoView } from "./view/InfoView";
import type { PersonEditorOptions } from "./ui/PersonEditor";
import { ListModal } from "./ui/ListModal";
import { MissingPersonModal } from "./ui/MissingPersonModal";
import { PersonModal } from "./ui/PersonModal";
import { TextPromptModal } from "./ui/TextPromptModal";
import { PERSON_VIEW_TYPE, PersonView } from "./view/PersonView";
import { TreeView, VIEW_TYPE } from "./view/TreeView";
import { oneAtATime } from "./oneAtATime";

/** Identifies this plugin's links to the "Page preview" core plugin. */
const HOVER_SOURCE = "family-tree";

export interface FamilyTreeSettings {
  folder: string;
  /** Where pictures and files go; empty means an "assets" folder next to each tree. */
  assetsFolder: string;
  /** Where "Create note" puts new person notes; empty means a "People" folder next to the tree. */
  personNotesFolder: string;
  /** Where the add / edit person form opens. */
  editorLocation: "modal" | "sidebar";
  /** When on, cards without a hand-picked colour use their gender's colour. */
  useGenderColors: boolean;
  /** Palette the colours came from, or "custom" once edited by hand. */
  palette: string;
  genderColors: GenderColors;
  extraColors: ExtraColors;
  /** Order of day, month and year in dates written with numbers. */
  dateOrder: DateOrder;
  /** How dates are shown in the tree; empty shows them as written. */
  dateFormat: string;
  /** What cards show under the name: ids from CARD_FIELD_OPTIONS. */
  cardFields: string[];
  /** Show living people (no death date) as "Living <surname>" with only their birth year. */
  maskLiving: boolean;
  /** Name of the person trees grow upward from; empty picks the person with the most known ancestors. */
  layoutAnchor: string;
  /** Open the Tree info panel in the right sidebar when a family tree opens. */
  openInfoPanel: boolean;
  /** Custom person fields every tree has (presets); trees can add their own. */
  customFields: CustomField[];
  /** The toolbar items a tree shows, in order: ids from TOOLBAR_ITEMS. */
  toolbarItems: string[];
  /** The order of the tabs in the person form. */
  personFormTabs: TabId[];
}

const DEFAULT_SETTINGS: FamilyTreeSettings = {
  folder: "Family Trees",
  assetsFolder: "",
  personNotesFolder: "",
  editorLocation: "modal",
  useGenderColors: true,
  palette: PALETTES[0].id,
  genderColors: { ...DEFAULT_GENDER_COLORS },
  extraColors: [...PALETTES[0].extras],
  dateOrder: DEFAULT_DATE_SETTINGS.readOrder,
  dateFormat: DEFAULT_DATE_SETTINGS.displayFormat,
  cardFields: [...DEFAULT_CARD_FIELDS],
  maskLiving: false,
  layoutAnchor: "",
  openInfoPanel: true,
  customFields: [],
  toolbarItems: [...DEFAULT_TOOLBAR_ITEMS],
  personFormTabs: [...DEFAULT_TAB_ORDER],
};

export default class FamilyTreePlugin extends Plugin {
  settings: FamilyTreeSettings = { ...DEFAULT_SETTINGS };
  store!: TreeStore;

  private listeners = new Map<string, Set<() => void>>();
  /** Leaves the user switched to plain Markdown, and for which file. */
  private markdownLeaves = new WeakMap<WorkspaceLeaf, string>();
  /** Tree notes seen so far, to notice new ones. */
  private knownTrees = new Set<string>();
  /** Holds the note preview currently on screen. */
  private hoverParent: HoverParent = { hoverPopover: null };
  /** The tree the info panel describes: the one in the tree tab the reader is looking at. */
  infoSubject: { path: string; tree: FamilyTreeFile } | null = null;
  /** Relationship questions answered in the info panel, newest first. Names are looked up when drawn, so masking always applies. */
  private relationshipLog: { path: string; fromId: string; toId: string }[] = [];

  async onload(): Promise<void> {
    await this.loadSettings();
    this.store = new TreeStore(this.app, () => this.settings.folder, () => this.settings.assetsFolder);
    // a save can also change a linked tree (the other side of a relation): redraw it
    this.store.onWrittenElsewhere = (path) => this.emitChange(path);
    this.store.onLinkedWriteFailed = (path) => {
      const name = path.split("/").pop()!.replace(/.md$/, "");
      new Notice(`Chronicle did not change the linked tree "${name}", to keep it safe. Its previous version is in the plugin's backups folder.`, 10000);
      this.emitChange(path);
    };

    this.registerView(VIEW_TYPE, (leaf) => new TreeView(leaf, this));
    this.registerView(PERSON_VIEW_TYPE, (leaf) => new PersonView(leaf, this));
    this.registerView(INFO_VIEW_TYPE, (leaf) => new InfoView(leaf, this));
    this.addCommand({ id: "show-tree-info", name: "Show tree info panel", callback: () => void this.openInfoPanel() });
    // switching to another tree tab: the panel follows
    this.registerEvent(
      this.app.workspace.on("active-leaf-change", (leaf) => {
        const view = leaf?.view;
        if (view instanceof TreeView && view.filePath && view.shownTree) this.setInfoSubject(view.filePath, view.shownTree);
      })
    );
    this.patchLeaves();
    // Preview on plain hover; users can require Ctrl/Cmd in the Page preview settings.
    this.registerHoverLinkSource(HOVER_SOURCE, { display: "Chronicle", defaultMod: false });
    this.app.workspace.onLayoutReady(async () => {
      const converted = await this.store.migrateLegacy();
      if (converted.length) {
        new Notice(
          `Chronicle: converted ${converted.length} tree${converted.length === 1 ? "" : "s"} to Markdown notes:\n${converted.join("\n")}\n\nThe old files are in your system trash.`,
          15000
        );
      }
      this.knownTrees = new Set(this.store.listTrees().map((f) => f.path));
      this.refreshViews();
      this.addHeaderButtons();
    });

    // A note that gains (or loses) `family-tree` in its properties updates the tree list.
    this.registerEvent(
      this.app.metadataCache.on("changed", (file) => {
        const path = file.path;
        const isTree: boolean = this.store.isTree(file);
        if (isTree === this.knownTrees.has(path)) return;
        if (isTree) this.knownTrees.add(path);
        else this.knownTrees.delete(path);
        for (const leaf of this.app.workspace.getLeavesOfType(VIEW_TYPE)) {
          if (leaf.view instanceof TreeView) void leaf.view.refresh();
        }
      })
    );

    // Switch between the tree and its Markdown.
    this.addCommand({
      id: "toggle-tree-markdown",
      name: "Toggle between family tree and Markdown",
      checkCallback: (checking) => {
        const leaf = this.app.workspace.getMostRecentLeaf();
        if (!leaf) return false;
        if (leaf.view instanceof TreeView && leaf.view.filePath) {
          if (!checking) void this.openAsMarkdown(leaf, leaf.view.filePath);
          return true;
        }
        const file = leaf.view instanceof MarkdownView ? leaf.view.file : null;
        if (this.store.isTree(file)) {
          if (!checking) void this.openAsTree(leaf, file.path);
          return true;
        }
        return false;
      },
    });
    this.registerEvent(
      this.app.workspace.on("file-menu", (menu, file, _source, leaf) => {
        if (!(file instanceof TFile) || !this.store.isTree(file)) return;
        menu.addItem((item) =>
          item
            .setTitle("Open as family tree")
            .setIcon("network")
            .onClick(() => void this.openAsTree(leaf ?? this.app.workspace.getLeaf(false), file.path))
        );
      })
    );
    this.registerEvent(this.app.workspace.on("layout-change", () => this.addHeaderButtons()));
    this.registerEvent(this.app.workspace.on("file-open", () => this.addHeaderButtons()));
    this.addRibbonIcon("network", "Open family tree", () => void this.activateView());

    this.addCommand({ id: "open-family-tree", name: "Open family tree", callback: () => void this.activateView() });
    registerTreeCommands(this);

    this.addCommand({
      id: "new-family-tree",
      name: "Create new family tree",
      callback: () =>
        new TextPromptModal(this.app, "New family tree", async (name) => {
          const path = await this.store.create(name);
          this.knownTrees.add(path);
          await this.activateView(path);
        }).open(),
    });

    this.registerMarkdownCodeBlockProcessor("family-tree", (source, el, ctx) => {
      void this.renderEmbed(source, el, ctx);
    });

    this.addSettingTab(new FamilyTreeSettingTab(this.app, this));

    // a person note belongs to a tree: changing the note redraws the tree
    const changed = (path: string): void => {
      this.emitChange(path);
      const tree = this.store.treeOfNote(path);
      if (tree) this.emitChange(tree);
    };
    this.registerEvent(this.app.vault.on("modify", (file) => changed(file.path)));
    this.registerEvent(
      this.app.vault.on("delete", (file) => {
        const tree = this.store.treeOfNote(file.path);
        changed(file.path);
        if (tree && !this.store.takeOwnDelete(file.path)) void this.askAboutDeletedNote(tree, file.path);
      })
    );
    this.registerEvent(
      this.app.vault.on("rename", (file, oldPath) => {
        this.store.history.rename(oldPath, file.path);
        this.store.renameNote(oldPath, file.path);
        changed(oldPath);
        changed(file.path);
      })
    );
  }

  onunload(): void {
    this.listeners.clear();
  }

  canUndo(path: string): boolean {
    return this.store.history.canUndo(normalizePath(path));
  }

  canRedo(path: string): boolean {
    return this.store.history.canRedo(normalizePath(path));
  }

  /** Puts back the tree as it was before the last change made in Chronicle. */
  undo(path: string): Promise<void> {
    return this.stepHistory(path, "undo");
  }

  redo(path: string): Promise<void> {
    return this.stepHistory(path, "redo");
  }

  private async stepHistory(path: string, direction: "undo" | "redo"): Promise<void> {
    const key = normalizePath(path);
    try {
      const result = await this.store.applyHistory(key, direction);
      if (result === "nothing") new Notice(direction === "undo" ? "Nothing to undo" : "Nothing to redo");
      else if (result === "changed") new Notice("The tree or one of its person notes was changed outside Chronicle, so earlier changes can no longer be undone.");
    } catch (error) {
      new Notice((error as Error).message);
    }
    this.emitChange(key);
  }

  /** Gives a person their own note (or makes their linked note theirs), then opens it. */
  async createPersonNote(treePath: string, personId: string): Promise<void> {
    try {
      const presets = this.settings.customFields.map((f) => f.name);
      const { path, conflicts } = await this.store.createPersonNote(treePath, personId, this.settings.personNotesFolder, presets);
      this.emitChange(treePath);
      if (conflicts.length) {
        new ListModal(this.app, "Person note created", "These properties were already in the note; the tree's values were kept:", conflicts).open();
      } else new Notice(`Note created: ${path}`);
    } catch (error) {
      new Notice((error as Error).message);
    }
  }

  /** A person note was deleted outside Chronicle: offer to put it back or to remove the person cleanly. */
  private async askAboutDeletedNote(treePath: string, notePath: string): Promise<void> {
    if (!this.app.vault.getFileByPath(treePath)) return; // the tree went too (a folder was deleted)
    let tree: FamilyTreeFile;
    try {
      tree = await this.readTree(treePath);
    } catch {
      return;
    }
    const plain = notePath.replace(/\.md$/i, "").toLowerCase();
    const link = tree.unloadedNotes?.find((l) => {
      const target = l.replace(/\.md$/i, "").toLowerCase();
      return plain === target || plain.endsWith(`/${target}`);
    });
    if (!link) return;
    const name = notePath.split("/").pop()!.replace(/\.md$/i, "");
    const treeName = treePath.split("/").pop()!.replace(/\.md$/i, "");
    new MissingPersonModal(this.app, name, treeName, {
      restore: () => this.restoreMissingPerson(treePath, link),
      remove: () => this.removeMissingPerson(treePath, link),
    }).open();
  }

  /**
   * Opens the form for a new parent, child or spouse of a person. For a child,
   * the other parent is asked first, as in the person form.
   */
  async addRelative(treePath: string, personId: string, kind: RelativeKind): Promise<void> {
    if (kind !== "child") return this.openPerson({ filePath: treePath, createAs: { type: kind, targetId: personId } });
    let tree: FamilyTreeFile;
    try {
      tree = await this.readTree(treePath);
    } catch (error) {
      new Notice(`Could not load tree: ${(error as Error).message}`);
      return;
    }
    const person = tree.people.find((p) => p.id === personId);
    if (!person) return void new Notice("That person is not in this tree any more.");
    new ChooseParentModal(this.app, person, tree.people, (otherParentId) => {
      void this.openPerson({ filePath: treePath, createAs: { type: "child", targetId: personId, otherParentId: otherParentId || undefined } });
    }).open();
  }

  /** Puts back a person note the tree still links to. */
  async restoreMissingPerson(treePath: string, link: string): Promise<void> {
    try {
      const path = await this.store.restoreNote(treePath, link, this.settings.personNotesFolder);
      new Notice(`Note restored: ${path}`);
    } catch (error) {
      new Notice((error as Error).message);
    }
    this.emitChange(treePath);
  }

  /** Takes a person whose note is gone out of the tree and out of every relative's links. */
  async removeMissingPerson(treePath: string, link: string): Promise<void> {
    try {
      await this.store.removeMissingNote(treePath, link);
      new Notice(`Removed ${link.split("/").pop()} from the tree`);
    } catch (error) {
      new Notice((error as Error).message);
    }
    this.emitChange(treePath);
  }

  readTree(path: string): Promise<FamilyTreeFile> {
    return this.store.read(path);
  }

  async saveTree(path: string, tree: FamilyTreeFile): Promise<void> {
    await this.store.write(path, tree);
    await this.store.settle();
    this.emitChange(path);
  }

  /** Changes the latest saved tree; safe when several changes happen close together. */
  async updateTree(path: string, mutate: (tree: FamilyTreeFile) => void): Promise<FamilyTreeFile> {
    const tree = await this.store.update(path, mutate);
    this.emitChange(path);
    return tree;
  }

  /** Copies files into the tree's assets folder and attaches them to a person. */
  async addSources(path: string, personId: string, files: { name: string; data: ArrayBuffer }[]): Promise<void> {
    await this.store.addSources(path, personId, files);
    this.emitChange(path);
  }

  /** Opens an attached file in a new tab, or a web address in the browser. */
  openSource(source: string, treePath: string): void {
    const { target, web } = sourceLink(source);
    if (web) window.open(target);
    else if (this.noteExists(target, treePath)) void this.app.workspace.openLinkText(target, treePath, "tab");
    else new Notice(`File not found: ${target}`);
  }

  subscribe(path: string, callback: () => void): () => void {
    let set = this.listeners.get(path);
    if (!set) {
      set = new Set();
      this.listeners.set(path, set);
    }
    set.add(callback);
    return () => {
      set!.delete(callback);
      if (!set!.size) this.listeners.delete(path);
    };
  }

  private emitChange(path: string): void {
    this.listeners.get(path)?.forEach((callback) => callback());
    // trees that show this tree's people as guests redraw too
    for (const other of this.store.linkedTo(path)) this.listeners.get(other)?.forEach((callback) => callback());
  }

  refreshViews(): void {
    for (const leaf of this.app.workspace.getLeavesOfType(VIEW_TYPE)) {
      if (leaf.view instanceof TreeView) void leaf.view.refresh();
    }
    // Embedded trees in notes redraw too (e.g. after a colour change).
    this.listeners.forEach((set) => set.forEach((callback) => callback()));
    this.refreshInfo();
  }

  async activateView(filePath?: string): Promise<void> {
    let leaf = this.app.workspace.getLeavesOfType(VIEW_TYPE)[0];
    if (!leaf) {
      leaf = this.app.workspace.getLeaf("tab");
      await leaf.setViewState({ type: VIEW_TYPE, active: true });
    }
    await this.app.workspace.revealLeaf(leaf);
    if (leaf.view instanceof TreeView) {
      if (filePath) {
        leaf.view.filePath = filePath;
        leaf.view.options = {};
      }
      await leaf.view.refresh();
    }
  }

  /** Relates a person to a person of another tree; both trees redraw. */
  async linkAcross(treePath: string, personId: string, kind: "parent" | "child" | "spouse", otherTree: string, otherId: string): Promise<void> {
    try {
      await this.store.linkAcross(treePath, personId, kind, otherTree, otherId);
    } catch (error) {
      new Notice((error as Error).message);
    }
    this.emitChange(treePath);
    this.emitChange(otherTree);
  }

  /** Opens a tree in the tree tab, zoomed to one of its people. */
  async openTreeAt(treePath: string, personId: string): Promise<void> {
    await this.activateView(treePath);
    const view = this.app.workspace.getLeavesOfType(VIEW_TYPE)[0]?.view;
    if (view instanceof TreeView) await view.zoomToPerson(personId);
  }

  /** Opens a card's person form; a guest from another tree is edited in their own tree. */
  openPersonOf(treePath: string, tree: FamilyTreeFile, personId: string): Promise<void> {
    const guest = tree.people.find((p) => p.id === personId)?.guest;
    return this.openPerson(guest ? { filePath: guest.tree, personId: guest.id } : { filePath: treePath, personId });
  }

  /** Opens the person form where the settings say: in a modal or in the right sidebar. */
  async openPerson(opts: PersonEditorOptions): Promise<void> {
    if (this.settings.editorLocation === "sidebar") {
      let leaf = this.app.workspace.getLeavesOfType(PERSON_VIEW_TYPE)[0];
      if (!leaf) {
        const created = this.app.workspace.getRightLeaf(false);
        if (created) {
          await created.setViewState({ type: PERSON_VIEW_TYPE, active: false });
          leaf = created;
        }
      }
      if (leaf) {
        await this.app.workspace.revealLeaf(leaf);
        if (leaf.view instanceof PersonView) {
          leaf.view.show(opts);
          return;
        }
      }
    }
    // The default, and the fallback if no sidebar is available.
    new PersonModal(this.app, this, opts).open();
  }

  /** Asks who to compare with, then shows in the info panel how that person is related to this one. */
  askRelationship(path: string, tree: FamilyTreeFile, personId: string): void {
    const from = findPerson(tree, personId);
    if (!from) return;
    const others = tree.people.filter((p) => p.id !== personId);
    if (!others.length) {
      new Notice("There is nobody else in this tree yet.");
      return;
    }
    new PickPersonModal(this.app, others, (other) => void this.showRelationship(path, tree, from, other)).open();
  }

  private async showRelationship(path: string, tree: FamilyTreeFile, from: Person, other: Person): Promise<void> {
    const same = (r: { path: string; fromId: string; toId: string }) => r.path === path && r.fromId === from.id && r.toId === other.id;
    this.relationshipLog = [{ path, fromId: from.id, toId: other.id }, ...this.relationshipLog.filter((r) => !same(r))].slice(0, 50);
    this.setInfoSubject(path, tree);
    // without a sidebar to put the panel in, say it in a message instead
    if (!(await this.openInfoPanel())) new Notice(describeRelationship(tree.people, from, other, this.settings.maskLiving), 12000);
  }

  relationshipsOf(path: string): { fromId: string; toId: string }[] {
    return this.relationshipLog.filter((r) => r.path === path);
  }

  clearRelationships(path: string): void {
    this.relationshipLog = this.relationshipLog.filter((r) => r.path !== path);
    this.refreshInfo();
  }

  /** Tells the info panel which tree to describe, and redraws it. */
  setInfoSubject(path: string, tree: FamilyTreeFile): void {
    this.infoSubject = { path, tree };
    this.refreshInfo();
  }

  refreshInfo(): void {
    for (const leaf of this.app.workspace.getLeavesOfType(INFO_VIEW_TYPE)) {
      if (leaf.view instanceof InfoView) leaf.view.render();
    }
  }

  /** Shows the info panel in the right sidebar, opening it first if needed. False when there is no sidebar to put it in. */
  async openInfoPanel(): Promise<boolean> {
    let leaf = this.app.workspace.getLeavesOfType(INFO_VIEW_TYPE)[0];
    if (!leaf) {
      const created = this.app.workspace.getRightLeaf(false);
      if (!created) return false;
      await created.setViewState({ type: INFO_VIEW_TYPE, active: false });
      leaf = created;
    }
    await this.app.workspace.revealLeaf(leaf);
    return true;
  }

  /** When a tree opens: opens the info panel too, unless it already is open or the setting is off. */
  offerInfoPanel(): void {
    if (!this.settings.openInfoPanel) return;
    this.app.workspace.onLayoutReady(() => {
      if (!this.app.workspace.getLeavesOfType(INFO_VIEW_TYPE).length) void this.openInfoPanel();
    });
  }

  /** Opens a linked note in a new tab. A missing note is reported rather than created. */
  openNote(link: string, sourcePath: string): void {
    if (!this.noteExists(link, sourcePath)) {
      new Notice(`Note not found: ${link}`);
      return;
    }
    void this.app.workspace.openLinkText(link, sourcePath, "tab");
  }

  /** Asks Obsidian to show the same hover preview that Markdown links get. */
  previewNote(link: string, sourcePath: string, event: MouseEvent, targetEl: HTMLElement): void {
    if (!this.noteExists(link, sourcePath)) return;
    this.app.workspace.trigger("hover-link", {
      event,
      source: HOVER_SOURCE,
      hoverParent: this.hoverParent,
      targetEl,
      linktext: link,
      sourcePath,
    });
  }

  private noteExists(link: string, sourcePath: string): boolean {
    return !!this.app.metadataCache.getFirstLinkpathDest(link.split("#")[0], sourcePath);
  }

  /** Finds a tree from an embed's `file:` value: a path, a name or a [[link]], with or without extension. */
  resolveTreePath(target: string): string | null {
    let clean = target.trim().replace(/^["']|["']$/g, "");
    if (clean.startsWith("[[") && clean.endsWith("]]")) clean = clean.slice(2, -2).split("|")[0].trim();
    // older embeds point at .familytree / .json files, which are now .md notes
    const bare = clean.replace(/\.(md|familytree|json)$/i, "");

    for (const candidate of [`${bare}.md`, `${this.store.folder()}/${bare}.md`]) {
      const path = normalizePath(candidate);
      if (this.store.isTreePath(path)) return path;
    }
    const linked = this.app.metadataCache.getFirstLinkpathDest(bare, "");
    if (this.store.isTree(linked)) return linked.path;
    const name = bare.split("/").pop()!.toLowerCase();
    return this.store.listTrees().find((f) => f.basename.toLowerCase() === name)?.path ?? null;
  }

  /** The address an <img> needs for a person's photo: web links as-is, vault files through Obsidian. */
  imageSrc(value: string | undefined, treePath: string): string {
    if (!value) return "";
    if (/^(https?:|data:)/i.test(value)) return value;
    const file = this.app.metadataCache.getFirstLinkpathDest(value, treePath) ?? this.app.vault.getFileByPath(normalizePath(value));
    return file ? this.app.vault.getResourcePath(file) : "";
  }

  /** Makes tree notes open in the tree view, unless the user asked for Markdown in that tab. */
  private patchLeaves(): void {
    const plugin = this;
    const proto = WorkspaceLeaf.prototype as unknown as { setViewState: (state: ViewState, eState?: unknown) => Promise<void> };
    const original = proto.setViewState;
    proto.setViewState = function (this: WorkspaceLeaf, state: ViewState, eState?: unknown): Promise<void> {
      const file = (state?.state as { file?: unknown } | undefined)?.file;
      if (state?.type === "markdown" && typeof file === "string" && plugin.store.isTreePath(file)) {
        if (plugin.markdownLeaves.get(this) !== file) {
          plugin.markdownLeaves.delete(this);
          return original.call(this, { ...state, type: VIEW_TYPE, state: { file } }, eState);
        }
      } else if (state?.type !== "markdown") {
        plugin.markdownLeaves.delete(this);
      }
      return original.call(this, state, eState);
    };
    this.register(() => {
      proto.setViewState = original;
    });
  }

  async openAsMarkdown(leaf: WorkspaceLeaf, path: string): Promise<void> {
    this.markdownLeaves.set(leaf, path);
    await leaf.setViewState({ type: "markdown", state: { file: path, mode: "source" }, active: true });
  }

  async openAsTree(leaf: WorkspaceLeaf, path: string): Promise<void> {
    this.markdownLeaves.delete(leaf);
    await leaf.setViewState({ type: VIEW_TYPE, state: { file: path }, active: true });
  }

  /** A "show as tree" button in the header of tree notes opened as Markdown. */
  private addHeaderButtons(): void {
    for (const leaf of this.app.workspace.getLeavesOfType("markdown")) {
      const view = leaf.view;
      if (!(view instanceof MarkdownView)) continue;
      const existing = view.containerEl.querySelector(".ft-open-tree-action");
      const isTree = this.store.isTree(view.file);
      if (isTree && !existing) {
        view.addAction("network", "Open as family tree", () => {
          if (view.file) void this.openAsTree(leaf, view.file.path);
        }).addClass("ft-open-tree-action");
      } else if (!isTree && existing) {
        existing.remove();
      }
    }
  }

  private async renderEmbed(source: string, el: HTMLElement, mdCtx: MarkdownPostProcessorContext): Promise<void> {
    let params: Record<string, unknown> = {};
    const trimmed = source.trim();
    try {
      const parsed = trimmed ? parseYaml(trimmed) : null;
      if (parsed && typeof parsed === "object") params = parsed as Record<string, unknown>;
      // A bare line like `My Family` or `[[My Family]]` is the tree name.
      else if (trimmed) params = { file: trimmed };
    } catch {
      params = { file: trimmed };
    }

    let target = typeof params.file === "string" ? params.file : typeof params.tree === "string" ? params.tree : undefined;
    // Empty block + exactly one tree in the vault → embed that one.
    if (!target) {
      const trees = this.store.listTrees();
      if (trees.length === 1) target = trees[0].path;
    }
    const path = target ? this.resolveTreePath(target) : null;

    const wrapper = el.createDiv({ cls: "ft-embed" });
    // Ensure the container has explicit dimensions for the SVG to render
    wrapper.style.position = "relative";
    wrapper.style.width = "100%";
    wrapper.style.height = typeof params.height === "string" ? params.height : typeof params.height === "number" ? `${params.height}px` : "480px";

    if (!path) {
      wrapper.createDiv({
        cls: "ft-error",
        text: target ? `Tree file not found: ${target}` : 'Set the tree to embed, e.g. `file: My Family`.',
      });
      return;
    }

    const options: BranchOptions = {
      rootId: typeof params.root === "string" ? params.root : undefined,
      ancestors: toNumber(params.ancestors),
      descendants: toNumber(params.descendants),
      group: typeof params.group === "string" && params.group.trim() ? params.group.trim() : undefined,
    };

    // The element isn't attached to the page yet when Obsidian calls us,
    // so never gate rendering on isConnected. Lifecycle is tied to a
    // MarkdownRenderChild, which Obsidian unloads when the note re-renders/closes.
    const child = new MarkdownRenderChild(wrapper);
    let alive = true;

    // one redraw at a time: a save that changes several files asks for several
    const render = oneAtATime(async (): Promise<void> => {
      if (!alive) return;
      try {
        const tree = await this.readTree(path);
        if (!alive) return;
        renderTree(wrapper, {
          tree,
          options,
          colors: this.cardColors(),
          cardFields: this.settings.cardFields,
          maskLiving: this.settings.maskLiving,
          layoutAnchor: this.settings.layoutAnchor,
          imageSrc: (value) => this.imageSrc(value, path),
          onPersonOpen: (personId) => void this.openPersonOf(path, tree, personId),
          onGuestTree: (guest) => void this.openTreeAt(guest.tree, guest.id),
          onCreateNote: (personId) => void this.createPersonNote(path, personId),
          onAddRelative: (personId, kind) => void this.addRelative(path, personId, kind),
          onRelationship: (personId) => this.askRelationship(path, tree, personId),
          onNoteClick: (link) => this.openNote(link, path),
          onNoteHover: (link, event, target) => this.previewNote(link, path, event, target),
        });
      } catch (error) {
        wrapper.empty();
        wrapper.createDiv({ cls: "ft-error", text: `Could not load tree: ${(error as Error).message}` });
      }
    });

    const unsubscribe = this.subscribe(path, () => void render());
    child.register(() => {
      alive = false;
      unsubscribe();
    });
    mdCtx.addChild(child);

    await render();
  }

  async loadSettings(): Promise<void> {
    const saved = (await this.loadData()) ?? {};
    this.settings = Object.assign({}, DEFAULT_SETTINGS, saved);
    // Nested object: merge so a missing gender keeps its default colour.
    this.settings.genderColors = { ...DEFAULT_GENDER_COLORS, ...(saved.genderColors ?? {}) };
    // Settings saved before extra colours existed take them from the saved palette.
    const palette = PALETTES.find((p) => p.id === this.settings.palette) ?? PALETTES[0];
    this.settings.extraColors = [...(saved.extraColors ?? palette.extras)] as ExtraColors;
    if (!DATE_ORDERS.some(([order]) => order === this.settings.dateOrder)) this.settings.dateOrder = DEFAULT_DATE_SETTINGS.readOrder;
    if (typeof this.settings.dateFormat !== "string") this.settings.dateFormat = DEFAULT_DATE_SETTINGS.displayFormat;
    const fields: unknown = saved.cardFields;
    this.settings.cardFields = Array.isArray(fields) ? fields.filter((f): f is string => typeof f === "string") : [...DEFAULT_CARD_FIELDS];
    this.settings.maskLiving = saved.maskLiving === true;
    this.settings.layoutAnchor = typeof saved.layoutAnchor === "string" ? saved.layoutAnchor : "";
    this.settings.openInfoPanel = saved.openInfoPanel !== false;
    this.settings.customFields = readFields(saved.customFields);
    this.settings.toolbarItems = readToolbarItems(saved.toolbarItems);
    this.settings.personFormTabs = readTabOrder(saved.personFormTabs);
    this.applyDateSettings();
  }

  /** Saves the order of the person form's tabs; forms already open pick it up when they redraw. */
  async setPersonFormTabs(order: TabId[]): Promise<void> {
    this.settings.personFormTabs = order;
    await this.saveSettings();
  }

  /** Saves which toolbar items are shown, in order, and redraws every tree's toolbar. */
  async setToolbarItems(items: string[]): Promise<void> {
    this.settings.toolbarItems = items;
    await this.saveSettings();
    this.refreshViews();
  }

  /** Saves what cards show, in order, and redraws every tree. */
  async setCardFields(fields: string[]): Promise<void> {
    this.settings.cardFields = fields;
    await this.saveSettings();
    this.refreshViews();
  }

  /** The custom fields of one tree: the presets, then the tree's own. */
  customFieldsFor(tree: FamilyTreeFile): CustomField[] {
    return fieldsFor(this.settings.customFields, tree);
  }

  /** Hands the date settings to the code that reads and shows dates. */
  applyDateSettings(): void {
    setDateSettings({ readOrder: this.settings.dateOrder, displayFormat: this.settings.dateFormat });
  }

  /** Colours to paint cards with; gender colours are left out when that feature is off. */
  cardColors(): CardColors {
    return {
      genderColors: this.settings.useGenderColors ? this.settings.genderColors : undefined,
      extraColors: this.settings.extraColors,
    };
  }

  async saveSettings(): Promise<void> {
    await this.saveData(this.settings);
  }

  /**
   * Creates a new tree from a .ged file. Nothing existing is replaced: the tree, the copy of
   * the original file and the report all get new names when theirs are taken.
   */
  async importGedcomFile(treeName: string, fileName: string, data: ArrayBuffer): Promise<void> {
    const notice = new Notice("Importing GEDCOM…", 0);
    try {
      const result = importGedcom(data);
      const path = await this.store.create(treeName, result.tree);
      this.knownTrees.add(path);
      let copyPath: string | undefined;
      try {
        copyPath = await this.store.saveAsset(path, fileName, data);
      } catch (error) {
        new Notice(`The tree was imported, but the copy of the original file could not be saved: ${(error as Error).message}`);
      }
      const treeBase = path.split("/").pop()!.replace(/\.md$/, "");
      const date = new Date().toISOString().slice(0, 10);
      const report = importReport(result, { fileName, treeName: treeBase, copyPath, date });
      const reportPath = await this.store.createNote(path, `${treeBase} - GEDCOM import report`, report);
      await this.activateView(path);
      const toReview = result.items.filter((i) => i.kind !== "housekeeping").length;
      notice.hide();
      new Notice(
        `Imported ${result.tree.people.length} people into "${treeBase}".` +
          (toReview ? `\n${toReview} item${toReview === 1 ? "" : "s"} to review: see "${reportPath.split("/").pop()}".` : "\nEverything was imported."),
        10000
      );
      if (toReview) void this.app.workspace.openLinkText(reportPath, "", "tab");
    } catch (error) {
      notice.hide();
      new Notice(`GEDCOM import failed: ${(error as Error).message}`, 10000);
    }
  }

  /** Writes a tree as `<tree name>.ged` next to the tree note. */
  async exportGedcomFile(treePath: string): Promise<void> {
    const file = this.app.vault.getFileByPath(normalizePath(treePath));
    if (!file) return void new Notice(`Tree not found: ${treePath}`);
    try {
      const tree = await this.readTree(file.path);
      // people of linked trees belong to their own tree's export
      for (const guest of tree.people.filter((p) => p.guest)) removePerson(tree, guest.id);
      const { text, notes } = exportGedcom(tree, { order: this.settings.dateOrder, version: this.manifest.version });
      const dir = file.parent && file.parent.path !== "/" ? `${file.parent.path}/` : "";
      const target = normalizePath(`${dir}${gedcomFileName(file.basename)}`);
      if (this.app.vault.getFileByPath(target) && !window.confirm(`"${target}" already exists. Replace it with this export?`)) return;
      await this.store.writeText(target, text);
      new Notice(`Exported ${tree.people.length} people to "${target}".`, 8000);
      if (notes.length) {
        new ListModal(this.app, "GEDCOM export: what was adjusted", `The file was saved to "${target}". To follow the GEDCOM standard, these values were written differently:`, notes).open();
      }
    } catch (error) {
      new Notice(`GEDCOM export failed: ${(error as Error).message}`, 10000);
    }
  }
}

function toNumber(value: unknown): number | undefined {
  const n = typeof value === "number" ? value : typeof value === "string" ? Number(value) : NaN;
  return Number.isFinite(n) && n >= 0 ? Math.floor(n) : undefined;
}