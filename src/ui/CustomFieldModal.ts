import { App, Modal, Notice, Setting } from "obsidian";
import { CustomField, DEFAULT_FIELD_TAB, fieldNameProblem } from "../customFields";
import { TABS, TabId } from "../fields";

const TYPE_LABELS: Record<CustomField["type"], string> = { text: "Text", dropdown: "Dropdown" };
const tabLabel = (tab: TabId) => TABS.find(([id]) => id === tab)?.[1] ?? tab;

/** Creates or edits one custom field: its name, text or dropdown, the dropdown's options, and its tab. */
export class CustomFieldModal extends Modal {
  private field: CustomField;

  /** `others`: the fields it must not share a name with. */
  constructor(app: App, field: CustomField | null, private others: CustomField[], private onSave: (field: CustomField) => void) {
    super(app);
    this.field = field ? { ...field, options: [...field.options] } : { name: "", type: "text", options: [], tab: DEFAULT_FIELD_TAB };
  }

  onOpen(): void {
    this.setTitle(this.field.name ? `Edit “${this.field.name}”` : "New custom field");
    this.draw();
  }

  private draw(): void {
    const el = this.contentEl;
    el.empty();
    const f = this.field;
    new Setting(el).setName("Name").setDesc("Shown in the person form, and written in the notes as the property name.").addText((text) => {
      text.setPlaceholder("Eye color").setValue(f.name).onChange((value) => (f.name = value));
      window.setTimeout(() => text.inputEl.focus(), 50);
    });
    new Setting(el).setName("Type").addDropdown((dropdown) => {
      for (const [type, label] of Object.entries(TYPE_LABELS)) dropdown.addOption(type, label);
      dropdown.setValue(f.type).onChange((value) => {
        f.type = value as CustomField["type"];
        this.draw();
      });
    });
    if (f.type === "dropdown") {
      new Setting(el).setName("Options").setDesc("One per line, in the order they are offered.").addTextArea((area) => {
        area.setPlaceholder("Blue\nBrown\nGreen").setValue(f.options.join("\n")).onChange((value) => {
          f.options = value.split("\n").map((o) => o.trim()).filter((o, i, all) => o && all.indexOf(o) === i);
        });
        area.inputEl.rows = 6;
      });
    }
    new Setting(el).setName("Shown in tab").setDesc("Where the field appears in the person form.").addDropdown((dropdown) => {
      for (const [id, label] of TABS) dropdown.addOption(id, label);
      dropdown.setValue(f.tab).onChange((value) => (f.tab = value as TabId));
    });
    const buttons = el.createDiv({ cls: "ft-modal-buttons" });
    buttons.createEl("button", { text: "Save", cls: "mod-cta" }).onclick = () => this.save();
    buttons.createEl("button", { text: "Cancel" }).onclick = () => this.close();
  }

  private save(): void {
    const f = { ...this.field, name: this.field.name.trim() };
    const problem = fieldNameProblem(f.name, this.others);
    if (problem) return void new Notice(problem);
    if (f.type === "dropdown" && !f.options.length) return void new Notice("A dropdown needs at least one option.");
    if (f.type === "text") f.options = [];
    this.close();
    this.onSave(f);
  }

  onClose(): void {
    this.contentEl.empty();
  }
}

/**
 * A list of fields with Edit and Delete, and an Add button. `onChange` gets the
 * new list, and for a renamed field its old and new name.
 */
export function renderFieldList(
  app: App,
  el: HTMLElement,
  fields: CustomField[],
  onChange: (fields: CustomField[], renamed?: { from: string; to: string }) => void
): void {
  if (!fields.length) el.createDiv({ cls: "ft-hint", text: "No fields yet." });
  fields.forEach((field, i) => {
    const desc = `${TYPE_LABELS[field.type]}${field.type === "dropdown" ? ` (${field.options.join(", ")})` : ""} · ${tabLabel(field.tab)} tab`;
    new Setting(el)
      .setName(field.name)
      .setDesc(desc)
      .addButton((b) =>
        b.setButtonText("Edit").onClick(() => {
          const others = fields.filter((_, j) => j !== i);
          new CustomFieldModal(app, field, others, (edited) => {
            const next = fields.map((f, j) => (j === i ? edited : f));
            onChange(next, edited.name !== field.name ? { from: field.name, to: edited.name } : undefined);
          }).open();
        })
      )
      .addButton((b) =>
        b.setButtonText("Delete").setWarning().onClick(() => {
          if (!window.confirm(`Delete the field “${field.name}”? Values already saved stay in the notes.`)) return;
          onChange(fields.filter((_, j) => j !== i));
        })
      );
  });
  new Setting(el).addButton((b) =>
    b.setButtonText("Add field").setCta().onClick(() => new CustomFieldModal(app, null, fields, (field) => onChange([...fields, field])).open())
  );
}
