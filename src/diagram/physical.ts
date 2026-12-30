/**
 * Physical view renderer: groups, devices, ports and cables.
 *
 * - Every label is drawn in full; boxes are sized for their text by the
 *   layout (layout/sizes.ts) and the text wraps inside them.
 * - A cable whose two ports face each other on one line is a single straight
 *   segment. Otherwise it leaves each port at a right angle and runs straight
 *   between the two stubs; if that would pass through a device, it bends
 *   around the device.
 * - Cable labels are placed on the cable's longest segment, away from
 *   devices, port labels and other cable labels.
 * - The addresses and identifiers of a device's interfaces are entries in
 *   its box (model/addresses.ts), each named by its interface, so its owner
 *   is never in doubt and no floating label can cover it.
 */
import { CBox, Pt, Rect, boxRect, polylineCrossings, rectsOverlap, segmentHitsRect, textWidth, unionRect } from '../layout/geometry';
import { entryTexts, linkLabelExtraFields, linkLabelText, linkTagNote, opaquePortLinks, portLinks } from '../layout/input';
import { busGroup } from '../model/interconnect';
import { interconnectNodes } from './interconnects';
import { GROUP_PAD, PORT_FONT, PORT_LABEL_GAP, PhysicalLayout, PortPos, assignPorts, physicalListH, spareChipFlow } from '../layout/physical';
import { ChipFlow, DEVICE_ICON, DEVICE_TEXT_X, ENTRY_FONT, GROUP_KIND_SIZE, ENTRY_GAP, ENTRY_LH, ENTRY_MARGIN, ENTRY_PAD_X, ENTRY_PAD_Y, IFCHIP_FONT, IFCHIP_H, IFCHIP_PAD, chipStripH, deviceBody, entriesSize, entryBox, groupHeader, linkLabelBox } from '../layout/sizes';
import { LineField, addressAttrEntries, addressAttrLines, deviceAddressLines, deviceEntries, deviceOwnLines, routeTables } from '../model/addresses';
import { sortedByName } from '../model/order';
import { Side, portSideMap } from '../model/port-sides';
import { deviceSubtitle, deviceTypeLine } from '../model/device-types';
import { Device, Model, ifaceKey, groupKindText } from '../model/types';
import { BADGE_H, BADGE_W, deviceIcon, layerBadge, serviceBadge, glyphFor } from './icons';
import { LabelPlacer, addressLineAttrs, alongSegment, centerRect, fieldAttrs, leaderLine, textLines } from './labels';
import { VNode, h } from './scene';
import { DOC_BADGE, docBadge, docBadges, docsOf } from './doc-badges';
import { hostInterior } from '../layout/virtual';
import { Lanes, SepRoute, addLanes, newLanes, orthoRoute, separate, simplify } from '../layout/orthogonal';
import { externalWires, interiorNodes } from './virtual';
import { groupKindStyle, mediumStyle, speedWidth } from './style';
import { drawParts } from './cable-parts';
import { capabilities } from '../model/capabilities';
import { serviceBadgesText, serviceListText } from '../model/service-registry';

export { deviceSubtitle };

export interface ViewOptions {
  showLabels: boolean;
  /** draw the frames of groups / locations (default true); hiding them never moves a device */
  showGroups?: boolean;
  /** user-dragged node centers, keyed by ref ("device:x", "network:y", "hub:z") */
  positions: Map<string, Pt>;
  /** route cables with horizontal and vertical segments only (the Structured arrangement, layout/orthogonal.ts) */
  orthogonal?: boolean;
}

export interface SceneResult {
  root: VNode;
  bounds: Rect;
  /** the physical view: each cable's points, port to port (tests measure crossings with them) */
  routes?: Map<string, Pt[]>;
  /**
   * What a reader would see as overlapping: labels that found no free place
   * and pairs of overlapping nodes (after moving nodes by hand). 0 after
   * Auto-arrange; the app reports any other number.
   */
  conflicts: number;
}

/** Pairs of overlapping rectangles (node boxes). */
export function nodeOverlaps(rs: Rect[]): number {
  let n = 0;
  for (let i = 0; i < rs.length; i++) for (let j = i + 1; j < rs.length; j++) if (rectsOverlap(rs[i], rs[j])) n++;
  return n;
}

const STUB = 20;

/** The arrow of a one-way cable: its tip a little before end b (the port square stays visible), pointing along the last segment. */
function cableArrow(end: Pt, from: Pt, color: string): VNode {
  const dx = end.x - from.x;
  const dy = end.y - from.y;
  const d = Math.hypot(dx, dy) || 1;
  const ux = dx / d;
  const uy = dy / d;
  const tip = { x: end.x - ux * 7, y: end.y - uy * 7 };
  const L = 11;
  const W = 5.5;
  const bx = tip.x - ux * L;
  const by = tip.y - uy * L;
  return h('path', { class: 'arrow cable-arrow', d: `M${n(tip.x)} ${n(tip.y)}L${n(bx - uy * W)} ${n(by + ux * W)}L${n(bx + uy * W)} ${n(by - ux * W)}Z`, fill: color });
}

/** Device boxes after applying user drags. */
export function physicalBoxes(layout: PhysicalLayout, positions: Map<string, Pt>): Map<string, CBox> {
  const boxes = new Map<string, CBox>();
  layout.boxes.forEach((b, id) => {
    // (a bus's bar is dragged as its interconnect)
    const o = positions.get('device:' + id) || positions.get('interconnect:' + id);
    boxes.set(id, o ? { ...b, cx: o.x, cy: o.y } : { ...b });
  });
  return boxes;
}

/** Group rectangles derived bottom-up from their contents; wide enough for their title. */
export function groupRects(model: Model, boxes: Map<string, CBox>, extra: Map<string, Rect[]> = new Map()): Map<string, Rect> {
  const depth = new Map<string, number>();
  const depthOf = (id: string): number => {
    const known = depth.get(id);
    if (known !== undefined) return known;
    const g = model.index.groups.get(id);
    const d = g && g.parent ? depthOf(g.parent) + 1 : 0;
    depth.set(id, d);
    return d;
  };
  model.groups.forEach((g) => depthOf(g.id));
  const rects = new Map<string, Rect>();
  const deepestFirst = model.groups.slice().sort((a, b) => (depth.get(b.id) as number) - (depth.get(a.id) as number));
  for (const g of deepestFirst) {
    const parts: Rect[] = [];
    for (const d of model.devices) {
      // a device that isn't drawn (the logical view leaves out devices without logical relations) has no box
      const b = d.group === g.id ? boxes.get(d.id) : undefined;
      if (b) parts.push(boxRect(b));
    }
    // other nodes that belong in the group (the logical view's site-local networks and hubs)
    for (const r of extra.get(g.id) || []) parts.push(r);
    for (const c of model.groups) if (c.parent === g.id && rects.has(c.id)) parts.push(rects.get(c.id) as Rect);
    if (!parts.length) continue;
    const u = unionRect(parts);
    const head = groupHeader(g.label, groupKindText(g), u.w, addressAttrLines(g.attrs));
    const w = Math.max(u.w + 2 * GROUP_PAD, head.minW);
    rects.set(g.id, { x: u.x + u.w / 2 - w / 2, y: u.y - GROUP_PAD - head.h, w, h: u.h + 2 * GROUP_PAD + head.h });
  }
  return rects;
}

