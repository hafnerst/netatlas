// The rulesets' contract (model/ruleset.ts): exact column ids and order, closed enums read in any case and written in
// contract spelling, the cell grammar of REQ §5 (CIDR/ANY, ports, one IPv4, one port, ICMP options), empty vs ANY,
// applicability, row and reference problems, row ids and the canonical text.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { load } from './helpers.mjs';

const R = load('model/ruleset.js');

test('the columns are the contract: ids, casing, order', () => {
  assert.deepEqual(R.columnIds('communication_matrix'), ['s-host', 's-ip', 's-port', 'd-host', 'd-ip', 'd-port', 'p-type', 'p-option-type', 'p-option-code', 'dir', 'action', 'ingress', 'egress', 'description', 'priority', 'filter-group', 'bandwith', 'max-latency', 'source', 'Comment']);
  assert.deepEqual(R.columnIds('nat_rules'), ['nat-type', 's-host', 'd-host', 'nat-ip', 'translation-ip', 'p-type', 'nat-port', 'translation-port', 'network-interface', 'Comment']);
  assert.deepEqual(R.rowKeys('nat_rules')[0], 'id');
  // every column has a legend; only priority, bandwith, max-latency and Comment may be empty
  for (const k of R.RULESET_KINDS) {
    for (const c of R.COLUMNS[k]) {
      assert.ok(c.legend.meaning && c.legend.values && c.legend.empty, c.id);
      assert.equal(c.empty === 'allowed', ['priority', 'bandwith', 'max-latency', 'Comment'].includes(c.id), c.id);
    }
  }
});

test('the closed lists, read in any case, out in contract spelling', () => {
  assert.deepEqual([...R.P_TYPES], ['TCP', 'UDP', 'ICMP', 'IPV4', 'IPV6', 'PIM', 'IGMP', 'GRE', 'AH', 'ESP', 'OSPF', 'SCTP']);
  assert.deepEqual([...R.ACTIONS], ['ACCEPT', 'ACCEPT_LOG', 'DENY', 'DENY_LOG', 'DENY_REDIRECT', 'REJECT', 'REJECT_LOG', 'INSPECT', 'LOG_ONLY']);
  assert.deepEqual([...R.PRIORITIES], ['LOW', 'MEDIUM', 'HIGH', 'INTEGRATION', 'DENY', 'LOG_DENY']);
  assert.deepEqual([...R.DIRS], ['UNI', 'BI', 'MC', 'BC']);
  assert.equal(R.parseEnum(R.ACTIONS, ' accept_log '), 'ACCEPT_LOG');
  assert.equal(R.parseEnum(R.P_TYPES, 'Tcp'), 'TCP');
  assert.equal(R.parseEnum(R.P_TYPES, 'ANY'), null, 'no ANY p-type');
  assert.equal(R.parseEnum(R.NAT_P_TYPES, 'icmp'), null);
  assert.equal(R.canonicalCell('communication_matrix', 'dir', 'bi'), 'BI');
  assert.equal(R.canonicalCell('communication_matrix', 's-ip', 'any'), 'ANY');
});

test('address ranges: CIDR or ANY, no bare address, no list, prefix kept', () => {
  assert.deepEqual(R.parseCidrCell('ANY'), { any: true });
  assert.deepEqual(R.parseCidrCell('any'), { any: true });
  assert.deepEqual(R.parseCidrCell('10.1.0.0/24'), { any: false, text: '10.1.0.0/24', hostBits: false });
  assert.deepEqual(R.parseCidrCell('10.1.0.5/24'), { any: false, text: '10.1.0.5/24', hostBits: true });
  assert.ok('text' in R.parseCidrCell('2001:db8::/32'));
  assert.match(R.parseCidrCell('10.1.0.5').problem, /bare address: write 10\.1\.0\.5\/32/);
  assert.match(R.parseCidrCell('10.1.0.0/24,10.2.0.0/24').problem, /one range/);
  assert.match(R.parseCidrCell('10.1.0.0/33').problem, /no address range/);
  assert.match(R.parseCidrCell('x'.repeat(100)).problem, /too long/);
});

test('ports: ANY, one, a list, one ascending range; never mixed; -1 0 65536 decimals reversed empty items refused', () => {
  assert.deepEqual(R.parsePortsCell('ANY'), { any: true });
  assert.deepEqual(R.parsePortsCell('443'), { any: false, ranges: [{ from: 443, to: 443 }] });
  assert.deepEqual(R.parsePortsCell('80, 443'), { any: false, ranges: [{ from: 80, to: 80 }, { from: 443, to: 443 }] });
  assert.deepEqual(R.parsePortsCell('1024-65535'), { any: false, ranges: [{ from: 1024, to: 65535 }] });
  for (const bad of ['-1', '0', '65536', '44.3', '443.0', '9000-8000', '80-80', '80,', ',80', '80,,443', '80,8000-8080', '', ' ', '+80', '080', '1-2-3', 'http']) {
    assert.ok('problem' in R.parsePortsCell(bad), `refused: "${bad}"`);
  }
  assert.ok('problem' in R.parsePortsCell(Array.from({ length: 65 }, (_, i) => i + 1).join(',')), 'over 64 items');
  assert.ok(R.portsHold(R.parsePortsCell('1024-65535'), 8080));
  assert.ok(!R.portsHold(R.parsePortsCell('80,443'), 8080));
});

