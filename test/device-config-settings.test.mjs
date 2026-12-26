// The settings sections of the device export on the public example (examples/edge-router.yaml, edge1): effective
// values after the profiles (later wins, the device's own value wins, a port profile over the device's default),
// origins as comments, not_stated, users with references only, determinism, and no secret in any spelling.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { load, model, example, yaml, validate } from './helpers.mjs';

const DC = load('analysis/device-config.js');
const W = load('editor/device-config-yaml.js');

const EDGE = example('edge-router.yaml');
const build = (text, id = 'edge1', opts) => DC.buildDeviceConfig(model(text), id, opts);
const plain = (r) => DC.dcPlain(r.config);
const text = (r) => W.deviceConfigYaml(r.config);

test('effective values: the profiles in order, the device’s own value over them, a port profile over the device’s default', () => {
  const c = plain(build(EDGE));
  assert.equal(c.settings.management.telnet, false, 'from Hardening');
  assert.equal(c.settings.management.console_timeout, 5, 'the device’s own 5 over Hardening’s 10');
  assert.equal(c.settings.management.vty_timeout, 10);
  assert.equal(c.settings.l3.ecmp_max_paths, 4, 'from Core router');
  assert.deepEqual(c.settings.logging.syslog_servers, ['10.1.30.11', '10.1.30.12']);
  assert.equal(c.settings.management.banner_pre_login, 'Authorized access only.');
  const wan = c.interfaces.find((i) => i.id === 'Gi0/0');
  assert.equal(wan.settings.security.urpf, 'strict', 'the WAN port profile over the device default (loose)');
  assert.equal(wan.settings.security.icmp_unreachables, false);
  const lan = c.interfaces.find((i) => i.id === 'Gi0/2');
  assert.equal(lan.settings.security.urpf, 'loose', 'a port without a port profile gets the device default');
});

test('a later profile wins over an earlier one, and the order is the model’s', () => {
  const core = '      l3: {ip_routing: true, ipv6_unicast_routing: true, ecmp_max_paths: 4}';
  const both = EDGE.replace(core, core + '\n      management: {session_limit: 9}');
  assert.equal(plain(build(both)).settings.management.session_limit, 9, 'Core router (listed last) wins over Hardening’s 4');
  const swap = both.replace('profiles: [hardening, core-router]', 'profiles: [core-router, hardening]');
  assert.equal(plain(build(swap)).settings.management.session_limit, 4, 'Hardening (listed last) wins');
});

test('absent is not empty or disabled: an unstated setting is not_stated and not in settings; telnet: false is stated', () => {
  const c = plain(build(EDGE));
  assert.equal('telnet' in c.settings.management, true);
  assert.equal('ssh_timeout' in c.settings.management, false);
  assert.ok(c.not_stated.management.includes('ssh_timeout'));
  assert.ok(!c.not_stated.management.includes('telnet'));
  assert.ok(c.not_stated.system.includes('location'));
  assert.ok(!('hostname' in (c.settings.system || {})), 'the hostname has its own key');
  const bare = plain(build(EDGE.replace(/    profiles: \[hardening, core-router\]\n/, '')));
  assert.equal(bare.settings.management.telnet, undefined, 'without the profile nothing is defaulted');
  assert.ok(bare.not_stated.management.includes('telnet'));
});

test('origins add "from …" comments and change nothing else', () => {
  const a = build(EDGE, 'edge1', { origins: true });
  const t = text(a);
  assert.match(t, /# from profile hardening/);
  assert.match(t, /# set on the device/);
  assert.match(t, /# from port profile wan-port/);
  assert.deepEqual(yaml.toPlain(yaml.parseYaml(t)), plain(build(EDGE)), 'comments only');
});

test('users: the secret is the reference only; roles are listed with permissions; nothing literal reaches the file', () => {
  const r = build(EDGE);
  const c = plain(r);
  assert.deepEqual(c.users, [{ name: 'netadmin', role: 'admin', auth: 'password', secret: 'vault:net/netadmin' }]);
  assert.equal(c.roles[0].id, 'admin');
  assert.ok(c.roles[0].permissions.length === 12);
  const out = text(r);
  assert.doesNotMatch(out, /password:|passphrase|community: (?!")|BEGIN [A-Z ]*PRIVATE/i);
  // a literal in a secret field is an error in the model and is not exported
  const lit = EDGE.replace('secret: "vault:net/netadmin"', 'secret: "hunter2hunter2"');
  assert.ok(validate.loadModel(lit).errors.some((e) => /secret/i.test(e.message)));
  assert.doesNotMatch(JSON.stringify(validate.loadModel(lit).model.index.devices.get('edge1').users), /hunter2/, 'not kept in the model');
});

test('deterministic: the same bytes twice, and the same for a model with its profile and key order reversed', () => {
  assert.equal(text(build(EDGE)), text(build(EDGE)));
  const flipped = EDGE.replace('profiles: [hardening, core-router]', 'profiles: [hardening, core-router]\n    x-cisco-ios: {b: "2", a: "1"}');
  const t = text(build(flipped));
  assert.ok(t.indexOf('not validated') > 0 && /a: .*\n.*b:|b: .*\n.*a:/.test(t));
  assert.equal(t, text(build(flipped)));
});

test('another device’s settings and the profiles’ own labels are not in the file', () => {
  const t = text(build(EDGE));
  assert.doesNotMatch(t, /config_profiles|port_profiles|Hardening|Core router|WAN port/);
});

test('a port’s STP path cost and priority: exported in the interface’s settings when stated, never in not_stated; the ranges', () => {
  const sw = (l2) => `netatlas: 1
title: stp
devices:
  - {id: sw, type: switch, settings: {l2: {stp_mode: rstp}}, interfaces: [{id: p1, vlans: 10, settings: {l2: {${l2}}}}, {id: p2, vlans: 10}]}
`;
  const r = build(sw('stp_cost: 2000, stp_port_priority: 64'), 'sw');
  const c = plain(r);
  const port = (id) => c.interfaces.find((i) => i.id === id);
  assert.deepEqual(port('p1').settings.l2, { stp_cost: 2000, stp_port_priority: 64 });
  assert.equal(port('p2').settings, undefined);
  assert.equal(c.schema_version, 1);
  assert.doesNotMatch(JSON.stringify([c.not_stated, c.not_represented]), /stp_cost|stp_port_priority/);
  assert.match(text(r), /stp_cost: 2000/);
  const errors = (l2) => load('validation/validate.js').loadModel(sw(l2)).errors.map((e) => e.message).join('|');
  for (const ok of ['stp_cost: 1', 'stp_cost: 200000000', 'stp_port_priority: 0', 'stp_port_priority: 240']) assert.equal(errors(ok), '', ok);
  for (const bad of ['stp_cost: 0', 'stp_cost: 200000001', 'stp_cost: 1.5', 'stp_port_priority: 100', 'stp_port_priority: 256', 'stp_port_priority: -16']) assert.match(errors(bad), /l2\.stp_(cost|port_priority)/, bad);
});
