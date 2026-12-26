/**
 * Reading a ruleset workbook (.xlsx, or .xlsm: a macro-enabled one), an
 * untrusted file, into grids of cells. What a cell means (a header, a
 * rule's field) is decided by the caller; this module only says what each
 * cell holds, and refuses what it must not read.
 *
 *  - The zip is read through its directory with caps (model/zip.ts); only
 *    the parts needed are unpacked: the content types, the relationships,
 *    the workbook, the styles, the shared strings and the wanted sheets.
 *    Code and binary parts (a VBA project, macro and dialog sheets,
 *    ActiveX, embedded files; see codePart) are taken out of the directory
 *    before a sheet is looked up, so no relationship can lead to one: they
 *    are never unpacked, and a damaged one doesn't matter. `macros` says
 *    that there were macros. A binary workbook (.xlsb) is refused.
 *  - XML is read by model/xml-tokens.ts: no document type, no entities.
 *  - A cell is text: a shared or inline string (rich text runs joined, the
 *    phonetic runs left out, _xHHHH_ escapes decoded), or a number a
 *    spreadsheet typed (`number`: written as its shortest decimal, never
 *    rounded). A formula, a date, a boolean or an error is a `problem`
 *    with its place: the caller refuses it (DECISIONS-RULESETS 18: formula
 *    cells refused; a date is a value the spreadsheet changed).
 *  - Sheets are found by their exact name through the workbook's
 *    relationships; a name that differs only in case is reported apart
 *    (never taken as the sheet).
 *  - Rows and columns are capped; cells are kept sparse until the end, so a
 *    lone cell at XFD1048576 allocates nothing.
 *
 * DOM-free; async only for the inflate.
 */
import { readXml, XmlError, XmlHandler } from './xml-tokens';
import { readZipDirectory, readZipPart, ZIP_CAPS, ZipCaps, ZipDirectory } from './zip';

export type CellProblem = 'formula' | 'date' | 'boolean' | 'error';
export type Cell = { text: string; number?: boolean } | { problem: CellProblem };

export interface Grid {
  /** the sheet's name as written in the workbook */
  name: string;
  /** rows[0] is row 1; each row as long as the widest used row; null: an empty cell. Trailing empty rows are left out. */
  rows: Array<Array<Cell | null>>;
  /** merged ranges as [first row, first column, last row, last column] (0-based): only the first cell holds a value */
  merges: Array<[number, number, number, number]>;
}

export interface XlsxRead {
  sheets: Map<string, Grid>;
  /** wanted sheets the workbook does not have */
  missing: string[];
  /** wanted name → a sheet whose name differs only in case (not read) */
  caseVariants: Map<string, string>;
  /** the workbook holds macros: never unpacked, ignored */
  macros: boolean;
}

export interface XlsxLimits {
  /** rows of a sheet, the header included */
  maxRows: number;
  maxCols: number;
}

/** 5,000 rules, the header and the group band above it (DECISIONS-RULESETS 18, DECISIONS-RS-UX D6); more columns than any ruleset has. */
export const XLSX_LIMITS: XlsxLimits = { maxRows: 5002, maxCols: 64 };
/** The most merged ranges a sheet may declare (NetAtlas writes one per column group). */
export const MAX_MERGES = 256;

/** The main part's content type: of an .xlsx, and of an .xlsm. The file's name decides nothing. */
const MAIN_TYPES = new Set(['application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml', 'application/vnd.ms-excel.sheet.macroEnabled.main+xml']);

