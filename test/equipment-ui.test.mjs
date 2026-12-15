// Equipment in the interface (TASK-EQUIPMENT part C): signal and power lines drawn by pattern, in the legend and in
// draw.io; the class in the design report and the cable plan; Powered by in the details; the editor's class change.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { load, root as REPO, model, scene, panels, validate } from './helpers.mjs';

const state = load('diagram/session.js');
const legend = load('diagram/legend.js');
const D = load('diagram/drawio.js');
const R = load('ui/design-report.js');
const P = load('analysis/cable-plan-html.js');
const DOC = load('editor/document.js');

const LAB = `netatlas: 1
devices:
  - {id: psu, type: power, kind: power_supply, interfaces: [{id: out, stack: opaque}]}
  - {id: box, type: connection_box, kind: breakout, interfaces: [{id: in, stack: opaque}, {id: o1, stack: opaque}], opaque_transit: [{ports: [in, o1]}]}
  - {id: drv, type: drive, kind: stepper, interfaces: [{id: pwr, stack: opaque}, {id: step, stack: opaque}]}
  - {id: mc, type: controller, kind: motion, interfaces: [{id: step, stack: opaque}]}
interconnects:
  - id: p1
    class: power
    topology: point_to_point
    technology: {name: 24 V DC}
    endpoints:
      - {port: "psu:out", role: supply}
      - {port: "box:in", role: load}
  - id: p2
    class: power
    topology: point_to_point
    technology: {name: 24 V DC}
    endpoints:
      - {port: "box:o1", role: supply}
      - {port: "drv:pwr", role: load}
  - id: s1
    class: signal
    topology: point_to_point
    technology: {name: Step/Dir}
    endpoints:
      - {port: "mc:step", role: peer, data: send}
      - {port: "drv:step", role: peer, data: receive}
`;

const ok = () => {
  const r = validate.loadModel(LAB);
  assert.deepEqual(r.errors.map((e) => e.message), []);
  return r.model;
};

test('the physical diagram draws signal and power lines by pattern, with a mark by the label', () => {
  const m = ok();
  const s = new state.Session(m);
  const root = s.render().root;
  const cls = (id) => scene.findAll(root, (n) => scene.hasClass(n, 'ic') && n.attrs['data-ref'] === 'interconnect:' + id)[0];
  assert.ok(scene.hasClass(cls('p1'), 'ic-power') && !scene.hasClass(cls('p1'), 'ic-signal'));
  assert.ok(scene.hasClass(cls('s1'), 'ic-signal'));
  // a mark (a bolt, a wave) beside each of the three labels
  assert.equal(scene.findAll(root, (n) => scene.hasClass(n, 'ic-mark')).length, 3);
  // the styles differ by dash and width, so colour is never the only sign (styles.css)
  const css = readFileSync(join(REPO, 'src', 'styles.css'), 'utf8').replace(/\s+/g, ' ');
  assert.match(css, /\.ic-power \.ic-line[^}]*stroke-width: 3\.6; stroke-dasharray: 12 3 2 3/);
  assert.match(css, /\.ic-signal \.ic-line[^}]*stroke-width: 1\.4; stroke-dasharray: 3 3/);
});

test('the legend names signal and power only when the model has them, each with its own swatch pattern', () => {
  const m = ok();
  const items = legend.legendOf(m, 'physical').sections.flatMap((x) => x.items);
  const signal = items.find((i) => /^Signal:/.test(i.label));
  const power = items.find((i) => /^Power:/.test(i.label));
  assert.ok(signal && power);
  const dash = (i) => scene.findAll({ tag: 'g', attrs: {}, children: i.swatch }, (n) => n.attrs && n.attrs['stroke-dasharray'])[0].attrs['stroke-dasharray'];
  assert.notEqual(dash(signal), dash(power));
  const none = model(LAB.replace(/^ +class: (power|signal)\n/gm, '').replace(/role: (supply|load)/g, 'role: peer'));
  assert.ok(!legend.legendOf(none, 'physical').sections.flatMap((x) => x.items).some((i) => /^(Signal|Power):/.test(i.label)));
});

