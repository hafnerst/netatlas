// The Edit form's shell on every device type (EDIT-UX2), with the page's own controls (headless Chrome/Edge/Chromium through
// the DevTools protocol; skipped without one): services and protocols as switches (on writes an empty block and asks for what
// it needs, off asks before values go), the default gateway of a device that routes nothing, a VM's Host / router choice, the
// test traffic switch, and the values a device can't use with their Remove. Every edit is one undo step, byte for byte.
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
title: Shell
networks:
  - {id: lan, prefix: 10.0.0.0/24}
devices:
  - id: srv
    type: server
    services: {ntp: {stratum: 2}, storage: {protocols: [nfs, iscsi]}}
    policy: {enabled: true, default_action: deny}
    nat_rules: [{id: n1}, {id: n2}]
    interfaces: [{id: eth0, ip: 10.0.0.10/24}]
  - id: hv
    type: server
    services: {hypervisor: {platform: kvm}}
    interfaces: [{id: eth0}]
  - id: vm1
    type: vm
    host: hv
    layer3: true
    protocols: {rip: {}}
    logical_interfaces: [{id: nic0, type: vnic, ip: 10.0.0.20/24}]
  - id: pc
    type: endpoint
    routes: [{prefix: 0.0.0.0/0, via: 10.0.0.1}]
    interfaces: [{id: eth0, ip: 10.0.0.30/24}]
  - id: rtr
    type: router
    interfaces: [{id: e0, ip: 10.0.0.1/24}]
  - {id: net, type: cloud, interfaces: [{id: e0}]}
  - {id: mon, type: system, purpose: host, interfaces: [{id: e0}]}
  - {id: box, type: system, interfaces: [{id: e0}]}
