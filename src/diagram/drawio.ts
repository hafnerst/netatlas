/**
 * The model as a draw.io (diagrams.net) file: one page per view (Physical,
 * Logical), drawn from the same scenes the screen and the SVG export draw,
 * as uncompressed mxGraph XML that draw.io, its desktop app and its
 * integrations (Confluence, Jira, VS Code) open and edit.
 *
 * DOM-free and deterministic: the same model gives the same bytes, whatever
 * the order of its lists. Cell ids come from the scene's references (the
 * model's ids), never from counters over the input order, and siblings are
 * written in the order of their ids.
 *
 * What a cell becomes:
 *  - a group (site, room, cloud …) and a device are containers; a device's
 *    interface rows, ports, icon, badges and the labels beside it are its
 *    children, so they move with it; a guest (VM, container) is a child of
 *    its host's box, a device a child of its group's;
 *  - a cable, a relation, a network membership, a next hop, an interconnect
 *    is an edge with the drawn route as its waypoints, fixed to the exact
 *    point where the drawing ends it (a port, a row, a box: port-accurate);
 *    its labels are edge labels;
 *  - the logical page has one layer per protocol, named as the Legend tab's
 *    protocol filter names it, so draw.io's layer panel works like the filter;
 *    the automatic connections (diagram/auto-lines.ts), when the scene draws
 *    them, are on one layer of their own, "Automatic connections".
 *
 * Untrusted text: every model value is XML-escaped (attributes and text,
 * control characters XML 1.0 forbids are replaced), labels are plain text
 * (`html=0`), and no model value reaches a `style` attribute: styles are
 * built from numbers, from colours checked to be #rrggbb, and from the
 * built-in icons. A documentation link is written only through
 * model/doc-link.ts (docsOf), as `link` on its object; a refused link never.
 */
import { ImpliedConnection, ImpliedHub, drawnImplied } from '../analysis/implied';
import { Rect } from '../layout/geometry';
import { textWidth } from '../layout/text';
import { Model } from '../model/types';
import { base64 } from '../model/base64';
import { DOC_SCHEMES, docExportHref, docUrlProblem, isAbsoluteDoc } from '../model/doc-link';
import { docsOf } from './doc-badges';
import { SWATCH_H, SWATCH_W, legendOf } from './legend';
import { exportBoxes } from './networks-box';
import { applyViewState, viewFocus } from './saved-view';
import { Session } from './session';
import { SavedView } from '../model/views';
import { themedColor } from './palette';
import { VNode, fmt, hasClass } from './scene';

/** One page of the file: a view's name and its scene (as Session.render draws it). */
export interface DrawioPage {
  /** "Physical", "Logical", or a saved view's ("Logical · OSPF core") */
  name: string;
  view: 'physical' | 'logical';
  root: VNode;
  /** the physical view's cable routes, port to port (SceneResult.routes) */
  routes?: Map<string, Array<{ x: number; y: number }>>;
  /** the page's id (default: its view) and the prefix of its cell ids (default: "p" or "l"); both unique in the file */
  id?: string;
  prefix?: string;
  /** the boxes drawn beside the diagram, as the SVG export draws them (networks-box.ts exportBoxes): the legend and the networks overview */
  boxes?: VNode[];
}

export interface DrawioInput {
  model: Model;
  pages: DrawioPage[];
  /** the application's version, written in the file's `agent` (no time stamp, nothing about the machine; `version` is draw.io's own) */
  version: string;
  /** the lines of the diagram's tooltip of a reference ("device:r1"), as the app shows them (ui/panels.ts tooltipFor) */
  tooltip?: (ref: string) => string[];
}

export interface DrawioResult {
  text: string;
  /** cells written, per page */
  cells: number[];
  /** what the scenes draw that the file doesn't hold (sorted, each once; empty when everything was written) */
  lost: string[];
  /** the names of the pages, in the file's order */
  pages: string[];
}

/** A model's file (drawioModelFile): the result, plus the saved views it holds as pages and those it can't. */
export interface DrawioModelResult extends DrawioResult {
  /** saved views written as pages */
  views: number;
  /** saved views with no page, each with why (in the model's order) */
  skipped: string[];
}

/** The MIME type of a saved file: draw.io's own (it opens a .drawio file whatever the type; this one names it). */
export const DRAWIO_MIME = 'application/vnd.jgraph.mxfile';

// ------------------------------------------------------------ light colours

/** The light theme's diagram colours (styles.css :root[data-theme="light"]), explicit: the file never depends on the app's theme. */
const C = {
  canvas: '#fbfcfd',
  text: '#1f2328',
  muted: '#5f6879',
  devFill: '#ffffff',
  devStroke: '#848d97',
  icon: '#343a40',
  groupStroke: '#868e96',
  /** --group-fill and --group-strong-fill over the canvas */
  groupFill: '#f5f6f8',
  groupStrongFill: '#f1f5f9',
  member: '#868e96',
  pill: '#ffffff',
  accent: '#1864ab',
  opaque: '#7048b6',
  warn: '#a85200',
  /** --panel and --border: the legend's box */
  panel: '#ffffff',
  border: '#d0d7de',
};

const FONT = 'Helvetica';
const MONO = 'Courier New';

/** A colour from the scene (a model's, a protocol's): its light-theme form, and only ever a #rrggbb value (never other text in a style). */
function color(v: string | undefined, fallback: string): string {
  if (!v || !/^#[0-9a-f]{3}([0-9a-f]{3})?$/i.test(v)) return fallback;
  const c = themedColor(v, 'light');
  return /^#[0-9a-f]{6}$/i.test(c) ? c.toLowerCase() : fallback;
}

/** `a` over `b` at `alpha` (both #rrggbb). */
function blend(a: string, b: string, alpha: number): string {
  const p = (s: string, i: number): number => parseInt(s.slice(1 + 2 * i, 3 + 2 * i), 16);
  let out = '#';
  for (let i = 0; i < 3; i++) out += Math.round(p(b, i) + (p(a, i) - p(b, i)) * alpha).toString(16).padStart(2, '0');
  return out;
}

/** A number for a style or a geometry. */
function num(v: string | number | undefined, fallback = 0): number {
  const n = typeof v === 'number' ? v : parseFloat(v || '');
  return isFinite(n) ? n : fallback;
}

/** A dash pattern of numbers only (or nothing). */
function dash(v: string | undefined): string {
  if (!v) return '';
  const parts = v.trim().split(/[\s,]+/).map((x) => parseFloat(x)).filter((x) => isFinite(x) && x >= 0);
  return parts.length ? 'dashed=1;fixDash=1;dashPattern=' + parts.map((x) => fmt(Math.max(x, 0.5))).join(' ') + ';' : '';
}

// ------------------------------------------------------------------ escaping

/** XML 1.0's forbidden characters (C0 controls but tab, line feed and carriage return; U+FFFE, U+FFFF; a high surrogate without its low one, a low one without its high one): each replaced by U+FFFD. */
const FORBIDDEN = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\ufffe\uffff]|[\ud800-\udbff](?![\udc00-\udfff])|(?<![\ud800-\udbff])[\udc00-\udfff]/g;

/** A value for an XML attribute (or text): every markup character escaped; line breaks kept as character references. */
export function xmlAttr(s: string): string {
  return s
    .replace(FORBIDDEN, '\ufffd')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;')
    .replace(/\n/g, '&#xa;')
    .replace(/\r/g, '&#xd;')
    .replace(/\t/g, '&#x9;')
    .replace(/\u0085/g, '&#x85;')
    .replace(/\u2028/g, '&#x2028;')
    .replace(/\u2029/g, '&#x2029;');
}

