import { App, Modal, Notice } from "obsidian";
import type FamilyTreePlugin from "../main";
import { createGroup, removeGroup } from "../service";
import { FamilyTreeFile } from "../types";

/** Create, rename, recolour and delete the groups of one tree. */
export class GroupsModal extends Modal {
  private tree: FamilyTreeFile | null = null;

  constructor(app: App, private plugin: FamilyTreePlugin, private filePath: string) {
    super(app);
  }

  onOpen(): void {
    void this.init();
  }

  private async init(): Promise<void> {
    try {
      this.tree = await this.plugin.readTree(this.filePath);
    } catch (error) {
      new Notice(`Could not load tree: ${(error as Error).message}`);
      this.close();
      return;
    }
    this.render();
  }

  private render(): void {
    if (!this.tree) return;
    const tree = this.tree;
    this.titleEl.setText("Groups");
    const el = this.contentEl;
    el.empty();

    if (!tree.groups.length) el.createDiv({ cls: "ft-hint", text: "No groups yet." });

    for (const group of tree.groups) {
      const row = el.createDiv({ cls: "ft-group-row" });
      const color = row.createEl("input", { type: "color" });
      color.value = group.color;
      color.onchange = () => {
        const value = color.value;
        group.color = value;
        void this.change((latest) => {
          const target = latest.groups.find((x) => x.id === group.id);
          if (target) target.color = value;
        });
      };
      const name = row.createEl("input", { type: "text" });
      name.value = group.name;
      name.onchange = () => {
        const value = name.value.trim();
        if (!value) return;
        group.name = value;
        void this.change((latest) => {
          const target = latest.groups.find((x) => x.id === group.id);
          if (target) target.name = value;
        });
      };
      const count = tree.people.filter((p) => p.groups?.includes(group.id)).length;
      row.createSpan({ cls: "ft-hint", text: `${count} ${count === 1 ? "person" : "people"}` });
      row.createEl("button", { text: "Delete" }).onclick = () => {
        if (!window.confirm(`Delete group “${group.name}”? People stay in the tree.`)) return;
        void this.change((latest) => removeGroup(latest, group.id)).then(() => this.render());
      };
    }

    const add = el.createDiv({ cls: "ft-group-row" });
    const input = add.createEl("input", { type: "text", placeholder: "New group name" });
    const create = () => {
      const value = input.value;
      if (!value.trim()) return;
      input.value = "";
      void this.change((latest) => void createGroup(latest, value)).then(() => this.render());
    };
    add.createEl("button", { text: "Add group", cls: "mod-cta" }).onclick = create;
    input.addEventListener("keydown", (e) => {
      if (e.key === "Enter") create();
    });
  }

  /** Applies one change to the saved tree, keeping edits made elsewhere while this window is open. */
  private async change(mutate: (tree: FamilyTreeFile) => void): Promise<void> {
    try {
      this.tree = await this.plugin.updateTree(this.filePath, mutate);
    } catch (error) {
      new Notice(`Could not save tree: ${(error as Error).message}`);
    }
  }

  onClose(): void {
    this.contentEl.empty();
  }
}
