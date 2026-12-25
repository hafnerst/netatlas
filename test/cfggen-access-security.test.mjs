// TASK-CFGGEN-C, security of identity and access: the checks of src/analysis/checks-access.ts, the rule for a public
// SSH key written as a value (model/secret-ref.ts), and that no pasted secret reaches a message, an export or a
// comparison.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { load, validate } from './helpers.mjs';
import { compareTexts, diffText } from '../scripts/model-diff.mjs';

const DC = load('analysis/device-config.js');
const W = load('editor/device-config-yaml.js');
const CK = load('analysis/checks.js');
const S = load('model/secret-ref.js');

const CANARY = 'Zq9canaryX7';
const IDS = ['ssh-password-no-lockout', 'snmpv3-write-unencrypted', 'user-secret-plain', 'ssh-key-private', 'fhrp-auth-partial'];
const ED = 'ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIKHpJMWD2ttAmYS8Xbkw/mHwcJCKeEo7uSV9vEElIT6k';
const PEM = `-----BEGIN OPENSSH PRIVATE KEY-----\nb3BlbnNzaC1rZXktdjEAAAAA${CANARY}\n-----END OPENSSH PRIVATE KEY-----`;

const text = ({ settings = '{}', users = '', ifaces = '[{id: e0, ip: 10.0.0.1/30}]', protocols = '{}' }) => `netatlas: 1
title: t
devices:
  - id: r1
    type: router
    protocols: ${protocols}
    settings: ${settings}
${users ? `    users: ${users}\n` : ''}    interfaces: ${ifaces}
`;
const findings = (o) => {
  const r = validate.loadModel(text(o));
  assert.deepEqual(r.errors.map((e) => `${e.path}: ${e.message}`), []);
  return CK.runChecks(r.model).filter((f) => IDS.includes(f.check));
};
const found = (o) => findings(o).map((f) => f.check);

test('ssh-password-no-lockout: passwords by SSH without a stated lockout', () => {
  const at = (m, u = '{}', more = '') => found({ settings: `{management: ${m}, users: ${u}${more}}` });
  assert.deepEqual(at('{ssh: true, ssh_password_login: true}'), ['ssh-password-no-lockout']);
  assert.deepEqual(at('{ssh: true, ssh_password_login: true}', '{lockout_attempts: 0}'), ['ssh-password-no-lockout']);
  assert.deepEqual(at('{ssh: true, ssh_password_login: true}', '{lockout_attempts: 5}'), []);
  assert.deepEqual(at('{ssh: true, ssh_password_login: false}'), []);
  // not stated is not "on"
  assert.deepEqual(at('{ssh: true}'), []);
  assert.deepEqual(at('{ssh: false, ssh_password_login: true}'), []);
  // the AAA servers lock out; a local fallback does not
  const aaa = (order) => `, aaa: {enabled: true, authentication_order: ${order}, servers: [{host: 10.9.9.9, protocol: radius, key: "vault:n/r"}]}`;
  assert.deepEqual(at('{ssh: true, ssh_password_login: true}', '{}', aaa('[radius]')), []);
  assert.deepEqual(at('{ssh: true, ssh_password_login: true}', '{}', aaa('[radius, local]')), ['ssh-password-no-lockout']);
});

test('snmpv3-write-unencrypted: read-write access without privacy', () => {
  const at = (row, more = 'version: v3') => found({ settings: `{snmp: {${more}, v3_users: [{name: nms, auth: sha-256, auth_key: "vault:n/a"${row}}]}}` });
  assert.deepEqual(at(', access: read-write'), ['snmpv3-write-unencrypted']);
  assert.deepEqual(at(', access: read-write, priv: aes-128, priv_key: "vault:n/p"'), []);
  assert.deepEqual(at(', access: read-only'), []);
  assert.deepEqual(at(''), []);
  assert.deepEqual(at(', access: read-write', 'enabled: false, version: v3'), []);
});

