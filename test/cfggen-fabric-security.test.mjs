// TASK-CFGGEN-E: where a data-centre fabric is less redundant, less protected or less separated than it looks
// (src/analysis/checks-fabric.ts), each check with cases that stay quiet.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { load, validate } from './helpers.mjs';

const CK = load('analysis/checks.js');
const IDS = load('analysis/checks-fabric.js').FABRIC_CHECKS.map((c) => c.id);

const leaf = (id, n, { ifaces = '', mac = '', vrfs = '' } = {}) => `  - id: ${id}
    type: switch
    layer3: true
    router_id: 10.255.0.${n}
    protocols: {bgp: {asn: 65000}}
    ${mac ? `settings: {l3: {anycast_mac: "${mac}"}}` : 'label: leaf'}
    interfaces: [{id: e1, vlans: 10}, {id: e2, vlans: 10}, {id: e3, vlans: 10}]
    logical_interfaces: [{id: lo0, type: loopback, ip: 10.255.0.${n}/32}${ifaces ? `, ${ifaces}` : ''}]
${vrfs ? `    vrfs: ${vrfs}\n` : ''}`;
const found = ({ a = {}, b = {}, networks = '[]', links = '[]', relations = '[]' }) => {
  const r = validate.loadModel(`netatlas: 1\ntitle: t\ndevices:\n${leaf('l1', 1, a)}${leaf('l2', 2, b)}${leaf('s1', 3)}networks: ${networks}\nlinks: ${links}\nrelations: ${relations}\n`);
  assert.deepEqual(r.errors.map((e) => `${e.path}: ${e.message}`), []);
  return CK.runChecks(r.model).filter((f) => IDS.includes(f.check));
};
const ids = (o) => found(o).map((f) => f.check);
const gw = (more = ', anycast: true', ip = '10.1.0.1/24') => `{id: vlan10, type: virtual, vlan: 10, ip: ${ip}, vrf: A${more}}`;
const MAC = '00:1c:73:00:00:01';

test('mlag-peer-link: only without a cable between the two', () => {
  const relations = '[{id: m, protocol: mlag, endpoints: [l1, l2]}]';
  const at = (n) => found({ relations, links: `[${['e1', 'e2'].slice(0, n).map((p) => `{id: k-${p}, a: "l1:${p}", b: "l2:${p}"}`).join(', ')}]` });
  assert.match(at(0)[0].message, /no cable joins them/);
  for (const n of [1, 2]) assert.deepEqual(at(n), []);
});

test('an anycast gateway: on one leaf only, and with different MAC addresses', () => {
  const at = (x, y, mx = MAC, my = MAC) => ids({ a: { ifaces: x, mac: mx }, b: { ifaces: y, mac: my } });
  assert.deepEqual(at(gw(), gw()), []);
  assert.deepEqual(at(gw(), ''), ['anycast-gateway-alone']);
  // the same address in another VRF is another gateway
  assert.deepEqual(at(gw(), gw().replace('vrf: A', 'vrf: B')), ['anycast-gateway-alone', 'anycast-gateway-alone']);
  // held by both, stated by one: the warning about the address says it
  assert.deepEqual(at(gw(), gw('')), []);
  assert.deepEqual(at(gw(), gw(), MAC, '00:1c:73:00:00:02'), ['anycast-mac-differs']);
  assert.deepEqual(at(gw(), gw(), MAC, ''), ['anycast-mac-differs']);
  assert.deepEqual(at(gw(), gw(), MAC, MAC.toUpperCase()), []);
  assert.deepEqual(at(gw(), gw(), '', ''), []);
});

test('evpn-session-no-auth: only beside a session that has it', () => {
  const at = (evpnSession, other) => ids({ relations: `[{id: b1, protocol: ibgp, endpoints: ["l1:lo0", "s1:lo0"]${evpnSession}}, {id: b2, protocol: ibgp, endpoints: ["l2:lo0", "s1:lo0"]${other}}, {id: ev, protocol: evpn, endpoints: ["l1:lo0", "s1:lo0"], over: b1}]` });
  const auth = ', attrs: {auth: md5, auth-key: "vault:n/b"}';
  assert.deepEqual(at('', ''), []);
  assert.deepEqual(at(auth, auth), []);
  assert.deepEqual(at('', auth), ['evpn-session-no-auth']);
});

test('vni-shared: networks of different VLANs, VRFs of different names', () => {
  const nets = (a, b, vlan = 20) => `[{id: n1, cidr: 10.1.0.0/24, vlan: 10, vni: ${a}}, {id: n2, cidr: 10.2.0.0/24, vlan: ${vlan}, vni: ${b}}]`;
  const vrf = (name, vni) => ({ ifaces: gw('').replace('vrf: A', `vrf: ${name}`), vrfs: `[{name: ${name}, vni: ${vni}}]` });
  const at = (o) => ids(o).filter((x) => x === 'vni-shared');
  assert.deepEqual(at({ networks: nets(100, 200) }), []);
  assert.deepEqual(at({ networks: nets(100, 100) }), ['vni-shared']);
  // one segment: the IPv4 and the IPv6 network of one VLAN
  assert.deepEqual(at({ networks: nets(100, 100, 10) }), []);
  assert.deepEqual(at({ a: vrf('A', 300), b: vrf('A', 300) }), []);
  assert.deepEqual(at({ a: vrf('A', 300), b: vrf('B', 300) }), ['vni-shared']);
});

test('vrf-targets-shared: a VRF that imports another one’s target', () => {
  const at = (importB) => ids({ a: { ifaces: gw(''), vrfs: '[{name: A, import: ["65000:1"], export: ["65000:1"]}]' }, b: { ifaces: gw('', '10.2.0.1/24').replace('vrf: A', 'vrf: B'), vrfs: `[{name: B, import: [${importB}], export: ["65000:2"]}]` } });
  assert.deepEqual(at('"65000:2"'), []);
  assert.deepEqual(at('"65000:2", "65000:1"'), ['vrf-targets-shared']);
  // the other one's target follows from its VNI
  const derived = (imports) => ids({ a: { ifaces: gw(''), vrfs: '[{name: A, vni: 500}]' }, b: { ifaces: gw('', '10.2.0.1/24').replace('vrf: A', 'vrf: B'), vrfs: `[{name: B, vni: 600, import: [${imports}]}]` } });
  assert.deepEqual(derived('"65000:600"'), []);
  assert.deepEqual(derived('"65000:600", "65000:500"'), ['vrf-targets-shared']);
});

test('a VRF name with a line break, an invisible character, a quote or a secret is refused and not quoted', () => {
  for (const [name, why] of [['a\nno aaa Zq9canaryX7', /control character/], ['a\u202eZq9canaryX7', /invisible/], ['a\u200bZq9canaryX7', /invisible/], ['a" ; Zq9canaryX7', /quotes/], ['password=Zq9canaryX7', /secret/]]) {
    const r = validate.loadModel(`netatlas: 1\ntitle: t\ndevices:\n${leaf('l1', 1, { vrfs: `[{name: ${JSON.stringify(name)}}]` })}`);
    assert.equal(r.errors.length, 1);
    assert.match(r.errors[0].message, why);
    assert.ok(!r.errors[0].message.includes('Zq9canaryX7'));
  }
});
