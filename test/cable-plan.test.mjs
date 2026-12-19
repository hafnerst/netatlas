// The cable and port plan (analysis/cable-plan.ts, cable-plan-csv.ts): rows, order, free ports,
// interconnects, attrs, missing data, determinism and hostile text in the CSV.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { validate, load, example, exampleNames, publicExampleNames } from './helpers.mjs';

const P = load('analysis/cable-plan.js');
const C = load('analysis/cable-plan-csv.js');

const model = (text) => {
  const r = validate.loadModel(text);
  assert.deepEqual(r.errors.map((e) => e.message), [], 'valid');
  return r.model;
};

/** The cells of a CSV text (RFC 4180, CRLF). */
function parse(text) {
  const rows = [];
  let row = [];
  let v = '';
  let q = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (q) {
      if (ch === '"') {
        if (text[i + 1] === '"') {
          v += '"';
          i++;
        } else q = false;
      } else v += ch;
    } else if (ch === '"') q = true;
    else if (ch === ',') {
      row.push(v);
      v = '';
    } else if (ch === '\r' && text[i + 1] === '\n') {
      row.push(v);
      rows.push(row);
      row = [];
      v = '';
      i++;
    } else v += ch;
  }
  return rows;
}

const YAML = `netatlas: 1
title: Plan
groups:
  - {id: site, label: Site B, kind: site}
  - {id: rack1, label: Rack 1, kind: rack, parent: site}
  - {id: sitea, label: Site A, kind: site}
devices:
  - id: sw
    type: switch
    label: Core switch
    group: rack1
    attrs: {rack_unit: U12, serial: SN-1}
    interfaces:
      - {id: Gi1/0/10, vlans: 20}
      - {id: Gi1/0/2, vlans: [10, 20], native: 10, attrs: {sfp: LR}}
      - {id: Gi1/0/1, vlans: 20}
      - {id: Gi1/0/3, vlans: 20}
  - id: pc
    type: endpoint
    label: PC
    group: sitea
    interfaces: [{id: eth0, ip: 10.0.0.2/24}]
  - id: lone
    type: endpoint
    interfaces: [{id: eth0}]
links:
  - id: l1
    cable: C-001
    a: {device: sw, interface: Gi1/0/1, speed: 1G, duplex: full}
    b: {device: pc, interface: eth0, speed: 1G, duplex: full}
    medium: copper
    speed: 1G
    attrs: {length: 3 m}
  - id: l2
    a: sw:Gi1/0/2
    b: lone:eth0
`;

test('rows: sorted by location, device, natural port order; free ports listed', () => {
  const plan = P.buildCablePlan(model(YAML));
  const sw = plan.ports.filter((p) => p.device === 'sw').map((p) => p.port);
  assert.deepEqual(sw, ['Gi1/0/1', 'Gi1/0/2', 'Gi1/0/3', 'Gi1/0/10']);
  const free = plan.ports.filter((p) => p.free).map((p) => `${p.device}:${p.port}`);
  assert.deepEqual(free, ['sw:Gi1/0/3', 'sw:Gi1/0/10']);
  // location order: Site A before Site B; no location last
  assert.deepEqual(plan.ports.map((p) => p.device), ['pc', 'sw', 'sw', 'sw', 'sw', 'lone']);
  assert.deepEqual(plan.sheets.map((s) => s.location.join('/')), ['Site A', 'Site B/Rack 1', '']);
  assert.equal(plan.ports.find((p) => p.port === 'Gi1/0/1').farEnds[0], 'pc:eth0');
});

test('cables: cable id, its source, attrs, ends, labels', () => {
  const plan = P.buildCablePlan(model(YAML));
  const c1 = plan.cables.find((c) => c.id === 'l1');
  assert.equal(c1.cableId, 'C-001');
  assert.equal(c1.cableIdSource, 'cable');
  assert.equal(c1.labelA, 'C-001 sw:Gi1/0/1 → pc:eth0');
  assert.equal(c1.labelB, 'C-001 pc:eth0 → sw:Gi1/0/1');
  const c2 = plan.cables.find((c) => c.id === 'l2');
  assert.equal(c2.cableId, 'l2');
  assert.equal(c2.cableIdSource, 'id');
  assert.deepEqual(plan.cableAttrKeys, ['length']);
  assert.deepEqual(plan.portAttrKeys, ['sfp']);
  assert.deepEqual(plan.deviceAttrKeys, ['rack_unit', 'serial']);
  assert.equal(c1.a.speed, '1G');
  assert.equal(c2.a.mode, 'trunk');
  assert.equal(c2.a.vlans, '10, 20');
  assert.equal(c2.a.native, '10');
});

