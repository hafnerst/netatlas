// The ruleset grids' suggestion lists with real clicks and keys (headless Chrome through the DevTools protocol; skipped
// without one): the list is there as soon as a cell is edited, filter-group offers the filter groups, a NAT host pick
// fills the empty address beside it in one step.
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

async function editor(page, kind) {
  await page.eval(`void netatlas.openRulesetEditor(${jsLiteral(kind)}, 'edge1'), true`);
  await waitFor(page, `document.querySelector('#modal[open] .rs-grid .rs-row')`, 'the editor');
  const col = (id) => page.eval(`[...document.querySelectorAll('#modal .rs-hcell[data-h]')].findIndex((h) => h.dataset.h === ${jsLiteral(id)})`);
  const ids = () => page.eval(`[...document.querySelectorAll('#modal .rs-row')].map((r) => r.dataset.id)`);
  const cell = async (row, id) => `#modal .rs-row[data-id="${row}"] .rs-cell[data-c="${await col(id)}"]`;
  const text = async (row, id) => page.eval(`(() => { const n = document.querySelector(${jsLiteral(await cell(row, id))}).firstChild; return n && n.nodeType === 3 ? n.data : ''; })()`);
  return { ids, cell, text };
}

const options = (page) => page.eval(`[...document.querySelectorAll('#modal [role="listbox"] [role="option"] .rs-sug-value')].map((o) => o.textContent)`);
const click = async (page, selector) => {
  await page.eval(`document.querySelector(${jsLiteral(selector)}).scrollIntoView({ block: 'nearest', inline: 'center' }), true`);
  await page.settle(60);
  await page.click(selector);
  await page.settle(80);
};

test('a name cell lists its names on one click; filter-group offers filter groups, not zones', { skip, timeout: 120000 }, async () => {
  const page = await openPage(url, { width: 1440, height: 900 });
  try {
    await page.eval(`localStorage.clear(), sessionStorage.clear(), netatlas.loadExampleNamed('edge-router.yaml'), true`);
    await page.settle(200);
    assert.ok((await page.eval(`netatlas.exportText()`)).includes('filter_groups:'), 'the model opened');
    const m = await editor(page, 'communication_matrix');
    const row = (await m.ids())[0];
    const group = await m.text(row, 'filter-group');
    await click(page, await m.cell(row, 'filter-group'));
    const groups = await options(page);
    assert.ok(groups.length > 1 && groups.includes(group), groups.join(', '));
    assert.ok(!groups.includes('ANY') && !groups.includes('wan') && !groups.includes('Gi0/3'), groups.join(', '));
    assert.equal(await page.eval(`document.querySelector('#modal [role="listbox"] [aria-selected="true"] .rs-sug-value').textContent`), group, 'the cell’s value is the active option');
    await page.key('Escape', 'Escape', 27);
    await page.key('Escape', 'Escape', 27);
    await page.settle(80);
    assert.equal(await m.text(row, 'filter-group'), group);
    // one click on another name cell while one is open opens that one
    await click(page, await m.cell(row, 'ingress'));
    await click(page, await m.cell(row, 'egress'));
    assert.equal(await page.eval(`document.activeElement.getAttribute('aria-label')`), `egress of ${row}`);
    assert.ok((await options(page)).includes('ANY'));
    // one click opens a host or address cell too, with the whole list and nothing active, so Enter keeps the text
    await page.key('Escape', 'Escape', 27);
    await page.key('Escape', 'Escape', 27);
    for (const id of ['s-host', 'd-host', 's-ip', 'd-ip']) {
      await click(page, await m.cell(row, id));
      assert.equal(await page.eval(`document.activeElement.getAttribute('aria-label')`), `${id} of ${row}`);
      assert.ok((await options(page)).length > 1, `${id}: the list is there at once`);
      assert.equal(await page.eval(`document.querySelectorAll('#modal [role="listbox"] [aria-selected="true"]').length`), 0);
    }
    // text typed in one cell, then one click on another: the edit is kept and the other cell opens
    await page.eval(`document.activeElement.select(), true`);
    await page.cmd('Input.insertText', { text: '10.9.9.9/32' });
    const ids = await m.ids();
    await click(page, await m.cell(ids[1], 's-host'));
    assert.equal(await m.text(row, 'd-ip'), '10.9.9.9/32');
    assert.equal(await page.eval(`document.activeElement.getAttribute('aria-label')`), `s-host of ${ids[1]}`, 'the click landed');
    // Delete empties the open field, Enter writes it
    const host = await m.text(ids[1], 's-host');
    assert.ok(host);
    await page.key('Delete', 'Delete', 46);
    await page.key('Enter', 'Enter', 13);
    await page.settle(80);
    assert.equal(await m.text(ids[1], 's-host'), '');
    // the row's keys work from an open cell
    const count = (await m.ids()).length;
    await click(page, await m.cell(row, 's-host'));
    await page.key('F10', 'F10', 121, 8);
    await waitFor(page, `document.querySelector('#modal .rs-cellmenu')`, 'the row menu from an open cell');
    assert.equal(await page.eval(`document.querySelectorAll('#modal .rs-editor').length`), 0);
    await page.key('Escape', 'Escape', 27);
    await click(page, await m.cell(row, 's-host'));
    await page.key('d', 'KeyD', 68, 2);
    await page.settle(80);
    assert.equal((await m.ids()).length, count + 1, 'Ctrl+D duplicates');
  } finally {
    await page.close();
  }
});

test('NAT rules: the interface list on one click; a picked s-host or d-host fills the empty address beside it', { skip, timeout: 120000 }, async () => {
  const page = await openPage(url, { width: 1440, height: 900 });
  try {
    await page.eval(`localStorage.clear(), sessionStorage.clear(), netatlas.loadExampleNamed('edge-router.yaml'), true`);
    await page.settle(200);
    const n = await editor(page, 'nat_rules');
    const [snat, dnat] = await n.ids();
    await click(page, await n.cell(snat, 'network-interface'));
    const ifaces = await options(page);
    assert.ok(ifaces.includes('Gi0/3') && !ifaces.includes('ANY') && !ifaces.includes('wan'), ifaces.join(', '));
    await page.key('Escape', 'Escape', 27);
    await page.key('Escape', 'Escape', 27);

    for (const [row, host, address, name, ip, written] of [[snat, 's-host', 'nat-ip', 'pc1', '10.1.10.50', ''], [dnat, 'd-host', 'translation-ip', 'pc1', '10.1.10.50', '10.1.30.10']]) {
      const pick = async () => {
        await click(page, await n.cell(row, host));
        await page.key('F2', 'F2', 113);
        for (const c of name) await page.key(c);
        await waitFor(page, `document.querySelector('#modal [role="listbox"] [role="option"]')`, 'the suggestions');
        await page.click('#modal [role="listbox"] [role="option"]');
        await page.settle(80);
      };
      const before = [await n.text(row, host), await n.text(row, address)];
      assert.equal(before[1], written, address);
      await pick();
      assert.deepEqual([await n.text(row, host), await n.text(row, address)], [name, written || ip]);
      await page.eval(`document.querySelector('#modal [data-rs="undo"]').click(), true`);
      await page.settle(80);
      assert.deepEqual([await n.text(row, host), await n.text(row, address)], before, 'one Undo takes it back');
    }
  } finally {
    await page.close();
  }
});