/**
 * The frames of groups / locations (outermost first, so children draw on
 * top). Used by both views. Their titles and kinds go to `titles`, which
 * the renderers draw in the top layer with a halo, so no cable or relation
 * line drawn across a frame's title can make it hard to read. Each title is
 * blocked for the label placer, so no label is placed on it.
 */
export function groupFrames(model: Model, grects: Map<string, Rect>, placer: LabelPlacer, titles: VNode[] = []): VNode[] {
  const out: VNode[] = [];
  const depthSorted = model.groups.filter((g) => grects.has(g.id));
  const depthOf = (id: string): number => {
    let d = 0;
    let g = model.index.groups.get(id);
    while (g && g.parent) {
      d++;
      g = model.index.groups.get(g.parent);
    }
    return d;
  };
  depthSorted.sort((a, b) => depthOf(a.id) - depthOf(b.id));
  for (const g of depthSorted) {
    const r = grects.get(g.id) as Rect;
    const ks = groupKindStyle(g.kind);
    const head = groupHeader(g.label, groupKindText(g), r.w - 2 * GROUP_PAD, addressAttrLines(g.attrs));
    out.push(
      h('g', { class: `group kind-${cssToken(g.kind)} ${ks.strong ? 'group-strong' : ''}`, 'data-ref': 'group:' + g.id }, [
        h('rect', { class: 'group-box', x: r.x, y: r.y, width: r.w, height: r.h, rx: 12, 'stroke-dasharray': ks.dash }),
      ]),
    );
    titles.push(
      h('g', { class: 'group-label', 'data-ref': 'group:' + g.id }, [
        textLines({ class: 'halo group-title' }, head.title, r.x + 14, r.y + 7, addressLineAttrs(head.title, addressAttrEntries(g.attrs).map((a) => ({ field: 'attr', value: a.key })))),
        head.kind ? h('text', { class: 'halo group-kind', x: r.x + r.w - 12, y: r.y + 20, 'text-anchor': 'end' }, head.kind) : null,
      ]),
    );
    placer.block({ x: r.x + 10, y: r.y + 5, w: head.title.w + 8, h: head.title.h + 4 });
    // … and so is its kind, at the right of the first line
    if (head.kind) {
      const kw = textWidth(head.kind, GROUP_KIND_SIZE) * 1.1;
      placer.block({ x: r.x + r.w - 14 - kw, y: r.y + 8, w: kw + 4, h: 16 });
    }
  }
  return out;
}

/**
 * A device box with its icon and its full, wrapped label and subtitle. With
 * `bodyH`, the icon and text are centred in the top `bodyH` of the box (the
 * rest holds the chips of its uncabled ports).
 */
export function deviceNode(ref: string, label: string, sub: string, type: string, b: CBox, extraClass = '', bodyH = b.h, layer3?: boolean, services: Array<'dhcp' | 'dns'> = [], glyph?: string, servicesTip = '', unmanaged = false): VNode {
  const x = b.cx - b.w / 2;
  const y = b.cy - b.h / 2;
  const body = deviceBody(label, sub, 0, 0);
  const textX = x + DEVICE_TEXT_X;
  const mid = y + bodyH / 2;
  const top = mid - body.textH / 2;
  // a switch says its layer: an own glyph for a Layer 3 switch, and a badge over the icon's lower right corner (inside the icon's column)
  // (an unmanaged switch has no layer badge: its line says what it is)
  const sw = capabilities({ type, layer3, unmanaged }).switchFeatures;
  const badge = sw ? layerBadge(!!layer3, x + 12 + DEVICE_ICON - BADGE_W, mid + DEVICE_ICON / 2 - BADGE_H + 5) : null;
  return h('g', { class: 'node device ' + extraClass + (sw ? (layer3 ? ' layer3' : ' layer2') : ''), 'data-ref': ref, 'data-endpoint': 'device' }, [
    servicesTip ? h('title', {}, `Services: ${servicesTip}`) : null,
    h('rect', { class: 'dev-box', x, y, width: b.w, height: b.h, rx: 8 }),
    deviceIcon(glyph || type, x + 12, mid - DEVICE_ICON / 2, DEVICE_ICON, layer3),
    badge,
    // a server's DHCP and DNS servers: a badge each over the icon (DHCP above, DNS below), in its column
    ...services.map((svc) => serviceBadge(svc, x + 12, svc === 'dhcp' ? mid - DEVICE_ICON / 2 - BADGE_H + 4 : mid + DEVICE_ICON / 2 - 4)),
    textLines({ class: 'dev-label' }, body.label, textX, top),
    body.sub.lines.length ? textLines({ class: 'dev-sub' }, body.sub, textX, top + body.textH - body.sub.h) : null,
  ]);
}

/** One line of a port's label: the interface's name, or the port's tagging. */
interface PortLabelLine {
  text: string;
  kind: 'name' | 'tag';
  x: number;
  y: number;
  rect: Rect;
}

/**
 * Where the label of a port is drawn: its interface's name and, under it,
 * the layer-2 tagging of the link end ("U 10 · T 20,30"); the rectangles
 * they cover. A port on the left or right side has its name above the
 * cable and its tagging below it; a port on the top or bottom side has both
 * beyond its end, the tagging outermost. The layout reserved this room
 * (layout/physical.ts).
 */
/** Height of the ⚠ mark above a cable label whose ends' tagging differs. */
const WARN_MARK_H = 17;

