// CFGGEN-E, a data-centre fabric: VNIs with their route distinguishers and targets, the VTEP, EVPN and BFD on sessions,
// MLAG worked out from cables and addresses, anycast gateways, QoS and sFlow. Configuration only: nothing is guessed.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { load, validate } from './helpers.mjs';

const DC = load('analysis/device-config.js');
const M = load('analysis/mlag.js');
const A = load('analysis/addressing.js');
const F = load('model/fabric.js');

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
const why = (doc, what) => (doc.not_represented || []).filter((x) => x.what === what).map((x) => x.why).join('\n');

/** Two leaves as an MLAG pair with a dual-homed server, and a spine that both peer with. */
const leaf = (n, o = {}) => `  - id: leaf${n}
    type: switch
    layer3: true
    router_id: Lo0
    protocols: {bgp: {asn: ${o['asn' + n] || 65000}}, bfd: {}, ospf: {}}
    vrfs: [{name: blue, vni: ${o.vrfVni || 50001}${o.vrf || ''}}]
    interfaces:
      - {id: Et1, routed: true, ip: 10.0.${n}.1/31}
      - {id: Et2}
      - {id: Et3}
      - {id: Et4}
    logical_interfaces:
      - {id: Lo0, type: loopback, ip: 10.255.0.${n}/32}
      - {id: Lo1, type: loopback, ip: 10.255.1.9/32}
      - {id: Vx1, type: virtual, vtep_source: ${o.src || 'Lo1'}}
      - {id: Po10, type: virtual, members: [Et2], vlans: 110}
      - {id: Po1000, type: virtual, members: [Et3, Et4], vlans: [110, 4094]}
      - {id: Vlan110, type: virtual, vlan: 110, vrf: blue, ip: 10.1.110.1/24${o['any' + n] === false ? '' : ', anycast: true'}}
      - {id: Vlan4094, type: virtual, vlan: 4094, ip: 10.255.254.${n}/30}
`;
const NET = (o = {}) => `netatlas: 1
title: f
devices:
${leaf(1, o)}${leaf(2, o)}  - id: spine
    type: switch
    layer3: true
    router_id: Lo0
    protocols: {bgp: {asn: 65000}, bfd: {}, ospf: {}}
    interfaces: [{id: E1, routed: true, ip: 10.0.1.0/31}, {id: E2, routed: true, ip: 10.0.2.0/31}]
    logical_interfaces: [{id: Lo0, type: loopback, ip: 10.255.0.9/32}]
  - {id: srv, type: server, interfaces: [{id: e0}, {id: e1}], logical_interfaces: [{id: bond0, type: virtual, members: [e0, e1], ip: 10.1.110.20/24}]}
links:
  - {id: u1, a: "leaf1:Et1", b: "spine:E1"}
  - {id: u2, a: "leaf2:Et1", b: "spine:E2"}
  - {id: s1, a: "leaf1:Et2", b: "srv:e0"}
  - {id: s2, a: "leaf2:Et2", b: "srv:e1"}
  - {id: p1, a: "leaf1:Et3", b: "leaf2:Et3"}
  - {id: p2, a: "leaf1:Et4", b: "leaf2:Et4"}
networks:
  - {id: web, cidr: 10.1.110.0/24, vlan: 110, vni: ${o.vni || 10110}${o.net || ''}}
relations:
  - {id: b1, protocol: ibgp, endpoints: ["leaf1:Lo0", "spine:Lo0"]}
  - {id: b2, protocol: ibgp, endpoints: ["leaf2:Lo0", "spine:Lo0"]}
  - {id: e1, protocol: evpn, endpoints: ["leaf1:Lo0", "spine:Lo0"]}
  - {id: f1, protocol: bfd, endpoints: ["leaf1:Lo0", "spine:Lo0"]}
  - {id: o1, protocol: ospf, endpoints: ["leaf1:Et1", "spine:E1"], attrs: {area: 0}}
  - {id: f2, protocol: bfd, endpoints: ["leaf1:Et1", "spine:E1"]}
  - {id: m1, protocol: mlag, endpoints: [leaf1, leaf2], attrs: {${o.mlag === undefined ? 'domain-id: DC-A, reload-delay: 300s' : o.mlag}}${o.over ? `, over: ${o.over}` : ''}}
`;

