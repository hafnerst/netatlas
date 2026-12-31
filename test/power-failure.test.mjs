// A power supply that goes off takes along what has no other supply (analysis/reference.ts `powerlessUnder`): What
// breaks, Weak spots and the simulation decide it alike.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { load, model, withClock } from './helpers.mjs';

const F = load('analysis/failure.js');
const R = load('analysis/reference.js');
const O = load('analysis/onoff.js');
const S = load('analysis/sim/simulation.js');
const FT = load('analysis/sim/failover-time.js');

// two supplies; a PDU on the first; sw has both, srv hangs on the PDU, host on the first supply with a VM; pc has no power line
const NET = `netatlas: 1
devices:
  - id: psu1
    type: power
    interfaces: [{id: o1, stack: opaque}, {id: o2, stack: opaque}, {id: o3, stack: opaque}]
  - id: psu2
    type: power
    interfaces: [{id: o1, stack: opaque}]
  - id: pdu
    type: connection_box
    interfaces: [{id: in, stack: opaque}, {id: o1, stack: opaque}]
    opaque_transit: [{ports: [in, o1]}]
  - id: sw
    type: switch
    interfaces: [{id: p1, vlans: [1]}, {id: p2, vlans: [1]}, {id: p3, vlans: [1]}, {id: pw1, stack: opaque}, {id: pw2, stack: opaque}]
  - id: srv
    type: server
    interfaces: [{id: e, ip: 10.0.0.1/24}, {id: pw, stack: opaque}]
  - id: hv
    type: server
    interfaces: [{id: e, ip: 10.0.0.2/24}, {id: pw, stack: opaque}]
  - id: pc
    type: endpoint
    interfaces: [{id: e, ip: 10.0.0.3/24}]
links:
  - {id: l1, a: "sw:p1", b: "srv:e"}
  - {id: l2, a: "sw:p2", b: "hv:e"}
  - {id: l3, a: "sw:p3", b: "pc:e"}
interconnects:
  - {id: w-pdu, class: power, topology: point_to_point, technology: {name: AC}, endpoints: [{port: "psu1:o1", role: supply}, {port: "pdu:in", role: load}]}
  - {id: w-srv, class: power, topology: point_to_point, technology: {name: AC}, endpoints: [{port: "pdu:o1", role: supply}, {port: "srv:pw", role: load}]}
  - {id: w-hv, class: power, topology: point_to_point, technology: {name: AC}, endpoints: [{port: "psu1:o2", role: supply}, {port: "hv:pw", role: load}]}
  - {id: w-sw1, class: power, topology: point_to_point, technology: {name: AC}, endpoints: [{port: "psu1:o3", role: supply}, {port: "sw:pw1", role: load}]}
  - {id: w-sw2, class: power, topology: point_to_point, technology: {name: AC}, endpoints: [{port: "psu2:o1", role: supply}, {port: "sw:pw2", role: load}]}
`;
const down = (m, refs) => {
  const r = F.simulate(m, refs);
  return m.devices.map((d) => d.id).filter((d) => r.devices.get(d) === 'down').sort();
};
const CASES = [
  [['device:psu1'], ['hv', 'pdu', 'psu1', 'srv'], 'a second supply keeps the switch, a chain is followed, a device without a power line stays on'],
  [['device:psu2'], ['psu2'], 'the switch has its first supply'],
  [['device:psu1', 'device:psu2'], ['hv', 'pdu', 'psu1', 'psu2', 'srv', 'sw'], 'both supplies'],
  [['device:pdu'], ['pdu', 'srv'], 'the PDU alone'],
  [['interconnect:w-pdu'], ['pdu', 'srv'], 'a power cable'],
];

test('what loses its last supply goes down with it: the static analysis and the simulation agree', () => {
  const m = model(NET);
  for (const [refs, want, why] of CASES) {
    assert.deepEqual(down(m, refs), want, `static: ${why}`);
    const s = withClock(new S.Simulation(model(NET)));
    s.runTo(120000);
    for (const r of refs) assert.ok(r.startsWith('device:') ? s.powerOff(r.slice(7)) : s.fail(r), r);
    assert.deepEqual([...s.deviceStates()].filter(([, v]) => v.state === 'off').map(([d]) => d).sort(), want, `simulation: ${why}`);
  }
  const r = F.simulate(m, ['device:psu1']);
  assert.equal(r.why.get('device:srv'), 'no power (pdu is off)');
  assert.deepEqual([...r.powerless.keys()].sort(), ['hv', 'pdu', 'srv']);
  assert.equal(r.why.get('link:l1'), 'srv has no power (pdu is off)');
});

