import { parseDate } from "./dates";
import { isLiving } from "./privacy";
import { noteLink } from "./service";
import { Person } from "./types";

export interface TreeStats {
  people: number;
  living: number;
  deceased: number;
  couples: number;
  /** Length of the longest line of parents and children. */
  generations: number;
  earliestBirth?: number;
  latestBirth?: number;
  /** In years, for the people who have a birth and a death year. */
  averageLifespan?: number;
  /** Surnames that two or more people share, most common first (at most three). */
  topSurnames: { name: string; count: number }[];
  withPhoto: number;
  withNote: number;
}

const surnameOf = (p: Person): string | undefined => {
  const words = p.name.trim().split(/\s+/).filter(Boolean);
  return words.length > 1 ? words[words.length - 1] : undefined;
};

/** General numbers about a tree. People shown from another tree (guests) are not counted. */
export function treeStats(all: Person[]): TreeStats {
  const people = all.filter((p) => !p.guest);
  const byId = new Map(people.map((p) => [p.id, p]));

  // generations: the longest line of parents, counted with the person at its end
  const depth = new Map<string, number>();
  const depthOf = (id: string, seen: Set<string>): number => {
    const known = depth.get(id);
    if (known !== undefined) return known;
    if (seen.has(id)) return 1; // a loop in a hand-edited tree must not hang the panel
    seen.add(id);
    const parents = (byId.get(id)?.parents ?? []).filter((parent) => byId.has(parent));
    const value = 1 + Math.max(0, ...parents.map((parent) => depthOf(parent, seen)));
    seen.delete(id);
    depth.set(id, value);
    return value;
  };
  const generations = people.length ? Math.max(...people.map((p) => depthOf(p.id, new Set()))) : 0;

  const couples = new Set<string>();
  for (const p of people) {
    for (const s of p.spouses) if (byId.has(s.id) && s.id !== p.id) couples.add([p.id, s.id].sort().join("|"));
  }

  const births = people.map((p) => parseDate(p.birth)?.year).filter((y): y is number => y !== undefined);
  const lifespans = people.flatMap((p) => {
    const born = parseDate(p.birth)?.year;
    const died = parseDate(p.death)?.year;
    return born !== undefined && died !== undefined && died >= born ? [died - born] : [];
  });

  const surnames = new Map<string, { name: string; count: number }>();
  for (const p of people) {
    const name = surnameOf(p);
    if (!name) continue;
    const entry = surnames.get(name.toLowerCase());
    if (entry) entry.count++;
    else surnames.set(name.toLowerCase(), { name, count: 1 });
  }

  return {
    people: people.length,
    living: people.filter(isLiving).length,
    deceased: people.filter((p) => !isLiving(p)).length,
    couples: couples.size,
    generations,
    earliestBirth: births.length ? Math.min(...births) : undefined,
    latestBirth: births.length ? Math.max(...births) : undefined,
    averageLifespan: lifespans.length ? Math.round(lifespans.reduce((sum, n) => sum + n, 0) / lifespans.length) : undefined,
    topSurnames: [...surnames.values()]
      .filter((s) => s.count >= 2)
      .sort((a, b) => b.count - a.count || a.name.localeCompare(b.name))
      .slice(0, 3),
    withPhoto: people.filter((p) => !!p.image).length,
    withNote: people.filter((p) => !!noteLink(p.note) || !!p.file).length,
  };
}
