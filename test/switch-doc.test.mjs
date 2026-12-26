// The Edit form's switches as ModelDoc operations (editor/switch-doc.ts):
// the policy and NAT on and off, IGMP / MLD snooping per VLAN with written
// ranges split, "state all unset"; and the tables and summaries the form
// shows (analysis/device-summary.ts).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { load, model, validate } from './helpers.mjs';

const { ModelDoc } = load('editor/document.js');
const D = load('analysis/device-summary.js');

const open = (text) => {
  const v = validate.loadModel(text);
  return new ModelDoc(v.root, 'test.yaml', v);
};
const errors = (doc) => doc.result.errors.map((e) => e.path);

test('the policy: On states only itself (the default action is asked for), Off keeps everything; one undo step each', () => {
  const doc = open('netatlas: 1\ndevices:\n  - {id: r, type: router, interfaces: [e0]}\n');
  const before = doc.exportText();
  assert.equal(doc.setPolicyEnabled(0, false), false, 'no policy: nothing to turn off');
  assert.equal(doc.exportText(), before);
  assert.equal(doc.setPolicyEnabled(0, true), true);
  assert.equal(doc.text(['devices', 0, 'policy', 'enabled']), 'true');
  assert.equal(doc.get(['devices', 0, 'policy', 'default_action']), undefined, 'never chosen for the user');
  assert.match(doc.result.errors.map((e) => e.path + ' ' + e.message).join(), /policy.*default_action/);
  doc.undo();
  assert.equal(doc.exportText(), before);

  const full = open('netatlas: 1\ndevices:\n  - id: r\n    type: router\n    interfaces: [e0]\n    policy: {enabled: true, default_action: deny, zones: [{name: in, interfaces: [e0]}]}\n    communication_matrix: [{id: a, action: allow}]\n');
  const rows = full.exportText();
  full.setPolicyEnabled(0, false);
  assert.equal(full.exportText(), rows.replace('enabled: true', 'enabled: false'));
  assert.equal(full.setPolicyEnabled(0, false), false, 'off already');
  full.setPolicyEnabled(0, true);
  assert.equal(full.exportText(), rows);
});

test('NAT: On states only itself, Off keeps the interfaces and the rules', () => {
  const doc = open('netatlas: 1\ndevices:\n  - {id: r, type: router, interfaces: [e0, e1]}\n');
  const before = doc.exportText();
  assert.equal(doc.setNatEnabled(0, false), false);
  doc.setNatEnabled(0, true);
  assert.equal(doc.text(['devices', 0, 'services', 'nat', 'enabled']), 'true');
  doc.setNatEnabled(0, false);
  assert.equal(doc.text(['devices', 0, 'services', 'nat', 'enabled']), 'false');
  doc.undo();
  doc.undo();
  assert.equal(doc.exportText(), before);
});

const SW = (snoop) => `netatlas: 1\ndevices:\n  - id: s\n    type: switch\n${snoop ? `    igmp_mld_snooping: ${snoop}\n` : ''}    interfaces: [{id: p1, vlans: [10, 30-39]}, {id: p2, vlans: 10}]\n`;
const snoop = (doc) => (/igmp_mld_snooping: (\{.*\})/.exec(doc.exportText()) || [])[1];

test('snooping per VLAN: a written range is split, the others keep their value, one undo step; the same value joins it again', () => {
  const doc = open(SW('{10: enabled, 30-39: enabled}'));
  const before = doc.exportText();
  assert.equal(doc.setSnoopingVlans(0, [35], 'disabled'), true);
  assert.equal(snoop(doc), '{10: enabled, 30-34: enabled, 35: disabled, 36-39: enabled}');
  assert.deepEqual(errors(doc), []);
  doc.undo();
  assert.equal(doc.exportText(), before);
  doc.redo();
  doc.setSnoopingVlans(0, [35], 'enabled');
  assert.equal(snoop(doc), '{10: enabled, 30-39: enabled}');
  assert.equal(doc.setSnoopingVlans(0, [35], 'enabled'), false, 'said already');
  // the ends, and none
  doc.setSnoopingVlans(0, [30, 39], '');
  assert.equal(snoop(doc), '{10: enabled, 31-38: enabled}');
  doc.setSnoopingVlans(0, [10, 31, 32, 33, 34, 35, 36, 37, 38], '');
  assert.equal(snoop(doc), undefined, 'the mapping goes with its last entry');
});

