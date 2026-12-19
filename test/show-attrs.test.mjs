// `show_attrs` (a top-level key): the attrs keys whose values are drawn on
// device boxes and cable labels. Validation, the line rule, both views, the
// box that grows for the lines, draw.io (the same diagram), the model form's
// field; and the export gaps closed beside it (device attrs in the port CSV,
// network and route attributes, route descriptions and the model's protocols
// in the design report).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { load, model, validate, state, scene, panels } from './helpers.mjs';
import { geometry } from './scene-geometry.mjs';

const A = load('model/addresses.js');
const SCHEMA = load('yaml/schema.js');
const D = load('diagram/drawio.js');
const CSV = load('analysis/cable-plan-csv.js');
const { ModelDoc } = load('editor/document.js');
const F = load('model/fingerprint.js');

const BASE = `netatlas: 1
devices:
  - id: r1
    type: router
    attrs: {serial: FDO2231X0AB, rack_unit: 12, vendor: Cisco, mgmt: 192.0.2.10, rack: {row: B}}
    interfaces: [{id: e1}]
  - id: r2
    type: router
    attrs: {vendor: Juniper}
    interfaces: [{id: e1}]
links:
  - {id: l1, a: r1:e1, b: r2:e1, speed: 10G, attrs: {length: 3 m, serial: C-0042}}
`;
const withShow = (list) => BASE.replace('netatlas: 1\n', `netatlas: 1\nshow_attrs: ${list}\n`);
const render = (m, view) => {
  const s = new state.Session(m);
  s.setView(view);
  return s.render();
};
// the device's own entry (its identity and attribute lines) and its box
const deviceText = (m, view, id) => {
  const g = geometry(render(m, view).root);
  const own = g.entries.filter((e) => e.ref === 'device:' + id && /dev-addr/.test(e.cls));
  return { text: own.map((e) => e.texts.map((t) => t.lines.join('\n')).join('\n')).join('\n'), box: g.devices.find((x) => x.ref === 'device:' + id).box };
};

test('the format: show_attrs is a top-level key, after doc_base', () => {
  const top = SCHEMA.SCHEMA.top;
  assert.equal(top.indexOf('show_attrs'), top.indexOf('doc_base') + 1);
});

test('validation: a list of keys in their order; none, an empty list, unknown keys and nested keys are fine', () => {
  assert.equal(model(BASE).showAttrs, undefined);
  assert.deepEqual(model(withShow('[]')).showAttrs, []);
  assert.deepEqual(model(withShow('[serial, nosuchkey, rack.row]')).showAttrs, ['serial', 'nosuchkey', 'rack.row']);
  const dup = validate.loadModel(withShow('[serial, serial]'));
  assert.deepEqual(dup.errors, []);
  assert.deepEqual(dup.model.showAttrs, ['serial']);
  assert.ok(dup.warnings.some((w) => w.path === 'show_attrs[1]' && /listed twice/.test(w.message)), 'a key listed twice is a warning');
  const empty = validate.loadModel(withShow('[serial, ""]'));
  assert.ok(empty.errors.some((e) => e.path === 'show_attrs[1]' && /empty attribute key/.test(e.message)), 'an empty key is an error');
  const scalar = validate.loadModel(withShow('serial'));
  assert.ok(scalar.errors.some((e) => e.path === 'show_attrs' && /expected a list/.test(e.message)), 'a single value is not a list');
  const nested = validate.loadModel(withShow('[{a: b}]'));
  assert.ok(nested.errors.some((e) => e.path === 'show_attrs[0]'), 'a mapping is not a key');
  const many = validate.loadModel(withShow('[' + Array.from({ length: 101 }, (_, i) => 'k' + i).join(', ') + ']'));
  assert.ok(many.errors.some((e) => /too many attribute keys/.test(e.message)));
  assert.equal(many.model ? many.model.showAttrs.length : 100, 100);
});

