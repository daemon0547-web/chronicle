import { CustomField } from "../customFields";
import { formatDate } from "../dates";
import { App, ButtonComponent, ColorComponent, Notice, Setting } from "obsidian";
import { DETAIL_FIELDS, EVENT_PARTS, EVENT_TYPES, isDeceased, TabId, TABS } from "../fields";
import { tabsInOrder } from "../formTabs";
import { imageStyle, MAX_ZOOM, positionParts } from "../image";
import type FamilyTreePlugin from "../main";
import { sortByDate } from "../order";
import { addMissingParents, addParent, addPerson, addSpouse, childrenOf, createGroup, createPerson, findPerson, isWebLink, parentKind, removePerson, setParentLink, sourceLink, unlinkParent, unlinkSpouse, updateSpouseRelation } from "../service";
import { ColorSlot, FamilyTreeFile } from "../types";
import { applyForm, copyForm, emptyForm, formFrom, formImage, FormState, mergeForm } from "./form";
import { ChooseParentModal } from "./ChooseParentModal";
import { ParentDetailsModal } from "./ParentDetailsModal";
import { PickPersonModal } from "./PickPersonModal";
import { PickTreeModal } from "./PickTreeModal";
import { SpouseDetailsModal } from "./SpouseDetailsModal";

export interface PersonEditorOptions {
  filePath: string;
  personId?: string;
  /** For a new child, otherParentId is the second parent chosen beforehand. */
  createAs?: { type: "parent" | "child" | "spouse"; targetId: string; otherParentId?: string };
}

type RelationKind = "parent" | "spouse" | "child";

/** What the surrounding container (modal or sidebar) does on the editor's behalf. */
export interface PersonEditorHost {
  setTitle(title: string): void;
  /** Nothing left to edit: cancelled, deleted, or the person could not be loaded. */
  close(): void;
  /** The Save button finished writing this person. */
  saved(personId: string): void;
  /** Switch to another person form. */
  open(opts: PersonEditorOptions): void;
}

/** The add / edit person form. It draws into any element, so a modal and a sidebar can share it. */
export class PersonEditor {
  private tree: FamilyTreeFile | null = null;
  private form: FormState = emptyForm();
  /** The saved values the form started from; used to spot unsaved changes. */
  private base: FormState = emptyForm();
  /** The tab on screen; it stays open when the form redraws. Until one is chosen, the first tab in the user's order. */
  private tab: TabId | null = null;
  private showTab: (tab: TabId) => void = () => {};
  private rendered = "";
  private busy = false;
  private disposed = false;

  constructor(private app: App, private plugin: FamilyTreePlugin, public opts: PersonEditorOptions, private containerEl: HTMLElement, private host: PersonEditorHost) {}

  async load(): Promise<void> {
    if (!(await this.pull())) {
      if (!this.disposed) this.host.close();
      return;
    }
    if (this.opts.createAs && !findPerson(this.tree!, this.opts.createAs.targetId)) {
      new Notice("Target person not found"); this.host.close(); return;
    }
    this.inheritGroups();
    this.render();
  }

  /** Redraws after the tree changed somewhere else, keeping unsaved edits. */
  async reload(): Promise<void> {
    if (this.busy || !this.tree) return;
    if (!(await this.pull(true))) return;
    if (this.signature() !== this.rendered) this.render(false);
  }

  isDirty(): boolean {
    return JSON.stringify(mergeForm(this.base, this.form, this.base)) !== JSON.stringify(this.base);
  }

  /** A new child starts in every group of its parents; the boxes stay editable. */
  private inheritGroups(): void {
    const relation = this.opts.createAs;
    if (this.opts.personId || relation?.type !== "child") return;
    const parentIds = [relation.targetId, relation.otherParentId].filter((id): id is string => !!id);
    const groups = new Set<string>();
    for (const id of parentIds) for (const g of findPerson(this.tree!, id)?.groups ?? []) groups.add(g);
    this.form.groups = this.tree!.groups.filter((g) => groups.has(g.id)).map((g) => g.id);
    // Pre-filled groups are not an unsaved change of their own
    this.base = copyForm(this.form);
  }

  /** Stops a replaced or closed editor from acting on its container. */
  dispose(): void {
    this.disposed = true;
  }

