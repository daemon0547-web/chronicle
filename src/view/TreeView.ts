import { ItemView, Notice, Scope, setIcon, ViewStateResult, WorkspaceLeaf } from "obsidian";
import { formatDate } from "../dates";
import type FamilyTreePlugin from "../main";
import { renderTree, TreeControls, ZoomState } from "../render";
import { searchPeople } from "../search";
import { FamilyTreeFile } from "../types";
import { BranchOptions } from "../service";
import { GroupsModal } from "../ui/GroupsModal";
import { TreeFieldsModal } from "../ui/TreeFieldsModal";
import { PickPersonModal } from "../ui/PickPersonModal";
import { TextPromptModal } from "../ui/TextPromptModal";
import { oneAtATime } from "../oneAtATime";

export const VIEW_TYPE = "family-tree-view";

export class TreeView extends ItemView {
  filePath: string | null = null;
  options: BranchOptions = {};

  private toolbarEl: HTMLElement | null = null;
  private bodyEl: HTMLElement | null = null;
  private unsubscribe: (() => void) | null = null;
  private groupSelect: HTMLSelectElement | null = null;
  private groupNames = new Map<string, string>();
  private undoButton: HTMLButtonElement | null = null;
  private redoButton: HTMLButtonElement | null = null;
  private controls: TreeControls | null = null;
  private tree: FamilyTreeFile | null = null;
  /** Whether this tab has already offered to open the info panel, so closing it is not undone by each redraw. */
  private infoOffered = false;
  /** The tree as last drawn, for the info panel. */
  get shownTree(): FamilyTreeFile | null {
    return this.tree;
  }
  /** The last card clicked or right-clicked; keyboard shortcuts act on this person. */
  private selectedId: string | null = null;
  private searchInput: HTMLInputElement | null = null;
  /** Zoom kept across redraws of the same tree and view, so edits and undo don't reset it. */
  private zoom: { key: string; state: ZoomState } | null = null;

  constructor(leaf: WorkspaceLeaf, private plugin: FamilyTreePlugin) {
    super(leaf);
    this.scope = new Scope(this.app.scope);
    const shortcut = (run: (path: string) => Promise<void>) => (event: KeyboardEvent) => {
      // typing in a box keeps its own undo
      if ((event.target as HTMLElement | null)?.closest?.("input, textarea, select, [contenteditable]")) return true;
      if (this.filePath) void run(this.filePath);
      return false;
    };
    this.scope.register(["Mod"], "z", shortcut((path) => this.plugin.undo(path)));
    this.scope.register(["Mod", "Shift"], "z", shortcut((path) => this.plugin.redo(path)));
    this.scope.register(["Mod"], "y", shortcut((path) => this.plugin.redo(path)));
    // Enter opens the selected card, like a double-click; on a button or in a box it keeps its own meaning
    this.scope.register([], "Enter", (event) => {
      if ((event.target as HTMLElement | null)?.closest?.("input, textarea, select, button, [contenteditable]")) return true;
      const id = this.selectedId;
      if (!id || !this.filePath || !this.tree?.people.some((p) => p.id === id)) return true;
      void this.plugin.openPersonOf(this.filePath, this.tree, id);
      return false;
    });
  }

  getViewType(): string {
    return VIEW_TYPE;
  }

  getDisplayText(): string {
    return this.filePath ? this.filePath.split("/").pop()!.replace(/\.md$/, "") : "Family tree";
  }

  /** Obsidian reads the tab's title once; this makes it read it again after the tree changes. */
  private updateTabTitle(): void {
    (this.leaf as unknown as { updateHeader?: () => void }).updateHeader?.();
  }

  getIcon(): string {
    return "network";
  }

  getState(): Record<string, unknown> {
    // `file` lets Obsidian treat this tab as showing that note (tab title, "reveal file", etc.)
    return { file: this.filePath, filePath: this.filePath };
  }

