/**
 * Multi-cell paste into the ruleset grid. The clipboard text is untrusted input: it is read as plain text only (never
 * HTML), parsed in ONE linear pass with hard caps (a text over a cap is refused, never truncated), and every cell
 * stays text: a leading `=`, `+`, `-` or `@` is kept literally and never meant as a formula; markup is never
 * interpreted. The parse only returns cells; placing them in the draft is `planPaste`, which checks nothing against the
 * model (the draft's own validation marks what is wrong, and nothing reaches the YAML before Apply).
 */
import { GridColumn } from './grid-columns';

export const PASTE_MAX_CHARS = 1024 * 1024;
export const PASTE_MAX_ROWS = 5000;
export const PASTE_MAX_COLS = 40;
export const PASTE_MAX_CELL = 1000;

export type PasteParse = { ok: true; rows: string[][] } | { ok: false; error: string };

/**
 * Tab-separated text as spreadsheets write it: cells separated by tabs, rows by line breaks (CRLF, LF or CR); a cell may be
 * quoted ("…") to hold tabs and line breaks, a doubled quote is one quote. One trailing line break is ignored.
 */
export function parseClipboard(text: string): PasteParse {
  if (text.length > PASTE_MAX_CHARS) return { ok: false, error: `The clipboard text is over ${PASTE_MAX_CHARS / 1024} KiB: nothing was pasted.` };
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let quoted = false;
  let atStart = true;
  const endCell = (): boolean => {
    if (cell.length > PASTE_MAX_CELL) return false;
    row.push(cell);
    cell = '';
    atStart = true;
    return row.length <= PASTE_MAX_COLS;
  };
  const endRow = (): boolean => {
    if (!endCell()) return false;
    rows.push(row);
    row = [];
    return rows.length <= PASTE_MAX_ROWS;
  };
  const tooBig = { ok: false, error: `The clipboard holds more than ${PASTE_MAX_ROWS} rows, ${PASTE_MAX_COLS} columns or a cell over ${PASTE_MAX_CELL} characters: nothing was pasted.` } as const;
  let i = 0;
  const n = text.length;
  while (i < n) {
    const ch = text[i];
    if (quoted) {
      if (ch === '"') {
        if (text[i + 1] === '"') {
          cell += '"';
          i += 2;
          continue;
        }
        quoted = false;
        i++;
        continue;
      }
      cell += ch;
      if (cell.length > PASTE_MAX_CELL) return tooBig;
      i++;
      continue;
    }
    if (ch === '"' && atStart) {
      quoted = true;
      atStart = false;
      i++;
      continue;
    }
    if (ch === '\t') {
      if (!endCell()) return tooBig;
      i++;
      continue;
    }
    if (ch === '\r' || ch === '\n') {
      if (!endRow()) return tooBig;
      i += ch === '\r' && text[i + 1] === '\n' ? 2 : 1;
      continue;
    }
    atStart = false;
    cell += ch;
    if (cell.length > PASTE_MAX_CELL) return tooBig;
    i++;
  }
  if (quoted) return { ok: false, error: 'A quoted cell is not closed: nothing was pasted.' };
  // the last row, unless the text ended with a line break (then nothing is pending)
  if (cell !== '' || row.length || !atStart) {
    if (!endRow()) return tooBig;
  }
  if (!rows.length) return { ok: false, error: 'The clipboard holds no text.' };
  return { ok: true, rows };
}

/** Cells as tab-separated text, quoted where a cell holds a tab, a line break or a quote (what a spreadsheet pastes back). */
export function toClipboard(rows: ReadonlyArray<ReadonlyArray<string>>): string {
  const q = (c: string): string => (/[\t\r\n"]/.test(c) ? '"' + c.replace(/"/g, '""') + '"' : c);
  return rows.map((r) => r.map(q).join('\t')).join('\r\n');
}

export interface PastePlan {
  updates: Array<{ id: string; col: string; value: string }>;
  /** rows that go beyond the last row of the target: they are appended only when the person says so */
  overflow: Array<{ [col: string]: string }>;
  /** pasted cells that landed on the id column and were skipped */
  skipped: number;
  /** how the columns were matched: by the header row of the clipboard or by position */
  matched: 'header' | 'position';
  /** columns of the clipboard that no column of the grid matched (by header only) */
  unknown: string[];
}

/**
 * Where the pasted cells go: `targetIds` are the rows from the active one downward, in the order the grid shows them;
 * `visible` are the columns shown, `from` the index of the active column. A first row that is exactly column ids (or
 * their order of the visible columns) is a header: columns are then matched by name wherever they are, and the header
 * row is not data. Otherwise the cells go by position from the active column, clipped to the columns that exist.
 */
export function planPaste(rows: ReadonlyArray<ReadonlyArray<string>>, columns: readonly GridColumn[], visible: readonly GridColumn[], from: number, targetIds: readonly string[]): PastePlan {
  const plan: PastePlan = { updates: [], overflow: [], skipped: 0, matched: 'position', unknown: [] };
  const names = new Map(columns.map((c) => [c.id.toLowerCase(), c.id]));
  const first = rows[0] || [];
  const named = first.map((h) => names.get(h.trim().toLowerCase()) || '');
  const isHeader = first.length > 0 && named.filter((x) => x).length >= Math.max(2, Math.ceil(first.length / 2));
  let data = rows;
  let cols: string[];
  if (isHeader) {
    plan.matched = 'header';
    plan.unknown = first.filter((_h, k) => !named[k]).map((h) => h.trim()).filter((h) => h !== '');
    cols = named;
    data = rows.slice(1);
  } else {
    // the widest row decides how far the columns reach
    const width = rows.reduce((m, r) => Math.max(m, r.length), 0);
    cols = [];
    for (let k = 0; k < width; k++) cols.push(visible[from + k] ? visible[from + k].id : '');
  }
  const kind = new Map(columns.map((c) => [c.id, c.kind]));
  data.forEach((r, k) => {
    const id = targetIds[k];
    if (id === undefined) {
      const o: { [c: string]: string } = {};
      r.forEach((v, j) => {
        if (cols[j] && kind.get(cols[j]) !== 'id') o[cols[j]] = v;
      });
      plan.overflow.push(o);
      return;
    }
    r.forEach((v, j) => {
      const c = cols[j];
      if (!c) return;
      if (kind.get(c) === 'id') {
        plan.skipped++;
        return;
      }
      plan.updates.push({ id, col: c, value: v });
    });
  });
  return plan;
}
