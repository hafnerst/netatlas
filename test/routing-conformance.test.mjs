// The routing protocols against their current standards (TASK PROTO): what
// the static route computation (analysis/routing.ts) and the simulation
// (analysis/sim/proto-routing.ts) decide about the same protocol fact, and
// the route choice as real routers make it. Each test names the rule.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { load, validate } from './helpers.mjs';

const R = load('analysis/routing.js');
const S = load('analysis/sim/simulation.js');
const { parseAddress } = load('model/ip.js');

const pfx = (n) => `${[...n.bytes].join('.')}/${n.prefix}`;
const model = (text) => {
  const r = validate.loadModel(text);
  assert.deepEqual(r.errors.map((e) => e.message), []);
  return r.model;
};
const learned = (m, dev) => R.dynamicEntries(m, dev, '').map((e) => pfx(e.net)).sort();
const states = (s) => [...s.protocols.sessions.values()].map((x) => `${x.dev} ${x.state}`).sort();

/** r1 — r2 over one link, each with a LAN; `p1`, `p2` the devices' protocols, `attrs` the relation's. */
const PAIR = ({ p1, p2, proto, attrs = '' }) => `netatlas: 1
devices:
  - {id: r1, type: router, router_id: 1.1.1.1, interfaces: [{id: a, ip: 10.0.12.1/30}, {id: lan, ip: 10.1.0.1/24}], protocols: {${p1}}}
  - {id: r2, type: router, router_id: 2.2.2.2, interfaces: [{id: a, ip: 10.0.12.2/30}, {id: lan, ip: 10.2.0.1/24}], protocols: {${p2}}}
links:
  - {id: l12, a: "r1:a", b: "r2:a"}
relations:
  - {id: x12, protocol: ${proto}, endpoints: ["r1:a", "r2:a"], attrs: {${attrs}}}
`;

test('an adjacency the protocol refuses gives no routes in the static analysis either, with the reason (RFC 2328 §10.5, ISO 10589 §8.4, RFC 7868 §5.3.1, RFC 4271 §6.2)', () => {
  const cases = [
    ['OSPF area', PAIR({ p1: 'ospf: {}', p2: 'ospf: {}', proto: 'ospf', attrs: 'area: {r1: 0, r2: 1}' }), /OSPF area 0 on r1, 1 on r2/],
    ['OSPF hello', PAIR({ p1: 'ospf: {}', p2: 'ospf: {}', proto: 'ospf', attrs: 'hello: {r1: 10, r2: 5}' }), /OSPF hello interval 10 s on r1, 5 s on r2/],
    ['OSPF dead', PAIR({ p1: 'ospf: {}', p2: 'ospf: {}', proto: 'ospf', attrs: 'dead: {r1: 40, r2: 30}' }), /OSPF dead interval 40 s on r1, 30 s on r2/],
    ['IS-IS level 1 across areas', PAIR({ p1: 'isis: {net: 49.0001.0000.0000.0001.00, level: level-1}', p2: 'isis: {net: 49.0002.0000.0000.0002.00, level: level-1}', proto: 'isis' }), /level 1 only, and area 49\.000[12] there/],
    ['EIGRP AS', PAIR({ p1: 'eigrp: {asn: 10}', p2: 'eigrp: {asn: 20}', proto: 'eigrp' }), /EIGRP AS 10 on r1, AS 20 on r2/],
    ['BGP peer AS', PAIR({ p1: 'bgp: {asn: 1}', p2: 'bgp: {asn: 2}', proto: 'ebgp', attrs: 'peer-as: {r1: 5}' }), /r1 expects r2 in AS 5, but its OPEN says AS 2/],
  ];
  for (const [name, text, why] of cases) {
    const m = model(text);
    assert.deepEqual(learned(m, 'r1'), [], name);
    assert.deepEqual(learned(m, 'r2'), [], name);
    const miss = R.routingAdjacencies(m).missing;
    assert.ok(miss.some((x) => why.test(x.detail)), `${name}: ${JSON.stringify(miss)}`);
    assert.equal(R.lookup(m, 'r1', '', parseAddress('10.2.0.5')).kind, 'none', name);
  }
  // the same values on both ends (written differently): the adjacency forms
  const ok = model(PAIR({ p1: 'ospf: {}', p2: 'ospf: {}', proto: 'ospf', attrs: 'area: {r1: 0, r2: 0.0.0.0}, hello: {r1: 10, r2: 10s}' }));
  assert.deepEqual(learned(ok, 'r1'), ['10.2.0.0/24']);
  const eq = model(PAIR({ p1: 'eigrp: {asn: 10}', p2: 'eigrp: {asn: 10}', proto: 'eigrp' }));
  assert.deepEqual(learned(eq, 'r1'), ['10.2.0.0/24']);
});

