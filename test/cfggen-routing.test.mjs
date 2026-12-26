// CFGGEN-D, routing and first-hop redundancy: OSPF passive and reference bandwidth, a BGP peer named by its address,
// FHRP timers and tracked interfaces — each decided the same by the path trace and the simulation, and exported.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { load, model, validate } from './helpers.mjs';

const S = load('analysis/sim/simulation.js');
const T = load('analysis/trace.js');
const R = load('analysis/routing.js');
const DC = load('analysis/device-config.js');
const { parseAddress } = load('model/ip.js');
const { formatAddr, prefixText } = load('analysis/ipmath.js');

const plain = (m, id) => DC.dcPlain(DC.exportDevice(m, [], id).config);
const messages = (t, k) => validate.loadModel(t)[k].map((e) => `${e.path}: ${e.message}`);

// ------------------------------------------------------------ FHRP: track, timers

const HSRP = (x = {}) => `netatlas: 1
title: t
devices:
  - id: r1
    type: router
    protocols: {${x.p || 'hsrp'}: {}}
    interfaces:
      - {id: lan, ip: 10.0.0.2/24, protocols: {${x.p || 'hsrp'}: {group: 1, virtual_ip: 10.0.0.1, priority: 110, ${x.r1 || 'track: wan, track_decrement: 30'}}}}
      - {id: wan, ip: 192.0.2.1/30}
  - id: r2
    type: router
    protocols: {${x.p || 'hsrp'}: {}}
    interfaces: [{id: lan, ip: 10.0.0.3/24, protocols: {${x.p || 'hsrp'}: {group: 1, virtual_ip: 10.0.0.1, priority: 100}}}]
  - {id: isp, type: router, interfaces: [{id: a, ip: 192.0.2.2/30}]}
  - {id: sw, type: switch, interfaces: [{id: p1, vlans: 1}, {id: p2, vlans: 1}]}
links:
  - {id: l1, a: "r1:lan", b: "sw:p1"}
  - {id: l2, a: "r2:lan", b: "sw:p2"}
  - {id: up, a: "r1:wan", b: "isp:a"}
relations:
  - {id: fhrp, protocol: ${x.p || 'hsrp'}, endpoints: ["r1:lan", "r2:lan"], attrs: {preempt: ${x.preempt === undefined ? true : x.preempt}}}
`;
const holder = (m, wanUp) => {
  const h = T.vipHolder(m, parseAddress('10.0.0.1'), { up: (d, i) => wanUp || !(d === 'r1' && i === 'wan') }, null);
  return h.holder.device;
};
const states = (s) => Object.fromEntries(s.status().filter((r) => /^group 1/.test(r.name)).map((r) => [r.device, r.state]));

for (const [p, active] of [['hsrp', 'Active'], ['vrrp', 'Master']]) {
  for (const [name, x, after] of [
    ['a peer that preempts takes over', {}, 'r2'],
    ['nobody takes over without preempt', { preempt: false }, 'r1'],
    ['nobody takes over when the priority stays higher', { r1: 'track: wan, track_decrement: 5' }, 'r1'],
    ['the default decrement (10) makes it a tie, which the higher address wins', { r1: 'track: wan' }, p === 'hsrp' ? 'r2' : 'r1'],
  ]) {
    if (p === 'vrrp' && /default/.test(name)) continue; // VRRP: an equal priority never preempts (RFC 9568 §6.4.2)
    test(`${p}, the tracked interface goes down: ${name}, in the trace and in the simulation`, () => {
      const m = model(HSRP({ ...x, p }));
      assert.equal(holder(m, true), 'r1');
      assert.equal(holder(m, false), after);
      const s = new S.Simulation(m);
      s.runTo(60000);
      assert.equal(states(s).r1, active);
      assert.ok(s.fail('link:up'));
      s.runTo(s.now + 60000);
      assert.equal(states(s)[after], active, JSON.stringify(states(s)));
      assert.ok(s.restore('link:up'));
      s.runTo(s.now + 60000);
      if (x.preempt !== false) assert.equal(states(s).r1, active, 'and back');
    });
  }
}

test('FHRP: the timers written at the interface are the simulated ones', () => {
  const s = new S.Simulation(model(HSRP({ r1: 'hello: 1, hold: 3' }).replace('priority: 100}', 'priority: 100, hello: 1, hold: 3}')));
  s.runTo(60000);
  const t0 = s.now;
  s.powerOff('r1');
  s.runTo(t0 + 20000);
  const took = s.events().find((e) => e.t >= t0 && e.kind === 'state' && e.device === 'r2' && e.what === 'Active');
  assert.ok(took && took.t - t0 <= 4500, `after its hold time of 3 s (${took && took.t - t0} ms)`);
});