function portLabelBox(p: PortPos): { anchor: string; lines: PortLabelLine[]; rect: Rect } {
  const lines: PortLabelLine[] = [];
  const add = (text: string | undefined, kind: 'name' | 'tag', x: number, y: number, anchor: string): void => {
    if (!text) return;
    const w = textWidth(text, PORT_FONT);
    const left = anchor === 'middle' ? x - w / 2 : anchor === 'end' ? x - w : x;
    lines.push({ text, kind, x, y, rect: { x: left, y: y - 9, w, h: 12 } });
  };
  let anchor: string;
  if (p.side === 'top' || p.side === 'bottom') {
    anchor = 'middle';
    const y = p.y + p.ny * 12 + (p.side === 'top' ? -1 : 8);
    add(p.iface, 'name', p.x, y, anchor);
    add(p.tag, 'tag', p.x, p.iface ? y + p.ny * 12 : y, anchor);
  } else {
    anchor = p.side === 'left' ? 'end' : 'start';
    const x = p.x + p.nx * PORT_LABEL_GAP;
    add(p.iface, 'name', x, p.y - 5, anchor);
    add(p.tag, 'tag', x, p.y + 13, anchor);
  }
  return { anchor, lines, rect: lines.length ? unionRect(lines.map((l) => l.rect)) : { x: p.x, y: p.y, w: 0, h: 0 } };
}

/** How many of the rectangles a line runs through (a line along an edge does not count), each segment by itself. */
function throughRects(pts: Pt[], rects: Rect[]): number {
  let n = 0;
  for (const r of rects) {
    const core = { x: r.x + 1, y: r.y + 1, w: r.w - 2, h: r.h - 2 };
    for (let k = 0; k + 1 < pts.length; k++) if (segmentHitsRect(pts[k], pts[k + 1], core)) n++;
  }
  return n;
}

/** What leading through another obstacle costs, for a cable whose shortest way crosses a port: more than any way round. */
const ROUTE_BLOCKED_COST = 20000;

/** What a cable crossing another one costs, in the choice of its way around a box: a long way round is better than a crossing. */
export const ROUTE_CROSSING_COST = 400;

/**
 * Way points between `s` and `e` that lead around the boxes the straight
 * line would pass through (at most a few bends), `m` clear of their corners.
 * Of the ways around a box the shortest is taken, a way that crosses one of
 * `avoid` (the other cables) costing ROUTE_CROSSING_COST more per crossing;
 * on a tie the first in a fixed order (deterministic). Used by both views.
 * With `blocked`, every other obstacle a way leads through costs that much.
 */
export function detour(s: Pt, e: Pt, obstacles: Rect[], depth: number, m = 12, avoid: Array<[Pt, Pt]> = [], blocked = 0): Pt[] {
  if (depth >= 4) return [];
  let hit: Rect | null = null;
  let hitD = Infinity;
  for (const o of obstacles) {
    if (!segmentHitsRect(s, e, o)) continue;
    const d = Math.hypot(o.x + o.w / 2 - s.x, o.y + o.h / 2 - s.y);
    if (d < hitD) {
      hitD = d;
      hit = o;
    }
  }
  if (!hit) return [];
  const corners: Pt[] = [
    { x: hit.x - m, y: hit.y - m },
    { x: hit.x + hit.w + m, y: hit.y - m },
    { x: hit.x - m, y: hit.y + hit.h + m },
    { x: hit.x + hit.w + m, y: hit.y + hit.h + m },
  ];
  const len = (p: Pt, q: Pt): number => Math.hypot(q.x - p.x, q.y - p.y);
  const clear = (p: Pt, q: Pt): boolean => !segmentHitsRect(p, q, hit as Rect);
  // around one corner, or, when the box lies squarely in the way, along one of its sides (two corners)
  const ways: Pt[][] = corners.map((c) => [c]);
  for (const [i, j] of [[0, 2], [1, 3], [0, 1], [2, 3]]) {
    ways.push([corners[i], corners[j]], [corners[j], corners[i]]);
  }
  const usable = ways
    .map((w, i) => ({ w, i, cost: len(s, w[0]) + (w.length > 1 ? len(w[0], w[1]) : 0) + len(w[w.length - 1], e) + (avoid.length ? ROUTE_CROSSING_COST * polylineCrossings([s, ...w, e], avoid) : 0) + (blocked ? blocked * throughRects([s, ...w, e], obstacles) : 0) }))
    .filter((x) => clear(s, x.w[0]) && clear(x.w[x.w.length - 1], e))
    .sort((p, q) => p.cost - q.cost || p.i - q.i);
  if (!usable.length) return [];
  const w = usable[0].w;
  return [...detour(s, w[0], obstacles, depth + 1, m, avoid, blocked), ...w, ...detour(w[w.length - 1], e, obstacles, depth + 1, m, avoid, blocked)];
}

/**
 * The points of a cable from port to port. Where it has to bend, it goes
 * around the device boxes and around `ports` (the squares and labels of
 * the other ports), so it never runs across another port of a device.
 */
export function cableRoute(pa: PortPos, pb: PortPos, boxes: Map<string, Rect>, ports: Rect[] = [], avoid: Array<[Pt, Pt]> = []): Pt[] {
  const facing = pa.nx === -pb.nx && pa.ny === -pb.ny;
  const a = { x: pa.x, y: pa.y };
  const b = { x: pb.x, y: pb.y };
  // two ports looking at each other on one line: one straight segment
  if (facing && (pa.nx !== 0 ? Math.abs(pa.y - pb.y) < 0.5 && (pb.x - pa.x) * pa.nx > 0 : Math.abs(pa.x - pb.x) < 0.5 && (pb.y - pa.y) * pa.ny > 0)) {
    let blocked = false;
    boxes.forEach((o, id) => {
      if (id !== pa.device && id !== pb.device && segmentHitsRect(a, b, o)) blocked = true;
    });
    if (!blocked) return [a, b];
  }
  const sa = { x: pa.x + pa.nx * STUB, y: pa.y + pa.ny * STUB };
  const sb = { x: pb.x + pb.nx * STUB, y: pb.y + pb.ny * STUB };
  // (a port area the stub ends in can't be avoided: it is left out; one a device's
  // obstacle already covers is left out too, or the way around it could end inside that device's)
  const inside = (p: Pt, r: Rect): boolean => p.x > r.x && p.x < r.x + r.w && p.y > r.y && p.y < r.y + r.h;
  const covered = (r: Rect, o: Rect): boolean => r.x >= o.x && r.y >= o.y && r.x + r.w <= o.x + o.w && r.y + r.h <= o.y + o.h;
  const around = Array.from(boxes.values());
  const obstacles = around.concat(ports.filter((r) => !inside(sa, r) && !inside(sb, r) && !around.some((o) => covered(r, o))));
  const way = detour(sa, sb, obstacles, 0, 12, avoid);
  // The way around one box can lead back over the ports of the cable's own device, with no bend left to go
  // around them: such a cable (only such a one) looks for a way that is clear of every obstacle.
  const own = [boxes.get(pa.device), boxes.get(pb.device)].filter((o): o is Rect => !!o);
  const others = ports.filter((r) => !inside(sa, r) && !inside(sb, r) && own.some((o) => rectsOverlap(r, o)));
  const over = throughRects([sa, ...way, sb], others);
  if (over) {
    const other = detour(sa, sb, obstacles, 0, 12, avoid, ROUTE_BLOCKED_COST);
    if (throughRects([sa, ...other, sb], others) < over) return [a, sa, ...other, sb, b];
  }
  return [a, sa, ...way, sb, b];
}

