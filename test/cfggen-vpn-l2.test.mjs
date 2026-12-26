// CFGGEN-D, what a configuration states besides the traffic: a VPN's identities, second technology and tunnel mode, VRFs,
// MST regions, voice VLAN, static aggregates, TCP MSS, an out-of-band port, a scope's NTP servers.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { load, validate } from './helpers.mjs';

const S = load('analysis/sim/simulation.js');
const T = load('analysis/trace.js');
const DC = load('analysis/device-config.js');
const V = load('model/vpn-params.js');
const R = load('model/vrfs.js');

const say = (t, k) => validate.loadModel(t)[k].map((e) => `${e.path}: ${e.message}`).join('\n');
const model = (t) => {
  const r = validate.loadModel(t);
  assert.deepEqual(r.errors.map((e) => `${e.path}: ${e.message}`), []);
  return r.model;
};
const plain = (t, id) => {
  const r = DC.buildDeviceConfig(model(t), id);
  assert.ok(r.config, JSON.stringify(r.blockers));
  return DC.dcPlain(r.config);
};
const port = (doc, id) => [].concat(doc.interfaces || [], doc.logical_interfaces || []).find((i) => i.id === id);

// ------------------------------------------------------------ VPN

const PSK = 'auth: psk, psk: "vault:vpn/b1", encryption: aes-256-gcm, dh_group: 19';
const CERT = 'auth: certificate, certificate: "vault:pki/hq", encryption: aes-256-gcm, dh_group: 19';
const VPN = (peer, more = '', tunnels = 't0', extra = '') => `netatlas: 1
title: v
devices:
  - id: r1
    type: router
    services:
      vpn:
        operation: site_to_site
        technology: ipsec
        tunnels: [${tunnels}]
        protected: [10.1.0.0/16]
        ipsec: {peers: [{name: b1, tunnel: t0, ike_version: 2, ${peer}}]}
${more}    interfaces: [{id: wan, ip: 203.0.113.2/30}, {id: lan, ip: 10.1.0.1/16}]
    logical_interfaces:
      - {id: t0, type: tunnel, ip: 169.254.0.1/30, source: wan, destination: 198.51.100.2${extra}}
      - {id: wg0, type: tunnel, ip: 169.254.1.1/30, source: wan, destination: 198.51.100.3}
`;
const WG = `        second_technology: wireguard
        wireguard: {tunnel: wg0, private_key: "vault:vpn/wg", listen_port: 51820, peers: [{name: c1, public_key: "xTIBA5rboUvnH4htodjb6e697QjLERt1NAB4mZqp8Dg=", allowed_ips: [10.3.0.0/16]}]}
`;

test('IPsec: identities, CA, separate data proposal, PFS, dead peer check and initiator are exported as written', () => {
  const vpn = plain(VPN(`${CERT}, ca: "vault:pki/ca", revocation: ocsp, local_id: hq.example.net, remote_id: "CN=b1, O=Example", esp_encryption: aes-256-cbc, esp_integrity: sha-256, pfs: 20, initiate: start, dpd_interval: 30, dpd_retries: 5, dpd_action: restart`), 'r1').services.vpn;
  const p = vpn.ipsec.peers[0];
  assert.deepEqual([p.ca, p.revocation, p.local_id, p.remote_id, p.esp_encryption, p.esp_integrity, p.pfs, p.initiate, p.dpd_interval, p.dpd_retries, p.dpd_action],
    ['vault:pki/ca', 'ocsp', 'hq.example.net', 'CN=b1, O=Example', 'aes-256-cbc', 'sha-256', 20, 'start', 30, 5, 'restart']);
  assert.equal(vpn.not_stated, undefined);
});

test('IPsec: what a careful configuration states and the model doesn’t is not_stated, never a warning', () => {
  const t = VPN(CERT);
  assert.deepEqual(plain(t, 'r1').services.vpn.not_stated, ['ipsec.peers.b1.ca', 'ipsec.peers.b1.remote_id', 'ipsec.peers.b1.pfs']);
  assert.doesNotMatch(say(t, 'warnings'), /remote_id|pfs|"ca"/);
  assert.deepEqual(plain(VPN(PSK), 'r1').services.vpn.not_stated, ['ipsec.peers.b1.pfs']);
  assert.deepEqual(plain(VPN(PSK + ', pfs: off'), 'r1').services.vpn.ipsec.peers[0].pfs, 'off');
});

