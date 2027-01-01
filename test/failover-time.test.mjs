// How long until the network notices (analysis/sim/failover-time.ts): the failover timeline of a set switched off,
// measured by the protocol simulation — detections with the timer the simulation names, switch-overs (the next route
// recomputation), static routes withdrawn or blackholed (never), and the affected paths probed until they work again.
// OSPF without BFD (the dead interval), with BFD (under a second), VRRP (the master down interval), a static route
// behind a switch (never) and on a direct cable (port down), a LACP member, a BGP hold timer; deterministic; a
// horizon that ends first says "not measured", never a guess; an example.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { load, model, example } from './helpers.mjs';

const FT = load('analysis/sim/failover-time.js');

/** r1 reaches h2's network through r2 (behind the switch sw1, cheap) or r3 (a direct cable, cost 100); BFD optional. */
const OSPF = (bfd) => `netatlas: 1
title: ospf two ways
devices:
  - {id: r1, type: router, router_id: lo0, protocols: {ospf: {}${bfd ? ', bfd: {}' : ''}}, interfaces: [{id: a, ip: 10.0.1.1/24}, {id: b, ip: 10.0.2.1/24}, {id: h, ip: 10.1.0.1/24}], logical_interfaces: [{id: lo0, type: loopback, ip: 10.255.0.1/32}]}
  - {id: r2, type: router, router_id: lo0, protocols: {ospf: {}${bfd ? ', bfd: {}' : ''}}, interfaces: [{id: a, ip: 10.0.1.2/24}, {id: d, ip: 10.2.0.2/24}], logical_interfaces: [{id: lo0, type: loopback, ip: 10.255.0.2/32}]}
  - {id: r3, type: router, router_id: lo0, protocols: {ospf: {}}, interfaces: [{id: b, ip: 10.0.2.3/24}, {id: d, ip: 10.2.0.3/24}], logical_interfaces: [{id: lo0, type: loopback, ip: 10.255.0.3/32}]}
  - {id: sw1, type: switch, interfaces: [{id: p1, vlans: 1}, {id: p2, vlans: 1}]}
  - {id: sw3, type: switch, interfaces: [{id: p1, vlans: 1}, {id: p2, vlans: 1}, {id: p3, vlans: 1}]}
  - {id: h1, type: server, interfaces: [{id: eth0, ip: 10.1.0.10/24}], routes: [{prefix: 0.0.0.0/0, via: 10.1.0.1}]}
  - {id: h2, type: server, interfaces: [{id: eth0, ip: 10.2.0.10/24}], routes: [{prefix: 0.0.0.0/0, via: 10.2.0.3}]}
links:
  - {id: l1, a: "r1:a", b: "sw1:p1"}
  - {id: l2, a: "sw1:p2", b: "r2:a"}
  - {id: l3, a: "r1:b", b: "r3:b"}
  - {id: l4, a: "r2:d", b: "sw3:p1"}
  - {id: l5, a: "r3:d", b: "sw3:p2"}
  - {id: l6, a: "h2:eth0", b: "sw3:p3"}
  - {id: l7, a: "h1:eth0", b: "r1:h"}
relations:
  - {id: o1, protocol: ospf, endpoints: ["r1:a", "r2:a"]}
  - {id: o2, protocol: ospf, endpoints: ["r1:b", "r3:b"], attrs: {cost: 100}}
  - {id: o3, protocol: ospf, endpoints: ["r2:d", "r3:d"]}
${bfd ? '  - {id: bfd1, protocol: bfd, endpoints: ["r1:a", "r2:a"]}' : ''}
`;

