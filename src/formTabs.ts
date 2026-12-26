import { TABS, TabId } from "./fields";
import { moveToolbarItem } from "./toolbar";

export const DEFAULT_TAB_ORDER: TabId[] = TABS.map(([id]) => id);

/** A saved tab order made safe: every tab exactly once, the saved ones first, the rest in their usual order. */
export function readTabOrder(value: unknown): TabId[] {
  const saved = Array.isArray(value) ? value : [];
  const first = saved.filter((id, i): id is TabId => DEFAULT_TAB_ORDER.includes(id) && saved.indexOf(id) === i);
  return [...first, ...DEFAULT_TAB_ORDER.filter((id) => !first.includes(id))];
}

/** The tabs with their labels, in the given order. */
export function tabsInOrder(order: readonly TabId[]): (readonly [TabId, string])[] {
  return readTabOrder(order).map((id) => TABS.find(([tab]) => tab === id)!);
}

/** Moves a tab one place; a copy, unchanged at the ends. */
export function moveTab(order: readonly TabId[], id: TabId, delta: -1 | 1): TabId[] {
  return moveToolbarItem(order, id, delta) as TabId[];
}
