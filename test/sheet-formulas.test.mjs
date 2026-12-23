// The grammar formulas of the ruleset sheets (src/model/sheet-formulas.ts): their text is pinned (a change is deliberate:
// the workbook's conditional formats and validations are these strings), they are fixed code with limits Excel keeps,
// and they reach the workbook as conditional formats and warning-style validations. That they CALCULATE the contract's
// verdicts is checked in LibreOffice on the shared vectors: npm run check:office (section 4).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { load } from './helpers.mjs';

const F = load('model/sheet-formulas.js');
const S = load('model/ruleset-sheets.js');
const RS = load('model/ruleset.js');
const W = load('model/xlsx-write.js');
const Z = load('model/zip.js');

const PINNED = {
  cidr: [3638, 'e86377dee0bed249'],
  ipv4: [2404, 'ccb46b2ff0829cd5'],
  ports: [1371, 'd8dc6f8e870a73fe'],
  port: [117, 'e71a682ab4cf7324'],
  icmp: [142, '72fe55aa263d22e4'],
};
const sha = (t) => createHash('sha256').update(t).digest('hex').slice(0, 16);

test('the formula text is pinned', () => {
  const got = Object.fromEntries(Object.entries(F.GRAMMAR_FORMULA).map(([k, f]) => [k, [f('$A3').length, sha(f('$A3'))]]));
  assert.deepEqual(got, PINNED, 'a deliberate change of a formula: update the pinned lengths and hashes, and run npm run check:office');
});

test('the formulas are fixed code: Excel 2007 functions only, within Excel limits, no model text', () => {
  const allowed = new Set(['IF', 'OR', 'AND', 'NOT', 'LEN', 'TRIM', 'UPPER', 'LOWER', 'LEFT', 'MID', 'FIND', 'SUBSTITUTE', 'REPT', 'TEXT', 'IFERROR', 'ISERROR', 'SUMPRODUCT', 'ROW']);
  for (const [k, f] of Object.entries(F.GRAMMAR_FORMULA)) {
    const t = f('$A3');
    const fns = new Set(t.match(/[A-Z]+(?=\()/g));
    for (const x of fns) assert.ok(allowed.has(x), `${k} uses ${x}`);
    assert.ok(t.length < 8192, `${k}: a conditional-format formula holds at most 8192 characters`);
    assert.ok(!/[^\x20-\x7e]/.test(t), `${k}: ASCII`);
    assert.ok(/^IF\(/.test(t), `${k} starts with IF( (the evaluator of the codec test skips these)`);
    assert.ok(!t.includes('A3A3'), 'one reference');
  }
});

test('sheetWarnings adds one grammar formula per address, port and ICMP column, for any first data row', () => {
  for (const kind of RS.RULESET_KINDS) {
    for (const first of [2, 3]) {
      const w = S.sheetWarnings(kind, 5001, first);
      const grammar = RS.COLUMNS[kind].filter((c) => F.GRAMMAR_FORMULA[c.kind]);
      assert.ok(grammar.length >= 3);
      for (const c of grammar) {
        const x = W.colName(RS.COLUMNS[kind].findIndex((y) => y.id === c.id));
        const mine = w.filter((e) => e.sqref === `${x}${first}:${x}5001` && e.formula === F.GRAMMAR_FORMULA[c.kind](`${x}${first}`));
        assert.equal(mine.length, 1, `${kind}.${c.id} row ${first}`);
      }
    }
  }
});

test('the validations: warning style, custom formula, only where Excel takes the formula (255 characters)', async () => {
  for (const kind of RS.RULESET_KINDS) {
    const checks = S.sheetChecks(kind, 5001);
    assert.ok(checks.length >= 1, kind);
    for (const c of checks) {
      assert.ok(c.formula.length <= S.MAX_VALIDATION_FORMULA && c.message.length <= 255 && c.title.length <= 32, c.title);
      assert.ok(/^NOT\(IF\(/.test(c.formula));
      assert.ok(['port', 'icmp'].includes(RS.columnOf(kind, c.title).kind), `${c.title}: only the short grammars fit`);
    }
  }
  // in the workbook: one custom, warning-style validation per check, with its message; none on a list column
  const x = S.rulesetXlsx({ kind: 'communication_matrix', device: 'd', rows: [] });
  assert.ok(x.bytes);
  const dir = Z.readZipDirectory(x.bytes);
  const xml = new TextDecoder().decode((await Z.readZipPart(dir, 'xl/worksheets/sheet1.xml')).data);
  const custom = xml.match(/<dataValidation type="custom" errorStyle="warning"[^>]*>/g) || [];
  assert.equal(custom.length, S.sheetChecks('communication_matrix', 5001).length);
  assert.ok(custom.every((c) => /error="[^"]{10,}"/.test(c)));
  const lists = xml.match(/<dataValidation type="list"[^>]*sqref="([A-Z]+)/g) || [];
  const customCols = new Set(S.sheetChecks('communication_matrix', 5001).map((c) => c.sqref.replace(/[0-9:].*/, '')));
  for (const l of lists) assert.ok(!customCols.has(l.replace(/.*sqref="/, '')), 'a cell has one validation only');
});
