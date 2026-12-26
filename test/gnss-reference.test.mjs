// Satellite time and position: the one rule of analysis/reference.ts (which reference a clock has, which position a
// consumer), and what the static analysis makes of it (timing.ts, dependencies.ts, failure.ts, the checks).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { load, validate } from './helpers.mjs';

const R = load('analysis/reference.js');
const T = load('analysis/timing.js');
const D = load('analysis/dependencies.js');
const F = load('analysis/failure.js');
const W = load('analysis/whatif.js');

const model = (text) => {
  const r = validate.loadModel(text);
  assert.deepEqual(r.errors.map((e) => `${e.path}: ${e.message}`), [], 'the format is valid');
  return r.model;
};
const findings = (text) => validate.loadModel(text).findings;
const set = (...x) => new Set(x);

/** A receiver with a split antenna cable, two grandmasters, an NTP server, a slave; a mobile receiver and its consumers. */
const SITE = ({ ant = 'lna: true, powered_by: rf', gmA = 'holdover: 4h, ', gmB = '', prioB = 100, ntp = 'holdover: 1h, ', secure = '', extra = '', ics = '', top = '' } = {}) => `netatlas: 1
${top}networks:
  - {id: lan, cidr: 10.0.0.0/24}
devices:
  - {id: ant, type: sensor, kind: gnss_antenna, antenna: {${ant}}, interfaces: [{id: rf, stack: opaque, signal_role: gnss_rf}, {id: dc, stack: opaque}]}
  - id: rx
    type: gnss_receiver
    services: {gnss: {constellations: [gps, galileo], bands: [L1, E1], mode: timing${secure}}}
    interfaces: [{id: rf, stack: opaque, signal_role: gnss_rf}, {id: pps1, stack: opaque, signal_role: pps}, {id: pps2, stack: opaque, signal_role: pps}, {id: dc, stack: opaque}]
  - id: gm-a
    type: server
    services:
      ptp: {clock: ordinary, profile: default_e2e_udp4, domain: 0, interfaces: [e0], role: source_capable, priority1: 100, clock_class: 6, ${gmA}reference: [{kind: pps, via: t1}]}
      ntp: {stratum: 1, ${ntp}reference: [{kind: ptp}]}
    interfaces: [{id: e0, ip: 10.0.0.1/24}, {id: t1, stack: opaque, signal_role: pps}]
  - id: gm-b
    type: gnss_receiver
    services:
      ptp: {clock: ordinary, profile: default_e2e_udp4, domain: 0, interfaces: [e0], role: source_capable, priority1: ${prioB}, priority2: 200, clock_class: 6, ${gmB}reference: [{kind: gnss}, {kind: pps, via: t1}]}
    interfaces: [{id: e0, ip: 10.0.0.2/24}, {id: rf, stack: opaque, signal_role: gnss_rf}, {id: t1, stack: opaque, signal_role: pps}]
  - id: plc
    type: controller
    services:
      ptp: {clock: ordinary, profile: default_e2e_udp4, domain: 0, interfaces: [e0], role: receiver_only}
    interfaces: [{id: e0, ip: 10.0.0.3/24}]
  - {id: cli, type: server, services: {ntp: {upstreams: [10.0.0.1]}}, interfaces: [{id: e0, ip: 10.0.0.4/24}]}
  - id: sw
    type: switch
    interfaces: [{id: p1, vlans: 1}, {id: p2, vlans: 1}, {id: p3, vlans: 1}, {id: p4, vlans: 1}]
  - {id: psu, type: power, interfaces: [{id: o1, stack: opaque}, {id: o2, stack: opaque}]}
${extra}links:
  - {id: l1, a: "gm-a:e0", b: "sw:p1"}
  - {id: l2, a: "gm-b:e0", b: "sw:p2"}
  - {id: l3, a: "plc:e0", b: "sw:p3"}
  - {id: l4, a: "cli:e0", b: "sw:p4"}
interconnects:
  - id: rf
    class: signal
    topology: point_to_point
    technology: {name: coax}
    endpoints: [{port: "ant:rf", data: send}, {port: "rx:rf", data: receive}, {port: "gm-b:rf", data: receive}]
    parts:
      - {adapter: Amplifier 20 dB}
      - {split: 1 to 2, legs: [{end: "rx:rf"}, {end: "gm-b:rf"}]}
  - {id: pps-a, class: signal, topology: point_to_point, technology: {name: TTL}, endpoints: [{port: "rx:pps1", data: send}, {port: "gm-a:t1", data: receive}]}
  - {id: pps-b, class: signal, topology: point_to_point, technology: {name: TTL}, endpoints: [{port: "rx:pps2", data: send}, {port: "gm-b:t1", data: receive}]}
  - {id: dc-rx, class: power, topology: point_to_point, technology: {name: 24 V DC}, endpoints: [{port: "psu:o1", role: supply}, {port: "rx:dc", role: load}]}
${ics}`;

