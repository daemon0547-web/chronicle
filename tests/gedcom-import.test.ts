import assert from "node:assert/strict";
import { test } from "node:test";
import { fromGedcomDate } from "../src/gedcom/dates";
import { importGedcomText } from "../src/gedcom/import";
import { importReport } from "../src/gedcom/report";
import { parseTreeMarkdown as parse, serializeTree as write } from "../src/markdown";
import { parentKind } from "../src/service";
import { FamilyTreeFile } from "../src/types";

const ged = (...lines: string[]) => ["0 HEAD", "1 GEDC", "2 VERS 5.5.1", "1 CHAR UTF-8", ...lines, "0 TRLR"].join("\n");
const byName = (tree: FamilyTreeFile, name: string) => {
  const p = tree.people.find((x) => x.name === name);
  assert.ok(p, `no person called ${name}: ${tree.people.map((x) => x.name).join(", ")}`);
  return p;
};

const FAMILY = ged(
  "0 @I1@ INDI",
  "1 NAME John Henry /Smith/ Jr.",
  "1 SEX M",
  "1 BIRT",
  "2 DATE 12 MAY 1850",
  "2 PLAC Boston, Massachusetts, USA",
  "1 DEAT",
  "2 DATE ABT 1920",
  "2 PLAC Ohio",
  "2 CAUS Pneumonia",
  "1 OCCU Farmer",
  "1 FAMS @F1@",
  "0 @I2@ INDI",
  "1 NAME Mary /Jones/",
  "2 NICK Molly",
  "1 NAME Mary /Brown/",
  "2 TYPE married",
  "1 SEX F",
  "1 FAMS @F1@",
  "0 @I3@ INDI",
  "1 NAME Anna /Smith/",
  "1 SEX F",
  "1 BIRT",
  "2 DATE BET 1875 AND 1877",
  "1 RESI",
  "2 DATE 1900",
  "2 PLAC Chicago",
  "1 FAMC @F1@",
  "0 @F1@ FAM",
  "1 HUSB @I1@",
  "1 WIFE @I2@",
  "1 CHIL @I3@",
  "1 MARR",
  "2 DATE 3 JUN 1872",
  "2 PLAC Boston",
  "1 DIV",
  "2 DATE 1890"
);

test("people, their details, families and life events are imported", () => {
  const { tree } = importGedcomText(FAMILY);
  const john = byName(tree, "John Henry Smith");
  assert.equal(john.suffix, "Jr.");
  assert.equal(john.gender, "M");
  assert.equal(john.birth, "12 May 1850");
  assert.equal(john.birthPlace, "Boston, Massachusetts, USA");
  assert.equal(john.death, "c. 1920");
  assert.equal(john.deathPlace, "Ohio");
  assert.equal(john.causeOfDeath, "Pneumonia");
  assert.equal(john.occupation, "Farmer");

  const mary = byName(tree, "Mary Jones");
  assert.equal(mary.nickname, "Molly, Mary Brown");
  const anna = byName(tree, "Anna Smith");
  assert.equal(anna.birth, "between 1875 and 1877");
  assert.deepEqual(anna.parents, [john.id, mary.id]);
  assert.deepEqual(anna.events, [{ type: "Residence", date: "1900", place: "Chicago" }]);

  const marriage = john.spouses.find((s) => s.id === mary.id);
  assert.deepEqual(marriage, { id: mary.id, status: "divorced", startDate: "3 Jun 1872", endDate: "1890" });
  assert.deepEqual(mary.spouses, [{ id: john.id, status: "divorced", startDate: "3 Jun 1872", endDate: "1890" }]);
  // the marriage place has nowhere else to go, so both partners get a Marriage event
  assert.deepEqual(john.events, [{ type: "Marriage", date: "3 Jun 1872", place: "Boston", description: "with Mary Jones" }]);
});

test("GEDCOM dates become readable text", () => {
  assert.deepEqual(fromGedcomDate("12 MAY 1850"), { text: "12 May 1850", standard: true });
  assert.equal(fromGedcomDate("ABT 1850").text, "c. 1850");
  assert.equal(fromGedcomDate("BEF 1900").text, "before 1900");
  assert.equal(fromGedcomDate("AFT JAN 1900").text, "after Jan 1900");
  assert.equal(fromGedcomDate("EST 1800").text, "est. 1800");
  assert.equal(fromGedcomDate("CAL 1800").text, "calc. 1800");
  assert.equal(fromGedcomDate("FROM 1850 TO 1860").text, "from 1850 to 1860");
  assert.equal(fromGedcomDate("@#DJULIAN@ 1 JAN 1700").text, "1 Jan 1700 (Julian)");
  assert.equal(fromGedcomDate("11 FEB 1731/32").text, "11 Feb 1731/32");
  assert.equal(fromGedcomDate("(in the spring)").text, "in the spring");
  assert.equal(fromGedcomDate("INT 1850 (from the census)").text, "1850 (from the census)");
  assert.deepEqual(fromGedcomDate("12/05/1990"), { text: "12/05/1990", standard: false });
  assert.deepEqual(fromGedcomDate("31 FEB 1900"), { text: "31 FEB 1900", standard: false });
});

