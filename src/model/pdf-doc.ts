/**
 * The PDF writer: lays a document tree (model/doc-tree.ts) out on A4 pages
 * and writes the file. DOM-free, no library, no font file (the standard 14
 * fonts), deterministic.
 *
 * Pages: A4 portrait, A4 landscape for a section marked `landscape`. A cover
 * page (title, subtitle, facts, intro), the contents with page numbers and
 * links, then every section on a new page. Footer: the title and "Page n of
 * m". Outline entries for sections and parts.
 *
 * Layout works on "units": a line of text, a table row, a picture, each with
 * a height and a draw function. A block becomes a list of units; the flow
 * puts units on pages, repeats a table's header on every page its rows
 * touch, and splits a row that is taller than a page by lines.
 *
 * Text: toWinAnsi (invisible characters and anything outside WinAnsi shown
 * as <U+XXXX>), measured with the Core 14 widths, broken at spaces and, for
 * a token wider than its line, after a separator or anywhere.
 */
import { Body, DocColumn, DocNode, DocSpec, NodeData, bodyNode, checkAnchors, markInvisible, node, orNone } from './doc-tree';
import { PdfDocument, OutlineItem, Page, Rgb } from './pdf-pages';
import { PdfFont, codeWidth, textWidth } from './pdf-fonts';
import { cutAt, toWinAnsi, toWinAnsiRuns } from './pdf-text';
import { VectorPicture } from './vector-picture';
import { drawPicture, pictureSize } from './pdf-vector';
import { num } from './pdf-file';
import { isRemoteFile } from './doc-link';

export interface PdfOptions {
  /** the vector pictures of the document's images, by `image.key` */
  pictures?: ReadonlyMap<string, VectorPicture>;
  /** the model's fingerprint id (hex digits): the file's /ID; none: no /ID */
  fingerprint?: string;
  /** compress the page streams (default true; false for tests and for measuring) */
  compress?: boolean;
}

const A4_W = 595.28;
const A4_H = 841.89;
const MARGIN_X = 48;
const MARGIN_TOP = 52;
const MARGIN_BOTTOM = 56;
const LEADING = 1.28;
const BODY = 9.5;

const BLACK: Rgb = [0.08, 0.1, 0.12];
const MUTED: Rgb = [0.35, 0.4, 0.46];
const LINK: Rgb = [0.05, 0.27, 0.6];
const OK: Rgb = [0.05, 0.45, 0.2];
const WARN: Rgb = [0.65, 0.38, 0];
const BAD: Rgb = [0.75, 0.1, 0.1];
const RULE: Rgb = [0.62, 0.67, 0.72];
const HEAD_BG: Rgb = [0.91, 0.93, 0.95];
const NOTE_BG: Rgb = [0.95, 0.96, 0.98];
const NOTE_BAR: Rgb = [0.54, 0.64, 0.75];

type LinkSpec = { ref: string } | { uri: string } | null;

interface Style {
  font: PdfFont;
  size: number;
  color: Rgb;
  link: LinkSpec;
  nowrap: boolean;
  /** a mark ("<U+202E>"): never cut in two when a long word is broken */
  mark?: boolean;
}

interface Frag {
  codes: string;
  style: Style;
  w: number;
}

type Atom = { t: 'frag'; frag: Frag } | { t: 'space'; style: Style } | { t: 'br'; style: Style };

/** A piece of a page: a height and how to draw it with its top left at (x, yTop). */
interface Unit {
  h: number;
  draw: (page: Page, x: number, yTop: number) => void;
  /** keep with the next unit (a heading, a caption) */
  keepNext?: boolean;
  /** an anchor id placed where the unit is drawn */
  anchor?: string;
  /** a table row: the header that opens its page */
  header?: Unit;
  /** a unit taller than a page can be split to fit `avail` points: [the part that fits, the rest] */
  split?: (avail: number) => [Unit, Unit | null] | null;
  /** an image: scaled to fit the page when taller */
  tall?: boolean;
  /** a diagram that reads better on a landscape page: the unit and what belongs to it go on one */
  orient?: 'landscape';
}

interface Ctx {
  pictures: ReadonlyMap<string, VectorPicture>;
  pending: Array<{ page: Page; x: number; y: number; w: number; h: number; to: LinkSpec }>;
  deferred: Array<() => void>;
  /** the height of the content area of the page being filled (for a picture's scale) */
  contentW: number;
  contentH: number;
  omitted: Set<string>;
  /** the orientation of the section being laid out */
  sectionLandscape: boolean;
}

const base = (size = BODY): Style => ({ font: 'regular', size, color: BLACK, link: null, nowrap: false });

// ------------------------------------------------------------------ inline

const isBlockKind = (k: NodeData['kind']): boolean => k === 'para' || k === 'note' || k === 'heading' || k === 'list' || k === 'pairs' || k === 'table' || k === 'image' || k === 'figure' || k === 'block';

/** The plain text of a node (for comparing a link's label with its address). */
function plain(d: DocNode): string {
  const n = d.n;
  switch (n.kind) {
    case 'text':
      return n.text;
    case 'seq':
    case 'block':
      return n.items.map(plain).join('');
    case 'br':
      return ' ';
    case 'strong':
    case 'em':
    case 'code':
    case 'small':
    case 'span':
    case 'ref':
    case 'link':
    case 'para':
    case 'note':
    case 'heading':
      return plain(n.content);
    default:
      return '';
  }
}

