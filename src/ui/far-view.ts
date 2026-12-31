/**
 * The diagram seen from far away (a whole model fitted into a window): the
 * names, addresses and port labels would be a few pixels high. Below a zoom
 * limit each box shows only its name and its icon; every other text is hidden
 * (styles.css, `svg.far`). The names of one picture have one size, the largest
 * that nearly every box can hold (`farSize`): a size per box made equal
 * devices look unequal. The titles of the groups' frames are enlarged the same
 * way, in the room around the frame's top edge (`farTitles`). Screen only:
 * App.buildExport removes it, and nothing of the layout changes.
 */
import { textWidth, wrapText } from '../layout/text';
import { deviceIcon, typeGlyph } from '../diagram/icons';
import { Device, Model } from '../model/types';
import { materialize } from './dom';
import { VNode, h } from '../diagram/scene';

/** Below this zoom a name of 13 px is under 8 px on screen. */
export const FAR_BELOW = 0.6;
/** The largest name, on screen (px). */
const NAME_PX = 13;
/** A bold line against the estimate of its width. */
const BOLD = 1.06;
/** A line's height, of the font's size (ascent and descent of the common sans-serif fonts are 1.15 to 1.17). */
const LINE = 1.2;
/** From one line's baseline to the next, of the font's size: closer than the font's own, so that two lines fit a low box. */
const PITCH = 1.1;
/** A name smaller than this on screen (px) is hard to read: a few boxes that can't hold it don't make all names smaller. */
const READABLE_PX = 9;
/** Names above this on screen (px) give way until the icons fit beside them too. */
const COMFORT_PX = 10.5;
/** The names of one picture differ by no more than this factor, as far as READABLE_PX allows. */
const APART = 1.2;
/** The smallest one tried, in the diagram's units (its ordinary size is 13). */
const LEAST = 7;

/** How far out a zoom is: 0 near; else a step (the names are sized again only when it changes). */
export function farStep(k: number): number {
  return k >= FAR_BELOW ? 0 : Math.max(1, Math.ceil(Math.log(FAR_BELOW / k) / Math.log(1.25)));
}

export interface FarName {
  lines: string[];
  size: number;
  /** the icon's size and whether it stands over the name (else at its left); 0: no room for one */
  icon: number;
  over: boolean;
}

/** The height of a name's lines, of the font's size. */
const tallOf = (lines: number): number => (lines - 1) * PITCH + LINE;

/** Is every line of a wrapped name broken between two words (at a space, or beside one of - _ / . :), none inside a word? */
function betweenWords(name: string, lines: readonly string[]): boolean {
  const apart = (c: string): boolean => /[\s\-_/.:]/.test(c);
  let at = 0;
  for (const l of lines.slice(0, -1)) {
    // (the wrapping drops and joins spaces: they are passed over on both sides)
    // (by UTF-16 units on both sides: an emoji is two)
    const s = l.replace(/\s/g, '');
    for (let i = 0; i < s.length; i++) {
      while (at < name.length && name[at] !== s[i]) at++;
      at++;
    }
    if (at < name.length && !apart(name[at - 1]) && !apart(name[at])) return false;
  }
  return true;
}

/** The name's lines at a size when they fit, broken only between its words; else null. */
function linesAt(name: string, size: number, room: number, tall: number): string[] | null {
  const words = name.split(/[\s\-_/.:]+/).filter((x) => x).length;
  const lines = wrapText(name, size, room);
  // (between its words: no line that starts with the hyphen, none that holds a bracket alone; bold text is a little wider than estimated)
  return lines.length <= Math.min(3, words) && betweenWords(name, lines) && tallOf(lines.length) * size <= tall && lines.every((l) => textWidth(l, size) * BOLD <= room && (lines.length === 1 || (l.length > 1 && /^[^\-_/.:)]/.test(l)))) ? lines : null;
}

/** The name's lines and its icon at a size when they fit: the icon over the name or at its left, a smaller one before none. */
function withIconAt(name: string, size: number, w: number, height: number): FarName | null {
  for (const part of [1.7, 1.2]) {
    const icon = Math.min(size * part, 40);
    const over = linesAt(name, size, w - 6, height - 6 - icon);
    if (over) return { lines: over, size, icon, over: true };
    const beside = icon <= height - 4 ? linesAt(name, size, w - 10 - icon, height - 4) : null;
    if (beside) return { lines: beside, size, icon, over: false };
  }
  return null;
}

