/**
 * Automatic connections in the Logical view: what the settings and services of the model imply (analysis/implied.ts),
 * drawn as thin dashed lines with an arrow at the server, "syslog · auto".
 *
 * They are drawn after everything else is placed and never feed the layout: no box, route or label of the model moves
 * because of them. The lines run between the boxes, not from interface ports (a setting names a server, not a port),
 * around other devices' boxes. A bundle (many senders of one protocol to one server) is one node near the shared
 * device with a line per other device and one arrow, "syslog · 24 senders · auto".
 *
 * Everything of a line carries its `ref` ("auto:…") as data-ref. The lines are in `layer-auto`, their labels in
 * `layer-auto-labels`, so an export can put them on a layer of its own. DOM-free.
 */
import { CBox, Pt, Rect, boxRect, lineBoxExit, normal, rectsOverlap } from '../layout/geometry';
import { orthoRoute, simplify } from '../layout/orthogonal';
import { pillBox } from '../layout/sizes';
import { LabelPlacer, alongSegment, centerRect, leaderLine, textLines } from './labels';
import { middleSegment, polylineD } from './logical-ports';
import { detour } from './physical';
import { VNode, h } from './scene';

/** One drawn line: from the devices that ask to the device that is asked (one side is always a single device). */
export interface AutoLine {
  ref: string;
  protocol: string;
  /** the label in full: "syslog · auto", "syslog · 24 senders · auto" */
  text: string;
  from: string[];
  to: string[];
}

export interface AutoSpace {
  /** a drawn device's box, by id (undefined: not drawn) */
  box(device: string): CBox | undefined;
  /** the drawn devices' boxes, in the drawing's order */
  boxes: Array<{ id: string; r: Rect }>;
  /** every other box a bundle's node keeps clear of (networks, hubs) */
  others: Rect[];
  /** the diagram's own placer, after all of its labels are placed */
  placer: LabelPlacer;
  showLabels: boolean;
  orthogonal: boolean;
}

export interface AutoScene {
  lines: VNode[];
  labels: VNode[];
  /** what the picture's bounds must hold */
  rects: Rect[];
}

/** the distance between two automatic lines of the same two devices */
const LANE = 14;
/** a bundle's node */
export const BUNDLE_R = 9;
/** more lines than this are drawn straight (behind the boxes): a way around every box costs time and helps nobody there */
const DETOUR_MAX = 400;

const r1 = (v: number): string => String(Math.round(v * 10) / 10);

/** The arrow at the server: its tip touches the box. */
function arrow(tip: Pt, from: Pt): VNode {
  const d = Math.hypot(tip.x - from.x, tip.y - from.y) || 1;
  const ux = (tip.x - from.x) / d;
  const uy = (tip.y - from.y) / d;
  const bx = tip.x - ux * 9;
  const by = tip.y - uy * 9;
  return h('path', { class: 'auto-arrow', d: `M${r1(tip.x)} ${r1(tip.y)}L${r1(bx - uy * 4.5)} ${r1(by + ux * 4.5)}L${r1(bx + uy * 4.5)} ${r1(by - ux * 4.5)}Z` });
}

/** Where the line from inside box `b` at `p` toward `q` leaves the box. */
function exit(b: CBox, p: Pt, q: Pt): Pt {
  const t = lineBoxExit(b, p, q, 1);
  return t === null ? p : { x: p.x + (q.x - p.x) * t, y: p.y + (q.y - p.y) * t };
}

