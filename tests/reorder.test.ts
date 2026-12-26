import assert from "node:assert/strict";
import { test } from "node:test";
import { moveToIndex } from "../src/reorder";

test("an item can jump straight to the top, the bottom or the middle", () => {
  const list = ["a", "b", "c", "d", "e"];
  assert.deepEqual(moveToIndex(list, "e", 0), ["e", "a", "b", "c", "d"]);
  assert.deepEqual(moveToIndex(list, "a", 4), ["b", "c", "d", "e", "a"]);
  assert.deepEqual(moveToIndex(list, "d", 1), ["a", "d", "b", "c", "e"]);
  assert.deepEqual(moveToIndex(list, "b", 2), ["a", "c", "b", "d", "e"]);
});

test("the item ends up exactly at the asked position", () => {
  const list = ["a", "b", "c", "d"];
  for (const item of list) for (let to = 0; to < list.length; to++) assert.equal(moveToIndex(list, item, to)[to], item);
});

test("a position past the ends is clamped, a missing item changes nothing, and the original is untouched", () => {
  const list = ["a", "b", "c"];
  assert.deepEqual(moveToIndex(list, "b", -5), ["b", "a", "c"]);
  assert.deepEqual(moveToIndex(list, "b", 99), ["a", "c", "b"]);
  assert.deepEqual(moveToIndex(list, "z", 0), list);
  assert.deepEqual(moveToIndex(list, "a", 0), list);
  assert.deepEqual(list, ["a", "b", "c"]);
});
