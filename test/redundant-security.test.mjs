// Derived instead of entered twice (NAT interfaces, service clients, removed keys, unreachable places): nothing is
// guessed. Each derivation is compared with a second, plain definition of it over many small models (fixed seed).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { load, validate } from './helpers.mjs';

const N = load('analysis/nat.js');
const W = load('model/nat-ways.js');
const C = load('analysis/service-clients.js');
const P = load('analysis/policy.js');
const { parseAddress } = load('model/ip.js');

/** A small fixed pseudo-random sequence (mulberry32). */
function rng(seed) {
  let a = seed;
  return (n) => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) % n;
  };
}
const num = (ip) => ip.split('.').reduce((x, b) => x * 256 + Number(b), 0);
const holds = (cidr, ip) => {
  const [a, l] = cidr.split('/');
  const size = 2 ** (32 - Number(l));
  return Math.floor(num(a) / size) === Math.floor(num(ip) / size);
};
const good = (yaml) => {
  const r = validate.loadModel(yaml);
  assert.deepEqual(r.errors.map((e) => `${e.path}: ${e.message}`), []);
  return r.model;
};

test('NAT: a row translates only at the one interface whose network holds its outside address (400 models, every pair of interfaces)', () => {
  const pick = rng(7);
  const POOL = ['198.51.100.1/24', '198.51.100.9/28', '198.51.100.200/25', '203.0.113.1/30', '203.0.113.6/30', '10.0.0.1/8', '10.1.0.1/16'];
  const OUT = ['198.51.100.5', '198.51.100.130', '203.0.113.2', '203.0.113.5', '10.1.2.3', '10.9.9.9', '192.0.2.1'];
  const seen = { one: 0, none: 0, several: 0 };
  for (let k = 0; k < 400; k++) {
    const ifs = ['a', 'b', 'c'].map((id) => ({ id, ips: Array.from(new Set(Array.from({ length: 1 + pick(2) }, () => POOL[pick(POOL.length)]))) }));
    const to = OUT[pick(OUT.length)];
    const m = validate.loadModel(`netatlas: 1
title: n
devices:
  - id: gw
    type: router
    services: {nat: {enabled: true}}
    interfaces: [${ifs.map((i) => `{id: ${i.id}, ip: [${i.ips.join(', ')}]}`).join(', ')}]
    logical_interfaces: [{id: lo, type: loopback, ip: ${to}/32}]
    nat_rules:
      - {id: nat-1, nat-type: SNAT, s-host: x, d-host: ANY, nat-ip: 192.168.1.10, translation-ip: ${to}, p-type: TCP, network-interface: a}
      - {id: nat-2, nat-type: DNAT, s-host: ANY, d-host: x, nat-ip: ${to}, translation-ip: 192.168.1.10, p-type: TCP, nat-port: 80, translation-port: 80}
`).model;
    const held = ifs.filter((i) => i.ips.some((x) => holds(x, to))).map((i) => i.id);
    seen[held.length === 1 ? 'one' : held.length ? 'several' : 'none']++;
    const nat = N.natOf(m, 'gw');
    for (const x of ['a', 'b', 'c', 'lo']) {
      const want = held.length === 1 && held[0] === x;
      assert.equal(!!N.dnatFor(nat, x, parseAddress(to), 'tcp', 80), want, `DNAT in ${x}: ${to} held by ${held}`);
      for (const y of ['a', 'b', 'c', 'lo']) assert.equal(!!N.snatFor(nat, y, x, parseAddress('192.168.1.10'), 'tcp'), want && y === 'a', `SNAT ${y} > ${x}: ${to} held by ${held}`);
    }
    // the export names the same interface, or none
    assert.deepEqual(W.natSides(m.devices[0], m.devices[0].natRules).outside, held.length === 1 ? held : []);
    assert.equal(N.natNotSimulated(nat).length, held.length === 1 ? 0 : 2);
  }
  assert.ok(seen.one > 50 && seen.none > 20 && seen.several > 50, JSON.stringify(seen));
});

const union = (devices, host) => good(`netatlas: 1
title: u
devices:
  - {id: r1, type: router, settings: {logging: {syslog_servers: ["${host}"]}}, interfaces: [{id: e0, ip: 10.0.0.1/24}]}
${devices.map((d) => `  - {${d}, type: server, services: {syslog: {}}}`).join('\n')}
`);
const clientsOf = (m, id) => C.serviceClients(m, id, 'syslog').map((c) => c.client);

