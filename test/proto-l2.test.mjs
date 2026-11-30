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

test('STP: BPDUs and the status show the configured bridge priority, not always 32768 (IEEE 802.1Q-2022 §13.26.2: priority and MAC)', () => {
  const s = sim(STP);
  s.runTo(10000);
  const bpdu = s.events().filter((e) => e.what === 'BPDU' && e.device === 'b');
  assert.ok(bpdu.length > 0);
  assert.match(bpdu[0].detail, /root 4096\.[0-9a-f:]{17}, bridge 32768\./);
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
