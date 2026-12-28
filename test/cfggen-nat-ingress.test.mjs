// CFGGEN-D, NAT values and the "came through IPsec" ingress: exemptions (NO_NAT), masquerade, every protocol, and
// `ingress: ipsec:<peer>` — each decided the same by the path trace and the simulation, and exported.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { load, validate } from './helpers.mjs';

const S = load('analysis/sim/simulation.js');
const T = load('analysis/trace.js');
const N = load('analysis/nat.js');
const P = load('analysis/policy.js');
const DC = load('analysis/device-config.js');
const { parseAddress } = load('model/ip.js');

const problems = (t, k) => validate.loadModel(t)[k].map((e) => `${e.path}: ${e.message}`);
const model = (t) => {
  const r = validate.loadModel(t);
  assert.deepEqual(r.errors.map((e) => `${e.path}: ${e.message}`), []);
  return r.model;
};
const plain = (m, id) => DC.dcPlain(DC.buildDeviceConfig(m, id).config);

// ------------------------------------------------------------ NAT

const NET = (rows, wan = 'ip: 203.0.113.1/24') => `netatlas: 1
title: nat
devices:
  - {id: pc, type: server, simulation: {listening: "tcp/443"}, interfaces: [{id: eth0, ip: 192.168.1.10/24}], routes: [{prefix: 0.0.0.0/0, via: 192.168.1.1}]}
  - id: gw
    type: router
    services: {nat: {enabled: true}}
    interfaces: [{id: lan, ip: 192.168.1.1/24}, {id: wan, ${wan}}]
    nat_rules:
${rows.map((r, k) => `      - {id: nat-${k + 1}, ${r}}`).join('\n')}
  - {id: inet, type: server, simulation: {listening: "tcp/443"}, interfaces: [{id: eth0, ip: [203.0.113.50/24, 203.0.113.51/24]}], routes: [{prefix: 0.0.0.0/0, via: 203.0.113.1}]}
links:
  - {id: l1, a: "pc:eth0", b: "gw:lan"}
  - {id: l2, a: "gw:wan", b: "inet:eth0"}
networks:
  - {id: lan-net, cidr: 192.168.1.0/24}
  - {id: far, cidr: 203.0.113.50/32}
`;
const PAT = (x = 'translation-ip: wan, p-type: ANY') => `nat-type: SNAT, s-host: lan-net, d-host: ANY, ${x}, network-interface: lan`;
const EXEMPT = (d = '203.0.113.50/32', x = '') => `nat-type: NO_NAT, s-host: lan-net, d-host: ${d}, p-type: ANY, network-interface: lan${x}`;

/** What the simulation and the trace each say of the source NAT at gw for one packet. */
function both(m, to, kind = 'tcp', from = 'pc') {
  const s = new S.Simulation(m);
  s.runTo(3000);
  const t = s.sendTest({ from, to, kind, ...(kind === 'icmp' ? {} : { port: 443 }) });
  s.runTo(s.now + 6000);
  const ev = s.events().filter((e) => e.device === 'gw');
  const tr = T.tracePath(m, { from, to, service: kind === 'icmp' ? 'icmp' : `${kind}/443` });
  const notes = tr.paths[0].hops.flatMap((h) => h.notes);
  return {
    ok: t.ok,
    result: t.result,
    ev,
    path: tr.paths[0],
    sim: ev.some((e) => e.what === 'PAT' || e.what === 'SNAT') ? 'nat' : ev.some((e) => e.what === 'NO_NAT') ? 'exempt' : 'none',
    trace: notes.some((n) => /^(PAT|SNAT): /.test(n)) ? 'nat' : notes.some((n) => /NO_NAT/.test(n)) ? 'exempt' : 'none',
    notes,
  };
}

