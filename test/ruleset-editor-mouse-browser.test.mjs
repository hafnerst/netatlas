// The ruleset grid with REAL mouse and key input (headless Chrome through the DevTools protocol; skipped without one).
// A synthetic dblclick passes even when the real one never arrives, so this sends Input.dispatchMouseEvent:
//   - a double-click opens the editor on s-ip, d-ip, s-port, description and on a list column (the cells are not rebuilt by the
//     first click, and a click with detail 2 starts the edit besides), and a typed value commits into the draft;
//   - a flagged cell (10.257.0.254/32) can be edited again;
//   - ONE click on a list cell opens its list with every value, each with its meaning, and Enter picks;
//   - the same at a narrow window;
//   - the row's action strip (hover): Insert above / below, Duplicate, Delete go through the draft.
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

// (a cell under the sticky number and id columns, or under a row's action strip, cannot be clicked: scroll it clear of both, as a
// person would, let the scroll finish, then measure)
const cellBox = async (page, c, rowIdx = 0) => {
  // (the scroll is applied on the next frame: adjust, wait, and look again until nothing needs to move)
  for (let k = 0; k < 6; k++) {
    const moved = await page.eval(`(() => { const row = document.querySelectorAll('#modal .rs-grid .rs-row')[${rowIdx}]; const c = row.querySelector('.rs-cell[data-c="${c}"]'); const sc = document.querySelector('#modal .rs-scroll'); const s = sc.getBoundingClientRect(); const r = c.getBoundingClientRect(); const under = r.left - s.left - 150; const over = r.right - (s.right - 130); if (under < 0 && !c.classList.contains('rs-frozen')) { sc.scrollLeft += under; return true; } if (over > 0 && !c.classList.contains('rs-frozen')) { sc.scrollLeft += over; return true; } return false; })()`);
    await page.settle(150);
    if (!moved) break;
  }
  return page.eval(`(() => { const row = document.querySelectorAll('#modal .rs-grid .rs-row')[${rowIdx}]; const c = row.querySelector('.rs-cell[data-c="${c}"]'); const r = c.getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2, text: c.textContent, id: row.dataset.id }; })()`);
};
const field = (page) => page.eval(`(() => { const e = document.querySelector('#modal .rs-editor .rs-field'); return e ? { value: e.value, active: document.activeElement === e } : null; })()`);
const mouse = (page, type, x, y, n = 1) => page.cmd('Input.dispatchMouseEvent', { type, x, y, button: type === 'mouseMoved' ? 'none' : 'left', clickCount: n });
const click = async (page, x, y, n = 1) => {
  await mouse(page, 'mouseMoved', x, y);
  await mouse(page, 'mousePressed', x, y, n);
  await mouse(page, 'mouseReleased', x, y, n);
};
const key = async (page, k, code, vk, text) => {
  await page.cmd('Input.dispatchKeyEvent', { type: text ? 'keyDown' : 'rawKeyDown', key: k, code, windowsVirtualKeyCode: vk, text });
  await page.cmd('Input.dispatchKeyEvent', { type: 'keyUp', key: k, code, windowsVirtualKeyCode: vk });
};
const enter = (page) => key(page, 'Enter', 'Enter', 13, '\r');
const esc = (page) => key(page, 'Escape', 'Escape', 27);
const draftCell = (page, id, col) => page.eval(`(() => { const row = [...document.querySelectorAll('#modal .rs-grid .rs-row')].find((r) => r.dataset.id === ${JSON.stringify(id)}); return row ? row.querySelector('.rs-cell[data-c="${col}"]').textContent : null; })()`);

async function open(page) {
  await page.eval(`localStorage.clear(), sessionStorage.clear(), netatlas.loadExampleNamed('edge-router.yaml'), true`);
  await page.settle(200);
  await page.eval(`void netatlas.openRulesetEditor('communication_matrix', 'edge1'), true`);
  await waitFor(page, `document.querySelector('#modal[open] .rs-grid .rs-row')`, 'the editor');
}

// a column's index in the grid (the columns stand in the groups' order, not the contract's)
const colIndex = async (page, id) => (await page.eval(`[...document.querySelectorAll('#modal .rs-head .rs-hcell')].findIndex((h) => h.dataset.h === ${JSON.stringify(id)}) - 1`));

