import { ItemView, Notice, WorkspaceLeaf } from "obsidian";
import type FamilyTreePlugin from "../main";
import { PersonEditor, PersonEditorOptions } from "../ui/PersonEditor";

export const PERSON_VIEW_TYPE = "family-tree-person-view";

/** The person form docked in a sidebar. */
export class PersonView extends ItemView {
  private editor: PersonEditor | null = null;
  private unsubscribe: (() => void) | null = null;

  constructor(leaf: WorkspaceLeaf, private plugin: FamilyTreePlugin) {
    super(leaf);
  }

  getViewType(): string {
    return PERSON_VIEW_TYPE;
  }

  getDisplayText(): string {
    return "Person editor";
  }

  getIcon(): string {
    return "user";
  }

  async onOpen(): Promise<void> {
    this.contentEl.addClass("ft-person-sidebar");
    // The form stays open while files move around, so follow renames and deletions.
    this.registerEvent(
      this.app.vault.on("rename", (file, oldPath) => {
        if (this.editor?.opts.filePath !== oldPath) return;
        this.editor.opts = { ...this.editor.opts, filePath: file.path };
        this.watch(this.editor, file.path);
      })
    );
    this.registerEvent(
      this.app.vault.on("delete", (file) => {
        if (this.editor?.opts.filePath === file.path) this.clear();
      })
    );
    if (!this.editor) this.clear();
  }

  async onClose(): Promise<void> {
    this.release();
    this.contentEl.empty();
  }

  /** Shows a person (or a new-person form), asking first if that would drop unsaved edits. */
  show(opts: PersonEditorOptions): void {
    const current = this.editor;
    if (current) {
      // Clicking the card that is already open must not reset the form.
      if (opts.personId && current.opts.personId === opts.personId && current.opts.filePath === opts.filePath) return;
      if (current.isDirty() && !window.confirm("Discard unsaved changes?")) return;
    }

    this.release();
    this.contentEl.empty();
    const heading = this.contentEl.createEl("h3");
    // A write that finishes after the sidebar moved on must not touch the newer form.
    const isCurrent = (): boolean => this.editor === editor;
    const editor: PersonEditor = new PersonEditor(this.app, this.plugin, opts, this.contentEl.createDiv(), {
      setTitle: (title) => heading.setText(title),
      close: () => {
        if (isCurrent()) this.clear();
      },
      saved: (personId) => {
        new Notice("Person saved");
        // A new person stays open, now as an existing one.
        if (isCurrent() && !editor.opts.personId) this.show({ filePath: editor.opts.filePath, personId });
      },
      open: (next) => {
        if (isCurrent()) this.show(next);
      },
    });
    this.editor = editor;
    this.watch(editor, opts.filePath);
    void editor.load();
  }

  private watch(editor: PersonEditor, path: string): void {
    this.unsubscribe?.();
    this.unsubscribe = this.plugin.subscribe(path, () => void editor.reload());
  }

  private release(): void {
    this.unsubscribe?.();
    this.unsubscribe = null;
    this.editor?.dispose();
    this.editor = null;
  }

  private clear(): void {
    this.release();
    this.contentEl.empty();
    this.contentEl.createDiv({ cls: "ft-empty", text: "Click a person in a family tree to edit them here." });
  }
}
