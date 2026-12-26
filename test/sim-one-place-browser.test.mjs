// A device's simulation parameters stand in one place of its Edit form: the device's own, then those of its services
// (a DHCP scope, a DNS zone, a hypervisor, a virtual switch, a container engine). No port, logical interface or service
// card shows any, and an interface's old block (0.1.12 and earlier) is a warning with its Delete. Headless
// Chrome/Edge/Chromium; skipped without one.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { jsLiteral, root } from './helpers.mjs';
import { findBrowser } from '../scripts/browser-selftest.mjs';
import { openPage } from '../scripts/cdp.mjs';

const url = pathToFileURL(join(root, 'build', 'netatlas-test.html')).href;
const skip = findBrowser() ? false : 'no Chromium-based browser found (set NETATLAS_BROWSER)';

const MODEL = `netatlas: 1
title: One place
networks:
  - {id: lan, cidr: 10.0.0.0/24, vlan: 10}
devices:
  - id: srv
    type: server
    interfaces: [{id: eth0, ip: 10.0.0.10/24}, {id: eth1}]
    services:
      dhcp: {scopes: [{network: lan, range: 10.0.0.100-10.0.0.120, gateway: 10.0.0.1, dns: [10.0.0.10], simulation: {offer_delay: 2}}]}
      dns: {zones: [{name: lan.example, records: [{name: srv, type: A, value: 10.0.0.10}]}]}
      hypervisor: {platform: kvm, vswitches: [{name: vs0, type: standard, uplinks: [eth1], teaming: active_standby, port_groups: [{name: pg, vlans: 10}]}], simulation: {vm_restart: 30}}
  - id: sw
    type: switch
    interfaces: [{id: p1, vlans: 10}, {id: p2, vlans: 10, simulation: {stp_edge: on, stp_cost: 4}}, {id: p3}, {id: p4}]
    logical_interfaces: [{id: Vlan10, type: virtual, vlan: 10, ip: 10.0.0.1/24}, {id: po1, type: virtual, members: [p3, p4], vlans: [10]}]
links:
  - {id: a, a: "srv:eth0", b: "sw:p1"}
`;

test('A device’s simulation parameters stand in one category of its form, services’ included; a port has none, and its old block can be deleted', { skip, timeout: 60000 }, async () => {
  const page = await openPage(url, { width: 1440, height: 900 });
  try {
    await page.eval(`localStorage.clear(), netatlas.loadText(${jsLiteral(MODEL)}, 'one.yaml', 'file'), netatlas.showTab('edit'), true`);
    await page.settle(250);
    assert.deepEqual(await page.eval(`[netatlas.mdoc.entities('device').length, netatlas.mdoc.result.errors.map((e) => e.message)]`), [2, []], 'the model opened, without errors');
    const text = () => page.eval(`netatlas.exportText()`);
    const go = async (dev) => {
      await page.eval(`netatlas.select(${jsLiteral('device:' + dev)}, true), true`);
      await page.settle(100);
      // every fold of the form open: what is drawn only when open is there too
      await page.eval(`(() => { for (let k = 0; k < 4; k++) document.querySelectorAll('#side-body details:not([open])').forEach((d) => { d.open = true; }); return true; })()`);
      await page.settle(100);
    };
    const fields = () => page.eval(`Array.from(document.querySelectorAll('#side-body [data-sim-attr]')).map((x) => ({ key: x.getAttribute('data-sim-attr'), other: !!x.closest('[data-cat="other"]') }))`);

    await go('srv');
    const srv = await fields();
    for (const k of ['boot_time', 'offer_delay', 'record_ttl', 'vm_restart']) assert.ok(srv.some((x) => x.key === k), `${k}: ${srv.map((x) => x.key).join()}`);
    assert.deepEqual(srv.filter((x) => !x.other), []);
    await go('sw');
    const sw = await fields();
    for (const k of ['stp_mode', 'stp_edge', 'lacp_mode', 'arp_timeout', 'link_up_delay']) assert.equal(sw.filter((x) => x.key === k).length, 1, `${k} once`);
    assert.deepEqual(sw.filter((x) => !x.other), []);
    assert.equal(await page.eval(`Array.from(document.querySelectorAll('#side-body .subcard summary, #side-body .card summary, #side-body [data-cat="ifaces"] summary')).some((x) => /simulation/i.test(x.textContent))`), false, 'no port card has a Simulation fold');

    // the old block of p2: said, and deleted with its button in one undo step
    const before = await text();
    const del = `Array.from(document.querySelectorAll('#side-body button')).find((b) => /^(Delete|Remove)/.test(b.textContent) && b.closest('.issue, .msg, li, .issues, .form-issues') && /simulation/.test(b.closest('.issue, .msg, li, .issues, .form-issues').textContent))`;
    assert.equal(await page.eval(`!!${del}`), true, 'the warning offers to delete the block');
    await page.eval(`${del}.click(), true`);
    await page.settle(150);
    const after = await text();
    assert.doesNotMatch(after, /stp_cost/);
    assert.match(after, /offer_delay/, 'the others stay');
    await page.eval(`netatlas.undo(), true`);
    await page.settle(100);
    assert.equal(await text(), before);
  } finally {
    await page.close();
  }
});