/**
 * The points of a cable from port to port with horizontal and vertical
 * segments only (the Structured arrangement): straight where the two ports
 * face each other on one line, else out of each port along its normal and
 * on around the boxes and the other ports (layout/orthogonal.ts).
 */
export function orthoCableRoute(pa: PortPos, pb: PortPos, boxes: Map<string, Rect>, ports: Rect[], lanes: Lanes): Pt[] {
  const facing = pa.nx === -pb.nx && pa.ny === -pb.ny;
  const a = { x: pa.x, y: pa.y };
  const b = { x: pb.x, y: pb.y };
  if (facing && (pa.nx !== 0 ? Math.abs(pa.y - pb.y) < 0.5 && (pb.x - pa.x) * pa.nx > 0 : Math.abs(pa.x - pb.x) < 0.5 && (pb.y - pa.y) * pa.ny > 0)) {
    // (ports less than half a px off one line: the line is drawn exactly straight, at the first port's)
    const b2 = pa.nx !== 0 ? { x: b.x, y: a.y } : { x: a.x, y: b.y };
    let blocked = false;
    boxes.forEach((o, id) => {
      if (id !== pa.device && id !== pb.device && segmentHitsRect(a, b2, o)) blocked = true;
    });
    if (!blocked) return [a, b2];
  }
  const sa = { x: pa.x + pa.nx * STUB, y: pa.y + pa.ny * STUB };
  const sb = { x: pb.x + pb.nx * STUB, y: pb.y + pb.ny * STUB };
  const inside = (p: Pt, r: Rect): boolean => p.x > r.x && p.x < r.x + r.w && p.y > r.y && p.y < r.y + r.h;
  const covered = (r: Rect, o: Rect): boolean => r.x >= o.x && r.y >= o.y && r.x + r.w <= o.x + o.w && r.y + r.h <= o.y + o.h;
  const around = Array.from(boxes.values());
  const obstacles = around.concat(ports.filter((r) => !inside(sa, r) && !inside(sb, r) && !around.some((o) => covered(r, o))));
  return simplify([a, ...orthoRoute(sa, { x: pa.nx, y: pa.ny }, sb, { x: pb.nx, y: pb.ny }, obstacles, 12, lanes), b]);
}

/** gap between two cables that share a corridor (Structured) */
const ORTHO_GAP = 8;
/** up to this many cables, each one is routed a second time knowing all the others (Structured) */
const ORTHO_SECOND_PASS = 150;

/**
 * The automatic edge of a port in the Physical view: where the layout puts it without its own `side`
 * (the device's port_sides still apply), with the boxes as drawn. A drag that drops a port there
 * removes its `side` instead of writing it. Null when the port has no cable or interconnect (it is
 * drawn as a chip in the box, on no edge) or there is no such device. With several cables on one
 * port, its first by cable id.
 */
export function autoPortSide(model: Model, layout: PhysicalLayout, device: string, iface: string): Side | null {
  const boxes = physicalBoxes(layout, new Map());
  const ports = assignPorts(portLinks(model).concat(opaquePortLinks(model)), boxes, portSideMap(model));
  const p = ports.filter((x) => x.device === device && x.iface === iface).sort((u, v) => (u.key < v.key ? -1 : u.key > v.key ? 1 : 0))[0];
  return p ? p.auto : null;
}

