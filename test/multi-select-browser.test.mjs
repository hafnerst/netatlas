// Several objects selected and moved together in the diagram (headless Chrome/Edge/Chromium through the
// DevTools protocol; skipped without one), on private-house.yaml, physical view:
//   - Shift+click adds devices to the selection, Ctrl+click takes one out; each is marked selected and the
//     Edit tab shows "N objects selected" with a link per object (a click on one selects it alone);
//   - dragging one of them moves all by the same offset, one undo step ("Move 3 devices"), and one Ctrl+Z
//     restores every position;
//   - Shift+drag on the canvas draws a selection rectangle and selects what lies in it; Esc clears;
//   - dragging a group's frame by its title moves the devices of the group and of the groups nested in it,
//     one undo step;
//   - the arrow keys move the selection by 10, Shift+arrow by 50, a burst is one undo step, and the view
//     doesn't pan; without a selection they pan as before;
//   - a filtered view: the positions are temporary and the model text is unchanged;
//   - view only: nothing moves, Shift+click selects one object only.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { root, jsLiteral } from './helpers.mjs';
import { findBrowser } from '../scripts/browser-selftest.mjs';
import { openPage } from '../scripts/cdp.mjs';

const url = pathToFileURL(join(root, 'build', 'netatlas-test.html')).href;
const skip = findBrowser() ? false : 'no Chromium-based browser found (set NETATLAS_BROWSER)';
const SHIFT = 8;
const CTRL = 2;

/** the centres (screen) of devices' boxes, by id; only boxes wholly inside the canvas */
const centres = (ids) => `(() => {
  const c = document.getElementById('canvas').getBoundingClientRect();
  const out = {};
  for (const id of ${jsLiteral(ids)}) {
    const b = document.querySelector('#canvas .node[data-ref="device:' + id + '"] > rect.dev-box');
    if (!b) continue;
    const r = b.getBoundingClientRect();
    if (r.left < c.left || r.top < c.top || r.right > c.right || r.bottom > c.bottom) continue;
    out[id] = { x: r.left + r.width / 2, y: r.top + 8 };
  }
  return out;
})()`;
/** the displayed positions of the physical view (the model's, or a filtered view's temporary ones) */
const POS = `(() => { const s = netatlas.session; const m = s.positionsFor('physical'); return Object.fromEntries(Array.from(m)); })()`;
const STATE = `(() => { const s = netatlas.session.state; return { multi: s.multi.slice(), selected: s.selected, marked: Array.from(document.querySelectorAll('#canvas .node.selected')).map((e) => e.getAttribute('data-ref')).sort() }; })()`;

async function press(page, p, modifiers = 0) {
  await page.mouse('mouseMoved', p.x, p.y, 'none', modifiers);
  await page.mouse('mousePressed', p.x, p.y, 'left', modifiers);
  await page.mouse('mouseReleased', p.x, p.y, 'left', modifiers);
  await page.settle();
}

async function drag(page, from, to, modifiers = 0, before = null) {
  await page.mouse('mouseMoved', from.x, from.y, 'none', modifiers);
  await page.mouse('mousePressed', from.x, from.y, 'left', modifiers);
  const steps = 6;
  for (let k = 1; k <= steps; k++) await page.mouse('mouseMoved', from.x + ((to.x - from.x) * k) / steps, from.y + ((to.y - from.y) * k) / steps, 'left', modifiers);
  const mid = before ? await page.eval(before) : null;
  await page.mouse('mouseReleased', to.x, to.y, 'left', modifiers);
  await page.settle();
  return mid;
}

const delta = (a, b, id) => ({ x: b[id].x - a[id].x, y: b[id].y - a[id].y });