test('missing data is listed and counted, never blank', () => {
  const plan = P.buildCablePlan(model(YAML));
  const g = (id) => plan.missing.find((m) => m.id === id).items;
  assert.deepEqual(g('no-cable-id'), ['l2']);
  assert.deepEqual(g('no-medium'), ['l2']);
  assert.deepEqual(g('no-speed'), ['l2']);
  assert.deepEqual(g('port-no-speed'), ['lone:eth0', 'sw:Gi1/0/2']);
  assert.deepEqual(g('no-location'), ['lone']);
  assert.deepEqual(g('no-port'), []);
});

test('test plan: link, neighbor, vlan and reachability lines, each a configuration expectation', () => {
  const plan = P.buildCablePlan(model(YAML));
  const cats = new Set(plan.tests.map((t) => t.category));
  for (const c of ['link', 'neighbor', 'vlan']) assert.ok(cats.has(c), c);
  assert.deepEqual(plan.tests.map((t) => t.id).slice(0, 2), ['T-001', 'T-002']);
  const nb = plan.tests.find((t) => t.category === 'neighbor' && t.check.includes('sw:Gi1/0/1'));
  assert.match(nb.expected, /pc \(PC\), port eth0/);
});

test('interconnects are rows and their ports are ports', () => {
  const m = model(example('vme-rack.yaml'));
  const plan = P.buildCablePlan(m);
  assert.equal(plan.cables.filter((c) => c.kind === 'interconnect').length, m.interconnects.length);
  assert.ok(m.interconnects.length > 0);
  assert.ok(plan.ports.some((p) => p.opaque && !p.free));
  const shared = plan.cables.find((c) => c.kind === 'interconnect' && c.direction === 'shared medium');
  assert.ok(shared && shared.more.length > 0, 'a bus lists its further attachments');
});

test('CSV: header, one row per cable and per port, attr columns', () => {
  const m = model(YAML);
  const cables = parse(C.cableListCsv(m));
  const plan = P.buildCablePlan(m);
  assert.equal(cables.length - 1, plan.cables.length, 'a header plus one row per cable');
  assert.equal(cables[0][0], 'cable_id');
  assert.equal(cables[0][cables[0].length - 1], 'attr:length');
  assert.equal(cables[1].length, cables[0].length);
  const ports = parse(C.portListCsv(m));
  assert.equal(ports.length - 1, plan.ports.length);
  // the port's attrs, then the device's own (device_attr:<key>, repeated on each of its ports)
  const firstDev = ports[0].findIndex((h) => h.indexOf('device_attr:') === 0);
  assert.equal(ports[0][firstDev - 1], 'attr:sfp');
  assert.deepEqual(ports[0].slice(firstDev), plan.deviceAttrKeys.map((k) => 'device_attr:' + k));
  assert.ok(plan.deviceAttrKeys.length > 0);
  const status = ports[0].indexOf('status');
  assert.deepEqual(ports.slice(1).map((r) => r[status]).filter((s) => s === 'free').length, plan.ports.filter((p) => p.free).length);
});

test('CSV: a hostile label is neutralised as a formula', () => {
  const m = model(YAML.replace('label: Core switch', 'label: =HYPERLINK("x")').replace('cable: C-001', 'cable: "@cmd"'));
  const csv = C.cableListCsv(m) + C.portListCsv(m);
  assert.ok(csv.includes("'=HYPERLINK"), 'device label');
  assert.ok(csv.includes("'@cmd"), 'cable id');
  for (const row of parse(csv)) for (const cell of row) assert.ok(!/^[=+@\t\r]/.test(cell), cell);
});

