// DHCPv4 client rules of RFC 2131 (analysis/sim/netsvc.ts): an unanswered DHCPREQUEST is sent again with
// the DISCOVER's backoff (§4.1) before the exchange starts over; a renewing or rebinding REQUEST carries
// the address in ciaddr and no requested-IP option (Table 5).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { load, model } from './helpers.mjs';

const S = load('analysis/sim/simulation.js');
const LAN = (lease = '2min') => `netatlas: 1
devices:
  - {id: srv, type: server, interfaces: [{id: eth0, ip: 10.0.0.10/24}], services: {dhcp: {scopes: [{network: lan, range: 10.0.0.100-10.0.0.110, gateway: 10.0.0.1, dns: [10.0.0.10], lease: ${lease}}]}}}
  - {id: pc, type: endpoint, interfaces: [{id: eth0, ipv4: dhcp}]}
  - {id: sw, type: switch, interfaces: [{id: p1, vlans: 1}, {id: p2, vlans: 1}]}
links:
  - {id: a, a: "srv:eth0", b: "sw:p1"}
  - {id: b, a: "pc:eth0", b: "sw:p2"}
networks:
  - {id: lan, cidr: 10.0.0.0/24}
`;
const msgs = (s, type) => s.events().filter((e) => e.kind === 'message' && e.device === 'pc' && e.what === type);

test('an unanswered DHCPREQUEST is sent again after 4 s, then the lease is taken: no new DISCOVER', () => {
  const s = new S.Simulation(model(LAN()));
  let lost = 0;
  s.engine.impair = (link, f) => (link === 'b' && f.msg.protocol === 'dhcp' && f.msg.type === 'DHCPREQUEST' && lost++ === 0 ? { lose: true } : null);
  s.runTo(30000);
  const req = msgs(s, 'DHCPREQUEST').filter((e) => !/renew|rebind/.test(e.detail));
  assert.equal(req.length, 2, req.map((e) => e.detail).join('\n'));
  assert.match(req[1].detail, /sent again, 2/);
  assert.ok(Math.abs(req[1].t - req[0].t - 4000) < 1, String(req[1].t - req[0].t));
  assert.equal(msgs(s, 'DHCPDISCOVER').length, 1);
  assert.equal(s.leases().length, 1);
});

test('REQUESTs go on with the backoff 4, 8 s; with the retries used up the exchange starts over', () => {
  const s = new S.Simulation(model(LAN()));
  s.engine.impair = (link, f) => (link === 'b' && f.msg.protocol === 'dhcp' && f.msg.type === 'DHCPREQUEST' ? { lose: true } : null);
  s.runTo(80000);
  const req = msgs(s, 'DHCPREQUEST');
  assert.deepEqual(req.slice(0, 4).map((e, i, a) => (i ? Math.round((e.t - a[i - 1].t) / 1000) : 0)), [0, 4, 8, 16]);
  assert.ok(msgs(s, 'DHCPDISCOVER').length >= 2, 'after the fourth REQUEST it starts again with a DISCOVER');
});

test('a renewing REQUEST has ciaddr and no requested-IP option; the server still renews it', () => {
  const s = new S.Simulation(model(LAN('2min')));
  const seen = [];
  s.engine.impair = (link, f) => {
    if (f.msg.protocol === 'dhcp' && f.msg.type === 'DHCPREQUEST') seen.push({ renew: /renew|rebind/.test(f.msg.label), d: f.msg.data });
    return null;
  };
  s.runTo(70000);
  const first = seen.find((x) => !x.renew);
  assert.ok(first.d.requested && !first.d.ciaddr, 'SELECTING: requested-IP, no ciaddr');
  const renew = seen.find((x) => x.renew);
  assert.ok(renew, 'a renewal was sent');
  assert.equal(renew.d.requested, undefined);
  assert.match(renew.d.ciaddr, /^10\.0\.0\.1\d\d$/);
  assert.equal(msgs(s, 'DHCPDISCOVER').length, 1);
  assert.ok(s.events().some((e) => e.what === 'Renewed'));
});

const PROBE = (probe, dup) => `netatlas: 1
devices:
  - {id: srv, type: server, interfaces: [{id: eth0, ip: 10.0.0.10/24}], services: {dhcp: {scopes: [{network: lan, range: 10.0.0.100-10.0.0.110, gateway: 10.0.0.1, dns: [10.0.0.10], lease: 1h}]}}}
  - {id: pc, type: endpoint, interfaces: [{id: eth0, ipv4: dhcp${probe ? ', simulation: {arp_probe: on}' : ''}}]}
${dup ? '  - {id: dup, type: endpoint, interfaces: [{id: eth0, ip: 10.0.0.120/24}]}\n' : ''}  - {id: sw, type: switch, interfaces: [{id: p1, vlans: 1}, {id: p2, vlans: 1}, {id: p3, vlans: 1}]}
links:
  - {id: a, a: "srv:eth0", b: "sw:p1"}
  - {id: b, a: "pc:eth0", b: "sw:p2"}
  - {id: c, a: "dup:eth0", b: "sw:p3"}
networks:
  - {id: lan, cidr: 10.0.0.0/24}
`.replace(dup ? '' : '  - {id: c, a: "dup:eth0", b: "sw:p3"}\n', '');
const bound = (s) => s.leases().find((l) => l.dev === 'pc');

test('ARP probe (RFC 2131 §3.1 step 5): off by default, the lease is used at the ACK; on, three probes first', () => {
  const off = new S.Simulation(model(PROBE(false, false)));
  off.runTo(10000);
  assert.equal(off.events().filter((e) => e.what === 'ARP Probe').length, 0);
  const tOff = off.events().find((e) => e.what === 'Bound').t;
  const on = new S.Simulation(model(PROBE(true, false)));
  on.runTo(10000);
  assert.equal(on.events().filter((e) => e.kind === 'message' && e.what === 'ARP Probe').length, 3);
  const tOn = on.events().find((e) => e.what === 'Bound').t;
  assert.ok(Math.abs(tOn - tOff - 3000) < 50, `bound 3 s later: ${tOn - tOff}`);
});

test('an offered address that answers the probe is declined: DHCPDECLINE, the server offers another, 10 s later', () => {
  const s = new S.Simulation(model(PROBE(true, true)));
  // dup answers for 10.0.0.100, an address the model cannot know it has (the validation forbids a static address inside a scope)
  const a = s.engine.net.devices.get('dup').l3.get('eth0').addrs[0];
  a.addr = { version: 4, bytes: [10, 0, 0, 100] };
  s.runTo(40000);
  const dec = s.events().find((e) => e.what === 'DHCPDECLINE' && e.device === 'pc');
  assert.ok(dec, 'declined');
  assert.match(dec.detail, /10\.0\.0\.100 is in use/);
  assert.ok(s.events().some((e) => e.device === 'srv' && /declined it/.test(e.detail)));
  const discovers = s.events().filter((e) => e.what === 'DHCPDISCOVER' && e.device === 'pc');
  assert.ok(discovers[1].t - dec.t >= 9999, 'a new exchange after 10 s');
  assert.equal(bound(s).text, '10.0.0.101/24');
});
