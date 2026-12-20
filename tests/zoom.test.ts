import assert from "node:assert/strict";
import { mock, test } from "node:test";
import { NODE_W } from "../src/layout";
import { renderTree } from "../src/render";
import { addPerson, createPerson } from "../src/service";
import { emptyTree } from "../src/types";

/** Just enough of a browser element for D3 to draw into and receive mouse wheel events. */
class FakeElement {
  children: FakeElement[] = [];
  parentNode: FakeElement | null = null;
  attributes = new Map<string, string>();
  listeners = new Map<string, (event: unknown) => void>();
  style: Record<string, any> = {
    setProperty(name: string, value: string) { this[name] = value; },
    removeProperty() {},
    getPropertyValue(name: string) { return this[name] ?? ""; },
  };
  textContent = "";
  innerHTML = "";
  clientLeft = 0;
  onclick: any = null;
  onmousedown: any = null;
  oncontextmenu: any = null;
  onwheel: any = null;
  onkeydown: any = null;
  clientTop = 0;
  constructor(public tagName: string) {}
  get ownerDocument() { return fakeDocument; }
  get namespaceURI() { return "http://www.w3.org/2000/svg"; }
  get viewBox() {
    const [x, y, width, height] = this.attributes.get("viewBox")!.split(" ").map(Number);
    return { baseVal: { x, y, width, height } };
  }
  appendChild(child: FakeElement) { child.parentNode = this; this.children.push(child); return child; }
  insertBefore(child: FakeElement) { return this.appendChild(child); }
  setAttribute(name: string, value: unknown) { this.attributes.set(name, String(value)); }
  getAttribute(name: string) { return this.attributes.get(name) ?? null; }
  hasAttribute(name: string) { return this.attributes.has(name); }
  removeAttribute(name: string) { this.attributes.delete(name); }
  addEventListener(type: string, listener: (event: unknown) => void) { this.listeners.set(type, listener); }
  removeEventListener(type: string) { this.listeners.delete(type); }
  querySelectorAll() { return []; }
  getBoundingClientRect() { return { left: 0, top: 0 }; }
  empty() { this.children = []; }
  createDiv(o?: { cls?: string; attr?: Record<string, string> }) { return this.createEl("div", o); }
  createSpan(o?: { cls?: string; attr?: Record<string, string> }) { return this.createEl("span", o); }
  createEl(tag: string, o?: { cls?: string; attr?: Record<string, string> }) {
    const e = new FakeElement(tag);
    if (o?.cls) e.setAttribute("class", o.cls);
    for (const [k, v] of Object.entries(o?.attr ?? {})) e.setAttribute(k, v);
    return this.appendChild(e);
  }
  remove() { if (this.parentNode) this.parentNode.children = this.parentNode.children.filter((c) => c !== this); this.parentNode = null; }
  focus() {}
  findAll(match: (e: FakeElement) => boolean): FakeElement[] {
    return [...(match(this) ? [this] : []), ...this.children.flatMap((c) => c.findAll(match))];
  }
  find(match: (e: FakeElement) => boolean): FakeElement | undefined {
    return match(this) ? this : this.children.map((c) => c.find(match)).find(Boolean);
  }
}
const fakeDocument: any = {
  createElementNS: (_: string, name: string) => new FakeElement(name),
  createElement: () => ({ getContext: () => null }),
};
Object.assign(globalThis, { document: fakeDocument, SVGElement: FakeElement });

/** Where a point of an element ends up on screen, after every translate/scale above it. */
function onScreen(element: FakeElement, point: [number, number]): [number, number] {
  let [x, y] = point;
  for (let e: FakeElement | null = element; e; e = e.parentNode) {
    const transform = e.getAttribute("transform") ?? "";
    const scale = Number(/scale\(([^),]+)/.exec(transform)?.[1] ?? 1);
    const [, dx = "0", dy = "0"] = /translate\(([^,)]+),([^)]+)\)/.exec(transform) ?? [];
    [x, y] = [x * scale + Number(dx), y * scale + Number(dy)];
  }
  return [x, y];
}

