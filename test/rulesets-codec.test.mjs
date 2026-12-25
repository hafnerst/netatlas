// The rulesets' spreadsheet codec (PR 6 preparation): zip, XML, XLSX writer and reader, CSV, the netatlas-id
// column and the contract adapter. Every reader is fed crafted hostile input (built here, so the fixtures stay
// readable): it must refuse it with a message, quickly, and never read what it must not (macros, a DOCTYPE).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { deflateRawSync } from 'node:zlib';
import { join } from 'node:path';
import { root, load } from './helpers.mjs';

const Z = load('model/zip.js');
const X = load('model/xml-tokens.js');
const W = load('model/xlsx-write.js');
const R = load('model/xlsx-read.js');
const C = load('model/rules-csv.js');
const H = load('model/sha256.js');
const I = load('model/sheet-ids.js');
const L = load('model/sheet-look.js');
const S = load('model/ruleset-sheets.js');
const RS = load('model/ruleset.js');
const F = load('model/sheet-formulas.js');
const G = load('model/column-groups.js');
const csv = load('model/csv.js');
const V = load('model/vba-project.js');
/** A stand-in for bugfix's checks module (model/ruleset-vba.ts) until it lands: the same two entry points. */
const VBA_STUB = 'Attribute VB_Name = "NetAtlasChecks"\r\nOption Explicit\r\n\r\nPublic Sub NetAtlasCheckRange(ByVal target As Range)\r\nEnd Sub\r\n\r\nPublic Sub NetAtlasCheckAll()\r\nEnd Sub\r\n';

const enc = new TextEncoder();
const dec = new TextDecoder();
const ms = (f) => {
  const t = performance.now();
  const r = f();
  return [r, performance.now() - t];
};

/** A zip built by hand: entries { name, data (string|bytes), method 0|8, flags, crc, size, csize, localName } override what the writer would write. */
function craftZip(entries, { eocd = {}, prefix = new Uint8Array(0), zip64Locator = false } = {}) {
  const parts = [prefix];
  let off = prefix.length;
  const central = [];
  for (const e of entries) {
    const data = typeof e.data === 'string' ? enc.encode(e.data) : e.data || new Uint8Array(0);
    const method = e.method ?? 0;
    const body = method === 8 ? deflateRawSync(data) : data;
    const name = enc.encode(e.name);
    const lname = enc.encode(e.localName ?? e.name);
    const crc = e.crc ?? Z.crc32(data);
    const size = e.size ?? data.length;
    const csize = e.csize ?? body.length;
    const lh = Buffer.alloc(30);
    lh.writeUInt32LE(0x04034b50, 0);
    lh.writeUInt16LE(20, 4);
    lh.writeUInt16LE(e.flags ?? 0, 6);
    lh.writeUInt16LE(method, 8);
    lh.writeUInt32LE(crc, 14);
    lh.writeUInt32LE(csize, 18);
    lh.writeUInt32LE(size, 22);
    lh.writeUInt16LE(lname.length, 26);
    parts.push(lh, lname, body);
    const ch = Buffer.alloc(46);
    ch.writeUInt32LE(0x02014b50, 0);
    ch.writeUInt16LE(20, 4);
    ch.writeUInt16LE(20, 6);
    ch.writeUInt16LE(e.flags ?? 0, 8);
    ch.writeUInt16LE(method, 10);
    ch.writeUInt32LE(crc, 16);
    ch.writeUInt32LE(csize, 20);
    ch.writeUInt32LE(size, 24);
    ch.writeUInt16LE(name.length, 28);
    ch.writeUInt32LE(e.local ?? off, 42);
    central.push(ch, name);
    off += 30 + lname.length + body.length;
  }
  const cdStart = off;
  const cd = Buffer.concat(central);
  parts.push(cd);
  if (zip64Locator) {
    const loc = Buffer.alloc(20);
    loc.writeUInt32LE(0x07064b50, 0);
    parts.push(loc);
  }
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(eocd.count ?? entries.length, 8);
  end.writeUInt16LE(eocd.count ?? entries.length, 10);
  end.writeUInt32LE(eocd.cdSize ?? cd.length, 12);
  end.writeUInt32LE(eocd.cdStart ?? cdStart, 16);
  parts.push(end);
  return new Uint8Array(Buffer.concat(parts.map((p) => Buffer.from(p))));
}

const MAIN = 'http://schemas.openxmlformats.org/spreadsheetml/2006/main';
const RREL = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
const PREL = 'http://schemas.openxmlformats.org/package/2006/relationships';

