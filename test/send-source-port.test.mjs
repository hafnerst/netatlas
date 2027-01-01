// The optional source port of Send network packets: the same validation and
// wording as Trace path's, it decides a rule by s-port as the static check
// says, it is in the messages, and a question with it is answered only by a
// send from that port.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { load, validate, rowPolicy } from './helpers.mjs';

const { Simulation } = load('analysis/sim/simulation.js');
const { planProblem } = load('analysis/sim/test-plan.js');
const C = load('analysis/communication.js');
const I = load('analysis/comm-identity.js');

const model = (proto) => validate.loadModel(`netatlas: 1
devices:
  - {id: cl, type: endpoint, interfaces: [{id: eth0, ip: 10.0.0.10/24}], routes: [{prefix: 0.0.0.0/0, via: 10.0.0.1}]}
  - id: fw
    type: firewall
    interfaces: [{id: a, ip: 10.0.0.1/24}, {id: b, ip: 10.1.0.1/24}]
${rowPolicy('deny', [{ 'p-type': proto, 's-port': '40000', 'd-port': '443', action: 'ACCEPT' }], ', stateful: true')}  - {id: srv, type: server, simulation: {listening: "tcp/443, udp/443"}, interfaces: [{id: eth0, ip: 10.1.0.20/24}], routes: [{prefix: 0.0.0.0/0, via: 10.1.0.1}]}
links:
  - {id: l1, a: "cl:eth0", b: "fw:a"}
  - {id: l2, a: "fw:b", b: "srv:eth0"}
`).model;

const plan = (more) => ({ delivery: 'unicast', from: 'cl', to: 'srv', toIface: 'eth0', toAddr: '10.1.0.20', kind: 'tcp', port: 443, ...more });

function send(m, more) {
  const sim = new Simulation(m, { protocols: [] });
  sim.runTo(10000);
  const run = sim.sendPlan(plan(more));
  assert.equal(typeof run, 'object', String(run));
  sim.runTo(200000);
  return { sim, run };
}

test('the port has Trace path’s rule and words: 1–65535, TCP and UDP only, optional', () => {
  assert.equal(planProblem(plan({})), null);
  assert.equal(planProblem(plan({ sport: 65535 })), null);
  for (const sport of [0, 65536, 1.5]) assert.equal(planProblem(plan({ sport })), 'Source port: a whole number from 1 to 65535');
  assert.equal(planProblem(plan({ kind: 'icmp', port: undefined, sport: 40000 })), 'Source port: only a TCP or UDP service has one — ICMP has none');
});

for (const proto of ['TCP', 'UDP']) {
  test(`${proto}: a row by source port decides the send as the static check says`, () => {
    const m = model(proto);
    const kind = proto.toLowerCase();
    const verdict = (sport) => C.checkCommunication(m, { from: 'cl', to: 'srv', service: kind + '/443', sport }).verdict;
    for (const [sport, ok] of [[40000, true], [40001, false]]) {
      const { sim, run } = send(m, { kind, sport });
      assert.equal(verdict(sport) === 'satisfied', ok, `static for ${sport}: ${verdict(sport)}`);
      assert.equal(run.tests[0].ok, ok, run.tests[0].result);
      assert.match(run.series, new RegExp('from source port ' + sport + '$'));
      const ports = sim.events().filter((e) => e.test === run.tests[0].id && e.hdr && e.device === 'cl' && e.kind === 'message').map((e) => JSON.stringify(e.hdr));
      assert.ok(ports.some((h) => h.includes(String(sport))), ports.join('\n'));
    }
    // left empty the sender chooses, and the row does not match its choice
    const free = send(m, { kind });
    assert.equal(free.run.tests[0].ok, false);
    assert.doesNotMatch(free.run.series, /source port/);
  });
}

test('a series takes the same port again after its connection closed, and says so while it is still open', () => {
  const m = model('TCP');
  const closed = send(m, { sport: 40000, count: 3, interval: 1 });
  assert.deepEqual(closed.run.tests.map((t) => t.ok), [true, true, true], closed.run.tests.map((t) => t.result).join(' | '));
  const kept = send(m, { sport: 40000, count: 2, interval: 1, keep: true });
  assert.equal(kept.run.tests[0].ok, true, kept.run.tests[0].result);
  assert.match(kept.run.tests[1].result, /^not sent: source port 40000 is in use by a connection of cl to 10\.1\.0\.20:443/);
});

test('a question with a source port is carried into the send, and answered only by a send from that port', () => {
  const m = model('TCP');
  const id = I.commIdentity(m, C.checkCommunication(m, { from: 'cl', to: 'srv', service: 'tcp/443', sport: 40000 }));
  const h = I.handoffOf(m, id);
  assert.equal(h.prefill.sport, 40000);
  assert.equal(I.planMatches(id, plan({ sport: 40000, via: 'eth0' }), m), true);
  assert.equal(I.planMatches(id, plan({ sport: 40001, via: 'eth0' }), m), false);
  assert.equal(I.planMatches(id, plan({ via: 'eth0' }), m), false);
  // and a question without one is not answered by a send that fixes it
  const any = I.commIdentity(m, C.checkCommunication(m, { from: 'cl', to: 'srv', service: 'tcp/443' }));
  assert.equal(I.planMatches(any, plan({ via: 'eth0' }), m), true);
  assert.equal(I.planMatches(any, plan({ sport: 40000, via: 'eth0' }), m), false);
});
