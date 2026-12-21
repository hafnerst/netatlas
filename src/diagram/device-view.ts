/**
 * The Device view's drawing (the pop-up of ui/device-view-dialog.ts): one device in the middle, large, with
 * every fact the model has of it, and its neighbours as compact cards around it (analysis/device-neighbours.ts).
 *
 * Wide (`width` ≥ NARROW, about 950 px): the cards stand in a left and a right column. A neighbour whose near port asks for a
 * side (`side:` / `logical_side:` left or right) goes there; the rest fill the shorter column in port order. Each
 * line runs from the device's own edge to its card and ends in a straight run that carries its label (the two
 * ports, ×n, and the protocols or media; then a split leg's label and the cable's parts in short, "via mc-a", their
 * full text in its hover), so the labels never sit on another line. The anchors on the device's
 * edge keep the cards' order, so no two lines of a column cross.
 * Narrow: the device on top, the cards under it in one column, each joined to one spine; the label goes into
 * the card.
 *
 * Built as a scene (VNodes) and drawn through ui/dom.ts, so every text is a text node. Each card is a button
 * (`tabindex`, `role`, `data-device`); the pop-up acts on it. Pure and deterministic: the same facts and width
 * give the same scene.
 */
import { DeviceViewFacts, Neighbour, addressText, portsText } from '../analysis/device-neighbours';
import { deviceTypeLine } from '../model/device-types';
import { lineHeight, wrapText } from '../layout/text';
import { deviceIcon, glyphFor } from './icons';
import { VNode, h } from './scene';

const CENTRE_W = 320;
/** a card's width in the two columns: as wide as the room allows, within these */
const CARD_MAX = 210;
const CARD_MIN = 150;
/** the straight run at a card that carries the line's label */
const RUN = 108;
/** the part of a line between the device's edge and the run */
const SLANT = 40;
const PAD = 12;
const MARGIN = 14;
/** what the two columns' layout needs besides its cards */
const FIXED = 2 * MARGIN + CENTRE_W + 2 * (RUN + SLANT);

/** Below this width (px) the cards stack in one column under the device. */
export const NARROW = FIXED + 2 * CARD_MIN;
const CARD_GAP = 14;
const KEY_W = 104;
/** a fact's value is wrapped to at most this many lines; the whole text is in its hover (<title>) */
const MAX_VALUE_LINES = 6;

const TITLE = 15;
const SUB = 11;
const KEY = 11;
const VALUE = 12;
const NAME = 12.5;
const SMALL = 10.5;

interface Block {
  lines: string[];
  size: number;
  /** the full text when lines were left out */
  full?: string;
}

function block(text: string, size: number, maxW: number, maxLines = Infinity): Block {
  const lines = wrapText(text, size, maxW);
  if (lines.length <= maxLines) return { lines, size };
  const kept = lines.slice(0, maxLines);
  kept[maxLines - 1] = kept[maxLines - 1].replace(/\s*\S?$/, '') + '…';
  return { lines: kept, size, full: text };
}

const blockH = (b: Block): number => b.lines.length * lineHeight(b.size);

/** A text block whose first baseline sits in the first line box from `top`; with its full text as a hover when cut. */
function text(cls: string, b: Block, x: number, top: number, anchor?: 'start' | 'end', hover?: string): VNode {
  const lh = lineHeight(b.size);
  const base = lh / 2 + b.size * 0.35;
  const tip = hover || b.full;
  const title = tip ? h('title', {}, tip) : null;
  const ta = anchor === 'end' ? 'end' : undefined;
  if (b.lines.length === 1) return h('text', { class: cls, x, y: top + base, 'text-anchor': ta }, title ? [title, h('tspan', {}, b.lines[0])] : b.lines[0]);
  return h('text', { class: cls, x, y: top + base, 'text-anchor': ta }, [title].concat(b.lines.map((l, i) => h('tspan', { x, y: top + i * lineHeight(b.size) + base }, l))));
}

interface Card {
  n: Neighbour;
  name: Block;
  sub: Block;
  addr: Block;
  /** the label inside the card (narrow) */
  inner?: Block;
  w: number;
  h: number;
}

