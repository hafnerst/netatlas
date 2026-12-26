// ACL rules on a Layer 2 switch: its policy and communication matrix decide the IP packets it bridges, its ports as
// ingress and egress — the same engine for Trace path / the communication check and the simulation (pair tests:
// permit, deny, reject, BI, not evaluated, disabled, ports and zones, across a VLAN trunk, stateful off by default and
// on when written). Non-IP frames are not filtered. NAT rules are refused on an L2 switch; Propose rows from relations
// works for one.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { load, model, validate, rowPolicy, example } from './helpers.mjs';

const C = load('analysis/communication.js');
const S = load('analysis/sim/simulation.js');
const PO = load('analysis/policy.js');
const RR = load('analysis/relation-rows.js');
const D = load('editor/document.js');

/** h1 (p1) and h2 (p2) on sw1 in VLAN 10; h3 behind sw2, over a trunk (sw1 up ↔ sw2 up, VLANs 10 and 20); all in 10.0.0.0/24 */
const LAN = (pol = '', extra = '') => `netatlas: 1
title: l2 acl
devices:
  - {id: h1, type: server, interfaces: [{id: eth0, ip: 10.0.0.1/24}], simulation: {listening: "tcp/22, tcp/80, tcp/443, udp/53"}}
  - {id: h2, type: server, interfaces: [{id: eth0, ip: 10.0.0.2/24}], simulation: {listening: "tcp/22, tcp/80, tcp/443, udp/53"}}
  - {id: h3, type: server, interfaces: [{id: eth0, ip: 10.0.0.3/24}], simulation: {listening: "tcp/22, tcp/80, tcp/443, udp/53"}}
  - id: sw1
    type: switch
    igmp_mld_snooping: {10: enabled, 20: enabled}
    interfaces: [{id: p1, vlans: 10}, {id: p2, vlans: 10}, {id: up, vlans: [10, 20]}]
${pol}${extra}  - id: sw2
    type: switch
    igmp_mld_snooping: {10: enabled, 20: enabled}
    interfaces: [{id: p1, vlans: 10}, {id: up, vlans: [10, 20]}]
links:
  - {id: a, a: "h1:eth0", b: "sw1:p1"}
  - {id: b, a: "h2:eth0", b: "sw1:p2"}
  - {id: t, a: "sw1:up", b: "sw2:up"}
  - {id: c, a: "h3:eth0", b: "sw2:p1"}
`;

const pair = (text, from, to, kind = 'tcp', port = 80) => {
  const m = model(text);
  const layer = C.checkCommunication(m, { from, to, service: kind === 'icmp' ? 'icmp' : `${kind}/${port}` }).layers.find((l) => l.id === 'policy');
  const s = new S.Simulation(m);
  s.runTo(5000);
  const addr = { h1: '10.0.0.1', h2: '10.0.0.2', h3: '10.0.0.3' }[to];
  const t = s.sendTest({ from, to: addr, kind, port });
  s.runTo(s.now + 9000);
  return { verdict: layer.verdict, text: layer.text, ok: t.ok, result: t.result, s };
};
const ev = (s, dev, what) => s.events().filter((e) => e.device === dev && e.what === what);

