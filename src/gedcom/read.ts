/**
 * Turns the bytes of a .ged file into nested records. This layer never fails:
 * anything malformed is repaired as well as possible and listed as an issue.
 */

/** One GEDCOM line with the lines nested under it. */
export interface GedNode {
  level: number;
  xref?: string;
  tag: string;
  /** The value with CONT (new line) and CONC (same line) already joined. */
  value: string;
  /** Line number in the file, from 1. */
  line: number;
  /** The lines as written: this line plus its CONT/CONC lines. */
  raw: string[];
  children: GedNode[];
}

/** Something in the file that was repaired or could not be read. */
export interface ReadIssue {
  line: number;
  text: string;
  reason: string;
}

// ---------- bytes → text ----------

/** ANSEL letters that take a single byte. */
const ANSEL_SPACING: Record<number, string> = {
  0xa1: "Ł", 0xa2: "Ø", 0xa3: "Đ", 0xa4: "Þ", 0xa5: "Æ", 0xa6: "Œ", 0xa7: "ʹ", 0xa8: "·", 0xa9: "♭",
  0xaa: "®", 0xab: "±", 0xac: "Ơ", 0xad: "Ư", 0xae: "ʼ", 0xb0: "ʻ", 0xb1: "ł", 0xb2: "ø", 0xb3: "đ",
  0xb4: "þ", 0xb5: "æ", 0xb6: "œ", 0xb7: "ʺ", 0xb8: "ı", 0xb9: "£", 0xba: "ð", 0xbc: "ơ", 0xbd: "ư",
  0xbe: "□", 0xbf: "■", 0xc0: "°", 0xc1: "ℓ", 0xc2: "℗", 0xc3: "©", 0xc4: "♯", 0xc5: "¿", 0xc6: "¡",
  0xc7: "ß", 0xc8: "€", 0xcd: "e", 0xce: "o", 0xcf: "ß",
};

/** ANSEL accents: written before the letter they sit on. */
const ANSEL_COMBINING: Record<number, string> = {
  0xe0: "̉", 0xe1: "̀", 0xe2: "́", 0xe3: "̂", 0xe4: "̃", 0xe5: "̄",
  0xe6: "̆", 0xe7: "̇", 0xe8: "̈", 0xe9: "̌", 0xea: "̊", 0xeb: "︠",
  0xec: "︡", 0xed: "̕", 0xee: "̋", 0xef: "̐", 0xf0: "̧", 0xf1: "̨",
  0xf2: "̣", 0xf3: "̤", 0xf4: "̥", 0xf5: "̳", 0xf6: "̲", 0xf7: "̦",
  0xf8: "̜", 0xf9: "̮", 0xfa: "︢", 0xfb: "︣", 0xfe: "̓",
};

function decodeAnsel(data: Uint8Array): { text: string; unknown: number } {
  let out = "";
  let accents = "";
  let unknown = 0;
  for (const byte of data) {
    if (byte in ANSEL_COMBINING) {
      accents += ANSEL_COMBINING[byte];
      continue;
    }
    let char: string;
    if (byte < 0x80) char = String.fromCharCode(byte);
    else if (byte in ANSEL_SPACING) char = ANSEL_SPACING[byte];
    else {
      char = "�";
      unknown++;
    }
    out += char + accents;
    accents = "";
  }
  return { text: (out + accents).normalize("NFC"), unknown };
}

/** The CHAR value in the header, read from the first bytes. */
function declaredCharset(data: Uint8Array): string {
  const head = String.fromCharCode(...data.subarray(0, 4096));
  return /^\s*1\s+CHAR\s+(\S+)/im.exec(head)?.[1].toUpperCase() ?? "";
}

const decode = (label: string, data: Uint8Array, fatal = false) => new TextDecoder(label, { fatal }).decode(data);

