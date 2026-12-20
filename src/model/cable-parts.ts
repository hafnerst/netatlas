/**
 * The passive parts of a cable (`parts:` on a link or an interconnect): the
 * rules that analysis, the simulation and the checks share. DOM-free.
 *
 * A part belongs to its cable and is never a device: a connector, a cable
 * segment (its value is its medium), an adapter or a converter (a media
 * converter: "RJ45 / FO MM"). They are listed from end a to end b of a link,
 * from the first endpoint to the second of an interconnect.
 */
import { CablePart, Interconnect, Link, LinkEnd, PartKind } from './types';
import { parseSpeed } from './speed';

export const PART_KINDS: readonly PartKind[] = ['connector', 'segment', 'adapter', 'converter'];
/** at most this many parts on one cable */
export const MAX_PARTS = 24;
/** the propagation delay of a signal in fibre or copper, ms per km (about 5 µs/km) */
export const DELAY_MS_PER_KM = 0.005;

export const PART_KIND_TEXT: { [k in PartKind]: string } = { connector: 'Connector', segment: 'Cable segment', adapter: 'Adapter', converter: 'Media converter' };

/** The cable's parts (a link's or an interconnect's); none: an empty list. */
export function partsOf(c: Pick<Link, 'parts'> | Pick<Interconnect, 'parts'>): CablePart[] {
  return c.parts || [];
}

/** How a part is named in words: its label, else its text ("mc-a", "RJ45 / FO MM"). */
export function partName(p: CablePart): string {
  return p.label || p.text;
}

/**
 * A segment's length in metres, from "450m", "1.2km", "30 cm", "10ft" (null: not a
 * length: free text such as "extension" or no unit).
 */
export function lengthM(text: string | undefined): number | null {
  if (!text) return null;
  const m = /^\s*([0-9]+(?:\.[0-9]+)?)\s*(mm|cm|m|km|ft|in)\s*$/i.exec(text);
  if (!m) return null;
  const f: { [u: string]: number } = { mm: 0.001, cm: 0.01, m: 1, km: 1000, ft: 0.3048, in: 0.0254 };
  return parseFloat(m[1]) * f[m[2].toLowerCase()];
}

/** The multimode / single-mode kind a text names ("FO MM", "fiber-sm", "single-mode fibre", "OM3"), if it names one. */
export function fibreKind(text: string): 'mm' | 'sm' | null {
  const t = text.toLowerCase();
  const mm = /(^|[^a-z0-9])(mm|multi[- ]?mode|om[1-5])([^a-z0-9]|$)/.test(t);
  const sm = /(^|[^a-z0-9])(sm|single[- ]?mode|os[12])([^a-z0-9]|$)/.test(t);
  return mm === sm ? null : mm ? 'mm' : 'sm';
}

/**
 * A converter's two sides: the text before and after a "/" ("RJ45 / FO MM": the
 * side facing end a, the side facing end b). A text without exactly one "/" has
 * no sides (both null).
 */
export function converterSides(text: string): { a: string; b: string } | null {
  const i = text.indexOf('/');
  if (i < 0 || text.indexOf('/', i + 1) >= 0) return null;
  return { a: text.slice(0, i).trim(), b: text.slice(i + 1).trim() };
}

/**
 * One stretch of the cable: the parts[from..to) between two converters (or an
 * end), all in one medium. `to` is the index of the converter that ends the
 * stretch, or the number of parts at the end.
 */
export interface Stretch {
  from: number;
  to: number;
  /** its medium, lower case ("copper", "fiber-mm"); "unspecified" when nothing says */
  medium: string;
  /** the sum of its segments' lengths in metres, when every segment of it has a length (null: none, or one without) */
  lengthM: number | null;
}

/**
 * The cable's stretches in order, from end a to end b. Converters are the
 * boundaries (a converter belongs to no stretch); the rule for each stretch's
 * medium, which FORMAT.md states:
 *   1. The first stretch is in the link's `medium` (an interconnect has none:
 *      "unspecified"), unless it holds a segment: then the medium of its first segment.
 *   2. A stretch after a converter is in the medium of its first segment.
 *   3. After a converter without a segment of its own: back in the link's medium
 *      when that converter closes a pair (the 2nd, 4th …); otherwise "unspecified"
 *      (a converter whose far side nothing says).
 * A cable without converters is one stretch. Empty stretches (a converter at an
 * end, two converters in a row) stay: they are where the checks look.
 */
