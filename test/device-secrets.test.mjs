// Secrets in the device settings (src/model/secret-ref.ts, decision 7 of the device-settings plan): the grammar of a
// secret reference, the detection of secrets written as text (passthrough, vendor hints, banners, descriptions),
// that no message and no export ever carries a secret on, and hostile inputs (bidi and control characters, huge
// values, prototype keys) bounded in time and without side effects.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { load, validate } from './helpers.mjs';

const S = load('model/secret-ref.js');
const K = load('model/settings-catalog.js');
const DC = load('analysis/device-config.js');
const DCY = load('editor/device-config-yaml.js');

/** The canary: a secret value that must appear in no message and no export. */
const CANARY = 'Zq9canaryX7';

test('secret references: vault, env, ${NAME} and <name> only; every other spelling is refused without quoting it', () => {
  for (const ok of ['vault:net/netadmin', 'vault:a', 'vault:net/core-1/enable#password', 'vault:a.b/c_d', 'env:RADIUS_KEY', '${RADIUS_KEY}', '<radius-secret>', '<a.b_c-1>']) assert.ok(S.parseSecretRef(ok).ok, ok);
  assert.deepEqual(S.parseSecretRef('vault:net/x#pw'), { ok: true, scheme: 'vault', path: 'net/x', field: 'pw' });
  assert.deepEqual(S.parseSecretRef('env:K'), { ok: true, scheme: 'env', path: 'K' });
  const refused = [
    '',
    'hunter2',
    'P@ssw0rd',
    'vault:',
    'vault:/a',
    'vault:a/',
    'vault:a//b',
    'vault:../etc/shadow',
    'vault:a/../b',
    'vault:a/./b',
    'vault:a/%2e%2e/b',
    'vault:a\\b',
    'vault:a b',
    'vault:a\tb',
    'vault:a\u0000b',
    'vault:a／b', // fullwidth solidus, a look-alike of "/"
    'vault:‮abc',
    'vault:a#',
    'vault:a#b#c',
    'VAULT:a',
    'file:/etc/shadow',
    'keychain:x',
    'secret:x',
    'env:',
    'env:1A',
    'env:A-B',
    '${}',
    '${A B}',
    '$(cat /etc/shadow)',
    '<>',
    '<my password is hunter2>',
    '<a>b',
    ' vault:a',
    'vault:a ',
    'vault:' + 'a'.repeat(300),
  ];
  for (const t of refused) {
    const r = S.parseSecretRef(t);
    assert.equal(r.ok, false, JSON.stringify(t));
    if (t.length > 6) assert.ok(r.reason.indexOf(t) < 0, `the reason quotes ${JSON.stringify(t)}`);
  }
  assert.ok(S.parseSecretRef('hunter2:pw').reason.indexOf('hunter2') < 0, 'an unknown scheme is not echoed');
  // the catalog uses this module (no second grammar)
  assert.equal(K.isSecretRef, S.isSecretRef);
  assert.deepEqual([...K.SECRET_SCHEMES], ['vault', 'env']);
});