test('an L2 switch without a policy filters nothing; with one, its rows decide what it bridges (permit, deny, reject — dropped, said) — static and simulation alike', () => {
  const none = pair(LAN(), 'h1', 'h2');
  assert.deepEqual([none.verdict, none.ok], ['satisfied', true], none.text);
  assert.equal(PO.policyKind(model(LAN()), model(LAN()).index.devices.get('sw1')), null, 'a switch without a policy filters nothing (no "not evaluated")');
  const rows = [{ 's-ip': '10.0.0.1/32', 'd-ip': '10.0.0.2/32', 'p-type': 'TCP', 'd-port': '80', action: 'ACCEPT', dir: 'BI' }, { 'p-type': 'TCP', 'd-port': '22', action: 'REJECT' }];
  const pol = rowPolicy('deny', rows);
  const p = pair(LAN(pol), 'h1', 'h2');
  assert.deepEqual([p.verdict, p.ok], ['satisfied', true], p.text + ' / ' + p.result);
  assert.match(p.text, /^Permitted by sw1/);
  // (h2 → h1 on TCP 80 could still be the BI row's answer — statically undecided by the client's port; UDP 53 is no row's)
  const d = pair(LAN(pol), 'h2', 'h1', 'udp', 53);
  assert.deepEqual([d.verdict, d.ok], ['violated', false]);
  assert.match(d.text, /sw1 denies udp\/53: no row decides \(its default action, deny\)/);
  assert.ok(ev(d.s, 'sw1', 'dropped').some((e) => /no row decides/.test(e.detail)));
  const r = pair(LAN(pol), 'h1', 'h2', 'tcp', 22);
  assert.equal(r.verdict, 'violated');
  // (a Layer 2 switch has no address to answer from: its REJECT drops, said)
  assert.match(r.result, /^no answer/);
  assert.ok(ev(r.s, 'sw1', 'dropped').some((e) => /a REJECT, but a Layer 2 switch sends no reset or ICMP error of its own: dropped/.test(e.detail)));
});

test('ports and zones as ingress and egress, across a VLAN trunk; BI on a stateless switch; non-IP frames pass', () => {
  // (ARP crosses whatever the rows say: only IP is decided; h1 → h3 goes in at p1 and out at the trunk port up)
  const byPort = rowPolicy('deny', [{ ingress: 'p1', egress: 'up', 'p-type': 'TCP', 'd-port': '80', action: 'ACCEPT', dir: 'BI' }]);
  const x = pair(LAN(byPort), 'h1', 'h3');
  assert.deepEqual([x.verdict, x.ok], ['satisfied', true], x.text + ' / ' + x.result);
  assert.ok(x.s.events().some((e) => e.device === 'h1' && /ARP/.test(e.protocol + e.what) ), 'ARP resolved across the switch');
  const y = pair(LAN(byPort), 'h1', 'h2');
  assert.deepEqual([y.verdict, y.ok], ['violated', false], 'p1 → p2 is no row’s way');
  // UNI on the default stateless switch: the answer needs a row of its own
  const uni = rowPolicy('deny', [{ ingress: 'p1', egress: 'up', 'p-type': 'TCP', 'd-port': '80', action: 'ACCEPT' }]);
  const u = pair(LAN(uni), 'h1', 'h3');
  assert.deepEqual([u.verdict, u.ok], ['satisfied', false], 'statically the request is permitted; the stateless switch drops the answer');
  // zones
  const zones = rowPolicy('deny', [{ ingress: 'hosts', egress: 'uplink', 'p-type': 'TCP', 'd-port': '80', action: 'ACCEPT', dir: 'BI' }], ', zones: [{name: hosts, interfaces: [p1, p2]}, {name: uplink, interfaces: [up]}]');
  const z = pair(LAN(zones), 'h2', 'h3');
  assert.deepEqual([z.verdict, z.ok], ['satisfied', true]);
});

test('stateful off by default on a switch, on when written; not evaluated and disabled as elsewhere', () => {
  const sw = (extra) => model(LAN(rowPolicy('deny', [], extra))).index.devices.get('sw1');
  assert.equal(PO.policyStateful(sw(''), true), false, 'a switch is stateless unless stateful: true is written');
  assert.equal(PO.policyStateful(sw(', stateful: true'), true), true);
  const st = rowPolicy('deny', [{ ingress: 'p1', egress: 'up', 'p-type': 'TCP', 'd-port': '80', action: 'ACCEPT' }], ', stateful: true');
  const s = pair(LAN(st), 'h1', 'h3');
  assert.deepEqual([s.verdict, s.ok], ['satisfied', true], 'stateful: the answer belongs to the session');
  // a row with an empty matching field: not evaluated — passed and marked, indeterminate statically
  const gap = rowPolicy('deny', [{ 'p-type': 'TCP', 'd-port': null, action: 'DENY' }]);
  const g = pair(LAN(gap), 'h1', 'h2');
  assert.equal(g.verdict, 'indeterminate');
  assert.equal(g.ok, true);
  assert.ok(ev(g.s, 'sw1', 'not evaluated').length >= 1);
  // enabled: false filters nothing
  const off = rowPolicy('deny').replace('enabled: true', 'enabled: false');
  const o = pair(LAN(off), 'h1', 'h2');
  assert.deepEqual([o.verdict, o.ok], ['satisfied', true]);
});

