import { parseDate } from "./dates";
import { Person } from "./types";

/** Anyone without a death date is treated as living. */
export function isLiving(p: Person): boolean {
  return !p.death?.trim();
}

/** "Living Smith": the last word of the name is taken as the surname; a single name gives just "Living". */
export function maskedName(p: Person): string {
  const words = p.name.trim().split(/\s+/).filter(Boolean);
  return words.length > 1 ? `Living ${words[words.length - 1]}` : "Living";
}

/** "1980–": the birth year and an open end. Empty when the birth has no readable year. */
export function maskedDates(p: Person): string {
  const year = parseDate(p.birth)?.year;
  return year ? `${year}–` : "";
}