  /** Reads the file again, so saving never overwrites changes made elsewhere. */
  private async pull(quiet = false): Promise<boolean> {
    let tree: FamilyTreeFile;
    try {
      tree = await this.plugin.readTree(this.opts.filePath);
    } catch (error) {
      if (!quiet && !this.disposed) new Notice(`Could not load tree: ${(error as Error).message}`);
      return false;
    }
    if (this.disposed) return false;

    if (this.opts.personId) {
      const person = findPerson(tree, this.opts.personId);
      if (!person) { new Notice("Person not found"); this.host.close(); return false; }
      this.form = mergeForm(this.base, this.form, formFrom(person, this.fields()));
      this.base = formFrom(person, this.fields());
    }
    this.form.groups = this.form.groups.filter((id) => tree.groups.some((group) => group.id === id));
    this.tree = tree;
    return true;
  }

  /** Runs one write at a time, so a double click cannot add the same person twice. */
  private async exclusive(task: () => Promise<void>): Promise<void> {
    if (this.busy) return;
    this.busy = true;
    try { await task(); } finally { this.busy = false; }
  }

  private signature(): string {
    return JSON.stringify([this.tree, this.plugin.settings.extraColors, this.plugin.settings.customFields, this.plugin.settings.personFormTabs]);
  }

  /** After a write, the form matches the file again. */
  private markSaved(): void {
    const person = this.opts.personId ? findPerson(this.tree!, this.opts.personId) : undefined;
    if (person) this.form = formFrom(person, this.fields());
    this.base = copyForm(this.form);
  }

  private render(focusName = true): void {
    if (!this.tree || this.disposed) return;
    this.rendered = this.signature();
    const editing = !!this.opts.personId;
    this.host.setTitle(editing ? "Edit person" : "Add person");
    const el = this.containerEl;
    el.empty();

    const bar = el.createDiv({ cls: "ft-tabs", attr: { role: "tablist" } });
    const order = tabsInOrder(this.plugin.settings.personFormTabs);
    const tabs = order.map(([id, label]) => {
      const button = bar.createEl("button", { text: label, cls: "ft-tab", attr: { type: "button", role: "tab" } });
      button.onclick = () => this.showTab(id);
      return { id, button, panel: el.createDiv({ cls: "ft-tab-panel", attr: { role: "tabpanel" } }) };
    });
    this.showTab = (tab) => {
      this.tab = tab;
      for (const { id, button, panel } of tabs) {
        button.toggleClass("is-active", id === tab);
        button.setAttribute("aria-selected", String(id === tab));
        panel.toggle(id === tab);
      }
    };
    const panel = (id: TabId) => tabs.find((t) => t.id === id)!.panel;

    // "Living" or "Deceased" follows the death and burial boxes as they are typed
    let status: Setting | undefined;
    const showStatus = (): void => void status?.setDesc(isDeceased(this.form) ? "Deceased" : "Living");

    const basics = panel("basics");
    let nameInput: HTMLInputElement;
    new Setting(basics).setName("Name").addText((text) => {
      nameInput = text.inputEl;
      text.setValue(this.form.name).onChange((value) => (this.form.name = value));
    });
    this.renderDetails(basics, "basics", showStatus);
    new Setting(basics).setName("Gender").addDropdown((dropdown) => {
      dropdown.addOption("", "\u2014").addOption("F", "Female").addOption("M", "Male").addOption("X", "Other").setValue(this.form.gender).onChange((value) => (this.form.gender = value));
    });
    new Setting(basics).setName("Date of birth").addText((text) => text.setValue(this.form.birth).onChange((value) => (this.form.birth = value)));
    new Setting(basics).setName("Date of death").addText((text) =>
      text.setValue(this.form.death).onChange((value) => {
        this.form.death = value;
        showStatus();
      })
    );
    status = new Setting(basics).setName("Status");
    showStatus();

    this.renderImage(basics);

    for (const id of ["more", "background", "physical", "end"] as const) this.renderDetails(panel(id), id, showStatus);
    this.renderEvents(panel("events"));

    if (editing) {
      this.renderRelation(panel("family"), "Parents", "parent");
      this.renderRelation(panel("family"), "Spouses", "spouse");
      this.renderRelation(panel("family"), "Children", "child");
    } else panel("family").createDiv({ cls: "ft-hint", text: "Save this person first, then open the card to link family." });

    const ownNote = this.opts.personId ? findPerson(this.tree, this.opts.personId)?.file : undefined;
    new Setting(panel("files"))
      .setName("Linked note")
      .setDesc(
        ownNote
          ? `This person has their own note, ${ownNote}: their details live in its properties and stay in step with the tree.`
          : "Name or path of an existing note. Click the underlined name on the card to open it."
      )
      .addText((text) => text.setValue(this.form.note).setDisabled(!!ownNote).onChange((value) => (this.form.note = value)));
    this.renderSources(panel("files"));

    this.renderCardColor(panel("card"));
    this.renderGroups(panel("card"));

    for (const [id] of TABS) this.renderCustom(panel(id), id);

    this.tab ??= order[0][0];
    this.showTab(this.tab);

    const buttons = el.createDiv({ cls: "ft-modal-buttons" });
    buttons.createEl("button", { text: "Save", cls: "mod-cta" }).onclick = () => void this.save();
    buttons.createEl("button", { text: "Cancel" }).onclick = () => this.host.close();

    if (editing) {
      buttons.createEl("button", { text: "Copy embed snippet" }).onclick = () => void this.copyEmbed();
      buttons.createEl("button", { text: "Delete person" }).onclick = () => void this.deletePerson();
    }

    if (!focusName || this.tab !== "basics") return;
    window.setTimeout(() => {
      nameInput?.focus();
      nameInput?.select();
    }, 50);
  }

