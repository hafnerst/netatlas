// The model's host list (`hosts:`, DECISIONS-RS-UX D2–D4): validation, the marks a row's host cells get against it
// (one DOM-free function for the editor and validation), and the ModelDoc operations, one undo step each, with
// "Update rules too" changing the rules in the same step.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { load, validate, root } from './helpers.mjs';

const H = load('model/host-list.js');
const RC = load('model/ruleset-ctx.js');
const FP = load('model/fingerprint.js');
const ED = load('editor/document.js');
const docOf = (t) => ED.ModelDoc.fromText(t, 'x.yaml', 'file').doc;

const BASE = (hosts, rows) => `netatlas: 1
title: hosts
${hosts}devices:
  - id: fw
    type: firewall
    interfaces: [{id: in, ip: 10.1.0.1/24}, {id: out, ip: 192.0.2.1/24}]
    policy: {enabled: true, default_action: deny, filter_groups: [{name: all, bind: [{at: ANY, dir: in}]}]}
    communication_matrix:
${rows}  - id: srv
    type: server
    interfaces: [{id: eth0, ip: 10.1.0.20/24}]
`;
const ROW = (id, sh, sip, dh, dip) => `      - {id: ${id}, s-host: ${sh}, s-ip: ${sip}, s-port: ANY, d-host: ${dh}, d-ip: ${dip}, d-port: "443", p-type: TCP, dir: UNI, action: ACCEPT, ingress: ANY, egress: ANY, filter-group: all, description: d, source: s}\n`;
const ROWS = ROW('cm-1', 'WEB01', '10.1.0.10/32', 'DB01', '10.1.0.30/32') + ROW('cm-2', 'web01', '10.1.0.11/32', 'db01', '10.1.0.30/32') + ROW('cm-3', 'App1', '10.1.0.40/32', 'db01', '10.1.0.30/32');
const LIST = 'hosts:\n  - {name: WEB01, ip: 10.1.0.10, description: Web server}\n  - {name: Mail, ip: 10.1.0.0/24}\n';

const load2 = (t) => validate.loadModel(t);
const msgs = (list) => list.map((e) => e.message);

test('hosts: names unique ignoring case, ip one address or prefix, unknown keys and ANY refused', () => {
  const ok = load2(BASE(LIST, ROWS));
  assert.deepEqual(msgs(ok.errors), []);
  assert.deepEqual(ok.model.hosts, [{ name: 'WEB01', ip: '10.1.0.10', description: 'Web server' }, { name: 'Mail', ip: '10.1.0.0/24' }]);
  const bad = load2(BASE('hosts:\n  - {name: WEB01, ip: 10.1.0.10}\n  - {name: web01, ip: 10.1.0.11}\n  - {name: x, ip: 10.257.0.1}\n  - {name: y, ip: "10.1.0.1/33"}\n  - {name: z, ip: "10.1.0.1, 10.1.0.2"}\n  - {name: ANY, ip: 10.1.0.1}\n  - {name: v6, ip: "2001:db8::/32", port: 80}\n  - {ip: 10.1.0.9}\n', ROWS));
  const e = msgs(bad.errors).join('\n');
  assert.match(e, /host "web01" is listed as "WEB01" already: names are unique ignoring case/);
  assert.match(e, /"10\.257\.0\.1" is no IPv4 or IPv6 address/);
  assert.match(e, /"10\.1\.0\.1\/33" is no IPv4 or IPv6 prefix/);
  assert.match(e, /one address or prefix per host: no lists/);
  assert.match(e, /ANY is no host name/);
  assert.match(e, /unknown key "port"/);
  assert.match(e, /missing required key "name"/);
  // a name that is a model id is allowed (suggested from the model's devices); a rule's cell with it stays a reference
  const ref = load2(BASE('hosts:\n  - {name: srv, ip: 10.1.0.20}\n', ROWS));
  assert.deepEqual(msgs(ref.errors), []);
  assert.ok(!ref.warnings.some((w) => /srv/.test(w.message)));
});

test('hosts: a model without the key keeps its fingerprint; a model with it has another', () => {
  const a = load2(BASE('', ROWS)).model;
  const b = load2(BASE(LIST, ROWS)).model;
  assert.deepEqual(a.hosts, []);
  assert.notEqual(FP.modelFingerprint(a), FP.modelFingerprint(b));
  const { hosts, ...without } = a;
  void hosts;
  assert.equal(FP.modelFingerprint(without), FP.modelFingerprint(a), 'an empty list is left out');
});

