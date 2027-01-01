// Data, signal and power lines switched off in Analyze (analysis/wire-loss.ts, analysis/onoff.ts): what each takes along,
// the same answer as the simulation's illustrative data, and the weak spots.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { load, model, root, withClock } from './helpers.mjs';

const F = load('analysis/failure.js');
const O = load('analysis/onoff.js');
const W = load('analysis/wire-loss.js');
const IC = load('model/interconnect.js');
const S = load('analysis/sim/simulation.js');

const sys = (id, ports, more = '') => `  - {id: ${id}, type: system, purpose: host, interfaces: [${ports.map((p) => `{id: ${p}, stack: opaque}`).join(', ')}]${more}}\n`;
// a controller on a bus with two targets; a fabric switch between a and b; a trigger from mc to las (two lines) and a probe; mc's power
const NET = `netatlas: 1
title: rig
devices:
${sys('ctl', ['bus'])}${sys('m1', ['bus'])}${sys('m2', ['bus'])}${sys('a', ['f'])}${sys('b', ['f'])}${sys('fsw', ['p', 'q'], ', opaque_transit: [{ports: [p, q]}]')}${sys('mc', ['t', 'pw'])}${sys('las', ['t'])}${sys('scope', ['t'])}  - {id: psu, type: power, interfaces: [{id: o, stack: opaque}]}
interconnects:
  - {id: bus, topology: shared, technology: {name: RS-485}, access: controller_target, endpoints: [{port: "ctl:bus", role: controller}, {port: "m1:bus", role: target}, {port: "m2:bus", role: target}]}
  - {id: fa, topology: point_to_point, technology: {name: SRIO}, endpoints: [{port: "a:f"}, {port: "fsw:p"}]}
  - {id: fb, topology: point_to_point, technology: {name: SRIO}, endpoints: [{port: "b:f", data: receive}, {port: "fsw:q"}]}
  - {id: trig, class: signal, topology: shared, technology: {name: TTL trigger}, endpoints: [{port: "mc:t", data: send}, {port: "las:t", data: receive}, {port: "scope:t", role: monitor}]}
  - {id: pw, class: power, topology: point_to_point, technology: {name: 24 V DC}, endpoints: [{port: "psu:o", role: supply}, {port: "mc:pw", role: load}]}
`;
const said = (m, refs) => O.onOffImpact(m, refs).wires.losses.map((l) => `${W.wireLossText(l)}: ${l.devices.map((d) => `${d.device}<${d.from.join('+')}`).join(' ')}`);

test('what each line takes along: a bus its controller and targets (never target to target), a fabric line what is behind the switch, a trigger its input and the probe, a power line its device and so that device’s signal', () => {
  const m = model(NET);
  assert.deepEqual(said(m, ['interconnect:bus']), ['RS-485 data lost for 3 devices: ctl<m1+m2 m1<ctl m2<ctl']);
  assert.deepEqual(said(m, ['interconnect:fa']), ['SRIO data lost for 1 device: b<a'], 'one way only: b sends nothing');
  assert.deepEqual(said(m, ['device:fsw']), ['SRIO data lost for 1 device: b<a']);
  assert.deepEqual(said(m, ['device:m1']), ['RS-485 data partly lost for 1 device: ctl<m1'], 'the other target is still heard; what is off itself is not counted');
  assert.deepEqual(said(m, ['interconnect:trig']), ['TTL trigger signal lost for 2 devices: las<mc scope<mc']);
  const p = O.onOffImpact(m, ['interconnect:pw']);
  assert.deepEqual(p.lostDevices, ['mc']);
  assert.deepEqual(p.wires.losses.map(W.wireLossText), ['TTL trigger signal lost for 2 devices']);
  assert.equal(O.impactSentence(p, m), 'With pw off: 1 device lost (mc), without power; signals lost for 2 devices.');
  assert.equal(O.impactSentence(O.onOffImpact(m, ['interconnect:bus']), m), 'With bus off: data lost for 3 devices.');
});

test('a signal stays while another output drives it; the order of what is off never matters', () => {
  const two = model(NET.replace('{port: "las:t", data: receive}', '{port: "las:t", data: receive}, {port: "gen:t", data: send}').replace('  - {id: psu,', `${sys('gen', ['t'])}  - {id: psu,`));
  assert.deepEqual(said(two, ['device:mc']), ['TTL trigger signal partly lost for 2 devices: las<mc scope<mc']);
  assert.deepEqual(said(two, ['device:mc', 'device:gen']), said(two, ['device:gen', 'device:mc']));
  assert.deepEqual(said(two, ['device:gen', 'device:mc']), ['TTL trigger signal lost for 2 devices: las<gen+mc scope<gen+mc']);
});

