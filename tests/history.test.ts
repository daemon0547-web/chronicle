import assert from "node:assert/strict";
import { test } from "node:test";
import { FileChange, TreeHistory } from "../src/history";

/** Plays a step on an in-memory set of files, the way the store does. */
function step(h: TreeHistory, key: string, direction: "undo" | "redo", files: Map<string, string>): "done" | "nothing" | "changed" {
  const changes = h.next(key, direction);
  if (!changes) return "nothing";
  if (changes.some((c) => (files.get(c.path) ?? null) !== c.expected)) {
    h.forget(key);
    return "changed";
  }
  for (const c of changes) {
    if (c.target === null) files.delete(c.path);
    else files.set(c.path, c.target);
  }
  h.done(key, direction);
  return "done";
}
const one = (path: string, before: string | null, after: string | null): FileChange[] => [{ path, before, after }];

test("undo steps back through saved versions and redo steps forward again", () => {
  const h = new TreeHistory();
  const files = new Map([["t.md", "v3"]]);
  h.record("t.md", one("t.md", "v1", "v2"));
  h.record("t.md", one("t.md", "v2", "v3"));
  assert.equal(h.canUndo("t.md"), true);
  assert.equal(h.canRedo("t.md"), false);
  assert.equal(step(h, "t.md", "undo", files), "done");
  assert.equal(files.get("t.md"), "v2");
  assert.equal(step(h, "t.md", "undo", files), "done");
  assert.equal(files.get("t.md"), "v1");
  assert.equal(h.canUndo("t.md"), false);
  assert.equal(step(h, "t.md", "undo", files), "nothing");
  step(h, "t.md", "redo", files);
  step(h, "t.md", "redo", files);
  assert.equal(files.get("t.md"), "v3");
  assert.equal(h.canRedo("t.md"), false);
});

test("one step can change several files, and undoing a new file removes it", () => {
  const h = new TreeHistory();
  const files = new Map([["t.md", "tree 2"], ["People/Ann.md", "ann"]]);
  h.record("t.md", [{ path: "t.md", before: "tree 1", after: "tree 2" }, { path: "People/Ann.md", before: null, after: "ann" }]);
  assert.equal(step(h, "t.md", "undo", files), "done");
  assert.deepEqual([...files], [["t.md", "tree 1"]]);
  assert.equal(step(h, "t.md", "redo", files), "done");
  assert.equal(files.get("People/Ann.md"), "ann");
});

test("a new change after undo drops the redo steps", () => {
  const h = new TreeHistory();
  const files = new Map([["t.md", "v2"]]);
  h.record("t.md", one("t.md", "v1", "v2"));
  step(h, "t.md", "undo", files);
  h.record("t.md", one("t.md", "v1", "other"));
  assert.equal(h.canRedo("t.md"), false);
});

test("each tree has its own history, and saving without a change records nothing", () => {
  const h = new TreeHistory();
  h.record("a.md", one("a.md", "a1", "a2"));
  h.record("b.md", one("b.md", "b1", "b1"));
  assert.equal(h.canUndo("b.md"), false);
  assert.equal(h.canUndo("a.md"), true);
});

test("a file changed by hand since the last save is never overwritten by undo", () => {
  const h = new TreeHistory();
  const files = new Map([["t.md", "tree 2"], ["People/Ann.md", "edited by hand"]]);
  h.record("t.md", [{ path: "t.md", before: "tree 1", after: "tree 2" }, { path: "People/Ann.md", before: "ann 1", after: "ann 2" }]);
  assert.equal(step(h, "t.md", "undo", files), "changed");
  assert.equal(files.get("t.md"), "tree 2", "nothing is written when any file differs");
  assert.equal(h.canUndo("t.md"), false, "the old steps no longer fit the notes");
});

test("the history follows a renamed tree and keeps a limited number of steps", () => {
  const h = new TreeHistory(3);
  for (let i = 0; i < 5; i++) h.record("old.md", one("old.md", `v${i}`, `v${i + 1}`));
  h.rename("old.md", "new.md");
  assert.equal(h.canUndo("old.md"), false);
  const files = new Map([["old.md", "v5"]]); // the steps still name the file they changed
  for (const expected of ["v4", "v3", "v2"]) {
    assert.equal(step(h, "new.md", "undo", files), "done");
    assert.equal(files.get("old.md"), expected);
  }
  assert.equal(step(h, "new.md", "undo", files), "nothing");
});
