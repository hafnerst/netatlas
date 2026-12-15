// An object with three documentation links (an absolute http: link, a file:
// link, and a relative one that doc_base resolves) in every document that
// can carry them: draw.io (one link cell each), the design report and the
// cable and port plan (HTML and PDF), and the exported SVG (one hyperlink
// icon per link, from ui/doc-links.ts linkDocIcons, on a DOM stand-in).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { load, validate } from './helpers.mjs';

const R = load('ui/design-report.js');
const CP = load('analysis/cable-plan-html.js');
const D = load('ui/doc-links.js');
const B = load('diagram/doc-badges.js');

const LINKS = ['https://wiki.example/a', 'file:///srv/other/a.pdf', 'runbooks/a.pdf'];
const HREFS = ['https://wiki.example/a', 'file:///srv/other/a.pdf', 'file:///srv/netdocs/runbooks/a.pdf'];
const TEXT = `netatlas: 1
doc_base: file:///srv/netdocs
devices:
  - {id: a, type: router, doc: ${JSON.stringify(LINKS)}, interfaces: [{id: e0, ip: 10.0.0.1/24}]}
  - {id: b, type: router, interfaces: [{id: e0, ip: 10.0.0.2/24}]}
links:
  - {id: l1, a: "a:e0", b: "b:e0", doc: ${JSON.stringify(LINKS)}}
`;
const model = () => {
  const r = validate.loadModel(TEXT);
  assert.deepEqual(r.errors.map((e) => e.message), []);
  return r;
};
const latin = (u8) => Buffer.from(u8).toString('latin1');

test('docsOf resolves the three links: absolute, file: and relative through doc_base', () => {
  const m = model().model;
  assert.deepEqual(B.docsOf(m, 'device:a'), HREFS);
  assert.deepEqual(B.docsOf(m, 'link:l1'), HREFS);
});

test('design report: the three links of a device and of a cable, in HTML and in the PDF', () => {
  const r = model();
  const input = { model: r.model, version: '9.9.9', fileName: 'x.yaml', issues: { errors: r.errors, warnings: r.warnings, findings: r.findings }, diagrams: [] };
  const html = R.designReportHtml(input).html;
  for (const h of HREFS) assert.ok((html.match(new RegExp(`href="${h.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}"`, 'g')) || []).length >= 2, `${h} is a link at the device and at the cable`);
  const pdf = latin(R.designReportPdf(input).pdf);
  for (const h of HREFS) assert.ok(pdf.includes(`/URI (${h})`), `${h} is a link annotation in the PDF`);
});

test('cable and port plan: the three links of a cable, in HTML and in the PDF', () => {
  const m = model().model;
  const html = CP.cablePlanHtml(m, { version: '9.9.9' });
  for (const h of HREFS) assert.ok(html.includes(`href="${h}"`), `${h} is a link in the HTML`);
  const pdf = latin(CP.cablePlanPdf(m, { version: '9.9.9' }));
  for (const h of HREFS) assert.ok(pdf.includes(`/URI (${h})`), `${h} is a link annotation in the PDF`);
});

// a tiny DOM, enough for linkDocIcons
function dom() {
  class El {
    constructor(tag) {
      this.tag = tag;
      this.attrs = {};
      this.children = [];
      this.parentNode = null;
      this.textContent = '';
    }
    setAttribute(k, v) {
      this.attrs[k] = String(v);
    }
    getAttribute(k) {
      return k in this.attrs ? this.attrs[k] : null;
    }
    get firstChild() {
      return this.children[0] || null;
    }
    appendChild(c) {
      if (c.parentNode) c.parentNode.removeChild(c);
      c.parentNode = this;
      this.children.push(c);
      return c;
    }
    removeChild(c) {
      this.children.splice(this.children.indexOf(c), 1);
      c.parentNode = null;
      return c;
    }
    insertBefore(c, ref) {
      if (c.parentNode) c.parentNode.removeChild(c);
      c.parentNode = this;
      this.children.splice(ref ? this.children.indexOf(ref) : this.children.length, 0, c);
      return c;
    }
    cloneNode() {
      const e = new El(this.tag);
      e.attrs = { ...this.attrs };
      e.children = this.children.map((c) => {
        const k = c.cloneNode();
        k.parentNode = e;
        return k;
      });
      return e;
    }
    classes() {
      return (this.attrs.class || '').split(/\s+/);
    }
    all(out = []) {
      for (const c of this.children) {
        out.push(c);
        c.all(out);
      }
      return out;
    }
    querySelector(sel) {
      return this.querySelectorAll(sel)[0] || null;
    }
    querySelectorAll(sel) {
      const notBack = sel.includes(':not(.doc-back)');
      const cls = (sel.match(/\.([\w-]+)/) || [])[1];
      const needAttr = /\[data-doc-of\]/.test(sel);
      return this.all().filter((e) => e.classes().includes(cls) && (!needAttr || 'data-doc-of' in e.attrs) && !(notBack && e.classes().includes('doc-back')));
    }
  }
  return { El, createElementNS: (ns, tag) => new El(tag) };
}

test('SVG export: an icon of several links becomes one hyperlink icon per link, each with its own title; one link keeps one', () => {
  const m = model().model;
  const d = dom();
  const svg = new d.El('svg');
  const icons = [B.docBadge('device:a', HREFS, 40, 40), B.docBadge('device:b', ['https://one.example/'], 90, 40)];
  const build = (v) => {
    const e = new d.El(v.tag);
    e.attrs = { ...v.attrs };
    for (const c of v.children || []) e.appendChild(build(c));
    return e;
  };
  for (const v of icons) svg.appendChild(build(v));
  // device b has no link in this model: its icon is left as it is
  const n = D.linkDocIcons(svg, d, m);
  assert.equal(n, 1, 'only device a’s icon is linked (b has none in the model)');
  const as = svg.all().filter((e) => e.tag === 'a');
  assert.deepEqual(as.map((a) => a.attrs.href), HREFS);
  for (const a of as) {
    assert.equal(a.attrs.target, '_blank');
    assert.equal(a.attrs.rel, 'noopener noreferrer');
    assert.equal(a.children[0].tag, 'title');
    assert.equal(a.children[0].textContent, a.attrs.href);
    assert.ok(a.children[1].classes().includes('doc-link'));
  }
  assert.ok(!svg.all().some((e) => e.classes().includes('doc-back')), 'the stack is gone');
});
