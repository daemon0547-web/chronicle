import { CARD_LINE_H, cardContent, DEFAULT_CARD_FIELDS } from "./cardFields";
import { reduceCrossings } from "./crossings";
import { chooseAnchor, sideKeys } from "./sides";
import { formatDate } from "./dates";
import { dateKey, numbersWhenOutOfOrder, sortByDate } from "./order";
import { Person, SpouseRelation } from "./types";

/**
 * Pure layout engine. No DOM, no d3: takes people, returns coordinates and
 * pre-routed line paths. Everything is recomputed from scratch on every
 * render, so any data change (names, dates, relations) re-flows the tree.
 */

export const NODE_W = 140;
export const NODE_H = 120; // legacy default, real heights come from cardHeight()

/** Card height from what it shows. Keep in sync with styles.css (.ft-card). */
export function cardHeight(p: Person, fields: readonly string[] = DEFAULT_CARD_FIELDS, maskLiving = false, people?: ReadonlyMap<string, Person>): number {
  const { photo, lines } = cardContent(p, fields, maskLiving, people);
  let h = 45; // name + padding
  if (photo) h += 100;
  for (const line of lines) h += line.id === "dates" ? 20 : CARD_LINE_H;
  return h;
}

const SIBLING_GAP = 40; // gap between non-spouse neighbours inside a row
const UNIT_GAP = 50; // gap between different family units in a row
const MIN_COUPLE_GAP = 60; // min free middle space between two adjacent spouses
const LABEL_PAD = 16; // breathing room around a marriage label
const MIN_ROW_GAP = 90; // min vertical space between generations
const BUS_PAD = 22; // card bottom → first child bus lane
const BUS_STEP = 12; // between parallel child bus lanes
const PORT_STEP = 7; // vertical spacing of spouse lines leaving the same card side
const SLOT_FIRST = 14; // card edge → first vertical turn of a spouse line
const SLOT_STEP = 9; // between parallel vertical turns
const SPOUSE_PAD = 18; // card top → first spouse lane
const SPOUSE_STEP = 18; // between spouse lanes (room for a label in between)

export type TextMeasure = (text: string) => number;

export interface NodeBox {
  person: Person;
  x: number;
  y: number;
  h: number;
}

export interface SpouseLine {
  key: string;
  relation: SpouseRelation;
  label: string;
  path: string;
  labelX: number;
  labelY: number;
}

/** An order number drawn on a person's line, only where positions can't show the order. */
export interface OrderMark {
  kind: "child" | "spouse";
  personId: string;
  label: string;
  x: number;
  y: number;
}

/**
 * One piece of a parent-to-child line. Only the drop into a child has a kind.
 * `parents` and `children` say whose line it is: the stems and the bar belong to all
 * the children of the family, a drop to one child only.
 */
export interface ParentPath {
  path: string;
  parents: string[];
  children: string[];
  kind?: "adoptive" | "foster";
}

export interface LayoutResult {
  orderMarks: OrderMark[];
  nodes: NodeBox[];
  spouseLines: SpouseLine[];
  parentPaths: ParentPath[];
  width: number;
  height: number;
  minX: number;
  minY: number;
}

/** A couple living in the same unit, with its pre-computed routing slots. */
interface Couple {
  key: string;
  rel: SpouseRelation;
  label: string;
  l: Person; // left person
  r: Person; // right person
  adjacent: boolean;
  lane: number; // lane above the row (non-adjacent only)
  lPortDy: number; // y offset from card middle where the line leaves l
  rPortDy: number; // y offset from card middle where the line enters r
  exitDx: number; // distance from l's right edge to the upward turn
  entryDx: number; // distance from r's left edge to the downward turn
}

interface Unit {
  members: Person[];
  offsets: number[]; // left offset of each member inside the unit
  zones: { left: number; right: number }[]; // per gap i: slot zone widths next to member i / i+1
  couples: Couple[];
  lanes: number;
  width: number;
  gen: number;
  x: number;
}

interface Group {
  key: string;
  parents: Person[];
  children: Person[];
}

interface Pt {
  x: number;
  y: number;
}

export const pairKey = (a: string, b: string): string => (a < b ? `${a}|${b}` : `${b}|${a}`);
const avg = (xs: number[]) => xs.reduce((s, v) => s + v, 0) / xs.length;
/** Past this many units the crossing polish is skipped, so a huge tree still draws quickly. */
const MAX_POLISHED_UNITS = 400;
const clamp = (v: number, lo: number, hi: number) => (lo > hi ? (lo + hi) / 2 : Math.max(lo, Math.min(hi, v)));

export function relationLabel(rel: SpouseRelation): string {
  return [formatDate(rel.startDate), formatDate(rel.endDate)].filter(Boolean).join("–");
}