test("the point under the mouse stays there while zooming with the wheel", () => {
  const tree = emptyTree();
  for (const name of ["Ann", "Bo", "Cy"]) addPerson(tree, createPerson({ name }));
  const container = new FakeElement("div");
  renderTree(container as unknown as HTMLElement, {
    tree, options: {}, colors: { extraColors: ["#000", "#000", "#000"] },
    onPersonOpen() {}, onNoteClick() {}, onNoteHover() {},
  });
  const svg = container.find((e) => e.tagName === "svg")!;
  const card = container.find((e) => e.getAttribute("class") === "ft-node")!;
  const wheel = (clientX: number, clientY: number, deltaY: number) =>
    svg.listeners.get("wheel")!.call(svg, {
      type: "wheel", currentTarget: svg, clientX, clientY, deltaY, deltaMode: 0, ctrlKey: false, button: 0,
      preventDefault() {}, stopImmediatePropagation() {},
    });

  // put the mouse over a spot on the first card, then zoom in and back out
  const spot: [number, number] = [30, 20];
  const before = onScreen(card, spot);
  for (const deltaY of [-200, -200, 300]) {
    wheel(before[0], before[1], deltaY);
    const after = onScreen(card, spot);
    assert.ok(Math.hypot(after[0] - before[0], after[1] - before[1]) < 1e-6, `moved from ${before} to ${after}`);
  }
  assert.notEqual(onScreen(card, [130, 20])[0] - onScreen(card, spot)[0], 100, "the wheel did not zoom");
});

test("zooming in and out has no limit, so big trees can be read", () => {
  const tree = emptyTree();
  addPerson(tree, createPerson({ name: "Ann" }));
  const container = new FakeElement("div");
  renderTree(container as unknown as HTMLElement, {
    tree, options: {}, colors: { extraColors: ["#000", "#000", "#000"] },
    onPersonOpen() {}, onNoteClick() {}, onNoteHover() {},
  });
  const svg = container.find((e) => e.tagName === "svg")!;
  const card = container.find((e) => e.getAttribute("class") === "ft-node")!;
  const wheel = (deltaY: number) =>
    svg.listeners.get("wheel")!.call(svg, {
      type: "wheel", currentTarget: svg, clientX: 50, clientY: 50, deltaY, deltaMode: 0, ctrlKey: false, button: 0,
      preventDefault() {}, stopImmediatePropagation() {},
    });
  const scale = () => (onScreen(card, [100, 0])[0] - onScreen(card, [0, 0])[0]) / 100;

  for (let i = 0; i < 30; i++) wheel(-500);
  assert.ok(scale() > 100, `zoomed in only to ${scale()}`);
  for (let i = 0; i < 60; i++) wheel(500);
  assert.ok(scale() < 0.01, `zoomed out only to ${scale()}`);
  assert.ok(Number.isFinite(scale()) && scale() > 0);
});

function drawRow(count: number) {
  const tree = emptyTree();
  for (let i = 0; i < count; i++) addPerson(tree, createPerson({ name: `P${i}` }));
  const container = new FakeElement("div");
  const controls = renderTree(container as unknown as HTMLElement, {
    tree, options: {}, colors: { extraColors: ["#000", "#000", "#000"] },
    onPersonOpen() {}, onNoteClick() {}, onNoteHover() {},
  })!;
  const svg = container.find((e) => e.tagName === "svg")!;
  const [, , width, height] = svg.getAttribute("viewBox")!.split(" ").map(Number);
  const cards = (() => { const all: FakeElement[] = []; const walk = (e: FakeElement) => { if ((e.getAttribute("class") ?? "").split(" ").includes("ft-node")) all.push(e); e.children.forEach(walk); }; walk(container); return all; })();
  const wheel = (deltaY: number) =>
    svg.listeners.get("wheel")!.call(svg, {
      type: "wheel", currentTarget: svg, clientX: 50, clientY: 50, deltaY, deltaMode: 0, ctrlKey: false, button: 0,
      preventDefault() {}, stopImmediatePropagation() {},
    });
  return { tree, container, controls, cards, width, height, wheel };
}

