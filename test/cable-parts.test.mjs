// `parts:` on links and interconnects (model/cable-parts.ts, validation/cable-parts.ts): the format's rules,
// the stretches' media, the three checks, the effective speed (analysis and simulation share one rule), the
// delay of segment lengths, the passive parts named on a traced hop, and ModelDoc's operations (one undo step,
// YAML round trip, comments kept).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { load, validate } from './helpers.mjs';

const CP = load('model/cable-parts.js');
const D = load('editor/document.js');
const S = load('analysis/sim/simulation.js');
const Pm = load('analysis/sim/params.js');
const R = load('analysis/routing.js');
const T = load('analysis/trace.js');
const C = load('analysis/checks.js');

/** two hosts with a cable (block style, so that `linkExtra` and `parts` are keys of it) */
const NET = (parts = '', linkExtra = '') => `netatlas: 1
title: parts
devices:
  - {id: h1, type: server, interfaces: [{id: e0, ip: 10.0.0.1/24}]}
  - {id: h2, type: server, interfaces: [{id: e0, ip: 10.0.0.2/24}]}
links:
  - id: l
    a: "h1:e0"
    b: "h2:e0"
    medium: copper
    speed: 1G
${linkExtra}${parts}`;
const PAIRED = `    parts:
      - {converter: "RJ45 / FO MM", label: mc-a, speed: 100M}
      - {segment: fiber-mm, length: 450m}
      - {converter: "FO MM / RJ45", label: mc-b}
`;
const withParts = (parts, linkExtra = '') => NET(parts, linkExtra);
const load1 = (text) => validate.loadModel(text);
const errs = (text) => load1(text).errors.map((e) => e.message);
const found = (text, id) => load1(text).findings.filter((f) => f.check === id).map((f) => f.message);

/** a cable with usb–serial adapter parts between two opaque ports */
const IC = (parts = '', topology = 'point_to_point') => `netatlas: 1
devices:
  - {id: pc, type: endpoint, interfaces: [{id: com1, stack: opaque}]}
  - {id: gps, type: endpoint, interfaces: [{id: tty, stack: opaque}]}
interconnects:
  - id: gps-serial
    topology: ${topology}
    technology: {name: RS-232}
    endpoints:
      - {port: "pc:com1", role: peer}
      - {port: "gps:tty", role: peer}
${parts}`;

test('the format: parts of a link are read in order, with every key; none written: absent', () => {
  assert.equal(load1(NET()).model.links[0].parts, undefined);
  const v = load1(withParts(PAIRED));
  assert.deepEqual(v.errors.map((e) => e.message), []);
  assert.deepEqual(v.model.links[0].parts.map((p) => [p.kind, p.text, p.label, p.length, p.speed]), [
    ['converter', 'RJ45 / FO MM', 'mc-a', undefined, '100M'],
    ['segment', 'fiber-mm', undefined, '450m', undefined],
    ['converter', 'FO MM / RJ45', 'mc-b', undefined, undefined],
  ]);
});

test('the format: an interconnect takes parts; a shared one does not; split is not supported yet; each problem says what to do', () => {
  const ok = load1(IC(`    parts:
      - {connector: DB9}
      - {segment: "extension 1 m"}
      - {adapter: "RS-232 / USB", label: FTDI}
      - {connector: USB-A}
`));
  assert.deepEqual(ok.errors.map((e) => e.message), []);
  assert.deepEqual(ok.model.interconnects[0].parts.map((p) => p.kind), ['connector', 'segment', 'adapter', 'connector']);
  const shared = errs(IC('    parts:\n      - {connector: DB9}\n', 'shared'));
  assert.ok(shared.some((m) => /parts describe a point-to-point cable/.test(m)), shared.join('|'));
  const split = errs(IC('    parts:\n      - {split: x}\n'));
  assert.ok(split.some((m) => /a split is not yet supported/.test(m)), split.join('|'));
  const lsplit = errs(withParts('    parts:\n      - {split: x}\n'));
  assert.ok(lsplit.some((m) => /only on interconnects, and not yet supported/.test(m)), lsplit.join('|'));
});

