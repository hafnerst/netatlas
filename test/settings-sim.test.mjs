// Phase 3 of the device settings: the simulation uses the settings the catalog marks as simulated (directed broadcast,
// proxy ARP, ICMP redirects and unreachables, gratuitous ARP send and accept, STP mode and bridge priority) as
// configured values — they win over the simulation attributes, and come from the profiles as the export's values do.
// Static and simulation agree where the static side decides: the spanning tree's root by the configured priority.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { load, model } from './helpers.mjs';

const S = load('analysis/sim/simulation.js');
const N = load('analysis/net.js');
const SP = load('analysis/settings-params.js');
const sim = (text) => new S.Simulation(model(text));
const ev = (s, f) => s.events().filter(f);

test('STP: the bridge priority from a profile elects the root, statically (the shared spanning tree) and in the simulation; a simulation attribute does not override it', () => {
  const text = `netatlas: 1
title: stp
config_profiles:
  - {id: core, settings: {l2: {stp_mode: rstp, stp_priority: 4096}}}
devices:
  - {id: a, type: switch, interfaces: [{id: p1, vlans: 1}, {id: p2, vlans: 1}]}
  - {id: b, type: switch, profiles: [core], simulation: {bridge_priority: 61440}, interfaces: [{id: p1, vlans: 1}, {id: p2, vlans: 1}]}
  - {id: c, type: switch, interfaces: [{id: p1, vlans: 1}, {id: p2, vlans: 1}]}
links:
  - {id: l1, a: "a:p1", b: "b:p1"}
  - {id: l2, a: "b:p2", b: "c:p1"}
  - {id: l3, a: "c:p2", b: "a:p2"}
`;
  const m = model(text);
  const st = N.spanningTree(N.buildNet(m), 1, () => false, SP.settingsStpConfig(m));
  assert.equal(st.root, 'b');
  const s = sim(text);
  s.runTo(15000);
  const t = s.engine.tree(1);
  assert.equal(t.root, 'b', 'the simulation elects the same root');
  assert.deepEqual(Array.from(t.blocked).sort(), Array.from(st.blocked).sort());
  const r = s.engine.params.get('bridge-priority', 'b');
  assert.equal(r.source, 'configured');
  assert.match(r.where, /b \(l2\.stp_priority, from profile core\)/);
});

