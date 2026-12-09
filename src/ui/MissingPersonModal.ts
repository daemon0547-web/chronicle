import { App, Modal } from "obsidian";

export interface MissingPersonActions {
  restore: () => Promise<void>;
  remove: () => Promise<void>;
}

/**
 * Asked when a person's note is gone: put the note back, take the person out of
 * the tree and every relative's links, or leave the tree as it is for now.
 */
export class MissingPersonModal extends Modal {
  constructor(app: App, private name: string, private treeName: string, private actions: MissingPersonActions) {
    super(app);
  }

  onOpen(): void {
    this.setTitle(`“${this.name}” note deleted`);
    this.contentEl.createEl("p", {
      text: `${this.name}'s card is hidden in “${this.treeName}”, but relatives still link to them. What should happen?`,
    });
    const list = this.contentEl.createEl("ul", { cls: "ft-list-modal" });
    list.createEl("li", { text: "Restore note: puts the note back, so the card and its relations return." });
    list.createEl("li", { text: "Remove from tree: takes them out of the tree and out of every relative's links." });
    list.createEl("li", { text: "Decide later: the tree's problem list keeps both choices." });

    const buttons = this.contentEl.createDiv({ cls: "ft-modal-buttons" });
    buttons.createEl("button", { text: "Decide later" }).onclick = () => this.close();
    const remove = buttons.createEl("button", { text: "Remove from tree", cls: "mod-warning" });
    remove.onclick = () => {
      if (!window.confirm(`Remove “${this.name}” from the tree and from every relative's links? Undo in the tree brings the links back.`)) return;
      this.close();
      void this.actions.remove();
    };
    const restore = buttons.createEl("button", { text: "Restore note", cls: "mod-cta" });
    restore.onclick = () => {
      this.close();
      void this.actions.restore();
    };
  }

  onClose(): void {
    this.contentEl.empty();
  }
}
