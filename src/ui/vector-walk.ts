/**
 * The SVG of a document's diagram (App.documentPicture) as a plain vector
 * list (model/vector-picture.ts), for the PDF writer. That SVG has its
 * styles inlined as presentation attributes (ui/export-style.ts) and uses
 * few element kinds: `g`, `rect`, `path`, `circle`, `ellipse`, `text` with
 * `tspan`s, and `title`. This walker reads exactly those (and `line`,
 * `polyline`, `polygon`, `a`), applies every transform, resolves the
 * inherited paint, turns every shape into absolute M, L, C and Z commands
 * (arcs and quadratic curves become cubic Béziers) and keeps texts as text.
 *
 * What it does not draw is named in `omitted`, never dropped silently: a
 * filter (the glow of a selection or highlight), an image, a marker, a clip
 * path or mask, a gradient or pattern paint, any other element. Hidden
 * elements (`display: none`, `visibility: hidden`) are not drawn and not
 * named: they are not on the page either.
 *
 * It reads the element through a small interface (`SvgNode`), so a unit
 * test runs it on a hand-made tree; in the app it gets the real element.
 * What the automatic connections' groups hold (diagram/auto-lines.ts) is marked with their layer.
 * Deterministic: the same SVG gives the same list. Numbers are rounded to
 * 1/1000 of a unit.
 */
import { PathOp, Rgb, VectorItem, VectorLayer, VectorPicture } from '../model/vector-picture';

/** What the walker reads of an element (a DOM `Element` has all of it). */
export interface SvgNode {
  readonly localName: string;
  getAttribute(name: string): string | null;
  readonly children: ArrayLike<SvgNode>;
  readonly textContent: string | null;
}

/** An affine transform [a b c d e f]: x' = a x + c y + e, y' = b x + d y + f. */
type Matrix = readonly [number, number, number, number, number, number];
const IDENTITY: Matrix = [1, 0, 0, 1, 0, 0];

function multiply(m: Matrix, n: Matrix): Matrix {
  return [m[0] * n[0] + m[2] * n[1], m[1] * n[0] + m[3] * n[1], m[0] * n[2] + m[2] * n[3], m[1] * n[2] + m[3] * n[3], m[0] * n[4] + m[2] * n[5] + m[4], m[1] * n[4] + m[3] * n[5] + m[5]];
}

const NUM = /[+-]?(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?/g;
function numbers(s: string): number[] {
  return (s.match(NUM) || []).map(Number);
}

/** An SVG `transform` attribute; an unknown function makes the whole attribute unknown (null). */
export function parseTransform(s: string | null): Matrix | null {
  if (!s || !s.trim()) return IDENTITY;
  let m: Matrix = IDENTITY;
  const re = /\s*,?\s*([a-zA-Z]+)\s*\(([^)]*)\)/g;
  let at = 0;
  for (let x = re.exec(s); x; x = re.exec(s)) {
    if (x.index !== at) return null;
    at = re.lastIndex;
    const a = numbers(x[2]);
    let t: Matrix;
    switch (x[1]) {
      case 'matrix':
        if (a.length !== 6) return null;
        t = [a[0], a[1], a[2], a[3], a[4], a[5]];
        break;
      case 'translate':
        t = [1, 0, 0, 1, a[0] || 0, a[1] || 0];
        break;
      case 'scale':
        t = [a[0] ?? 1, 0, 0, a[1] ?? a[0] ?? 1, 0, 0];
        break;
      case 'rotate': {
        const r = ((a[0] || 0) * Math.PI) / 180;
        const c = Math.cos(r);
        const sn = Math.sin(r);
        const cx = a[1] || 0;
        const cy = a[2] || 0;
        t = [c, sn, -sn, c, cx - c * cx + sn * cy, cy - sn * cx - c * cy];
        break;
      }
      case 'skewX':
        t = [1, 0, Math.tan(((a[0] || 0) * Math.PI) / 180), 1, 0, 0];
        break;
      case 'skewY':
        t = [1, Math.tan(((a[0] || 0) * Math.PI) / 180), 0, 1, 0, 0];
        break;
      default:
        return null;
    }
    m = multiply(m, t);
  }
  return s.slice(at).trim() ? null : m;
}

const NAMED: { [name: string]: Rgb } = { black: [0, 0, 0], white: [255, 255, 255], red: [255, 0, 0], green: [0, 128, 0], blue: [0, 0, 255], gray: [128, 128, 128], grey: [128, 128, 128] };

