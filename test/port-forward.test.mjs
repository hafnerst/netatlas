// A port forward (a DNAT row) as Trace path and the communication check decide it, paired with the simulation: the row
// comes before the device's own input rules, the forwarding rules decide the translated traffic, the inside server's
// listener takes it, and the answer has to pass the device again (analysis/trace.ts forwardOf).
import test from 'node:test';
import assert from 'node:assert/strict';
import { example, load, validate } from './helpers.mjs';

const T = load('analysis/trace.js');
const { checkCommunication } = load('analysis/communication.js');
const { Simulation } = load('analysis/sim/simulation.js');

const M = (id, dport, group, action = 'ACCEPT') => `      - {id: ${id}, s-host: ANY, s-ip: ANY, s-port: ANY, d-host: ANY, d-ip: ANY, d-port: "${dport}", p-type: TCP, dir: UNI, action: ${action}, ingress: ANY, egress: ANY, filter-group: ${group}}`;
const FORWARD = 'nat-1, nat-type: DNAT, s-host: ANY, d-host: srv, nat-ip: 203.0.113.1, translation-ip: 10.0.0.80, p-type: TCP, nat-port: 443, translation-port: 8443';
const WHOLE = 'nat-1, nat-type: DNAT, s-host: ANY, d-host: srv, nat-ip: 203.0.113.1, translation-ip: 10.0.0.80, p-type: ANY';

/** client — fw — srv; the firewall's input group denies everything, its forwarding group permits what `rows` say. */
const NET = ({ nat = FORWARD, rows = [M('cm-1', 8443, 'all')], listening = 'tcp/8443', gw = '10.0.0.1' } = {}) => `netatlas: 1
title: port forward
devices:
  - {id: client, type: server, interfaces: [{id: eth0, ip: 203.0.113.50/24}], routes: [{prefix: 0.0.0.0/0, via: 203.0.113.1}]}
  - id: fw
    type: firewall
    services: {nat: {enabled: true}}
    interfaces: [{id: wan, ip: 203.0.113.1/24}, {id: lan, ip: 10.0.0.1/24}]
    policy:
      enabled: true
      default_action: deny
      filter_groups:
        - {name: all, bind: [{at: ANY, dir: in}]}
        - {name: to-fw, kind: input, default_action: deny, bind: [{at: wan}]}
    communication_matrix:
${rows.join('\n')}
    nat_rules:
      - {id: ${nat}}
  - {id: srv, type: server, simulation: {listening: "${listening}"}, interfaces: [{id: eth0, ip: 10.0.0.80/24}], routes: [{prefix: 0.0.0.0/0, via: ${gw}}]}
  - {id: other, type: router, interfaces: [{id: lan, ip: 10.0.0.2/24}, {id: wan, ip: 203.0.113.3/24}]}
  - {id: sw, type: switch, interfaces: [{id: p1, vlans: 1}, {id: p2, vlans: 1}, {id: p3, vlans: 1}]}
  - {id: wsw, type: switch, interfaces: [{id: p1, vlans: 1}, {id: p2, vlans: 1}, {id: p3, vlans: 1}]}
links:
  - {id: l1, a: "client:eth0", b: "wsw:p1"}
  - {id: l2, a: "fw:wan", b: "wsw:p2"}
  - {id: l3, a: "other:wan", b: "wsw:p3"}
  - {id: l4, a: "fw:lan", b: "sw:p1"}
  - {id: l5, a: "srv:eth0", b: "sw:p2"}
  - {id: l6, a: "other:lan", b: "sw:p3"}
`;

const model = (text) => {
  const r = validate.loadModel(text);
  assert.deepEqual(r.errors.map((e) => e.message), []);
  return r.model;
};
/** The static verdict and the simulated test, for one connection. */
function both(m, from, to, port) {
  const c = checkCommunication(m, { from, to, service: `tcp/${port}` });
  const s = new Simulation(m);
  s.runTo(70000);
  const t = s.sendTest({ from, to, kind: 'tcp', port });
  s.runTo(s.now + 10000);
  return { c, t };
}
const layer = (c, id) => c.layers.find((l) => l.id === id);

