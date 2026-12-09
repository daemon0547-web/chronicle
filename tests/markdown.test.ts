import assert from "node:assert/strict";
import { test } from "node:test";
import { computeLayout } from "../src/layout";
import { parseTreeMarkdown as parse, serializeTree as write } from "../src/markdown";
import { createGroup, createPerson, addPerson, addSpouse, addParent, removePerson, unlinkSpouse } from "../src/service";
import { emptyTree, FamilyTreeFile, normalizeTree } from "../src/types";

const note = (body: string, frontmatter = "family-tree: 1") => `---\n${frontmatter}\n---\n\n${body}`;
const get = (tree: FamilyTreeFile, id: string) => tree.people.find((p) => p.id === id)!;
/** Reads, saves and reads again, as the plugin does. */
const resave = (text: string) => {
  const saved = write(parse(text));
  assert.equal(write(parse(saved)), saved, "saving twice must not change the note");
  return { saved, tree: parse(saved) };
};
const warned = (tree: FamilyTreeFile, pattern: RegExp) =>
  assert.ok(tree.warnings?.some((w) => pattern.test(w)), `no warning like ${pattern}: ${JSON.stringify(tree.warnings)}`);

test("every field survives a save and a read", () => {
  const tree = emptyTree();
  const group = createGroup(tree, "Tudors");
  addPerson(tree, createPerson({ name: "Henry VIII", gender: "M", birth: "1491", death: "1547", note: "Henry", colorSlot: 1,
    image: "photos/henry.jpg", imagePosition: "20% 30%", imageZoom: 2, showWholeImage: true, groups: [group.id] }));
  addPerson(tree, createPerson({ name: "Anne Boleyn", gender: "F", color: "#ff0000" }));
  addPerson(tree, createPerson({ name: "Elizabeth" }));
  addSpouse(tree, "henry-viii", "anne-boleyn");
  addParent(tree, "elizabeth", "henry-viii");
  const back = parse(write(tree));
  assert.deepEqual(JSON.parse(JSON.stringify(back.people)), JSON.parse(JSON.stringify(normalizeTree(tree).people)));
  assert.deepEqual(back.groups, tree.groups);
});

test("blank lines in notes and the introduction are kept", () => {
  const text = note("# Title\n\n\n\nIntro\n\n## Ann\n- id: ann\n\nOne\n\n\n\nTwo\n\n```\na\n\n\n\nb\n```\n");
  const { saved } = resave(text);
  assert.ok(saved.includes("# Title\n\n\n\nIntro"));
  assert.ok(saved.includes("One\n\n\n\nTwo"));
  assert.ok(saved.includes("a\n\n\n\nb"));
});

test("custom lines in any language do not push later properties into the notes", () => {
  const text = note("## Ann\n- id: ann\n- profesión: panadera\n- place of birth: Salta\n- just a remark\n- parents: [[#Bo]]\n\n## Bo\n- id: bo\n");
  const { saved, tree } = resave(text);
  assert.deepEqual(get(tree, "ann").parents, ["bo"]);
  for (const line of ["- profesión: panadera", "- place of birth: Salta", "- just a remark"]) assert.ok(saved.includes(line), line);
});

test("indented details stay under their line and are not read as properties", () => {
  const text = note("## Ann\n- id: ann\n- born: 1900\n  - born: at home\n- died: 1990\n- marriage:\n  - died: unrelated\n- gender: female\n");
  const { saved, tree } = resave(text);
  assert.equal(get(tree, "ann").birth, "1900");
  assert.equal(get(tree, "ann").death, "1990");
  assert.equal(get(tree, "ann").gender, "F");
  assert.ok(saved.includes("- born: 1900\n  - born: at home\n"));
  assert.ok(saved.includes("- marriage:\n  - died: unrelated"));
});

test("parents, spouses and groups written as nested lists are read", () => {
  const text = note(
    "## Ann\n- id: ann\n- parents:\n  - [[#Bo]]\n  - [[#Cy]]\n- spouse:\n  - [[#Di]], divorced\n- groups:\n  - Red\n\n## Bo\n- id: bo\n\n## Cy\n- id: cy\n\n## Di\n- id: di\n",
    "family-tree: 1\ngroups:\n  - id: red\n    name: Red"
  );
  const { tree } = resave(text);
  assert.deepEqual(get(tree, "ann").parents, ["bo", "cy"]);
  assert.equal(get(tree, "ann").spouses[0].status, "divorced");
  assert.deepEqual(get(tree, "ann").groups, ["red"]);
});