test("Fit to screen puts the whole tree back in view after zooming", () => {
  const { controls, cards, wheel } = drawRow(3);
  const start = onScreen(cards[0], [0, 0]);
  for (let i = 0; i < 5; i++) wheel(-300);
  assert.notDeepEqual(onScreen(cards[0], [0, 0]), start);
  controls.fit(false);
  const back = onScreen(cards[0], [0, 0]);
  assert.ok(Math.hypot(back[0] - start[0], back[1] - start[1]) < 1e-6, `${back} is not ${start}`);
});

test("zooming to a person centres their card and makes it big enough to read", () => {
  const { tree, controls, cards, width, height } = drawRow(12);
  const target = tree.people[7];
  assert.equal(controls.focusPerson(target.id, false), true);
  const card = cards.find((c) => (c as any).__data__?.person.id === target.id)!;
  const scale = (onScreen(card, [100, 0])[0] - onScreen(card, [0, 0])[0]) / 100;
  assert.ok(scale >= 1, `scale ${scale}`);
  const h = (card as any).__data__.h as number;
  const centre = onScreen(card, [NODE_W / 2, h / 2]);
  assert.ok(Math.abs(centre[0] - width / 2) < 1, `x ${centre[0]} vs ${width / 2}`);
  assert.ok(Math.abs(centre[1] - height / 2) < 1, `y ${centre[1]} vs ${height / 2}`);
  assert.match(card.getAttribute("class")!, /is-found/);
  assert.equal(controls.focusPerson("nobody", false), false);
});

test("redrawing after an edit or undo keeps the zoom the reader had", () => {
  const tree = emptyTree();
  addPerson(tree, createPerson({ name: "Ann" }));
  const draw = (zoom?: { k: number; x: number; y: number }) => {
    const seen: { k: number; x: number; y: number }[] = [];
    const container = new FakeElement("div");
    renderTree(container as unknown as HTMLElement, {
      tree, options: {}, colors: { extraColors: ["#000", "#000", "#000"] },
      onPersonOpen() {}, onNoteClick() {}, onNoteHover() {}, zoom, onZoom: (z) => seen.push(z),
    });
    const svg = container.find((e) => e.tagName === "svg")!;
    const card = container.find((e) => e.getAttribute("class") === "ft-node")!;
    return { svg, card, seen };
  };
  const first = draw();
  first.svg.listeners.get("wheel")!.call(first.svg, {
    type: "wheel", currentTarget: first.svg, clientX: 50, clientY: 50, deltaY: -400, deltaMode: 0, ctrlKey: false, button: 0,
    preventDefault() {}, stopImmediatePropagation() {},
  });
  const kept = first.seen[first.seen.length - 1];
  assert.ok(kept && kept.k > 1, "the zoom was not reported");
  const second = draw(kept);
  assert.deepEqual(onScreen(second.card, [10, 10]), onScreen(first.card, [10, 10]));
});

test("right-clicking a card opens a ring of placeholder options around it", () => {
  const { container, cards } = drawRow(2);
  const hasClass = (name: string) => (e: FakeElement) => (e.getAttribute("class") ?? "").split(" ").includes(name);
  const rightClick = (card: FakeElement) => {
    let prevented = false;
    card.listeners.get("contextmenu")!.call(card, { type: "contextmenu", preventDefault() { prevented = true; }, stopPropagation() {} });
    return prevented;
  };

  assert.equal(rightClick(cards[0]), true, "the normal right-click menu should not show");
  const items = container.findAll(hasClass("ft-card-menu-item"));
  assert.ok(items.length >= 4, `only ${items.length} options`);
  for (const item of items) assert.ok(item.getAttribute("data-icon"), "every option has an icon");
  // all on one circle, each at its own place
  const spots = items.map((i) => [parseFloat(i.style["--x"]), parseFloat(i.style["--y"])]);
  const radii = spots.map(([x, y]) => Math.hypot(x, y));
  assert.ok(radii.every((r) => Math.abs(r - radii[0]) < 1e-6 && r > 0), `not a circle: ${radii}`);
  assert.equal(new Set(spots.map((s) => s.map((v) => v.toFixed(3)).join())).size, items.length);

  rightClick(cards[1]);
  assert.equal(container.findAll(hasClass("ft-card-menu")).length, 1, "only one menu at a time");

  const option = container.find(hasClass("ft-card-menu-item"))!;
  option.onclick({ stopPropagation() {} });
  assert.equal(container.findAll(hasClass("ft-card-menu")).length, 0, "picking an option closes the menu");
});

