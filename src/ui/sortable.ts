import { setIcon } from "obsidian";

export interface SortableRow {
  id: string;
  el: HTMLElement;
}

/** The row to give keyboard focus to once the list is drawn again after a keyboard move. */
let refocus: string | null = null;

/**
 * Makes a list of rows reorderable: each gets a grip at its left edge to drag with the mouse or a finger.
 * With the grip focused, the arrow keys move the row one place and Home / End send it to the top / bottom.
 * `onMove` gets the row and the position (0 is first) it should end up in; the caller saves and draws the list again.
 */
export function makeSortable(rows: SortableRow[], onMove: (id: string, to: number) => void): void {
  rows.forEach((row, index) => {
    const handle = row.el.createSpan({
      cls: "ft-drag-handle",
      attr: { tabindex: "0", role: "button", "aria-label": "Drag to reorder, or use the arrow keys" },
    });
    row.el.prepend(handle);
    setIcon(handle, "grip-vertical");

    const others = rows.filter((r) => r !== row);
    let target = index;
    let dragging = false;

    const mark = (): void => {
      others.forEach((other, i) => {
        other.el.toggleClass("ft-drop-before", dragging && i === target);
        other.el.toggleClass("ft-drop-after", dragging && target === others.length && i === others.length - 1);
      });
    };
    // the row ends up after every other row whose middle the pointer has passed
    const aim = (y: number): void => {
      target = others.filter((other) => {
        const box = other.el.getBoundingClientRect();
        return y > box.top + box.height / 2;
      }).length;
      mark();
    };
    const finish = (commit: boolean): void => {
      if (!dragging) return;
      dragging = false;
      row.el.removeClass("is-dragging");
      mark();
      if (commit && target !== index) onMove(row.id, target);
    };

    handle.addEventListener("pointerdown", (event) => {
      if (event.button !== 0) return;
      event.preventDefault();
      handle.setPointerCapture(event.pointerId);
      dragging = true;
      target = index;
      row.el.addClass("is-dragging");
      aim(event.clientY);
    });
    handle.addEventListener("pointermove", (event) => {
      if (dragging) aim(event.clientY);
    });
    handle.addEventListener("pointerup", () => finish(true));
    handle.addEventListener("pointercancel", () => finish(false));

    handle.addEventListener("keydown", (event) => {
      const to = event.key === "ArrowUp" ? index - 1 : event.key === "ArrowDown" ? index + 1 : event.key === "Home" ? 0 : event.key === "End" ? rows.length - 1 : -1;
      if (to < 0 || to >= rows.length) return;
      event.preventDefault();
      if (to === index) return;
      refocus = row.id;
      onMove(row.id, to);
    });
  });

  const again = rows.find((row) => row.id === refocus);
  if (again) {
    refocus = null;
    again.el.querySelector<HTMLElement>(".ft-drag-handle")?.focus();
  }
}