test("values the plugin cannot understand are kept and reported", () => {
  const lines = ["- gender: nonbinary", "- color-slot: 7", "- photo: a.jpg", "- photo-zoom: big", "- photo-position: top", "- groups: Ghosts"];
  const { saved, tree } = resave(note(`## Ann\n- id: ann\n${lines.join("\n")}\n`));
  for (const line of lines.filter((l) => !l.startsWith("- photo:"))) assert.ok(saved.includes(line), line);
  warned(tree, /gender/);
  warned(tree, /Ghosts/);
});

test("repeated lines are kept and reported; an empty line hides nothing", () => {
  const { saved, tree } = resave(note("## Ann\n- id: ann\n- born: 1900\n- born: 1901\n- died:\n- died: 1990\n"));
  assert.equal(get(tree, "ann").birth, "1900");
  assert.equal(get(tree, "ann").death, "1990");
  assert.ok(saved.includes("- duplicate born: 1901"));
  warned(parse(note("## Ann\n- id: ann\n- born: 1900\n- born: 1901\n- died:\n- died: 1990\n")), /born/);
});

test("relationship dates containing commas survive", () => {
  const tree = emptyTree();
  addPerson(tree, createPerson({ name: "Ann" }));
  addPerson(tree, createPerson({ name: "Bo" }));
  addSpouse(tree, "ann", "bo");
  for (const p of tree.people) Object.assign(p.spouses[0], { startDate: "March 5, 1920", endDate: "May 1, 1930" });
  const back = parse(write(tree));
  assert.equal(get(back, "ann").spouses[0].startDate, "March 5, 1920");
  assert.equal(get(back, "ann").spouses[0].endDate, "May 1, 1930");
});

test("two spouses on one line are both read", () => {
  const { tree } = resave(note("## Ann\n- id: ann\n- spouses: [[#Bo]], divorced, [[#Cy]], from [[1930]]\n\n## Bo\n- id: bo\n\n## Cy\n- id: cy\n"));
  assert.deepEqual(get(tree, "ann").spouses.map((s) => [s.id, s.status, s.startDate]), [["bo", "divorced", undefined], ["cy", "married", "[[1930]]"]]);
});

test("an unknown relationship word is kept, not turned into a date", () => {
  const { saved, tree } = resave(note("## Ann\n- id: ann\n- spouse: [[#Bo]], separated, from 1920\n\n## Bo\n- id: bo\n"));
  assert.equal(get(tree, "ann").spouses[0].startDate, "1920");
  assert.ok(saved.includes("separated"));
  warned(tree, /separated/);
});

test("details written on one side of a couple reach the other", () => {
  const { tree } = resave(note("## Ann\n- id: ann\n- spouse: [[#Bo]]\n\n## Bo\n- id: bo\n- spouse: [[#Ann]], divorced, from 1920\n"));
  assert.deepEqual(JSON.parse(JSON.stringify(get(tree, "ann").spouses)), [{ id: "bo", status: "divorced", startDate: "1920" }]);
  assert.equal(tree.warnings, undefined);
});

test("two sides of a couple that disagree are reported", () => {
  const tree = parse(note("## Ann\n- id: ann\n- spouse: [[#Bo]], married\n\n## Bo\n- id: bo\n- spouse: [[#Ann]], divorced\n"));
  warned(tree, /disagree/);
});

test("a second, different line for the same spouse is kept and reported", () => {
  const { saved, tree } = resave(note("## Ann\n- id: ann\n- spouse: [[#Bo]], divorced, from 1920\n- spouse: [[#Bo]], married, from 1930\n\n## Bo\n- id: bo\n"));
  assert.ok(saved.includes("married, from 1930"));
  warned(parse(note("## Ann\n- id: ann\n- spouse: [[#Bo]], divorced, from 1920\n- spouse: [[#Bo]], married, from 1930\n\n## Bo\n- id: bo\n")), /more than once/);
});

test("group membership survives commas and repeated group names", () => {
  const tree = emptyTree();
  const a = createGroup(tree, "Smith, Jones");
  createGroup(tree, "Twin");
  const c = createGroup(tree, "Twin");
  addPerson(tree, createPerson({ name: "Ann", groups: [a.id, c.id] }));
  assert.deepEqual(get(parse(write(tree)), "ann").groups, [a.id, c.id]);
});

