// Under a field that names servers (Configuration's Syslog servers, a host's DNS servers): where each one is in the
// model, and + Add server for one it doesn't have, as one undo step; where no network holds the address it asks.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { jsLiteral, root } from './helpers.mjs';
import { findBrowser } from '../scripts/browser-selftest.mjs';
import { openPage } from '../scripts/cdp.mjs';

const url = pathToFileURL(join(root, 'build', 'netatlas-test.html')).href;
const skip = findBrowser() ? false : 'no Chromium-based browser found (set NETATLAS_BROWSER)';

const YAML = `netatlas: 1
title: servers
devices:
  - id: r1
    type: router
    interfaces: [{id: lan, ip: 10.0.0.1/24}]
    settings: {logging: {syslog_servers: [10.0.0.9, 10.0.0.77, 198.51.100.7, 10.0.0.50]}}
  - {id: log1, label: "<b>log</b>", type: server, interfaces: [{id: eth0, ip: 10.0.0.9/24}], services: {syslog: {}}}
  - {id: a, type: server, interfaces: [{id: eth0, ip: 10.0.0.50/24}], services: {syslog: {}}}
  - {id: b, type: server, interfaces: [{id: eth0, ip: 10.0.0.50/24}], services: {syslog: {}}}
  - {id: pc, type: endpoint, dns_servers: [10.0.0.53], interfaces: [{id: eth0, ip: 10.0.0.20/24}]}
networks: [{id: lan-net, cidr: 10.0.0.0/24}]
`;

async function waitFor(page, expr, what) {
  for (let i = 0; i < 100; i++) {
    if (await page.eval(`!!(${expr})`)) return;
    await page.settle(40);
  }
  assert.fail('timed out: ' + what);
}
const LIST = (field) => `#side-body .srv-links[data-servers="${field}"]`;
const items = (page, field) => page.eval(`[...document.querySelectorAll(${jsLiteral(LIST(field) + ' > li')})].map((li) => [li.dataset.serverState, li.textContent.trim()])`);
const press = (page, sel) => page.eval(`(() => { const b = document.querySelector(${jsLiteral(sel)}); if (!b) throw new Error('missing ' + ${jsLiteral(sel)}); for (let d = b.closest('details'); d; d = d.parentElement.closest('details')) d.open = true; b.click(); return true; })()`);
const yaml = (page) => page.eval('netatlas.exportText()');
/** Select a device in Edit and show every part of its form. */
async function form(page, id) {
  await page.eval(`netatlas.select(${jsLiteral('device:' + id)}, true), true`);
  await page.settle(100);
}
async function start(size = { width: 1440, height: 900 }) {
  const page = await openPage(url, size);
  await page.eval(`localStorage.clear(), sessionStorage.clear(), netatlas.loadText(${jsLiteral(YAML)}, 'servers.yaml', 'file'), true`);
  await page.settle(250);
  assert.match(await yaml(page), /title: servers/, 'the model opened');
  return page;
}

test('each server says where it is; a missing one is added as one step and then leads to its device', { skip, timeout: 60000 }, async () => {
  const page = await start();
  try {
    await form(page, 'r1');
    const S = 'logging.syslog_servers';
    await waitFor(page, `document.querySelector(${jsLiteral(LIST(S))})`, 'the list');
    const l = await items(page, S);
    assert.deepEqual(l.map((x) => x[0]), ['device', 'not-in-model', 'not-in-model', 'ambiguous']);
    assert.match(l[0][1], /10\.0\.0\.9 → log1/);
    assert.match(l[1][1], /10\.0\.0\.77 not in the model/);
    assert.match(l[3][1], /two devices have this address/);
    assert.equal(await page.eval(`document.querySelectorAll('#side-body .srv-links b').length`), 0, 'a label is text');
    const before = await yaml(page);
    await press(page, `${LIST(S)} [data-add-server="10.0.0.77"]`);
    await waitFor(page, `document.querySelector(${jsLiteral(LIST(S) + ' > li:nth-child(2)[data-server-state="device"]')})`, 'the added server is found');
    assert.notEqual(await yaml(page), before);
    await page.eval('netatlas.undo(), true');
    await page.settle(80);
    assert.equal(await yaml(page), before);
  } finally {
    await page.close();
  }
});

test('an address no network holds: a dialog proposes a prefix; Cancel changes nothing, Add server writes the network too', { skip, timeout: 60000 }, async () => {
  const page = await start();
  try {
    await form(page, 'r1');
    const add = `${LIST('logging.syslog_servers')} [data-add-server="198.51.100.7"]`;
    await waitFor(page, `document.querySelector(${jsLiteral(add)})`, 'the button');
    const before = await yaml(page);
    const button = (words) => page.eval(`(() => { const b = [...document.querySelectorAll('#modal button')].find((x) => x.textContent.trim() === ${jsLiteral(words)}); if (!b) throw new Error('no button'); b.click(); return true; })()`);
    await press(page, add);
    await waitFor(page, `document.activeElement && document.activeElement.id === 'srv-where'`, 'the field has the focus');
    assert.equal(await page.eval(`document.querySelector('#srv-where').value`), '198.51.100.0/24');
    await button('Cancel');
    await page.settle(80);
    assert.equal(await yaml(page), before);
    await press(page, add);
    await waitFor(page, `document.querySelector('#srv-where')`, 'the dialog again');
    await button('Add server');
    await waitFor(page, `netatlas.exportText().includes('198.51.100.0/24')`, 'the network is written');
    await page.eval('netatlas.undo(), true');
    await page.settle(80);
    assert.equal(await yaml(page), before);
  } finally {
    await page.close();
  }
});

test('a host\'s DNS servers have the same list', { skip, timeout: 60000 }, async () => {
  const page = await start();
  try {
    await form(page, 'pc');
    await waitFor(page, `document.querySelector(${jsLiteral(LIST('dns_servers'))})`, 'the list');
    assert.deepEqual((await items(page, 'dns_servers')).map((x) => x[0]), ['not-in-model']);
    await press(page, `${LIST('dns_servers')} [data-add-server]`);
    await waitFor(page, `document.querySelector(${jsLiteral(LIST('dns_servers') + ' > li[data-server-state="device"]')})`, 'the added DNS server');
  } finally {
    await page.close();
  }
});
