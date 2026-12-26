// The Edit form of an access point, a router with Wireless access, a load balancer, a cloud and an external network (EDIT-UX2,
// ui/form-network.ts), with the page's own controls (headless Chrome/Edge/Chromium; skipped without one): what each category
// says and holds, the fields a port of theirs leaves out, and that every edit is one undo step.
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
title: Network types
networks:
  - {id: lan, cidr: 10.0.0.0/24}
devices:
  - id: wlc
    type: server
    services: {wireless_controller: {}}
    interfaces: [{id: eth0, ip: 10.0.0.5/24}]
  - id: ap1
    type: ap
    mode: controller
    services: {wireless: {controller: wlc, networks: [{id: staff, ssid: Staff, vlan: 10, radio: radio0, security: wpa3_enterprise}, {id: guest, ssid: Guest, untagged: true, radio: radio0, security: open}]}}
    interfaces: [{id: eth0, vlans: [10]}, {id: radio0}]
  - {id: ap2, type: ap, mode: standalone, interfaces: [{id: eth0}, {id: radio0}]}
  - id: rtr
    type: router
    services: {wireless: {networks: [{id: home, ssid: Home, untagged: true, radio: wlan0, security: open}]}}
    interfaces: [{id: e0, ip: 10.0.0.1/24}, {id: wlan0}]
  - {id: lb1, type: load_balancer, interfaces: [{id: eth0, ip: 10.0.0.2/24}]}
  - {id: lb2, type: load_balancer, services: {load_balancing: {port: 443, backends: [web1, web2], algorithm: least-connections}}, interfaces: [{id: eth0, ip: 10.0.0.3/24}]}
  - {id: web1, type: server, interfaces: [{id: eth0, ip: 10.0.0.11/24}]}
  - {id: web2, type: server, interfaces: [{id: eth0, ip: 10.0.0.12/24}]}
  - {id: net, type: cloud, simulation: {latency: 20 ms}, interfaces: [{id: e0}, {id: e1, mtu: 1400}]}
  - {id: ext, type: system, purpose: external_network, interfaces: [{id: e0}]}
relations:
  - {id: r1, protocol: https, endpoints: ["lb1:eth0", "web1:eth0"]}
