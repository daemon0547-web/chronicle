import assert from "node:assert/strict";
import { test } from "node:test";
import {
  CustomField,
  fieldNameProblem,
  fieldsFor,
  getCustomValue,
  renameCustomValues,
  setCustomValue,
  setTreeFields,
  treeFields,
} from "../src/customFields";
import { parseTreeMarkdown, serializePersonNote, serializeTree } from "../src/markdown";
import { addPerson, createPerson, findPerson } from "../src/service";
import { emptyTree, FamilyTreeFile } from "../src/types";

const eyes: CustomField = { name: "Eye color", type: "dropdown", options: ["Blue", "Brown"], tab: "physical" };
const clan: CustomField = { name: "Clan", type: "text", options: [], tab: "background" };

const reread = (tree: FamilyTreeFile) => parseTreeMarkdown(serializeTree(tree));

test("a tree's own fields are saved in its properties and read back", () => {
  const tree = emptyTree();
  setTreeFields(tree, [eyes, clan]);
  const text = serializeTree(tree);
  assert.match(text, /^custom-fields:/m);
  assert.deepEqual(treeFields(parseTreeMarkdown(text)), [eyes, clan]);
  setTreeFields(tree, []);
  assert.doesNotMatch(serializeTree(tree), /custom-fields/, "no fields, no property");
});

test("hand-written field lists are read leniently and broken entries are skipped", () => {
  const tree = emptyTree();
  tree.meta = { "custom-fields": [{ name: "Clan" }, { name: "Eye color", type: "dropdown", options: ["Blue", 3], tab: "nope" }, "junk", { type: "text" }] };
  assert.deepEqual(treeFields(tree), [
    { name: "Clan", type: "text", options: [], tab: "more" },
    { name: "Eye color", type: "dropdown", options: ["Blue", "3"], tab: "more" },
  ]);
});

test("a tree sees the presets and its own fields; its own field replaces a preset of the same name", () => {
  const tree = emptyTree();
  const local = { ...eyes, options: ["Green"] };
  setTreeFields(tree, [local]);
  assert.deepEqual(fieldsFor([clan, eyes], tree), [clan, local]);
  assert.deepEqual(fieldsFor([clan], emptyTree()), [clan]);
});

test("values of people in the tree note are plain property lines, and survive a save", () => {
  const tree = emptyTree();
  addPerson(tree, createPerson({ name: "Ann" }));
  setCustomValue(findPerson(tree, "ann")!, "Eye color", "Blue");
  setCustomValue(findPerson(tree, "ann")!, "Clan", "MacLeod");
  const text = serializeTree(tree);
  assert.match(text, /^- Eye color: Blue$/m);
  const ann = findPerson(reread(tree), "ann")!;
  assert.equal(getCustomValue(ann, "eye color"), "Blue", "names match whatever their capitals");
  assert.equal(getCustomValue(ann, "Clan"), "MacLeod");

  setCustomValue(ann, "Eye color", "Brown");
  setCustomValue(ann, "Clan", "");
  assert.equal(getCustomValue(ann, "Eye color"), "Brown");
  assert.equal(getCustomValue(ann, "Clan"), "");
  assert.deepEqual(ann.extra, ["- Eye color: Brown"]);
});

test("values of people with their own note are note properties", () => {
  const tree = emptyTree();
  addPerson(tree, createPerson({ name: "Ben" }));
  const ben = findPerson(tree, "ben")!;
  ben.file = "People/Ben.md";
  setCustomValue(ben, "Eye color", "Blue");
  assert.match(serializePersonNote(tree, ben), /^Eye color: Blue$/m);
  assert.equal(getCustomValue(ben, "eye color"), "Blue");
  setCustomValue(ben, "eye color", "");
  assert.equal(ben.noteMeta?.["Eye color"], undefined);
});

test("other hand-written lines are left alone", () => {
  const tree = parseTreeMarkdown("---\nfamily-tree: 1\n---\n\n## Ann\n- id: ann\n- favourite food: soup\n  - mostly leek\n- Clan: Fraser\n");
  const ann = findPerson(tree, "ann")!;
  setCustomValue(ann, "Clan", "MacLeod");
  assert.deepEqual(ann.extra, ["- favourite food: soup", "  - mostly leek", "- Clan: MacLeod"]);
  assert.equal(getCustomValue(ann, "favourite food"), "soup");
});

test("renaming a tree field moves its values", () => {
  const tree = emptyTree();
  addPerson(tree, createPerson({ name: "Ann" }));
  addPerson(tree, createPerson({ name: "Ben" }));
  findPerson(tree, "ben")!.file = "People/Ben.md";
  setCustomValue(findPerson(tree, "ann")!, "Clan", "Fraser");
  setCustomValue(findPerson(tree, "ben")!, "Clan", "MacLeod");
  renameCustomValues(tree, "clan", "Family clan");
  assert.equal(getCustomValue(findPerson(tree, "ann")!, "Family clan"), "Fraser");
  assert.equal(getCustomValue(findPerson(tree, "ben")!, "Family clan"), "MacLeod");
  assert.equal(getCustomValue(findPerson(tree, "ann")!, "Clan"), "");
});

test("a field name must be usable and new", () => {
  assert.equal(fieldNameProblem("Eye color", [clan]), undefined);
  assert.match(fieldNameProblem("  ", [])!, /name/i);
  assert.match(fieldNameProblem("a: b", [])!, /:/);
  assert.match(fieldNameProblem("clan", [clan])!, /already/);
  assert.match(fieldNameProblem("Occupation", [])!, /Chronicle/);
  assert.match(fieldNameProblem("born", [])!, /Chronicle/);
  assert.match(fieldNameProblem("tags", [])!, /Chronicle|used/);
});