const ptp = (m, d, loss, o) => R.referenceState(m, d, 'ptp', loss, o);

test('a reference is followed from the port over the receiver and the split cable to the antenna', () => {
  const m = model(SITE());
  const a = ptp(m, 'gm-a');
  assert.deepEqual([a.mode, a.using, a.clockClass, a.inputs[0].source, a.inputs[0].receiver, a.inputs[0].antennas], ['locked', 0, 6, 'rx', 'rx', ['ant']]);
  for (const r of ['device:rx', 'device:ant', 'device:psu', 'interconnect:rf', 'interconnect:pps-a', 'interconnect:dc-rx']) assert.ok(a.refs.includes(r), r);
  const b = ptp(m, 'gm-b');
  assert.deepEqual([b.mode, b.using, b.inputs.map((x) => x.usable)], ['locked', 0, [true, true]]);
  assert.equal(ptp(m, 'plc'), null, 'a clock that only receives is no source');
  assert.equal(R.referenceState(m, 'cli', 'ntp'), null, 'a client is no source');
});

test('each element of the way takes the reference away; the first usable one is used', () => {
  const m = model(SITE());
  const lost = (loss) => [ptp(m, 'gm-a', loss).mode, ptp(m, 'gm-b', loss).mode, ptp(m, 'gm-b', loss).using];
  assert.deepEqual(lost({ devices: set('ant') }), ['holdover', 'lost', undefined]);
  assert.deepEqual(lost({ interconnects: set('rf') }), ['holdover', 'lost', undefined]);
  assert.deepEqual(lost({ interconnects: set('pps-a') }), ['holdover', 'locked', 0]);
  assert.deepEqual(lost({ devices: set('psu') }), ['holdover', 'locked', 0], 'the receiver without power, not the grandmaster with a receiver of its own');
  assert.deepEqual(lost({ interconnects: set('dc-rx') }), ['holdover', 'locked', 0]);
  assert.deepEqual(lost({ detached: set('rf|gm-b:rf') }), ['locked', 'locked', 1], 'its own antenna cable is off: the second reference');
  assert.deepEqual(lost({ ports: set('gm-a:t1') }), ['holdover', 'locked', 0]);
  assert.deepEqual(lost({ noSignal: set('rx') }), ['holdover', 'locked', 0]);
  assert.deepEqual(lost({ devices: set('gm-b') }), ['locked', 'lost', undefined]);
});

test('class 6, then 7 for the stated holdover, then 52; without a holdover 52 at once; never in holdover without a reference before', () => {
  const m = model(SITE());
  const loss = { devices: set('ant') };
  const h = 3600000;
  const at = (lostFor) => [ptp(m, 'gm-a', loss, { lostFor }).mode, ptp(m, 'gm-a', loss, { lostFor }).clockClass];
  assert.deepEqual([at(0), at(4 * h - 1), at(4 * h)], [['holdover', 7], ['holdover', 7], ['lost', 52]]);
  assert.match(ptp(m, 'gm-a', loss).text, /holds its time for 4 h as stated \(clock class 7\), then clock class 52/);
  const b = ptp(m, 'gm-b', loss);
  assert.equal(b.clockClass, 52);
  assert.match(b.text, /states no holdover/);
  assert.equal(ptp(m, 'gm-a', loss, { wasLocked: false }).clockClass, 52);
  const n = (lostFor) => R.referenceState(m, 'gm-a', 'ntp', loss, { lostFor }).stratum;
  assert.deepEqual([n(0), n(h)], [1, 16], 'NTP: its stratum in holdover, then 16');
});

