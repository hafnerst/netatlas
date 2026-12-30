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

test('readings and calls are dropped only until OSPF is up, after about 20 seconds, as its comment says', () => {
  assert.match(example('remote-sensor-site.yaml'), /# In the simulation the sites reach each other after about 20 seconds, when\n# OSPF is up\./);
  const s = new Simulation(model);
  s.runTo(120000);
  const full = s.events().filter((e) => e.protocol === 'ospf' && e.what === 'Full').map((e) => e.t);
  assert.equal(full.length, 2);
  assert.ok(Math.min(...full) > 15000 && Math.max(...full) < 25000, full.join(', '));
  const drops = s.events().filter((e) => e.kind === 'drop').map((e) => e.t);
  assert.ok(drops.length > 0 && Math.max(...drops) < Math.max(...full), `${drops.length} drops, the last at ${Math.max(...drops)}`);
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

test('without the tunnel the routers’ GRE has no other way: nothing internal crosses the internet in clear text', () => {
  const inside = /\b10\.(60|70|255)\.\d+\.\d+ → 10\.|172\.31\.255\.\d+ → /;
  // (IPsec itself; the cable that brings the station's GRE to its gateway; the station's gateway)
  const broken = [['IPsec', (s) => s.fail('relation:ipsec-sites')], ['l-ps-gre', (s) => s.fail('link:l-ps-gre')], ['ps-vpn', (s) => s.powerOff('ps-vpn')]];
  for (const [what, fail] of broken) {
    const s = new Simulation(model);
    s.runTo(60000);
    const onInternet = () => s.events().filter((e) => e.device === 'inet' && e.what === 'routed');
    assert.ok(onInternet().some((e) => /198\.51\.100\.2 → 203\.0\.113\.2/.test(e.detail)), `${what}: the encrypted packets cross it before`);
    assert.ok(up(s, 'ps-rtr', 'ospf', 'cc-rtr'), `${what}: OSPF is up before`);
    assert.notEqual(fail(s), false, what);
    s.runTo(s.now + 120000);
    assert.ok(!up(s, 'ps-rtr', 'ospf', 'cc-rtr'), `${what}: OSPF is lost`);
    assert.deepEqual(onInternet().filter((e) => inside.test(e.detail)).map((e) => e.detail), [], what);
  }
});

test('each router may ask the DNS service by UDP and by TCP; only the named hosts get the time from a router', () => {
  const verdict = (from, to, service) => checkCommunication(model, { from, to, service }).verdict;
  const s = new Simulation(model);
  s.runTo(60000);
  const denied = (from, to, port) => {
    const n = s.events().length;
    s.sendTest({ from, to, kind: 'tcp', port });
    s.runTo(s.now + 2000);
    return s.events().slice(n).some((e) => e.kind === 'drop' && e.device === from);
  };
  for (const [r] of SITES) {
    // (nothing in the model listens on TCP 53: the rules let it out, the server refuses it)
    assert.ok(!denied(`${r}-rtr`, 'ext-dns', 53), `${r}: TCP 53 leaves the router`);
    assert.ok(denied(`${r}-rtr`, 'ext-dns', 54), `${r}: TCP 54 does not`);
    assert.equal(verdict(`${r}-rtr`, 'ext-dns', 'udp/53'), 'satisfied');
  }
  for (const [from, to, want] of [['ps-flow', '10.60.10.1', 'satisfied'], ['cc-collector', '10.70.10.1', 'satisfied'], ['cc-calls', '10.70.20.1', 'satisfied'], ['cc-phone', '10.70.20.1', 'violated'], ['ps-phone', '10.60.20.1', 'violated']]) assert.equal(verdict(from, to, 'udp/123'), want, `${from}: time`);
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

test('each of the tunnels’ own rows is needed or not as Trace path says: denied one by one, the readings pass exactly where the simulation delivers them', () => {
  const text = example('remote-sensor-site.yaml');
  // (ps-vpn starts IKE, cc-vpn only responds (`initiate`), and cc-rtr's end opens GRE; what a stateful gateway sent itself
  // lets the answer in: cm-22 and cm-42)
  for (const [id, works] of [['cm-2', false], ['cm-3', false], ['cm-43', false], ['cm-10', false], ['cm-23', false], ['cm-44', false], ['cm-4', true], ['cm-22', true], ['cm-42', true], ['cm-45', true]]) {
    const denied = text.replace(new RegExp(`(- id: ${id}\\n(?:        .*\\n)*?        action: )ACCEPT`), '$1DENY');
    assert.notEqual(denied, text, id);
    const m = validate.loadModel(denied).model;
    const s = new Simulation(m);
    s.runTo(40000);
    const sent = s.sendTest({ from: 'ps-flow', to: 'cc-collector', kind: 'tcp', port: 9000 });
    s.runTo(s.now + 6000);
    const c = checkCommunication(m, { from: 'ps-flow', to: 'cc-collector', service: 'tcp/9000' });
    assert.deepEqual([sent.ok, c.verdict], [works, works ? 'satisfied' : 'violated'], `${id}: ${sent.result}; ${c.headline}`);
  }
});