test('literal secrets in configuration lines: vendor spellings are found, references and look-alike words are not', () => {
  const found = (t) => S.literalSecretIn(t, 'config').length > 0;
  for (const t of [
    `snmp-server community ${CANARY} RO`,
    `username admin privilege 15 secret 9 ${CANARY}`,
    `username admin secret 5 $1$abcd$efghijkl`,
    `enable secret ${CANARY}`,
    `enable password 7 0822455D0A16`,
    `tacacs-server key 7 ${CANARY}`,
    `radius-server key ${CANARY}`,
    `key-string ${CANARY}`,
    `ip ospf message-digest-key 1 md5 ${CANARY}`,
    `ip ospf message-digest-key 10 md5 ${CANARY}`,
    `snmp-server user mon grp v3 auth sha ${CANARY} priv aes 128 Pr1v`,
    `set system root-authentication encrypted-password "$6$salt$hash"`,
    `set snmp community ${CANARY} authorization read-only`,
    `set protocols ospf area 0 interface ge-0/0/0 authentication md5 1 key "$9$abc"`,
    `authentication-key "${CANARY}"`,
    `pre-shared-key ${CANARY}`,
    `password=${CANARY}`,
    `secret: ${CANARY}`,
    `wpa-passphrase ${CANARY}`,
    `-----BEGIN RSA PRIVATE KEY-----`,
    `api-key ${CANARY}`,
  ])
    assert.ok(found(t), t);
  for (const t of [
    'spanning-tree extend system-id',
    'snmp-server community vault:net/snmp-ro RO',
    'username admin privilege 15 secret 9 vault:net/admin',
    'enable secret env:ENABLE',
    'tacacs-server key <tacacs-key>',
    'radius-server key ${RADIUS_KEY}',
    'key chain OSPF-KEYS',
    'key 1',
    'service password-encryption',
    'password encryption aes',
    'password-policy min-length 12',
    'ip community-list 10 permit 65000:1',
    'crypto key generate rsa modulus 2048',
    'keepalive 10',
    'set system login password minimum-length 12',
    'aaa authentication login default group tacacs+ local',
    'snmp-server user mon grp v3 auth sha vault:a priv aes 128 vault:b',
    'no ip http server',
    '',
  ])
    assert.ok(!found(t), t);
  // the findings name the line and a keyword of the module's own list, never the value
  const f = S.literalSecretIn(`hostname r1\nsnmp-server community ${CANARY} RO\nenable secret ${CANARY}`, 'config');
  assert.deepEqual(f, [{ line: 2, what: 'community' }, { line: 3, what: 'secret' }]);
  for (const x of f) assert.ok(S.secretFindingText(x).indexOf(CANARY) < 0);
});

test('literal secrets in prose (banners, descriptions): only hashes, keys and "password: value" with a digit or symbol', () => {
  const found = (t) => S.literalSecretIn(t, 'prose').length > 0;
  for (const t of [`Password: ${CANARY}`, `the password=${CANARY}!`, 'root hash $6$salt$abcdefgh', '-----BEGIN OPENSSH PRIVATE KEY-----']) assert.ok(found(t), t);
  for (const t of ['Authorized access only. Your password expires after 90 days.', 'Password: ask the NOC', 'Forgot your password? Call 555-0100.', 'Changes need a ticket.', 'Unauthorized access is prohibited and will be prosecuted.']) assert.ok(!found(t), t);
});

test('a text longer than the scan limit is one finding, not scanned in part; scanning is linear', () => {
  assert.deepEqual(S.literalSecretIn('a'.repeat(S.SCAN_MAX + 1)), [{ line: 1, what: 'length' }]);
  const t0 = performance.now();
  for (const t of ['password '.repeat(7000), 'key 1 '.repeat(11000), '$'.repeat(69000), ' '.repeat(69000) + 'x', 'a='.repeat(34000), '\n'.repeat(69000)]) S.literalSecretIn(t.slice(0, S.SCAN_MAX), 'config');
  assert.ok(performance.now() - t0 < 2000, `scanning took ${Math.round(performance.now() - t0)} ms`);
});

const MODEL = (extra = '') => `netatlas: 1
title: secrets
roles:
  - id: noc
    base: operator
    vendor_hints: {cisco-ios: "privilege 7 secret ${CANARY}", junos: "class noc"}
custom_settings:
  - {id: fan_mode, type: enum, values: [quiet, max]}
  - {id: backup_password, type: text}
  - {id: backup_key, type: secret}
config_profiles:
  - id: hardening
    description: "Hardening; root password: ${CANARY}!"
    settings:
      management: {banner_pre_login: "Authorized access only.\\nPassword: ${CANARY}1", enable_secret: "${CANARY}"}
      aaa: {servers: [{host: 10.0.0.5, protocol: tacacs, key: "${CANARY}"}]}
      snmp: {communities: [{community: "${CANARY}", access: read-only}], v3_users: [{name: mon, auth: sha-256, auth_key: "${CANARY}", priv: aes-128, priv_key: "vault:net/priv"}]}
    users: [{name: netadmin, role: admin, auth: password, secret: "${CANARY}"}]
    x-cisco-ios: {"snmp-server community": "${CANARY} RO", "spanning-tree extend": "system-id", "password": "${CANARY}"}
port_profiles:
  - {id: user-port, x-cisco-ios: {"authentication key": "${CANARY}"}}
devices:
  - id: r1
    type: router
    profiles: [hardening]
    settings: {system: {contact: "noc; password=${CANARY}#"}, custom: {backup_password: "${CANARY}", backup_key: "${CANARY}"}}
    users: [{name: alice, role: noc, auth: password, secret: "${CANARY}"}, {name: bob, role: noc, auth: password, secret: "vault:net/bob"}]
    x-junos: {"set snmp community": "${CANARY} authorization read-only"}
    interfaces:
      - {id: e0, ip: 10.0.0.1/24, profiles: [user-port], x-cisco-ios: {"ip ospf message-digest-key 1 md5": "${CANARY}"}}
${extra}`;

