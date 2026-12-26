// TASK-CFGGEN-B, security of time and logging: the checks of NTP keys, NTS and syslog TLS
// (src/analysis/checks-time.ts), and that the rows' secrets are references only, in every message, export and file.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { load, validate } from './helpers.mjs';

const DC = load('analysis/device-config.js');
const W = load('editor/device-config-yaml.js');
const CK = load('analysis/checks.js');
const K = load('model/settings-catalog.js');
const { ModelDoc } = load('editor/document.js');

const CANARY = 'Zq9canaryX7';
const IDS = ['ntp-key-weak', 'ntp-auth-incomplete', 'ntp-nts-with-key', 'syslog-tls-incomplete'];
const text = (logging, more = '') => `netatlas: 1
title: t
devices:
  - id: r1
    type: router
    settings:
      logging: ${logging}
${more}    interfaces: [{id: e0, ip: 10.0.0.1/30}]
`;
const model = (logging, more) => {
  const r = validate.loadModel(text(logging, more));
  assert.deepEqual(r.errors.map((e) => `${e.path}: ${e.message}`), []);
  return r;
};
const found = (logging, more) => CK.runChecks(model(logging, more).model).filter((f) => IDS.includes(f.check)).map((f) => f.check);
const KEYS = 'ntp_keys: [{id: 1, algorithm: sha-256, key: "vault:n/k"}]';

test('ntp-key-weak: MD5 is read, exported and reported; it is not offered as new; the others are quiet', () => {
  const md5 = '{ntp_servers: [{host: 10.9.9.9, key: 1}], ntp_keys: [{id: 1, algorithm: md5, key: "vault:n/k"}]}';
  assert.deepEqual(found(md5), ['ntp-key-weak']);
  const r = model(md5);
  assert.match(String(W.deviceConfigYaml(DC.exportDevice(r.model, r.errors, 'r1').config)), /md5/);
  const alg = K.catalogSetting('logging.ntp_keys').type.columns.find((c) => c.id === 'algorithm');
  assert.deepEqual(alg.discouraged, ['md5']);
  const fine = alg.values.filter((a) => a !== 'md5');
  assert.ok(fine.length >= 4);
  for (const a of fine) assert.deepEqual(found(`{ntp_servers: [{host: 10.9.9.9, key: 1}], ntp_keys: [{id: 1, algorithm: ${a}, key: "vault:n/k"}]}`), [], a);
});

test('ntp-auth-incomplete: a server without a key or NTS on a device that has NTP keys', () => {
  // (a key that is not defined is refused by the format)
  assert.match(validate.loadModel(text(`{ntp_servers: [{host: 10.9.9.9, key: 2}], ${KEYS}}`)).errors[0].message, /names the key 2/);
  assert.deepEqual(found(`{ntp_servers: [{host: 10.9.9.9, key: 1}, 10.9.9.8], ${KEYS}}`), ['ntp-auth-incomplete']);
  assert.deepEqual(found(`{ntp_servers: [{host: 10.9.9.9, key: 1}, {host: 10.9.9.8, nts: true}], ${KEYS}}`), []);
  // the old key covers the servers without one of their own; plain servers without any key are no finding
  assert.deepEqual(found(`{ntp_servers: [{host: 10.9.9.9, key: 1}, 10.9.9.8], ntp_key: "vault:n/old", ${KEYS}}`), []);
  assert.deepEqual(found('{ntp_servers: [10.9.9.9, 10.9.9.8]}'), []);
  // an upstream that joins the one exported list is judged with it
  assert.deepEqual(found(`{ntp_servers: [{host: 10.9.9.9, key: 1}], ${KEYS}}`, '    services: {ntp: {upstreams: [10.9.9.7]}}\n'), ['ntp-auth-incomplete']);
  // NTP written off: nothing is asked
  assert.deepEqual(found(`{ntp: false, ntp_servers: [10.9.9.9], ${KEYS}}`), []);
});

test('ntp-nts-with-key: one server authenticated in two ways', () => {
  assert.deepEqual(found(`{ntp_servers: [{host: 10.9.9.9, nts: true, key: 1}], ${KEYS}}`), ['ntp-nts-with-key']);
  assert.deepEqual(found(`{ntp_servers: [{host: 10.9.9.9, nts: false, key: 1}], ${KEYS}}`), []);
});

test('syslog-tls-incomplete: TLS without a CA, a CA or a name without TLS', () => {
  assert.deepEqual(found('{syslog_servers: [{host: 10.9.9.9, transport: tls}]}'), ['syslog-tls-incomplete']);
  assert.deepEqual(found('{syslog_servers: [{host: 10.9.9.9, transport: tcp, ca: "vault:p/ca"}]}'), ['syslog-tls-incomplete']);
  assert.deepEqual(found('{syslog_servers: [{host: 10.9.9.9, peer_name: log.example}]}'), ['syslog-tls-incomplete']);
  assert.deepEqual(found('{syslog_servers: [{host: 10.9.9.9, transport: tls, ca: "vault:p/ca", peer_name: log.example}, 10.9.9.8]}'), []);
  assert.deepEqual(found('{syslog: false, syslog_servers: [{host: 10.9.9.9, transport: tls}]}'), []);
});

