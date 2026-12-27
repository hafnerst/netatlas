// First use and accessibility in the real page (quality review S4, S5, S12, S16, S19-S22), with real keys: the focus
// never falls to the page's body at the main steps, a bad address is tied to its input and said once, Esc does not
// throw a simulation away at the first press, and repeated buttons and small targets can be told apart and hit.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { join, dirname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { findBrowser } from '../scripts/browser-selftest.mjs';
import { openPage } from '../scripts/cdp.mjs';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const url = pathToFileURL(join(root, 'build', 'netatlas-test.html')).href;
const skip = findBrowser() ? false : 'no Chrome, Edge or Chromium found';
let page;
const focus = () => page.eval(`(() => { const a = document.activeElement; return a === document.body ? 'BODY' : a.id || a.getAttribute('data-act') || a.tagName; })()`);
const esc = () => page.key('Escape', 'Escape', 27);
const enter = () => page.key('Enter', 'Enter', 13);

before(async () => {
  if (!skip) page = await openPage(url, { width: 1440, height: 900 });
});
after(async () => {
  if (page) await page.close();
});

test('the focus goes on after New model, Close, Load, a file that can’t be opened and Back', { skip }, async () => {
  await page.eval(`document.getElementById('new-empty').focus(), true`);
  await enter();
  assert.equal(await focus(), 'ec-add', 'New model: + Add device');
  await page.eval(`netatlas.closeModel(), true`);
  await page.settle();
  assert.equal(await focus(), 'new-empty', 'Close model: the start screen');
  await page.eval(`(() => { const s = document.getElementById('start-example'); s.focus(); s.value = '4'; s.dispatchEvent(new Event('change')); return true; })()`);
  await enter();
  assert.equal(await focus(), 'canvas', 'an example: the diagram');
  assert.equal(await page.eval(`netatlas.mdoc.fileName`), 'private-house.yaml');
  await page.eval(`netatlas.closeModel(), netatlas.loadText('a: [', 'broken.yaml'), true`);
  await page.settle();
  assert.equal(await focus(), 'errors-title');
  assert.match(await page.eval(`document.activeElement.textContent`), /Could not open broken\.yaml/);
  await page.eval(`document.querySelector('[data-act-top="start"]').focus(), true`);
  await enter();
  assert.equal(await focus(), 'new-empty');
  // a control that is still there keeps the focus
  await page.eval(`netatlas.loadExampleNamed('private-house.yaml'), document.getElementById('find-btn').focus(), netatlas.loadExampleNamed('edge-router.yaml'), true`);
  await page.settle();
  assert.equal(await focus(), 'find-btn');
});

test('Esc in the connect bar puts the focus back where C was pressed', { skip }, async () => {
  await page.eval(`(() => { netatlas.loadExampleNamed('edge-router.yaml'); netatlas.setView('physical'); const b = document.querySelector('#outline [data-section="device"] .ol-item'); b.click(); document.querySelector('#outline [data-section="device"] .ol-item').focus(); return true; })()`);
  await page.settle(100);
  const from = await page.eval(`document.activeElement.textContent`);
  await page.key('c', 'KeyC', 67);
  assert.equal(await focus(), 'connect-pick');
  await esc();
  assert.equal(await page.eval(`document.getElementById('connect-bar').hidden`), true);
  assert.equal(await page.eval(`document.activeElement.textContent`), from);
});

test('a bad address: its message describes its own input, only that input, and is said once', { skip }, async () => {
  await page.eval(`netatlas.loadText('netatlas: 1\\ndevices:\\n  - {id: r1, type: router, interfaces: [{id: e0, ip: [10.0.0.1/24, 10.0.1.1/24]}]}\\n', 't.yaml'), netatlas.select('iface:r1:e0'), netatlas.showTab('edit'), true`);
  await page.settle(120);
  const rows = `[...document.querySelectorAll('#side-body input[data-t="list-item"]')].filter((i) => /"ip"/.test(i.getAttribute('data-p')))`;
  await page.eval(`(() => { const i = ${rows}[1]; i.closest('details').open = true; i.focus(); i.select(); return true; })()`);
  await page.type('10.0.1.999/24');
  await enter();
  await page.settle(120);
  const at = await page.eval(`${rows}.map((i) => [i.value, (i.getAttribute('aria-describedby') || '').split(' ').filter(Boolean).map((x) => document.getElementById(x).textContent).join('|')])`);
  assert.equal(at.length, 2);
  assert.equal(at[0][1], '', 'the good address has no message');
  assert.match(at[1][1], /10\.0\.1\.999.*not a valid/);
  const said = await page.eval(`document.getElementById('status-live').textContent`);
  assert.match(said, /^New problem: .*10\.0\.1\.999/);
  // another edit does not repeat it, and repairing it says nothing of it
  await page.eval(`document.getElementById('status-live').textContent = '', netatlas.mdoc.setText(['title'], 'x'), netatlas.setView('physical'), true`);
  await page.settle();
  assert.equal(await page.eval(`document.getElementById('status-live').textContent`), '');
});

