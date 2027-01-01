// Interconnects in Analyze → On / off (headless Chrome/Edge/Chromium through the DevTools protocol; skipped without one):
// a power line and a signal line switched in the list, by a click on the line, with Space and with the diagram's ring; the
// chip, the marks (dashed red), the lines under What breaks, the weak spot's switch, undo; a model without one has no chip.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { jsLiteral, root } from './helpers.mjs';
import { findBrowser } from '../scripts/browser-selftest.mjs';
import { openPage } from '../scripts/cdp.mjs';

const url = pathToFileURL(join(root, 'build', 'netatlas-test.html')).href;
const skip = findBrowser() ? false : 'no Chromium-based browser found (set NETATLAS_BROWSER)';

const RIG = `netatlas: 1
title: rig
devices:
  - {id: mc, type: system, purpose: host, interfaces: [{id: t, stack: opaque}, {id: pw, stack: opaque}]}
  - {id: las, type: system, purpose: host, interfaces: [{id: t, stack: opaque}]}
  - {id: scope, type: system, purpose: host, interfaces: [{id: t, stack: opaque}]}
  - {id: psu, type: power, interfaces: [{id: o, stack: opaque}]}
interconnects:
  - {id: trig, class: signal, topology: shared, technology: {name: TTL trigger}, endpoints: [{port: "mc:t", data: send}, {port: "las:t", data: receive}, {port: "scope:t", role: monitor}]}
  - {id: pw, class: power, topology: point_to_point, technology: {name: 24 V DC}, endpoints: [{port: "psu:o", role: supply}, {port: "mc:pw", role: load}]}
`;