function frag(codes: string, style: Style): Atom {
  return { t: 'frag', frag: { codes, style, w: textWidth(codes, style.font, style.size) } };
}

/** The atoms of inline content in `style`. A block kind met inline is flattened to its text. */
function atomize(d: DocNode, style: Style, out: Atom[]): void {
  const n = d.n;
  switch (n.kind) {
    case 'text': {
      // a mark ("<U+202E>": an invisible or unknown character) is drawn in a style of its own, so a typed
      // "<U+200B>" and a real one differ on paper
      const markStyle: Style = { ...style, font: 'mono', size: style.size * 0.9, color: BAD, mark: true };
      let word = '';
      let wordStyle = style;
      const endWord = (): void => {
        if (word) out.push(frag(word, wordStyle));
        word = '';
      };
      for (const run of toWinAnsiRuns(n.text)) {
        if (run.mark) {
          endWord();
          out.push(frag(run.text, markStyle));
          continue;
        }
        wordStyle = style;
        for (const ch of run.text) {
          if (ch === '\n') {
            endWord();
            out.push({ t: 'br', style });
          } else if (ch === ' ' && !style.nowrap) {
            endWord();
            out.push({ t: 'space', style });
          } else word += ch;
        }
        endWord();
      }
      return;
    }
    case 'seq':
    case 'block':
      for (const x of n.items) atomize(x, style, out);
      return;
    case 'strong':
      return atomize(n.content, { ...style, font: style.font === 'mono' ? 'mono' : 'bold' }, out);
    case 'em':
      return atomize(n.content, { ...style, font: style.font === 'mono' ? 'mono' : 'italic' }, out);
    case 'code':
      return atomize(n.content, { ...style, font: 'mono', size: style.size * 0.92 }, out);
    case 'small':
      return atomize(n.content, { ...style, size: style.size * 0.88, color: MUTED }, out);
    case 'span': {
      const c = n.className.split(' ');
      let s = style;
      if (c.indexOf('ok') >= 0) s = { ...s, color: OK, font: 'bold' };
      else if (c.indexOf('warn') >= 0) s = { ...s, color: WARN };
      else if (c.indexOf('bad') >= 0) s = { ...s, color: BAD, font: 'bold' };
      else if (c.indexOf('muted') >= 0 || c.indexOf('none') >= 0 || c.indexOf('ctl') >= 0) s = { ...s, color: MUTED };
      if (c.indexOf('tag') >= 0) s = { ...s, size: s.size * 0.88, font: 'bold', color: MUTED };
      if (c.indexOf('nowrap') >= 0) s = { ...s, nowrap: true };
      return atomize(n.content, s, out);
    }
    case 'br':
      out.push({ t: 'br', style });
      return;
    case 'ref':
      return atomize(n.content, { ...style, color: LINK, link: { ref: n.target } }, out);
    case 'link': {
      // a file: link to another machine is printed only, never clickable: a click may open a network connection that sends credentials (doc-link.ts isRemoteFile)
      const link: LinkSpec = isRemoteFile(n.href) ? null : { uri: n.href };
      atomize(n.content, { ...style, color: link ? LINK : style.color, link }, out);
      // the address is printed too, so a printed page shows where the link goes
      if (plain(n.content).trim() !== n.href) {
        out.push({ t: 'space', style });
        atomize(node1('(' + n.href + ')'), { ...style, color: MUTED, size: style.size * 0.88, link: link && { ...link } }, out);
      }
      return;
    }
    case 'para':
    case 'note':
      atomize(n.content, style, out);
      out.push({ t: 'br', style });
      return;
    case 'heading':
      atomize(n.content, { ...style, font: 'bold' }, out);
      out.push({ t: 'br', style });
      return;
    case 'list':
      for (const it of n.items) {
        atomize(node1('- '), style, out);
        atomize(it, style, out);
        out.push({ t: 'br', style });
      }
      return;
    case 'pairs':
      for (const [k, v] of n.rows) {
        atomize(k, { ...style, font: 'bold' }, out);
        atomize(node1(': '), style, out);
        atomize(v, style, out);
        out.push({ t: 'br', style });
      }
      return;
    case 'table':
      for (const r of n.rows) {
        r.forEach((c, i) => {
          if (i) atomize(node1(' | '), style, out);
          atomize(c, style, out);
        });
        out.push({ t: 'br', style });
      }
      return;
    case 'figure':
      return atomize(n.picture, style, out);
    case 'image':
      atomize(node1('[' + n.alt + ']'), { ...style, color: MUTED }, out);
      return;
  }
}

function node1(s: string): DocNode {
  return { n: { kind: 'text', text: s } } as DocNode;
}

interface Word {
  frags: Frag[];
  w: number;
}

interface PlacedFrag {
  frag: Frag;
  x: number;
}

interface Line {
  frags: PlacedFrag[];
  w: number;
  h: number;
  size: number;
}

