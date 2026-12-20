import assert from "node:assert/strict";
import { test } from "node:test";
import { CARD_FIELD_OPTIONS, cardContent } from "../src/cardFields";
import { CARD_LINE_H } from "../src/cardFields";
import { cardHeight, computeLayout } from "../src/layout";
import { Gender, Person } from "../src/types";

function person(id: string, name: string, gender: Gender, parents: string[] = [], partners: string[] = [], death?: string): Person {
  return { id, name, gender, parents, death, spouses: partners.map((p) => ({ id: p, status: "married" })) };
}

const family = (): Person[] => [
  person("jorge", "Jorge Torres", "M", [], ["carmen"], "2010"),
  person("carmen", "Carmen Ruiz", "F", [], ["jorge"]),
  person("elena", "Elena Torres", "F", ["jorge", "carmen"]),
  person("isabel", "Isabel Torres", "F", ["jorge", "carmen"]),
];
const byId = (people: Person[]) => new Map(people.map((p) => [p.id, p]));

test("the parents field is a card option, off by default", () => {
  assert.ok(CARD_FIELD_OPTIONS.some((o) => o.id === "parents" && o.label === "Parents"));
});

test("the parents line names the parents shown in the tree", () => {
  const people = family();
  const { lines } = cardContent(people[2], ["dates", "parents"], false, byId(people));
  assert.deepEqual(lines.map((l) => [l.id, l.label, l.text]), [["parents", "Parents", "Jorge Torres & Carmen Ruiz"]]);
});

test("the parents line leaves out parents who are not in the view, and is missing without any", () => {
  const people = family();
  const onlyOne = byId(people.filter((p) => p.id !== "carmen"));
  assert.equal(cardContent(people[2], ["parents"], false, onlyOne).lines[0].text, "Jorge Torres");
  assert.deepEqual(cardContent(people[0], ["parents"], false, byId(people)).lines, []);
  assert.deepEqual(cardContent(people[2], ["parents"], false).lines, []);
});

test("masking living people also masks them in the parents line", () => {
  const people = family();
  const { lines } = cardContent(people[2], ["parents"], false, byId(people));
  assert.ok(lines[0].text.includes("Carmen Ruiz"));
  const masked = cardContent(people[1], ["parents"], true, byId(people));
  assert.deepEqual(masked.lines, [], "a masked card shows no details");
  const kid = cardContent(person("kid", "Kid", "M", ["jorge", "carmen"], [], "2000"), ["parents"], true, byId(people));
  assert.equal(kid.lines[0].text, "Jorge Torres & Living Ruiz", "living parents are masked, the dead are not");
});

test("a card with a parents line is one line taller", () => {
  const people = family();
  const plain = cardHeight(people[2], ["dates"], false, byId(people));
  const withParents = cardHeight(people[2], ["dates", "parents"], false, byId(people));
  assert.equal(withParents - plain, CARD_LINE_H);
  const layoutPlain = computeLayout(people, (t) => t.length * 7, ["dates"]);
  const layoutWith = computeLayout(people, (t) => t.length * 7, ["dates", "parents"]);
  const h = (l: typeof layoutPlain, id: string) => l.nodes.find((n) => n.person.id === id)!.h;
  assert.equal(h(layoutWith, "elena") - h(layoutPlain, "elena"), CARD_LINE_H);
  assert.equal(h(layoutWith, "jorge"), h(layoutPlain, "jorge"), "people without parents are not taller");
});

test("every line from parents to children says whose line it is", () => {
  const { parentPaths } = computeLayout(family(), (t) => t.length * 7);
  assert.ok(parentPaths.length >= 4, "stems, bar and a drop for each child");
  for (const p of parentPaths) assert.deepEqual([...p.parents].sort(), ["carmen", "jorge"]);
  const drops = parentPaths.filter((p) => p.children.length === 1).map((p) => p.children[0]).sort();
  assert.deepEqual(drops, ["elena", "isabel"], "each drop belongs to one child");
  const shared = parentPaths.filter((p) => p.children.length === 2);
  assert.ok(shared.length >= 1, "the stems and the bar belong to all the children");
});
