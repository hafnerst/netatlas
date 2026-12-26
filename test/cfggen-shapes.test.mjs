// TASK-CFGGEN-D/E: every shape the two PRs added or changed is written back as it is read, exports the same after that,
// and an older file (without any new key) is written back byte for byte after another setting is edited.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { load, root, validate } from './helpers.mjs';

const DC = load('analysis/device-config.js');
const ED = load('editor/document.js');

const docOf = (t) => ED.ModelDoc.fromText(t, 'x.yaml', 'file').doc;
const exportsOf = (text) => {
  const r = validate.loadModel(text);
  assert.deepEqual(r.errors.map((e) => `${e.path}: ${e.message}`), []);
  return r.model.devices.filter((d) => ['router', 'switch', 'firewall'].includes(d.type))
    .map((d) => [d.id, DC.dcPlain(DC.exportDevice(r.model, r.errors, d.id).config)]);
};
const scenario = (n) => readFileSync(join(root, 'test', 'examples', 'cfggen', n + '.yaml'), 'utf8');

// the new keys, each of them at least once
const NEW_KEYS = ['reference_bandwidth', 'passive', 'hello', 'hold', 'preempt_delay', 'track', 'track_decrement', 'max-prefix', 'next-hop-self',
  'local_id', 'remote_id', 'ca', 'revocation', 'pfs', 'dpd_interval', 'dpd_retries', 'dpd_action', 'initiate', 'ipsec:partner-b', 'NO_NAT', 'tcp_mss',
  'ntp', 'mst_region', 'mst_revision', 'mst_instances', 'voice_vlan', 'vni', 'vrfs', 'vtep_source', 'anycast', 'anycast_mac', 'qos', 'classes', 'sflow',
  'sflow_collectors', 'sflow_sample_rate', 'sflow_interval', 'sflow_port', 'domain-id', 'reload-delay'];

test('the four scenarios are written back byte for byte, and between them hold every new key', () => {
  let text = '';
  let n = 0;
  for (const name of ['aruba-cx', 'iosxe-edge', 'vyos-edge', 'arista-evpn']) {
    const t = scenario(name);
    const written = docOf(t).exportText();
    assert.equal(written, t, name);
    assert.deepEqual(exportsOf(written), exportsOf(t), name);
    text += t;
    n++;
  }
  assert.equal(n, 4);
  for (const k of NEW_KEYS) assert.ok(text.includes(k), k);
});

const REST = `netatlas: 1
title: t
devices:
  - id: sw1
    type: switch
    management: [mgmt]
    interfaces:
      - {id: mgmt, ip: 10.0.99.5/24, vrf: oob}
      - {id: p1, vlans: [10, 20], native: 10, voice_vlan: 30}
      - {id: p2}
      - {id: p3}
    logical_interfaces:
      - {id: lag1, type: virtual, members: [p2, p3], lacp: static, vlans: 10}
    vrfs: [{name: oob, rd: "65000:1", import: ["65000:1"], export: ["65000:1"]}]
  - id: r1
    type: router
    interfaces: [{id: wan, ip: 192.0.2.1/30}]
    logical_interfaces:
      - {id: t0, type: tunnel, source: wan, destination: 192.0.2.2, ip: 10.254.0.1/30, tunnel_mode: ipsec}
      - {id: wg0, type: tunnel, source: wan, destination: 192.0.2.3, ip: 10.254.1.1/30}
    services:
      vpn:
        operation: site_to_site
        technology: ipsec
        second_technology: wireguard
        tunnels: [t0, wg0]
        protected: [10.1.0.0/16]
        ipsec:
          peers:
            - {name: a, tunnel: t0, ike_version: 2, auth: psk, psk: "vault:vpn/a", encryption: aes-256-gcm, integrity: sha-384, dh_group: 20, esp_encryption: aes-256-cbc, esp_integrity: sha-256}
        wireguard:
          private_key: vault:vpn/wg
          tunnel: wg0
          peers: [{name: b, public_key: "xTIBA5rboUvnH4htodjb6e697QjLERt1NAB4mZqp8Dg=", allowed_ips: [10.9.0.0/16]}]
`;

test('the remaining shapes (static LACP, a second VPN technology, data ciphers, VRF targets) survive the writer', () => {
  const once = docOf(REST).exportText();
  assert.equal(docOf(once).exportText(), once);
  assert.deepEqual(exportsOf(once), exportsOf(REST));
});

const OLD = `netatlas: 1
title: t
devices:
  - id: r1
    type: router
    router_id: 10.0.0.1
    protocols: {bgp: {asn: 65000}, hsrp: {}}
    interfaces:
      - {id: e0, ip: 10.0.0.1/24, protocols: {hsrp: {group: 1, virtual_ip: 10.0.0.254}}}
    services:
      nat: {enabled: true}
      vpn:
        operation: site_to_site
        technology: ipsec
        protected: [10.1.0.0/16]
        ipsec:
          peers:
            - name: a
              ike_version: 2
              local: 10.0.0.1
              remote: 192.0.2.9
              auth: psk
              psk: "vault:vpn/a"
              local_subnets: [10.1.0.0/16]
              remote_subnets: [10.2.0.0/16]
              encryption: aes-256-gcm
              integrity: sha-384
              dh_group: 20
              ike_lifetime: 28800
              ipsec_lifetime: 3600
`;

test('a file without the new keys is written back byte for byte after an edit, and gains none', () => {
  assert.equal(docOf(OLD).exportText(), OLD, 'the fixture is in the writer’s form');
  const doc = docOf(OLD);
  assert.equal(doc.setSetting({ device: 'r1' }, 'system.location', 'rack 4'), true);
  const text = doc.exportText();
  const added = text.split('\n').filter((l) => !OLD.split('\n').includes(l)).map((l) => l.trim()).filter(Boolean);
  assert.deepEqual(added, ['settings:', 'system:', 'location: rack 4'], text);
  for (const line of OLD.split('\n')) assert.ok(text.split('\n').includes(line), line);
});
