// The military signal of a GNSS receiver and its key: what the device export writes (analysis/device-config-gnss.ts),
// what blocks it, and that no key shows in a message, an export or a comparison.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { load, validate } from './helpers.mjs';

const DC = load('analysis/device-config.js');
const Y = load('editor/device-config-yaml.js');
const MD = load('analysis/model-diff.js');
const FD = load('analysis/functional-diff.js');
const { secureValueShown } = load('model/gnss.js');

const KEY = 'A1B2C3D4E5F60718293A4B5C6D7E8F90';
const FULL = 'mode: m_code, signal: m, key: "vault:gnss/rx#key", key_expires: 2027-03-31, anti_jam: crpa, anti_spoof: true';
const SITE = ({ secure = FULL, gnss = 'constellations: [galileo, gps], bands: [L2, L1], mode: timing, survey_in: 90m', port = '', reverse = false } = {}) => {
  const ports = [
    `{id: rf, stack: opaque, signal_role: gnss_rf}`,
    `{id: pps10, stack: opaque, signal_role: pps${port}}`,
    `{id: pps2, stack: opaque, signal_role: pps}`,
    `{id: aux, stack: opaque}`,
    `{id: e0, ip: 10.0.0.1/24}`,
  ];
  return `netatlas: 1
devices:
  - {id: ant, type: sensor, kind: gnss_antenna, antenna: {type: crpa, lna: true, powered_by: rf}, interfaces: [{id: rf, stack: opaque, signal_role: gnss_rf}]}
  - id: rx
    type: gnss_receiver
    services:
      gnss: {${gnss}${secure ? `, secure: {${secure}}` : ''}}
      ntp: {stratum: 1, oscillator: rubidium, holdover: 4h, reference: [{kind: gnss, via: rf}, {kind: pps, via: pps2}]}
    interfaces: [${(reverse ? ports.reverse() : ports).join(', ')}]
  - {id: rx2, type: gnss_receiver}
interconnects:
  - {id: c1, class: signal, topology: point_to_point, technology: {name: coax}, endpoints: [{port: "ant:rf", data: send}, {port: "rx:rf", data: receive}]}
`;
};
const issues = (r) => r.errors.concat(r.warnings);
/** What an issue shows (it also holds its place in the source, which nothing prints). */
const texts = (r) => issues(r).map((x) => [x.path, x.message]);
const exported = (text, id = 'rx') => {
  const r = validate.loadModel(text);
  return DC.exportDevice(r.model, issues(r), id);
};
const plain = (res) => {
  assert.deepEqual(res.blockers, []);
  return DC.dcPlain(res.config);
};

test('the export writes the receiver as stated, its key only as the reference, and the ports a reference names', () => {
  const res = exported(SITE());
  const c = plain(res);
  assert.deepEqual(c.services.gnss, {
    constellations: ['gps', 'galileo'],
    bands: ['L1', 'L2'],
    mode: 'timing',
    survey_in: '5400s',
    secure: { mode: 'm_code', signal: 'm', key: 'vault:gnss/rx#key', key_expires: '2027-03-31', anti_jam: 'crpa', anti_spoof: true },
  });
  assert.deepEqual(c.services.ntp, { stratum: 1, oscillator: 'rubidium', holdover: '14400s', reference: [{ kind: 'gnss', via: 'rf' }, { kind: 'pps', via: 'pps2' }] });
  assert.deepEqual(c.signal_ports, [{ id: 'pps2', signal_role: 'pps' }, { id: 'pps10', signal_role: 'pps' }, { id: 'rf', signal_role: 'gnss_rf', data: 'receive' }]);
  for (const x of c.services.ntp.reference) assert.ok(c.signal_ports.some((p) => p.id === x.via), x.via);
  const left = res.notRepresented.map((x) => x.what);
  assert.ok(left.includes('interfaces.aux'), 'a port without a signal role is still named as left out');
  assert.ok(!left.some((w) => /gnss|interfaces\.(rf|pps)/.test(w)), left.join());
  assert.equal(Y.deviceConfigYaml(res.config), Y.deviceConfigYaml(exported(SITE({ reverse: true })).config), 'the order of the file changes nothing');
});

test('nothing is made up: no block, no field, no direction that the model does not state', () => {
  assert.equal(plain(exported(SITE(), 'rx2')).services, undefined);
  assert.equal(plain(exported(SITE(), 'rx2')).signal_ports, undefined);
  assert.deepEqual(plain(exported(SITE({ secure: '', gnss: 'mode: timing, position: {lat: -48.5, lon: 11.25}' }))).services.gnss, { mode: 'timing', position: { lat: -48.5, lon: 11.25 } });
  assert.deepEqual(plain(exported(SITE({ secure: 'mode: saasm' }))).services.gnss.secure, { mode: 'saasm' });
});

