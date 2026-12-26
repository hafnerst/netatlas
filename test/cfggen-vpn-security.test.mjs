// TASK-CFGGEN-D, security of IPsec, the filter rows for a tunnel and NAT exemptions: the checks of
// src/analysis/checks-vpn.ts, each with cases that stay quiet, and that no secret or identity reaches a message.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { load, validate } from './helpers.mjs';

const CK = load('analysis/checks.js');
const CANARY = 'Zq9canaryX7';
const IDS = load('analysis/checks-vpn.js').VPN_CHECKS.map((c) => c.id).concat('vpn-weak-crypto');

const TUNNEL = 'name: a, tunnel: tun1, encryption: aes-256-gcm, dh_group: 19';
const POLICY = 'name: b, local: 198.51.100.2, remote: 192.0.2.72, local_subnets: [10.1.0.0/16], remote_subnets: [10.72.0.0/16], encryption: aes-256-gcm, dh_group: 19';
const PSK = 'ike_version: 2, auth: psk, psk: "vault:v/a"';
const CERT = 'ike_version: 2, auth: certificate, certificate: "vault:v/c"';
const row = (o) => ({ id: 'cm-1', 's-host': 'ANY', 's-ip': 'ANY', 's-port': 'ANY', 'd-host': 'ANY', 'd-ip': 'ANY', 'd-port': '443', 'p-type': 'TCP', dir: 'UNI', action: 'ACCEPT', ingress: 'ANY', egress: 'ANY', description: 'test', 'filter-group': 'transit', source: 'test', ...o });

const text = ({ peers = [`${TUNNEL}, ${PSK}`], operation = 'site_to_site', vpn = '', rows = [], nat = [], policy = '{enabled: true, default_action: deny, zones: [{name: WAN, interfaces: [wan]}], filter_groups: [{name: transit, kind: forward}, {name: self, kind: input, default_action: deny}]}' }) => `netatlas: 1
title: t
networks: [{id: users, cidr: 10.1.1.0/24}]
devices:
  - id: fw
    type: firewall
    interfaces: [{id: wan, ip: 198.51.100.2/29}, {id: lan, ip: 10.1.1.1/24}]
    logical_interfaces: [{id: tun1, type: tunnel, source: 198.51.100.2, destination: 192.0.2.71, ip: 10.254.1.1/30}]
    services:
      nat: {enabled: true}
      vpn: {operation: ${operation}, technology: ipsec, tunnels: [tun1], protected: [users]${vpn}, ipsec: {peers: [${peers.map((p) => `{${p}}`).join(', ')}]}}
    policy: ${policy}
    communication_matrix: ${JSON.stringify(rows)}
    nat_rules: ${JSON.stringify(nat)}
`;
const findings = (o) => {
  const r = validate.loadModel(text(o));
  assert.deepEqual(r.errors.map((e) => `${e.path}: ${e.message}`), []);
  return CK.runChecks(r.model).filter((f) => IDS.includes(f.check));
};
const found = (o) => findings(o).map((f) => f.check).sort();

test('an IPsec peer: PFS, the identity and the revocation of certificates', () => {
  const at = (more, o = {}) => found({ peers: [`${TUNNEL}, ${more}`], ...o });
  assert.deepEqual(at(PSK), []);
  assert.deepEqual(at(`${PSK}, pfs: "off"`), ['vpn-pfs-off']);
  assert.deepEqual(at(`${PSK}, pfs: 20`), []);
  // an old file: a certificate, and no word on the CA
  assert.deepEqual(at(CERT), []);
  assert.deepEqual(at(`${CERT}, ca: "vault:p/ca"`), ['vpn-cert-any-peer', 'vpn-cert-no-revocation']);
  assert.deepEqual(at(`${CERT}, ca: "vault:p/ca", remote_id: a.example, revocation: "off"`), ['vpn-cert-no-revocation']);
  for (const how of ['crl', 'ocsp']) assert.deepEqual(at(`${CERT}, ca: "vault:p/ca", remote_id: a.example, revocation: ${how}`), []);
});

