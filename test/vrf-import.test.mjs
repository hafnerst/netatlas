/**
 * Route targets within one device (a VRF has the routes of the VRFs whose export target it imports) and across devices
 * (nothing is carried: not decided). Each way is asked of the static check and of the simulation.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { load, model, rowPolicy } from './helpers.mjs';

const { checkCommunication } = load('analysis/communication.js');
const { ribOf, lookup } = load('analysis/routing.js');
const { parseAddress } = load('model/ip.js');
const { prefixText } = load('analysis/ipmath.js');
const { importedFromAway, importedHere, joinedNames } = load('model/vrf-targets.js');
const { onOffImpact } = load('analysis/onoff.js');
const C = load('analysis/checks.js');
const F = load('analysis/failure.js');
const { pairWay } = load('analysis/pair-way.js');
const { Simulation } = load('analysis/sim/simulation.js');

const RED = 'import: ["65000:1", "65000:2"], export: ["65000:1"]';
const BLUE = 'import: ["65000:1", "65000:2"], export: ["65000:2"]';
/** a in VRF red and b in VRF blue of r; behind c, which blue reaches by a static route, d. */
const net = ({ red = RED, blue = BLUE, rest = '', redPorts = '', routes = '', policy = '', c = '', more = '', links = '' } = {}) => `netatlas: 1
title: t
devices:
  - {id: a, type: server, interfaces: [{id: e0, ip: [10.0.1.10/24, "fd00:1::10/64"]}], routes: [{prefix: 0.0.0.0/0, via: 10.0.1.1}, {prefix: "::/0", via: "fd00:1::1"}]}
  - {id: b, type: server, interfaces: [{id: e0, ip: [10.0.2.10/24, "fd00:2::10/64"]}], routes: [{prefix: 0.0.0.0/0, via: 10.0.2.1}, {prefix: "::/0", via: "fd00:2::1"}]}
  - {id: d, type: server, interfaces: [{id: e0, ip: 10.0.3.10/24}], routes: [{prefix: 0.0.0.0/0, via: 10.0.3.1}]}
  - {id: c, type: router, interfaces: [{id: p1, ip: 10.0.9.2/24}, {id: p2, ip: 10.0.3.1/24}], routes: [{prefix: 0.0.0.0/0, via: 10.0.9.1}]${c}}
  - id: r
    type: router
    vrfs: [{name: red, ${red}}, {name: blue, ${blue}}${rest}]
    interfaces:
      - {id: p1, vrf: red, ip: [10.0.1.1/24, "fd00:1::1/64"]}
      - {id: p2, vrf: blue, ip: [10.0.2.1/24, "fd00:2::1/64"]}
      - {id: p3, vrf: blue, ip: 10.0.9.1/24}
${redPorts}    routes: [{prefix: 10.0.3.0/24, via: 10.0.9.2, vrf: blue}${routes}]
${policy}${more}links:
  - {id: la, a: "a:e0", b: "r:p1"}
  - {id: lb, a: "b:e0", b: "r:p2"}
  - {id: lc, a: "c:p1", b: "r:p3"}
  - {id: ld, a: "d:e0", b: "c:p2"}
${links}`;

const ask = (text, from, to, opts = {}) => {
  const m = model(text);
  const c = checkCommunication(m, { from, to, service: 'icmp', ...opts });
  const s = new Simulation(m);
  s.runTo(90000);
  const r = s.sendTest({ from, to: c.to && c.to.address ? c.to.address : to, kind: 'icmp' });
  s.runTo(100000);
  return { m, s, c, ping: typeof r !== 'string' && r.ok, sim: typeof r === 'string' ? r : r.result };
};
const agree = (x, works) => {
  assert.equal(x.ping, works, x.sim);
  assert.equal(x.c.verdict, works ? 'satisfied' : 'violated', x.c.headline);
};
const table = (m, vrf, dev = 'r') => ribOf(m, dev, vrf).filter((e) => e.leak).map((e) => `${prefixText(e.net)} ${e.kind} ${e.leak.vrf} ${e.leak.target}`);

test('two VRFs that import each other’s target reach each other, connected and static routes, both families', () => {
  for (const [from, to] of [['a', 'b'], ['b', 'a'], ['a', 'd'], ['d', 'a'], ['a', 'fd00:2::10'], ['b', 'fd00:1::10']]) agree(ask(net(), from, to), true);
  const x = ask(net(), 'a', 'd');
  const hop = x.c.trace.paths[0].hops.find((h) => h.device === 'r');
  assert.equal(hop.via.text, 'route of VRF blue, imported by target 65000:2: static route 10.0.3.0/24 via 10.0.9.2');
  assert.match(hop.via.route, /^route:r:/);
  assert.ok(x.s.engine.log.some((e) => /by a route of VRF blue \(imported by target 65000:2\)/.test(JSON.stringify(e))), 'the log names the VRF');
});

