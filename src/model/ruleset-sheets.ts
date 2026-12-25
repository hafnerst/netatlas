/**
 * Rulesets in spreadsheets: the field contract (model/ruleset.ts) put onto
 * the codecs (CSV: model/rules-csv.ts; XLSX: model/xlsx-write.ts,
 * model/xlsx-read.ts) and the reserved id column (model/sheet-ids.ts).
 *
 *  Export: the contract's columns with their exact ids, each row's cells as
 *  written, then the `netatlas-id` column (`<id>@<baseline>`, the scope
 *  marker in its header). CSV: one header row, the contract's order. XLSX
 *  (SHEET_ROWS): row 1 the column groups' band (model/column-groups.ts,
 *  merged cells) and the status cell, row 2 the column names in the groups'
 *  order, the data from row 3; dropdowns from the enums, notes and a
 *  read-only `legend` sheet from the legend texts, the monospaced font where
 *  the contract says `mono`, optional columns with a lighter header.
 *
 *  A communication matrix exported with its rows' connection states also has
 *  the read-only `connection` column before it (CONNECTION_COLUMN): what the
 *  editor's mark says, for the reader. Import ignores it, whatever it holds.
 *
 *  Import: the header mapped to contract ids (exact; the variant spellings
 *  of `bandwith` and `max-latency` mapped and reported), in any order. A
 *  workbook's header is row 1 (the old layout) or row 2 under a row 1 that
 *  holds only NetAtlas's band texts; anything else in row 1, a header lower
 *  down, a formula in row 1 or a merged range outside row 1 is refused.
 *  Each row a RulesetRow with its problems: the cell's own (a formula, a
 *  date…), then rowProblems; a malformed netatlas-id cell only warns (the
 *  row is then matched by its content). Nothing here touches a model:
 *  matching rows to the model, the preview and the apply step come after.
 *
 * DOM-free.
 */
import { COLUMN_GROUPS, GROUP_LABELS, groupedColumns, isOptionalColumn } from './column-groups';
import { argb, SHEET_TOKENS } from './sheet-look';
import { asciiLower, cellText, COLUMNS, HEADER_VARIANTS, ID_ALIAS, ID_PREFIX, idAliasProblem, LEGEND_EXAMPLES, Column, parseRowId, RULESET_KINDS, RULESET_NAME, RowProblem, rowCanonical, rowProblems, RulesetKind, RulesetRow } from './ruleset';
import { Device } from './types';
import { csvFile, csvRoundTrips, CSV_LIMITS, parseCsv } from './rules-csv';
import { ID_COLUMN, idCell, IdCellRead, isIdHeader, parseIdCell, parseScopeHeader, rowHash, scopeHeader, ScopeRead } from './sheet-ids';
import { Cell, cellRef, Grid, readXlsx, XLSX_LIMITS } from './xlsx-read';
import { BandCell, colName, SheetCheck, SheetColumn, SheetSpec, SheetWarning, workbookBytes, XLSX_LIST_ROWS } from './xlsx-write';
import { GRAMMAR_FORMULA, GRAMMAR_MESSAGE, icmpCodeBad, translationBad } from './sheet-formulas';
import { documentModuleSource, vbaProjectBin } from './vba-project';

/** A ruleset to export: its rows in authored order, and whether it is all of them. */
export interface RulesetExport {
  kind: RulesetKind;
  device: string;
  rows: RulesetRow[];
  /** a selection: the number of rows the ruleset has */
  selectionOf?: number;
  /** a communication matrix: what each row's connection mark says, by row id (connectionText); the export then has the `connection` column */
  connections?: ReadonlyMap<string, string>;
}

/** The read-only column of a communication matrix that says whether a row's traffic is modelled. */
export const CONNECTION_COLUMN = 'connection';

/** What the connection column is, for its header note and the Legend sheet. */
export const CONNECTION_NOTE = 'Read-only: whether the model has a connection for this row, as the mark in NetAtlas shows it at export. Import ignores this column.';