test('in the simulation the power comes back in order, and a device switched off by hand stays off', () => {
  const s = withClock(new S.Simulation(model(NET)));
  s.runTo(120000);
  s.powerOff('hv');
  s.powerOff('psu1');
  assert.match(s.deviceState('srv').text || JSON.stringify(s.deviceState('srv')), /no power \(pdu is off\)/);
  // off for lack of power, then switched off by hand: it stays off; switched on again without power it waits, and never boots
  assert.equal(s.powerOff('srv'), true);
  assert.equal(s.netEvents().find((e) => e.ref === 'device:srv').hosted, undefined);
  assert.equal(s.powerOn('srv'), true, 'switched on without power: it waits');
  assert.ok(s.events().some((e) => e.what === 'Waits for its power') && s.deviceState('srv').state === 'off', 'it says what it waits for');
  s.runTo(s.now + 300000);
  assert.equal(s.deviceState('srv').state, 'off');
  assert.ok(s.netEvents().some((e) => e.ref === 'device:srv' && e.hosted && /no power/.test(e.state)));
  s.powerOn('psu1');
  s.runTo(s.now + 900000);
  assert.deepEqual(['pdu', 'srv', 'sw', 'hv'].map((d) => s.deviceState(d).state), ['operational', 'operational', 'operational', 'off']);
  // a repaired cable gives the power back too
  s.fail('interconnect:w-pdu');
  assert.equal(s.deviceState('srv').state, 'off');
  s.restore('interconnect:w-pdu');
  s.runTo(s.now + 900000);
  assert.equal(s.deviceState('srv').state, 'operational');
});

test('What breaks and Weak spots name the devices without power; the failover time measures them as off', () => {
  const m = model(NET);
  const i = O.onOffImpact(m, ['device:psu1']);
  assert.deepEqual(i.lostDevices, ['hv', 'pdu', 'srv']);
  assert.match(O.impactSentence(i, m), /3 devices lost \(hv, pdu, srv\), all without power/);
  assert.ok(i.pairs.lost > 0);
  const spots = F.singlePointsOfFailure(m);
  assert.deepEqual(spots.find((s) => s.ref === 'device:psu1').powerless, ['hv', 'pdu', 'srv']);
  assert.ok(!spots.some((s) => s.ref === 'device:psu2'));
  const t = FT.failoverTimeline(m, ['device:psu1'], { settleMs: 60000 });
  assert.ok(t.paths.length > 0 && t.paths.every((p) => p.state === 'lost'), JSON.stringify(t.paths));
});

test('a ring of PDUs behind one supply, and one that never had power', () => {
  const box = (id) => `  - {id: ${id}, type: connection_box, interfaces: [{id: a, stack: opaque}, {id: b, stack: opaque}, {id: c, stack: opaque}, {id: d, stack: opaque}], opaque_transit: [{ports: [a, b, c, d]}]}\n`;
  const line = (id, from, to) => `  - {id: ${id}, class: power, topology: point_to_point, technology: {name: DC}, endpoints: [{port: "${from}", role: supply}, {port: "${to}", role: load}]}\n`;
  const ring = model(`netatlas: 1\ndevices:\n  - {id: psu, type: power, interfaces: [{id: o, stack: opaque}]}\n${box('x')}${box('y')}interconnects:\n${line('in', 'psu:o', 'x:a')}${line('xy', 'x:b', 'y:a')}${line('yx', 'y:b', 'x:c')}`);
  assert.deepEqual(down(ring, ['device:psu']), ['psu', 'x', 'y'], 'they do not keep each other up');
  // two supplies that feed each other without passing power through: neither is a source either
  const ups = (id) => `  - {id: ${id}, type: power, interfaces: [{id: a, stack: opaque}, {id: b, stack: opaque}, {id: c, stack: opaque}]}\n`;
  const pair = model(`netatlas: 1\ndevices:\n  - {id: psu, type: power, interfaces: [{id: o, stack: opaque}]}\n${ups('x')}${ups('y')}interconnects:\n${line('in', 'psu:o', 'x:a')}${line('xy', 'x:b', 'y:a')}${line('yx', 'y:b', 'x:c')}`);
  assert.deepEqual(down(pair, ['device:psu']), ['psu', 'x', 'y']);
  const dead = model(`netatlas: 1\ndevices:\n  - {id: psu, type: power, interfaces: [{id: o, stack: opaque}]}\n${box('x')}${box('y')}interconnects:\n${line('xy', 'x:b', 'y:a')}${line('yx', 'y:b', 'x:c')}`);
  assert.deepEqual(down(dead, ['device:psu']), ['psu'], 'what had no power before is not blamed on the failure');
});