/** A paint: a colour, null for none, or undefined for a paint this walker can't draw (a gradient, a pattern). */
export function parsePaint(v: string): Rgb | null | undefined {
  const s = v.trim().toLowerCase();
  if (s === 'none' || s === 'transparent' || s === '') return null;
  let m = /^#([0-9a-f]{3})$/.exec(s);
  if (m) return [0, 1, 2].map((i) => parseInt(m![1][i] + m![1][i], 16)) as unknown as Rgb;
  m = /^#([0-9a-f]{6})$/.exec(s);
  if (m) return [0, 2, 4].map((i) => parseInt(m![1].slice(i, i + 2), 16)) as unknown as Rgb;
  m = /^rgba?\(\s*([\d.]+)[,\s]+([\d.]+)[,\s]+([\d.]+)\s*(?:[,/]\s*[\d.]+%?\s*)?\)$/.exec(s);
  if (m) return [m[1], m[2], m[3]].map((x) => Math.max(0, Math.min(255, Math.round(parseFloat(x))))) as unknown as Rgb;
  return NAMED[s];
}

/** Inherited properties, as the walker carries them down. */
interface Style {
  fill: string;
  fillOpacity: number;
  fillRule: string;
  stroke: string;
  strokeOpacity: number;
  strokeWidth: number;
  dash: string;
  cap: string;
  join: string;
  paintOrder: string;
  fontFamily: string;
  fontSize: number;
  fontWeight: string;
  fontStyle: string;
  anchor: string;
  visibility: string;
}

const ROOT_STYLE: Style = { fill: '#000', fillOpacity: 1, fillRule: 'nonzero', stroke: 'none', strokeOpacity: 1, strokeWidth: 1, dash: 'none', cap: 'butt', join: 'miter', paintOrder: 'normal', fontFamily: 'sans-serif', fontSize: 16, fontWeight: 'normal', fontStyle: 'normal', anchor: 'start', visibility: 'visible' };

const r3 = (v: number): number => {
  const x = Math.round(v * 1000) / 1000;
  return x === 0 ? 0 : x; // never -0
};
const num = (v: string | null, def: number): number => {
  if (v === null) return def;
  const x = parseFloat(v);
  return Number.isFinite(x) ? x : def;
};
const opacity = (v: string | null, def: number): number => {
  if (v === null) return def;
  const x = v.trim().endsWith('%') ? parseFloat(v) / 100 : parseFloat(v);
  return Number.isFinite(x) ? Math.max(0, Math.min(1, x)) : def;
};

/** κ for a quarter circle as a cubic Bézier */
const KAPPA = 0.5522847498307936;

