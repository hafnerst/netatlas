// The routing protocols against their current standards (TASK PROTO): what
// the static route computation (analysis/routing.ts) and the simulation
// (analysis/sim/proto-routing.ts) decide about the same protocol fact, and
// the route choice as real routers make it. Each test names the rule.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { load, validate } from './helpers.mjs';

const R = load('analysis/routing.js');
const S = load('analysis/sim/simulation.js');
const { parseAddress } = load('model/ip.js');

const pfx = (n) => `${[...n.bytes].join('.')}/${n.prefix}`;
const model = (text) => {
  const r = validate.loadModel(text);
  assert.deepEqual(r.errors.map((e) => e.message), []);
  return r.model;
};
const learned = (m, dev) => R.dynamicEntries(m, dev, '').map((e) => pfx(e.net)).sort();
const states = (s) => [...s.protocols.sessions.values()].map((x) => `${x.dev} ${x.state}`).sort();

/** r1 — r2 over one link, each with a LAN; `p1`, `p2` the devices' protocols, `attrs` the relation's. */
const PAIR = ({ p1, p2, proto, attrs = '' }) => `netatlas: 1
devices:
  - {id: r1, type: router, router_id: 1.1.1.1, interfaces: [{id: a, ip: 10.0.12.1/30}, {id: lan, ip: 10.1.0.1/24}], protocols: {${p1}}}
  - {id: r2, type: router, router_id: 2.2.2.2, interfaces: [{id: a, ip: 10.0.12.2/30}, {id: lan, ip: 10.2.0.1/24}], protocols: {${p2}}}
links:
  - {id: l12, a: "r1:a", b: "r2:a"}
relations:
  - {id: x12, protocol: ${proto}, endpoints: ["r1:a", "r2:a"], attrs: {${attrs}}}
`;

test('an adjacency the protocol refuses gives no routes in the static analysis either, with the reason (RFC 2328 §10.5, ISO 10589 §8.4, RFC 7868 §5.3.1, RFC 4271 §6.2)', () => {
  const cases = [
    ['OSPF area', PAIR({ p1: 'ospf: {}', p2: 'ospf: {}', proto: 'ospf', attrs: 'area: {r1: 0, r2: 1}' }), /OSPF area 0 on r1, 1 on r2/],
    ['OSPF hello', PAIR({ p1: 'ospf: {}', p2: 'ospf: {}', proto: 'ospf', attrs: 'hello: {r1: 10, r2: 5}' }), /OSPF hello interval 10 s on r1, 5 s on r2/],
    ['OSPF dead', PAIR({ p1: 'ospf: {}', p2: 'ospf: {}', proto: 'ospf', attrs: 'dead: {r1: 40, r2: 30}' }), /OSPF dead interval 40 s on r1, 30 s on r2/],
    ['IS-IS level 1 across areas', PAIR({ p1: 'isis: {net: 49.0001.0000.0000.0001.00, level: level-1}', p2: 'isis: {net: 49.0002.0000.0000.0002.00, level: level-1}', proto: 'isis' }), /level 1 only, and area 49\.000[12] there/],
    ['EIGRP AS', PAIR({ p1: 'eigrp: {asn: 10}', p2: 'eigrp: {asn: 20}', proto: 'eigrp' }), /EIGRP AS 10 on r1, AS 20 on r2/],
    ['BGP peer AS', PAIR({ p1: 'bgp: {asn: 1}', p2: 'bgp: {asn: 2}', proto: 'ebgp', attrs: 'peer-as: {r1: 5}' }), /r1 expects r2 in AS 5, but its OPEN says AS 2/],
  ];
  for (const [name, text, why] of cases) {
    const m = model(text);
    assert.deepEqual(learned(m, 'r1'), [], name);
    assert.deepEqual(learned(m, 'r2'), [], name);
    const miss = R.routingAdjacencies(m).missing;
    assert.ok(miss.some((x) => why.test(x.detail)), `${name}: ${JSON.stringify(miss)}`);
    assert.equal(R.lookup(m, 'r1', '', parseAddress('10.2.0.5')).kind, 'none', name);
  }
  // the same values on both ends (written differently): the adjacency forms
  const ok = model(PAIR({ p1: 'ospf: {}', p2: 'ospf: {}', proto: 'ospf', attrs: 'area: {r1: 0, r2: 0.0.0.0}, hello: {r1: 10, r2: 10s}' }));
  assert.deepEqual(learned(ok, 'r1'), ['10.2.0.0/24']);
  const eq = model(PAIR({ p1: 'eigrp: {asn: 10}', p2: 'eigrp: {asn: 10}', proto: 'eigrp' }));
  assert.deepEqual(learned(eq, 'r1'), ['10.2.0.0/24']);
});

test('EIGRP: a Hello of another AS is discarded — no neighbour in the simulation (RFC 7868 §5.3.1)', () => {
  const s = new S.Simulation(model(PAIR({ p1: 'eigrp: {asn: 10}', p2: 'eigrp: {asn: 20}', proto: 'eigrp' })));
  s.runTo(30000);
  assert.deepEqual(states(s), ['r1 Down', 'r2 Down']);
  assert.ok(s.events().some((e) => e.kind === 'drop' && e.protocol === 'eigrp' && /discards r2's Hello: AS 20 in its Hello, AS 10 here/.test(e.detail)));
  assert.equal(s.routeLookup('r1', '10.2.0.5').kind, 'none');
  // the same AS: neighbours, and the Hello says its AS
  const t = new S.Simulation(model(PAIR({ p1: 'eigrp: {asn: 10}', p2: 'eigrp: {asn: 10}', proto: 'eigrp' })));
  t.runTo(30000);
  assert.deepEqual(states(t), ['r1 Up', 'r2 Up']);
  assert.ok(t.events().some((e) => e.kind === 'message' && e.protocol === 'eigrp' && e.what === 'Hello' && /AS 10, hold/.test(e.detail)));
});