/** The largest size (at most `most`) at which a box holds the name, alone or with its icon; LEAST when none does. */
export function nameRoom(name: string, w: number, height: number, most: number, withIcon = false): number {
  for (let size = Math.floor(most); size > LEAST; size--) if (withIcon ? withIconAt(name, size, w, height) : linesAt(name, size, w - 6, height - 4)) return size;
  return LEAST;
}

/** The size that all but one box in ten can hold. */
const nearlyAll = (rooms: readonly number[]): number => rooms.slice().sort((a, b) => a - b)[Math.floor((rooms.length - 1) / 10)];

/**
 * The one size of a picture's names, from what each box could hold: the name alone (`rooms`) and with its icon
 * (`iconRooms`). Nearly every box holds it. Where that is hard to read at the zoom `k` it is a little more, and the boxes
 * without the room keep a slightly smaller name; where it is large, it is less, so that more boxes keep their icon.
 */
export function farSize(rooms: readonly number[], iconRooms: readonly number[], k: number): number {
  if (!rooms.length) return Math.floor(NAME_PX / k);
  const low = nearlyAll(rooms);
  const easy = Math.max(low, Math.min(READABLE_PX / k, low * APART));
  // (the one in ten is not left far behind either, unless the others would become hard to read for it)
  const near = Math.max(Math.min(...rooms) * APART, READABLE_PX / k);
  const iconed = Math.max(nearlyAll(iconRooms), COMFORT_PX / k);
  return Math.floor(Math.min(NAME_PX / k, easy, near, iconed));
}

/** The name at `most`, or the largest below it that fits the box, with an icon where there is room for one; a long name is cut with "…". */
export function farName(name: string, w: number, height: number, most: number, withIcon = true): FarName {
  for (let size = Math.floor(most); size >= LEAST; size--) {
    const both = withIcon ? withIconAt(name, size, w, height) : null;
    if (both) return both;
    // (no room for the icon: rather the name alone than a name smaller than the others)
    const alone = linesAt(name, size, w - 6, height - 4);
    if (alone) return { lines: alone, size, icon: 0, over: true };
  }
  let cut = name;
  const size = Math.max(LEAST, Math.min(10, height - 4));
  while (cut.length > 1 && textWidth(cut + '…', size) > w - 6) cut = cut.slice(0, -1);
  return { lines: [cut === name ? name : cut.trim() + '…'], size, icon: 0, over: true };
}

interface Box {
  x: number;
  y: number;
  w: number;
  h: number;
}

function boxOf(e: Element | null): Box | null {
  if (!e) return null;
  const n = (a: string): number => Number(e.getAttribute(a));
  const b = { x: n('x'), y: n('y'), w: n('width'), h: n('height') };
  return b.w > 0 && b.h > 0 ? b : null;
}

/** A frame's title at the size it is drawn at from near (layout/sizes.ts, GROUP_TITLE_SIZE): never smaller from far away. */
const TITLE_LEAST = 13;
/** The room kept free between a title and what is drawn beside it (a port stands out of its box by less). */
const TITLE_CLEAR = 5;
/** The part of a title's height that may stand above its frame's top edge: the larger part shows whose title it is. */
const TITLE_ABOVE = 0.45;

export interface FarFrame {
  name: string;
  box: Box;
}

export interface FarTitle extends Box {
  lines: string[];
  size: number;
}

const hits = (a: Box, b: Box): boolean => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
const holds = (a: Box, b: Box): boolean => a.x <= b.x && a.y <= b.y && a.x + a.w >= b.x + b.w && a.y + a.h >= b.y + b.h;

/** A title in one, two or three lines, and the width of the widest for a font of size 1. */
interface Wrapped {
  lines: string[];
  wide: number;
}

