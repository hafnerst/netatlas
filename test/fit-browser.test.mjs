// The whole diagram in view (headless Chrome/Edge/Chromium through the
// DevTools protocol; skipped without one): every public example, both views, at Fit.
//   - no box lies under the zoom bar, and every box is in the window;
//   - zoomed out, every box shows its name (a container network's too), and
//     neither the ports without a cable nor the automatic connections' labels are drawn;
//   - the titles of the groups' frames are large enough to read, on no box and on no
//     other title, and a press on one is a press on the frame's title.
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
  out.titles = { n: 0, small: [], covered: [], dead: [], outside: [] };
  const rect = (e) => e.getBoundingClientRect();
  const meet = (a, b) => a.left + 1 < b.right && b.left + 1 < a.right && a.top + 1 < b.bottom && b.top + 1 < a.bottom;
  const labels = [...document.querySelectorAll('.layer-labels > .group-label')];
  const shown = labels.map((g) => [...g.querySelectorAll('text')].filter((e) => e.checkVisibility({ visibilityProperty: true })));
  const zoom = rect(document.querySelector('.dev-box')).width / document.querySelector('.dev-box').getBBox().width;
  const drawn = [...document.querySelectorAll('.layer-nodes .node > :is(.dev-box, .net-box, .ic-bar)')].map(rect);
  if (far) labels.forEach((g, i) => {
    out.titles.n++;
    const name = g.dataset.ref;
    if (!shown[i].length || shown[i].some((t) => parseFloat(getComputedStyle(t).fontSize) * zoom < 8.9)) out.titles.small.push(name);
    const others = drawn.concat(shown.flatMap((s, j) => (j === i ? [] : s.map(rect))));
    if (shown[i].some((t) => others.some((o) => meet(rect(t), o)))) out.titles.covered.push(name);
    const r = shown[i].length ? rect(shown[i][0]) : null;
    if (shown[i].some((t) => rect(t).left < win.left || rect(t).right > win.right || rect(t).top < win.top)) out.titles.outside.push(name);
    const hit = r && document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
    if (!hit || hit.closest('.group-label') !== g) out.titles.dead.push(name);
  });
  for (const c of document.querySelectorAll('.layer-ports .port-chip')) {
    out.chips++;
    if (![...c.querySelectorAll('rect')].some((e) => e.checkVisibility({ visibilityProperty: true }))) out.hiddenChips++;
  }
  out.autoLabels = [...document.querySelectorAll('.layer-auto-labels text')].length;
  out.autoShown = [...document.querySelectorAll('.layer-auto-labels text')].filter((e) => e.checkVisibility({ visibilityProperty: true })).length;
  return out;
})()`;

for (const view of ['physical', 'logical']) {
  test(`Fit, ${view} view of every public example: no box under the zoom bar, every box in the window and named`, { skip, timeout: 180000 }, async () => {
    const page = await openPage(url, { width: 1600, height: 1000 });
    try {
      let far = 0;
      let chips = 0;
      let cnets = 0;
      let auto = 0;
      let titles = 0;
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
          titles += r.titles.n;
          assert.deepEqual([r.titles.small, r.titles.covered, r.titles.dead, r.titles.outside], [[], [], [], []], `${name}: group titles too small, covered, not to be pressed, outside the window`);
          assert.equal(r.hiddenChips, r.chips, `${name}: a port without a cable is drawn over the names`);
          auto += r.autoLabels;
          assert.equal(r.autoShown, 0, `${name}: labels too small to read`);
          cnets += await page.eval(`document.querySelectorAll('.node.cnet-net .far-text').length`);
        }
      }
      assert.ok(examples.length >= 23 && far >= 10, `${far} of ${examples.length} examples are zoomed out`);
      assert.ok(titles >= 30, `${titles} group titles are looked at`);
      if (view === 'physical') assert.ok(chips > 0, 'an example has a port without a cable');
      else assert.ok(cnets >= 2 && auto > 0, 'an example has container networks, one automatic connections');
    } finally {
      await page.close();
    }
  });
}
