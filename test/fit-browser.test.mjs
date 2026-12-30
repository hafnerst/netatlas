// The whole diagram in view (headless Chrome/Edge/Chromium through the
// DevTools protocol; skipped without one): every public example, both views, at Fit.
//   - no box lies under the zoom bar, and every box is in the window;
//   - zoomed out, every box shows its name (a container network's too), and
//     the ports without a cable are not drawn over it.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { root } from './helpers.mjs';
import { findBrowser } from '../scripts/browser-selftest.mjs';
import { openPage } from '../scripts/cdp.mjs';

const url = pathToFileURL(join(root, 'build', 'netatlas-test.html')).href;
const skip = findBrowser() ? false : 'no Chromium-based browser found (set NETATLAS_BROWSER)';
const examples = readdirSync(join(root, 'examples')).filter((f) => f.endsWith('.yaml')).sort();

const LOOK = `(() => {
  const bar = document.querySelector('.zoombar').getBoundingClientRect();
  const win = document.querySelector('#canvas-wrap').getBoundingClientRect();
  const far = !!document.querySelector('svg.far');
  const out = { far, boxes: 0, covered: [], outside: [], nameless: [], chips: 0, hiddenChips: 0 };
  for (const n of document.querySelectorAll('.layer-nodes .node[data-ref]')) {
    const box = n.querySelector(':scope > .dev-box, :scope > .net-box, :scope > .ic-bar');
    if (!box) continue;
    const r = box.getBoundingClientRect();
    out.boxes++;
    if (r.left < bar.right && r.right > bar.left && r.top < bar.bottom && r.bottom > bar.top) out.covered.push(n.dataset.ref);
    if (r.left < win.left - 1 || r.right > win.right + 1 || r.top < win.top - 1 || r.bottom > win.bottom + 1) out.outside.push(n.dataset.ref);
    if (far && ![...n.querySelectorAll(':scope > .far-name .far-text')].some((t) => t.textContent.trim())) out.nameless.push(n.dataset.ref);
  }
  for (const c of document.querySelectorAll('.layer-ports .port-chip')) {
    out.chips++;
    if (![...c.querySelectorAll('rect')].some((e) => e.checkVisibility({ visibilityProperty: true }))) out.hiddenChips++;
  }
  return out;
})()`;

for (const view of ['physical', 'logical']) {
  test(`Fit, ${view} view of every public example: no box under the zoom bar, every box in the window and named`, { skip, timeout: 180000 }, async () => {
    const page = await openPage(url, { width: 1600, height: 1000 });
    try {
      let far = 0;
      let chips = 0;
      let cnets = 0;
      for (const name of examples) {
        await page.eval(`localStorage.clear(), sessionStorage.clear(), netatlas.loadExampleNamed('${name}'), netatlas.setView('${view}'), true`);
        await page.settle(40);
        await page.eval('netatlas.fit(), true');
        await page.settle(20);
        const r = await page.eval(LOOK);
        assert.ok(r.boxes > 1, `${name}: ${r.boxes} boxes`);
        assert.deepEqual([r.covered, r.outside, r.nameless], [[], [], []], `${name}: under the zoom bar, outside, without a name`);
        if (r.far) {
          far++;
          chips += r.chips;
          assert.equal(r.hiddenChips, r.chips, `${name}: a port without a cable is drawn over the names`);
          cnets += await page.eval(`document.querySelectorAll('.node.cnet-net .far-text').length`);
        }
      }
      assert.ok(examples.length >= 23 && far >= 10, `${far} of ${examples.length} examples are zoomed out`);
      if (view === 'physical') assert.ok(chips > 0, 'an example has a port without a cable');
      else assert.ok(cnets >= 2, 'an example has container networks');
    } finally {
      await page.close();
    }
  });
}
