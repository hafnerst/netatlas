// Several objects selected together and moved together (diagram/multi-select.ts, the session's set,
// ModelDoc.movePositions for several ids in one undo step, a burst of nudges joined into one step):
//   - Shift/Ctrl+click adds and removes; the last added is the primary; a set of one is a single selection;
//   - the rectangle hit test (a box completely inside), replace or add;
//   - what moves: guests by their machine, groups by their devices (nested groups), nothing twice, only drawn;
//   - the undo label ("Move 5 devices", "Move 3 objects");
//   - the session: a plain select clears the set, an edit that removes members shrinks it, commitTemporary for several;
//   - ModelDoc: several positions in one undo step; joinSerial joins the step on top only.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { load, model, example } from './helpers.mjs';

const ms = load('diagram/multi-select.js');
const { Session } = load('diagram/session.js');
const { ModelDoc } = load('editor/document.js');

const movable = (r) => ms.isMovableRef(r, 'physical');

test('Shift/Ctrl+click: add, remove, the primary, a set of one', () => {
  let m = { set: [], primary: 'device:a' };
  m = ms.toggleInSelection(m, 'device:b', movable);
  assert.deepEqual(m, { set: ['device:a', 'device:b'], primary: 'device:b' }, 'the single selection and the clicked one form the set; the clicked one is primary');
  m = ms.toggleInSelection(m, 'network:n', movable);
  assert.deepEqual(m, { set: ['device:a', 'device:b', 'network:n'], primary: 'network:n' });
  m = ms.toggleInSelection(m, 'device:a', movable);
  assert.deepEqual(m, { set: ['device:b', 'network:n'], primary: 'network:n' }, 'taking out another keeps the primary');
  m = ms.toggleInSelection(m, 'network:n', movable);
  assert.deepEqual(m, { set: [], primary: 'device:b' }, 'taking out the primary: one left, selected alone');
  m = ms.toggleInSelection(m, 'device:b', movable);
  assert.deepEqual(m, { set: [], primary: null }, 'the last one out: nothing selected');
  // a selected cable can't move: it doesn't join the set
  assert.deepEqual(ms.toggleInSelection({ set: [], primary: 'link:l1' }, 'device:a', movable), { set: [], primary: 'device:a' });
  assert.equal(ms.isMovableRef('interconnect:bus', 'physical'), true);
  assert.equal(ms.isMovableRef('interconnect:bus', 'logical'), false, 'a bus is moved in the physical view only');
  assert.equal(ms.isMovableRef('group:g', 'physical'), false);
});

test('the selection rectangle: completely inside, replace or add', () => {
  const boxes = [
    { ref: 'device:a', box: { x: 10, y: 10, w: 20, h: 10 } },
    { ref: 'device:b', box: { x: 50, y: 10, w: 20, h: 10 } },
    { ref: 'device:c', box: { x: 95, y: 10, w: 20, h: 10 } },
  ];
  const rect = ms.spanBox({ x: 100, y: 0 }, { x: 0, y: 40 });
  assert.deepEqual(rect, { x: 0, y: 0, w: 100, h: 40 }, 'corners in any order');
  assert.deepEqual(ms.refsInBox(boxes, rect), ['device:a', 'device:b'], 'c reaches out of the rectangle');
  assert.equal(ms.boxInside({ x: 0, y: 0, w: 100, h: 40 }, rect), true, 'edges count as inside');
  assert.deepEqual(ms.selectBox({ set: [], primary: 'device:z' }, ['device:a', 'device:b'], false), { set: ['device:a', 'device:b'], primary: 'device:b' }, 'replaces');
  assert.deepEqual(ms.selectBox({ set: [], primary: 'device:z' }, ['device:a'], true), { set: ['device:z', 'device:a'], primary: 'device:a' }, 'adds');
  assert.deepEqual(ms.selectBox({ set: [], primary: 'device:z' }, ['device:a'], false), { set: [], primary: 'device:a' }, 'one hit: selected alone');
  assert.deepEqual(ms.selectBox({ set: ['device:a', 'device:b'], primary: 'device:b' }, [], true), { set: ['device:a', 'device:b'], primary: 'device:b' }, 'adding nothing changes nothing');
  assert.deepEqual(ms.selectBox({ set: ['device:a', 'device:b'], primary: 'device:b' }, [], false), { set: [], primary: null }, 'an empty rectangle selects none');
});

