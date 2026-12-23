/**
 * Spreadsheet workbooks (.xlsx, and .xlsm with a VBA project), written
 * without a dependency: OOXML parts in a deflated zip (model/zip.ts), the
 * same input always giving the same bytes (no document properties, no time
 * stamps).
 *
 *  - Every cell is an inline string, never a formula: what a cell holds is
 *    the text as written, so nothing in it can run in a spreadsheet and no
 *    apostrophe is needed (unlike CSV). Characters XML cannot hold are
 *    written as OOXML's _xHHHH_ escapes (and a literal "_xHHHH_" as
 *    "_x005F_xHHHH_"), so the reader gets back exactly the text.
 *  - Every column is formatted as Text, the cells and the column itself
 *    (so rows typed in later are text too): a spreadsheet then keeps
 *    "80,443" or "1-12" as typed instead of turning them into a number or a
 *    date.
 *  - A data sheet can be an Excel Table (banded rows in the NetAtlas table
 *    style, its own filter buttons), with a frozen header row, notes on the
 *    header cells, dropdowns (an inline list, or a defined name over a list
 *    sheet), and warnings by conditional formatting: formulas the caller
 *    gives, written as given (fixed code from the caller's column layout,
 *    never model text), shown with the warning fill.
 *  - A data sheet can have a band above its header (row 1: merged cells,
 *    one per column group, in the group's colour; the header is then row 2
 *    and the data starts in row 3), and a status cell right of the table
 *    in row 1 (after one empty column), covered by a defined name.
 *  - Optional columns have a lighter header. List columns show an input
 *    message; `checks` are custom-formula validations (the caller's fixed
 *    code) whose message is a warning, never a refusal.
 *  - A sheet can be protected (read-only, no password: a convenience, not
 *    protection).
 *  - With a VBA project (model/vba-project.ts) the workbook is
 *    macro-enabled (.xlsm): its content type, the project part and the code
 *    names that tie the sheets to their document modules.
 *  - The NetAtlas Light theme's colours (model/sheet-look.ts).
 *
 * DOM-free.
 */
import { argb, SHEET_FONTS, SHEET_TOKENS } from './sheet-look';
import { zipFiles, ZipFile } from './zip';

export interface SheetColumn {
  header: string;
  /** the column's legend text: a note on its header cell */
  note?: string;
  /** addresses, ports, ids: the monospaced font */
  mono?: boolean;
  /** width in characters (default 16) */
  width?: number;
  /** a dropdown of these values (inline: at most 255 characters with the commas) */
  list?: readonly string[];
  /** a dropdown of the cells a defined name covers (wins over `list`) */
  listName?: string;
  /** may stay empty: the header is drawn lighter */
  optional?: boolean;
  /** the input message of the column's dropdown (shown when a cell is selected) */
  prompt?: string;
}

/** One merged cell of the band above the header: columns from..to (0-based, inclusive), its text and colour (1-5). */
export interface BandCell {
  from: number;
  to: number;
  text: string;
  tone: 1 | 2 | 3 | 4 | 5;
}

/** The status cell right of the table in row 1: its text, the defined name that covers it, and its look. */
export interface StatusCell {
  text: string;
  name: string;
  /** 'warn': the warning colours; 'note': muted text */
  look: 'warn' | 'note';
}

/** A warning by conditional formatting: where, and the formula (relative to the range's top-left cell) that is true for a cell to warn about. */
export interface SheetWarning {
  sqref: string;
  formula: string;
}

/** A data validation that only warns (custom formula, TRUE = valid, relative to the range's top-left cell) with its own title and message. */
export interface SheetCheck {
  sqref: string;
  formula: string;
  title: string;
  message: string;
}

