// Automatic connections (analysis/implied.ts): one list for the simulation, the view, the checks and the matrix. Every
// connection drawn is one the simulation runs (as a relation, or as its own DNS / DHCP traffic) or says it is drawn
// only, and every relation the simulation makes up is in the list.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { example, exampleNames, load, model, validate } from './helpers.mjs';

const I = load('analysis/implied.js');
const S = load('analysis/sim/simulation.js');
const RP = load('analysis/relation-profile.js');

const NET = (o = {}) => `netatlas: 1
title: implied
devices:
  - id: r1
    type: router
    settings:
      logging: {syslog_servers: [${o.syslog || '{host: 10.0.0.9, transport: tcp, port: 6514}'}], ntp_servers: [10.0.0.9]}
      aaa: {servers: [{host: 10.0.0.9, protocol: tacacs, key: "vault:x"}]}
      snmp: {enabled: ${o.snmp ?? true}, version: v3, trap_receivers: [10.0.0.8]}
    interfaces: [{id: e0, ip: 10.0.0.1/24}, {id: e1, ip: 10.1.0.1/24, dhcp_relay: [10.0.0.9]}]
  - id: srv
    type: server
    dns_servers: [10.0.0.9]
    services:
      aaa: {protocol: tacacs, secret: "<s>", clients: [r1]}
      syslog: {transport: tcp, port: 6514}
      ntp: {stratum: 2}
      dns: {zones: [{name: example.net}]}
      dhcp: {scopes: [{network: users, range: 10.1.0.10-10.1.0.99, gateway: 10.1.0.1, dns: [10.0.0.9]}]}
    interfaces: [{id: e0, ip: 10.0.0.9/24}]
    routes: [{prefix: 10.1.0.0/24, via: 10.0.0.1}]
  - id: nms
    type: server
    services: {monitoring: {targets: [r1]}}
    interfaces: [{id: e0, ip: 10.0.0.8/24}]
  - id: pc
    type: endpoint
    dns_servers: [10.0.0.9${o.dns || ''}]
    interfaces: [{id: e0, ip: 10.1.0.5/24}]
    routes: [{prefix: 0.0.0.0/0, via: 10.1.0.1}]
  - {id: sw, type: switch, interfaces: [{id: p1, vlans: 1}, {id: p2, vlans: 1}, {id: p3, vlans: 1}]}
links:
  - {id: l1, a: "r1:e0", b: "sw:p1"}
  - {id: l2, a: "srv:e0", b: "sw:p2"}
  - {id: l3, a: "nms:e0", b: "sw:p3"}
  - {id: l4, a: "r1:e1", b: "pc:e0"}
networks:
  - {id: core, cidr: 10.0.0.0/24}
  - {id: users, cidr: 10.1.0.0/24}
${o.relations ? `relations:\n${o.relations}` : ''}`;
const line = (c) => `${c.id} ${c.transport}/${c.ports.join('+')} ${c.run}`;

test('every source gives its connection: client, server, port as the server listens, where it comes from, who runs it', () => {
  const im = I.impliedConnections(model(NET()));
  assert.deepEqual(im.connections.map(line), [
    'auto:snmp:nms>r1 udp/161 relation',
    'auto:dns:pc>srv udp/53 traffic',
    'auto:snmp-trap:r1>nms udp/162 none',
    'auto:dhcp:r1>srv udp/67 traffic',
    'auto:ntp:r1>srv udp/123 relation',
    'auto:syslog:r1>srv tcp/6514 relation',
    'auto:tacacs:r1>srv tcp/49 relation',
  ]);
  assert.deepEqual(im.unresolved, []);
  const by = (id) => im.connections.find((c) => c.id === id);
  assert.deepEqual(by('auto:syslog:r1>srv').sources, [{ device: 'r1', text: 'r1 › Logging › Syslog servers', at: { ref: 'device:r1', field: 'settings.logging.syslog_servers' } }]);
  assert.deepEqual(by('auto:tacacs:r1>srv').sources.map((s) => s.text), ['r1 › AAA › Servers', 'srv › AAA › Clients'], 'said on both sides: one connection, both places');
  assert.deepEqual(by('auto:dhcp:r1>srv').sources[0].at, { ref: 'iface:r1:e1', field: 'dhcp_relay' });
});