/** A path in its own coordinates, built from SVG path data or a basic shape. */
class PathBuilder {
  readonly ops: Array<[string, ...number[]]> = [];
  private x = 0;
  private y = 0;
  private sx = 0;
  private sy = 0;
  move(x: number, y: number): void {
    this.ops.push(['M', x, y]);
    this.x = this.sx = x;
    this.y = this.sy = y;
  }
  line(x: number, y: number): void {
    this.ops.push(['L', x, y]);
    this.x = x;
    this.y = y;
  }
  curve(x1: number, y1: number, x2: number, y2: number, x: number, y: number): void {
    this.ops.push(['C', x1, y1, x2, y2, x, y]);
    this.x = x;
    this.y = y;
  }
  close(): void {
    this.ops.push(['Z']);
    this.x = this.sx;
    this.y = this.sy;
  }
  get at(): [number, number] {
    return [this.x, this.y];
  }
  /** An elliptical arc from the current point (SVG's endpoint parameters), as cubic Béziers of at most 90° each. */
  arc(rx: number, ry: number, rotDeg: number, large: boolean, sweep: boolean, x: number, y: number): void {
    const x0 = this.x;
    const y0 = this.y;
    if (x0 === x && y0 === y) return;
    rx = Math.abs(rx);
    ry = Math.abs(ry);
    if (!rx || !ry) return this.line(x, y);
    const phi = (rotDeg * Math.PI) / 180;
    const cos = Math.cos(phi);
    const sin = Math.sin(phi);
    const dx = (x0 - x) / 2;
    const dy = (y0 - y) / 2;
    const x1p = cos * dx + sin * dy;
    const y1p = -sin * dx + cos * dy;
    const lambda = (x1p * x1p) / (rx * rx) + (y1p * y1p) / (ry * ry);
    if (lambda > 1) {
      rx *= Math.sqrt(lambda);
      ry *= Math.sqrt(lambda);
    }
    const num2 = rx * rx * ry * ry - rx * rx * y1p * y1p - ry * ry * x1p * x1p;
    const den = rx * rx * y1p * y1p + ry * ry * x1p * x1p;
    const co = (large === sweep ? -1 : 1) * Math.sqrt(Math.max(0, num2 / den));
    const cxp = (co * rx * y1p) / ry;
    const cyp = (-co * ry * x1p) / rx;
    const cx = cos * cxp - sin * cyp + (x0 + x) / 2;
    const cy = sin * cxp + cos * cyp + (y0 + y) / 2;
    const ang = (ux: number, uy: number, vx: number, vy: number): number => Math.atan2(ux * vy - uy * vx, ux * vx + uy * vy);
    const t1 = ang(1, 0, (x1p - cxp) / rx, (y1p - cyp) / ry);
    let dt = ang((x1p - cxp) / rx, (y1p - cyp) / ry, (-x1p - cxp) / rx, (-y1p - cyp) / ry);
    if (!sweep && dt > 0) dt -= 2 * Math.PI;
    else if (sweep && dt < 0) dt += 2 * Math.PI;
    const n = Math.max(1, Math.ceil(Math.abs(dt) / (Math.PI / 2) - 1e-9));
    const step = dt / n;
    const k = (4 / 3) * Math.tan(step / 4);
    const pt = (t: number): [number, number] => [cx + rx * Math.cos(t) * cos - ry * Math.sin(t) * sin, cy + rx * Math.cos(t) * sin + ry * Math.sin(t) * cos];
    const dv = (t: number): [number, number] => [-rx * Math.sin(t) * cos - ry * Math.cos(t) * sin, -rx * Math.sin(t) * sin + ry * Math.cos(t) * cos];
    let t = t1;
    for (let i = 0; i < n; i++) {
      const [ax, ay] = pt(t);
      const [adx, ady] = dv(t);
      const t2 = t + step;
      const [bx, by] = i === n - 1 ? [x, y] : pt(t2);
      const [bdx, bdy] = dv(t2);
      this.curve(ax + k * adx, ay + k * ady, bx - k * bdx, by - k * bdy, bx, by);
      t = t2;
    }
  }
  /** An ellipse (a circle when rx = ry), clockwise from the right. */
  ellipse(cx: number, cy: number, rx: number, ry: number): void {
    const kx = rx * KAPPA;
    const ky = ry * KAPPA;
    this.move(cx + rx, cy);
    this.curve(cx + rx, cy + ky, cx + kx, cy + ry, cx, cy + ry);
    this.curve(cx - kx, cy + ry, cx - rx, cy + ky, cx - rx, cy);
    this.curve(cx - rx, cy - ky, cx - kx, cy - ry, cx, cy - ry);
    this.curve(cx + kx, cy - ry, cx + rx, cy - ky, cx + rx, cy);
    this.close();
  }
}