test('marks (D4): listed (address checked), another address, another case, other rows in another case, plain; references are never marked', () => {
  const m = load2(BASE(LIST, ROWS)).model;
  const ix = RC.modelHostIndex(m);
  const fw = m.index.devices.get('fw');
  const rows = fw.commMatrix;
  const mark = (r, c) => H.hostMark('communication_matrix', r, c, ix);
  assert.equal(mark(rows[0], 's-host').kind, 'listed');
  assert.equal(mark(rows[0], 's-host').host.name, 'WEB01');
  // case: the list writes WEB01; the fix is the list's spelling
  const c = mark(rows[1], 's-host');
  assert.deepEqual([c.kind, c.message, c.fix], ['case', 'The host list writes WEB01', { column: 's-host', value: 'WEB01' }]);
  // not listed: DB01 once, db01 twice — each spelling is told the other
  const o = mark(rows[0], 'd-host');
  assert.deepEqual([o.kind, o.message, o.fix], ['other-case', 'Written db01 in 2 other rules', { column: 'd-host', value: 'db01' }]);
  assert.equal(mark(rows[1], 'd-host').message, 'Written DB01 in 1 other rule');
  assert.equal(mark(rows[2], 's-host').kind, 'plain');
  // address: listed with another address; ANY, empty and invalid cells are never an address mark
  const other = { ...rows[0], 's-ip': '10.1.0.99/32' };
  const a = mark(other, 's-host');
  assert.deepEqual([a.kind, a.message, a.fix], ['address', 'WEB01 is 10.1.0.10 in the host list', { column: 's-ip', value: '10.1.0.10/32' }]);
  for (const v of ['ANY', '', '10.257.0.1/32']) assert.equal(mark({ ...rows[0], 's-ip': v }, 's-host').kind, 'listed', v);
  // a model reference is no host label, and ANY in any case is never marked (even when other rules write "any")
  assert.equal(mark({ ...rows[0], 's-host': 'srv' }, 's-host'), null);
  const anyIx = H.hostIndex([], [{ kind: 'communication_matrix', rows: [{ 's-host': 'any' }, { 's-host': 'ANY' }] }]);
  assert.equal(H.hostMark('communication_matrix', { 's-host': 'ANY' }, 's-host', anyIx), null);
  assert.equal(H.hostMark('communication_matrix', { 's-host': 'any' }, 's-host', anyIx), null);
  // the same warnings in validation and in the editor's problems (refProblems through the device's context)
  const w = msgs(load2(BASE(LIST, ROWS)).warnings).join('\n');
  assert.match(w, /s-host: The host list writes WEB01/);
  assert.match(w, /d-host: Written db01 in 2 other rules/);
  const ref = load('model/ruleset.js').refProblems('communication_matrix', other, RC.rulesetCtx(m, fw));
  assert.ok(ref.some((p) => p.column === 's-ip' && p.severity === 'warning' && /WEB01 is 10\.1\.0\.10 in the host list/.test(p.message)));
  // a draft's own index: the editor passes its rows in place of the device's
  const draft = RC.modelHostIndex(m, [{ kind: 'communication_matrix', rows: [rows[0], { ...rows[1], 'd-host': 'DB01' }] }]);
  assert.equal(H.hostMark('communication_matrix', rows[0], 'd-host', draft).kind, 'plain');
});

test('NAT rows: a DNAT row’s d-host is the inside server: a correct port forward has no warning, a wrong translation-ip has one', () => {
  const WEB = { name: 'WEB01', ip: '10.10.20.10' };
  const row = { id: 'nat-1', 'nat-type': 'DNAT', 's-host': 'ANY', 'd-host': 'WEB01', 'nat-ip': '203.0.113.5', 'translation-ip': '10.10.20.10', 'p-type': 'TCP', 'nat-port': '443', 'translation-port': '8443' };
  const ix = H.hostIndex([WEB], [{ kind: 'nat_rules', rows: [row] }]);
  assert.equal(H.hostMark('nat_rules', row, 'd-host', ix).kind, 'listed');
  assert.deepEqual(H.hostProblems('nat_rules', row, ix), []);
  // another server: the warning stands at translation-ip, and its fix never touches the outside address
  const off = { ...row, 'translation-ip': '10.10.20.11' };
  assert.deepEqual(H.hostProblems('nat_rules', off, ix).map((p) => [p.column, p.value, p.expected, p.message]), [['translation-ip', '10.10.20.11', '10.10.20.10', 'd-host: WEB01 is 10.10.20.10 in the host list']]);
  // a new address of the host moves the forward's target, and only that
  assert.deepEqual(H.hostEditChanges(WEB, { ...WEB, ip: '10.10.20.12' }, [{ kind: 'nat_rules', rows: [row] }]).map((c) => [c.column, c.after]), [['translation-ip', '10.10.20.12']]);
  // no one-click fix with a prefix or an IPv6 address: the cell takes one IPv4 address
  for (const ip of ['10.10.20.0/24', '2001:db8::1']) assert.equal(H.hostMark('nat_rules', row, 'd-host', H.hostIndex([{ name: 'WEB01', ip }], [])).fix, undefined, ip);
  // a SNAT row's d-host has no address beside it
  assert.equal(H.pairedAddressColumn('nat_rules', { 'nat-type': 'SNAT' }, 'd-host'), null);
  assert.equal(H.pairedHostColumn('nat_rules', row, 'translation-ip'), 'd-host');
  assert.equal(H.pairedHostColumn('nat_rules', row, 'nat-ip'), null);
});

