/**
 * The passive parts of a cable (`parts:` on a link or an interconnect) in the Physical view: each stretch in the colour
 * and line pattern of its own medium, converters and adapters as small pills on the line (⇄ label), connectors as ticks.
 * One writer for the screen and every export of the diagram (a cable without parts is drawn as before: this adds
 * nothing for it). Part text is model text: it reaches the scene only as text nodes and attributes (VNode), never as markup.
 *
 * A part is selected through its `data-part` index (the cable's own ref stays the selection: `data-ref="link:<id>"`);
 * `data-field="parts.<i>"` makes the click open the Edit form's Parts chain on that part.
 */
import { Pt, Rect } from '../layout/geometry';
import { CablePart } from '../model/types';
import { partName, stretches } from '../model/cable-parts';
import { VNode, fmt, h } from './scene';
import { mediumStyle, partMediumStyle } from './style';

/** pill height and the room around a mark that labels keep clear of */
const PILL_H = 14;
const CHAR_W = 5.6;
const MAX_CHARS = 14;

export interface PartsDraw {
  /** the stretches' lines (over the cable's own line) */
  lines: VNode[];
  /** pills and ticks */
  marks: VNode[];
  /** where the marks are: labels keep clear of them */
  rects: Rect[];
  /** true when the marks were left out because no place on the cable was clear of `avoid` (the stretches are still drawn) */
  omitted: boolean;
}

const hits = (a: Rect, b: Rect, pad: number): boolean => a.x < b.x + b.w + pad && b.x < a.x + a.w + pad && a.y < b.y + b.h + pad && b.y < a.y + a.h + pad;

/** Where a list of parts is: a trunk (the cable's own `parts`) or a leg of its split; it names each part's `data-part` and `data-field`. */
export interface PartsScope {
  /** the part's `data-field`, e.g. "parts.2" or "parts.3.legs.0.parts.1" */
  field(i: number): string;
  /** the part's `data-part`: the same without the leading "parts." of the trunk */
  id(i: number): string;
}
export const TRUNK: PartsScope = { field: (i) => 'parts.' + i, id: (i) => String(i) };
/** The scope of leg `j` of the split at index `s` of the trunk's parts. */
export const legScope = (s: number, j: number): PartsScope => ({ field: (k) => `parts.${s}.legs.${j}.parts.${k}`, id: (k) => `${s}.legs.${j}.parts.${k}` });

/** The point at `dist` along the polyline, and the unit direction there. */
function pointAt(pts: readonly Pt[], dist: number): { p: Pt; ux: number; uy: number } {
  let left = dist;
  for (let i = 0; i + 1 < pts.length; i++) {
    const len = Math.hypot(pts[i + 1].x - pts[i].x, pts[i + 1].y - pts[i].y);
    if (len > 0 && left <= len + 1e-6) {
      const t = Math.max(0, left / len);
      return { p: { x: pts[i].x + (pts[i + 1].x - pts[i].x) * t, y: pts[i].y + (pts[i + 1].y - pts[i].y) * t }, ux: (pts[i + 1].x - pts[i].x) / len, uy: (pts[i + 1].y - pts[i].y) / len };
    }
    left -= len;
  }
  const a = pts[pts.length - 2] || pts[0];
  const b = pts[pts.length - 1];
  const len = Math.hypot(b.x - a.x, b.y - a.y) || 1;
  return { p: b, ux: (b.x - a.x) / len, uy: (b.y - a.y) / len };
}

/** The part of the polyline between two distances. */
function slice(pts: readonly Pt[], from: number, to: number): Pt[] {
  const out: Pt[] = [pointAt(pts, from).p];
  let at = 0;
  for (let i = 0; i + 1 < pts.length; i++) {
    at += Math.hypot(pts[i + 1].x - pts[i].x, pts[i + 1].y - pts[i].y);
    if (at > from + 0.01 && at < to - 0.01) out.push(pts[i + 1]);
  }
  out.push(pointAt(pts, to).p);
  return out;
}