/** The ways to write a title, broken only between its words: for each number of lines the narrowest. The size plays no part, so this is done once. */
function wrappings(name: string): Wrapped[] {
  const flat = name.replace(/\s+/g, ' ').trim();
  const at = 10;
  const wideOf = (lines: readonly string[]): number => (lines.reduce((m, l) => Math.max(m, textWidth(l, at)), 0) / at) * BOLD;
  const best: Wrapped[] = [{ lines: [flat], wide: wideOf([flat]) }];
  const full = best[0].wide * at;
  for (let i = 0; i < 14; i++) {
    const lines = linesAt(flat, at, full * (0.95 - i * 0.045), Infinity);
    if (!lines || lines.length < 2) continue;
    const wide = wideOf(lines);
    const old = best[lines.length - 1];
    if (!old || wide < old.wide) best[lines.length - 1] = { lines, wide };
  }
  return best.filter((x) => x);
}

/** Where a title of a size has room at its frame's top edge: inside first, then partly above it; at the left, the right, the middle. */
function titleAt(b: Box, ways: readonly Wrapped[], size: number, taken: readonly Box[]): FarTitle | null {
  // (in as few lines as the frame's width allows)
  const way = ways.find((x) => x.wide * size <= b.w - 2 * TITLE_CLEAR);
  if (!way) return null;
  const w = way.wide * size;
  const h = tallOf(way.lines.length) * size;
  const left = b.x + Math.min(14, (b.w - w) / 2);
  for (let i = 0; i <= 8; i++) {
    const y = b.y + 5 - (i / 8) * (5 + TITLE_ABOVE * h);
    for (const x of [left, b.x + b.w - (left - b.x) - w, b.x + (b.w - w) / 2]) {
      const t = { x, y, w, h };
      if (!taken.some((o) => hits(t, o))) return { ...t, lines: way.lines, size };
    }
  }
  return null;
}

/**
 * The titles of the frames (outermost first) at the zoom `k`: one size for all of them where they have the room, like the
 * boxes' names, and none smaller than from near. They keep clear of the boxes, of frames beside or inside their own and of
 * each other. Null: no free place, the title stays as it is drawn from near.
 */
export function farTitles(frames: readonly FarFrame[], boxes: readonly Box[], k: number): Array<FarTitle | null> {
  const most = Math.floor(NAME_PX / k);
  const wide = (o: Box): Box => ({ x: o.x - TITLE_CLEAR, y: o.y - TITLE_CLEAR, w: o.w + 2 * TITLE_CLEAR, h: o.h + 2 * TITLE_CLEAR });
  // (what a title can meet at all: near the frame's top edge)
  const around = frames.map((f) => ({ x: f.box.x, y: f.box.y - 4 * most, w: f.box.w, h: 8 * most }));
  const wideBoxes = boxes.map(wide);
  const wideFrames = frames.map((f) => wide(f.box));
  const near = frames.map((f, i) => {
    const band = around[i];
    return wideBoxes.filter((o) => hits(o, band)).concat(wideFrames.filter((o, j) => j !== i && hits(o, band) && !holds(frames[j].box, f.box)));
  });
  const ways = frames.map((f) => wrappings(f.name));
  const largest = (i: number, from: number, taken: readonly Box[]): FarTitle | null => {
    for (let size = from; size >= TITLE_LEAST; size--) {
      const t = titleAt(frames[i].box, ways[i], size, taken);
      if (t) return t;
    }
    return null;
  };
  const rooms = frames.map((_, i) => (largest(i, most, near[i]) || { size: TITLE_LEAST }).size);
  const size = Math.max(TITLE_LEAST, farSize(rooms, rooms, k));
  const placed: Box[] = [];
  return frames.map((_, i) => {
    const t = largest(i, size, near[i].concat(placed.filter((o) => hits(o, around[i]))));
    if (t) placed.push(t);
    return t;
  });
}

/** The boxes of the devices, networks and buses of the drawn scene. */
export function drawnBoxes(svg: Element): Box[] {
  return Array.from(svg.querySelectorAll('.layer-nodes .node[data-ref] > :is(.dev-box, .net-box, .ic-bar)'))
    .map(boxOf)
    .filter((b): b is Box => !!b);
}

/** A drawn text, the lines it was wrapped into joined by spaces. */
function textOf(e: Element): string {
  const lines = Array.from(e.querySelectorAll('tspan')).map((t) => t.textContent || '');
  return lines.length ? lines.join(' ') : e.textContent || '';
}