for (const theme of ['light', 'dark']) {
  test(`${theme}: a power line and a signal line are switched off and on like a cable, and say what goes with them`, { skip, timeout: 240000 }, async () => {
    const page = await openPage(url, { width: 1440, height: 900 });
    try {
      await page.settle(150);
      await page.eval(`localStorage.clear(), netatlas.theme.set('${theme}'), netatlas.loadText(${jsLiteral(RIG)}, 'rig.yaml'), netatlas.setView('physical'), netatlas.openAnalyze(), netatlas.fit(), true`);
      await page.settle(300);
      const off = () => page.eval(`netatlas.offRefs()`);
      const text = (s) => page.eval(`(() => { const e = document.querySelector(${jsLiteral(s)}); return e ? e.textContent : null; })()`);
      // the list: named by what they are, counted in their own chip
      assert.equal(await text('[data-onoff-chip="nonip"]'), 'Non-IP 2');
      assert.equal(await text('[data-onoff-chip="cables"]'), 'Cables 0');
      await page.eval(`document.querySelector('[data-onoff-chip="nonip"]').click(), true`);
      await page.settle(100);
      assert.deepEqual(await page.eval(`Array.from(document.querySelectorAll('#onoff-list [role="switch"]')).map((b) => b.getAttribute('aria-label'))`), ['power line pw, on', 'signal line trig, on']);
      // the power line in the list
      await page.eval(`document.querySelector('[data-onoff="interconnect:pw"]').click(), true`);
      await page.settle(250);
      assert.deepEqual(await off(), ['interconnect:pw']);
      assert.match(await text('#onoff-sentence'), /^With pw off: 1 device lost \(mc\), without power; signals lost for 2 devices\.$/);
      assert.equal(await text('[data-onoff-wires]'), 'TTL trigger signal lost for 2 devices (las from mc; scope from mc)');
      assert.match(await text('#onoff-live'), /power line pw/);
      const mark = await page.eval(`(() => { const g = document.querySelector('#canvas g.ic[data-ref="interconnect:pw"]'); const s = getComputedStyle(g.querySelector('.ic-line')); const probe = document.createElement('i'); probe.style.color = 'var(--error)'; document.body.appendChild(probe); const err = getComputedStyle(probe).color; probe.remove(); return { off: g.classList.contains('an-off'), red: s.stroke === err, dash: s.strokeDasharray, lost: document.querySelector('#canvas .node[data-ref="device:mc"]').classList.contains('an-lost') }; })()`);
      assert.deepEqual([mark.off, mark.red, mark.lost], [true, true, true]);
      assert.match(mark.dash, /^2(px)?,? 6/);
      await page.eval('netatlas.undo(), true');
      await page.settle(150);
      assert.deepEqual(await off(), []);
      // a real click on the line
      const at = await page.eval(`(() => { const p = document.querySelector('#canvas g.ic[data-ref="interconnect:pw"] .ic-line'); const q = p.getPointAtLength(p.getTotalLength() * 0.3).matrixTransform(p.getScreenCTM()); return { x: q.x, y: q.y }; })()`);
      await page.mouse('mouseMoved', at.x, at.y);
      await page.mouse('mousePressed', at.x, at.y, 'left');
      await page.mouse('mouseReleased', at.x, at.y, 'left');
      await page.settle(200);
      assert.deepEqual(await off(), ['interconnect:pw'], 'a click on the line');
      // the right-click menu turns it on again, and holds nothing that edits
      await page.mouse('mousePressed', at.x, at.y, 'right');
      await page.mouse('mouseReleased', at.x, at.y, 'right');
      await page.settle(100);
      const menu = () => page.eval(`Array.from(document.querySelectorAll('#cable-menu [role="menuitem"]')).map((b) => b.textContent)`);
      assert.deepEqual(await menu(), ['Turn on']);
      await page.key('Enter');
      await page.settle(150);
      assert.deepEqual([await off(), await menu()], [[], []]);
      assert.equal(await page.eval(`netatlas.toggleSelectionOff()`), true);
      assert.deepEqual(await off(), ['interconnect:pw'], 'Space turns it off');
      // Space on the selection puts it back; the ring and Enter switch the bus
      assert.equal(await page.eval(`netatlas.selectionSwitchable() && netatlas.toggleSelectionOff()`), true);
      assert.deepEqual(await off(), []);
      await page.eval(`document.getElementById('canvas').focus(), true`);
      await page.key('Home');
      for (let i = 0; i < 12 && (await page.eval('netatlas.keys.ref')) !== 'interconnect:trig'; i++) await page.key('PageDown');
      assert.equal(await page.eval('netatlas.keys.ref'), 'interconnect:trig');
      await page.key('Enter');
      await page.settle(200);
      assert.deepEqual(await off(), ['interconnect:trig']);
      assert.equal(await page.eval(`getComputedStyle(document.querySelector('#canvas g.ic.bus[data-ref="interconnect:trig"] .ic-bar')).strokeDasharray.replace(/px/g, '')`), '2, 6', 'the bar of a bus too');
      assert.match(await text('#onoff-sentence'), /signals lost for 2 devices/);
      // Shift+F10 on the ring opens the same menu
      await page.key('F10', 'F10', 121, 8);
      await page.settle(80);
      assert.deepEqual(await menu(), ['Turn on']);
      await page.key('Escape', 'Escape', 27);
      assert.deepEqual([await menu(), await page.eval('document.activeElement.id')], [[], 'canvas']);
      // the weak spot turns it on again
      const row = `[data-weak-row="interconnect:trig"]`;
      assert.match(await text(row), /^Signal line trig data or a signal lost for 2 devices/);
      await page.eval(`document.querySelector(${jsLiteral(row + ' button')}).click(), true`);
      await page.settle(200);
      assert.deepEqual(await off(), []);
      // without an interconnect there is no such chip
      await page.eval(`netatlas.loadText('netatlas: 1\\ntitle: t\\ndevices:\\n  - {id: a, type: router, interfaces: [{id: e, ip: 10.0.0.1/24}]}\\n  - {id: b, type: router, interfaces: [{id: e, ip: 10.0.0.2/24}]}\\nlinks:\\n  - {id: l, a: "a:e", b: "b:e"}\\n', 't.yaml'), netatlas.openAnalyze(), true`);
      await page.settle(200);
      assert.equal(await text('[data-onoff-chip="nonip"]'), null);
    } finally {
      await page.close();
    }
  });
}
