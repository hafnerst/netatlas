// The edges ports sit on (model/port-sides.ts): the format's port_sides (a device), side (an interface,
// a logical interface, an opaque port) and logical_side (an interface or a device): parsing, the
// warnings that make a value automatic, and the ModelDoc operations (one undo step each, renames keep them).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { load, validate } from './helpers.mjs';

const { ModelDoc } = load('editor/document.js');
const { portSideMap } = load('model/port-sides.js');

const BASE = `netatlas: 1
devices:
  - id: sw1
    type: switch
    port_sides: [left, right]
    logical_side: right
    interfaces:
      - id: Gi1/0/1
        vlans: [10]
        side: top
        logical_side: left
      - Gi1/0/2
      - id: usb0
        stack: opaque
        side: bottom
    logical_interfaces:
      - id: Po1
        type: virtual
        members: [Gi1/0/2]
        vlans: [10]
        side: right
  - id: r1
    type: router
    interfaces: [eth0]
links:
  - id: c1
    a: sw1:Gi1/0/1
    b: r1:eth0
`;

const load1 = (text) => {
  const r = validate.loadModel(text);
  assert.deepEqual(r.errors.map((e) => e.message), [], 'no errors');
  return r;
};
const dev = (m, id) => m.devices.find((d) => d.id === id);
const docOf = (text) => {
  const { doc, errors } = ModelDoc.fromText(text, 'sides.yaml', 'file');
  assert.ok(doc, JSON.stringify(errors));
  return doc;
};

test('the keys are read onto the device, its interfaces, logical interfaces and opaque ports; no warning', () => {
  const r = load1(BASE);
  assert.deepEqual(r.warnings.map((w) => w.message), []);
  const sw = dev(r.model, 'sw1');
  assert.deepEqual(sw.portSides, ['left', 'right']);
  assert.equal(sw.logicalSide, 'right');
  assert.equal(sw.interfaces.find((i) => i.id === 'Gi1/0/1').side, 'top', 'a side outside port_sides is kept (it wins), with no warning');
  assert.equal(sw.interfaces.find((i) => i.id === 'Gi1/0/1').logicalSide, 'left');
  assert.equal(sw.logical.find((i) => i.id === 'Po1').side, 'right');
  assert.equal(sw.opaquePorts[0].side, 'bottom');
  // nothing written: no property at all (a model without the keys is exactly as before)
  const r1 = dev(r.model, 'r1');
  assert.ok(!('portSides' in r1) && !('logicalSide' in r1));
  assert.ok(!('side' in r1.interfaces[0]) && !('logicalSide' in r1.interfaces[0]));
  // the layout's map: only the devices that pin something
  const m = portSideMap(r.model);
  assert.deepEqual([...m.keys()], ['sw1']);
  assert.deepEqual(m.get('sw1').allowed, ['left', 'right']);
  assert.deepEqual([...m.get('sw1').pinned], [['Gi1/0/1', 'top'], ['Po1', 'right'], ['usb0', 'bottom'], ['Gi1/0/2', 'right']], 'an aggregate\'s side places its members');
});

test('port_sides is kept in the format order, whatever the written order', () => {
  const r = load1(BASE.replace('port_sides: [left, right]', 'port_sides: [right, top, left]'));
  assert.deepEqual(dev(r.model, 'sw1').portSides, ['top', 'left', 'right']);
});

