// Automatic connections across the layers, over every example: keeping them all leaves no doubled line and changes nothing
// the simulation runs; creating every matrix relation leaves no row "not modelled"; and neither the settings behind the
// lines nor the display switch moves a box (they are not in the layout input).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { load, example, exampleNames, model } from './helpers.mjs';

const { ModelDoc } = load('editor/document.js');
const I = load('analysis/implied.js');
const R = load('analysis/row-connection.js');
const { Session } = load('diagram/session.js');
const { layoutInput, layoutSignature } = load('layout/input.js');

const open = (text) => ModelDoc.fromText(text).doc;
/** What a relation says to the simulation, without its id and label. */
const said = (r) => JSON.stringify([r.protocol, r.endpoints.map((e) => e.device), r.direction, r.attrs]);
const sorted = (rs) => rs.map(said).sort();

/** The public and internal examples with their models, and the connections each draws. */
const corpus = exampleNames.map((name) => {
  const text = example(name);
  const m = model(text);
  return { name, text, m, open: I.impliedConnections(m).connections.filter((c) => !c.coveredBy.length) };
});

test('keep all, over every example: one undo step, no line left, and the simulation runs the same relations', () => {
  let kept = 0;
  for (const x of corpus) {
    if (!x.open.length) continue;
    const doc = open(x.text);
    const before = doc.exportText();
    const keep = x.open.flatMap((c) => c.keep);
    const ids = doc.keepAsRelations(keep);
    assert.equal(ids.length, keep.length, x.name);
    assert.equal(new Set(ids).size, ids.length, x.name);
    const m = model(doc.exportText());
    const d = I.drawnImplied(m);
    assert.deepEqual([d.lines.map((c) => c.id), d.hubs.map((h) => h.id)], [[], []], x.name);
    // every kept connection is covered by a relation, so the simulation makes up none for it
    assert.deepEqual(I.serviceRelations(m), [], x.name);
    // what it ran before (made up) is now written, attribute for attribute
    const written = new Set(sorted(m.relations.filter((r) => ids.includes(r.id))));
    for (const r of I.serviceRelations(x.m)) assert.ok(written.has(said(r)), `${x.name}: ${said(r)} is not written`);
    assert.equal(doc.undo(), true);
    assert.equal(doc.exportText(), before, x.name);
    kept += ids.length;
  }
  assert.ok(kept > 0, 'no example has an automatic connection');
});

/** Two matrices with the same traffic, a second port, and rows that are modelled, automatic or no connection (no example has a row left to create). */
const MATRIX = `netatlas: 1
devices:
  - id: core1
    type: router
    interfaces: [{id: e0, ip: 10.0.0.1/24}]
    settings: {logging: {syslog_servers: [10.0.0.9]}}
    communication_matrix:
      - {id: cm-1, s-host: web1, d-host: db1, p-type: TCP, d-port: "5432", dir: UNI, action: ACCEPT}
      - {id: cm-2, s-host: web1, d-host: db1, p-type: TCP, d-port: "443", dir: UNI, action: ACCEPT}
      - {id: cm-3, s-host: core1, d-host: log1, p-type: UDP, d-port: "514", dir: UNI, action: ACCEPT}
      - {id: cm-4, s-host: ANY, d-host: db1, p-type: TCP, d-port: "22", dir: UNI, action: DENY}
  - id: fw1
    type: router
    interfaces: [{id: e0, ip: 10.0.0.2/24}]
    communication_matrix:
      - {id: cm-9, s-host: web1, d-host: db1, p-type: TCP, d-port: "5432", dir: UNI, action: ACCEPT}
  - {id: log1, type: server, interfaces: [{id: e0, ip: 10.0.0.9/24}], services: {syslog: {}}}
  - {id: web1, type: server, interfaces: [{id: e0, ip: 10.0.0.10/24}]}
  - {id: db1, type: server, interfaces: [{id: e0, ip: 10.0.0.11/24}]}
networks: [{id: lan, cidr: 10.0.0.0/24}]
`;

test('create every matrix relation, over every example: one undo step, no row left not modelled, and no second one to make', () => {
  let created = 0;
  for (const x of corpus.concat([{ name: 'matrix', text: MATRIX, m: model(MATRIX) }])) {
    const rows = R.unmodelledRows(x.m).flatMap((u) => u.rows.map((row) => ({ device: u.device, row })));
    if (!rows.length) continue;
    const doc = open(x.text);
    const before = doc.exportText();
    const { create } = R.relationsForRows(x.m, rows);
    const ids = doc.createRelationsFromRows(create.map((p) => ({ relation: p.relation, rows: p.rows.map((r) => ({ device: r.device, row: r.row.id })) })));
    assert.equal(ids.length, create.length, x.name);
    const m = model(doc.exportText());
    assert.deepEqual(R.unmodelledRows(m).map((u) => u.device), [], x.name);
    assert.equal(doc.undo(), true);
    assert.equal(doc.exportText(), before, x.name);
    created += ids.length;
  }
  // cm-1 and fw1's cm-9 share one relation, cm-2 makes the other
  assert.ok(created >= 2, String(created));
});

const BASE = `netatlas: 1
devices:
  - {id: core1, type: router, interfaces: [{id: e0, ip: 10.0.0.1/24}]}
  - {id: log1, type: server, interfaces: [{id: e0, ip: 10.0.0.9/24}], services: {syslog: {}}}
  - {id: web1, type: server, interfaces: [{id: e0, ip: 10.0.0.10/24}]}
networks: [{id: lan, cidr: 10.0.0.0/24}]
`;
const NAMED = BASE.replace('ip: 10.0.0.1/24}]}', 'ip: 10.0.0.1/24}], settings: {logging: {syslog_servers: [10.0.0.9]}}}');

test('a setting that draws a line, and the switch, move nothing: same layout input, same positions', () => {
  assert.equal(layoutSignature(layoutInput(model(NAMED))), layoutSignature(layoutInput(model(BASE))));
  const s = new Session(model(NAMED));
  s.setView('logical');
  assert.deepEqual(s.autoLines().map((l) => l.ref), ['auto:syslog:core1>log1']);
  const boxes = () => {
    const lay = s.logicalLayout();
    return JSON.stringify([...lay.nodes.entries()]);
  };
  const on = boxes();
  s.state.showAuto = false;
  assert.deepEqual(s.autoLines(), []);
  assert.equal(boxes(), on);
  s.setView('physical');
  s.state.showAuto = true;
  assert.deepEqual(s.autoLines(), [], 'the Physical view draws none');
});

test('the line follows its setting: gone with it, and after Keep as relation removing the setting leaves the relation', () => {
  assert.deepEqual(I.drawnImplied(model(BASE)).lines, []);
  const doc = open(NAMED);
  doc.keepAsRelations(I.drawnImplied(model(NAMED)).lines[0].keep);
  const text = doc.exportText().replace(', settings: {logging: {syslog_servers: [10.0.0.9]}}', '');
  const m = model(text);
  assert.equal(m.relations.length, 1);
  assert.deepEqual(I.drawnImplied(m).lines, []);
});
