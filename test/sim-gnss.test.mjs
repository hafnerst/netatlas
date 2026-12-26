// Satellite time and position in the simulation (analysis/sim/gnss.ts), each verdict beside the static one: the same
// rule (analysis/reference.ts) decides both, the simulation adds time (the holdover runs out) and the protocols (the
// best master clock algorithm elects again, NTP clients learn the stratum, a position is lost and found).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { NAV, SITE } from './gnss-site.mjs';
import { load, model, withClock } from './helpers.mjs';

const S = load('analysis/sim/simulation.js');
const R = load('analysis/reference.js');
const T = load('analysis/timing.js');
const F = load('analysis/failure.js');
const D = load('analysis/dependencies.js');
const EX = load('analysis/sim/experiment.js');
const FT = load('analysis/sim/failover-time.js');
const X = load('analysis/exec-scope.js');

const sim = (text, ms = 120000) => {
  const s = withClock(new S.Simulation(model(text)));
  s.runTo(ms);
  return s;
};
const wait = (s, ms) => s.runTo(s.now + ms);
const clk = (s, d) => s.ptp.clocks.get(d);
const parent = (s, d) => (clk(s, d).parent ? clk(s, d).parent.gmDev : null);
const log = (s, what) => s.events().filter((e) => e.protocol === 'gnss' && (!what || e.what === what));

test('a locked clock announces class 6, an NTP server answers with its stratum: as the static check says', () => {
  const m = model(SITE());
  const s = sim(SITE());
  for (const d of ['gm-a', 'gm-b']) {
    assert.equal(R.referenceState(m, d, 'ptp').mode, 'locked');
    assert.deepEqual([s.referenceState(d, 'ptp').mode, clk(s, d).d0.clockClass], ['locked', 6]);
  }
  assert.deepEqual([T.ptpSource(m, 'plc').chain, parent(s, 'plc')], [['plc', 'gm-a'], 'gm-a']);
  assert.equal(s.timingState('cli', 'ntp').synchronized, true);
  assert.equal(log(s).length, 0, 'nothing to say while every reference is there');
});

test('the antenna off: class 7 for the holdover, then 52; the NTP stratum holds, then 16', () => {
  const m = model(SITE({ gmA: 'holdover: 10min, ', ntp: 'holdover: 5min, ' }));
  const s = sim(SITE({ gmA: 'holdover: 10min, ', ntp: 'holdover: 5min, ' }));
  s.powerOff('ant');
  wait(s, 60000);
  const under = F.simulate(m, ['device:ant']).ctx;
  assert.equal(R.referenceState(m, 'gm-a', 'ptp', under.lost).clockClass, 7);
  assert.deepEqual([clk(s, 'gm-a').d0.clockClass, clk(s, 'gm-b').d0.clockClass], [7, 52]);
  // both say: the clock in holdover is better than the one without one
  assert.deepEqual([T.ptpSource(m, 'plc', under).verdict, T.ptpSource(m, 'plc', under).chain, parent(s, 'plc')], ['partial', ['plc', 'gm-a'], 'gm-a']);
  assert.deepEqual([T.ntpSource(m, 'cli', under).verdict, s.timingState('cli', 'ntp').synchronized], ['partial', true]);
  wait(s, 300000);
  assert.deepEqual([clk(s, 'gm-a').d0.clockClass, s.referenceState('gm-a', 'ntp').stratum], [7, 16], 'NTP holdover is over');
  assert.equal(s.timingState('cli', 'ntp').synchronized, false, 'the client learned it with a response');
  wait(s, 300000);
  assert.equal(clk(s, 'gm-a').d0.clockClass, 52, 'PTP holdover is over');
  assert.equal(s.timingState('gm-a', 'ptp').synchronized, false);
  // a static check on the snapshot knows how long it has been
  const snap = s.snapshot();
  assert.equal(R.referenceState(s.model, 'gm-a', 'ptp', snap.ctx.lost).mode, 'lost');
  s.powerOn('ant');
  wait(s, 180000);
  assert.deepEqual([clk(s, 'gm-a').d0.clockClass, s.referenceState('gm-a', 'ptp').mode, s.timingState('cli', 'ntp').synchronized], [6, 'locked', true]);
});

test('the election moves to the clock that still has its reference, as the static one does', () => {
  const m = model(SITE());
  const s = sim(SITE());
  s.powerOff('psu');
  wait(s, 120000);
  const under = F.simulate(m, ['device:psu']).ctx;
  assert.deepEqual(T.ptpSource(m, 'plc', under).chain, ['plc', 'gm-b']);
  assert.equal(parent(s, 'plc'), 'gm-b');
  // a worse priority1 keeps it out: the degraded clock stays grandmaster, in both
  const stuck = model(SITE({ prioB: 110 }));
  const t = sim(SITE({ prioB: 110 }));
  t.powerOff('psu');
  wait(t, 120000);
  assert.deepEqual(T.ptpSource(stuck, 'plc', F.simulate(stuck, ['device:psu']).ctx).chain, ['plc', 'gm-a']);
  assert.equal(parent(t, 'plc'), 'gm-a');
});

test('a cut interconnect, a shut port: the reference goes as in the what-if, and comes back', () => {
  const m = model(SITE());
  const s = sim(SITE());
  assert.equal(s.fail('interconnect:pps-a'), true);
  assert.deepEqual([s.referenceState('gm-a', 'ptp').mode, R.referenceState(m, 'gm-a', 'ptp', F.simulate(m, ['interconnect:pps-a']).ctx.lost).mode], ['holdover', 'holdover']);
  assert.equal(s.restore('interconnect:pps-a'), true);
  assert.equal(s.referenceState('gm-a', 'ptp').mode, 'locked');
  s.actOpaqueFail('port', 'gm-a:t1');
  assert.equal(s.referenceState('gm-a', 'ptp').mode, 'holdover');
});

