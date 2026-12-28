// Every field with suggestions shows them all at one left click, with real mouse events: a <datalist> opened only on the
// second click and then offered only what matched the field's value (headless Chrome through the DevTools protocol; skipped
// without one).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { root, jsLiteral } from './helpers.mjs';
import { findBrowser } from '../scripts/browser-selftest.mjs';
import { openPage } from '../scripts/cdp.mjs';

const url = pathToFileURL(join(root, 'build', 'netatlas-test.html')).href;
const skip = findBrowser() ? false : 'no Chromium-based browser found (set NETATLAS_BROWSER)';

/** One press and release of the left button in the middle of what `expr` gives. */
async function clickOn(page, expr) {
  // (a form scrolls smoothly to what is selected: wait until it stands still)
  await page.eval(`new Promise((done) => { let was = null; const look = () => { const e = ${expr}; const y = e ? e.getBoundingClientRect().top : 0; if (y === was) return done(true); was = y; setTimeout(look, 60); }; look(); })`);
  const at = await page.eval(`(() => { const e = ${expr}; if (!e) return null; e.scrollIntoView({ block: 'center', behavior: 'instant' }); const r = e.getBoundingClientRect(); return { x: r.left + Math.min(r.width / 2, 40), y: r.top + r.height / 2 }; })()`);
  assert.ok(at, 'nothing to click: ' + expr);
  await page.cmd('Input.dispatchMouseEvent', { type: 'mouseMoved', x: at.x, y: at.y });
  await page.cmd('Input.dispatchMouseEvent', { type: 'mousePressed', x: at.x, y: at.y, button: 'left', clickCount: 1 });
  await page.cmd('Input.dispatchMouseEvent', { type: 'mouseReleased', x: at.x, y: at.y, button: 'left', clickCount: 1 });
  await page.settle(40);
}

/** What the focused field's list shows: its options, and whether each part of the list that is in its box is on top of the page. */
const OPEN = `(() => {
  const i = document.activeElement;
  const l = document.getElementById(i.getAttribute('aria-controls') || '');
  if (!l || l.hidden || i.getAttribute('aria-expanded') !== 'true') return { open: false, field: i.id || i.getAttribute('aria-label') || i.tagName };
  const r = l.getBoundingClientRect();
  const top = [0.1, 0.5, 0.9].every((f) => { const e = document.elementFromPoint(r.left + r.width / 2, r.top + r.height * f); return !!e && l.contains(e); });
  return { open: true, top, options: Array.from(l.querySelectorAll('[role="option"]')).map((o) => o.getAttribute('data-value')), lines: l.children.length };
})()`;

const start = async (page, example) => {
  await page.eval(`localStorage.clear(), sessionStorage.clear(), netatlas.loadExampleNamed(${jsLiteral(example)}), true`);
  await page.settle(150);
  assert.ok(await page.eval(`!!netatlas.session && netatlas.session.model.devices.length > 1`), example + ' opened');
};

test('a new link between two devices: one click on Medium or Speed shows every value, a click chooses; a chosen value hides none', { skip, timeout: 120000 }, async () => {
  const page = await openPage(url, { width: 1536, height: 730 });
  try {
    await start(page, 'enterprise-wan.yaml');
    await page.eval(`netatlas.editor.openDraft('link', [{ device: 'hq-rtr1' }, { device: 'hq-rtr2' }]), netatlas.showTab('edit'), true`);
    await page.settle(100);
    for (const [k, value, more] of [['medium', 'copper', 'serial'], ['speed', '10G', '400G']]) {
      const field = `document.getElementById('draft-${k}')`;
      await clickOn(page, field);
      const a = await page.eval(OPEN);
      assert.ok(a.open && a.top && a.options.includes(value) && a.options.includes(more), k + ': ' + JSON.stringify(a));
      await clickOn(page, `document.querySelector('#' + ${field}.getAttribute('aria-controls') + ' [data-value="${value}"]')`);
      assert.deepEqual(await page.eval(`[${field}.value, netatlas.editor.draft.values.${k}, ${field}.getAttribute('aria-expanded'), document.activeElement.id]`), [value, value, 'false', 'draft-' + k]);
      await clickOn(page, field);
      assert.deepEqual((await page.eval(OPEN)).options, a.options, 'all of them again, although the field has a value');
      // typing filters; Esc closes the list only, the draft stays
      await page.eval(`${field}.select(), true`);
      await page.type('zzz');
      assert.equal((await page.eval(OPEN)).open, false, 'nothing fits: no empty list');
      await clickOn(page, field);
      await page.key('Escape', 'Escape', 27);
      assert.deepEqual(await page.eval(`[${field}.getAttribute('aria-expanded'), !!netatlas.editor.draft]`), ['false', true]);
      await page.eval(`${field}.select(), true`);
      await page.type(value);
      await page.key('Escape', 'Escape', 27);
    }
    // Enter with nothing chosen in the list still creates the link
    await clickOn(page, `document.getElementById('draft-speed')`);
    await page.key('Enter', 'Enter', 13);
    await page.settle(100);
    const made = await page.eval(`(() => { const l = netatlas.session.model.links.slice(-1)[0]; return [l.medium, l.speed, !!netatlas.editor.draft]; })()`);
    assert.deepEqual(made, ['copper', '10G', false]);
  } finally {
    await page.close();
  }
});

