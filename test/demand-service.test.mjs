// A demand's optional `service`: with one, its packets carry the protocol
// and port, and the rules on their way decide them, statically (capacity,
// the design report) and in the simulation alike; without one no rule is
// asked, and what shows the demand says so.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { load, model } from './helpers.mjs';

const { loadModel } = load('validation/validate.js');
const { capacityAnalysis } = load('analysis/capacity.js');
const { whatIf } = load('analysis/whatif.js');
const { trafficFlows } = load('analysis/traffic.js');
const { Simulation } = load('analysis/sim/simulation.js');

const NOT_CHECKED = /not checked against rules \(it states no service\)/;
// (every field written: a row with a gap is not evaluated, and what passes it is not permitted)
const row = (type, port) => `{id: cm-1, action: ACCEPT, dir: UNI, p-type: ${type}, s-host: ANY, s-ip: ANY, d-host: ANY, d-ip: ANY, ingress: ANY, egress: ANY, filter-group: all${type === 'ICMP' ? ', p-option-type: ANY, p-option-code: ANY' : ''}${port ? `, s-port: ANY, d-port: "${port}"` : ''}}`;

const NET = (demand, { type = 'firewall', rows = [] } = {}) => `netatlas: 1
devices:
  - {id: a, type: server, interfaces: [{id: e, ip: 10.1.0.2/24}], routes: [{prefix: 0.0.0.0/0, via: 10.1.0.1}]}
  - id: f
    type: ${type}
    interfaces: [{id: e, ip: 10.1.0.1/24}, {id: g, ip: 10.2.0.1/24}]
    policy: {enabled: true, default_action: deny, filter_groups: [{name: all, bind: [{at: ANY, dir: in}]}]}
    communication_matrix: [${rows.join(', ')}]
  - {id: b, type: server, interfaces: [{id: e, ip: 10.2.0.2/24}], routes: [{prefix: 0.0.0.0/0, via: 10.2.0.1}]}
links:
  - {id: l1, a: "a:e", b: "f:e", speed: 1G}
  - {id: l2, a: "f:g", b: "b:e", speed: 1G}
demands:
  - {id: d, source: a, destination: b, bandwidth: 1M${demand}}
`;

/** What the static side and the simulation say of the demand `d`. */
const both = (text) => {
  const m = model(text);
  const cap = capacityAnalysis(m).demands.find((r) => r.demand.ref === 'demand:d');
  const flow = trafficFlows(m, null).flows.find((f) => f.of === 'demand:d');
  const s = new Simulation(m);
  s.runTo(20000);
  const st = s.status().find((x) => x.protocol === 'demand');
  return { fits: cap.connectivity === 'retained', flows: flow.state === 'up', state: st.state, detail: st.detail, log: s.events() };
};

test('a demand with a service is decided by the rules on its way, the static verdict as the simulation: permitted, refused by another port or protocol', () => {
  const cases = [
    ['udp/16384', [row('UDP', 16384)], true],
    ['udp/16385', [row('UDP', 16384)], false],
    ['tcp/443', [row('TCP', 443)], true],
    ['tcp/443', [row('UDP', 443)], false],
    ['icmp', [row('ICMP')], true],
    ['icmp', [row('TCP', 443)], false],
  ];
  for (const type of ['firewall', 'router']) for (const [service, rows, passes] of cases) {
    const r = both(NET(`, service: ${service}`, { type, rows }));
    const what = `${type}, ${service}, ${rows[0]}`;
    assert.equal(r.fits, passes, `static: ${what}`);
    assert.equal(r.flows, passes, `traffic: ${what}`);
    assert.equal(r.state, passes ? 'Delivered' : 'Lost', `simulated: ${what}: ${r.detail}`);
    assert.match(r.detail, new RegExp(`; sent as ${service}, decided by the rules on its way$`));
    if (!passes) assert.ok(r.log.some((e) => e.kind === 'drop' && e.device === 'f' && /Data d/.test(e.detail)), `f drops it: ${what}`);
  }
});

test('a demand without a service passes a ruleset that permits nothing, and says that no rule was asked', () => {
  const r = both(NET('', { rows: [row('UDP', 16384)] }));
  assert.equal(r.state, 'Delivered');
  assert.match(r.detail, NOT_CHECKED);
  assert.ok(r.log.some((e) => /representative data packet 1 /.test(e.detail) && NOT_CHECKED.test(e.detail)));
});

const MC = (demand, { type, rows }) => `netatlas: 1
devices:
  - {id: src, type: server, interfaces: [{id: e, ip: 10.1.0.2/24}]}
  - id: f
    type: ${type}
    interfaces: [{id: e, ip: 10.1.0.1/24}, {id: g, ip: 10.2.0.1/24}]
    protocols: {pim: {rp: 10.1.0.1}}
    policy: {enabled: true, default_action: deny, filter_groups: [{name: all, bind: [{at: ANY, dir: in}]}]}
    communication_matrix: [${rows.join(', ')}]
  - {id: rx, type: server, interfaces: [{id: e, ip: 10.2.0.2/24, multicast: {join: [239.1.1.1]}}]}
links:
  - {id: l1, a: "src:e", b: "f:e"}
  - {id: l2, a: "f:g", b: "rx:e"}
demands:
  - {id: d, source: src, destination: 239.1.1.1, bandwidth: 1M${demand}}
`;