test('a military signal without its key says so; the optional fields are in no list', () => {
  assert.deepEqual(plain(exported(SITE({ secure: 'mode: saasm' }))).services.gnss.not_stated, ['secure.key']);
  assert.equal(plain(exported(SITE({ secure: 'mode: saasm, key: <rx-key>' }))).services.gnss.not_stated, undefined);
  assert.equal(plain(exported(SITE({ secure: '' }))).services.gnss.not_stated, undefined);
});

test('what is hardware is named as left out: the week rollover, an antenna', () => {
  const what = (res) => res.notRepresented.map((x) => x.what);
  const rx = exported(SITE({ gnss: 'rollover: 2038-11-20' }));
  assert.ok(what(rx).includes('services.gnss.rollover'));
  assert.equal(plain(rx).services.gnss.rollover, undefined);
  assert.ok(what(exported(SITE(), 'ant')).includes('antenna'));
});

test('a signal port’s texts follow the rule of texts: left out and listed, never quoted', () => {
  assert.equal(plain(exported(SITE({ port: ', description: To rack 4' }))).signal_ports[1].description, 'To rack 4');
  for (const d of ['"a\\nno aaa"', '"a\\u202eb"', `"password: ${KEY}"`]) {
    const res = exported(SITE({ port: `, description: ${d}, attrs: {note: ${KEY}}` }));
    assert.equal(plain(res).signal_ports[1].description, undefined, d);
    const what = res.notRepresented.map((x) => x.what);
    assert.ok(what.includes('signal_ports.pps10.description') && what.includes('signal_ports.pps10.attrs'), what.join());
    assert.ok(!Y.deviceConfigYaml(res.config).includes(KEY), d);
  }
});

const PASTED = ['mode: saasm, key: K', 'mode: K', 'mode: saasm, signal: K', 'mode: saasm, key_expires: K', 'mode: saasm, anti_jam: K', 'mode: saasm, anti_spoof: K', 'mode: saasm, crypto_variable: K', 'mode: saasm, key: [K]', 'mode: saasm, signal: {a: K}'].map((x) => x.replace('K', KEY));

test('a key pasted anywhere in the block blocks the export and shows in no message, export or comparison', () => {
  const good = validate.loadModel(SITE());
  for (const secure of PASTED) {
    const bad = validate.loadModel(SITE({ secure }));
    const res = DC.exportDevice(bad.model, issues(bad), 'rx');
    assert.equal(res.config, null, secure);
    assert.ok(res.blockers.length > 0, secure);
    for (const [name, x] of [['issues', texts(bad)], ['export', res], ['model', MD.modelDiff(good, bad)], ['model, reversed', MD.modelDiff(bad, good)], ['functions', FD.functionalDiff(good, bad)]]) {
      assert.ok(!JSON.stringify(x).includes(KEY), `${name}: ${secure}`);
    }
  }
  // the whole block written as one text
  const text = SITE({ secure: '' }).replace('survey_in: 90m', `survey_in: 90m, secure: ${KEY}`);
  const whole = validate.loadModel(text);
  assert.ok(whole.errors.length > 0);
  assert.ok(!JSON.stringify([texts(whole), MD.modelDiff(good, whole), FD.functionalDiff(good, whole)]).includes(KEY));
});

test('a comparison shows what changed in the block, and of the key only that it did', () => {
  const a = validate.loadModel(SITE());
  const b = validate.loadModel(SITE({ secure: FULL.replace('gnss/rx#key', 'gnss/other#key').replace('2027-03-31', '2028-03-31').replace('anti_spoof: true', 'anti_spoof: false') }));
  const md = MD.modelDiff(a, b);
  const fields = JSON.stringify(md);
  assert.ok(fields.includes('2027-03-31') && fields.includes('2028-03-31'), 'an expiry date is no secret');
  const lines = FD.functionalDiff(a, b).configurations;
  const text = JSON.stringify(lines);
  for (const p of ['services.gnss.secure.key', 'services.gnss.secure.key_expires', 'services.gnss.secure.anti_spoof']) assert.equal(text.split(`"${p}"`).length, 2, `${p} once: ${text}`);
  assert.ok(!/gnss\/(rx|other)/.test(fields + text));
  const none = JSON.stringify(FD.functionalDiff(a, validate.loadModel(SITE({ secure: 'mode: m_code' }))).configurations);
  assert.ok(none.includes('not_stated'), none);
});

test('secureValueShown: the words, dates and flags of a field, and nothing else', () => {
  for (const [k, v] of [['mode', 'saasm'], ['signal', 'p_y'], ['anti_jam', 'none'], ['anti_spoof', 'false'], ['key_expires', '2027-03-31']]) assert.ok(secureValueShown(k, v), k);
  for (const [k, v] of [['mode', KEY], ['mode', 'p_y'], ['key', 'vault:a/b'], ['key', 'saasm'], ['key_expires', '2027-02-30'], ['anti_spoof', 'yes'], ['toString', 'x'], ['__proto__', 'x']]) assert.ok(!secureValueShown(k, v), k);
});
