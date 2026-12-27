// Edits that must not leave the model or the editor broken: a split with nothing valid attached, a change
// that throws, ids already taken, what a delete takes with it, what a copy leaves out.
import test from 'node:test';
import assert from 'node:assert/strict';
import { load, example, exampleNames } from './helpers.mjs';

const { ModelDoc } = load('editor/document.js');
const open = (text, name = 'x.yaml') => ModelDoc.fromText(text, name, 'file').doc;
const examples = () => exampleNames.map((f) => [f, open(example(f).replace(/\r\n/g, '\n'), f)]);
/** Without the diagram's positions being kept (an arrangement per edit), where that is not what is asked. */
const unplaced = () => examples().map(([f, d]) => ((d.maintainLayout = () => {}), [f, d]));

const SPLIT = `netatlas: 1
devices:
  - id: a
    interfaces: [{id: p, stack: opaque}]
interconnects:
  - id: ic
    topology: point_to_point
    endpoints: []
    parts:
      - {split: y-cable, legs: [{end: "gone:p"}, {end: "lost:p"}]}
`;

test('a split cable with no valid endpoint is drawn without a fork, not a crash', () => {
  const d = open(SPLIT);
  assert.ok(d, 'the model opens');
  assert.ok(d.errors.length > 0);
  for (const view of ['physical', 'logical']) assert.doesNotThrow(() => d.displayedPositions(view));
});

test('deleting every device of every example, one after another, never throws', () => {
  let deleted = 0;
  for (const [f, d] of examples()) {
    for (let n = d.entities('device').length; n > 0; n--) {
      assert.doesNotThrow(() => d.deleteEntity('device', 0), `${f}: ${d.entities('device')[0].id}`);
      deleted++;
    }
    assert.equal(d.dirty, true, f);
  }
  assert.ok(deleted > 100, `deleted ${deleted}`);
});

test('duplicating every interconnect and cable of every example never throws', () => {
  let n = 0;
  for (const [f, d] of examples())
    for (const kind of ['interconnect', 'link'])
      for (const e of d.entities(kind)) {
        assert.doesNotThrow(() => d.duplicateEntity(kind, e.index), `${f} ${kind} ${e.id}`);
        d.undo();
        n++;
      }
  assert.ok(n > 100, `duplicated ${n}`);
});

test('a change that throws is taken back: same text, no undo step, not modified', () => {
  const d = open(example('edge-router.yaml').replace(/\r\n/g, '\n'), 'e.yaml');
  const text = d.exportText();
  assert.throws(() => d.change('boom', () => {
    // (the model is half edited when it throws)
    d.removeAt(["devices", 0]);
    throw new Error('boom');
  }), /boom/);
  assert.equal(d.exportText(), text);
  assert.equal(d.canUndo(), null);
  assert.equal(d.dirty, false);
  // the model is still the one of the text: a later edit works
  assert.doesNotThrow(() => d.addEntity('device'));
});

const PAIR = `netatlas: 1
devices:
  - id: a
    interfaces: [e0, e1]
  - id: b
    interfaces: [e0]
links:
  - {id: l1, a: "a:e0", b: "b:e0"}
`;

test('an id another object holds, or that is no id, is refused before anything is rewritten', () => {
  const d = open(PAIR);
  const text = d.exportText();
  for (const [to, why] of [['b', /already used/], ['l1', /already used/], ['x:y', /letters, digits/], ['-x', /letters, digits/]]) {
    assert.match(d.idProblem('device', 0, to), why, to);
    assert.equal(d.renameEntity('device', 0, to), 0);
  }
  assert.equal(d.idProblem('device', 0, 'a'), null);
  const port = d.interfaceEntries(0)[0].path;
  assert.match(d.ifaceIdProblem(port, 'e1'), /already has an interface/);
  assert.match(d.ifaceIdProblem(port, 'a b'), /letters, digits/);
  assert.equal(d.renameInterface(port, 'e1'), 0);
  assert.equal(d.exportText(), text);
  assert.equal(d.canUndo(), null);
});

