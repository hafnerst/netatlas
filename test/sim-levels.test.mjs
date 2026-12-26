// Simulation attributes at the level real devices configure them
// (analysis/sim/params.ts, validation/simulation.ts, engine.ts): every
// attribute has its level (device, interface, VLAN, relation); the device's
// block holds only device-wide ones (and the device-wide defaults of a few
// object attributes); the order of precedence object → device → simulation
// → default; an attribute written at the wrong level, or on an object it
// does not apply to, is an error that says where it belongs (never moved);
// per-port spanning tree settings act in the simulation (edge port, BPDU
// guard, root guard, port cost, bridge priority, per-VLAN priorities with
// PVST, a shared link); the Edit tab writes an object's attribute as one
// undo step, a shorthand interface becoming a mapping.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { load, model } from './helpers.mjs';

const Pm = load('analysis/sim/params.js');
const S = load('analysis/sim/simulation.js');
const Cap = load('model/capabilities.js');
const V = load('validation/validate.js');
const D = load('editor/document.js');

// The switches below are written with bare ports (their attributes are what is tested);
// every switch port is given VLAN 1 (an access port) when the text is read.
const split = (list) => {
  const out = [];
  let depth = 0;
  let cur = '';
  for (const ch of list) {
    if (ch === ',' && !depth) {
      out.push(cur.trim());
      cur = '';
      continue;
    }
    if (ch === '{' || ch === '[') depth++;
    if (ch === '}' || ch === ']') depth--;
    cur += ch;
  }
  if (cur.trim()) out.push(cur.trim());
  return out;
};
const portOf = (x) => (x.startsWith('{') ? (/\bvlans:/.test(x) ? x : x.replace(/^\{id: ([^,}]+)/, '{id: $1, vlans: 1')) : `{id: ${x}, vlans: 1}`);
const ports = (line) => {
  const at = line.indexOf('interfaces: [');
  if (at < 0 || !/type: switch/.test(line)) return line;
  let depth = 0;
  let end = at + 'interfaces: '.length;
  for (; end < line.length; end++) {
    if (line[end] === '[') depth++;
    if (line[end] === ']' && !--depth) break;
  }
  const inner = line.slice(at + 'interfaces: ['.length, end);
  return line.slice(0, at) + 'interfaces: [' + split(inner).map(portOf).join(', ') + line.slice(end);
};
const l2 = (text) => text.split('\n').map(ports).join('\n');
const sim = (text, opts) => new S.Simulation(model(l2(text)), opts);
const ev = (s, f) => s.events().filter(f);
const errs = (text) => V.loadModel(l2(text)).errors.map((e) => e.message);

