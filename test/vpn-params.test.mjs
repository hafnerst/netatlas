// A VPN's configuration parameters (services.vpn.wireguard / ipsec, src/model/vpn-params.ts): additive, nothing assumed,
// secrets only as references, hostile values refused, exported as written with what is missing named.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { load, validate } from './helpers.mjs';

const V = load('model/vpn-params.js');
const D = load('analysis/device-config.js');
const W = load('editor/device-config-yaml.js');
const { SCHEMA } = load('yaml/schema.js');
const DOC = load('editor/document.js');

const KEY = 'xTIBA5rboUvnH4htodjb6e697QjLERt1NAB4mZqp8Dg=';
const KEY2 = 'TrMvSoP4jYQlY6RIzBgbssQqY3vxI2Pi+y71lOWWXX0=';
const model = (tech, params, op = 'operation: site_to_site, tunnels: [t0]', ip = ', ip: 169.254.0.1/30') => `netatlas: 1
title: vpn
devices:
  - id: r1
    type: router
    services:
      vpn:
        {${op}, technology: ${tech}, protected: [10.1.0.0/16]${params ? ', ' + params : ''}}
    interfaces: [{id: wan, ip: 203.0.113.2/30}, {id: lan, ip: 10.1.0.1/16}]
    logical_interfaces: [{id: t0, type: tunnel${ip}, source: wan, destination: 198.51.100.2}]
`;
const run = (t) => validate.loadModel(t);
const at = (list) => list.map((i) => `${i.path}: ${i.message}`).filter((x) => /vpn/.test(x));
const vpnOf = (t) => {
  const r = run(t);
  assert.deepEqual(r.errors.map((e) => e.message), []);
  const c = D.buildDeviceConfig(r.model, 'r1');
  assert.ok(c.config, JSON.stringify(c.blockers));
  return W.deviceConfigYaml(c.config);
};

const WG = `wireguard: {private_key: "vault:vpn/r1", listen_port: 51820, peers: [{name: b1, public_key: "${KEY}", endpoint: "198.51.100.2:51820", allowed_ips: [10.2.0.0/16], keepalive: 25}]}`;
const IPSEC = 'ipsec: {peers: [{name: b1, tunnel: t0, ike_version: 2, auth: psk, psk: "vault:vpn/b1", encryption: aes-256-gcm, dh_group: 19, pfs: 19, ike_lifetime: 28800, ipsec_lifetime: 3600}]}';

test('the parameter definitions and the format schema name the same keys', () => {
  const keys = (l) => l.map((p) => p.key).sort();
  assert.deepEqual(keys(V.WIREGUARD_PARAMS).concat('peers').sort(), SCHEMA.vpnWireguard.slice().sort());
  assert.deepEqual(keys(V.WIREGUARD_PEER), SCHEMA.vpnWireguardPeer.slice().sort());
  assert.deepEqual(keys(V.IPSEC_PEER), SCHEMA.vpnIpsecPeer.slice().sort());
});

test('a VPN without parameters is what it always was: no error and no warning; the export says what is not stated', () => {
  for (const tech of ['wireguard', 'ipsec']) {
    const r = run(model(tech, ''));
    assert.deepEqual(at(r.errors.concat(r.warnings)), []);
    assert.match(vpnOf(model(tech, '')), new RegExp(`not_stated: \\[${tech}\\]|not_stated:\\n\\s+- ${tech}`));
  }
});

