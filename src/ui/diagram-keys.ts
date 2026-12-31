/**
 * The diagram by keyboard. The diagram is one tab stop; inside it a ring (the cursor) stands on one object and the keys
 * move it, so a model with a thousand boxes costs one press of Tab, not a thousand.
 *
 * Two states, told apart by the ring:
 * - no ring: the arrow keys do what they always did, pan, or move what is selected with the pointer;
 * - ring: an arrow key goes to the nearest object in its direction, Page Down / Page Up to the next / previous one in
 *   reading order (every object is reached this way), Home / End to the first / last; Enter and Space do what a click
 *   does in the workspace; Ctrl + an arrow key moves the object; Esc takes the ring away.
 * The ring comes when the keyboard enters the diagram (Tab, F6) or with Enter, Home or End in it, and goes with a
 * press of the pointer. A ring that no key has used yet costs no Esc of its own. It is drawn into the viewport after the scene, never into the scene: App.buildExport removes it.
 */
import { type Model, relationDevices } from '../model/types';
import { splitRef } from '../model/queries';
import { SVG_NS } from './dom';
import { headOf, tooltipFor } from './panels';

export const CURSOR_ID = 'diagram-cursor';

/** One object of the picture, and where the keys find it. */
export interface Spot {
  ref: string;
  /** the middle of a box or a title, the middle of a line's length */
  x: number;
  y: number;
}

export type Direction = 'left' | 'right' | 'up' | 'down';

const byRef = (a: Spot, b: Spot): number => (a.ref < b.ref ? -1 : a.ref > b.ref ? 1 : 0);

/** The objects as they are read: from the top, a row from the left. */
export function readingOrder(spots: readonly Spot[]): Spot[] {
  return spots.slice().sort((a, b) => a.y - b.y || a.x - b.x || byRef(a, b));
}

/** The nearest object in a direction: what lies off the direction counts double. Null: none there. */
export function nearestIn(spots: readonly Spot[], from: Spot, dir: Direction): Spot | null {
  const level = dir === 'left' || dir === 'right';
  const sign = dir === 'left' || dir === 'up' ? -1 : 1;
  let best: Spot | null = null;
  let least = Infinity;
  for (const s of spots) {
    if (s.ref === from.ref) continue;
    const along = sign * (level ? s.x - from.x : s.y - from.y);
    const aside = Math.abs(level ? s.y - from.y : s.x - from.x);
    if (along <= 0) continue;
    const far = along + 2 * aside;
    if (far < least || (far === least && best && byRef(s, best) < 0)) {
      best = s;
      least = far;
    }
  }
  return best;
}

/** The object nearest to a point. */
export function nearestTo(spots: readonly Spot[], at: { x: number; y: number }): Spot | null {
  let best: Spot | null = null;
  let least = Infinity;
  for (const s of spots) {
    const far = Math.hypot(s.x - at.x, s.y - at.y);
    if (far < least || (far === least && best && byRef(s, best) < 0)) {
      best = s;
      least = far;
    }
  }
  return best;
}

const KIND: { [kind: string]: string } = { link: 'Cable', relation: 'Relation', network: 'Network', group: 'Group', interconnect: 'Interconnect', vswitch: 'Virtual switch', cnet: 'Container network', auto: 'Automatic connection' };

/** What a screen reader says of an object: its name and its type (the state follows: `stateWords`). `lines`: an automatic connection's own. */
export function spokenName(model: Model, ref: string, lines: readonly string[] = tooltipFor(model, ref)): string {
  const kind = splitRef(ref)[0];
  const head = headOf(model, ref);
  const parts = lines.length ? lines.slice(0, 2) : [head ? head.title : splitRef(ref)[1]];
  return (KIND[kind] ? [KIND[kind], ...parts] : parts)
    .filter((s) => s)
    .join(', ')
    .replace(/\s*(⟷|→|↔)\s*/g, ' to ')
    .replace(/\s*·\s*/g, ', ');
}

/** The states the diagram marks, by the class that marks them, in the words of their legends. */
const STATES: Array<[string, string]> = [
  ['selected', 'selected'],
  ['an-off', 'turned off'],
  ['an-lost', 'cut off'],
  ['sim-off', 'powered off'],
  ['sim-booting', 'booting'],
  ['sim-down', 'down'],
  ['sim-degraded', 'degraded'],
  ['has-error', 'has a problem'],
  ['trace-stop', 'the path stops here'],
  ['trace-main', 'on the path'],
];