export interface SheetSpec {
  /** at most 31 characters, none of []:*?/\ */
  name: string;
  columns: SheetColumn[];
  rows: string[][];
  /** the last column is the reserved netatlas-id column (its own muted style) */
  idColumn?: boolean;
  /** an Excel Table over the header and rows: its name (a valid name, unique in the workbook) */
  table?: string;
  /** read-only (sheet protection without a password) */
  protect?: boolean;
  /** conditional-formatting warnings */
  warnings?: SheetWarning[];
  /** warning-style custom data validations (the grammar columns; a cell with a dropdown has none) */
  checks?: SheetCheck[];
  /** the rows below the header that keep dropdowns and warnings (default: the data rows, at least XLSX_LIST_ROWS) */
  formatRows?: number;
  /** the VBA code name of the sheet (a macro-enabled workbook ties it to its document module) */
  codeName?: string;
  /** the band above the header (row 1); the header moves to row 2 */
  band?: BandCell[];
  /** the status cell (with a band only) */
  status?: StatusCell;
}

export interface WorkbookSpec {
  sheets: SheetSpec[];
  /** defined names (workbook scope): a name and the range it covers ("Defines!$A$2:$A$5") */
  names?: Array<{ name: string; ref: string }>;
  /** xl/vbaProject.bin: the workbook becomes macro-enabled (.xlsm) */
  vba?: Uint8Array;
  /** the workbook's VBA code name (with `vba`) */
  codeName?: string;
}

/** Excel's most characters in a cell. */
export const XLSX_MAX_CELL = 32767;
/** The rows below the header that keep the dropdowns and warnings: the most rules of a ruleset (DECISIONS-RULESETS 18). */
export const XLSX_LIST_ROWS = 5000;
/** The longest list a validation can hold inline: 255 characters with its commas. */
const MAX_LIST = 255;
/** The table style every Table of the workbook uses (styles.xml). */
export const TABLE_STYLE = 'NetAtlas';

const NS_MAIN = 'http://schemas.openxmlformats.org/spreadsheetml/2006/main';
const NS_R = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
const NS_PKG_REL = 'http://schemas.openxmlformats.org/package/2006/relationships';
const REL = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships/';
const HEAD = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\r\n';
const NAME_RE = /^[A-Za-z_][A-Za-z0-9_.]{0,254}$/;
const CELLISH = /^[A-Za-z]{1,3}[0-9]+$|^[RrCc][0-9]*$/;

/** The column letters of a 0-based index (0 → A, 26 → AA). */
export function colName(i: number): string {
  let s = '';
  for (let n = i + 1; n > 0; n = Math.floor((n - 1) / 26)) s = String.fromCharCode(65 + ((n - 1) % 26)) + s;
  return s;
}

/** XML text of a value: line ends as "\n", OOXML _xHHHH_ escapes for what XML cannot hold, then & < > (and " in attributes). */
export function ooxmlText(s: string, attr = false): string {
  const t = s.replace(/\r\n?/g, '\n').replace(/_x(?=[0-9A-Fa-f]{4}_)/g, '_x005F_x');
  let out = '';
  for (let i = 0; i < t.length; i++) {
    const c = t.charCodeAt(i);
    if (c >= 0xd800 && c <= 0xdbff && i + 1 < t.length && t.charCodeAt(i + 1) >= 0xdc00 && t.charCodeAt(i + 1) <= 0xdfff) {
      out += t[i] + t[i + 1];
      i++;
    } else if ((c < 0x20 && c !== 0x09 && c !== 0x0a) || c === 0xfffe || c === 0xffff || (c >= 0xd800 && c <= 0xdfff)) out += '_x' + c.toString(16).toUpperCase().padStart(4, '0') + '_';
    else if (c === 0x26) out += '&amp;';
    else if (c === 0x3c) out += '&lt;';
    else if (c === 0x3e) out += '&gt;';
    else if (attr && c === 0x22) out += '&quot;';
    else if (attr && (c === 0x0a || c === 0x09)) out += c === 0x0a ? '&#10;' : '&#9;';
    else out += t[i];
  }
  return out;
}

/** XML text of a formula or a name (the caller's fixed code): & < > escaped, nothing else changed. */
const xmlCode = (s: string): string => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

/** The style indexes of styles.xml (cellXfs) and its differential formats (dxfs). */
const S = { header: 1, text: 2, textZebra: 3, mono: 4, monoZebra: 5, id: 6, idZebra: 7, headerOptional: 8, band: 9, statusWarn: 14, statusNote: 15 };
/** The status cell's widest text, in characters (its column width). */
const STATUS_WIDTH = 70;
const DXF = { table: 0, tableHeader: 1, stripe: 2, warning: 3 };