/**
 * The wires drawn inside a device (a host's uplink to its virtual switch) are interrupted where a far name stands on
 * them, as `rooms` says: the names of a picture are centred in their boxes. The result is a dash pattern for the line `pts`.
 */
export function wireGaps(pts: ReadonlyArray<readonly [number, number]>, rooms: readonly Box[]): string | null {
  const gaps: Array<[number, number]> = [];
  let at = 0;
  for (let i = 1; i < pts.length; i++) {
    const [ax, ay] = pts[i - 1];
    const [bx, by] = pts[i];
    const len = Math.hypot(bx - ax, by - ay);
    for (const r of rooms) {
      // (the part of the line inside the rectangle, 0 to 1)
      let from = 0;
      let to = 1;
      for (const [p, d, lo, hi] of [[ax, bx - ax, r.x, r.x + r.w], [ay, by - ay, r.y, r.y + r.h]]) {
        if (!d) {
          if (p <= lo || p >= hi) to = -1;
          continue;
        }
        const [t, u] = [(lo - p) / d, (hi - p) / d];
        from = Math.max(from, Math.min(t, u));
        to = Math.min(to, Math.max(t, u));
      }
      if (to > from) gaps.push([at + from * len, at + to * len]);
    }
    at += len;
  }
  if (!gaps.length) return null;
  gaps.sort((a, b) => a[0] - b[0]);
  const dashes: number[] = [];
  let done = 0;
  for (const [a, b] of gaps) {
    if (b <= done) continue;
    if (a > done || !dashes.length) dashes.push(a - done, b - a);
    else dashes[dashes.length - 1] += b - done;
    done = b;
  }
  return dashes.concat(at - done + 1, 0).map((x) => Math.round(x * 10) / 10).join(' ');
}

/** The room the lines of a far name take (no more to the sides: a wire can end right beside a name). */
function nameRooms(far: Element): Box[] {
  return Array.from(far.querySelectorAll('.far-text')).map((t) => {
    const size = Number(t.getAttribute('font-size'));
    const w = textWidth(t.textContent || '', size);
    return { x: Number(t.getAttribute('x')) - w / 2, y: Number(t.getAttribute('y')) - size, w, h: size * 1.3 };
  });
}

/** The name and icon of a box, centred in it. */
function farNode(name: string, b: Box, most: number, glyph: string | null, layer3?: boolean): VNode {
  const f = farName(name, b.w, b.h, most, glyph !== null);
  const icon = f.icon;
  const line = f.size * PITCH;
  const textH = f.size * tallOf(f.lines.length);
  const wide = f.lines.reduce((m, l) => Math.max(m, textWidth(l, f.size)), 0);
  const top = b.y + (b.h - textH - (f.over ? icon : 0)) / 2;
  const left = b.x + (b.w - (f.over ? 0 : icon + 4 + wide)) / 2;
  const cx = f.over || !icon ? b.x + b.w / 2 : left + icon + 4 + wide / 2;
  return h('g', { class: 'far-name', 'aria-hidden': 'true' }, [
    icon ? deviceIcon(glyph as string, f.over ? b.x + b.w / 2 - icon / 2 : left, f.over ? top : b.y + b.h / 2 - icon / 2, icon, layer3) : null,
    ...f.lines.map((l, i) => h('text', { class: 'far-text', 'text-anchor': 'middle', 'font-size': f.size, x: cx, y: Math.round((top + (f.over ? icon : 0) + i * line + f.size * 0.93) * 10) / 10 }, l)),
  ]);
}

/** Take the far names out of a picture (a render from near; an export). */
export function clearFar(root: Element): void {
  root.classList.remove('far');
  const old = root.querySelectorAll('.far-name, .far-title');
  for (let i = 0; i < old.length; i++) old[i].remove();
  const wires = root.querySelectorAll('.vwire[stroke-dasharray]');
  for (let i = 0; i < wires.length; i++) wires[i].removeAttribute('stroke-dasharray');
}