/** Splits a word into pieces that each fit `first` (the room on the current line) and then `width`. */
function splitWord(word: Word, first: number, width: number): Word[] {
  // character by character, keeping each character's fragment
  const chars: Array<{ ch: string; style: Style; w: number }> = [];
  for (const f of word.frags) {
    // a mark is one unit: it is never cut in two
    if (f.style.mark) chars.push({ ch: f.codes, style: f.style, w: f.w });
    else for (const ch of f.codes) chars.push({ ch, style: f.style, w: textWidth(ch, f.style.font, f.style.size) });
  }
  const pieces: Word[] = [];
  let i = 0;
  let room = first;
  while (i < chars.length) {
    // how many chars fit in `room`, and the last separator among them
    let w = 0;
    let fit = 0;
    let sep = 0;
    for (let k = i; k < chars.length; k++) {
      if (w + chars[k].w > room + 1e-9) break;
      w += chars[k].w;
      fit = k - i + 1;
      if ('/-,:;_.'.indexOf(chars[k].ch) >= 0) sep = fit;
    }
    let take = fit;
    if (i + fit < chars.length && sep > 0 && sep >= fit / 2) take = sep;
    if (take === 0) {
      if (room < width - 1e-9) {
        // nothing fits on this line's rest: a fresh line
        pieces.push({ frags: [], w: 0 });
        room = width;
        continue;
      }
      take = 1;
    }
    const slice = chars.slice(i, i + take);
    const frags: Frag[] = [];
    for (const c of slice) {
      const last = frags[frags.length - 1];
      if (last && last.style === c.style) {
        last.codes += c.ch;
        last.w += c.w;
      } else frags.push({ codes: c.ch, style: c.style, w: c.w });
    }
    pieces.push({ frags, w: slice.reduce((a, c) => a + c.w, 0) });
    i += take;
    room = width;
  }
  return pieces;
}

const lineHeight = (size: number): number => size * LEADING;

/** Breaks atoms into lines no wider than `width`. */
function layoutLines(atoms: Atom[], width: number, defaultSize: number): Line[] {
  const lines: Line[] = [];
  let cur: PlacedFrag[] = [];
  let curW = 0;
  let curSize = 0;
  const endLine = (): void => {
    lines.push({ frags: cur, w: curW, h: lineHeight(curSize || defaultSize), size: curSize || defaultSize });
    cur = [];
    curW = 0;
    curSize = 0;
  };
  const put = (w: Word, gap: number): void => {
    curW += gap;
    for (const f of w.frags) {
      cur.push({ frag: f, x: curW });
      curW += f.w;
      curSize = Math.max(curSize, f.style.size);
    }
  };
  let word: Word = { frags: [], w: 0 };
  let space = 0;
  const flushWord = (): void => {
    if (!word.frags.length) return;
    const w = word;
    word = { frags: [], w: 0 };
    const gap = cur.length ? space : 0;
    if (cur.length && curW + gap + w.w <= width + 1e-9) {
      put(w, gap);
    } else if (!cur.length && w.w <= width + 1e-9) {
      put(w, 0);
    } else if (cur.length && w.w <= width + 1e-9) {
      endLine();
      put(w, 0);
    } else {
      // wider than a line: cut it, starting on the rest of the current line
      const first = cur.length ? width - curW - gap : width;
      const pieces = splitWord(w, Math.max(0, first), width);
      pieces.forEach((p, i) => {
        if (i === 0 && cur.length && p.frags.length) put(p, gap);
        else {
          if (cur.length || i > 0) endLine();
          if (p.frags.length) put(p, 0);
        }
      });
    }
    space = 0;
  };
  for (const a of atoms) {
    if (a.t === 'frag') {
      word.frags.push(a.frag);
      word.w += a.frag.w;
    } else if (a.t === 'space') {
      flushWord();
      space += textWidth(' ', a.style.font, a.style.size);
    } else {
      flushWord();
      if (!cur.length) curSize = Math.max(curSize, a.style.size);
      endLine();
      space = 0;
    }
  }
  flushWord();
  if (cur.length || !lines.length) endLine();
  return lines;
}

/** The widest line of `atoms` with no wrapping at all, and the widest word. */
function measureAtoms(atoms: Atom[]): { min: number; max: number } {
  let max = 0;
  let line = 0;
  let min = 0;
  let word = 0;
  for (const a of atoms) {
    if (a.t === 'frag') {
      line += a.frag.w;
      word += a.frag.w;
    } else if (a.t === 'space') {
      min = Math.max(min, word);
      word = 0;
      line += textWidth(' ', a.style.font, a.style.size);
    } else {
      min = Math.max(min, word);
      word = 0;
      max = Math.max(max, line);
      line = 0;
    }
  }
  return { min: Math.max(min, word), max: Math.max(max, line) };
}

// ------------------------------------------------------------------ units

const PAD_X = 3.5;
const PAD_Y = 2.6;
const INDENT = 11;

