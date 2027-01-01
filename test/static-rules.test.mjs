/**
 * Rules that the static analysis once decided otherwise than the simulation: each case asks both, the communication
 * check (there and back) and a ping, and expects the same answer, with the words that explain it.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { cmRow, example, load, model, publicExampleNames, root, rowPolicy, validate } from './helpers.mjs';

const { checkCommunication } = load('analysis/communication.js');
const { runChecks } = load('analysis/checks.js');
const { onOffImpact, impactSentence } = load('analysis/onoff.js');
const { singlePointsOfFailure, structuralWeight, simulate, WeakSpotsJob } = load('analysis/failure.js');
const { configuredWay, pairWay, sameWay } = load('analysis/pair-way.js');
const { routingAdjacencies } = load('analysis/routing.js');
const { Simulation } = load('analysis/sim/simulation.js');

const found = (m, id) => runChecks(m).filter((f) => f.check === id);
/** the static verdict and the ping's result */
const both = (text, from, to, service = 'icmp') => {
  const m = model(text);
  const c = checkCommunication(m, { from, to, service });
  const s = new Simulation(m);
  s.runTo(120000);
  const [proto, port] = service.split('/');
  const r = s.sendTest({ from, to: c.to && c.to.address ? c.to.address : to, kind: proto, ...(port ? { port: Number(port) } : {}) });
  s.runTo(130000);
  return { m, c, ping: typeof r !== 'string' && r.ok, sim: typeof r === 'string' ? r : r.result };
};

const HOSTS = (bRoute) => `netatlas: 1
title: t
devices:
  - {id: a, type: server, interfaces: [{id: e0, ip: 10.0.1.10/24}], routes: [{prefix: 0.0.0.0/0, via: 10.0.1.1}]}
  - {id: b, type: server, interfaces: [{id: e0, ip: 10.0.2.10/24}]${bRoute}}
  - {id: r, type: router, interfaces: [{id: p1, ip: 10.0.1.1/24}, {id: p2, ip: 10.0.2.1/24}]}
links: [{id: la, a: "a:e0", b: "r:p1"}, {id: lb, a: "b:e0", b: "r:p2"}]
`;

test('A4, D1: a destination without a way back is no working path: the headline says it, the two directions stay apart, and the remedy names the gateway', () => {
  const x = both(HOSTS(''), 'a', 'b');
  assert.equal(x.ping, false, x.sim);
  assert.equal(x.c.verdict, 'violated');
  assert.equal(x.c.headline, 'Reaches b, but b has no route back to 10.0.1.10');
  assert.equal(x.c.layers.find((l) => l.id === 'path').verdict, 'satisfied');
  assert.equal(x.c.layers.find((l) => l.id === 'return').verdict, 'violated');
  assert.deepEqual(x.c.remedies, [{ way: 'back', text: 'b has no default gateway: set one (r has 10.0.2.1 on its network)', at: { ref: 'device:b', field: 'routes' } }]);
  const ok = both(HOSTS(', routes: [{prefix: 0.0.0.0/0, via: 10.0.2.1}]'), 'a', 'b');
  assert.equal(ok.ping, true, ok.sim);
  assert.deepEqual([ok.c.verdict, ok.c.remedies], ['satisfied', []]);
  // syslog, traps and flow exports need no answer
  assert.equal(checkCommunication(x.m, { from: 'a', to: 'b', service: 'udp/514' }).layers.find((l) => l.id === 'return').verdict, 'satisfied');
});

const STICK = `netatlas: 1
title: t
devices:
  - {id: r, type: router, interfaces: [{id: p1, ip: 10.0.99.1/24}], logical_interfaces: [{id: p1.10, type: virtual, vlan: 10, ip: 10.0.10.1/24}, {id: p1.20, type: virtual, vlan: 20, ip: 10.0.20.1/24}]}
  - {id: sw, type: switch, interfaces: [{id: g1, vlans: [10, 20, 99], native: 99}, {id: g2, vlans: 10}, {id: g3, vlans: 20}], logical_interfaces: [{id: vlan99, type: virtual, vlan: 99, ip: 10.0.99.2/24}]}
  - {id: a, type: server, interfaces: [{id: e0, ip: 10.0.10.10/24}], routes: [{prefix: 0.0.0.0/0, via: 10.0.10.1}]}
  - {id: b, type: server, interfaces: [{id: e0, ip: 10.0.20.10/24}], routes: [{prefix: 0.0.0.0/0, via: 10.0.20.1}]}
links: [{id: up, a: "r:p1", b: "sw:g1"}, {id: la, a: "a:e0", b: "sw:g2"}, {id: lb, a: "b:e0", b: "sw:g3"}]
networks: [{id: mgmt, cidr: 10.0.99.0/24, vlan: 99}, {id: na, cidr: 10.0.10.0/24, vlan: 10}, {id: nb, cidr: 10.0.20.0/24, vlan: 20}]
`;

test('A8: a routed port with tagged subinterfaces carries its own untagged address', () => {
  const x = both(STICK, 'r', 'sw');
  assert.equal(x.ping, true, x.sim);
  assert.equal(x.c.verdict, 'satisfied', x.c.headline);
});

test('A7: the only router between two VLANs is a weak spot, by the paths it carries; the count in slices ends at the same list', () => {
  const m = model(STICK);
  const spots = singlePointsOfFailure(m);
  const r = spots.find((s) => s.ref === 'device:r');
  assert.ok(r, 'the router is listed');
  assert.deepEqual([structuralWeight(r), r.paths], [0, 2]);
  const job = new WeakSpotsJob(m);
  assert.ok(!job.done && !job.spots.some((s) => s.ref === 'device:r'), 'the structural ones come first');
  let steps = 0;
  while (!job.step(0, () => 0)) steps++;
  assert.ok(steps > 1);
  assert.deepEqual(job.spots, spots);
});

const LAG = (far, extra = '') => `netatlas: 1
title: t
devices:
  - {id: r1, type: router, interfaces: [p1, p2], logical_interfaces: [{id: ae0, type: virtual, members: [p1, p2], ip: 10.0.0.1/24${extra}}]}
  - {id: r2, type: router, ${far}}
links: [{id: l1, a: "r1:p1", b: "r2:p1"}, {id: l2, a: "r1:p2", b: "r2:p2"}]
`;

test('A13: an aggregate at one end only never forms: Trace path, the failure analysis, the check and the simulation agree; a static one needs no partner', () => {
  const one = both(LAG('interfaces: [{id: p1, ip: 10.0.0.2/24}, {id: p2, ip: 10.0.1.2/24}]'), 'r1', 'r2');
  assert.equal(one.ping, false, one.sim);
  assert.equal(one.c.verdict, 'violated', one.c.headline);
  assert.equal(simulate(one.m, []).ifaces.get('r1:ae0'), 'down');
  assert.match(found(one.m, 'lag-one-end')[0].message, /aggregate r1:ae0: LACP finds no partner on p1 \(r2:p1 is in no aggregate\), p2 \(r2:p2 is in no aggregate\): the aggregate never forms/);
  const two = both(LAG('interfaces: [p1, p2], logical_interfaces: [{id: ae0, type: virtual, members: [p1, p2], ip: 10.0.0.2/24}]'), 'r1', 'r2');
  assert.deepEqual([two.ping, two.c.verdict, found(two.m, 'lag-one-end').length], [true, 'satisfied', 0], two.sim);
  const fixed = both(LAG('interfaces: [{id: p1, ip: 10.0.0.2/24}, {id: p2}]', ', lacp: static'), 'r1', 'r2');
  assert.equal(found(fixed.m, 'lag-one-end').length, 0);
  assert.equal(fixed.c.verdict, 'satisfied', fixed.c.headline);
});

const OSPF = (a, b) => `netatlas: 1
title: t
devices:
  - {id: r1, type: router, router_id: 1.1.1.1, protocols: {ospf: {}}, interfaces: [{id: p1, ip: 10.0.0.1/30${a}}, {id: p2, ip: 10.1.0.1/24}]}
  - {id: r2, type: router, router_id: 2.2.2.2, protocols: {ospf: {}}, interfaces: [{id: p1, ip: 10.0.0.2/30${b}}, {id: p2, ip: 10.2.0.1/24}]}
  - {id: h1, type: server, interfaces: [{id: e0, ip: 10.1.0.10/24}], routes: [{prefix: 0.0.0.0/0, via: 10.1.0.1}]}
  - {id: h2, type: server, interfaces: [{id: e0, ip: 10.2.0.10/24}], routes: [{prefix: 0.0.0.0/0, via: 10.2.0.1}]}
links: [{id: l, a: "r1:p1", b: "r2:p1"}, {id: l1, a: "r1:p2", b: "h1:e0"}, {id: l2, a: "r2:p2", b: "h2:e0"}]
relations: [{id: o, protocol: ospf, endpoints: ["r1:p1", "r2:p1"]}]
`;

test('A6, A14: different OSPF MTUs refuse the adjacency on both sides, an unwritten one counts as the default and is said to; a check reports it', () => {
  const x = both(OSPF(', mtu: 1400', ''), 'h1', 'h2');
  assert.equal(x.ping, false, x.sim);
  assert.equal(x.c.verdict, 'violated', x.c.headline);
  const miss = routingAdjacencies(x.m).missing;
  assert.equal(miss.length, 2);
  assert.match(miss[0].detail, /OSPF MTU 1400 on r1:p1, 1500 on r2:p1 \(not written: the default is assumed\): r1 rejects the other’s database description, and the adjacency stays in ExStart/);
  assert.equal(found(x.m, 'adjacency-refused').length, 1, 'once per pair');
  for (const [a, b] of [['', ''], [', mtu: 9000', ', mtu: 9000'], [', mtu: 1500', '']]) {
    const y = both(OSPF(a, b), 'h1', 'h2');
    assert.deepEqual([y.ping, y.c.verdict, found(y.m, 'adjacency-refused').length], [true, 'satisfied', 0], `${a} | ${b}: ${y.sim}; ${y.c.headline}`);
  }
});

const SEG = (a, b, vlan = 20) => `netatlas: 1
title: t
devices:
  - {id: sw, type: switch, interfaces: [{id: g1, vlans: 20}, {id: g2, vlans: 20}]}
  - {id: a, type: server, interfaces: [{id: e0, ip: ${a}}]}
  - {id: b, type: server, interfaces: [{id: e0, ip: ${b}}]}
links: [{id: la, a: "a:e0", b: "sw:g1"}, {id: lb, a: "b:e0", b: "sw:g2"}]
networks: [{id: n, cidr: 10.0.0.0/24, vlan: ${vlan}}]
`;

test('A15: two prefix lengths on one segment behind a switch are a finding, once, at the longer prefix', () => {
  const f = found(model(SEG('10.0.0.1/24', '10.0.0.200/25')), 'segment-prefix-mismatch');
  assert.equal(f.length, 1);
  assert.match(f[0].message, /a:e0 10\.0\.0\.1\/24, b:e0 10\.0\.0\.200\/25/);
  assert.deepEqual(f[0].at, { ref: 'iface:b:e0', field: 'ip' });
  assert.equal(found(model(SEG('10.0.0.1/24', '10.0.0.200/24')), 'segment-prefix-mismatch').length, 0);
});

test('A21: where a network names another VLAN than its ports, the ports decide on both sides, and the hop says so', () => {
  const x = both(SEG('10.0.0.1/24', '10.0.0.2/24', 30), 'a', 'b');
  assert.equal(x.ping, true, x.sim);
  assert.equal(x.c.verdict, 'satisfied', x.c.headline);
  assert.match(x.c.trace.paths[0].hops[0].notes.join('\n'), /network n is VLAN 30, but the ports between a:e0 and b:e0 put it in VLAN 20/);
});

test('A12: a way over a cable that is not drawn is not established, never reachable', () => {
  const m = model('netatlas: 1\ntitle: t\ndevices:\n  - {id: a, type: server, interfaces: [{id: e0, ip: 10.0.0.1/24}]}\n  - {id: b, type: server, interfaces: [{id: e0, ip: 10.0.0.2/24}]}\n');
  const c = checkCommunication(m, { from: 'a', to: 'b', service: 'icmp' });
  assert.equal(c.verdict, 'indeterminate', c.headline);
  assert.match(c.layers.find((l) => l.id === 'path').text + c.headline, /has no cable in the model/);
  assert.equal(c.remedies[0].at.ref.startsWith('iface:'), true);
});

