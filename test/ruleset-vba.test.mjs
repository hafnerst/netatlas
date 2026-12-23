// The VBA validation module of the ruleset spreadsheets (src/model/ruleset-vba.ts) and the shared test vectors
// (test/fixtures/ruleset-vectors.json, scripts/ruleset-vectors.mjs). The pure part of the module is VBA that a
// small translator (test/vba-js.mjs) runs as JavaScript, so the code that will run in Excel is checked against the
// verdicts of the TypeScript rules, cell by cell. What no test here proves: the Excel glue (fills, notes, events)
// and Excel's own VBA compiler: that is the one manual check (the self-check macro).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync, writeFileSync } from 'node:fs';
import { load } from './helpers.mjs';
import { vbaToJs } from './vba-js.mjs';
import { build, FIXTURE, fixtureText } from '../scripts/ruleset-vectors.mjs';

const R = load('model/ruleset.js');
const I = load('model/sheet-ids.js');
const V = load('model/ruleset-vba.js');
const KINDS = ['communication_matrix', 'nat_rules'];
const fixture = JSON.parse(readFileSync(FIXTURE, 'utf8'));

/** The pure part of a module as a set of JavaScript functions. */
const pureOf = (kind) => {
  const src = V.vbaModuleSource(kind);
  const a = src.indexOf(V.VBA_PURE_BEGIN);
  const b = src.indexOf(V.VBA_PURE_END);
  assert.ok(a > 0 && b > a, 'the pure markers');
  return vbaToJs(src.slice(a, b));
};

test('the shared vectors are what the TypeScript rules say (they cannot drift), and they cover every column and every verdict', () => {
  const now = build(R);
  if (process.env.UPDATE_SNAPSHOTS === '1') writeFileSync(FIXTURE, fixtureText(now));
  assert.deepEqual(now, process.env.UPDATE_SNAPSHOTS === '1' ? now : fixture, 'run: node scripts/ruleset-vectors.mjs --write (after npm run build)');
  assert.ok(fixture.length > 300);
  for (const kind of KINDS) {
    for (const c of R.COLUMNS[kind]) assert.ok(fixture.some((v) => v.kind === kind && v.column === c.id), `${kind} ${c.id} has vectors`);
    const mine = fixture.filter((v) => v.kind === kind);
    for (const sev of ['', 'W|', 'E|']) assert.ok(mine.some((v) => (sev === '' ? v.expect === '' : v.expect.startsWith(sev))), `${kind}: a "${sev}" verdict`);
    // every grammar has a good and a bad vector
    for (const g of new Set(R.COLUMNS[kind].map((c) => c.kind))) {
      if (['host', 'place', 'group', 'iface', 'text'].indexOf(g) >= 0) continue;
      const cols = R.COLUMNS[kind].filter((c) => c.kind === g).map((c) => c.id);
      const vs = mine.filter((v) => cols.indexOf(v.column) >= 0 && v.value.trim() !== '');
      assert.ok(vs.some((v) => v.expect === ''), `${kind} ${g}: a good value`);
      assert.ok(vs.some((v) => v.expect.startsWith('E|')), `${kind} ${g}: a bad value`);
    }
  }
  assert.ok(fixture.some((v) => v.column === 'netatlas-id' && v.expect !== ''), 'the id cell: a malformed one');
  // the row's context decides what applies: an ICMP option under TCP, a port under ICMP, a port of a source NAT
  assert.ok(fixture.some((v) => v.column === 'p-option-type' && v.ptype === 'TCP' && v.value === '8' && v.expect.startsWith('E|')));
  assert.ok(fixture.some((v) => v.column === 'd-port' && v.ptype === 'ICMP' && v.value === '443' && v.expect.startsWith('E|')));
  assert.ok(fixture.some((v) => v.column === 'nat-port' && v.nattype === 'SNAT' && v.value === '443' && v.expect.startsWith('E|')));
});

