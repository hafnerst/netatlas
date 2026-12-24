// A Security gateway and an IDS/IPS ask the AAA, syslog and NTP servers their settings name by a management interface
// only, never through a security domain or a data port: the static analysis (path trace, dependencies, NTP source) and
// the simulation decide it by one rule (analysis/service-clients.ts), paired here.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { load, validate } from './helpers.mjs';

const S = load('analysis/sim/simulation.js');
const Dep = load('analysis/dependencies.js');
const T = load('analysis/trace.js');
const Tim = load('analysis/timing.js');

const model = (text) => {
  const r = validate.loadModel(text);
  assert.deepEqual(r.errors.map((e) => e.message), []);
  return r.model;
};
const settings = (host, proto = 'radius') => `{logging: {syslog_servers: [${host}], ntp_servers: [${host}]}, aaa: {servers: [{host: ${host}, protocol: ${proto}, key: "vault:x"}]}}`;

/** A gateway with domains on p1 (Low) and p2 (High) and mgmt0; the server on `at`: 'mgmt', 'low' or both. */
const GW = ({ host, proto = 'radius', at, impl = 'filtering_router', routes = '[]', extra = '', senders = '' }) => `netatlas: 1
title: management only
devices:
  - id: gw
    type: security_gateway
    management: [mgmt0]
    settings: ${settings(host, proto)}
    routes: ${routes}
    services:
      separation:
        implementation: ${impl}
        domains: [{name: Low, interfaces: [p1]}, {name: High, interfaces: [p2]}]
        directions: [{from: High, to: Low}]
        rules: [{id: r1, from: High, to: Low, source: any, destination: any, protocol: any}]
${extra}    interfaces: [{id: p1, ip: 10.1.0.1/24}, {id: p2, ip: 10.2.0.1/24}, {id: mgmt0, ip: 10.99.0.1/24}]
  - id: srv
    type: server
    services:
      aaa: {protocol: ${proto}, secret: "<s>"}
      syslog: {${senders}}
      ntp: {stratum: 2}
    routes: [{prefix: 0.0.0.0/0, via: ${at.indexOf('mgmt') >= 0 ? '10.99.0.1' : '10.1.0.1'}}]
    interfaces: [${at.map((x) => (x === 'mgmt' ? '{id: m0, ip: 10.99.0.9/24}' : '{id: d0, ip: 10.1.0.9/24}')).join(', ')}]
  - {id: h, type: endpoint, interfaces: [{id: e0, ip: 10.2.0.10/24}], routes: [{prefix: 0.0.0.0/0, via: 10.2.0.1}]}
links:
${at.map((x) => (x === 'mgmt' ? '  - {id: lm, a: "gw:mgmt0", b: "srv:m0"}' : '  - {id: ll, a: "gw:p1", b: "srv:d0"}')).join('\n')}
  - {id: lh, a: "gw:p2", b: "h:e0"}
`;

const IDS = (host, mode, at) => `netatlas: 1
title: ids
devices:
  - id: ids
    type: ids_ips
${mode === 'passive' ? '    mode: passive\n' : '    port_pairs: [{a: p1, b: p2}]\n'}    management: [mgmt0]
    settings: ${settings(host)}
    interfaces: [{id: p1}, {id: p2}, {id: mgmt0, ip: 10.99.0.1/24}]
  - id: srv
    type: server
    services: {aaa: {protocol: radius, secret: "<s>"}, syslog: {}, ntp: {stratum: 2}}
    interfaces: [{id: e0, ip: ${host}/24}]
  - {id: other, type: endpoint, interfaces: [{id: e0, ip: 10.99.0.20/24}]}
links:
  - {id: l1, a: "ids:${at}", b: "srv:e0"}
${at === 'mgmt0' ? '' : '  - {id: l2, a: "ids:mgmt0", b: "other:e0"}\n'}`;

