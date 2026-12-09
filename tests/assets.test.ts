import assert from "node:assert/strict";
import { test } from "node:test";
import { parseTreeMarkdown as parse, serializeTree as write } from "../src/markdown";
import { addPerson, createPerson, sourceLink } from "../src/service";
import { TreeStore } from "../src/store";
import { fakeApp, FakeVault } from "./obsidian-stub";

const bytes = () => new Uint8Array([1, 2, 3]).buffer;
const note = (lines: string) => `---\nfamily-tree: 1\n---\n\n## Ann\n- id: ann\n${lines}\n`;
const setup = async (assets = "") => {
  const vault = new FakeVault();
  const store = new TreeStore(fakeApp(vault), () => "Family Trees", () => assets);
  const path = await store.create("Tudors");
  await store.update(path, (t) => addPerson(t, createPerson({ name: "Ann" })));
  return { vault, store, path };
};

test("an uploaded picture goes to the tree's own folder inside assets", async () => {
  const { vault, store, path } = await setup();
  await store.update(path, (t) => (t.people[0].image = "data:image/jpeg;base64,aGk="));
  assert.equal((await store.read(path)).people[0].image, "Family Trees/assets/Tudors/ann.jpg");
  assert.ok(vault.folders.has("Family Trees/assets/Tudors"));
});

test("the assets folder follows a tree kept somewhere else", async () => {
  const { vault, store } = await setup();
  vault.files.set("Research/Windsors.md", note(""));
  await store.addSources("Research/Windsors.md", "ann", [{ name: "will.pdf", data: bytes() }]);
  assert.deepEqual((await store.read("Research/Windsors.md")).people[0].sources, ["Research/assets/Windsors/will.pdf"]);
});

test("a folder chosen in settings is used, with one subfolder per tree", async () => {
  const { vault, store, path } = await setup(" /Media/Family/ ");
  await store.addSources(path, "ann", [{ name: "will.pdf", data: bytes() }]);
  assert.ok(vault.files.has("Media/Family/Tudors/will.pdf"));
});

test("a settings folder cannot point outside the vault", async () => {
  const { vault, store, path } = await setup("../../outside/./x");
  await store.addSources(path, "ann", [{ name: "..\\..\\will.pdf", data: bytes() }]);
  assert.ok(vault.files.has("outside/x/Tudors/-..-will.pdf"), [...vault.files.keys()].join());
});

test("files with the same name are all kept, and unsafe characters are replaced", async () => {
  const { vault, store, path } = await setup();
  await store.addSources(path, "ann", [{ name: "Scan [1] #2.PDF", data: bytes() }, { name: "scan -1- -2.pdf", data: bytes() }]);
  const sources = (await store.read(path)).people[0].sources!;
  assert.deepEqual(sources, ["Family Trees/assets/Tudors/Scan -1- -2.PDF", "Family Trees/assets/Tudors/scan -1- -2 2.pdf"]);
  assert.ok(sources.every((s) => vault.files.has(s)));
});

test("sources are saved as links and read back, including names with commas", () => {
  const tree = parse(note(""));
  tree.people[0].sources = ["assets/Smith, John.pdf", "https://example.org/a_(b).pdf", "![[scan.png]]"];
  const saved = write(tree);
  assert.ok(saved.includes("- sources: [[assets/Smith, John.pdf]], https://example.org/a_(b).pdf, ![[scan.png]]"), saved);
  assert.deepEqual(parse(saved).people[0].sources, tree.people[0].sources);
});

test("hand-written source lists and markdown links are read", () => {
  const tree = parse(note("- source:\n  - [[a.pdf|Birth record]]\n  - [Census](https://example.org/c)"));
  assert.deepEqual(tree.people[0].sources, ["a.pdf|Birth record", "[Census](https://example.org/c)"]);
});

test("a source line written as plain text is left exactly as it was", () => {
  for (const line of ["- source: Parish register, page 4", "- sources:\n  - family bible", "- source: [[a.pdf]] page 4"]) {
    const tree = parse(note(line));
    assert.equal(tree.people[0].sources, undefined);
    assert.ok(write(tree).includes(line), write(tree));
  }
});

test("a source shows a short name and knows where it points", () => {
  assert.deepEqual(sourceLink("assets/Tudors/will.pdf"), { target: "assets/Tudors/will.pdf", label: "will.pdf", web: false });
  assert.deepEqual(sourceLink("![[a.pdf|Birth record]]"), { target: "a.pdf", label: "Birth record", web: false });
  assert.deepEqual(sourceLink("[Census](https://example.org/c)"), { target: "https://example.org/c", label: "Census", web: true });
  assert.deepEqual(sourceLink("[Scan](my%20scan.png)"), { target: "my scan.png", label: "Scan", web: false });
});

test("attached files are never treated as old trees to convert", async () => {
  for (const [assets, file] of [["", "Family Trees/assets/Tudors/export.json"], ["Family Trees/media", "Family Trees/media/Tudors/old.familytree"]]) {
    const { vault, store } = await setup(assets);
    vault.files.set(file, JSON.stringify({ people: [{ id: "a", name: "A" }] }));
    assert.deepEqual(await store.migrateLegacy(), []);
    assert.ok(vault.files.has(file));
  }
});
