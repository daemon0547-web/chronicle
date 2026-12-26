import { App, DropdownComponent, Notice, PluginSettingTab, Setting, TextComponent } from "obsidian";
import { CARD_FIELD_OPTIONS, CUSTOM_PREFIX, cardFieldLabel, customFieldId, moveCardField, renameCardField } from "./cardFields";
import { renderFieldList } from "./ui/CustomFieldModal";
import { DATE_ORDERS, DateOrder, DISPLAY_FORMATS, formatDate } from "./dates";
import type FamilyTreePlugin from "./main";
import { CUSTOM_PALETTE_ID, PALETTES } from "./palettes";
import type { Gender } from "./types";
import type { TabId } from "./fields";
import { DEFAULT_TAB_ORDER, moveTab, tabsInOrder } from "./formTabs";
import { DEFAULT_TOOLBAR_ITEMS, moveToolbarItem, toolbarItemLabel } from "./toolbar";
import { TextPromptModal } from "./ui/TextPromptModal";

/** Dropdown value shown while the pattern box holds a hand-typed pattern. */
const CUSTOM_FORMAT = "__custom__";

export class FamilyTreeSettingTab extends PluginSettingTab {
  /**
   * Shows Obsidian's Hotkeys page with only Chronicle's commands. That page has no
   * public API, so if it changes, the user is told where to find it instead.
   */
  private openHotkeys(): void {
    try {
      const setting = (this.app as unknown as { setting: { openTabById(id: string): { searchComponent?: { setValue(v: string): void }; updateHotkeyVisibility?(): void } } }).setting;
      const tab = setting.openTabById("hotkeys");
      tab.searchComponent?.setValue("Chronicle");
      tab.updateHotkeyVisibility?.();
    } catch {
      new Notice("Open Settings → Hotkeys and search for “Chronicle”.");
    }
  }

  /**
   * Card contents: the photo, then the shown lines in their order with arrows to
   * move them, then everything that can still be switched on. Only this part redraws.
   */
  private renderCardContents(el: HTMLElement): void {
    el.empty();
    const shown = this.plugin.settings.cardFields;
    const update = async (next: string[]) => {
      await this.plugin.setCardFields(next);
      this.renderCardContents(el);
    };
    const toggle = (setting: Setting, id: string, on: boolean) =>
      setting.addToggle((t) => t.setValue(on).onChange((value) => void update(value ? [...shown, id] : shown.filter((f) => f !== id))));

    toggle(new Setting(el).setName("Photo").setDesc("Always right under the name."), "photo", shown.includes("photo"));

    const presets = this.plugin.settings.customFields.map((f) => customFieldId(f.name));
    const isPreset = (id: string) => presets.some((p) => p.toLowerCase() === id.toLowerCase());
    const lines = shown.filter((id) => id !== "photo");
    lines.forEach((id, i) => {
      const desc = id.startsWith(CUSTOM_PREFIX) ? (isPreset(id) ? "Custom field" : "Custom field of a tree") : "";
      const setting = new Setting(el).setName(cardFieldLabel(id)).setDesc(desc);
      setting.addExtraButton((b) => b.setIcon("arrow-up").setTooltip("Move up").setDisabled(i === 0).onClick(() => void update(moveCardField(shown, id, -1))));
      setting.addExtraButton((b) =>
        b.setIcon("arrow-down").setTooltip("Move down").setDisabled(i === lines.length - 1).onClick(() => void update(moveCardField(shown, id, 1)))
      );
      toggle(setting, id, true);
    });

    const hidden = [...CARD_FIELD_OPTIONS.map((o) => o.id).filter((id) => id !== "photo"), ...presets].filter(
      (id) => !shown.some((s) => s.toLowerCase() === id.toLowerCase())
    );
    if (hidden.length) el.createDiv({ cls: "ft-hint ft-card-hidden-heading", text: "Not shown" });
    for (const id of hidden) toggle(new Setting(el).setName(cardFieldLabel(id)).setDesc(id.startsWith(CUSTOM_PREFIX) ? "Custom field" : ""), id, false);
  }

