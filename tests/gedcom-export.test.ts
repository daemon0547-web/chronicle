import assert from "node:assert/strict";
import { test } from "node:test";
import { toGedcomDate } from "../src/gedcom/dates";
import { exportGedcom } from "../src/gedcom/export";
import { importGedcomText } from "../src/gedcom/import";
import { readGedcom } from "../src/gedcom/read";
import { addParent, addPerson, addSpouse, createPerson, parentKind, setParentLink, updateSpouseRelation } from "../src/service";
import { emptyTree, FamilyTreeFile } from "../src/types";

const options = { order: "DMY" as const, today: new Date(Date.UTC(2026, 11, 3)), version: "1.0.0" };
const byName = (tree: FamilyTreeFile, name: string) => tree.people.find((p) => p.name === name)!;

function sample(): FamilyTreeFile {
  const tree = emptyTree();
  addPerson(tree, createPerson({ name: "John Henry Smith", gender: "M", birth: "03/12/1850", death: "c. 1920", birthPlace: "Boston", occupation: "Farmer", suffix: "Jr." }));
  addPerson(tree, createPerson({ name: "Mary Jones", gender: "F", birth: "between 1850 and 1852", nickname: "Molly", height: "160 cm" }));
  addPerson(tree, createPerson({ name: "Anna Smith", gender: "X", birth: "sometime in spring", events: [{ type: "Census", date: "1900", place: "Chicago", description: "Listed as daughter" }] }));
  addPerson(tree, createPerson({ name: "Ludwig van Beethoven", gender: "M" }));
  addSpouse(tree, "john-henry-smith", "mary-jones");
  updateSpouseRelation(tree, "john-henry-smith", "mary-jones", { status: "divorced", startDate: "3 Jun 1872", endDate: "1890" });
  addParent(tree, "anna-smith", "john-henry-smith");
  addParent(tree, "anna-smith", "mary-jones");
  setParentLink(tree, "anna-smith", "mary-jones", "adoptive", "1880");
  tree.people[2].body = "Line one\nLine two with an email: me@example.org\n" + "x".repeat(600);
  return tree;
}

test("readable dates become standard GEDCOM dates", () => {
  assert.equal(toGedcomDate("03/12/1850", "DMY").value, "3 DEC 1850");
  assert.equal(toGedcomDate("03/12/1850", "MDY").value, "12 MAR 1850");
  assert.equal(toGedcomDate("12 May 1990", "DMY").value, "12 MAY 1990");
  assert.equal(toGedcomDate("May 1990", "DMY").value, "MAY 1990");
  assert.equal(toGedcomDate("c. 1850", "DMY").value, "ABT 1850");
  assert.equal(toGedcomDate("circa 1850", "DMY").value, "ABT 1850");
  assert.equal(toGedcomDate("before 1900", "DMY").value, "BEF 1900");
  assert.equal(toGedcomDate("between 1850 and 1852", "DMY").value, "BET 1850 AND 1852");
  assert.equal(toGedcomDate("from 1850 to 1860", "DMY").value, "FROM 1850 TO 1860");
  assert.equal(toGedcomDate("1 Jan 1700 (Julian)", "DMY").value, "@#DJULIAN@ 1 JAN 1700");
  assert.equal(toGedcomDate("ABT 1850", "DMY").value, "ABT 1850");
  assert.equal(toGedcomDate("1850 (from the census)", "DMY").value, "INT 1850 (from the census)");
  assert.deepEqual(toGedcomDate("sometime in spring", "DMY"), { value: "(sometime in spring)", standard: false });
});

test("the file follows GEDCOM 5.5.1", () => {
  const { text } = exportGedcom(sample(), options);
  const lines = text.split("\r\n");
  assert.deepEqual(lines.slice(0, 4), ["0 HEAD", "1 GEDC", "2 VERS 5.5.1", "2 FORM LINEAGE-LINKED"]);
  assert.ok(lines.includes("1 CHAR UTF-8"));
  assert.ok(lines.includes("1 DATE 3 DEC 2026"));
  assert.ok(lines.includes("0 @U1@ SUBM"));
  assert.equal(lines[lines.length - 2], "0 TRLR");
  for (const line of lines.filter(Boolean)) {
    assert.ok(line.length <= 255, `line too long: ${line.length}`);
    assert.match(line, /^\d+ (@[A-Z0-9]+@ )?[A-Z_0-9]+( .*)?$/);
    // a single @ is only allowed in pointers
    assert.doesNotMatch(line.replace(/@@/g, "").replace(/@[A-Z0-9]+@/g, ""), /@/);
  }
  const { issues } = readGedcom(text);
  assert.deepEqual(issues, []);
});

