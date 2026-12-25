// Table settings on the Configuration card and the More… fold (headless Chrome through the DevTools protocol; skipped
// without one): NTP servers with their row options and keys, syslog servers over TLS, the old plain form written back,
// a refused value and a refused secret, "Move to NTP servers", and no sideways scrolling in a narrow window.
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
title: time and logging
config_profiles:
  - {id: base, settings: {logging: {ntp_servers: [10.0.99.10]}}}
devices:
  - id: sw1
    type: switch
    settings: {logging: {ntp_servers: [10.0.99.10, 10.0.99.11], syslog_servers: [10.0.99.20]}}
    services: {ntp: {upstreams: [10.0.99.11, 10.0.99.12]}}
    interfaces: [{id: p1, vlans: 10}]
  - id: sw2
    type: switch
    profiles: [base]
    settings: {logging: {ntp_key: "vault:net/ntp"}}
    interfaces: [{id: p1, vlans: 10}]
  - id: r1
    type: router
    services: {ntp: {stratum: 3}}
    interfaces: [{id: p1}]
`;

const json = async (page, expr) => JSON.parse(await page.eval(`JSON.stringify(${expr})`));
const CARD = '#side-body [data-group="config"]';
const row = (id) => `${CARD} [data-cfg-id="${id}"]`;
const col = (id, k, c) => `${row(id)} .cfg-trows > li:nth-child(${k + 1}) [data-cfg-col="${c}"]`;

async function open(width = 1440, height = 900) {
  const page = await openPage(url, { width, height });
  await page.eval(`localStorage.clear(), sessionStorage.clear(), netatlas.loadText(${jsLiteral(YAML)}, 'time.yaml', 'file'), true`);
  await page.settle(200);
  const errors = await page.eval(`netatlas.mdoc.errors.length`);
  // (a page left open would keep the run waiting)
  if (errors) await page.close();
  assert.equal(errors, 0, 'the model opened without errors');
  return page;
}
async function select(page, id) {
  await page.eval(`netatlas.editor.open.add('grp|config'), netatlas.editor.open.add('grp|netservices'), netatlas.select('device:${id}', true), netatlas.regionTabs.reveal('inspector'), true`);
  await page.settle(80);
  await page.eval(`(() => { const g = document.querySelector('${CARD} [data-cfg-group="monitoring"]'); if (!g.open) g.querySelector('summary').click(); return true; })()`);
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

test('servers are rows: a plain host stays plain, options fold behind it, a refused value is not written', { skip, timeout: 120000 }, async () => {
  const page = await open();
  try {
    await select(page, 'sw1');
    const ntp = 'logging.ntp_servers';
    const before = await text(page);
    assert.deepEqual(await json(page, `[...document.querySelectorAll('${row(ntp)} [data-cfg-col="host"]')].map((x) => x.value)`), ['10.0.99.10', '10.0.99.11']);
    assert.equal(await said(page, ntp, 0), 'Options', 'nothing set: no summary');
    assert.equal(await page.eval(`!!document.querySelector('${row('logging.ntp_keys')}')`), false, 'no key: the NTP keys are not shown');

    // an option makes the row a mapping, the other one stays plain; taking it back writes the old form
    await options(page, ntp, 0);
    await set(page, col(ntp, 0, 'prefer'), true);
    assert.match(await text(page), /ntp_servers: \[\{host: 10\.0\.99\.10, prefer: true\}, 10\.0\.99\.11\]/);
    assert.equal(await said(page, ntp, 0), 'Options · Prefer');
    assert.equal(await page.eval(`document.activeElement.getAttribute('data-cfg-col')`), 'prefer', 'the focus stays on the control');
    assert.equal(await page.eval(`document.querySelector('${row(ntp)} .cfg-ropts').open`), true, 'the options stay open');
    await set(page, col(ntp, 0, 'prefer'), false);
    assert.match(await text(page), /ntp_servers: *(\[10\.0\.99\.10, 10\.0\.99\.11\]|\s+- 10\.0\.99\.10\s+- 10\.0\.99\.11)/);

    // a new row is a draft until it has a host
    const same = await text(page);
    await click(page, `${row(ntp)} [data-cfg-add]`);
    assert.equal(await page.eval(`document.activeElement.getAttribute('data-cfg-col')`), 'host', 'the new row has the focus');
    assert.equal(await text(page), same, 'nothing is written yet');
    await set(page, col(ntp, 2, 'host'), '10.0.99.10');
    assert.equal(await text(page), same, 'a host listed twice is refused');
    assert.match(await page.eval(`document.querySelector('${row(ntp)} .cfg-trows > li:nth-child(3) .cfg-terr').textContent`), /listed twice/);
    await set(page, col(ntp, 2, 'host'), 'time.example.net');
    assert.ok((await text(page)).includes('ntp_servers: [10.0.99.10, 10.0.99.11, time.example.net]'), 'written as a plain host at the end of the list');
    await click(page, `${row(ntp)} .cfg-trows > li:nth-child(3) .cfg-tdel`);
    assert.equal(await text(page), same, 'removed again');

    // undo, one step at a time, back to the file
    for (let i = 0; i < 4; i++) await page.eval(`netatlas.undo(), true`);
    await page.settle(60);
    assert.equal(await text(page), before);
  } finally {
    await page.close();
  }
});

test('an NTP key is added from the server that uses it; a secret typed as text is refused', { skip, timeout: 120000 }, async () => {
  const page = await open();
  try {
    await select(page, 'sw1');
    const keys = 'logging.ntp_keys';
    await options(page, 'logging.ntp_servers', 0);
    await click(page, `${row('logging.ntp_servers')} [data-cfg-newkey]`);
    assert.equal(await page.eval(`document.activeElement.closest('[data-cfg-id]').getAttribute('data-cfg-id')`), keys, 'the new key has the focus');
    const algos = await json(page, `[...document.querySelector(${jsLiteral(col(keys, 0, 'algorithm'))}).options].map((o) => o.value)`);
    assert.ok(algos.includes('sha-256') && !algos.includes('md5'), `a weak algorithm is not offered: ${algos}`);
    const before = await text(page);
    await set(page, col(keys, 0, 'id'), '5');
    await set(page, col(keys, 0, 'algorithm'), 'sha-256');
    await set(page, col(keys, 0, 'key'), 'hunter2');
    assert.equal(await text(page), before, 'the typed secret is not written');
    assert.ok(await page.eval(`document.querySelector('${row(keys)} .cfg-terr').textContent.length > 0`), 'and the reason is shown');
    await set(page, col(keys, 0, 'key'), 'vault:net/ntp5');
    assert.match(await text(page), /ntp_keys:\s+- \{id: 5, algorithm: sha-256, key: "?vault:net\/ntp5"?\}/);
    await set(page, col('logging.ntp_servers', 0, 'key'), '5');
    assert.match(await text(page), /\{host: 10\.0\.99\.10, key: 5\}/);
    assert.equal(await said(page, 'logging.ntp_servers', 0), 'Options · key 5');
    // the older single key shows only where it is written
    assert.equal(await page.eval(`!!document.querySelector('${row('logging.ntp_key')}')`), false);
    await select(page, 'sw2');
    assert.equal(await page.eval(`!!document.querySelector('${row('logging.ntp_key')}')`), true);
  } finally {
    await page.close();
  }
});

test('syslog over TLS: the port is offered, the CA appears; the facility is under More…', { skip, timeout: 120000 }, async () => {
  const page = await open();
  try {
    await select(page, 'sw1');
    const log = 'logging.syslog_servers';
    await options(page, log, 0);
    const cols = () => json(page, `[...document.querySelectorAll('${row(log)} .cfg-ropts [data-cfg-col]')].map((x) => x.getAttribute('data-cfg-col'))`);
    assert.deepEqual(await cols(), ['transport', 'port', 'severity']);
    await set(page, col(log, 0, 'transport'), 'tls');
    assert.deepEqual(await cols(), ['transport', 'port', 'ca', 'peer_name', 'severity']);
    assert.equal(await page.eval(`document.querySelector(${jsLiteral(col(log, 0, 'port'))}).placeholder`), '6514');
    await set(page, col(log, 0, 'ca'), 'vault:pki/log-ca');
    await set(page, col(log, 0, 'port'), '70000');
    assert.match(await page.eval(`document.querySelector('${row(log)} .cfg-terr').textContent`), /^Port/);
    await set(page, col(log, 0, 'port'), '6515');
    assert.match(await text(page), /\{host: 10\.0\.99\.20, transport: tls, port: 6515, ca: "?vault:pki\/log-ca"?\}/);
    const s = await said(page, log, 0);
    assert.equal(s, 'Options · TLS · port 6515 · Trusted CA', 'the reference itself is not in the summary');
    // the CA stays in sight while it is written, whatever the transport
    await set(page, col(log, 0, 'transport'), 'tcp');
    assert.deepEqual(await cols(), ['transport', 'port', 'ca', 'severity']);

    const more = `${CARD} [data-cfg-more="monitoring"]`;
    assert.equal(await page.eval(`document.querySelector('${more}').open`), false);
    assert.equal(await page.eval(`document.querySelector('${more} > summary').textContent`), 'More…');
    await click(page, `${more} > summary`);
    await set(page, `${more} [data-cfg-id="logging.syslog_facility"] select`, 'local6');
    assert.match(await text(page), /syslog_facility: local6/);
    assert.equal(await page.eval(`document.querySelector('${more} > summary').textContent`), 'More… · 1 set');
    assert.equal(await page.eval(`document.querySelector('${more}').open`), true, 'it stays open');
  } finally {
    await page.close();
  }
});

test('a network device has one list of NTP servers: Move to NTP servers', { skip, timeout: 120000 }, async () => {
  const page = await open();
  try {
    await select(page, 'sw1');
    const before = await text(page);
    await click(page, '#side-body [data-act="ntp-move"]');
    const after = await text(page);
    assert.ok(!/upstreams/.test(after), after);
    assert.deepEqual(await json(page, `[...document.querySelectorAll('${row('logging.ntp_servers')} [data-cfg-col="host"]')].map((x) => x.value)`), ['10.0.99.10', '10.0.99.11', '10.0.99.12']);
    assert.equal(await page.eval(`netatlas.mdoc.errors.length`), 0, 'the model stays valid');
    await page.eval(`netatlas.undo(), true`);
    await page.settle(60);
    assert.equal(await text(page), before, 'one step');
    // where nothing is written, the service leads to the one list
    await select(page, 'r1');
    assert.equal(await page.eval(`!!document.querySelector('#side-body [data-act="ntp-move"]')`), false);
    await click(page, '#side-body [data-act="ntp-servers"]');
    assert.ok(await page.eval(`!!document.activeElement.closest('[data-cfg-id="logging.ntp"], [data-cfg-id="logging.ntp_servers"]')`), 'the Configuration card has the focus');
  } finally {
    await page.close();
  }
});

test('the rows fit a narrow window, options open', { skip, timeout: 120000 }, async () => {
  const page = await open(390, 800);
  try {
    await select(page, 'sw1');
    await options(page, 'logging.syslog_servers', 0);
    await set(page, col('logging.syslog_servers', 0, 'transport'), 'tls');
    await options(page, 'logging.ntp_servers', 0);
    const r = await json(page, `(() => { const side = document.querySelector('#side-body'); const b = side.getBoundingClientRect(); const all = [...document.querySelectorAll('${CARD} .cfg-table input, ${CARD} .cfg-table select, ${CARD} .cfg-table button')].filter((x) => x.checkVisibility()); return { n: all.length, over: all.filter((x) => { const q = x.getBoundingClientRect(); return q.right > b.right + 1 || q.left < b.left - 1; }).length, scroll: side.scrollWidth - side.clientWidth }; })()`);
    assert.ok(r.n > 8, `controls are shown: ${r.n}`);
    assert.equal(r.over, 0);
    assert.ok(r.scroll <= 0, `sideways scroll: ${r.scroll}`);
  } finally {
    await page.close();
  }
});