/** A minimal workbook as Excel saves it (shared strings, a styles part), with parts to override. */
function craftWorkbook({ sheets = [{ name: 'communication_matrix', xml: null }], sst = [], styles = null, mainType = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml', extra = [], method = 8, sheetTarget = (i) => `worksheets/sheet${i + 1}.xml` } = {}) {
  const ct =
    `<?xml version="1.0" encoding="UTF-8"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="${mainType}"/></Types>`;
  const wb = `<workbook xmlns="${MAIN}" xmlns:r="${RREL}"><sheets>${sheets.map((s, i) => `<sheet name="${s.name}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`).join('')}</sheets></workbook>`;
  const rels = `<Relationships xmlns="${PREL}">${sheets.map((_, i) => `<Relationship Id="rId${i + 1}" Type="${RREL}/worksheet" Target="${sheetTarget(i)}"/>`).join('')}<Relationship Id="rS" Type="${RREL}/sharedStrings" Target="sharedStrings.xml"/><Relationship Id="rT" Type="${RREL}/styles" Target="styles.xml"/></Relationships>`;
  const sstXml = `<sst xmlns="${MAIN}" count="${sst.length}">${sst.map((s) => (s.startsWith('<') ? `<si>${s}</si>` : `<si><t xml:space="preserve">${s}</t></si>`)).join('')}</sst>`;
  const stylesXml = styles || `<styleSheet xmlns="${MAIN}"><cellXfs count="1"><xf numFmtId="0"/></cellXfs></styleSheet>`;
  const entries = [
    { name: '[Content_Types].xml', data: ct, method },
    { name: '_rels/.rels', data: `<Relationships xmlns="${PREL}"><Relationship Id="rId1" Type="${RREL}/officeDocument" Target="xl/workbook.xml"/></Relationships>`, method },
    { name: 'xl/workbook.xml', data: wb, method },
    { name: 'xl/_rels/workbook.xml.rels', data: rels, method },
    { name: 'xl/sharedStrings.xml', data: sstXml, method },
    { name: 'xl/styles.xml', data: stylesXml, method },
  ];
  sheets.forEach((s, i) => entries.push({ name: `xl/worksheets/sheet${i + 1}.xml`, data: s.xml || `<worksheet xmlns="${MAIN}"><sheetData/></worksheet>`, method }));
  return craftZip(entries.concat(extra));
}
const sheetXml = (rows) => `<worksheet xmlns="${MAIN}"><sheetData>${rows}</sheetData></worksheet>`;

// ------------------------------------------------------------------ hashes and zip

test('CRC-32 and SHA-256 give the standard values', () => {
  assert.equal(Z.crc32(enc.encode('123456789')), 0xcbf43926);
  assert.equal(Z.crc32(new Uint8Array(0)), 0);
  for (const s of ['', 'abc', 'a'.repeat(55), 'a'.repeat(56), 'a'.repeat(64), 'Grüße 🛰️ ' + 'x'.repeat(1000)]) assert.equal(H.sha256Hex(enc.encode(s)), createHash('sha256').update(s).digest('hex'), `sha256 of ${s.length} characters`);
  const big = new Uint8Array(3 * 1024 * 1024).map((_, i) => (i * 31) & 255);
  assert.equal(H.sha256Hex(big), createHash('sha256').update(big).digest('hex'));
});

test('the stored zip is deterministic and reads back through the checked reader', async () => {
  const files = [
    { name: 'a.txt', data: enc.encode('hello') },
    { name: 'dir/b.xml', data: enc.encode('<x>ü</x>') },
    { name: 'empty', data: new Uint8Array(0) },
  ];
  const z1 = Z.storedZip(files);
  const z2 = Z.storedZip(files.map((f) => ({ name: f.name, data: f.data.slice() })));
  assert.deepEqual(z1, z2, 'the same bytes twice');
  // fixed DOS time and date in every header (no clock)
  const dv = new DataView(z1.buffer);
  assert.equal(dv.getUint16(10, true), 0);
  assert.equal(dv.getUint16(12, true), 0x21);
  const dir = Z.readZipDirectory(z1);
  assert.ok(!dir.error, dir.error);
  assert.deepEqual(Array.from(dir.entries.keys()), ['a.txt', 'dir/b.xml', 'empty']);
  for (const f of files) assert.deepEqual((await Z.readZipPart(dir, f.name)).data, f.data);
  // a deflated part (method 8) reads too
  const d = Z.readZipDirectory(craftZip([{ name: 'x', data: 'abc'.repeat(1000), method: 8 }]));
  assert.equal(dec.decode((await Z.readZipPart(d, 'x')).data), 'abc'.repeat(1000));
});

test('the zip reader refuses every hostile or unsupported container with a fixed message', async () => {
  const ok = [{ name: 'x', data: 'data' }];
  const refused = (bytes, re, caps) => {
    const r = Z.readZipDirectory(bytes, caps);
    assert.ok(r.error && re.test(r.error), `${re}: ${r.error || 'accepted'}`);
  };
  refused(new Uint8Array([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0]), /encrypted \(password-protected\)/);
  refused(enc.encode('<html>not a zip at all, but long enough</html>'), /not a zip/);
  refused(craftZip(ok).slice(0, -3), /directory was not found/);
  refused(craftZip(ok, { zip64Locator: true }), /zip64/);
  refused(craftZip(ok, { eocd: { count: 0xffff } }), /zip64/);
  refused(craftZip([{ name: 'x', data: 'd', flags: 1 }]), /encrypted/);
  refused(craftZip([{ name: 'x', data: 'd', flags: 0x40 }]), /encrypted/);
  refused(craftZip([{ name: 'x', data: 'd', size: 0xffffffff }]), /zip64/);
  refused(craftZip([{ name: 'x', data: 'd', method: 12 }]), /compression method/);
  refused(craftZip([{ name: 'x', data: 'a' }, { name: 'x', data: 'b' }]), /same name/);
  for (const name of ['../evil.xml', '/abs.xml', 'a/../../b', 'a\\b', 'a\u0000b', './x']) refused(craftZip([{ name, data: 'd' }]), /name no workbook has/);
  refused(craftZip(ok, { eocd: { cdStart: 0x7fffffff } }), /outside the file/);
  refused(craftZip(ok, { eocd: { cdSize: 10 } }), /cut or wrong/);
  refused(craftZip(Array.from({ length: 5 }, (_, i) => ({ name: `p${i}`, data: 'd' }))), /more than 4 parts/, { ...Z.ZIP_CAPS, maxEntries: 4 });
  refused(new Uint8Array(1024 * 1024 + 1), /larger than 1 MiB/, { ...Z.ZIP_CAPS, maxFile: 1024 * 1024 });

  const part = async (bytes, name, re, caps) => {
    const dir = Z.readZipDirectory(bytes, caps);
    assert.ok(!dir.error, dir.error);
    const r = await Z.readZipPart(dir, name);
    assert.ok(r.error && re.test(r.error), `${re}: ${r.error || 'read'}`);
  };
  await part(craftZip([{ name: 'x', data: 'data', crc: 1 }]), 'x', /checksum/);
  await part(craftZip([{ name: 'x', data: 'data', size: 3 }]), 'x', /wrong size/);
  await part(craftZip([{ name: 'x', data: 'data', localName: 'y' }]), 'x', /two names differ/);
  await part(craftZip([{ name: 'x', data: 'data', local: 5 }]), 'x', /does not start/);
  await part(craftZip([{ name: 'x', data: 'garbage', method: 8, csize: 4 }]), 'x', /does not decompress|wrong size|checksum|decompresses/);
  await part(craftZip(ok), 'missing', /lacks a part/);
  // a part over its cap is refused before it is read; several parts over the total too
  await part(craftZip([{ name: 'x', data: 'a'.repeat(2048), method: 8 }]), 'x', /A part of the workbook is larger than/, { ...Z.ZIP_CAPS, maxPart: 1024 });
  const two = craftZip([{ name: 'a', data: 'a'.repeat(800) }, { name: 'b', data: 'b'.repeat(800) }]);
  const dir = Z.readZipDirectory(two, { ...Z.ZIP_CAPS, maxTotal: 1000 });
  assert.ok((await Z.readZipPart(dir, 'a')).data);
  assert.match((await Z.readZipPart(dir, 'b')).error, /together are larger/);
});

test('an inflate bomb stops at the part\'s declared size, in time and memory', async () => {
  const zeros = new Uint8Array(256 * 1024 * 1024);
  const bomb = deflateRawSync(zeros, { level: 9 });
  assert.ok(bomb.length < 400 * 1024, `the bomb is small (${bomb.length} bytes)`);
  // the directory lies: it says 1 KiB, the stream holds 256 MiB
  const z = (() => {
    const name = enc.encode('x');
    const lh = Buffer.alloc(30);
    lh.writeUInt32LE(0x04034b50, 0);
    lh.writeUInt16LE(8, 8);
    lh.writeUInt32LE(0, 14);
    lh.writeUInt32LE(bomb.length, 18);
    lh.writeUInt32LE(1024, 22);
    lh.writeUInt16LE(1, 26);
    const ch = Buffer.alloc(46);
    ch.writeUInt32LE(0x02014b50, 0);
    ch.writeUInt16LE(8, 10);
    ch.writeUInt32LE(bomb.length, 20);
    ch.writeUInt32LE(1024, 24);
    ch.writeUInt16LE(1, 28);
    const end = Buffer.alloc(22);
    end.writeUInt32LE(0x06054b50, 0);
    end.writeUInt16LE(1, 8);
    end.writeUInt16LE(1, 10);
    end.writeUInt32LE(46 + 1, 12);
    end.writeUInt32LE(30 + 1 + bomb.length, 16);
    return new Uint8Array(Buffer.concat([lh, name, bomb, ch, name, end]));
  })();
  const dir = Z.readZipDirectory(z);
  assert.ok(!dir.error, dir.error);
  const t = performance.now();
  const r = await Z.readZipPart(dir, 'x');
  const took = performance.now() - t;
  assert.match(r.error, /decompresses to more than its directory says/);
  assert.ok(took < 2000, `stopped in ${took.toFixed(0)} ms`);
});

// ------------------------------------------------------------------ XML

test('the XML reader refuses DOCTYPE, entities and deep nesting, and stays linear', () => {
  const events = (xml) => {
    const out = [];
    X.readXml(xml, { open: (n, a, s) => out.push(['open', n, Object.fromEntries(a), s]), close: (n) => out.push(['close', n]), text: (t) => out.push(['text', t]) });
    return out;
  };
  assert.deepEqual(events('<?xml version="1.0"?><x:a xmlns:x="u" x:b="1 &amp; 2"><!-- c --><c/>t&lt;&#65;&#x42;<![CDATA[<raw>&]]></x:a>'), [
    ['open', 'a', { b: '1 & 2' }, false],
    ['open', 'c', {}, true],
    ['close', 'c'],
    ['text', 't<AB'],
    ['text', '<raw>&'],
    ['close', 'a'],
  ]);
  const bad = (xml, re) => assert.throws(() => events(xml), (e) => e instanceof X.XmlError && re.test(e.message), `${re}`);
  let lol = '<?xml version="1.0"?><!DOCTYPE l [<!ENTITY l0 "lol">';
  for (let i = 1; i < 10; i++) lol += `<!ENTITY l${i} "${`&l${i - 1};`.repeat(10)}">`;
  bad(lol + ']><c>&l9;</c>', /document type/);
  bad('<!DOCTYPE c [<!ENTITY x SYSTEM "file:///etc/passwd">]><c>&x;</c>', /document type/);
  bad('<c>&x;</c>', /entity other than/);
  bad('<c a="&x;"/>', /entity other than/);
  bad('<c>&#0;</c>', /cannot hold/);
  bad('<c>&#xD800;</c>', /cannot hold/);
  bad('<c>&amp</c>', /starts no reference/);
  bad('<a><b></a></b>', /does not match/);
  bad('<a>', /ends inside/);
  bad('<a/><b/>', /second root/);
  bad('<a b=c/>', /without quotes/);
  bad('<a b="<"/>', /"<" in an attribute/);
  bad('text<a/>', /outside the root/);
  bad('', /no root/);
  bad('<a>' + '<b>'.repeat(64) + '</b>'.repeat(64) + '</a>', /nested deeper than 64/);
  events('<b>'.repeat(64) + '</b>'.repeat(64));
  // linear: 16 MiB of cells and of text are read in time proportional to their size
  const cells = (n) => '<r>' + '<c r="A1" t="s"><v>1</v></c>'.repeat(n) + '</r>';
  const [, t1] = ms(() => events(cells(50000)));
  const [, t4] = ms(() => events(cells(200000)));
  assert.ok(t4 < t1 * 8 + 50, `4× the cells: ${t1.toFixed(0)} → ${t4.toFixed(0)} ms`);
  const [, tt] = ms(() => events('<t>' + 'x&amp;'.repeat(2 * 1024 * 1024) + '</t>'));
  assert.ok(tt < 3000, `12 MiB of text with references: ${tt.toFixed(0)} ms`);
  const [, ta] = ms(() => assert.throws(() => events('<a ' + 'b'.repeat(8 * 1024 * 1024))));
  assert.ok(ta < 1000, `an unterminated 8 MiB tag: ${ta.toFixed(0)} ms`);
});

// ------------------------------------------------------------------ XLSX writer and reader

const HOSTILE = ['=1+1', '+cmd|" /C calc"!A0', '-2', '@SUM(A1)', ' lead and trail ', 'line 1\nline 2\r\nline 3\rline 4', 'tab\there', '<b>&amp;</b> "q" \'a\'', '_x0041_ literal', '_x005F_x0041_', 'ctl\u0001\u001f\u007f', 'Grüße 東京 🛰️', 'lone \ud800 surrogate', '￾￿', '80,443', '1-12', '0010', '1e5', 'TRUE', ''];

test('the XLSX writer writes text exactly, and the reader gives it back', async () => {
  const columns = [{ header: 'a' }, { header: 'b', mono: true }, { header: 'id' }];
  const rows = HOSTILE.map((v, i) => [v, `r${i}`, `cm-${i + 1}@0000000${i % 10}`]);
  const w = W.xlsxBytes([{ name: 'sheet one', columns, rows, idColumn: true }]);
  assert.ok(w.bytes, w.error);
  const r = await R.readXlsx(w.bytes, ['sheet one']);
  assert.ok(!r.error, r.error);
  const g = r.sheets.get('sheet one');
  assert.deepEqual(g.rows[0].map((c) => c.text), ['a', 'b', 'id']);
  const norm = (v) => v.replace(/\r\n?/g, '\n');
  HOSTILE.forEach((v, i) => {
    const got = g.rows[i + 1][0];
    if (v === '') assert.equal(got, null, 'an empty cell');
    else assert.deepEqual(got, { text: norm(v) }, JSON.stringify(v));
  });
  // no formula element anywhere; every value cell is an inline string
  const dir = Z.readZipDirectory(w.bytes);
  const sheet = dec.decode((await Z.readZipPart(dir, 'xl/worksheets/sheet1.xml')).data);
  assert.ok(!/<f[ >]/.test(sheet), 'no formula');
  assert.ok(!/ t="(s|n|str|b|e)"/.test(sheet), 'inline strings only');
  // deterministic
  assert.deepEqual(W.xlsxBytes([{ name: 'sheet one', columns, rows, idColumn: true }]).bytes, w.bytes);
});

test('the XLSX writer: parts, element order, text format, dropdowns, notes, legend, Light colours', async () => {
  const columns = [
    { header: 'dir', list: ['UNI', 'BI', 'MC', 'BC'], note: 'Who may open the connection.\nValues: UNI, BI.' },
    { header: 'd-ip', mono: true },
    { header: 'netatlas-id full r1 x', mono: true },
  ];
  const w = W.xlsxBytes([{ name: 'communication_matrix', columns, rows: [['UNI', '10.0.0.0/8', 'cm-1@00000000']], idColumn: true }], { name: 'legend', columns: [{ header: 'field' }], rows: [['dir']] });
  assert.ok(w.bytes, w.error);
  const dir = Z.readZipDirectory(w.bytes);
  const names = Array.from(dir.entries.keys());
  assert.deepEqual(names, ['[Content_Types].xml', '_rels/.rels', 'xl/workbook.xml', 'xl/_rels/workbook.xml.rels', 'xl/styles.xml', 'xl/worksheets/sheet1.xml', 'xl/worksheets/_rels/sheet1.xml.rels', 'xl/comments1.xml', 'xl/drawings/vmlDrawing1.vml', 'xl/worksheets/sheet2.xml']);
  assert.ok(!names.some((n) => n.startsWith('docProps')), 'no document properties (no time stamps)');
  const text = async (n) => dec.decode((await Z.readZipPart(dir, n)).data);
  // every part is XML our own reader accepts
  for (const n of names) X.readXml(await text(n), { open() {}, close() {}, text() {} });
  const s1 = await text('xl/worksheets/sheet1.xml');
  const order = ['dimension', 'sheetViews', 'sheetFormatPr', 'cols', 'sheetData', 'autoFilter', 'dataValidations', 'pageMargins', 'legacyDrawing'];
  const at = order.map((e) => s1.indexOf('<' + e));
  assert.ok(at.every((p) => p > 0), `all present: ${at}`);
  assert.deepEqual(at.slice().sort((a, b) => a - b), at, 'the schema order of a worksheet');
  assert.match(s1, /<pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"\/>/);
  assert.match(s1, /<autoFilter ref="A1:C2"\/>/);
  assert.match(s1, /<dataValidation type="list" errorStyle="warning" allowBlank="1"[^>]* sqref="A2:A5001"><formula1>"UNI,BI,MC,BC"<\/formula1>/);
  const s2 = await text('xl/worksheets/sheet2.xml');
  assert.match(s2, /<sheetProtection sheet="1"/);
  assert.ok(!/<autoFilter|<dataValidation/.test(s2));
  const wb = await text('xl/workbook.xml');
  assert.match(wb, /<definedName name="_xlnm._FilterDatabase" localSheetId="0" hidden="1">'communication_matrix'!\$A\$1:\$C\$2<\/definedName>/);
  assert.match(await text('xl/comments1.xml'), /<comment ref="A1" authorId="0"><text><t xml:space="preserve">Who may open the connection.\nValues: UNI, BI.<\/t>/);
  // styles: every body and header style is Text (49) with wrap (7, and the optional columns' lighter header); header accent + white bold; zebra bg; border; id muted mono
  const st = await text('xl/styles.xml');
  const T = L.SHEET_TOKENS;
  for (const tok of ['accent', 'on-accent', 'text', 'bg', 'border', 'muted']) assert.ok(st.includes(`rgb="${L.argb(T[tok])}"`), tok);
  assert.equal((st.match(/<xf numFmtId="49"[^>]*><alignment vertical="top" wrapText="1"\/><\/xf>/g) || []).length, 8);
  assert.match(st, /<font><b\/><sz val="11"\/><color rgb="FFFFFFFF"\/><name val="Calibri"\/>/);
  assert.match(st, /<font><sz val="11"\/><color rgb="FF5F6879"\/><name val="Consolas"\/>/);
  // columns keep the text style for rows typed later
  assert.match(s1, /<col min="1" max="1" width="16" style="2" customWidth="1"\/><col min="2" max="2" width="16" style="4" customWidth="1"\/><col min="3" max="3" width="16" style="6" customWidth="1"\/>/);
  // refusals
  assert.match(W.xlsxBytes([{ name: 'a/b', columns, rows: [] }]).error, /sheet name/);
  assert.match(W.xlsxBytes([{ name: 'x'.repeat(32), columns, rows: [] }]).error, /sheet name/);
  assert.match(W.xlsxBytes([{ name: 'a', columns: [{ header: 'l', list: ['A,B'] }], rows: [] }]).error, /comma or a quote/);
  assert.match(W.xlsxBytes([{ name: 'a', columns: [{ header: 'l', list: Array.from({ length: 60 }, (_, i) => 'VALUE' + i) }], rows: [] }]).error, /too long for a dropdown/);
  assert.match(W.xlsxBytes([{ name: 'a', columns: [{ header: 'l' }], rows: [['x'.repeat(32768)]] }]).error, /more than 32767 characters/);
});

test('the sheet colours are the Light theme tokens of styles.css', () => {
  const css = readFileSync(join(root, 'src', 'styles.css'), 'utf8');
  const block = css.slice(css.indexOf(':root[data-theme="light"] {'), css.indexOf('}', css.indexOf(':root[data-theme="light"] {')));
  assert.ok(block.length > 100, 'the Light block');
  for (const [tok, hex] of Object.entries(L.SHEET_TOKENS)) {
    const m = new RegExp(`--${tok}: (#[0-9a-f]{6});`).exec(block);
    assert.ok(m, `--${tok} in the Light theme`);
    assert.equal(hex, m[1], `--${tok}`);
  }
});

test('the XLSX reader: shared strings, rich runs, typed numbers, dates, formulas, booleans and errors', async () => {
  const styles = `<styleSheet xmlns="${MAIN}"><numFmts count="2"><numFmt numFmtId="164" formatCode="dd/mm/yyyy"/><numFmt numFmtId="165" formatCode="&quot;day&quot;0"/></numFmts><cellStyleXfs count="1"><xf numFmtId="14"/></cellStyleXfs><cellXfs count="5"><xf numFmtId="0"/><xf numFmtId="14"/><xf numFmtId="164"/><xf numFmtId="165"/><xf numFmtId="49"/></cellXfs></styleSheet>`;
  const rows =
    '<row r="1"><c r="A1" t="s"><v>0</v></c><c r="B1" t="s"><v>1</v></c><c r="C1" t="inlineStr"><is><t>in_x000A_line</t></is></c></row>' +
    '<row r="2"><c r="A2"><v>443</v></c><c r="B2" s="3"><v>12</v></c><c r="C2" s="4"><v>1.5</v></c></row>' +
    '<row r="3"><c r="A3" s="1"><v>45000</v></c><c r="B3" s="2"><v>45000</v></c><c r="C3" t="d"><v>2024-01-01</v></c></row>' +
    '<row r="4"><c r="A4"><f>1+1</f><v>2</v></c><c r="B4" t="str"><f>"=x"</f><v>=x</v></c><c r="C4" t="s"><f>A1</f><v>0</v></c></row>' +
    '<row r="5"><c r="A5" t="b"><v>1</v></c><c r="B5" t="e"><v>#REF!</v></c><c r="C5"/></row>' +
    '<row r="9"><c r="B9" t="s"><v>2</v></c></row>';
  const wbBytes = craftWorkbook({ sheets: [{ name: 'communication_matrix', xml: sheetXml(rows) }], sst: ['plain', '<r><rPr><b/></rPr><t>ri</t></r><r><t xml:space="preserve">ch </t></r><rPh><t>PHONETIC</t></rPh>', ' sp '], styles });
  const r = await R.readXlsx(wbBytes, ['communication_matrix']);
  assert.ok(!r.error, r.error);
  assert.equal(r.macros, false);
  const g = r.sheets.get('communication_matrix').rows;
  assert.equal(g.length, 9, 'up to the last used row');
  assert.deepEqual(g[0], [{ text: 'plain' }, { text: 'rich ' }, { text: 'in\nline' }]);
  assert.deepEqual(g[1], [{ text: '443', number: true }, { text: '12', number: true }, { text: '1.5', number: true }], 'a quoted "day" format is no date');
  assert.deepEqual(g[2], [{ problem: 'date' }, { problem: 'date' }, { problem: 'date' }]);
  assert.deepEqual(g[3], [{ problem: 'formula' }, { problem: 'formula' }, { problem: 'formula' }]);
  assert.deepEqual(g[4], [{ problem: 'boolean' }, { problem: 'error' }, null]);
  assert.deepEqual(g[5], [null, null, null], 'a missing row is empty');
  assert.deepEqual(g[8], [null, { text: ' sp ' }, null]);
  assert.equal(R.isDateFormat('[Red]0.00'), false);
  assert.equal(R.isDateFormat('[h]:mm'), true);
  assert.equal(R.isDateFormat('"m"0'), false);
  assert.equal(R.isDateFormat('\\d0'), false);
  assert.equal(R.isDateFormat('yyyy-mm-dd'), true);
});

test('the XLSX reader refuses or reports what it must, and never unpacks macros', async () => {
  const cm = (xml) => [{ name: 'communication_matrix', xml: sheetXml(xml) }];
  const err = async (bytes, re, wanted = ['communication_matrix'], limits) => {
    const r = await R.readXlsx(bytes, wanted, limits);
    assert.ok(r.error && re.test(r.error), `${re}: ${r.error || 'accepted'}`);
  };
  // .xlsm: accepted; the macro part is garbage that would fail to inflate, so reading it would show
  const vba = { name: 'xl/vbaProject.bin', data: 'not even deflate', method: 8, csize: 3 };
  const xlsm = craftWorkbook({ sheets: cm('<row r="1"><c r="A1" t="s"><v>0</v></c></row>'), sst: ['ok'], mainType: 'application/vnd.ms-excel.sheet.macroEnabled.main+xml', extra: [vba] });
  const m = await R.readXlsx(xlsm, ['communication_matrix']);
  assert.ok(!m.error, m.error);
  assert.equal(m.macros, true, 'macros reported');
  assert.deepEqual(m.sheets.get('communication_matrix').rows, [[{ text: 'ok' }]]);
  const plainWithVba = await R.readXlsx(craftWorkbook({ sheets: cm(''), extra: [vba] }), ['communication_matrix']);
  assert.equal(plainWithVba.macros, true, 'a vbaProject.bin in an .xlsx is reported too');
  await err(craftWorkbook({ mainType: 'application/vnd.ms-excel.sheet.binary.macroEnabled.main' }), /binary workbook/);
  await err(craftZip([{ name: 'xl/workbook.bin', data: 'x' }]), /binary workbook/);
  await err(craftWorkbook({ mainType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml' }), /main part is something else/);
  await err(craftZip([{ name: 'a', data: 'x' }]), /no content types/);
  await err(craftWorkbook({ sheetTarget: () => '../../etc/passwd' }), /no readable part/);
  await err(craftWorkbook({ sheetTarget: () => 'worksheets/none.xml' }), /no readable part/);
  // DOCTYPE in any part read
  await err(craftWorkbook({ sheets: [{ name: 'communication_matrix', xml: `<!DOCTYPE x [<!ENTITY a "b">]><worksheet xmlns="${MAIN}"><sheetData/></worksheet>` }] }), /document type/);
  await err(craftWorkbook({ sheets: cm(''), sst: ['&ext;'] }), /entity other than/);
  // cells
  await err(craftWorkbook({ sheets: cm('<row r="1"><c r="A1" t="s"><v>7</v></c></row>'), sst: ['only one'] }), /refers to a text it does not have/);
  await err(craftWorkbook({ sheets: cm('<row r="1"><c r="A1"><v>abc</v></c></row>') }), /number that is not one/);
  await err(craftWorkbook({ sheets: cm('<row r="2"><c r="A2"/></row><row r="1"><c r="A1"/></row>') }), /out of order/);
  await err(craftWorkbook({ sheets: cm('<row r="1"><c r="B1" t="inlineStr"><is><t>b</t></is></c><c r="A1" t="inlineStr"><is><t>a</t></is></c></row>') }), /out of place/);
  await err(craftWorkbook({ sheets: cm('<row r="1"><c r="A2"/></row>') }), /out of place/);
  await err(craftWorkbook({ sheets: cm('<row r="1"><c r="A1" t="z"><v>1</v></c></row>') }), /unknown cell type/);
  // caps: a lone cell far away allocates nothing and is refused by the caps
  const [farRow, t1] = await (async () => {
    const t = performance.now();
    const r = await R.readXlsx(craftWorkbook({ sheets: cm('<row r="1048576"><c r="XFD1048576" t="inlineStr"><is><t>x</t></is></c></row>') }), ['communication_matrix']);
    return [r, performance.now() - t];
  })();
  assert.match(farRow.error, /more than 5002 rows/);
  assert.ok(t1 < 500, `${t1.toFixed(0)} ms`);
  await err(craftWorkbook({ sheets: cm('<row r="1"><c r="XFD1" t="inlineStr"><is><t>x</t></is></c></row>') }), /more than 64 columns/);
  await err(craftWorkbook({ sheets: cm('<row r="4"><c r="A4" t="inlineStr"><is><t>x</t></is></c></row>') }), /more than 3 rows/, ['communication_matrix'], { maxRows: 3, maxCols: 64 });
  // empty cells past the caps are fine (Excel writes styled empty cells)
  const styledEmpty = await R.readXlsx(craftWorkbook({ sheets: cm('<row r="1"><c r="A1" t="inlineStr"><is><t>a</t></is></c><c r="XFD1" s="0"/></row>') }), ['communication_matrix']);
  assert.deepEqual(styledEmpty.sheets.get('communication_matrix').rows, [[{ text: 'a' }]]);
  // sheets: exact name only; a case variant is reported apart; others are ignored
  const v = await R.readXlsx(craftWorkbook({ sheets: [{ name: 'Communication_Matrix', xml: null }, { name: 'legend', xml: null }] }), ['communication_matrix', 'nat_rules']);
  assert.deepEqual(v.missing, ['communication_matrix', 'nat_rules']);
  assert.deepEqual(Array.from(v.caseVariants), [['communication_matrix', 'Communication_Matrix']]);
  assert.equal(v.sheets.size, 0);
});

// At the caps a full ruleset must fit the reader's own limits (a stored zip did not: ~11 MB). Its time is reported,
// not asserted tightly: on a loaded 2-CPU machine wall time is not the code's (the bound below only catches a hang).
test('the writer\'s workbook passes the reader at the size caps', async (t) => {
  const columns = Array.from({ length: 21 }, (_, i) => ({ header: 'c' + i }));
  const rows = Array.from({ length: 5000 }, (_, r) => columns.map((_, c) => `r${r} c${c} ` + 'x'.repeat(20)));
  const [w, tw] = ms(() => W.xlsxBytes([{ name: 'communication_matrix', columns, rows }]));
  assert.ok(w.bytes, w.error);
  const t0 = performance.now();
  const r = await R.readXlsx(w.bytes, ['communication_matrix']);
  const tr = performance.now() - t0;
  assert.ok(!r.error, r.error);
  assert.equal(r.sheets.get('communication_matrix').rows.length, 5001);
  assert.ok(w.bytes.length < Z.ZIP_CAPS.maxFile, `${w.bytes.length} bytes fit the 8 MiB import cap`);
  t.diagnostic(`5,000 rows × 21 columns (${(w.bytes.length / 1048576).toFixed(2)} MiB): write ${tw.toFixed(0)} ms, read ${tr.toFixed(0)} ms`);
  assert.ok(tw < 60000 && tr < 60000, 'no hang');
});

// ------------------------------------------------------------------ CSV

test('the CSV writer: BOM, comma, CRLF, csvText neutralisation; the parser reads it back exactly', () => {
  const header = ['a', 'b'];
  const rows = HOSTILE.filter((v) => v.indexOf('\ud800') < 0).map((v) => [v, 'x']);
  const text = C.csvFile(header, rows);
  assert.ok(text.startsWith('﻿a,b\r\n'));
  assert.ok(text.endsWith('\r\n'));
  assert.ok(text.includes("'=1+1"), 'a formula start gets its apostrophe');
  const p = C.parseCsv(text, (h) => header.includes(h));
  assert.ok(!p.error, p.error);
  assert.equal(p.separator, ',');
  assert.deepEqual(p.header, header);
  const norm = (v) => v.replace(/\r\n?/g, '\n');
  // a row whose only cell is empty is a blank line: left out, as a spreadsheet does
  const want = rows.map((r) => r.map(norm));
  assert.deepEqual(p.rows, want);
});

test('csvUnneutralise undoes csvText for every text that can round-trip', () => {
  const alphabet = ["'", ';', '=', '+', '-', '@', '\t', '\r', 'a', ' ', '"', ',', '\n'];
  let seed = 7;
  const rnd = (n) => (seed = (seed * 1103515245 + 12345) & 0x7fffffff) % n;
  let checked = 0;
  for (let k = 0; k < 20000; k++) {
    let s = '';
    for (let i = 0, n = rnd(8); i < n; i++) s += alphabet[rnd(alphabet.length)];
    if (!C.csvRoundTrips(s)) continue;
    // through a file: the cell as csvText writes it, read by the parser
    const p = C.parseCsv(C.csvFile(['h1', 'h2'], [[s, 'z']]), (h) => h === 'h1' || h === 'h2');
    const got = p.rows.length ? p.rows[0][0] : '';
    assert.equal(got, s.replace(/\r\n?/g, '\n').replace(/^\r/, '\n'), JSON.stringify(s));
    checked++;
  }
  assert.ok(checked > 5000, `${checked} texts`);
  assert.equal(C.csvRoundTrips("'=x"), false);
  assert.equal(C.csvRoundTrips("a;'-x"), false);
  assert.equal(C.csvUnneutralise(csv.csvText('=x;+y')), '=x;+y');
});

test('the CSV parser: separators from the header, quotes, line breaks, errors with lines, caps', () => {
  const known = (h) => ['s-ip', 'd-ip', 'p-type', 'netatlas-id'].includes(h);
  assert.equal(C.parseCsv('s-ip;d-ip;p-type\r\n1;2;3\r\n', known).separator, ';');
  assert.equal(C.parseCsv('s-ip\td-ip\r\n1\t2\r\n', known).separator, '\t');
  assert.deepEqual(C.parseCsv('﻿s-ip;d-ip\n"a,b";"c"\n', known).rows[0], ['a,b', 'c']);
  assert.match(C.parseCsv('s-ip,d-ip\n"a,b";"c"\n', known).error, /after a closing quote/);
  const q = C.parseCsv('s-ip,d-ip\r\n"line 1\r\nline ""2""",x\r\n\r\nlast,row', known);
  assert.deepEqual(q.rows, [['line 1\nline "2"', 'x'], ['last', 'row']]);
  assert.deepEqual(q.lines, [2, 5], 'the lines in the file, after a cell with a line break and a blank line');
  assert.deepEqual(C.parseCsv('s-ip,d-ip\n=cmd|calc,@x\n', known).rows, [['=cmd|calc', '@x']], 'never evaluated: text');
  assert.match(C.parseCsv('x,y\n1,2', known).error, /not a header/);
  assert.match(C.parseCsv('s-ip,d-ip,x;p-type;netatlas-id\n', known).error, /more than one separator/);
  assert.equal(C.parseCsv('s-ip,d-ip;p-type,netatlas-id\n', known).separator, ',', 'the separator with the most known ids wins');
  const e1 = C.parseCsv('s-ip,d-ip\n"open,x\n', known);
  assert.match(e1.error, /not closed/);
  assert.equal(e1.line, 2);
  assert.match(C.parseCsv('s-ip,d-ip\n"a"b,c\n', known).error, /after a closing quote/);
  assert.match(C.parseCsv('s-ip,d-ip\n' + 'x,'.repeat(70) + '\n', known).error, /more than 64 cells/);
  assert.match(C.parseCsv('s-ip,d-ip\n' + '1,2\n'.repeat(5001), known).error, /more than 5000 rows/);
  assert.match(C.parseCsv('s-ip,d-ip\n' + 'x'.repeat(2 * 1024 * 1024), known).error, /larger than 2 MiB/);
  // linear at the cap: 2 MiB of quoted cells and of one unterminated quote
  const [, t1] = ms(() => C.parseCsv('s-ip,d-ip\n' + '"ab""c",d\n'.repeat(200000), known, { ...C.CSV_LIMITS, maxRows: 1e6 }));
  const [, t2] = ms(() => C.parseCsv('s-ip,d-ip\n"' + 'x'.repeat(2 * 1024 * 1024 - 20), known));
  assert.ok(t1 < 3000 && t2 < 500, `${t1.toFixed(0)} ms, ${t2.toFixed(0)} ms`);
});

// ------------------------------------------------------------------ the id column

test('netatlas-id: id@hash cells, the scope marker, and the id rule of validation', () => {
  const reader = readFileSync(join(root, 'src', 'validation', 'reader.ts'), 'utf8');
  const idRe = /export const ID_RE = (\/.*\/);/.exec(reader)[1];
  const own = /const RULE_ID = (\/.*\/);/.exec(readFileSync(join(root, 'src', 'model', 'sheet-ids.ts'), 'utf8'))[1];
  assert.equal(own, idRe, 'the same id rule as validation/reader.ts');
  const h = I.rowHash('a\u001fb');
  assert.match(h, /^[0-9a-f]{8}$/);
  assert.equal(h, createHash('sha256').update('a\u001fb').digest('hex').slice(0, 8));
  assert.deepEqual(I.parseIdCell(I.idCell('cm-12', h)), { id: 'cm-12', hash: h });
  assert.deepEqual(I.parseIdCell(' CM-12@ABCDEF01 '), { id: 'CM-12', hash: 'abcdef01' });
  assert.deepEqual(I.parseIdCell('  '), { blank: true });
  for (const bad of ['cm-1', 'cm 1@00000000', 'cm-1@0000000', 'cm-1@0000000g', '@00000000', '=1+1@00000000']) assert.ok(I.parseIdCell(bad).error, bad);
  const kinds = ['communication_matrix', 'nat_rules'];
  const full = I.scopeHeader({ scope: 'full', device: 'r1', ruleset: 'nat_rules' });
  assert.equal(full, 'netatlas-id full r1 nat_rules');
  assert.deepEqual(I.parseScopeHeader(full, kinds), { scope: 'full', device: 'r1', ruleset: 'nat_rules' });
  const sel = I.scopeHeader({ scope: 'selection', device: 'fw-1', ruleset: 'communication_matrix', count: 37, total: 412 });
  assert.equal(sel, 'netatlas-id selection fw-1 communication_matrix 37/412');
  assert.deepEqual(I.parseScopeHeader(sel, kinds), { scope: 'selection', device: 'fw-1', ruleset: 'communication_matrix', count: 37, total: 412 });
  assert.deepEqual(I.parseScopeHeader('netatlas-id', kinds), { template: true });
  for (const bad of ['netatlas-id all r1 nat_rules', 'netatlas-id full r1 other', 'netatlas-id full r1', 'netatlas-id selection r1 nat_rules', 'netatlas-id selection r1 nat_rules 5/4', 'netatlas-id full r1 nat_rules extra', 'id full r1 nat_rules']) assert.ok(I.parseScopeHeader(bad, kinds).error, bad);
});

// ------------------------------------------------------------------ the contract adapter

const ROWS = [
  { id: 'cm-1', 's-host': 'web', 's-ip': '10.0.0.0/24', 's-port': 'ANY', 'd-host': 'db', 'd-ip': '10.0.1.5/32', 'd-port': '5432', 'p-type': 'TCP', dir: 'UNI', action: 'ACCEPT', ingress: 'ANY', egress: 'ANY', description: 'web → db\nsecond line', 'filter-group': 'g1', source: 'TICKET-1', Comment: '=not a formula' },
  { id: 'cm-2', 's-host': 'web', 's-ip': '10.0.0.0/24', 's-port': 'ANY', 'd-host': 'db', 'd-ip': '10.0.1.5/32', 'd-port': '5432', 'p-type': 'TCP', dir: 'UNI', action: 'ACCEPT', ingress: 'ANY', egress: 'ANY', description: 'web → db\nsecond line', 'filter-group': 'g1', source: 'TICKET-1', Comment: '=not a formula' },
  { id: 'cm-7', 's-host': 'mon', 's-ip': 'ANY', 's-port': 'ANY', 'd-host': 'all', 'd-ip': '10.0.0.0/8', 'd-port': '80,443', 'p-type': 'TCP', dir: 'BI', action: 'DENY_LOG', ingress: 'ANY', egress: 'ANY', description: 'list', 'filter-group': 'g1', source: 's', bandwith: '1.5', 'max-latency': '20' },
];

test('a ruleset exports to CSV and XLSX and imports back to the same rows, ids and baselines', async () => {
  const e = { kind: 'communication_matrix', device: 'fw-1', rows: ROWS };
  const t = S.rulesetTable(e);
  assert.deepEqual(t.header, RS.columnIds('communication_matrix').concat(['netatlas-id full fw-1 communication_matrix']));
  assert.equal(t.rows[0][t.rows[0].length - 1], `cm-1@${I.rowHash(RS.rowCanonical('communication_matrix', ROWS[0]))}`);
  assert.equal(t.rows[0].slice(-1)[0].split('@')[1], t.rows[1].slice(-1)[0].split('@')[1], 'duplicate-looking rows: the same baseline, distinct ids');
  const check = (tbl) => {
    assert.ok(!tbl.error, tbl.error);
    assert.deepEqual(tbl.scope, { scope: 'full', device: 'fw-1', ruleset: 'communication_matrix' });
    assert.deepEqual(tbl.rows.map((r) => r.row), ROWS);
    tbl.rows.forEach((r, k) => {
      assert.equal(r.id.id, ROWS[k].id);
      assert.equal(r.id.hash, I.rowHash(RS.rowCanonical('communication_matrix', ROWS[k])), 'the baseline matches the row');
      assert.deepEqual(r.problems.filter((p) => p.severity === 'error'), [], JSON.stringify(r.problems));
    });
  };
  const c = S.rulesetCsv(e);
  assert.deepEqual(c.notRoundTripping, []);
  check(S.importRulesetCsv('communication_matrix', c.text));
  for (const vbaSource of [undefined, VBA_STUB]) {
    const x = S.rulesetXlsx(e, vbaSource === undefined ? {} : { vbaSource });
    assert.ok(x.bytes, x.error);
    const imp = await S.importRulesetXlsx(x.bytes);
    assert.ok(!imp.error, imp.error);
    assert.equal(imp.macros, vbaSource !== undefined, 'the .xlsm says it holds macros (never read)');
    assert.deepEqual(imp.tables.map((t) => t.kind), ['communication_matrix']);
    assert.deepEqual(imp.missing, ['nat_rules']);
    check(imp.tables[0]);
    // the Legend sheet and the header notes come from the contract's texts
    const dir = Z.readZipDirectory(x.bytes);
    const legend = dec.decode((await Z.readZipPart(dir, 'xl/worksheets/sheet3.xml')).data);
    for (const col of RS.CM_COLUMNS) assert.ok(legend.includes(W.ooxmlText(col.legend.meaning)), col.id);
    const notes = dec.decode((await Z.readZipPart(dir, 'xl/comments1.xml')).data);
    assert.ok(notes.includes(W.ooxmlText(S.legendNote(RS.columnOf('communication_matrix', 'action')))));
    assert.ok(notes.includes(W.ooxmlText(S.ID_NOTE)), 'the id column says: filled by NetAtlas, leave blank for new rows');
  }
  // an empty ruleset: a Table with one empty row, which imports as no rows
  const empty = await S.importRulesetXlsx(S.rulesetXlsx({ kind: 'nat_rules', device: 'fw-1', rows: [] }).bytes);
  assert.deepEqual(empty.tables[0].rows, []);
  assert.deepEqual(empty.tables[0].scope, { scope: 'full', device: 'fw-1', ruleset: 'nat_rules' });
  // a selection
  const sel = S.rulesetTable({ ...e, rows: ROWS.slice(0, 1), selectionOf: 3 });
  assert.equal(sel.header.slice(-1)[0], 'netatlas-id selection fw-1 communication_matrix 1/3');
  assert.match(S.rulesetTable({ ...e, rows: [{ 's-ip': 'ANY' }] }).error, /has no id/);
});

test('the read-only connection column: exported before the id, never imported, whatever its cells hold', async () => {
  const plain = { kind: 'communication_matrix', device: 'fw-1', rows: ROWS };
  const e = { ...plain, connections: new Map([['cm-1', 'modelled: web-db'], ['cm-2', 'automatic: from web › Logging'], ['cm-99', 'x']]) };
  const t = S.rulesetTable(e);
  assert.deepEqual(t.header.slice(-2), ['connection', 'netatlas-id full fw-1 communication_matrix']);
  assert.deepEqual(t.rows.map((r) => r[r.length - 2]), ['modelled: web-db', 'automatic: from web › Logging', '']);
  // the baselines are those of a file without the column
  assert.deepEqual(t.rows.map((r) => r[r.length - 1]), S.rulesetTable(plain).rows.map((r) => r[r.length - 1]));
  const same = (tbl) => {
    assert.ok(!tbl.error, tbl.error);
    assert.deepEqual(tbl.rows.map((r) => r.row), ROWS);
    assert.ok(tbl.rows.every((r) => r.id.hash && !r.problems.some((p) => p.column === 'connection' || p.severity === 'error')));
  };
  const text = S.rulesetCsv(e).text;
  same(S.importRulesetCsv('communication_matrix', text));
  same(S.importRulesetCsv('communication_matrix', text.replace('modelled: web-db', '=cmd()')));
  for (const vbaSource of [undefined, VBA_STUB]) {
    const imp = await S.importRulesetXlsx(S.rulesetXlsx(e, vbaSource === undefined ? {} : { vbaSource }).bytes);
    assert.ok(!imp.error, imp.error);
    same(imp.tables[0]);
  }
  // a row that holds nothing but a connection is a blank one
  const cols = t.header.length;
  const blank = S.importRulesetCsv('communication_matrix', text.trimEnd() + '\r\n' + Array.from({ length: cols }, (_, k) => (k === cols - 2 ? 'left over' : '')).join(',') + '\r\n');
  same(blank);
  assert.equal(blank.blank, 1);
  // NAT rules have no such column
  assert.ok(!S.rulesetTable({ kind: 'nat_rules', device: 'fw-1', rows: [], connections: new Map() }).header.includes('connection'));
  assert.ok(S.importRulesetCsv('nat_rules', RS.columnIds('nat_rules').concat(['connection']).join(',') + '\r\n').error);
});

test('an import maps variant headers, reports cell problems with places, and refuses bad headers', async () => {
  const ids = RS.columnIds('communication_matrix');
  const header = ids.map((h) => (h === 'bandwith' ? 'Bandwidth' : h === 'max-latency' ? 'max_latency' : h));
  const row = ids.map((h) => ROWS[2][h] || '');
  const t = S.importRulesetCsv('communication_matrix', [header, row].map((r) => r.join(',').replace('80,443', '"80,443"')).join('\n'));
  assert.ok(!t.error, t.error);
  assert.deepEqual(t.mapped, ['Bandwidth → bandwith', 'max_latency → max-latency']);
  assert.equal(t.scope, null, 'no id column: the original template');
  assert.equal(t.rows[0].row['bandwith'], '1.5');
  assert.equal(t.rows[0].id, null);
  // grammar problems come from the contract (rowProblems)
  const bad = S.importRulesetCsv('communication_matrix', [ids.join(','), ids.map((h) => (h === 'd-port' ? '-1' : h === 's-ip' ? '10.0.0.1' : ROWS[0][h] || '')).join(',')].join('\n'));
  const cols = bad.rows[0].problems.filter((p) => p.severity === 'error').map((p) => p.column);
  assert.ok(cols.includes('d-port') && cols.includes('s-ip'), JSON.stringify(cols));
  // headers
  assert.match(S.importRulesetCsv('communication_matrix', ids.filter((h) => h !== 'Comment').join(',') + '\n').error, /lacks the column Comment/);
  assert.match(S.importRulesetCsv('communication_matrix', ids.concat(['s-ip']).join(',') + '\n').error, /appears twice/);
  assert.match(S.importRulesetCsv('communication_matrix', ids.map((h) => (h === 'Comment' ? 'comment' : h)).join(',') + '\n').error, /must be written "Comment"/);
  // (R2-6: the ruleset by its name, never its YAML key, and what to do)
  const extra = S.importRulesetCsv('communication_matrix', ids.concat(['extra']).join(',') + '\n').error;
  assert.match(extra, /^The column "extra" is not a column of the communication matrix: rename it to one of its columns, or delete it\. For row ids use "netatlas-id" \(Export fills it\) or "id"\.$/);
  assert.doesNotMatch(extra, /communication_matrix/);
  assert.match(S.importRulesetCsv('communication_matrix', ids.concat(['netatlas-id full r1 nat_rules']).join(',') + '\n').error, /^The file holds the NAT rules, not the communication matrix\.$/);
  // an id of the wrong kind, a malformed id cell
  const idRow = (cell) => S.importRulesetCsv('communication_matrix', [ids.concat(['netatlas-id full r1 communication_matrix']).join(','), ids.map((h) => ROWS[0][h] || '').map((v) => `"${v.replace(/"/g, '""')}"`).concat([cell]).join(',')].join('\n')).rows[0];
  assert.ok(idRow('nat-1@00000000').problems.some((p) => p.column === 'netatlas-id'));
  assert.ok(idRow('cm-1').problems.some((p) => p.column === 'netatlas-id'));
  assert.deepEqual(idRow('').id, { blank: true }, 'a new row');
  // XLSX: a formula and a date in contract columns are errors with their cell
  const sheet = `<worksheet xmlns="${MAIN}"><sheetData><row r="1">${ids.map((h, i) => `<c r="${W.colName(i)}1" t="inlineStr"><is><t>${h}</t></is></c>`).join('')}</row><row r="2"><c r="A2" t="inlineStr"><is><t>web</t></is></c><c r="B2"><f>A1</f><v>0</v></c><c r="F2" s="1"><v>443</v></c><c r="G2"><v>443</v></c></row></sheetData></worksheet>`;
  const styles = `<styleSheet xmlns="${MAIN}"><cellXfs count="2"><xf numFmtId="0"/><xf numFmtId="14"/></cellXfs></styleSheet>`;
  const r = await S.importRulesetXlsx(craftWorkbook({ sheets: [{ name: 'communication_matrix', xml: sheet }], styles }), ['communication_matrix']);
  assert.ok(!r.error, r.error);
  const probs = r.tables[0].rows[0].problems.filter((p) => p.severity === 'error');
  assert.ok(probs.some((p) => p.column === 's-ip' && /B2 holds a formula/.test(p.message)), JSON.stringify(probs));
  assert.ok(probs.some((p) => p.column === 'd-port' && /F2 holds a date/.test(p.message)), JSON.stringify(probs));
  assert.equal(r.tables[0].rows[0].row['p-type'], '443', 'a typed number is text; the contract then refuses it as a p-type');
  assert.ok(probs.some((p) => p.column === 'p-type'));
});

// ------------------------------------------------------------------ against the merged model (PR 1): export a device, plan an import

const IP = load('model/ruleset-import-plan.js');
const D = load('editor/document.js');
const { model: modelOf, example } = await import('./helpers.mjs');

test('a device of a public example exports from Device.commMatrix / natRules and imports back unchanged', async () => {
  const m = modelOf(example('dmz-services.yaml'));
  const fw = m.devices.find((d) => d.id === 'fw');
  for (const kind of ['communication_matrix', 'nat_rules']) {
    const e = S.rulesetExportOf(fw, kind);
    assert.ok(!e.error, e.error);
    const rows = kind === 'communication_matrix' ? fw.commMatrix : fw.natRules;
    assert.ok(rows.length > 0);
    assert.deepEqual(e.rows, rows);
    const csvBack = S.importRulesetCsv(kind, S.rulesetCsv(e).text);
    const plan = IP.planRulesetImport('fw', rows, csvBack);
    assert.equal(plan.counts.unchanged, rows.length, JSON.stringify(plan.counts));
    assert.ok(plan.applicable);
    assert.equal(plan.counts.missing, 0);
    assert.equal(plan.reordered, false);
  }
  for (const kind of ['communication_matrix', 'nat_rules']) {
    const imp = await S.importRulesetXlsx(S.rulesetXlsx(S.rulesetExportOf(fw, kind), { vbaSource: VBA_STUB }).bytes);
    const t = imp.tables[0];
    assert.equal(t.kind, kind);
    const plan = IP.planRulesetImport('fw', kind === 'communication_matrix' ? fw.commMatrix : fw.natRules, t);
    assert.equal(plan.counts.unchanged, t.rows.length);
  }
  // a selection
  const sel = S.rulesetExportOf(fw, 'communication_matrix', [fw.commMatrix[1].id]);
  assert.equal(sel.rows.length, 1);
  assert.equal(sel.selectionOf, fw.commMatrix.length);
  assert.equal(S.rulesetTable(sel).header.slice(-1)[0], `netatlas-id selection fw communication_matrix 1/${fw.commMatrix.length}`);
  // a duplicate id blocks the export
  assert.match(S.rulesetTable({ kind: 'communication_matrix', device: 'fw', rows: [fw.commMatrix[0], fw.commMatrix[0]] }).error, /used twice/);
});

test('the import plan: unchanged, cosmetic, changed, stale, unknown, duplicate, new, matched by key without ids, invalid, missing, reordered, selection', () => {
  const kind = 'communication_matrix';
  const cur = ROWS.map((r) => ({ ...r }));
  const exp = S.rulesetTable({ kind, device: 'fw-1', rows: cur });
  const ids = (r) => r[r.length - 1];
  // the file: row 1 cosmetic (lower case), row 2 edited, row 3 kept; plus a new row, a copied row 3, and an unknown id
  const file = [
    exp.rows[0].map((v, c) => (exp.header[c] === 'p-type' ? 'tcp' : v)),
    exp.rows[1].map((v, c) => (exp.header[c] === 'd-port' ? '5433' : v)),
    exp.rows[2],
  ];
  const tableOf = (rows, header = exp.header) => S.importRulesetCsv(kind, C.csvFile(header, rows));
  let p = IP.planRulesetImport('fw-1', cur, tableOf(file));
  assert.deepEqual(p.entries.map((e) => e.kind), ['cosmetic', 'changed', 'unchanged']);
  assert.deepEqual(p.entries.map((e) => e.by), ['id', 'id', 'id']);
  assert.deepEqual(p.entries[0].diffs, [{ column: 'p-type', before: 'TCP', after: 'tcp', cosmetic: true }]);
  assert.deepEqual(p.entries[1].diffs, [{ column: 'd-port', before: '5432', after: '5433', cosmetic: false }]);
  assert.ok(p.applicable);
  // stale: the model's cm-2 changed after the export, and the file changes it too
  const moved = cur.map((r) => (r.id === 'cm-2' ? { ...r, description: 'changed in the model' } : r));
  p = IP.planRulesetImport('fw-1', moved, tableOf(file));
  assert.equal(p.entries[1].kind, 'conflict');
  assert.equal(p.entries[1].reason, 'stale');
  assert.equal(p.applicable, true, 'a conflict waits for a choice; it never blocks the other rows');
  assert.ok(!IP.bulkChoices(p, 'apply-all').rows.has(1), 'Apply all never takes a conflict');
  // the model changed, the file did not touch that row: the file's old text is a stale conflict too (never overwrites silently)
  p = IP.planRulesetImport('fw-1', moved, tableOf(exp.rows));
  assert.deepEqual(p.entries.map((e) => e.reason || e.kind), ['unchanged', 'stale', 'unchanged']);
  // new, copied and unknown rows
  const blank = exp.rows[2].slice(0, -1).concat(['']);
  const unknown = exp.rows[2].slice(0, -1).concat([ids(exp.rows[2]).replace('cm-7', 'cm-99')]);
  p = IP.planRulesetImport('fw-1', cur, tableOf([exp.rows[0], exp.rows[2], exp.rows[2], blank, unknown]));
  // the blank-id copy of cm-7 matches cm-7 by its key (the copies with its id are conflicts and take no row)
  assert.deepEqual(p.entries.map((e) => e.reason || e.kind), ['unchanged', 'duplicate-id', 'duplicate-id', 'unchanged', 'unknown-id', 'missing']);
  assert.equal(p.entries[3].by, 'key');
  assert.equal(p.entries[3].id, 'cm-7');
  assert.deepEqual(p.entries.filter((e) => e.kind === 'missing').map((e) => e.id), ['cm-2'], 'a full file without cm-2: listed, never deleted by default');
  assert.ok(!IP.bulkChoices(p, 'apply-all').rows.has(5));
  // reordered
  p = IP.planRulesetImport('fw-1', cur, tableOf([exp.rows[2], exp.rows[0], exp.rows[1]]));
  assert.equal(p.reordered, true);
  assert.equal(p.counts.unchanged, 3);
  // invalid rows block
  p = IP.planRulesetImport('fw-1', cur, tableOf([exp.rows[0].map((v, c) => (exp.header[c] === 'd-port' ? '-1' : v))]));
  assert.equal(p.entries[0].kind, 'invalid');
  assert.equal(p.applicable, false);
  // a file without the id column (the original template): matched by the rules' keys, never by host names
  const tmpl = S.importRulesetCsv(kind, C.csvFile(exp.header.slice(0, -1), exp.rows.map((r) => r.slice(0, -1))));
  p = IP.planRulesetImport('fw-1', cur, tmpl);
  // cm-1 and cm-2 are the same rule twice: without ids nothing pairs them (ambiguous, either could be meant); cm-7 is unique
  assert.deepEqual(p.entries.map((e) => [e.kind, e.by, e.id]), [['ambiguous', undefined, undefined], ['ambiguous', undefined, undefined], ['unchanged', 'key', 'cm-7']]);
  assert.deepEqual(p.entries[0].candidates, [0, 1]);
  assert.equal(p.counts.missing, 0, 'the candidates of an ambiguous row are not "not in the file"');
  assert.equal(p.scope, 'none');
  // a selection: an update only, nothing missing; another device's file: conflicts
  const sel = S.rulesetTable({ kind, device: 'fw-1', rows: cur.slice(0, 1), selectionOf: 3 });
  p = IP.planRulesetImport('fw-1', cur, tableOf(sel.rows, sel.header));
  assert.equal(p.scope, 'selection');
  assert.equal(p.counts.missing, 0);
  p = IP.planRulesetImport('fw-2', cur, tableOf(exp.rows));
  assert.deepEqual(p.entries.map((e) => e.reason), ['wrong-device', 'wrong-device', 'wrong-device']);
});

test('ids for appended rows come from the model (ModelDoc.rulesetIds, nextIds), not from the file', () => {
  const r = D.ModelDoc.fromText(example('dmz-services.yaml'), 'dmz-services.yaml', 'example');
  assert.ok(r.doc, JSON.stringify(r.errors));
  const ids = r.doc.rulesetIds();
  // every row's id of the file, and no other (the example has 6: its TCP and UDP rows are one)
  const written = Array.from(example('dmz-services.yaml').matchAll(/^\s*- (?:\{)?id: ((?:cm|nat)-\d+)\b/gm), (x) => x[1]);
  assert.ok(written.length > 4);
  assert.deepEqual(ids.slice().sort(), written.sort());
  const next = RS.nextIds('communication_matrix', ids, 2);
  const max = Math.max(...ids.filter((x) => x.startsWith('cm-')).map((x) => Number(x.slice(3))));
  assert.deepEqual(next, [`cm-${max + 1}`, `cm-${max + 2}`]);
});

// ------------------------------------------------------------------ the VBA project (.xlsm)

/** A small Compound File reader (MS-CFB v3) for the tests: every stream by its path ("VBA/dir"). */
function readCfb(b) {
  const dv = new DataView(b.buffer, b.byteOffset, b.byteLength);
  assert.deepEqual(Array.from(b.subarray(0, 8)), [0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]);
  assert.equal(dv.getUint16(26, true), 3, 'version 3');
  assert.equal(dv.getUint16(30, true), 9, '512-byte sectors');
  const fatCount = dv.getUint32(44, true);
  const fat = [];
  for (let i = 0; i < fatCount; i++) {
    const s = dv.getUint32(76 + i * 4, true);
    for (let k = 0; k < 128; k++) fat.push(dv.getUint32(512 + s * 512 + k * 4, true));
  }
  const chain = (start) => {
    const out = [];
    const seen = new Set();
    for (let s = start; s !== 0xfffffffe; s = fat[s]) {
      assert.ok(!seen.has(s) && s < fat.length, 'a FAT chain without loops');
      seen.add(s);
      out.push(s);
    }
    return out;
  };
  const read = (start, size) => {
    const out = new Uint8Array(chain(start).length * 512);
    chain(start).forEach((s, i) => out.set(b.subarray(512 + s * 512, 1024 + s * 512), i * 512));
    return out.subarray(0, size);
  };
  const dirBytes = read(dv.getUint32(48, true), Infinity);
  const ent = [];
  for (let o = 0; o + 128 <= dirBytes.length; o += 128) {
    const d = new DataView(dirBytes.buffer, dirBytes.byteOffset + o, 128);
    const nl = d.getUint16(64, true);
    let name = '';
    for (let k = 0; k < nl / 2 - 1; k++) name += String.fromCharCode(d.getUint16(k * 2, true));
    ent.push({ name, type: dirBytes[o + 66], left: d.getUint32(68, true), right: d.getUint32(72, true), child: d.getUint32(76, true), start: d.getUint32(116, true), size: d.getUint32(120, true) });
  }
  const root = ent[0];
  assert.equal(root.name, 'Root Entry');
  const miniStream = root.size ? read(root.start, root.size) : new Uint8Array(0);
  const miniFat = [];
  if (dv.getUint32(64, true)) {
    const mf = read(dv.getUint32(60, true), dv.getUint32(64, true) * 512);
    for (let k = 0; k < mf.length; k += 4) miniFat.push(new DataView(mf.buffer, mf.byteOffset + k, 4).getUint32(0, true));
  }
  const readMini = (start, size) => {
    const out = [];
    for (let s = start; s !== 0xfffffffe; s = miniFat[s]) out.push(...miniStream.subarray(s * 64, s * 64 + 64));
    return new Uint8Array(out.slice(0, size));
  };
  const streams = new Map();
  const walk = (id, prefix) => {
    if (id === 0xffffffff) return;
    const e = ent[id];
    walk(e.left, prefix);
    walk(e.right, prefix);
    if (e.type === 2) streams.set(prefix + e.name, e.size < 4096 ? readMini(e.start, e.size) : read(e.start, e.size));
    else if (e.type === 1) walk(e.child, prefix + e.name + '/');
  };
  walk(root.child, '');
  return streams;
}

/** The records of a decompressed VBA/dir stream: [id, bytes] (PROJECTVERSION's 6 data bytes under a size of 4). */
function dirRecords(d) {
  const out = [];
  const dv = new DataView(d.buffer, d.byteOffset, d.byteLength);
  for (let p = 0; p < d.length; ) {
    const id = dv.getUint16(p, true);
    const size = id === 0x0009 ? 6 : dv.getUint32(p + 2, true);
    out.push([id, d.subarray(p + 6, p + 6 + size)]);
    p += 6 + size;
  }
  return out;
}

test('MS-OVBA compression: the specification\'s example, round trips, raw chunks', () => {
  const hex = (a) => Array.from(a, (b) => b.toString(16).padStart(2, '0').toUpperCase()).join(' ');
  // MS-OVBA 3.2.1 "No compression example"
  assert.equal(hex(V.ovbaCompress(enc.encode('abcdefghijklmnopqrstuv.'))), '01 19 B0 00 61 62 63 64 65 66 67 68 00 69 6A 6B 6C 6D 6E 6F 70 00 71 72 73 74 75 76 2E');
  let seed = 3;
  const rnd = () => (seed = (seed * 1103515245 + 12345) & 0x7fffffff) & 255;
  const inputs = [
    '#aaabcdefaaaaghijaaaaaklaaamnopqaaaaaaaaaaaarstuvwxyzaaa',
    '',
    'a'.repeat(10000),
    VBA_STUB.repeat(200),
    Array.from({ length: 9000 }, rnd).map((x) => String.fromCharCode(x)).join(''),
  ];
  for (const s of inputs) {
    const data = Uint8Array.from(s, (c) => c.charCodeAt(0));
    const c = V.ovbaCompress(data);
    assert.deepEqual(V.ovbaDecompress(c), data, `${s.length} bytes`);
  }
  const random = new Uint8Array(4096 * 2 + 7).map(rnd);
  assert.deepEqual(V.ovbaDecompress(V.ovbaCompress(random)), random, 'incompressible chunks are written raw');
  // the data "encryption" of the PROJECT stream round-trips and is fixed for the same input
  for (const d of [new Uint8Array(4), new Uint8Array(1), new Uint8Array([0xff])]) {
    const e = V.ovbaEncrypt(d);
    assert.match(e, /^[0-9A-F]+$/);
    assert.deepEqual(V.ovbaDecrypt(e), d);
    assert.equal(V.ovbaEncrypt(d), e);
  }
});

test('vbaProject.bin: a Compound File with the dir, project and module streams, deterministic', () => {
  const modules = [
    { name: 'ThisWorkbook', type: 'document', source: V.documentModuleSource('ThisWorkbook', 'workbook', '') },
    { name: 'NetAtlasSheet', type: 'document', source: V.documentModuleSource('NetAtlasSheet', 'sheet', S.SHEET_MODULE_CODE) },
    { name: 'NetAtlasChecks', type: 'standard', source: VBA_STUB + "' padding\r\n".repeat(600) },
  ];
  const bin = V.vbaProjectBin(modules);
  assert.deepEqual(V.vbaProjectBin(modules), bin, 'the same bytes twice');
  const st = readCfb(bin);
  assert.deepEqual(Array.from(st.keys()).sort(), ['PROJECT', 'PROJECTwm', 'VBA/NetAtlasChecks', 'VBA/NetAtlasSheet', 'VBA/ThisWorkbook', 'VBA/_VBA_PROJECT', 'VBA/dir'].sort());
  assert.ok(st.get('VBA/NetAtlasChecks').length >= 0);
  assert.deepEqual(Array.from(st.get('VBA/_VBA_PROJECT')), [0xcc, 0x61, 0xff, 0xff, 0, 0, 0], 'version 0xFFFF: Office compiles the source');
  for (const m of modules) assert.equal(dec.decode(V.ovbaDecompress(st.get('VBA/' + m.name))), m.source, m.name);
  const recs = dirRecords(V.ovbaDecompress(st.get('VBA/dir')));
  const ids = recs.map((r) => r[0]);
  assert.equal(ids[ids.length - 1], 0x0010, 'the dir stream ends with its terminator');
  assert.equal(dec.decode(recs.find((r) => r[0] === 0x0004)[1]), 'VBAProject');
  assert.equal(new DataView(recs.find((r) => r[0] === 0x000f)[1].buffer, recs.find((r) => r[0] === 0x000f)[1].byteOffset).getUint16(0, true), 3);
  assert.deepEqual(recs.filter((r) => r[0] === 0x0019).map((r) => dec.decode(r[1])), ['ThisWorkbook', 'NetAtlasSheet', 'NetAtlasChecks']);
  assert.deepEqual(recs.filter((r) => r[0] === 0x0021 || r[0] === 0x0022).map((r) => r[0]), [0x22, 0x22, 0x21], 'two document modules, one standard');
  assert.equal(recs.filter((r) => r[0] === 0x0031).every((r) => new DataView(r[1].buffer, r[1].byteOffset).getUint32(0, true) === 0), true, 'source at offset 0');
  const project = dec.decode(st.get('PROJECT'));
  assert.match(project, /^ID="\{4E657441-746C-6173-2D52-756C65736574\}"\r\nDocument=ThisWorkbook\/&H00000000\r\nDocument=NetAtlasSheet\/&H00000000\r\nModule=NetAtlasChecks\r\nName="VBAProject"\r\n/);
  const field = (k) => new RegExp(`${k}="([0-9A-F]+)"`).exec(project)[1];
  assert.deepEqual(Array.from(V.ovbaDecrypt(field('CMG'))), [0, 0, 0, 0], 'not protected');
  assert.deepEqual(Array.from(V.ovbaDecrypt(field('DPB'))), [0], 'no password');
  assert.deepEqual(Array.from(V.ovbaDecrypt(field('GC'))), [0xff], 'visible');
  // refusals: code is ASCII and names are VBA names; model text never gets here, but the guard holds anyway
  assert.throws(() => V.vbaProjectBin([{ name: 'M', type: 'standard', source: "MsgBox \"Grüße\"" }]), /not plain ASCII/);
  assert.throws(() => V.vbaProjectBin([{ name: 'M', type: 'standard', source: 'x\u0000' }]), /not plain ASCII/);
  for (const name of ['1abc', 'a-b', 'x'.repeat(32), '']) assert.throws(() => V.vbaProjectBin([{ name, type: 'standard', source: '' }]), /cannot be a VBA module name/);
  assert.throws(() => V.vbaProjectBin([{ name: 'A', type: 'standard', source: '' }, { name: 'a', type: 'standard', source: '' }]), /cannot be a VBA module name/);
});

test('the ruleset workbook: Table, Defines with named lists, Legend, warnings, notes; .xlsm with its VBA project', async () => {
  const e = { kind: 'communication_matrix', device: 'fw-1', rows: ROWS };
  const plain = S.rulesetXlsx(e);
  const macro = S.rulesetXlsx(e, { vbaSource: VBA_STUB });
  assert.ok(plain.bytes && macro.bytes, plain.error || macro.error);
  assert.deepEqual(S.rulesetXlsx(e, { vbaSource: VBA_STUB }).bytes, macro.bytes, 'deterministic, macros included');
  const parts = async (bytes) => {
    const dir = Z.readZipDirectory(bytes);
    const out = new Map();
    for (const n of dir.entries.keys()) out.set(n, n.endsWith('.bin') ? (await Z.readZipPart(dir, n)).data : dec.decode((await Z.readZipPart(dir, n)).data));
    return out;
  };
  const p = await parts(plain.bytes);
  const m = await parts(macro.bytes);
  for (const [n, v] of p) if (typeof v === 'string' && !n.endsWith('.vml')) X.readXml(v, { open() {}, close() {}, text() {} });
  // sheets: the ruleset, Defines, Legend
  const wb = p.get('xl/workbook.xml');
  assert.deepEqual(Array.from(wb.matchAll(/<sheet name="([^"]+)"/g), (x) => x[1]), ['communication_matrix', 'Defines', 'Legend']);
  // the Table over the header (row 2, below the band) and the data, in the NetAtlas style, its columns the headers in the groups' order
  const table = p.get('xl/tables/table1.xml');
  const last = W.colName(RS.CM_COLUMNS.length);
  const SC = S.sheetColumns('communication_matrix');
  const DR = S.SHEET_ROWS.data;
  assert.deepEqual(S.SHEET_ROWS, { band: 1, header: 2, data: 3 });
  assert.match(table, new RegExp(`<table [^>]*name="NetAtlasRules" displayName="NetAtlasRules" ref="A2:${last}5"[^>]*><autoFilter ref="A2:${last}5"/>`));
  assert.deepEqual(Array.from(table.matchAll(/<tableColumn id="\d+" name="([^"]+)"/g), (x) => x[1]), G.groupedColumns('communication_matrix').concat(['netatlas-id full fw-1 communication_matrix']));
  assert.match(table, /<tableStyleInfo name="NetAtlas" [^>]*showRowStripes="1"/);
  const sheet = p.get('xl/worksheets/sheet1.xml');
  assert.ok(!/<autoFilter/.test(sheet), 'the Table filters, not the sheet');
  assert.ok(!/ s="[357]"/.test(sheet), 'no zebra fill on Table cells: the Table bands them (also after sorting)');
  assert.match(sheet, /<tableParts count="1"><tablePart r:id="rId3"\/><\/tableParts><\/worksheet>$/);
  assert.match(p.get('xl/styles.xml'), /<tableStyle name="NetAtlas" pivot="0" count="3"><tableStyleElement type="wholeTable" dxfId="0"\/><tableStyleElement type="headerRow" dxfId="1"\/><tableStyleElement type="firstRowStripe" dxfId="2"\/>/);
  assert.match(p.get('xl/styles.xml'), new RegExp(`<dxf><font><color rgb="${L.argb(L.SHEET_TOKENS.warn)}"/></font><fill><patternFill patternType="solid"><bgColor rgb="${L.argb(L.SHEET_TOKENS['an-soft'])}"/>`));
  // dropdowns from Defines through defined names
  const enums = RS.CM_COLUMNS.filter((c) => c.kind === 'enum');
  for (const [i, c] of enums.entries()) {
    const nm = S.definesName(c.id);
    assert.match(wb, new RegExp(`<definedName name="${nm}">Defines!\\$${W.colName(i)}\\$2:\\$${W.colName(i)}\\$${c.values.length + 1}</definedName>`));
    const col = W.colName(SC.indexOf(c));
    assert.match(sheet, new RegExp(`<dataValidation type="list"[^>]* sqref="${col}3:${col}5002"><formula1>${nm}</formula1>`));
  }
  const defines = p.get('xl/worksheets/sheet2.xml');
  assert.match(defines, /<sheetProtection sheet="1"/);
  for (const c of enums) for (const v of c.values) assert.ok(defines.includes(`<t xml:space="preserve">${v}</t>`), `${c.id} ${v}`);
  // warnings: fixed formulas, each over its column's rows, with the warning format
  const cf = Array.from(sheet.matchAll(/<conditionalFormatting sqref="([A-Z]+)3:\1(\d+)"><cfRule type="expression" dxfId="3" priority="(\d+)"><formula>([^<]+)<\/formula>/g));
  assert.ok(cf.length >= RS.CM_COLUMNS.length, `${cf.length} warnings`);
  assert.deepEqual(cf.map((x) => Number(x[3])), cf.map((_, i) => i + 1), 'distinct priorities');
  const formulas = cf.map((x) => x[4].replace(/&quot;/g, '"').replace(/&gt;/g, '>').replace(/&lt;/g, '<'));
  const pt = W.colName(SC.findIndex((c) => c.id === 'p-type'));
  assert.ok(formulas.includes(`AND(LEN(TRIM(${pt}${DR}))>0,COUNTIF(NA_p_type,TRIM(${pt}${DR}))=0)`), 'an enum not in Defines');
  const sip = W.colName(SC.findIndex((c) => c.id === 's-ip'));
  assert.ok(formulas.includes(`AND(COUNTA($A${DR}:$${W.colName(RS.CM_COLUMNS.length - 1)}${DR})>0,LEN(TRIM(${sip}${DR}))=0)`), 'a required field left empty on a used row');
  const pot = W.colName(SC.findIndex((c) => c.id === 'p-option-type'));
  assert.ok(formulas.includes(`AND(LEN(TRIM(${pot}${DR}))>0,NOT(OR(UPPER(TRIM($${pt}${DR}))="ICMP",UPPER(TRIM($${pt}${DR}))="IPV6")))`), 'an option on a protocol other than ICMP and IPV6');
  const pr = W.colName(SC.findIndex((c) => c.id === 'priority'));
  assert.ok(!formulas.some((f) => f.startsWith(`AND(COUNTA`) && f.includes(`LEN(TRIM(${pr}${DR}))=0`)), 'priority may stay empty');
  for (const f of formulas) assert.ok(!/[\u0080-￿]/.test(f) && !ROWS.some((r) => Object.values(r).some((v) => v.length > 3 && f.includes(v))), 'no model text in a formula');
  // the nat_rules warnings: ports only for DNAT, an SNAT's nat-ip may stay empty
  const natF = S.sheetWarnings('nat_rules', 5001).map((w) => w.formula);
  const nt = W.colName(S.sheetColumns('nat_rules').findIndex((c) => c.id === 'nat-type'));
  assert.ok(natF.some((f) => f.includes(`NOT(UPPER(TRIM($${nt}${DR}))="SNAT")`)));
  // notes, the Legend sheet with examples, the id column's note
  const legend = p.get('xl/worksheets/sheet3.xml');
  for (const c of RS.CM_COLUMNS) assert.ok(legend.includes(W.ooxmlText(RS.LEGEND_EXAMPLES.communication_matrix[c.id])), `example of ${c.id}`);
  assert.ok(legend.includes(W.ooxmlText(S.ID_NOTE)));
  assert.match(legend, /<sheetProtection sheet="1"/);
  // .xlsx: no macro anywhere; .xlsm: the macro-enabled type, the project part, the code names
  assert.ok(!Array.from(p.keys()).some((n) => /vba/i.test(n)));
  assert.match(p.get('[Content_Types].xml'), /sheet\.main\+xml/);
  assert.match(m.get('[Content_Types].xml'), /<Default Extension="bin" ContentType="application\/vnd\.ms-office\.vbaProject"\/>.*<Override PartName="\/xl\/workbook\.xml" ContentType="application\/vnd\.ms-excel\.sheet\.macroEnabled\.main\+xml"\/>/);
  assert.match(m.get('xl/_rels/workbook.xml.rels'), /Type="http:\/\/schemas\.microsoft\.com\/office\/2006\/relationships\/vbaProject" Target="vbaProject\.bin"/);
  assert.match(m.get('xl/workbook.xml'), /<workbook [^>]*><workbookPr codeName="ThisWorkbook"\/><bookViews>/);
  assert.match(m.get('xl/worksheets/sheet1.xml'), /^[^]*<worksheet [^>]*><sheetPr codeName="NetAtlasSheet"\/><dimension/);
  const st = readCfb(m.get('xl/vbaProject.bin'));
  assert.equal(dec.decode(V.ovbaDecompress(st.get('VBA/NetAtlasChecks'))), VBA_STUB);
  assert.match(dec.decode(V.ovbaDecompress(st.get('VBA/NetAtlasSheet'))), /Attribute VB_Name = "NetAtlasSheet"\r\n[^]*Private Sub Worksheet_Change\(ByVal Target As Range\)\r\n {4}NetAtlasChecks\.NetAtlasCheckRange Target\r\nEnd Sub\r\n$/);
  // the macro text holds nothing of the model
  for (const [name, data] of st) {
    const text = name.startsWith('VBA/') && name !== 'VBA/_VBA_PROJECT' ? dec.decode(V.ovbaDecompress(data)) : dec.decode(data);
    assert.ok(!ROWS.some((r) => text.includes(r.description) || text.includes(r['s-ip'])), name);
  }
  // a VBA source with model-like non-ASCII text is refused, not embedded
  assert.match(S.rulesetXlsx(e, { vbaSource: 'Attribute VB_Name = "NetAtlasChecks"\r\n\' Grüße\r\n' }).error, /not plain ASCII/);
});

test('the .xlsm embeds bugfix\'s checks module (model/ruleset-vba.ts) for both rulesets, never the self-check', async () => {
  const VB = load('model/ruleset-vba.js');
  for (const kind of ['communication_matrix', 'nat_rules']) {
    const src = VB.vbaModuleSource(kind);
    assert.match(src, /^Attribute VB_Name = "NetAtlasChecks"\r\n/);
    assert.match(src, /Public Sub NetAtlasCheckRange\(ByVal target As Range\)/);
    const x = S.rulesetXlsx({ kind, device: 'fw-1', rows: kind === 'communication_matrix' ? ROWS : [] }, { vbaSource: src });
    assert.ok(x.bytes, x.error);
    const dir = Z.readZipDirectory(x.bytes);
    const st = readCfb((await Z.readZipPart(dir, 'xl/vbaProject.bin')).data);
    assert.equal(dec.decode(V.ovbaDecompress(st.get('VBA/NetAtlasChecks'))), src);
    assert.ok(!Array.from(st.keys()).some((k) => /SelfCheck/i.test(k)), 'no self-check module');
    // the importer reads the .xlsm back without touching the macro part
    const imp = await S.importRulesetXlsx(x.bytes);
    assert.ok(!imp.error, imp.error);
    assert.equal(imp.macros, true);
  }
});

test('a plan becomes the editor draft\'s updates, appends and deletions (one draft step), or nothing at all', () => {
  const G = load('model/grid-draft.js');
  const GC = load('model/grid-columns.js');
  const kind = 'communication_matrix';
  const exp = S.rulesetTable({ kind, device: 'fw-1', rows: ROWS });
  const tableOf = (rows, header = exp.header) => S.importRulesetCsv(kind, C.csvFile(header, rows));
  const col = (name) => exp.header.indexOf(name);
  const edited = exp.rows.map((r) => r.slice());
  edited[1][col('d-port')] = '5433';
  edited[2][col('Comment')] = '';
  const blank = exp.rows[0].slice(0, -1).concat(['']);
  blank[col('d-port')] = '22';
  blank[col('description')] = 'a new row';
  const plan = IP.planRulesetImport('fw-1', ROWS, tableOf(edited.concat([blank])));
  assert.deepEqual(plan.entries.map((e) => e.kind), ['unchanged', 'changed', 'unchanged', 'new']);
  // nothing chosen: nothing changes
  assert.deepEqual(IP.planEdits(plan, ROWS, { rows: new Map() }), { updates: [], appended: [], deleted: [], deletedIds: [] });
  const u = IP.planEdits(plan, ROWS, IP.bulkChoices(plan, 'apply-all'));
  assert.ok(!u.error, u.error);
  assert.deepEqual(u.updates, [{ index: 1, id: 'cm-2', col: 'd-port', value: '5433' }]);
  assert.equal(u.appended.length, 1);
  assert.equal(u.appended[0].description, 'a new row');
  assert.ok(!('id' in u.appended[0]), 'new ids are the editor\'s, never the file\'s');
  // per cell: keep the device's value
  const keep = IP.bulkChoices(plan, 'apply-all');
  keep.rows.set(1, { take: true, cells: { 'd-port': false } });
  assert.deepEqual(IP.planEdits(plan, ROWS, keep).updates, []);
  // onto the editor's draft: one step, undoable, the model untouched until Apply
  const draft = new G.Draft(GC.specOf(kind), ROWS.map((r) => ({ id: r.id, cells: Object.fromEntries(Object.entries(r).filter(([k]) => k !== 'id')) })), [], null);
  const before = JSON.stringify(draft.rows);
  draft.applyUpdates(u.updates, u.appended, u.deletedIds);
  assert.equal(draft.rows.length, 4);
  assert.equal(draft.rows[1].cells['d-port'], '5433');
  assert.match(draft.rows[3].id, /^cm-\d+$/);
  assert.ok(!ROWS.some((r) => r.id === draft.rows[3].id));
  assert.ok(draft.undo());
  assert.equal(JSON.stringify(draft.rows), before, 'one draft step');
  // Delete not in the file: a file without cm-7; the deletion goes in the same draft step
  const short = IP.planRulesetImport('fw-1', ROWS, tableOf(edited.slice(0, 2)));
  const del = IP.planEdits(short, ROWS, IP.bulkChoices(short, 'delete-missing', IP.bulkChoices(short, 'update-changed')));
  assert.deepEqual([del.deleted, del.deletedIds, del.updates.length], [[2], ['cm-7'], 1]);
  draft.applyUpdates(del.updates, del.appended, del.deletedIds);
  assert.deepEqual(draft.rows.map((r) => r.id), ['cm-1', 'cm-2']);
  assert.ok(draft.undo());
  assert.equal(JSON.stringify(draft.rows), before);
  assert.deepEqual(IP.updatedRows(short, ROWS, IP.bulkChoices(short, 'delete-missing'), () => []).map((r) => r.id), ['cm-1', 'cm-2']);
  // anything blocking: nothing at all
  const bad = edited.map((r) => r.slice());
  bad[0][col('d-port')] = '-1';
  const badPlan = IP.planRulesetImport('fw-1', ROWS, tableOf(bad));
  assert.match(IP.planEdits(badPlan, ROWS, IP.bulkChoices(badPlan, 'apply-all')).error, /has errors: nothing is imported/);
  // a stale row is taken only when chosen: the file wins
  const moved = ROWS.map((r) => (r.id === 'cm-2' ? { ...r, description: 'changed in the model' } : r));
  const stale = IP.planRulesetImport('fw-1', moved, tableOf(edited));
  assert.deepEqual(IP.planEdits(stale, moved, IP.bulkChoices(stale, 'apply-all')).updates, []);
  const take = { rows: new Map([[1, { take: true }]]) };
  assert.deepEqual(IP.planEdits(stale, moved, take).updates.map((x) => x.col).sort(), ['d-port', 'description'].sort(), 'taking the file\'s row restores its text');
  // an ambiguous row needs a pair or "as new"; one rule takes one file row
  const tmpl = IP.planRulesetImport('fw-1', ROWS, tableOf(exp.rows.map((r) => r.slice(0, -1)), exp.header.slice(0, -1)));
  assert.match(IP.planEdits(tmpl, ROWS, { rows: new Map([[0, { take: true }]]) }).error, /Line \d+ is ambiguous: pair it with a rule or add it as new/);
  assert.equal(IP.planEdits(tmpl, ROWS, { rows: new Map([[0, { take: true, asNew: true }]]) }).appended.length, 1);
  assert.deepEqual(IP.planEdits(tmpl, ROWS, { rows: new Map([[0, { take: true, pair: 1 }], [1, { take: true, pair: 0 }]]) }).updates, []);
  assert.match(IP.planEdits(tmpl, ROWS, { rows: new Map([[0, { take: true, pair: 1 }], [1, { take: true, pair: 1 }]]) }).error, /would both update rule cm-2: choose one/);
});

test('Replace all: the file\'s rows in its order, matched ids kept, new ids given; never from a selection', () => {
  const kind = 'communication_matrix';
  const exp = S.rulesetTable({ kind, device: 'fw-1', rows: ROWS });
  const tableOf = (rows, header = exp.header) => S.importRulesetCsv(kind, C.csvFile(header, rows));
  const withRel = ROWS.map((r, k) => (k === 2 ? { ...r, relation: 'rel-1' } : r));
  const blank = exp.rows[0].slice(0, -1).concat(['']);
  const plan = IP.planRulesetImport('fw-1', withRel, tableOf([exp.rows[2], blank, exp.rows[0]]));
  const rows = IP.replaceAllRows(plan, withRel, (n) => RS.nextIds(kind, ROWS.map((r) => r.id), n));
  // the blank-id row is cm-1's text: cm-1 is taken by its id, so it matches its twin cm-2 by the key and keeps that id
  assert.deepEqual(rows.map((r) => r.id), ['cm-7', 'cm-2', 'cm-1'], 'file order, matched ids kept');
  const fresh = IP.replaceAllRows(IP.planRulesetImport('fw-1', withRel, tableOf([exp.rows[2], blank.map((v, c) => (exp.header[c] === 'd-port' ? '5433' : v)), exp.rows[0]])), withRel, (n) => RS.nextIds(kind, ROWS.map((r) => r.id), n));
  assert.deepEqual(fresh.map((r) => r.id), ['cm-7', 'cm-8', 'cm-1'], 'a new rule gets a new id; cm-2 is gone only because Replace all was chosen');
  assert.equal(rows[0].relation, 'rel-1', 'keys outside the contract are kept');
  const sel = S.rulesetTable({ kind, device: 'fw-1', rows: ROWS.slice(0, 1), selectionOf: 3 });
  assert.match(IP.replaceAllRows(IP.planRulesetImport('fw-1', ROWS, tableOf(sel.rows, sel.header)), ROWS, () => []).error, /selection never replaces/);
});

test('the exchange panel\'s pure parts: file names, formats, a marked selection, the plan in the editor\'s plan model', async () => {
  const E = load('ui/ruleset-exchange.js');
  const host = { kind: 'communication_matrix', device: 'fw-1', rows: () => ROWS };
  assert.equal(E.exportName('fw/1', 'nat_rules', 'xlsm', true), 'fw_1-nat_rules-selection.xlsm');
  const csvOut = E.exportFile(host, 'csv', null);
  assert.equal(csvOut.name, 'fw-1-communication_matrix.csv');
  assert.ok(csvOut.text.startsWith('﻿s-host,'));
  const selOut = E.exportFile(host, 'csv', ['cm-7']);
  assert.match(selOut.text, /netatlas-id selection fw-1 communication_matrix 1\/3\r\n/);
  assert.match(E.exportFile(host, 'csv', ['cm-99']).error, /None of the selected rows/);
  const xlsm = E.exportFile(host, 'xlsm', null);
  assert.equal(xlsm.blob.type, 'application/vnd.ms-excel.sheet.macroenabled.12');
  assert.equal((await S.importRulesetXlsx(new Uint8Array(await xlsm.blob.arrayBuffer()))).macros, true);
  assert.match(E.FORMAT_TEXT.xlsm.hint, /blocks the macros of a downloaded file: right-click the file, Properties, tick Unblock, then open it and click Enable Content/);
  assert.match(E.FORMAT_TEXT.xlsm.hint, /use \.xlsx .* or CSV/);
  // the plan as the editor's RulePlan: missing rows are not "removed" (an update keeps them)
  const exp = S.rulesetTable({ kind: 'communication_matrix', device: 'fw-1', rows: ROWS });
  const edited = exp.rows.slice(0, 2).map((r) => r.slice());
  edited[0][exp.header.indexOf('d-port')] = '5433';
  edited[1][exp.header.indexOf('s-ip')] = '10.0.0.1';
  const plan = IP.planRulesetImport('fw-1', ROWS, S.importRulesetCsv('communication_matrix', C.csvFile(exp.header, edited)));
  const rp = E.toRulePlan(plan, new Map([[4, 's-ip: a bare address']])); // row 2 starts on line 4: row 1's description has two lines
  assert.deepEqual(rp.rows.map((r) => [r.id, r.status]), [['cm-1', 'changed'], ['cm-2', 'conflict']]);
  assert.match(rp.rows[1].note, /line 4 · has errors · s-ip: a bare address/);
  assert.equal(rp.counts.removed, 0);
  assert.deepEqual(plan.entries.filter((e) => e.kind === 'missing').map((e) => e.id), ['cm-7'], 'the invalid cm-2 is in the file: only cm-7 is not');
});

/**
 * A small evaluator of the conditional-formatting formulas `sheetWarnings` writes (the functions and operators it
 * uses), on one row given as values by column letter, so the workbook's warnings can be paired with the contract.
 */
function evalSheetFormula(formula, cells, lists) {
  let i = 0;
  const peek = () => formula[i];
  const eat = (s) => {
    if (formula.startsWith(s, i)) {
      i += s.length;
      return true;
    }
    return false;
  };
  const ref = () => {
    const DR = S.SHEET_ROWS.data;
    const m = new RegExp(`^\\$?([A-Z]{1,3})\\$?${DR}(?::\\$?([A-Z]{1,3})\\$?${DR})?`).exec(formula.slice(i));
    if (!m) return null;
    i += m[0].length;
    return m[2] ? { range: [m[1], m[2]] } : { cell: m[1] };
  };
  const colIx = (c) => [...c].reduce((n, ch) => n * 26 + ch.charCodeAt(0) - 64, 0);
  const value = (v) => (v && v.cell !== undefined ? cells[v.cell] ?? '' : v);
  const args = () => {
    const out = [];
    assert.ok(eat('('));
    if (eat(')')) return out;
    do out.push(expr());
    while (eat(','));
    assert.ok(eat(')'), formula.slice(i));
    return out;
  };
  const prim = () => {
    if (eat('"')) {
      const j = formula.indexOf('"', i);
      const s = formula.slice(i, j);
      i = j + 1;
      return s;
    }
    const num = /^[0-9]+/.exec(formula.slice(i));
    if (num) {
      i += num[0].length;
      return Number(num[0]);
    }
    const fn = /^[A-Z]+(?=\()/.exec(formula.slice(i));
    if (fn) {
      i += fn[0].length;
      const a = args();
      const t = (k) => String(value(a[k]));
      switch (fn[0]) {
        case 'AND': return a.map(value).every(Boolean);
        case 'OR': return a.map(value).some(Boolean);
        case 'NOT': return !value(a[0]);
        case 'LEN': return t(0).length;
        case 'TRIM': return t(0).trim().replace(/ +/g, ' ');
        case 'UPPER': return t(0).toUpperCase();
        case 'COUNTA': {
          const [a0, a1] = a[0].range;
          return Object.entries(cells).filter(([c, v]) => colIx(c) >= colIx(a0) && colIx(c) <= colIx(a1) && v !== '').length;
        }
        case 'COUNTIF': return (lists[a[0]] || []).filter((x) => x.toUpperCase() === t(1).toUpperCase()).length;
        default: throw new Error('function ' + fn[0]);
      }
    }
    const name = /^NA_[A-Za-z0-9_]+/.exec(formula.slice(i));
    if (name) {
      i += name[0].length;
      return name[0];
    }
    const r = ref();
    assert.ok(r, 'unreadable at ' + formula.slice(i));
    return r;
  };
  const expr = () => {
    const a = prim();
    for (const op of ['<>', '>', '=']) {
      if (eat(op)) {
        const l = value(a);
        const r = value(prim());
        return op === '=' ? String(l) === String(r) : op === '>' ? Number(l) > Number(r) : String(l) !== String(r);
      }
    }
    return a;
  };
  const v = value(expr());
  assert.equal(i, formula.length, 'formula read to its end: ' + formula);
  void peek;
  return v;
}

test('the workbook warnings of p-option-* (ICMP; IPV6 extension headers, the code only with 43) agree with the contract', () => {
  const kind = 'communication_matrix';
  const cols = S.sheetColumns(kind);
  const letter = (id) => W.colName(cols.findIndex((c) => c.id === id));
  const warnings = S.sheetWarnings(kind, 10);
  const lists = Object.fromEntries(cols.filter((c) => c.kind === 'enum').map((c) => [S.definesName(c.id), [...c.values]]));
  const base = { 's-host': 'web', 's-ip': '10.0.0.0/24', 's-port': 'ANY', 'd-host': 'db', 'd-ip': '10.0.1.5/32', 'd-port': 'ANY', dir: 'UNI', action: 'ACCEPT', ingress: 'inside', egress: 'outside', priority: '', bandwith: '', 'max-latency': '', Comment: '' };
  let pairs = 0;
  let fits = 0;
  for (const p of ['ICMP', 'icmp', 'IPV6', 'TCP', 'UDP', 'IPV4']) {
    for (const t of ['', '8', '43', '0', 'ANY']) {
      for (const code of ['', '0', '4', 'ANY']) {
        const row = { ...base, 'p-type': p, 'p-option-type': t, 'p-option-code': code };
        for (const c of cols) if (row[c.id] === undefined) row[c.id] = '';
        // ports: TCP/UDP need them filled; ANY is valid
        const cells = Object.fromEntries(cols.map((c) => [letter(c.id), row[c.id]]));
        const problems = RS.rowProblems(kind, row);
        for (const id of ['p-option-type', 'p-option-code']) {
          const x = letter(id);
          // the grammar formulas (IF(...), model/sheet-formulas.ts) are not this evaluator's: check:office evaluates them in LibreOffice
          const flagged = warnings.filter((w) => w.sqref.startsWith(x + S.SHEET_ROWS.data + ':') && !w.formula.startsWith('IF(')).some((w) => evalSheetFormula(w.formula, cells, lists));
          // (the code that doesn't fit its type is a rule across cells whose formula is an IF(...) too: check:office
          // section 4b evaluates it in LibreOffice on every vector; here it must be present on the column)
          const fit = id === 'p-option-code' ? RS.icmpCodeFit(row) : '';
          const contract = problems.some((pr) => pr.column === id && !(fit && pr.message === `${id}: ${fit}`));
          if (fit) assert.ok(warnings.some((w) => w.sqref.startsWith(x + S.SHEET_ROWS.data + ':') && w.formula === F.icmpCodeBad(`${x}${S.SHEET_ROWS.data}`, `$${letter('p-option-type')}${S.SHEET_ROWS.data}`, `$${letter('p-type')}${S.SHEET_ROWS.data}`)), 'the ICMP code formula is on p-option-code');
          if (fit) fits++;
          assert.equal(flagged, contract, `${id} with p-type ${p}, p-option-type "${t}", p-option-code "${code}": workbook ${flagged}, contract ${contract} (${problems.filter((pr) => pr.column === id).map((pr) => pr.message).join('; ')})`);
          pairs++;
        }
      }
    }
  }
  assert.equal(pairs, 6 * 5 * 4 * 2);
  assert.ok(fits >= 6, `rows whose code doesn't fit its type: ${fits}`);
});
