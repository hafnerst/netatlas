/**
 * The non-IP interconnects in the physical view (model/interconnect.ts):
 * a point-to-point one is a line between its two opaque ports, labelled
 * with its technology and its direction ("USB 2.0 ↔", "RS-232 →"); a
 * shared one (a bus) is a bar of its own — its spine — with a tap from each
 * attachment's port and that attachment's role as a compact badge where the
 * tap meets the bar (C, T, C/T, P, M). One-way data is an arrowhead; the
 * colour (--opaque) is never the only sign: the lines are dashed and the
 * opaque ports are diamonds, a network port's square never.
 *
 * The routes come from the physical renderer (diagram/physical.ts: the
 * cables' routing, around devices and ports); this module only draws. Each
 * line also carries the track the simulation's illustrative transfers move
 * along (sim-anim.ts): a point-to-point line itself, from its first end;
 * for a bus, a hidden track per tap from the port along the bar to its
 * middle. DOM-free.
 */
import { CBox, Pt, Rect } from '../layout/geometry';
import { BUS_FONT } from '../layout/physical';
import { PortPos } from '../layout/physical';
import { TRUNK, drawParts, legScope } from './cable-parts';
import { endKey } from '../model/cable-parts';
import { forkLabel } from '../layout/input';
import { ROLE_BADGE, ROLE_TEXT, interconnectLabel, receives, sends, technologyText } from '../model/interconnect';
import { IcAttachment, Interconnect, Model } from '../model/types';
import { LabelPlacer, alongSegment, centerRect, leaderLine } from './labels';
import { VNode, h } from './scene';
import { DOC_BADGE, docBadge, docsOf } from './doc-badges';

const n = (v: number): string => String(Math.round(v * 10) / 10);
const pathD = (pts: Pt[]): string => pts.map((p, i) => (i ? 'L' : 'M') + n(p.x) + ' ' + n(p.y)).join('');

/** An arrowhead at `end`, pointing away from `from`. */
function arrow(end: Pt, from: Pt): VNode {
  const dx = end.x - from.x;
  const dy = end.y - from.y;
  const d = Math.hypot(dx, dy) || 1;
  const ux = dx / d;
  const uy = dy / d;
  const b = { x: end.x - ux * 9, y: end.y - uy * 9 };
  return h('path', { class: 'ic-arrow', d: `M${n(end.x)} ${n(end.y)}L${n(b.x - uy * 4.5)} ${n(b.y + ux * 4.5)}L${n(b.x + uy * 4.5)} ${n(b.y - ux * 4.5)}Z` });
}

/** An opaque port's marker: a diamond (a network port is a square). */
function diamond(p: PortPos, ic: string): VNode {
  const r = 5.5;
  return h('path', { class: 'port opaque-port', 'data-ref': `iface:${p.device}:${p.iface}`, 'data-endpoint': 'iface', 'data-interconnect': ic, d: `M${n(p.x)} ${n(p.y - r)}L${n(p.x + r)} ${n(p.y)}L${n(p.x)} ${n(p.y + r)}L${n(p.x - r)} ${n(p.y)}Z` });
}

/**
 * A signal or power line differs from a data line by its pattern, never by
 * colour alone (styles.css: data long dashes, signal thin short dashes,
 * power thick dash-dot), and its label has a small mark: a wave, a bolt.
 */
export function classCss(ic: Interconnect): string {
  return ic.class === 'signal' ? ' ic-signal' : ic.class === 'power' ? ' ic-power' : '';
}
/** The mark of a signal or power line's label, 10 px wide, centred on (x, y); null for data. */
export function classMark(ic: Interconnect, x: number, y: number): VNode | null {
  if (ic.class === 'signal') return h('path', { class: 'ic-mark', d: `M${n(x - 5)} ${n(y)}c1.2-4.5 2.5-4.5 3.3 0s2.1 4.5 3.3 0 1.1-2 1.4-2` });
  if (ic.class === 'power') return h('path', { class: 'ic-mark', d: `M${n(x + 1)} ${n(y - 6)}L${n(x - 3.5)} ${n(y + 0.5)}h4.5L${n(x - 1)} ${n(y + 6)}L${n(x + 3.5)} ${n(y - 1)}h-4.5z` });
  return null;
}
/** Room a label's class mark takes beside the text. */
const MARK_W = 14;

