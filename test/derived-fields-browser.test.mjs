// What the Edit forms work out instead of asking twice: a removed key goes with one click, the server cards list who names
// them, a Wireless controller lists its access points, empty fields offer what the model already says, and the ruleset
// editor fills a row's places from its filter group.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { jsLiteral, root, validate } from './helpers.mjs';
import { findBrowser } from '../scripts/browser-selftest.mjs';
import { openPage } from '../scripts/cdp.mjs';

const url = pathToFileURL(join(root, 'build', 'netatlas-test.html')).href;
const skip = findBrowser() ? false : 'no Chromium-based browser found (set NETATLAS_BROWSER)';

const YAML = `netatlas: 1
title: derived
devices:
  - id: r1
    type: router
    interfaces:
      - {id: lan, ip: 10.0.0.1/24}
      - {id: wan, ip: 203.0.113.1/30}
    services:
      nat: {enabled: true, inside: [lan], outside: [wan]}
      vpn: {operation: site_to_site, technology: ipsec, tunnels: [t0], protected: [lan-net], ipsec: {peers: [{name: p1, remote: 203.0.113.2, remote_subnets: [10.77.0.0/16]}]}}
    logical_interfaces: [{id: t0, type: tunnel, source: wan, destination: 203.0.113.2}]
    settings: {logging: {syslog_servers: [10.0.0.9]}}
    nat_rules:
      - {id: nat-1, nat-type: SNAT, s-host: lan-net, d-host: ANY, translation-ip: 203.0.113.1, p-type: TCP, network-interface: lan}
    policy:
      enabled: true
      default_action: deny
      zones: [{name: inside, interfaces: [lan]}, {name: outside, interfaces: [wan]}]
      filter_groups:
        - {name: from-lan, bind: [{at: inside, dir: in}, {at: outside, dir: out}]}
    communication_matrix:
      - {id: cm-1, s-host: lan-net, s-ip: 10.0.0.0/24, s-port: ANY, d-host: ANY, d-ip: ANY, d-port: "443", p-type: TCP, dir: UNI, action: ACCEPT}
  - id: r2
    type: router
    interfaces: [{id: lan, ip: 10.2.0.1/24}, {id: wan, ip: 203.0.113.2/30}]
    services: {vpn: {operation: site_to_site, technology: ipsec, tunnels: [t0], protected: [far-net]}}
    logical_interfaces: [{id: t0, type: tunnel, source: wan, destination: 203.0.113.1}]
    settings: {logging: {syslog_servers: [10.0.0.9]}}
  - id: srv
    type: server
    interfaces: [{id: eth0, ip: 10.0.0.9/24}]
    services:
      syslog: {senders: [r1]}
      dhcp: {scopes: [{network: lan-net, range: 10.0.0.100-10.0.0.199, dns: [10.0.0.9]}]}
  - {id: fw, type: firewall, mode: transparent, management: [mgmt], interfaces: [{id: a}, {id: b}, {id: mgmt, ip: 10.9.0.1/24, vrf: MGMT}]}
  - {id: wlc, type: server, services: {wireless_controller: {}}, interfaces: [{id: eth0, ip: 10.0.0.5/24}]}
  - {id: ap1, type: ap, mode: controller, services: {wireless: {controller: wlc, networks: [{id: staff, ssid: Staff, untagged: true, radio: radio0, security: open}]}}, interfaces: [{id: eth0, ip: 10.0.0.6/24}, {id: radio0}]}
links:
  - {id: l1, a: "r1:wan", b: "r2:wan"}
networks:
  - {id: lan-net, cidr: 10.0.0.0/24}
  - {id: far-net, cidr: 10.2.0.0/24}
`;

test('the model of these tests is valid but for the gateway a test fills in', () => {
  assert.deepEqual(validate.loadModel(YAML).errors.map((e) => e.path), ['devices.srv.services.dhcp.scopes[0].gateway']);
});

