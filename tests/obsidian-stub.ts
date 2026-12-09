// Just enough of the Obsidian API for the storage code to run outside the app.
import { parse, stringify } from "yaml";

export const parseYaml = (text: string): unknown => parse(text);
export const stringifyYaml = (value: unknown): string => stringify(value);
export const normalizePath = (path: string): string => path.replace(/\\/g, "/").replace(/\/+/g, "/").replace(/^\/|\/$/g, "");
export const base64ToArrayBuffer = (data: string): ArrayBuffer => new Uint8Array(Buffer.from(data, "base64")).buffer;

export class TFile {
  constructor(public path: string) {}
  get name(): string { return this.path.split("/").pop()!; }
  get extension(): string { return this.name.split(".").pop()!; }
  get basename(): string { return this.name.replace(/\.[^.]+$/, ""); }
  get parent(): { path: string } { return { path: this.path.split("/").slice(0, -1).join("/") }; }
}

export class App {}

/** Files outside the notes (the config folder), as Obsidian's adapter sees them. */
export class FakeAdapter {
  files = new Map<string, string>();
  async exists(path: string): Promise<boolean> { return this.files.has(path) || [...this.files.keys()].some((f) => f.startsWith(`${path}/`)); }
  async mkdir(): Promise<void> {}
  async write(path: string, text: string): Promise<void> { this.files.set(path, text); }
  async read(path: string): Promise<string> { return this.files.get(path)!; }
  async remove(path: string): Promise<void> { this.files.delete(path); }
  async list(dir: string): Promise<{ files: string[]; folders: string[] }> {
    return { files: [...this.files.keys()].filter((f) => f.startsWith(`${dir}/`) && !f.slice(dir.length + 1).includes("/")), folders: [] };
  }
}

/** An in-memory vault. `failCreate` makes writing a matching path throw. */
export class FakeVault {
  adapter = new FakeAdapter();
  configDir = ".obsidian";
  files = new Map<string, string>();
  folders = new Set<string>();
  trashed: string[] = [];
  failCreate?: (path: string) => boolean;

  getFileByPath(path: string): TFile | null { return this.files.has(path) ? new TFile(path) : null; }
  getAbstractFileByPath(path: string): unknown { return this.getFileByPath(path) ?? (this.folders.has(path) ? {} : null); }
  getFiles(): TFile[] { return [...this.files.keys()].map((p) => new TFile(p)); }
  getMarkdownFiles(): TFile[] { return this.getFiles().filter((f) => f.extension === "md"); }
  async createFolder(path: string): Promise<void> { this.folders.add(path); }
  async read(file: TFile): Promise<string> { return this.files.get(file.path)!; }
  async create(path: string, content: string): Promise<TFile> {
    if (this.failCreate?.(path)) throw new Error("disk full");
    if (this.files.has(path)) throw new Error("File already exists.");
    this.files.set(path, content);
    return new TFile(path);
  }
  async createBinary(path: string): Promise<TFile> { return this.create(path, "<binary>"); }
  async modify(file: TFile, content: string): Promise<void> { this.files.set(file.path, content); }
  async trash(file: TFile): Promise<void> { this.files.delete(file.path); this.trashed.push(file.path); }
}

export function fakeApp(vault = new FakeVault()): any {
  return {
    vault,
    metadataCache: { getFileCache: () => null },
  };
}

/** Marks which icon an element would show. */
export function setIcon(el: { setAttribute(name: string, value: string): void }, icon: string): void {
  el.setAttribute("data-icon", icon);
}
