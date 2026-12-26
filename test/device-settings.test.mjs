// The device settings catalog (src/model/settings-catalog.ts) and its model keys (src/validation/settings.ts):
// the catalog's shape, the value grammar, profiles and their resolution (later wins, own values over all, origins),
// roles and users with secret references only, custom settings, x-<vendor> passthrough, the cross-checks, coverage.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { load, validate } from './helpers.mjs';

const K = load('model/settings-catalog.js');

const BASE = (dev = '', top = '', iface = '') => `netatlas: 1
title: settings
${top}devices:
  - id: r1
    type: router
    interfaces:
      - {id: e0, ip: 10.0.0.1/24${iface}}
      - {id: e1, ip: 10.0.1.1/24}
${dev}  - id: sw1
    type: switch
    interfaces: [{id: p1, vlans: 1}, {id: p2, vlans: 1}]
  - {id: h1, type: server, interfaces: [{id: eth0, ip: 10.0.0.10/24}]}
links:
  - {id: l1, a: "r1:e0", b: "sw1:p1"}
  - {id: l2, a: "h1:eth0", b: "sw1:p2"}
`;
const load2 = (t) => validate.loadModel(t);
const errs = (t) => load2(t).errors.map((e) => e.message);
const warns = (t) => load2(t).warnings.map((e) => e.message);

test('the catalog: about 60 settings with unique ids of the grammar, each with category, scope, classes, legend and example; the six built-in roles', () => {
  assert.ok(K.SETTINGS.length >= 60, String(K.SETTINGS.length));
  const ids = K.SETTINGS.map((s) => s.id);
  assert.equal(new Set(ids).size, ids.length);
  for (const s of K.SETTINGS) {
    assert.match(s.id, K.SETTING_ID, s.id);
    assert.equal(s.id.split('.')[0], s.category, s.id);
    assert.ok(K.CATEGORIES.some((c) => c.id === s.category) && ['device', 'interface', 'vlan'].includes(s.scope) && s.applies.length && s.meaning && s.example, s.id);
    assert.ok(s.simulated === 'no' || s.simulated === 'yes', s.id);
    if (s.simulated === 'yes' && !s.home) assert.ok(s.sim, `${s.id}: the parameter it feeds`);
  }
  for (const id of ['management.banner_pre_login', 'management.banner_post_login', 'security.directed_broadcast', 'security.proxy_arp', 'security.icmp_redirects', 'security.icmp_unreachables', 'security.gratuitous_arp_send', 'security.gratuitous_arp_accept', 'l2.stp_mode', 'l2.stp_priority']) assert.ok(ids.includes(id), id);
  assert.deepEqual(K.BUILTIN_ROLES.map((r) => r.id), ['admin', 'network-engineer', 'security-admin', 'operator', 'auditor', 'read-only']);
  assert.equal(K.PERMISSIONS.length, 12);
  const role = (id) => K.BUILTIN_ROLES.find((r) => r.id === id).permissions;
  assert.deepEqual([...role('admin')], [...K.PERMISSION_IDS]);
  for (const id of ['auditor', 'read-only']) assert.ok(!role(id).some((p) => p === 'secrets.read' || p.endsWith('.write') || p.endsWith('.manage') || p === 'interfaces.shutdown'), id);
  assert.ok(role('auditor').includes('logs.read'));
  assert.ok(role('operator').includes('exec.operational') && !role('operator').includes('config.write') && !role('operator').includes('secrets.read'));
  // every secret-holding value is of type secret (it-security); an NTP server's `key` is the number of an entry of ntp_keys
  const secretCols = K.SETTINGS.flatMap((s) => (s.type.kind === 'table' ? s.type.columns.filter((c) => /key$|community|secret|password$/.test(c.id) && !(s.id === 'logging.ntp_servers' && c.id === 'key' && c.type === 'number' && c.max === 65535)).map((c) => [s.id, c.type]) : /_key$|secret$|communit/.test(s.id) ? [[s.id, s.type.kind]] : []));
  assert.ok(secretCols.length >= 5);
  for (const [id, t] of secretCols) assert.equal(t, 'secret', id);
});