`;

test('The Edit form of access points, load balancers and clouds', { skip, timeout: 180000 }, async () => {
  const page = await openPage(url, { width: 1440, height: 900 });
  try {
    await page.eval(`localStorage.clear(), netatlas.loadText(${jsLiteral(MODEL)}, 'net.yaml', 'file'), netatlas.showTab('edit'), true`);
    await page.settle(250);
    assert.equal(await page.eval(`netatlas.mdoc.entities('device').length`), 10, 'the model opened');
    const text = async () => (await page.eval(`netatlas.exportText()`)).split('\nlayout:')[0].trimEnd();
    const go = async (dev) => {
      await page.eval(`netatlas.select(${jsLiteral('device:' + dev)}, true), true`);
      await page.settle(80);
    };
    const cats = () => page.eval(`Array.from(document.querySelectorAll('#side-body [data-cat]')).map((c) => c.getAttribute('data-cat'))`);
    const read = (sel) => page.eval(`(() => { const x = document.querySelector(${jsLiteral(sel)}); return x ? x.textContent : null; })()`);
    const has = (sel) => page.eval(`!!document.querySelector(${jsLiteral(sel)})`);
    const click = async (sel) => {
      assert.equal(await page.eval(`(() => { const b = document.querySelector(${jsLiteral(sel)}); if (!b) return false; b.click(); return true; })()`), true, sel);
      await page.settle(80);
    };
    const set = async (sel, v) => {
      assert.equal(await page.eval(`(() => { const b = document.querySelector(${jsLiteral(sel)}); if (!b) return false; b.value = ${jsLiteral(v)}; b.dispatchEvent(new Event('change', { bubbles: true })); return true; })()`), true, sel);
      await page.settle(80);
    };
    const labels = (sel) => page.eval(`Array.from(document.querySelectorAll(${jsLiteral(sel + ' label')})).map((l) => l.textContent.trim())`);
    const card = (dev, port) => `#side-body details[data-iface="${port}"]`;
    const start = await text();

    // ---- a managed access point: its networks in one line each, one VLAN control, a radio that says so
    await go('ap1');
    assert.deepEqual((await cats()).slice(0, 2), ['wireless', 'ifaces']);
    const wifi = '#side-body [data-cat="wireless"]';
    assert.match(await read(wifi), /2 networks · Staff \(VLAN 10\), Guest \(untagged\) · controller wlc/);
    assert.match(await read(wifi), /Built in/);
    assert.deepEqual(await page.eval(`Array.from(document.querySelectorAll('${wifi} .wifi-card .card-title')).map((x) => x.textContent)`), ['Staff · VLAN 10 · radio0 · WPA3-Enterprise', 'Guest · untagged · radio0 · Open']);
    assert.ok((await labels(wifi)).includes('Controller *') && (await labels(wifi)).includes('Forwarding'));
    assert.ok(!(await labels(wifi)).includes('Untagged'), 'one control for VLAN and untagged');
    const vlans = `${wifi} input[data-t="wifi-vlan"]`;
    assert.deepEqual(await page.eval(`Array.from(document.querySelectorAll(${jsLiteral(vlans)})).map((x) => x.value)`), ['10', 'untagged']);
    await set(vlans, 'untagged');
    assert.match(await text(), /id: staff, ssid: Staff, untagged: true, radio/);
    await click('#btn-undo');
    assert.equal(await text(), start, 'one undo step');
    assert.match(await read(card('ap1', 'radio0') + ' .card-title'), /radio0 · Radio · 2 networks/);
    const radio = await labels(card('ap1', 'radio0'));
    assert.ok(radio.length > 0 && !radio.some((l) => /^(Addresses|VLANs|IPv6|VRF|MTU)/.test(l)), radio.join('|'));
    assert.ok((await labels(card('ap1', 'eth0'))).some((l) => /^VLANs/.test(l)), 'its uplink keeps its VLANs');

    // ---- a standalone one without networks: + Add writes the block and the first network in one step
    await go('ap2');
    assert.match(await read(wifi), /no networks yet/);
    assert.equal(await has(`${wifi} [data-act="add-block"]`), false);
    assert.ok(!(await labels(wifi)).includes('Controller *'));
    await click(`${wifi} [data-act="add-svc-item"]`);
    assert.equal(await page.eval(`document.querySelectorAll('${wifi} .wifi-card[open]').length`), 1);
    assert.ok(!(await labels(wifi)).includes('Forwarding'));
    await click('#btn-undo');
    assert.equal(await text(), start, 'one undo step');

    // ---- a router's Wireless access: a service card with its switch, the same network cards
    await go('rtr');
    const svc = '#side-body [data-svc-card="wireless"]';
    assert.match(await read(svc + ' > summary'), /Wireless access · 1 network · Home \(untagged\)/);
    assert.equal(await page.eval(`document.querySelectorAll('${svc} > summary [role="switch"][data-act="remove-service"]').length`), 1);
    assert.equal(await page.eval(`document.querySelectorAll('${svc} .wifi-card').length`), 1);

    // ---- a load balancer: the pool of its relations while no backend is written, then the backends
    await go('lb1');
    const lb = '#side-body [data-cat="load_balancing"]';
    assert.match(await read(lb), /pool from its 1 relation/);
    assert.match(await read(`${lb} [data-derived="lb-pool"]`), /web1 \(r1\)/);
    assert.equal(await has(`${lb} [data-act="add-block"]`), false);
    await go('lb2');
    assert.match(await read(lb), /port 443 · 2 backends · least connections/);
    assert.equal(await has(`${lb} [data-derived="lb-pool"]`), false);
    assert.match(await read(`${lb} .lb-health`), /only a relation can set them/);
    const marked = (await labels(lb)).filter((l) => / \(not simulated\)/.test(l));
    assert.deepEqual(marked.map((l) => l.replace(/ \(.*$/, '')), ['Virtual address', 'Source NAT']);

    // ---- a cloud and an external network: and its latency, loss and multicast under Simulation, and ports with what they can use
    await go('net');
    assert.deepEqual(await cats(), ['ifaces', 'other']);
    const at = await page.eval(`Array.from(document.querySelectorAll('#side-body [data-sim-attr]')).map((x) => [x.getAttribute('data-sim-attr'), !!x.closest('[data-cat="other"]')])`);
    for (const k of ['latency', 'loss', 'multicast']) assert.deepEqual(at.filter((x) => x[0] === k), [[k, true]], `${k}: once, in the simulation category`);
    const e0 = await labels(card('net', 'e0'));
    assert.ok(e0.some((l) => /^Addresses/.test(l)), e0.join('|'));
    assert.ok(!e0.some((l) => /^(VLANs|IPv6|VRF|MTU|MAC)/.test(l)), e0.join('|'));
    assert.equal(await has(card('net', 'e0') + ' [data-act="dhcp"]'), false);
    assert.ok((await labels(card('net', 'e1'))).some((l) => /^MTU/.test(l)), 'a written value shows');
    await go('ext');
    assert.deepEqual(await cats(), ['ifaces', 'other']);
    assert.equal(await text(), start, 'looking changed nothing');
  } finally {
    await page.close();
  }
});