/** What the static side says: the verdicts of the device's dependencies on the server, by service. */
const statics = (m, dev) => {
  const out = {};
  for (const d of Dep.serviceDependencies(m)) if (d.consumer === dev && ['aaa', 'syslog', 'timing'].includes(d.kind)) out[d.kind === 'timing' ? 'ntp' : d.kind] = Dep.evaluateDependency(m, d).verdict;
  return out;
};
/** What the simulation does: which services' messages reach the server, and the ports they and the refusals leave by. */
const simulated = (m, dev, ms = 70000) => {
  const s = new S.Simulation(m);
  const out = new Set();
  const e = s.engine;
  const emit = e.emit.bind(e);
  const names = { radius: 'aaa', syslog: 'syslog', ntp: 'ntp' };
  e.emit = (d, l3, frame, t) => {
    if (d === dev && frame.ip && names[frame.msg.protocol]) out.add(l3.id);
    return emit(d, l3, frame, t);
  };
  const got = { aaa: false, syslog: false, ntp: false };
  const local = e.deliverLocal.bind(e);
  e.deliverLocal = (d, l3, pkt) => {
    if (d === 'srv' && names[pkt.msg.protocol]) got[names[pkt.msg.protocol]] = true;
    return local(d, l3, pkt);
  };
  s.runTo(ms);
  return { got, out: [...out].sort(), refused: s.events().filter((x) => x.kind === 'drop' && x.device === dev && /by a management interface only/.test(x.detail)).length };
};
const YES = { aaa: true, syslog: true, ntp: true };
const NO = { aaa: false, syslog: false, ntp: false };
const all = (v) => ({ aaa: v, syslog: v, ntp: v });

test('a server on the management network: asked from the management interface, static and simulated alike', () => {
  for (const proto of ['radius', 'tacacs']) for (const impl of ['filtering_router', 'filtering_bridge']) {
    const text = GW({ host: '10.99.0.9', proto, at: ['mgmt'], impl });
    const m = model(impl === 'filtering_bridge' ? text.replace('{id: p1, ip: 10.1.0.1/24}, {id: p2, ip: 10.2.0.1/24}', '{id: p1}, {id: p2}').replace('10.2.0.10/24}], routes: [{prefix: 0.0.0.0/0, via: 10.2.0.1}]', '10.2.0.10/24}]') : text);
    assert.deepEqual(statics(m, 'gw'), all('satisfied'), `${impl} ${proto}`);
    const r = simulated(m, 'gw');
    assert.deepEqual([r.got, r.out, r.refused], [YES, ['mgmt0'], 0], `${impl} ${proto}`);
  }
});

test('a server in a security domain: never asked through the domain’s port, static and simulated alike', () => {
  for (const proto of ['radius', 'tacacs']) {
    const m = model(GW({ host: '10.1.0.9', proto, at: ['low'] }));
    assert.deepEqual(statics(m, 'gw'), all('violated'), proto);
    const r = simulated(m, 'gw');
    assert.deepEqual([r.got, r.out], [NO, []], proto);
    assert.ok(r.refused >= 3, 'each refusal is logged with its reason');
  }
});

test('the server’s own list names the gateway too: its settings still decide by which interface', () => {
  const m = model(GW({ host: '10.1.0.9', at: ['low'], senders: 'senders: [gw]' }));
  assert.equal(statics(m, 'gw').syslog, 'violated');
  assert.equal(simulated(m, 'gw').got.syslog, false);
});

test('a server in both networks is asked at the address the settings name', () => {
  const m = model(GW({ host: '10.99.0.9', at: ['low', 'mgmt'] }));
  assert.deepEqual(statics(m, 'gw'), all('satisfied'));
  const r = simulated(m, 'gw');
  assert.deepEqual([r.got, r.out], [YES, ['mgmt0']]);
});

test('the management cable fails: nothing moves to a data port', () => {
  // (a route to the server's network through the Low domain is there, and would be used)
  const m = model(GW({ host: '10.99.0.9', at: ['low', 'mgmt'], routes: '[{prefix: 10.99.0.0/16, via: 10.1.0.9}]' }));
  const link = m.links.find((l) => l.a.iface === 'mgmt0');
  const s = new S.Simulation(m);
  s.runTo(5000);
  s.engine.fail(`link:${link.id}`);
  const from = s.events().length;
  const seen = [];
  const e = s.engine;
  const emit = e.emit.bind(e);
  e.emit = (d, l3, frame, t) => {
    if (d === 'gw' && frame.ip && ['radius', 'syslog', 'ntp'].includes(frame.msg.protocol)) seen.push(l3.id);
    return emit(d, l3, frame, t);
  };
  s.runTo(140000);
  assert.deepEqual(seen, []);
  assert.ok(s.events().slice(from).some((x) => x.device === 'gw' && /by a management interface only/.test(x.detail)), 'refused at the data port');
  const up = (d, i) => !((d === 'gw' && i === 'mgmt0') || (d === 'srv' && i === 'm0'));
  for (const d of Dep.serviceDependencies(m)) if (d.consumer === 'gw') assert.notEqual(Dep.evaluateDependency(m, d, { up }).verdict, 'satisfied', d.key);
});