test('EIGRP: a Hello of another AS is discarded — no neighbour in the simulation (RFC 7868 §5.3.1)', () => {
  const s = new S.Simulation(model(PAIR({ p1: 'eigrp: {asn: 10}', p2: 'eigrp: {asn: 20}', proto: 'eigrp' })));
  s.runTo(30000);
  assert.deepEqual(states(s), ['r1 Down', 'r2 Down']);
  assert.ok(s.events().some((e) => e.kind === 'drop' && e.protocol === 'eigrp' && /discards r2's Hello: AS 20 in its Hello, AS 10 here/.test(e.detail)));
  assert.equal(s.routeLookup('r1', '10.2.0.5').kind, 'none');
  // the same AS: neighbours, and the Hello says its AS
  const t = new S.Simulation(model(PAIR({ p1: 'eigrp: {asn: 10}', p2: 'eigrp: {asn: 10}', proto: 'eigrp' })));
  t.runTo(30000);
  assert.deepEqual(states(t), ['r1 Up', 'r2 Up']);
  assert.ok(t.events().some((e) => e.kind === 'message' && e.protocol === 'eigrp' && e.what === 'Hello' && /AS 10, hold/.test(e.detail)));
});

/** r1 (AS 1) with eBGP to r2 (AS 2) and r3 (AS 3), both of which peer with r4 (AS 4), which has the LAN 10.4.0.0/24. */
const DIAMOND = (x = {}) => `netatlas: 1
devices:
  - {id: r1, type: router, interfaces: [{id: a, ip: 10.0.12.1/30}, {id: b, ip: 10.0.13.1/30}], protocols: {bgp: {asn: 1}}}
  - {id: r2, type: router, router_id: ${x.r2 || '2.2.2.2'}, interfaces: [{id: a, ip: 10.0.12.2/30}, {id: b, ip: 10.0.24.1/30}], protocols: {bgp: {asn: 2}}}
  - {id: r3, type: router, router_id: ${x.r3 || '3.3.3.3'}, interfaces: [{id: a, ip: 10.0.13.2/30}, {id: b, ip: 10.0.34.1/30}], protocols: {bgp: {asn: ${x.as3 || 3}}}}
  - {id: r4, type: router, interfaces: [{id: a, ip: 10.0.24.2/30}, {id: b, ip: 10.0.34.2/30}, {id: lan, ip: 10.4.0.1/24}], protocols: {bgp: {asn: 4}}}
links:
  - {id: l12, a: "r1:a", b: "r2:a"}
  - {id: l13, a: "r1:b", b: "r3:a"}
  - {id: l24, a: "r2:b", b: "r4:a"}
  - {id: l34, a: "r3:b", b: "r4:b"}
relations:
  - {id: b12, protocol: ebgp, endpoints: ["r1:a", "r2:a"]${x.b12 || ''}}
  - {id: b13, protocol: ebgp, endpoints: ["r1:b", "r3:a"]}
  - {id: b24, protocol: ebgp, endpoints: ["r2:b", "r4:a"]}
  - {id: b34, protocol: ebgp, endpoints: ["r3:b", "r4:b"]}
`;
const bgpTo = (m, dev, p) => R.dynamicEntries(m, dev, '').filter((e) => pfx(e.net) === p).map((e) => `${e.peer} [${e.asPath.join(' ')}]`);

test('BGP picks one best path (RFC 4271 §9.1.2.2): no multipath between equal paths, the lower BGP Identifier of the peer wins, each path with its own AS path', () => {
  const m = model(DIAMOND());
  // two paths of equal local preference and AS-path length: r2's (identifier 2.2.2.2) wins over r3's (3.3.3.3)
  assert.deepEqual(bgpTo(m, 'r1', '10.4.0.0/24'), ['r2 [2 4]']);
  const d = R.lookup(m, 'r1', '', parseAddress('10.4.0.5'));
  assert.deepEqual(d.hops.map((h) => h.iface), ['a']);
  // the identifiers the other way round: r3's path
  assert.deepEqual(bgpTo(model(DIAMOND({ r2: '9.9.9.9' })), 'r1', '10.4.0.0/24'), ['r3 [3 4]']);
  // the shorter AS path still wins first, whatever the identifiers (prepending on r2's export makes r2's longer)
  const pre = model(DIAMOND({ r2: '1.0.0.1' }).replace('protocols: {bgp: {asn: 2}}', 'protocols: {bgp: {asn: 2, export: [{action: permit, prefix: 10.4.0.0/24, prepend: 2}, {action: permit}]}}'));
  assert.deepEqual(bgpTo(pre, 'r1', '10.4.0.0/24'), ['r3 [3 4]']);
});

test('BGP: a route from an eBGP peer is preferred over one from an iBGP peer before any cost or identifier (RFC 4271 §9.1.2.2 d)', () => {
  // r3 in r1's AS: r1 hears 10.4/24 from r2 (eBGP, AS path 2 4) and from r3 (iBGP, AS path 4) — the AS path decides first: r3's
  const m = model(DIAMOND({ as3: 1 }).replace('{id: b13, protocol: ebgp', '{id: b13, protocol: ibgp'));
  assert.deepEqual(bgpTo(m, 'r1', '10.4.0.0/24'), ['r3 [4]']);
  // equal AS paths (r4 prepends towards r3): eBGP r2 beats iBGP r3 although r3's identifier is lower
  const e = model(DIAMOND({ as3: 1, r2: '9.9.9.9', r3: '1.0.0.9' }).replace('{id: b13, protocol: ebgp', '{id: b13, protocol: ibgp').replace('protocols: {bgp: {asn: 4}}', 'protocols: {bgp: {asn: 4, export: [{action: permit, prefix: 10.4.0.0/24, peer: r3, prepend: 1}, {action: permit}]}}'));
  assert.deepEqual(bgpTo(e, 'r1', '10.4.0.0/24'), ['r2 [2 4]']);
});

test('EIGRP: a route redistributed into EIGRP is external — distance 170, not 90 (Cisco D EX)', () => {
  const m = model(PAIR({ p1: 'eigrp: {asn: 10}', p2: 'eigrp: {asn: 10, redistribute: [static]}', proto: 'eigrp' }).replace("interfaces: [{id: a, ip: 10.0.12.2/30}, {id: lan, ip: 10.2.0.1/24}]", "interfaces: [{id: a, ip: 10.0.12.2/30}, {id: lan, ip: 10.2.0.1/24}], routes: [{prefix: 192.168.9.0/24, via: 10.2.0.9}]"));
  const e = R.dynamicEntries(m, 'r1', '');
  assert.deepEqual(e.map((x) => `${pfx(x.net)} ${x.distance}`).sort(), ['10.2.0.0/24 90', '192.168.9.0/24 170']);
});

/** A chain r0 — r1 — … — r<n-1> of RIP routers, each with a LAN 10.<k>.0.0/24 and a link 172.16.<k>.0/30 to the next. */
const RIP_CHAIN = (n) => {
  const devs = [];
  const links = [];
  const rels = [];
  for (let k = 0; k < n; k++) {
    const ifs = [`{id: lan, ip: 10.${k}.0.1/24}`];
    if (k > 0) ifs.push(`{id: w, ip: 172.16.${k - 1}.2/30}`);
    if (k < n - 1) ifs.push(`{id: e, ip: 172.16.${k}.1/30}`);
    devs.push(`  - {id: r${k}, type: router, interfaces: [${ifs.join(', ')}], protocols: {rip: {}}}`);
    if (k < n - 1) {
      links.push(`  - {id: l${k}, a: "r${k}:e", b: "r${k + 1}:w"}`);
      rels.push(`  - {id: rip${k}, protocol: rip, endpoints: ["r${k}:e", "r${k + 1}:w"]}`);
    }
  }
  return `netatlas: 1\ndevices:\n${devs.join('\n')}\nlinks:\n${links.join('\n')}\nrelations:\n${rels.join('\n')}\n`;
};

test('RIP: the static analysis counts as the simulation does — own networks advertised with metric 1, + 1 per hop, 16 unreachable (RFC 2453 §3.6)', () => {
  const m = model(RIP_CHAIN(3));
  const stat = (dev, p) => R.dynamicEntries(m, dev, '').filter((e) => pfx(e.net) === p).map((e) => e.metric);
  assert.deepEqual(stat('r0', '10.1.0.0/24'), [2]);
  assert.deepEqual(stat('r0', '10.2.0.0/24'), [3]);
  const s = new S.Simulation(m);
  s.runTo(60000);
  const simMetric = (dev, p) => s.protocols.rip.routes(dev, '').filter((r) => pfx(r.net) === p).map((r) => r.metric);
  assert.deepEqual(simMetric('r0', '10.1.0.0/24'), stat('r0', '10.1.0.0/24'));
  assert.deepEqual(simMetric('r0', '10.2.0.0/24'), stat('r0', '10.2.0.0/24'));
  // 16 routers in a row: r0 reaches the LAN 14 routers away (metric 15), not the one 15 away (16)
  const long = model(RIP_CHAIN(16));
  const nets = R.dynamicEntries(long, 'r0', '').map((e) => `${pfx(e.net)} ${e.metric}`);
  assert.ok(nets.includes('10.14.0.0/24 15'), nets.join(', '));
  assert.ok(!nets.some((x) => x.startsWith('10.15.0.0/24')), nets.join(', '));
  assert.equal(R.lookup(long, 'r0', '', parseAddress('10.15.0.5')).kind, 'none');
});

test('BGP: the same BGP Identifier is refused only from an internal peer (RFC 6286 §2.2); an eBGP session with it comes up', () => {
  const ebgp = new S.Simulation(model(PAIR({ p1: 'bgp: {asn: 1}', p2: 'bgp: {asn: 2, router_id: 1.1.1.1}', proto: 'ebgp' })));
  ebgp.runTo(30000);
  assert.deepEqual(states(ebgp), ['r1 Established', 'r2 Established']);
  assert.equal(ebgp.routeLookup('r1', '10.2.0.5').kind, 'forward');
  const ibgp = new S.Simulation(model(PAIR({ p1: 'bgp: {asn: 1}', p2: 'bgp: {asn: 1, router_id: 1.1.1.1}', proto: 'ibgp' })));
  ibgp.runTo(30000);
  assert.ok(states(ibgp).every((x) => !/Established/.test(x)), states(ibgp).join(', '));
  assert.ok(ibgp.events().some((e) => e.protocol === 'bgp' && /Bad BGP Identifier \(1\.1\.1\.1 is r[12]'s own, from an internal peer\)/.test(e.detail)));
});

test('IS-IS: a level-1-only router sends its PDUs to AllL1ISs (01:80:c2:00:00:14), a level-2 one to AllL2ISs (ISO 10589 §8.4.1)', () => {
  const l1 = new S.Simulation(model(PAIR({ p1: 'isis: {net: 49.0001.0000.0000.0001.00, level: level-1}', p2: 'isis: {net: 49.0001.0000.0000.0002.00, level: level-1}', proto: 'isis' })));
  l1.runTo(60000);
  assert.deepEqual(states(l1), ['r1 Up', 'r2 Up']);
  const dst = (s, what) => Array.from(new Set(s.events().filter((e) => e.kind === 'message' && e.protocol === 'isis' && e.what === what && e.hdr).map((e) => e.hdr.l2.dst)));
  assert.deepEqual(dst(l1, 'IIH'), ['01:80:c2:00:00:14']);
  assert.deepEqual(dst(l1, 'CSNP'), ['01:80:c2:00:00:14']);
  assert.equal(l1.routeLookup('r1', '10.2.0.5').kind, 'forward');
  const l2 = new S.Simulation(model(PAIR({ p1: 'isis: {net: 49.0001.0000.0000.0001.00}', p2: 'isis: {net: 49.0002.0000.0000.0002.00}', proto: 'isis' })));
  l2.runTo(60000);
  assert.deepEqual(dst(l2, 'IIH'), ['01:80:c2:00:00:15']);
});

/** PAIR with a speed on the cable. */
const SPEED = (x, speed) => PAIR(x).replace('{id: l12, a: "r1:a", b: "r2:a"}', `{id: l12, a: "r1:a", b: "r2:a", speed: ${speed}}`);
const metricTo = (m, p) => R.dynamicEntries(m, 'r1', '').filter((e) => pfx(e.net) === p).map((e) => e.metric);

test('default metrics as routers have them: OSPF reference bandwidth 100 Mbit/s ÷ the link speed (at least 1), IS-IS 10 per interface, EIGRP the classic composite metric (RFC 7868 §5.6); a written cost wins — the same in the simulation', () => {
  const ospf = { p1: 'ospf: {}', p2: 'ospf: {}', proto: 'ospf' };
  // the neighbour's LAN: the link's cost + the LAN interface's (its stub link, RFC 2328 §12.4.1.1); a speed not written: 1 Gbit/s
  assert.deepEqual(metricTo(model(SPEED(ospf, '1G')), '10.2.0.0/24'), [2]);
  assert.deepEqual(metricTo(model(SPEED(ospf, '10M')), '10.2.0.0/24'), [11]);
  assert.deepEqual(metricTo(model(PAIR(ospf)), '10.2.0.0/24'), [2]);
  assert.deepEqual(metricTo(model(PAIR({ ...ospf, attrs: 'cost: 7' })), '10.2.0.0/24'), [8]);
  const isis = { p1: 'isis: {net: 49.0001.0000.0000.0001.00}', p2: 'isis: {net: 49.0001.0000.0000.0002.00}', proto: 'isis' };
  assert.deepEqual(metricTo(model(PAIR(isis)), '10.2.0.0/24'), [20]);
  assert.deepEqual(metricTo(model(PAIR({ ...isis, attrs: 'cost: 5' })), '10.2.0.0/24'), [15]);
  const eigrp = { p1: 'eigrp: {asn: 1}', p2: 'eigrp: {asn: 1}', proto: 'eigrp' };
  // 256 × (10^7 ÷ 1 000 000 kbit/s + 1 + 1): Cisco's 3072 over Gigabit Ethernet; 100 Mbit/s: 256 × (100 + 10 + 1)
  assert.deepEqual(metricTo(model(SPEED(eigrp, '1G')), '10.2.0.0/24'), [3072]);
  assert.deepEqual(metricTo(model(SPEED(eigrp, '100M')), '10.2.0.0/24'), [28416]);
  // a written EIGRP cost is the interface's delay in tens of µs (Cisco's `delay`): 256 × (10 + 5 + 1)
  assert.deepEqual(metricTo(model(SPEED({ ...eigrp, attrs: 'cost: 5' }, '1G')), '10.2.0.0/24'), [4096]);
  // the simulation installs the same metrics
  for (const [x, sp, want] of [[ospf, '10M', 11], [isis, '1G', 20], [eigrp, '100M', 28416]]) {
    const s = new S.Simulation(model(SPEED(x, sp)));
    s.runTo(90000);
    // (the simulation's decision: the routing tables r1 installed from what it learned)
    const e = R.lookup(s.model, 'r1', '', parseAddress('10.2.0.5'), s.engine.ctx('r1'));
    assert.equal(e.kind, 'forward', x.proto);
    assert.deepEqual(e.entries.map((y) => y.metric), [want], x.proto);
  }
});

test('OSPF: the slower way loses by its cost; a redistributed route is external type 2 — metric 20 along the way, an intra-area route preferred over it (RFC 2328 §16.4)', () => {
  // r1 — r2 over 1G and r1 — r3 — r2 over 10G + 10G: Cisco costs 1 vs 1 + 1, so the direct way; with 10M on r1 — r2: 10 vs 2
  const tri = (sp12) => `netatlas: 1
devices:
  - {id: r1, type: router, router_id: 1.1.1.1, interfaces: [{id: a, ip: 10.0.12.1/30}, {id: b, ip: 10.0.13.1/30}], protocols: {ospf: {}}}
  - {id: r2, type: router, router_id: 2.2.2.2, interfaces: [{id: a, ip: 10.0.12.2/30}, {id: b, ip: 10.0.23.2/30}, {id: lan, ip: 10.2.0.1/24}], routes: [{prefix: 192.168.9.0/24, via: 10.2.0.9}], protocols: {ospf: {redistribute: [static]}}}
  - {id: r3, type: router, router_id: 3.3.3.3, interfaces: [{id: a, ip: 10.0.13.2/30}, {id: b, ip: 10.0.23.1/30}], protocols: {ospf: {}}}
links:
  - {id: l12, a: "r1:a", b: "r2:a", speed: ${sp12}}
  - {id: l13, a: "r1:b", b: "r3:a", speed: 10G}
  - {id: l23, a: "r3:b", b: "r2:b", speed: 10G}
relations:
  - {id: o12, protocol: ospf, endpoints: ["r1:a", "r2:a"]}
  - {id: o13, protocol: ospf, endpoints: ["r1:b", "r3:a"]}
  - {id: o23, protocol: ospf, endpoints: ["r3:b", "r2:b"]}
`;
  const via = (m, p) => R.dynamicEntries(m, 'r1', '').filter((e) => pfx(e.net) === p).map((e) => `${e.peer} ${e.metric}`).sort();
  assert.deepEqual(via(model(tri('1G')), '10.2.0.0/24'), ['r2 2']);
  assert.deepEqual(via(model(tri('10M')), '10.2.0.0/24'), ['r3 3']);
  // the redistributed static route: external type 2, metric 20 wherever it is learned, the cheaper way to r2 chosen
  assert.deepEqual(via(model(tri('1G')), '192.168.9.0/24'), ['r2 20']);
  assert.deepEqual(via(model(tri('10M')), '192.168.9.0/24'), ['r3 20']);
});

test('OSPFv2: a Hello whose network mask differs is discarded on a broadcast network, not on a point-to-point one (RFC 2328 §10.5)', () => {
  const mask = (attrs) => PAIR({ p1: 'ospf: {}', p2: 'ospf: {}', proto: 'ospf', attrs }).replace('10.0.12.2/30', '10.0.12.2/29');
  const m = model(mask(''));
  assert.deepEqual(learned(m, 'r1'), []);
  assert.ok(R.routingAdjacencies(m).missing.some((x) => /OSPF network mask \/30 on r1, \/29 on r2/.test(x.detail)));
  // point-to-point: the mask is not compared — the adjacency forms (r1 also learns r2's /29 of the link)
  assert.deepEqual(learned(model(mask('network-type: point-to-point')), 'r1'), ['10.0.12.0/29', '10.2.0.0/24']);
  // broadcast and non-broadcast describe the link alike: routes; broadcast against point-to-point: none (the LSAs disagree)
  assert.deepEqual(learned(model(PAIR({ p1: 'ospf: {}', p2: 'ospf: {}', proto: 'ospf', attrs: 'network-type: {r1: broadcast, r2: non-broadcast}' })), 'r1'), ['10.2.0.0/24']);
  const pp = model(PAIR({ p1: 'ospf: {}', p2: 'ospf: {}', proto: 'ospf', attrs: 'network-type: {r1: broadcast, r2: point-to-point}' }));
  assert.deepEqual(learned(pp, 'r1'), []);
  assert.ok(R.routingAdjacencies(pp).missing.some((x) => /network type broadcast on r1, point-to-point on r2: the adjacency forms, but their router LSAs disagree/.test(x.detail)));
});

test('ECMP: a router uses at most its maximum paths (4 by default, its max_paths when written), in the static analysis as in the simulation, and says so', () => {
  const ecmp = (sim = '') => {
    const ifs = [0, 1, 2, 3, 4].map((k) => `{id: g${k}, ip: 10.0.${k}.1/30}`).join(', ');
    const routes = [0, 1, 2, 3, 4].map((k) => `{prefix: 10.9.0.0/24, via: 10.0.${k}.2}`).join(', ');
    const peers = [0, 1, 2, 3, 4].map((k) => `  - {id: p${k}, type: router, interfaces: [{id: a, ip: 10.0.${k}.2/30}]}`).join('\n');
    const links = [0, 1, 2, 3, 4].map((k) => `  - {id: l${k}, a: "r0:g${k}", b: "p${k}:a"}`).join('\n');
    return `netatlas: 1\ndevices:\n  - {id: r0, type: router, interfaces: [${ifs}], routes: [${routes}]${sim}}\n${peers}\nlinks:\n${links}\n`;
  };
  const m = model(ecmp());
  const d = R.lookup(m, 'r0', '', parseAddress('10.9.0.5'));
  assert.deepEqual(d.hops.map((h) => h.iface), ['g0', 'g1', 'g2', 'g3']);
  assert.deepEqual(d.capped, { max: 4, of: 5 });
  // Trace path names the cap at the hop
  const T = load('analysis/trace.js');
  const t = T.tracePath(model(ecmp().replace("{id: r0, type: router, interfaces: [", "{id: r0, type: router, interfaces: [{id: lan, ip: 10.8.0.1/24}, ")), { from: 'r0:lan', to: '10.9.0.5' });
  assert.match(t.paths[0].hops[0].why.rule, /4 of 5 equal-cost next hops \(its maximum paths, 4\)/);
  assert.equal(R.lookup(model(ecmp(', simulation: {max_paths: 2}')), 'r0', '', parseAddress('10.9.0.5')).hops.length, 2);
  const s = new S.Simulation(m);
  s.runTo(5000);
  assert.equal(R.lookup(s.model, 'r0', '', parseAddress('10.9.0.5'), s.engine.ctx('r0')).hops.length, 4);
  assert.match(s.routeLookup('r0', '10.9.0.5').text, /out g0, .*out g3$/);
});

test('LDP over IPv6: link Hellos go to ff02::2 from the link-local address with hop limit 255 (RFC 7552 §6.1, §9); the session comes up', () => {
  const text = `netatlas: 1
devices:
  - {id: r1, type: router, router_id: 1.1.1.1, interfaces: [{id: a, ip: 2001:db8::1/64}], protocols: {ldp: {}}}
  - {id: r2, type: router, router_id: 2.2.2.2, interfaces: [{id: a, ip: 2001:db8::2/64}], protocols: {ldp: {}}}
links:
  - {id: l12, a: "r1:a", b: "r2:a"}
relations:
  - {id: x12, protocol: ldp, endpoints: ["r1:a", "r2:a"]}
`;
  const s = new S.Simulation(model(text));
  s.runTo(30000);
  assert.deepEqual(states(s), ['r1 Operational', 'r2 Operational']);
  const hellos = s.events().filter((e) => e.kind === 'message' && e.protocol === 'ldp' && e.what === 'Hello' && e.hdr);
  assert.ok(hellos.length);
  for (const h of hellos) {
    const ip = h.hdr.l3[0];
    assert.equal(ip.dst, 'ff02::2');
    assert.match(ip.src, /^fe80:/);
    assert.equal(ip.ttl, 255);
  }
});

test('BFD: a session between addresses on no common network is multihop, on UDP 4784 (RFC 5883 §5), and comes up; one on a link stays on 3784 with TTL 255 (RFC 5881)', () => {
  const text = `netatlas: 1
devices:
  - {id: r1, type: router, logical_interfaces: [{id: lo0, type: loopback, ip: [10.255.0.1/32]}], interfaces: [{id: a, ip: 10.0.12.1/30}], routes: [{prefix: 10.255.0.2/32, via: 10.0.12.2}], protocols: {bfd: {}}}
  - {id: r2, type: router, logical_interfaces: [{id: lo0, type: loopback, ip: [10.255.0.2/32]}], interfaces: [{id: a, ip: 10.0.12.2/30}], routes: [{prefix: 10.255.0.1/32, via: 10.0.12.1}], protocols: {bfd: {}}}
links:
  - {id: l12, a: "r1:a", b: "r2:a"}
relations:
  - {id: hop1, protocol: bfd, endpoints: ["r1:a", "r2:a"]}
  - {id: multi, protocol: bfd, endpoints: ["r1:lo0", "r2:lo0"]}
`;
  const s = new S.Simulation(model(text));
  s.runTo(15000);
  const ctl = (net) => s.events().filter((e) => e.kind === 'message' && e.protocol === 'bfd' && e.what === 'Control' && e.detail.includes(net));
  assert.ok(ctl('10.255.0.').length && ctl('10.255.0.').every((e) => /UDP 4784/.test(e.detail)), (ctl('10.255.0.')[0] || {}).detail);
  assert.ok(ctl('10.0.12.').length && ctl('10.0.12.').every((e) => /UDP 3784/.test(e.detail)), (ctl('10.0.12.')[0] || {}).detail);
  assert.deepEqual(states(s), ['r1 Up', 'r1 Up', 'r2 Up', 'r2 Up']);
});

/** r1 — r2 — r3 (— r4 from r2) in AS 1, iBGP over each link; r1, r3 and r4 each with a LAN; `rel` adds attrs per relation. */
const IBGP = (rel = {}) => `netatlas: 1
devices:
  - {id: r1, type: router, router_id: 1.1.1.1, interfaces: [{id: a, ip: 10.0.12.1/30}, {id: lan, ip: 10.1.0.1/24}], protocols: {bgp: {asn: 1}}}
  - {id: r2, type: router, router_id: 2.2.2.2, interfaces: [{id: a, ip: 10.0.12.2/30}, {id: b, ip: 10.0.23.1/30}, {id: c, ip: 10.0.24.1/30}], protocols: {bgp: {asn: 1}}}
  - {id: r3, type: router, router_id: 3.3.3.3, interfaces: [{id: b, ip: 10.0.23.2/30}, {id: lan, ip: 10.3.0.1/24}], protocols: {bgp: {asn: 1}}}
  - {id: r4, type: router, router_id: 4.4.4.4, interfaces: [{id: c, ip: 10.0.24.2/30}, {id: lan, ip: 10.4.0.1/24}], protocols: {bgp: {asn: 1}}}
links:
  - {id: l12, a: "r1:a", b: "r2:a"}
  - {id: l23, a: "r2:b", b: "r3:b"}
  - {id: l24, a: "r2:c", b: "r4:c"}
relations:
  - {id: i12, protocol: ibgp, endpoints: ["r1:a", "r2:a"]${rel.i12 || ''}}
  - {id: i23, protocol: ibgp, endpoints: ["r2:b", "r3:b"]${rel.i23 || ''}}
  - {id: i24, protocol: ibgp, endpoints: ["r2:c", "r4:c"]${rel.i24 || ''}}
`;
const RRC = ', attrs: {rr-client: {r2: true}}';
const lans = (m, dev) => learned(m, dev).filter((p) => /^10\.[134]\.0\.0\/24$/.test(p));

test('iBGP split horizon (RFC 4271 §9.2): a route learned from an internal peer is not passed to another internal peer — a partial mesh loses routes, as a real network does', () => {
  const m = model(IBGP());
  // r2 learns every LAN (each from the router that originates it), but passes none on
  assert.deepEqual(lans(m, 'r2'), ['10.1.0.0/24', '10.3.0.0/24', '10.4.0.0/24']);
  assert.deepEqual(lans(m, 'r1'), []);
  assert.deepEqual(lans(m, 'r3'), []);
  assert.equal(R.lookup(m, 'r1', '', parseAddress('10.3.0.5')).kind, 'none');
  // the simulation alike
  const s = new S.Simulation(m);
  s.runTo(60000);
  assert.equal(s.routeLookup('r1', '10.3.0.5').kind, 'none');
  assert.equal(s.routeLookup('r2', '10.3.0.5').kind, 'forward');
});

test('route reflection (RFC 4456 §8): a reflector passes a client’s route to every peer and a non-client’s to its clients only, with ORIGINATOR_ID, CLUSTER_LIST and the originator as next hop', () => {
  // r1 and r3 clients of r2, r4 a non-client
  const m = model(IBGP({ i12: RRC, i23: RRC }));
  assert.deepEqual(lans(m, 'r1'), ['10.3.0.0/24', '10.4.0.0/24']);
  assert.deepEqual(lans(m, 'r3'), ['10.1.0.0/24', '10.4.0.0/24']);
  // a non-client hears the clients' routes, not another non-client's (there is none here) — and is told nothing back from itself
  assert.deepEqual(lans(m, 'r4'), ['10.1.0.0/24', '10.3.0.0/24']);
  const e = R.dynamicEntries(m, 'r3', '').find((x) => pfx(x.net) === '10.1.0.0/24');
  assert.equal(e.originator, 'r1');
  assert.deepEqual(e.clusters, ['2.2.2.2']);
  // its next hop is r1's address (unchanged by the reflector), resolved through r2
  assert.equal([...e.via.bytes].join('.'), '10.0.12.1');
  assert.equal(e.iface, undefined);
  const d = R.lookup(m, 'r3', '', parseAddress('10.1.0.5'));
  assert.deepEqual(d.hops.map((h) => `${h.iface} ${[...h.gateway.bytes].join('.')}`), ['b 10.0.23.1']);
  // Trace path's Why names the reflection
  const T = load('analysis/trace.js');
  const t = T.tracePath(m, { from: 'r3:lan', to: '10.1.0.5' });
  assert.match(t.paths[0].hops[0].via.text, /reflected by r2 \(originator r1, cluster list 2\.2\.2\.2\)/);
  // two non-clients: r3 and r4 non-clients of r2 (only r1 a client): r3 hears r1's LAN, not r4's
  const nc = model(IBGP({ i12: RRC }));
  assert.deepEqual(lans(nc, 'r3'), ['10.1.0.0/24']);
  assert.deepEqual(lans(nc, 'r4'), ['10.1.0.0/24']);
  assert.deepEqual(lans(nc, 'r1'), ['10.3.0.0/24', '10.4.0.0/24']);
  // the simulation installs the same
  const s = new S.Simulation(m);
  s.runTo(60000);
  assert.equal(s.routeLookup('r3', '10.1.0.5').kind, 'forward');
  assert.equal(s.routeLookup('r1', '10.4.0.5').kind, 'forward');
  const sn = new S.Simulation(nc);
  sn.runTo(60000);
  assert.equal(sn.routeLookup('r3', '10.4.0.5').kind, 'none');
  assert.equal(sn.routeLookup('r3', '10.1.0.5').kind, 'forward');
});

test('route reflection between two reflectors: the originator never takes its own route back (ORIGINATOR_ID, RFC 4456 §8); the direct route beats the reflected copy; the computation ends', () => {
  // two reflectors a and b, each the other's client, and c a client of both: c's route reaches a directly and as b's
  // reflection (CLUSTER_LIST [b]); c is offered its own route back by both and refuses it
  const text = `netatlas: 1
devices:
  - {id: a, type: router, router_id: 10.0.0.1, interfaces: [{id: x, ip: 10.0.1.1/30}, {id: y, ip: 10.0.3.1/30}], protocols: {bgp: {asn: 1}}}
  - {id: b, type: router, router_id: 10.0.0.2, interfaces: [{id: x, ip: 10.0.2.1/30}, {id: y, ip: 10.0.3.2/30}], protocols: {bgp: {asn: 1}}}
  - {id: c, type: router, router_id: 10.0.0.3, interfaces: [{id: x, ip: 10.0.1.2/30}, {id: y, ip: 10.0.2.2/30}, {id: lan, ip: 10.9.0.1/24}], protocols: {bgp: {asn: 1}}}
links:
  - {id: ac, a: "a:x", b: "c:x"}
  - {id: bc, a: "b:x", b: "c:y"}
  - {id: ab, a: "a:y", b: "b:y"}
relations:
  - {id: i-ac, protocol: ibgp, endpoints: ["a:x", "c:x"], attrs: {rr-client: {a: true}}}
  - {id: i-bc, protocol: ibgp, endpoints: ["b:x", "c:y"], attrs: {rr-client: {b: true}}}
  - {id: i-ab, protocol: ibgp, endpoints: ["a:y", "b:y"], attrs: {rr-client: {a: true, b: true}}}
`;
  const m = model(text);
  const at = (dev) => R.dynamicEntries(m, dev, '').filter((e) => pfx(e.net) === '10.9.0.0/24');
  // a hears c's LAN from c itself (no reflection: no originator) — and the copy b reflects (cluster list [b]) loses
  assert.deepEqual(at('a').map((e) => [e.peer, e.originator || '', (e.clusters || []).join(' ')]), [['c', '', '']]);
  assert.deepEqual(at('b').map((e) => [e.peer, e.originator || '', (e.clusters || []).join(' ')]), [['c', '', '']]);
  // c's own LAN is never learned back
  assert.deepEqual(at('c'), []);
  // the computation ends (no loop) and is deterministic
  assert.deepEqual(R.dynamicEntries(model(text), 'a', '').map((e) => pfx(e.net)), R.dynamicEntries(m, 'a', '').map((e) => pfx(e.net)));
});

test('the check bgp-rr-client: an rr-client on an eBGP session, written for both ends, or not true / false, is an error', () => {
  const msgs = (attrs, proto = 'ibgp', as2 = 1) => {
    const r = validate.loadModel(PAIR({ p1: 'bgp: {asn: 1}', p2: `bgp: {asn: ${as2}}`, proto, attrs }));
    return r.findings.filter((f) => f.check === 'bgp-rr-client').map((f) => `${f.severity}: ${f.message}`);
  };
  assert.deepEqual(msgs('rr-client: {r1: true}'), []);
  assert.deepEqual(msgs('rr-client: {r1: true}', 'ebgp', 2), ['error: BGP x12: rr-client on an eBGP session (r1 in AS 1, r2 in AS 2): route reflection is within one AS']);
  assert.deepEqual(msgs('rr-client: true'), ['error: BGP x12: rr-client is written for both ends; write it for the reflector only (rr-client: {<reflector>: true})']);
  assert.deepEqual(msgs('rr-client: {r1: yes}'), ['error: BGP x12: rr-client.r1 is "yes"; it is true or false']);
  // the Edit tab offers it as a parameter of BGP relations, per endpoint device
  const Sv = load('model/services.js');
  const p = Sv.builtinServices().get('bgp').params.find((x) => x.key === 'rr-client');
  assert.deepEqual([p.scope, p.type, p.values], ['endpoint', 'enum', ['true', 'false']]);
  assert.ok(p.help.length < 90);
});

// c is a client of reflector a only, d of reflector b only; a and b are non-client peers of each other
const CLUSTER = (a, b) => `netatlas: 1
devices:
  - {id: a, type: router, router_id: 10.0.0.1, interfaces: [{id: x, ip: 10.0.1.1/30}, {id: y, ip: 10.0.3.1/30}], protocols: {bgp: {asn: 1}}}
  - {id: b, type: router, router_id: 10.0.0.2, interfaces: [{id: x, ip: 10.0.2.1/30}, {id: y, ip: 10.0.3.2/30}], protocols: {bgp: {asn: 1}}}
  - {id: c, type: router, router_id: 10.0.0.3, interfaces: [{id: x, ip: 10.0.1.2/30}, {id: lan, ip: 10.9.0.1/24}], protocols: {bgp: {asn: 1, advertise: [10.9.0.0/24]}}}
  - {id: d, type: router, router_id: 10.0.0.4, interfaces: [{id: x, ip: 10.0.2.2/30}], protocols: {bgp: {asn: 1}}}
links:
  - {id: ac, a: "a:x", b: "c:x"}
  - {id: bd, a: "b:x", b: "d:x"}
  - {id: ab, a: "a:y", b: "b:y"}
relations:
  - {id: i-ac, protocol: ibgp, endpoints: ["a:x", "c:x"], attrs: {rr-client: {a: true}${a}}}
  - {id: i-bd, protocol: ibgp, endpoints: ["b:x", "d:x"], attrs: {rr-client: {b: true}${b}}}
  - {id: i-ab, protocol: ibgp, endpoints: ["a:y", "b:y"]}
`;

test('redundant reflectors with one cluster ID drop each other’s reflection (RFC 4456 §8): the own-cluster loop check, in Analyze and Simulate alike', () => {
  const own = (m, dev) => R.dynamicEntries(m, dev, '').filter((e) => pfx(e.net) === '10.9.0.0/24');
  const sim = (m, dev) => { const s = new S.Simulation(m); s.runTo(60000); return s.routeLookup(dev, '10.9.0.5').kind; };
  // each reflector its own cluster (its BGP Identifier): b accepts a's reflection (CLUSTER_LIST [10.0.0.1]) and passes it on to d
  const apart = model(CLUSTER('', ''));
  assert.deepEqual(own(apart, 'b').map((e) => [e.originator, (e.clusters || []).join(' ')]), [['c', '10.0.0.1']]);
  assert.deepEqual(own(apart, 'd').map((e) => [e.originator, (e.clusters || []).join(' ')]), [['c', '10.0.0.2 10.0.0.1']]);
  assert.equal(sim(apart, 'd'), 'forward');
  // one cluster ID: b's cluster is already in the list, so b refuses the route and d never hears it
  const shared = model(CLUSTER(', cluster-id: {a: 7.7.7.7}', ', cluster-id: {b: 7.7.7.7}'));
  assert.deepEqual(own(shared, 'b'), []);
  assert.deepEqual(own(shared, 'd'), []);
  assert.equal(sim(shared, 'd'), 'none');
  // a number is the same ID as its dotted quad (0x07070707 = 117901063), and a reflector's own ID is a's cluster in the list
  const num = model(CLUSTER(', cluster-id: {a: 117901063}', ', cluster-id: {b: 7.7.7.7}'));
  assert.deepEqual(own(num, 'd'), []);
  // only one of them names an ID: different clusters again, with the written ID in the list
  const one = model(CLUSTER(', cluster-id: {a: 7.7.7.7}', ''));
  assert.deepEqual(own(one, 'd').map((e) => (e.clusters || []).join(' ')), ['10.0.0.2 7.7.7.7']);
});

test('the check bgp-cluster-id: a cluster-id on an eBGP session, for both ends, malformed, or two on one reflector is an error; the editor offers it per endpoint device', () => {
  const msgs = (attrs, proto = 'ibgp', as2 = 1) => {
    const r = validate.loadModel(PAIR({ p1: 'bgp: {asn: 1}', p2: `bgp: {asn: ${as2}}`, proto, attrs }));
    return r.findings.filter((f) => f.check === 'bgp-cluster-id').map((f) => `${f.severity}: ${f.message}`);
  };
  assert.deepEqual(msgs('cluster-id: {r1: 1.1.1.100}'), []);
  assert.deepEqual(msgs('cluster-id: {r1: 4294967295}'), []);
  assert.deepEqual(msgs('cluster-id: {r1: 1.1.1.100}', 'ebgp', 2), ['error: BGP x12: cluster-id on an eBGP session (r1 in AS 1, r2 in AS 2): route reflection is within one AS']);
  assert.deepEqual(msgs('cluster-id: 1.1.1.100'), ['error: BGP x12: cluster-id is written for both ends; write it for the reflector only (cluster-id: {<reflector>: <id>})']);
  for (const bad of ['4294967296', '1.1.1', '256.1.1.1', 'rr1', '::1']) {
    assert.deepEqual(msgs(`cluster-id: {r1: "${bad}"}`), [`error: BGP x12: cluster-id.r1 is "${bad}"; it is a dotted quad (1.1.1.1) or a number from 0 to 4294967295`], bad);
  }
  const Sv = load('model/services.js');
  const p = Sv.builtinServices().get('bgp').params.find((x) => x.key === 'cluster-id');
  assert.deepEqual([p.scope, p.type], ['endpoint', 'text']);
  assert.ok(p.help.length < 90);
});