  /** Custom fields of this tree (presets and its own), for the form. */
  private fields(): CustomField[] {
    return this.tree ? this.plugin.customFieldsFor(this.tree) : [];
  }

  /** The custom fields shown in one tab: a text box, or a dropdown of their options. */
  private renderCustom(el: HTMLElement, tab: TabId): void {
    const fields = this.fields().filter((f) => f.tab === tab);
    if (!fields.length) return;
    el.createEl("h4", { text: "Custom fields", cls: "ft-custom-heading" });
    for (const field of fields) {
      const value = this.form.custom[field.name] ?? "";
      const set = (v: string) => void (this.form.custom[field.name] = v);
      const setting = new Setting(el).setName(field.name);
      if (field.type === "text") {
        setting.addText((text) => text.setValue(value).onChange(set));
        continue;
      }
      setting.addDropdown((dropdown) => {
        dropdown.addOption("", "—");
        for (const option of field.options) dropdown.addOption(option, option);
        // a value typed by hand that is not an option is still shown, and kept
        if (value && !field.options.includes(value)) dropdown.addOption(value, value + " (not an option)");
        dropdown.setValue(value).onChange(set);
      });
    }
  }

  /** The text boxes of one tab. */
  private renderDetails(el: HTMLElement, tab: TabId, changed: () => void): void {
    for (const field of DETAIL_FIELDS) {
      if (field.tab !== tab) continue;
      new Setting(el).setName(field.label).addText((text) => {
        if ("hint" in field) text.setPlaceholder(field.hint);
        text.setValue(this.form[field.prop]).onChange((value) => {
          this.form[field.prop] = value;
          changed();
        });
      });
    }
  }

  /** A list of dated events. Only this part redraws when one is added or removed. */
  private renderEvents(el: HTMLElement): void {
    el.empty();
    if (!this.form.events.length) el.createDiv({ cls: "ft-hint", text: "No life events yet." });
    this.form.events.forEach((event, index) => {
      const card = el.createDiv({ cls: "ft-event" });
      new Setting(card)
        .setName("Kind of event")
        .addDropdown((dropdown) => {
          for (const [value, label] of EVENT_TYPES) dropdown.addOption(value, label);
          // a kind typed by hand in the note stays selectable
          if (!EVENT_TYPES.some(([value]) => value === event.type)) dropdown.addOption(event.type, event.type);
          dropdown.setValue(event.type).onChange((value) => (this.form.events[index].type = value));
        })
        .addButton((button) =>
          button.setButtonText("Remove").onClick(() => {
            this.form.events.splice(index, 1);
            this.renderEvents(el);
          })
        );
      for (const part of EVENT_PARTS) {
        new Setting(card)
          .setName(part[0].toUpperCase() + part.slice(1))
          // looked up on every keystroke: reading the file again replaces these objects
          .addText((text) => text.setValue(event[part] ?? "").onChange((value) => (this.form.events[index][part] = value)));
      }
    });
    const actions = el.createDiv({ cls: "ft-rel-actions" });
    actions.createEl("button", { text: "\uFF0B Add event", attr: { type: "button" } }).onclick = () => {
      this.form.events.push({ type: EVENT_TYPES[0][0] });
      this.renderEvents(el);
    };
  }

