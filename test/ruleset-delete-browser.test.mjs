// Deleting rules in the ruleset grids with real clicks and keys (headless Chrome through the DevTools protocol; skipped
// without one): several rows go at once, every delete of rows asks first in a pop-up of the editor that names them, Cancel
// and Esc change nothing, a confirmed delete is one undo step, and Delete in an open cell still edits its text.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { root, jsLiteral } from './helpers.mjs';
import { findBrowser } from '../scripts/browser-selftest.mjs';
import { openPage } from '../scripts/cdp.mjs';

const url = pathToFileURL(join(root, 'build', 'netatlas-test.html')).href;
const skip = findBrowser() ? false : 'no Chromium-based browser found (set NETATLAS_BROWSER)';
const CTRL = 2;
const SHIFT = 8;

async function waitFor(page, expr, what) {
  for (let i = 0; i < 100; i++) {
    if (await page.eval(`!!(${expr})`)) return;
    await page.settle(40);
  }
  assert.fail('timed out: ' + what);
}

async function open(page, kind) {
  await page.eval(`localStorage.clear(), sessionStorage.clear(), netatlas.loadExampleNamed('edge-router.yaml'), true`);
  await page.settle(200);
  assert.ok((await page.eval(`netatlas.exportText()`)).includes('filter_groups:'), 'the model opened');
  await page.eval(`void netatlas.openRulesetEditor(${jsLiteral(kind)}, 'edge1'), true`);
  await waitFor(page, `document.querySelector('#modal[open] .rs-grid .rs-row')`, 'the editor');
}

const ids = (page) => page.eval(`[...document.querySelectorAll('#modal .rs-grid .rs-row')].map((r) => r.dataset.id)`);
const selected = (page) => page.eval(`[...document.querySelectorAll('#modal .rs-grid .rs-row.rs-sel')].map((r) => r.dataset.id)`);
const popup = (page) => page.eval(`(() => { const p = document.querySelector('#modal .rs-confirm'); return p ? { title: p.querySelector('h3').textContent, rows: p.querySelector('p').textContent, focus: document.activeElement.textContent, dialogs: document.querySelectorAll('dialog[open]').length } : null; })()`);
const footer = (page) => page.eval(`document.querySelector('#modal .rs-draft').textContent`);
const at = async (page, selector) => {
  const r = await page.rect(selector);
  assert.ok(r && r.w > 0, 'shown: ' + selector);
  return { x: r.x + r.w / 2, y: r.y + r.h / 2 };
};
const press = async (page, selector, modifiers = 0, button = 'left') => {
  const p = await at(page, selector);
  await page.mouse('mouseMoved', p.x, p.y);
  await page.mouse('mousePressed', p.x, p.y, button, modifiers);
  await page.mouse('mouseReleased', p.x, p.y, button, modifiers);
  await page.settle(80);
};
const num = (id) => `#modal .rs-row[data-id="${id}"] .rs-num`;
const btn = (name) => `#modal [data-rs="${name}"]`;
const del = (page, modifiers = 0) => page.key('Delete', 'Delete', 46, modifiers).then(() => page.settle(80));
const esc = (page) => page.key('Escape', 'Escape', 27).then(() => page.settle(80));
const undo = (page) => page.key('z', 'KeyZ', 90, CTRL).then(() => page.settle(80));

