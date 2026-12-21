/**
 * The ruleset workbook (.xlsx), written without a dependency: OOXML parts
 * in a deflated zip (model/zip.ts), the same input always giving the same
 * bytes (no document properties, no time stamps).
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
 *  - A frozen header row with an AutoFilter, list validations for the
 *    enumerated columns (a warning, not a refusal: import checks every value
 *    again), the legend text of each column as a note on its header cell,
 *    and a read-only `legend` sheet (protected without a password: a
 *    convenience, not protection; import ignores both).
 *  - The NetAtlas Light theme's colours (model/sheet-look.ts).
 *
 * The columns, their notes and their lists are parameters: the field
 * contract lives in its own module. DOM-free.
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
  /** the closed list of values a cell takes (a dropdown) */
  list?: readonly string[];
}

export interface SheetSpec {
  /** at most 31 characters, none of []:*?/\ */
  name: string;
  columns: SheetColumn[];
  rows: string[][];
  /** the last column is the reserved netatlas-id column (its own muted style) */
  idColumn?: boolean;
}

export interface LegendSpec {
  name: string;
  columns: SheetColumn[];
  rows: string[][];
}

/** Excel's most characters in a cell. */
export const XLSX_MAX_CELL = 32767;
/** The rows below the header that keep the dropdowns: the most rules of a ruleset (DECISIONS-RULESETS 18). */
export const XLSX_LIST_ROWS = 5000;
/** The longest list a validation can hold inline: 255 characters with its commas. */
const MAX_LIST = 255;

const NS_MAIN = 'http://schemas.openxmlformats.org/spreadsheetml/2006/main';
const NS_R = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
const NS_PKG_REL = 'http://schemas.openxmlformats.org/package/2006/relationships';
const REL = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships/';
const HEAD = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\r\n';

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

/** The style indexes of styles.xml (cellXfs). */
const S = { header: 1, text: 2, textZebra: 3, mono: 4, monoZebra: 5, id: 6, idZebra: 7 };

function stylesXml(): string {
  const t = SHEET_TOKENS;
  const font = (opts: { b?: boolean; color: string; name: string; family: number }): string =>
    `<font>${opts.b ? '<b/>' : ''}<sz val="${SHEET_FONTS.size}"/><color rgb="${argb(opts.color)}"/><name val="${opts.name}"/><family val="${opts.family}"/></font>`;
  const solid = (hex: string): string => `<fill><patternFill patternType="solid"><fgColor rgb="${argb(hex)}"/><bgColor indexed="64"/></patternFill></fill>`;
  const side = (n: string): string => `<${n} style="thin"><color rgb="${argb(t.border)}"/></${n}>`;
  const xf = (font: number, fill: number): string =>
    `<xf numFmtId="49" fontId="${font}" fillId="${fill}" borderId="1" xfId="0" applyNumberFormat="1" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment vertical="top" wrapText="1"/></xf>`;
  return (
    HEAD +
    `<styleSheet xmlns="${NS_MAIN}">` +
    `<fonts count="4">${font({ color: t.text, name: SHEET_FONTS.body, family: 2 })}${font({ b: true, color: t['on-accent'], name: SHEET_FONTS.body, family: 2 })}${font({ color: t.text, name: SHEET_FONTS.mono, family: 3 })}${font({ color: t.muted, name: SHEET_FONTS.mono, family: 3 })}</fonts>` +
    `<fills count="4"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill>${solid(t.accent)}${solid(t.bg)}</fills>` +
    `<borders count="2"><border><left/><right/><top/><bottom/><diagonal/></border><border>${side('left')}${side('right')}${side('top')}${side('bottom')}<diagonal/></border></borders>` +
    `<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>` +
    `<cellXfs count="8"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/>${xf(1, 2)}${xf(0, 0)}${xf(0, 3)}${xf(2, 0)}${xf(2, 3)}${xf(3, 0)}${xf(3, 3)}</cellXfs>` +
    `<cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles>` +
    `</styleSheet>`
  );
}

interface Built {
  xml: string;
  comments: string | null;
  vml: string | null;
  filter: string | null;
}