test('A17: a container answers from outside only on what it publishes; without a service that is left open', () => {
  const text = example('virtualization.yaml');
  const x = both(text, 'app1', 'api');
  assert.equal(x.ping, false, x.sim);
  assert.equal(x.c.verdict, 'violated', x.c.headline);
  assert.match(x.c.headline + x.c.layers.map((l) => l.detail.join(' ')).join(' '), /forwards only the ports api publishes \(8443→443\/tcp\): ICMP is not one of them/);
  assert.equal(checkCommunication(x.m, { from: 'app1', to: 'api', service: 'tcp/443' }).layers.find((l) => l.id === 'path').verdict, 'satisfied');
  assert.notEqual(checkCommunication(x.m, { from: 'app1', to: 'api', service: 'tcp/22' }).verdict, 'satisfied');
  assert.equal(checkCommunication(x.m, { from: 'app1', to: 'api' }).verdict, 'indeterminate');
});

test('A16: a tunnel whose source gets its address at runtime is not claimed to work under a failure', () => {
  const m = model(example('enterprise-wan.yaml'));
  const res = simulate(m, ['link:l-ham-inet']);
  const w = pairWay(m, 'ham-rtr', 'hq-log', res.ctx, configuredWay(m, 'ham-rtr', 'hq-log'));
  assert.equal(w.state, 'unsure', w.detail);
  assert.match(w.detail, /takes its address at runtime: whether the tunnel comes up is not known/);
});

test('A5, A16: every session of the public examples comes up, but for the named ones; Hamburg survives the loss of its internet link over LTE', () => {
  // (test traffic, and what has no other end in the model)
  // (the sensor's first readings fail while the tunnel comes up, and a repeated run counts as up only without a failure)
  const KNOWN = { 'edge-router.yaml': ['NTP edge1'], 'remote-sensor-site.yaml': ['ps-flow/readings: Flow readings'] };
  let n = 0;
  for (const name of publicExampleNames) {
    const s = new Simulation(model(example(name)));
    s.runTo(180000);
    const down = s.status().filter((x) => !x.up && !/^(Sending|Failed|Denied)$/.test(x.state) && !/test traffic/.test(x.detail || ''));
    n += s.status().length;
    assert.deepEqual(down.map((x) => x.name), KNOWN[name] || [], name);
  }
  assert.ok(n > 100, `${n} sessions`);
  const s = new Simulation(model(example('enterprise-wan.yaml')));
  s.runTo(120000);
  assert.ok(s.fail('link:l-ham-inet'));
  s.runTo(300000);
  // the primary's session is down with its cable, the backup's is up
  assert.deepEqual(s.status().filter((x) => /ham/.test(x.name) && /^(ospf|wg)/.test(x.name)).map((x) => `${x.name.split(':')[0]} ${x.up}`).sort(), ['ospf-ham false', 'ospf-ham false', 'ospf-ham-backup true', 'ospf-ham-backup true', 'wg-ham-backup true', 'wg-ham-backup true']);
  const r = s.sendTest({ from: 'ham-rtr', to: 'hq-log', kind: 'icmp' });
  s.runTo(310000);
  assert.ok(typeof r !== 'string' && r.ok, typeof r === 'string' ? r : r.result);
});

test('A1, A10, A11, A18: a path is rerouted only when its way changed, over every cable of the public examples; undecided ones are counted and said', () => {
  let kept = 0;
  let undecided = 0;
  for (const name of publicExampleNames) {
    const m = model(example(name));
    for (const l of m.links.slice(0, 4)) {
      const imp = onOffImpact(m, ['link:' + l.id]);
      const p = imp.pairs;
      assert.equal(p.lost + p.rerouted + p.kept, p.total, name + ' ' + l.id);
      kept += p.kept;
      undecided += p.undecided;
      if (p.undecided) assert.match(impactSentence(imp), new RegExp(`${p.undecided} of the paths left cross`));
      for (const [a, b] of imp.affected.slice(0, p.rerouted)) {
        const was = configuredWay(m, a, b);
        assert.ok(!sameWay(was, pairWay(m, a, b, imp.result.ctx, was)), `${name} ${l.id}: ${a} → ${b} is said to be rerouted, on the way it had`);
      }
    }
  }
  assert.ok(kept > 100 && undecided > 0, `${kept} ${undecided}`);
  // the finding's case: a clock's cable off reroutes nothing on the shared network
  const g = model(example('gnss-timing-position.yaml'));
  assert.equal(onOffImpact(g, ['link:l-gma']).pairs.rerouted, 0);
  // a pair counts only when the answer comes back, and to the address that answers in the simulation
  assert.equal(configuredWay(model(HOSTS('')), 'a', 'b').state, 'lost');
  const e = model(example('edge-router.yaml'));
  assert.equal(configuredWay(e, 'pc1', 'edge1').address, checkCommunication(e, { from: 'pc1', to: 'edge1', service: 'icmp' }).to.address);
});

test('A22: the VNI check names the networks in one order, whatever the file’s', () => {
  const m = model(example('consistency-checks.yaml'));
  const text = () => found(m, 'vni-shared').map((f) => f.message);
  const was = text();
  assert.ok(was.length > 0);
  m.networks.reverse();
  assert.deepEqual(text(), was);
});

test('U10: every stop of a trace names what to do, at an object that exists; the texts name the address and the next step', () => {
  const { remediesOf } = load('analysis/remedy.js');
  const { tracePath } = load('analysis/trace.js');
  const seen = new Set();
  let asked = 0;
  const know = (m, ref) => {
    const i = ref.indexOf(':');
    const [k, id] = [ref.slice(0, i), ref.slice(i + 1)];
    if (k === 'device') return m.index.devices.has(id);
    if (k === 'iface') return m.index.interfaces.has(id.replace(':', '\0')) || m.index.interfaces.has(id) || m.devices.some((d) => id.startsWith(d.id + ':'));
    if (k === 'relation') return m.relations.some((r) => r.id === id);
    return k === 'route';
  };
  const ask = (m, name, from, to, service) => {
    const t = tracePath(m, { from, to, ...(service ? { service } : {}) });
    const stops = t.paths.filter((p) => p.end.kind === 'stopped');
    if (!stops.length) return;
    const r = remediesOf(m, t, 'there');
    assert.ok(r.length > 0, `${name}: ${from} → ${to}: ${stops.map((p) => p.end.reason + ' ' + p.end.detail).join('; ')}`);
    for (const x of r) assert.ok(x.text && know(m, x.at.ref), `${name}: ${from} → ${to}: ${x.at.ref}`);
    stops.forEach((p) => seen.add(p.end.reason));
    asked++;
  };
  for (const name of publicExampleNames) {
    const m = model(example(name));
    const ds = m.devices.slice(0, 16);
    for (const a of ds) for (const b of ds) if (a !== b) ask(m, name, a.id, b.id, 'tcp/22');
  }
  const two = (a, b) => model(`netatlas: 1\ntitle: t\ndevices:\n  - {id: r1, type: router, interfaces: [{id: p, ip: 10.0.0.1/30}], routes: [${a}]}\n  - {id: r2, type: router, interfaces: [{id: p, ip: 10.0.0.2/30}], routes: [${b}]}\nlinks: [{id: l, a: "r1:p", b: "r2:p"}]\n`);
  ask(two('{prefix: 0.0.0.0/0, via: 10.0.0.2}', '{prefix: 0.0.0.0/0, via: 10.0.0.1}'), 'loop', 'r1', '192.0.2.9');
  ask(two('{prefix: 0.0.0.0/0, via: 10.0.0.2}', ''), 'no route', 'r1', '192.0.2.9');
  assert.ok(asked > 200, `${asked} stopped traces`);
  for (const x of ['loop', 'no-route', 'denied']) assert.ok(seen.has(x), `${x} in ${Array.from(seen).join(', ')}`);
});

test('a source is never a link-local address where the destination is not on its link: both sides leave it out', () => {
  // r1's port towards r2 has a link-local address only (written): what r1 sends to srv leaves from its loopback
  const t = (lo) => `netatlas: 1
title: t
devices:
  - {id: r1, type: router, interfaces: [{id: p, ip: "fe80::1/64"}]${lo}, routes: [{prefix: "2001:db8:2::/64", interface: p, via: "fe80::2"}]}
  - {id: r2, type: router, interfaces: [{id: p, ip: "fe80::2/64"}, {id: s, ip: "2001:db8:2::1/64"}], routes: [{prefix: "2001:db8:1::1/128", interface: p, via: "fe80::1"}]}
  - {id: srv, type: server, interfaces: [{id: e, ip: "2001:db8:2::9/64"}], routes: [{prefix: "::/0", via: "2001:db8:2::1"}]}
links: [{id: a, a: "r1:p", b: "r2:p"}, {id: b, a: "srv:e", b: "r2:s"}]
`;
  const x = both(t(', logical_interfaces: [{id: lo0, type: loopback, ip: "2001:db8:1::1/128"}]'), 'r1', 'srv');
  assert.equal(x.ping, true, x.sim);
  assert.equal(x.c.verdict, 'satisfied', x.c.headline);
  assert.match(x.c.from.text, /2001:db8:1::1/);
});

test('A6, A14: a BGP session from a loopback to a router that names no address is made to its first one, on both sides, and is no finding', () => {
  const m = model(`netatlas: 1
title: t
devices:
  - {id: r1, type: router, router_id: 1.1.1.1, protocols: {bgp: {asn: 65001}, ospf: {}}, interfaces: [{id: e0, ip: 10.0.12.1/30}], logical_interfaces: [{id: lo0, type: loopback, ip: 1.1.1.1/32}]}
  - {id: r2, type: router, router_id: 2.2.2.2, protocols: {bgp: {asn: 65001}, ospf: {}}, interfaces: [{id: e0, ip: 10.0.12.2/30}, {id: e1, ip: 10.2.0.1/24}]}
links: [{id: l, a: "r1:e0", b: "r2:e0"}]
relations:
  - {id: o, protocol: ospf, endpoints: ["r1:e0", "r2:e0"]}
  - {id: b, protocol: ibgp, endpoints: ["r1:lo0", r2]}
`);
  const s = new Simulation(m);
  s.runTo(120000);
  const up = s.status().filter((x) => /^b:/.test(x.name));
  assert.deepEqual(up.map((x) => x.up), [true, true]);
  assert.deepEqual(routingAdjacencies(m).missing, []);
  const r = routingAdjacencies(m);
  assert.deepEqual(r.adjacencies.filter((a) => a.relation === 'b').map((a) => a.from + '>' + a.to).sort(), ['r1>r2', 'r2>r1']);
  assert.equal(found(m, 'adjacency-refused').length, 0);
});

test('the answer through a tunnel: a stateful policy passes its outer packet as the answer to the request’s, a stateless one decides it by its rows', () => {
  const t = (stateful) => `netatlas: 1
title: t
devices:
  - {id: h1, type: server, interfaces: [{id: e, ip: 10.1.0.10/24}], routes: [{prefix: 0.0.0.0/0, via: 10.1.0.1}]}
  - {id: r1, type: router, interfaces: [{id: lan, ip: 10.1.0.1/24}, {id: wan, ip: 198.51.100.1/30}], logical_interfaces: [{id: tun0, type: tunnel, ip: 172.16.0.1/30, source: wan, destination: 203.0.113.1}], routes: [{prefix: 203.0.113.0/30, via: 198.51.100.2}, {prefix: 10.2.0.0/24, via: 172.16.0.2}]}
  - id: fw
    type: firewall
    interfaces: [{id: a, ip: 198.51.100.2/30}, {id: b, ip: 203.0.113.2/30}]
${rowPolicy('deny', [{ 's-ip': '198.51.100.1/32', 'd-ip': '203.0.113.1/32', 'p-type': 'IPV4', action: 'ACCEPT' }], stateful)}  - {id: r2, type: router, interfaces: [{id: wan, ip: 203.0.113.1/30}, {id: lan, ip: 10.2.0.1/24}], logical_interfaces: [{id: tun0, type: tunnel, ip: 172.16.0.2/30, source: wan, destination: 198.51.100.1}], routes: [{prefix: 198.51.100.0/30, via: 203.0.113.2}, {prefix: 10.1.0.0/24, via: 172.16.0.1}]}
  - {id: h2, type: server, interfaces: [{id: e, ip: 10.2.0.10/24}], routes: [{prefix: 0.0.0.0/0, via: 10.2.0.1}]}
links: [{id: a, a: "h1:e", b: "r1:lan"}, {id: b, a: "r1:wan", b: "fw:a"}, {id: c, a: "fw:b", b: "r2:wan"}, {id: d, a: "r2:lan", b: "h2:e"}]
relations: [{id: g, protocol: gre, endpoints: ["r1:tun0", "r2:tun0"]}]
`;
  const on = both(t(''), 'h1', 'h2');
  assert.deepEqual([on.ping, on.c.verdict], [true, 'satisfied'], `${on.sim}; ${on.c.headline}`);
  const off = both(t(', stateful: false'), 'h1', 'h2');
  assert.deepEqual([off.ping, off.c.verdict], [false, 'violated'], `${off.sim}; ${off.c.headline}`);
});

