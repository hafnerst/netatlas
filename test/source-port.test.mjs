// The source port a question may give (Trace path, checkCommunication): a rule by source port is decided with it, there
// and on the way back, through a source translation and a port forward; without it the rule stays undecided. The
// simulation picks its own port (49152 and up), so the static verdicts are paired with it where both can speak.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { load, model, rowPolicy } from './helpers.mjs';

const C = load('analysis/communication.js');
const S = load('analysis/sim/simulation.js');
const I = load('analysis/comm-identity.js');
const D = load('analysis/diagnosis.js');
const U = load('ui/trace.js');

const BASE = (fw, nat = '') => `netatlas: 1
devices:
  - {id: cl, type: endpoint, interfaces: [{id: eth0, ip: 10.0.0.10/24}], routes: [{prefix: 0.0.0.0/0, via: 10.0.0.1}]}
  - id: fw
    type: firewall
${nat}    interfaces: [{id: a, ip: 10.0.0.1/24}, {id: b, ip: 10.1.0.1/24}]
${fw}  - {id: srv, type: server, simulation: {listening: "tcp/80, tcp/443"}, interfaces: [{id: eth0, ip: 10.1.0.20/24}], routes: [{prefix: 0.0.0.0/0, via: 10.1.0.1}]}
links:
  - {id: l1, a: "cl:eth0", b: "fw:a"}
  - {id: l2, a: "fw:b", b: "srv:eth0"}
`;
const check = (m, extra = {}) => C.checkCommunication(m, { from: 'cl', to: 'srv', service: 'tcp/443', ...extra });
const layer = (c, id) => c.layers.find((l) => l.id === id);
function simulated(m, port = 443) {
  const s = new S.Simulation(m);
  s.runTo(5000);
  const r = s.sendTest({ from: 'cl', to: 'srv', kind: 'tcp', port });
  s.runTo(40000);
  return r.ok;
}

test('a row by source port is decided with the port, and stays undecided without it with a hint that names the field', () => {
  const m = model(BASE(rowPolicy('deny', [{ 'p-type': 'TCP', 's-port': '49152-65535', 'd-port': '443', action: 'ACCEPT' }])));
  const open = check(m);
  assert.equal(layer(open, 'policy').verdict, 'indeterminate');
  assert.match(layer(open, 'policy').text, /give the Source port in Trace path/);
  const inside = check(m, { sport: 50000 });
  assert.equal(inside.verdict, 'satisfied', inside.headline);
  assert.equal(simulated(m), true, 'the simulation sends from a port of that range');
  const outside = check(m, { sport: 1234 });
  assert.equal(layer(outside, 'policy').verdict, 'violated', outside.headline);
  assert.match(outside.headline, /Blocked by policy: at fw/);
});

test('the way back goes to the port given: a stateless firewall decides the answer by it', () => {
  const rows = [
    { 'p-type': 'TCP', 'd-port': '443', action: 'ACCEPT' },
    { 'p-type': 'TCP', 's-port': '443', 'd-port': '40000', action: 'ACCEPT' },
  ];
  const m = model(BASE(rowPolicy('deny', rows, ', stateful: false')));
  assert.equal(check(m, { sport: 40000 }).verdict, 'satisfied');
  const other = check(m, { sport: 41000 });
  assert.equal(layer(other, 'return').verdict, 'violated', other.headline);
  // (without a port the answer's is one of the dynamic ones: 40000 is none, so it is dropped as before)
  assert.equal(layer(check(m), 'return').verdict, 'violated');
  assert.equal(simulated(m), false, 'the simulation’s client port is not 40000 either');
});

