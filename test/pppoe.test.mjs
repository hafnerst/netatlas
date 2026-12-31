// PPPoE: the format, both sides in the simulation (sessions, the limit, reconnects, lost lines), the checks, the
// device export and the editor. The private house uses it (test/house.test.mjs).
import test from 'node:test';
import assert from 'node:assert/strict';
import { example, load } from './helpers.mjs';

const { loadModel } = load('validation/validate.js');
const { Simulation } = load('analysis/sim/simulation.js');
const { runChecks } = load('analysis/checks.js');
const { checkCommunication } = load('analysis/communication.js');

const model = ({ login = '{username: home, password: <dsl>}', wan = 'ipv4: pppoe', srv = '', nat = 'wan', limit = ', session_limit: 10m', extra = '', web = '' } = {}) => `netatlas: 1
title: wan
networks: [{id: lan, cidr: 192.168.1.0/24}]
devices:
  - {id: pc, type: endpoint, interfaces: [{id: e, ip: 192.168.1.10/24}], routes: [{prefix: 0.0.0.0/0, via: 192.168.1.1}]}
  - id: gw
    type: router
    services: {nat: {enabled: true}}
    interfaces: [{id: lan, ip: 192.168.1.1/24}, {id: wan, ${wan}, pppoe: ${login}}]
    nat_rules: [{id: nat-1, nat-type: SNAT, s-host: lan, d-host: ANY, translation-ip: ${nat}, p-type: ANY, network-interface: lan}]
  - id: isp
    type: router
    interfaces: [{id: a}, {id: b, ip: 198.51.100.1/24}]
    logical_interfaces: [{id: lo0, type: loopback, ip: 203.0.113.1/32}]
    services: {pppoe: {interfaces: [a], pool: 203.0.113.10-203.0.113.12, gateway: 203.0.113.1, dns: [198.51.100.10]${limit}${srv}}}
  - {id: web, type: server, services: {applications: [{id: w, name: Web, profile: tcp_server, port: 443}]${web}}, interfaces: [{id: e, ip: 198.51.100.10/24}], routes: [{prefix: 0.0.0.0/0, via: 198.51.100.1}]}
${extra}links: [{id: l1, a: "pc:e", b: "gw:lan"}, {id: l2, a: "gw:wan", b: "isp:a"}, {id: l3, a: "isp:b", b: "web:e"}]
`;
const ok = (o) => {
  const r = loadModel(model(o));
  assert.deepEqual(r.errors.map((e) => `${e.path}: ${e.message}`), []);
  return r.model;
};
const errors = (o) => loadModel(model(o)).errors.map((e) => `${e.path}: ${e.message}`);
const lease = (s) => (s.leases().find((l) => l.dev === 'gw') || { text: 'none' }).text;
const send = (s, x = {}) => {
  const t = s.sendTest({ from: 'pc', to: 'web', kind: 'icmp', ...x });
  assert.notEqual(typeof t, 'string', String(t));
  s.runTo(s.now + 8000);
  return t;
};

test('the provider assigns address, default route and MTU 1492; the traffic is translated to the interface', () => {
  const s = new Simulation(ok());
  s.runTo(20000);
  assert.equal(lease(s), '203.0.113.10/32');
  assert.equal(send(s).ok, true);
  assert.equal(send(s, { kind: 'tcp', port: 443 }).ok, true);
  const big = send(s, { size: 1472, df: true });
  assert.equal(big.ok, false);
  assert.match(big.result, /larger than the MTU of gw:wan, 1492/);
  assert.equal(send(s, { size: 1464, df: true }).ok, true, 'exactly 1492 bytes pass');
  assert.deepEqual(s.pppoeSessions('isp').map((r) => [r.client, r.ip]), [['gw', '203.0.113.10']]);
  assert.equal(s.pppoeSessions('gw'), null);
});

test('no ARP runs over the session', () => {
  const s = new Simulation(ok());
  s.runTo(20000);
  assert.equal(send(s).ok, true);
  const arp = s.events().filter((e) => e.protocol === 'arp');
  assert.ok(arp.length > 0);
  assert.deepEqual(arp.filter((e) => /203\.0\.113\./.test(e.detail)).map((e) => e.detail), []);
});

test('the session limit gives another address, and traffic goes on with it', () => {
  const s = new Simulation(ok());
  s.runTo(590000);
  assert.equal(lease(s), '203.0.113.10/32');
  s.runTo(610000);
  assert.equal(lease(s), '203.0.113.11/32');
  assert.equal(send(s).ok, true);
  s.runTo(1215000);
  assert.equal(lease(s), '203.0.113.12/32');
  s.runTo(1820000);
  assert.equal(lease(s), '203.0.113.10/32', 'the pool starts over');
});

test('new_address: false keeps the address; without a limit the session stays', () => {
  const s = new Simulation(ok({ srv: ', new_address: false' }));
  s.runTo(620000);
  assert.equal(lease(s), '203.0.113.10/32');
  assert.equal(s.pppoeSessions('isp')[0].session, 2, 'a second session');
  const t = new Simulation(ok({ limit: '' }));
  t.runTo(1300000);
  assert.equal(t.pppoeSessions('isp')[0].session, 1);
});