function lineUnits(lines: Line[], ctx: Ctx, align: 'left' | 'right', width: number, extra?: (page: Page, x: number, y: number, h: number, w: number) => void): Unit[] {
  return lines.map((ln) => ({
    h: ln.h,
    draw: (page: Page, x: number, yTop: number): void => {
      if (extra) extra(page, x, yTop, ln.h, width);
      const off = align === 'right' ? Math.max(0, width - ln.w) : 0;
      const baseline = yTop - ln.size * 0.95 - (ln.h - ln.size * LEADING) / 2;
      let run: { link: LinkSpec; x: number; w: number; size: number; color: Rgb } | null = null;
      const closeRun = (): void => {
        if (!run) return;
        ctx.pending.push({ page, x: run.x, y: baseline - run.size * 0.25, w: run.w, h: run.size * 1.15, to: run.link });
        page.line(run.x, baseline - 1.2, run.x + run.w, baseline - 1.2, run.color, 0.4);
        run = null;
      };
      for (const p of ln.frags) {
        const st = p.frag.style;
        const fx = x + off + p.x;
        page.text(p.frag.codes, fx, baseline, st.font, st.size, st.color);
        if (st.link) {
          // one link area for the words of one link that follow each other on a line
          if (run && run.link === st.link) {
            run.w = fx + p.frag.w - run.x;
            run.size = Math.max(run.size, st.size);
          } else {
            closeRun();
            run = { link: st.link, x: fx, w: p.frag.w, size: st.size, color: st.color };
          }
        } else closeRun();
      }
      closeRun();
    },
  }));
}

/** An inline flow as units. */
function flowUnits(d: DocNode, style: Style, width: number, ctx: Ctx, align: 'left' | 'right'): Unit[] {
  const atoms: Atom[] = [];
  atomize(d, style, atoms);
  return lineUnits(layoutLines(atoms, width, style.size), ctx, align, width);
}

interface Measure {
  min: number;
  max: number;
}

/** Narrowest and widest a node can be (for table columns). */
function measure(d: DocNode, style: Style): Measure {
  const n = d.n;
  switch (n.kind) {
    case 'seq':
    case 'block': {
      let run: Atom[] = [];
      let m: Measure = { min: 0, max: 0 };
      const flush = (): void => {
        const r = measureAtoms(run);
        m = { min: Math.max(m.min, r.min), max: Math.max(m.max, r.max) };
        run = [];
      };
      for (const x of n.items) {
        if (isBlockKind(x.n.kind)) {
          flush();
          const r = measure(x, style);
          m = { min: Math.max(m.min, r.min), max: Math.max(m.max, r.max) };
        } else atomize(x, style, run);
      }
      flush();
      return m;
    }
    case 'para':
    case 'heading':
      return measure(n.content, style);
    case 'note': {
      const r = measure(n.content, style);
      return { min: r.min + 14, max: r.max + 14 };
    }
    case 'list': {
      let m: Measure = { min: 0, max: 0 };
      for (const it of n.items) {
        const r = measure(it, style);
        m = { min: Math.max(m.min, r.min + INDENT), max: Math.max(m.max, r.max + INDENT) };
      }
      return m;
    }
    case 'pairs': {
      let lk = 0;
      let lm = 0;
      let vm: Measure = { min: 0, max: 0 };
      for (const [k, v] of n.rows) {
        const a = measure(k, { ...style, font: 'bold' });
        lk = Math.max(lk, a.max);
        lm = Math.max(lm, a.min);
        const b = measure(v, style);
        vm = { min: Math.max(vm.min, b.min), max: Math.max(vm.max, b.max) };
      }
      return { min: Math.min(lk, 90) + 8 + vm.min, max: lk + 8 + vm.max };
    }
    case 'table': {
      let sum = 0;
      let mn = 0;
      n.columns.forEach((c, i) => {
        let mx = measure(c.label, { ...style, font: 'bold' }).max;
        for (const r of n.rows) mx = Math.max(mx, measure(r[i], style).max);
        sum += mx;
        mn = Math.max(mn, 40);
      });
      return { min: mn, max: sum };
    }
    case 'figure':
      return { min: 80, max: 300 };
    case 'image':
      return { min: 80, max: 300 };
    default: {
      const atoms: Atom[] = [];
      atomize(d, style, atoms);
      return measureAtoms(atoms);
    }
  }
}