  /** Toolbar items: the shown ones in their order with arrows to move them, then the hidden ones. Only this part redraws. */
  private renderToolbarItems(el: HTMLElement): void {
    el.empty();
    const shown = this.plugin.settings.toolbarItems;
    const update = async (next: string[]) => {
      await this.plugin.setToolbarItems(next);
      this.renderToolbarItems(el);
    };
    const toggle = (setting: Setting, id: string, on: boolean) =>
      setting.addToggle((t) => t.setValue(on).onChange((value) => void update(value ? [...shown, id] : shown.filter((f) => f !== id))));

    shown.forEach((id, i) => {
      const setting = new Setting(el).setName(toolbarItemLabel(id));
      setting.addExtraButton((b) => b.setIcon("arrow-up").setTooltip("Move up").setDisabled(i === 0).onClick(() => void update(moveToolbarItem(shown, id, -1))));
      setting.addExtraButton((b) =>
        b.setIcon("arrow-down").setTooltip("Move down").setDisabled(i === shown.length - 1).onClick(() => void update(moveToolbarItem(shown, id, 1)))
      );
      toggle(setting, id, true);
    });

    const hidden = DEFAULT_TOOLBAR_ITEMS.filter((id) => !shown.includes(id));
    if (hidden.length) el.createDiv({ cls: "ft-hint ft-card-hidden-heading", text: "Not shown" });
    for (const id of hidden) toggle(new Setting(el).setName(toolbarItemLabel(id)), id, false);
  }

  constructor(app: App, private plugin: FamilyTreePlugin) {
    super(app, plugin);
  }

  /** The open tab; kept so a redraw after a change stays on it. */
  private activeTab = "general";

  display(): void {
    const { containerEl } = this;
    containerEl.empty();

    const tabs: [id: string, label: string, draw: (el: HTMLElement) => void][] = [
      ["general", "General", (el) => this.displayGeneral(el)],
      ["appearance", "Appearance", (el) => this.displayAppearance(el)],
      ["data", "Fields & dates", (el) => this.displayData(el)],      ["privacy", "Privacy", (el) => this.displayPrivacy(el)],
      ["gedcom", "Import & export", (el) => this.displayGedcom(el)],
    ];
    if (!tabs.some(([id]) => id === this.activeTab)) this.activeTab = tabs[0][0];

    const bar = containerEl.createDiv({ cls: "ft-settings-tabs", attr: { role: "tablist" } });
    const panel = containerEl.createDiv({ cls: "ft-settings-panel", attr: { role: "tabpanel" } });
    for (const [id, label, draw] of tabs) {
      const button = bar.createEl("button", { cls: "ft-settings-tab", text: label, attr: { role: "tab" } });
      button.toggleClass("is-active", id === this.activeTab);
      button.setAttr("aria-selected", String(id === this.activeTab));
      button.onclick = () => {
        this.activeTab = id;
        this.display();
      };
      if (id === this.activeTab) draw(panel);
    }
  }

  private displayGeneral(containerEl: HTMLElement): void {
    new Setting(containerEl)
      .setName("Family tree folder")
      .setDesc("Folder where new trees are created. Each tree is a Markdown note; you can move it anywhere afterwards.")
      .addText((text) =>
        text
          .setPlaceholder("Family Trees")
          .setValue(this.plugin.settings.folder)
          .onChange(async (value) => {
            this.plugin.settings.folder = value.trim() || "Family Trees";
            await this.plugin.saveSettings();
            this.plugin.refreshViews();
          })
      );

    new Setting(containerEl).setName("Pictures and files").setHeading();

    new Setting(containerEl)
      .setName("Pictures and files folder")
      .setDesc('Each tree gets its own subfolder here. Leave empty to use an "assets" folder next to each tree. Files already added are not moved.')
      .addText((text) =>
        text
          .setPlaceholder("Family Trees/assets")
          .setValue(this.plugin.settings.assetsFolder)
          .onChange(async (value) => {
            this.plugin.settings.assetsFolder = value.trim();
            await this.plugin.saveSettings();
          })
      );

    new Setting(containerEl)
      .setName("Person notes folder")
      .setDesc("Where “Create note” (right-click a card) puts a person’s own note. Leave empty to use a “People” folder next to each tree. Notes already made are not moved.")
      .addText((text) =>
        text
          .setPlaceholder("Family Trees/People")
          .setValue(this.plugin.settings.personNotesFolder)
          .onChange(async (value) => {
            this.plugin.settings.personNotesFolder = value.trim();
            await this.plugin.saveSettings();
          })
      );

    new Setting(containerEl).setName("Keyboard shortcuts").setHeading();

    new Setting(containerEl)
      .setName("Set keyboard shortcuts")
      .setDesc(
        "Add person; add a parent, child or spouse; edit a person; open their note; search; fit the tree; focus a branch; show the whole tree. " +
          "They work in an open family tree, on the selected card (the last one clicked); with none selected, you pick the person."
      )
      .addButton((button) => button.setButtonText("Open hotkeys").onClick(() => this.openHotkeys()));

    new Setting(containerEl).setName("Editing").setHeading();

    new Setting(containerEl)
      .setName("Edit people in")
      .setDesc("Where the form opens when you add a person, double-click a card, press Enter on the selected card, or choose Edit in a card’s menu.")
      .addDropdown((dropdown) =>
        dropdown
          .addOption("modal", "Modal (default)")
          .addOption("sidebar", "Right sidebar")
          .setValue(this.plugin.settings.editorLocation)
          .onChange(async (value) => {
            this.plugin.settings.editorLocation = value === "sidebar" ? "sidebar" : "modal";
            await this.plugin.saveSettings();
          })
      );

    new Setting(containerEl)
      .setName("Person form tabs")
      .setDesc("The order of the tabs (Basics, More details, …) in the form you use to add or edit a person. The form opens on the first one.")
      .setHeading();
    this.renderFormTabs(containerEl.createDiv());
  }

