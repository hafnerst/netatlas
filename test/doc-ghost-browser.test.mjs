// The ghost link icon (headless Chrome/Edge/Chromium through the DevTools
// protocol; skipped without one): on the selected object that has no
// documentation link, a dashed icon says "Add a documentation link".
//   - a device without links, selected: the ghost is shown; unselected: no;
//     a device with links: the real icon and no ghost;
//   - a click on it opens the Edit tab with the empty Documentation link field
//     focused, and the selection does not change; the model is not edited;
//   - view-only mode and a running simulation: no ghost;
//   - an SVG export while the ghost shows does not have it, and the exported
//     icon of three links is three hyperlinks (one per link).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { root, jsLiteral } from './helpers.mjs';
import { findBrowser } from '../scripts/browser-selftest.mjs';
import { openPage } from '../scripts/cdp.mjs';

const url = pathToFileURL(join(root, 'build', 'netatlas-test.html')).href;
const skip = findBrowser() ? false : 'no Chromium-based browser found (set NETATLAS_BROWSER)';

const MODEL = `netatlas: 1
doc_base: file:///srv/netdocs
devices:
  - id: a
    type: router
    doc: ["https://wiki.example/a", "file:///srv/other/a.pdf", "runbooks/a.pdf"]
    interfaces: [{id: e0, ip: 10.0.0.1/24}]
  - {id: b, type: router, interfaces: [{id: e0, ip: 10.0.0.2/24}]}
links:
  - {id: l1, a: "a:e0", b: "b:e0"}
`;
const GHOST = '#canvas .doc-ghost';

test('the ghost link icon: shown on the selected object without links, a click goes to the field, never exported', { skip, timeout: 180000 }, async () => {
  const page = await openPage(url, { width: 1440, height: 900 });
  try {
    await page.eval(`localStorage.clear(), sessionStorage.clear(), netatlas.loadText(${jsLiteral(MODEL)}, 'ghost.yaml', 'file'), netatlas.setView('physical'), netatlas.fit(), true`);
    await page.settle(250);
    const count = () => page.eval(`document.querySelectorAll('#canvas .doc-ghost').length`);
    assert.equal(await page.eval(`netatlas.session.model.devices.length`), 2, 'the model opened');
    assert.equal(await count(), 0, 'nothing selected: no ghost');
    await page.eval(`netatlas.select('device:b'), true`);
    await page.settle();
    assert.equal(await count(), 1, 'device b (no links) selected: the ghost');
    assert.equal(await page.eval(`document.querySelector('${GHOST}').getAttribute('data-doc-of')`), 'device:b');
    const box = await page.rect('#canvas .node[data-ref="device:b"] > rect.dev-box');
    const g = await page.rect(`${GHOST} .ghost-box`);
    assert.ok(g.x > box.x + box.w - 24 && g.x < box.x + box.w + 2 && Math.abs(g.y - box.y) < 14, `at the box's top right corner: ${JSON.stringify({ g, box })}`);
    const look = await page.eval(`(() => { const r = document.querySelector('${GHOST} .ghost-box'); const c = getComputedStyle(r); let op = 1; for (let e = r; e; e = e.parentElement) op *= Number(getComputedStyle(e).opacity); return { dash: c.strokeDasharray, op }; })()`);
    assert.notEqual(look.dash, 'none');
    assert.equal(look.op, 1, 'no opacity');
    // its tooltip
    await page.mouse('mouseMoved', g.x + g.w / 2, g.y + g.h / 2);
    await page.settle();
    assert.equal(await page.eval(`document.getElementById('tooltip').textContent`), 'Add a documentation link');
    // a device with links: the real icon, no ghost; and the ghost is not in an SVG export
    await page.eval(`netatlas.select('device:a'), true`);
    await page.settle();
    assert.equal(await count(), 0, 'device a has links: no ghost');
    assert.equal(await page.eval(`document.querySelectorAll('#canvas .doc-link.doc-multi').length`), 1);
    await page.eval(`netatlas.select('device:b'), true`);
    await page.settle();
    assert.equal(await count(), 1);
    const svg = await page.eval(`netatlas.exportSvg()`);
    assert.doesNotMatch(svg, /doc-ghost|ghost-box|Add a documentation link/, 'the ghost is not in the SVG');
    const hrefs = [...svg.matchAll(/<a [^>]*href="([^"]*)"/g)].map((m) => m[1]);
    assert.deepEqual(hrefs, ['https://wiki.example/a', 'file:///srv/other/a.pdf', 'file:///srv/netdocs/runbooks/a.pdf'], 'three hyperlinks for device a’s three links');
    // a click: the Edit tab, the empty field focused, the selection unchanged, nothing written
    const before = await page.eval(`netatlas.exportText()`);
    await page.eval(`netatlas.showTab('details'), true`);
    await page.settle();
    await page.click(`${GHOST} .ghost-box`);
    await page.settle(100);
    assert.equal(await page.eval(`netatlas.tab`), 'edit');
    assert.equal(await page.eval(`netatlas.session.state.selected`), 'device:b', 'still selected');
    assert.equal(await page.eval(`(() => { const a = document.activeElement; return a && a.getAttribute('data-t') === 'doc-link' && a.value === '' && !!a.closest('#side-body'); })()`), true, 'the empty Documentation link field has the focus');
    assert.equal(await page.eval(`netatlas.exportText()`), before, 'nothing was edited');
    // view only: no ghost; editing again: it is back
    await page.eval(`netatlas.setViewOnly(true), true`);
    await page.settle();
    assert.equal(await count(), 0, 'view only: no ghost');
    await page.eval(`netatlas.setViewOnly(false), true`);
    await page.settle();
    assert.equal(await count(), 1);
  } finally {
    await page.close();
  }
});
