// Automatic connections in the page (headless Chrome; skipped without one): drawn in the Logical view only, selected, explained,
// kept as relations (one, several, all), switched off; the matrix's marks create relations. Each edit is one undo step.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { root, jsLiteral } from './helpers.mjs';
import { findBrowser } from '../scripts/browser-selftest.mjs';
import { openPage } from '../scripts/cdp.mjs';

const url = pathToFileURL(join(root, 'build', 'netatlas-test.html')).href;
const skip = findBrowser() ? false : 'no Chromium-based browser found (set NETATLAS_BROWSER)';

const srv = (id, n, more = '') => `  - {id: ${id}, type: server, interfaces: [{id: e0, ip: 10.0.0.${n}/24}]${more}}\n`;
const MODEL = `netatlas: 1
devices:
  - id: core1
    type: router
    interfaces: [{id: e0, ip: 10.0.0.1/24}]
    settings: {snmp: {enabled: true, trap_receivers: [10.0.0.12]}, logging: {syslog_servers: [10.0.0.11, 10.0.0.99], ntp_servers: [10.0.0.13]}, aaa: {servers: [{host: 10.0.0.14, protocol: radius, key: "vault:a"}]}}
    policy: {enabled: true, default_action: deny}
    communication_matrix:
      - {id: cm-1, s-host: web1, d-host: db1, p-type: TCP, d-port: "5432", dir: UNI, action: ACCEPT}
      - {id: cm-2, s-host: web1, d-host: db1, p-type: TCP, d-port: "443", dir: UNI, action: ACCEPT}
      - {id: cm-3, s-host: core1, d-host: log1, p-type: UDP, d-port: "514", dir: UNI, action: ACCEPT}
      - {id: cm-4, s-host: ANY, d-host: db1, p-type: TCP, d-port: "22", dir: UNI, action: DENY}
      - {id: cm-5, s-host: web1, d-host: log1, p-type: TCP, d-port: "80", dir: UNI, action: ACCEPT}
      - {id: cm-6, s-host: db1, d-host: log1, p-type: TCP, d-port: "80", dir: UNI, action: ACCEPT}
${srv('log1', 11, ', services: {syslog: {}}')}${srv('nms', 12)}${srv('time1', 13, ', services: {ntp: {stratum: 2}}')}${srv('aaa1', 14, ', services: {aaa: {protocol: radius, secret: "<radius-secret>"}}')}${srv('web1', 21)}${srv('db1', 22)}networks: [{id: lan, cidr: 10.0.0.0/24}]
relations:
  - {id: n1, protocol: ntp, endpoints: [core1, time1], direction: unidirectional}
  - {id: h1, protocol: https, endpoints: [web1, db1], direction: unidirectional}
`;
const senders = (n) => MODEL.replace('networks:', Array.from({ length: n }, (_, i) => `  - {id: r${i}, type: router, interfaces: [{id: e0, ip: 10.0.0.${100 + i}/24}], settings: {logging: {syslog_servers: [10.0.0.11]}}}\n`).join('') + 'networks:');

const TRAP = 'auto:snmp-trap:core1>nms';
const RADIUS = 'auto:radius:core1>aaa1';
const SYSLOG = 'auto:syslog:core1>log1';

/** Run page code with a few helpers; `until` waits for the state the test asserts, never for a fixed delay. */
async function withPage(text, run) {
  const page = await openPage(url, { width: 1440, height: 900 });
  const ev = (js) => page.eval(`(async () => {
    const n = netatlas, q = (s) => document.querySelector(s), qa = (s) => [...document.querySelectorAll(s)];
    const until = async (f, what) => { for (let k = 0; k < 300; k++) { const v = f(); if (v) return v; await new Promise((r) => setTimeout(r, 20)); } throw new Error('never: ' + what); };
    const press = (label) => qa('#modal button').find((b) => b.textContent === label).click();
    const rels = () => n.mdoc.result.model.relations.map((r) => r.id);
    ${js} })()`);
  try {
    await page.eval(`localStorage.clear(), sessionStorage.clear(), true`);
    await ev(`n.loadText(${jsLiteral(text)}, 'auto.yaml'); await until(() => n.session, 'the model'); n.setView('logical'); return true`);
    await run(ev, page);
  } finally {
    await page.close();
  }
}

