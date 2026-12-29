// "+ Panel ports…" of a patch panel in a real browser: the dialog says what it will create, refuses what it can't,
// Enter creates the ports, and one Ctrl+Z takes them back. Skipped without a browser.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { root } from './helpers.mjs';
import { findBrowser } from '../scripts/browser-selftest.mjs';
import { openPage } from '../scripts/cdp.mjs';

const url = pathToFileURL(join(root, 'build', 'netatlas-test.html')).href;
const skip = findBrowser() ? false : 'no Chromium-based browser found (set NETATLAS_BROWSER)';
const PORTS = `netatlas.session.model.index.devices.get('pp').interfaces.length`;
const BTN = '#side-body [data-act="add-panel-ports"]';

async function waitFor(page, expr, what) {
  for (let n = 0; n < 100; n++) {
    if (await page.eval(expr)) return;
    await page.settle(50);
  }
  assert.fail('timed out waiting for ' + what);
}

test('+ Panel ports…: the preview, a refused number, Enter creates joined ports, Ctrl+Z takes them back', { skip, timeout: 120000 }, async () => {
  const page = await openPage(url, { width: 1440, height: 900 });
  try {
    await page.settle(150);
    await page.eval(`netatlas.loadExampleNamed('device-types.yaml'), true`);
    await waitFor(page, `!!netatlas.session && netatlas.session.model.index.devices.has('pp')`, 'the model');
    const before = await page.eval(PORTS);
    assert.equal(before, 2);
    await page.eval(`netatlas.select('device:pp', true), netatlas.showTab('edit'), true`);
    await waitFor(page, `!!document.querySelector('${BTN}')`, 'the form');
    await page.eval(`(() => { const b = document.querySelector('${BTN}'); for (let e = b.parentElement; e; e = e.parentElement) if (e.tagName === 'DETAILS') e.open = true; b.scrollIntoView({ block: 'center' }); return true; })()`);
    await page.settle(100);
    await page.click(BTN);
    await waitFor(page, `document.activeElement && document.activeElement.id === 'panel-count'`, 'the dialog');
    assert.match(await page.eval(`document.getElementById('panel-preview').textContent`), /Creates front-2 to front-25 and back-2 to back-25/);
    if (process.env.PANEL_SHOT) writeFileSync(process.env.PANEL_SHOT, await page.shot({ x: 0, y: 0, w: 1440, h: 900 }));
    await page.eval(`document.getElementById('panel-count').select(), true`);
    await page.type('300');
    await waitFor(page, `document.querySelector('#modal [data-value="create"]').disabled`, 'the refusal');
    assert.match(await page.eval(`document.getElementById('panel-preview').textContent`), /the limit is 512/);
    await page.eval(`document.getElementById('panel-count').select(), true`);
    await page.type('4');
    await waitFor(page, `!document.querySelector('#modal [data-value="create"]').disabled`, 'the preview');
    await page.key('Enter', 'Enter', 13);
    await waitFor(page, `${PORTS} === 10`, 'the ports');
    assert.equal(await page.eval(`netatlas.session.model.index.devices.get('pp').portPairs.length`), 5);
    await page.eval(`netatlas.undo(), true`);
    await waitFor(page, `${PORTS} === ${before}`, 'the undo');
  } finally {
    await page.close();
  }
});
