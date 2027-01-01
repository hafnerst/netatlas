// Taking an imported file's row order (model/ruleset-import-plan.ts `fileOrder`, model/ruleset-order.ts): only when asked;
// a rule the file lacks stays after the one it follows; the effect names the rules that move and the pairs that may then be
// decided differently; in the editor's draft it is one step.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { load } from './helpers.mjs';

const S = load('model/ruleset-sheets.js');
const C = load('model/rules-csv.js');
const IP = load('model/ruleset-import-plan.js');
const D = load('model/grid-draft.js');
const GC = load('model/grid-columns.js');

const kind = 'communication_matrix';
const rule = (id, dport, action = 'ACCEPT', more = {}) => ({ id, 's-host': 'ANY', 's-ip': 'ANY', 's-port': 'ANY', 'd-host': 'ANY', 'd-ip': 'ANY', 'd-port': String(dport), 'p-type': 'TCP', dir: 'UNI', action, ingress: 'ANY', egress: 'ANY', description: 'r' + dport, 'filter-group': 'all', source: 't', ...more });
/** A file of the given rows as exported, then `edit` applied to its data rows (with their ids). */
function planOf(current, file) {
  const exported = S.rulesetTable({ kind, device: 'fw', rows: current });
  const idAt = exported.header.length - 1;
  const byId = new Map(exported.rows.map((r) => [r[idAt].split(' ')[0], r]));
  const rows = file.map((x) => (typeof x === 'string' ? exported.rows[current.findIndex((r) => r.id === x)] : exported.header.map((h, k) => (k === idAt ? '' : String(x[h] ?? '')))));
  assert.ok(byId.size > 0);
  return IP.planRulesetImport('fw', current, S.importRulesetCsv(kind, C.csvFile(exported.header, rows)));
}
let n = 0;
const newIds = (k) => Array.from({ length: k }, () => 'cm-' + (100 + n++));
const ids = (rows) => rows.map((r) => r.id);
const all = (plan, more = {}) => ({ ...IP.bulkChoices(plan, 'apply-all'), ...more });

test('the file’s order is taken only when asked; without it the device’s order stays and new rows come last', () => {
  const current = [rule('cm-1', 80), rule('cm-2', 443), rule('cm-3', 22)];
  const plan = planOf(current, ['cm-3', rule('', 53), 'cm-1', 'cm-2']);
  assert.deepEqual([plan.reordered, plan.orderDiffers], [true, true]);
  const kept = IP.updatedRows(plan, current, all(plan), newIds);
  assert.deepEqual(ids(kept).slice(0, 3), ['cm-1', 'cm-2', 'cm-3']);
  assert.equal(kept[3]['d-port'], '53');
  const taken = IP.updatedRows(plan, current, all(plan, { fileOrder: true }), newIds);
  assert.deepEqual(taken.map((r) => r['d-port']), ['22', '53', '80', '443']);
});

test('a rule the file lacks stays right after the rule it follows now, at the top when none; a deleted one is gone', () => {
  const current = [rule('cm-1', 1), rule('cm-2', 2), rule('cm-3', 3), rule('cm-4', 4), rule('cm-5', 5)];
  // the file has 2 and 4 only, turned round
  const plan = planOf(current, ['cm-4', 'cm-2']);
  const rows = IP.updatedRows(plan, current, { rows: new Map(), fileOrder: true }, newIds);
  assert.deepEqual(ids(rows), ['cm-1', 'cm-4', 'cm-5', 'cm-2', 'cm-3']);
  const del = IP.updatedRows(plan, current, { ...IP.bulkChoices(plan, 'delete-missing'), fileOrder: true }, newIds);
  assert.deepEqual(ids(del), ['cm-4', 'cm-2']);
});

test('the effect names what moves and the pairs that may then be decided differently, not those that cannot meet', () => {
  const current = [rule('cm-1', 80, 'DENY'), rule('cm-2', 80, 'ACCEPT', { 's-ip': '10.0.0.0/8' }), rule('cm-3', 22, 'ACCEPT'), rule('cm-4', 80, 'DENY_LOG', { 's-ip': '10.1.0.0/16' })];
  const plan = planOf(current, ['cm-4', 'cm-3', 'cm-2', 'cm-1']);
  const effect = IP.orderEffect(plan, current, { rows: new Map() });
  assert.equal(effect.moved.length, 3);
  const pairs = effect.turned.map((t) => `${t.first}<${t.second}`).sort();
  // cm-2 passes what cm-1 and cm-4 drop; cm-3 is another port and meets none of them; cm-1 and cm-4 both drop (_LOG)
  assert.deepEqual(pairs, ['cm-2<cm-1', 'cm-4<cm-2']);
  assert.equal(effect.complete, true);
  const none = planOf(current, ['cm-1', 'cm-2', 'cm-3', 'cm-4']);
  assert.equal(none.orderDiffers, false);
  assert.deepEqual(IP.orderEffect(none, current, { rows: new Map() }), { moved: [], turned: [], complete: true });
});