test('every attribute has its level: per device, per interface, per VLAN, per relation (the audit)', () => {
  const lv = (k) => Pm.paramDef(k).level || 'device';
  for (const k of ['boot-time', 'ecmp-max', 'spf-delay', 'ttl', 'icmp-rate', 'bcast-ping', 'tcp-syn-retries', 'mac-aging', 'mac-table-size', 'stp-mode', 'stp-hello', 'stp-forward-delay', 'stp-max-age', 'bridge-priority', 'bridge-priority-vlans', 'mrouter-aging', 'spt-switchover', 'fw-action', 'fw-tcp', 'ha-failover', 'ips-fail', 'arp-timeout', 'arp-retransmit', 'arp-retries', 'ndp-reachable', 'ping', 'icmp-errors', 'link-up-delay', 'los-detect', 'storm-bc', 'storm-mc', 'stp-edge', 'stp-bpdu-guard', 'stp-link-type', 'lacp-rate', 'lacp-mode', 'igmp-version', 'igmp-unsolicited', 'igmp-querier', 'igmp-query', 'igmp-max-resp', 'igmp-robustness', 'igmp-lmqi', 'pim-dr-priority', 'directed-broadcast', 'proxy-arp', 'icmp-redirects', 'icmp-unreachables', 'garp-send', 'garp-accept', 'mc-passthrough', 'mc-to-unicast', 'ap-beacon', 'dhcp-retries', 'dhcp-backoff', 'link-local', 'dhcp-arp-probe', 'restart-policy', 'snmp-interval', 'ap-association', 'ap-idle', 'listening', 'test-traffic', 'test-targets', 'app-timeout']) assert.equal(lv(k), 'device', k);
  // nothing is an interface's: no level of that name, and what had no device-wide meaning is gone
  assert.deepEqual([...Pm.PARAM_LEVELS], ['device', 'vlan', 'relation', 'service']);
  for (const k of ['flapping', 'stp-port']) assert.throws(() => Pm.paramDef(k), /unknown simulation parameter/);
  // root guard, path cost, port priority: only a port's settings (l2.root_guard …), no attributes a device could write
  for (const k of ['stp_root_guard', 'stp_cost', 'stp_port_priority']) assert.equal(Pm.deviceParamByYaml(k), undefined, k);
  for (const k of ['snoop-querier', 'fast-leave']) assert.equal(lv(k), 'vlan', k);
  // IGMP / MLD snooping itself is no simulation attribute: the switch's configuration (igmp_mld_snooping)
  for (const k of ['igmp-snooping', 'unknown-mc']) assert.throws(() => Pm.paramDef(k), /unknown simulation parameter/);
  // a hypervisor's VM restart time, a virtual switch's failover detection, a container engine's start time: per service object
  for (const [k, svc] of [['vm-restart', 'hypervisor'], ['failover-detect', 'vswitch'], ['container-start', 'container_engine']]) assert.deepEqual([lv(k), Pm.paramDef(k).svc], ['service', svc], k);
  for (const k of ['vrrp-advert', 'ike-lifetime', 'child-lifetime', 'rekey-margin', 'dpd-interval', 'dpd-retries', 'mc-tunnel', 'lb-hc-interval', 'lb-hc-timeout', 'lb-hc-fall', 'lb-persistence', 'lb-algorithm', 'service-response']) assert.equal(lv(k), 'relation', k);
  // a device-wide default only where real devices have one
  const dd = Pm.PARAMS.filter((p) => p.level && p.level !== 'device' && p.devDefault).map((p) => p.key).sort();
  assert.deepEqual(dd, ['child-lifetime', 'dhcp-offer-delay', 'dhcp-ping-check', 'dpd-interval', 'dpd-retries', 'ike-lifetime', 'mc-tunnel', 'rekey-margin', 'service-response']);
  // where each kind of object's attributes apply
  const sw = { id: 's', type: 'switch', caps: Cap.capabilities({ type: 'switch' }), ip: false, routes: false, aggregate: true, ipsec: false, snmpManager: false, hypervisor: false };
  const keys = (x) => Pm.deviceParams(x).map((p) => p.key);
  for (const k of ['los-detect', 'link-up-delay', 'stp-edge', 'stp-bpdu-guard', 'stp-link-type', 'storm-bc', 'storm-mc', 'lacp-rate', 'lacp-mode']) assert.ok(keys({ ...sw, port: true }).includes(k), k);
  assert.ok(!keys({ ...sw, port: true }).includes('dhcp-retries') && keys({ ...sw, ip: true, dhcpClient: true }).includes('dhcp-retries'), 'a DHCP client’s only with one');
  assert.ok(!keys({ ...sw, aggregate: false }).includes('lacp-rate'));
  const r = { id: 'r', type: 'router', caps: Cap.capabilities({ type: 'router' }), ip: true, routes: true, aggregate: false, ipsec: false, snmpManager: false, hypervisor: false };
  const rk = keys({ ...r, port: true });
  assert.ok(['arp-timeout', 'igmp-querier', 'pim-dr-priority', 'directed-broadcast', 'link-up-delay'].every((k) => rk.includes(k)) && !rk.includes('stp-edge'));
  assert.deepEqual(Pm.relationParams({ base: 'ipsec', lbService: false, serverService: false }).map((p) => p.key), ['ike-lifetime', 'child-lifetime', 'rekey-margin', 'dpd-interval', 'dpd-retries', 'mc-tunnel']);
  assert.deepEqual(Pm.relationParams({ base: 'vrrp', lbService: false, serverService: false }).map((p) => p.key), ['vrrp-advert']);
});

