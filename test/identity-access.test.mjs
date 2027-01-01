// Identity and access (TASK-CFGGEN-C): a user's password form and SSH keys, AAA, SNMP and SSH details, the source of each
// management service, 802.1X details, HSRP and GLBP authentication. What is refused never quotes the text, and what the
// simulation follows is decided the same way by the static analysis.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { load, model, validate, errorsOf, withClock } from './helpers.mjs';

const K = load('model/settings-catalog.js');
const I = load('analysis/implied.js');
const S = load('analysis/sim/simulation.js');
const C = load('analysis/service-clients.js');
const T = load('analysis/trace.js');
const CK = load('analysis/checks.js');
const D = load('analysis/model-diff.js');
const DC = load('analysis/device-config.js');
const DOC = load('editor/document.js');
const IP = load('model/ip.js');

const KEY = 'ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIJ9R26CLw8O9+AA51zjOLYs6WeySRgK9S050SBoY6unV';
const KEY2 = 'ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIJyNgL6+S9Jz5LnQ5cwoP62EPH0L1RB9xRuf2YGYeoWH';
const DEV = (o = {}) => `netatlas: 1
devices:
  - id: r1
    type: ${o.type || 'router'}
    settings: {${o.settings || ''}}
    users: [${o.users || ''}]
    interfaces: [${o.ifaces || '{id: e0, ip: 10.0.0.1/24}, {id: m0, ip: 10.9.0.1/24, vrf: mgmt}'}]
`;
const issues = (text) => errorsOf(text).map((e) => (typeof e === 'string' ? e : `${e.path}: ${e.message}`)).join('\n');
const warnings = (text) => validate.loadModel(text).warnings.map((w) => w.message).join('\n');
const exported = (m, id = 'r1') => DC.dcPlain(DC.exportDevice(m, [], id).config);

// ------------------------------------------------------------ users

test('users: a password with its form, SSH keys as public keys or references, a full name; exported as written', () => {
  const m = model(DEV({ users: `{name: ann, role: admin, auth: password, secret: "vault:n/ann", secret_form: scrypt, ssh_keys: ["${KEY} ann@example.net", "vault:n/ann-key"], full_name: Ann Example}, {name: bob, role: admin, auth: ssh-key, ssh_keys: "${KEY2}"}` }));
  assert.deepEqual(exported(m).users, [
    { name: 'ann', role: 'admin', auth: 'password', secret: 'vault:n/ann', secret_form: 'scrypt', ssh_keys: [KEY + ' ann@example.net', 'vault:n/ann-key'], full_name: 'Ann Example' },
    { name: 'bob', role: 'admin', auth: 'ssh-key', ssh_keys: [KEY2] },
  ]);
});

test('users: the old form loads without a new warning, is exported as before and stays as written through an edit elsewhere', () => {
  const users = '{name: ann, role: admin, auth: password, secret: "vault:n/ann"}, {name: bob, role: admin, auth: ssh-key, secret: "vault:n/bob"}';
  const text = DEV({ users });
  const r = validate.loadModel(text);
  assert.deepEqual([r.errors.length, r.warnings.filter((w) => /users/.test(w.path)).length], [0, 0]);
  assert.deepEqual(exported(r.model).users[1], { name: 'bob', role: 'admin', auth: 'ssh-key', secret: 'vault:n/bob' });
  const doc = DOC.ModelDoc.fromText(text, 'x.yaml', 'file').doc;
  doc.setSetting({ device: 'r1' }, 'management.ssh', true);
  assert.deepEqual(model(doc.exportText()).index.devices.get('r1').users, r.model.index.devices.get('r1').users);
  assert.ok(!/secret_form|ssh_keys|full_name/.test(doc.exportText()));
});

