// Unmanaged switches (`unmanaged: true`): what the format refuses on one,
// what the editor removes and brings back, and how a frame crosses one, in
// Trace path and in the simulation alike (tags included). Also: spanning
// tree over the shared segment it makes, a loop nothing blocks, and no
// device configuration to export.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { errorsOf, example, load, model, validate } from './helpers.mjs';

const { ModelDoc } = load('editor/document.js');
const T = load('analysis/trace.js');
const S = load('analysis/sim/simulation.js');
const N = load('analysis/net.js');
const C = load('analysis/checks.js');
const DC = load('analysis/device-config.js');
const U = load('model/unmanaged.js');
const { capabilities } = load('model/capabilities.js');
const { deviceTypeLine } = load('model/device-types.js');

const open = (text) => {
  const v = validate.loadModel(text);
  assert.deepEqual(v.errors.map((e) => e.message), []);
  return new ModelDoc(v.root, 'test.yaml', v);
};
const device = (body) => `netatlas: 1\ndevices:\n  - {id: um, type: switch, unmanaged: true, ${body}}\n`;

test('capabilities: it bridges, knows no VLANs and has no configuration; its line says so', () => {
  const c = capabilities({ type: 'switch', unmanaged: true });
  assert.deepEqual([c.l2Forward, c.vlanUnaware, c.switchFeatures, c.ipStack, c.routingTable, c.firewallPolicy], [true, true, false, false, false, false]);
  assert.match(deviceTypeLine({ type: 'switch', unmanaged: true }), /Unmanaged/);
});

test('the format: every key the editor removes is refused on an unmanaged switch; other types and layer3 with it are errors', () => {
  assert.deepEqual(errorsOf(device('interfaces: [{id: p1, mtu: 1500, description: d}, p2]')), []);
  const PORT = { vlans: '10', native: '10', routed: 'true', ipv4: 'dhcp', ip: '10.0.0.1/24', ipv6: 'slaac', ipv6_ra: '{}', vrf: 'red', dhcp_relay: '[10.0.0.9]', protocols: '{ospf: {}}', multicast: '{}', admin_state: 'down', profiles: '[x]', settings: '{l2: {port_auth: dot1x}}' };
  assert.deepEqual(Object.keys(PORT).sort(), U.UNMANAGED_PORT_KEYS.slice().sort());
  for (const [k, v] of Object.entries(PORT)) assert.ok(errorsOf(device(`interfaces: [{id: p1, ${k}: ${v}}]`)).length, `port key ${k}`);
  const DEV = {
    layer3: 'true',
    logical_interfaces: '[{id: Vlan1, type: virtual, vlan: 1}]',
    protocols: '{ospf: {}}',
    routes: '[{prefix: 0.0.0.0/0, via: 10.0.0.1}]',
    services: '{ntp: {}}',
    policy: '{enabled: true, default_action: deny}',
    communication_matrix: '[{id: a, action: allow}]',
    nat_rules: '[{id: n}]',
    igmp_mld_snooping: '{10: enabled}',
    dns_names: '[{name: um.example.net, interfaces: [p1]}]',
    dns_servers: '[10.0.0.53]',
    management: '[{id: m0}]',
    profiles: '[x]',
    settings: '{l2: {}}',
    users: '[{name: ops}]',
  };
  for (const [k, v] of Object.entries(DEV)) assert.ok(errorsOf(device(`${k}: ${v}, interfaces: [p1]`)).length, `device key ${k}`);
  assert.deepEqual(U.UNMANAGED_DEVICE_KEYS.filter((k) => !(k in DEV)), ['router_id'], 'only the router ID is a warning');
  assert.match(errorsOf('netatlas: 1\ndevices:\n  - {id: r, type: router, unmanaged: true, interfaces: [e0]}\n').map((e) => e.path + ' ' + e.message).join(), /unmanaged/);
});

const MANAGED = `netatlas: 1
devices:
  - id: sw1
    type: switch
    layer3: true          # routes the VLANs
    router_id: 10.0.0.1
    protocols: {ospf: {}}
    x-cisco-ios: {banner: hi}
    igmp_mld_snooping: {10: enabled, 20: disabled}
    interfaces:
      - {id: p1, vlans: [10, 20], native: 10}
      - {id: p2, routed: true, ip: 10.9.0.1/30}
      - {id: p3, vlans: 10, admin_state: down}
    logical_interfaces: [{id: Vlan10, type: virtual, vlan: 10, ip: 10.0.10.1/24}]
    routes: [{prefix: 0.0.0.0/0, via: 10.9.0.2}]
    policy: {enabled: true, default_action: deny}
    dns_names: [{name: sw1.example.net, interfaces: [Vlan10]}]
`;