test('value grammar: types, ranges, steps, secrets as references only, banner character rules, tables and VLAN maps as Maps', () => {
  const ck = (id, v) => K.checkValue(K.catalogSetting(id), v);
  assert.deepEqual(ck('management.ssh', true), { value: true, problems: [] });
  assert.match(ck('management.ssh', 'yes').problems[0].message, /not true or false/);
  assert.equal(ck('l2.stp_priority', 8192).value, 8192);
  assert.match(ck('l2.stp_priority', 1000).problems[0].message, /multiple of 4096/);
  assert.match(ck('l2.stp_priority', 65536).problems[0].message, /out of range/);
  assert.equal(ck('management.enable_secret', 'vault:net/enable').value, 'vault:net/enable');
  assert.equal(ck('management.enable_secret', 'hunter2').value, undefined);
  assert.match(ck('management.enable_secret', 'hunter2').problems[0].message, /secret reference/);
  assert.equal(ck('management.banner_pre_login', 'Line 1\nLine 2').value, 'Line 1\nLine 2');
  assert.match(ck('management.banner_pre_login', 'a\r\nb').problems[0].message, /U\+000D.*LF only/);
  assert.match(ck('management.banner_pre_login', 'a‮b').problems[0].message, /U\+202E/);
  assert.match(ck('management.banner_pre_login', 'x'.repeat(2001)).problems[0].message, /at most 2000/);
  assert.match(ck('management.banner_pre_login', Array(41).fill('a').join('\n')).problems[0].message, /41 lines/);
  assert.equal(ck('system.location', 'Gebäude A').problems[0].severity, 'warning');
  assert.match(ck('system.timezone', 'Mars/Base').problems.length ? 'x' : 'ok', /ok/);
  assert.match(ck('system.timezone', 'UTC+25:00').problems[0].message, /no time zone/);
  assert.deepEqual(ck('management.allowed_networks', ['10.0.0.0/8', '192.168.0.0/16']).value, ['10.0.0.0/8', '192.168.0.0/16']);
  assert.match(ck('management.allowed_networks', ['10.0.0.1']).problems[0].message, /entry 1: .* no network/);
  const row = new Map([['host', '10.0.0.5'], ['protocol', 'tacacs'], ['key', 'vault:net/tacacs']]);
  assert.equal(ck('aaa.servers', [row]).value[0].get('protocol'), 'tacacs');
  assert.match(ck('aaa.servers', [new Map([['host', '10.0.0.5'], ['protocol', 'tacacs'], ['key', 'cisco123']])]).problems[0].message, /row 1: key: must be a secret reference/);
  assert.match(ck('snmp.communities', [new Map([['community', 'public'], ['access', 'read-only']])]).problems[0].message, /secret reference/);
  const vm = ck('l2.stp_vlan_priority', new Map([['10', 4096], ['20-29', 8192]]));
  assert.deepEqual(Array.from(vm.value), [['10', 4096], ['20-29', 8192]]);
  assert.match(ck('l2.stp_vlan_priority', new Map([['10-20', 4096], ['15', 8192]])).problems[0].message, /overlaps/);
  // a __proto__ key is just a key in a Map
  assert.match(ck('l2.stp_vlan_priority', new Map([['__proto__', 4096]])).problems[0].message, /no VLAN/);
  assert.deepEqual(K.parseVlanRange('4095'), null);
});

const PROFILES = `config_profiles:
  - id: hardening
    settings:
      management: {telnet: false, ssh: true, http: false}
      security: {proxy_arp: false, directed_broadcast: false}
      discovery: {cdp: false}
    users:
      - {name: netadmin, role: admin, auth: password, secret: "vault:net/netadmin"}
  - id: branch
    settings:
      management: {telnet: true}
      system: {timezone: Europe/Berlin}
port_profiles:
  - id: user-port
    settings:
      l2: {portfast: true, bpdu_guard: true}
  - id: uplink
    settings:
      l2: {portfast: false}
`;

test('profiles: later wins, the device’s own value over all, port profiles then the port; every value says where it comes from', () => {
  // (the block goes under r1, after its interfaces)
  const text = BASE(`    profiles: [hardening, branch]
    settings:
      management: {http: true}
      security: {proxy_arp: true}
`, PROFILES);
  const r = load2(text);
  assert.deepEqual(r.errors.map((e) => e.message), []);
  const m = r.model;
  const r1 = m.index.devices.get('r1');
  const eff = K.effectiveSettings(m, r1);
  const show = (e) => Array.from(e, ([id, v]) => `${id}=${K.valueText(v.value)} (${K.originText(v.origin)})`);
  assert.deepEqual(show(eff), [
    'system.timezone=Europe/Berlin (from profile branch)',
    'management.ssh=on (from profile hardening)',
    'management.telnet=on (from profile branch)',
    'management.http=on (set on the device)',
  ]);
  const e0 = K.effectiveSettings(m, r1, 'e0');
  assert.deepEqual(show(e0), ['discovery.cdp=off (from profile hardening)', 'security.directed_broadcast=off (from profile hardening)', 'security.proxy_arp=on (set on the device)']);
  assert.deepEqual(K.effectiveUsers(m, r1).map((u) => `${u.user.name}:${u.user.role} ${K.originText(u.origin)}`), ['netadmin:admin from profile hardening']);
  // a profile's setting that doesn't apply to the class is left out (proxy ARP on an L2 switch), never an error
  const sw = m.index.devices.get('sw1');
  sw.profiles = ['hardening'];
  assert.deepEqual(show(K.effectiveSettings(m, sw, 'p1')), ['discovery.cdp=off (from profile hardening)']);
});