/** One worksheet's XML (and its notes), or why it can't be written. */
function sheetXml(spec: SheetSpec | LegendSpec, index: number, legend: boolean): Built | { error: string } {
  const cols = spec.columns;
  const last = colName(cols.length - 1);
  const isId = (c: number): boolean => !legend && !!(spec as SheetSpec).idColumn && c === cols.length - 1;
  const bodyStyle = (c: number, zebra: boolean): number => (isId(c) ? (zebra ? S.idZebra : S.id) : cols[c].mono ? (zebra ? S.monoZebra : S.mono) : zebra ? S.textZebra : S.text);
  const lastRow = spec.rows.length + 1;
  const parts: string[] = [];
  parts.push(HEAD + `<worksheet xmlns="${NS_MAIN}" xmlns:r="${NS_R}">`);
  parts.push(`<dimension ref="A1:${last}${lastRow}"/>`);
  parts.push(`<sheetViews><sheetView workbookViewId="0"${index === 0 ? ' tabSelected="1"' : ''}><pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/><selection pane="bottomLeft" activeCell="A2" sqref="A2"/></sheetView></sheetViews>`);
  parts.push('<sheetFormatPr defaultRowHeight="15"/>');
  parts.push('<cols>' + cols.map((c, i) => `<col min="${i + 1}" max="${i + 1}" width="${c.width || 16}" style="${bodyStyle(i, false)}" customWidth="1"/>`).join('') + '</cols>');
  parts.push('<sheetData>');
  const cell = (r: number, c: number, v: string, s: number): string | { error: string } => {
    if (v.length > XLSX_MAX_CELL) return { error: `The ${spec.name} sheet's row ${r - 1}, column ${cols[c].header}, has more than ${XLSX_MAX_CELL} characters, the most a spreadsheet cell holds.` };
    const ref = colName(c) + r;
    return v === '' ? `<c r="${ref}" s="${s}"/>` : `<c r="${ref}" s="${s}" t="inlineStr"><is><t xml:space="preserve">${ooxmlText(v)}</t></is></c>`;
  };
  let row = `<row r="1">`;
  for (let c = 0; c < cols.length; c++) {
    const x = cell(1, c, cols[c].header, S.header);
    if (typeof x !== 'string') return x;
    row += x;
  }
  parts.push(row + '</row>');
  for (let k = 0; k < spec.rows.length; k++) {
    const r = k + 2;
    const zebra = k % 2 === 1;
    row = `<row r="${r}">`;
    for (let c = 0; c < cols.length; c++) {
      const x = cell(r, c, spec.rows[k][c] === undefined ? '' : String(spec.rows[k][c]), bodyStyle(c, zebra));
      if (typeof x !== 'string') return x;
      row += x;
    }
    parts.push(row + '</row>');
  }
  parts.push('</sheetData>');
  if (legend) parts.push('<sheetProtection sheet="1" objects="1" scenarios="1"/>');
  else parts.push(`<autoFilter ref="A1:${last}${lastRow}"/>`);
  const lists: string[] = [];
  if (!legend)
    for (let c = 0; c < cols.length; c++) {
      const l = cols[c].list;
      if (!l || !l.length) continue;
      const joined = l.join(',');
      if (joined.length > MAX_LIST || l.some((v) => !v || /[,"]/.test(v))) return { error: `The list of the ${spec.name} sheet's column ${cols[c].header} is too long for a dropdown or holds a comma or a quote.` };
      const col = colName(c);
      lists.push(
        `<dataValidation type="list" errorStyle="warning" allowBlank="1" showErrorMessage="1" errorTitle="${ooxmlText(cols[c].header, true)}" error="${ooxmlText(`Use one of: ${l.join(', ')}.`.slice(0, 255), true)}" sqref="${col}2:${col}${XLSX_LIST_ROWS + 1}"><formula1>"${ooxmlText(joined)}"</formula1></dataValidation>`,
      );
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
      noted.map((x) => `<comment ref="${colName(x.i)}1" authorId="0"><text><t xml:space="preserve">${ooxmlText(x.note as string)}</t></text></comment>`).join('') +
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
            `<x:ClientData ObjectType="Note"><x:MoveWithCells/><x:SizeWithCells/><x:Anchor>${x.i + 1}, 15, 0, 2, ${x.i + 5}, 15, 8, 2</x:Anchor><x:AutoFill>False</x:AutoFill><x:Row>0</x:Row><x:Column>${x.i}</x:Column></x:ClientData></v:shape>`,
        )
        .join('') +
      '</xml>';
  }
  parts.push('</worksheet>');
  const quoted = "'" + spec.name.replace(/'/g, "''") + "'";
  return { xml: parts.join(''), comments, vml, filter: legend ? null : `${quoted}!$A$1:$${last}$${lastRow}` };
}

/** The workbook's bytes: the sheets in order, then the legend sheet; or why it can't be written (a sheet name, a cell too long, a list too long). */
export function xlsxBytes(sheets: SheetSpec[], legend?: LegendSpec): { bytes: Uint8Array } | { error: string } {
  const all: Array<{ spec: SheetSpec | LegendSpec; legend: boolean }> = sheets.map((s) => ({ spec: s, legend: false }));
  if (legend) all.push({ spec: legend, legend: true });
  if (!all.length) return { error: 'A workbook needs a sheet.' };
  const names = new Set<string>();
  for (const { spec } of all) {
    if (!spec.name || spec.name.length > 31 || /[[\]:*?/\\]/.test(spec.name) || names.has(spec.name.toLowerCase())) return { error: `"${spec.name.slice(0, 40)}" cannot be a sheet name.` };
    names.add(spec.name.toLowerCase());
    if (!spec.columns.length || spec.columns.length > 16384) return { error: `The ${spec.name} sheet has no columns, or too many.` };
  }
  const built: Built[] = [];
  for (let i = 0; i < all.length; i++) {
    const b = sheetXml(all[i].spec, i, all[i].legend);
    if ('error' in b) return b;
    built.push(b);
  }
  const enc = new TextEncoder();
  const files: ZipFile[] = [];
  const add = (name: string, text: string): void => {
    files.push({ name, data: enc.encode(text) });
  };
  const anyNotes = built.some((b) => b.comments);
  add(
    '[Content_Types].xml',
    HEAD +
      '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">' +
      '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/>' +
      (anyNotes ? '<Default Extension="vml" ContentType="application/vnd.openxmlformats-officedocument.vmlDrawing"/>' : '') +
      '<Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>' +
      built.map((b, i) => `<Override PartName="/xl/worksheets/sheet${i + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>` + (b.comments ? `<Override PartName="/xl/comments${i + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.comments+xml"/>` : '')).join('') +
      '<Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>' +
      '</Types>',
  );
  add('_rels/.rels', HEAD + `<Relationships xmlns="${NS_PKG_REL}"><Relationship Id="rId1" Type="${REL}officeDocument" Target="xl/workbook.xml"/></Relationships>`);
  const defined = built.map((b, i) => (b.filter ? `<definedName name="_xlnm._FilterDatabase" localSheetId="${i}" hidden="1">${ooxmlText(b.filter)}</definedName>` : '')).join('');
  add(
    'xl/workbook.xml',
    HEAD +
      `<workbook xmlns="${NS_MAIN}" xmlns:r="${NS_R}"><bookViews><workbookView activeTab="0"/></bookViews><sheets>` +
      all.map((a, i) => `<sheet name="${ooxmlText(a.spec.name, true)}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`).join('') +
      '</sheets>' +
      (defined ? `<definedNames>${defined}</definedNames>` : '') +
      '</workbook>',
  );
  add(
    'xl/_rels/workbook.xml.rels',
    HEAD +
      `<Relationships xmlns="${NS_PKG_REL}">` +
      built.map((_, i) => `<Relationship Id="rId${i + 1}" Type="${REL}worksheet" Target="worksheets/sheet${i + 1}.xml"/>`).join('') +
      `<Relationship Id="rId${built.length + 1}" Type="${REL}styles" Target="styles.xml"/></Relationships>`,
  );
  add('xl/styles.xml', stylesXml());
  built.forEach((b, i) => {
    add(`xl/worksheets/sheet${i + 1}.xml`, b.xml);
    if (b.comments && b.vml) {
      add(
        `xl/worksheets/_rels/sheet${i + 1}.xml.rels`,
        HEAD +
          `<Relationships xmlns="${NS_PKG_REL}"><Relationship Id="rId1" Type="${REL}comments" Target="../comments${i + 1}.xml"/><Relationship Id="rId2" Type="${REL}vmlDrawing" Target="../drawings/vmlDrawing${i + 1}.vml"/></Relationships>`,
      );
      add(`xl/comments${i + 1}.xml`, b.comments);
      add(`xl/drawings/vmlDrawing${i + 1}.vml`, b.vml);
    }
  });
  return { bytes: zipFiles(files) };
}