/** Is this part code or binary data, which no cell needs? By its name, or by the content type the workbook gives it. */
function codePart(name: string, type: string): 'macros' | 'other' | null {
  if (/(^|\/)(vba[^/]*|(intl)?macrosheets\/.*|dialogsheets\/.*)$/i.test(name) || /vba|macrosheet|dialogsheet/i.test(type)) return 'macros';
  if (/\.bin$/i.test(name) || /(^|\/)(activeX|embeddings|customUI)\//i.test(name) || /activeX|oleObject/i.test(type)) return 'other';
  return null;
}

type Fail = { error: string };

/** A cell's place for a message: "B7". */
export function cellRef(row: number, col: number): string {
  let s = '';
  for (let n = col + 1; n > 0; n = Math.floor((n - 1) / 26)) s = String.fromCharCode(65 + ((n - 1) % 26)) + s;
  return s + (row + 1);
}

/** OOXML's _xHHHH_ escapes decoded (a "_x005F_" before one keeps it literal). */
export function ooxmlUnescape(s: string): string {
  return s.indexOf('_x') < 0 ? s : s.replace(/_x([0-9A-Fa-f]{4})_/g, (_m, h: string) => String.fromCharCode(parseInt(h, 16)));
}

/** A part name resolved from a relationship's target: absolute ("/xl/…") or relative to `base` ("xl/"); null when it leaves the package or names nothing plain. */
function resolvePart(base: string, target: string): string | null {
  const t = target.charAt(0) === '/' ? target.slice(1) : base + target;
  const out: string[] = [];
  for (const seg of t.split('/')) {
    if (seg === '' || seg === '.') continue;
    if (seg === '..') return null;
    out.push(seg);
  }
  return out.length ? out.join('/') : null;
}

const dirOf = (part: string): string => part.slice(0, part.lastIndexOf('/') + 1);
const relsOf = (part: string): string => dirOf(part) + '_rels/' + part.slice(part.lastIndexOf('/') + 1) + '.rels';

async function partText(dir: ZipDirectory, name: string, what: string): Promise<{ text: string } | Fail> {
  const got = await readZipPart(dir, name);
  if ('error' in got) return got;
  try {
    return { text: new TextDecoder('utf-8', { fatal: true }).decode(got.data) };
  } catch {
    return { error: `The workbook is damaged: its ${what} is not UTF-8 text.` };
  }
}

function parse(text: string, what: string, h: Partial<XmlHandler>): Fail | null {
  try {
    readXml(text, { open: h.open || ((): void => undefined), close: h.close || ((): void => undefined), text: h.text || ((): void => undefined) });
    return null;
  } catch (e) {
    if (e instanceof XmlError) return { error: `The workbook is damaged or not allowed: its ${what} has ${e.message}.` };
    throw e;
  }
}

interface Rel {
  type: string;
  target: string;
  external: boolean;
}

async function readRels(dir: ZipDirectory, name: string): Promise<Map<string, Rel> | Fail> {
  const out = new Map<string, Rel>();
  if (!dir.entries.has(name)) return out;
  const t = await partText(dir, name, 'relationships');
  if ('error' in t) return t;
  const f = parse(t.text, 'relationships', {
    open: (n, a) => {
      if (n === 'Relationship' && a.has('Id') && !out.has(a.get('Id') as string)) out.set(a.get('Id') as string, { type: a.get('Type') || '', target: a.get('Target') || '', external: a.get('TargetMode') === 'External' });
    },
  });
  return f || out;
}

/** Built-in number formats that show a date or a time. */
const DATE_IDS = new Set([14, 15, 16, 17, 18, 19, 20, 21, 22, 27, 28, 29, 30, 31, 32, 33, 34, 35, 36, 45, 46, 47, 50, 51, 52, 53, 54, 55, 56, 57, 58]);

/** Does a custom number format show a date or a time? (Quoted text, escapes and colour or locale brackets don't count; [h] [m] [s] do.) */
export function isDateFormat(code: string): boolean {
  const c = code
    .slice(0, 255)
    .replace(/"[^"]*"/g, '')
    .replace(/\\./g, '')
    .replace(/\[(?![hms]+\])[^\]]*\]/gi, '');
  return /[dmyhs]/i.test(c);
}

