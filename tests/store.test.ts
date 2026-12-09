import assert from "node:assert/strict";
import { test } from "node:test";
import { addParent, addPerson, createGroup, createPerson, findPerson } from "../src/service";
import { TreeStore } from "../src/store";
import { fakeApp, FakeVault } from "./obsidian-stub";

const setup = () => {
  const vault = new FakeVault();
  return { vault, store: new TreeStore(fakeApp(vault), () => "Family Trees") };
};
const legacy = (people: unknown[]) => JSON.stringify({ version: 1, people, groups: [] });

test("a new tree can be saved and read, with uploaded photos becoming files", async () => {
  const { vault, store } = setup();
  const path = await store.create("Mine");
  const tree = await store.read(path);
  addPerson(tree, createPerson({ name: "Ann", image: "data:image/png;base64,aGk=" }));
  await store.write(path, tree);
  assert.equal((await store.read(path)).people[0].image, "Family Trees/assets/Mine/ann.png");
  assert.ok(!vault.files.get(path)!.includes("base64"));
});

test("overlapping changes to one tree are all kept", async () => {
  const { store } = setup();
  const path = await store.create("Mine");
  await Promise.all([
    store.update(path, (t) => addPerson(t, createPerson({ name: "Ann" }))),
    store.update(path, (t) => void createGroup(t, "Red")),
  ]);
  const tree = await store.read(path);
  assert.equal(tree.people.length, 1);
  assert.equal(tree.groups.length, 1);
});

test("a failed change does not block the next one", async () => {
  const { store } = setup();
  const path = await store.create("Mine");
  await assert.rejects(store.update(path, () => { throw new Error("nope"); }), /nope/);
  await store.update(path, (t) => addPerson(t, createPerson({ name: "Ann" })));
  assert.equal((await store.read(path)).people.length, 1);
});

test("broken properties are named as the problem", async () => {
  const { vault, store } = setup();
  vault.files.set("a.md", "---\nfamily-tree: 1\ngroups: [\n---\n");
  await assert.rejects(store.read("a.md"), /not valid YAML/);
});

test("an old JSON tree is converted and the original goes to the trash", async () => {
  const { vault, store } = setup();
  vault.files.set("Family Trees/Old.json", legacy([{ id: "a", name: "Ann", parents: [], spouses: [] }]));
  assert.deepEqual(await store.migrateLegacy(), ["Family Trees/Old.md"]);
  assert.deepEqual(vault.trashed, ["Family Trees/Old.json"]);
});

test("an old tree is left alone when converting would drop people", async () => {
  const { vault, store } = setup();
  vault.files.set("Family Trees/Old.json", legacy([{ id: "a", name: "Ann" }, { name: "No id" }]));
  assert.deepEqual(await store.migrateLegacy(), []);
  assert.deepEqual(vault.trashed, []);
  assert.ok(!vault.files.has("Family Trees/Old.md"));
});

test("one tree that fails to convert does not stop the others", async () => {
  const { vault, store } = setup();
  vault.files.set("Family Trees/A.json", legacy([{ id: "a", name: "Ann" }]));
  vault.files.set("Family Trees/B.json", legacy([{ id: "b", name: "Bo" }]));
  vault.failCreate = (path) => path.endsWith("A.md");
  assert.deepEqual(await store.migrateLegacy(), ["Family Trees/B.md"]);
  assert.deepEqual(vault.trashed, ["Family Trees/B.json"]);
});

test("a conversion that would not match leaves no half-made copy behind", async () => {
  const { vault, store } = setup();
  vault.files.set("Family Trees/T.json", legacy([{ id: "a", name: "Ann", body: "hi\n## Ghost\n" }]));
  await store.migrateLegacy();
  await store.migrateLegacy();
  assert.deepEqual([...vault.files.keys()], ["Family Trees/T.json"]);
});

// ---------------------------------------------------------------- person notes

/** A tree with Ann and her son Ben, saved. */
async function family() {
  const { vault, store } = setup();
  const path = await store.create("Royal");
  await store.update(path, (t) => {
    addPerson(t, createPerson({ name: "Ann", birth: "1900" }));
    addPerson(t, createPerson({ name: "Ben", body: "Ben's story." }));
    addParent(t, "ben", "ann");
  });
  return { vault, store, path };
}

