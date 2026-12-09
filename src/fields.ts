/**
 * The extra information a person can have. One list drives the tree note
 * (`key` is the line written there) and the tabs of the person form.
 */

export const TABS = [
  ["basics", "Basics"],
  ["more", "More details"],
  ["background", "Background"],
  ["physical", "Physical"],
  ["events", "Life events"],
  ["end", "End of life"],
  ["family", "Family"],
  ["files", "Notes & files"],
  ["card", "Card"],
] as const;
export type TabId = (typeof TABS)[number][0];

interface Field {
  prop: string;
  key: string;
  /** Other words for the same line, accepted when typed by hand. */
  aliases?: string[];
  label: string;
  hint?: string;
  tab: TabId;
}

const list = <T extends readonly Field[]>(fields: T) => fields;

export const DETAIL_FIELDS = list([
  { prop: "nickname", key: "nickname", label: "Nickname or other names", tab: "basics" },
  { prop: "birthName", key: "birth name", aliases: ["maiden name"], label: "Birth name (maiden name)", tab: "more" },
  { prop: "prefix", key: "prefix", label: "Title before name", hint: "Dr., Sir", tab: "more" },
  { prop: "suffix", key: "suffix", label: "Title after name", hint: "Jr., III", tab: "more" },
  { prop: "birthPlace", key: "place of birth", aliases: ["birthplace"], label: "Place of birth", tab: "more" },
  { prop: "deathPlace", key: "place of death", label: "Place of death", tab: "more" },
  { prop: "causeOfDeath", key: "cause of death", label: "Cause of death", tab: "more" },
  { prop: "religion", key: "religion", label: "Religion", tab: "background" },
  { prop: "occupation", key: "occupation", label: "Occupation", tab: "background" },
  { prop: "education", key: "education", label: "Education", tab: "background" },
  { prop: "socioeconomicStatus", key: "socioeconomic status", label: "Social and economic status", tab: "background" },
  { prop: "nationality", key: "nationality", label: "Nationality, ethnicity or origin", tab: "background" },
  { prop: "height", key: "height", label: "Height", tab: "physical" },
  { prop: "weight", key: "weight", label: "Weight", tab: "physical" },
  { prop: "species", key: "species", label: "Race or species", hint: "Human, Elf", tab: "physical" },
  { prop: "burialDate", key: "burial date", label: "Burial date", tab: "end" },
  { prop: "burialPlace", key: "burial place", label: "Burial place", tab: "end" },
  { prop: "funeral", key: "funeral", label: "Funeral details", tab: "end" },
] as const);

export type DetailProp = (typeof DETAIL_FIELDS)[number]["prop"];
export type Details = Partial<Record<DetailProp, string>>;

/** Kinds of life events offered in the form: value written in the note, and its label. */
export const EVENT_TYPES: [string, string][] = [
  ["Census", "Census"],
  ["Migration", "Migration (moving countries)"],
  ["Military service", "Military service"],
  ["Medical", "Medical or illness"],
  ["Engagement", "Engagement"],
  ["Residence", "Residence or address"],
];

export const EVENT_PARTS = ["date", "place", "description"] as const;

export interface LifeEvent {
  type: string;
  date?: string;
  place?: string;
  description?: string;
  /** Other lines written under the event in the note, kept as written. */
  extra?: string[];
}

/** The detail fields of any object that are filled in. */
export function pickDetails(source: object): Details {
  const values = source as Record<string, unknown>;
  const details: Details = {};
  for (const { prop } of DETAIL_FIELDS) {
    const value = values[prop];
    if (typeof value === "string" && value.trim()) details[prop] = value.trim();
  }
  return details;
}

/** A separate copy of a list of events, ignoring anything that isn't one. */
export function copyEvents(value: unknown): LifeEvent[] {
  if (!Array.isArray(value)) return [];
  return value
    .filter((e): e is LifeEvent => !!e && typeof e === "object" && typeof e.type === "string" && !!e.type.trim())
    .map((e) => ({ ...e, ...(e.extra ? { extra: [...e.extra] } : {}) }));
}

/** True once any information about a death or burial is filled in. */
export function isDeceased(person: Details & { death?: string }): boolean {
  return [person.death, person.deathPlace, person.causeOfDeath, person.burialDate, person.burialPlace, person.funeral].some((v) => !!v?.trim());
}