/** For each cell style (cellXfs index): does it show its number as a date or a time? */
async function readDateStyles(dir: ZipDirectory, part: string | null): Promise<boolean[] | Fail> {
  if (!part || !dir.entries.has(part)) return [];
  const t = await partText(dir, part, 'styles');
  if ('error' in t) return t;
  const custom = new Map<number, string>();
  const xfs: number[] = [];
  let inXfs = 0;
  const f = parse(t.text, 'styles', {
    open: (n, a) => {
      if (n === 'numFmt') custom.set(Number(a.get('numFmtId')), a.get('formatCode') || '');
      else if (n === 'cellXfs') inXfs++;
      else if (n === 'xf' && inXfs) xfs.push(Number(a.get('numFmtId') || 0));
    },
    close: (n) => {
      if (n === 'cellXfs') inXfs--;
    },
  });
  if (f) return f;
  return xfs.map((id) => (custom.has(id) ? isDateFormat(custom.get(id) as string) : DATE_IDS.has(id)));
}

async function readSharedStrings(dir: ZipDirectory, part: string | null): Promise<string[] | Fail> {
  if (!part || !dir.entries.has(part)) return [];
  const t = await partText(dir, part, 'shared strings');
  if ('error' in t) return t;
  const out: string[] = [];
  let cur: string | null = null;
  let phonetic = 0;
  let inT = 0;
  const f = parse(t.text, 'shared strings', {
    open: (n) => {
      if (n === 'si') cur = '';
      else if (n === 'rPh') phonetic++;
      else if (n === 't') inT++;
    },
    close: (n) => {
      if (n === 'si') {
        out.push(ooxmlUnescape(cur || ''));
        cur = null;
      } else if (n === 'rPh') phonetic--;
      else if (n === 't') inT--;
    },
    text: (s) => {
      if (cur !== null && inT && !phonetic) cur += s;
    },
  });
  return f || out;
}

/** "B7" → [6, 1]; null when it is no cell reference within a sheet's bounds. */
function parseRef(ref: string): [number, number] | null {
  let i = 0;
  let col = 0;
  while (i < ref.length && i < 3) {
    const c = ref.charCodeAt(i) & ~0x20;
    if (c < 65 || c > 90) break;
    col = col * 26 + (c - 64);
    i++;
  }
  if (!i || i === ref.length || !/^[1-9][0-9]{0,6}$/.test(ref.slice(i))) return null;
  const row = Number(ref.slice(i));
  if (col > 16384 || row > 1048576) return null;
  return [row - 1, col - 1];
}

