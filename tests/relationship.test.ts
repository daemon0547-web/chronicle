import assert from "node:assert/strict";
import { test } from "node:test";
import { describeRelationship, relationTerm } from "../src/relationship";
import { addParent, addPerson, addSpouse, createPerson } from "../src/service";
import { emptyTree } from "../src/types";

// Great-grandparent GG has Grandpa G and Great-aunt GA. G has Dad and Uncle U. Dad and Mom have Me and Sis.
// Dad and Stepmom D2 have Half. U has Cousin C, whose child is CC. GA's grandson is GAG. Me has Kid; Sis has Niece.
// Me is married to Wife, whose mother is WM, brother WB, and son from before WK. Z is not related to anyone.
function family() {
  const tree = emptyTree();
  const make = (id: string, gender: "M" | "F" | "X", parents: string[] = []) => {
    addPerson(tree, createPerson({ id, name: id, gender }));
    for (const parent of parents) addParent(tree, id, parent);
  };
  make("GG", "M");
  make("G", "M", ["GG"]);
  make("GA", "F", ["GG"]);
  make("Dad", "M", ["G"]);
  make("Mom", "F");
  make("D2", "F");
  make("U", "M", ["G"]);
  make("Me", "M", ["Dad", "Mom"]);
  make("Sis", "F", ["Dad", "Mom"]);
  make("Half", "M", ["Dad", "D2"]);
  make("C", "F", ["U"]);
  make("CC", "M", ["C"]);
  make("GAC", "F", ["GA"]);
  make("GAG", "M", ["GAC"]);
  make("Kid", "F", ["Me"]);
  make("Niece", "F", ["Sis"]);
  make("Wife", "F");
  make("WM", "F");
  make("WB", "M", ["WM"]);
  make("WK", "M", ["Wife"]);
  make("Z", "X");
  addParent(tree, "Wife", "WM");
  addSpouse(tree, "Me", "Wife");
  addSpouse(tree, "Dad", "Mom");
  addSpouse(tree, "Dad", "D2");
  return tree.people;
}

const term = (a: string, b: string) => relationTerm(family(), a, b);

test("parents, grandparents and further up, with their gender", () => {
  assert.equal(term("Me", "Dad"), "father");
  assert.equal(term("Me", "Mom"), "mother");
  assert.equal(term("Me", "G"), "grandfather");
  assert.equal(term("Me", "GG"), "great-grandfather");
});

test("children and further down", () => {
  assert.equal(term("Dad", "Me"), "son");
  assert.equal(term("Me", "Kid"), "daughter");
  assert.equal(term("G", "Kid"), "great-granddaughter");
  assert.equal(term("GG", "Kid"), "great-great-granddaughter");
});

test("siblings, and half-siblings only when both have two parents and share one", () => {
  assert.equal(term("Me", "Sis"), "sister");
  assert.equal(term("Me", "Half"), "half-brother");
});

test("aunts, uncles, nieces and nephews, by how far up or down they are", () => {
  assert.equal(term("Me", "U"), "uncle");
  assert.equal(term("Me", "GA"), "great-aunt");
  assert.equal(term("Me", "Niece"), "niece");
  assert.equal(term("Dad", "Kid"), "granddaughter");
  assert.equal(term("U", "Niece"), "grandniece");
});

test("cousins are counted by degree, and 'removed' by the difference in generations", () => {
  assert.equal(term("Me", "C"), "1st cousin");
  assert.equal(term("Me", "CC"), "1st cousin once removed");
  assert.equal(term("CC", "Me"), "1st cousin once removed");
  assert.equal(term("Me", "GAG"), "2nd cousin");
});

test("a spouse, and the closest in-laws", () => {
  assert.equal(term("Me", "Wife"), "wife");
  assert.equal(term("Me", "WM"), "mother-in-law");
  assert.equal(term("Me", "WB"), "brother-in-law");
  assert.equal(term("Sis", "Wife"), "sister-in-law");
  assert.equal(term("Dad", "Wife"), "daughter-in-law");
  assert.equal(term("Wife", "Dad"), "father-in-law");
  assert.equal(term("Me", "WK"), "stepson");
  assert.equal(term("Kid", "Wife"), "stepmother");
});

test("the same person, and people with no link found", () => {
  assert.equal(term("Me", "Me"), "the same person");
  assert.equal(term("Me", "Z"), undefined);
});

test("the sentence says who is what to whom", () => {
  const people = family();
  const get = (id: string) => people.find((p) => p.id === id)!;
  assert.equal(describeRelationship(people, get("Me"), get("U")), "U is Me's uncle.");
  assert.equal(describeRelationship(people, get("Me"), get("Z")), "No blood relation or close in-law link found between Me and Z in this tree.");
  assert.equal(describeRelationship(people, get("Me"), get("Me")), "That is the same person.");
});

test("with masking on, living people appear as 'Living <surname>' in the sentence", () => {
  const people = family();
  const get = (id: string) => people.find((p) => p.id === id)!;
  get("Me").name = "Ben Smith";
  get("U").name = "Carl Jones";
  get("U").death = "1990";
  assert.equal(describeRelationship(people, get("Me"), get("U"), true), "Carl Jones is Living Smith's uncle.");
});
