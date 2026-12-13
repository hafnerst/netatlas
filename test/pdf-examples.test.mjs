// The PDF of every public example's design report and cable plan (model/pdf-doc.ts over the same document
// tree as the HTML): valid structure, deterministic with reversed lists, every section in the outline and the
// text, every cable id in the text, no secret, nothing active.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { load, example, publicExampleNames, validate } from './helpers.mjs';
import { readPdf, pageTexts } from './pdf-reader.mjs';

const R = load('ui/design-report.js');
const P = load('analysis/cable-plan-html.js');
const PL = load('analysis/cable-plan.js');
const HD = load('model/html-doc.js');
const W = load('model/pdf-doc.js');

/** The document tree a builder passes to the HTML writer (the same one the PDF writer gets). */
function captureSpec(build) {
  const orig = HD.htmlDocument;
  let spec = null;
  HD.htmlDocument = (s) => {
    spec = s;
    return orig(s);
  };
  try {
    build();
  } finally {
    HD.htmlDocument = orig;
  }
  assert.ok(spec, 'the builder wrote a document');
  return spec;
}

const loadModel = (text) => {
  const r = validate.loadModel(text);
  assert.ok(r.model && !r.errors.length, r.errors.map((e) => e.message).join('\n'));
  return r;
};

const reportSpec = (r) => captureSpec(() => R.designReportHtml({ model: r.model, version: '9.9.9', fileName: 'x.yaml', issues: { errors: r.errors, warnings: r.warnings, findings: r.findings }, diagrams: [] }));
const planSpec = (r) => captureSpec(() => P.cablePlanHtml(r.model, { version: '9.9.9' }));

function reverseAll(m, r) {
  for (const k of ['devices', 'links', 'networks', 'groups', 'relations', 'interconnects', 'demands', 'failureDomains', 'expectations', 'experiments', 'views']) m[k].reverse();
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

const titles = (pdf) => {
  const out = [];
  for (const [, o] of pdf.objects) {
    const m = /^<< \/Title <FEFF([0-9A-F]*)> \/Parent/.exec(o.dict);
    if (!m) continue;
    const u = Buffer.from(m[1], 'hex');
    let s = '';
    for (let i = 0; i < u.length; i += 2) s += String.fromCharCode(u.readUInt16BE(i));
    out.push(s);
  }
  return out;
};
const flat = (pdf) => pageTexts(pdf).map((p) => p.text.join(' ')).join('\n');
const compact = (s) => s.replace(/\s+/g, '');

for (const [kind, specOf] of [['design report', reportSpec], ['cable plan', planSpec]]) {
  test(`every public example's ${kind} as PDF: valid, every section in the outline and the text, deterministic with reversed lists`, () => {
    for (const name of publicExampleNames) {
      const r = loadModel(example(name));
      const spec = specOf(r);
      const bytes = W.pdfDocument(spec, { fingerprint: '0011223344556677' });
      const pdf = readPdf(bytes);
      const t = titles(pdf);
      const text = flat(pdf);
      const want = [];
      for (const s of spec.sections) {
        want.push(s.title);
        for (const p of s.parts || []) want.push(p.title);
      }
      for (const w of want) {
        assert.ok(t.includes(w), `${name}: "${w}" in the outline`);
        assert.ok(compact(text).includes(compact(w).replace(/[^\x20-\x7e]/g, '')) || /[^\x20-\x7e]/.test(w), `${name}: "${w}" in the text`);
      }
      assert.deepEqual(Array.from(W.pdfDocument(spec, { fingerprint: '0011223344556677' })), Array.from(bytes), name + ' repeat');
      const r2 = loadModel(example(name));
      reverseAll(r2.model, r2);
      const again = W.pdfDocument(specOf(r2), { fingerprint: '0011223344556677' });
      // the design report names the model's fingerprint, which reordered lists change (as in the HTML test)
      if (kind === 'cable plan') assert.deepEqual(Array.from(again), Array.from(bytes), name + ' reversed');
      else assert.equal(readPdf(again).objects.size, pdf.objects.size, name + ' reversed (same shape)');
      for (const k of ['/JavaScript', '/JS ', '/OpenAction', '/Launch', '/SubmitForm', '/GoToR', '/EmbeddedFile', '/AcroForm', '/Encrypt', '/Metadata']) assert.ok(!Buffer.from(bytes).toString('latin1').includes(k), k);
    }
  });
}

test("every cable id of the plan is in the PDF's text", () => {
  for (const name of publicExampleNames) {
    const r = loadModel(example(name));
    const text = compact(flat(readPdf(W.pdfDocument(planSpec(r)))));
    for (const c of PL.buildCablePlan(r.model).cables) assert.ok(text.includes(compact(c.cableId)), `${name}: ${c.cableId}`);
  }
});

test('no secret: a real AAA secret or Wi-Fi passphrase is in neither PDF', () => {
  let text = example('enterprise-campus.yaml').replace('secret: "<radius-secret>"', 'secret: "REAL-1-RADIUS"');
  text = text.replace(/passphrase: "?<[^>\n]+>"?/, 'passphrase: "REAL-2-WIFI"');
  const r = loadModel(text);
  if (r.model.relations.length) r.model.relations[0].attrs.push(['md5-key', 'REAL-3-OSPF']);
  for (const spec of [reportSpec(r), planSpec(r)]) {
    const all = flat(readPdf(W.pdfDocument(spec, { compress: false })));
    for (const s of ['REAL-1-RADIUS', 'REAL-2-WIFI', 'REAL-3-OSPF']) assert.ok(!all.includes(s) && !compact(all).includes(s), s);
  }
});