test('VNIs: exported at the VTEP with <router id>:<vni> and <asn>:<vni>; written values win; none without a VTEP', () => {
  const d = plain(NET(), 'leaf1');
  assert.deepEqual(d.vnis, [{ vlan: 110, vni: 10110, rd: '10.255.0.1:10110', route_target: '65000:10110' }]);
  assert.deepEqual(d.vrf_settings, [{ name: 'blue', vni: 50001, rd: '10.255.0.1:50001', import: ['65000:50001'], export: ['65000:50001'] }]);
  assert.equal(d.interfaces.find((i) => i.id === 'Vx1').vtep_source, 'Lo1');
  assert.equal(plain(NET(), 'spine').vnis, undefined);
  const w = plain(NET({ net: ', route_target: "1:2"', vrf: ', rd: "3:4", import: ["5:6"]' }), 'leaf1');
  assert.equal(w.vnis[0].route_target, '1:2');
  assert.deepEqual(w.vrf_settings[0], { name: 'blue', vni: 50001, rd: '3:4', import: ['5:6'], export: ['65000:50001'] });
});

test('a target is not made up where it would differ per leaf, nor an RD that has no room for the VNI', () => {
  const as = plain(NET({ asn2: 65002 }), 'leaf1');
  assert.deepEqual(as.vnis[0].not_stated, ['route_target']);
  assert.deepEqual(as.vrf_settings[0].not_stated, ['import', 'export']);
  const big = plain(NET({ vni: 100110, vrfVni: 150001 }), 'leaf1');
  assert.deepEqual(big.vnis[0], { vlan: 110, vni: 100110, route_target: '65000:100110', not_stated: ['rd'] });
  assert.deepEqual(big.vrf_settings[0].not_stated, ['rd']);
  // … and never one that another VRF of the device writes
  const two = plain(NET().replaceAll('vrfs: [', 'vrfs: [{name: red, rd: "10.255.0.1:50001", import: [], export: []}, '), 'leaf1');
  assert.deepEqual(two.vrf_settings.find((v) => v.name === 'blue').not_stated, ['rd']);
});

