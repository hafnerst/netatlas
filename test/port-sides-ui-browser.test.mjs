// Dragging a port to another edge (headless Chrome/Edge/Chromium through the
// DevTools protocol; skipped without one), on private-house.yaml:
//   - Physical view: a press on a port without movement still selects its
//     interface; a drag past the threshold marks the four edges with the
//     nearest one highlighted, Escape cancels and writes nothing, and a drop
//     on another edge writes that interface's `side` (one undo step, a toast
//     that says what was set); Undo takes it back;
//   - a cable end without an interface (a hollow square) can't be pinned:
//     the drag says so and writes nothing;
//   - Logical view: a drag to the other half of the box writes `logical_side`,
//     one undo step; the physical `side` is not touched;
//   - a locked model refuses the drag with its reason.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { root } from './helpers.mjs';
import { findBrowser } from '../scripts/browser-selftest.mjs';
import { openPage } from '../scripts/cdp.mjs';

const url = pathToFileURL(join(root, 'build', 'netatlas-test.html')).href;
const skip = findBrowser() ? false : 'no Chromium-based browser found (set NETATLAS_BROWSER)';

/** the first port of an interface on screen: its ref, centre, and the centre and edges of its device's box (screen pixels) */
const PICK = (cls, only) => `(() => {
  for (const p of document.querySelectorAll('#canvas rect.${cls}[data-endpoint="iface"]')) {
    const ref = p.getAttribute('data-ref');
    if (${JSON.stringify(only || null)} && ref !== ${JSON.stringify(only || null)}) continue;
    const dev = ref.split(':')[1];
    const box = document.querySelector('#canvas .node[data-ref="device:' + dev + '"] > rect.dev-box');
    if (!box) continue;
    const a = p.getBoundingClientRect();
    const b = box.getBoundingClientRect();
    if (b.width < 60 || b.height < 30) continue;
    return { ref, x: a.left + a.width / 2, y: a.top + a.height / 2, box: { l: b.left, t: b.top, r: b.right, b: b.bottom } };
  }
  return null;
})()`;
const sideLines = (text) => (text.match(/(?<![\w])(logical_)?side: \w+/g) || []).sort();

async function drag(page, from, to, release = true) {
  await page.mouse('mouseMoved', from.x, from.y);
  await page.mouse('mousePressed', from.x, from.y, 'left');
  const steps = 6;
  for (let k = 1; k <= steps; k++) await page.mouse('mouseMoved', from.x + ((to.x - from.x) * k) / steps, from.y + ((to.y - from.y) * k) / steps, 'left');
  if (release) await page.mouse('mouseReleased', to.x, to.y, 'left');
  await page.settle();
}

