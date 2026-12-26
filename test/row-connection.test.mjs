// The communication matrix and the connections (analysis/row-connection.ts): a row's four states, the relation Create
// relation writes, and the check that a drawn relation agrees with its client's settings (relation-not-in-settings).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { load, model, rowPolicy, validate } from './helpers.mjs';

const RC = load('analysis/row-connection.js');
const RP = load('analysis/relation-profile.js');
const I = load('analysis/implied.js');

const NET = (rows = [], o = {}) => `netatlas: 1
title: rows
${o.hosts ? `hosts:\n${o.hosts}` : ''}devices:
  - id: fw
    type: firewall
    interfaces: [{id: in, ip: 10.1.0.1/24}, {id: out, ip: 10.2.0.1/24}]
${rowPolicy('deny', rows)}  - {id: web, type: server, interfaces: [{id: e0, ip: 10.1.0.5/24}, {id: e1, ip: 10.1.0.6/24}]}
  - {id: db, type: server, interfaces: [{id: e0, ip: 10.2.0.5/24}]}
  - {id: tw1, type: server, interfaces: [{id: e0, ip: 10.9.0.5/24}]}
  - {id: tw2, type: server, interfaces: [{id: e0, ip: 10.9.0.5/24}]}
  - {id: log, type: server, services: {syslog: {senders: [web]}}, interfaces: [{id: e0, ip: 10.2.0.9/24}]}
  - {id: nms, type: server, services: {monitoring: {targets: [db]}}, interfaces: [{id: e0, ip: 10.1.0.9/24}]}
networks:
  - {id: inside, cidr: 10.1.0.0/24}
${o.relations ? `relations:\n${o.relations}` : ''}`;
/** web → db, TCP 443, UNI, ACCEPT, with changes */
const R = (f = {}) => ({ 's-host': 'web', 's-ip': '10.1.0.5/32', 'd-host': 'db', 'd-ip': '10.2.0.5/32', 'd-port': '443', 'p-type': 'TCP', dir: 'UNI', action: 'ACCEPT', ...f });
const at = (m, f) => RC.rowConnection(m, 'fw', R(f));
const m0 = model(NET());

test('not modelled: a valid row nothing carries; by device, interface, address, host list; every action that lets through', () => {
  for (const f of [{}, { action: 'ACCEPT_LOG' }, { action: 'inspect' }, { dir: 'BI' }, { 's-ip': '' }, { 's-host': 'web:e0' }, { 's-host': '' }, { 's-host': 'ANY' }, { 's-host': 'a label' }, { 's-host': '10.1.0.5', 's-ip': '' }, { 'd-port': '443,8443' }, { 's-ip': '10.1.0.77/32' }]) {
    const c = at(m0, f);
    assert.equal(c.state, 'none', `${JSON.stringify(f)} ${c.text}`);
    assert.deepEqual([c.traffic.from.device, c.traffic.to.device], ['web', 'db']);
  }
  const listed = model(NET([], { hosts: '  - {name: Frontend, ip: 10.1.0.5, aliases: [shop]}\n' }));
  assert.equal(at(listed, { 's-host': 'SHOP', 's-ip': '' }).traffic.from.device, 'web');
});

test('not a connection, and why: ANY, a network, no or several devices, DENY, no service port, a range, a multicast flow', () => {
  const why = (f, re) => {
    const c = at(m0, f);
    assert.equal(c.state, 'not-a-connection', `${JSON.stringify(f)} ${c.text}`);
    assert.match(c.why, re);
  };
  why({ 's-ip': 'ANY' }, /source is ANY/);
  why({ 's-host': 'ANY', 's-ip': '' }, /source is ANY/);
  why({ 's-ip': '10.1.0.0/24' }, /source is a network/);
  why({ 'd-host': 'inside', 'd-ip': '' }, /destination is a network/);
  why({ 'd-host': 'x', 'd-ip': '10.7.7.7/32' }, /no device of the model has the destination address/);
  why({ 'd-host': 'x', 'd-ip': '10.9.0.5/32' }, /2 devices have/);
  why({ 'd-ip': '10.2.0.9/32' }, /d-host is db, but its d-ip 10\.2\.0\.9\/32 is log/);
  why({ 'd-host': 'nobody', 'd-ip': '' }, /no device of the model/);
  why({ 'd-host': 'web', 'd-ip': '' }, /both ends are web/);
  for (const a of ['DENY', 'REJECT_LOG', 'LOG_ONLY', 'DENY_REDIRECT']) why({ action: a }, new RegExp(`action is ${a}$`));
  why({ action: '' }, /no action/);
  why({ 'p-type': 'ICMP', 'd-port': '' }, /ICMP names no service port/);
  why({ 'p-type': 'IPV4' }, /IPV4/);
  why({ 'd-port': 'ANY' }, /port is ANY/);
  why({ 'd-port': '1000-2000' }, /range/);
  why({ 'd-port': '1,2,3,4,5' }, /5 ports/);
  why({ 'd-port': 'x' }, /no port/);
  why({ dir: 'MC' }, /multicast/);
});

