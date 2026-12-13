/**
 * Text for the PDF writer. DOM-free.
 *
 *  - toWinAnsi: untrusted text -> a string of WinAnsi codes (every char code
 *    0-255). Invisible and reordering characters become the visible mark
 *    "<U+202E>" (as the HTML and CSV documents show them, so "C-<RLO>12" can't
 *    print as C-21), any other character that WinAnsi lacks too. The writer's
 *    own typography has fixed stand-ins (TYPOGRAPHY).
 *  - wrapLines: line breaking. Breaks at spaces; a token wider than a line is
 *    broken after a separator ("/ - , : ; _ .") or anywhere; no character is
 *    ever lost (only the one space at a break).
 */
import { markInvisible } from './doc-tree';
import { PdfFont, textWidth, codeWidth } from './pdf-fonts';

/** Characters outside WinAnsi that the documents' own text uses, and what the PDF prints for them. */
export const TYPOGRAPHY: { readonly [ch: string]: string } = {
  '→': '->',
  '←': '<-',
  '↔': '<->',
  '›': '>',
  '‹': '<',
  '✓': 'ok',
  '✗': 'x',
  '⟨': '<',
  '⟩': '>',
  '≤': '<=',
  '≥': '>=',
  '≠': '!=',
  '≈': '~',
  '−': '-',
  '‑': '-',
  '‐': '-',
  '–': '\u0096',
  '•': '\u0095',
  ' ': ' ',
  ' ': ' ',
  ' ': ' ',
  ' ': ' ',
  ' ': ' ',
  '…': '\u0085',
  '‘': '\u0091',
  '’': '\u0092',
  '“': '\u0093',
  '”': '\u0094',
  '€': '\u0080',
  '™': '\u0099',
};

/** Unicode code points of WinAnsi codes 0x80-0x9F (Windows-1252), 0 where unassigned. */
const CP1252_HIGH = [0x20ac, 0, 0x201a, 0x0192, 0x201e, 0x2026, 0x2020, 0x2021, 0x02c6, 0x2030, 0x0160, 0x2039, 0x0152, 0, 0x017d, 0, 0, 0x2018, 0x2019, 0x201c, 0x201d, 0x2022, 0x2013, 0x2014, 0x02dc, 0x2122, 0x0161, 0x203a, 0x0153, 0, 0x017e, 0x0178];
const FROM_UNICODE = new Map<number, number>();
for (let i = 0; i < CP1252_HIGH.length; i++) if (CP1252_HIGH[i]) FROM_UNICODE.set(CP1252_HIGH[i], 0x80 + i);

/** A character that WinAnsi has a glyph for, as its code; -1 when it has none. */
function winAnsiCode(cp: number): number {
  if (cp >= 0x20 && cp <= 0x7e) return cp;
  if (cp >= 0xa0 && cp <= 0xff) return cp;
  const h = FROM_UNICODE.get(cp);
  return h === undefined ? -1 : h;
}

const U_MARK = (cp: number): string => '<U+' + cp.toString(16).toUpperCase().padStart(4, '0') + '>';

/**
 * Text as WinAnsi codes. A tab is a space; a line break (CR, LF, CRLF) is
 * one "\n" (the layout breaks the line there). The result's chars are all
 * 0-255 and none is a control but "\n".
 */
export function toWinAnsi(raw: string): string {
  // invisible characters first, as "⟨U+XXXX⟩" (tab, LF kept), then ⟨ ⟩ become < >
  const s = markInvisible(raw.replace(/\r\n?/g, '\n')).replace(/\t/g, ' ');
  let out = '';
  for (const ch of s) {
    const cp = ch.codePointAt(0) as number;
    if (ch === '\n') {
      out += '\n';
      continue;
    }
    const t = TYPOGRAPHY[ch];
    if (t !== undefined) {
      out += t;
      continue;
    }
    const code = winAnsiCode(cp);
    out += code >= 0 ? String.fromCharCode(code) : U_MARK(cp);
  }
  return out;
}

/** WinAnsi codes as the Unicode text they stand for (for the outline, /Info: a viewer shows it in full Unicode). */
export function fromWinAnsi(codes: string): string {
  let out = '';
  for (let i = 0; i < codes.length; i++) {
    const c = codes.charCodeAt(i);
    out += c >= 0x80 && c <= 0x9f ? String.fromCharCode(CP1252_HIGH[c - 0x80] || 0xfffd) : codes[i];
  }
  return out;
}

const SEPARATORS = '/-,:;_.';

/**
 * Lines of at most `width` points (one over only when a single character is
 * wider). `codes` is WinAnsi text (toWinAnsi). A "\n" ends a line. Spaces
 * break lines and one space at a break is dropped; leading spaces of the
 * text are kept. An empty text gives one empty line.
 */
export function wrapLines(codes: string, font: PdfFont, size: number, width: number): string[] {
  const out: string[] = [];
  for (const para of codes.split('\n')) wrapParagraph(para, font, size, width, out);
  return out;
}

function wrapParagraph(p: string, font: PdfFont, size: number, width: number, out: string[]): void {
  const start = out.length;
  const w = (s: string): number => textWidth(s, font, size);
  let line = '';
  let lineW = 0;
  const flush = (): void => {
    out.push(line);
    line = '';
    lineW = 0;
  };
  // words and the spaces before them
  const re = /( *)([^ ]+)|( +)$/g;
  let m: RegExpExecArray | null;
  let first = true;
  while ((m = re.exec(p))) {
    if (m[3] !== undefined) {
      // trailing spaces: kept when they fit
      if (lineW + w(m[3]) <= width) line += m[3];
      break;
    }
    const space = m[1];
    let word = m[2];
    const sw = w(space);
    const ww = w(word);
    if (first) {
      first = false;
      line = space;
      lineW = sw;
    } else if (lineW + sw + ww <= width) {
      line += space;
      lineW += sw;
    } else {
      flush();
    }
    // the word goes on the line, or is cut
    while (lineW + w(word) > width) {
      const room = width - lineW;
      // is a fresh line any better? a short word moves down whole
      if (line.length > 0 && w(word) <= width) {
        flush();
        break;
      }
      const cut = cutAt(word, font, size, room, line.length > 0);
      if (cut <= 0) {
        // not even one character fits here: start a new line (or force one character on an empty line)
        if (line.length > 0) {
          flush();
          continue;
        }
        line = word.slice(0, 1);
        word = word.slice(1);
        flush();
        if (!word) break;
        continue;
      }
      line += word.slice(0, cut);
      word = word.slice(cut);
      flush();
      if (!word) break;
    }
    if (word) {
      line += word;
      lineW += w(word);
    }
  }
  // (a line that was just ended by a cut is not followed by an empty one)
  if (line !== '' || out.length === start) out.push(line);
}

/** How many leading chars of `word` to put in `room` points: up to the last separator that fits, else as many chars as fit. */
export function cutAt(word: string, font: PdfFont, size: number, room: number, preferSeparator: boolean): number {
  let w = 0;
  let fit = 0;
  let sep = 0;
  for (let i = 0; i < word.length; i++) {
    const cw = (codeWidth(font, word.charCodeAt(i)) * size) / 1000;
    if (w + cw > room) break;
    w += cw;
    fit = i + 1;
    if (SEPARATORS.indexOf(word[i]) >= 0) sep = i + 1;
  }
  // a break after a separator reads better, unless it leaves a stub
  if (sep > 0 && (preferSeparator || sep >= fit / 2)) return sep;
  return fit;
}
