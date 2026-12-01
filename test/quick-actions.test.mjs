// The quick actions of the object list (Duplicate, Delete on a row) with real
// input in a headless Chrome/Edge/Chromium: pointer hover, keyboard focus and
// touch, which the in-page self-test cannot produce (:hover, :focus-visible,
// hover: none). What the actions do is checked there as well, against the
// Edit tab. Skipped when no Chromium-based browser is installed.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { root } from './helpers.mjs';
import { findBrowser } from '../scripts/browser-selftest.mjs';
import { openPage } from '../scripts/cdp.mjs';

const url = pathToFileURL(join(root, 'build', 'netatlas-test.html')).href;
const skip = findBrowser() ? false : 'no Chromium-based browser found (set NETATLAS_BROWSER)';
const row = (ref) => `#outline-body .ol-item[data-ref="${ref}"]`;
/** the rows whose quick actions are shown, by the ref of their entry */
const SHOWN = `[...document.querySelectorAll('#outline-body .ol-row')].filter((r) => getComputedStyle(r.querySelector('.ol-quick')).display !== 'none').map((r) => r.querySelector('.ol-item').getAttribute('data-ref'))`;
const STATE = `({ sel: netatlas.session.state.selected, devices: netatlas.mdoc.entities('device').map((e) => e.id).join(','), dirty: netatlas.mdoc.dirty, dialog: document.getElementById('modal').open, focus: document.activeElement.getAttribute('data-ref') || document.activeElement.getAttribute('aria-label') || document.activeElement.id })`;

async function start(opts) {
  const page = await openPage(url, opts);
  await page.eval(`netatlas.loadExample(0), netatlas.setView('physical'), true`);
  await page.settle(150);
  return page;
}

test('pointer: only the row under the pointer shows Duplicate and Delete; they act without selecting their row', { skip, timeout: 120000 }, async () => {
  const page = await start({ width: 1440, height: 900 });
  try {
    assert.equal(await page.eval(`matchMedia('(hover: hover)').matches`), true);
    await page.click(row('device:hq-rtr1'));
    assert.equal((await page.eval(STATE)).sel, 'device:hq-rtr1');
    // nothing hovered (the pointer on the diagram): no row shows them, not even the selected one
    await page.mouse('mouseMoved', 700, 600);
    await page.settle();
    assert.deepEqual(await page.eval(SHOWN), []);
    // moving from row to row: always exactly the row under the pointer
    for (const ref of ['device:hq-fw', 'device:hq-core1', 'device:hq-rtr1', 'device:isp1-pe']) {
      await page.hover(row(ref));
      assert.deepEqual(await page.eval(SHOWN), [ref], ref);
    }
    // the shown buttons sit inside the row, beside the entry, and the entry's label stays readable
    const geo = await page.eval(`(() => { const r = document.querySelector('${row('device:isp1-pe')}').closest('.ol-row'); const b = r.querySelector('.ol-quick').getBoundingClientRect(); const rr = r.getBoundingClientRect(); const l = r.querySelector('.ol-label'); return { inside: b.left >= rr.left && b.right <= rr.right + 0.5 && b.top >= rr.top - 0.5 && b.bottom <= rr.bottom + 0.5, label: l.getBoundingClientRect().width, full: l.scrollWidth <= l.clientWidth, btns: b.width }; })()`);
    assert.ok(geo.inside && geo.label > 100 && geo.full && geo.btns < 70, JSON.stringify(geo));
    // a click on Duplicate of another row: the copy is added and selected, the row's own entry is never selected
    await page.hover(row('device:hq-fw'));
    await page.click(`${row('device:hq-fw')} ~ .ol-quick [data-act="dup-entity"]`);
    let s = await page.eval(STATE);
    assert.equal(s.sel, 'device:hq-fw2');
    assert.match(s.devices, /hq-fw,hq-fw2,/);
    assert.equal(s.dirty, true);
    // undo and redo from the keyboard
    await page.key('z', 'KeyZ', 90, 2);
    assert.doesNotMatch((await page.eval(STATE)).devices, /hq-fw2/);
    await page.key('y', 'KeyY', 89, 2);
    assert.match((await page.eval(STATE)).devices, /hq-fw2/);
    // Delete on another row asks first; Cancel keeps the model and the selection
    await page.click(row('device:hq-rtr1'));
    await page.hover(row('device:hq-rtr2'));
    await page.click(`${row('device:hq-rtr2')} ~ .ol-quick [data-act="del-entity"]`);
    s = await page.eval(STATE);
    assert.equal(s.dialog, true);
    assert.equal(await page.eval(`document.getElementById('modal-title').textContent`), 'Delete device “hq-rtr2”?');
    await page.click('#modal [data-value="cancel"]');
    s = await page.eval(STATE);
    assert.equal(s.sel, 'device:hq-rtr1');
    assert.match(s.devices, /hq-rtr2/);
    // … and Delete deletes it
    await page.hover(row('device:hq-rtr2'));
    await page.click(`${row('device:hq-rtr2')} ~ .ol-quick [data-act="del-entity"]`);
    await page.click('#modal [data-value="delete"]');
    s = await page.eval(STATE);
    assert.doesNotMatch(s.devices, /hq-rtr2/);
    assert.equal(s.sel, null);
  } finally {
    await page.close();
  }
});

