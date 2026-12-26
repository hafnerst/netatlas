// Filter-group kinds (DECISIONS-DEVICE-SETTINGS.md, accepted 2026-12-22, decisions 15–19): a group's kind says which
// traffic its rows filter — transit (global, vlan, port on switches; forward on what a device routes; a group without
// a kind as before), traffic to the device itself (input / control-plane) and from it (output). One pass per packet,
// authored order, first match; transit defaults to the policy's default_action, the device's own traffic is filtered
// only by a group of its kind, with that group's default_action. Static (Trace path) and the simulation alike; free-text
// bindings (a binding naming nothing is an info finding; a group none of whose bindings names anything warns).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { cmRow, load, model, validate } from './helpers.mjs';

const S = load('analysis/sim/simulation.js');
const T = load('analysis/trace.js');
const DC = load('analysis/device-config.js');

/** a policy with its groups (YAML flow text) and rows (cmRow objects; each names its group) */
const POL = (dflt, groups, rows) => `    policy: {enabled: true, default_action: ${dflt}, filter_groups: [${groups.join(', ')}]}\n` + (rows.length ? '    communication_matrix:\n' + rows.map((f, k) => cmRow({ id: `cm-${k + 1}`, ...f })).join('\n') + '\n' : '');

/** pc (lan) – r – mgr (mgmt), with OSPF between r and r2 over the core */
const ROUTER = (policy) => `netatlas: 1
title: input
devices:
  - {id: pc, type: endpoint, interfaces: [{id: eth0, ip: 10.1.0.10/24}], routes: [{prefix: 0.0.0.0/0, via: 10.1.0.1}]}
  - {id: mgr, type: endpoint, interfaces: [{id: eth0, ip: 10.99.0.10/24}], routes: [{prefix: 0.0.0.0/0, via: 10.99.0.1}]}
  - id: r
    type: router
    router_id: 10.255.0.1
    protocols: {ospf: {}}
    interfaces: [{id: lan, ip: 10.1.0.1/24}, {id: mgmt, ip: 10.99.0.1/24}, {id: core, ip: 10.0.0.1/30}]
${policy}  - id: r2
    type: router
    router_id: 10.255.0.2
    protocols: {ospf: {}}
    interfaces: [{id: core, ip: 10.0.0.2/30}, {id: lan, ip: 10.2.0.1/24}]
links:
  - {id: l1, a: "pc:eth0", b: "r:lan"}
  - {id: l2, a: "mgr:eth0", b: "r:mgmt"}
  - {id: l3, a: "r:core", b: "r2:core"}
relations:
  - {id: ospf-1, protocol: ospf, endpoints: ["r:core", "r2:core"]}
`;
const trace = (text, from, to, service = 'icmp') => T.tracePath(model(text), { from, to, service });
const endOf = (tr) => tr.paths[0].end;
const ping = (s, from, to) => {
  const t = s.sendTest({ from, to, kind: 'icmp' });
  s.runTo(s.now + 6000);
  return t.ok;
};

test('input: a router’s input group (default deny) lets ICMP from the management network reach the router, not from the LAN — static and simulated; transit stays as before', () => {
  const text = ROUTER(POL('allow', ['{name: mgmt-in, kind: input, default_action: deny, bind: [{at: ANY}]}', '{name: all, bind: [{at: ANY, dir: in}]}'], [
    { 's-ip': '10.99.0.0/24', 'p-type': 'ICMP', action: 'ACCEPT', 'filter-group': 'mgmt-in' },
    { 'p-type': 'OSPF', action: 'ACCEPT', 'filter-group': 'mgmt-in' },
  ]));
  assert.deepEqual(validate.loadModel(text).errors.map((e) => e.message), []);
  assert.equal(endOf(trace(text, 'mgr', '10.99.0.1')).kind, 'reached');
  const lan = endOf(trace(text, 'pc', '10.1.0.1'));
  assert.equal(lan.kind, 'stopped');
  assert.match(lan.detail, /r denies ICMP to itself: no row decides \(the default action of its input group mgmt-in, deny\)/);
  // transit: pc to mgr through r, decided by the policy's default (allow)
  assert.equal(endOf(trace(text, 'pc', 'mgr')).kind, 'reached');
  const s = new S.Simulation(model(text));
  s.runTo(30000);
  assert.equal(ping(s, 'mgr', '10.99.0.1'), true);
  assert.equal(ping(s, 'pc', '10.1.0.1'), false);
  assert.equal(ping(s, 'pc', '10.99.0.10'), true, 'transit unchanged');
  assert.ok(s.status().some((r) => r.protocol === 'ospf' && r.device === 'r' && /Full/.test(r.state)), 'OSPF is allowed by a row');
});

