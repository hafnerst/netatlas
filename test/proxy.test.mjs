// Proxies: what a forward and a reverse proxy do with a connection is decided once (analysis/proxy.ts). The static
// check and the simulation give the same answer; the network device types that only pass traffic on do so in both.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { load, validate, rowPolicy } from './helpers.mjs';

const { Simulation } = load('analysis/sim/simulation.js');
const { checkCommunication } = load('analysis/communication.js');
const P = load('analysis/proxy.js');
const { serviceListening } = load('analysis/listeners.js');

const NET = (proxy, { gw = true, more = '', links = '', ports = '' } = {}) => `netatlas: 1
title: t
devices:
  - {id: pc, type: endpoint, interfaces: [{id: e, ip: 10.0.0.2/24}], routes: [{prefix: 0.0.0.0/0, via: 10.0.0.1}]}
  - {id: r, type: router, interfaces: [{id: a, ip: 10.0.0.1/24}, {id: b, ip: 10.1.0.1/24}, {id: c, ip: 10.2.0.1/24}${ports}]}
  - id: px
    type: proxy
    services: {proxy: ${proxy}}
    interfaces: [{id: e, ip: 10.1.0.2/24}]
${gw ? '    routes: [{prefix: 0.0.0.0/0, via: 10.1.0.1}]\n' : ''}${more}  - {id: sw, type: switch, interfaces: [{id: p1, vlans: 1}, {id: p2, vlans: 1}, {id: p3, vlans: 1}]}
  - {id: w1, type: server, interfaces: [{id: e, ip: 10.2.0.11/24}], routes: [{prefix: 0.0.0.0/0, via: 10.2.0.1}], services: {applications: [{id: web, name: Web, profile: tcp_server, port: 443}]}}
  - {id: w2, type: server, interfaces: [{id: e, ip: 10.2.0.12/24}], routes: [{prefix: 0.0.0.0/0, via: 10.2.0.1}], services: {applications: [{id: web, name: Web, profile: tcp_server, port: 443}]}}
links:
  - {id: l1, a: "pc:e", b: "r:a"}
  - {id: l2, a: "px:e", b: "r:b"}
  - {id: l3, a: "r:c", b: "sw:p1"}
  - {id: l4, a: "w1:e", b: "sw:p2"}
  - {id: l5, a: "w2:e", b: "sw:p3"}
${links}`;
const PARENT = (allowed = '') => ({
  ports: ', {id: d, ip: 10.3.0.1/24}',
  more: `  - {id: p2, type: proxy, services: {proxy: {mode: forward, listener: 8080${allowed}}}, interfaces: [{id: e, ip: 10.3.0.2/24}], routes: [{prefix: 0.0.0.0/0, via: 10.3.0.1}]}\n`,
  links: '  - {id: l9, a: "p2:e", b: "r:d"}\n',
});
const model = (text) => {
  const r = validate.loadModel(text);
  assert.deepEqual(r.errors.map((e) => e.message), []);
  return r.model;
};
const errs = (text) => validate.loadModel(text).errors.map((e) => `${e.path}: ${e.message}`).join('\n');
const FWD = '{mode: forward, listener: 3128, clients: [pc]';
const SHOP = '{name: Shop, port: 8443, servers: [w1, w2], server_port: 443}';

/** The static verdict and the simulated outcome of pc's TCP connection. */
const both = (text, to, port) => {
  const m = model(text);
  const c = checkCommunication(m, { from: 'pc', to, service: `tcp/${port}` });
  const s = new Simulation(m);
  s.runTo(70000);
  const t = s.sendTest({ from: 'pc', to, kind: 'tcp', port });
  s.runTo(s.now + 30000);
  return { c, t, s };
};

