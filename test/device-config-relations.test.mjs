// What a device's exported configuration takes from relations and simulation blocks, and the completeness of
// not_represented (analysis/device-config-relations.ts, docs/DEVICE-CONFIG.md).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { load, model } from './helpers.mjs';

const DC = load('analysis/device-config.js');
const S = load('analysis/sim/simulation.js');
const V = load('validation/validate.js');

const run = (text, id) => {
  const r = DC.buildDeviceConfig(model(text), id);
  assert.deepEqual(r.blockers, []);
  const c = DC.dcPlain(r.config);
  const nr = c.not_represented || [];
  return { c, nr, whats: nr.map((x) => x.what), text: JSON.stringify(c) };
};
const iface = (c, id) => c.interfaces.find((i) => i.id === id);

const bgp = (rels, extra = '') => `netatlas: 1
title: t
devices:
  - id: r1
    type: router
    protocols: {bgp: {asn: 65001${extra}}}
    interfaces:
      - {id: Gi0/0, ip: 198.51.100.1/29}
    logical_interfaces:
      - {id: lo0, type: loopback, ip: 10.255.0.1/32}
  - id: p1
    type: router
    protocols: {bgp: {asn: 65010}}
    interfaces: [{id: e0, ip: 198.51.100.2/29}]
  - id: p2
    type: router
    protocols: {bgp: {asn: 65020}}
    interfaces: [{id: e0, ip: 198.51.100.3/29}]
  - id: r2
    type: router
    protocols: {bgp: {asn: 65001}}
    logical_interfaces: [{id: lo0, type: loopback, ip: 10.255.0.2/32}]
links: []
relations:
${rels.join('\n')}
`;
const P1 = '  - {id: s1, protocol: ebgp, endpoints: ["r1:Gi0/0", "p1:e0"], attrs: {peer-as: {r1: 65010, p1: 65001}, hold: 90, auth: md5, auth-key: "vault:net/p1"}}';
const P2 = '  - {id: s2, protocol: bgp, endpoints: ["r1:Gi0/0", "p2:e0"], attrs: {hold: 30}}';
const I2 = '  - {id: s3, protocol: ibgp, endpoints: ["r1:lo0", "r2:lo0"], attrs: {rr-client: {r1: true}}}';

test('BGP: one neighbor per session with the far end’s address and AS, for bgp, ebgp and ibgp relations', () => {
  const { c } = run(bgp([P1, P2, I2]), 'r1');
  assert.deepEqual(c.protocols.bgp.neighbors, [
    { address: '10.255.0.2', remote_as: 65001, source_interface: 'lo0', 'rr-client': 'true' },
    { address: '198.51.100.2', remote_as: 65010, source_interface: 'Gi0/0', hold: 90, auth: 'md5', 'auth-key': 'vault:net/p1' },
    { address: '198.51.100.3', remote_as: 65020, source_interface: 'Gi0/0', hold: 30 },
  ]);
});

test('a conflicting binding is not exported at all, whatever the order of the relations', () => {
  const a = run(bgp([P1, P2, I2]), 'r1');
  const b = run(bgp([I2, P2, P1]), 'r1');
  assert.equal(a.text, b.text);
  const g = a.c.protocols.bgp.interfaces.find((i) => i.id === 'Gi0/0');
  assert.equal('hold' in g, false, 'neither 90 nor 30');
  assert.equal(g['peer-as'], 65010, 'only one relation writes it: no conflict');
  assert.ok(a.whats.includes('protocols.bgp.interfaces.Gi0/0.hold'));
});

test('BGP: a neighbour without an address, without an AS, or with several addresses is reported', () => {
  const none = run(bgp(['  - {id: s4, protocol: bgp, endpoints: ["r1:Gi0/0", "r2"]}']).replace('logical_interfaces: [{id: lo0, type: loopback, ip: 10.255.0.2/32}]', 'interfaces: [{id: e9}]'), 'r1');
  assert.equal('neighbors' in none.c.protocols.bgp, false);
  assert.ok(none.whats.includes('protocols.bgp.neighbors.s4'));
  const as = run(bgp([P2]).replace('    protocols: {bgp: {asn: 65020}}\n', ''), 'r1');
  assert.equal('remote_as' in as.c.protocols.bgp.neighbors[0], false);
  assert.ok(as.whats.includes('protocols.bgp.neighbors.s2.remote_as'));
  const two = run(bgp([P2]).replace('ip: 198.51.100.3/29', 'ip: [198.51.100.3/29, 198.51.100.4/29]'), 'r1');
  assert.ok(two.whats.includes('protocols.bgp.neighbors.s2.address'));
  const src = run(bgp(['  - {id: s5, protocol: ibgp, endpoints: [r1, r2]}']), 'r1');
  assert.ok(src.whats.includes('protocols.bgp.neighbors.s5.source_interface'));
});

