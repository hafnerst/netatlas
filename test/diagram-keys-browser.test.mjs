// The diagram by keyboard, with real keys (headless Chrome/Edge/Chromium through the DevTools protocol; skipped
// without one): one tab stop, every object reached, what Enter does in Edit, Analyze and a simulation, the menu key,
// the arrow keys with and without the ring, the ring over a redraw, a view switch, an edit and the far view, and no
// trace of it in an export.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { root, jsLiteral } from './helpers.mjs';
import { findBrowser } from '../scripts/browser-selftest.mjs';
import { openPage } from '../scripts/cdp.mjs';

const url = pathToFileURL(join(root, 'build', 'netatlas-test.html')).href;
const skip = findBrowser() ? false : 'no Chromium-based browser found (set NETATLAS_BROWSER)';
const SHIFT = 8;
const CTRL = 2;
const CODE = { ArrowLeft: 37, ArrowUp: 38, ArrowRight: 39, ArrowDown: 40, Home: 36, End: 35, PageUp: 33, PageDown: 34, Enter: 13, Escape: 27, Tab: 9, F6: 117, F10: 121, Delete: 46 };

let page;
before(async () => {
  if (!skip) page = await openPage(url, { width: 1440, height: 900 });
});
after(async () => {
  if (page) await page.close();
});

const key = (k, mod = 0) => (k === ' ' ? page.key(' ', 'Space', 32, mod) : page.key(k, k, CODE[k], mod));
/** the object the ring is on, what was said, the selection, the zoom, and whether the diagram has the keyboard */
const now = () =>
  page.eval(`(() => { const s = netatlas.session.state; const r = document.getElementById('diagram-cursor'); return { ref: netatlas.keys.ref, ring: !!r && r.getClientRects().length > 0, said: document.getElementById('diagram-live').textContent, selected: s.selected, multi: s.multi.slice(), zoom: { ...netatlas.zoom }, focus: document.activeElement.id }; })()`);
/** a model on screen, the ring on one object (reached with the keys: Home, then Page Down) */
async function open(file, view = 'physical') {
  await page.eval(`localStorage.clear(), netatlas.loadExampleNamed(${jsLiteral(file)}), netatlas.setView(${jsLiteral(view)}), netatlas.select(null), true`);
  await page.settle(100);
  assert.ok(await page.eval(`!!netatlas.session && netatlas.session.model.devices.length > 0`), `${file} opened`);
  await page.eval(`document.getElementById('canvas').focus(), true`);
}
async function ringOn(ref) {
  await key('Home');
  for (let i = 0; i < 400; i++) {
    const at = await page.eval(`netatlas.keys.ref`);
    if (at === ref) return;
    await page.eval(`document.getElementById('canvas').dispatchEvent(new KeyboardEvent('keydown', { key: 'PageDown', bubbles: true, cancelable: true })), true`);
  }
  assert.fail(`${ref} was not reached`);
}

test('one tab stop: Tab and F6 bring the ring, on the selected object or the one in the middle; none without a model', { skip }, async () => {
  await open('private-house.yaml');
  assert.equal(await page.eval(`document.querySelectorAll('#canvas [tabindex]').length`), 0, 'no tab stop inside the diagram');
  assert.equal(await page.eval(`document.getElementById('canvas').tabIndex`), 0);
  assert.equal((await now()).ref, null, 'a focus set by the page brings no ring');
  await key('F6');
  await key('F6', SHIFT);
  let s = await now();
  assert.equal(s.focus, 'canvas');
  assert.ok(s.ref && s.ring && s.said.length > 3, JSON.stringify(s));
  assert.equal(s.selected, null, 'nothing is selected by it');
  await key('Tab');
  assert.notEqual((await now()).focus, 'canvas', 'Tab leaves the diagram at once');
  assert.equal((await now()).ring, false, 'the ring is seen only while the diagram has the keyboard');
  await key('Tab', SHIFT);
  assert.deepEqual([(await now()).focus, (await now()).ref, (await now()).ring], ['canvas', s.ref, true], 'back where it was');
  await key('Escape');
  s = await now();
  assert.deepEqual([s.ref, s.selected], [null, null]);
  // a ring no key has used costs no Esc of its own: the same press clears the selection, as without a ring
  await page.eval(`netatlas.select('device:core'), true`);
  await key('F6');
  await key('F6', SHIFT);
  await key('Escape');
  s = await now();
  assert.deepEqual([s.ref, s.selected], [null, null], 'one Esc');
  await page.eval(`netatlas.select('device:nas'), document.activeElement.blur(), true`);
  await page.eval(`document.getElementById('canvas').focus(), true`);
  await key('F6');
  await key('F6', SHIFT);
  s = await now();
  assert.equal(s.ref, 'device:nas', 'the selected object');
  assert.match(s.said, /selected/);
  await page.eval(`netatlas.closeModel ? netatlas.closeModel() : null, true`);
  await page.settle(100);
  assert.deepEqual(await page.eval(`[!!netatlas.session, document.getElementById('canvas').tabIndex, !!document.getElementById('diagram-cursor')]`), [false, -1, false], 'no model: no empty stop');
});

