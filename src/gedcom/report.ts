/** The import report: a Markdown note listing everything to review after an import. */
import { headingsFor } from "../markdown";
import { ImportItem, ImportItemKind, ImportResult } from "./import";

export interface ReportInfo {
  /** Name of the .ged file. */
  fileName: string;
  /** Basename of the new tree note, for links. */
  treeName: string;
  /** Vault path of the copy of the original file, if one was saved. */
  copyPath?: string;
  /** Import date, YYYY-MM-DD. */
  date: string;
}

const SECTIONS: [ImportItemKind, string, string][] = [
  ["faulty", "Faulty values", "These values are wrong or point at something missing. Each one was kept as written where possible, or left out; the reason says which."],
  ["unread", "Not imported", "The tree has no place for these lines. They are copied here so you can add them by hand if you need them."],
  ["repaired", "Repaired while reading", "These lines were broken in the file and were read as well as possible. Check that the result looks right."],
];

/** Long enough that no line of a GEDCOM file can close it early. */
const FENCE = "~~~~";

export function importReport(result: ImportResult, info: ReportInfo): string {
  const headings = headingsFor(result.tree.people);
  const link = (item: ImportItem) => {
    const heading = item.personId ? headings.get(item.personId) : undefined;
    return heading ? `[[${info.treeName}#${heading}|${item.where}]]` : item.where;
  };
  const entry = (item: ImportItem): string[] => {
    const where = item.line ? `Line ${item.line}` : "Whole file";
    const lines = [`- **${where}** · ${link(item)}: ${item.reason}`];
    if (item.text.some((t) => t.trim())) lines.push(`  ${FENCE}`, ...item.text.map((t) => `  ${t}`), `  ${FENCE}`);
    return lines;
  };

  const count = (kind: ImportItemKind) => result.items.filter((i) => i.kind === kind).length;
  const toReview = result.items.length - count("housekeeping");
  const about = [result.source, result.version && `GEDCOM ${result.version}`, result.encoding].filter(Boolean).join(", ");
  const out: string[] = [
    `# GEDCOM import report: ${info.fileName}`,
    "",
    `Imported on ${info.date} from \`${info.fileName}\`${about ? ` (${about})` : ""} into [[${info.treeName}]].`,
    "",
    `- ${result.tree.people.length} people and ${result.families} families imported.`,
    `- ${toReview === 0 ? "Nothing to review: every line was imported." : `${toReview} item${toReview === 1 ? "" : "s"} to review, listed below.`}`,
  ];
  if (info.copyPath) out.push(`- The original file is kept unchanged at [[${info.copyPath}]].`);
  out.push("", "Each item gives its line number in the original file and the lines exactly as they were written.");

  for (const [kind, title, intro] of SECTIONS) {
    const items = result.items.filter((i) => i.kind === kind);
    if (!items.length) continue;
    out.push("", `## ${title} (${items.length})`, "", intro, "");
    for (const item of items) out.push(...entry(item));
  }

  const housekeeping = result.items.filter((i) => i.kind === "housekeeping");
  if (housekeeping.length) {
    const tags = new Map<string, number>();
    for (const item of housekeeping) {
      const tag = /^\s*\d+\s+(\S+)/.exec(item.text[0] ?? "")?.[1] ?? "?";
      tags.set(tag, (tags.get(tag) ?? 0) + 1);
    }
    out.push(
      "",
      `## Record-keeping data (${housekeeping.length})`,
      "",
      `Change dates and record numbers written by the program that made the file (${[...tags].map(([t, n]) => `${t}: ${n}`).join(", ")}). The tree does not need them; they are listed for completeness.`,
      "",
      "> [!note]- Show all record-keeping lines",
      ...housekeeping.flatMap(entry).map((l) => `> ${l}`)
    );
  }
  return out.join("\n") + "\n";
}
