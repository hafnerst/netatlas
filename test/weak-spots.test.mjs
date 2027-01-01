// The weak spots (src/analysis/failure.ts singlePointsOfFailure): failure domains as one loss, the services each one takes
// away (breaks.ts lostServices), their words (weak-text.ts), and the comparison of two models' weak spots
// (functional-diff.ts). Pure (no browser).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { example, exampleNames, load, validate } from './helpers.mjs';
import { compareTexts, diffText } from '../scripts/model-diff.mjs';

const F = load('analysis/failure.js');
const B = load('analysis/breaks.js');
const W = load('analysis/weak-text.js');
const C = load('analysis/comparison.js');

// two switches, each with a name server; the client has a cable to both
const NET = ({ dns2 = true, domain = 'sw1, sw2' } = {}) => `netatlas: 1
title: t
networks: [{id: lan, cidr: 10.0.0.0/24, vlan: 1}]
devices:
  - {id: sw1, type: switch, interfaces: [{id: p1, vlans: 1}, {id: p2, vlans: 1}, {id: x, vlans: 1}]}
  - {id: sw2, type: switch, interfaces: [{id: p1, vlans: 1}, {id: x, vlans: 1}]}
  - {id: ns1, type: server, interfaces: [{id: e0, ip: 10.0.0.11/24}], services: {dns: {zones: [{name: example.net}]}}}
  - {id: ns2, type: server, interfaces: [{id: e0, ip: 10.0.0.12/24}], services: {dns: {zones: [{name: example.net}]}}}
  - {id: pc, type: server, interfaces: [{id: e0, ip: 10.0.0.20/24}], dns_servers: [10.0.0.11${dns2 ? ', 10.0.0.12' : ''}]}
links:
  - {id: l-ns1, a: "ns1:e0", b: "sw1:p1"}
  - {id: l-pc, a: "pc:e0", b: "sw1:p2"}
  - {id: l-ns2, a: "ns2:e0", b: "sw2:p1"}
  - {id: l-x, a: "sw1:x", b: "sw2:x"}
failure_domains:
  - {id: rack, kind: power, members: [${domain}]}
`;
const loaded = (text) => {
  const r = validate.loadModel(text);
  assert.deepEqual(r.errors.map((e) => `${e.path}: ${e.message}`), []);
  return r.model;
};
const spots = (m) => new Map(F.singlePointsOfFailure(m, B.lostServices(m)).map((s) => [s.ref, s]));

test('a weak spot names the service it takes away: the only name server of a client, and no longer once there is a second', () => {
  const one = spots(loaded(NET({ dns2: false }))).get('device:ns1');
  assert.ok(one, 'the only name server is a weak spot although it cuts nothing off');
  assert.deepEqual(one.services, [{ kind: 'dns', devices: ['pc'] }]);
  assert.deepEqual(W.weakLosses(one), ['Name resolution lost for 1 device']);
  assert.equal(spots(loaded(NET())).get('device:ns1'), undefined);
});

test('a failure domain is one loss: both name servers in one rack are a weak spot that neither is alone', () => {
  const s = spots(loaded(NET({ domain: 'ns1, ns2' })));
  const d = s.get('domain:rack');
  assert.ok(d);
  assert.equal(d.kind, 'domain');
  assert.deepEqual(d.fail, ['device:ns1', 'device:ns2']);
  assert.deepEqual(d.services, [{ kind: 'dns', devices: ['pc'] }]);
  assert.ok(!s.has('device:ns1') && !s.has('device:ns2'));
  // a domain with one member is that member's own row
  assert.ok(!spots(loaded(NET({ domain: 'sw1' }))).has('domain:rack'));
});

test('a device that is cut off is named as that, not once more for its services', () => {
  const s = spots(loaded(NET({ dns2: false }))).get('link:l-pc');
  assert.deepEqual(s.isolated, [['pc']]);
  assert.deepEqual(s.services, []);
});

