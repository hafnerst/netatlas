// The shared vectors of the ruleset cell rules (test/fixtures/ruleset-vectors.json, scripts/ruleset-vectors.mjs): they are
// what the TypeScript rules say. `npm run check:office` runs the workbook's formulas on them in LibreOffice.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';
import { load } from './helpers.mjs';
import { build, FIXTURE, fixtureText } from '../scripts/ruleset-vectors.mjs';

const R = load('model/ruleset.js');
const I = load('model/sheet-ids.js');
const KINDS = ['communication_matrix', 'nat_rules'];
const fixture = JSON.parse(readFileSync(FIXTURE, 'utf8'));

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

test('Unicode look-alikes of the enumerations and ANY are refused', () => {
  for (const t of ['\u0131nspect', 'deny_red\u0131rect']) assert.equal(R.parseEnum(R.ACTIONS, t), null, t);
  assert.equal(R.parseEnum(R.ACTIONS, 'inspect'), 'INSPECT');
  assert.equal(R.isAny('\u0430ny'), false);
  const look = fixture.filter((v) => /[^\u0000-\u007f]/.test(v.value) && ['action', 'p-type', 'nat-type', 's-ip', 'd-port', 'p-option-type'].indexOf(v.column) >= 0);
  assert.ok(look.length >= 10, String(look.length));
  for (const v of look) assert.ok(v.expect.startsWith('E|'), `${v.column} [${v.value}] ${v.expect}`);
});
