import assert from "node:assert/strict";
import { test } from "node:test";
import { cardContent } from "../src/cardFields";
import { cardHeight } from "../src/layout";
import { isLiving, maskedDates, maskedName } from "../src/privacy";
import { createPerson } from "../src/service";

const living = () => createPerson({ name: "Ann Smith", birth: "12/05/1980", image: "ann.png", occupation: "Baker" });
const dead = () => createPerson({ name: "Bob Smith", birth: "1900", death: "1980", image: "bob.png" });

test("a person without a death date is living", () => {
  assert.equal(isLiving(living()), true);
  assert.equal(isLiving(dead()), false);
  assert.equal(isLiving(createPerson({ name: "Cy", death: "   " })), true, "a blank death date is no death date");
});

test("a living person is shown as 'Living <surname>' with the birth year and a dash", () => {
  assert.equal(maskedName(living()), "Living Smith");
  assert.equal(maskedDates(living()), "1980–");
});

test("a living person with one name only, or no usable birth year, is masked without guessing", () => {
  assert.equal(maskedName(createPerson({ name: "Madonna" })), "Living");
  assert.equal(maskedDates(createPerson({ name: "Madonna" })), "");
  assert.equal(maskedDates(createPerson({ name: "Dee Jones", birth: "unknown" })), "");
});

test("masking a card hides the photo and every detail, and keeps only the dates line", () => {
  const fields = ["photo", "dates", "occupation"];
  const open = cardContent(living(), fields);
  assert.equal(open.photo, true, "unmasked cards are unchanged");
  assert.deepEqual(open.lines.map((l) => l.text), ["b. 12/05/1980", "Baker"]);

  const masked = cardContent(living(), fields, true);
  assert.equal(masked.photo, false);
  assert.deepEqual(masked.lines.map((l) => l.text), ["1980–"]);
});

test("masking leaves people who have died exactly as they were", () => {
  const fields = ["photo", "dates"];
  assert.deepEqual(cardContent(dead(), fields, true), cardContent(dead(), fields, false));
});

test("a masked card takes room for what it shows, so the layout still fits", () => {
  const fields = ["photo", "dates", "occupation"];
  assert.equal(cardHeight(living(), fields, true), 45 + 20);
  assert.equal(cardHeight(living(), fields), 45 + 100 + 20 + 16, "unmasked height is unchanged");
});
