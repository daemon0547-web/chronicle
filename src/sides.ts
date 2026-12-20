import { Person } from "./types";

/** Most paths followed upward from the anchor, so a tree full of cousin marriages cannot take forever. */
const MAX_VISITS = 20000;
const MAX_DEPTH = 40;

/** Everyone above this person, counted once. */
function ancestorCount(person: Person, byId: ReadonlyMap<string, Person>): number {
  const seen = new Set<string>();
  const stack = [person];
  while (stack.length) {
    for (const id of stack.pop()!.parents) {
      const parent = byId.get(id);
      if (parent && !seen.has(id)) {
        seen.add(id);
        stack.push(parent);
      }
    }
  }
  return seen.size;
}

/**
 * The person the tree grows upward from: the one named in the settings, or else the
 * one with the most known ancestors (the lowest row, then the id, break a tie).
 */
export function chooseAnchor(people: readonly Person[], generation: ReadonlyMap<string, number>, preferredName = ""): Person | undefined {
  const name = preferredName.trim().toLowerCase();
  if (name) {
    const named = people.find((p) => p.name.trim().toLowerCase() === name);
    if (named) return named;
  }
  const byId = new Map(people.map((p) => [p.id, p]));
  let best: Person | undefined;
  let bestScore = -1;
  for (const p of people) {
    const score = ancestorCount(p, byId);
    const better =
      score > bestScore ||
      (score === bestScore && best && ((generation.get(p.id) ?? 0) > (generation.get(best.id) ?? 0) || ((generation.get(p.id) ?? 0) === (generation.get(best.id) ?? 0) && p.id < best.id)));
    if (better) {
      best = p;
      bestScore = score;
    }
  }
  return best;
}

/** Fathers first, then the others, then mothers: the order couples are drawn in. */
function parentRank(p: Person): number {
  return p.gender === "M" ? 0 : p.gender === "F" ? 2 : 1;
}

/**
 * Gives every ancestor of the anchor (and of the anchor's partners) a number between 0 and 1
 * that says where they belong in their row, from left to right, so each side of the family
 * stays together: the father's line to the left of the mother's, and each line split the same
 * way again further up. `unitOf` lists a person together with the partners drawn beside them,
 * left to right, so a partner's family goes on the side the partner stands on.
 * Someone reached by several lines gets the average of their places.
 */
export function sideKeys(people: readonly Person[], anchor: Person, unitOf: (id: string) => Person[]): Map<string, number> {
  const byId = new Map(people.map((p) => [p.id, p]));
  const sums = new Map<string, { total: number; count: number }>();
  let visits = 0;

  const walk = (p: Person, lo: number, hi: number, depth: number, path: Set<string>): void => {
    const sum = sums.get(p.id) ?? { total: 0, count: 0 };
    sum.total += (lo + hi) / 2;
    sum.count++;
    sums.set(p.id, sum);
    if (depth >= MAX_DEPTH || path.has(p.id) || ++visits > MAX_VISITS) return;
    const parents = p.parents
      .map((id) => byId.get(id))
      .filter((x): x is Person => !!x)
      .sort((a, b) => parentRank(a) - parentRank(b));
    if (!parents.length) return;
    const step = (hi - lo) / parents.length;
    const above = new Set(path).add(p.id);
    parents.forEach((parent, i) => walk(parent, lo + step * i, lo + step * (i + 1), depth + 1, above));
  };

  const members = unitOf(anchor.id);
  const step = 1 / members.length;
  members.forEach((m, i) => walk(m, step * i, step * (i + 1), 0, new Set()));

  return new Map([...sums].map(([id, { total, count }]) => [id, total / count]));
}