test('a host is a device by its address, hostname or DNS name; never by its id or label, and never one of two', () => {
  const srv = 'id: srv, label: loghost, hostname: collector, dns_names: [{name: log.example.net, interfaces: [e0]}], interfaces: [{id: e0, ip: 10.0.0.9/24}]';
  for (const h of ['10.0.0.9', 'collector', 'COLLECTOR', 'log.example.net']) assert.deepEqual(clientsOf(union([srv], h), 'srv'), ['r1'], h);
  for (const h of ['srv', 'loghost', '10.0.0.90', 'example.net', 'x.log.example.net']) assert.deepEqual(clientsOf(union([srv], h), 'srv'), [], h);
  // a second device with the same name or address takes nothing over, and the first loses it: it can't be told
  for (const [h, twin] of [['collector', 'hostname: collector'], ['collector', 'dns_names: [{name: collector, interfaces: [e0]}], interfaces: [{id: e0, ip: 10.0.0.8/24}]'], ['10.0.0.9', 'interfaces: [{id: e0, ip: 10.0.0.9/24, vrf: blue}]']]) {
    const m = union([srv, `id: twin, ${twin}`], h);
    assert.deepEqual([clientsOf(m, 'srv'), clientsOf(m, 'twin')], [[], []], `${h} / ${twin}`);
  }
  // a device can't become the server by being CALLED like it
  const m = union([srv, 'id: collector, label: collector'], 'collector');
  assert.deepEqual([clientsOf(m, 'srv'), clientsOf(m, 'collector')], [['r1'], []]);
});

test('removed keys: one warning line that never repeats the value, whatever it is; the value has no effect', () => {
  const evil = '"x\\n\\u202Eerror: <img src=x onerror=alert(1)>"';
  for (const [svc, key, rest] of [['nat', 'inside', 'enabled: true, '], ['nat', 'outside', 'enabled: true, '], ['wireless_controller', 'aps', '']]) {
    const text = (v) => `netatlas: 1\ntitle: t\ndevices:\n  - {id: d, type: ${svc === 'nat' ? 'router' : 'server'}, services: {${svc}: {${rest}${v}}}}\n`;
    for (const v of [evil, `[${evil}]`, `{a: ${evil}}`, 'null', '[nope]']) {
      const r = validate.loadModel(text(`${key}: ${v}`));
      assert.deepEqual(r.errors.map((e) => e.message), [], `${key}: ${v}`);
      const w = r.warnings.filter((x) => x.code === 'removed-key');
      assert.equal(w.length, 1);
      assert.match(w[0].message, new RegExp(`^"${key}" is no longer used and is ignored: delete it \\([^\\n\\u202E<]*\\)$`));
      assert.ok(!r.warnings.some((x) => /onerror|\n|\u202E/.test(x.message + x.path)));
      assert.deepEqual(r.model.devices[0].appServices.get(svc).values, validate.loadModel(text('')).model.devices[0].appServices.get(svc).values);
    }
  }
});

test('rule-place-unreachable: a flagged row matches no packet between any two interfaces (600 models)', () => {
  const pick = rng(11);
  const IFS = ['a', 'b', 'c', 'd'];
  const PLACES = [...IFS, 'z1', 'z2', 'ANY'];
  let flagged = 0;
  let missed = 0;
  for (let k = 0; k < 600; k++) {
    const binds = Array.from(new Set(Array.from({ length: 1 + pick(2) }, () => PLACES[pick(6)]))).map((at) => `{at: ${at}, dir: ${['in', 'out', 'both'][pick(3)]}}`);
    const m = good(`netatlas: 1
title: p
devices:
  - id: fw
    type: firewall
    interfaces: [${IFS.map((i, n) => `{id: ${i}, ip: 10.0.${n}.1/24}`).join(', ')}]
    policy:
      enabled: true
      default_action: deny
      zones: [{name: z1, interfaces: [a, b]}, {name: z2, interfaces: [c]}]
      filter_groups: [{name: g, bind: [${binds.join(', ')}]}]
    communication_matrix:
      - {id: cm-1, s-host: ANY, s-ip: ANY, d-host: ANY, d-ip: ANY, s-port: ANY, d-port: ANY, p-type: TCP, dir: ${['UNI', 'BI'][pick(2)]}, action: ACCEPT, ingress: ${PLACES[pick(7)]}, egress: ${PLACES[pick(7)]}, filter-group: g}
`);
    const d = m.devices[0];
    const hit = IFS.some((i) => IFS.some((o) => {
      if (i === o) return false;
      const r = P.policyDecision(m, d, { src: parseAddress('10.0.0.9'), dst: parseAddress('10.0.1.9'), proto: 'tcp', sport: 40000, dport: 80, inIface: i, outIface: o });
      return !!r && r.ruleId === 'cm-1';
    }));
    const u = P.unreachablePlace(d, d.policy.rules[0]);
    if (u) flagged++;
    if (u) assert.ok(!hit, `flagged, but it matches: ${JSON.stringify(u)} ${binds}`);
    else if (!hit) missed++;
  }
  // (not flagged and yet never matching: the same interface as both ways, which this check does not claim)
  assert.ok(flagged > 50 && missed < 120, `${flagged} flagged, ${missed} not`);
});
