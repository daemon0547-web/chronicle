import { cardContent } from "./cardFields";
import { isLiving, maskedName } from "./privacy";
import * as d3 from "d3";
import { imageStyle } from "./image";
import { computeLayout, NODE_W } from "./layout";
import { cardColor, CardColors } from "./palettes";
import { applyView, BranchOptions, noteLink } from "./service";
import { FamilyTreeFile, GuestOf } from "./types";
import { CardMenuItem, openCardMenu, PLACEHOLDER_ITEMS } from "./ui/CardMenu";

const PAD = 40;
const RING_FIRST = 5; // card edge → first group ring
const RING_STEP = 5; // between stacked rings

export interface RenderContext {
  tree: FamilyTreeFile;
  options: BranchOptions;
  /** Palette colours used to paint the cards. */
  colors: CardColors;
  /** Turns a person's photo (web link or vault path) into an <img> address. */
  imageSrc?: (value: string) => string;
  onPersonClick: (personId: string) => void;
  /** Called when the underlined name of a card with a linked note is clicked. */
  onNoteClick: (link: string) => void;
  /** Called when the pointer moves onto that name. */
  onNoteHover: (link: string, event: MouseEvent, target: HTMLElement) => void;
  /** "Create note" in a card's ring; without it the option is not offered. */
  onCreateNote?: (personId: string) => void;
  /** "Add parent / child / spouse" in a card's ring; without it those options are not offered. */
  onAddRelative?: (personId: string, kind: RelativeKind) => void;
  /** "Relationship" in a card's ring: ask how another person is related to this one; without it the option is not offered. */
  onRelationship?: (personId: string) => void;
  /** What cards show under the name (see cardFields.ts); photo and dates when not given. */
  cardFields?: readonly string[];
  /** Show living people as "Living <surname>" with only their birth year (for sharing screenshots). */
  maskLiving?: boolean;
  /** Name of the person the tree grows upward from; the person with the most known ancestors when empty. */
  layoutAnchor?: string;
  /** The corner link of a guest card (a person of another tree): open their own tree. */
  onGuestTree?: (guest: GuestOf) => void;
  /** The person whose card is drawn as selected. */
  selectedId?: string;
  /** Called when a card is clicked or right-clicked, which selects it. */
  onSelect?: (personId: string) => void;
  /** Zoom to start from, so redrawing after an edit keeps the reader's place. */
  zoom?: ZoomState;
  /** Called whenever the zoom or pan changes. */
  onZoom?: (zoom: ZoomState) => void;
}

export type RelativeKind = "parent" | "child" | "spouse";

export interface ZoomState {
  k: number;
  x: number;
  y: number;
}

/** What the toolbar can do with a drawn tree. */
export interface TreeControls {
  /** Shows the whole tree again. */
  fit(animate?: boolean): void;
  /** Centres a person's card, zoomed in enough to read it; false when the card is not drawn. */
  focusPerson(personId: string, animate?: boolean): boolean;
}

let measureCtx: CanvasRenderingContext2D | null = null;
function measureLabel(text: string): number {
  if (!text) return 0;
  if (!measureCtx) {
    measureCtx = document.createElement("canvas").getContext("2d");
    if (measureCtx) measureCtx.font = "italic 11px var(--font-interface, sans-serif)";
  }
  if (!measureCtx) return text.length * 7;
  const w = measureCtx.measureText(text).width;
  return w > 0 ? w : text.length * 7;
}

