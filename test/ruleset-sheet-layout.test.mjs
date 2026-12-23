// The ruleset workbook's layout (DECISIONS-RS-UX D6, D8 sheet side, D11 status cell): the column groups' band in
// row 1, the header in row 2, the data from row 3, the status cell, optional columns and list prompts; the importer
// finds the header row itself (the old layout still imports) and refuses what would lose data silently: text of
// its own above the header, a header further down, a formula in the band, merged cells outside the band. A damaged
// netatlas-id cell only warns. Run after `npm run build`.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const require = createRequire(import.meta.url);
const load = (m) => require(join(root, 'build', 'js', m));
const Z = load('model/zip.js');
const W = load('model/xlsx-write.js');
const S = load('model/ruleset-sheets.js');
const RS = load('model/ruleset.js');
const G = load('model/column-groups.js');
const L = load('model/sheet-look.js');
const V = load('model/vba-project.js');
const dec = new TextDecoder();
const enc = new TextEncoder();

const ROWS = [
  { id: 'cm-1', 's-host': 'web', 's-ip': '10.0.0.0/24', 's-port': 'ANY', 'd-host': 'db', 'd-ip': '10.0.1.5/32', 'd-port': '5432', 'p-type': 'TCP', dir: 'UNI', action: 'ACCEPT', ingress: 'inside', egress: 'outside', description: 'web to db', priority: 'HIGH', 'filter-group': 'main', source: 'ticket 12', Comment: 'first' },
  { id: 'cm-2', 's-host': 'mon', 's-ip': '10.0.2.0/24', 's-port': 'ANY', 'd-host': 'web', 'd-ip': '10.0.0.10/32', 'd-port': 'ANY', 'p-type': 'ICMP', 'p-option-type': '8', 'p-option-code': '0', dir: 'UNI', action: 'ACCEPT', ingress: 'inside', egress: 'outside', description: 'ping', 'filter-group': 'main', source: 'ticket 13' },
];
const EXPORT = { kind: 'communication_matrix', device: 'fw-1', rows: ROWS };
const STUB = 'Attribute VB_Name = "NetAtlasChecks"\r\nOption Explicit\r\n\r\nPublic Sub NetAtlasCheckRange(ByVal target As Range)\r\nEnd Sub\r\n\r\nPublic Sub NetAtlasCheckAll()\r\nEnd Sub\r\n';

async function parts(bytes) {
  const dir = Z.readZipDirectory(bytes);
  const out = new Map();
  for (const n of dir.entries.keys()) out.set(n, (await Z.readZipPart(dir, n)).data);
  return out;
}
const text = (m, n) => dec.decode(m.get(n));

/** A NetAtlas workbook with its data sheet changed by `fn` (the sheet's XML text → new text): what someone could do to the file. */
async function tamper(bytes, fn) {
  const m = await parts(bytes);
  const files = [];
  for (const [name, data] of m) files.push({ name, data: name === 'xl/worksheets/sheet1.xml' ? enc.encode(fn(dec.decode(data))) : data });
  return Z.zipFiles(files);
}
const exported = () => S.rulesetXlsx(EXPORT).bytes;
const imported = async (bytes) => {
  const r = await S.importRulesetXlsx(bytes, ['communication_matrix']);
  return r.error ? r : r.tables[0];
};
const cell = (ref, v) => `<c r="${ref}" t="inlineStr"><is><t>${v}</t></is></c>`;

test('the column groups cover every column once; display order, optional columns, labels', () => {
  for (const kind of RS.RULESET_KINDS) {
    const ids = RS.columnIds(kind);
    const shown = G.groupedColumns(kind);
    assert.deepEqual(shown.slice().sort(), ids.slice().sort(), `${kind}: every column in exactly one group`);
    assert.equal(new Set(shown).size, shown.length);
    for (const g of G.COLUMN_GROUPS[kind]) {
      assert.ok([1, 2, 3, 4, 5].includes(g.tone) && /^[A-Za-z ]+$/.test(g.label), g.id);
      for (const c of g.columns) assert.equal(G.groupOf(kind, c), g);
    }
    for (const c of RS.COLUMNS[kind]) assert.equal(G.isOptionalColumn(kind, c.id), c.empty === 'allowed', c.id);
    assert.deepEqual(S.sheetColumns(kind).map((c) => c.id), shown);
  }
  // D6 as accepted
  assert.deepEqual(
    G.COLUMN_GROUPS.communication_matrix.map((g) => [g.label, g.columns.join(' ')]),
    [
      ['Source', 's-host s-ip s-port'],
      ['Destination', 'd-host d-ip d-port'],
      ['Protocol', 'p-type p-option-type p-option-code'],
      ['Decision', 'dir action ingress egress filter-group'],
      ['Extras', 'priority bandwith max-latency description source Comment'],
    ],
  );
  assert.equal(G.groupOf('communication_matrix', 'netatlas-id'), undefined);
});