  /** The tabs of the person form in their order, with arrows to move them. Only this part redraws. */
  private renderFormTabs(el: HTMLElement): void {
    el.empty();
    const order = this.plugin.settings.personFormTabs;
    const update = async (next: TabId[]) => {
      await this.plugin.setPersonFormTabs(next);
      this.renderFormTabs(el);
    };
    tabsInOrder(order).forEach(([id, label], i) => {
      new Setting(el)
        .setName(label)
        .addExtraButton((b) => b.setIcon("arrow-up").setTooltip("Move up").setDisabled(i === 0).onClick(() => void update(moveTab(order, id, -1))))
        .addExtraButton((b) => b.setIcon("arrow-down").setTooltip("Move down").setDisabled(i === order.length - 1).onClick(() => void update(moveTab(order, id, 1))));
    });
    new Setting(el).addButton((b) =>
      b.setButtonText("Reset order").setDisabled(order.every((id, i) => id === DEFAULT_TAB_ORDER[i])).onClick(() => void update([...DEFAULT_TAB_ORDER]))
    );
  }

  private displayAppearance(containerEl: HTMLElement): void {
    this.displayColors(containerEl);

    new Setting(containerEl)
      .setName("Card contents")
      .setDesc("What each card shows under the name. A detail only takes room on cards of people who have it; hover a line on a card to see which detail it is.")
      .setHeading();
    const cardEl = containerEl.createDiv();
    this.renderCardContents(cardEl);

    new Setting(containerEl)
      .setName("Toolbar")
      .setDesc("The buttons and boxes above a tree, from left to right. Switch off the ones you don't use, and use the arrows to put the rest in the order you like. The tree picker is always there.")
      .setHeading();
    this.renderToolbarItems(containerEl.createDiv());

    new Setting(containerEl).setName("Layout").setHeading();

    new Setting(containerEl)
      .setName("Grow trees upward from")
      .setDesc(
        "The name of the person each tree is arranged around, so their father's family and mother's family stay on their own sides. Leave empty to pick automatically: the person with the most known ancestors. A tree without anyone by this name uses the automatic choice."
      )
      .addText((text) =>
        text
          .setPlaceholder("Automatic")
          .setValue(this.plugin.settings.layoutAnchor)
          .onChange(async (value) => {
            this.plugin.settings.layoutAnchor = value.trim();
            await this.plugin.saveSettings();
            this.plugin.refreshViews();
          })
      );

  }

