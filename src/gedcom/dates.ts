/**
 * GEDCOM dates ("12 MAY 1850", "ABT 1850", "BET 1850 AND 1860") ⇄ the readable text the tree
 * stores ("12 May 1850", "c. 1850", "between 1850 and 1860").
 */
import { DateOrder, parseDate } from "../dates";

const MONTHS = ["JAN", "FEB", "MAR", "APR", "MAY", "JUN", "JUL", "AUG", "SEP", "OCT", "NOV", "DEC"];
const title = (mon: string) => mon[0] + mon.slice(1).toLowerCase();

function validDay(year: number, month: number, day: number): boolean {
  // a dual year such as 1731/32 is checked with its first year
  return day >= 1 && day <= new Date(Date.UTC(year, month, 0)).getUTCDate();
}

/** One calendar date in GEDCOM form, as readable text; undefined if it is not one. */
function readCore(value: string): string | undefined {
  let text = value.trim();
  let calendar = "";
  const escape = /^@#D([A-Z ]+)@\s*(.*)$/i.exec(text);
  if (escape) {
    const name = escape[1].trim().toUpperCase();
    if (name === "JULIAN") calendar = " (Julian)";
    else if (name !== "GREGORIAN") return undefined; // Hebrew and French dates cannot be shown reliably
    text = escape[2];
  }
  const m = /^(?:(\d{1,2})\s+)?(?:([A-Za-z]{3})\s+)?(\d{1,4})(?:\/(\d{2}))?(\s*B\.?\s?C\.?|\s*BCE)?$/.exec(text);
  if (!m) return undefined;
  const [, day, mon, year, dual, bc] = m;
  const month = mon ? MONTHS.indexOf(mon.toUpperCase()) + 1 : 0;
  if (mon && !month) return undefined;
  if (day && !month) return undefined;
  if (day && !validDay(Number(year), month, Number(day))) return undefined;
  const parts = [day ? String(Number(day)) : "", month ? title(MONTHS[month - 1]) : "", `${year}${dual ? `/${dual}` : ""}`];
  return parts.filter(Boolean).join(" ") + (bc ? " BC" : "") + calendar;
}

const PREFIX: [string, string][] = [["ABT", "c."], ["CAL", "calc."], ["EST", "est."], ["BEF", "before"], ["AFT", "after"]];

/**
 * A GEDCOM date as readable text. A date that is not standard GEDCOM keeps its text exactly
 * as written, and `standard` says so, so the import can list it for review.
 */
export function fromGedcomDate(value: string): { text: string; standard: boolean } {
  const v = value.trim().replace(/\s+/g, " ");
  if (!v) return { text: "", standard: true };
  const ok = (text: string) => ({ text, standard: true });
  const kept = { text: value.trim(), standard: false };

  const phrase = /^\((.*)\)$/.exec(v);
  if (phrase) return ok(phrase[1].trim());

  const interpreted = /^INT (.+?) \((.*)\)$/i.exec(v);
  if (interpreted) {
    const core = readCore(interpreted[1]);
    return core ? ok(`${core} (${interpreted[2].trim()})`) : kept;
  }

  const between = /^BET (.+) AND (.+)$/i.exec(v);
  if (between) {
    const [a, b] = [readCore(between[1]), readCore(between[2])];
    return a && b ? ok(`between ${a} and ${b}`) : kept;
  }

  const period = /^FROM (.+?)(?: TO (.+))?$/i.exec(v) ?? /^()TO (.+)$/i.exec(v);
  if (period) {
    const from = period[1] ? readCore(period[1]) : "";
    const to = period[2] ? readCore(period[2]) : "";
    if (from === undefined || to === undefined) return kept;
    return ok([from && `from ${from}`, to && `to ${to}`].filter(Boolean).join(" "));
  }

  for (const [code, word] of PREFIX) {
    if (v.toUpperCase().startsWith(`${code} `)) {
      const core = readCore(v.slice(code.length + 1));
      return core ? ok(`${word} ${core}`) : kept;
    }
  }

  const core = readCore(v);
  return core ? ok(core) : kept;
}