export function renderPhysical(model: Model, layout: PhysicalLayout, opts: ViewOptions): SceneResult {
  const boxes = physicalBoxes(layout, opts.positions);
  // (the cables, and the interconnects' connections: a point-to-point line, a bus's taps)
  const icLinks = opaquePortLinks(model);
  // (the edges the model pins: the same map the layout read, model/port-sides.ts)
  const ports = assignPorts(portLinks(model).concat(icLinks), boxes, portSideMap(model));
  // a group's frame also holds the labels of its devices' top and bottom ports (a port's VLANs reach one line beyond its name)
  const labelParts = new Map<string, Rect[]>();
  for (const p of ports) {
    if (!p.tag || (p.side !== 'top' && p.side !== 'bottom')) continue;
    const d = model.index.devices.get(p.device);
    if (!d || !d.group) continue;
    labelParts.set(d.group, (labelParts.get(d.group) || []).concat([portLabelBox(p).rect]));
  }
  // a bus's bar is in its participants' group
  for (const ic of model.interconnects) {
    const b = boxes.get(ic.id);
    const g = b ? busGroup(model.index, ic) : null;
    if (b && g) labelParts.set(g, (labelParts.get(g) || []).concat([boxRect(b)]));
  }
  const grects = groupRects(model, boxes, labelParts);
  const portByKey = new Map<string, PortPos>(ports.map((p) => [p.key, p] as [string, PortPos]));
  const placer = new LabelPlacer();
  const obstacles = new Map<string, Rect>();
  model.devices.forEach((d) => {
    const b = boxes.get(d.id);
    // (a guest is inside its host's box)
    if (!b) return;
    placer.block(boxRect(b, 2));
    obstacles.set(d.id, boxRect(b, 5));
  });
  // (a bus's bar is in the way of the cables, as a device is)
  for (const ic of model.interconnects) {
    const b = boxes.get(ic.id);
    if (!b) continue;
    placer.block(boxRect(b, 2));
    obstacles.set(ic.id, boxRect(b, 5));
  }
  const icDrawn = icLinks.map((l) => ({ l, pa: portByKey.get(l.id + ':a'), pb: portByKey.get(l.id + ':b') })).filter((x): x is { l: typeof x.l; pa: PortPos; pb: PortPos } => !!x.pa && !!x.pb);

  // ---- groups (outermost first so children draw on top)
  const showGroups = opts.showGroups !== false;
  const groupTitles: VNode[] = [];
  const groupNodes = showGroups ? groupFrames(model, grects, placer, groupTitles) : [];

  // ---- ports and cables: port labels first, they have fixed places
  const linkNodes: VNode[] = [];
  const labelNodes: VNode[] = [];
  const portNodes: VNode[] = [];
  const drawn = model.links
    .map((l) => ({ l, pa: portByKey.get(l.id + ':a'), pb: portByKey.get(l.id + ':b') }))
    .filter((x): x is { l: typeof x.l; pa: PortPos; pb: PortPos } => !!x.pa && !!x.pb);
  const extra: Rect[] = [];
  if (opts.showLabels) {
    for (const { pa, pb } of drawn.concat(icDrawn as typeof drawn)) {
      for (const p of [pa, pb]) {
        // (a bus's end of a tap has no port of its own)
        if (!p.iface && model.index.interconnects.has(p.device)) continue;
        const pl = portLabelBox(p);
        for (const ln of pl.lines) {
          // the name belongs to the interface; the tagging to the end of the link (its field in the Edit tab)
          const attrs =
            ln.kind === 'name'
              ? { class: 'halo port-label', 'data-ref': `iface:${p.device}:${p.iface}` }
              : { class: 'halo port-tag', 'data-ref': 'link:' + p.linkId, 'data-field': p.key.slice(p.key.lastIndexOf(':') + 1), 'data-value': '' };
          labelNodes.push(h('text', { ...attrs, x: ln.x, y: ln.y, 'text-anchor': pl.anchor, 'font-size': PORT_FONT }, ln.text));
          placer.block(ln.rect);
          extra.push(ln.rect);
        }
      }
    }
  }
  // the area of every port (its square and its label): other cables keep clear of it
  const portArea = new Map<string, Rect[]>();
  for (const { pa, pb } of drawn.concat(icDrawn as typeof drawn)) {
    for (const p of [pa, pb]) {
      const rs: Rect[] = [{ x: p.x - 6.5, y: p.y - 6.5, w: 13, h: 13 }];
      if (opts.showLabels) for (const ln of portLabelBox(p).lines) rs.push(ln.rect);
      portArea.set(p.key, rs);
    }
  }
  const otherPorts = (keys: string[]): Rect[] => {
    const out: Rect[] = [];
    portArea.forEach((rs, k) => {
      if (keys.indexOf(k) < 0) out.push(...rs);
    });
    return out;
  };
  // cables in id order, so label placement never depends on the order in the file
  const byId = drawn.slice().sort((p, q) => (p.l.id < q.l.id ? -1 : p.l.id > q.l.id ? 1 : 0));
  const labelAt = new Map<string, VNode[]>();
  // a device other than the cable's own two is gone around together with its ports and their labels
  const withPorts = new Map<string, Rect>();
  obstacles.forEach((r, id) => {
    const parts = [r];
    for (const p of ports) if (p.device === id) parts.push(...(portArea.get(p.key) || []));
    withPorts.set(id, unionRect(parts));
  });
  // Each cable is routed twice: alone, then knowing where the others run (their first ways), so that
  // where it must go around a box it takes a side that crosses none of them when it can.
  const routes = new Map<string, Pt[]>();
  const aroundOf = (pa: PortPos, pb: PortPos): Map<string, Rect> => {
    const around = new Map<string, Rect>();
    obstacles.forEach((r, id) => around.set(id, id === pa.device || id === pb.device ? r : (withPorts.get(id) as Rect)));
    return around;
  };
  if (opts.orthogonal) {
    // Structured: horizontal and vertical segments only. Laid one after the other (each knowing the ones
    // before), then each again knowing where all the others run now (the ones already laid again included),
    // and finally cables sharing a corridor spread apart.
    const lanes = newLanes();
    for (const { l, pa, pb } of byId) {
      const pts = orthoCableRoute(pa, pb, aroundOf(pa, pb), otherPorts([pa.key, pb.key]), lanes);
      routes.set(l.id, pts);
      addLanes(lanes, pts);
    }
    // (on large models one pass: the second one doubles the time for little)
    for (const { l, pa, pb } of byId.length > ORTHO_SECOND_PASS ? [] : byId) {
      if ((routes.get(l.id) as Pt[]).length <= 2) continue;
      const others = newLanes();
      routes.forEach((q, id) => {
        if (id !== l.id) addLanes(others, q);
      });
      routes.set(l.id, orthoCableRoute(pa, pb, aroundOf(pa, pb), otherPorts([pa.key, pb.key]), others));
    }
    const list: SepRoute[] = byId.map(({ l }) => ({ id: l.id, pts: routes.get(l.id) as Pt[], width: speedWidth(l.speed) }));
    separate(list, ORTHO_GAP, Array.from(obstacles.values()));
    for (const r of list) routes.set(r.id, r.pts);
  } else for (const { l, pa, pb } of byId) routes.set(l.id, cableRoute(pa, pb, aroundOf(pa, pb), otherPorts([pa.key, pb.key])));
  const first = new Map(routes);
  for (const { l, pa, pb } of byId) {
    if (opts.orthogonal) break;
    const pts = first.get(l.id) as Pt[];
    // (a straight cable has no way to choose)
    if (pts.length <= 2) continue;
    const avoid: Array<[Pt, Pt]> = [];
    first.forEach((q, id) => {
      if (id === l.id) return;
      for (let k = 0; k + 1 < q.length; k++) avoid.push([q[k], q[k + 1]]);
    });
    routes.set(l.id, cableRoute(pa, pb, aroundOf(pa, pb), otherPorts([pa.key, pb.key]), avoid));
  }
  // the interconnects' connections, routed as cables are, once the cables are laid
  const icRoutes = new Map<string, Pt[]>();
  {
    const lanes = newLanes();
    if (opts.orthogonal) routes.forEach((q) => addLanes(lanes, q));
    for (const { l, pa, pb } of icDrawn.slice().sort((p, q) => (p.l.id < q.l.id ? -1 : 1))) {
      const pts = opts.orthogonal ? orthoCableRoute(pa, pb, aroundOf(pa, pb), otherPorts([pa.key, pb.key]), lanes) : cableRoute(pa, pb, aroundOf(pa, pb), otherPorts([pa.key, pb.key]));
      icRoutes.set(l.id, pts);
      if (opts.orthogonal) addLanes(lanes, pts);
    }
  }
  // an aggregate's name keeps clear of the cables
  icRoutes.forEach((pts) => {
    for (let k = 0; k + 1 < pts.length; k++) placer.blockLine(pts[k], pts[k + 1], 2);
  });
  routes.forEach((pts) => {
    for (let k = 0; k + 1 < pts.length; k++) placer.blockLine(pts[k], pts[k + 1], 2);
  });
  // the cables' parts (converters, adapters, connectors): their marks are in the way of every label, so all are laid first
  const partDraws = new Map<string, ReturnType<typeof drawParts>>();
  for (const { l } of byId) {
    const pts = routes.get(l.id);
    if (!pts || !l.parts || !l.parts.length) continue;
    const pd = drawParts('link:' + l.id, l.parts, pts, l.medium, speedWidth(l.speed), extra);
    partDraws.set(l.id, pd);
    for (const r of pd.rects) {
      placer.block(r);
      extra.push(r);
    }
  }
  for (const { l } of byId) {
    const pts = routes.get(l.id) as Pt[];
    // the longest segment carries the label
    let seg = 0;
    let segLen = -1;
    for (let i = 0; i + 1 < pts.length; i++) {
      const d = Math.hypot(pts[i + 1].x - pts[i].x, pts[i + 1].y - pts[i].y);
      if (d > segLen + 0.01) {
        segLen = d;
        seg = i;
      }
    }
    const out: VNode[] = [];
    const pd = partDraws.get(l.id);
    const mismatch = !!linkTagNote(model, l);
    const text = opts.showLabels ? linkLabelText(model, l) : '';
    const lineFields = opts.showLabels ? linkLabelExtraFields(l, model.showAttrs) : [];
    const lines = lineFields.map((x) => x.line);
    let center = { x: (pts[seg].x + pts[seg + 1].x) / 2, y: (pts[seg].y + pts[seg + 1].y) / 2 };
    if (text || lines.length) {
      const box = linkLabelBox(text, lines);
      // ends whose layer-2 tagging differs are marked above the label: the mark is part of the room it takes
      const mark = mismatch ? WARN_MARK_H : 0;
      const step = Math.max(14, box.h + mark + 2);
      // a documentation link: its icon beside the label's first line (room on both sides, so the text stays centred)
      const doc = docsOf(model, 'link:' + l.id);
      const docW = doc.length ? 2 * (DOC_BADGE + 4) : 0;
      center = placer.place(alongSegment(pts[seg], pts[seg + 1], 0.5, [0, -26, 26, -52, 52, -80, 80, -110, 110], [0, -step, step, -2 * step, 2 * step]), box.w + docW, box.h + mark);
      const r = centerRect(center, box.w + docW, box.h + mark);
      extra.push(r);
      if (doc.length) out.push(docBadge('link:' + l.id, doc, center.x + box.w / 2 + 4 + DOC_BADGE / 2, r.y + mark + DOC_BADGE / 2 + 1));
      if (placer.leaderFrom) out.push(leaderLine(placer.leaderFrom, r, 'link:' + l.id));
      out.push(textLines({ class: 'halo link-label' + (mismatch ? ' net-mismatch' : ''), 'data-ref': 'link:' + l.id, 'text-anchor': 'middle' }, box.block, center.x, r.y + mark + 1, addressLineAttrs(box.block, lineFields)));
      if (mismatch) out.push(h('text', { class: 'halo net-warn', 'data-ref': 'link:' + l.id, x: center.x, y: r.y + 14, 'text-anchor': 'middle' }, '⚠'));
    } else if (mismatch) {
      // … and on the cable itself when labels are off
      out.push(h('text', { class: 'halo net-warn', 'data-ref': 'link:' + l.id, x: center.x, y: center.y - 8, 'text-anchor': 'middle' }, '⚠'));
    }
    labelAt.set(l.id, out);
    for (const p of pts) extra.push({ x: p.x - 8, y: p.y - 8, w: 16, h: 16 });
    const ms = mediumStyle(l.medium);
    const d = pts.map((p, i) => (i ? 'L' : 'M') + n(p.x) + ' ' + n(p.y)).join('');
    // the path runs from end a to end b (the traffic animation follows it); a one-way cable has an arrow at end b
    const oneWay = l.direction === 'unidirectional';
    labelAt.set(l.id + '\u0000path', [
      h('g', { class: `link cable medium-${cssToken(ms.key)}${mismatch ? ' net-mismatch' : ''}${pts.length === 2 ? ' straight' : ''}${oneWay ? ' one-way' : ''}`, 'data-ref': 'link:' + l.id }, [
        h('path', { class: 'hit', d }),
        h('path', { class: 'cable-line', d, stroke: ms.color, 'stroke-width': speedWidth(l.speed), 'stroke-dasharray': ms.dash }),
        ...(pd ? pd.lines : []),
        oneWay ? cableArrow(pts[pts.length - 1], pts[pts.length - 2], ms.color) : null,
        ...(pd ? pd.marks : []),
      ]),
    ]);
  }
  // ---- the non-IP interconnects (diagram/interconnects.ts): lines, buses' bars and taps, diamonds, labels and role badges
  const ic = interconnectNodes(model, boxes, (k) => portByKey.get(k), (id) => icRoutes.get(id), placer, opts.showLabels, extra);
  // ---- aggregates (LAG / port-channel): a bracket around the run of member ports on a side, named by the aggregate
  const lagNodes = lagMarks(model, ports, placer, opts.showLabels, extra);

  // emit in model order (as before), whatever order the labels were placed in
  for (const { l, pa, pb } of drawn) {
    const ms = mediumStyle(l.medium);
    linkNodes.push(...(labelAt.get(l.id + '\u0000path') as VNode[]));
    for (const p of [pa, pb]) {
      // a trunk (several VLANs) is a larger square with a thick frame: its shape says it, not its colour
      const trunk = !!p.tag && /^T /.test(p.tag);
      const r = trunk ? 5.5 : 4.5;
      portNodes.push(
        h('rect', {
          // a cable plugged into the device as a whole (no interface named) ends in a hollow square
          class: p.iface ? (trunk ? 'port trunk' : 'port') : 'port dev-end',
          'data-ref': p.iface ? `iface:${p.device}:${p.iface}` : 'device:' + p.device,
          'data-endpoint': p.iface ? 'iface' : 'device',
          x: p.x - r,
          y: p.y - r,
          width: 2 * r,
          height: 2 * r,
          rx: 1.5,
          fill: ms.color,
        }),
      );
    }
    labelNodes.push(...(labelAt.get(l.id) as VNode[]));
  }

  // ---- devices: label, the entries of their interfaces, and the chips of their uncabled ports at the bottom of the box;
  // a host's interior (virtual switches, container networks, its guests) between its label and its entries
  const deviceNodes: VNode[] = [];
  const wireNodes: VNode[] = [];
  const paint = { deviceNode, entryNodes };
  for (const d of model.devices) {
    const b = boxes.get(d.id);
    // a guest is drawn inside its host
    if (!b) continue;
    const flow = spareChipFlow(spareIds(model, d), b.w);
    const chipsH = chipStripH(flow);
    const items = entryItems(model, d, 'physical');
    const listH = physicalListH(entriesSize(items));
    const inner = hostInterior(model, d.id);
    const innerH = inner ? inner.h + ENTRY_MARGIN : 0;
    if (flow.items.length) portNodes.push(...chipNodes(d.id, flow, b.cx - b.w / 2 + IFCHIP_PAD, b.cy + b.h / 2 - chipsH, 'port-chip', () => ''));
    if (items.length) portNodes.push(...entryNodes(items, b.cx - b.w / 2 + ENTRY_MARGIN, b.cy + b.h / 2 - chipsH - listH, b.w - 2 * ENTRY_MARGIN));
    const bodyH = b.h - chipsH - listH - innerH;
    deviceNodes.push(deviceNode('device:' + d.id, d.label, [deviceTypeLine(d), serviceBadgesText(d)].filter((x) => !!x).join('\n'), d.type, b, 'type-' + cssToken(d.type) + (inner ? ' host' : ''), bodyH, d.layer3, [], glyphFor(d), serviceListText(d), d.unmanaged));
    if (inner) {
      const ox = b.cx - inner.w / 2;
      const oy = b.cy - b.h / 2 + bodyH;
      const guests = new Map<string, Rect>();
      interiorNodes(inner, ox, oy, paint, { nodes: deviceNodes, wires: wireNodes, guests });
      wireNodes.push(...externalWires(inner, ox, oy, boxRect(b), ports, d.id));
    }
  }

  // everything drawn is inside the bounds: boxes, groups, labels and cable bends
  const rects: Rect[] = [];
  if (showGroups) grects.forEach((r) => rects.push({ x: r.x - 20, y: r.y - 20, w: r.w + 40, h: r.h + 40 }));
  boxes.forEach((b) => rects.push({ x: b.cx - b.w / 2 - 50, y: b.cy - b.h / 2 - 40, w: b.w + 100, h: b.h + 80 }));
  for (const r of extra) rects.push({ x: r.x - 12, y: r.y - 12, w: r.w + 24, h: r.h + 24 });
  const bounds = unionRect(rects);

  const root = h('g', { class: 'scene scene-physical' + (opts.orthogonal ? ' orthogonal' : '') }, [
    h('g', { class: 'layer-groups' }, groupNodes),
    h('g', { class: 'layer-links' }, linkNodes.concat(ic.lines)),
    h('g', { class: 'layer-nodes' }, deviceNodes.concat(ic.bars)),
    h('g', { class: 'layer-vwires' }, wireNodes),
    h('g', { class: 'layer-ports' }, portNodes.concat(lagNodes.marks, ic.ports)),
    h('g', { class: 'layer-labels' }, groupTitles.concat(labelNodes, lagNodes.labels, ic.labels)),
  ]);
  // the documentation links: on top of everything, so a click always reaches them
  const docs = docBadges(model, root);
  if (docs.length) root.children.push(h('g', { class: 'layer-docs' }, docs));
  return {
    conflicts: placer.conflicts + nodeOverlaps(Array.from(boxes.values()).map((b) => boxRect(b))),
    routes,
    root,
    bounds,
  };
}