test('masquerade: translation-ip names an interface; the row translates to its address, TCP and ICMP with p-type ANY', () => {
  const m = model(NET([PAT()]));
  for (const kind of ['tcp', 'icmp']) {
    const r = both(m, '203.0.113.50', kind);
    assert.deepEqual([r.sim, r.trace, r.ok], ['nat', 'nat', true], `${kind}: ${r.result}`);
    assert.ok(r.notes.some((n) => /→ 203\.0\.113\.1 /.test(n)), r.notes.join('\n'));
  }
  // TCP only: ICMP leaves as it is
  const tcp = both(model(NET([PAT('translation-ip: wan, p-type: TCP')])), '203.0.113.50', 'icmp');
  assert.deepEqual([tcp.sim, tcp.trace], ['none', 'none']);
  // the export says the interface, as written
  const nat = plain(m, 'gw').nat_rules[0];
  assert.equal(nat['translation-ip'], 'wan');
});

test('masquerade: an address obtained by DHCP is the one the interface has then', () => {
  const t = NET([PAT()], 'ipv4: dhcp').replace('cidr: 203.0.113.50/32', 'cidr: 203.0.113.0/24').replace('type: server, simulation: {listening: "tcp/443"}, interfaces: [{id: eth0, ip: [203', 'type: server, services: {dhcp: {scopes: [{network: far, range: 203.0.113.100-203.0.113.110, gateway: 203.0.113.50, dns: [203.0.113.50]}]}}, simulation: {listening: "tcp/443"}, interfaces: [{id: eth0, ip: [203');
  const m = model(t);
  const s = new S.Simulation(m);
  s.runTo(30000);
  const r = s.sendTest({ from: 'pc', to: '203.0.113.50', kind: 'tcp', port: 443 });
  s.runTo(s.now + 6000);
  assert.equal(r.ok, true, r.result);
  assert.ok(s.events().some((e) => e.device === 'gw' && e.what === 'PAT' && /203\.0\.113\.10\d/.test(e.detail)), 'the leased address');
});

test('NO_NAT: what it matches is not translated and no later row is tried; the rest is; in both', () => {
  for (const d of ['203.0.113.50/32', 'far']) {
    const m = model(NET([EXEMPT(d), PAT()]));
    const a = both(m, '203.0.113.50');
    assert.deepEqual([a.sim, a.trace, a.ok], ['exempt', 'exempt', true], `${d}: ${a.result}`);
    const b = both(m, '203.0.113.51');
    assert.deepEqual([b.sim, b.trace], ['nat', 'nat'], d);
    // the export has the networks behind the names
    assert.deepEqual(plain(m, 'gw').nat_rules[0]['d-prefix'], ['203.0.113.50/32']);
  }
  // the order decides: below the translation it exempts nothing
  const late = both(model(NET([PAT(), EXEMPT()])), '203.0.113.50');
  assert.deepEqual([late.sim, late.trace], ['nat', 'nat']);
  // a way out: only what leaves there
  const away = both(model(NET([EXEMPT('ANY', ', translation-ip: lan'), PAT()])), '203.0.113.50');
  assert.deepEqual([away.sim, away.trace], ['nat', 'nat']);
});

