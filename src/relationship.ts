import { isLiving, maskedName } from "./privacy";
import { Person } from "./types";

type Gender = Person["gender"];

/** How many generations up from a person each of their ancestors is (the shortest way). */
function ancestorSteps(byId: Map<string, Person>, id: string): Map<string, number> {
  const steps = new Map<string, number>([[id, 0]]);
  let frontier = [id];
  while (frontier.length) {
    const next: string[] = [];
    for (const current of frontier) {
      for (const parent of byId.get(current)?.parents ?? []) {
        if (!byId.has(parent) || steps.has(parent)) continue;
        steps.set(parent, steps.get(current)! + 1);
        next.push(parent);
      }
    }
    frontier = next;
  }
  return steps;
}

/** Blood link seen from a closest shared ancestor: `up` generations down to A, `down` generations down to B. */
interface Blood {
  up: number;
  down: number;
  half: boolean;
}

function blood(byId: Map<string, Person>, aId: string, bId: string): Blood | undefined {
  const fromA = ancestorSteps(byId, aId);
  const fromB = ancestorSteps(byId, bId);
  let best: Blood | undefined;
  for (const [id, up] of fromA) {
    const down = fromB.get(id);
    if (down === undefined) continue;
    if (!best || up + down < best.up + best.down) best = { up, down, half: false };
  }
  if (best && best.up === 1 && best.down === 1) {
    const a = byId.get(aId)!.parents.filter((id) => byId.has(id));
    const b = byId.get(bId)!.parents.filter((id) => byId.has(id));
    // only called half when both have two known parents and share exactly one
    best.half = a.length >= 2 && b.length >= 2 && a.filter((id) => b.includes(id)).length === 1;
  }
  return best;
}

const pick = (g: Gender, male: string, female: string, neutral: string): string => (g === "M" ? male : g === "F" ? female : neutral);
const great = (n: number): string => (n <= 0 ? "" : n <= 2 ? "great-".repeat(n) : `${n}×great-`);

function ordinal(n: number): string {
  const rest = n % 100;
  if (rest >= 11 && rest <= 13) return `${n}th`;
  return `${n}${({ 1: "st", 2: "nd", 3: "rd" } as Record<number, string>)[n % 10] ?? "th"}`;
}

/** What B is to A, for a blood link. */
function bloodTerm({ up, down, half }: Blood, g: Gender): string {
  if (up === 0 && down === 0) return "the same person";
  if (up === 0) return `${great(down - 2)}${down === 1 ? pick(g, "son", "daughter", "child") : pick(g, "grandson", "granddaughter", "grandchild")}`;
  if (down === 0) return `${great(up - 2)}${up === 1 ? pick(g, "father", "mother", "parent") : pick(g, "grandfather", "grandmother", "grandparent")}`;
  if (up === 1 && down === 1) return `${half ? "half-" : ""}${pick(g, "brother", "sister", "sibling")}`;
  if (up === 1) return `${down === 2 ? "" : `${great(down - 3)}grand`}${pick(g, "nephew", "niece", "nibling")}`;
  if (down === 1) return `${great(up - 2)}${pick(g, "uncle", "aunt", "aunt/uncle")}`;
  const removed = Math.abs(up - down);
  const times = removed === 0 ? "" : removed === 1 ? " once removed" : removed === 2 ? " twice removed" : ` ${removed} times removed`;
  return `${ordinal(Math.min(up, down) - 1)} cousin${times}`;
}

/** Everyone married to, or partnered with, a person, whichever of the two lists the other. */
function spouseIds(people: Person[], id: string): string[] {
  const own = people.find((p) => p.id === id)?.spouses.map((s) => s.id) ?? [];
  const mirrored = people.filter((p) => p.spouses.some((s) => s.id === id)).map((p) => p.id);
  return [...new Set([...own, ...mirrored])].filter((other) => other !== id);
}

function spouseTerm(a: Person, b: Person): string {
  const status = a.spouses.find((s) => s.id === b.id)?.status ?? b.spouses.find((s) => s.id === a.id)?.status;
  if (status === "partner") return "partner";
  if (status === "engaged") return pick(b.gender, "fiancé", "fiancée", "fiancé(e)");
  const word = pick(b.gender, "husband", "wife", "spouse");
  return status === "divorced" ? `ex-${word}` : word;
}

/** What B is to A (for example "great-uncle"), or undefined when no blood or close in-law link is found. */
export function relationTerm(people: Person[], aId: string, bId: string): string | undefined {
  const byId = new Map(people.map((p) => [p.id, p]));
  const a = byId.get(aId);
  const b = byId.get(bId);
  if (!a || !b) return undefined;
  if (a.id === b.id) return "the same person";
  if (spouseIds(people, a.id).includes(b.id)) return spouseTerm(a, b);

  const direct = blood(byId, a.id, b.id);
  if (direct) return bloodTerm(direct, b.gender);

  // B is a blood relative of A's spouse: parent-in-law, sibling-in-law or stepchild
  for (const spouse of spouseIds(people, a.id)) {
    const link = blood(byId, spouse, b.id);
    if (!link) continue;
    if (link.up === 1 && link.down === 0) return pick(b.gender, "father-in-law", "mother-in-law", "parent-in-law");
    if (link.up === 1 && link.down === 1) return pick(b.gender, "brother-in-law", "sister-in-law", "sibling-in-law");
    if (link.up === 0 && link.down === 1) return pick(b.gender, "stepson", "stepdaughter", "stepchild");
  }
  // B is married to a blood relative of A: sibling-in-law, child-in-law or stepparent
  for (const spouse of spouseIds(people, b.id)) {
    const link = blood(byId, a.id, spouse);
    if (!link) continue;
    if (link.up === 1 && link.down === 1) return pick(b.gender, "brother-in-law", "sister-in-law", "sibling-in-law");
    if (link.up === 0 && link.down === 1) return pick(b.gender, "son-in-law", "daughter-in-law", "child-in-law");
    if (link.up === 1 && link.down === 0) return pick(b.gender, "stepfather", "stepmother", "stepparent");
  }
  return undefined;
}

/** A sentence saying how B is related to A. With maskLiving, living people appear as "Living <surname>". */
export function describeRelationship(people: Person[], a: Person, b: Person, maskLiving = false): string {
  const name = (p: Person): string => (maskLiving && isLiving(p) ? maskedName(p) : p.name);
  if (a.id === b.id) return "That is the same person.";
  const term = relationTerm(people, a.id, b.id);
  if (!term) return `No blood relation or close in-law link found between ${name(a)} and ${name(b)} in this tree.`;
  return `${name(b)} is ${name(a)}'s ${term}.`;
}
