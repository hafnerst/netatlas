// The Edit form of satellite time and position (ui/form-gnss.ts), in headless Chrome/Edge/Chromium through the DevTools
// protocol; skipped without one: a receiver and an antenna are set up through their fields, a clock's references are
// ordered by their arrows, a key that is no reference is not written, and looking at a form writes nothing.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { root, jsLiteral } from './helpers.mjs';
import { findBrowser } from '../scripts/browser-selftest.mjs';
import { openPage } from '../scripts/cdp.mjs';

const url = pathToFileURL(join(root, 'build', 'netatlas-test.html')).href;
const skip = findBrowser() ? false : 'no Chromium-based browser found (set NETATLAS_BROWSER)';

const MODEL = `netatlas: 1
devices:
  - {id: ant, type: sensor, kind: gnss_antenna, interfaces: [{id: rf, stack: opaque}]}
  - {id: rx, type: gnss_receiver, services: {ntp: {stratum: 1}}, interfaces: [{id: eth0, ip: 10.0.0.1/24}, {id: rf, stack: opaque}, {id: usb, stack: opaque}]}
  - {id: tc, type: switch, services: {ptp: {clock: transparent, profile: default_e2e_udp4, interfaces: [p1, p2]}}, interfaces: [{id: p1, vlans: 1}, {id: p2, vlans: 1}]}
interconnects:
  - {id: c1, class: signal, technology: {name: Coax}, topology: point_to_point, endpoints: [{port: "ant:rf", role: peer, data: send}, {port: "rx:rf", role: peer, data: receive}]}
`;

test('a receiver, an antenna and a clock’s references in the Edit form', { skip, timeout: 120000 }, async () => {
  const page = await openPage(url, { width: 1440, height: 900 });
  try {
    await page.eval(`localStorage.clear(), sessionStorage.clear(), netatlas.loadText(${jsLiteral(MODEL)}, 'gnss.yaml', 'file'), netatlas.showTab('edit'), true`);
    await page.settle(250);
    assert.equal(await page.eval(`netatlas.mdoc.entities('device').length`), 3, 'the model opened');
    const q = (sel, js) => page.eval(`(() => { const c = document.querySelector(${jsLiteral('#side-body ' + sel)}); return ${js}; })()`);
    const has = (sel) => q(sel, '!!c');
    const at = (p) => `[data-p=${jsLiteral(JSON.stringify(p))}]`;
    const text = (sel) => q(sel, 'c ? c.textContent : null');
    const yaml = () => page.eval('netatlas.exportText()');
    const set = async (p, value) => {
      assert.ok(await has(at(p)), `the field ${p.join('.')} is there`);
      await q(at(p), `(c.value = ${jsLiteral(value)}, c.dispatchEvent(new Event('change', { bubbles: true })), true)`);
      await page.settle(40);
    };
    const press = async (sel) => {
      assert.ok(await has(sel), sel);
      await q(sel, '(c.click(), true)');
      await page.settle(40);
    };
    const on = async (id) => {
      await page.eval(`netatlas.select('device:${id}'), true`);
      await page.settle(60);
    };
    const state = (name) => text(`[data-derived="${name}"] .derived-body`);
    const y0 = await yaml();

    // ---- the antenna, and what a port carries
    await on('ant');
    assert.equal(await text('[data-cat="antenna"] .fold-sum'), 'nothing stated');
    const ant = ['devices', 0, 'antenna'];
    assert.equal(await has(at(ant.concat('powered_by'))), false, 'only an amplifier needs power');
    assert.match(await state('antenna-feeds'), /no receiver/);
    await on('tc');
    assert.equal(await has('[data-group="clock-ref-ptp"]'), false, 'a transparent clock keeps no time');
    assert.equal(await yaml(), y0, 'looking at the forms writes nothing');
    await on('ant');
    await set(ant.concat('type'), 'choke_ring');
    await set(ant.concat('gain_db'), '38.5');
    await set(ant.concat('lna'), 'true');
    await set(ant.concat('powered_by'), 'rf');
    await set(['devices', 0, 'interfaces', 0, 'signal_role'], 'gnss_rf');
    assert.equal(await text('[data-cat="antenna"] .fold-sum'), 'Choke ring · amplifier, powered over its RF cable');
    assert.match(await text('[data-iface="rf"] .card-title'), /Opaque port · GNSS antenna signal/);

    // ---- the receiver
    await on('rx');
    const rx = ['devices', 1, 'services', 'gnss'];
    assert.equal(await has('[data-cat="gnss"] [role="switch"]'), false, 'nothing written: nothing to turn off');
    await set(['devices', 1, 'interfaces', 1, 'signal_role'], 'gnss_rf');
    await set(rx.concat('mode'), 'timing');
    assert.ok(await has('[data-cat="gnss"] [role="switch"]'));
    await set(rx.concat('constellations'), 'galileo');
    await set(rx.concat('position', 'lat'), '52.5');
    assert.equal(await has(at(rx.concat('survey_in'))), false, 'a fixed position or a survey-in');
    await set(rx.concat('position', 'lon'), '13.4');
    assert.match(await state('gnss-signal'), /receives satellites over ant/);
    const key = rx.concat('secure', 'key');
    await set(rx.concat('secure', 'mode'), 'm_code');
    await set(key, 'S3cretKeyMaterial');
    assert.doesNotMatch(await yaml(), /S3cret/, 'a key itself is not written');
    await set(key, 'vault:gnss/rx#key');
    assert.match(await yaml(), /key: "?vault:gnss\/rx#key/);
    assert.doesNotMatch(await text('[data-group="gnss-secure"]'), /vault:gnss\/rx/, 'only that it is set');

    // ---- the clock's references
    const ref = ['devices', 1, 'services', 'ntp', 'reference'];
    await press(`[data-act="add-svc-item"]${at(ref)}`);
    await set(ref.concat(0, 'kind'), 'free_running');
    assert.equal(await has(at(ref.concat(0, 'via'))), false, 'free running comes in at no port');
    await press(`[data-act="add-svc-item"]${at(ref)}`);
    await set(ref.concat(1, 'kind'), 'gnss');
    assert.match(await q(at(ref.concat(1, 'via')), 'c.options[1].textContent'), /^rf · GNSS antenna signal/, 'the port that carries it first');
    await press(`[data-act="move-up"]${at(ref.concat(1))}`);
    await set(['devices', 1, 'services', 'ntp', 'holdover'], '4h');
    assert.match(await yaml(), /reference:[^\]]*kind: gnss[^\]]*kind: free_running/);
    assert.match(await state('clock-ntp'), /has its reference.*still stratum 1 for 4h, then stratum 16/);
    assert.match(await state('gnss-time'), /^rx$/);
    assert.equal(await page.eval('netatlas.mdoc.errors.length'), 0, await page.eval('netatlas.mdoc.errors.map((x) => x.message).join()'));
    const long = await page.eval(`Array.from(document.querySelectorAll('#side-body [data-cat="gnss"] .help, #side-body [data-group="clock-ref-ntp"] .help'), (x) => x.textContent).filter((x) => x.length > 90)`);
    assert.deepEqual(long, [], 'its hints stay at 90 characters');

    // ---- the date of the model
    await page.eval(`netatlas.editor.sel = { kind: 'document', index: 0 }, netatlas.showTab('edit'), true`);
    await page.settle(80);
    await set(['as_of'], '2027-01-31');
    assert.match(await yaml(), /as_of: "?2027-01-31/);
  } finally {
    await page.close();
  }
});