test('shownAttrEntries: show_attrs order, addresses left to addressAttrEntries, missing keys draw nothing, long values wrap whole', () => {
  const attrs = [['vendor', 'Cisco'], ['serial', 'X1'], ['mgmt', '192.0.2.10'], ['note', 'a  b\nc']];
  assert.deepEqual(A.shownAttrEntries(attrs, ['serial', 'vendor', 'mgmt', 'nosuch']).map((x) => x.line), ['serial X1', 'vendor Cisco']);
  assert.deepEqual(A.shownAttrEntries(attrs, ['note']).map((x) => x.line), ['note a b c'], 'white space collapsed');
  assert.deepEqual(A.shownAttrEntries(attrs, undefined), []);
  assert.deepEqual(A.shownAttrEntries(attrs, []), []);
  const long = 'word '.repeat(30).trim();
  const lines = A.shownAttrEntries([['remark', long]], ['remark']);
  assert.ok(lines.length > 1 && lines.every((x) => x.key === 'remark' && x.line.length <= A.SHOWN_ATTR_WRAP));
  assert.equal(lines.map((x) => x.line).join(' '), 'remark ' + long, 'nothing is cut');
  const blob = 'X'.repeat(130);
  assert.equal(A.shownAttrEntries([['id', blob]], ['id']).map((x) => x.line).join('').replace(/^id/, '').replace(/\s/g, ''), blob);
});

test('the device box: the named attrs under its identity, in both views; the box grows; without show_attrs nothing changes', () => {
  const plain = model(BASE);
  const shown = model(withShow('[rack_unit, serial, rack.row]'));
  for (const view of ['physical', 'logical']) {
    const before = deviceText(plain, view, 'r1');
    const after = deviceText(shown, view, 'r1');
    assert.ok(!/serial FDO2231X0AB/.test(before.text), `${view}: not drawn without show_attrs`);
    assert.ok(/mgmt 192\.0\.2\.10/.test(before.text) && /mgmt 192\.0\.2\.10/.test(after.text), `${view}: an address-like attr is drawn either way`);
    for (const line of ['rack_unit 12', 'serial FDO2231X0AB', 'rack.row B']) assert.ok(after.text.includes(line), `${view}: ${line} in ${JSON.stringify(after.text)}`);
    assert.ok(after.text.indexOf('rack_unit 12') < after.text.indexOf('serial FDO2231X0AB'), `${view}: in the order of show_attrs`);
    assert.ok(!/vendor/.test(after.text), `${view}: a key not listed is not drawn`);
    assert.ok(after.box.h > before.box.h, `${view}: the box grows for the lines (${before.box.h} → ${after.box.h})`);
    if (view === 'physical') assert.ok(!/Juniper/.test(deviceText(shown, view, 'r2').text), 'r2 has none of the keys');
  }
});

test('the cable label: the named attrs under it (Physical view), in the order of show_attrs', () => {
  const g0 = geometry(render(model(BASE), 'physical').root);
  const g1 = geometry(render(model(withShow('[length, serial]')), 'physical').root);
  const label = (g) => g.linkLabels.find((l) => l.ref === 'link:l1').lines.join('\n');
  assert.ok(!/length/.test(label(g0)));
  assert.match(label(g1), /length 3 m\nserial C-0042/);
});

test('the lines name the attr they are drawn from (the Edit tab highlights it on a click)', () => {
  const m = model(withShow('[serial]'));
  const own = A.deviceOwnLines(m.index.devices.get('r1'), m.services, m.showAttrs);
  assert.deepEqual(own.filter((x) => x.field.field === 'attr').map((x) => [x.line, x.field.value]), [['mgmt 192.0.2.10', 'mgmt'], ['serial FDO2231X0AB', 'serial']]);
});

test('draw.io draws the same lines (it converts the same diagram)', () => {
  const m = model(withShow('[serial, length]'));
  const xml = D.drawioModelFile(m, 'test', (ref) => panels.tooltipFor(m, ref)).text;
  assert.ok(xml.includes('serial FDO2231X0AB'), 'device line');
  assert.ok(xml.includes('length 3 m'), 'cable line');
  const plain = D.drawioModelFile(model(BASE), 'test', (ref) => panels.tooltipFor(model(BASE), ref)).text;
  assert.ok(!plain.includes('serial FDO2231X0AB'));
});

