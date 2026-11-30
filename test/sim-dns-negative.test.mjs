// Negative caching of the resolver (RFC 2308, analysis/sim/netsvc.ts): NXDOMAIN and "no record of this type"
// are cached for the zone's TTL (its SOA minimum, here record_ttl); within it no server is asked again.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { load, model } from './helpers.mjs';

const S = load('analysis/sim/simulation.js');
const NET = `netatlas: 1
devices:
  - {id: pc, type: endpoint, dns_servers: [10.0.0.53], interfaces: [{id: eth0, ip: 10.0.0.10/24}]}
  - id: dns1
    type: server
    services: {dns: {zones: [{name: lan.example, records: [{name: www, type: A, value: 10.0.0.60}], simulation: {record_ttl: 30}}]}}
    interfaces: [{id: eth0, ip: 10.0.0.53/24}]
  - {id: sw, type: switch, interfaces: [{id: p1, vlans: 1}, {id: p2, vlans: 1}]}
links:
  - {id: a, a: "pc:eth0", b: "sw:p1"}
  - {id: b, a: "dns1:eth0", b: "sw:p2"}
`;
const queries = (s) => s.events().filter((e) => e.kind === 'message' && e.device === 'pc' && e.what === 'Query').length;

test('NXDOMAIN is cached for the zone TTL: no second query within it, one after it', () => {
  const s = new S.Simulation(model(NET));
  s.runTo(3000);
  const one = s.sendTest({ from: 'pc', to: 'nope.lan.example', kind: 'icmp' });
  s.runTo(s.now + 2000);
  assert.match(one.result, /does not exist \(NXDOMAIN from 10\.0\.0\.53\)/);
  assert.equal(queries(s), 1);
  const two = s.sendTest({ from: 'pc', to: 'nope.lan.example', kind: 'icmp' });
  s.runTo(s.now + 2000);
  assert.match(two.result, /does not exist \(NXDOMAIN, cached from 10\.0\.0\.53\)/);
  assert.equal(queries(s), 1, 'answered from the negative cache');
  assert.ok(s.dnsCache('pc').some((r) => r.name === 'nope.lan.example' && /NXDOMAIN \(negative\)/.test(r.value)));
  s.runTo(s.now + 31000);
  s.sendTest({ from: 'pc', to: 'nope.lan.example', kind: 'icmp' });
  s.runTo(s.now + 2000);
  assert.equal(queries(s), 2, 'asked again once the TTL has passed');
});

test('a name without a record of the type (AAAA for an A-only name) is cached as no data', () => {
  const s = new S.Simulation(model(NET));
  s.runTo(3000);
  const ask = () => s.netsvc.resolve('pc', 'www.lan.example', 'AAAA', (r) => (last = r));
  let last;
  ask();
  s.runTo(s.now + 2000);
  assert.ok(last.error);
  const q = queries(s);
  assert.equal(q, 1);
  ask();
  assert.match(last.error, /has no AAAA record \(cached from 10\.0\.0\.53\)/);
  assert.equal(queries(s), q, 'no second AAAA query');
  assert.ok(s.dnsCache('pc').some((r) => r.type === 'AAAA' && /no record \(negative\)/.test(r.value)));
});