function readSheet(text: string, name: string, sst: string[], dates: boolean[], limits: XlsxLimits): Grid | Fail {
  const cells = new Map<number, Map<number, Cell>>();
  let maxRow = -1;
  let maxCol = -1;
  let row = -1;
  let col = -1;
  let c: { t: string; s: number; formula: boolean; v: string | null; inline: string | null } | null = null;
  let inV = 0;
  let inIs = 0;
  let inT = 0;
  let phonetic = 0;
  let fail: Fail | null = null;
  const merges: Array<[number, number, number, number]> = [];
  const where = (): string => `the ${name} sheet, cell ${cellRef(row, col)}`;
  const done = (): void => {
    if (!c || fail) return;
    let cell: Cell | null = null;
    if (c.formula) cell = { problem: 'formula' };
    else if (c.t === 'inlineStr') cell = c.inline === null ? null : { text: ooxmlUnescape(c.inline) };
    else if (c.v === null) cell = null;
    else if (c.t === 's') {
      const k = Number(c.v.trim());
      if (!Number.isInteger(k) || k < 0 || k >= sst.length) {
        fail = { error: `The workbook is damaged: ${where()} refers to a text it does not have.` };
        return;
      }
      cell = { text: sst[k] };
    } else if (c.t === 'str') cell = { text: ooxmlUnescape(c.v) };
    else if (c.t === 'b') cell = { problem: 'boolean' };
    else if (c.t === 'e') cell = { problem: 'error' };
    else if (c.t === 'd') cell = { problem: 'date' };
    else if (c.t === 'n' || c.t === '') {
      const v = Number(c.v.trim());
      if (!c.v.trim() || !Number.isFinite(v)) {
        fail = { error: `The workbook is damaged: ${where()} holds a number that is not one.` };
        return;
      }
      cell = dates[c.s] ? { problem: 'date' } : { text: String(v), number: true };
    } else {
      fail = { error: `The workbook is damaged: ${where()} has an unknown cell type.` };
      return;
    }
    if (!cell) return;
    if (row >= limits.maxRows) {
      fail = { error: `The ${name} sheet has more than ${limits.maxRows} rows.` };
      return;
    }
    if (col >= limits.maxCols) {
      fail = { error: `The ${name} sheet has more than ${limits.maxCols} columns.` };
      return;
    }
    let r = cells.get(row);
    if (!r) cells.set(row, (r = new Map()));
    r.set(col, cell);
    if (row > maxRow) maxRow = row;
    if (col > maxCol) maxCol = col;
  };
  const f = parse(text, `${name} sheet`, {
    open: (n, a) => {
      if (fail) return;
      if (n === 'row') {
        const r = a.get('r');
        const next = r !== undefined && /^[1-9][0-9]{0,6}$/.test(r) ? Number(r) - 1 : row + 1;
        if (next <= row || next >= 1048576) fail = { error: `The workbook is damaged: the ${name} sheet's rows are out of order.` };
        row = next;
        col = -1;
      } else if (n === 'c') {
        const ref = a.get('r');
        if (ref !== undefined) {
          const p = parseRef(ref);
          if (!p || p[0] !== row || p[1] <= col) {
            fail = { error: `The workbook is damaged: the ${name} sheet has a cell out of place.` };
            return;
          }
          col = p[1];
        } else col++;
        c = { t: a.get('t') || '', s: Number(a.get('s') || 0), formula: false, v: null, inline: null };
      } else if (c && n === 'f') c.formula = true;
      else if (c && n === 'v') {
        inV++;
        c.v = c.v || '';
      } else if (c && n === 'is') {
        inIs++;
        c.inline = c.inline || '';
      } else if (n === 'rPh') phonetic++;
      else if (n === 't') inT++;
      else if (n === 'mergeCell') {
        const ref = (a.get('ref') || '').split(':');
        const p = ref.length === 2 ? [parseRef(ref[0]), parseRef(ref[1])] : [null, null];
        if (!p[0] || !p[1] || p[1][0] < p[0][0] || p[1][1] < p[0][1]) fail = { error: `The workbook is damaged: the ${name} sheet has a merged range that is not one.` };
        else if (merges.length >= MAX_MERGES) fail = { error: `The ${name} sheet has more than ${MAX_MERGES} merged ranges.` };
        else merges.push([p[0][0], p[0][1], p[1][0], p[1][1]]);
      }
    },
    close: (n) => {
      if (n === 'c') {
        done();
        c = null;
      } else if (n === 'v') inV--;
      else if (n === 'is') inIs--;
      else if (n === 'rPh') phonetic--;
      else if (n === 't') inT--;
    },
    text: (s) => {
      if (!c || fail) return;
      if (inV) c.v += s;
      else if (inIs && inT && !phonetic) c.inline += s;
    },
  });
  if (f) return f;
  if (fail) return fail;
  const rows: Array<Array<Cell | null>> = [];
  for (let r = 0; r <= maxRow; r++) {
    const line: Array<Cell | null> = new Array(maxCol + 1).fill(null);
    const m = cells.get(r);
    if (m) m.forEach((v, k) => (line[k] = v));
    rows.push(line);
  }
  return { name, rows, merges };
}

