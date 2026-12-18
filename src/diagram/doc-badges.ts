/**
 * The documentation links in the diagram (`doc:`, model/doc-link.ts): a
 * small link icon on each drawn object that has one or more. A click on it
 * opens the link, or a menu of the links when there are several (ui/app.ts);
 * the pointer over it shows the URLs, and the SVG export makes it a
 * hyperlink. The icon of several links is drawn as a stack of two boxes
 * (`doc-multi`), so one and several differ by shape, not by colour. The
 * icon names its object (`data-doc-of`) and shows the links only as data
 * (`data-doc`, `data-doc-count`): the scene never has an `href` (ui/dom.ts
 * drops it), and what is opened or written out is always the object's links
 * taken from the model again (docsOf), never this copy.
 *
 * Where it sits: at the top right corner of the object's box (a device, a
 * network, a group's frame, a bus's bar, a relation's label), on a hub, or
 * — for a line without a label — at the middle of the line. A cable's or
 * an interconnect's label leaves room for it beside its first line (placed
 * there by its renderer).
 */
import { Model } from '../model/types';
import { docHref } from '../model/doc-link';
import { VNode, h, hasClass, walk } from './scene';

/** the icon's size (a square) */
export const DOC_BADGE = 14;

/** The documentation links of an object of the diagram, by its ref, as written in the model (empty: none). */
export function docRawOf(model: Model, ref: string): string[] {
  const i = ref.indexOf(':');
  if (i < 0) return [];
  const kind = ref.slice(0, i);
  const id = ref.slice(i + 1);
  const ix = model.index;
  const o =
    kind === 'device'
      ? ix.devices.get(id)
      : kind === 'link'
        ? ix.links.get(id)
        : kind === 'network'
          ? ix.networks.get(id)
          : kind === 'group'
            ? ix.groups.get(id)
            : kind === 'relation' || kind === 'hub'
              ? ix.relations.get(id)
              : kind === 'interconnect'
                ? ix.interconnects.get(id)
                : undefined;
  return o && o.doc ? o.doc.slice() : [];
}

/** The documentation links of an object of the diagram, by its ref, as the diagram uses them (resolved against `doc_base`; refused ones left out; empty: none). */
export function docsOf(model: Model, ref: string): string[] {
  const out: string[] = [];
  for (const raw of docRawOf(model, ref)) {
    const href = docHref(raw, model.docBase);
    if (href && out.indexOf(href) < 0) out.push(href);
  }
  return out;
}

/** The link icon of `ref`'s documentation links `hrefs` (one or more), centred at (cx, cy). */
export function docBadge(ref: string, hrefs: string[], cx: number, cy: number): VNode {
  const s = DOC_BADGE;
  const many = hrefs.length > 1;
  // several: the front box moves down left, a second box shows behind it at the top right
  const x = cx - s / 2 - (many ? 1.5 : 0);
  const y = cy - s / 2 + (many ? 1.5 : 0);
  const p = (dx: number, dy: number): string => r1(x + dx) + ' ' + r1(y + dy);
  // "opens elsewhere": a box open at its top right, an arrow leaving it
  const glyph = `M${p(6.5, 3.5)}L${p(3.5, 3.5)}L${p(3.5, 10.5)}L${p(10.5, 10.5)}L${p(10.5, 7.5)}M${p(8, 3)}L${p(11, 3)}L${p(11, 6)}M${p(11, 3)}L${p(6.5, 7.5)}`;
  const parts: VNode[] = [];
  if (many) parts.push(h('rect', { class: 'doc-box doc-back', x: x + 3, y: y - 3, width: s, height: s, rx: 3.5 }));
  parts.push(h('rect', { class: 'doc-box', x, y, width: s, height: s, rx: 3.5 }), h('path', { class: 'doc-glyph', d: glyph }));
  const attrs: { [k: string]: string } = { class: 'doc-link' + (many ? ' doc-multi' : ''), 'data-doc': hrefs.join(' '), 'data-doc-of': ref, 'data-doc-count': String(hrefs.length) };
  attrs['aria-label'] = many ? `${hrefs.length} documentation links: ${hrefs.join(', ')}` : 'Documentation link: ' + hrefs[0];
  return h('g', attrs, parts);
}

interface Anchor {
  rank: number;
  x: number;
  y: number;
}

