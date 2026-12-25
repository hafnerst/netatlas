// Identity and access in the forms (headless Chrome through the DevTools protocol; skipped without one): trap receivers and
// SNMP views, a source per service, the options of an AAA server, the users with their password form and SSH keys, HSRP
// authentication, and no sideways scrolling in a narrow window.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { root, jsLiteral } from './helpers.mjs';
import { findBrowser } from '../scripts/browser-selftest.mjs';
import { openPage } from '../scripts/cdp.mjs';

const url = pathToFileURL(join(root, 'build', 'netatlas-test.html')).href;
const skip = findBrowser() ? false : 'no Chromium-based browser found (set NETATLAS_BROWSER)';

const YAML = `netatlas: 1
title: identity and access
config_profiles:
  - {id: base, settings: {management: {interface: mgmt0}}, users: [{name: shared, role: auditor, auth: aaa}]}
devices:
  - id: sw1
    type: switch
    layer3: true
    profiles: [base]
    users:
      - {name: ops, role: admin, secret: "vault:net/ops"}
      - {name: robot, role: operator, auth: ssh-key, secret: "vault:net/robot-key"}
      - {name: anna, role: network-engineer, auth: password, secret: "vault:net/anna", secret_form: sha512, ssh_keys: ["ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIAABAgMEBQYHCAkKCwwNDg8QERITFBUWFxgZGhscHR4f anna@noc"], full_name: Anna Example}
    settings:
      management: {ssh: true, enable_secret: "vault:net/enable", sources: [{service: syslog, interface: lo0}]}
      users: {lockout_attempts: 5}
      aaa: {servers: [{host: 10.0.99.5, protocol: tacacs, key: "vault:net/tac"}, {host: 10.0.99.7, protocol: radius, key: "vault:net/rad", port: 1812, vrf: mgmt, timeout: 5}], authentication_order: [tacacs, local]}
      snmp: {enabled: true, version: v3, trap_receivers: [10.0.99.30, 10.0.99.31], v3_users: [{name: nms, auth: sha-256, auth_key: "vault:net/a", priv: aes-128, priv_key: "vault:net/p"}]}
      l2: {port_auth: dot1x}
    protocols: {hsrp: {}}
    interfaces:
      - {id: mgmt0, routed: true, vrf: mgmt, ip: 10.0.99.2/24}
      - {id: p1, vlans: 10}
      - {id: p2, routed: true, ip: 10.0.1.2/24, protocols: {hsrp: {group: 1, virtual_ip: 10.0.1.1}}}
    logical_interfaces:
      - {id: lo0, type: loopback, ip: 10.255.0.1/32}
`;

const json = async (page, expr) => JSON.parse(await page.eval(`JSON.stringify(${expr})`));
const CARD = '#side-body [data-group="config"]';
const row = (id) => `${CARD} [data-cfg-id="${id}"]`;
const col = (id, k, c) => `${row(id)} .cfg-trows > li:nth-child(${k + 1}) [data-cfg-col="${c}"]`;

async function open(width = 1440, height = 900) {
  const page = await openPage(url, { width, height });
  await page.eval(`localStorage.clear(), sessionStorage.clear(), netatlas.loadText(${jsLiteral(YAML)}, 'access.yaml', 'file'), true`);
  await page.settle(200);
  const errors = await page.eval(`netatlas.mdoc.errors.length`);
  // (a page left open would keep the run waiting)
  if (errors) await page.close();
  assert.equal(errors, 0, 'the model opened without errors');
  return page;
}
async function select(page, id, group = 'monitoring') {
  await page.eval(`netatlas.editor.open.add('grp|config'), netatlas.editor.open.add('grp|ifaces'), netatlas.select('device:${id}', true), netatlas.regionTabs.reveal('inspector'), true`);
  await page.settle(80);
  await page.eval(`(() => { const g = document.querySelector('${CARD} [data-cfg-group="${group}"]'); if (!g.open) g.querySelector('summary').click(); return true; })()`);
  await page.settle(50);
}
const click = async (page, sel) => {
  assert.ok(await page.eval(`(() => { const b = document.querySelector(${jsLiteral(sel)}); if (!b || b.disabled) return false; b.click(); return true; })()`), `no button ${sel}`);
  await page.settle(60);
};
const set = async (page, sel, value) => {
  assert.ok(await page.eval(`(() => { const c = document.querySelector(${jsLiteral(sel)}); if (!c) return false; c.focus(); if (c.type === 'checkbox') c.checked = ${jsLiteral(value)}; else c.value = ${jsLiteral(value)}; c.dispatchEvent(new Event('change', { bubbles: true })); return true; })()`), `no control ${sel}`);
  await page.settle(60);
};
const text = (page) => page.eval(`netatlas.exportText().split('\\nlayout:')[0]`);
const said = (page, id, k) => page.eval(`(document.querySelector(${jsLiteral(`${row(id)} .cfg-trows > li:nth-child(${k + 1}) .cfg-ropts > summary`)}) || {}).textContent || ''`);
const options = (page, id, k) => click(page, `${row(id)} .cfg-trows > li:nth-child(${k + 1}) .cfg-ropts > summary`);

