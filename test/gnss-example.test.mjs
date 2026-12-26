// The public example gnss-timing-position.yaml: what its comments and examples/README.md say of it holds. Time (two
// servers, a civil antenna they share, a military receiver as the second reference) and position (serial and NMEA).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { example, load, validate } from './helpers.mjs';

const R = load('analysis/reference.js');
const X = load('analysis/expectations.js');
const EX = load('analysis/sim/experiment.js');
const Y = load('yaml/parse.js');
const W = load('yaml/write.js');
const { Simulation } = load('analysis/sim/simulation.js');

const result = validate.loadModel(example('gnss-timing-position.yaml'));
const model = result.model;
const off = (...devices) => ({ devices: new Set(devices) });
const clocks = (loss) => ['gm-a', 'gm-b'].map((d) => [R.referenceState(model, d, 'ptp', loss), R.referenceState(model, d, 'ntp', loss)]);
const fixes = (loss) => ['mc', 'cam'].map((d) => R.positionState(model, d, loss).fix);

test('it loads clean, and has both civil and military reception and both uses', () => {
  assert.deepEqual([result.errors, result.warnings, result.findings], [[], [], []]);
  assert.equal(model.asOf, '2026-12-01');
  assert.deepEqual(model.devices.filter((d) => d.gnss).map((d) => [d.id, d.gnss.mode, !!d.gnss.secure]), [['rx-mil', 'timing', true], ['gm-a', 'timing', false], ['gm-b', 'timing', false], ['rx-nav', 'position', false]]);
  assert.deepEqual(R.positionConsumers(model), ['cam', 'mc']);
});

test('time: the second reference takes over from the civil antenna; without both the servers hold their time', () => {
  assert.deepEqual(clocks({}).map(([p, n]) => [p.mode, p.using, p.clockClass, n.stratum]), [['locked', 0, 6, 1], ['locked', 0, 6, 1]]);
  assert.deepEqual(clocks(off('ant-civ')).map(([p, n]) => [p.mode, p.using, p.clockClass, n.stratum]), [['locked', 1, 6, 1], ['locked', 1, 6, 1]]);
  assert.deepEqual(clocks(off('ant-civ', 'rx-mil')).map(([p, n]) => [p.mode, p.clockClass, n.mode]), [['holdover', 7, 'holdover'], ['holdover', 7, 'holdover']]);
  assert.deepEqual(clocks({ jammed: new Set(['ant-civ', 'ant-mil']) }).map(([p]) => [p.mode, p.using]), [['locked', 1], ['locked', 1]], 'the military receiver resists, as stated');
  const hours = (d, h) => R.referenceState(model, d, 'ptp', off('ant-civ', 'rx-mil'), { lostFor: h * 3600000 }).clockClass;
  assert.deepEqual([hours('gm-a', 5), hours('gm-b', 5), hours('gm-a', 25)], [7, 52, 52], 'the rubidium server holds longer');
});

test('position: both consumers lose it with the vehicle’s antenna, and with nothing of the time side', () => {
  assert.deepEqual(fixes({}), [true, true]);
  assert.deepEqual(fixes(off('ant-nav')), [false, false]);
  assert.deepEqual(fixes(off('ant-civ', 'ant-mil', 'rx-mil', 'ups-a', 'ups-b')), [true, true]);
  assert.deepEqual(clocks(off('ant-nav')).map(([p]) => p.mode), ['locked', 'locked']);
});

test('its expectations are satisfied', () => {
  assert.equal(model.expectations.length, 4);
  assert.deepEqual(X.evaluateExpectations(model).results.map((e) => [e.id, e.verdict]), model.expectations.map((e) => [e.id, 'satisfied']));
});

test('in the simulation gm-a is the grandmaster for shelter and vehicle, gm-b takes over, and the camera gets its data', () => {
  const s = new Simulation(model);
  const settle = (ms) => s.runTo(s.now + ms);
  settle(40000);
  assert.equal(s.ptp.grandmaster(0), 'gm-a');
  for (const d of ['radio', 'mc']) assert.equal(s.ptp.clocks.get(d).state, 'synchronized', d);
  assert.equal(s.ptp.clocks.get('gm-b').state, 'passive', 'a clock of class 6 never follows another (IEEE 1588-2008, 9.3.3)');
  const nmea = s.events().filter((e) => e.protocol === 'nmea' && e.kind === 'message' && e.what === 'Position data');
  assert.ok(nmea.length > 0, 'position data over IP');
  s.powerOff('gm-a');
  settle(30000);
  assert.equal(s.ptp.grandmaster(0), 'gm-b');
});

test('its saved experiments pass, the same on every run, and it is written as the writer writes it', () => {
  assert.deepEqual(model.experiments.map((x) => x.id), ['civil-antenna', 'jamming', 'vehicle-receiver']);
  for (const x of model.experiments) {
    assert.deepEqual(x.problems, [], x.id);
    const run = () => new EX.ExperimentRunner(model, x, 'fp').runAll();
    const r = run();
    assert.ok(r.actions.every((a) => a.state === 'submitted'), x.id);
    assert.deepEqual(r.observations.map((o) => o.outcome), x.observations.map(() => 'satisfied'), x.id);
    assert.deepEqual(run(), r, x.id);
  }
  const text = example('gnss-timing-position.yaml');
  assert.equal(W.stringifyYaml(Y.parseYaml(text)), text);
});

test('what the experiments’ descriptions say and no observation reads: gm-a stays grandmaster in holdover, class 7, stratum 1', () => {
  const s = new Simulation(model);
  const settle = (ms) => s.runTo(s.now + ms);
  settle(60000);
  assert.equal(s.gnssFault('ant-civ', 'no-signal'), null);
  s.fail('interconnect:irig-a');
  settle(120000);
  assert.equal(s.ptp.grandmaster(0), 'gm-a');
  assert.deepEqual(['gm-a', 'gm-b'].map((d) => s.ptp.clocks.get(d).d0.clockClass), [7, 6]);
  assert.equal(s.referenceState('gm-a', 'ntp').stratum, 1);
});
