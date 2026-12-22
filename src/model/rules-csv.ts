/**
 * CSV files of a ruleset (one file per ruleset): the writer and the parser.
 *
 *  - Written as UTF-8 with a byte order mark (so a spreadsheet reads it as
 *    UTF-8), comma-separated, CRLF line ends (RFC 4180), every cell through
 *    csvText (model/csv.ts): text that would start a formula gets its
 *    apostrophe (also after a ";").
 *  - Read: UTF-8 text only (the caller decodes it strictly; a byte order
 *    mark is dropped), the separator detected from the header row (the one
 *    of comma, semicolon and tab that splits it into known column ids:
 *    exact, never a guess), RFC 4180 quotes ("" inside), line breaks inside
 *    quoted cells kept as "\n" (after the apostrophes are taken out), and the apostrophes the writer added taken
 *    out again (csvUnneutralise). A cell is never evaluated: "=…" is text.
 *  - Linear: one pass over the text; rows, columns and the size are capped.
 *
 * DOM-free.
 */
import { csvText, looksLikeFormula } from './csv';

/** The CSV file of a header and rows: BOM, comma, CRLF, csvText for every cell. */
export function csvFile(header: string[], rows: string[][]): string {
  const line = (cells: string[]): string => cells.map((c) => csvText(c === undefined || c === null ? '' : String(c))).join(',');
  return '﻿' + [line(header)].concat(rows.map(line)).join('\r\n') + '\r\n';
}

/**
 * csvText's apostrophes taken out: a leading "'" before = + - @, a tab or a CR, and the same after a ";".
 * Exact for every text that does not itself hold an apostrophe right before such a character at its start
 * or after a ";" (csvRoundTrips): those cannot round-trip through a CSV file, and the export says so.
 */
export function csvUnneutralise(s: string): string {
  const t = s.charCodeAt(0) === 0x27 && looksLikeFormula(s.slice(1)) ? s.slice(1) : s;
  return t.indexOf(";'") >= 0 ? t.replace(/;'(?=[=+\-@\t\r])/g, ';') : t;
}

/** Does a text come back unchanged from csvText and csvUnneutralise? */
export function csvRoundTrips(s: string): boolean {
  return !(s.charCodeAt(0) === 0x27 && looksLikeFormula(s.slice(1))) && !/;'[=+\-@\t\r]/.test(s);
}

export interface CsvLimits {
  /** characters of the text */
  maxChars: number;
  /** rows, the header included */
  maxRows: number;
  maxCols: number;
}

/** 2 MiB (the YAML cap, DECISIONS-RULESETS 18), 5,000 rules and the header. */
export const CSV_LIMITS: CsvLimits = { maxChars: 2 * 1024 * 1024, maxRows: 5001, maxCols: 64 };

export interface CsvRead {
  separator: ',' | ';' | '\t';
  header: string[];
  /** the rows below the header, each as written (not padded); a blank line is left out */
  rows: string[][];
  /** each row's line in the file (1-based), for messages */
  lines: number[];
}

type Fail = { error: string; line?: number };

/** The records of `text` split by `sep` (quotes, "", CR/LF/CRLF), stopping after `maxRecords`. */
function records(text: string, sep: string, limits: CsvLimits, maxRecords: number): { recs: string[][]; lines: number[] } | Fail {
  const recs: string[][] = [];
  const lines: number[] = [];
  const n = text.length;
  const sc = sep.charCodeAt(0);
  let i = 0;
  let line = 1;
  while (i < n && recs.length < maxRecords) {
    const start = line;
    const rec: string[] = [];
    for (;;) {
      let cell = '';
      if (text.charCodeAt(i) === 0x22) {
        // a quoted cell: up to the closing quote, "" is one quote, line breaks kept as \n
        i++;
        for (;;) {
          const q = text.indexOf('"', i);
          if (q < 0) return { error: 'A quoted cell is not closed (a " is missing).', line: start };
          const part = text.slice(i, q);
          if (part.indexOf('\r') >= 0 || part.indexOf('\n') >= 0) line += (part.match(/\r\n|\r|\n/g) || []).length;
          cell += part;
          if (text.charCodeAt(q + 1) === 0x22) {
            cell += '"';
            i = q + 2;
            continue;
          }
          i = q + 1;
          break;
        }
        const c = text.charCodeAt(i);
        if (i < n && c !== sc && c !== 0x0d && c !== 0x0a) return { error: 'There is text after a closing quote in a cell.', line };
      } else {
        let j = i;
        while (j < n) {
          const c = text.charCodeAt(j);
          if (c === sc || c === 0x0d || c === 0x0a) break;
          j++;
        }
        cell = text.slice(i, j);
        i = j;
      }
      rec.push(cell);
      if (rec.length > limits.maxCols) return { error: `A row has more than ${limits.maxCols} cells.`, line: start };
      if (i < n && text.charCodeAt(i) === sc) {
        i++;
        continue;
      }
      break;
    }
    // the end of the record
    if (text.charCodeAt(i) === 0x0d) i++;
    if (text.charCodeAt(i) === 0x0a) i++;
    line++;
    if (!(rec.length === 1 && rec[0] === '')) {
      recs.push(rec);
      lines.push(start);
    }
  }
  return { recs, lines };
}

/**
 * The header and rows of a CSV text. `known(cell)` says whether a header cell is a column id the caller knows
 * (the contract's ids, their variants, the netatlas-id column): the separator is the one whose header row has
 * the most known cells, at least two, and only one separator may have that many.
 */
export function parseCsv(text: string, known: (headerCell: string) => boolean, limits: CsvLimits = CSV_LIMITS): CsvRead | Fail {
  if (text.length > limits.maxChars) return { error: `The file is larger than ${limits.maxChars / 1048576} MiB.` };
  const t = text.charCodeAt(0) === 0xfeff ? text.slice(1) : text;
  let best: { sep: ',' | ';' | '\t'; score: number } | null = null;
  let tie = false;
  for (const sep of [',', ';', '\t'] as const) {
    const h = records(t, sep, limits, 1);
    if ('error' in h || !h.recs.length) continue;
    const score = h.recs[0].filter((c) => known(c.trim())).length;
    if (score < 2) continue;
    if (!best || score > best.score) {
      best = { sep, score };
      tie = false;
    } else if (score === best.score) tie = true;
  }
  if (!best) return { error: 'The first row is not a header of known column ids (separated by commas, semicolons or tabs).', line: 1 };
  if (tie) return { error: 'The header row splits into known column ids with more than one separator; save the file with commas.', line: 1 };
  const all = records(t, best.sep, limits, limits.maxRows + 1);
  if ('error' in all) return all;
  if (all.recs.length > limits.maxRows) return { error: `The file has more than ${limits.maxRows - 1} rows below its header.`, line: all.lines[limits.maxRows] };
  // the writer's apostrophes first (one may stand before a CR), then line breaks as "\n"
  const un = (r: string[]): string[] => r.map((c) => csvUnneutralise(c).replace(/\r\n?/g, '\n'));
  return { separator: best.sep, header: all.recs[0].map((c) => csvUnneutralise(c.trim())), rows: all.recs.slice(1).map(un), lines: all.lines.slice(1) };
}
