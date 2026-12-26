import assert from "node:assert/strict";
import { test } from "node:test";
import { TABS } from "../src/fields";
import { DEFAULT_TAB_ORDER, moveTab, readTabOrder, tabsInOrder } from "../src/formTabs";

test("by default the form's tabs are in the order they always had", () => {
  assert.deepEqual(DEFAULT_TAB_ORDER, TABS.map(([id]) => id));
  assert.deepEqual(DEFAULT_TAB_ORDER.slice(0, 3), ["basics", "more", "background"]);
  assert.deepEqual(readTabOrder(undefined), DEFAULT_TAB_ORDER);
  assert.deepEqual(readTabOrder("basics"), DEFAULT_TAB_ORDER);
});

test("a saved order is kept, and tabs it leaves out follow it in their usual order", () => {
  const order = readTabOrder(["card", "basics"]);
  assert.deepEqual(order.slice(0, 2), ["card", "basics"]);
  assert.equal(order.length, TABS.length);
  assert.deepEqual(order.slice(2), DEFAULT_TAB_ORDER.filter((id) => id !== "card" && id !== "basics"));
});

test("unknown and repeated entries in a saved order are ignored", () => {
  const order = readTabOrder(["files", "nowhere", 7, "files", "basics"]);
  assert.deepEqual(order.slice(0, 2), ["files", "basics"]);
  assert.equal(new Set(order).size, TABS.length);
});

test("tabs come out with their labels, in the chosen order", () => {
  const tabs = tabsInOrder(["card", ...DEFAULT_TAB_ORDER.filter((id) => id !== "card")]);
  assert.deepEqual(tabs[0], ["card", "Card"]);
  assert.equal(tabs.length, TABS.length);
});

test("a tab moves one place, and stops at the ends", () => {
  assert.deepEqual(moveTab(DEFAULT_TAB_ORDER, "more", -1).slice(0, 2), ["more", "basics"]);
  assert.deepEqual(moveTab(DEFAULT_TAB_ORDER, "basics", -1), DEFAULT_TAB_ORDER);
  assert.deepEqual(moveTab(DEFAULT_TAB_ORDER, "card", 1), DEFAULT_TAB_ORDER);
});
