// A static route as its router knows it (analysis/static-route.ts), the static analysis paired with the protocol
// simulation: withdrawn only when its own interface goes down (a dark port, a LAG below its minimum, a VLAN interface
// without a port carrying its VLAN), a floating route then takes over; blackholed while that interface stays up and
// the next hop behind it is silent (behind a switch): the route stays in use, the traffic is lost, nothing takes
// over. For every case the failure analysis's verdict equals the simulation's, the routing tables choose the same
// next hops, and the simulated traffic behaves as the verdict says.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { load, model } from './helpers.mjs';

const F = load('analysis/failure.js');
const W = load('analysis/whatif.js');
const R = load('analysis/routing.js');
const V = load('analysis/static-route.js');
const T = load('analysis/trace.js');
const IP = load('analysis/ipmath.js');
const S = load('analysis/sim/simulation.js');

/** r1 reaches r2 directly or through a switch; a floating route goes through r3 (a direct cable). */
const ROUTED = (viaSwitch) => `netatlas: 1
title: static route verdicts
devices:
  - id: r1
    type: router
    interfaces: [{id: e0, ip: 10.0.0.1/24}, {id: e1, ip: 10.0.1.1/24}]
    routes:
      - {prefix: 10.9.0.0/16, via: 10.0.0.2}
      - {prefix: 10.9.0.0/16, via: 10.0.1.2, distance: 200}
      - {prefix: 10.8.0.0/16, interface: e0, via: 10.0.0.2}
      - {prefix: 10.7.0.0/16, interface: e0}
      - {prefix: 10.6.0.0/16, blackhole: true}
  - id: r2
    type: router
    interfaces: [{id: e0, ip: 10.0.0.2/24}]
    logical_interfaces: [{id: lo0, type: loopback, ip: 10.9.9.9/32}]
    routes: [{prefix: 10.0.0.0/8, via: 10.0.0.1}]
  - id: r3
    type: router
    interfaces: [{id: e0, ip: 10.0.1.2/24}]
    logical_interfaces: [{id: lo0, type: loopback, ip: 10.9.9.10/32}]
    routes: [{prefix: 10.0.0.0/8, via: 10.0.1.1}]
${viaSwitch ? '  - {id: sw, type: switch, interfaces: [{id: p1, vlans: 1}, {id: p2, vlans: 1}, {id: p3, vlans: 1}]}\n  - {id: h, type: server, interfaces: [{id: eth0, ip: 10.0.0.50/24}]}' : ''}
links:
${viaSwitch ? '  - {id: l1, a: "r1:e0", b: "sw:p1"}\n  - {id: l2, a: "sw:p2", b: "r2:e0"}\n  - {id: lh, a: "h:eth0", b: "sw:p3"}' : '  - {id: l1, a: "r1:e0", b: "r2:e0"}'}
  - {id: l3, a: "r1:e1", b: "r3:e0"}
`;

/** r1 and r2 joined by a LAG of two cables (LACP), the floating route through r3. */
const LAG = `netatlas: 1
title: static route over a LAG
devices:
  - id: r1
    type: router
    interfaces: [{id: e0}, {id: e1}, {id: e2, ip: 10.0.1.1/24}]
    logical_interfaces: [{id: po1, type: virtual, members: [e0, e1], ip: 10.0.0.1/24}]
    routes:
      - {prefix: 10.9.0.0/16, via: 10.0.0.2}
      - {prefix: 10.9.0.0/16, via: 10.0.1.2, distance: 200}
  - id: r2
    type: router
    interfaces: [{id: e0}, {id: e1}]
    logical_interfaces: [{id: po1, type: virtual, members: [e0, e1], ip: 10.0.0.2/24}, {id: lo0, type: loopback, ip: 10.9.9.9/32}]
    routes: [{prefix: 10.0.0.0/8, via: 10.0.0.1}]
  - id: r3
    type: router
    interfaces: [{id: e0, ip: 10.0.1.2/24}]
    logical_interfaces: [{id: lo0, type: loopback, ip: 10.9.9.10/32}]
    routes: [{prefix: 10.0.0.0/8, via: 10.0.1.1}]
links:
  - {id: a, a: "r1:e0", b: "r2:e0"}
  - {id: b, a: "r1:e1", b: "r2:e1"}
  - {id: l3, a: "r1:e2", b: "r3:e0"}
relations:
  - {id: lag, protocol: lacp, endpoints: [r1, r2], over: [a, b], attrs: {mode: active}}
`;

