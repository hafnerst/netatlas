// The hosts view's model (model/rule-hosts.ts) and the shared plan (model/rule-plan.ts): usage across both rulesets, the
// separate Rename host / Change address plans, conflicts, proposed matches, and the plan of added / changed / removed /
// moved / unchanged / conflicting rows.
import test from 'node:test';
import assert from 'node:assert/strict';
import { MATRIX_SPEC, NAT_SPEC } from '../build/js/model/grid-columns.js';
import { hostUsage, planRename, planAddress, proposeMatches, planMatches, applyChanges, addrShape } from '../build/js/model/rule-hosts.js';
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
const lists = [{ kind: 'communication_matrix', rows: matrix }, { kind: 'nat_rules', rows: nat }];
const env = {
  ref: (t) => (t === 'web1' ? { kind: 'device', addresses: ['10.0.0.5/32'] } : t === 'lan' ? { kind: 'network', cidr: '10.0.0.0/24' } : null),
  owners: (a) => (a === '10.0.0.9' ? ['pc1', 'pc2'] : a === '10.0.1.7' ? ['dbsrv'] : []),
};

test('usage: labels across both rulesets, addresses by role and shape kept apart', () => {
  const us = hostUsage(lists, env);
  const web = us.find((u) => u.label === 'web');
  assert.deepEqual(web.rows, { communication_matrix: ['cm-1', 'cm-2'], nat_rules: ['nat-1'] });
  const shapes = web.addresses.map((a) => `${a.role}:${a.value}:${a.shape}`);
  assert.deepEqual(shapes, ['s-ip:10.0.0.0/24:prefix', 's-ip:10.0.0.5/32:exact', 'nat-ip:203.0.113.5:exact']);
  // the public NAT address and the translation target are not the host's own addresses: one exact own address, no conflict
  assert.equal(web.conflict, '');
  assert.ok(!web.addresses.some((a) => a.role === 'translation-ip'));
  assert.ok(us.find((u) => u.label === 'lan').model.kind === 'network');
});

test('a label with several exact addresses is a conflict; a model name with another address too', () => {
  const two = [{ kind: 'communication_matrix', rows: [row('cm-1', { 's-host': 'x', 's-ip': '10.0.0.1/32' }), row('cm-2', { 'd-host': 'x', 'd-ip': '10.0.0.2/32' })] }];
  assert.match(hostUsage(two, env)[0].conflict, /stands for 2 addresses/);
  const mdl = [{ kind: 'communication_matrix', rows: [row('cm-1', { 's-host': 'web1', 's-ip': '10.9.9.9/32' })] }];
  assert.match(hostUsage(mdl, env)[0].conflict, /not an address of/);
  assert.equal(hostUsage([{ kind: 'communication_matrix', rows: [row('cm-1', { 's-host': 'web1', 's-ip': '10.0.0.5/32' })] }], env)[0].conflict, '');
});

test('Rename host changes host cells only, in both rulesets; never merges onto an existing label', () => {
  const p = planRename(lists, env, 'web', 'web-frontend');
  assert.deepEqual(p.refused, []);
  assert.deepEqual(p.changes.map((c) => `${c.kind}:${c.id}:${c.col}`).sort(), ['communication_matrix:cm-1:s-host', 'communication_matrix:cm-2:s-host', 'nat_rules:nat-1:d-host']);
  assert.ok(p.changes.every((c) => c.col === 's-host' || c.col === 'd-host'));
  const m = applyChanges('communication_matrix', matrix, p.changes);
  assert.equal(m[0].cells['s-host'], 'web-frontend');
  assert.equal(m[0].cells['s-ip'], '10.0.0.5/32', 'the address stays');
  assert.equal(matrix[0].cells['s-host'], 'web', 'the input is not changed');
  assert.match(planRename(lists, env, 'web', 'db').refused[0], /merge two hosts/);
  assert.match(planRename(lists, env, 'web', '').refused[0], /empty/);
  assert.match(planRename(lists, env, 'web', 'web').refused[0], /the old one/);
  assert.match(planRename(lists, env, 'nobody', 'x').refused.join(' '), /No row uses/);
  // a model object that does not hold the row's address is refused
  assert.match(planRename([{ kind: 'communication_matrix', rows: [row('cm-1', { 's-host': 'a', 's-ip': '10.7.7.7/32' })] }], env, 'a', 'web1').refused[0], /does not hold/);
});

