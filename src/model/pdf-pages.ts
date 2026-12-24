/**
 * Pages of a PDF: a content-stream builder per page, link annotations, an
 * outline, and the assembly into a file. DOM-free. The layout (pdf-doc.ts)
 * draws through `Page`; nothing here knows the document tree.
 *
 * What a file holds, and nothing else: a catalog, a page tree, pages with
 * their content streams, the four standard fonts, link annotations (/GoTo
 * destinations and validated /URI), an outline, /Info with the title. No
 * script, action other than a link, form, file, encryption or metadata.
 */
import { VECTOR_LAYERS, VectorLayer } from './vector-picture';
import { PdfFile, num, pdfName, pdfString, pdfTextString } from './pdf-file';
import { zlibCompress } from './pdf-deflate';
import { FONTS, FONT_ORDER, PdfFont } from './pdf-fonts';

/** A colour: red, green and blue, each 0-1. */
export type Rgb = readonly [number, number, number];

/** "#rgb", "#rrggbb" or a few names as a colour; null for anything else. */
export function parseColor(c: string | null | undefined): Rgb | null {
  if (!c) return null;
  const m = /^#([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(c.trim());
  if (m) {
    const h = m[1].length === 3 ? m[1].replace(/./g, (x) => x + x) : m[1];
    return [parseInt(h.slice(0, 2), 16) / 255, parseInt(h.slice(2, 4), 16) / 255, parseInt(h.slice(4, 6), 16) / 255];
  }
  const rgb = /^rgba?\(\s*([0-9.]+)\s*,\s*([0-9.]+)\s*,\s*([0-9.]+)/i.exec(c.trim());
  if (rgb) return [Math.min(255, +rgb[1]) / 255, Math.min(255, +rgb[2]) / 255, Math.min(255, +rgb[3]) / 255];
  const names: { [k: string]: Rgb } = { black: [0, 0, 0], white: [1, 1, 1], red: [1, 0, 0], green: [0, 0.5, 0], blue: [0, 0, 1], gray: [0.5, 0.5, 0.5], grey: [0.5, 0.5, 0.5] };
  return names[c.trim().toLowerCase()] || null;
}

const rgbOps = (c: Rgb): string => num(c[0], 3) + ' ' + num(c[1], 3) + ' ' + num(c[2], 3);

/** Where a link goes: a place in this file (page index from 0, and the y on it), or an absolute URL the caller validated. */
export type LinkTarget = { page: number; y: number } | { uri: string };

interface PageLink {
  x: number;
  y: number;
  w: number;
  h: number;
  to: LinkTarget;
}

/** One page: its size in points (origin bottom left) and what is drawn on it. */
export class Page {
  private ops: string[] = [];
  readonly links: PageLink[] = [];
  /** graphics states for transparency, by name "GS<fill>_<stroke>" (thousandths): fill and stroke opacity */
  readonly alphas = new Map<string, [number, number]>();
  /** the layers (optional content) the page draws on */
  readonly layers = new Set<VectorLayer>();
  /** for a state that is set once: the graphics state is saved and restored around each drawing */
  constructor(
    readonly width: number,
    readonly height: number,
  ) {}

  /** Text of WinAnsi codes at (x, y) (baseline left). */
  text(codes: string, x: number, y: number, font: PdfFont, size: number, color: Rgb = [0, 0, 0]): void {
    if (codes === '') return;
    this.ops.push(`BT ${rgbOps(color)} rg /${FONTS[font].res} ${num(size, 2)} Tf ${num(x, 2)} ${num(y, 2)} Td ${pdfString(codes)} Tj ET`);
  }

  /** A filled and/or stroked rectangle. */
  rect(x: number, y: number, w: number, h: number, fill?: Rgb | null, stroke?: Rgb | null, lineWidth = 0.5): void {
    if (!fill && !stroke) return;
    let o = '';
    if (fill) o += rgbOps(fill) + ' rg ';
    if (stroke) o += rgbOps(stroke) + ' RG ' + num(lineWidth, 2) + ' w ';
    o += `${num(x, 2)} ${num(y, 2)} ${num(w, 2)} ${num(h, 2)} re ` + (fill && stroke ? 'B' : fill ? 'f' : 'S');
    this.ops.push(o);
  }

  line(x1: number, y1: number, x2: number, y2: number, stroke: Rgb = [0, 0, 0], lineWidth = 0.5): void {
    this.ops.push(`${rgbOps(stroke)} RG ${num(lineWidth, 2)} w ${num(x1, 2)} ${num(y1, 2)} m ${num(x2, 2)} ${num(y2, 2)} l S`);
  }

  /**
   * The name of the graphics state with these opacities (0-1), registered. Opacities are rounded to
   * thousandths (as the SVG export writes them); one that is above 0 never becomes 0 (a faint tint
   * stays visible), and a state used again is the same one (the name is made of its values).
   */
  alpha(fill: number, stroke: number): string {
    const q = (v: number): number => {
      const c = Number.isFinite(v) ? Math.max(0, Math.min(1, v)) : 1;
      const r = Math.round(c * 1000);
      return c > 0 && r === 0 ? 1 : r;
    };
    const f = q(fill);
    const s = q(stroke);
    const name = 'GS' + f + '_' + s;
    this.alphas.set(name, [f / 1000, s / 1000]);
    return name;
  }

  /** What is drawn until `endLayer` is on this layer: a reader's layer panel shows and hides it. Layers don't nest. */
  beginLayer(layer: VectorLayer): void {
    this.layers.add(layer);
    this.ops.push(`/OC /OC_${layer} BDC`);
  }

  endLayer(): void {
    this.ops.push('EMC');
  }

  /** Raw content-stream operators built by the layout from numbers it formatted with `num` (never from text). */
  raw(op: string): void {
    this.ops.push(op);
  }

  /** A clickable area. */
  link(x: number, y: number, w: number, h: number, to: LinkTarget): void {
    this.links.push({ x, y, w, h, to });
  }

  content(): string {
    return this.ops.join('\n') + '\n';
  }
}

/** An outline entry: its title (Unicode), the page and y it goes to, and its children. */
export interface OutlineItem {
  title: string;
  page: number;
  y: number;
  children?: OutlineItem[];
}

export interface PdfOptions {
  /** /Info /Title (Unicode) */
  title: string;
  /** hex digits for the file /ID (from the model's fingerprint); none: no /ID */
  id?: string;
  /** compress the content streams (default true) */
  compress?: boolean;
}

export class PdfDocument {
  readonly pages: Page[] = [];
  outline: OutlineItem[] = [];

  addPage(width: number, height: number): Page {
    const p = new Page(width, height);
    this.pages.push(p);
    return p;
  }

  build(opts: PdfOptions): Uint8Array {
    const f = new PdfFile();
    const root = f.reserve();
    const info = f.reserve();
    const pagesObj = f.reserve();
    const fontObjs: { [res: string]: number } = {};
    for (const k of FONT_ORDER) fontObjs[FONTS[k].res] = f.add(`<< /Type /Font /Subtype /Type1 /BaseFont ${pdfName(FONTS[k].base)} /Encoding /WinAnsiEncoding >>`);
    const fontDict = '<< ' + FONT_ORDER.map((k) => `/${FONTS[k].res} ${fontObjs[FONTS[k].res]} 0 R`).join(' ') + ' >>';
    const pageObjs = this.pages.map(() => f.reserve());
    const compress = opts.compress !== false;
    // the layers (optional content groups) of all pages, each one object: hiding it in the reader hides it on every page
    const layers = (Object.keys(VECTOR_LAYERS) as VectorLayer[]).filter((l) => this.pages.some((p) => p.layers.has(l)));
    const layerObjs = new Map(layers.map((l) => [l, f.add(`<< /Type /OCG /Name ${pdfTextString(VECTOR_LAYERS[l])} >>`)] as const));

    this.pages.forEach((p, i) => {
      const raw = new Uint8Array(p.content().length);
      const c = p.content();
      for (let k = 0; k < c.length; k++) raw[k] = c.charCodeAt(k) & 0xff;
      const data = compress ? zlibCompress(raw) : raw;
      const contents = f.addStream(compress ? '/Filter /FlateDecode' : '', data);
      const annots: number[] = [];
      for (const l of p.links) {
        const rect = `/Rect [${num(l.x, 2)} ${num(l.y, 2)} ${num(l.x + l.w, 2)} ${num(l.y + l.h, 2)}]`;
        let action: string;
        if ('uri' in l.to) action = `/A << /S /URI /URI ${pdfString(asciiUri(l.to.uri))} >>`;
        else {
          const target = Math.max(0, Math.min(this.pages.length - 1, l.to.page));
          action = `/Dest [${pageObjs[target]} 0 R /XYZ 0 ${num(l.to.y, 2)} null]`;
        }
        annots.push(f.add(`<< /Type /Annot /Subtype /Link ${rect} /Border [0 0 0] ${action} >>`));
      }
      f.set(pageObjs[i], `<< /Type /Page /Parent ${pagesObj} 0 R /MediaBox [0 0 ${num(p.width, 2)} ${num(p.height, 2)}] /Resources << /Font ${fontDict}${p.alphas.size ? ' /ExtGState << ' + Array.from(p.alphas.keys()).sort().map((k) => `/${k} << /ca ${num((p.alphas.get(k) as [number, number])[0], 3)} /CA ${num((p.alphas.get(k) as [number, number])[1], 3)} >>`).join(' ') + ' >>' : ''}${p.layers.size ? ' /Properties << ' + layers.filter((l) => p.layers.has(l)).map((l) => `/OC_${l} ${layerObjs.get(l)} 0 R`).join(' ') + ' >>' : ''} >> /Contents ${contents} 0 R` + (annots.length ? ` /Annots [${annots.map((a) => a + ' 0 R').join(' ')}]` : '') + ' >>');
    });
    f.set(pagesObj, `<< /Type /Pages /Count ${this.pages.length} /Kids [${pageObjs.map((o) => o + ' 0 R').join(' ')}] >>`);

    // the outline
    let outlines = 0;
    if (this.outline.length) {
      outlines = f.reserve();
      const count = this.writeOutline(f, this.outline, outlines, pageObjs);
      f.set(outlines, `<< /Type /Outlines /First ${count.first} 0 R /Last ${count.last} 0 R /Count ${count.total} >>`);
    }
    f.set(info, `<< /Title ${pdfTextString(opts.title)} /Producer ${pdfTextString('NetAtlas')} >>`);
    f.set(root, `<< /Type /Catalog /Pages ${pagesObj} 0 R${outlines ? ` /Outlines ${outlines} 0 R /PageMode /UseOutlines` : ''}${layers.length ? ` /OCProperties << /OCGs [${layers.map((l) => layerObjs.get(l) + ' 0 R').join(' ')}] /D << /Order [${layers.map((l) => layerObjs.get(l) + ' 0 R').join(' ')}] >> >>` : ''} >>`);
    return f.build(root, info, opts.id);
  }

  private writeOutline(f: PdfFile, items: OutlineItem[], parent: number, pageObjs: number[]): { first: number; last: number; total: number } {
    const nums = items.map(() => f.reserve());
    let total = items.length;
    items.forEach((it, i) => {
      const page = pageObjs[Math.max(0, Math.min(pageObjs.length - 1, it.page))];
      let kids = '';
      if (it.children && it.children.length) {
        const k = this.writeOutline(f, it.children, nums[i], pageObjs);
        kids = ` /First ${k.first} 0 R /Last ${k.last} 0 R /Count ${k.total}`;
        total += k.total;
      }
      f.set(nums[i], `<< /Title ${pdfTextString(it.title)} /Parent ${parent} 0 R` + (i > 0 ? ` /Prev ${nums[i - 1]} 0 R` : '') + (i < items.length - 1 ? ` /Next ${nums[i + 1]} 0 R` : '') + ` /Dest [${page} 0 R /XYZ 0 ${num(it.y, 2)} null]` + kids + ' >>');
    });
    return { first: nums[0], last: nums[nums.length - 1], total };
  }
}

/** A URL as ASCII bytes: anything outside printable ASCII or a space is percent-encoded (UTF-8), so the string holds no control character. */
export function asciiUri(u: string): string {
  let out = '';
  for (const ch of u) {
    const cp = ch.codePointAt(0) as number;
    if (cp > 32 && cp < 127 && ch !== '\\') out += ch;
    else for (const b of utf8Bytes(cp)) out += '%' + b.toString(16).toUpperCase().padStart(2, '0');
  }
  return out;
}

function utf8Bytes(cp: number): number[] {
  if (cp >= 0xd800 && cp <= 0xdfff) cp = 0xfffd;
  if (cp < 0x80) return [cp];
  if (cp < 0x800) return [0xc0 | (cp >> 6), 0x80 | (cp & 63)];
  if (cp < 0x10000) return [0xe0 | (cp >> 12), 0x80 | ((cp >> 6) & 63), 0x80 | (cp & 63)];
  return [0xf0 | (cp >> 18), 0x80 | ((cp >> 12) & 63), 0x80 | ((cp >> 6) & 63), 0x80 | (cp & 63)];
}
