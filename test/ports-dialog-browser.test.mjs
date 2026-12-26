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
/** a real press on the middle of what is on screen: it fails when something else is there, or nothing can be pressed */
async function press(page, sel, { modifiers = 0 } = {}) {
  const at = await page.eval(`(() => { const e = document.querySelector(${jsLiteral(sel)}); if (!e) return 'nothing matches'; e.scrollIntoView({ block: 'nearest' }); const r = e.getBoundingClientRect(); const x = r.x + r.width / 2, y = r.y + r.height / 2; const h = document.elementFromPoint(x, y); return h && (h === e || e.contains(h)) ? { x, y } : 'covered by ' + (h && (h.id || h.className)); })()`);
  assert.equal(typeof at, 'object', `${sel}: ${at}`);
  await page.mouse('mouseMoved', at.x, at.y);
  await page.mouse('mousePressed', at.x, at.y, 'left', modifiers);
  await page.mouse('mouseReleased', at.x, at.y, 'left', modifiers);
  await page.settle(20);
}
const action = (page, id) => press(page, `#ports-dialog .assign-seg:has([data-ports-action="${id}"])`);
const enabled = (page) => page.eval(`!document.querySelector('#ports-apply').disabled`);
/** choose an entry of a select with the keyboard, as a person does without opening its list */
async function pickOption(page, sel, value) {
  const steps = await page.eval(`(() => { const s = document.querySelector(${jsLiteral(sel)}); s.focus(); const to = [...s.options].findIndex((o) => o.value === ${jsLiteral(value)}); return to < 0 ? null : to - s.selectedIndex; })()`);
  assert.notEqual(steps, null, `${sel} offers ${value}`);
  for (let k = 0; k < Math.abs(steps); k++) await page.key(steps > 0 ? 'ArrowDown' : 'ArrowUp', steps > 0 ? 'ArrowDown' : 'ArrowUp', steps > 0 ? 40 : 38);
}
/** type into a field, replacing what is there */
async function typeInto(page, sel, words) {
  await press(page, sel);
  await page.eval(`document.querySelector(${jsLiteral(sel)}).select(), true`);
  if (words) await page.type(words);
  else await page.key('Delete', 'Delete', 46);
}
const key = (page, name, init = '{}') => page.eval(`document.activeElement.dispatchEvent(new KeyboardEvent('keydown', Object.assign({key: ${jsLiteral(name)}, bubbles: true, cancelable: true}, ${init}))), true`);
const chosen = (page) => page.eval(`[...document.querySelectorAll('#ports-dialog [data-port][aria-pressed="true"]')].map((b) => b.getAttribute('data-port')).join()`);
const marks = (page) => page.eval(`[...document.querySelectorAll('.port-pick-mark')].map((m) => m.getAttribute('data-port')).sort().join()`);
const preview = (page, kind) => page.eval(`[...document.querySelectorAll('#ports-preview [data-preview="${kind}"]')].map((x) => x.textContent)`);
const text = (page) => page.eval(`netatlas.exportText()`);

