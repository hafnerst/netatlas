// The Edit form of the security devices (EDIT-UX2; ui/form-security.ts, ui/vpn-card.ts vpnPart), in headless
// Chrome/Edge/Chromium through the DevTools protocol; skipped without one: the main function has no switch and writes
// nothing until a field is filled in, its fields fit the mode, what a data port can't use is hidden unless written,
// and a transparent firewall is not offered Layer 3 settings.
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
  - {id: ips, type: ids_ips, mode: inline, management: [mg], port_pairs: [{a: n, b: s}], interfaces: [n, s, {id: mg, ip: 10.9.0.2/24}]}
  - {id: ids, type: ids_ips, mode: passive, services: {inspection: {block: [tcp/23]}}, interfaces: [cap]}
  - {id: old, type: ids_ips, mode: inline, port_pairs: [{a: n, b: s, copy: [c]}], interfaces: [{id: n, ip: 10.8.0.1/24, vlans: 7}, s, c]}
  - {id: vg, type: vpn_gateway, interfaces: [{id: wan, ip: 198.51.100.1/24}]}
  - {id: sg, type: security_gateway, interfaces: [r, b]}
  - id: sg2
    type: security_gateway
    services:
      separation:
        implementation: filtering_router
        domains: [{name: Red, interfaces: [r]}, {name: Black, interfaces: [b]}]
        directions: [{from: Red, to: Black}]
        rules: [{id: web, from: Red, to: Black, source: any, destination: 10.2.0.80, protocol: tcp, ports: "443"}]
    interfaces: [{id: r, ip: 10.1.0.1/24}, {id: b, ip: 10.2.0.1/24}]
  - {id: tfw, type: firewall, mode: transparent, management: [mg], policy: {enabled: false}, interfaces: [a, b, {id: mg, ip: 10.9.0.3/24}]}
  - {id: tfs, type: firewall, mode: transparent, settings: {security: {ip_options: drop}}, interfaces: [a, b]}
  - {id: rfw, type: firewall, policy: {enabled: true, default_action: deny, zones: [{name: lan, interfaces: [a]}]}, interfaces: [a, b]}
