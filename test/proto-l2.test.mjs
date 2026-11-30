// Layer-2 protocol conformance (REV-PROTO-bugfix): spanning tree bridge
// identifiers, ARP / NDP / IGMP details.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { load, model } from './helpers.mjs';

const S = load('analysis/sim/simulation.js');
const sim = (text, opts) => new S.Simulation(model(text), opts);

const STP = `netatlas: 1
title: stp-id
devices:
  - {id: a, type: switch, simulation: {bridge_priority: 4096}, interfaces: [{id: p1, vlans: 1}]}
  - {id: b, type: switch, interfaces: [{id: p1, vlans: 1}]}
links:
  - {id: l1, a: "a:p1", b: "b:p1"}
relations:
  - {id: stp1, protocol: stp, endpoints: [a, b]}
`;

test('STP: BPDUs and the status show the configured bridge priority, not always 32768 (IEEE 802.1Q-2022 clause 13.2: priority and MAC)', () => {
  const s = sim(STP);
  s.runTo(10000);
  const a = s.events().filter((e) => e.what === 'BPDU' && e.device === 'a')[0];
  assert.match(a.detail, /root 4096\.[0-9a-f:]{17}, bridge 4096\./);
  const row = s.status().find((r) => r.protocol === 'stp' && r.device === 'a');
  assert.equal(row.state, 'Root bridge');
  assert.match(row.detail, /^bridge 4096\./);
});

test('STP: equal costs and priorities between two bridges: the lower port number wins ("p2" before "p10"), as on a switch — not the text order', () => {
  const s = sim(`netatlas: 1
title: t
devices:
  - {id: a, type: switch, simulation: {bridge_priority: 4096}, interfaces: [{id: p2, vlans: 1}, {id: p10, vlans: 1}]}
  - {id: b, type: switch, interfaces: [{id: p2, vlans: 1}, {id: p10, vlans: 1}]}
links:
  - {id: l1, a: "a:p2", b: "b:p2"}
  - {id: l2, a: "a:p10", b: "b:p10"}
`);
  s.runTo(5000);
  const t = s.engine.tree(1);
  assert.deepEqual(Array.from(t.rootPorts), ['b|p2']);
  assert.deepEqual(Array.from(t.blocked), ['b|p10']);
});

const MC = (rob) => `netatlas: 1
title: mc
devices:
  - {id: r, type: router, protocols: {pim: {}}, interfaces: [{id: e0, ip: 10.5.0.1/24}], simulation: {igmp_robustness: ${rob}}}
  - {id: h, type: endpoint, interfaces: [{id: eth0, ip: 10.5.0.11/24}]}
links:
  - {id: l, a: "r:e0", b: "h:eth0"}
`;

