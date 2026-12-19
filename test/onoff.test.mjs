// What turning things off does (analysis/onoff.ts): paths lost, rerouted and kept, devices lost,
// order-independent, nothing of the model changed.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { validate, load } from './helpers.mjs';

const O = load('analysis/onoff.js');

// two routers joined by two cables, each with a host: the cables are redundant, the routers are not
const NET = `netatlas: 1
devices:
  - id: r1
    type: router
    interfaces: [{id: a, ip: 10.0.1.1/24}, {id: p1, ip: 10.9.0.1/30}, {id: p2, ip: 10.9.1.1/30}]
    routes: [{prefix: 10.0.2.0/24, via: 10.9.0.2}, {prefix: 10.0.2.0/24, via: 10.9.1.2, distance: 10}]
  - id: r2
    type: router
    interfaces: [{id: b, ip: 10.0.2.1/24}, {id: p1, ip: 10.9.0.2/30}, {id: p2, ip: 10.9.1.2/30}]
    routes: [{prefix: 10.0.1.0/24, via: 10.9.0.1}, {prefix: 10.0.1.0/24, via: 10.9.1.1, distance: 10}]
  - id: h1
    type: server
    interfaces: [{id: e, ip: 10.0.1.10/24}]
    routes: [{prefix: 0.0.0.0/0, via: 10.0.1.1}]
  - id: h2
    type: server
    interfaces: [{id: e, ip: 10.0.2.10/24}]
    routes: [{prefix: 0.0.0.0/0, via: 10.0.2.1}]
links:
  - {id: c1, a: "r1:p1", b: "r2:p1"}
  - {id: c2, a: "r1:p2", b: "r2:p2"}
  - {id: ca, a: "h1:e", b: "r1:a"}
  - {id: cb, a: "h2:e", b: "r2:b"}
`;
const model = () => {
  const r = validate.loadModel(NET);
  assert.deepEqual(r.errors.map((e) => e.message), []);
  return r.model;
};

test('nothing off: nothing is counted', () => {
  const i = O.onOffImpact(model(), []);
  assert.deepEqual(i.off, []);
  assert.equal(i.result, null);
  assert.equal(i.pairs.lost + i.pairs.rerouted + i.pairs.kept, 0);
  assert.equal(O.impactSentence(i), '');
});

test('one of two parallel cables off: paths are kept or rerouted, none lost', () => {
  const i = O.onOffImpact(model(), ['link:c1']);
  assert.equal(i.pairs.lost, 0);
  assert.ok(i.pairs.rerouted > 0, 'the paths over the cable find the other one');
  assert.ok(i.pairs.kept > 0, 'the paths beside it are kept');
  assert.equal(i.pairs.lost + i.pairs.rerouted + i.pairs.kept, i.pairs.total);
  assert.deepEqual(i.lostDevices, []);
});

test('the only cable of a host off: its paths are lost', () => {
  const i = O.onOffImpact(model(), ['link:ca']);
  assert.ok(i.pairs.lost > 0);
  assert.ok(i.lostDevices.indexOf('h1') >= 0, 'h1 is cut off');
  assert.match(O.impactSentence(i), /lost/);
});

test('a router off: its own paths and the hosts behind it are lost', () => {
  const i = O.onOffImpact(model(), ['device:r2']);
  assert.ok(i.pairs.lost > 0);
  assert.ok(i.lostDevices.indexOf('h2') >= 0);
  assert.equal(i.lostDevices.indexOf('r2'), -1, 'what is off is not "lost" besides');
});

test('the order of the set never matters; unknown and unswitchable refs are ignored', () => {
  const m = model();
  const a = O.onOffImpact(m, ['link:c1', 'link:c2']);
  const b = O.onOffImpact(m, ['link:c2', 'link:c1', 'link:nope', 'iface:r1:p1', 'link:c1']);
  assert.deepEqual(a.off, b.off);
  assert.deepEqual(a.pairs, b.pairs);
  assert.deepEqual(a.lostDevices, b.lostDevices);
  assert.equal(O.switchable(m, 'iface:r1:p1'), false);
  assert.equal(O.switchable(m, 'device:r1'), true);
});

test('both parallel cables off: the routers part', () => {
  const i = O.onOffImpact(model(), ['link:c1', 'link:c2']);
  assert.ok(i.pairs.lost > 0);
  assert.deepEqual(i.lostDevices, ['h2', 'r2']);
  assert.ok(i.pairs.kept > 0, 'the two on the same side keep each other');
});