test('the order of precedence: configured → object → device → simulation → default; "Inherited: device" for an object', () => {
  const ps = new Pm.SimParams({ 'ike-lifetime': 7200000 }, new Map([['r1', { type: 'router', values: new Map([['ike-lifetime', 3600000]]) }]]));
  ps.setObject(Pm.relRef('t1'), 'r1', new Map([['ike-lifetime', 600000]]));
  const at = (rel) => ps.get('ike-lifetime', 'r1', null, Pm.relRef(rel));
  assert.deepEqual([at('t1').value, at('t1').source, at('t1').where], [600000, 'object', 'relation t1']);
  assert.deepEqual([at('t2').value, at('t2').source], [3600000, 'device'], 'another relation: the device’s default');
  assert.deepEqual([ps.get('ike-lifetime', 'r2', null, Pm.relRef('t1x')).value, ps.get('ike-lifetime', 'r2').source], [7200000, 'simulation']);
  assert.equal(ps.get('ike-lifetime', 'r1', { value: 1000, where: 'x' }, Pm.relRef('t1')).source, 'configured');
  assert.equal(Pm.resolvedText(at('t1')), '10 min (set on relation t1)');
  assert.deepEqual([ps.inheritedAt('ike-lifetime', 'r1').value, ps.inheritedAt('ike-lifetime', 'r1').source], [3600000, 'device']);
  // an object attribute without a device-wide default: the device's value is not consulted
  const q = new Pm.SimParams({}, new Map([['s', { type: 'switch', values: new Map([['fast-leave', 'on']]) }]]));
  assert.equal(q.get('fast-leave', 's', null, Pm.vlanRef(5)).source, 'default');
  // a device's attribute holds at each of its interfaces; a setting of one port wins there only
  q.setDevice('s', 'switch', new Map([['stp-edge', 'on']]));
  q.setConfigured(new Map([[Pm.ifaceRef('s', 'p1'), new Map([['stp-edge', { value: 'off', where: 's:p1' }]])]]));
  const e = (i) => q.get('stp-edge', 's', null, Pm.ifaceRef('s', i));
  assert.deepEqual([[e('p1').value, e('p1').source], [e('p2').value, e('p2').source]], [['off', 'configured'], ['on', 'device']]);
  // a VLAN: the untagged frames are VLAN 1
  assert.equal(Pm.vlanRef(0), 'vlan:1');
  q.setObject(Pm.vlanRef(10), undefined, new Map([['fast-leave', 'on']]));
  assert.equal(q.str('fast-leave', 's', Pm.vlanRef(10)), 'on');
  assert.equal(q.str('fast-leave', 's', Pm.vlanRef(20)), 'off');
});

const SW = (x = {}) => `netatlas: 1
title: l2
devices:
  - {id: sw1, type: switch, interfaces: [${x.p1 || 'p1'}, p2, p3]${x.sw1 || ''}}
  - {id: sw2, type: switch, interfaces: [${x.q1 || 'p1'}, p2, p3]${x.sw2 || ''}}
  - {id: h1, type: server, interfaces: [{id: eth0, ip: 10.0.0.1/24}]}
  - {id: h2, type: server, interfaces: [{id: eth0, ip: 10.0.0.2/24}]}
links:
  - {id: a, a: "sw1:p1", b: "sw2:p1"}
  - {id: b, a: "sw1:p2", b: "sw2:p2"}
  - {id: c, a: "sw1:p3", b: "h1:eth0"}
  - {id: d, a: "sw2:p3", b: "h2:eth0"}
${x.more || ''}`;