test('one IPv4, one port, ICMP options, planning numbers', () => {
  assert.deepEqual(R.parseIpv4Cell('203.0.113.5'), { addr: '203.0.113.5' });
  for (const bad of ['203.0.113.5/32', 'ANY', '203.0.113.0-10', '2001:db8::1', '203.0.113.5,203.0.113.6', '']) assert.ok('problem' in R.parseIpv4Cell(bad), bad);
  assert.deepEqual(R.parsePortCell('8443'), { port: 8443 });
  for (const bad of ['-1', '0', '65536', '80,443', '1-2', 'ANY', '1.5']) assert.ok('problem' in R.parsePortCell(bad), bad);
  assert.deepEqual(R.parseIcmpCell('any'), { any: true });
  assert.deepEqual(R.parseIcmpCell('8'), { value: 8 });
  for (const bad of ['256', '-1', '08', '1.0', '']) assert.ok('problem' in R.parseIcmpCell(bad), bad);
  assert.deepEqual(R.parseNumberCell('2.5'), { value: 2.5 });
  for (const bad of ['-1', '10 Mbit/s', '1e3', '']) assert.ok('problem' in R.parseNumberCell(bad), bad);
});

const full = (o = {}) => ({ id: 'cm-1', 's-host': 'pc1', 's-ip': '10.0.0.0/24', 's-port': 'ANY', 'd-host': 'web', 'd-ip': '10.50.0.10/32', 'd-port': '443', 'p-type': 'TCP', dir: 'UNI', action: 'ACCEPT', ingress: 'ANY', egress: 'ANY', description: 'web', 'filter-group': 'all', source: 'T-1', ...o });

test('rowProblems: a full row has none; empty warns (never ANY); only four fields may be empty', () => {
  assert.deepEqual(R.rowProblems('communication_matrix', full()), []);
  const p = R.rowProblems('communication_matrix', full({ 's-ip': '', description: ' ' }));
  assert.deepEqual(p.map((x) => [x.column, x.severity]), [['s-ip', 'warning'], ['description', 'warning']]);
  assert.match(p[0].message, /never ANY/);
  assert.deepEqual(R.matchingGaps('communication_matrix', full({ 's-ip': '' })), ['s-ip is empty']);
  assert.deepEqual(R.matchingGaps('communication_matrix', full({ description: '' })), [], 'description is no matching field');
  // ICMP: options warn when empty; outside ICMP they must stay empty; ports don't apply to ICMP
  const icmp = full({ 'p-type': 'icmp', 's-port': '', 'd-port': '' });
  assert.deepEqual(R.rowProblems('communication_matrix', icmp).map((x) => x.column), ['p-option-type', 'p-option-code']);
  assert.deepEqual(R.rowProblems('communication_matrix', { ...icmp, 'p-option-type': '8', 'p-option-code': 'ANY' }), []);
  const bad = R.rowProblems('communication_matrix', full({ 'p-option-type': '8' }));
  assert.deepEqual(bad.map((x) => [x.column, x.severity]), [['p-option-type', 'error']]);
  // invalid cells: errors, with column, value and expected
  const e = R.rowProblems('communication_matrix', full({ 'd-port': '65536', action: 'allow', 's-ip': '10.0.0.1' }));
  assert.deepEqual(e.map((x) => x.column), ['s-ip', 'd-port', 'action']);
  assert.ok(e.every((x) => x.severity === 'error' && x.expected && x.value));
  // host bits: kept, a warning
  assert.deepEqual(R.rowProblems('communication_matrix', full({ 's-ip': '10.0.0.5/24' })).map((x) => x.severity), ['warning']);
  // ids
  assert.deepEqual(R.rowProblems('communication_matrix', full({ id: undefined })).map((x) => [x.column, x.severity]), [['id', 'error']]);
  assert.deepEqual(R.rowProblems('communication_matrix', full({ id: 'nat-3' })).map((x) => x.column), ['id']);
  // a cell over the cap is refused unread
  assert.deepEqual(R.rowProblems('communication_matrix', full({ description: 'x'.repeat(R.CELL_MAX + 1) })).map((x) => x.severity), ['error']);
});