const CASES = [
  ['permitted by the forwarding rules, though the input rules deny', {}, 443, 'satisfied'],
  ['a rule for the port asked does not permit the translated one', { rows: [M('cm-1', 443, 'all')] }, 443, 'violated', 'policy', /at fw/],
  ['the input rules do not open a forwarded port', { rows: [M('cm-1', 443, 'to-fw')] }, 443, 'violated', 'policy', /at fw/],
  ['nothing listens on the inside port', { listening: 'tcp/443' }, 443, 'violated', 'listener', /TCP 8443 at srv/],
  ['a port that is not forwarded is the input rules’ to decide', {}, 22, 'violated', 'policy', /at fw/],
  ['a whole address', { nat: WHOLE, rows: [M('cm-1', 443, 'all')], listening: 'tcp/443' }, 443, 'satisfied'],
  ['an answer that goes around the firewall is not translated back', { gw: '10.0.0.2' }, 443, 'violated', 'return', /does not pass fw/],
];
for (const [name, opts, port, verdict, at, text] of CASES) {
  test(`port forward: ${name} (static = simulated)`, () => {
    const { c, t } = both(model(NET(opts)), 'client', '203.0.113.1', port);
    assert.equal(c.verdict, verdict, c.headline);
    assert.equal(t.ok === true, verdict === 'satisfied', t.result);
    if (at) {
      assert.equal(layer(c, at).verdict, 'violated', c.headline);
      assert.match(c.headline + ' ' + layer(c, at).text, text);
    }
  });
}

test('the path goes on to the inside server, and the hop says what is translated', () => {
  const t = T.tracePath(model(NET()), { from: 'client', to: '203.0.113.1', service: 'tcp/443' });
  assert.deepEqual(t.paths[0].hops.map((h) => h.device), ['client', 'fw', 'srv']);
  assert.deepEqual(t.inside, { device: 'srv', iface: 'eth0', address: '10.0.0.80', service: { proto: 'tcp', port: 8443 } });
  assert.equal(t.dest.device, 'fw');
  const hop = t.paths[0].hops[1];
  assert.equal(hop.nat, 'dnat');
  assert.ok(hop.notes.some((n) => /^DNAT at fw \(nat-1\): 203\.0\.113\.1:443 → 10\.0\.0\.80:8443/.test(n)), hop.notes.join('\n'));
  // the answer leaves the server from the inside port and passes the firewall as an answer
  const back = T.tracePath(model(NET()), T.returnRequest(t));
  assert.deepEqual(back.paths[0].hops.map((h) => h.device), ['srv', 'fw', 'client']);
  assert.equal(back.paths[0].end.kind, 'reached');
});

test('an answer around the firewall names the remedy', () => {
  const c = checkCommunication(model(NET({ gw: '10.0.0.2' })), { from: 'client', to: '203.0.113.1', service: 'tcp/443' });
  assert.ok(c.remedies.some((r) => r.way === 'back' && r.at.ref === 'device:srv'), JSON.stringify(c.remedies));
});

test('a row that translates an address to itself ends: each device forwards a connection once', () => {
  const r = validate.loadModel(NET({ nat: FORWARD.replace('translation-ip: 10.0.0.80', 'translation-ip: 203.0.113.1').replace('translation-port: 8443', 'translation-port: 443') }));
  assert.ok(r.model);
  const t = T.tracePath(r.model, { from: 'client', to: '203.0.113.1', service: 'tcp/443' });
  assert.equal(t.paths.length, 1);
  assert.equal(t.paths[0].end.kind, 'stopped');
});

test('Internet edge: the shopper reaches the published shop through the port forward, the reverse proxy and the load balancer', () => {
  const m = model(example('dmz-services.yaml'));
  const { c, t } = both(m, 'shopper', '203.0.113.2', 443);
  assert.equal(c.verdict, 'satisfied', c.headline);
  assert.equal(t.ok, true, t.result);
  assert.ok(layer(c, 'proxy'), c.layers.map((l) => l.id).join());
});