test('every box, group title, cable, relation and interconnect of the public examples is reached, in both views, and stays in the window', { skip, timeout: 240000 }, async () => {
  const files = readdirSync(join(root, 'examples')).filter((f) => f.endsWith('.yaml'));
  assert.ok(files.length >= 23);
  let seen = 0;
  for (const file of files)
    for (const view of ['physical', 'logical']) {
      await open(file, view);
      const r = await page.eval(`(() => {
        const cv = document.getElementById('canvas'), scene = cv.querySelector('.scene');
        const kinds = /^(device|network|group|link|relation|interconnect|vswitch|cnet):/;
        const want = new Set(Array.from(scene.querySelectorAll('g[data-ref]')).map((e) => e.getAttribute('data-ref')).filter((x) => kinds.test(x)));
        const press = (key) => cv.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true }));
        const got = new Set(), out = [];
        const c = cv.getBoundingClientRect();
        press('Home');
        for (let i = 0; i < 3000 && !got.has(netatlas.keys.ref); i++) {
          got.add(netatlas.keys.ref);
          const ring = document.querySelector('#diagram-cursor .ring').getBoundingClientRect();
          const x = ring.left + ring.width / 2, y = ring.top + ring.height / 2, z = document.getElementById('zoom-level').parentElement.getBoundingClientRect();
          if (x > z.left && x < z.right && y > z.top && y < z.bottom) out.push(netatlas.keys.ref + ' under the zoom buttons');
          if (x < c.left || x > c.right || y < c.top || y > c.bottom) out.push(netatlas.keys.ref);
          press('PageDown');
        }
        const last = netatlas.keys.ref;
        press('End');
        return { want: want.size, missing: Array.from(want).filter((x) => !got.has(x)), out, end: last === netatlas.keys.ref };
      })()`);
      seen += r.want;
      assert.deepEqual([r.missing, r.out, r.end], [[], [], true], `${file} ${view}`);
    }
  assert.ok(seen > 100, `${seen} objects`);
});

test('arrow keys: with the ring to the next object, the view and the model unchanged; without it they pan, or move the selection', { skip }, async () => {
  await open('private-house.yaml');
  const text = await page.eval(`netatlas.exportText()`);
  const start = (await now()).zoom;
  await key('ArrowRight');
  let s = await now();
  assert.deepEqual([s.ref, s.zoom.tx], [null, start.tx - 60], 'no ring: pan as before');
  await ringOn('device:nas');
  const walked = [];
  for (const k of ['ArrowLeft', 'ArrowUp', 'ArrowRight', 'ArrowDown']) {
    const from = (await now()).ref;
    await key(k);
    const to = (await now()).ref;
    if (to !== from) walked.push(to);
  }
  assert.ok(walked.length >= 3, walked.join(' '));
  assert.equal(await page.eval(`netatlas.exportText()`), text, 'nothing moved');
  // Ctrl + an arrow key: the object, not the ring
  await ringOn('device:nas');
  const pos = `netatlas.session.nodeCenters(['device:nas']).get('device:nas')`;
  const p0 = await page.eval(pos);
  await key('ArrowRight', CTRL);
  await key('ArrowDown', CTRL | SHIFT);
  const p1 = await page.eval(pos);
  assert.deepEqual([p1.x - p0.x, p1.y - p0.y], [10, 50]);
  s = await now();
  assert.deepEqual([s.ref, s.selected, s.focus, s.ring], ['device:nas', 'device:nas', 'canvas', true], 'the ring stays on it over the edit');
  // Esc: the ring first, the selection after it; between them the arrow keys move the selection as before
  await key('Escape');
  s = await now();
  assert.deepEqual([s.ref, s.selected], [null, 'device:nas']);
  await key('ArrowLeft');
  assert.equal((await page.eval(pos)).x - p0.x, 0);
  await key('Escape');
  assert.equal((await now()).selected, null);
});

