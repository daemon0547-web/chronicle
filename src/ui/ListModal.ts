import { App, Modal } from "obsidian";

/** A title, a sentence and a list of plain-text points, with a close button. */
export class ListModal extends Modal {
  constructor(app: App, private title: string, private intro: string, private items: string[]) {
    super(app);
  }

  onOpen(): void {
    this.setTitle(this.title);
    this.contentEl.createEl("p", { text: this.intro });
    const list = this.contentEl.createEl("ul", { cls: "ft-list-modal" });
    for (const item of this.items) list.createEl("li", { text: item });
    const buttons = this.contentEl.createDiv({ cls: "ft-modal-buttons" });
    buttons.createEl("button", { text: "Close", cls: "mod-cta" }).onclick = () => this.close();
  }

  onClose(): void {
    this.contentEl.empty();
  }
}
