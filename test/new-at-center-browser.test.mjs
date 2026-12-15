// A new object appears in the middle of the visible diagram (issue #164): after
// panning and zooming, "+ Add" puts the new device at the centre of what the
// user sees (or the nearest free spot), a second one beside it without overlap,
// Duplicate puts the copy beside a visible original, and one Ctrl+Z takes the
// device and its position back. Real pointer and keys in headless
// Chrome/Edge/Chromium (DevTools protocol); skipped without one.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { root, jsLiteral } from './helpers.mjs';
import { findBrowser } from '../scripts/browser-selftest.mjs';
import { openPage } from '../scripts/cdp.mjs';

const url = pathToFileURL(join(root, 'build', 'netatlas-test.html')).href;
const skip = findBrowser() ? false : 'no Chromium-based browser found (set NETATLAS_BROWSER)';
const CTRL = 2;

/** Where a device is drawn, as a fraction offset from the middle of the canvas, in screen px. */
const CENTRE_OF = (id) => `(() => {
  const svg = document.getElementById('canvas').getBoundingClientRect();
  const el = document.querySelector('#viewport [data-ref="device:' + ${jsLiteral(id)} + '"]');
  if (!el) return null;
  const r = el.getBoundingClientRect();
  return { dx: r.left + r.width / 2 - (svg.left + svg.width / 2), dy: r.top + r.height / 2 - (svg.top + svg.height / 2), inside: r.left >= svg.left && r.right <= svg.right && r.top >= svg.top && r.bottom <= svg.bottom };
})()`;

async function waitFor(page, expr, what) {
  for (let n = 0; n < 100; n++) {
    if (await page.eval(expr)) return;
    await page.settle(50);
  }
  assert.fail('timed out waiting for ' + what);
}

test('+ Add puts a new device at the middle of the visible diagram, Duplicate beside a visible original, one Ctrl+Z takes it back', { skip, timeout: 120000 }, async () => {
  const page = await openPage(url, { width: 1440, height: 900 });
  try {
    await page.settle(150);
    await page.eval(`netatlas.loadExampleNamed('enterprise-wan.yaml'), netatlas.showTab('edit'), true`);
    await page.settle(150);
    assert.equal(await page.eval(`!!netatlas.session && netatlas.session.model.devices.length > 3`), true, 'the model opened');
    // pan and zoom to an area away from the usual place
    await page.eval(`(() => { netatlas.zoom = { k: 0.6, tx: -900, ty: -500 }; netatlas.applyZoom(); return true; })()`);
    await page.settle(100);
    const add = async () => {
      const n = await page.eval(`netatlas.mdoc.entities('device').length`);
      await page.eval(`netatlas.showTab('edit'), true`);
      await page.click('#outline [data-act="add-entity"][data-kind="device"]');
      await waitFor(page, `netatlas.mdoc.entities('device').length === ${n + 1}`, 'the new device');
      await page.settle(100);
      return page.eval(`netatlas.mdoc.entities('device')[netatlas.mdoc.entities('device').length - 1].id`);
    };
    const before = await page.eval(`JSON.stringify(netatlas.zoom)`);
    const a = await add();
    const ca = await page.eval(CENTRE_OF(a));
    assert.ok(ca, 'the new device is drawn');
    assert.ok(ca.inside, 'inside the visible diagram');
    assert.ok(Math.abs(ca.dx) < 160 && Math.abs(ca.dy) < 160, 'near the middle of the visible diagram: ' + JSON.stringify(ca));
    assert.equal(await page.eval(`JSON.stringify(netatlas.zoom)`), before, 'the view did not pan or zoom');
    assert.equal(await page.eval(`netatlas.session.state.selected`), 'device:' + a, 'selected');
    // a second one does not overlap the first
    const b = await add();
    const cb = await page.eval(CENTRE_OF(b));
    assert.ok(cb && cb.inside);
    assert.ok(Math.abs(cb.dx - ca.dx) > 10 || Math.abs(cb.dy - ca.dy) > 10, 'not on top of the first');
    assert.equal(await page.eval(`(() => { const o = netatlas.mdoc.displayedPositions('physical'); const p = o.get(${jsLiteral(a)}), q = o.get(${jsLiteral(b)}); return Math.abs(p.x - q.x) >= 40 || Math.abs(p.y - q.y) >= 40; })()`), true);
    // one Ctrl+Z: the device and its stored position go
    await page.eval(`document.activeElement && document.activeElement.blur && document.activeElement.blur(), true`);
    await page.key('z', 'KeyZ', 90, CTRL);
    await waitFor(page, `!netatlas.mdoc.entities('device').some((e) => e.id === ${jsLiteral(b)})`, 'undo');
    assert.equal(await page.eval(`netatlas.mdoc.exportText().includes(${jsLiteral(b)})`), false, 'its position is gone too');
    assert.equal(await page.eval(`netatlas.mdoc.entities('device').some((e) => e.id === ${jsLiteral(a)})`), true, 'the first stays');
    // Duplicate: beside the original when it is in sight
    await page.eval(`netatlas.zoom = { k: 1, tx: 0, ty: 0 }, netatlas.applyZoom(), netatlas.fit(), netatlas.select('device:hq-fw', true), netatlas.showTab('edit'), true`);
    await page.settle(150);
    const o = await page.eval(CENTRE_OF('hq-fw'));
    assert.ok(o && o.inside, 'the original is in sight');
    await page.click('#side-body .insp-actions [data-act="dup-entity"]');
    await waitFor(page, `netatlas.mdoc.entities('device').some((e) => e.id === 'hq-fw2')`, 'the copy');
    await page.settle(100);
    const d = await page.eval(`(() => { const p = netatlas.mdoc.displayedPositions('physical'); const x = p.get('hq-fw'), y = p.get('hq-fw2'); return Math.hypot(x.x - y.x, x.y - y.y); })()`);
    assert.ok(d < 400, 'the copy is beside the original: ' + d);
  } finally {
    await page.close();
  }
});