test('the model form: show_attrs is added after doc_base, in schema order', () => {
  const doc = ModelDoc.fromText(BASE.replace('netatlas: 1\n', 'netatlas: 1\ntitle: T\ndoc_base: https://x.example/\n'), 'm.yaml', 'file').doc;
  doc.appendText(['show_attrs'], 'serial');
  doc.appendText(['show_attrs'], 'length');
  const text = doc.exportText();
  assert.match(text, /doc_base: https:\/\/x\.example\/\nshow_attrs: \[serial, length\]\ndevices:/);
  assert.deepEqual(doc.result.model.showAttrs, ['serial', 'length']);
});

test('the port CSV: the device’s own attrs as device_attr:<key> columns, repeated on its ports', () => {
  const csv = CSV.portListCsv(model(BASE)).split('\r\n');
  const head = csv[0].split(',');
  for (const k of ['device_attr:mgmt', 'device_attr:rack.row', 'device_attr:rack_unit', 'device_attr:serial', 'device_attr:vendor']) assert.ok(head.indexOf(k) >= 0, k);
  const col = head.indexOf('device_attr:vendor');
  const rows = csv.slice(1).filter((l) => l).map((l) => l.split(','));
  assert.equal(rows.find((r) => r[1] === 'r1')[col], 'Cisco');
  assert.equal(rows.find((r) => r[1] === 'r2')[col], 'Juniper');
});

// ------------------------------------------------------------- the design report's gaps

const R = load('ui/design-report.js');
const report = (text) => {
  const r = validate.loadModel(text);
  assert.ok(r.model && !r.errors.length, r.errors.map((e) => e.message).join('\n'));
  return R.designReportHtml({ model: r.model, version: '9.9.9', fileName: 'x.yaml', issues: { errors: r.errors, warnings: r.warnings, findings: r.findings }, diagrams: [] }).html;
};
const ROUTED = `netatlas: 1
protocols:
  - {id: macsec, label: MACsec, category: other, description: IEEE 802.1AE link encryption}
devices:
  - id: r1
    type: router
    interfaces: [{id: e1, ip: 10.0.0.1/24}]
    routes:
      - {prefix: 10.9.0.0/16, via: 10.0.0.2, name: to-lab, description: lab uplink via r2}
      - {prefix: 10.8.0.0/16, via: 10.0.0.2, description: only a description, attrs: {ticket: CHG-12}}
networks:
  - {id: n1, cidr: 10.0.0.0/24, attrs: {owner: netops}}
`;

test('design report: network attributes, route names with their descriptions and attributes, the protocols the model defines', () => {
  const html = report(ROUTED);
  assert.match(html, /owner:<\/span> netops/, 'a network’s attributes');
  assert.match(html, /<th[^>]*>Attributes<\/th>/);
  assert.match(html, /to-lab<br>\s*<span class="muted">lab uplink via r2<\/span>/, 'a route’s name and its description');
  assert.ok(html.includes('only a description'), 'a description without a name');
  assert.match(html, /ticket:<\/span> CHG-12/, 'a route’s attributes');
  assert.match(html, /Protocols the model defines/);
  assert.ok(html.includes('IEEE 802.1AE link encryption'), 'a protocol’s description');
  // without attributes and own protocols: no extra column, no extra table
  const bare = report(ROUTED.replace(/, attrs: \{[^}]*\}/g, '').replace(/protocols:\n  - .*\n/, ''));
  assert.ok(!/Protocols the model defines/.test(bare));
  const nets = bare.slice(bare.lastIndexOf('Networks: Default routing table'));
  assert.ok(!/<th[^>]*>Attributes<\/th>/.test(nets.slice(0, nets.indexOf('</table>'))), 'no Attributes column in the networks table');
});

test('show_attrs is display state: the model fingerprint (what analysis results are dated by) does not change with it', () => {
  assert.equal(F.fingerprintId(model(withShow('[serial, length]'))), F.fingerprintId(model(BASE)));
});