test('the id vectors (written by hand) are what model/sheet-ids.ts parseIdCell says', () => {
  const ids = fixture.filter((v) => v.column === 'netatlas-id');
  assert.equal(ids.length, 16);
  for (const v of ids) {
    const r = I.parseIdCell(v.value);
    assert.equal('error' in r ? 'W|' + r.error : '', v.expect, `[${v.value}]`);
  }
});

test('Unicode look-alikes of the enumerations and ANY are refused, in the TypeScript and the VBA alike', () => {
  for (const t of ['\u0131nspect', 'deny_red\u0131rect']) assert.equal(R.parseEnum(R.ACTIONS, t), null, t);
  assert.equal(R.parseEnum(R.ACTIONS, 'inspect'), 'INSPECT');
  assert.equal(R.isAny('\u0430ny'), false);
  const look = fixture.filter((v) => /[^\u0000-\u007f]/.test(v.value) && ['action', 'p-type', 'nat-type', 's-ip', 'd-port', 'p-option-type'].indexOf(v.column) >= 0);
  assert.ok(look.length >= 10, String(look.length));
  for (const v of look) assert.ok(v.expect.startsWith('E|'), `${v.column} [${v.value}] ${v.expect}`);
});

test('the VBA rules agree with the TypeScript rules on every vector (the pure VBA, run as JavaScript)', () => {
  for (const kind of KINDS) {
    const vba = pureOf(kind);
    let n = 0;
    const diffs = [];
    for (const v of fixture) {
      if (v.kind !== kind && v.kind !== 'any') continue;
      const got = v.column === 'netatlas-id' ? vba.NA_IdCheck(v.value) : v.column === 'id' ? vba.NA_IdAlias(v.value) : vba.NA_Check(v.column, v.value, v.ptype, v.nattype, v.optype || '');
      n++;
      if (got !== v.expect) diffs.push(`${v.column} [${v.value.slice(0, 30)}] ${v.ptype}/${v.nattype}: want [${v.expect}] got [${got}]`);
    }
    assert.ok(n > 150, `${kind}: ${n} vectors`);
    assert.deepEqual(diffs.slice(0, 8), [], `${kind}: ${diffs.length} of ${n} differ`);
  }
});

const expectedText = (kind, c) => {
  let v = c.legend.values;
  const m = /^as ([\w-]+)$/.exec(v);
  if (m) v = R.COLUMNS[kind].find((x) => x.id === m[1]).legend.values;
  assert.ok(!/^as /.test(v), 'one level of "as" only');
  return v;
};

test('the column table is the contract’s: ids, empty rules, matching, expected text and enumerations', () => {
  for (const kind of KINDS) {
    const vba = pureOf(kind);
    for (const c of R.COLUMNS[kind]) {
      const spec = vba.NA_Spec(c.id).split('~');
      assert.deepEqual(spec.slice(0, 4), [c.kind, c.empty, c.matching ? '1' : '0', expectedText(kind, c)], `${kind} ${c.id}`);
      assert.equal(spec[4], c.values ? '|' + c.values.join('|') + '|' : '', `${kind} ${c.id} values`);
    }
    assert.equal(vba.NA_Spec('nope'), '');
    assert.equal(vba.NA_Spec('netatlas-id'), '', 'the id column is no ruleset column');
  }
});

test('vbaString writes any text as a VBA expression that reads back the same', () => {
  for (const s of ['', 'abc', 'say "hi"', 'a\tb', 'café – ≥ …', 'x'.repeat(100), '"'.repeat(40), 'ab' + 'z'.repeat(50) + 'cd', '😀']) {
    const fn = vbaToJs(`Public Function F() As String\n    F = ${V.vbaString(s)}\nEnd Function`);
    assert.equal(fn.F(), s);
  }
});

// ------------------------------------------------------------------ the static checks (security and VBA7 safety)

/** The code of a module without its comments and string literals. */
function codeOf(src) {
  return src
    .split('\r\n')
    .map((l) => l.replace(/"(?:[^"]|"")*"/g, '""').replace(/'.*$/, ''))
    .join('\n');
}