test("the ring's first option creates the person's note, or opens it once it exists", () => {
  const tree = emptyTree();
  addPerson(tree, createPerson({ name: "Ann" }));
  addPerson(tree, createPerson({ name: "Ben" }));
  tree.people[1].file = "People/Ben.md";
  tree.people[1].note = "People/Ben";
  const created: string[] = [];
  const opened: string[] = [];
  const container = new FakeElement("div");
  renderTree(container as unknown as HTMLElement, {
    tree, options: {}, colors: { extraColors: ["#000", "#000", "#000"] },
    onPersonOpen() {}, onNoteClick: (link) => opened.push(link), onNoteHover() {},
    onCreateNote: (id) => created.push(id),
  });
  const cards = container.findAll((e) => (e.getAttribute("class") ?? "").split(" ").includes("ft-node"));
  const first = (card: FakeElement) => {
    card.listeners.get("contextmenu")!.call(card, { type: "contextmenu", preventDefault() {}, stopPropagation() {} });
    return container.find((e) => (e.getAttribute("class") ?? "").split(" ").includes("ft-card-menu-item"))!;
  };
  const ann = cards.find((c) => (c as any).__data__.person.id === "ann")!;
  const ben = cards.find((c) => (c as any).__data__.person.id === "ben")!;

  const create = first(ann);
  assert.equal(create.getAttribute("data-icon"), "file-plus");
  assert.match(create.getAttribute("aria-label")!, /^Create note/);
  create.onclick({ stopPropagation() {} });
  assert.deepEqual(created, ["ann"]);

  const open = first(ben);
  assert.equal(open.getAttribute("data-icon"), "file-text");
  open.onclick({ stopPropagation() {} });
  assert.deepEqual(opened, ["People/Ben"]);
});

test("the ring adds a parent, child or spouse to the card's person", () => {
  const tree = emptyTree();
  addPerson(tree, createPerson({ name: "Ann" }));
  const asked: string[] = [];
  const container = new FakeElement("div");
  renderTree(container as unknown as HTMLElement, {
    tree, options: {}, colors: { extraColors: ["#000", "#000", "#000"] },
    onPersonOpen() {}, onNoteClick() {}, onNoteHover() {},
    onAddRelative: (id, kind) => asked.push(`${id}:${kind}`),
  });
  const card = container.find((e) => (e.getAttribute("class") ?? "").split(" ").includes("ft-node"))!;
  card.listeners.get("contextmenu")!.call(card, { type: "contextmenu", preventDefault() {}, stopPropagation() {} });
  const option = (label: string) =>
    container.find((e) => (e.getAttribute("class") ?? "").split(" ").includes("ft-card-menu-item") && e.getAttribute("aria-label") === label);
  for (const [label, kind] of [["Add parent", "parent"], ["Add child", "child"], ["Add spouse", "spouse"]]) {
    const item = option(label);
    assert.ok(item, `no "${label}" option`);
    item!.onclick({ stopPropagation() {} });
    assert.equal(asked[asked.length - 1], `ann:${kind}`);
    card.listeners.get("contextmenu")!.call(card, { type: "contextmenu", preventDefault() {}, stopPropagation() {} });
  }
  assert.equal(option("Add relative (coming soon)"), undefined, "the placeholder is gone");
});

test("clicking or right-clicking a card selects that person, and the selection is drawn", () => {
  const tree = emptyTree();
  addPerson(tree, createPerson({ name: "Ann" }));
  addPerson(tree, createPerson({ name: "Ben" }));
  const selected: string[] = [];
  const draw = (selectedId?: string) => {
    const container = new FakeElement("div");
    renderTree(container as unknown as HTMLElement, {
      tree, options: {}, colors: { extraColors: ["#000", "#000", "#000"] },
      onPersonOpen() {}, onNoteClick() {}, onNoteHover() {},
      selectedId, onSelect: (id) => selected.push(id),
    });
    return container.findAll((e) => (e.getAttribute("class") ?? "").split(" ").includes("ft-node"));
  };
  const cards = draw();
  const ben = cards.find((c) => (c as any).__data__.person.id === "ben")!;
  ben.listeners.get("click")!.call(ben, { type: "click", target: { closest: () => null } });
  const ann = cards.find((c) => (c as any).__data__.person.id === "ann")!;
  ann.listeners.get("contextmenu")!.call(ann, { type: "contextmenu", preventDefault() {}, stopPropagation() {} });
  assert.deepEqual(selected, ["ben", "ann"]);

  const again = draw("ben");
  const marked = again.filter((c) => (c.getAttribute("class") ?? "").split(" ").includes("is-selected"));
  assert.deepEqual(marked.map((c) => (c as any).__data__.person.id), ["ben"]);
});

