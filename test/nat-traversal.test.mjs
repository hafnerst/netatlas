/**
 * NAT traversal of IPsec (analysis/nat-traversal.ts): where a NAT is between the two ends, IKE goes on in UDP 4500 after
 * IKE_SA_INIT and ESP goes inside it; without one nothing changes. Each case that both sides decide asks both: the
 * communication check (there and back) and a ping. Sizes are worked by hand from RFC 3948 and RFC 4303.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { load, model, rowPolicy } from './helpers.mjs';

const { checkCommunication } = load('analysis/communication.js');
const { runChecks } = load('analysis/checks.js');
const { tunnelBudget } = load('analysis/checks-more.js');
const { pathMtu } = load('analysis/mtu.js');
const { tracePath } = load('analysis/trace.js');
const { natFound } = load('analysis/nat-traversal.js');
const { Simulation } = load('analysis/sim/simulation.js');

const [PUB, GW] = ['198.51.100.2/32', '203.0.113.2/32'];
const SNAT = '{id: nat-1, nat-type: SNAT, s-host: home, d-host: ANY, translation-ip: wan, p-type: ANY, network-interface: lan}';
const NO_FILTER = [{ 'p-type': 'IPV4', action: 'ACCEPT' }];
/** a row from the NAT's address to the gateway */
const out = (type, port) => ({ 'p-type': type, action: 'ACCEPT', 's-ip': PUB, 'd-ip': GW, ...(port ? { 'd-port': port } : {}) });
const back = (type, port) => ({ 'p-type': type, action: 'ACCEPT', 's-ip': GW, 'd-ip': PUB, ...(port ? { 'd-port': port } : {}) });

/**
 * c — hr (NAT) — fw (these rows, stateful) — gw — srv, with an IPsec tunnel between c and gw. `first`: the end that opens
 * it; `nat`: hr's rows (none: hr routes); `sim`: the relation's simulation attributes; `over`: GRE inside the IPsec.
 */
const NET = ({ rows = NO_FILTER, first = 'c', nat = SNAT, sim = '', extra = '', over = false, mtu = '' } = {}) => {
  const c = nat ? '198.51.100.2' : '192.168.1.10';
  const [x, y] = first === 'c' ? ['c', 'gw'] : ['gw', 'c'];
  return `netatlas: 1
title: t
networks: [{id: home, cidr: 192.168.1.0/24}]
devices:
  - {id: c, type: router, interfaces: [{id: e, ip: 192.168.1.10/24, mtu: 1500}], logical_interfaces: [{id: t, type: tunnel, ip: 10.250.0.2/30, source: e, destination: 203.0.113.2${mtu}}], routes: [{prefix: 0.0.0.0/0, via: 192.168.1.1}, {prefix: 10.20.0.0/24, via: 10.250.0.1}]}
  - {id: hr, type: router, ${nat ? `services: {nat: {enabled: true}}, nat_rules: [${nat}], ` : ''}interfaces: [{id: wan, ip: 198.51.100.2/30, mtu: 1500}, {id: lan, ip: 192.168.1.1/24, mtu: 1500}], routes: [{prefix: 0.0.0.0/0, via: 198.51.100.1}]}
  - id: fw
    type: firewall
    interfaces: [{id: a, ip: 198.51.100.1/30, mtu: 1500}, {id: b, ip: 203.0.113.1/30, mtu: 1500}]
${nat ? '' : '    routes: [{prefix: 192.168.1.0/24, via: 198.51.100.2}]\n'}${rowPolicy('deny', rows, extra)}  - {id: gw, type: router, interfaces: [{id: e, ip: 203.0.113.2/30, mtu: 1500}, {id: lan, ip: 10.20.0.1/24, mtu: 1500}], logical_interfaces: [{id: t, type: tunnel, ip: 10.250.0.1/30, source: e, destination: ${c}}], routes: [{prefix: 0.0.0.0/0, via: 203.0.113.1}]}
  - {id: srv, type: server, interfaces: [{id: e, ip: 10.20.0.10/24, mtu: 1500}], routes: [{prefix: 0.0.0.0/0, via: 10.20.0.1}]}
links: [{id: l1, a: "c:e", b: "hr:lan"}, {id: l2, a: "hr:wan", b: "fw:a"}, {id: l3, a: "fw:b", b: "gw:e"}, {id: l4, a: "gw:lan", b: "srv:e"}]
relations: [${over ? `{id: g, protocol: gre, endpoints: ["${x}:t", "${y}:t"], over: [v]}, ` : ''}{id: v, protocol: ipsec, endpoints: ["${x}:t", "${y}:t"]${sim ? `, simulation: {${sim}}` : ''}}]
`;
};

