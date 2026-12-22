/**
 * Rulesets in spreadsheets: the field contract (model/ruleset.ts) put onto
 * the codecs (CSV: model/rules-csv.ts; XLSX: model/xlsx-write.ts,
 * model/xlsx-read.ts) and the reserved id column (model/sheet-ids.ts).
 *
 *  Export: the contract's columns in order with their exact ids, each row's
 *  cells as written, then the `netatlas-id` column (`<id>@<baseline>`, the
 *  scope marker in its header). XLSX: one sheet per ruleset named by its
 *  kind, dropdowns from the enums, notes and a read-only `legend` sheet from
 *  the legend texts, the monospaced font where the contract says `mono`.
 *
 *  Import: the header mapped to contract ids (exact; the variant spellings
 *  of `bandwith` and `max-latency` mapped and reported), each row a
 *  RulesetRow with its problems: the cell's own (a formula, a date…), then
 *  rowProblems. Nothing here touches a model: matching rows to the model,
 *  the preview and the apply step come after.
 *
 * DOM-free.
 */
import { cellText, COLUMNS, Column, parseRowId, RULESET_KINDS, RowProblem, rowCanonical, rowProblems, RulesetKind, RulesetRow } from './ruleset';
import { Device } from './types';
import { csvFile, csvRoundTrips, CSV_LIMITS, parseCsv } from './rules-csv';
import { ID_COLUMN, idCell, IdCellRead, isIdHeader, parseIdCell, parseScopeHeader, rowHash, scopeHeader, ScopeRead } from './sheet-ids';
import { Cell, cellRef, readXlsx, XLSX_LIMITS } from './xlsx-read';
import { LegendSpec, SheetColumn, SheetSpec, xlsxBytes } from './xlsx-write';

/** A ruleset to export: its rows in authored order, and whether it is all of them. */
export interface RulesetExport {
  kind: RulesetKind;
  device: string;
  rows: RulesetRow[];
  /** a selection: the number of rows the ruleset has */
  selectionOf?: number;
}

/** Header spellings other tools and older templates use, mapped to the contract id. */
export const HEADER_VARIANTS: { readonly [spelling: string]: string } = {
  bandwidth: 'bandwith',
  'max_latency': 'max-latency',
  maxlatency: 'max-latency',
  'max latency': 'max-latency',
};

/**
 * A device's ruleset as an export (Device.commMatrix / natRules, as written, in order), or why it can't be
 * exported yet: earlier rule forms not converted (ruleset-migrate: the converter writes them as rows first).
 * `only`: the row ids of a selection (in the device's order).
 */
export function rulesetExportOf(dev: Device, kind: RulesetKind, only?: readonly string[]): RulesetExport | { error: string } {
  const rows = (kind === 'communication_matrix' ? dev.commMatrix : dev.natRules) || [];
  const legacy = dev.legacy ? (kind === 'communication_matrix' ? dev.legacy.cm : dev.legacy.nat) : [];
  if (legacy.length) return { error: `${dev.id}'s ${kind} is still in an earlier form (${legacy.map((m) => m.from).join(', ')}): convert it to rows first.` };
  if (!only) return { kind, device: dev.id, rows: rows.slice() };
  const want = new Set(only);
  return { kind, device: dev.id, rows: rows.filter((r) => want.has(cellText(r.id))), selectionOf: rows.length };
}

/** The table of an export: the header and the cells, or why it can't be exported (a row without an id, an id twice). */
export function rulesetTable(e: RulesetExport): { header: string[]; rows: string[][] } | { error: string } {
  const cols = COLUMNS[e.kind];
  const header = cols.map((c) => c.id);
  header.push(
    scopeHeader(e.selectionOf === undefined ? { scope: 'full', device: e.device, ruleset: e.kind } : { scope: 'selection', device: e.device, ruleset: e.kind, count: e.rows.length, total: e.selectionOf }),
  );
  const rows: string[][] = [];
  for (let k = 0; k < e.rows.length; k++) {
    const r = e.rows[k];
    if (!r.id) return { error: `Row ${k + 1} of ${e.device}'s ${e.kind} has no id: assign the missing ids first.` };
    if (e.rows.findIndex((x) => x.id === r.id) !== k) return { error: `The id ${r.id} is used twice in ${e.device}'s ${e.kind}: assign new ids first.` };
    const line = cols.map((c) => (r[c.id] === undefined ? '' : String(r[c.id])));
    line.push(idCell(r.id, rowHash(rowCanonical(e.kind, r))));
    rows.push(line);
  }
  return { header, rows };
}

/** The CSV file of one ruleset, and the cells that will not come back unchanged from it ("'=…": use the XLSX). */
export function rulesetCsv(e: RulesetExport): { text: string; notRoundTripping: Array<{ row: number; column: string }> } | { error: string } {
  const t = rulesetTable(e);
  if ('error' in t) return t;
  const bad: Array<{ row: number; column: string }> = [];
  t.rows.forEach((r, k) => r.forEach((v, c) => !csvRoundTrips(v) && bad.push({ row: k + 1, column: t.header[c] })));
  return { text: csvFile(t.header, t.rows), notRoundTripping: bad };
}

