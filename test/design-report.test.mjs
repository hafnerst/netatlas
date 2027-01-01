// Export → Design report… (src/ui/design-report.ts): one standalone HTML
// document on the shared writer (model/html-doc.ts). Every section is there
// or says it has nothing; the same model gives the same bytes whatever the
// order of its lists; model text never becomes markup, a link or a script.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { load, root, example, publicExampleNames, validate } from './helpers.mjs';

const R = load('ui/design-report.js');

const SECTIONS = ['diagrams', 'locations', 'devices', 'addressing', 'layer2', 'routing', 'services', 'security', 'multicast', 'demands', 'resilience', 'findings', 'assumptions', 'appendix'];

/** A report of a model text; `turn` changes the model before the report (e.g. reverses its lists). */
function reportOf(text, turn = () => {}, diagrams = []) {
  const r = validate.loadModel(text);
  assert.ok(r.model && !r.errors.length, r.errors.map((e) => e.message).join('\n'));
  turn(r.model, r);
  return R.designReportHtml({ model: r.model, version: '9.9.9', fileName: 'x.yaml', issues: { errors: r.errors, warnings: r.warnings, findings: r.findings }, diagrams });
}

function reverseAll(m, r) {
  for (const k of ['devices', 'links', 'networks', 'groups', 'relations', 'interconnects', 'demands', 'failureDomains', 'experiments', 'views']) m[k].reverse();
  for (const d of m.devices) {
    d.interfaces.reverse();
    d.logical.reverse();
    d.routes.reverse();
    d.services.reverse();
    d.attrs.reverse();
    d.dnsNames.reverse();
  }
  r.findings.reverse();
  r.warnings.reverse();
}

test('every public example: every section is present, with content or a line saying there is none', () => {
  for (const name of publicExampleNames) {
    const { html, lost } = reportOf(example(name));
    for (const id of SECTIONS) {
      assert.match(html, new RegExp(`<section class="sec[^"]*" id="${id}">\\n<h2>`), `${name}: ${id}`);
      assert.match(html, new RegExp(`<a href="#${id}">`), `${name}: ${id} in the contents`);
    }
    assert.deepEqual(lost, []);
    // no empty cell: an unknown value is "—"
    assert.doesNotMatch(html, /<td(?: class="(?:num|nowrap)(?: nowrap)?")?><\/td>/, name);
    assert.match(html, /<dt>Written by<\/dt><dd>NetAtlas 9\.9\.9<\/dd>/);
    assert.match(html, /<dt>Model format<\/dt><dd>netatlas: 1<\/dd>/);
    assert.match(html, /<dt>Model fingerprint<\/dt><dd><code>[0-9a-f]{16}<\/code><\/dd>/);
    // no time of writing: a date may only be one the model itself writes (an expiry date, `as_of`)
    const stated = new Set(example(name).match(/\b20\d\d-\d\d-\d\d\b/g) || []);
    for (const d of html.match(/\b20\d\d-\d\d-\d\d\b/g) || []) assert.ok(stated.has(d), `${name}: no time (${d})`);
    assert.doesNotMatch(html, /GMT|UTC/, `${name}: no time`);
  }
});

test('deterministic: the same model gives the same bytes, also with every list reversed', () => {
  for (const name of publicExampleNames) {
    const a = reportOf(example(name)).html;
    assert.equal(reportOf(example(name)).html, a, name);
    // the fingerprint identifies the model as written (model/fingerprint.ts), so reordered lists change it, and only it
    const FP = /<dt>Model fingerprint<\/dt><dd><code>[0-9a-f]{16}<\/code>/;
    assert.match(a, FP);
    const b = reportOf(example(name), reverseAll).html.replace(FP, FP.exec(a)[0]);
    if (a !== b) {
      let i = 0;
      while (a[i] === b[i]) i++;
      assert.fail(`${name}: differs at ${i}: …${a.slice(Math.max(0, i - 200), i + 100)}… vs …${b.slice(Math.max(0, i - 200), i + 100)}…`);
    }
  }
});

