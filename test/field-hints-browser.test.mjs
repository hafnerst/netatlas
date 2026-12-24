// Field hints belong to the ⓘ (Edit UX), measured with real input in headless Chrome (skipped without one), both themes:
//   - hovering the ⓘ shows the hint as a popover after a short delay, inside the panel, readable (contrast of its text on its
//     background >= 4.5), and moving away folds it; the page layout does not move while it shows;
//   - a click into the field with the mouse shows no hint; Tab into it shows it; Esc folds it;
//   - a click on the ⓘ pins the hint in the form (aria-expanded), another click elsewhere folds it;
//   - there is no "Show all field hints" switch.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { root, jsLiteral } from './helpers.mjs';
import { findBrowser } from '../scripts/browser-selftest.mjs';
import { openPage } from '../scripts/cdp.mjs';

const url = pathToFileURL(join(root, 'build', 'netatlas-test.html')).href;
const skip = findBrowser() ? false : 'no Chromium-based browser found (set NETATLAS_BROWSER)';
const ready = (page) => page.eval(`new Promise((r) => { const t = () => (window.netatlas ? r(true) : setTimeout(t, 50)); t(); })`);
const run = (page, js) => page.eval(`(async () => { ${js} })().then((v) => JSON.stringify(v === undefined ? null : v))`).then((s) => JSON.parse(s));

// the Label field of the selected device: its field, ⓘ, hint
const LABEL = `const f = Array.from(document.querySelectorAll('#side-body .field.has-hint')).find((x) => ((x.querySelector(':scope > label') || {}).textContent || '') === 'Label'); const tog = f.querySelector('.hint-tog'); const help = f.querySelector('.help'); const ta = f.querySelector('textarea, input');`;
const SHOWN = `const shown = () => help.getClientRects().length > 0 && getComputedStyle(help).visibility !== 'hidden';`;
// relative luminance contrast of an element's text colour on the first opaque background up its ancestors
const CONTRAST = `const rgb = (c) => c.match(/[0-9.]+/g).map(Number); const lum = ([r, g, b]) => { const f = (v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4); }; return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b); }; const bgOf = (e) => { for (let p = e; p; p = p.parentElement) { const c = rgb(getComputedStyle(p).backgroundColor); if (c.length < 4 || c[3] > 0.9) return c.slice(0, 3); } return [255, 255, 255]; }; const contrast = (e) => { const a = lum(rgb(getComputedStyle(e).color).slice(0, 3)), b = lum(bgOf(e)); return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05); };`;

for (const theme of ['dark', 'light']) {
  test(`field hints belong to the ⓘ, ${theme} theme`, { skip }, async () => {
    const page = await openPage(url, { width: 1440, height: 900 });
    try {
      await ready(page);
      await page.eval(`netatlas.loadExampleNamed('enterprise-wan.yaml'), netatlas.theme.set(${jsLiteral(theme)}), netatlas.setView('physical'), netatlas.select('device:hq-rtr1', true), netatlas.showTab('edit'), true`);
      await page.settle(500);
      const sel = '#side-body .field.has-hint';
      const pos = await run(page, `${LABEL} tog.scrollIntoView({ block: 'center' }); const r = tog.getBoundingClientRect(); const t = ta.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2, tx: t.left + 20, ty: t.top + 6, pref: !!document.getElementById('hints-all') };`);
      assert.equal(pos.pref, false, 'no "Show all field hints" switch');
      // hover: shown after the delay, not at once
      await page.mouse('mouseMoved', pos.x, pos.y);
      await page.settle(20);
      const early = await run(page, `${LABEL} ${SHOWN} return shown();`);
      await page.settle(500);
      const h = await run(page, `${LABEL} ${SHOWN} ${CONTRAST} const r = help.getBoundingClientRect(); const side = document.getElementById('side-body').getBoundingClientRect(); const top = document.querySelector('#side-body .inspector').scrollHeight; return { shown: shown(), text: help.textContent, inside: r.left >= side.left - 1 && r.right <= side.right + 1, contrast: contrast(help), abs: getComputedStyle(help).position, top, aria: tog.getAttribute('aria-expanded') };`);
      assert.equal(early, false, 'not shown at once');
      assert.equal(h.shown, true, 'shown after the delay');
      assert.equal(h.text, 'Line breaks are kept.');
      assert.equal(h.inside, true, 'inside the panel');
      assert.ok(h.contrast >= 4.5, `contrast ${h.contrast}`);
      assert.equal(h.abs, 'absolute', 'a popover: the layout does not move');
      const same = await run(page, `return document.querySelector('#side-body .inspector').scrollHeight;`);
      assert.equal(same, h.top);
      await page.mouse('mouseMoved', pos.x + 200, pos.y + 200);
      await page.settle(100);
      assert.equal(await run(page, `${LABEL} ${SHOWN} return shown();`), false, 'folds when the pointer leaves');
      // a click into the field shows nothing
      await page.mouse('mouseMoved', pos.tx, pos.ty);
      await page.click(sel + ' textarea');
      await page.settle(150);
      assert.equal(await run(page, `${LABEL} ${SHOWN} return shown() && document.activeElement === ta;`), false, 'a mouse focus shows no hint');
      // Tab into it from the previous field
      await page.eval(`(() => { const all = Array.from(document.querySelectorAll('#side-body input, #side-body select, #side-body textarea')).filter((e) => e.getClientRects().length); const i = all.findIndex((e) => e === document.activeElement); all[i - 1].focus(); return true; })()`);
      await page.key('Tab', 'Tab', 9);
      await page.settle(150);
      assert.equal(await run(page, `${LABEL} ${SHOWN} return shown() && document.activeElement === ta;`), true, 'a keyboard focus shows the hint');
      await page.key('Escape', 'Escape', 27);
      await page.settle(100);
      assert.equal(await run(page, `${LABEL} ${SHOWN} return !shown() && document.activeElement === ta;`), true, 'Esc folds it, the focus stays');
      // a click on the ⓘ pins it; a click elsewhere folds it
      await page.mouse('mouseMoved', pos.x, pos.y);
      await page.mouse('mousePressed', pos.x, pos.y, 'left');
      await page.mouse('mouseReleased', pos.x, pos.y, 'left');
      await page.settle(150);
      assert.equal(await run(page, `${LABEL} ${SHOWN} return shown() && tog.getAttribute('aria-expanded') === 'true' && getComputedStyle(help).position !== 'absolute';`), true, 'pinned in the form');
      await page.click('#side-body .insp-head');
      await page.settle(150);
      assert.equal(await run(page, `${LABEL} ${SHOWN} return shown();`), false, 'another click folds it');
    } finally {
      await page.close();
    }
  });
}