test('VNIs: a network and a VRF with one, two VRFs with one, one without a VLAN and one out of range are errors', () => {
  assert.match(say(NET({ vrfVni: 10110 }), 'errors'), /the network "web" has the VNI 10110 too/);
  assert.match(say(NET({ vrf: '}, {name: red, vni: 50001' }), 'errors'), /the VRF "blue" has the VNI 50001 too/);
  assert.match(say(NET().replace('vlan: 110, vni: 10110', 'vni: 10110'), 'errors'), /write the network's "vlan" too/);
  assert.match(say(NET({ vni: 16777216 }), 'errors'), /networks\.web\.vni/);
  assert.match(say(NET({ net: ', route_target: "x"' }), 'errors'), /is no route target/);
});

test('VTEP: a loopback, one per device', () => {
  assert.match(say(NET({ src: 'Lo9' }), 'errors'), /has no interface "Lo9"/);
  assert.match(say(NET({ src: 'Vlan110' }), 'errors'), /"Vlan110" is no loopback/);
  assert.match(say(NET().replaceAll('      - {id: Po10,', '      - {id: Vx2, type: virtual, vtep_source: Lo0}\n      - {id: Po10,'), 'errors'), /"Vx1" is the VTEP of "leaf1" already/);
  assert.match(say(NET().replaceAll('vtep_source: Lo1}', 'vtep_source: Lo1, vlan: 5}'), 'errors'), /has no members, no VLAN and no address/);
  assert.equal(F.anyVtep(model(NET())), true);
});

test('EVPN and BFD join the session between the same ends, and only that', () => {
  const p = plain(NET(), 'leaf1').protocols;
  assert.deepEqual([p.bgp.neighbors[0].address_families, p.bgp.neighbors[0].bfd], [['evpn'], true]);
  assert.equal(p.ospf.interfaces.find((i) => i.id === 'Et1').bfd, true);
  const q = plain(NET(), 'leaf2').protocols;
  assert.deepEqual([q.bgp.neighbors[0].address_families, q.bgp.neighbors[0].bfd], [undefined, undefined]);
  // another interface: another session
  const other = plain(NET().replace('evpn, endpoints: ["leaf1:Lo0", "spine:Lo0"]', 'evpn, endpoints: ["leaf1:Et1", "spine:E1"]'), 'leaf1');
  assert.equal(other.protocols.bgp.neighbors[0].address_families, undefined);
  assert.match(why(other, 'relations.e1'), /is not written/);
  assert.equal(why(plain(NET(), 'leaf1'), 'relations.e1'), '');
  // a device that does not run BFD watches nothing
  const off = plain(NET().replace('bfd: {}, ospf: {}}\n    vrfs', 'ospf: {}}\n    vrfs'), 'leaf1');
  assert.equal(off.protocols.bgp.neighbors[0].bfd, undefined);
});

test('MLAG: peer, peer link, peer interface and address, and the dual-homed aggregate follow from the model', () => {
  const d = plain(NET(), 'leaf1');
  assert.deepEqual(d.mlag, { domain_id: 'DC-A', peer: 'leaf2', peer_link: 'Po1000', peer_interface: 'Vlan4094', peer_address: '10.255.254.2', reload_delay: 300, interfaces: ['Po10'] });
  assert.equal(plain(NET(), 'leaf2').mlag.peer_address, '10.255.254.1');
  assert.deepEqual(plain(NET({ over: '[p1, p2]' }), 'leaf1').mlag, d.mlag);
  assert.equal(plain(NET(), 'spine').mlag, undefined);
  assert.equal(M.mlagOf(model(NET()), model(NET()).devices[2]), null);
  // written per device: that one
  assert.equal(plain(NET({ mlag: 'domain-id: 1, peer-address: {leaf1: 192.0.2.7}' }), 'leaf1').mlag.peer_address, '192.0.2.7');
});

test('MLAG: what does not follow is said, never guessed', () => {
  // the VLAN between the two is on a host port as well
  const host = plain(NET().replaceAll('members: [Et2], vlans: 110', 'members: [Et2], vlans: [110, 4094]'), 'leaf1');
  assert.equal(host.mlag.peer_interface, undefined);
  assert.match(why(host, 'mlag.peer_interface'), /whose VLAN is on the peer link only/);
  // one address for both ends that is not the peer's
  const one = plain(NET({ mlag: 'domain-id: 1, peer-address: 192.0.2.7' }).replaceAll('vlans: [110, 4094]', 'vlans: 110'), 'leaf1');
  assert.match(why(one, 'mlag.peer_address'), /one peer-address for both ends/);
  // the two aggregates to the server have different ids
  const ids = plain(NET().replace(/(id: leaf2[\s\S]*?)id: Po10,/, '$1id: Po20,'), 'leaf1');
  assert.equal(ids.mlag.interfaces, undefined);
  assert.match(why(ids, 'mlag.interfaces.Po10'), /leaf2's aggregate to srv is Po20/);
  // no domain, and a delay that is none
  const bad = NET({ mlag: 'reload-delay: 5min' });
  assert.match(say(bad, 'warnings'), /reload delay is a whole number of seconds/);
  assert.match(why(plain(bad, 'leaf1'), 'relations.m1'), /no valid domain-id/);
  // a second MLAG relation of one device
  const twice = plain(NET() + '  - {id: m2, protocol: mlag, endpoints: [leaf1, spine]}\n', 'leaf1');
  assert.equal(twice.mlag, undefined);
  assert.match(why(twice, 'mlag.peer'), /several MLAG relations/);
});

test('anycast gateway: one address on every leaf is no finding when all say so; the one that does not is named', () => {
  const dup = (o) => say(NET(o), 'warnings').split('\n').filter((x) => /10\.1\.110\.1 is also/.test(x));
  assert.deepEqual(dup({}), []);
  assert.match(dup({ any2: false })[0], /leaf2:Vlan110 doesn't say that it is an anycast gateway/);
  assert.match(dup({ any1: false })[0], /leaf1:Vlan110 doesn't say/);
  assert.match(dup({ any1: false, any2: false })[0], /is also assigned to leaf1:Vlan110$/);
  const texts = (o) => A.addressingOverview(model(NET(o))).duplicates.map((x) => x.text);
  assert.ok(!texts({}).includes('10.1.110.1'));
  assert.ok(texts({ any2: false }).includes('10.1.110.1'));
  assert.equal(plain(NET(), 'leaf1').interfaces.find((i) => i.id === 'Vlan110').anycast, true);
  assert.match(say(NET().replaceAll('ip: 10.255.254.1/30}', 'ip: 10.255.254.1/30}\n      - {id: T9, type: virtual, anycast: true}'), 'errors'), /it needs a VLAN interface with an address/);
});

const SET = (settings, port = '') => `netatlas: 1
title: q
devices:
  - id: sw
    type: switch
    layer3: true
    interfaces: [{id: p1, vlans: 1${port}}]
    settings: {${settings}}
`;

test('QoS: classes and trust are exported; a marking in two classes and shares above 100 % are errors', () => {
  const q = (rows) => SET(`qos: {enabled: true, classes: [${rows}]}`, ', settings: {qos: {trust: dscp}}');
  const d = plain(q('{dscp: "46", queue: 5, schedule: strict}, {dscp: "10,12,14", queue: 3, schedule: weighted, share: 40}'), 'sw');
  assert.equal(d.settings.qos.enabled, true);
  assert.deepEqual(d.settings.qos.classes[1], { dscp: '10,12,14', queue: 3, schedule: 'weighted', share: 40 });
  assert.equal(d.interfaces[0].settings.qos.trust, 'dscp');
  assert.match(say(q('{dscp: "46", queue: 5}, {dscp: "10,46", queue: 3}'), 'errors'), /DSCP 46 is in row 1 and in row 2/);
  assert.match(say(q('{dscp: "46", queue: 5, share: 60}, {dscp: "10", queue: 3, share: 50}'), 'errors'), /110 % together/);
  assert.equal(say(q('{dscp: "46", queue: 5, share: 60}, {dscp: "10", queue: 5, share: 60}'), 'errors'), '', 'one queue, one share');
  assert.match(say(q('{dscp: "46", queue: 5, schedule: strict, share: 60}'), 'warnings'), /its share of 60 % is not used/);
  for (const bad of ['64', 'ef', '1,,2', '046']) assert.match(say(q(`{dscp: "${bad}", queue: 5}`), 'errors'), /is no list of DSCP values/, bad);
});

test('sFlow and the anycast MAC are exported; nothing new is missing from a device that states none of it', () => {
  const d = plain(SET('logging: {sflow_collectors: [10.0.99.50, {host: 10.0.99.51, port: 7000}], sflow_sample_rate: 16384, sflow_interval: 20}, l3: {anycast_mac: "00:1c:73:00:00:99"}'), 'sw');
  assert.deepEqual(d.settings.logging.sflow_collectors, ['10.0.99.50', { host: '10.0.99.51', port: 7000 }]);
  assert.equal(d.settings.l3.anycast_mac, '00:1c:73:00:00:99');
  for (const bad of ['01:00:5e:00:00:01', '00:00:00:00:00:00', '00:1c:73']) assert.match(say(SET(`l3: {anycast_mac: "${bad}"}`), 'errors'), /is no MAC address/, bad);
  const none = plain(SET('l2: {stp_mode: rstp}'), 'sw');
  assert.doesNotMatch(JSON.stringify(none.not_stated), /qos|sflow|anycast|mst_/);
});