test('STP: a port’s path cost and priority move the root port and the designated port, statically and in the simulation alike', () => {
  // b is the root; a and b are joined twice, c hangs on both
  const text = (x = {}) => `netatlas: 1
title: stp ports
port_profiles:
  - {id: dear, settings: {l2: {stp_cost: 200000}}}
devices:
  - {id: a, type: switch, interfaces: [{id: p1, vlans: 1${x.a1 || ''}}, {id: p2, vlans: 1${x.a2 || ''}}, {id: p3, vlans: 1${x.a3 || ''}}]}
  - {id: b, type: switch, settings: {l2: {stp_mode: rstp, stp_priority: 4096}}, interfaces: [{id: p1, vlans: 1${x.b1 || ''}}, {id: p2, vlans: 1${x.b2 || ''}}, {id: p3, vlans: 1}]}
  - {id: c, type: switch, settings: {l2: {stp_mode: rstp, stp_priority: 61440}}, interfaces: [{id: p1, vlans: 1}, {id: p2, vlans: 1${x.c2 || ''}}]}
links:
  - {id: l1, a: "a:p1", b: "b:p1"${x.l1 || ''}}
  - {id: l2, a: "a:p2", b: "b:p2"}
  - {id: l3, a: "a:p3", b: "c:p1"}
  - {id: l4, a: "c:p2", b: "b:p3"}
`;
  const set = (s) => `, settings: {l2: {${s}}}`;
  const both = (x) => {
    const m = model(text(x));
    const st = N.spanningTree(N.buildNet(m), 1, () => false, SP.settingsStpConfig(m));
    const s = sim(text(x));
    s.runTo(3000);
    const t = s.engine.tree(1);
    const out = (y) => ({ root: y.root, roots: Array.from(y.rootPorts).sort(), blocked: Array.from(y.blocked).sort() });
    assert.deepEqual(out(t), out(st), 'static and simulated agree: ' + JSON.stringify(x));
    assert.equal(t.root, 'b');
    return out(t);
  };
  assert.deepEqual(both({}), { root: 'b', roots: ['a|p1', 'c|p2'], blocked: ['a|p2', 'c|p1'] });
  // the cost of the receiving port: dearer p1, or cheaper p2
  assert.deepEqual(both({ a1: set('stp_cost: 200000') }).roots, ['a|p2', 'c|p2']);
  assert.deepEqual(both({ a1: ', profiles: [dear]' }).roots, ['a|p2', 'c|p2'], 'from a port profile');
  assert.deepEqual(both({ a2: set('stp_cost: 1') }).roots, ['a|p2', 'c|p2']);
  // a written cost wins over the speed, an unwritten one follows it
  assert.deepEqual(both({ l1: ', speed: 100M' }).roots, ['a|p2', 'c|p2']);
  assert.deepEqual(both({ l1: ', speed: 100M', a1: set('stp_cost: 19999') }).roots, ['a|p1', 'c|p2']);
  // the priority counts at the sending bridge: b's p2, not a's
  assert.deepEqual(both({ b2: set('stp_port_priority: 64') }).roots, ['a|p2', 'c|p2']);
  assert.deepEqual(both({ b1: set('stp_port_priority: 240') }).roots, ['a|p2', 'c|p2']);
  assert.deepEqual(both({ b2: set('stp_port_priority: 0') }).roots, ['a|p2', 'c|p2'], '0 is a priority, not "not stated"');
  assert.deepEqual(both({ a2: set('stp_port_priority: 0') }).roots, ['a|p1', 'c|p2']);
  // the designated port of the cable between a and c: the end with the cheaper way to the root
  assert.deepEqual(both({ c2: set('stp_cost: 30000') }).blocked, ['a|p2', 'c|p1']);
  assert.deepEqual(both({ a1: set('stp_cost: 30000'), a2: set('stp_cost: 30000') }).blocked, ['a|p2', 'a|p3'], 'c is nearer now: a’s end is blocked');

  // an aggregate: by the sum of its members' speed, or its own cost
  const lag = (own) => `netatlas: 1
title: lag
devices:
  - {id: a, type: switch, interfaces: [p1, p2, {id: p3, vlans: 1}], logical_interfaces: [{id: po1, type: virtual, members: [p1, p2], vlans: 1${own}}]}
  - {id: b, type: switch, settings: {l2: {stp_mode: rstp, stp_priority: 4096}}, interfaces: [p1, p2, {id: p3, vlans: 1}], logical_interfaces: [{id: po1, type: virtual, members: [p1, p2], vlans: 1}]}
links:
  - {id: l1, a: "a:p1", b: "b:p1"}
  - {id: l2, a: "a:p2", b: "b:p2"}
  - {id: l3, a: "a:p3", b: "b:p3", speed: 1.5G}
`;
  for (const [own, port] of [['', 'a|po1'], [set('stp_cost: 200000'), 'a|p3']]) {
    const m = model(lag(own));
    const st = N.spanningTree(N.buildNet(m), 1, () => false, SP.settingsStpConfig(m));
    const s = sim(lag(own));
    s.runTo(5000);
    assert.deepEqual([Array.from(st.rootPorts), Array.from(s.engine.tree(1).rootPorts)], [[port], [port]]);
  }

  // where the values come from, and a change while the simulation runs
  const s = sim(text({ a1: set('stp_cost: 200000') }));
  s.runTo(3000);
  const cost = s.engine.params.get('stp-cost', 'a', null, 'iface:a:p1');
  assert.deepEqual([cost.value, cost.source], [200000, 'configured']);
  assert.match(cost.where, /a:p1 \(l2\.stp_cost, /);
  s.engine.setObjectParams(model(text({})));
  assert.deepEqual(Array.from(s.engine.tree(1).rootPorts).sort(), ['a|p1', 'c|p2'], 'the tree is elected again');
});

const ROUTED = (rSettings, extra = '') => `netatlas: 1
title: l3
devices:
  - {id: h1, type: endpoint, interfaces: [{id: eth0, ip: 10.1.0.10/24}], routes: [{prefix: 0.0.0.0/0, via: 10.1.0.1}]}
  - id: r
    type: router
    interfaces: [{id: in, ip: 10.1.0.1/24}, {id: out, ip: 10.2.0.1/24}]
    routes: [{prefix: 10.9.0.0/24, via: 10.1.0.2}]
${rSettings}  - {id: r2, type: router, interfaces: [{id: e0, ip: 10.1.0.2/24}, {id: e1, ip: 10.9.0.1/24}], routes: [{prefix: 0.0.0.0/0, via: 10.1.0.1}]}
  - {id: h2, type: endpoint, interfaces: [{id: eth0, ip: 10.2.0.20/24}], routes: [{prefix: 0.0.0.0/0, via: 10.2.0.1}]}
  - {id: sw, type: switch, interfaces: [{id: p1, vlans: 1}, {id: p2, vlans: 1}, {id: p3, vlans: 1}]}
links:
  - {id: a, a: "h1:eth0", b: "sw:p1"}
  - {id: b, a: "r:in", b: "sw:p2"}
  - {id: c, a: "r2:e0", b: "sw:p3"}
  - {id: d, a: "r:out", b: "h2:eth0"}
${extra}`;

test('ICMP redirects: off unless configured; on (from the device setting) a router that forwards back out of the interface tells the sender of the better next hop, and forwards anyway', () => {
  for (const [settings, want] of [['', 0], ['    settings: {security: {icmp_redirects: true}}\n', 1]]) {
    const s = sim(ROUTED(settings));
    s.runTo(5000);
    const t = s.sendTest({ from: 'h1', to: '10.9.0.1', kind: 'icmp' });
    s.runTo(s.now + 5000);
    const red = ev(s, (e) => e.device === 'r' && e.what === 'Redirect');
    assert.equal(red.length > 0, want === 1, settings);
    if (want) assert.match(red[0].detail, /use 10\.1\.0\.2 for 10\.9\.0\.1; r forwards .* anyway \(send ICMP redirects On \(configured on r:in \(security\.icmp_redirects, set on the device\)\)\)/);
    assert.equal(t.ok, true, 'forwarded anyway: the echo is answered');
  }
});

test('ICMP unreachables: on by default; off on the ingress interface (a port profile’s value on the device) silences net unreachable', () => {
  for (const [settings, sends] of [['', true], ['    settings: {security: {icmp_unreachables: false}}\n', false]]) {
    const s = sim(ROUTED(settings).replace("routes: [{prefix: 10.9.0.0/24, via: 10.1.0.2}]", 'routes: []'));
    s.runTo(5000);
    s.sendTest({ from: 'h1', to: '10.77.0.1', kind: 'icmp' });
    s.runTo(s.now + 5000);
    assert.equal(ev(s, (e) => e.device === 'r' && /Net Unreachable/.test(e.what || '')).length > 0, sends, settings);
    if (!sends) assert.ok(ev(s, (e) => e.device === 'r' && /sends no ICMP error .* send ICMP unreachables Off \(configured on r:in \(security\.icmp_unreachables, set on the device\)\)/.test(e.detail)).length > 0);
  }
});

test('proxy ARP: off unless configured; on, the router answers for an address it routes out of another interface with its own MAC', () => {
  // h1 has a /8 and no gateway: it ARPs for 10.2.0.20 directly
  const extra = '';
  const host = (settings) =>
    ROUTED(settings, extra).replace("  - {id: h1, type: endpoint, interfaces: [{id: eth0, ip: 10.1.0.10/24}], routes: [{prefix: 0.0.0.0/0, via: 10.1.0.1}]}", '  - {id: h1, type: endpoint, interfaces: [{id: eth0, ip: 10.1.0.10/8}]}');
  for (const [settings, answers] of [['', false], ['    settings: {security: {proxy_arp: true}}\n', true]]) {
    const s = sim(host(settings));
    s.runTo(5000);
    const t = s.sendTest({ from: 'h1', to: '10.2.0.20', kind: 'icmp' });
    s.runTo(s.now + 8000);
    const proxied = ev(s, (e) => e.device === 'r' && /proxy ARP/.test(e.detail || ''));
    assert.equal(proxied.length > 0, answers, settings);
    assert.equal(t.ok, answers, 'the echo is answered through r only with proxy ARP');
  }
});

test('gratuitous ARP: send off: an interface coming up announces nothing; accept off: an unsolicited ARP changes no entry', () => {
  const s = sim(ROUTED('    settings: {security: {gratuitous_arp_send: false}}\n'));
  s.runTo(3000);
  assert.ok(ev(s, (e) => e.device === 'r' && e.what === 'no gratuitous ARP').length >= 2);
  assert.equal(ev(s, (e) => e.device === 'r' && e.protocol === 'garp' && /came up/.test(e.detail) && e.kind === 'message').length, 0);
  const on = sim(ROUTED(''));
  on.runTo(3000);
  assert.equal(ev(on, (e) => e.device === 'r' && e.what === 'no gratuitous ARP').length, 0);
  // accept: r2 knows r's MAC; a gratuitous ARP from another MAC for r's address is ignored with accept off
  const acc = sim(ROUTED('', '').replace("  - {id: r2, type: router, interfaces: [{id: e0, ip: 10.1.0.2/24}, {id: e1, ip: 10.9.0.1/24}], routes: [{prefix: 0.0.0.0/0, via: 10.1.0.1}]}", '  - {id: r2, type: router, settings: {security: {gratuitous_arp_accept: false}}, interfaces: [{id: e0, ip: 10.1.0.2/24}, {id: e1, ip: 10.9.0.1/24}], routes: [{prefix: 0.0.0.0/0, via: 10.1.0.1}]}'));
  acc.runTo(3000);
  acc.sendTest({ from: 'h1', to: '10.9.0.1', kind: 'icmp' });
  acc.runTo(acc.now + 3000);
  const e = acc.engine;
  const l3 = e.net.devices.get('h1').l3.get('eth0');
  const r2l3 = e.net.devices.get('r2').l3.get('e0');
  const rAddr = e.net.devices.get('r').l3.get('in').addrs[0].addr;
  e.gratuitous('h1', l3, rAddr, '02:00:00:00:99:99', 'a test');
  acc.runTo(acc.now + 1000);
  void r2l3;
  assert.ok(ev(acc, (x) => x.device === 'r2' && x.what === 'gratuitous ARP ignored').length > 0);
});
