// The management ports of a managed device (SSH, Telnet, HTTP(S), SNMP) as its settings say: Trace path's destination
// listener and the simulation's open ports are decided by one rule (analysis/management-access.ts), paired here.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { load, validate } from './helpers.mjs';

const C = load('analysis/communication.js');
const S = load('analysis/sim/simulation.js');
const MA = load('analysis/management-access.js');
const Checks = load('analysis/checks.js');

const model = (text) => {
  const r = validate.loadModel(text);
  assert.deepEqual(r.errors.map((e) => e.message), []);
  return r.model;
};

/** pc (10.0.0.10, 2001:db8:a::10) — r1 (a, b, lo0) — far (10.2.0.10) behind b. */
const NET = (settings, { dev = '', rel = '', bVrf = '' } = {}) => `netatlas: 1
title: management access
devices:
  - {id: pc, type: endpoint, interfaces: [{id: e0, ip: [10.0.0.10/24, 2001:db8:a::10/64]}], routes: [{prefix: 0.0.0.0/0, via: 10.0.0.1}, {prefix: "::/0", via: 2001:db8:a::1}]}
  - id: r1
    type: router
    settings: ${settings}
${dev}    interfaces:
      - {id: a, ip: [10.0.0.1/24, 2001:db8:a::1/64]}
      - {id: b, ip: 10.2.0.1/24${bVrf ? `, vrf: ${bVrf}` : ''}}
    logical_interfaces: [{id: lo0, type: loopback, ip: 10.255.0.1/32}]
  - {id: far, type: endpoint, interfaces: [{id: e0, ip: 10.2.0.10/24}], routes: [{prefix: 0.0.0.0/0, via: 10.2.0.1}]}
links:
  - {id: l1, a: "pc:e0", b: "r1:a"}
  - {id: l2, a: "r1:b", b: "far:e0"}
${rel ? `relations:\n  - ${rel}\n` : ''}`;

const check = (m, to, service, from = 'pc') => C.checkCommunication(m, { from, to, service });
const listener = (c) => c.layers.find((l) => l.id === 'listener');

/** A test message in the simulation: whether it succeeds, and the log of the run. */
const sent = (m, to, service, from = 'pc') => {
  const [kind, port] = service.split('/');
  const s = new S.Simulation(m);
  s.runTo(20000);
  const t = s.sendTest({ from, to, kind, port: Number(port) });
  assert.equal(typeof t, 'object', String(t));
  s.runTo(60000);
  return { ok: !!t.ok, result: t.result, log: s.engine.log.map((e) => e.detail).join('\n') };
};
/** Both sides: the verdict, and the message that agrees with it (only 'satisfied' gets an answer). */
const both = (m, to, service, verdict, from) => {
  const c = check(m, to, service, from);
  const l = listener(c);
  assert.equal(l.verdict, verdict, `${to} ${service}: ${c.headline}`);
  const r = sent(m, to, service, from);
  assert.equal(r.ok, verdict === 'satisfied', `${to} ${service}: simulated ${r.ok}, static ${c.headline}`);
  return { c, l, r };
};

test('a service that is on answers on its port, one that is off does not, one not stated is undecided', () => {
  const m = model(NET('{management: {ssh: true, ssh_port: 2222, telnet: false, https: true}, snmp: {enabled: true}}'));
  both(m, '10.0.0.1', 'tcp/2222', 'satisfied');
  both(m, '10.0.0.1', 'tcp/443', 'satisfied');
  both(m, '10.0.0.1', 'udp/161', 'satisfied');
  both(m, '2001:db8:a::1', 'tcp/443', 'satisfied');
  const off = both(m, '10.0.0.1', 'tcp/23', 'violated');
  assert.match(off.l.text, /switched off in its settings \(management\.telnet\)/);
  assert.deepEqual(off.c.remedies.map((r) => r.at), [{ ref: 'device:r1', field: 'settings.management.telnet' }]);
  const open = both(m, '10.0.0.1', 'tcp/80', 'indeterminate');
  assert.match(open.c.headline, /not stated whether HTTP is on \(management\.http\)/);
  assert.doesNotMatch(open.c.headline, /[Nn]othing listens/);
  assert.match(open.r.log, /management\.http/, 'the simulation says why it takes it as closed');
  // SSH moved: nothing of the management is on 22
  assert.equal(listener(check(m, '10.0.0.1', 'tcp/22')).verdict, 'violated');
});