test("adopted and foster children keep their category", () => {
  const { tree } = importGedcomText(
    ged(
      "0 @I1@ INDI", "1 NAME Dad /A/",
      "0 @I2@ INDI", "1 NAME Mum /A/",
      "0 @I3@ INDI", "1 NAME Kid /A/", "1 FAMC @F1@", "2 PEDI adopted",
      "0 @I4@ INDI", "1 NAME Step /A/", "1 FAMC @F1@", "1 ADOP", "2 DATE 1990", "2 FAMC @F1@", "3 ADOP HUSB",
      "0 @I5@ INDI", "1 NAME Foster /A/",
      "0 @F1@ FAM", "1 HUSB @I1@", "1 WIFE @I2@", "1 CHIL @I3@", "1 CHIL @I4@", "1 CHIL @I5@", "2 _FREL Foster"
    )
  );
  const [dad, mum] = [byName(tree, "Dad A"), byName(tree, "Mum A")];
  const kid = byName(tree, "Kid A");
  assert.equal(parentKind(kid, dad.id), "adoptive");
  assert.equal(parentKind(kid, mum.id), "adoptive");
  const step = byName(tree, "Step A");
  assert.equal(parentKind(step, dad.id), "adoptive");
  assert.equal(step.parentLinks?.[0].date, "1990");
  assert.equal(parentKind(step, mum.id), "biological");
  const foster = byName(tree, "Foster A");
  assert.equal(parentKind(foster, dad.id), "foster");
  assert.equal(parentKind(foster, mum.id), "biological");
});

test("faulty values are kept or repaired, and every one is listed", () => {
  const { tree, items } = importGedcomText(
    ged(
      "0 @I1@ INDI", "1 NAME Ann /B/", "1 SEX Q", "1 BIRT", "2 DATE sometime 1850ish",
      "0 @I2@ INDI",
      "0 @I1@ INDI", "1 NAME Copy /B/",
      "0 @F1@ FAM", "1 HUSB @I1@", "1 CHIL @I99@"
    )
  );
  const ann = byName(tree, "Ann B");
  assert.equal(ann.gender, undefined);
  assert.equal(ann.birth, "sometime 1850ish");
  byName(tree, "Unnamed");
  byName(tree, "Copy B"); // a repeated record id still becomes a person
  const lines = items.filter((i) => i.kind === "faulty").map((i) => i.line);
  for (const line of [7, 9, 10, 11, 15]) assert.ok(lines.includes(line), `line ${line} not listed: ${JSON.stringify(items)}`);
});

test("a person cannot become their own ancestor", () => {
  const { tree, items } = importGedcomText(
    ged("0 @I1@ INDI", "1 NAME A /X/", "0 @I2@ INDI", "1 NAME B /X/",
      "0 @F1@ FAM", "1 HUSB @I1@", "1 CHIL @I2@",
      "0 @F2@ FAM", "1 HUSB @I2@", "1 CHIL @I1@")
  );
  assert.equal(byName(tree, "A X").parents.length + byName(tree, "B X").parents.length, 1);
  assert.ok(items.some((i) => i.kind === "faulty" && /cycle|ancestor/i.test(i.reason)));
});

test("lines the plugin cannot use are listed with their line, person and text", () => {
  const { items } = importGedcomText(
    ged(
      "0 @I1@ INDI", "1 NAME Ann /B/", "1 _COLOR red", "2 _SHADE dark", "1 CHAN", "2 DATE 1 JAN 2020",
      "0 @R1@ REPO", "1 NAME County archive"
    )
  );
  const color = items.find((i) => i.text[0] === "1 _COLOR red")!;
  assert.equal(color.kind, "unread");
  assert.equal(color.line, 7);
  assert.equal(color.where, "Ann B");
  assert.deepEqual(color.text, ["1 _COLOR red", "2 _SHADE dark"]);
  assert.equal(items.find((i) => i.text[0] === "1 CHAN")?.kind, "housekeeping");
  assert.deepEqual(items.find((i) => i.text[0] === "0 @R1@ REPO")?.text, ["0 @R1@ REPO", "1 NAME County archive"]);
});