async function waitFor(page, expr, what) {
  for (let i = 0; i < 100; i++) {
    if (await page.eval(`!!(${expr})`)) return;
    await page.settle(40);
  }
  assert.fail('timed out: ' + what);
}
const text = (page) => page.eval(`netatlas.exportText()`);
const press = (page, sel) => page.eval(`(() => { const b = document.querySelector(${jsLiteral(sel)}); if (!b) throw new Error('missing ' + ${jsLiteral(sel)}); for (let d = b.closest('details'); d; d = d.parentElement.closest('details')) d.open = true; b.click(); return true; })()`);
const undo = async (page) => {
  await page.eval(`netatlas.undo(), true`);
  await page.settle(80);
};
/** Select a device in Edit and show every part of its form. */
async function form(page, id) {
  await page.eval(`netatlas.select(${jsLiteral('device:' + id)}, true), true`);
  await page.settle(100);
}
async function start(size = { width: 1440, height: 900 }) {
  const page = await openPage(url, size);
  await page.eval(`localStorage.clear(), sessionStorage.clear(), netatlas.loadText(${jsLiteral(YAML)}, 'derived.yaml', 'file'), true`);
  await page.settle(250);
  assert.match(await text(page), /title: derived/, 'the model opened');
  return page;
}

test('NAT asks for no interfaces: the removed keys are warnings, and Delete takes one out as one undo step', { skip, timeout: 60000 }, async () => {
  const page = await start();
  try {
    await form(page, 'r1');
const fields = await page.eval(`[...document.querySelectorAll('#side-body input[data-p], #side-body select[data-p]')].map((x) => x.getAttribute('data-p'))`);
    assert.ok(fields.length > 20, 'the form is there');
    assert.deepEqual(fields.filter((x) => /"nat","(inside|outside)"/.test(x)), [], 'no inside or outside field');
    const before = await text(page);
    assert.match(before, /inside: \[lan\]/);
    const said = await page.eval(`[...document.querySelectorAll('#side-body .issue-fix')].map((b) => b.getAttribute('aria-label') + ' | ' + b.parentElement.textContent)`);
    assert.ok(said.some((x) => /^Delete inside \| .*no longer used/.test(x)), said.join('\n'));
    assert.equal(await page.eval(`[...document.querySelectorAll('#side-body .issue-fix')].filter((b) => b.closest('[data-cat="nat"]')).length`), 2, 'said once each, in NAT rules');
    assert.equal(said.length, 2);
    await press(page, '#side-body .issue-fix[aria-label="Delete inside"]');
    await page.settle(100);
    const after = await text(page);
    assert.doesNotMatch(after, /inside: \[lan\]/);
    assert.match(after, /outside: \[wan\]/, 'only the one key');
    await undo(page);
    assert.equal(await text(page), before);
  } finally {
    await page.close();
  }
});

test('a server lists the devices whose settings name it, and says which it lists itself; a Wireless controller lists its access points; both are links', { skip, timeout: 60000 }, async () => {
  const page = await start();
  try {
    await form(page, 'srv');
    const from = await page.eval(`(() => { const x = [...document.querySelectorAll('#side-body .field')].filter((f) => /^From their settings/.test(f.textContent)); return x.length === 1 ? x[0].textContent : 'count ' + x.length; })()`);
    assert.match(from, /r1 \(also in its settings: can be removed here\), r2/);
    await form(page, 'wlc');
    const aps = await page.eval(`(() => { const f = [...document.querySelectorAll('#side-body .field')].find((x) => /^Managed access points/.test(x.textContent)); return f ? f.textContent : null; })()`);
    assert.match(aps, /ap1/);
    await press(page, '#side-body button.ref[data-goto="device:ap1"]');
    await page.settle(100);
    assert.equal(await page.eval(`(document.querySelector('#side-body [data-command="edit.bulk-ports"]') ? 'ports ' : '') + document.querySelector('#side-body').textContent.includes('ap1')`), 'ports true');
  } finally {
    await page.close();
  }
});