const CASES = [
  ['a forward proxy opens its client’s web connection', FWD + '}', 'w1', 443, true, /connected and answered/],
  ['an allowed destination, by its port', FWD + ', allowed: [{destination: any, port: 443}]}', 'w1', 443, true, /connected/],
  ['a destination it does not allow', FWD + ', allowed: [{destination: 10.2.0.12/32}]}', 'w1', 443, false, /403 Forbidden: px does not allow 10\.2\.0\.11 port 443/],
  ['a closed port at the server', FWD + '}', 'w1', 80, false, /502 Bad Gateway: connection refused/],
  ['no web port: the client connects itself', FWD + '}', 'w1', 22, false, /^connection refused/],
  ['a proxy without a way back', FWD + '}', 'w1', 443, false, /no route/, { gw: false }],
  ['through its parent', FWD + ', upstream: 10.3.0.2, upstream_port: 8080}', 'w1', 443, true, /connected/, PARENT()],
  ['its parent refuses', FWD + ', upstream: 10.3.0.2, upstream_port: 8080}', 'w1', 443, false, /p2 answered 403 Forbidden/, PARENT(', allowed: [{destination: 10.9.0.0/16}]')],
  ['a reverse proxy publishes a service', `{mode: reverse, published: [${SHOP}]}`, 'px', 8443, true, /connected/],
  ['its servers don’t listen', '{mode: reverse, published: [{name: Shop, port: 8443, servers: [w1, w2]}]}', 'px', 8443, false, /502 Bad Gateway/],
  ['a reverse proxy’s one upstream address', '{mode: reverse, listener: 443, upstream: 10.2.0.11, upstream_port: 443}', 'px', 443, true, /connected/],
];
for (const [name, proxy, to, port, ok, says, opts] of CASES) {
  test(`${name}: the static check and the simulation agree`, () => {
    const { c, t } = both(NET(proxy, opts), to, port);
    assert.equal(t.ok, ok, t.result);
    assert.match(t.result, says);
    assert.equal(c.verdict, ok ? 'satisfied' : 'violated', c.headline);
  });
}

test('the static check shows both connections: to the proxy, and the proxy’s own', () => {
  const { c } = both(NET(FWD + '}'), 'w1', 443);
  const l = c.layers.find((x) => x.id === 'proxy');
  assert.equal(l.verdict, 'satisfied');
  assert.match(l.text, /px opens its own connection to w1/);
  assert.equal(c.to.device, 'w1', 'the destination asked for');
  assert.equal(c.legs.length, 1);
  // a device that is no client goes directly
  const d = checkCommunication(model(NET('{mode: forward, listener: 3128}')), { from: 'pc', to: 'w1', service: 'tcp/443' });
  assert.ok(!d.layers.some((x) => x.id === 'proxy'));
});

test('a reverse proxy takes its servers by turns, and leaves out one that is off', () => {
  const m = model(NET(`{mode: reverse, published: [${SHOP}]}`));
  const s = new Simulation(m);
  s.runTo(70000);
  const ask = () => {
    const t = s.sendTest({ from: 'pc', to: 'px', kind: 'tcp', port: 8443 });
    s.runTo(s.now + 8000);
    assert.ok(t.ok, t.result);
  };
  const used = () => s.events().filter((e) => e.device === 'px' && e.what === 'proxied').map((e) => /to (10\.2\.0\.\d+):443/.exec(e.detail)[1]);
  ask();
  ask();
  assert.deepEqual(used().slice().sort(), ['10.2.0.11', '10.2.0.12']);
  assert.equal(s.powerOff('w1'), true);
  s.runTo(s.now + 1000);
  ask();
  ask();
  assert.deepEqual(used().slice(2), ['10.2.0.12', '10.2.0.12']);
});

test('what a proxy listens on, and what it refuses', () => {
  const at = (p) => serviceListening(model(NET(p)).index.devices.get('px')).map((r) => `${r.proto}/${r.from}`).sort();
  assert.deepEqual(at(FWD + '}'), ['tcp/3128']);
  assert.deepEqual(at(`{mode: reverse, published: [${SHOP}, {name: Mail, port: 993, servers: [w2]}]}`), ['tcp/8443', 'tcp/993']);
  const px = P.proxyOf(model(NET(FWD + ', allowed: [{destination: 10.2.0.0/28, port: 443}]}')).index.devices.get('px'));
  const ip = (t) => load('model/ip.js').parseAddress(t);
  assert.equal(P.proxyRefusal(px, ip('10.2.0.15'), 443), '');
  assert.match(P.proxyRefusal(px, ip('10.2.0.16'), 443), /none of its allowed destinations/);
  assert.match(P.proxyRefusal(px, ip('10.2.0.15'), 80), /port 80/);
  assert.match(P.proxyRefusal(px, ip('2001:db8::1'), 443), /does not allow/);
});