test('a finding never quotes a key reference, and lists a bounded number of servers', () => {
  const rows = Array.from({ length: 8 }, (_, i) => `{host: 10.9.9.${i + 1}, nts: true, key: 1}`).join(', ');
  const fs = CK.runChecks(model(`{ntp_servers: [${rows}], ntp_keys: [{id: 1, algorithm: md5, key: "vault:n/${CANARY}"}]}`).model).filter((f) => IDS.includes(f.check));
  assert.equal(fs.length, 2);
  for (const f of fs) assert.ok(!f.message.includes(CANARY) && !f.message.includes('vault:'), f.message);
  assert.match(fs.find((f) => f.check === 'ntp-nts-with-key').message, /and 3 more/);
});

test('a secret written as text in a new column is an error, in no message, model or export', () => {
  const cases = [
    `{ntp_servers: [10.9.9.9], ntp_keys: [{id: 1, algorithm: sha-256, key: ${CANARY}}]}`,
    `{syslog_servers: [10.9.9.8, {host: 10.9.9.9, transport: tls, ca: ${CANARY}}]}`,
    `{syslog_servers: [{host: 10.9.9.9, transport: tls, ca: "-----BEGIN PRIVATE KEY----- ${CANARY}"}]}`,
    `{ntp_servers: [10.9.9.9], ntp_key: ${CANARY}}`,
    // a key pasted where a server or its number belongs, or under a key the row doesn't have
    `{ntp_servers: [{host: 10.9.9.9, key: ${CANARY}}]}`,
    `{ntp_servers: [{host: 10.9.9.9, secret: ${CANARY}}]}`,
    `{ntp_servers: [{host: 10.9.9.9, key: {id: 1, key: ${CANARY}}}]}`,
  ];
  for (const c of cases) {
    const r = validate.loadModel(text(c));
    assert.ok(r.errors.length, c);
    for (const e of r.errors.concat(r.warnings)) assert.ok(!e.message.includes(CANARY), `${c}\n${e.message}`);
    const x = DC.exportDevice(r.model, r.errors, 'r1');
    assert.ok(!JSON.stringify([x.blockers, x.config ? DC.dcPlain(x.config) : null]).includes(CANARY), c);
  }
});

test('an old file keeps its form: plain servers and ntp_key are written back as they were when something else changes', () => {
  const t = text('{ntp_servers: [10.9.9.9, time.example.net], ntp_key: "vault:n/old", syslog_servers: [10.9.9.8, 10.9.9.7]}');
  const { doc } = ModelDoc.fromText(t);
  const line = t.split('\n').find((l) => l.includes('logging:'));
  doc.setText(['devices', 0, 'description'], 'changed');
  const out = doc.exportText();
  assert.ok(out !== t && out.includes(line), out);
  // the reference reaches the export as written, once
  const x = DC.dcPlain(DC.exportDevice(doc.result.model, doc.result.errors, 'r1').config).settings.logging;
  assert.equal(x.ntp_key, 'vault:n/old');
  assert.deepEqual(x.ntp_servers, ['10.9.9.9', 'time.example.net']);
  assert.ok(!('ntp_keys' in x));
});

test('the model comparison shows no secret written as text in a new column', () => {
  const D = load('analysis/model-diff.js');
  const F = load('analysis/functional-diff.js');
  const before = validate.loadModel(text('{ntp_servers: [10.9.9.9]}'));
  const cases = [
    `{ntp_servers: [10.9.9.9], ntp_keys: [{id: 1, algorithm: sha-256, key: ${CANARY}}]}`,
    `{ntp_servers: [{host: 10.9.9.9, key: ${CANARY}}]}`,
    `{ntp_servers: [10.9.9.9], syslog_servers: [{host: 10.9.9.8, transport: tls, ca: ${CANARY}}]}`,
  ];
  for (const c of cases) {
    const after = validate.loadModel(text(c));
    const d = D.modelDiff(before, after);
    assert.ok(d.objects.length, 'the change is found');
    const all = (o) => o.fields.map((f) => D.fieldText(f)).concat(...o.children.map(all));
    assert.ok(!d.objects.flatMap(all).join('\n').includes(CANARY), c);
    const side = (r) => ({ model: r.model, errors: r.errors, warnings: r.warnings, findings: r.findings });
    assert.ok(!JSON.stringify(F.functionalDiff(side(before), side(after)), (_k, v) => (v instanceof Map ? [...v] : v)).includes(CANARY), c);
  }
  // the number of a key is no secret: it is shown
  const shown = D.modelDiff(before, validate.loadModel(text(`{ntp_servers: [{host: 10.9.9.9, key: 1}], ${KEYS}}`)));
  assert.match(shown.objects.map((o) => o.fields.map((f) => D.fieldText(f)).join()).join() + JSON.stringify(shown.objects), /key/);
});