// two sites joined by a tunnel whose own packets cross a firewall with these rows (the tunnel's first end: `ends`)
const [T1, T2] = ['198.51.100.1/32', '203.0.113.1/32'];
const TUNNEL = (protocol, rows, { ends = '"r1:tun0", "r2:tun0"', extra = '' } = {}) => `netatlas: 1
title: t
devices:
  - {id: h1, type: server, interfaces: [{id: e, ip: 10.1.0.10/24}], routes: [{prefix: 0.0.0.0/0, via: 10.1.0.1}]}
  - {id: r1, type: router, interfaces: [{id: lan, ip: 10.1.0.1/24}, {id: wan, ip: 198.51.100.1/30}], logical_interfaces: [{id: tun0, type: tunnel, ip: 172.16.0.1/30, source: wan, destination: 203.0.113.1}], routes: [{prefix: 203.0.113.0/30, via: 198.51.100.2}, {prefix: 10.2.0.0/24, via: 172.16.0.2}]}
  - id: fw
    type: firewall
    interfaces: [{id: a, ip: 198.51.100.2/30}, {id: b, ip: 203.0.113.2/30}]
${rowPolicy('deny', rows, extra)}  - {id: r2, type: router, interfaces: [{id: wan, ip: 203.0.113.1/30}, {id: lan, ip: 10.2.0.1/24}], logical_interfaces: [{id: tun0, type: tunnel, ip: 172.16.0.2/30, source: wan, destination: 198.51.100.1}], routes: [{prefix: 198.51.100.0/30, via: 203.0.113.2}, {prefix: 10.1.0.0/24, via: 172.16.0.1}]}
  - {id: h2, type: server, interfaces: [{id: e, ip: 10.2.0.10/24}], routes: [{prefix: 0.0.0.0/0, via: 10.2.0.1}]}
links: [{id: a, a: "h1:e", b: "r1:lan"}, {id: b, a: "r1:wan", b: "fw:a"}, {id: c, a: "fw:b", b: "r2:wan"}, {id: d, a: "r2:lan", b: "h2:e"}]
relations: [${protocol ? `{id: g, protocol: ${protocol}, endpoints: [${ends}]}` : ''}]
`;
const out = (type, more = {}) => ({ 's-ip': T1, 'd-ip': T2, 'p-type': type, action: 'ACCEPT', ...more });
const back = (type, more = {}) => ({ 's-ip': T2, 'd-ip': T1, 'p-type': type, action: 'ACCEPT', ...more });
const IKE = { 'd-port': '500' };
/** both answers for each case: [name, tunnel, does it work, what the static reason says when not] */
const agree = (cases, pairs = [['h1', 'h2'], ['h2', 'h1']]) => {
  for (const [name, text, works, why] of cases) for (const [from, to] of pairs) {
    const x = both(text, from, to);
    assert.deepEqual([x.ping, x.c.verdict], [works, works ? 'satisfied' : 'violated'], `${name}, ${from} to ${to}: ${x.sim}; ${x.c.headline}`);
    if (why) assert.match(JSON.stringify([x.c.trace.paths, x.c.reverse && x.c.reverse.trace.paths]), why, `${name}, ${from} to ${to}`);
  }
};

test('a tunnel’s own packets are decided by rows that name their protocol: ESP and GRE, with IKE beside ESP; another protocol’s row does not permit them', () => {
  agree([
    ['GRE by a GRE row', TUNNEL('gre', [out('GRE'), back('GRE')]), true],
    ['GRE by an ESP row', TUNNEL('gre', [out('ESP'), back('ESP')]), false, /denies IP protocol 47/],
    ['IP-in-IP by a GRE row', TUNNEL('ipip', [out('GRE'), back('GRE')]), false, /denies IP protocol 4:/],
    ['IP-in-IP by an IPV4 row', TUNNEL('ipip', [out('IPV4'), back('IPV4')]), true],
    ['a tunnel without a relation is GRE', TUNNEL('', [out('GRE'), back('GRE')]), true],
    ['ESP and IKE', TUNNEL('ipsec', [out('ESP'), back('ESP'), out('UDP', IKE), back('UDP', IKE)]), true],
    ['ESP without IKE', TUNNEL('ipsec', [out('ESP'), back('ESP')]), false, /denies udp\/500/],
    ['IKE without ESP', TUNNEL('ipsec', [out('UDP', IKE), back('UDP', IKE)]), false, /denies IP protocol 50/],
  ]);
});

