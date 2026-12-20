/**
 * Moves people along their row to the spot where the fewest lines between parents and
 * children cross. Used after the layout has settled on a first order, which can be stuck
 * with lines crossing that no small step would fix.
 */

export interface Unit {
  gen: number;
  x: number;
}

export interface CrossingRules<U> {
  /** A fixed place among the others of the row (a family side), or undefined when free to move. */
  sideOf(u: U): number | undefined;
  /** When they were born, as a number, or undefined when not known. */
  bornOf(u: U): number | undefined;
  /** Brothers and sisters, whole or half: everyone sharing a parent with this one. */
  siblingsOf(u: U): readonly U[];
}

/** True when `a` is lower than `b` at the first place they differ. */
function firstLower(a: readonly number[], b: readonly number[]): boolean {
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return a[i] < b[i];
  return false;
}

/** Rows are done from the top, and a limit keeps a huge tree from taking long. */
const MAX_PASSES = 8;

/**
 * `rows` are changed in place. `links` are (parent, child) pairs; a unit is judged by the lines up
 * to its parents, which are settled already because rows go from the top, or by the lines down to
 * its children when it has no parents. Fewest crossings wins, then the spot closest to its brothers
 * and sisters, then the fewest of them out of birth order (the order numbers on the cards show
 * where it differs), then the spot that changes the order the row had before the least. Units with a place in the family stay in order among
 * themselves. `settle` is called with each changed row and the places it had, to pack it again.
 */
export function reduceCrossings<U extends Unit>(
  rows: ReadonlyMap<number, U[]>,
  rowIds: readonly number[],
  links: readonly (readonly [U, U])[],
  rules: CrossingRules<U>,
  settle: (row: U[], spots: number[]) => void
): void {
  const add = <K>(map: Map<K, (readonly [U, U])[]>, key: K, link: readonly [U, U]) => {
    const list = map.get(key);
    if (list) list.push(link);
    else map.set(key, [link]);
  };
  const sameSpan = new Map<string, (readonly [U, U])[]>();
  const toParents = new Map<U, (readonly [U, U])[]>();
  const toChildren = new Map<U, (readonly [U, U])[]>();
  const spanOf = (link: readonly [U, U]) => `${link[0].gen}>${link[1].gen}`;
  for (const link of links) {
    add(sameSpan, spanOf(link), link);
    add(toChildren, link[0], link);
    add(toParents, link[1], link);
  }
  /** The lines that decide where a unit belongs. */
  const decisive = (u: U) => toParents.get(u) ?? toChildren.get(u) ?? [];

  const place = new Map<U, number>();
  for (const id of rowIds) rows.get(id)!.forEach((u, i) => place.set(u, i));

  // the dates and brothers and sisters are looked up once, not for every spot tried
  const born = new Map<U, number | undefined>();
  const siblings = new Map<U, readonly U[]>();
  const siblingsOf = (u: U) => {
    let list = siblings.get(u);
    if (!list) siblings.set(u, (list = rules.siblingsOf(u)));
    return list;
  };
  const bornOf = (u: U) => {
    if (!born.has(u)) born.set(u, rules.bornOf(u));
    return born.get(u);
  };

  /** Crossings among a unit's lines, with the unit standing at `at` and the others where `place` has them. */
  const crossings = (u: U, at: number, mine: readonly (readonly [U, U])[]) => {
    const spot = (v: U) => (v === u ? at : place.get(v)!);
    let count = 0;
    for (const link of mine) {
      const [parent, child] = [spot(link[0]), spot(link[1])];
      for (const other of sameSpan.get(spanOf(link))!) {
        if (other !== link && (parent - spot(other[0])) * (child - spot(other[1])) < 0) count++;
      }
    }
    return count;
  };
  /** Brothers and sisters that would then stand on the wrong side of this unit by birth. */
  const outOfOrder = (u: U, at: number) => {
    const mine = bornOf(u);
    if (mine === undefined) return 0;
    let count = 0;
    for (const other of siblingsOf(u)) {
      const theirs = bornOf(other);
      if (theirs !== undefined && theirs !== mine && mine < theirs !== at < place.get(other)!) count++;
    }
    return count;
  };
  /** How far a unit standing at `at` is from its brothers and sisters, added up. */
  const apart = (u: U, at: number) => {
    let total = 0;
    for (const other of siblingsOf(u)) total += Math.abs(at - place.get(other)!);
    return total;
  };

  for (let pass = 0; pass < MAX_PASSES; pass++) {
    let moved = false;
    for (const id of rowIds) {
      const row = rows.get(id)!;
      const spots = row.map((u) => u.x);
      const before = new Map(row.map((u, i) => [u, i]));
      let rowMoved = false;
      for (const u of [...row]) {
        const mine = decisive(u);
        if (!mine.length) continue;
        const from = row.indexOf(u);
        row.splice(from, 1);
        row.forEach((v, i) => place.set(v, i));
        // `at` falls between two places: k people stand to its left, so it is k - 0.5
        // a unit with no crossings and no brother or sister out of order cannot do better
        let best = from;
        if (crossings(u, from - 0.5, mine) || outOfOrder(u, from - 0.5)) {
          let lo = 0;
          let hi = row.length;
          const side = rules.sideOf(u);
          if (side !== undefined) {
            row.forEach((v, i) => {
              const other = rules.sideOf(v);
              if (other === undefined) return;
              if (other <= side) lo = Math.max(lo, i + 1);
              else hi = Math.min(hi, i);
            });
          }
          // people the row had after this one that are now to its left, and the other way round
          const was = before.get(u)!;
          let reordered = 0;
          row.forEach((v, i) => {
            if (i < lo && before.get(v)! > was) reordered++;
            else if (i >= lo && before.get(v)! < was) reordered++;
          });
          let bestScore: number[] | undefined;
          for (let k = lo; k <= hi; k++) {
            if (k > lo) reordered += before.get(row[k - 1])! > was ? 1 : -1;
            const score = [crossings(u, k - 0.5, mine), apart(u, k - 0.5), outOfOrder(u, k - 0.5), reordered];
            if (!bestScore || firstLower(score, bestScore)) {
              best = k;
              bestScore = score;
            }
          }
        }
        row.splice(best, 0, u);
        row.forEach((v, i) => place.set(v, i));
        if (best !== from) moved = rowMoved = true;
      }
      if (rowMoved) settle(row, spots);
    }
    if (!moved) break;
  }
}
