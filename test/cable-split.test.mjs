// A split on a point-to-point interconnect's cable (`split:` as the last entry of `parts`, model/cable-parts.ts,
// validation/cable-parts.ts): the format's rules, channels (the first endpoint to each leg's end, never leg to
// leg — one rule for the static route search and the simulation), the checks per channel, and ModelDoc's
// operations (one undo step, YAML round trip, comments kept, a rename follows a leg's end).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { load, validate } from './helpers.mjs';

const CP = load('model/cable-parts.js');
const D = load('editor/document.js');
const S = load('analysis/sim/simulation.js');
const IC = load('model/interconnect.js');

const DEVICES = `netatlas: 1
title: console
devices:
  - {id: srv, type: endpoint, interfaces: [{id: console, stack: opaque}]}
  - {id: plc, type: endpoint, interfaces: [{id: com1, stack: opaque}]}
  - {id: pc, type: endpoint, interfaces: [{id: usb0, stack: opaque}, {id: com2, stack: opaque}]}
`;
const Y = (extra = '') => `${DEVICES}interconnects:
  - id: console-y
    topology: point_to_point
    technology: {name: RS-232}
    endpoints:
      - {port: "srv:console"}
      - {port: "plc:com1"}
      - {port: "pc:usb0"}
${extra || `    parts:
      - {connector: RJ45}
      - {segment: "flat cable", length: 2m}
      - split: "Y, RJ45 / 2 x RS-232"
        label: y1
        legs:
          - end: "plc:com1"
            parts: [{connector: DB9}]
          - end: "pc:usb0"
            label: to the PC
            parts:
              - {adapter: "RS-232 / USB", label: FTDI}
              - {connector: USB-A}
`}`;
const load1 = (text) => validate.loadModel(text);
const errs = (text) => load1(text).errors.map((e) => e.message);
const warns = (text) => (load1(text).warnings || []).map((e) => e.message);

test('the format: a split ends the trunk, its legs name endpoints; the model keeps the trunk in parts and the split apart', () => {
  const v = load1(Y());
  assert.deepEqual(v.errors.map((e) => e.message), []);
  const ic = v.model.interconnects[0];
  assert.deepEqual(ic.parts.map((p) => p.kind), ['connector', 'segment']);
  assert.equal(ic.split.text, 'Y, RJ45 / 2 x RS-232');
  assert.equal(ic.split.label, 'y1');
  assert.deepEqual(ic.split.legs.map((g) => [g.end, g.label, (g.parts || []).map((p) => p.kind)]), [['plc:com1', undefined, ['connector']], ['pc:usb0', 'to the PC', ['adapter', 'connector']]]);
  assert.equal(CP.splitField(ic), 'parts.2');
  // a cable without a split has none
  assert.equal(load1(Y(`    parts:\n      - {connector: DB9}\n`).replace('      - {port: "pc:usb0"}\n', '')).model.interconnects[0].split, undefined);
});