test('modelled: by its `relation:`, or by a relation with the protocol and port between the two, from client to server', () => {
  const rel = (r, f) => at(model(NET([], { relations: `  - ${r}\n` })), f);
  const https = '{id: shop, protocol: https, endpoints: [web, db], direction: unidirectional}';
  assert.deepEqual([rel(https, {}).state, rel(https, {}).relation], ['modelled', 'shop']);
  assert.equal(rel(https, { 'd-port': '80' }).state, 'none');
  assert.equal(rel(https, { 'p-type': 'UDP' }).state, 'none');
  assert.equal(rel('{id: shop, protocol: https, endpoints: [db, web], direction: unidirectional}', {}).state, 'none', 'the other way round');
  assert.equal(rel('{id: shop, protocol: https, endpoints: [db, web], direction: unidirectional}', { dir: 'BI' }).state, 'modelled', 'BI: either side opens');
  assert.equal(rel('{id: shop, protocol: https, endpoints: [web, db, log], direction: unidirectional}', {}).state, 'none', 'two clients of one server');
  assert.equal(rel('{id: x, protocol: bgp, endpoints: [db, fw]}', { 'relation': 'x', action: 'DENY' }).relation, 'x', 'its own relation, whatever the row');
  assert.equal(rel(https, { relation: 'gone', 'd-port': '80' }).state, 'none', 'a relation that is not there');
  const partly = rel(https, { 'd-port': '443,8443' });
  assert.deepEqual([partly.state, partly.ports, partly.partly], ['none', [8443], ['shop']]);
});

test('automatic: covered by a connection from settings or services, with where it comes from; SNMP from the manager', () => {
  const log = { 'd-host': 'log', 'd-ip': '10.2.0.9/32', 'p-type': 'UDP', 'd-port': '514' };
  const c = at(m0, log);
  assert.equal(c.state, 'auto');
  assert.equal(c.connection.id, 'auto:syslog:web>log');
  assert.match(c.text, /from log › Syslog collector › Senders/);
  assert.equal(at(m0, { ...log, 'p-type': 'TCP' }).state, 'none');
  const snmp = { 's-host': 'nms', 's-ip': '', 'p-type': 'UDP', 'd-port': '161' };
  assert.equal(at(m0, snmp).state, 'auto');
  assert.equal(at(m0, { ...snmp, 's-host': 'db', 'd-host': 'nms', 'd-ip': '' }).state, 'none', 'the agent does not ask');
});

/** a planned relation as the file holds it */
const yamlOf = (r) => `  - {id: ${r.id}, protocol: "${r.protocol}", category: ${r.category}, ${r.label ? `label: ${r.label}, ` : ''}endpoints: [${r.endpoints.map((e) => JSON.stringify(e.device + (e.iface ? ':' + e.iface : ''))).join(', ')}], direction: ${r.direction}, attrs: {${r.attrs.map(([k, v]) => `${k}: ${v}`).join(', ')}}}\n`;