/** The wanted sheets of a workbook's bytes, or why the file is refused. */
export async function readXlsx(bytes: Uint8Array, wanted: string[], limits: XlsxLimits = XLSX_LIMITS, caps: ZipCaps = ZIP_CAPS): Promise<XlsxRead | Fail> {
  const dir = readZipDirectory(bytes, caps);
  if ('error' in dir) return dir;
  if (dir.entries.has('xl/workbook.bin')) return { error: 'The file is a binary workbook (.xlsb), which is not supported. Save it as .xlsx.' };
  if (!dir.entries.has('[Content_Types].xml')) return { error: 'The file is not an .xlsx or .xlsm workbook (it has no content types).' };
  const ct = await partText(dir, '[Content_Types].xml', 'content types');
  if ('error' in ct) return ct;
  const overrides = new Map<string, string>();
  const f0 = parse(ct.text, 'content types', {
    open: (n, a) => {
      if (n === 'Override' && a.has('PartName')) overrides.set((a.get('PartName') as string).replace(/^\//, ''), a.get('ContentType') || '');
    },
  });
  if (f0) return f0;
  const root = await readRels(dir, '_rels/.rels');
  if ('error' in root) return root;
  let wbPart: string | null = null;
  root.forEach((r) => {
    if (!wbPart && !r.external && /\/officeDocument$/.test(r.type)) wbPart = resolvePart('', r.target);
  });
  if (!wbPart || !dir.entries.has(wbPart)) return { error: 'The file is not an .xlsx or .xlsm workbook (it names no workbook part).' };
  const wb: string = wbPart;
  const mainType = overrides.get(wb) || '';
  if (/binary/i.test(mainType)) return { error: 'The file is a binary workbook (.xlsb), which is not supported. Save it as .xlsx.' };
  if (!MAIN_TYPES.has(mainType)) return { error: 'The file is not an .xlsx or .xlsm workbook (its main part is something else).' };
  // code and binary parts leave the directory here: nothing below can reach one, whatever a relationship says
  let macros = false;
  for (const n of Array.from(dir.entries.keys())) {
    const code = n === wb ? null : codePart(n, overrides.get(n) || '');
    if (code) dir.entries.delete(n);
    if (code === 'macros') macros = true;
  }
  const wbText = await partText(dir, wb, 'workbook');
  if ('error' in wbText) return wbText;
  const sheets: Array<{ name: string; rid: string }> = [];
  const f1 = parse(wbText.text, 'workbook', {
    open: (n, a) => {
      if (n === 'sheet' && a.has('name') && a.has('id')) sheets.push({ name: a.get('name') as string, rid: a.get('id') as string });
    },
  });
  if (f1) return f1;
  const rels = await readRels(dir, relsOf(wb));
  if ('error' in rels) return rels;
  const base = dirOf(wb);
  let stylesPart: string | null = null;
  let sstPart: string | null = null;
  rels.forEach((r) => {
    if (r.external) return;
    if (!stylesPart && /\/styles$/.test(r.type)) stylesPart = resolvePart(base, r.target);
    if (!sstPart && /\/sharedStrings$/.test(r.type)) sstPart = resolvePart(base, r.target);
  });
  const out: XlsxRead = { sheets: new Map(), missing: [], caseVariants: new Map(), macros };
  const todo: Array<{ want: string; part: string; name: string }> = [];
  for (const w of wanted) {
    const exact = sheets.find((s) => s.name === w);
    if (!exact) {
      const near = sheets.find((s) => s.name.toLowerCase() === w.toLowerCase());
      if (near) out.caseVariants.set(w, near.name);
      out.missing.push(w);
      continue;
    }
    const r = rels.get(exact.rid);
    const part = r && !r.external && /\/worksheet$/.test(r.type) ? resolvePart(base, r.target) : null;
    if (!part || !dir.entries.has(part)) return { error: `The workbook is damaged: its sheet ${w} has no readable part.` };
    todo.push({ want: w, part, name: exact.name });
  }
  if (!todo.length) return out;
  const dates = await readDateStyles(dir, stylesPart);
  if ('error' in dates) return dates;
  const sst = await readSharedStrings(dir, sstPart);
  if ('error' in sst) return sst;
  for (const t of todo) {
    const text = await partText(dir, t.part, `${t.want} sheet`);
    if ('error' in text) return text;
    const g = readSheet(text.text, t.name, sst, dates, limits);
    if ('error' in g) return g;
    out.sheets.set(t.want, g);
  }
  return out;
}