test('several rows are selected and deleted at once, after a question that names them', { skip, timeout: 180000 }, async () => {
  const page = await openPage(url, { width: 1440, height: 900 });
  try {
    await open(page, 'communication_matrix');
    const all = await ids(page);
    assert.ok(all.length >= 6, `${all.length} rows`);
    const three = all.slice(0, 3);
    await press(page, num(all[0]));
    await press(page, num(all[2]), SHIFT);
    assert.deepEqual(await selected(page), three, 'Shift+click selects the range');

    // Delete asks; the rows stand until it is answered; Esc and Cancel change nothing
    await del(page);
    let q = await popup(page);
    assert.equal(q.title, 'Delete 3 rules?');
    assert.equal(q.rows, three.join(', '));
    assert.equal(q.focus, 'Cancel', 'Cancel has the focus');
    assert.equal(q.dialogs, 1, 'a part of the one dialog');
    assert.deepEqual(await ids(page), all);
    await undo(page);
    assert.ok(await popup(page), 'Ctrl+Z does nothing while the question is open');
    await esc(page);
    assert.equal(await popup(page), null);
    assert.deepEqual(await ids(page), all);
    assert.deepEqual(await selected(page), three);
    assert.equal(await footer(page), 'No changes yet');
    await del(page);
    await press(page, btn('confirm-cancel'));
    assert.equal(await popup(page), null);
    assert.deepEqual(await ids(page), all);
    await del(page);
    await page.key('Enter', 'Enter', 13);
    await page.settle(80);
    assert.equal(await popup(page), null, 'Enter is Cancel’s');
    assert.deepEqual(await ids(page), all);

    // confirmed: gone at once, one undo step
    await del(page);
    await press(page, btn('confirm-delete'));
    assert.deepEqual(await ids(page), all.slice(3));
    assert.equal(await footer(page), 'Draft: 3 edits');
    assert.equal(await page.eval(`document.activeElement.classList.contains('rs-cell')`), true, 'the focus is in the table');
    await undo(page);
    assert.deepEqual(await ids(page), all);
    assert.equal(await footer(page), 'No changes yet');

    // the toolbar's Delete…, Ctrl+click and Shift+arrows
    await press(page, num(all[1]));
    await press(page, num(all[3]), CTRL);
    await press(page, btn('delete'));
    q = await popup(page);
    assert.equal(q.title, 'Delete 2 rules?');
    assert.equal(q.rows, `${all[1]}, ${all[3]}`);
    await esc(page);
    await press(page, num(all[1]));
    await page.key('ArrowDown', 'ArrowDown', 40, SHIFT);
    await page.settle(80);
    await del(page);
    assert.equal((await popup(page)).rows, `${all[1]}, ${all[2]}`);
    await esc(page);

    // a right-click on one of the selected rows means them all; on another row only that one
    await press(page, num(all[0]));
    await press(page, num(all[2]), SHIFT);
    await press(page, num(all[1]), 0, 'right');
    const item = '#modal .rs-cellmenu button.danger';
    assert.equal(await page.eval(`document.querySelector(${jsLiteral(item)}).textContent`), 'Delete 3 rules…');
    await press(page, item);
    assert.equal((await popup(page)).title, 'Delete 3 rules?');
    await esc(page);
    await press(page, num(all[4]), 0, 'right');
    assert.equal(await page.eval(`document.querySelector(${jsLiteral(item)}).textContent`), 'Delete the row…');
    await press(page, item);
    q = await popup(page);
    assert.equal(q.title, 'Delete 1 rule?');
    assert.equal(q.rows, all[4]);
    await esc(page);

    // the row strip's Delete on a selected row asks about the whole selection
    await press(page, num(all[0]));
    await press(page, num(all[2]), SHIFT);
    await page.hover(num(all[1]));
    await press(page, `#modal .rs-row[data-id="${all[1]}"] .rs-act[data-a="delete"]`);
    assert.equal((await popup(page)).title, 'Delete 3 rules?');
    await esc(page);

    // a long list is bounded
    await press(page, num(all[0]));
    await page.key('a', 'KeyA', 65, CTRL);
    await page.settle(80);
    await del(page);
    q = await popup(page);
    assert.match(q.rows, new RegExp(`^${all.slice(0, 8).join(', ')}${all.length > 8 ? ` and ${all.length - 8} more` : ''}$`));
    await esc(page);

    // confirmed and applied: the model has lost the rows, and one Undo of the app brings them back
    const before = await page.eval(`netatlas.exportText()`);
    await press(page, num(all[0]));
    await press(page, num(all[2]), SHIFT);
    await del(page);
    await press(page, btn('confirm-delete'));
    assert.equal(await page.eval(`netatlas.exportText()`), before, 'the draft only');
    await press(page, btn('apply'));
    await waitFor(page, `!document.querySelector('#modal[open]')`, 'the editor closed');
    const after = await page.eval(`netatlas.exportText()`);
    for (const id of three) assert.ok(!new RegExp(`id: ${id}\\b`).test(after), `${id} is gone`);
    await undo(page);
    assert.equal(await page.eval(`netatlas.exportText()`), before);
  } finally {
    await page.close();
  }
});

test('Delete in an open cell edits its text, without a selection it empties the cell, Ctrl+Delete takes the active row', { skip, timeout: 120000 }, async () => {
  const page = await openPage(url, { width: 1440, height: 900 });
  try {
    await open(page, 'communication_matrix');
    const all = await ids(page);
    const cell = `#modal .rs-row[data-id="${all[0]}"] .rs-cell[data-c="1"]`;
    const text = () => page.eval(`(() => { const n = document.querySelector(${jsLiteral(cell)}).firstChild; return n && n.nodeType === 3 ? n.data : ''; })()`);
    const host = await text();
    assert.ok(host);
    await press(page, num(all[0]));
    await press(page, cell); // a host cell opens on one click
    await waitFor(page, `document.querySelector('#modal .rs-editor .rs-field')`, 'the open cell');
    await page.eval(`document.activeElement.setSelectionRange(0, 0), true`);
    await del(page);
    assert.equal(await popup(page), null, 'no question for text');
    assert.equal(await page.eval(`document.querySelector('#modal .rs-editor .rs-field').value`), host.slice(1));
    await esc(page);
    await esc(page);
    assert.equal(await text(), host);

    // no row selected: Delete empties the cell
    await press(page, btn('clearsel'));
    await page.eval(`document.querySelector(${jsLiteral(cell)}).focus(), true`);
    await del(page);
    assert.equal(await popup(page), null);
    assert.equal(await text(), '');
    await undo(page);
    assert.equal(await text(), host);

    // Ctrl+Delete with nothing selected asks about the active row
    await del(page, CTRL);
    assert.equal((await popup(page)).rows, all[0]);
    await press(page, btn('confirm-delete'));
    assert.deepEqual(await ids(page), all.slice(1));
  } finally {
    await page.close();
  }
});

for (const [W, H] of [[1440, 900], [620, 700]]) {
  test(`NAT rules delete the same way, and the question can be clicked (${W} px)`, { skip, timeout: 120000 }, async () => {
    const page = await openPage(url, { width: W, height: H });
    try {
      await open(page, 'nat_rules');
      const all = await ids(page);
      assert.ok(all.length >= 2, `${all.length} rows`);
      await press(page, num(all[0]));
      await press(page, num(all[1]), SHIFT);
      await del(page);
      assert.equal((await popup(page)).title, 'Delete 2 rules?');
      for (const name of ['confirm-cancel', 'confirm-delete']) {
        const p = await at(page, btn(name));
        assert.equal(await page.eval(`document.elementFromPoint(${p.x}, ${p.y}).dataset.rs`), name, `${name} is in front`);
      }
      await press(page, btn('confirm-delete'));
      assert.deepEqual(await ids(page), all.slice(2));
      await press(page, btn('undo'));
      assert.deepEqual(await ids(page), all);
    } finally {
      await page.close();
    }
  });
}
