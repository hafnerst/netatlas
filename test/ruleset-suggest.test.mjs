// What the ruleset grid's name cells offer and what a pick writes (model/rule-suggest.ts): a filter group cell offers
// filter groups and never zones, a NAT interface cell only interfaces, and everything offered passes the reference checks.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { load } from './helpers.mjs';

const RS = load('model/rule-suggest.js');
const R = load('model/ruleset.js');

const names = {
  devices: ['fw1', 'web'],
  networks: [{ id: 'lan', cidr: '10.0.0.0/24' }],
  interfaces: ['eth0', 'eth1'],
  zones: ['test-zone'],
  groups: ['from-wan', 'from-lan'],
  ipsec: ['ipsec:partner'],
};
const values = (id, kind) => RS.cellSuggestions({ id, kind }, names).map((s) => s.value);
const ctx = { device: 'fw1', interfaces: names.interfaces, physical: names.interfaces, zones: names.zones, groups: names.groups, ipsec: names.ipsec };

test('filter-group offers the filter groups; ingress and egress offer interfaces and zones', () => {
  assert.deepEqual(values('filter-group', 'group'), ['from-wan', 'from-lan']);
  assert.deepEqual(values('ingress', 'place'), ['ANY', 'eth0', 'eth1', 'test-zone', 'ipsec:partner']);
  assert.deepEqual(values('egress', 'place'), ['ANY', 'eth0', 'eth1', 'test-zone']);
  assert.deepEqual(values('network-interface', 'iface'), ['eth0', 'eth1']);
  assert.deepEqual(values('s-host', 'host'), ['ANY', 'fw1', 'web', 'lan', 'eth0', 'eth1', 'test-zone']);
});

test('nothing offered for a reference column is refused by the reference checks', () => {
  const cases = [['communication_matrix', 'filter-group', 'group'], ['communication_matrix', 'ingress', 'place'], ['communication_matrix', 'egress', 'place'], ['nat_rules', 'network-interface', 'iface']];
  for (const [ruleset, id, kind] of cases) {
    const offered = values(id, kind);
    assert.ok(offered.length, id);
    for (const v of offered) assert.deepEqual(R.refProblems(ruleset, { id: 'x', [id]: v }, ctx).filter((p) => p.column === id), [], `${id}: ${v}`);
  }
});

test('a picked NAT host fills the address beside it only when that cell is empty', () => {
  for (const [host, address] of [['s-host', 'nat-ip'], ['d-host', 'translation-ip']]) {
    const cells = [{ col: host, value: 'web' }, { col: address, value: '10.0.0.5' }];
    assert.deepEqual(RS.pickedCells('nat_rules', {}, host, cells), cells);
    assert.deepEqual(RS.pickedCells('nat_rules', { [address]: '192.0.2.9' }, host, cells), [cells[0]], host);
    // chosen in the address cell, or in the matrix: what the choice names is written
    assert.deepEqual(RS.pickedCells('nat_rules', { [address]: '192.0.2.9' }, address, cells), cells);
    assert.deepEqual(RS.pickedCells('communication_matrix', { [address]: '192.0.2.9' }, host, cells), cells);
  }
});