test('validation: a mode is needed, a list or value of the other mode does not apply, a port is published once', () => {
  assert.match(errs(NET('{}')), /needs its mode/);
  assert.match(errs(NET('{mode: forward}')), /needs its listener port/);
  assert.match(errs(NET('{mode: reverse}')), /A reverse proxy needs what it publishes/);
  assert.match(errs(NET(`{mode: forward, listener: 3128, published: [${SHOP}]}`)), /"published" does not apply to this forward proxy/);
  assert.match(errs(NET(`{mode: reverse, published: [${SHOP}], allowed: [{destination: any}]}`)), /"allowed" does not apply to this reverse proxy/);
  assert.match(errs(NET(`{mode: reverse, published: [${SHOP}], clients: [pc]}`)), /"clients" does not apply here/);
  assert.match(errs(NET(`{mode: reverse, published: [${SHOP}, ${SHOP}]}`)), /port 8443 is published twice/);
  assert.match(errs(NET('{mode: forward, listener: 3128, clients: [nobody]}')), /nobody/);
  assert.match(errs(NET(FWD + '}').replace(`    services: {proxy: ${FWD}}}\n`, '')), /needs its configuration: whether it is a forward or a reverse proxy/);
});

test('a Wireless LAN controller runs its function without being told', () => {
  const m = model(`netatlas: 1
title: t
devices:
  - {id: wlc, type: wireless_controller, interfaces: [{id: e, ip: 10.0.0.5/24}]}
  - id: ap
    type: ap
    mode: controller
    services: {wireless: {controller: wlc, networks: [{id: w, ssid: W, untagged: true, radio: r0, security: open}]}}
    interfaces: [{id: e, ip: 10.0.0.6/24}, r0]
links:
  - {id: l1, a: "wlc:e", b: "ap:e"}
`);
  assert.deepEqual(serviceListening(m.index.devices.get('wlc')).map((r) => `${r.proto}/${r.from}`), ['udp/5246']);
  assert.deepEqual(load('analysis/service-clients.js').managedAccessPoints(m, 'wlc'), ['ap']);
});

for (const [type, kind] of [['modem', 'dsl'], ['modem', 'mobile'], ['tap', 'passive'], ['media_converter', 'copper_fiber'], ['repeater', 'copper']]) {
  test(`a ${type} (${kind}) passes what crosses it, without an address of its own`, () => {
    const m = model(`netatlas: 1
title: t
devices:
  - {id: pc, type: endpoint, interfaces: [{id: e, ip: 10.0.0.1/24}]}
  - {id: x, type: ${type}, kind: ${kind}, interfaces: [{id: line}, {id: lan}], port_pairs: [{a: line, b: lan}]}
  - {id: far, type: endpoint, interfaces: [{id: e, ip: 10.0.0.2/24}]}
links:
  - {id: l1, a: "pc:e", b: "x:line"}
  - {id: l2, a: "x:lan", b: "far:e"}
`);
    assert.equal(checkCommunication(m, { from: 'pc', to: 'far', service: 'icmp' }).verdict, 'satisfied');
    const s = new Simulation(m);
    s.runTo(70000);
    // (a TAP passes signals without power; the others have electronics that boot)
    assert.equal(s.deviceState('x').state, type === 'tap' ? 'passive' : 'operational');
    const ping = () => {
      const t = s.sendTest({ from: 'pc', to: 'far', kind: 'icmp' });
      s.runTo(s.now + 8000);
      return t.ok === true;
    };
    assert.ok(ping());
    assert.equal(s.powerOff('x'), true);
    s.runTo(s.now + 1000);
    assert.ok(!ping(), 'nothing passes while it is off');
    assert.equal(s.powerOn('x'), true);
    s.runTo(s.now + 40000);
    assert.ok(ping(), 'and again once it is on');
  });
}

test('a client depends on its proxy, a proxy on its parent and on the servers it publishes', () => {
  const D = load('analysis/dependencies.js');
  const of = (text) => D.serviceDependencies(model(text)).filter((x) => x.kind === 'proxy').map((x) => `${x.consumer} > ${x.options.map((o) => o.provider || '?').join(',')}`);
  assert.deepEqual(of(NET(FWD + ', upstream: 10.3.0.2, upstream_port: 8080}', PARENT())), ['pc > px', 'px > p2']);
  assert.deepEqual(of(NET(`{mode: reverse, published: [${SHOP}]}`)), ['px > w1,w2']);
  const m = model(NET(FWD + '}'));
  const dep = D.serviceDependencies(m).find((x) => x.kind === 'proxy');
  assert.equal(D.evaluateDependency(m, dep).verdict, 'satisfied');
});