test('users: an edit writes every field and reads back the same; a key that is neither public nor a reference is refused', () => {
  const doc = DOC.ModelDoc.fromText(DEV(), 'x.yaml', 'file').doc;
  const u = { name: 'ann', role: 'admin', auth: 'password', secret: 'vault:n/ann', secretForm: 'encrypted', sshKeys: [KEY + ' a, b: c', '${ANN_KEY}'], fullName: 'Ann: the "admin"' };
  assert.equal(doc.setUser({ device: 'r1' }, 'ann', u), true);
  assert.deepEqual(model(doc.exportText()).index.devices.get('r1').users, [u]);
  assert.equal(doc.setUser({ device: 'r1' }, 'ann', { ...u, sshKeys: ['hunter2'] }), false);
});

test('users: what is refused is never quoted, by the reader or by the comparison of two models', () => {
  const U = (x) => DEV({ users: `{name: ann, role: admin, ${x}}` });
  for (const [x, why] of [
    ['auth: ssh-key, ssh_keys: [Zq9secret]', /no complete public SSH key/],
    ['auth: ssh-key, ssh_keys: ["-----BEGIN OPENSSH PRIVATE KEY----- Zq9secret"]', /private key/],
    ['auth: password, secret: "vault:n/a", secret_form: Zq9secret', /secret form is one of/],
    ['auth: ssh-key, secret: "vault:n/a", secret_form: plain', /has no password/],
    ['auth: password, secret_form: plain', /needs the secret/],
    [`auth: ssh-key, ssh_keys: ["${KEY} a", "${KEY} b"]`, /SSH key 2 is listed twice/],
  ]) {
    const t = issues(U(x));
    assert.match(t, why, x);
    assert.ok(!/Zq9secret/.test(t), t);
    assert.ok(!/Zq9secret/.test(JSON.stringify(D.modelDiff(validate.loadModel(U("auth: aaa")), validate.loadModel(U(x))))), x);
  }
  const form = DEV({ settings: 'management: {enable_secret: "vault:n/e", enable_secret_form: Zq9secret}' });
  assert.match(issues(form), /never the secret itself/);
  assert.ok(!/Zq9secret/.test(issues(form) + JSON.stringify(D.modelDiff(validate.loadModel(DEV()), validate.loadModel(form)))));
  assert.match(warnings(DEV({ settings: 'management: {enable_secret_form: plain}' })), /it has no effect/);
  assert.match(warnings(U('auth: ssh-key')), /no secret reference/);
  assert.match(warnings(U(`auth: aaa, ssh_keys: ["${KEY}"]`)), /not used/);
});

test('users: a full name that looks like it holds a secret is not exported, and the export says so without it', () => {
  const t = JSON.stringify(exported(model(DEV({ users: '{name: ann, role: admin, auth: password, secret: "vault:n/a", full_name: "Ann password=Zq9secret"}' }))));
  assert.match(t, /users\.ann\.full_name/);
  assert.ok(!/Zq9secret/.test(t));
});

// ------------------------------------------------------------ settings

test('the new settings are exported and nobody has to state them: no coverage, no not_stated, no finding', () => {
  const optional = K.SETTINGS.filter((s) => ['users.password_history', 'users.password_max_age', 'users.password_min_changed', 'users.lockout_window', 'management.enable_secret_form', 'management.ssh_password_login', 'management.ssh_port', 'management.sources', 'aaa.authorization', 'aaa.fail_through', 'aaa.console_order', 'aaa.dynamic_authorization', 'snmp.views', 'l2.port_auth_clients', 'l2.port_auth_reauth', 'l2.port_auth_fail_vlan', 'l2.port_auth_critical_vlan'].includes(s.id));
  assert.equal(optional.length, 17);
  assert.ok(optional.every((s) => s.optional));
  // (where a device answers SSH is simulated, by management-access.ts; nothing else of them is)
  assert.deepEqual(optional.filter((s) => s.simulated !== 'no').map((s) => s.id).sort(), ['management.sources', 'management.ssh_port'].filter((id) => optional.some((s) => s.id === id)));
  assert.ok(optional.some((s) => s.id === 'management.ssh_port'));
  const m = model(DEV({ settings: 'management: {ssh: true}, aaa: {enabled: true}' }));
  const open = JSON.stringify(exported(m).not_stated);
  for (const s of optional) assert.ok(!open.includes(`"${s.id.split('.')[1]}"`), s.id);
  assert.ok(!CK.runChecks(m).some((f) => /SSH password login|after a reject/.test(f.message)));
});