const IN = ['c', 'srv'];
const OUT = ['srv', 'c:t'];
const run = (text, until = 60000) => {
  const s = new Simulation(model(text));
  s.runTo(until);
  return s;
};
const ping = (s, from, to, more = {}) => {
  const r = s.sendTest({ from, to, kind: 'icmp', ...more });
  s.runTo(s.now + 8000);
  assert.notEqual(typeof r, 'string', String(r));
  return r.ok;
};
const target = (to) => (to === 'c:t' ? '10.250.0.2' : to === 'srv' ? '10.20.0.10' : to);
/** the static verdict and the ping agree, each way asked in a simulation of its own */
const agree = (cases, pairs = [IN, OUT]) => {
  for (const [name, text, works, why] of cases) for (const [from, to] of pairs) {
    const c = checkCommunication(model(text), { from, to, service: 'icmp' });
    assert.deepEqual([ping(run(text), from, target(to)), c.verdict], [works, works ? 'satisfied' : 'violated'], `${name}, ${from} to ${to}: ${c.headline}`);
    if (why) assert.match(JSON.stringify([c.trace.paths, c.reverse && c.reverse.trace.paths]), why, name);
  }
};
const sent = (s, device, what) => s.events().filter((e) => e.kind === 'message' && e.protocol === 'ipsec' && e.device === device && (!what || e.what === what) && e.hdr);
const ports = (e) => `${e.hdr.l4.sport}>${e.hdr.l4.dport}`;

test('a NAT is found by the ends an IKE_SA_INIT was sent between and those it arrived with', () => {
  const at = { src: '192.168.1.10:500', dst: '203.0.113.2:500' };
  assert.equal(natFound(at, { ...at }), null);
  assert.deepEqual(natFound(at, { ...at, src: '198.51.100.2:1024' }), { src: true, dst: false });
  assert.deepEqual(natFound(at, { ...at, dst: '10.0.0.2:500' }), { src: false, dst: true });
});

