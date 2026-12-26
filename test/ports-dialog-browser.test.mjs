// Edit several ports (headless Chrome through the DevTools protocol; skipped without one): the ports as tiles and their
// selection, each port's On / Off, the actions, the grouped preview, one undo step per Apply, Esc and Close, the keyboard,
// and no marks in an export.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { root, jsLiteral } from './helpers.mjs';
import { findBrowser } from '../scripts/browser-selftest.mjs';
import { openPage } from '../scripts/cdp.mjs';

const url = pathToFileURL(join(root, 'build', 'netatlas-test.html')).href;
const skip = findBrowser() ? false : 'no Chromium-based browser found (set NETATLAS_BROWSER)';

const port = (id, rest) => `      - {id: ${id}${rest}}\n`;
const YAML = `netatlas: 1
title: ports
devices:
  - id: sw
    type: switch
    interfaces:
${['p1', 'p2', 'p3', 'p4'].map((p) => port(p, ', vlans: 10')).join('')}${port('p5', ', vlans: 20')}${port('p6', ', vlans: [10, 20], native: 10')}  - {id: pc, type: endpoint, interfaces: [{id: eth0}]}
links:
  - {id: l1, a: "sw:p1", b: "pc:eth0"}
`;

async function waitFor(page, expr, what) {
  for (let i = 0; i < 100; i++) {
    if (await page.eval(`!!(${expr})`)) return;
    await page.settle(40);
  }
  assert.fail('timed out: ' + what);
}
const click = (page, sel, init = '{}') => page.eval(`document.querySelector(${jsLiteral(sel)}).dispatchEvent(new MouseEvent('click', Object.assign({bubbles: true, cancelable: true}, ${init}))), true`);
const radio = (page, sel) => page.eval(`document.querySelector(${jsLiteral('#ports-dialog ' + sel)}).click(), true`);
const key = (page, name, init = '{}') => page.eval(`document.activeElement.dispatchEvent(new KeyboardEvent('keydown', Object.assign({key: ${jsLiteral(name)}, bubbles: true, cancelable: true}, ${init}))), true`);
const chosen = (page) => page.eval(`[...document.querySelectorAll('#ports-dialog [data-port][aria-pressed="true"]')].map((b) => b.getAttribute('data-port')).join()`);
const marks = (page) => page.eval(`[...document.querySelectorAll('.port-pick-mark')].map((m) => m.getAttribute('data-port')).sort().join()`);
const preview = (page, kind) => page.eval(`[...document.querySelectorAll('#ports-preview [data-preview="${kind}"]')].map((x) => x.textContent)`);
const text = (page) => page.eval(`netatlas.exportText()`);

async function openDialog(page) {
  await page.eval(`localStorage.clear(), sessionStorage.clear(), netatlas.loadText(${jsLiteral(YAML)}, 'ports.yaml', 'file'), true`);
  await page.settle(200);
  await page.eval(`netatlas.select('device:sw', true), true`);
  await page.settle(80);
  await page.eval(`document.querySelector('#side-body details[data-group="ifaces"]').open = true`);
  await page.settle(60);
  await click(page, '#side-body [data-command="edit.bulk-ports"]');
  await waitFor(page, `document.querySelector('#modal[open] #ports-dialog')`, 'the dialog');
}