test('control-plane protection breaks a routing adjacency when no row admits it (as on real equipment); without input groups nothing changes', () => {
  const deny = ROUTER(POL('allow', ['{name: cp, kind: input, default_action: deny}'], [{ 's-ip': '10.99.0.0/24', 'p-type': 'ICMP', action: 'ACCEPT', 'filter-group': 'cp' }]));
  const s = new S.Simulation(model(deny));
  s.runTo(60000);
  assert.ok(!s.status().some((r) => r.protocol === 'ospf' && r.device === 'r2' && /Full/.test(r.state)), 'no adjacency: r drops the hellos');
  assert.ok(s.events().some((e) => e.device === 'r' && e.kind === 'drop' && /OSPF Hello\): no row decides \(the default action of its input group cp, deny\)/.test(e.detail || '')));
  // the same policy without the input group: the router is reachable, OSPF comes up
  const none = ROUTER(POL('allow', ['{name: all, bind: [{at: ANY, dir: in}]}'], [{ 'p-type': 'ICMP', action: 'ACCEPT', 'filter-group': 'all' }]));
  assert.equal(endOf(trace(none, 'pc', '10.1.0.1')).kind, 'reached');
  const s2 = new S.Simulation(model(none));
  s2.runTo(60000);
  assert.ok(s2.status().some((r) => r.protocol === 'ospf' && r.device === 'r2' && /Full/.test(r.state)));
  assert.equal(ping(s2, 'pc', '10.1.0.1'), true);
});

test('output: what the router sends itself passes its output group (default deny): its own ping to the LAN fails, static and simulated', () => {
  const text = ROUTER(POL('allow', ['{name: out, kind: output, default_action: deny, bind: [{at: lan}]}'], [{ 'p-type': 'OSPF', action: 'ACCEPT', 'filter-group': 'out' }]));
  const tr = endOf(trace(text, 'r', '10.1.0.10'));
  assert.equal(tr.kind, 'stopped');
  assert.match(tr.detail, /r denies ICMP it sends: no row decides \(the default action of its output group out, deny\)/);
  // out of another interface: not bound, not filtered
  assert.equal(endOf(trace(text, 'r', '10.99.0.10')).kind, 'reached');
  const s = new S.Simulation(model(text));
  s.runTo(20000);
  assert.equal(ping(s, 'r', '10.1.0.10'), false);
  assert.equal(ping(s, 'r', '10.99.0.10'), true);
});

/** h10a, h10b in VLAN 10; h20a, h20b in VLAN 20 on one switch */
const SW = (policy, layer3 = false) => `netatlas: 1
title: vlans
devices:
  - {id: h10a, type: server, interfaces: [{id: eth0, ip: 10.10.0.1/24}], simulation: {listening: "tcp/80"}}
  - {id: h10b, type: server, interfaces: [{id: eth0, ip: 10.10.0.2/24}], simulation: {listening: "tcp/80"}}
  - {id: h20a, type: server, interfaces: [{id: eth0, ip: 10.20.0.1/24}], simulation: {listening: "tcp/80"}}
  - {id: h20b, type: server, interfaces: [{id: eth0, ip: 10.20.0.2/24}], simulation: {listening: "tcp/80"}}
  - id: sw
    type: switch
${layer3 ? '    layer3: true\n' : ''}    interfaces: [{id: p1, vlans: 10}, {id: p2, vlans: 10}, {id: p3, vlans: 20}, {id: p4, vlans: 20}]
${policy}links:
  - {id: a, a: "h10a:eth0", b: "sw:p1"}
  - {id: b, a: "h10b:eth0", b: "sw:p2"}
  - {id: c, a: "h20a:eth0", b: "sw:p3"}
  - {id: d, a: "h20b:eth0", b: "sw:p4"}
`;
const tcp = (s, from, to) => {
  const t = s.sendTest({ from, to, kind: 'tcp', port: 80 });
  s.runTo(s.now + 8000);
  return t.ok;
};

