import { App, Modal, Setting } from "obsidian";
import { ParentKind } from "../types";

const LABELS: Record<ParentKind, string> = { biological: "Biological", adoptive: "Adoptive", foster: "Foster" };

/** Biological, adoptive or foster, and the date of the adoption or placement. */
export class ParentDetailsModal extends Modal {
  constructor(
    app: App,
    private parentName: string,
    private childName: string,
    private kind: ParentKind,
    private date: string,
    private onSave: (kind: ParentKind, date?: string) => void
  ) {
    super(app);
  }

  onOpen(): void {
    this.setTitle(`${this.parentName} and ${this.childName}`);
    this.draw();
  }

  private draw(): void {
    const el = this.contentEl;
    el.empty();
    new Setting(el).setName("Category").addDropdown((drop) => {
      for (const [kind, label] of Object.entries(LABELS)) drop.addOption(kind, label);
      drop.setValue(this.kind).onChange((value) => {
        this.kind = value as ParentKind;
        this.draw(); // the date only applies to adoptive and foster
      });
    });
    if (this.kind !== "biological") {
      new Setting(el)
        .setName(this.kind === "adoptive" ? "Date of adoption" : "Date of foster placement")
        .setDesc("e.g., 1990 or 12 May 1990")
        .addText((text) => text.setValue(this.date).onChange((value) => (this.date = value)));
    }
    const buttons = el.createDiv({ cls: "ft-modal-buttons" });
    buttons.createEl("button", { text: "Save", cls: "mod-cta" }).onclick = () => {
      this.close();
      this.onSave(this.kind, this.kind === "biological" ? undefined : this.date.trim() || undefined);
    };
    buttons.createEl("button", { text: "Cancel" }).onclick = () => this.close();
  }

  onClose(): void {
    this.contentEl.empty();
  }
}
