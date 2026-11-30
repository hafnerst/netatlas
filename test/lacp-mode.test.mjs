// LACP mode (IEEE 802.1AX Actor_Activity): a passive aggregate sends LACPDUs
// only after it has heard one; two passive ends never bundle, and the status
// says why. The default (active) is today's behaviour.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { load, model } from './helpers.mjs';

const S = load('analysis/sim/simulation.js');

const LAG = (m1, m2) => `netatlas: 1
title: lag
devices:
  - id: sw1
    type: switch
    interfaces: [{id: p1}, {id: p2}]
    logical_interfaces: [{id: po1, type: virtual, members: [p1, p2], vlans: [10]${m1 ? `, simulation: {lacp_mode: ${m1}}` : ''}}]
  - id: sw2
    type: switch
    interfaces: [{id: p1}, {id: p2}]
    logical_interfaces: [{id: po1, type: virtual, members: [p1, p2], vlans: [10]${m2 ? `, simulation: {lacp_mode: ${m2}}` : ''}}]
links:
  - {id: a, a: "sw1:p1", b: "sw2:p1"}
  - {id: b, a: "sw1:p2", b: "sw2:p2"}
`;
const rows = (s, dev) => s.status().filter((x) => x.protocol === 'lacp' && x.device === dev);
const firstPdu = (s, dev) => s.events().find((e) => e.kind === 'message' && e.protocol === 'lacp' && e.device === dev);

test('LACP mode: passive + active bundles; the passive end sends its first LACPDU only after the active one’s', () => {
  const s = new S.Simulation(model(LAG('passive', 'active')));
  s.runTo(60000);
  for (const d of ['sw1', 'sw2']) assert.ok(rows(s, d).every((x) => x.state === 'Collecting / Distributing'), d);
  const a = firstPdu(s, 'sw2');
  const p = firstPdu(s, 'sw1');
  assert.ok(a && p && p.t > a.t, `passive sw1 first sends at ${p && p.t}, after active sw2 at ${a && a.t}`);
});

test('LACP mode: passive + passive never bundles, and the status says why', () => {
  const s = new S.Simulation(model(LAG('passive', 'passive')));
  s.runTo(120000);
  for (const d of ['sw1', 'sw2']) {
    for (const x of rows(s, d)) {
      assert.equal(x.state, 'Detached', `${d} ${x.name}`);
      assert.match(x.detail, /both ends are passive/);
    }
  }
  assert.equal(s.events().filter((e) => e.kind === 'message' && e.protocol === 'lacp').length, 0, 'nobody sends the first LACPDU');
  assert.ok(s.events().some((e) => e.what === 'not bundled' && /both ends are passive/.test(e.detail)));
});

test('LACP mode: the default is active (both ends bundle, as before), and the key is validated', () => {
  const s = new S.Simulation(model(LAG('', '')));
  s.runTo(60000);
  for (const d of ['sw1', 'sw2']) assert.ok(rows(s, d).every((x) => x.state === 'Collecting / Distributing'), d);
  assert.throws(() => model(LAG('sometimes', '')), /lacp_mode/);
});

test('LACP mode: a passive member goes quiet again when its link goes down, and bundles again after the link is back', () => {
  const s = new S.Simulation(model(LAG('passive', 'active')));
  s.runTo(60000);
  s.fail('link:a');
  s.runTo(70000);
  assert.equal(rows(s, 'sw1').find((x) => / p1 /.test(x.name)).state, 'Detached');
  s.restore('link:a');
  s.runTo(150000);
  assert.ok(rows(s, 'sw1').every((x) => x.state === 'Collecting / Distributing'));
});

test('LACP wait_while (2 s): a member is attached 2 s after it first heard its partner, not at once', () => {
  const s = new S.Simulation(model(LAG('', '')));
  s.runTo(60000);
  const att = s.events().find((e) => e.kind === 'state' && e.device === 'sw1' && e.what === 'Attached');
  const heard = s.events().find((e) => e.kind === 'message' && e.protocol === 'lacp' && e.device === 'sw2');
  assert.ok(att && heard);
  assert.ok(att.t - heard.t >= 2000, `attached ${att.t - heard.t} ms after the first LACPDU`);
});