const SITE = `netatlas: 1
groups:
  - {id: campus, kind: site}
  - {id: room, kind: room, parent: campus}
  - {id: rack, kind: rack, parent: room}
devices:
  - {id: sw, type: switch, group: room, interfaces: [{id: p1, vlans: 1}, {id: p2, vlans: 1}]}
  - {id: a, type: endpoint, group: room, interfaces: [e0]}
  - {id: b, type: endpoint, interfaces: [e0]}
links:
  - {id: l1, a: "sw:p1", b: "a:e0"}
  - {id: l2, a: "sw:p2", b: "b:e0"}
`;

test('a device deleted with its cables leaves no error, in one undo step', () => {
  const d = open(SITE);
  const text = d.exportText();
  const at = d.findEntity('device', 'sw').index;
  assert.deepEqual(d.cablesAt('sw'), { links: [0, 1], interconnects: [] });
  assert.equal(d.errorsAfterDelete('device', at).length, 2, 'alone, its cables are errors');
  assert.equal(d.errorsAfterDelete('device', at, true).length, 0);
  assert.equal(d.exportText(), text, 'asking changes nothing');
  d.deleteEntity('device', at, true);
  assert.deepEqual(d.errors, []);
  assert.deepEqual(d.entities('link'), []);
  d.undo();
  assert.equal(d.exportText(), text);
});

test('a deleted group’s members move to its parent; at the top they have none', () => {
  const d = open(SITE);
  d.deleteEntity('group', d.findEntity('group', 'room').index, true);
  assert.deepEqual(d.errors, []);
  assert.match(d.exportText(), /id: sw, type: switch, group: campus/);
  assert.match(d.exportText(), /id: rack, kind: rack, parent: campus/);
  d.deleteEntity('group', d.findEntity('group', 'campus').index, true);
  assert.deepEqual(d.errors, []);
  assert.doesNotMatch(d.exportText(), /group: |parent: /);
});

test('the errors a delete announces are the ones that follow', () => {
  let checked = 0;
  for (const [f, d] of unplaced())
    for (const kind of ['device', 'network', 'group'])
      for (const e of d.entities(kind).slice(0, 6)) {
        const announced = d.errorsAfterDelete(kind, e.index, true).length;
        const before = d.errors.length;
        d.deleteEntity(kind, e.index, true);
        assert.equal(d.errors.length - before, announced, `${f} ${kind} ${e.id}`);
        d.undo();
        checked++;
      }
  assert.ok(checked > 100, `checked ${checked}`);
});

test('a copied device leaves out what two devices can’t both have, and says what', () => {
  let copies = 0;
  const bad = [];
  for (const [f, d] of unplaced()) {
    const before = d.errors.length;
    for (const e of d.entities('device')) {
      const i = d.duplicateEntity('device', e.index);
      copies++;
      // (a VM that took a port by passthrough is asked which port group its copy takes)
      if (d.errors.slice(before).some((x) => !/needs its port group .* or a passthrough port/.test(x.message))) bad.push(`${f} ${e.id}: ${d.errors.slice(before).map((x) => x.message).join(' | ')}`);
      assert.ok(Array.isArray(d.leftOut), `${f} ${e.id}`);
      const copy = d.entities('device')[i].id;
      if (d.leftOut.includes('IP addresses')) for (const x of d.result.model.devices.find((v) => v.id === copy).interfaces) assert.deepEqual(x.addresses, [], `${f} ${copy}:${x.id} keeps no address`);
      d.undo();
    }
  }
  assert.ok(copies > 100, `copied ${copies}`);
  assert.deepEqual(bad.slice(0, 10), []);
});

test('a "devices" that is no list is reported once', () => {
  const { errors } = load('validation/validate.js').loadModel('netatlas: 1\ndevices:\n  a: {id: a}\n');
  assert.equal(errors.filter((e) => /expected a list/.test(e.message)).length, 1);
});