// ---------------------------------------------------------------- hairpin NAT (services.nat.hairpin)

/** An inside client beside the server (10.0.0.50), one behind another port of the firewall (10.1.0.50), and a server at 10.0.0.80. */
const HAIRPIN = ({ hairpin = ', hairpin: true', nat = FORWARD } = {}) => `netatlas: 1
title: hairpin
devices:
  - {id: near, type: server, interfaces: [{id: eth0, ip: 10.0.0.50/24}], routes: [{prefix: 0.0.0.0/0, via: 10.0.0.1}]}
  - {id: far, type: server, interfaces: [{id: eth0, ip: 10.1.0.50/24}], routes: [{prefix: 0.0.0.0/0, via: 10.1.0.1}]}
  - id: gw
    type: router
    services: {nat: {enabled: true${hairpin}}}
    interfaces: [{id: wan, ip: 203.0.113.1/24}, {id: lan, ip: 10.0.0.1/24}, {id: lab, ip: 10.1.0.1/24}]
    nat_rules:
      - {id: ${nat}}
  - {id: srv, type: server, simulation: {listening: "tcp/8443, tcp/443"}, interfaces: [{id: eth0, ip: 10.0.0.80/24}], routes: [{prefix: 0.0.0.0/0, via: 10.0.0.1}]}
  - {id: sw, type: switch, interfaces: [{id: p1, vlans: 1}, {id: p2, vlans: 1}, {id: p3, vlans: 1}]}
links:
  - {id: l1, a: "near:eth0", b: "sw:p1"}
  - {id: l2, a: "srv:eth0", b: "sw:p2"}
  - {id: l3, a: "gw:lan", b: "sw:p3"}
  - {id: l4, a: "far:eth0", b: "gw:lab"}
`;

for (const nat of [FORWARD, WHOLE]) {
  for (const from of ['near', 'far']) {
    test(`hairpin NAT: ${from} reaches the server at its outside address only with hairpin (${nat === WHOLE ? 'whole address' : 'one port'}; static = simulated)`, () => {
      const on = both(model(HAIRPIN({ nat })), from, '203.0.113.1', 443);
      assert.equal(on.c.verdict, 'satisfied', on.c.headline);
      assert.equal(on.t.ok, true, on.t.result);
      assert.equal(on.c.trace.inside.device, 'srv');
      for (const hairpin of ['', ', hairpin: false']) {
        const off = both(model(HAIRPIN({ nat, hairpin })), from, '203.0.113.1', 443);
        assert.notEqual(off.c.verdict, 'satisfied', off.c.headline);
        assert.notEqual(off.t.ok, true, off.t.result);
      }
    });
  }
}

test('hairpin NAT: the source is translated only when the traffic leaves where it came in, and the hop says both', () => {
  const m = model(HAIRPIN());
  const hop = (from) => T.tracePath(m, { from, to: '203.0.113.1', service: 'tcp/443' }).paths[0].hops.find((h) => h.device === 'gw');
  assert.deepEqual([hop('near').nat, hop('near').natTo, hop('near').forward.to], ['snat', '10.0.0.1', '10.0.0.80']);
  assert.ok(hop('near').notes.some((n) => /^Hairpin NAT: source 10\.0\.0\.50 → 10\.0\.0\.1/.test(n)));
  assert.equal(hop('far').nat, 'dnat');
  const s = new Simulation(m);
  s.runTo(70000);
  s.sendTest({ from: 'near', to: '203.0.113.1', kind: 'tcp', port: 443 });
  s.runTo(s.now + 10000);
  assert.ok(s.events().some((e) => e.device === 'gw' && e.what === 'Hairpin NAT'));
});