test('an edited field left by a click into the next one: the form is redrawn, and that one click still opens the list', { skip, timeout: 120000 }, async () => {
  const page = await openPage(url, { width: 1536, height: 730 });
  try {
    await start(page, 'enterprise-wan.yaml');
    const id = await page.eval(`netatlas.session.model.links[0].id`);
    await page.eval(`netatlas.select('link:' + ${jsLiteral(id)}, true), netatlas.showTab('edit'), true`);
    await page.settle(100);
    const field = (k) => `Array.from(document.querySelectorAll('#side-body input[role="combobox"]')).find((i) => JSON.parse(i.getAttribute('data-p')).pop() === '${k}')`;
    await clickOn(page, field('speed'));
    await page.eval(`${field('speed')}.select(), true`);
    await page.type('25G');
    await clickOn(page, field('medium'));
    assert.equal(await page.eval(`netatlas.session.model.links[0].speed`), '25G', 'the typed speed is written');
    const a = await page.eval(OPEN);
    assert.ok(a.open && a.top && a.options.length > 3, JSON.stringify(a));
    // a field without suggestions gets the focus and what is typed next
    await page.eval(`${field('medium')}.select(), true`);
    await page.type('fiber');
    const label = `Array.from(document.querySelectorAll('#side-body input[data-p]')).find((i) => JSON.parse(i.getAttribute('data-p')).pop() === 'label')`;
    await clickOn(page, label);
    assert.deepEqual(await page.eval(`[netatlas.session.model.links[0].medium, document.activeElement === ${label}]`), ['fiber', true]);
  } finally {
    await page.close();
  }
});

test('every combobox of the Edit forms, Trace path and an experiment opens at one click, on top of what is around it; no native list is left', { skip, timeout: 240000 }, async () => {
  const page = await openPage(url, { width: 1366, height: 700 });
  let seen = 0;
  const kinds = new Set();
  const all = async (scope, where) => {
    assert.equal(await page.eval(`document.querySelectorAll('datalist, input[list]').length`), 0, where + ': a native list');
    const n = await page.eval(`(() => { document.querySelectorAll('${scope} details').forEach((d) => { d.open = true; }); window.__c = Array.from(document.querySelectorAll('${scope} input[role="combobox"]')).filter((i) => !i.disabled && i.closest('.combo') && i.checkVisibility()); return window.__c.length; })()`);
    for (let i = 0; i < n; i++) {
      await clickOn(page, `window.__c[${i}]`);
      const name = await page.eval(`window.__c[${i}].id + ' ' + (window.__c[${i}].getAttribute('aria-label') || window.__c[${i}].getAttribute('data-p') || '')`);
      const a = await page.eval(OPEN);
      assert.ok(a.open && a.top && a.lines > 0, `${where}, ${name}: ${JSON.stringify(a)}`);
      seen++;
      kinds.add(name.replace(/\d+/g, '#'));
      await page.eval(`document.activeElement.blur(), true`);
    }
  };
  try {
    for (const [example, refs] of [
      ['enterprise-wan.yaml', ['device:hq-fw', 'device:hq-core1', 'device:muc-ap', 'relation']],
      ['lab-setup.yaml', ['interconnect', 'device:pc']],
      ['cross-domain.yaml', ['device:black-web']],
    ]) {
      await start(page, example);
      for (const r of refs) {
        const ref = r.includes(':') ? r : await page.eval(`'${r}:' + netatlas.session.model.${r}s[0].id`);
        await page.eval(`netatlas.select(${jsLiteral(ref)}, true), netatlas.showTab('edit'), true`);
        await page.settle(100);
        await all('#side-body', `${example} ${ref}`);
      }
    }
    await start(page, 'ot-network.yaml');
    await page.eval(`netatlas.runCommand('trace.open'), true`);
    await page.settle(200);
    const before = seen;
    await all('.trace-form', 'Trace path');
    assert.equal(seen - before, 2, 'From and To');
    // what an end is can be searched too: a device's label
    await clickOn(page, `document.getElementById('trace-to')`);
    await page.type('protocol gateway');
    assert.deepEqual((await page.eval(OPEN)).options, ['pgw']);
    await page.eval(`document.getElementById('trace-to').select(), true`);
    await page.key('Delete', 'Delete', 46);
    // a step that names two ends of a communication
    await page.eval(`Promise.resolve(netatlas.enterExperiments()).then(() => true)`);
    await page.settle(200);
    await page.eval(`netatlas.selectExperimentStep({ exp: 'cabinet-outage', list: 'observe', index: 0 }), true`);
    await page.settle(200);
    await all('.ex-grid', 'an experiment');
    assert.ok(seen - before > 2, 'the experiment has a field with suggestions');
    assert.ok(seen >= 20 && kinds.size >= 12, `${seen} fields of ${kinds.size} kinds`);
  } finally {
    await page.close();
  }
});