test('NAT rows: DNAT needs its ports; SNAT has none, and may name a network instead of nat-ip', () => {
  const dnat = { id: 'nat-1', 'nat-type': 'dnat', 's-host': 'internet', 'd-host': 'web', 'nat-ip': '203.0.113.2', 'translation-ip': '10.50.0.10', 'p-type': 'tcp', 'nat-port': '443', 'translation-port': '8443', 'network-interface': 'dmz' };
  assert.deepEqual(R.rowProblems('nat_rules', dnat), []);
  assert.deepEqual(R.rowProblems('nat_rules', { ...dnat, 'nat-port': '' }).map((x) => [x.column, x.severity]), [['nat-port', 'warning']]);
  assert.deepEqual(R.rowProblems('nat_rules', { ...dnat, 'p-type': 'ICMP' }).map((x) => x.column), ['p-type']);
  const snat = { id: 'nat-2', 'nat-type': 'SNAT', 's-host': 'net-lan', 'd-host': 'internet', 'translation-ip': '203.0.113.2', 'p-type': 'UDP', 'network-interface': 'lan' };
  assert.deepEqual(R.rowProblems('nat_rules', snat), []);
  assert.deepEqual(R.rowProblems('nat_rules', { ...snat, 'nat-port': '53' }).map((x) => [x.column, x.severity]), [['nat-port', 'error']]);
  const ctx = { device: 'r1', interfaces: ['lan', 'wan'], physical: ['lan', 'wan'], zones: [], groups: [], host: (t) => (t === 'net-lan' ? { kind: 'network', cidr: '192.168.0.0/16' } : null) };
  assert.deepEqual(R.refProblems('nat_rules', snat, ctx), []);
  assert.deepEqual(R.refProblems('nat_rules', { ...snat, 's-host': 'lan hosts' }, ctx).map((x) => [x.column, x.severity]), [['nat-ip', 'warning']]);
  assert.deepEqual(R.refProblems('nat_rules', { ...snat, 'network-interface': 'eth9' }, ctx).map((x) => x.column), ['network-interface']);
  assert.deepEqual(R.matchingGaps('nat_rules', snat), []);
  assert.deepEqual(R.matchingGaps('nat_rules', { ...snat, 'p-type': '' }), ['p-type is empty']);
});

test('refProblems: interfaces, zones, groups; DENY_REDIRECT egress is a physical port', () => {
  const ctx = { device: 'fw1', interfaces: ['outside', 'dmz', 'lo0'], physical: ['outside', 'dmz'], zones: ['inside'], groups: ['all'] };
  assert.deepEqual(R.refProblems('communication_matrix', full({ ingress: 'outside', egress: 'inside' }), ctx), []);
  assert.deepEqual(R.refProblems('communication_matrix', full({ ingress: 'eth7', 'filter-group': 'web' }), ctx).map((x) => x.column), ['ingress', 'filter-group']);
  assert.deepEqual(R.refProblems('communication_matrix', full({ action: 'DENY_REDIRECT', egress: 'dmz' }), ctx), []);
  for (const eg of ['lo0', 'ANY', 'inside']) assert.deepEqual(R.refProblems('communication_matrix', full({ action: 'deny_redirect', egress: eg }), ctx).map((x) => x.column), ['egress'], eg);
});

test('ids: parse, next = highest + 1 per prefix over the whole model, never by position', () => {
  assert.deepEqual(R.parseRowId('cm-12'), { kind: 'communication_matrix', n: 12 });
  assert.deepEqual(R.parseRowId('nat-1'), { kind: 'nat_rules', n: 1 });
  for (const bad of ['cm-0', 'cm-01', 'cm-', 'cm-1a', 'CM-1', 'r1', 'cm--1']) assert.equal(R.parseRowId(bad), null, bad);
  assert.equal(R.nextId('communication_matrix', []), 'cm-1');
  assert.equal(R.nextId('communication_matrix', ['cm-3', 'cm-10', 'nat-40', 'x']), 'cm-11');
  assert.equal(R.nextId('nat_rules', ['cm-3', 'nat-2']), 'nat-3');
  assert.deepEqual(R.nextIds('nat_rules', ['nat-2'], 3), ['nat-3', 'nat-4', 'nat-5']);
});

test('canonical text: contract order, canonical spelling, U+001F; ids out of it', () => {
  const a = R.rowCanonical('communication_matrix', full({ action: 'accept', dir: 'uni', 's-port': 'any' }));
  const b = R.rowCanonical('communication_matrix', full({ id: 'cm-9' }));
  assert.equal(a, b);
  assert.equal(a.split('\u001f').length, 20);
  assert.equal(a.split('\u001f')[0], 'pc1');
  assert.notEqual(R.rowCanonical('communication_matrix', full({ 'd-port': '8443' })), b);
});

test('parsers stay linear on long hostile cells', () => {
  const t0 = Date.now();
  const long = '1'.repeat(200000);
  R.parsePortsCell(long);
  R.parseCidrCell(long);
  R.parseIpv4Cell(long);
  R.parseNumberCell(long);
  R.parseIcmpCell(long);
  R.rowProblems('communication_matrix', full({ 'd-port': ','.repeat(100000), description: ' '.repeat(100000) + 'x' }));
  R.cellText(' '.repeat(200000));
  assert.ok(Date.now() - t0 < 500);
});
