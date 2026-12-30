// The public example remote-sensor-site.yaml: what its comments say of it holds. Two VPN gateways end IPsec, the routers
// behind them GRE and OSPF; time (NTS) and DNS leave directly; the rules permit that and nothing else.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { example, load, validate } from './helpers.mjs';

const X = load('analysis/expectations.js');
const EX = load('analysis/sim/experiment.js');
const { checkCommunication } = load('analysis/communication.js');
const { Simulation } = load('analysis/sim/simulation.js');

const result = validate.loadModel(example('remote-sensor-site.yaml'));
const model = result.model;
const SITES = [['ps', 'cc'], ['cc', 'ps']];
const up = (s, dev, protocol, peer) => s.sessions(dev, protocol, peer).some((x) => x.up);

test('it loads clean, and its expectations are satisfied', () => {
  assert.deepEqual([result.errors, result.warnings, result.findings], [[], [], []]);
  assert.equal(model.expectations.length, 8);
  assert.deepEqual(X.evaluateExpectations(model).results.map((e) => [e.id, e.verdict]), model.expectations.map((e) => [e.id, 'satisfied']));
});

test('in the simulation the gateways end IPsec, the routers GRE and OSPF, and both routers get their time by NTS', () => {
  const s = new Simulation(model);
  s.runTo(150000);
  for (const [a, b] of SITES) {
    assert.ok(up(s, `${a}-vpn`, 'ipsec', `${b}-vpn`), `${a}: IPsec`);
    assert.deepEqual([s.sessions(`${a}-rtr`, 'ipsec').length, s.sessions(`${a}-vpn`, 'gre').length], [0, 0], `${a}: one device per tunnel`);
    assert.ok(up(s, `${a}-rtr`, 'gre', `${b}-rtr`), `${a}: GRE`);
    assert.ok(up(s, `${a}-rtr`, 'ospf', `${b}-rtr`), `${a}: OSPF`);
    for (const t of ['ext-time1', 'ext-time2']) for (const p of ['nts-ke', 'ntp']) assert.ok(up(s, `${a}-rtr`, p, t), `${a}: ${p} with ${t}`);
  }
  const synced = new Set(s.events().filter((e) => e.protocol === 'ntp' && e.what === 'synchronized').map((e) => e.device));
  assert.deepEqual([...synced].sort(), ['cc-calls', 'cc-collector', 'cc-rtr', 'ps-flow', 'ps-rtr']);
  const name = s.sendTest({ from: 'ps-rtr', to: 'time1.example.net', kind: 'tcp', port: 4460 });
  s.runTo(s.now + 10000);
  assert.ok(name.ok, name.result);
  assert.ok(s.events().some((e) => e.protocol === 'dns' && /time1\.example\.net A 192\.0\.2\.123|time1\.example\.net = 192\.0\.2\.123/.test(e.detail)), 'the external DNS service answered');
});

test('what the rules do not name is refused, in Trace path and in the simulation', () => {
  const s = new Simulation(model);
  s.runTo(60000);
  const refused = [
    ['ps-flow', 'ps-phone', 'udp', 16384], ['ps-flow', 'cc-phone', 'udp', 16384], ['ps-flow', 'cc-calls', 'tcp', 5060],
    ['ps-flow', 'cc-collector', 'tcp', 22], ['ps-flow', 'ext-time1', 'udp', 123], ['ps-flow', 'ext-dns', 'udp', 53],
    ['ps-phone', 'cc-collector', 'tcp', 9000], ['ps-phone', 'ext-dns', 'udp', 53], ['cc-collector', 'ps-flow', 'tcp', 22],
    ['cc-collector', 'ext-time1', 'tcp', 4460], ['ps-rtr', 'ext-time1', 'tcp', 443], ['ps-rtr', 'cc-vpn', 'udp', 500],
    ['ext-dns', '198.51.100.3', 'udp', 123], ['ext-dns', '198.51.100.3', 'tcp', 22], ['ext-dns', '198.51.100.2', 'udp', 500], ['ext-dns', '203.0.113.2', 'tcp', 22],
  ];
  const sent = refused.map(([from, to, kind, port]) => [from, to, kind, port, s.sendTest({ from, to, kind, port })]);
  s.runTo(s.now + 15000);
  assert.equal(sent.length, 16);
  for (const [from, to, kind, port, t] of sent) {
    assert.equal(checkCommunication(model, { from, to, service: `${kind}/${port}` }).verdict, 'violated', `Trace path: ${from} to ${to} ${kind}/${port}`);
    assert.ok(typeof t !== 'string' && !t.ok, `simulation: ${from} to ${to} ${kind}/${port}: ${typeof t === 'string' ? t : t.result}`);
  }
});

test('without IPsec the routers’ GRE has no other way: nothing internal crosses the internet in clear text', () => {
  const s = new Simulation(model);
  s.runTo(60000);
  const inside = /\b10\.(60|70|255)\.\d+\.\d+ → 10\.|172\.31\.255\.\d+ → /;
  const onInternet = () => s.events().filter((e) => e.device === 'inet' && e.what === 'routed');
  assert.ok(onInternet().some((e) => /198\.51\.100\.2 → 203\.0\.113\.2/.test(e.detail)), 'the encrypted packets cross it');
  assert.equal(s.fail('relation:ipsec-sites'), true);
  s.runTo(s.now + 120000);
  assert.ok(!up(s, 'ps-rtr', 'ospf', 'cc-rtr'), 'OSPF is lost with IPsec');
  assert.deepEqual(onInternet().filter((e) => inside.test(e.detail)).map((e) => e.detail), []);
});

test('its saved experiment passes, the same on every run', () => {
  assert.deepEqual(model.experiments.map((x) => [x.id, x.problems]), [['uplink-outage', []]]);
  const x = model.experiments[0];
  const run = () => new EX.ExperimentRunner(model, x, 'fp').runAll();
  const r = run();
  assert.equal(r.observations.length, 12);
  assert.deepEqual(r.observations.map((o) => o.outcome), x.observations.map(() => 'satisfied'));
  assert.deepEqual(run(), r);
});
