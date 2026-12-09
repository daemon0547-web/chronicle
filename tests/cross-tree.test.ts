import assert from "node:assert/strict";
import { test } from "node:test";
import { parseTreeMarkdown, serializePersonNote, serializeTree } from "../src/markdown";
import { addPerson, addSpouse, createPerson, findPerson, removePerson, unlinkParent, unlinkSpouse } from "../src/service";
import { TreeStore } from "../src/store";
import { fakeApp, FakeVault } from "./obsidian-stub";
import { emptyTree, FamilyTreeFile } from "../src/types";

const A = "---\nfamily-tree: 1\n---\n\n## Ann\n- id: ann\n- parents: [[Family Trees/B#Ben]]\n\n## Ben\n- id: ben\n";

// ---------------------------------------------------------------- reading and writing

test("a link to a person in another tree is kept as written, not matched to someone here", () => {
  const foreign = (ref: string) => ref.startsWith("Family Trees/B");
  const tree = parseTreeMarkdown(A, [], { isForeign: foreign });
  assert.deepEqual(findPerson(tree, "ann")!.parents, ["Family Trees/B#Ben"]);
  assert.deepEqual(tree.warnings ?? [], []);
});

test("without knowing other trees, reading works as before", () => {
  assert.deepEqual(findPerson(parseTreeMarkdown(A), "ann")!.parents, ["ben"]);
});