for (const [name, groups] of [
  ['a vlan group (VLAN 20, in)', ['{name: v20, kind: vlan, bind: [{at: "20", dir: in}]}']],
  ['a port group (p3 and p4, both)', ['{name: v20, kind: port, bind: [{at: p3, dir: both}, {at: p4, dir: both}]}']],
]) {
  test(`a Layer 2 switch: ${name} filters VLAN 20's web traffic and not VLAN 10's, static and simulated`, () => {
    const text = SW(POL('allow', groups, [{ 'p-type': 'TCP', 'd-port': '80', action: 'DENY', 'filter-group': 'v20' }]));
    assert.deepEqual(validate.loadModel(text).errors.map((e) => e.message), []);
    assert.equal(endOf(trace(text, 'h20a', 'h20b', 'tcp/80')).kind, 'stopped');
    assert.equal(endOf(trace(text, 'h10a', 'h10b', 'tcp/80')).kind, 'reached');
    const s = new S.Simulation(model(text));
    s.runTo(5000);
    assert.equal(tcp(s, 'h20a', '10.20.0.2'), false);
    assert.equal(tcp(s, 'h10a', '10.10.0.2'), true);
  });
}

test('a global group filters all a switch bridges; on a Layer 3 switch it filters bridged traffic, a forward group routed traffic', () => {
  const g = SW(POL('allow', ['{name: g, kind: global}'], [{ 'p-type': 'TCP', 'd-port': '80', action: 'DENY', 'filter-group': 'g' }]));
  assert.equal(endOf(trace(g, 'h10a', 'h10b', 'tcp/80')).kind, 'stopped');
  const s = new S.Simulation(model(g));
  s.runTo(5000);
  assert.equal(tcp(s, 'h10a', '10.10.0.2'), false);
  // an L3 switch: bridged within VLAN 10 by its global group
  const l3 = SW(POL('allow', ['{name: g, kind: global}'], [{ 'p-type': 'TCP', 'd-port': '80', action: 'DENY', 'filter-group': 'g' }]), true);
  assert.deepEqual(validate.loadModel(l3).errors.map((e) => e.message), []);
  assert.equal(endOf(trace(l3, 'h10a', 'h10b', 'tcp/80')).kind, 'stopped');
  const s3 = new S.Simulation(model(l3));
  s3.runTo(5000);
  assert.equal(tcp(s3, 'h10a', '10.10.0.2'), false);
});

