// First-hop redundancy, each protocol its own way (analysis/sim/proto-other.ts
// installFhrp): HSRP elects an Active and a Standby that both send Hellos
// (UDP 1985, TTL 1) while the others Listen, the Standby takes over, a new
// Standby comes from the listeners, preemption only when configured (Coup,
// Resign); VRRP's master alone advertises (IP 112, TTL 255, only TTL 255
// taken), its address owner is master at once with priority 255.
// Asserted by states, the headers as sent and which router holds the
// virtual address.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { load, model } from './helpers.mjs';

const S = load('analysis/sim/simulation.js');

const LAN = (proto, prios, x = {}) => `netatlas: 1
title: ${proto}
devices:
${prios
  .map(
    (p, i) => `  - id: r${i + 1}
    type: router
    protocols: {${proto}: {}}
    interfaces: [{id: lan, ip: 10.0.0.${i + 2}/24, protocols: {${proto}: {group: 1, virtual_ip: ${x.vip || '10.0.0.1'}, priority: ${p}}}}]`,
  )
  .join('\n')}
  - {id: h, type: endpoint, interfaces: [{id: eth0, ip: 10.0.0.100/24}], routes: [{prefix: 0.0.0.0/0, via: 10.0.0.1}]}
  - {id: sw, type: switch, interfaces: [${prios.map((_, i) => `{id: p${i + 1}, vlans: 1}`).join(', ')}, {id: ph, vlans: 1}]}
links:
${prios.map((_, i) => `  - {id: l${i + 1}, a: "r${i + 1}:lan", b: "sw:p${i + 1}"}`).join('\n')}
  - {id: lh, a: "h:eth0", b: "sw:ph"}
relations:
  - {id: fhrp, protocol: ${proto}, endpoints: [${prios.map((_, i) => `"r${i + 1}:lan"`).join(', ')}]${x.attrs ? ', attrs: ' + x.attrs : ''}}
`;

const sim = (t) => new S.Simulation(model(t));
const state = (s, dev) => s.status().find((r) => r.device === dev && /^group 1/.test(r.name)).state;
const hellos = (s, dev, t0) => s.events().filter((e) => e.kind === 'message' && e.device === dev && e.what === 'Hello' && e.t >= t0);

test('HSRP: one Active and one Standby, both saying hello (UDP 1985, TTL 1); the third router Listens silently', () => {
  const s = sim(LAN('hsrp', [120, 110, 100]));
  s.runTo(60000);
  assert.deepEqual(['r1', 'r2', 'r3'].map((d) => state(s, d)), ['Active', 'Standby', 'Listen']);
  const t0 = s.now;
  s.runTo(t0 + 15000);
  assert.ok(hellos(s, 'r1', t0).length >= 4 && hellos(s, 'r2', t0).length >= 4, 'the Active and the Standby say hello');
  assert.equal(hellos(s, 'r3', t0).length, 0, 'a listening router is silent');
  const h = hellos(s, 'r1', t0)[0].hdr;
  assert.deepEqual([h.l3[0].dst, h.l3[0].ttl, h.l4.proto, h.l4.dport], ['224.0.0.2', 1, 'udp', 1985]);
  assert.equal(h.l2.src, '00:00:0c:07:ac:01', 'the Active sends from the virtual MAC');
  assert.notEqual(hellos(s, 'r2', t0)[0].hdr.l2.src, '00:00:0c:07:ac:01', 'the Standby from its own');
  // the host's gateway answers: the Active holds the address
  const t = s.sendTest({ from: 'h', to: '10.0.0.1', kind: 'icmp' });
  s.runTo(s.now + 2000);
  assert.equal(t.ok, true, t.result);
});

test('HSRP: the Active fails — the Standby takes over after the hold time, the listener becomes Standby; no preemption when it returns (the default)', () => {
  const s = sim(LAN('hsrp', [120, 110, 100]));
  s.runTo(60000);
  const t0 = s.now;
  s.powerOff('r1');
  s.runTo(t0 + 40000);
  assert.deepEqual(['r2', 'r3'].map((d) => state(s, d)), ['Active', 'Standby']);
  const took = s.events().find((e) => e.t >= t0 && e.kind === 'state' && e.device === 'r2' && e.what === 'Active');
  assert.ok(took.t - t0 >= 9000 && took.t - t0 <= 14000, `after the hold time (${took.t - t0} ms)`);
  assert.ok(s.events().some((e) => e.t >= t0 && e.kind === 'state' && e.device === 'r3' && e.what === 'Speak'), 'the listener speaks first');
  // r1 back: it stays out of the Active role (no preempt)
  s.powerOn('r1');
  s.runTo(s.now + 120000);
  assert.equal(state(s, 'r2'), 'Active');
  assert.notEqual(state(s, 'r1'), 'Active');
});

