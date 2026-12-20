import { getCustomValue } from "./customFields";
import { formatDate } from "./dates";
import { DETAIL_FIELDS } from "./fields";
import { isLiving, maskedDates, maskedName } from "./privacy";
import { Person } from "./types";

/**
 * What a card can show under the name, chosen in the settings. The name is
 * always shown; the photo and the dates are on by default, details are off.
 */
export interface CardFieldOption {
  id: string;
  label: string;
}

export const CARD_FIELD_OPTIONS: CardFieldOption[] = [
  { id: "photo", label: "Photo" },
  { id: "dates", label: "Dates" },
  { id: "parents", label: "Parents" },
  ...DETAIL_FIELDS.map((f) => ({ id: f.prop, label: f.label })),
];

export const DEFAULT_CARD_FIELDS: string[] = ["photo", "dates"];

/** Room each text line takes on a card, in pixels. Keep in sync with .ft-card-line in styles.css. */
export const CARD_LINE_H = 16;

export interface CardLine {
  /** Which option the line shows. */
  id: string;
  label: string;
  text: string;
}

/** Custom fields are shown on cards by name: "custom:Eye color". */
export const CUSTOM_PREFIX = "custom:";
export const customFieldId = (name: string): string => CUSTOM_PREFIX + name.trim();
const customName = (id: string): string | undefined => (id.startsWith(CUSTOM_PREFIX) ? id.slice(CUSTOM_PREFIX.length) : undefined);
const sameId = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();

/** How an option is called in the settings and in a line's tooltip. */
export function cardFieldLabel(id: string): string {
  return customName(id) ?? CARD_FIELD_OPTIONS.find((o) => o.id === id)?.label ?? id;
}

/**
 * What one person's card shows: the photo, and a line per chosen detail in the
 * order chosen. Empty values and unknown options are left out. With maskLiving, a
 * living person shows no photo and no details, only the masked dates, and living
 * parents are named as masked. `people` is who is shown, so the parents line names
 * only the parents that can be seen.
 */
export function cardContent(
  p: Person,
  fields: readonly string[] = DEFAULT_CARD_FIELDS,
  maskLiving = false,
  people?: ReadonlyMap<string, Person>
): { photo: boolean; lines: CardLine[] } {
  if (maskLiving && isLiving(p)) {
    const text = maskedDates(p);
    return { photo: false, lines: fields.includes("dates") && text ? [{ id: "dates", label: cardFieldLabel("dates"), text }] : [] };
  }
  const lines: CardLine[] = [];
  for (const id of fields) {
    if (id === "photo" || lines.some((l) => sameId(l.id, id))) continue;
    const custom = customName(id);
    let text: string | undefined;
    if (custom !== undefined) text = getCustomValue(p, custom);
    else if (id === "dates") text = formatDates(p);
    else if (id === "parents") text = parentNames(p, people, maskLiving);
    else if (CARD_FIELD_OPTIONS.some((o) => o.id === id)) text = (p[id as keyof Person] as string | undefined)?.trim();
    if (text) lines.push({ id, label: cardFieldLabel(id), text });
  }
  return { photo: fields.includes("photo") && !!p.image, lines };
}

/** Moves a shown line one place up (-1) or down (1) among the lines; the photo has no place among them. */
export function moveCardField(fields: readonly string[], id: string, delta: -1 | 1): string[] {
  const list = [...fields];
  const lineIdx = list.map((f, i) => (f === "photo" ? -1 : i)).filter((i) => i >= 0);
  const at = lineIdx.findIndex((i) => list[i] === id);
  const to = at + delta;
  if (at < 0 || to < 0 || to >= lineIdx.length) return list;
  [list[lineIdx[at]], list[lineIdx[to]]] = [list[lineIdx[to]], list[lineIdx[at]]];
  return list;
}

/** Follows a custom field's new name, in its place; undefined (a deleted field) takes it off the cards. */
export function renameCardField(fields: readonly string[], from: string, to: string | undefined): string[] {
  const old = customFieldId(from);
  return fields.flatMap((id) => (sameId(id, old) ? (to === undefined ? [] : [customFieldId(to)]) : [id]));
}

/** "Jorge Torres & Carmen Ruiz": the parents of a person that are in `people`. */
function parentNames(p: Person, people: ReadonlyMap<string, Person> | undefined, maskLiving: boolean): string {
  const parents = p.parents.map((id) => people?.get(id)).filter((x): x is Person => !!x);
  return parents.map((x) => (maskLiving && isLiving(x) ? maskedName(x) : x.name)).join(" & ");
}

/** "1900–1980", "b. 1900" or "d. 1980". */
export function formatDates(person: Person): string {
  const b = formatDate(person.birth);
  const d = formatDate(person.death);
  if (b && d) return `${b}–${d}`;
  if (b) return `b. ${b}`;
  if (d) return `d. ${d}`;
  return "";
}