/** A node (inline or block) as units in a column of `width`. */
function units(d: DocNode, style: Style, width: number, ctx: Ctx, align: 'left' | 'right' = 'left'): Unit[] {
  const n = d.n;
  switch (n.kind) {
    case 'seq':
    case 'block': {
      const out: Unit[] = [];
      let run: DocNode[] = [];
      const flush = (): void => {
        if (!run.length) return;
        const atoms: Atom[] = [];
        for (const x of run) atomize(x, style, atoms);
        // a run of only empty text makes no line
        if (atoms.some((a) => a.t !== 'space')) out.push(...lineUnits(layoutLines(atoms, width, style.size), ctx, align, width));
        run = [];
      };
      for (const x of n.items) {
        if (isBlockKind(x.n.kind)) {
          flush();
          out.push(...units(x, style, width, ctx, align));
        } else run.push(x);
      }
      flush();
      return out;
    }
    case 'para': {
      const s = n.className.split(' ').indexOf('none') >= 0 ? { ...style, color: MUTED, font: 'italic' as PdfFont } : style;
      const u = flowUnits(n.content, s, width, ctx, align);
      if (u.length) u.push({ h: style.size * 0.45, draw: () => undefined });
      return u;
    }
    case 'note': {
      const inner = width - 16;
      const ls = lineUnits(layoutLines(atomsOf(n.content, style), inner, style.size), ctx, align, inner);
      const wrapped: Unit[] = ls.map((u, i) => ({
        h: u.h + (i === 0 ? 4 : 0) + (i === ls.length - 1 ? 4 : 0),
        draw: (page: Page, x: number, yTop: number): void => {
          const top = i === 0 ? 4 : 0;
          const bottom = i === ls.length - 1 ? 4 : 0;
          const h = u.h + top + bottom;
          page.rect(x, yTop - h, width, h, NOTE_BG, null);
          page.rect(x, yTop - h, 3, h, NOTE_BAR, null);
          u.draw(page, x + 12, yTop - top);
        },
      }));
      wrapped.push({ h: style.size * 0.6, draw: () => undefined });
      return wrapped;
    }
    case 'heading': {
      const size = n.level === 3 ? 12 : 10.5;
      const ls = flowUnits(n.content, { ...style, font: 'bold', size, color: [0.1, 0.2, 0.32] }, width, ctx, 'left');
      if (!ls.length) return [];
      const first = ls[0];
      ls[0] = { ...first, h: first.h + size * 0.5, anchor: n.id || undefined, keepNext: true, draw: (page, x, yTop) => first.draw(page, x, yTop - size * 0.5) };
      ls[ls.length - 1] = { ...ls[ls.length - 1], keepNext: true };
      return ls;
    }
    case 'list': {
      const out: Unit[] = [];
      for (const it of n.items) {
        const inner = units(it, style, width - INDENT, ctx, align);
        inner.forEach((u, i) => {
          out.push({
            h: u.h,
            draw: (page: Page, x: number, yTop: number): void => {
              if (i === 0) page.text('\x95', x + 2, yTop - style.size * 0.95, 'regular', style.size, style.color);
              u.draw(page, x + INDENT, yTop);
            },
            anchor: u.anchor,
          });
        });
      }
      if (out.length) out.push({ h: style.size * 0.4, draw: () => undefined });
      return out;
    }
    case 'pairs': {
      let lk = 0;
      for (const [k] of n.rows) lk = Math.max(lk, measure(k, { ...style, font: 'bold' }).max);
      const labelW = Math.min(lk + 6, width * 0.36);
      const out: Unit[] = [];
      for (const [k, v] of n.rows) {
        const ku = units(k, { ...style, font: 'bold', color: [0.23, 0.28, 0.32] }, labelW - 6, ctx);
        const vu = units(v, style, width - labelW - 8, ctx);
        out.push(sideBySide([ku, vu], [0, labelW + 8], 0, 1.5));
      }
      if (out.length) out.push({ h: style.size * 0.5, draw: () => undefined });
      return out;
    }
    case 'table':
      return tableUnits(n, style, width, ctx);
    case 'figure': {
      const out = units(n.picture, style, width, ctx);
      const orient = out.length && out[0].orient;
      if (n.caption) out.push(...flowUnits(n.caption, { ...style, font: 'italic', size: style.size * 0.92, color: MUTED }, orient ? A4_H - 2 * MARGIN_X : width, ctx, 'left'));
      out.push({ h: style.size, draw: () => undefined });
      if (orient) for (const u of out) u.orient = 'landscape';
      return out;
    }
    case 'image': {
      const pic = n.key ? ctx.pictures.get(n.key) : undefined;
      if (!pic) {
        return flowUnits(node1('[Diagram not included: ' + (n.alt || 'picture') + ']'), { ...style, font: 'italic', color: MUTED }, width, ctx, 'left');
      }
      for (const o of pic.omitted) ctx.omitted.add(o);
      const maxH = ctx.contentH - 30;
      let sz = pictureSize(pic, width, maxH);
      let orient: 'landscape' | undefined;
      if (!ctx.sectionLandscape && pic.width > pic.height) {
        // a wide diagram on a landscape page of its own, when that shows it clearly larger
        const land = pictureSize(pic, A4_H - 2 * MARGIN_X, A4_W - MARGIN_TOP - MARGIN_BOTTOM - 40);
        if (land.scale >= sz.scale * 1.25) {
          sz = land;
          orient = 'landscape';
        }
      }
      return [
        {
          h: sz.h + 6,
          tall: true,
          orient,
          draw: (page: Page, x: number, yTop: number): void => {
            page.rect(x, yTop - sz.h - 0.5, sz.w, sz.h + 1, null, RULE, 0.4);
            drawPicture(page, pic, x, yTop, sz.scale);
          },
        },
      ];
    }
    default:
      return flowUnits(d, style, width, ctx, align);
  }
}

function atomsOf(d: DocNode, style: Style): Atom[] {
  const a: Atom[] = [];
  atomize(d, style, a);
  return a;
}

/** Columns of units side by side as one unit (a pairs row, a table row without borders). */
function sideBySide(cols: Unit[][], xs: number[], padTop: number, padBottom: number): Unit {
  const hs = cols.map((c) => c.reduce((a, u) => a + u.h, 0));
  const h = Math.max(0, ...hs) + padTop + padBottom;
  const draw = (page: Page, x: number, yTop: number): void => {
    cols.forEach((c, i) => {
      let y = yTop - padTop;
      for (const u of c) {
        u.draw(page, x + xs[i], y);
        y -= u.h;
      }
    });
  };
  return { h, draw };
}

// ------------------------------------------------------------------ tables