test('NAT rows: a port forward and a source translation never compete; two translations of one source do', () => {
  const O = load('model/ruleset-order.js');
  const rows = [{ 'nat-type': 'DNAT', 'nat-ip': '203.0.113.1', 'p-type': 'TCP', 'nat-port': '80', 'translation-ip': '10.0.0.1' }, { 'nat-type': 'SNAT', 'translation-ip': '203.0.113.1', 'p-type': 'ANY' }, { 'nat-type': 'NO_NAT', 'p-type': 'ANY' }];
  const before = [{ at: 0 }, { at: 1 }, { at: 2 }];
  const t = O.turnedPairs('nat_rules', before, [{ at: 2 }, { at: 1 }, { at: 0 }], (r) => rows[r.at]);
  assert.deepEqual(t.pairs, [{ now: 0, then: 1 }]);
});

test('two port forwards of one address and port compete whatever their network-interface; two source translations do not', () => {
  const O = load('model/ruleset-order.js');
  const dnat = (iface, to) => ({ 'nat-type': 'DNAT', 'nat-ip': '203.0.113.1', 'p-type': 'TCP', 'nat-port': '80', 'translation-ip': to, 'network-interface': iface });
  const snat = (iface, to) => ({ 'nat-type': 'SNAT', 'nat-ip': '10.0.0.0', 'p-type': 'ANY', 'translation-ip': to, 'network-interface': iface });
  const turned = (rows) => O.turnedPairs('nat_rules', [{ at: 0 }, { at: 1 }], [{ at: 1 }, { at: 0 }], (r) => rows[r.at]).pairs.length;
  assert.equal(turned([dnat('lan', '10.0.0.1'), dnat('dmz', '10.0.0.2')]), 1);
  assert.equal(turned([snat('lan', '203.0.113.1'), snat('dmz', '203.0.113.2')]), 0);
});

test('a row that can’t be evaluated passes: against one with the same action that is evaluated, the order decides', () => {
  const O = load('model/ruleset-order.js');
  // (ICMP without its type: not evaluated)
  const icmp = (more) => rule('x', '', 'DENY', { 'p-type': 'ICMP', 'd-port': '', 's-port': '', ...more });
  const whole = icmp({ 'p-option-type': '8', 'p-option-code': '0' });
  const gap = icmp({});
  const turned = (rows) => O.turnedPairs(kind, [{ at: 0 }, { at: 1 }], [{ at: 1 }, { at: 0 }], (r) => rows[r.at]).pairs.length;
  assert.equal(turned([whole, gap]), 1);
  assert.equal(turned([whole, whole]), 0);
  assert.equal(turned([gap, gap]), 0);
});

test('a selection never reorders; a file without ids reorders by what its rules match', () => {
  const current = [rule('cm-1', 80), rule('cm-2', 443)];
  const exported = S.rulesetTable({ kind, device: 'fw', rows: current });
  const noIds = S.importRulesetCsv(kind, C.csvFile(exported.header.slice(0, -1), [exported.rows[1].slice(0, -1), exported.rows[0].slice(0, -1)]));
  const plan = IP.planRulesetImport('fw', current, noIds);
  assert.deepEqual(ids(IP.updatedRows(plan, current, { rows: new Map(), fileOrder: true }, newIds)), ['cm-2', 'cm-1']);
  const sel = { ...plan, scope: 'selection' };
  assert.deepEqual(ids(IP.updatedRows(sel, current, { rows: new Map(), fileOrder: true }, newIds)), ['cm-1', 'cm-2']);
});

test('in the editor’s draft the new order and the new rows are one step; one undo restores', () => {
  const spec = GC.MATRIX_SPEC;
  const d = new D.Draft(spec, [1, 2, 3].map((k) => ({ id: 'cm-' + k, cells: { 'd-port': String(k) } })));
  d.applyUpdates([], [{ 'd-port': '9' }], [], [{ id: 'cm-3' }, { added: 0 }, { id: 'cm-1' }, { id: 'cm-2' }]);
  assert.deepEqual(d.rows.map((r) => r.cells['d-port']), ['3', '9', '1', '2']);
  assert.equal(d.undo(), true);
  assert.deepEqual(d.rows.map((r) => r.id), ['cm-1', 'cm-2', 'cm-3']);
  d.applyUpdates([], [], [], [{ id: 'cm-2' }, { id: 'cm-1' }, { id: 'cm-3' }]);
  assert.deepEqual(d.rows.map((r) => r.id), ['cm-2', 'cm-1', 'cm-3'], 'an order alone is a step too');
});
