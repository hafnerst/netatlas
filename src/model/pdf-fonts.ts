/**
 * The fonts of the PDF writer: the standard 14 fonts' Helvetica, Helvetica-Bold,
 * Helvetica-Oblique and Courier, with /WinAnsiEncoding, embedded nowhere (every
 * PDF viewer has them). DOM-free.
 *
 * Widths are the Adobe Core 14 AFM widths (Helvetica.afm and Helvetica-Bold.afm,
 * "Copyright (c) 1985, 1987, 1989, 1990 Adobe Systems Incorporated"), in 1/1000
 * of the font size, for the WinAnsi codes 32-255 (code 127 and the unassigned
 * 129, 141, 143, 144 and 157 have no glyph: they are never written, see
 * pdf-text.ts). Helvetica-Oblique has Helvetica's widths, Courier is 600 for
 * every glyph.
 */

/** The fonts, by the resource name used in a page's content. */
export type PdfFont = 'regular' | 'bold' | 'italic' | 'mono';

export interface FontInfo {
  /** the resource name in a page's /Font dictionary */
  res: string;
  /** the PostScript name of the standard font */
  base: string;
}

export const FONTS: { [f in PdfFont]: FontInfo } = {
  regular: { res: 'F1', base: 'Helvetica' },
  bold: { res: 'F2', base: 'Helvetica-Bold' },
  italic: { res: 'F3', base: 'Helvetica-Oblique' },
  mono: { res: 'F4', base: 'Courier' },
};

export const FONT_ORDER: readonly PdfFont[] = ['regular', 'bold', 'italic', 'mono'];

// WinAnsi codes 32..255, 16 per line
const HELVETICA: readonly number[] = [
  278, 278, 355, 556, 556, 889, 667, 222, 333, 333, 389, 584, 278, 584, 278, 278,
  556, 556, 556, 556, 556, 556, 556, 556, 556, 556, 278, 278, 584, 584, 584, 556,
  1010, 667, 667, 722, 722, 667, 611, 778, 722, 278, 500, 667, 556, 833, 722, 778,
  667, 778, 722, 667, 611, 722, 667, 944, 667, 667, 611, 278, 278, 278, 469, 556,
  222, 556, 556, 500, 556, 556, 278, 556, 556, 222, 222, 500, 222, 833, 556, 556,
  556, 556, 333, 500, 278, 556, 500, 722, 500, 500, 500, 334, 260, 334, 584, 0,
  556, 0, 222, 556, 333, 1000, 556, 556, 333, 1000, 667, 333, 1000, 0, 611, 0,
  0, 222, 222, 333, 333, 350, 556, 1000, 333, 1000, 500, 333, 944, 0, 500, 667,
  278, 333, 556, 556, 556, 556, 260, 556, 333, 737, 370, 556, 584, 333, 737, 333,
  400, 584, 333, 333, 333, 556, 537, 278, 333, 333, 365, 556, 834, 834, 834, 611,
  667, 667, 667, 667, 667, 667, 1000, 722, 667, 667, 667, 667, 278, 278, 278, 278,
  722, 722, 778, 778, 778, 778, 778, 584, 778, 722, 722, 722, 722, 667, 667, 611,
  556, 556, 556, 556, 556, 556, 889, 500, 556, 556, 556, 556, 278, 278, 278, 278,
  556, 556, 556, 556, 556, 556, 556, 584, 611, 556, 556, 556, 556, 500, 556, 500,
];

const HELVETICA_BOLD: readonly number[] = [
  278, 333, 474, 556, 556, 889, 722, 278, 333, 333, 389, 584, 278, 584, 278, 278,
  556, 556, 556, 556, 556, 556, 556, 556, 556, 556, 333, 333, 584, 584, 584, 611,
  975, 722, 722, 722, 722, 667, 611, 778, 722, 278, 556, 722, 611, 833, 722, 778,
  667, 778, 722, 667, 611, 722, 667, 944, 667, 667, 611, 333, 278, 333, 584, 556,
  278, 556, 611, 556, 611, 556, 333, 611, 611, 278, 278, 556, 278, 889, 611, 611,
  611, 611, 389, 556, 333, 611, 556, 778, 556, 556, 500, 389, 280, 389, 584, 0,
  556, 0, 278, 556, 500, 1000, 556, 556, 333, 1000, 667, 333, 1000, 0, 611, 0,
  0, 278, 278, 500, 500, 350, 556, 1000, 333, 1000, 556, 333, 944, 0, 500, 667,
  278, 333, 556, 556, 556, 556, 280, 556, 333, 737, 370, 556, 584, 333, 737, 333,
  400, 584, 333, 333, 333, 611, 556, 278, 333, 333, 365, 556, 834, 834, 834, 611,
  722, 722, 722, 722, 722, 722, 1000, 722, 667, 667, 667, 667, 278, 278, 278, 278,
  722, 722, 778, 778, 778, 778, 778, 584, 778, 722, 722, 722, 722, 667, 667, 611,
  556, 556, 556, 556, 556, 556, 889, 556, 556, 556, 556, 556, 278, 278, 278, 278,
  611, 611, 611, 611, 611, 611, 611, 584, 611, 611, 611, 611, 611, 556, 611, 556,
];

/** The width of one WinAnsi code in 1/1000 em (0 for a code that has no glyph). */
export function codeWidth(font: PdfFont, code: number): number {
  if (code < 32 || code > 255) return 0;
  if (font === 'mono') return code === 127 ? 0 : 600;
  return (font === 'bold' ? HELVETICA_BOLD : HELVETICA)[code - 32];
}

/**
 * The width in points of a string of WinAnsi codes (a string whose char codes
 * are 0-255, as pdf-text.ts toWinAnsi makes it) at a font size.
 */
export function textWidth(codes: string, font: PdfFont, size: number): number {
  let w = 0;
  for (let i = 0; i < codes.length; i++) w += codeWidth(font, codes.charCodeAt(i));
  return (w * size) / 1000;
}
