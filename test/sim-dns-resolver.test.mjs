// The resolver of a host (analysis/sim/netsvc.ts) goes through its DNS servers as glibc does with
// resolv.conf's timeout 5 / attempts 2: each server in turn, then a second round; a server that
// answers SERVFAIL hands over to the next one at once; only silence waits out the timeout.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { load, model } from './helpers.mjs';

const S = load('analysis/sim/simulation.js');

const NET = (servers, dns1) => `netatlas: 1
title: resolver
devices:
  - {id: pc, type: endpoint, dns_servers: [${servers}], interfaces: [{id: eth0, ip: 10.0.0.10/24}]}
  - {id: dns1, type: server, services: ${dns1}, interfaces: [{id: eth0, ip: 10.0.0.53/24}]}
  - {id: dns2, type: server, services: {dns: {zones: [{name: lan.example, records: [{name: www, type: A, value: 10.0.0.60}]}]}}, interfaces: [{id: eth0, ip: 10.0.0.54/24}]}
  - {id: sw, type: switch, interfaces: [{id: p1, vlans: 1}, {id: p2, vlans: 1}, {id: p3, vlans: 1}]}
links:
  - {id: a, a: "pc:eth0", b: "sw:p1"}
  - {id: b, a: "dns1:eth0", b: "sw:p2"}
  - {id: c, a: "dns2:eth0", b: "sw:p3"}
`;
const queries = (s, to) => s.events().filter((e) => e.kind === 'message' && e.device === 'pc' && e.what === 'Query' && e.detail.indexOf('to ' + to + ':53') >= 0);

test('a server that answers SERVFAIL hands over to the next server at once, without the 5 s timeout', () => {
  // dns1 has no zone for the name and no forwarder: SERVFAIL
  const s = new S.Simulation(model(NET('10.0.0.53, 10.0.0.54', '{dns: {zones: [{name: other.example, records: []}]}}')));
  s.runTo(3000);
  const t = s.sendTest({ from: 'pc', to: 'www.lan.example', kind: 'icmp' });
  s.runTo(s.now + 2000);
  assert.equal(queries(s, '10.0.0.53').length, 1);
  assert.equal(queries(s, '10.0.0.54').length, 1, 'the second server was asked within the first seconds');
  assert.match(t.resolved || '', /^www\.lan\.example = 10\.0\.0\.60/, t.result);
});

test('a silent server costs one timeout, then the next server is asked (not the same server again)', () => {
  const s = new S.Simulation(model(NET('10.0.0.99, 10.0.0.54', '{dns: {zones: [{name: other.example, records: []}]}}')));
  s.runTo(3000);
  const t0 = s.now;
  const t = s.sendTest({ from: 'pc', to: 'www.lan.example', kind: 'icmp' });
  s.runTo(t0 + 5600);
  assert.equal(queries(s, '10.0.0.99').length, 1, 'one query to the silent server in the first round');
  assert.equal(queries(s, '10.0.0.54').length, 1, 'the next server right after its 5 s');
  assert.match(t.resolved || '', /^www\.lan\.example = 10\.0\.0\.60/, t.result);
});

test('every server failing with SERVFAIL ends the resolution as SERVFAIL after two rounds, not as a timeout', () => {
  const s = new S.Simulation(model(NET('10.0.0.53', '{dns: {zones: [{name: other.example, records: []}]}}')));
  s.runTo(3000);
  const t = s.sendTest({ from: 'pc', to: 'www.lan.example', kind: 'icmp' });
  s.runTo(s.now + 2000);
  assert.equal(queries(s, '10.0.0.53').length, 2, 'two rounds');
  assert.match(t.result, /^DNS: 10\.0\.0\.53 could not resolve www\.lan\.example \(SERVFAIL\)$/);
});
