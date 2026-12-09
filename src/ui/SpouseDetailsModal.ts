import { App, Modal, Setting } from "obsidian";
import { SpouseRelation, SpouseStatus } from "../types";

export class SpouseDetailsModal extends Modal {
  private status: SpouseStatus;
  private startDate: string;
  private endDate: string;

  constructor(
    app: App,
    private spouseName: string,
    relation: SpouseRelation,
    private onSave: (status: SpouseStatus, startDate?: string, endDate?: string) => void
  ) {
    super(app);
    this.status = relation.status || "married";
    this.startDate = relation.startDate || "";
    this.endDate = relation.endDate || "";
  }

  onOpen(): void {
    this.titleEl.setText(`Relationship with ${this.spouseName}`);

    new Setting(this.contentEl)
      .setName("Status")
      .addDropdown((drop) => {
        drop.addOption("married", "Married");
        drop.addOption("divorced", "Divorced");
        drop.addOption("widowed", "Widowed");
        drop.addOption("partner", "Partner");
        drop.addOption("engaged", "Engaged");
        drop.setValue(this.status);
        drop.onChange((val) => (this.status = val as SpouseStatus));
      });

    new Setting(this.contentEl)
      .setName("Start Date")
      .setDesc("e.g., 1990 or 12 May 1990")
      .addText((text) =>
        text.setValue(this.startDate).onChange((val) => (this.startDate = val))
      );

    new Setting(this.contentEl)
      .setName("End Date")
      .setDesc("Leave blank if current")
      .addText((text) =>
        text.setValue(this.endDate).onChange((val) => (this.endDate = val))
      );

    const buttons = this.contentEl.createDiv({ cls: "ft-modal-buttons" });
    buttons.createEl("button", { text: "Save", cls: "mod-cta" }).onclick = () => {
      this.close();
      this.onSave(this.status, this.startDate.trim() || undefined, this.endDate.trim() || undefined);
    };
    buttons.createEl("button", { text: "Cancel" }).onclick = () => this.close();
  }

  onClose(): void {
    this.contentEl.empty();
  }
}