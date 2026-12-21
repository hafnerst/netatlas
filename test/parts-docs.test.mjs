// Cable parts and splits in the documents: the cable plan's rows, legs and bill of materials, the cable list CSV,
// the design report and the PDF (model/cable-parts.ts helpers; analysis/cable-plan*.ts; ui/design-report.ts).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { load, validate, example } from './helpers.mjs';

const PLAN = load('analysis/cable-plan.js');
const HTML = load('analysis/cable-plan-html.js');
const CSV = load('analysis/cable-plan-csv.js');
const CP = load('model/cable-parts.js');
const R = load('ui/design-report.js');

const MODEL = `netatlas: 1
title: parts
devices:
  - {id: a, type: endpoint, interfaces: [{id: eth0}, {id: console, stack: opaque}]}
  - {id: b, type: endpoint, interfaces: [{id: eth0}, {id: com1, stack: opaque}, {id: usb0, stack: opaque}]}
links:
  - id: l1
    cable: C-1
    a: {device: a, interface: eth0}
    b: {device: b, interface: eth0}
    medium: copper
    parts:
      - {connector: RJ45}
      - {converter: "RJ45 / FO MM", label: mc-a}
      - {segment: fiber-mm, length: 80m}
      - {converter: "FO MM / RJ45", label: mc-b}
interconnects:
  - id: y
    topology: point_to_point
    technology: {name: RS-232}
    endpoints:
      - {port: "a:console"}
      - {port: "b:com1"}
      - {port: "b:usb0"}
    parts:
      - {connector: RJ45}
      - {segment: Flat, length: 2m}
      - split: "Y, RJ45 / 2 x RS-232"
        label: y1
        legs:
          - end: "b:com1"
            label: to COM1
            parts: [{connector: DB9}]
          - end: "b:usb0"
            parts:
              - {adapter: "RS-232 / USB", label: FTDI}
              - {segment: flat, length: 1.5km}
              - {segment: flat, length: "free text"}
`;
const model = (t = MODEL) => {
  const v = validate.loadModel(t);
  assert.deepEqual(v.errors.map((e) => e.message), []);
  return v.model;
};

test('helpers: one line of parts, totals in metres', () => {
  const m = model();
  assert.equal(CP.partsLine(m.links[0].parts), 'RJ45 · converter mc-a · fiber-mm 80m · converter mc-b');
  assert.equal(CP.totalLengthM(m.links[0].parts), 80);
  const ic = m.interconnects[0];
  assert.equal(CP.splitName(ic.split), 'y1');
  assert.equal(CP.allParts(ic).length, 2 + 1 + 3);
  assert.equal(CP.totalLengthM(CP.allParts(ic)), null, 'a segment without a length: no total');
  assert.equal(CP.metresText(1500.0004), '1500 m');
});

test('the plan: a cable says what is on it; a split cable has its trunk and one entry per leg', () => {
  const plan = PLAN.buildCablePlan(model());
  const l = plan.cables.find((c) => c.id === 'l1');
  assert.equal(l.via, 'RJ45 · converter mc-a · fiber-mm 80m · converter mc-b');
  assert.equal(l.lengthM, 80);
  const y = plan.cables.find((c) => c.id === 'y');
  assert.equal(y.via, 'RJ45 · Flat 2m');
  assert.equal(y.split, 'y1');
  assert.deepEqual(y.more, [], 'no generic "more" endpoints on a split');
  assert.deepEqual(y.legs.map((g) => [g.end.device + ':' + g.end.port, g.label, g.via]), [['b:com1', 'to COM1', 'DB9'], ['b:usb0', '', 'adapter FTDI · flat 1.5km · flat free text']]);
  assert.equal(y.legs[0].channelVia, 'RJ45 · Flat 2m · DB9');
  assert.equal(y.legs[0].lengthM, 2);
  assert.equal(y.legs[1].lengthM, null);
  assert.equal(y.legs[0].labelText, 'y b:com1 → a:console');
  // the ports: a leg port's far end is the trunk end only; the trunk port's are the legs' ends
  const far = (d, p) => plan.ports.find((x) => x.device === d && x.port === p).farEnds;
  assert.deepEqual(far('b', 'com1'), ['a:console']);
  assert.deepEqual(far('a', 'console'), ['b:com1', 'b:usb0']);
  // the test plan: one line per leg, with the parts
  const lines = plan.tests.filter((t) => t.check.startsWith('Interconnect y'));
  assert.equal(lines.length, 2);
  assert.ok(lines[0].expected.includes('via RJ45 · Flat 2m · DB9'));
});

