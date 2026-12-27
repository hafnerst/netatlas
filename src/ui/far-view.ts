/**
 * The diagram seen from far away (a whole model fitted into a window): the
 * names, addresses and port labels would be a few pixels high. Below a zoom
 * limit each box shows only its name and its icon, as large as the box
 * allows; every other text is hidden (styles.css, `svg.far`). Screen only:
 * App.buildExport removes it, and nothing of the layout changes.
 */
import { textWidth, wrapText } from '../layout/text';
import { deviceIcon, typeGlyph } from '../diagram/icons';
import { Model } from '../model/types';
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

/** The largest name (at most `most`) with an icon that fits a box, broken only between its words; a long one is cut with "…". */
export function farName(name: string, w: number, height: number, most: number, withIcon = true): FarName {
  const words = name.split(/[\s\-_/.:]+/).filter((x) => x).length;
  const fit = (size: number, room: number, tall: number): string[] | null => {
    const lines = wrapText(name, size, room);
    // (between its words: no line that starts with the hyphen, none that holds a bracket alone; bold text is a little wider than estimated)
    return lines.length <= Math.min(3, words) && lines.length * size * LINE <= tall && lines.every((l) => textWidth(l, size) * BOLD <= room && (lines.length === 1 || (l.length > 1 && /^[^\-_/.:)]/.test(l)))) ? lines : null;
  };
  for (let size = Math.floor(most); size >= LEAST; size--) {
    const icon = withIcon ? Math.min(size * 1.7, 40) : 0;
    const over = fit(size, w - 6, height - 6 - icon);
    if (over) return { lines: over, size, icon, over: true };
    const beside = fit(size, w - 10 - icon, height - 4);
    if (beside && icon <= height - 4) return { lines: beside, size, icon, over: false };
    // (a name in a narrow box: rather the name alone than both too small to read)
    const alone = size <= most * 0.6 ? fit(size, w - 6, height - 4) : null;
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

/** The name and icon of a box, centred in it. */
function farNode(name: string, b: Box, most: number, glyph: string | null, layer3?: boolean): VNode {
  const f = farName(name, b.w, b.h, most, glyph !== null);
  const icon = f.icon;
  const line = f.size * LINE;
  const textH = f.lines.length * line;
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
  const old = root.querySelectorAll('.far-name');
  for (let i = 0; i < old.length; i++) old[i].remove();
}

/** Show the diagram in `svg` as seen from far away (step 0: from near). */
export function applyFar(svg: Element, model: Model, k: number): void {
  clearFar(svg);
  if (!farStep(k)) return;
  svg.classList.add('far');
  const most = NAME_PX / k;
  const nodes = Array.from(svg.querySelectorAll('.layer-nodes .node[data-ref]'));
  const boxes = nodes.map((n) => boxOf(n.querySelector(':scope > .dev-box, :scope > .net-box, :scope > .ic-bar')));
  // (what is drawn inside a device, such as a host's virtual machines and switches, keeps its place: the name goes above it)
  const inner = boxes.concat(Array.from(svg.querySelectorAll('.layer-nodes .vbar > rect:first-of-type')).map(boxOf)).filter((b): b is Box => !!b);
  nodes.forEach((n, i) => {
    const b = boxes[i];
    if (!b) return;
    const ref = n.getAttribute('data-ref') as string;
    const id = ref.slice(ref.indexOf(':') + 1);
    const d = ref.indexOf('device:') === 0 ? model.index.devices.get(id) : undefined;
    const net = ref.indexOf('network:') === 0 ? model.index.networks.get(id) : undefined;
    // (a bus or a cable's split: the text of its bar)
    const bar = n.querySelector(':scope > .ic-bar-label');
    const name = d ? d.label : net ? net.label : bar ? bar.textContent : '';
    if (!name) return;
    let bottom = b.y + b.h;
    if (d && b.h > 90) for (const o of inner) if (o !== b && o.x >= b.x && o.x + o.w <= b.x + b.w && o.y > b.y && o.y + o.h <= b.y + b.h) bottom = Math.min(bottom, o.y);
    n.appendChild(materialize(farNode(name, { x: b.x, y: b.y, w: b.w, h: bottom - b.y }, most, d ? typeGlyph(d.type, d.layer3) : null, d && d.layer3), svg.ownerDocument as Document, true));
  });
}