/** Reads the file's bytes as text, whatever encoding it uses. */
export function decodeGedcom(input: ArrayBuffer | Uint8Array): { text: string; encoding: string; issues: ReadIssue[] } {
  const data = input instanceof Uint8Array ? input : new Uint8Array(input);
  const issues: ReadIssue[] = [];
  const done = (text: string, encoding: string) => ({ text: text.replace(/^﻿/, ""), encoding, issues });

  // a byte order mark, or zero bytes next to the leading "0", give UTF-16 away
  if (data[0] === 0xef && data[1] === 0xbb && data[2] === 0xbf) return done(decode("utf-8", data.subarray(3)), "UTF-8");
  if ((data[0] === 0xff && data[1] === 0xfe) || (data[0] !== 0 && data[1] === 0)) return done(decode("utf-16le", data), "UTF-16");
  if ((data[0] === 0xfe && data[1] === 0xff) || (data[0] === 0 && data[1] !== 0)) return done(decode("utf-16be", data), "UTF-16");

  const charset = declaredCharset(data);
  if (charset === "ANSEL") {
    const { text, unknown } = decodeAnsel(data);
    if (unknown) issues.push({ line: 0, text: "", reason: `${unknown} character(s) are not valid ANSEL and were replaced with �.` });
    return done(text, "ANSEL");
  }
  if (["ANSI", "WINDOWS-1252", "CP1252", "ISO-8859-1", "LATIN1", "IBMPC", "IBM WINDOWS"].includes(charset)) return done(decode("windows-1252", data), charset);
  if (charset === "MACINTOSH") return done(decode("macintosh", data), charset);

  // UTF-8, UNICODE, ASCII or nothing declared: UTF-8 is a superset of ASCII
  try {
    return done(decode("utf-8", data, true), charset || "UTF-8");
  } catch {
    issues.push({
      line: 0,
      text: "",
      reason: `The file says its characters are ${charset || "UTF-8"}, but some are not. It was read as Windows-1252 instead; check accented letters.`,
    });
    return done(decode("windows-1252", data), "WINDOWS-1252");
  }
}

// ---------- text → records ----------

const LINE = /^\s*(\d{1,2})\s+(?:(@[^@\s]+@)\s+)?([A-Za-z0-9_]+)(?: (.*))?$/;

/** Splits the text into lines and nests them by level. */
export function readGedcom(text: string): { records: GedNode[]; issues: ReadIssue[] } {
  const records: GedNode[] = [];
  const issues: ReadIssue[] = [];
  const stack: GedNode[] = [];
  const lines = text.split(/\r\n|\r|\n/);

  lines.forEach((source, index) => {
    const lineNo = index + 1;
    if (!source.trim()) return;
    const m = LINE.exec(source);
    const last = stack[stack.length - 1];

    if (!m) {
      // usually a note that lost its CONT prefix: keep the text with the line before
      if (last) {
        last.value += `\n${source.trim()}`;
        last.raw.push(source);
        issues.push({ line: lineNo, text: source, reason: "Line has no level number; its text was added to the line before." });
      } else issues.push({ line: lineNo, text: source, reason: "Line has no level number and nothing to attach it to." });
      return;
    }

    let level = Number(m[1]);
    const tag = m[3].toUpperCase();
    const value = (m[4] ?? "").replace(/@@/g, "@");

    while (stack.length && stack[stack.length - 1].level >= level) stack.pop();
    const owner = stack[stack.length - 1];
    if ((tag === "CONT" || tag === "CONC") && owner && level === owner.level + 1) {
      owner.value += tag === "CONT" ? `\n${value}` : value;
      owner.raw.push(source);
      return;
    }
    const parent = stack[stack.length - 1];
    if (level > 0 && !parent) {
      issues.push({ line: lineNo, text: source, reason: "Line is not inside any record and was skipped." });
      return;
    }
    if (parent && level > parent.level + 1) {
      issues.push({ line: lineNo, text: source, reason: `Level ${level} jumps more than one step; it was read as part of line ${parent.line}.` });
      level = parent.level + 1;
    }

    const node: GedNode = { level, tag, value, line: lineNo, raw: [source], children: [], ...(m[2] ? { xref: m[2].toUpperCase() } : {}) };
    if (parent) parent.children.push(node);
    else records.push(node);
    stack.push(node);
  });

  return { records, issues };
}

/** Every line of a node and its children, as written. */
export function rawLines(node: GedNode): string[] {
  return [...node.raw, ...node.children.flatMap(rawLines)];
}
