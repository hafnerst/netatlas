// The Configuration category of the managed appliances (headless Chrome through the DevTools protocol; skipped without
// one): which types have it, which groups it offers, which ports have their own card, Edit several ports, the Profiles
// targets, the Coverage rows and the change of a firewall to another type.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { root, jsLiteral } from './helpers.mjs';
import { findBrowser } from '../scripts/browser-selftest.mjs';
import { openPage } from '../scripts/cdp.mjs';

const url = pathToFileURL(join(root, 'build', 'netatlas-test.html')).href;
const skip = findBrowser() ? false : 'no Chromium-based browser found (set NETATLAS_BROWSER)';

const TYPES = ['vpn_gateway', 'load_balancer', 'ap', 'ids_ips', 'security_gateway', 'firewall', 'server'];
const MGMT = ['ids_ips', 'security_gateway'];
const YAML = `netatlas: 1
title: appliances
config_profiles:
  - {id: hard, settings: {management: {telnet: false}}}
port_profiles:
  - {id: quiet, settings: {discovery: {lldp: false}}}
devices:
${TYPES.map((t) => `  - id: ${t}\n    type: ${t}\n${MGMT.includes(t) ? '    management: [m0]\n' : ''}${t === 'firewall' ? '    profiles: [hard]\n    settings: {management: {ssh: true}, security: {proxy_arp: false}}\n' : ''}    interfaces: [{id: p1}, {id: p2}, {id: m0}]\n`).join('')}`;

const json = async (page, expr) => JSON.parse(await page.eval(`JSON.stringify(${expr})`));

async function open() {
  const page = await openPage(url, { width: 1440, height: 900 });
  await page.eval(`localStorage.clear(), sessionStorage.clear(), netatlas.loadText(${jsLiteral(YAML)}, 'appliances.yaml', 'file'), true`);
  await page.settle(200);
  return page;
}
async function select(page, id) {
  await page.eval(`netatlas.editor.open.add('grp|config'), netatlas.editor.open.add('grp|ifaces'), netatlas.select('device:${id}', true), true`);
  await page.settle(80);
}

test('each managed appliance has the Configuration category with its own groups; only ports that may hold settings have a card', { skip, timeout: 120000 }, async () => {
  const page = await open();
  try {
    const seen = {};
    for (const t of TYPES) {
      await select(page, t);
      seen[t] = await json(page, `(() => { const c = document.querySelector('#side-body details[data-group="config"]'); return {
        groups: c ? [...c.querySelectorAll('[data-cfg-group]')].map((g) => g.getAttribute('data-cfg-group')).join() : '',
        proxy: !!(c && c.querySelector('[data-cfg-id="security.proxy_arp"]')), telnet: !!(c && c.querySelector('[data-cfg-id="management.telnet"]')),
        sub: c ? [...c.querySelectorAll('.cfg-sub')].map((x) => x.textContent).filter((x) => /^Default of/.test(x)) : [],
        ports: document.querySelectorAll('#side-body details[data-group="port-config"]').length }; })()`);
    }
    for (const t of ['vpn_gateway', 'load_balancer', 'firewall']) {
      assert.ok(seen[t].telnet && seen[t].proxy, `${t}: management and Layer 3 settings`);
      assert.equal(seen[t].groups, seen.firewall.groups, t);
      assert.equal(seen[t].ports, 3, t);
    }
    for (const t of ['ap', ...MGMT]) assert.ok(seen[t].telnet && !seen[t].proxy && !/routing|switching/.test(seen[t].groups), `${t}: the management settings only: ${seen[t].groups}`);
    assert.equal(seen.ap.ports, 3);
    assert.ok(seen.ap.sub.length && seen.ap.sub.every((x) => x === 'Default of every port'), seen.ap.sub.join());
    for (const t of MGMT) {
      assert.equal(seen[t].ports, 1, `${t}: its management interface only`);
      assert.ok(seen[t].sub.length && seen[t].sub.every((x) => x === 'Default of every management interface'), seen[t].sub.join());
    }
    assert.equal(seen.server.groups, '', 'a server has none');
    assert.equal(seen.server.ports, 0);
  } finally {
    await page.close();
  }
});

