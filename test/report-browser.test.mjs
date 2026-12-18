// Export → Design report ▸ HTML… / PDF…, Cable and port plan ▸ HTML… / PDF…
// and the CSV lists
// in the browser (headless Chrome/Edge/Chromium through the DevTools
// protocol; skipped without one), with real pointer input: each entry (a
// document's format through its submenu, opened by a press) downloads its file under the model's name; the report holds the diagrams
// as SVG images (Physical, Logical, the saved view) drawn in the Light theme,
// the same in both themes, and leaves the window's own theme and diagram as
// they were; the page parses as HTML with its CSP and runs no script. The
// PDFs are PDF files, byte for byte the same in both themes.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { root, jsLiteral } from './helpers.mjs';
import { findBrowser } from '../scripts/browser-selftest.mjs';
import { openPage } from '../scripts/cdp.mjs';

const url = pathToFileURL(join(root, 'build', 'netatlas-test.html')).href;
const skip = findBrowser() ? false : 'no Chromium-based browser found (set NETATLAS_BROWSER)';
const EXAMPLE = 'enterprise-campus.yaml';

const ITEMS = [
  ['#btn-export-report', 'enterprise-campus-design-report.html', 'text/html', /Exported “enterprise-campus-design-report\.html”: the design report, one HTML file to open in any browser or print\./],
  ['#btn-export-report-pdf', 'enterprise-campus-design-report.pdf', 'application/pdf', /Exported “enterprise-campus-design-report\.pdf”: the design report, one PDF file \(A4\) to read or print\./],
  ['#btn-export-cableplan', 'enterprise-campus-cable-plan.html', 'text/html', /Exported “enterprise-campus-cable-plan\.html”: the cable and port plan/],
  ['#btn-export-cableplan-pdf', 'enterprise-campus-cable-plan.pdf', 'application/pdf', /Exported “enterprise-campus-cable-plan\.pdf”: the cable and port plan, one PDF file \(A4\) to read or print\./],
  ['#btn-export-cables', 'enterprise-campus-cables.csv', 'text/csv', /Exported “enterprise-campus-cables\.csv”: the cable list\./],
  ['#btn-export-ports', 'enterprise-campus-ports.csv', 'text/csv', /Exported “enterprise-campus-ports\.csv”: the port list\./],
];