function tableUnits(n: Extract<NodeData, { kind: 'table' }>, style: Style, width: number, ctx: Ctx): Unit[] {
  const compact = n.className.split(' ').indexOf('compact') >= 0;
  const size = compact ? 8 : 9;
  const st: Style = { ...style, size };
  const cols = n.columns;
  const hasBlank = cols.some((c) => c.blank);
  // column widths from the content
  const ms = cols.map((c, ci) => {
    if (c.blank) return { min: 58, max: 58 };
    const hm = measure(c.label, { ...st, font: 'bold' });
    let mn = hm.min;
    let mx = hm.max;
    for (const r of n.rows) {
      const m = measure(r[ci], st);
      mn = Math.max(mn, c.nowrap ? m.max : Math.min(m.min, 80));
      mx = Math.max(mx, m.max);
    }
    return { min: mn + 2 * PAD_X, max: Math.max(mx, mn) + 2 * PAD_X };
  });
  const widths = columnWidths(ms, width);
  const xs: number[] = [];
  let acc = 0;
  for (const w of widths) {
    xs.push(acc);
    acc += w;
  }
  const out: Unit[] = [];
  if (n.caption) out.push(...flowUnits(n.caption, { ...st, font: 'bold', size: size + 0.5 }, width, ctx, 'left').map((u) => ({ ...u, keepNext: true })));
  const rowUnit = (cells: DocNode[], header: boolean, header0?: Unit): Unit => {
    const cellUnits = cells.map((cell, ci) => units(cell, header ? { ...st, font: 'bold' } : st, widths[ci] - 2 * PAD_X, ctx, cols[ci].numeric ? 'right' : 'left').filter((u) => u.h > 0 || true));
    return buildRow(cellUnits, widths, xs, header, hasBlank && !header, header0);
  };
  const head = rowUnit(
    cols.map((c) => c.label),
    true,
  );
  out.push(head);
  for (const r of n.rows) out.push(rowUnit(r as DocNode[], false, head));
  out.push({ h: 9, draw: () => undefined });
  return out;
}

/** Widths for the columns: natural when they fit, else the narrowest plus a share of what is left. */
function columnWidths(ms: Array<{ min: number; max: number }>, avail: number): number[] {
  const sumMax = ms.reduce((a, m) => a + m.max, 0);
  const sumMin = ms.reduce((a, m) => a + m.min, 0);
  if (sumMax <= avail) {
    const extra = avail - sumMax;
    // spread what is left over the columns, in proportion to their natural width
    return ms.map((m) => m.max + (sumMax > 0 ? (extra * m.max) / sumMax : extra / ms.length));
  }
  if (sumMin >= avail) {
    // even the narrowest do not fit: shrink them in proportion
    return ms.map((m) => (m.min * avail) / sumMin);
  }
  const room = avail - sumMin;
  const want = ms.reduce((a, m) => a + (m.max - m.min), 0);
  return ms.map((m) => m.min + (want > 0 ? (room * (m.max - m.min)) / want : 0));
}

function buildRow(cells: Unit[][], widths: number[], xs: number[], header: boolean, writeRoom: boolean, header0?: Unit): Unit {
  const inner = cells.map((c) => c.reduce((a, u) => a + u.h, 0));
  const h = Math.max(0, ...inner) + 2 * PAD_Y + (writeRoom ? 14 : 0);
  const total = widths.reduce((a, b) => a + b, 0);
  const draw = (page: Page, x: number, yTop: number): void => {
    if (header) page.rect(x, yTop - h, total, h, HEAD_BG, null);
    cells.forEach((c, i) => {
      let y = yTop - PAD_Y;
      for (const u of c) {
        u.draw(page, x + xs[i] + PAD_X, y);
        y -= u.h;
      }
    });
    // the grid
    page.line(x, yTop, x + total, yTop, RULE, 0.4);
    page.line(x, yTop - h, x + total, yTop - h, RULE, 0.4);
    for (let i = 0; i <= widths.length; i++) {
      const vx = x + (i < widths.length ? xs[i] : total);
      page.line(vx, yTop, vx, yTop - h, RULE, 0.4);
    }
  };
  const unit: Unit = { h, draw, header: header ? undefined : header0, keepNext: header };
  // a row taller than a page is split by lines
  if (!header) {
    unit.split = (avail: number): [Unit, Unit | null] | null => {
      const room = avail - 2 * PAD_Y;
      if (room < 12) return null;
      const heads: Unit[][] = [];
      const rests: Unit[][] = [];
      let any = false;
      for (const c of cells) {
        let used = 0;
        let k = 0;
        while (k < c.length && used + c[k].h <= room) used += c[k++].h;
        heads.push(c.slice(0, k));
        rests.push(c.slice(k));
        if (k > 0) any = true;
      }
      if (!any) return null;
      const restLeft = rests.some((r) => r.length);
      const a = buildRow(heads, widths, xs, false, false, header0);
      const b = restLeft ? buildRow(rests, widths, xs, false, false, header0) : null;
      return [a, b];
    };
  }
  return unit;
}

// ------------------------------------------------------------------ the flow

class Flow {
  page!: Page;
  y = 0;
  landscape = false;
  /** the orientation the section asks for (a diagram may take a landscape page of its own in between) */
  sectionLandscape = false;
  readonly anchors = new Map<string, { page: number; y: number }>();
  /** the header units already drawn on the current page */
  private headers = new Set<Unit>();