`;

test('the security devices’ Edit forms', { skip, timeout: 180000 }, async () => {
  const page = await openPage(url, { width: 1440, height: 900 });
  try {
    await page.eval(`localStorage.clear(), sessionStorage.clear(), netatlas.loadText(${jsLiteral(MODEL)}, 'sec.yaml', 'file'), netatlas.showTab('edit'), true`);
    await page.settle(250);
    assert.equal(await page.eval(`netatlas.mdoc.entities('device').length`), 9, 'the model opened');
    const yaml0 = await page.eval('netatlas.exportText()');
    const on = async (id) => {
      await page.eval(`netatlas.select('device:${id}'), true`);
      await page.settle();
      assert.equal(await page.eval(`netatlas.mdoc.text(['devices', netatlas.mdoc.entities('device').findIndex((x) => x.id === ${jsLiteral(id)}), 'id'])`), id);
      assert.ok(await has(`[data-p=${jsLiteral(JSON.stringify(['devices', await page.eval(`netatlas.mdoc.entities('device').findIndex((x) => x.id === ${jsLiteral(id)})`), 'id']))}]`), `the form of ${id} is drawn`);
    };
    const has = (sel) => page.eval(`!!document.querySelector(${jsLiteral('#side-body ' + sel)})`);
    const text = (sel) => page.eval(`(document.querySelector(${jsLiteral('#side-body ' + sel)}) || { textContent: '' }).textContent`);
    const labels = (sel) => page.eval(`Array.from(document.querySelectorAll(${jsLiteral('#side-body ' + sel + ' .field > label')}), (x) => x.textContent.trim())`);
    const port = (dev, id) => `[data-iface="${id}"]`;
    // set a control's value as a person does
    const set = async (sel, value) => {
      await page.eval(`(() => { const c = document.querySelector(${jsLiteral('#side-body ' + sel)}); c.value = ${jsLiteral(value)}; c.dispatchEvent(new Event('change', { bubbles: true })); return true; })()`);
      await page.settle(60);
    };

    const cat = (key) => page.eval(`(() => { const w = document.querySelector('#side-body .cat-wrap[data-cat="${key}"]'); if (!w) return null; const f = w.querySelector('.fold-sum'); return { sum: f.textContent, warn: f.classList.contains('warn'), chip: (w.querySelector('.cat-chip') || { textContent: '' }).textContent }; })()`);
    const order = () => page.eval(`Array.from(document.querySelectorAll('#side-body .cat-wrap'), (x) => x.getAttribute('data-cat'))`);

    // ---- IDS/IPS
    await on('ips');
    assert.deepEqual(await order(), ['inspection', 'ifaces', 'config', 'other'], 'the main function first; no empty category');
    assert.deepEqual(await cat('inspection'), { sum: 'no block list: passes everything', warn: true, chip: 'Built in' });
    assert.match((await cat('ifaces')).sum, /managed by mg$/);
    // it switches no VLAN: Edit several ports has their state only
    await page.eval(`document.querySelector('#side-body [data-command="edit.bulk-ports"]').click(), true`);
    await page.settle(80);
    assert.deepEqual(await page.eval(`Array.from(document.querySelectorAll('#ports-dialog [data-ports-action]'), (x) => x.getAttribute('data-ports-action'))`), ['state'], 'no VLAN action');
    await page.eval(`document.querySelector('#modal [data-value="cancel"]').click(), true`);
    await page.settle(80);
    assert.ok((await labels('[data-group="inspection"]')).includes('Block'), 'inline: Block');
    assert.equal(await has('[data-group="inspection"] [role="switch"]'), false, 'built in: no switch');
    assert.equal(await has('[data-group="port-pairs"] .pair-card'), true);
    assert.equal((await labels('[data-group="port-pairs"]')).includes('Copy to'), false, 'Copy to is never valid here');
    assert.equal(await has(`${port('ips', 'n')} [data-p$='"ip"]']`), false, 'a data port offers no address');
    assert.equal(await has(`${port('ips', 'mg')} [data-p$='"ip"]']`), true, 'a management interface does');
    assert.equal(await page.eval('netatlas.exportText()'), yaml0, 'showing the form writes nothing');
    await set(`[data-group="inspection"] [data-t="list-append"]`, 'tcp/23');
    assert.match(await page.eval('netatlas.exportText()'), /id: ips[\s\S]*?inspection:[\s\S]*?tcp\/23[\s\S]*?id: ids/, 'the first entry writes the block');
    await page.eval(`document.getElementById('btn-undo').click(), true`);
    await page.settle(60);
    assert.equal(await page.eval('netatlas.exportText()'), yaml0, 'one undo step');
    await on('ids');
    assert.deepEqual(await cat('inspection'), { sum: 'alerts on tcp/23', warn: false, chip: 'Built in' });
    assert.match((await cat('ifaces')).sum, /no management interface$/);
    assert.ok((await labels('[data-group="inspection"]')).includes('Alert on'), 'passive: Alert on');
    await on('old');
    assert.ok((await labels('[data-group="port-pairs"]')).includes('Copy to'), 'written: shown, to remove it');
    assert.equal(await has(`${port('old', 'n')} [data-p$='"ip"]']`), true, 'a written address too');

    // ---- VPN gateway
    await on('vg');
    assert.equal((await order())[0], 'vpn');
    assert.deepEqual(await cat('vpn'), { sum: 'operation and technology not chosen', warn: true, chip: 'Built in' });
    assert.deepEqual((await labels('[data-group="vpn"]')).slice(0, 2), ['Operation *', 'Technology *'], 'the two choices at once');
    assert.equal(await has('[data-group="vpn"] [role="switch"]'), false, 'built in: no switch');
    assert.match(await text('[data-group="vpn"]'), /needs the configuration of its VPN/, 'the missing VPN is said at its fields');
    await set(`[data-group="vpn"] select[data-p$='"operation"]']`, 'remote_access');
    assert.match(await page.eval('netatlas.exportText()'), /vpn: \{operation: remote_access\}/);
    assert.ok((await labels('[data-group="vpn"]')).includes('Listener *'));

    // ---- Security gateway
    await on('sg');
    assert.deepEqual(await cat('separation'), { sum: 'implementation not chosen: transfers nothing', warn: true, chip: 'Built in' });
    assert.match(await text('[data-group="separation"]'), /needs its Domain separation/, 'at the implementation, not in the header box');
    await on('sg2');
    assert.deepEqual(await cat('separation'), { sum: 'Filtering router · Red → Black · 1 rule', warn: false, chip: 'Built in' });
    const rule = await page.eval(`(() => { const r = document.querySelector('#side-body details.rule-card'); return r && { open: r.open, title: r.querySelector('.card-title').textContent }; })()`);
    assert.deepEqual(rule, { open: false, title: '1. web · Red → Black · tcp/443' }, 'a rule is one line');

    // ---- firewalls
    await on('tfw');
    assert.equal((await order())[0], 'policy');
    assert.deepEqual(await cat('policy'), { sum: 'Off: passes everything', warn: true, chip: '' });
    assert.equal(await has(`${port('tfw', 'a')} [data-p$='"ip"]']`), false, 'a transparent data port offers no address');
    assert.equal(await has(`${port('tfw', 'mg')} [data-p$='"ip"]']`), true);
    const cfg = () => page.eval(`(() => { const i = document.querySelector('#side-body [data-group="config"] .cfg-search'); const out = []; for (const q of ['proxy arp', 'ip options', 'ssh']) { i.value = q; i.dispatchEvent(new Event('input', { bubbles: true })); out.push(document.querySelectorAll('#side-body [data-group="config"] .cfg-group').length); } return out; })()`);
    const bridged = await cfg();
    assert.deepEqual([bridged[0], bridged[1], bridged[2] > 0], [0, 0, true], 'no Layer 3 setting, the management ones stay');
    await on('tfs');
    assert.deepEqual(await cat('policy'), { sum: 'Not stated: filtering not evaluated', warn: true, chip: '' });
    assert.equal((await cfg())[1], 1, 'a stated one is shown');
    await on('rfw');
    assert.doesNotMatch((await cat('ifaces')).sum, /management/, 'a routed firewall needs none');
    assert.match(await text('[data-cat="ifaces"]'), /Edit several ports…/);
    assert.deepEqual(await cat('policy'), { sum: 'default deny · stateful · 0 rules', warn: false, chip: '' });
    assert.ok((await cfg())[0] > 0, 'a routed firewall has them');
    const zones = await page.eval(`(() => { const z = document.querySelector('#side-body details[data-np-zones]'); return { open: z.open, sum: z.querySelector('summary').textContent }; })()`);
    assert.deepEqual(zones, { open: false, sum: 'Zones · 1 (lan)' });
    assert.equal(await text('details[data-np-groups] > summary'), 'Filter groups · none');
  } finally {
    await page.close();
  }
});