/**
 * Places everyone. The tree grows upward from an anchor person (named in `anchorName`, or else
 * the person with the most known ancestors), so each side of their family keeps to its own side.
 */
export function computeLayout(people: Person[], measure: TextMeasure, cardFields: readonly string[] = DEFAULT_CARD_FIELDS, maskLiving = false, anchorName = ""): LayoutResult {
  const byId = new Map(people.map((p) => [p.id, p]));
  const gen = computeGenerations(people, byId);

  // ---- merged spouse relations (both sides may hold data; prefer the richer one)
  const relations = new Map<string, SpouseRelation>();
  for (const p of people) {
    for (const s of p.spouses) {
      if (!byId.has(s.id)) continue;
      const key = pairKey(p.id, s.id);
      const prev = relations.get(key);
      if (!prev || (!relationLabel(prev) && relationLabel(s))) relations.set(key, s);
    }
  }
  const areSpouses = (a: string, b: string) => relations.has(pairKey(a, b));

  // ---- units: spouse-connected components within the same generation
  const units: Unit[] = [];
  const unitOf = new Map<string, Unit>();
  const seen = new Set<string>();
  for (const p of [...people].sort((a, b) => a.id.localeCompare(b.id))) {
    if (seen.has(p.id)) continue;
    const g = gen.get(p.id)!;
    const comp: Person[] = [];
    const queue = [p];
    seen.add(p.id);
    while (queue.length) {
      const cur = queue.shift()!;
      comp.push(cur);
      for (const s of cur.spouses) {
        const sp = byId.get(s.id);
        if (sp && !seen.has(sp.id) && gen.get(sp.id) === g) {
          seen.add(sp.id);
          queue.push(sp);
        }
      }
    }
    const unit = buildUnit(orderChain(comp, areSpouses), g, relations, measure);
    units.push(unit);
    for (const m of unit.members) unitOf.set(m.id, unit);
  }

  const coupleOf = new Map<string, Couple>();
  for (const u of units) for (const c of u.couples) coupleOf.set(c.key, c);

  const rowIds = [...new Set(units.map((u) => u.gen))].sort((a, b) => a - b);
  const rows = new Map<number, Unit[]>();
  for (const g of rowIds) rows.set(g, units.filter((u) => u.gen === g));

  const left = (p: Person) => {
    const u = unitOf.get(p.id)!;
    return u.x + u.offsets[u.members.indexOf(p)];
  };
  const center = (p: Person) => left(p) + NODE_W / 2;
  const gapZone = (c: Couple) => {
    const u = unitOf.get(c.l.id)!;
    return u.zones[u.members.indexOf(c.l)];
  };

  // ---- parent groups (children sharing the same set of visible parents)
  const groupMap = new Map<string, Group>();
  for (const p of people) {
    const parents = p.parents.map((id) => byId.get(id)).filter((x): x is Person => !!x);
    if (!parents.length) continue;
    const key = parents.map((x) => x.id).sort().join("|");
    let grp = groupMap.get(key);
    if (!grp) groupMap.set(key, (grp = { key, parents, children: [] }));
    grp.children.push(p);
  }
  const groups = [...groupMap.values()];
  // lookups used on every pass below; groups and units no longer change from here
  const groupsOfParent = new Map<Person, Group[]>();
  const groupOfChild = new Map<Person, Group>();
  const groupsOfUnit = new Map<Unit, Group[]>();
  for (const grp of groups) {
    for (const parent of new Set(grp.parents)) {
      const list = groupsOfParent.get(parent);
      if (list) list.push(grp);
      else groupsOfParent.set(parent, [grp]);
    }
    for (const child of grp.children) if (!groupOfChild.has(child)) groupOfChild.set(child, grp);
    for (const u of new Set(grp.parents.map((x) => unitOf.get(x.id)))) {
      if (!u) continue;
      const list = groupsOfUnit.get(u);
      if (list) list.push(grp);
      else groupsOfUnit.set(u, [grp]);
    }
  }
  const groupCouple = (grp: Group): Couple | undefined =>
    grp.parents.length === 2 ? coupleOf.get(pairKey(grp.parents[0].id, grp.parents[1].id)) : undefined;

  /** Where a group's line(s) start, x only, in a neutral position (used to place cards). */
  const nominalX = (grp: Group): number => {
    const c = groupCouple(grp);
    if (!c) return avg(grp.parents.map(center));
    if (c.adjacent) {
      const z = gapZone(c);
      return (left(c.l) + NODE_W + z.left + left(c.r) - z.right) / 2;
    }
    // non-adjacent: children sit under the entry segment, next to the right-hand partner
    return left(c.r) - c.entryDx / 2;
  };

  // ---- family sides: where each unit above the anchor belongs among the others of its row
  const unitKey = new Map<Unit, number>();
  const anchor = chooseAnchor(people, gen, anchorName);
  if (anchor) {
    const keys = sideKeys(people, anchor, (id) => unitOf.get(id)!.members);
    for (const u of units) {
      const own = u.members.map((m) => keys.get(m.id)).filter((k): k is number => k !== undefined);
      if (own.length) unitKey.set(u, avg(own));
    }
  }
  /** Puts the units that have a place in the family in that order, within the spots they already occupy. */
  const keepSides = (row: Unit[]) => {
    const spots: number[] = [];
    const keyed: Unit[] = [];
    row.forEach((u, i) => {
      if (unitKey.has(u)) {
        spots.push(i);
        keyed.push(u);
      }
    });
    keyed.sort((a, b) => unitKey.get(a)! - unitKey.get(b)! || a.x - b.x);
    spots.forEach((spot, i) => (row[spot] = keyed[i]));
  };

  // ---- initial placement: pack each row
  for (const g of rowIds) {
    keepSides(rows.get(g)!);
    packRow(rows.get(g)!, rows.get(g)!.map(() => 0));
  }

  /** A person's birth as a number, worked out once. */
  const birthKeys = new Map<string, number | undefined>();
  const birthKey = (p: Person): number | undefined => {
    if (!birthKeys.has(p.id)) birthKeys.set(p.id, dateKey(p.birth));
    return birthKeys.get(p.id);
  };
  /** Dated children of a list that live in this row, oldest first (ties keep their current order). */
  const byBirth = (children: Person[], row: Unit[]) => {
    const place = new Map<Unit, number>();
    row.forEach((u, i) => place.has(u) || place.set(u, i));
    return children
      .filter((c) => birthKey(c) !== undefined && place.has(unitOf.get(c.id)!))
      .sort((a, b) => birthKey(a)! - birthKey(b)! || place.get(unitOf.get(a.id)!)! - place.get(unitOf.get(b.id)!)!);
  };
  /** Moves the units of these children into that order, within the places they already occupy. */
  const arrange = (row: Unit[], ordered: Person[]) => {
    const wanted = [...new Set(ordered.map((c) => unitOf.get(c.id)!))];
    const slots = wanted.map((u) => row.indexOf(u)).sort((a, b) => a - b);
    slots.forEach((slot, i) => (row[slot] = wanted[i]));
  };
  /**
   * True when a parent's children from different partners can read oldest to newest without
   * crossing lines: each partner's children are born in one run, and the runs follow the
   * partners from left to right.
   */
  const runsFollowPartners = (parent: Person, ordered: Person[]) => {
    const runs: Group[] = [];
    for (const child of ordered) {
      const grp = groupOfChild.get(child)!;
      if (runs[runs.length - 1] === grp) continue;
      if (runs.includes(grp)) return false;
      runs.push(grp);
    }
    const partnerX = runs.map((g) => center(g.parents.find((p) => p !== parent) ?? parent));
    return partnerX.every((x, i) => i === 0 || x > partnerX[i - 1]);
  };
  const orderSiblings = (row: Unit[]) => {
    for (const grp of groups) arrange(row, byBirth(grp.children, row));
    for (const parent of people) {
      const own = groupsOfParent.get(parent) ?? [];
      if (own.length < 2) continue;
      const ordered = byBirth(own.flatMap((g) => g.children), row);
      if (runsFollowPartners(parent, ordered)) arrange(row, ordered);
    }
  };

  // ---- iterative barycentric placement
  const topDown = (reorder: boolean) => {
    for (const g of rowIds) {
      const row = rows.get(g)!;
      const wishes = new Map<Unit, number[]>();
      for (const grp of groups) {
        const kids = grp.children.filter((c) => gen.get(c.id) === g);
        if (!kids.length) continue;
        const kidUnits = [...new Set(kids.map((k) => unitOf.get(k.id)!))].sort((a, b) => a.x - b.x);
        const rel = new Map<Unit, number>();
        let x = 0;
        for (const u of kidUnits) {
          rel.set(u, x);
          x += u.width + UNIT_GAP;
        }
        const kidCenters = kids.map((k) => {
          const u = unitOf.get(k.id)!;
          return rel.get(u)! + u.offsets[u.members.indexOf(k)] + NODE_W / 2;
        });
        const shift = nominalX(grp) - avg(kidCenters);
        for (const u of kidUnits) {
          if (!wishes.has(u)) wishes.set(u, []);
          wishes.get(u)!.push(rel.get(u)! + shift);
        }
      }
      if (!wishes.size) continue;
      const targets = row.map((u) => (wishes.has(u) ? avg(wishes.get(u)!) : u.x));
      if (reorder) {
        sortRow(row, targets);
        orderSiblings(row);
        keepSides(row);
      }
      packRow(row, row.map((u) => (wishes.has(u) ? avg(wishes.get(u)!) : u.x)));
    }
  };

  const bottomUp = () => {
    for (const g of [...rowIds].reverse()) {
      const row = rows.get(g)!;
      const target = new Map<Unit, number>();
      for (const u of row) {
        const deltas: number[] = [];
        for (const grp of groupsOfUnit.get(u) ?? []) deltas.push(avg(grp.children.map(center)) - nominalX(grp));
        target.set(u, deltas.length ? u.x + avg(deltas) : u.x);
      }
      const hasParents = (u: Unit) => u.members.some((m) => m.parents.some((id) => byId.has(id)));
      if (!row.some(hasParents)) sortRow(row, row.map((u) => target.get(u)!));
      else {
        // units without parents have nothing holding them in place: move each next to its children
        const middle = (u: Unit) => target.get(u)! + u.width / 2;
        for (const u of row.filter((u) => !hasParents(u) && target.get(u) !== u.x)) {
          row.splice(row.indexOf(u), 1);
          const at = row.findIndex((other) => middle(other) > middle(u));
          row.splice(at === -1 ? row.length : at, 0, u);
        }
      }
      keepSides(row);
      packRow(row, row.map((u) => target.get(u)!));
    }
  };

  for (let i = 0; i < 12; i++) {
    topDown(true);
    bottomUp();
  }

  // ---- polish: move people to the spot in their row where the fewest parent and child lines cross
  if (units.length <= MAX_POLISHED_UNITS) {
    const links: [Unit, Unit][] = [];
    for (const grp of groups) {
      for (const parentUnit of new Set(grp.parents.map((x) => unitOf.get(x.id)!))) {
        for (const childUnit of new Set(grp.children.map((c) => unitOf.get(c.id)!))) {
          if (parentUnit !== childUnit && parentUnit.gen < childUnit.gen) links.push([parentUnit, childUnit]);
        }
      }
    }
    const unitsOfParent = new Map<string, Unit[]>();
    for (const u of units) {
      for (const id of new Set(u.members.flatMap((m) => m.parents))) {
        const list = unitsOfParent.get(id);
        if (list) list.push(u);
        else unitsOfParent.set(id, [u]);
      }
    }
    reduceCrossings(
      rows,
      rowIds,
      links,
      {
        sideOf: (u) => unitKey.get(u),
        bornOf: (u) => {
          const keys = u.members.map((m) => birthKey(m)).filter((k): k is number => k !== undefined);
          return keys.length ? Math.min(...keys) : undefined;
        },
        siblingsOf: (u) => [...new Set(u.members.flatMap((m) => m.parents).flatMap((id) => unitsOfParent.get(id) ?? []))].filter((v) => v !== u && v.gen === u.gen),
      },
      (row, spots) => packRow(row, spots)
    );
  }
  topDown(false);

  // ---- vertical placement: each gap = child buses (top part) + next row's spouse lanes (bottom part)
  const spouseSpace = (g: number) => {
    const lanes = Math.max(0, ...rows.get(g)!.map((u) => u.lanes));
    return lanes ? SPOUSE_PAD + lanes * SPOUSE_STEP : 0;
  };
  const hOf = new Map(people.map((p) => [p.id, cardHeight(p, cardFields, maskLiving, byId)]));
  const rowH = new Map<number, number>();
  const rowMinH = new Map<number, number>();
  for (const p of people) {
    const g = gen.get(p.id)!;
    rowH.set(g, Math.max(rowH.get(g) ?? 0, hOf.get(p.id)!));
    rowMinH.set(g, Math.min(rowMinH.get(g) ?? Infinity, hOf.get(p.id)!));
  }
  const busLaneOf = new Map<Group, number>();
  const rowY = new Map<number, number>();
  let y = spouseSpace(rowIds[0]);
  const minY = 0;
  rowIds.forEach((g, idx) => {
    rowY.set(g, y);
    const nextG = rowIds[idx + 1];
    if (nextG === undefined) return;
    const gapGroups = groups.filter((grp) => grp.children.some((c) => gen.get(c.id) === nextG));
    const lanes = assignLanes(gapGroups, (grp) => {
      const xs = [nominalX(grp), ...grp.children.filter((c) => gen.get(c.id) === nextG).map(center)];
      return [Math.min(...xs) - 30, Math.max(...xs) + 30];
    });
    let maxLane = -1;
    for (const [grp, lane] of lanes) {
      busLaneOf.set(grp, lane);
      maxLane = Math.max(maxLane, lane);
    }
    const busSpace = BUS_PAD + Math.max(0, maxLane) * BUS_STEP + 16;
    y += rowH.get(g)! + Math.max(MIN_ROW_GAP, busSpace + spouseSpace(nextG) + 8);
  });
  const top = (p: Person) => rowY.get(gen.get(p.id)!)!;
  const hgt = (p: Person) => hOf.get(p.id)!;
  // Spouse lines of a row run at one shared height that hits every card in the row,
  // so it's based on the shortest card. Ports stack upward from it and are squeezed
  // if the shortest card doesn't have room for all of them.
  const rowLineY = (g: number) => Math.max(14, Math.min(rowMinH.get(g)! / 2 + 8, rowMinH.get(g)! - 10));
  const portScale = new Map<number, number>();
  for (const g of rowIds) {
    let maxPorts = 0;
    for (const u of rows.get(g)!) for (const c of u.couples) maxPorts = Math.max(maxPorts, -c.lPortDy / PORT_STEP, -c.rPortDy / PORT_STEP);
    const room = rowLineY(g) - 6;
    portScale.set(g, maxPorts ? Math.min(1, room / (maxPorts * PORT_STEP)) : 1);
  }
  const mid = (p: Person) => top(p) + rowLineY(gen.get(p.id)!);
  const port = (p: Person, dy: number) => mid(p) + dy * portScale.get(gen.get(p.id)!)!;

  // ---- nodes
  const nodes: NodeBox[] = people.map((p) => ({ person: p, x: left(p), y: top(p), h: hgt(p) }));

  // ---- spouse lines
  const spouseLines: SpouseLine[] = [];
  /** Where a number goes on each spouse line, next to the card of the given person. */
  const lineEnds = new Map<string, Map<string, Pt>>();
  const setEnds = (key: string, l: Person, lEnd: Pt, r: Person, rEnd: Pt) => lineEnds.set(key, new Map([[l.id, lEnd], [r.id, rEnd]]));
  for (const [key, relation] of relations) {
    const label = relationLabel(relation);
    const c = coupleOf.get(key);
    if (!c) {
      // different generations: soft curve between the facing sides
      const [aId, bId] = key.split("|");
      const [l, r] = left(byId.get(aId)!) <= left(byId.get(bId)!) ? [byId.get(aId)!, byId.get(bId)!] : [byId.get(bId)!, byId.get(aId)!];
      const x1 = left(l) + NODE_W;
      const x2 = left(r);
      const k = Math.max(40, Math.abs(mid(r) - mid(l)) / 2);
      setEnds(key, l, { x: x1 + 9, y: mid(l) }, r, { x: x2 - 9, y: mid(r) });
      spouseLines.push({
        key,
        relation,
        label,
        path: `M${x1},${mid(l)} C${x1 + k},${mid(l)} ${x2 - k},${mid(r)} ${x2},${mid(r)}`,
        labelX: (x1 + x2) / 2,
        labelY: (mid(l) + mid(r)) / 2 - 8,
      });
      continue;
    }
    const lRight = left(c.l) + NODE_W;
    const rLeft = left(c.r);
    if (c.adjacent) {
      const z = gapZone(c);
      setEnds(key, c.l, { x: lRight + 9, y: mid(c.l) }, c.r, { x: rLeft - 9, y: mid(c.r) });
      spouseLines.push({
        key,
        relation,
        label,
        path: `M${lRight},${mid(c.l)} H${rLeft}`,
        labelX: (lRight + z.left + rLeft - z.right) / 2,
        labelY: mid(c.l) - 8,
      });
    } else {
      // side → straight out → up to its lane → across → down → into the partner's side
      const y1 = port(c.l, c.lPortDy);
      const y2 = port(c.r, c.rPortDy);
      const xUp = lRight + c.exitDx;
      const xDown = rLeft - c.entryDx;
      const laneY = top(c.l) - SPOUSE_PAD - c.lane * SPOUSE_STEP;
      setEnds(key, c.l, { x: lRight + 8, y: y1 }, c.r, { x: rLeft - 8, y: y2 });
      spouseLines.push({
        key,
        relation,
        label,
        path: `M${lRight},${y1} H${xUp} V${laneY} H${xDown} V${y2} H${rLeft}`,
        labelX: (xUp + xDown) / 2,
        labelY: laneY - 5,
      });
    }
  }

  // ---- parent → child lines: anchor(s) → bus lane → each child
  const anchors = (grp: Group): Pt[] => {
    const c = groupCouple(grp);
    const target = avg(grp.children.map(center));
    if (!c) return grp.parents.map((p) => ({ x: center(p), y: top(p) + hgt(p) }));
    const lRight = left(c.l) + NODE_W;
    const rLeft = left(c.r);
    if (c.adjacent) {
      // slides along the free middle of the gap toward the children
      const z = gapZone(c);
      return [{ x: clamp(target, lRight + z.left + 8, rLeft - z.right - 8), y: mid(c.l) }];
    }
    // two candidate segments: leaving l, or entering r — take whichever is closer to the children
    const a: Pt = { x: clamp(target, lRight + 6, lRight + c.exitDx - 4), y: port(c.l, c.lPortDy) };
    const b: Pt = { x: clamp(target, rLeft - c.entryDx + 4, rLeft - 6), y: port(c.r, c.rPortDy) };
    return [Math.abs(a.x - target) < Math.abs(b.x - target) ? a : b];
  };

  const parentPaths: ParentPath[] = [];
  // adoptive wins over foster when a child has both kinds of parent in one family
  const kindOf = (child: Person, parents: Person[]): ParentPath["kind"] => {
    const kinds = parents.map((p) => child.parentLinks?.find((l) => l.id === p.id)?.kind);
    return kinds.includes("adoptive") ? "adoptive" : kinds.includes("foster") ? "foster" : undefined;
  };
  for (const grp of groups) {
    // buses run below the tallest card of the parents' row, so drops never cut through a card
    const parentRowBottom = Math.max(...grp.parents.map((p) => top(p) + rowH.get(gen.get(p.id)!)!));
    const kids = grp.children;
    const childTop = Math.min(...kids.map(top));
    const lane = busLaneOf.get(grp) ?? 0;
    const busY = Math.min(parentRowBottom + BUS_PAD + lane * BUS_STEP, childTop - SPOUSE_PAD);
    const pts = anchors(grp);
    const whose = { parents: grp.parents.map((p) => p.id), children: kids.map((k) => k.id) };
    for (const pt of pts) parentPaths.push({ path: `M${pt.x},${pt.y} V${busY}`, ...whose });
    const all = [...pts.map((p) => p.x), ...kids.map(center)];
    const lo = Math.min(...all);
    const hi = Math.max(...all);
    if (hi - lo > 0.5) parentPaths.push({ path: `M${lo},${busY} H${hi}`, ...whose });
    for (const k of kids) {
      const kind = kindOf(k, grp.parents);
      parentPaths.push({ path: `M${center(k)},${busY} V${top(k)}`, parents: whose.parents, children: [k.id], ...(kind ? { kind } : {}) });
    }
  }

  // ---- order numbers, only where left-to-right positions don't match the dates
  const orderMarks: OrderMark[] = [];
  const childNumbers = new Map<Person, Set<number>>();
  // children and partners in the order of `people`, each once
  const kidsOf = new Map<string, Person[]>();
  const partnersOf = new Map<string, Person[]>();
  const spouseIds = new Map<string, Set<string>>();
  for (const key of relations.keys()) {
    const [a, b] = key.split("|");
    if (!spouseIds.has(a)) spouseIds.set(a, new Set());
    if (!spouseIds.has(b)) spouseIds.set(b, new Set());
    spouseIds.get(a)!.add(b);
    spouseIds.get(b)!.add(a);
  }
  for (const q of people) {
    for (const parent of new Set(q.parents)) {
      const list = kidsOf.get(parent);
      if (list) list.push(q);
      else kidsOf.set(parent, [q]);
    }
    for (const other of spouseIds.get(q.id) ?? []) {
      const list = partnersOf.get(other);
      if (list) list.push(q);
      else partnersOf.set(other, [q]);
    }
  }
  for (const parent of people) {
    const kids = kidsOf.get(parent.id) ?? [];
    const numbers = numbersWhenOutOfOrder(kids.map((k) => ({ id: k.id, date: k.birth, x: center(k) })));
    for (const [id, n] of numbers ?? []) {
      const kid = byId.get(id)!;
      if (!childNumbers.has(kid)) childNumbers.set(kid, new Set());
      childNumbers.get(kid)!.add(n);
    }
  }
  // Half-siblings can rank differently for each parent; then both numbers are shown.
  for (const [kid, numbers] of childNumbers) {
    orderMarks.push({ kind: "child", personId: kid.id, label: [...numbers].sort((a, b) => a - b).join("/"), x: center(kid), y: top(kid) - 10 });
  }
  for (const person of people) {
    const partners = partnersOf.get(person.id) ?? [];
    const numbers = numbersWhenOutOfOrder(partners.map((q) => ({ id: q.id, date: relations.get(pairKey(person.id, q.id))!.startDate, x: center(q) })));
    for (const [id, n] of numbers ?? []) {
      const end = lineEnds.get(pairKey(person.id, id))!.get(id)!;
      orderMarks.push({ kind: "spouse", personId: id, label: String(n), x: end.x, y: end.y });
    }
  }

  let minX = Infinity;
  let maxX = -Infinity;
  for (const n of nodes) {
    minX = Math.min(minX, n.x);
    maxX = Math.max(maxX, n.x + NODE_W);
  }
  const lastRow = rowIds[rowIds.length - 1];
  return { orderMarks, nodes, spouseLines, parentPaths, width: maxX - minX, height: y + (rowH.get(lastRow) ?? NODE_H) - minY, minX, minY };
}