/**
 * The link icons of every drawn object with a documentation link that its
 * renderer did not place itself (those already in `root` are left as they
 * are): one per object, at its best anchor.
 */
export function docBadges(model: Model, root: VNode): VNode[] {
  const placed = new Set<string>();
  const anchors = new Map<string, Anchor>();
  const offer = (ref: string, a: Anchor): void => {
    const prev = anchors.get(ref);
    if (!prev || a.rank < prev.rank) anchors.set(ref, a);
  };
  walk(root, (v) => {
    if (hasClass(v, 'doc-link')) {
      placed.add(v.attrs['data-doc-of']);
      return;
    }
    let ref = v.attrs['data-ref'];
    if (v.tag !== 'g' || !ref) return;
    if (ref.indexOf('hub:') === 0) ref = 'relation:' + ref.slice(4);
    const box =
      hasClass(v, 'node') || hasClass(v, 'group') || hasClass(v, 'pill')
        ? v.children.find((c) => c.tag === 'rect' && (hasClass(c, 'dev-box') || hasClass(c, 'net-box') || hasClass(c, 'group-box') || hasClass(c, 'ic-bar') || hasClass(c, 'pill-box')))
        : undefined;
    if (box) {
      const at = boxCorner(num(box.attrs.x), num(box.attrs.y), num(box.attrs.width), num(box.attrs.height), num(box.attrs.rx));
      offer(ref, { rank: hasClass(v, 'pill') ? 1 : 0, x: at.x, y: at.y });
      return;
    }
    const hub = hasClass(v, 'hub-rel') ? v.children.find((c) => c.tag === 'circle' && hasClass(c, 'hub')) : undefined;
    if (hub) {
      const r = num(hub.attrs.r);
      offer(ref, { rank: 2, x: num(hub.attrs.cx) + r * 0.71, y: num(hub.attrs.cy) - r * 0.71 });
      return;
    }
    const hit = v.children.find((c) => c.tag === 'path' && hasClass(c, 'hit'));
    const mid = hit ? polylineMiddle(hit.attrs.d) : null;
    if (mid) offer(ref, { rank: 3, x: mid.x, y: mid.y });
  });
  const out: VNode[] = [];
  anchors.forEach((a, ref) => {
    if (placed.has(ref)) return;
    const hrefs = docsOf(model, ref);
    if (hrefs.length) out.push(docBadge(ref, hrefs, a.x, a.y));
  });
  return out;
}

/** Where the icon sits on an object's box: its top right corner, on the arc of a rounded corner, not beside it (the ghost icon of the screen stands at the same place). */
export function boxCorner(x: number, y: number, w: number, h: number, rx: number): { x: number; y: number } {
  const inset = Math.min(rx, h / 2) * 0.29;
  return { x: x + w - inset, y: y + inset };
}

/** The point halfway along a path of straight segments ("M x y L x y …"); null for anything else. */
export function polylineMiddle(d: string | undefined): { x: number; y: number } | null {
  if (!d || !/^M[-\d.\s]+(?:L[-\d.\s]+)*$/.test(d.trim())) return null;
  const nums = d.match(/-?\d+(?:\.\d+)?/g);
  if (!nums || nums.length < 4 || nums.length % 2) return null;
  const pts: Array<{ x: number; y: number }> = [];
  for (let i = 0; i < nums.length; i += 2) pts.push({ x: Number(nums[i]), y: Number(nums[i + 1]) });
  let total = 0;
  for (let i = 0; i + 1 < pts.length; i++) total += Math.hypot(pts[i + 1].x - pts[i].x, pts[i + 1].y - pts[i].y);
  let left = total / 2;
  for (let i = 0; i + 1 < pts.length; i++) {
    const len = Math.hypot(pts[i + 1].x - pts[i].x, pts[i + 1].y - pts[i].y);
    if (len >= left && len > 0) {
      const t = left / len;
      return { x: pts[i].x + (pts[i + 1].x - pts[i].x) * t, y: pts[i].y + (pts[i + 1].y - pts[i].y) * t };
    }
    left -= len;
  }
  return pts[0];
}

function num(v: string | undefined): number {
  const n = Number(v);
  return isFinite(n) ? n : 0;
}

function r1(v: number): string {
  return String(Math.round(v * 10) / 10);
}
