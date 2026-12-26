// Routing-protocol authentication (DECISIONS-DEVICE-SETTINGS.md, accepted 2026-12-22): OSPF, IS-IS and BGP (with GTSM)
// on the relation's endpoint parameters, VRRP on the interface's; the key a secret reference only. Both ends must
// agree (mode, key reference, key id) — analysis/routing.ts authRefusal, read by the static adjacencies
// (adjacencyRefusal) and the simulation's Hellos and OPENs alike; VRRP members that disagree elect their own masters,
// statically (trace.ts vipActives) and in the simulation. Pair tests: static and simulated verdicts agree.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { load, model, validate } from './helpers.mjs';

const S = load('analysis/sim/simulation.js');
const R = load('analysis/routing.js');
const T = load('analysis/trace.js');
const IP = load('model/ip.js');
const DC = load('analysis/device-config.js');

const PAIR = (proto, attrs, extra = {}) => `netatlas: 1
title: auth
devices:
  - id: r1
    type: router
    router_id: 10.255.0.1
    protocols: {${proto === 'isis' ? 'isis: {net: 49.0001.0000.0000.0001.00}' : proto === 'bgp' ? 'bgp: {asn: 65001}' : 'ospf: {}'}}
    interfaces: [{id: g0, ip: 10.0.12.1/30}, {id: lan, ip: 10.1.0.1/24}]
  - id: r2
    type: router
    router_id: 10.255.0.2
    protocols: {${proto === 'isis' ? 'isis: {net: 49.0001.0000.0000.0002.00}' : proto === 'bgp' ? 'bgp: {asn: 65002}' : 'ospf: {}'}}
    interfaces: [{id: g0, ip: 10.0.12.2/30}, {id: lan, ip: 10.2.0.1/24}]
links:
  - {id: l1, a: "r1:g0", b: "r2:g0"}
relations:
  - id: adj
    protocol: ${proto === 'bgp' ? 'ebgp' : proto}
    endpoints: ["r1:g0", "r2:g0"]
${attrs ? '    attrs:\n' + attrs : ''}${extra.more || ''}`;

const staticRefusal = (text, proto) => {
  const m = model(text);
  return R.adjacencyRefusal(m, m.relations[0], proto, 'r1', 'r2');
};
const up = (text, proto, t = 60000) => {
  const s = new S.Simulation(model(text));
  s.runTo(t);
  const row = s.status().find((r) => r.device === 'r1' && r.relation === 'adj');
  return { s, up: !!row && !!row.up };
};

const SAME = (keyA, keyB, modeA = 'md5', modeB = 'md5', id = '      auth-key-id: {r1: 1, r2: 1}\n') => `      auth: {r1: ${modeA}, r2: ${modeB}}\n      auth-key: {r1: "${keyA}", r2: "${keyB}"}\n${id}`;

for (const proto of ['ospf', 'isis', 'bgp']) {
  test(`${proto}: the same mode, key reference and key id on both ends — the adjacency forms, statically and in the simulation; another key, mode or id refuses it in both`, () => {
    const ok = PAIR(proto, SAME('vault:net/k1', 'vault:net/k1'));
    assert.deepEqual(validate.loadModel(ok).errors.map((e) => e.message), []);
    assert.equal(staticRefusal(ok, proto), '');
    assert.equal(up(ok, proto).up, true);
    for (const [bad, why] of [
      [SAME('vault:net/k1', 'vault:net/k2'), /uses the key vault:net\/k1, r2 vault:net\/k2/],
      [SAME('vault:net/k1', 'vault:net/k1', 'md5', proto === 'bgp' ? 'tcp-ao' : 'hmac-sha-256'), /authentication mismatch: md5 on r1, (tcp-ao|hmac-sha-256) on r2/],
      [SAME('vault:net/k1', 'vault:net/k1', 'md5', 'md5', '      auth-key-id: {r1: 1, r2: 2}\n'), /key ID 1 on r1, 2 on r2/],
    ]) {
      const text = PAIR(proto, bad);
      const why0 = staticRefusal(text, proto);
      assert.match(why0, why, proto);
      const r = up(text, proto);
      assert.equal(r.up, false, `${proto}: the simulation refuses it too (${why0})`);
      assert.ok(r.s.events().some((e) => /authentication mismatch/.test(e.detail || '')), 'said in the log');
    }
  });
}

