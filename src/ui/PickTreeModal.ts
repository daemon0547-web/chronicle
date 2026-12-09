import { App, SuggestModal, TFile } from "obsidian";

/** Picks one family tree note by name. */
export class PickTreeModal extends SuggestModal<TFile> {
  constructor(app: App, private trees: TFile[], private onPick: (tree: TFile) => void) {
    super(app);
    this.setPlaceholder("Pick a tree…");
  }

  getSuggestions(query: string): TFile[] {
    const q = query.toLowerCase();
    return this.trees.filter((t) => t.basename.toLowerCase().includes(q));
  }

  renderSuggestion(tree: TFile, el: HTMLElement): void {
    el.createDiv({ text: tree.basename });
    el.createEl("small", { text: tree.path });
  }

  onChooseSuggestion(tree: TFile): void {
    this.onPick(tree);
  }
}