test('IPsec identities: what every peer matches, breaks out of a quoted string or can’t be seen is refused, and never quoted', () => {
  for (const good of ['192.0.2.1', '2001:db8::1', 'hq.example.net', 'vpn@example.net', 'CN=hq, O=Example GmbH, C=DE']) assert.equal(say(VPN(`${PSK}, remote_id: "${good}"`), 'errors'), '', good);
  for (const bad of ['%any', '*', '*.example.net', '0.0.0.0', '::', "a'b", 'a`b', 'a;b', 'a{b}', 'CN=x\\u202ey', 'CN=x\\ny', 'x'.repeat(256), 'two words']) {
    const e = say(VPN(`${PSK}, remote_id: "${bad}"`), 'errors');
    assert.match(e, /remote_id/, bad);
    if (bad.length > 3) assert.ok(!e.includes(bad), `the text is not quoted: ${bad}`);
  }
});

test('parameters that do nothing are said: a CA beside a pre-shared key, revocation without a CA, a dead peer check that is off', () => {
  assert.match(say(VPN(`${PSK}, ca: "vault:pki/ca"`), 'warnings'), /pre-shared key: "ca" is not used/);
  assert.match(say(VPN(`${CERT}, revocation: crl`), 'warnings'), /without "ca" there is no authority/);
  assert.match(say(VPN(`${PSK}, dpd_interval: 0, dpd_retries: 3`), 'warnings'), /"dpd_retries" is not used/);
  assert.match(say(VPN(`${PSK}, esp_encryption: aes-128-cbc`), 'warnings'), /esp_integrity/);
});