test('AAA, SNMP: rows with their options; a trap list of hosts stays as it is; what a row names has to exist', () => {
  const v3 = 'v3_users: [{name: nms, auth: sha-256, auth_key: "vault:a", priv: aes-256, priv_key: "vault:b", access: read-only, view: v}], views: [{name: v, oid: "1.3", mode: include}, {name: v, oid: 1.3.6.1.6.3, mode: exclude}]';
  const m = model(DEV({ settings: `aaa: {servers: [{host: 10.0.0.9, protocol: radius, key: "vault:k", timeout: 5, interface: m0}], authorization: [login, commands], fail_through: false, console_order: [local]}, snmp: {version: v3, ${v3}, trap_receivers: [10.0.0.8, {host: 10.0.0.7}, {host: 10.0.0.6, version: v3, user: nms}]}` }));
  const s = exported(m).settings;
  assert.deepEqual(s.aaa.servers, [{ host: '10.0.0.9', protocol: 'radius', key: 'vault:k', timeout: 5, interface: 'm0' }]);
  assert.deepEqual([s.aaa.authorization, s.aaa.fail_through, s.aaa.console_order], [['login', 'commands'], false, ['local']]);
  assert.deepEqual(s.snmp.trap_receivers, ['10.0.0.8', '10.0.0.7', { host: '10.0.0.6', version: 'v3', user: 'nms' }]);
  assert.deepEqual(s.snmp.views, [{ name: 'v', oid: '1.3', mode: 'include' }, { name: 'v', oid: '1.3.6.1.6.3', mode: 'exclude' }]);
  assert.equal(s.snmp.v3_users[0].access, 'read-only');
  const N = (x) => issues(DEV({ settings: `snmp: {${x}}` }));
  assert.match(N('v3_users: [{name: nms, auth: sha, auth_key: "vault:a", view: w}]'), /no view of that name/);
  assert.match(N('trap_receivers: [{host: 10.0.0.6, user: nms}]'), /no SNMPv3 user/);
  assert.match(N('trap_receivers: [{host: 10.0.0.6, version: v2c, user: nms}]'), /only v3 traps/);
  assert.match(N('trap_receivers: [10.0.0.6, 10.0.0.6]'), /listed twice/);
  assert.match(N('views: [{name: v, oid: 1.10, mode: include}]'), /in quotes/);
  assert.match(N('views: [{name: v, oid: iso, mode: include}]'), /object identifier/);
});

test('802.1X: the fail and critical VLANs of a port exist in the export, not while port access control is off', () => {
  const T1 = (auth) => exported(model(DEV({ type: 'switch', ifaces: `{id: p1, vlans: 10, settings: {l2: {port_auth: ${auth}, port_auth_clients: 2, port_auth_reauth: 3600, port_auth_fail_vlan: 998, port_auth_critical_vlan: 997}}}` })));
  const on = T1('dot1x');
  assert.deepEqual(on.vlans, [10, '997-998']);
  assert.equal(on.interfaces[0].settings.l2.port_auth_clients, 2);
  assert.deepEqual(T1('"off"').vlans, [10]);
});

// ------------------------------------------------------------ the source of a service

test('the export states each service’s source only once one is stated for itself; the nearest statement wins', () => {
  const base = 'management: {ssh: true, https: false, interface: m0, vrf: mgmt';
  const log = 'logging: {ntp_servers: [10.0.0.9], syslog_servers: [10.0.0.9], source_interface: e0}';
  assert.equal(exported(model(DEV({ settings: `${base}}, ${log}` }))).settings.management.sources, undefined);
  const get = (rows, more = log) => exported(model(DEV({ settings: `${base}, sources: [${rows}]}, ${more}` }))).settings.management.sources;
  assert.deepEqual(get('{service: snmp, interface: e0}'), [
    { service: 'ssh', interface: 'm0', vrf: 'mgmt' }, { service: 'snmp', interface: 'e0' }, { service: 'ntp', interface: 'm0', vrf: 'mgmt' }, { service: 'syslog', interface: 'e0' }]);
  // an interface brings its VRF; a VRF alone takes the management interface only when that is in it
  assert.deepEqual(get('{service: ntp, interface: m0}').find((r) => r.service === 'ntp'), { service: 'ntp', interface: 'm0', vrf: 'mgmt' });
  assert.deepEqual(get('{service: ntp, vrf: mgmt}').find((r) => r.service === 'ntp'), { service: 'ntp', interface: 'm0', vrf: 'mgmt' });
});

