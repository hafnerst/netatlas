// The shared test vectors of the ruleset cell rules (test/fixtures/ruleset-vectors.json): inputs (a cell, its column and the row's
// protocol / NAT type) and the verdict the TypeScript rules (src/model/ruleset.ts rowProblems) give. The VBA module
// (src/model/ruleset-vba.ts) must give the same verdict for each: test/ruleset-vba.test.mjs runs the pure VBA as
// JavaScript against them, and the self-check macro runs them inside Excel (the one manual check).
//
//   node scripts/ruleset-vectors.mjs --write    rewrite the fixture from the built rules (npm run build first)
//
// The id vectors (column netatlas-id) are written by hand: their reference is model/sheet-ids.ts parseIdCell, which a
// test compares when that file exists.
import { readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
export const FIXTURE = join(root, 'test', 'fixtures', 'ruleset-vectors.json');
const require = createRequire(import.meta.url);

const V = (kind, column, value, ptype = '', nattype = '', optype = '') => (optype ? { kind, column, value, ptype, nattype, optype } : { kind, column, value, ptype, nattype });
const cm = (column, values, ptype = '', optype = '') => values.map((v) => V('communication_matrix', column, v, ptype, '', optype));
const nat = (column, values, nattype = '') => values.map((v) => V('nat_rules', column, v, '', nattype));

const ADDR = ['ANY', 'any', ' ANY ', '10.1.0.0/24', '10.1.0.5/32', '10.1.0.5/24', '0.0.0.0/0', '255.255.255.255/32', '10.0.0.0/33', '10.0.0.0/-1', '10.0.0.0/', '/24', '10.0.0.5', '2001:db8::1', '2001:db8::/32', '2001:db8::1/128', '2001:db8::1/129', '::/0', '::1/128', '1::2::3/64', '1:2:3:4:5:6:7:8/64', '1:2:3:4:5:6:7:8:9/64', '1:2:3:4:5:6:7/64', '1:2:3:4::5:6:7:8/64', '1:2:3:4:5:6:7::/64', '::2:3:4:5:6:7:8/64', '1:2:3:4:5:6:7:8::/64', '1::2:3:4:5:6:7:8/64', '::/129', '::ffff:1.2.3.4/32', '1:2:3:4:5:6:1.2.3.4/96', '1:2:3:4:5:6:7:1.2.3.4/96', '12345::1/64', '1:2:3:4:5:6:7:8/0', 'fe80::1%eth0/64', '::ffff:1.2.3.4/96', '::ffff:1.2.3/96', 'g::1/64', '1:::2/64', ':1::2/64', '10.0.0.0/24, 10.1.0.0/24', '10.0.0.0/24;10.1.0.0/24', '10.0.0.0/24 10.1.0.0/24', '10.0.00.0/24', '010.0.0.0/24', '256.0.0.0/24', '10.0.0/24', '10.0.0.0.0/24', '10.0.0.0/024', '10.0.0.0/0024', '10.0.0.0/2a', 'host/24', 'a'.repeat(65), '10.0.0.0/8', '172.16.0.0/12', '192.168.1.1/32', '192.168.1.1/31'];
const PORTS = ['ANY', 'any', '443', '80,443', '80, 443', '1024-65535', '1024 - 65535', '65535', '65536', '0', '1', '-1', '1.5', '08', '00', '0443', '+80', '80,', ',80', '80,,443', '80-', '-80', '80-80', '443-80', '80-443-8080', '80,443-8080', '80-443,8080', '1-2,3', 'abc', '1e3', '0x50', ' 80 ', '80 443', '12345', '123456', Array.from({ length: 64 }, (_, i) => i + 1).join(','), Array.from({ length: 65 }, (_, i) => i + 1).join(','), '1'.repeat(400)];
const ICMP = ['ANY', 'any', '0', '8', '255', '256', '999', '1000', '08', '-1', '1.5', 'x', '', ' 8 ', '8 ', '00'];
const IPV4 = ['203.0.113.5', '0.0.0.0', '255.255.255.255', '256.1.1.1', '1.2.3', '1.2.3.4.5', '01.2.3.4', '1.2.3.4/24', 'ANY', 'any', '10.0.0.1, 10.0.0.2', '2001:db8::1', 'a.b.c.d', ' 10.0.0.1 ', '1234567890123456', '1.2.3.'];
const PORT1 = ['443', '1', '65535', '0', '65536', '08', 'ANY', '80,443', '80-90', '-1', '1.5', ' 443 ', 'x'.repeat(30), '123456'];
const NUMBER = ['0', '10', '1.5', '100.25', '-1', '+1', '1e3', '1,5', '5 Mbit', '.5', '5.', '1.2.3', '12345678901234567890', '123456789012345678901', ' 7 ', 'abc', '0.0'];
const ENUM = (list) => list.concat(list.map((x) => x.toLowerCase()), [' ' + list[0] + ' ', 'NOPE', 'Tcp', 'tcp ', list[0] + list[0], 'x'.repeat(33), 'x'.repeat(45), 'x'.repeat(12)]);
const P_TYPES = ['TCP', 'UDP', 'ICMP', 'IPV4', 'IPV6', 'PIM', 'IGMP', 'GRE', 'AH', 'ESP', 'OSPF', 'SCTP'];
const TEXT = ['', 'a text', ' x ', 'y'.repeat(100)];
const LONG = ['z'.repeat(4096), 'z'.repeat(4097)];
const ID_VECTORS = [
  ['', ''],
  ['  ', ''],
  ['cm-1@0123abcd', ''],
  ['cm-12@0123ABCD', ''],
  ['nat-3@ffffffff', ''],
  ['a.b-c_d@00000000', ''],
  ['cm-1', 'W|"netatlas-id" holds no "@": expected <id>@<8 hex digits>, as exported.'],
  ['@0123abcd', 'W|"netatlas-id" holds an id that is not one (letters, digits, "_", "." and "-", at most 64).'],
  ['cm 1@0123abcd', 'W|"netatlas-id" holds an id that is not one (letters, digits, "_", "." and "-", at most 64).'],
  ['-cm@0123abcd', 'W|"netatlas-id" holds an id that is not one (letters, digits, "_", "." and "-", at most 64).'],
  ['.cm@0123abcd', 'W|"netatlas-id" holds an id that is not one (letters, digits, "_", "." and "-", at most 64).'],
  ['a'.repeat(65) + '@0123abcd', 'W|"netatlas-id" holds an id that is not one (letters, digits, "_", "." and "-", at most 64).'],
  ['cm-1@0123abc', 'W|"netatlas-id" holds a baseline that is not 8 hex digits.'],
  ['cm-1@0123abcde', 'W|"netatlas-id" holds a baseline that is not 8 hex digits.'],
  ['cm-1@0123abcg', 'W|"netatlas-id" holds a baseline that is not 8 hex digits.'],
  ['cm-1@', 'W|"netatlas-id" holds a baseline that is not 8 hex digits.'],
];

/** The inputs of every vector, without their verdicts. */
export function inputs() {
  const out = [];
  // communication matrix
  out.push(...cm('s-ip', ADDR), ...cm('d-ip', ADDR.filter((_, i) => i % 3 === 0)), ...cm('s-ip', ['', '   ']), ...cm('d-ip', LONG));
  for (const col of ['s-port', 'd-port']) {
    out.push(...cm(col, PORTS, 'TCP'), ...cm(col, PORTS.slice(0, 12), 'UDP'), ...cm(col, PORTS.slice(0, 8), 'SCTP'), ...cm(col, LONG, 'TCP'));
    for (const p of ['ICMP', 'IPV4', 'GRE', 'ESP']) out.push(...cm(col, ['', 'ANY', 'any', '443', ' 80 '], p));
    out.push(...cm(col, ['', '443', 'ANY'], ''), ...cm(col, ['', '443'], 'nope'), ...cm(col, ['', ' ', '\t'], 'TCP'));
  }
  for (const col of ['p-option-type', 'p-option-code']) {
    out.push(...cm(col, ICMP, 'ICMP'), ...cm(col, ICMP, 'icmp'));
    for (const p of ['TCP', 'UDP', 'IPV4', 'SCTP', '']) out.push(...cm(col, ['', '8', 'ANY'], p));
  }
  // IPv6 extension headers: p-option-type is the Next Header number, p-option-code the routing type (only with 43)
  out.push(...cm('p-option-type', ['', 'ANY', 'any', '0', '43', '44', '60', '255', '256', '-1', 'x', ' 43 '], 'IPV6'), ...cm('p-option-type', ['43', ''], 'ipv6'));
  for (const op of ['', '43', ' 43 ', '043', 'ANY', '44', '0x2b', 'x']) out.push(...cm('p-option-code', ['', '0', '255', '256', 'ANY', 'any', 'x', ' 1 '], 'IPV6', op));
  for (const op of ['', '43', '8']) out.push(...cm('p-option-code', ['', '0', 'ANY'], 'ICMP', op), ...cm('p-option-code', ['0', ''], 'TCP', op), ...cm('p-option-code', ['0', ''], '', op));
  // the ICMP code follows its type: a type's own codes, ANY, none without a numeric type; a type not in the table takes any
  // code; ICMPv6's type 4 (parameter problem) codes 0-10 are accepted too
  for (const op of ['0', '3', '4', '5', '9', '11', '12', '43', '200', 'ANY', 'any', ' 3 ', '03', 'x', '256'])
    out.push(...cm('p-option-code', ['0', '1', '3', '4', '10', '11', '15', '16', '255', 'ANY', '', '03', 'x'], 'ICMP', op));
  out.push(...cm('p-option-code', ['3', '0'], 'icmp', '8'), ...cm('p-option-code', [' 3 '], 'ICMP', '3'));
  out.push(...cm('p-type', ENUM(P_TYPES)), ...cm('p-type', ['']));
  out.push(...cm('dir', ENUM(['UNI', 'BI', 'MC', 'BC'])), ...cm('dir', ['']));
  out.push(...cm('action', ENUM(['ACCEPT', 'ACCEPT_LOG', 'DENY', 'DENY_LOG', 'DENY_REDIRECT', 'REJECT', 'REJECT_LOG', 'INSPECT', 'LOG_ONLY'])), ...cm('action', ['']));
  // Unicode look-alikes that String.toUpperCase would map onto ASCII (dotless i, long s, the Kelvin sign): refused, as in the VBA
  out.push(...cm('action', ['\u0131nspect', 'deny_red\u0131rect', 'ACCEPT\u212a']), ...cm('p-type', ['\u017fctp', '\u0131pv4', 'ESP\u017f']));
  out.push(...cm('s-ip', ['\u0430ny', 'ANY\u0131']), ...cm('d-port', ['\u0430ny'], 'TCP'), ...cm('p-option-type', ['\u0430ny'], 'ICMP'));
  out.push(...nat('nat-type', ['\u017fnat', 'dnat\u0131']));
  out.push(...cm('priority', ENUM(['LOW', 'MEDIUM', 'HIGH', 'INTEGRATION', 'DENY', 'LOG_DENY'])), ...cm('priority', ['']));
  for (const col of ['bandwith', 'max-latency']) out.push(...cm(col, NUMBER), ...cm(col, ['', '   ']));
  for (const col of ['s-host', 'd-host', 'ingress', 'egress', 'description', 'filter-group', 'source', 'Comment']) out.push(...cm(col, TEXT));
  out.push(...cm('description', LONG), ...cm('Comment', LONG), ...nat('Comment', LONG));
  // NAT rules
  out.push(...nat('nat-type', ENUM(['DNAT', 'SNAT', 'NO_NAT'])), ...nat('nat-type', ['']));
  for (const col of ['nat-ip', 'translation-ip']) for (const t of ['', 'DNAT', 'SNAT', 'NO_NAT']) out.push(...nat(col, IPV4.concat(['', '   ']), t));
  // a translation-ip that names an interface (masquerade), and what is none
  for (const t of ['DNAT', 'SNAT', 'NO_NAT']) out.push(...nat('translation-ip', ['eth0', 'Gi0/0/0', '1/1/1', 'Gi0/0/0.100', 'eth0, eth1', 'eth0:1', 'eth 0', 'e'.repeat(64), 'e'.repeat(65)], t));
  out.push(...nat('p-type', ENUM(['TCP', 'UDP', 'ANY']).concat(['ICMP', 'SCTP', ''])));
  out.push(...nat('p-type', ['TCP,UDP', 'UDP,TCP', 'udp, tcp', ' tcp , udp ', 'TCP,', ',UDP', 'TCP,TCP', 'TCP;UDP', 'TCP UDP', 'TCP,UDP,TCP', 'TCP,ICMP']), ...cm('p-type', ['TCP,UDP', 'UDP,TCP']));
  for (const t of ['DNAT', 'dnat', 'SNAT', 'NO_NAT']) out.push(...nat('network-interface', ['', ' ', 'eth0'], t));
  for (const col of ['nat-port', 'translation-port']) for (const t of ['', 'DNAT', 'SNAT', 'NO_NAT']) out.push(...nat(col, PORT1.concat(['', '  ']), t));
  for (const col of ['nat-port', 'translation-port']) for (const p of ['ANY', 'any', 'TCP']) out.push(...['', '443'].map((v) => V('nat_rules', col, v, p, 'DNAT')));
  for (const col of ['s-host', 'd-host', 'network-interface', 'Comment']) out.push(...nat(col, TEXT));
  // the plain "id" column (the editor's header): a row id of the ruleset, blank, or a warning
  const ALIAS = ['', '  ', 'cm-1', ' cm-12 ', 'cm-0', 'cm-01', 'cm-', 'cm-1x', 'CM-1', 'nat-1', 'nat-7', 'cm-1@0123abcd', 'cm-' + '9'.repeat(15), 'cm-' + '9'.repeat(16), 'r1', 'x'.repeat(50)];
  for (const kind of ['communication_matrix', 'nat_rules']) for (const value of ALIAS) out.push({ kind, column: 'id', value, ptype: '', nattype: '' });
  // the netatlas-id cell (both rulesets)
  for (const [value, expect] of ID_VECTORS) out.push({ kind: 'any', column: 'netatlas-id', value, ptype: '', nattype: '', expect });
  return out;
}

/** The verdict of the TypeScript rules for an input: "", "W|message" or "E|message" (the column's own problem only). */
export function verdict(R, v) {
  if (v.kind === 'any') return v.expect;
  if (v.column === 'id') {
    const p = R.idAliasProblem(v.kind, v.value);
    return p ? 'W|' + p : '';
  }
  const row = { id: v.kind === 'nat_rules' ? 'nat-1' : 'cm-1', [v.column]: v.value };
  if (v.kind === 'communication_matrix') {
    row['p-type'] = v.ptype;
    if (v.optype && v.column !== 'p-option-type') row['p-option-type'] = v.optype;
  }
  else {
    row['nat-type'] = v.nattype;
    if (v.ptype) row['p-type'] = v.ptype;
  }
  if (v.column === 'p-type' || v.column === 'nat-type') row[v.column] = v.value;
  const problems = R.rowProblems(v.kind, row).filter((p) => p.column === v.column);
  if (problems.length === 0) return '';
  const worst = problems.find((p) => p.severity === 'error') || problems[0];
  return (worst.severity === 'error' ? 'E|' : 'W|') + worst.message;
}

/** The fixture's text: every character beyond ASCII as a \\u escape, so a look-alike is visible in a review. */
export const fixtureText = (all) => JSON.stringify(all, null, 1).replace(/[\u007f-\uffff]/g, (c) => '\\u' + c.charCodeAt(0).toString(16).padStart(4, '0')) + '\n';

/** All vectors, with their verdicts, from the built rules (build/js). */
export function build(R = require(join(root, 'build', 'js', 'model', 'ruleset.js'))) {
  return inputs().map((v) => ({ ...v, expect: v.kind === 'any' ? v.expect : verdict(R, v) }));
}

if (process.argv[1] && process.argv[1].endsWith('ruleset-vectors.mjs')) {
  if (process.argv.includes('--write')) {
    const all = build();
    writeFileSync(FIXTURE, fixtureText(all));
    console.log(`wrote ${all.length} vectors to test/fixtures/ruleset-vectors.json`);
  } else console.log(readFileSync(FIXTURE, 'utf8').length + ' bytes in the fixture; --write to rewrite it');
}