test('the scope of a communication through a proxy holds both connections', () => {
  const X = load('analysis/exec-scope.js');
  for (const [proxy, to, port] of [[FWD + '}', 'w1', 443], [`{mode: reverse, published: [${SHOP}]}`, 'px', 8443]]) {
    const m = model(NET(proxy));
    const scope = X.communicationScope(m, checkCommunication(m, { from: 'pc', to, service: `tcp/${port}` }));
    for (const id of ['pc', 'r', 'px', 'sw', 'w1']) assert.ok(scope.devices.has(id), `${proxy}: ${id} in ${Array.from(scope.devices)}`);
    const s = new Simulation(X.scopedModel(m, scope));
    s.runTo(70000);
    const t = s.sendTest({ from: 'pc', to, kind: 'tcp', port });
    s.runTo(s.now + 8000);
    assert.equal(t.ok, true, t.result);
  }
});

// The source port a question gives (Trace path) is the client's: it decides a row between the client and its proxy, and
// the proxy's own connection, whose port the proxy picks, never takes it.
const PROXIED = (rows) => model(NET(FWD + '}').replace('  - {id: r, type: router, interfaces: [{id: a, ip: 10.0.0.1/24}, {id: b, ip: 10.1.0.1/24}, {id: c, ip: 10.2.0.1/24}]}\n', `  - id: r
    type: router
    interfaces: [{id: a, ip: 10.0.0.1/24}, {id: b, ip: 10.1.0.1/24}, {id: c, ip: 10.2.0.1/24}]
${rowPolicy('deny', rows, ', stateful: true')}`));
const sentThroughProxy = (m) => {
  const s = new Simulation(m);
  s.runTo(70000);
  const t = s.sendTest({ from: 'pc', to: 'w1', kind: 'tcp', port: 443 });
  s.runTo(s.now + 30000);
  return t.ok;
};
const asked = (m, sport) => checkCommunication(m, { from: 'pc', to: 'w1', service: 'tcp/443', sport });
const proxyLayer = (c) => c.layers.find((l) => l.id === 'proxy');

test('a rule by source port between a client and its proxy is decided by the port asked', () => {
  const m = PROXIED([
    { 'p-type': 'TCP', 's-ip': '10.0.0.2/32', 's-port': '49152-65535', 'd-port': '3128', action: 'ACCEPT' },
    { 'p-type': 'TCP', 's-ip': '10.1.0.2/32', 'd-port': '443', action: 'ACCEPT' },
  ]);
  const open = asked(m);
  assert.equal(open.verdict, 'indeterminate', open.headline);
  assert.match(open.headline, /source port/);
  const inside = asked(m, 50000);
  assert.equal(inside.verdict, 'satisfied', inside.headline);
  assert.equal(proxyLayer(inside).verdict, 'satisfied');
  assert.equal(sentThroughProxy(m), true, 'the client’s port is one of that range');
  const outside = asked(m, 1234);
  assert.equal(outside.verdict, 'violated', outside.headline);
  assert.match(outside.headline, /at r\b/);
});

test('the proxy’s own connection never takes the port asked: a row by it stays undecided there', () => {
  const m = PROXIED([
    { 'p-type': 'TCP', 's-ip': '10.0.0.2/32', 'd-port': '3128', action: 'ACCEPT' },
    { 'p-type': 'TCP', 's-ip': '10.1.0.2/32', 's-port': '1-1023', 'd-port': '443', action: 'DENY' },
    { 'p-type': 'TCP', 's-ip': '10.1.0.2/32', 'd-port': '443', action: 'ACCEPT' },
  ]);
  // (the client's port 100 is inside the DENY row's range: taken by the proxy's connection it would be refused)
  const c = asked(m, 100);
  assert.equal(proxyLayer(c).verdict, 'indeterminate', c.headline);
  assert.match(proxyLayer(c).detail.join('\n'), /source port/);
  assert.equal(sentThroughProxy(m), true, 'the proxy sends from a port of its own, above 1023');
});