test('the format: exactly one kind key; unknown keys with a suggestion; length for a segment, speed for a converter or adapter', () => {
  const e = (parts) => errs(withParts('    parts:\n' + parts));
  assert.ok(e('      - {label: x}\n').some((m) => /a part needs one of connector, segment, adapter, converter/.test(m)));
  assert.ok(e('      - {connector: RJ45, segment: copper}\n').some((m) => /exactly one of .* not connector and segment/.test(m)));
  assert.ok(e('      - {converter: x, lable: y}\n').some((m) => /unknown key "lable".*label/.test(m)));
  assert.ok(e('      - {connector: RJ45, length: 1m}\n').some((m) => /length is for a segment/.test(m)));
  assert.ok(e('      - {segment: copper, speed: 1G}\n').some((m) => /speed is for a converter or an adapter/.test(m)));
  assert.ok(e('      - {converter: ""}\n').some((m) => /converter needs its text/.test(m)));
  assert.ok(e('      - plain\n').length > 0, 'a part is a mapping');
  const many = Array.from({ length: 25 }, () => '      - {connector: RJ45}\n').join('');
  assert.ok(e(many).some((m) => /at most 24 parts/.test(m)));
  // unreadable values are warnings, never errors
  const v = load1(withParts('    parts:\n      - {segment: fiber-mm, length: "a while"}\n      - {converter: x, speed: fast}\n'));
  assert.deepEqual(v.errors.map((x) => x.message), []);
  assert.equal(v.warnings.filter((w) => /not understood/.test(w.message)).length, 2);
});

test('stretches: the medium along the cable, by the rule FORMAT.md states', () => {
  const P = (...a) => a.map(([kind, text, length]) => ({ kind, text, length, attrs: [], line: 1 }));
  const s = (parts, base = 'copper') => CP.stretches(parts, base).map((x) => [x.from, x.to, x.medium, x.lengthM]);
  // a cable without parts or converters is one stretch in the link's medium
  assert.deepEqual(s([]), [[0, 0, 'copper', null]]);
  assert.deepEqual(s(P(['connector', 'RJ45'])), [[0, 1, 'copper', null]]);
  // a pair: copper, the segment's fibre, then back to the link's medium
  assert.deepEqual(s(P(['converter', 'a'], ['segment', 'Fiber-MM', '450m'], ['converter', 'b'])), [[0, 0, 'copper', null], [1, 2, 'fiber-mm', 450], [3, 3, 'copper', null]]);
  // a segment before the first converter sets the first stretch's medium; lengths add up
  assert.deepEqual(s(P(['segment', 'fiber-sm', '1km'], ['segment', 'fiber-sm', '1.5km'], ['converter', 'a'])), [[0, 2, 'fiber-sm', 2500], [3, 3, 'unspecified', null]]);
  // a lone converter without a segment: the far side is not said
  assert.deepEqual(s(P(['converter', 'a'])).map((x) => x[2]), ['copper', 'unspecified']);
  // two converters in a row: an empty stretch between, then back (the pair closes)
  assert.deepEqual(s(P(['converter', 'a'], ['converter', 'b'])).map((x) => [x[0], x[1], x[2]]), [[0, 0, 'copper'], [1, 1, 'unspecified'], [2, 2, 'copper']]);
  // a segment without a length makes the stretch's length unknown
  assert.equal(s(P(['segment', 'x', '1m'], ['segment', 'y']))[0][3], null);
  // an interconnect has no medium of its own
  assert.equal(CP.stretches(P(['connector', 'DB9']), '')[0].medium, 'unspecified');
  // lengths
  assert.deepEqual(['450m', '1.2km', '30 cm', '10ft', '12', 'long', undefined].map(CP.lengthM).map((x) => (x === null ? null : +x.toFixed(3))), [450, 1200, 0.3, 3.048, null, null, null]);
});

test('the checks: fibre kinds that meet at a converter, converters with no segment between, a part slower than the cable — warnings, silent on free text', () => {
  assert.deepEqual(found(withParts(PAIRED), 'part-fibre-mismatch'), []);
  assert.deepEqual(found(withParts(PAIRED), 'part-converters-adjacent'), []);
  const sm = PAIRED.replace('fiber-mm', 'fiber-sm');
  const f = found(withParts(sm), 'part-fibre-mismatch');
  assert.equal(f.length, 2, f.join('|'));
  assert.match(f[0], /converter mc-[ab] \(.*\) is multimode on that side, the segment (before|after) it is single-mode \(fiber-sm\)/);
  // text that says nothing is never a finding
  assert.deepEqual(found(withParts(PAIRED.replace('fiber-mm', 'a long fibre')), 'part-fibre-mismatch'), []);
  assert.deepEqual(found(withParts(PAIRED.replace('RJ45 / FO MM', 'whatever')), 'part-fibre-mismatch'), []);
  const adj = found(withParts('    parts:\n      - {converter: "RJ45 / FO MM", label: mc-a}\n      - {converter: "FO MM / RJ45", label: mc-b}\n'), 'part-converters-adjacent');
  assert.deepEqual(adj, ['link l: converters mc-a and mc-b have no cable segment between them']);
  assert.deepEqual(found(withParts(PAIRED), 'part-speed-limit'), ['link l: limited to 100M by mc-a (the cable is 1G)']);
  assert.deepEqual(found(withParts(PAIRED.replace('speed: 100M', 'speed: 1G')), 'part-speed-limit'), []);
  // no speed written on the cable or its ports: nothing to compare
  assert.deepEqual(found(withParts(PAIRED).replace('    speed: 1G\n', ''), 'part-speed-limit'), []);
  // on an interconnect (fibre only)
  const ic = IC('    parts:\n      - {segment: fiber-mm}\n      - {converter: "FO SM / RS-232"}\n');
  assert.equal(found(ic, 'part-fibre-mismatch').length, 1);
  // configurable like the others
  assert.ok(C.CHECKS.some((c) => c.id === 'part-speed-limit' && c.severity === 'warning'));
});

