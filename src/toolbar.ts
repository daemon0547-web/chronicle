/** Everything that can sit in a tree's toolbar, in the order it has by default. The tree picker is always there. */
export const TOOLBAR_ITEMS: readonly { id: string; label: string }[] = [
  { id: "undo", label: "Undo" },
  { id: "redo", label: "Redo" },
  { id: "fit", label: "Fit" },
  { id: "search", label: "Search people" },
  { id: "newTree", label: "New tree" },
  { id: "addPerson", label: "Add person" },
  { id: "focus", label: "Focus…" },
  { id: "showAll", label: "Show all" },
  { id: "fields", label: "Fields…" },
  { id: "groups", label: "Groups…" },
  { id: "groupFilter", label: "Group filter" },
  { id: "copyEmbed", label: "Copy embed" },
  { id: "ancestors", label: "Ancestor generations" },
  { id: "descendants", label: "Descendant generations" },
];

export const DEFAULT_TOOLBAR_ITEMS: string[] = TOOLBAR_ITEMS.map((i) => i.id);

export function toolbarItemLabel(id: string): string {
  return TOOLBAR_ITEMS.find((i) => i.id === id)?.label ?? id;
}

/** The saved list of shown items, without anything unknown or repeated; no saved list means all of them. */
export function readToolbarItems(value: unknown): string[] {
  if (!Array.isArray(value)) return [...DEFAULT_TOOLBAR_ITEMS];
  const known = new Set(DEFAULT_TOOLBAR_ITEMS);
  return value.filter((id, i): id is string => typeof id === "string" && known.has(id) && value.indexOf(id) === i);
}
