// The policy engine through routed topologies, with communication-matrix rows: a relation's
// packets, IP protocols without ports and their sessions, related ICMP errors, tunnels carried
// in UDP and their underlay alternatives — static and simulation alike. (Rows match addresses:
// a tunnel's ends by their outer addresses.)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { load, model, rowPolicy } from './helpers.mjs';

const C = load('analysis/communication.js');
const S = load('analysis/sim/simulation.js');


const check = (m, from, to, svc = 'tcp/80', snap = null) => C.checkCommunication(m, { from, to, service: svc }, snap);
const layer = (c, id) => c.layers.find((l) => l.id === id);
const end = (c) => (c.trace && c.trace.paths[0] ? c.trace.paths[0].end : null);
function tcp(s, from, to) {
  const t = s.sendTest({ from, to, kind: 'tcp', port: 80 });
  assert.equal(typeof t, 'object', String(t));
  s.runTo(s.now + 10000);
  return t;
}




function c0(c) {
  const h = c.trace ? c.trace.paths[0].hops.find((x) => x.device === 'fw') : null;
  return h && h.why.policyUndecided ? h.why.policyUndecided : undefined;
}

// ------------------------------------------------------------------ the owner across several hops (Engine.ownerSeenFrom)





// ------------------------------------------------------------------ a written rule base and the relations through it

test('a written rule base decides the packets of a relation through the firewall too, as the path tracer does: an ntp relation of the model denied by rule 1 never answers; permitted, it does', () => {
  const T = (action) => `netatlas: 1
title: a relation through a rule base
devices:
  - {id: cl, type: server, interfaces: [{id: eth0, ip: 10.1.0.10/24}], routes: [{prefix: 0.0.0.0/0, via: 10.1.0.1}]}
  - id: fw
    type: firewall
    interfaces: [{id: in, ip: 10.1.0.1/24}, {id: out, ip: 10.2.0.254/24}]
${rowPolicy('allow', [{ 'd-ip': '10.2.0.1/32', 'p-type': 'UDP', 'd-port': '123', action }])}  - {id: srv, type: server, interfaces: [{id: eth0, ip: 10.2.0.1/24}], routes: [{prefix: 0.0.0.0/0, via: 10.2.0.254}]}
links:
  - {id: a, a: "cl:eth0", b: "fw:in"}
  - {id: b, a: "fw:out", b: "srv:eth0"}
relations:
  - {id: n, protocol: ntp, endpoints: ["cl", "srv"]}
`;
  const m = model(T('DENY'));
  assert.equal(layer(check(m, 'cl', '10.2.0.1', 'udp/123'), 'policy').verdict, 'violated');
  const s = new S.Simulation(m);
  s.runTo(150000);
  assert.ok(s.events().some((e) => e.kind === 'drop' && e.device === 'fw' && /10\.2\.0\.1:123.*cm-1/.test(e.detail)), 'the firewall drops the relation’s requests by its rule (converted to cm-1)');
  assert.equal(s.events().filter((e) => e.kind === 'message' && e.what === 'Server response').length, 0);
  const p = new S.Simulation(model(T('ACCEPT')));
  p.runTo(150000);
  assert.ok(p.events().filter((e) => e.kind === 'message' && e.what === 'Server response').length >= 2);
});


// ------------------------------------------------------------------ the owner is local in the routing context walked; the packet's own next hop





// ------------------------------------------------------------------ a written rule base and IP protocols without ports (GRE …)

// a GRE tunnel between r1 and r2 whose outer packets cross the firewall; h1 and h2 talk through the tunnel
const GRE = (rows, def = 'deny') => `netatlas: 1
title: gre through a firewall
devices:
  - id: r1
    type: router
    interfaces: [{id: wan, ip: 198.51.100.1/30}, {id: lan, ip: 10.1.0.1/24}]
    logical_interfaces: [{id: tun0, type: tunnel, ip: 172.16.0.1/30, source: wan, destination: 203.0.113.1}]
    routes: [{prefix: 203.0.113.0/30, via: 198.51.100.2}, {prefix: 10.2.0.0/24, via: 172.16.0.2}]
  - id: r2
    type: router
    interfaces: [{id: wan, ip: 203.0.113.1/30}, {id: lan, ip: 10.2.0.1/24}]
    logical_interfaces: [{id: tun0, type: tunnel, ip: 172.16.0.2/30, source: wan, destination: 198.51.100.1}]
    routes: [{prefix: 198.51.100.0/30, via: 203.0.113.2}, {prefix: 10.1.0.0/24, via: 172.16.0.1}]
  - id: fw
    type: firewall
    interfaces: [{id: a, ip: 198.51.100.2/30}, {id: b, ip: 203.0.113.2/30}]
${rowPolicy(def, rows)}  - {id: h1, type: endpoint, interfaces: [{id: eth0, ip: 10.1.0.10/24}], routes: [{prefix: 0.0.0.0/0, via: 10.1.0.1}]}
  - {id: h2, type: endpoint, interfaces: [{id: eth0, ip: 10.2.0.10/24}], routes: [{prefix: 0.0.0.0/0, via: 10.2.0.1}]}
links:
  - {id: l1, a: "r1:wan", b: "fw:a"}
  - {id: l2, a: "fw:b", b: "r2:wan"}
  - {id: la, a: "r1:lan", b: "h1:eth0"}
  - {id: lb, a: "r2:lan", b: "h2:eth0"}
relations:
  - {id: gre, protocol: gre, endpoints: ["r1:tun0", "r2:tun0"]}
`;