test('BGP TTL security (GTSM) on one end only refuses the session (static and simulated); on both it forms', () => {
  const one = PAIR('bgp', '      ttl-security: {r1: 1}\n');
  assert.match(staticRefusal(one, 'bgp'), /TTL security \(GTSM\) on r1 only/);
  assert.equal(up(one, 'bgp').up, false);
  const both = PAIR('bgp', '      ttl-security: {r1: 1, r2: 1}\n');
  assert.equal(staticRefusal(both, 'bgp'), '');
  assert.equal(up(both, 'bgp').up, true);
});

test('a literal key is an error (never stored as a key); the export writes the references only', () => {
  const lit = PAIR('ospf', '      auth: {r1: md5, r2: md5}\n      auth-key: {r1: "S3cret", r2: "vault:net/k1"}\n');
  assert.ok(validate.loadModel(lit).errors.some((e) => /must be a secret reference/.test(e.message)), JSON.stringify(validate.loadModel(lit).errors.map((e) => e.message)));
  const ok = model(PAIR('ospf', SAME('vault:net/k1', 'vault:net/k1')));
  const y = JSON.stringify(DC.dcPlain(DC.buildDeviceConfig(ok, 'r1').config));
  assert.ok(/vault:net\/k1/.test(y) && /md5/.test(y), y.slice(0, 400));
});

const LAN = (auth1, auth2) => `netatlas: 1
title: vrrp
devices:
  - id: r1
    type: router
    protocols: {vrrp: {}}
    interfaces: [{id: lan, ip: 10.0.0.2/24, protocols: {vrrp: {group: 1, virtual_ip: 10.0.0.1, priority: 200${auth1}}}}]
  - id: r2
    type: router
    protocols: {vrrp: {}}
    interfaces: [{id: lan, ip: 10.0.0.3/24, protocols: {vrrp: {group: 1, virtual_ip: 10.0.0.1, priority: 100${auth2}}}}]
  - {id: sw, type: switch, interfaces: [{id: p1, vlans: 1}, {id: p2, vlans: 1}]}
links:
  - {id: l1, a: "r1:lan", b: "sw:p1"}
  - {id: l2, a: "r2:lan", b: "sw:p2"}
relations:
  - {id: fhrp, protocol: vrrp, endpoints: ["r1:lan", "r2:lan"]}
`;

test('VRRP: members with the same authentication elect one master; with another key each side is master — statically (vipActives) and in the simulation alike', () => {
  const vip = IP.parseAddress('10.0.0.1');
  const masters = (text) => {
    const s = new S.Simulation(model(text));
    s.runTo(20000);
    return s.status().filter((r) => /^group 1/.test(r.name) && r.state === 'Master').map((r) => r.device).sort();
  };
  for (const [a1, a2, want] of [
    [', auth: md5, auth-key: "vault:net/v"', ', auth: md5, auth-key: "vault:net/v"', ['r1']],
    [', auth: md5, auth-key: "vault:net/v"', ', auth: md5, auth-key: "vault:net/w"', ['r1', 'r2']],
    [', auth: md5, auth-key: "vault:net/v"', '', ['r1', 'r2']],
  ]) {
    const text = LAN(a1, a2);
    assert.deepEqual(validate.loadModel(text).errors.map((e) => e.message), []);
    const st = T.vipActives(model(text), vip, {}).map((g) => g.device).sort();
    assert.deepEqual(st, want, 'static');
    assert.deepEqual(masters(text), want, 'simulated');
  }
  const h = T.vipHolder(model(LAN(', auth: md5, auth-key: "vault:net/v"', '')), vip, {}, null);
  assert.match(h.note, /r2 is active too \(authentication mismatch/);
});