test('without a shared target, or with one direction only, no answer comes back', () => {
  agree(ask(net({ red: 'import: ["65000:1"], export: ["65000:1"]', blue: 'import: ["65000:2"], export: ["65000:2"]' }), 'a', 'b'), false);
  const one = net({ blue: 'import: ["65000:2"], export: ["65000:2"]' });
  const x = ask(one, 'a', 'b');
  agree(x, false);
  assert.equal(x.c.layers.find((l) => l.id === 'path').verdict, 'satisfied');
  assert.equal(x.c.layers.find((l) => l.id === 'return').verdict, 'violated');
  agree(ask(one, 'b', 'a'), false);
});

test('only a VRF’s own routes are exported: nothing is passed on through a third one', () => {
  const g = '      - {id: p4, vrf: green, ip: 10.0.4.1/24}\n';
  // green → blue → red: blue has green's routes, red only blue's
  const text = net({ blue: 'import: ["65000:1", "65000:3"], export: ["65000:2"]', rest: ', {name: green, import: ["65000:2"], export: ["65000:3"]}', redPorts: g, more: '  - {id: e, type: server, interfaces: [{id: e0, ip: 10.0.4.10/24}], routes: [{prefix: 0.0.0.0/0, via: 10.0.4.1}]}\n', links: '  - {id: le, a: "e:e0", b: "r:p4"}\n' });
  const m = model(text);
  assert.deepEqual(table(m, 'blue').map((t) => t.split(' ')[2]).filter((v, i, l) => l.indexOf(v) === i).sort(), ['green', 'red']);
  assert.ok(!table(m, 'red').some((t) => t.includes('green') || t.startsWith('10.0.4.')));
  agree(ask(text, 'b', 'e'), true);
  agree(ask(text, 'a', 'e'), false);
});

test('a VRF’s own connected and static routes win over an imported one of the same prefix; a longer imported prefix wins', () => {
  const via = (o, addr) => {
    const d = lookup(model(net(o)), 'r', 'red', parseAddress(addr));
    return [d.kind, d.entries.map((e) => (e.leak ? e.leak.vrf : 'own')).join()];
  };
  assert.deepEqual(via({}, '10.0.3.10'), ['forward', 'blue']);
  assert.deepEqual(via({ routes: ', {prefix: 10.0.3.0/24, via: 10.0.1.9, vrf: red}' }, '10.0.3.10'), ['forward', 'own']);
  assert.deepEqual(via({ routes: ', {prefix: 10.0.3.0/24, via: 10.0.1.9, distance: 20, vrf: red}' }, '10.0.3.10'), ['forward', 'own']);
  // (a floating route behind it)
  assert.deepEqual(via({ routes: ', {prefix: 10.0.3.0/24, via: 10.0.1.9, distance: 200, vrf: red}' }, '10.0.3.10'), ['forward', 'blue']);
  assert.deepEqual(via({ routes: ', {prefix: 10.0.0.0/16, blackhole: true, vrf: red}' }, '10.0.3.10'), ['forward', 'blue']);
  assert.deepEqual(via({ routes: ', {prefix: 10.0.3.128/25, blackhole: true, vrf: blue}' }, '10.0.3.200'), ['blackhole', 'blue']);
  // a next hop is found in the VRF the route comes from, also where the importing VRF has the same network
  const same = { redPorts: '      - {id: p4, vrf: red, ip: 10.0.9.1/24}\n' };
  const d = lookup(model(net(same)), 'r', 'red', parseAddress('10.0.3.10'));
  assert.deepEqual(d.hops.map((h) => h.iface), ['p3']);
});

test('of two VRFs that export one prefix, the better route is used, then the first VRF’s; never both', () => {
  const o = (dist) => ({ rest: ', {name: amber, import: [], export: ["65000:2"]}', redPorts: '      - {id: p4, vrf: amber, ip: 10.0.8.1/24}\n', routes: `, {prefix: 10.0.3.0/24, via: 10.0.8.2, distance: ${dist}, vrf: amber}` });
  const from = (dist) => lookup(model(net(o(dist))), 'r', 'red', parseAddress('10.0.3.10')).entries.map((e) => e.leak.vrf);
  assert.deepEqual(from(1), ['amber']);
  assert.deepEqual(from(5), ['blue']);
});