  constructor(
    readonly doc: PdfDocument,
    readonly ctx: Ctx,
  ) {}

  get pageIndex(): number {
    return this.doc.pages.length - 1;
  }

  get width(): number {
    return this.page.width - 2 * MARGIN_X;
  }

  newPage(landscape: boolean): void {
    this.landscape = landscape;
    this.page = this.doc.addPage(landscape ? A4_H : A4_W, landscape ? A4_W : A4_H);
    this.y = this.page.height - MARGIN_TOP;
    this.headers = new Set();
    this.ctx.contentW = this.page.width - 2 * MARGIN_X;
    this.ctx.contentH = this.page.height - MARGIN_TOP - MARGIN_BOTTOM;
  }

  get bottom(): number {
    return MARGIN_BOTTOM;
  }

  get free(): number {
    return this.y - this.bottom;
  }

  place(list: Unit[]): void {
    for (let i = 0; i < list.length; i++) this.placeOne(list[i], list[i + 1]);
  }

  private placeOne(u: Unit, next?: Unit): void {
    if (u.orient === 'landscape' && !this.landscape) this.newPage(true);
    else if (!u.orient && this.landscape !== this.sectionLandscape) this.newPage(this.sectionLandscape);
    const fullH = this.ctx.contentH;
    let need = u.h + (u.keepNext && next ? Math.min(next.h, 60) : 0);
    const hdr = u.header && !this.headers.has(u.header) ? u.header : undefined;
    if (hdr) need += hdr.h;
    if (need > this.free + 1e-6) {
      if (u.split && u.h > fullH * 0.6 && this.free > 40) {
        // a very tall row starts here and goes on
        const hh = hdr ? hdr.h : 0;
        const parts = u.split(this.free - hh);
        if (parts) {
          this.draw(parts[0], hdr);
          if (parts[1]) {
            this.newPage(this.landscape);
            this.placeOne(parts[1], undefined);
          }
          return;
        }
      }
      if (this.free < fullH - 1e-6) {
        this.newPage(this.landscape);
        const h2 = u.header && !this.headers.has(u.header) ? u.header : undefined;
        if (u.split && u.h + (h2 ? h2.h : 0) > fullH) {
          const parts = u.split(fullH - (h2 ? h2.h : 0));
          if (parts) {
            this.draw(parts[0], h2);
            if (parts[1]) {
              this.newPage(this.landscape);
              this.placeOne(parts[1], undefined);
            }
            return;
          }
        }
        this.draw(u, h2);
        return;
      }
    }
    this.draw(u, hdr);
  }

  private draw(u: Unit, hdr?: Unit): void {
    if (hdr) {
      hdr.draw(this.page, MARGIN_X, this.y);
      this.y -= hdr.h;
      this.headers.add(hdr);
    }
    if (u.anchor) this.anchors.set(u.anchor, { page: this.pageIndex, y: Math.min(this.page.height, this.y + 6) });
    u.draw(this.page, MARGIN_X, this.y);
    this.y -= u.h;
    if (u.header === undefined && !this.headers.has(u)) this.headers.add(u);
  }
}

// ------------------------------------------------------------------ the document

const HEX = /^([0-9a-fA-F]{2})+$/;