test('select several, move them together; the rectangle; a frame drag; arrow keys; filtered; view only', { skip, timeout: 240000 }, async () => {
  const page = await openPage(url, { width: 1440, height: 900 });
  try {
    await page.eval(`localStorage.clear(), sessionStorage.clear(), netatlas.loadExampleNamed('private-house.yaml'), netatlas.setView('physical'), true`);
    await page.settle();
    assert.equal(await page.eval(`netatlas.session && netatlas.session.model.title || ''`) !== '', true, 'the example opened');
    const text0 = await page.eval(`netatlas.exportText()`);
    const ids = ['core', 'nas', 'dist', 'ap-1', 'laptop', 'dsl-router'];
    const at = await page.eval(centres(ids));
    const three = ids.filter((id) => at[id]).slice(0, 3);
    assert.equal(three.length, 3, 'three devices are on screen');
    const [a, b, c] = three;

    // ---- Shift+click: a set of three; Ctrl+click takes one out
    await press(page, at[a]);
    await press(page, at[b], SHIFT);
    await press(page, at[c], SHIFT);
    let st = await page.eval(STATE);
    assert.deepEqual(st.multi, [a, b, c].map((id) => 'device:' + id), 'Shift+click adds');
    assert.equal(st.selected, 'device:' + c, 'the last added is primary');
    assert.deepEqual(st.marked, [a, b, c].map((id) => 'device:' + id).sort(), 'each is marked selected');
    assert.equal(await page.eval(`netatlas.currentTab()`), 'edit');
    assert.match(await page.eval(`document.querySelector('#side-body h3').textContent`), /^3 objects selected$/);
    assert.deepEqual(await page.eval(`Array.from(document.querySelectorAll('#side-body .multi-list [data-goto]')).map((e) => e.textContent)`), [a, b, c]);
    await press(page, at[b], CTRL);
    st = await page.eval(STATE);
    assert.deepEqual(st.multi, [a, c].map((id) => 'device:' + id), 'Ctrl+click takes one out');
    assert.match(await page.eval(`document.querySelector('#side-body h3').textContent`), /^2 objects selected$/);
    await press(page, at[b], SHIFT);
    assert.equal((await page.eval(STATE)).multi.length, 3);

    // ---- dragging one moves all three by the same offset, one undo step
    const p0 = await page.eval(POS);
    const undo0 = await page.eval(`netatlas.mdoc.undoTop()`);
    await drag(page, at[a], { x: at[a].x + 60, y: at[a].y + 40 });
    const p1 = await page.eval(POS);
    const d0 = delta(p0, p1, a);
    assert.ok(Math.abs(d0.x) > 10 && Math.abs(d0.y) > 5, 'the dragged one moved');
    for (const id of [b, c]) assert.deepEqual(delta(p0, p1, id), d0, id + ' moved by the same offset');
    for (const id of Object.keys(p0)) if ([a, b, c].indexOf(id) < 0) assert.deepEqual(p1[id], p0[id], id + ' stayed');
    assert.equal(await page.eval(`netatlas.mdoc.canUndo()`), 'Move 3 devices');
    assert.equal((await page.eval(STATE)).multi.length, 3, 'the set stays selected');
    await page.eval(`netatlas.undo(), true`);
    await page.settle();
    assert.equal(await page.eval(`netatlas.mdoc.undoTop()`), undo0, 'one undo step');
    const p2 = await page.eval(POS);
    for (const id of [a, b, c]) assert.deepEqual(p2[id], p0[id], id + ' is back');

    // ---- a click on a name in the card selects that one alone
    await page.click(`#side-body .multi-list [data-goto="device:${b}"]`);
    st = await page.eval(STATE);
    assert.deepEqual(st.multi, []);
    assert.equal(st.selected, 'device:' + b);

    // ---- Esc clears; Shift+drag over the whole canvas selects what lies in it
    await page.key('Escape', 'Escape', 27);
    assert.equal((await page.eval(STATE)).selected, null, 'Esc selects none');
    const cv = await page.rect('#canvas');
    const from = await page.eval(`(() => { const r = document.getElementById('canvas').getBoundingClientRect(); for (let y = r.top + 4; y < r.top + 80; y += 6) for (let x = r.left + 4; x < r.left + 80; x += 6) { const e = document.elementFromPoint(x, y); if (e && !e.closest('.node') && e.closest('#canvas')) return { x, y }; } return null; })()`);
    assert.ok(from, 'an empty spot near the canvas corner');
    const to = { x: cv.x + cv.w - 4, y: cv.y + cv.h - 4 };
    const mid = await drag(page, from, to, SHIFT, `(() => { const r = document.getElementById('sel-rect'); return r ? Number(r.getAttribute('width')) : 0; })()`);
    assert.ok(mid > 100, 'the rectangle is drawn while dragging');
    assert.equal(await page.eval(`!!document.getElementById('sel-rect')`), false, 'and removed after');
    const inside = await page.eval(`(() => { const c = document.getElementById('canvas').getBoundingClientRect(); const x0 = Math.min(${from.x}, ${to.x}), y0 = Math.min(${from.y}, ${to.y}); return Array.from(document.querySelectorAll('#canvas .node[data-ref^="device:"]')).filter((n) => { const r = n.getBoundingClientRect(); return r.left >= x0 && r.top >= y0 && r.right <= ${to.x} && r.bottom <= ${to.y}; }).length; })()`);
    st = await page.eval(STATE);
    assert.ok(inside >= 2 && st.multi.length >= 2, 'the rectangle selected several (' + st.multi.length + ')');
    assert.equal(await page.eval(`netatlas.exportText()`), text0, 'selecting changes nothing');
    await page.key('Escape', 'Escape', 27);
    assert.deepEqual((await page.eval(STATE)).multi, []);

    // ---- a group's frame dragged by its title: every device of the group and of the groups in it moves
    // (the card's link above revealed its object, zoomed in: everything in view again)
    await page.eval(`netatlas.fit(), true`);
    await page.settle();
    const title = await page.eval(`(() => { const t = document.querySelector('#canvas g.group-label[data-ref="group:house"] .group-title'); if (!t) return null; const r = t.getBoundingClientRect(); return { x: r.left + Math.min(20, r.width / 2), y: r.top + r.height / 2 }; })()`);
    assert.ok(title, 'the house frame has a title');
    const members = await page.eval(`netatlas.session.model.devices.filter((d) => ['house', 'basement', 'floor1', 'floor2'].indexOf(d.group) >= 0).map((d) => d.id)`);
    assert.ok(members.indexOf('core') >= 0 && members.indexOf('laptop') >= 0, 'members of nested groups');
    const g0 = await page.eval(POS);
    const gu = await page.eval(`netatlas.mdoc.undoTop()`);
    await drag(page, title, { x: title.x + 50, y: title.y + 30 });
    const g1 = await page.eval(POS);
    const gd = delta(g0, g1, members[0]);
    assert.ok(Math.abs(gd.x) > 10, 'the group moved');
    for (const id of members) assert.deepEqual(delta(g0, g1, id), gd, id + ' moved with its group');
    assert.deepEqual(g1.isp, g0.isp, 'a device of another group stays');
    assert.match(await page.eval(`netatlas.mdoc.canUndo()`), /^Move \d+ devices$/);
    await page.eval(`netatlas.undo(), true`);
    await page.settle();
    assert.equal(await page.eval(`netatlas.mdoc.undoTop()`), gu, 'one undo step');
    // a click on the frame without moving still selects the group
    await press(page, title);
    assert.equal((await page.eval(STATE)).selected, 'group:house');

    // ---- arrow keys: 10, Shift: 50; a burst is one undo step; the view doesn't pan
    const at2 = await page.eval(centres([a, b]));
    await press(page, at2[a]);
    await press(page, at2[b], SHIFT);
    const k0 = await page.eval(POS);
    const z0 = await page.eval(`document.getElementById('viewport').getAttribute('transform')`);
    const ku = await page.eval(`netatlas.mdoc.undoTop()`);
    await page.key('ArrowRight', 'ArrowRight', 39);
    await page.key('ArrowDown', 'ArrowDown', 40, SHIFT);
    const k1 = await page.eval(POS);
    for (const id of [a, b]) assert.deepEqual(delta(k0, k1, id), { x: 10, y: 50 }, id + ' nudged');
    assert.equal(await page.eval(`document.getElementById('viewport').getAttribute('transform')`), z0, 'no pan');
    assert.equal(await page.eval(`netatlas.mdoc.canUndo()`), 'Move 2 devices');
    await page.eval(`netatlas.undo(), true`);
    await page.settle();
    assert.equal(await page.eval(`netatlas.mdoc.undoTop()`), ku, 'the burst is one undo step');
    const k2 = await page.eval(POS);
    for (const id of [a, b]) assert.deepEqual(k2[id], k0[id], id + ' is back');
    // the gesture computes its start positions with one layout, whatever the set's size: count the layout builds of
    // one nudge (and the nodeCenters calls of a nudge and of a set drag's press) with two devices and with all of them
    const COUNT = `(() => { const s = netatlas.session; window.__calls = { layout: 0, centers: 0 }; if (!s.__wrapped) { const pl = s.physicalLayout.bind(s); const nc = s.nodeCenters.bind(s); s.physicalLayout = () => (window.__calls.layout++, pl()); s.nodeCenters = (r) => (window.__calls.centers++, nc(r)); s.__wrapped = true; } return true; })()`;
    const nudgeCost = async (refs) => {
      await page.eval(`netatlas.selectRefs(${jsLiteral(refs)}), true`);
      await page.settle();
      await page.eval(COUNT);
      await page.key('ArrowRight', 'ArrowRight', 39);
      const n = await page.eval(`window.__calls`);
      await page.eval(`netatlas.undo(), true`);
      await page.settle();
      return n;
    };
    const allDevs = await page.eval(`netatlas.session.model.devices.map((d) => 'device:' + d.id)`);
    assert.ok(allDevs.length >= 10, 'a model with many devices');
    const small = await nudgeCost(['device:' + a, 'device:' + b]);
    const large = await nudgeCost(allDevs);
    assert.equal(small.centers, 1, 'a nudge asks for its start positions once');
    assert.equal(large.centers, 1);
    assert.equal(large.layout, small.layout, `layout builds of a nudge don't grow with the set (${small.layout} for 2, ${large.layout} for ${allDevs.length})`);
    {
      await page.eval(`netatlas.selectRefs(${jsLiteral(allDevs)}), true`);
      await page.settle();
      const p = (await page.eval(centres([a])))[a];
      await page.eval(COUNT);
      await page.mouse('mouseMoved', p.x, p.y);
      await page.mouse('mousePressed', p.x, p.y, 'left');
      const n = await page.eval(`window.__calls`);
      await page.mouse('mouseReleased', p.x, p.y, 'left');
      await page.settle();
      assert.equal(n.centers, 1, 'a set drag takes its start positions once');
      assert.ok(n.layout <= 1, `one layout at the press of a set drag of ${allDevs.length} (${n.layout})`);
    }
    {
      // the press on a group's frame: its members' start positions at once, too
      await page.eval(COUNT);
      await page.mouse('mouseMoved', title.x, title.y);
      await page.mouse('mousePressed', title.x, title.y, 'left');
      const n = await page.eval(`window.__calls`);
      await page.mouse('mouseReleased', title.x, title.y, 'left');
      await page.settle();
      assert.equal(n.centers, 1, `a frame drag takes the start positions of its ${members.length} devices once`);
      assert.ok(n.layout <= 1, `one layout at the press on a frame (${n.layout})`);
    }
    await page.key('Escape', 'Escape', 27);
    // without a selection the arrows pan
    await page.key('Escape', 'Escape', 27);
    await page.key('ArrowRight', 'ArrowRight', 39);
    assert.notEqual(await page.eval(`document.getElementById('viewport').getAttribute('transform')`), z0, 'no selection: the view pans');
    assert.deepEqual(await page.eval(POS), k0, 'nothing moved');

    // ---- a filtered view: temporary positions, the model text unchanged
    assert.equal(await page.eval(`netatlas.setDevices(${jsLiteral([a, b, c])})`), true);
    await page.settle();
    const f = await page.eval(centres([a, b, c]));
    await press(page, f[a]);
    await press(page, f[b], SHIFT);
    const before = await page.eval(`netatlas.exportText()`);
    const f0 = await page.eval(POS);
    await drag(page, f[a], { x: f[a].x + 40, y: f[a].y + 30 });
    const f1 = await page.eval(POS);
    const fd = delta(f0, f1, a);
    assert.ok(Math.abs(fd.x) > 5, 'moved in the filtered view');
    assert.deepEqual(delta(f0, f1, b), fd, 'together');
    assert.equal(await page.eval(`netatlas.exportText()`), before, 'the model is unchanged');
    await page.eval(`netatlas.setDevices(netatlas.session.model.devices.map((d) => d.id)), true`);
    await page.settle();

    // ---- view only: nothing moves, Shift+click selects one only
    await page.eval(`netatlas.setViewOnly(true), true`);
    await page.settle();
    const v = await page.eval(centres([a, b]));
    const v0 = await page.eval(POS);
    await press(page, v[a]);
    await press(page, v[b], SHIFT);
    st = await page.eval(STATE);
    assert.deepEqual(st.multi, [], 'no set in view only');
    await drag(page, v[b], { x: v[b].x + 50, y: v[b].y + 50 });
    await page.key('ArrowLeft', 'ArrowLeft', 37);
    assert.deepEqual(await page.eval(POS), v0, 'nothing moved');
  } finally {
    await page.close();
  }
});