  /** Palette swatches, a custom picker and a button to clear either one. Updates in place so focus stays put. */
  private renderCardColor(el: HTMLElement): void {
    const extras = this.plugin.settings.extraColors;
    const setting = new Setting(el).setName("Card color").setDesc("Pick a palette color or a custom one. Without either, the card uses the default from settings.");
    const swatches: HTMLButtonElement[] = [];
    let picker: ColorComponent | undefined;
    let removeButton: ButtonComponent | undefined;

    const select = (color: string, slot?: ColorSlot): void => {
      // Set the picker first: it may fire onChange, which the lines below then override.
      picker?.setValue((slot === undefined ? color : extras[slot]) || "#ffffff");
      this.form.color = color;
      this.form.colorSlot = slot;
      sync();
    };
    const sync = (): void => {
      swatches.forEach((swatch, slot) => {
        const selected = !this.form.color && this.form.colorSlot === slot;
        swatch.toggleClass("is-selected", selected);
        swatch.setAttribute("aria-pressed", String(selected));
      });
      removeButton?.setDisabled(!this.form.color && this.form.colorSlot === undefined);
    };

    ([0, 1, 2] as ColorSlot[]).forEach((slot) => {
      const swatch = setting.controlEl.createEl("button", { cls: "ft-swatch", attr: { type: "button", "aria-label": `Palette color ${slot + 1}` } });
      swatch.style.backgroundColor = extras[slot];
      swatch.onclick = () => select("", slot);
      swatches.push(swatch);
    });

    setting.addColorPicker((component) => {
      picker = component;
      const slot = this.form.colorSlot;
      component.setValue(this.form.color || (slot === undefined ? "#ffffff" : extras[slot]));
      component.onChange((value) => {
        this.form.color = value;
        this.form.colorSlot = undefined;
        sync();
      });
    });

    setting.addButton((button) => {
      removeButton = button;
      button.setButtonText("Remove color").onClick(() => select(""));
    });

    sync();
  }

  /** The image that would be saved right now. */
  private currentImage(): string {
    return formImage(this.form);
  }