/** a layer 3 switch whose VLAN interface reaches r2 on one port and a host on another; the floating route through r3 */
const SVI = (hostPort) => `netatlas: 1
title: static route over a VLAN interface
devices:
  - id: core
    type: switch
    layer3: true
    interfaces: [{id: p1, vlans: 10}${hostPort ? ', {id: p2, vlans: 10}' : ''}, {id: p3, routed: true, ip: 10.0.1.1/24}]
    logical_interfaces: [{id: Vlan10, type: virtual, vlan: 10, ip: 10.0.0.1/24}]
    routes:
      - {prefix: 10.9.0.0/16, via: 10.0.0.2}
      - {prefix: 10.9.0.0/16, via: 10.0.1.2, distance: 200}
  - id: r2
    type: router
    interfaces: [{id: e0, ip: 10.0.0.2/24}]
    logical_interfaces: [{id: lo0, type: loopback, ip: 10.9.9.9/32}]
    routes: [{prefix: 10.0.0.0/8, via: 10.0.0.1}]
  - id: r3
    type: router
    interfaces: [{id: e0, ip: 10.0.1.2/24}]
    logical_interfaces: [{id: lo0, type: loopback, ip: 10.9.9.10/32}]
    routes: [{prefix: 10.0.0.0/8, via: 10.0.1.1}]
${hostPort ? '  - {id: h, type: server, interfaces: [{id: eth0, ip: 10.0.0.50/24}]}' : ''}
links:
  - {id: l1, a: "core:p1", b: "r2:e0"}
${hostPort ? '  - {id: lh, a: "core:p2", b: "h:eth0"}' : ''}
  - {id: l3, a: "core:p3", b: "r3:e0"}
`;

/** The static side: the failure analysis's verdicts on every route, and the next hops `dev` chooses for `dest`. */
function analysed(m, fail, dev, dest) {
  const res = F.simulate(m, fail);
  const verdicts = m.devices.flatMap((d) => d.routes.map((r) => V.staticRouteVerdict(m, r, res.ctx)));
  const d = R.lookup(m, dev, '', IP.addrOf(dest), res.ctx);
  return { res, verdicts, hops: hopsOf(d), kind: d.kind };
}

/** The simulated side: the same after the failure has settled. */
function simulated(text, fail, dev, dest) {
  const s = new S.Simulation(model(text));
  s.runTo(40000);
  for (const f of fail) {
    if (f.startsWith('device:')) assert.ok(s.powerOff(f.slice(7)), f);
    else assert.ok(s.fail(f), f);
  }
  s.runTo(s.now + 40000);
  const snap = s.snapshot();
  const d = R.lookup(s.model, dev, '', IP.addrOf(dest), snap.ctx.at(dev) || snap.ctx);
  return { s, verdicts: s.staticRouteVerdicts(), hops: hopsOf(d), kind: d.kind };
}

const hopsOf = (d) => d.hops.map((h) => h.iface + '>' + (h.gateway ? IP.formatAddr(h.gateway) : '-')).join(',');
const kinds = (vs, dev) => vs.filter((v) => v.device === dev).map((v) => v.kind);

/** A ping from `from` to `to` in the simulation: its outcome once answered or given up. */
function ping(s, from, to) {
  const t = s.sendTest({ from, to, kind: 'icmp' });
  s.runTo(s.now + 5000);
  return t;
}

/** Pair the two sides for one case; return them for the case's own assertions. */
function pair(text, fail, dev, dest, expect) {
  const m = model(text);
  const a = analysed(m, fail, dev, dest);
  const b = simulated(text, fail, dev, dest);
  const label = `${fail.join(' + ') || 'nothing failed'}`;
  assert.deepEqual(kinds(a.verdicts, dev), expect, `${label}: the static verdicts of ${dev}`);
  assert.deepEqual(kinds(b.verdicts, dev), expect, `${label}: the simulated verdicts of ${dev}`);
  assert.deepEqual(b.verdicts.map((v) => [v.ref, v.kind, v.iface]), a.verdicts.map((v) => [v.ref, v.kind, v.iface]), `${label}: every route, both sides`);
  assert.equal(b.hops, a.hops, `${label}: ${dev} chooses the same next hops for ${dest}`);
  return { a, b };
}

