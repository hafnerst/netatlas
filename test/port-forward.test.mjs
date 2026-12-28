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
