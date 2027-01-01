// An interconnect's `traffic:` in the editor: the first transfer its rules allow, the ports its data can go on to, and
// the operations of the form (add, edit, remove), each one undo step that leaves no empty block.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { root } from './helpers.mjs';

const require = createRequire(import.meta.url);
const { ModelDoc } = require(join(root, 'build/js/editor/document.js'));
const { firstTransfer, joinedPorts, opaqueRoute } = require(join(root, 'build/js/model/interconnect.js'));

const MODEL = (access, a, b, more = '') => `netatlas: 1
title: t
devices:
  - {id: ctl, type: system, purpose: host, interfaces: [{id: p, stack: opaque}]}
  - {id: m1, type: system, purpose: host, interfaces: [{id: p, stack: opaque}, {id: q, stack: opaque}], opaque_transit: [{ports: [p, q]}]}
  - {id: far, type: system, purpose: host, interfaces: [{id: p, stack: opaque}]}
interconnects:
  - id: bus
    topology: point_to_point
    technology: {name: RS-485}
${access ? `    access: ${access}\n` : ''}    endpoints: [{port: "ctl:p"${a}}, {port: "m1:p"${b}}]
  - {id: on, topology: point_to_point, technology: {name: RS-485}, endpoints: [{port: "m1:q"}, {port: "far:p"}]${more}}
`;
const open = (text) => ModelDoc.fromText(text, 'x.yaml', 'file').doc;
const ic = (doc, id) => doc.result.model.index.interconnects.get(id);

test('the first transfer: a peer sends its own data, a controller writes, or reads where the target only sends; none where nothing may move; each one arrives by the simulation’s own rule', () => {
  const cases = [
    ['', '', '', { initiator: 'ctl:p', to: 'm1:p' }],
    ['', ', data: receive', '', { initiator: 'm1:p', to: 'ctl:p' }],
    ['', ', role: monitor', '', { initiator: 'm1:p', to: 'ctl:p' }],
    ['controller_target', ', role: target', ', role: controller', { initiator: 'm1:p', to: 'ctl:p' }],
    ['controller_target', ', role: controller, data: receive', ', role: target', { initiator: 'ctl:p', from: 'm1:p', to: 'ctl:p' }],
    ['', ', data: receive', ', data: receive', null],
    ['controller_target', ', role: target', ', role: target', null],
  ];
  for (const [access, a, b, want] of cases) {
    const doc = open(MODEL(access, a, b));
    const got = firstTransfer(ic(doc, 'bus'));
    assert.deepEqual(got, want, `${access} ${a} ${b}`);
    if (got) assert.ok(Array.isArray(opaqueRoute(doc.result.model.index, got.from || got.initiator, got.to, got.initiator)), 'it arrives');
  }
});

test('the ports beyond the interconnect: through a transit group, never through a signal line or a device without one', () => {
  const doc = open(MODEL('', '', ''));
  assert.deepEqual(joinedPorts(doc.result.model.index, ic(doc, 'bus')), ['far:p', 'm1:q']);
  assert.deepEqual(joinedPorts(doc.result.model.index, ic(doc, 'on')), ['ctl:p', 'm1:p']);
  const cut = open(MODEL('', '', '').replace(', opaque_transit: [{ports: [p, q]}]', ''));
  assert.deepEqual(joinedPorts(cut.result.model.index, ic(cut, 'bus')), []);
  // a loop of transit devices ends
  const loop = open(MODEL('', '', '').replace('interfaces: [{id: p, stack: opaque}]}\ninterconnects', 'interfaces: [{id: p, stack: opaque}, {id: q, stack: opaque}], opaque_transit: [{ports: [p, q]}]}\ninterconnects').replace('{id: ctl, type: system, purpose: host, interfaces: [{id: p, stack: opaque}]}', '{id: ctl, type: system, purpose: host, interfaces: [{id: p, stack: opaque}, {id: q, stack: opaque}], opaque_transit: [{ports: [p, q]}]}') + '  - {id: back, topology: point_to_point, technology: {name: RS-485}, endpoints: [{port: "far:q"}, {port: "ctl:q"}]}\n');
  assert.deepEqual(loop.result.errors.map((e) => e.message), []);
  assert.deepEqual(joinedPorts(loop.result.model.index, ic(loop, 'bus')), ['ctl:q', 'far:p', 'far:q', 'm1:q']);
});

test('add, edit and remove: each one undo step; the list goes with its last transfer, a recipient list with its last recipient; the file is then as it was', () => {
  const doc = open(MODEL('', '', ''));
  const start = doc.exportText();
  const at = ['interconnects', 0];
  const tp = at.concat('traffic');
  const steps = [];
  const step = (fn) => (fn(), steps.push(doc.exportText()));
  step(() => assert.equal(doc.addTransfer(at, { initiator: 'ctl:p', to: 'm1:p', interval: '1s' }), 0));
  assert.deepEqual(doc.result.errors.map((e) => e.message), []);
  const { line, ...got } = ic(doc, 'bus').traffic[0];
  assert.deepEqual(got, { initiator: 'ctl:p', from: 'ctl:p', to: ['m1:p'], interval: 1000, size: 64 });
  step(() => doc.appendText(tp.concat(0, 'to'), 'far:p'));
  assert.deepEqual(ic(doc, 'bus').traffic[0].to, ['m1:p', 'far:p']);
  step(() => doc.setInteger(tp.concat(0, 'count'), '5'));
  step(() => doc.removeEntry(tp.concat(0, 'to', 1), 'Remove recipient'));
  assert.deepEqual(ic(doc, 'bus').traffic[0].to, ['m1:p']);
  step(() => doc.removeEntry(tp.concat(0, 'to', 0), 'Remove recipient'));
  assert.equal(doc.get(tp.concat(0, 'to')), undefined, 'no empty list of recipients');
  assert.match(doc.result.errors.map((e) => e.message).join('|'), /missing required key "to"/);
  step(() => doc.removeEntry(tp.concat(0), 'Remove transfer'));
  assert.equal(doc.exportText(), start, 'the emptied block is gone');
  for (let i = steps.length - 2; i >= 0; i--) {
    doc.undo();
    assert.equal(doc.exportText(), steps[i], `undo ${i}`);
  }
  doc.undo();
  assert.equal(doc.exportText(), start);
});

test('while the model is locked (a simulation runs, a view-only page) the operations are refused and change nothing', () => {
  const doc = open(MODEL('', '', ''));
  doc.addTransfer(['interconnects', 0], { initiator: 'ctl:p', to: 'm1:p', interval: '1s' });
  const before = doc.exportText();
  doc.lock = 'The simulation is on.';
  assert.throws(() => doc.addTransfer(['interconnects', 0], null), { name: 'EditLocked' });
  assert.throws(() => doc.removeEntry(['interconnects', 0, 'traffic', 0], 'Remove transfer'), { name: 'EditLocked' });
  assert.equal(doc.exportText(), before);
});