test('who opens a tunnel decides what a stateful policy lets back: the first end of its relation, never the traffic traced through it', () => {
  const r2first = { ends: '"r2:tun0", "r1:tun0"' };
  const stateless = ', stateful: false';
  agree([
    ['GRE, the opening end permitted', TUNNEL('gre', [out('GRE')]), true],
    ['GRE, only the other end permitted', TUNNEL('gre', [back('GRE')]), false, /tunnel g does not come up: r1 opens it|the tunnel's outer packet \(198.51.100.1/],
    ['GRE opened by r2, r2 permitted', TUNNEL('gre', [back('GRE')], r2first), true],
    ['GRE opened by r2, only r1 permitted', TUNNEL('gre', [out('GRE')], r2first), false, /tunnel g does not come up: r2 opens it|the tunnel's outer packet \(203.0.113.1/],
    ['WireGuard, the opening end permitted', TUNNEL('wireguard', [out('UDP', { 'd-port': '51820' })]), true],
    ['WireGuard, only the other end permitted', TUNNEL('wireguard', [back('UDP', { 'd-port': '51820' })]), false, /tunnel g does not come up: r1 opens it|the tunnel's outer packet \(198.51.100.1/],
    ['IKE opened by r1, only r2 permitted', TUNNEL('ipsec', [out('ESP'), back('ESP'), back('UDP', IKE)]), false, /tunnel g does not come up: r1 opens it/],
    ['IKE opened by r1, r1 permitted', TUNNEL('ipsec', [out('ESP'), back('ESP'), out('UDP', IKE)]), true],
    ['IKE, a stateless policy without a row for the answer', TUNNEL('ipsec', [out('ESP'), back('ESP'), out('UDP', IKE)], { extra: stateless }), false, /udp\/500/],
    ['a stateless policy needs both', TUNNEL('gre', [out('GRE')], { extra: stateless }), false],
    ['a stateless policy with both', TUNNEL('gre', [out('GRE'), back('GRE')], { extra: stateless }), true],
  ]);
});

test('a tunnel’s packet is traffic to the device that ends it: its input rows decide it before anything is taken out of it', () => {
  // (the firewall permits all; r2's own input group is asked, stateless as a router's policy is)
  const ends = (protocol, group) => TUNNEL(protocol, [out('IPV4'), back('IPV4')]).replace(/(  - \{id: r2, .*)\}\n/, `$1, policy: {enabled: true, default_action: allow, filter_groups: [{name: own, kind: input, default_action: ${group}}]}}\n`);
  agree([
    ['IP-in-IP refused by the end', ends('ipip', 'deny'), false, /r2 denies IP protocol 4 to itself/],
    ['IP-in-IP let in by the end', ends('ipip', 'allow'), true],
    ['GRE refused by the end', ends('gre', 'deny'), false, /r2 denies IP protocol 47 to itself/],
  ]);
});

test('a tunnel inside a tunnel: the rows of a device decide every layer it sends or ends, and a stateful one knows the answer to each', () => {
  // (the inner tunnel is carried by IPsec between the same addresses; the firewall permits ESP and IKE; `dev` has a group of its own)
  const layered = (inner, dev, kind, stateful, rows = [], bind = 'bind: [{at: wan}], ') => TUNNEL(inner, [out('ESP'), back('ESP'), out('UDP', IKE), back('UDP', IKE)])
    .replace('"r2:tun0"]}]', '"r2:tun0"], over: [s]}, {id: s, protocol: ipsec, endpoints: ["r1:wan", "r2:wan"]}]')
    .replace(new RegExp(`(  - \\{id: ${dev}, .*)\\}\\n`), (_, d) => `${d}, policy: {enabled: true, default_action: allow, stateful: ${stateful}, filter_groups: [{name: own, kind: ${kind}, ${bind}default_action: deny}]}${rows.length ? `, communication_matrix: [${rows.map((f, k) => cmRow({ id: `cm-${k + 11}`, 'filter-group': 'own', ...f }).trim().slice(2)).join(', ')}]` : ''}}\n`);
  const own = [out('ESP'), out('UDP', IKE)]; // what r2 lets in, or r1 lets out
  agree([
    // the opening end denies all input by default: its sessions let the answers in, the inner tunnel's too
    ['GRE, stateful opener', layered('gre', 'r1', 'input', true, [], ''), true],
    ['GRE, stateful opener, at its port', layered('gre', 'r1', 'input', true), true],
    ['WireGuard, stateful opener', layered('wireguard', 'r1', 'input', true, [], ''), true],
    // the other end needs a row for the inner tunnel, not only for ESP
    ['GRE, no row for it', layered('gre', 'r2', 'input', true, own), false, /r2 denies IP protocol 47 to itself/],
    ['GRE with its row', layered('gre', 'r2', 'input', true, own.concat(out('GRE'))), true],
    ['IP-in-IP, no row for it', layered('ipip', 'r2', 'input', false, own), false, /r2 denies IP protocol 4 to itself/],
    ['IP-in-IP with its row', layered('ipip', 'r2', 'input', false, own.concat(out('IPV4'))), true],
    // so does an output group where the tunnel starts
    ['GRE not let out', layered('gre', 'r1', 'output', true, own), false, /r1 denies IP protocol 47/],
    ['GRE let out', layered('gre', 'r1', 'output', true, own.concat(out('GRE'))), true],
  ]);
});

/** the check on the simulation's own state against a ping there: [name, model, from, to, what happens first, does it work, what the reason says when not] */
const agreeNow = (cases) => {
  for (const [name, text, from, to, act, works, why] of cases) {
    const m = model(text);
    const s = new Simulation(m);
    s.runTo(60000);
    act(s);
    s.runTo(100000);
    const c = checkCommunication(m, { from, to, service: 'icmp' }, s.snapshot());
    const r = s.sendTest({ from, to: c.to && c.to.address ? c.to.address : to, kind: 'icmp' });
    s.runTo(110000);
    assert.deepEqual([typeof r !== 'string' && r.ok, c.verdict], [works, works ? 'satisfied' : 'violated'], `${name}: ${typeof r === 'string' ? r : r.result}; ${c.headline}`);
    if (why) assert.match(JSON.stringify([c.trace.paths, c.reverse && c.reverse.trace.paths]), why, name);
  }
};

test('a tunnel whose outer packet has no way there or back carries nothing; only the end that sends it can put it on a declared underlay', () => {
  const all = [out('IPV4'), back('IPV4')];
  const noBack = (text) => text.replace('{prefix: 198.51.100.0/30, via: 203.0.113.2}, ', '');
  const over = (text) => text.replace('"r2:tun0"]}]', '"r2:tun0"], over: [b, c]}]');
  const beyond = (text) => text.replace('{id: b, ip: 203.0.113.2/30}', '{id: b, ip: 203.0.113.6/30}');
  for (const p of ['', 'gre', 'ipsec', 'wireguard']) agree([[`${p || 'no relation'}, no route back`, noBack(TUNNEL(p, all)), false, /outer packet \(203\.0\.113\.1 → 198\.51\.100\.1\) does not get from r2 to r1: no route/]]);
  agree([
    ['no route at the sending end, but a declared underlay', over(noBack(TUNNEL('gre', all))), true],
    ['no route on the way: a declared underlay does not help there', over(beyond(TUNNEL('gre', all))), false, /does not get from r1 to r2: no route/],
  ]);
  const cut = (s) => assert.ok(s.fail('link:c'));
  agreeNow([
    ['its line cut, without a relation', TUNNEL('', all), 'h1', 'h2', cut, false, /does not get from r1 to r2/],
    ['its line up, without a relation', TUNNEL('', all), 'h1', 'h2', () => {}, true],
  ]);
});

test('on the simulation’s state a default router learned from a router advertisement is the router that sent it', () => {
  const RA = (router = '') => `netatlas: 1
devices:
  - {id: pc, type: endpoint, interfaces: [{id: e, ipv6: slaac}]}
  - {id: r1, type: router, interfaces: [{id: lan, ip: ["2001:db8:1::1/64"${router}], ipv6_ra: {prefixes: ["2001:db8:1::/64"]}}, {id: srv, ip: "2001:db8:2::1/64"}]}
  - {id: far, type: server, interfaces: [{id: e, ip: "2001:db8:2::80/64"}], routes: [{prefix: "::/0", via: "2001:db8:2::1"}]}
links: [{id: a, a: "pc:e", b: "r1:lan"}, {id: b, a: "r1:srv", b: "far:e"}]
`;
  const none = () => {};
  agreeNow([
    ['its link-local address from its MAC', RA(), 'pc', '2001:db8:2::80', none, true],
    ['its link-local address written', RA(', "fe80::1/64"'), 'pc', '2001:db8:2::80', none, true],
    ['the network behind it cut', RA(), 'pc', '2001:db8:2::80', (s) => assert.ok(s.fail('link:b')), false],
  ]);
  const m = model(RA());
  const s = new Simulation(m);
  s.runTo(60000);
  const c = checkCommunication(m, { from: 'pc', to: '2001:db8:2::80', service: 'icmp' }, s.snapshot());
  assert.deepEqual(c.trace.paths[0].hops.map((h) => h.device), ['pc', 'r1', 'far']);
});

test('a redundancy group’s virtual address as the destination is its active member’s, on both sides, and it answers from it', () => {
  const VIP = (p, r0 = '{id: r0, type: router, interfaces: [{id: a, ip: ["10.0.2.1/24", "2001:db8:2::1/64"]}, {id: b, ip: ["10.0.1.4/24", "2001:db8:1::4/64"]}]}') => {
    const member = (id, n, prio) => `  - {id: ${id}, type: router, protocols: {${p}: {}}, interfaces: [{id: e, ip: ["10.0.1.${n}/24", "2001:db8:1::${n}/64"], protocols: {${p}: {group: 1, virtual_ip: 10.0.1.1, virtual_ipv6: "2001:db8:1::1"${prio}}}}], routes: [{prefix: 10.0.2.0/24, via: 10.0.1.4}, {prefix: "2001:db8:2::/64", via: "2001:db8:1::4"}]}\n`;
    return `netatlas: 1
devices:
  - {id: h, type: server, interfaces: [{id: e, ip: ["10.0.2.10/24", "2001:db8:2::10/64"]}], routes: [{prefix: 0.0.0.0/0, via: 10.0.2.1}, {prefix: "::/0", via: "2001:db8:2::1"}]}
  - ${r0}
${member('r1', 2, ', priority: 200')}${member('r2', 3, '')}  - {id: g, type: server, interfaces: [{id: e, ip: 10.0.1.20/24}], routes: [{prefix: 0.0.0.0/0, via: 10.0.1.1}]}
  - {id: sw, type: switch, unmanaged: true, interfaces: [p1, p2, p3, p4]}
links: [{id: l0, a: "h:e", b: "r0:a"}, {id: l1, a: "r0:b", b: "sw:p1"}, {id: l2, a: "r1:e", b: "sw:p2"}, {id: l3, a: "r2:e", b: "sw:p3"}, {id: l4, a: "g:e", b: "sw:p4"}]
relations: [{id: v, protocol: ${p}, endpoints: ["r1:e", "r2:e"]}]
`;
  };
  const ends = (c) => c.trace.paths.map((p) => `${p.end.kind} ${p.end.device}`);
  for (const p of ['vrrp', 'hsrp', 'glbp', 'carp']) for (const [from, to] of [['h', '10.0.1.1'], ['g', '10.0.1.1'], ['r2', '10.0.1.1'], ['h', '2001:db8:1::1']]) {
    const x = both(VIP(p), from, to);
    assert.deepEqual([x.ping, x.c.verdict, ends(x.c)], [true, 'satisfied', ['reached r1']], `${p}, ${from} to ${to}: ${x.sim}; ${x.c.headline}`);
  }
  // who holds it now, and nobody
  const off = (...ids) => (s) => ids.forEach((id) => s.powerOff(id));
  agreeNow([
    ['the active member off: the other one', VIP('vrrp'), 'h', '10.0.1.1', off('r1'), true],
    ['every member off', VIP('vrrp'), 'h', '10.0.1.1', off('r1', 'r2'), false, /the destination 10\.0\.1\.1 does not answer on b/],
    ['an ordinary address whose device is off', VIP('vrrp'), 'h', '10.0.1.20', off('g'), false, /the destination 10\.0\.1\.20 does not answer on b/],
  ]);
  // an address no device has: the model can't say who is there (not reached, and not refused either)
  assert.equal(checkCommunication(model(VIP('vrrp')), { from: 'h', to: '10.0.1.77', service: 'icmp' }).verdict, 'beyond');
  // a stateless policy on the way back sees the virtual address, not the member's own
  const row = (s, d) => ({ 's-ip': s, 'd-ip': d, 'p-type': 'ICMP', action: 'ACCEPT' });
  const at = (src) => VIP('vrrp', `id: r0\n    type: router\n    interfaces: [{id: a, ip: 10.0.2.1/24}, {id: b, ip: 10.0.1.4/24}]\n${rowPolicy('deny', [row('10.0.2.10/32', '10.0.1.1/32'), row(src, '10.0.2.10/32')], ', stateful: false').trimEnd()}`);
  for (const [src, works] of [['10.0.1.1/32', true], ['10.0.1.2/32', false]]) {
    const x = both(at(src), 'h', '10.0.1.1');
    assert.deepEqual([x.ping, x.c.verdict], [works, works ? 'satisfied' : 'violated'], `answers permitted from ${src}: ${x.sim}; ${x.c.headline}`);
  }
});

test('a tunnel’s own packets have the ports the protocol fixes, and what a policy cannot decide about them leaves the traffic undecided', () => {
  const from = (rows, sport) => rows.map((x) => ({ ...x, 's-port': sport }));
  const wg = [out('UDP', { 'd-port': '51820' }), back('UDP', { 'd-port': '51820' })];
  const ike = [out('UDP', IKE), back('UDP', IKE)];
  const esp = [out('ESP'), back('ESP')];
  const stateless = { extra: ', stateful: false' };
  agree([
    ['WireGuard by its source port', TUNNEL('wireguard', from(wg, '51820')), true],
    ['WireGuard by another source port', TUNNEL('wireguard', from(wg, '1000')), false, /denies udp\/51820/],
    ['IKE by its source port', TUNNEL('ipsec', [...esp, ...from(ike, '500')]), true],
    ['IKE by another source port', TUNNEL('ipsec', [...esp, ...from(ike, '1000')]), false, /denies udp\/500/],
    ['OpenVPN, the server’s answers by their source port', TUNNEL('openvpn', [out('UDP', { 'd-port': '1194' }), back('UDP', { 's-port': '1194' })], stateless), true],
    ['OpenVPN, the server’s answers by a destination port they do not have', TUNNEL('openvpn', [out('UDP', { 'd-port': '1194' }), back('UDP', { 'd-port': '1194' })], stateless), false],
  ]);
  // not decided: the simulation passes it and marks it, the check says what it lacks — as for the same way without a tunnel
  const unstated = (text) => text.replace(/^ {4}(policy|communication_matrix):.*\n(?: {6}.*\n)*/gm, '');
  for (const p of ['', 'gre', 'ipsec', 'wireguard']) for (const [a, b] of [['h1', 'h2'], ['h2', 'h1']]) {
    const x = both(unstated(TUNNEL(p, esp)), a, b);
    assert.deepEqual([x.ping, x.c.verdict], [true, 'indeterminate'], `${p || 'no relation'}, ${a} to ${b}: ${x.sim}; ${x.c.headline}`);
    assert.match(x.c.headline, /policy of fw is not evaluated/);
  }
  // the ends' own input rows as well
  const input = TUNNEL('gre', [out('GRE'), back('GRE')]).replace('via: 172.16.0.1}]}', 'via: 172.16.0.1}], policy: {enabled: true, default_action: allow, stateful: false, filter_groups: [{name: own, kind: input, default_action: allow}]}, communication_matrix: [{id: cm-9, s-host: some-unknown-host, d-host: ANY, d-ip: ANY, dir: UNI, ingress: ANY, egress: ANY, description: d, filter-group: own, source: t, p-type: GRE, action: DENY}]}');
  const x = both(input, 'h1', 'h2');
  assert.deepEqual([x.ping, x.c.verdict], [true, 'indeterminate'], `${x.sim}; ${x.c.headline}`);
});

/** two equal-cost ways between the loopbacks the tunnel runs between, a firewall with its own rows on each */
const TWO_WAYS = (protocol, rows1, rows2) => {
  const fw = (n, rows) => `  - id: f${n}
    type: firewall
    interfaces: [{id: a, ip: 10.9.${n}.2/30}, {id: b, ip: 10.9.${n}.6/30}]
    routes: [{prefix: 192.0.2.1/32, via: 10.9.${n}.1}, {prefix: 192.0.2.2/32, via: 10.9.${n}.5}]
${rowPolicy('deny', rows).replace(/cm-/g, `cm-${n}`)}`;
  const end = (n, far, host) => `  - {id: r${n}, type: router, interfaces: [{id: lan, ip: 10.${n}.0.1/24}, {id: w1, ip: 10.9.1.${host}/30}, {id: w2, ip: 10.9.2.${host}/30}], logical_interfaces: [{id: lo, type: loopback, ip: 192.0.2.${n}/32}, {id: tun0, type: tunnel, ip: 172.16.0.${n}/30, source: lo, destination: 192.0.2.${far}}], routes: [{prefix: 192.0.2.${far}/32, via: 10.9.1.${host === 1 ? 2 : 6}}, {prefix: 192.0.2.${far}/32, via: 10.9.2.${host === 1 ? 2 : 6}}, {prefix: 10.${far}.0.0/24, via: 172.16.0.${far}}]}
  - {id: h${n}, type: server, interfaces: [{id: e, ip: 10.${n}.0.10/24}], routes: [{prefix: 0.0.0.0/0, via: 10.${n}.0.1}]}
`;
  return `netatlas: 1
title: t
devices:
${end(1, 2, 1)}${fw(1, rows1)}${fw(2, rows2)}${end(2, 1, 5)}links: [{id: a, a: "h1:e", b: "r1:lan"}, {id: b1, a: "r1:w1", b: "f1:a"}, {id: b2, a: "r1:w2", b: "f2:a"}, {id: c1, a: "f1:b", b: "r2:w1"}, {id: c2, a: "f2:b", b: "r2:w2"}, {id: d, a: "r2:lan", b: "h2:e"}]
relations: [{id: g, protocol: ${protocol}, endpoints: ["r1:tun0", "r2:tun0"]}]
`;
};

test('a tunnel whose exchange is refused on one of its equal-cost ways is reachable in part: which way it takes decides whether the tunnel comes up', () => {
  const any = (type, more = {}) => ({ 's-ip': '192.0.2.0/30', 'd-ip': '192.0.2.0/30', 'p-type': type, action: 'ACCEPT', ...more });
  const [esp, ike] = [any('ESP'), any('UDP', IKE)];
  const pings = [];
  for (const [name, text, verdict] of [
    ['both ways permit all', TWO_WAYS('ipsec', [esp, ike], [esp, ike]), 'satisfied'],
    ['the first permits no IKE', TWO_WAYS('ipsec', [esp], [esp, ike]), 'partial'],
    ['the second permits no IKE', TWO_WAYS('ipsec', [esp, ike], [esp]), 'partial'],
    ['neither permits IKE', TWO_WAYS('ipsec', [esp], [esp]), 'violated'],
  ]) for (const [from, to] of [['h1', 'h2'], ['h2', 'h1']]) {
    const x = both(text, from, to);
    assert.equal(x.c.verdict, verdict, `${name}, ${from} to ${to}: ${x.c.headline}`);
    if (verdict === 'partial') {
      assert.match(x.c.headline, /the tunnel g comes up only by some of its equal-cost ways: the first packet of r1 \(UDP 500/);
      pings.push(x.ping);
    } else assert.equal(x.ping, verdict === 'satisfied', `${name}, ${from} to ${to}: ${x.sim}`);
  }
  // (the simulation takes one of the two ways: with one of them refused it works, with the other it does not)
  assert.deepEqual(pings.slice().sort(), [false, false, true, true]);
});

test('a stateful policy lets a tunnel’s packet back only within a session it still holds: never for VXLAN and Geneve, and for L2TP and GTP only as the answer', () => {
  const one = (port) => [out('UDP', { 'd-port': port })];
  const two = (port) => [...one(port), back('UDP', { 'd-port': port })];
  // (each end from a port of its own: a packet back is a flow of its own)
  for (const [p, port] of [['vxlan', '4789'], ['geneve', '6081']]) agree([
    [`${p}, one direction permitted`, TUNNEL(p, one(port)), false, new RegExp(`denies udp/${port}`)],
    [`${p}, both permitted`, TUNNEL(p, two(port)), true],
  ]);
  // (their Hellos come every 60 s, a session is kept for 30 s: the traffic opens its own; WireGuard and OpenVPN renew it in time)
  for (const [p, port] of [['l2tp', '1701'], ['gtp', '2152']]) {
    const text = TUNNEL(p, one(port));
    agree([[`${p}, from its opening end`, text, true]], [['h1', 'h2']]);
    agree([[`${p}, to its opening end`, text, false, new RegExp(`denies udp/${port}`)]], [['h2', 'h1']]);
    agree([[`${p}, a session kept for longer`, text.replace('type: firewall', 'type: firewall\n    simulation: {udp_session_timeout: 2m}'), true]]);
  }
  for (const [p, port] of [['wireguard', '51820'], ['openvpn', '1194']]) agree([[`${p}, one direction permitted`, TUNNEL(p, one(port)), true]]);
});

// The public remote-access example: its gateway opens nothing a tunnel user doesn't need, and nothing to the pool's addresses from elsewhere.
test('remote-access.yaml: a pool address from the internet side is refused, and so is the gateway itself from a tunnel', () => {
  const text = readFileSync(join(root, 'examples/remote-access.yaml'), 'utf8')
    // a stranger beyond the provider, with a free address of the pool
    .replace('devices:\n', 'devices:\n  - {id: spoof, type: server, interfaces: [{id: eth0, ip: 10.250.0.14/30}], routes: [{prefix: 0.0.0.0/0, via: 10.250.0.13}]}\n')
    .replace('      - {id: web, ip: 192.0.2.1/24}\n', '      - {id: web, ip: 192.0.2.1/24}\n      - {id: spoof, ip: 10.250.0.13/30}\n    routes: [{prefix: 10.20.0.0/16, via: 203.0.113.6}]\n')
    .replace('links:\n', 'links:\n  - {id: l-spoof, a: "spoof:eth0", b: "isp:spoof"}\n');
  const r = validate.loadModel(text);
  assert.deepEqual(r.errors.map((e) => e.message), []);
  for (const [from, to, service, port, kind] of [['spoof', 'intranet', 'tcp/443', 443, 'tcp'], ['laptop-anna', '10.20.0.2', 'udp/51820', 51820, 'udp']]) {
    const c = checkCommunication(r.model, { from, to, service });
    assert.equal(c.verdict, 'violated', `${from} → ${to} ${service}: ${c.headline}`);
    const s = new Simulation(r.model);
    s.runTo(90000);
    const t = s.sendTest({ from, to, kind, port });
    s.runTo(s.now + 10000);
    assert.equal(t.ok, false, `${from} → ${to} ${service}: ${t.result}`);
  }
});

// a router or firewall f between a and b, with one group of its own kind and one row in it
const OWN = (kind, row, type = 'firewall') => `netatlas: 1
title: t
devices:
  - {id: a, type: server, interfaces: [{id: e, ip: 10.1.0.2/24}], routes: [{prefix: 0.0.0.0/0, via: 10.1.0.1}]}
  - id: f
    type: ${type}
    interfaces: [{id: e, ip: 10.1.0.1/24}, {id: g, ip: 10.2.0.1/24}, {id: x, ip: 10.3.0.1/24}]
    policy: {enabled: true, default_action: allow, stateful: true, filter_groups: [{name: own, kind: ${kind}, default_action: deny}]}
    communication_matrix:
${cmRow({ 'p-type': 'ICMP', action: 'ACCEPT', 'filter-group': 'own', ...row })}
  - {id: b, type: server, interfaces: [{id: e, ip: 10.2.0.2/24}], routes: [{prefix: 0.0.0.0/0, via: 10.2.0.1}]}
  - {id: c, type: server, interfaces: [{id: e, ip: 10.3.0.2/24}], routes: [{prefix: 0.0.0.0/0, via: 10.3.0.1}]}
links: [{id: l1, a: "a:e", b: "f:e"}, {id: l2, a: "f:g", b: "b:e"}, {id: l3, a: "f:x", b: "c:e"}]
`;

test('a row about a device’s own traffic that can’t be decided leaves the check undecided, as the same row on the way does', () => {
  const nobody = { 's-host': 'some-unknown-host', 's-ip': '""' };
  for (const type of ['firewall', 'router']) for (const [kind, row, from, to, want] of [
    ['input', nobody, 'a', '10.1.0.1', 'indeterminate'],
    ['output', nobody, 'f', '10.2.0.2', 'indeterminate'],
    ['input', {}, 'a', '10.1.0.1', 'satisfied'],
    ['output', {}, 'f', '10.2.0.2', 'satisfied'],
    // (an input row says nothing about what crosses the device)
    ['input', nobody, 'a', '10.2.0.2', 'satisfied'],
  ]) {
    const m = model(OWN(kind, row, type));
    const c = checkCommunication(m, { from, to, service: 'icmp' });
    const s = new Simulation(m);
    s.runTo(3000);
    const r = s.sendTest({ from, to, kind: 'icmp' });
    s.runTo(9000);
    assert.equal(r.ok, true, `${type}, ${kind}, ${from} to ${to}: ${r.result}`);
    const marked = s.events().some((e) => e.t >= 3000 && e.what === 'not evaluated' && e.device === 'f');
    assert.deepEqual([c.verdict, marked], [want, want === 'indeterminate'], `${type}, ${kind}, ${from} to ${to}: ${c.headline}`);
  }
});

test('DENY_REDIRECT in an input or output group sends the device’s own traffic out of its port on both sides: it does not arrive', () => {
  const x = { action: 'DENY_REDIRECT', egress: 'x' };
  for (const type of ['firewall', 'router']) for (const [kind, from, to] of [['input', 'a', '10.1.0.1'], ['output', 'f', '10.2.0.2'], ['input', 'a', '10.2.0.1']]) {
    const r = both(OWN(kind, x, type), from, to);
    assert.deepEqual([r.ping, r.c.verdict], [false, 'violated'], `${type}, ${kind}, ${from} to ${to}: ${r.sim}; ${r.c.headline}`);
    assert.match(JSON.stringify(r.c.trace.paths), /redirected out of x to c:e/);
  }
  // (to the end the port leads to, a redirect is a way there)
  assert.deepEqual([both(OWN('output', x), 'f', '10.3.0.2')].map((r) => [r.ping, r.c.verdict]), [[true, 'satisfied']]);
});

test('a route out of a tunnel interface without a next hop goes to the tunnel’s far end, whose rules and routes then decide', () => {
  const all = [out('IPV4'), back('IPV4')];
  // both routes into the tunnel name the interface only; `r2` gets more keys, `edit` changes the model
  const by = (r2 = '', edit = (t) => t) => edit(TUNNEL('gre', all).replace(/, via: 172\.16\.0\.[12]\}/g, ', interface: tun0}').replace(/(  - \{id: r2, .*)\}\n/, `$1${r2}}\n`));
  const rows = (action) => `, policy: {enabled: true, default_action: allow, filter_groups: [{name: all, bind: [{at: ANY, dir: in}]}]}, communication_matrix: [${cmRow({ id: 'cm-11', 'd-ip': '10.2.0.10/32', 'p-type': 'ICMP', action }).trim().slice(2)}]`;
  const bare = (t) => t.replace(/type: tunnel, ip: 172\.16\.0\.[12]\/30/g, 'type: tunnel');
  agree([
    ['no rules', by(), true],
    ['the far end permits it', by(rows('ACCEPT')), true],
    ['tunnel interfaces without addresses', by('', bare), true],
  ]);
  agree([
    ['the far end denies it', by(rows('DENY')), false, /r2 denies ICMP/],
    ['… of a tunnel without addresses', by(rows('DENY'), bare), false, /r2 denies ICMP/],
  ], [['h1', 'h2']]);
  // (the tunnel’s far end has no way to the server that has the address: no other device takes the packet for it)
  const lost = both(by('', (t) => t.replace('10.2.0.0/24, interface', '10.9.0.0/24, interface').replace('links: [', '  - {id: h9, type: server, interfaces: [{id: e, ip: 10.9.0.10/24}], routes: [{prefix: 0.0.0.0/0, via: 10.9.0.1}]}\nlinks: [')), 'h1', 'h9');
  assert.deepEqual([lost.ping, lost.c.verdict], [false, 'violated'], `${lost.sim}; ${lost.c.headline}`);
});

test('a tunnel’s route by a next hop that another device has still comes out at the tunnel’s far end, as the packets do', () => {
  // (172.16.0.3 is r3's, in the tunnels' subnet; r1's tunnel leads to r2)
  const text = TUNNEL('gre', [out('IPV4'), back('IPV4')]).replace(/(172\.16\.0\.[12])\/30/g, '$1/29').replace('via: 172.16.0.2}', 'via: 172.16.0.3}')
    .replace('links: [', '  - {id: r3, type: router, interfaces: [{id: e, ip: 10.9.0.1/24}], logical_interfaces: [{id: tun0, type: tunnel, ip: 172.16.0.3/29, source: e, destination: 203.0.113.1}]}\nlinks: [');
  const deny = text.replace(/(  - \{id: r2, .*)\}\n/, `$1, policy: {enabled: true, default_action: deny, filter_groups: [{name: all, bind: [{at: ANY, dir: in}]}]}}\n`);
  agree([['permitted', text, true], ['refused by the far end', deny, false, /r2 denies/]], [['h1', 'h2']]);
});

// a home behind a router with source NAT; a firewall beyond it with these rows; a server
const HOME = (rows, extra = '', nat = '{id: nat-1, nat-type: SNAT, s-host: home, d-host: ANY, translation-ip: wan, p-type: ANY, network-interface: lan}') => `netatlas: 1
title: t
networks: [{id: home, cidr: 192.168.1.0/24}]
devices:
  - {id: c, type: server, interfaces: [{id: e, ip: 192.168.1.10/24}], routes: [{prefix: 0.0.0.0/0, via: 192.168.1.1}]}
  - {id: hr, type: router, services: {nat: {enabled: true}}, interfaces: [{id: wan, ip: 198.51.100.2/30}, {id: lan, ip: 192.168.1.1/24}], routes: [{prefix: 0.0.0.0/0, via: 198.51.100.1}], nat_rules: [${nat}]}
  - id: fw
    type: firewall
    interfaces: [{id: a, ip: 198.51.100.1/30}, {id: b, ip: 203.0.113.1/30}]
${rowPolicy('deny', rows, extra)}  - {id: s, type: server, interfaces: [{id: e, ip: 203.0.113.2/30}], routes: [{prefix: 0.0.0.0/0, via: 203.0.113.1}]}
links: [{id: l1, a: "c:e", b: "hr:lan"}, {id: l2, a: "hr:wan", b: "fw:a"}, {id: l3, a: "fw:b", b: "s:e"}]
`;

test('a policy beyond a NAT decides by the translated source, not by the one the packet had before', () => {
  const icmp = (ip) => [{ 's-ip': ip, 'p-type': 'ICMP', dir: 'BI', action: 'ACCEPT' }];
  for (const extra of ['', ', stateful: false']) agree([
    ['the translated address permitted', HOME(icmp('198.51.100.2/32'), extra), true],
    ['only the inside network permitted', HOME(icmp('192.168.1.0/24'), extra), false, /fw denies ICMP/],
  ], [['c', 's']]);
});

// c behind the home router's NAT has a tunnel to s's side: the firewall's rows see it with the router's address
const [PUB, GW] = ['198.51.100.2/32', '203.0.113.2/32'];
const NATTED = (protocol, { rows = [{ 'p-type': 'IPV4', action: 'ACCEPT', 's-ip': PUB, 'd-ip': GW }], first = 'c', ...more } = {}) => HOME(rows, more.extra, more.nat)
  .replace('routes: [{prefix: 0.0.0.0/0, via: 192.168.1.1}]}', 'logical_interfaces: [{id: t, type: tunnel, ip: 10.250.0.2/30, source: e, destination: 203.0.113.2}], routes: [{prefix: 0.0.0.0/0, via: 192.168.1.1}, {prefix: 10.20.0.0/24, via: 10.250.0.1}]}')
  .replace('{id: s, type: server, interfaces: [{id: e, ip: 203.0.113.2/30}]', '{id: s, type: router, interfaces: [{id: e, ip: 203.0.113.2/30}, {id: lan, ip: 10.20.0.1/24}], logical_interfaces: [{id: t, type: tunnel, ip: 10.250.0.1/30, source: e, destination: 198.51.100.2}]')
  .replace('links: [', '  - {id: srv, type: server, interfaces: [{id: e, ip: 10.20.0.10/24}], routes: [{prefix: 0.0.0.0/0, via: 10.20.0.1}]}\nlinks: [{id: l4, a: "s:lan", b: "srv:e"}, ')
  + `relations: [{id: v, protocol: ${protocol}, endpoints: [${first === 'c' ? '"c:t", "s:t"' : '"s:t", "c:t"'}]}]\n`;

test('a tunnel through a NAT works when the end behind it opens it; what the outer end opens stops at the NAT', () => {
  const [IN, OUT] = [['c', 'srv'], ['srv', 'c:t']];
  const ends = (cases, pairs) => {
    for (const [name, text, works, why] of cases) for (const [from, to] of pairs) {
      const x = both(text, from, to);
      assert.deepEqual([x.ping, x.c.verdict], [works, works ? 'satisfied' : 'violated'], `${name}, ${from} to ${to}: ${x.sim}; ${x.c.headline}`);
      if (why) assert.match(JSON.stringify([x.c.trace.paths, x.c.reverse && x.c.reverse.trace.paths]), why, `${name}, ${from} to ${to}`);
    }
  };
  for (const p of ['gre', 'wireguard', 'openvpn']) ends([
    [`${p}, opened from inside`, NATTED(p), true],
    [`${p}, opened from outside`, NATTED(p, { first: 's' }), false, /no translation or port forward of hr leads to c|the tunnel's outer packet/],
    // (the firewall beyond the NAT sees the router's address, never the inside one)
    [`${p}, only the inside address permitted`, NATTED(p, { rows: [{ 'p-type': 'IPV4', action: 'ACCEPT', 's-ip': '192.168.1.10/32', 'd-ip': GW }] }), false, /fw denies/],
  ], [IN, OUT]);
  // IPsec goes in the UDP 4500 session that its IKE opens (nat-traversal.test.mjs): both directions, when the inside end opens it
  ends([['IPsec, opened from inside', NATTED('ipsec'), true]], [IN, OUT]);
  ends([['IPsec, opened from outside', NATTED('ipsec', { first: 's', rows: [{ 'p-type': 'IPV4', action: 'ACCEPT' }] }), false, /no translation or port forward of hr leads to c/]], [IN, OUT]);
  // a row for TCP and UDP translates no GRE: its packets keep the inside address, and nothing gets back
  const tcpUdp = '{id: nat-1, nat-type: SNAT, s-host: home, d-host: ANY, translation-ip: wan, p-type: "TCP,UDP", network-interface: lan}';
  ends([['GRE by a TCP,UDP row', NATTED('gre', { nat: tcpUdp, rows: [{ 'p-type': 'IPV4', action: 'ACCEPT' }] }), false]], [IN, OUT]);
  // a port forward alone translates nothing on the way out: the answer goes to the inside address the far end heard, which has no route
  const forward = (port) => `{id: nat-2, nat-type: DNAT, s-host: ANY, d-host: ANY, nat-ip: 198.51.100.2, nat-port: ${port}, translation-ip: 192.168.1.10, translation-port: ${port}, p-type: UDP, network-interface: wan}`;
  const all = [{ 'p-type': 'IPV4', action: 'ACCEPT' }];
  for (const [p, port] of [['wireguard', 51820], ['openvpn', 1194]]) ends([[`${p}, a port forward without source NAT`, NATTED(p, { nat: forward(port), rows: all }), false, /does not get to c: fw has no route|no route to 192\.168\.1\.10/]], [IN, OUT]);
  // and the remedy names the way out
  const c = checkCommunication(model(NATTED('gre', { first: 's', rows: [{ 'p-type': 'IPV4', action: 'ACCEPT' }] })), { from: 'c', to: 'srv', service: 'icmp' });
  assert.deepEqual(c.remedies.map((r) => [r.text, r.at]), [['Let c open the tunnel from behind the NAT: name it as the first end of v. Or add a port forward for the tunnel’s packets to c at hr', { ref: 'relation:v' }]]);
  assert.match(c.headline, /a NAT on the way stops the tunnel/);
  // (the end behind the NAT opens it already: only the traffic from outside finds no translation, and the NAT's rules are the place)
  const ipip = checkCommunication(model(NATTED('ipip', { extra: ', stateful: false', rows: [{ 'p-type': 'IPV4', action: 'ACCEPT' }] })), { from: 'srv', to: 'c:t', service: 'icmp' });
  assert.deepEqual(ipip.remedies.map((r) => [r.text, r.at]), [['Start the traffic at c’s side, or add a port forward for the tunnel’s packets to c at hr', { ref: 'device:hr', field: 'nat' }]]);
});

test('the IPsec peer that starts the connection opens the tunnel, whichever end the relation names first; two that wait never bring it up', () => {
  // (the firewall beyond the NAT permits only what comes from inside: the end behind the NAT has to open the tunnel)
  const text = (first, c, s, more = '') => {
    const vpn = (init, remote) => (init === null ? '' : `services: {vpn: {operation: site_to_site, technology: ipsec, tunnels: [t], protected: [10.9.9.0/24], ipsec: {peers: [{name: p, tunnel: t, auth: psk, psk: "vault:v#k", remote: ${remote}${init ? `, initiate: ${init}` : ''}${more}}]}}}, `);
    return NATTED('ipsec', { first })
      .replace('{id: c, type: server, ', `{id: c, type: router, ${vpn(c, '203.0.113.2')}`)
      .replace('{id: s, type: router, ', `{id: s, type: router, ${vpn(s, '198.51.100.2')}`);
  };
  for (const [name, t, works] of [
    ['no settings, inside first', text('c', null, null), true],
    ['no settings, outside first', text('s', null, null), false],
    ['outside first, but it only responds', text('s', 'start', 'respond'), true],
    ['outside first and only responds, the other says nothing', text('s', '', 'respond'), true],
    ['inside first, but it only responds', text('c', 'respond', 'start'), false],
    ['inside first, both start', text('c', 'start', 'start'), true],
    ['both only respond', text('c', 'respond', 'respond'), false],
  ]) {
    assert.match(t, name.startsWith('no settings') ? /protocol: ipsec/ : /peers/, name);
    const x = both(t, 'c', 'srv');
    assert.deepEqual([x.ping, x.c.verdict], [works, works ? 'satisfied' : 'violated'], `${name}: ${x.sim}; ${x.c.headline}`);
    const waits = name === 'both only respond';
    assert.equal(/both wait for the other to start the connection/.test(JSON.stringify(x.c.trace.paths)), waits, name);
    assert.equal(x.c.remedies.some((r) => /Let one end of the tunnel start the connection/.test(r.text) && r.at.field === 'services.vpn.ipsec.peers[0].initiate'), waits, name);
  }
});

test('a tunnel’s demonstration data opens nothing: IP-in-IP, and VXLAN in IPsec, need a row or a translation for the direction that asks', () => {
  const [OUT, BACK] = [{ 'p-type': 'IPV4', action: 'ACCEPT', 's-ip': PUB, 'd-ip': GW }, { 'p-type': 'IPV4', action: 'ACCEPT', 's-ip': GW, 'd-ip': PUB }];
  const over = (first) => (t) => t.replace(/relations: .*\n$/, `relations: [{id: x, protocol: vxlan, endpoints: ["${first}:t", "${first === 'c' ? 's' : 'c'}:t"], over: [v]}, {id: v, protocol: ipsec, endpoints: ["c:t", "s:t"]}]\n`);
  const plain = (t) => t;
  const noNat = (t) => t.replace(/nat_rules: \[.*?\]/, 'nat_rules: []').replace('{id: b, ip: 203.0.113.1/30}]\n', '{id: b, ip: 203.0.113.1/30}]\n    routes: [{prefix: 192.168.1.0/24, via: 198.51.100.2}]\n').replace('destination: 198.51.100.2}', 'destination: 192.168.1.10}');
  const HOST = '192.168.1.10/32';
  const direct = (r) => ({ ...r, ...(r['s-ip'] === PUB ? { 's-ip': HOST } : { 'd-ip': HOST }) });
  let n = 0;
  for (const [name, t, from, to, works] of [
    // through the NAT: what starts inside opens the way, what starts outside finds none
    ['IP-in-IP from inside a NAT', NATTED('ipip'), 'c', 'srv', true],
    ['IP-in-IP from outside a NAT', NATTED('ipip', { rows: [OUT, BACK] }), 'srv', 'c:t', false],
    // (behind a NAT the IPsec's own UDP 4500 session carries it, whichever side asks)
    ['VXLAN in IPsec from outside a NAT', over('c')(NATTED('ipsec', { rows: [OUT, BACK] })), 'srv', 'c:t', true],
    // without a NAT: the firewall's rows for one direction don't let the other start
    ['IP-in-IP, permitted direction', plain(noNat(NATTED('ipip', { rows: [direct(OUT)] }))), 'c', 'srv', true],
    ['IP-in-IP, the other direction', plain(noNat(NATTED('ipip', { rows: [direct(OUT)] }))), 'srv', 'c:t', false],
    ['IP-in-IP, both permitted', plain(noNat(NATTED('ipip', { rows: [direct(OUT), direct(BACK)] }))), 'srv', 'c:t', true],
    ['VXLAN in IPsec, the other direction', noNat(over('s')(NATTED('ipsec', { rows: [direct(OUT)] }))), 'srv', 'c:t', false],
    ['VXLAN in IPsec, both permitted', noNat(over('s')(NATTED('ipsec', { rows: [direct(OUT), direct(BACK)] }))), 'srv', 'c:t', true],
  ]) {
    const x = both(t, from, to);
    assert.deepEqual([x.ping, x.c.verdict], [works, works ? 'satisfied' : 'violated'], `${name}: ${x.sim}; ${x.c.headline}`);
    n++;
  }
  assert.equal(n, 8);
});

test('a NAT row that can’t be evaluated is said in Trace path, and neither success nor failure is claimed', () => {
  const nat = (row) => `{id: nat-1, nat-type: SNAT, d-host: ANY, translation-ip: wan, p-type: ANY, network-interface: lan, ${row}}`;
  const any = [{ 'p-type': 'IPV4', action: 'ACCEPT' }];
  const home = (row, back = true, on = 'enabled: true') => HOME(any, '', nat(row)).replace('enabled: true}}, interfaces', `${on}}}, interfaces`)
    .replace('{id: b, ip: 203.0.113.1/30}]\n', `{id: b, ip: 203.0.113.1/30}]\n${back ? '    routes: [{prefix: 192.168.1.0/24, via: 198.51.100.2}]\n' : ''}`);
  for (const [name, text, ping, verdict] of [
    ['no source, a way back exists', home('s-host: ANY'), true, 'indeterminate'],
    // (translated, the answer would find its way: nothing is claimed about the failure either)
    ['no source, no way back', home('s-host: ANY', false), false, 'indeterminate'],
    ['NAT not stated to be on', home('s-host: home', true, ''), true, 'indeterminate'],
    ['a row for another source', home('s-host: ANY, nat-ip: 192.168.1.99'), true, 'satisfied'],
    ['NAT off', home('s-host: ANY', true, 'enabled: false'), true, 'satisfied'],
  ]) {
    const x = both(text, 'c', 's');
    assert.deepEqual([x.ping, x.c.verdict], [ping, verdict], `${name}: ${x.sim}; ${x.c.headline}`);
    const open = verdict !== 'satisfied';
    if (open) assert.match(x.c.headline, /whether hr translates the source 192\.168\.1\.10 is not known: .*\(.*\)\. The trace goes on without a translation, as the simulation does/, name);
    const notes = x.c.trace.paths.flatMap((p) => p.hops.flatMap((h) => h.notes)).join('\n');
    assert.equal(/NAT not simulated: whether hr translates/.test(notes), open, `${name}: ${notes}`);
    const fix = name === 'NAT not stated to be on' ? /^Turn hr’s NAT on or off/ : /^Complete the row nat-1 of hr’s NAT rules$/;
    assert.equal(x.c.remedies.some((r) => fix.test(r.text) && r.at.ref === 'device:hr' && r.at.field === 'nat'), open, `${name}: ${JSON.stringify(x.c.remedies)}`);
  }
});

test('a DHCP client’s written route and its default route wait for the lease: undecided in the configured model, decided on the simulation’s state', () => {
  // (c has a second, written address, so its ends have addresses in the configured model too)
  const text = (routes, dhcp = 'ipv4: dhcp') => `netatlas: 1
title: t
networks: [{id: home, cidr: 192.168.1.0/24}]
devices:
  - {id: c, type: endpoint, interfaces: [{id: e, ${dhcp}}, {id: f, ip: 10.77.0.1/24}], routes: [${routes}]}
  - {id: hr, type: router, services: {dhcp: {scopes: [{network: home, range: 192.168.1.100-192.168.1.199, gateway: 192.168.1.1, dns: [192.168.1.1]}]}}, interfaces: [{id: lan, ip: 192.168.1.1/24}, {id: w, ip: 10.2.0.1/24}]}
  - {id: s, type: server, interfaces: [{id: e, ip: 10.2.0.2/24}], routes: [{prefix: 0.0.0.0/0, via: 10.2.0.1}]}
links: [{id: l1, a: "c:e", b: "hr:lan"}, {id: l2, a: "hr:w", b: "s:e"}]
`;
  const via = '{prefix: 10.2.0.0/24, via: 192.168.1.1}';
  for (const [name, routes, dhcp, before, after] of [
    ['a written route', via, undefined, 'indeterminate', 'satisfied'],
    ['the lease’s default route', '', undefined, 'indeterminate', 'satisfied'],
    ['no DHCP: the next hop is on no network', via, 'ip: 192.168.9.9/24', 'violated', 'violated'],
    ['a next hop nobody has', '{prefix: 10.2.0.0/24, via: 192.0.2.1}', undefined, 'indeterminate', null],
  ]) {
    const m = model(text(routes, dhcp));
    const c = checkCommunication(m, { from: 'c', to: '10.2.0.2', service: 'icmp' });
    assert.equal(c.verdict, before, `${name}: ${c.headline}`);
    if (before === 'indeterminate') assert.match(c.headline, /at runtime/, name);
    const s = new Simulation(m);
    s.runTo(60000);
    const now = checkCommunication(m, { from: 'c', to: '10.2.0.2', service: 'icmp' }, s.snapshot());
    const r = s.sendTest({ from: 'c', to: '10.2.0.2', kind: 'icmp' });
    s.runTo(70000);
    const ping = typeof r !== 'string' && r.ok;
    if (after) assert.deepEqual([ping, now.verdict], [after === 'satisfied', after], `${name}: ${now.headline}`);
    else assert.equal(now.verdict, ping ? 'satisfied' : 'violated', `${name}: ${now.headline}`);
  }
});

test('a protocol break listens only at the interface of its transfer profile', () => {
  // (its settings say that no login answers at its management interface; not stated, that is undecided: management-access.test.mjs)
  const text = readFileSync(new URL('../examples/cross-domain.yaml', import.meta.url), 'utf8').replace(/^  - id: cdg\n/m, '$&    settings: {management: {ssh: false, https: false}}\n');
  const m = model(text);
  assert.ok(m.index.devices.get('cdg').settings, 'the settings are in the model');
  for (const [name, from, to, port, works] of [
    ['the profile’s own address', 'red-ws', '10.10.0.1', 443, true],
    ['the gateway’s other side', 'red-ws', '10.20.0.1', 443, false],
    ['the gateway’s other side, from there', 'black-web', '10.20.0.1', 443, false],
    ['its management address', 'mgmt-st', '10.99.0.1', 443, false],
    ['a port no profile has', 'mgmt-st', '10.99.0.1', 22, false],
  ]) {
    const c = checkCommunication(m, { from, to, service: 'tcp/' + port });
    const s = new Simulation(m);
    s.runTo(60000);
    const r = s.sendTest({ from, to, kind: 'tcp', port });
    s.runTo(80000);
    assert.equal(typeof r, 'object', `${name}: ${r}`);
    assert.deepEqual([r.ok, c.verdict], [works, works ? 'satisfied' : 'violated'], `${name}: ${r.result}; ${c.headline}`);
    if (!works) assert.match(r.result, /refused/, name);
    if (/other side/.test(name)) assert.match(c.headline, /^Reachable, but TCP 443 at cdg listens on red0 only/);
  }
});

test('a tunnel that the outer end opens comes in by a port forward of its outer packets: UDP by its port, GRE only by a row for every protocol, IPsec by that or by UDP 500 and 4500', () => {
  const SNAT = '{id: nat-1, nat-type: SNAT, s-host: home, d-host: ANY, translation-ip: wan, p-type: ANY, network-interface: lan}';
  const row = (what) => `{id: nat-2, nat-type: DNAT, s-host: ANY, d-host: ANY, nat-ip: 198.51.100.2, translation-ip: 192.168.1.10, network-interface: wan, ${what}}`;
  const udp = (port) => row(`nat-port: ${port}, translation-port: ${port}, p-type: UDP`);
  const rows = [{ 'p-type': 'IPV4', action: 'ACCEPT' }];
  let n = 0;
  for (const [p, nat, works] of [
    ['wireguard', udp(51820), true],
    ['wireguard', udp(51821), false],
    ['openvpn', udp(1194), true],
    ['gre', udp(47), false],
    ['gre', row('p-type: ANY'), true],
    ['ipsec', udp(500), false],
    ['ipsec', row('p-type: ANY'), true],
  ]) {
    const x = both(NATTED(p, { first: 's', rows, nat: `${SNAT}, ${nat}` }), 'srv', 'c:t');
    assert.deepEqual([x.ping, x.c.verdict], [works, works ? 'satisfied' : 'violated'], `${p}, ${nat}: ${x.sim}; ${x.c.headline}`);
    n++;
  }
  assert.equal(n, 7);
});

test('a router with a tunnel of its own takes nothing out of another tunnel’s packet that reaches its address', () => {
  // (r1's tunnel has r3 as its destination, but its other end is r2; r3 has a route to the inner destination)
  const text = (own) => `netatlas: 1
title: t
devices:
  - {id: h1, type: server, interfaces: [{id: e, ip: 10.1.0.9/24}], routes: [{prefix: 0.0.0.0/0, via: 10.1.0.1}]}
  - {id: r1, type: router, interfaces: [{id: l, ip: 10.1.0.1/24}, {id: w, ip: 198.51.100.1/24}], logical_interfaces: [{id: t, type: tunnel, ip: 10.250.0.1/30, source: w, destination: 198.51.100.3}], routes: [{prefix: 10.2.0.0/24, via: 10.250.0.2}]}
  - {id: r3, type: router, interfaces: [{id: w, ip: 198.51.100.3/24}], logical_interfaces: [{id: x, type: tunnel, ip: 10.251.0.1/30, source: w, destination: 198.51.100.4}], routes: [{prefix: 10.2.0.0/24, via: 198.51.100.2}, {prefix: 10.1.0.0/24, via: 198.51.100.1}]}
  - {id: r2, type: router, interfaces: [{id: w, ip: 198.51.100.2/24}, {id: l, ip: 10.2.0.1/24}], logical_interfaces: [{id: t, type: tunnel, ip: 10.250.0.2/30, source: w, destination: 198.51.100.1}], routes: [{prefix: 10.1.0.0/24, via: 198.51.100.1}]}
  - {id: r4, type: router, interfaces: [{id: w, ip: 198.51.100.4/24}], logical_interfaces: [{id: x, type: tunnel, ip: 10.251.0.2/30, source: w, destination: 198.51.100.3}]}
  - {id: sw, type: switch, interfaces: [{id: p1, vlans: 1}, {id: p2, vlans: 1}, {id: p3, vlans: 1}, {id: p4, vlans: 1}]}
  - {id: h2, type: server, interfaces: [{id: e, ip: 10.2.0.9/24}], routes: [{prefix: 0.0.0.0/0, via: 10.2.0.1}]}
links: [{id: a, a: "h1:e", b: "r1:l"}, {id: b, a: "r1:w", b: "sw:p1"}, {id: c, a: "r2:w", b: "sw:p2"}, {id: d, a: "r3:w", b: "sw:p3"}, {id: f, a: "r4:w", b: "sw:p4"}, {id: e, a: "r2:l", b: "h2:e"}]
relations: [{id: v, protocol: ipip, endpoints: ["r1:t", "r2:t"]}, {id: x, protocol: ${own}, endpoints: ["r3:x", "r4:x"]}]
`;
  for (const own of ['gre', 'ipip']) {
    const x = both(text(own), 'h1', 'h2');
    assert.deepEqual([x.ping, x.c.verdict], [false, 'violated'], `${own}: ${x.sim}; ${x.c.headline}`);
  }
});

test('one tunnel relation with a hub and two spokes: each spoke’s tunnel comes up, and the hub sends each its own traffic', () => {
  const text = (p) => `netatlas: 1
title: t
devices:
  - {id: s1, type: router, interfaces: [{id: e, ip: 198.51.100.11/24}, {id: l, ip: 10.1.0.1/24}], logical_interfaces: [{id: t, type: tunnel, ip: 10.250.0.11/24, source: e, destination: 198.51.100.1}], routes: [{prefix: 10.0.0.0/8, via: 10.250.0.1}]}
  - {id: s2, type: router, interfaces: [{id: e, ip: 198.51.100.12/24}, {id: l, ip: 10.2.0.1/24}], logical_interfaces: [{id: t, type: tunnel, ip: 10.250.0.12/24, source: e, destination: 198.51.100.1}], routes: [{prefix: 10.0.0.0/8, via: 10.250.0.1}]}
  - {id: hub, type: router, interfaces: [{id: e, ip: 198.51.100.1/24}, {id: l, ip: 10.0.0.1/24}], logical_interfaces: [{id: t1, type: tunnel, ip: 10.250.0.1/24, source: e, destination: 198.51.100.11}, {id: t2, type: tunnel, source: e, destination: 198.51.100.12}], routes: [{prefix: 10.1.0.0/24, interface: t1}, {prefix: 10.2.0.0/24, interface: t2}]}
  - {id: sw, type: switch, interfaces: [{id: p1, vlans: 1}, {id: p2, vlans: 1}, {id: p3, vlans: 1}]}
  - {id: h, type: server, interfaces: [{id: e, ip: 10.0.0.9/24}], routes: [{prefix: 0.0.0.0/0, via: 10.0.0.1}]}
  - {id: h1, type: server, interfaces: [{id: e, ip: 10.1.0.9/24}], routes: [{prefix: 0.0.0.0/0, via: 10.1.0.1}]}
  - {id: h2, type: server, interfaces: [{id: e, ip: 10.2.0.9/24}], routes: [{prefix: 0.0.0.0/0, via: 10.2.0.1}]}
links: [{id: a, a: "s1:e", b: "sw:p1"}, {id: b, a: "s2:e", b: "sw:p2"}, {id: c, a: "hub:e", b: "sw:p3"}, {id: d, a: "hub:l", b: "h:e"}, {id: e, a: "s1:l", b: "h1:e"}, {id: f, a: "s2:l", b: "h2:e"}]
relations: [{id: v, protocol: ${p}, endpoints: ["s1:t", "s2:t", "hub:t1", "hub:t2"]}]
`;
  for (const p of ['gre', 'wireguard', 'openvpn', 'l2tp', 'ipsec']) for (const [from, to] of [['h', 'h1'], ['h', 'h2'], ['h2', 'h'], ['h1', 'h2']]) {
    const x = both(text(p), from, to);
    assert.deepEqual([x.ping, x.c.verdict], [true, 'satisfied'], `${p}, ${from} to ${to}: ${x.sim}; ${x.c.headline}`);
  }
});

test('two clients behind one NAT with a tunnel each to one gateway: WireGuard, OpenVPN and L2TP answer the port each was heard from', () => {
  const client = (k) => `  - {id: c${k}, type: endpoint, interfaces: [{id: e, ip: 192.168.1.1${k}/24}], logical_interfaces: [{id: t, type: tunnel, ip: 10.250.0.1${k}/24, source: e, destination: 203.0.113.2}], routes: [{prefix: 0.0.0.0/0, via: 192.168.1.1}, {prefix: 10.20.0.0/24, interface: t}]}\n`;
  const text = (p) => `netatlas: 1
title: t
networks: [{id: home, cidr: 192.168.1.0/24}]
devices:
${client(1)}${client(2)}  - {id: sw, type: switch, interfaces: [{id: p1, vlans: 1}, {id: p2, vlans: 1}, {id: p3, vlans: 1}]}
  - {id: hr, type: router, services: {nat: {enabled: true}}, interfaces: [{id: wan, ip: 203.0.113.1/30}, {id: lan, ip: 192.168.1.1/24}], nat_rules: [{id: nat-1, nat-type: SNAT, s-host: home, d-host: ANY, translation-ip: wan, p-type: ANY, network-interface: lan}]}
  - {id: gw, type: router, interfaces: [{id: wan, ip: 203.0.113.2/30}, {id: lan, ip: 10.20.0.1/24}], logical_interfaces: [{id: t1, type: tunnel, source: wan, destination: 203.0.113.1}, {id: t2, type: tunnel, source: wan, destination: 203.0.113.1}], routes: [{prefix: 10.250.0.11/32, interface: t1}, {prefix: 10.250.0.12/32, interface: t2}]}
  - {id: srv, type: server, interfaces: [{id: e, ip: 10.20.0.10/24}], routes: [{prefix: 0.0.0.0/0, via: 10.20.0.1}]}
links: [{id: a, a: "c1:e", b: "sw:p1"}, {id: b, a: "c2:e", b: "sw:p2"}, {id: c, a: "hr:lan", b: "sw:p3"}, {id: d, a: "hr:wan", b: "gw:wan"}, {id: f, a: "gw:lan", b: "srv:e"}]
relations: [{id: v1, protocol: ${p}, endpoints: ["c1:t", "gw:t1"]}, {id: v2, protocol: ${p}, endpoints: ["c2:t", "gw:t2"]}]
`;
  for (const p of ['wireguard', 'openvpn', 'l2tp']) for (const [from, to] of [['c1', 'srv'], ['c2', 'srv'], ['srv', 'c1:t'], ['srv', 'c2:t']]) {
    const x = both(text(p), from, to);
    assert.deepEqual([x.ping, x.c.verdict], [true, 'satisfied'], `${p}, ${from} to ${to}: ${x.sim}; ${x.c.headline}`);
  }
});

test('an L2TP tunnel whose first handshake was lost, or whose far end restarted, is set up again: no HELLO keeps a session alive that the peer does not have', () => {
  const text = (dhcp) => `netatlas: 1
title: t
networks: [{id: home, cidr: 192.168.1.0/24}]
devices:
  - {id: c1, type: endpoint, interfaces: [{id: e, ${dhcp ? 'ipv4: dhcp' : 'ip: 192.168.1.11/24'}}], logical_interfaces: [{id: t, type: tunnel, ip: 10.250.0.11/24, source: e, destination: 192.168.1.1}], routes: [{prefix: 10.20.0.0/24, interface: t}]}
  - {id: gw, type: router, services: {dhcp: {scopes: [{network: home, range: 192.168.1.100-192.168.1.100, gateway: 192.168.1.1, dns: [192.168.1.1]}]}}, interfaces: [{id: wan, ip: 192.168.1.1/24}, {id: lan, ip: 10.20.0.1/24}], logical_interfaces: [{id: t1, type: tunnel, ip: 10.250.0.1/24, source: wan, destination: ${dhcp ? '192.168.1.100' : '192.168.1.11'}}]}
  - {id: srv, type: server, interfaces: [{id: e, ip: 10.20.0.10/24}], routes: [{prefix: 0.0.0.0/0, via: 10.20.0.1}]}
links: [{id: a, a: "c1:e", b: "gw:wan"}, {id: f, a: "gw:lan", b: "srv:e"}]
relations: [{id: v1, protocol: l2tp, endpoints: ["c1:t", "gw:t1"]}]
`;
  const ping = (s) => { const t = s.sendTest({ from: 'c1', to: 'srv', kind: 'icmp' }); s.runTo(s.now + 7000); return typeof t !== 'string' && t.ok; };
  // the client has no address yet when the simulation starts
  const late = new Simulation(model(text(true)));
  late.runTo(70000);
  assert.equal(ping(late), true, 'the DHCP client’s tunnel');
  const s = new Simulation(model(text(false)));
  s.runTo(60000);
  assert.equal(ping(s), true, 'before the restart');
  assert.equal(s.powerOff('gw'), true);
  s.runTo(100000);
  assert.equal(s.powerOn('gw'), true);
  s.runTo(400000);
  assert.equal(ping(s), true, 'after the restart');
});

/** two clients behind the NAT of hr, a tunnel each to gw; `hub`: one relation and one tunnel interface at gw for both; `nat`: false routes them */
const PEERS = (p, q = p, { hub = false, nat = true, second = '203.0.113.2' } = {}) => {
  const client = (k) => `  - {id: c${k}, type: endpoint, interfaces: [{id: e, ip: 192.168.1.1${k}/24}], logical_interfaces: [{id: t, type: tunnel, ip: 10.250.0.1${k}/24, source: e, destination: ${k === 2 ? second : '203.0.113.2'}}], routes: [{prefix: 0.0.0.0/0, via: 192.168.1.1}, {prefix: 10.20.0.0/24, interface: t}]}\n`;
  const at = (k) => (nat ? '203.0.113.1' : `192.168.1.1${k}`);
  return `netatlas: 1
title: t
networks: [{id: home, cidr: 192.168.1.0/24}]
devices:
${client(1)}${client(2)}  - {id: sw, type: switch, interfaces: [{id: p1, vlans: 1}, {id: p2, vlans: 1}, {id: p3, vlans: 1}]}
  - {id: hr, type: router, interfaces: [{id: wan, ip: 203.0.113.1/29}, {id: lan, ip: 192.168.1.1/24}]${nat ? ', services: {nat: {enabled: true}}, nat_rules: [{id: nat-1, nat-type: SNAT, s-host: home, d-host: ANY, translation-ip: wan, p-type: ANY, network-interface: lan}]' : ''}}
  - {id: gw, type: router, interfaces: [{id: wan, ip: [203.0.113.2/29, 203.0.113.3/29]}, {id: lan, ip: 10.20.0.1/24}], logical_interfaces: [{id: t1, type: tunnel, ip: 10.250.0.1/24, source: 203.0.113.2, destination: ${at(1)}}${hub ? '' : `, {id: t2, type: tunnel, source: ${second}, destination: ${at(2)}}`}], routes: [{prefix: 0.0.0.0/0, via: 203.0.113.1}, {prefix: 10.250.0.11/32, interface: t1}, {prefix: 10.250.0.12/32, interface: ${hub ? 't1' : 't2'}}]}
  - {id: srv, type: server, interfaces: [{id: e, ip: 10.20.0.10/24}], routes: [{prefix: 0.0.0.0/0, via: 10.20.0.1}]}
links: [{id: a, a: "c1:e", b: "sw:p1"}, {id: b, a: "c2:e", b: "sw:p2"}, {id: c, a: "hr:lan", b: "sw:p3"}, {id: d, a: "hr:wan", b: "gw:wan"}, {id: f, a: "gw:lan", b: "srv:e"}]
relations: ${hub ? `[{id: v, protocol: ${p}, endpoints: ["c1:t", "c2:t", "gw:t1"]}]` : `[{id: v1, protocol: ${p}, endpoints: ["c1:t", "gw:t1"]}, {id: v2, protocol: ${q}, endpoints: ["c2:t", "gw:t2"]}]`}
`;
};
/** which of the two clients' pings to srv are answered when both are sent in the same moment */
const together = (text) => {
  const s = new Simulation(model(text));
  s.runTo(120000);
  const sent = ['c1', 'c2'].map((from) => s.sendTest({ from, to: '10.20.0.10', kind: 'icmp' }));
  s.runTo(130000);
  return sent.map((r) => typeof r !== 'string' && r.ok);
};

test('two inside hosts with tunnels of different protocols without ports share no translation: GRE and ESP are told apart by their number', () => {
  const text = PEERS('gre', 'ipsec');
  assert.deepEqual(together(text), [true, true]);
  for (const [from, to] of [['c1', 'srv'], ['c2', 'srv'], ['srv', 'c1:t']]) {
    const x = both(text, from, to);
    assert.deepEqual([x.ping, x.c.verdict], [true, 'satisfied'], `${from} to ${to}: ${x.sim}; ${x.c.headline}`);
  }
});

test('two peers behind one NAT address with the same protocol without ports: which one gets the answers is not decided, and the check says why', () => {
  for (const p of ['gre', 'ipip']) {
    const text = PEERS(p);
    assert.notDeepEqual(together(text), [true, true], p);
    for (const from of ['c1', 'c2']) {
      const { c } = both(text, from, 'srv');
      assert.equal(c.verdict, 'indeterminate', `${p}, ${from}: ${c.headline}`);
      const said = JSON.stringify(c.layers);
      assert.match(said, /gw reaches both c1 and c2|gw reaches both c2 and c1/);
      assert.match(said, /has no ports by which hr could tell their tunnels apart/);
      assert.ok(c.remedies.some((r) => /an outside address each at hr/.test(r.text)), JSON.stringify(c.remedies));
    }
    // (an address of its own at the gateway, or none of them translated: nothing is shared)
    for (const o of [{ second: '203.0.113.3' }, { nat: false }]) {
      if (o.nat === false) o.second = '203.0.113.2';
      const free = PEERS(p, p, o);
      assert.deepEqual(together(free), [true, true], `${p} ${JSON.stringify(o)}`);
      for (const from of ['c1', 'c2']) assert.equal(both(free, from, 'srv').c.verdict, 'satisfied', `${p}, ${from}, ${JSON.stringify(o)}`);
    }
  }
  // IPsec goes in UDP 4500 there, whose ports tell the two apart
  assert.deepEqual(together(PEERS('ipsec')), [true, true]);
  for (const [from, to] of [['c1', 'srv'], ['c2', 'srv'], ['srv', 'c1:t'], ['srv', 'c2:t']]) {
    const x = both(PEERS('ipsec'), from, to);
    assert.deepEqual([x.ping, x.c.verdict], [true, 'satisfied'], `ipsec, ${from} to ${to}: ${x.sim}; ${x.c.headline}`);
  }
  // the other peer's tunnel is down: nobody is in the way
  const m = model(PEERS('gre'));
  assert.equal(pairWay(m, 'c1', '10.20.0.10').state, 'unsure');
  assert.equal(pairWay(m, 'c1', '10.20.0.10', { up: (d) => d !== 'c2' }).state, 'ok');
});

test('one tunnel destination for two peers of WireGuard, OpenVPN and L2TP, or of IPsec behind a NAT: the hub answers the one heard last, so neither is called reachable', () => {
  for (const [p, nat] of ['wireguard', 'openvpn', 'l2tp'].flatMap((p) => [[p, true], [p, false]]).concat([['ipsec', true]])) {
    const text = PEERS(p, p, { hub: true, nat });
    assert.notDeepEqual(together(text), [true, true], `${p} nat ${nat}`);
    for (const from of ['c1', 'c2']) {
      const { c } = both(text, from, 'srv');
      assert.equal(c.verdict, 'indeterminate', `${p}, ${from}, nat ${nat}: ${c.headline}`);
      assert.match(JSON.stringify(c.layers), /gw has one tunnel destination \(\S+\) for both c\d and c\d in v, and sends to the one it heard from last/);
      assert.ok(c.remedies.some((r) => /a tunnel relation each/.test(r.text)), JSON.stringify(c.remedies));
    }
    // a relation and an interface each: both work, together too
    assert.deepEqual(together(PEERS(p, p, { nat })), [true, true], `${p}, two interfaces, nat ${nat}`);
    assert.equal(both(PEERS(p, p, { nat }), 'c1', 'srv').c.verdict, 'satisfied');
  }
});

test('GRE over the IPsec of two peers behind one NAT: undecided where the hub has one IPsec destination for both, apart where each has its own', () => {
  const over = (hub) => {
    const pair = (id, ends) => `{id: ${id}, protocol: ipsec, endpoints: [${ends}]}, {id: g${id}, protocol: gre, endpoints: [${ends}], over: [${id}]}`;
    return PEERS('ipsec', 'ipsec', { hub }).replace(/relations: .*\n$/, `relations: [${hub ? pair('v', '"c1:t", "c2:t", "gw:t1"') : `${pair('v1', '"c1:t", "gw:t1"')}, ${pair('v2', '"c2:t", "gw:t2"')}`}]\n`);
  };
  assert.deepEqual([together(over(false)), together(over(true))], [[true, true], [true, false]]);
  for (const [hub, verdict] of [[false, 'satisfied'], [true, 'indeterminate']]) for (const [from, to] of [['c1', 'srv'], ['c2', 'srv'], ['srv', 'c1:t'], ['srv', 'c2:t']]) {
    const c = checkCommunication(model(over(hub)), { from, to, service: 'icmp' });
    assert.equal(c.verdict, verdict, `${from} to ${to}: ${c.headline}`);
    if (hub) assert.match(c.headline, /gw has one tunnel destination \(203\.0\.113\.1\) for both c\d and c\d in v/);
  }
});
