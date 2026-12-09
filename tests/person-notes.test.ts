import assert from "node:assert/strict";
import { test } from "node:test";
import { parseYaml } from "obsidian";
import { parseTreeMarkdown, personNoteLinks, serializePersonNote, serializeTree } from "../src/markdown";
import { addParent, addPerson, addSpouse, createPerson, findPerson } from "../src/service";
import { emptyTree, FamilyTreeFile, normalizeTree } from "../src/types";

const TREE = "Family Trees/Royal";
const opts = { treeLink: TREE };

/** Ann and Cy in the tree note; their son Ben, married to Cy's sister Di, in his own note. */
function sample(): FamilyTreeFile {
  const tree = emptyTree();
  tree.groups.push({ id: "tudors", name: "Tudors", color: "#e5484d" });
  for (const name of ["Ann", "Cy", "Ben", "Di"]) addPerson(tree, createPerson({ name }));
  addParent(tree, "ben", "ann");
  addParent(tree, "ben", "cy");
  addSpouse(tree, "ben", "di");
  const ben = findPerson(tree, "ben")!;
  Object.assign(ben, {
    file: "People/Ben.md",
    note: "People/Ben",
    gender: "M",
    birth: "1901",
    occupation: "baker",
    groups: ["tudors"],
    sources: ["census.pdf", "https://example.org/ben"],
    events: [{ type: "Residence", date: "1920", place: "Hampton Court" }],
    body: "Ben's own story.\n\n### Childhood\nHe liked bread.",
  });
  findPerson(tree, "di")!.spouses[0].status = "divorced";
  findPerson(tree, "ben")!.spouses[0].status = "divorced";
  findPerson(tree, "ben")!.spouses[0].startDate = "1925";
  findPerson(tree, "di")!.spouses[0].startDate = "1925";
  return tree;
}

const notesOf = (tree: FamilyTreeFile) =>
  tree.people.filter((p) => p.file).map((p) => ({ link: p.file!.replace(/\.md$/, ""), path: p.file!, text: serializePersonNote(tree, p, opts) }));

const strip = (tree: FamilyTreeFile) => JSON.parse(JSON.stringify({ ...tree, warnings: undefined }));