/** h's gateway is a VRRP address of r1 (master) and r2; both reach r3 on their own cable (OSPF). */
const VRRP = `netatlas: 1
title: vrrp
devices:
  - {id: r1, type: router, router_id: lo0, protocols: {ospf: {}, vrrp: {}}, interfaces: [{id: lan, ip: 10.0.0.2/24, protocols: {vrrp: {group: 1, virtual_ip: 10.0.0.1, priority: 120}}}, {id: up, ip: 10.1.1.1/30}], logical_interfaces: [{id: lo0, type: loopback, ip: 10.255.0.1/32}]}
  - {id: r2, type: router, router_id: lo0, protocols: {ospf: {}, vrrp: {}}, interfaces: [{id: lan, ip: 10.0.0.3/24, protocols: {vrrp: {group: 1, virtual_ip: 10.0.0.1, priority: 100}}}, {id: up, ip: 10.1.2.1/30}], logical_interfaces: [{id: lo0, type: loopback, ip: 10.255.0.2/32}]}
  - {id: r3, type: router, router_id: lo0, protocols: {ospf: {}}, interfaces: [{id: e1, ip: 10.1.1.2/30}, {id: e2, ip: 10.1.2.2/30}], logical_interfaces: [{id: lo0, type: loopback, ip: 10.255.0.3/32}]}
  - {id: h, type: server, interfaces: [{id: eth0, ip: 10.0.0.100/24}], routes: [{prefix: 0.0.0.0/0, via: 10.0.0.1}]}
  - {id: sw, type: switch, interfaces: [{id: p1, vlans: 1}, {id: p2, vlans: 1}, {id: p3, vlans: 1}]}
links:
  - {id: l1, a: "r1:lan", b: "sw:p1"}
  - {id: l2, a: "r2:lan", b: "sw:p2"}
  - {id: l3, a: "h:eth0", b: "sw:p3"}
  - {id: u1, a: "r1:up", b: "r3:e1"}
  - {id: u2, a: "r2:up", b: "r3:e2"}
relations:
  - {id: fhrp, protocol: vrrp, endpoints: ["r1:lan", "r2:lan"]}
  - {id: o1, protocol: ospf, endpoints: ["r1:up", "r3:e1"]}
  - {id: o2, protocol: ospf, endpoints: ["r2:up", "r3:e2"]}
  - {id: o3, protocol: ospf, endpoints: ["r1:lan", "r2:lan"]}
`;

/** r1 routes h's network statically via r2, behind a switch or on a direct cable; a floating route through r3. */
const STATIC = (viaSwitch) => `netatlas: 1
title: static
devices:
  - id: r1
    type: router
    interfaces: [{id: e0, ip: 10.0.0.1/24}, {id: e1, ip: 10.0.1.1/24}]
    routes: [{prefix: 10.5.0.0/24, via: 10.0.0.2}, {prefix: 10.5.0.0/24, via: 10.0.1.3, distance: 200}]
  - {id: r2, type: router, interfaces: [{id: e0, ip: 10.0.0.2/24}, {id: e1, ip: 10.5.0.2/24}], routes: [{prefix: 10.0.0.0/16, via: 10.0.0.1}]}
  - {id: r3, type: router, interfaces: [{id: e0, ip: 10.0.1.3/24}, {id: e1, ip: 10.5.0.3/24}], routes: [{prefix: 10.0.0.0/16, via: 10.0.1.1}]}
  - {id: h, type: server, interfaces: [{id: eth0, ip: 10.5.0.10/24}], routes: [{prefix: 0.0.0.0/0, via: 10.5.0.3}]}
  - {id: sw5, type: switch, interfaces: [{id: p1, vlans: 1}, {id: p2, vlans: 1}, {id: p3, vlans: 1}]}
${viaSwitch ? '  - {id: sw, type: switch, interfaces: [{id: p1, vlans: 1}, {id: p2, vlans: 1}]}' : ''}
links:
${viaSwitch ? '  - {id: l1, a: "r1:e0", b: "sw:p1"}\n  - {id: l2, a: "sw:p2", b: "r2:e0"}' : '  - {id: l1, a: "r1:e0", b: "r2:e0"}'}
  - {id: l3, a: "r1:e1", b: "r3:e0"}
  - {id: l4, a: "r2:e1", b: "sw5:p1"}
  - {id: l5, a: "r3:e1", b: "sw5:p2"}
  - {id: l6, a: "h:eth0", b: "sw5:p3"}
`;