test('no reference stated is taken as given; free running claims no lock', () => {
  const m = model(SITE({ gmA: 'reference_x' }).replace('reference_xreference: [{kind: pps, via: t1}]', 'variance: 1').replace('stratum: 1, holdover: 1h, reference: [{kind: ptp}]', 'stratum: 1'));
  assert.deepEqual([ptp(m, 'gm-a').mode, ptp(m, 'gm-a').clockClass, ptp(m, 'gm-a', { devices: set('ant') }).mode], ['given', 6, 'given']);
  const free = model(SITE({ gmA: '' }).replace('reference: [{kind: pps, via: t1}]', 'reference: [{kind: free_running}]'));
  assert.deepEqual([ptp(free, 'gm-a').mode, ptp(free, 'gm-a').clockClass], ['free_running', 248]);
});

test('jamming and spoofing: lost, unless the receiver states that it resists them (said as stated)', () => {
  const open = model(SITE({ gmA: '' }));
  const a = ptp(open, 'gm-a', { jammed: set('ant') });
  assert.deepEqual([a.mode, a.inputs[0].fault], ['lost', 'jammed']);
  assert.equal(ptp(open, 'gm-a', { spoofed: set('ant') }).inputs[0].fault, 'spoofed');
  assert.equal(ptp(open, 'gm-a', { spoofed: set('rx') }).inputs[0].fault, 'spoofed');
  const hard = model(SITE({ ant: 'type: crpa, lna: true, powered_by: rf', secure: ', secure: {mode: m_code, signal: m, key: "vault:gnss/m", anti_jam: crpa, anti_spoof: true}' }));
  for (const loss of [{ jammed: set('ant') }, { spoofed: set('ant') }, { spoofed: set('rx') }]) {
    const s = ptp(hard, 'gm-a', loss);
    assert.equal(s.mode, 'locked');
    assert.ok(s.stated.some((x) => /as stated/.test(x)));
  }
  // (gm-b has a receiver of its own that states nothing)
  assert.equal(R.receiverState(hard, 'gm-b', { jammed: set('ant') }).fault, 'jammed');
});

test('an antenna with an amplifier needs power: over the RF cable, or by a line that leads to a supply', () => {
  assert.equal(ptp(model(SITE({ ant: 'lna: false' })), 'gm-a').mode, 'locked');
  const none = SITE({ ant: 'lna: true' });
  assert.equal(ptp(model(none), 'gm-a').mode, 'lost');
  assert.deepEqual(findings(none).filter((f) => f.check === 'antenna-unpowered').length, 1);
  const line = SITE({ ant: 'lna: true', ics: '  - {id: dc-ant, class: power, topology: point_to_point, technology: {name: 5 V DC}, endpoints: [{port: "psu:o2", role: supply}, {port: "ant:dc", role: load}]}\n' });
  const m = model(line);
  assert.equal(ptp(m, 'gm-a').mode, 'locked');
  assert.equal(ptp(m, 'gm-a', { interconnects: set('dc-ant') }).mode, 'holdover');
  assert.equal(findings(line).filter((f) => f.check === 'antenna-unpowered').length, 0);
});