  /** Upload or link a profile image. Typing a link updates in place so focus stays put. */
  private renderImage(el: HTMLElement): void {
    let removeButton: ButtonComponent | undefined;
    let uploadButton: ButtonComponent | undefined;
    let options: HTMLDetailsElement | undefined;
    let frame: HTMLDivElement | undefined;
    let preview: HTMLImageElement | undefined;
    const cropControls: Setting[] = [];
    let previewTimer = 0;
    // Waits for typing to pause, so half-typed links are not requested.
    const loadPreview = (): void => {
      window.clearTimeout(previewTimer);
      previewTimer = window.setTimeout(() => {
        const image = this.currentImage();
        if (image) preview?.setAttribute("src", this.plugin.imageSrc(image, this.opts.filePath));
        else preview?.removeAttribute("src");
      }, 500);
    };
    const sync = (): void => {
      const hasImage = !!this.currentImage();
      removeButton?.buttonEl.toggle(hasImage);
      uploadButton?.setButtonText(hasImage ? "Change Image" : "Upload Image");
      options?.toggle(hasImage);
      frame?.toggleClass("is-whole", this.form.showWholeImage);
      if (preview) preview.style.cssText = imageStyle(this.form);
      cropControls.forEach((control) => control.settingEl.toggle(!this.form.showWholeImage));
    };

    new Setting(el)
      .setName("Profile Image")
      .addButton((btn) => {
        removeButton = btn;
        btn.setButtonText("Remove Image").setWarning().onClick(() => {
          this.form.image = "";
          this.form.imageLink = "";
          this.render();
        });
      })
      .addButton((btn) => {
        uploadButton = btn;
        const fileInput = document.createElement("input");
        fileInput.type = "file";
        fileInput.accept = "image/*";
        fileInput.onchange = (e) => {
          const file = (e.target as HTMLInputElement).files?.[0];
          if (!file) return;
          const reader = new FileReader();
          reader.onload = (re) => {
            const img = new Image();
            img.onload = () => {
              const canvas = document.createElement("canvas");
              const ctx = canvas.getContext("2d")!;
              const maxSize = 512; // High Res
              let w = img.width, h = img.height;
              if (w > h) { h = (maxSize / w) * h; w = maxSize; }
              else { w = (maxSize / h) * w; h = maxSize; }
              canvas.width = w; canvas.height = h;
              ctx.drawImage(img, 0, 0, w, h);
              this.form.image = canvas.toDataURL("image/jpeg", 0.9);
              this.form.imageLink = "";
              this.render();
            };
            img.src = re.target?.result as string;
          };
          reader.readAsDataURL(file);
        };
        btn.buttonEl.onclick = () => fileInput.click();
      });

    new Setting(el)
      .setName("Image link")
      .setDesc("Or paste the web address of an image. It needs an internet connection to show.")
      .addText((text) =>
        text
          .setPlaceholder("https://example.com/photo.jpg")
          .setValue(this.form.imageLink)
          .onChange((value) => {
            this.form.imageLink = value;
            sync();
            loadPreview();
          })
      );

    options = el.createEl("details", { cls: "ft-image-options" });
    options.createEl("summary", { text: "Additional options" });
    frame = options.createDiv({ cls: "ft-card-image-frame ft-image-preview" });
    preview = frame.createEl("img", { cls: "ft-card-image", attr: { alt: "Image preview" } });
    if (this.currentImage()) preview.setAttribute("src", this.plugin.imageSrc(this.currentImage(), this.opts.filePath));

    new Setting(options)
      .setName("Show whole image")
      .setDesc("Fit the entire picture on the card instead of cropping it.")
      .addToggle((toggle) =>
        toggle.setValue(this.form.showWholeImage).onChange((value) => {
          this.form.showWholeImage = value;
          sync();
        })
      );

    const addSlider = (name: string, min: number, max: number, step: number, value: number, apply: (value: number) => void): void => {
      const control = new Setting(options!).setName(name).addSlider((slider) => {
        slider.setLimits(min, max, step).setValue(value);
        // "input" fires while dragging, so the preview follows live.
        slider.sliderEl.addEventListener("input", () => {
          apply(Number(slider.sliderEl.value));
          sync();
        });
      });
      cropControls.push(control);
    };
    const [x, y] = positionParts(this.form.imagePosition);
    addSlider("Zoom", 1, MAX_ZOOM, 0.1, this.form.imageZoom, (value) => (this.form.imageZoom = value));
    addSlider("Move left / right", 0, 100, 1, x, (value) => (this.form.imagePosition = `${value}% ${positionParts(this.form.imagePosition)[1]}%`));
    addSlider("Move up / down", 0, 100, 1, y, (value) => (this.form.imagePosition = `${positionParts(this.form.imagePosition)[0]}% ${value}%`));

    sync();
  }

