import assert from "node:assert/strict";
import { test } from "node:test";
import { searchPeople } from "../src/search";
import { createPerson } from "../src/service";

const names = (query: string, people = ["Maria Lopez", "José Martín", "Ana Maria Ruiz", "Mario Mars", "Ann"].map((name) => createPerson({ name }))) =>
  searchPeople(people, query).map((p) => p.name);

test("finds people by any part of their name, ignoring case and accents", () => {
  assert.deepEqual(names("jose"), ["José Martín"]);
  assert.deepEqual(names("MARTIN"), ["José Martín"]);
  assert.deepEqual(names("uiz"), ["Ana Maria Ruiz"]);
});

test("best matches come first: whole name, then name start, then word start, then anywhere", () => {
  assert.deepEqual(names("ann"), ["Ann"]);
  assert.deepEqual(names("mar"), ["Maria Lopez", "Mario Mars", "José Martín", "Ana Maria Ruiz"]);
  assert.deepEqual(names("an"), ["Ana Maria Ruiz", "Ann"]);
});

test("an empty search finds nobody", () => {
  assert.deepEqual(names("   "), []);
});