test('a trace without a service says which ports the device forwards', () => {
  const t = T.tracePath(model(NET()), { from: 'client', to: '203.0.113.1' });
  assert.match(t.paths[0].hops[1].notes.join('\n'), /fw forwards tcp\/443 to 10\.0\.0\.80:8443 \(nat-1\): give the service to follow it there/);
  // a device that forwards nothing there says nothing
  assert.doesNotMatch(T.tracePath(model(HAIRPIN({ hairpin: '' })), { from: 'near', to: '203.0.113.1' }).paths[0].hops.flatMap((h) => h.notes).join('\n'), /give the service/);
});

// Tunnels through NAT: an outer packet that answers a translated one is translated back, like any reply; one for a tunnel
// of the NAT router's own is decapsulated there.

/**
 * pc, laptop — hr (source NAT) — isp — gw — srv. `own`: hr ends a tunnel to gw for its LAN. `client`: the laptop ends one
 * of its own to gw, through hr's NAT. gw's end of the laptop's tunnel has an address only for WireGuard, whose data takes
 * its UDP header then; for IPsec it has none, so IKE is not simulated (it would answer the laptop's private address).
 */
const TUNNEL_NET = ({ protocol, own = false, client = true }) => `netatlas: 1
title: tunnels through nat
networks:
  - {id: home, cidr: 192.168.1.0/24}
devices:
  - {id: isp, type: router, interfaces: [{id: home, ip: 198.51.100.1/24}, {id: co, ip: 203.0.113.1/30}]}
  - id: hr
    type: router
    services: {nat: {enabled: true}}
    interfaces: [{id: wan, ip: 198.51.100.20/24}, {id: lan, ip: 192.168.1.1/24}]
${own ? '    logical_interfaces: [{id: tun-gw, type: tunnel, ip: 10.250.1.1/30, source: wan, destination: 203.0.113.2}]\n' : ''}    routes: [{prefix: 0.0.0.0/0, via: 198.51.100.1}${own ? ', {prefix: 10.20.0.0/24, interface: tun-gw}' : ''}]
    nat_rules:
      - {id: nat-1, nat-type: SNAT, s-host: home, d-host: ANY, translation-ip: wan, p-type: ANY, network-interface: lan}
  - {id: pc, type: server, interfaces: [{id: eth0, ip: 192.168.1.20/24}], routes: [{prefix: 0.0.0.0/0, via: 192.168.1.1}]}
  - id: laptop
    type: endpoint
    interfaces: [{id: eth0, ip: 192.168.1.10/24}]
${client ? '    logical_interfaces: [{id: vpn0, type: tunnel, ip: 10.250.0.11/32, source: eth0, destination: 203.0.113.2}]\n' : ''}    routes: [{prefix: 0.0.0.0/0, via: 192.168.1.1}${client ? ', {prefix: 10.20.0.0/24, interface: vpn0}' : ''}]
  - id: gw
    type: router
    interfaces: [{id: wan, ip: 203.0.113.2/30}, {id: lan, ip: 10.20.0.1/24}]
    logical_interfaces:
      - {id: tun-laptop, type: tunnel, ${protocol === 'wireguard' ? 'ip: 10.250.2.1/32, ' : ''}source: wan, destination: 198.51.100.20}
${own ? '      - {id: tun-hr, type: tunnel, ip: 10.250.1.2/30, source: wan, destination: 198.51.100.20}\n' : ''}    routes: [{prefix: 0.0.0.0/0, via: 203.0.113.1}, {prefix: 10.250.0.11/32, interface: tun-laptop}${own ? ', {prefix: 192.168.1.0/24, interface: tun-hr}' : ''}]
  - {id: srv, type: server, simulation: {listening: "tcp/443"}, interfaces: [{id: eth0, ip: 10.20.0.10/24}], routes: [{prefix: 0.0.0.0/0, via: 10.20.0.1}]}
  - {id: sw, type: switch, interfaces: [{id: p1, vlans: 1}, {id: p2, vlans: 1}, {id: p3, vlans: 1}]}
links:
  - {id: l1, a: "pc:eth0", b: "sw:p1"}
  - {id: l2, a: "laptop:eth0", b: "sw:p2"}
  - {id: l3, a: "hr:lan", b: "sw:p3"}
  - {id: l4, a: "hr:wan", b: "isp:home"}
  - {id: l5, a: "isp:co", b: "gw:wan"}
  - {id: l6, a: "gw:lan", b: "srv:eth0"}
relations:
  - {id: vpn-laptop, protocol: ${protocol}, endpoints: [${client ? '"laptop:vpn0", ' : 'laptop, '}"gw:tun-laptop"]}
${own ? `  - {id: vpn-hr, protocol: ${protocol}, endpoints: ["hr:tun-gw", "gw:tun-hr"]}\n` : ''}`;

