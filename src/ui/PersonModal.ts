import { App, Modal } from "obsidian";
import type FamilyTreePlugin from "../main";
import { PersonEditor, PersonEditorOptions } from "./PersonEditor";

/** The person form in a pop-up over the tree. */
export class PersonModal extends Modal {
  private editor: PersonEditor | null = null;

  constructor(app: App, private plugin: FamilyTreePlugin, private opts: PersonEditorOptions) {
    super(app);
  }

  onOpen(): void {
    this.editor = new PersonEditor(this.app, this.plugin, this.opts, this.contentEl, {
      setTitle: (title) => this.titleEl.setText(title),
      close: () => this.close(),
      saved: () => this.close(),
      open: (opts) => {
        this.close();
        new PersonModal(this.app, this.plugin, opts).open();
      },
    });
    void this.editor.load();
  }

  onClose(): void {
    this.editor?.dispose();
    this.contentEl.empty();
  }
}