test('a secret written as text anywhere is an error or a warning, never quoted, never kept in the model, never exported', () => {
  const r = validate.loadModel(MODEL());
  const msgs = r.errors.concat(r.warnings);
  const all = msgs.map((m) => `${m.path}: ${m.message}`).join('\n');
  assert.ok(all.indexOf(CANARY) < 0, `a message quotes the secret:\n${msgs.filter((m) => m.message.includes(CANARY)).map((m) => m.path + ': ' + m.message).join('\n')}`);
  const errAt = (p) => r.errors.some((e) => e.path.startsWith(p));
  const warnAt = (p) => r.warnings.some((e) => e.path.startsWith(p));
  // errors: secret fields, users, passthrough, vendor hints, a custom secret
  for (const p of [
    'config_profiles.hardening.settings.management.enable_secret',
    'config_profiles.hardening.settings.aaa.servers',
    'config_profiles.hardening.settings.snmp.communities',
    'config_profiles.hardening.settings.snmp.v3_users',
    'config_profiles.hardening.users[0].secret',
    'config_profiles.hardening.x-cisco-ios.snmp-server community',
    'config_profiles.hardening.x-cisco-ios.password',
    'port_profiles.user-port.x-cisco-ios.authentication key',
    'roles.noc.vendor_hints.cisco-ios',
    'devices.r1.users[0].secret',
    'devices.r1.settings.custom.backup_key',
    'devices.r1.x-junos.set snmp community',
    'devices.r1.interfaces[0].x-cisco-ios.ip ospf message-digest-key 1 md5',
  ])
    assert.ok(errAt(p), `no error at ${p}\n${all}`);
  // warnings: free text (banner, description, contact, a custom text setting named like a secret)
  for (const p of ['config_profiles.hardening.settings.management.banner_pre_login', 'config_profiles.hardening.description', 'devices.r1.settings.system.contact', 'custom_settings.backup_password.type']) assert.ok(warnAt(p), `no warning at ${p}\n${all}`);
  assert.ok(!errAt('config_profiles.hardening.x-cisco-ios.spanning-tree extend'), 'an ordinary passthrough line stays');
  // nothing with the canary is kept in the model object, except the free text that only warns
  const kept = JSON.stringify(r.model, (k, v) => (v instanceof Map ? Array.from(v) : v instanceof Set ? Array.from(v) : k === 'index' ? undefined : v));
  const keptAt = [];
  let i = kept.indexOf(CANARY);
  while (i >= 0) {
    keptAt.push(kept.slice(Math.max(0, i - 60), i));
    i = kept.indexOf(CANARY, i + 1);
  }
  for (const ctx of keptAt) assert.ok(/banner_pre_login|description|contact|backup_password/.test(ctx), `kept in the model: …${ctx}`);
  // the export is blocked for r1: its own errors and its profiles' and roles' errors count
  const dev = r.model.index.devices.get('r1');
  const scopes = DC.deviceErrorScopes(r.model, dev);
  assert.deepEqual(scopes, ['config_profiles.hardening', 'port_profiles.user-port', 'roles.admin', 'roles.noc']);
  const errors = DC.deviceErrors(r.errors, r.model.devices.map((d) => d.id), 'r1', scopes);
  assert.ok(errors.some((e) => e.startsWith('config_profiles.hardening.users')) && errors.some((e) => e.startsWith('roles.noc.vendor_hints')));
  const blocked = DC.buildDeviceConfig(r.model, 'r1', { errors });
  assert.equal(blocked.config, null);
  // and even unblocked (no errors passed), the document holds no secret: the model kept none of the secret fields
  const forced = DC.buildDeviceConfig(r.model, 'r1', { errors: [] });
  assert.ok(forced.config);
  const text = DCY.deviceConfigYaml(forced.config);
  const leaks = text.split('\n').filter((l) => l.includes(CANARY));
  // only free text that validation warns about may still carry it (the banner, the contact line)
  for (const l of leaks) assert.match(l, new RegExp(`^ *(Password: ${CANARY}1|contact: .*|backup_password: .*)$`), `exported: ${l}`);
  assert.equal(leaks.length, 3, leaks.join('\n'));
  assert.match(text, /secret: "?vault:net\/bob"?/, 'a reference is exported');
  assert.ok(!/alice[\s\S]{0,80}secret/.test(text.slice(text.indexOf('alice'), text.indexOf('alice') + 120)), 'alice is exported without a secret');
  assert.match(text, /spanning-tree extend: system-id/);
  assert.ok(text.indexOf('privilege 7 secret') < 0 && /cisco-ios: privilege 7\n/.test(text), 'the vendor hint with a secret is not exported: the base role\'s hint stays');
  assert.match(text, /junos: class noc/);
});

