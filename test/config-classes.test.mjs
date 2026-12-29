// The Configuration of the other managed network devices (model/capabilities.ts settingsClass appliance_l3 and
// appliance, settingsPorts): which settings each type holds, on which ports, what the export writes, and that the
// simulation reads a VPN gateway's Layer 3 settings as a firewall's.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { load, validate } from './helpers.mjs';

const K = load('model/settings-catalog.js');
const DC = load('analysis/device-config.js');
const P = load('analysis/settings-params.js');
const CH = load('analysis/checks-settings.js');

const SEP = 'services: {separation: {implementation: filtering_router, domains: [{name: a, interfaces: [e0]}, {name: b, interfaces: [e1]}], directions: [{from: a, to: b}]}}';
/** each new type: the keys it needs, the interface its management uses, and its class */
const TYPES = {
  vpn_gateway: ['services: {vpn: {operation: remote_access, technology: ipsec, listener: e0, pool: 10.250.0.0/24, protected: [10.0.1.0/24]}}', 'e0', 'appliance_l3'],
  load_balancer: ['', 'e0', 'appliance_l3'],
  ap: ['services: {wireless: {networks: [{id: w, ssid: W, untagged: true, radio: e1, security: open}]}}', 'e0', 'appliance'],
  proxy: ['services: {proxy: {mode: forward, listener: 3128}}', 'e0', 'appliance'],
  wireless_controller: ['', 'e0', 'appliance'],
  ids_ips: ['mode: inline\n    port_pairs: [{a: e0, b: e1}]\n    management: [mgmt0]', 'mgmt0', 'appliance'],
  security_gateway: [SEP + '\n    management: [mgmt0]', 'mgmt0', 'appliance'],
};
const PROFILE = 'config_profiles:\n  - {id: hard, settings: {management: {telnet: false}, discovery: {lldp: false, cdp: false}, security: {proxy_arp: false}, l2: {stp_mode: rstp}}}\nport_profiles:\n  - {id: quiet, settings: {discovery: {lldp: false}}}\n';
const file = (type, { dev = '', e0 = '', mgmt = '', top = '', keys } = {}) => {
  const addr = type === 'ids_ips' || type === 'ap' ? ['', ''] : [', ip: 10.0.0.1/24', ', ip: 10.0.1.1/24'];
  const k = keys === undefined ? TYPES[type][0] : keys;
  return `netatlas: 1
title: t
${top}devices:
  - id: d1
    type: ${type}
${k ? '    ' + k + '\n' : ''}${dev ? '    ' + dev + '\n' : ''}    interfaces:
      - {id: e0${addr[0]}${e0}}
      - {id: e1${addr[1]}}
      - {id: mgmt0${type === 'ap' ? '' : ', ip: 10.0.99.2/24'}${mgmt}}
`;
};
const read = (t) => validate.loadModel(t);
const errs = (t) => read(t).errors.map((e) => e.message);
const warns = (t) => read(t).warnings.map((e) => e.message);
const conf = (t) => {
  const r = read(t);
  assert.deepEqual(r.errors.map((e) => e.message), []);
  const c = DC.buildDeviceConfig(r.model, 'd1');
  assert.ok(c.config, JSON.stringify(c.blockers));
  return DC.dcPlain(c.config);
};