  /** Files and web pages attached to the person. Adding or removing one saves right away. */
  private renderSources(el: HTMLElement): void {
    const section = el.createDiv({ cls: "ft-rel" });
    section.createEl("h4", { text: "Sources" });
    const person = this.opts.personId ? findPerson(this.tree!, this.opts.personId) : undefined;
    if (!person) {
      section.createDiv({ cls: "ft-hint", text: "Save this person first, then open the card to add files." });
      return;
    }
    if (!person.sources?.length) section.createDiv({ cls: "ft-hint", text: "None" });
    for (const source of person.sources ?? []) {
      const row = section.createDiv({ cls: "ft-rel-row" });
      row.createSpan({ text: sourceLink(source).label });
      const buttons = row.createDiv({ cls: "ft-rel-actions" });
      buttons.createEl("button", { text: "Open" }).onclick = () => this.plugin.openSource(source, this.opts.filePath);
      buttons.createEl("button", { text: "Remove" }).onclick = () => void this.action(() => {
        // only the link goes away; the file stays in the vault
        const target = findPerson(this.tree!, this.opts.personId!);
        if (!target) return;
        const left = (target.sources ?? []).filter((s) => s !== source);
        target.sources = left.length ? left : undefined;
      });
    }

    const input = document.createElement("input");
    input.type = "file";
    input.multiple = true;
    input.onchange = () => {
      const files = Array.from(input.files ?? []);
      if (files.length) void this.addSources(files);
    };
    const actions = section.createDiv({ cls: "ft-rel-actions" });
    actions.createEl("button", { text: "\uFF0B Add file" }).onclick = () => input.click();
  }

  private addSources(files: File[]): Promise<void> {
    return this.exclusive(async () => {
      if (!(await this.pull())) return;
      try {
        // keep what was typed in the form, as the relationship buttons do
        this.applyForm();
        await this.plugin.saveTree(this.opts.filePath, this.tree!);
        this.markSaved();
        const loaded = await Promise.all(files.map(async (file) => ({ name: file.name, data: await file.arrayBuffer() })));
        await this.plugin.addSources(this.opts.filePath, this.opts.personId!, loaded);
      } catch (error) {
        new Notice(`Could not add the file: ${(error as Error).message}`);
      }
      if (await this.pull()) this.render();
    });
  }

  private renderGroups(el: HTMLElement): void {
    if (!this.tree) return;
    const tree = this.tree;
    const section = el.createDiv({ cls: "ft-rel" });
    section.createEl("h4", { text: "Groups" });
    if (!tree.groups.length) section.createDiv({ cls: "ft-hint", text: "No groups yet." });
    for (const group of tree.groups) {
      const label = section.createEl("label", { cls: "ft-group-check" });
      const box = label.createEl("input", { type: "checkbox" });
      box.checked = this.form.groups.includes(group.id);
      box.onchange = () => {
        this.form.groups = box.checked ? [...this.form.groups, group.id] : this.form.groups.filter((id) => id !== group.id);
      };
      label.createSpan({ cls: "ft-group-swatch" }).style.borderColor = group.color;
      label.createSpan({ text: group.name });
    }
    const add = section.createDiv({ cls: "ft-rel-actions" });
    const input = add.createEl("input", { type: "text", placeholder: "New group" });
    add.createEl("button", { text: "\uFF0B Add" }).onclick = () => {
      const name = input.value;
      if (!name.trim()) return;
      void this.exclusive(async () => {
        if (!(await this.pull())) return;
        const g = createGroup(this.tree!, name);
        if (!this.form.groups.includes(g.id)) this.form.groups.push(g.id);
        await this.plugin.saveTree(this.opts.filePath, this.tree!);
        this.render();
      });
    };
  }