/** The document as a PDF file. */
export function pdfDocument(spec: DocSpec, opts: PdfOptions = {}): Uint8Array {
  checkAnchors(spec);
  const doc = new PdfDocument();
  const ctx: Ctx = { pictures: opts.pictures || new Map(), pending: [], deferred: [], contentW: 0, contentH: 0, omitted: new Set(), sectionLandscape: false };
  const flow = new Flow(doc, ctx);
  anchorsOf.set(ctx, flow);
  const body = base(BODY);
  const title = markInvisible(spec.title);

  // ---- cover
  flow.newPage(false);
  flow.y -= 40;
  const titleUnits = flowUnits(node1(spec.title), { ...body, font: 'bold', size: 24, color: [0.1, 0.2, 0.32] }, flow.width, ctx, 'left');
  flow.place(titleUnits);
  if (spec.subtitle) flow.place(flowUnits(node1(spec.subtitle), { ...body, size: 13, color: MUTED }, flow.width, ctx, 'left'));
  flow.y -= 16;
  if (spec.meta && spec.meta.length) {
    const rows = spec.meta.map(([k, v]) => [node(k), orNone(v)] as const);
    flow.place(units({ n: { kind: 'pairs', className: 'meta', rows } } as DocNode, body, flow.width, ctx));
  }
  if (spec.intro) {
    flow.y -= 10;
    flow.place(units(bodyNode(spec.intro), body, flow.width, ctx));
  }

  // ---- contents
  flow.newPage(false);
  flow.place(headingUnits('Contents', 16, ctx, flow.width, 'contents'));
  flow.y -= 6;
  const tocEntries: Array<{ id: string; title: string; level: number }> = [];
  for (const s of spec.sections) {
    tocEntries.push({ id: s.id, title: s.title, level: 0 });
    for (const p of s.parts || []) tocEntries.push({ id: p.id, title: p.title, level: 1 });
  }
  for (const e of tocEntries) flow.place(tocUnits(e, flow.width, ctx));

  // ---- sections
  const outline: OutlineItem[] = [];
  for (const s of spec.sections) {
    flow.sectionLandscape = !!s.landscape;
    ctx.sectionLandscape = flow.sectionLandscape;
    flow.newPage(!!s.landscape);
    const item: OutlineItem = { title: markInvisible(s.title), page: flow.pageIndex, y: flow.page.height - MARGIN_TOP + 10, children: [] };
    outline.push(item);
    flow.place(headingUnits(s.title, 16, ctx, flow.width, s.id));
    flow.page.line(MARGIN_X, flow.y + 2, MARGIN_X + flow.width, flow.y + 2, [0.1, 0.2, 0.32], 1);
    flow.y -= 8;
    flow.place(units(bodyNode(s.body), body, flow.width, ctx));
    for (const p of s.parts || []) {
      flow.y -= 8;
      const need = 60;
      if (flow.free < need || flow.landscape !== flow.sectionLandscape) flow.newPage(flow.sectionLandscape);
      (item.children as OutlineItem[]).push({ title: markInvisible(p.title), page: flow.pageIndex, y: flow.y + 10 });
      flow.place(headingUnits(p.title, 12.5, ctx, flow.width, p.id));
      flow.place(units(bodyNode(p.body), body, flow.width, ctx));
    }
    if (!item.children || !item.children.length) delete item.children;
  }

  // ---- resolve links, table of contents numbers, footers
  for (const l of ctx.pending) {
    if (!l.to) continue;
    if ('uri' in l.to) l.page.link(l.x, l.y, l.w, l.h, { uri: l.to.uri });
    else {
      const a = flow.anchors.get(l.to.ref);
      if (a) l.page.link(l.x, l.y, l.w, l.h, { page: a.page, y: a.y });
    }
  }
  for (const f of ctx.deferred) f();
  doc.outline = outline.filter((o) => true);
  const total = doc.pages.length;
  doc.pages.forEach((p, i) => {
    const y = 28;
    const label = toWinAnsi('Page ' + (i + 1) + ' of ' + total);
    const lw = textWidth(label, 'regular', 8);
    p.line(MARGIN_X, y + 11, p.width - MARGIN_X, y + 11, RULE, 0.4);
    p.text(label, p.width - MARGIN_X - lw, y, 'regular', 8, MUTED);
    // the title, cut to the room that is left
    let t = toWinAnsi(spec.title).replace(/\n/g, ' ');
    const room = p.width - 2 * MARGIN_X - lw - 16;
    if (textWidth(t, 'regular', 8) > room) {
      const cut = cutAt(t, 'regular', 8, room - textWidth('...', 'regular', 8), false);
      t = t.slice(0, Math.max(0, cut)) + '...';
    }
    p.text(t, MARGIN_X, y, 'regular', 8, MUTED);
  });
  void ctx.omitted;
  const id = opts.fingerprint && HEX.test(opts.fingerprint) ? opts.fingerprint.toLowerCase() : undefined;
  return doc.build({ title, id, compress: opts.compress });
}

function headingUnits(text: string, size: number, ctx: Ctx, width: number, anchor: string): Unit[] {
  const ls = flowUnits(node1(text), { ...base(size), font: 'bold', color: [0.1, 0.2, 0.32] }, width, ctx, 'left');
  if (ls.length) {
    ls[0] = { ...ls[0], anchor, keepNext: true };
    ls[ls.length - 1] = { ...ls[ls.length - 1], keepNext: true };
  }
  return ls;
}

function tocUnits(e: { id: string; title: string; level: number }, width: number, ctx: Ctx): Unit[] {
  const indent = e.level * 16;
  const numW = 28;
  const st: Style = { ...base(e.level ? 9.5 : 10.5), font: e.level ? 'regular' : 'bold' };
  const lines = layoutLines(atomsOf(node1(e.title), st), width - indent - numW, st.size);
  return lines.map((ln, i) => ({
    h: ln.h + (i === lines.length - 1 ? (e.level ? 1 : 3) : 0),
    draw: (page: Page, x: number, yTop: number): void => {
      const baseline = yTop - ln.size * 0.95;
      for (const p of ln.frags) page.text(p.frag.codes, x + indent + p.x, baseline, st.font, st.size, LINK);
      ctx.pending.push({ page, x: x + indent, y: baseline - 3, w: width - indent, h: ln.size * 1.3, to: { ref: e.id } });
      if (i === 0) {
        ctx.deferred.push(() => {
          const a = ctxAnchor(ctx, e.id);
          if (a === undefined) return;
          const label = toWinAnsi(String(a + 1));
          page.text(label, x + width - textWidth(label, st.font, st.size), baseline, st.font, st.size, BLACK);
        });
      }
    },
  }));
}

// the table of contents needs the anchors, which the flow holds; the flow is reachable through a side table
const anchorsOf = new WeakMap<Ctx, Flow>();
function ctxAnchor(ctx: Ctx, id: string): number | undefined {
  const f = anchorsOf.get(ctx);
  const a = f ? f.anchors.get(id) : undefined;
  return a ? a.page : undefined;
}

void codeWidth;
void num;
void (null as unknown as Body);
void (null as unknown as DocColumn);