test('the format: every rule has its error, with what to do', () => {
  const bad = (parts, re, replace) => {
    const text = replace ? replace(Y(parts)) : Y(parts);
    const e = errs(text);
    assert.ok(e.some((m) => re.test(m)), `${re}: ${e.join(' | ')}`);
  };
  const legs = (...l) => `        legs:\n${l.join('')}`;
  const leg = (end, extra = '') => `          - end: "${end}"\n${extra}`;
  bad(`    parts:\n      - split: Y\n${legs(leg('plc:com1'), leg('pc:usb0'))}      - {connector: DB9}\n`, /a split is the last part of the trunk/);
  bad(`    parts:\n      - split: Y\n${legs(leg('plc:com1'), leg('pc:usb0'))}      - split: Z\n${legs(leg('plc:com1'), leg('pc:usb0'))}`, /a split is the last part of the trunk, and there is one/);
  bad(`    parts:\n      - split: Y\n${legs(leg('plc:com1'), leg('pc:usb1'))}`, /"pc:usb1" is not an endpoint of this interconnect/);
  bad(`    parts:\n      - split: Y\n${legs(leg('srv:console'), leg('pc:usb0'))}`, /the first endpoint, where the trunk starts/);
  bad(`    parts:\n      - split: Y\n${legs(leg('plc:com1'), leg('plc:com1'))}`, /the end of an earlier leg/);
  bad(`    parts:\n      - split: Y\n${legs(leg('plc:com1'))}`, /a split has at least 2 legs/);
  bad(`    parts:\n      - split: Y\n${legs(leg('plc:com1'), leg('pc:usb0', '            parts: [{split: Z}]\n'))}`, /a leg holds no split/);
  bad(`    parts:\n      - split: Y\n`, /a split needs its "legs"/);
  bad(`    parts:\n      - split: Y\n        legs: [{end: "plc:com1"}, {end: "pc:usb0"}]\n        speed: 1G\n`, /unknown key "speed"|speed/);
  // the endpoint count: two, or one plus the legs
  bad(`    parts:\n      - split: Y\n${legs(leg('plc:com1'), leg('pc:usb0'))}`, /a split with 2 legs joins 3 ports/, (t) => t.replace('      - {port: "pc:usb0"}\n', ''));
  bad(`    parts:\n      - split: Y\n${legs(leg('plc:com1'), leg('pc:usb0'))}`, /every endpoint but the first .* is the end of one leg|is on no leg/, (t) => t.replace('      - {port: "pc:usb0"}\n', '      - {port: "pc:usb0"}\n      - {port: "pc:com2"}\n'));
  bad('    parts:\n      - {connector: DB9}\n', /joins exactly two ports \(here 3\).*one cable that divides: a split/);
  // a split on a shared interconnect is an error of "parts" there
  bad(`    parts:\n      - split: Y\n${legs(leg('plc:com1'), leg('pc:usb0'))}`, /parts describe a point-to-point cable/, (t) => t.replace('point_to_point', 'shared'));
});

test('the format: the 24-part limit counts the trunk and all legs', () => {
  const many = (n) => Array.from({ length: n }, () => '{connector: X}').join(', ');
  const ok = errs(Y(`    parts:\n      - {connector: A}\n      - split: Y\n        legs:\n          - {end: "plc:com1", parts: [${many(12)}]}\n          - {end: "pc:usb0", parts: [${many(11)}]}\n`));
  assert.deepEqual(ok, []);
  const over = errs(Y(`    parts:\n      - {connector: A}\n      - split: Y\n        legs:\n          - {end: "plc:com1", parts: [${many(12)}]}\n          - {end: "pc:usb0", parts: [${many(12)}]}\n`));
  assert.ok(over.some((m) => /at most 24 parts \(its trunk and all its legs together\)/.test(m)), over.join('|'));
});

test('channels: the trunk and a leg, with the field of each part; a cable without a split has one', () => {
  const ic = load1(Y()).model.interconnects[0];
  const ch = CP.channels(ic);
  assert.deepEqual(ch.map((c) => [c.leg, c.end, c.parts.map((p) => p.kind), c.fields]), [
    [0, 'plc:com1', ['connector', 'segment', 'connector'], ['parts.0', 'parts.1', 'parts.2.legs.0.parts.0']],
    [1, 'pc:usb0', ['connector', 'segment', 'adapter', 'connector'], ['parts.0', 'parts.1', 'parts.2.legs.1.parts.0', 'parts.2.legs.1.parts.1']],
  ]);
  const plain = load1(Y(`    parts:\n      - {connector: DB9}\n`).replace('      - {port: "pc:usb0"}\n', '')).model.interconnects[0];
  assert.deepEqual(CP.channels(plain).map((c) => [c.leg, c.end, c.fields]), [[-1, 'plc:com1', ['parts.0']]]);
  // the medium continues from the split into a leg, until its own segment
  const st = CP.channelStretches(ch[0], 'unspecified');
  assert.deepEqual(st.map((x) => [x.from, x.to, x.medium]), [[0, 2, 'flat cable'], [2, 3, 'flat cable']]);
});

