// A made-up service relation (AAA clients, syslog senders) uses the transport its service listens on
// (analysis/sim/service-relations.ts, listeners.ts): TACACS+ is TCP 49, RADIUS UDP 1812, a syslog collector
// its own port and transport. The simulation and the static analysis name the same port.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { load, model, withClock } from './helpers.mjs';

const S = load('analysis/sim/simulation.js');

const NET = (service) => `netatlas: 1
devices:
  - id: srv
    type: server
    services:
      ${service}
    interfaces: [{id: eth0, ip: 10.0.0.1/24}]
  - id: gw
    type: router
    interfaces: [{id: eth0, ip: 10.0.0.2/24}]
links:
  - {id: l1, a: "gw:eth0", b: "srv:eth0"}
`;

const first = (yaml, what) => {
  const s = withClock(new S.Simulation(model(yaml)));
  s.runTo(130000);
  return { s, ev: s.events().find((e) => e.kind === 'message' && e.what === what) };
};

test('TACACS+ clients reach the server on TCP 49, where it listens; RADIUS stays UDP 1812', () => {
  const t = first(NET('aaa: {protocol: tacacs, secret: x, clients: [gw]}'), 'Access-Request');
  assert.ok(t.ev, 'the client sends its request');
  assert.match(t.ev.detail, /TCP 49\b/);
  assert.doesNotMatch(t.ev.detail, /UDP 1812/);
  assert.ok(t.s.status().some((x) => x.name === 'aaa-gw-srv: gw → srv' && x.state === 'Answered'));
  const r = first(NET('aaa: {protocol: radius, secret: x, clients: [gw]}'), 'Access-Request');
  assert.match(r.ev.detail, /UDP 1812/);
});

test('a syslog collector with its own port and transport is sent to there', () => {
  const t = first(NET('syslog: {port: 6514, transport: tcp, senders: [gw]}'), 'Syslog message');
  assert.ok(t.ev);
  assert.match(t.ev.detail, /TCP 6514\b/);
  const u = first(NET('syslog: {port: 5140, senders: [gw]}'), 'Syslog message');
  assert.match(u.ev.detail, /UDP 5140\b/);
  const d = first(NET('syslog: {senders: [gw]}'), 'Syslog message');
  assert.match(d.ev.detail, /UDP 514\b/);
});
