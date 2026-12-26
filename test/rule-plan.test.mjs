// The plan of a ruleset change (model/rule-plan.ts): added / changed / removed / moved / unchanged / conflicting rows.
import test from 'node:test';
import assert from 'node:assert/strict';
import { MATRIX_SPEC, NAT_SPEC } from '../build/js/model/grid-columns.js';
import { planBetween, planChangeCount } from '../build/js/model/rule-plan.js';

const row = (id, cells) => ({ id, cells });
const matrix = [
  row('cm-1', { 's-host': 'web', 's-ip': '10.0.0.5/32', 'd-host': 'db', 'd-ip': '10.0.1.0/24', 'p-type': 'TCP', 'd-port': '5432', dir: 'UNI', action: 'ACCEPT' }),
  row('cm-2', { 's-host': 'web', 's-ip': '10.0.0.0/24', 'd-host': 'ANY', 'd-ip': 'ANY', 'p-type': 'TCP', 'd-port': '443', dir: 'UNI', action: 'ACCEPT' }),
  row('cm-3', { 's-host': '10.0.0.9', 's-ip': '', 'd-host': 'db', 'd-ip': '10.0.1.7/32', 'p-type': 'TCP', 'd-port': '22', dir: 'UNI', action: 'DENY' }),
];
const nat = [
  row('nat-1', { 'nat-type': 'DNAT', 's-host': 'ANY', 'd-host': 'web', 'nat-ip': '203.0.113.5', 'translation-ip': '10.0.0.5', 'p-type': 'TCP', 'nat-port': '443', 'translation-port': '443' }),
  row('nat-2', { 'nat-type': 'SNAT', 's-host': 'lan', 'nat-ip': '203.0.113.9', 'translation-ip': '10.0.0.5', 'p-type': 'TCP' }),
];

test('a plan lists added, changed, removed, moved, unchanged and conflicting rows with before → after', () => {
  const after = [matrix[1], row('cm-1', { ...matrix[0].cells, action: 'DENY' }), row('cm-9', { 's-host': 'new' }), matrix[2]];
  const conflicts = new Map([['cm-3', 'two hosts would merge']]);
  const plan = planBetween(MATRIX_SPEC, matrix, after, conflicts);
  const by = Object.fromEntries(plan.rows.map((r) => [r.id, r]));
  assert.equal(by['cm-9'].status, 'added');
  assert.equal(by['cm-1'].status, 'changed');
  assert.deepEqual(by['cm-1'].cells, [{ col: 'action', before: 'ACCEPT', after: 'DENY' }]);
  assert.equal(by['cm-3'].status, 'conflict');
  assert.equal(by['cm-3'].note, 'two hosts would merge');
  assert.equal(plan.rows[0].id, 'cm-3', 'conflicts first');
  assert.equal(plan.counts.added + plan.counts.changed + plan.counts.conflict + plan.counts.moved + plan.counts.removed + plan.counts.unchanged, plan.rows.length);
  const gone = planBetween(MATRIX_SPEC, matrix, [matrix[0]]);
  assert.deepEqual(gone.counts, { conflict: 0, removed: 2, added: 0, changed: 0, moved: 0, unchanged: 1 });
  assert.ok(gone.rows.find((r) => r.id === 'cm-2').cells.some((c) => c.col === 's-host' && c.after === ''));
  const swapped = planBetween(MATRIX_SPEC, matrix, [matrix[1], matrix[0], matrix[2]]);
  assert.equal(swapped.counts.moved, 1);
  assert.equal(planChangeCount(planBetween(MATRIX_SPEC, matrix, matrix)), 0);
  // NAT specs work the same
  assert.equal(planBetween(NAT_SPEC, nat, nat.slice(1)).counts.removed, 1);
});

test('limit-sized plans stay fast (5000 rows)', () => {
  const big = Array.from({ length: 5000 }, (_, i) => row(`cm-${i + 1}`, { 's-host': 'h' + (i % 50), 's-ip': `10.${i >> 8}.${i & 255}.1/32` }));
  const t = Date.now();
  const after = big.map((r) => (r.cells['s-host'] === 'h7' ? row(r.id, { ...r.cells, 's-host': 'host7' }) : r));
  const pl = planBetween(MATRIX_SPEC, big, after);
  assert.equal(pl.counts.changed, 100);
  assert.ok(Date.now() - t < 3000);
});