test('the bill of materials counts parts by kind and text, with segment lengths in metres (mixed units, one without a length)', () => {
  const bom = PLAN.buildCablePlan(model()).bom;
  const row = (k, t) => bom.parts.find((p) => p.kind === k && p.text === t);
  assert.equal(row('Connector', 'RJ45').count, 2);
  assert.equal(row('Connector', 'DB9').count, 1);
  assert.equal(row('Media converter', 'RJ45 / FO MM').count, 1);
  assert.equal(row('Adapter', 'RS-232 / USB').count, 1);
  assert.equal(row('Split', 'Y, RJ45 / 2 x RS-232').count, 1);
  // "Flat" and "flat" are one medium; 2 m + 1.5 km = 1502 m; one segment has no length
  const flat = row('Cable segment', 'flat');
  assert.deepEqual([flat.count, flat.lengthM, flat.unmeasured], [3, 1502, 1]);
  assert.deepEqual([row('Cable segment', 'fiber-mm').lengthM, row('Cable segment', 'fiber-mm').unmeasured], [80, 0]);
  // a fixed order: kind, then text
  assert.deepEqual(bom.parts.map((p) => p.kind), ['Connector', 'Connector', 'Cable segment', 'Cable segment', 'Adapter', 'Media converter', 'Media converter', 'Split']);
  // a model without parts has none
  assert.deepEqual(PLAN.buildCablePlan(validate.loadModel(example('dmz-services.yaml')).model).bom.parts, []);
});

test('the plan HTML shows the parts, the legs and the bill of materials; deterministic', () => {
  const m = model();
  const h = HTML.cablePlanHtml(m, { version: '9.9.9' });
  assert.equal(h, HTML.cablePlanHtml(model(), { version: '9.9.9' }));
  for (const s of ['via RJ45 · converter mc-a · fiber-mm 80m · converter mc-b', 'trunk: RJ45 · Flat 2m', 'split: y1', 'to COM1', 'Cable parts (connectors', '1502 m + 1 without a length', 'y b:usb0 → a:console']) assert.ok(h.includes(s), s);
  assert.ok(!h.includes('also:'), 'no generic more endpoints on the split');
});

test('the cable list CSV: a parts column, lengths as numbers, one row per leg of a split', () => {
  const csv = CSV.cableListCsv(model());
  const rows = csv.trim().split('\r\n');
  const head = rows[0].split(',');
  for (const c of ['via', 'length_m', 'split', 'leg', 'leg_label']) assert.ok(head.includes(c), c);
  const at = (r, c) => r.split(',')[head.indexOf(c)];
  const l1 = rows.find((r) => r.startsWith('C-1,'));
  assert.equal(at(l1, 'length_m'), '80');
  assert.equal(at(l1, 'via'), 'RJ45 · converter mc-a · fiber-mm 80m · converter mc-b');
  const legs = rows.filter((r) => r.startsWith('y,'));
  assert.equal(legs.length, 2);
  assert.deepEqual(legs.map((r) => [at(r, 'leg'), at(r, 'b_port'), at(r, 'length_m'), at(r, 'split')]), [['1', 'usb0'.length && 'com1', '2', 'y1'], ['2', 'usb0', '', 'y1']]);
  assert.equal(at(legs[0], 'via'), 'RJ45 · Flat 2m · DB9');
  assert.equal(csv, CSV.cableListCsv(model()));
});

test('a part text that starts a formula is neutralised in the CSV and shown as text in the HTML', () => {
  const evil = MODEL.replace('{connector: RJ45}\n      - {converter', '{connector: "=HYPERLINK(\\"http://x\\",\\"y\\")"}\n      - {converter');
  assert.ok(evil.includes('HYPERLINK'));
  const m = model(evil);
  const csv = CSV.cableListCsv(m);
  assert.ok(!/(^|,)"?=HYPERLINK/m.test(csv), 'no cell starts with =');
  assert.ok(csv.includes("'=HYPERLINK") || csv.includes("\"'=HYPERLINK"), 'the cell is made text');
  assert.ok(!HTML.cablePlanHtml(m, { version: '1' }).includes('<a href="http://x'));
});

test('the PDF of the plan and of the report renders with parts (a part text with an invisible character is a visible mark)', () => {
  const evil = MODEL.replace('label: mc-a', 'label: "mc\\u202Ea"');
  const m = model(evil);
  const pdf = Buffer.from(HTML.cablePlanPdf(m, { version: '9.9.9' })).toString('latin1');
  assert.ok(pdf.startsWith('%PDF-'));
  assert.ok(!pdf.includes('‮'));
});

test('the design report lists the parts of interconnects and of cables; a model without parts keeps its report', () => {
  const m = model();
  const html = (mm) => R.designReportHtml({ model: mm, version: '1', fileName: 'x.yaml', issues: { errors: [], warnings: [], findings: [] }, diagrams: [] }).html;
  const h = html(m);
  for (const s of ['Cables with passive parts', 'C-1', 'RJ45 · converter mc-a · fiber-mm 80m · converter mc-b', 'trunk: RJ45 · Flat 2m', 'split: y1', 'leg 1 to b:com1 (to COM1): DB9', 'leg 2 to b:usb0']) assert.ok(h.includes(s), s);
  const plain = html(validate.loadModel(example('dmz-services.yaml')).model);
  assert.ok(!plain.includes('Cables with passive parts'));
});
