import assert from "node:assert/strict";
import { test } from "node:test";
import { oneAtATime } from "../src/oneAtATime";

const tick = () => new Promise((r) => setTimeout(r, 0));

test("calls made while a run is going on become one more run after it", async () => {
  let runs = 0;
  let release!: () => void;
  const redraw = oneAtATime(async () => {
    runs++;
    if (runs === 1) await new Promise<void>((r) => (release = r));
  });
  const first = redraw();
  await tick();
  const later = [redraw(), redraw(), redraw()];
  release();
  await Promise.all([first, ...later]);
  assert.equal(runs, 2);
});

test("runs never overlap, so an older run cannot finish last", async () => {
  let active = 0;
  let most = 0;
  const redraw = oneAtATime(async () => {
    active++;
    most = Math.max(most, active);
    await tick();
    active--;
  });
  await Promise.all([redraw(), redraw(), redraw()]);
  assert.equal(most, 1);
});

test("a call after the last run has finished starts a new run", async () => {
  let runs = 0;
  const redraw = oneAtATime(async () => void runs++);
  await redraw();
  await redraw();
  assert.equal(runs, 2);
});
