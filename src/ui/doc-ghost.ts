/**
 * The ghost link icon (screen only): on the selected object that has no
 * documentation link, a faint dashed icon where the real one would stand
 * (diagram/doc-badges.ts), so that the way to add a link can be found. It
 * depends on the selection alone (no layout work), is drawn into the live
 * viewport only and is never part of an export (App.buildExport removes it;
 * the document pictures are made from the scene, which never has it).
 */
import { DOC_BADGE, boxCorner, polylineMiddle } from '../diagram/doc-badges';
import { SVG_NS } from './dom';

export const GHOST_ID = 'doc-ghost';

/** The kinds of object that can carry a documentation link (model/doc-link.ts docs). */
const KINDS = ['device', 'link', 'network', 'group', 'relation', 'hub', 'interconnect'];

/** Can `ref` carry a documentation link (and so get a ghost icon)? */
export function canHaveDoc(ref: string | null): boolean {
  if (!ref) return false;
  const i = ref.indexOf(':');
  return i > 0 && KINDS.indexOf(ref.slice(0, i)) >= 0;
}

const num = (e: Element, k: string): number => Number(e.getAttribute(k)) || 0;

/** The centre of the icon for `ref` in the drawn diagram (world coordinates), or null when the object isn't drawn. */
export function ghostAnchor(viewport: Element, ref: string): { x: number; y: number } | null {
  const esc = (v: string): string => v.replace(/["\\]/g, '\\$&');
  const els = Array.prototype.slice.call(viewport.querySelectorAll(`[data-ref="${esc(ref)}"], [data-ref="${esc(ref.indexOf('relation:') === 0 ? 'hub:' + ref.slice(9) : ref)}"]`)) as Element[];
  return anchorOf(els);
}

/** The anchor of an object from the elements that draw it (what ghostAnchor and the note marks share). `box`: the icon stands on a box's corner. */
export function anchorOf(els: Element[]): { x: number; y: number; box: boolean } | null {
  for (const g of els) {
    const box = Array.prototype.find.call(g.children, (c: Element) => c.tagName.toLowerCase() === 'rect' && /\b(dev-box|net-box|group-box|ic-bar|pill-box)\b/.test(c.getAttribute('class') || '')) as Element | undefined;
    if (box && g.tagName.toLowerCase() === 'g') return { ...boxCorner(num(box, 'x'), num(box, 'y'), num(box, 'width'), num(box, 'height'), num(box, 'rx')), box: true };
    const hub = Array.prototype.find.call(g.children, (c: Element) => c.tagName.toLowerCase() === 'circle' && /\bhub\b/.test(c.getAttribute('class') || '')) as Element | undefined;
    if (hub) {
      const r = num(hub, 'r');
      return { x: num(hub, 'cx') + r * 0.71, y: num(hub, 'cy') - r * 0.71, box: true };
    }
  }
  // a cable's or interconnect's label: beside its first line, as the real icon is
  for (const g of els) {
    const cls = g.getAttribute('class') || '';
    if (g.tagName.toLowerCase() === 'text' && /\b(link-label|ic-label)\b/.test(cls)) {
      const b = (g as unknown as SVGGraphicsElement).getBBox();
      return { x: b.x + b.width + 4 + DOC_BADGE / 2, y: b.y + DOC_BADGE / 2 + 1, box: false };
    }
  }
  for (const g of els) {
    const hit = Array.prototype.find.call(g.children, (c: Element) => c.tagName.toLowerCase() === 'path' && /\bhit\b/.test(c.getAttribute('class') || '')) as Element | undefined;
    const mid = hit ? polylineMiddle(hit.getAttribute('d') || '') : null;
    if (mid) return { ...mid, box: false };
  }
  return null;
}

/** Draw (or move, or remove: `ref` null) the ghost icon of `ref` as the last child of the viewport. */
export function drawGhost(viewport: Element, doc: Document, ref: string | null): void {
  const old = doc.getElementById(GHOST_ID);
  const at = ref ? ghostAnchor(viewport, ref) : null;
  if (!ref || !at) {
    if (old) old.remove();
    return;
  }
  if (old) old.remove();
  const s = DOC_BADGE;
  const x = at.x - s / 2;
  const y = at.y - s / 2;
  const p = (dx: number, dy: number): string => Math.round((x + dx) * 10) / 10 + ' ' + Math.round((y + dy) * 10) / 10;
  const mk = (tag: string, attrs: { [k: string]: string }): Element => {
    const e = doc.createElementNS(SVG_NS, tag);
    for (const k of Object.keys(attrs)) e.setAttribute(k, attrs[k]);
    return e;
  };
  const g = mk('g', { id: GHOST_ID, class: 'doc-ghost', 'data-doc-of': ref, 'aria-hidden': 'true' });
  g.appendChild(mk('rect', { class: 'ghost-box', x: String(x), y: String(y), width: String(s), height: String(s), rx: '3.5' }));
  g.appendChild(mk('path', { class: 'ghost-glyph', d: `M${p(6.5, 3.5)}L${p(3.5, 3.5)}L${p(3.5, 10.5)}L${p(10.5, 10.5)}L${p(10.5, 7.5)}M${p(8, 3)}L${p(11, 3)}L${p(11, 6)}M${p(11, 3)}L${p(6.5, 7.5)}` }));
  viewport.appendChild(g);
}
