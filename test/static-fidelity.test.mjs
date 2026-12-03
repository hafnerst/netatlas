// The static analysis (Communication, the path trace) against the simulation, for what only a packet decides or what
// one device blocks: a policy rule by the client's source port (a trace has none: undecided, never skipped; the
// simulation has the packet's) and an inline IDS/IPS's Inspection block list (analysis/inspection.ts: the matching
// both use). Each case is asked of both and the verdicts are compared.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { load, model } from './helpers.mjs';

const C = load('analysis/communication.js');
const T = load('analysis/trace.js');
const S = load('analysis/sim/simulation.js');
const P = load('analysis/policy.js');
const I = load('analysis/inspection.js');

/** cl - fw - srv, the firewall with the given default action and rules. */
const viaFirewall = (def, rules) =>
  model(`netatlas: 1
devices:
  - id: cl
    type: endpoint
    interfaces: [{id: eth0, ip: 10.0.0.10/24}]
    routes: [{prefix: 0.0.0.0/0, via: 10.0.0.1}]
  - id: fw
    type: firewall
    interfaces: [{id: a, ip: 10.0.0.1/24}, {id: b, ip: 10.1.0.1/24}]
    policy:
      default: ${def}
      rules:
${rules.map((r) => '        - ' + r).join('\n')}
  - id: srv
    type: server
    simulation: {listening: "tcp/80, tcp/443, tcp/22"}
    interfaces: [{id: eth0, ip: 10.1.0.20/24}]
    routes: [{prefix: 0.0.0.0/0, via: 10.1.0.1}]
links:
  - {id: l1, a: "cl:eth0", b: "fw:a"}
  - {id: l2, a: "fw:b", b: "srv:eth0"}
`);

/** cl - ips (inline, with a block list) - srv on one network. */
const viaIps = (block) =>
  model(`netatlas: 1
devices:
  - id: cl
    type: endpoint
    interfaces: [{id: eth0, ip: 10.0.0.10/24}]
  - id: ips
    type: ids_ips
    mode: inline
    services:
      inspection:
        block: [${block}]
    port_pairs: [{a: north, b: south}]
    interfaces: [{id: north}, {id: south}]
  - id: srv
    type: server
    simulation: {listening: "tcp/23, tcp/80, udp/161"}
    interfaces: [{id: eth0, ip: 10.0.0.20/24}]
links:
  - {id: a, a: "cl:eth0", b: "ips:north"}
  - {id: b, a: "ips:south", b: "srv:eth0"}
`);

const policyLayer = (m, service) => C.checkCommunication(m, { from: 'cl', to: 'srv', service }).layers.find((l) => l.id === 'policy');
/** The simulation's answer to one test of a service: did the exchange complete? */
function simulated(m, kind, port) {
  const s = new S.Simulation(m);
  s.runTo(5000);
  const r = s.sendTest({ from: 'cl', to: 'srv', kind, port });
  s.runTo(40000);
  return typeof r === 'string' ? r : r.ok;
}

test('a rule by source port: undecided for a trace (never skipped), decided by the simulation per packet — permit and deny', () => {
  // permit by source port, default deny: the old static answer was "denied" (the rule was skipped); the simulation permits
  const permit = viaFirewall('deny', ['{action: permit, proto: tcp, sport: "1024-65535", dport: "443"}']);
  const p = policyLayer(permit, 'tcp/443');
  assert.equal(p.verdict, 'indeterminate');
  assert.match(p.text, /source port, which it chooses at run time/);
  assert.equal(simulated(permit, 'tcp', 443), true, 'the simulation permits it: the client’s port is in the range');
  // deny by source port, default permit: the old static answer was "permitted" (the rule was skipped)
  const deny = viaFirewall('permit', ['{action: deny, proto: tcp, sport: "31337"}']);
  assert.equal(policyLayer(deny, 'tcp/80').verdict, 'indeterminate');
  assert.equal(simulated(deny, 'tcp', 80), true, 'the simulation permits it: the client’s port is not 31337');
  // the engine itself: the same flow without and with a source port
  const f = { src: { version: 4, bytes: [10, 0, 0, 10] }, dst: { version: 4, bytes: [10, 1, 0, 20] }, proto: 'tcp', dport: 443, inIface: 'a', outIface: 'b' };
  const fw = permit.index.devices.get('fw');
  assert.equal(P.policyDecision(permit, fw, f).undecidedBy, 'source-port');
  const withPort = P.policyDecision(permit, fw, { ...f, sport: 40000 });
  assert.deepEqual([withPort.permit, withPort.undecidedBy, withPort.rule], [true, undefined, 1]);
  assert.equal(P.policyDecision(permit, fw, { ...f, sport: 80 }).permit, false, 'a source port outside the range: the rule does not match');
});