test('an NTP server’s allowed network with host bits set: a warning that names the network, and only the network is exported', () => {
  const at = (nets) => text('{ntp: true, ntp_servers: [10.9.9.9]}', `    services: {ntp: {allowed_networks: [${nets}]}}\n`);
  const run = (nets) => {
    const r = validate.loadModel(at(nets));
    assert.deepEqual(r.errors, []);
    return { said: r.warnings.filter((w) => /allowed_networks/.test(w.path)).map((w) => w.message), out: DC.dcPlain(DC.exportDevice(r.model, r.errors, 'r1').config).services.ntp.allowed_networks };
  };
  const v4 = run('10.0.0.5/24, 10.0.1.0/24');
  assert.deepEqual(v4.said, ['10.0.0.5/24 has bits set beyond /24: write the network, 10.0.0.0/24']);
  assert.deepEqual(v4.out, ['10.0.0.0/24', '10.0.1.0/24']);
  const v6 = run('"2001:db8::5/64"');
  assert.equal(v6.said.length, 1);
  assert.deepEqual(v6.out, ['2001:db8::/64']);
  // the same network twice is one; a network and a single host stay as they are, without a warning
  assert.deepEqual(run('10.0.0.5/24, 10.0.0.0/24').out, ['10.0.0.0/24']);
  assert.deepEqual(run('10.0.0.0/24, 10.0.0.7/32, 0.0.0.0/0'), { said: [], out: ['10.0.0.0/24', '10.0.0.7/32', '0.0.0.0/0'] });
  // the file keeps what was written
  const t = at('10.0.0.5/24');
  const { doc } = ModelDoc.fromText(t);
  doc.setText(['devices', 0, 'description'], 'changed');
  assert.ok(doc.exportText().includes('10.0.0.5/24'));
});

test('management and SNMP allowed networks with host bits set: a warning that names the network, and only the network is exported', () => {
  for (const cat of ['management', 'snmp']) {
    const on = cat === 'snmp' ? 'enabled: true' : 'ssh: true';
    const at = (nets, where = 'device') => {
      const s = `settings: {${cat}: {${on}, allowed_networks: [${nets}]}}`;
      const t = `netatlas: 1\ntitle: t\n${where === 'profile' ? `config_profiles:\n  - {id: base, ${s}}\n` : ''}devices:\n  - id: r1\n    type: router\n    ${where === 'profile' ? 'profiles: [base]' : s}\n    interfaces: [{id: e0, ip: 10.0.0.1/30}]\n`;
      return t;
    };
    const run = (nets, where) => {
      const r = validate.loadModel(at(nets, where));
      assert.deepEqual(r.errors, [], cat);
      return { said: r.warnings.filter((w) => /allowed_networks/.test(w.path)).map((w) => w.message), out: DC.dcPlain(DC.exportDevice(r.model, r.errors, 'r1').config).settings[cat].allowed_networks };
    };
    const id = `${cat}.allowed_networks`;
    assert.deepEqual(run('10.0.98.0/24, 10.0.99.5/24'), { said: [`${id} entry 2: 10.0.99.5/24 has bits set beyond /24: write the network, 10.0.99.0/24`], out: ['10.0.98.0/24', '10.0.99.0/24'] });
    assert.deepEqual(run('"2001:db8::5/64"').out, ['2001:db8::/64']);
    // one network written twice is exported once
    assert.deepEqual(run('10.0.99.5/24, 10.0.99.0/24, 10.0.99.6/24').out, ['10.0.99.0/24']);
    // networks and a single host stay as they are, without a warning
    assert.deepEqual(run('10.0.99.0/24, 10.0.99.7/32, 0.0.0.0/0'), { said: [], out: ['10.0.99.0/24', '10.0.99.7/32', '0.0.0.0/0'] });
    // from a profile too, said once at the profile
    const p = run('10.0.99.5/24', 'profile');
    assert.equal(p.said.length, 1);
    assert.deepEqual(p.out, ['10.0.99.0/24']);
    // the file keeps what was written
    const { doc } = ModelDoc.fromText(at('10.0.99.5/24'));
    doc.setText(['devices', 0, 'description'], 'changed');
    assert.ok(doc.exportText().includes('10.0.99.5/24'));
  }
});

test('allowed networks: one IPv6 network in two spellings is exported once, as first written', () => {
  const nets = '["2001:DB8:0::/64", "2001:db8::/64"]';
  const r = validate.loadModel(text('{ntp: true, ntp_servers: [10.9.9.9]}', `    services: {ntp: {allowed_networks: ${nets}}}\n`).replace('    settings:\n', `    settings:\n      snmp: {enabled: true, allowed_networks: ${nets}}\n`));
  assert.deepEqual(r.errors, []);
  const c = DC.dcPlain(DC.exportDevice(r.model, r.errors, 'r1').config);
  assert.deepEqual(c.services.ntp.allowed_networks, ['2001:DB8:0::/64']);
  assert.deepEqual(c.settings.snmp.allowed_networks, ['2001:DB8:0::/64']);
});