test('a wrong value is a warning (never an error) and is ignored: the side is automatic', () => {
  const cases = [
    ['port_sides: [left, right]', 'port_sides: [left, middle]', /"middle" is not an edge/, (m) => dev(m, 'sw1').portSides],
    ['port_sides: [left, right]', 'port_sides: []', /port_sides is empty/, (m) => dev(m, 'sw1').portSides],
    ['port_sides: [left, right]', 'port_sides: [left, left]', /names "left" twice/, (m) => dev(m, 'sw1').portSides],
    ['port_sides: [left, right]', 'port_sides: left', /is a list of the edges/, (m) => dev(m, 'sw1').portSides],
    ['        side: top\n', '        side: up\n', /"up" is not an edge: side is one of top, bottom, left, right/, (m) => dev(m, 'sw1').interfaces[0].side],
    ['        side: bottom\n', '        side: 3\n', /"3" is not an edge/, (m) => dev(m, 'sw1').opaquePorts[0].side],
    ['    logical_side: right\n', '    logical_side: top\n', /only on the left and right of a box, so "top" can't be used/, (m) => dev(m, 'sw1').logicalSide],
    ['        logical_side: left\n', '        logical_side: bottom\n', /"bottom" can't be used/, (m) => dev(m, 'sw1').interfaces[0].logicalSide],
    ['        logical_side: left\n', '        logical_side: west\n', /"west" is not a side: logical_side is left or right/, (m) => dev(m, 'sw1').interfaces[0].logicalSide],
  ];
  for (const [from, to, re, read] of cases) {
    const text = BASE.replace(from, to);
    assert.notEqual(text, BASE, from);
    const r = load1(text);
    assert.equal(r.warnings.length, 1, `${to}: ${r.warnings.map((w) => w.message).join(' | ')}`);
    assert.match(r.warnings[0].message, re);
    assert.match(r.warnings[0].message, /ignored and the side chosen automatically/);
    assert.equal(read(r.model), undefined, to);
  }
});

test('logical_side is not a key of an opaque port, and the keys are unknown elsewhere', () => {
  const r = validate.loadModel(BASE.replace('        side: bottom\n', '        side: bottom\n        logical_side: left\n'));
  assert.ok(r.errors.some((e) => /opaque port has no network stack: "logical_side"/.test(e.message)), r.errors.map((e) => e.message).join(' | '));
  const r2 = validate.loadModel(BASE.replace('  - id: c1\n', '  - id: c1\n    side: top\n'));
  assert.ok(r2.errors.some((e) => /unknown key "side"/.test(e.message)), r2.errors.map((e) => e.message).join(' | '));
});

test('ModelDoc.setPortSides: a flow list in the format order after the device\'s other keys; all four or null removes it; one undo step each', () => {
  const doc = docOf(BASE.replace('    port_sides: [left, right]\n', ''));
  assert.equal(doc.setPortSides('nope', ['left']), false);
  const undo0 = doc.undoTop();
  assert.equal(doc.setPortSides('r1', ['right', 'left']), true);
  assert.equal(doc.undoTop(), undo0 + 1);
  assert.match(doc.exportText(), /  - id: r1\n    type: router\n    port_sides: \[left, right\]\n    interfaces: \[eth0\]\n/);
  assert.deepEqual(dev(doc.result.model, 'r1').portSides, ['left', 'right']);
  doc.setPortSides('r1', ['top', 'bottom', 'left', 'right']);
  assert.doesNotMatch(doc.exportText(), /port_sides/);
  doc.setPortSides('r1', ['bottom']);
  doc.setPortSides('r1', null);
  assert.doesNotMatch(doc.exportText(), /port_sides/);
  doc.undo();
  assert.match(doc.exportText(), /port_sides: \[bottom\]/);
  doc.undo();
  doc.undo();
  assert.match(doc.exportText(), /port_sides: \[left, right\]/);
  doc.undo();
  assert.doesNotMatch(doc.exportText(), /r1\n    type: router\n    port_sides/);
});

test('ModelDoc.setPortSide: on an interface (a bare "eth0" becomes a mapping), a logical interface, an opaque port; null removes it', () => {
  const doc = docOf(BASE);
  assert.equal(doc.setPortSide('r1', 'nope', 'top'), false);
  assert.equal(doc.setPortSide('r1', 'eth0', 'left'), true);
  // written in the list's own style: a flow list stays one (as every ModelDoc edit of it does)
  assert.match(doc.exportText(), /  - id: r1\n    type: router\n    interfaces: \[\{id: eth0, side: left\}\]\n/);
  assert.equal(dev(doc.result.model, 'r1').interfaces[0].side, 'left');
  doc.setPortSide('sw1', 'Po1', 'bottom');
  doc.setPortSide('sw1', 'usb0', null);
  doc.setPortSide('sw1', 'Gi1/0/1', null);
  const sw = dev(doc.result.model, 'sw1');
  assert.equal(sw.logical[0].side, 'bottom');
  assert.equal(sw.opaquePorts[0].side, undefined);
  assert.equal(sw.interfaces[0].side, undefined);
  assert.equal(sw.interfaces[0].logicalSide, 'left', 'the other view\'s key stays');
  // the key goes before description / attrs (the schema order)
  const doc2 = docOf(BASE.replace('      - Gi1/0/2\n', '      - id: Gi1/0/2\n        mtu: 9000\n        description: uplink\n'));
  doc2.setPortSide('sw1', 'Gi1/0/2', 'left');
  assert.match(doc2.exportText(), /      - id: Gi1\/0\/2\n        mtu: 9000\n        side: left\n        description: uplink\n/);
  // one undo step back to the file as it was
  const before = doc2.exportText();
  doc2.setPortSide('sw1', 'Gi1/0/2', 'top');
  doc2.undo();
  assert.equal(doc2.exportText(), before);
});

test('ModelDoc.setLogicalSide: the interface\'s, or with null the device\'s own; null removes it', () => {
  const doc = docOf(BASE);
  assert.equal(doc.setLogicalSide('nope', null, 'left'), false);
  assert.equal(doc.setLogicalSide('sw1', 'nope', 'left'), false);
  doc.setLogicalSide('r1', null, 'left');
  doc.setLogicalSide('r1', 'eth0', 'right');
  doc.setLogicalSide('sw1', null, null);
  doc.setLogicalSide('sw1', 'Gi1/0/1', 'right');
  const m = doc.result.model;
  assert.equal(dev(m, 'r1').logicalSide, 'left');
  assert.equal(dev(m, 'r1').interfaces[0].logicalSide, 'right');
  assert.equal(dev(m, 'sw1').logicalSide, undefined);
  assert.equal(dev(m, 'sw1').interfaces[0].logicalSide, 'right');
  assert.equal(dev(m, 'sw1').interfaces[0].side, 'top', 'the Physical key stays');
  assert.match(doc.exportText(), /  - id: r1\n    type: router\n    logical_side: left\n/);
  for (let i = 0; i < 4; i++) doc.undo();
  assert.equal(doc.exportText(), BASE);
});

test('renaming a device or an interface keeps its sides', () => {
  const doc = docOf(BASE);
  const d = doc.deviceIndexOf('sw1');
  doc.renameEntity('device', d, 'sw9');
  const p = doc.portPathOf('sw9', 'Gi1/0/1');
  doc.renameInterface(p, 'Gi1/0/9');
  const sw = dev(doc.result.model, 'sw9');
  assert.deepEqual(sw.portSides, ['left', 'right']);
  assert.equal(sw.logicalSide, 'right');
  const i = sw.interfaces.find((x) => x.id === 'Gi1/0/9');
  assert.equal(i.side, 'top');
  assert.equal(i.logicalSide, 'left');
  assert.equal(portSideMap(doc.result.model).get('sw9').pinned.get('Gi1/0/9'), 'top');
});