  private displayData(containerEl: HTMLElement): void {
    new Setting(containerEl)
      .setName("Custom fields (all trees)")
      .setDesc("Extra person fields every tree gets. A tree can add its own with the “Fields…” button in its toolbar, or replace one of these by giving its own field the same name. Renaming a field here does not move values already saved under the old name.")
      .setHeading();
    renderFieldList(this.app, containerEl.createDiv(), this.plugin.settings.customFields, async (fields, renamed) => {
      // cards keep showing a renamed field, and stop showing a deleted one
      let cards = this.plugin.settings.cardFields;
      if (renamed) cards = renameCardField(cards, renamed.from, renamed.to);
      for (const old of this.plugin.settings.customFields) {
        const gone = !fields.some((f) => f.name.toLowerCase() === old.name.toLowerCase()) && old.name !== renamed?.from;
        if (gone) cards = renameCardField(cards, old.name, undefined);
      }
      this.plugin.settings.customFields = fields;
      await this.plugin.setCardFields(cards);
      this.display();
    });

    this.displayDates(containerEl);
  }

  private displayPrivacy(containerEl: HTMLElement): void {
    new Setting(containerEl).setName("Privacy").setHeading();

    new Setting(containerEl)
      .setName("Mask living people")
      .setDesc(
        "Handy before sharing a screenshot. Anyone without a death date is shown as “Living Smith” with only their birth year, like “1980–”; their photo and details are hidden. Nothing is changed in your files."
      )
      .addToggle((toggle) =>
        toggle.setValue(this.plugin.settings.maskLiving).onChange(async (value) => {
          this.plugin.settings.maskLiving = value;
          await this.plugin.saveSettings();
          this.plugin.refreshViews();
        })
      );

    new Setting(containerEl)
      .setName("Open tree info with a tree")
      .setDesc("Shows the Tree info panel (numbers about the tree, and answers to relationship questions) in the right sidebar when a family tree opens. You can always open it from the command “Show tree info panel”.")
      .addToggle((toggle) =>
        toggle.setValue(this.plugin.settings.openInfoPanel).onChange(async (value) => {
          this.plugin.settings.openInfoPanel = value;
          await this.plugin.saveSettings();
        })
      );

  }


  private displayGedcom(containerEl: HTMLElement): void {
    new Setting(containerEl).setName("GEDCOM").setHeading();

    const picker = containerEl.createEl("input", { type: "file", attr: { accept: ".ged,.gedcom,.GED" } });
    picker.style.display = "none";
    picker.onchange = async () => {
      const file = picker.files?.[0];
      picker.value = ""; // so the same file can be chosen again
      if (!file) return;
      const data = await file.arrayBuffer();
      const suggested = file.name.replace(/\.(ged|gedcom)$/i, "");
      new TextPromptModal(this.app, "Name of the new tree", (name) => this.plugin.importGedcomFile(name, file.name, data), suggested).open();
    };
    new Setting(containerEl)
      .setName("Import a GEDCOM file")
      .setDesc(
        "Creates a new tree from a .ged file; nothing in your vault is replaced. A copy of the original file is kept in the tree's pictures and files folder, " +
          "and anything that could not be imported is listed in a report note next to the tree, with its line number and text."
      )
      .addButton((button) => button.setButtonText("Choose file…").setCta().onClick(() => picker.click()));

    const trees = this.plugin.store.listTrees();
    let selected = trees[0]?.path ?? "";
    new Setting(containerEl)
      .setName("Export a tree")
      .setDesc("Saves the tree as a standard GEDCOM 5.5.1 file (UTF-8) next to the tree note, readable by other genealogy programs. Dates are written in GEDCOM form using “Read dates as” above.")
      .addDropdown((dropdown) => {
        if (!trees.length) dropdown.addOption("", "No trees yet");
        for (const tree of trees) dropdown.addOption(tree.path, tree.basename);
        dropdown.setValue(selected).onChange((value) => (selected = value));
      })
      .addButton((button) =>
        button
          .setButtonText("Export")
          .setDisabled(!trees.length)
          .onClick(() => {
            if (selected) void this.plugin.exportGedcomFile(selected);
          })
      );
  }