test('a rule by source port: a known mismatch still decides first, and only TCP and UDP have a source port to wait for', () => {
  // dport mismatch: the rule can't match whatever the client's port is, so the default decides, statically too
  const m = viaFirewall('deny', ['{action: permit, proto: tcp, sport: "1024-65535", dport: "443"}']);
  const other = policyLayer(m, 'tcp/22');
  assert.equal(other.verdict, 'violated');
  assert.equal(simulated(m, 'tcp', 22), false);
  // the protocol differs (udp rule, tcp service): no match, the default decides
  const udp = viaFirewall('deny', ['{action: permit, proto: udp, sport: "1024-65535"}']);
  assert.equal(policyLayer(udp, 'tcp/80').verdict, 'violated');
  // an ICMP flow has no source port and a rule by one is TCP or UDP (the format says so): it never matches, as before
  const icmp = viaFirewall('permit', ['{action: deny, proto: tcp, sport: "53"}']);
  const fw = icmp.index.devices.get('fw');
  const d = P.policyDecision(icmp, fw, { src: { version: 4, bytes: [10, 0, 0, 10] }, dst: { version: 4, bytes: [10, 1, 0, 20] }, proto: 'icmp', inIface: 'a', outIface: 'b' });
  assert.deepEqual([d.permit, d.undecidedBy, d.byDefault], [true, undefined, true]);
});

test('an inline IDS/IPS blocks statically what the simulation drops: a service on its block list is denied, another passes', () => {
  const m = viaIps('tcp/23');
  const blocked = C.checkCommunication(m, { from: 'cl', to: 'srv', service: 'tcp/23' });
  assert.equal(blocked.verdict, 'violated');
  assert.equal(blocked.layers.find((l) => l.id === 'policy').verdict, 'violated');
  assert.match(blocked.headline, /^Blocked by policy: at ips: ips blocks tcp\/23: its Inspection blocks tcp\/23/);
  assert.equal(simulated(m, 'tcp', 23), false);
  const passes = C.checkCommunication(m, { from: 'cl', to: 'srv', service: 'tcp/80' });
  assert.equal(passes.verdict, 'satisfied');
  assert.match(passes.layers.find((l) => l.id === 'policy').text, /Permitted by ips/);
  assert.equal(simulated(m, 'tcp', 80), true);
  // the same port in another protocol is not on the list
  assert.equal(C.checkCommunication(m, { from: 'cl', to: 'srv', service: 'udp/23' }).layers.find((l) => l.id === 'policy').verdict, 'satisfied');
  // the path trace says it too
  const t = T.tracePath(m, { from: 'cl', to: 'srv', service: 'tcp/23' });
  assert.equal(T.traceOutcome(t).verdict, 'violated');
});

test('an inline IDS/IPS without a service in the trace: undecided, saying what it lacks; a list that matches nothing here is silent', () => {
  const m = viaIps('tcp/23, udp/161');
  const noSvc = C.checkCommunication(m, { from: 'cl', to: 'srv' });
  assert.equal(noSvc.layers.find((l) => l.id === 'policy').verdict, 'indeterminate');
  assert.match(noSvc.layers.find((l) => l.id === 'policy').text, /ips filters by service: give a service/);
  const empty = viaIps('none');
  assert.equal(C.checkCommunication(empty, { from: 'cl', to: 'srv' }).layers.find((l) => l.id === 'policy').text, 'No modeled policy on the path');
  assert.equal(C.checkCommunication(empty, { from: 'cl', to: 'srv', service: 'tcp/23' }).verdict, 'satisfied');
  assert.equal(simulated(empty, 'tcp', 23), true);
  // the UDP entry, paired with the simulation
  assert.equal(C.checkCommunication(m, { from: 'cl', to: 'srv', service: 'udp/161' }).verdict, 'violated');
});

test('the Inspection matching is one function: protocol and destination port, only TCP, UDP and ICMP', () => {
  const m = viaIps('tcp/23, udp/161, icmp');
  assert.equal(I.inspectionBlock(m, 'ips', 'tcp', 23), 'tcp/23');
  assert.equal(I.inspectionBlock(m, 'ips', 'tcp', 24), null);
  assert.equal(I.inspectionBlock(m, 'ips', 'udp', 161), 'udp/161');
  assert.equal(I.inspectionBlock(m, 'ips', 'icmp', undefined), 'icmp');
  assert.equal(I.inspectionBlock(m, 'ips', 'other', 23), null);
  assert.deepEqual(I.inspectionList(m, 'cl'), [], 'a device without an Inspection blocks nothing');
});