test('the services a weak spot names are the ones What breaks gives for the same loss, in every public example', () => {
  let n = 0;
  for (const name of exampleNames) {
    const m = validate.loadModel(example(name)).model;
    for (const c of F.spofCandidates(m).filter((_x, i) => i % 9 === 0)) {
      const res = F.simulate(m, c.fail);
      const s = F.structuralImpact(m, c, res, true, B.lostServices(m));
      const cut = new Set(s ? s.isolated.flat().concat(s.guests) : []);
      const want = B.serviceBreaks(m, res).services.filter((x) => x.state === 'lost').map((x) => ({ kind: x.kind, devices: x.devices.filter((d) => !cut.has(d)) })).filter((x) => x.devices.length);
      assert.deepEqual(s ? s.services : [], want, `${name} ${c.ref}`);
      n += want.length;
    }
  }
  assert.ok(n > 10, `${n} lost services compared`);
});

test('the comparison lists the weak spots that disappear and appear, with what each takes down', () => {
  const d = compareTexts(NET({ dns2: false }), NET());
  const w = d.functional.weakSpots;
  assert.deepEqual(w.resolved.map((x) => [x.label, x.alone]), [['device ns1', false]]);
  assert.deepEqual(w.added, []);
  assert.ok(w.unchanged >= 4);
  assert.match(diffText(d), /Weak spots\n {4}device ns1: no longer a weak spot\n {6}before, its loss alone: Name resolution lost for 1 device/);
  const back = compareTexts(NET(), NET({ dns2: false })).functional.weakSpots;
  assert.deepEqual(back.added.map((x) => [x.label, x.takes]), [['device ns1', ['Name resolution lost for 1 device']]]);
  assert.deepEqual(back.resolved, []);
  // the count in the header has them: the dependency that changed, and the weak spot, and the client's configuration
  assert.ok(d.functional.counts.changes > w.resolved.length);
});

test('an element that only one model has is said to have come or gone', () => {
  const more = NET().replace('links:', 'links:\n  - {id: l-new, a: "nas:e0", b: "sw2:n"}').replace('{id: sw2, type: switch, interfaces: [', '{id: sw2, type: switch, interfaces: [{id: n, vlans: 1}, ').replace('  - {id: pc,', '  - {id: nas, type: server, interfaces: [{id: e0, ip: 10.0.0.30/24}]}\n  - {id: pc,');
  const w = compareTexts(NET(), more).functional.weakSpots;
  assert.deepEqual(w.added.map((x) => [x.label, x.takes, x.alone]), [['cable l-new (nas:e0 ↔ sw2:n)', ['cuts off nas', '3 paths lost'], true]]);
  assert.match(diffText(compareTexts(NET(), more)), /cable l-new \(nas:e0 ↔ sw2:n\): new, and a weak spot/);
});

test('counted later, the comparison ends the same as at once, and says meanwhile that it counts', () => {
  const a = validate.loadModel(NET({ dns2: false }));
  const b = validate.loadModel(NET());
  const names = { before: 'a.yaml', after: 'b.yaml' };
  const first = C.compareModels(a, b, names, true);
  assert.deepEqual(first.rows.filter((r) => r.part === 'weak').map((r) => [r.kind, r.text]), [['unchanged', 'counting those of both models …']]);
  const { WeakSpotsDiff } = load('analysis/functional-diff.js');
  const job = new WeakSpotsDiff(a.model, b.model);
  let steps = 0;
  while (!job.step(0, () => 0)) steps++;
  assert.ok(steps > 4, `${steps} slices`);
  const failed = C.uncounted(first);
  assert.deepEqual(failed.rows.filter((r) => r.part === 'weak').map((r) => [r.kind, r.text]), [['not_comparable', 'could not be counted']]);
  assert.equal(failed.counts.notComparable, first.counts.notComparable + 1);
  const whole = C.compareModels(a, b, names);
  const done = C.completed(first, job.result);
  assert.deepEqual(done.rows, whole.rows);
  assert.deepEqual(done.counts, whole.counts);
  assert.match(C.comparisonCsv(done), /Functional differences: Weak spots,device ns1,change,/);
  assert.match(C.comparisonHtml(done, { version: '0' }), /no longer a weak spot/);
});
