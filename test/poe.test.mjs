// Power over Ethernet (model/poe.ts): a device whose port is `poe_powered` goes off with the switch, the cable or the
// supplying port, as with a power line; What breaks, Weak spots and the simulation decide it alike.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { load, model, validate, withClock } from './helpers.mjs';

const F = load('analysis/failure.js');
const O = load('analysis/onoff.js');
const { poeLines, poeFeeds } = load('model/poe.js');
const { runChecks } = load('analysis/checks.js');
const { buildCablePlan } = load('analysis/cable-plan.js');
const { powerSignalSections } = load('ui/panels.js');
const { ModelDoc } = load('editor/document.js');
const S = load('analysis/sim/simulation.js');

// sw (on a supply) powers ap directly, cam through two patch panels, and sw2, which powers phone; cam2 has a supply of its own besides; pc isn't powered by the cable
const NET = ({ ap = 'poe_powered: true, ', cable = '', sw1 = '', extra = '' } = {}) => `netatlas: 1
title: t
devices:
  - {id: psu, type: power, interfaces: [{id: o1, stack: opaque}, {id: o2, stack: opaque}]}
  - {id: sw, type: switch, interfaces: [{id: p1, vlans: 1${sw1}}, {id: p2, vlans: 1}, {id: p3, vlans: 1}, {id: p4, vlans: 1}, {id: p5, vlans: 1}, {id: pw, stack: opaque}]}
  - {id: sw2, type: switch, interfaces: [{id: up, vlans: 1, poe_powered: true}, {id: p1, vlans: 1}]}
  - {id: pan1, type: patch_panel, interfaces: [{id: f1}, {id: b1}], port_pairs: [{a: f1, b: b1}]}
  - {id: pan2, type: patch_panel, interfaces: [{id: f1}, {id: b1}], port_pairs: [{a: b1, b: f1}]}
  - {id: ap, type: ap, services: {wireless: {networks: [{id: w, ssid: W, untagged: true, radio: wlan0, security: wpa2_enterprise}]}}, interfaces: [{id: e0, ${ap}mac: "02:00:00:00:00:01"}, {id: wlan0}]}
  - {id: cam, type: endpoint, kind: camera, interfaces: [{id: e0, poe_powered: true, ip: 10.0.0.2/24}]}
  - {id: cam2, type: endpoint, kind: camera, interfaces: [{id: e0, poe_powered: true, ip: 10.0.0.3/24}, {id: pw, stack: opaque}]}
  - {id: phone, type: endpoint, kind: voip, interfaces: [{id: e0, poe_powered: true, ip: 10.0.0.4/24}]}
  - {id: pc, type: endpoint, interfaces: [{id: e0, ip: 10.0.0.5/24}]}
${extra}links:
  - {id: l-ap, a: "sw:p1", b: "ap:e0"${cable}}
  - {id: l-in, a: "sw:p2", b: "pan1:f1"}
  - {id: l-mid, a: "pan2:b1", b: "pan1:b1"}
  - {id: l-cam, a: "cam:e0", b: "pan2:f1"}
  - {id: l-cam2, a: "sw:p3", b: "cam2:e0"}
  - {id: l-sw2, a: "sw2:up", b: "sw:p4"}
  - {id: l-phone, a: "sw2:p1", b: "phone:e0"}
  - {id: l-pc, a: "sw:p5", b: "pc:e0"}
interconnects:
  - {id: w-sw, class: power, topology: point_to_point, technology: {name: AC}, endpoints: [{port: "psu:o1", role: supply}, {port: "sw:pw", role: load}]}
  - {id: w-cam2, class: power, topology: point_to_point, technology: {name: AC}, endpoints: [{port: "psu:o2", role: supply}, {port: "cam2:pw", role: load}]}
`;
const poe = (m, id) => runChecks(m).filter((f) => f.check === id).map((f) => f.message);

