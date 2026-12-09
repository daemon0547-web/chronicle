import assert from "node:assert/strict";
import { test } from "node:test";
import { decodeGedcom, readGedcom } from "../src/gedcom/read";

const bytes = (...values: number[]) => new Uint8Array(values);
const ascii = (text: string) => new Uint8Array([...text].map((c) => c.charCodeAt(0)));

test("lines become nested records, with CONT and CONC joined", () => {
  const { records, issues } = readGedcom(
    "0 HEAD\r\n1 CHAR UTF-8\r\n0 @I1@ INDI\r\n1 NAME John /Smith/\r\n1 NOTE First line\r\n2 CONT second line\r\n2 CONC  continued\r\n0 TRLR\r\n"
  );
  assert.deepEqual(issues, []);
  const indi = records.find((r) => r.tag === "INDI")!;
  assert.equal(indi.xref, "@I1@");
  assert.equal(indi.children[0].value, "John /Smith/");
  assert.equal(indi.children[1].value, "First line\nsecond line continued");
  assert.equal(indi.children[1].line, 5);
  assert.deepEqual(indi.children[1].raw, ["1 NOTE First line", "2 CONT second line", "2 CONC  continued"]);
});

test("a line without a level number is joined to the line before and reported", () => {
  const { records, issues } = readGedcom("0 @I1@ INDI\n1 NOTE Broken\nnote text\n0 TRLR");
  assert.equal(records[0].children[0].value, "Broken\nnote text");
  assert.equal(issues.length, 1);
  assert.equal(issues[0].line, 3);
});

test("a level that jumps too far is attached to the closest record and reported", () => {
  const { records, issues } = readGedcom("0 @I1@ INDI\n3 SEX M\n0 TRLR");
  assert.equal(records[0].children[0].tag, "SEX");
  assert.equal(issues[0].line, 2);
});

test("@@ in a value means a single @", () => {
  const { records } = readGedcom("0 @I1@ INDI\n1 EMAIL me@@example.org\n0 TRLR");
  assert.equal(records[0].children[0].value, "me@example.org");
});

test("text is decoded from UTF-8, UTF-16, ANSEL and Windows-1252", () => {
  assert.equal(decodeGedcom(bytes(0xef, 0xbb, 0xbf, ...new TextEncoder().encode("0 HEAD\n1 NAME José"))).text, "0 HEAD\n1 NAME José");
  const utf16 = new Uint8Array([0xff, 0xfe, ...[..."0 HEAD"].flatMap((c) => [c.charCodeAt(0), 0])]);
  assert.equal(decodeGedcom(utf16).text, "0 HEAD");
  // ANSEL: E2 is a combining acute accent written before its letter
  const ansel = decodeGedcom(new Uint8Array([...ascii("0 HEAD\n1 CHAR ANSEL\n1 NAME Jos"), 0xe2, ...ascii("e")]));
  assert.equal(ansel.encoding, "ANSEL");
  assert.ok(ansel.text.endsWith("José"));
  const ansi = decodeGedcom(new Uint8Array([...ascii("0 HEAD\n1 CHAR ANSI\n1 NAME Jos"), 0xe9]));
  assert.ok(ansi.text.endsWith("José"));
});

test("a file that says UTF-8 but is not is still read, and the problem is reported", () => {
  const result = decodeGedcom(new Uint8Array([...ascii("0 HEAD\n1 CHAR UTF-8\n1 NAME Jos"), 0xe9]));
  assert.ok(result.text.endsWith("José"));
  assert.equal(result.issues.length, 1);
});