test('power through a distribution box: lost with the supply behind it, kept by a second feed', () => {
  const box = (two) => `netatlas: 1
devices:
  - {id: a, type: power, interfaces: [{id: o, stack: opaque}]}
  - {id: b, type: power, interfaces: [{id: o, stack: opaque}]}
  - {id: pdu, type: power, kind: pdu, interfaces: [{id: i1, stack: opaque}, {id: i2, stack: opaque}, {id: o, stack: opaque}], opaque_transit: [{ports: [i1, i2, o]}]}
  - {id: rx, type: gnss_receiver, interfaces: [{id: dc, stack: opaque}]}
interconnects:
  - {id: pa, class: power, topology: point_to_point, technology: {name: AC}, endpoints: [{port: "a:o", role: supply}, {port: "pdu:i1", role: load}]}
${two ? '  - {id: pb, class: power, topology: point_to_point, technology: {name: AC}, endpoints: [{port: "b:o", role: supply}, {port: "pdu:i2", role: load}]}\n' : ''}  - {id: pr, class: power, topology: point_to_point, technology: {name: AC}, endpoints: [{port: "pdu:o", role: supply}, {port: "rx:dc", role: load}]}
`;
  const one = model(box(false));
  const two = model(box(true));
  assert.deepEqual([R.powerState(one, 'rx').live, R.powerState(one, 'rx', { devices: set('a') }).live, R.powerState(two, 'rx', { devices: set('a') }).live, R.powerState(two, 'rx', { devices: set('pdu') }).live], [true, false, true, false]);
  assert.equal(R.powerState(one, 'a').modelled, false);
});