test('learned routes are imported, and go with the adjacency', () => {
  const ospf = net({ c: ', protocols: {ospf: {router_id: 10.0.9.2}}', more: '', policy: '    protocols: {ospf: {router_id: 10.0.9.1}}\n' }).replace('routes: [{prefix: 10.0.3.0/24, via: 10.0.9.2, vrf: blue}]', 'routes: []').replace(/\nlinks:/, '\nrelations: [{id: adj, protocol: ospf, endpoints: ["c:p1", "r:p3"]}]\nlinks:');
  const x = ask(ospf, 'a', 'd');
  assert.match(x.c.trace.paths[0].hops.find((h) => h.device === 'r').via.text, /^route of VRF blue, imported by target 65000:2: OSPF route 10\.0\.3\.0\/24 over adj/);
  agree(x, true);
  assert.equal(pairWay(x.m, 'a', 'd', { linkUp: (id) => id !== 'lc', up: (d, i) => !(d === 'r' && i === 'p3') && !(d === 'c' && i === 'p1') }).state, 'lost');
});

test('what the rules between the two interfaces refuse stays refused', () => {
  const fw = (action) => net({ policy: rowPolicy('deny', [{ 's-ip': '10.0.1.0/24', 'd-ip': '10.0.2.0/24', 'p-type': 'ICMP', ingress: 'p1', egress: 'p2', action }], ', stateful: true') });
  agree(ask(fw('ACCEPT'), 'a', 'b'), true);
  agree(ask(fw('DENY'), 'a', 'b'), false);
});

test('the device’s own address in the other VRF: platforms differ, so it is not decided', () => {
  const x = ask(net(), 'a', '10.0.2.1');
  assert.equal(x.c.verdict, 'indeterminate', x.c.headline);
  assert.match(x.c.headline + JSON.stringify(x.c.layers), /depends on the platform/);
  assert.equal(x.ping, false);
  // from its own VRF it answers as ever
  agree(ask(net(), 'b', '10.0.2.1'), true);
  // and what the device sends itself to a host goes in the VRF that has the host, not in the one that imports it
  agree(ask(net(), 'r', 'b'), true);
});

test('what the device sends itself goes in no VRF that only imported the route', () => {
  // blue has the way to d, and a longer black hole from green; red has blue's way, without the black hole
  const text = net({ blue: 'import: ["65000:3"], export: ["65000:2"]', rest: ', {name: green, export: ["65000:3"]}', redPorts: '      - {id: p4, vrf: green, ip: 10.0.4.1/24}\n', routes: ', {prefix: 10.0.3.0/25, blackhole: true, vrf: green}' });
  agree(ask(text, 'r', 'd'), false);
});

test('a route that is withdrawn in its VRF is withdrawn where it is imported', () => {
  const m = model(net());
  const off = onOffImpact(m, ['link:lc']);
  assert.ok(off.affected.some((p) => p.slice().sort().join() === 'a,d'), JSON.stringify(off.affected));
  assert.ok(off.pairs.lost > 0);
  const s = new Simulation(m);
  s.runTo(60000);
  s.fail('link:lc');
  s.runTo(70000);
  const d = lookup(m, 'r', 'red', parseAddress('10.0.3.10'), { up: (dev, i) => !(dev === 'r' && i === 'p3') });
  assert.deepEqual([d.kind, d.unusable.length], ['none', 1]);
  const r = s.sendTest({ from: 'a', to: '10.0.3.10', kind: 'icmp' });
  s.runTo(80000);
  assert.equal(typeof r !== 'string' && r.ok, false);
});

const PE = (n, vrf, target, more = '', imports = '["65000:1", "65000:2"]') => `  - id: pe${n}
    type: router
    vrfs: [{name: ${vrf}, import: ${imports}, export: ["${target}"]}]
    interfaces: [{id: core, ip: 10.9.0.${n}/24}, {id: lan, vrf: ${vrf}, ip: 10.0.${n}.1/24}]
${more}`;
const VPN = (o = {}) => `netatlas: 1
title: t
devices:
  - {id: h1, type: server, interfaces: [{id: e0, ip: 10.0.1.10/24}], routes: [{prefix: 0.0.0.0/0, via: 10.0.1.1}]}
  - {id: h2, type: server, interfaces: [{id: e0, ip: 10.0.2.10/24}], routes: [{prefix: 0.0.0.0/0, via: 10.0.2.1}]}
${PE(1, 'red', '65000:1', o.pe1, o.imports)}${PE(2, o.name || 'blue', '65000:2', o.pe2)}links: [{id: l1, a: "h1:e0", b: "pe1:lan"}, {id: l2, a: "h2:e0", b: "pe2:lan"}, {id: l0, a: "pe1:core", b: "pe2:core"}]
`;