test('speed: one rule for analysis — the cable’s, no more than its slowest converter or adapter; the simulation applies the same limit', () => {
  const m = load1(withParts(PAIRED)).model;
  assert.equal(CP.effectiveLinkBps(m.links[0]), 100e6);
  assert.equal(R.ifaceBps(m, 'h1', 'e0'), 100e6);
  const plain = load1(NET()).model;
  assert.equal(CP.effectiveLinkBps(plain.links[0]), 1e9);
  assert.equal(R.ifaceBps(plain, 'h1', 'e0'), 1e9);
  // a part's speed counts also where the cable states none
  assert.equal(CP.effectiveLinkBps(load1(withParts(PAIRED).replace('    speed: 1G\n', '')).model.links[0]), 100e6);
  const s = new S.Simulation(m);
  assert.equal(Number(s.engine.speed('l').value), 100e6);
  assert.equal(Number(new S.Simulation(plain).engine.speed('l').value), 1e9);
});

test('simulation: segment lengths add propagation delay (about 5 µs per km) unless the cable has its own latency', () => {
  const m = load1(withParts(PAIRED.replace('450m', '20km'))).model;
  const s = new S.Simulation(m);
  assert.ok(Math.abs(Number(s.engine.latency('l').value) - 0.1) < 1e-9);
  assert.match(Pm.resolvedText(s.engine.latency('l')), /^100 µs \(configured on cable l: the lengths of its segments\)$/);
  const own = new S.Simulation(load1(withParts(PAIRED.replace('450m', '20km'), '    simulation: {latency: 2}\n')).model);
  assert.equal(Number(own.engine.latency('l').value), 2);
  // no length: the simulation's own value
  const none = new S.Simulation(load1(withParts(PAIRED.replace(', length: 450m', ''))).model);
  assert.equal(Pm.resolvedText(none.engine.latency('l')).includes('lengths'), false);
  assert.equal(CP.partsDelayMs([]), undefined);
});

test('a traced hop names the passive parts of its cable, and has no extra hop', () => {
  const t = `netatlas: 1
devices:
  - {id: h1, type: server, interfaces: [{id: e0, ip: 10.0.0.1/24}]}
  - {id: h2, type: server, interfaces: [{id: e0, ip: 10.0.0.2/24}]}
links:
  - id: l
    a: "h1:e0"
    b: "h2:e0"
    medium: copper
${PAIRED}`;
  const m = load1(t).model;
  const p = T.tracePath(m, { from: 'h1', to: '10.0.0.2' });
  const hops = p.paths ? p.paths[0].hops : p.hops;
  assert.deepEqual(hops.map((h) => h.device), ['h1', 'h2']);
  const why = (p.paths ? p.paths[0] : p).hops[0];
  assert.ok(why.links.includes('l'));
  const text = JSON.stringify(p.paths || p);
  assert.match(text, /via mc-a, mc-b: passive/);
  assert.equal(CP.passiveText([]), '');
});

