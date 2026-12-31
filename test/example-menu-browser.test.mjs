// File → Open example (headless Chrome/Edge/Chromium through the DevTools
// protocol; skipped without one), in both themes and three window sizes:
//   - a category's heading is stronger than the entries' titles and subtitles,
//     on a strip of its own colour, and the entries are indented under it;
//   - the arrow keys reach every example; the focused one is never covered,
//     and the heading of its group is in view with it.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { root } from './helpers.mjs';
import { findBrowser } from '../scripts/browser-selftest.mjs';
import { openPage } from '../scripts/cdp.mjs';

const url = pathToFileURL(join(root, 'build', 'netatlas-test.html')).href;
const skip = findBrowser() ? false : 'no Chromium-based browser found (set NETATLAS_BROWSER)';

/** What the style of the headings, titles and subtitles says, and the contrast of a heading on its strip. */
const LOOK = `(() => {
  const css = (e) => getComputedStyle(e);
  const lum = (c) => { const [r, g, b] = c.match(/[\\d.]+/g).map(Number).map((v) => v / 255).map((v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4)); return 0.2126 * r + 0.7152 * g + 0.0722 * b; };
  const contrast = (a, b) => { const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p); return (x + 0.05) / (y + 0.05); };
  const menu = document.getElementById('menu-examples');
  const surface = css(menu.closest('#overflow-menu') || menu.closest('.dropdown.menu')).backgroundColor;
  const groups = [...menu.querySelectorAll('.ex-group')].map((g) => {
    const h = g.querySelector('.ex-cat');
    const t = g.querySelector('.mi-label');
    const s = g.querySelector('.mi-sub');
    return { weight: +css(h).fontWeight - +css(t).fontWeight, size: parseFloat(css(h).fontSize) - parseFloat(css(s).fontSize), strip: css(h).backgroundColor !== surface && css(h).backgroundColor !== 'rgba(0, 0, 0, 0)', contrast: contrast(css(h).color, css(h).backgroundColor), indent: t.getBoundingClientRect().left - h.getBoundingClientRect().left - parseFloat(css(h).paddingLeft) };
  });
  return groups;
})()`;

/** The focused example: is its title uncovered, and is its group's heading in view above it? */
const FOCUSED = `(() => {
  const b = document.activeElement;
  if (!b.matches('#menu-examples [data-example]')) return null;
  const mid = (e) => { const r = e.getBoundingClientRect(); return document.elementFromPoint(r.left + 6, r.top + r.height / 2); };
  const h = b.parentElement.querySelector('.ex-cat');
  return { example: b.dataset.example, title: b.contains(mid(b.querySelector('.mi-label'))), sub: !b.querySelector('.mi-sub') || b.contains(mid(b.querySelector('.mi-sub'))), heading: mid(h) === h, above: h.getBoundingClientRect().bottom <= b.getBoundingClientRect().top + 1 };
})()`;

for (const [w, h, themes] of [[1366, 768, ['light', 'dark']], [1366, 420, ['light']], [390, 700, ['dark']]]) {
  test(`Open example at ${w} × ${h}: the headings stand out, and stay in view with the focused example`, { skip, timeout: 120000 }, async () => {
    const page = await openPage(url, { width: w, height: h });
    try {
      for (const theme of themes) {
        await page.eval(`localStorage.clear(), sessionStorage.clear(), netatlas.theme.set('${theme}'), true`);
        if (await page.eval(`!!document.querySelector('#btn-examples').closest('#overflow-menu')`)) await page.eval(`document.getElementById('overflow-btn').click(), true`);
        await page.eval(`(() => { const e = document.getElementById('btn-examples'); document.querySelector('[aria-controls="' + e.closest('.dropdown.menu').id + '"]').click(); e.focus(); return true; })()`);
        await page.settle();
        await page.key('ArrowRight', 'ArrowRight', 39);
        const look = await page.eval(LOOK);
        assert.ok(look.length >= 5, `${look.length} groups`);
        for (const g of look) assert.ok(g.weight >= 200 && g.size >= 2 && g.strip && g.contrast >= 7 && g.indent >= 8, `${theme}: ${JSON.stringify(g)}`);
        const total = await page.eval(`document.querySelectorAll('#menu-examples [data-example]').length`);
        const seen = new Set();
        const check = async (way) => {
          const f = await page.eval(FOCUSED);
          assert.ok(f && f.title && f.sub && f.heading && f.above, `${theme}, ${way}: ${JSON.stringify(f)}`);
          seen.add(f.example);
        };
        await check('opened');
        for (let i = 1; i < total; i++) {
          await page.key('ArrowDown', 'ArrowDown', 40);
          await check('down');
        }
        assert.equal(seen.size, total, 'every example was reached');
        for (let i = 1; i < total; i++) {
          await page.key('ArrowUp', 'ArrowUp', 38);
          await check('up');
        }
        await page.key('Escape', 'Escape', 27);
        await page.key('Escape', 'Escape', 27);
        await page.eval(`(() => { const o = document.getElementById('overflow-menu'); if (o && !o.hidden) document.getElementById('overflow-btn').click(); return true; })()`);
      }
    } finally {
      await page.close();
    }
  });
}