const FORBIDDEN = ['Declare', 'PtrSafe', 'LongPtr', 'Shell', 'ShellExecute', 'CreateObject', 'GetObject', 'CallByName', 'Environ', 'SendKeys', 'Kill', 'FileCopy', 'Name', 'MkDir', 'RmDir', 'ChDir', 'ChDrive', 'Open', 'Close', 'Print', 'Write', 'Input', 'Get', 'Put', 'Line Input', 'SaveAs', 'SaveCopyAs', 'Workbooks', 'ThisWorkbook', 'ActiveWorkbook', 'Evaluate', 'ExecuteExcel4Macro', 'Run', 'OnTime', 'OnKey', 'VBProject', 'VBComponents', 'WScript', 'XMLHTTP', 'WinHttp', 'URLDownloadToFile', 'InternetOpen', 'Winsock', 'Hyperlinks', 'FollowHyperlink', 'QueryTables', 'Connections', 'Open', 'Resume', 'GoSub', 'Stop', 'End'];

function staticChecks(src, label, limit = 70000) {
  assert.ok(/^[\x00-\x7f]*$/.test(src), label + ': ASCII only');
  assert.ok(!/(^|[^\r])\n/.test(src), label + ': CRLF line ends only');
  assert.ok(src.endsWith('\r\n'), label + ': a final line end');
  const lines = src.split('\r\n');
  assert.ok(lines[0].startsWith('Attribute VB_Name = "NetAtlas'), label + ': first line');
  assert.equal(lines[1], 'Option Explicit');
  assert.ok(src.length < limit, `${label}: ${src.length} bytes (limit ${limit})`);
  const code = codeOf(src);
  for (const l of lines) {
    assert.ok(l.length <= 1000, `${label}: a line of ${l.length} characters`);
    assert.ok(!/ _$/.test(l), label + ': no line continuation');
  }
  for (const w of FORBIDDEN) {
    // a keyword statement at the start of a line (the words are common as members: .Name is the sheet's)
    const re = w === 'Name' || w === 'End' || w === 'Open' || w === 'Close' || w === 'Print' || w === 'Write' || w === 'Input' || w === 'Get' || w === 'Put' || w === 'Run' || w === 'Stop' || w === 'Resume'
      ? new RegExp(`^\\s*${w}\\b(?!\\s*(Sub|Function|If|Select|With)\\b)(?!\\s*$)`, 'im')
      : new RegExp(`\\b${w}\\b`, 'i');
    assert.ok(!(w === 'End' ? /^\s*End\s*$/im.test(code) : re.test(code)), `${label}: "${w}" is not allowed`);
  }
  assert.ok(!/\bOn Error Resume Next\b/i.test(code), label + ': no On Error Resume Next');
  assert.ok(!/#(If|Const|End)/.test(code), label + ': no conditional compilation');
  // Application: only the two switches that keep the sheet quiet; the only other object it touches is its own sheet
  for (const m of code.matchAll(/\bApplication\.(\w+)/g)) assert.ok(['EnableEvents', 'ScreenUpdating'].indexOf(m[1]) >= 0, `${label}: Application.${m[1]}`);
  // blocks are balanced
  let sub = 0;
  let fn = 0;
  let iff = 0;
  let fr = 0;
  let dw = 0;
  let sel = 0;
  for (const raw of code.split('\n')) {
    const l = raw.trim();
    if (/^(Public |Private )?Sub \w+\(/.test(l)) sub++;
    else if (/^End Sub$/.test(l)) sub--;
    else if (/^(Public |Private )?Function \w+\(/.test(l)) fn++;
    else if (/^End Function$/.test(l)) fn--;
    else if (/^If .* Then$/.test(l)) iff++;
    else if (/^End If$/.test(l)) iff--;
    else if (/^For /.test(l)) fr++;
    else if (/^Next\b/.test(l)) fr--;
    else if (/^Do /.test(l)) dw++;
    else if (/^Loop$/.test(l)) dw--;
    else if (/^Select Case /.test(l)) sel++;
    else if (/^End Select$/.test(l)) sel--;
    assert.ok(sub >= 0 && sub <= 1 && fn >= 0 && fn <= 1 && iff >= 0 && fr >= 0 && dw >= 0 && sel >= 0 && sub + fn <= 1, `${label}: block structure at "${l}"`);
  }
  assert.deepEqual([sub, fn, iff, fr, dw, sel], [0, 0, 0, 0, 0, 0], label + ': every block is closed');
  // a single-line If would be missed by the counts above: none is written
  assert.ok(!/^\s*If .* Then \S/m.test(code.replace(/^\s*ElseIf .*$/gm, '')), label + ': no single-line If');
}

test('the module is ASCII, CRLF, small, balanced, and has no API declaration, program start, file or network access', () => {
  for (const kind of KINDS) {
    const src = V.vbaModuleSource(kind);
    staticChecks(src, kind);
    const lines = src.split('\r\n');
    assert.equal(lines[0], 'Attribute VB_Name = "NetAtlasChecks"');
    for (const sig of ['Public Sub NetAtlasCheckRange(ByVal target As Range)', 'Public Sub NetAtlasCheckAll()', 'Public Function NA_Check(', 'Public Function NA_IdCheck(']) assert.ok(src.includes(sig), `${kind}: ${sig}`);
    assert.ok(src.includes(`Private Const NA_KIND As String = "${kind}"`));
    assert.ok(src.includes('If ws.Name <> NA_KIND Then'), 'it works only on its own sheet');
    assert.ok(!/Sub Worksheet_Change|Workbook_/.test(src), 'the sheet and workbook modules are the exporter’s');
  }
  assert.notEqual(V.vbaModuleSource('communication_matrix'), V.vbaModuleSource('nat_rules'));
});

test('the module never rewrites a cell: it reads values and marks only with a fill and a note', () => {
  const src = codeOf(V.vbaModuleSource('communication_matrix'));
  assert.ok(!/\.(Value|Value2|Formula|Text)\s*=[^=]/.test(src), 'no assignment to a cell value');
  assert.ok(!/\.(Delete|Clear|ClearContents|Insert)\b(?!.*Comment)/.test(src.replace(/cel\.Comment\.Delete/g, '')), 'no deletion of cells');
  assert.ok(/NA_IdCheck\(NA_CellValue/.test(src), 'the id cell is only checked');
  assert.ok(V.vbaModuleSource('communication_matrix').includes('ids(c) = "@id"'));
});

test('the self-check module carries every vector of the sheet, in order, and the same static rules hold', () => {
  for (const kind of KINDS) {
    const src = V.vbaSelfCheckSource(kind, fixture);
    staticChecks(src, kind + ' self-check', 150000);
    const mine = fixture.filter((v) => v.kind === kind || v.kind === 'any');
    assert.ok(src.includes(`For i = 1 To ${mine.length}`));
    assert.equal((src.match(/^        Case \d+$/gm) || []).length, mine.length);
    assert.ok(src.includes('Public Sub NetAtlasSelfCheck()'));
    assert.ok(src.includes('NetAtlasChecks.NA_Check(col, val, ptype, nattype, optype)'));
  }
});

test('regeneration is deterministic and follows the contract’s constants', () => {
  for (const kind of KINDS) {
    assert.equal(V.vbaModuleSource(kind), V.vbaModuleSource(kind));
    const src = V.vbaModuleSource(kind);
    assert.ok(src.includes(`NA_CELL_MAX As Long = ${R.CELL_MAX}`));
    assert.ok(src.includes(`NA_PORT_LIST_MAX As Long = ${R.PORT_LIST_MAX}`));
    for (const t of R.P_TYPES) if (kind === 'communication_matrix') assert.ok(src.includes('|' + t + '|'), t);
  }
  assert.ok(existsSync(FIXTURE));
});