test('ModelDoc: add, update, replace and remove a part — one undo step each, the YAML round trips, comments are kept', () => {
  const src = `netatlas: 1
devices:
  - {id: a, type: endpoint, interfaces: [p]}
  - {id: b, type: endpoint, interfaces: [p]}
links:
  # the camera cable
  - {id: l, a: "a:p", b: "b:p", medium: copper, speed: 1G}  # keep me
`;
  const d = D.ModelDoc.fromText(src, 't.yaml', 'file').doc;
  const owner = d.entityPath('link', 0);
  assert.equal(d.addPart(owner, null, 'converter', 'RJ45 / FO MM', { label: 'mc-a', speed: '100M' }), 0);
  assert.equal(d.addPart(owner, 0, 'connector', 'RJ45'), 0);
  assert.equal(d.addPart(owner, null, 'segment', 'fiber-mm', { length: '450m' }), 2);
  assert.deepEqual(d.partEntries(owner).map((p) => [p.kind, p.text]), [['connector', 'RJ45'], ['converter', 'RJ45 / FO MM'], ['segment', 'fiber-mm']]);
  assert.match(d.exportText(), /# the camera cable/);
  assert.match(d.exportText(), /# keep me/);
  const r = validate.loadModel(d.exportText());
  assert.deepEqual(r.errors.map((e) => e.message), []);
  assert.deepEqual(r.model.links[0].parts.map((p) => p.kind), ['connector', 'converter', 'segment']);
  // update: the text, a label, a length; a speed on a segment is refused; an empty label removes it; text can't be emptied
  assert.ok(d.updatePart(owner, 1, 'label', 'mc-x'));
  assert.ok(d.updatePart(owner, 2, 'length', '1.2km'));
  assert.equal(d.updatePart(owner, 2, 'speed', '1G'), false);
  assert.equal(d.updatePart(owner, 1, 'text', ''), false);
  assert.ok(d.updatePart(owner, 1, 'text', 'RJ45 / FO SM'));
  assert.ok(d.updatePart(owner, 1, 'label', ''));
  assert.deepEqual(d.partEntries(owner).map((p) => [p.text, p.label, p.length, p.speed]), [['RJ45', '', '', ''], ['RJ45 / FO SM', '', '', '100M'], ['fiber-mm', '', '1.2km', '']]);
  // replace the kind: the label and description stay, a length goes with a segment that is none any more
  d.updatePart(owner, 2, 'description', 'to the camera');
  d.updatePart(owner, 2, 'label', 'run 1');
  assert.ok(d.replacePartKind(owner, 2, 'adapter', 'LC / SC'));
  const e = d.partEntries(owner)[2];
  assert.deepEqual([e.kind, e.text, e.label, e.description, e.length], ['adapter', 'LC / SC', 'run 1', 'to the camera', '']);
  // undo: one step each
  const before = d.exportText();
  d.removePart(owner, 0);
  assert.equal(d.partEntries(owner).length, 2);
  assert.ok(d.undo());
  assert.equal(d.exportText(), before);
  assert.ok(d.redo());
  d.removePart(owner, 0);
  d.removePart(owner, 0);
  assert.doesNotMatch(d.exportText(), /parts:/, 'the list goes with its last part');
});

test('ModelDoc: insertMediaConverter is one undo step — a pair, or one converter at an end — with unused labels', () => {
  const src = `netatlas: 1
devices:
  - {id: a, type: endpoint, interfaces: [p]}
  - {id: b, type: endpoint, interfaces: [p]}
links:
  - {id: l, a: "a:p", b: "b:p", medium: copper}
`;
  const d = D.ModelDoc.fromText(src, 't.yaml', 'file').doc;
  const before = d.exportText();
  assert.equal(d.insertMediaConverter('l', 'a', 'mm', true), 3);
  const owner = d.entityPath('link', 0);
  assert.deepEqual(d.partEntries(owner).map((p) => [p.kind, p.text, p.label]), [['converter', 'RJ45 / FO MM', 'mc-a'], ['segment', 'fiber-mm', ''], ['converter', 'FO MM / RJ45', 'mc-b']]);
  const r = validate.loadModel(d.exportText());
  assert.deepEqual(r.errors.map((x) => x.message), []);
  assert.deepEqual(r.findings.map((x) => x.message), []);
  assert.ok(d.undo(), 'one undo');
  assert.equal(d.exportText(), before);
  // a single converter at end b: the fibre before it; the next labels are unused ones
  assert.equal(d.insertMediaConverter('l', 'b', 'sm', false), 2);
  assert.deepEqual(d.partEntries(owner).map((p) => [p.kind, p.text, p.label]), [['segment', 'fiber-sm', ''], ['converter', 'FO SM / RJ45', 'mc-b']]);
  assert.equal(d.insertMediaConverter('l', 'a', 'sm', false), 2);
  assert.deepEqual(d.partEntries(owner).map((p) => [p.kind, p.text, p.label]), [['converter', 'RJ45 / FO SM', 'mc-a'], ['segment', 'fiber-sm', ''], ['segment', 'fiber-sm', ''], ['converter', 'FO SM / RJ45', 'mc-b']]);
  assert.equal(d.insertMediaConverter('nope', 'a', 'mm', true), 0);
});
