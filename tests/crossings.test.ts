import assert from "node:assert/strict";
import { test } from "node:test";
import { reduceCrossings } from "../src/crossings";

interface U {
  name: string;
  gen: number;
  x: number;
  born?: number;
  side?: number;
}
const unit = (name: string, gen: number, extra: Partial<U> = {}): U => ({ name, gen, x: 0, ...extra });
const names = (row: U[]) => row.map((u) => u.name).join("");
const rules = (all: U[]) => ({
  sideOf: (u: U) => u.side,
  bornOf: (u: U) => u.born,
  siblingsOf: (u: U) => all.filter((v) => v !== u && v.gen === u.gen),
});
const run = (rows: Map<number, U[]>, links: [U, U][], siblingsOf?: (u: U) => U[]) => {
  const all = rules([...rows.values()].flat());
  reduceCrossings(rows, [...rows.keys()].sort((a, b) => a - b), links, siblingsOf ? { ...all, siblingsOf } : all, () => {});
};
/** Pairs of lines between the same two rows that cross. */
const crossings = (rows: Map<number, U[]>, links: [U, U][]) => {
  const at = (u: U) => rows.get(u.gen)!.indexOf(u);
  let count = 0;
  for (const [i, a] of links.entries()) {
    for (const b of links.slice(i + 1)) {
      if (a[0].gen === b[0].gen && a[1].gen === b[1].gen && (at(a[0]) - at(b[0])) * (at(a[1]) - at(b[1])) < 0) count++;
    }
  }
  return count;
};

test("people change places when that removes crossing lines", () => {
  const [a, b, x, y] = [unit("a", 0), unit("b", 0), unit("x", 1), unit("y", 1)];
  const rows = new Map([[0, [a, b]], [1, [x, y]]]);
  const links: [U, U][] = [[a, y], [b, x]];
  assert.equal(crossings(rows, links), 1);
  run(rows, links);
  assert.equal(crossings(rows, links), 0);
});

test("a person moves past several others to reach their parents", () => {
  const [p, q, c1, c2, c3] = [unit("p", 0, { side: 1 }), unit("q", 0, { side: 2 }), unit("1", 1), unit("2", 1), unit("3", 1)];
  const rows = new Map([[0, [p, q]], [1, [c1, c2, c3]]]);
  // p has the child 3 and q has 1 and 2, and p and q may not change places: 3 has to go to the far left
  const links: [U, U][] = [[p, c3], [q, c1], [q, c2]];
  run(rows, links, (u) => (u === c1 ? [c2] : u === c2 ? [c1] : []));
  assert.equal(names(rows.get(1)!), "312");
  assert.equal(crossings(rows, links), 0);
});

test("people with a place in the family keep their order among themselves", () => {
  const [a, b, x, y] = [unit("a", 0, { side: 1 }), unit("b", 0, { side: 2 }), unit("x", 1, { side: 2 }), unit("y", 1, { side: 1 })];
  const rows = new Map([[0, [a, b]], [1, [y, x]]]);
  run(rows, [[a, x], [b, y]]); // turning them round would remove the crossing, but y must stay left of x
  assert.equal(names(rows.get(0)!), "ab");
  assert.equal(names(rows.get(1)!), "yx");
});

test("with no crossings to remove, brothers and sisters go in order of birth", () => {
  const [p, young, old] = [unit("p", 0), unit("young", 1, { born: 2000 }), unit("old", 1, { born: 1990 })];
  const rows = new Map([[0, [p]], [1, [young, old]]]);
  run(rows, [[p, young], [p, old]]);
  assert.equal(names(rows.get(1)!), "oldyoung");
});

test("a crossing is worth more than the order of birth", () => {
  const [a, b, young, old] = [unit("a", 0, { side: 1 }), unit("b", 0, { side: 2 }), unit("young", 1, { born: 2000 }), unit("old", 1, { born: 1990 })];
  const rows = new Map([[0, [a, b]], [1, [old, young]]]);
  // old is a's child and young is b's, so they are in birth order; but swapping them would cross the lines
  const links: [U, U][] = [[a, old], [b, young]];
  run(rows, links);
  assert.equal(names(rows.get(1)!), "oldyoung");
  // and the other way round, the crossing goes even though it puts them out of birth order
  const rows2 = new Map([[0, [a, b]], [1, [old, young]]]);
  const links2: [U, U][] = [[a, young], [b, old]];
  run(rows2, links2);
  assert.equal(crossings(rows2, links2), 0);
  assert.equal(names(rows2.get(1)!), "youngold");
});

test("the changed row is handed back to be packed, with the places it had", () => {
  const [a, b, x, y] = [unit("a", 0, { side: 1 }), unit("b", 0, { side: 2 }), unit("x", 1, { x: 10 }), unit("y", 1, { x: 90 })];
  const rows = new Map([[0, [a, b]], [1, [x, y]]]);
  const settled: [string, number[]][] = [];
  reduceCrossings(rows, [0, 1], [[a, y], [b, x]], rules([a, b, x, y]), (row, spots) => settled.push([names(row), spots]));
  assert.deepEqual(settled, [["yx", [10, 90]]]);
});

test("when crossings are equal, brothers and sisters stay next to each other", () => {
  // x has the parents p and r, y is x's sister (p's child), z is a cousin (q's child) who could stand on either side of x
  const [p, q, r] = [unit("p", 0, { side: 1 }), unit("q", 0, { side: 2 }), unit("r", 0, { side: 3 })];
  const [y, z, x] = [unit("y", 1), unit("z", 1), unit("x", 1)];
  const rows = new Map([[0, [p, q, r]], [1, [y, z, x]]]);
  const links: [U, U][] = [[p, y], [p, x], [r, x], [q, z]];
  assert.equal(crossings(rows, links), 1);
  run(rows, links, (u) => (u === x ? [y] : u === y ? [x] : []));
  assert.equal(crossings(rows, links), 1, "one crossing is left either way");
  assert.equal(names(rows.get(1)!), "yxz", "but the sisters are together");
});