test('a source translation keeps the port: the row beyond it is decided by the one given', () => {
  const nat = `    services: {nat: {enabled: true}}
    nat_rules:
      - {id: nat-1, nat-type: SNAT, s-host: cl, d-host: ANY, nat-ip: 10.0.0.10, translation-ip: b, p-type: ANY, network-interface: a}
`;
  const fw = rowPolicy('deny', [{ 'p-type': 'TCP', 's-port': '49152-65535', 'd-port': '443', action: 'ACCEPT' }]);
  const m = model(BASE(fw, nat));
  const c = check(m, { sport: 50000 });
  assert.equal(c.verdict, 'satisfied', c.headline);
  assert.ok(c.trace.paths[0].hops.some((h) => h.nat === 'snat'), 'the request is translated');
  assert.equal(simulated(m), true);
});

test('through a port forward the answer goes back to the port given', () => {
  const m = model(`netatlas: 1
devices:
  - {id: client, type: server, interfaces: [{id: eth0, ip: 203.0.113.50/24}], routes: [{prefix: 0.0.0.0/0, via: 203.0.113.1}]}
  - id: fw
    type: firewall
    services: {nat: {enabled: true}}
    interfaces: [{id: wan, ip: 203.0.113.1/24}, {id: lan, ip: 10.0.0.1/24}]
${rowPolicy('deny', [{ 'p-type': 'TCP', 'd-port': '8443', action: 'ACCEPT' }, { 'p-type': 'TCP', 's-port': '8443', 'd-port': '40000', action: 'ACCEPT' }], ', stateful: false')}    nat_rules:
      - {id: nat-1, nat-type: DNAT, s-host: ANY, d-host: srv, nat-ip: 203.0.113.1, translation-ip: 10.0.0.80, p-type: TCP, nat-port: 443, translation-port: 8443}
  - {id: srv, type: server, simulation: {listening: "tcp/8443"}, interfaces: [{id: eth0, ip: 10.0.0.80/24}], routes: [{prefix: 0.0.0.0/0, via: 10.0.0.1}]}
links:
  - {id: l1, a: "client:eth0", b: "fw:wan"}
  - {id: l2, a: "fw:lan", b: "srv:eth0"}
`);
  const ask = (sport) => C.checkCommunication(m, { from: 'client', to: '203.0.113.1', service: 'tcp/443', sport });
  assert.equal(ask(40000).verdict, 'satisfied', ask(40000).headline);
  assert.equal(layer(ask(40001), 'return').verdict, 'violated');
});

test('only TCP and UDP have a source port, from 1 to 65535', () => {
  const m = model(BASE(''));
  for (const [req, why] of [
    [{ service: 'icmp', sport: 4000 }, /only a TCP or UDP service/],
    [{ service: undefined, sport: 4000 }, /give the service too/],
    [{ sport: 0 }, /from 1 to 65535/],
    [{ sport: 65536 }, /from 1 to 65535/],
    [{ sport: 1.5 }, /from 1 to 65535/],
  ]) assert.match(check(m, req).error || '', why, JSON.stringify(req));
  assert.equal(check(m, { sport: 65535 }).error, undefined);
});

test('the port is part of the question: form, Diagnosis, text and the simulation handoff say it', () => {
  const form = { ...U.newTraceForm(), from: 'cl', to: 'srv', service: 'tcp/443' };
  assert.equal(U.formRequest(form).sport, undefined);
  assert.equal(U.formRequest({ ...form, sport: ' 40000 ' }).sport, 40000);
  assert.equal(U.formRequest({ ...form, sport: '4e4' }).sport, 0, 'no whole number: refused by the check');
  assert.equal(U.sameRequest(U.formRequest(form), U.formRequest({ ...form, sport: '40000' })), false);
  const m = model(BASE(''));
  const c = check(m, { sport: 40000 });
  assert.match(C.commText(c)[0], /from source port 40000/);
  assert.match(D.diagnose({ check: c, context: c.info.context, mtu: null, canPrepare: true }).question.service, /from source port 40000/);
  const h = I.handoffOf(m, I.commIdentity(m, c));
  // a send carries it too (Send network packets has the field)
  assert.equal(h.prefill.sport, 40000);
  assert.ok(h.carried.includes('Source port: 40000'), h.carried.join('\n'));
});