test('wrong level: a VLAN attribute on a device or without a VLAN, one that does not apply: errors that say where it belongs, never moved; an interface’s block is ignored with a warning', () => {
  assert.deepEqual(errs(SW({ sw1: ', simulation: {stp_mode: rstp, bridge_priority: 4096, stp_edge: on}' })), []);
  // an interface's block, a port's or a logical interface's: no error, one warning at the key, no effect
  const old = V.loadModel(l2(SW({ p1: '{id: p1, simulation: {stp_edge: on, stp_cost: 4, nonsense: 1}}', sw1: ', logical_interfaces: [{id: Vlan1, type: virtual, vlan: 1, ip: 10.0.0.9/24, simulation: {arp_timeout: 60}}]' })));
  assert.deepEqual(old.errors.map((e) => e.message), []);
  const gone = old.warnings.filter((w) => w.code === 'removed-key');
  assert.deepEqual(gone.map((w) => w.path), ['devices.sw1.interfaces[0].simulation', 'devices.sw1.logical_interfaces[0].simulation']);
  assert.match(gone[0].message, /^"simulation" is no longer used and is ignored: delete it \(the simulation attributes are the whole device's: write them in its own "simulation:"/);
  assert.equal(old.model.index.interfaces.get('sw1:p1').simulation, undefined);
  assert.match(errs(SW({ sw1: ', simulation: {stp_cost: 4}' })).join('|'), /unknown simulation attribute "stp_cost": a port’s path cost is its device setting l2\.stp_cost/);
  assert.match(gone[0].message, /l2\.stp_cost, l2\.stp_port_priority and l2\.root_guard/, 'the old block’s warning names the settings');
  assert.match(errs(SW({ sw1: ', simulation: {fast_leave: on}' })).join('|'), /"fast_leave" \(fast leave\) is set per VLAN: in the simulation: of the network with that VLAN, not for the whole device/);
  assert.match(errs(SW({ more: 'networks:\n  - {id: n, cidr: 10.0.0.0/24, simulation: {fast_leave: on}}\n' })).join('|'), /network "n" has simulation attributes of a VLAN but no VLAN: give it its "vlan:"/);
  assert.deepEqual(errs(SW({ more: 'networks:\n  - {id: n, cidr: 10.0.0.0/24, vlan: 1, simulation: {fast_leave: on}}\n' })), []);
  // the removed attributes say where snooping is configured now
  assert.match(errs(SW({ more: 'networks:\n  - {id: n, cidr: 10.0.0.0/24, vlan: 1, simulation: {igmp_snooping: off}}\n' })).join('|'), /unknown simulation attribute "igmp_snooping": IGMP \/ MLD snooping is the switch’s own configuration — igmp_mld_snooping on each switch, enabled or disabled per VLAN/);
  assert.match(errs(SW({ sw1: ', simulation: {igmp_snooping: off}' })).join('|'), /unknown simulation attribute "igmp_snooping": IGMP \/ MLD snooping is the switch’s own configuration/);
  assert.match(errs(SW({ more: 'networks:\n  - {id: n, cidr: 10.0.0.0/24, vlan: 1, simulation: {unknown_multicast: drop}}\n' })).join('|'), /unknown simulation attribute "unknown_multicast": with IGMP \/ MLD snooping enabled a group without members goes to the multicast router ports only/);
  // on an object it does not apply to
  assert.match(errs(SW().replace('{id: eth0, ip: 10.0.0.1/24}]}', '{id: eth0, ip: 10.0.0.1/24}], simulation: {stp_edge: on}}')).join('|'), /"stp_edge" \(edge port \(portfast\)\) does not apply to "h1", a Server/);
  assert.match(errs(SW({ more: 'relations:\n  - {id: x, protocol: ssh, endpoints: [h1, h2], simulation: {ike_lifetime: 1h}}\n' })).join('|'), /"ike_lifetime" \(ike sa lifetime\) does not apply to relation "x"/);
  assert.match(errs(SW({ more: 'relations:\n  - {id: x, protocol: ssh, endpoints: [h1, h2], simulation: {stp_edge: on}}\n' })).join('|'), /"stp_edge" \(edge port \(portfast\)\) is set per device: in the device’s simulation:, not on a relation/);
});

test('spanning tree: bridge priority elects the root, a port’s cost (by its speed) picks the root port, root guard blocks a port with a better root behind it', () => {
  // without settings: sw1 or sw2 by MAC; with bridge priority 4096 sw2 is the root
  const s = sim(SW({ sw2: ', simulation: {bridge_priority: 4096}' }));
  s.runTo(2500);
  assert.equal(s.engine.tree(1).root, 'sw2');
  // sw1's root port: p1 (lower port id) unless p2 is cheaper
  assert.deepEqual(Array.from(s.engine.tree(1).rootPorts), ['sw1|p1']);
  assert.deepEqual(Array.from(s.engine.tree(1).blocked), ['sw1|p2']);
  const c = sim(SW({ sw2: ', simulation: {bridge_priority: 4096}' }).replace('b: "sw2:p1"}', 'b: "sw2:p1", speed: 100M}'));
  c.runTo(2500);
  assert.deepEqual(Array.from(c.engine.tree(1).rootPorts), ['sw1|p2'], 'the cheaper path');
  assert.deepEqual(Array.from(c.engine.tree(1).blocked), ['sw1|p1']);
  // root guard on sw1's ports towards the better root: they are blocked (root-inconsistent), sw1 stays its own root
  const RG = '{id: p1, settings: {l2: {root_guard: true}}}';
  const g = sim(SW({ sw2: ', simulation: {bridge_priority: 4096}', p1: RG }).replace(`[${RG}, p2, p3]`, `[${RG}, ${RG.replace('p1', 'p2')}, p3]`));
  g.runTo(2500);
  const t = g.engine.tree(1);
  assert.ok(t.inconsistent.has('sw1|p1') && t.inconsistent.has('sw1|p2') && t.blocked.has('sw1|p1') && t.blocked.has('sw1|p2'), JSON.stringify([...t.blocked]));
  assert.ok(ev(g, (e) => e.what === 'Root guard' && /sw1:p1 is root-inconsistent .*root guard blocks the port/.test(e.detail)).length === 1);
});

test('PVST and MSTP: a priority per VLAN gives each VLAN its own root; RSTP keeps the bridge priority for every VLAN', () => {
  const Y = (mode) => `netatlas: 1
title: pvst
devices:
  - {id: sw1, type: switch, interfaces: [{id: p1, vlans: [10, 20]}, {id: p2, vlans: [10, 20]}], simulation: {stp_mode: ${mode}, bridge_priority_vlans: "10=4096"}}
  - {id: sw2, type: switch, interfaces: [{id: p1, vlans: [10, 20]}, {id: p2, vlans: [10, 20]}], simulation: {stp_mode: ${mode}, bridge_priority_vlans: "20=4096"}}
links:
  - {id: a, a: "sw1:p1", b: "sw2:p1"}
  - {id: b, a: "sw1:p2", b: "sw2:p2"}
`;
  const p = sim(Y('pvst'));
  p.runTo(2500);
  assert.deepEqual([p.engine.tree(10).root, p.engine.tree(20).root], ['sw1', 'sw2']);
  const r = sim(Y('rstp'));
  r.runTo(2500);
  assert.equal(r.engine.tree(10).root, r.engine.tree(20).root, 'one priority for all VLANs');
});

test('an edge port forwards at once with STP; a host port without it listens and learns for 2 × forward delay; BPDU guard err-disables a port that hears a bridge', () => {
  const stp = (p3) => SW({ sw1: ', simulation: {stp_mode: stp}', sw2: ', simulation: {stp_mode: stp}' }).replace('{id: sw1, type: switch, interfaces: [p1, p2, p3]', `{id: sw1, type: switch, interfaces: [p1, p2, ${p3}]`);
  const plain = sim(stp('p3'));
  plain.runTo(2500);
  assert.ok(ev(plain, (e) => e.what === 'Listening' && /sw1:p3 \(to h1\) listens and learns for 2 × forward delay 15 s \(STP; edge port Off \(default\)\): it forwards at t = 32/.test(e.detail)).length === 1);
  assert.equal(plain.engine.blocked('sw1', 'p3', 1), true);
  plain.runTo(33000);
  assert.equal(plain.engine.blocked('sw1', 'p3', 1), false);
  const edge = sim(stp('{id: p3, settings: {l2: {portfast: true}}}'));
  edge.runTo(2500);
  assert.equal(edge.engine.blocked('sw1', 'p3', 1), false, 'forwarding at once');
  assert.ok(!ev(edge, (e) => e.what === 'Listening' && e.device === 'sw1' && /sw1:p3/.test(e.detail)).length);
  // the device's attribute (PortFast default) applies to its ports
  const all = sim(stp('p3').replace('simulation: {stp_mode: stp}}', 'simulation: {stp_mode: stp, stp_edge: on}}'));
  all.runTo(2500);
  assert.equal(all.engine.blocked('sw1', 'p3', 1), false);
  // BPDU guard on a port that hears a bridge: err-disabled (shut) until no shut
  const guard = sim(SW({ p1: '{id: p1, settings: {l2: {bpdu_guard: true}}}' }));
  guard.runTo(3000);
  assert.ok(ev(guard, (e) => e.what === 'BPDU guard' && /BPDU guard on sw1:p1 \(On \(configured on sw1:p1 \(l2\.bpdu_guard, [^)]*\)\)\): a BPDU from sw2:p1, a bridge where a host was expected; the port is err-disabled/.test(e.detail)).length === 1);
  assert.ok(guard.engine.shutPorts.has('sw1|p1'));
  guard.engine.noShut('sw1', 'p1');
  assert.ok(!guard.engine.shutPorts.has('sw1|p1'));
  // on a host port it does nothing
  const quiet = sim(SW().replace('{id: sw1, type: switch, interfaces: [p1, p2, p3]', '{id: sw1, type: switch, interfaces: [p1, p2, {id: p3, settings: {l2: {bpdu_guard: true}}}]'));
  quiet.runTo(3000);
  assert.ok(!quiet.engine.shutPorts.has('sw1|p3'));
  // the device's attribute: every port that hears a bridge, no host port
  const every = sim(SW({ sw1: ', simulation: {stp_bpdu_guard: on}' }));
  every.runTo(3000);
  assert.deepEqual(['p1', 'p2', 'p3'].map((p) => every.engine.shutPorts.has('sw1|' + p)), [true, true, false]);
});

test('a shared link waits like STP even with RSTP; the link-up delay is the slower end’s', () => {
  const sh = sim(SW({ sw2: ', simulation: {stp_link_type: shared}' }));
  sh.runTo(2500);
  // a port opened on the shared link waits 2 × forward delay
  sh.fail('link:a');
  sh.runTo(sh.now + 200);
  const tc = ev(sh, (e) => e.what === 'Topology change' && e.t > 2500).map((e) => e.detail).join(' | ');
  void tc;
  sh.restore('link:a');
  sh.runTo(sh.now + 3000);
  const waits = ev(sh, (e) => e.what === 'Topology change' && /on a shared link: listening and learning, 2 × forward delay 15 s/.test(e.detail));
  assert.ok(waits.length >= 1, ev(sh, (e) => e.what === 'Topology change').map((e) => e.detail).join('\n'));
  // the link-up delay: the slower of the cable's two ends (sw1's cables wait, sw2's to its host does not)
  const slow = sim(SW({ sw1: ', simulation: {link_up_delay: 5}' }));
  slow.runTo(4000);
  assert.ok(!slow.engine.linkUp('a') && !slow.engine.linkUp('b') && slow.engine.linkUp('d'));
  slow.runTo(5500);
  assert.ok(slow.engine.linkUp('a'));
});

test('the Edit tab: a network’s and a relation’s attribute is written in its simulation: block', () => {
  // a network's (VLAN) and a relation's
  const n = D.ModelDoc.fromText(l2(SW({ more: 'networks:\n  - {id: n, cidr: 10.0.0.0/24, vlan: 1}\nrelations:\n  - {id: v, protocol: vrrp, endpoints: [h1, h2]}\n' })), 't.yaml', 'file').doc;
  n.setSimAttrAt(['networks', 0], 'fast_leave', 'on');
  n.setSimAttrAt(['relations', 0], 'vrrp_advert', '3');
  assert.equal(n.result.model.networks[0].simulation.get('fast-leave'), 'on');
  assert.equal(n.result.model.relations[0].simulation.get('vrrp-advert'), 3000);
  assert.deepEqual(n.result.errors, []);
});
