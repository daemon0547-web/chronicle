import { formatDate } from "../dates";
import { App, SuggestModal } from "obsidian";
import { Person } from "../types";

export class PickPersonModal extends SuggestModal<Person> {
  constructor(app: App, private people: Person[], private onPick: (person: Person) => void) {
    super(app);
    this.setPlaceholder("Search people\u2026");
  }

  getSuggestions(query: string): Person[] {
    const q = query.toLowerCase();
    return this.people.filter((p) => p.name.toLowerCase().includes(q));
  }

  renderSuggestion(person: Person, el: HTMLElement): void {
    el.createDiv({ text: person.name });
    const meta = [formatDate(person.birth), formatDate(person.death)].filter(Boolean).join("\u2013");
    if (meta) el.createEl("small", { text: meta });
  }

  onChooseSuggestion(person: Person): void {
    this.onPick(person);
  }
}