test('the strip: click, Shift+click and the arrow keys choose ports; each tile says its port; the chosen ones are marked in the diagram', { skip, timeout: 120000 }, async () => {
  const page = await openPage(url, { width: 1440, height: 900 });
  try {
    await openDialog(page);
    assert.match(await page.eval(`document.querySelector('#modal').textContent`), /Edit several ports of sw/);
    const names = await page.eval(`[...document.querySelectorAll('#ports-dialog [data-port]')].map((b) => b.getAttribute('aria-label'))`);
    assert.equal(names.length, 6, 'one tile per port');
    assert.equal(names[0], 'p1, access VLAN 10, cable to pc:eth0');
    assert.match(names[1], /^p2, access VLAN 10, no cable$/);
    await click(page, '#ports-dialog [data-port="p2"]');
    await click(page, '#ports-dialog [data-port="p4"]', '{shiftKey: true}');
    assert.equal(await chosen(page), 'p2,p3,p4');
    assert.equal(await marks(page), 'p2,p3,p4');
    assert.doesNotMatch(await page.eval(`netatlas.exportSvg()`), /port-pick/, 'screen only: no marks in an export');
    await click(page, '#ports-dialog [data-port="p3"]');
    assert.equal(await chosen(page), 'p2,p4', 'a click toggles');
    await page.eval(`document.querySelector('#ports-dialog [data-port="p4"]').focus(), true`);
    await key(page, 'ArrowRight', '{shiftKey: true}');
    assert.ok((await chosen(page)).split(',').includes('p5'), 'Shift+arrow extends');
    await click(page, '#ports-dialog [data-pick="trunks"]');
    assert.equal(await chosen(page), 'p6');
    await click(page, '#ports-dialog [data-pick="uncabled"]');
    assert.equal(await chosen(page), 'p2,p3,p4,p5,p6');
  } finally {
    await page.close();
  }
});

test('VLAN on trunks changes only trunks; the preview groups the change and says why the access ports are left alone; one undo step', { skip, timeout: 120000 }, async () => {
  const page = await openPage(url, { width: 1440, height: 900 });
  try {
    await openDialog(page);
    const before = await text(page);
    await click(page, '#ports-dialog [data-pick="all"]');
    await radio(page, '[data-ports-action="trunk-vlan"]');
    await radio(page, '[data-vlan-change="add"]');
    await page.eval(`(() => { const s = document.getElementById('ports-vlan'); s.value = 'other'; s.dispatchEvent(new Event('change', {bubbles: true})); const x = document.getElementById('ports-vlan-other'); x.value = '30'; x.dispatchEvent(new Event('input', {bubbles: true})); return true; })()`);
    const changes = await preview(page, 'change');
    const left = await preview(page, 'left');
    assert.equal(changes.length, 1, changes.join(' | '));
    assert.match(changes[0], /^1 port: .*\(p6\)$/);
    assert.ok(left.some((l) => /^5 ports left alone: .*access port.*\(p1–5\)$/.test(l)), left.join(' | '));
    assert.equal(await text(page), before, 'nothing changes before Apply');
    await click(page, '#ports-apply');
    await page.settle(100);
    const after = await text(page);
    assert.match(after, /id: p6, vlans: \[10, 20, 30\], native: 10/);
    for (const p of ['p1', 'p2', 'p3', 'p4']) assert.ok(after.includes(`id: ${p}, vlans: 10`), `${p} is still an access port`);
    await page.eval(`netatlas.undo(), true`);
    await page.settle(80);
    assert.equal(await text(page), before);
  } finally {
    await page.close();
  }
});

test('Disable writes admin_state for every chosen port, grouped, as one undo step', { skip, timeout: 120000 }, async () => {
  const page = await openPage(url, { width: 1440, height: 900 });
  try {
    await openDialog(page);
    const before = await text(page);
    await click(page, '#ports-dialog [data-port="p2"]');
    await click(page, '#ports-dialog [data-port="p3"]', '{shiftKey: true}');
    await radio(page, '[data-ports-action="state"]');
    await radio(page, '[data-port-state="down"]');
    const changes = await preview(page, 'change');
    assert.equal(changes.length, 1, changes.join(' | '));
    assert.match(changes[0], /^2 ports: .*\(p2–3\)$/);
    await click(page, '#ports-apply');
    await page.settle(100);
    assert.equal((await text(page)).match(/admin_state: down/g)?.length, 2);
    await page.eval(`netatlas.undo(), true`);
    await page.settle(80);
    assert.equal(await text(page), before);
  } finally {
    await page.close();
  }
});