test('keyboard: one Tab stop per section of the object list, the arrows move between its rows, which show their quick actions; Shift+F10, Delete and Ctrl+D act; the focus stays in the list', { skip, timeout: 120000 }, async () => {
  const page = await start({ width: 1440, height: 900 });
  try {
    const FOCUS = `(() => { const a = document.activeElement; const r = a.closest('.ol-row'); const sec = a.closest('[data-section]'); return { act: a.getAttribute('data-act'), label: a.getAttribute('aria-label'), sec: sec ? sec.getAttribute('data-section') : null, row: r ? r.querySelector('.ol-item').getAttribute('data-ref') : null }; })()`;
    // each section: its heading and its rows are one Tab stop (the quick actions none), its "+ Add" another
    const stops = await page.eval(`[...document.querySelectorAll('#outline-body [data-section]')].map((s) => [s.getAttribute('data-section'), [...s.querySelectorAll('.ol-toggle, .ol-item')].filter((e) => e.tabIndex === 0).length, s.querySelectorAll('.ol-quick button[tabindex="-1"]').length === s.querySelectorAll('.ol-quick button').length, s.querySelector('.ol-list').getAttribute('role'), !!document.getElementById(s.querySelector('.ol-list').getAttribute('aria-describedby'))])`);
    assert.ok(stops.length >= 5, JSON.stringify(stops));
    for (const [sec, n, quickOut, role, described] of stops) assert.deepEqual([n, quickOut, role, described], [1, true, 'group', true], sec);
    // Tab from Collapse all: the Devices heading, its "+ Add", then the next section — not 15 devices × 3 stops
    await page.eval(`document.querySelector('#outline-body [data-act="fold-all"]').focus(), true`);
    const seen = [];
    for (let i = 0; i < 6; i++) {
      await page.key('Tab', 'Tab', 9);
      const f = await page.eval(FOCUS);
      seen.push(`${f.sec}:${f.act}`);
    }
    assert.deepEqual(seen.slice(0, 4), ['device:fold', 'device:add-entity', 'link:fold', 'link:add-entity'], seen.join(' '));
    // into the device rows: Down from the heading; the focused row (and only it) shows its quick actions
    await page.eval(`document.querySelector('#outline-body [data-section="device"] .ol-toggle').focus(), true`);
    await page.key('ArrowDown', 'ArrowDown', 40);
    let focus = await page.eval(FOCUS);
    const first = focus.row;
    assert.ok(first && focus.act === 'select', JSON.stringify(focus));
    assert.deepEqual(await page.eval(SHOWN), [first]);
    for (let i = 0; i < 20 && focus.row !== 'device:hq-fw'; i++) {
      await page.key('ArrowDown', 'ArrowDown', 40);
      focus = await page.eval(FOCUS);
    }
    assert.equal(focus.row, 'device:hq-fw');
    assert.deepEqual(await page.eval(SHOWN), ['device:hq-fw']);
    // the arrows moved the Tab stop: Tab out and Shift+Tab back return to this row
    assert.equal(await page.eval(`document.querySelector('${row('device:hq-fw')}').tabIndex`), 0);
    // Home: the heading; End: the last row; Up and Down stay in the section
    await page.key('Home', 'Home', 36);
    assert.equal((await page.eval(FOCUS)).act, 'fold');
    await page.key('End', 'End', 35);
    assert.equal((await page.eval(FOCUS)).sec, 'device');
    await page.eval(`document.querySelector('${row('device:hq-fw')}').focus(), true`);
    // an arrow does not pan the diagram, a letter is still a shortcut (L: the logical view)
    const zoom = await page.eval(`document.getElementById('viewport').getAttribute('transform')`);
    await page.key('ArrowLeft', 'ArrowLeft', 37);
    assert.equal((await page.eval(FOCUS)).act, 'fold', 'Left: back to the heading');
    await page.key('ArrowRight', 'ArrowRight', 39);
    assert.equal(await page.eval(`document.getElementById('viewport').getAttribute('transform')`), zoom, 'the diagram did not move');
    await page.eval(`document.querySelector('${row('device:hq-fw')}').focus(), true`);
    // Shift+F10: its quick actions; Enter on Duplicate duplicates, the copy is selected and ready to fill in: the cursor is in its first field (its ID, the proposed id selected)
    await page.key('F10', 'F10', 121, 8);
    focus = await page.eval(FOCUS);
    assert.equal(focus.label, 'Duplicate device hq-fw', JSON.stringify(focus));
    await page.key('ArrowRight', 'ArrowRight', 39);
    assert.equal((await page.eval(FOCUS)).label, 'Delete device hq-fw', 'Right: the next action');
    await page.key('Escape', 'Escape', 27);
    assert.equal((await page.eval(FOCUS)).row, 'device:hq-fw', 'Esc: back to the row');
    assert.equal((await page.eval(STATE)).sel, null, 'Esc in the actions does not clear anything else');
    await page.key('F10', 'F10', 121, 8);
    await page.key('Enter', 'Enter', 13);
    let s = await page.eval(STATE);
    assert.equal(s.sel, 'device:hq-fw2');
    const field = await page.eval(`(() => { const a = document.activeElement; return { t: a.getAttribute('data-t'), value: a.value, selected: a.value.slice(a.selectionStart, a.selectionEnd), inEdit: !!a.closest('#side-body') }; })()`);
    assert.deepEqual(field, { t: 'id', value: 'hq-fw2', selected: 'hq-fw2', inEdit: true });
    // back in the list: the copy's row, which shows its actions while focused
    await page.eval(`document.querySelector('${row('device:hq-fw2')}').focus(), true`);
    assert.equal((await page.eval(STATE)).focus, 'device:hq-fw2');
    assert.deepEqual(await page.eval(SHOWN), ['device:hq-fw2']);
    // Delete: asks, Esc cancels; the focus returns to the row's Delete button, in the list
    await page.key('Delete', 'Delete', 46);
    assert.equal((await page.eval(STATE)).dialog, true);
    await page.key('Escape', 'Escape', 27);
    s = await page.eval(STATE);
    assert.equal(s.dialog, false);
    assert.match(s.devices, /hq-fw2/);
    assert.equal(s.focus, 'Delete device hq-fw2');
    // the keyboard focus ring is visible on the focused button
    assert.match(await page.eval(`getComputedStyle(document.activeElement).outlineStyle`), /solid/);
    // Ctrl+D on a row duplicates it, as its Duplicate button does
    await page.eval(`document.querySelector('${row('device:hq-fw2')}').focus(), true`);
    await page.key('d', 'KeyD', 68, 2);
    s = await page.eval(STATE);
    assert.equal(s.sel, 'device:hq-fw3');
    assert.match(s.devices, /hq-fw3/);
    // Delete with the confirmation: the device goes, the focus stays in the device list
    await page.eval(`document.querySelector('${row('device:hq-fw3')}').focus(), true`);
    await page.key('Delete', 'Delete', 46);
    await page.click('#modal [data-value="delete"]');
    await page.settle(100);
    s = await page.eval(STATE);
    assert.doesNotMatch(s.devices, /hq-fw3/);
    assert.equal((await page.eval(FOCUS)).sec, 'device', JSON.stringify(await page.eval(FOCUS)));
  } finally {
    await page.close();
  }
});

test('touch: no hover, so tapping a row selects it and shows its quick actions; Delete still asks first', { skip, timeout: 120000 }, async () => {
  const page = await start({ width: 900, height: 700 });
  try {
    await page.cmd('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 5 });
    await page.settle();
    assert.equal(await page.eval(`matchMedia('(hover: none)').matches`), true);
    assert.deepEqual(await page.eval(SHOWN), []);
    await page.tap(row('device:hq-core2'));
    assert.equal((await page.eval(STATE)).sel, 'device:hq-core2');
    assert.deepEqual(await page.eval(SHOWN), ['device:hq-core2']);
    await page.tap(row('device:hq-acc1'));
    assert.deepEqual(await page.eval(SHOWN), ['device:hq-acc1']);
    await page.tap(`${row('device:hq-acc1')} ~ .ol-quick [data-act="del-entity"]`);
    assert.equal((await page.eval(STATE)).dialog, true);
    await page.tap('#modal [data-value="delete"]');
    const s = await page.eval(STATE);
    assert.doesNotMatch(s.devices, /hq-acc1/);
    assert.equal(s.dialog, false);
  } finally {
    await page.close();
  }
});