  private displayDates(containerEl: HTMLElement): void {
    const settings = this.plugin.settings;
    new Setting(containerEl).setName("Dates").setHeading();
    const save = async (): Promise<void> => {
      this.plugin.applyDateSettings();
      await this.plugin.saveSettings();
      this.plugin.refreshViews();
      showPreview();
    };

    new Setting(containerEl)
      .setName("Read dates as")
      .setDesc("The order of day, month and year in dates typed with numbers. Any separator works: 03/12/26, 03-12-26 or 03.12.26. Dates with a four-digit year first, like 1990-05-12, are always year first.")
      .addDropdown((dropdown) => {
        for (const [order, label] of DATE_ORDERS) dropdown.addOption(order, label);
        dropdown.setValue(settings.dateOrder).onChange(async (value) => {
          settings.dateOrder = value as DateOrder;
          await save();
        });
      });

    let patternText: TextComponent | undefined;
    let formatDropdown: DropdownComponent | undefined;
    const format = new Setting(containerEl)
      .setName("Show dates as")
      .addDropdown((dropdown) => {
        formatDropdown = dropdown;
        for (const [pattern, label] of DISPLAY_FORMATS) dropdown.addOption(pattern, label);
        dropdown.addOption(CUSTOM_FORMAT, "Custom pattern");
        const known = DISPLAY_FORMATS.some(([pattern]) => pattern === settings.dateFormat);
        dropdown.setValue(known ? settings.dateFormat : CUSTOM_FORMAT).onChange(async (value) => {
          if (value === CUSTOM_FORMAT) return;
          settings.dateFormat = value;
          patternText?.setValue(value);
          await save();
        });
      })
      .addText((text) => {
        patternText = text;
        text.setPlaceholder("MMM DD, YYYY").setValue(settings.dateFormat).onChange(async (value) => {
          settings.dateFormat = value;
          const known = DISPLAY_FORMATS.some(([pattern]) => pattern === value);
          formatDropdown?.setValue(known ? value : CUSTOM_FORMAT);
          await save();
        });
      });
    const showPreview = (): void => {
      const example = "03/12/26";
      const shown = formatDate(example, { readOrder: settings.dateOrder, displayFormat: settings.dateFormat });
      format.setDesc(`Pattern letters: YYYY or YY for the year, MMMM (December), MMM (Dec), MM (12) or M for the month, DD (03) or D (3) for the day. Leave empty to show dates as written. Dates are always saved as you typed them. Example: ${example} is shown as ${shown}.`);
    };
    showPreview();
  }

  private displayColors(containerEl: HTMLElement): void {
    const settings = this.plugin.settings;
    new Setting(containerEl).setName("Colors").setHeading();

    const save = async (): Promise<void> => {
      await this.plugin.saveSettings();
      this.plugin.refreshViews();
    };

    let paletteDropdown: DropdownComponent | undefined;
    const markCustom = (): void => {
      settings.palette = CUSTOM_PALETTE_ID;
      paletteDropdown?.setValue(CUSTOM_PALETTE_ID);
    };

    new Setting(containerEl)
      .setName("Palette")
      .setDesc("Pick a ready-made set of colors. Editing a color below switches to Custom.")
      .addDropdown((dropdown) => {
        paletteDropdown = dropdown;
        for (const palette of PALETTES) dropdown.addOption(palette.id, palette.name);
        dropdown.addOption(CUSTOM_PALETTE_ID, "Custom");
        dropdown.setValue(settings.palette).onChange(async (value) => {
          const palette = PALETTES.find((p) => p.id === value);
          settings.palette = value;
          if (palette) {
            settings.genderColors = { ...palette.colors };
            settings.extraColors = [...palette.extras];
          }
          await save();
          this.display(); // show the new colors in the pickers below
        });
      });

    new Setting(containerEl)
      .setName("Color cards by gender")
      .setDesc("Cards without their own color use the color of their gender.")
      .addToggle((toggle) =>
        toggle.setValue(settings.useGenderColors).onChange(async (value) => {
          settings.useGenderColors = value;
          await save();
          this.display();
        })
      );

    if (settings.useGenderColors) {
      const genders: [Gender, string][] = [
        ["M", "Male"],
        ["F", "Female"],
        ["X", "Other"],
      ];
      for (const [gender, label] of genders) {
        new Setting(containerEl).setName(`${label} color`).addColorPicker((picker) =>
          picker.setValue(settings.genderColors[gender]).onChange(async (value) => {
            settings.genderColors[gender] = value;
            markCustom();
            await save();
          })
        );
      }
    }

    settings.extraColors.forEach((hex, slot) => {
      new Setting(containerEl)
        .setName(`Extra color ${slot + 1}`)
        .setDesc("Can be picked when editing a card.")
        .addColorPicker((picker) =>
          picker.setValue(hex).onChange(async (value) => {
            settings.extraColors[slot] = value;
            markCustom();
            await save();
          })
        );
    });
  }
}