/**
 * Lays out one family unit: decides which couples are adjacent, gives every
 * non-adjacent couple a lane above the row plus side ports / turn slots, and
 * widens gaps so labels and slots never collide.
 */
function buildUnit(members: Person[], gen: number, relations: Map<string, SpouseRelation>, measure: TextMeasure): Unit {
  const idx = new Map(members.map((m, i) => [m.id, i]));
  const couples: Couple[] = [];
  for (let i = 0; i < members.length; i++) {
    for (let j = i + 1; j < members.length; j++) {
      const key = pairKey(members[i].id, members[j].id);
      const rel = relations.get(key);
      if (!rel) continue;
      couples.push({
        key,
        rel,
        label: relationLabel(rel),
        l: members[i],
        r: members[j],
        adjacent: j === i + 1,
        lane: 0,
        lPortDy: 0,
        rPortDy: 0,
        exitDx: 0,
        entryDx: 0,
      });
    }
  }
  const span = (c: Couple) => idx.get(c.r.id)! - idx.get(c.l.id)!;
  const far = couples.filter((c) => !c.adjacent);

  // lanes: shorter couples sit lower so nested lines never cross
  const laneUsed: [number, number][][] = [];
  for (const c of [...far].sort((a, b) => span(a) - span(b))) {
    const a = idx.get(c.l.id)!;
    const b = idx.get(c.r.id)!;
    let lane = laneUsed.findIndex((ivs) => ivs.every(([x, y]) => b <= x || a >= y));
    if (lane === -1) {
      lane = laneUsed.length;
      laneUsed.push([]);
    }
    laneUsed[lane].push([a, b]);
    c.lane = lane;
  }

  // ports/slots per card side: outermost line = highest port + turn closest to the card
  const zoneRight = new Array(members.length).fill(0); // slots on member i's right side
  const zoneLeft = new Array(members.length).fill(0); // slots on member i's left side
  for (let i = 0; i < members.length; i++) {
    const out = far.filter((c) => c.l === members[i]).sort((a, b) => b.lane - a.lane);
    out.forEach((c, k) => {
      c.lPortDy = -(k + 1) * PORT_STEP;
      c.exitDx = SLOT_FIRST + k * SLOT_STEP;
    });
    zoneRight[i] = out.length ? SLOT_FIRST + out.length * SLOT_STEP : 0;
    const inn = far.filter((c) => c.r === members[i]).sort((a, b) => b.lane - a.lane);
    inn.forEach((c, k) => {
      c.rPortDy = -(k + 1) * PORT_STEP;
      c.entryDx = SLOT_FIRST + k * SLOT_STEP;
    });
    zoneLeft[i] = inn.length ? SLOT_FIRST + inn.length * SLOT_STEP : 0;
  }

  // gaps: [slot zone of left card] [free middle: label / child drop] [slot zone of right card]
  const offsets: number[] = [];
  const zones: { left: number; right: number }[] = [];
  let x = 0;
  members.forEach((m, i) => {
    offsets.push(x);
    if (i === members.length - 1) return;
    const adj = couples.find((c) => c.adjacent && c.l === m);
    const middle = adj ? Math.max(MIN_COUPLE_GAP, measure(adj.label) + LABEL_PAD * 2) : SIBLING_GAP;
    zones.push({ left: zoneRight[i], right: zoneLeft[i + 1] });
    x += NODE_W + zoneRight[i] + middle + zoneLeft[i + 1];
  });

  return {
    members,
    offsets,
    zones,
    couples,
    lanes: laneUsed.length,
    width: x + NODE_W,
    gen,
    x: 0,
  };
}