test('across devices the targets leave it open: neither "no route" nor the way of a shorter route', () => {
  for (const name of ['blue', 'red']) {
    const m = model(VPN({ name }));
    const c = checkCommunication(m, { from: 'h1', to: 'h2', service: 'icmp' });
    assert.equal(c.verdict, 'indeterminate', c.headline);
    assert.match(JSON.stringify(c.layers), new RegExp(`imports the route target 65000:2, which pe2 exports from VRF ${name} with a route to 10\\.0\\.2\\.0/24, and the model carries no VPN routes between devices`));
    assert.equal(pairWay(m, 'h1', 'h2').state, 'unsure');
  }
  // a default route in the VRF would not be used for it
  assert.equal(checkCommunication(model(VPN({ pe1: '    routes: [{prefix: 0.0.0.0/0, via: 10.0.1.99, vrf: red}]\n' })), { from: 'h1', to: 'h2', service: 'icmp' }).verdict, 'indeterminate');
  // a route of its own that is as long is
  const own = checkCommunication(model(VPN({ pe1: '    routes: [{prefix: 10.0.2.0/24, blackhole: true, vrf: red}]\n' })), { from: 'h1', to: 'h2', service: 'icmp' });
  assert.equal(own.verdict, 'violated');
  // no shared target: no route, as before
  assert.equal(checkCommunication(model(VPN({ imports: '["65000:1"]' })), { from: 'h1', to: 'h2', service: 'icmp' }).verdict, 'violated');
});

test('a neighbour of a VRF that imports routes: whether they are passed on is not decided', () => {
  const text = net({ c: ', protocols: {ospf: {router_id: 10.0.9.2}}', policy: '    protocols: {ospf: {router_id: 10.0.9.1}}\n' }).replace('routes: [{prefix: 0.0.0.0/0, via: 10.0.9.1}]', 'routes: []').replace(/\nlinks:/, '\nrelations: [{id: adj, protocol: ospf, endpoints: ["c:p1", "r:p3"]}]\nlinks:');
  const c = checkCommunication(model(text), { from: 'd', to: 'a', service: 'icmp' });
  assert.equal(c.verdict, 'indeterminate', c.headline);
  assert.match(JSON.stringify(c.layers), /r imports a route to 10\.0\.1\.0\/24 from VRF red \(route target 65000:1\), and the model doesn’t say whether it passes imported routes on over OSPF/);
  // with a default route to that neighbour, the way is the same either way
  agree(ask(text.replace('{id: p2, ip: 10.0.3.1/24}], routes: []', '{id: p2, ip: 10.0.3.1/24}], routes: [{prefix: 0.0.0.0/0, via: 10.0.9.1}]'), 'd', 'a'), true);
});

test('256 VRFs that all share one target stay quick', () => {
  const n = 256;
  const ids = Array.from({ length: n }, (_, k) => k);
  const text = `netatlas: 1\ntitle: t\ndevices:\n  - id: r\n    type: router\n    vrfs: [${ids.map((k) => `{name: v${k}, import: ["1:1"], export: ["1:1"]}`).join(', ')}]\n    logical_interfaces: [${ids.map((k) => `{id: lo${k}, type: loopback, vrf: v${k}, ip: 10.${k}.0.1/24}`).join(', ')}]\n    routes: [${ids.map((k) => `{prefix: 10.${k}.9.0/24, via: 10.${k}.9.5, vrf: v${k}}`).join(', ')}]\n`;
  const m = model(text);
  assert.equal(importedHere(m, 'r', 'v0').length, n - 1);
  const t0 = performance.now();
  for (let k = 0; k < 20; k++) assert.equal(lookup(m, 'r', 'v0', parseAddress(`10.${k + 1}.9.7`)).kind, 'none');
  const ms = performance.now() - t0;
  assert.ok(ms < 2000, `20 lookups took ${ms.toFixed(0)} ms`);
});

// n VRFs in groups of 20 to a device; `targets(k)`: what VRF k imports and exports
const many = (n, targets) => `netatlas: 1\ntitle: t\ndevices:\n${Array.from({ length: n / 20 }, (_, d) => `  - {id: r${d}, type: router, vrfs: [${Array.from({ length: 20 }, (_, i) => `{name: v${d}x${i}, ${targets(d * 20 + i)}}`).join(', ')}], interfaces: [{id: p1}]}\n`).join('')}`;

