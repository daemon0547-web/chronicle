/**
 * Reading and showing dates. Dates are stored exactly as typed; these settings only
 * decide how a typed date is understood (for sorting) and how it is shown in the tree.
 */

/** The order of day, month and year in dates written with numbers only. */
export type DateOrder = "DMY" | "MDY" | "YMD";

export interface DateSettings {
  readOrder: DateOrder;
  /** A pattern such as "MMM DD, YYYY"; empty shows dates exactly as written. */
  displayFormat: string;
}

export const DEFAULT_DATE_SETTINGS: DateSettings = { readOrder: "DMY", displayFormat: "" };

export const DATE_ORDERS: [DateOrder, string][] = [
  ["DMY", "Day, month, year (03/12/26 = 3 Dec 2026)"],
  ["MDY", "Month, day, year (03/12/26 = 12 Mar 2026)"],
  ["YMD", "Year, month, day (03/12/26 = 26 Dec 2003)"],
];

/** Ready-made display patterns; any other pattern can be typed by hand. */
export const DISPLAY_FORMATS: [string, string][] = [
  ["", "As written"],
  ["MMM DD, YYYY", "Dec 03, 2026"],
  ["MMM D, YYYY", "Dec 3, 2026"],
  ["MMMM D, YYYY", "December 3, 2026"],
  ["D MMM YYYY", "3 Dec 2026"],
  ["D MMMM YYYY", "3 December 2026"],
  ["DD/MM/YYYY", "03/12/2026"],
  ["MM/DD/YYYY", "12/03/2026"],
  ["DD.MM.YYYY", "03.12.2026"],
  ["YYYY-MM-DD", "2026-12-03"],
  ["YYYY", "2026 (year only)"],
];

const MONTH_NAMES = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
const MONTH_WORDS: Record<string, number> = {
  jan: 1, ene: 1, feb: 2, mar: 3, apr: 4, abr: 4, may: 5, jun: 6,
  jul: 7, aug: 8, ago: 8, sep: 9, oct: 10, nov: 11, dec: 12, dic: 12,
};

let current: DateSettings = { ...DEFAULT_DATE_SETTINGS };

/** The plugin calls this when its settings load or change. */
export function setDateSettings(settings: DateSettings): void {
  current = { ...settings };
}

/** A date found in a text; before and after hold the words around it, such as "c.". */
export interface ParsedDate {
  year: number;
  month?: number;
  day?: number;
  before: string;
  after: string;
}

/** Two-digit years mean the most recent such year that is not in the future. */
function fullYear(text: string): number {
  const n = Number(text);
  if (text.length > 2) return n;
  const pivot = new Date().getFullYear() % 100;
  return n <= pivot ? 2000 + n : 1900 + n;
}

function valid(year: number, month?: number, day?: number): boolean {
  if (month === undefined) return day === undefined;
  if (month < 1 || month > 12) return false;
  if (day === undefined) return true;
  return day >= 1 && day <= new Date(Date.UTC(year, month, 0)).getUTCDate();
}