export function stateWords(classes: { contains(c: string): boolean }): string[] {
  const on = STATES.filter(([c]) => classes.contains(c)).map(([, w]) => w);
  // (a device powered off is also down: once is enough)
  return on.filter((w) => w !== 'down' || on.indexOf('powered off') < 0);
}

/** What the keys can stand on: the boxes, the groups' titles and the lines. Ports and rows inside a box are its form's. */
const REACH = '.node[data-ref], .vbar[data-ref], .group-label[data-ref], .cable[data-ref], .rel[data-ref], .ic[data-ref], .auto-conn[data-ref], .next-hop[data-ref]';
const BOX = ':scope > :is(.dev-box, .net-box, .ic-bar, .vbar-box)';

interface Drawn extends Spot {
  /** the rectangle of a box or a title; null: a line, `d` */
  box: { x: number; y: number; w: number; h: number } | null;
  d: string;
  el: Element;
}

export interface DiagramKeysHost {
  svg: SVGSVGElement;
  viewport: SVGGElement;
  /** what the last key says, outside every pane that is drawn again */
  live: Element;
  model(): Model | null;
  selected(): string | null;
  zoom(): { k: number; tx: number; ty: number };
  pan(dx: number, dy: number): void;
  /** the lines of an automatic connection, null for any other object */
  autoLines(ref: string): string[] | null;
  /** what a click on the object does here, at a point of the window; `add`: a click with Shift */
  click(ref: string, x: number, y: number, add: boolean): void;
  /** move the object (with the selection it is in) by an arrow key; false: it can't be moved here */
  nudge(ref: string, e: KeyboardEvent): boolean;
  /** Delete: the object, asked first */
  remove(ref: string): boolean;
}

const ARROWS: { [key: string]: Direction } = { ArrowLeft: 'left', ArrowRight: 'right', ArrowUp: 'up', ArrowDown: 'down' };

export class DiagramKeys {
  /** the object the ring is on; null: no ring */
  private at: Drawn | null = null;
  private spots: { scene: Element; far: Element | null; list: Drawn[] } | null = null;
  /** a key has used the ring since the keyboard came in: only then does Esc go to the ring first (F6 passes through without one more Esc) */
  private used = false;
  /** the last key pressed was one that walks through the page: a focus that comes now came by keyboard */
  private walking = false;

  constructor(
    private readonly doc: Document,
    private readonly host: DiagramKeysHost,
  ) {
    doc.addEventListener('keydown', (e) => (this.walking = e.key === 'Tab' || e.key === 'F6'), true);
    doc.addEventListener('pointerdown', () => (this.walking = false), true);
    host.svg.addEventListener('focus', () => {
      if (!this.walking) return;
      this.walking = false;
      this.used = false;
      if (this.at) this.say();
      else this.enter();
    });
    host.svg.addEventListener('pointerdown', () => this.leave());
  }

  /** The object the ring is on, null when there is no ring. */
  get ref(): string | null {
    return this.at ? this.at.ref : null;
  }

  /** The ring goes; the arrow keys pan or move the selection again. False: there was none. */
  leave(): boolean {
    if (!this.at) return false;
    this.at = null;
    this.draw();
    return true;
  }

  /** Where the object of the ring is in the window: the menu opens there. */
  point(): { x: number; y: number } {
    const c = this.host.svg.getBoundingClientRect();
    const z = this.host.zoom();
    const a = this.at;
    if (!a) return { x: c.left + c.width / 2, y: c.top + c.height / 2 };
    // (at a box's corner, so that the menu leaves its name in sight)
    const p = a.box ? { x: a.box.x + Math.min(a.box.w, 24), y: a.box.y + Math.min(a.box.h, 24) } : a;
    return { x: c.left + p.x * z.k + z.tx, y: c.top + p.y * z.k + z.ty };
  }

