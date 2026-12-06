// Export as draw.io… in the browser (headless Chrome/Edge/Chromium through
// the DevTools protocol; skipped without one), with real pointer input: the
// Export menu's entry saves "<model>.drawio" as draw.io's type, the page's
// own XML parser reads it without an error, it has the Physical and the
// Logical page, the example's saved view as a page of its own, every device
// and a legend on each page, and a message names the file and its pages. The
// file is the same in both themes (light colours, written out).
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

test('Export as draw.io… downloads "<model>.drawio" that parses, with both pages, a page for the saved view, every device and the legends; the same file in both themes', { skip, timeout: 240000 }, async () => {
  const page = await openPage(url, { width: 1280, height: 800 });
  try {
    await page.settle(150);
    const files = [];
    for (const theme of ['dark', 'light']) {
      await page.eval(`(() => {
        localStorage.clear();
        netatlas.theme.set(${jsLiteral(theme)});
        netatlas.loadExampleNamed(${jsLiteral(EXAMPLE)});
        // capture the download: its name, its type and its text
        window.__saved = [];
        const blobs = new Map();
        const make = URL.createObjectURL;
        URL.createObjectURL = (b) => { const u = make.call(URL, b); blobs.set(u, b); return u; };
        HTMLAnchorElement.prototype.click = function () { const b = blobs.get(this.href); if (b) b.text().then((t) => window.__saved.push({ name: this.download, type: b.type, text: t })); };
        return true;
      })()`);
      await page.settle(250);
      assert.equal(await page.eval(`!!netatlas.session && netatlas.session.model.devices.length`), 12, `the model opened (${theme})`);
      await page.click('#export-btn');
      await page.settle(100);
      assert.equal(await page.eval(`document.querySelector('#btn-export-drawio').disabled`), false);
      await page.click('#btn-export-drawio');
      let saved = [];
      for (let n = 0; n < 100 && !saved.length; n++) {
        await page.settle(50);
        saved = await page.eval(`window.__saved`);
      }
      assert.equal(saved.length, 1, 'one file downloaded');
      const [f] = saved;
      assert.equal(f.name, 'enterprise-campus.drawio');
      assert.equal(f.type, 'application/vnd.jgraph.mxfile');
      const read = await page.eval(`(() => {
        const x = new DOMParser().parseFromString(window.__saved[0].text, 'application/xml');
        const r = x.documentElement;
        return { error: !!x.querySelector('parsererror'), root: r.tagName, pages: Array.from(r.querySelectorAll('diagram')).map((d) => d.getAttribute('name')),
          devices: new Set(Array.from(r.querySelectorAll('UserObject[netatlas_ref^="device:"]')).map((o) => o.getAttribute('netatlas_ref'))).size,
          legends: Array.from(r.querySelectorAll('diagram')).map((d) => { const l = Array.from(d.querySelectorAll('mxCell[parent="0"]')); return l.length ? l[l.length - 1].getAttribute('value') : ''; }),
          viewDevices: new Set(Array.from(r.querySelectorAll('diagram[id="view-guest-vlan"] UserObject[netatlas_ref^="device:"]')).map((o) => o.getAttribute('netatlas_ref'))).size,
          toast: document.querySelector('#toast').textContent };
      })()`);
      assert.deepEqual({ error: read.error, root: read.root, pages: read.pages, devices: read.devices, legends: read.legends }, { error: false, root: 'mxfile', pages: ['Physical', 'Logical', 'Physical · Guest VLAN'], devices: 12, legends: ['Legend', 'Legend', 'Legend'] });
      assert.ok(read.viewDevices > 0 && read.viewDevices < 12, `the saved view's page shows its part of the model (${read.viewDevices})`);
      assert.match(read.toast, /Exported “enterprise-campus\.drawio”: Physical, Logical and 1 saved view for draw\.io\./);
      assert.equal(await page.eval(`document.querySelector('#export-menu').hidden`), true, 'the menu closed');
      files.push(f.text);
    }
    assert.equal(files[0], files[1], 'the same file in the dark and the light theme');
  } finally {
    await page.close();
  }
});