  private renderRelation(el: HTMLElement, title: string, kind: RelationKind): void {
    if (!this.tree || !this.opts.personId) return;
    const person = findPerson(this.tree, this.opts.personId);
    if (!person) return;

    const section = el.createDiv({ cls: "ft-rel" });
    section.createEl("h4", { text: title });
    
    if (kind === "spouse") {
      if (!person.spouses.length) section.createDiv({ cls: "ft-hint", text: "None" });
      for (const s of sortByDate(person.spouses, (relation) => relation.startDate)) {
        const rel = findPerson(this.tree, s.id);
        if (!rel) continue;
        const row = section.createDiv({ cls: "ft-rel-row" });
        row.createSpan({ text: `${rel.name} (${s.status})` });
        
        const btnGroup = row.createDiv({ cls: "ft-rel-actions" });
        btnGroup.createEl("button", { text: "Edit Details" }).onclick = () => {
          new SpouseDetailsModal(this.app, rel.name, s, (status, start, end) => {
            void this.action(() => {
              // update both partners so the two copies never disagree
              updateSpouseRelation(this.tree!, this.opts.personId!, s.id, { status, startDate: start, endDate: end });
            });
          }).open();
        };
        btnGroup.createEl("button", { text: "Unlink" }).onclick = () => void this.action(() => unlinkSpouse(this.tree!, this.opts.personId!, s.id));
      }
    } else {
      const ids = kind === "parent" ? person.parents : sortByDate(childrenOf(this.tree, person.id), (child) => child.birth).map((child) => child.id);
      if (!ids.length) section.createDiv({ cls: "ft-hint", text: "None" });
      for (const id of ids) {
        const relative = findPerson(this.tree, id);
        if (!relative) continue;
        const row = section.createDiv({ cls: "ft-rel-row" });
        // the link always lives on the child
        const [child, parent] = kind === "parent" ? [person, relative] : [relative, person];
        const category = parentKind(child, parent.id);
        const date = child.parentLinks?.find((l) => l.id === parent.id)?.date;
        const label = category === "biological" ? "" : ` (${category}${date ? `, ${formatDate(date)}` : ""})`;
        row.createSpan({ text: relative.name + label });
        const btnGroup = row.createDiv({ cls: "ft-rel-actions" });
        btnGroup.createEl("button", { text: "Edit Details" }).onclick = () => {
          new ParentDetailsModal(this.app, parent.name, child.name, category, date ?? "", (newKind, newDate) => {
            void this.action(() => setParentLink(this.tree!, child.id, parent.id, newKind, newDate));
          }).open();
        };
        btnGroup.createEl("button", { text: "Unlink" }).onclick = () => void this.action(() => {
          if (kind === "parent") unlinkParent(this.tree!, this.opts.personId!, id);
          else unlinkParent(this.tree!, id, this.opts.personId!);
        });
      }
    }

    const actions = section.createDiv({ cls: "ft-rel-actions" });
    actions.createEl("button", { text: "\uFF0B New" }).onclick = () => {
      // Fewer than two parents: create the missing cards right away. Otherwise use the usual form.
      const needsParents = kind === "parent" && person.parents.filter((id) => findPerson(this.tree!, id)).length < 2;
      if (!needsParents) return void this.addNew(kind);
      void this.action(() => {
        const added = addMissingParents(this.tree!, person.id);
        new Notice(`Added ${added.map((p) => p.name).join(" and ")}. Open their cards to edit them.`);
      });
    };
    actions.createEl("button", { text: "Link existing" }).onclick = () => this.linkExisting(kind);
    actions.createEl("button", { text: "Link from another tree" }).onclick = () => this.linkOtherTree(kind);
  }

  private applyForm(): void {
    if (!this.tree || !this.opts.personId) return;
    const person = findPerson(this.tree, this.opts.personId);
    if (person) applyForm(person, this.form);
  }

  private action(mutate: () => void): Promise<void> {
    return this.exclusive(async () => {
      if (!(await this.pull())) return;
      this.applyForm();
      try { mutate(); } catch (error) { new Notice((error as Error).message); return; }
      await this.plugin.saveTree(this.opts.filePath, this.tree!);
      this.markSaved();
      this.render();
    });
  }

  private async save(): Promise<void> {
    const name = this.form.name.trim();
    if (!name) { this.showTab("basics"); new Notice("Name is required"); return; }
    const link = this.form.imageLink.trim();
    if (link && !isWebLink(link)) { this.showTab("basics"); new Notice("Image link must start with http:// or https://"); return; }

    await this.exclusive(async () => {
      if (!(await this.pull())) return;
      const tree = this.tree!;
      let savedId = this.opts.personId;

      if (savedId) {
        this.applyForm();
      } else {
        const person = createPerson({ name });
        applyForm(person, this.form);
        addPerson(tree, person);
        savedId = person.id;

        const relation = this.opts.createAs;
        if (relation) {
          try {
            if (relation.type === "parent") addParent(tree, relation.targetId, person.id);
            else if (relation.type === "child") {
              addParent(tree, person.id, relation.targetId);
              if (relation.otherParentId && findPerson(tree, relation.otherParentId)) addParent(tree, person.id, relation.otherParentId);
            }
            else addSpouse(tree, relation.targetId, person.id);
          } catch (error) { new Notice((error as Error).message); return; }
        }
      }

      await this.plugin.saveTree(this.opts.filePath, tree);
      this.markSaved();
      this.host.saved(savedId);
    });
  }