test('10,000 VRFs that share one target: the check names the first ones and keeps no list of pairs', () => {
  const m = model(many(10000, () => 'import: ["1:1"], export: ["1:1"]'));
  const check = C.CHECKS.find((c) => c.id === 'vrf-targets-shared');
  const out = [];
  const t0 = performance.now();
  check.run(m, (f) => out.push(f.message));
  const ms = performance.now() - t0;
  assert.equal(out.length, 10000);
  assert.match(out[0], /^r0: VRF v0x0 has the routes of VRF v0x1, v0x10, v0x11, v0x12, v0x13 and others \(.*; it also imports a route target that VRF v100x0, v100x1, v100x10, v100x11, v100x12 and others exports on other devices/);
  assert.ok(ms < 3000, `the check took ${ms.toFixed(0)} ms`);
});

test('the names of a message are those of the full lists', () => {
  // (small random targets, against the lists the tables use)
  let seed = 7;
  const rnd = (n) => (seed = (seed * 48271) % 2147483647) % n;
  const some = () => `[${Array.from({ length: rnd(4) }, () => `"1:${rnd(6)}"`).join(', ')}]`;
  const text = `netatlas: 1\ntitle: t\ndevices:\n${Array.from({ length: 12 }, (_, d) => `  - {id: r${d}, type: router, vrfs: [${Array.from({ length: 12 }, (_, i) => `{name: v${i + (d % 3)}, import: ${some()}, export: ${some()}}`).join(', ')}], interfaces: [{id: p1}]}\n`).join('')}`;
  const m = model(text);
  let cut = 0;
  let joined = 0;
  for (const d of m.devices)
    for (const { name } of d.vrfs) {
      const here = importedHere(m, d.id, name).map((x) => x.vrf);
      const away = [...new Set(importedFromAway(m, d.id, name).map((x) => x.vrf))].filter((n) => n !== name && !here.includes(n)).sort();
      const j = joinedNames(m, d.id, name);
      assert.deepEqual(j.here, { names: here.slice(0, 5), more: here.length > 5 }, `${d.id} ${name}`);
      assert.deepEqual(j.oneWay, here.slice(0, 5).filter((n) => !importedHere(m, d.id, n).some((x) => x.vrf === name)), `${d.id} ${name}`);
      // (a name that is joined on the device too may be left out of a list that was cut, never one named that isn't there)
      assert.ok(j.away.names.every((n) => away.includes(n)), `${d.id} ${name}: ${j.away.names} of ${away}`);
      assert.equal(j.away.names.length > 0, away.length > 0, `${d.id} ${name}`);
      cut += here.length > 5 ? 1 : 0;
      joined += here.length || away.length ? 1 : 0;
    }
  assert.ok(cut > 10 && joined > 50, `${cut} cut, ${joined} joined`);
});

test('the weak spots of routers with 200 VRFs that share a target stay quick', () => {
  const n = 200;
  const hops = 4;
  const net = (rt) => `netatlas: 1\ntitle: t\ndevices:\n${Array.from({ length: hops }, (_, h) => `  - id: r${h}\n    type: router\n    vrfs: [${Array.from({ length: n }, (_, i) => `{name: v${i}${rt}}`).join(', ')}]\n    interfaces: [{id: a, vrf: v0, ip: 10.1.${h}.1/24}, {id: b, vrf: v0, ip: 10.1.${h + 1}.2/24}]\n    logical_interfaces: [${Array.from({ length: n - 1 }, (_, i) => `{id: lo${i}, vrf: v${i + 1}, type: loopback, ip: 172.${16 + h}.${i}.1/32}`).join(', ')}]\n    routes: [{prefix: 0.0.0.0/0, via: 10.1.${h + 1}.1, vrf: v0}, {prefix: 10.1.0.0/24, via: 10.1.${h}.2, vrf: v0}]\n`).join('')}  - {id: h1, type: server, interfaces: [{id: e, ip: 10.1.0.2/24}], routes: [{prefix: 0.0.0.0/0, via: 10.1.0.1}]}\n  - {id: h2, type: server, interfaces: [{id: e, ip: 10.1.${hops}.1/24}], routes: [{prefix: 0.0.0.0/0, via: 10.1.${hops}.2}]}\nlinks:\n  - {id: l0, a: "h1:e", b: "r0:a"}\n${Array.from({ length: hops - 1 }, (_, h) => `  - {id: l${h + 1}, a: "r${h}:b", b: "r${h + 1}:a"}\n`).join('')}  - {id: lz, a: "r${hops - 1}:b", b: "h2:e"}\n`;
  const shared = model(net(', import: ["1:1"], export: ["1:1"]'));
  const t0 = performance.now();
  assert.ok(F.singlePointsOfFailure(shared).length > 0);
  const ms = performance.now() - t0;
  assert.ok(ms < 5000, `the weak spots took ${ms.toFixed(0)} ms`);
});