test('draw.io: the same patterns, and no label lost for the marks', () => {
  const m = ok();
  const res = D.drawioModelFile(m, 'test', (ref) => panels.tooltipFor(m, ref));
  const xml = res.xml || res.text || res.content;
  assert.match(xml, /strokeWidth=3\.6;dashed=1;fixDash=1;dashPattern=12 3 2 3;/);
  assert.match(xml, /strokeWidth=1\.4;dashed=1;fixDash=1;dashPattern=3 3;/);
  assert.ok(!/ic-mark/.test(JSON.stringify(res.lost || [])), 'the marks are not reported as lost');
});

test('the design report and the cable plan show the class, and only for a model that has one', () => {
  const m = ok();
  const html = R.designReportHtml({ model: m, version: '1', fileName: 'x.yaml', issues: { errors: [], warnings: [], findings: [] }, diagrams: [] }).html;
  assert.match(html, /<th[^>]*>Class<\/th>/);
  assert.match(html, /Power: supplies and the loads they feed/);
  assert.match(P.cablePlanHtml(m, { version: '1' }), /power interconnect/);
  assert.match(P.cablePlanHtml(m, { version: '1' }), /signal interconnect/);
  const plain = model(LAB.replace(/^ +class: (power|signal)\n/gm, '').replace(/role: (supply|load)/g, 'role: peer'));
  const h2 = R.designReportHtml({ model: plain, version: '1', fileName: 'x.yaml', issues: { errors: [], warnings: [], findings: [] }, diagrams: [] }).html;
  assert.ok(!/<th[^>]*>Class<\/th>/.test(h2) && !/Power: supplies/.test(h2));
});

test('Details: Powered by (through the breakout box), Supplies and the signals', () => {
  const m = ok();
  const text = (ref) => JSON.stringify(panels.detailsFor(m, ref));
  const drv = text('device:drv');
  assert.match(drv, /Powered by/);
  assert.match(drv, /via box/);
  assert.match(drv, /Signal inputs/);
  assert.match(text('device:psu'), /Supplies/);
  assert.match(text('device:mc'), /Signal outputs/);
  // an interconnect: its class, no access line
  assert.match(text('interconnect:p1'), /"Power"/);
  assert.ok(!/Controller \/ Target/.test(text('interconnect:p1')));
});

test('changing an interconnect\'s class removes what the new class forbids, in one undo step', () => {
  const doc = DOC.ModelDoc ? DOC.ModelDoc.fromText(LAB, 'lab.yaml', 'file').doc : null;
  assert.ok(doc);
  const idx = doc.text(['interconnects', 2, 'id']) === 's1' ? 2 : -1;
  assert.equal(idx, 2);
  // a signal line as power: roles peer go, the data of its ends goes
  const gone = doc.setInterconnectClass(['interconnects', 2], 'power');
  assert.ok(gone.some((x) => /role peer/.test(x)) && gone.includes('data'));
  assert.equal(doc.text(['interconnects', 2, 'class']), 'power');
  doc.undo();
  assert.equal(doc.text(['interconnects', 2, 'class']), 'signal');
  assert.equal(doc.text(['interconnects', 2, 'endpoints', 0, 'role']), 'peer');
  // back to data: the class key goes
  doc.setInterconnectClass(['interconnects', 2], 'data');
  assert.equal(doc.get(['interconnects', 2, 'class']), undefined);
});

test('Details: a fan-out over the cap says so in text, never silently', () => {
  const N = 40;
  const loads = Array.from({ length: N }, (_, i) => `  - {id: l${i}, type: drive, kind: stepper, interfaces: [{id: pwr, stack: opaque}]}`).join('\n');
  const eps = Array.from({ length: N }, (_, i) => `{port: "l${i}:pwr", role: load}`).join(', ');
  const txt = `netatlas: 1\ndevices:\n  - {id: psu, type: power, kind: power_supply, interfaces: [{id: out, stack: opaque}]}\n${loads}\ninterconnects:\n  - {id: bus, class: power, topology: shared, technology: {name: 24 V DC}, endpoints: [{port: "psu:out", role: supply}, ${eps}]}\n`;
  const r = validate.loadModel(txt);
  assert.deepEqual(r.errors.map((e) => e.message), []);
  assert.match(JSON.stringify(panels.detailsFor(r.model, 'device:psu')), /and more \(the nearest 32 are listed\)/);
  assert.ok(!/and more/.test(JSON.stringify(panels.detailsFor(ok(), 'device:psu'))), 'a small model shows no cut');
});