const width = (c: Column): number => (c.id === 'description' || c.id === 'Comment' || c.id === 'source' ? 36 : c.kind === 'host' ? 20 : c.mono ? 18 : 14);

/** A column's legend text as one note. */
export const legendNote = (c: Column): string => `${c.legend.meaning}.\nValues: ${c.legend.values}.\nEmpty: ${c.legend.empty}.`;

/** The read-only legend sheet: every field of both rulesets. */
export function legendSheet(): LegendSpec {
  const rows: string[][] = [];
  for (const kind of RULESET_KINDS) for (const c of COLUMNS[kind]) rows.push([kind, c.id, c.legend.meaning, c.legend.values, c.legend.empty]);
  rows.push(['both', ID_COLUMN, 'NetAtlas\'s id of the row and a fingerprint of it at export (<id>@<8 hex digits>); its header says what was exported. Keep it as it is; leave it empty in a new row', '<id>@<8 hex digits>', 'a new row']);
  return {
    name: 'legend',
    columns: [
      { header: 'ruleset', width: 22 },
      { header: 'field', width: 18, mono: true },
      { header: 'what it means', width: 70 },
      { header: 'values', width: 36 },
      { header: 'empty', width: 24 },
    ],
    rows,
  };
}

/** The workbook of one device's rulesets (each at most once, in contract order), with the legend sheet. */
export function rulesetXlsx(sets: RulesetExport[]): { bytes: Uint8Array } | { error: string } {
  const sheets: SheetSpec[] = [];
  for (const kind of RULESET_KINDS) {
    const e = sets.filter((s) => s.kind === kind);
    if (e.length > 1) return { error: `The workbook can hold one ${kind}.` };
    if (!e.length) continue;
    const t = rulesetTable(e[0]);
    if ('error' in t) return t;
    const columns: SheetColumn[] = COLUMNS[kind].map((c) => ({ header: c.id, note: legendNote(c), mono: c.mono, width: width(c), list: c.values }));
    columns.push({ header: t.header[t.header.length - 1], note: 'NetAtlas\'s id of the row and its fingerprint at export. Keep it; leave it empty in a new row. The header says what was exported (all rows, or a selection).', mono: true, width: 22 });
    sheets.push({ name: kind, columns, rows: t.rows, idColumn: true });
  }
  if (!sheets.length) return { error: 'Nothing to export.' };
  return xlsxBytes(sheets, legendSheet());
}

// ------------------------------------------------------------------ import

/** One imported row: where it was, its fields, its id cell, and its problems (errors and warnings). */
export interface ImportedRow {
  /** the sheet row or CSV line (1-based) */
  line: number;
  row: RulesetRow;
  /** null: the file has no id column */
  id: IdCellRead | null;
  problems: RowProblem[];
}

export interface ImportedTable {
  kind: RulesetKind;
  /** the id column's header: a scope, the ID-less template ({template}), or null when there is no id column */
  scope: ScopeRead | null;
  rows: ImportedRow[];
  /** header spellings mapped to contract ids ("bandwidth → bandwith") */
  mapped: string[];
  /** blank rows left out */
  blank: number;
}

type Fail = { error: string };

const knownHeader = (kind: RulesetKind) => (h: string): boolean => COLUMNS[kind].some((c) => c.id === h) || HEADER_VARIANTS[h.toLowerCase()] !== undefined || isIdHeader(h);

/** The contract column of each header cell (or the id column), or why the header is refused. */
function mapHeader(kind: RulesetKind, header: string[]): { cols: Array<string | null>; idAt: number; mapped: string[] } | Fail {
  const ids = COLUMNS[kind].map((c) => c.id);
  const cols: Array<string | null> = [];
  const seen = new Set<string>();
  const mapped: string[] = [];
  let idAt = -1;
  for (let i = 0; i < header.length; i++) {
    const h = header[i].trim();
    if (isIdHeader(h)) {
      if (idAt >= 0) return { error: `The header has two "${ID_COLUMN}" columns.` };
      idAt = i;
      cols.push(null);
      continue;
    }
    let id = ids.indexOf(h) >= 0 ? h : HEADER_VARIANTS[h.toLowerCase()];
    if (id && id !== h) mapped.push(`${h.slice(0, 40)} → ${id}`);
    if (!id) {
      const near = ids.find((x) => x.toLowerCase() === h.toLowerCase());
      if (h === '' && header.slice(i).every((x) => x.trim() === '')) break;
      return { error: near ? `The column "${h.slice(0, 40)}" must be written "${near}".` : `The column "${h.slice(0, 40)}" is not one of ${kind}'s.` };
    }
    if (seen.has(id)) return { error: `The column "${id}" appears twice.` };
    seen.add(id);
    cols.push(id);
  }
  const missing = ids.filter((x) => !seen.has(x));
  if (missing.length) return { error: `The header lacks ${missing.length === 1 ? 'the column' : 'the columns'} ${missing.join(', ')}.` };
  return { cols, idAt, mapped };
}