test('NAT rows: the host cell pairs with nat-ip by the row type; a prefix host has no one-click fix there', () => {
  const ix = H.hostIndex([{ name: 'Inside', ip: '10.1.0.0/24' }, { name: 'Pub', ip: '203.0.113.5' }], []);
  const snat = { 'nat-type': 'SNAT', 's-host': 'Pub', 'nat-ip': '203.0.113.6' };
  assert.deepEqual(H.hostMark('nat_rules', snat, 's-host', ix).fix, { column: 'nat-ip', value: '203.0.113.5' });
  const pre = H.hostMark('nat_rules', { 'nat-type': 'SNAT', 's-host': 'Inside', 'nat-ip': '203.0.113.6' }, 's-host', ix);
  assert.equal(pre.kind, 'address');
  assert.equal(pre.fix, undefined);
  assert.equal(H.hostMark('nat_rules', { 'nat-type': 'DNAT', 's-host': 'Pub', 'nat-ip': '203.0.113.6' }, 's-host', ix).kind, 'listed');
});

test('ModelDoc: add, rename and change address with "Update rules too" as ONE undo step; "Only the list" leaves the rules; delete changes no rule', () => {
  const d = docOf(BASE(LIST, ROWS));
  const start = d.exportText();
  assert.deepEqual(d.hosts().map((h) => h.name), ['WEB01', 'Mail']);
  assert.equal(d.addHost({ name: 'web01', ip: '10.1.0.12' }), false, 'a name taken ignoring case');
  assert.equal(d.addHost({ name: 'X', ip: '10.257.0.1' }), false);
  assert.equal(d.addHost({ name: 'DB01', ip: '10.1.0.30', description: 'Database' }), true);
  assert.match(d.exportText(), /hosts:\n {2}- \{name: WEB01, ip: 10\.1\.0\.10, description: Web server\}\n {2}- \{name: Mail, ip: 10\.1\.0\.0\/24\}\n {2}- \{name: DB01, ip: 10\.1\.0\.30, description: Database\}\n/);
  // WEB01 is used by cm-1 (WEB01) and cm-2 (web01): 2 rules
  assert.equal(d.hostRuleCount('WEB01'), 2);
  assert.equal(d.hostRuleCount('db01'), 3);
  const next = { name: 'WEB-01', ip: '10.1.0.15', description: 'Web server' };
  const prev = d.hostEditPreview('WEB01', next);
  // both host cells take the name; only cm-1's address held the old one (cm-2's 10.1.0.11 keeps its own)
  assert.deepEqual(prev.map((c) => [c.row, c.column, c.before, c.after]), [[0, 's-host', 'WEB01', 'WEB-01'], [0, 's-ip', '10.1.0.10/32', '10.1.0.15/32'], [1, 's-host', 'web01', 'WEB-01']]);
  const before = d.exportText();
  assert.equal(d.setHost('WEB01', next, true), 2);
  const cells = (id) => {
    const r = d.result.model.index.devices.get('fw').commMatrix.find((x) => x.id === id);
    return [r['s-host'], r['s-ip'], r['d-host']];
  };
  assert.deepEqual(cells('cm-1'), ['WEB-01', '10.1.0.15/32', 'DB01']);
  assert.deepEqual(cells('cm-2'), ['WEB-01', '10.1.0.11/32', 'db01']);
  assert.match(d.exportText(), /- \{name: WEB-01, ip: 10\.1\.0\.15, description: Web server\}/);
  assert.deepEqual(d.errors.map((e) => e.message), []);
  d.undo();
  assert.equal(d.exportText(), before, 'one undo step');
  // only the list
  assert.equal(d.setHost('WEB01', next, false), 0);
  assert.deepEqual(cells('cm-1'), ['WEB01', '10.1.0.10/32', 'DB01']);
  d.undo();
  // refused: no such host, a name taken
  assert.equal(d.setHost('nope', next, true), null);
  assert.equal(d.setHost('WEB01', { name: 'mail', ip: '10.1.0.10' }, true), null);
  // delete: the rules keep their text
  assert.equal(d.setHost('Mail', null, true), 0);
  assert.equal(d.setHost('WEB01', null, true), 0);
  assert.equal(d.setHost('DB01', null, true), 0);
  assert.ok(!/^hosts:/m.test(d.exportText()), 'the last one removed takes the key');
  assert.match(d.exportText(), /s-host: WEB01/);
  d.undo();
  d.undo();
  d.undo();
  d.undo();
  assert.equal(d.exportText(), start);
});