function stylesXml(): string {
  const t = SHEET_TOKENS;
  const font = (opts: { b?: boolean; color: string; name: string; family: number }): string =>
    `<font>${opts.b ? '<b/>' : ''}<sz val="${SHEET_FONTS.size}"/><color rgb="${argb(opts.color)}"/><name val="${opts.name}"/><family val="${opts.family}"/></font>`;
  const solid = (hex: string): string => `<fill><patternFill patternType="solid"><fgColor rgb="${argb(hex)}"/><bgColor indexed="64"/></patternFill></fill>`;
  const side = (n: string): string => `<${n} style="thin"><color rgb="${argb(t.border)}"/></${n}>`;
  const xf = (font: number, fill: number): string =>
    `<xf numFmtId="49" fontId="${font}" fillId="${fill}" borderId="1" xfId="0" applyNumberFormat="1" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment vertical="top" wrapText="1"/></xf>`;
  // the band: bold text, centred, the group's fill; the status cell: no wrap (it runs over the empty cells to its right)
  const xfBand = (fill: number): string =>
    `<xf numFmtId="49" fontId="4" fillId="${fill}" borderId="1" xfId="0" applyNumberFormat="1" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="center" vertical="center"/></xf>`;
  const xfPlain = (font: number, fill: number): string =>
    `<xf numFmtId="49" fontId="${font}" fillId="${fill}" borderId="0" xfId="0" applyNumberFormat="1" applyFont="1" applyFill="1" applyAlignment="1"><alignment vertical="center"/></xf>`;
  // differential formats: a dxf's solid fill takes its colour in bgColor
  const dxfFill = (hex: string): string => `<fill><patternFill patternType="solid"><bgColor rgb="${argb(hex)}"/></patternFill></fill>`;
  const dxfBorder = `<border>${side('left')}${side('right')}${side('top')}${side('bottom')}${side('horizontal')}</border>`;
  return (
    HEAD +
    `<styleSheet xmlns="${NS_MAIN}">` +
    `<fonts count="7">${font({ color: t.text, name: SHEET_FONTS.body, family: 2 })}${font({ b: true, color: t['on-accent'], name: SHEET_FONTS.body, family: 2 })}${font({ color: t.text, name: SHEET_FONTS.mono, family: 3 })}${font({ color: t.muted, name: SHEET_FONTS.mono, family: 3 })}` +
    `${font({ b: true, color: t.text, name: SHEET_FONTS.body, family: 2 })}${font({ b: true, color: t.accent, name: SHEET_FONTS.body, family: 2 })}${font({ color: t.warn, name: SHEET_FONTS.body, family: 2 })}</fonts>` +
    `<fills count="10"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill>${solid(t.accent)}${solid(t.bg)}${solid(t['an-soft'])}` +
    `${solid(t['rg-1'])}${solid(t['rg-2'])}${solid(t['rg-3'])}${solid(t['rg-4'])}${solid(t['rg-5'])}</fills>` +
    `<borders count="2"><border><left/><right/><top/><bottom/><diagonal/></border><border>${side('left')}${side('right')}${side('top')}${side('bottom')}<diagonal/></border></borders>` +
    `<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>` +
    `<cellXfs count="16"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/>${xf(1, 2)}${xf(0, 0)}${xf(0, 3)}${xf(2, 0)}${xf(2, 3)}${xf(3, 0)}${xf(3, 3)}` +
    `${xf(5, 3)}${[5, 6, 7, 8, 9].map((fill) => xfBand(fill)).join('')}${xfPlain(6, 4)}${xfPlain(3, 0)}</cellXfs>` +
    `<cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles>` +
    `<dxfs count="4"><dxf>${dxfBorder}</dxf><dxf><font><b/><color rgb="${argb(t['on-accent'])}"/></font>${dxfFill(t.accent)}</dxf><dxf>${dxfFill(t.bg)}</dxf>` +
    `<dxf><font><color rgb="${argb(t.warn)}"/></font>${dxfFill(t['an-soft'])}</dxf></dxfs>` +
    `<tableStyles count="1" defaultTableStyle="TableStyleMedium2" defaultPivotStyle="PivotStyleLight16"><tableStyle name="${TABLE_STYLE}" pivot="0" count="3">` +
    `<tableStyleElement type="wholeTable" dxfId="${DXF.table}"/><tableStyleElement type="headerRow" dxfId="${DXF.tableHeader}"/><tableStyleElement type="firstRowStripe" dxfId="${DXF.stripe}"/></tableStyle></tableStyles>` +
    `</styleSheet>`
  );
}

