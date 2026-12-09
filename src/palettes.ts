import type { Gender, Person } from "./types";

/** One colour per gender, as #rrggbb hex (cards append an alpha suffix to it). */
export type GenderColors = Record<Gender, string>;

/** The three palette colours that can be picked on any card, as #rrggbb hex. */
export type ExtraColors = [string, string, string];

export interface Palette {
  id: string;
  name: string;
  colors: GenderColors;
  extras: ExtraColors;
}

export const PALETTES: Palette[] = [
  { id: "classic", name: "Classic", colors: { M: "#4a90d9", F: "#e06c9f", X: "#9b7fd4" }, extras: ["#4caf7d", "#f2a93b", "#d9534f"] },
  { id: "pastel", name: "Pastel", colors: { M: "#a7c7e7", F: "#f4b6c2", X: "#c9b6e4" }, extras: ["#b5e2c4", "#fbe7a1", "#ffcba4"] },
  { id: "earth", name: "Earth", colors: { M: "#6b8e5a", F: "#c97b4a", X: "#b59f5b" }, extras: ["#8c6a4f", "#a44a3f", "#5e7c80"] },
  { id: "ocean", name: "Ocean", colors: { M: "#2a6f97", F: "#2ec4b6", X: "#7aa5c4" }, extras: ["#014f86", "#90e0c5", "#e9d8a6"] },
  { id: "sunset", name: "Sunset", colors: { M: "#e76f51", F: "#f4a261", X: "#e9c46a" }, extras: ["#9d4edd", "#d62828", "#264653"] },
];

export const CUSTOM_PALETTE_ID = "custom";

export const DEFAULT_GENDER_COLORS: GenderColors = { ...PALETTES[0].colors };

export interface CardColors {
  /** Omit to leave cards without their own colour plain. */
  genderColors?: GenderColors;
  extraColors: ExtraColors;
}

/** A custom colour wins, then a picked palette colour, then the gender colour. */
export function cardColor(person: Person, colors: CardColors): string | undefined {
  if (person.color) return person.color;
  if (person.colorSlot !== undefined) return colors.extraColors[person.colorSlot];
  if (person.gender && colors.genderColors) return colors.genderColors[person.gender];
  return undefined;
}
