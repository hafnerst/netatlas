// The patch panel: a passive device whose ports have a front and a back each, joined by port pairs.
import test from 'node:test';
import assert from 'node:assert/strict';
import { load, validate } from './helpers.mjs';

const { ModelDoc } = load('editor/document.js');
const { checkCommunication } = load('analysis/communication.js');
const { Simulation } = load('analysis/sim/simulation.js');

const PANEL = (kind = 'copper') => `netatlas: 1
title: panel
devices:
  - {id: pp, type: patch_panel, kind: ${kind}}
`;

test('+ Panel ports creates a front and a back per port and joins them, in one undoable step', () => {
  const doc = ModelDoc.fromText(PANEL(), 'panel.yaml', 'file').doc;
  const before = doc.text(['devices', 0, 'interfaces', 0, 'id']);
  assert.equal(before, undefined);
  assert.deepEqual(doc.addPanelPorts(0, 24), { ok: true, first: 1, last: 24 });
  assert.deepEqual(doc.result.errors.map((e) => e.message), []);
  const d = doc.result.model.devices[0];
  assert.equal(d.interfaces.length, 48);
  assert.equal(d.portPairs.length, 24);
  assert.ok(d.portPairs.every((p, k) => p.a === `front-${k + 1}` && p.b === `back-${k + 1}`));
  // a second call goes on after the highest number
  assert.deepEqual(doc.addPanelPorts(0, 2), { ok: true, first: 25, last: 26 });
  doc.undo();
  assert.equal(doc.result.model.devices[0].interfaces.length, 48);
  doc.undo();
  assert.equal(doc.text(['devices', 0, 'interfaces', 0, 'id']), undefined);
});

test('no ports, a fraction, or more than a device may have: nothing is created, and why', () => {
  const doc = ModelDoc.fromText(PANEL(), 'panel.yaml', 'file').doc;
  for (const n of [0, -1, 1.5, NaN]) assert.match(doc.addPanelPorts(0, n).error, /whole number/);
  assert.match(doc.addPanelPorts(0, 257).error, /514 interfaces; the limit is 512/);
  assert.equal(doc.text(['devices', 0, 'interfaces', 0, 'id']), undefined);
  assert.equal(doc.addPanelPorts(0, 256).ok, true);
});

test('traffic passes only between a port’s front and back (static = simulated); the panel is passive', () => {
  for (const [back, ok] of [['back-1', true], ['back-2', false]]) {
    const r = validate.loadModel(`netatlas: 1
title: panel
devices:
  - {id: pc, type: endpoint, interfaces: [{id: eth0, ip: 10.0.0.1/24}]}
  - {id: srv, type: server, interfaces: [{id: eth0, ip: 10.0.0.2/24}]}
  - id: pp
    type: patch_panel
    kind: wall_outlet
    interfaces: [front-1, back-1, front-2, back-2]
    port_pairs: [{a: front-1, b: back-1}, {a: front-2, b: back-2}]
links:
  - {id: l1, a: "pc:eth0", b: "pp:front-1"}
  - {id: l2, a: "srv:eth0", b: "pp:${back}"}
`);
    assert.deepEqual(r.errors.map((e) => e.message), []);
    assert.equal(checkCommunication(r.model, { from: 'pc', to: 'srv', service: 'icmp' }).verdict === 'satisfied', ok, back);
    const s = new Simulation(r.model);
    s.runTo(70000);
    assert.equal(s.deviceState('pp').state, 'passive');
    const t = s.sendTest({ from: 'pc', to: 'srv', kind: 'icmp' });
    s.runTo(s.now + 10000);
    assert.equal(t.ok === true, ok, t.result);
  }
});
