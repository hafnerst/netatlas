// TASK-CFGGEN-B: every shape that PR B changed accepts its old form, writes it back unchanged when something
// else is edited, and exports it as before; the one NTP list of a managed network device (DEVICE-CONFIG.md).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { load, root, validate } from './helpers.mjs';

const DC = load('analysis/device-config.js');
const W = load('editor/device-config-yaml.js');
const ED = load('editor/document.js');

const docOf = (t) => ED.ModelDoc.fromText(t, 'x.yaml', 'file').doc;
const exportOf = (text, id) => {
  const r = validate.loadModel(text);
  assert.deepEqual(r.errors.map((e) => `${e.path}: ${e.message}`), []);
  return DC.exportDevice(r.model, r.errors, id);
};
const plain = (text, id = 'r1') => DC.dcPlain(exportOf(text, id).config);
const yamlOf = (text, id = 'r1') => String(W.deviceConfigYaml(exportOf(text, id).config));

// every changed shape in its old form, as the writer writes it
const OLD = `netatlas: 1
title: t
devices:
  - id: r1
    type: router
    router_id: 10.0.0.1
    interfaces:
      - {id: e0, ip: 10.0.0.1/24}
      - {id: e1, ip: 10.0.1.1/24}
    settings:
      logging:
        ntp: true
        ntp_servers: [10.0.0.9, time.example.net]
        ntp_key: vault:net/ntp
        syslog: true
        syslog_servers: [10.0.0.9, log.example.net]
        timestamps: datetime-ms
    x-cisco-ios:
      ip nat translation: timeout 3600
    services:
      ptp: {clock: ordinary, profile: default_e2e_udp4, domain: 10, interfaces: [e1], role: source_capable}
  - id: srv
    type: server
    interfaces: [{id: e0, ip: 10.0.0.9/24}]
    services:
      ntp: {stratum: 2}
      syslog: {port: 6514, transport: tcp}
links:
  - {id: l1, a: "r1:e0", b: "srv:e0"}
`;

const edited = () => {
  const doc = docOf(OLD);
  assert.equal(doc.setSetting({ device: 'r1' }, 'system.location', 'rack 4'), true);
  return doc.exportText();
};

test('an old file is written back as it was after another setting is edited', () => {
  assert.equal(docOf(OLD).exportText(), OLD, 'the fixture is in the writer’s form');
  const text = edited();
  assert.notEqual(text, OLD);
  const added = text.split('\n').filter((l) => !OLD.split('\n').includes(l));
  assert.deepEqual(added.map((l) => l.trim()).filter(Boolean), ['system:', 'location: rack 4'], text);
  for (const line of OLD.split('\n')) assert.ok(text.split('\n').includes(line), line);
});

test('an old file exports as before: plain hosts, the one key, the collector’s own transport', () => {
  const c = plain(OLD);
  assert.deepEqual(c.settings.logging, {
    ntp: true,
    ntp_servers: ['10.0.0.9', 'time.example.net'],
    ntp_key: 'vault:net/ntp',
    syslog: true,
    syslog_servers: ['10.0.0.9', 'log.example.net'],
    timestamps: 'datetime-ms',
  });
  assert.deepEqual(c.services.ptp.profile, 'default_e2e_udp4');
  for (const k of ['transport', 'delay_mechanism', 'clock_step']) assert.equal(c.services.ptp[k], undefined, k);
  assert.deepEqual(c.passthrough['x-cisco-ios'], { 'ip nat translation': 'timeout 3600' });
});

test('the new optional settings are not listed as not stated: an old export gains no line', () => {
  const absent = Object.values(plain(OLD).not_stated).flat();
  assert.ok(absent.includes('buffer_size'), 'the list is there');
  for (const k of ['ntp_keys', 'syslog_facility']) assert.ok(!absent.includes(k), k);
});

test('the edit changes only its own line of the export', () => {
  const before = yamlOf(OLD);
  const after = yamlOf(edited());
  const lines = before.split('\n');
  const added = after.split('\n').filter((l) => !lines.includes(l));
  assert.ok(added.some((l) => l.includes('rack 4')), after);
  for (const l of added) assert.match(l, /rack 4|system:/);
});

test('a list of plain hosts and rows is written as it is given, and read back the same', () => {
  const doc = docOf(OLD);
  const rows = ['10.0.0.9', new Map([['host', 'time.example.net'], ['prefer', true]])];
  assert.equal(doc.setSetting({ device: 'r1' }, 'logging.ntp_servers', rows), true);
  const text = doc.exportText();
  assert.deepEqual(plain(text).settings.logging.ntp_servers, ['10.0.0.9', { host: 'time.example.net', prefer: true }], text);
  assert.equal(docOf(text).exportText(), text);
  assert.equal(doc.setSetting({ device: 'r1' }, 'logging.ntp_servers', ['10.0.0.9', 'time.example.net']), true);
  assert.ok(doc.exportText().includes('ntp_servers: [10.0.0.9, time.example.net]'), doc.exportText());
});

test('a row written with only its host exports as the plain host', () => {
  const t = OLD.replace('syslog_servers: [10.0.0.9, log.example.net]', 'syslog_servers: [{host: 10.0.0.9}, log.example.net]');
  assert.notEqual(t, OLD);
  assert.deepEqual(plain(t).settings.logging.syslog_servers, ['10.0.0.9', 'log.example.net']);
});

test('the three scenarios, in their new forms, are written back unchanged', () => {
  let n = 0;
  for (const name of ['aruba-cx', 'iosxe-edge', 'vyos-edge']) {
    const t = readFileSync(join(root, 'test', 'examples', 'cfggen', name + '.yaml'), 'utf8');
    assert.equal(docOf(t).exportText(), t, name);
    n++;
  }
  assert.equal(n, 3);
});

// ------------------------------------------------------------ one NTP list

const NTP = (servers, upstreams, on = true) => `netatlas: 1
title: t
devices:
  - id: r1
    type: router
    interfaces: [{id: e0, ip: 10.0.0.1/24}]
    settings:
      logging: {ntp: ${on}${servers ? `, ntp_servers: [${servers}]` : ''}}
    services:
      ntp: {stratum: 3${upstreams ? `, upstreams: [${upstreams}]` : ''}}
`;

test('one list: the NTP servers, then the upstreams that are not among them; a list alone stays where it is', () => {
  const both = plain(NTP('10.0.0.9, 10.0.0.8', '10.0.0.7, 10.0.0.9'));
  assert.deepEqual(both.settings.logging.ntp_servers, ['10.0.0.9', '10.0.0.8', '10.0.0.7']);
  assert.equal(both.services.ntp.upstreams, undefined);
  assert.equal(both.services.ntp.stratum, 3);

  const onlyUp = plain(NTP('', '10.0.0.7'));
  assert.deepEqual(onlyUp.services.ntp.upstreams, ['10.0.0.7']);
  assert.equal(onlyUp.settings.logging.ntp_servers, undefined);

  const onlyServers = plain(NTP('10.0.0.9', ''));
  assert.deepEqual(onlyServers.settings.logging.ntp_servers, ['10.0.0.9']);
});

test('one list: with NTP off both stay as written, because the setting has no effect', () => {
  const c = plain(NTP('10.0.0.9', '10.0.0.7', false));
  assert.deepEqual(c.settings.logging.ntp_servers, ['10.0.0.9']);
  assert.deepEqual(c.services.ntp.upstreams, ['10.0.0.7']);
});