  private addNew(kind: RelationKind): Promise<void> {
    return this.exclusive(async () => {
      const targetId = this.opts.personId;
      if (!targetId || !(await this.pull())) return;
      this.applyForm();
      await this.plugin.saveTree(this.opts.filePath, this.tree!);
      this.markSaved();
      const target = findPerson(this.tree!, targetId);
      if (kind !== "child" || !target) {
        this.host.open({ filePath: this.opts.filePath, createAs: { type: kind, targetId } });
        return;
      }
      new ChooseParentModal(this.app, target, this.tree!.people, (otherParentId) => {
        if (this.disposed) return;
        this.host.open({ filePath: this.opts.filePath, createAs: { type: "child", targetId, otherParentId: otherParentId || undefined } });
      }).open();
    });
  }

  private linkExisting(kind: RelationKind): void {
    if (!this.tree || !this.opts.personId) return;
    const person = findPerson(this.tree, this.opts.personId);
    if (!person) return;

    const existing = new Set(kind === "parent" ? person.parents : kind === "spouse" ? person.spouses.map(s => s.id) : childrenOf(this.tree, person.id).map(c => c.id));
    const candidates = this.tree.people.filter((p) => p.id !== person.id && !existing.has(p.id));

    new PickPersonModal(this.app, candidates, (candidate) => {
      void this.action(() => {
        if (kind === "parent") addParent(this.tree!, this.opts.personId!, candidate.id);
        else if (kind === "spouse") addSpouse(this.tree!, this.opts.personId!, candidate.id);
        else addParent(this.tree!, candidate.id, this.opts.personId!);
      });
    }).open();
  }

  /** Pick another tree, then one of its people; both trees then show the relation. */
  private linkOtherTree(kind: RelationKind): void {
    if (!this.opts.personId) return;
    const trees = this.plugin.store.listTrees().filter((f) => f.path !== this.opts.filePath);
    if (!trees.length) return void new Notice("There is no other tree to link to.");
    new PickTreeModal(this.app, trees, (file) => {
      void (async () => {
        let other: FamilyTreeFile;
        try {
          other = await this.plugin.readTree(file.path);
        } catch (error) {
          return void new Notice(`Could not load tree: ${(error as Error).message}`);
        }
        const people = other.people.filter((p) => !p.guest);
        if (!people.length) return void new Notice(`“${file.basename}” has no people yet.`);
        new PickPersonModal(this.app, people, (candidate) => void this.linkAcross(kind, file.path, candidate.id)).open();
      })();
    }).open();
  }

  private linkAcross(kind: RelationKind, otherTree: string, otherId: string): Promise<void> {
    return this.exclusive(async () => {
      if (!(await this.pull())) return;
      // what was typed in the form is saved first, as the other relationship buttons do
      this.applyForm();
      await this.plugin.saveTree(this.opts.filePath, this.tree!);
      this.markSaved();
      await this.plugin.linkAcross(this.opts.filePath, this.opts.personId!, kind, otherTree, otherId);
      if (await this.pull()) {
        this.markSaved();
        this.render();
      }
    });
  }

  private async deletePerson(): Promise<void> {
    if (!this.tree || !this.opts.personId) return;
    const person = findPerson(this.tree, this.opts.personId);
    const name = person?.name || "this person";
    const note = person?.file ? `\n\nTheir note (${person.file}) is not deleted; it just stops being part of the tree.` : "";
    if (!window.confirm(`Delete “${name}” from the tree? Every relative's links to them are removed too.${note}`)) return;
    await this.exclusive(async () => {
      if (!(await this.pull())) return;
      removePerson(this.tree!, this.opts.personId!);
      await this.plugin.saveTree(this.opts.filePath, this.tree!);
      this.host.close();
    });
  }

  private async copyEmbed(): Promise<void> {
    if (!this.opts.personId) return;
    const snippet = ["```family-tree", `file: "${this.opts.filePath}"`, `root: ${this.opts.personId}`, "ancestors: 3", "descendants: 3", "height: 480px", "```"].join("\n");
    try { await navigator.clipboard.writeText(snippet); new Notice("Embed snippet copied"); } catch { new Notice(snippet); }
  }
}