/** The way between two boxes, moved `off` to the side of the line through their middles. */
function route(a: CBox, b: CBox, off: number, obstacles: Rect[], orthogonal: boolean): Pt[] {
  if (orthogonal) {
    // out of the sides that face each other, with right angles only
    const vertical = Math.abs(b.cy - a.cy) - (a.h + b.h) / 2 >= Math.abs(b.cx - a.cx) - (a.w + b.w) / 2;
    const d = vertical ? { x: 0, y: b.cy >= a.cy ? 1 : -1 } : { x: b.cx >= a.cx ? 1 : -1, y: 0 };
    const at = (box: CBox, s: number): Pt => (vertical ? { x: box.cx + off, y: box.cy + s * d.y * (box.h / 2 + 1) } : { x: box.cx + s * d.x * (box.w / 2 + 1), y: box.cy + off });
    const s = at(a, 1);
    const e = at(b, -1);
    return simplify([s, ...orthoRoute(s, d, e, { x: -d.x, y: -d.y }, obstacles, 10), e]);
  }
  const p = { x: a.cx, y: a.cy };
  const q = { x: b.cx, y: b.cy };
  const n = normal(p, q);
  // (never moved past the box: a small box holds fewer lanes)
  const room = Math.min(a.w, a.h, b.w, b.h) / 2 - 4;
  const o = Math.max(-room, Math.min(room, off));
  const s = { x: p.x + n.x * o, y: p.y + n.y * o };
  const e = { x: q.x + n.x * o, y: q.y + n.y * o };
  const s1 = exit(a, s, e);
  const e1 = exit(b, e, s);
  return obstacles.length ? [s1, ...detour(s1, e1, obstacles, 0, 10), e1] : [s1, e1];
}

/** The place of a bundle's node: beside the shared device, toward the others, clear of every box when there is such a place. */
function bundlePlace(hub: CBox, others: CBox[], taken: Rect[]): Pt {
  const mx = others.reduce((s, b) => s + b.cx, 0) / others.length - hub.cx;
  const my = others.reduce((s, b) => s + b.cy, 0) / others.length - hub.cy;
  const want = Math.hypot(mx, my) || 1;
  // eight directions, the one nearest to the others' middle first (ties: in this order)
  const k = Math.SQRT1_2;
  const dirs = ([[0, 1], [0, -1], [1, 0], [-1, 0], [k, k], [-k, k], [k, -k], [-k, -k]] as Array<[number, number]>)
    .map(([x, y], i) => ({ x, y, i, fit: (x * mx + y * my) / want }))
    .sort((a, b) => b.fit - a.fit || a.i - b.i);
  const at = (d: { x: number; y: number }, far: number): Pt => ({ x: hub.cx + d.x * (hub.w / 2 + far), y: hub.cy + d.y * (hub.h / 2 + far) });
  for (const far of [44, 70, 100]) {
    for (const d of dirs) {
      const c = at(d, far);
      const r = centerRect(c, 2 * BUNDLE_R + 8, 2 * BUNDLE_R + 8);
      if (!taken.some((t) => rectsOverlap(r, t))) return c;
    }
  }
  return at(dirs[0], 44);
}

