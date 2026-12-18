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
import { INVISIBLE } from './doc-tree';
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
  // U+2212 (minus) is in NetAtlas's own text ("1500 − 24"). The hyphens U+2010 and U+2011 are not mapped: an id could
  // hold them and they would print as the ASCII hyphen; they print as marks.
  '−': '-',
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

/** A piece of text as drawn: plain, or a mark ("<U+202E>") that the layout draws in its own style. */
export interface TextRun {
  text: string;
  mark: boolean;
}

const INVISIBLE_ONE = new RegExp(INVISIBLE.source, 'u');

/**
 * Text as runs of WinAnsi codes. A tab is a space; a line break (CR, LF, CRLF)
 * is one "\n" (the layout breaks the line there). An invisible or reordering
 * character (doc-tree INVISIBLE) and any character WinAnsi lacks is a *mark*
 * run "<U+XXXX>", which a writer draws in a style of its own (Courier, red):
 * a "<U+200B>" typed into a label is plain text and looks different.
 */
export function toWinAnsiRuns(raw: string): TextRun[] {
  const s = raw.replace(/\r\n?/g, '\n').replace(/\t/g, ' ');
  const runs: TextRun[] = [];
  let plain = '';
  const flush = (): void => {
    if (plain) runs.push({ text: plain, mark: false });
    plain = '';
  };
  for (const ch of s) {
    const cp = ch.codePointAt(0) as number;
    if (ch === '\n') {
      plain += '\n';
      continue;
    }
    if (INVISIBLE_ONE.test(ch)) {
      flush();
      runs.push({ text: U_MARK(cp), mark: true });
      continue;
    }
    const t = TYPOGRAPHY[ch];
    if (t !== undefined) {
      plain += t;
      continue;
    }
    const code = winAnsiCode(cp);
    if (code >= 0) plain += String.fromCharCode(code);
    else {
      flush();
      runs.push({ text: U_MARK(cp), mark: true });
    }
  }
  flush();
  return runs;
}

/** The text of toWinAnsiRuns as one string of WinAnsi codes (the marks are plain "<U+XXXX>" in it). Every char is 0-255, none a control but "\n". */
export function toWinAnsi(raw: string): string {
  return toWinAnsiRuns(raw)
    .map((r) => r.text)
    .join('');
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
    // the word goes on the line, or is cut (its width is kept running: measured once, not on every cut)
    let wordW = ww;
    while (lineW + wordW > width) {
      const room = width - lineW;
      // is a fresh line any better? a short word moves down whole
      if (line.length > 0 && wordW <= width) {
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
        const one = markEnd(word, 0) || 1;
        line = word.slice(0, one);
        wordW -= w(line);
        word = word.slice(one);
        flush();
        if (!word) break;
        continue;
      }
      line += word.slice(0, cut);
      wordW -= w(word.slice(0, cut));
      word = word.slice(cut);
      flush();
      if (!word) break;
    }
    if (word) {
      line += word;
      lineW += wordW;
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
  // a mark ("<U+202E>") is never cut in two: the cut moves back to its start
  fit = outsideMark(word, fit);
  sep = sep > fit ? 0 : sep;
  // a break after a separator reads better, unless it leaves a stub
  if (sep > 0 && (preferSeparator || sep >= fit / 2)) return sep;
  return fit;
}

const MARK_AT = /<U\+[0-9A-F]{4,6}>/y;

/** The end of the mark that starts at `i` (0 when none starts there). */
function markEnd(word: string, i: number): number {
  MARK_AT.lastIndex = i;
  return MARK_AT.test(word) ? MARK_AT.lastIndex : 0;
}

/** `cut` moved back to the start of a mark it would fall inside. */
function outsideMark(word: string, cut: number): number {
  const from = Math.max(0, cut - 9);
  for (let i = cut - 1; i >= from; i--) {
    if (word[i] !== '<') continue;
    const e = markEnd(word, i);
    if (e > cut && i < cut) return i;
    break;
  }
  return cut;
}
