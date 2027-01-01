// File → Compare with model… in the page (headless Chrome; skipped without one): the file picked, the window with its
// two columns, a line selecting its object, in Analyze too, outdated after an edit, the saved files, a file refused.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { root, jsLiteral } from './helpers.mjs';
import { findBrowser } from '../scripts/browser-selftest.mjs';
import { openPage } from '../scripts/cdp.mjs';

const url = pathToFileURL(join(root, 'build', 'netatlas-test.html')).href;
const skip = findBrowser() ? false : 'no Chromium-based browser found (set NETATLAS_BROWSER)';
const text = (n) => readFileSync(join(root, 'test', 'model-diff', n + '.yaml'), 'utf8');

/** Run page code with a few helpers; `until` waits for the state the test asserts, never for a fixed delay. */
async function withPage(run, size = { width: 1440, height: 900 }) {
  const page = await openPage(url, size);
  const ev = (js) => page.eval(`(async () => {
    const n = netatlas, q = (s) => document.querySelector(s), qa = (s) => [...document.querySelectorAll(s)];
    const until = async (f, what) => { for (let k = 0; k < 300; k++) { const v = f(); if (v) return v; await new Promise((r) => setTimeout(r, 20)); } throw new Error('never: ' + what); };
    const press = (label) => qa('#modal button').find((b) => b.textContent === label).click();
    const pick = async (yaml, name) => { const dt = new DataTransfer(); dt.items.add(new File([yaml], name)); const i = q('#file-compare'); i.files = dt.files; i.dispatchEvent(new Event('change')); await until(() => q('#toolwin:not([hidden]) .cmp-win') || q('#modal[open] #cmp-refused'), 'the comparison or the reason'); };
    ${js} })()`);
  try {
    await page.eval(`localStorage.clear(), sessionStorage.clear(), true`);
    await ev(`n.loadText(${jsLiteral(text('gateway'))}, 'gateway.yaml'); await until(() => n.session, 'the model'); return true`);
    await run(ev, page);
  } finally {
    await page.close();
  }
}

test('the File menu entry, the picker, the window with both columns, and a line selecting its object', { skip, timeout: 120000 }, () =>
  withPage(async (ev) => {
    assert.deepEqual(await ev(`const b = q('#btn-compare-model'); return [b.disabled, b.textContent.trim(), n.mdoc.canUndo()]`), [false, 'Compare with model…', null]);
    await ev(`await pick(${jsLiteral(text('gateway-no-mgmt'))}, 'after.yaml'); return true`);
    assert.match(await ev(`return q('#cmp-counts').textContent`), /^3 model changes · 3 functional changes · 1 not comparable/);
    assert.deepEqual(await ev(`return [qa('#cmp-model h3, #cmp-functional h3').map((e) => e.textContent), qa('#cmp-functional h4').map((e) => e.textContent)]`), [['Model differences', 'Functional differences'], ['Services', 'Weak spots', 'Device configuration', 'Findings']]);
    const body = await ev(`return q('.cmp-win').textContent`);
    for (const t of ['cable lm', 'interface mgmt0', 'gw → msrv AAA', 'not comparable', 'col, h, msrv']) assert.ok(body.includes(t), t);
    // a removed cable is in the open model: its line selects it, in the view that draws it
    assert.deepEqual(await ev(`n.setView('logical'); q('[data-cmp-ref="link:lm"]').click(); await until(() => n.session.state.selected === 'link:lm', 'selected'); return [n.session.state.view, !!q('#viewport [data-ref="link:lm"]')]`), ['physical', true]);
    assert.deepEqual(await ev(`return [!!q('.cmp-win'), n.mdoc.canUndo()]`), [true, null], 'the window stays, nothing is written');
    // an added object is only listed; a device is a button
    assert.ok(await ev(`return !!q('[data-cmp-ref="device:gw"]')`));
  }));

test('an added object is listed only; Esc closes the window', { skip, timeout: 120000 }, () =>
  withPage(async (ev) => {
    await ev(`await pick(${jsLiteral(text('gateway-renamed'))}, 'renamed.yaml'); return true`);
    assert.deepEqual(await ev(`const names = qa('#cmp-model .cmp-name').filter((e) => e.textContent === 'device host1'); return [names.length, names.map((e) => e.tagName)]`), [1, ['SPAN']]);
    assert.ok(await ev(`return /probably renamed from h/.test(q('#cmp-model').textContent)`));
    await ev(`q('#cmp-save').dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })); await until(() => q('#toolwin[hidden]'), 'closed'); return true`);
    assert.equal(await ev(`return n.compare.current()`), null);
  }));