test('an IDS/IPS, inline and passive: by its management interface only', () => {
  for (const mode of ['inline', 'passive']) {
    const ok = model(IDS('10.99.0.9', mode, 'mgmt0'));
    assert.deepEqual(statics(ok, 'ids'), all('satisfied'), mode);
    const r = simulated(ok, 'ids');
    assert.deepEqual([r.got, r.out], [YES, ['mgmt0']], mode);
    const no = model(IDS('10.99.0.9', mode, 'p1'));
    assert.deepEqual(statics(no, 'ids'), all('violated'), mode);
    assert.deepEqual(simulated(no, 'ids').got, NO, mode);
  }
});

test('a trace and a test message asked for by hand follow the same rule; other traffic and other devices don’t', () => {
  const m = model(GW({ host: '10.1.0.9', at: ['low'] }));
  const end = (service) => T.tracePath(m, { from: 'gw', to: '10.1.0.9', service }).paths[0].end;
  assert.equal(end('udp/514').kind, 'stopped');
  assert.match(end('udp/514').detail, /gw asks the syslog server 10\.1\.0\.9 its settings name by a management interface only, and its route there leaves by p1/);
  assert.equal(end('tcp/443').kind, 'reached');
  const s = new S.Simulation(m);
  s.runTo(3000);
  const t = s.sendTest({ from: 'gw', to: '10.1.0.9', kind: 'udp', port: 514 });
  s.runTo(8000);
  assert.equal(t.ok, false);
  // a firewall with the same settings asks through any interface, as before
  const fw = model(GW({ host: '10.1.0.9', at: ['low'] }).replace('type: security_gateway', 'type: firewall\n    policy: {enabled: true, default_action: allow}').replace(/    services:\n      separation:[\s\S]*?protocol: any}\]\n/, ''));
  assert.deepEqual(statics(fw, 'gw'), all('satisfied'));
  assert.deepEqual(simulated(fw, 'gw').got, YES);
});

test('a protocol break’s permitted syslog transfer still goes to the collector its own settings name', () => {
  const text = GW({ host: '10.1.0.9', at: ['low'], impl: 'protocol_break' }).replace(
    /rules: \[.*\]\n/,
    'rules: [{id: r1, from: High, to: Low, source: 10.2.0.0/24, destination: 10.1.0.9, protocol: udp, ports: "514", profile: t1}]\n        profiles: [{id: t1, type: syslog, listen: {interface: p2, port: 514}, forward: {address: 10.1.0.9, port: 514}}]\n',
  );
  const m = model(text);
  const t = T.tracePath(m, { from: 'h', to: '10.2.0.1', service: 'udp/514' });
  assert.equal(t.legs[0].trace.paths[0].end.kind, 'reached');
  const s = new S.Simulation(m);
  s.runTo(3000);
  const legs = [];
  const local = s.engine.deliverLocal.bind(s.engine);
  s.engine.deliverLocal = (d, l3, pkt) => {
    if (d === 'srv' && pkt.msg.protocol === 'udp' && pkt.l4.dport === 514) legs.push(pkt.msg.type);
    return local(d, l3, pkt);
  };
  s.sendTest({ from: 'h', to: '10.2.0.1', kind: 'udp', port: 514 });
  s.runTo(10000);
  assert.deepEqual(legs, ['Syslog message'], 'the second leg reaches the collector');
  // its own messages to the same collector are
  assert.ok(s.events().some((e) => e.kind === 'drop' && e.device === 'gw' && /by a management interface only/.test(e.detail)));
  assert.equal(Tim.ntpSource(m, 'gw').verdict, 'violated');
});