test('the group colours: one definition in styles.css (both themes), the workbook takes the Light ones, text readable on them', () => {
  const css = readFileSync(join(root, 'src', 'styles.css'), 'utf8');
  const lum = (hex) => {
    const c = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).map((v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
    return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
  };
  const contrast = (a, b) => (Math.max(lum(a), lum(b)) + 0.05) / (Math.min(lum(a), lum(b)) + 0.05);
  for (const sel of [':root[data-theme="light"] {', ':root, :root[data-theme="dark"] {']) {
    const at = css.indexOf(sel);
    assert.ok(at >= 0, sel);
    const block = css.slice(at, css.indexOf('}', at));
    const tok = (n) => (new RegExp(`--${n}: (#[0-9a-f]{6});`).exec(block) || [])[1];
    for (let t = 1; t <= 5; t++) {
      const bg = tok(`rg-${t}`);
      assert.ok(bg, `--rg-${t} in ${sel}`);
      assert.ok(contrast(tok('text'), bg) >= 4.5, `${sel} text on --rg-${t}: ${contrast(tok('text'), bg).toFixed(2)}`);
      if (sel.includes('light')) assert.equal(L.SHEET_TOKENS[`rg-${t}`], bg);
    }
  }
});

test('the exported sheet: band in row 1 (merged, coloured), header in row 2, data from row 3, status cell, prompts', async () => {
  const plain = await parts(S.rulesetXlsx(EXPORT).bytes);
  const macro = await parts(S.rulesetXlsx(EXPORT, { vbaSource: STUB }).bytes);
  const sheet = text(plain, 'xl/worksheets/sheet1.xml');
  const cols = S.sheetColumns('communication_matrix');
  const idCol = W.colName(cols.length);
  const statusCol = W.colName(cols.length + 2);
  // the band: one merged range per group with more than one column, texts the labels, the id column's "NetAtlas"
  const merges = Array.from(sheet.matchAll(/<mergeCell ref="([A-Z]+)1:([A-Z]+)1"\/>/g), (x) => [x[1], x[2]]);
  let at = 0;
  const want = [];
  for (const g of G.COLUMN_GROUPS.communication_matrix) {
    if (g.columns.length > 1) want.push([W.colName(at), W.colName(at + g.columns.length - 1)]);
    at += g.columns.length;
  }
  assert.deepEqual(merges, want);
  const row1 = /<row r="1"[^>]*>(.*?)<\/row>/.exec(sheet)[1];
  const texts = Array.from(row1.matchAll(/<c r="([A-Z]+)1" s="(\d+)"(?: t="inlineStr"><is><t xml:space="preserve">([^<]*)<\/t>)?/g), (x) => [x[1], Number(x[2]), x[3] || '']);
  assert.deepEqual(texts.filter((x) => x[2]).map((x) => x[2]), G.COLUMN_GROUPS.communication_matrix.map((g) => g.label).concat([S.ID_BAND, S.STATUS_TEXT.xlsx]));
  assert.equal(texts.find((x) => x[2] === S.STATUS_TEXT.xlsx)[0], statusCol, 'status cell: one empty column after netatlas-id');
  assert.ok(!texts.some((x) => x[0] === W.colName(cols.length + 1)), 'the column between stays empty');
  // each band cell in its group's fill (styles 9-13 by tone)
  const st = text(plain, 'xl/styles.xml');
  for (let t = 1; t <= 5; t++) assert.ok(st.includes(`<fgColor rgb="${L.argb(L.SHEET_TOKENS[`rg-${t}`])}"/>`), `tone ${t} fill`);
  at = 0;
  for (const g of G.COLUMN_GROUPS.communication_matrix) {
    for (let k = 0; k < g.columns.length; k++) assert.equal(texts.find((x) => x[0] === W.colName(at + k))[1], 8 + g.tone, `${g.columns[k]} band style`);
    at += g.columns.length;
  }
  // header row 2, in the groups' order; optional columns lighter (style 8); frozen below it; notes on row 2
  const row2 = /<row r="2">(.*?)<\/row>/.exec(sheet)[1];
  const heads = Array.from(row2.matchAll(/<c r="([A-Z]+)2" s="(\d+)" t="inlineStr"><is><t xml:space="preserve">([^<]*)</g), (x) => [x[3], Number(x[2])]);
  assert.deepEqual(heads.map((h) => h[0]), G.groupedColumns('communication_matrix').concat(['netatlas-id full fw-1 communication_matrix']));
  for (const [h, s] of heads.slice(0, -1)) assert.equal(s, G.isOptionalColumn('communication_matrix', h) ? 8 : 1, h);
  assert.match(sheet, /<pane ySplit="2" topLeftCell="A3" activePane="bottomLeft" state="frozen"\/>/);
  const notes = text(plain, 'xl/comments1.xml');
  assert.ok(Array.from(notes.matchAll(/<comment ref="([A-Z]+)(\d+)"/g)).every((x) => x[2] === '2'));
  assert.match(notes, /Empty: stays empty without a warning\.\n\(optional\)|\(optional\)<\/t>/);
  // the notes of the grammar columns say what runs without macros; the others don't claim it
  for (const c of cols) {
    const m = new RegExp(`<comment ref="${W.colName(cols.indexOf(c))}2" authorId="0"><text><t xml:space="preserve">([^<]*)</t>`).exec(notes);
    assert.ok(m, c.id);
    assert.equal(m[1].includes(S.GRAMMAR_NOTE), ['cidr', 'ports', 'icmp', 'ipv4', 'port'].includes(c.kind), c.id);
    assert.equal(m[1].endsWith('(optional)'), G.isOptionalColumn('communication_matrix', c.id), c.id);
  }
  // data from row 3, the cells in the sheet's order (the id last)
  const row3 = /<row r="3">(.*?)<\/row>/.exec(sheet)[1];
  const values = Array.from(row3.matchAll(/<c r="([A-Z]+)3"[^>]*?(?:\/>|><is><t xml:space="preserve">([^<]*)<\/t>)/g), (x) => x[2] || '');
  assert.deepEqual(values, G.groupedColumns('communication_matrix').map((c) => ROWS[0][c] || '').concat([values[values.length - 1]]));
  assert.match(values[values.length - 1], /^cm-1@[0-9a-f]{8}$/);
  // list columns: their dropdown with an input message naming the values; the Table from row 2
  for (const c of cols.filter((x) => x.kind === 'enum')) {
    const col = W.colName(cols.indexOf(c));
    const m = new RegExp(`<dataValidation type="list"[^>]* showInputMessage="1" promptTitle="${c.id}" prompt="Pick from the list: ([^"]*)\\."[^>]* sqref="${col}3:${col}5002">`).exec(sheet);
    assert.ok(m, c.id);
    assert.equal(m[1], c.values.join(', '));
  }
  assert.match(text(plain, 'xl/tables/table1.xml'), new RegExp(`ref="A2:${idCol}4"`));
  // the status cell is a defined name; .xlsm: "macros are off" in the warning look until Workbook_Open replaces it
  assert.match(text(plain, 'xl/workbook.xml'), new RegExp(`<definedName name="NA_Status">'communication_matrix'!\\$${statusCol}\\$1</definedName>`));
  const msheet = text(macro, 'xl/worksheets/sheet1.xml');
  assert.ok(msheet.includes(`<c r="${statusCol}1" s="14" t="inlineStr"><is><t xml:space="preserve">${S.STATUS_TEXT.macrosOff}</t>`));
  assert.ok(sheet.includes(`<c r="${statusCol}1" s="15" t="inlineStr"><is><t xml:space="preserve">${S.STATUS_TEXT.xlsx}</t>`));
});

test('the workbook module: Workbook_Open marks the checks active, BeforeSave writes "macros are off" back; fixed ASCII code', async () => {
  const code = S.WORKBOOK_MODULE_CODE;
  assert.match(code, /^Private Sub Workbook_Open\(\)\r\n {4}NetAtlasStatus True\r\n {4}ThisWorkbook\.Saved = True\r\nEnd Sub\r\n/);
  assert.match(code, /Private Sub Workbook_BeforeSave\(ByVal SaveAsUI As Boolean, Cancel As Boolean\)\r\n {4}NetAtlasStatus False\r\nEnd Sub/);
  assert.match(code, /Private Sub Workbook_AfterSave\(ByVal Success As Boolean\)\r\n {4}NetAtlasStatus True/);
  assert.ok(code.includes(`ThisWorkbook.Names("NA_Status").RefersToRange`));
  assert.ok(code.includes(`.Value = "${S.STATUS_TEXT.active}"`) && code.includes(`.Value = "${S.STATUS_TEXT.macrosOff}"`));
  assert.match(code, /Application\.EnableEvents = False[^]*Application\.EnableEvents = ev/);
  assert.ok(/^[\x20-\x7e\r\n]*$/.test(code), 'ASCII only');
  // a status text can't end a VBA string early or start a line of its own
  for (const t of Object.values(S.STATUS_TEXT)) assert.ok(!/["\r\n]/.test(t) && t.length < 255, t);
  // the module in the .xlsm's VBA project
  const m = await parts(S.rulesetXlsx(EXPORT, { vbaSource: STUB }).bytes);
  const bin = m.get('xl/vbaProject.bin');
  assert.ok(bin && bin.length > 0);
  // the source is stored compressed in the ThisWorkbook stream: compress the expected source and find it
  const src = enc.encode(V.documentModuleSource('ThisWorkbook', 'workbook', code));
  const packed = V.ovbaCompress(src);
  const hay = Buffer.from(bin);
  assert.ok(hay.indexOf(Buffer.from(packed)) >= 0, 'ThisWorkbook holds the status code');
});

test('round trip: the new layout imports unchanged (xlsx and xlsm), the old layout (header in row 1) still imports', async () => {
  for (const bytes of [S.rulesetXlsx(EXPORT).bytes, S.rulesetXlsx(EXPORT, { vbaSource: STUB }).bytes]) {
    const t = await imported(bytes);
    assert.ok(!t.error, t.error);
    assert.deepEqual(t.scope, { scope: 'full', device: 'fw-1', ruleset: 'communication_matrix' });
    assert.deepEqual(t.rows.map((r) => r.line), [3, 4]);
    for (let k = 0; k < ROWS.length; k++) {
      assert.equal(RS.rowCanonical('communication_matrix', t.rows[k].row), RS.rowCanonical('communication_matrix', ROWS[k]));
      assert.deepEqual(t.rows[k].problems.filter((p) => p.severity === 'error'), []);
    }
  }
  // the old layout: no band, header in row 1, contract order
  const table = S.rulesetTable(EXPORT);
  const old = W.workbookBytes({ sheets: [{ name: 'communication_matrix', columns: table.header.map((h) => ({ header: h })), rows: table.rows, idColumn: true }] }).bytes;
  const t = await imported(old);
  assert.ok(!t.error, t.error);
  assert.deepEqual(t.rows.map((r) => r.line), [2, 3]);
  assert.equal(RS.rowCanonical('communication_matrix', t.rows[1].row), RS.rowCanonical('communication_matrix', ROWS[1]));
  // a CSV keeps one header row in contract order
  const csv = S.rulesetCsv(EXPORT).text;
  assert.ok(csv.replace(/^﻿/, '').startsWith(RS.columnIds('communication_matrix').join(',') + ','));
});

// TASK-UX2: the NAT rules have the matrix's whole spreadsheet path: the band of their own groups, the status cell, the
// round trip of .xlsx, .xlsm and CSV, and the import plan
const NAT_ROWS = [
  { id: 'nat-1', 'nat-type': 'DNAT', 's-host': 'ANY', 'd-host': 'web', 'nat-ip': '203.0.113.5', 'translation-ip': '10.0.0.10', 'p-type': 'TCP', 'nat-port': '443', 'translation-port': '8443', 'network-interface': 'wan', Comment: 'port forward' },
  { id: 'nat-2', 'nat-type': 'SNAT', 's-host': 'lan', 'd-host': 'ANY', 'nat-ip': '203.0.113.6', 'translation-ip': '10.0.0.0', 'p-type': 'UDP', 'network-interface': 'wan' },
];
const NAT = { kind: 'nat_rules', device: 'fw-1', rows: NAT_ROWS };

test('NAT rules: the band of their groups, the status cell, and the round trip of .xlsx, .xlsm and CSV; the import plan', async () => {
  const IP = load('model/ruleset-import-plan.js');
  const plain = await parts(S.rulesetXlsx(NAT).bytes);
  const sheet = text(plain, 'xl/worksheets/sheet1.xml');
  const row1 = /<row r="1"[^>]*>(.*?)<\/row>/.exec(sheet)[1];
  const labels = Array.from(row1.matchAll(/<t xml:space="preserve">([^<]*)<\/t>/g), (x) => x[1]);
  assert.deepEqual(labels, G.COLUMN_GROUPS.nat_rules.map((g) => g.label).concat([S.ID_BAND, S.STATUS_TEXT.xlsx]));
  assert.deepEqual(G.COLUMN_GROUPS.nat_rules.map((g) => g.label), ['Rule', 'Addresses', 'Protocol and ports', 'Interface', 'Extras']);
  const row2 = /<row r="2">(.*?)<\/row>/.exec(sheet)[1];
  assert.deepEqual(Array.from(row2.matchAll(/<t xml:space="preserve">([^<]*)<\/t>/g), (x) => x[1]), G.groupedColumns('nat_rules').concat(['netatlas-id full fw-1 nat_rules']));
  assert.match(text(plain, 'xl/workbook.xml'), /<definedName name="NA_Status">'nat_rules'!/);
  for (const bytes of [S.rulesetXlsx(NAT).bytes, S.rulesetXlsx(NAT, { vbaSource: STUB }).bytes]) {
    const r = await S.importRulesetXlsx(bytes, ['nat_rules']);
    assert.ok(!r.error, r.error);
    const t = r.tables[0];
    assert.deepEqual(t.scope, { scope: 'full', device: 'fw-1', ruleset: 'nat_rules' });
    assert.deepEqual(t.rows.map((x) => x.line), [3, 4]);
    for (let k = 0; k < NAT_ROWS.length; k++) assert.equal(RS.rowCanonical('nat_rules', t.rows[k].row), RS.rowCanonical('nat_rules', NAT_ROWS[k]));
    assert.deepEqual(IP.planRulesetImport('fw-1', NAT_ROWS, t).entries.map((e) => [e.kind, e.by, e.id]), [['unchanged', 'id', 'nat-1'], ['unchanged', 'id', 'nat-2']]);
  }
  const macro = await parts(S.rulesetXlsx(NAT, { vbaSource: STUB }).bytes);
  assert.ok(macro.get('xl/vbaProject.bin'), 'the .xlsm has its VBA project');
  const csv = S.importRulesetCsv('nat_rules', S.rulesetCsv(NAT).text.replace(/^﻿/, ''));
  assert.ok(!csv.error, csv.error);
  assert.deepEqual(csv.rows.map((x) => RS.rowCanonical('nat_rules', x.row)), NAT_ROWS.map((x) => RS.rowCanonical('nat_rules', x)));
  // a NAT workbook read for the matrix holds no matrix sheet: reported missing, nothing imported
  const wrong = await S.importRulesetXlsx(S.rulesetXlsx(NAT).bytes, ['communication_matrix']);
  assert.deepEqual([wrong.tables, wrong.missing], [[], ['communication_matrix']]);
});

test('Q2: a workbook whose id column is headed "id" (as the editor names it) imports, matched by id without a baseline', async () => {
  const bytes = await tamper(exported(), (x) => x.replace(/(<c r="[A-Z]+2"[^>]*><is><t xml:space="preserve">)netatlas-id full fw-1 communication_matrix(<\/t>)/, '$1id$2').replace(/>cm-([12])@[0-9a-f]{8}</g, '>cm-$1<'));
  const t = await imported(bytes);
  assert.ok(!t.error, t.error);
  assert.equal(t.scope, null);
  assert.deepEqual(t.rows.map((r) => r.id), [{ id: 'cm-1', hash: null }, { id: 'cm-2', hash: null }]);
  assert.deepEqual(t.rows.map((r) => r.problems.filter((p) => p.severity === 'error')), [[], []]);
});

test('hostile workbooks: text above the header, a header lower down, formulas in the band, merged cells, look-alike status', async () => {
  const base = exported();
  const refuse = async (bytes, re, why) => {
    const t = await imported(bytes);
    assert.ok(t.error, `${why}: refused`);
    assert.match(t.error, re, why);
  };
  // a title of one's own in row 1 instead of the band: its text would be lost, so refused
  await refuse(await tamper(base, (x) => x.replace('>Source<', '>Firewall review 2026<')), /Row 1 holds text above the header/, 'own text in the band');
  // the status cell's text changed (or a note added beside it)
  await refuse(await tamper(base, (x) => x.replace(`>${S.STATUS_TEXT.xlsx}<`, `>${S.STATUS_TEXT.xlsx} Approved by J.<`)), /Row 1 holds text/, 'status text changed');
  await refuse(await tamper(base, (x) => x.replace('</row>', `${cell('ZZ1', 'Source')}</row>`)), /more than 64 columns|Row 1/, 'a cell far right');
  // a number in the band
  await refuse(await tamper(base, (x) => x.replace(/<c r="A1" s="9" t="inlineStr"><is><t xml:space="preserve">Source<\/t><\/is><\/c>/, '<c r="A1" s="9"><v>7</v></c>')), /Row 1 holds text above the header/, 'a number in the band');
  // a formula in the band (even one whose cached value is a band label): never read
  await refuse(await tamper(base, (x) => x.replace(/<c r="A1" s="9" t="inlineStr"><is><t xml:space="preserve">Source<\/t><\/is><\/c>/, '<c r="A1" s="9" t="str"><f>"Sou"&amp;"rce"</f><v>Source</v></c>')), /Cell A1 holds a formula/, 'formula in the band');
  // a formula in the header row
  await refuse(await tamper(base, (x) => x.replace(/(<row r="2">)<c r="A2" s="1" t="inlineStr"><is><t xml:space="preserve">s-host<\/t><\/is><\/c>/, '$1<c r="A2" s="1" t="str"><f>"s-host"</f><v>s-host</v></c>')), /header cell A2 holds a formula/, 'formula in the header');
  // merged cells in the data, in the header, reaching from the band into the header
  const merge = (ref) => (x) => x.replace('</mergeCells>', `<mergeCell ref="${ref}"/></mergeCells>`).replace(/<mergeCells count="\d+">/, (m) => m);
  await refuse(await tamper(base, merge('B3:C3')), /The cells B3:C3 are merged/, 'merged data cells');
  await refuse(await tamper(base, merge('A2:B2')), /The cells A2:B2 are merged/, 'merged header cells');
  await refuse(await tamper(base, merge('A1:A2')), /The cells A1:A2 are merged/, 'band merged into the header');
  await refuse(await tamper(base, (x) => x.replace('</mergeCells>', '<mergeCell ref="C1:A1"/></mergeCells>')), /merged range that is not one/, 'a backwards range');
  await refuse(await tamper(base, (x) => x.replace('</mergeCells>', '<mergeCell ref="A1"/></mergeCells>')), /merged range that is not one/, 'a range without an end');
  await refuse(
    await tamper(base, (x) => x.replace('</mergeCells>', Array.from({ length: 300 }, (_, i) => `<mergeCell ref="A${i + 10}:B${i + 10}"/>`).join('') + '</mergeCells>')),
    /more than 256 merged ranges/,
    'too many merges',
  );
  // a header in row 3 or lower (rows of one's own above it): refused with where it is
  const table = S.rulesetTable(EXPORT);
  const blank = table.header.map(() => '');
  const low = W.workbookBytes({ sheets: [{ name: 'communication_matrix', columns: table.header.map((_, i) => ({ header: i ? '' : 'Rules of fw-1' })), rows: [blank, table.header, ...table.rows] }] }).bytes;
  await refuse(low, /The header is in row 3: it must be row 1, or row 2 below NetAtlas's column groups/, 'header in row 3');
  // old layout with merged header cells
  const oldMerged = await tamper(
    W.workbookBytes({ sheets: [{ name: 'communication_matrix', columns: table.header.map((h) => ({ header: h })), rows: table.rows }] }).bytes,
    (x) => x.replace('</sheetData>', '</sheetData><mergeCells count="1"><mergeCell ref="A1:B1"/></mergeCells>'),
  );
  await refuse(oldMerged, /The header row has merged cells/, 'merged old-layout header');
  // only band texts in row 1 but nothing usable in row 2
  await refuse(await tamper(base, (x) => x.replace(/<row r="2">.*?<\/row>/, '<row r="2"></row>')), /Row 2 holds no column names/, 'band without a header');
  // the band row may be empty (someone cleared it): the header in row 2 is still found, nothing is lost
  const cleared = await tamper(base, (x) => x.replace(/<row r="1"[^>]*>.*?<\/row>/, '<row r="1"></row>').replace(/<mergeCells.*?<\/mergeCells>/, ''));
  const t = await imported(cleared);
  assert.ok(!t.error, t.error);
  assert.equal(t.rows.length, 2);
});

test('netatlas-id is never required: a damaged id cell warns (the row then matches by content); no id column at all is no error', async () => {
  const base = exported();
  const damaged = await tamper(base, (x) => x.replace(/>cm-1@[0-9a-f]{8}</, '>cm-1@1.2E+07<'));
  const t = await imported(damaged);
  assert.ok(!t.error, t.error);
  const p = t.rows[0].problems.filter((x) => x.column === 'netatlas-id');
  assert.equal(p.length, 1);
  assert.equal(p[0].severity, 'warning');
  assert.match(p[0].message, /matched by its content instead/);
  assert.ok('error' in t.rows[0].id, 'the id stays unread');
  assert.ok(!t.rows[0].problems.some((x) => x.severity === 'error'));
  // the message quotes the cell at most shortened
  const long = await tamper(base, (x) => x.replace(/>cm-1@[0-9a-f]{8}</, `>${'x'.repeat(500)}<`));
  const tl = await imported(long);
  assert.ok(tl.rows[0].problems.every((x) => x.value.length <= 80 && !x.message.includes('x'.repeat(81))));
  // no id column: the template form, no error and no warning about it
  const table = S.rulesetTable(EXPORT);
  const noId = W.workbookBytes({ sheets: [{ name: 'communication_matrix', columns: table.header.slice(0, -1).map((h) => ({ header: h })), rows: table.rows.map((r) => r.slice(0, -1)) }] }).bytes;
  const tn = await imported(noId);
  assert.ok(!tn.error, tn.error);
  assert.equal(tn.scope, null);
  assert.ok(tn.rows.every((r) => r.id === null && !r.problems.some((x) => x.column === 'netatlas-id')));
});

test('caps: 5,000 rules with the band import, one more is refused; the reader stays fast on a far cell', async () => {
  const many = Array.from({ length: 5000 }, (_, k) => ({ ...ROWS[0], id: `cm-${k + 1}`, 'd-port': String(1000 + (k % 60000)) }));
  const bytes = S.rulesetXlsx({ ...EXPORT, rows: many }).bytes;
  const t0 = performance.now();
  const t = await imported(bytes);
  assert.ok(!t.error, t.error);
  assert.equal(t.rows.length, 5000);
  assert.ok(performance.now() - t0 < 20000, 'imports 5,000 rows');
  const over = await tamper(bytes, (x) => x.replace('</sheetData>', `<row r="5003">${cell('A5003', 'web')}</row></sheetData>`));
  const r = await imported(over);
  assert.match(r.error, /more than 5002 rows|more than 5000 rows below its header/);
});
