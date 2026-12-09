import assert from "node:assert/strict";
import { test } from "node:test";
import { DETAIL_FIELDS, EVENT_TYPES, isDeceased } from "../src/fields";
import { parseTreeMarkdown as parse, serializeTree as write } from "../src/markdown";
import { addPerson, createPerson } from "../src/service";
import { emptyTree, normalizeTree } from "../src/types";
import { applyForm, copyForm, emptyForm, formFrom, mergeForm } from "../src/ui/form";

const note = (lines: string) => `---\nfamily-tree: 1\n---\n\n## Ann\n- id: ann\n${lines}\n`;
const ann = (lines: string) => parse(note(lines)).people[0];
const plain = (value: unknown) => JSON.parse(JSON.stringify(value));
const full = () => {
  const details = Object.fromEntries(DETAIL_FIELDS.map((f) => [f.prop, `${f.label}, with a comma`]));
  const events = EVENT_TYPES.map(([type]) => ({ type, date: "May 1, 1900", place: "Salta, Argentina", description: "a: b, c" }));
  return createPerson({ name: "Ann", ...details, events });
};

test("every new field has its own line and survives saving and reading", () => {
  const tree = emptyTree();
  addPerson(tree, full());
  const saved = write(tree);
  for (const field of DETAIL_FIELDS) assert.ok(saved.includes(`- ${field.key}: ${field.label}, with a comma\n`), field.key);
  assert.ok(saved.includes("- event: Census\n  - date: May 1, 1900\n  - place: Salta, Argentina\n  - description: a: b, c\n"), saved);
  assert.deepEqual(plain(parse(saved).people), plain(normalizeTree(tree).people));
  assert.equal(write(parse(saved)), saved);
});

test("the listed fields and event types are all there", () => {
  assert.deepEqual(DETAIL_FIELDS.map((f) => f.key), [
    "nickname", "birth name", "prefix", "suffix", "place of birth", "place of death", "cause of death",
    "religion", "occupation", "education", "socioeconomic status", "nationality",
    "height", "weight", "species", "burial date", "burial place", "funeral",
  ]);
  assert.equal(EVENT_TYPES.length, 6);
});

test("lines typed by hand are read, whatever their capitals", () => {
  const person = ann("- Occupation: baker\n- Maiden name: Paz\n- Birthplace: Salta\n- event: census\n  - Place: Jujuy");
  assert.equal(person.occupation, "baker");
  assert.equal(person.birthName, "Paz");
  assert.equal(person.birthPlace, "Salta");
  assert.deepEqual(plain(person.events), [{ type: "Census", place: "Jujuy" }]);
});

test("unknown lines inside an event, and event kinds of your own, are kept", () => {
  const lines = "- event: Baptism\n  - date: 1901\n  - witness: Bo\n    - date: not this one\n  - date: 1902";
  const saved = write(parse(note(lines)));
  const event = parse(saved).people[0].events![0];
  assert.equal(event.type, "Baptism");
  assert.equal(event.date, "1901");
  for (const text of ["  - witness: Bo", "    - date: not this one", "duplicate date: 1902"]) assert.ok(saved.includes(text), saved);
  assert.equal(write(parse(saved)), saved);
});

test("cleared fields and removed events do not come back", () => {
  const tree = parse(note("- occupation: baker\n- occupation: smith\n- event: Census\n  - date: 1900\n  - date: 1901"));
  Object.assign(tree.people[0], { occupation: undefined });
  delete tree.people[0].events![0].date;
  let back = parse(write(tree)).people[0];
  assert.equal(back.occupation, undefined);
  assert.equal(back.events![0].date, undefined);
  tree.people[0].events = undefined;
  back = parse(write(tree)).people[0];
  assert.equal(back.events, undefined);
});

test("a line break or a heading typed into a field cannot break the note", () => {
  const tree = emptyTree();
  addPerson(tree, createPerson({ name: "Ann", funeral: "a\n## Fake", events: [{ type: "Census\n## No", description: "x\n- id: y" }] }));
  assert.equal(parse(write(tree)).people.length, 1);
});

test("someone is deceased once any death or burial detail is filled in", () => {
  assert.equal(isDeceased({}), false);
  for (const key of ["death", "deathPlace", "causeOfDeath", "burialDate", "burialPlace", "funeral"]) {
    assert.equal(isDeceased({ [key]: "x" }), true, key);
  }
  assert.equal(isDeceased({ death: "  " }), false);
});

test("the form shows a person's details and writes them back", () => {
  const person = full();
  const copy = createPerson({ name: "x" });
  applyForm(copy, formFrom(person));
  assert.deepEqual(plain({ ...copy, id: "" }), plain(person));
  const blank = formFrom(person);
  for (const field of DETAIL_FIELDS) blank[field.prop] = "  ";
  blank.events = [];
  applyForm(copy, blank);
  assert.ok(DETAIL_FIELDS.every((f) => copy[f.prop] === undefined));
  assert.equal(copy.events, undefined);
});

test("editing an event counts as a change and survives an update from elsewhere", () => {
  const saved = formFrom(full());
  const base = copyForm(saved);
  const mine = copyForm(saved);
  mine.events[0].place = "Tucumán";
  assert.equal(base.events[0].place, "Salta, Argentina");
  const latest = copyForm(saved);
  latest.religion = "changed elsewhere";
  const merged = mergeForm(base, mine, latest);
  assert.equal(merged.events[0].place, "Tucumán");
  assert.equal(merged.religion, "changed elsewhere");
  assert.deepEqual(emptyForm().events, []);
});

test("the form holds custom field values and writes them back", () => {
  const fields = [
    { name: "Eye color", type: "dropdown" as const, options: ["Blue"], tab: "physical" as const },
    { name: "Clan", type: "text" as const, options: [], tab: "more" as const },
  ];
  const withLines = (...extra: string[]) => Object.assign(createPerson({ name: "Ann" }), { extra });
  const person = withLines("- Clan: Fraser");
  const form = formFrom(person, fields);
  assert.deepEqual(form.custom, { "Eye color": "", Clan: "Fraser" });
  assert.deepEqual(emptyForm(fields).custom, { "Eye color": "", Clan: "" });

  form.custom["Eye color"] = "Blue";
  form.custom.Clan = "";
  applyForm(person, form);
  assert.deepEqual(person.extra, ["- Eye color: Blue"]);

  // an edit to one value survives a change saved elsewhere to another
  const base = formFrom(withLines("- Clan: Fraser"), fields);
  const mine = copyForm(base);
  mine.custom.Clan = "MacLeod";
  const latest = formFrom(withLines("- Clan: Fraser", "- Eye color: Blue"), fields);
  assert.deepEqual(mergeForm(base, mine, latest).custom, { "Eye color": "Blue", Clan: "MacLeod" });
  assert.notEqual(mine.custom, base.custom, "copies don't share values");
});