test('SSH on another port: a question about TCP 22 says where SSH is, with the setting, on both sides', () => {
  const at = (settings, o) => both(model(NET(settings, o)), '10.0.0.1', 'tcp/22', 'violated');
  for (const ssh of ['ssh: true, ', '']) {
    const x = at(`{management: {${ssh}ssh_port: 2222}}`);
    assert.equal(x.l.text, 'Nothing listens on TCP 22 at r1: the SSH port of r1 is TCP 2222 (management.ssh_port)');
    assert.deepEqual(x.c.remedies.map((r) => [r.text, r.at]), [['Ask r1 on TCP 2222, or change its SSH port', { ref: 'device:r1', field: 'settings.management.ssh_port' }]]);
    assert.equal(x.r.result, 'connection refused: RST from 10.0.0.1 (r1): the SSH port of r1 is TCP 2222 (management.ssh_port)');
  }
  // SSH off: another port would not help
  const off = at('{management: {ssh: false, ssh_port: 2222}}');
  assert.doesNotMatch(off.l.text + off.r.result, /2222/);
  assert.deepEqual(off.c.remedies.filter((r) => /ssh_port/.test((r.at && r.at.field) || '')), []);
});

test('what is not stated is said in one clause, and a refused login names its reason in the result', () => {
  const open = both(model(NET('{management: {https: true}}')), '10.0.0.1', 'tcp/22', 'indeterminate');
  assert.equal(open.l.text, 'TCP 22 at r1: not stated whether SSH is on (management.ssh); the device’s own default decides');
  assert.equal(open.r.result, 'connection refused: RST from 10.0.0.1 (r1): not stated whether SSH is on (management.ssh); the device’s own default decides; the simulation takes it as closed');
  const other = both(model(NET('{management: {ssh: true, interface: lo0}}')), '10.0.0.1', 'tcp/22', 'indeterminate');
  assert.equal(other.l.text, 'TCP 22 at r1: not stated whether SSH also answers at a; the settings name lo0 for it');
  const out = both(model(NET('{management: {ssh: true, allowed_networks: [10.9.0.0/24]}}')), '10.0.0.1', 'tcp/22', 'violated');
  assert.equal(out.r.result, 'connection refused: RST from 10.0.0.1 (r1): SSH refuses 10.0.0.10: it is outside management.allowed_networks (10.9.0.0/24)');
  // and so does the diagnosis of a send
  const s = new S.Simulation(model(NET('{management: {ssh: true, allowed_networks: [10.9.0.0/24]}}')));
  s.runTo(20000);
  const run = s.sendPlan({ delivery: 'unicast', from: 'pc', kind: 'tcp', to: 'r1', toIface: 'a', toAddr: '10.0.0.1', port: 22 });
  s.runTo(60000);
  const d = load('analysis/diagnosis.js').diagnose({ check: out.c, context: load('analysis/result.js').configuredContext('t'), runtime: s.runEvidence(run) });
  assert.match(JSON.stringify(d), /TCP port 22 is closed there — SSH refuses 10\.0\.0\.10/);
  const off = both(model(NET('{management: {ssh: false}}')), '10.0.0.1', 'tcp/22', 'violated');
  assert.match(off.r.result, /\(r1\): SSH is switched off in its settings \(management\.ssh\)$/);
});

test('the allowed networks decide the source: logins by the management list, SNMP by its own, each family', () => {
  const m = model(NET('{management: {ssh: true, allowed_networks: [10.0.0.0/24]}, snmp: {enabled: true, allowed_networks: [10.2.0.0/24, "2001:db8:a::/64"]}}'));
  both(m, '10.0.0.1', 'tcp/22', 'satisfied');
  const far = both(m, '10.2.0.1', 'tcp/22', 'violated', 'far');
  assert.match(far.l.text, /refuses 10\.2\.0\.10: it is outside management\.allowed_networks \(10\.0\.0\.0\/24\)/);
  assert.equal(far.c.remedies[0].at.field, 'settings.management.allowed_networks');
  both(m, '2001:db8:a::1', 'tcp/22', 'violated');
  both(m, '10.2.0.1', 'udp/161', 'satisfied', 'far');
  const quiet = both(m, '10.0.0.1', 'udp/161', 'violated');
  assert.match(quiet.r.log, /does not answer/);
  assert.doesNotMatch(quiet.r.log, /port unreachable/);
  both(m, '2001:db8:a::1', 'udp/161', 'satisfied');
});

test('the networks refuse a source also where the service itself is not stated', () => {
  const m = model(NET('{management: {allowed_networks: [10.0.0.0/24]}}'));
  both(m, '10.2.0.1', 'tcp/22', 'violated', 'far');
  both(m, '10.0.0.1', 'tcp/22', 'indeterminate');
});