test('port profiles on a switch: PortFast from a port profile on an uplink warns; coverage per category', () => {
  const text = BASE('', PROFILES).replace("    interfaces: [{id: p1, vlans: 1}, {id: p2, vlans: 1}]", "    profiles: [hardening]\n    interfaces: [{id: p1, vlans: 1, profiles: [user-port]}, {id: p2, vlans: 1, profiles: [user-port]}]");
  const r = load2(text);
  assert.deepEqual(r.errors.map((e) => e.message), []);
  assert.ok(r.warnings.some((w) => /sw1:p1 has PortFast \(port profile user-port\) but is cabled to the router r1: an uplink is no edge port/.test(w.message)), JSON.stringify(r.warnings.map((w) => w.message)));
  assert.ok(!r.warnings.some((w) => /sw1:p2 has PortFast/.test(w.message)));
  const cov = K.coverage(r.model, r.model.index.devices.get('sw1'));
  const l2 = cov.find((x) => x.category === 'l2');
  assert.equal(l2.state, 'partly');
  assert.ok(l2.missing.includes('l2.stp_mode') && !l2.missing.includes('l2.portfast'));
  assert.equal(cov.find((x) => x.category === 'security'), undefined, 'Layer 3 security does not apply to an L2 switch');
  assert.equal(cov.find((x) => x.category === 'snmp').state, 'none');
});

