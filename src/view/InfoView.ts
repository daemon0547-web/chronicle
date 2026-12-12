import { ItemView, WorkspaceLeaf } from "obsidian";
import type FamilyTreePlugin from "../main";
import { describeRelationship } from "../relationship";
import { treeStats } from "../stats";
import { Person } from "../types";

export const INFO_VIEW_TYPE = "family-tree-info-view";

/** A panel in the right sidebar about the tree that is open: its numbers, and the answers to questions asked about its people. */
export class InfoView extends ItemView {
  constructor(leaf: WorkspaceLeaf, private plugin: FamilyTreePlugin) {
    super(leaf);
  }

  getViewType(): string {
    return INFO_VIEW_TYPE;
  }

  getDisplayText(): string {
    return "Tree info";
  }

  getIcon(): string {
    return "info";
  }

  async onOpen(): Promise<void> {
    this.contentEl.addClass("ft-info");
    this.render();
  }

  async onClose(): Promise<void> {
    this.contentEl.empty();
  }

  /** Draws the panel again from what the plugin knows now. */
  render(): void {
    const el = this.contentEl;
    el.empty();
    const subject = this.plugin.infoSubject;
    if (!subject) {
      el.createDiv({ cls: "ft-hint", text: "Open a family tree to see information about it here." });
      return;
    }
    el.createEl("h4", { cls: "ft-info-title", text: subject.path.split("/").pop()!.replace(/\.md$/, "") });
    this.renderOverview(el, subject.tree.people);
    this.renderRelationships(el, subject.path, subject.tree.people);
  }

  private section(el: HTMLElement, title: string): HTMLElement {
    const box = el.createDiv({ cls: "ft-info-section" });
    box.createDiv({ cls: "ft-info-heading", text: title });
    return box;
  }

  private row(el: HTMLElement, label: string, value: string): void {
    const row = el.createDiv({ cls: "ft-info-row" });
    row.createSpan({ cls: "ft-info-label", text: label });
    row.createSpan({ cls: "ft-info-value", text: value });
  }

  private renderOverview(el: HTMLElement, people: Person[]): void {
    const stats = treeStats(people);
    const box = this.section(el, "Overview");
    if (!stats.people) {
      box.createDiv({ cls: "ft-hint", text: "This tree has no people yet." });
      return;
    }
    this.row(box, "People", String(stats.people));
    this.row(box, "Living / deceased", `${stats.living} / ${stats.deceased}`);
    this.row(box, "Generations", String(stats.generations));
    this.row(box, "Couples", String(stats.couples));
    if (stats.earliestBirth !== undefined && stats.latestBirth !== undefined) {
      this.row(box, "Born between", stats.earliestBirth === stats.latestBirth ? String(stats.earliestBirth) : `${stats.earliestBirth} and ${stats.latestBirth}`);
    }
    if (stats.averageLifespan !== undefined) this.row(box, "Average lifespan", `${stats.averageLifespan} years`);
    if (stats.topSurnames.length) this.row(box, "Common surnames", stats.topSurnames.map((s) => `${s.name} (${s.count})`).join(", "));
    this.row(box, "With a photo", String(stats.withPhoto));
    this.row(box, "With a linked note", String(stats.withNote));
  }

  private renderRelationships(el: HTMLElement, path: string, people: Person[]): void {
    const box = this.section(el, "Relationships");
    const byId = new Map(people.map((p) => [p.id, p]));
    const sentences = this.plugin
      .relationshipsOf(path)
      .flatMap((r) => {
        const from = byId.get(r.fromId);
        const to = byId.get(r.toId);
        return from && to ? [describeRelationship(people, from, to, this.plugin.settings.maskLiving)] : [];
      });
    if (!sentences.length) {
      box.createDiv({ cls: "ft-hint", text: "Right-click a person's card and choose Relationship to see how two people are related." });
      return;
    }
    for (const text of sentences) box.createDiv({ cls: "ft-info-result", text });
    const clear = box.createEl("button", { cls: "ft-info-clear", text: "Clear" });
    clear.onclick = () => this.plugin.clearRelationships(path);
  }
}