test('IGMPv3: a join is reported and retransmitted [Robustness Variable] − 1 times, the variable being the querier\'s QRV (RFC 9776 §5.1)', () => {
  for (const [rob, total] of [[2, 2], [3, 3], [1, 1]]) {
    const s = sim(MC(rob));
    s.runTo(20000);
    s.joinGroup('h', 'eth0', '239.2.2.2', []);
    s.runTo(40000);
    const rep = s.events().filter((e) => e.device === 'h' && e.what === 'Report' && /joins \(unsolicited/.test(e.detail));
    assert.equal(rep.length, total, `robustness ${rob}: ${rep.map((e) => e.t).join(', ')}`);
  }
});

test('LLDP: the TTL is msgTxInterval × msgTxHold + 1 = 121 s, and a new neighbour starts the fast transmission (4 LLDPDUs a second apart; IEEE 802.1AB-2016 §9.2.5)', () => {
  const s = sim(`netatlas: 1
title: lldp
devices:
  - {id: a, type: switch, interfaces: [{id: p1, vlans: 1}]}
  - {id: b, type: switch, interfaces: [{id: p1, vlans: 1}]}
links:
  - {id: l1, a: "a:p1", b: "b:p1"}
relations:
  - {id: lldp1, protocol: lldp, endpoints: [a, b]}
`);
  s.runTo(20000);
  const sent = s.events().filter((e) => e.device === 'a' && e.what === 'LLDPDU' && /TTL/.test(e.detail));
  assert.match(sent[0].detail, /TTL 121 s/);
  // the first at link-up, then four more within 5 s of the neighbour being known, then one every 30 s
  const within = sent.filter((e) => e.t < 10000).length;
  assert.ok(within >= 5, `LLDPDUs of a in the first 10 s: ${within}`);
  assert.ok(sent.filter((e) => e.t >= 10000).length === 0, 'then quiet until the 30 s interval');
});

test('STP: only designated ports send BPDUs: the root bridge does, the other bridge\'s root port does not (802.1Q-2022 clause 13)', () => {
  const s = sim(STP);
  s.runTo(10000);
  assert.ok(s.events().filter((e) => e.what === 'BPDU' && e.device === 'a').length > 0);
  assert.equal(s.events().filter((e) => e.what === 'BPDU' && e.device === 'b').length, 0);
});

const RING = `netatlas: 1
title: tri
devices:
  - {id: a, type: switch, simulation: {bridge_priority: 4096}, interfaces: [{id: p1, vlans: 1}, {id: p2, vlans: 1}]}
  - {id: b, type: switch, interfaces: [{id: p1, vlans: 1}, {id: p2, vlans: 1}, {id: p3, vlans: 1}]}
  - {id: c, type: switch, interfaces: [{id: p1, vlans: 1}, {id: p2, vlans: 1}]}
  - {id: h, type: endpoint, interfaces: [{id: eth0, ip: 10.0.0.9/24}]}
links:
  - {id: ab, a: "a:p1", b: "b:p1"}
  - {id: ac, a: "a:p2", b: "c:p1"}
  - {id: bc, a: "b:p2", b: "c:p2"}
  - {id: hb, a: "h:eth0", b: "b:p3"}
`;

test('RSTP: a topology change (a port starts forwarding) flushes the VLAN\'s MAC entries on non-edge ports only; the host port\'s entry stays (802.1Q-2022 clause 13)', () => {
  const s = sim(RING);
  s.runTo(20000);
  const dyn = (dev) => s.macTable(dev).filter((r) => r.type === 'dynamic').map((r) => r.port);
  assert.ok(dyn('b').includes('p3'), `b learned the host on its edge port: ${dyn('b')}`);
  assert.ok(dyn('c').length > 0, 'c learned it too, on a bridge port');
  s.fail('link:ab');
  s.runTo(s.now + 1000);
  assert.ok(dyn('b').includes('p3'), 'the entry on the edge port stays');
  assert.equal(dyn('c').length, 0, 'the entries on non-edge ports are flushed');
});

test('RSTP: a link that fails without an alternate port to open signals no topology change and flushes nothing', () => {
  const s = sim(RING.replace(/  - \{id: bc[^\n]*\n/, ''));
  s.runTo(20000);
  const before = s.macTable('c').filter((r) => r.type === 'dynamic').length;
  assert.ok(before > 0);
  s.fail('link:ab');
  s.runTo(s.now + 1000);
  assert.ok(!s.events().some((e) => e.what === 'Topology change' && /flushed/.test(e.detail)));
});

test('NDP: a host without a router keeps sending Router Solicitations with exponential back-off, about 4 s, 8 s, 16 s … (RFC 7559), and takes an advertisement that comes later', () => {
  const s = sim(`netatlas: 1
title: rs
devices:
  - {id: h, type: endpoint, interfaces: [{id: eth0, ipv6: slaac}]}
  - {id: sw, type: switch, interfaces: [{id: p1, vlans: 1}]}
links:
  - {id: l, a: "h:eth0", b: "sw:p1"}
`);
  s.runTo(600000);
  const rs = s.events().filter((e) => e.device === 'h' && e.what === 'Router Solicitation').map((e) => e.t);
  assert.ok(rs.length >= 7 && rs.length <= 9, `solicitations in 10 min: ${rs.map((t) => Math.round(t / 1000)).join(' ')}`);
  const gaps = rs.slice(1).map((t, i) => (t - rs[i]) / 1000);
  assert.ok(gaps[0] > 3.5 && gaps[0] < 4.5, `first gap ${gaps[0]}`);
  for (let i = 1; i < gaps.length; i++) assert.ok(gaps[i] / gaps[i - 1] > 1.7 && gaps[i] / gaps[i - 1] < 2.3, `gap ${i}: ${gaps.join(' ')}`);
});

test('ARP: an address claimed by another hardware address is a conflict — said once, defended with an announcement (RFC 5227 §2.1.1, §2.4)', () => {
  const s = sim(`netatlas: 1
title: dup
devices:
  - {id: h1, type: endpoint, interfaces: [{id: eth0, ip: 10.0.0.5/24}]}
  - {id: h2, type: endpoint, interfaces: [{id: eth0, ip: 10.0.0.5/24}]}
  - {id: sw, type: switch, interfaces: [{id: p1, vlans: 1}, {id: p2, vlans: 1}]}
links:
  - {id: l1, a: "h1:eth0", b: "sw:p1"}
  - {id: l2, a: "h2:eth0", b: "sw:p2"}
`);
  s.runTo(30000);
  const c = s.events().filter((e) => e.what === 'address conflict');
  assert.deepEqual(c.map((e) => e.device).sort(), ['h1', 'h2'], 'each says so once');
  assert.match(c[0].detail, /10\.0\.0\.5 is also claimed by .* duplicate IPv4 address/);
  const defend = s.events().filter((e) => e.what === 'Gratuitous ARP' && /defending/.test(e.detail));
  assert.equal(defend.length, 2);
});