const pathOf = (pts: readonly Pt[]): string => pts.map((p, i) => (i ? 'L' : 'M') + fmt(p.x) + ' ' + fmt(p.y)).join('');

/** What a part is, in words (its tooltip). */
export function partTitle(p: CablePart): string {
  const kind = p.kind === 'segment' ? 'Cable segment' : p.kind === 'converter' ? 'Media converter' : p.kind === 'adapter' ? 'Adapter' : 'Connector';
  return [kind + ': ' + p.text, p.label ? 'label ' + p.label : '', p.length ? p.length : '', p.speed ? p.speed : ''].filter((x) => x).join(' · ');
}

/**
 * The drawing of a cable's parts along `pts` (end a to end b). `baseMedium` is the cable's own medium (an
 * interconnect has none: its lines are drawn by its own style, and only a stretch that names a medium is drawn over it).
 * Parts are spread evenly over the middle of the cable, in order, so the first one is nearest end a.
 */
export function drawParts(ref: string, parts: readonly CablePart[], pts: readonly Pt[], baseMedium: string, lineWidth: number, avoid: readonly Rect[] = [], scope: PartsScope = TRUNK): PartsDraw {
  const out: PartsDraw = { lines: [], marks: [], rects: [], omitted: false };
  if (!parts.length || pts.length < 2) return out;
  let total = 0;
  for (let i = 0; i + 1 < pts.length; i++) total += Math.hypot(pts[i + 1].x - pts[i].x, pts[i + 1].y - pts[i].y);
  if (total < 24) return out;
  const n = parts.length;
  // the marks sit in order over the middle of the cable; on a short cable they shrink to their glyph and spread wider
  const names = parts.map((p) => (partName(p).length > MAX_CHARS ? partName(p).slice(0, MAX_CHARS - 1) + '…' : partName(p)));
  const pillW = (i: number, glyphOnly: boolean): number => (parts[i].kind === 'connector' ? 14 : ((glyphOnly ? '⇄' : '⇄ ' + names[i]).length * CHAR_W + 12));
  const widest = (glyphOnly: boolean): number => parts.reduce((m, p, i) => (p.kind === 'segment' ? m : Math.max(m, pillW(i, glyphOnly))), 0);
  let glyphOnly = false;
  let frac = 0.64;
  if (n * (widest(false) + 6) > frac * total) {
    glyphOnly = true;
    frac = Math.min(0.92, Math.max(0.64, (n * (widest(true) + 6)) / total));
  }
  // where each mark goes: its even place over the middle, or the nearest place along the line that is clear of `avoid`
  // (port labels, other marks) and keeps the order; no such place: first the glyphs alone, then no marks at all
  const spots = (go: boolean, f: number): number[] | null => {
    const lo = ((1 - f) / 2) * total;
    const span = f * total;
    const wanted: number[] = parts.map((_, i) => lo + (span * (i + 0.5)) / n);
    const placed: Rect[] = [];
    const res: number[] = [];
    let prev = -1;
    for (let i = 0; i < n; i++) {
      if (parts[i].kind === 'segment') {
        res.push(wanted[i]);
        continue;
      }
      const w = pillW(i, go);
      const hh = parts[i].kind === 'connector' ? 14 : PILL_H;
      let found = -1;
      for (let k = 0; k <= total / 2 && found < 0; k++) {
        for (const d of k === 0 ? [wanted[i]] : [wanted[i] + k * 2, wanted[i] - k * 2]) {
          if (d < 8 || d > total - 8 || d <= prev) continue;
          const c = pointAt(pts, d).p;
          const r = { x: c.x - w / 2, y: c.y - hh / 2, w, h: hh };
          if (avoid.some((a) => hits(r, a, 1)) || placed.some((a) => hits(r, a, 2))) continue;
          found = d;
          placed.push(r);
          break;
        }
      }
      if (found < 0) return null;
      res.push(found);
      prev = found;
    }
    return res;
  };
  let pos = spots(glyphOnly, frac);
  if (!pos && !glyphOnly) {
    glyphOnly = true;
    pos = spots(true, Math.min(0.92, Math.max(0.64, (n * (widest(true) + 6)) / total)));
  }
  if (!pos) {
    out.omitted = true;
    pos = parts.map((_, i) => ((1 - 0.64) / 2) * total + (0.64 * total * (i + 0.5)) / n);
  }
  const at = (i: number): number => (pos as number[])[i];
  // stretches: from the converter before (or end a) to the converter after (or end b), in the medium of the stretch
  const st = stretches(parts, baseMedium);
  for (const s of st) {
    const first = parts.findIndex((p, i) => i >= s.from && i < s.to && p.kind === 'segment');
    if (first < 0 || s.medium === 'unspecified') continue;
    const a = s.from === 0 ? 0 : at(s.from - 1);
    const b = s.to >= n ? total : at(s.to);
    // a cable names its media (a link): an unknown name keeps a colour of its own, as the link's own medium does; an
    // interconnect has none, so only a medium that is known draws (an "extension lead" is not a colour)
    const ms = partMediumStyle(s.medium) || (baseMedium === 'unspecified' ? null : mediumStyle(s.medium));
    if (!ms) continue;
    const d = pathOf(slice(pts, a, b));
    out.lines.push(
      h('g', { class: 'part-stretch medium-' + ms.key.replace(/[^a-z0-9]+/gi, '-'), 'data-ref': ref, 'data-part': scope.id(first), 'data-field': scope.field(first) }, [
        h('title', {}, partTitle(parts[first]) + (out.omitted ? ' (its marks are left out: no room on the cable)' : '')),
        h('path', { class: 'part-hit', d }),
        h('path', { class: 'part-line', d, stroke: ms.color, 'stroke-width': lineWidth, 'stroke-dasharray': ms.dash }),
      ]),
    );
  }
  for (let i = 0; i < n && !out.omitted; i++) {
    const p = parts[i];
    if (p.kind === 'segment') continue;
    const { p: c, ux, uy } = pointAt(pts, at(i));
    const common = { 'data-ref': ref, 'data-part': scope.id(i), 'data-field': scope.field(i) };
    if (p.kind === 'connector') {
      const r = 6;
      out.marks.push(
        h('g', { class: 'part-mark part-connector', ...common }, [
          h('title', {}, partTitle(p)),
          h('path', { class: 'part-hit', d: `M${fmt(c.x - uy * 8)} ${fmt(c.y + ux * 8)}L${fmt(c.x + uy * 8)} ${fmt(c.y - ux * 8)}` }),
          h('path', { class: 'part-tick', d: `M${fmt(c.x - uy * r)} ${fmt(c.y + ux * r)}L${fmt(c.x + uy * r)} ${fmt(c.y - ux * r)}` }),
        ]),
      );
      out.rects.push({ x: c.x - 7, y: c.y - 7, w: 14, h: 14 });
      continue;
    }
    const text = glyphOnly ? '⇄' : '⇄ ' + names[i];
    const w = pillW(i, glyphOnly);
    out.marks.push(
      h('g', { class: 'part-mark part-pill part-' + p.kind, ...common }, [
        h('title', {}, partTitle(p)),
        h('rect', { class: 'part-box', x: c.x - w / 2, y: c.y - PILL_H / 2, width: w, height: PILL_H, rx: PILL_H / 2 }),
        h('text', { class: 'part-text', x: c.x, y: c.y + 3.5, 'text-anchor': 'middle' }, text),
      ]),
    );
    out.rects.push({ x: c.x - w / 2, y: c.y - PILL_H / 2, w, h: PILL_H });
  }
  return out;
}
