// The edits of the automatic connections (editor/connections-doc.ts) and where a named server leads
// (analysis/server-place.ts): each is one undo step, writes a valid model and keeps model text as text.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { load, validate } from './helpers.mjs';

const { ModelDoc } = load('editor/document.js');
const P = load('analysis/server-place.js');

const BASE = `netatlas: 1
devices:
  - id: core1
    type: router
    interfaces:
      - {id: e0, ip: 10.0.99.1/24}
      - {id: e1, ip: 10.1.0.1/24}
    settings:
      logging: {syslog_servers: [10.0.99.20]}
    communication_matrix:
      - {id: cm-1, s-host: pc1, d-host: log1, p-type: TCP, d-port: "443", action: ACCEPT}
      - {id: cm-2, s-host: pc1, d-host: log1, p-type: TCP, d-port: "22", action: ACCEPT}
  - id: fw2
    type: router
    interfaces:
      - {id: e0, ip: 10.2.0.1/24}
    communication_matrix:
      - {id: cm-3, s-host: pc1, d-host: log1, p-type: TCP, d-port: "443", action: ACCEPT}
  - id: pc1
    type: server
    interfaces:
      - {id: eth0, ip: 10.1.0.5/24}
  - id: log1
    type: server
    interfaces:
      - {id: eth0, ip: 10.1.0.6/24}
networks:
  - {id: mgmt, cidr: 10.0.99.0/24}
  - {id: lan, cidr: 10.1.0.0/24}
`;
const open = (t = BASE) => ModelDoc.fromText(t).doc;
const clean = (doc) => {
  const r = validate.loadModel(doc.exportText());
  assert.deepEqual(r.errors.map((e) => e.message), []);
  return r.model;
};
/** One undo takes the whole edit back, byte for byte. */
const oneStep = (doc, before) => {
  assert.equal(doc.undo(), true);
  assert.equal(doc.exportText(), before);
};
const rel = (a, b, protocol = 'syslog', attrs) => ({ protocol, endpoints: [{ device: a }, { device: b }], direction: 'unidirectional', ...(attrs ? { attrs } : {}) });

test('keep as relation: one and several, each one undo step, with their attributes and unique ids', () => {
  const doc = open();
  const before = doc.exportText();
  assert.deepEqual(doc.keepAsRelations([rel('core1', 'log1', 'syslog', [['service-proto', 'TCP 6514']])]), ['syslog-core1-log1']);
  const m = clean(doc);
  assert.deepEqual(m.relations[0].attrs, [['service-proto', 'TCP 6514']]);
  assert.equal(m.relations[0].direction, 'unidirectional');
  oneStep(doc, before);
  const ids = doc.keepAsRelations([rel('core1', 'log1'), rel('core1', 'log1'), rel('fw2', 'log1', 'ntp')]);
  assert.equal(new Set(ids).size, 3);
  assert.equal(clean(doc).relations.length, 3);
  oneStep(doc, before);
  assert.deepEqual(doc.keepAsRelations([]), []);
  assert.equal(doc.exportText(), before);
});

test('ids of 64 characters give a relation id the format takes', () => {
  const long = 'd'.repeat(64);
  const doc = open(BASE.replace(/\bfw2\b/g, long));
  const ids = doc.keepAsRelations([rel(long, 'log1'), rel(long, 'pc1')]);
  assert.ok(ids.every((i) => i.length <= 64), ids.join());
  assert.equal(clean(doc).relations.length, 2);
});

test('hostile attribute text is written as text', () => {
  for (const evil of ['a: b\n- c', '"}], x: 1', '# c', '&a *a', '!!js x', '\u2028k', "it's", '{a: 1}']) {
    const doc = open();
    doc.keepAsRelations([rel('core1', 'log1', 'syslog', [['upstream', evil]])]);
    assert.deepEqual(clean(doc).relations[0].attrs, [['upstream', evil]]);
  }
});

