import { App, Modal } from "obsidian";

export class TextPromptModal extends Modal {
  private input!: HTMLInputElement;

  constructor(app: App, private title: string, private onSubmit: (value: string) => void | Promise<void>, private initial = "") {
    super(app);
  }

  onOpen(): void {
    this.titleEl.setText(this.title);
    this.input = this.contentEl.createEl("input", { type: "text" });
    this.input.style.width = "100%";
    this.input.value = this.initial;

    const buttons = this.contentEl.createDiv({ cls: "ft-modal-buttons" });
    buttons.createEl("button", { text: "Create", cls: "mod-cta" }).onclick = () => void this.submit();
    buttons.createEl("button", { text: "Cancel" }).onclick = () => this.close();

    this.input.addEventListener("keydown", (event) => {
      if (event.key === "Enter") {
        event.preventDefault();
        void this.submit();
      }
    });
    window.setTimeout(() => this.input.focus(), 0);
  }

  private async submit(): Promise<void> {
    const value = this.input.value.trim();
    if (!value) return;
    this.close();
    await this.onSubmit(value);
  }

  onClose(): void {
    this.contentEl.empty();
  }
}
