// DENY_REDIRECT evaluated (decision 8): the traffic a row matches leaves by the row's egress port — a physical port of
// the device — whatever its routing or bridging would do, to the far end of that port's cable, which takes it as any
// frame addressed to it (delivered when the destination is its own, routed on when it routes, else it ends there).
// Static (Trace path, the checks) and simulation alike: on a router, a firewall, a Layer 2 switch; a later ACCEPT never
// applies past it; an uncabled port or a far end without an address stops it, and the consistency check says so.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { load, model, rowPolicy } from './helpers.mjs';

const C = load('analysis/communication.js');
const T = load('analysis/trace.js');
const S = load('analysis/sim/simulation.js');
const K = load('analysis/checks.js');

/**
 * pc – r – srv; r's port mon is cabled to scrub, a router that routes on to srv through its own way (scrub – r2 – srv's
 * second interface). `type`: r's type; `rows`: r's rows.
 */
const NET = (type, rows, o = {}) => `netatlas: 1
title: redirect
devices:
  - {id: pc, type: endpoint, interfaces: [{id: eth0, ip: 10.0.1.10/24}], routes: [{prefix: 0.0.0.0/0, via: 10.0.1.1}]}
  - id: r
    type: ${type}
    interfaces: [{id: in, ip: 10.0.1.1/24}, {id: out, ip: 10.0.2.1/24}, {id: mon, ip: 10.0.9.1/30}${o.spare ? ', {id: spare}' : ''}]
${rowPolicy('allow', rows)}  - id: scrub
    type: router
    interfaces: [{id: a, ip: 10.0.9.2/30}, {id: b, ip: 10.0.8.1/30}]
    routes: [{prefix: 10.0.2.0/24, via: 10.0.8.2}, {prefix: 10.0.1.0/24, via: 10.0.9.1}]
  - id: r2
    type: router
    interfaces: [{id: a, ip: 10.0.8.2/30}, {id: b, ip: 10.0.3.1/24}]
    routes: [{prefix: 10.0.1.0/24, via: 10.0.8.1}, {prefix: 10.0.2.0/24, via: 10.0.3.10}]
  - {id: srv, type: server, interfaces: [{id: eth0, ip: 10.0.2.10/24}, {id: eth1, ip: 10.0.3.10/24}], routes: [{prefix: 0.0.0.0/0, via: 10.0.2.1}], simulation: {listening: "tcp/80, tcp/443"}}
links:
  - {id: l1, a: "pc:eth0", b: "r:in"}
  - {id: l2, a: "r:out", b: "srv:eth0"}
  - {id: lm, a: "r:mon", b: "scrub:a"}
  - {id: l3, a: "scrub:b", b: "r2:a"}
  - {id: l4, a: "r2:b", b: "srv:eth1"}
`;
const REDIRECT = { 'p-type': 'TCP', 'd-port': '80', action: 'DENY_REDIRECT', egress: 'mon' };

const sim = (text, port = 80) => {
  const s = new S.Simulation(model(text));
  s.runTo(20000);
  const t = s.sendTest({ from: 'pc', to: '10.0.2.10', kind: 'tcp', port });
  s.runTo(s.now + 8000);
  return { s, t };
};
const devs = (p) => p.hops.map((h) => h.device);

for (const type of ['router', 'firewall']) {
  test(`a ${type}: the matching traffic leaves by the redirect port and goes on from its far end (static and simulation); the rest is routed as before`, () => {
    const text = NET(type, [REDIRECT]);
    const m = model(text);
    const tr = T.tracePath(m, { from: 'pc', to: 'srv', service: 'tcp/80' });
    assert.deepEqual(devs(tr.paths[0]), ['pc', 'r', 'scrub', 'r2', 'srv'], T.traceText(tr));
    assert.equal(tr.paths[0].end.kind, 'reached');
    assert.ok(tr.paths[0].hops[1].notes.some((n) => /r redirects tcp\/80 out of mon: cm-1: DENY_REDIRECT/.test(n)), T.traceText(tr));
    assert.equal(C.checkCommunication(m, { from: 'pc', to: 'srv', service: 'tcp/80' }).verdict, 'satisfied');
    // another service: routed as before (r → srv directly)
    assert.deepEqual(devs(T.tracePath(m, { from: 'pc', to: 'srv', service: 'tcp/443' }).paths[0]), ['pc', 'r', 'srv']);
    const { s, t } = sim(text);
    assert.ok(s.events().some((e) => e.device === 'r' && e.what === 'redirected' && /out of mon to scrub:a/.test(e.detail)));
    assert.ok(s.events().some((e) => e.device === 'scrub' && e.what === 'routed'), 'scrub took it and routed it on');
    assert.ok(s.events().some((e) => e.device === 'r2' && e.what === 'routed'));
    assert.equal(t.ok, true, t.result);
    // the whole flow takes the redirect (a stateful firewall keeps the redirected flow's session and redirects its later segments)
    assert.ok(s.events().filter((e) => e.device === 'r' && e.what === 'redirected').length >= 2, 'its later segments too');
    const other = sim(text, 443);
    assert.equal(other.s.events().filter((e) => e.device === 'r' && e.what === 'redirected').length, 0);
    assert.equal(other.t.ok, true);
  });
}