test('user-secret-plain: a stated plain form, of a user and of the enable secret', () => {
  const user = (more) => found({ users: `[{name: a, role: admin, auth: password, secret: "vault:n/a"${more}}]` });
  assert.deepEqual(user(', secret_form: plain'), ['user-secret-plain']);
  assert.deepEqual(user(', secret_form: sha512'), []);
  assert.deepEqual(user(''), []);
  assert.deepEqual(found({ settings: '{management: {enable_secret: "vault:n/e", enable_secret_form: plain}}' }), ['user-secret-plain']);
});

test('ssh-key-private: a reference named like a private key', () => {
  const keys = (...refs) => found({ users: `[{name: a, role: admin, auth: ssh-key, ssh_keys: [${refs.map((x) => `"${x}"`).join(', ')}]}]` });
  for (const ref of ['vault:net/a#private_key', 'vault:net/a-private', 'env:A_PRIVATE_KEY', '<a-priv-key>']) assert.deepEqual(keys(ref), ['ssh-key-private'], ref);
  for (const ref of ['vault:net/a#public_key', 'vault:private/a#pubkey', 'env:PRIVACY_KEY', ED]) assert.deepEqual(keys(ref), [], ref);
  // the older form of a key user; a password's reference is not a key
  assert.deepEqual(found({ users: '[{name: a, role: admin, auth: ssh-key, secret: "vault:n/a#private"}]' }), ['ssh-key-private']);
  assert.deepEqual(found({ users: '[{name: a, role: admin, auth: password, secret: "vault:n/a#private"}]' }), []);
});

test('fhrp-auth-partial: HSRP or GLBP without authentication beside an authenticated group', () => {
  const at = (p0, p1) => found({ protocols: '{vrrp: {}, hsrp: {}, glbp: {}}', ifaces: `[{id: e0, ip: 10.0.1.2/24, protocols: {${p0}}}, {id: e1, ip: 10.0.2.2/24, protocols: {${p1}}}]` });
  const g = (id, n, auth = '') => `${id}: {group: ${n}, virtual_ip: 10.0.${n}.1${auth}}`;
  const KEY = ', auth: md5, auth-key: "vault:n/f"';
  assert.deepEqual(at(g('vrrp', 1, KEY), g('hsrp', 2)), ['fhrp-auth-partial']);
  assert.deepEqual(at(g('hsrp', 1, KEY), g('glbp', 2)), ['fhrp-auth-partial']);
  assert.deepEqual(at(g('vrrp', 1, KEY), g('hsrp', 2, KEY)), []);
  // nothing is authenticated: no contradiction; a VRRP group may be version 3, which has no authentication
  assert.deepEqual(at(g('vrrp', 1), g('hsrp', 2)), []);
  assert.deepEqual(at(g('hsrp', 1, KEY), g('vrrp', 2)), []);
});

test('no finding quotes a reference, and names are bounded', () => {
  const users = Array.from({ length: 8 }, (_, i) => `{name: u${i}, role: admin, auth: password, secret: "vault:n/${CANARY}", secret_form: plain, ssh_keys: ["vault:n/${CANARY}#private"]}`);
  const fs = findings({ users: `[${users.join(', ')}]` });
  assert.deepEqual(fs.map((f) => f.check).sort(), ['ssh-key-private', 'user-secret-plain']);
  for (const f of fs) {
    assert.ok(!f.message.includes(CANARY) && !f.message.includes('vault:'), f.message);
    assert.match(f.message, /and 3 more/);
  }
});