test('drawn dashed in the Logical view, not where a relation covers one, not in the Physical view, and not when switched off', { skip, timeout: 120000 }, () =>
  withPage(MODEL, async (ev) => {
    const drawn = `qa('.auto-conn').map((e) => e.getAttribute('data-ref')).sort()`;
    assert.deepEqual(await ev(`return ${drawn}`), [RADIUS, TRAP, SYSLOG].sort());
    assert.notEqual(await ev(`return getComputedStyle(q('.auto-line')).strokeDasharray`), 'none');
    assert.equal(await ev(`return n.mdoc.canUndo()`), null, 'nothing is written');
    assert.deepEqual(await ev(`n.setView('physical'); const a = qa('.auto-conn').length; n.setView('logical'); const b = qa('.auto-conn').length; q('#opt-auto').click(); const c = qa('.auto-conn').length; q('#opt-auto').click(); return [a, b, c, qa('.auto-conn').length]`), [0, 3, 0, 3]);
    assert.ok(await ev(`n.showTab('legend'); return q('#side-body').textContent.includes('auto: from settings and services')`));
  }));

test('a line says where it comes from, goes to its setting, and is kept as a relation in one undo step', { skip, timeout: 120000 }, () =>
  withPage(MODEL, async (ev, page) => {
    // the pointer on the label: the tooltip; a click: the card
    const at = await ev(`const r = q('.auto-pill[data-ref="${TRAP}"]').getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }`);
    await page.eval(`(() => { const o = { bubbles: true, clientX: ${at.x}, clientY: ${at.y}, pointerId: 1, button: 0 }; const e = document.elementFromPoint(${at.x}, ${at.y}); for (const t of ['pointermove', 'pointerdown', 'pointerup']) { e.dispatchEvent(new PointerEvent(t, o)); if (t === 'pointermove') window.__tip = document.querySelector('#tooltip').textContent; } return true; })()`);
    assert.match(await ev(`return window.__tip`), /SNMP trap: core1 → nms.*From core1 › SNMP › Trap receivers/s);
    const card = await ev(`return q('#side-body').textContent`);
    assert.match(card, /UDP 162/);
    assert.match(card, /simulation doesn’t send it/);
    assert.deepEqual(await ev(`q('[data-auto-act="setting"]').click(); return [n.session.state.selected, document.activeElement.closest('[data-cfg-id]').dataset.cfgId]`), ['device:core1', 'snmp.trap_receivers']);
    assert.deepEqual(await ev(`n.select('${RADIUS}'); q('[data-auto-act="keep"]').click(); return [rels(), n.session.state.selected, qa('.auto-conn').length, q('.auto-matches').textContent]`), [['n1', 'h1', 'radius-core1-aaa1'], 'relation:radius-core1-aaa1', 2, 'Matches settings: core1 › AAA › Servers']);
    assert.deepEqual(await ev(`n.undo(); return [rels(), n.mdoc.canUndo(), qa('.auto-conn').length]`), [['n1', 'h1'], null, 3]);
  }));

test('several lines (Ctrl+click), and all: a preview, then one undo step', { skip, timeout: 120000 }, () =>
  withPage(MODEL, async (ev) => {
    const click = (ref, ctrl) => `(() => { const p = q('.auto-pill[data-ref="${ref}"]'); const r = p.getBoundingClientRect(); const o = { bubbles: true, clientX: r.x + r.width / 2, clientY: r.y + r.height / 2, pointerId: 1, button: 0, ctrlKey: ${ctrl} }; p.dispatchEvent(new PointerEvent('pointerdown', o)); p.dispatchEvent(new PointerEvent('pointerup', o)); })();`;
    assert.deepEqual(await ev(`${click(TRAP, false)} ${click(RADIUS, true)} return [n.selection(), q('[data-auto-act="keep"]').textContent]`), [[TRAP, RADIUS], 'Keep 2 as relations']);
    assert.equal(await ev(`q('[data-auto-act="keep"]').click(); await until(() => q('#modal[open] .auto-preview'), 'the preview'); return qa('#modal .auto-preview li').length + ' ' + rels().length`), '2 2', 'nothing is written before the answer');
    assert.deepEqual(await ev(`press('Keep 2 as relations'); await until(() => rels().length === 4, 'two relations'); n.undo(); return [rels().length, n.mdoc.canUndo()]`), [2, null]);
    assert.deepEqual(await ev(`q('#btn-keep-auto').click(); await until(() => q('#modal[open] .auto-preview'), 'the preview'); press('Keep 3 as relations'); await until(() => rels().length === 5, 'all'); const e = n.mdoc.result.errors.length; const left = qa('.auto-conn').length; n.undo(); return [e, left, rels().length]`), [0, 0, 2]);
  }));