test('an error in a profile no device uses blocks nobody; the scopes only add the profiles and roles a device uses', () => {
  const issues = [
    { severity: 'error', path: 'config_profiles.other.users[0].secret', message: 'x' },
    { severity: 'error', path: 'config_profiles.hardening2.x', message: 'y' },
    { severity: 'warning', path: 'config_profiles.hardening.x', message: 'w' },
  ];
  assert.deepEqual(DC.deviceErrors(issues, ['r1'], 'r1', ['config_profiles.hardening']), []);
  assert.equal(DC.deviceErrors(issues, ['r1'], 'r1', ['config_profiles.other']).length, 1);
  assert.deepEqual(DC.deviceErrors([{ severity: 'error', path: 'devices.r1.x', message: 'm' }], ['r1'], 'r1'), ['devices.r1.x: m'], 'no scopes: as before');
});

test('hostile keys and text: prototype keys stay data, control and bidi characters are refused, caps hold, in bounded time', () => {
  const before = Object.getOwnPropertyNames(Object.prototype).sort().join();
  const proto = `config_profiles:
  - id: p
    x-cisco-ios: {__proto__: "polluted", constructor: "x", prototype: "y", "toString": "z"}
roles:
  - {id: r, base: admin, vendor_hints: {__proto__: "p", constructor: "c"}}
devices:
  - id: r1
    type: router
    profiles: [p]
    settings: {__proto__: {polluted: true}, management: {__proto__: true}}
    x-cisco-ios: {"a\\u202eb": "x", "line\\nbreak": "y", "ok": "a\\u0000b", "bidi": "a\\u2066b"}
    interfaces: [{id: e0, ip: 10.0.0.1/24}]
`;
  const r = validate.loadModel(`netatlas: 1\ntitle: hostile\n${proto}`);
  assert.equal(Object.getOwnPropertyNames(Object.prototype).sort().join(), before);
  assert.equal({}.polluted, undefined);
  const p = r.model.configProfiles.find((x) => x.id === 'p');
  assert.ok(p.vendor.get('x-cisco-ios') instanceof Map && p.vendor.get('x-cisco-ios').get('__proto__') === 'polluted', 'a prototype key is an ordinary key of a Map');
  const msgs = r.errors.map((e) => `${e.path}: ${e.message}`).join('\n');
  assert.match(msgs, /unknown settings category "__proto__"/);
  assert.match(msgs, /unknown setting "management.__proto__"/);
  for (const k of ['a‮b', 'line\nbreak', 'ok', 'bidi']) assert.ok(r.errors.some((e) => e.path === `devices.r1.x-cisco-ios.${k}`), `no error for ${JSON.stringify(k)}\n${msgs}`);
  assert.equal(r.model.index.devices.get('r1').vendor, undefined, 'nothing of the hostile block is kept');
  // caps: huge values, many entries, many enum values, many hints
  const many = (n, f) => Array.from({ length: n }, (_, i) => f(i)).join(', ');
  const big = `custom_settings:
  - {id: e, type: enum, values: [${many(5000, (i) => 'v' + i)}]}
roles:
  - {id: r, base: admin, vendor_hints: {${many(200, (i) => `v${i}: "h"`)}}}
devices:
  - id: r1
    type: router
    settings: {management: {banner_pre_login: "${'x'.repeat(9000)}"}}
    x-cisco-ios: {${many(400, (i) => `"k${i}": "v"`)}}
    interfaces: [{id: e0, ip: 10.0.0.1/24}]
`;
  const t0 = performance.now();
  const r2 = validate.loadModel(`netatlas: 1\ntitle: big\n${big}`);
  const ms = performance.now() - t0;
  const m2 = r2.errors.map((e) => e.message).join('\n');
  assert.match(m2, /too many values: at most 64/);
  assert.match(m2, /too many vendor hints: at most 32/);
  assert.match(m2, /too many passthrough entries: at most 200/);
  assert.match(m2, /9000 characters long: at most 2000/);
  assert.equal(r2.model.customSettings.find((c) => c.id === 'custom.e').type.values.length, 64);
  assert.ok(ms < 3000, `validation took ${Math.round(ms)} ms`);
});

