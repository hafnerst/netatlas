// Controls look the same everywhere (UX2 R2-2, R2-4, R2-18, R2-19, R2-20), measured in headless Chrome (skipped without one):
//   - every visible text field (input, textarea) on the main screens has a 1 px solid or dashed border, in both themes: no field is left
//     to the browser's grey 2 px inset box (the Edit form with its Configuration card and filter groups, Trace path, Analyze, the
//     simulation's panels, the ruleset editor);
//   - the ruleset editor's toolbar and footer buttons are 28 px high at 13 px (the app's size), the row strip's 24 px;
//   - the status line shows no "· ·" when its counts are hidden (600 px wide);
//   - the empty-model card stays inside the diagram area at 600 px.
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

// the text fields that are visible and not drawn as a 1 px field: the unstyled ones (a deliberate dashed "+ add" field is 1 px)
const PROBE = `const bad = []; let n = 0; for (const e of Array.from(document.querySelectorAll('input, textarea'))) { if (!e.getClientRects().length) continue; if (['checkbox','radio','range','color','hidden','file','button','submit','reset','image'].includes(e.type)) continue; const s = getComputedStyle(e); if (s.visibility === 'hidden' || parseFloat(s.opacity) === 0) continue; n++; if (!(s.borderTopWidth === '1px' && (s.borderTopStyle === 'solid' || s.borderTopStyle === 'dashed')) && !(s.borderTopStyle === 'none' || s.borderTopWidth === '0px')) bad.push((e.id || e.className || e.type) + ' ' + s.borderTopWidth + ' ' + s.borderTopStyle); } return { n, bad };`;

for (const theme of ['dark', 'light']) {
  test(`every visible text field is a 1 px field in the ${theme} theme`, { skip }, async () => {
    const page = await openPage(url, { width: 1440, height: 900 });
    try {
      await ready(page);
      await page.eval(`netatlas.loadExampleNamed('dmz-services.yaml'), true`);
      await page.eval(`netatlas.theme.set(${jsLiteral(theme)}), true`);
      await page.settle(300);
      let seen = 0;
      const look = async (what) => {
        const r = await run(page, PROBE);
        assert.deepEqual(r.bad, [], `${what}: unstyled fields`);
        seen += r.n;
        return r.n;
      };
      await run(page, `netatlas.select('device:fw', true)`);
      await page.settle(500);
      await run(page, `document.querySelectorAll('[data-group] details').forEach((d) => { d.setAttribute('data-auto-open', ''); d.open = true; })`);
      assert.ok((await look('the Edit form')) >= 20, 'the Edit form has fields');
      // the ruleset editor
      await run(page, `const g = document.querySelector('[data-group="policy"]'); Array.from(g.querySelectorAll('button')).find((b) => /Configure communication matrix/.test(b.textContent)).click();`);
      await page.settle(800);
      assert.ok((await look('the ruleset editor')) >= 20);
      await run(page, `Array.from(document.querySelectorAll('#modal .rs-footer button')).find((b) => /^Cancel/.test(b.textContent)).click();`);
      await page.settle(400);
      for (const [cmd, what, min] of [['trace.open', 'Trace path', 3], ['analyze.open', 'Analyze', 2]]) {
        await run(page, `netatlas.runCommand(${jsLiteral(cmd)})`);
        await page.settle(600);
        // (Addressing starts folded: opened, its filter is a field too)
        if (what === 'Analyze') {
          await run(page, `const f = document.querySelector('#an-addr-fold'); if (f.getAttribute('aria-expanded') !== 'true') f.click();`);
          await page.settle(300);
        }
        assert.ok((await look(what)) >= min, what);
        await run(page, `netatlas.runCommand('ws.exit')`);
        await page.settle(300);
      }
      await run(page, `netatlas.runCommand('sim.start')`);
      await page.settle(500);
      await run(page, `const b = Array.from(document.querySelectorAll('#modal[open] button')).find((b) => /^Start/.test(b.textContent.trim())); b && b.click(); try { netatlas.simController().setPlaying(false); } catch (e) {}`);
      await page.settle(600);
      assert.ok((await look('the simulation')) >= 3);
      assert.ok(seen >= 28, `${seen} fields looked at`);
    } finally {
      await page.close();
    }
  });
}

