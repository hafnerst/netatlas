// Suggestions while typing in the matrix editor's host and address cells, and the cell menu of a shared address, with real keys
// (headless Chrome through the DevTools protocol; skipped without one).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { root, jsLiteral } from './helpers.mjs';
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

test('typing in a host or address cell offers hosts with their addresses; a pick fills both cells in one step; a shared address offers the other name', { skip, timeout: 120000 }, async () => {
  const page = await openPage(url, { width: 1440, height: 900 });
  try {
    await page.eval(`localStorage.clear(), sessionStorage.clear(), netatlas.loadExampleNamed('edge-router.yaml'), true`);
    await page.settle(200);
    const text = await page.eval(`netatlas.exportText()`);
    assert.ok(text.includes('communication_matrix:'), 'the model opened');
    // the first rule names web1's address "shop"; the list has MAIL
    const mine = text.replace(/^netatlas: 1\n/m, 'netatlas: 1\nhosts:\n  - {name: MAIL, ip: 10.7.7.7}\n').replace(/d-host: web1\b/, 'd-host: shop');
    await page.eval(`netatlas.loadText(${jsLiteral(mine)}, 'hosts.yaml', 'file'), true`);
    await page.settle(200);
    const before = await page.eval(`netatlas.exportText()`);
    await page.eval(`void netatlas.openRulesetEditor('communication_matrix', 'edge1'), true`);
    await waitFor(page, `document.querySelector('#modal[open] .rs-grid .rs-row')`, 'the editor');
    const col = (id) => page.eval(`[...document.querySelectorAll('#modal .rs-hcell[data-h]')].findIndex((h) => h.dataset.h === ${jsLiteral(id)})`);
    const ids = () => page.eval(`[...document.querySelectorAll('#modal .rs-row')].map((r) => r.dataset.id)`);
    const cell = async (row, id) => `#modal .rs-row[data-id="${row}"] .rs-cell[data-c="${await col(id)}"]`;
    const text1 = async (row, id) => page.eval(`(() => { const n = document.querySelector(${jsLiteral(await cell(row, id))}).firstChild; return n && n.nodeType === 3 ? n.data : ''; })()`);
    const options = () => page.eval(`[...document.querySelectorAll('#modal [role="listbox"] [role="option"]')].map((o) => o.textContent)`);

    const had = new Set(await ids());
    await page.eval(`document.querySelector('#modal [data-rs="insert"]').click(), true`);
    await page.settle(80);
    const row = (await ids()).find((id) => !had.has(id));
    assert.ok(row, 'a new row');

    // a host cell: the name and its address; a click fills the pair
    await page.click(await cell(row, 's-host'));
    for (const c of 'mai') await page.key(c);
    await waitFor(page, `document.querySelector('#modal [role="listbox"] [role="option"]')`, 'the suggestions');
    assert.deepEqual(await options(), ['MAIL · 10.7.7.7']);
    await page.click('#modal [role="listbox"] [role="option"]');
    await page.settle(80);
    assert.deepEqual([await text1(row, 's-host'), await text1(row, 's-ip')], ['MAIL', '10.7.7.7/32']);
    await page.eval(`document.querySelector('#modal [data-rs="undo"]').click(), true`);
    await page.settle(80);
    assert.deepEqual([await text1(row, 's-host'), await text1(row, 's-ip')], ['', ''], 'one Undo takes both cells back');

    // an address cell, by the keyboard
    await page.click(await cell(row, 'd-ip'));
    for (const c of '10.7') await page.key(c);
    await waitFor(page, `document.querySelector('#modal [role="listbox"] [role="option"]')`, 'the address suggestions');
    assert.deepEqual(await options(), ['10.7.7.7/32 · MAIL']);
    await page.key('ArrowDown', 'ArrowDown', 40);
    assert.ok(await page.eval(`(() => { const a = document.activeElement; const o = document.getElementById(a.getAttribute('aria-activedescendant')); return a.getAttribute('role') === 'combobox' && !!o && o.getAttribute('aria-selected') === 'true'; })()`), 'the active option is announced');
    await page.key('Enter', 'Enter', 13);
    await page.settle(80);
    assert.deepEqual([await text1(row, 'd-host'), await text1(row, 'd-ip')], ['MAIL', '10.7.7.7/32']);

    // nothing is chosen for the person: Enter takes what was typed, Esc closes the list first
    await page.click(await cell(row, 's-host'));
    for (const c of 'mai') await page.key(c);
    await page.key('Enter', 'Enter', 13);
    await page.settle(80);
    assert.deepEqual([await text1(row, 's-host'), await text1(row, 's-ip')], ['mai', '']);

    // the menu of a cell whose address has two names
    const shop = await page.eval(`(() => { for (const r of document.querySelectorAll('#modal .rs-row')) for (const c of r.querySelectorAll('.rs-cell')) if (c.firstChild && c.firstChild.data === 'shop') return r.dataset.id; return null; })()`);
    assert.ok(shop, 'the rule that writes shop');
    await page.click(await cell(shop, 'd-host'));
    await page.key('F10', 'F10', 121, 8);
    await waitFor(page, `document.querySelector('#modal [role="menu"][aria-label="Row"]')`, 'the cell menu');
    const items = await page.eval(`[...document.querySelectorAll('#modal [role="menu"][aria-label="Row"] button')].map((b) => b.textContent)`);
    assert.ok(items.includes('Use web1 here') && items.includes('Choose a name for 10.1.30.10…'), items.join(', '));
    await page.eval(`[...document.querySelectorAll('#modal [role="menu"][aria-label="Row"] button')].find((b) => /^Choose a name/.test(b.textContent)).click(), true`);
    await page.settle(80);
    assert.ok(await page.eval(`!!document.activeElement.closest('[data-shared="10.1.30.10"]')`), 'the Hosts panel opens on that address');
    assert.equal(await page.eval(`netatlas.exportText()`), before, 'nothing is in the model before Apply');
  } finally {
    await page.close();
  }
});