test('a multicast demand with a service is decided at a router and at a firewall; without one a router passes it and a firewall still sees UDP 5001', () => {
  const received = (text) => {
    const s = new Simulation(model(text));
    s.runTo(30000);
    const rx = s.status().find((x) => x.protocol === 'igmp' && x.device === 'rx');
    return { got: /^\d+ datagrams/.test(rx.detail), detail: s.status().find((x) => x.protocol === 'demand').detail };
  };
  for (const type of ['router', 'firewall']) {
    assert.equal(received(MC(', service: udp/5004', { type, rows: [row('UDP', 5004)] })).got, true, `${type} permits it`);
    assert.equal(received(MC(', service: udp/5004', { type, rows: [row('UDP', 5005)] })).got, false, `${type} refuses it`);
    const plain = received(MC('', { type, rows: [row('UDP', 5004)] }));
    assert.equal(plain.got, type === 'router', `${type} without a service`);
    assert.match(plain.detail, /not checked against rules \(it states no service\), except where a firewall routes it: there as udp\/5001$/);
  }
});

test('the service of a demand is read as an expectation’s; one that can’t be read, or no UDP to a group, is an error at the key', () => {
  const read = (demand, to = 'b') => loadModel(NET(demand).replace('destination: b', `destination: ${to}`));
  assert.equal(read(', service: tcp/443').model.demands[0].service, 'tcp/443');
  assert.equal('service' in read('').model.demands[0], false);
  for (const [service, to, text] of [['tcp', 'b', /"tcp" is not a service: write tcp\/443, udp\/53 or icmp/], ['udp/70000', 'b', /is not a service/], ['tcp/443', '239.1.1.1', /a demand to a multicast group is UDP: write udp\/<port>/], ['icmp', '"ff3e::1"', /is UDP/]]) {
    const errors = read(`, service: ${service}`, to).errors;
    assert.equal(errors.length, 1, service);
    assert.equal(errors[0].path, 'demands.d.service');
    assert.match(errors[0].message, text);
  }
});

test('the design report names a demand’s service, or that no rule was asked; where it finds no path it says only that', () => {
  const { designReportHtml } = load('ui/design-report.js');
  const cells = (text) => {
    const r = loadModel(text);
    const { html } = designReportHtml({ model: r.model, version: '1', fileName: 'x.yaml', issues: { errors: r.errors, warnings: r.warnings, findings: r.findings }, diagrams: [] });
    return html.split('id="demands"')[1].split('</section>')[0];
  };
  const ruled = cells(NET(', service: udp/16384', { rows: [row('UDP', 16384)] }));
  assert.ok(ruled.includes('udp/16384') && !NOT_CHECKED.test(ruled));
  assert.match(cells(NET('', { rows: [row('UDP', 16384)] })), NOT_CHECKED);
  const none = cells(NET(''));
  assert.ok(none.includes('no path') && !NOT_CHECKED.test(none));
});

// a protocol break between two networks: its one rule permits the transfer from a, at 443
const GATE = (demand, { to = '10.1.0.1', source = '10.1.0.2' } = {}) => NET(demand)
  .replace(/  - id: f\n(?:    .*\n)+/, `  - id: f
    type: security_gateway
    interfaces: [{id: e, ip: 10.1.0.1/24}, {id: g, ip: 10.2.0.1/24}]
    services: {separation: {implementation: protocol_break, domains: [{name: A, interfaces: [e]}, {name: B, interfaces: [g]}], directions: [{from: A, to: B}], profiles: [{id: p, type: https, listen: {interface: e, port: 443}, forward: {address: 10.2.0.2, port: 443}}], rules: [{id: r, from: A, to: B, source: ${source}, destination: 10.2.0.2, protocol: tcp, ports: "443", profile: p}]}}
`)
  .replace('destination: b', `destination: ${to}`);

test('a Security gateway that breaks the protocol refuses a demand on both sides: from a source its rule doesn’t permit, at a port without a transfer profile, and through it', () => {
  const cases = [
    ['the permitted transfer', GATE(', service: tcp/443'), true],
    ['another source', GATE(', service: tcp/443', { source: '10.1.0.99' }), false],
    ['another port', GATE(', service: tcp/80'), false],
    ['another protocol', GATE(', service: udp/443'), false],
    ['through it', GATE(', service: tcp/443', { to: 'b' }), false],
    ['a ping to the gateway itself', GATE(', service: icmp'), true],
  ];
  for (const [name, text, passes] of cases) {
    const r = both(text);
    assert.deepEqual([r.fits, r.flows, r.state], [passes, passes, passes ? 'Delivered' : 'Lost'], `${name}: ${r.detail}`);
    if (!passes) assert.ok(r.log.some((e) => e.kind === 'drop' && e.device === 'f'), `f says why: ${name}`);
  }
});