function card(n: Neighbour, w: number, inner: boolean): Card {
  const tw = w - PAD - 28 - PAD;
  const name = block(n.name, NAME, tw, 3);
  const sub = block(deviceTypeLine(n), SMALL, tw, 2);
  const addr = block(addressText(n.address), SMALL, tw, 3);
  const lbl = inner ? block(lineLabel(n).join(' · '), SMALL, tw, 4) : undefined;
  const hgt = PAD + blockH(name) + blockH(sub) + 2 + blockH(addr) + (lbl ? 2 + blockH(lbl) : 0) + PAD;
  return { n, name, sub, addr, inner: lbl, w, h: Math.max(hgt, 52) };
}

/** A line's label: its ports (×n), then what it carries, then its split leg and parts in short (each part left out when empty). */
function lineLabel(n: Neighbour): string[] {
  return [portsText(n), n.carries.join(', '), viaText(n)].filter((x) => !!x);
}

/** The leg and the parts of a line in short: "to COM1 · via y1, FTDI" ('' when it has neither). */
function viaText(n: Neighbour): string {
  return [n.leg || '', n.via].filter((x) => !!x).join(' · ');
}

/** The hover of a line's parts: each cable's parts in full, one per line. */
function partsHover(n: Neighbour): string | undefined {
  return n.partsText.length ? n.partsText.join('\n') : undefined;
}

/** The accessible name of a card: what it shows, and what Enter does. */
export function cardName(n: Neighbour): string {
  return `${n.name}, ${deviceTypeLine(n)}, ${addressText(n.address)}, ${lineLabel(n).join(', ')}: show its device view`;
}

function cardNode(c: Card, x: number, y: number): VNode {
  const n = c.n;
  const tx = x + PAD + 28;
  let top = y + PAD;
  const parts: VNode[] = [h('rect', { class: 'dv-card-box', x, y, width: c.w, height: c.h, rx: 6 }), deviceIcon(glyphFor(n), x + PAD, y + PAD, 20, n.layer3)];
  parts.push(text('dv-name', c.name, tx, top));
  top += blockH(c.name);
  parts.push(text('dv-sub', c.sub, tx, top));
  top += blockH(c.sub) + 2;
  parts.push(text('dv-addr' + (n.address.shown.length ? ' addr' : ''), c.addr, tx, top));
  top += blockH(c.addr) + 2;
  if (c.inner) parts.push(text('dv-line-label', c.inner, tx, top, undefined, partsHover(n)));
  return h('g', { class: 'dv-card', tabindex: '0', role: 'button', 'data-device': n.device, 'data-refs': n.refs.join(' '), 'aria-label': cardName(n) }, parts);
}

interface Centre {
  title: Block;
  sub: Block;
  rows: Array<{ key: Block; value: Block; field: string }>;
  h: number;
  w: number;
}

function centre(f: DeviceViewFacts, w: number): Centre {
  const head = PAD + 40 + 10;
  const title = block(f.name, TITLE, w - head - PAD);
  const sub = block(deviceTypeLine(f), SUB, w - head - PAD, 3);
  const keyW = Math.min(KEY_W, Math.round(w * 0.34));
  const valW = w - 2 * PAD - keyW - 8;
  const rows = f.facts.filter((x) => x.field !== 'type').map((x) => ({ key: block(x.label, KEY, keyW, 2), value: block(x.value, VALUE, valW, MAX_VALUE_LINES), field: x.field }));
  let hgt = PAD + Math.max(40, blockH(title) + blockH(sub)) + 10;
  for (const r of rows) hgt += Math.max(blockH(r.key), blockH(r.value)) + 4;
  return { title, sub, rows, h: hgt + PAD, w };
}