/**
 * The aggregates of the physical view: for every virtual interface with
 * member ports (a LAG, port-channel, bond), a bracket around each run of its
 * cabled member ports along a side of the device, and the aggregate's name
 * beside it. Both carry the aggregate's ref, so selecting it, or one of its
 * members, highlights the bundle and its ports together.
 */
function lagMarks(model: Model, ports: PortPos[], placer: LabelPlacer, showLabels: boolean, extra: Rect[]): { marks: VNode[]; labels: VNode[] } {
  const marks: VNode[] = [];
  const labels: VNode[] = [];
  for (const d of model.devices) {
    for (const agg of d.logical.filter((i) => i.members.length > 0).slice().sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))) {
      const ref = `iface:${d.id}:${agg.id}`;
      const bySide = new Map<string, PortPos[]>();
      for (const p of ports) {
        if (p.device !== d.id) continue;
        if (!bySide.has(p.side)) bySide.set(p.side, []);
        (bySide.get(p.side) as PortPos[]).push(p);
      }
      bySide.forEach((list, side) => {
        const horiz = side === 'top' || side === 'bottom';
        list.sort((u, v) => (horiz ? u.x - v.x : u.y - v.y) || (u.key < v.key ? -1 : 1));
        // runs of consecutive members (another port between two members ends a run)
        const runs: PortPos[][] = [];
        let cur: PortPos[] = [];
        for (const p of list) {
          if (p.iface !== undefined && agg.members.indexOf(p.iface) >= 0) cur.push(p);
          else if (cur.length) {
            runs.push(cur);
            cur = [];
          }
        }
        if (cur.length) runs.push(cur);
        for (const run of runs) {
          const x0 = Math.min(...run.map((p) => p.x));
          const x1 = Math.max(...run.map((p) => p.x));
          const y0 = Math.min(...run.map((p) => p.y));
          const y1 = Math.max(...run.map((p) => p.y));
          const r: Rect = horiz ? { x: x0 - 8.5, y: y0 - 6, w: x1 - x0 + 17, h: 12 } : { x: x0 - 6, y: y0 - 8.5, w: 12, h: y1 - y0 + 17 };
          marks.push(h('rect', { class: 'lag-mark', 'data-ref': ref, 'data-side': side, x: r.x, y: r.y, width: r.w, height: r.h, rx: 6 }));
          extra.push(r);
          if (!showLabels) continue;
          const w = textWidth(agg.id, LAG_FONT) * 1.15 + 4;
          const hgt = 13;
          const p0 = run[0];
          const out = 12 + (horiz ? hgt / 2 : w / 2);
          // beyond the ends of the bracket, outside the box
          const cands: Pt[] = horiz
            ? [
                { x: r.x - 4 - w / 2, y: p0.y + p0.ny * 9 },
                { x: r.x + r.w + 4 + w / 2, y: p0.y + p0.ny * 9 },
                { x: r.x - 4 - w / 2, y: p0.y + p0.ny * 24 },
                { x: r.x + r.w + 4 + w / 2, y: p0.y + p0.ny * 24 },
              ]
            : [
                { x: p0.x + p0.nx * out, y: r.y - 3 - hgt / 2 },
                { x: p0.x + p0.nx * out, y: r.y + r.h + 3 + hgt / 2 },
                { x: p0.x + p0.nx * (out + 14), y: r.y - 3 - hgt / 2 },
                { x: p0.x + p0.nx * (out + 14), y: r.y + r.h + 3 + hgt / 2 },
              ];
          const c = placer.place(cands, w, hgt, true);
          const lr = centerRect(c, w, hgt);
          extra.push(lr);
          if (placer.leaderFrom) labels.push(leaderLine({ x: r.x + r.w / 2, y: r.y + r.h / 2 }, lr, ref));
          labels.push(h('text', { class: 'halo lag-label addr', 'data-ref': ref, x: c.x, y: c.y + 3.5, 'text-anchor': 'middle', 'font-size': LAG_FONT }, agg.id));
        }
      });
    }
  }
  return { marks, labels };
}