/** Draw the automatic connections (see the module comment). A line with an end that is not drawn is left out. */
export function renderAutoLines(all: readonly AutoLine[], sp: AutoSpace): AutoScene {
  const out: AutoScene = { lines: [], labels: [], rects: [] };
  const lines: AutoLine[] = [];
  for (const l of all) {
    const from = l.from.filter((d) => !!sp.box(d));
    const to = l.to.filter((d) => !!sp.box(d));
    if (from.length && to.length) lines.push({ ...l, from, to });
  }
  const strands = lines.reduce((n, l) => n + l.from.length + l.to.length, 0);
  const around = strands <= DETOUR_MAX;
  // several lines of the same two devices run side by side
  const pairKey = (l: AutoLine): string => (l.from[0] < l.to[0] ? l.from[0] + '\n' + l.to[0] : l.to[0] + '\n' + l.from[0]);
  const pairs = new Map<string, number>();
  const single = (l: AutoLine): boolean => l.from.length === 1 && l.to.length === 1;
  for (const l of lines) if (single(l)) pairs.set(pairKey(l), (pairs.get(pairKey(l)) || 0) + 1);
  const seen = new Map<string, number>();
  const boxRects = sp.boxes.map((b) => b.r).concat(sp.others);
  const without = (ids: string[]): Rect[] => (around ? sp.boxes.filter((b) => ids.indexOf(b.id) < 0).map((b) => b.r) : []);
  const keep = (pts: Pt[]): void => {
    for (const p of pts) out.rects.push({ x: p.x - 6, y: p.y - 6, w: 12, h: 12 });
  };
  const wanted: Array<{ l: AutoLine; places: (w: number, hh: number) => Pt[] }> = [];

  for (const l of lines) {
    const kids: VNode[] = [];
    const draw = (pts: Pt[]): void => {
      const d = polylineD(pts);
      kids.push(h('path', { class: 'hit', d }), h('path', { class: 'auto-line', d }));
      keep(pts);
    };
    if (single(l)) {
      const a = sp.box(l.from[0]) as CBox;
      const b = sp.box(l.to[0]) as CBox;
      const key = pairKey(l);
      const k = seen.get(key) || 0;
      seen.set(key, k + 1);
      // the side is the pair's, not the direction's: two lines in opposite directions don't fall on one another
      const off = (k - ((pairs.get(key) as number) - 1) / 2) * LANE * (l.from[0] < l.to[0] || sp.orthogonal ? 1 : -1);
      const pts = route(a, b, off, without([l.from[0], l.to[0]]), sp.orthogonal);
      draw(pts);
      kids.push(arrow(pts[pts.length - 1], pts[pts.length - 2]));
      const [s, e] = middleSegment(pts, [false, false]);
      wanted.push({ l, places: (_w, hh) => alongSegment(s, e, 0.5, [0, -24, 24, -48, 48, -80, 80], [0, -hh - 3, hh + 3]) });
    } else {
      const inward = l.to.length === 1;
      const hubId = inward ? l.to[0] : l.from[0];
      const rest = inward ? l.from : l.to;
      const hub = sp.box(hubId) as CBox;
      const c = bundlePlace(hub, rest.map((d) => sp.box(d) as CBox), boxRects);
      boxRects.push(centerRect(c, 2 * BUNDLE_R + 8, 2 * BUNDLE_R + 8));
      const node: CBox = { cx: c.x, cy: c.y, w: 2 * BUNDLE_R, h: 2 * BUNDLE_R };
      for (const d of rest) {
        const pts = route(sp.box(d) as CBox, node, 0, without([d, hubId]), sp.orthogonal);
        draw(pts);
        if (!inward) kids.push(arrow(pts[0], pts[1]));
      }
      const trunk = route(node, hub, 0, [], false);
      draw(trunk);
      if (inward) kids.push(arrow(trunk[1], trunk[0]));
      kids.push(h('circle', { class: 'auto-node', cx: c.x, cy: c.y, r: BUNDLE_R }));
      kids.push(h('text', { class: 'auto-count', x: c.x, y: c.y + 3.5, 'text-anchor': 'middle' }, String(rest.length)));
      out.rects.push(boxRect(node, 6));
      wanted.push({
        l,
        places: (w, hh) => {
          const dy = BUNDLE_R + 4 + hh / 2;
          const dx = BUNDLE_R + 6 + w / 2;
          return [{ x: c.x, y: c.y + dy }, { x: c.x, y: c.y - dy }, { x: c.x + dx, y: c.y }, { x: c.x - dx, y: c.y }];
        },
      });
    }
    out.lines.push(h('g', { class: 'auto-conn', 'data-ref': l.ref, 'data-auto-proto': l.protocol }, kids));
  }

  if (sp.showLabels) {
    for (const w of wanted) {
      const box = pillBox(w.l.text);
      const before = sp.placer.conflicts;
      const c = sp.placer.place(w.places(box.w, box.h), box.w, box.h);
      // no free place anywhere near: the label is left out (the line's tooltip and card say the same), never drawn over
      // something of the model, and never counted as an overlap of the person's arrangement
      if (sp.placer.conflicts !== before) {
        sp.placer.conflicts = before;
        continue;
      }
      const r = centerRect(c, box.w, box.h);
      out.rects.push(r);
      if (sp.placer.leaderFrom) out.labels.push(leaderLine(sp.placer.leaderFrom, r, w.l.ref));
      out.labels.push(
        h('g', { class: 'pill auto-pill', 'data-ref': w.l.ref }, [
          h('rect', { class: 'pill-box', x: r.x, y: r.y, width: r.w, height: r.h, rx: 9 }),
          textLines({ class: 'pill-text', 'text-anchor': 'middle' }, box.block, c.x, c.y - box.block.h / 2),
        ]),
      );
    }
  }
  return out;
}