  async setState(state: unknown, result: ViewStateResult): Promise<void> {
    if (state && typeof state === "object") {
      // `filePath`: our own state. `file`: Obsidian opening a tree note.
      const s = state as { filePath?: unknown; file?: unknown };
      const value = typeof s.file === "string" ? s.file : s.filePath;
      if (typeof value === "string") {
        if (value !== this.filePath) this.options = {};
        this.filePath = value;
      } else if ("filePath" in s) this.filePath = null;
    }
    await super.setState(state, result);
    await this.refresh();
  }

  async onOpen(): Promise<void> {
    const container = this.containerEl.children[1] as HTMLElement;
    container.empty();
    container.addClass("ft-view");
    container.style.display = "flex";
    container.style.flexDirection = "column";
    this.toolbarEl = container.createDiv({ cls: "ft-toolbar" });
    this.bodyEl = container.createDiv({ cls: "ft-view-body ft-container" });
    this.addAction("file-text", "Open as Markdown", () => {
      if (this.filePath) void this.plugin.openAsMarkdown(this.leaf, this.filePath);
    });
    this.registerEvent(
      this.app.vault.on("rename", (file, oldPath) => {
        if (oldPath !== this.filePath) return;
        this.filePath = file.path;
        void this.refresh();
      })
    );
    await this.refresh();
  }

  async onClose(): Promise<void> {
    this.unsubscribe?.();
    this.unsubscribe = null;
  }

  async refresh(): Promise<void> {
    if (!this.toolbarEl || !this.bodyEl) return;

    const files = this.plugin.store.listTrees();
    // a brand-new tree may not be indexed yet: keep it as long as the file exists
    if (this.filePath && !files.some((f) => f.path === this.filePath)) {
      const current = this.app.vault.getFileByPath(this.filePath);
      if (current) files.unshift(current);
      else this.filePath = null;
    }
    if (!this.filePath && files.length) this.filePath = files[0].path;
    this.updateTabTitle();

    const toolbar = this.toolbarEl;
    toolbar.empty();

    const select = toolbar.createEl("select");
    for (const file of files) {
      const option = select.createEl("option", { text: file.basename });
      option.value = file.path;
    }
    select.value = this.filePath ?? "";
    select.onchange = () => {
      this.filePath = select.value;
      this.options = {};
      void this.refresh();
    };

    const addButton = (label: string, callback: () => void): HTMLButtonElement => {
      const button = toolbar.createEl("button", { text: label });
      button.onclick = callback;
      return button;
    };

    // borderless icon buttons, like Obsidian's own
    const addIcon = (icon: string, label: string, callback: () => void): HTMLButtonElement => {
      const button = toolbar.createEl("button", { cls: "clickable-icon ft-icon-button", attr: { "aria-label": label } });
      setIcon(button, icon);
      button.onclick = callback;
      return button;
    };
    const off = !this.filePath;
    const numberBox = (title: string, key: "ancestors" | "descendants"): void => {
      const input = toolbar.createEl("input", { type: "number" });
      input.min = "0";
      input.value = String(this.options[key] ?? 3);
      input.title = title;
      input.disabled = off;
      input.onchange = () => {
        const value = Number(input.value);
        this.options = { ...this.options, [key]: Number.isFinite(value) && value >= 0 ? Math.floor(value) : undefined };
        void this.renderBody();
      };
    };

    // what each item draws; the settings say which are shown and in what order
    const draw: Record<string, () => void> = {
      undo: () => {
        this.undoButton = addIcon("rotate-ccw", "Undo (Ctrl+Z)", () => void (this.filePath && this.plugin.undo(this.filePath)));
        this.undoButton.disabled = true;
      },
      redo: () => {
        this.redoButton = addIcon("rotate-cw", "Redo (Ctrl+Shift+Z)", () => void (this.filePath && this.plugin.redo(this.filePath)));
        this.redoButton.disabled = true;
      },
      fit: () => void (addButton("Fit", () => this.controls?.fit()).title = "Fit the whole tree on screen"),
      search: () => this.addSearch(toolbar),
      newTree: () => void addButton("New tree", () => this.newTree()),
      addPerson: () => void (addButton("Add person", () => this.addPerson()).disabled = off),
      focus: () => void (addButton("Focus\u2026", () => void this.focus()).disabled = off),
      showAll: () => void (addButton("Show all", () => this.showWholeTree()).disabled = off),
      fields: () =>
        void (addButton("Fields\u2026", () => {
          if (this.filePath) new TreeFieldsModal(this.app, this.plugin, this.filePath).open();
        }).disabled = off),
      groups: () =>
        void (addButton("Groups\u2026", () => {
          if (this.filePath) new GroupsModal(this.app, this.plugin, this.filePath).open();
        }).disabled = off),
      // group filter (filled after the tree loads)
      groupFilter: () => {
        this.groupSelect = toolbar.createEl("select");
        this.groupSelect.disabled = off;
        this.groupSelect.onchange = () => {
          this.options = { ...this.options, group: this.groupSelect!.value || undefined };
          void this.renderBody();
        };
      },
      copyEmbed: () => void (addButton("Copy embed", () => void this.copyEmbed()).disabled = off),
      ancestors: () => numberBox("Ancestor generations when focused", "ancestors"),
      descendants: () => numberBox("Descendant generations when focused", "descendants"),
    };
    // an item hidden in the settings leaves nothing behind for the redraw to touch
    this.undoButton = this.redoButton = this.groupSelect = this.searchInput = null;
    for (const id of this.plugin.settings.toolbarItems) draw[id]?.();

    this.unsubscribe?.();
    this.unsubscribe = null;
    this.bodyEl.empty();

    if (!this.filePath) {
      this.bodyEl.createDiv({
        cls: "ft-empty",
        text: files.length ? "Select a tree." : "No family trees yet. Click \u201CNew tree\u201D to create one.",
      });
      return;
    }

    this.unsubscribe = this.plugin.subscribe(this.filePath, () => void this.renderBody());
    await this.renderBody();
  }