test('behind a switch: the next hop fails, the route stays in use and its traffic is lost; no floating route takes over', () => {
  for (const fail of [['device:r2'], ['link:l2']]) {
    const { a, b } = pair(ROUTED(true), fail, 'r1', '10.9.9.9', ['blackholed', 'ok', 'blackholed', 'ok', 'ok']);
    assert.equal(a.hops, 'e0>10.0.0.2', 'still through r2');
    // the simulation: the router's ARP for the next hop gets no answer
    const t = ping(b.s, 'r1', '10.9.9.9');
    assert.equal(t.ok, false);
    assert.match(t.result, /10\.0\.0\.2 does not answer ARP/);
    // the floating route through r3 is not used: r3's own address behind it is lost too
    assert.match(ping(b.s, 'r1', '10.9.9.10').result, /10\.0\.0\.2 does not answer ARP/);
    // the failure result and the what-if list it, with why
    const bh = F.blackholedUnder(model(ROUTED(true)), a.res);
    assert.deepEqual(bh.map((v) => [v.device, v.vrf, v.prefix, v.via]), [['r1', '', '10.8.0.0/16', '10.0.0.2'], ['r1', '', '10.9.0.0/16', '10.0.0.2']]);
    assert.match(bh[1].why, /^the next hop 10\.0\.0\.2 does not answer on e0: .*e0 is up, so r1 keeps the route and drops the traffic \(no floating route takes over\)$/);
    const w = W.whatIf(model(ROUTED(true)), fail, { exact: true });
    assert.deepEqual(w.blackholed.map((v) => v.ref), bh.map((v) => v.ref));
    // the route state stays "up" (it is installed); the floating route takes nothing over
    assert.equal(a.res.routes.get('route:r1:0'), 'up');
    assert.equal(a.res.routes.get('route:r1:1'), 'up');
  }
});

test('the trace says why the traffic is lost behind a switch: the next hop is silent and the static route stays in use', () => {
  const m = model(ROUTED(true));
  const res = F.simulate(m, ['link:l2']);
  const t = T.tracePath(m, { from: 'r1', to: 'r3' }, res.ctx);
  assert.equal(t.paths[0].end.kind, 'stopped');
  assert.match(t.paths[0].end.detail, /^the next hop 10\.0\.0\.2 does not answer on e0: r2:e0 is down; the static route stays in use while e0 is up, so the traffic is lost \(no floating route takes over\)$/);
  assert.doesNotMatch(t.paths[0].end.detail, /not an address of a device in the model/);
});

test('a direct cable: the neighbour or the cable fails, the port goes dark, the route is withdrawn and the floating route takes over', () => {
  for (const fail of [['device:r2'], ['link:l1']]) {
    const { a, b } = pair(ROUTED(false), fail, 'r1', '10.9.9.9', ['withdrawn', 'ok', 'withdrawn', 'withdrawn', 'ok']);
    assert.equal(a.hops, 'e1>10.0.1.2', 'through r3 now');
    assert.equal(a.res.routes.get('route:r1:0'), 'down');
    assert.match(a.res.why.get('route:r1:0'), /^withdrawn: .*e0 is down/);
    assert.equal(a.res.routes.get('route:r1:1'), 'takeover');
    assert.deepEqual(F.blackholedUnder(model(ROUTED(false)), a.res), []);
    // the simulation: traffic to r3's address goes through r3 now
    const t = ping(b.s, 'r1', '10.9.9.10');
    assert.equal(t.ok, true, t.result);
  }
});

test('behind a switch, its own port goes dark (its cable or the switch fails): withdrawn, the floating route takes over', () => {
  for (const fail of [['link:l1'], ['device:sw']]) {
    const { a } = pair(ROUTED(true), fail, 'r1', '10.9.9.9', ['withdrawn', 'ok', 'withdrawn', 'withdrawn', 'ok']);
    assert.equal(a.hops, 'e1>10.0.1.2');
  }
});

test('nothing failed: every route ok on both sides; a blackhole route and an exit-interface route need no answering next hop', () => {
  pair(ROUTED(true), [], 'r1', '10.9.9.9', ['ok', 'ok', 'ok', 'ok', 'ok']);
  const m = model(ROUTED(true));
  assert.deepEqual(F.blackholedUnder(m, F.simulate(m, [])), []);
});

test('a LAG: one member down keeps the route; all members down withdraw it and the floating route takes over', () => {
  const one = pair(LAG, ['link:a'], 'r1', '10.9.9.9', ['ok', 'ok']);
  assert.equal(one.a.hops, 'po1>10.0.0.2');
  const both = pair(LAG, ['link:a', 'link:b'], 'r1', '10.9.9.9', ['withdrawn', 'ok']);
  assert.equal(both.a.hops, 'e2>10.0.1.2');
  const r2 = pair(LAG, ['device:r2'], 'r1', '10.9.9.9', ['withdrawn', 'ok']);
  assert.equal(r2.a.hops, 'e2>10.0.1.2');
});

test('a VLAN interface: down with its only port (withdrawn); up while another port carries its VLAN (blackholed)', () => {
  const alone = pair(SVI(false), ['device:r2'], 'core', '10.9.9.9', ['withdrawn', 'ok']);
  assert.equal(alone.a.hops, 'p3>10.0.1.2');
  const shared = pair(SVI(true), ['device:r2'], 'core', '10.9.9.9', ['blackholed', 'ok']);
  assert.equal(shared.a.hops, 'Vlan10>10.0.0.2');
  assert.match(ping(shared.b.s, 'core', '10.9.9.9').result, /10\.0\.0\.2 does not answer ARP/);
});