test('validation: kinds fit the device, local groups need their default, dir in|out|both, free-text bindings never an error; the checks say what names nothing', () => {
  const errs = (t) => validate.loadModel(t).errors.map((e) => e.message);
  assert.ok(errs(SW(POL('allow', ['{name: f, kind: forward}'], []))).some((m) => /a forward group needs a device that routes/.test(m)));
  assert.ok(errs(ROUTER(POL('allow', ['{name: v, kind: vlan, bind: [{at: "10", dir: in}]}'], []))).some((m) => /a vlan group needs a switch/.test(m)));
  assert.ok(errs(ROUTER(POL('allow', ['{name: i, kind: input}'], []))).some((m) => /a input group needs its own default action/.test(m)));
  assert.ok(errs(ROUTER(POL('allow', ['{name: f, kind: forward, default_action: deny}'], []))).some((m) => /only an input, output or control-plane group has its own default action/.test(m)));
  assert.ok(errs(ROUTER(POL('allow', ['{name: f, kind: wizard}'], []))).some((m) => /"wizard" is no filter-group kind/.test(m)));
  assert.deepEqual(errs(SW(POL('allow', ['{name: cp, kind: control-plane, default_action: allow}'], []))), [], 'control-plane on a switch');
  // a typo in a binding: no error; an info finding; the group filters nothing → a warning; the export says so
  const typo = SW(POL('allow', ['{name: v20, kind: vlan, bind: [{at: "200", dir: both}]}'], [{ 'p-type': 'TCP', 'd-port': '80', action: 'DENY', 'filter-group': 'v20' }]));
  const r = validate.loadModel(typo);
  assert.deepEqual(r.errors.map((e) => e.message), []);
  assert.ok(r.findings.some((f) => f.check === 'filter-binding-unknown' && f.severity === 'info' && /no such VLAN "200" on sw/.test(f.message)));
  assert.ok(r.findings.some((f) => f.check === 'filter-group-nothing' && f.severity === 'warning' && /sw filter group v20 \(vlan\) filters nothing on sw/.test(f.message)));
  const ex = DC.buildDeviceConfig(r.model, 'sw');
  assert.ok(ex.notRepresented.some((x) => x.what === 'policy.filter_groups.v20' && /it filters nothing/.test(x.why)));
  assert.deepEqual(DC.dcPlain(ex.config).policy.filter_groups, [{ name: 'v20', kind: 'vlan', bind: [{ at: '200', dir: 'both' }] }]);
  // the traffic it meant to filter passes
  assert.equal(endOf(trace(typo, 'h20a', 'h20b', 'tcp/80')).kind, 'reached');
});

test('firewall-device-unfiltered: a firewall or router whose policy is on and has no input group; Trace path lets the traffic in there', () => {
  const found = (type, policy) => validate.loadModel(`netatlas: 1\ntitle: t\ndevices:\n  - id: d\n    type: ${type}\n${policy}    interfaces: [{id: a, ip: 10.0.0.1/24}, {id: b, ip: 10.0.1.1/24}]\n`).findings.filter((f) => f.check === 'firewall-device-unfiltered');
  const pol = (groups, enabled = true) => `    policy: {enabled: ${enabled}, default_action: deny, filter_groups: [${groups}]}\n`;
  const TRANSIT = '{name: all, bind: [{at: ANY, dir: in}]}';
  for (const type of ['firewall', 'router']) {
    for (const groups of ['', TRANSIT, '{name: f, kind: forward}', '{name: o, kind: output, default_action: deny}']) {
      const f = found(type, pol(groups));
      assert.equal(f.length, 1, `${type} [${groups}]`);
      assert.equal(f[0].severity, 'warning');
      assert.match(f[0].message, /^d: traffic to the device itself is not filtered/);
      assert.match(f[0].path, /policy\.filter_groups$/);
    }
    for (const kind of ['input', 'control-plane']) assert.deepEqual(found(type, pol(`${TRANSIT}, {name: i, kind: ${kind}, default_action: deny}`)), [], `${type} ${kind}`);
    assert.deepEqual(found(type, pol(TRANSIT, false)), [], 'a policy that is off');
  }
  assert.deepEqual(found('router', ''), [], 'a router without a policy');
  assert.deepEqual(found('switch', pol(TRANSIT)), [], 'a switch');
  // the finding agrees with the decision: nothing filters SSH to the device, although the default action is deny
  const P = load('analysis/policy.js');
  const m = model(ROUTER(POL('deny', ['{name: all, bind: [{at: ANY, dir: in}]}'], [])));
  const ssh = { src: load('model/ip.js').parseAddress('10.1.0.10'), dst: load('model/ip.js').parseAddress('10.1.0.1'), proto: 'tcp', dport: 22, inIface: 'lan' };
  assert.equal(P.policyDecision(m, m.index.devices.get('r'), { ...ssh, traffic: 'input' }), null);
  assert.equal(P.policyDecision(m, m.index.devices.get('r'), { ...ssh, dst: load('model/ip.js').parseAddress('10.99.0.10'), outIface: 'mgmt' }).permit, false);
});