const LAG_FONT = 9.5;

/** An entry in a device's box: what it shows, and the object it belongs to. */
export interface EntryItem {
  header: string;
  lines: string[];
  ref: string;
  /** the field of the configuration each line shows (same order as `lines`) */
  fields: LineField[];
  /** classes: if-entry plus the kind (loop-chip, logical-chip kind-…, phys-entry, dev-addr, route-table) */
  cls: string;
  /** an interface can be an endpoint of a new connection; the device's own entry is not one */
  endpoint: boolean;
  /** a route table: the ref of each line (its route), which is selected on its own */
  lineRefs?: string[];
}

/**
 * The entries of a device's box in a view, in the order the layout sized
 * them (layout/input.ts entryTexts): the device's own address lines, then
 * its interfaces, then (logical view) its route tables.
 */
export function entryItems(model: Model, d: Device, view: 'physical' | 'logical'): EntryItem[] {
  const texts = entryTexts(model, d, view);
  const ifaces = deviceEntries(model, d, view);
  const own = deviceAddressLines(d, model.services, model.showAttrs).length > 0 ? 1 : 0;
  const tables = view === 'logical' ? routeTables(d) : [];
  return texts.map((t, i) => {
    if (own && i === 0) return { ...t, ref: 'device:' + d.id, fields: deviceOwnLines(d, model.services, model.showAttrs).map((x) => x.field), cls: 'if-entry dev-addr', endpoint: false };
    if (i >= own + ifaces.length) {
      const tb = tables[i - own - ifaces.length];
      return { ...t, ref: 'device:' + d.id, fields: tb.refs.map(() => ({ field: '', value: '' })), cls: 'if-entry route-table', endpoint: false, lineRefs: tb.refs };
    }
    const e = ifaces[i - own];
    const kind = e.kind === 'loopback' ? 'loop-chip' : e.kind === 'physical' ? 'phys-entry' : 'logical-chip kind-' + e.kind;
    return { ...t, ref: e.ref, fields: e.fields, cls: 'if-entry ' + kind, endpoint: true };
  });
}