// ---------- readable text → GEDCOM ----------

/** One date in GEDCOM form; undefined unless the whole text is a single date. */
function writeCore(text: string, order: DateOrder): string | undefined {
  let value = text.trim();
  let calendar = "";
  if (/\s*\(julian\)$/i.test(value)) {
    calendar = "@#DJULIAN@ ";
    value = value.replace(/\s*\(julian\)$/i, "");
  }
  const bc = /\s*(B\.?\s?C\.?|BCE)$/i.exec(value);
  if (bc) value = value.slice(0, bc.index);
  // already GEDCOM, or a dual year such as "11 Feb 1731/32"
  const already = readCore(value);
  if (already) {
    const m = /^(?:(\d{1,2}) )?(?:([A-Za-z]{3}) )?(\S+)$/.exec(already)!;
    return calendar + [m[1], m[2]?.toUpperCase(), m[3]].filter(Boolean).join(" ") + (bc ? " BC" : "");
  }
  const date = parseDate(value, order);
  if (!date || date.before.trim() || date.after.trim()) return undefined;
  return calendar + [date.day, date.month ? MONTHS[date.month - 1] : undefined, date.year].filter((x) => x !== undefined).join(" ") + (bc ? " BC" : "");
}

const WORDS: [RegExp, string][] = [
  // longer words first, so "circa" is not read as "c" + "irca"
  [/^(?:circa|ca\.?|c\.?|about|abt\.?|around|approximately|approx\.?|~)\s*(.+)$/i, "ABT"],
  [/^(?:calculated|calc\.?|cal\.?)\s+(.+)$/i, "CAL"],
  [/^(?:estimated|est\.?)\s+(.+)$/i, "EST"],
  [/^(?:bef\.?|before)\s+(.+)$/i, "BEF"],
  [/^(?:aft\.?|after)\s+(.+)$/i, "AFT"],
];

/**
 * Readable text as a standard GEDCOM date. Text that is not a date is written as a GEDCOM
 * date phrase "(…)", which every reader shows as written; `standard` is false then.
 */
export function toGedcomDate(text: string, order: DateOrder): { value: string; standard: boolean } {
  const t = text.trim().replace(/\s+/g, " ");
  if (!t) return { value: "", standard: true };
  const ok = (value: string) => ({ value, standard: true });

  const between = /^(?:bet\.?|between)\s+(.+?)\s+(?:and|&)\s+(.+)$/i.exec(t);
  if (between) {
    const [a, b] = [writeCore(between[1], order), writeCore(between[2], order)];
    if (a && b) return ok(`BET ${a} AND ${b}`);
  }
  const period = /^from\s+(.+?)(?:\s+(?:to|until)\s+(.+))?$/i.exec(t) ?? /^()(?:to|until)\s+(.+)$/i.exec(t);
  if (period) {
    const from = period[1] ? writeCore(period[1], order) : "";
    const to = period[2] ? writeCore(period[2], order) : "";
    if (from !== undefined && to !== undefined) return ok([from && `FROM ${from}`, to && `TO ${to}`].filter(Boolean).join(" "));
  }
  for (const [pattern, code] of WORDS) {
    const m = pattern.exec(t);
    const core = m && writeCore(m[1], order);
    if (core) return ok(`${code} ${core}`);
  }
  // a date with a note in brackets: "1850 (from the census)"
  const note = /^(.+?)\s*\(([^()]+)\)$/.exec(t);
  const interpreted = note && !/^julian$/i.test(note[2].trim()) && writeCore(note[1], order);
  if (interpreted) return ok(`INT ${interpreted} (${note![2].trim()})`);

  // also accepts dates already written the GEDCOM way, such as "ABT 1850"
  const gedcom = fromGedcomDate(t);
  if (gedcom.standard && !/^\(/.test(t) && gedcom.text !== t) {
    const again = toGedcomDate(gedcom.text, order);
    if (again.standard) return again;
  }
  const core = writeCore(t, order);
  if (core) return ok(core);
  return { value: `(${t.replace(/\(/g, "[").replace(/\)/g, "]")})`, standard: false };
}