test('"State all unset": every switched VLAN without a choice, and only those, in one undo step', () => {
  const doc = open(SW('{32-33: enabled}'));
  const before = doc.exportText();
  assert.equal(doc.stateUnsetSnooping(0, 'disabled'), 9);
  assert.equal(snoop(doc), '{10: disabled, 30-31: disabled, 32-33: enabled, 34-39: disabled}');
  assert.equal(doc.stateUnsetSnooping(0, 'disabled'), 0);
  doc.undo();
  assert.equal(doc.exportText(), before);
});

test('the VLAN table: ports by role, VLAN interface, network, choice and written key; alike VLANs are one row; a choice nobody carries is listed', () => {
  const m = model(`netatlas: 1
networks: [{id: users, cidr: 10.0.10.0/24, vlan: 10}]
devices:
  - id: s
    type: switch
    layer3: true
    igmp_mld_snooping: {10: enabled, 100-199: disabled, 4000: enabled}
    interfaces: [{id: p1, vlans: [1-4000], native: 1}, {id: p2, vlans: 10}, {id: p3, routed: true, ip: 10.9.0.1/30}]
    logical_interfaces: [{id: Vlan10, type: virtual, vlan: 10, ip: 10.0.10.1/24}]
  - {id: t, type: switch, igmp_mld_snooping: {5: enabled, 7-8: disabled}, interfaces: [{id: p1, vlans: 5}]}
  - {id: r, type: router, interfaces: [e0]}
`);
  const rows = D.vlanTable(m, 's');
  assert.deepEqual(rows.map((r) => [r.from, r.to, r.snooping, r.key]), [[1, 1, 'unset', undefined], [2, 9, 'unset', undefined], [10, 10, 'enabled', '10'], [11, 99, 'unset', undefined], [100, 199, 'disabled', '100-199'], [200, 3999, 'unset', undefined], [4000, 4000, 'enabled', '4000']]);
  assert.deepEqual([rows[2].access, rows[2].trunk, rows[2].svis.map((i) => i.id), rows[2].networks.map((n) => n.id), rows[0].native], [['p2'], ['p1'], ['Vlan10'], ['users'], ['p1']]);
  assert.deepEqual(D.vlanTable(m, 't').map((r) => [r.from, r.to, r.carried, r.key]), [[5, 5, true, '5'], [7, 8, false, '7-8']]);
  assert.deepEqual(D.vlanTable(m, 'r'), []);
});

test('the routing and DNS summaries', () => {
  const m = model(`netatlas: 1
devices:
  - id: r
    type: router
    router_id: 10.255.0.1
    protocols: {ospf: {}}
    interfaces: [{id: e0, ip: 10.0.0.1/24}, {id: e1, ip: 10.1.0.1/24, vrf: red}]
    routes: [{prefix: 0.0.0.0/0, via: 10.0.0.2}, {prefix: 10.8.0.0/16, blackhole: true}]
    dns_names: [{name: r.example.net, interfaces: [e0]}]
    dns_servers: [10.0.0.53]
`);
  const r = D.routingSummary(m, 'r');
  assert.deepEqual([r.protocols.map((p) => [p.label, p.sessions]), r.staticRoutes, r.defaults, r.vrfs, r.routerId], [[['OSPF', 0]], 2, ['10.0.0.2'], ['red'], '10.255.0.1']);
  const d = D.dnsSummary(m.index.devices.get('r'));
  assert.deepEqual([d.names, d.asks, d.fromDhcp, d.server], [[{ name: 'r.example.net', interfaces: ['e0'] }], ['10.0.0.53'], false, undefined]);
});