test('Edit: Enter and Space select, with Shift several; the menu key opens the menu of a right-click; Delete asks for the object of the ring', { skip }, async () => {
  await open('private-house.yaml');
  await ringOn('device:nas');
  await key('Enter');
  let s = await now();
  assert.deepEqual([s.selected, s.focus], ['device:nas', 'canvas']);
  assert.match(s.said, /, selected\.$/);
  await ringOn('device:core');
  assert.equal((await now()).selected, 'device:nas', 'moving the ring selects nothing');
  await key(' ', SHIFT);
  assert.deepEqual((await now()).multi.sort(), ['device:core', 'device:nas']);
  await key(' ');
  assert.deepEqual([(await now()).selected, (await now()).multi], ['device:core', []]);
  await ringOn('device:nas');
  await key('F10', SHIFT);
  const menu = await page.eval(`(() => { const m = document.getElementById('dev-menu'); if (!m) return null; const b = document.querySelector('#canvas .node[data-ref="device:nas"] > .dev-box').getBoundingClientRect(), r = m.getBoundingClientRect(); return { name: m.getAttribute('aria-label'), inside: m.contains(document.activeElement), near: Math.hypot(r.left - b.left, r.top - b.top) < 400 }; })()`);
  assert.deepEqual(menu, { name: 'nas: actions', inside: true, near: true }, 'of the ring, not of the selection');
  await key('Escape');
  s = await now();
  assert.deepEqual([s.focus, s.ref, s.ring], ['canvas', 'device:nas', true], 'closed: back on the object');
  const link = await page.eval(`document.querySelector('#canvas g.cable').getAttribute('data-ref')`);
  await ringOn(link);
  assert.match((await now()).said, /^Cable, .+ to .+/);
  await key('F10', SHIFT);
  assert.equal(await page.eval(`!!document.getElementById('cable-menu')`), true);
  await key('Escape');
  await ringOn('device:nas');
  await key('Delete');
  assert.match(await page.eval(`(document.querySelector('dialog[open]') || { textContent: '' }).textContent`), /nas/i, 'asked first, by its name');
  await key('Escape');
  assert.equal(await page.eval(`netatlas.session.model.index.devices.has('nas')`), true);
});

test('a connection being drawn: Esc ends it and leaves the ring; Enter on the second device opens the new cable', { skip }, async () => {
  await open('private-house.yaml');
  const from = () => page.eval(`netatlas.startConnection('device:nas'), document.getElementById('canvas').focus(), netatlas.connecting`);
  await ringOn('device:core');
  assert.equal(await from(), true);
  await key('Escape');
  assert.deepEqual([await page.eval(`netatlas.connecting`), (await now()).ref], [false, 'device:core']);
  assert.equal(await from(), true);
  await key('Enter');
  const r = await page.eval(`({ on: netatlas.connecting, draft: !!netatlas.editor.draft, form: document.getElementById('side-body').textContent })`);
  assert.deepEqual([r.on, r.draft], [false, true]);
  assert.match(r.form, /nas/);
});