async function openDialog(page, yaml = YAML) {
  await page.eval(`localStorage.clear(), sessionStorage.clear(), netatlas.loadText(${jsLiteral(yaml)}, 'ports.yaml', 'file'), true`);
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
      for (const a of ['access', 'trunk', 'add', 'remove']) {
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

// ---- every control with real input, against the model's text

const KINDS = `netatlas: 1
title: kinds
port_profiles:
  - {id: quiet, settings: {discovery: {lldp: false}}}
devices:
  - id: sw
    type: switch
    layer3: true
    interfaces:
${port('a1', ', vlans: 10')}${port('a2', ', vlans: 20')}${port('t1', ', vlans: [10, 20]')}${port('t2', ', vlans: [10, 20], native: 10')}${port('r1', ', routed: true')}${port('m1', '')}${port('m2', '')}    logical_interfaces:
      - {id: po1, type: virtual, members: [m1, m2], vlans: [10, 20]}
`;
const ALL = ['a1', 'a2', 't1', 't2', 'r1', 'm1', 'm2', 'po1'];
/** what the file says of each port, without its id ("vlans: 10") */
async function ports(page) {
  const t = await text(page);
  return Object.fromEntries(ALL.map((p) => {
    const m = new RegExp(`\\{id: ${p}(?:, )?([^}]*)\\}`).exec(t);
    assert.ok(m, `${p} is in the file`);
    return [p, m[1].replace(/^type: virtual, members: \[m1, m2\](, )?/, '')];
  }));
}
const START = { a1: 'vlans: 10', a2: 'vlans: 20', t1: 'vlans: [10, 20]', t2: 'vlans: [10, 20], native: 10', r1: 'routed: true', m1: '', m2: '', po1: 'vlans: [10, 20]' };

test('each choice on access, trunk, aggregate, routed and member ports: Apply writes what its label says, one step; Undo takes it back', { skip, timeout: 180000 }, async () => {
  const page = await openPage(url, { width: 1440, height: 900 });
  try {
    await openDialog(page, KINDS);
    assert.deepEqual(await ports(page), START);
    assert.deepEqual(await page.eval(`[...document.querySelectorAll('#ports-dialog .assign-seg:has([data-ports-action])')].map((x) => x.textContent)`), ['Access VLAN', 'Set VLAN list', 'Add VLANs', 'Remove VLANs', 'Port profile']);
    await press(page, '#ports-dialog [data-pick="all"]');
    const before = await text(page);
    const vlans = (v) => async () => typeInto(page, '#ports-vlans', v);
    const all = (x) => ({ ...START, a1: x, a2: x, t1: x, t2: x, po1: x });
    const cases = [
      ['access', () => pickOption(page, '#ports-vlan', '20'), all('vlans: 20')],
      ['access', async () => { await pickOption(page, '#ports-vlan', 'other'); await typeInto(page, '#ports-vlan-other', '300'); }, all('vlans: 300')],
      ['trunk', vlans('1-100'), all('vlans: [1-100]')],
      ['trunk', async () => { await typeInto(page, '#ports-vlans', '30, 40'); await pickOption(page, '#ports-native', '40'); }, all('vlans: [30, 40], native: 40')],
      ['add', vlans('30-32'), { ...START, a1: 'vlans: [10, 30-32], native: 10', a2: 'vlans: [20, 30-32], native: 20', t1: 'vlans: [10, 20, 30-32]', t2: 'vlans: [10, 20, 30-32], native: 10', po1: 'vlans: [10, 20, 30-32]' }],
      ['remove', vlans('10'), { ...START, a1: '', t1: 'vlans: 20', t2: 'vlans: 20', po1: 'vlans: 20' }],
      ['remove', vlans('20'), { ...START, a2: '', t1: 'vlans: 10', t2: 'vlans: 10', po1: 'vlans: 10' }],
      ['remove', vlans('1-4094'), all('')],
      ['profile', () => pickOption(page, '#ports-profile', 'quiet'), Object.fromEntries(ALL.map((p) => [p, p === 'po1' ? START[p] : [START[p], 'profiles: [quiet]'].filter((x) => x).join(', ')]))],
    ];
    for (const [id, fill, want] of cases) {
      await action(page, id);
      await fill();
      assert.equal(await text(page), before, `${id}: nothing changes before Apply`);
      assert.equal(await enabled(page), true, `${id}: Apply is available: ${await page.eval(`document.querySelector('#ports-preview').textContent`)}`);
      await press(page, '#ports-apply');
      assert.deepEqual(await ports(page), want, id);
      assert.match(await page.eval(`document.querySelector('#ports-done').textContent`), /^\d ports of sw changed\.$/, id);
      assert.match(await page.eval(`document.querySelector('#ports-preview').textContent`), /^Applied:/, `${id}: what was written, not “nothing would change”`);
      await press(page, '#ports-undo');
      assert.equal(await text(page), before, `${id}: Undo`);
      assert.equal(await page.eval(`document.querySelector('#ports-undo').disabled`), true, `${id}: one step`);
    }
    // the ports that can't: named with the reason
    await action(page, 'add');
    await typeInto(page, '#ports-vlans', '30');
    const left = (await preview(page, 'left')).join(' | ');
    assert.match(left, /a routed port carries no VLAN \(r1\)/);
    assert.match(left, /a member of po1: it takes the VLANs of po1 \(m1–2\)/);
    // the ticked VLANs and the typed ones are one choice; a VLAN added is offered at once, and gone again after Undo
    await press(page, '#ports-trunk-list .assign-check:has([data-vlan="20"])');
    await page.eval(`document.querySelector('#ports-vlans').focus(), true`);
    await page.key('Enter', 'Enter', 13);
    assert.equal((await ports(page)).a1, 'vlans: [10, 20, 30], native: 10', 'Enter in the field applies');
    assert.equal(await page.eval(`!!document.querySelector('#ports-trunk-list [data-vlan="30"]')`), true);
    await page.key('z', 'KeyZ', 90, 2);
    assert.equal(await text(page), before, 'Ctrl+Z');
    assert.equal(await page.eval(`!!document.querySelector('#ports-trunk-list [data-vlan="30"]')`), false);
    // a VLAN chosen for access ports that Undo takes out of the model is chosen no more
    await press(page, '#ports-apply');
    await action(page, 'access');
    await pickOption(page, '#ports-vlan', '30');
    await press(page, '#ports-undo');
    assert.equal(await text(page), before);
    assert.deepEqual(await page.eval(`[document.querySelector('#ports-vlan').value, document.querySelector('#ports-preview').textContent, document.querySelector('#ports-apply').disabled]`), ['', 'Choose the VLAN.', true]);
    // Ctrl+Z also works from the dialog's own buttons
    await press(page, '#ports-dialog [data-port-switch="a1"]');
    assert.equal((await ports(page)).a1, 'admin_state: down, vlans: 10');
    await page.eval(`document.querySelector('#modal [data-value="cancel"]').focus(), true`);
    await page.key('z', 'KeyZ', 90, 2);
    assert.equal(await text(page), before, 'Ctrl+Z from Close');
  } finally {
    await page.close();
  }
});

test('the quick picks, the filter, a drag, the switches, Esc and Close, with real input', { skip, timeout: 180000 }, async () => {
  const page = await openPage(url, { width: 1440, height: 900 });
  // (more than 8 ports: the filter is there)
  const yaml = KINDS.replace(port('r1', ', routed: true'), port('r1', ', routed: true') + port('b1', ', vlans: 10') + port('b2', ', vlans: 10'));
  try {
    await openDialog(page, yaml);
    const before = await text(page);
    await press(page, '#ports-dialog [data-pick="trunks"]');
    assert.equal(await chosen(page), 't1,t2,m1,m2,po1', 'members have the aggregate’s mode');
    await press(page, '#ports-dialog [data-pick="uncabled"]');
    assert.equal(await chosen(page), 'a1,a2,t1,t2,r1,b1,b2,m1,m2');
    await press(page, '#ports-dialog [data-pick="none"]');
    assert.equal(await chosen(page), '');
    await pickOption(page, '#ports-pick-vlan', '10');
    assert.equal(await chosen(page), 'a1,b1,b2');
    await typeInto(page, '#ports-filter', 'trunk');
    assert.match(await page.eval(`document.querySelector('#ports-count').textContent`), /^3 of 10 ports chosen \(3 hidden by the filter\), 5 shown$/);
    await press(page, '#ports-dialog [data-pick="all"]');
    assert.equal(await chosen(page), 't1,t2,m1,m2,po1', 'All: the ports shown');
    await typeInto(page, '#ports-filter', '');
    // a drag chooses the run
    await press(page, '#ports-dialog [data-pick="none"]');
    const mid = (p) => page.eval(`(() => { const r = document.querySelector('#ports-dialog [data-port="${p}"]').getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; })()`);
    const [from, to] = [await mid('a1'), await mid('t1')];
    await page.mouse('mousePressed', from.x, from.y, 'left');
    for (let k = 1; k <= 6; k++) await page.mouse('mouseMoved', from.x + ((to.x - from.x) * k) / 6, to.y, 'left');
    await page.mouse('mouseReleased', to.x, to.y, 'left');
    await page.settle();
    assert.equal(await chosen(page), 'a1,a2,t1', 'dragged');
    await press(page, '#ports-dialog [data-port="r1"]', { modifiers: 8 });
    assert.equal(await chosen(page), 'a1,a2,t1,t2,r1', 'Shift+click');
    // the switches: any port, an aggregate too, and back on
    for (const p of ['a1', 'r1', 'm1', 'po1']) {
      const line = async () => (await ports(page))[p];
      await press(page, `#ports-dialog [data-port-switch="${p}"]`);
      assert.match(await line(), /admin_state: down/, p);
      await press(page, `#ports-dialog [data-port-switch="${p}"]`);
      assert.match(await line(), /admin_state: up/, p);
      await press(page, '#ports-undo');
      await press(page, '#ports-undo');
      assert.equal(await text(page), before, `${p}: undone`);
    }
    // the quick picks follow the model: no trunk left, then a new access VLAN
    await press(page, '#ports-dialog [data-pick="all"]');
    await action(page, 'access');
    await pickOption(page, '#ports-vlan', '20');
    await press(page, '#ports-apply');
    assert.equal(await page.eval(`document.querySelector('#ports-dialog [data-pick="trunks"]').checkVisibility()`), false, 'no trunk is left to choose');
    assert.deepEqual(await page.eval(`[...document.querySelector('#ports-pick-vlan').options].map((o) => o.value)`), ['', '20']);
    const after = await text(page);
    // Esc and Close leave the applied change, and write nothing of what was only chosen
    await action(page, 'remove');
    await typeInto(page, '#ports-vlans', '20');
    await page.key('Escape', 'Escape', 27);
    await waitFor(page, `!document.querySelector('#modal[open]')`, 'Esc');
    assert.equal(await text(page), after);
    await page.eval(`netatlas.runCommand('edit.bulk-ports')`);
    await waitFor(page, `document.querySelector('#modal[open] #ports-dialog')`, 'the dialog again');
    await press(page, '#modal [data-value="cancel"]');
    await waitFor(page, `!document.querySelector('#modal[open]')`, 'Close');
    assert.equal(await text(page), after);
    await page.eval(`netatlas.undo(), true`);
    assert.equal(await text(page), before, 'the change was one step of the model');
  } finally {
    await page.close();
  }
});

test('why Apply is unavailable, and what it did, can be read next to it: 52 ports in a small window, VLANs 1-100', { skip, timeout: 120000 }, async () => {
  const yaml = `netatlas: 1\ntitle: big\ndevices:\n  - id: sw\n    type: switch\n    interfaces:\n${Array.from({ length: 52 }, (_, k) => port(`Gi1/0/${k + 1}`, ', vlans: 10')).join('')}`;
  for (const size of [{ width: 1366, height: 650 }, { width: 390, height: 640 }]) {
    const page = await openPage(url, size);
    try {
      await openDialog(page, yaml);
      /** the message's text, once it is on screen, uncovered and right above the buttons */
      const said = (id) => page.eval(`(() => { const e = document.getElementById(${jsLiteral(id)}); const r = e.getBoundingClientRect(); const h = document.elementFromPoint(r.x + 12, r.y + 12); const b = document.querySelector('#ports-apply').getBoundingClientRect(); return (h && (h === e || e.contains(h)) && r.bottom <= b.top && b.bottom <= innerHeight ? '' : 'NOT SHOWN ') + e.textContent; })()`);
      assert.equal(await said('ports-preview'), 'Choose the ports to change.');
      await press(page, '#ports-dialog [data-pick="all"]');
      await action(page, 'trunk');
      assert.equal(await said('ports-preview'), 'Choose the VLANs of the trunk.');
      for (const [typed, why] of [['1..100', /“1\.\.100” is not a VLAN ID \(1–4094\) or a range such as 100-110/], ['1-5000', /“1-5000” is not a VLAN ID: they go from 1 to 4094/], ['1-', /“1-” is not a VLAN ID/], ['100-1', /ends before it starts/], ['7', /A trunk carries two or more VLANs/]]) {
        await typeInto(page, '#ports-vlans', typed);
        assert.equal(await enabled(page), false, typed);
        const now = await said('ports-preview');
        assert.match(now, why, typed);
        assert.doesNotMatch(now, /NOT SHOWN/, typed);
      }
      for (const typed of ['1-100', '1 - 100', '1\u2013100', '1\u2011100', '1-50; 51-100']) {
        await typeInto(page, '#ports-vlans', typed);
        assert.equal(await enabled(page), true, typed);
        assert.equal(await said('ports-preview'), '52 ports: access 10 → trunk 1-100 (Gi1/0/1–52)', typed);
        assert.equal(await page.eval(`(() => { const e = document.querySelector('#ports-vlans'); const r = e.getBoundingClientRect(); return document.activeElement === e && document.elementFromPoint(r.x + 10, r.bottom - 3) === e; })()`), true, `${typed}: the field stays in view`);
      }
      await press(page, '#ports-apply');
      assert.equal((await text(page)).match(/vlans: \[1-100\]/g)?.length, 52, 'written on every port, with no network for them');
      assert.equal(await said('ports-done'), '52 ports of sw changed.');
      assert.match(await said('ports-preview'), /^Applied:52 ports: /);
    } finally {
      await page.close();
    }
  }
});

test('a device without VLANs and port profiles: its ports are switched on and off, and there is nothing to apply', { skip, timeout: 120000 }, async () => {
  const page = await openPage(url, { width: 1440, height: 900 });
  try {
    await openDialog(page, 'netatlas: 1\ndevices:\n  - {id: sw, type: ids_ips, interfaces: [{id: p1}, {id: p2}]}\n');
    assert.deepEqual(await page.eval(`[!!document.querySelector('#ports-apply'), document.querySelectorAll('[data-ports-action]').length, !!document.querySelector('#ports-preview')]`), [false, 0, false]);
    await press(page, '#ports-dialog [data-port-switch="p2"]');
    assert.match(await text(page), /id: p2, admin_state: down/);
    assert.equal(await page.eval(`document.querySelector('#ports-done').textContent`), 'p2 is disabled.');
  } finally {
    await page.close();
  }
});