/**
 * Orders a spouse group. A person with several partners goes first (left), with
 * partners to the right in order of marriage date, like a classic genealogy chart.
 */
function orderChain(comp: Person[], areSpouses: (a: string, b: string) => boolean): Person[] {
  if (comp.length <= 1) return comp;
  const degree = (p: Person) => comp.filter((q) => q !== p && areSpouses(p.id, q.id)).length;
  const hub = [...comp].sort((a, b) => degree(b) - degree(a) || a.id.localeCompare(b.id))[0];

  if (comp.length === 2) {
    const other = comp.find((p) => p !== hub)!;
    const pair = [hub, other];
    if (pair[1].gender === "M" && pair[0].gender !== "M") pair.reverse();
    return pair;
  }

  const startOf = (p: Person) => hub.spouses.find((s) => s.id === p.id)?.startDate;
  const order: Person[] = [hub];
  const placed = new Set([hub.id]);
  const frontier = [hub];
  while (order.length < comp.length) {
    const cur = frontier.shift();
    if (!cur) {
      for (const p of comp) if (!placed.has(p.id)) order.push(p), placed.add(p.id);
      break;
    }
    const partners = sortByDate(
      comp.filter((q) => !placed.has(q.id) && areSpouses(cur.id, q.id)).sort((a, b) => a.id.localeCompare(b.id)),
      startOf
    );
    for (const q of partners) {
      placed.add(q.id);
      order.push(q);
      frontier.push(q);
    }
  }
  return order;
}