export function stretches(parts: readonly CablePart[], base: string): Stretch[] {
  const b = (base || 'unspecified').toLowerCase();
  const out: Stretch[] = [];
  let from = 0;
  let converters = 0;
  const close = (to: number): void => {
    let medium: string | null = null;
    let len = 0;
    let known = false;
    let all = true;
    for (let i = from; i < to; i++) {
      const p = parts[i];
      if (p.kind !== 'segment') continue;
      if (medium === null) medium = p.text.trim().toLowerCase() || null;
      const l = lengthM(p.length);
      if (l === null) all = false;
      else {
        len += l;
        known = true;
      }
    }
    if (medium === null) medium = converters === 0 ? b : converters % 2 === 0 ? b : 'unspecified';
    out.push({ from, to, medium, lengthM: known && all ? len : null });
  };
  for (let i = 0; i < parts.length; i++) {
    if (parts[i].kind !== 'converter') continue;
    close(i);
    converters++;
    from = i + 1;
  }
  close(parts.length);
  return out;
}

/** The part limiting a cable's speed, and its speed in bit/s: the slowest converter or adapter with a speed it can read (null: none). */
export function partsSpeedLimit(parts: readonly CablePart[]): { part: CablePart; bps: number } | null {
  let best: { part: CablePart; bps: number } | null = null;
  for (const p of parts) {
    if (p.kind !== 'converter' && p.kind !== 'adapter') continue;
    const bps = parseSpeed(p.speed);
    if (bps !== null && (!best || bps < best.bps)) best = { part: p, bps };
  }
  return best;
}

/** A cable's own speed before any part: the link's, else the smaller of its ends' ports (as written, and in bit/s; null: none written). */
export function linkBaseSpeed(l: Pick<Link, 'speed'> & { a: Pick<LinkEnd, 'speed'>; b: Pick<LinkEnd, 'speed'> }): { text: string; bps: number } | null {
  const own = parseSpeed(l.speed);
  if (own !== null && l.speed !== undefined) return { text: l.speed, bps: own };
  let best: { text: string; bps: number } | null = null;
  for (const e of [l.a, l.b]) {
    const bps = parseSpeed(e.speed);
    if (bps !== null && e.speed !== undefined && (!best || bps < best.bps)) best = { text: e.speed, bps };
  }
  return best;
}

/**
 * A cable's speed in bit/s: the one rule analysis uses. The link's own speed, else the
 * smaller of its ends' ports; then no more than the slowest converter or adapter on it
 * (null: nothing says).
 */
export function effectiveLinkBps(l: Pick<Link, 'speed' | 'parts'> & { a: Pick<LinkEnd, 'speed'>; b: Pick<LinkEnd, 'speed'> }): number | null {
  const base = linkBaseSpeed(l);
  const lim = partsSpeedLimit(partsOf(l));
  return lim ? (base === null ? lim.bps : Math.min(base.bps, lim.bps)) : base ? base.bps : null;
}

/**
 * The propagation delay the segments' lengths add, in ms (about 5 µs per km), or
 * undefined when no segment has a length. Segments without a length add nothing.
 */
export function partsDelayMs(parts: readonly CablePart[]): number | undefined {
  let m = 0;
  let any = false;
  for (const p of parts) {
    if (p.kind !== 'segment') continue;
    const l = lengthM(p.length);
    if (l === null) continue;
    m += l;
    any = true;
  }
  return any ? (m / 1000) * DELAY_MS_PER_KM : undefined;
}

/** The converters and adapters of a cable in words, for a hop of a path: "via mc-a, mc-b: passive" ('' when it has none or only connectors and segments). */
export function passiveText(parts: readonly CablePart[]): string {
  const names = parts.filter((p) => p.kind === 'converter' || p.kind === 'adapter').map(partName);
  return names.length ? `via ${names.join(', ')}: passive` : '';
}
