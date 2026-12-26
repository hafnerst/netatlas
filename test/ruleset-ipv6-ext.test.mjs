// IPv6 extension-header matches (DECISIONS-DEVICE-SETTINGS.md, accepted 2026-12-22), without a new contract column:
// for p-type IPV6, p-option-type is an extension header's Next Header number (0, 43, 44, 60 …) or ANY, p-option-code the
// routing header's type with 43 only; empty is no extension-header condition. The simulation's packets carry their
// header chain (a fragment its fragment header); a trace has none, so a row with an extension header is undecided
// statically and decided per packet in the simulation.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { load, model, validate } from './helpers.mjs';

const R = load('model/ruleset.js');
const S = load('analysis/sim/simulation.js');
const T = load('analysis/trace.js');
const C = load('analysis/communication.js');
const IP = load('model/ip.js');

const row = (f) => ({ id: 'cm-1', 's-host': 'ANY', 's-ip': 'ANY', 'd-host': 'ANY', 'd-ip': 'ANY', 'p-type': 'IPV6', dir: 'UNI', action: 'DENY', ingress: 'ANY', egress: 'ANY', description: 't', 'filter-group': 'all', source: 't', ...f });
const probs = (f) => R.rowProblems('communication_matrix', row(f)).map((p) => `${p.severity}: ${p.message}`);

test('contract: p-option-* apply to ICMP and IPV6; IPV6 may leave them empty (no condition); the routing type only with 43', () => {
  assert.equal(R.applies('communication_matrix', 'p-option-type', row({})), true);
  assert.equal(R.applies('communication_matrix', 'p-option-code', row({ 'p-option-type': '43' })), true);
  assert.equal(R.applies('communication_matrix', 'p-option-code', row({ 'p-option-type': '44' })), false);
  assert.equal(R.applies('communication_matrix', 'p-option-type', row({ 'p-type': 'IPV4' })), false);
  assert.deepEqual(probs({}), [], 'empty: no warning, no gap');
  assert.deepEqual(R.matchingGaps('communication_matrix', row({})), []);
  assert.deepEqual(probs({ 'p-option-type': '43', 'p-option-code': '0' }), []);
  assert.deepEqual(probs({ 'p-option-type': '44', 'p-option-code': 'ANY' }), [], 'ANY where the code does not apply is harmless');
  assert.ok(probs({ 'p-option-type': '44', 'p-option-code': '0' }).some((m) => /applies to IPV6 only with p-option-type 43/.test(m)));
  assert.ok(probs({ 'p-option-type': '256' }).some((m) => /^error/.test(m)));
  assert.ok(probs({ 'p-type': 'IPV4', 'p-option-type': '43' }).some((m) => /applies only to ICMP and IPV6/.test(m)));
  // ICMP unchanged: empty still warns
  assert.ok(R.rowProblems('communication_matrix', row({ 'p-type': 'ICMP' })).some((p) => p.column === 'p-option-type' && p.severity === 'warning'));
});

/** h1 – r – h2 over IPv6; r's policy allows by default and has one row */
const NET = (f) => `netatlas: 1
title: ext
devices:
  - {id: h1, type: endpoint, interfaces: [{id: eth0, ip: "2001:db8:1::10/64", mtu: 1500}], routes: [{prefix: "::/0", via: "2001:db8:1::1"}]}
  - id: r
    type: router
    interfaces: [{id: in, ip: "2001:db8:1::1/64"}, {id: out, ip: "2001:db8:2::1/64"}]
    policy: {enabled: true, default_action: allow, filter_groups: [{name: all, bind: [{at: ANY, dir: in}]}]}
    communication_matrix:
      - {id: cm-1, s-host: ANY, s-ip: ANY, d-host: ANY, d-ip: ANY, p-type: IPV6${f.type !== undefined ? ', p-option-type: "' + f.type + '"' : ''}${f.code !== undefined ? ', p-option-code: "' + f.code + '"' : ''}, dir: UNI, action: DENY, ingress: ANY, egress: ANY, description: t, filter-group: all, source: t}
  - {id: h2, type: endpoint, interfaces: [{id: eth0, ip: "2001:db8:2::20/64"}], routes: [{prefix: "::/0", via: "2001:db8:2::1"}]}
links:
  - {id: a, a: "h1:eth0", b: "r:in"}
  - {id: b, a: "r:out", b: "h2:eth0"}
`;

test('static: a row by an extension header leaves the decision to the simulation (undecided, said); a row without one decides as before', () => {
  const m = model(NET({ type: '43', code: '0' }));
  assert.deepEqual(validate.loadModel(NET({ type: '43', code: '0' })).errors.map((e) => e.message), []);
  const c = C.checkCommunication(m, { from: 'h1', to: 'h2', service: 'icmp' });
  assert.equal(c.verdict, 'indeterminate');
  const tr = T.tracePath(m, { from: 'h1', to: 'h2', service: 'icmp' });
  assert.ok(tr.paths[0].hops.some((h) => h.notes.some((n) => /decides by an IPv6 extension header at cm-1/.test(n))), T.traceText(tr));
  // no condition: the row denies every IPv6 packet, statically too
  assert.equal(T.tracePath(model(NET({})), { from: 'h1', to: 'h2', service: 'icmp' }).paths[0].end.kind, 'stopped');
});

test('simulation: the packet’s chain decides — a fragment header (44) denies a fragmented echo, not a whole one; a routing header type 0 (RH0) is denied, type 2 is not', () => {
  const s = new S.Simulation(model(NET({ type: '44' })));
  s.runTo(5000);
  const small = s.sendTest({ from: 'h1', to: '2001:db8:2::20', kind: 'icmp' });
  s.runTo(s.now + 6000);
  assert.equal(small.ok, true, small.result);
  const big = s.sendTest({ from: 'h1', to: '2001:db8:2::20', kind: 'icmp', size: 3000 });
  s.runTo(s.now + 8000);
  assert.equal(big.ok, false, 'its fragments carry the fragment header and are denied');
  assert.ok(s.events().some((e) => e.device === 'r' && e.kind === 'drop' && /cm-1/.test(e.detail || '')));
  for (const [rh, denied] of [[0, true], [2, false]]) {
    const s2 = new S.Simulation(model(NET({ type: '43', code: '0' })));
    s2.runTo(5000);
    const e = s2.engine;
    const p = e.newPacket(IP.parseAddress('2001:db8:1::10'), IP.parseAddress('2001:db8:2::20'), '', { protocol: 'ipv6', type: 'IPv6', label: `IPv6 with a routing header type ${rh}`, detail: '' });
    p.ext = [{ nh: 43, rh }];
    p.l4 = { proto: 'udp', num: 17, sport: 40000, dport: 9 };
    e.send('h1', p);
    s2.runTo(s2.now + 3000);
    const drop = s2.events().some((x) => x.device === 'r' && x.kind === 'drop' && x.detail.indexOf(`routing header type ${rh}`) >= 0 && /cm-1/.test(x.detail || ''));
    assert.equal(drop, denied, `RH${rh}`);
  }
});