test('Reconnect: the address goes at once, the open connection breaks, a new one uses the new address', () => {
  const s = new Simulation(ok({ limit: '' }));
  s.runTo(20000);
  assert.equal(s.pppoeReconnect('gw', 'lan'), false, 'no PPPoE client');
  assert.equal(send(s).ok, true);
  assert.ok(Array.from(s.engine.natTable.keys()).some((k) => k.includes('203.0.113.10')), 'a translation is there');
  assert.equal(s.pppoeReconnect('gw', 'wan'), true);
  assert.equal(lease(s), 'none');
  assert.deepEqual(Array.from(s.engine.natTable.keys()).filter((k) => k.includes('203.0.113.10')), [], 'and gone with the address');
  assert.equal(s.pppoeReconnect('gw', 'wan'), false, 'it has no session now');
  s.runTo(s.now + 5000);
  assert.equal(lease(s), '203.0.113.11/32');
  assert.equal(send(s).ok, true);
});

test('a cut line and a silent server end the session; it comes back', () => {
  const s = new Simulation(ok({ limit: '' }));
  s.runTo(20000);
  assert.equal(s.fail('link:l2'), true);
  s.runTo(s.now + 1000);
  assert.equal(lease(s), 'none');
  s.restore('link:l2');
  s.runTo(s.now + 30000);
  assert.notEqual(lease(s), 'none');
  // the server is powered off: with the cable's far end gone the port goes down, too
  assert.equal(s.powerOff('isp'), true);
  s.runTo(s.now + 130000);
  assert.equal(lease(s), 'none');
  s.powerOn('isp');
  s.runTo(s.now + 240000);
  assert.notEqual(lease(s), 'none');
  assert.equal(s.pppoeSessions('isp').length, 1, 'no session is left over');
});