  /** Redraws the tree; requests made during a redraw become one more redraw after it. */
  private renderBody = oneAtATime(() => this.drawBody());

  private async drawBody(): Promise<void> {
    const body = this.bodyEl;
    const path = this.filePath;
    if (!body || !path) return;

    let tree;
    try {
      tree = await this.plugin.readTree(path);
    } catch (error) {
      body.empty();
      body.createDiv({ cls: "ft-error", text: `Could not load tree: ${(error as Error).message}` });
      return;
    }
    if (!body.isConnected) return;
    this.tree = tree;
    // the info panel describes the tab being looked at, and keeps up with edits to its tree
    const info = this.plugin.infoSubject;
    if (this.app.workspace.getActiveViewOfType(TreeView) === this || !info || info.path === path) this.plugin.setInfoSubject(path, tree);
    if (!this.infoOffered) {
      this.infoOffered = true;
      this.plugin.offerInfoPanel();
    }
    // another tree, or the person was deleted: nobody is selected
    if (this.selectedId && !tree.people.some((p) => p.id === this.selectedId)) this.selectedId = null;
    if (this.undoButton) this.undoButton.disabled = !this.plugin.canUndo(path);
    if (this.redoButton) this.redoButton.disabled = !this.plugin.canRedo(path);

    if (this.groupSelect) {
      const sel = this.groupSelect;
      sel.empty();
      sel.createEl("option", { text: "All people", value: "" });
      for (const g of tree.groups) sel.createEl("option", { text: g.name, value: g.id });
      if (this.options.group && !tree.groups.some((g) => g.id === this.options.group)) {
        this.options = { ...this.options, group: undefined };
      }
      sel.value = this.options.group ?? "";
      this.groupNames = new Map(tree.groups.map((g) => [g.id, g.name]));
    }

    const zoomKey = JSON.stringify([path, this.options]);
    if (this.zoom?.key !== zoomKey) this.zoom = null;
    this.controls = renderTree(body, {
      tree,
      options: this.options,
      zoom: this.zoom?.state,
      onZoom: (state) => (this.zoom = { key: zoomKey, state }),
      colors: this.plugin.cardColors(),
      cardFields: this.plugin.settings.cardFields,
      maskLiving: this.plugin.settings.maskLiving,
      layoutAnchor: this.plugin.settings.layoutAnchor,
      imageSrc: (value) => this.plugin.imageSrc(value, path),
      onPersonOpen: (personId) => void this.plugin.openPersonOf(path, tree, personId),
      onGuestTree: (guest) => void this.plugin.openTreeAt(guest.tree, guest.id),
      onCreateNote: (personId) => void this.plugin.createPersonNote(path, personId),
      onAddRelative: (personId, kind) => void this.plugin.addRelative(path, personId, kind),
      onRelationship: (personId) => this.plugin.askRelationship(path, tree, personId),
      selectedId: this.selectedId ?? undefined,
      onSelect: (personId) => (this.selectedId = personId),
      onNoteClick: (link) => this.plugin.openNote(link, path),
      onNoteHover: (link, event, target) => this.plugin.previewNote(link, path, event, target),
    });

    // Problems in a hand-edited note: show them instead of failing silently.
    if (tree.warnings?.length) {
      const box = body.createEl("details", { cls: "ft-warnings" });
      box.createEl("summary", { text: `${tree.warnings.length} problem${tree.warnings.length === 1 ? "" : "s"} in the tree note` });
      for (const w of tree.warnings) box.createDiv({ text: w });
      // people whose note is gone: put the note back, or remove them and every link to them
      for (const link of tree.unloadedNotes ?? []) {
        const name = link.split("/").pop()!;
        const row = box.createDiv({ cls: "ft-missing-person" });
        row.createSpan({ text: `${name}: ` });
        if (this.app.metadataCache.getFirstLinkpathDest(link, path)) {
          row.createEl("button", { text: "Open note" }).onclick = () => this.plugin.openNote(link, path);
          continue; // the note is there but can't be read; fixing it by hand is the way
        }
        row.createEl("button", { text: "Restore note" }).onclick = () => void this.plugin.restoreMissingPerson(path, link);
        const remove = row.createEl("button", { text: "Remove from tree", cls: "mod-warning" });
        remove.onclick = () => {
          if (!window.confirm(`Remove “${name}” from the tree and from every relative's links?`)) return;
          void this.plugin.removeMissingPerson(path, link);
        };
      }
    }
  }