/** Where along the longest segment of a route its label goes. */
function longest(pts: Pt[]): number {
  let seg = 0;
  let len = -1;
  for (let i = 0; i + 1 < pts.length; i++) {
    const d = Math.hypot(pts[i + 1].x - pts[i].x, pts[i + 1].y - pts[i].y);
    if (d > len + 0.01) {
      len = d;
      seg = i;
    }
  }
  return seg;
}

export interface InterconnectDraw {
  /** the lines and taps (with their hit areas and tracks) */
  lines: VNode[];
  /** the buses' bars */
  bars: VNode[];
  /** the opaque ports' diamonds */
  ports: VNode[];
  labels: VNode[];
}

/** The tooltip-like title of an interconnect: what it is, in words. */
export function interconnectTitle(ic: Interconnect): string {
  const parts = [technologyText(ic)];
  if (ic.protocol) parts.push(`carrying ${ic.protocol.name}${ic.protocol.version ? ' ' + ic.protocol.version : ''}`);
  if (ic.connector) parts.push(`connector ${ic.connector}`);
  return `${ic.id}: ${parts.join(', ')} — non-IP, ${ic.topology === 'shared' ? 'shared medium' : 'point to point'}`;
}

/**
 * A cable with a split: the trunk from the first endpoint to the fork (a small block, laid out like a bus), then one line to each
 * leg's end. Parts sit on the trunk and on each leg as on a plain cable (the legs' marks run from the fork to the leg's end).
 * The fork and the legs carry their fields (`parts.<s>`, `parts.<s>.legs.<j>`), so a click selects them in the Parts chain.
 */
function drawSplit(model: Model, ic: Interconnect, boxes: Map<string, CBox>, port: (key: string) => PortPos | undefined, route: (id: string) => Pt[] | undefined, placer: LabelPlacer, showLabels: boolean, extra: Rect[], out: InterconnectDraw): void {
  const split = ic.split;
  const ref = 'interconnect:' + ic.id;
  const b = boxes.get(ic.id);
  if (!split || !b) return;
  const s = (ic.parts || []).length;
  const field = 'parts.' + s;
  const what = [split.text, split.label].filter((x) => x).join(' · ');
  out.bars.push(
    h('g', { class: 'node ic interconnect bus fork' + classCss(ic), 'data-ref': ref, 'data-part': String(s), 'data-field': field }, [
      h('title', {}, `Split: ${what}`),
      h('rect', { class: 'ic-bar', x: n(b.cx - b.w / 2), y: n(b.cy - b.h / 2), width: n(b.w), height: n(b.h), rx: 4 }),
      h('text', { class: 'ic-bar-label', x: n(b.cx), y: n(b.cy + BUS_FONT / 2 - 1), 'text-anchor': 'middle', 'font-size': BUS_FONT }, forkLabel(split)),
    ]),
  );
  let trunk: Pt[] | null = null;
  ic.endpoints.forEach((e, j) => {
    const key = endKey(e);
    const id = `${ic.id}~${key}`;
    const pa = port(id + ':a');
    const pts = route(id);
    if (!pa || !pts || pts.length < 2) return;
    const leg = j === 0 ? -1 : split.legs.findIndex((l) => l.end === key);
    const d = pathD(pts);
    const list = leg < 0 ? ic.parts || [] : split.legs[leg].parts || [];
    // (a leg's parts run from the fork to its end: the tap's route runs the other way)
    const along = leg < 0 ? pts : pts.slice().reverse();
    const pd = list.length ? drawParts(ref, list, along, 'unspecified', 2, extra, leg < 0 ? TRUNK : legScope(s, leg)) : null;
    if (pd) for (const r of pd.rects) { placer.block(r); extra.push(r); }
    if (leg < 0) trunk = pts;
    const legText = leg < 0 ? '' : [`leg to ${key}`, split.legs[leg].label].filter((x) => x).join(' · ');
    const attrs: { [k: string]: string } = { class: 'ic interconnect tap split-' + (leg < 0 ? 'trunk' : 'leg') + classCss(ic), 'data-ref': ref, 'data-port': key };
    if (leg >= 0) {
      attrs['data-part'] = `${s}.legs.${leg}`;
      attrs['data-field'] = `parts.${s}.legs.${leg}`;
    }
    out.lines.push(h('g', attrs, [h('title', {}, leg < 0 ? `${key}: trunk of ${ic.id}` : legText), h('path', { class: 'hit', d }), h('path', { class: 'ic-line ic-tap', d }), ...(pd ? pd.lines : []), ...(pd ? pd.marks : [])]));
    out.ports.push(diamond(pa, ic.id));
  });
  if (showLabels && trunk) {
    const pts = trunk as Pt[];
    const seg = longest(pts);
    const text = interconnectLabel(ic);
    const tw = text.length * 6.4 + 8;
    const doc = docsOf(model, ref);
    const mark = ic.class === 'data' ? 0 : MARK_W;
    const w = tw + mark + (doc.length ? 2 * (DOC_BADGE + 4) : 0);
    const c = placer.place(alongSegment(pts[seg], pts[seg + 1], 0.5, [0, -26, 26, -52, 52, -80, 80], [0, -14, 14, -28, 28, -42, 42]), w, 14);
    extra.push(centerRect(c, w, 14));
    if (placer.leaderFrom) out.labels.push(leaderLine(placer.leaderFrom, centerRect(c, w, 14), ref));
    const tx = c.x + mark / 2;
    out.labels.push(h('text', { class: 'halo ic-label', 'data-ref': ref, x: n(tx), y: n(c.y + 4), 'text-anchor': 'middle' }, text));
    const mk = classMark(ic, tx - tw / 2 - 8, c.y);
    if (mk) out.labels.push(mk);
    if (doc.length) out.labels.push(docBadge(ref, doc, tx + tw / 2 + 2 + DOC_BADGE / 2, c.y));
  }
}