test('eight senders and more are one bundle that lists them', { skip, timeout: 120000 }, () =>
  withPage(senders(8), async (ev) => {
    assert.deepEqual(await ev(`n.select('auto-hub:syslog>log1'); return [q('.auto-count').textContent, q('#auto-title').textContent, qa('.auto-list li').length, q('[data-auto-act="keep"]').textContent]`), ['9', 'syslog · 9 senders: log1', 9, 'Keep 9 as relations']);
  }));

test('a device lists its connections, and + Add server gives a missing one its line', { skip, timeout: 120000 }, () =>
  withPage(MODEL, async (ev) => {
    const text = await ev(`n.select('device:core1'); return q('[data-cat="connections"]').textContent`);
    assert.match(text, /3 automatic · 1 drawn · 1 server without a line/);
    assert.match(text, /10\.0\.0\.99.*not in the model/);
    assert.match(text, /NTP → time1drawn relation, matches the settings/);
    assert.deepEqual(await ev(`q('[data-auto-act="add-server"]').click(); await until(() => n.mdoc.canUndo(), 'the server'); return [qa('.auto-conn').length, /without a line/.test(q('#side-body').textContent)]`), [4, false]);
  }));

test('the matrix: a mark per row; one click writes the relation at once, beside unapplied edits it waits for Apply', { skip, timeout: 120000 }, () =>
  withPage(MODEL, async (ev) => {
    const marks = `qa('.rs-row').map((r) => (r.querySelector('.rs-mk, .rs-mk-no').className.match(/rs-mk-(\\w+)/) || [])[1])`;
    assert.deepEqual(await ev(`window.__done = n.openRulesetEditor('communication_matrix', 'core1'); await until(() => q('#modal[open] .rs-row'), 'the editor'); return ${marks}`), ['none', 'modelled', 'auto', 'no', 'none', 'none']);
    assert.deepEqual(await ev(`q('.rs-mk-none').click(); return [rels(), n.mdoc.canUndo(), ${marks}, q('[data-rs="unmodelled"]').textContent]`), [['n1', 'h1', 'tcp-5432-web1-db1'], 'Create relation', ['modelled', 'modelled', 'auto', 'no', 'none', 'none'], 'Not modelled (2)']);
    assert.match(await ev(`return n.mdoc.exportText()`), /id: cm-1,.*relation: tcp-5432-web1-db1/);
    // the filter shows the rows that are not modelled, and only them
    assert.deepEqual(await ev(`q('[data-rs="unmodelled"]').click(); const a = ${marks}; q('[data-rs="unmodelled"]').click(); return a`), ['none', 'none']);
    // an edit waits in the draft: the click joins it, nothing is written before Apply, and one undo takes both back
    assert.deepEqual(await ev(`const b = q('[data-rs="add"]'); const add = b || qa('#modal button').find((x) => x.textContent === 'Add rule'); add.click(); await until(() => qa('.rs-row').length === 7, 'a new row'); qa('.rs-row .rs-mk-none')[0].click(); return [rels().length, ${marks}.filter((x) => x === 'new').length]`), [3, 1]);
    assert.equal(await ev(`return n.mdoc.canUndo()`), 'Create relation');
  }));

test('a view-only model: the lines and their card are there, nothing can be written', { skip, timeout: 120000 }, () =>
  withPage(MODEL, async (ev) => {
    assert.deepEqual(await ev(`n.setViewOnly(true); n.select('${RADIUS}'); return [q('[data-auto-act="keep"]').disabled, q('[data-auto-act="setting"]').disabled, q('#btn-keep-auto').disabled]`), [true, false, true]);
  }));