test('data moves between the first endpoint and each leg’s end, never leg to leg — the static route and the simulation agree', () => {
  const m = load1(Y(`    parts:\n      - split: Y\n        label: y1\n        legs:\n          - end: "plc:com1"\n          - end: "pc:usb0"\n`)).model;
  // the static rule (the route search)
  assert.ok(Array.isArray(IC.opaqueRoute(m.index, 'srv:console', 'plc:com1', 'srv:console')));
  assert.ok(Array.isArray(IC.opaqueRoute(m.index, 'pc:usb0', 'srv:console', 'pc:usb0')));
  const refused = IC.opaqueRoute(m.index, 'plc:com1', 'pc:usb0', 'plc:com1');
  assert.equal(typeof refused, 'string');
  assert.match(refused, /the legs of split y1 are not joined/);
  // the simulation decides the same, in the same words
  const s = new S.Simulation(m);
  s.runTo(2000);
  assert.equal(s.opaque.route('plc:com1', 'pc:usb0', 'plc:com1'), refused);
  const a = s.actOpaque({ initiator: 'plc:com1', from: 'plc:com1', to: ['pc:usb0'], count: 1, interval: 1000, size: 8 });
  s.runTo(s.now + 1100);
  assert.deepEqual(a.opaque.deliveries.map((d) => [d.to, d.ok]), [['pc:usb0', false]]);
  assert.match(a.opaque.deliveries[0].why, /the legs of split y1 are not joined/);
  const b = s.actOpaque({ initiator: 'srv:console', from: 'srv:console', to: ['plc:com1', 'pc:usb0'], count: 1, interval: 1000, size: 8 });
  s.runTo(s.now + 1100);
  assert.deepEqual(b.opaque.deliveries.map((d) => [d.to, d.ok]), [['plc:com1', true], ['pc:usb0', true]]);
});

test('a traffic entry between two legs is an error at its field; the "no data" warnings are judged per channel', () => {
  const traffic = `    traffic:\n      - {initiator: "plc:com1", to: "pc:usb0", interval: 2s}\n`;
  const text = Y().replace('    parts:\n', traffic + '    parts:\n');
  const e = errs(text);
  assert.ok(e.some((m) => /the legs of split y1 are not joined/.test(m)), e.join('|'));
  // first endpoint to a leg's end is fine
  assert.deepEqual(errs(Y().replace('    parts:\n', `    traffic:\n      - {initiator: "srv:console", to: "pc:usb0", interval: 2s}\n    parts:\n`)), []);
  // one leg that nothing can use: its channel is named; the other is not
  const w = warns(Y().replace('{port: "pc:usb0"}', '{port: "pc:usb0", data: send}').replace('{port: "srv:console"}', '{port: "srv:console", data: send}'));
  assert.ok(w.some((m) => /no data can move on interconnect "console-y" on the leg to pc:usb0/.test(m)), w.join('|'));
  assert.ok(!w.some((m) => /on the leg to plc:com1/.test(m)), w.join('|'));
});

test('the checks run per channel: a leg’s converter is checked against its medium, and a trunk finding is made once', () => {
  const text = Y(`    parts:
      - {converter: "RJ45 / FO MM", label: t1}
      - {segment: fiber-sm}
      - split: Y
        legs:
          - end: "plc:com1"
            parts: [{converter: "FO SM / RJ45", label: ok}]
          - end: "pc:usb0"
            parts:
              - {converter: "FO MM / RJ45", label: bad}
              - {converter: "RJ45 / FO MM", label: bad2}
`);
  const v = load1(text);
  const f = v.findings.filter((x) => /^part-/.test(x.check));
  // t1 (trunk, multimode before a single-mode segment) once; on the leg to pc:usb0 both converters mismatch the single-mode
  // fibre (the pair closes back into it); the leg to plc:com1 is fine
  const mm = f.filter((x) => x.check === 'part-fibre-mismatch');
  assert.deepEqual(mm.map((x) => x.path).sort(), ['interconnects.console-y.parts[0]', 'interconnects.console-y.parts[2].legs[1].parts[0]', 'interconnects.console-y.parts[2].legs[1].parts[1]'].sort(), mm.map((x) => x.message).join('|'));
  const adj = f.filter((x) => x.check === 'part-converters-adjacent');
  assert.deepEqual(adj.map((x) => x.path), ['interconnects.console-y.parts[2].legs[1].parts[1]']);
});

