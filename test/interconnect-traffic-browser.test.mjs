// An interconnect's illustrative data (`traffic:`) in the Edit tab (headless Chrome/Edge/Chromium through the DevTools
// protocol; skipped without one): added, every key edited, problems at their fields, a recipient the data can't reach
// named with its reason, removed again, and a way out on a signal line.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { root } from './helpers.mjs';
import { findBrowser } from '../scripts/browser-selftest.mjs';
import { openPage } from '../scripts/cdp.mjs';

const url = pathToFileURL(join(root, 'build', 'netatlas-test.html')).href;
const skip = findBrowser() ? false : 'no Chromium-based browser found (set NETATLAS_BROWSER)';

const START = `netatlas: 1
title: bus
devices:
  - {id: ctl, type: system, purpose: host, interfaces: [{id: p, stack: opaque}]}
  - {id: m1, type: system, purpose: host, interfaces: [{id: p, stack: opaque}, {id: q, stack: opaque}], opaque_transit: [{ports: [p, q]}]}
  - {id: m2, type: system, purpose: host, interfaces: [{id: p, stack: opaque}]}
  - {id: far, type: system, purpose: host, interfaces: [{id: p, stack: opaque}]}
interconnects:
  - id: bus
    topology: shared
    technology: {name: RS-485}
    access: controller_target
    endpoints: [{port: "ctl:p", role: controller}, {port: "m1:p", role: target}, {port: "m2:p", role: target, data: send}]
  - {id: on, topology: point_to_point, technology: {name: RS-485}, endpoints: [{port: "m1:q"}, {port: "far:p"}]}
`;

const T = (...k) => JSON.stringify(['interconnects', 0, 'traffic', ...k]);

async function withPage(text, fn) {
  const page = await openPage(url, { width: 1440, height: 900 });
  try {
    await page.settle(150);
    await page.call((t) => (localStorage.clear(), netatlas.loadText(t, 'bus.yaml'), netatlas.setView('physical'), netatlas.select('interconnect:bus'), netatlas.showTab('edit'), true), text);
    await page.settle(200);
    const ui = {
      page,
      change: async (p, v) => {
        await page.call((p, v) => {
          const e = Array.from(document.querySelectorAll('#side [data-t]')).find((x) => x.getAttribute('data-p') === p);
          if (!e) throw new Error('no field ' + p);
          if (e.disabled) throw new Error('disabled ' + p);
          e.value = v;
          if (e.value !== v) throw new Error(`no choice ${v} at ${p}`);
          e.dispatchEvent(new Event('change', { bubbles: true }));
          return true;
        }, p, v);
        await page.settle(120);
      },
      click: async (s) => {
        await page.call((s) => {
          const e = document.querySelector('#side ' + s);
          if (!e) throw new Error('no ' + s);
          e.click();
          return true;
        }, s);
        await page.settle(120);
      },
      traffic: () => page.eval(`JSON.parse(JSON.stringify(netatlas.session.model.index.interconnects.get('bus').traffic.map(({ line, ...x }) => x)))`),
      yaml: () => page.eval('netatlas.exportText()'),
    };
    await fn(ui);
  } finally {
    await page.close();
  }
}

test('illustrative data through the Edit tab: a working transfer added with the focus in it, every key set, an unreachable recipient explained, problems at their field, removed without a trace', { skip, timeout: 240000 }, async () => {
  await withPage(START, async ({ page, change, click, traffic, yaml }) => {
    const cards = () => page.eval(`document.querySelectorAll('#side .ic-transfer').length`);
    assert.equal(await page.eval(`document.querySelector('#side [data-group="ic-traffic"]').open`), false, 'folded while there is none');
    await click('[data-act="ic-transfer-add"]');
    assert.deepEqual(await traffic(), [{ initiator: 'ctl:p', from: 'ctl:p', to: ['m1:p'], interval: 1000, size: 64 }]);
    assert.equal(await page.eval(`document.activeElement.getAttribute('data-p')`), T(0, 'initiator'), 'the focus is in the new transfer');
    assert.equal(await page.eval(`document.querySelectorAll('#side .ic-refused').length`), 0, 'it runs as it is');
    // a recipient behind the transit device; one that only sends is refused by the rule the simulation asks
    await change(T(0, 'to'), 'far:p');
    await change(T(0, 'to'), 'm2:p');
    assert.deepEqual(await page.eval(`Array.from(document.querySelectorAll('#side .ic-refused')).map((e) => e.textContent)`), ['Never arrives at m2:p: m2:p only sends on bus.']);
    await click('[data-act="ic-entry-del"][aria-label$="recipient m2:p"]');
    await change(T(0, 'interval'), '250ms');
    await change(T(0, 'count'), '7');
    await change(T(0, 'size'), '16');
    assert.deepEqual(await traffic(), [{ initiator: 'ctl:p', from: 'ctl:p', to: ['m1:p', 'far:p'], interval: 250, count: 7, size: 16 }]);
    // a second one: a controller reads a target
    await click('[data-act="ic-transfer-add"]');
    await change(T(1, 'from'), 'm2:p');
    await change(T(1, 'to'), 'ctl:p');
    await click('[data-act="ic-entry-del"][aria-label="Transfer 2: remove the recipient m1:p"]');
    assert.deepEqual((await traffic())[1], { initiator: 'ctl:p', from: 'm2:p', to: ['ctl:p'], interval: 1000, size: 64 });
    assert.equal(await page.eval(`document.querySelectorAll('#side .ic-refused').length`), 0);
    // a wrong value: said once, at its field, and nowhere else
    await change(T(1, 'interval'), '5ms');
    const at = await page.call((p) => {
      const f = Array.from(document.querySelectorAll('#side input')).find((x) => x.getAttribute('data-p') === p);
      return { invalid: f.getAttribute('aria-invalid'), said: f.getAttribute('aria-describedby').split(' ').map((i) => document.getElementById(i).textContent).join('|'), all: document.querySelectorAll('#side [data-shown-issue]').length };
    }, T(1, 'interval'));
    assert.equal(at.invalid, 'true');
    assert.match(at.said, /Interval must be from 100 ?ms/);
    assert.equal(at.all, 1);
    await page.eval('netatlas.undo(), true');
    await page.settle(120);
    assert.equal((await traffic()).length, 2);
    // both removed: nothing of the block is left
    await click('[data-act="ic-entry-del"][aria-label="Remove transfer 2"]');
    assert.equal(await cards(), 1);
    await click('[data-act="ic-entry-del"][aria-label="Remove transfer 1"]');
    assert.equal(await cards(), 0);
    assert.doesNotMatch(await yaml(), /traffic/);
  });
});

test('on a signal line, written data is said to be wrong and has its Remove', { skip, timeout: 240000 }, async () => {
  const WITH = START.replace('  - {id: on,', '    traffic: [{initiator: "ctl:p", to: "m1:p", interval: 1s}]\n  - {id: on,');
  const SIGNAL = WITH.replace('    access: controller_target\n', '    class: signal\n').replace('role: controller}', 'data: send}').replace('role: target}', 'data: receive}').replace('role: target, data: send}', 'data: receive}');
  await withPage(SIGNAL, async ({ page, click, yaml }) => {
    assert.match(await page.eval(`document.querySelector('#side [data-group="ic-traffic"]').textContent`), /a signal interconnect has no traffic/);
    await click('[data-group="ic-traffic"] [data-act="del-item"]');
    assert.doesNotMatch(await yaml(), /traffic/);
    assert.equal(await page.eval(`document.querySelectorAll('#side [data-group="ic-traffic"]').length`), 0);
  });
});