test('a custom setting of type secret holds a reference only, and is exported as one', () => {
  const r = validate.loadModel(`netatlas: 1
title: custom secret
custom_settings:
  - {id: backup_key, type: secret}
devices:
  - id: r1
    type: router
    settings: {custom: {backup_key: "vault:net/backup"}}
    interfaces: [{id: e0, ip: 10.0.0.1/24}]
`);
  assert.deepEqual(r.errors.map((e) => e.message), []);
  const text = DCY.deviceConfigYaml(DC.buildDeviceConfig(r.model, 'r1', { errors: [] }).config);
  assert.match(text, /backup_key: "?vault:net\/backup"?/);
});

test('the edits refuse a secret written as text: settings, table secret columns, custom secrets, users and vendor hints; nothing is written', () => {
  const ED = load('editor/document.js');
  const d = ED.ModelDoc.fromText(`netatlas: 1
title: edits
custom_settings:
  - {id: backup_key, type: secret}
devices:
  - id: r1
    type: router
    interfaces: [{id: e0, ip: 10.0.0.1/24}]
`, 'x.yaml', 'file').doc;
  const before = d.exportText();
  const row = (k) => new Map([['host', '10.0.0.5'], ['protocol', 'tacacs'], ['key', k]]);
  assert.equal(d.setSetting({ device: 'r1' }, 'management.enable_secret', CANARY), false);
  assert.equal(d.setSetting({ device: 'r1' }, 'aaa.servers', [row(CANARY)]), false);
  assert.equal(d.setSetting({ device: 'r1' }, 'custom.backup_key', CANARY), false);
  assert.equal(d.setUser({ device: 'r1' }, 'alice', { name: 'alice', role: 'admin', auth: 'password', secret: CANARY }), false);
  assert.equal(d.setRole('noc', { id: 'noc', base: 'operator', add: [], remove: [], hints: new Map([['cisco-ios', `privilege 7 secret ${CANARY}`]]) }), false);
  assert.equal(d.exportText(), before, 'nothing written');
  // references go through
  assert.equal(d.setSetting({ device: 'r1' }, 'management.enable_secret', 'vault:net/enable'), true);
  assert.equal(d.setSetting({ device: 'r1' }, 'aaa.servers', [row('vault:net/tacacs')]), true);
  assert.equal(d.setSetting({ device: 'r1' }, 'custom.backup_key', 'env:BACKUP_KEY'), true);
  assert.equal(d.setUser({ device: 'r1' }, 'alice', { name: 'alice', role: 'admin', auth: 'password', secret: 'vault:net/alice' }), true);
  assert.equal(d.setRole('noc', { id: 'noc', base: 'operator', add: [], remove: [], hints: new Map([['cisco-ios', 'privilege 7']]) }), true);
  const text = d.exportText();
  assert.ok(text.indexOf(CANARY) < 0);
  assert.deepEqual(validate.loadModel(text).errors.map((e) => e.message), []);
});