test('what the rules can’t decide is not claimed: a row by the source port and a policy that isn’t stated leave the report undecided; the simulation names the source port and the device', () => {
  const result = (text) => {
    const cap = capacityAnalysis(model(text));
    return { ...cap.demands[0], all: cap.text };
  };
  const sport = NET(', service: udp/16384', { rows: [row('UDP', 16384).replace('s-port: ANY', 's-port: "1000"')] });
  const a = result(sport);
  assert.equal(a.connectivity, 'unknown');
  assert.match(a.text, /^not decided whether the rules let it pass: f’s policy decides by the source port/);
  assert.match(a.all, /, 1 not decided by the rules$/);
  assert.ok(both(sport).log.some((e) => /representative data packet 1 from a \(10\.1\.0\.2, source port 40000\)/.test(e.detail)));
  const unstated = NET(', service: udp/16384').replace(/    policy: .*\n    communication_matrix: .*\n/, '');
  assert.equal(result(unstated).connectivity, 'unknown');
  const s = both(unstated);
  assert.equal(s.state, 'Delivered');
  assert.match(s.detail, /; sent as udp\/16384, passed without a decision at f \(the rules there can't be evaluated\)$/);
  // without a service nothing changes: no rule is asked
  assert.equal(result(unstated.replace(', service: udp/16384', '')).connectivity, 'retained');
});

test('a demand in a tunnel: where the firewall on the way states no policy, it passed the tunnel’s packets without a decision, and the simulation says so', () => {
  const tunnel = (protocol, policy) => `netatlas: 1
devices:
  - {id: h1, type: server, interfaces: [{id: e, ip: 10.1.0.10/24}], routes: [{prefix: 0.0.0.0/0, via: 10.1.0.1}]}
  - {id: r1, type: router, interfaces: [{id: lan, ip: 10.1.0.1/24}, {id: wan, ip: 198.51.100.1/30}], logical_interfaces: [{id: tun0, type: tunnel, ip: 172.16.0.1/30, source: wan, destination: 203.0.113.1}], routes: [{prefix: 203.0.113.0/30, via: 198.51.100.2}, {prefix: 10.2.0.0/24, via: 172.16.0.2}]}
  - {id: f, type: firewall, interfaces: [{id: a, ip: 198.51.100.2/30}, {id: b, ip: 203.0.113.2/30}]${policy}}
  - {id: r2, type: router, interfaces: [{id: wan, ip: 203.0.113.1/30}, {id: lan, ip: 10.2.0.1/24}], logical_interfaces: [{id: tun0, type: tunnel, ip: 172.16.0.2/30, source: wan, destination: 198.51.100.1}], routes: [{prefix: 198.51.100.0/30, via: 203.0.113.2}, {prefix: 10.1.0.0/24, via: 172.16.0.1}]}
  - {id: h2, type: server, interfaces: [{id: e, ip: 10.2.0.10/24}], routes: [{prefix: 0.0.0.0/0, via: 10.2.0.1}]}
links: [{id: a, a: "h1:e", b: "r1:lan"}, {id: b, a: "r1:wan", b: "f:a"}, {id: c, a: "f:b", b: "r2:wan"}, {id: d, a: "r2:lan", b: "h2:e"}]
relations: [{id: g, protocol: ${protocol}, endpoints: ["r1:tun0", "r2:tun0"]}]
demands: [{id: d, source: h1, destination: h2, bandwidth: 1M, service: udp/16384}]
`;
  for (const protocol of ['gre', 'ipsec', 'wireguard']) for (const [policy, end] of [
    ['', /; sent as udp\/16384, passed without a decision at f \(/],
    [', policy: {enabled: true, default_action: allow}', /; sent as udp\/16384, decided by the rules on its way$/],
  ]) {
    const r = both(tunnel(protocol, policy));
    assert.equal(r.state, 'Delivered', `${protocol}${policy}`);
    assert.match(r.detail, end, `${protocol}${policy}`);
  }
});

test('a demand the rules can’t decide: its traffic flow says so, and a failure that cuts its way counts as lost', () => {
  const text = NET(', service: udp/16384').replace(/    policy: .*\n    communication_matrix: .*\n/, '');
  const flow = (x) => trafficFlows(model(x), null).flows.find((f) => f.of === 'demand:d');
  const f = flow(text);
  assert.equal(f.state, 'up');
  assert.match(f.undecided, /^f has no policy written/);
  assert.match(f.pathText, /; not decided whether the rules let it pass: f has no policy written/);
  // decided, or without a service: no mark
  for (const x of [NET(', service: udp/16384', { rows: [row('UDP', 16384)] }), text.replace(', service: udp/16384', '')]) {
    assert.equal(flow(x).state, 'up');
    assert.equal(flow(x).undecided, undefined);
    assert.doesNotMatch(flow(x).pathText, /not decided/);
  }
  const after = (x) => {
    const { before, changes } = whatIf(model(x), ['link:l2']).capacity;
    return [before.demands[0].connectivity, changes[0].change];
  };
  assert.deepEqual(after(text), ['unknown', 'lost']);
  assert.deepEqual(after(NET(', service: udp/16384', { rows: [row('UDP', 16384)] })), ['retained', 'lost']);
});