test("a guest from another tree is drawn faded, with a corner link to their own tree", () => {
  const tree = emptyTree();
  addPerson(tree, createPerson({ name: "Ann" }));
  const guest = Object.assign(createPerson({ name: "Ben", id: "Family Trees/B#Ben" }), { guest: { tree: "Family Trees/B.md", id: "ben" } });
  tree.people.push(guest);
  tree.people[0].parents = [guest.id];
  const opened: string[] = [];
  const clicked: string[] = [];
  const container = new FakeElement("div");
  renderTree(container as unknown as HTMLElement, {
    tree, options: {}, colors: { extraColors: ["#000", "#000", "#000"] },
    onPersonOpen: (id) => clicked.push(id), onNoteClick() {}, onNoteHover() {},
    onCreateNote() {},
    onGuestTree: (g) => opened.push(`${g.tree}|${g.id}`),
  });
  const cards = container.findAll((e) => (e.getAttribute("class") ?? "").split(" ").includes("ft-node"));
  const ben = cards.find((c) => (c as any).__data__.person.id === guest.id)!;
  const ann = cards.find((c) => (c as any).__data__.person.id === "ann")!;
  assert.ok(ben.getAttribute("class")!.split(" ").includes("is-guest"));
  assert.ok(!ann.getAttribute("class")!.split(" ").includes("is-guest"));

  // the corner link opens their tree; a click on the card only selects; a double-click opens the person
  const link = { closest: (sel: string) => (sel.includes("ft-card-guest-link") ? {} : null) };
  ben.listeners.get("click")!.call(ben, { type: "click", target: link, stopPropagation() {} });
  assert.deepEqual(opened, ["Family Trees/B.md|ben"]);
  ben.listeners.get("click")!.call(ben, { type: "click", target: { closest: () => null } });
  assert.deepEqual(clicked, [], "a click does not open the person");
  ben.listeners.get("dblclick")!.call(ben, { type: "dblclick", target: { closest: () => null } });
  assert.deepEqual(clicked, [guest.id]);

  // the ring offers their tree instead of making a note here
  ben.listeners.get("contextmenu")!.call(ben, { type: "contextmenu", preventDefault() {}, stopPropagation() {} });
  const labels = container.findAll((e) => (e.getAttribute("class") ?? "").split(" ").includes("ft-card-menu-item")).map((e) => e.getAttribute("aria-label"));
  assert.ok(labels.includes("Open in its tree"));
  assert.ok(!labels.some((l) => /^Create note/.test(l ?? "")));
});

