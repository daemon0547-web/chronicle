import { formatDate } from "../dates";
import { App, Modal } from "obsidian";
import { Person } from "../types";

/**
 * Asked before adding a child: who is the other parent?
 * Partners of the first parent come first, then everyone else in the tree.
 */
export class ChooseParentModal extends Modal {
  private chosen = false;

  constructor(app: App, private parent: Person, private people: Person[], private onChoose: (otherParentId: string) => void) {
    super(app);
  }

  onOpen(): void {
    this.setTitle(`Other parent of ${this.parent.name}'s child`);
    const partnerIds = new Set(this.parent.spouses.map((s) => s.id));
    const partners = this.people.filter((p) => partnerIds.has(p.id));
    const others = this.people.filter((p) => p.id !== this.parent.id && !partnerIds.has(p.id));
    const { contentEl } = this;
    contentEl.addClass("ft-choose-parent");

    this.section(contentEl, "Partners", partners, "No partners yet.");

    const filter = contentEl.createEl("input", { type: "text", placeholder: "Search people…", cls: "ft-choose-filter" });
    const otherList = this.section(contentEl, "Other people", others, "No other people in the tree.");
    filter.oninput = () => {
      const q = filter.value.toLowerCase();
      otherList.querySelectorAll<HTMLElement>("button").forEach((b) => b.toggle(b.textContent!.toLowerCase().includes(q)));
    };
    // Keep the search box just above its own list
    otherList.parentElement!.insertBefore(filter, otherList);

    const buttons = contentEl.createDiv({ cls: "ft-modal-buttons" });
    buttons.createEl("button", { text: "No other parent" }).onclick = () => this.choose("");
    buttons.createEl("button", { text: "Cancel" }).onclick = () => this.close();
  }

  onClose(): void {
    this.contentEl.empty();
  }

  /** One titled list of people; returns the list element. */
  private section(el: HTMLElement, title: string, people: Person[], empty: string): HTMLElement {
    const section = el.createDiv({ cls: "ft-rel" });
    section.createEl("h4", { text: title });
    const list = section.createDiv({ cls: "ft-choose-list" });
    if (!people.length) list.createDiv({ cls: "ft-hint", text: empty });
    for (const person of [...people].sort((a, b) => a.name.localeCompare(b.name))) {
      const row = list.createEl("button", { cls: "ft-choose-person", attr: { type: "button" } });
      row.createSpan({ text: person.name });
      const dates = [formatDate(person.birth), formatDate(person.death)].filter(Boolean).join("–");
      if (dates) row.createEl("small", { text: ` ${dates}` });
      row.onclick = () => this.choose(person.id);
    }
    return list;
  }

  private choose(otherParentId: string): void {
    if (this.chosen) return;
    this.chosen = true;
    this.close();
    this.onChoose(otherParentId);
  }
}