export function renderTree(container: HTMLElement, ctx: RenderContext): TreeControls | null {
  container.empty();
  const view = applyView(ctx.tree, ctx.options);
  if (!view.people.length) {
    container.createDiv({
      cls: "ft-empty",
      text: ctx.options.group
        ? `No people in group \u201C${ctx.options.group}\u201D.`
        : "No people in this tree yet. Use \u201CAdd person\u201D to start.",
    });
    return null;
  }
  const groupById = new Map(view.groups.map((g) => [g.id, g]));

  const layout = computeLayout(view.people, measureLabel, ctx.cardFields, ctx.maskLiving, ctx.layoutAnchor);
  const width = layout.width + PAD * 2;
  const height = layout.height + PAD * 2;

  const svg = d3
    .select(container)
    .append("svg")
    .attr("class", "ft-svg")
    .attr("width", "100%")
    .attr("height", "100%")
    .attr("viewBox", `0 0 ${width} ${height}`)
    .attr("preserveAspectRatio", "xMidYMin meet");

  // D3 measures the mouse in the SVG's own coordinates, so the zoomed layer must sit
  // directly in the SVG; the drawing's margin goes inside it. Otherwise the point
  // under the mouse drifts while zooming.
  const zoomLayer = svg.append("g");
  const root = zoomLayer.append("g").attr("transform", `translate(${PAD - layout.minX},${PAD})`);

  const zoom = d3
    .zoom<SVGSVGElement, unknown>()
    // no limit either way: big trees start out small and need deep zoom to read
    .scaleExtent([0, Infinity])
    .on("zoom", (event: d3.D3ZoomEvent<SVGSVGElement, unknown>) => {
      zoomLayer.attr("transform", event.transform.toString());
      ctx.onZoom?.({ k: event.transform.k, x: event.transform.x, y: event.transform.y });
    });
  svg.call(zoom);
  if (ctx.zoom && [ctx.zoom.k, ctx.zoom.x, ctx.zoom.y].every(Number.isFinite) && ctx.zoom.k > 0) {
    svg.call(zoom.transform, d3.zoomIdentity.translate(ctx.zoom.x, ctx.zoom.y).scale(ctx.zoom.k));
  }
  const moveTo = (transform: d3.ZoomTransform, animate: boolean): void => {
    if (animate) svg.transition().duration(450).call(zoom.transform, transform);
    else svg.call(zoom.transform, transform);
  };

  // Lines first so cards always sit on top of them.
  const links = root.append("g").attr("class", "ft-links");
  for (const p of layout.parentPaths) {
    // adoptive: dashed, foster: dotted (the same dashes divorced and widowed couples use)
    const dash = p.kind === "adoptive" ? "6 4" : p.kind === "foster" ? "2 4" : "none";
    links.append("path").attr("class", `ft-link ft-parent${p.kind ? ` ft-parent-${p.kind}` : ""}`).style("stroke-dasharray", dash).attr("d", p.path);
  }

  for (const line of layout.spouseLines) {
    let dash = "none";
    if (line.relation.status === "divorced") dash = "6 4";
    else if (line.relation.status === "widowed") dash = "2 4";
    else if (line.relation.status === "partner" || line.relation.status === "engaged") dash = "8 4";
    links.append("path").attr("class", "ft-link ft-spouse").style("stroke-dasharray", dash).attr("d", line.path);
    if (line.label) {
      links
        .append("text")
        .attr("class", "ft-spouse-dates")
        .attr("x", line.labelX)
        .attr("y", line.labelY)
        .attr("text-anchor", "middle")
        .text(line.label);
    }
  }

  const nodes = root
    .append("g")
    .attr("class", "ft-nodes")
    .selectAll("g.ft-node")
    .data(layout.nodes)
    .enter()
    .append("g")
    .attr("class", (n) => ["ft-node", n.person.guest ? "is-guest" : "", n.person.id === ctx.selectedId ? "is-selected" : ""].filter(Boolean).join(" "))
    .attr("transform", (n) => `translate(${n.x},${n.y})`);

  const noteName = (event: MouseEvent) => (event.target as Element).closest<HTMLElement>(".ft-card-name.has-note");
  // the clicked card becomes the selected person, which keyboard shortcuts act on
  const select = (card: Element, id: string): void => {
    container.querySelectorAll?.(".ft-node.is-selected").forEach((el) => el.classList.remove("is-selected"));
    card.classList?.add("is-selected");
    ctx.onSelect?.(id);
  };
  nodes.on("click", function (event: MouseEvent, n) {
    const guestLink = (event.target as Element | null)?.closest?.(".ft-card-guest-link");
    if (guestLink && n.person.guest) {
      event.stopPropagation?.();
      return ctx.onGuestTree?.(n.person.guest);
    }
    select(this, n.person.id);
    if (noteName(event)) ctx.onNoteClick(noteLink(n.person.note));
    else ctx.onPersonClick(n.person.id);
  });
  nodes.on("mouseover", (event: MouseEvent, n) => {
    const name = noteName(event);
    if (name) ctx.onNoteHover(noteLink(n.person.note), event, name);
  });
  nodes.on("contextmenu", function (event: MouseEvent, n) {
    event.preventDefault();
    event.stopPropagation();
    const p = n.person;
    select(this, p.id);
    const first: CardMenuItem[] = p.guest
      ? ctx.onGuestTree
        ? [{ icon: "external-link", label: "Open in its tree", run: () => ctx.onGuestTree!(p.guest!) }]
        : []
      : p.file
      ? [{ icon: "file-text", label: "Open note", run: () => ctx.onNoteClick(noteLink(p.note) || p.file!) }]
      : ctx.onCreateNote
        ? [{ icon: "file-plus", label: "Create note", run: () => ctx.onCreateNote!(p.id) }]
        : [];
    const relatives: CardMenuItem[] = ctx.onAddRelative
      ? [
          { icon: "arrow-up-circle", label: "Add parent", run: () => ctx.onAddRelative!(p.id, "parent") },
          { icon: "arrow-down-circle", label: "Add child", run: () => ctx.onAddRelative!(p.id, "child") },
          { icon: "heart", label: "Add spouse", run: () => ctx.onAddRelative!(p.id, "spouse") },
        ]
      : [];
    const relationship: CardMenuItem[] = ctx.onRelationship
      ? [{ icon: "users", label: "Relationship", run: () => ctx.onRelationship!(p.id) }]
      : [];
    openCardMenu(container, this, [...first, ...relatives, ...relationship, ...PLACEHOLDER_ITEMS, { icon: "trash-2", label: "Delete" }]);
  });

  // Group rings: one coloured outline per group, stacked outward around the card.
  nodes.each(function (n) {
    const ids = (n.person.groups ?? []).filter((id) => groupById.has(id));
    const g = d3.select(this);
    ids.forEach((id, i) => {
      const off = RING_FIRST + i * RING_STEP;
      g.append("rect")
        .attr("class", "ft-group-ring")
        .attr("x", -off)
        .attr("y", -off)
        .attr("width", NODE_W + off * 2)
        .attr("height", n.h + off * 2)
        .attr("rx", 8 + off)
        .style("stroke", groupById.get(id)!.color)
        .append("title")
        .text(groupById.get(id)!.name);
    });
  });

  nodes
    .append("foreignObject")
    .attr("width", NODE_W)
    .attr("height", (n) => n.h)
    .append("xhtml:div")
    .attr("class", "ft-card")
    .style("border-color", (n) => cardColor(n.person, ctx.colors) || "var(--background-modifier-border)")
    .style("background-color", (n) => {
      const color = cardColor(n.person, ctx.colors);
      return color ? color + "44" : "var(--background-secondary)";
    })
    .html((n) => {
      const p = n.person;
      let html = p.guest
        ? `<button type="button" class="ft-card-guest-link" title="From another tree: open it there" aria-label="Open in its tree">↗</button>`
        : "";
      const masked = !!ctx.maskLiving && isLiving(p);
      const shownName = masked ? maskedName(p) : p.name;
      html += `<div class="ft-card-name${!masked && noteLink(p.note) ? " has-note" : ""}">${escapeHtml(truncate(shownName, 20))}</div>`;

      const { photo, lines } = cardContent(p, ctx.cardFields, ctx.maskLiving);
      if (photo && p.image) {
        html += `<div class="ft-card-image-container">`;
        html += `<div class="ft-card-image-frame${p.showWholeImage ? " is-whole" : ""}">`;
        html += `<img class="ft-card-image" src="${escapeHtml(ctx.imageSrc ? ctx.imageSrc(p.image) : p.image)}" style="${escapeHtml(imageStyle(p))}" />`;
        html += `</div></div>`;
      }

      // the chosen lines sit together at the bottom; an empty block keeps the name at the top
      html += `<div class="ft-card-lines">`;
      for (const line of lines) {
        const cls = line.id === "dates" ? "ft-card-dates" : "ft-card-line";
        html += `<div class="${cls}" title="${escapeHtml(line.label)}">${escapeHtml(line.text)}</div>`;
      }
      html += `</div>`;
      return html;
    });

  // Order numbers go last so they sit on top of lines, rings and cards.
  const marks = root
    .append("g")
    .attr("class", "ft-order-marks")
    .selectAll("g")
    .data(layout.orderMarks)
    .enter()
    .append("g")
    .attr("class", (m) => `ft-order ft-order-${m.kind}`)
    .attr("transform", (m) => `translate(${m.x},${m.y})`);
  const markWidth = (label: string) => Math.max(14, label.length * 6 + 8);
  marks
    .append("rect")
    .attr("x", (m) => -markWidth(m.label) / 2)
    .attr("y", -7)
    .attr("width", (m) => markWidth(m.label))
    .attr("height", 14)
    .attr("rx", 7);
  marks.append("text").attr("text-anchor", "middle").attr("dy", "0.35em").text((m) => m.label);

  // Legend (top-left, outside the zoom layer) for the groups visible in this view.
  const used = view.groups.filter((g) => view.people.some((p) => p.groups?.includes(g.id)));
  if (used.length) {
    const legend = container.createDiv({ cls: "ft-group-legend" });
    for (const g of used) {
      const item = legend.createDiv({ cls: "ft-group-legend-item" });
      item.createSpan({ cls: "ft-group-swatch" }).style.borderColor = g.color;
      item.createSpan({ text: g.name });
    }
  }

  /** The part of the drawing the SVG shows at zoom 1, in drawing units ("meet" may add room around it). */
  const visible = (): { x: number; y: number; w: number; h: number } => {
    const el = svg.node();
    const cw = el?.clientWidth ?? 0;
    const ch = el?.clientHeight ?? 0;
    if (!cw || !ch) return { x: 0, y: 0, w: width, h: height };
    const s = Math.min(cw / width, ch / height);
    const w = cw / s;
    // xMidYMin: extra room is split left and right, and all goes below
    return { x: (width - w) / 2, y: 0, w, h: ch / s };
  };

  return {
    fit: (animate = true) => moveTo(d3.zoomIdentity, animate),
    focusPerson: (personId, animate = true) => {
      const node = layout.nodes.find((n) => n.person.id === personId);
      if (!node) return false;
      nodes.classed("is-found", (n) => n === node);
      const v = visible();
      // about four cards across the screen, and never smaller than the whole-tree view
      const k = Math.max(1, v.w / (NODE_W * 4));
      const cx = PAD - layout.minX + node.x + NODE_W / 2;
      const cy = PAD + node.y + node.h / 2;
      moveTo(d3.zoomIdentity.translate(v.x + v.w / 2 - cx * k, v.y + v.h / 2 - cy * k).scale(k), animate);
      return true;
    },
  };
}

function escapeHtml(unsafe: string): string {
  return unsafe
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#039;");
}

function truncate(text: string, max: number): string {
  return text.length > max ? `${text.slice(0, max - 1)}…` : text;
}