test('a device powered over Ethernet goes off with its switch, its cable, the supplying port and the switch’s own supply', () => {
  const CASES = [
    [['device:sw'], ['ap', 'cam', 'phone', 'sw', 'sw2'], 'the switch: also a switch it powers, and what that one powers; cam2 has a second supply'],
    [['link:l-ap'], ['ap'], 'the cable'],
    [['link:l-mid'], ['cam'], 'a cable between two patch panels'],
    [['link:l-sw2'], ['phone', 'sw2'], 'the cable to a powered switch'],
    [['link:l-pc'], [], 'a port that doesn’t say it is powered by the cable'],
    [['link:l-cam2'], [], 'a second supply'],
    [['link:l-cam2', 'interconnect:w-cam2'], ['cam2'], 'both supplies'],
    [['device:psu'], ['ap', 'cam', 'cam2', 'phone', 'psu', 'sw', 'sw2'], 'what supplies the switch'],
    [['iface:sw:p1'], ['ap'], 'the supplying port'],
    [['iface:ap:e0'], [], 'the powered port: its supply is still there'],
  ];
  const m = model(NET());
  for (const [refs, want, why] of CASES) {
    const r = F.simulate(m, refs);
    assert.deepEqual(m.devices.map((d) => d.id).filter((d) => r.devices.get(d) === 'down').sort(), want, `static: ${why}`);
    const s = withClock(new S.Simulation(model(NET())));
    s.runTo(120000);
    for (const x of refs) {
      const id = x.slice(x.indexOf(':') + 1);
      assert.ok(x.startsWith('device:') ? s.powerOff(id) : x.startsWith('iface:') ? s.engine.shut(...id.split(':')) : s.fail(x), x);
    }
    assert.deepEqual([...s.deviceStates()].filter(([, v]) => v.state === 'off').map(([d]) => d).sort(), want, `simulation: ${why}`);
  }
  assert.equal(F.simulate(m, ['link:l-ap']).why.get('device:ap'), 'no power (the cable l-ap is cut)');
  assert.equal(F.simulate(m, ['device:sw']).why.get('device:phone'), 'no power (sw2 is off)');
  assert.equal(F.simulate(m, ['iface:sw:p1']).why.get('device:ap'), 'no power (sw:p1 is shut down)');
});

test('in the simulation the power comes back with the port and with the cable, and the device boots', () => {
  const s = withClock(new S.Simulation(model(NET())));
  s.runTo(120000);
  for (const [off, on, dev] of [[() => s.engine.shut('sw', 'p1'), () => s.engine.noShut('sw', 'p1'), 'ap'], [() => s.fail('link:l-mid'), () => s.restore('link:l-mid'), 'cam']]) {
    off();
    assert.equal(s.deviceState(dev).state, 'off');
    on();
    assert.equal(s.deviceState(dev).state, 'booting');
    s.runTo(s.now + 900000);
    assert.equal(s.deviceState(dev).state, 'operational');
  }
});

test('What breaks and Weak spots name the devices without power', () => {
  const m = model(NET());
  assert.match(O.impactSentence(O.onOffImpact(m, ['device:sw2']), m), /phone/);
  const spot = F.singlePointsOfFailure(m).find((s) => s.ref === 'device:sw');
  assert.deepEqual(spot.powerless, ['ap', 'cam', 'phone', 'sw2']);
});

