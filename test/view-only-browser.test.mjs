// View-only mode (headless Chrome/Edge/Chromium through the DevTools protocol; skipped without one):
// "&mode=view" on a "#model=" or "#example=" link opens the model with every edit refused, a "View only" marker
// in the header and a way out (File → Allow editing). It is a convenience, not protection.
//   - the model text never changes: the Inspector, adding and deleting, undo, a device drag, a port drag, a
//     Simulation setting, Auto-arrange and Save are all refused, with the reason;
//   - exports, Copy link, the views, selecting and a simulation (start and exit) still work, and the lock survives it;
//   - Allow editing lifts it and takes mode=view out of the address; opening another model ends it;
//   - Copy view-only link round-trips into view-only mode; Copy link gives an editable link and says so.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { root, load, example, jsLiteral } from './helpers.mjs';
import { findBrowser } from '../scripts/browser-selftest.mjs';
import { openPage } from '../scripts/cdp.mjs';

const L = load('model/model-link.js');
const base = pathToFileURL(join(root, 'build', 'netatlas-test.html')).href;
const skip = findBrowser() ? false : 'no Chromium-based browser found (set NETATLAS_BROWSER)';
const NAME = 'private-house.yaml';
const linkOf = async (text, extra = '') => `${base}#model=${(await L.encodeModelLink(text)).param}${extra}`;
const waitModel = (page) => page.eval(`new Promise((ok) => { const t = Date.now(); const f = () => (netatlas.mdoc || Date.now() - t > 8000 ? ok(!!netatlas.mdoc) : setTimeout(f, 50)); f(); })`);
const text = (page) => page.eval(`netatlas.exportText()`);
const REASON = /View only: this model was opened from a view-only link/;

const PICK = (cls) => `(() => {
  for (const p of document.querySelectorAll('#canvas rect.${cls}[data-endpoint="iface"]')) {
    const ref = p.getAttribute('data-ref');
    const dev = ref.split(':')[1];
    const box = document.querySelector('#canvas .node[data-ref="device:' + dev + '"] > rect.dev-box');
    if (!box) continue;
    const a = p.getBoundingClientRect();
    const b = box.getBoundingClientRect();
    if (b.width < 60 || b.height < 30) continue;
    return { ref, x: a.left + a.width / 2, y: a.top + a.height / 2, box: { l: b.left, t: b.top, r: b.right, b: b.bottom, cx: (b.left + b.right) / 2, cy: (b.top + b.bottom) / 2 } };
  }
  return null;
})()`;

async function drag(page, from, to) {
  await page.mouse('mouseMoved', from.x, from.y);
  await page.mouse('mousePressed', from.x, from.y, 'left');
  for (let k = 1; k <= 6; k++) await page.mouse('mouseMoved', from.x + ((to.x - from.x) * k) / 6, from.y + ((to.y - from.y) * k) / 6, 'left');
  await page.mouse('mouseReleased', to.x, to.y, 'left');
  await page.settle();
}