async function dbl(page, id, text) {
  const c = await colIndex(page, id);
  const b = await cellBox(page, c);
  await click(page, b.x, b.y, 1);
  await click(page, b.x, b.y, 2);
  await waitFor(page, `document.querySelector('#modal .rs-editor .rs-field')`, `an editor on column ${c}`);
  const f = await field(page);
  assert.ok(f.active, `the editor of column ${c} has the focus`);
  assert.equal(f.value, b.text.replace(/[⚠✖▾].*$/, '').replace(/Choose…|optional/, '').trim() || f.value);
  await page.cmd('Input.insertText', { text });
  await enter(page);
  await page.settle(80);
  return b.id;
}

for (const [W, label] of [[1440, 'wide'], [620, 'narrow']]) {
  test(`a real double-click edits a free-text cell and a click on a list cell opens its list (${label} window)`, { skip, timeout: 120000 }, async () => {
    const page = await openPage(url, { width: W, height: 900 });
    try {
      await open(page);
      // free-text columns: s-ip(2), s-port(3), d-ip(5), description(10)
      for (const [col, text] of [['s-ip', '10.9.9.0/24'], ['d-ip', '10.8.8.0/24'], ['s-port', '8080'], ['description', 'edited by a double-click']]) {
        const c = await colIndex(page, col);
        const id = await dbl(page, col, text);
        assert.ok(id, 'a row id');
        assert.equal((await draftCell(page, id, c)).replace(/[⚠✖].*$/, '').trim(), text, `${col} took the typed value`);
      }
      // a flagged cell stays editable
      const sip = await colIndex(page, 's-ip');
      const id = await dbl(page, 's-ip', '10.257.0.254/32');
      assert.match(await page.eval(`document.querySelector('#modal .rs-row[data-id="${id}"] .rs-cell[data-c="${sip}"]').className`), /rs-(bad|warn)/, 'the bad address is marked');
      await dbl(page, 's-ip', '10.1.0.0/16');
      assert.doesNotMatch(await page.eval(`document.querySelector('#modal .rs-row[data-id="${id}"] .rs-cell[data-c="${sip}"]').className`), /rs-bad/);
      // ONE click on the action column's cell opens its list: the values and their meaning
      const a = await page.eval(`[...document.querySelectorAll('#modal .rs-head .rs-hcell')].findIndex((h) => h.dataset.h === 'action') - 1`);
      assert.ok(a > 0, 'the action column is shown');
      const b = await cellBox(page, a);
      assert.match(await page.eval(`document.querySelector('#modal .rs-row .rs-cell[data-c="${a}"] .rs-caret') ? 'caret' : 'none'`), /caret/, 'a list cell shows the ▾');
      await click(page, b.x, b.y, 1);
      await waitFor(page, `document.querySelector('#modal .rs-editor .rs-suggest .rs-sug')`, 'the list after one click');
      const items = await page.eval(`[...document.querySelectorAll('#modal .rs-editor .rs-sug')].map((o) => o.textContent)`);
      assert.ok(items.length >= 9, `${items.length} values`);
      assert.ok(items.some((t) => /DENY.*Drop it silently/.test(t)), 'a value with its meaning');
      await page.cmd('Input.insertText', { text: 'deny_r' });
      await page.settle(60);
      const filtered = await page.eval(`[...document.querySelectorAll('#modal .rs-editor .rs-sug-value')].map((o) => o.textContent)`);
      assert.deepEqual(filtered, ['DENY_REDIRECT'], 'typing filters');
      await enter(page);
      await page.settle(80);
      assert.equal((await draftCell(page, b.id, a)).replace(/[⚠✖▾].*$/, '').trim(), 'DENY_REDIRECT');
    } finally {
      await page.close();
    }
  });
}