test('SNMP off: no traps; a value from a profile names the profile', () => {
  assert.ok(!I.impliedConnections(model(NET({ snmp: false }))).connections.some((c) => c.kind === 'snmp-trap'));
  const m = model(NET({ syslog: '10.0.0.200' }).replace('devices:', 'config_profiles:\n  - {id: base, label: Base, settings: {logging: {syslog_servers: [{host: 10.0.0.9, transport: tcp, port: 6514}]}}}\ndevices:').replace('syslog_servers: [10.0.0.200], ', '').replace('id: r1\n', 'id: r1\n    profiles: [base]\n'));
  const s = I.impliedConnections(m).connections.find((c) => c.kind === 'syslog').sources[0];
  assert.equal(s.profile, 'base');
  assert.match(s.text, /profile base/);
});

test('the simulation and the list agree, on every example and here: each made-up relation is in it, each "relation" is run, "traffic" is sent by the simulation itself', () => {
  let relations = 0;
  for (const m of exampleNames.map((n) => validate.loadModel(example(n)).model).filter((x) => x).concat([model(NET())])) {
    const sim = new S.Simulation(m);
    const inModel = new Set(m.relations.map((r) => r.id));
    const run = new Set(Array.from(sim.protocols.sessions.values()).filter((s) => !inModel.has(s.rel.id)).map((s) => `${s.protocol} ${[s.dev, s.peer].sort().join(' ')}`));
    const listed = new Set(I.impliedConnections(m).connections.filter((c) => c.run === 'relation' && !c.coveredBy.length).map((c) => `${{ aaa: 'radius', nts: 'nts-ke' }[c.kind] || c.kind} ${[c.client, c.server].sort().join(' ')}`));
    assert.deepEqual(Array.from(run).sort(), Array.from(listed).sort(), m.title);
    relations += run.size;
  }
  assert.ok(relations >= 14, `${relations} compared`);
  // (the DNS query really goes to the server the list names)
  const s = new S.Simulation(model(NET()));
  s.runTo(20000);
  let got = null;
  s.netsvc.resolve('pc', 'nms.example.net', 'A', (r) => { got = r; });
  s.runTo(30000);
  assert.ok(got);
  assert.ok(s.events().some((e) => e.protocol === 'dns' && e.device === 'pc' && e.peer === 'srv'), 'pc asked srv');
  assert.ok(!s.events().some((e) => /162/.test(e.detail || '')), 'no traps are simulated');
});

test('kept: the relations it writes cover it, and the simulation exchanges the same as before', () => {
  const before = model(NET());
  const keep = I.impliedConnections(before).connections.flatMap((c) => c.keep);
  const text = keep.map((r) => `  - {id: ${r.id}, protocol: ${r.protocol}, ${r.category ? `category: ${r.category}, ` : ''}endpoints: [${r.endpoints.map((e) => e.device).join(', ')}], direction: ${r.direction}${r.attrs.length ? `, attrs: {${r.attrs.map(([k, v]) => `${k}: ${v}`).join(', ')}}` : ''}}`).join('\n') + '\n';
  const after = model(NET({ relations: text }));
  const im = I.impliedConnections(after);
  assert.equal(im.connections.length, 7);
  assert.ok(im.connections.every((c) => c.coveredBy.length === 1), JSON.stringify(im.connections.map((c) => [c.id, c.coveredBy])));
  assert.deepEqual(I.serviceRelations(after), []);
  assert.deepEqual(I.drawnImplied(after), { lines: [], hubs: [] });
  const proto = (rs, m) => rs.map((r) => `${RP.relationProfile(m, r).proto.replace(' (TACACS+ TCP 49)', '')} ${r.endpoints.map((e) => e.device).join('>')} ${RP.upstreamOf(r) || ''}`).sort();
  const same = after.relations.filter((r) => !/^(snmp-trap|dns|dhcp)-/.test(r.id));
  assert.deepEqual(proto(same, after), proto(I.serviceRelations(before), before));
});