function centreNode(f: DeviceViewFacts, c: Centre, x: number, y: number): VNode {
  const head = PAD + 40 + 10;
  const parts: VNode[] = [h('rect', { class: 'dev-box dv-centre-box', x, y, width: c.w, height: c.h, rx: 8 }), deviceIcon(glyphFor(f), x + PAD, y + PAD, 40, f.layer3)];
  parts.push(text('dv-title', c.title, x + head, y + PAD));
  parts.push(text('dv-sub', c.sub, x + head, y + PAD + blockH(c.title)));
  let top = y + PAD + Math.max(40, blockH(c.title) + blockH(c.sub)) + 10;
  const keyW = Math.min(KEY_W, Math.round(c.w * 0.34));
  const rows: VNode[] = [];
  for (const r of c.rows) {
    rows.push(h('g', { class: 'dv-fact', 'data-field': r.field }, [text('dv-key', r.key, x + PAD, top), text('dv-value', r.value, x + PAD + keyW + 8, top)]));
    top += Math.max(blockH(r.key), blockH(r.value)) + 4;
  }
  return h('g', { class: 'dv-centre', 'data-device': f.device }, parts.concat(rows));
}

/** The blocks under a line's run: what it carries, then its leg and parts in short. */
function underRun(n: Neighbour): { carries?: Block; via?: Block } {
  const via = viaText(n);
  return {
    carries: n.carries.length ? block(n.carries.join(', '), SMALL, RUN - 10, 2) : undefined,
    via: via ? block(via, SMALL, RUN - 10, 3) : undefined,
  };
}

/** The label of a line on its straight run: ports above the line; what it carries, its leg and its parts under it. */
function runLabel(n: Neighbour, x: number, y: number, anchor: 'start' | 'end'): VNode {
  const ports = block(portsText(n), SMALL, RUN - 10);
  const parts = [text('dv-line-label', ports, x, y - 3 - blockH(ports), anchor)];
  const u = underRun(n);
  let top = y + 3;
  if (u.carries) {
    parts.push(text('dv-line-label dv-carries', u.carries, x, top, anchor));
    top += blockH(u.carries);
  }
  if (u.via) parts.push(text('dv-line-label dv-via', u.via, x, top, anchor, partsHover(n)));
  return h('g', {}, parts);
}

/** The vertical room a card needs in its column: the card, or its line's label if that is taller. */
function band(c: Card): number {
  const above = blockH(block(portsText(c.n), SMALL, RUN - 10)) + 3;
  const u = underRun(c.n);
  const below = (u.carries ? blockH(u.carries) : 0) + (u.via ? blockH(u.via) : 0) + (u.carries || u.via ? 3 : 0);
  return Math.max(c.h, 2 * Math.max(above, below) + 6);
}

/** Split the neighbours into the left and the right column: a side the port asks for, else the shorter column. */
export function columns(ns: readonly Neighbour[]): { left: Neighbour[]; right: Neighbour[] } {
  const left: Neighbour[] = [];
  const right: Neighbour[] = [];
  const free: Neighbour[] = [];
  for (const n of ns) (n.side === 'left' ? left : n.side === 'right' ? right : free).push(n);
  for (const n of free) (left.length <= right.length ? left : right).push(n);
  const order = (a: Neighbour, b: Neighbour): number => ns.indexOf(a) - ns.indexOf(b);
  return { left: left.sort(order), right: right.sort(order) };
}

export interface DeviceViewScene {
  root: VNode;
  width: number;
  height: number;
  narrow: boolean;
}

/**
 * The Device view of `f` for a pop-up `width` px wide (the narrow layout below NARROW), in `view` (what an empty
 * neighbour list says).
 */
