// The representative workflows of Analyze, on the public examples (and the
// internal addressing example for VRFs and overlapping addresses): a small
// network (automatic addressing, DNS, a guest-isolation expectation, safe
// static suggestions), an enterprise (VRFs and overlapping addresses,
// dual-stack and multi-interface ends, mixed equal-cost outcomes, explicit
// coverage, a rack and a room failing, a requirement surviving on another
// path) and an OT cell (an HMI to its controller, an MQTT publisher and its
// broker, timing sources, the service impact of an infrastructure device).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { validate, load, example } from './helpers.mjs';

const C = load('analysis/communication.js');
const A = load('analysis/addressing.js');
const W = load('analysis/whatif.js');
const T = load('analysis/trace.js');
const D = load('analysis/dependencies.js');
const F = load('analysis/failure.js');
const S = load('analysis/sim/simulation.js');
const I = load('analysis/ipmath.js');

const model = (name) => {
  const r = validate.loadModel(example(name));
  assert.deepEqual(r.errors.map((e) => e.message), [], name);
  return r.model;
};

test('small network: the guest gets its address automatically, DNS is evaluated, guests are kept out of management, static suggestions stay out of the DHCP pools', () => {
  const m = model('private-house.yaml');
  // configured model: the clients' addresses are runtime facts: indeterminate, never a guess
  const ask = { dns: { from: 'laptop', to: 'dsl-router/dns' }, nas: { from: 'laptop', to: 'nas', service: 'tcp/445' }, ssh: { from: 'guest-phone', to: 'ap-b:mgmt', service: 'tcp/22' }, tv: { from: 'tv/control' } };
  for (const [k, q] of Object.entries(ask)) assert.equal(C.checkCommunication(m, q).verdict, 'indeterminate', k);
  // a snapshot: the guest's lease, the laptop's DNS, the policy that blocks the guest
  const sim = new S.Simulation(m, {});
  sim.runTo(30000);
  const snap = sim.snapshot();
  const guest = snap.addresses.find((a) => a.device === 'guest-phone' && a.method === 'dhcpv4');
  assert.ok(guest && /^192\.168\.30\.1\d\d$/.test(guest.text), 'the guest leased an address of its scope');
  assert.equal(C.checkCommunication(m, ask.dns, snap).verdict, 'satisfied');
  const ssh = C.checkCommunication(m, ask.ssh, snap);
  assert.equal(ssh.verdict, 'violated');
  assert.match(ssh.headline, /^Blocked by policy/);
  assert.equal(ssh.trace.paths[0].end.device, 'dsl-router');
  assert.equal(C.checkCommunication(m, ask.tv, snap).verdict, 'satisfied');
  // the DNS layer itself: the laptop's resolver comes from its DHCP scope
  const web = C.checkCommunication(m, { from: 'laptop', to: 'dsl-router/dns' }, snap);
  assert.equal(web.layers.find((l) => l.id === 'listener').verdict, 'satisfied');
  sim.close();
  // static suggestions: never in a pool
  const ov = A.addressingOverview(m);
  for (const g of ov.vrfs) {
    for (const n of g.networks) {
      if (!n.nextFree) continue;
      const v = I.addrBig(load('model/ip.js').parseAddress(n.nextFree.split('/')[0]));
      for (const p of n.pools) assert.ok(v < p.first || v > p.last, `${n.id}: ${n.nextFree} is in the pool ${p.range}`);
    }
  }
});

test('enterprise: VRFs and an address reused in two of them, dual-stack and multi-interface ends, equal-cost paths, explicit coverage', () => {
  const ad = validate.loadModel(example('addressing.yaml')).model;
  const ov = A.addressingOverview(ad);
  assert.ok(ov.vrfs.length >= 3, 'several VRFs');
  assert.ok(!ov.duplicates.some((d) => d.text === '10.1.2.1'), 'the same address in two VRFs is not a duplicate');
  // a dual-stack, multi-interface end: the source address follows the destination's family, and the end says which interface
  const ends = T.endpointChoices(ad, { kind: 'device', device: 'dist' });
  assert.ok(ends.some((e) => e.version === 4) && ends.some((e) => e.version === 6), 'dist has addresses of both families');
  const v4 = T.tracePath(ad, { from: 'dist', to: '10.10.10.2' });
  const v6 = T.tracePath(ad, { from: 'dist', to: '2001:db8:10:10::2' });
  assert.deepEqual([v4.source.iface, v4.source.address], [v4.source.iface, '10.10.10.3']);
  assert.equal(v6.source.address, '2001:db8:10:10::3');
  assert.ok(v4.source.iface && v6.source.iface, 'the interface the trace starts from is named');
  // the WAN: equal-cost paths, all of them evaluated, the coverage said
  const m = model('enterprise-wan.yaml');
  const c = C.checkCommunication(m, { from: 'hq-fw', to: 'hq-log', service: 'udp/514' });
  assert.equal(c.verdict, 'satisfied');
  assert.deepEqual(T.outcomeLines(c.outcome), ['2 evaluated paths reach hq-log:eno1']);
  const w = W.whatIf(m, ['hq-rack-a'], { reach: { kind: 'entire' } });
  assert.equal(w.reach.coverage.checked, w.reach.coverage.eligible, 'every pair of the bounded scope was checked');
});

