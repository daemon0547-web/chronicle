/** A copy of the list with `item` taken out and put back so it ends at position `to` (0 is first; past the ends is clamped). */
export function moveToIndex<T>(list: readonly T[], item: T, to: number): T[] {
  const from = list.indexOf(item);
  if (from < 0) return [...list];
  const rest = list.filter((_, i) => i !== from);
  rest.splice(Math.max(0, Math.min(to, rest.length)), 0, item);
  return rest;
}