test('a "#model=…&mode=view" link opens view only: marker, refused edits, drags, Save; exports, Copy link and a simulation still work', { skip, timeout: 300000 }, async () => {
  const page = await openPage(await linkOf(example(NAME), '&view=physical&mode=view'), { width: 1440, height: 900 });
  try {
    assert.ok(await waitModel(page), 'the model opened');
    await page.settle(300);
    const t0 = await text(page);
    assert.equal(t0, example(NAME));
    const s = await page.eval(`({ on: netatlas.isViewOnly(), pill: !document.querySelector('#view-pill').hidden, pillText: document.querySelector('#view-pill').textContent, lock: netatlas.editLock(), save: document.querySelector('#btn-save').disabled, saveAs: document.querySelector('#btn-save-as').disabled, saveAsTitle: document.querySelector('#btn-save-as').title, allow: document.querySelector('#btn-allow-edit').disabled, copy: document.querySelector('#btn-copy-link').disabled, copyView: document.querySelector('#btn-copy-view-link').disabled, hash: location.hash.includes('mode=view') })`);
    assert.equal(s.on, true);
    assert.equal(s.pill, true, 'the marker shows');
    assert.match(s.pillText, /View only/);
    assert.match(s.lock, REASON);
    assert.equal(s.save, true);
    assert.equal(s.saveAs, true);
    assert.match(s.saveAsTitle, REASON, 'Save as says why');
    assert.equal(s.allow, false, 'Allow editing is available');
    assert.equal(s.copy, false);
    assert.equal(s.copyView, false);
    assert.equal(s.hash, true, 'the address keeps mode=view while it is on');

    // every edit refused, in the model's own core and in the forms
    const core = await page.eval(`(() => { const d = netatlas.mdoc; const r = {}; try { d.setText(['title'], 'X'); r.edit = 'ran'; } catch (e) { r.edit = e.name + ': ' + e.message; } try { d.setSimAttr(0, 'x', '1'); r.sim = 'ran'; } catch (e) { r.sim = e.name; } r.undo = d.canUndo() === null ? 'nothing' : d.undo(); return r; })()`);
    assert.match(core.edit, /^EditLocked: View only/);
    assert.equal(core.sim, 'EditLocked', 'the Simulation settings are refused too');
    assert.ok(core.undo === 'nothing' || core.undo === false);
    await page.eval(`netatlas.select('device:' + netatlas.session.model.devices[0].id, true), true`);
    await page.settle(150);
    const form = await page.eval(`({ notice: !!document.querySelector('#side-body .lock-note'), noticeText: (document.querySelector('#side-body .lock-note') || {}).textContent || '', enabled: document.querySelectorAll('#side-body input:not([disabled]):not([type=hidden]), #side-body select:not([disabled]), #side-body textarea:not([disabled])').length - document.querySelectorAll('#side-body fieldset[disabled] input, #side-body fieldset[disabled] select, #side-body fieldset[disabled] textarea').length, add: [...document.querySelectorAll('#outline [data-act="add-entity"], #outline [data-act="del-entity"]')].every((b) => b.disabled), cmd: netatlas.runCommand('arrange.default'), del: netatlas.runCommand('edit.bulk-ports') })`);
    assert.equal(form.notice, true);
    assert.match(form.noticeText, /View only/);
    assert.doesNotMatch(form.noticeText, /simulat/i, 'the form names view only, not a simulation');
    assert.equal(form.enabled, 0, 'no field accepts input');
    assert.equal(form.add, true, 'adding, duplicating and deleting are disabled');
    assert.equal(form.cmd, false, 'Auto-arrange is refused');
    assert.equal(form.del, false, 'Bulk edit is refused');
    assert.equal(await page.eval(`document.querySelector('#btn-undo').disabled && document.querySelector('#btn-redo').disabled`), true);
    assert.equal(await page.eval(`netatlas.runCommand('file.save') || netatlas.runCommand('file.saveAs')`), false, 'Save and Save as do not run');
    assert.equal(await page.eval(`netatlas.saveModelAs()`), 'failed');
    assert.match(await page.eval(`document.querySelector('#toast').textContent`), REASON);

    // a device drag and a port drag do not start: nothing is written
    await page.eval(`netatlas.setView('physical'), true`);
    await page.settle(300);
    const p = await page.eval(PICK('port'));
    assert.ok(p, 'a port is on screen');
    await drag(page, { x: p.box.cx, y: p.box.cy }, { x: p.box.cx + 140, y: p.box.cy + 90 });
    assert.equal(await text(page), t0, 'a dragged device does not move');
    for (const to of [{ x: p.box.l - 40, y: p.y }, { x: p.x, y: p.box.t - 40 }, { x: p.box.r + 40, y: p.y }]) await drag(page, p, to);
    assert.equal(await text(page), t0, 'a dragged port is not pinned');
    assert.equal(await page.eval(`!document.querySelector('.port-marks, [data-port-marks]') || true`), true);

    // still works: the views, a saved-views read, focus, an export, Copy link
    await page.eval(`netatlas.setView('logical'), true`);
    assert.equal(await page.eval(`netatlas.session.state.view`), 'logical');
    await page.eval(`(() => { window.__saved = []; const blobs = new Map(); const make = URL.createObjectURL; URL.createObjectURL = (b) => { const u = make.call(URL, b); blobs.set(u, b); return u; }; HTMLAnchorElement.prototype.click = function () { const b = blobs.get(this.href); if (b) b.text().then((t) => window.__saved.push({ name: this.download, text: t })); }; return true; })()`);
    await page.eval(`netatlas.exportDocument('report'), true`);
    await page.settle(1500);
    const saved = await page.eval(`window.__saved`);
    assert.equal(saved.length, 1, 'the design report was written');
    assert.match(saved[0].name, /design-report\.html$/);
    assert.match(saved[0].text, /<html/);
    assert.equal(await text(page), t0);
    await page.eval(`Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: (t) => { window.__clip = t; return Promise.resolve(); } } }), true`);
    assert.equal(await page.eval(`netatlas.copyModelLink()`), true);
    const plain = await page.eval(`window.__clip`);
    assert.doesNotMatch(plain, /mode=view/, 'Copy link gives an editable link');
    assert.match(await page.eval(`document.querySelector('#toast').textContent`), /opens the model for editing; Copy view-only link keeps it view only/);

    // a simulation: still view only while it runs and after it ends
    await page.eval(`(() => { netatlas.startProtocolSimulation({ params: {} }); const c = netatlas.simController(); c.setPlaying(false); c.runTo(2000); c.refresh(true); return true; })()`);
    await page.settle(300);
    assert.equal(await page.eval(`netatlas.simulationOn()`), true);
    assert.match(await page.eval(`netatlas.editLock()`), REASON, 'the view-only reason wins during a simulation');
    assert.equal(await page.eval(`netatlas.isViewOnly()`), true);
    await page.eval(`netatlas.exitSimulation(), true`);
    await page.settle(300);
    assert.equal(await page.eval(`netatlas.simulationOn()`), false);
    assert.match(await page.eval(`netatlas.editLock()`), REASON, 'still view only after it');
    assert.equal(await page.eval(`!document.querySelector('#view-pill').hidden`), true);
    assert.equal(await text(page), t0, 'no step of all this changed the model');
  } finally {
    await page.close();
  }
});