test("extra group settings and plain group names in the properties are kept", () => {
  const { saved, tree } = resave(note("", "family-tree: 1\ngroups:\n  - id: red\n    name: Red\n    description: the reds\n  - Blue"));
  assert.ok(saved.includes("description: the reds"));
  assert.deepEqual(tree.groups.map((g) => g.name), ["Red", "Blue"]);
});

test("a hand-added person does not take an existing id", () => {
  const { tree } = resave(note("## Jo Smith\n- born: 2000\n\n## Joseph\n- id: jo-smith\n\n## Kid\n- id: kid\n- parents: jo-smith\n"));
  assert.equal(tree.people.find((p) => p.name === "Joseph")!.id, "jo-smith");
  assert.deepEqual(get(tree, "kid").parents, ["jo-smith"]);
});

test("a link to a repeated heading is reported", () => {
  const tree = parse(note("## Jo\n- id: a\n\n## Jo\n- id: b\n\n## Kid\n- id: kid\n- parents: [[#Jo]]\n"));
  assert.deepEqual(get(tree, "kid").parents, ["a"]);
  warned(tree, /more than one/);
});

test("headings are always unique", () => {
  const tree = emptyTree();
  for (const [id, name] of [["a", "Jo"], ["b", "Jo"], ["c", "Jo (b)"]]) addPerson(tree, createPerson({ id, name }));
  const headings = write(tree).match(/^## .*$/gm)!;
  assert.equal(new Set(headings).size, 3);
  assert.deepEqual(parse(write(tree)).people.map((p) => p.name), ["Jo", "Jo", "Jo (b)"]);
});

test("a link to a missing person containing a comma stays one link", () => {
  const { tree } = resave(note("## Ann\n- id: ann\n- parents: [[#Smith, John]]\n- spouse: [[#Doe, Jane]], married\n"));
  assert.deepEqual(get(tree, "ann").parents, ["Smith, John"]);
  assert.equal(get(tree, "ann").spouses[0].id, "Doe, Jane");
});

test("photo addresses containing brackets are not cut", () => {
  const url = "https://example.org/Photo_(1900).jpg";
  assert.equal(get(parse(note(`## Ann\n- id: ann\n- photo: ![](${url})\n`)), "ann").image, url);
});

test("an unclosed code block does not hide the people after it", () => {
  const tree = parse(note("## Ann\n- id: ann\n\n```\noops\n\n## Bo\n- id: bo\n"));
  assert.deepEqual(tree.people.map((p) => p.id), ["ann", "bo"]);
  warned(tree, /code block/);
});

test("headings inside a closed code block are not people", () => {
  const tree = parse(note("## Ann\n- id: ann\n\n````\n```inline``` text\n## not me\n````\n\n## Bo\n- id: bo\n"));
  assert.deepEqual(tree.people.map((p) => p.id), ["ann", "bo"]);
});

test("a file starting with a byte order mark is still read", () => {
  assert.equal(parse("﻿" + note("## Ann\n- id: ann\n")).people.length, 1);
});

test("line breaks inside a value cannot break the note", () => {
  const tree = emptyTree();
  addPerson(tree, createPerson({ name: "Ann", birth: "1900\n## Fake" }));
  assert.equal(parse(write(tree)).people.length, 1);
});

test("a person who is their own ancestor is reported", () => {
  const tree = parse(note("## Ann\n- id: ann\n- parents: [[#Bo]]\n\n## Bo\n- id: bo\n- parents: [[#Ann]]\n"));
  warned(tree, /ancestor/);
});

test("a bare heading, possibly part of someone's notes, is reported", () => {
  const tree = parse(note("## Ann\n- id: ann\n\n## Childhood\n\nShe grew up in Salta.\n"));
  warned(tree, /Childhood/);
});

test("Windows line endings and custom frontmatter are preserved", () => {
  const { saved, tree } = resave(note("## Ann\n- id: ann\n\nHi\n", "family-tree: 1\ntags:\n  - family").replace(/\n/g, "\r\n"));
  assert.ok(saved.includes("tags:\n  - family"));
  assert.equal(get(tree, "ann").body, "Hi");
});

test("a property written without a space after the colon is still read", () => {
  assert.equal(get(parse(note("## Ann\n- id:ann\n- born:1900\n")), "ann").birth, "1900");
});

test("the diagram can still be laid out when parents form a loop", () => {
  const tree = parse(note("## Ann\n- id: ann\n- parents: [[#Bo]]\n\n## Bo\n- id: bo\n- parents: [[#Ann]]\n"));
  assert.ok(computeLayout(tree.people, (text) => text.length * 7));
});

const couple = (aLines: string[]) => note(["## A", "- id: a", ...aLines, "", "## B", "- id: b", ""].join("\n"));
const again = (tree: FamilyTreeFile) => parse(write(tree));
const remarried = ["- spouse: [[#B]], married, from 1900", "- spouse: [[#B]], divorced, 1920"];

test("an unlinked or deleted spouse does not come back from a kept line", () => {
  const unlinked = parse(couple(remarried));
  unlinkSpouse(unlinked, "a", "b");
  assert.deepEqual(again(unlinked).people.map((p) => p.spouses), [[], []]);
  const removed = parse(couple(remarried));
  removePerson(removed, "b");
  assert.deepEqual(again(removed).people[0].spouses, []);
});

test("cleared values do not come back from kept lines", () => {
  const tree = parse(couple(["- born: 1500", "- born: 1501", "- photo: ![[x.jpg]]", "- image: ![[y.jpg]]"]));
  Object.assign(tree.people[0], { birth: undefined, image: undefined });
  const back = again(tree).people[0];
  assert.equal(back.birth, undefined);
  assert.equal(back.image, undefined);
});

test("unused photo settings stay unused when a photo is added", () => {
  const tree = parse(couple(["- photo-zoom: 3"]));
  tree.people[0].image = "x.jpg";
  assert.equal(again(tree).people[0].imageZoom, undefined);
});

test("saving never swaps a value for its repeated line", () => {
  const lines = ["- name: A", "- name: Robert", "- photo: x.jpg", "- photo-position: 50% 50%", "- photo-position: 10% 10%",
    "- photo-zoom: 1", "- photo-zoom: 2", "- photo-whole: no", "- photo-whole: yes"];
  const { tree } = resave(couple(lines));
  const a = get(tree, "a");
  assert.deepEqual([a.name, a.imagePosition, a.imageZoom, a.showWholeImage], ["A", "50% 50%", undefined, undefined]);
});

test("unknown words beside positional dates survive repeated saves", () => {
  for (const line of ["1920, 1930, remarried 1940", "1920, 1930, 1940"]) {
    const { saved, tree } = resave(couple([`- spouse: [[#B]], ${line}`]));
    assert.ok(saved.includes(line.split(", ")[2]), saved);
    assert.equal(get(tree, "a").spouses[0].startDate, "1920");
  }
});

test("nested notes under parents or spouse are not turned into people", () => {
  for (const block of [["- spouse:", "  - [[#B]]", "    - wedding at St Paul"], ["- parents:", "  - adopted"]]) {
    const { saved, tree } = resave(couple(block));
    assert.deepEqual([get(tree, "a").spouses, get(tree, "a").parents], [[], []]);
    assert.ok(saved.includes(block.join("\n")), saved);
  }
});

test("a date written as a link is a date, not another spouse", () => {
  const { tree } = resave(couple(["- spouse: [[#B]], married, [[1920]]"]));
  assert.deepEqual(get(tree, "a").spouses.map((s) => [s.id, s.startDate]), [["b", "[[1920]]"]]);
});

test("a heading without an id after an unclosed code block stays in the notes", () => {
  const tree = parse(note("## Ann\n- id: ann\n\n```\n## Not a person\ntext\n"));
  assert.equal(tree.people.length, 1);
  assert.ok(tree.people[0].body!.includes("## Not a person"));
});

test("notes under a spouse line stay with that spouse", () => {
  const { saved } = resave(note("## A\n- id: a\n- spouse: [[#B]]\n  - first\n- spouse: [[#C]]\n  - second\n\n## B\n- id: b\n\n## C\n- id: c\n"));
  assert.match(saved, /\[\[#B\]\], married\n  - first\n- spouse: \[\[#C\]\], married\n  - second/);
});

test("a very long indented list can be read", () => {
  const long = "  - x\n".repeat(200000);
  assert.equal(parse(couple([`- born: 1900\n- born: 1901\n${long}`.trimEnd()])).people.length, 2);
});