test('the supply, the way to it, and why there is none', () => {
  const m = model(NET());
  const line = poeLines(m).byLoad.get('cam:e0');
  assert.deepEqual([line.supply, line.links, line.via], [{ device: 'sw', port: 'p2' }, ['l-cam', 'l-mid', 'l-in'], ['pan2', 'pan1']]);
  assert.deepEqual(poeFeeds(m, 'sw').supplies.map((f) => `${f.port} ${f.ends[0].device} ${f.ends[0].via.join()}`), ['p1 ap ', 'p2 cam pan1,pan2', 'p3 cam2 ', 'p4 sw2 ']);
  assert.match(JSON.stringify(powerSignalSections(m, 'phone')), /Powered by.*PoE.*sw2/);
  assert.match(JSON.stringify(powerSignalSections(m, 'sw2')), /Powered by.*Supplies/);
  assert.deepEqual(buildCablePlan(m).tests.filter((t) => /is powered over it/.test(t.check)).map((t) => t.expected).sort(), ['power over Ethernet from sw, port p1', 'power over Ethernet from sw, port p2, through pan2, pan1', 'power over Ethernet from sw, port p3', 'power over Ethernet from sw, port p4', 'power over Ethernet from sw2, port p1']);
  assert.deepEqual(poe(m, 'poe-no-supply'), []);
  const why = (o, re) => {
    const x = model(NET(o));
    const l = poe(x, 'poe-no-supply');
    assert.equal(l.length, 1, JSON.stringify(l));
    assert.match(l[0], re);
    // nothing is concluded from a supply the model doesn't show
    assert.equal(F.simulate(x, ['device:sw']).devices.get('ap') === 'down', false);
  };
  why({ cable: ', medium: fiber' }, /ap:e0 is powered over Ethernet, but the cable l-ap is fiber, which carries no power/);
  // (the medium is free text: the message says what it is, never what it reads)
  why({ cable: ', medium: "fiber password=hunter2"' }, /the cable l-ap is fiber, which carries no power/);
  why({ cable: ', medium: wireless' }, /the cable l-ap is wireless, which carries no power/);
  why({ cable: ', medium: copper, parts: [{converter: "RJ45 / FO MM", label: a}, {segment: fiber-mm}, {converter: "FO MM / RJ45", label: b}]' }, /l-ap/);
  why({ sw1: ', admin_state: down' }, /sw:p1 at the other end is administratively down/);
});

test('a device that forwards nothing supplies nothing; two powered ends have no supply', () => {
  const two = (a, b, more = '') => model(`netatlas: 1\ntitle: t\ndevices:\n  - {id: x, type: ${a}, interfaces: [{id: e0${b}}${more && ', {id: e1}'}]${more}}\n  - {id: y, type: ap, services: {wireless: {networks: [{id: w, ssid: W, untagged: true, radio: wlan0, security: wpa2_enterprise}]}}, interfaces: [{id: e0, poe_powered: true}, {id: wlan0}]}\nlinks: [{id: l, a: "x:e0", b: "y:e0"}]\n`);
  assert.match(poe(two('server', ''), 'poe-no-supply')[0], /x at the other end supplies no power over Ethernet/);
  const both = poe(two('switch', ', vlans: 1, poe_powered: true'), 'poe-no-supply');
  assert.equal(both.length, 2);
  assert.match(both[0], /is powered by the cable too/);
  assert.deepEqual(poe(two('media_converter', '', ', port_pairs: [{a: e0, b: e1}]'), 'poe-no-supply'), []);
});

test('the key: read, refused where no cable can power the device, and edited', () => {
  const bad = validate.loadModel('netatlas: 1\ntitle: t\ndevices:\n  - {id: p, type: patch_panel, interfaces: [{id: a, poe_powered: true}, {id: b}], port_pairs: [{a: a, b: b}]}\n');
  assert.match(bad.errors.map((e) => e.message).join(), /"p" takes no power over Ethernet/);
  const off = model(NET({ ap: 'poe_powered: false, ' }));
  assert.equal(off.index.interfaces.get('ap:e0').poePowered, undefined);
  assert.match(validate.loadModel(NET({ ap: 'poe_powered: maybe, ' })).errors[0].path, /poe_powered$/);
  const doc = ModelDoc.fromText(NET(), 't.yaml', 'file').doc;
  assert.ok(doc.result.model.index.interfaces.get('ap:e0').poePowered);
});