test('first match: a DENY_REDIRECT before an ACCEPT for the same traffic redirects it; the ACCEPT never applies past it', () => {
  const text = NET('router', [REDIRECT, { 'p-type': 'TCP', 'd-port': '80', action: 'ACCEPT' }]);
  assert.deepEqual(devs(T.tracePath(model(text), { from: 'pc', to: 'srv', service: 'tcp/80' }).paths[0]), ['pc', 'r', 'scrub', 'r2', 'srv']);
  assert.ok(sim(text).s.events().some((e) => e.device === 'r' && e.what === 'redirected'));
});

test('a redirect port without a cable, or a far end without an address there: the traffic ends (static and simulation), and the consistency check says why', () => {
  const unc = NET('router', [{ ...REDIRECT, egress: 'spare' }], { spare: true });
  const m = model(unc);
  const tr = T.tracePath(m, { from: 'pc', to: 'srv', service: 'tcp/80' });
  assert.equal(tr.paths[0].end.kind, 'stopped');
  assert.match(tr.paths[0].end.detail, /spare has no cable: the traffic ends at r/);
  assert.equal(C.checkCommunication(m, { from: 'pc', to: 'srv', service: 'tcp/80' }).verdict, 'violated');
  const { s, t } = sim(unc);
  assert.equal(t.ok, false);
  assert.ok(s.events().some((e) => e.device === 'r' && e.what === 'dropped' && /redirects .* out of spare .* but spare has no cable: dropped/.test(e.detail)));
  const msgs = K.runChecks(m).filter((f) => f.check === 'redirect-port').map((f) => f.message);
  assert.ok(msgs.some((x) => /r cm-1: DENY_REDIRECT sends its traffic out of spare, which has no cable/.test(x)), JSON.stringify(msgs));
});

/** h1 (p1), h2 (p2) and a sensor (p3, a host with an address) on sw */
const SW = (rows) => `netatlas: 1
title: redirect on a switch
devices:
  - {id: h1, type: server, interfaces: [{id: eth0, ip: 10.0.0.1/24}], simulation: {listening: "tcp/80, tcp/443"}}
  - {id: h2, type: server, interfaces: [{id: eth0, ip: 10.0.0.2/24}], simulation: {listening: "tcp/80, tcp/443"}}
  - {id: sensor, type: server, interfaces: [{id: eth0, ip: 10.0.0.9/24}], simulation: {listening: "tcp/80"}}
  - id: sw
    type: switch
    igmp_mld_snooping: {1: enabled}
    interfaces: [{id: p1, vlans: 1}, {id: p2, vlans: 1}, {id: p3, vlans: 1}]
${rowPolicy('allow', rows)}links:
  - {id: a, a: "h1:eth0", b: "sw:p1"}
  - {id: b, a: "h2:eth0", b: "sw:p2"}
  - {id: c, a: "sensor:eth0", b: "sw:p3"}
`;

test('a Layer 2 switch: what a row matches goes out of its redirect port to the far end (which takes it only for its own address); static and simulation alike', () => {
  const text = SW([{ 's-ip': '10.0.0.1/32', 'p-type': 'TCP', 'd-port': '80', action: 'DENY_REDIRECT', egress: 'p3' }]);
  const m = model(text);
  const tr = T.tracePath(m, { from: 'h1', to: 'h2', service: 'tcp/80' });
  const end = tr.paths[0].end;
  assert.equal(end.kind, 'stopped', T.traceText(tr));
  assert.equal(end.device, 'sensor', 'the walk reached the far end of p3, which does not forward');
  assert.notEqual(C.checkCommunication(m, { from: 'h1', to: 'h2', service: 'tcp/80' }).verdict, 'satisfied');
  const s = new S.Simulation(m);
  s.runTo(5000);
  const t = s.sendTest({ from: 'h1', to: '10.0.0.2', kind: 'tcp', port: 80 });
  s.runTo(s.now + 8000);
  assert.equal(t.ok, false, t.result);
  assert.ok(s.events().some((e) => e.device === 'sw' && e.what === 'redirected' && /out of p3 to sensor:eth0/.test(e.detail)));
  assert.equal(s.events().filter((e) => e.device === 'sw' && e.what === 'redirected').length >= 1, true);
  assert.ok(!s.events().some((e) => e.device === 'h2' && e.protocol === 'tcp' && /SYN/.test(e.what) && e.kind === 'message'), 'h2 never sees it');
  // another port: bridged as before
  const ok = s.sendTest({ from: 'h1', to: '10.0.0.2', kind: 'tcp', port: 443 });
  s.runTo(s.now + 8000);
  assert.equal(ok.ok, true, ok.result);
  assert.equal(C.checkCommunication(m, { from: 'h1', to: 'h2', service: 'tcp/443' }).verdict, 'satisfied');
});

test('the redirect cable down: the traffic ends at the redirecting device, statically (the link down in the routing context) and in the simulation', () => {
  const text = NET('router', [REDIRECT]);
  const m = model(text);
  const tr = T.tracePath(m, { from: 'pc', to: 'srv', service: 'tcp/80' }, { linkUp: (id) => id !== 'lm' });
  assert.equal(tr.paths[0].end.kind, 'stopped');
  assert.match(tr.paths[0].end.detail, /mon is down: the traffic ends at r/);
  const s = new S.Simulation(m);
  s.runTo(20000);
  assert.equal(s.fail('link:lm'), true);
  s.runTo(s.now + 3000);
  const t = s.sendTest({ from: 'pc', to: '10.0.2.10', kind: 'tcp', port: 80 });
  s.runTo(s.now + 8000);
  assert.equal(t.ok, false, t.result);
  assert.ok(s.events().some((e) => e.device === 'r' && e.what === 'dropped' && /but mon is down: dropped/.test(e.detail)));
});
