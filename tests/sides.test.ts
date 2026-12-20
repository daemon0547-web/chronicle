import assert from "node:assert/strict";
import { test } from "node:test";
import { computeLayout } from "../src/layout";
import { chooseAnchor } from "../src/sides";
import { Gender, Person } from "../src/types";

function person(id: string, gender: Gender, parents: string[] = [], partners: string[] = []): Person {
  return { id, name: id, gender, parents, spouses: partners.map((p) => ({ id: p, status: "married" })) };
}

/**
 * The family from the "Better Sorting for Trees" request: the reader (me) and their wife,
 * the reader's parents, the mother's parents and sister, the father's parents, and the
 * wife's parents. The ids are chosen so that sorting by id scatters the sides.
 */
function issueFamily(): Person[] {
  return [
    person("a-mgf", "M", [], ["a-mgm"]),
    person("a-mgm", "F", [], ["a-mgf"]),
    person("a-aunt", "F", ["a-mgf", "a-mgm"]),
    person("z-pgf", "M", [], ["z-pgm"]),
    person("z-pgm", "F", [], ["z-pgf"]),
    person("dad", "M", ["z-pgf", "z-pgm"], ["mom"]),
    person("mom", "F", ["a-mgf", "a-mgm"], ["dad"]),
    person("m-wf", "M", [], ["m-wm"]),
    person("m-wm", "F", [], ["m-wf"]),
    person("wife", "F", ["m-wf", "m-wm"], ["me"]),
    person("me", "M", ["dad", "mom"], ["wife"]),
  ];
}

function xs(people: Person[], anchor?: string): Map<string, number> {
  const layout = computeLayout(people, (t) => t.length * 7, undefined, false, anchor);
  return new Map(layout.nodes.map((n) => [n.person.id, n.x]));
}

test("each side of the family stays on its own side of the reader", () => {
  const x = xs(issueFamily());
  assert.ok(x.get("z-pgf")! < x.get("a-mgf")!, "father's parents left of mother's parents");
  assert.ok(x.get("mom")! < x.get("m-wf")!, "the reader's parents left of the wife's parents");
});

test("an aunt stays on her sister's side, between the parents and the in-laws", () => {
  const x = xs(issueFamily());
  assert.ok(x.get("dad")! < x.get("a-aunt")!, "aunt right of the reader's father");
  assert.ok(x.get("a-aunt")! < x.get("m-wf")!, "aunt left of the wife's parents");
});

test("the side order does not depend on how the ids sort", () => {
  const renamed = issueFamily().map((p) => ({ ...p, id: `q${p.id.length}${p.id}` }));
  const map = new Map(issueFamily().map((p, i) => [p.id, renamed[i].id]));
  const fixed = renamed.map((p, i) => ({
    ...p,
    parents: issueFamily()[i].parents.map((id) => map.get(id)!),
    spouses: issueFamily()[i].spouses.map((s) => ({ ...s, id: map.get(s.id)! })),
  }));
  const x = xs(fixed);
  assert.ok(x.get(map.get("z-pgf")!)! < x.get(map.get("a-mgf")!)!);
  assert.ok(x.get(map.get("mom")!)! < x.get(map.get("m-wf")!)!);
});

test("the anchor is the person with the most known ancestors", () => {
  const people = issueFamily();
  const anchor = chooseAnchor(people, new Map(people.map((p) => [p.id, 0])));
  assert.equal(anchor?.id, "me");
});

test("a name in the setting picks the anchor, and an unknown name is ignored", () => {
  const people = issueFamily();
  const gen = new Map(people.map((p) => [p.id, 0]));
  assert.equal(chooseAnchor(people, gen, "  MOM ")?.id, "mom");
  assert.equal(chooseAnchor(people, gen, "nobody")?.id, "me");
});

test("a tree with no family links still lays out", () => {
  const people = [person("b", "M"), person("a", "F")];
  const x = xs(people);
  assert.equal(x.size, 2);
});

test("a couple's siblings are not split by the partner's siblings, even when that breaks birth order", () => {
  const dated = (id: string, gender: Gender, birth: string, parents: string[] = [], partners: string[] = []): Person => ({
    ...person(id, gender, parents, partners),
    birth,
  });
  const people = [
    dated("daniel", "M", "1960", [], ["elena"]),
    dated("elena", "F", "1962", [], ["daniel"]),
    dated("carlos", "M", "1987", ["daniel", "elena"]),
    dated("alex", "M", "1990", ["daniel", "elena"], ["sam"]),
    dated("lucia", "F", "1993", ["daniel", "elena"]),
    dated("chidi", "M", "1958", [], ["grace"]),
    dated("grace", "F", "1961", [], ["chidi"]),
    dated("emeka", "M", "1989", ["chidi", "grace"]),
    dated("sam", "F", "1991", ["chidi", "grace"], ["alex"]),
    dated("ada", "F", "1993", ["chidi", "grace"]),
  ];
  const x = xs(people, "alex");
  const [from, to] = [x.get("carlos")!, x.get("lucia")!];
  for (const id of ["emeka", "ada"]) {
    const at = x.get(id)!;
    assert.ok(at < from || at > to, `${id} is outside Alex's siblings`);
  }
});