test('a public SSH key is a value only when it is complete and its comment is harmless', () => {
  for (const ok of [ED, `${ED} admin@laptop`, `${ED} Jane's laptop, 2026`, ED.split(' ')[1]]) assert.equal(S.publicSshKeyProblem(ok), null, ok);
  assert.equal(S.publicSshKeyData(`${ED} a`), S.publicSshKeyData(`${ED}\tb`));
  assert.equal(S.publicSshKeyData(ED.split(' ')[1]), S.publicSshKeyData(ED));
  const bad = {
    [PEM]: /private key/,
    [`b3BlbnNzaC1rZXktdjEAAAAA${CANARY}`]: /private key/,
    [`PuTTY-User-Key-File-3: ssh-ed25519 ${CANARY}`]: /private key/,
    [CANARY]: /no complete public SSH key/,
    [`command="reload" ${ED}`]: /no complete public SSH key/,
    [`${ED}\nno aaa new-model ${CANARY}`]: /no complete public SSH key/,
    [`${ED} a\rno aaa ${CANARY}`]: /not printable ASCII/,
    [`${ED} \u202e${CANARY}`]: /not printable ASCII/,
    [`${ED} \u2028${CANARY}`]: /not printable ASCII/,
    [`${ED} password=${CANARY}`]: /secret/,
    [`${ED} ${'x'.repeat(129)}`]: /too long/,
    [`${ED} ${'x'.repeat(100000)}`]: /no complete public SSH key/,
  };
  for (const [t, why] of Object.entries(bad)) {
    const p = S.publicSshKeyProblem(t);
    assert.match(String(p), why, t.slice(0, 40));
    assert.ok(!String(p).includes(CANARY));
  }
  // the data of a private key without its BEGIN line is found in passthrough and prose as well
  for (const mode of ['config', 'prose']) assert.deepEqual(S.literalSecretIn(`x b3BlbnNzaC1rZXktdjEAAAAA${CANARY}`, mode).map((f) => f.what), ['private key']);
});

test('a secret pasted into a new field is refused, and is in no message, export or comparison', () => {
  const q = JSON.stringify;
  const user = (more) => ({ users: `[{name: a, role: admin, auth: password, secret: "vault:n/a"${more}}]` });
  const cases = [
    user(`, ssh_keys: [${q(PEM)}]`),
    user(`, ssh_keys: [${q(CANARY)}]`),
    user(`, ssh_keys: [${q(`${ED} password=${CANARY}`)}]`),
    user(`, ssh_keys: ${q(CANARY)}`),
    user(`, secret_form: ${q(CANARY)}`),
    { settings: `{management: {enable_secret: "vault:n/e", enable_secret_form: ${CANARY}}}` },
    { settings: `{aaa: {enabled: true, servers: [{host: 10.9.9.9, protocol: radius, key: ${CANARY}}]}}` },
    { settings: `{snmp: {version: v3, v3_users: [{name: nms, auth: sha-256, auth_key: ${CANARY}, access: read-only}]}}` },
    { protocols: '{hsrp: {}}', ifaces: `[{id: e0, ip: 10.0.1.2/24, protocols: {hsrp: {group: 1, virtual_ip: 10.0.1.1, auth: md5, auth-key: ${CANARY}}}}]` },
  ];
  // (a full name is free text: it warns, and the export leaves it out)
  const prose = [user(`, full_name: ${q(`password=${CANARY}`)}`), user(`, full_name: ${q(`$6$salt$${CANARY}`)}`)];
  const plain = text({});
  for (const c of cases.concat(prose)) {
    const t = text(c);
    const r = validate.loadModel(t);
    const what = t.slice(60, 260);
    assert.ok((prose.includes(c) ? r.warnings : r.errors).length > 0, what);
    for (const e of r.errors.concat(r.warnings)) assert.ok(!`${e.path} ${e.message}`.includes(CANARY), `${what}: ${e.message}`);
    assert.ok(!JSON.stringify(diffText(compareTexts(plain, t))).includes(CANARY), what);
    if (!r.model) continue;
    const x = DC.buildDeviceConfig(r.model, 'r1', { errors: [] });
    if (x && x.config) assert.ok(!String(W.deviceConfigYaml(x.config)).includes(CANARY), what);
  }
});