/** r1 and r2 joined by a LAG of two cables (LACP); a host on each side. */
const LAG = `netatlas: 1
title: lag
devices:
  - {id: r1, type: router, interfaces: [{id: e0}, {id: e1}, {id: h, ip: 10.1.0.1/24}], logical_interfaces: [{id: po1, type: virtual, members: [e0, e1], ip: 10.0.0.1/30}], routes: [{prefix: 10.2.0.0/24, via: 10.0.0.2}]}
  - {id: r2, type: router, interfaces: [{id: e0}, {id: e1}, {id: h, ip: 10.2.0.1/24}], logical_interfaces: [{id: po1, type: virtual, members: [e0, e1], ip: 10.0.0.2/30}], routes: [{prefix: 10.1.0.0/24, via: 10.0.0.1}]}
  - {id: h1, type: server, interfaces: [{id: eth0, ip: 10.1.0.10/24}], routes: [{prefix: 0.0.0.0/0, via: 10.1.0.1}]}
  - {id: h2, type: server, interfaces: [{id: eth0, ip: 10.2.0.10/24}], routes: [{prefix: 0.0.0.0/0, via: 10.2.0.1}]}
links:
  - {id: a, a: "r1:e0", b: "r2:e0"}
  - {id: b, a: "r1:e1", b: "r2:e1"}
  - {id: c, a: "h1:eth0", b: "r1:h"}
  - {id: d, a: "h2:eth0", b: "r2:h"}
relations:
  - {id: lag, protocol: lacp, endpoints: [r1, r2], over: [a, b], attrs: {mode: active}}
`;

/** two eBGP routers on a switch; each originates its own network */
const BGP = `netatlas: 1
title: bgp hold
devices:
  - {id: r1, type: router, router_id: lo0, protocols: {bgp: {asn: 65001}}, interfaces: [{id: e0, ip: 10.0.0.1/24}], logical_interfaces: [{id: lo0, type: loopback, ip: 10.255.0.1/32}]}
  - {id: r2, type: router, router_id: lo0, protocols: {bgp: {asn: 65002}}, interfaces: [{id: e0, ip: 10.0.0.2/24}], logical_interfaces: [{id: lo0, type: loopback, ip: 10.255.0.2/32}]}
  - {id: sw, type: switch, interfaces: [{id: p1, vlans: 1}, {id: p2, vlans: 1}]}
links:
  - {id: l1, a: "r1:e0", b: "sw:p1"}
  - {id: l2, a: "sw:p2", b: "r2:e0"}
relations:
  - {id: b12, protocol: bgp, endpoints: ["r1:e0", "r2:e0"]}
`;

const row = (r, mechanism, where) => r.rows.find((x) => x.mechanism === mechanism && x.where === where);
const path = (r, from, to) => r.paths.find((p) => p.from === from && p.to === to);