test('HSRP with preempt: the returning higher-priority router takes over with a Coup; the old Active resigns', () => {
  const s = sim(LAN('hsrp', [120, 110], { attrs: '{preempt: true}' }));
  s.runTo(60000);
  assert.equal(state(s, 'r1'), 'Active');
  s.powerOff('r1');
  s.runTo(s.now + 30000);
  assert.equal(state(s, 'r2'), 'Active');
  const t0 = s.now;
  s.powerOn('r1');
  s.runTo(t0 + 150000);
  assert.equal(state(s, 'r1'), 'Active');
  assert.ok(s.events().some((e) => e.t >= t0 && e.kind === 'message' && e.device === 'r1' && e.what === 'Coup'));
  assert.ok(s.events().some((e) => e.t >= t0 && e.kind === 'message' && e.device === 'r2' && e.what === 'Resign'));
});

test('VRRP: the master alone advertises (IP 112, TTL 255); the address owner is master at once with priority 255; an advertisement with another TTL is discarded', () => {
  // r1 owns 10.0.0.2 (its own address): priority 255
  const s = sim(LAN('vrrp', [100, 200], { vip: '10.0.0.2' }));
  s.runTo(4000);
  assert.equal(state(s, 'r1'), 'Master', 'the owner: master without waiting');
  assert.ok(s.status().find((r) => r.device === 'r1' && /^group 1/.test(r.name)).detail.startsWith('priority 255 (address owner)'));
  s.runTo(30000);
  assert.equal(state(s, 'r2'), 'Backup', 'priority 200 does not outrank the owner');
  const ads = s.events().filter((e) => e.kind === 'message' && e.what === 'Advertisement');
  assert.ok(ads.length > 5 && ads.every((e) => e.device === 'r1'), 'the master alone');
  const h = ads[ads.length - 1].hdr;
  assert.deepEqual([h.l3[0].dst, h.l3[0].ttl, h.l4.num, h.l2.src], ['224.0.0.18', 255, 112, '00:00:5e:00:01:01']);
  // an advertisement that crossed a router (TTL 254) is not taken
  const P = s.protocols;
  const ip = load('model/ip.js');
  const n = s.events().length;
  const pkt = s.engine.newPacket(ip.parseAddress('10.0.0.9'), ip.parseAddress('224.0.0.18'), '', { protocol: 'vrrp', type: 'Advertisement', label: 'VRRP Advertisement', detail: '', data: { from: 'rx', group: 1, vip: '10.0.0.2', prio: 254, ip: '10.0.0.9' } }, [], 254);
  P.handlers.get('vrrp')('r2', s.engine.net.devices.get('r2').l3.get('lan'), pkt.msg, pkt);
  assert.ok(s.events().slice(n).some((e) => e.kind === 'drop' && /with TTL 254 \(RFC 9568 §7\.1: only TTL 255\)/.test(e.detail)));
});

// A dual-stack group (virtual_ip and virtual_ipv6): one virtual router per family (RFC 9568 §1), as the static analysis reads it.
const DUAL = (proto, prios) =>
  LAN(proto, prios)
    .replace(/ip: (10\.0\.0\.\d+)\/24, protocols/g, (_, a) => `ip: [${a}/24, "2001:db8::${a.split('.')[3]}/64"], protocols`)
    .replace(/virtual_ip: 10\.0\.0\.1,/g, 'virtual_ip: 10.0.0.1, virtual_ipv6: "2001:db8::1",')
    .replace('ip: 10.0.0.100/24}], routes: [', 'ip: [10.0.0.100/24, "2001:db8::100/64"]}], routes: [{prefix: "::/0", via: "2001:db8::1"}, ');

test('VRRP and HSRP, dual stack: the virtual_ipv6 is a virtual router of its own — elected, advertised in IPv6, answered and taken over', () => {
  for (const [proto, holder, dst, mac] of [
    ['vrrp', 'Master', 'ff02::12', '00:00:5e:00:02:01'],
    ['hsrp', 'Active', 'ff02::66', '00:05:73:a0:00:01'],
  ]) {
    const s = sim(DUAL(proto, [120, 110]));
    s.runTo(60000);
    const v6 = (dev) => s.status().find((r) => r.device === dev && r.name.startsWith('group 1 (2001:db8::1)'));
    assert.ok(v6('r1') && v6('r2'), `${proto}: an IPv6 member on each router`);
    assert.equal(v6('r1').state, holder, proto);
    assert.match(v6('r1').detail, new RegExp(`virtual MAC ${mac}`), proto);
    const ad = s.events().filter((e) => e.kind === 'message' && e.device === 'r1' && e.protocol === proto && e.hdr && e.hdr.l3[0].dst === dst);
    assert.ok(ad.length > 0, `${proto}: advertised to ${dst}`);
    assert.match(ad[0].hdr.l3[0].src, /^fe80:/, `${proto}: from the link-local address`);
    const t = s.sendTest({ from: 'h', to: '2001:db8::1', kind: 'icmp' });
    s.runTo(s.now + 3000);
    assert.equal(t.ok, true, `${proto}: ${t.result}`);
    // the holder fails: the other router takes over the IPv6 virtual address too
    s.powerOff('r1');
    s.runTo(s.now + 40000);
    assert.equal(v6('r2').state, holder, proto);
    const t2 = s.sendTest({ from: 'h', to: '2001:db8::1', kind: 'icmp' });
    s.runTo(s.now + 3000);
    assert.equal(t2.ok, true, `${proto} after failover: ${t2.result}`);
  }
});