test('a written rule base decides an IP protocol without ports too: default deny with no rules drops the GRE tunnel’s outer packets (it stays down, h1 cannot reach h2); a proto-any address rule permits them (a stateful session by their address pair, the tunnel up, the traffic through); a tcp rule does not match them — static and simulation alike', () => {
  const run = (rules) => {
    const m = model(GRE(rules));
    const s = new S.Simulation(m);
    s.runTo(30000);
    const t = s.sendTest({ from: 'h1', to: '10.2.0.10', kind: 'icmp' });
    s.runTo(s.now + 5000);
    return { m, s, t, c: check(m, 'h1', 'h2', 'icmp') };
  };
  // default deny, no rules
  let r = run([]);
  const drop = r.s.events().find((e) => e.kind === 'drop' && e.device === 'fw' && /GRE Keepalive/.test(e.detail));
  assert.ok(drop, 'the firewall decided the outer packet');
  assert.match(drop.detail, /drops IP protocol 47 198\.51\.100\.1 → 203\.0\.113\.1 \(GRE Keepalive\): no row decides \(its default action, deny\)/);
  assert.equal(r.s.sessions('r1', 'gre')[0].state, 'Down');
  assert.equal(r.t.ok, false);
  assert.equal(r.c.verdict, 'violated', r.c.headline);
  assert.match(r.c.trace.paths[0].end.detail, /the tunnel's outer packet \(198\.51\.100\.1 → 203\.0\.113\.1\) is denied/);
  // permitted by address, proto any — one direction written, the answers by the session
  r = run([{ 's-ip': '198.51.100.1/32', 'd-ip': '203.0.113.1/32', 'p-type': 'IPV4', action: 'ACCEPT' }]);
  assert.ok(r.s.events().some((e) => e.kind === 'table' && e.device === 'fw' && /opens a session IP protocol 47 198\.51\.100\.1 → 203\.0\.113\.1 \(cm-1/.test(e.detail)));
  assert.equal(r.s.sessions('r1', 'gre')[0].state, 'Up');
  assert.equal(r.t.ok, true, r.t.result);
  assert.equal(r.c.verdict, 'satisfied', r.c.headline);
  assert.ok(r.s.sessionTable('fw').some((x) => x.proto === 'other' && /^IP protocol 47 198\.51\.100\.1 → 203\.0\.113\.1$/.test(x.flow)), JSON.stringify(r.s.sessionTable('fw')));
  // a tcp rule says nothing about GRE: still the default
  r = run([{ 's-ip': '198.51.100.1/32', 'd-ip': '203.0.113.1/32', 'p-type': 'TCP', action: 'ACCEPT' }]);
  assert.equal(r.s.sessions('r1', 'gre')[0].state, 'Down');
  assert.equal(r.t.ok, false);
  assert.equal(r.c.verdict, 'violated', r.c.headline);
});

// ------------------------------------------------------------------ portless protocols keep their identity in a stateful policy

// r1 and r2 through fw: a GRE tunnel (tun0) and an IP-in-IP tunnel (tun1) between the same outer addresses
const TWO = (rows, ipip, o = {}) => `netatlas: 1
title: two portless protocols between one address pair
devices:
  - id: r1
    type: router
    interfaces: [{id: wan, ip: 198.51.100.1/30}]
    logical_interfaces: [{id: tun0, type: tunnel, ip: 172.16.0.1/30, source: wan, destination: 203.0.113.1}, {id: tun1, type: tunnel, ip: 172.16.1.1/30, source: wan, destination: 203.0.113.1}]
    routes: [{prefix: 203.0.113.0/30, via: 198.51.100.2}]
  - id: r2
    type: router
    interfaces: [{id: wan, ip: 203.0.113.1/30}]
    logical_interfaces: [{id: tun0, type: tunnel, ip: 172.16.0.2/30, source: wan, destination: 198.51.100.1}, {id: tun1, type: tunnel, ip: 172.16.1.2/30, source: wan, destination: 198.51.100.1}]
    routes: [{prefix: 198.51.100.0/30, via: 203.0.113.2}]
  - id: fw
    type: firewall
    interfaces: [{id: a, ip: 198.51.100.2/30}, {id: b, ip: 203.0.113.2/30}]
${rowPolicy('deny', rows, o.stateless ? ', stateful: false' : '')}links:
  - {id: l1, a: "r1:wan", b: "fw:a"}
  - {id: l2, a: "fw:b", b: "r2:wan"}
relations:
  - {id: gre, protocol: gre, endpoints: ["r1:tun0", "r2:tun0"]}
  - ${ipip}
`;
const R1R2 = [{ 's-host': 'r1', 's-ip': '198.51.100.1/32', 'd-host': 'r2', 'd-ip': '203.0.113.1/32', 'p-type': 'IPV4', action: 'ACCEPT' }];
const R2R1 = [{ 's-host': 'r2', 's-ip': '203.0.113.1/32', 'd-host': 'r1', 'd-ip': '198.51.100.1/32', 'p-type': 'IPV4', action: 'ACCEPT' }];
const fwDrops = (s, re) => s.events().filter((e) => e.kind === 'drop' && e.device === 'fw' && re.test(e.detail));

test('a stateful policy keeps portless IP protocols apart: a GRE session r1 → r2 (permitted, proto any) lets GRE’s answers back but not IP-in-IP from r2 between the same two addresses — that is decided by the rules (no rule: the default deny); IP-in-IP r1 → r2 opens a session of its own, and its own answers pass by it', () => {
  // the IP-in-IP tunnel one way only, r2 → r1: the reverse of the GRE session
  let s = new S.Simulation(model(TWO(R1R2, '{id: ipip, protocol: ipip, direction: unidirectional, endpoints: ["r2:tun1", "r1:tun1"]}')));
  s.runTo(30000);
  assert.deepEqual(['r1', 'r2'].map((d) => s.sessions(d, 'gre')[0].state), ['Up', 'Up'], 'GRE’s keepalives and their answers (one session)');
  const gre = s.sessionTable('fw').filter((x) => x.proto === 'other');
  assert.deepEqual(gre.map((x) => x.flow), ['IP protocol 47 198.51.100.1 → 203.0.113.1'], 'one session, GRE’s, by its protocol number');
  const ipipDrops = fwDrops(s, /drops IP protocol 4 203\.0\.113\.1 → 198\.51\.100\.1 \(IP-in-IP IP-in-IP packet\): no row decides \(its default action, deny\)/);
  assert.ok(ipipDrops.length >= 5, `every IP-in-IP packet r2 → r1 is decided by the rules and dropped (${ipipDrops.length})`);
  assert.ok(!s.events().some((e) => e.kind === 'route' && e.device === 'fw' && e.protocol === 'ipip'), 'none forwarded by the GRE session');
  assert.ok(!s.events().some((e) => e.kind === 'state' && e.device === 'r1' && e.protocol === 'ipip' && e.what === 'Up'), 'r1 receives no IP-in-IP');
  // both ways: r1 → r2 opens IP-in-IP's own session (the rule), r2's packets pass by it
  s = new S.Simulation(model(TWO(R1R2, '{id: ipip, protocol: ipip, endpoints: ["r1:tun1", "r2:tun1"]}')));
  s.runTo(30000);
  // (the tunnel's demonstration data opens none: it stands for traffic, and r2's is dropped until r1's traffic opens it)
  assert.deepEqual(s.sessionTable('fw').filter((x) => x.proto === 'other').map((x) => x.flow), ['IP protocol 47 198.51.100.1 → 203.0.113.1']);
  assert.ok(fwDrops(s, /drops IP protocol 4 203\.0\.113\.1 → 198\.51\.100\.1/).length > 0);
  assert.ok(!s.events().some((e) => e.kind === 'state' && e.device === 'r1' && e.protocol === 'ipip' && e.what === 'Up'));
  const ping = s.sendTest({ from: 'r1', to: '172.16.1.2', kind: 'icmp' });
  s.runTo(45000);
  assert.equal(ping.ok, true, ping.result);
  assert.deepEqual(s.sessionTable('fw').filter((x) => x.proto === 'other').map((x) => x.flow), ['IP protocol 4 198.51.100.1 → 203.0.113.1', 'IP protocol 47 198.51.100.1 → 203.0.113.1']);
  assert.ok(s.events().some((e) => e.kind === 'route' && e.device === 'fw' && e.protocol === 'ipip' && /routes 203\.0\.113\.1 → 198\.51\.100\.1/.test(e.detail)), 'r2’s IP-in-IP passes by its own session');
  assert.ok(s.events().some((e) => e.kind === 'state' && e.device === 'r1' && e.protocol === 'ipip' && e.what === 'Up'));
});

test('a stateless policy decides each portless packet by the rules: GRE’s answers r2 → r1 and IP-in-IP r2 → r1 are both dropped without a rule for them (no session table); a rule for each way permits both protocols', () => {
  let s = new S.Simulation(model(TWO(R1R2, '{id: ipip, protocol: ipip, direction: unidirectional, endpoints: ["r2:tun1", "r1:tun1"]}', { stateless: true })));
  s.runTo(30000);
  assert.deepEqual(s.sessionTable('fw'), []);
  assert.ok(fwDrops(s, /drops IP protocol 47 203\.0\.113\.1 → 198\.51\.100\.1 \(GRE Keepalive reply\): no row decides/).length > 0, 'GRE’s answers: no rule');
  assert.ok(fwDrops(s, /drops IP protocol 4 203\.0\.113\.1 → 198\.51\.100\.1 .*no row decides/).length > 0);
  assert.equal(s.sessions('r1', 'gre')[0].state, 'Down');
  s = new S.Simulation(model(TWO(R1R2.concat(R2R1), '{id: ipip, protocol: ipip, direction: unidirectional, endpoints: ["r2:tun1", "r1:tun1"]}', { stateless: true })));
  s.runTo(30000);
  assert.equal(fwDrops(s, /IP protocol/).length, 0);
  assert.equal(s.sessions('r1', 'gre')[0].state, 'Up');
  assert.ok(s.events().some((e) => e.kind === 'state' && e.device === 'r1' && e.protocol === 'ipip' && e.what === 'Up'));
});

// the same outer addresses in two VRFs of fw: GRE r1 ↔ r2 in red, IP-in-IP r4 → r3 (one way) in blue
const VRF2 = `netatlas: 1
title: two routing contexts with the same outer addresses
devices:
  - {id: r1, type: router, interfaces: [{id: wan, ip: 198.51.100.1/30}], logical_interfaces: [{id: tun0, type: tunnel, ip: 172.16.0.1/30, source: wan, destination: 203.0.113.1}], routes: [{prefix: 203.0.113.0/30, via: 198.51.100.2}]}
  - {id: r2, type: router, interfaces: [{id: wan, ip: 203.0.113.1/30}], logical_interfaces: [{id: tun0, type: tunnel, ip: 172.16.0.2/30, source: wan, destination: 198.51.100.1}], routes: [{prefix: 198.51.100.0/30, via: 203.0.113.2}]}
  - {id: r3, type: router, interfaces: [{id: wan, ip: 198.51.100.1/30}], logical_interfaces: [{id: tun1, type: tunnel, ip: 172.16.1.1/30, source: wan, destination: 203.0.113.1}], routes: [{prefix: 203.0.113.0/30, via: 198.51.100.2}]}
  - {id: r4, type: router, interfaces: [{id: wan, ip: 203.0.113.1/30}], logical_interfaces: [{id: tun1, type: tunnel, ip: 172.16.1.2/30, source: wan, destination: 198.51.100.1}], routes: [{prefix: 198.51.100.0/30, via: 203.0.113.2}]}
  - id: fw
    type: firewall
    interfaces:
      - {id: ra, ip: 198.51.100.2/30, vrf: red}
      - {id: rb, ip: 203.0.113.2/30, vrf: red}
      - {id: ba, ip: 198.51.100.2/30, vrf: blue}
      - {id: bb, ip: 203.0.113.2/30, vrf: blue}
${rowPolicy('deny', [{ 's-ip': '198.51.100.1/32', 'd-ip': '203.0.113.1/32', 'p-type': 'IPV4', action: 'ACCEPT' }])}links:
  - {id: l1, a: "r1:wan", b: "fw:ra"}
  - {id: l2, a: "fw:rb", b: "r2:wan"}
  - {id: l3, a: "r3:wan", b: "fw:ba"}
  - {id: l4, a: "fw:bb", b: "r4:wan"}
relations:
  - {id: gre, protocol: gre, endpoints: ["r1:tun0", "r2:tun0"]}
  - {id: ipip, protocol: ipip, direction: unidirectional, endpoints: ["r4:tun1", "r3:tun1"]}
`;

test('overlapping routing contexts: the same outer address pair in red (GRE r1 ↔ r2, a session) and in blue (IP-in-IP r4 → r3) — blue’s packets inherit nothing from red’s session; red’s GRE is up', () => {
  const s = new S.Simulation(model(VRF2));
  s.runTo(30000);
  assert.deepEqual(['r1', 'r2'].map((d) => s.sessions(d, 'gre')[0].state), ['Up', 'Up']);
  assert.ok(fwDrops(s, /drops IP protocol 4 203\.0\.113\.1 → 198\.51\.100\.1 .*no row decides/).length > 0);
  assert.ok(!s.events().some((e) => e.kind === 'state' && e.device === 'r3' && e.protocol === 'ipip' && e.what === 'Up'));
  assert.deepEqual(s.sessionTable('fw').map((x) => x.flow), ['IP protocol 47 198.51.100.1 → 203.0.113.1']);
});

// ------------------------------------------------------------------ related ICMP errors about an echo

// h1 → fw (stateful, default deny; h1's ICMP permitted) → r → a 1280-byte link → h2
const PMTU = (v6, extra = '') => `netatlas: 1
title: related errors about an echo
devices:
  - {id: h1, type: endpoint, interfaces: [{id: eth0, ip: ${v6 ? '2001:db8:1::10/64' : '10.1.0.10/24'}}], routes: [{prefix: ${v6 ? '::/0' : '0.0.0.0/0'}, via: ${v6 ? '2001:db8:1::1' : '10.1.0.1'}}]}
  - id: fw
    type: firewall
    interfaces: [{id: in, ip: ${v6 ? '2001:db8:1::1/64' : '10.1.0.1/24'}}, {id: out, ip: ${v6 ? '2001:db8:2::1/64' : '10.2.0.1/24'}}]
    routes: [{prefix: ${v6 ? '2001:db8:3::/64' : '10.3.0.0/24'}, via: ${v6 ? '2001:db8:2::2' : '10.2.0.2'}}]
${rowPolicy('deny', [{ 's-host': 'h1', 's-ip': v6 ? '"2001:db8:1::10/128"' : '10.1.0.10/32', 'p-type': 'ICMP', action: 'ACCEPT' }, { 's-host': 'h1', 's-ip': v6 ? '"2001:db8:1::10/128"' : '10.1.0.10/32', 'p-type': 'UDP', 'd-port': '9999', action: 'ACCEPT' }])}  - {id: r, type: router, interfaces: [{id: a, ip: ${v6 ? '2001:db8:2::2/64' : '10.2.0.2/24'}}, {id: b, ip: ${v6 ? '2001:db8:3::1/64' : '10.3.0.1/24'}, mtu: 1280}], routes: [{prefix: ${v6 ? '2001:db8:1::/64' : '10.1.0.0/24'}, via: ${v6 ? '2001:db8:2::1' : '10.2.0.1'}}]}
  - {id: h2, type: endpoint, interfaces: [{id: eth0, ip: ${v6 ? '2001:db8:3::10/64' : '10.3.0.10/24'}, mtu: 1280}], routes: [{prefix: ${v6 ? '::/0' : '0.0.0.0/0'}, via: ${v6 ? '2001:db8:3::1' : '10.3.0.1'}}]}
links:
  - {id: l1, a: "h1:eth0", b: "fw:in"}
  - {id: l2, a: "fw:out", b: "r:a"}
  - {id: l3, a: "r:b", b: "h2:eth0"}
${extra}`;

test('related ICMP errors through a stateful default-deny firewall: an IPv4 Fragmentation Needed and an IPv6 Packet Too Big about a permitted echo belong to its session (the quoted echo by its identifier, RFC 1191 / 8201, RFC 4890 §4.3.1) and reach h1; a Port Unreachable about a permitted UDP datagram likewise', () => {
  for (const v6 of [false, true]) {
    const s = new S.Simulation(model(PMTU(v6)));
    s.runTo(10000);
    const dst = v6 ? '2001:db8:3::10' : '10.3.0.10';
    const t = s.sendTest({ from: 'h1', to: dst, kind: 'icmp', size: 1400, df: true });
    s.runTo(s.now + 5000);
    const err = v6 ? 'Packet Too Big' : 'Frag Needed';
    assert.match(t.result, new RegExp(`^${err} from ${v6 ? '2001:db8:2::2' : '10\\.2\\.0\\.2'} \\(r\\): the packet is too big for the path and DF is set \\(path MTU 1280\\)`), `IPv${v6 ? 6 : 4}: ${t.result}`);
    assert.equal(fwDrops(s, /./).length, 0, 'fw drops nothing');
    assert.ok(s.sessionTable('fw').some((x) => x.proto === 'icmp' && /\(echo 1\)$/.test(x.flow)), 'the echo’s session, by its identifier');
    // an echo that fits: answered, its session as before
    const ok = s.sendTest({ from: 'h1', to: dst, kind: 'icmp' });
    s.runTo(s.now + 5000);
    assert.equal(ok.ok, true, ok.result);
    // UDP to a port h2 does not listen on: its Port Unreachable passes by the datagram's session
    const u = s.sendTest({ from: 'h1', to: dst, kind: 'udp', port: 9999 });
    s.runTo(s.now + 5000);
    assert.match(u.result, /Port Unreachable/, u.result);
    assert.equal(fwDrops(s, /./).length, 0);
  }
});

// ------------------------------------------------------------------ a tunnel carried in UDP through a written policy

// r1 and r2 through fw (default deny), the tunnel's relation of the protocol given; the source and destination forms vary
const UDPTUN = (proto, rows, o = {}) => `netatlas: 1
title: a UDP tunnel through a firewall
devices:
  - id: r1
    type: router
    interfaces: [{id: wan, ip: 198.51.100.1/30}, {id: lan, ip: 10.1.0.1/24}]
    logical_interfaces: [{id: tun0, type: tunnel, ip: 172.16.0.1/30, source: ${o.src || 'wan'}, destination: ${o.dst || '203.0.113.1'}}]
    routes: [{prefix: 203.0.113.0/30, via: 198.51.100.2}, {prefix: 10.2.0.0/24, via: 172.16.0.2}]
  - id: r2
    type: router
    interfaces: [{id: lan, ip: 10.2.0.1/24}, {id: wan, ip: 203.0.113.1/30}]
    logical_interfaces: [{id: tun0, type: tunnel, ip: 172.16.0.2/30, source: wan, destination: 198.51.100.1}]
    routes: [{prefix: 198.51.100.0/30, via: 203.0.113.2}, {prefix: 10.1.0.0/24, via: 172.16.0.1}]
  - id: fw
    type: firewall
    interfaces: [{id: a, ip: 198.51.100.2/30}, {id: b, ip: 203.0.113.2/30}]
${rowPolicy('deny', rows)}  - {id: h1, type: endpoint, interfaces: [{id: eth0, ip: 10.1.0.10/24}], routes: [{prefix: 0.0.0.0/0, via: 10.1.0.1}]}
  - {id: h2, type: endpoint, interfaces: [{id: eth0, ip: 10.2.0.10/24}], routes: [{prefix: 0.0.0.0/0, via: 10.2.0.1}]}
links:
  - {id: l1, a: "r1:wan", b: "fw:a"}
  - {id: l2, a: "fw:b", b: "r2:wan"}
  - {id: la, a: "r1:lan", b: "h1:eth0"}
  - {id: lb, a: "r2:lan", b: "h2:eth0"}
relations:
  - {id: t, protocol: ${proto}, endpoints: ["r1:tun0", "r2:tun0"]}
`;
/** UDP to a port both ways between the two tunnel ends (r1's wan 198.51.100.1, r2's 203.0.113.1) */
const both = (port) => [
  { 's-host': 'r1', 's-ip': '198.51.100.1/32', 'd-host': 'r2', 'd-ip': '203.0.113.1/32', 'p-type': 'UDP', 'd-port': String(port), action: 'ACCEPT' },
  { 's-host': 'r2', 's-ip': '203.0.113.1/32', 'd-host': 'r1', 'd-ip': '198.51.100.1/32', 'p-type': 'UDP', 'd-port': String(port), action: 'ACCEPT' },
];
const ping = (s) => {
  const t = s.sendTest({ from: 'h1', to: '10.2.0.10', kind: 'icmp' });
  s.runTo(s.now + 5000);
  return t;
};

test('a tunnel carried in UDP (WireGuard 51820, VXLAN 4789) through a default-deny policy that permits its outer UDP port: the outer packets are UDP to that port between the tunnel’s source and destination — the simulation’s handshakes, keepalives and data, and the path tracer’s outer walk alike; another port permitted: denied in both', () => {
  for (const [proto, port] of [['wireguard', 51820], ['vxlan', 4789]]) {
    const m = model(UDPTUN(proto, both(port)));
    const s = new S.Simulation(m);
    s.runTo(30000);
    const t = ping(s);
    assert.equal(t.ok, true, `${proto}: ${t.result}`);
    const rows = s.sessionTable('fw');
    assert.ok(rows.length > 0 && rows.every((x) => x.proto === 'udp' && new RegExp(`:${port}$`).test(x.flow)), `${proto}: ${JSON.stringify(rows.map((x) => x.flow))}`);
    assert.equal(fwDrops(s, /./).length, 0, `${proto}: nothing dropped`);
    const c = check(m, 'h1', 'h2', 'icmp');
    assert.equal(c.verdict, 'satisfied', `${proto}: ${c.headline}`);
    // another port: the outer packets match no rule
    const m2 = model(UDPTUN(proto, both(port + 1)));
    const s2 = new S.Simulation(m2);
    s2.runTo(30000);
    assert.equal(ping(s2).ok, false);
    assert.ok(fwDrops(s2, new RegExp(`drops UDP 198\\.51\\.100\\.1:\\d+ → 203\\.0\\.113\\.1:${port} .*no row decides`)).length > 0, proto);
    const c2 = check(m2, 'h1', 'h2', 'icmp');
    assert.equal(c2.verdict, 'violated', c2.headline);
    assert.match(end(c2).detail, /the tunnel's outer packet \(198\.51\.100\.1 → 203\.0\.113\.1\) is denied: fw denies udp\/\d+: no row decides/);
  }
});

test('the tunnel’s source written as an address and its destination as a device: the outer packet is from that address to the far end’s tunnel source, in the simulation and the path tracer — a rule naming the addresses decides it', () => {
  const rules = both(51820);
  for (const o of [{ src: '198.51.100.1' }, { dst: 'r2' }, { src: '198.51.100.1', dst: 'r2' }]) {
    const m = model(UDPTUN('wireguard', rules, o));
    const s = new S.Simulation(m);
    s.runTo(30000);
    assert.equal(ping(s).ok, true, JSON.stringify(o));
    const c = check(m, 'h1', 'h2', 'icmp');
    assert.equal(c.verdict, 'satisfied', `${JSON.stringify(o)}: ${c.headline}`);
    const hop = c.trace.paths[0].hops.find((h) => h.underlay);
    assert.ok(hop, 'the outer packet traced');
    assert.deepEqual([hop.underlay.hops[0].device, hop.underlay.end.device], ['r1', 'r2']);
  }
});

// ------------------------------------------------------------------ a tunnel's underlay over equal-cost alternatives

// r1's tunnel source (lo0) reaches r2's over fwA and fwB, equal cost; one firewall permits everything, the other denies
const ECMP_UNDER = (denyA, o = {}) => `netatlas: 1
title: a tunnel underlay over two equal-cost paths
devices:
  - id: r1
    type: router
    interfaces: [{id: a, ip: 10.0.1.1/30, mtu: 1500}, {id: b, ip: 10.0.2.1/30, mtu: 1500}, {id: lan, ip: 10.1.0.1/24, mtu: 1500}]
    logical_interfaces: [{id: lo0, type: loopback, ip: 192.0.2.1/32}, {id: tun0, type: tunnel, ip: 172.16.0.1/30, source: lo0, destination: 192.0.2.2}]
    routes: [{prefix: 192.0.2.2/32, via: 10.0.1.2}, {prefix: 192.0.2.2/32, via: 10.0.2.2}, {prefix: 10.2.0.0/24, via: 172.16.0.2}]
  - id: fwA
    type: firewall
    interfaces: [{id: i, ip: 10.0.1.2/30, mtu: 1500}, {id: o, ip: 10.0.3.1/30, mtu: 1500}]
    routes: [{prefix: 192.0.2.2/32, via: 10.0.3.2}, {prefix: 192.0.2.1/32, via: 10.0.1.1}]
${rowPolicy(denyA ? 'deny' : 'allow')}  - id: fwB
    type: firewall
    interfaces: [{id: i, ip: 10.0.2.2/30, mtu: 1500}, {id: o, ip: 10.0.4.1/30, mtu: 1500}]
    routes: [{prefix: 192.0.2.2/32, via: 10.0.4.2}, {prefix: 192.0.2.1/32, via: 10.0.2.1}]
${rowPolicy(denyA || o.both ? 'allow' : 'deny')}  - id: r2
    type: router
    interfaces: [{id: a, ip: 10.0.3.2/30, mtu: 1500}, {id: b, ip: 10.0.4.2/30, mtu: ${o.mtuB || 1500}}, {id: lan, ip: 10.2.0.1/24, mtu: 1500}]
    logical_interfaces: [{id: lo0, type: loopback, ip: 192.0.2.2/32}, {id: tun0, type: tunnel, ip: 172.16.0.2/30, source: lo0, destination: 192.0.2.1}]
    routes: [{prefix: 192.0.2.1/32, via: 10.0.3.1}, {prefix: 192.0.2.1/32, via: 10.0.4.1}, {prefix: 10.1.0.0/24, via: 172.16.0.1}]
  - {id: h1, type: endpoint, interfaces: [{id: eth0, ip: 10.1.0.10/24, mtu: 1500}], routes: [{prefix: 0.0.0.0/0, via: 10.1.0.1}]}
  - {id: h2, type: endpoint, interfaces: [{id: eth0, ip: 10.2.0.10/24, mtu: 1500}], routes: [{prefix: 0.0.0.0/0, via: 10.2.0.1}]}
links:
  - {id: la, a: "r1:a", b: "fwA:i", speed: 100M}
  - {id: lb, a: "r1:b", b: "fwB:i", speed: 100M}
  - {id: lc, a: "fwA:o", b: "r2:a", speed: 100M}
  - {id: ld, a: "fwB:o", b: "r2:b", speed: 100M}
  - {id: l1, a: "r1:lan", b: "h1:eth0", speed: 1G}
  - {id: l2, a: "r2:lan", b: "h2:eth0", speed: 1G}
relations:
  - {id: gre, protocol: gre, endpoints: ["r1:tun0", "r2:tun0"]}
${o.demand ? 'demands:\n  - {id: d, source: h1, destination: h2, bandwidth: 10M}\n' : ''}`;
const MTU = load('analysis/mtu.js');
const CAP = load('analysis/capacity.js');

test('a tunnel whose outer packet has two equal-cost underlay paths, one permitted and one denied: the trace evaluates both (partial: one path reaches h2, one stops at the denial), whichever firewall is the denying one — never satisfied or violated by the first alternative alone', () => {
  const sig = (c) => c.trace.paths.map((p) => (p.end.kind === 'reached' ? 'reached ' + p.end.device : `${p.end.reason}: ${/fw[AB]/.exec(p.end.detail)[0]}`)).sort();
  const a = check(model(ECMP_UNDER(false)), 'h1', 'h2', 'icmp');
  const b = check(model(ECMP_UNDER(true)), 'h1', 'h2', 'icmp');
  assert.equal(a.verdict, 'partial', a.headline);
  assert.equal(b.verdict, 'partial', b.headline);
  assert.deepEqual(sig(a), ['denied: fwB', 'reached h2']);
  assert.deepEqual(sig(b), ['denied: fwA', 'reached h2']);
  for (const c of [a, b]) {
    const hops = c.trace.paths.map((p) => p.hops.find((h) => h.underlay));
    assert.deepEqual(hops.map((h) => h.underlay.hops[1].device).sort(), ['fwA', 'fwB'], 'each path its own underlay alternative');
    assert.ok(hops.every((h) => h.notes.some((n) => /the outer packet has 2 equal-cost alternatives/.test(n))));
  }
});

test('a tunnel’s underlay alternatives each count for the path MTU and the capacity: the second alternative’s smaller MTU (r2:b 1400) limits the path MTU and is said to differ; a demand over the tunnel loads the cables of both alternatives', () => {
  const m = model(ECMP_UNDER(false, { both: true, mtuB: 1400, demand: true }));
  const c = check(m, 'h1', 'h2', 'icmp');
  assert.equal(c.verdict, 'satisfied', c.headline);
  assert.equal(c.trace.paths.length, 2);
  const pm = MTU.pathMtu(m, c);
  assert.equal(pm.forward.length, 2);
  assert.equal(pm.mtu, 1400 - 24, pm.text);
  assert.ok(pm.differs.some((x) => /The equal-cost paths differ/.test(x)), pm.differs.join(' | '));
  const res = CAP.capacityAnalysis(m);
  const loaded = new Set(res.loads.filter((l) => l.worst > 0).map((l) => l.resource.id));
  for (const id of ['link:la', 'link:lb', 'link:lc', 'link:ld']) assert.ok(loaded.has(id), `${id} carries the demand: ${Array.from(loaded).join(', ')}`);
});