test('a long chain of supplies stays fast (each line looked at once)', () => {
  const n = 1000;
  let d = '';
  let ic = '';
  for (let i = 0; i < n; i++) {
    d += `  - {id: b${i}, type: connection_box, interfaces: [{id: a, stack: opaque}, {id: b, stack: opaque}], opaque_transit: [{ports: [a, b]}]}\n`;
    if (i) ic += `  - {id: w${i}, class: power, topology: point_to_point, technology: {name: DC}, endpoints: [{port: "b${i - 1}:b", role: supply}, {port: "b${i}:a", role: load}]}\n`;
  }
  const m = model(`netatlas: 1\ndevices:\n${d}interconnects:\n${ic}`);
  const t0 = performance.now();
  assert.equal(down(m, ['device:b0']).length, n);
  const ms = performance.now() - t0;
  assert.ok(ms < 4000, `${Math.round(ms)} ms`);
});

test('a device with many loads and supplies in one group: the group gets power once, whatever arrives', () => {
  // 38 boxes, each fed over 80 lines from sources and feeding 50 lines of the next one (the shape a review found slow)
  const boxes = 38;
  const L = 80;
  const S = 50;
  let d = '';
  let ic = '';
  let src = 0;
  for (let b = 0; b < boxes; b++) {
    const ports = [...Array(L).keys()].map((i) => `l${i}`).concat([...Array(S).keys()].map((i) => `s${i}`));
    d += `  - {id: b${b}, type: connection_box, interfaces: [${ports.map((x) => `{id: ${x}, stack: opaque}`).join(', ')}], opaque_transit: [{ports: [${ports.join(', ')}]}]}\n`;
    for (let i = 0; i < L; i++) ic += `  - {id: f${b}-${i}, class: power, topology: point_to_point, technology: {name: DC}, endpoints: [{port: "p${src++ % 20}:o${b}-${i}", role: supply}, {port: "b${b}:l${i}", role: load}]}\n`;
  }
  const outs = [...Array(20).keys()].map(() => []);
  for (let k = 0, b = 0; b < boxes; b++) for (let i = 0; i < L; i++) outs[k++ % 20].push(`{id: o${b}-${i}, stack: opaque}`);
  outs.forEach((o, i) => (d += `  - {id: p${i}, type: power, interfaces: [${o.join(', ')}]}\n`));
  let sink = 0;
  for (let b = 0; b < boxes; b++) for (let i = 0; i < S / 10; i++) {
    d += `  - {id: x${sink}, type: sensor, interfaces: [{id: a, stack: opaque}]}\n`;
    ic += `  - {id: g${sink}, class: power, topology: point_to_point, technology: {name: DC}, endpoints: [{port: "b${b}:s${i}", role: supply}, {port: "x${sink++}:a", role: load}]}\n`;
  }
  const m = model(`netatlas: 1\ndevices:\n${d}interconnects:\n${ic}`);
  down(m, ['device:p0']);
  const t0 = performance.now();
  for (let i = 0; i < 20; i++) assert.deepEqual(R.powerlessUnder(m, { devices: new Set([`p${i}`]) }).size, 0);
  const all = R.powerlessUnder(m, { devices: new Set([...Array(20).keys()].map((i) => `p${i}`)) });
  const ms = performance.now() - t0;
  assert.equal(all.size, boxes + sink);
  assert.ok(ms < 1000, `${Math.round(ms)} ms for 21 states`);
});