const PROBLEM_TEXT: { [k: string]: string } = {
  formula: 'a formula: type the value instead (formulas are never imported)',
  date: 'a date: the spreadsheet turned the value into one; format the column as Text and type it again',
  boolean: 'TRUE or FALSE: a spreadsheet value, not text; type the value as text',
  error: 'a spreadsheet error value',
};

/** A table of cells (text, or a cell problem from the XLSX reader) as imported rows. */
function importTable(kind: RulesetKind, header: string[], body: Array<Array<string | Cell | null>>, lines: number[]): ImportedTable | Fail {
  const m = mapHeader(kind, header);
  if ('error' in m) return m;
  const scope = m.idAt >= 0 ? parseScopeHeader(header[m.idAt], RULESET_KINDS) : null;
  if (scope && 'error' in scope) return scope;
  if (scope && 'ruleset' in scope && scope.ruleset !== kind) return { error: `The file holds ${scope.ruleset}, not ${kind}.` };
  const out: ImportedTable = { kind, scope, rows: [], mapped: m.mapped, blank: 0 };
  for (let k = 0; k < body.length; k++) {
    const cells = body[k];
    if (cells.every((c) => c === null || c === undefined || (typeof c === 'string' ? c.trim() === '' : 'text' in c && c.text.trim() === ''))) {
      out.blank++;
      continue;
    }
    const row: RulesetRow = {};
    const problems: RowProblem[] = [];
    let id: IdCellRead | null = m.idAt >= 0 ? { blank: true } : null;
    for (let c = 0; c < m.cols.length; c++) {
      const v = cells[c];
      if (v !== null && v !== undefined && typeof v !== 'string' && 'problem' in v) {
        problems.push({ column: m.cols[c] || ID_COLUMN, value: '', expected: 'a value', message: `${cellRef(lines[k] - 1, c)} holds ${PROBLEM_TEXT[v.problem]}.`, severity: 'error' });
        continue;
      }
      const text = v === null || v === undefined ? '' : typeof v === 'string' ? v : v.text;
      if (c === m.idAt) {
        id = parseIdCell(text);
        if ('id' in id) {
          const p = parseRowId(id.id);
          if (!p || p.kind !== kind) id = { error: `"${ID_COLUMN}" holds an id that is not a ${kind} row's.` };
        }
        if ('error' in id) problems.push({ column: ID_COLUMN, value: text.slice(0, 80), expected: '<id>@<8 hex digits>, or empty for a new row', message: id.error, severity: 'error' });
        continue;
      }
      const col = m.cols[c] as string;
      if (text !== '') row[col] = text;
    }
    for (let c = m.cols.length; c < cells.length; c++) {
      const v = cells[c];
      if (v !== null && v !== undefined && (typeof v === 'string' ? v.trim() !== '' : !('text' in v) || v.text.trim() !== '')) {
        problems.push({ column: '', value: '', expected: 'nothing', message: `${cellRef(lines[k] - 1, c)} lies outside the columns of the header.`, severity: 'error' });
        break;
      }
    }
    if (id && 'id' in id) row.id = id.id;
    for (const p of rowProblems(kind, row)) if (p.column !== 'id') problems.push(p);
    out.rows.push({ line: lines[k], row, id, problems });
  }
  return out;
}

/** One ruleset from a CSV file's text (decoded as UTF-8 by the caller). */
export function importRulesetCsv(kind: RulesetKind, text: string): ImportedTable | (Fail & { line?: number }) {
  const p = parseCsv(text, knownHeader(kind), CSV_LIMITS);
  if ('error' in p) return p;
  return importTable(kind, p.header, p.rows, p.lines);
}

/** The rulesets of a workbook (.xlsx or .xlsm): each sheet named by its kind that the file has, and what it lacks or ignores. */
export async function importRulesetXlsx(bytes: Uint8Array, kinds: readonly RulesetKind[] = RULESET_KINDS): Promise<{ tables: ImportedTable[]; missing: string[]; caseVariants: Array<[string, string]>; macros: boolean } | Fail> {
  const r = await readXlsx(bytes, kinds.slice(), XLSX_LIMITS);
  if ('error' in r) return r;
  const tables: ImportedTable[] = [];
  for (const kind of kinds) {
    const g = r.sheets.get(kind);
    if (!g) continue;
    if (!g.rows.length) {
      tables.push({ kind, scope: null, rows: [], mapped: [], blank: 0 });
      continue;
    }
    const header: string[] = [];
    for (let c = 0; c < g.rows[0].length; c++) {
      const h = g.rows[0][c];
      if (h && !('text' in h)) return { error: `The ${kind} sheet's header cell ${cellRef(0, c)} holds ${PROBLEM_TEXT[h.problem]}.` };
      header.push(h ? h.text : '');
    }
    const lines = g.rows.slice(1).map((_, k) => k + 2);
    const t = importTable(kind, header, g.rows.slice(1), lines);
    if ('error' in t) return { error: `The ${kind} sheet: ${t.error}` };
    tables.push(t);
  }
  return { tables, missing: r.missing, caseVariants: Array.from(r.caseVariants.entries()), macros: r.macros };
}