test('CSV: no cell has a formula after a semicolon, and multi-values are joined with a comma', () => {
  const m = model(YAML.replace('label: Core switch', 'label: "Core;=1+1;@x"').replace('{length: 3 m}', '{length: "x;=HYPERLINK(1)"}'));
  m.links[0].description = 'a;+b';
  const csv = C.cableListCsv(m) + C.portListCsv(m);
  for (const row of parse(csv)) for (const cell of row) for (const part of cell.split(';')) assert.ok(!/^[=+\-@\t\r]/.test(part) || part === cell, JSON.stringify(cell));
  assert.ok(csv.includes("Core;'=1+1;'@x"));
  const multi = parse(C.portListCsv(model(YAML.replace('ip: 10.0.0.2/24', 'ip: [10.0.0.2/24, 10.0.1.2/24]'))));
  const col = multi[0].indexOf('addresses');
  assert.ok(multi.some((r) => r[col] === '10.0.0.2/24, 10.0.1.2/24'));
});

test('locations are the group id path: two racks with the same label are two sheets; duplicate cable ids are listed', () => {
  const y = `netatlas: 1
title: T
groups:
  - {id: site, label: Site, kind: site}
  - {id: r1, label: Rack 1, kind: rack, parent: site}
  - {id: r2, label: Rack 1, kind: rack, parent: site}
devices:
  - {id: sw1, type: switch, group: r1, interfaces: [{id: p1, vlans: 20}, {id: p2, vlans: 20}, {id: p3, vlans: 20}]}
  - {id: sw2, type: switch, group: r2, interfaces: [{id: p1, vlans: 20}, {id: p2, vlans: 20}, {id: p3, vlans: 20}]}
links:
  - {id: a, cable: C-12, a: sw1:p1, b: sw2:p1}
  - {id: b, cable: C-12, a: sw1:p2, b: sw2:p2}
  - {id: c, cable: "c-1\u200b2", a: sw1:p3, b: sw2:p3}
`;
  const plan = P.buildCablePlan(model(y));
  assert.equal(plan.sheets.length, 2);
  assert.deepEqual(plan.sheets.map((s) => s.devices.map((d) => d.device)), [['sw1'], ['sw2']]);
  assert.deepEqual(plan.sheets.map((s) => s.location.join('/')), ['Site/Rack 1 (r1)', 'Site/Rack 1 (r2)']);
  assert.deepEqual(plan.bom.devicesByLocation.map((x) => x.count), [1, 1]);
  assert.deepEqual(plan.missing.find((m) => m.id === 'duplicate-cable-id').items, ['C-12: links a, b']);
  assert.equal(plan.missing.find((m) => m.id === 'lookalike-cable-id').items.length, 1);
});

test('determinism: reversed lists give the same plan and CSV', () => {
  for (const name of publicExampleNames) {
    const a = model(example(name));
    const b = model(example(name));
    b.devices.reverse();
    b.links.reverse();
    b.groups.reverse();
    b.interconnects.reverse();
    b.relations.reverse();
    for (const d of b.devices) {
      d.interfaces.reverse();
      d.logical.reverse();
      d.opaquePorts.reverse();
    }
    assert.equal(C.cableListCsv(a), C.cableListCsv(b), name + ' cables');
    assert.equal(C.portListCsv(a), C.portListCsv(b), name + ' ports');
    assert.deepEqual(P.buildCablePlan(a).tests, P.buildCablePlan(b).tests, name + ' tests');
  }
});

test('every example builds a plan; every physical port is listed once', () => {
  for (const name of exampleNames) {
    const r = validate.loadModel(example(name));
    if (!r.model) continue;
    const plan = P.buildCablePlan(r.model);
    const expected = r.model.devices.reduce((n, d) => n + d.interfaces.filter((i) => i.type === 'physical').length + d.opaquePorts.length, 0);
    assert.equal(plan.ports.length, expected, name);
    assert.equal(plan.cables.length, r.model.links.length + r.model.interconnects.length, name);
    const used = plan.ports.filter((p) => !p.free).length + plan.ports.filter((p) => p.free).length;
    assert.equal(used, plan.ports.length);
    for (const cell of parse(C.portListCsv(r.model)).flat()) assert.ok(!/^[=+@]/.test(cell), name + ': ' + cell);
  }
});

// ---- the HTML document
const H = load('analysis/cable-plan-html.js');
const html = (m) => H.cablePlanHtml(m, { version: '9.9.9' });

