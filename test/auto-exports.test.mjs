// The automatic connections (analysis/implied.ts) in the files NetAtlas writes: draw.io (a layer of their own, data and
// tooltip), the design report (a list by device, only when there are some) and the matrix's `connection` column.
// The model's text stays text in each of them.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { load, model } from './helpers.mjs';

const D = load('diagram/drawio.js');
const I = load('analysis/implied.js');
const { Session } = load('diagram/session.js');
const { renderLogical } = load('diagram/logical.js');
const R = load('ui/design-report.js');
const T = load('analysis/row-connection-text.js');

const HOSTILE = '<img src=x onerror=alert(1)> "q" & \';fillColor=red;';
/** `n` devices that log to log1, and r0 that sends traps there. */
const yaml = (n, reversed = false) => {
  const ds = [`  - {id: log1, label: ${JSON.stringify(HOSTILE)}, type: server, interfaces: [{id: e0, ip: 10.0.0.250/24}], services: {syslog: {}}}`];
  for (let i = 0; i < n; i++) ds.push(`  - {id: r${i}, type: router, interfaces: [{id: e0, ip: 10.0.0.${i + 1}/24}], settings: {logging: {syslog_servers: [10.0.0.250]}${i ? '' : ', snmp: {trap_receivers: [10.0.0.250]}'}}}`);
  return `netatlas: 1\ndevices:\n${(reversed ? ds.reverse() : ds).join('\n')}\nnetworks: [{id: lan, cidr: 10.0.0.0/24}]\n`;
};
const page = (m, on) => {
  const s = new Session(m);
  s.setView('logical');
  const d = I.drawnImplied(m);
  const auto = d.lines
    .map((c) => ({ ref: c.id, protocol: c.protocol, text: `${c.label} · auto`, from: [c.client], to: [c.server] }))
    .concat(d.hubs.map((h) => ({ ref: h.id, protocol: h.protocol, text: `${h.label} · auto`, from: h.members.map((c) => c.client), to: [h.hub] })));
  const r = renderLogical(s.model, s.logicalLayout(), { showLabels: true, showNetworks: true, hiddenProtocols: new Set(), positions: new Map(), ...(on ? { auto } : {}) });
  return { name: 'Logical', view: 'logical', root: r.root, routes: r.routes, boxes: [] };
};
const file = (m, on = true, tooltip) => D.drawioFile({ model: m, version: 't', pages: [page(m, on)], tooltip });

test('draw.io: the lines are on the layer Automatic connections with their data; without them there is no such layer', () => {
  const m = model(yaml(2));
  const f = file(m);
  assert.deepEqual(f.lost, []);
  const layer = /<(?:mxCell|object|UserObject)[^>]*(?:value|label)="Automatic connections"[^>]*>/.exec(f.text);
  assert.ok(layer);
  for (const ref of ['auto:syslog:r0&gt;log1', 'auto:syslog:r1&gt;log1', 'auto:snmp-trap:r0&gt;log1']) assert.ok(f.text.includes(`netatlas_ref="${ref}"`), ref);
  assert.match(f.text, /client="r1" server="log1" port="UDP 514" source="r1 › Logging › Syslog servers"/);
  assert.match(f.text, /port="UDP 162"[^>]*simulated="no"/);
  assert.ok(!file(m, false).text.includes('Automatic connections'));
});

test('draw.io: a gathered line is one node with its count; the same bytes with the lists reversed', () => {
  const f = file(model(yaml(9)));
  assert.deepEqual(f.lost, []);
  assert.match(f.text, /netatlas_ref="auto-hub:syslog&gt;log1"[^>]*server="log1" port="UDP 514" source="9 connections"/);
  assert.equal(file(model(yaml(9, true))).text, f.text);
});

test('draw.io: hostile text of the tooltip is escaped for HTML, then XML, and reaches no style', () => {
  const f = file(model(yaml(1)), true, (ref) => (ref.startsWith('auto') ? [HOSTILE] : []));
  assert.ok(!f.text.includes('<img'));
  assert.ok(f.text.includes('tooltip="&amp;lt;img'));
  for (const [, style] of f.text.matchAll(/ style="([^"]*)"/g)) assert.ok(!/fillColor=red/.test(style));
});

test('the design report lists them by device, marked as from settings; not when switched off or when there are none', () => {
  const html = (m, more = {}) => R.designReportHtml({ model: m, version: '1', fileName: 'x.yaml', issues: { errors: [], warnings: [], findings: [] }, diagrams: [], ...more }).html;
  const m = model(yaml(2));
  const on = html(m);
  assert.match(on, /Automatic connections \(from settings and services\)/);
  assert.match(on, /<td>r1<\/td><td>log1<\/td><td>syslog<\/td><td>UDP 514<\/td><td>r1 › Logging › Syslog servers<\/td>/);
  assert.match(on, /\(not simulated\)<\/td><td>UDP 162<\/td>/);
  assert.ok(!html(m, { autoConnections: false }).includes('svc-auto'));
  assert.ok(!html(model('netatlas: 1\ndevices: [{id: a, type: router}]\n')).includes('svc-auto'));
});

test('the connection column says each row\'s state in ids and settings, never in a cell\'s text', () => {
  const m = model(yaml(2));
  const row = (id, more) => ({ id, action: 'ACCEPT', dir: 'UNI', 's-host': 'r0', 'd-host': 'log1', 'p-type': 'UDP', 'd-port': '514', ...more });
  const t = T.rowConnectionTexts(m, 'log1', [row('r-1'), row('r-2', { 'd-port': '9999' }), row('r-3', { 's-host': '=HYPERLINK("x")' }), { ...row('x'), id: undefined }]);
  assert.deepEqual([...t], [['r-1', 'automatic: from r0 › Logging › Syslog servers'], ['r-2', 'not modelled']]);
});