test("people, names and values are written the standard way", () => {
  const { text, notes } = exportGedcom(sample(), options);
  assert.match(text, /1 NAME John Henry \/Smith\/\r\n2 GIVN John Henry\r\n2 SURN Smith\r\n2 NSFX Jr\./);
  assert.match(text, /1 NAME Ludwig \/van Beethoven\//);
  assert.match(text, /1 SEX M\r\n1 BIRT\r\n2 DATE 3 DEC 1850\r\n2 PLAC Boston/);
  assert.match(text, /1 DEAT\r\n2 DATE ABT 1920/);
  assert.match(text, /1 FACT 160 cm\r\n2 TYPE Height/);
  assert.match(text, /1 CENS\r\n2 DATE 1900\r\n2 PLAC Chicago\r\n2 NOTE Listed as daughter/);
  assert.match(text, /1 SEX U/);
  assert.match(text, /me@@example\.org/);
  assert.match(text, /1 MARR\r\n2 DATE 3 JUN 1872\r\n1 DIV\r\n2 DATE 1890/);
  assert.match(text, /2 _MREL Adopted/);
  assert.match(text, /1 ADOP\r\n2 DATE 1880\r\n2 FAMC @F1@\r\n3 ADOP WIFE/);
  // what had to change is listed
  assert.ok(notes.some((n) => /Anna Smith/.test(n) && /U/.test(n)));
  assert.ok(notes.some((n) => /sometime in spring/.test(n)));
});

test("exporting and importing again gives back the same family", () => {
  const original = sample();
  const { text } = exportGedcom(original, options);
  const { tree, items } = importGedcomText(text);
  assert.deepEqual(items.filter((i) => i.kind !== "faulty"), []);
  const john = byName(tree, "John Henry Smith");
  const mary = byName(tree, "Mary Jones");
  const anna = byName(tree, "Anna Smith");
  assert.equal(john.suffix, "Jr.");
  assert.equal(john.birth, "3 Dec 1850");
  assert.equal(john.death, "c. 1920");
  assert.equal(john.occupation, "Farmer");
  assert.equal(mary.nickname, "Molly");
  assert.equal(mary.height, "160 cm");
  assert.equal(mary.birth, "between 1850 and 1852");
  assert.deepEqual(john.spouses, [{ id: mary.id, status: "divorced", startDate: "3 Jun 1872", endDate: "1890" }]);
  assert.deepEqual(anna.parents, [john.id, mary.id]);
  assert.equal(parentKind(anna, mary.id), "adoptive");
  assert.equal(anna.parentLinks?.[0].date, "1880");
  assert.equal(parentKind(anna, john.id), "biological");
  assert.equal(anna.birth, "sometime in spring");
  assert.deepEqual(anna.events, [{ type: "Census", date: "1900", place: "Chicago", description: "Listed as daughter" }]);
  assert.equal(anna.body, original.people[2].body);
  assert.equal(byName(tree, "Ludwig van Beethoven").gender, "M");
});

test("foster children and partners survive the round trip", () => {
  const tree = emptyTree();
  for (const name of ["Ann", "Bea", "Cal"]) addPerson(tree, createPerson({ name }));
  addSpouse(tree, "ann", "bea");
  updateSpouseRelation(tree, "ann", "bea", { status: "partner", startDate: "2001" });
  addParent(tree, "cal", "ann");
  addParent(tree, "cal", "bea");
  setParentLink(tree, "cal", "ann", "foster", "2010");
  setParentLink(tree, "cal", "bea", "foster", "2010");
  const back = importGedcomText(exportGedcom(tree, options).text).tree;
  const [ann, bea, cal] = ["Ann", "Bea", "Cal"].map((n) => byName(back, n));
  assert.deepEqual(JSON.parse(JSON.stringify(ann.spouses)), [{ id: bea.id, status: "partner", startDate: "2001" }]);
  assert.equal(parentKind(cal, ann.id), "foster");
  assert.equal(parentKind(cal, bea.id), "foster");
  assert.equal(cal.parentLinks?.[0].date, "2010");
  assert.equal(cal.events, undefined);
});

test("a marriage place travels with the marriage", () => {
  const imported = importGedcomText(
    ["0 HEAD", "0 @I1@ INDI", "1 NAME A /X/", "0 @I2@ INDI", "1 NAME B /Y/", "0 @F1@ FAM", "1 HUSB @I1@", "1 WIFE @I2@", "1 MARR", "2 DATE 1900", "2 PLAC Rome", "0 TRLR"].join("\n")
  ).tree;
  const { text } = exportGedcom(imported, options);
  assert.match(text, /1 MARR\r\n2 DATE 1900\r\n2 PLAC Rome/);
  assert.doesNotMatch(text, /TYPE Marriage/);
});