test('a drawn relation covers it; one of another protocol, or to another device, does not', () => {
  const cov = (r) => I.impliedConnections(model(NET({ relations: r }))).connections.filter((c) => c.coveredBy.length).map((c) => `${c.id} by ${c.coveredBy}`);
  assert.deepEqual(cov('  - {id: s, protocol: syslog, endpoints: [r1, srv]}\n'), ['auto:syslog:r1>srv by s']);
  assert.deepEqual(cov('  - {id: s, protocol: tacacs, endpoints: [srv, r1]}\n'), ['auto:tacacs:r1>srv by s']);
  assert.deepEqual(cov('  - {id: s, protocol: syslog, endpoints: [r1, nms]}\n'), []);
});

test('a server that gives no connection says why, and nothing is drawn', () => {
  const m = model(NET({ syslog: '10.0.0.77, 10.0.0.8, elsewhere.example.net', dns: ', 10.0.0.8' }));
  const im = I.impliedConnections(m);
  assert.deepEqual(im.unresolved.map((u) => `${u.client} ${u.kind} ${u.why} | ${u.text}`), [
    'pc dns no-service | 10.0.0.8: nms runs no DNS server',
    'r1 syslog no-service | 10.0.0.8: nms runs no syslog collector',
    'r1 syslog not-in-model | 10.0.0.77: not in the model',
    'r1 syslog not-in-model | elsewhere.example.net: not in the model',
  ]);
  assert.ok(!im.connections.some((c) => c.kind === 'syslog'));
  assert.equal(I.serverStatus(m, 'r1', 'syslog', '10.0.0.77').unresolved.why, 'not-in-model');
  assert.equal(I.serverStatus(m, 'r1', 'ntp', '10.0.0.9').connection.server, 'srv');
  assert.equal(I.serverStatus(m, 'r1', 'ntp', '1.2.3.4'), null);
});

const TWO = (vrf, route = true) => `netatlas: 1
title: one address twice
devices:
  - {id: other, type: server, interfaces: [{id: eth0, ip: 10.5.0.1/24}], services: {syslog: {senders: []}}}
  - {id: cl, type: router, settings: {logging: {syslog_servers: [10.5.0.1]}}, interfaces: [{id: e, ip: 10.1.0.10/24}]${route ? ', routes: [{prefix: 0.0.0.0/0, via: 10.1.0.1}]' : ''}}
  - id: r
    type: router
    interfaces:
      - {id: c, ip: 10.1.0.1/24}
      - {id: s, ip: 10.5.0.254/24}
      - {id: x, ip: 10.5.0.254/24${vrf ? ', vrf: iso' : ''}}
  - {id: ref, type: server, interfaces: [{id: eth0, ip: 10.5.0.1/24}], routes: [{prefix: 0.0.0.0/0, via: 10.5.0.254}], services: {syslog: {senders: []}}}
links:
  - {id: a, a: "cl:e", b: "r:c"}
  - {id: b, a: "r:s", b: "ref:eth0"}
  - {id: c, a: "r:x", b: "other:eth0"}
`;

test('an address two devices have: the one the routes lead to, as the simulation decides; without a way to tell, none and a reason', () => {
  const m = model(TWO(true));
  assert.deepEqual(I.impliedConnections(m).connections.map((c) => c.id), ['auto:syslog:cl>ref']);
  const run = Array.from(new S.Simulation(m).protocols.sessions.values()).filter((s) => s.protocol === 'syslog' && s.initiator).map((s) => `${s.dev}>${s.peer}`);
  assert.deepEqual(run, ['cl>ref']);
  const n = model(TWO(true, false));
  assert.deepEqual(I.impliedConnections(n).connections, []);
  assert.deepEqual(I.impliedConnections(n).unresolved.map((u) => u.text), ['10.5.0.1: two devices have this address (other and ref)']);
  assert.deepEqual(Array.from(new S.Simulation(n).protocols.sessions.values()).filter((s) => s.protocol === 'syslog'), []);
});