for (const protocol of ['wireguard', 'ipsec']) {
  // WireGuard's data is UDP 51820, IPsec's behind a NAT UDP 4500: source NAT translates both by their ports
  test(`a ${protocol} client behind source NAT gets its answers (static = simulated)`, () => {
    const m = model(TUNNEL_NET({ protocol }));
    const { c, t } = both(m, 'laptop', '10.20.0.10', 443);
    assert.equal(c.verdict, 'satisfied', c.headline);
    assert.equal(t.ok, true, t.result);
    const s = new Simulation(m);
    s.runTo(70000);
    s.sendTest({ from: 'laptop', to: '10.20.0.10', kind: 'tcp', port: 443 });
    s.runTo(s.now + 10000);
    const back = s.events().find((e) => e.device === 'hr' && e.what === 'NAT reply');
    assert.ok(back, 'hr translates the outer packet back');
    assert.match(back.detail, /destination 198\.51\.100\.20 → 192\.168\.1\.10/);
  });

  test(`a NAT router decapsulates its own ${protocol} tunnel (static = simulated)`, () => {
    const { c, t } = both(model(TUNNEL_NET({ protocol, own: true, client: false })), 'pc', '10.20.0.10', 443);
    assert.equal(c.verdict, 'satisfied', c.headline);
    assert.equal(t.ok, true, t.result);
  });
}