test("Create note moves a person into their own note, and the tree links to it", async () => {
  const { vault, store, path } = await family();
  const result = await store.createPersonNote(path, "ann");
  assert.equal(result.path, "Family Trees/People/Ann.md");
  const note = vault.files.get(result.path)!;
  assert.match(note, /family-tree-id: ann/);
  assert.match(note, /tree: "\[\[Family Trees\/Royal\]\]"/);
  assert.match(note, /born: "1900"/);
  assert.match(note, /children:\n\s+- "\[\[Family Trees\/Royal#Ben\]\]"/);
  const treeText = vault.files.get(path)!;
  assert.doesNotMatch(treeText, /^## Ann/m);
  assert.match(treeText, /person-notes:\n\s+- "\[\[Family Trees\/People\/Ann\]\]"/);
  assert.match(treeText, /- parents: \[\[Family Trees\/People\/Ann\]\]/);

  const tree = await store.read(path);
  const ann = findPerson(tree, "ann")!;
  assert.equal(ann.file, "Family Trees/People/Ann.md");
  assert.equal(ann.note, "Family Trees/People/Ann", "the card links to the note");
  assert.deepEqual(findPerson(tree, "ben")!.parents, ["ann"]);
  assert.equal(store.treeOfNote(result.path), path);
});

test("editing the person in the tree rewrites their note's properties, and only when something changed", async () => {
  const { vault, store, path } = await family();
  await store.createPersonNote(path, "ann");
  const notePath = "Family Trees/People/Ann.md";
  vault.files.set(notePath, vault.files.get(notePath)!.replace("---\n", "---\ntags: [royal]\n") + "\nHer story.\n");
  let writes = 0;
  const modify = vault.modify.bind(vault);
  vault.modify = async (file, content) => { writes++; return modify(file, content); };

  await store.update(path, (t) => void (findPerson(t, "ben")!.occupation = "baker")); // tidies the hand-typed YAML once
  writes = 0;
  await store.update(path, (t) => void (findPerson(t, "ben")!.occupation = "miller"));
  assert.equal(writes, 1, "Ann's note did not change, so only the tree is written");

  await store.update(path, (t) => void (findPerson(t, "ann")!.death = "1970"));
  const note = vault.files.get(notePath)!;
  assert.match(note, /died: "1970"/);
  assert.match(note, /tags:\n\s+- royal/);
  assert.match(note, /Her story\./);
});

test("editing a note's properties by hand changes the tree", async () => {
  const { vault, store, path } = await family();
  await store.createPersonNote(path, "ann");
  const notePath = "Family Trees/People/Ann.md";
  vault.files.set(notePath, vault.files.get(notePath)!.replace("name: Ann", "name: Anne Boleyn"));
  assert.equal(findPerson(await store.read(path), "ann")!.name, "Anne Boleyn");
});

test("an existing linked note becomes the person note and keeps its text and properties", async () => {
  const { vault, store, path } = await family();
  vault.files.set("Notes/Ann B.md", "---\ntags: [royal]\noccupation: queen\n---\n\nWritten before.\n");
  await store.update(path, (t) => void (findPerson(t, "ann")!.note = "Notes/Ann B"));
  const result = await store.createPersonNote(path, "ann");
  assert.equal(result.path, "Notes/Ann B.md");
  const note = vault.files.get("Notes/Ann B.md")!;
  assert.match(note, /family-tree-id: ann/);
  assert.match(note, /tags:\n\s+- royal/);
  assert.match(note, /Written before\./);
  assert.equal(findPerson(await store.read(path), "ann")!.occupation, "queen");
  assert.equal(vault.files.has("Family Trees/People/Ann.md"), false);
});

test("a new note never replaces another file", async () => {
  const { vault, store, path } = await family();
  vault.files.set("Family Trees/People/Ann.md", "someone else");
  const result = await store.createPersonNote(path, "ann");
  assert.equal(result.path, "Family Trees/People/Ann 2.md");
  assert.equal(vault.files.get("Family Trees/People/Ann.md"), "someone else");
});

test("undo after Create note puts the person back in the tree and removes the new note", async () => {
  const { vault, store, path } = await family();
  const before = vault.files.get(path);
  await store.createPersonNote(path, "ann");
  assert.equal(await store.applyHistory(path, "undo"), "done");
  assert.equal(vault.files.get(path), before);
  assert.equal(vault.files.has("Family Trees/People/Ann.md"), false);
  assert.equal(await store.applyHistory(path, "redo"), "done");
  assert.match(vault.files.get("Family Trees/People/Ann.md")!, /family-tree-id: ann/);
});

test("undo never overwrites a person note edited by hand", async () => {
  const { vault, store, path } = await family();
  await store.createPersonNote(path, "ann");
  await store.update(path, (t) => void (findPerson(t, "ann")!.death = "1970"));
  vault.files.set("Family Trees/People/Ann.md", "edited by hand");
  const treeText = vault.files.get(path);
  assert.equal(await store.applyHistory(path, "undo"), "changed");
  assert.equal(vault.files.get("Family Trees/People/Ann.md"), "edited by hand");
  assert.equal(vault.files.get(path), treeText);
});

// ---------------------------------------------------------------- deleted person notes

const ANN_NOTE = "Family Trees/People/Ann.md";
const ANN_LINK = "Family Trees/People/Ann";

/** Ann in her own note, which was then deleted outside Chronicle. */
async function deletedNote() {
  const { vault, store, path } = await family();
  await store.createPersonNote(path, "ann");
  await store.read(path);
  const saved = vault.files.get(ANN_NOTE)!;
  vault.files.delete(ANN_NOTE);
  return { vault, store, path, saved };
}

test("a deleted person note hides the card but leaves relatives pointing at it", async () => {
  const { store, path } = await deletedNote();
  const tree = await store.read(path);
  assert.equal(findPerson(tree, "ann"), undefined);
  assert.deepEqual(tree.unloadedNotes, [ANN_LINK]);
  assert.deepEqual(findPerson(tree, "ben")!.parents, [ANN_LINK]);
});

test("a deleted person note can be restored as it was, and relatives link to it again", async () => {
  const { vault, store, path, saved } = await deletedNote();
  const restored = await store.restoreNote(path, ANN_LINK, "");
  assert.equal(restored, ANN_NOTE);
  assert.equal(vault.files.get(ANN_NOTE), saved);
  const tree = await store.read(path);
  assert.equal(findPerson(tree, "ann")!.birth, "1900");
  assert.deepEqual(findPerson(tree, "ben")!.parents, ["ann"]);
  assert.equal(tree.unloadedNotes, undefined);
});

test("a note deleted before Chronicle saw it is restored as a new note named after the link", async () => {
  const { vault, path } = await deletedNote();
  const fresh = new TreeStore(fakeApp(vault), () => "Family Trees");
  assert.equal(await fresh.restoreNote(path, ANN_LINK, ""), ANN_NOTE);
  assert.match(vault.files.get(ANN_NOTE)!, /family-tree-id: ann/);
  assert.match(vault.files.get(ANN_NOTE)!, /name: Ann/);
  const tree = await fresh.read(path);
  assert.deepEqual(findPerson(tree, "ben")!.parents, ["ann"]);
});

test("restoring never replaces a file that is there again", async () => {
  const { vault, store, path } = await deletedNote();
  vault.files.set(ANN_NOTE, "someone else");
  await assert.rejects(store.restoreNote(path, ANN_LINK, ""), /already exists/);
  assert.equal(vault.files.get(ANN_NOTE), "someone else");
});

test("a missing person can be removed from the tree and from every relative's links", async () => {
  const { vault, store, path } = await deletedNote();
  await store.removeMissingNote(path, ANN_LINK);
  const text = vault.files.get(path)!;
  assert.doesNotMatch(text, /People\/Ann/);
  const tree = await store.read(path);
  assert.deepEqual(findPerson(tree, "ben")!.parents, []);
  assert.equal(tree.unloadedNotes, undefined);
  assert.equal(tree.warnings?.length ?? 0, 0);
});

test("removing a missing person keeps other missing people and unrelated links", async () => {
  const { vault, store, path } = await deletedNote();
  await store.update(path, (t) => {
    addPerson(t, createPerson({ name: "Cy" }));
    addParent(t, "ben", "cy");
  });
  await store.createPersonNote(path, "ben");
  await store.read(path);
  vault.files.delete("Family Trees/People/Ben.md");
  await store.removeMissingNote(path, ANN_LINK);
  const tree = await store.read(path);
  assert.deepEqual(tree.unloadedNotes, ["Family Trees/People/Ben"]);
  assert.ok(findPerson(tree, "cy"));
});

test("notes that undo removes are known to be removed by Chronicle", async () => {
  const { store, path } = await family();
  await store.createPersonNote(path, "ann");
  await store.applyHistory(path, "undo");
  assert.equal(store.takeOwnDelete(ANN_NOTE), true);
  assert.equal(store.takeOwnDelete(ANN_NOTE), false, "only once");
});

test("Create note moves custom field values into the note's properties", async () => {
  const { vault, store, path } = await family();
  await store.update(path, (t) => void (findPerson(t, "ann")!.extra = ["- Eye color: Blue", "- favourite food: soup"]));
  await store.createPersonNote(path, "ann", "", ["Eye color"]);
  const note = vault.files.get("Family Trees/People/Ann.md")!;
  assert.match(note, /^Eye color: Blue$/m);
  assert.doesNotMatch(note, /- Eye color/);
  assert.match(note, /- favourite food: soup/, "other hand-written lines stay in the text");
});

test("Create note also moves values of the tree's own fields", async () => {
  const { vault, store, path } = await family();
  await store.update(path, (t) => {
    t.meta = { "custom-fields": [{ name: "Clan", type: "text", tab: "more" }] };
    findPerson(t, "ann")!.extra = ["- Clan: Fraser"];
  });
  await store.createPersonNote(path, "ann");
  assert.match(vault.files.get("Family Trees/People/Ann.md")!, /^Clan: Fraser$/m);
});