test('a source has to name an interface or a VRF of the device; what disagrees is a warning', () => {
  const R = (rows, more = '') => DEV({ settings: `management: {sources: [${rows}]}${more}`, ifaces: '{id: e0, ip: 10.0.0.1/24}, {id: m0, ip: 10.9.0.1/24, vrf: mgmt}, {id: x0}' });
  assert.match(issues(R('{service: ntp}')), /neither an interface nor a VRF/);
  assert.match(issues(R('{service: ntp, interface: e7}')), /"e7" is no interface/);
  assert.match(issues(R('{service: ntp, interface: e0}, {service: ntp, interface: m0}')), /listed twice/);
  assert.match(issues(DEV({ settings: 'aaa: {servers: [{host: 10.0.0.9, protocol: radius, key: "vault:k", interface: e7}]}' })), /aaa.servers: 10.0.0.9: "e7" is no interface/);
  assert.match(warnings(R('{service: ntp, interface: e0, vrf: mgmt}')), /is in no VRF/);
  assert.match(warnings(R('{service: ntp, vrf: other}')), /no interface of r1 is in the VRF/);
  assert.match(warnings(R('{service: ntp, interface: x0}')), /no address to send from/);
  assert.match(warnings(R('{service: syslog, interface: m0}', ', logging: {source_interface: e0}')), /source_interface \(e0\) is not used/);
});

/** r1 has two ways to srv: e0 on its network, m0 on another one behind gw */
const WAYS = (settings) => `netatlas: 1
devices:
  - id: r1
    type: router
    settings: {${settings}}
    interfaces: [{id: e0, ip: 10.0.0.1/24}, {id: m0, ip: 10.9.0.1/24, vrf: mgmt}]
    routes: [{prefix: 10.0.0.0/24, via: 10.9.0.2, vrf: mgmt}]
  - id: gw
    type: router
    interfaces: [{id: a, ip: 10.9.0.2/24}, {id: b, ip: 10.0.0.2/24}]
  - id: srv
    type: server
    services: {syslog: {}, aaa: {protocol: radius, secret: "<k>"}, ntp: {stratum: 2}}
    interfaces: [{id: e0, ip: 10.0.0.9/24}]
    routes: [{prefix: 0.0.0.0/0, via: 10.0.0.2}]
  - {id: sw, type: switch, interfaces: [{id: p1, vlans: 1}, {id: p2, vlans: 1}, {id: p3, vlans: 1}]}
links:
  - {id: l1, a: "r1:e0", b: "sw:p1"}
  - {id: l2, a: "gw:b", b: "sw:p2"}
  - {id: l3, a: "srv:e0", b: "sw:p3"}
  - {id: l4, a: "r1:m0", b: "gw:a"}
`;