test('Create relation: protocol from the port, ends, direction and port; written, the row is modelled and the simulation uses that port', () => {
  const cases = [
    [{}, 'https', 'unidirectional', ['web', 'db'], { proto: 'tcp', ports: [443] }],
    [{ 'd-port': '8443', dir: 'BI' }, 'tcp-8443', 'bidirectional', ['web', 'db'], { proto: 'tcp', ports: [8443] }],
    [{ 'd-port': '80,8080' }, 'tcp-80-8080', 'unidirectional', ['web', 'db'], { proto: 'tcp', ports: [80, 8080] }],
    [{ 'd-port': '49' }, 'tacacs', 'unidirectional', ['web', 'db'], { proto: 'tcp', ports: [49] }],
    [{ 'd-port': '5246,5247', 'p-type': 'UDP' }, 'capwap', 'unidirectional', ['web', 'db'], { proto: 'udp', ports: [5246, 5247] }],
    [{ 'd-port': '161', 'p-type': 'UDP' }, 'snmp', 'unidirectional', ['db', 'web'], { proto: 'udp', ports: [161] }],
    [{ 's-host': 'web:e0', 'd-port': '53', 'p-type': 'UDP' }, 'dns', 'unidirectional', ['web', 'db'], { proto: 'udp', ports: [53] }],
  ];
  for (const [f, protocol, direction, ends, transport] of cases) {
    const r = RC.relationForRow(m0, 'fw', R(f));
    assert.deepEqual([r.protocol, r.direction, r.endpoints.map((e) => e.device)], [protocol, direction, ends]);
    const res = validate.loadModel(NET([], { relations: yamlOf(r) }));
    assert.deepEqual(res.errors, [], JSON.stringify(res.errors));
    assert.deepEqual(res.warnings.filter((w) => /relations/.test(w.path)), []);
    const made = res.model.relations[0];
    const t = RP.profileTransport(RP.relationProfile(res.model, made).proto);
    assert.deepEqual({ proto: t.proto, ports: t.ports }, transport);
    assert.equal(at(res.model, f).state, 'modelled', protocol);
  }
  assert.equal(RC.relationForRow(m0, 'fw', R({ 'd-port': '8443' })).label, 'TCP 8443');
  assert.equal(RC.relationForRow(m0, 'fw', R()).label, undefined);
  assert.equal(RC.relationForRow(m0, 'fw', R({ 's-host': 'web:e0' })).endpoints[0].iface, 'e0');
  assert.equal(RC.relationForRow(m0, 'fw', R({ action: 'DENY' })), null);
});

test('rows for the same traffic, of one matrix or several, make one relation; the others are skipped with their reason', () => {
  const rows = [
    { device: 'fw', row: R() },
    { device: 'fw2', row: R({ 's-host': 'web:e0' }) },
    { device: 'fw', row: R({ 's-host': 'db', 's-ip': '', 'd-host': 'web', 'd-ip': '' }) },
    { device: 'fw', row: R({ dir: 'BI', 'd-port': '8443' }) },
    { device: 'fw2', row: R({ 's-host': 'db', 's-ip': '', 'd-host': 'web', 'd-ip': '', 'd-port': '8443' }) },
    { device: 'fw', row: R({ action: 'DENY' }) },
  ];
  const { create, skipped } = RC.relationsForRows(m0, rows);
  assert.deepEqual(create.map((c) => [c.text, c.rows.map((x) => rows.indexOf(x))]), [['web → db, TCP 443', [0, 1]], ['db → web, TCP 443', [2]], ['web ↔ db, TCP 8443', [3, 4]]]);
  assert.equal(create[0].relation.endpoints[0].iface, undefined, 'the device, when the rows name different ends of it');
  assert.equal(create[2].relation.direction, 'bidirectional');
  assert.equal(create[0].rows[0].row, rows[0].row, 'the rows passed in');
  assert.deepEqual(skipped.map((s) => s.text), ['Not a connection: its action is DENY']);
  const m = model(NET([R(), R({ 'd-port': '22' }), R({ action: 'DENY' })]));
  assert.deepEqual(RC.unmodelledRows(m).map((x) => [x.device, x.rows.map((r) => r.id)]), [['fw', ['cm-1', 'cm-2']]]);
});

