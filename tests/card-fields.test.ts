import assert from "node:assert/strict";
import { test } from "node:test";
import { CARD_FIELD_OPTIONS, cardContent, cardFieldLabel, customFieldId, DEFAULT_CARD_FIELDS, placeCardField, renameCardField } from "../src/cardFields";
import { cardHeight, computeLayout } from "../src/layout";
import { addPerson, createPerson } from "../src/service";
import { emptyTree } from "../src/types";

const ann = () => createPerson({ name: "Ann", birth: "1900", death: "1980", image: "ann.png", occupation: "Baker", birthPlace: "York" });

test("by default a card shows the photo and the dates, as before", () => {
  assert.deepEqual(DEFAULT_CARD_FIELDS, ["photo", "dates"]);
  const content = cardContent(ann(), DEFAULT_CARD_FIELDS);
  assert.equal(content.photo, true);
  assert.deepEqual(content.lines.map((l) => l.text), ["1900–1980"]);
  // same height as cards had before the setting existed: name, photo, dates
  assert.equal(cardHeight(ann(), DEFAULT_CARD_FIELDS), 45 + 100 + 20);
  assert.equal(cardHeight(ann()), 45 + 100 + 20, "no setting means the default");
});

test("chosen details are shown in the order they were put in, each on its own line", () => {
  const content = cardContent(ann(), ["birthPlace", "dates", "occupation", "dates"]);
  assert.equal(content.photo, false);
  assert.deepEqual(content.lines.map((l) => l.text), ["York", "1900–1980", "Baker"]);
  assert.deepEqual(content.lines.map((l) => l.label), ["Place of birth", "Dates", "Occupation"]);
});

test("a detail the person doesn't have takes no room", () => {
  const bob = createPerson({ name: "Bob", occupation: "Smith" });
  const fields = ["dates", "occupation", "religion"];
  assert.deepEqual(cardContent(bob, fields).lines.map((l) => l.text), ["Smith"]);
  assert.equal(cardHeight(bob, fields), 45 + 16);
  assert.equal(cardHeight(createPerson({ name: "Cy" }), fields), 45);
});

test("turning off the photo and the dates leaves only the name", () => {
  assert.deepEqual(cardContent(ann(), []), { photo: false, lines: [] });
  assert.equal(cardHeight(ann(), []), 45);
});

test("unknown values in the setting are ignored", () => {
  assert.deepEqual(cardContent(ann(), ["nope", "occupation"]).lines.map((l) => l.text), ["Baker"]);
});

test("every person detail can be chosen, plus photo and dates", () => {
  const ids = CARD_FIELD_OPTIONS.map((o) => o.id);
  for (const id of ["photo", "dates", "nickname", "occupation", "birthPlace", "deathPlace", "religion", "burialPlace"]) assert.ok(ids.includes(id), id);
  assert.equal(new Set(ids).size, ids.length);
});

test("the layout makes room for the extra lines", () => {
  const tree = emptyTree();
  addPerson(tree, ann());
  const tall = computeLayout(tree.people, (t) => t.length * 7, ["photo", "dates", "occupation", "birthPlace"]);
  const plain = computeLayout(tree.people, (t) => t.length * 7);
  assert.equal(tall.nodes[0].h, plain.nodes[0].h + 2 * 16);
});

test("custom fields can be shown on cards, by name, in any capitals", () => {
  const p = Object.assign(ann(), { extra: ["- Eye color: Blue"] });
  const fields = [customFieldId("eye color"), "occupation", customFieldId("Clan")];
  assert.deepEqual(cardContent(p, fields).lines.map((l) => [l.label, l.text]), [["eye color", "Blue"], ["Occupation", "Baker"]]);
  assert.equal(cardHeight(p, fields), 45 + 2 * 16, "an empty custom value takes no room");
});

test("the settings name every card option, custom ones included", () => {
  assert.equal(cardFieldLabel("occupation"), "Occupation");
  assert.equal(cardFieldLabel(customFieldId("Eye color")), "Eye color");
  assert.equal(cardFieldLabel("nope"), "nope");
});

test("a shown option can be put at any line position, and the photo stays where it is", () => {
  const list = ["photo", "dates", "occupation", customFieldId("Clan")];
  assert.deepEqual(placeCardField(list, "occupation", 0), ["photo", "occupation", "dates", customFieldId("Clan")]);
  assert.deepEqual(placeCardField(list, customFieldId("Clan"), 0), ["photo", customFieldId("Clan"), "dates", "occupation"]);
  assert.deepEqual(placeCardField(list, "dates", 2), ["photo", "occupation", customFieldId("Clan"), "dates"]);
  assert.deepEqual(placeCardField(list, "dates", 0), list, "the photo is not a line, so dates are already first");
  assert.deepEqual(placeCardField(list, "religion", 0), list, "an option that is not shown does not move");
  const photoLast = ["dates", "occupation", "photo"];
  assert.deepEqual(placeCardField(photoLast, "occupation", 0), ["occupation", "dates", "photo"]);
});

test("renaming a custom field keeps it on the cards, in its place", () => {
  const list = ["dates", customFieldId("Clan"), "occupation"];
  assert.deepEqual(renameCardField(list, "clan", "Family clan"), ["dates", customFieldId("Family clan"), "occupation"]);
  assert.deepEqual(renameCardField(list, "Clan", undefined), ["dates", "occupation"], "a deleted field leaves the cards");
});