test('what moves: a guest by its machine, a group by its devices (nested groups), each once, only drawn', () => {
  const m = model(example('virtualization.yaml'));
  const all = () => true;
  assert.deepEqual(ms.moverRefs(m, 'physical', ['device:web1', 'device:hv1', 'device:metrics'], all), ['device:hv1'], 'VMs and a container in a VM move their machine, once');
  assert.deepEqual(ms.moverRefs(m, 'logical', ['device:web1'], all), ['device:web1'], 'the logical view draws a guest on its own');
  const dc = ms.groupDevices(m, 'dc', 'physical');
  for (const id of ['core1', 'tor1', 'tor2', 'hv1', 'hv2', 'ctr1']) assert.ok(dc.indexOf(id) >= 0, id + ' is in dc or a rack in it');
  assert.ok(dc.indexOf('web1') < 0, 'a guest moves with its host, not on its own');
  assert.deepEqual(ms.groupTree(m, 'dc'), ['dc', 'rack1', 'rack2']);
  assert.deepEqual(ms.groupDevices(m, 'rack1', 'physical'), ['tor1', 'hv1']);
  assert.deepEqual(ms.moverRefs(m, 'physical', ['group:rack1', 'device:tor1', 'link:nope'], all), ['device:tor1', 'device:hv1'], 'a group gives its devices; nothing twice; a cable never moves');
  assert.deepEqual(ms.moverRefs(m, 'physical', ['group:rack1'], (r) => r !== 'device:hv1'), ['device:tor1'], 'what the view does not draw stays');
  const starts = new Map([['device:a', { x: 10, y: 20 }], ['device:b', { x: -5, y: 7 }]]);
  assert.deepEqual(Array.from(ms.offsetAll(starts, 12.4, -3.6)), [['device:a', { x: 22, y: 16 }], ['device:b', { x: 7, y: 3 }]], 'the same offset, whole units');
  assert.equal(ms.moveLabel(['device:core1']), 'Move core1', 'one: as before');
  assert.equal(ms.moveLabel(['device:a', 'device:b', 'device:c', 'device:d', 'device:e']), 'Move 5 devices');
  assert.equal(ms.moveLabel(['device:a', 'network:n', 'interconnect:i']), 'Move 3 objects');
});

test('the session: toggling, a plain select clears the set, an edit shrinks it; highlight of all; temporary moves of several', () => {
  const text = example('virtualization.yaml');
  const s = new Session(model(text));
  s.select('device:core1');
  s.toggleSelect('device:tor1');
  s.toggleSelect('device:hv1');
  assert.deepEqual(s.state.multi, ['device:core1', 'device:tor1', 'device:hv1']);
  assert.equal(s.state.selected, 'device:hv1', 'the last added is primary');
  assert.deepEqual(s.selection(), ['device:core1', 'device:tor1', 'device:hv1']);
  s.toggleSelect('link:none');
  assert.equal(s.state.multi.length, 3, 'what does not exist is ignored');
  const hl = s.highlight();
  for (const r of ['device:core1', 'device:tor1', 'device:hv1']) assert.ok(hl.has(r), r + ' is highlighted');
  // an edit removes tor1: it leaves the set
  const d = ModelDoc.fromText(text, 'v.yaml', 'file').doc;
  d.deleteEntity('device', d.deviceIndexOf('tor2'));
  s.setModel(d.result.model);
  assert.deepEqual(s.state.multi, ['device:core1', 'device:tor1', 'device:hv1'], 'tor2 was never in the set');
  const d2 = ModelDoc.fromText(text, 'v.yaml', 'file').doc;
  d2.deleteEntity('device', d2.deviceIndexOf('tor1'));
  s.setModel(d2.result.model);
  assert.deepEqual(s.state.multi, ['device:core1', 'device:hv1'], 'a deleted member leaves the set');
  assert.equal(s.state.selected, 'device:hv1', 'the primary stays');
  d2.deleteEntity('device', d2.deviceIndexOf('core1'));
  s.setModel(d2.result.model);
  assert.deepEqual(s.state.multi, [], 'one left: selected alone');
  assert.equal(s.state.selected, 'device:hv1');
  s.select('device:core1');
  s.setModel(model(text));
  s.select('device:core1');
  s.selectRefs(['device:tor1', 'device:tor2', 'link:x'], true);
  assert.deepEqual(s.state.multi, ['device:core1', 'device:tor1', 'device:tor2'], 'a rectangle adds');
  s.select('device:tor1');
  assert.deepEqual(s.state.multi, [], 'a plain select ends the set');
  assert.deepEqual(s.selection(), ['device:tor1']);

  // a filtered view: several temporary positions at once
  const f = new Session(model(text));
  f.state.devices = new Set(['core1', 'tor1', 'tor2']);
  assert.equal(f.isFiltered(), true);
  const before = f.positionsFor('physical');
  f.moveNode('device:tor1', { x: 1000.4, y: 2000 });
  f.moveNode('device:tor2', { x: 1300, y: 2000.6 });
  assert.equal(f.commitTemporary(['device:tor1', 'device:tor2']), true);
  const after = f.positionsFor('physical');
  assert.deepEqual(after.get('tor1'), { x: 1000, y: 2000 });
  assert.deepEqual(after.get('tor2'), { x: 1300, y: 2001 });
  assert.deepEqual(after.get('core1'), before.get('core1'), 'the rest stays');
  assert.equal(f.state.positions.physical.size, 0, 'the drag positions are taken over');
  assert.equal(f.commitTemporary('device:core1'), false, 'one ref still works; nothing dragged: false');
});