test('clocks that take their time from each other have none; one with a source of its own gives it to the others', () => {
  const ring = (more) => `netatlas: 1
devices:
${['x', 'y'].map((d) => `  - {id: ${d}, type: server, services: {ntp: {stratum: 1, reference: [{kind: irig_b, via: in}${d === 'x' ? more : ''}]}}, interfaces: [{id: in, stack: opaque, signal_role: irig_b}, {id: out, stack: opaque, signal_role: irig_b}, {id: rf, stack: opaque, signal_role: gnss_rf}]}`).join('\n')}
  - {id: ant, type: sensor, kind: gnss_antenna, interfaces: [{id: rf, stack: opaque}]}
interconnects:
  - {id: xy, class: signal, topology: point_to_point, technology: {name: IRIG-B}, endpoints: [{port: "x:out", data: send}, {port: "y:in", data: receive}]}
  - {id: yx, class: signal, topology: point_to_point, technology: {name: IRIG-B}, endpoints: [{port: "y:out", data: send}, {port: "x:in", data: receive}]}
  - {id: rf, class: signal, topology: point_to_point, technology: {name: coax}, endpoints: [{port: "ant:rf", data: send}, {port: "x:rf", data: receive}]}
`;
  // (a device with an RF port has a receiver of its own, so its outputs are the receiver's: take the port away for the ring)
  const bare = ring('').replaceAll(', {id: rf, stack: opaque, signal_role: gnss_rf}', '').replace(/ {2}- \{id: rf, class.*\n/, '').replace(/ {2}- \{id: ant.*\n/, '');
  const m = model(bare);
  assert.deepEqual(['x', 'y'].map((d) => R.referenceState(m, d, 'ntp').mode), ['lost', 'lost']);
  const g = model(ring(', {kind: gnss, via: rf}'));
  assert.deepEqual([R.referenceState(g, 'x', 'ntp').mode, R.referenceState(g, 'y', 'ntp').mode], ['locked', 'locked']);
  assert.equal(R.referenceState(g, 'x', 'ntp', { devices: set('ant') }).mode, 'lost');
});

// ------------------------------------------------------------------ position

const NAV = ({ mode = 'position', rel = 'protocol: nmea, endpoints: ["mc:e0", "nav:e0"]', serial = true } = {}) => `netatlas: 1
devices:
  - {id: ant, type: sensor, kind: gnss_antenna, interfaces: [{id: rf, stack: opaque}]}
  - id: nav
    type: gnss_receiver
    services: {gnss: {constellations: [gps], mode: ${mode}}}
    interfaces: [{id: e0, ip: 10.0.0.1/24}, {id: rf, stack: opaque, signal_role: gnss_rf}, {id: ser, stack: opaque, signal_role: nav}]
  - {id: mc, type: server, interfaces: [{id: e0, ip: 10.0.0.2/24}, {id: ser, stack: opaque, signal_role: nav}, {id: out, stack: opaque, signal_role: nav}]}
  - {id: cam, type: endpoint, kind: camera, interfaces: [{id: ser, stack: opaque, signal_role: nav}]}
links:
  - {id: l, a: "nav:e0", b: "mc:e0"}
relations:
  - {id: pos, ${rel}}
interconnects:
  - {id: rf, class: signal, topology: point_to_point, technology: {name: coax}, endpoints: [{port: "ant:rf", data: send}, {port: "nav:rf", data: receive}]}
${serial ? '  - {id: s1, topology: point_to_point, technology: {name: RS-422}, endpoints: [{port: "nav:ser", data: send}, {port: "mc:ser", data: receive}]}\n' : ''}  - {id: s2, topology: point_to_point, technology: {name: RS-422}, endpoints: [{port: "mc:out", data: send}, {port: "cam:ser", data: receive}]}
`;

test('position consumers are derived; a consumer passes its position on while it has one', () => {
  const m = model(NAV());
  assert.deepEqual(R.positionConsumers(m), ['cam', 'mc']);
  const mc = R.positionState(m, 'mc');
  assert.deepEqual([mc.fix, mc.using, mc.inputs.map((x) => [x.kind, x.id, x.source])], [true, 0, [['port', 'ser', 'nav'], ['relation', 'pos', 'nav']]]);
  assert.equal(R.positionState(m, 'cam').fix, true);
  assert.equal(R.positionState(m, 'nav'), null);
  assert.deepEqual([R.positionState(m, 'mc', { interconnects: set('s1') }).using, R.positionState(m, 'cam', { interconnects: set('s1') }).fix], [1, true]);
  for (const loss of [{ devices: set('ant') }, { devices: set('nav') }, { interconnects: set('rf') }, { jammed: set('nav') }]) assert.deepEqual(['mc', 'cam'].map((d) => R.positionState(m, d, loss).fix), [false, false]);
  assert.equal(R.positionState(m, 'mc', { interconnects: set('s1') }, { reach: () => false }).fix, false);
});

test('over IP the position data needs its path: TCP from the consumer, UDP from the source', () => {
  for (const attrs of ['', ', attrs: {service-proto: UDP 10110}']) {
    const m = model(NAV({ serial: false, rel: `protocol: nmea, endpoints: ["mc:e0", "nav:e0"]${attrs}` }));
    const dep = D.serviceDependencies(m).find((x) => x.key === 'position:mc');
    assert.equal(D.evaluateDependency(m, dep).verdict, 'satisfied', attrs);
    const cut = F.simulate(m, ['link:l']);
    assert.equal(D.evaluateDependency(m, dep, cut.ctx).verdict, 'violated', attrs);
  }
  const L = load('analysis/listeners.js');
  const on = (attrs, d) => L.deviceListening(model(NAV({ rel: `protocol: nmea, endpoints: ["mc:e0", "nav:e0"]${attrs}` })), d, undefined).rules.map((r) => `${r.proto}/${r.from}`);
  assert.deepEqual([on('', 'nav'), on('', 'mc')], [['tcp/10110'], []]);
  assert.deepEqual([on(', attrs: {service-proto: UDP 10110}', 'nav'), on(', attrs: {service-proto: UDP 10110}', 'mc')], [[], ['udp/10110']]);
});

// ------------------------------------------------------------------ the static analysis

test('timing: a PTP path to a clock without its reference is partial; the election decides which clock that is', () => {
  const m = model(SITE());
  const under = (mm, refs, d = 'plc') => T.ptpSource(mm, d, F.simulate(mm, refs).ctx);
  assert.equal(T.ptpSource(m, 'plc').verdict, 'satisfied');
  assert.deepEqual(T.ptpSource(m, 'plc').chain, ['plc', 'gm-a'], 'the same priority1 and class: priority2 decides');
  assert.deepEqual([under(m, ['device:psu']).verdict, under(m, ['device:psu']).chain], ['satisfied', ['plc', 'gm-b']], 'class 7 against 6: the other one');
  const both = under(m, ['device:ant']);
  assert.deepEqual([both.verdict, both.chain], ['partial', ['plc', 'gm-a']], 'class 7 against 52');
  assert.match(both.text, /lost its reference/);
  // a worse priority1 keeps the clock with its reference out
  const stuck = model(SITE({ prioB: 110 }));
  assert.deepEqual([under(stuck, ['device:psu']).verdict, under(stuck, ['device:psu']).chain], ['partial', ['plc', 'gm-a']]);
  assert.equal(under(m, ['device:psu'], 'gm-a').verdict, 'partial', 'a clock of class 7 never follows another');
});

test('timing: an NTP server without its reference is partial while it holds, no source after', () => {
  const m = model(SITE());
  assert.match(T.ntpSource(m, 'cli').text, /structurally valid/);
  const t = T.ntpSource(m, 'cli', F.simulate(m, ['interconnect:pps-a']).ctx);
  assert.deepEqual([t.verdict, t.ntp[0].state, t.ntp[0].holdover], ['partial', 'root', true]);
  const none = model(SITE({ ntp: '' }));
  const u = T.ntpSource(none, 'cli', F.simulate(none, ['interconnect:pps-a']).ctx);
  assert.deepEqual([u.verdict, u.ntp[0].state], ['violated', 'lost']);
  assert.match(u.text, /stratum 16/);
});

test('a what-if and the weak spots name the clocks and consumers that lose their source', () => {
  const m = model(SITE());
  const w = W.whatIf(m, ['ant']);
  const ch = Object.fromEntries(w.deps.map((c) => [c.dep.key, c.change]));
  assert.deepEqual([ch['reference-ptp:gm-a'], ch['reference-ptp:gm-b'], ch['reference-ntp:gm-a'], ch['timing-ptp:plc'], ch['timing-ntp:cli']], ['unavailable', 'unavailable', 'unavailable', 'degraded', 'degraded']);
  assert.deepEqual(W.whatIf(m, ['rf']).refs, ['interconnect:rf'], 'an interconnect fails by its id');
  const cands = F.spofCandidates(m).filter((c) => c.kind === 'interconnect').map((c) => c.ref);
  assert.deepEqual(cands, ['interconnect:dc-rx', 'interconnect:pps-a', 'interconnect:pps-b', 'interconnect:rf']);
  assert.ok(D.serviceDependencies(m).some((d) => d.kind === 'reference' && d.options.some((o) => o.provider === 'rx')));
});

// ------------------------------------------------------------------ the checks

const ids = (text) => findings(text).map((f) => f.check).filter((c) => /clock-|grandm|antenna|gnss|position/.test(c)).sort();

test('checks: a clean model, then one mistake each', () => {
  assert.deepEqual(ids(SITE()), ['grandmasters-one-antenna']);
  assert.deepEqual(ids(NAV()), []);
  const two = SITE().replace('reference: [{kind: gnss}, {kind: pps, via: t1}]', 'reference: [{kind: ptp_x}]').replace('{kind: ptp_x}', '{kind: free_running}').replace('priority2: 200, clock_class: 6', 'priority2: 200');
  assert.deepEqual(ids(two), []);
  assert.deepEqual(ids(two.replace('clock_class: 6, holdover: 4h, reference: [{kind: pps, via: t1}]', 'clock_class: 6').replace('stratum: 1, holdover: 1h, reference: [{kind: ptp}]', 'stratum: 1')), ['clock-reference-unstated', 'clock-reference-unstated']);
  assert.deepEqual(ids(two.replace('Amplifier 20 dB', 'Lightning arrester')), ['antenna-split-unamplified']);
  assert.deepEqual(ids(two.replace('{id: t1, stack: opaque, signal_role: pps}]\n  - id: gm-b', '{id: t1, stack: opaque, signal_role: freq}]\n  - id: gm-b')), ['clock-reference-port']);
  assert.deepEqual(ids(two.replace('mode: timing', 'mode: position')), ['gnss-mode-mismatch']);
  assert.deepEqual(ids(NAV({ mode: 'timing' })), ['gnss-mode-mismatch']);
  // the receiver's antenna cable is not there: neither the computer nor the camera behind it has a position
  assert.deepEqual(ids(NAV().replace(/ {2}- \{id: rf, class: signal.*\n/, '')), ['position-source-missing', 'position-source-missing']);
  // a serial source without a receiver in the model is taken as given
  assert.deepEqual(ids(NAV({ serial: false, rel: 'protocol: nmea, endpoints: ["nav:e0", "mc:e0"]' })), []);
});

test('checks: the military key and the week rollover are compared with the model’s own date only', () => {
  const mil = (top, sec) => SITE({ top, gmB: '', secure: `, ${sec}` });
  const only = (t) => ids(t).filter((c) => c.startsWith('gnss-'));
  assert.deepEqual(only(mil('', 'secure: {mode: saasm, signal: p_y}')), ['gnss-key-missing']);
  const exp = 'rollover: 2019-04-06, secure: {mode: saasm, key: "env:GNSS_KEY", key_expires: 2026-01-31}';
  assert.deepEqual(only(mil('', exp)), [], 'no date, nothing said');
  assert.deepEqual(only(mil('as_of: 2026-01-31\n', exp)), ['gnss-rollover-passed'], 'the day of expiry is still valid');
  assert.deepEqual(only(mil('as_of: 2026-02-01\n', exp)), ['gnss-key-expired', 'gnss-rollover-passed']);
});

test('the order of the file changes nothing', () => {
  const m = model(SITE());
  const r = model(SITE());
  r.devices.reverse();
  r.interconnects.reverse();
  for (const loss of [{}, { devices: set('ant') }]) for (const d of ['gm-a', 'gm-b']) assert.deepEqual(ptp(r, d, loss), ptp(m, d, loss));
});

test('a large model of clocks that feed each other stays fast', () => {
  // each clock takes its time from the two before it, none has a receiver: decided without following every way
  const n = 120;
  let y = 'netatlas: 1\ndevices:\n';
  let ics = 'interconnects:\n';
  for (let i = 0; i < n; i++) {
    y += `  - {id: c${i}, type: server, services: {ntp: {stratum: 1, reference: [{kind: pps, via: a}, {kind: pps, via: b}]}}, interfaces: [{id: a, stack: opaque, signal_role: pps}, {id: b, stack: opaque, signal_role: pps}, {id: o, stack: opaque, signal_role: pps}, {id: q, stack: opaque, signal_role: pps}]}\n`;
    if (i) ics += `  - {id: x${i}, class: signal, topology: point_to_point, technology: {name: T}, endpoints: [{port: "c${i - 1}:o", data: send}, {port: "c${i}:a", data: receive}]}\n`;
    if (i > 1) ics += `  - {id: z${i}, class: signal, topology: point_to_point, technology: {name: T}, endpoints: [{port: "c${i - 2}:q", data: send}, {port: "c${i}:b", data: receive}]}\n`;
  }
  const m = model(y + ics);
  const t0 = process.hrtime.bigint();
  assert.equal(R.referenceState(m, `c${n - 1}`, 'ntp').mode, 'lost');
  assert.ok(Number(process.hrtime.bigint() - t0) / 1e6 < 2000);
  assert.ok(R.referenceState(m, `c${n - 1}`, 'ntp').text.length < 1000);
});

// ------------------------------------------------------------------ the format

const one = (body, top = '') => validate.loadModel(`netatlas: 1\n${top}devices:\n${body}`);
const errs = (body, top) => one(body, top).errors.map((e) => `${e.path}: ${e.message}`);
const RX = (gnss) => `  - {id: r, type: gnss_receiver, services: {gnss: {${gnss}}}}\n`;

test('the format: what is refused, and where', () => {
  assert.deepEqual(errs(RX('constellations: [gps, beidou], bands: [L1], mode: timing, survey_in: 24h')), []);
  const bad = [
    [RX('constellations: [gpss]'), /^devices\.r\.services\.gnss\.constellations\[0\]: "gpss" is not a satellite system.*gps/],
    [RX('mode: fast'), /services\.gnss\.mode: "fast" is not a mode/],
    [RX('mode: position, survey_in: 24h'), /"survey_in" belongs to a receiver at a fixed place/],
    [RX('mode: timing, survey_in: 24h, position: {lat: 1, lon: 2}'), /delete one of the two/],
    [RX('mode: timing, position: {lat: 91, lon: 2}'), /"91" is not a latitude/],
    [RX('rollover: 2026-02-30'), /"2026-02-30" is not a date/],
    [RX('secure: {signal: m}'), /a military signal needs its mode/],
    ['  - {id: s, type: server, services: {gnss: {}}}\n', /GNSS/],
    ['  - {id: s, type: sensor, kind: temperature, antenna: {lna: true}}\n', /"antenna" describes a GNSS antenna/],
    ['  - {id: a, type: sensor, kind: gnss_antenna, antenna: {powered_by: rf}}\n', /only an antenna with an amplifier needs power/],
    ['  - {id: a, type: server, interfaces: [{id: e, signal_role: pps}]}\n', /signal_role/],
    ['  - {id: a, type: server, interfaces: [{id: e, stack: opaque, signal_role: ppz}]}\n', /"ppz" is not a signal role.*pps/],
    ['  - {id: a, type: server, services: {ntp: {stratum: 1, reference: [{kind: pps}]}}}\n', /reference\[0\]/],
    ['  - {id: a, type: server, services: {ntp: {stratum: 1, reference: [{kind: gnss}]}}}\n', /reference\[0\]/],
    ['  - {id: a, type: server, services: {ntp: {stratum: 1, reference: [{kind: pps, via: nope}]}}}\n', /nope/],
    ['  - {id: a, type: server, services: {ntp: {stratum: 1, holdover: 1h}}}\n', /a holdover starts when the reference is lost/],
  ];
  for (const [body, re] of bad) {
    const e = errs(body);
    assert.equal(e.length, 1, `${body} ${JSON.stringify(e)}`);
    assert.match(e[0], re);
  }
  assert.match(errs(RX(''), 'as_of: yesterday\n').join(), /as_of: "yesterday" is not a date/);
});

test('a key written into the military block, or into the field beside it, is never quoted and never in the model', () => {
  const KEY = 'A1B2C3D4E5F60718293A4B5C6D7E8F90';
  for (const sec of [`mode: saasm, key: ${KEY}`, `mode: ${KEY}`, `mode: saasm, signal: ${KEY}`, `mode: saasm, key_expires: ${KEY}`, `mode: saasm, anti_jam: ${KEY}`, `mode: saasm, anti_spoof: ${KEY}`]) {
    const r = one(RX(`secure: {${sec}}`));
    assert.ok(r.errors.length > 0, sec);
    assert.ok(!r.errors.concat(r.warnings).some((e) => e.message.includes(KEY)), `${sec}: ${JSON.stringify(r.errors.map((e) => e.message))}`);
    assert.ok(!JSON.stringify(r.model.devices[0].gnss).includes(KEY), sec);
  }
});

test('the comparison of two models says that the key’s reference changed, never what it is', () => {
  const text = (k) => `netatlas: 1\ndevices:\n${RX(`secure: {mode: saasm, key: "vault:gnss/${k}"}`)}`;
  const [a, b] = ['first', 'second'].map((k) => validate.loadModel(text(k)));
  const out = JSON.stringify([load('analysis/model-diff.js').modelDiff(a, b), load('analysis/functional-diff.js').functionalDiff(a, b).configurations]);
  assert.ok(out.split('services.gnss.secure').length > 2, `both say it changed: ${out.slice(0, 900)}`);
  assert.ok(!/gnss\/(first|second)/.test(out), 'the reference is not shown');
});