test('enterprise: a rack failure leaves the logging on the other core; the core room takes it down', () => {
  const m = model('enterprise-wan.yaml');
  const logs = (fail) => C.checkCommunication(m, { from: 'hq-fw', to: 'hq-log', service: 'udp/514' }, null, 'test', 0, fail ? F.simulate(m, F.failureCondition(m, [fail]).refs).ctx : undefined);
  const through = (c) => c.trace.paths.map((p) => p.hops.map((h) => h.device).join(' ')).join('; ');
  assert.equal(logs().verdict, 'satisfied');
  assert.equal(logs('hq-rack-a').verdict, 'satisfied', 'the equal-cost path over hq-core2 remains');
  assert.match(through(logs()), /hq-core1/);
  assert.doesNotMatch(through(logs('hq-rack-a')), /hq-core1/);
  assert.equal(logs('hq-core-room').verdict, 'violated');
  const ssh = C.checkCommunication(m, { from: 'muc-rtr:lan0', to: 'hq-log', service: 'tcp/22' });
  assert.match(ssh.headline, /^Blocked by policy/);
  assert.equal(ssh.trace.paths[0].end.device, 'hq-fw');
  const room = W.whatIf(m, ['hq-core-room']);
  assert.ok(room.structural && room.structural.isolated.length > 0, 'the room cuts parts of the network off');
});

test('OT cell: the HMI reaches the controller’s listener, the PLC its broker; the broker’s loss is a service single point; the IT side is not kept out', () => {
  const m = model('ot-network.yaml');
  const poll = C.checkCommunication(m, { from: 'hmi/poll' });
  assert.equal(poll.verdict, 'satisfied');
  assert.equal(poll.layers.find((l) => l.id === 'listener').verdict, 'satisfied');
  assert.equal(C.checkCommunication(m, { from: 'plc/telemetry' }).verdict, 'satisfied');
  const modbus = C.checkCommunication(m, { from: 'eng-ws', to: 'plc/registers' });
  assert.equal(modbus.verdict, 'satisfied');
  assert.equal(modbus.trace.paths[0].end.device, 'plc');
  // the broker: no structural single point, but every MQTT client's dependency goes
  const cands = F.spofCandidates(m);
  const broker = cands.find((x) => x.ref === 'device:edge');
  assert.equal(F.structuralImpact(m, broker), null);
  const w = W.whatIf(m, ['edge']);
  assert.deepEqual(w.deps.filter((d) => d.change === 'unavailable').map((d) => d.dep.key).sort(), ['mqtt:eng-ws/alarms', 'mqtt:hmi/dashboard', 'mqtt:plc/telemetry']);
  // the cell cabinet: the polling goes too
  const cab = W.whatIf(m, ['cell-cabinet']);
  assert.equal(cab.deps.find((d) => d.dep.key === 'app:hmi/poll').change, 'unavailable');
  assert.equal(cab.info.context.scope, 'Failure domain cell-cabinet');
});

test('timing: a compatible source path, the dependency on a grandmaster and the other grandmaster as an alternative', () => {
  const m = model('timing-ptp.yaml');
  const TI = load('analysis/timing.js');
  const plc = TI.timingSource(m, 'plc-b', {}, 'ptp');
  assert.equal(plc.verdict, 'satisfied');
  assert.match(plc.text, /synchronization and its accuracy are not established/);
  assert.equal(TI.timingSource(m, 'plc-b', F.simulate(m, ['device:gm-a']).ctx, 'ptp').verdict, 'satisfied', 'gm-b remains');
  const deps = D.serviceDependencies(m).filter((d) => d.kind === 'timing').map((d) => d.consumer).sort();
  assert.ok(deps.indexOf('plc-b') >= 0 && deps.indexOf('gm-a') < 0, 'a grandmaster candidate is a source, not a dependant: ' + deps.join(' '));
  const w = W.whatIf(m, ['gm-a']);
  assert.equal(w.deps.find((d) => d.dep.key === 'timing-ptp:plc-b').change, 'alternative');
});