test('Analyze: Enter and Space turn the object off and on; Esc takes the ring, then leaves; a simulation: Enter opens its menu', { skip }, async () => {
  await open('private-house.yaml');
  await page.eval(`netatlas.runCommand('analyze.open'), true`);
  await page.settle(200);
  assert.equal(await page.eval(`netatlas.workspace()`), 'analyze');
  await page.eval(`document.getElementById('canvas').focus(), true`);
  await ringOn('device:core');
  await key(' ');
  assert.deepEqual(await page.eval(`netatlas.offRefs()`), ['device:core']);
  assert.match((await now()).said, /turned off/);
  await key('Enter');
  assert.deepEqual(await page.eval(`netatlas.offRefs()`), []);
  await key('Escape');
  assert.deepEqual([await page.eval(`netatlas.workspace()`), (await now()).ref], ['analyze', null]);
  await page.eval(`netatlas.exitWorkspace(), true`);
  await page.settle(200);
  await page.eval(`netatlas.loadExampleNamed('protocol-simulation.yaml'), netatlas.setView('physical'), netatlas.startProtocolSimulation(), netatlas.simController().setPlaying(false), document.getElementById('canvas').focus(), true`);
  await page.settle(150);
  const dev = await page.eval(`document.querySelector('#canvas .node.device').getAttribute('data-ref')`);
  await ringOn(dev);
  await key('Enter');
  assert.equal(await page.eval(`document.querySelector('.sim-menu') ? document.querySelector('.sim-menu').contains(document.activeElement) : null`), true);
  await key('Escape');
  const s = await now();
  assert.deepEqual([s.focus, s.ref, await page.eval(`netatlas.simulationOn()`)], ['canvas', dev, true]);
  await key('Escape');
  assert.deepEqual([(await now()).ref, await page.eval(`netatlas.simulationOn()`)], [null, true]);
  await page.eval(`netatlas.exitSimulation(), true`);
});

test('the ring over a view switch, a deleted object, the far view and both themes; a press of the pointer takes it; an export never has it', { skip }, async () => {
  await open('private-house.yaml');
  await ringOn('device:nas');
  await page.key('l', 'KeyL', 76);
  assert.deepEqual([(await now()).ref, (await now()).ring], ['device:nas', true], 'the other view');
  await page.key('p', 'KeyP', 80);
  const link = await page.eval(`(() => { const l = netatlas.session.model.links[0]; return { ref: 'link:' + l.id, ends: ['device:' + l.a.device, 'device:' + l.b.device] }; })()`);
  await ringOn(link.ref);
  await page.key('l', 'KeyL', 76);
  assert.ok(link.ends.includes((await now()).ref), 'a cable the logical view lacks: a device it ends on');
  await page.key('p', 'KeyP', 80);
  await ringOn('device:nas');
  await page.eval(`(() => { const d = netatlas.mdoc; d.deleteEntity('device', netatlas.session.model.devices.findIndex((x) => x.id === 'nas')); netatlas.afterEdit('Deleted'); return true; })()`);
  const next = await now();
  assert.ok(next.ref && next.ref !== 'device:nas' && next.ring, 'the object is gone: the ring is on its neighbour');
  await ringOn('device:core');
  for (const theme of ['dark', 'light'])
    for (const k of [1.2, 0.3]) {
      const r = await page.eval(`(() => {
        document.documentElement.setAttribute('data-theme', ${jsLiteral(theme)});
        netatlas.zoom.k = ${k}; netatlas.applyZoom();
        const ring = document.querySelector('#diagram-cursor .ring'), back = document.querySelector('#diagram-cursor .ring-back');
        const lum = (c) => { const v = c.match(/[\\d.]+/g).slice(0, 3).map((x) => x / 255).map((x) => (x <= 0.04045 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4)); return 0.2126 * v[0] + 0.7152 * v[1] + 0.0722 * v[2]; };
        const a = lum(getComputedStyle(ring).stroke), b = lum(getComputedStyle(back).stroke);
        const box = document.querySelector('#canvas .node[data-ref="' + netatlas.keys.ref + '"] > rect').getBoundingClientRect(), o = ring.getBoundingClientRect();
        return { contrast: (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05), wide: getComputedStyle(ring).strokeWidth, fixed: getComputedStyle(ring).vectorEffect, gap: Math.round(box.left - o.left) };
      })()`);
      assert.ok(r.contrast >= 3, `${theme} ${k}: ${r.contrast}`);
      assert.deepEqual([r.wide, r.fixed], ['3px', 'non-scaling-stroke']);
      assert.ok(r.gap >= 4 && r.gap <= 9, `${theme} ${k}: ${r.gap} px outside the box`);
    }
  await page.eval(`document.documentElement.setAttribute('data-theme', 'dark'), netatlas.fit(), true`);
  const svg = await page.eval(`netatlas.exportSvg()`);
  assert.ok(svg.length > 1000 && !/diagram-cursor|cursor-ring|tabindex|aria-describedby/.test(svg), 'the export');
  const c = await page.rect('#canvas');
  await page.mouse('mousePressed', c.x + 5, c.y + 5, 'left');
  await page.mouse('mouseReleased', c.x + 5, c.y + 5, 'left');
  assert.equal((await now()).ref, null);
});
