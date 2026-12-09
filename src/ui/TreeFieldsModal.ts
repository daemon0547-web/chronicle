import { App, Modal, Notice, Setting } from "obsidian";
import { customFieldId, renameCardField } from "../cardFields";
import { renameCustomValues, setTreeFields, treeFields } from "../customFields";
import type FamilyTreePlugin from "../main";
import { renderFieldList } from "./CustomFieldModal";

/** The custom fields of one tree: the presets from the settings, and the tree's own, which can be edited here. */
export class TreeFieldsModal extends Modal {
  constructor(app: App, private plugin: FamilyTreePlugin, private treePath: string) {
    super(app);
  }

  onOpen(): void {
    this.setTitle("Custom fields of this tree");
    void this.draw();
  }

  private async draw(): Promise<void> {
    const el = this.contentEl;
    let fields;
    try {
      fields = treeFields(await this.plugin.readTree(this.treePath));
    } catch (error) {
      el.empty();
      el.createDiv({ cls: "ft-error", text: `Could not load tree: ${(error as Error).message}` });
      return;
    }
    el.empty();

    const presets = this.plugin.settings.customFields;
    new Setting(el).setName("From the settings (all trees)").setHeading();
    if (!presets.length) el.createDiv({ cls: "ft-hint", text: "None. Add them in Settings → Chronicle." });
    for (const preset of presets) {
      const replaced = fields.some((f) => f.name.toLowerCase() === preset.name.toLowerCase());
      el.createDiv({ cls: "ft-hint", text: replaced ? `${preset.name} (replaced by this tree's own field)` : preset.name });
    }

    new Setting(el)
      .setName("This tree only")
      .setDesc("Saved in the tree note's properties. Renaming a field moves the values of this tree's people to the new name.")
      .setHeading();
    renderFieldList(this.app, el.createDiv(), fields, (next, renamed) => void this.save(next, renamed));

    // card contents are one list for all trees, so a tree's field is added to it here
    if (fields.length) {
      new Setting(el)
        .setName("Show on cards")
        .setDesc("Shown fields join Card contents in the settings, where their order is set. Trees without the field show nothing for it.")
        .setHeading();
      for (const field of fields) {
        const id = customFieldId(field.name);
        const shown = () => this.plugin.settings.cardFields.some((f) => f.toLowerCase() === id.toLowerCase());
        new Setting(el).setName(field.name).addToggle((toggle) =>
          toggle.setValue(shown()).onChange(async (on) => {
            const rest = this.plugin.settings.cardFields.filter((f) => f.toLowerCase() !== id.toLowerCase());
            await this.plugin.setCardFields(on ? [...rest, id] : rest);
          })
        );
      }
    }
  }

  private async save(fields: ReturnType<typeof treeFields>, renamed?: { from: string; to: string }): Promise<void> {
    try {
      await this.plugin.updateTree(this.treePath, (tree) => {
        setTreeFields(tree, fields);
        if (renamed) renameCustomValues(tree, renamed.from, renamed.to);
      });
      // a renamed field stays on the cards; other trees may still use a deleted name, so it stays listed
      if (renamed) await this.plugin.setCardFields(renameCardField(this.plugin.settings.cardFields, renamed.from, renamed.to));
    } catch (error) {
      new Notice((error as Error).message);
    }
    await this.draw();
  }

  onClose(): void {
    this.contentEl.empty();
  }
}