test("a person with their own note leaves the tree note, which links to the note instead", () => {
  const text = serializeTree(sample(), opts);
  assert.doesNotMatch(text, /^## Ben/m);
  assert.deepEqual(personNoteLinks(text), ["People/Ben"]);
  assert.match(text, /person-notes:\n\s+- "\[\[People\/Ben\]\]"/);
  // relatives in the tree point to the note
  assert.match(text, /## Di\n[\s\S]*- spouse: \[\[People\/Ben\]\], divorced, from 1925/);
});

test("the person note holds every detail as properties, and links back to the tree and relatives", () => {
  const tree = sample();
  const note = serializePersonNote(tree, findPerson(tree, "ben")!, opts);
  const fm = note.split("---")[1];
  for (const line of [
    "family-tree-id: ben",
    'tree: "[[Family Trees/Royal]]"',
    "name: Ben",
    "gender: male",
    'born: "1901"',
    "occupation: baker",
    '- "[[Family Trees/Royal#Ann]]"',
    '- "[[Family Trees/Royal#Cy]]"',
    '- "[[Family Trees/Royal#Di|Di (divorced, from 1925)]]"',
    "- Tudors",
    '- "[[census.pdf]]"',
    "- https://example.org/ben",
    '- "Residence · date: 1920 · place: Hampton Court"',
  ]) assert.ok(fm.includes(line), `missing ${line} in\n${fm}`);
  assert.ok(note.endsWith("Ben's own story.\n\n### Childhood\nHe liked bread.\n"));

  // a parent with a note lists their children, so links go both ways
  findPerson(tree, "ann")!.file = "People/Ann.md";
  const ann = serializePersonNote(tree, findPerson(tree, "ann")!, opts);
  assert.match(ann, /children:\n\s+- "\[\[People\/Ben\]\]"/);
});

test("reading the tree with its notes gives back exactly the same tree", () => {
  const tree = sample();
  findPerson(tree, "ann")!.file = "People/Ann.md";
  findPerson(tree, "ann")!.note = "People/Ann";
  const text = serializeTree(tree, opts);
  const back = parseTreeMarkdown(text, notesOf(tree));
  assert.deepEqual(back.warnings ?? [], []);
  const sortById = (t: FamilyTreeFile) => ({ ...strip(t), people: strip(t).people.sort((a: any, b: any) => a.id.localeCompare(b.id)) });
  assert.deepEqual(sortById(back), sortById(normalizeTree(tree)));
});

test("editing the note's properties by hand changes the person in the tree, and other properties are kept", () => {
  const tree = sample();
  const notes = notesOf(tree);
  notes[0].text = notes[0].text
    .replace('born: "1901"', "born: 1902\ntags:\n  - family\naliases: [Benny]")
    .replace("occupation: baker", "occupation: miller");
  const back = parseTreeMarkdown(serializeTree(tree, opts), notes);
  const ben = findPerson(back, "ben")!;
  assert.equal(ben.birth, "1902");
  assert.equal(ben.occupation, "miller");
  assert.deepEqual(ben.noteMeta, { tags: ["family"], aliases: ["Benny"] });
  const again = serializePersonNote(back, ben, opts);
  assert.match(again, /tags:\n\s+- family/);
  assert.match(again, /aliases:\n\s+- Benny/);
  assert.match(again, /born: "1902"/);
});

test("a note's own values are understood whatever way they are typed", () => {
  const tree = sample();
  const notes = notesOf(tree);
  notes[0].text = notes[0].text.replace('born: "1901"', "born: 1990-05-12").replace("gender: male", "gender: robot");
  const back = parseTreeMarkdown(serializeTree(tree, opts), notes);
  const ben = findPerson(back, "ben")!;
  assert.equal(ben.birth, "1990-05-12");
  assert.equal(ben.gender, undefined);
  assert.equal(ben.noteMeta?.gender, "robot", "a value the plugin can't use stays in the note");
  assert.ok(back.warnings!.some((w) => /robot/.test(w)));
});

test("a missing or unreadable note keeps its link and is never lost", () => {
  const tree = sample();
  const text = serializeTree(tree, opts);
  const missing = parseTreeMarkdown(text, [{ link: "People/Ben", path: null, text: null }]);
  assert.equal(findPerson(missing, "ben"), undefined);
  assert.ok(missing.warnings!.some((w) => /People\/Ben/.test(w)));
  assert.deepEqual(personNoteLinks(serializeTree(missing, opts)), ["People/Ben"]);

  const broken = parseTreeMarkdown(text, [{ link: "People/Ben", path: "People/Ben.md", text: "---\nname: [oops\n---\n" }]);
  assert.equal(findPerson(broken, "ben"), undefined);
  assert.ok(broken.warnings!.some((w) => /People\/Ben/.test(w)));
  assert.deepEqual(personNoteLinks(serializeTree(broken, opts)), ["People/Ben"]);
});

test("lines the plugin keeps as written move into the note's text instead of being lost", () => {
  const tree = sample();
  const ben = findPerson(tree, "ben")!;
  ben.extra = ["- favourite bread: rye"];
  ben.details = { born: ["  - at home, says the census"] };
  ben.events![0].extra = ["  - with his aunt"];
  const note = serializePersonNote(tree, ben, opts);
  for (const line of ["- favourite bread: rye", "  - at home, says the census", "  - with his aunt", "Ben's own story."]) {
    assert.ok(note.includes(line), `lost ${line}`);
  }
});

test("children listed in a note are only a mirror: editing them does not change the tree", () => {
  const tree = sample();
  findPerson(tree, "ann")!.file = "People/Ann.md";
  const notes = notesOf(tree);
  const ann = notes.find((n) => n.path === "People/Ann.md")!;
  ann.text = ann.text.replace('children:\n  - "[[People/Ben]]"', 'children:\n  - "[[People/Ben]]"\n  - "[[Family Trees/Royal#Di]]"');
  const back = parseTreeMarkdown(serializeTree(tree, opts), notes);
  assert.deepEqual(findPerson(back, "di")!.parents, []);
});

/** The items of a list property in a note's YAML. */
const listItems = (note: string, key: string): string[] => {
  const m = new RegExp(`^${key}:\n((?:[ \t]+- .*\n)+)`, "m").exec(note.split("---")[1] + "\n");
  return m ? m[1].trim().split("\n").map((l) => l.trim().replace(/^- /, "")) : [];
};

test("every property in a person note is one Obsidian can show: plain values, or lists of text and links", () => {
  const tree = sample();
  const ben = findPerson(tree, "ben")!;
  ben.parentLinks = [{ id: "ann", kind: "adoptive", date: "1902" }, { id: "cy", kind: "foster" }];
  findPerson(tree, "ann")!.file = "People/Ann.md";
  const note = serializePersonNote(tree, ben, opts);
  const fm = parseYaml(note.split("---")[1]) as Record<string, unknown>;
  for (const [key, value] of Object.entries(fm)) {
    const ok = (v: unknown) => ["string", "number", "boolean"].includes(typeof v);
    assert.ok(ok(value) || (Array.isArray(value) && value.every(ok)), `${key} is not a simple property: ${JSON.stringify(value)}`);
  }
});

test("relatives with details are still whole links: the details are the link's display text", () => {
  const tree = sample();
  const ben = findPerson(tree, "ben")!;
  ben.parentLinks = [{ id: "ann", kind: "adoptive", date: "1902" }, { id: "cy", kind: "foster" }];
  findPerson(tree, "ann")!.file = "People/Ann.md";
  const note = serializePersonNote(tree, ben, opts);
  for (const key of ["parents", "adoptive parents", "foster parents", "spouses"]) {
    const items = listItems(note, key);
    assert.ok(items.length, `no ${key} in\n${note}`);
    for (const item of items) assert.match(item, /^"\[\[[^\]]+\]\]"$/, `${key} item is not a whole link: ${item}`);
  }
  assert.deepEqual(listItems(note, "spouses"), ['"[[Family Trees/Royal#Di|Di (divorced, from 1925)]]"']);
  assert.deepEqual(listItems(note, "adoptive parents"), ['"[[People/Ann|Ann (1902)]]"']);
  assert.deepEqual(listItems(note, "foster parents"), ['"[[Family Trees/Royal#Cy]]"'], "no details, no display text");
  assert.doesNotMatch(note, /details:/);

  const back = parseTreeMarkdown(serializeTree(tree, opts), notesOf(tree));
  assert.deepEqual(back.warnings ?? [], []);
  const read = findPerson(back, "ben")!;
  assert.deepEqual(read.parentLinks, ben.parentLinks);
  assert.deepEqual(JSON.parse(JSON.stringify(read.spouses)), [{ id: "di", status: "divorced", startDate: "1925" }]);
});

test("a display text the user wrote without details is not mistaken for details", () => {
  const tree = sample();
  const notes = notesOf(tree);
  const ben = notes.find((n) => n.path === "People/Ben.md")!;
  ben.text = ben.text.replace(/spouses:\n\s+- ".*"\n/, 'spouses:\n  - "[[Family Trees/Royal#Di|my wife Di]]"\n');
  const back = parseTreeMarkdown(serializeTree(tree, opts), notes);
  assert.deepEqual(back.warnings ?? [], []);
  // Di's own line in the tree still says divorced, so nothing is lost
  assert.equal(findPerson(back, "ben")!.spouses[0].status, "divorced");
});

test("notes written in the earlier forms are still read", () => {
  for (const spouses of [
    'spouses:\n  - "[[Family Trees/Royal#Di]], divorced, from 1925, to 1930"\n',
    'spouses:\n  - "[[Family Trees/Royal#Di]]"\nspouse details:\n  - spouse: "[[Family Trees/Royal#Di]]"\n    status: divorced\n    from: "1925"\n    to: "1930"\n',
  ]) {
    const tree = sample();
    const notes = notesOf(tree);
    const ben = notes.find((n) => n.path === "People/Ben.md")!;
    ben.text = ben.text.replace(/spouses:\n\s+- ".*"\n/, spouses);
    assert.ok(ben.text.includes(spouses));
    const back = parseTreeMarkdown(serializeTree(tree, opts), notes);
    assert.deepEqual(JSON.parse(JSON.stringify(findPerson(back, "ben")!.spouses)), [{ id: "di", status: "divorced", startDate: "1925", endDate: "1930" }]);
  }
});

test("life events in a note are one line of text each, and the older form is still read", () => {
  const tree = sample();
  const ben = findPerson(tree, "ben")!;
  ben.events = [
    { type: "Residence", date: "1920", place: "Hampton Court" },
    { type: "Military service", description: "Navy, 1940; came home" },
  ];
  const note = serializePersonNote(tree, ben, opts);
  assert.deepEqual((parseYaml(note.split("---")[1]) as { events: unknown }).events, [
    "Residence · date: 1920 · place: Hampton Court",
    "Military service · description: Navy, 1940; came home",
  ]);
  const back = parseTreeMarkdown(serializeTree(tree, opts), notesOf(tree));
  assert.deepEqual(findPerson(back, "ben")!.events, ben.events);

  const notes = notesOf(tree);
  notes[0].text = notes[0].text.replace(/events:\n(?:\s+- .*\n)+/, "events:\n  - type: Census\n    date: \"1911\"\n");
  assert.deepEqual(findPerson(parseTreeMarkdown(serializeTree(tree, opts), notes), "ben")!.events, [{ type: "Census", date: "1911" }]);
});