test('GNSS faults: lost signal, jamming and spoofing as the rule says; stated resistance holds', () => {
  const s = sim(SITE({ gmA: '' }));
  assert.match(s.gnssFault('plc', 'jammed'), /no GNSS receiver or antenna/);
  for (const kind of ['no-signal', 'jammed', 'spoofed']) {
    assert.equal(s.gnssFault('ant', kind), null);
    assert.equal(s.referenceState('gm-a', 'ptp').mode, 'lost', kind);
    assert.equal(R.referenceState(s.model, 'gm-a', 'ptp', { [{ 'no-signal': 'noSignal', jammed: 'jammed', spoofed: 'spoofed' }[kind]]: new Set(['ant']) }).mode, 'lost', kind);
    assert.equal(s.gnssRestore('ant'), true);
    assert.equal(s.referenceState('gm-a', 'ptp').mode, 'locked');
  }
  assert.equal(s.gnssRestore('ant'), false);
  const hard = sim(SITE({ ant: 'type: crpa, lna: true, powered_by: rf', secure: ', secure: {mode: m_code, signal: m, key: "vault:gnss/m", anti_jam: crpa, anti_spoof: true}' }));
  hard.gnssFault('ant', 'jammed');
  hard.gnssFault('ant', 'spoofed');
  assert.equal(hard.referenceState('gm-a', 'ptp').mode, 'locked');
});

test('a clock that never had its reference holds nothing over; a rebooted one neither', () => {
  const s = sim(SITE());
  s.powerOff('gm-a');
  s.powerOff('ant');
  s.powerOn('gm-a');
  wait(s, 300000);
  assert.deepEqual([s.referenceState('gm-a', 'ptp').mode, clk(s, 'gm-a').d0.clockClass], ['lost', 52]);
});

test('a position is lost with its source and found again, as the static rule says', () => {
  const m = model(NAV());
  const s = sim(NAV(), 30000);
  assert.deepEqual([s.positionState('mc').fix, s.positionState('cam').fix, s.positionState('nav')], [true, true, null]);
  s.gnssFault('nav', 'jammed');
  assert.deepEqual([s.positionState('mc').fix, R.positionState(m, 'mc', { jammed: new Set(['nav']) }).fix], [false, false]);
  assert.deepEqual(log(s, 'position lost').map((e) => e.device), ['cam', 'mc']);
  s.gnssRestore('nav');
  assert.equal(s.positionState('cam').fix, true);
  assert.deepEqual(log(s, 'position restored').map((e) => e.device), ['cam', 'mc']);
  // over IP only: the data has to arrive
  const ip = NAV({ serial: false });
  const u = sim(ip, 30000);
  assert.equal(u.positionState('mc').fix, true);
  u.fail('link:l');
  wait(u, 10000);
  const im = model(ip);
  const dep = D.serviceDependencies(im).find((x) => x.key === 'position:mc');
  assert.deepEqual([u.positionState('mc').fix, D.evaluateDependency(im, dep, F.simulate(im, ['link:l']).ctx).verdict], [false, 'violated']);
});

test('a scoped run decides as the entire model does', () => {
  const m = model(SITE());
  const sub = X.scopedModel(m, X.dependencyScope(m, 'plc'));
  for (const d of ['gm-a', 'gm-b']) assert.equal(R.referenceState(sub, d, 'ptp').mode, R.referenceState(m, d, 'ptp').mode, d);
});

test('experiments: GNSS faults and interconnects as actions, the reference and the position as observations', () => {
  const text =
    SITE({ gmA: 'holdover: 10min, ' }) +
    `experiments:
  - id: g
    name: GNSS
    duration: 20min
    actions:
      - {at: 30s, do: gnss_loss, target: ant, for: 14min}
      - {at: 16min, do: fail, target: pps-a}
    observe:
      - {at: 60s, of: reference, target: gm-a, expect: holdover}
      - {at: 60s, of: timing, target: plc, expect: synchronized}
      - {at: 12min, of: reference, target: gm-a, protocol: ptp, expect: lost}
      - {at: 15min, of: reference, target: gm-a, expect: locked}
      - {at: 17min, of: reference, target: gm-a, expect: holdover}
      - {at: 17min, of: position, target: plc, expect: available}
`;
  const m = model(text);
  assert.deepEqual(m.experiments[0].problems, []);
  const r = new EX.ExperimentRunner(m, m.experiments[0], 'fp').runAll();
  assert.equal(r.actions.length, 3, 'both actions and the end of the first');
  assert.ok(r.actions.every((a) => a.state !== 'refused'), JSON.stringify(r.actions.map((a) => a.text)));
  assert.deepEqual(r.observations.map((o) => o.outcome), ['satisfied', 'satisfied', 'satisfied', 'satisfied', 'satisfied', 'indeterminate']);
});

test('the failover timeline names the references that are lost and the clock that takes over', () => {
  const tl = FT.failoverTimeline(model(SITE()), ['device:psu'], { horizonMs: 60000 });
  const rows = tl.rows.map((r) => `${r.mechanism} ${r.where}`);
  assert.ok(rows.includes('Clock reference lost gm-a (PTP)'), rows.join(' | '));
  assert.ok(rows.includes('PTP grandmaster takeover gm-b'), rows.join(' | '));
  const cut = FT.failoverTimeline(model(SITE()), ['interconnect:pps-a'], { horizonMs: 30000 });
  assert.deepEqual(cut.off, ['interconnect:pps-a']);
  const lost = cut.rows.find((r) => r.where === 'gm-a (PTP)');
  assert.deepEqual([lost.detectMs, lost.boundMs], [0, 4 * 3600000]);
});