test('the source is the one that arrives: after a NAT on the way', () => {
  const nat = (allowed) => model(`netatlas: 1
title: nat
devices:
  - {id: pc, type: endpoint, interfaces: [{id: e0, ip: 10.0.0.10/24}], routes: [{prefix: 0.0.0.0/0, via: 10.0.0.1}]}
  - id: gw
    type: router
    services: {nat: {enabled: true}}
    interfaces: [{id: in, ip: 10.0.0.1/24}, {id: out, ip: 192.0.2.1/24}]
    nat_rules:
      - {id: nat-1, nat-type: SNAT, s-host: pc, d-host: ANY, nat-ip: 10.0.0.10, translation-ip: out, p-type: ANY, network-interface: in}
  - {id: r1, type: router, settings: {management: {ssh: true, allowed_networks: [${allowed}]}}, interfaces: [{id: a, ip: 192.0.2.2/24}]}
links: [{id: l1, a: "pc:e0", b: "gw:in"}, {id: l2, a: "gw:out", b: "r1:a"}]
`);
  both(nat('192.0.2.1/32'), '192.0.2.2', 'tcp/22', 'satisfied');
  both(nat('10.0.0.0/24'), '192.0.2.2', 'tcp/22', 'violated');
});

test('the input rules and the allowed networks are both conditions', () => {
  const row = (ip) => `{id: cm-1, s-host: ANY, s-ip: ${ip}, d-host: ANY, d-ip: ANY, p-type: TCP, s-port: ANY, d-port: "22", dir: UNI, ingress: ANY, egress: ANY, action: ACCEPT, filter-group: IN}`;
  const dev = (ip) => `    policy: {enabled: true, default_action: allow, stateful: true, filter_groups: [{name: IN, kind: input, default_action: deny}]}\n    communication_matrix:\n      - ${row(ip)}\n`;
  const at = (ip, allowed) => model(NET(`{management: {ssh: true, allowed_networks: [${allowed}]}}`, { dev: dev(ip) }));
  for (const [ip, allowed, works] of [['10.0.0.0/24', '10.0.0.0/24', true], ['10.0.0.0/24', '10.9.0.0/24', false], ['10.9.0.0/24', '10.0.0.0/24', false]]) {
    const m = at(ip, allowed);
    const c = check(m, '10.0.0.1', 'tcp/22');
    assert.equal(c.verdict, works ? 'satisfied' : 'violated', `${ip} ${allowed}: ${c.headline}`);
    assert.equal(sent(m, '10.0.0.1', 'tcp/22').ok, works);
  }
});

test('the VRF and the interface the settings state for a service', () => {
  const vrf = model(NET('{management: {ssh: true, vrf: mgmt}}', { bVrf: 'mgmt' }));
  both(vrf, '10.2.0.1', 'tcp/22', 'satisfied', 'far');
  const other = both(vrf, '10.0.0.1', 'tcp/22', 'violated');
  assert.match(other.l.text, /answers in VRF mgmt only/);
  const lo = model(NET('{management: {ssh: true, https: true, interface: lo0, sources: [{service: https, interface: a}]}}'));
  both(lo, '10.255.0.1', 'tcp/22', 'satisfied');
  both(lo, '10.0.0.1', 'tcp/22', 'indeterminate');
  both(lo, '10.0.0.1', 'tcp/443', 'satisfied');
});

