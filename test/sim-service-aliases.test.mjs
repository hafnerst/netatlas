// A protocol written as an alias of a service profile uses its own transport: ipfix is UDP 4739 (RFC 7011),
// netflow UDP 2055; tacacs is TCP 49 (RFC 8907), radius UDP 1812.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { load, model } from './helpers.mjs';

const S = load('analysis/sim/simulation.js');
const NET = (proto) => `netatlas: 1
devices:
  - {id: a, type: server, interfaces: [{id: eth0, ip: 10.0.0.1/24}]}
  - {id: b, type: server, interfaces: [{id: eth0, ip: 10.0.0.2/24}]}
links:
  - {id: l, a: "a:eth0", b: "b:eth0"}
relations:
  - {id: r, protocol: ${proto}, endpoints: ["a", "b"]}
`;
const detail = (proto, what) => {
  const s = new S.Simulation(model(NET(proto)));
  s.runTo(130000);
  return (s.events().find((e) => e.kind === 'message' && e.what === what) || { detail: '' }).detail;
};

test('ipfix goes to UDP 4739, sflow to UDP 6343, netflow to UDP 2055', () => {
  assert.match(detail('sflow', 'Flow export'), /UDP 6343/);
  assert.match(detail('ipfix', 'Flow export'), /UDP 4739/);
  assert.match(detail('netflow', 'Flow export'), /UDP 2055/);
});

test('tacacs goes to TCP 49, radius to UDP 1812', () => {
  assert.match(detail('tacacs', 'Access-Request'), /TCP 49\b/);
  assert.match(detail('radius', 'Access-Request'), /UDP 1812/);
});