test('a service nobody offers: no session, and a Send test says what it waits for', () => {
  const none = new Simulation(ok({ login: '{username: home, password: <dsl>, service_name: other}', srv: ', service_name: home' }));
  none.runTo(20000);
  assert.equal(lease(none), 'none');
  assert.equal(none.pppoeStatus('gw', 'wan').state, 'DISCOVERY');
  const t = none.sendTest({ from: 'gw', to: 'web', kind: 'icmp', via: 'wan' });
  assert.equal(t.result, 'waiting for a PPPoE session on gw:wan');
  none.runTo(none.now + 300000);
  assert.equal(t.ok, false);
  assert.match(t.result, /^not sent: gw:wan has no PPPoE session \(no PADO after 4 PADIs/);
});

test('the same model gives the same run', () => {
  const run = () => {
    const s = new Simulation(ok());
    s.runTo(700000);
    return s.events().map((e) => `${e.t} ${e.device} ${e.detail}`).join('\n');
  };
  assert.equal(run(), run());
});

test('the format: what is refused, without quoting the login', () => {
  assert.match(errors({ login: '{username: home, password: hunter2secret}' }).join('\n'), /password is no secret reference/);
  assert.doesNotMatch(errors({ login: '{username: home, password: hunter2secret}' }).join('\n'), /hunter2/);
  assert.match(errors({ wan: 'ipv4: pppoe, ip: 203.0.113.10/24' }).join('\n'), /manually configured IPv4 addresses/);
  assert.match(errors({ wan: 'ip: 203.0.113.200/24' }).join('\n'), /write "ipv4: pppoe" beside it/);
  assert.match(errors({ srv: ', pool: x' }).join('\n'), /pool/);
});

test('the checks: a client without a server, and settings that name a changing address', () => {
  const found = (o) => runChecks(ok(o)).map((f) => `${f.check || f.id}: ${f.message}`);
  assert.deepEqual(found().filter((x) => /pppoe-no-server|changing-address/.test(x)), []);
  assert.match(found({ nat: '203.0.113.10' }).join('\n'), /changing-address: NAT rule nat-1 of gw names 203\.0\.113\.10/);
  assert.equal(found({ nat: '203.0.113.10', srv: ', new_address: false' }).some((x) => /changing-address/.test(x)), false, 'the address stays');
  assert.match(found({ web: ', dns: {zones: [{name: example.org, records: [{name: home, type: A, value: 203.0.113.11}]}]}' }).join('\n'), /changing-address: The DNS record home/);
  assert.match(found({ login: '{service_name: other}', srv: ', service_name: home' }).join('\n'), /pppoe-no-server: gw:wan/);
});

test('a pool with one address: a second client gets no session until it is free', () => {
  const two = model({ limit: '' })
    .replace('203.0.113.10-203.0.113.12', '203.0.113.10-203.0.113.10')
    .replace('interfaces: [a]', 'interfaces: [a, a2]')
    .replace('interfaces: [{id: a}, ', 'interfaces: [{id: a}, {id: a2}, ')
    .replace('  - id: isp\n', '  - {id: gw2, type: router, interfaces: [{id: wan, ipv4: pppoe, pppoe: {username: b, password: <b>}}]}\n  - id: isp\n')
    .replace('links: [', 'links: [{id: l4, a: "gw2:wan", b: "isp:a2"}, ');
  const r = loadModel(two);
  assert.deepEqual(r.errors.map((e) => e.message), []);
  const s = new Simulation(r.model);
  s.runTo(30000);
  const has = () => s.leases().filter((l) => l.kind === 'ppp').map((l) => l.dev);
  assert.equal(has().length, 1);
  assert.ok(s.events().some((e) => /its pool .* has no free address left/.test(e.detail)));
  const [first] = has();
  s.shut(first, 'wan');
  // (the port at the server goes down with it: the address is free at once)
  s.runTo(s.now + 90000);
  assert.deepEqual(has(), [first === 'gw' ? 'gw2' : 'gw']);
});

test('the editor: PPPoE on and off in one step each, and DHCP and PPPoE exclude each other', () => {
  const { ModelDoc } = load('editor/document.js');
  const { doc } = ModelDoc.fromText(model({ wan: 'ip: 203.0.113.200/24', login: '~' }), 'wan.yaml', 'file');
  const p = ['devices', 1, 'interfaces', 1];
  doc.setIpv4Method(p, 'pppoe', true);
  assert.equal(doc.pppoeOn(p), true);
  assert.equal(doc.get(p.concat('ip')), undefined);
  doc.setText(p.concat('pppoe', 'username'), 'home', 'pppoeClient');
  doc.setIpv4Method(p, 'dhcp', true);
  assert.equal(doc.dhcpOn(p), true);
  assert.equal(doc.get(p.concat('pppoe')), undefined, 'the login goes with PPPoE');
  doc.undo();
  assert.equal(doc.text(p.concat('pppoe', 'username')), 'home');
});

test('the device export: the method and the login, its password as the reference', () => {
  const { buildDeviceConfig } = load('analysis/device-config.js');
  const { deviceConfigYaml } = load('editor/device-config-yaml.js');
  const m = ok();
  const text = deviceConfigYaml(buildDeviceConfig(m, 'gw').config);
  assert.match(text, /ipv4: pppoe\n\s+pppoe:\n\s+username: home\n\s+password: "?<dsl>/);
});

test('without a simulation the default route of a PPPoE client is not known: a path over it is not determined, never “no route”', () => {
  const { checkCommunication } = load('analysis/communication.js');
  const { model: m } = loadModel(example('private-house.yaml'));
  const c = checkCommunication(m, { from: 'dsl-router', to: 'web', service: 'icmp' });
  assert.equal(c.verdict, 'indeterminate', c.headline);
  assert.match(c.layers.map((l) => l.text).join(' '), /the default route of dsl-router comes with the PPPoE session of wan/);
  // without PPPoE on the port there is no such route: unreachable, as for any router
  const off = checkCommunication(loadModel(example('private-house.yaml').replace('        ipv4: pppoe\n        pppoe: {username: house@provider.example, password: <dsl-login>}\n', '        ip: 198.51.100.2/30\n')).model, { from: 'dsl-router', to: 'web', service: 'icmp' });
  assert.equal(off.verdict, 'violated');
});

test('a message that waits for the address: the diagnosis names the PPPoE session, not a DHCP lease', () => {
  const { checkCommunication } = load('analysis/communication.js');
  const { diagnose } = load('analysis/diagnosis.js');
  const { model: m } = loadModel(example('private-house.yaml'));
  const s = new Simulation(m, { params: {} });
  const run = s.sendPlan({ delivery: 'unicast', from: 'dsl-router', via: 'wan', to: 'web', toIface: 'eth0', toAddr: '203.0.113.80', kind: 'icmp', count: 1, interval: 1 });
  assert.equal(typeof run, 'object', run);
  s.runTo(500);
  const check = checkCommunication(m, { from: 'dsl-router', to: 'web', service: 'icmp' });
  const context = { model: m, snapshot: null };
  const d = diagnose({ check, context, runtime: s.runEvidence(run) });
  assert.equal(d.state, 'waiting', d.summary);
  assert.match(d.summary, /an address \(PPPoE session\)/);
});

test('with a session up, the PPPoE client’s own path runs over its line to the provider’s access port (static = simulated)', () => {
  const m = ok();
  const s = new Simulation(m);
  s.runTo(20000);
  const t = s.sendTest({ from: 'gw', to: 'web', kind: 'icmp' });
  s.runTo(s.now + 8000);
  assert.equal(t.ok, true, t.result);
  for (const to of ['web', 'isp']) {
    const c = checkCommunication(m, { from: 'gw', to, service: 'icmp' }, s.snapshot());
    assert.equal(c.verdict, 'satisfied', `${to}: ${c.headline}`);
    assert.deepEqual(c.trace.paths[0].hops[0].links, ['l2'], to);
  }
});