test('OSPF without BFD: r1 notices r2 is gone only when the dead interval runs out (40 s after its last Hello); the paths come back with the route switch', () => {
  const r = FT.failoverTimeline(model(OSPF(false)), ['device:r2']);
  const o = row(r, 'OSPF adjacency down', 'r1 → r2');
  assert.ok(o, JSON.stringify(r.rows));
  assert.ok(o.detectMs > 30000 && o.detectMs <= 40000, `detected at ${o.detectMs}`);
  assert.match(o.timer, /^dead interval: 40 s \(4 × ospf hello, default/);
  assert.equal(o.switchMs, o.detectMs + 200, 'the route recomputation delay after it');
  const p = path(r, 'h1', 'h2');
  assert.equal(p.state, 'restored');
  assert.equal(p.restoredMs, o.switchMs);
  // a path to the device that is off: lost; nothing waited past what the analysis expects
  assert.equal(path(r, 'r1', 'r2').state, 'lost');
  // (r3's address is on its cable to r1: that path never crossed r2)
  assert.equal(path(r, 'r1', 'r3'), undefined);
  assert.equal(r.cut, 'settled');
  // what the off router "says" itself is not the network noticing
  assert.ok(!r.rows.some((x) => x.where.startsWith('r2 ')));
});

test('OSPF with BFD: BFD notices in under a second (3 × 0.3 s) and takes OSPF down with it; the paths come back then', () => {
  const r = FT.failoverTimeline(model(OSPF(true)), ['device:r2']);
  const b = row(r, 'BFD session down', 'r1 → r2');
  assert.ok(b && b.detectMs < 1000, JSON.stringify(b));
  assert.match(b.timer, /^detection time: 0\.9 s/);
  const o = row(r, 'OSPF adjacency down', 'r1 → r2');
  assert.equal(o.detectMs, b.detectMs);
  assert.equal(o.timer, 'BFD session down');
  assert.ok(path(r, 'h1', 'h2').restoredMs < 1500, JSON.stringify(path(r, 'h1', 'h2')));
  // r3 has no BFD: its own adjacency to r2 waits for the dead interval
  assert.ok(row(r, 'OSPF adjacency down', 'r3 → r2').detectMs > 30000);
});

test('a cable that goes dark at a router: the port is down at once (loss of signal), and its OSPF neighbour floods the news', () => {
  const r = FT.failoverTimeline(model(OSPF(false)), ['link:l2']);
  const port = row(r, 'Port down (loss of signal)', 'r2:a');
  assert.deepEqual([port.detectMs, port.switchMs, port.timer], [0, 200, 'loss of signal: 0 s (default)']);
  // r1's port (behind the switch) stays up, but r2's flooding reaches it through r3: the path is back after the recomputation
  assert.equal(path(r, 'r1', 'h2').restoredMs, 200);
  assert.equal(path(r, 'h1', 'h2').state, 'restored');
});

test('VRRP: the backup takes over when the master down interval runs out (3 × 1 s + skew); the paths of h come back then', () => {
  const r = FT.failoverTimeline(model(VRRP), ['device:r1']);
  const v = row(r, 'VRRP takeover', 'r2');
  assert.ok(v && v.detectMs > 3000 && v.detectMs < 4000, JSON.stringify(v));
  assert.match(v.timer, /^master down interval: 3\.6 s/);
  assert.equal(path(r, 'r3', 'h').restoredMs, v.detectMs);
  // (r3's address that h knows is on its cable to r1: it goes down with r1)
  assert.equal(path(r, 'h', 'r3').state, 'lost');
  assert.equal(path(r, 'h', 'r1').state, 'lost');
});

test('a static route behind a switch: never noticed, the traffic is lost until it is fixed; on a direct cable: withdrawn when the port goes down, the floating route takes over', () => {
  const sw = FT.failoverTimeline(model(STATIC(true)), ['link:l2']);
  const bh = row(sw, 'Static route blackholed', 'r1 10.5.0.0/24 via 10.0.0.2');
  assert.ok(bh && bh.never === true && bh.detectMs === null && bh.switchMs === null, JSON.stringify(sw.rows));
  assert.match(bh.why, /does not answer on e0/);
  const p = path(sw, 'r1', 'h');
  assert.equal(p.state, 'never');
  assert.match(p.why, /^r1 keeps a blackholed static route \(r1 10\.5\.0\.0\/24 via 10\.0\.0\.2\)/);
  const direct = FT.failoverTimeline(model(STATIC(false)), ['link:l1']);
  const w = row(direct, 'Static route withdrawn', 'r1 10.5.0.0/24 via 10.0.0.2');
  assert.deepEqual([w.detectMs, w.switchMs, w.timer], [0, 200, 'loss of signal: 0 s (default)']);
  // (the forwarding drops the dark interface's routes at once; the table follows after the recomputation delay)
  assert.ok(path(direct, 'r1', 'h').state === 'restored' && path(direct, 'r1', 'h').restoredMs <= 200, JSON.stringify(path(direct, 'r1', 'h')));
  assert.ok(!direct.rows.some((x) => x.never));
});

test('a LACP member: taken out at once, the bundle carries on; a path through it keeps working', () => {
  const r = FT.failoverTimeline(model(LAG), ['link:a']);
  const m = row(r, 'LACP member out', 'r1:po1 member e0');
  assert.ok(m && m.detectMs === 0, JSON.stringify(r.rows));
  const p = path(r, 'h1', 'h2');
  assert.deepEqual([p.state, p.restoredMs, p.why], ['restored', 0, 'it kept working']);
});

test('BGP: r1 notices its peer is gone only when the hold timer runs out (3 min); the run waits for it', () => {
  const r = FT.failoverTimeline(model(BGP), ['device:r2']);
  const b = row(r, 'BGP session down', 'r1 → r2');
  assert.ok(b && b.detectMs > 120000 && b.detectMs <= 180000, JSON.stringify(r.rows));
  assert.equal(b.timer, 'hold timer: 3 min, negotiated');
  assert.equal(r.cut, 'settled');
});

test('the horizon ends first: what was not noticed and what did not come back is "not measured", never a guess', () => {
  const r = FT.failoverTimeline(model(OSPF(false)), ['device:r2'], { horizonMs: 10000 });
  assert.equal(r.cut, 'horizon');
  assert.equal(r.endMs, 10000);
  const o = row(r, 'OSPF adjacency down', 'r1 → r2');
  assert.deepEqual([o.detectMs, o.switchMs], [null, null]);
  assert.match(o.why, /^not noticed within 10 s \(the horizon ended\)$/);
  const p = path(r, 'h1', 'h2');
  assert.deepEqual([p.state, p.restoredMs], ['not-measured', null]);
  assert.match(p.why, /^not measured: the horizon of 10 s ended first$/);
  // the work budget the same way
  const b = FT.failoverTimeline(model(OSPF(false)), ['device:r2'], { maxSteps: 20 });
  assert.equal(b.cut, 'budget');
  assert.equal(path(b, 'h1', 'h2').state, 'not-measured');
});

test('deterministic: the same timeline every time and whatever the order of the set; nothing off: nothing to time', () => {
  const m = model(OSPF(true));
  const a = FT.failoverTimeline(m, ['device:r2', 'link:l5']);
  const b = FT.failoverTimeline(model(OSPF(true)), ['link:l5', 'device:r2']);
  assert.deepEqual(b, a);
  const none = FT.failoverTimeline(m, ['iface:r1:p1', 'relation:nobody', 'device:nobody']);
  assert.deepEqual([none.off, none.rows, none.paths], [[], [], []]);
});

test('an example: enterprise-campus with its core switch core1 off', () => {
  const t = Date.now();
  const r = FT.failoverTimeline(model(example('enterprise-campus.yaml')), ['device:core1']);
  assert.ok(Date.now() - t < 20000, 'bounded');
  assert.ok(r.paths.length > 0 && r.rows.length > 0, JSON.stringify(r).slice(0, 400));
  // every path is decided with a reason; every row that was noticed has a time
  for (const p of r.paths) assert.ok(p.why, JSON.stringify(p));
  for (const x of r.rows) assert.ok(x.never || x.detectMs === null || x.detectMs >= 0);
});

test('the configured bound each row names, and the tips: BFD where a slow timer noticed, tracking for a blackholed static route', () => {
  assert.equal(FT.boundOf('dead interval: 40 s (4 × ospf hello, default, RFC 2328 Appendix C.3)'), 40000);
  assert.equal(FT.boundOf('hold timer: 3 min, negotiated'), 180000);
  assert.equal(FT.boundOf("detection time: 0.9 s: the peer's multiplier 3 × 0.3 s"), 900);
  assert.equal(FT.boundOf('BFD session down'), null);
  assert.deepEqual([FT.durationText(802), FT.durationText(32200), FT.durationText(122001), FT.durationText(180000)], ['802 ms', '32.2 s', '2 min 2 s', '3 min']);
  const slow = FT.failoverTimeline(model(OSPF(false)), ['device:r2']);
  assert.equal(row(slow, 'OSPF adjacency down', 'r1 → r2').boundMs, 40000);
  assert.ok(slow.tips.some((t) => /^BFD on r1 → r2 would cut this OSPF detection from up to 40 s to under 1 s/.test(t)), JSON.stringify(slow.tips));
  // with BFD on r1 → r2 the tip is gone there (r3 → r2 has none: its tip stays)
  const fast = FT.failoverTimeline(model(OSPF(true)), ['device:r2']);
  assert.ok(!fast.tips.some((t) => /r1 → r2/.test(t)) && fast.tips.some((t) => /^BFD on r3 → r2/.test(t)), JSON.stringify(fast.tips));
  assert.equal(row(fast, 'BFD session down', 'r1 → r2').boundMs, 900);
  const st = FT.failoverTimeline(model(STATIC(true)), ['device:r2']);
  assert.equal(row(st, 'Static route blackholed', 'r1 10.5.0.0/24 via 10.0.0.2').boundMs, null);
  assert.ok(st.tips.some((t) => /^A static route only notices a failure on its own port: track the next hop or use a routing protocol \(r1 10\.5\.0\.0\/24 via 10\.0\.0\.2\)/.test(t)), JSON.stringify(st.tips));
});

test('as a job in slices: the same timeline as at once, progress that only grows, and cancel ends it without a result', () => {
  const m = model(OSPF(false));
  const whole = FT.failoverTimeline(m, ['device:r2']);
  const job = new FT.FailoverJob(m, ['device:r2']);
  const phases = new Set();
  let last = -1;
  let slices = 0;
  // a page clock that stands still (virtual time): the work units bound each step
  while (!job.step(30, () => 0, 50)) {
    slices++;
    phases.add(job.progress.phase);
    assert.ok(job.progress.fraction >= last && job.progress.fraction <= 1, `${job.progress.fraction} after ${last}`);
    last = job.progress.fraction;
    assert.equal(job.result, null);
  }
  assert.ok(slices > 20, `${slices} slices`);
  assert.ok(phases.has('settle') && phases.has('run'));
  assert.deepEqual(job.result, whole);
  assert.equal(job.progress.phase, 'done');
  // cancel: over at once, no result, and a later step does nothing
  const c = new FT.FailoverJob(m, ['device:r2']);
  for (let i = 0; i < 5; i++) c.step(30, () => 0, 50);
  c.cancel();
  assert.deepEqual([c.over, c.result, c.wasCancelled, c.step()], [true, null, true, true]);
  assert.throws(() => c.runAll(), /cancelled/);
});

test('the pairs given (the On / off view’s lost and rerouted paths) are the ones waited for, in their order, capped', () => {
  const OO = load('analysis/onoff.js');
  const m = model(OSPF(false));
  const imp = OO.onOffImpact(m, ['device:r2']);
  // rerouted first, then lost between devices that are up, then those with an end down
  assert.ok(imp.affected.length === imp.pairs.lost + imp.pairs.rerouted && imp.affected.length > 0, JSON.stringify(imp.affected));
  const firstEndDown = imp.affected.findIndex(([a, b]) => a === 'r2' || b === 'r2');
  assert.ok(firstEndDown >= imp.pairs.rerouted && imp.affected.slice(firstEndDown).every(([a, b]) => a === 'r2' || b === 'r2'), JSON.stringify(imp.affected));
  const r = FT.failoverTimeline(m, ['device:r2'], { pairs: imp.affected, maxPairs: 3 });
  assert.deepEqual(r.paths.map((p) => [p.from, p.to]), imp.affected.slice(0, 3));
  assert.equal(r.omittedPaths, imp.affected.length - 3);
  assert.ok(r.paths.every((p) => p.state === 'restored' && p.restoredMs === 32200), JSON.stringify(r.paths));
});