test("hovering or clicking a card lights up its parents' lines and cards, and the others fade", (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const tree = emptyTree();
  for (const [id, name] of [["ann", "Ann"], ["bo", "Bo"], ["cy", "Cy"], ["di", "Di"], ["ed", "Ed"]]) addPerson(tree, createPerson({ id, name }));
  const by = (id: string) => tree.people.find((p) => p.id === id)!;
  by("cy").parents = ["ann", "bo"];
  by("di").parents = ["ann", "bo"];
  by("ann").spouses = [{ id: "bo", status: "married" }];
  by("bo").spouses = [{ id: "ann", status: "married" }];

  const container = new FakeElement("div");
  renderTree(container as unknown as HTMLElement, {
    tree, options: {}, colors: { extraColors: ["#000", "#000", "#000"] },
    onPersonOpen() {}, onNoteClick() {}, onNoteHover() {},
  });
  const has = (e: FakeElement, cls: string) => (e.getAttribute("class") ?? "").split(" ").includes(cls);
  const svg = container.find((e) => e.tagName === "svg")!;
  const cards = container.findAll((e) => has(e, "ft-node"));
  const card = (id: string) => cards.find((c) => (c as any).__data__.person.id === id)!;
  const lines = container.findAll((e) => has(e, "ft-parent"));
  const withClass = (cls: string) => cards.filter((c) => has(c, cls)).map((c) => (c as any).__data__.person.id).sort();
  const fire = (e: FakeElement, type: string) => e.listeners.get(type)!.call(e, { type, target: { closest: () => null } });

  assert.ok(!has(svg, "has-focus"));
  fire(card("cy"), "mouseenter");
  assert.ok(has(svg, "has-focus"));
  assert.deepEqual(withClass("is-parent"), ["ann", "bo"]);
  assert.deepEqual(withClass("is-sibling"), ["di"]);
  assert.deepEqual(withClass("is-related"), ["ann", "bo", "cy", "di"], "the person, parents and sister stay clear; Ed fades");
  const up = lines.filter((l) => has(l, "is-up")).map((l) => (l as any).__data__.children);
  assert.ok(up.every((c: string[]) => c.includes("cy")), "only lines that lead to Cy");
  assert.ok(up.some((c: string[]) => c.length === 1), "Cy's own drop is lit");
  assert.ok(!lines.some((l) => has(l, "is-up") && (l as any).__data__.children.join() === "di"), "Di's drop is not lit as strongly");
  const dropToDi = lines.find((l) => (l as any).__data__.children.join() === "di")!;
  assert.ok(has(dropToDi, "is-down") && !has(dropToDi, "is-up"), "but it is lit softly, so the family reads as a whole");
  assert.ok(lines.every((l) => !(has(l, "is-up") && has(l, "is-down"))), "a line is never lit both ways");

  fire(card("cy"), "mouseleave");
  assert.ok(!has(svg, "has-focus"), "nothing stays lit after the mouse leaves");

  fire(card("ann"), "mouseenter");
  assert.deepEqual(withClass("is-child"), ["cy", "di"]);
  assert.ok(lines.every((l) => has(l, "is-down")), "all of Ann's children's lines are lit more softly");
  fire(card("ann"), "mouseleave");

  // a click keeps the highlight until the background is clicked
  fire(card("cy"), "click");
  fire(card("cy"), "mouseleave");
  assert.ok(has(svg, "has-focus"));
  assert.deepEqual(withClass("is-parent"), ["ann", "bo"]);
  fire(card("ed"), "mouseenter");
  assert.deepEqual(withClass("is-related"), ["ed"], "hovering another card shows theirs meanwhile");
  fire(card("ed"), "mouseleave");
  assert.deepEqual(withClass("is-parent"), ["ann", "bo"], "and Cy's comes back");
  fire(svg, "click");
  assert.ok(!has(svg, "has-focus"));
});

test("half-brothers and sisters are lit too, with the lines from the parent they share", () => {
  const tree = emptyTree();
  for (const [id, name] of [["ann", "Ann"], ["bo", "Bo"], ["cy", "Cy"], ["di", "Di"], ["ed", "Ed"], ["fay", "Fay"]]) addPerson(tree, createPerson({ id, name }));
  const by = (id: string) => tree.people.find((p) => p.id === id)!;
  by("cy").parents = ["ann", "bo"];
  by("di").parents = ["ann", "ed"]; // Cy's half-brother through Ann
  by("fay").parents = ["bo", "ed"]; // Cy's half-sister through Bo
  const container = new FakeElement("div");
  renderTree(container as unknown as HTMLElement, {
    tree, options: {}, colors: { extraColors: ["#000", "#000", "#000"] },
    onPersonOpen() {}, onNoteClick() {}, onNoteHover() {},
  });
  const has = (e: FakeElement, cls: string) => (e.getAttribute("class") ?? "").split(" ").includes(cls);
  const cards = container.findAll((e) => has(e, "ft-node"));
  const card = (id: string) => cards.find((c) => (c as any).__data__.person.id === id)!;
  card("cy").listeners.get("mouseenter")!.call(card("cy"), { type: "mouseenter" });
  assert.deepEqual(cards.filter((c) => has(c, "is-sibling")).map((c) => (c as any).__data__.person.id).sort(), ["di", "fay"]);
  const soft = container.findAll((e) => has(e, "ft-parent") && has(e, "is-down"));
  const kidsLit = new Set(soft.flatMap((l) => (l as any).__data__.children));
  assert.ok(kidsLit.has("di") && kidsLit.has("fay"), "the drops to both half-siblings are lit");
});