test('validation: unknown categories and settings, scope, class, home keys, secrets, roles and users, x-<vendor>, flat profiles', () => {
  const at = (block) => errs(BASE(block, PROFILES));
  assert.ok(at('    settings: {managment: {ssh: true}}\n').some((m) => /unknown settings category "managment".*management/.test(m)));
  assert.ok(at('    settings: {management: {sssh: true}}\n').some((m) => /unknown setting "management.sssh".*ssh/.test(m)));
  assert.ok(at('    settings: {l2: {stp_mode: rstp}}\n').some((m) => /l2.stp_mode does not apply to router r1/.test(m)));
  assert.ok(at('    settings: {system: {hostname: r1}}\n').some((m) => /system.hostname is written as the device’s own "hostname" key/.test(m)));
  assert.ok(at('    settings: {management: {enable_secret: hunter2}}\n').some((m) => /enable_secret must be a secret reference/.test(m)));
  assert.ok(at('    users: [{name: bob, role: wizard, secret: "vault:x"}]\n').some((m) => /"wizard" is no role/.test(m)));
  assert.ok(at('    users: [{name: bob, role: admin, secret: "P@ssw0rd"}]\n').some((m) => /must be a secret reference/.test(m)));
  assert.ok(at('    profiles: [nope]\n').some((m) => /"nope" is no device profile/.test(m)));
  assert.ok(at('    settings: {management: {ssh: true}}\n').length === 0);
  // a server holds no settings
  assert.ok(errs(BASE('', PROFILES).replace('{id: h1, type: server, interfaces: [{id: eth0, ip: 10.0.0.10/24}]}', '{id: h1, type: server, profiles: [hardening], interfaces: [{id: eth0, ip: 10.0.0.10/24}]}')).some((m) => /h1 is no managed network device/.test(m)));
  // an interface holds interface settings only
  assert.ok(errs(BASE('', PROFILES, ', settings: {management: {ssh: true}}')).some((m) => /management.ssh is a device setting/.test(m)));
  assert.deepEqual(errs(BASE('', PROFILES, ', settings: {security: {urpf: strict}}, x-cisco-ios: {"ip verify": "unicast source reachable-via rx"}')), []);
  // x-<vendor> on the device, kept as written
  const r = load2(BASE('    x-junos: {"system services": "netconf ssh"}\n', PROFILES));
  assert.deepEqual(r.errors.map((e) => e.message), []);
  assert.equal(r.model.index.devices.get('r1').vendor.get('x-junos').get('system services'), 'netconf ssh');
  // a profile never lists profiles
  assert.ok(errs(BASE('', PROFILES.replace('  - id: branch\n', '  - id: branch\n    profiles: [hardening]\n'))).some((m) => /unknown key "profiles" \(profiles are a flat list/.test(m)));
  // a port profile holds interface settings only
  assert.ok(errs(BASE('', PROFILES.replace('      l2: {portfast: false}', '      l2: {stp_mode: rstp}'))).some((m) => /l2.stp_mode is a device setting: the port profile uplink holds interface settings only/.test(m)));
});

test('firewalls hold the management, AAA, logging, SNMP, crypto and Layer 3 security settings, never Layer 2 or routing; the hardening cross-checks', () => {
  const fw = (settings) => `netatlas: 1
title: fw
devices:
  - id: fw1
    type: firewall
    interfaces: [{id: inside, ip: 10.0.0.1/24}, {id: outside, ip: 192.0.2.1/24}]
    settings: ${settings}
`;
  assert.deepEqual(errs(fw('{management: {ssh: true, telnet: false}, crypto: {tls_min_version: "1.2"}, security: {ip_options: drop}}')), []);
  assert.ok(errs(fw('{l2: {stp_mode: rstp}}')).some((m) => /l2.stp_mode does not apply to firewall fw1/.test(m)));
  assert.ok(errs(fw('{l3: {ip_routing: true}}')).some((m) => /l3.ip_routing does not apply to firewall fw1/.test(m)));
  assert.equal(K.settingsClass({ type: 'firewall', mode: 'transparent' }), 'firewall');
  const w = warns(fw(`{logging: {syslog_servers: [10.0.0.5], ntp_servers: [10.0.0.6, 10.0.0.7]}, snmp: {v3_users: [{name: mon, auth: sha-256, auth_key: "vault:x"}], communities: [{community: "vault:y", access: read-write}]}, aaa: {servers: [{host: 10.0.0.9, protocol: radius, key: "vault:z"}], authentication_order: [local, radius]}}`));
  assert.ok(w.some((m) => /fw1 has one syslog server/.test(m)), JSON.stringify(w));
  assert.ok(!w.some((m) => /one NTP server/.test(m)));
  assert.ok(w.some((m) => /SNMPv3 user mon has no privacy/.test(m)));
  assert.ok(w.some((m) => /read-write SNMPv2c community/.test(m)));
  assert.ok(w.some((m) => /puts local before the AAA servers/.test(m)));
  assert.ok(errs(fw('{logging: {source_interface: lo0}}')).some((m) => /"lo0" is no interface of fw1/.test(m)));
});

test('roles: custom roles from a base with permissions added and removed and vendor hints; users need a manager; SSH without a way in warns', () => {
  const top = PROFILES + `roles:
  - id: noc
    base: operator
    add: [logs.manage]
    remove: [interfaces.shutdown]
    vendor_hints: {cisco-ios: "privilege 10"}
`;
  const r = load2(BASE('    users: [{name: alice, role: noc, secret: "vault:net/alice"}]\n', top));
  assert.deepEqual(r.errors.map((e) => e.message), []);
  const noc = K.roleOf('noc', r.model.roles);
  assert.deepEqual([...noc.permissions], ['status.read', 'config.read', 'exec.operational', 'logs.read', 'logs.manage']);
  assert.equal(noc.hints.get('cisco-ios'), 'privilege 10');
  assert.equal(noc.hints.get('junos'), 'class operator');
  assert.ok(errs(BASE('', top.replace('add: [logs.manage]', 'add: [logs.mange]'))).some((m) => /"logs.mange" is no permission/.test(m)));
  assert.ok(errs(BASE('', top.replace('id: noc', 'id: admin'))).some((m) => /"admin" is a built-in role/.test(m)));
  // only a noc user: nobody may manage users (r1 lists no profile with the admin)
  assert.ok(r.warnings.some((w) => /r1 has local users but none may manage users/.test(w.message)));
  assert.ok(warns(BASE('    settings: {management: {ssh: true}}\n', PROFILES)).some((m) => /r1 accepts SSH but has no local user and no AAA server/.test(m)));
});

test('custom settings: defined in the model, written under custom:, resolved like the catalog’s', () => {
  const top = `custom_settings:
  - {id: fan_mode, label: Fan mode, type: enum, values: [quiet, normal, max], applies: [router]}
  - {id: poe_budget, label: PoE budget, type: number, min: 0, max: 2000, scope: device}
`;
  const r = load2(BASE('    settings: {custom: {fan_mode: quiet}}\n', top));
  assert.deepEqual(r.errors.map((e) => e.message), []);
  assert.equal(K.effectiveSettings(r.model, r.model.index.devices.get('r1')).get('custom.fan_mode').value, 'quiet');
  assert.ok(errs(BASE('    settings: {custom: {fan_mode: loud}}\n', top)).some((m) => /"loud" is not one of quiet, normal, max/.test(m)));
  assert.ok(errs(BASE('    settings: {custom: {fan_speed: 3}}\n', top)).some((m) => /unknown setting "custom.fan_speed" \(define it under custom_settings\)/.test(m)));
});

test('caps: profiles per model and per device, settings per object, passthrough values (errors, not slowness)', () => {
  const many = 'config_profiles:\n' + Array.from({ length: 65 }, (_, i) => `  - {id: p${i}}\n`).join('');
  assert.ok(errs(BASE('', many)).some((m) => /too many profiles: at most 64/.test(m)));
  const long = BASE(`    x-eos: {k: "${'a'.repeat(4001)}"}\n`, '');
  assert.ok(errs(long).some((m) => /at most 4000/.test(m)));
  const t0 = Date.now();
  const big = 'config_profiles:\n' + Array.from({ length: 64 }, (_, i) => `  - {id: p${i}, settings: {management: {ssh: true, telnet: false, http: false, https: true}, security: {proxy_arp: false}}}\n`).join('');
  const r = load2(BASE(`    profiles: [${Array.from({ length: 32 }, (_, i) => 'p' + i).join(', ')}]\n`, big));
  assert.deepEqual(r.errors.map((e) => e.message), []);
  for (let k = 0; k < 200; k++) K.effectiveSettings(r.model, r.model.index.devices.get('r1'), 'e0');
  assert.ok(Date.now() - t0 < 3000);
});

const ED = load('editor/document.js');
const docOf = (t) => ED.ModelDoc.fromText(t, 'x.yaml', 'file').doc;

test('ModelDoc: set and reset a setting on a device, a port and a profile, each one undo step; the YAML reads back the same values', () => {
  const d = docOf(BASE('', PROFILES));
  assert.equal(d.setSetting({ device: 'r1' }, 'management.ssh', true), true);
  assert.equal(d.setSetting({ device: 'r1' }, 'management.banner_pre_login', 'Authorized access only.\nAll access is logged.'), true);
  assert.equal(d.setSetting({ device: 'r1', iface: 'e0' }, 'security.urpf', 'strict'), true);
  assert.equal(d.setSetting({ profile: 'port', id: 'uplink' }, 'l2.root_guard', true), true);
  assert.equal(d.setSetting({ device: 'sw1' }, 'l2.stp_vlan_priority', new Map([['10', 4096]])), true);
  assert.equal(d.setSetting({ device: 'r1' }, 'aaa.servers', [new Map([['host', '10.0.0.5'], ['protocol', 'tacacs'], ['key', 'vault:net/tacacs']])]), true);
  assert.deepEqual(d.errors.map((e) => e.message), []);
  const m = d.result.model;
  const r1 = m.index.devices.get('r1');
  assert.equal(r1.settings.get('management.banner_pre_login'), 'Authorized access only.\nAll access is logged.');
  assert.equal(r1.settings.get('aaa.servers')[0].get('key'), 'vault:net/tacacs');
  assert.equal(r1.interfaces[0].settings.get('security.urpf'), 'strict');
  assert.equal(m.portProfiles.find((p) => p.id === 'uplink').settings.get('l2.root_guard'), true);
  assert.equal(m.index.devices.get('sw1').settings.get('l2.stp_vlan_priority').get('10'), 4096);
  const text = d.exportText();
  assert.match(text, /settings:\n {6}management:\n {8}banner_pre_login: \|-\n {10}Authorized access only\.\n {10}All access is logged\.\n {8}ssh: true\n/);
  // reset: the empty maps go
  const before = d.exportText();
  d.setSetting({ device: 'r1', iface: 'e0' }, 'security.urpf', undefined);
  assert.ok(!/urpf/.test(d.exportText()));
  assert.ok(!/\{id: e0, ip: 10\.0\.0\.1\/24, settings/.test(d.exportText()));
  d.undo();
  assert.equal(d.exportText(), before);
});

test('ModelDoc: profiles added, duplicated, renamed (references follow) and deleted (references go); Apply profile with its preview, one step', () => {
  const d = docOf(BASE('    profiles: [hardening]\n', PROFILES));
  const id = d.addProfile('config', 'Core router');
  assert.equal(id, 'core-router');
  const dup = d.duplicateProfile('config', 'hardening');
  assert.equal(dup, 'hardening-copy');
  assert.ok(d.result.model.configProfiles.find((p) => p.id === 'hardening-copy').settings.get('management.ssh'));
  assert.equal(d.renameProfile('config', 'hardening', 'base'), true);
  assert.deepEqual(d.result.model.index.devices.get('r1').profiles, ['base']);
  // the preview: what branch would change on r1 (telnet on, a time zone), and that sw1 lists nothing yet
  const pv = d.applyProfilePreview('config', 'branch', ['r1', 'sw1']);
  assert.deepEqual(pv[0].changes.map((c) => c.id + ':' + (c.from ? K.valueText(c.from.value) : '-') + '>' + K.valueText(c.to.value)), ['system.timezone:->Europe/Berlin', 'management.telnet:off>on']);
  assert.equal(d.applyProfile('config', 'branch', ['r1', 'sw1']), 2);
  assert.deepEqual(d.result.model.index.devices.get('r1').profiles, ['base', 'branch']);
  assert.equal(d.applyProfilePreview('config', 'branch', ['r1'])[0].already, true);
  // a port profile to ports
  assert.equal(d.applyProfile('port', 'user-port', ['sw1:p2']), 1);
  assert.deepEqual(d.result.model.index.devices.get('sw1').interfaces[1].profiles, ['user-port']);
  // delete: the references go with it, in one step
  assert.deepEqual(d.removeProfile('config', 'branch'), ['r1', 'sw1']);
  assert.deepEqual(d.result.model.index.devices.get('r1').profiles, ['base']);
  assert.equal(d.result.model.index.devices.get('sw1').profiles, undefined);
  assert.deepEqual(d.errors.map((e) => e.message), []);
  d.undo();
  assert.deepEqual(d.result.model.index.devices.get('sw1').profiles, ['branch']);
});

test('ModelDoc: users and custom roles; a built-in role id is refused', () => {
  const d = docOf(BASE('', PROFILES));
  assert.equal(d.setRole('noc', { id: 'noc', base: 'operator', add: ['logs.manage'], remove: [], hints: new Map([['cisco-ios', 'privilege 10']]) }), true);
  assert.equal(d.setRole('admin', { id: 'admin', add: [], remove: [], hints: new Map() }), false);
  assert.equal(d.setUser({ device: 'r1' }, 'alice', { name: 'alice', role: 'noc', auth: 'password', secret: 'vault:net/alice' }), true);
  assert.equal(d.setUser({ profile: 'config', id: 'branch' }, 'admin2', { name: 'admin2', role: 'admin', auth: 'ssh-key', secret: 'vault:net/admin2-key' }), true);
  assert.deepEqual(d.errors.map((e) => e.message), []);
  assert.deepEqual(d.result.model.index.devices.get('r1').users, [{ name: 'alice', role: 'noc', auth: 'password', secret: 'vault:net/alice' }]);
  d.setUser({ device: 'r1' }, 'alice', null);
  assert.ok(!/alice/.test(d.exportText()));
  d.setRole('noc', null);
  assert.ok(!/^roles:/m.test(d.exportText()));
});

const DC = load('analysis/device-config.js');
const DW = load('editor/device-config-yaml.js');

test('device export: effective settings by category, per interface, users with references, the roles they use, passthrough, not_stated; origins as comments; deterministic', () => {
  const top = PROFILES + `roles:
  - {id: noc, base: operator, add: [logs.manage], vendor_hints: {cisco-ios: "privilege 10"}}
`;
  const text = BASE(`    profiles: [hardening]
    settings:
      management: {http: true}
    users: [{name: alice, role: noc, secret: "vault:net/alice"}]
    x-cisco-ios: {"ip ssh version": "2"}
`, top, ', profiles: [], settings: {security: {urpf: strict}}, x-cisco-ios: {"ip verify": "unicast source reachable-via rx"}'.replace('profiles: [], ', ''));
  const r = load2(text);
  assert.deepEqual(r.errors.map((e) => e.message), []);
  const res = DC.buildDeviceConfig(r.model, 'r1', { origins: true });
  assert.deepEqual(res.blockers, []);
  const c = DC.dcPlain(res.config);
  assert.deepEqual(c.settings, { management: { ssh: true, telnet: false, http: true } });
  const e0 = c.interfaces.find((i) => i.id === 'e0');
  assert.deepEqual(e0.settings, { discovery: { cdp: false }, security: { directed_broadcast: false, proxy_arp: false, urpf: 'strict' } });
  assert.deepEqual(e0.passthrough, { 'x-cisco-ios': { 'ip verify': 'unicast source reachable-via rx' } });
  assert.deepEqual(c.users, [{ name: 'alice', role: 'noc', auth: 'password', secret: 'vault:net/alice' }, { name: 'netadmin', role: 'admin', auth: 'password', secret: 'vault:net/netadmin' }]);
  assert.deepEqual(c.roles.map((x) => x.id), ['admin', 'noc']);
  assert.deepEqual(c.roles[1], { id: 'noc', builtin: false, permissions: ['status.read', 'config.read', 'interfaces.shutdown', 'exec.operational', 'logs.read', 'logs.manage'], vendor_hints: { 'cisco-ios': 'privilege 10', junos: 'class operator' } });
  assert.deepEqual(c.passthrough, { 'x-cisco-ios': { 'ip ssh version': '2' } });
  assert.ok(c.not_stated.system.includes('timezone') && !c.not_stated.management.includes('http'));
  const y = DW.deviceConfigYaml(res.config);
  assert.match(y, /\n {4}ssh: true # from profile hardening\n {4}telnet: false # from profile hardening\n {4}http: true # set on the device\n/);
  assert.match(y, /x-cisco-ios: # not validated: written as the model has it\n/);
  // without origins: no comments; the same model gives the same bytes
  const plainY = DW.deviceConfigYaml(DC.buildDeviceConfig(r.model, 'r1').config);
  assert.ok(!/# from profile/.test(plainY));
  assert.equal(plainY, DW.deviceConfigYaml(DC.buildDeviceConfig(load2(text).model, 'r1').config));
  // a literal secret never reaches the export (it is an error and not kept)
  const lit = load2(text.replace('"vault:net/alice"', 'S3cret!'));
  assert.ok(lit.errors.some((e) => /must be a secret reference/.test(e.message)));
  assert.ok(!/S3cret/.test(JSON.stringify(DC.dcPlain(DC.buildDeviceConfig(lit.model, 'r1').config || { entries: [] }))));
});

test('docs/FORMAT.md holds the catalog table exactly as the catalog writes it', async () => {
  const { readFileSync } = await import('node:fs');
  const doc = readFileSync(new URL('../docs/FORMAT.md', import.meta.url), 'utf8');
  const t = K.settingsTableMarkdown();
  assert.equal(t.split('\n').length, K.SETTINGS.length + 2);
  assert.ok(doc.includes(t), 'regenerate the table in FORMAT.md "Device settings" from settingsTableMarkdown()');
});

test('features and details: every requirement names a toggle or an enum value that exists, applies where its detail does, and ends (no cycles)', () => {
  const byId = new Map(K.SETTINGS.map((s) => [s.id, s]));
  let n = 0;
  for (const s of K.SETTINGS) {
    if (s.off !== undefined) assert.ok(s.type.kind === 'enum' ? s.type.values.includes(s.off) : s.type.kind === 'number' && s.type.min <= s.off, s.id + ': its off value is one of its values');
    if (s.secureOff) assert.equal(s.type.kind, 'bool', s.id);
    if (s.implied) assert.ok(byId.get(s.implied) && K.detailsOf(s.id).some((d) => d.id === s.implied), s.id + ': implied by one of its own details');
    if (!s.requires) continue;
    n++;
    for (const id of s.requires.ids) {
      const g = byId.get(id);
      assert.ok(g, `${s.id} requires ${id}`);
      if (s.requires.is) assert.ok(g.type.kind === 'enum' && s.requires.is.every((v) => g.type.values.includes(v)), s.id);
      else assert.ok(K.isToggle(g), `${s.id}: ${id} is a toggle`);
      // a detail may apply to a class its gate doesn't (ECMP on a firewall): then nothing gates it there
      if (g.scope === 'interface') assert.equal(s.scope, 'interface', s.id + ': a device setting is not gated by a port');
    }
    let at = s;
    for (let k = 0; at && at.requires; k++) {
      assert.ok(k < 4, s.id + ': the chain ends');
      at = byId.get(at.requires.ids[0]);
    }
  }
  assert.ok(n >= 40, `${n} details`);
  assert.ok(K.SETTINGS.every((s) => K.GROUPS.some((g) => g.id === K.settingGroup(s))), 'every setting is in a group');
});

test('a feature: on, off and not stated are three states; a list implies its feature; a side detail does not', () => {
  const look = (o) => (id) => o[id];
  const st = (id, o) => K.toggleState(K.catalogSetting(id), look(o));
  assert.deepEqual(st('management.telnet', {}), { state: 'none', implied: false });
  assert.deepEqual(st('management.telnet', { 'management.telnet': false }), { state: 'off', implied: false });
  assert.deepEqual(st('users.lockout_attempts', { 'users.lockout_attempts': 0 }), { state: 'off', implied: false });
  assert.deepEqual(st('l2.stp_mode', { 'l2.stp_mode': 'rstp' }), { state: 'on', implied: false });
  assert.deepEqual(st('logging.ntp', { 'logging.ntp_servers': ['10.0.0.1'] }), { state: 'on', implied: true });
  assert.deepEqual(st('logging.ntp', { 'logging.ntp_servers': ['10.0.0.1'], 'logging.ntp': false }), { state: 'off', implied: false }, 'stated off wins over the list');
  assert.deepEqual(st('l2.dhcp_snooping', { 'l2.dhcp_snooping_trusted': false }), { state: 'none', implied: false }, 'a trust flag implies nothing');
});

test('a detail is ruled out only by a gate that is written off, never by one nobody stated; chains and several gates are followed', () => {
  const look = (o) => (id) => o[id];
  const out = (id, o, cls = 'l2switch') => K.ruledOut(K.catalogSetting(id), look(o), cls);
  const holds = (id, o, cls = 'l2switch') => K.requirementHolds(K.catalogSetting(id), look(o), cls);
  assert.equal(out('management.ssh_version', {}), false);
  assert.equal(holds('management.ssh_version', {}), false);
  assert.equal(out('management.ssh_version', { 'management.ssh': false }), true);
  // SNMP off rules out the v3 users through the version
  assert.equal(out('snmp.v3_users', { 'snmp.enabled': false, 'snmp.version': 'v3' }), true);
  assert.equal(out('snmp.v3_users', { 'snmp.version': 'v2c' }), true, 'another version');
  assert.equal(out('snmp.v3_users', {}), false);
  assert.equal(holds('snmp.v3_users', { 'snmp.enabled': true, 'snmp.version': 'v2c-v3' }), true);
  // the remote sessions: any of four
  assert.equal(holds('management.vty_timeout', { 'management.telnet': true, 'management.ssh': false }), true);
  assert.equal(out('management.vty_timeout', { 'management.telnet': false, 'management.ssh': false, 'management.http': false }), false, 'HTTPS is not stated');
  assert.equal(out('management.vty_timeout', { 'management.telnet': false, 'management.ssh': false, 'management.http': false, 'management.https': false }), true);
  // a gate of another class gates nothing
  assert.equal(holds('l3.ecmp_max_paths', {}, 'firewall'), true);
  assert.equal(holds('l3.ecmp_max_paths', {}, 'router'), false);
});

test('the defaults of every port: the interface settings of the profiles and the device, without a port’s own; coverage leaves out what an off feature rules out', () => {
  const yaml = `netatlas: 1
config_profiles:
  - {id: h, settings: {discovery: {cdp: false}, management: {ssh_version: "2"}}}
devices:
  - id: sw
    type: switch
    profiles: [h]
    settings: {l2: {trunk_negotiation: false}, management: {ssh: false}, logging: {ntp_servers: [10.0.0.1, 10.0.0.2]}}
    interfaces:
      - {id: p1, vlans: 10, settings: {discovery: {cdp: true}}}
`;
  const r = validate.loadModel(yaml);
  assert.deepEqual(r.errors, []);
  const d = r.model.devices[0];
  const pd = K.portDefaults(r.model, d);
  assert.deepEqual(Array.from(pd, ([id, e]) => [id, e.value, e.origin.kind]), [['discovery.cdp', false, 'profile'], ['l2.trunk_negotiation', false, 'device']]);
  assert.equal(K.effectiveSettings(r.model, d).has('discovery.cdp'), false, 'the device’s own map is as before');
  assert.equal(K.lookupFor(r.model, d, 'p1')('discovery.cdp'), true, 'the port’s own value first');
  const cov = K.coverage(r.model, d);
  const missing = cov.flatMap((c) => c.missing);
  assert.ok(!missing.includes('management.ssh_timeout'), 'SSH is off: its details are not applicable');
  assert.ok(missing.includes('crypto.tls_min_version'), 'HTTPS is not stated: its detail stays open');
  assert.ok(!missing.includes('logging.ntp'), 'the server list says NTP is on');
  assert.ok(missing.includes('logging.syslog'));
});