test('Export → Design report ▸ HTML… and PDF…, Cable and port plan ▸ HTML… and PDF…, Cable list (CSV)… and Port list (CSV)… download their files, each document format from its submenu; the report draws its diagrams in the Light theme in both themes', { skip, timeout: 300000 }, async () => {
  const page = await openPage(url, { width: 1280, height: 800 });
  try {
    await page.settle(150);
    const reports = [];
    const pdfs = [];
    for (const theme of ['dark', 'light']) {
      await page.eval(`(() => {
        localStorage.clear();
        netatlas.theme.set(${jsLiteral(theme)});
        netatlas.loadExampleNamed(${jsLiteral(EXAMPLE)});
        window.__saved = [];
        const blobs = new Map();
        const make = URL.createObjectURL;
        URL.createObjectURL = (b) => { const u = make.call(URL, b); blobs.set(u, b); return u; };
        // a PDF as its bytes, one character per byte (latin1)
        HTMLAnchorElement.prototype.click = function () { const b = blobs.get(this.href); if (b) (b.type === 'application/pdf' ? b.arrayBuffer().then((a) => Array.from(new Uint8Array(a), (c) => String.fromCharCode(c)).join('')) : b.text()).then((t) => window.__saved.push({ name: this.download, type: b.type, text: t })); };
        return true;
      })()`);
      await page.settle(250);
      assert.equal(await page.eval(`!!netatlas.session && netatlas.session.model.devices.length`), 12, `the model opened (${theme})`);
      const before = await page.eval(`document.querySelector('#viewport').innerHTML.length`);
      for (const [sel, name, type, toast] of ITEMS) {
        const n0 = (await page.eval(`window.__saved.length`)) | 0;
        await page.click('#export-btn');
        await page.settle(100);
        // a document's format sits in its submenu: press the document's entry, then its HTML… or PDF…
        const parent = await page.eval(`(() => { const s = document.querySelector(${jsLiteral(sel)}).closest('.submenu'); return s ? '[aria-controls="' + s.id + '"]' : ''; })()`);
        if (parent) {
          assert.equal(await page.eval(`document.querySelector(${jsLiteral(sel)}).getClientRects().length`), 0, `${sel} is hidden until its submenu opens`);
          await page.click(parent);
          await page.settle(100);
          assert.equal(await page.eval(`document.querySelector(${jsLiteral(parent)}).getAttribute('aria-expanded')`), 'true', `${parent} opened`);
        }
        assert.equal(await page.eval(`document.querySelector(${jsLiteral(sel)}).disabled`), false, sel);
        await page.click(sel);
        let saved = [];
        for (let n = 0; n < 200 && saved.length <= n0; n++) {
          await page.settle(50);
          saved = await page.eval(`window.__saved`);
        }
        assert.equal(saved.length, n0 + 1, `${sel}: one file`);
        const f = saved[n0];
        assert.equal(f.name, name);
        assert.equal(f.type, type);
        assert.match(await page.eval(`document.querySelector('#toast').textContent`), toast);
        if (type === 'application/pdf') {
          assert.match(f.text, /^%PDF-1\.\d\n/, `${name} is a PDF file`);
          assert.match(f.text, /%%EOF\n?$/, `${name} is complete`);
          pdfs.push(f.text);
        } else assert.ok(f.text.length > 1000, `${name} has content`);
      }
      assert.equal(await page.eval(`document.documentElement.getAttribute('data-theme')`), theme, 'the window keeps its theme');
      assert.equal(await page.eval(`document.querySelector('#viewport').innerHTML.length`), before, 'the window’s diagram is untouched');
      const report = (await page.eval(`window.__saved[0].text`));
      const read = await page.eval(`(() => {
        const d = new DOMParser().parseFromString(window.__saved[0].text, 'text/html');
        const imgs = Array.from(d.querySelectorAll('img.diagram'));
        const svg = imgs.map((i) => new DOMParser().parseFromString(new TextDecoder().decode(Uint8Array.from(atob(i.src.split(',')[1]), (c) => c.charCodeAt(0))), 'image/svg+xml'));
        return { csp: d.querySelector('meta[http-equiv="Content-Security-Policy"]').content, scripts: d.querySelectorAll('script').length,
          figures: Array.from(d.querySelectorAll('#diagrams h3')).map((h) => h.textContent), imgs: imgs.length,
          svgOk: svg.every((x) => !x.querySelector('parsererror') && x.documentElement.tagName === 'svg'),
          backs: svg.map((x) => (x.documentElement.firstElementChild || {}).getAttribute ? x.documentElement.firstElementChild.getAttribute('fill') : '') };
      })()`);
      assert.equal(read.scripts, 0);
      assert.match(read.csp, /^default-src 'none'/);
      assert.deepEqual(read.figures, ['Physical', 'Logical', 'Physical · Guest VLAN']);
      assert.equal(read.imgs, 3);
      assert.ok(read.svgOk, 'each diagram is an SVG document');
      assert.equal(new Set(read.backs).size, 1, 'one background: the Light theme’s');
      reports.push(report);
    }
    assert.equal(reports[0], reports[1], 'the same report in the dark and the light theme');
    assert.equal(pdfs.length, 4);
    assert.equal(pdfs[0], pdfs[2], 'the same report PDF in the dark and the light theme');
    assert.equal(pdfs[1], pdfs[3], 'the same cable plan PDF in both themes');
  } finally {
    await page.close();
  }
});