test('vpn-psk-identity-open: only IKEv1, a pre-shared key and an identity that is a name', () => {
  const at = (more) => found({ peers: [`${TUNNEL}, ${more}`] }).filter((x) => x !== 'vpn-weak-crypto');
  const v1 = 'ike_version: 1, auth: psk, psk: "vault:v/a"';
  assert.deepEqual(at(v1), []);
  assert.deepEqual(at(`${v1}, local_id: 198.51.100.2, remote_id: 192.0.2.71`), []);
  assert.deepEqual(at(`${v1}, local_id: fw@corp.example`), ['vpn-psk-identity-open']);
  assert.deepEqual(at(`${v1}, remote_id: a.example`), ['vpn-psk-identity-open']);
  assert.deepEqual(at(`${PSK}, remote_id: a.example`), []);
});

test('vpn-weak-crypto covers the PFS group and the proposal for the data, once each', () => {
  for (const more of ['pfs: 2', 'pfs: 5', 'esp_encryption: 3des-cbc, esp_integrity: sha-256', 'esp_encryption: aes-256-cbc, esp_integrity: sha-1']) assert.deepEqual(found({ peers: [`${TUNNEL}, ${PSK}, ${more}`] }), ['vpn-weak-crypto'], more);
  // IPsec as the second technology of a WireGuard device
  const second = { vpn: ', second_technology: wireguard, wireguard: {private_key: "vault:v/w", address: [10.9.0.1/24], peers: []}', peers: [`${TUNNEL}, ${PSK}, pfs: 2`] };
  assert.deepEqual(found(second), ['vpn-weak-crypto']);
  const t = text(second).replace('technology: ipsec', 'technology: wireguard').replace('second_technology: wireguard', 'second_technology: ipsec');
  const r = validate.loadModel(t);
  assert.deepEqual(r.errors, []);
  assert.deepEqual(CK.runChecks(r.model).filter((f) => IDS.includes(f.check)).map((f) => f.check), ['vpn-weak-crypto']);
});

test('ipsec-row-wide: a permit row for a tunnel that names no source, or one behind another place', () => {
  const at = (o, peer = '') => found({ peers: [`${TUNNEL}, ${PSK}${peer}`], rows: [row({ ingress: 'ipsec:a', ...o })] });
  assert.deepEqual(at({}), ['ipsec-row-wide']);
  assert.deepEqual(at({ action: 'DENY' }), []);
  assert.deepEqual(at({ 's-ip': '10.71.0.0/16' }), []);
  assert.deepEqual(at({ 's-ip': '10.71.0.0/16' }, ', remote_subnets: [10.71.0.0/16]'), []);
  assert.deepEqual(at({ 's-ip': '10.0.0.0/8' }, ', remote_subnets: [10.71.0.0/16]'), ['ipsec-row-wide']);
  // a peer without a tunnel interface: its subnets decide what the tunnel carries
  assert.deepEqual(found({ peers: [`${POLICY}, ${PSK}`], rows: [row({ ingress: 'ipsec:b' })] }), []);
});

test('ipsec-row-clear-text: a row for a peer’s networks on the outside interface', () => {
  const at = (o, peers = [`${POLICY}, ${PSK}`]) => found({ peers, rows: [row({ 's-ip': '10.72.3.0/24', ...o })] });
  for (const ingress of ['wan', 'WAN', 'ANY']) assert.deepEqual(at({ ingress }), ['ipsec-row-clear-text'], ingress);
  assert.deepEqual(at({ ingress: 'ipsec:b' }), []);
  assert.deepEqual(at({ ingress: 'lan' }), []);
  assert.deepEqual(at({ action: 'DENY' }), []);
  assert.deepEqual(at({ 's-ip': 'ANY', ingress: 'wan' }), []);
  assert.deepEqual(at({ ingress: 'lan', egress: 'wan', dir: 'BI', 's-ip': '10.1.1.0/24', 'd-ip': '10.72.0.0/16' }), ['ipsec-row-clear-text']);
  assert.deepEqual(at({ ingress: 'wan', 's-ip': '10.71.0.0/16' }, [`${TUNNEL}, ${PSK}, remote_subnets: [10.71.0.0/16]`]), []);
});