test('in Analyze a line selects its object and Analyze stays in front; entering a workspace closes the window', { skip, timeout: 120000 }, () =>
  withPage(async (ev) => {
    await ev(`await pick(${jsLiteral(text('gateway-no-mgmt'))}, 'after.yaml'); return true`);
    assert.equal(await ev(`n.openAnalyze(); await until(() => n.workspace() === 'analyze', 'Analyze'); await until(() => !q('#toolwin:not([hidden])'), 'closed'); return !!n.compare.current()`), false);
    await ev(`await pick(${jsLiteral(text('gateway-no-mgmt'))}, 'after.yaml'); return true`);
    assert.deepEqual(await ev(`q('[data-cmp-ref="device:gw"]').click(); await until(() => n.session.state.selected === 'device:gw', 'gw'); return [n.workspace(), !!q('.cmp-win'), !!q('#an-back')]`), ['analyze', true, false]);
  }));

test('after an edit the window says Outdated, and Compare again recomputes', { skip, timeout: 120000 }, () =>
  withPage(async (ev) => {
    await ev(`await pick(${jsLiteral(text('gateway'))}, 'same.yaml'); return true`);
    assert.match(await ev(`return q('#cmp-counts').textContent`), /^no model changes · no functional changes/);
    await ev(`n.showTab('yaml'); await until(() => q('#yaml-src'), 'the source'); const t = q('#yaml-src'); t.value = t.value.replace('title: Management gateway', 'title: Edited'); t.dispatchEvent(new Event('input', { bubbles: true })); q('[data-yaml="apply"]').click(); await until(() => q('#cmp-outdated'), 'outdated'); return true`);
    assert.match(await ev(`return q('#cmp-outdated').textContent`), /Outdated: the open model was edited/);
    assert.equal(await ev(`q('#cmp-again').click(); await until(() => !q('#cmp-outdated'), 'compared again'); return /^1 model change/.test(q('#cmp-counts').textContent)`), true);
  }));

test('Save comparison writes an HTML page without script and a CSV', { skip, timeout: 120000 }, () =>
  withPage(async (ev) => {
    await ev(`await pick(${jsLiteral(text('gateway-new-key'))}, 'key.yaml'); return true`);
    for (const [kind, type] of [['HTML', 'text/html'], ['CSV', 'text/csv']]) {
      const out = await ev(`const made = []; const real = URL.createObjectURL; URL.createObjectURL = (b) => { made.push(b); return real(b); }; const names = []; const click = HTMLAnchorElement.prototype.click; HTMLAnchorElement.prototype.click = function () { names.push(this.download); };
        try { q('#cmp-save').click(); await until(() => q('#modal[open]'), 'the question'); press('${kind}'); await until(() => made.length, 'the file'); return { name: names[0], type: made[0].type, text: await made[0].text() }; } finally { URL.createObjectURL = real; HTMLAnchorElement.prototype.click = click; }`);
      assert.match(out.name, /^gateway-comparison\.(html|csv)$/);
      assert.ok(out.type.startsWith(type), out.type);
      assert.ok(out.text.includes('secret changed') && !/net\/aaa/.test(out.text) && !out.text.includes('<script'), kind);
    }
  }));

test('a file that is no model is refused with the reason; the open model is unchanged', { skip, timeout: 120000 }, () =>
  withPage(async (ev) => {
    await ev(`await pick(${jsLiteral(text('gateway-broken'))}, 'broken.yaml'); return true`);
    assert.match(await ev(`return q('#modal').textContent`), /broken\.yaml” was not compared.*flow collection is not closed/s);
    assert.deepEqual(await ev(`press('OK'); return [!!q('#toolwin:not([hidden])'), n.mdoc.canUndo(), n.mdoc.fileName]`), [false, null, 'gateway.yaml']);
  }));

test('another model closes the window', { skip, timeout: 120000 }, () =>
  withPage(async (ev) => {
    await ev(`await pick(${jsLiteral(text('gateway'))}, 'same.yaml'); return true`);
    assert.deepEqual(await ev(`n.loadText(${jsLiteral(text('rows'))}, 'rows.yaml'); await until(() => q('#toolwin[hidden]'), 'closed'); return n.compare.current()`), null);
  }));

test('a narrow window: one column under the other, nothing scrolls sideways, both themes', { skip, timeout: 120000 }, () =>
  withPage(async (ev) => {
    await ev(`await pick(${jsLiteral(text('gateway-no-mgmt'))}, 'after.yaml'); return true`);
    for (const theme of ['dark', 'light']) {
      const r = await ev(`n.theme.set('${theme}'); const b = q('#tw-body'), a = q('#cmp-model').getBoundingClientRect(), f = q('#cmp-functional').getBoundingClientRect(); return { sideways: b.scrollWidth - b.clientWidth, stacked: f.top >= a.bottom - 1, page: document.documentElement.scrollWidth - innerWidth }`);
      assert.deepEqual(r, { sideways: 0, stacked: true, page: 0 }, theme);
    }
  }, { width: 390, height: 800 }));
