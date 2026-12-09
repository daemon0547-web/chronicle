import { CustomField, getCustomValue, setCustomValue } from "../customFields";
import { copyEvents, DETAIL_FIELDS, DetailProp, EVENT_PARTS, LifeEvent, pickDetails } from "../fields";
import { DEFAULT_POSITION, safeZoom } from "../image";
import { isWebLink, resolveImage } from "../service";
import { ColorSlot, Person } from "../types";

/** What the person form holds while it is being edited. */
export type FormState = Record<DetailProp, string> & {
  name: string;
  gender: string;
  birth: string;
  death: string;
  note: string;
  color: string;
  colorSlot?: ColorSlot;
  image: string;
  imageLink: string; // text of the "Image link" box, possibly not a valid address yet
  imagePosition: string;
  imageZoom: number;
  showWholeImage: boolean;
  groups: string[];
  events: LifeEvent[];
  /** Custom field values by field name; empty means none. */
  custom: Record<string, string>;
};

const detailValues = (source: Partial<Record<DetailProp, string>>) =>
  Object.fromEntries(DETAIL_FIELDS.map(({ prop }) => [prop, source[prop] ?? ""])) as Record<DetailProp, string>;

const customValues = (fields: readonly CustomField[], value: (name: string) => string) =>
  Object.fromEntries(fields.map((f) => [f.name, value(f.name)]));

export function emptyForm(fields: readonly CustomField[] = []): FormState {
  return { ...detailValues({}), name: "", gender: "", birth: "", death: "", note: "", color: "", colorSlot: undefined, image: "", imageLink: "", imagePosition: DEFAULT_POSITION, imageZoom: 1, showWholeImage: false, groups: [], events: [], custom: customValues(fields, () => "") };
}

export function formFrom(person: Person, fields: readonly CustomField[] = []): FormState {
  return {
    ...detailValues(person),
    name: person.name,
    gender: person.gender ?? "",
    birth: person.birth ?? "",
    death: person.death ?? "",
    note: person.note ?? "",
    color: person.color ?? "",
    colorSlot: person.colorSlot,
    image: person.image ?? "",
    imageLink: isWebLink(person.image ?? "") ? person.image! : "",
    imagePosition: person.imagePosition ?? DEFAULT_POSITION,
    imageZoom: person.imageZoom ?? 1,
    showWholeImage: person.showWholeImage ?? false,
    groups: [...(person.groups ?? [])],
    events: copyEvents(person.events),
    custom: customValues(fields, (name) => getCustomValue(person, name)),
  };
}

export function copyForm(form: FormState): FormState {
  return { ...form, groups: [...form.groups], events: copyEvents(form.events), custom: { ...form.custom } };
}

/** Fields that only make sense together, so they are kept or replaced as one. */
const LINKED_FIELDS: (keyof FormState)[][] = [
  ["color", "colorSlot"],
  ["image", "imageLink", "imagePosition", "imageZoom", "showWholeImage"],
];

/** Keeps what the user changed since `base`; every other field takes the latest saved value. */
export function mergeForm(base: FormState, mine: FormState, latest: FormState): FormState {
  const changed = (key: keyof FormState): boolean => JSON.stringify(mine[key]) !== JSON.stringify(base[key]);
  const merged: FormState = { ...latest };
  for (const key of Object.keys(mine) as (keyof FormState)[]) {
    const linked = LINKED_FIELDS.find((fields) => fields.includes(key)) ?? [key];
    if (key === "custom") continue;
    if (linked.some(changed)) Object.assign(merged, { [key]: mine[key] });
  }
  // each custom value on its own, like the other boxes
  merged.custom = { ...latest.custom };
  for (const [name, value] of Object.entries(mine.custom)) if (value !== base.custom[name]) merged.custom[name] = value;
  return merged;
}

/** The image that would be saved right now. */
export function formImage(form: FormState): string {
  return resolveImage(form.image, form.imageLink);
}

/** Writes the form onto a person; empty boxes remove the information. */
export function applyForm(person: Person, form: FormState): void {
  person.name = form.name.trim() || "Unnamed";
  person.gender = form.gender === "M" || form.gender === "F" || form.gender === "X" ? form.gender : undefined;
  person.birth = form.birth.trim() || undefined;
  person.death = form.death.trim() || undefined;
  person.note = form.note.trim() || undefined;
  person.color = form.color || undefined;
  person.colorSlot = form.colorSlot;
  const image = formImage(form);
  person.image = image || undefined;
  person.imagePosition = image ? form.imagePosition : undefined;
  person.imageZoom = image ? safeZoom(form.imageZoom) : undefined;
  person.showWholeImage = image && form.showWholeImage ? true : undefined;
  person.groups = form.groups.length ? [...form.groups] : undefined;

  const details = pickDetails(form);
  for (const { prop } of DETAIL_FIELDS) person[prop] = details[prop];
  const events = copyEvents(form.events);
  for (const event of events) {
    for (const part of EVENT_PARTS) {
      const value = event[part]?.trim();
      if (value) event[part] = value;
      else delete event[part];
    }
  }
  person.events = events.length ? events : undefined;
  for (const [name, value] of Object.entries(form.custom)) setCustomValue(person, name, value);
}