/**
 * Entries stacked from (x, y), each `w` wide: a frame, the interface's name,
 * and its addresses and identifiers, one per line, in the monospace font.
 */
export function entryNodes(items: EntryItem[], x: number, y: number, w: number): VNode[] {
  const out: VNode[] = [];
  let top = y;
  for (const it of items) {
    const b = entryBox(it);
    // a route table belongs to its device, but it is not highlighted with it: its frame and title follow the
    // device's dimming only, and each line is its own route
    const table = it.lineRefs ? { 'data-ref': it.ref } : {};
    const kids: VNode[] = [h('rect', { ...table, x, y: top, width: w, height: b.h, rx: 4 })];
    let ty = top + ENTRY_PAD_Y;
    if (it.header) {
      kids.push(textLines({ ...table, class: 'if-name addr', 'font-size': ENTRY_FONT }, { lines: [it.header], size: ENTRY_FONT, w: 0, h: ENTRY_LH, mono: 0 }, x + ENTRY_PAD_X, ty));
      ty += ENTRY_LH;
    }
    // a route table's lines are each a route of their own (selectable, highlighted on their own)
    const lineAttrs = it.lineRefs ? it.lineRefs.map((ref) => ({ 'data-ref': ref })) : it.fields.map(fieldAttrs);
    if (it.lines.length) kids.push(textLines({ class: 'if-lines', 'font-size': ENTRY_FONT }, { lines: it.lines, size: ENTRY_FONT, w: 0, h: it.lines.length * ENTRY_LH, mono: 0 }, x + ENTRY_PAD_X, ty, lineAttrs));
    out.push(h('g', { class: it.cls, 'data-ref': it.lineRefs ? undefined : it.ref, 'data-endpoint': it.endpoint ? 'iface' : undefined }, kids));
    top += b.h + ENTRY_GAP;
  }
  return out;
}

/** A device's physical interfaces without a cable, in display order (as the layout sized them). */
export function spareIds(model: Model, d: Device): string[] {
  return sortedByName(d.interfaces.filter((i) => !model.index.ifaceLink.has(ifaceKey(d.id, i.id))).map((i) => i.id), (x) => x);
}

/**
 * Interface chips flowed from (x, y): one selectable chip per interface (ref
 * "iface:<device>:<id>"), each with the interface's full name. `kindOf` adds a class per interface (e.g. its type).
 */
export function chipNodes(device: string, flow: ChipFlow, x: number, y: number, cls: string, kindOf: (id: string) => string): VNode[] {
  return flow.items.map((c) => {
    const ty = y + c.y + IFCHIP_H / 2 + IFCHIP_FONT * 0.35;
    const kind = kindOf(c.id);
    return h('g', { class: `if-chip ${cls}${kind ? ' kind-' + cssToken(kind) : ''}`, 'data-ref': `iface:${device}:${c.id}`, 'data-endpoint': 'iface' }, [
      h('rect', { x: x + c.x, y: y + c.y, width: c.w, height: IFCHIP_H, rx: 3 }),
      h('text', { x: x + c.x + c.w / 2, y: ty, 'text-anchor': 'middle', 'font-size': IFCHIP_FONT }, c.text),
    ]);
  });
}

function n(v: number): string {
  return String(Math.round(v * 10) / 10);
}

/** Safe token for use inside a class name (input-derived strings only ever reach classes through this). */
export function cssToken(s: string): string {
  return s.toLowerCase().replace(/[^a-z0-9_-]+/g, '-').slice(0, 40);
}

/** A server's network services, for its badges ("dhcp", "dns"). */
export function netServiceIds(d: { netServices?: { dhcp?: unknown; dns?: unknown } }): Array<'dhcp' | 'dns'> {
  const out: Array<'dhcp' | 'dns'> = [];
  if (d.netServices && d.netServices.dhcp) out.push('dhcp');
  if (d.netServices && d.netServices.dns) out.push('dns');
  return out;
}