/** Text for draw.io's tooltips, which it renders as HTML: `&`, `<` and `>` escaped (its line breaks are kept). */
export function htmlText(s: string): string {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

/** An SVG of built-in shapes (the icons) as a style's image: draw.io's form without ";base64", whose ";" would end the style's value. */
function svgImage(body: string, w: number, h: number, paint: string): string {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${fmt(w)}" height="${fmt(h)}" viewBox="0 0 ${fmt(w)} ${fmt(h)}" ${paint}>${body}</svg>`;
  return 'data:image/svg+xml,' + base64(svg);
}

/** A built-in shape (an icon's path, rect …) as SVG markup: its geometry attributes only, each a number or a path. */
function shapeSvg(n: VNode): string {
  if (!/^(path|rect|circle|ellipse|line|polyline|polygon)$/.test(n.tag)) return '';
  const keep = ['d', 'x', 'y', 'width', 'height', 'rx', 'ry', 'cx', 'cy', 'r', 'x1', 'y1', 'x2', 'y2', 'points'];
  const attrs = keep
    .filter((k) => n.attrs[k] !== undefined && /^[-0-9.,\sA-Za-z]*$/.test(n.attrs[k]) && (k === 'd' || k === 'points' || /^[-0-9.]+$/.test(n.attrs[k])))
    .map((k) => `${k}="${n.attrs[k]}"`);
  return `<${n.tag} ${attrs.join(' ')}/>`;
}

// ------------------------------------------------------------ legend swatches

interface Paint {
  fill?: string;
  stroke?: string;
  sw?: number;
  dash?: string;
  cap?: string;
  join?: string;
  size?: number;
  bold?: boolean;
  mono?: boolean;
}

/** An interconnect's stroke width and dash pattern by its class (styles.css: data, signal, power). */
function icPattern(n: VNode): string {
  const [w, d] = hasClass(n, 'ic-power') ? ['3.6', '12 3 2 3'] : hasClass(n, 'ic-signal') ? ['1.4', '3 3'] : ['2.2', '7 3'];
  return `strokeWidth=${w};dashed=1;fixDash=1;dashPattern=${d};`;
}

/**
 * What the light stylesheet (styles.css) paints a legend swatch's shapes
 * with, by class: `own` are classes of the element, `anc` of it or a group
 * around it, `tag` its element. Applied in this order, a later rule over an
 * earlier one; a property a rule sets wins over the element's attribute, as
 * a stylesheet's does over a presentation attribute.
 */
const SWATCH_PAINT: Array<{ own?: string[]; anc?: string[]; tag?: string; p: Paint }> = [
  { tag: 'text', p: { fill: C.text } },
  { anc: ['icon'], p: { fill: 'none', stroke: C.icon, sw: 1.8, cap: 'round', join: 'round' } },
  { own: ['dev-box'], p: { fill: C.devFill, stroke: C.devStroke, sw: 1.3 } },
  { own: ['group-box'], p: { fill: C.groupFill, stroke: C.groupStroke, sw: 1.2 } },
  { own: ['group-box', 'group-strong'], p: { fill: C.groupStrongFill, sw: 1.6 } },
  { own: ['port'], p: { stroke: C.devFill, sw: 1.2 } },
  { own: ['port', 'trunk'], p: { stroke: C.text, sw: 2.2 } },
  { own: ['port', 'opaque-port'], p: { fill: C.opaque } },
  { own: ['port', 'dev-end'], p: { fill: C.canvas, stroke: C.text, sw: 1.4 } },
  { own: ['lport'], p: { fill: C.text, stroke: C.canvas, sw: 1 } },
  { own: ['lport', 'dev-port'], p: { fill: C.canvas, stroke: C.text, sw: 1.4 } },
  { own: ['tube-outer'], p: { fill: 'none', cap: 'butt' } },
  { own: ['tube-inner'], p: { fill: 'none', stroke: C.canvas, cap: 'butt' } },
  { own: ['rel-line'], p: { fill: 'none' } },
  { own: ['hub'], p: { fill: C.devFill, sw: 3 } },
  { own: ['net-box'], p: { fill: C.devFill, sw: 2 } },
  { own: ['member'], p: { fill: 'none', stroke: C.member, sw: 1.3 } },
  { own: ['nh-line'], p: { fill: 'none', stroke: C.member, sw: 1.3, dash: '1.5 3.5', cap: 'round' } },
  { own: ['nh-arrow'], p: { fill: C.member } },
  { own: ['lag-mark'], p: { fill: 'none', stroke: C.text, sw: 1.4 } },
  { own: ['pg-box'], p: { fill: C.pill, stroke: C.member, sw: 1 } },
  { own: ['vbar-box'], p: { fill: C.groupFill, stroke: C.devStroke, sw: 1.2 } },
  { own: ['vbar-box'], anc: ['cnet-bar'], p: { dash: '5 3' } },
  { own: ['vwire'], p: { fill: 'none', stroke: C.member, sw: 1.4, join: 'round' } },
  { own: ['vwire-uplink'], p: { sw: 2 } },
  { own: ['ic-line'], p: { fill: 'none', stroke: C.opaque, sw: 2.2, dash: '7 3' } },
  { own: ['ic-arrow'], p: { fill: C.opaque, stroke: 'none' } },
  { own: ['ic-bar'], p: { fill: C.devFill, stroke: C.opaque, sw: 2.2, dash: '7 3' } },
  // a signal or power interconnect: its pattern (styles.css)
  { own: ['ic-line', 'ic-signal'], p: { sw: 1.4, dash: '3 3' } },
  { own: ['ic-bar', 'ic-signal'], p: { sw: 1.4, dash: '3 3' } },
  { own: ['ic-line', 'ic-power'], p: { sw: 3.6, dash: '12 3 2 3' } },
  { own: ['ic-bar', 'ic-power'], p: { sw: 3.6, dash: '12 3 2 3' } },
  { anc: ['dev-badge'], tag: 'rect', p: { fill: C.pill, stroke: C.text, sw: 1 } },
  { anc: ['dev-badge', 'l3'], tag: 'rect', p: { sw: 1.6 } },
  { anc: ['dev-badge'], tag: 'text', p: { size: 8.5, bold: true, fill: C.text } },
  { anc: ['dns-chip'], tag: 'rect', p: { fill: C.pill, stroke: C.muted, sw: 1, dash: '3 2' } },
  { anc: ['dns-chip'], tag: 'text', p: { size: 9.5, mono: true, fill: C.muted } },
  { anc: ['if-entry'], tag: 'rect', p: { fill: C.pill, stroke: C.devStroke, sw: 1 } },
  { anc: ['if-entry', 'route-table'], tag: 'rect', p: { stroke: C.member, dash: '4 2' } },
  { anc: ['if-entry'], tag: 'text', p: { mono: true, fill: C.text } },
  { own: ['net-warn'], p: { fill: C.warn, size: 14, bold: true } },
  { own: ['legend-badge'], p: { size: 11, bold: true, fill: C.text } },
  { own: ['port-tag'], p: { size: 10, fill: C.text } },
];

/** Text inside an SVG image: markup characters escaped (the swatches' texts are built in, but nothing is trusted). */
function svgText(s: string): string {
  return s.replace(FORBIDDEN, '�').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

/** A legend swatch (legend.ts, SVG of built-in shapes) as SVG markup with its light paint written out: no class, no stylesheet. */
function swatchSvg(n: VNode, within: string[] = []): string {
  const own = (n.attrs['class'] || '').split(/\s+/).filter((c) => !!c);
  const anc = within.concat(own);
  if (n.tag === 'g') {
    const m = /^\s*translate\(([-0-9.]+)[ ,]+([-0-9.]+)\)(\s*scale\(([-0-9.]+)\))?\s*$/.exec(n.attrs.transform || '');
    const t = m ? ` transform="translate(${fmt(num(m[1]))} ${fmt(num(m[2]))})${m[4] ? ` scale(${fmt(num(m[4]))})` : ''}"` : '';
    return `<g${t}>${n.children.map((c) => swatchSvg(c, anc)).join('')}</g>`;
  }
  if (n.tag !== 'text' && !shapeSvg(n)) return '';
  const p: Paint = {};
  for (const r of SWATCH_PAINT) {
    if ((r.own || []).every((c) => own.indexOf(c) >= 0) && (r.anc || []).every((c) => anc.indexOf(c) >= 0) && (!r.tag || r.tag === n.tag)) Object.assign(p, r.p);
  }
  const paint = (k: string, v: string | number | undefined): string => (v === undefined || v === '' ? '' : ` ${k}="${v}"`);
  const fill = p.fill || (n.attrs.fill === 'none' ? 'none' : color(n.attrs.fill, n.tag === 'text' ? C.text : C.text));
  const stroke = p.stroke || (n.attrs.stroke === 'none' || n.attrs.stroke === undefined ? 'none' : color(n.attrs.stroke, C.text));
  const sw = p.sw !== undefined ? p.sw : n.attrs['stroke-width'] !== undefined ? num(n.attrs['stroke-width'], 1) : undefined;
  const dashes = (p.dash || n.attrs['stroke-dasharray'] || '').split(/[\s,]+/).map((x) => parseFloat(x)).filter((x) => isFinite(x) && x >= 0);
  const cap = p.cap || (/^(round|butt|square)$/.test(n.attrs['stroke-linecap'] || '') ? n.attrs['stroke-linecap'] : '');
  const common = paint('fill', fill) + paint('stroke', stroke) + paint('stroke-width', sw === undefined ? undefined : fmt(sw)) + paint('stroke-dasharray', dashes.length ? dashes.map(fmt).join(' ') : '') + paint('stroke-linecap', cap) + paint('stroke-linejoin', p.join);
  if (n.tag !== 'text') return shapeSvg(n).replace(/\/>$/, `${common}/>`);
  const a = n.attrs['text-anchor'];
  const size = p.size !== undefined ? p.size : num(n.attrs['font-size'], 12);
  return `<text x="${fmt(num(n.attrs.x))}" y="${fmt(num(n.attrs.y))}"${paint('text-anchor', a === 'middle' || a === 'end' ? a : '')} font-size="${fmt(size)}"${p.bold || n.attrs['font-weight'] === '700' ? ' font-weight="700"' : ''} font-family="${p.mono ? 'Courier New, monospace' : 'Helvetica, Arial, sans-serif'}"${paint('fill', fill)}>${svgText(n.text || '')}</text>`;
}

// ------------------------------------------------------------------- cells

interface Cell {
  id: string;
  parent: string;
  kind: 'layer' | 'vertex' | 'edge';
  /** the label (plain text) */
  value: string;
  style: string;
  /** UserObject attributes besides label (null: a plain mxCell) */
  data: Array<[string, string]> | null;
  /** a vertex's rectangle on the page (absolute) */
  abs?: Rect;
  /** an edge label's place: along the edge (-1 … 1) and its offset */
  along?: { x: number; dx: number; dy: number };
  /** an edge's route (absolute), source and target cells */
  points?: Array<{ x: number; y: number }>;
  source?: string;
  target?: string;
  /** for sorting siblings: what kind of child it is */
  rank: number;
  /** the model object it shows ("device:r1"), for documentation links and data */
  ref?: string;
}

interface TextInfo {
  lines: string[];
  rect: Rect;
  size: number;
  anchor: 'start' | 'middle' | 'end';
  bold: boolean;
  italic: boolean;
  mono: boolean;
  fill: string;
  halo: boolean;
}

/** Text classes: size, weight, family and colour as styles.css draws them (light). */
const TEXT: Array<[string, { size: number; bold?: boolean; italic?: boolean; mono?: boolean; fill?: string }]> = [
  ['dev-label', { size: 13, bold: true }],
  ['dev-sub', { size: 10.5, fill: C.muted }],
  ['group-title', { size: 13, bold: true }],
  ['group-kind', { size: 9.5, fill: C.muted }],
  ['port-label', { size: 10, fill: C.muted }],
  ['port-tag', { size: 10 }],
  ['link-label', { size: 10.5, bold: true }],
  ['member-label', { size: 10, fill: C.muted }],
  ['end-label', { size: 9.5, bold: true, mono: true }],
  ['lag-label', { size: 9.5, bold: true, mono: true }],
  ['net-label', { size: 12, bold: true }],
  ['net-sub', { size: 10, fill: C.muted }],
  ['pill-text', { size: 10, bold: true }],
  ['hub-glyph', { size: 11, bold: true }],
  ['ic-label', { size: 10.5, bold: true, fill: C.opaque }],
  ['ic-bar-label', { size: 11, bold: true }],
  ['vbar-title', { size: 10, bold: true }],
  ['vlane-title', { size: 10, italic: true }],
  ['pg-name', { size: 9.5 }],
  ['pg-sub', { size: 9.5, fill: C.muted }],
  ['if-name', { size: 10, bold: true, mono: true }],
  ['if-lines', { size: 10, mono: true }],
  // the legend and the networks overview beside the diagram (legend.ts, networks-box.ts)
  ['lg-heading', { size: 13, bold: true }],
  ['nw-name', { size: 12, bold: true }],
  ['nw-sub', { size: 11, fill: C.muted }],
  ['lg-title', { size: 11, fill: C.muted }],
  ['lg-label', { size: 12 }],
];

function textInfo(n: VNode, within = ''): TextInfo | null {
  const cls = (n.attrs['class'] || '') + ' ' + within;
  const has = (c: string): boolean => (' ' + cls + ' ').indexOf(' ' + c + ' ') >= 0;
  const def = (TEXT.find(([c]) => has(c)) || ['', { size: has('dns-chip') ? 9.5 : has('dev-badge') ? 8.5 : has('ic-role') ? 9.5 : 12, bold: has('dev-badge') || has('ic-role'), mono: has('dns-chip') || has('if-entry') || has('if-chip'), fill: has('dns-chip') || has('if-chip') ? C.muted : undefined }])[1];
  const size = num(n.attrs['font-size'], def.size);
  // its lines: the text, or its tspans (one line per distinct y)
  const lines: Array<{ y: number; text: string }> = [];
  const x0 = num(n.attrs.x);
  let y = num(n.attrs.y);
  if (n.text !== undefined && n.text !== '') lines.push({ y, text: n.text });
  for (const t of n.children) {
    if (t.tag !== 'tspan') continue;
    const s = t.text || '';
    if (t.attrs.y !== undefined) y = num(t.attrs.y);
    else if (t.attrs.dy !== undefined) y += num(t.attrs.dy);
    const last = lines[lines.length - 1];
    if (last && last.y === y) last.text += s;
    else lines.push({ y, text: s });
  }
  const shown = lines.filter((l) => l.text.trim() !== '');
  if (!shown.length) return null;
  const mono = !!def.mono;
  const width = (s: string): number => (mono ? s.length * size * 0.6 : textWidth(s, size));
  const w = Math.max(...shown.map((l) => width(l.text))) + 4;
  const top = shown[0].y - size * 0.85;
  const h = shown[shown.length - 1].y - shown[0].y + size * 1.2;
  const a = n.attrs['text-anchor'];
  const anchor = a === 'middle' ? 'middle' : a === 'end' ? 'end' : 'start';
  const left = anchor === 'middle' ? x0 - w / 2 : anchor === 'end' ? x0 - w + 2 : x0 - 2;
  return { lines: shown.map((l) => l.text), rect: { x: left, y: top, w, h }, size, anchor, bold: !!def.bold, italic: !!def.italic, mono, fill: color(n.attrs.fill, def.fill || C.text), halo: has('halo') };
}

/** The font part of a style for a text. */
function fontStyle(t: TextInfo): string {
  const align = t.anchor === 'middle' ? 'center' : t.anchor === 'end' ? 'right' : 'left';
  return `align=${align};fontSize=${fmt(t.size)};fontColor=${t.fill};fontStyle=${(t.bold ? 1 : 0) + (t.italic ? 2 : 0)};fontFamily=${t.mono ? MONO : FONT};`;
}

/** The label of a box placed where the scene draws it: the text's offset inside the box as spacing. */
function labelIn(t: TextInfo, box: Rect): string {
  const align = t.anchor === 'middle' ? 'center' : t.anchor === 'end' ? 'right' : 'left';
  const left = align === 'left' ? `spacingLeft=${fmt(Math.max(0, t.rect.x - box.x))};` : align === 'right' ? `spacingRight=${fmt(Math.max(0, box.x + box.w - t.rect.x - t.rect.w))};` : '';
  return `verticalAlign=top;spacing=0;spacingTop=${fmt(Math.max(0, t.rect.y - box.y))};${left}${fontStyle(t)}`;
}

function rectOf(n: VNode): Rect | null {
  if (n.tag === 'rect') return { x: num(n.attrs.x), y: num(n.attrs.y), w: num(n.attrs.width), h: num(n.attrs.height) };
  if (n.tag === 'circle') {
    const r = num(n.attrs.r);
    return { x: num(n.attrs.cx) - r, y: num(n.attrs.cy) - r, w: 2 * r, h: 2 * r };
  }
  if (n.tag === 'path') {
    const p = pathPoints(n.attrs.d);
    if (!p.length) return null;
    const xs = p.map((q) => q.x);
    const ys = p.map((q) => q.y);
    return { x: Math.min(...xs), y: Math.min(...ys), w: Math.max(...xs) - Math.min(...xs), h: Math.max(...ys) - Math.min(...ys) };
  }
  return null;
}

/** The stretches of a line outside the boxes, cut at their edges. */
function outsideOf(pts: ReadonlyArray<{ x: number; y: number }>, boxes: readonly Rect[]): Array<Array<{ x: number; y: number }>> {
  const out: Array<Array<{ x: number; y: number }>> = [];
  let now: Array<{ x: number; y: number }> = [];
  const inside = (p: { x: number; y: number }): boolean => boxes.some((b) => p.x > b.x + 0.01 && p.x < b.x + b.w - 0.01 && p.y > b.y + 0.01 && p.y < b.y + b.h - 0.01);
  for (let i = 1; i < pts.length; i++) {
    const [a, b] = [pts[i - 1], pts[i]];
    // where the segment crosses an edge of a box
    const cuts = [0, 1];
    for (const r of boxes) {
      if (b.x !== a.x) cuts.push((r.x - a.x) / (b.x - a.x), (r.x + r.w - a.x) / (b.x - a.x));
      if (b.y !== a.y) cuts.push((r.y - a.y) / (b.y - a.y), (r.y + r.h - a.y) / (b.y - a.y));
    }
    const ts = cuts.filter((t) => t >= 0 && t <= 1).sort((x, y) => x - y);
    const at = (t: number): { x: number; y: number } => ({ x: a.x + t * (b.x - a.x), y: a.y + t * (b.y - a.y) });
    let from = 0;
    for (let k = 1; k < ts.length; k++) {
      if (ts[k] - ts[k - 1] < 1e-6) continue;
      if (inside(at((ts[k] + ts[k - 1]) / 2))) {
        if (ts[k - 1] > from) {
          if (!now.length) now.push(at(from));
          now.push(at(ts[k - 1]));
        }
        if (now.length > 1) out.push(now);
        now = [];
        from = ts[k];
      }
    }
    if (from < 1) {
      if (!now.length) now.push(at(from));
      now.push(at(1));
    }
  }
  if (now.length > 1) out.push(now);
  return out;
}

/** The points of a path of straight segments (M, L, H, V, Z; absolute). */
export function pathPoints(d: string | undefined): Array<{ x: number; y: number }> {
  const out: Array<{ x: number; y: number }> = [];
  if (!d) return out;
  const re = /([MLHVZmlhvz])([^MLHVZmlhvz]*)/g;
  let m: RegExpExecArray | null;
  let cur = { x: 0, y: 0 };
  while ((m = re.exec(d))) {
    const v = m[2].trim().split(/[\s,]+/).filter((x) => x).map(Number);
    const c = m[1];
    if (c === 'M' || c === 'L') for (let i = 0; i + 1 < v.length; i += 2) out.push((cur = { x: v[i], y: v[i + 1] }));
    else if (c === 'H') for (const x of v) out.push((cur = { x, y: cur.y }));
    else if (c === 'V') for (const y of v) out.push((cur = { x: cur.x, y }));
  }
  return out.filter((p) => isFinite(p.x) && isFinite(p.y));
}

function contains(outer: Rect, inner: Rect, slack = 0.5): boolean {
  return inner.x >= outer.x - slack && inner.y >= outer.y - slack && inner.x + inner.w <= outer.x + outer.w + slack && inner.y + inner.h <= outer.y + outer.h + slack;
}

function area(r: Rect): number {
  return r.w * r.h;
}

/** Where a point lies along a polyline (0 … 1) and its offset from that place. */
function placeAlong(pts: Array<{ x: number; y: number }>, c: { x: number; y: number }): { x: number; dx: number; dy: number } {
  let total = 0;
  const lens: number[] = [];
  for (let i = 1; i < pts.length; i++) {
    const l = Math.hypot(pts[i].x - pts[i - 1].x, pts[i].y - pts[i - 1].y);
    lens.push(l);
    total += l;
  }
  if (!(total > 0)) return { x: 0, dx: c.x - (pts[0] ? pts[0].x : 0), dy: c.y - (pts[0] ? pts[0].y : 0) };
  let best = { d: Infinity, at: 0, px: 0, py: 0 };
  let run = 0;
  for (let i = 1; i < pts.length; i++) {
    const a = pts[i - 1];
    const b = pts[i];
    const l = lens[i - 1];
    const t = l > 0 ? Math.max(0, Math.min(1, ((c.x - a.x) * (b.x - a.x) + (c.y - a.y) * (b.y - a.y)) / (l * l))) : 0;
    const px = a.x + (b.x - a.x) * t;
    const py = a.y + (b.y - a.y) * t;
    const d = Math.hypot(c.x - px, c.y - py);
    if (d < best.d - 1e-9) best = { d, at: run + l * t, px, py };
    run += l;
  }
  return { x: Math.round(((2 * best.at) / total - 1) * 1000) / 1000, dx: c.x - best.px, dy: c.y - best.py };
}

function distToPolyline(pts: Array<{ x: number; y: number }>, c: { x: number; y: number }): number {
  const p = placeAlong(pts, c);
  return Math.hypot(p.dx, p.dy);
}

/** The device a scene reference belongs to ("iface:r1:ge0" → "r1"; "vswitch:h1:vs0" → "h1"). */
function ownerDevice(ref: string): string | null {
  const m = /^(?:device|iface|vswitch|cnet|portgroup|route):([^:]+)/.exec(ref);
  return m ? m[1] : null;
}

/** What a cable's or an interconnect's group holds besides its parts: its line, the arrowhead, the wide hit area, the invisible track. */
const LINE_PARTS = ['cable-line', 'cable-arrow', 'ic-line', 'ic-arrow', 'hit', 'ic-track'];

/** What an automatic connection's group holds (diagram/auto-lines.ts). */
const AUTO_PARTS = ['hit', 'auto-line', 'auto-arrow', 'auto-node', 'auto-count'];

const RANK = { group: 0, node: 1, row: 2, port: 3, deco: 4, text: 5, edge: 6, label: 7, doc: 8 };

// ------------------------------------------------------------------- a page

class PageWriter {
  readonly cells = new Map<string, Cell>();
  /** the object cell of a reference ("device:r1" → its box) */
  private readonly main = new Map<string, Cell>();
  /** the edges of a reference (a network's memberships share theirs) */
  private readonly edges = new Map<string, Cell[]>();
  /** cells an edge may end at, with their priority (a port before a row before a box) */
  private readonly terminals: Array<{ cell: Cell; prio: number }> = [];
  private readonly layerOf = new Map<string, string>();
  readonly lost = new Set<string>();
  private readonly p: string;

  constructor(private readonly input: DrawioInput, private readonly page: DrawioPage) {
    this.p = page.prefix || (page.view === 'physical' ? 'p' : 'l');
  }

  private add(c: Cell): Cell {
    let id = c.id;
    for (let i = 2; this.cells.has(id); i++) id = c.id + '#' + i;
    c.id = id;
    this.cells.set(id, c);
    return c;
  }

  private layer(key: string, name: string, first = false): string {
    const id = first ? '1' : `${this.p}:layer:${key}`;
    if (!this.cells.has(id)) this.add({ id, parent: '0', kind: 'layer', value: name, style: '', data: null, rank: this.layerOf.size });
    this.layerOf.set(key, id);
    return id;
  }

  /** Model data shown by draw.io's Edit Data, for an object. */
  /** What the automatic lines of the page stand for, by the line's ref: one connection, or a gathered line's. */
  private implied(): Map<string, { connections: ImpliedConnection[]; hub?: ImpliedHub }> {
    if (!this.impliedByRef) {
      this.impliedByRef = new Map();
      const d = drawnImplied(this.input.model);
      for (const c of d.lines) this.impliedByRef.set(c.id, { connections: [c] });
      for (const h of d.hubs) this.impliedByRef.set(h.id, { connections: h.members, hub: h });
    }
    return this.impliedByRef;
  }
  private impliedByRef: Map<string, { connections: ImpliedConnection[]; hub?: ImpliedHub }> | null = null;

  private dataOf(ref: string, extra: string[] = []): Array<[string, string]> {
    const m = this.input.model;
    const ix = m.index;
    const [kind, id] = [ref.slice(0, ref.indexOf(':')), ref.slice(ref.indexOf(':') + 1)];
    const out: Array<[string, string]> = [['netatlas_ref', ref]];
    const put = (k: string, v: string | number | undefined): void => {
      if (v !== undefined && v !== '') out.push([k, String(v)]);
    };
    if (kind === 'device') {
      const d = ix.devices.get(id);
      if (d) {
        put('type', d.type + (d.unmanaged ? ' (unmanaged)' : d.layer3 ? ' (layer 3)' : ''));
        put('kind', d.kindLabel || d.kind);
        put('role', d.role);
        put('group', d.group);
        put('host', d.host);
        put('addresses', d.interfaces.concat(d.logical).flatMap((i) => i.addresses).join(', '));
      }
    } else if (kind === 'iface') {
      const i = ix.interfaces.get(id);
      if (i) {
        put('interface', i.id);
        put('kind', i.type);
        put('addresses', i.addresses.join(', '));
        put('vrf', i.vrf);
        put('mac', i.mac);
      }
    } else if (kind === 'link') {
      const l = ix.links.get(id);
      if (l) {
        put('a', l.a.device + (l.a.iface ? ':' + l.a.iface : ''));
        put('b', l.b.device + (l.b.iface ? ':' + l.b.iface : ''));
        put('medium', l.medium);
        put('speed', l.speed);
        put('cable', l.cable);
      }
    } else if (kind === 'network') {
      const n = ix.networks.get(id);
      if (n) {
        put('cidr', n.cidr);
        put('vlan', n.vlan);
      }
    } else if (kind === 'relation' || kind === 'hub') {
      const r = ix.relations.get(id);
      if (r) {
        put('protocol', r.protocol);
        put('category', r.category);
        put('over', r.over.join(', '));
      }
    } else if (kind === 'group') {
      const g = ix.groups.get(id);
      if (g) {
        put('kind', g.kind);
        put('parent', g.parent);
      }
    } else if (kind === 'interconnect') {
      const ic = ix.interconnects.get(id);
      if (ic) {
        put('technology', ic.technology.name + (ic.technology.version ? ' ' + ic.technology.version : ''));
        put('topology', ic.topology);
      }
    }
    const auto = kind === 'auto' || kind === 'auto-hub' ? this.implied().get(ref) : undefined;
    if (auto) {
      const c = auto.connections;
      put('client', c.length === 1 ? c[0].client : auto.hub && auto.hub.direction === 'out' ? auto.hub.hub : undefined);
      put('server', c.length === 1 ? c[0].server : auto.hub && auto.hub.direction === 'in' ? auto.hub.hub : undefined);
      put('port', Array.from(new Set(c.map((x) => `${x.transport.toUpperCase()} ${x.ports.join(', ')}`))).sort().join('; '));
      // (every sender's setting would be a list of thousands: a gathered line says how many)
      put('source', c.length === 1 ? c[0].sources.map((x) => x.text).join('; ') : `${c.length} connections`);
      if (c.every((x) => x.run === 'none')) put('simulated', 'no');
    }
    let tip = this.input.tooltip ? this.input.tooltip(ref === 'hub:' + id ? 'relation:' + id : ref) : [];
    // a relation's free attributes (where a key or a community may be written) stay out of the file, as they stay out of the pictures
    const rel = kind === 'relation' || kind === 'hub' ? ix.relations.get(id) : undefined;
    if (rel) {
      const attrLines = new Set(rel.attrs.map(([k, v]) => `${k}: ${v}`));
      tip = tip.filter((l) => !attrLines.has(l));
    }
    if (auto && !tip.length) tip = ['Automatic connection, from settings and services'].concat(out.slice(1).map(([k, v]) => `${k}: ${v}`));
    const lines = tip.concat(extra).filter((l) => !!l);
    if (lines.length) out.push(['tooltip', lines.join('\n')]);
    const tags: string[] = [];
    if (kind === 'network') {
      const n = ix.networks.get(id);
      if (n && n.vlan !== undefined) tags.push('vlan' + n.vlan);
    }
    if (kind === 'relation' || kind === 'hub') {
      const r = ix.relations.get(id);
      if (r) tags.push(r.category, ('proto-' + r.protocol).replace(/[^A-Za-z0-9_.-]/g, '_'));
    }
    if (tags.length) out.push(['tags', tags.join(' ')]);
    return out;
  }

  // ---------------------------------------------------------------- vertices

  private vertex(id: string, ref: string | undefined, abs: Rect, style: string, value: string, rank: number, data: Array<[string, string]> | null, parent = ''): Cell {
    return this.add({ id: `${this.p}:${id}`, parent, kind: 'vertex', value, style, data, abs, rank, ref });
  }

  private textCell(owner: Cell | null, t: TextInfo, key: string, ref?: string): Cell {
    const style = `text;html=0;whiteSpace=nowrap;resizable=0;connectable=0;verticalAlign=top;spacing=0;${fontStyle(t)}${t.halo ? `labelBackgroundColor=${C.canvas};` : ''}`;
    return this.vertex(`text:${key}`, ref, t.rect, style, t.lines.join('\n'), RANK.text, null, owner ? owner.id : this.layerOf.get('main') || '1');
  }

  private group(n: VNode): void {
    const ref = n.attrs['data-ref'] || '';
    const box = n.children.find((c) => hasClass(c, 'group-box'));
    const r = box ? rectOf(box) : null;
    if (!r) return;
    const strong = hasClass(n, 'group-strong');
    const style = `rounded=1;absoluteArcSize=1;arcSize=24;whiteSpace=nowrap;html=0;container=1;collapsible=0;recursiveResize=0;fillColor=${strong ? C.groupStrongFill : C.groupFill};strokeColor=${C.groupStroke};strokeWidth=${strong ? 1.6 : 1.2};${dash(box && box.attrs['stroke-dasharray'])}`;
    const c = this.vertex(ref, ref, r, style, '', RANK.group, this.dataOf(ref));
    this.main.set(ref, c);
  }

  private icon(owner: Cell, n: VNode, key: string): void {
    const m = /translate\(([-0-9.]+)[ ,]+([-0-9.]+)\)\s*scale\(([-0-9.]+)\)/.exec(n.attrs.transform || '');
    if (!m) return;
    const s = num(m[3], 1);
    const body = n.children.map(shapeSvg).join('');
    const img = svgImage(body, 24, 24, `fill="none" stroke="${C.icon}" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"`);
    this.vertex(`icon:${key}`, undefined, { x: num(m[1]), y: num(m[2]), w: 24 * s, h: 24 * s }, `shape=image;html=0;imageAspect=0;aspect=fixed;resizable=0;connectable=0;image=${img};`, '', RANK.deco, null, owner.id);
  }

  private badge(owner: Cell, n: VNode, key: string): void {
    const r = rectOf(n.children.find((c) => c.tag === 'rect') || n);
    const t = n.children.find((c) => c.tag === 'text');
    if (!r || !t) return;
    const ti = textInfo(t, 'dev-badge');
    const title = n.children.find((c) => c.tag === 'title');
    this.vertex(`badge:${key}`, undefined, r, `rounded=1;absoluteArcSize=1;arcSize=6;html=0;resizable=0;connectable=0;fillColor=${C.pill};strokeColor=${C.text};strokeWidth=${hasClass(n, 'l3') ? 1.6 : 1};align=center;verticalAlign=middle;spacing=0;fontSize=8.5;fontStyle=1;fontColor=${C.text};fontFamily=${FONT};`, ti ? ti.lines.join(' ') : '', RANK.deco, title && title.text ? [['tooltip', title.text]] : null, owner.id);
  }

  private device(n: VNode): void {
    const ref = n.attrs['data-ref'] || '';
    const box = n.children.find((c) => hasClass(c, 'dev-box'));
    const r = box ? rectOf(box) : null;
    if (!r) return;
    const label = n.children.find((c) => hasClass(c, 'dev-label'));
    const li = label ? textInfo(label) : null;
    const title = n.children.find((c) => c.tag === 'title');
    const style = `rounded=1;absoluteArcSize=1;arcSize=16;html=0;whiteSpace=nowrap;container=1;collapsible=0;recursiveResize=0;fillColor=${C.devFill};strokeColor=${C.devStroke};strokeWidth=1.3;${li ? labelIn(li, r) : ''}`;
    const c = this.vertex(ref, ref, r, style, li ? li.lines.join('\n') : '', RANK.node, this.dataOf(ref, title && title.text ? [title.text] : []));
    this.main.set(ref, c);
    this.terminals.push({ cell: c, prio: 3 });
    for (const ch of n.children) {
      if (ch === box || ch === label || ch.tag === 'title') continue;
      if (hasClass(ch, 'icon')) this.icon(c, ch, ref);
      else if (hasClass(ch, 'dev-badge')) this.badge(c, ch, ref + ':' + (ch.attrs['class'] || ''));
      else if (ch.tag === 'text') {
        const t = textInfo(ch);
        if (t) this.textCell(c, t, ref + ':' + (ch.attrs['class'] || ''));
      } else this.lost.add('a part of a device box (' + (ch.attrs['class'] || ch.tag) + ')');
    }
  }

  private network(n: VNode): void {
    const ref = n.attrs['data-ref'] || '';
    const box = n.children.find((c) => hasClass(c, 'net-box'));
    const r = box ? rectOf(box) : null;
    if (!box || !r) return;
    const tint = n.children.find((c) => hasClass(c, 'net-tint'));
    const stroke = color(box.attrs.stroke, '#1c7ed6');
    const fill = tint ? blend(color(tint.attrs.fill, stroke), C.devFill, 0.1) : C.devFill;
    const label = n.children.find((c) => hasClass(c, 'net-label'));
    const li = label ? textInfo(label) : null;
    const style = `rounded=1;arcSize=50;html=0;whiteSpace=nowrap;container=1;collapsible=0;fillColor=${fill};strokeColor=${stroke};strokeWidth=2;${hasClass(n, 'cnet-net') ? 'dashed=1;fixDash=1;dashPattern=7 4;' : ''}${li ? labelIn(li, r) : ''}`;
    const c = this.vertex(ref, ref, r, style, li ? li.lines.join('\n') : '', RANK.node, this.dataOf(ref));
    this.main.set(ref, c);
    this.terminals.push({ cell: c, prio: 3 });
    for (const ch of n.children) {
      if (ch === box || ch === tint || ch === label) continue;
      const t = ch.tag === 'text' ? textInfo(ch) : null;
      if (t) this.textCell(c, t, ref + ':' + (ch.attrs['class'] || ''));
    }
  }

  /** A box with its text (a bus's bar, a vSwitch's bar, a port group): its first rect and its texts. */
  private boxNode(n: VNode, ref: string, owner: Cell | null, style: string, rank: number, data: boolean): Cell | null {
    const shape = n.children.find((c) => c.tag === 'rect');
    const r = shape ? rectOf(shape) : null;
    if (!r) return null;
    const texts = n.children.filter((c) => c.tag === 'text').map((t) => textInfo(t)).filter((t): t is TextInfo => !!t);
    const first = texts[0];
    const title = n.children.find((c) => c.tag === 'title');
    const c = this.vertex(ref + ':box', ref, r, style + (first ? labelIn(first, r) : ''), texts.map((t) => t.lines.join('\n')).join('\n'), rank, data ? this.dataOf(ref, title && title.text ? [title.text] : []) : title && title.text ? [['tooltip', title.text]] : null, owner ? owner.id : '');
    this.terminals.push({ cell: c, prio: 2 });
    return c;
  }

  /** An interface row, a chip, a route table, a DNS name: a child of its device. */
  private row(n: VNode): void {
    const ref = n.attrs['data-ref'] || (n.children.find((c) => !!c.attrs['data-ref']) || n).attrs['data-ref'] || '';
    const dev = ownerDevice(ref);
    const shape = n.children.find((c) => c.tag === 'rect');
    const r = shape ? rectOf(shape) : null;
    // (a collapsed group's box lists the interfaces of the devices it hides: the box is their owner)
    const owner = (dev ? this.main.get('device:' + dev) : undefined) || (r ? this.containerOf(r) : null);
    if (!r || !owner) {
      this.lost.add('an interface entry without its device');
      return;
    }
    const texts = n.children.filter((c) => c.tag === 'text').map((t) => textInfo(t, n.attrs['class'] || '')).filter((t): t is TextInfo => !!t);
    const lines = texts.flatMap((t) => t.lines);
    const framed = !hasClass(n, 'dev-addr');
    const accent = hasClass(n, 'kind-virtual') || hasClass(n, 'kind-tunnel') || hasClass(n, 'loop-chip');
    const stroke = hasClass(n, 'dns-chip') ? C.muted : hasClass(n, 'route-table') ? C.member : accent ? C.accent : C.devStroke;
    const dashed = hasClass(n, 'dns-chip') ? '3 2' : hasClass(n, 'route-table') ? '4 2' : hasClass(n, 'kind-tunnel') ? '5 2' : hasClass(n, 'phys-entry') ? '1.5 2' : hasClass(n, 'port-chip') ? '2 2' : '';
    const first = texts[0];
    // a one-line chip (a DNS name) is centred in its box; a row starts where the scene writes its first line
    const fontPart = !first ? `fontSize=10;fontFamily=${MONO};` : lines.length === 1 && r.h < 2 * first.size ? `verticalAlign=middle;spacing=0;${fontStyle({ ...first, bold: false })}` : labelIn({ ...first, bold: false }, r);
    const style = `rounded=1;absoluteArcSize=1;arcSize=${fmt(2 * num(shape && shape.attrs.rx, 4))};html=0;whiteSpace=nowrap;resizable=0;fillColor=${framed ? C.pill : 'none'};strokeColor=${framed ? stroke : 'none'};strokeWidth=${hasClass(n, 'kind-virtual') ? 1.8 : 1};${dash(dashed)}${fontPart}`;
    const isIface = /^iface:/.test(ref);
    const c = this.vertex(`row:${ref}:${n.attrs['class'] || ''}`, isIface ? ref : undefined, r, style, lines.join('\n'), RANK.row, isIface ? this.dataOf(ref) : null, owner.id);
    this.terminals.push({ cell: c, prio: 1 });
  }

  /** A port square, a logical port, a LAG's mark, an opaque port's diamond: a child of its device. */
  private port(n: VNode): void {
    const ref = n.attrs['data-ref'] || '';
    const dev = ownerDevice(ref);
    const owner = dev ? this.main.get('device:' + dev) : undefined;
    const r = rectOf(n);
    if (!r || !owner) {
      this.lost.add('a port without its device');
      return;
    }
    let style: string;
    if (hasClass(n, 'opaque-port')) style = `rhombus;html=0;resizable=0;fillColor=${C.opaque};strokeColor=${C.devFill};`;
    else if (hasClass(n, 'lag-mark')) style = `rounded=1;arcSize=50;html=0;resizable=0;fillColor=none;strokeColor=${C.text};strokeWidth=1.4;`;
    else if (hasClass(n, 'lport')) style = hasClass(n, 'dev-port') ? `html=0;resizable=0;fillColor=${C.canvas};strokeColor=${C.text};strokeWidth=1.4;` : `html=0;resizable=0;fillColor=${C.text};strokeColor=${C.canvas};strokeWidth=1;`;
    else if (hasClass(n, 'dev-end')) style = `html=0;resizable=0;fillColor=${C.canvas};strokeColor=${C.text};strokeWidth=1.4;`;
    else style = `rounded=1;absoluteArcSize=1;arcSize=3;html=0;resizable=0;fillColor=${color(n.attrs.fill, C.text)};strokeColor=${hasClass(n, 'trunk') ? C.text : C.devFill};strokeWidth=${hasClass(n, 'trunk') ? 2.2 : 1.2};`;
    const c = this.vertex(`port:${ref}:${n.attrs['class'] || ''}`, ref, r, style, '', RANK.port, this.dataOf(ref), owner.id);
    this.terminals.push({ cell: c, prio: 0 });
  }

  // ------------------------------------------------------------------- edges

  private edge(key: string, ref: string, pts: Array<{ x: number; y: number }>, style: string, layer: string, data: boolean, arrowAt?: { x: number; y: number }): Cell | null {
    if (pts.length < 2) return null;
    let s = `html=0;rounded=0;edgeStyle=none;endArrow=none;startArrow=none;${style}`;
    if (arrowAt) {
      const toEnd = Math.hypot(arrowAt.x - pts[pts.length - 1].x, arrowAt.y - pts[pts.length - 1].y) <= Math.hypot(arrowAt.x - pts[0].x, arrowAt.y - pts[0].y);
      s = s.replace(toEnd ? 'endArrow=none;' : 'startArrow=none;', toEnd ? 'endArrow=block;endFill=1;' : 'startArrow=block;startFill=1;');
    }
    const c = this.add({ id: `${this.p}:${key}`, parent: this.layerOf.get(layer) || '1', kind: 'edge', value: '', style: s, data: data && ref ? this.dataOf(ref) : null, points: pts, rank: RANK.edge, ref });
    if (ref) {
      const list = this.edges.get(ref) || [];
      list.push(c);
      this.edges.set(ref, list);
      if (!this.main.has(ref)) this.main.set(ref, c);
    }
    return c;
  }

  /** The cell an end of an edge lies on: the smallest port, row or box that holds the point. */
  private terminalAt(p: { x: number; y: number }, not?: string): Cell | undefined {
    let best: { cell: Cell; prio: number } | undefined;
    for (const t of this.terminals) {
      const r = t.cell.abs as Rect;
      if (t.cell.id === not || !contains({ x: r.x - 1.5, y: r.y - 1.5, w: r.w + 3, h: r.h + 3 }, { x: p.x, y: p.y, w: 0, h: 0 }, 0)) continue;
      if (!best || t.prio < best.prio || (t.prio === best.prio && (area(r) < area(best.cell.abs as Rect) || (area(r) === area(best.cell.abs as Rect) && t.cell.id < best.cell.id)))) best = t;
    }
    return best ? best.cell : undefined;
  }

  private connect(e: Cell, startFrom?: Cell): void {
    const pts = e.points as Array<{ x: number; y: number }>;
    const a = pts[0];
    const b = pts[pts.length - 1];
    const s = startFrom || this.terminalAt(a);
    const t = this.terminalAt(b, s ? s.id : undefined);
    const fix = (cell: Cell | undefined, p: { x: number; y: number }, side: 'exit' | 'entry'): string => {
      if (!cell) return '';
      const r = cell.abs as Rect;
      const fx = r.w > 0 ? Math.max(0, Math.min(1, (p.x - r.x) / r.w)) : 0.5;
      const fy = r.h > 0 ? Math.max(0, Math.min(1, (p.y - r.y) / r.h)) : 0.5;
      return `${side}X=${Math.round(fx * 1000) / 1000};${side}Y=${Math.round(fy * 1000) / 1000};${side}Dx=0;${side}Dy=0;${side}Perimeter=0;`;
    };
    if (s) e.source = s.id;
    if (t) e.target = t.id;
    e.style += fix(s, a, 'exit') + fix(t, b, 'entry');
  }

  private lineOf(n: VNode, cls: string): VNode | undefined {
    return n.children.find((c) => hasClass(c, cls));
  }

  private strokeStyle(line: VNode, fallback: string, width: number): string {
    return `strokeColor=${color(line.attrs.stroke, fallback)};strokeWidth=${fmt(num(line.attrs['stroke-width'], width))};${dash(line.attrs['stroke-dasharray'])}`;
  }

  private cable(n: VNode): void {
    const ref = n.attrs['data-ref'] || '';
    const line = this.lineOf(n, 'cable-line');
    if (!line) return;
    const id = ref.slice(5);
    const route = this.page.routes && this.page.routes.get(id);
    const pts = route && route.length >= 2 ? route.map((p) => ({ x: p.x, y: p.y })) : pathPoints(line.attrs.d);
    const arrow = this.lineOf(n, 'cable-arrow');
    const e = this.edge(ref, ref, pts, this.strokeStyle(line, C.text, 2) + 'endSize=10;', 'cables', true, arrow ? pathPoints(arrow.attrs.d)[0] : undefined);
    if (!e) return;
    this.connect(e);
    this.cableParts(n, e, ref, 'cables');
  }

  /**
   * A cable's passive parts as the screen draws them (diagram/cable-parts.ts drawParts, the same scene): each stretch
   * in its medium as a line over the cable's own, each converter or adapter as a boxed label on the cable ("⇄ mc-a")
   * and each connector as a tick across it. The marks are the cable's children, so they move with it; each part has
   * its own tooltip. Marks the screen left out (no room on the cable) are left out here too. Anything else drawn in
   * the line's group that the writer does not know is named in the export's message (`lost`), never dropped silently.
   */
  private cableParts(n: VNode, owner: Cell, ref: string, layer: string): void {
    const pts = owner.points as Array<{ x: number; y: number }>;
    const tipOf = (g: VNode): Array<[string, string]> => {
      const t = g.children.find((c) => c.tag === 'title');
      return t && t.text ? [['netatlas_ref', ref], ['tooltip', t.text]] : [['netatlas_ref', ref]];
    };
    for (const g of n.children) {
      const part = g.attrs['data-part'] || '';
      if (hasClass(g, 'part-stretch')) {
        const line = this.lineOf(g, 'part-line');
        if (!line) continue;
        const e = this.edge(`${ref}:part:${part}`, '', pathPoints(line.attrs.d), this.strokeStyle(line, C.text, 2), layer, false);
        if (e) e.data = tipOf(g);
      } else if (hasClass(g, 'part-pill')) {
        const box = g.children.find((c) => hasClass(c, 'part-box'));
        const r = box ? rectOf(box) : null;
        const t = g.children.find((c) => hasClass(c, 'part-text'));
        if (!r || !t) continue;
        const centre = { x: r.x + r.w / 2, y: r.y + r.h / 2 };
        this.add({ id: `${owner.id}:part:${part}`, parent: owner.id, kind: 'vertex', value: t.text || '', style: `text;html=0;whiteSpace=nowrap;resizable=0;connectable=0;align=center;verticalAlign=middle;fontSize=9;fontColor=${C.text};fontFamily=${FONT};labelBorderColor=${C.text};labelBackgroundColor=${C.pill};spacing=1;spacingLeft=3;spacingRight=3;`, data: tipOf(g), along: placeAlong(pts, centre), abs: r, rank: RANK.label });
      } else if (hasClass(g, 'part-tag')) {
        // a labelled connector's or segment's label: a small text beside the cable, with the panel colour behind it
        const box = g.children.find((c) => hasClass(c, 'part-tag-box'));
        const r = box ? rectOf(box) : null;
        const t = g.children.find((c) => hasClass(c, 'part-tag-text'));
        if (!r || !t) continue;
        const centre = { x: r.x + r.w / 2, y: r.y + r.h / 2 };
        this.add({ id: `${owner.id}:part:${part}:tag`, parent: owner.id, kind: 'vertex', value: t.text || '', style: `text;html=0;whiteSpace=nowrap;resizable=0;connectable=0;align=center;verticalAlign=middle;fontSize=9;fontColor=${C.text};fontFamily=${FONT};labelBackgroundColor=${C.pill};spacing=1;spacingLeft=2;spacingRight=2;`, data: tipOf(g), along: placeAlong(pts, centre), abs: r, rank: RANK.label });
      } else if (hasClass(g, 'part-connector')) {
        const tick = this.lineOf(g, 'part-tick');
        const tp = tick ? pathPoints(tick.attrs.d) : [];
        if (tp.length < 2) continue;
        const centre = { x: (tp[0].x + tp[1].x) / 2, y: (tp[0].y + tp[1].y) / 2 };
        // a bar across the cable: an upright heavy bar on a level stretch, a level one on an upright stretch (draw.io
        // does not turn an edge's label, and it leaves a lone "|" out)
        const across = Math.abs(tp[1].y - tp[0].y) >= Math.abs(tp[1].x - tp[0].x) ? '\u2503' : '\u2501';
        const r = { x: centre.x - 7, y: centre.y - 7, w: 14, h: 14 };
        this.add({ id: `${owner.id}:part:${part}`, parent: owner.id, kind: 'vertex', value: across, style: `text;html=0;resizable=0;connectable=0;align=center;verticalAlign=middle;spacing=0;fontSize=14;fontStyle=1;fontColor=${C.text};fontFamily=${FONT};`, data: tipOf(g), along: placeAlong(pts, centre), abs: r, rank: RANK.label });
      } else if (g.tag !== 'title' && !LINE_PARTS.some((c) => hasClass(g, c))) this.lost.add('a drawing on a line (' + (g.attrs['class'] || g.tag) + ')');
    }
  }

  private relation(n: VNode, layer: string): void {
    const ref = n.attrs['data-ref'] || '';
    const arrow = this.lineOf(n, 'arrow');
    const tip = arrow ? pathPoints(arrow.attrs.d)[0] : undefined;
    if (hasClass(n, 'hub-rel')) {
      const hub = n.children.find((c) => hasClass(c, 'hub'));
      const r = hub ? rectOf(hub) : null;
      let hc: Cell | undefined;
      if (hub && r) {
        const glyph = n.children.find((c) => hasClass(c, 'hub-glyph'));
        const gt = glyph ? textInfo(glyph) : null;
        const href = 'hub:' + ref.slice(9);
        hc = this.vertex(href, ref, r, `ellipse;html=0;resizable=0;fillColor=${C.devFill};strokeColor=${color(hub.attrs.stroke, C.text)};strokeWidth=3;align=center;verticalAlign=middle;spacing=0;fontSize=11;fontStyle=1;fontColor=${C.text};fontFamily=${FONT};`, gt ? gt.lines.join('') : '', RANK.node, this.dataOf(href), this.layerOf.get(layer));
        this.terminals.push({ cell: hc, prio: 2 });
        this.main.set(ref, hc);
      }
      for (const sp of n.children.filter((c) => hasClass(c, 'rel-line'))) {
        const pts = pathPoints(sp.attrs.d);
        // a spoke runs from the hub to its member
        if (hc && pts.length >= 2) {
          const c0 = { x: (hc.abs as Rect).x + (hc.abs as Rect).w / 2, y: (hc.abs as Rect).y + (hc.abs as Rect).h / 2 };
          if (Math.hypot(pts[0].x - c0.x, pts[0].y - c0.y) > Math.hypot(pts[pts.length - 1].x - c0.x, pts[pts.length - 1].y - c0.y)) pts.reverse();
        }
        const e = this.edge(`${ref}:spoke:${sp.attrs['data-spoke'] || ''}`, ref, pts, this.strokeStyle(sp, C.text, 2.4), layer, false);
        if (e) this.connect(e, hc);
      }
      return;
    }
    const outer = this.lineOf(n, 'tube-outer');
    if (outer) {
      const inner = this.lineOf(n, 'tube-inner');
      const ow = num(outer.attrs['stroke-width'], 12);
      const iw = inner ? num(inner.attrs['stroke-width'], ow / 2) : ow / 2;
      const sw = Math.max(1, (ow - iw) / 2);
      this.lane(n, ref, pathPoints(outer.attrs.d), `shape=link;width=${fmt(ow - sw)};strokeColor=${color(outer.attrs.stroke, C.text)};strokeWidth=${fmt(sw)};`, layer, tip);
      return;
    }
    const line = this.lineOf(n, 'rel-line');
    if (line) this.lane(n, ref, pathPoints(line.attrs.d), this.strokeStyle(line, C.text, 2.4), layer, tip);
  }

  /**
   * A relation between two devices. One inside a tunnel of other devices passes under their boxes, and draw.io's line
   * layers lie above the boxes: it is written in the stretches that are seen, each connected where it goes under.
   */
  private lane(n: VNode, ref: string, pts: Array<{ x: number; y: number }>, style: string, layer: string, tip?: { x: number; y: number }): void {
    const boxes = this.terminals.filter((t) => t.prio === 3).map((t) => t.cell.abs as Rect);
    const parts = n.attrs['data-through'] ? outsideOf(pts, boxes) : [pts];
    const atStart = !!tip && pts.length > 1 && Math.hypot(tip.x - pts[0].x, tip.y - pts[0].y) < Math.hypot(tip.x - pts[pts.length - 1].x, tip.y - pts[pts.length - 1].y);
    parts.forEach((part, i) => {
      const e = this.edge(i ? `${ref}:stretch:${i + 1}` : ref, ref, part, style, layer, true, i === (atStart ? 0 : parts.length - 1) ? tip : undefined);
      if (e) this.connect(e);
    });
  }

  /**
   * An automatic connection (diagram/auto-lines.ts): dashed, in the accent colour, with its arrow at the server. A
   * bundle is its node with the count and one edge per strand, each strand's arrow where the scene draws one.
   */
  private autoConnection(n: VNode): void {
    const ref = n.attrs['data-ref'] || '';
    const tips = n.children.filter((c) => hasClass(c, 'auto-arrow')).map((c) => pathPoints(c.attrs.d)[0]).filter((p) => !!p);
    const node = n.children.find((c) => hasClass(c, 'auto-node'));
    const r = node ? rectOf(node) : null;
    let hub: Cell | undefined;
    if (r) {
      const count = n.children.find((c) => hasClass(c, 'auto-count'));
      const ti = count ? textInfo(count) : null;
      hub = this.vertex(`${ref}:node`, ref, r, `ellipse;html=0;resizable=0;fillColor=${C.pill};strokeColor=${C.accent};strokeWidth=1.4;align=center;verticalAlign=middle;spacing=0;fontSize=9;fontColor=${C.text};fontFamily=${FONT};`, ti ? ti.lines.join('') : '', RANK.node, this.dataOf(ref), this.layerOf.get('auto'));
      this.terminals.push({ cell: hub, prio: 2 });
      this.main.set(ref, hub);
    }
    const strands = n.children.filter((c) => hasClass(c, 'auto-line')).map((c) => pathPoints(c.attrs.d)).filter((pts) => pts.length >= 2);
    for (const pts of strands) {
      const ends = [pts[0], pts[pts.length - 1]];
      const tip = tips.find((t) => ends.some((e) => Math.hypot(e.x - t.x, e.y - t.y) < 0.2));
      // (a strand is named by the device it reaches, so its id doesn't depend on the order they are drawn in)
      const far = ends.map((p) => this.terminalAt(p, hub ? hub.id : undefined)).find((c) => !!c);
      const e = this.edge(hub ? `${ref}:strand:${far ? far.id : ''}` : ref, ref, pts, `strokeColor=${C.accent};strokeWidth=1.4;${dash('5 4')}endSize=5;startSize=5;`, 'auto', !hub, tip);
      if (e) this.connect(e);
    }
    for (const c of n.children) if (c.tag !== 'title' && !AUTO_PARTS.some((k) => hasClass(c, k))) this.lost.add('a drawing on an automatic connection (' + (c.attrs['class'] || c.tag) + ')');
  }

  // ---------------------------------------------------------------- the page

  build(): void {
    const view = this.page.view;
    const groups: VNode[] = [];
    const nodes: VNode[] = [];
    const later: Array<() => void> = [];
    // layers, bottom first: the boxes, then the lines over them (a group's frame is filled, so a line under it would vanish)
    if (view === 'physical') {
      this.layer('main', 'Devices and groups', true);
      this.layer('cables', 'Cables');
      this.layer('interconnects', 'Non-IP interconnects');
    } else {
      this.layer('main', 'Devices and networks', true);
      this.layer('members', 'Network memberships');
      this.layer('routes', 'Static routes (next hops)');
      if (this.page.root.children.some((l) => l.attrs['class'] === 'layer-auto' && l.children.length > 0)) this.layer('auto', 'Automatic connections');
      // one layer per protocol, named as the Legend tab's protocol filter names it; by name (the legend's order follows the file's)
      const protos: Array<{ id: string; label: string }> = [];
      for (const s of legendOf(this.input.model, 'logical').sections) for (const i of s.items) if (i.protocol !== undefined) protos.push({ id: i.protocol, label: i.label });
      protos.sort((x, y) => (x.label.toLowerCase() < y.label.toLowerCase() ? -1 : x.label.toLowerCase() > y.label.toLowerCase() ? 1 : x.id < y.id ? -1 : x.id > y.id ? 1 : 0));
      for (const pr of protos) this.layer('proto:' + pr.id, pr.label);
    }
    const layerOfRelation = (ref: string): string => {
      const r = this.input.model.index.relations.get(ref.slice(9));
      return r && this.layerOf.has('proto:' + r.protocol) ? 'proto:' + r.protocol : 'main';
    };
    for (const layer of this.page.root.children) {
      const name = (layer.attrs['class'] || '').replace(/^layer-/, '');
      for (const n of layer.children) {
        if (name === 'groups' && hasClass(n, 'group')) groups.push(n);
        else if (name === 'nodes' || name === 'ports') nodes.push(n);
        else if (name === 'links') later.push(() => (hasClass(n, 'cable') ? this.cable(n) : hasClass(n, 'ic') ? this.interconnect(n) : this.lost.add('a line (' + (n.attrs['class'] || n.tag) + ')')));
        else if (name === 'relations') later.push(() => this.relation(n, layerOfRelation(n.attrs['data-ref'] || '')));
        else if (name === 'auto') later.push(() => this.autoConnection(n));
        else if (name === 'members') later.push(() => this.simpleLine(n, 'members', C.member, 1.3));
        else if (name === 'next-hops') later.push(() => this.nextHop(n));
        else if (name === 'vwires') later.push(() => this.simpleLine(n, 'main', C.member, hasClass(n, 'vwire-uplink') || hasClass(n, 'vwire-passthrough') || hasClass(n, 'vwire-parent') ? 2 : 1.4));
        else if (name === 'labels' || name === 'auto-labels' || name === 'docs') {
          /* after the edges */
        } else this.lost.add('a drawing (' + (n.attrs['class'] || n.tag) + ')');
      }
    }
    for (const g of groups) this.group(g);
    // boxes first (devices, networks, buses), then what belongs to them
    for (const n of nodes) {
      if (hasClass(n, 'device')) this.device(n);
      else if (hasClass(n, 'network')) this.network(n);
      else if (hasClass(n, 'ic') && hasClass(n, 'bus')) {
        const ref = n.attrs['data-ref'] || '';
        const c = this.boxNode(n, ref, null, `rounded=1;absoluteArcSize=1;arcSize=8;html=0;whiteSpace=nowrap;fillColor=${C.devFill};strokeColor=${C.opaque};${icPattern(n)}`, RANK.node, true);
        if (c) this.main.set(ref, c);
      }
    }
    this.nest();
    for (const n of nodes) {
      if (hasClass(n, 'device') || hasClass(n, 'network') || (hasClass(n, 'ic') && hasClass(n, 'bus'))) continue;
      if (hasClass(n, 'if-entry') || hasClass(n, 'if-chip') || hasClass(n, 'dns-chip')) this.row(n);
      else if (hasClass(n, 'port') || hasClass(n, 'lport') || hasClass(n, 'lag-mark')) this.port(n);
      else if (hasClass(n, 'vbar')) this.vbar(n);
      else if (n.tag === 'text') {
        const t = textInfo(n);
        if (t) this.textCell(this.containerOf(t.rect), t, (n.attrs['class'] || '') + ':' + fmt(t.rect.x) + ',' + fmt(t.rect.y));
      } else this.lost.add('a drawing (' + (n.attrs['class'] || n.tag) + ')');
    }
    for (const f of later) f();
    for (const layer of this.page.root.children) {
      if (layer.attrs['class'] === 'layer-labels' || layer.attrs['class'] === 'layer-auto-labels') for (const n of layer.children) this.label(n);
    }
    this.docLinks();
    this.boxes();
  }

  /**
   * The legend and the networks overview beside the diagram, each a group
   * (a container) of plain text cells and swatch images, on a layer of
   * their own at the top ("Legend": it covers nothing, and draw.io's layer
   * panel hides it). Light colours, like the rest of the page.
   */
  private boxes(): void {
    const all = this.page.boxes || [];
    if (!all.length) return;
    const layer = this.layer('legend', 'Legend');
    all.forEach((g, gi) => {
      const m = /translate\(([-0-9.]+)[ ,]+([-0-9.]+)\)/.exec(g.attrs.transform || '');
      const frame = g.children.find((c) => hasClass(c, 'lg-box'));
      const fr = frame ? rectOf(frame) : null;
      if (!m || !fr) return;
      const ox = num(m[1]);
      const oy = num(m[2]);
      const kind = hasClass(g, 'svg-networks') ? 'networks' : 'legend';
      const box = this.vertex(`${kind}:${gi}`, undefined, { x: ox + fr.x, y: oy + fr.y, w: fr.w, h: fr.h }, `rounded=1;absoluteArcSize=1;arcSize=16;html=0;whiteSpace=nowrap;container=1;collapsible=0;recursiveResize=0;fillColor=${C.panel};strokeColor=${C.border};strokeWidth=1;`, '', RANK.group, null, layer);
      let i = 0;
      const key = (): string => `${kind}:${gi}:${String(i++).padStart(3, '0')}`;
      const text = (t: VNode): void => {
        const ti = textInfo(t);
        if (!ti) return;
        const at = { ...ti, rect: { x: ti.rect.x + ox, y: ti.rect.y + oy, w: ti.rect.w, h: ti.rect.h } };
        this.vertex(`text:${key()}`, undefined, at.rect, `text;html=0;whiteSpace=nowrap;resizable=0;connectable=0;verticalAlign=top;spacing=0;${fontStyle(at)}`, at.lines.join('\n'), RANK.text, null, box.id);
      };
      for (const c of g.children) {
        if (c === frame) continue;
        if (c.tag === 'text') text(c);
        else if (c.tag === 'g' && hasClass(c, 'nw-entry')) c.children.filter((t) => t.tag === 'text').forEach(text);
        else if (c.tag === 'g' && hasClass(c, 'swatch')) {
          const t = /translate\(([-0-9.]+)[ ,]+([-0-9.]+)\)/.exec(c.attrs.transform || '');
          if (!t) continue;
          const body = c.children.map((x) => swatchSvg(x)).join('');
          const label = g.children[g.children.indexOf(c) + 1];
          const sh = label && label.tag === 'text' ? Math.max(SWATCH_H, Math.round(2 * (num(label.attrs.y) - 4 - num(t[2])))) : SWATCH_H;
          const M = 3;
          const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${SWATCH_W + 2 * M}" height="${sh + 2 * M}" viewBox="${-M} ${-M} ${SWATCH_W + 2 * M} ${sh + 2 * M}">${body}</svg>`;
          this.vertex(`swatch:${key()}`, undefined, { x: ox + num(t[1]) - M, y: oy + num(t[2]) - M, w: SWATCH_W + 2 * M, h: sh + 2 * M }, `shape=image;html=0;imageAspect=0;resizable=0;connectable=0;image=data:image/svg+xml,${base64(svg)};`, '', RANK.deco, null, box.id);
        } else this.lost.add('a drawing of the legend (' + (c.attrs['class'] || c.tag) + ')');
      }
    });
  }

  /** A device's parent: its host (a guest) or its group; another node's: the smallest group or box around it. */
  private nest(): void {
    const ix = this.input.model.index;
    const mainLayer = this.layerOf.get('main') || '1';
    for (const c of this.main.values()) {
      if (c.kind !== 'vertex' || c.parent) continue;
      const [kind, id] = [(c.ref || '').split(':')[0], (c.ref || '').slice((c.ref || '').indexOf(':') + 1)];
      let parent: Cell | undefined;
      if (kind === 'group') {
        const g = ix.groups.get(id);
        parent = g && g.parent ? this.main.get('group:' + g.parent) : undefined;
      } else if (kind === 'device') {
        const d = ix.devices.get(id);
        const host = d && d.host ? this.main.get('device:' + d.host) : undefined;
        parent = host && contains(host.abs as Rect, c.abs as Rect) ? host : d && d.group ? this.main.get('group:' + d.group) : undefined;
      }
      if (!parent || !contains(parent.abs as Rect, c.abs as Rect, 2)) parent = this.containerOf(c.abs as Rect, c) || undefined;
      c.parent = parent ? parent.id : mainLayer;
    }
  }

  /** The smallest group or device box that holds a rectangle. */
  private containerOf(r: Rect, not?: Cell): Cell | null {
    let best: Cell | null = null;
    for (const c of this.main.values()) {
      if (c === not || c.kind !== 'vertex' || !/^(group|device):/.test(c.ref || '') || !contains(c.abs as Rect, r)) continue;
      if (not && not.abs && area(c.abs as Rect) <= area(not.abs)) continue;
      if (!best || area(c.abs as Rect) < area(best.abs as Rect) || (area(c.abs as Rect) === area(best.abs as Rect) && c.id < best.id)) best = c;
    }
    return best;
  }

  private vbar(n: VNode): void {
    const ref = n.attrs['data-ref'] || '';
    const dev = ownerDevice(ref);
    const owner = dev ? this.main.get('device:' + dev) || null : null;
    const shape = n.children.find((c) => hasClass(c, 'vbar-box'));
    const r = shape ? rectOf(shape) : null;
    if (!r) return;
    const title = n.children.find((c) => hasClass(c, 'vbar-title'));
    const ti = title ? textInfo(title) : null;
    const style = `rounded=1;absoluteArcSize=1;arcSize=8;html=0;whiteSpace=nowrap;container=1;collapsible=0;fillColor=${C.groupFill};strokeColor=${C.devStroke};strokeWidth=1.2;${hasClass(n, 'cnet-bar') ? 'dashed=1;fixDash=1;dashPattern=5 3;' : ''}${ti ? labelIn(ti, r) : ''}`;
    const c = this.vertex(ref, ref, r, style, ti ? ti.lines.join('\n') : '', RANK.row, null, owner ? owner.id : this.layerOf.get('main'));
    this.terminals.push({ cell: c, prio: 2 });
    for (const pg of n.children.filter((x) => hasClass(x, 'pg-pill'))) {
      const pref = pg.attrs['data-ref'] || '';
      const box = pg.children.find((x) => x.tag === 'rect');
      const pr = box ? rectOf(box) : null;
      if (!pr) continue;
      const texts = pg.children.filter((x) => x.tag === 'text').map((t) => textInfo(t)).filter((t): t is TextInfo => !!t);
      const pc = this.vertex(pref, pref, pr, `rounded=1;absoluteArcSize=1;arcSize=6;html=0;whiteSpace=nowrap;resizable=0;fillColor=${C.pill};strokeColor=${C.devStroke};strokeWidth=1;${texts[0] ? labelIn(texts[0], pr) : ''}`, texts.map((t) => t.lines.join('\n')).join('\n'), RANK.row, null, c.id);
      this.terminals.push({ cell: pc, prio: 1 });
    }
  }

  private interconnect(n: VNode): void {
    const ref = n.attrs['data-ref'] || '';
    const line = this.lineOf(n, 'ic-line');
    if (!line) return;
    const arrow = this.lineOf(n, 'ic-arrow');
    const key = ref + (hasClass(n, 'tap') ? ':tap:' + (n.attrs['data-port'] || '') : '');
    const title = n.children.find((c) => c.tag === 'title');
    const e = this.edge(key, ref, pathPoints(line.attrs.d), `strokeColor=${C.opaque};${icPattern(n)}endSize=9;`, 'interconnects', !hasClass(n, 'tap'), arrow ? pathPoints(arrow.attrs.d)[0] : undefined);
    if (!e) return;
    if (hasClass(n, 'tap') && title && title.text) e.data = [['netatlas_ref', ref], ['tooltip', title.text]];
    this.connect(e);
    this.cableParts(n, e, ref, 'interconnects');
  }

  private simpleLine(n: VNode, layer: string, stroke: string, width: number): void {
    const ref = n.attrs['data-ref'] || '';
    const pts = pathPoints(n.attrs.d);
    const key = `${ref || 'line'}:${n.attrs['data-member'] || ''}:${n.attrs['class'] || ''}`;
    const e = this.edge(key, ref, pts, `strokeColor=${color(n.attrs.stroke, stroke)};strokeWidth=${fmt(width)};${dash(n.attrs['stroke-dasharray'])}`, layer, false);
    if (e) this.connect(e);
  }

  private nextHop(n: VNode): void {
    const ref = n.attrs['data-ref'] || '';
    const line = this.lineOf(n, 'nh-line');
    if (!line) return;
    const arrow = this.lineOf(n, 'nh-arrow');
    const e = this.edge(ref, ref, pathPoints(line.attrs.d), `strokeColor=${C.member};strokeWidth=1.3;dashed=1;fixDash=1;dashPattern=1.5 3.5;endSize=6;`, 'routes', false, arrow ? pathPoints(arrow.attrs.d)[0] : undefined);
    if (!e) return;
    const tip = this.input.tooltip ? this.input.tooltip(ref) : [];
    e.data = [['netatlas_ref', ref]].concat(tip.length ? [['tooltip', tip.join('\n')]] : []) as Array<[string, string]>;
    this.connect(e);
  }

  /** A label of the labels layer: on its edge (it moves with it), in its object's box, or on the page. */
  private label(n: VNode): void {
    const ref = n.attrs['data-ref'] || '';
    if (hasClass(n, 'group-label')) {
      const g = this.main.get(ref);
      for (const t of n.children) {
        const ti = textInfo(t);
        if (!ti) continue;
        if (g && hasClass(t, 'group-title') && !g.value) {
          g.value = ti.lines.join('\n');
          g.style += labelIn(ti, g.abs as Rect);
        } else this.textCell(g || null, ti, ref + ':' + (t.attrs['class'] || ''));
      }
      return;
    }
    if (n.tag === 'path' && hasClass(n, 'leader')) {
      const owner = this.edges.get(ref);
      const pts = pathPoints(n.attrs.d);
      if (pts.length) this.edge(`leader:${ref}:${fmt(pts[0].x)},${fmt(pts[0].y)}`, '', pts, `strokeColor=${C.member};strokeWidth=1;`, owner ? this.layerKey(owner[0].parent) : 'main', false);
      return;
    }
    // (the small wave or bolt beside a signal or power label: the line's own pattern says it in draw.io)
    if (n.tag === 'path' && hasClass(n, 'ic-mark')) return;
    let t: TextInfo | null = null;
    let boxed = '';
    if (hasClass(n, 'pill')) {
      const box = n.children.find((c) => hasClass(c, 'pill-box'));
      const text = n.children.find((c) => hasClass(c, 'pill-text'));
      t = text ? textInfo(text) : null;
      if (box) boxed = `labelBorderColor=${color(box.attrs.stroke, hasClass(n, 'auto-pill') ? C.accent : C.text)};labelBackgroundColor=${C.pill};spacing=3;`;
    } else if (hasClass(n, 'ic-role')) {
      const text = n.children.find((c) => c.tag === 'text');
      t = text ? textInfo(text, 'ic-role') : null;
      boxed = `labelBorderColor=${C.opaque};labelBackgroundColor=${C.pill};spacing=2;`;
    } else if (n.tag === 'text') t = textInfo(n);
    if (!t) {
      if (n.tag !== 'text') this.lost.add('a label (' + (n.attrs['class'] || n.tag) + ')');
      return;
    }
    const centre = { x: t.rect.x + t.rect.w / 2, y: t.rect.y + t.rect.h / 2 };
    // on an edge of its object: the nearest one (a network's memberships share its reference); a port's name on the cable
    // that ends at the port, so it is drawn over the line with its halo, as on screen
    let candidates = /^iface:/.test(ref) ? [] : (this.edges.get(ref) || []).filter((e) => e.points && e.points.length >= 2);
    if (hasClass(n, 'port-label')) {
      const ends = new Set(Array.from(this.cells.values()).filter((c) => c.ref === ref && /:port:/.test(c.id)).map((c) => c.id));
      candidates = Array.from(this.cells.values()).filter((e) => e.kind === 'edge' && e.points && ((e.source && ends.has(e.source)) || (e.target && ends.has(e.target))));
    }
    if (candidates.length) {
      let best = candidates[0];
      for (const e of candidates) if (distToPolyline(e.points as Array<{ x: number; y: number }>, centre) < distToPolyline(best.points as Array<{ x: number; y: number }>, centre) - 1e-9) best = e;
      const along = placeAlong(best.points as Array<{ x: number; y: number }>, centre);
      const k = `${best.id}:label:${(n.attrs['class'] || '').replace(/\s+/g, '.')}:${n.attrs['data-field'] || ''}`;
      this.add({ id: k, parent: best.id, kind: 'vertex', value: t.lines.join('\n'), style: `text;html=0;whiteSpace=nowrap;resizable=0;connectable=0;verticalAlign=middle;${fontStyle({ ...t, anchor: 'middle' })}${boxed || `spacing=0;labelBackgroundColor=${C.canvas};`}`, data: null, along, abs: t.rect, rank: RANK.label });
      return;
    }
    const dev = ownerDevice(ref);
    const owner = (dev && this.main.get('device:' + dev)) || this.main.get(ref);
    this.textCell(owner && owner.kind === 'vertex' ? owner : this.containerOf(t.rect), t, `${ref}:${n.attrs['class'] || ''}:${fmt(t.rect.x)},${fmt(t.rect.y)}`, undefined);
  }

  private layerKey(id: string): string {
    for (const [k, v] of this.layerOf) if (v === id) return k;
    return 'main';
  }

  /**
   * Documentation links, only as model/doc-link.ts allows them (docsOf): one
   * link is the object's own `link`; with several, each is a small icon of
   * its own (draw.io has one link per cell), and the object's tooltip lists
   * them. The icons stand where the diagram draws its link icon.
   * Only an absolute http:, https: or file: URL (a relative one resolved
   * against the model's `doc_base`) becomes a `link`: draw.io would resolve
   * a relative one against its own address ("#U…" opens a diagram there).
   * A relative link is named in the tooltip as text, and opens nothing.
   */
  private docLinks(): void {
    for (const layer of this.page.root.children) {
      if (layer.attrs['class'] !== 'layer-docs') continue;
      for (const n of layer.children) {
        const ref = n.attrs['data-doc-of'] || '';
        const hrefs = docsOf(this.input.model, ref)
          .map((h) => docExportHref(h))
          .filter((h): h is string => h !== null && (safeLink(h) || relativeLink(h)));
        const obj = this.main.get(ref);
        if (!hrefs.length || !obj) continue;
        if (!obj.data) obj.data = [['netatlas_ref', ref]];
        const words = (h: string): string => (safeLink(h) ? h : `${h} (relative to the model’s file; not opened from draw.io)`);
        const addTip = (text: string): void => {
          const tip = (obj.data as Array<[string, string]>).find((d) => d[0] === 'tooltip');
          if (tip) tip[1] += '\n' + text;
          else (obj.data as Array<[string, string]>).push(['tooltip', text]);
        };
        if (hrefs.length === 1 && safeLink(hrefs[0])) obj.data.push(['link', hrefs[0]], ['linkTarget', '_blank']);
        else if (hrefs.length === 1) addTip('Documentation link: ' + words(hrefs[0]));
        else addTip(`${hrefs.length} documentation links:\n` + hrefs.map((h) => '• ' + words(h)).join('\n'));
        const boxes = n.children.filter((c) => hasClass(c, 'doc-box') && !hasClass(c, 'doc-back'));
        const r = boxes.length ? rectOf(boxes[0]) : null;
        const glyph = n.children.find((c) => hasClass(c, 'doc-glyph'));
        if (!r) continue;
        const g = glyph && glyph.attrs.d ? glyph.attrs.d : '';
        const owner = obj.kind === 'vertex' ? obj : null;
        hrefs.forEach((href, i) => {
          const at = { x: r.x + i * (r.w + 3), y: r.y, w: r.w, h: r.h };
          const body = `<rect x="0.6" y="0.6" width="${fmt(r.w - 1.2)}" height="${fmt(r.h - 1.2)}" rx="3.5" fill="${C.pill}" stroke="${C.accent}" stroke-width="1.2"/>` + (g ? `<g transform="translate(${fmt(-r.x)} ${fmt(-r.y)})"><path d="${/^[-0-9.,\sMLHVZACQSTmlhvzacqst]*$/.test(g) ? g : ''}" fill="none" stroke="${C.accent}" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round"/></g>` : '');
          this.vertex(`doc:${ref}:${i + 1}`, undefined, at, `shape=image;html=0;imageAspect=0;resizable=0;connectable=0;image=${svgImage(body, r.w, r.h, '')};`, '', RANK.doc, ([['tooltip', `Documentation link${hrefs.length > 1 ? ` ${i + 1} of ${hrefs.length}` : ''}: ${words(href)}`]] as Array<[string, string]>).concat(safeLink(href) ? [['link', href], ['linkTarget', '_blank']] : []), owner ? owner.id : this.layerOf.get('main'));
        });
      }
    }
  }

  // ------------------------------------------------------------------ output

  /**
   * Cells that share a reference (two port squares of one radio, one per
   * wireless link) were numbered in the scene's order: number them by place
   * instead, so the ids don't depend on the order of the model's lists.
   */
  private renumber(): void {
    const groups = new Map<string, Cell[]>();
    this.cells.forEach((c) => {
      const base = c.id.replace(/#\d+$/, '');
      const l = groups.get(base) || [];
      l.push(c);
      groups.set(base, l);
    });
    const rename = new Map<string, string>();
    groups.forEach((l, base) => {
      if (l.length < 2) return;
      const key = (c: Cell): string => {
        const r = c.abs || { x: 0, y: 0, w: 0, h: 0 };
        const p = c.points ? c.points.map((q) => fmt(q.x) + ',' + fmt(q.y)).join(' ') : '';
        return [fmt(r.x), fmt(r.y), fmt(r.w), fmt(r.h)].map((v) => v.padStart(12, ' ')).join('|') + p + c.value + c.style;
      };
      l.sort((a, b) => (key(a) < key(b) ? -1 : key(a) > key(b) ? 1 : 0));
      l.forEach((c, i) => rename.set(c.id, i ? base + '#' + (i + 1) : base));
    });
    if (!rename.size) return;
    const cells = Array.from(this.cells.values());
    this.cells.clear();
    for (const c of cells) {
      c.id = rename.get(c.id) || c.id;
      c.parent = rename.get(c.parent) || c.parent;
      if (c.source) c.source = rename.get(c.source) || c.source;
      if (c.target) c.target = rename.get(c.target) || c.target;
      this.cells.set(c.id, c);
    }
  }

  xml(): string {
    this.renumber();
    const all = Array.from(this.cells.values());
    const children = new Map<string, Cell[]>();
    for (const c of all) {
      const l = children.get(c.parent) || [];
      l.push(c);
      children.set(c.parent, l);
    }
    children.forEach((l) => l.sort((a, b) => a.rank - b.rank || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0)));
    const out: string[] = ['<mxCell id="0"/>'];
    const absOf = (id: string): { x: number; y: number } => {
      const c = this.cells.get(id);
      return c && c.kind === 'vertex' && c.abs && !c.along ? { x: c.abs.x, y: c.abs.y } : { x: 0, y: 0 };
    };
    const one = (c: Cell): void => {
      if (c.kind === 'layer') {
        out.push(`<mxCell id="${xmlAttr(c.id)}" value="${xmlAttr(c.value)}" parent="0"/>`);
        return;
      }
      let geo: string;
      if (c.kind === 'edge') {
        const pts = c.points as Array<{ x: number; y: number }>;
        const inner = pts.slice(1, -1).map((p) => `<mxPoint x="${fmt(p.x)}" y="${fmt(p.y)}"/>`).join('');
        geo = `<mxGeometry relative="1" as="geometry"><mxPoint x="${fmt(pts[0].x)}" y="${fmt(pts[0].y)}" as="sourcePoint"/><mxPoint x="${fmt(pts[pts.length - 1].x)}" y="${fmt(pts[pts.length - 1].y)}" as="targetPoint"/>${inner ? `<Array as="points">${inner}</Array>` : ''}</mxGeometry>`;
      } else if (c.along) {
        geo = `<mxGeometry x="${c.along.x}" relative="1" as="geometry"><mxPoint x="${fmt(c.along.dx)}" y="${fmt(c.along.dy)}" as="offset"/></mxGeometry>`;
      } else {
        const r = c.abs as Rect;
        const o = absOf(c.parent);
        geo = `<mxGeometry x="${fmt(r.x - o.x)}" y="${fmt(r.y - o.y)}" width="${fmt(Math.max(r.w, 0.5))}" height="${fmt(Math.max(r.h, 0.5))}" as="geometry"/>`;
      }
      const kind = c.kind === 'edge' ? 'edge="1"' : c.along ? 'vertex="1" connectable="0"' : 'vertex="1"';
      const ends = (c.source ? ` source="${xmlAttr(c.source)}"` : '') + (c.target ? ` target="${xmlAttr(c.target)}"` : '');
      if (c.data && c.data.length) {
        const attrs = [`label="${xmlAttr(c.value)}"`];
        // draw.io shows a tooltip as (sanitized) HTML: its text is escaped for HTML first, so it reads as written
        for (const [k, v] of c.data) attrs.push(`${k}="${xmlAttr(k === 'tooltip' ? htmlText(v) : v)}"`);
        out.push(`<UserObject ${attrs.join(' ')} id="${xmlAttr(c.id)}"><mxCell style="${xmlAttr(c.style)}" ${kind} parent="${xmlAttr(c.parent)}"${ends}>${geo}</mxCell></UserObject>`);
      } else {
        out.push(`<mxCell id="${xmlAttr(c.id)}" value="${xmlAttr(c.value)}" style="${xmlAttr(c.style)}" ${kind} parent="${xmlAttr(c.parent)}"${ends}>${geo}</mxCell>`);
      }
    };
    // the layers (bottom first), then every box (each after its parent), then the edges, each followed by its labels:
    // an edge's ends and parent are always written before it
    // (a protocol's layer only where the page draws one of its relations: a saved view may hide or leave out the others)
    const layers = (children.get('0') || []).filter((l) => l.id.indexOf(':layer:proto:') < 0 || (children.get(l.id) || []).length > 0);
    const edges: Cell[] = [];
    const boxes = (c: Cell): void => {
      for (const ch of children.get(c.id) || []) {
        if (ch.kind === 'edge') edges.push(ch);
        else {
          one(ch);
          boxes(ch);
        }
      }
    };
    layers.forEach(one);
    layers.forEach(boxes);
    for (const e of edges) {
      one(e);
      for (const l of children.get(e.id) || []) one(l);
    }
    return out.join('');
  }
}

/** A link draw.io may open: an absolute http:, https: or file: URL that doc-link.ts allows; never a relative one, data:, javascript: or another scheme. */
function safeLink(href: string): boolean {
  if (docUrlProblem(href)) return false;
  const s = href.trim();
  if (!isAbsoluteDoc(s)) return false;
  const scheme = s.slice(0, s.indexOf(':') + 1).toLowerCase();
  return DOC_SCHEMES.indexOf(scheme) >= 0;
}

/** A relative link that doc-link.ts allows (no doc_base resolved it): shown as text only. */
function relativeLink(href: string): boolean {
  return !docUrlProblem(href) && !isAbsoluteDoc(href.trim());
}

/**
 * The draw.io file of the model's pages. Its bytes depend only on the model
 * and the scenes (and the version given), never on time or the machine.
 */
export function drawioFile(input: DrawioInput): DrawioResult {
  const lost = new Set<string>();
  const cells: number[] = [];
  const pages = input.pages.map((page) => {
    const w = new PageWriter(input, page);
    w.build();
    w.lost.forEach((x) => lost.add(x));
    const body = w.xml();
    cells.push(w.cells.size);
    const id = page.id || page.view;
    return `<diagram id="${xmlAttr(id)}" name="${xmlAttr(page.name)}"><mxGraphModel dx="0" dy="0" grid="0" gridSize="10" guides="1" tooltips="1" connect="1" arrows="1" fold="1" page="0" pageScale="1" math="0" shadow="0" background="${C.canvas}"><root>${body}</root></mxGraphModel></diagram>`;
  });
  const text = `<?xml version="1.0" encoding="UTF-8"?>\n<mxfile host="NetAtlas" agent="NetAtlas ${xmlAttr(input.version)}" pages="${pages.length}">${pages.join('')}</mxfile>\n`;
  return { text, cells, lost: Array.from(lost).sort(), pages: input.pages.map((p) => p.name) };
}

/** The page names of the file (one per view). */
export const DRAWIO_PAGES: ReadonlyArray<{ view: 'physical' | 'logical'; name: string }> = [
  { view: 'physical', name: 'Physical' },
  { view: 'logical', name: 'Logical' },
];

/** A page of a session as it is now: its scene, and the legend and networks overview the SVG export draws beside it. */
function pageOf(s: Session, name: string, id?: string, prefix?: string): DrawioPage {
  const view = s.state.view;
  const r = s.render();
  // the legend lists protocols, media and group kinds by name: the file must not depend on the order of the model's lists
  const b = exportBoxes(s.viewModel(), view, { ...s.state, byName: true }, r);
  return { name, view, root: r.root, routes: r.routes, id, prefix, boxes: [b.legend.root, b.networks.root] };
}

/** The page name of a saved view, as the app names it: its diagram and its name ("Logical · OSPF core"). */
export function viewPageName(v: SavedView): string {
  return `${v.view === 'logical' ? 'Logical' : 'Physical'} · ${v.name}`;
}

/**
 * The model's draw.io file: a Physical and a Logical page drawn as the views
 * draw the complete model with its stored layout, then one page per saved
 * view in the model's order, each drawn as opening the view shows it (its
 * diagram, options, filters, collapsed groups and focus; diagram/saved-view.ts)
 * on a fresh session: never what a window shows now. A view that shows no
 * device gets no page and is named in `skipped`; a view whose focus can't be
 * shown is drawn without it, as the app does, and that is named in `lost`.
 * Two views with the same page name get the view's id added to it. A view's
 * zoom is not part of a page (draw.io shows the whole page). `auto`: draw the
 * automatic connections, on a layer of their own (the app's switch; it is
 * nothing a saved view holds, so it is the same on every page).
 */
export function drawioModelFile(model: Model, version: string, tooltip?: (ref: string) => string[], auto = true): DrawioModelResult {
  const pages = DRAWIO_PAGES.map((p) => {
    const s = new Session(model);
    s.setView(p.view);
    s.state.showAuto = auto;
    return pageOf(s, p.name);
  });
  const skipped: string[] = [];
  const notes: string[] = [];
  const count = new Map<string, number>();
  for (const v of model.views) count.set(viewPageName(v), (count.get(viewPageName(v)) || 0) + 1);
  let views = 0;
  for (const v of model.views) {
    const s = new Session(model);
    applyViewState(s, v);
    s.state.showAuto = auto;
    const f = viewFocus(model, v);
    if (f && !s.setFocus(f.ref, f.hops, f.context)) notes.push(`the focus of the view “${v.name}” on ${(v.focus as { target: string }).target} (drawn without it)`);
    if (!s.shownDevices(v.view).size) {
      skipped.push(`the view “${v.name}” (it shows no device)`);
      continue;
    }
    const name = viewPageName(v);
    pages.push(pageOf(s, (count.get(name) as number) > 1 ? `${name} (${v.id})` : name, 'view-' + v.id, 'v:' + v.id));
    views++;
  }
  const res = drawioFile({ model, pages, version, tooltip });
  return { ...res, lost: Array.from(new Set(res.lost.concat(notes))).sort(), views, skipped };
}

/** (for the unit tests) */
export const _internal = { xmlAttr, base64, pathPoints };