function sortRow(row: Unit[], targets: number[]): void {
  const idx = row.map((u, i) => ({ u, t: targets[i], i }));
  idx.sort((a, b) => a.t + a.u.width / 2 - (b.t + b.u.width / 2) || a.i - b.i);
  row.splice(0, row.length, ...idx.map((e) => e.u));
}

/** Places units as close as possible to their targets without overlapping (order preserved). */
function packRow(row: Unit[], targets: number[]): void {
  const n = row.length;
  if (!n) return;
  const fwd: number[] = [];
  for (let i = 0; i < n; i++) {
    fwd[i] = i === 0 ? targets[0] : Math.max(targets[i], fwd[i - 1] + row[i - 1].width + UNIT_GAP);
  }
  const bwd: number[] = [];
  for (let i = n - 1; i >= 0; i--) {
    bwd[i] = i === n - 1 ? targets[i] : Math.min(targets[i], bwd[i + 1] - row[i].width - UNIT_GAP);
  }
  let prevEnd = -Infinity;
  for (let i = 0; i < n; i++) {
    let x = (fwd[i] + bwd[i]) / 2;
    if (x < prevEnd + UNIT_GAP) x = prevEnd + UNIT_GAP;
    row[i].x = x;
    prevEnd = x + row[i].width;
  }
}