test('NO_NAT that can’t be evaluated: what its other cells fit stays untranslated, and it is said', () => {
  const text = NET([EXEMPT('partner-lan'), PAT()]);
  const m = model(text);
  assert.ok(problems(text, 'warnings').some((x) => /d-host: "partner-lan" stands for no IPv4 address or network/.test(x)));
  const r = both(m, '203.0.113.50');
  assert.notEqual(r.sim, 'nat');
  assert.equal(r.trace, 'exempt');
  assert.ok(r.ev.some((e) => e.what === 'NAT not simulated'), 'the simulation says it');
  assert.ok(r.notes.some((n) => /can't be evaluated/.test(n)));
  assert.equal(N.natNotSimulated(N.natOf(m, 'gw')).length, 1);
});

test('DNAT with p-type ANY forwards the whole address, for every protocol, and the replies carry the published one', () => {
  const m = model(NET(['nat-type: DNAT, s-host: ANY, d-host: pc, nat-ip: 203.0.113.1, translation-ip: 192.168.1.10, p-type: ANY']));
  for (const kind of ['tcp', 'icmp']) {
    const r = both(m, '203.0.113.1', kind, 'inet');
    assert.equal(r.ok, true, `${kind}: ${r.result}`);
    assert.ok(r.ev.some((e) => e.what === 'DNAT' && /every protocol/.test(e.detail)), kind);
    assert.equal(r.path.hops.filter((h) => h.forward).length, 1, kind);
    assert.deepEqual([r.path.end.kind, r.path.end.device], ['reached', 'pc'], kind);
  }
});

test('NAT cells: what is refused, and what an exemption and p-type ANY leave empty', () => {
  const err = (row) => problems(NET([row]), 'errors').filter((x) => /nat_rules/.test(x)).join('\n');
  assert.equal(err(PAT()), '');
  assert.equal(err(EXEMPT()), '');
  assert.match(err(PAT('translation-ip: wan9, p-type: ANY')), /"wan9" is no IPv4 address and no interface of gw/);
  assert.match(err(EXEMPT('ANY', ', translation-ip: 203.0.113.1')), /a NO_NAT row translates to nothing/);
  assert.match(err(EXEMPT('ANY', ', nat-port: 443')), /nat-port doesn't apply to a NO_NAT rule/);
  assert.match(err('nat-type: DNAT, s-host: ANY, d-host: pc, nat-ip: 203.0.113.1, translation-ip: 192.168.1.10, p-type: ANY, nat-port: 443'), /nat-port doesn't apply with p-type ANY/);
  assert.match(err('nat-type: DNAT, s-host: ANY, d-host: pc, nat-ip: 203.0.113.1, translation-ip: lan, p-type: ANY'), /translation-ip/);
  // an exemption has no warnings of empty address cells
  assert.deepEqual(problems(NET([EXEMPT()]), 'warnings').filter((x) => /nat_rules/.test(x)), []);
});

// ------------------------------------------------------------ ingress: ipsec:<peer>

const VPN = (peer, ingress = 'ipsec:b1', zones = '') => `netatlas: 1
title: v
devices:
  - id: hq
    type: firewall
    services:
      vpn:
        operation: site_to_site
        technology: ipsec
        tunnels: [t0]
        protected: [10.1.0.0/16]
        ipsec: {peers: [{name: b1, ike_version: 2, auth: psk, psk: "vault:vpn/b1", encryption: aes-256-gcm, dh_group: 19, ${peer}}]}
    interfaces: [{id: wan, ip: 203.0.113.2/30}, {id: lan, ip: 10.1.0.1/16}]
    logical_interfaces: [{id: t0, type: tunnel, ip: 169.254.0.1/30, source: wan, destination: 198.51.100.2}]
    policy: {enabled: true, default_action: deny, stateful: false${zones}, filter_groups: [{name: all, kind: forward}]}
    communication_matrix:
      - {id: cm-1, s-ip: ANY, d-ip: 10.1.0.0/16, s-port: ANY, d-port: "443", p-type: TCP, dir: UNI, action: ACCEPT, filter-group: all, ingress: "${ingress}", egress: lan}
`;
const TUNNEL = 'tunnel: t0';
const SUBNETS = 'local: 203.0.113.2, remote: 198.51.100.2, local_subnets: [10.1.0.0/16], remote_subnets: [10.2.0.0/16]';
const decide = (m, inIface, src) => P.policyDecision(m, m.devices.find((d) => d.id === 'hq'), { proto: 'tcp', dport: 443, sport: 50000, src: parseAddress(src), dst: parseAddress('10.1.0.9'), inIface, outIface: 'lan' });

test('ipsec:<peer> with a tunnel interface: what came in there, and nothing else', () => {
  const m = model(VPN(TUNNEL));
  assert.equal(decide(m, 't0', '10.2.0.9').permit, true);
  assert.equal(decide(m, 't0', '10.2.0.9').ruleId, 'cm-1');
  assert.equal(decide(m, 'wan', '10.2.0.9').permit, false, 'the same packet in the clear');
  assert.equal(plain(m, 'hq').communication_matrix[0].ingress, 'ipsec:b1');
});

test('ipsec:<peer>, end to end: a branch behind the tunnel gets in, the same service from outside does not; in both', () => {
  const site = `  - id: br
    type: router
    interfaces: [{id: wan, ip: 203.0.113.1/30}, {id: lan, ip: 10.2.0.1/16}, {id: out, ip: 10.9.0.1/16}]
    logical_interfaces: [{id: t0, type: tunnel, ip: 169.254.0.2/30, source: wan, destination: 203.0.113.2}]
    routes: [{prefix: 10.1.0.0/16, via: ${'VIA'}}]
  - {id: far, type: endpoint, interfaces: [{id: eth0, ip: 10.2.0.9/16}], routes: [{prefix: 0.0.0.0/0, via: 10.2.0.1}]}
  - {id: srv, type: server, simulation: {listening: "tcp/443"}, interfaces: [{id: eth0, ip: 10.1.0.9/16}], routes: [{prefix: 0.0.0.0/0, via: 10.1.0.1}]}
links:
  - {id: l1, a: "hq:wan", b: "br:wan"}
  - {id: l2, a: "br:lan", b: "far:eth0"}
  - {id: l3, a: "hq:lan", b: "srv:eth0"}
`;
  for (const [via, back, want] of [['169.254.0.1', '169.254.0.2', true], ['203.0.113.2', '203.0.113.1', false]]) {
    const text = VPN(TUNNEL).replace('destination: 198.51.100.2', 'destination: 203.0.113.1').replace('stateful: false', 'stateful: true').replace('    policy: {', `    routes: [{prefix: 10.2.0.0/16, via: ${back}}]\n    policy: {`) + site.replace('VIA', via);
    const m = model(text);
    const s = new S.Simulation(m);
    s.runTo(3000);
    const t = s.sendTest({ from: 'far', to: '10.1.0.9', kind: 'tcp', port: 443 });
    s.runTo(s.now + 8000);
    const end = T.tracePath(m, { from: 'far', to: '10.1.0.9', service: 'tcp/443' }).paths[0].end;
    assert.deepEqual([t.ok, end.kind === 'reached'], [want, want], `${via}: ${t.result} / ${JSON.stringify(end)}`);
  }
});

test('ipsec:<peer> without a tunnel interface is never taken as a match: undecided between its subnets, else no', () => {
  const m = model(VPN(SUBNETS));
  const d = decide(m, 'wan', '10.2.0.9');
  assert.equal(d.undecidedBy, 'not-evaluated', JSON.stringify(d));
  assert.match(d.text, /whether it came through ipsec:b1's tunnel is not known/);
  for (const [i, src] of [['wan', '10.9.0.9'], ['t0', '10.2.0.9']]) {
    const x = decide(m, i, src);
    assert.deepEqual([x.permit, x.undecidedBy], [false, undefined], `${i} ${src}`);
  }
});

test('ipsec:<peer>: an unknown peer, a zone of that name, and the egress are errors', () => {
  const err = (t) => problems(t, 'errors').join('\n');
  assert.match(err(VPN(TUNNEL, 'ipsec:b2')), /ingress: hq has no IPsec peer "b2"/);
  assert.match(err(VPN(TUNNEL, 'ipsec:b1', ', zones: [{name: "ipsec:b1", interfaces: [wan]}]')), /is how a row's ingress names an IPsec peer of "hq"/);
  assert.match(err(VPN(TUNNEL).replace('egress: lan', 'egress: "ipsec:b1"')), /egress: ipsec:<peer> says where traffic came from/);
});