test('FHRP: the export holds timers, tracking and the preempt delay; wrong ones are errors', () => {
  const p = plain(model(HSRP({ r1: 'hello: 1, hold: 3, preempt_delay: 60, track: wan, track_decrement: 30' })), 'r1').interfaces.find((i) => i.id === 'lan').protocols.hsrp;
  assert.deepEqual(p, { group: 1, virtual_ip: '10.0.0.1', priority: 110, hello: 1, hold: 3, preempt_delay: 60, track: 'wan', track_decrement: 30, preempt: true });
  for (const [r1, re] of [['track: lan', /can't track itself/], ['track: nix', /has no interface "nix"/], ['hello: 3, hold: 3', /must be longer/], ['hold: 2', /3 s, its default/]]) assert.match(messages(HSRP({ r1 }), 'errors').join('\n'), re, r1);
  assert.match(messages(HSRP({ r1: 'track_decrement: 5' }), 'warnings').join('\n'), /nothing is tracked/);
});

// ------------------------------------------------------------ OSPF

const OSPF = (x = {}) => `netatlas: 1
title: o
devices:
  - id: a
    type: router
    protocols: {ospf: {router_id: 1.1.1.1${x.ref ? ', reference_bandwidth: ' + x.ref : ''}}}
    interfaces: [{id: e0, ip: 10.0.0.1/30${x.e0 ? `, protocols: {ospf: ${x.e0}}` : ''}}, {id: lan, ip: 10.1.0.1/24, protocols: {ospf: {area: 0, passive: true}}}]
  - id: b
    type: router
    protocols: {ospf: {router_id: 2.2.2.2}}
    interfaces: [{id: e0, ip: 10.0.0.2/30}]
  - {id: h, type: endpoint, interfaces: [{id: e, ip: 10.1.0.9/24}]}
links: [{id: l, a: "a:e0", b: "b:e0", speed: 10G}, {id: m, a: "a:lan", b: "h:e"}]
relations: [{id: adj, protocol: ospf, endpoints: ["a:e0", "b:e0"]${x.attrs ? ', attrs: ' + x.attrs : ''}}]
`;
const learned = (m) => R.ribOf(m, 'b', '').some((e) => e.kind === 'dynamic' && prefixText(e.net) === '10.1.0.0/24');

test('OSPF passive: a user network is announced; a passive interface forms no adjacency, in the trace and in the simulation', () => {
  for (const [e0, ok] of [['', true], ['{passive: false}', true], ['{passive: true}', false]]) {
    const m = model(OSPF({ e0 }));
    assert.equal(learned(m), ok, `static, ${e0}`);
    const s = new S.Simulation(m);
    s.runTo(120000);
    assert.equal(s.status().filter((r) => r.protocol === 'ospf').every((r) => r.up), ok, `simulated, ${e0}`);
  }
  assert.match(messages(OSPF({ e0: '{passive: true}' }), 'warnings').join('\n'), /forms no adjacency over it/);
});

test('OSPF: the reference bandwidth decides the cost; an area against the relation’s is an error; the export merges both', () => {
  assert.equal(R.defaultCost(model(OSPF()), 'ospf', 'a', 'e0'), 1);
  assert.equal(R.defaultCost(model(OSPF({ ref: 100000 })), 'ospf', 'a', 'e0'), 10);
  assert.match(messages(OSPF({ e0: '{area: 5}' }), 'errors').join('\n'), /in area 5 here and in area 0/);
  assert.deepEqual(messages(OSPF({ e0: '{area: 5}', attrs: '{area: 0.0.0.5}' }), 'errors'), []);
  const o = plain(model(OSPF({ ref: 100000, attrs: '{area: 0, cost: 7}' })), 'a').protocols.ospf;
  assert.deepEqual(o, { reference_bandwidth: 100000, router_id: '1.1.1.1', interfaces: [{ id: 'e0', area: 0, cost: 7 }, { id: 'lan', area: 0, passive: true }] });
});

// ------------------------------------------------------------ BGP

const BGP = (attrs) => `netatlas: 1
title: b
devices:
  - {id: a, type: router, protocols: {bgp: {asn: 65001}}, interfaces: [{id: e0, ip: 10.0.0.1/24}]}
  - {id: b, type: router, protocols: {bgp: {asn: 65001}}, interfaces: [{id: e0, ip: [10.0.0.2/24, 10.0.0.3/24]}, {id: lan, ip: 10.9.0.1/24}]}
links: [{id: l, a: "a:e0", b: "b:e0"}]
relations: [{id: s, protocol: bgp, endpoints: ["a:e0", "b:e0"]${attrs ? ', attrs: ' + attrs : ''}}]
`;
test('BGP: the peer address picks the session’s address in the trace, the simulation and the export', () => {
  const nb = (m) => plain(m, 'a').protocols.bgp.neighbors;
  const peerOf = (m) => {
    const s = new S.Simulation(m);
    s.runTo(60000);
    assert.ok(s.status().some((r) => r.protocol === 'bgp' && r.up));
    return new Set(s.events().filter((e) => e.kind === 'message' && e.device === 'a' && e.hdr && e.hdr.l4 && e.hdr.l4.proto === 'tcp').map((e) => e.hdr.l3[0].dst));
  };
  const plainM = model(BGP());
  assert.equal(nb(plainM)[0].address, '10.0.0.2');
  const m = model(BGP('{peer-address.a: 10.0.0.3, max-prefix.a: 100, next-hop-self.a: true}'));
  assert.deepEqual(nb(m), [{ address: '10.0.0.3', remote_as: 65001, source_interface: 'e0', 'max-prefix': 100, 'next-hop-self': true }]);
  assert.equal(formatAddr(R.ribOf(m, 'a', '').find((e) => prefixText(e.net) === '10.9.0.0/24').via), '10.0.0.3');
  assert.deepEqual([...peerOf(m)], ['10.0.0.3']);
  assert.ok(!DC.exportDevice(m, [], 'a').notRepresented.some((f) => /neighbors/.test(f.what)), 'nothing is ambiguous any more');
});

test('BGP: a peer address the neighbour does not have is a warning and the derived one counts', () => {
  const r = validate.loadModel(BGP('{peer-address.a: 10.0.0.77}'));
  assert.deepEqual(r.errors, []);
  assert.match(r.warnings.map((w) => w.message).join('\n'), /10\.0\.0\.77 is no address of b there/);
  assert.equal(plain(r.model, 'a').protocols.bgp.neighbors[0].address, '10.0.0.2');
});