test("a clicked card's family stays lit for a few seconds, and only fades while the mouse is off the cards", () => {
  mock.timers.enable({ apis: ["setTimeout"] });
  try {
    const tree = emptyTree();
    for (const [id, name] of [["ann", "Ann"], ["cy", "Cy"]]) addPerson(tree, createPerson({ id, name }));
    tree.people.find((p) => p.id === "cy")!.parents = ["ann"];
    const container = new FakeElement("div");
    renderTree(container as unknown as HTMLElement, {
      tree, options: {}, colors: { extraColors: ["#000", "#000", "#000"] },
      onPersonOpen() {}, onNoteClick() {}, onNoteHover() {},
    });
    const has = (e: FakeElement, cls: string) => (e.getAttribute("class") ?? "").split(" ").includes(cls);
    const svg = container.find((e) => e.tagName === "svg")!;
    const cy = container.findAll((e) => has(e, "ft-node")).find((c) => (c as any).__data__.person.id === "cy")!;
    const fire = (type: string) => cy.listeners.get(type)!.call(cy, { type, target: { closest: () => null } });

    // clicked, then the mouse leaves: still lit a moment, then gone
    fire("mouseenter");
    fire("click");
    fire("mouseleave");
    mock.timers.tick(3999);
    assert.ok(has(svg, "has-focus"), "still lit just before the time is up");
    mock.timers.tick(1);
    assert.ok(!has(svg, "has-focus"), "faded once the time is up");

    // clicked and the mouse stays on a card: it does not fade, and the time starts again when it leaves
    fire("mouseenter");
    fire("click");
    mock.timers.tick(20000);
    assert.ok(has(svg, "has-focus"), "stays lit while the mouse is over a card");
    fire("mouseleave");
    assert.ok(has(svg, "has-focus"), "still lit right after leaving");
    mock.timers.tick(3999);
    assert.ok(has(svg, "has-focus"));
    mock.timers.tick(1);
    assert.ok(!has(svg, "has-focus"), "faded a few seconds after the mouse left");
  } finally {
    mock.timers.reset();
  }
});

test("a click only selects a card; a double-click or the ring's Edit button opens the person", () => {
  const tree = emptyTree();
  addPerson(tree, createPerson({ id: "ann", name: "Ann" }));
  addPerson(tree, createPerson({ id: "ben", name: "Ben" }));
  const opened: string[] = [];
  const selected: string[] = [];
  const container = new FakeElement("div");
  renderTree(container as unknown as HTMLElement, {
    tree, options: {}, colors: { extraColors: ["#000", "#000", "#000"] },
    onPersonOpen: (id) => opened.push(id), onNoteClick() {}, onNoteHover() {},
    onSelect: (id) => selected.push(id),
  });
  const cards = container.findAll((e) => (e.getAttribute("class") ?? "").split(" ").includes("ft-node"));
  const card = (id: string) => cards.find((c) => (c as any).__data__.person.id === id)!;
  const event = (type: string) => ({ type, target: { closest: () => null }, preventDefault() {}, stopPropagation() {} });

  card("ann").listeners.get("click")!.call(card("ann"), event("click"));
  assert.deepEqual(selected, ["ann"]);
  assert.deepEqual(opened, [], "clicking does not open the editor");

  card("ben").listeners.get("dblclick")!.call(card("ben"), event("dblclick"));
  assert.deepEqual(opened, ["ben"], "double-clicking opens it");

  card("ann").listeners.get("contextmenu")!.call(card("ann"), event("contextmenu"));
  const edit = container.find((e) => e.getAttribute("aria-label") === "Edit")!;
  assert.ok(edit, "the ring has a working Edit button");
  assert.equal(edit.getAttribute("data-icon"), "pencil");
  edit.onclick({ stopPropagation() {} });
  assert.deepEqual(opened, ["ben", "ann"]);
});