test("guests are never written, and links to them keep the other tree's address", () => {
  const tree = emptyTree();
  addPerson(tree, createPerson({ name: "Ann" }));
  const guest = createPerson({ name: "Ben", id: "Family Trees/B#Ben" });
  guest.guest = { tree: "Family Trees/B.md", id: "ben" };
  tree.people.push(guest);
  const ann = findPerson(tree, "ann")!;
  ann.parents = [guest.id];
  ann.spouses = [{ id: guest.id, status: "married" }];
  guest.spouses = [{ id: "ann", status: "married" }];

  const text = serializeTree(tree);
  assert.doesNotMatch(text, /^## Ben/m, "the guest is not a person of this tree");
  assert.match(text, /^- parents: \[\[Family Trees\/B#Ben\]\]$/m);
  assert.match(text, /^- spouse: \[\[Family Trees\/B#Ben\]\], married$/m);

  ann.file = "People/Ann.md";
  const note = serializePersonNote(tree, ann);
  assert.match(note, /parents:\n\s+- "\[\[Family Trees\/B#Ben\]\]"/);
});

test("a spouse entry that only mirrors a guest's line is not written here", () => {
  const tree = emptyTree();
  addPerson(tree, createPerson({ name: "Ann" }));
  const guest = Object.assign(createPerson({ name: "Ben", id: "Family Trees/B#Ben" }), { guest: { tree: "Family Trees/B.md", id: "ben" } });
  tree.people.push(guest);
  findPerson(tree, "ann")!.spouses = [{ id: guest.id, status: "married", linked: true }];
  assert.doesNotMatch(serializeTree(tree), /spouse/);
});

// ---------------------------------------------------------------- two trees in one vault

const A_PATH = "Family Trees/A.md";
const B_PATH = "Family Trees/B.md";

/** Tree A with Ann, tree B with Ben and Cy. */
async function twoTrees() {
  const vault = new FakeVault();
  const store = new TreeStore(fakeApp(vault), () => "Family Trees");
  await store.create("A");
  await store.create("B");
  await store.update(A_PATH, (t) => addPerson(t, createPerson({ name: "Ann", birth: "1900" })));
  await store.update(B_PATH, (t) => {
    addPerson(t, createPerson({ name: "Ben" }));
    addPerson(t, createPerson({ name: "Cy" }));
  });
  return { vault, store };
}
const guestIn = (tree: FamilyTreeFile, treePath: string, id: string) => tree.people.find((p) => p.guest?.tree === treePath && p.guest.id === id);

test("linking a parent from another tree writes the link once, and both trees list each other", async () => {
  const { vault, store } = await twoTrees();
  await store.linkAcross(A_PATH, "ann", "parent", B_PATH, "ben");
  const a = vault.files.get(A_PATH)!;
  const b = vault.files.get(B_PATH)!;
  assert.match(a, /^- parents: \[\[Family Trees\/B#Ben\]\]$/m);
  assert.match(a, /linked-trees:\n\s+- "\[\[Family Trees\/B\]\]"/);
  assert.match(b, /linked-trees:\n\s+- "\[\[Family Trees\/A\]\]"/);
  assert.doesNotMatch(b, /Ann/, "the relation is written only where it is held");
});

test("each tree shows the other's person as a guest, with the relation", async () => {
  const { store } = await twoTrees();
  await store.linkAcross(A_PATH, "ann", "parent", B_PATH, "ben");

  const a = await store.read(A_PATH);
  const ben = guestIn(a, B_PATH, "ben")!;
  assert.ok(ben, "Ben is a guest in A");
  assert.equal(ben.name, "Ben");
  assert.deepEqual(findPerson(a, "ann")!.parents, [ben.id]);
  assert.equal(guestIn(a, B_PATH, "cy"), undefined, "only linked people come along");

  const b = await store.read(B_PATH);
  const ann = guestIn(b, A_PATH, "ann")!;
  assert.ok(ann, "Ann is a guest in B");
  assert.equal(ann.birth, "1900");
  assert.deepEqual(ann.parents, ["ben"], "B shows Ann as Ben's child");
  assert.equal(b.people.filter((p) => p.guest).length, 1);
});

test("a child from another tree is written in the child's tree", async () => {
  const { vault, store } = await twoTrees();
  await store.linkAcross(A_PATH, "ann", "child", B_PATH, "cy");
  assert.match(vault.files.get(B_PATH)!, /^- parents: \[\[Family Trees\/A#Ann\]\]$/m);
  assert.doesNotMatch(vault.files.get(A_PATH)!, /- parents:/);
  const a = await store.read(A_PATH);
  assert.deepEqual(guestIn(a, B_PATH, "cy")!.parents, ["ann"]);
});

test("a spouse from another tree shows on both sides", async () => {
  const { store } = await twoTrees();
  await store.linkAcross(A_PATH, "ann", "spouse", B_PATH, "ben");
  const a = await store.read(A_PATH);
  const benInA = guestIn(a, B_PATH, "ben")!;
  assert.deepEqual(findPerson(a, "ann")!.spouses.map((s) => s.id), [benInA.id]);
  assert.deepEqual(benInA.spouses.map((s) => s.id), ["ann"]);
  const b = await store.read(B_PATH);
  const annInB = guestIn(b, A_PATH, "ann")!;
  assert.deepEqual(findPerson(b, "ben")!.spouses.map((s) => s.id), [annInB.id]);
});

test("unlinking from the other tree changes the tree that holds the relation", async () => {
  const { vault, store } = await twoTrees();
  await store.linkAcross(A_PATH, "ann", "parent", B_PATH, "ben");
  await store.update(B_PATH, (b) => unlinkParent(b, guestIn(b, A_PATH, "ann")!.id, "ben"));
  assert.doesNotMatch(vault.files.get(A_PATH)!, /- parents:/);
  assert.equal(guestIn(await store.read(B_PATH), A_PATH, "ann"), undefined, "no relation, no guest");
});

test("unlinking a spouse from either side removes it from both trees", async () => {
  const { vault, store } = await twoTrees();
  await store.linkAcross(A_PATH, "ann", "spouse", B_PATH, "ben");
  await store.update(B_PATH, (b) => unlinkSpouse(b, "ben", guestIn(b, A_PATH, "ann")!.id));
  assert.doesNotMatch(vault.files.get(A_PATH)!, /spouse/);
  assert.doesNotMatch(vault.files.get(B_PATH)!, /spouse/);
});

test("saving a tree never writes its guests, and leaves the other tree alone", async () => {
  const { vault, store } = await twoTrees();
  await store.linkAcross(A_PATH, "ann", "parent", B_PATH, "ben");
  const before = { a: vault.files.get(A_PATH), b: vault.files.get(B_PATH) };
  await store.update(A_PATH, () => {});
  await store.update(B_PATH, () => {});
  assert.equal(vault.files.get(A_PATH), before.a);
  assert.equal(vault.files.get(B_PATH), before.b);
});

test("a person with their own note is linked through the note", async () => {
  const { vault, store } = await twoTrees();
  await store.createPersonNote(B_PATH, "ben");
  await store.linkAcross(A_PATH, "ann", "parent", B_PATH, "ben");
  assert.match(vault.files.get(A_PATH)!, /^- parents: \[\[Family Trees\/People\/Ben\]\]$/m);
  const a = await store.read(A_PATH);
  assert.equal(guestIn(a, B_PATH, "ben")!.name, "Ben");
  const b = await store.read(B_PATH);
  assert.deepEqual(guestIn(b, A_PATH, "ann")!.parents, ["ben"]);
});

test("a renamed guest is still found, and the link follows the new name on the next save", async () => {
  const { vault, store } = await twoTrees();
  await store.linkAcross(A_PATH, "ann", "parent", B_PATH, "ben");
  await store.update(B_PATH, (b) => void (findPerson(b, "ben")!.name = "Benjamin"));
  const a = await store.read(A_PATH);
  assert.equal(guestIn(a, B_PATH, "ben")!.name, "Benjamin");
  await store.update(A_PATH, () => {});
  assert.match(vault.files.get(A_PATH)!, /^- parents: \[\[Family Trees\/B#Benjamin\]\]$/m);
});

test("links into a tree that is not listed as linked are left alone", async () => {
  const { vault, store } = await twoTrees();
  vault.files.set(A_PATH, vault.files.get(A_PATH)!.replace("- id: ann", "- id: ann\n- parents: [[Family Trees/B#Ben]]"));
  const a = await store.read(A_PATH);
  assert.equal(a.people.filter((p) => p.guest).length, 0);
});

test("a tree saved on its own keeps its links into another tree as links", () => {
  const tree = parseTreeMarkdown(A, [], { isForeign: (ref) => ref.startsWith("Family Trees/B") });
  assert.match(serializeTree(tree), /^- parents: \[\[Family Trees\/B#Ben\]\]$/m);
});

test("each tree knows which trees it is linked with, so both can redraw", async () => {
  const { store } = await twoTrees();
  await store.linkAcross(A_PATH, "ann", "parent", B_PATH, "ben");
  await store.read(A_PATH);
  assert.deepEqual(store.linkedTo(A_PATH), [B_PATH]);
  assert.deepEqual(store.linkedTo(B_PATH), [A_PATH]);
});

// ---------------------------------------------------------------- found by review: the other tree is never damaged

test("a second parent from the same tree keeps the first one", async () => {
  const { vault, store } = await twoTrees();
  await store.update(A_PATH, (t) => addPerson(t, createPerson({ name: "Al" })));
  // added from A, so A writes them into B
  await store.linkAcross(A_PATH, "ann", "child", B_PATH, "ben");
  await store.linkAcross(A_PATH, "al", "child", B_PATH, "ben");
  assert.match(vault.files.get(B_PATH)!, /^- parents: \[\[Family Trees\/A#Ann\]\], \[\[Family Trees\/A#Al\]\]$/m);
});

test("adding a spouse to a guest keeps the guest's other links into this tree", async () => {
  const { vault, store } = await twoTrees();
  await store.update(A_PATH, (t) => addPerson(t, createPerson({ name: "Amy" })));
  await store.linkAcross(B_PATH, "ben", "parent", A_PATH, "ann");
  await store.update(A_PATH, (a) => addSpouse(a, "amy", guestIn(a, B_PATH, "ben")!.id));
  const b = vault.files.get(B_PATH)!;
  assert.match(b, /^- parents: \[\[Family Trees\/A#Ann\]\]$/m);
  assert.match(b, /^- spouse: \[\[Family Trees\/A#Amy\]\], married$/m);
});

test("deleting a person removes the other tree's link to them", async () => {
  const { vault, store } = await twoTrees();
  await store.linkAcross(B_PATH, "ben", "parent", A_PATH, "ann");
  await store.update(A_PATH, (a) => removePerson(a, "ann"));
  assert.doesNotMatch(vault.files.get(B_PATH)!, /Family Trees\/A#Ann/);
});

test("renaming a person updates the other tree's link to them", async () => {
  const { vault, store } = await twoTrees();
  await store.linkAcross(B_PATH, "ben", "parent", A_PATH, "ann");
  await store.update(A_PATH, (a) => void (findPerson(a, "ann")!.name = "Anna"));
  assert.match(vault.files.get(B_PATH)!, /^- parents: \[\[Family Trees\/A#Anna\]\]$/m);
});

test("a change written into the other tree never loses that tree's own change made at the same time", async () => {
  const { vault, store } = await twoTrees();
  await store.update(A_PATH, (t) => addPerson(t, createPerson({ name: "Amy" })));
  await store.linkAcross(A_PATH, "ann", "parent", B_PATH, "ben");
  await Promise.all([
    store.update(B_PATH, (b) => addPerson(b, createPerson({ name: "Dee" }))),
    store.update(A_PATH, (a) => addSpouse(a, "amy", guestIn(a, B_PATH, "ben")!.id)),
  ]);
  const b = vault.files.get(B_PATH)!;
  assert.match(b, /^## Dee$/m);
  assert.match(b, /^- spouse: \[\[Family Trees\/A#Amy\]\], married$/m);
});

// ---------------------------------------------------------------- writing into another tree is guarded and backed up

const BACKUPS = ".obsidian/plugins/chronicle/backups";
const backupsOf = (vault: any) => [...vault.adapter.files.keys()].filter((f: string) => f.startsWith(`${BACKUPS}/`));

test("before writing into a linked tree, a copy of its old text is kept", async () => {
  const { vault, store } = await twoTrees();
  const original = vault.files.get(B_PATH)!;
  await store.linkAcross(A_PATH, "ann", "child", B_PATH, "ben");
  const copies = backupsOf(vault).map((f: string) => JSON.parse(vault.adapter.files.get(f)));
  assert.ok(copies.length > 0);
  assert.ok(copies.every((c: any) => c.tree === B_PATH));
  assert.ok(copies.some((c: any) => c.files.some((f: any) => f.path === B_PATH && f.text === original)));
});

test("a write into a linked tree that changes anything else is undone and reported", async () => {
  const { vault, store } = await twoTrees();
  const original = vault.files.get(B_PATH)!;
  const failures: string[] = [];
  store.onLinkedWriteFailed = (path: string) => failures.push(path);
  // a bug that damages another person while the relation is written
  const write = store.write.bind(store);
  store.write = async (path: string, tree: any) => {
    await write(path, tree);
    if (path === B_PATH) vault.files.set(B_PATH, vault.files.get(B_PATH)!.replace("## Cy", "## Cyrus"));
  };
  await store.linkAcross(A_PATH, "ann", "child", B_PATH, "ben");
  assert.equal(vault.files.get(B_PATH), original);
  assert.ok(failures.length > 0 && failures.every((f) => f === B_PATH));
});

test("only the newest backups of a tree are kept", async () => {
  const { vault, store } = await twoTrees();
  // Ann is Ben's parent: that line lives in B, so each change here writes into B
  await store.linkAcross(A_PATH, "ann", "child", B_PATH, "ben");
  for (let i = 0; i < 12; i++) {
    await store.update(A_PATH, (a) => unlinkParent(a, guestIn(a, B_PATH, "ben")!.id, "ann"));
    // unlinked, Ben is no longer shown in A, so he is linked again from scratch
    await store.linkAcross(A_PATH, "ann", "child", B_PATH, "ben");
  }
  assert.equal(backupsOf(vault).length, 20);
});