const EXEMPT = { id: 'nat-1', 'nat-type': 'NO_NAT', 's-host': 'users', 'd-host': '10.72.0.0/16', 'p-type': 'ANY', 'network-interface': 'lan' };
const SNAT = { id: 'nat-2', 'nat-type': 'SNAT', 's-host': 'users', 'translation-ip': 'wan', 'p-type': 'ANY', 'network-interface': 'lan' };

test('nat-exempt-wide: an exemption for the internet before a row that translates', () => {
  const at = (o, nat = [{ ...EXEMPT, ...o }, SNAT]) => found({ nat });
  assert.deepEqual(at({}), []);
  assert.deepEqual(at({ 'd-host': 'ANY' }), ['nat-exempt-wide']);
  assert.deepEqual(at({ 'd-host': '8.8.8.0/24' }), ['nat-exempt-wide']);
  // out of the tunnel only; no row translates afterwards; a public network behind a peer
  assert.deepEqual(at({ 'd-host': 'ANY', 'translation-ip': 'tun1' }), []);
  assert.deepEqual(at({}, [SNAT, { ...EXEMPT, 'd-host': 'ANY' }]), []);
  assert.deepEqual(at({}, [{ ...EXEMPT, 'd-host': 'ANY' }]), []);
  assert.deepEqual(found({ peers: [`${TUNNEL}, ${PSK}, remote_subnets: [203.0.113.0/24]`], nat: [{ ...EXEMPT, 'd-host': '203.0.113.0/25' }, SNAT] }), []);
  assert.deepEqual(found({ peers: [`${TUNNEL}, ${PSK}, remote_subnets: [0.0.0.0/0]`], nat: [{ ...EXEMPT, 'd-host': 'ANY' }, SNAT] }), ['nat-exempt-wide']);
});

test('nat-exempt-unfiltered: the web row lets the users into the partner’s networks', () => {
  const web = row({ 's-ip': '10.1.1.0/24', ingress: 'lan', egress: 'WAN' });
  const at = (rows, o = {}) => found({ peers: [`${POLICY}, ${PSK}`], nat: [EXEMPT, SNAT], rows, ...o });
  assert.deepEqual(at([web]), ['nat-exempt-unfiltered']);
  assert.deepEqual(at([]), []);
  // a row for those networks comes first: permitted or denied on purpose
  for (const action of ['ACCEPT', 'DENY']) assert.deepEqual(at([row({ id: 'cm-3', 's-ip': '10.1.1.0/24', 'd-ip': '10.72.0.0/16', action }), { ...web, id: 'cm-2' }]), [], action);
  assert.deepEqual(at([{ ...web, 's-ip': '10.1.2.0/24' }]), []);
  assert.deepEqual(at([{ ...web, ingress: 'WAN' }]), []);
  assert.deepEqual(at([web], { nat: [SNAT] }), []);
  assert.deepEqual(at([web], { peers: [`${TUNNEL}, ${PSK}, remote_subnets: [10.72.0.0/16]`] }), []);
});

test('no finding quotes a reference or an identity', () => {
  const fs = findings({ peers: [`${TUNNEL}, ike_version: 1, auth: psk, psk: "vault:v/${CANARY}", remote_id: ${CANARY}.example, pfs: "off"`, `${POLICY}, ike_version: 2, auth: certificate, certificate: "vault:v/${CANARY}", ca: "vault:p/${CANARY}"`] });
  assert.ok(fs.length >= 4);
  for (const f of fs) assert.ok(!f.message.includes(CANARY) && !f.message.includes('vault:'), f.message);
});