test('HTML: sections, CSP, no script, no external reference, no event attributes', () => {
  for (const name of publicExampleNames) {
    const out = html(model(example(name)));
    for (const id of ['summary', 'bom', 'cables', 'sheets', 'ports', 'logical', 'tests', 'missing']) assert.ok(out.includes(`id="${id}"`), `${name}: ${id}`);
    assert.match(out, /Content-Security-Policy/);
    assert.ok(!/<script/i.test(out), name + ': script');
    assert.ok(!/\son[a-z]+\s*=/i.test(out), name + ': on*');
    assert.ok(!/(?:src|href)="(?:https?:)?\/\//i.test(out), name + ': external');
    assert.ok(!/\d{4}-\d{2}-\d{2}T/.test(out), name + ': no time');
  }
});

test('HTML: the test plan has empty Result, Date and Signature columns; free ports and missing data show', () => {
  const out = html(model(YAML));
  assert.ok(out.includes('Result') && out.includes('Signature'));
  assert.ok(out.includes('free'));
  assert.ok(out.includes('Cables without a cable id'));
  assert.ok(out.includes('T-001'));
  assert.ok(out.includes('rack_unit') && out.includes('U12'), 'device attrs');
  assert.ok(out.includes('length') && out.includes('3 m'), 'cable attrs');
});

test('HTML: hostile model text is escaped and no link is made from it', () => {
  const m = model(YAML.replace('label: Core switch', `label: '<script>alert(1)</script>"&</style> ‮'`));
  m.links[0].doc = ['javascript:alert(1)', 'https://example.org/ok'];
  const out = html(m);
  assert.ok(out.includes('href="https://example.org/ok"') && out.includes('noopener noreferrer'));
  assert.ok(!out.includes('<script>alert'), 'script');
  assert.ok(!out.includes('</style>"'), 'style');
  assert.ok(!/href="javascript/i.test(out), 'link');
  assert.ok(out.includes('&lt;script&gt;'));
  assert.ok(!out.includes(' ') && !out.includes('‮'), 'invisible characters are shown as marks');
});

test('HTML: deterministic with reversed lists', () => {
  for (const name of publicExampleNames) {
    const a = model(example(name));
    const b = model(example(name));
    b.devices.reverse();
    b.links.reverse();
    b.groups.reverse();
    for (const d of b.devices) d.interfaces.reverse();
    assert.equal(html(a), html(b), name);
  }
});

test('CSV: invisible and bidi characters are shown as marks, as in the HTML', () => {
  const m = model(YAML);
  m.links[0].cable = 'C-\u202e12\u202c\u200b';
  m.devices[0].label = 'a\u{E0041}b\u034f';
  const csv = C.cableListCsv(m) + C.portListCsv(m);
  assert.ok(!/[\u00AD\u034F\u061C\u180B-\u180F\u200B-\u200F\u202A-\u202E\u2060-\u206F\uFE00-\uFE0F\uFEFF]|\uDB40/.test(csv));
  assert.ok(csv.includes('C-⟨U+202E⟩12⟨U+202C⟩⟨U+200B⟩'));
  assert.ok(html(m).includes('⟨U+202E⟩'));
});

test('look-alike cable ids: dashes (hyphen, minus, non-breaking hyphen), invisible characters and case', () => {
  const y = `netatlas: 1
title: T
devices:
  - {id: a, type: switch, interfaces: [{id: p1, vlans: 20}, {id: p2, vlans: 20}, {id: p3, vlans: 20}, {id: p4, vlans: 20}, {id: p5, vlans: 20}]}
  - {id: b, type: switch, interfaces: [{id: p1, vlans: 20}, {id: p2, vlans: 20}, {id: p3, vlans: 20}, {id: p4, vlans: 20}, {id: p5, vlans: 20}]}
links:
  - {id: l1, cable: "C-12", a: a:p1, b: b:p1}
  - {id: l2, cable: "C\\u221212", a: a:p2, b: b:p2}
  - {id: l3, cable: "C\\u201112", a: a:p3, b: b:p3}
  - {id: l4, cable: "c-1\\u200b2", a: a:p4, b: b:p4}
  - {id: l5, cable: "D-7", a: a:p5, b: b:p5}
`;
  const plan = P.buildCablePlan(model(y));
  const g = plan.missing.find((m) => m.id === 'lookalike-cable-id').items;
  assert.equal(g.length, 1, JSON.stringify(g));
  for (const id of ['"C-12"', '"C−12"', '"C‑12"', '"c-1​2"']) assert.ok(g[0].includes(id), id);
  assert.ok(!g[0].includes('D-7'));
});