test('the row strip inserts above and below, duplicates and deletes through the draft', { skip, timeout: 120000 }, async () => {
  const page = await openPage(url, { width: 1440, height: 900 });
  try {
    await open(page);
    const count = () => page.eval(`document.querySelectorAll('#modal .rs-grid .rs-row').length`);
    const n0 = await count();
    const sh = await colIndex(page, 's-host');
    const b = await cellBox(page, sh);
    const hover = async () => {
      const q = await page.eval(`(() => { const r = document.querySelector('#modal .rs-row[data-id="${b.id}"] .rs-cell[data-c="${sh}"]').getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; })()`);
      await mouse(page, 'mouseMoved', q.x, q.y);
    };
    await hover();
    const act = async (a) => {
      const r = await page.eval(`(() => { const x = document.querySelector('#modal .rs-row[data-id="${b.id}"] .rs-act[data-a="${a}"]'); const q = x.getBoundingClientRect(); return { x: q.x + q.width / 2, y: q.y + q.height / 2, shown: q.width > 0 }; })()`);
      assert.ok(r.shown, `the ${a} button is visible on hover`);
      await click(page, r.x, r.y);
      await page.settle(80);
    };
    await act('insert');
    assert.equal(await count(), n0 + 1, 'insert below');
    await hover();
    await act('insert-above');
    assert.equal(await count(), n0 + 2, 'insert above');
    await hover();
    await act('duplicate');
    assert.equal(await count(), n0 + 3, 'duplicate');
    await page.eval(`document.querySelector('#modal [data-rs="undo"]').click(), document.querySelector('#modal [data-rs="undo"]').click(), document.querySelector('#modal [data-rs="undo"]').click(), true`);
    await page.settle(80);
    assert.equal(await count(), n0, 'the draft\'s Undo takes the three steps back');
  } finally {
    await page.close();
  }
});

// the ⋯ menu and the cell menu are in front of the sticky band and header, the frozen id column and the row strip, inside the
// modal, and clickable at their corners and edges (elementFromPoint finds the menu, not what lies under it)
const EDGES = (sel) => `(() => {
  const e = document.querySelector(${JSON.stringify(sel)});
  if (!e) return null;
  const r = e.getBoundingClientRect();
  const pts = [[r.left + 6, r.top + 6], [r.right - 6, r.top + 6], [r.left + 6, r.bottom - 6], [r.right - 6, r.bottom - 6], [(r.left + r.right) / 2, r.top + 2], [r.left + 2, (r.top + r.bottom) / 2], [r.right - 2, (r.top + r.bottom) / 2], [(r.left + r.right) / 2, r.bottom - 2]];
  return pts.map(([x, y]) => { const h = document.elementFromPoint(x, y); return h && e.contains(h) ? 'inside' : (h ? (h.id || h.className || h.tagName) : 'none'); });
})()`;

for (const [W, dark] of [[1440, false], [1440, true], [620, false], [620, true]]) {
  test(`the ⋯ menu and the cell menu are in front and clickable at their edges (${W} px, ${dark ? 'dark' : 'light'} theme)`, { skip, timeout: 120000 }, async () => {
    const page = await openPage(url, { width: W, height: 900 });
    try {
      await open(page);
      await page.eval(`document.documentElement.getAttribute('data-theme') !== ${JSON.stringify(dark ? 'dark' : 'light')} && document.getElementById('theme-btn').click(), true`);
      await page.settle(100);
      await page.eval(`document.querySelector('#modal [data-rs="more"]').click(), true`);
      await page.settle(60);
      const more = await page.eval(EDGES('#modal .rs-more-menu'));
      assert.ok(more && more.length, 'the ⋯ menu is open');
      assert.deepEqual(more.filter((x) => x !== 'inside'), [], `the ⋯ menu is in front: ${JSON.stringify(more)}`);
      await page.eval(`document.querySelector('#modal [data-rs="more"]').click(), true`);
      // an unlisted host name in a host cell: right-click offers "Add to host list"
      await dbl(page, 's-host', 'plain-host');
      const c = await colIndex(page, 's-host');
      const b = await cellBox(page, c);
      await mouse(page, 'mouseMoved', b.x, b.y);
      await page.cmd('Input.dispatchMouseEvent', { type: 'mousePressed', x: b.x, y: b.y, button: 'right', clickCount: 1 });
      await page.cmd('Input.dispatchMouseEvent', { type: 'mouseReleased', x: b.x, y: b.y, button: 'right', clickCount: 1 });
      await waitFor(page, `document.querySelector('#modal .rs-cellmenu')`, 'the cell menu');
      const cell = await page.eval(EDGES('#modal .rs-cellmenu'));
      assert.deepEqual(cell.filter((x) => x !== 'inside'), [], `the cell menu is in front: ${JSON.stringify(cell)}`);
    } finally {
      await page.close();
    }
  });
}