/** The titles of the frames, enlarged: each in its label's own group, so that a press on it is one on the frame's title. */
function enlargeTitles(svg: Element, model: Model, boxes: readonly Box[], k: number): void {
  const drawn = new Map(Array.from(svg.querySelectorAll('.group[data-ref]')).map((g) => [g.getAttribute('data-ref'), boxOf(g.querySelector(':scope > .group-box'))]));
  const frames: Array<FarFrame & { label: Element }> = [];
  for (const label of Array.from(svg.querySelectorAll('.layer-labels > .group-label[data-ref]'))) {
    const ref = label.getAttribute('data-ref') as string;
    const g = model.index.groups.get(ref.slice(ref.indexOf(':') + 1));
    const box = drawn.get(ref);
    if (g && box) frames.push({ name: g.label, box, label });
  }
  farTitles(frames, boxes, k).forEach((t, i) => {
    if (!t) return;
    const text = (l: string, n: number): VNode => h('text', { class: 'halo far-text', 'font-size': t.size, x: Math.round(t.x * 10) / 10, y: Math.round((t.y + (n * PITCH + 0.93) * t.size) * 10) / 10 }, l);
    frames[i].label.appendChild(materialize(h('g', { class: 'far-title', 'aria-hidden': 'true' }, t.lines.map(text)), svg.ownerDocument as Document, true));
  });
}

/** Show the diagram in `svg` as seen from far away (step 0: from near). */
export function applyFar(svg: Element, model: Model, k: number): void {
  clearFar(svg);
  if (!farStep(k)) return;
  svg.classList.add('far');
  const nodes = Array.from(svg.querySelectorAll('.layer-nodes .node[data-ref]'));
  const boxes = nodes.map((n) => boxOf(n.querySelector(':scope > .dev-box, :scope > .net-box, :scope > .ic-bar')));
  // (what is drawn inside a device, such as a host's virtual machines and switches, keeps its place: the name goes above it)
  const inner = boxes.concat(Array.from(svg.querySelectorAll('.layer-nodes .vbar > rect:first-of-type')).map(boxOf)).filter((b): b is Box => !!b);
  const named: Array<{ n: Element; name: string; b: Box; d?: Device }> = [];
  nodes.forEach((n, i) => {
    const b = boxes[i];
    if (!b) return;
    const ref = n.getAttribute('data-ref') as string;
    const id = ref.slice(ref.indexOf(':') + 1);
    const d = ref.indexOf('device:') === 0 ? model.index.devices.get(id) : undefined;
    const net = ref.indexOf('network:') === 0 ? model.index.networks.get(id) : undefined;
    // (a bus or a cable's split: the text of its bar; a network that is only drawn, such as a container network: its label)
    const drawn = n.querySelector(':scope > .ic-bar-label, :scope > .net-label');
    const name = d ? d.label : net ? net.label : drawn ? textOf(drawn) : '';
    if (!name) return;
    let bottom = b.y + b.h;
    if (d && b.h > 90) for (const o of inner) if (o !== b && o.x >= b.x && o.x + o.w <= b.x + b.w && o.y > b.y && o.y + o.h <= b.y + b.h) bottom = Math.min(bottom, o.y);
    named.push({ n, name, b: { x: b.x, y: b.y, w: b.w, h: bottom - b.y }, d });
  });
  // (the devices decide the size: a bus's thin bar would make every name small)
  const most = NAME_PX / k;
  const deciding = named.some((x) => x.d) ? named.filter((x) => x.d) : named;
  const roomsOf = (icon: boolean): number[] => deciding.map((x) => nameRoom(x.name, x.b.w, x.b.h, most, icon));
  const size = farSize(roomsOf(false), roomsOf(true), k);
  for (const { n, name, b, d } of named) n.appendChild(materialize(farNode(name, b, size, d ? typeGlyph(d.type, d.layer3) : null, d && d.layer3), svg.ownerDocument as Document, true));
  enlargeTitles(svg, model, inner, k);
  const wires = Array.from(svg.querySelectorAll('.layer-vwires path.vwire'));
  if (!wires.length) return;
  const rooms = Array.from(svg.querySelectorAll('.layer-nodes .far-name')).flatMap(nameRooms);
  for (const w of wires) {
    const pts = (w.getAttribute('d') || '').slice(1).split('L').map((p) => p.trim().split(' ').map(Number) as [number, number]);
    const gaps = wireGaps(pts, rooms);
    if (gaps) w.setAttribute('stroke-dasharray', gaps);
  }
}
