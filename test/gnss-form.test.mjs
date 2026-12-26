// Satellite time and position in the Edit form's document operations and in the design report (ui/form-gnss.ts,
// ui/design-report.ts timePositionPart).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { load, validate } from './helpers.mjs';

const { ModelDoc } = load('editor/document.js');
const R = load('ui/design-report.js');
const open = (text) => ModelDoc.fromText(text, 't.yaml', 'file').doc;

const DEVICES = [
  '  - {id: ant, type: sensor, kind: gnss_antenna, antenna: {type: crpa, lna: true, powered_by: rf, gain_db: 38.5}, interfaces: [{id: rf, stack: opaque, signal_role: gnss_rf}]}',
  '  - {id: rx, type: gnss_receiver, services: {gnss: {constellations: [gps], mode: position, secure: {mode: m_code, signal: m, key: KEY, anti_jam: crpa, anti_spoof: true}}}, interfaces: [{id: rf, stack: opaque, signal_role: gnss_rf}, {id: pps, stack: opaque, signal_role: pps}, {id: nav, stack: opaque, signal_role: nav}]}',
  '  - {id: gm, type: server, services: {ntp: {stratum: 1, reference: [{kind: pps, via: pps}], holdover: 4h, oscillator: ocxo}}, interfaces: [{id: e0, ip: 10.0.0.1/24}, {id: pps, stack: opaque, signal_role: pps}]}',
  '  - {id: cam, type: endpoint, interfaces: [{id: nav, stack: opaque, signal_role: nav}]}',
];
const cable = (id, a, b) => `  - {id: ${id}, class: signal, technology: {name: Coax}, topology: point_to_point, endpoints: [{port: "${a}", role: peer, data: send}, {port: "${b}", role: peer, data: receive}]}`;
const CABLES = [cable('c1', 'ant:rf', 'rx:rf'), cable('c2', 'rx:pps', 'gm:pps'), cable('c3', 'rx:nav', 'cam:nav')];
const yaml = (devices = DEVICES, cables = CABLES, key = '"vault:gnss/rx#key"') => `netatlas: 1\ndevices:\n${devices.join('\n').replace('KEY', key)}\ninterconnects:\n${cables.join('\n')}\n`;
const report = (text) => {
  const r = validate.loadModel(text);
  return R.designReportHtml({ model: r.model, version: '9.9.9', fileName: 't.yaml', issues: { errors: r.errors, warnings: r.warnings, findings: r.findings || [] }, diagrams: [] }).html;
};
const part = (html) => (html.indexOf('id="svc-time-position"') < 0 ? '' : html.slice(html.indexOf('id="svc-time-position"'), html.indexOf('id="svc-apps"')));

test('a decimal is written as a number, a text that is none as typed; an antenna, a position and a military signal go with their last value', () => {
  const d = open('netatlas: 1\ndevices:\n  - {id: a, type: sensor, kind: gnss_antenna}\n  - {id: r, type: gnss_receiver}\n');
  const before = d.exportText();
  d.setDecimal(['devices', 0, 'antenna', 'gain_db'], '38.5');
  assert.match(d.exportText(), /gain_db: 38\.5\b/);
  assert.equal(d.result.errors.length, 0);
  d.setDecimal(['devices', 0, 'antenna', 'gain_db'], '');
  const at = ['devices', 1, 'services', 'gnss'];
  d.setText(at.concat('mode'), 'timing');
  d.setDecimal(at.concat('position', 'lat'), '-52.25');
  d.setDecimal(at.concat('position', 'lon'), 'east');
  assert.match(d.exportText(), /lat: -52\.25\b/);
  assert.ok(d.result.errors.some((e) => /is not a longitude/.test(e.message)), 'validation refuses what is no number');
  d.setDecimal(at.concat('position', 'lat'), '');
  d.setDecimal(at.concat('position', 'lon'), '');
  d.setYesNo(at.concat('secure', 'anti_spoof'), 'true');
  d.setYesNo(at.concat('secure', 'anti_spoof'), '');
  assert.equal(d.result.errors.length, 0, d.result.errors.map((e) => e.message).join());
  assert.doesNotMatch(d.exportText(), /antenna:|position:|secure:/);
  while (d.undo());
  assert.equal(d.exportText(), before, 'each edit is one undo step');
});

test('the report names each clock, receiver, antenna and position consumer with its state, and what is only stated', () => {
  assert.equal(validate.loadModel(yaml()).errors.length, 0);
  const p = part(report(yaml()));
  for (const x of ['Time and position sources', '1. Pulse per second (PPS) at pps', 'OCXO', '4 h', '38.5 dB', 'M-code, M', 'key (set, not shown)', 'port nav from rx', 'rejects spoofed signals (as stated)']) assert.ok(p.includes(x), x);
  assert.match(part(report(yaml(DEVICES, CABLES.slice(1)))), /has no satellite signal/, 'without the antenna’s cable the clock’s state says so');
});

test('a key that is no reference never reaches the report', () => {
  const html = report(yaml(DEVICES, CABLES, 'S3cretKeyMaterial'));
  assert.ok(part(html).includes('no key stated'));
  assert.ok(!html.includes('S3cretKeyMaterial'));
});

test('the part does not depend on the order of the file, and a model without such a source has none', () => {
  assert.equal(part(report(yaml())), part(report(yaml(DEVICES.slice().reverse(), CABLES.slice().reverse()))));
  assert.equal(part(report('netatlas: 1\ndevices:\n  - {id: a, type: server, services: {ntp: {stratum: 2}}}\n')), '');
});
