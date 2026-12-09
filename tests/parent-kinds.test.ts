import assert from "node:assert/strict";
import { test } from "node:test";
import { computeLayout } from "../src/layout";
import { parseTreeMarkdown as parse, serializeTree as write } from "../src/markdown";
import { addParent, addPerson, createPerson, parentKind, removePerson, setParentLink, subtree, unlinkParent } from "../src/service";
import { emptyTree, FamilyTreeFile } from "../src/types";

const note = (body: string) => `---\nfamily-tree: 1\n---\n\n${body}`;
const get = (tree: FamilyTreeFile, id: string) => tree.people.find((p) => p.id === id)!;

function family(): FamilyTreeFile {
  const tree = emptyTree();
  for (const name of ["Anne", "Bob", "Cleo"]) addPerson(tree, createPerson({ name }));
  addParent(tree, "cleo", "anne");
  addParent(tree, "cleo", "bob");
  return tree;
}

test("adoptive and foster parents survive a save and a read", () => {
  const tree = family();
  setParentLink(tree, "cleo", "anne", "adoptive", "2001");
  setParentLink(tree, "cleo", "bob", "foster");
  const saved = write(tree);
  assert.match(saved, /- parents: \[\[#Anne\]\], \[\[#Bob\]\]/);
  assert.match(saved, /- adoptive parent: \[\[#Anne\]\], 2001/);
  assert.match(saved, /- foster parent: \[\[#Bob\]\]\n/);
  const back = parse(saved);
  assert.equal(parentKind(get(back, "cleo"), "anne"), "adoptive");
  assert.equal(get(back, "cleo").parentLinks?.find((l) => l.id === "anne")?.date, "2001");
  assert.equal(parentKind(get(back, "cleo"), "bob"), "foster");
  assert.equal(write(back), saved, "saving twice must not change the note");
});

test("a note without adoptive or foster lines is saved exactly as before", () => {
  const saved = write(family());
  assert.doesNotMatch(saved, /adoptive|foster/);
  assert.equal(parentKind(get(parse(saved), "cleo"), "anne"), "biological");
});

test("an adoptive parent written by hand is also a parent", () => {
  const tree = parse(note("## Anne\n- id: anne\n\n## Cleo\n- id: cleo\n- adoptive parent: [[#Anne]], 12 May 1990\n"));
  assert.deepEqual(get(tree, "cleo").parents, ["anne"]);
  assert.equal(get(tree, "cleo").parentLinks?.[0].date, "12 May 1990");
});

test("back to biological, unlinking or deleting removes the category", () => {
  const tree = family();
  setParentLink(tree, "cleo", "anne", "adoptive", "2001");
  setParentLink(tree, "cleo", "anne", "biological");
  assert.equal(get(tree, "cleo").parentLinks, undefined);
  setParentLink(tree, "cleo", "anne", "foster");
  unlinkParent(tree, "cleo", "anne");
  assert.equal(get(tree, "cleo").parentLinks, undefined);
  setParentLink(tree, "cleo", "bob", "foster");
  removePerson(tree, "bob");
  assert.equal(get(tree, "cleo").parentLinks, undefined);
});

test("a branch keeps only the categories of parents it shows", () => {
  const tree = family();
  setParentLink(tree, "cleo", "anne", "adoptive");
  const branch = subtree(tree, { rootId: "cleo", ancestors: 0, descendants: 0 });
  assert.equal(get(branch, "cleo").parentLinks, undefined);
});

test("the line down to an adopted or fostered child carries its category", () => {
  const tree = emptyTree();
  for (const name of ["Anne", "Cleo", "Dan"]) addPerson(tree, createPerson({ name }));
  addParent(tree, "cleo", "anne");
  addParent(tree, "dan", "anne");
  setParentLink(tree, "cleo", "anne", "adoptive");
  setParentLink(tree, "dan", "anne", "foster");
  const layout = computeLayout(tree.people, (t) => t.length * 7);
  const kinds = layout.parentPaths.map((p) => p.kind).filter(Boolean).sort();
  assert.deepEqual(kinds, ["adoptive", "foster"]);
});
