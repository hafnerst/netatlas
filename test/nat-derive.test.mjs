// NAT interfaces are worked out from the rows: SNAT translates on the way out of the interface whose network holds
// translation-ip; DNAT matches what comes in through the interface whose network holds nat-ip; none or several such
// interfaces is a gap, never a guess. The simulation and Trace path read the same derivation.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { load, validate } from './helpers.mjs';

const S = load('analysis/sim/simulation.js');
const T = load('analysis/trace.js');

const SNAT = 'nat-1, nat-type: SNAT, s-host: lan-net, d-host: ANY, translation-ip: 203.0.113.1, p-type: "TCP,UDP", network-interface: lan';
const DNAT = 'nat-2, nat-type: DNAT, s-host: ANY, d-host: pc, nat-ip: 203.0.113.1, translation-ip: 192.168.1.10, p-type: TCP, nat-port: 8443, translation-port: 443';

const NET = ({ rows = [SNAT, DNAT], wan = '203.0.113.1/24', dmz = '198.51.100.1/24' } = {}) => `netatlas: 1
title: nat
devices:
  - {id: pc, type: server, simulation: {listening: "tcp/443"}, interfaces: [{id: eth0, ip: 192.168.1.10/24}], routes: [{prefix: 0.0.0.0/0, via: 192.168.1.1}]}
  - id: gw
    type: router
    services: {nat: {enabled: true}}
    interfaces: [{id: lan, ip: 192.168.1.1/24}, {id: wan, ip: ${wan.startsWith('[') ? wan : `"${wan}"`}}, {id: dmz, ip: ${dmz}}]
    nat_rules:
${rows.map((r) => `      - {id: ${r}}`).join('\n')}
  - {id: inet, type: server, simulation: {listening: "tcp/443, udp/53"}, interfaces: [{id: eth0, ip: 203.0.113.50/24}]}
  - {id: web, type: server, simulation: {listening: "tcp/443"}, interfaces: [{id: eth0, ip: 198.51.100.50/24}], routes: [{prefix: 0.0.0.0/0, via: 198.51.100.1}]}
links:
  - {id: l1, a: "pc:eth0", b: "gw:lan"}
  - {id: l2, a: "gw:wan", b: "inet:eth0"}
  - {id: l3, a: "gw:dmz", b: "web:eth0"}
networks:
  - {id: lan-net, cidr: 192.168.1.0/24}
`;

const model = (opts) => {
  const r = validate.loadModel(NET(opts));
  assert.deepEqual(r.errors.map((e) => e.message), []);
  return r.model;
};

/** Sends one test and returns the simulation, the test and the NAT router's event kinds. */
function send(m, from, to, port, kind = 'tcp') {
  const s = new S.Simulation(m);
  s.runTo(3000);
  const t = s.sendTest({ from, to, kind, port });
  s.runTo(s.now + 6000);
  const gw = s.events().filter((e) => e.device === 'gw');
  return { s, t, gw, what: (w) => gw.filter((e) => e.what === w) };
}
const patNotes = (m, from, to, service) => T.tracePath(m, { from, to, service }).paths[0].hops.flatMap((h) => h.notes).filter((n) => /^(PAT|SNAT):/.test(n));
// (a port forward is a hop of the path itself: the walk goes on to the inside address)
const dnatLegs = (m, from, to, service) => T.tracePath(m, { from, to, service }).paths[0].hops.flatMap((h) => h.notes).filter((n) => /^DNAT/.test(n));

test('SNAT: translated out of the interface whose network holds translation-ip, and no other (static = simulated)', () => {
  const m = model();
  const out = send(m, 'pc', '203.0.113.50', 443);
  assert.equal(out.t.ok, true, out.t.result);
  assert.ok(out.what('PAT').length >= 1);
  assert.ok(patNotes(m, 'pc', '203.0.113.50', 'tcp/443').length >= 1);
  const side = send(m, 'pc', '198.51.100.50', 443);
  assert.equal(side.t.ok, true, side.t.result);
  assert.equal(side.what('PAT').length, 0, 'the dmz does not hold translation-ip');
  assert.deepEqual(patNotes(m, 'pc', '198.51.100.50', 'tcp/443'), []);
});