test('create relation: two devices\' rows for one relation, one undo step', () => {
  const doc = open();
  const before = doc.exportText();
  const ids = doc.createRelationsFromRows([
    { relation: { ...rel('pc1', 'log1', 'https'), direction: 'bidirectional' }, rows: [{ device: 'core1', row: 'cm-1' }, { device: 'fw2', row: 'cm-3' }] },
    { relation: rel('pc1', 'log1', 'ssh'), rows: [{ device: 'core1', row: 'cm-2' }] },
    { relation: rel('pc1', 'log1', 'dns'), rows: [{ device: 'core1', row: 'cm-99' }] },
  ]);
  assert.equal(ids.length, 2);
  const m = clean(doc);
  assert.equal(m.relations.length, 2);
  const row = (d, i) => m.index.devices.get(d).commMatrix[i].relation;
  assert.deepEqual([row('core1', 0), row('fw2', 0), row('core1', 1)], [ids[0], ids[0], ids[1]]);
  oneStep(doc, before);
});

test('create relation: joined to the edit just made, both are one undo step under its label', () => {
  const doc = open();
  const before = doc.exportText();
  const spec = [{ relation: rel('pc1', 'log1', 'ssh'), rows: [{ device: 'core1', row: 'cm-2' }] }];
  doc.keepAsRelations([rel('core1', 'log1')]);
  doc.createRelationsFromRows(spec, { joinSerial: doc.undoTop() });
  assert.equal(doc.canUndo(), 'Keep as relation');
  assert.equal(clean(doc).relations.length, 2);
  oneStep(doc, before);
  // a step that is no longer on top is not joined
  doc.keepAsRelations([rel('core1', 'log1')]);
  const old = doc.undoTop();
  doc.keepAsRelations([rel('fw2', 'log1')]);
  doc.createRelationsFromRows(spec, { joinSerial: old });
  assert.equal(doc.canUndo(), 'Create relation');
});

test('add server: every service gives a valid model whose address the setting then finds', () => {
  for (const service of ['syslog', 'ntp', 'aaa', 'monitoring', 'dns']) {
    const doc = open();
    const before = doc.exportText();
    const r = doc.addServerFor({ address: '10.0.99.20', service, client: 'core1', protocol: 'tacacs' });
    assert.ok('id' in r, JSON.stringify(r));
    const m = clean(doc);
    assert.deepEqual(P.serverStatus(m, '10.0.99.20'), { host: '10.0.99.20', state: 'device', devices: [r.id], canAdd: false });
    const d = m.index.devices.get(r.id);
    assert.deepEqual(d.interfaces[0].addresses, ['10.0.99.20/24']);
    // the network's only router is the way out
    assert.equal(d.routes.length, 1);
    oneStep(doc, before);
  }
});

test('add server: no network asks for a prefix, several of one length ask which, a taken or reserved address is refused', () => {
  const doc = open();
  const before = doc.exportText();
  const add = (o) => doc.addServerFor({ service: 'syslog', client: 'core1', ...o });
  assert.ok('problem' in add({ address: '192.0.2.9' }));
  assert.ok('problem' in add({ address: '192.0.2.9', prefix: '10.9.0.0/24' }));
  assert.ok('problem' in add({ address: '10.1.0.6' }));
  assert.ok('problem' in add({ address: '10.0.99.255' }));
  assert.ok('problem' in add({ address: 'log.example' }));
  assert.equal(doc.exportText(), before);
  assert.equal(P.serverPlace(doc.result.model, '192.0.2.9').proposed, '192.0.2.0/24');
  assert.ok('id' in add({ address: '192.0.2.9', prefix: '192.0.2.0/24' }));
  assert.equal(clean(doc).networks.length, 3);
  oneStep(doc, before);
  const two = open(BASE + '  - {id: mgmt2, cidr: 10.0.99.0/24}\n');
  assert.equal(P.serverPlace(two.result.model, '10.0.99.20').network, undefined);
  assert.ok('problem' in two.addServerFor({ address: '10.0.99.20', service: 'ntp', client: 'core1' }));
  assert.ok('id' in two.addServerFor({ address: '10.0.99.20', service: 'ntp', client: 'core1', network: 'mgmt2' }));
  clean(two);
});

test('server status: one device, none, two', () => {
  const m = open(BASE.replace('10.1.0.6/24', '10.1.0.5/24')).result.model;
  const text = (h) => P.statusText(P.serverStatus(m, h));
  assert.equal(text('10.0.99.1'), '→ core1');
  assert.equal(text('10.0.99.20'), 'not in the model');
  assert.equal(text('10.1.0.5'), 'two devices have this address');
  assert.equal(P.serverStatus(m, 'nowhere.example').canAdd, false);
});