`;

test('The Edit form of every device: switches, the default gateway, a VM’s role, test traffic, unused values', { skip, timeout: 180000 }, async () => {
  const page = await openPage(url, { width: 1440, height: 900 });
  try {
    await page.eval(`localStorage.clear(), netatlas.loadText(${jsLiteral(MODEL)}, 'shell.yaml', 'file'), netatlas.showTab('edit'), true`);
    await page.settle(250);
    assert.equal(await page.eval(`netatlas.mdoc.entities('device').length`), 8, 'the model opened');
    // (the first edit also saves the arrangement drawn: not what is compared here)
    const text = async () => (await page.eval(`netatlas.exportText()`)).split('\nlayout:')[0].trimEnd();
    const go = async (dev, ...open) => {
      await page.eval(`${jsLiteral(open)}.forEach((k) => netatlas.editor.open.add(k)), netatlas.select(${jsLiteral('device:' + dev)}, true), true`);
      await page.settle(80);
    };
    const click = async (sel) => {
      assert.equal(await page.eval(`(() => { const b = document.querySelector(${jsLiteral(sel)}); if (!b) return false; b.click(); return true; })()`), true, sel);
      await page.settle(80);
    };
    const type = async (sel, v) => {
      assert.equal(await page.eval(`(() => { const i = document.querySelector(${jsLiteral(sel)}); if (!i) return false; i.value = ${jsLiteral(v)}; i.dispatchEvent(new Event('change', { bubbles: true })); return true; })()`), true, sel);
      await page.settle(80);
    };
    const undo = async () => {
      await page.eval(`netatlas.undo(), true`);
      await page.settle(80);
    };
    const sum = (cat) => page.eval(`(document.querySelector('#side-body [data-cat="${cat}"] .fold-sum') || { textContent: 'no ${cat}' }).textContent`);
    const dialog = () => page.eval(`(() => { const d = document.getElementById('modal'); return d.open ? d.textContent : ''; })()`);
    const before = await text();

    // services: those in use by name, the others an Off line each; what it can't run is not offered
    await go('srv', 'grp|netservices', 'more|services');
    assert.equal(await sum('netservices'), 'NTP, Storage service');
    assert.equal(await page.eval(`document.querySelector('#side-body [data-svc-card="storage"] .card-title').textContent`), 'Storage service · NFS, iSCSI');
    const off = await page.eval(`Array.from(document.querySelectorAll('#side-body [data-off-rows="services"] > li')).map((x) => x.getAttribute('data-off'))`);
    assert.deepEqual(off, ['dhcp', 'dns', 'aaa', 'syslog', 'monitoring', 'proxy', 'load_balancing', 'vpn', 'wireless_controller', 'hypervisor', 'container_engine', 'ptp', 'mqtt_broker', 'applications']);
    await click('#side-body [data-off="syslog"] [role="switch"]');
    assert.match(await text(), /syslog: \{\}/, 'on writes an empty block');
    assert.equal(await page.eval(`!!document.activeElement.closest('[data-svc-card="syslog"]')`), true, 'the focus is in its card');
    await click('#side-body [data-svc-card="syslog"] > summary [role="switch"]');
    assert.equal(await dialog(), '', 'off without values: no question');
    assert.equal(await text(), before);
    await click('#side-body [data-svc-card="ntp"] > summary [role="switch"]');
    assert.match(await dialog(), /Turn NTP off on srv\?.*stratum: 2/s);
    await click('#modal [data-value="cancel"]');
    assert.equal(await text(), before, 'Cancel changes nothing');

    // DHCP asks too once it has a scope
    await click('#side-body [data-off="dhcp"] [role="switch"]');
    await click('#side-body [data-svc-card="dhcp"] [data-act="add-svc-item"]');
    await click('#side-body [data-svc-card="dhcp"] > summary [role="switch"]');
    assert.match(await dialog(), /Turn DHCP server off on srv\?/);
    await click('#modal [data-value="go"]');
    assert.equal(await text(), before);

    // values it can't use: one line each with Remove, one undo step
    assert.equal(await sum('unused'), 'ACL / firewall policy, NAT rules');
    await click('#side-body [data-unused="nat_rules"] [data-act="unused-remove"]');
    assert.doesNotMatch(await text(), /nat_rules/);
    assert.equal(await sum('unused'), 'ACL / firewall policy');
    await undo();
    assert.equal(await text(), before);

    // the guests are in the Hypervisor's card, and turning it off names them
    await go('hv', 'grp|netservices');
    assert.equal(await page.eval(`!!document.querySelector('#side-body [data-svc-card="hypervisor"] [data-derived="guests-vm"]')`), true);
    await click('#side-body [data-svc-card="hypervisor"] > summary [role="switch"]');
    assert.match(await dialog(), /vm1 \(VM\)/);
    await click('#modal [data-value="cancel"]');

    // a device that routes nothing: its default gateway and static routes, no protocol
    await go('pc', 'grp|routing');
    const gw = '#side-body [data-cat="routing"] input[data-t="default-gw"]';
    assert.equal(await sum('routing'), 'default gateway 10.0.0.1');
    assert.equal(await sum('ifaces'), '1 port · 10.0.0.30/24');
    assert.equal(await page.eval(`document.querySelectorAll('#side-body [data-cat="routing"] .route-card, #side-body [data-act="enable-service"]').length`), 0);
    await type(gw, '10.0.0.254');
    assert.match(await text(), /via: 10\.0\.0\.254/);
    await undo();
    await type(gw, '');
    assert.doesNotMatch(await text(), /routes:/);
    assert.equal(await sum('routing'), 'no default gateway');
    await type(gw, '10.0.0.1');
    assert.match(await text(), /id: pc[\s\S]*- \{prefix: 0\.0\.0\.0\/0, via: 10\.0\.0\.1\}/, 'written as a static route');
    await undo();
    await undo();
    assert.equal(await text(), before, 'one undo step each');

    // test traffic: one switch; what it sends shows while it is on
    await go('pc', 'grp|other', 'sim-section|["devices",3]');
    const shown = () => page.eval(`Array.from(document.querySelectorAll('#side-body [data-sim-attr^="test_"], #side-body [data-sim-attr="app_timeout"]')).map((x) => x.getAttribute('data-sim-attr'))`);
    assert.deepEqual(await shown(), ['test_traffic']);
    await click('#side-body [data-sim-attr="test_traffic"] [role="switch"]');
    assert.match(await text(), /test_traffic: "?on"?/);
    assert.ok((await shown()).length >= 4, (await shown()).join());
    await click('#side-body [data-sim-attr="test_traffic"] [role="switch"]');
    assert.equal(await text(), before, 'off is what it inherits: nothing is written');

    // a VM: one choice; as a host its protocols go, after a question
    await go('vm1');
    assert.equal(await sum('ifaces'), '1 virtual NIC');
    await click('#side-body input[data-act="layer3"][value="host"]');
    assert.match(await dialog(), /Make vm1 a host\?.*RIP/s);
    await click('#modal [data-value="l2"]');
    assert.equal(await page.eval(`document.querySelector('#side-body [data-cat="routing"] h4').textContent`), 'Management');
    await undo();
    assert.equal(await text(), before);

    // a router: a protocol's Off line writes its block
    await go('rtr', 'grp|routing', 'more|protocols');
    await click('#side-body [data-off="rip"] [role="switch"]');
    assert.match(await text(), /rtr[\s\S]*rip: \{\}/);
    await undo();
    assert.equal(await text(), before);

    // a cloud has neither routing nor services
    await go('net');
    assert.equal(await page.eval(`!!document.querySelector('#side-body [data-cat="routing"], #side-body [data-cat="netservices"]')`), false);

    // a System that is a host polls others only with the Monitoring service; a guest has no port to place on an edge
    const sims = () => page.eval(`Array.from(document.querySelectorAll('#side-body [data-cat="other"] [data-sim-attr]')).map((x) => x.getAttribute('data-sim-attr'))`);
    await go('mon', 'grp|other', 'sim-section|["devices",6]', 'grp|netservices', 'more|services');
    assert.deepEqual((await sims()).sort(), ['boot_time', 'link_up_delay', 'los_detection']);
    await click('#side-body [data-off="monitoring"] [role="switch"]');
    assert.ok((await sims()).includes('snmp_interval'), (await sims()).join());
    await undo();
    await go('vm1');
    assert.equal(await page.eval(`document.querySelectorAll('#side-body input[data-t="port-sides"]').length`), 0);
    await go('srv');
    assert.equal(await page.eval(`document.querySelectorAll('#side-body input[data-t="port-sides"]').length`), 4);

    // a System without a purpose asks for it first
    await go('box');
    assert.match(await page.eval(`document.querySelector('#side-body .purpose-note').textContent`), /^Choose its purpose/);

    // everything open, in small windows: nothing is wider than the panel
    for (const [w, h] of [[1024, 700], [720, 450]]) {
      await page.cmd('Emulation.setDeviceMetricsOverride', { width: w, height: h, deviceScaleFactor: 1, mobile: false });
      await page.settle(150);
      await page.eval(`netatlas.regionTabs && netatlas.regionTabs.reveal('inspector'), true`);
      await page.settle(80);
      const wide = [];
      for (const dev of ['srv', 'hv', 'vm1', 'pc', 'rtr', 'net', 'mon', 'box']) {
        await go(dev);
        wide.push(...(await page.eval(`(() => {
          const b = document.getElementById('side-body');
          b.querySelectorAll('details').forEach((x) => { x.setAttribute('data-auto-open', ''); x.open = true; });
          const r = b.getBoundingClientRect();
          if (r.width < 100 || !Array.from(b.querySelectorAll('.cat')).some((x) => x.getClientRects().length)) return [${jsLiteral(dev)} + ': the form is not visible'];
          return Array.from(b.querySelectorAll('.off-row, .unused-row, .host-routes, .cat-wrap, .feat-tog, .off-name')).filter((x) => x.getClientRects().length && x.getBoundingClientRect().right > r.right + 1).map((x) => ${jsLiteral(dev)} + ' ' + x.className);
        })()`)));
      }
      assert.deepEqual(wide, [], `${w} × ${h}`);
    }
  } finally {
    await page.close();
  }
});
