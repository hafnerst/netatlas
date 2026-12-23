// The matrix editor's Hosts panel with REAL state (headless Chrome through the DevTools protocol; skipped without one).
// The bug it pins: with any unapplied draft edit, the panel locked every checkbox, so a host could not be added from the model
// until the draft was applied or discarded. Host changes are draft steps now, written with the rules by one Apply.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { root } from './helpers.mjs';
import { findBrowser } from '../scripts/browser-selftest.mjs';
import { openPage } from '../scripts/cdp.mjs';

const url = pathToFileURL(join(root, 'build', 'netatlas-test.html')).href;
const skip = findBrowser() ? false : 'no Chromium-based browser found (set NETATLAS_BROWSER)';

async function waitFor(page, expr, what) {
  for (let i = 0; i < 100; i++) {
    if (await page.eval(`!!(${expr})`)) return;
    await page.settle(40);
  }
  assert.fail('timed out: ' + what);
}

const click = (page, sel) => page.eval(`document.querySelector(${JSON.stringify(sel)}).click(), true`);

test('a draft edit does not lock Add from the model; the host and the edit are one Apply and one Undo', { skip, timeout: 120000 }, async () => {
  const page = await openPage(url, { width: 1440, height: 900 });
  try {
    await page.eval(`localStorage.clear(), sessionStorage.clear(), netatlas.loadExampleNamed('edge-router.yaml'), true`);
    await page.settle(200);
    const before = await page.eval(`netatlas.exportText()`);
    assert.ok(before.includes('communication_matrix:'), 'the model opened');
    await page.eval(`void netatlas.openRulesetEditor('communication_matrix', 'edge1'), true`);
    await waitFor(page, `document.querySelector('#modal[open] .rs-grid .rs-row')`, 'the editor');

    // one unapplied draft edit: a new row
    const rows = () => page.eval(`document.querySelectorAll('#modal .rs-grid .rs-row').length`);
    const n0 = await rows();
    await click(page, '#modal [data-rs="insert"]');
    await page.settle(80);
    assert.equal(await rows(), n0 + 1, 'the draft has the new row');
    await click(page, '#modal [data-rs="undo"]');
    await click(page, '#modal [data-rs="redo"]');
    await page.settle(80);

    await click(page, '#modal [data-rs="hosts"]');
    await page.settle(80);
    // the picker's sections are folded: open them all
    await page.eval(`(() => { for (const d of document.querySelectorAll('#modal details')) d.open = true; for (const b of document.querySelectorAll('#modal [data-pick-device][aria-expanded="false"]')) b.click(); return true; })()`);
    await page.settle(80);
    await waitFor(page, `document.querySelector('#modal input[type="checkbox"][data-pick]')`, 'a tickable address');
    const boxes = await page.eval(`(() => { const all = [...document.querySelectorAll('#modal input[type="checkbox"][data-pick]')]; return { all: all.length, off: all.filter((b) => b.disabled).length }; })()`);
    assert.ok(boxes.all > 0);
    assert.equal(boxes.off, 0, `no checkbox is locked by the draft edit (${boxes.off} of ${boxes.all} are)`);

    // the pick goes into the same draft as the new row
    await click(page, '#modal input[type="checkbox"][data-pick]');
    await page.settle(60);
    await click(page, '#modal [data-act="rs-hl-addpicked"]');
    await page.settle(80);
    const added = await page.eval(`[...document.querySelectorAll('#modal .rs-hostlist tr[data-source="list"]')].map((r) => r.getAttribute('data-host'))`);
    assert.equal(added.length, 1, 'the picked host is in the list');
    assert.equal(await page.eval(`netatlas.exportText()`), before, 'nothing is in the model before Apply');
    // the new row is empty, which only warns: Apply takes the row and the host together
    await waitFor(page, `!document.querySelector('#modal [data-rs="apply"]').disabled`, 'Apply to be on');
    await click(page, '#modal [data-rs="apply"]');
    await waitFor(page, `!document.querySelector('#modal[open]')`, 'the editor to close');
    const after = await page.eval(`netatlas.exportText()`);
    assert.ok(after.includes('hosts:') && after.includes(`name: ${added[0]}`), 'the host is written');
    const rules = (t) => (t.match(/\bid: cm-\d+/g) || []).length;
    assert.equal(rules(after), rules(before) + 1, 'and so is the new rule');
    await page.eval(`netatlas.undo(), true`);
    await page.settle(150);
    assert.equal(await page.eval(`netatlas.exportText()`), before, 'one Undo takes both back');
  } finally {
    await page.close();
  }
});