test('relation-not-in-settings: a relation to another server than the settings name; quiet when they agree, name none, or the server lists the client', () => {
  const net = (r1, rel, srv = '{syslog: {senders: []}, ntp: {stratum: 1}}') => validate.loadModel(`netatlas: 1
title: c
devices:
  - {id: r1, type: router, ${r1}interfaces: [{id: e0, ip: 10.0.0.1/24}]}
  - {id: log1, type: server, services: {syslog: {senders: []}, ntp: {stratum: 1}}, interfaces: [{id: e0, ip: 10.0.0.9/24}]}
  - {id: log2, type: server, services: ${srv}, interfaces: [{id: e0, ip: 10.0.0.10/24}]}
relations:
  - {id: x, ${rel}}
`).findings.filter((f) => f.check === 'relation-not-in-settings');
  const set = (s) => `settings: {logging: {${s}}}, `;
  const to2 = 'protocol: syslog, endpoints: [r1, log2]';
  const f = net(set('syslog_servers: [10.0.0.9]'), to2);
  assert.equal(f.length, 1);
  assert.equal(f[0].severity, 'warning');
  assert.match(f[0].message, /^x: r1 uses log2 as its syslog collector, but its settings name 10\.0\.0\.9 \(log1\) \(r1 › Logging › Syslog servers\)/);
  assert.deepEqual(f[0].refs, ['relation:x', 'device:r1', 'device:log2']);
  assert.equal(net(set('syslog_servers: [10.0.0.99]'), to2).length, 1, 'a server outside the model contradicts too');
  assert.equal(net(set('syslog_servers: [10.0.0.9, 10.0.0.10]'), to2).length, 0);
  assert.equal(net('', to2).length, 0, 'nothing said');
  assert.equal(net(set('ntp_servers: [10.0.0.9]'), to2).length, 0, 'another service');
  assert.equal(net(set('syslog: false, syslog_servers: [10.0.0.9]'), to2).length, 0, 'switched off');
  assert.equal(net(set('syslog_servers: [10.0.0.9]'), to2, '{syslog: {senders: [r1]}}').length, 0, 'the server lists it');
  assert.equal(net(set('syslog_servers: [10.0.0.9]'), 'protocol: syslog, endpoints: [log1, r1]').length, 0, 'drawn the other way round');
  assert.equal(net(set('ntp_servers: [10.0.0.9]'), 'protocol: ntp, endpoints: [r1, log2]').length, 1);
  assert.equal(net('dns_servers: [10.0.0.9], ', 'protocol: dns, endpoints: [r1, log2]').length, 1);
});

test('a large model: 5000 rows and 400 devices with four servers each stay fast', () => {
  const ids = Array.from({ length: 400 }, (_, k) => `d${k}`);
  const ip = (k) => `10.${1 + (k >> 8)}.${k & 255}.1`;
  const m = model(`netatlas: 1\ndevices:\n${ids.map((d, k) => `  - {id: ${d}, type: router, settings: {logging: {syslog_servers: [10.99.0.1, 10.99.0.2], ntp_servers: [10.99.0.1, 10.99.0.3]}}, interfaces: [{id: e, ip: ${ip(k)}/24}]}`).join('\n')}\n${[1, 2, 3].map((k) => `  - {id: s${k}, type: server, services: {syslog: {senders: []}, ntp: {stratum: 1}}, interfaces: [{id: e, ip: 10.99.0.${k}/24}]}`).join('\n')}\n`);
  const t0 = performance.now();
  assert.equal(I.impliedConnections(m).connections.length, 1600);
  assert.deepEqual(I.drawnImplied(m).hubs.map((h) => h.members.length), [400, 400, 400, 400]);
  const t1 = performance.now();
  const rows = Array.from({ length: 5000 }, (_, k) => ({ device: 'd0', row: R({ 's-host': `d${k % 400}`, 's-ip': '', 'd-host': `d${(k * 7 + 1) % 400}`, 'd-ip': '', 'd-port': String(1000 + (k % 50)) }) }));
  const { create, skipped } = RC.relationsForRows(m, rows);
  assert.equal(create.reduce((n, c) => n + c.rows.length, 0) + skipped.length, 5000);
  const t2 = performance.now();
  assert.ok(t1 - t0 < 1500 && t2 - t1 < 1000, `${Math.round(t1 - t0)} ms, ${Math.round(t2 - t1)} ms`);
});
