import { TABS, TabId } from "./fields";
import { isKnownKey } from "./markdown";
import { FamilyTreeFile, Person } from "./types";

/**
 * Person fields the user adds: presets in the settings (every tree) and a tree's
 * own fields in its properties (`custom-fields`). Values need no new format: they
 * are written like hand-written properties, `- Eye color: Blue` in the tree note
 * or `Eye color: Blue` in a person's own note, which Chronicle already keeps.
 */
export interface CustomField {
  name: string;
  type: "text" | "dropdown";
  /** Choices of a dropdown; empty for text. */
  options: string[];
  /** The person-form tab it shows in. */
  tab: TabId;
}

export const FIELDS_KEY = "custom-fields";
export const DEFAULT_FIELD_TAB: TabId = "more";

const same = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();
const text = (value: unknown): string | undefined =>
  typeof value === "string" ? value.trim() || undefined : typeof value === "number" || typeof value === "boolean" ? String(value) : undefined;

/** One field from settings or a tree's properties; anything unusable gives undefined. */
export function readField(raw: unknown): CustomField | undefined {
  if (!raw || typeof raw !== "object") return undefined;
  const r = raw as Record<string, unknown>;
  const name = text(r.name);
  if (!name) return undefined;
  const type = r.type === "dropdown" ? "dropdown" : "text";
  const options = type === "dropdown" && Array.isArray(r.options) ? r.options.map(text).filter((o): o is string => !!o) : [];
  const tab = TABS.some(([id]) => id === r.tab) ? (r.tab as TabId) : DEFAULT_FIELD_TAB;
  return { name, type, options, tab };
}

export function readFields(raw: unknown): CustomField[] {
  const fields: CustomField[] = [];
  for (const item of Array.isArray(raw) ? raw : []) {
    const field = readField(item);
    if (field && !fields.some((f) => same(f.name, field.name))) fields.push(field);
  }
  return fields;
}

/** A tree's own fields. */
export function treeFields(tree: FamilyTreeFile): CustomField[] {
  return readFields(tree.meta?.[FIELDS_KEY]);
}

export function setTreeFields(tree: FamilyTreeFile, fields: CustomField[]): void {
  const meta = { ...(tree.meta ?? {}) };
  if (fields.length) meta[FIELDS_KEY] = fields.map(writeField);
  else delete meta[FIELDS_KEY];
  tree.meta = meta;
}

/** A field as saved: options only for dropdowns. */
export function writeField(f: CustomField): Record<string, unknown> {
  return f.type === "dropdown" ? { name: f.name, type: f.type, options: [...f.options], tab: f.tab } : { name: f.name, type: f.type, tab: f.tab };
}

/** The fields a tree's people have: the presets, then the tree's own; its own replace presets of the same name. */
export function fieldsFor(presets: CustomField[], tree: FamilyTreeFile): CustomField[] {
  const own = treeFields(tree);
  return [...presets.map((p) => own.find((f) => same(f.name, p.name)) ?? p), ...own.filter((f) => !presets.some((p) => same(p.name, f.name)))];
}

/** Why a name can't be used for a new field among `others`, or undefined when it can. */
export function fieldNameProblem(name: string, others: CustomField[]): string | undefined {
  const trimmed = name.trim();
  if (!trimmed) return "The field needs a name.";
  if (/[:\r\n]/.test(trimmed)) return "A field name cannot contain “:” or a line break.";
  if (/^[-*+]/.test(trimmed)) return "A field name cannot start with -, * or +.";
  if (isKnownKey(trimmed)) return `“${trimmed}” is already used by Chronicle or Obsidian; pick another name.`;
  if (others.some((f) => same(f.name, trimmed))) return `There is already a field called “${trimmed}”.`;
  return undefined;
}

// ---------------------------------------------------------------- values

const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
/** "- Name: value" at the start of a person's list, in any capitals. */
const lineRe = (name: string) => new RegExp(`^[-*+]\\s+${escape(name.trim())}\\s*:(.*)$`, "i");
const metaKey = (p: Person, name: string) => Object.keys(p.noteMeta ?? {}).find((k) => same(k, name));

export function getCustomValue(p: Person, name: string): string {
  if (p.file) {
    const key = metaKey(p, name);
    return key ? text(p.noteMeta![key]) ?? "" : "";
  }
  const re = lineRe(name);
  for (const line of p.extra ?? []) {
    const m = re.exec(line);
    if (m) return m[1].trim();
  }
  return "";
}

/** Sets a value; empty removes it. An existing line or property keeps its place and spelling. */
export function setCustomValue(p: Person, name: string, value: string): void {
  const v = value.replace(/[\r\n]+/g, " ").trim();
  if (p.file) {
    const meta = { ...(p.noteMeta ?? {}) };
    const key = metaKey(p, name) ?? name.trim();
    if (v) meta[key] = v;
    else delete meta[key];
    p.noteMeta = Object.keys(meta).length ? meta : undefined;
    return;
  }
  const re = lineRe(name);
  const extra = [...(p.extra ?? [])];
  const at = extra.findIndex((line) => re.test(line));
  if (at >= 0) {
    const written = /^([-*+]\s+)(.*?)\s*:/.exec(extra[at])!;
    if (v) extra[at] = `${written[1]}${written[2]}: ${v}`;
    else extra.splice(at, 1);
  } else if (v) extra.push(`- ${name.trim()}: ${v}`);
  p.extra = extra.length ? extra : undefined;
}

/** Moves every person's value from one field name to another. */
export function renameCustomValues(tree: FamilyTreeFile, from: string, to: string): void {
  if (same(from, to)) return;
  for (const p of tree.people) {
    const value = getCustomValue(p, from);
    if (!value) continue;
    setCustomValue(p, from, "");
    setCustomValue(p, to, value);
  }
}