test('two relations to one neighbour: one entry, and a value they disagree on is left out', () => {
  const { c, whats } = run(bgp([P2, P2.replace('s2', 's9').replace('hold: 30', 'hold: 60')]), 'r1');
  assert.deepEqual(c.protocols.bgp.neighbors, [{ address: '198.51.100.3', remote_as: 65020, source_interface: 'Gi0/0' }]);
  assert.ok(whats.includes('protocols.bgp.neighbors.198.51.100.3.hold'));
});

test('a key written as text in a relation is never exported, and blocks the devices of that session', () => {
  const m = V.loadModel(bgp([P1.replace('vault:net/p1', 'hunter2'), P2]));
  const r = DC.exportDevice(m.model, m.errors, 'r1');
  assert.equal(r.config, null, 'the session would be written as if it had no key');
  assert.ok(r.blockers.some((x) => x.why.includes('relations.s1.attrs.auth-key')));
  assert.ok(DC.exportDevice(m.model, m.errors, 'p2').config, 'another device’s relation does not block');
  assert.equal(JSON.stringify(r).includes('hunter2'), false);
});

test('an error that cannot be placed at a device blocks every export: what it refused would be missing without a word', () => {
  const CABLE = '  - {id: c1, a: {device: r1, interface: Gi0/0, speed: 1G}, b: "p1:e0"}';
  const good = bgp([P1, P2]).replace('links: []', `networks:\n  - {id: n1, cidr: 198.51.100.0/29, vlan: 10}\nlinks:\n${CABLE}`);
  const ok = V.loadModel(good);
  assert.deepEqual(ok.errors, []);
  assert.ok(DC.exportDevice(ok.model, ok.errors, 'r1').config);
  const cases = [
    // [what is wrong, text, its replacement, the path of an error the file then has]
    ['a misspelt device key', '    protocols: {bgp: {asn: 65001}}\n    interfaces:', '    protocolls: {bgp: {asn: 65001}}\n    interfaces:', 'devices[0].protocolls'],
    ['a misspelt section', '\nrelations:', '\nrelation:', 'relation'],
    ['a relation without an id', '{id: s1, ', '{', 'relations[0]'],
    ['a relation with a used id', '{id: s1, ', '{id: r1, ', 'relations[0].id'],
    ['a relation without a protocol', 'id: s1, protocol: ebgp', 'id: s1', 'relations.s1'],
    ['a misspelt own endpoint', '["r1:Gi0/0", "p1:e0"]', '["r1:Gi9/9", "p1:e0"]', 'relations.s1.endpoints[0]'],
    ['a refused cable', 'b: "p1:e0"}', 'b: "p9:e0"}', 'links.c1.b'],
    ['a cable end’s speed', 'speed: 1G', 'speed: [1G]', 'links.c1.a.speed'],
    ['a network’s VLAN', 'vlan: 10', 'vlan: 99999', 'networks.n1.vlan'],
    ['a network’s prefix', 'cidr: 198.51.100.0/29', 'cidr: 198.51.100.0/99', 'networks.n1.cidr'],
  ];
  for (const [name, from, to, path] of cases) {
    assert.equal(good.split(from).length, 2, name + ': the text is there once');
    const m = V.loadModel(good.replace(from, to));
    assert.ok(m.errors.some((e) => e.path === path), name + ': ' + JSON.stringify(m.errors.map((e) => e.path)));
    const r = DC.exportDevice(m.model, m.errors, 'r1');
    assert.equal(r.config, null, name);
    assert.ok(r.blockers.some((b) => b.why.includes(path + ': ')), name + ': the blocker names the error');
    // an error that no device can be named for does not claim to be on this one
    if (/^(devices|relations)\[|^relation$/.test(path)) assert.ok(r.blockers.some((b) => b.why.includes(path + ': ') && b.why.includes('whose device is not known')), name + ': ' + JSON.stringify(r.blockers));
  }
});

test('an error of a relation whose id starts with another’s ("s2.x", "s2") is not the other’s', () => {
  const X = '  - {id: s2.x, protocol: ebgp, endpoints: ["p1:e0", "r2:lo0"], attrs: {auth-key: hunter2}}';
  const m = V.loadModel(bgp([P2, X]));
  assert.deepEqual(m.errors.map((e) => e.path), ['relations.s2.x.attrs.auth-key']);
  assert.ok(DC.exportDevice(m.model, m.errors, 'r1').config, 'r1 uses only s2');
  assert.equal(DC.exportDevice(m.model, m.errors, 'p1').config, null, 'p1 uses s2.x');
});

test('a secret in a text parameter of a relation is neither written nor quoted where two relations differ', () => {
  const secret = run(bgp([P2.replace('hold: 30', 'cluster-id: "password: hunter2"')]), 'r1');
  assert.ok(secret.whats.includes('relations.s2.cluster-id'));
  assert.equal(secret.text.includes('hunter2'), false);
  const two = (a, b) => run(bgp([P2.replace('hold: 30', `cluster-id: "${a}"`), P2.replace('s2', 's9').replace('hold: 30', `cluster-id: "${b}"`)]), 'r1');
  const clash = two('password: hunter2', 'password: hunter3');
  assert.equal(/hunter/.test(clash.text), false);
  // (the message does quote plain values: the case above is about the secret, not about a message that never comes)
  assert.ok(two('1.1.1.1', '2.2.2.2').nr.some((x) => /1\.1\.1\.1, 2\.2\.2\.2/.test(x.why)));
});

test('an attribute name with a line break or a direction character is not listed; the attributes are still reported', () => {
  const { nr } = run(bgp([P2]).replace('  - id: r1\n', '  - id: r1\n    attrs: {"a\\nno aaa": x, "\\u202Eevil": x, rack: x}\n'), 'r1');
  assert.deepEqual(nr.filter((x) => x.what === 'attrs').map((x) => x.why), ['free-form attributes (rack): text of the model, not configuration']);
});

test('route policy: every part as written, rules in order, a peer with its address', () => {
  const { c, whats } = run(bgp([P1], ', advertise: [10.255.0.1/32], default_route: if_installed, redistribute: [static], export: [{action: deny, prefix: 10.0.0.0/8, le: 32, peer: p1}, {action: permit, prepend: 2}], import: [{action: permit, local_pref: 200}]'), 'r1');
  assert.deepEqual(c.protocols.bgp.policy, {
    advertise: ['10.255.0.1/32'],
    default_route: 'if_installed',
    redistribute: ['static'],
    import: [{ action: 'permit', local_pref: 200 }],
    export: [{ action: 'deny', prefix: '10.0.0.0/8', le: 32, peer: 'p1', peer_addresses: ['198.51.100.2'] }, { action: 'permit', prepend: 2 }],
  });
  assert.equal(whats.includes('protocols.bgp.policy'), false);
});

const SW = `netatlas: 1
title: t
networks:
  - {id: users, label: Users, cidr: 10.1.10.0/24, vlan: 10}
  - {id: a20, label: Voice A, cidr: 10.1.20.0/24, vlan: 20}
  - {id: b20, label: Voice B, cidr: 10.2.20.0/24, vlan: 20}
devices:
  - id: sw1
    type: switch
    description: the first switch
    igmp_mld_snooping: {"10": disabled, "20": disabled}
    settings: {l2: {unused_ports_vlan: 999}}
    attrs: {serial: SN1}
    interfaces:
      - {id: p1, description: "uplink, left"}
      - {id: p2}
      - {id: p3, vlans: [10], mac: "00:11:22:33:44:55", attrs: {patch: A1}, simulation: {stp_cost: 200, stp_port_priority: 64, stp_edge: on}}
      - {id: p4, vlans: [20], description: "password: hunter2"}
    logical_interfaces:
      - {id: lag1, type: virtual, members: [p1, p2], vlans: [10, 20], simulation: {lacp_mode: passive, lacp_rate: fast}}
  - id: sw2
    type: switch
    igmp_mld_snooping: {"10": disabled, "20": disabled}
    interfaces: [{id: p1}, {id: p2}]
    logical_interfaces:
      - {id: lag1, type: virtual, members: [p1, p2], vlans: [10, 20]}
links:
  - {id: l1, medium: copper, a: {device: sw1, interface: p1}, b: {device: sw2, interface: p1}}
  - {id: l2, medium: copper, a: {device: sw1, interface: p2}, b: {device: sw2, interface: p2}}
relations:
  - {id: bundle, protocol: lacp, endpoints: [sw1, sw2]}
`;

test('a switch: description, LACP, spanning tree values, VLAN names, the parking VLAN', () => {
  const { c, whats, text } = run(SW, 'sw1');
  assert.equal(iface(c, 'p1').description, 'uplink, left');
  assert.deepEqual(iface(c, 'lag1').lacp, { mode: 'passive', rate: 'fast' });
  assert.deepEqual(iface(c, 'p3').stp, { cost: 200, port_priority: 64 });
  assert.deepEqual(c.vlans, [10, 20, 999]);
  assert.deepEqual(c.vlan_names, [{ id: 10, name: 'Users' }]);
  assert.ok(whats.includes('vlan_names.20'), 'two labels: none is chosen');
  assert.equal(text.includes('hunter2'), false);
  for (const w of ['interfaces.p4.description', 'interfaces.p3.mac', 'interfaces.p3.attrs', 'interfaces.p3.simulation', 'attrs', 'description']) assert.ok(whats.includes(w), w);
  assert.equal(whats.includes('interfaces.lag1.simulation'), false, 'both of its values are exported');
  assert.equal(whats.includes('relations.bundle'), false);
});

test('LACP: a relation alone says LACP with nothing stated; neither says nothing, and that is reported', () => {
  assert.deepEqual(iface(run(SW, 'sw2').c, 'lag1').lacp, {});
  const { c, whats } = run(SW.replace('protocol: lacp', 'protocol: mlag'), 'sw2');
  assert.equal('lacp' in iface(c, 'lag1'), false);
  assert.ok(whats.includes('interfaces.lag1.lacp'));
  assert.ok(whats.includes('relations.bundle'), 'a relation the file does not write is named');
});

test('LACP: mode and rate written on the relation count; a contradiction is left out and reported', () => {
  const t = SW.replace('endpoints: [sw1, sw2]}', 'endpoints: [sw1, sw2], attrs: {mode: active, rate: {sw1: fast, sw2: slow}}}');
  const b = run(t, 'sw2');
  assert.deepEqual(iface(b.c, 'lag1').lacp, { mode: 'active', rate: 'slow' });
  assert.equal(b.whats.some((w) => w.startsWith('relations.bundle')), false);
  const a = run(t, 'sw1');
  assert.deepEqual(iface(a.c, 'lag1').lacp, { rate: 'fast' }, 'its simulation block says passive');
  assert.ok(a.whats.includes('interfaces.lag1.lacp.mode'));
});

test('a text that could break out of its line, or that holds a secret, is left out and reported without it', () => {
  const nasty = ['"Users\\nno aaa new-model"', '"a\\u202Eb"', '"Guest password: xyz1"'];
  for (const t of nasty) {
    const { c, whats, text } = run(SW.replace('label: Users', `label: ${t}`).replace('description: "uplink, left"', `description: ${t}`), 'sw1');
    assert.equal('vlan_names' in c, false, t);
    assert.equal('description' in iface(c, 'p1'), false, t);
    assert.ok(whats.includes('vlan_names.10') && whats.includes('interfaces.p1.description'), t);
    for (const s of ['no aaa', 'xyz1', '\\u202e', '\u202e']) assert.equal(text.toLowerCase().includes(s), false, t);
  }
});

test('a relation parameter that is no valid value is reported, not written', () => {
  const r = DC.buildDeviceConfig(V.loadModel(bgp([P2.replace('hold: 30', 'hold: abc')])).model, 'r1');
  assert.equal(JSON.stringify(r).includes('abc'), false);
  assert.ok(r.notRepresented.some((x) => x.what === 'relations.s2.hold'));
});

const FH = `netatlas: 1
title: t
devices:
  - id: r1
    type: router
    protocols: {hsrp: {}}
    interfaces:
      - {id: e0, ip: 10.0.0.2/24, protocols: {hsrp: {group: 1, virtual_ip: 10.0.0.1, priority: 110}}}
  - id: r2
    type: router
    protocols: {hsrp: {}}
    interfaces:
      - {id: e0, ip: 10.0.0.3/24, protocols: {hsrp: {group: 1, virtual_ip: 10.0.0.1}}}
  - id: s1
    type: switch
    igmp_mld_snooping: {"1": disabled}
    interfaces: [{id: p1, vlans: [1]}, {id: p2, vlans: [1]}]
links:
  - {id: l1, medium: copper, a: {device: r1, interface: e0}, b: {device: s1, interface: p1}}
  - {id: l2, medium: copper, a: {device: r2, interface: e0}, b: {device: s1, interface: p2}}
relations:
  - {id: h, protocol: hsrp, endpoints: ["r1:e0", "r2:e0"], attrs: {preempt: true, track: Gi0/1}}
  - {id: log, protocol: syslog, endpoints: [r1, r2]}
`;

test('first-hop preemption is exported as the simulation reads it, per device too', () => {
  const pre = (t, d) => iface(run(t, d).c, 'e0').protocols.hsrp.preempt;
  assert.equal(pre(FH, 'r1'), true);
  assert.equal(pre(FH.replace('preempt: true, ', ''), 'r1'), undefined, 'not written: absent, never a default');
  const split = FH.replace('preempt: true', 'preempt: {r1: true, r2: false}');
  assert.deepEqual([pre(split, 'r1'), pre(split, 'r2')], [true, false]);
  const members = new S.Simulation(model(split));
  members.runTo(60000);
  assert.ok(members.protocols, 'the simulation takes the per-device form');
  const clash = FH.replace('  - {id: log', '  - {id: h2, protocol: hsrp, endpoints: ["r1:e0", "r2:e0"], attrs: {preempt: false}}\n  - {id: log');
  assert.equal(pre(clash, 'r1'), undefined);
  assert.ok(run(clash, 'r1').whats.includes('interfaces.e0.protocols.hsrp.preempt'));
});

test('not_represented names unknown relation attributes and relations the file does not write', () => {
  const { whats, nr } = run(FH, 'r1');
  assert.ok(whats.includes('relations.h.track'));
  assert.ok(whats.includes('relations.log'));
  assert.equal(JSON.stringify(nr).includes('Gi0/1'), false, 'the attribute’s value is not quoted');
});

const PTP = `netatlas: 1
title: t
devices:
  - id: gm
    type: router
    interfaces: [{id: e0, ip: 10.0.0.1/24}]
    services:
      ptp: {clock: ordinary, profile: default_e2e_udp4, domain: 0, interfaces: [e0], role: source_capable, announce_interval: 2s, sync_interval: 500ms, clock_offset: +250us, drift: 20ppm, timestamping: hardware}
`;

test('a duration has its unit; what only the simulation reads is not configuration', () => {
  const { c, whats } = run(PTP, 'gm');
  assert.equal(c.services.ptp.announce_interval, '2s');
  assert.equal(c.services.ptp.sync_interval, '500ms');
  for (const k of ['clock_offset', 'drift', 'timestamping']) {
    assert.equal(k in c.services.ptp, false, k);
    assert.ok(whats.includes('services.ptp.' + k), k);
  }
});

const FW = (groups, on = true) => `netatlas: 1
title: t
networks:
  - {id: lan, label: LAN, cidr: 10.1.0.0/24}
  - {id: far, label: Far, cidr: 10.9.0.0/16}
hosts:
  - {name: WEB, ip: 10.1.0.10}
devices:
  - id: fw
    type: firewall
    mode: routed
    interfaces: [{id: in, ip: 10.1.0.1/24}, {id: out, ip: 192.0.2.2/24}]
    policy: {enabled: ${on}, default_action: deny${groups}}
    services: {nat: {enabled: true}}
    nat_rules:
      - {id: nat-1, nat-type: SNAT, s-host: far, d-host: ANY, translation-ip: 192.0.2.2, p-type: TCP, network-interface: in}
      - {id: nat-2, nat-type: DNAT, s-host: ANY, d-host: WEB, nat-ip: 192.0.2.2, translation-ip: 10.1.0.10, p-type: TCP, nat-port: 443, translation-port: 443}
      - {id: nat-3, nat-type: SNAT, s-host: nowhere, d-host: ANY, translation-ip: 192.0.2.2, p-type: UDP, network-interface: in}
`;

test('the default action states its scope, and a policy without a group for the device itself says so', () => {
  const open = run(FW(''), 'fw');
  assert.equal(open.c.policy.default_action_scope, 'transit');
  assert.ok(open.whats.includes('policy.input'));
  for (const kind of ['input', 'control-plane']) assert.equal(run(FW(`, filter_groups: [{name: self, kind: ${kind}, default_action: deny, bind: [{at: ANY, dir: in}]}]`), 'fw').whats.includes('policy.input'), false, kind);
  assert.equal(run(FW('', false), 'fw').whats.includes('policy.input'), false, 'a policy that is off filters nothing anyway');
});

test('NAT rows carry the prefixes behind their names; a name nothing resolves is reported', () => {
  const { c, whats } = run(FW(''), 'fw');
  assert.deepEqual(c.nat_rules.map((r) => [r['s-prefix'], r['d-prefix']]), [[['10.9.0.0/16'], undefined], [undefined, ['10.1.0.10/32']], [undefined, undefined]]);
  assert.ok(whats.includes('nat_rules.nat-3.s-host'));
  assert.equal(whats.includes('nat_rules.nat-1.s-host'), false);
});
