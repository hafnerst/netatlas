// The routing, VPN, NAT, Layer 2 and fabric fields of the Edit form (headless Chrome through the DevTools protocol;
// skipped without one): what shows where, that nothing is written until a value is, and that a block goes with its last value.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { root, jsLiteral } from './helpers.mjs';
import { findBrowser } from '../scripts/browser-selftest.mjs';
import { openPage } from '../scripts/cdp.mjs';

const url = pathToFileURL(join(root, 'build', 'netatlas-test.html')).href;
const skip = findBrowser() ? false : 'no Chromium-based browser found (set NETATLAS_BROWSER)';

const ROUTING = `netatlas: 1
title: routing forms
devices:
  - id: r1
    type: router
    router_id: 10.255.0.1
    interfaces:
      - {id: ge0, ip: [10.0.0.1/30, 10.0.1.1/30]}
      - {id: ge1, ip: 10.1.0.1/24, protocols: {hsrp: {group: 10, virtual_ip: 10.1.0.254}}}
    logical_interfaces: [{id: lo0, type: loopback, ip: 10.255.0.1/32}]
    protocols: {ospf: {}, bgp: {asn: 65000}, hsrp: {}}
  - id: r2
    type: router
    router_id: 10.255.0.2
    interfaces: [{id: ge0, ip: 10.0.0.2/30}]
    protocols: {ospf: {}, bgp: {asn: 65001}}
links: [{id: l1, a: "r1:ge0", b: "r2:ge0"}]
relations:
  - {id: o1, protocol: ospf, endpoints: ["r1:ge0", "r2:ge0"]}
  - {id: b1, protocol: bgp, endpoints: ["r1:ge0", "r2:ge0"]}
`;

async function open(yaml, width = 1440, height = 900) {
  const page = await openPage(url, { width, height });
  await page.eval(`localStorage.clear(), sessionStorage.clear(), netatlas.loadText(${jsLiteral(yaml)}, 'forms.yaml', 'file'), true`);
  await page.settle(200);
  const errors = await page.eval(`netatlas.mdoc.errors.map((e) => e.path + ': ' + e.message).join(' | ')`);
  if (errors) await page.close(); // (a page left open would keep the run waiting)
  assert.equal(errors, '', 'the model opened without errors');
  return page;
}
const select = async (page, ref) => {
  await page.eval(`(() => { for (const k of ['config', 'ifaces', 'routing', 'netservices', 'vpn']) netatlas.editor.open.add('grp|' + k); netatlas.select(${jsLiteral(ref)}, true); netatlas.regionTabs.reveal('inspector'); return true; })()`);
  await page.settle(80);
};
const set = async (page, sel, value) => {
  assert.ok(await page.eval(`(() => { const c = document.querySelector(${jsLiteral('#side-body ' + sel)}); if (!c) return false; c.focus(); if (c.type === 'checkbox') c.checked = ${jsLiteral(value)}; else c.value = ${jsLiteral(value)}; c.dispatchEvent(new Event('change', { bubbles: true })); return true; })()`), `no control ${sel}`);
  await page.settle(60);
};
const has = (page, sel) => page.eval(`!!document.querySelector(${jsLiteral('#side-body ' + sel)})`);
const text = (page) => page.eval(`netatlas.exportText().split('\\nlayout:')[0]`);
/** the control of a path that ends in these keys, inside a scope */
const at = (scope, ...keys) => `${scope} [data-p$='${JSON.stringify(keys).slice(1)}']`;
const iface = (id) => `[data-iface="${id}"]`;

test('OSPF at an interface, a redundancy group’s rare fields and a BGP peer address', { skip, timeout: 60000 }, async () => {
  const page = await open(ROUTING);
  try {
    await select(page, 'device:r1');
    const before = await text(page);
    const area = at(iface('lo0'), 'protocols', 'ospf', 'area');
    assert.ok(await has(page, area), 'a loopback without a relation has its area');
    assert.ok(!(await has(page, at(iface('ge0'), 'protocols', 'ospf', 'area'))), 'where a relation ends, the relation says it');
    await set(page, area, '0');
    assert.match(await text(page), /id: lo0[^\n]*protocols: \{ ?ospf: \{ ?area: /);
    await set(page, at(iface('lo0'), 'protocols', 'ospf', 'passive'), 'true');
    await set(page, area, '');
    await set(page, at(iface('lo0'), 'protocols', 'ospf', 'passive'), '');
    assert.equal(await text(page), before, 'the block goes with its last value');

    // the group's timers are behind More…, whose line counts them; the tracked interface is chosen
    const hsrp = `${iface('ge1')} [data-svc="hsrp"]`;
    assert.ok(await has(page, `${hsrp} > [data-rare]:not([open]) [data-p$='"hello"]']`));
    await page.eval(`document.querySelector(${jsLiteral(`#side-body ${hsrp} > [data-rare] > summary`)}).click(), true`);
    await page.settle(50);
    await set(page, `${hsrp} [data-p$='"track"]']`, 'ge0');
    assert.equal(await page.eval(`document.querySelector(${jsLiteral(`#side-body ${hsrp} > [data-rare] > summary`)}).textContent`), 'More… · 1 set');
    assert.match(await text(page), /track: ge0/);
    assert.equal(await page.eval(`netatlas.mdoc.errors.length`), 0);

    await select(page, 'relation:b1');
    assert.ok(await has(page, '[data-group="endpoint-params"] .ep-more [data-param="peer-address"]'), 'r1 has several addresses');
  } finally {
    await page.close();
  }
});