test('SNAT: a secondary address of the way out holds translation-ip', () => {
  const m = model({ wan: '[203.0.113.1/24, 192.0.2.1/24]', rows: [SNAT.replace('translation-ip: 203.0.113.1', 'translation-ip: 192.0.2.9')] });
  const out = send(m, 'pc', '203.0.113.50', 443);
  assert.ok(out.what('PAT').some((e) => /→ 192\.0\.2\.9/.test(e.detail)), out.gw.map((e) => `${e.what} ${e.detail}`).join('\n'));
  assert.ok(patNotes(m, 'pc', '203.0.113.50', 'tcp/443').some((n) => /192\.0\.2\.9/.test(n)));
});

for (const [name, opts] of [
  ['translation-ip in no interface network', { rows: [SNAT.replace('translation-ip: 203.0.113.1', 'translation-ip: 192.0.2.9')] }],
  ['translation-ip in the networks of two interfaces', { dmz: '203.0.113.2/24' }],
]) {
  test(`SNAT gap: ${name} — not simulated, said so, not noted by Trace path`, () => {
    const m = model(opts);
    const out = send(m, 'pc', '203.0.113.50', 443);
    assert.equal(out.what('PAT').length, 0);
    assert.ok(out.what('NAT not simulated').some((e) => /nat-1: .*translation-ip/.test(e.detail)), out.gw.map((e) => `${e.what} ${e.detail}`).join('\n'));
    assert.deepEqual(patNotes(m, 'pc', '203.0.113.50', 'tcp/443'), []);
  });
}

test('DNAT: matches what comes in through the interface whose network holds nat-ip, and nothing else (static = simulated); network-interface is optional', () => {
  for (const rows of [[SNAT, DNAT], [SNAT, `${DNAT}, network-interface: lan`]]) {
    const m = model({ rows });
    const fromWan = send(m, 'inet', '203.0.113.1', 8443);
    assert.equal(fromWan.t.ok, true, fromWan.t.result);
    assert.ok(fromWan.what('DNAT').length >= 1);
    assert.equal(dnatLegs(m, 'inet', '203.0.113.1', 'tcp/8443').length, 1);
    const fromDmz = send(m, 'web', '203.0.113.1', 8443);
    assert.equal(fromDmz.what('DNAT').length, 0, 'came in through dmz');
    assert.deepEqual(dnatLegs(m, 'web', '203.0.113.1', 'tcp/8443'), []);
  }
});

test('DNAT gap: nat-ip in the networks of two interfaces — no forwarding, said so', () => {
  const m = model({ dmz: '203.0.113.2/24', rows: [DNAT] });
  const out = send(m, 'inet', '203.0.113.1', 8443);
  assert.equal(out.what('DNAT').length, 0);
  assert.ok(out.what('NAT not simulated').some((e) => /nat-2: .*nat-ip/.test(e.detail)), out.gw.map((e) => `${e.what} ${e.detail}`).join('\n'));
  assert.deepEqual(dnatLegs(m, 'inet', '203.0.113.1', 'tcp/8443'), []);
});

test('p-type TCP,UDP translates both protocols; UDP,TCP is the same; one protocol alone translates only that one', () => {
  for (const p of ['"TCP,UDP"', '"UDP,TCP"']) {
    const m = model({ rows: [SNAT.replace('"TCP,UDP"', p)] });
    for (const [kind, port] of [['tcp', 443], ['udp', 53]]) {
      const out = send(m, 'pc', '203.0.113.50', port, kind);
      assert.equal(out.t.ok, true, `${p} ${kind}: ${out.t.result}`);
      assert.ok(out.what('PAT').length >= 1, `${p} ${kind}`);
      assert.ok(patNotes(m, 'pc', '203.0.113.50', `${kind}/${port}`).length >= 1, `${p} ${kind}: Trace path`);
    }
  }
  const tcpOnly = model({ rows: [SNAT.replace('"TCP,UDP"', 'TCP')] });
  assert.equal(send(tcpOnly, 'pc', '203.0.113.50', 53, 'udp').what('PAT').length, 0);
  assert.deepEqual(patNotes(tcpOnly, 'pc', '203.0.113.50', 'udp/53'), []);
});