/** Has an export the connection column? */
const withConnection = (e: RulesetExport): boolean => e.kind === 'communication_matrix' && !!e.connections;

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
  if (withConnection(e)) header.push(CONNECTION_COLUMN);
  header.push(
    scopeHeader(e.selectionOf === undefined ? { scope: 'full', device: e.device, ruleset: e.kind } : { scope: 'selection', device: e.device, ruleset: e.kind, count: e.rows.length, total: e.selectionOf }),
  );
  const rows: string[][] = [];
  for (let k = 0; k < e.rows.length; k++) {
    const r = e.rows[k];
    if (!r.id) return { error: `Row ${k + 1} of ${e.device}'s ${e.kind} has no id: assign the missing ids first.` };
    if (e.rows.findIndex((x) => x.id === r.id) !== k) return { error: `The id ${r.id} is used twice in ${e.device}'s ${e.kind}: assign new ids first.` };
    const line = cols.map((c) => (r[c.id] === undefined ? '' : String(r[c.id])));
    if (withConnection(e)) line.push((e.connections as ReadonlyMap<string, string>).get(r.id) || '');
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
  t.rows.forEach((r, k) => r.forEach((v, c) => t.header[c] !== CONNECTION_COLUMN && !csvRoundTrips(v) && bad.push({ row: k + 1, column: t.header[c] })));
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
export const WORKBOOK_NAMES = { table: 'NetAtlasRules', defines: 'Defines', legend: 'Legend', sheetCode: 'NetAtlasSheet', definesCode: 'NetAtlasDefines', legendCode: 'NetAtlasLegend', checks: 'NetAtlasChecks', status: 'NA_Status' };

/** The rows of an exported ruleset sheet (1-based): the group band, the column names, the first rule. */
export const SHEET_ROWS = { band: 1, header: 2, data: 3 } as const;

/** The header note's line on a column whose grammar the formulas check (D11: say what runs without macros). */
export const GRAMMAR_NOTE = 'Without macros, a malformed value is highlighted (an IPv6 range only by its shape); the .xlsm macro also explains it in a note. NetAtlas checks every cell again on import.';

/** The band text over the netatlas-id column. */
export const ID_BAND = 'NetAtlas';

/**
 * The status cell's texts (row 1, right of the table). The .xlsm is written with `macrosOff`; its Workbook_Open
 * writes `active` (and BeforeSave puts `macrosOff` back, so a saved file never claims checks that may not run).
 */
export const STATUS_TEXT = {
  macrosOff: 'Macros are off: only the basic checks run (dropdowns and highlighting). Enable macros for the full checks.',
  active: 'NetAtlas checks are active: each changed cell is checked as in NetAtlas.',
  xlsx: 'Checks in this file: dropdowns and highlighting (no macros). NetAtlas checks every cell again on import.',
} as const;

/** What row 1 of an imported workbook may hold above the header: the band's and the status cell's texts. */
const BAND_TEXTS = new Set<string>(GROUP_LABELS.concat([ID_BAND, STATUS_TEXT.macrosOff, STATUS_TEXT.active, STATUS_TEXT.xlsx]));

/** A ruleset sheet's columns in the workbook's order: the groups' order (model/column-groups.ts). */
export function sheetColumns(kind: RulesetKind): Column[] {
  return groupedColumns(kind).map((id) => COLUMNS[kind].find((c) => c.id === id) as Column);
}

/** The input message of a list column: its values (the contract's, never model text). */
export const listPrompt = (c: Column): string => {
  const values = (c.values as readonly string[]).join(', ');
  return `Pick from the list: ${values.length > 200 ? values.slice(0, 200) + ', …' : values}.`;
};

/** RGB() of a token's colour, for the macros. */
const vbaRgb = (hex: string): string => {
  const a = argb(hex);
  return `RGB(${parseInt(a.slice(2, 4), 16)}, ${parseInt(a.slice(4, 6), 16)}, ${parseInt(a.slice(6, 8), 16)})`;
};

/**
 * Fixed VBA of the workbook's document module: the status cell says whether the macros run. Workbook_Open (only
 * when macros are enabled) writes "active"; BeforeSave writes "macros are off" back so the saved file starts in
 * that state, and AfterSave shows "active" again. Events are off while the cell is written (no check runs on it).
 */
export const WORKBOOK_MODULE_CODE = [
  'Private Sub Workbook_Open()',
  '    NetAtlasStatus True',
  '    ThisWorkbook.Saved = True',
  'End Sub',
  'Private Sub Workbook_BeforeSave(ByVal SaveAsUI As Boolean, Cancel As Boolean)',
  '    NetAtlasStatus False',
  'End Sub',
  'Private Sub Workbook_AfterSave(ByVal Success As Boolean)',
  '    NetAtlasStatus True',
  '    ThisWorkbook.Saved = True',
  'End Sub',
  'Private Sub NetAtlasStatus(ByVal active As Boolean)',
  '    Dim ev As Boolean',
  '    On Error Resume Next',
  '    ev = Application.EnableEvents',
  '    Application.EnableEvents = False',
  `    With ThisWorkbook.Names("${WORKBOOK_NAMES.status}").RefersToRange`,
  '        If active Then',
  `            .Value = "${STATUS_TEXT.active}"`,
  `            .Font.Color = ${vbaRgb(SHEET_TOKENS.text)}`,
  '            .Interior.Pattern = -4142',
  '        Else',
  `            .Value = "${STATUS_TEXT.macrosOff}"`,
  `            .Font.Color = ${vbaRgb(SHEET_TOKENS.warn)}`,
  `            .Interior.Color = ${vbaRgb(SHEET_TOKENS['an-soft'])}`,
  '        End If',
  '    End With',
  '    Application.EnableEvents = ev',
  'End Sub',
  '',
].join('\r\n');

/**
 * The conditional-formatting warnings of a ruleset sheet: what formulas can check, built from the contract's
 * column layout (fixed code: never model text). An empty cell that should be filled in on a row that has
 * something (applicability as the contract's `applies`), a value of an enumerated column that is not in its
 * Defines list (case-insensitive, as import reads it), a value in a field that does not apply, and the grammar
 * of the address, port, ICMP and NAT cells (model/sheet-formulas.ts: IPv4 octets and prefix, the shape of an IPv6
 * range, ports, ICMP 0-255), so a workbook without macros still marks them. Columns in the sheet's order
 * (sheetColumns). `firstRow`: the sheet row of the first data row (SHEET_ROWS.data; the formulas are relative to it).
 */
export function sheetWarnings(kind: RulesetKind, lastRow: number, firstRow: number = SHEET_ROWS.data): SheetWarning[] {
  const cols = sheetColumns(kind);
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
    } else if (c.id === 'nat-port' || c.id === 'translation-port') applies = `NOT(OR(${is(at('nat-type'), 'SNAT')},${is(at('nat-type'), 'NO_NAT')},${is(at('p-type'), 'ANY')}))`;
    // a DNAT's network-interface may stay empty (its way out follows from routing)
    if (kind === 'nat_rules' && c.id === 'network-interface') optionalEmpty = is(at('nat-type'), 'DNAT');
    // (an exemption translates to nothing: its addresses may stay empty)
    if (kind === 'nat_rules' && (c.id === 'nat-ip' || c.id === 'translation-ip')) optionalEmpty = is(at('nat-type'), 'NO_NAT');
    // an SNAT's nat-ip may stay empty (a PAT, decided against the model on import): no formula warning then
    const emptyOk = kind === 'nat_rules' && c.id === 'nat-ip' ? `NOT(${is(at('nat-type'), 'SNAT')})` : null;
    if (c.empty === 'warn') add(`AND(${[filled, blank(x)].concat(applies ? [applies] : [], emptyOk ? [emptyOk] : [], optionalEmpty ? [`NOT(${optionalEmpty})`] : []).join(',')})`);
    if (applies) add(`AND(${[some(x), `NOT(${applies})`].concat(harmless ? [`NOT(${harmless})`] : []).join(',')})`);
    if (c.kind === 'enum') add(`AND(${some(x)},COUNTIF(${definesName(c.id)},TRIM(${x}${r}))=0${kind === 'nat_rules' && c.id === 'p-type' ? `,SUBSTITUTE(UPPER(${x}${r})," ","")<>"UDP,TCP",SUBSTITUTE(UPPER(${x}${r})," ","")<>"TCP,UDP"` : ''})`);
    if (c.kind === 'nat-to') add(translationBad(`${x}${r}`, is(at('nat-type'), 'SNAT'), is(at('nat-type'), 'NO_NAT')));
    else if (GRAMMAR_FORMULA[c.kind]) add(GRAMMAR_FORMULA[c.kind](`${x}${r}`));
    // an ICMP code that doesn't fit its type (ruleset.ts icmpCodeFit; too long for a validation's 255 characters)
    if (kind === 'communication_matrix' && c.id === 'p-option-code') add(icmpCodeBad(`${x}${r}`, `$${at('p-option-type')}${r}`, `$${at('p-type')}${r}`));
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
export function sheetChecks(kind: RulesetKind, lastRow: number, firstRow: number = SHEET_ROWS.data): SheetCheck[] {
  const out: SheetCheck[] = [];
  sheetColumns(kind).forEach((c, i) => {
    const f = GRAMMAR_FORMULA[c.kind];
    // (a translation-ip's rule depends on its row, so it is no single grammar: only the conditional formats have it)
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
  const contract = COLUMNS[kind];
  const cols = sheetColumns(kind);
  const enums = contract.filter((c) => c.kind === 'enum');
  const lastRow = Math.max(XLSX_LIST_ROWS, t.rows.length) + SHEET_ROWS.header;
  const columns: SheetColumn[] = cols.map((c) => {
    const optional = isOptionalColumn(kind, c.id);
    return {
      header: c.id,
      note: legendNote(c) + (GRAMMAR_FORMULA[c.kind] ? `\n${GRAMMAR_NOTE}` : '') + (optional ? '\n(optional)' : ''),
      mono: c.mono,
      width: width(c),
      optional,
      ...(c.kind === 'enum' ? { listName: definesName(c.id), prompt: listPrompt(c) } : {}),
    };
  });
  const conn = withConnection(e);
  if (conn) columns.push({ header: CONNECTION_COLUMN, note: CONNECTION_NOTE, width: 30, optional: true });
  columns.push({ header: t.header[t.header.length - 1], note: ID_NOTE, mono: true, width: 24 });
  // the rows' cells in the sheet's order (rulesetTable gives the contract's, then the connection, then the id)
  const order = cols.map((c) => contract.indexOf(c)).concat(conn ? [contract.length, contract.length + 1] : [contract.length]);
  const rows = t.rows.map((r) => order.map((k) => r[k]));
  const band: BandCell[] = [];
  for (const g of COLUMN_GROUPS[kind]) band.push({ from: band.length ? band[band.length - 1].to + 1 : 0, to: (band.length ? band[band.length - 1].to + 1 : 0) + g.columns.length - 1, text: g.label, tone: g.tone });
  band.push({ from: cols.length, to: cols.length + (conn ? 1 : 0), text: ID_BAND, tone: 5 });
  const macro = opts.vbaSource !== undefined;
  const data: SheetSpec = {
    name: kind,
    columns,
    rows,
    idColumn: true,
    table: N.table,
    warnings: sheetWarnings(kind, lastRow, SHEET_ROWS.data),
    checks: sheetChecks(kind, lastRow, SHEET_ROWS.data),
    formatRows: lastRow - SHEET_ROWS.header,
    band,
    status: macro ? { text: STATUS_TEXT.macrosOff, name: N.status, look: 'warn' } : { text: STATUS_TEXT.xlsx, name: N.status, look: 'note' },
    ...(macro ? { codeName: N.sheetCode } : {}),
  };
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
  const legendRows = contract.map((c) => [c.id, c.legend.meaning, c.legend.values, c.legend.empty, LEGEND_EXAMPLES[kind][c.id] || '']);
  if (conn) legendRows.push([CONNECTION_COLUMN, CONNECTION_NOTE, 'modelled, automatic, not modelled, or empty', 'not a connection (a subnet, ANY, a row that refuses the traffic)', 'modelled: web-db']);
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
        { name: 'ThisWorkbook', type: 'document', source: documentModuleSource('ThisWorkbook', 'workbook', WORKBOOK_MODULE_CODE) },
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

const knownHeader = (kind: RulesetKind) => (h: string): boolean => COLUMNS[kind].some((c) => c.id === h) || HEADER_VARIANTS[asciiLower(h)] !== undefined || isIdHeader(h) || h.trim() === ID_ALIAS || isConnectionHeader(kind, h);

/** Is a header cell the read-only connection column of a communication matrix? */
const isConnectionHeader = (kind: RulesetKind, h: string): boolean => kind === 'communication_matrix' && h.trim() === CONNECTION_COLUMN;

/** The contract column of each header cell (or the id column), or why the header is refused. */
function mapHeader(kind: RulesetKind, header: string[]): { cols: Array<string | null>; idAt: number; alias: boolean; ignored: ReadonlySet<number>; mapped: string[] } | Fail {
  const ids = COLUMNS[kind].map((c) => c.id);
  const cols: Array<string | null> = [];
  const seen = new Set<string>();
  const mapped: string[] = [];
  const ignored = new Set<number>();
  let idAt = -1;
  let alias = false;
  for (let i = 0; i < header.length; i++) {
    const h = header[i].trim();
    // the id column: NetAtlas's `netatlas-id` (an id and its baseline), or a plain `id` (the editor's header: the id only)
    if (isIdHeader(h) || h === ID_ALIAS) {
      const mine = h === ID_ALIAS;
      if (idAt >= 0) return { error: mine === alias ? `The header has two "${h}" columns.` : `The header has both "${ID_COLUMN}" and "${ID_ALIAS}": keep one of them (Export writes "${ID_COLUMN}").` };
      idAt = i;
      alias = mine;
      cols.push(null);
      continue;
    }
    if (isConnectionHeader(kind, h)) {
      ignored.add(i);
      cols.push(null);
      continue;
    }
    let id = ids.indexOf(h) >= 0 ? h : HEADER_VARIANTS[asciiLower(h)];
    if (id && id !== h) mapped.push(`${h.slice(0, 40)} → ${id}`);
    if (!id) {
      const near = ids.find((x) => asciiLower(x) === asciiLower(h));
      if (h === '' && header.slice(i).every((x) => x.trim() === '')) break;
      if (!near && asciiLower(h) === ID_ALIAS) return { error: `The column "${h.slice(0, 40)}" must be written "${ID_ALIAS}" (the row's id) or "${ID_COLUMN}" (as Export writes it).` };
      return { error: near ? `The column "${h.slice(0, 40)}" must be written "${near}".` : `The column "${h.slice(0, 40)}" is not a column of ${RULESET_NAME[kind]}: rename it to one of its columns, or delete it. For row ids use "${ID_COLUMN}" (Export fills it) or "${ID_ALIAS}".` };
    }
    if (seen.has(id)) return { error: `The column "${id}" appears twice.` };
    seen.add(id);
    cols.push(id);
  }
  const missing = ids.filter((x) => !seen.has(x));
  if (missing.length) return { error: `The header lacks ${missing.length === 1 ? 'the column' : 'the columns'} ${missing.join(', ')}.` };
  return { cols, idAt, alias, ignored, mapped };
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
  // (a plain `id` column has no scope: the file is like one without an id column, only matched by id first)
  const scope = m.idAt >= 0 && !m.alias ? parseScopeHeader(header[m.idAt], RULESET_KINDS) : null;
  if (scope && 'error' in scope) return scope;
  if (scope && 'ruleset' in scope && scope.ruleset !== kind) return { error: `The file holds ${RULESET_NAME[scope.ruleset as RulesetKind] || scope.ruleset}, not ${RULESET_NAME[kind]}.` };
  const out: ImportedTable = { kind, scope, rows: [], mapped: m.mapped, blank: 0 };
  for (let k = 0; k < body.length; k++) {
    // (the read-only connection column is dropped before anything looks at it: a row with nothing else is blank)
    const cells = m.ignored.size ? body[k].map((c, i) => (m.ignored.has(i) ? null : c)) : body[k];
    if (cells.every((c) => c === null || c === undefined || (typeof c === 'string' ? c.trim() === '' : 'text' in c && c.text.trim() === ''))) {
      out.blank++;
      continue;
    }
    const row: RulesetRow = {};
    const problems: RowProblem[] = [];
    let id: IdCellRead | null = m.idAt >= 0 ? { blank: true } : null;
    for (let c = 0; c < m.cols.length; c++) {
      if (m.ignored.has(c)) continue;
      const v = cells[c];
      if (v !== null && v !== undefined && typeof v !== 'string' && 'problem' in v) {
        problems.push({ column: m.cols[c] || ID_COLUMN, value: '', expected: 'a value', message: `${cellRef(lines[k] - 1, c)} holds ${PROBLEM_TEXT[v.problem]}.`, severity: 'error' });
        continue;
      }
      const text = v === null || v === undefined ? '' : typeof v === 'string' ? v : v.text;
      if (c === m.idAt && m.alias) {
        // the plain `id` column: an id of this ruleset without a baseline; anything else warns and the content decides
        const bad = idAliasProblem(kind, text);
        id = bad ? { error: bad } : cellText(text) === '' ? { blank: true } : { id: cellText(text), hash: null };
        if ('error' in id) problems.push({ column: ID_ALIAS, value: text.slice(0, 80), expected: `a row id (${ID_PREFIX[kind]}1 …), or empty for a new row`, message: `${id.error} The row is matched by its content instead.`, severity: 'warning' });
        continue;
      }
      if (c === m.idAt) {
        id = parseIdCell(text);
        if ('id' in id) {
          const p = parseRowId(id.id);
          if (!p || p.kind !== kind) id = { error: `"${ID_COLUMN}" holds an id that is no row id of ${RULESET_NAME[kind]}.` };
        }
        // NetAtlas's own column: a damaged cell never blocks the import; the row is then matched by its content
        if ('error' in id) problems.push({ column: ID_COLUMN, value: text.slice(0, 80), expected: '<id>@<8 hex digits>, or empty for a new row', message: `${id.error} The row is matched by its content instead.`, severity: 'warning' });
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

/** A row's cells as text, or the first cell that holds a formula, a date, a boolean or an error. */
function rowTexts(g: Grid, r: number): string[] | { col: number; problem: string } {
  const out: string[] = [];
  const row = g.rows[r] || [];
  for (let c = 0; c < row.length; c++) {
    const h = row[c];
    if (h && !('text' in h)) return { col: c, problem: h.problem };
    out.push(h ? h.text : '');
  }
  return out;
}

/**
 * Where a ruleset sheet's header is (0-based): row 1 (the old layout, and every file without the band), or row 2
 * when row 1 is NetAtlas's band, i.e. holds nothing but the band's and the status cell's fixed texts. Refused: a
 * header further down (a title row of one's own is not skipped: its text would be lost silently), a formula or
 * another value in row 1 above a row-2 header, and a merged range anywhere but row 1 (a merged cell keeps only its
 * first value, so a rule's fields would go missing without a word).
 */
function headerRow(kind: RulesetKind, g: Grid): { row: number } | Fail {
  for (const [r1, c1, r2, c2] of g.merges)
    if (r1 !== 0 || r2 !== 0) return { error: `The cells ${cellRef(r1, c1)}:${cellRef(r2, c2)} are merged: unmerge them (a merged cell keeps only its first value).` };
  const first = rowTexts(g, 0);
  if (!Array.isArray(first)) return { error: `Cell ${cellRef(0, first.col)} holds ${PROBLEM_TEXT[first.problem]}.` };
  const known = knownHeader(kind);
  const named = first.filter((h) => h.trim() !== '');
  // the old layout: row 1 holds column names
  if (named.some((h) => known(h.trim()))) {
    if (g.merges.length) return { error: `The header row has merged cells (${cellRef(g.merges[0][0], g.merges[0][1])}): unmerge them.` };
    return { row: 0 };
  }
  const band = named.every((h) => BAND_TEXTS.has(h.trim()));
  const second = rowTexts(g, 1);
  if (!Array.isArray(second)) return { error: `The header cell ${cellRef(1, second.col)} holds ${PROBLEM_TEXT[second.problem]}.` };
  const headerBelow = second.some((h) => known(h.trim()));
  if (band && headerBelow) return { row: 1 };
  if (headerBelow) return { error: 'Row 1 holds text above the header that is not NetAtlas\'s column groups: delete that row, or move it to another sheet.' };
  for (let r = 2; r < Math.min(g.rows.length, 12); r++) {
    const t = rowTexts(g, r);
    if (Array.isArray(t) && t.some((h) => known(h.trim()))) return { error: `The header is in row ${r + 1}: it must be row 1, or row 2 below NetAtlas's column groups. Delete the rows above it.` };
  }
  return { error: band && named.length ? 'Row 2 holds no column names: the header must be the row below the column groups.' : `Row 1 holds no column names of ${RULESET_NAME[kind]}.` };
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
    const at = headerRow(kind, g);
    if ('error' in at) return { error: `The ${kind} sheet: ${at.error}` };
    const header = (g.rows[at.row] || []).map((h) => (h && 'text' in h ? h.text : ''));
    const body = g.rows.slice(at.row + 1);
    if (body.length > XLSX_LIST_ROWS) return { error: `The ${kind} sheet has more than ${XLSX_LIST_ROWS} rows below its header.` };
    const lines = body.map((_, k) => k + at.row + 2);
    const t = importTable(kind, header, body, lines);
    if ('error' in t) return { error: `The ${kind} sheet: ${t.error}` };
    tables.push(t);
  }
  return { tables, missing: r.missing, caseVariants: Array.from(r.caseVariants.entries()), macros: r.macros };
}