/** SVG path data as a path. Broken data is drawn up to the first error, as a browser does. */
export function parsePathData(d: string, p = new PathBuilder()): PathBuilder {
  // the tokens up to the first character that is neither a command, a number, a comma nor white space (the data's first error)
  const tokens: string[] = [];
  const re = /[\s,]*([MmLlHhVvCcSsQqTtAaZz]|[+-]?(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?)/y;
  for (let m = re.exec(d); m; m = re.exec(d)) tokens.push(m[1]);
  let i = 0;
  let cmd = '';
  // the last control point, for S and T
  let lastC: [number, number] | null = null;
  let lastQ: [number, number] | null = null;
  const isNum = (): boolean => i < tokens.length && !/^[a-zA-Z]$/.test(tokens[i]);
  const n = (): number => Number(tokens[i++]);
  /** the arc flags: "0" or "1", which may be written without a separator ("a5 5 0 1010 10") */
  const flag = (): boolean => {
    const t = tokens[i];
    if (t === '0' || t === '1') {
      i++;
      return t === '1';
    }
    if (/^[01]/.test(t)) {
      tokens[i] = t.slice(1);
      return t[0] === '1';
    }
    throw new Error('flag');
  };
  try {
    while (i < tokens.length) {
      if (!isNum()) cmd = tokens[i++];
      else if (!cmd) break;
      const rel = cmd === cmd.toLowerCase();
      const [x0, y0] = p.at;
      const ox = rel ? x0 : 0;
      const oy = rel ? y0 : 0;
      const C = cmd.toUpperCase();
      let nextC: [number, number] | null = null;
      let nextQ: [number, number] | null = null;
      switch (C) {
        case 'M':
          p.move(ox + n(), oy + n());
          cmd = rel ? 'l' : 'L'; // more pairs after a moveto are linetos
          break;
        case 'L':
          p.line(ox + n(), oy + n());
          break;
        case 'H':
          p.line(ox + n(), y0);
          break;
        case 'V':
          p.line(x0, oy + n());
          break;
        case 'C': {
          const x1 = ox + n(), y1 = oy + n(), x2 = ox + n(), y2 = oy + n(), x = ox + n(), y = oy + n();
          p.curve(x1, y1, x2, y2, x, y);
          nextC = [x2, y2];
          break;
        }
        case 'S': {
          const [x1, y1] = lastC ? [2 * x0 - lastC[0], 2 * y0 - lastC[1]] : [x0, y0];
          const x2 = ox + n(), y2 = oy + n(), x = ox + n(), y = oy + n();
          p.curve(x1, y1, x2, y2, x, y);
          nextC = [x2, y2];
          break;
        }
        case 'Q':
        case 'T': {
          const lq: [number, number] | null = lastQ;
          const q: [number, number] = C === 'Q' ? [ox + n(), oy + n()] : lq ? [2 * x0 - lq[0], 2 * y0 - lq[1]] : [x0, y0];
          const qx: number = q[0];
          const qy: number = q[1];
          const x = ox + n(), y = oy + n();
          p.curve(x0 + (2 / 3) * (qx - x0), y0 + (2 / 3) * (qy - y0), x + (2 / 3) * (qx - x), y + (2 / 3) * (qy - y), x, y);
          nextQ = [qx, qy];
          break;
        }
        case 'A': {
          const rx = n(), ry = n(), rot = n();
          const large = flag();
          const sweep = flag();
          p.arc(rx, ry, rot, large, sweep, ox + n(), oy + n());
          break;
        }
        case 'Z':
          p.close();
          break;
        default:
          throw new Error('command');
      }
      if ([p.at[0], p.at[1]].some((v) => !Number.isFinite(v))) throw new Error('number');
      lastC = nextC;
      lastQ = nextQ;
    }
  } catch {
    // broken path data: what came before the error is drawn, as a browser does
    const last = p.ops[p.ops.length - 1];
    if (last && last.slice(1).some((v) => !Number.isFinite(v as number))) p.ops.pop();
  }
  return p;
}

/** The groups that hold the automatic connections and their labels. */
const AUTO_LAYER = /^layer-auto(-labels)?$/;

/** Turns the SVG of a document's diagram into a vector picture. */
export function svgToVectors(svg: SvgNode): VectorPicture {
  const items: VectorItem[] = [];
  const omitted = new Set<string>();
  const vb = numbers(svg.getAttribute('viewBox') || '');
  const [vx, vy, vw, vh] = vb.length === 4 ? vb : [0, 0, num(svg.getAttribute('width'), 0), num(svg.getAttribute('height'), 0)];
  const base: Matrix = [1, 0, 0, 1, -vx, -vy];

  const styleOf = (e: SvgNode, p: Style): Style => {
    const a = (name: string): string | null => e.getAttribute(name);
    const s: Style = { ...p };
    const str = (name: string, key: keyof Style): void => {
      const v = a(name);
      if (v !== null && v.trim() !== '' && v.trim() !== 'inherit') (s[key] as string) = v.trim();
    };
    str('fill', 'fill');
    str('fill-rule', 'fillRule');
    str('stroke', 'stroke');
    str('stroke-dasharray', 'dash');
    str('stroke-linecap', 'cap');
    str('stroke-linejoin', 'join');
    str('paint-order', 'paintOrder');
    str('font-family', 'fontFamily');
    str('font-weight', 'fontWeight');
    str('font-style', 'fontStyle');
    str('text-anchor', 'anchor');
    str('visibility', 'visibility');
    s.fillOpacity = opacity(a('fill-opacity'), p.fillOpacity);
    s.strokeOpacity = opacity(a('stroke-opacity'), p.strokeOpacity);
    s.strokeWidth = Math.max(0, num(a('stroke-width'), p.strokeWidth));
    s.fontSize = Math.max(0, num(a('font-size'), p.fontSize));
    return s;
  };

  const paint = (v: string, what: string): Rgb | null => {
    const c = parsePaint(v);
    if (c === undefined) {
      omitted.add(/^url\(/i.test(v.trim()) ? `a gradient or pattern (${what})` : `a paint the PDF can't show (${what})`);
      return null;
    }
    return c;
  };

  const unsupported = (e: SvgNode): void => {
    const st = e.getAttribute('style') || '';
    if (e.getAttribute('filter') || /filter\s*:/i.test(st)) omitted.add('a glow or shadow (filter)');
    if (e.getAttribute('clip-path') || e.getAttribute('mask')) omitted.add('a clip path or mask');
    if (e.getAttribute('marker-start') || e.getAttribute('marker-mid') || e.getAttribute('marker-end')) omitted.add('a line-end marker');
  };

  /** the layer of the group being walked */
  let layer: VectorLayer | undefined;
  const push = (it: VectorItem): void => void items.push(layer === undefined ? it : { ...it, layer });

  const walk = (e: SvgNode, m: Matrix, parent: Style, alpha: number): void => {
    const name = e.localName;
    if (name === 'title' || name === 'desc' || name === 'metadata') return;
    if ((e.getAttribute('display') || '').trim() === 'none') return;
    const t = parseTransform(e.getAttribute('transform'));
    if (t === null) {
      omitted.add('an element with a transform the PDF can\'t follow');
      return;
    }
    const mm = multiply(m, t);
    const s = styleOf(e, parent);
    const a = alpha * opacity(e.getAttribute('opacity'), 1);
    unsupported(e);
    switch (name) {
      case 'svg':
      case 'g':
      case 'a':
        {
          const outer = layer;
          if (AUTO_LAYER.test(e.getAttribute('class') || '')) layer = 'auto';
          for (let i = 0; i < e.children.length; i++) walk(e.children[i], mm, s, a);
          layer = outer;
        }
        return;
      case 'text':
        if (s.visibility !== 'hidden' && s.visibility !== 'collapse') text(e, mm, s, a);
        return;
    }
    const p = new PathBuilder();
    const at = (n: string): number => num(e.getAttribute(n), 0);
    switch (name) {
      case 'path':
        parsePathData(e.getAttribute('d') || '', p);
        break;
      case 'rect': {
        const x = at('x'), y = at('y'), w = at('width'), h = at('height');
        if (!(w > 0 && h > 0)) return;
        let rx = e.getAttribute('rx') !== null ? at('rx') : e.getAttribute('ry') !== null ? at('ry') : 0;
        let ry = e.getAttribute('ry') !== null ? at('ry') : rx;
        rx = Math.min(Math.max(0, rx), w / 2);
        ry = Math.min(Math.max(0, ry), h / 2);
        if (rx && ry) {
          p.move(x + rx, y);
          p.line(x + w - rx, y);
          p.arc(rx, ry, 0, false, true, x + w, y + ry);
          p.line(x + w, y + h - ry);
          p.arc(rx, ry, 0, false, true, x + w - rx, y + h);
          p.line(x + rx, y + h);
          p.arc(rx, ry, 0, false, true, x, y + h - ry);
          p.line(x, y + ry);
          p.arc(rx, ry, 0, false, true, x + rx, y);
          p.close();
        } else {
          p.move(x, y);
          p.line(x + w, y);
          p.line(x + w, y + h);
          p.line(x, y + h);
          p.close();
        }
        break;
      }
      case 'circle':
      case 'ellipse': {
        const rx = name === 'circle' ? at('r') : at('rx');
        const ry = name === 'circle' ? at('r') : at('ry');
        if (!(rx > 0 && ry > 0)) return;
        p.ellipse(at('cx'), at('cy'), rx, ry);
        break;
      }
      case 'line':
        p.move(at('x1'), at('y1'));
        p.line(at('x2'), at('y2'));
        break;
      case 'polyline':
      case 'polygon': {
        const v = numbers(e.getAttribute('points') || '');
        for (let i = 0; i + 1 < v.length; i += 2) (i ? p.line(v[i], v[i + 1]) : p.move(v[i], v[i + 1]));
        if (name === 'polygon' && v.length >= 4) p.close();
        break;
      }
      case 'image':
        omitted.add('an image');
        return;
      case 'defs':
      case 'style':
        return;
      default:
        omitted.add(`an SVG “${name.replace(/[^a-zA-Z0-9-]/g, '')}” element`);
        return;
    }
    if (s.visibility === 'hidden' || s.visibility === 'collapse' || !p.ops.length) return;
    const scale = Math.sqrt(Math.abs(mm[0] * mm[3] - mm[1] * mm[2]));
    const fill = paint(s.fill, 'fill');
    const stroke = s.strokeWidth > 0 ? paint(s.stroke, 'stroke') : null;
    if (!fill && !stroke) return;
    const dash = s.dash === 'none' ? [] : numbers(s.dash).map((d) => Math.max(0, d));
    const dashOk = dash.length && dash.some((d) => d > 0);
    push({
      kind: 'shape',
      ops: p.ops.map((o): PathOp => {
        if (o[0] === 'Z') return ['Z'];
        const pts: number[] = [];
        for (let i = 1; i < o.length; i += 2) {
          const x = o[i] as number;
          const y = o[i + 1] as number;
          pts.push(r3(mm[0] * x + mm[2] * y + mm[4]), r3(mm[1] * x + mm[3] * y + mm[5]));
        }
        return [o[0], ...pts] as unknown as PathOp;
      }),
      evenOdd: s.fillRule === 'evenodd',
      dash: dashOk ? (dash.length % 2 ? dash.concat(dash) : dash).map((d) => r3(d * scale)) : [],
      cap: s.cap === 'round' || s.cap === 'square' ? s.cap : 'butt',
      join: s.join === 'round' || s.join === 'bevel' ? s.join : 'miter',
      fill,
      fillOpacity: r3(s.fillOpacity * a),
      stroke,
      strokeOpacity: r3(s.strokeOpacity * a),
      strokeWidth: r3(s.strokeWidth * scale),
    });
  };

  /** A text element: one item for its own text and one for each tspan (each tspan of the diagrams has its own x and y). */
  const text = (e: SvgNode, m: Matrix, s: Style, alpha: number): void => {
    const line = (st: Style, x: number, y: number, str: string): void => {
      if (!str.trim()) return;
      const fill = paint(st.fill, 'text');
      const stroke = st.strokeWidth > 0 ? paint(st.stroke, 'text outline') : null;
      if (!fill && !stroke) return;
      const scale = Math.sqrt(Math.abs(m[0] * m[3] - m[1] * m[2]));
      const angle = (Math.atan2(m[1], m[0]) * 180) / Math.PI;
      const weight = st.fontWeight.toLowerCase();
      push({
        kind: 'text',
        x: r3(m[0] * x + m[2] * y + m[4]),
        y: r3(m[1] * x + m[3] * y + m[5]),
        text: str.replace(/\s+/g, ' ').trim(),
        size: r3(st.fontSize * scale),
        bold: weight === 'bold' || weight === 'bolder' || parseInt(weight, 10) >= 600,
        italic: st.fontStyle === 'italic' || st.fontStyle === 'oblique',
        mono: /mono|courier|consolas|menlo/i.test(st.fontFamily),
        anchor: st.anchor === 'middle' || st.anchor === 'end' ? st.anchor : 'start',
        strokeFirst: /^\s*stroke/.test(st.paintOrder),
        angle: r3(angle),
        fill,
        fillOpacity: r3(st.fillOpacity * alpha),
        stroke,
        strokeOpacity: r3(st.strokeOpacity * alpha),
        strokeWidth: r3(st.strokeWidth * scale),
      });
    };
    const x0 = num(e.getAttribute('x'), 0);
    const y0 = num(e.getAttribute('y'), 0);
    if (!e.children.length) return line(s, x0, y0, e.textContent || '');
    for (let i = 0; i < e.children.length; i++) {
      const c = e.children[i];
      if (c.localName !== 'tspan') {
        if (c.localName !== 'title') omitted.add(`an SVG “${c.localName.replace(/[^a-zA-Z0-9-]/g, '')}” element in a text`);
        continue;
      }
      if ((c.getAttribute('display') || '').trim() === 'none') continue;
      const cs = styleOf(c, s);
      if (cs.visibility === 'hidden') continue;
      line(cs, num(c.getAttribute('x'), x0), num(c.getAttribute('y'), y0) + num(c.getAttribute('dy'), 0), c.textContent || '');
    }
  };

  walk(svg, base, ROOT_STYLE, 1);
  return { width: r3(vw), height: r3(vh), items, omitted: Array.from(omitted).sort() };
}