test("the ruleset editor's buttons are at the app's size", { skip }, async () => {
  const page = await openPage(url, { width: 1440, height: 900 });
  try {
    await ready(page);
    await page.eval(`netatlas.loadExampleNamed('dmz-services.yaml'), true`);
    await run(page, `netatlas.select('device:fw', true)`);
    await page.settle(500);
    await run(page, `const g = document.querySelector('[data-group="policy"]'); g.querySelectorAll('details').forEach((d) => { d.setAttribute('data-auto-open', ''); d.open = true; }); Array.from(g.querySelectorAll('button')).find((b) => /Configure communication matrix/.test(b.textContent)).click();`);
    await page.settle(800);
    const r = await run(page, `const q = (sel) => Array.from(document.querySelectorAll(sel)).filter((b) => b.getClientRects().length).map((b) => { const s = getComputedStyle(b); return [b.textContent.trim().slice(0, 14), Math.round(b.getBoundingClientRect().height), s.fontSize]; }); return { tools: q('#modal .rs-tools button'), footer: q('#modal .rs-footer button'), apply: getComputedStyle(document.querySelector('#modal [data-rs="apply"]')).backgroundColor, accent: getComputedStyle(document.documentElement).getPropertyValue('--accent') };`);
    assert.ok(r.tools.length >= 6 && r.footer.length === 3, JSON.stringify(r));
    for (const [name, h, fs] of [...r.tools, ...r.footer]) assert.ok(h >= 28 && fs === '13px', `${name}: ${h} px, ${fs}`);
    const strip = await run(page, `const a = document.querySelector('#modal .rs-acts .rs-act'); return a ? a.getBoundingClientRect().height : null;`);
    assert.ok(strip === null || strip >= 24, `the row strip's buttons: ${strip}`);
  } finally {
    await page.close();
  }
});

test('at 600 px the status line has no empty separators and the empty-model card fits', { skip }, async () => {
  const page = await openPage(url, { width: 600, height: 800 });
  try {
    await ready(page);
    await page.eval(`netatlas.loadExampleNamed('dmz-services.yaml'), true`);
    await page.settle(400);
    const text = await run(page, `const rest = document.querySelector('#status .status-rest'); const parts = []; for (const n of rest.childNodes) { if (n.nodeType === 1 && getComputedStyle(n).display === 'none') continue; parts.push(n.nodeType === 1 && n.classList.contains('st-sep') ? '·' : (n.textContent || '').trim()); } return parts.join(' ');`);
    assert.ok(!/·\s*·/.test(text) && !/·\s*$/.test(text), `status: "${text}"`);
    assert.ok(/·/.test(await run(page, `return document.querySelector('#status .status-rest').textContent`)), 'the separators are still in the text');
    await run(page, `netatlas.newModel ? netatlas.newModel() : netatlas.runCommand('file.new')`);
    await page.settle(600);
    const box = await run(page, `const c = document.getElementById('empty-card'); if (c.hidden) return null; const r = c.getBoundingClientRect(); const w = document.getElementById('canvas-wrap').getBoundingClientRect(); const kids = Array.from(c.querySelectorAll('select, button')).map((e) => e.getBoundingClientRect()); return { inside: r.left >= w.left - 1 && r.right <= w.right + 1, kids: kids.every((k) => k.left >= r.left - 1 && k.right <= r.right + 1) };`);
    assert.ok(box, 'the empty-model card is shown for a new model');
    assert.deepEqual(box, { inside: true, kids: true });
  } finally {
    await page.close();
  }
});