test('making a switch unmanaged: the plan names what goes, one undo step brings it back byte for byte, and the result is valid', () => {
  const doc = open(MANAGED);
  const before = doc.exportText();
  assert.equal(doc.switchKind(0), 'l3');
  const plan = doc.switchKindPlan(0, 'unmanaged').removed;
  for (const t of ['the VLANs of 2 ports', '1 logical interface (with its addresses)', '1 routing protocol', '1 static route', 'the ACL policy', '2 IGMP / MLD snooping entries', '1 DNS name', 'the router ID', 'the x-cisco-ios block', 'the addresses of 1 port', 'the configuration of 2 ports']) assert.ok(plan.includes(t), `${t} in ${plan.join('; ')}`);
  assert.equal(doc.setSwitchKind(0, 'unmanaged'), true);
  assert.deepEqual(doc.result.errors.map((e) => e.message), []);
  assert.equal(doc.switchKind(0), 'unmanaged');
  const d = doc.result.model.index.devices.get('sw1');
  assert.deepEqual([d.unmanaged, d.layer3, d.interfaces.map((i) => i.id).join()], [true, undefined, 'p1,p2,p3']);
  assert.equal(doc.setSwitchKind(0, 'unmanaged'), false, 'nothing to do');
  doc.undo();
  assert.equal(doc.exportText(), before);
  assert.equal(doc.canUndo(), null, 'one step');
  // back to managed: only the key goes
  const u = open(device('interfaces: [p1]'));
  assert.deepEqual(u.switchKindPlan(0, 'l2').removed, []);
  u.setSwitchKind(0, 'l3');
  assert.match(u.exportText(), /layer3: true/);
  assert.doesNotMatch(u.exportText(), /unmanaged/);
  // no switch: nothing happens
  const r = open('netatlas: 1\ndevices:\n  - {id: r, type: router, interfaces: [e0]}\n');
  assert.equal(r.setSwitchKind(0, 'unmanaged'), false);
});

const reached = (m, from, to) => {
  const t = T.tracePath(m, { from, to });
  return !t.error && t.paths.length > 0 && t.paths.every((p) => p.end.kind === 'reached');
};
const pinged = (m, from, to) => {
  const s = new S.Simulation(m);
  s.runTo(3000);
  const r = s.sendTest({ from, to, kind: 'icmp' });
  assert.equal(typeof r, 'object', String(r));
  s.runTo(s.now + 15000);
  return r.ok === true;
};
/** Trace path (both ways, as a ping needs) and the simulation, compared and returned. */
const both = (m, a, b, ipA, ipB) => {
  const st = reached(m, a, ipB) && reached(m, b, ipA);
  assert.equal(st, pinged(m, a, ipB), `${a} > ${b}: static ${st}, the simulation differs`);
  return st;
};

test('the fixture: hosts behind a chain, and under a trunk’s native VLAN, reach each other and the router; static and simulated agree', () => {
  const m = model(example('unmanaged-switch.yaml'));
  const ip = { pc1: '10.0.10.11', pc2: '10.0.10.12', pc3: '10.0.10.13', pc4: '10.0.10.14', pbx: '10.0.10.20', gw: '10.0.10.1' };
  for (const [a, b] of [['pc1', 'pc2'], ['pc2', 'pc3'], ['pc3', 'pbx'], ['pc4', 'gw']]) assert.equal(both(m, a, b, ip[a], ip[b]), true, `${a} ${b}`);
  // the tagged voice VLAN passes it too: the server's own tag
  assert.equal(pinged(m, 'gw', '10.0.20.20'), true);
  assert.equal(reached(m, 'gw', '10.0.20.20'), true);
});

const under = (p1, p2) => `netatlas: 1
networks: [{id: n10, cidr: 10.0.10.0/24, vlan: 10}]
devices:
  - {id: sw, type: switch, igmp_mld_snooping: {10: disabled, 20: disabled}, interfaces: [{id: a1, ${p1}}, {id: a2, ${p2}}]}
  - {id: um, type: switch, unmanaged: true, interfaces: [{id: x1}, {id: x2}]}
  - {id: h1, type: server, interfaces: [{id: e0, ip: 10.0.10.11/24}]}
  - {id: h2, type: server, interfaces: [{id: e0, ip: 10.0.10.12/24}]}
links:
  - {id: l1, a: "sw:a1", b: "um:x1"}
  - {id: l2, a: "sw:a2", b: "h2:e0"}
  - {id: l3, a: "um:x2", b: "h1:e0"}
`;

