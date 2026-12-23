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
import { asciiLower, cellText, COLUMNS, HEADER_VARIANTS, LEGEND_EXAMPLES, Column, parseRowId, RULESET_KINDS, RowProblem, rowCanonical, rowProblems, RulesetKind, RulesetRow } from './ruleset';
import { Device } from './types';
import { csvFile, csvRoundTrips, CSV_LIMITS, parseCsv } from './rules-csv';
import { ID_COLUMN, idCell, IdCellRead, isIdHeader, parseIdCell, parseScopeHeader, rowHash, scopeHeader, ScopeRead } from './sheet-ids';
import { Cell, cellRef, readXlsx, XLSX_LIMITS } from './xlsx-read';
import { colName, SheetCheck, SheetColumn, SheetSpec, SheetWarning, workbookBytes, XLSX_LIST_ROWS } from './xlsx-write';
import { GRAMMAR_FORMULA, GRAMMAR_MESSAGE } from './sheet-formulas';
import { documentModuleSource, vbaProjectBin } from './vba-project';

/** A ruleset to export: its rows in authored order, and whether it is all of them. */
export interface RulesetExport {
  kind: RulesetKind;
  device: string;
  rows: RulesetRow[];
  /** a selection: the number of rows the ruleset has */
  selectionOf?: number;
}