test('Change address changes the chosen address cells only, one role and one shape at a time', () => {
  const web = hostUsage(lists, env).find((u) => u.label === 'web');
  const exact = web.addresses.find((a) => a.role === 's-ip' && a.shape === 'exact');
  const p = planAddress(lists, [exact], '10.0.0.6/32');
  assert.deepEqual(p.refused, []);
  assert.deepEqual(p.changes.map((c) => [c.id, c.col, c.before, c.after]), [['cm-1', 's-ip', '10.0.0.5/32', '10.0.0.6/32']]);
  const prefix = web.addresses.find((a) => a.shape === 'prefix');
  assert.match(planAddress(lists, [exact, prefix], '10.0.0.6/32').refused[0], /one shape/);
  const pub = web.addresses.find((a) => a.role === 'nat-ip');
  assert.match(planAddress(lists, [exact, pub], '10.0.0.6/32').refused[0], /one kind/);
  assert.match(planAddress(lists, [exact], '10.0.0.6').refused[0], /no address range/);
  assert.match(planAddress(lists, [pub], '203.0.113.0/24').refused[0], /no single IPv4/);
  assert.deepEqual(planAddress(lists, [pub], '203.0.113.6').changes.map((c) => c.col), ['nat-ip']);
  assert.match(planAddress(lists, [exact], '10.0.0.5/32').refused[0], /Nothing would change/);
  assert.ok(planAddress(lists, [exact], '10.0.0.0/24').notes.some((n) => /prefix/.test(n)));
});

test('earlier literals: host cells that hold an address get proposed matches, ticked and decided by the person', () => {
  const props = proposeMatches(lists, env);
  assert.deepEqual(props.map((p) => [p.cell.id, p.literal, p.candidates]), [['cm-3', '10.0.0.9', ['pc1', 'pc2']]]);
  assert.match(planMatches([{ proposal: props[0], name: '' }]).refused[0], /choose which of pc1, pc2/);
  const ok = planMatches([{ proposal: props[0], name: 'pc1' }]);
  assert.deepEqual(ok.changes.map((c) => [c.id, c.col, c.before, c.after]), [['cm-3', 's-host', '10.0.0.9', 'pc1'], ['cm-3', 's-ip', '', '10.0.0.9/32']]);
  assert.ok(ok.notes.length === 1);
  // a prefix is a network, not a host: no proposal
  assert.deepEqual(proposeMatches([{ kind: 'communication_matrix', rows: [row('cm-1', { 's-host': '10.0.0.0/24' })] }], env), []);
});

test('address shapes: a /32 is exact, a shorter prefix is a prefix, ANY and empty are their own', () => {
  assert.equal(addrShape('s-ip', '10.0.0.5/32').shape, 'exact');
  assert.equal(addrShape('s-ip', '10.0.0.0/24').shape, 'prefix');
  assert.equal(addrShape('s-ip', 'any').shape, 'any');
  assert.equal(addrShape('s-ip', '').shape, 'empty');
  assert.equal(addrShape('s-ip', '10.0.0.5').shape, 'invalid');
  assert.equal(addrShape('nat-ip', '203.0.113.5').shape, 'exact');
  assert.equal(addrShape('d-ip', '2001:db8::1/128').shape, 'exact');
});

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
  const us = hostUsage([{ kind: 'communication_matrix', rows: big }], env);
  const p = planRename([{ kind: 'communication_matrix', rows: big }], env, 'h7', 'host7');
  const pl = planBetween(MATRIX_SPEC, big, applyChanges('communication_matrix', big, p.changes));
  assert.equal(us.length, 50);
  assert.equal(pl.counts.changed, 100);
  assert.ok(Date.now() - t < 3000);
});
