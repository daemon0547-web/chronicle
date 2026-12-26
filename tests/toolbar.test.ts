import assert from "node:assert/strict";
import { test } from "node:test";
import { DEFAULT_TOOLBAR_ITEMS, moveToolbarItem, readToolbarItems, TOOLBAR_ITEMS, toolbarItemLabel } from "../src/toolbar";

test("by default every toolbar item is shown, in the order the toolbar always had", () => {
  assert.deepEqual(DEFAULT_TOOLBAR_ITEMS, TOOLBAR_ITEMS.map((i) => i.id));
  assert.deepEqual(DEFAULT_TOOLBAR_ITEMS.slice(0, 4), ["undo", "redo", "fit", "search"]);
  assert.equal(new Set(DEFAULT_TOOLBAR_ITEMS).size, DEFAULT_TOOLBAR_ITEMS.length);
});

test("every item has a readable label", () => {
  for (const { id } of TOOLBAR_ITEMS) assert.ok(toolbarItemLabel(id).length > 0);
});

test("settings saved before this option existed show everything", () => {
  assert.deepEqual(readToolbarItems(undefined), DEFAULT_TOOLBAR_ITEMS);
  assert.deepEqual(readToolbarItems("fit"), DEFAULT_TOOLBAR_ITEMS);
});

test("a saved list keeps its order, and drops unknown and repeated items", () => {
  assert.deepEqual(readToolbarItems(["search", "bogus", "fit", "search", 3]), ["search", "fit"]);
});

test("hiding every item is allowed", () => {
  assert.deepEqual(readToolbarItems([]), []);
});

test("an item moves one place up or down, and stops at the ends", () => {
  const items = ["fit", "search", "groups"];
  assert.deepEqual(moveToolbarItem(items, "search", -1), ["search", "fit", "groups"]);
  assert.deepEqual(moveToolbarItem(items, "search", 1), ["fit", "groups", "search"]);
  assert.deepEqual(moveToolbarItem(items, "fit", -1), items);
  assert.deepEqual(moveToolbarItem(items, "groups", 1), items);
  assert.deepEqual(moveToolbarItem(items, "missing", 1), items);
  assert.deepEqual(items, ["fit", "search", "groups"], "the original list is not changed");
});