test('an empty field shows what the model says and one press writes it: management interface and VRF, DHCP gateway, VPN prefixes', { skip, timeout: 60000 }, async () => {
  const page = await start();
  try {
    const before = await text(page);
    await form(page, 'fw');
    const hint = (id) => page.eval(`(() => { const x = document.querySelector('#side-body [data-cfg-id="${id}"] input'); return x ? x.placeholder : null; })()`);
    assert.equal(await hint('management.interface'), 'mgmt');
    await press(page, '#side-body [data-cfg-fill="management.interface"]');
    await page.settle(100);
    assert.match(await text(page), /management:\s*(\{\s*interface: mgmt|\n\s+interface: mgmt)/);
    assert.equal(await hint('management.vrf'), 'MGMT', 'the VRF of the management interface');
    assert.equal(await page.eval(`document.querySelectorAll('#side-body [data-cfg-fill]').length`), 0, 'nothing left to fill in');
    await undo(page);
    assert.equal(await text(page), before);

    await form(page, 'r1');
    const fill = await page.eval(`(() => { const b = document.querySelector('#side-body button[data-vpn-fill]'); return b ? b.textContent + ' | ' + b.parentElement.textContent : null; })()`);
    assert.match(fill, /^Replace .* from the model \| .*10\.0\.0\.0\/24 \(protected by r1\).*10\.2\.0\.0\/24 \(protected by r2\)/, 'a written list is named: it is replaced');
    await press(page, '#side-body button[data-vpn-fill]');
    await page.settle(100);
    const vpn = await text(page);
    assert.match(vpn, /local_subnets: \[?"?10\.0\.0\.0\/24/);
    assert.match(vpn, /remote_subnets: \[?"?10\.2\.0\.0\/24/);
    assert.equal(await page.eval(`document.querySelector('#side-body button[data-vpn-fill]').disabled`), true, 'as the model says');
    await undo(page);
    assert.equal(await text(page), before, 'both lists in one undo step');

    await form(page, 'srv');
    const gw = `#side-body [data-p*='"scopes",0,"gateway"']`;
    assert.equal(await page.eval(`document.querySelector(${jsLiteral(gw)}).placeholder`), '10.0.0.1');
    await press(page, `#side-body button[data-act="set-value"][data-p*='"scopes",0,"gateway"']`);
    await page.settle(100);
    assert.match(await text(page), /gateway: 10\.0\.0\.1/);
  } finally {
    await page.close();
  }
});

test('the ruleset editor: Add rule starts in the only filter group with its places; one Ctrl+Z takes the row back', { skip, timeout: 60000 }, async () => {
  const page = await start();
  try {
    await page.eval(`void netatlas.openRulesetEditor('communication_matrix', 'r1'), true`);
    await waitFor(page, `document.querySelector('#modal[open] .rs-grid .rs-row')`, 'the editor');
    await press(page, '#modal .rs-grid .rs-row .rs-cell');
    await press(page, '#modal [data-rs="detail"]');
    await waitFor(page, `document.getElementById('rs-d-filter-group')`, 'the sheet');
    const places = await page.eval(`(() => { const f = document.getElementById('rs-d-filter-group'); f.value = 'from-lan'; f.dispatchEvent(new Event('change', {bubbles: true})); return ['ingress', 'egress'].map((x) => document.getElementById('rs-d-' + x).value).join(); })()`);
    assert.equal(places, 'inside,outside', 'Edit row… shows what the group filled in');
    await press(page, '#modal [data-rs="undo"]');
    await page.settle(100);
    const rows = () => page.eval(`[...document.querySelectorAll('#modal .rs-grid .rs-row')].map((r) => { const at = (id) => { const c = [...document.querySelectorAll('#modal .rs-head .rs-hcell')].findIndex((h) => h.dataset.h === id) - 1; const x = r.querySelector('.rs-cell[data-c="' + c + '"]'); return x && x.firstChild ? x.firstChild.textContent : ''; }; return [at('filter-group'), at('ingress'), at('egress')].join(); })`);
    assert.equal((await rows()).length, 1);
    await press(page, '#modal [data-rs="insert"]');
    await page.settle(150);
    const now = await rows();
    assert.equal(now.length, 2);
    assert.equal(now[1], 'from-lan,inside,outside');
    await press(page, '#modal [data-rs="undo"]');
    await page.settle(150);
    assert.equal((await rows()).length, 1, 'the row and its cells are one step');
  } finally {
    await page.close();
  }
});