test('complete parameters: no warning, exported as written, references and all; nothing is not stated', () => {
  for (const [tech, p] of [['wireguard', WG], ['ipsec', IPSEC]]) {
    const r = run(model(tech, p));
    assert.deepEqual(at(r.errors.concat(r.warnings)), []);
    const y = vpnOf(model(tech, p));
    assert.doesNotMatch(y.slice(y.indexOf('vpn:'), y.search(/^not_stated:/m)), /not_stated/);
    assert.match(y, /vault:vpn\//);
  }
  const y = vpnOf(model('ipsec', IPSEC));
  assert.match(y, /ike_version: 2\b/);
  assert.match(y, /dh_group: 19\b/);
});

test('an incomplete block: each value a configuration needs is a warning at its key and in the export, never filled in', () => {
  const t = model('ipsec', 'ipsec: {peers: [{name: b1, auth: psk, encryption: aes-256-cbc}]}');
  const w = at(run(t).warnings);
  for (const k of ['ike_version', 'local', 'remote', 'local_subnets', 'remote_subnets', 'psk', 'integrity', 'dh_group']) assert.ok(w.some((x) => x.includes(`peers[0].${k}:`)), `${k}\n${w.join('\n')}`);
  const y = vpnOf(t);
  assert.match(y, /ipsec\.peers\.b1\.ike_version/);
  assert.doesNotMatch(y, /^\s+(ike_version|dh_group|integrity):/m);
  // WireGuard: the address may be the tunnel interface's
  assert.ok(!at(run(model('wireguard', WG)).warnings).some((x) => /\.address/.test(x)));
  assert.ok(at(run(model('wireguard', WG, undefined, '')).warnings).some((x) => /wireguard\.address/.test(x)));
});

test('a literal key or PSK is an error, is not kept and is quoted nowhere', () => {
  const S = 'Sup3rS3cretValue';
  for (const [tech, p] of [
    ['wireguard', WG.replace('"vault:vpn/r1"', S)],
    ['wireguard', WG.replace(`"${KEY}"`, S)],
    ['ipsec', IPSEC.replace('"vault:vpn/b1"', S)],
    ['ipsec', IPSEC.replace('auth: psk, psk: "vault:vpn/b1"', `auth: certificate, certificate: ${S}`)],
  ]) {
    const r = run(model(tech, p));
    assert.equal(at(r.errors).length, 1, p);
    assert.ok(!JSON.stringify(r.errors.concat(r.warnings).map((i) => i.message)).includes(S));
    const d = (r.model || { devices: [] }).devices.find((x) => x.id === 'r1');
    if (d) assert.ok(!JSON.stringify([...d.vpn.params.own, ...d.vpn.params.peers.map((x) => [...x])]).includes(S));
  }
});

test('contradictions: the other technology’s block, a foreign tunnel, one key or prefix for two peers, addresses that differ', () => {
  const e = (tech, p) => at(run(model(tech, p)).errors).join('\n');
  const w = (tech, p) => at(run(model(tech, p)).warnings).join('\n');
  assert.match(e('ipsec', WG), /holds the parameters of WireGuard.*delete it/);
  assert.match(e('ipsec', IPSEC.replace('tunnel: t0', 'tunnel: t9')), /"t9" is none of the VPN's tunnels \(t0\)/);
  const two = (k, ips) => WG.replace('keepalive: 25}]', `keepalive: 25}, {name: b2, public_key: "${k}", allowed_ips: [${ips}]}]`);
  assert.match(e('wireguard', two(KEY, '10.3.0.0/16')), /same public key/);
  assert.match(w('wireguard', two(KEY2, '10.2.0.0/16')), /also allowed for b1/);
  assert.match(w('wireguard', WG.replace('listen_port', 'address: [10.9.9.1/24], listen_port')), /the two addresses differ/);
  assert.match(w('ipsec', IPSEC.replace('tunnel: t0', 'tunnel: t0, remote: 192.0.2.9')), /the two addresses differ/);
});

test('hostile values: wrong endpoints and algorithms are errors, and a value of the size limit is refused quickly', () => {
  const ep = V.WIREGUARD_PEER.find((p) => p.key === 'endpoint');
  for (const good of ['198.51.100.6:51820', '[2001:db8::1]:51820', 'vpn.example.net:1']) assert.equal(V.vpnValueProblem(ep, good), '', good);
  for (const bad of ['198.51.100.6', '2001:db8::1:51820', 'a:0', 'a:65536', ':1', 'a b:1', 'a\nPostUp = x:1', '[198.51.100.6]:1', '-x:1', '999.1.1.1:5']) assert.notEqual(V.vpnValueProblem(ep, bad), '', bad);
  const enc = V.IPSEC_PEER.find((p) => p.key === 'encryption');
  assert.match(V.vpnValueProblem(enc, 'rot13'), /not one of aes-256-gcm/);
  const t0 = performance.now();
  for (const p of V.WIREGUARD_PEER.concat(V.IPSEC_PEER)) if (p.type !== 'secret' && p.type !== 'int' && p.type !== 'tunnel') assert.notEqual(V.vpnValueProblem(p, 'a.'.repeat(500000)), '');
  assert.ok(performance.now() - t0 < 500);
});

test('the editor writes the keys in the format’s order, and undo leaves the file as it was', () => {
  const text = model('wireguard', '');
  const doc = DOC.ModelDoc.fromText(text, 'vpn.yaml', 'new').doc;
  const p = ['devices', 0, 'services', 'vpn', 'wireguard'];
  const start = doc.exportText();
  doc.addServiceItem(p.concat('peers'), 'peer');
  doc.setText(p.concat('listen_port'), '51820');
  doc.setText(p.concat('private_key'), 'vault:vpn/r1');
  assert.ok(doc.exportText().indexOf('private_key') < doc.exportText().indexOf('listen_port') && doc.exportText().indexOf('listen_port') < doc.exportText().indexOf('peers:'), doc.exportText());
  assert.equal(doc.schemaKindOf(p), 'vpnWireguard');
  assert.equal(doc.schemaKindOf(p.concat('peers', 0)), 'vpnWireguardPeer');
  assert.equal(doc.schemaKindOf(['devices', 0, 'services', 'vpn', 'ipsec', 'peers', 0]), 'vpnIpsecPeer');
  for (let k = 0; k < 3; k++) doc.undo();
  assert.equal(doc.exportText(), start);
});
