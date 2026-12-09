import { parseDate } from "./dates";

/** Chronological ordering of relatives. Dates are free text, so they are read leniently. */

/**
 * A sortable number (yyyymmdd) for texts such as "1990", "1990-05-12", "03/12/26" (read in the
 * order chosen in the settings), "12 May 1990" or "c. 1850". Undefined without a year.
 */
export function dateKey(text: string | undefined): number | undefined {
  const date = parseDate(text);
  return date && date.year * 10000 + (date.month ?? 0) * 100 + (date.day ?? 0);
}

/** Oldest first; entries without a readable date keep their order at the end. */
export function sortByDate<T>(items: readonly T[], dateOf: (item: T) => string | undefined): T[] {
  const keyOf = (item: T) => dateKey(dateOf(item)) ?? Number.MAX_SAFE_INTEGER;
  return [...items].sort((a, b) => keyOf(a) - keyOf(b));
}

/**
 * Compares dates with horizontal positions. When the dated entries do not read oldest
 * to newest from left to right, returns each one's order number; otherwise undefined.
 */
export function numbersWhenOutOfOrder(entries: { id: string; date: string | undefined; x: number }[]): Map<string, number> | undefined {
  const dated = entries
    .flatMap((entry) => {
      const key = dateKey(entry.date);
      return key === undefined ? [] : [{ ...entry, key }];
    })
    .sort((a, b) => a.key - b.key || a.x - b.x);
  const outOfOrder = dated.some((entry, i) => i > 0 && entry.key > dated[i - 1].key && entry.x <= dated[i - 1].x);
  if (!outOfOrder) return undefined;
  // Equal dates share a number.
  return new Map(dated.map((entry) => [entry.id, 1 + dated.filter((other) => other.key < entry.key).length]));
}