test('data is lost exactly where the simulation’s illustrative data no longer arrives', () => {
  for (const refs of [['interconnect:bus'], ['interconnect:fa'], ['interconnect:fb'], ['device:fsw'], ['device:m1'], ['device:ctl']]) {
    const m = model(NET);
    const lost = new Set();
    for (const l of O.onOffImpact(m, refs).wires.losses) if (l.cls === 'data') for (const d of l.devices) for (const f of d.from) lost.add(`${f} ${d.device}`);
    const s = withClock(new S.Simulation(model(NET)));
    s.runTo(120000);
    for (const r of refs) assert.ok(r.startsWith('device:') ? s.powerOff(r.slice(7)) : s.fail(r), r);
    let sent = 0;
    for (const [from, to, by] of [['ctl:bus', 'm1:bus', 'ctl:bus'], ['m1:bus', 'ctl:bus', 'ctl:bus'], ['m2:bus', 'ctl:bus', 'ctl:bus'], ['a:f', 'b:f', 'a:f']]) {
      assert.ok(Array.isArray(IC.opaqueRoute(m.index, from, to, by)), 'a way in the model');
      const [f, t] = [from.split(':')[0], to.split(':')[0]];
      if (refs.includes('device:' + t)) continue;
      const act = s.actOpaque({ initiator: by, from, to: [to], count: 1, interval: 0, size: 8 });
      s.runTo(s.now + 1000);
      const run = act.opaque;
      assert.equal(run.delivered === 0, lost.has(`${f} ${t}`), `${refs}: ${from} → ${to}`);
      sent++;
    }
    assert.ok(sent >= 2);
  }
});

test('the weak spots: every interconnect is a candidate; a line counts who loses data, a signal or power, a device only what it passes on between others', () => {
  const m = model(NET);
  const spots = Object.fromEntries(F.singlePointsOfFailure(m).map((s) => [s.ref, s]));
  assert.deepEqual(spots['interconnect:bus'].wires, ['ctl', 'm1', 'm2']);
  assert.deepEqual(spots['interconnect:pw'].powerless, ['mc']);
  assert.deepEqual(spots['device:fsw'].wires, ['b'], 'the switch in the middle');
  assert.equal(spots['device:ctl'], undefined, 'the source itself is off: nobody is cut off from another');
  assert.equal(spots['device:scope'], undefined);
});

test('what can be switched: an interconnect too, an unknown one not; turning one off changes nothing in the model', () => {
  const m = model(NET);
  assert.ok(O.switchable(m, 'interconnect:pw') && !O.switchable(m, 'interconnect:nope') && !O.switchable(m, 'iface:mc:pw'));
  const before = JSON.stringify(m.interconnects);
  O.onOffImpact(m, ['interconnect:pw']);
  assert.equal(JSON.stringify(m.interconnects), before);
});

test('bounded: a large model says that connections are left out, in time', () => {
  const n = 400;
  const ids = Array.from({ length: n }, (_, i) => `d${i}`);
  const big = model(`netatlas: 1\ndevices:\n${ids.map((d) => sys(d, ['p'])).join('')}interconnects:\n  - {id: bus, topology: shared, technology: {name: CAN}, endpoints: [${ids.map((d) => `{port: "${d}:p"}`).join(', ')}]}\n`);
  const w = O.onOffImpact(big, ['interconnect:bus']).wires;
  assert.equal(w.more, true);
  assert.ok(w.losses[0].devices.length > 0);
});

test('every public example: each interconnect can be switched off and says something, or nothing uses it', () => {
  let n = 0;
  const silent = [];
  for (const f of readdirSync(join(root, 'examples')).filter((x) => x.endsWith('.yaml'))) {
    const m = model(readFileSync(join(root, 'examples', f), 'utf8'));
    for (const ic of m.interconnects) {
      n++;
      const i = O.onOffImpact(m, ['interconnect:' + ic.id]);
      if (!i.wires.losses.length && !i.lostDevices.length) silent.push(`${f} ${ic.id}`);
    }
  }
  assert.ok(n >= 25, `${n} interconnects`);
  assert.deepEqual(silent, []);
});