test('Edit several ports, the Profiles targets and Coverage follow the same rule', { skip, timeout: 120000 }, async () => {
  const page = await open();
  try {
    await select(page, 'security_gateway');
    await page.eval(`netatlas.openBulkPorts('security_gateway')`);
    await page.settle(100);
    assert.ok(await page.eval(`!!document.querySelector('#modal[open] #ports-dialog')`), 'the dialog is open');
    await page.eval(`document.querySelectorAll('#ports-dialog [data-port]').forEach((b) => b.dispatchEvent(new MouseEvent('click', { bubbles: true }))), document.querySelector('[data-ports-action="profile"]').click(), true`);
    await page.eval(`(() => { const s = document.querySelector('#ports-profile'); s.value = 'quiet'; s.dispatchEvent(new Event('change', { bubbles: true })); return true; })()`);
    const prev = await json(page, `[...document.querySelectorAll('#ports-preview [data-preview]')].map((x) => x.getAttribute('data-preview') + ' ' + x.textContent)`);
    assert.ok(prev.some((x) => /^change 1 port: quiet added.*m0/.test(x)), prev.join(' | '));
    assert.ok(prev.some((x) => /^left 2 ports left alone: only management interfaces hold settings here \(p1–2\)/.test(x)), prev.join(' | '));
    await page.eval(`document.querySelector('#modal [data-value="cancel"]').click(), netatlas.openProfiles('profiles'), true`);
    await page.settle(100);
    await page.eval(`document.querySelector('[data-pv-kind="port"]').click(), document.querySelector('[data-pv-profile="quiet"] [data-pv-act="apply"]').click(), true`);
    const targets = await json(page, `[...document.querySelectorAll('[data-pv-target]')].map((x) => x.getAttribute('data-pv-target'))`);
    assert.deepEqual(targets.filter((x) => /^(ids_ips|security_gateway|server):/.test(x)).sort(), ['ids_ips:m0', 'security_gateway:m0']);
    assert.ok(targets.includes('ap:p1') && targets.includes('vpn_gateway:p1'), targets.join());
    await page.eval(`netatlas.openProfiles('coverage'), true`);
    await page.settle(100);
    const rows = await json(page, `[...document.querySelectorAll('[data-cov-row]')].map((r) => [r.getAttribute('data-cov-row'), r.querySelector('[data-cov-type]').textContent])`);
    assert.deepEqual(rows.map((r) => r[0]).sort(), TYPES.filter((t) => t !== 'server').sort());
    assert.equal(rows.find((r) => r[0] === 'vpn_gateway')[1], 'VPN gateway');
  } finally {
    await page.close();
  }
});

test('a firewall that becomes a VPN gateway keeps its settings: nothing to confirm; as an IDS/IPS what it refuses is named, and Remove takes it', { skip, timeout: 120000 }, async () => {
  const page = await open();
  try {
    const i = TYPES.indexOf('firewall');
    assert.deepEqual(await json(page, `netatlas.mdoc.deviceModelPlan(${i}, 'type', 'vpn_gateway').kept`), []);
    // an IDS/IPS has no Layer 3 settings: the change names them, and the form offers Remove
    const ids = await json(page, `netatlas.mdoc.deviceModelPlan(${i}, 'type', 'ids_ips').kept`);
    assert.equal(ids.length, 1, ids.join(' | '));
    await page.eval(`netatlas.mdoc.applyDeviceModel(${i}, 'type', 'ids_ips'), netatlas.editor.open.add('grp|unused'), netatlas.select('device:firewall', true), true`);
    await page.settle(100);
    const row = `document.querySelector('#side-body [data-unused]')`;
    assert.ok(await page.eval(`!!${row}`), 'a row under Not used by this device');
    assert.match(await page.eval(`${row}.textContent`), /does not apply/);
    await page.eval(`${row}.querySelector('[data-act="unused-remove"]').click(), true`);
    await page.settle(100);
    const text = await page.eval(`netatlas.exportText().split('\\nlayout:')[0]`);
    assert.ok(!/proxy_arp/.test(text) && /ssh: true/.test(text), 'only the refused setting goes');
    assert.equal(await page.eval(`!!${row}`), false);
    await page.eval(`netatlas.undo(), netatlas.undo(), true`);
    await page.settle(80);
    const kept = await json(page, `netatlas.mdoc.deviceModelPlan(${i}, 'type', 'server').kept`);
    assert.ok(kept.some((x) => /^Configuration settings/.test(x)) && kept.some((x) => /^Configuration profiles/.test(x)), kept.join(' | '));
  } finally {
    await page.close();
  }
});

test('a port’s Quality of service is there with its field while the device’s is on, and not at all while it has nothing to show; a search still finds it', { skip, timeout: 120000 }, async () => {
  const page = await open();
  try {
    const groups = async (settings) => {
      await page.eval(`netatlas.loadText(${jsLiteral(`netatlas: 1\ndevices:\n  - id: sw\n    type: switch\n${settings}    interfaces: [{id: p1, vlans: 10}]\n`)}, 'qos.yaml', 'file'), netatlas.select('iface:sw:p1', true), true`);
      await page.settle(150);
      return json(page, `(() => { const c = [...document.querySelectorAll('#side-body .cfg-card')].find((x) => x.getAttribute('aria-label') === 'Configuration of port p1'); return [...c.querySelectorAll('.cfg-group')].map((g) => [g.getAttribute('data-cfg-group'), g.querySelectorAll('.cfg-group-body > :not([data-cfg-note])').length]); })()`);
    };
    const off = await groups('');
    assert.ok(off.length >= 2, JSON.stringify(off));
    assert.ok(off.every(([, n]) => n > 0), `no empty group: ${JSON.stringify(off)}`);
    assert.ok(!off.some(([g]) => g === 'qos'), 'the device’s QoS is not stated: its port detail has nothing to act on');
    const found = await json(page, `(() => { const c = [...document.querySelectorAll('#side-body .cfg-card')].find((x) => x.getAttribute('aria-label') === 'Configuration of port p1'); const i = c.querySelector('.cfg-search'); i.value = 'trusted marking'; i.dispatchEvent(new Event('input', { bubbles: true })); return [...c.querySelectorAll('[data-cfg-id]')].map((x) => x.getAttribute('data-cfg-id')); })()`);
    assert.deepEqual(found, ['qos.trust']);
    assert.deepEqual((await groups('    settings: {qos: {enabled: true}}\n')).find(([g]) => g === 'qos'), ['qos', 1]);
  } finally {
    await page.close();
  }
});