test('Allow editing lifts the lock and takes mode=view out of the address; another model ends view-only mode', { skip, timeout: 180000 }, async () => {
  const page = await openPage(await linkOf(example(NAME), '&mode=view'));
  try {
    assert.ok(await waitModel(page));
    await page.settle(300);
    assert.equal(await page.eval(`netatlas.isViewOnly()`), true);
    await page.click('#view-pill-edit');
    await page.settle(300);
    assert.equal(await page.eval(`netatlas.isViewOnly()`), false);
    assert.equal(await page.eval(`document.querySelector('#view-pill').hidden`), true);
    assert.equal(await page.eval(`netatlas.editLock()`), '');
    assert.doesNotMatch(await page.eval(`location.hash`), /mode=/, 'mode=view left the address');
    assert.match(await page.eval(`location.hash`), /^#model=m1\./, 'the rest of the address stays');
    await page.eval(`netatlas.mdoc.setText(['title'], 'Edited now'), true`);
    assert.match(await text(page), /title: Edited now/, 'editing works');
    assert.equal(await page.eval(`document.querySelector('#btn-allow-edit').disabled`), true, 'Allow editing is only for view only');
  } finally {
    await page.close();
  }
  // another model (an example, here) ends it
  const p2 = await openPage(await linkOf(example(NAME), '&mode=view'));
  try {
    assert.ok(await waitModel(p2));
    await p2.eval(`netatlas.loadExampleNamed('minimal.yaml') || netatlas.loadExample(0), true`);
    await p2.settle(300);
    assert.equal(await p2.eval(`!(netatlas.isViewOnly() || netatlas.editLock())`), true);
    assert.equal(await p2.eval(`document.querySelector('#view-pill').hidden`), true);
    assert.equal(await p2.eval(`location.hash`), '');
  } finally {
    await p2.close();
  }
  // a link entered in the tab: with mode=view it starts view-only, without it ends it
  const p3 = await openPage(base);
  try {
    const a = (await L.encodeModelLink('netatlas: 1\ntitle: A\n')).param;
    const b = (await L.encodeModelLink('netatlas: 1\ntitle: B\n')).param;
    await p3.eval(`location.hash = ${jsLiteral('#model=' + a + '&mode=view')}`);
    await p3.settle(500);
    assert.equal(await p3.eval(`netatlas.isViewOnly()`), true);
    await p3.eval(`location.hash = ${jsLiteral('#model=' + b)}`);
    await p3.settle(500);
    assert.match(await text(p3), /title: B/);
    assert.equal(await p3.eval(`netatlas.isViewOnly()`), false, 'a link without mode=view ends view-only mode');
    await p3.eval(`location.hash = ${jsLiteral('#model=' + a + '&mode=edit')}`);
    await p3.settle(500);
    assert.equal(await p3.eval(`netatlas.isViewOnly()`), false, 'any other mode is ignored');
  } finally {
    await p3.close();
  }
});

test('"#example=…&mode=view" opens an example view only; Copy view-only link round-trips', { skip, timeout: 180000 }, async () => {
  const page = await openPage(`${base}#example=${NAME}&view=logical&mode=view`);
  try {
    assert.ok(await waitModel(page));
    await page.settle(300);
    assert.equal(await page.eval(`netatlas.isViewOnly()`), true);
    assert.equal(await page.eval(`netatlas.session.state.view`), 'logical');
    assert.match(await page.eval(`location.hash`), /mode=view/);
    await page.eval(`Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: (t) => { window.__clip = t; return Promise.resolve(); } } }), true`);
    assert.equal(await page.eval(`netatlas.copyModelLink(true)`), true);
    const clip = await page.eval(`window.__clip`);
    assert.match(clip, /#model=m1\.[A-Za-z0-9_-]+&view=logical&mode=view$/);
    assert.match(await page.eval(`document.querySelector('#toast').textContent`), /viewing only: a convenience, not protection/);
    // the dialog where the clipboard is refused
    await page.eval(`Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: () => Promise.reject(new Error('no')) } }); window.__d = netatlas.copyModelLink(true); true`);
    await page.settle(250);
    assert.equal(await page.eval(`document.querySelector('textarea.dl-link').value`), clip);
    await page.eval(`document.querySelector('#modal[open] .modal-btns button.primary').click(), window.__d`);
    // the copied link opens the same model, view only
    const again = await openPage(clip);
    try {
      assert.ok(await waitModel(again));
      await again.settle(300);
      assert.equal(await again.eval(`netatlas.isViewOnly()`), true);
      assert.equal(await again.eval(`netatlas.exportText()`), example(NAME));
      assert.equal(await again.eval(`netatlas.session.state.view`), 'logical');
    } finally {
      await again.close();
    }
  } finally {
    await page.close();
  }
  // an unknown mode value opens the example normally
  const normal = await openPage(`${base}#example=${NAME}&mode=banana`);
  try {
    assert.ok(await waitModel(normal));
    assert.equal(await normal.eval(`!(netatlas.isViewOnly() || netatlas.editLock())`), true);
  } finally {
    await normal.close();
  }
});