/** A device's ruleset as an export (Device.commMatrix / natRules, as written, in order). `only`: the row ids of a selection (in the device's order). */
export function rulesetExportOf(dev: Device, kind: RulesetKind, only?: readonly string[]): RulesetExport {
  const rows = (kind === 'communication_matrix' ? dev.commMatrix : dev.natRules) || [];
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

/** What the reserved last column is, for its header note, the Legend sheet, the CSV docs and the import dialog. */
export const ID_NOTE =
  'Filled by NetAtlas: leave it blank for new rows. It holds the row\'s id and a fingerprint of the row at export (<id>@<8 hex digits>), so importing updates the right row and sees what changed since; the header says what was exported (all rows or a selection). Never edit it; copying a row copies it too, and importing then asks.';

/** The defined name over a column's list on the Defines sheet ("p-type" → "NA_p_type"). */
export const definesName = (column: string): string => 'NA_' + column.replace(/[^A-Za-z0-9]/g, '_');

/** The Table's, the list sheets' and the macros' fixed names. */
export const WORKBOOK_NAMES = { table: 'NetAtlasRules', defines: 'Defines', legend: 'Legend', sheetCode: 'NetAtlasSheet', definesCode: 'NetAtlasDefines', legendCode: 'NetAtlasLegend', checks: 'NetAtlasChecks' };

/**
 * The conditional-formatting warnings of a ruleset sheet: what formulas can check, built from the contract's
 * column layout (fixed code: never model text). An empty cell that should be filled in on a row that has
 * something (applicability as the contract's `applies`), a value of an enumerated column that is not in its
 * Defines list (case-insensitive, as import reads it), a value in a field that does not apply, and the grammar
 * of the address, port, ICMP and NAT cells (model/sheet-formulas.ts: IPv4 octets and prefix, the shape of an IPv6
 * range, ports, ICMP 0-255), so a workbook without macros still marks them. `firstRow`: the sheet row of the first
 * data row (2; the formulas are relative to it).
 */
export function sheetWarnings(kind: RulesetKind, lastRow: number, firstRow = 2): SheetWarning[] {
  const cols = COLUMNS[kind];
  const r = String(firstRow);
  const at = (id: string): string => colName(cols.findIndex((c) => c.id === id));
  const filled = `COUNTA($A${r}:$${colName(cols.length - 1)}${r})>0`;
  const blank = (x: string): string => `LEN(TRIM(${x}${r}))=0`;
  const some = (x: string): string => `LEN(TRIM(${x}${r}))>0`;
  const is = (x: string, v: string): string => `UPPER(TRIM($${x}${r}))="${v}"`;
  const out: SheetWarning[] = [];
  for (let i = 0; i < cols.length; i++) {
    const c = cols[i];
    const x = colName(i);
    const sqref = `${x}${r}:${x}${lastRow}`;
    const add = (formula: string): void => {
      out.push({ sqref, formula });
    };
    // where the field applies (ruleset.ts applies): a formula, or null for always
    let applies: string | null = null;
    // an empty cell that is no gap (ruleset.ts optionalEmpty), and a value harmless where the field doesn't apply
    let optionalEmpty: string | null = null;
    let harmless: string | null = null;
    if (kind === 'communication_matrix') {
      const p = at('p-type');
      // ICMP: type and code; IPV6: an extension header's Next Header, and with 43 the routing header's type
      if (c.id === 'p-option-type') applies = `OR(${is(p, 'ICMP')},${is(p, 'IPV6')})`;
      if (c.id === 'p-option-code') {
        applies = `OR(${is(p, 'ICMP')},AND(${is(p, 'IPV6')},TRIM($${at('p-option-type')}${r})="43"))`;
        harmless = `AND(${is(p, 'IPV6')},${is(x, 'ANY')})`;
      }
      if (c.id === 'p-option-type' || c.id === 'p-option-code') optionalEmpty = is(p, 'IPV6');
      if (c.id === 's-port' || c.id === 'd-port') applies = `OR(LEN(TRIM($${p}${r}))=0,COUNTIF(${definesName('p-type')},TRIM($${p}${r}))=0,${is(p, 'TCP')},${is(p, 'UDP')},${is(p, 'SCTP')})`;
    } else if (c.id === 'nat-port' || c.id === 'translation-port') applies = `NOT(${is(at('nat-type'), 'SNAT')})`;
    // an SNAT's nat-ip may stay empty (a PAT, decided against the model on import): no formula warning then
    const emptyOk = kind === 'nat_rules' && c.id === 'nat-ip' ? `NOT(${is(at('nat-type'), 'SNAT')})` : null;
    if (c.empty === 'warn') add(`AND(${[filled, blank(x)].concat(applies ? [applies] : [], emptyOk ? [emptyOk] : [], optionalEmpty ? [`NOT(${optionalEmpty})`] : []).join(',')})`);
    if (applies) add(`AND(${[some(x), `NOT(${applies})`].concat(harmless ? [`NOT(${harmless})`] : []).join(',')})`);
    if (c.kind === 'enum') add(`AND(${some(x)},COUNTIF(${definesName(c.id)},TRIM(${x}${r}))=0)`);
    if (GRAMMAR_FORMULA[c.kind]) add(GRAMMAR_FORMULA[c.kind](`${x}${r}`));
  }
  return out;
}

/** Excel's longest data-validation formula. */
export const MAX_VALIDATION_FORMULA = 255;

/**
 * The warning-style custom validations of the grammar columns (the same grammar as the formats): Excel shows the
 * message when a value breaks it, and lets the person keep it ("Yes"). Enumerated columns have their list
 * validation (a cell has one validation only), so these are the address, port, ICMP and NAT columns. Excel
 * refuses a validation formula over 255 characters: only the grammars whose whole formula fits (one port, an ICMP
 * value) get one; the address and ports grammars are marked by the conditional formats (a name with a relative
 * reference would lift the limit, but nobody can check it in Excel from here).
 */
export function sheetChecks(kind: RulesetKind, lastRow: number, firstRow = 2): SheetCheck[] {
  const out: SheetCheck[] = [];
  COLUMNS[kind].forEach((c, i) => {
    const f = GRAMMAR_FORMULA[c.kind];
    if (!f) return;
    const x = colName(i);
    const formula = `NOT(${f(`${x}${firstRow}`)})`;
    if (formula.length <= MAX_VALIDATION_FORMULA) out.push({ sqref: `${x}${firstRow}:${x}${lastRow}`, formula, title: c.id, message: GRAMMAR_MESSAGE[c.kind] });
  });
  return out;
}

/** Fixed VBA of the ruleset sheet's document module: every change goes to the checks module (model/ruleset-vba.ts). */
export const SHEET_MODULE_CODE = 'Private Sub Worksheet_Change(ByVal Target As Range)\r\n    NetAtlasChecks.NetAtlasCheckRange Target\r\nEnd Sub\r\n';

/**
 * The workbook of one ruleset: its sheet (named by the kind) as an Excel Table with the contract's columns and
 * the netatlas-id column, dropdowns from the Defines sheet, warnings by conditional formatting, header notes from
 * the legend; a protected Defines sheet (the allowed values) and a protected Legend sheet (every column, with an
 * example). `vbaSource`: the checks module's source (model/ruleset-vba.ts vbaModuleSource): a macro-enabled
 * workbook (.xlsm) whose sheet checks each changed cell like the web app.
 */
export function rulesetXlsx(e: RulesetExport, opts: { vbaSource?: string } = {}): { bytes: Uint8Array } | { error: string } {
  const kind = e.kind;
  const t = rulesetTable(e);
  if ('error' in t) return t;
  const N = WORKBOOK_NAMES;
  const cols = COLUMNS[kind];
  const enums = cols.filter((c) => c.kind === 'enum');
  const lastRow = Math.max(XLSX_LIST_ROWS, t.rows.length) + 1;
  const columns: SheetColumn[] = cols.map((c) => ({ header: c.id, note: legendNote(c), mono: c.mono, width: width(c), ...(c.kind === 'enum' ? { listName: definesName(c.id) } : {}) }));
  columns.push({ header: t.header[t.header.length - 1], note: ID_NOTE, mono: true, width: 24 });
  const macro = opts.vbaSource !== undefined;
  const data: SheetSpec = { name: kind, columns, rows: t.rows, idColumn: true, table: N.table, warnings: sheetWarnings(kind, lastRow), checks: sheetChecks(kind, lastRow), formatRows: lastRow - 1, ...(macro ? { codeName: N.sheetCode } : {}) };
  // Defines: one column per enumerated field, its header the field's id
  const longest = Math.max(...enums.map((c) => (c.values as readonly string[]).length));
  const defines: SheetSpec = {
    name: N.defines,
    columns: enums.map((c) => ({ header: c.id, mono: true, width: 18, note: `The values ${c.id} takes (the dropdown's list). Read-only.` })),
    rows: Array.from({ length: longest }, (_, r) => enums.map((c) => (c.values as readonly string[])[r] || '')),
    protect: true,
    ...(macro ? { codeName: N.definesCode } : {}),
  };
  const names = enums.map((c, i) => ({ name: definesName(c.id), ref: `${N.defines}!$${colName(i)}$2:$${colName(i)}$${(c.values as readonly string[]).length + 1}` }));
  const legendRows = cols.map((c) => [c.id, c.legend.meaning, c.legend.values, c.legend.empty, LEGEND_EXAMPLES[kind][c.id] || '']);
  legendRows.push([ID_COLUMN, ID_NOTE, '<id>@<8 hex digits>, or empty', 'a new row (NetAtlas gives it an id)', 'cm-12@3fa9c2d1']);
  const legend: SheetSpec = {
    name: N.legend,
    columns: [
      { header: 'field', width: 18, mono: true },
      { header: 'what it means', width: 70 },
      { header: 'values', width: 36 },
      { header: 'empty', width: 28 },
      { header: 'example', width: 22, mono: true },
    ],
    rows: legendRows,
    protect: true,
    ...(macro ? { codeName: N.legendCode } : {}),
  };
  let vba: Uint8Array | undefined;
  if (macro) {
    try {
      vba = vbaProjectBin([
        { name: 'ThisWorkbook', type: 'document', source: documentModuleSource('ThisWorkbook', 'workbook', '') },
        { name: N.sheetCode, type: 'document', source: documentModuleSource(N.sheetCode, 'sheet', SHEET_MODULE_CODE) },
        { name: N.definesCode, type: 'document', source: documentModuleSource(N.definesCode, 'sheet', '') },
        { name: N.legendCode, type: 'document', source: documentModuleSource(N.legendCode, 'sheet', '') },
        { name: N.checks, type: 'standard', source: opts.vbaSource as string },
      ]);
    } catch (err) {
      return { error: `The macros could not be written: ${err instanceof Error ? err.message : String(err)}` };
    }
  }
  return workbookBytes({ sheets: [data, defines, legend], names, ...(vba ? { vba, codeName: 'ThisWorkbook' } : {}) });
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

const knownHeader = (kind: RulesetKind) => (h: string): boolean => COLUMNS[kind].some((c) => c.id === h) || HEADER_VARIANTS[asciiLower(h)] !== undefined || isIdHeader(h);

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
    let id = ids.indexOf(h) >= 0 ? h : HEADER_VARIANTS[asciiLower(h)];
    if (id && id !== h) mapped.push(`${h.slice(0, 40)} → ${id}`);
    if (!id) {
      const near = ids.find((x) => asciiLower(x) === asciiLower(h));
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
