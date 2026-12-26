// The Compare… sheet's rows (src/ui/compare-view.ts compareDevices): two devices' effective settings side by side, each with its
// origin; a setting one states and the other does not, two different values, one that applies to one class only; "not stated"
// is a state of its own and nothing is defaulted. (The DOM part is the self-test section compare-view.)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { load, validate } from './helpers.mjs';

const C = load('ui/compare-view.js');

const YAML = `netatlas: 1
title: compare
config_profiles:
  - {id: hardening, settings: {management: {telnet: false, ssh: true}, logging: {syslog_severity: informational}}}
devices:
  - id: r1
    type: router
    profiles: [hardening]
    settings: {management: {ssh_timeout: 30}, system: {contact: noc@example.net}}
    interfaces: [{id: e0, ip: 10.0.0.1/24}]
  - id: r2
    type: router
    settings: {management: {ssh: true, ssh_timeout: 60}}
    interfaces: [{id: e0, ip: 10.0.1.1/24}]
  - id: sw1
    type: switch
    interfaces: [{id: p1, vlans: 1}]
links:
  - {id: l1, a: "r1:e0", b: "sw1:p1"}
`;
const model = () => validate.loadModel(YAML).model;
const row = (rows, id) => rows.find((r) => r.def.id === id);

test('compare two routers: same value, different value, stated on one side only, with the origin of each', () => {
  const rows = C.compareDevices(model(), 'r1', 'r2');
  assert.equal(row(rows, 'management.ssh').status, 'same');
  assert.equal(row(rows, 'management.ssh_timeout').status, 'differs');
  assert.equal(row(rows, 'management.ssh_timeout').a, '30');
  assert.equal(row(rows, 'management.ssh_timeout').b, '60');
  assert.match(row(rows, 'management.ssh').aFrom, /profile hardening/);
  assert.match(row(rows, 'management.ssh').bFrom, /set on the device/);
  assert.equal(row(rows, 'management.telnet').status, 'only-a');
  assert.equal(row(rows, 'management.telnet').b, 'not stated');
  assert.equal(row(rows, 'system.contact').status, 'only-a');
  assert.equal(row(rows, 'management.http').status, 'neither');
});

test('a setting that applies to one device class only is marked, not compared', () => {
  const rows = C.compareDevices(model(), 'r1', 'sw1');
  const l2 = rows.find((r) => r.def.id.startsWith('l2.'));
  assert.ok(l2, 'a Layer 2 setting is in the list');
  assert.equal(l2.status, 'not-applicable');
  assert.equal(l2.a, 'does not apply');
});

test('the comparison is the same whichever way it is asked, and nothing is invented for a missing device', () => {
  const ab = C.compareDevices(model(), 'r1', 'r2');
  const ba = C.compareDevices(model(), 'r2', 'r1');
  assert.equal(ab.length, ba.length);
  for (const r of ab) {
    const o = row(ba, r.def.id);
    assert.equal(o.a, r.b);
    assert.equal(o.b, r.a);
  }
  assert.deepEqual(C.compareDevices(model(), 'r1', 'nope'), []);
});

test('every managed type is a device to compare and has its coverage; a Layer 3 setting says it does not apply to an IDS/IPS', () => {
  const { coverage, settingsClass } = load('model/settings-catalog.js');
  const types = ['vpn_gateway', 'load_balancer', 'ap', 'ids_ips', 'security_gateway'];
  const m = validate.loadModel(`netatlas: 1
devices:
  - {id: fw, type: firewall, settings: {management: {ssh: true}, security: {source_routing: false}}, interfaces: [{id: e0}]}
${types.map((t) => `  - {id: ${t}, type: ${t}, settings: {management: {ssh: true}}, interfaces: [{id: e0}]}`).join('\n')}
`).model;
  for (const t of types) {
    const d = m.index.devices.get(t);
    assert.ok(settingsClass(d), t);
    assert.equal(coverage(m, d).find((c) => c.category === 'management').stated, 1, t);
    const rows = C.compareDevices(m, 'fw', t);
    assert.equal(row(rows, 'management.ssh').status, 'same', t);
    assert.equal(row(rows, 'security.source_routing').status, t === 'vpn_gateway' || t === 'load_balancer' ? 'only-a' : 'not-applicable', t);
  }
});
