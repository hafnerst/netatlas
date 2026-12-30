// A demand's optional `service`: with one, its packets carry the protocol
// and port, and the rules on their way decide them, statically (capacity,
// the design report) and in the simulation alike; without one no rule is
// asked, and what shows the demand says so.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { load, model } from './helpers.mjs';

const { loadModel } = load('validation/validate.js');
const { capacityAnalysis } = load('analysis/capacity.js');
const { trafficFlows } = load('analysis/traffic.js');
const { Simulation } = load('analysis/sim/simulation.js');

const NOT_CHECKED = /not checked against rules \(it states no service\)/;
const row = (type, port) => `{id: cm-1, action: ACCEPT, p-type: ${type}, s-ip: ANY, d-ip: ANY${port ? `, d-port: "${port}"` : ''}}`;

const NET = (demand, { type = 'firewall', rows = [] } = {}) => `netatlas: 1
devices:
  - {id: a, type: server, interfaces: [{id: e, ip: 10.1.0.2/24}], routes: [{prefix: 0.0.0.0/0, via: 10.1.0.1}]}
  - id: f
    type: ${type}
    interfaces: [{id: e, ip: 10.1.0.1/24}, {id: g, ip: 10.2.0.1/24}]
    policy: {enabled: true, default_action: deny}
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
    policy: {enabled: true, default_action: deny}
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