test('each new type holds the management set, profiles and users; only a VPN gateway and a load balancer the Layer 3 set; none Layer 2 or routing', () => {
  for (const [type, [, mgmt, cls]] of Object.entries(TYPES)) {
    const at = (s) => errs(file(type, { dev: `settings: ${s}`, top: PROFILE }));
    assert.equal(K.settingsClass({ type }), cls, type);
    assert.deepEqual(errs(file(type)), [], type);
    assert.deepEqual(errs(file(type, { top: PROFILE, dev: `profiles: [hard]\n    users: [{name: ops, role: admin, secret: "vault:ops"}]\n    settings: {management: {ssh: true, interface: ${mgmt}}, logging: {syslog_servers: [10.0.99.5, 10.0.99.6]}, snmp: {version: v3}, crypto: {tls_min_version: "1.2"}, discovery: {lldp: true}}` })), [], type);
    const l3 = at('{security: {ip_options: drop, proxy_arp: false}, l3: {ecmp_max_paths: 2}}');
    if (cls === 'appliance_l3') assert.deepEqual(l3, [], type);
    else assert.equal(l3.filter((m) => /does not apply to .* d1 \(it applies to/.test(m)).length, 3, `${type}: ${l3}`);
    assert.ok(at('{l2: {stp_mode: rstp}}').some((m) => /l2.stp_mode does not apply/.test(m)), type);
    assert.ok(at('{l3: {ip_routing: true}}').some((m) => /l3.ip_routing does not apply/.test(m)), type);
  }
  assert.ok(errs(file('vpn_gateway', { dev: 'settings: {l2: {stp_mode: rstp}}' })).some((m) => /does not apply to VPN gateway d1/.test(m)));
  // the firewall and a VPN gateway hold exactly the same settings, so a type change keeps valid hardening valid
  const ids = (c) => K.applicable(c).map((s) => s.id);
  assert.deepEqual(ids('appliance_l3'), ids('firewall'));
  assert.ok(ids('appliance').length > 50 && ids('appliance').every((id) => K.SETTINGS_CLASSES.every((c) => ids(c).includes(id))));
  for (const type of ['server', 'vm', 'container', 'storage', 'endpoint', 'cloud', 'system', 'controller']) assert.equal(K.settingsClass({ type }), null, type);
});

test('an IDS/IPS and a Security gateway hold port settings on their management interfaces only; the other new types on every port', () => {
  for (const type of Object.keys(TYPES)) {
    for (const block of [', settings: {discovery: {lldp: true}}', ', profiles: [quiet]']) {
      const data = errs(file(type, { top: PROFILE, e0: block }));
      if (type === 'ids_ips' || type === 'security_gateway') assert.ok(data.length === 1 && /d1:e0 is not a management interface of d1/.test(data[0]), `${type}: ${data}`);
      else assert.deepEqual(data, [], type);
      assert.deepEqual(errs(file(type, { top: PROFILE, mgmt: block })), [], type);
    }
  }
  const w = (type, i) => warns(file(type, { dev: `settings: {management: {interface: ${i}}, logging: {source_interface: ${i}}}` })).filter((m) => /is not a management interface/.test(m)).length;
  for (const type of ['ids_ips', 'security_gateway']) assert.deepEqual([w(type, 'e0'), w(type, 'mgmt0')], [2, 0], type);
  assert.equal(w('vpn_gateway', 'e0'), 0);
});

test('the export: settings and not_stated of the new types; LLDP of the device or a profile never reaches a data or domain port', () => {
  for (const [type, [, , cls]] of Object.entries(TYPES)) {
    const c = conf(file(type, { top: PROFILE, dev: 'profiles: [hard]\n    settings: {discovery: {lldp: true}}' }));
    assert.equal(c.settings.management.telnet, false, type);
    assert.equal(c.settings.l2, undefined, type);
    assert.ok(c.not_stated.management.includes('ssh'), type);
    assert.equal('security' in c.not_stated, cls === 'appliance_l3', type);
    const with_ = c.interfaces.filter((i) => i.settings).map((i) => i.id).sort();
    assert.deepEqual(with_, type === 'ids_ips' || type === 'security_gateway' ? ['mgmt0'] : ['e0', 'e1', 'mgmt0'], type);
    const m = c.interfaces.find((i) => i.id === 'mgmt0').settings;
    assert.deepEqual(m.discovery, { lldp: true, cdp: false }, type);
    assert.deepEqual(m.security, cls === 'appliance_l3' ? { proxy_arp: false } : undefined, type);
    assert.ok(!('discovery' in c.not_stated), type);
  }
  // no management interface: no port to state LLDP for, so it is not missing
  const bare = conf(file('ids_ips', { keys: 'mode: inline\n    port_pairs: [{a: e0, b: e1}]', dev: 'settings: {management: {ssh: true}}' }));
  assert.ok(bare.not_stated.management && !('discovery' in bare.not_stated));
});

test('a custom setting without applies reaches the new types; with applies only the named classes', () => {
  const top = 'custom_settings:\n  - {id: any, type: bool}\n  - {id: rt, type: bool, applies: [router]}\n  - {id: app, type: bool, applies: [appliance, appliance_l3]}\n';
  for (const type of Object.keys(TYPES)) {
    assert.deepEqual(errs(file(type, { top, dev: 'settings: {custom: {any: true, app: true}}' })), [], type);
    assert.ok(errs(file(type, { top, dev: 'settings: {custom: {rt: true}}' })).some((m) => /custom.rt does not apply/.test(m)), type);
  }
});

test('PortFast towards an access point or an appliance is no uplink; towards a switch or a firewall it is', () => {
  const t = (type) => `netatlas: 1
title: t
devices:
  - {id: sw, type: switch, interfaces: [{id: p1, vlans: 10, settings: {l2: {portfast: true}}}]}
  - id: d1
    type: ${type}
${TYPES[type] && TYPES[type][0] ? '    ' + TYPES[type][0] + '\n' : ''}    interfaces: [{id: e0}, {id: e1}, {id: mgmt0}]
links:
  - {id: l1, a: "sw:p1", b: "d1:mgmt0"}
`;
  const up = (type) => warns(t(type)).filter((m) => /an uplink is no edge port/.test(m));
  for (const type of Object.keys(TYPES)) assert.deepEqual(up(type), [], type);
  assert.match(up('firewall')[0], /cabled to the firewall d1/);
  assert.match(up('switch')[0], /cabled to the Layer 2 switch d1/);
});

test('the checks and the simulation read the new types: secure-off once per device, a VPN gateway’s proxy ARP as a parameter', () => {
  const run = (id, text) => { const r = read(text); assert.deepEqual(r.errors, []); const out = []; CH.SETTINGS_CHECKS.find((c) => c.id === id).run(r.model, (f) => out.push(f.message)); return out; };
  const off = run('secure-off-not-stated', file('security_gateway', { dev: 'settings: {management: {telnet: false, http: false}}', mgmt: ', settings: {discovery: {cdp: false}}' }));
  assert.deepEqual(off, [], 'CDP is stated on the only port that may hold it');
  assert.match(run('secure-off-not-stated', file('vpn_gateway', { dev: 'settings: {management: {telnet: false}}' }))[0], /HTTP, CDP, .*Proxy ARP/);
  const cfg = P.configuredParams(read(file('vpn_gateway', { dev: 'settings: {security: {proxy_arp: true}, l3: {ecmp_max_paths: 2}}' })).model);
  assert.equal(cfg.get('iface:d1:e0').get('proxy-arp').value, 'on');
  assert.equal(cfg.get('dev:d1').get('ecmp-max').value, 2);
});

test('a firewall changed to a VPN gateway or a load balancer keeps its Layer 3 hardening: no error, nothing left over, one undo', () => {
  const { ModelDoc } = load('editor/document.js');
  const text = `netatlas: 1
title: t
devices:
  - id: d1
    type: firewall
    settings: {management: {telnet: false}, security: {ip_options: drop, proxy_arp: false}, l3: {ecmp_max_paths: 2}}
    interfaces:
      - {id: e0, ip: 10.0.0.1/24, settings: {security: {urpf: strict}}}
`;
  for (const type of ['vpn_gateway', 'load_balancer']) {
    const doc = ModelDoc.fromText(text, 't.yaml', 'file').doc;
    doc.applyDeviceModel(0, 'type', type);
    assert.deepEqual(doc.result.errors.filter((e) => /settings|apply|managed/.test(e.message)).map((e) => e.message), [], type);
    assert.deepEqual(doc.leftovers(0).filter((x) => /settings|profiles|users/.test(x.id)), [], type);
    assert.equal(K.settingsClass({ type }), 'appliance_l3');
    doc.undo();
    assert.equal(doc.exportText(), text, type);
  }
});