const more = (page, group) => page.eval(`(() => { const m = document.querySelector('${CARD} [data-cfg-more="${group}"]'); if (!m.open) m.querySelector('summary').click(); return m.querySelector('summary').textContent; })()`);
const undoTo = async (page, before) => {
  for (let i = 0; i < 40 && (await text(page)) !== before; i++) await page.eval(`netatlas.undo(), true`);
  assert.equal(await text(page), before, 'Undo leads back to the file, byte for byte');
};

test('SNMP: a trap receiver stays plain until an option is set; a user is limited to a view; both offer what the device has', { skip, timeout: 120000 }, async () => {
  const page = await open();
  try {
    await select(page, 'sw1');
    const before = await text(page);
    const traps = 'snmp.trap_receivers';
    const users = 'snmp.v3_users';
    assert.equal(await page.eval(`document.querySelectorAll('${row(users)} .cfg-trows > li').length`), 1, 'the SNMPv3 users are on the card');
    await options(page, traps, 0);
    assert.match(await page.eval(`document.querySelector(${jsLiteral(col(traps, 0, 'version'))}).selectedOptions[0].textContent`), /automatic: SNMPv3/);
    await set(page, col(traps, 0, 'user'), 'nms');
    assert.match(await text(page), /trap_receivers:\s+- \{host: 10\.0\.99\.30, user: nms\}\s+- 10\.0\.99\.31\n/, 'the other receiver stays plain');
    await set(page, col(traps, 0, 'version'), 'v3');
    assert.equal(await said(page, traps, 0), 'Options · SNMPv3 · user nms');

    // a view is added from the user that needs it: More… opens with the new row
    await options(page, users, 0);
    await click(page, `${row(users)} [data-cfg-newkey]`);
    assert.equal(await page.eval(`document.activeElement.closest('[data-cfg-id]').getAttribute('data-cfg-id')`), 'snmp.views');
    const views = 'snmp.views';
    await set(page, col(views, 0, 'name'), 'ports');
    await set(page, col(views, 0, 'oid'), '1.3.6.1.2.1.2');
    await set(page, col(views, 0, 'mode'), 'include');
    await set(page, col(users, 0, 'view'), 'ports');
    await set(page, col(users, 0, 'access'), 'read-only');
    const now = await text(page);
    assert.match(now, /access: read-only/);
    assert.match(now, /view: ports/);
    assert.equal(await page.eval(`netatlas.mdoc.errors.length`), 0);
    await undoTo(page, before);
  } finally {
    await page.close();
  }
});