test('the rows on the way see UDP 500, then UDP 4500, and no ESP where a NAT is between the ends', () => {
  agree([
    ['UDP 500 and 4500', NET({ rows: [out('UDP', '500,4500')] }), true],
    ['UDP 500 and ESP', NET({ rows: [out('UDP', '500'), out('ESP'), back('ESP')] }), false, /a NAT is on the way, so IKE goes on in UDP 4500, and its packet there .* is denied: fw denies udp\/4500/],
    ['UDP 4500 only', NET({ rows: [out('UDP', '4500')] }), false, /its first packet \(UDP 500, .* is denied/],
    ['a stateless firewall without a row for the answers', NET({ rows: [out('UDP', '500,4500')], extra: ', stateful: false' }), false, /denies udp\/500/],
    ['a stateless firewall with both', NET({ rows: [out('UDP', '500,4500'), back('UDP', '500,4500')], extra: ', stateful: false' }), true],
  ]);
  // without a NAT nothing changes: IKE stays on UDP 500, and ESP needs its own rows
  const HOST = '192.168.1.10/32';
  const inside = (r) => ({ ...r, ...(r['s-ip'] === PUB ? { 's-ip': HOST } : { 'd-ip': HOST }) });
  agree([
    ['no NAT, UDP 500 and 4500', NET({ nat: '', rows: [inside(out('UDP', '500,4500'))] }), false, /fw denies IP protocol 50/],
    ['no NAT, UDP 500 and ESP', NET({ nat: '', rows: [inside(out('UDP', '500')), inside(out('ESP')), inside(back('ESP'))] }), true],
  ]);
});

test('a gateway behind a NAT is reached by port forwards of UDP 500 and 4500; one without the other brings no tunnel up', () => {
  const forward = (port, k = 2) => `{id: nat-${k}, nat-type: DNAT, s-host: ANY, d-host: ANY, nat-ip: 198.51.100.2, translation-ip: 192.168.1.10, network-interface: wan, nat-port: ${port}, translation-port: ${port}, p-type: UDP}`;
  agree([
    ['both', NET({ first: 'gw', nat: `${SNAT}, ${forward(500)}, ${forward(4500, 3)}` }), true],
    ['UDP 500 only', NET({ first: 'gw', nat: `${SNAT}, ${forward(500)}` }), false, /IKE goes on in UDP 4500, and its packet there .* no translation or port forward of hr leads to c/],
    ['UDP 4500 only', NET({ first: 'gw', nat: `${SNAT}, ${forward(4500)}` }), false, /its first packet \(UDP 500/],
  ]);
  const c = checkCommunication(model(NET({ first: 'gw', nat: `${SNAT}, ${forward(500)}` })), { from: 'srv', to: 'c:t', service: 'icmp' });
  assert.ok(c.remedies.some((r) => /add a port forward for UDP 500 and 4500 to c at hr/.test(r.text)), JSON.stringify(c.remedies));
  // (the NAT's address as the tunnel's destination is no mismatch where it forwards IKE)
  const mismatch = (nat) => runChecks(model(NET({ first: 'gw', nat }))).filter((f) => f.check === 'tunnel-endpoint-mismatch').length;
  assert.deepEqual([mismatch(`${forward(500)}, ${forward(4500, 3)}`), mismatch(forward(51820))], [0, 1]);
});

test('IKE finds the NAT, goes on from and to UDP 4500 and carries ESP there; the end behind the NAT says so', () => {
  const s = run(NET());
  for (const d of ['c', 'gw']) {
    assert.ok(s.sessions(d, 'ipsec').every((x) => x.up), d);
    assert.ok(sent(s, d, 'IKE_SA_INIT').length > 0 && sent(s, d, 'IKE_SA_INIT').every((e) => ports(e) === '500>500'), d);
    const later = sent(s, d).filter((e) => e.what !== 'IKE_SA_INIT');
    assert.ok(later.length >= 5 && later.every((e) => ports(e) === '4500>4500'), `${d}: ${later.map(ports).join(' ')}`);
  }
  assert.equal(s.events().filter((e) => e.what === 'NAT found' && /^IKEv2 v: c finds a NAT between it and gw \(c's address or port is translated\)/.test(e.detail)).length, 1);
  assert.equal(ping(s, 'c', '10.20.0.10'), true);
  const esp = Array.from(s.engine.packets.values()).filter((r) => r.hdr.l3.length === 2);
  assert.ok(esp.length > 0 && esp.every((r) => /^UDP/.test(r.hdr.l3[0].proto)), esp.map((r) => r.hdr.l3[0].proto).join(' '));
  // without a NAT: nothing in UDP 4500
  const plain = run(NET({ nat: '' }));
  assert.ok(sent(plain, 'c').length > 5 && sent(plain, 'c').every((e) => ports(e) === '500>500'));
  assert.ok(!plain.events().some((e) => e.what === 'NAT found'));
});

test('UDP 4500 takes 8 bytes more: 1422 within 1500 instead of 1438, statically and at run time', () => {
  // 1500 − 20 IPv4 − 8 UDP − 24 (SPI, sequence, IV) − 12 ICV = 1436, whole blocks of 16: 1424, less 2 trailer bytes: 1422
  for (const [nat, fits] of [[SNAT, 1422], ['', 1438]]) {
    const text = NET({ nat });
    const m = model(text);
    const mtu = pathMtu(m, checkCommunication(m, { from: 'c', to: 'srv', service: 'icmp' }));
    assert.deepEqual([mtu.mtu, mtu.verdict], [fits, 'satisfied'], mtu.text);
    assert.equal(tunnelBudget(m, m.index.interfaces.get('c:t')).fits(1500), fits);
    assert.equal(tunnelBudget(m, m.index.interfaces.get('gw:t')).fits(1500), fits);
    const s = run(text);
    for (const [size, ok] of [[fits - 28, true], [fits - 27, false]]) {
      const plan = s.sendPlan({ delivery: 'unicast', from: 'c', kind: 'icmp', target: '10.20.0.10', size, df: true });
      s.runTo(s.now + 6000);
      assert.equal(plan.tests[0].ok, ok, `${nat ? 'NAT' : 'no NAT'}, ${size} bytes: ${plan.tests[0].result}`);
    }
  }
  // (a tunnel interface set to what fits without the NAT is too large behind it)
  const large = (nat) => runChecks(model(NET({ nat, mtu: ', mtu: 1438' }))).filter((f) => f.check === 'tunnel-mtu').length;
  assert.deepEqual([large(SNAT), large('')], [1, 0]);
});

test('the end behind the NAT keeps its translation alive: a keepalive after 20 s of silence, none while DPD talks, none without a NAT', () => {
  const slow = 'dpd_interval: 600, child_lifetime: 100000, ike_lifetime: 200000';
  const quiet = run(NET({ sim: slow }), 500000);
  const keep = sent(quiet, 'c', 'NAT-keepalive').map((e) => e.t);
  assert.ok(keep.length >= 20, `${keep.length} keepalives`);
  assert.ok(keep.slice(1).every((t, k) => Math.abs(t - keep[k] - 20000) < 5), keep.join(' '));
  assert.equal(sent(quiet, 'gw', 'NAT-keepalive').length, 0, 'the end outside sends none');
  // (the firewall holds a UDP session for 30 s, the NAT for 5 minutes: what starts outside still gets in)
  assert.equal(ping(quiet, 'srv', '10.250.0.2'), true);
  assert.equal(sent(run(NET(), 120000), 'c', 'NAT-keepalive').length, 0, 'DPD every 10 s is enough');
  assert.equal(sent(run(NET({ nat: '', sim: slow }), 120000), 'c', 'NAT-keepalive').length, 0);
});

test('rekeys, a peer that restarts and a failed link keep working behind a NAT', () => {
  const s = run(NET({ sim: 'child_lifetime: 120, ike_lifetime: 200, rekey_margin: 30' }), 700000);
  assert.ok(sent(s, 'c', 'CREATE_CHILD_SA').length >= 6);
  assert.ok(sent(s, 'c', 'CREATE_CHILD_SA').every((e) => ports(e) === '4500>4500'));
  assert.equal(s.events().filter((e) => e.kind === 'state' && e.protocol === 'ipsec' && /^(Idle|No Child SA)$/.test(e.what) && e.t > 1000).length, 0);
  assert.equal(ping(s, 'srv', '10.250.0.2'), true);
  for (const [off, on] of [[() => s.powerOff('gw'), () => s.powerOn('gw')], [() => s.fail('link:l3'), () => s.restore('link:l3')]]) {
    assert.notEqual(off(), false);
    s.runTo(s.now + 120000);
    assert.equal(ping(s, 'c', '10.20.0.10'), false);
    assert.notEqual(on(), false);
    s.runTo(s.now + 240000);
    // (it starts again on UDP 500, and finds the NAT again)
    for (const [from, to] of [['c', '10.20.0.10'], ['srv', '10.250.0.2']]) assert.equal(ping(s, from, to), true, from);
  }
  assert.ok(s.events().filter((e) => e.what === 'NAT found').length >= 2);
});

test('GRE over IPsec behind a NAT: its packets go in the UDP 4500 session, each layer decided and sized', () => {
  agree([
    ['GRE in IPsec', NET({ over: true, rows: [out('UDP', '500,4500')] }), true],
    ['GRE in IPsec without UDP 4500', NET({ over: true, rows: [out('UDP', '500'), out('ESP'), out('GRE')] }), false, /IKE goes on in UDP 4500/],
  ]);
  // the input rows of the far end decide GRE with the addresses it has once it is taken out: the NAT's, not the inside one
  const input = (srcs) => NET({ over: true }).replace('  - {id: gw, type: router, ', `  - id: gw
    type: router
    policy: {enabled: true, default_action: allow, filter_groups: [{name: own, kind: input, default_action: deny, bind: [{at: e}]}]}
    communication_matrix:
${srcs.map(([ip, type], k) => `      - {id: cm-${k + 101}, s-host: ANY, s-ip: ${ip}, s-port: ANY, d-host: ANY, d-ip: ANY, d-port: ANY, p-type: ${type}, dir: UNI, action: ACCEPT, ingress: ANY, egress: ANY, filter-group: own}`).join('\n')}
    `).replace(/(\n    )(interfaces: \[\{id: e, ip: 203\.0\.113\.2.*?\]), (logical_interfaces: .*?\]), (routes: .*?\])\}\n/, '$1$2$1$3$1$4\n');
  agree([
    ['GRE from the NAT’s address', input([[PUB, 'UDP'], [PUB, 'GRE']]), true],
    ['GRE from the inside address', input([[PUB, 'UDP'], ['192.168.1.10/32', 'GRE']]), false, /gw denies IP protocol 47/],
  ], [IN]);
  // GRE between loopbacks, over an IPsec relation between the outside interfaces
  const loops = NET({ over: true })
    .replace('source: e, destination: 203.0.113.2}]', 'source: lo, destination: 10.255.0.2}, {id: lo, type: loopback, ip: 10.255.0.1/32}]').replace('{prefix: 10.20.0.0/24, via: 10.250.0.1}', '{prefix: 10.20.0.0/24, via: 10.250.0.1}')
    .replace('source: e, destination: 198.51.100.2}]', 'source: lo, destination: 10.255.0.1}, {id: lo, type: loopback, ip: 10.255.0.2/32}]')
    .replace('{id: v, protocol: ipsec, endpoints: ["c:t", "gw:t"]', '{id: v, protocol: ipsec, endpoints: ["c:e", "gw:e"]');
  agree([['GRE between loopbacks', loops, true]]);
  const m = model(NET({ over: true }));
  // 1422 for what ESP carries, less 20 IPv4 + 4 GRE
  assert.equal(pathMtu(m, checkCommunication(m, { from: 'c', to: 'srv', service: 'icmp' })).mtu, 1398);
  const hop = tracePath(m, { from: 'c', to: 'srv' }).paths[0].hops[0];
  assert.deepEqual(hop.encap.map((l) => [l.label, !!l.natt]), [['GRE', false], ['IPsec in UDP 4500', true]]);
});

test('one relation with a hub, a spoke behind a NAT and one without: each tunnel has its own header', () => {
  const text = `netatlas: 1
title: t
networks: [{id: home, cidr: 192.168.1.0/24}]
devices:
  - {id: s1, type: router, interfaces: [{id: e, ip: 192.168.1.10/24, mtu: 1500}], logical_interfaces: [{id: t, type: tunnel, ip: 10.250.0.11/24, source: e, destination: 203.0.113.1}], routes: [{prefix: 0.0.0.0/0, via: 192.168.1.1}, {prefix: 10.0.0.0/24, via: 10.250.0.1}]}
  - {id: hr, type: router, services: {nat: {enabled: true}}, nat_rules: [${SNAT}], interfaces: [{id: wan, ip: 203.0.113.11/24, mtu: 1500}, {id: lan, ip: 192.168.1.1/24, mtu: 1500}]}
  - {id: s2, type: router, interfaces: [{id: e, ip: 203.0.113.12/24, mtu: 1500}], logical_interfaces: [{id: t, type: tunnel, ip: 10.250.0.12/24, source: e, destination: 203.0.113.1}], routes: [{prefix: 10.0.0.0/24, via: 10.250.0.1}]}
  - {id: hub, type: router, interfaces: [{id: e, ip: 203.0.113.1/24, mtu: 1500}, {id: l, ip: 10.0.0.1/24, mtu: 1500}], logical_interfaces: [{id: t1, type: tunnel, ip: 10.250.0.1/24, source: e, destination: 203.0.113.11}, {id: t2, type: tunnel, source: e, destination: 203.0.113.12}], routes: [{prefix: 10.250.0.11/32, interface: t1}, {prefix: 10.250.0.12/32, interface: t2}]}
  - {id: sw, type: switch, interfaces: [{id: p1, vlans: 1, mtu: 1500}, {id: p2, vlans: 1, mtu: 1500}, {id: p3, vlans: 1, mtu: 1500}]}
  - {id: h, type: server, interfaces: [{id: e, ip: 10.0.0.9/24, mtu: 1500}], routes: [{prefix: 0.0.0.0/0, via: 10.0.0.1}]}
links: [{id: a, a: "s1:e", b: "hr:lan"}, {id: b, a: "hr:wan", b: "sw:p1"}, {id: c, a: "s2:e", b: "sw:p2"}, {id: d, a: "hub:e", b: "sw:p3"}, {id: f, a: "hub:l", b: "h:e"}]
relations: [{id: v, protocol: ipsec, endpoints: ["s1:t", "s2:t", "hub:t1", "hub:t2"]}]
`;
  const m = model(text);
  const s = run(text);
  for (const [spoke, addr, fits] of [['s1', '10.250.0.11', 1422], ['s2', '10.250.0.12', 1438]]) {
    for (const [from, to, at] of [[spoke, 'h', '10.0.0.9'], ['h', `${spoke}:t`, addr]]) {
      const c = checkCommunication(m, { from, to, service: 'icmp' });
      assert.deepEqual([c.verdict, pathMtu(m, c).mtu, ping(s, from, at)], ['satisfied', fits, true], `${from} to ${to}: ${c.headline}`);
    }
  }
  const l3 = s.engine.net.devices.get('hub').l3;
  assert.deepEqual(['t1', 't2'].map((t) => [s.engine.egressMtu('hub', l3.get(t)), tunnelBudget(m, m.index.interfaces.get(`hub:${t}`)).fits(1500)]), [[1422, 1422], [1438, 1438]]);
});

test('a tunnel interface without an address of its own: IKE goes to the destination as written, not to the address behind the NAT', () => {
  const text = NET().replace('type: tunnel, ip: 10.250.0.1/30, source: e, destination: 198.51.100.2}], routes: [', 'type: tunnel, source: e, destination: 198.51.100.2}], routes: [{prefix: 10.250.0.2/32, interface: t}, ')
    .replace('{prefix: 10.20.0.0/24, via: 10.250.0.1}', '{prefix: 10.20.0.0/24, interface: t}');
  agree([['no address at the gateway', text, true]]);
  const to = sent(run(text), 'gw').map((e) => e.hdr.l3[0].dst);
  assert.ok(to.length > 3 && to.every((a) => a === '198.51.100.2'), to.join(' '));
});