  /** A key pressed in the diagram. True: it was used here. */
  key(e: KeyboardEvent): boolean {
    if (!this.host.model() || e.altKey) return false;
    const dir = ARROWS[e.key];
    const ctrl = e.ctrlKey || e.metaKey;
    if (!this.at) {
      if (ctrl || e.shiftKey || (e.key !== 'Enter' && e.key !== 'Home' && e.key !== 'End')) return false;
      if (e.key === 'Enter') this.enter();
      else this.edge(e.key === 'End');
      this.used = true;
      return !!this.at;
    }
    if (e.key === 'Escape' && !ctrl && !this.used) {
      this.leave();
      return false;
    }
    if (dir || ['Home', 'End', 'PageUp', 'PageDown', 'Enter', ' '].indexOf(e.key) >= 0) this.used = true;
    if (dir && ctrl) {
      if (!this.host.nudge(this.at.ref, e)) this.tell('This can’t be moved here.');
      return true;
    }
    if (ctrl) return false;
    if (dir) {
      // (Shift + an arrow key moves a selection by a larger step: with the ring that is Ctrl+Shift)
      if (!e.shiftKey) this.go(nearestIn(this.drawn(), this.at, dir) as Drawn | null);
      return true;
    }
    if (e.key === 'Home' || e.key === 'End') this.edge(e.key === 'End');
    else if (e.key === 'PageDown' || e.key === 'PageUp') this.step(e.key === 'PageDown' ? 1 : -1);
    else if (e.key === 'Escape') {
      this.leave();
      this.tell('Arrow keys pan the diagram or move the selection again.');
    } else if (e.key === 'Enter' || (e.key === ' ' && !(e.shiftKey && this.doc.body.getAttribute('data-workspace') === 'analyze'))) this.press(e.shiftKey);
    else if (e.key === 'Delete') return this.host.remove(this.at.ref);
    else return false;
    return true;
  }

  /** The scene or the zoom changed: the ring is drawn where its object is now. An object that is gone hands it to its neighbour. */
  sync(): void {
    const open = !!this.host.model();
    this.host.svg.setAttribute('tabindex', open ? '0' : '-1');
    if (!open) this.at = null;
    const was = this.at;
    if (was && !this.fresh()) {
      const list = this.drawn();
      const now = list.find((s) => s.ref === was.ref) || list.find((s) => s.ref === this.host.selected()) || this.endOf(was.ref, list) || (nearestTo(list, was) as Drawn | null);
      this.at = now;
      if (now && now.ref !== was.ref) this.show();
    }
    this.draw();
  }

  private press(add: boolean): void {
    const a = this.at as Drawn;
    const p = this.point();
    this.host.click(a.ref, p.x, p.y, add);
    // (a menu that opened has the keyboard now and speaks for itself)
    if (this.doc.activeElement === this.host.svg) this.say();
  }

  /** The ring comes: to the selected object, else to the one nearest to the middle of the window. */
  private enter(): void {
    const list = this.drawn();
    const c = this.host.svg.getBoundingClientRect();
    const z = this.host.zoom();
    const sel = this.host.selected();
    this.go(list.find((s) => s.ref === sel) || (nearestTo(list, { x: (c.width / 2 - z.tx) / z.k, y: (c.height / 2 - z.ty) / z.k }) as Drawn | null));
  }

  private edge(last: boolean): void {
    const list = readingOrder(this.drawn()) as Drawn[];
    this.go(list[last ? list.length - 1 : 0] || null);
  }

  private step(by: 1 | -1): void {
    const list = readingOrder(this.drawn()) as Drawn[];
    const i = list.findIndex((s) => s.ref === this.ref);
    this.go(list[i + by] || null);
  }

  private go(to: Drawn | null): void {
    if (!to) {
      if (this.at) this.tell('Nothing further in this direction.');
      return;
    }
    this.at = to;
    this.draw();
    this.show();
    this.say();
  }

  /** The other view doesn't draw this cable or relation: one of the devices it ends on. */
  private endOf(ref: string, list: readonly Drawn[]): Drawn | undefined {
    const m = this.host.model();
    const [kind, id] = splitRef(ref);
    const link = m && kind === 'link' ? m.index.links.get(id) : undefined;
    const rel = m && kind === 'relation' ? m.index.relations.get(id) : undefined;
    const ends = link ? [link.a.device, link.b.device] : rel ? relationDevices(rel) : [];
    return ends.map((d) => list.find((s) => s.ref === 'device:' + d)).find((s) => !!s);
  }

  private say(): void {
    const m = this.host.model();
    const a = this.at;
    if (!m || !a) return;
    const own = this.host.autoLines(a.ref);
    this.tell([own ? spokenName(m, a.ref, own) : spokenName(m, a.ref), ...stateWords(a.el.classList)].join(', ') + '.');
  }

  private tell(text: string): void {
    if (this.host.live.textContent !== text) this.host.live.textContent = text;
  }

  // ------------------------------------------------------------ what is drawn, and where

  private fresh(): boolean {
    const s = this.spots;
    return !!s && s.scene === this.host.viewport.firstElementChild && s.far === this.farMark();
  }

  /** The first enlarged title of the far view: another one whenever they are sized again. */
  private farMark(): Element | null {
    return this.host.viewport.querySelector('.far-title');
  }