test("notes, sources and media are kept in the person's notes", () => {
  const { tree } = importGedcomText(
    ged(
      "0 @I1@ INDI", "1 NAME Ann /B/", "1 NOTE First line", "2 CONT ## not a heading", "1 NOTE @N1@",
      "1 SOUR @S1@", "2 PAGE p. 12", "1 OBJE", "2 FILE C:\\photos\\ann.jpg",
      "0 @N1@ NOTE Shared note", "0 @S1@ SOUR", "1 TITL Parish register"
    )
  );
  const body = byName(tree, "Ann B").body!;
  assert.match(body, /First line/);
  assert.match(body, /Shared note/);
  assert.match(body, /Parish register, p\. 12/);
  assert.match(body, /C:\\photos\\ann\.jpg/);
  // the imported tree survives being saved and read back
  const back = parse(write(tree));
  assert.equal(back.people.length, 1);
  assert.equal(back.people[0].body, tree.people[0].body);
});

test("an imported tree is saved and read back without changes", () => {
  const { tree } = importGedcomText(FAMILY);
  const back = parse(write(tree));
  assert.deepEqual(JSON.parse(JSON.stringify(back.people)), JSON.parse(JSON.stringify(tree.people)));
});

test("a file shaped like the big programs write is read without losing anything", () => {
  const text = [
    "\uFEFF0 HEAD", "1 SOUR FTM", "2 NAME Family Tree Maker", "2 VERS 24.0", "1 GEDC", "2 VERS 5.5.1", "1 CHAR UTF-8",
    "0 @I1@ INDI", "1 NAME Émile /Zola/", "1 SEX M", "1 _UID 1234", "1 BAPL", "2 DATE 1900", "2 TEMP SLAKE",
    "1 ASSO @I2@", "2 RELA Godfather", "1 ALIA @I2@", "1 BIRT", "2 DATE 2 APR 1840", "2 PLAC Paris", "3 MAP", "4 LATI N48.85", "4 LONG E2.35",
    "0 @I2@ INDI", "1 NAME Paul /Cézanne/", "1 RESI", "2 ADDR 1 Rue Example", "3 CITY Aix", "3 CTRY France",
    "0 @S1@ SOUR", "1 TITL Unused source", "0 TRLR",
  ].join("\r\n");
  const { tree, items, source } = importGedcomText(text);
  assert.equal(source, "Family Tree Maker 24.0");
  assert.equal(tree.people.length, 2);
  assert.equal(byName(tree, "Paul Cézanne").events?.[0].place, "1 Rue Example, Aix, France");
  const listed = items.map((i) => i.text[0]);
  for (const line of ["1 _UID 1234", "1 BAPL", "1 ASSO @I2@", "1 ALIA @I2@", "3 MAP", "0 @S1@ SOUR"]) assert.ok(listed.includes(line), `${line} not listed`);
  assert.deepEqual(items.find((i) => i.text[0] === "3 MAP")?.text, ["3 MAP", "4 LATI N48.85", "4 LONG E2.35"]);
});

test("garbage never stops the import", () => {
  const junk = ["", "hello", "0", "9 X", "0 @@ INDI", "1 NAME", "0 @I1@ FAM", "1 CHIL @I1@", "1 HUSB @I1@", "0 @X@ INDI", "2 BIRT", "0 TRLR"];
  for (let i = 0; i < 200; i++) {
    const lines = Array.from({ length: 20 }, (_, j) => junk[(i * 7 + j * 13 + ((i * j) % 5)) % junk.length]);
    const result = importGedcomText(lines.join("\n"));
    assert.ok(Array.isArray(result.items));
    parse(write(result.tree)); // the result can always be saved
  }
});

test("the report lists every item to review, linked to the person", () => {
  const result = importGedcomText(ged("0 @I1@ INDI", "1 NAME Ann /B/", "1 SEX Q", "1 _COLOR red", "1 CHAN", "2 DATE 1 JAN 2020"));
  const note = importReport(result, { fileName: "family.ged", treeName: "Family", copyPath: "assets/family.ged", date: "2026-12-03" });
  assert.match(note, /# GEDCOM import report: family\.ged/);
  assert.match(note, /1 people and 0 families imported/);
  assert.match(note, /2 items to review/);
  assert.match(note, /\[\[assets\/family\.ged\]\]/);
  assert.match(note, /## Faulty values \(1\)[\s\S]*\*\*Line 7\*\* · \[\[Family#Ann B\|Ann B\]\]/);
  assert.match(note, /## Not imported \(1\)[\s\S]*~~~~\n  1 _COLOR red\n  ~~~~/);
  assert.match(note, /## Record-keeping data \(1\)[\s\S]*CHAN: 1/);
});