/** Greedy interval colouring so overlapping buses in the same gap get separate lanes. */
function assignLanes<T>(items: T[], span: (t: T) => [number, number]): Map<T, number> {
  const res = new Map<T, number>();
  const laneEnds: number[] = [];
  const sorted = items.map((t) => ({ t, s: span(t) })).sort((a, b) => a.s[0] - b.s[0]);
  for (const { t, s } of sorted) {
    let lane = laneEnds.findIndex((end) => end < s[0]);
    if (lane === -1) {
      lane = laneEnds.length;
      laneEnds.push(s[1]);
    } else laneEnds[lane] = s[1];
    res.set(t, lane);
  }
  return res;
}

function computeGenerations(people: Person[], byId: Map<string, Person>): Map<string, number> {
  const g = new Map<string, number>();
  for (const p of people) g.set(p.id, 0);
  for (let iter = 0, changed = true; changed && iter < 200; iter++) {
    changed = false;
    for (const p of people) {
      let t = g.get(p.id)!;
      for (const id of p.parents) if (byId.has(id)) t = Math.max(t, g.get(id)! + 1);
      for (const s of p.spouses) if (byId.has(s.id)) t = Math.max(t, g.get(s.id)!);
      if (t > g.get(p.id)!) {
        g.set(p.id, t);
        changed = true;
      }
    }
  }
  pullFamiliesDown(people, byId, g);
  return g;
}