test('the entry "Add to host list" proposes: the name and the address beside it, blank when there is none', () => {
  const m = load2(BASE('', ROWS)).model;
  const r = m.index.devices.get('fw').commMatrix[2];
  assert.deepEqual(H.hostFromCell('communication_matrix', r, 's-host'), { name: 'App1', ip: '10.1.0.40/32' });
  assert.deepEqual(H.hostFromCell('communication_matrix', { 'd-host': 'X', 'd-ip': 'ANY' }, 'd-host'), { name: 'X', ip: '' });
  assert.equal(H.hostFromCell('communication_matrix', { 'd-host': 'any' }, 'd-host'), null);
});

test('ModelDoc.addHosts: several hosts as ONE undo step, all or none (Edit hosts: Add from the model)', () => {
  const d = docOf(BASE(LIST, ROWS));
  const start = d.exportText();
  assert.equal(d.addHosts([{ name: 'edge1', ip: '10.0.0.1' }, { name: 'edge1-Gi0/1', ip: '10.1.10.2' }]), 2);
  assert.deepEqual(d.hosts().map((h) => h.name), ['WEB01', 'Mail', 'edge1', 'edge1-Gi0/1']);
  d.undo();
  assert.equal(d.exportText(), start, 'one undo step');
  assert.equal(d.addHosts([{ name: 'a', ip: '10.9.0.1' }, { name: 'web01', ip: '10.9.0.2' }]), 0, 'a name the list has (ignoring case): nothing added');
  assert.equal(d.addHosts([{ name: 'a', ip: '10.9.0.1' }, { name: 'A', ip: '10.9.0.2' }]), 0, 'two of the same name: nothing added');
  assert.equal(d.addHosts([{ name: 'a', ip: 'nope' }]), 0);
  assert.equal(d.addHosts([]), 0);
  assert.equal(d.exportText(), start);
});

test('one address with two names: the check and the editor\u2019s cell marks agree on every example and fixture', () => {
  let addresses = 0;
  for (const dir of ['examples', 'test/examples']) {
    for (const file of readdirSync(join(root, dir)).filter((f) => f.endsWith('.yaml'))) {
      const res = validate.loadModel(readFileSync(join(root, dir, file), 'utf8'));
      if (!res.model) continue;
      const ix = RC.modelHostIndex(res.model);
      const findings = res.findings.filter((f) => f.check === 'host-address-shared');
      const found = new Set(findings.map((f) => f.message.split(' has ')[0]));
      const cells = new Map();
      for (const d of res.model.devices) {
        for (const [kind, key, rows] of [['communication_matrix', 'communication_matrix', d.commMatrix], ['nat_rules', 'nat_rules', d.natRules]]) {
          (rows || []).forEach((r, k) => {
            for (const col of ['s-host', 'd-host']) {
              const m = H.hostMark(kind, r, col, ix);
              if (m && m.kind === 'shared-address') cells.set(`devices.${d.id}.${key}[${k}].${col}`, m.shared.address);
            }
          });
        }
      }
      for (const [path, address] of cells) assert.ok(found.has(address), `${file} ${path}: the cell is marked for ${address}, validation does not report it`);
      for (const f of findings) if (f.path.startsWith('devices.')) assert.ok(cells.has(f.path), `${file} ${f.path}: reported, the cell is not marked`);
      addresses += found.size;
    }
  }
  assert.ok(addresses > 0, 'a fixture has a shared address');
});