test('8 clients of one protocol at one server are one hub, 7 are lines; an SNMP manager’s hub goes out', () => {
  const many = (n, svc) => model(`netatlas: 1\ndevices:\n  - {id: hub, type: server, services: {${svc}: [${Array.from({ length: n }, (_, k) => `c${k}`).join(', ')}]}}}\n${Array.from({ length: n }, (_, k) => `  - {id: c${k}, type: router}`).join('\n')}\n`);
  const seven = I.drawnImplied(many(7, 'syslog: {senders'));
  assert.deepEqual([seven.lines.length, seven.hubs.length], [7, 0]);
  const eight = I.drawnImplied(many(8, 'syslog: {senders'));
  assert.deepEqual([eight.lines.length, eight.hubs.map((h) => [h.id, h.label, h.hub, h.direction, h.members.length])], [0, [['auto-hub:syslog>hub', 'syslog · 8 senders', 'hub', 'in', 8]]]);
  const snmp = I.drawnImplied(many(9, 'monitoring: {targets'));
  assert.deepEqual(snmp.hubs.map((h) => [h.id, h.label, h.direction]), [['auto-hub:hub>snmp', 'SNMP · 9 agents', 'out']]);
});

test('the list does not depend on the order of the file: devices, relations, interfaces, two addresses of one NTP server', () => {
  const file = (turn) => {
    const o = (l) => (turn ? l.slice().reverse() : l);
    return model(`netatlas: 1\ndevices:\n${o([
      `  - {id: core, type: router, settings: {logging: {syslog_servers: [${o(['10.0.0.77', '10.0.0.78']).join(', ')}]}}, services: {ntp: {upstreams: [${o(['10.0.0.9', '192.0.2.9']).join(', ')}]}}, interfaces: [${o(['{id: v10, ip: 10.1.0.1/24, dhcp_relay: [10.0.0.9, 10.0.0.88]}', '{id: v20, ip: 10.2.0.1/24, dhcp_relay: [10.0.0.9, 10.0.0.88]}', '{id: v0, ip: 10.0.0.1/24}']).join(', ')}]}`,
      `  - {id: srv, type: server, services: {ntp: {stratum: 1}, dhcp: {scopes: [{network: n, range: 10.1.0.10-10.1.0.20, gateway: 10.1.0.1, dns: [10.0.0.9]}]}}, interfaces: [{id: e, ip: 10.0.0.9/24}, {id: f, ip: 192.0.2.9/24}]}`,
    ]).join('\n')}\nnetworks:\n  - {id: n, cidr: 10.1.0.0/24}\nrelations:\n${o(['  - {id: a, protocol: dhcp, endpoints: [core, srv]}', '  - {id: b, protocol: dhcp, endpoints: [srv, core]}']).join('\n')}\n`);
  };
  const x = I.impliedConnections(file(false));
  assert.deepEqual(I.impliedConnections(file(true)), x);
  const by = (k) => x.connections.find((c) => c.kind === k);
  assert.deepEqual(by('dhcp').sources.map((s) => s.text), ['core:v10 › DHCP relay', 'core:v20 › DHCP relay']);
  assert.deepEqual(by('dhcp').coveredBy, ['a', 'b']);
  assert.equal(by('ntp').keep.length, 2, 'two addresses: two associations');
  assert.equal(x.unresolved.length, 4);
});

test('many devices with many servers: the address of each is looked up in an index, not searched (it was quadratic)', () => {
  const N = 1000;
  const ips = Array.from({ length: 8 }, (_, k) => `10.99.0.${k + 1}`);
  const m = model(`netatlas: 1\ndevices:\n${Array.from({ length: N }, (_, k) => (k < 8 ? `  - {id: s${k}, type: server, services: {syslog: {senders: []}, ntp: {stratum: 1}}, interfaces: [{id: e, ip: ${ips[k]}/16}]}` : `  - {id: d${k}, type: router, settings: {logging: {syslog_servers: [${ips.join(', ')}], ntp_servers: [${ips.join(', ')}]}}, interfaces: [{id: e, ip: 10.${1 + (k >> 8)}.${k & 255}.1/24}]}`)).join('\n')}\n`);
  // (counted, not timed: how often the list of devices is walked)
  let walks = 0;
  const counted = { ...m, devices: new Proxy(m.devices, { get: (t, p) => { if (p === 'map' || p === 'filter' || p === 'slice' || p === Symbol.iterator) walks++; const v = Reflect.get(t, p); return typeof v === 'function' ? v.bind(t) : v; } }) };
  assert.equal(I.impliedConnections(counted).connections.length, (N - 8) * 16);
  assert.ok(walks < 50, `${walks} walks of the devices`);
});