// (ESP only: a WireGuard client would share UDP 51820 with the router's handshake, and translation reserves no port for the
// device's own traffic)
test('a NAT router keeps its own ESP tunnel beside an inside host that sends ESP to the same peer', () => {
  // (the laptop's packets put the same outside address, peer and "no ports" into hr's translations)
  const s = new Simulation(model(TUNNEL_NET({ protocol: 'ipsec', own: true })));
  s.runTo(70000);
  s.sendTest({ from: 'laptop', to: '10.20.0.10', kind: 'tcp', port: 443 });
  s.runTo(s.now + 10000);
  assert.ok(s.events().some((e) => e.device === 'hr' && e.what === 'PAT' && /192\.168\.1\.10:4500 → 198\.51\.100\.20:\d+ .*\(TCP \[S\]/.test(e.detail)), 'the laptop\u2019s ESP, in UDP 4500, passed hr\u2019s NAT');
  const t = s.sendTest({ from: 'pc', to: '10.20.0.10', kind: 'tcp', port: 443 });
  s.runTo(s.now + 10000);
  assert.equal(t.ok, true, t.result);
});

/** TUNNEL_NET with a second client behind hr, with its own tunnel at gw. */
const TWO_CLIENTS = (protocol) => TUNNEL_NET({ protocol })
  .replace('  - {id: srv,', `  - id: lap2
    type: endpoint
    interfaces: [{id: eth0, ip: 192.168.1.12/24}]
    logical_interfaces: [{id: vpn0, type: tunnel, ip: 10.250.0.12/32, source: eth0, destination: 203.0.113.2}]
    routes: [{prefix: 0.0.0.0/0, via: 192.168.1.1}, {prefix: 10.20.0.0/24, interface: vpn0}]
  - {id: srv,`)
  .replace('{id: tun-laptop, type: tunnel,', '{id: tun-lap2, type: tunnel, ip: 10.250.2.2/32, source: wan, destination: 198.51.100.20}\n      - {id: tun-laptop, type: tunnel,')
  .replace('{prefix: 10.250.0.11/32, interface: tun-laptop}', '{prefix: 10.250.0.11/32, interface: tun-laptop}, {prefix: 10.250.0.12/32, interface: tun-lap2}')
  .replace('{id: p3, vlans: 1}]', '{id: p3, vlans: 1}, {id: p4, vlans: 1}]')
  .replace('relations:', '  - {id: l9, a: "lap2:eth0", b: "sw:p4"}\nrelations:')
  .trimEnd() + `\n  - {id: vpn-lap2, protocol: ${protocol}, endpoints: ["lap2:vpn0", "gw:tun-lap2"]}\n`;

/** A TCP connection to the server from each of the sources at once. */
function together(text, sources) {
  const s = new Simulation(model(text));
  s.runTo(70000);
  const tests = sources.map((from) => s.sendTest({ from, to: '10.20.0.10', kind: 'tcp', port: 443 }));
  s.runTo(s.now + 10000);
  for (const [k, t] of tests.entries()) assert.equal(t.ok, true, `${sources[k]}: ${t.result}`);
}

test('two WireGuard peers behind one NAT address each get their own answers', () => {
  together(TWO_CLIENTS('wireguard'), ['laptop', 'lap2']);
});

test('a WireGuard client behind a router with its own WireGuard tunnel to the same gateway: both work', () => {
  together(TUNNEL_NET({ protocol: 'wireguard', own: true }), ['laptop', 'pc']);
});

/** A client on the internet and a VPN server behind a router that only forwards ports to it. */
const FORWARDED = (protocol, rule) => `netatlas: 1
title: tunnel behind a port forward
devices:
  - id: laptop
    type: endpoint
    interfaces: [{id: eth0, ip: 198.51.100.10/24}]
    logical_interfaces: [{id: vpn0, type: tunnel, ip: 10.250.0.2/30, source: eth0, destination: 203.0.113.2}]
    routes: [{prefix: 0.0.0.0/0, via: 198.51.100.1}, {prefix: 10.20.0.0/24, interface: vpn0}]
  - {id: isp, type: router, interfaces: [{id: home, ip: 198.51.100.1/24}, {id: co, ip: 203.0.113.1/30}]}
  - id: edge
    type: router
    services: {nat: {enabled: true}}
    interfaces: [{id: wan, ip: 203.0.113.2/30}, {id: lan, ip: 10.0.0.1/24}]
    routes: [{prefix: 0.0.0.0/0, via: 203.0.113.1}]
    nat_rules:
      - {id: nat-1, nat-type: DNAT, s-host: ANY, d-host: vpn, nat-ip: 203.0.113.2, translation-ip: 10.0.0.2, ${rule}}
  - id: vpn
    type: router
    interfaces: [{id: wan, ip: 10.0.0.2/24}, {id: lan, ip: 10.20.0.1/24}]
    logical_interfaces: [{id: tun, type: tunnel, ip: 10.250.0.1/30, source: wan, destination: 198.51.100.10}]
    routes: [{prefix: 0.0.0.0/0, via: 10.0.0.1}, {prefix: 10.250.0.2/32, interface: tun}]
  - {id: srv, type: server, simulation: {listening: "tcp/443"}, interfaces: [{id: eth0, ip: 10.20.0.10/24}], routes: [{prefix: 0.0.0.0/0, via: 10.20.0.1}]}
links:
  - {id: l1, a: "laptop:eth0", b: "isp:home"}
  - {id: l2, a: "isp:co", b: "edge:wan"}
  - {id: l3, a: "edge:lan", b: "vpn:wan"}
  - {id: l4, a: "vpn:lan", b: "srv:eth0"}
relations:
  - {id: t, protocol: ${protocol}, endpoints: ["laptop:vpn0", "vpn:tun"]}
`;

for (const [protocol, rule] of [['wireguard', 'p-type: UDP, nat-port: 51820, translation-port: 51820'], ['gre', 'p-type: ANY'], ['ipsec', 'p-type: ANY']]) {
  test(`a port forward takes a ${protocol} tunnel's outer packets to the server behind it (static = simulated)`, () => {
    const { c, t } = both(model(FORWARDED(protocol, rule)), 'laptop', '10.20.0.10', 443);
    assert.equal(c.verdict, 'satisfied', c.headline);
    assert.equal(t.ok, true, t.result);
  });
}

test('two IPsec peers behind one NAT address, and one behind a router with its own tunnel, get their answers at the same time', () => {
  together(WITH_IKE(TWO_CLIENTS('ipsec')), ['laptop', 'lap2']);
  together(WITH_IKE(TUNNEL_NET({ protocol: 'ipsec', own: true })), ['laptop', 'pc']);
});

test('a port forward for another port takes no tunnel packet', () => {
  const { t } = both(model(FORWARDED('wireguard', 'p-type: UDP, nat-port: 1194, translation-port: 51820')), 'laptop', '10.20.0.10', 443);
  assert.notEqual(t.ok, true, t.result);
});

test('a router that has no such tunnel takes nothing out of a tunnel packet sent to its address', () => {
  // (no port forward, and edge routes the inner destination: taking the packet out there would carry the traffic in clear)
  const text = FORWARDED('ipip', 'p-type: UDP, nat-port: 1194, translation-port: 1194')
    .replace('routes: [{prefix: 0.0.0.0/0, via: 203.0.113.1}]', 'routes: [{prefix: 0.0.0.0/0, via: 203.0.113.1}, {prefix: 10.20.0.0/24, via: 10.0.0.2}]');
  const s = new Simulation(model(text));
  s.runTo(70000);
  const t = s.sendTest({ from: 'laptop', to: '10.20.0.10', kind: 'tcp', port: 443 });
  s.runTo(s.now + 10000);
  assert.notEqual(t.ok, true, t.result);
  assert.ok(s.events().some((e) => e.device === 'edge' && /it has no tunnel that ends this/.test(e.detail)));
});

test('a tunnel end without an address still sends its keepalives, so a NAT before the other end stays open to it', () => {
  for (const protocol of ['wireguard', 'gre', 'openvpn', 'l2tp']) {
    const text = TUNNEL_NET({ protocol }).replace('ip: 10.250.2.1/32, ', '');
    const s = new Simulation(model(text));
    s.runTo(70000);
    const t = s.sendTest({ from: 'srv', to: '10.250.0.11', kind: 'icmp' });
    s.runTo(s.now + 10000);
    assert.equal(t.ok, true, `${protocol}: ${t.result}`);
  }
});

/** gw's end of the laptop's IPsec tunnel has an address too, so IKE is simulated on every tunnel. */
const WITH_IKE = (text) => text.replace('{id: tun-laptop, type: tunnel, ', '{id: tun-laptop, type: tunnel, ip: 10.250.2.1/32, ');

/** The IKE sessions are up, and each source in turn gets its answer. */
function inTurn(text, sources, sessions) {
  const s = new Simulation(model(text));
  s.runTo(70000);
  for (const [dev, peer] of sessions) assert.equal((s.sessions(dev, 'ipsec').find((x) => x.peer === peer) || {}).state, 'Established', `${dev} → ${peer}`);
  for (const from of sources) {
    const t = s.sendTest({ from, to: '10.20.0.10', kind: 'tcp', port: 443 });
    s.runTo(s.now + 10000);
    assert.equal(t.ok, true, `${from}: ${t.result}`);
  }
}

test('two IPsec clients behind one NAT address both set up IKE, and each gets its answers', () => {
  inTurn(WITH_IKE(TWO_CLIENTS('ipsec')), ['laptop', 'lap2', 'laptop'], [['laptop', 'gw'], ['lap2', 'gw']]);
});

test('a router keeps its own IPsec tunnel’s IKE beside a client behind it with one to the same gateway, and both get their answers', () => {
  // (the router's own ESP goes without UDP, the client's behind it in UDP 4500: from ports of its own, as the router uses 500 and 4500)
  inTurn(WITH_IKE(TUNNEL_NET({ protocol: 'ipsec', own: true })), ['pc', 'laptop', 'pc'], [['hr', 'gw'], ['laptop', 'gw']]);
});