test('a relation the device serves says the port is used; it opens neither what is off nor what the networks refuse', () => {
  const rel = '{id: web, protocol: https, endpoints: [pc, r1]}';
  const run = (settings) => {
    const m = model(NET(settings, { rel }));
    const c = check(m, '10.0.0.1', 'tcp/443');
    const s = new S.Simulation(m);
    s.runTo(90000);
    // (the relation's own messages: refused ones are in the log)
    const refused = s.engine.log.some((e) => /TCP port 443 is closed on r1 \(HTTPS/.test(e.detail));
    return { verdict: listener(c).verdict, test: sent(m, '10.0.0.1', 'tcp/443').ok, refused };
  };
  for (const [settings, verdict] of [['{snmp: {enabled: false}}', 'satisfied'], ['{management: {https: true}}', 'satisfied'], ['{management: {https: false}}', 'violated'], ['{management: {https: true, allowed_networks: [10.9.0.0/24]}}', 'violated']]) {
    const r = run(settings);
    assert.equal(r.verdict, verdict, settings);
    assert.equal(r.test, verdict === 'satisfied', settings);
    assert.equal(r.refused, verdict !== 'satisfied', settings);
  }
});

test('an SNMP relation is refused outside the SNMP networks, in the simulation too', () => {
  for (const [nets, ok] of [['10.0.0.0/24', true], ['10.9.0.0/24', false]]) {
    const m = model(NET(`{snmp: {enabled: true, allowed_networks: [${nets}]}}`, { rel: '{id: nms, protocol: snmp, direction: unidirectional, endpoints: [r1, pc]}' }));
    assert.equal(listener(check(m, '10.0.0.1', 'udp/161')).verdict, ok ? 'satisfied' : 'violated');
    const s = new S.Simulation(m);
    s.runTo(120000);
    const sentAny = s.engine.log.some((e) => e.protocol === 'snmp' && e.kind === 'message');
    assert.ok(sentAny, 'the relation sends its queries');
    assert.equal(s.engine.log.some((e) => /does not answer .*snmp\.allowed_networks/.test(e.detail)), !ok);
  }
});

test('a monitoring server that lists a device uses its SNMP: answered where it is not stated, refused where it is off', () => {
  for (const [settings, verdict] of [['{management: {ssh: true}}', 'satisfied'], ['{snmp: {enabled: false}}', 'violated']]) {
    const m = model(NET(settings).replace('{id: far, type: endpoint,', '{id: far, type: server, services: {monitoring: {targets: [r1]}},'));
    both(m, '10.2.0.1', 'udp/161', verdict, 'far');
    const s = new S.Simulation(m);
    s.runTo(90000);
    const row = s.status().find((x) => /snmp/i.test(x.name));
    assert.ok(row, 'it polls the device');
    assert.equal(row.up, verdict === 'satisfied');
  }
});

test('a Security gateway is managed at its management interfaces only', () => {
  const m = model(`netatlas: 1
title: gw
devices:
  - id: gw
    type: security_gateway
    management: [mgmt0]
    settings: {management: {https: true}}
    services:
      separation:
        implementation: filtering_router
        domains: [{name: Low, interfaces: [p1]}, {name: High, interfaces: [p2]}]
        directions: [{from: High, to: Low}]
        rules: [{id: r1, from: High, to: Low, source: any, destination: any, protocol: any}]
    interfaces: [{id: p1, ip: 10.1.0.1/24}, {id: p2, ip: 10.2.0.1/24}, {id: mgmt0, ip: 10.99.0.1/24}]
  - {id: adm, type: endpoint, interfaces: [{id: e0, ip: 10.99.0.9/24}]}
  - {id: h, type: endpoint, interfaces: [{id: e0, ip: 10.2.0.10/24}], routes: [{prefix: 0.0.0.0/0, via: 10.2.0.1}]}
links: [{id: l1, a: "gw:mgmt0", b: "adm:e0"}, {id: l2, a: "gw:p2", b: "h:e0"}]
`);
  both(m, '10.99.0.1', 'tcp/443', 'satisfied', 'adm');
  assert.equal(MA.managementAnswer(m, 'gw', { proto: 'tcp', port: 443, iface: 'p2' }).verdict, 'closed');
  assert.notEqual(check(m, '10.2.0.1', 'tcp/443', 'h').verdict, 'satisfied');
  assert.equal(sent(m, '10.2.0.1', 'tcp/443', 'h').ok, false);
});

test('a service of its own on the port is that service, and a host has no management ports', () => {
  const m = model(NET('{management: {ssh: false, ssh_port: 4460, allowed_networks: [10.9.0.0/24]}}', { dev: '    services: {ntp: {stratum: 2, nts: true}}\n' }));
  both(m, '10.0.0.1', 'tcp/4460', 'satisfied');
  const pc = both(m, '10.0.0.10', 'tcp/22', 'violated', 'far');
  assert.match(pc.c.headline, /nothing listens/i);
});

test('the check of a login row outside the allowed networks follows the SSH port', () => {
  const row = `{id: cm-1, s-host: ANY, s-ip: 10.9.0.0/24, d-host: ANY, d-ip: ANY, p-type: TCP, s-port: ANY, d-port: "2222", dir: UNI, ingress: ANY, egress: ANY, action: ACCEPT, filter-group: IN}`;
  const dev = `    policy: {enabled: true, default_action: allow, stateful: true, filter_groups: [{name: IN, kind: input, default_action: deny}]}\n    communication_matrix:\n      - ${row}\n`;
  const found = (port) => Checks.runChecks(model(NET(`{management: {ssh: true${port}, allowed_networks: [10.0.0.0/24]}}`, { dev }))).filter((f) => f.check === 'management-acl-outside').length;
  assert.equal(found(', ssh_port: 2222'), 1);
  assert.equal(found(''), 0);
});