/**
 * The pass above puts everyone without parents in the top row. This one moves
 * those branches down until they sit right above their children, so adding
 * parents to one person doesn't push them up beside unrelated great-grandparents.
 *
 * People joined by marriage or by a one-generation parent link form a block that
 * moves as one. A block with children further down drops by the smallest such
 * gap, which joins it to the block below, until no block can move.
 */
function pullFamiliesDown(people: Person[], byId: Map<string, Person>, g: Map<string, number>): void {
  const links: [string, string][] = []; // parent, child
  for (const p of people) for (const id of p.parents) if (byId.has(id)) links.push([id, p.id]);

  for (;;) {
    const blockOf = new Map(people.map((p) => [p.id, p.id]));
    const find = (id: string): string => {
      while (blockOf.get(id) !== id) id = blockOf.get(id)!;
      return id;
    };
    const join = (a: string, b: string) => blockOf.set(find(a), find(b));
    for (const p of people) for (const s of p.spouses) if (byId.has(s.id)) join(p.id, s.id);
    for (const [parent, child] of links) if (g.get(child)! - g.get(parent)! === 1) join(parent, child);

    // free rows between each block and its closest child in another block
    const room = new Map<string, number>();
    for (const [parent, child] of links) {
      const block = find(parent);
      if (block === find(child)) continue;
      room.set(block, Math.min(room.get(block) ?? Infinity, g.get(child)! - g.get(parent)! - 1));
    }
    const next = [...room].find(([, rows]) => rows > 0);
    if (!next) return;
    for (const p of people) if (find(p.id) === next[0]) g.set(p.id, g.get(p.id)! + next[1]);
  }
}