  /** A search box: typing lists matching people, picking one zooms to their card. */
  private addSearch(toolbar: HTMLElement): void {
    const wrap = toolbar.createDiv({ cls: "ft-search" });
    const input = wrap.createEl("input", { type: "search", attr: { placeholder: "Search people…", "aria-label": "Search people" } });
    this.searchInput = input;
    input.disabled = !this.filePath;
    const list = wrap.createDiv({ cls: "ft-search-results" });
    list.hide();
    let matches: { id: string }[] = [];
    let active = 0;

    const close = (): void => {
      list.hide();
      matches = [];
    };
    const highlight = (): void => {
      Array.from(list.children).forEach((el, i) => el.toggleClass("is-selected", i === active));
    };
    const pick = (id: string): void => {
      close();
      input.blur();
      void this.zoomToPerson(id);
    };
    const show = (): void => {
      list.empty();
      const people = searchPeople(this.tree?.people ?? [], input.value);
      matches = people;
      active = 0;
      if (!input.value.trim()) return void list.hide();
      if (!people.length) {
        list.createDiv({ cls: "ft-search-empty", text: "No one found" });
      }
      for (const person of people) {
        const item = list.createDiv({ cls: "ft-search-item" });
        item.createSpan({ text: person.name });
        const born = formatDate(person.birth);
        if (born) item.createSpan({ cls: "ft-search-date", text: `b. ${born}` });
        // mousedown, not click: it fires before the box loses focus and the list closes
        item.onmousedown = (event) => {
          event.preventDefault();
          pick(person.id);
        };
      }
      list.show();
      highlight();
    };

    input.oninput = show;
    input.onfocus = show;
    input.onblur = close;
    input.onkeydown = (event) => {
      if (event.key === "ArrowDown" || event.key === "ArrowUp") {
        if (!matches.length) return;
        event.preventDefault();
        active = (active + (event.key === "ArrowDown" ? 1 : -1) + matches.length) % matches.length;
        highlight();
      } else if (event.key === "Enter") {
        event.preventDefault();
        if (matches[active]) pick(matches[active].id);
      } else if (event.key === "Escape") {
        close();
      }
    };
  }