test('a simulation: the first Esc pauses and says so, the second exits; anything in between starts over', { skip }, async () => {
  await page.eval(`netatlas.loadExampleNamed('protocol-simulation.yaml'), netatlas.setView('physical'), netatlas.startProtocolSimulation(), document.getElementById('canvas').focus(), true`);
  await page.settle(150);
  const st = () => page.eval(`[netatlas.simulationOn(), netatlas.simController() ? netatlas.simController().playing : null, document.getElementById('toast').hidden ? '' : document.getElementById('toast').textContent]`);
  assert.equal((await st())[1], true);
  await esc();
  const one = await st();
  assert.deepEqual(one.slice(0, 2), [true, false]);
  assert.match(one[2], /^Paused\. Press Esc again to exit the simulation/);
  await page.key('ArrowLeft', 'ArrowLeft', 37);
  await esc();
  assert.equal((await st())[0], true, 'an arrow key in between: a first Esc again');
  await esc();
  assert.equal((await st())[0], false);
});

test('names: the page has one h1 with the model’s title, the diagram says what it shows, repeated buttons differ', { skip }, async () => {
  await page.eval(`netatlas.loadExampleNamed('private-house.yaml'), netatlas.setView('physical'), true`);
  await page.settle(100);
  const h1 = `[...document.querySelectorAll('h1')].filter((h) => h.getClientRects().length).map((h) => h.textContent)`;
  assert.deepEqual(await page.eval(h1), [await page.eval(`netatlas.mdoc.result.model.title`)]);
  const m = await page.eval(`(({ devices, links, relations }) => [devices.length, links.length, relations.length])(netatlas.mdoc.result.model)`);
  const name = `document.getElementById('canvas').getAttribute('aria-label')`;
  assert.equal(await page.eval(name), `Network diagram, physical view: ${m[0]} devices, ${m[1]} cables. The Objects list holds the same objects.`);
  await page.eval(`netatlas.setView('logical'), true`);
  assert.equal(await page.eval(name), `Network diagram, logical view: ${m[0]} devices, ${m[2]} relations. The Objects list holds the same objects.`);
  assert.equal(await page.eval(`/The Objects list/.test(netatlas.exportSvg())`), false, 'the exported picture carries no name of the page');
  const add = await page.eval(`[...document.querySelectorAll('#outline [data-act="add-entity"]')].map((b) => b.getAttribute('aria-label'))`);
  assert.ok(add.length >= 5 && new Set(add).size === add.length && add.includes('Add device'), add.join());
  // every × of a device's form says what it removes
  await page.eval(`netatlas.setView('physical'), netatlas.loadExampleNamed('edge-router.yaml'), netatlas.select('device:' + netatlas.mdoc.result.model.devices.find((d) => d.interfaces.length > 2).id), netatlas.showTab('edit'), true`);
  await page.settle(100);
  const del = await page.eval(`[...document.querySelectorAll('#side-body [data-act="del-iface"]')].map((b) => b.getAttribute('aria-label'))`);
  assert.ok(del.length > 2 && new Set(del).size === del.length && del.every((x) => /^Delete interface \S/.test(x)), del.join());
  assert.equal(await page.eval(`[...document.querySelectorAll('#side-body button')].filter((b) => b.textContent.trim() === '×' && !b.getAttribute('aria-label')).length`), 0);
  await page.eval(`netatlas.closeModel(), true`);
  assert.deepEqual(await page.eval(h1), ['NetAtlas'], 'the start screen has its own');
});

test('small controls take the pointer in 24 x 24 px, and the field under a hint keeps its own area', { skip }, async () => {
  await page.eval(`netatlas.loadExampleNamed('edge-router.yaml'), netatlas.select('device:' + netatlas.mdoc.result.model.devices[0].id), netatlas.showTab('edit'), true`);
  await page.settle(100);
  const area = (sel) => page.call((sel) => {
    const out = [];
    for (const b of document.querySelectorAll(sel)) {
      const r = b.getBoundingClientRect();
      const cx = r.left + r.width / 2, cy = r.top + r.height / 2;
      const hit = (x, y) => { const e = document.elementFromPoint(x, y); return !!e && (e === b || b.contains(e)); };
      if (!r.width || !hit(cx, cy)) continue;
      let h = 0, w = 0;
      for (let y = cy - 16; y <= cy + 16; y += 0.5) if (hit(cx, y)) h += 0.5;
      for (let x = cx - 30; x <= cx + 30; x += 0.5) if (hit(x, cy)) w += 0.5;
      out.push([w, h]);
    }
    return out;
  }, sel);
  for (const sel of ['#outline .ol-head > .mini', '#side-body .hint-tog', '#side-body .cat-info']) {
    const a = await area(sel);
    assert.ok(a.length > 0, sel);
    assert.ok(a.every(([w, h]) => w >= 23.5 && h >= 23.5), `${sel}: ${JSON.stringify(a)}`);
  }
  const under = await page.eval(`[...document.querySelectorAll('#side-body .field > .hint-tog')].filter((t) => t.getClientRects().length).map((t) => { const c = t.parentElement.querySelector(':scope > input, :scope > select'); if (!c || !c.getClientRects().length) return true; const r = c.getBoundingClientRect(); if (r.bottom > innerHeight || r.top < 60) return true; const e = document.elementFromPoint(r.right - 8, r.top + 1); return e !== t; })`);
  assert.ok(under.length > 2 && under.every(Boolean), JSON.stringify(under));
  await page.eval(`netatlas.openAnalyze(), true`);
  await page.settle(150);
  const chips = await area('.onoff-chip');
  assert.ok(chips.length >= 3 && chips.every(([w, h]) => w >= 23.5 && h >= 23.5), JSON.stringify(chips));
});
