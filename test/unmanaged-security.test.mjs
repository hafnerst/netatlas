// What an unmanaged switch undoes of the ports around it: unmanaged-vlan-mix, unmanaged-behind-port-auth and
// unmanaged-behind-port-security (src/analysis/checks-settings.ts).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { example, validate } from './helpers.mjs';

const model = (p1, p2 = ', vlans: 10', extra = '') => `netatlas: 1
title: um
devices:
  - {id: sw, type: switch, interfaces: [{id: p1, ${p1}}, {id: p2${p2}}]}
  - {id: a, type: switch, unmanaged: true, interfaces: [{id: 1}, {id: 2}, {id: 3}]}
  - {id: b, type: switch, unmanaged: true, interfaces: [{id: 1}, {id: 2}, {id: 3}]}
  - {id: h1, type: endpoint, interfaces: [{id: e}]}
  - {id: h2, type: endpoint, interfaces: [{id: e}]}
links:
  - {id: l1, a: "sw:p1", b: "a:1"}
  - {id: l2, a: "a:2", b: "b:1"}
  - {id: l3, a: "b:2", b: "h1:e"}
${extra}`;
const H2 = '  - {id: l4, a: "a:3", b: "h2:e"}\n';
const found = (t, id) => {
  const r = validate.loadModel(t);
  assert.deepEqual(r.errors.map((e) => e.message), []);
  return r.findings.filter((f) => f.check === id).map((f) => f.message);
};

test('VLANs meet in an unmanaged switch: a trunk into it, or access ports of two VLANs, also through a chain; one VLAN is fine', () => {
  const mix = (...a) => found(model(...a), 'unmanaged-vlan-mix');
  assert.deepEqual(mix('vlans: 10'), []);
  assert.match(mix('vlans: [10, 20], native: 10').join(), /^a, b join VLANs 10, ?20 \(sw:p1\)/);
  assert.match(mix('vlans: 10', ', vlans: 20', '  - {id: l5, a: "sw:p2", b: "b:3"}\n').join(), /VLANs 10, ?20 \(sw:p1, sw:p2\)/);
});

test('behind a port that authenticates: any method but off', () => {
  const auth = (v) => found(model(`vlans: 10, settings: {l2: {port_auth: ${v}}}`), 'unmanaged-behind-port-auth');
  assert.equal(auth('dot1x').length, 1);
  assert.equal(auth('mab').length, 1);
  assert.deepEqual(auth('"off"'), []);
  assert.deepEqual(found(model('vlans: 10'), 'unmanaged-behind-port-auth'), []);
});

test('behind a port that learns one MAC address: only with two devices or more behind it, and port security on', () => {
  const sec = (s, extra) => found(model(`vlans: 10, settings: {l2: {${s}}}`, undefined, extra), 'unmanaged-behind-port-security');
  assert.deepEqual(sec('port_security_max_macs: 1', ''), []);
  assert.equal(sec('port_security_max_macs: 1', H2).length, 1);
  assert.deepEqual(sec('port_security_max_macs: 2', H2), []);
  assert.deepEqual(sec('port_security: false, port_security_max_macs: 1', H2), []);
});

test('the unmanaged-switch example: the trunk into the meeting room and the 802.1X port above the lab switch', () => {
  assert.match(found(example('unmanaged-switch.yaml'), 'unmanaged-vlan-mix').join(), /^um-meet joins VLANs/);
  assert.match(found(example('unmanaged-switch.yaml'), 'unmanaged-behind-port-auth').join(), /^sw1:gi4 authenticates \(dot1x\).*um-lab/);
});