test('a source per service: an empty choice says what is used, a row that names nothing is refused, no service twice', { skip, timeout: 120000 }, async () => {
  const page = await open();
  try {
    await select(page, 'sw1', 'access');
    const src = 'management.sources';
    assert.equal(await more(page, 'access'), 'More… · 1 set');
    const before = await text(page);
    assert.equal(await page.eval(`document.querySelector(${jsLiteral(col(src, 0, 'interface'))}).selectedOptions[0].textContent`), 'lo0', 'a loopback is a choice');
    await click(page, `${row(src)} [data-cfg-add]`);
    const services = await json(page, `[...document.querySelector(${jsLiteral(col(src, 1, 'service'))}).options].map((o) => o.value)`);
    assert.ok(services.includes('ntp') && !services.includes('syslog'), `syslog has its row: ${services}`);
    await set(page, col(src, 1, 'service'), 'ntp');
    assert.equal(await text(page), before, 'a service alone is not written');
    await set(page, col(src, 1, 'interface'), 'mgmt0');
    assert.match(await text(page), /\{service: ntp, interface: mgmt0\}/);
    assert.match(await page.eval(`document.querySelector(${jsLiteral(col(src, 1, 'vrf'))}).selectedOptions[0].textContent`), /automatic: mgmt/);
    const same = await text(page);
    await set(page, col(src, 1, 'interface'), '');
    assert.equal(await text(page), same, 'the row would say nothing');
    assert.match(await page.eval(`document.querySelector('${row(src)} .cfg-trows > li:nth-child(2) .cfg-terr').textContent`), /interface or a VRF/);

    // an AAA server without its own source shows the management interface; the port follows the protocol
    await select(page, 'sw1', 'auth');
    await options(page, 'aaa.servers', 0);
    assert.match(await page.eval(`document.querySelector(${jsLiteral(col('aaa.servers', 0, 'interface'))}).selectedOptions[0].textContent`), /automatic: mgmt0/);
    assert.equal(await page.eval(`document.querySelector(${jsLiteral(col('aaa.servers', 0, 'port'))}).placeholder`), '49');
    assert.equal(await said(page, 'aaa.servers', 1), 'Options · port 1812 · timeout 5 s · VRF mgmt');
    await more(page, 'auth');
    await set(page, `${row('aaa.authorization')} [data-cfg-item="commands"]`, true);
    await set(page, `${row('aaa.authorization')} [data-cfg-item="login"]`, true);
    assert.match(await text(page), /authorization: \[login, commands\]/);
    await undoTo(page, before);
  } finally {
    await page.close();
  }
});

const USER = (n) => `[data-rl-user="${n}"]`;
const sheet = async (page) => {
  await page.eval(`netatlas.openProfiles('roles'), true`);
  await page.settle(80);
  await set(page, '[data-rl-target]', 'd:sw1');
};
const key = (n, comment = '') => `ssh-ed25519 ${Buffer.concat([Buffer.from([0, 0, 0, 11]), Buffer.from('ssh-ed25519'), Buffer.from([0, 0, 0, 32]), Buffer.alloc(32, n)]).toString('base64')}${comment ? ' ' + comment : ''}`;

