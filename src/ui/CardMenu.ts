import { setIcon } from "obsidian";

/** One round button in the ring. Without `run` it is a placeholder. */
export interface CardMenuItem {
  icon: string;
  label: string;
  run?: () => void;
}

/** Placeholder options, after the ones that already work; each will get its action later. */
export const PLACEHOLDER_ITEMS: CardMenuItem[] = [
  { icon: "pencil", label: "Edit" },
  { icon: "git-branch", label: "Focus branch" },
  { icon: "link", label: "Link note" },
  { icon: "image", label: "Photo" },
];

const MIN_RADIUS = 64;
const MAX_RADIUS = 170;
/** Room between the card's edge and the ring of buttons. */
const GAP = 28;

/**
 * Opens a ring of round buttons around a card, which spring out from its centre.
 * A see-through layer over the tree closes it on any click, right-click or wheel
 * outside the buttons, so the tree can't be moved while the ring points at a card.
 */
export function openCardMenu(container: HTMLElement, card: Element, items: CardMenuItem[]): void {
  closeCardMenu(container);
  const box = container.getBoundingClientRect();
  const rect = card.getBoundingClientRect();
  const width = rect.width ?? 0;
  const height = rect.height ?? 0;
  const cx = rect.left - box.left + width / 2;
  const cy = rect.top - box.top + height / 2;
  const radius = Math.min(MAX_RADIUS, Math.max(MIN_RADIUS, Math.max(width, height) / 2 + GAP));

  const overlay = container.createDiv({ cls: "ft-card-menu-overlay" });
  const menu = overlay.createDiv({ cls: "ft-card-menu", attr: { role: "menu", tabindex: "-1" } });
  menu.style.setProperty("left", `${cx}px`);
  menu.style.setProperty("top", `${cy}px`);
  const close = (): void => overlay.remove();

  items.forEach(({ icon, label, run }, i) => {
    // first button straight above the card, then clockwise
    const angle = -Math.PI / 2 + (i * 2 * Math.PI) / items.length;
    const button = menu.createEl("button", {
      cls: run ? "ft-card-menu-item" : "ft-card-menu-item is-placeholder",
      attr: { type: "button", role: "menuitem", "aria-label": run ? label : `${label} (coming soon)` },
    });
    setIcon(button, icon);
    button.style.setProperty("--x", `${Math.cos(angle) * radius}px`);
    button.style.setProperty("--y", `${Math.sin(angle) * radius}px`);
    button.style.setProperty("--i", String(i));
    button.onclick = (event) => {
      event.stopPropagation();
      close();
      run?.();
    };
  });

  const outside = (event: Event): void => {
    if (event.target !== overlay && event.target !== menu) return;
    event.preventDefault();
    close();
  };
  overlay.onmousedown = outside;
  overlay.oncontextmenu = outside;
  overlay.onwheel = outside;
  menu.onkeydown = (event) => {
    if (event.key === "Escape") close();
  };
  menu.focus();
}

export function closeCardMenu(container: HTMLElement): void {
  for (const el of Array.from(container.children)) {
    if ((el.getAttribute("class") ?? "").split(" ").includes("ft-card-menu-overlay")) el.remove();
  }
}