export function deviceViewScene(f: DeviceViewFacts, view: 'physical' | 'logical', width: number): DeviceViewScene {
  const narrow = width < NARROW;
  const nodes: VNode[] = [];
  const none = view === 'logical' ? 'No relations with other devices' : 'No cables or interconnects to other devices';
  let W: number;
  let H: number;
  if (narrow) {
    const cw = Math.max(220, Math.min(CENTRE_W, width - 2 * MARGIN));
    const c = centre(f, cw);
    nodes.push(centreNode(f, c, MARGIN, MARGIN));
    let y = MARGIN + c.h + CARD_GAP;
    const spine = MARGIN + 14;
    const cx = spine + 20;
    const cardW = Math.max(180, Math.min(280, width - cx - MARGIN));
    const cards = f.neighbours.map((n) => card(n, cardW, true));
    const lines: VNode[] = [];
    let last = 0;
    for (const k of cards) {
      const mid = y + k.h / 2;
      lines.push(h('path', { class: 'dv-line', d: `M${spine} ${mid}H${cx}` }));
      nodes.push(cardNode(k, cx, y));
      last = mid;
      y += k.h + CARD_GAP;
    }
    if (cards.length) lines.unshift(h('path', { class: 'dv-line', d: `M${spine} ${MARGIN + c.h}V${last}` }));
    else {
      nodes.push(h('text', { class: 'dv-none', x: MARGIN, y: y + 12 }, none));
      y += 24;
    }
    W = Math.max(MARGIN + cw + MARGIN, cx + cardW + MARGIN);
    H = y - CARD_GAP + MARGIN;
    nodes.unshift(h('g', { class: 'dv-lines' }, lines));
  } else {
    const c = centre(f, CENTRE_W);
    const { left, right } = columns(f.neighbours);
    const CARD_W = Math.max(CARD_MIN, Math.min(CARD_MAX, Math.floor((width - FIXED) / 2)));
    const L = left.map((n) => card(n, CARD_W, false));
    const R = right.map((n) => card(n, CARD_W, false));
    const colH = (cs: Card[]): number => cs.reduce((s, k) => s + band(k), 0) + Math.max(0, cs.length - 1) * CARD_GAP;
    const inner = Math.max(c.h, colH(L), colH(R), f.neighbours.length ? 0 : c.h + 40);
    const leftX = MARGIN;
    const cxX = leftX + CARD_W + RUN + SLANT;
    const rightX = cxX + CENTRE_W + SLANT + RUN;
    const cy = MARGIN + (inner - c.h) / 2;
    nodes.push(centreNode(f, c, cxX, cy));
    const lines: VNode[] = [];
    const place = (cs: Card[], side: 'left' | 'right'): void => {
      let y = MARGIN + (inner - colH(cs)) / 2;
      const ys: number[] = [];
      for (const k of cs) {
        const b = band(k);
        ys.push(y + b / 2);
        nodes.push(cardNode(k, side === 'left' ? leftX : rightX, y + (b - k.h) / 2));
        y += b + CARD_GAP;
      }
      // anchors on the device's edge, in the cards' order, kept clear of its corners
      const top = cy + 24;
      const span = Math.max(0, c.h - 24 - 16);
      cs.forEach((k, i) => {
        const ay = cs.length === 1 ? cy + Math.min(c.h / 2, 40) : top + (span * i) / (cs.length - 1);
        const mid = ys[i];
        const edge = side === 'left' ? cxX : cxX + CENTRE_W;
        const cardEdge = side === 'left' ? leftX + CARD_W : rightX;
        const runEnd = side === 'left' ? cardEdge + RUN : cardEdge - RUN;
        lines.push(h('path', { class: 'dv-line', 'data-device': k.n.device, d: `M${edge} ${ay}L${runEnd} ${mid}H${cardEdge}` }));
        lines.push(h('rect', { class: 'dv-port', x: edge - 3, y: ay - 3, width: 6, height: 6 }));
        lines.push(side === 'left' ? runLabel(k.n, cardEdge + 6, mid, 'start') : runLabel(k.n, cardEdge - 6, mid, 'end'));
      });
    };
    place(L, 'left');
    place(R, 'right');
    if (!f.neighbours.length) nodes.push(h('text', { class: 'dv-none', x: cxX, y: cy + c.h + 24 }, none));
    W = rightX + CARD_W + MARGIN;
    H = MARGIN + inner + MARGIN;
    nodes.unshift(h('g', { class: 'dv-lines' }, lines));
  }
  const root = h('svg', { class: 'dv-svg', xmlns: 'http://www.w3.org/2000/svg', width: W, height: H, viewBox: `0 0 ${W} ${H}`, role: 'group', 'aria-label': `${f.name} and its neighbours` }, nodes);
  return { root, width: W, height: H, narrow };
}
