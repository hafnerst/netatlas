/**
 * Draws a VectorPicture (model/vector-picture.ts) into a page: shapes as
 * paths, text in the standard fonts, scaled into a box with its aspect kept.
 * DOM-free. Every number goes through `num`, every text through toWinAnsi,
 * so what a picture holds (the model's labels) can't add an operator.
 */
import { VectorLayer, VectorPicture, VectorShape, VectorText, Rgb as Rgb255 } from './vector-picture';
import { Page, Rgb } from './pdf-pages';
import { num } from './pdf-file';
import { toWinAnsiRuns } from './pdf-text';
import { FONTS, PdfFont, textWidth } from './pdf-fonts';
import { pdfString } from './pdf-file';

const col = (c: Rgb255): Rgb => [c[0] / 255, c[1] / 255, c[2] / 255];
const rg = (c: Rgb): string => num(c[0], 3) + ' ' + num(c[1], 3) + ' ' + num(c[2], 3);

/** The size a picture takes in a box of `maxW` × `maxH` points: scaled down (never up past 1.5 times) with its aspect kept. */
export function pictureSize(p: VectorPicture, maxW: number, maxH: number): { w: number; h: number; scale: number } {
  const pw = p.width > 0 ? p.width : 1;
  const ph = p.height > 0 ? p.height : 1;
  const scale = Math.min(maxW / pw, maxH / ph, 1.5);
  return { w: pw * scale, h: ph * scale, scale };
}

function drawShape(page: Page, s: VectorShape): void {
  const fill = s.fill && s.fillOpacity > 0 ? s.fill : null;
  const stroke = s.stroke && s.strokeOpacity > 0 && s.strokeWidth > 0 ? s.stroke : null;
  if (!fill && !stroke) return;
  let o = 'q ';
  if (s.fillOpacity < 1 || s.strokeOpacity < 1) o += '/' + page.alpha(s.fillOpacity, s.strokeOpacity) + ' gs ';
  if (fill) o += rg(col(fill)) + ' rg ';
  if (stroke) {
    o += rg(col(stroke)) + ' RG ' + num(s.strokeWidth, 3) + ' w ';
    o += (s.cap === 'round' ? '1' : s.cap === 'square' ? '2' : '0') + ' J ' + (s.join === 'round' ? '1' : s.join === 'bevel' ? '2' : '0') + ' j ';
    const dash = s.dash.filter((d) => Number.isFinite(d) && d >= 0);
    if (dash.length && dash.some((d) => d > 0)) o += '[' + dash.map((d) => num(d, 3)).join(' ') + '] 0 d ';
  }
  for (const op of s.ops) {
    if (op[0] === 'M') o += `${num(op[1])} ${num(op[2])} m `;
    else if (op[0] === 'L') o += `${num(op[1])} ${num(op[2])} l `;
    else if (op[0] === 'C') o += `${num(op[1])} ${num(op[2])} ${num(op[3])} ${num(op[4])} ${num(op[5])} ${num(op[6])} c `;
    else o += 'h ';
  }
  o += fill && stroke ? (s.evenOdd ? 'B*' : 'B') : fill ? (s.evenOdd ? 'f*' : 'f') : 'S';
  page.raw(o + ' Q');
}

function fontOf(t: VectorText): PdfFont {
  return t.mono ? 'mono' : t.bold ? 'bold' : t.italic ? 'italic' : 'regular';
}

const MARK_COLOR: Rgb255 = [190, 25, 25];

function drawText(page: Page, t: VectorText): void {
  // the text in runs: a mark ("<U+202E>") is Courier in red, as in the document's text, so it can't be typed into a label
  const runs = toWinAnsiRuns(t.text).map((r) => ({ text: r.text.replace(/\n/g, ' '), mark: r.mark }));
  if (runs.every((r) => r.text.trim() === '') || !(t.size > 0)) return;
  const font = fontOf(t);
  const fontOfRun = (m: boolean): PdfFont => (m ? 'mono' : font);
  const sizeOfRun = (m: boolean): number => (m ? t.size * 0.9 : t.size);
  const widths = runs.map((r) => textWidth(r.text, fontOfRun(r.mark), sizeOfRun(r.mark)));
  const w = widths.reduce((a, b) => a + b, 0);
  const dx0 = t.anchor === 'middle' ? -w / 2 : t.anchor === 'end' ? -w : 0;
  const a = (t.angle * Math.PI) / 180;
  const c = Math.cos(a);
  const s = Math.sin(a);
  const fill = t.fill && t.fillOpacity > 0 ? t.fill : null;
  const stroke = t.stroke && t.strokeOpacity > 0 && t.strokeWidth > 0 ? t.stroke : null;
  if (!fill && !stroke) return;
  let dx = dx0;
  runs.forEach((r, i) => {
    if (r.text === '') return;
    const f = fontOfRun(r.mark);
    const size = sizeOfRun(r.mark);
    // the picture's space has y down: the text matrix un-flips the glyphs. The text runs along (c, s); its up is (s, -c).
    const ox = t.x + dx * c;
    const oy = t.y + dx * s;
    const tm = `${num(c, 4)} ${num(s, 4)} ${num(s, 4)} ${num(-c, 4)} ${num(ox)} ${num(oy)} Tm`;
    const show = `${pdfString(r.text)} Tj`;
    const ink = r.mark ? MARK_COLOR : fill;
    let o = 'q ';
    if (t.fillOpacity < 1 || t.strokeOpacity < 1) o += '/' + page.alpha(t.fillOpacity, t.strokeOpacity) + ' gs ';
    o += `BT /${FONTS[f].res} ${num(size, 2)} Tf ${tm} `;
    if (stroke && (t.strokeFirst || !ink)) o += `${rg(col(stroke))} RG ${num(t.strokeWidth, 3)} w 1 j 1 Tr ${show} `;
    if (ink) o += `${rg(col(ink))} rg 0 Tr ${show} `;
    page.raw(o + 'ET Q');
    dx += widths[i];
  });
}

/**
 * Draws `p` with its top left at (x, yTop) (PDF's y goes up) at `scale`,
 * clipped to its own box.
 */
export function drawPicture(page: Page, p: VectorPicture, x: number, yTop: number, scale: number): void {
  const w = p.width * scale;
  const h = p.height * scale;
  page.raw(`q ${num(x, 2)} ${num(yTop - h, 2)} ${num(w, 2)} ${num(h, 2)} re W n ${num(scale, 5)} 0 0 ${num(-scale, 5)} ${num(x, 2)} ${num(yTop, 2)} cm`);
  let on: VectorLayer | undefined;
  for (const it of p.items) {
    if (it.layer !== on) {
      if (on !== undefined) page.endLayer();
      if (it.layer !== undefined) page.beginLayer(it.layer);
      on = it.layer;
    }
    if (it.kind === 'shape') drawShape(page, it);
    else drawText(page, it);
  }
  if (on !== undefined) page.endLayer();
  page.raw('Q');
}