test('NTP, syslog and AAA leave from the stated source, statically and in the simulation alike', () => {
  const lists = { ntp: 'logging: {ntp_servers: [10.0.0.9]}', syslog: 'logging: {syslog_servers: [10.0.0.9]}', aaa: 'aaa: {servers: [{host: 10.0.0.9, protocol: radius, key: "vault:k"}]}' };
  const protocol = { ntp: 'ntp', syslog: 'syslog', aaa: 'radius' };
  let n = 0;
  for (const service of ['ntp', 'syslog', 'aaa']) for (const [row, want] of [['interface: m0', 'm0'], ['vrf: mgmt', 'm0'], ['interface: e0', 'e0'], ['', null]]) {
    const m = model(WAYS(`management: {interface: m0${row ? `, sources: [{service: ${service}, ${row}}]` : ''}}, ${lists[service]}`));
    const ends = C.managementEnds(m, 'r1', service, 'srv', '10.0.0.9');
    assert.equal(ends ? ends.iface : null, want, `${service} ${row}: static`);
    const s = withClock(new S.Simulation(m));
    const own = Array.from(s.protocols.sessions.values()).find((x) => x.protocol === protocol[service] && x.dev === 'r1');
    assert.ok(own, `${service} ${row}: has a session`);
    assert.equal(own.local.l3.id, want || 'e0', `${service} ${row}: simulated`);
    if (want) {
      const tr = T.tracePath(m, { from: `r1:${want}`, to: '10.0.0.9' });
      assert.ok(tr.paths.some((p) => p.end && p.end.kind === 'reached'), `${service} ${row}: the static trace reaches it`);
    }
    s.runTo(30000);
    assert.ok(s.events().some((e) => e.protocol === protocol[service] && e.device === 'srv'), `${service} ${row}: srv hears it`);
    n++;
  }
  assert.equal(n, 12);
});

test('an AAA server’s own row wins over the service’s, and an upstream only the NTP service names follows the NTP source', () => {
  const m = model(WAYS('management: {sources: [{service: aaa, interface: m0}, {service: ntp, interface: m0}]}, aaa: {servers: [{host: 10.0.0.9, protocol: radius, key: "vault:k", interface: e0}]}').replace('    routes: [{prefix: 10.0.0.0/24', '    services: {ntp: {upstreams: [10.0.0.9]}}\n    routes: [{prefix: 10.0.0.0/24'));
  assert.equal(C.managementEnds(m, 'r1', 'aaa', 'srv').iface, 'e0');
  assert.equal(C.managementEnds(m, 'r1', 'ntp', 'srv', '10.0.0.9').iface, 'm0');
  assert.equal(I.impliedConnections(m).connections.filter((c) => c.client === 'r1').length, 2);
});

// ------------------------------------------------------------ HSRP and GLBP

test('HSRP, GLBP: members with the same authentication have one active router; with another key or none each side has its own, statically and in the simulation', () => {
  const LAN = (proto, a, b) => `netatlas: 1
devices:
  - {id: r1, type: router, protocols: {${proto}: {}}, interfaces: [{id: lan, ip: 10.0.0.2/24, protocols: {${proto}: {group: 1, virtual_ip: 10.0.0.1, priority: 110${a}}}}]}
  - {id: r2, type: router, protocols: {${proto}: {}}, interfaces: [{id: lan, ip: 10.0.0.3/24, protocols: {${proto}: {group: 1, virtual_ip: 10.0.0.1${b}}}}]}
links: [{id: l, a: "r1:lan", b: "r2:lan"}]
relations: [{id: g, protocol: ${proto}, endpoints: ["r1:lan", "r2:lan"]}]
`;
  const key = (k) => `, auth: md5, auth-key: "vault:net/${k}"`;
  let n = 0;
  for (const proto of ['hsrp', 'glbp']) for (const [a, b, want] of [[key('h'), key('h'), ['r1']], [key('h'), key('x'), ['r1', 'r2']], [key('h'), '', ['r1', 'r2']], ['', '', ['r1']]]) {
    const m = model(LAN(proto, a, b));
    assert.deepEqual(T.vipActives(m, IP.parseAddress('10.0.0.1'), {}).map((g) => g.device).sort(), want, `${proto}: static`);
    const s = new S.Simulation(m);
    s.runTo(60000);
    assert.deepEqual(s.status().filter((r) => /^group 1/.test(r.name) && r.state === 'Active').map((r) => r.device).sort(), want, `${proto}: simulated`);
    assert.equal(CK.runChecks(m).some((f) => f.check === 'routing-auth-mismatch' && f.message.includes(proto.toUpperCase())), want.length === 2, `${proto}: the finding`);
    if (a) assert.equal(exported(m).interfaces[0].protocols[proto]['auth-key'], 'vault:net/h');
    n++;
  }
  assert.equal(n, 8);
  assert.match(issues(LAN('hsrp', ', auth: md5, auth-key: Zq9secret', '')), /secret reference/);
});