test('validation: a policy and rows are allowed on an L2 switch (ports as ingress / egress); NAT rules are refused with why; Propose rows from relations finds the switch’s ports', () => {
  const ok = validate.loadModel(LAN(rowPolicy('deny', [{ ingress: 'p1', egress: 'up', 'p-type': 'TCP', 'd-port': '80', action: 'ACCEPT' }])));
  assert.deepEqual(ok.errors, []);
  const bad = validate.loadModel(LAN(rowPolicy('deny', [{ ingress: 'eth9', 'p-type': 'TCP', 'd-port': '80', action: 'ACCEPT' }])));
  assert.ok(bad.errors.some((e) => /ingress: "eth9" is no interface or zone of sw1/.test(e.message)));
  const nat = validate.loadModel(LAN('', '    nat_rules:\n      - {id: nat-1, nat-type: SNAT, s-host: ANY, d-host: ANY, translation-ip: 10.0.0.9, p-type: TCP, network-interface: p1}\n'));
  assert.ok(nat.errors.some((e) => /"sw1" is a Layer 2 switch: it translates nothing/.test(e.message)), nat.errors.map((e) => e.message).join(' | '));
  // Propose rows from relations: h1 ↔ h3 crosses sw1 from p1 to up
  const rel = LAN() + 'relations:\n  - {id: web, protocol: https, endpoints: [h1, h3]}\n';
  const r = RR.proposeRelationRows(model(rel), 'sw1');
  assert.deepEqual(r.proposals.map((p) => [p.relation, p.row.ingress, p.row.egress, p.row['d-port'], p.row.dir]), [['web', 'p1', 'up', '443', 'BI']]);
  const d = D.ModelDoc.fromText(rel, 'x.yaml', 'file').doc;
  d.addProposedRows(d.findEntity('device', 'sw1').index, r.proposals.map((p) => p.row));
  assert.deepEqual(d.result.errors, []);
  const m = d.result.model;
  assert.equal(C.checkCommunication(m, { from: 'h1', to: 'h3', service: 'tcp/443' }).verdict, 'satisfied');
  assert.equal(C.checkCommunication(m, { from: 'h1', to: 'h2', service: 'tcp/443' }).layers.find((l) => l.id === 'policy').verdict, 'violated');
});

test('the fixture access-switch-acl: office PCs print and reach the file server, the guest port only the uplink; everything else between the ports denied — static and simulation alike; the device export carries the policy', () => {
  const text = example('access-switch-acl.yaml');
  const m = model(text);
  const verdict = (from, to, svc) => C.checkCommunication(m, { from, to, service: svc }).layers.find((l) => l.id === 'policy').verdict;
  assert.equal(verdict('pc1', 'printer', 'tcp/631'), 'satisfied');
  assert.equal(verdict('pc2', 'files', 'tcp/445'), 'satisfied');
  assert.equal(verdict('guest', 'printer', 'tcp/631'), 'violated');
  assert.equal(verdict('pc1', 'pc2', 'tcp/445'), 'violated', 'between two office ports: no row');
  const s = new S.Simulation(m);
  s.runTo(5000);
  const tests = [['pc1', '10.20.0.10', 631], ['pc2', '10.20.0.5', 445], ['guest', '10.20.0.10', 631], ['guest', '10.20.0.5', 445]].map(([from, to, port]) => s.sendTest({ from, to, kind: 'tcp', port }));
  s.runTo(s.now + 9000);
  assert.deepEqual(tests.map((t) => t.ok), [true, true, false, true], tests.map((t) => t.result).join(' | '));
  // the device export: the switch's policy (stateful not written: not exported) and its rows
  const DC = load('analysis/device-config.js');
  const r = DC.buildDeviceConfig(m, 'acc1');
  assert.deepEqual(r.blockers, []);
  const txt = JSON.stringify(DC.dcPlain(r.config));
  assert.match(txt, /communication_matrix/);
  assert.doesNotMatch(txt, /stateful/);
});