test('the static holder of a virtual address is the one the simulation elects: priority 100 when not written, the owner 255, an equal one by the higher address', () => {
  const T = load('analysis/trace.js');
  const ip = load('model/ip.js');
  const cases = [
    ['vrrp', [null, 50], {}, 'r1'], // no priority written: 100 > 50
    ['vrrp', [100, 100], {}, 'r2'], // equal: the higher primary address (10.0.0.3)
    ['hsrp', [100, 100], {}, 'r2'],
    ['vrrp', [100, 200], { vip: '10.0.0.2' }, 'r1'], // r1 owns the address: 255
  ];
  for (const [proto, prios, x, want] of cases) {
    const text = LAN(proto, prios, x).replace(/, priority: null/g, '');
    const m = model(text);
    const s = sim(text);
    s.runTo(90000);
    const simHolder = ['r1', 'r2'].find((d) => ['Master', 'Active'].includes(state(s, d)));
    const h = T.vipHolder(m, ip.parseAddress(x.vip || '10.0.0.1'), {}, null);
    assert.equal(simHolder, want, `${proto} ${prios}: the simulation`);
    assert.equal(h.holder.device, want, `${proto} ${prios}: the static analysis (${h.note})`);
  }
});

test('GLBP virtual MAC: 0007.b4XX.XXYY — the group in XXXX, the forwarder (1) in YY (Cisco: group 1 → 0007.b400.0101)', () => {
  const mac = load('analysis/sim/mac.js');
  assert.equal(mac.virtualMac('glbp', 1, 4), '00:07:b4:00:01:01');
  assert.equal(mac.virtualMac('glbp', 10, 4), '00:07:b4:00:0a:01');
  assert.equal(mac.virtualMac('glbp', 1023, 6), '00:07:b4:03:ff:01');
});

test('VRRP (RFC 9568 §6.4.3): a Master that hears a lower priority advertises at once (not at its next interval); a higher one it yields to', () => {
  const s = sim(LAN('vrrp', [200, 100]));
  s.runTo(20500);
  assert.deepEqual(['r1', 'r2'].map((d) => state(s, d)), ['Master', 'Backup']);
  const ip = load('model/ip.js');
  const P = s.protocols;
  const t0 = s.now;
  // another router on the segment, Master with priority 50 (it came up, or a split healed), advertises
  const pkt = s.engine.newPacket(ip.parseAddress('10.0.0.9'), ip.parseAddress('224.0.0.18'), '', { protocol: 'vrrp', type: 'Advertisement', label: 'VRRP Advertisement', detail: '', data: { from: 'rx', group: 1, vip: '10.0.0.1', prio: 50, ip: '10.0.0.9' } }, [], 255);
  P.handlers.get('vrrp')('r1', s.engine.net.devices.get('r1').l3.get('lan'), pkt.msg, pkt);
  const ads = s.events().filter((e) => e.t >= t0 && e.kind === 'message' && e.device === 'r1' && e.what === 'Advertisement');
  assert.ok(ads.length && ads[0].t === t0, 'an advertisement at once');
  assert.ok(s.events().some((e) => e.t >= t0 && e.device === 'r1' && /advertises at once \(RFC 9568 §6\.4\.3\)/.test(e.detail)));
  assert.equal(state(s, 'r1'), 'Master');
});

test('CARP: no preemption by default (carp(4): net.inet.carp.preempt is disabled by default) — the returning higher priority stays Backup; preempt: true takes over at once', () => {
  for (const [attrs, want] of [
    [undefined, 'r2'],
    ['{preempt: true}', 'r1'],
  ]) {
    const s = sim(LAN('carp', [200, 100], attrs ? { attrs } : {}));
    s.runTo(20000);
    assert.equal(state(s, 'r1'), 'Master');
    s.powerOff('r1');
    s.runTo(s.now + 20000);
    assert.equal(state(s, 'r2'), 'Master');
    s.powerOn('r1');
    // (a router boots in about a minute, then its interface comes up)
    s.runTo(s.now + 120000);
    assert.notEqual(state(s, 'r1'), 'Init');
    const master = ['r1', 'r2'].filter((d) => state(s, d) === 'Master');
    assert.deepEqual(master, [want], `preempt ${attrs || '(default)'}`);
  }
});