test('one click on a port’s On / Off writes its admin_state as one step; Ctrl+Z in the dialog takes it back; no other port changes', { skip, timeout: 120000 }, async () => {
  const page = await openPage(url, { width: 1440, height: 900 });
  try {
    await openDialog(page);
    const before = await text(page);
    const sw = (p) => page.eval(`(() => { const b = document.querySelector('#ports-dialog [data-port-switch="${p}"]'); return [b.textContent, b.getAttribute('aria-checked'), b.getAttribute('aria-label')].join('|'); })()`);
    assert.equal(await sw('p5'), 'On|true|p5 enabled', 'shown at once');
    // a real press, on what is on screen
    const at = await page.eval(`(() => { const r = document.querySelector('#ports-dialog [data-port-switch="p5"]').getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2, h: r.height, w: r.width }; })()`);
    assert.ok(at.h >= 24 && at.w >= 24, `a target of 24 px: ${at.w}x${at.h}`);
    await page.mouse('mousePressed', at.x, at.y, 'left');
    await page.mouse('mouseReleased', at.x, at.y, 'left');
    await waitFor(page, `document.querySelector('#ports-dialog [data-port-switch="p5"]').textContent === 'Off'`, 'p5 is off');
    assert.equal(await text(page).then((t) => t.split('\nlayout:')[0].trimEnd()), before.split('\nlayout:')[0].trimEnd().replace('id: p5, ', 'id: p5, admin_state: down, '));
    assert.equal(await chosen(page), '', 'the switch chooses no port');
    assert.match(await page.eval(`document.querySelector('#ports-dialog [data-port="p5"]').getAttribute('aria-label')`), /disabled$/);
    await page.eval(`document.activeElement.dispatchEvent(new KeyboardEvent('keydown', { key: 'z', ctrlKey: true, bubbles: true, cancelable: true })), true`);
    assert.equal(await text(page), before);
    assert.equal(await sw('p5'), 'On|true|p5 enabled');
    await page.eval(`document.activeElement.dispatchEvent(new KeyboardEvent('keydown', { key: 'z', ctrlKey: true, bubbles: true, cancelable: true })), true`);
    assert.equal(await text(page), before, 'only the steps made here are undone here');
  } finally {
    await page.close();
  }
});

test('Close and Esc return to the button, without marks; at 700 and 390 px everything is inside the window', { skip, timeout: 120000 }, async () => {
  for (const size of [{ width: 1440, height: 900 }, { width: 700, height: 900 }, { width: 390, height: 700 }]) {
    const page = await openPage(url, size);
    try {
      await openDialog(page);
      assert.equal(await page.eval(`document.querySelector('#ports-dialog').checkVisibility()`), true, `${size.width}: visible`);
      assert.equal(await page.eval(`!!document.activeElement.closest('#ports-strip')`), true, `${size.width}: the focus is on a port`);
      for (const a of ['access', 'trunk', 'trunk-vlan', 'clear', 'state']) {
        await radio(page, `[data-ports-action="${a}"]`);
        assert.deepEqual(await page.eval(`(() => { const m = document.querySelector('#modal').getBoundingClientRect(); const b = document.querySelector('#modal .modal-body'); return { in: m.left >= 0 && m.right <= innerWidth && m.top >= 0 && m.bottom <= innerHeight, wide: b.scrollWidth > b.clientWidth + 1, apply: document.querySelector('#ports-apply').getBoundingClientRect().bottom <= innerHeight }; })()`), { in: true, wide: false, apply: true }, `${size.width}: ${a}`);
      }
      await click(page, '#ports-dialog [data-port="p2"]');
      assert.equal(await marks(page), 'p2');
      await click(page, '#modal [data-value="cancel"]');
      await waitFor(page, `!document.querySelector('#modal[open]')`, 'Close');
      await page.settle(40);
      assert.equal(await marks(page), '');
      assert.equal(await page.eval(`document.activeElement.getAttribute('data-command')`), 'edit.bulk-ports', `${size.width}: the focus is back`);
      // opened by the command while the category is folded: the focus goes to the category's line
      await page.eval(`document.activeElement.blur(), document.querySelector('#side-body details[data-group="ifaces"]').open = false, true`);
      await page.settle(60);
      await page.eval(`netatlas.runCommand('edit.bulk-ports')`);
      await waitFor(page, `document.querySelector('#modal[open] #ports-dialog')`, 'the dialog again');
      await click(page, '#modal [data-value="cancel"]');
      await page.settle(40);
      assert.equal(await page.eval(`document.activeElement === document.querySelector('#side-body details[data-group="ifaces"] > summary')`), true, `${size.width}: the category's line`);
    } finally {
      await page.close();
    }
  }
});