test('ModelDoc: several positions in one undo step; joinSerial joins only the step on top', () => {
  const d = ModelDoc.fromText(example('virtualization.yaml'), 'v.yaml', 'file').doc;
  const p0 = new Map(d.displayedPositions('physical'));
  const at = (id) => d.displayedPositions('physical').get(id);
  assert.ok(d.movePositions('physical', new Map([['core1', { x: 5000, y: 10 }], ['tor1', { x: 5200, y: 10 }], ['tor2', { x: 5400, y: 10 }]]), 'Move 3 devices'));
  assert.equal(d.canUndo(), 'Move 3 devices');
  const serial = d.undoTop();
  // a nudge joining it: still one step
  assert.ok(d.movePositions('physical', new Map([['core1', { x: 5010, y: 10 }], ['tor1', { x: 5210, y: 10 }], ['tor2', { x: 5410, y: 10 }]]), 'Move 3 devices', serial));
  assert.equal(d.undoTop(), serial, 'the same step');
  assert.deepEqual(at('core1'), { x: 5010, y: 10 });
  assert.ok(d.undo());
  for (const id of ['core1', 'tor1', 'tor2']) assert.deepEqual(at(id), p0.get(id), id + ': one undo restores the position before the first move');
  assert.equal(d.canUndo(), null, 'nothing else to undo');
  // a step that is no longer on top is not joined
  d.movePositions('physical', new Map([['core1', { x: 1, y: 1 }]]), 'Move core1');
  const first = d.undoTop();
  d.movePositions('physical', new Map([['tor1', { x: 2, y: 2 }]]), 'Move tor1');
  d.movePositions('physical', new Map([['core1', { x: 3, y: 3 }]]), 'Move core1', first);
  assert.notEqual(d.undoTop(), first, 'a new step');
  assert.ok(d.undo());
  assert.deepEqual(at('core1'), { x: 1, y: 1 });
  // the manual bookkeeping covers every id of one move
  d.movePositions('physical', new Map([['hv1', { x: 9000, y: 9000 }], ['hv2', { x: 9300, y: 9000 }]]), 'Move 2 devices');
  const man = d.result.model.layout.manual.physical;
  assert.ok(man.has('hv1') && man.has('hv2'), 'both are placed by hand');
});

test('Session.nodeCenters: one layout per call, whatever the number of refs; a dragged node at its drag position', () => {
  const s = new Session(model(example('virtualization.yaml')));
  const calls = { physical: 0, logical: 0 };
  const phys = s.physicalLayout.bind(s);
  const log = s.logicalLayout.bind(s);
  s.physicalLayout = () => (calls.physical++, phys());
  s.logicalLayout = () => (calls.logical++, log());
  const all = s.model.devices.map((d) => 'device:' + d.id);
  assert.ok(all.length > 10);
  const one = s.nodeCenters(all.slice(0, 1));
  assert.equal(calls.physical, 1);
  const many = s.nodeCenters(all);
  assert.equal(calls.physical, 2, 'one layout for ' + all.length + ' refs');
  const boxes = phys().boxes;
  for (const r of all) {
    const b = boxes.get(r.slice(7));
    if (b) assert.deepEqual(many.get(r), { x: b.cx, y: b.cy }, r + ': the layout centre');
  }
  assert.deepEqual(one.get(all[0]), many.get(all[0]));
  // a node being dragged: its drag position, and no layout when every ref has one
  s.moveNode(all[0], { x: 1, y: 2 });
  calls.physical = 0;
  assert.deepEqual(s.nodeCenters([all[0]]).get(all[0]), { x: 1, y: 2 });
  assert.equal(calls.physical, 0);
  s.setView('logical');
  const lm = s.nodeCenters(all.concat(['network:lan']));
  assert.equal(calls.logical, 1, 'the logical view: one layout too');
  const n = log().nodes.get('device:core1');
  assert.deepEqual(lm.get('device:core1'), { x: n.cx, y: n.cy });
});