interface Built {
  xml: string;
  comments: string | null;
  vml: string | null;
  table: string | null;
  /** the sheet's _FilterDatabase range (a sheet filter; a Table has its own) */
  filter: string | null;
  /** the status cell's defined name and reference */
  status: { name: string; ref: string } | null;
}

/** One worksheet's XML (and its notes and table), or why it can't be written. */
function sheetXml(spec: SheetSpec, index: number, tableId: number): Built | { error: string } {
  const cols = spec.columns;
  const last = colName(cols.length - 1);
  // a Table bands its rows itself (and keeps the bands when sorted): its cells take no fill of their own
  const zebraOn = !spec.table;
  const isId = (c: number): boolean => !!spec.idColumn && c === cols.length - 1;
  const bodyStyle = (c: number, zebra: boolean): number => {
    const z = zebra && zebraOn;
    return isId(c) ? (z ? S.idZebra : S.id) : cols[c].mono ? (z ? S.monoZebra : S.mono) : z ? S.textZebra : S.text;
  };
  // the band (row 1) pushes the header to row 2 (H) and the data to row 3
  const band = spec.band && spec.band.length ? spec.band : null;
  const H = band ? 2 : 1;
  if (spec.status && !band) return { error: 'A status cell needs the band row.' };
  if (band) {
    let next = 0;
    for (const b of band) {
      if (b.from !== next || b.to < b.from || b.to >= cols.length || !b.text || [1, 2, 3, 4, 5].indexOf(b.tone) < 0) return { error: `The ${spec.name} sheet's band does not cover its columns in order.` };
      next = b.to + 1;
    }
    if (next !== cols.length) return { error: `The ${spec.name} sheet's band does not cover its columns in order.` };
  }
  // the status cell: one empty column after the table, then the text (row 1)
  const statusCol = cols.length + 1;
  if (spec.status && !NAME_RE.test(spec.status.name)) return { error: 'The status cell names no valid defined name.' };
  // a Table needs a data row: an empty one when there are none
  const dataRows = spec.table && !spec.rows.length ? 1 : spec.rows.length;
  const lastRow = dataRows + H;
  const fmtLast = Math.max(spec.formatRows || XLSX_LIST_ROWS, dataRows) + H;
  const lastCol = spec.status ? colName(statusCol) : last;
  const parts: string[] = [];
  parts.push(HEAD + `<worksheet xmlns="${NS_MAIN}" xmlns:r="${NS_R}">`);
  if (spec.codeName) parts.push(`<sheetPr codeName="${spec.codeName}"/>`);
  parts.push(`<dimension ref="A1:${lastCol}${lastRow}"/>`);
  parts.push(`<sheetViews><sheetView workbookViewId="0"${index === 0 ? ' tabSelected="1"' : ''}><pane ySplit="${H}" topLeftCell="A${H + 1}" activePane="bottomLeft" state="frozen"/><selection pane="bottomLeft" activeCell="A${H + 1}" sqref="A${H + 1}"/></sheetView></sheetViews>`);
  parts.push('<sheetFormatPr defaultRowHeight="15"/>');
  parts.push(
    '<cols>' +
      cols.map((c, i) => `<col min="${i + 1}" max="${i + 1}" width="${c.width || 16}" style="${bodyStyle(i, false)}" customWidth="1"/>`).join('') +
      (spec.status ? `<col min="${statusCol + 1}" max="${statusCol + 1}" width="${STATUS_WIDTH}" customWidth="1"/>` : '') +
      '</cols>',
  );
  parts.push('<sheetData>');
  const cell = (r: number, c: number, v: string, s: number): string | { error: string } => {
    if (v.length > XLSX_MAX_CELL) return { error: `The ${spec.name} sheet's row ${r - 1}, column ${cols[c].header}, has more than ${XLSX_MAX_CELL} characters, the most a spreadsheet cell holds.` };
    const ref = colName(c) + r;
    return v === '' ? `<c r="${ref}" s="${s}"/>` : `<c r="${ref}" s="${s}" t="inlineStr"><is><t xml:space="preserve">${ooxmlText(v)}</t></is></c>`;
  };
  let row: string;
  if (band) {
    row = `<row r="1" ht="18" customHeight="1">`;
    for (const b of band)
      for (let c = b.from; c <= b.to; c++) {
        const x = cell(1, c, c === b.from ? b.text : '', S.band + b.tone - 1);
        if (typeof x !== 'string') return x;
        row += x;
      }
    if (spec.status) {
      const x = cell(1, statusCol, spec.status.text, spec.status.look === 'warn' ? S.statusWarn : S.statusNote);
      if (typeof x !== 'string') return x;
      row += x;
    }
    parts.push(row + '</row>');
  }
  row = `<row r="${H}">`;
  for (let c = 0; c < cols.length; c++) {
    const x = cell(H, c, cols[c].header, cols[c].optional && !isId(c) ? S.headerOptional : S.header);
    if (typeof x !== 'string') return x;
    row += x;
  }
  parts.push(row + '</row>');
  for (let k = 0; k < dataRows; k++) {
    const r = k + H + 1;
    row = `<row r="${r}">`;
    for (let c = 0; c < cols.length; c++) {
      const v = spec.rows[k] && spec.rows[k][c] !== undefined ? String(spec.rows[k][c]) : '';
      const x = cell(r, c, v, bodyStyle(c, k % 2 === 1));
      if (typeof x !== 'string') return x;
      row += x;
    }
    parts.push(row + '</row>');
  }
  parts.push('</sheetData>');
  if (spec.protect) parts.push('<sheetProtection sheet="1" objects="1" scenarios="1" autoFilter="0" sort="0"/>');
  if (!spec.table && !spec.protect) parts.push(`<autoFilter ref="A${H}:${last}${lastRow}"/>`);
  if (band) {
    const merged = band.filter((b) => b.to > b.from);
    if (merged.length) parts.push(`<mergeCells count="${merged.length}">${merged.map((b) => `<mergeCell ref="${colName(b.from)}1:${colName(b.to)}1"/>`).join('')}</mergeCells>`);
  }
  if (spec.warnings && spec.warnings.length)
    spec.warnings.forEach((w, k) => {
      if (!/^[A-Z]{1,3}[0-9]+(:[A-Z]{1,3}[0-9]+)?$/.test(w.sqref)) throw new Error('a warning range is no cell range');
      parts.push(`<conditionalFormatting sqref="${w.sqref}"><cfRule type="expression" dxfId="${DXF.warning}" priority="${k + 1}"><formula>${xmlCode(w.formula)}</formula></cfRule></conditionalFormatting>`);
    });
  const lists: string[] = [];
  // Excel caps a validation's title at 32 characters and its messages at 255
  const attr = (v: string, max: number): string => ooxmlText(v.slice(0, max), true);
  for (let c = 0; c < cols.length; c++) {
    const col = colName(c);
    const sq = `${col}${H + 1}:${col}${fmtLast}`;
    const prompt = cols[c].prompt ? ` showInputMessage="1" promptTitle="${attr(cols[c].header, 32)}" prompt="${attr(cols[c].prompt as string, 255)}"` : '';
    const open = `<dataValidation type="list" errorStyle="warning" allowBlank="1" showErrorMessage="1"${prompt} errorTitle="${attr(cols[c].header, 32)}"`;
    if (cols[c].listName) {
      if (!NAME_RE.test(cols[c].listName as string)) return { error: 'A dropdown names no valid defined name.' };
      lists.push(`${open} error="Use one of the values of the list." sqref="${sq}"><formula1>${cols[c].listName}</formula1></dataValidation>`);
      continue;
    }
    const l = cols[c].list;
    if (!l || !l.length) continue;
    const joined = l.join(',');
    if (joined.length > MAX_LIST || l.some((v) => !v || /[,"]/.test(v))) return { error: `The list of the ${spec.name} sheet's column ${cols[c].header} is too long for a dropdown or holds a comma or a quote.` };
    lists.push(`${open} error="${attr(`Use one of: ${l.join(', ')}.`, 255)}" sqref="${sq}"><formula1>"${ooxmlText(joined)}"</formula1></dataValidation>`);
  }
  for (const k of spec.checks || []) {
    if (!/^[A-Z]{1,3}[0-9]+:[A-Z]{1,3}[0-9]+$/.test(k.sqref)) throw new Error('a check range is no cell range');
    lists.push(`<dataValidation type="custom" errorStyle="warning" allowBlank="1" showErrorMessage="1" errorTitle="${ooxmlText(k.title.slice(0, 32), true)}" error="${ooxmlText(k.message.slice(0, 255), true)}" sqref="${k.sqref}"><formula1>${xmlCode(k.formula)}</formula1></dataValidation>`);
  }
  if (lists.length) parts.push(`<dataValidations count="${lists.length}">${lists.join('')}</dataValidations>`);
  parts.push('<pageMargins left="0.7" right="0.7" top="0.75" bottom="0.75" header="0.3" footer="0.3"/>');
  const noted = cols.map((c, i) => ({ i, note: c.note })).filter((x) => !!x.note);
  let comments: string | null = null;
  let vml: string | null = null;
  if (noted.length) {
    parts.push('<legacyDrawing r:id="rId2"/>');
    comments =
      HEAD +
      `<comments xmlns="${NS_MAIN}"><authors><author>NetAtlas</author></authors><commentList>` +
      noted.map((x) => `<comment ref="${colName(x.i)}${H}" authorId="0"><text><t xml:space="preserve">${ooxmlText(x.note as string)}</t></text></comment>`).join('') +
      '</commentList></comments>';
    const sid = index + 1;
    vml =
      '<xml xmlns:v="urn:schemas-microsoft-com:vml" xmlns:o="urn:schemas-microsoft-com:office:office" xmlns:x="urn:schemas-microsoft-com:office:excel">' +
      `<o:shapelayout v:ext="edit"><o:idmap v:ext="edit" data="${sid}"/></o:shapelayout>` +
      '<v:shapetype id="_x0000_t202" coordsize="21600,21600" o:spt="202" path="m,l,21600r21600,l21600,xe"><v:stroke joinstyle="miter"/><v:path gradientshapeok="t" o:connecttype="rect"/></v:shapetype>' +
      noted
        .map(
          (x, k) =>
            `<v:shape id="_x0000_s${sid * 1024 + k + 1}" type="#_x0000_t202" style="position:absolute;margin-left:80pt;margin-top:2pt;width:240pt;height:110pt;z-index:${k + 1};visibility:hidden" fillcolor="#ffffe1" o:insetmode="auto">` +
            '<v:fill color2="#ffffe1"/><v:shadow on="t" color="black" obscured="t"/><v:path o:connecttype="none"/><v:textbox style="mso-direction-alt:auto"><div style="text-align:left"></div></v:textbox>' +
            `<x:ClientData ObjectType="Note"><x:MoveWithCells/><x:SizeWithCells/><x:Anchor>${x.i + 1}, 15, ${H - 1}, 2, ${x.i + 5}, 15, ${H + 7}, 2</x:Anchor><x:AutoFill>False</x:AutoFill><x:Row>${H - 1}</x:Row><x:Column>${x.i}</x:Column></x:ClientData></v:shape>`,
        )
        .join('') +
      '</xml>';
  }
  let table: string | null = null;
  if (spec.table) {
    parts.push(`<tableParts count="1"><tablePart r:id="rId3"/></tableParts>`);
    const ref = `A${H}:${last}${lastRow}`;
    table =
      HEAD +
      `<table xmlns="${NS_MAIN}" id="${tableId}" name="${spec.table}" displayName="${spec.table}" ref="${ref}" totalsRowShown="0"><autoFilter ref="${ref}"/>` +
      `<tableColumns count="${cols.length}">${cols.map((c, i) => `<tableColumn id="${i + 1}" name="${ooxmlText(c.header, true)}"/>`).join('')}</tableColumns>` +
      `<tableStyleInfo name="${TABLE_STYLE}" showFirstColumn="0" showLastColumn="0" showRowStripes="1" showColumnStripes="0"/></table>`;
  }
  parts.push('</worksheet>');
  const quoted = "'" + spec.name.replace(/'/g, "''") + "'";
  return {
    xml: parts.join(''),
    comments,
    vml,
    table,
    filter: !spec.table && !spec.protect ? `${quoted}!$A$${H}:$${last}$${lastRow}` : null,
    status: spec.status ? { name: spec.status.name, ref: `${quoted}!$${colName(statusCol)}$1` } : null,
  };
}

/** The workbook's bytes, or why it can't be written (a sheet or table name, a header, a cell too long, a list too long). */
export function workbookBytes(spec: WorkbookSpec): { bytes: Uint8Array } | { error: string } {
  const all = spec.sheets;
  if (!all.length) return { error: 'A workbook needs a sheet.' };
  const names = new Set<string>();
  const globalNames = new Set<string>();
  for (const s of all) {
    if (!s.name || s.name.length > 31 || /[[\]:*?/\\]/.test(s.name) || names.has(s.name.toLowerCase())) return { error: `"${s.name.slice(0, 40)}" cannot be a sheet name.` };
    names.add(s.name.toLowerCase());
    if (!s.columns.length || s.columns.length > 16384) return { error: `The ${s.name} sheet has no columns, or too many.` };
    if (s.codeName && (!/^[A-Za-z][A-Za-z0-9_]{0,30}$/.test(s.codeName) || !spec.vba)) return { error: `The ${s.name} sheet's code name is not one, or the workbook has no VBA project.` };
    if (s.table) {
      if (!NAME_RE.test(s.table) || CELLISH.test(s.table) || globalNames.has(s.table.toLowerCase())) return { error: `"${s.table.slice(0, 40)}" cannot be a table name.` };
      globalNames.add(s.table.toLowerCase());
      const heads = new Set<string>();
      for (const c of s.columns) {
        if (!c.header || heads.has(c.header.toLowerCase())) return { error: `The ${s.name} table needs distinct, non-empty column headers.` };
        heads.add(c.header.toLowerCase());
      }
    }
  }
  for (const n of (spec.names || []).map((x) => x.name).concat(all.filter((s) => s.status).map((s) => (s.status as StatusCell).name))) {
    if (!NAME_RE.test(n) || CELLISH.test(n) || globalNames.has(n.toLowerCase())) return { error: `"${n.slice(0, 40)}" cannot be a defined name.` };
    globalNames.add(n.toLowerCase());
  }
  const built: Built[] = [];
  let tables = 0;
  for (let i = 0; i < all.length; i++) {
    let b: Built | { error: string };
    try {
      b = sheetXml(all[i], i, all[i].table ? ++tables : 0);
    } catch (e) {
      return { error: e instanceof Error ? e.message : String(e) };
    }
    if ('error' in b) return b;
    built.push(b);
  }
  const enc = new TextEncoder();
  const files: ZipFile[] = [];
  const add = (name: string, text: string): void => {
    files.push({ name, data: enc.encode(text) });
  };
  const macro = !!spec.vba;
  const anyNotes = built.some((b) => b.comments);
  let t = 0;
  add(
    '[Content_Types].xml',
    HEAD +
      '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">' +
      '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/>' +
      (macro ? '<Default Extension="bin" ContentType="application/vnd.ms-office.vbaProject"/>' : '') +
      (anyNotes ? '<Default Extension="vml" ContentType="application/vnd.openxmlformats-officedocument.vmlDrawing"/>' : '') +
      `<Override PartName="/xl/workbook.xml" ContentType="${macro ? 'application/vnd.ms-excel.sheet.macroEnabled.main+xml' : 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml'}"/>` +
      built
        .map(
          (b, i) =>
            `<Override PartName="/xl/worksheets/sheet${i + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>` +
            (b.comments ? `<Override PartName="/xl/comments${i + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.comments+xml"/>` : '') +
            (b.table ? `<Override PartName="/xl/tables/table${++t}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.table+xml"/>` : ''),
        )
        .join('') +
      '<Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>' +
      '</Types>',
  );
  add('_rels/.rels', HEAD + `<Relationships xmlns="${NS_PKG_REL}"><Relationship Id="rId1" Type="${REL}officeDocument" Target="xl/workbook.xml"/></Relationships>`);
  const defined =
    built.map((b, i) => (b.filter ? `<definedName name="_xlnm._FilterDatabase" localSheetId="${i}" hidden="1">${ooxmlText(b.filter)}</definedName>` : '')).join('') +
    (spec.names || []).map((n) => `<definedName name="${n.name}">${xmlCode(n.ref)}</definedName>`).join('') +
    built.map((b) => (b.status ? `<definedName name="${b.status.name}">${ooxmlText(b.status.ref)}</definedName>` : '')).join('');
  add(
    'xl/workbook.xml',
    HEAD +
      `<workbook xmlns="${NS_MAIN}" xmlns:r="${NS_R}">` +
      (macro ? `<workbookPr codeName="${spec.codeName || 'ThisWorkbook'}"/>` : '') +
      '<bookViews><workbookView activeTab="0"/></bookViews><sheets>' +
      all.map((s, i) => `<sheet name="${ooxmlText(s.name, true)}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`).join('') +
      '</sheets>' +
      (defined ? `<definedNames>${defined}</definedNames>` : '') +
      '</workbook>',
  );
  add(
    'xl/_rels/workbook.xml.rels',
    HEAD +
      `<Relationships xmlns="${NS_PKG_REL}">` +
      built.map((_, i) => `<Relationship Id="rId${i + 1}" Type="${REL}worksheet" Target="worksheets/sheet${i + 1}.xml"/>`).join('') +
      `<Relationship Id="rId${built.length + 1}" Type="${REL}styles" Target="styles.xml"/>` +
      (macro ? `<Relationship Id="rId${built.length + 2}" Type="http://schemas.microsoft.com/office/2006/relationships/vbaProject" Target="vbaProject.bin"/>` : '') +
      '</Relationships>',
  );
  add('xl/styles.xml', stylesXml());
  t = 0;
  built.forEach((b, i) => {
    add(`xl/worksheets/sheet${i + 1}.xml`, b.xml);
    const rels: string[] = [];
    if (b.comments && b.vml) rels.push(`<Relationship Id="rId1" Type="${REL}comments" Target="../comments${i + 1}.xml"/><Relationship Id="rId2" Type="${REL}vmlDrawing" Target="../drawings/vmlDrawing${i + 1}.vml"/>`);
    if (b.table) rels.push(`<Relationship Id="rId3" Type="${REL}table" Target="../tables/table${++t}.xml"/>`);
    if (rels.length) add(`xl/worksheets/_rels/sheet${i + 1}.xml.rels`, HEAD + `<Relationships xmlns="${NS_PKG_REL}">${rels.join('')}</Relationships>`);
    if (b.comments && b.vml) {
      add(`xl/comments${i + 1}.xml`, b.comments);
      add(`xl/drawings/vmlDrawing${i + 1}.vml`, b.vml);
    }
    if (b.table) add(`xl/tables/table${t}.xml`, b.table);
  });
  if (spec.vba) files.push({ name: 'xl/vbaProject.bin', data: spec.vba });
  return { bytes: zipFiles(files) };
}

/** The sheets in order (and a protected legend sheet at the end): the plain form of workbookBytes. */
export function xlsxBytes(sheets: SheetSpec[], legend?: SheetSpec): { bytes: Uint8Array } | { error: string } {
  return workbookBytes({ sheets: legend ? sheets.concat([{ ...legend, protect: true }]) : sheets });
}