export function parseDate(text: string | undefined, order: DateOrder = current.readOrder): ParsedDate | undefined {
  const value = text?.trim();
  if (!value) return undefined;
  const around = (start: number, end: number) => ({ before: value.slice(0, start), after: value.slice(end) });
  const result = (year: number, month: number | undefined, day: number | undefined, start: number, end: number) =>
    valid(year, month, day) ? { year, ...(month ? { month } : {}), ...(day ? { day } : {}), ...around(start, end) } : undefined;

  // 03/12/26, 1990-05-12, 3.12.1926
  const full = /\b(\d{1,4})[/.-](\d{1,2})[/.-](\d{1,4})\b/.exec(value);
  if (full) {
    const [a, b, c] = [full[1], full[2], full[3]];
    let y: string, m: string, d: string;
    if (a.length > 2) [y, m, d] = [a, b, c];
    else if (c.length > 2) [y, m, d] = order === "MDY" ? [c, a, b] : [c, b, a];
    else if (order === "YMD") [y, m, d] = [a, b, c];
    else if (order === "MDY") [y, m, d] = [c, a, b];
    else [y, m, d] = [c, b, a];
    let [month, day] = [Number(m), Number(d)];
    if (month > 12 && day <= 12) [month, day] = [day, month];
    return result(fullYear(y), month, day, full.index, full.index + full[0].length);
  }

  // 05/1990 or 1990-05
  const monthYear = /\b(\d{1,2})[/.-](\d{4})\b/.exec(value) ?? /\b(\d{4})[/.-](\d{1,2})\b/.exec(value);
  if (monthYear) {
    const yearFirst = monthYear[1].length === 4;
    const [y, m] = yearFirst ? [monthYear[1], monthYear[2]] : [monthYear[2], monthYear[1]];
    return result(Number(y), Number(m), undefined, monthYear.index, monthYear.index + monthYear[0].length);
  }

  // 12 May 1990, May 12th 1990, 1850
  const year = /\b\d{4}\b/.exec(value) ?? /\b\d{3}\b/.exec(value);
  if (!year) return undefined;
  const spans = [[year.index, year.index + year[0].length]];
  const word = /\b(jan|ene|feb|mar|apr|abr|may|jun|jul|aug|ago|sep|oct|nov|dec|dic)[a-z]*\.?/i.exec(value);
  let month: number | undefined;
  let day: number | undefined;
  if (word) {
    month = MONTH_WORDS[word[1].toLowerCase()];
    spans.push([word.index, word.index + word[0].length]);
    const dayMatch = /\b(\d{1,2})(?:st|nd|rd|th)?\b/i.exec(value);
    if (dayMatch) {
      day = Number(dayMatch[1]);
      spans.push([dayMatch.index, dayMatch.index + dayMatch[0].length]);
    }
  }
  const start = Math.min(...spans.map((s) => s[0]));
  const end = Math.max(...spans.map((s) => s[1]));
  return result(Number(year[0]), month, day, start, end);
}

const TOKEN = /YYYY|YY|MMMM|MMM|MM|M|DD|D/g;

/** Shows a date with the chosen pattern; anything that is not a readable date stays as written. */
export function formatDate(text: string | undefined, settings: DateSettings = current): string {
  const value = text?.trim() ?? "";
  if (!value || !settings.displayFormat.trim()) return value;
  const date = parseDate(value, settings.readOrder);
  if (!date) return value;

  // split the pattern into tokens and the text between them
  const parts: { token?: string; text: string }[] = [];
  let last = 0;
  for (const m of settings.displayFormat.matchAll(TOKEN)) {
    if (m.index! > last) parts.push({ text: settings.displayFormat.slice(last, m.index) });
    parts.push({ token: m[0], text: m[0] });
    last = m.index! + m[0].length;
  }
  if (last < settings.displayFormat.length) parts.push({ text: settings.displayFormat.slice(last) });

  const pad = (n: number) => String(n).padStart(2, "0");
  const show = (token: string): string | undefined => {
    if (token.startsWith("Y")) return token === "YY" ? pad(date.year % 100) : String(date.year);
    if (token.startsWith("M")) {
      if (!date.month) return undefined;
      if (token === "MMMM") return MONTH_NAMES[date.month - 1];
      if (token === "MMM") return MONTH_NAMES[date.month - 1].slice(0, 3);
      return token === "MM" ? pad(date.month) : String(date.month);
    }
    if (!date.day) return undefined;
    return token === "DD" ? pad(date.day) : String(date.day);
  };

  // a missing day or month takes the separator next to it along ("MMM DD, YYYY" → "May 1990")
  const out = parts.map((p) => (p.token ? show(p.token) : p.text));
  for (let i = 0; i < parts.length; i++) {
    if (!parts[i].token || out[i] !== undefined) continue;
    if (i + 2 < parts.length && !parts[i + 1].token && parts[i + 2].token) out[i + 1] = "";
    else if (i > 0 && !parts[i - 1].token) out[i - 1] = "";
  }
  const shown = out.filter((s) => s !== undefined).join("").trim();
  return `${date.before}${shown}${date.after}`;
}