  /** Zooms to a person, first showing the whole tree when the current focus or group hides them. */
  async zoomToPerson(personId: string): Promise<void> {
    if (this.controls?.focusPerson(personId)) return;
    this.options = { ancestors: this.options.ancestors, descendants: this.options.descendants };
    await this.refresh();
    if (!this.controls?.focusPerson(personId)) new Notice("That person is not in this tree any more.");
    else new Notice("Showing the whole tree to find them.");
  }

  /** Copies a ```family-tree block for the current tree (or the focused branch). */
  private async copyEmbed(): Promise<void> {
    if (!this.filePath) return;
    const name = this.filePath.split("/").pop()!.replace(/\.md$/, "");
    const lines = ["```family-tree", `file: ${name}`];
    if (this.options.rootId) {
      lines.push(`root: ${this.options.rootId}`);
      if (this.options.ancestors !== undefined) lines.push(`ancestors: ${this.options.ancestors}`);
      if (this.options.descendants !== undefined) lines.push(`descendants: ${this.options.descendants}`);
    }
    if (this.options.group) {
      const gName = this.groupNames.get(this.options.group) ?? this.options.group;
      lines.push(`group: ${/[:#'"\[\]{}]/.test(gName) ? JSON.stringify(gName) : gName}`);
    }
    lines.push("```");
    await navigator.clipboard.writeText(lines.join("\n"));
    new Notice(this.options.group ? "Group embed copied" : this.options.rootId ? "Branch embed copied" : "Tree embed copied");
  }

  private newTree(): void {
    new TextPromptModal(this.app, "New family tree", async (name) => {
      this.filePath = await this.plugin.store.create(name);
      this.options = {};
      await this.refresh();
    }).open();
  }

  addPerson(): void {
    if (!this.filePath) return;
    void this.plugin.openPerson({ filePath: this.filePath });
  }

  // ---------------------------------------------------------------- used by keyboard shortcuts

  /** The tree's path and the person a shortcut acts on: the selected card, or one picked from a list. */
  withPerson(run: (treePath: string, personId: string) => void): void {
    const path = this.filePath;
    if (!path) return;
    if (this.selectedId && this.tree?.people.some((p) => p.id === this.selectedId)) return run(path, this.selectedId);
    const people = this.tree?.people ?? [];
    if (!people.length) return void new Notice("This tree has no people yet.");
    new PickPersonModal(this.app, people, (person) => {
      this.selectedId = person.id;
      run(path, person.id);
    }).open();
  }

  /** Puts the cursor in the search box. */
  focusSearch(): void {
    this.searchInput?.focus();
  }

  fitTree(): void {
    this.controls?.fit();
  }

  /** Shows only a person's branch, with the generations set in the toolbar. */
  focusBranch(personId: string): void {
    this.options = {
      group: this.options.group,
      rootId: personId,
      ancestors: this.options.ancestors ?? 3,
      descendants: this.options.descendants ?? 3,
    };
    void this.refresh();
  }

  showWholeTree(): void {
    this.options = {};
    void this.refresh();
  }

  private async focus(): Promise<void> {
    if (!this.filePath) return;
    try {
      const tree = await this.plugin.readTree(this.filePath);
      new PickPersonModal(this.app, tree.people, (person) => this.focusBranch(person.id)).open();
    } catch (error) {
      new Notice(`Could not load tree: ${(error as Error).message}`);
    }
  }
}