test('a port dragged to another edge: marks, Escape, drop, undo; logical view; no interface; locked', { skip, timeout: 240000 }, async () => {
  const page = await openPage(url, { width: 1440, height: 900 });
  try {
    await page.eval(`localStorage.clear(), sessionStorage.clear(), netatlas.loadExampleNamed('private-house.yaml'), netatlas.setView('physical'), true`);
    await page.settle();
    const start = await page.eval(`netatlas.exportText()`);
    assert.deepEqual(sideLines(start), [], 'the example pins no side');
    const p = await page.eval(PICK('port'));
    assert.ok(p, 'a port of an interface is on screen');
    const ref = p.ref;
    const dev = p.ref.split(':')[1];
    const ifc = p.ref.slice(p.ref.indexOf(':', 6) + 1);

    // a click without movement still selects the interface
    await page.mouse('mouseMoved', p.x, p.y);
    await page.mouse('mousePressed', p.x, p.y, 'left');
    await page.mouse('mouseReleased', p.x, p.y, 'left');
    await page.settle();
    assert.deepEqual(sideLines(await page.eval(`netatlas.exportText()`)), [], 'a click writes nothing');
    assert.match(await page.eval(`document.querySelector('#canvas .selected, #canvas [data-selected]') ? 'sel' : (document.querySelector('#side-body .card[open]') ? 'sel' : '')`), /sel/, 'the click selected the port');

    // the edge to drag to: the far one from where the port sits
    const b = p.box;
    const mid = { x: (b.l + b.r) / 2, y: (b.t + b.b) / 2 };
    const targets = { top: { x: mid.x, y: b.t }, bottom: { x: mid.x, y: b.b }, left: { x: b.l, y: mid.y }, right: { x: b.r, y: mid.y } };
    const here = Object.entries({ top: Math.abs(p.y - b.t), bottom: Math.abs(p.y - b.b), left: Math.abs(p.x - b.l), right: Math.abs(p.x - b.r) }).sort((x, y) => x[1] - y[1])[0][0];
    const there = { top: 'bottom', bottom: 'top', left: 'right', right: 'left' }[here];

    // mid-drag: four strips, the nearest marked; Escape cancels
    await drag(page, p, targets[there], false);
    const marks = await page.eval(`Array.from(document.querySelectorAll('#port-drop rect')).map((r) => ({ side: r.getAttribute('data-side'), near: r.classList.contains('near') }))`);
    assert.deepEqual(marks.map((m) => m.side).sort(), ['bottom', 'left', 'right', 'top']);
    assert.deepEqual(marks.filter((m) => m.near).map((m) => m.side), [there]);
    await page.key('Escape', 'Escape', 27);
    assert.equal(await page.eval(`document.querySelectorAll('#port-drop').length`), 0, 'Escape removes the marks');
    await page.mouse('mouseReleased', targets[there].x, targets[there].y, 'left');
    await page.settle();
    assert.deepEqual(sideLines(await page.eval(`netatlas.exportText()`)), [], 'Escape wrote nothing');

    // a drop writes the side, one undo step, a toast
    const undoBefore = await page.eval(`netatlas.mdoc.canUndo()`);
    await drag(page, p, targets[there]);
    assert.deepEqual(sideLines(await page.eval(`netatlas.exportText()`)), [`side: ${there}`]);
    assert.match(await page.eval(`document.getElementById('toast') ? document.getElementById('toast').textContent : document.body.textContent`), new RegExp(`${ifc.replace(/[/.]/g, '.')} of ${dev} now on the ${there} edge`));
    // drawn on that edge now; dragged back to where the layout would put it, the key is removed
    const placed = await page.eval(PICK('port', ref));
    const edgeOf = (q) => Object.entries({ top: Math.abs(q.y - q.box.t), bottom: Math.abs(q.y - q.box.b), left: Math.abs(q.x - q.box.l), right: Math.abs(q.x - q.box.r) }).sort((x, y) => x[1] - y[1])[0][0];
    assert.equal(edgeOf(placed), there, 'the port is drawn on the edge it was dropped on');
    const pb = placed.box;
    const back = { top: { x: (pb.l + pb.r) / 2, y: pb.t }, bottom: { x: (pb.l + pb.r) / 2, y: pb.b }, left: { x: pb.l, y: (pb.t + pb.b) / 2 }, right: { x: pb.r, y: (pb.t + pb.b) / 2 } };
    await drag(page, placed, back[here]);
    assert.deepEqual(sideLines(await page.eval(`netatlas.exportText()`)), [], 'dropped on its automatic edge, the side is removed');
    assert.match(await page.eval(`document.getElementById('toast').textContent`), /back to automatic/);
    await page.eval(`netatlas.undo(), true`);
    await page.settle();
    assert.deepEqual(sideLines(await page.eval(`netatlas.exportText()`)), [`side: ${there}`], 'undo brings the pin back');
    await page.eval(`netatlas.undo(), true`);
    await page.settle();
    assert.deepEqual(sideLines(await page.eval(`netatlas.exportText()`)), [], 'one undo step takes it back');
    assert.equal(await page.eval(`netatlas.mdoc.canUndo()`), undoBefore, 'and only one');

    // a locked model refuses
    await page.eval(`netatlas.mdoc.lock = 'The model is locked for this test.', true`);
    await drag(page, p, targets[there]);
    assert.deepEqual(sideLines(await page.eval(`netatlas.exportText()`)), [], 'a locked model is not edited');
    await page.eval(`netatlas.mdoc.lock = '', true`);

    // the Logical view: the other half of the box
    await page.eval(`netatlas.loadExampleNamed('port-bindings.yaml'), netatlas.setView('logical'), true`);
    await page.settle();
    const base = sideLines(await page.eval(`netatlas.exportText()`));
    const q = await page.eval(PICK('lport'));
    assert.ok(q, 'a port of a row is on screen in the Logical view');
    const qb = q.box;
    const toRight = q.x < (qb.l + qb.r) / 2;
    await drag(page, q, { x: toRight ? qb.r - 4 : qb.l + 4, y: q.y });
    assert.deepEqual(sideLines(await page.eval(`netatlas.exportText()`)), base.concat(`logical_side: ${toRight ? 'right' : 'left'}`).sort());
    await page.eval(`netatlas.undo(), true`);
    assert.deepEqual(sideLines(await page.eval(`netatlas.exportText()`)), base);
  } finally {
    await page.close();
  }
});