test('ModelDoc: add a split, add and remove a leg, take the split away — one undo step each, the YAML round trips, comments kept', () => {
  const src = `${DEVICES}interconnects:
  # the console cable
  - id: console-y
    topology: point_to_point
    technology: {name: RS-232}
    endpoints:
      - {port: "srv:console"}
      - {port: "plc:com1"}  # keep me
    parts:
      - {connector: RJ45}
`;
  const d = D.ModelDoc.fromText(src, 't.yaml', 'file').doc;
  const ic = d.entityPath('interconnect', 0);
  // two legs are needed: one endpoint is there, the second is added with its leg
  assert.match(d.addSplit(ic, 'Y, RJ45 / 2 x RS-232') || '', /at least 2 legs/);
  assert.equal(d.addSplit(ic, 'Y, RJ45 / 2 x RS-232', ['plc:com1', 'pc:usb0']), null);
  assert.equal(d.addSplit(ic, 'again'), 'the cable has a split already');
  assert.match(d.exportText(), /# the console cable/);
  assert.match(d.exportText(), /# keep me/);
  let r = load1(d.exportText());
  assert.deepEqual(r.errors.map((e) => e.message), []);
  assert.deepEqual(r.model.interconnects[0].endpoints.map((e) => e.port), ['console', 'com1', 'usb0']);
  assert.deepEqual(r.model.interconnects[0].split.legs.map((g) => g.end), ['plc:com1', 'pc:usb0']);
  // a part goes before the split, and a leg takes parts of its own
  assert.equal(d.addPart(ic, null, 'segment', 'copper', { length: '2m' }), 1);
  const leg = d.legPath(ic, 1);
  assert.equal(d.addPart(leg, null, 'adapter', 'RS-232 / USB', { label: 'FTDI' }), 0);
  assert.equal(d.addPart(leg, null, 'connector', 'USB-A'), 1);
  assert.deepEqual(d.partEntries(ic).map((p) => p.kind), ['connector', 'segment']);
  assert.deepEqual(d.partEntries(leg).map((p) => [p.kind, p.label]), [['adapter', 'FTDI'], ['connector', '']]);
  assert.ok(d.updatePart(leg, 0, 'label', 'usb-adapter'));
  assert.ok(d.updateSplit(ic, 'label', 'y1'));
  assert.ok(d.updateLeg(ic, 1, 'label', 'to the PC'));
  assert.equal(d.removePart(ic, 2), undefined, 'the split is not a part: removePart leaves it');
  assert.equal(d.splitEntry(ic).legs.length, 2);
  r = load1(d.exportText());
  assert.deepEqual(r.errors.map((e) => e.message), []);
  assert.deepEqual(r.model.interconnects[0].split.legs.map((g) => [g.label, (g.parts || []).length]), [[undefined, 0], ['to the PC', 2]]);
  // a third leg: its endpoint comes with it, in one undo step; a split keeps two
  const before = d.exportText();
  assert.equal(d.addLeg(ic, 'plc:com1'), 'plc:com1 is an endpoint already');
  assert.equal(d.addLeg(ic, 'pc:com2'), null);
  assert.equal(load1(d.exportText()).model.interconnects[0].endpoints.length, 4);
  assert.ok(d.undo());
  assert.equal(d.exportText(), before);
  assert.ok(d.redo());
  assert.equal(d.removeLeg(ic, 2), null);
  assert.equal(d.exportText(), before);
  assert.match(d.removeLeg(ic, 0) || '', /keeps at least 2 legs/);
  // a rename of the device follows the leg's end
  d.renameEntity('device', 2, 'laptop');
  assert.match(d.exportText(), /end: "?laptop:usb0"?/);
  assert.deepEqual(load1(d.exportText()).errors.map((e) => e.message), []);
  // take the split away: the second leg stays, its parts follow the trunk's, the other endpoint goes
  const gone = d.removeSplit(ic, 1);
  assert.deepEqual(gone, ['plc:com1']);
  const after = load1(d.exportText());
  assert.deepEqual(after.errors.map((e) => e.message), []);
  assert.equal(after.model.interconnects[0].split, undefined);
  assert.deepEqual(after.model.interconnects[0].endpoints.map((e) => e.device), ['srv', 'laptop']);
  assert.deepEqual(after.model.interconnects[0].parts.map((p) => p.kind), ['connector', 'segment', 'adapter', 'connector']);
  assert.ok(d.undo());
  assert.equal(d.splitEntry(ic).legs.length, 2);
});