test('a user keeps every field over a save; keys are added and removed; a private key and a password are refused and not kept', { skip, timeout: 120000 }, async () => {
  const page = await open();
  try {
    await sheet(page);
    const before = await text(page);
    const err = () => page.eval(`document.querySelector('[data-rl-uerr]').textContent`);
    // saved without a change: an old user, an old key user and one with every field are written as they were
    const model = () => json(page, `netatlas.mdoc.result.model.devices[0].users`);
    const users = await model();
    assert.equal(users.length, 3);
    for (const n of ['ops', 'robot', 'anna']) await click(page, `${USER(n)} [data-rl-usave]`);
    assert.deepEqual(await model(), users);
    assert.match(await text(page), /\{name: robot, role: operator, auth: ssh-key, secret: "?vault:net\/robot-key"?\}/, 'the old key stays where it was');
    await undoTo(page, before);
    await sheet(page);

    // the form of a password shows with its reference, and not for a user without one
    const shown = (n, c) => page.eval(`document.querySelector('${USER(n)} ${c}').checkVisibility()`);
    assert.equal(await shown('ops', '[data-rl-uform]'), true);
    assert.equal(await shown('robot', '[data-rl-uform]'), false);
    assert.equal(await shown('#new', '[data-rl-uform]'), false);
    await set(page, `${USER('ops')} [data-rl-uform]`, 'scrypt');

    // keys: a public one, the same one with another comment, a private one
    const add = async (n, k) => {
      if (!(await page.eval(`!!document.querySelector('${USER(n)} [data-rl-newkey]')`))) await click(page, `${USER(n)} [data-rl-keyadd]`);
      await set(page, `${USER(n)} [data-rl-newkey]`, k);
    };
    await add('ops', key(7, 'ops@one'));
    await add('ops', key(7, 'ops@two'));
    assert.match(await err(), /in the list already/);
    await add('ops', '-----BEGIN OPENSSH PRIVATE KEY----- b3BlbnNzaC1rZXktdjEAAAAA -----END OPENSSH PRIVATE KEY-----');
    assert.match(await err(), /private key/);
    assert.doesNotMatch(await page.eval(`document.body.textContent + [...document.querySelectorAll('input')].map((x) => x.value).join()`), /b3BlbnNzaC1/, 'the private key is nowhere on the page');
    assert.equal(await text(page), before, 'nothing is written before Save');

    // another user's save keeps what is not saved yet
    await click(page, `${USER('anna')} [data-rl-keydel="0"]`);
    await click(page, `${USER('anna')} [data-rl-usave]`);
    assert.doesNotMatch(await text(page), /anna@noc/);
    assert.equal(await page.eval(`document.querySelectorAll('${USER('ops')} [data-rl-key]').length`), 1);
    assert.equal(await shown('ops', '[data-rl-unsaved]'), true);
    await click(page, `${USER('ops')} [data-rl-usave]`);
    const ops = (await model()).find((u) => u.name === 'ops');
    assert.deepEqual([ops.secret, ops.secretForm, ops.sshKeys], ['vault:net/ops', 'scrypt', [key(7, 'ops@one')]]);

    // a password typed as text; a key user without a key
    await set(page, `${USER('#new')} [data-rl-uname]`, 'zoe');
    await set(page, `${USER('#new')} [data-rl-usecret]`, 'hunter2');
    await click(page, `${USER('#new')} [data-rl-usave]`);
    assert.match(await err(), /must be a reference/);
    assert.equal(await page.eval(`document.querySelector('${USER('#new')} [data-rl-usecret]').value`), '');
    await set(page, `${USER('#new')} [data-rl-uauth]`, 'ssh-key');
    await click(page, `${USER('#new')} [data-rl-usave]`);
    assert.match(await err(), /add one/);
    await add('#new', key(9));
    await click(page, `${USER('#new')} [data-rl-usave]`);
    assert.deepEqual((await model()).find((u) => u.name === 'zoe').sshKeys, [key(9)]);
    assert.doesNotMatch(await text(page), /hunter2/);
    assert.equal(await page.eval(`netatlas.mdoc.errors.length`), 0);
    await undoTo(page, before);
  } finally {
    await page.close();
  }
});

test('HSRP authentication: the key shows once it is on; at 390 px nothing of the new rows scrolls sideways', { skip, timeout: 120000 }, async () => {
  const page = await open(390, 844);
  try {
    await page.eval(`netatlas.editor.open.add('grp|ifaces'), netatlas.select('iface:sw1:p2', true), netatlas.regionTabs.reveal('inspector'), true`);
    await page.settle(100);
    const field = (k) => `(() => [...document.querySelectorAll('#side-body .svc-card[data-svc="hsrp"] [data-p]')].find((x) => x.dataset.p.endsWith('"${k}"]')))()`;
    assert.equal(await page.eval(`!!${field('auth')} && !${field('auth-key')}`), true, 'authentication, without a key');
    await page.eval(`(() => { const s = ${field('auth')}; s.value = 'md5'; s.dispatchEvent(new Event('change', { bubbles: true })); return true; })()`);
    await page.settle(80);
    assert.equal(await page.eval(`!!${field('auth-key')}`), true, 'its key');

    const beyond = (sel) => json(page, `[...document.querySelectorAll('${sel} :is(input, select, button, summary, .mono)')].filter((e) => e.checkVisibility() && e.getBoundingClientRect().right > document.documentElement.clientWidth).map((e) => e.outerHTML.slice(0, 80))`);
    for (const group of ['access', 'auth', 'monitoring']) {
      await select(page, 'sw1', group);
      await page.eval(`(() => { for (const x of document.querySelectorAll('${CARD} [data-cfg-group="${group}"] details')) x.open = true; return true; })()`);
      await page.settle(60);
      assert.ok(await page.eval(`document.querySelector('${CARD} [data-cfg-group="${group}"] input').checkVisibility()`), 'the form is shown');
      assert.deepEqual(await beyond(`${CARD} [data-cfg-group="${group}"]`), [], group);
    }
    await sheet(page);
    assert.ok(await page.eval(`document.querySelector('.rl-users select').checkVisibility()`));
    assert.deepEqual(await beyond('.rl-users'), [], 'users');
  } finally {
    await page.close();
  }
});
