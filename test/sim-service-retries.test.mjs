// Retransmission of the request/answer services (analysis/sim/proto-other.ts): an SNMP manager sends a
// GetRequest again after each timeout (net-snmp: 5 retries, 1 s) before the agent is "not responding";
// a RADIUS client sends an Access-Request again after 2 s, then 4 s (RFC 5080 §2.2.1), three requests in all.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { load, model } from './helpers.mjs';

const S = load('analysis/sim/simulation.js');
const NET = (service, clientsKey) => `netatlas: 1
devices:
  - id: srv
    type: server
    services:
      ${service}
    interfaces: [{id: eth0, ip: 10.0.0.1/24}]
  - {id: t, type: server, interfaces: [{id: eth0, ip: 10.0.0.2/24}]}
links:
  - {id: a, a: "srv:eth0", b: "t:eth0"}
`;
const times = (s, dev, what) => s.events().filter((e) => e.kind === 'message' && e.device === dev && e.what === what).map((e) => e.t);

const state = (s, dev, re) => (s.status().find((x) => x.device === dev && re.test(x.name)) || {}).state;

test('SNMP: five retries a timeout apart, then not responding (not after the first timeout)', () => {
  const s = new S.Simulation(model(NET('monitoring: {targets: [t]}')));
  s.runTo(5000);
  s.powerOff('t');
  s.runTo(70000);
  const first = times(s, 'srv', 'GetRequest').filter((t) => t > 5000)[0];
  assert.ok(first !== undefined, 'the manager polls again');
  const sent = times(s, 'srv', 'GetRequest').filter((t) => t > 5000).slice(0, 6);
  assert.deepEqual(sent.map((t) => Math.round((t - first) / 1000)), [0, 1, 2, 3, 4, 5]);
  assert.equal(state(s, 'srv', /snmp/), 'Not responding');
});


test('SNMP: an agent that answers is polled once per interval, no retries', () => {
  const s = new S.Simulation(model(NET('monitoring: {targets: [t]}')));
  s.runTo(30000);
  assert.equal(times(s, 'srv', 'GetRequest').length, 1);
});

test('RADIUS: an unanswered Access-Request is sent again after 2 s and 4 s (three in all), then given up', () => {
  const s = new S.Simulation(model(NET('aaa: {protocol: radius, secret: x, clients: [t]}')));
  s.runTo(5000);
  s.powerOff('srv');
  s.runTo(80000);
  const sent = times(s, 't', 'Access-Request').filter((t) => t > 5000);
  const first = sent[0];
  assert.deepEqual(sent.slice(0, 3).map((t) => Math.round((t - first) / 1000)), [0, 2, 6]);
  assert.ok(s.events().some((e) => e.device === 't' && e.what === 'no answer' && /3 Access-Requests/.test(e.detail)));
});

test('RADIUS: an answered request is not repeated', () => {
  const s = new S.Simulation(model(NET('aaa: {protocol: radius, secret: x, clients: [t]}')));
  s.runTo(30000);
  assert.equal(times(s, 't', 'Access-Request').length, 1);
});