test('a host behind an unmanaged switch: only the VLAN the managed port sends untagged reaches it; Trace path and the simulation agree', () => {
  const case_ = (p1) => both(model(under(p1, 'vlans: 10')), 'h1', 'h2', '10.0.10.11', '10.0.10.12');
  assert.equal(case_('vlans: 10'), true, 'an access port');
  assert.equal(case_('vlans: [10, 20], native: 10'), true, 'the native VLAN');
  assert.equal(case_('vlans: [10, 20]'), false, 'tagged on the trunk: the host drops it');
  assert.equal(case_('vlans: 20'), false, 'another VLAN');
});

const ring = (extra = '') => `netatlas: 1
devices:
  - {id: s1, type: switch, igmp_mld_snooping: {1: disabled}, interfaces: [{id: p1, vlans: 1}, {id: p2, vlans: 1}]}
  - {id: s2, type: switch, igmp_mld_snooping: {1: disabled}, interfaces: [{id: p1, vlans: 1}, {id: p2, vlans: 1}]}
  - {id: um, type: switch, unmanaged: true, interfaces: [{id: x1}, {id: x2}, {id: x3}, {id: x4}]}
links:
  - {id: a, a: "s1:p1", b: "um:x1"}
  - {id: b, a: "s2:p1", b: "um:x2"}
  - {id: c, a: "s1:p2", b: "s2:p2"}
${extra}`;

test('spanning tree: an unmanaged switch is one shared segment; a managed port on the ring is blocked, never one of its own', () => {
  const m = model(ring());
  const blocked = Array.from(N.spanningTree(N.buildNet(m), 1, () => false).blocked);
  assert.equal(blocked.length, 1, blocked.join());
  assert.match(blocked[0], /^s[12]\|/);
  const s = new S.Simulation(m);
  s.runTo(60000);
  assert.deepEqual(s.engine.tree(1).loops, [], 'no loop is left');
  assert.deepEqual(C.runChecks(m).filter((f) => f.check === 'unmanaged-loop'), []);
});

test('BPDU guard behind an unmanaged switch: the managed port hears the bridge on its far side and is err-disabled', () => {
  const y = ring().replace("  - {id: c, a: \"s1:p2\", b: \"s2:p2\"}\n", '').replace('{id: s1, type: switch, igmp_mld_snooping: {1: disabled}, interfaces: [{id: p1, vlans: 1}', '{id: s1, type: switch, igmp_mld_snooping: {1: disabled}, interfaces: [{id: p1, vlans: 1, settings: {l2: {bpdu_guard: true}}}');
  const s = new S.Simulation(model(y));
  s.runTo(4000);
  const e = s.events().filter((x) => x.what === 'BPDU guard');
  assert.equal(e.length, 1);
  assert.match(e[0].detail, /BPDU guard on s1:p1 .*a BPDU from s2:p1/);
  assert.ok(s.engine.shutPorts.has('s1|p1'));
});

test('an unmanaged switch is no endpoint of a relation: it speaks no protocol', () => {
  for (const p of ['stp', 'lldp', 'lacp']) assert.match(errorsOf(ring() + `relations:\n  - {id: r, protocol: ${p}, endpoints: ["s1:p1", "um:x1"]}\n`).map((e) => e.message).join(), /"um" is an unmanaged switch: it can't be an endpoint/, p);
});

test('a loop only of unmanaged switches: the check names its cable, and no spanning tree blocks it', () => {
  const m = model(ring('  - {id: d, a: "um:x3", b: "um:x4"}\n'));
  const f = C.runChecks(m).filter((x) => x.check === 'unmanaged-loop');
  assert.equal(f.length, 1);
  assert.equal(f[0].severity, 'warning');
  assert.match(f[0].message, /um .*closed by cable d\b/);
  const s = new S.Simulation(m);
  s.runTo(5000);
  assert.ok(s.engine.tree(1).loops.includes('d'));
});

test('export: an unmanaged switch has no device configuration, with the reason', () => {
  const r = DC.buildDeviceConfig(model(example('unmanaged-switch.yaml')), 'um-lab');
  assert.equal(r.config, null);
  assert.match(r.blockers[0].why, /unmanaged switch: it has no configuration/);
});
