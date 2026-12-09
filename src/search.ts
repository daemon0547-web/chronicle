import { Person } from "./types";

/** Lower case without accents, so "jose" finds "José". */
function fold(text: string): string {
  return text.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();
}

/**
 * People whose name contains the search, best matches first: the whole name,
 * then names that start with it, then a word that starts with it, then anywhere.
 */
export function searchPeople(people: Person[], query: string, limit = 20): Person[] {
  const q = fold(query.trim());
  if (!q) return [];
  const ranked: { person: Person; rank: number }[] = [];
  for (const person of people) {
    const name = fold(person.name);
    const at = name.indexOf(q);
    if (at < 0) continue;
    const rank = name === q ? 0 : at === 0 ? 1 : name.split(/[\s\-']+/).some((word) => word.startsWith(q)) ? 2 : 3;
    ranked.push({ person, rank });
  }
  // sort is stable, so equal matches keep the tree's order
  return ranked.sort((a, b) => a.rank - b.rank).slice(0, limit).map((r) => r.person);
}
