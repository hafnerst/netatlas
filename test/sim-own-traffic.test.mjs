/**
 * What a filtering device does with its own traffic, and what a moved guest's old cable does to it: the simulation
 * against the static check, on the same models.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { example, load, model } from './helpers.mjs';

const { Simulation } = load('analysis/sim/simulation.js');
const { checkCommunication } = load('analysis/communication.js');

/** A Send test's result, and the static verdict for the same question. */
function ask(m, from, to, service, settle = 5000) {
  const c = checkCommunication(m, { from, to, service });
  const s = new Simulation(m);
  s.runTo(settle);
  const [kind, port] = service.split('/');
  const r = s.sendTest({ from, to, kind, port: port ? Number(port) : undefined });
  assert.notEqual(typeof r, 'string', String(r));
  s.runTo(settle + 40000);
  return { static: c, ok: r.ok, result: r.result };
}

const edge = model(`netatlas: 1
devices:
  - {id: out, type: endpoint, interfaces: [{id: e, ip: 203.0.113.9/24}], routes: [{prefix: 0.0.0.0/0, via: 203.0.113.1}]}
  - {id: pc, type: endpoint, interfaces: [{id: e, ip: 10.0.0.9/24}], routes: [{prefix: 0.0.0.0/0, via: 10.0.0.1}]}
  - id: fw
    type: firewall
    interfaces: [{id: wan, ip: 203.0.113.1/24}, {id: lan, ip: 10.0.0.1/24}]
    policy:
      enabled: true
      default_action: allow
      filter_groups:
        - {name: to-fw, kind: input, default_action: deny, bind: [{at: wan}]}
    communication_matrix: []
links: [{id: a, a: "out:e", b: "fw:wan"}, {id: b, a: "pc:e", b: "fw:lan"}]
`);

test('an input group bound to a port decides what arrives there, whichever address of the device it is for', () => {
  for (const [from, to, ok] of [
    ['out', '203.0.113.1', false],
    ['out', '10.0.0.1', false],
    ['pc', '10.0.0.1', true],
    ['pc', '203.0.113.1', true],
  ]) {
    const r = ask(edge, from, to, 'icmp');
    assert.equal(r.static.verdict, ok ? 'satisfied' : 'violated', `${from} → ${to}: ${r.static.headline}`);
    assert.equal(r.ok, ok, `${from} → ${to}: ${r.result}`);
  }
});

const own = (groups) =>
  model(`netatlas: 1
devices:
  - id: fw
    type: firewall
    interfaces: [{id: a, ip: 10.0.0.1/24}]
    policy:
      enabled: true
      default_action: allow
      stateful: true
      filter_groups:
${groups.map(([kind, act]) => `        - {name: ${kind}, kind: ${kind}, default_action: ${act}}`).join('\n')}
    communication_matrix: []
  - id: srv
    type: server
    simulation: {listening: "tcp/443"}
    interfaces: [{id: e, ip: 10.0.0.2/24}]
links: [{id: l, a: "fw:a", b: "srv:e"}]
`);

test('a stateful firewall tracks its own flows, with or without an output group', () => {
  for (const groups of [[['input', 'allow']], [['input', 'deny']], [['input', 'deny'], ['output', 'allow']]]) {
    for (const service of ['icmp', 'tcp/443']) {
      const r = ask(own(groups), 'fw', 'srv', service);
      assert.equal(r.ok, true, `${JSON.stringify(groups)} ${service}: ${r.result}`);
      assert.equal(r.static.verdict, 'satisfied', r.static.headline);
    }
  }
  // the mirror: a request to the firewall that no input group holds is answered through its output group
  const r = ask(own([['output', 'deny']]), 'srv', 'fw', 'icmp');
  assert.equal(r.ok, true, r.result);
  // and nothing else opens: what the firewall may not send stays unsent
  assert.equal(ask(own([['output', 'deny']]), 'fw', 'srv', 'icmp').ok, false);
});

test('a guest’s parked cable at another host takes nothing down, when that host goes off or comes back', () => {
  const m = model(example('virtualization.yaml'));
  const s = new Simulation(m);
  s.runTo(60000);
  const ping = (from, to) => {
    const r = s.sendTest({ from, to: checkCommunication(m, { from, to }).to.address, kind: 'icmp' });
    assert.notEqual(typeof r, 'string', String(r));
    s.runTo(s.now + 8000);
    return r;
  };
  assert.equal(m.index.devices.get('web1').host, 'hv1');
  assert.equal(ping('pc1', 'web1').ok, true);
  s.powerOff('hv2');
  s.runTo(s.now + 100000);
  assert.equal(ping('pc1', 'web1').ok, true, 'web1 stays on hv1: hv2 off changes nothing for it');
  const lost = s.events().filter((e) => e.device === 'web1' && /lost carrier/.test(e.detail));
  assert.deepEqual(lost.map((e) => e.detail), []);
  // app1 moved to hv1 while hv2 was off: hv2 coming back leaves it alone
  assert.equal(s.vmHost.get('app1'), 'hv1');
  assert.equal(ping('pc1', 'app1').ok, true);
  s.powerOn('hv2');
  s.runTo(s.now + 100000);
  assert.equal(ping('pc1', 'app1').ok, true, 'app1 still runs on hv1');
  assert.equal(ping('pc1', 'web1').ok, true);
});

test('a DNS server’s port is open to a plain UDP test, on the address it listens on', () => {
  const m = model(`netatlas: 1
devices:
  - {id: c, type: endpoint, interfaces: [{id: e, ip: 10.0.0.9/24}]}
  - id: ns
    type: server
    interfaces: [{id: e, ip: [10.0.0.2/24, 10.0.0.3/24]}]
    services: {dns: {listen: 10.0.0.2, zones: [{name: example.test, records: [{name: www, type: A, value: 10.0.0.9}]}]}}
links: [{id: l, a: "c:e", b: "ns:e"}]
`);
  const at = ask(m, 'c', '10.0.0.2', 'udp/53');
  assert.equal(at.static.verdict, 'satisfied', at.static.headline);
  assert.equal(at.ok, true, at.result);
  const other = ask(m, 'c', '10.0.0.3', 'udp/53');
  assert.equal(other.static.verdict, 'violated', other.static.headline);
  assert.equal(other.ok, false, other.result);
});
