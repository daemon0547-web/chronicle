import assert from "node:assert/strict";
import { test } from "node:test";
import { treeStats } from "../src/stats";
import { addParent, addPerson, addSpouse, createPerson } from "../src/service";
import { emptyTree } from "../src/types";

function family() {
  const tree = emptyTree();
  const add = (data: Parameters<typeof createPerson>[0]) => addPerson(tree, createPerson(data));
  add({ id: "gp", name: "Gus Smith", birth: "1900", death: "1970", image: "gus.png" });
  add({ id: "gm", name: "Gwen Brown", birth: "1905", death: "1990" });
  add({ id: "dad", name: "Dan Smith", birth: "1930", death: "2000", note: "[[Dan]]" });
  add({ id: "me", name: "Max Smith", birth: "12/05/1960" });
  add({ id: "kid", name: "Kim Smith", birth: "1990" });
  add({ id: "lone", name: "Madonna" });
  addParent(tree, "dad", "gp");
  addParent(tree, "dad", "gm");
  addParent(tree, "me", "dad");
  addParent(tree, "kid", "me");
  addSpouse(tree, "gp", "gm");
  return tree.people;
}

test("counts people, living and deceased", () => {
  const stats = treeStats(family());
  assert.equal(stats.people, 6);
  assert.equal(stats.deceased, 3);
  assert.equal(stats.living, 3);
});

test("counts generations as the longest line of parents, and each couple once", () => {
  const stats = treeStats(family());
  assert.equal(stats.generations, 4);
  assert.equal(stats.couples, 1);
});

test("earliest and latest birth years, and the average lifespan of those with both dates", () => {
  const stats = treeStats(family());
  assert.equal(stats.earliestBirth, 1900);
  assert.equal(stats.latestBirth, 1990);
  // 70, 85 and 70 years
  assert.equal(stats.averageLifespan, 75);
});

test("surnames shared by two or more people, most common first", () => {
  assert.deepEqual(treeStats(family()).topSurnames, [{ name: "Smith", count: 4 }]);
});

test("photos and linked notes", () => {
  const stats = treeStats(family());
  assert.equal(stats.withPhoto, 1);
  assert.equal(stats.withNote, 1);
});

test("people from another tree are not counted", () => {
  const people = family();
  const guest = createPerson({ id: "guest", name: "Guest Smith", birth: "1800" });
  guest.guest = { tree: "Other.md", id: "x" };
  people.push(guest);
  const stats = treeStats(people);
  assert.equal(stats.people, 6);
  assert.equal(stats.earliestBirth, 1900);
});

test("an empty tree gives zeros and no years", () => {
  assert.deepEqual(treeStats([]), {
    people: 0,
    living: 0,
    deceased: 0,
    couples: 0,
    generations: 0,
    earliestBirth: undefined,
    latestBirth: undefined,
    averageLifespan: undefined,
    topSurnames: [],
    withPhoto: 0,
    withNote: 0,
  });
});