/**
 * Draw the interconnects of a model: `route(id)` gives each connection's
 * route (from its port at end a to end b: a p2p line's first end, a tap's
 * port), `port(key)` the placed ports ("<connection id>:a" / ":b").
 */
export function interconnectNodes(model: Model, boxes: Map<string, CBox>, port: (key: string) => PortPos | undefined, route: (id: string) => Pt[] | undefined, placer: LabelPlacer, showLabels: boolean, extra: Rect[]): InterconnectDraw {
  const out: InterconnectDraw = { lines: [], bars: [], ports: [], labels: [] };
  const sorted = model.interconnects.slice().sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  const attachment = (ic: Interconnect, p: PortPos): IcAttachment | undefined => ic.endpoints.find((e) => e.device === p.device && e.port === p.iface);
  for (const ic of sorted) {
    const ref = 'interconnect:' + ic.id;
    const title = h('title', {}, interconnectTitle(ic));
    if (ic.topology === 'point_to_point' && ic.split) {
      drawSplit(model, ic, boxes, port, route, placer, showLabels, extra, out);
      continue;
    }
    if (ic.topology === 'point_to_point') {
      const pa = port(ic.id + ':a');
      const pb = port(ic.id + ':b');
      const pts = route(ic.id);
      if (!pa || !pb || !pts || pts.length < 2) continue;
      const ea = attachment(ic, pa);
      const eb = attachment(ic, pb);
      const ab = !!ea && !!eb && sends(ea) && receives(eb);
      const ba = !!ea && !!eb && sends(eb) && receives(ea);
      const d = pathD(pts);
      // its parts (connectors, adapters …): the marks are in the way of labels
      const pd = ic.parts && ic.parts.length ? drawParts(ref, ic.parts, pts, 'unspecified', 2, extra) : null;
      if (pd) for (const r of pd.rects) { placer.block(r); extra.push(r); }
      out.lines.push(
        h('g', { class: 'ic interconnect p2p' + classCss(ic), 'data-ref': ref, 'data-from': `${pa.device}:${pa.iface}` }, [
          title,
          h('path', { class: 'hit', d }),
          h('path', { class: 'ic-line', d }),
          // (one way: an arrowhead where the data arrives)
          ab && !ba ? arrow(pts[pts.length - 1], pts[pts.length - 2]) : null,
          ba && !ab ? arrow(pts[0], pts[1]) : null,
          ...(pd ? pd.lines : []),
          ...(pd ? pd.marks : []),
        ]),
      );
      for (const p of [pa, pb]) out.ports.push(diamond(p, ic.id));
      if (showLabels) {
        const seg = longest(pts);
        const text = interconnectLabel(ic);
        const tw = text.length * 6.4 + 8;
        // a documentation link: its icon beside the label (room on both sides, so the text stays centred)
        const doc = docsOf(model, ref);
        const mark = ic.class === 'data' ? 0 : MARK_W;
        const w = tw + mark + (doc.length ? 2 * (DOC_BADGE + 4) : 0);
        const c = placer.place(alongSegment(pts[seg], pts[seg + 1], 0.5, [0, -26, 26, -52, 52, -80, 80], [0, -14, 14, -28, 28, -42, 42]), w, 14);
        extra.push(centerRect(c, w, 14));
        if (placer.leaderFrom) out.labels.push(leaderLine(placer.leaderFrom, centerRect(c, w, 14), ref));
        // (the text stays centred in the room the mark and the link icon leave, the mark on its left)
        const tx = c.x + mark / 2;
        out.labels.push(h('text', { class: 'halo ic-label', 'data-ref': ref, x: n(tx), y: n(c.y + 4), 'text-anchor': 'middle' }, text));
        const mk = classMark(ic, tx - tw / 2 - 8, c.y);
        if (mk) out.labels.push(mk);
        if (doc.length) out.labels.push(docBadge(ref, doc, tx + tw / 2 + 2 + DOC_BADGE / 2, c.y));
      }
      continue;
    }
    // a bus: its bar, then a tap from every attachment's port
    const b = boxes.get(ic.id);
    if (!b) continue;
    out.bars.push(
      // (a node: it is dragged like a device, its place kept in the layout)
      h('g', { class: 'node ic interconnect bus' + classCss(ic), 'data-ref': ref }, [
        title,
        h('rect', { class: 'ic-bar', x: n(b.cx - b.w / 2), y: n(b.cy - b.h / 2), width: n(b.w), height: n(b.h), rx: 4 }),
        h('text', { class: 'ic-bar-label', x: n(b.cx), y: n(b.cy + BUS_FONT / 2 - 1), 'text-anchor': 'middle', 'font-size': BUS_FONT }, interconnectLabel(ic)),
      ]),
    );
    for (const e of ic.endpoints.slice().sort((x, y) => (x.device + ':' + x.port < y.device + ':' + y.port ? -1 : 1))) {
      const id = `${ic.id}~${e.device}:${e.port}`;
      const pa = port(id + ':a');
      const pb = port(id + ':b');
      const pts = route(id);
      if (!pa || !pb || !pts || pts.length < 2) continue;
      const d = pathD(pts);
      // (the track a transfer moves along: from the port to the tap, then along the bar to its middle)
      const end = pts[pts.length - 1];
      const track = pts.concat([{ x: b.cx, y: end.y }]);
      const sendOnly = sends(e) && !receives(e);
      const receiveOnly = receives(e) && !sends(e);
      out.lines.push(
        h('g', { class: 'ic interconnect tap' + classCss(ic), 'data-ref': ref, 'data-port': `${e.device}:${e.port}` }, [
          h('title', {}, `${e.device}:${e.port} on ${ic.id}: ${ROLE_TEXT[e.role].toLowerCase()}${e.systemController ? ', system controller' : ''}${sendOnly ? ', sends only' : receiveOnly ? ', receives only' : ''}`),
          h('path', { class: 'hit', d }),
          h('path', { class: 'ic-line ic-tap', d }),
          h('path', { class: 'ic-track', d: pathD(track) }),
          sendOnly ? arrow(end, pts[pts.length - 2]) : receiveOnly ? arrow(pts[0], pts[1]) : null,
        ]),
      );
      out.ports.push(diamond(pa, ic.id));
      // the role where the tap meets the bar
      const badge = ROLE_BADGE[e.role] + (e.systemController ? '*' : '');
      const bw = badge.length * 6 + 8;
      // (beside the tap where it meets the bar, clear of the other badges and labels: the placer's first free place)
      const cands: Pt[] = [];
      for (const d of [10, 24, 38]) for (const side of [0, 1, -1, 2, -2]) cands.push({ x: pb.x + pb.nx * d - pb.ny * side * (bw / 2 + 3), y: pb.y + pb.ny * d + pb.nx * side * 9 });
      const at = placer.place(cands, bw, 14);
      const bx = at.x;
      const by = at.y;
      if (placer.leaderFrom) out.labels.push(leaderLine(placer.leaderFrom, centerRect(at, bw, 14), ref));
      out.labels.push(
        h('g', { class: 'ic-role', 'data-ref': ref, 'data-role': e.role, 'aria-label': `${e.device}:${e.port}: ${ROLE_TEXT[e.role]}` }, [
          h('rect', { x: n(bx - bw / 2), y: n(by - 7), width: n(bw), height: 14, rx: 3 }),
          h('text', { x: n(bx), y: n(by + 3.5), 'text-anchor': 'middle' }, badge),
        ]),
      );
      extra.push({ x: bx - bw / 2, y: by - 7, w: bw, h: 14 });
    }
  }
  return out;
}
