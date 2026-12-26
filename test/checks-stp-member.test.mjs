// stp-on-aggregate-member: a spanning-tree port setting written on a member of an aggregate, or by its port profile,
// has no effect (the aggregate is the bridge port the simulation reads); a device-wide default of every port is not
// reported, and neither is the aggregate's own value.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { validate } from './helpers.mjs';

const found = (text) => {
  const r = validate.loadModel(text);
  assert.deepEqual(r.errors.map((e) => e.message), [], 'the format is valid');
  return r.findings.filter((f) => f.check === 'stp-on-aggregate-member');
};

const model = ({ device = '', p1 = '', po = '', profiles = '' } = {}) => `netatlas: 1
${profiles}devices:
  - id: sw
    type: switch
    settings:
      l2: {stp_mode: rstp${device}}
    interfaces:
      - {id: p1${p1}}
      - {id: p2}
      - {id: p3, vlans: 10}
    logical_interfaces:
      - {id: po1, type: virtual, members: [p1, p2], vlans: 10${po}}
`;

test('a member that states a spanning-tree setting is reported, at the member, naming the aggregate', () => {
  const f = found(model({ p1: ', settings: {l2: {stp_cost: 100, stp_port_priority: 64, portfast: true}}' }));
  assert.equal(f.length, 1);
  assert.equal(f[0].message, 'sw:p1 is a member of po1, yet states PortFast (edge port), STP path cost, STP port priority: the aggregate is the spanning-tree port, so the member’s value has no effect. Write it on po1');
  assert.equal(f[0].path, 'devices.sw.interfaces[0].settings', 'the Problems link opens the member’s settings');
  assert.deepEqual(f[0].refs, ['iface:sw:po1', 'iface:sw:p1']);
});

test('a port profile on the member counts; a device-wide port default, the aggregate’s own value and a port outside do not', () => {
  const profiles = 'port_profiles:\n  - id: edge\n    settings:\n      l2: {bpdu_guard: true}\n';
  assert.match(found(model({ profiles, p1: ', profiles: [edge]' }))[0].message, /states BPDU guard/);
  assert.deepEqual(found(model({ device: ', root_guard: true' })), [], 'the device writes it for every port');
  assert.deepEqual(found(model({ po: ', settings: {l2: {stp_cost: 100}}' })), [], 'written on the aggregate, where it belongs');
  assert.deepEqual(found(model().replace('      - {id: p3, vlans: 10}', '      - {id: p3, vlans: 10, settings: {l2: {stp_cost: 100}}}')), [], 'p3 is no member');
});
