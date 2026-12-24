// Edit several ports (headless Chrome through the DevTools protocol; skipped without one): the port strip and its
// selection, the actions, the grouped preview, one undo step per Apply, Back and Esc, and no marks in an export.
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
const key = (page, name, init = '{}') => page.eval(`document.activeElement.dispatchEvent(new KeyboardEvent('keydown', Object.assign({key: ${jsLiteral(name)}, bubbles: true, cancelable: true}, ${init}))), true`);
const chosen = (page) => page.eval(`[...document.querySelectorAll('#ports-panel [data-port][aria-pressed="true"]')].map((b) => b.getAttribute('data-port')).join()`);
const marks = (page) => page.eval(`[...document.querySelectorAll('.port-pick-mark')].map((m) => m.getAttribute('data-port')).sort().join()`);
const preview = (page, kind) => page.eval(`[...document.querySelectorAll('#ports-preview [data-preview="${kind}"]')].map((x) => x.textContent)`);
const text = (page) => page.eval(`netatlas.exportText()`);

async function openPanel(page) {
  await page.eval(`localStorage.clear(), sessionStorage.clear(), netatlas.loadText(${jsLiteral(YAML)}, 'ports.yaml', 'file'), true`);
  await page.settle(200);
  await page.eval(`netatlas.select('device:sw', true), true`);
  await page.settle(80);
  await click(page, '#side-body [data-command="edit.bulk-ports"]');
  await waitFor(page, `document.querySelector('#side-body #ports-panel')`, 'the panel in the Inspector');
}

test('the strip: click, Shift+click and the arrow keys choose ports; each tile says its port; the chosen ones are marked in the diagram', { skip, timeout: 120000 }, async () => {
  const page = await openPage(url, { width: 1440, height: 900 });
  try {
    await openPanel(page);
    assert.match(await page.eval(`document.querySelector('#ports-panel').textContent`), /Edit several ports of sw/);
    const names = await page.eval(`[...document.querySelectorAll('#ports-panel [data-port]')].map((b) => b.getAttribute('aria-label'))`);
    assert.equal(names.length, 6, 'one tile per port');
    assert.equal(names[0], 'p1, access VLAN 10, cable to pc');
    assert.match(names[1], /^p2, access VLAN 10, no cable$/);
    await click(page, '#ports-panel [data-port="p2"]');
    await click(page, '#ports-panel [data-port="p4"]', '{shiftKey: true}');
    assert.equal(await chosen(page), 'p2,p3,p4');
    assert.equal(await marks(page), 'p2,p3,p4');
    assert.doesNotMatch(await page.eval(`netatlas.exportSvg()`), /port-pick/, 'screen only: no marks in an export');
    await click(page, '#ports-panel [data-port="p3"]');
    assert.equal(await chosen(page), 'p2,p4', 'a click toggles');
    await page.eval(`document.querySelector('#ports-panel [data-port="p4"]').focus(), true`);
    await key(page, 'ArrowRight', '{shiftKey: true}');
    assert.ok((await chosen(page)).split(',').includes('p5'), 'Shift+arrow extends');
    await click(page, '#ports-panel [data-pick="trunks"]');
    assert.equal(await chosen(page), 'p6');
    await click(page, '#ports-panel [data-pick="uncabled"]');
    assert.equal(await chosen(page), 'p2,p3,p4,p5,p6');
  } finally {
    await page.close();
  }
});

test('VLAN on trunks changes only trunks; the preview groups the change and says why the access ports are left alone; one undo step', { skip, timeout: 120000 }, async () => {
  const page = await openPage(url, { width: 1440, height: 900 });
  try {
    await openPanel(page);
    const before = await text(page);
    await click(page, '#ports-panel [data-pick="all"]');
    await click(page, '#ports-panel [data-ports-action="trunk-vlan"]');
    await click(page, '#ports-panel [data-vlan-change="add"]');
    await page.eval(`(() => { const x = document.getElementById('ports-vlan'); x.value = '30'; x.dispatchEvent(new Event('input', {bubbles: true})); return true; })()`);
    const changes = await preview(page, 'change');
    const left = await preview(page, 'left');
    assert.equal(changes.length, 1, changes.join(' | '));
    assert.match(changes[0], /^1 port: .*\(p6\)$/);
    assert.ok(left.some((l) => /^5 ports left alone: .*access port.*\(p1.*p5\)$/.test(l)), left.join(' | '));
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
    await openPanel(page);
    const before = await text(page);
    await click(page, '#ports-panel [data-port="p2"]');
    await click(page, '#ports-panel [data-port="p3"]', '{shiftKey: true}');
    await click(page, '#ports-panel [data-ports-action="state"]');
    await click(page, '#ports-panel [data-port-state="down"]');
    const changes = await preview(page, 'change');
    assert.equal(changes.length, 1, changes.join(' | '));
    assert.match(changes[0], /^2 ports: .*\(p2.*p3\)$/);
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

test('Esc and Back return to the device, without marks; in a narrow window the panel is revealed', { skip, timeout: 120000 }, async () => {
  for (const size of [{ width: 1440, height: 900 }, { width: 700, height: 900 }]) {
    const page = await openPage(url, size);
    try {
      await openPanel(page);
      assert.equal(await page.eval(`document.querySelector('#ports-panel').checkVisibility()`), true, `${size.width}: visible`);
      assert.equal(await page.eval(`!!document.activeElement.closest('#ports-panel')`), true, `${size.width}: the focus is in the panel`);
      await click(page, '#ports-panel [data-port="p2"]');
      await page.eval(`document.querySelector('#ports-panel [data-port="p2"]').focus(), true`);
      await key(page, 'Escape');
      await waitFor(page, `!document.querySelector('#ports-panel')`, 'Esc closes');
      assert.equal(await marks(page), '');
      assert.ok(await page.eval(`!!document.querySelector('#side-body [data-command="edit.bulk-ports"]')`), 'the device again');
      await click(page, '#side-body [data-command="edit.bulk-ports"]');
      await waitFor(page, `document.querySelector('#ports-panel #ports-back')`, 'opened again');
      await click(page, '#ports-back');
      await waitFor(page, `!document.querySelector('#ports-panel')`, 'Back closes');
    } finally {
      await page.close();
    }
  }
});