  /** The objects of the scene on screen, each once (measured once per scene, and again when the far view sizes its titles). */
  private drawn(): Drawn[] {
    const scene = this.host.viewport.firstElementChild;
    if (!scene) return [];
    if (this.spots && this.fresh()) return this.spots.list;
    const by = new Map<string, Element[]>();
    for (const el of Array.from(scene.querySelectorAll(REACH))) {
      const ref = el.getAttribute('data-ref') as string;
      const has = by.get(ref);
      if (has) has.push(el);
      else by.set(ref, [el]);
    }
    const list: Drawn[] = [];
    by.forEach((els, ref) => {
      const s = place(ref, els);
      if (s) list.push(s);
    });
    this.spots = { scene, far: this.farMark(), list };
    return list;
  }

  /** Pan, never zoom, by as little as brings the object into the window. */
  private show(): void {
    const a = this.at;
    if (!a) return;
    const c = this.host.svg.getBoundingClientRect();
    const z = this.host.zoom();
    const along = (from: number, size: number, mid: number, k: number, t: number, wide: number, end: number): number => {
      const room = Math.min(40, wide / 6);
      const last = Math.min(end, wide / 4);
      // (larger than the window: its middle)
      const fits = size * k <= wide - room - last;
      const lo = (fits ? from : mid) * k + t;
      const hi = (fits ? from + size : mid) * k + t;
      return lo < room ? room - lo : hi > wide - last ? wide - last - hi : 0;
    };
    // (at the bottom the zoom buttons lie over the diagram)
    const b = a.box || { x: a.x, y: a.y, w: 0, h: 0 };
    const dx = along(b.x, b.w, a.x, z.k, z.tx, c.width, 40);
    const dy = along(b.y, b.h, a.y, z.k, z.ty, c.height, 80);
    if (dx || dy) this.host.pan(dx, dy);
  }

  /** The ring, as thick at every zoom: around a box or a title; along a line, with a circle at its middle. */
  private draw(): void {
    const old = this.host.viewport.querySelector('#' + CURSOR_ID);
    if (old) old.remove();
    const a = this.at;
    if (!a) return;
    const make = (tag: string, cls: string, attrs: { [k: string]: number | string }): Element => {
      const n = this.doc.createElementNS(SVG_NS, tag);
      n.setAttribute('class', cls);
      for (const k of Object.keys(attrs)) n.setAttribute(k, String(attrs[k]));
      return n;
    };
    const g = make('g', 'cursor-ring', { id: CURSOR_ID, 'aria-hidden': 'true' });
    const k = this.host.zoom().k;
    if (a.box) {
      const pad = 5 / k;
      const r = { x: a.box.x - pad, y: a.box.y - pad, width: a.box.w + 2 * pad, height: a.box.h + 2 * pad, rx: 8 };
      g.append(make('rect', 'ring-back', r), make('rect', 'ring', r));
    } else {
      const c = { cx: a.x, cy: a.y, r: 11 / k };
      g.append(make('path', 'ring-line', { d: a.d }), make('circle', 'ring-back', c), make('circle', 'ring', c));
    }
    this.host.viewport.appendChild(g);
  }
}

/** Where an object is drawn: its box, else its title, else its line (several parts of one bus or hub: all of them). */
function place(ref: string, els: Element[]): Drawn | null {
  for (const el of els) {
    const r = el.querySelector(BOX);
    if (!r) continue;
    const n = (a: string): number => Number(r.getAttribute(a));
    const box = { x: n('x'), y: n('y'), w: n('width'), h: n('height') };
    return { ref, el, box, d: '', x: box.x + box.w / 2, y: box.y + box.h / 2 };
  }
  const title = els.find((el) => el.classList.contains('group-label'));
  if (title) {
    const b = ((title.querySelector('.far-title') || title.querySelector('.group-title') || title) as SVGGraphicsElement).getBBox();
    return { ref, el: title, box: { x: b.x, y: b.y, w: b.width, h: b.height }, d: '', x: b.x + b.width / 2, y: b.y + b.height / 2 };
  }
  const paths = els.flatMap((el) => Array.from(el.querySelectorAll('path.hit'))) as SVGPathElement[];
  if (!paths.length) return null;
  const hub = els[0].querySelector('.hub');
  const mid = hub ? { x: Number(hub.getAttribute('cx')), y: Number(hub.getAttribute('cy')) } : paths[0].getPointAtLength(paths[0].getTotalLength() / 2);
  return { ref, el: els[0], box: null, d: paths.map((p) => p.getAttribute('d') || '').join(''), x: mid.x, y: mid.y };
}