test('IPsec and WireGuard on one device: both blocks, each its own tunnel', () => {
  const t = VPN(PSK, WG, 't0, wg0');
  const vpn = plain(t, 'r1').services.vpn;
  assert.deepEqual([vpn.technology, vpn.second_technology, vpn.wireguard.tunnel, vpn.ipsec.peers.length], ['ipsec', 'wireguard', 'wg0', 1]);
  assert.match(say(t.replace('        second_technology: wireguard\n', ''), 'errors'), /name wireguard as its second_technology/);
  assert.match(say(t.replace('tunnel: wg0,', 'tunnel: wg9,'), 'errors'), /"wg9" is none of the VPN's tunnels/);
  assert.match(say(t.replace('tunnel: wg0, ', ''), 'warnings'), /which of the VPN’s tunnels is the WireGuard interface/);
  const d = model(t).devices[0];
  assert.deepEqual([V.vpnTunnelMode(d, 't0'), V.vpnTunnelMode(d, 'wg0'), V.vpnTunnelMode(d, 'wan')], ['ipsec', 'wireguard', '']);
});

test('tunnel_mode: written, exported, and never against the VPN', () => {
  const t = VPN(PSK).replace('ip: 169.254.1.1/30,', 'ip: 169.254.1.1/30, tunnel_mode: gre,');
  assert.equal(port(plain(t, 'r1'), 'wg0').tunnel_mode, 'gre');
  assert.match(say(VPN(PSK, '', 't0', ', tunnel_mode: gre'), 'errors'), /"t0" is an IPsec tunnel, not gre/);
  assert.match(say(t.replace('tunnel_mode: gre', 'tunnel_mode: gree'), 'errors'), /is no tunnel mode/);
});

// ------------------------------------------------------------ VRFs

const VRF = (rows, rid = 'router_id: 10.0.0.1') => `netatlas: 1
title: v
devices:
  - id: r1
    type: router
    ${rid}
    interfaces: [{id: a, ip: 10.1.0.1/24, vrf: blue}, {id: b, ip: 10.2.0.1/24, vrf: red}, {id: c, ip: 10.0.0.1/24}]
    vrfs: [${rows}]
`;

test('VRFs: written values are exported; a missing RD is the router ID’s, a missing target is never made up', () => {
  const v = plain(VRF('{name: red, rd: "65001:20", import: ["65001:20"], export: ["65001:20", "192.0.2.1:7"]}, {name: blue}'), 'r1');
  assert.deepEqual(v.vrfs, ['blue', 'red']);
  assert.deepEqual(v.vrf_settings, [
    { name: 'blue', rd: '10.0.0.1:1', not_stated: ['import', 'export'] },
    { name: 'red', rd: '65001:20', import: ['65001:20'], export: ['65001:20', '192.0.2.1:7'] },
  ]);
  assert.deepEqual(plain(VRF('{name: blue}', 'label: r'), 'r1').vrf_settings, [{ name: 'blue', not_stated: ['rd', 'import', 'export'] }]);
  // an empty list says: none
  assert.deepEqual(plain(VRF('{name: blue, import: [], export: []}'), 'r1').vrf_settings, [{ name: 'blue', rd: '10.0.0.1:1', import: [], export: [] }]);
  assert.equal(plain(VRF('').replace('    vrfs: []\n', ''), 'r1').vrf_settings, undefined, 'without rows nothing changes');
});

test('VRFs: names twice, one RD twice, a bad target and a VRF nobody uses are said', () => {
  assert.match(say(VRF('{name: blue}, {name: blue}'), 'errors'), /listed twice/);
  assert.match(say(VRF('{name: blue, rd: "1:1"}, {name: red, rd: "1:1"}'), 'errors'), /has the route distinguisher 1:1 too/);
  assert.match(say(VRF('{name: blue, import: ["blue"]}'), 'errors'), /is no route target/);
  assert.match(say(VRF('{name: bleu}'), 'warnings'), /no interface and no route of "r1" is in the VRF "bleu"/);
  for (const [t, ok] of [['65001:1', true], ['65001:4294967295', true], ['4200000000:65535', true], ['4200000000:65536', false], ['1.2.3.4:65535', true], ['1.2.3.4:65536', false], ['01:1', false], ['1:', false], [':1', false], ['1:1:1', false], ['4294967296:1', false], ['1'.repeat(400) + ':1', false]]) assert.equal(R.isRouteTarget(t), ok, t.slice(0, 40));
});

// ------------------------------------------------------------ Layer 2

const SW = (settings, ports = '', extra = '') => `netatlas: 1
title: s
devices:
  - id: sw
    type: switch
    interfaces: [{id: p1, vlans: 10}, {id: p2, vlans: [10, 20]}${ports}]
${extra}${settings ? `    settings: {l2: {${settings}}}\n` : ''}`;
const MST = (inst) => `stp_mode: mstp, mst_region: CAMPUS, mst_revision: 3, mst_instances: [${inst}]`;

test('MSTP: region, revision and instances are exported; a VLAN in two instances is an error, two priorities a warning', () => {
  const t = SW(MST('{id: 1, vlans: "10,20"}, {id: 2, vlans: "30-39"}'));
  const doc = plain(t, 'sw');
  const flat = JSON.stringify(doc);
  for (const x of ['CAMPUS', '"30-39"', '"10,20"']) assert.ok(flat.includes(x), x);
  assert.match(say(SW(MST('{id: 1, vlans: "10-20"}, {id: 2, vlans: "20"}')), 'errors'), /VLAN 20 is in instance 1 and in instance 2/);
  assert.match(say(SW(MST('{id: 1, vlans: "10,20"}') + ', stp_vlan_priority: {"10": 4096}'), 'warnings'), /the VLANs of instance 1 have different priorities/);
  assert.match(say(SW(MST('{id: 1, vlans: "10,x"}')), 'errors'), /is no list of VLANs/);
});

test('voice VLAN: exported at the port, its VLAN with the switch’s; not the access VLAN, not on a routed port', () => {
  const doc = plain(SW('', ', {id: p3, vlans: 10, voice_vlan: 40}'), 'sw');
  assert.equal(port(doc, 'p3').voice_vlan, 40);
  assert.ok(JSON.stringify(doc.vlans).includes('40'), JSON.stringify(doc.vlans));
  assert.match(say(SW('', ', {id: p3, vlans: 10, voice_vlan: 10}'), 'errors'), /the voice VLAN is another one/);
  assert.match(say(VPN(PSK).replace('{id: lan, ip', '{id: lan, voice_vlan: 5, ip'), 'errors'), /"voice_vlan" is a switch port's setting/);
});

test('a static aggregate and a TCP MSS: exported, and refused where they contradict or can’t apply', () => {
  const lag = (x) => `netatlas: 1
title: l
devices:
  - {id: r1, type: router, interfaces: [{id: a}, {id: b}, {id: c, ip: 10.0.0.1/24, tcp_mss: 1360}], logical_interfaces: [{id: po1, type: virtual, members: [a, b], ip: 10.1.0.1/24, tcp_mss: pmtu${x}}]}
`;
  const doc = plain(lag(', lacp: static'), 'r1');
  assert.deepEqual([port(doc, 'c').tcp_mss, port(doc, 'po1').tcp_mss], [1360, 'pmtu']);
  assert.ok(JSON.stringify(port(doc, 'po1')).includes('static'), JSON.stringify(port(doc, 'po1')));
  assert.match(say(lag(', lacp: active'), 'errors'), /"active" can't be written here/);
  // the device's LACP mode is for its other aggregates: the static one stays static
  const mixed = lag(', lacp: static').replace('type: router,', 'type: router, simulation: {lacp_mode: active},');
  assert.equal(say(mixed, 'errors'), '');
  assert.deepEqual(port(plain(mixed, 'r1'), 'po1').lacp, { mode: 'static' });
  assert.match(say(lag('').replace('tcp_mss: 1360', 'tcp_mss: 100'), 'errors'), /tcp_mss/);
});

test('an out-of-band port of a Layer 2 switch: its own address and VRF, reached there and never switched, in both', () => {
  const t = `netatlas: 1
title: o
devices:
  - id: sw
    type: switch
    management: [mgmt0]
    interfaces: [{id: p1, vlans: 1}, {id: p2, vlans: 1}, {id: mgmt0, ip: 10.99.0.2/24, vrf: mgmt}]
  - {id: noc, type: endpoint, interfaces: [{id: eth0, ip: 10.99.0.9/24}]}
  - {id: pc, type: endpoint, interfaces: [{id: eth0, ip: 10.99.0.7/24}]}
links:
  - {id: l1, a: "sw:mgmt0", b: "noc:eth0"}
  - {id: l2, a: "sw:p1", b: "pc:eth0"}
`;
  const m = model(t);
  for (const [from, want] of [['noc', true], ['pc', false]]) {
    const s = new S.Simulation(m);
    s.runTo(3000);
    const r = s.sendTest({ from, to: '10.99.0.2', kind: 'icmp' });
    s.runTo(s.now + 6000);
    const end = T.tracePath(m, { from, to: '10.99.0.2' }).paths[0].end;
    assert.deepEqual([r.ok, end.kind === 'reached'], [want, want], `${from}: ${r.result} / ${JSON.stringify(end)}`);
  }
  const doc = plain(t, 'sw');
  assert.equal(port(doc, 'mgmt0').out_of_band, true);
  assert.equal(port(doc, 'p1').out_of_band, undefined);
  assert.match(say(t.replace('ip: 10.99.0.2/24, vrf: mgmt', 'vlans: 1'), 'errors'), /is a management interface, kept apart/);
  assert.match(say(t.replace('    management: [mgmt0]\n', ''), 'errors'), /mgmt0/, 'without "management" the rule of a Layer 2 switch stands');
});

test('a DHCP scope’s NTP servers are exported, and are addresses', () => {
  const t = (n) => `netatlas: 1
title: d
devices:
  - {id: r1, type: router, services: {dhcp: {scopes: [{network: n1, range: 10.0.0.10-10.0.0.20, gateway: 10.0.0.1, dns: [10.0.0.1], ntp: [${n}]}]}}, interfaces: [{id: a, ip: 10.0.0.1/24}]}
networks: [{id: n1, cidr: 10.0.0.0/24}]
`;
  assert.deepEqual(plain(t('10.0.0.1, 10.0.0.2'), 'r1').services.dhcp.scopes[0].ntp, ['10.0.0.1', '10.0.0.2']);
  assert.match(say(t('time.example.net'), 'errors'), /ntp/);
});
