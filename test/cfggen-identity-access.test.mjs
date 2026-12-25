// TASK-CFGGEN-C: every shape that PR C changed accepts its old form (a user with one secret, trap receivers as a
// list of hosts), writes it back unchanged when something else is edited, and exports it as before.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { load, validate } from './helpers.mjs';

const DC = load('analysis/device-config.js');
const ED = load('editor/document.js');

const docOf = (t) => ED.ModelDoc.fromText(t, 'x.yaml', 'file').doc;
const plain = (text, id = 'r1') => {
  const r = validate.loadModel(text);
  assert.deepEqual(r.errors.map((e) => `${e.path}: ${e.message}`), []);
  return DC.dcPlain(DC.exportDevice(r.model, r.errors, id).config);
};

// the old forms, as the writer writes them
const OLD = `netatlas: 1
title: t
devices:
  - id: r1
    type: router
    router_id: 10.0.0.1
    interfaces:
      - {id: e0, ip: 10.0.0.1/24}
    settings:
      management:
        ssh: true
        enable_secret: vault:net/enable
      aaa:
        enabled: true
        servers:
          - {host: 10.0.0.9, protocol: radius, key: vault:net/radius, port: 1812}
      snmp:
        enabled: true
        version: v2c
        trap_receivers: [10.0.0.9, nms.example.net]
    users:
      - {name: ann, role: admin, auth: password, secret: vault:net/ann}
      - {name: bot, role: network-engineer, auth: ssh-key, secret: vault:net/bot}
  - id: srv
    type: server
    interfaces: [{id: e0, ip: 10.0.0.9/24}]
links:
  - {id: l1, a: "r1:e0", b: "srv:e0"}
`;

const edited = () => {
  const doc = docOf(OLD);
  assert.equal(doc.setSetting({ device: 'r1' }, 'system.location', 'rack 4'), true);
  return doc.exportText();
};

test('an old user and an old trap list are written back as they were after another setting is edited', () => {
  assert.equal(docOf(OLD).exportText(), OLD, 'the fixture is in the writer’s form');
  const text = edited();
  const added = text.split('\n').filter((l) => !OLD.split('\n').includes(l));
  assert.deepEqual(added.map((l) => l.trim()).filter(Boolean), ['system:', 'location: rack 4'], text);
  for (const line of OLD.split('\n')) assert.ok(text.split('\n').includes(line), line);
});

test('an old file exports as before: one secret per user, trap receivers as hosts, no new key', () => {
  const c = plain(OLD);
  assert.deepEqual(c.users, [
    { name: 'ann', role: 'admin', auth: 'password', secret: 'vault:net/ann' },
    { name: 'bot', role: 'network-engineer', auth: 'ssh-key', secret: 'vault:net/bot' },
  ]);
  assert.deepEqual(c.settings.snmp.trap_receivers, ['10.0.0.9', 'nms.example.net']);
  assert.equal(c.settings.management.sources, undefined);
  assert.equal(c.settings.management.enable_secret_form, undefined);
  const absent = Object.values(c.not_stated).flat();
  assert.ok(absent.includes('buffer_size'), 'the list is there');
  for (const k of ['password_history', 'password_max_age', 'ssh_port', 'ssh_password_login', 'sources', 'authorization', 'views', 'port_auth_clients']) {
    assert.ok(!absent.includes(k), k);
  }
});

test('trap receivers as hosts and rows are written as given; a row with only its host is the plain host', () => {
  const doc = docOf(OLD);
  const rows = ['10.0.0.9', new Map([['host', 'nms.example.net'], ['version', 'v2c']])];
  assert.equal(doc.setSetting({ device: 'r1' }, 'snmp.trap_receivers', rows), true);
  const text = doc.exportText();
  assert.deepEqual(plain(text).settings.snmp.trap_receivers, ['10.0.0.9', { host: 'nms.example.net', version: 'v2c' }], text);
  assert.equal(docOf(text).exportText(), text);
  const t = OLD.replace('[10.0.0.9, nms.example.net]', '[{host: 10.0.0.9}, nms.example.net]');
  assert.notEqual(t, OLD);
  assert.deepEqual(plain(t).settings.snmp.trap_receivers, ['10.0.0.9', 'nms.example.net']);
});