test('the richest example has content in its sections', () => {
  const { html } = reportOf(example('enterprise-campus.yaml'));
  const section = (id) => new RegExp(`<section class="sec[^"]*" id="${id}">([\\s\\S]*?)\\n<section class="sec`).exec(html)[1];
  for (const id of ['locations', 'devices', 'addressing', 'layer2', 'services']) assert.match(section(id), /<table/, id);
  assert.match(section('findings'), /The consistency checks find nothing/);
  assert.match(/id="findings">([\s\S]*?)<section class="sec/.exec(reportOf(example('consistency-checks.yaml')).html)[1], /<table/, 'a model with findings lists them');
  assert.match(section('layer2'), /root bridge|share the lowest configured priority|spanning tree off/);
  assert.match(html, /Results on the configured model/);
});

const HOSTILE = `<script>alert(1)</script> "q" & </style> \u2028 \u202eevil\u202c`;

test('a hostile model gives no element, attribute or link from its text', () => {
  const y = JSON.stringify;
  const text = `netatlas: 1
title: ${y(HOSTILE)}
description: ${y(HOSTILE)}
groups:
  - id: site1
    label: ${y(HOSTILE)}
    kind: site
    doc: ["javascript:alert(1)", "https://ok.example/x?a=1&b=<2>"]
devices:
  - id: r1
    label: ${y(HOSTILE)}
    type: router
    group: site1
    description: ${y(HOSTILE)}
    doc: ["data:text/html,<b>x</b>", "JaVaScRiPt:alert(2)"]
    attrs: { "serial</td><script>": ${y(HOSTILE)} }
    interfaces:
      - { id: "e0", ip: [10.0.0.1/24], description: ${y(HOSTILE)} }
  - id: sw1
    label: ${y(HOSTILE)}
    type: switch
    interfaces:
      - { id: "p1", vlans: [10] }
links:
  - { id: l1, a: { device: r1, iface: e0 }, b: { device: sw1, iface: p1 }, medium: copper, label: ${y(HOSTILE)}, doc: ["vbscript:x"] }
networks:
  - { id: n1, label: ${y(HOSTILE)}, cidr: 10.0.0.0/24, vlan: 10, description: ${y(HOSTILE)} }
`;
  const r = validate.loadModel(text);
  assert.ok(r.model, r.errors.map((e) => e.message).join('\n'));
  const { html } = R.designReportHtml({ model: r.model, version: '1', fileName: 'x.yaml', issues: { errors: r.errors, warnings: r.warnings, findings: r.findings }, diagrams: [{ title: HOSTILE, caption: HOSTILE, svg: '<svg xmlns="http://www.w3.org/2000/svg"><script>alert(3)</script></svg>', width: 10, height: 10 }] });
  assert.doesNotMatch(html, /<script|<img src=(?!"data:image\/svg\+xml;base64,)/i);
  assert.equal((html.match(/<\/style>/g) || []).length, 1);
  assert.ok(!/[\u2028\u2029\u202a-\u202e]/.test(html), 'invisible characters are shown as marks');
  assert.match(html, /⟨U\+202E⟩/);
  for (const m of html.matchAll(/<([a-z0-9]+)((?:\s[^>]*)?)>/gi)) {
    assert.doesNotMatch(m[2], /\son[a-z]+\s*=/i, m[0]);
    const href = /href="([^"]*)"/.exec(m[2]);
    if (href) assert.match(href[1], /^(#[a-z][a-z0-9-]*|https:\/\/ok\.example\/x\?a=1&amp;b=%3C2%3E)$/, m[0]);
    const src = /src="([^"]*)"/.exec(m[2]);
    if (src) assert.match(src[1], /^data:image\/svg\+xml;base64,[A-Za-z0-9+/=]+$/);
  }
  assert.match(html, /<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; img-src data:; base-uri 'none'; form-action 'none'">/);
  assert.match(html, /rel="noopener noreferrer"/);
  assert.doesNotMatch(html, /(?:src|href)="(?:https?:)?\/\/(?!ok\.example\/)/, 'no external reference but the valid documentation link');
});

test('a diagram that could not be drawn is named, never dropped', () => {
  const res = reportOf(example('private-house.yaml'), () => {}, [{ title: 'Logical · Empty', svg: null, width: 0, height: 0, note: 'it shows no device' }]);
  assert.deepEqual(res.lost, ['the diagram “Logical · Empty” (it shows no device)']);
  assert.match(res.html, /<h3>Logical · Empty<\/h3>\n<p class="none">Not drawn: it shows no device\.<\/p>/);
});

test('saved views: by name, then id, whatever their order in the file', () => {
  const r = validate.loadModel(example('private-house.yaml'));
  const names = R.reportViews(r.model).map((v) => v.name);
  r.model.views.reverse();
  assert.deepEqual(R.reportViews(r.model).map((v) => v.name), names);
  assert.ok(names.length > 1);
});

test('secrets: a real AAA secret or Wi-Fi passphrase is in neither the report nor the cable plan; a placeholder is shown; relation attributes are left out', () => {
  const P = load('analysis/cable-plan-html.js');
  const C = load('analysis/cable-plan-csv.js');
  let text = example('enterprise-campus.yaml').replace('secret: "<radius-secret>"', 'secret: "REAL-1-RADIUS"');
  assert.ok(text.includes('REAL-1-RADIUS'));
  text = text.replace(/passphrase: "?<[^>\n]+>"?/, 'passphrase: "REAL-2-WIFI"');
  const r = validate.loadModel(text);
  assert.ok(r.model, r.errors.map((e) => e.message).join('\n'));
  // a relation's attributes (where an authentication key would be written)
  if (r.model.relations.length) r.model.relations[0].attrs.push(['md5-key', 'REAL-3-OSPF']);
  const { html } = R.designReportHtml({ model: r.model, version: '1', fileName: 'x.yaml', issues: { errors: r.errors, warnings: r.warnings, findings: r.findings }, diagrams: [] });
  const files = { report: html, plan: P.cablePlanHtml(r.model, { version: '1' }), cables: C.cableListCsv(r.model), ports: C.portListCsv(r.model) };
  for (const [k, f] of Object.entries(files)) for (const s of ['REAL-1-RADIUS', 'REAL-2-WIFI', 'REAL-3-OSPF']) assert.ok(!f.includes(s), `${s} in the ${k}`);
  assert.match(html, /secret: \(set, not shown\)/);
  const plain = R.designReportHtml({ model: validate.loadModel(example('enterprise-campus.yaml')).model, version: '1', fileName: 'x.yaml', issues: { errors: [], warnings: [], findings: [] }, diagrams: [] }).html;
  assert.match(plain, /secret: &lt;radius-secret&gt;/, 'a placeholder is shown as written');
});

test('the HTML of every public example is pinned: the report (with and without diagrams) and the cable plan (UPDATE_SNAPSHOTS=1 rewrites test/snapshots/documents.json)', () => {
  // The documents are built as a tree (model/doc-tree.ts) that the HTML and the PDF writer share: a change to the
  // tree or the HTML writer must not change a byte of the HTML unless that is deliberate.
  const P = load('analysis/cable-plan-html.js');
  const sha = (s) => createHash('sha256').update(s).digest('hex').slice(0, 32);
  const diagrams = [
    { title: 'Physical', caption: 'caption', svg: '<svg xmlns="http://www.w3.org/2000/svg" width="10" height="10"><rect width="5" height="5"/></svg>', width: 10.4, height: 9.6 },
    { title: 'Logical · Empty', svg: null, width: 0, height: 0, note: 'it shows no device' },
  ];
  const now = {};
  for (const name of publicExampleNames) {
    const r = validate.loadModel(example(name));
    const report = (dg) => R.designReportHtml({ model: r.model, version: '9.9.9', fileName: name, issues: { errors: r.errors, warnings: r.warnings, findings: r.findings }, diagrams: dg }).html;
    now[name] = { report: sha(report([])), withDiagrams: sha(report(diagrams)), cablePlan: sha(P.cablePlanHtml(r.model, { version: '9.9.9' })) };
  }
  const file = join(root, 'test', 'snapshots', 'documents.json');
  if (process.env.UPDATE_SNAPSHOTS) writeFileSync(file, JSON.stringify(now, null, 1) + '\n');
  assert.deepEqual(now, JSON.parse(readFileSync(file, 'utf8')), `the HTML differs from ${file}`);
});

test('PDF: the same document tree as the HTML; each drawn diagram\'s vectors under its image key; what the PDF leaves out is named', () => {
  const r = validate.loadModel(example('enterprise-campus.yaml'));
  const vec = (omitted) => ({ width: 10, height: 10, items: [{ kind: 'shape', ops: [['M', 0, 0], ['L', 1, 1]], evenOdd: false, dash: [], cap: 'butt', join: 'miter', fill: null, fillOpacity: 1, stroke: [0, 0, 0], strokeOpacity: 1, strokeWidth: 1 }], omitted });
  const svg = '<svg xmlns="http://www.w3.org/2000/svg"/>';
  const input = {
    model: r.model, version: '1', fileName: 'x.yaml', issues: { errors: [], warnings: [], findings: [] },
    diagrams: [
      { title: 'Physical', svg, vectors: vec([]), width: 10, height: 10 },
      { title: 'Logical', svg, vectors: vec(['a glow or shadow (filter)']), width: 10, height: 10 },
      { title: 'Physical · Empty', svg: null, width: 0, height: 0, note: 'it shows no device' },
      { title: 'Physical · Old', svg, width: 10, height: 10 },
    ],
  };
  const s = R.designReportSpec(input);
  assert.equal(load('model/html-doc.js').htmlDocument(s.spec), R.designReportHtml(input).html, 'the HTML is the spec rendered');
  // the images of the tree and the pictures by key
  const keys = [];
  const visit = (n) => {
    if (!n || typeof n !== 'object') return;
    if (n.n && n.n.kind === 'image') keys.push(n.n.key);
    for (const v of Object.values(n.n || n)) if (v && typeof v === 'object') visit(v);
  };
  for (const sec of s.spec.sections) visit(sec.body);
  assert.deepEqual(keys, ['diagram-1', 'diagram-2', 'diagram-4']);
  assert.deepEqual([...s.pictures.keys()], ['diagram-1', 'diagram-2']);
  assert.deepEqual(s.lost, ['the diagram “Physical · Empty” (it shows no device)']);
  const pdf = R.designReportPdf(input);
  assert.equal(Buffer.from(pdf.pdf.slice(0, 5)).toString('latin1'), '%PDF-');
  assert.deepEqual(pdf.lost, ['the diagram “Physical · Empty” (it shows no device)', 'from the diagram “Logical”: a glow or shadow (filter)', 'the diagram “Physical · Old” (no vector drawing of it)']);
  const P = load('analysis/cable-plan-html.js');
  assert.equal(Buffer.from(P.cablePlanPdf(r.model, { version: '1' }).slice(0, 5)).toString('latin1'), '%PDF-');
});
