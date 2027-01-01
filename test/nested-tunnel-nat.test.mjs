// A tunnel inside another one through a NAT (GRE or IP-in-IP in WireGuard, OpenVPN, L2TP): the NAT translates the outermost
// packets only, so the inner ones arrive with the addresses they were sent with. Trace path and a ping agree, each way, whichever
// end opens the tunnel.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { load, model } from './helpers.mjs';

const { checkCommunication } = load('analysis/communication.js');
const { Simulation } = load('analysis/sim/simulation.js');

const SNAT = '{id: nat-1, nat-type: SNAT, s-host: home, d-host: ANY, translation-ip: wan, p-type: ANY, network-interface: lan}';
const FORWARD = '{id: nat-2, nat-type: DNAT, s-host: ANY, d-host: c, nat-ip: 198.51.100.2, translation-ip: 192.168.1.10, p-type: ANY, network-interface: lan}';
const [INSIDE, PUBLIC] = ['192.168.1.10', '198.51.100.2'];

/**
 * c — hr (NAT) — isp — gw — srv. `first`: the end that opens the tunnel; `to`: the tunnel destination written at gw;
 * `loops`: the inner tunnel between loopbacks, the outer one between the outside interfaces.
 */
const NET = ({ inner = 'gre', outer = 'wireguard', first = 'c', nat = `${SNAT}, ${FORWARD}`, to = PUBLIC, loops = '' } = {}) => {
  const [x, y] = first === 'c' ? ['c', 'gw'] : ['gw', 'c'];
  const at = loops ? 'e' : 't';
  const lo = (ip) => (loops ? `, {id: lo, type: loopback, ip: ${ip}/32}` : '');
  return `netatlas: 1
title: t
networks: [{id: home, cidr: 192.168.1.0/24}]
devices:
  - {id: c, type: router, interfaces: [{id: e, ip: ${INSIDE}/24}], logical_interfaces: [{id: t, type: tunnel, ip: 10.250.0.2/30, source: ${loops ? 'lo' : 'e'}, destination: ${loops || '203.0.113.2'}}${lo('10.255.0.1')}], routes: [{prefix: 0.0.0.0/0, via: 192.168.1.1}, {prefix: 10.20.0.0/24, via: 10.250.0.1}]}
  - {id: hr, type: router, ${nat ? `services: {nat: {enabled: true}}, nat_rules: [${nat}], ` : ''}interfaces: [{id: wan, ip: ${PUBLIC}/30}, {id: lan, ip: 192.168.1.1/24}], routes: [{prefix: 0.0.0.0/0, via: 198.51.100.1}]}
  - {id: isp, type: router, interfaces: [{id: a, ip: 198.51.100.1/30}, {id: b, ip: 203.0.113.1/30}], routes: [{prefix: 192.168.1.0/24, via: ${PUBLIC}}]}
  - {id: gw, type: router, interfaces: [{id: e, ip: 203.0.113.2/30}, {id: lan, ip: 10.20.0.1/24}], logical_interfaces: [{id: t, type: tunnel, ip: 10.250.0.1/30, source: ${loops ? 'lo' : 'e'}, destination: ${loops ? '10.255.0.1' : to}}${lo('10.255.0.2')}], routes: [{prefix: 0.0.0.0/0, via: 203.0.113.1}]}
  - {id: srv, type: server, interfaces: [{id: e, ip: 10.20.0.10/24}], routes: [{prefix: 0.0.0.0/0, via: 10.20.0.1}]}
links: [{id: l1, a: "c:e", b: "hr:lan"}, {id: l2, a: "hr:wan", b: "isp:a"}, {id: l3, a: "isp:b", b: "gw:e"}, {id: l4, a: "gw:lan", b: "srv:e"}]
relations: [{id: g, protocol: ${inner}, endpoints: ["${x}:t", "${y}:t"], over: [v]}, {id: v, protocol: ${outer}, endpoints: ["${x}:${at}", "${y}:${at}"]}]
`;
};

/** Both sides, each way: the verdict, and a ping in a simulation of its own. */
const agree = (name, text, works) => {
  const out = [];
  for (const [from, to, address] of [['c', 'srv', '10.20.0.10'], ['srv', 'c:t', '10.250.0.2']]) {
    const m = model(text);
    const c = checkCommunication(m, { from, to, service: 'icmp' });
    const s = new Simulation(m);
    s.runTo(60000);
    const t = s.sendTest({ from, to: address, kind: 'icmp' });
    s.runTo(70000);
    assert.deepEqual([t.ok, c.verdict], [works, works ? 'satisfied' : 'violated'], `${name}, from ${from}: ${c.headline}`);
    out.push(c);
  }
  return out;
};

for (const outer of ['wireguard', 'openvpn', 'l2tp']) test(`GRE and IP-in-IP inside ${outer} between the same ends: the NAT's address is none of the end behind it`, () => {
  for (const inner of ['gre', 'ipip']) for (const first of ['c', 'gw']) {
    const [there] = agree(`${inner} opened by ${first}`, NET({ inner, outer, first }), false);
    assert.match(JSON.stringify(there.layers), /gw sends its packets inside v to 198\.51\.100\.2, which is no address of c/);
    assert.deepEqual(there.remedies.map((r) => r.at), [{ ref: 'iface:gw:t', field: 'destination' }]);
    // the tunnel that carries it has no such trouble, and neither has one between loopbacks
    agree(`${inner} between loopbacks, opened by ${first}`, NET({ inner, outer, first, loops: '10.255.0.2' }), true);
  }
});

test('with the inside address as the destination it works, as the remedy says: the far end hears where the outer packets come from', () => {
  for (const outer of ['wireguard', 'openvpn', 'l2tp']) agree(outer, NET({ outer, nat: SNAT, to: INSIDE }), true);
});

test('without a NAT nothing changes, and IPsec behind one still carries GRE between its own ends', () => {
  agree('routed', NET({ nat: '', to: INSIDE }), true);
  agree('IPsec', NET({ outer: 'ipsec' }), true);
});

test('an inner destination the far end does not have is no tunnel without a NAT either', () => {
  const [there] = agree('wrong loopback', NET({ nat: '', loops: '10.255.0.99' }), false);
  assert.doesNotMatch(JSON.stringify(there.layers), /a NAT translates/);
});
