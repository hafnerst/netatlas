// The device configuration export (analysis/device-config.ts, editor/device-config-yaml.ts, docs/DEVICE-CONFIG.md):
// explicit values only, deterministic, exclusions, blockers, and the new keys hostname and admin_state.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { load, model, errorsOf, yaml, validate, example, publicExampleNames } from './helpers.mjs';

const DC = load('analysis/device-config.js');
const RF = load('analysis/device-config-rulesets.js');
const W = load('editor/device-config-yaml.js');

const NET = `netatlas: 1
title: t
devices:
  - id: r1
    label: Core router
    description: the core
    hostname: r1.lab
    type: router
    router_id: lo0
    protocols: {ospf: {process: 1}}
    attrs: {serial: SN123}
    interfaces:
      - {id: Gi0/10, ip: 10.0.1.1/24}
      - {id: Gi0/0, ip: 10.0.0.1/30, admin_state: up, mtu: 1500, vrf: RED, label: uplink, mac: "00:11:22:33:44:55"}
      - {id: Gi0/2, ip: 10.0.2.1/24, admin_state: down}
    logical_interfaces:
      - {id: lo0, type: loopback, ip: 10.255.0.1/32}
    routes:
      - {prefix: 10.9.0.0/16, via: 10.0.0.2, distance: 5}
      - {prefix: 0.0.0.0/0, via: 10.0.0.2, vrf: RED}
      - {prefix: 10.8.0.0/16, interface: Gi0/10}
  - id: r2
    type: router
    router_id: lo0
    protocols: {ospf: {process: 1}}
    interfaces:
      - {id: Gi0/0, ip: 10.0.0.2/30}
    logical_interfaces:
      - {id: lo0, type: loopback, ip: 10.255.0.2/32}
links:
  - id: l1
    medium: copper
    speed: 1G
    a: {device: r1, interface: Gi0/0, speed: 100M, duplex: full}
    b: {device: r2, interface: Gi0/0}
relations:
  - {id: o1, protocol: ospf, endpoints: ["r1:Gi0/0", "r2:Gi0/0"], attrs: {area: 0}}
`;

const cfg = (text, id, opts) => DC.buildDeviceConfig(model(text), id, opts);
const plain = (res) => DC.dcPlain(res.config);

test('hostname and admin_state: read, validated, and never taken from anything else', () => {
  const m = model(NET);
  assert.equal(m.index.devices.get('r1').hostname, 'r1.lab');
  assert.equal(m.index.devices.get('r2').hostname, undefined, 'not written: no hostname (never the label or the id)');
  const i = m.index.devices.get('r1').interfaces;
  assert.deepEqual(i.map((x) => [x.id, x.adminState]), [['Gi0/10', undefined], ['Gi0/0', 'up'], ['Gi0/2', 'down']]);
  const bad = errorsOf(NET.replace('hostname: r1.lab', 'hostname: "bad name"').replace('admin_state: up', 'admin_state: maybe'));
  assert.ok(bad.some((e) => /is no hostname/.test(e.message) && /hostname/.test(e.path)), JSON.stringify(bad.map((e) => e.message)));
  assert.ok(bad.some((e) => /administrative state/.test(e.message)));
  for (const h of ['-a', 'a-', 'a..b', 'a b', 'a_b', 'x'.repeat(64)]) assert.ok(errorsOf(NET.replace('hostname: r1.lab', `hostname: "${h}"`)).length > 0, h);
  const dup = validateWarnings(NET.replace('type: router\n    router_id: lo0\n    protocols: {ospf: {process: 1}}\n    interfaces:\n      - {id: Gi0/0, ip: 10.0.0.2/30}', 'hostname: R1.LAB\n    type: router\n    router_id: lo0\n    protocols: {ospf: {process: 1}}\n    interfaces:\n      - {id: Gi0/0, ip: 10.0.0.2/30}'));
  assert.ok(dup.some((w) => /also the hostname of "r1"/.test(w.message)), JSON.stringify(dup.map((w) => w.message)));
  // a logical interface takes admin_state too
  assert.equal(model(NET.replace('{id: lo0, type: loopback, ip: 10.255.0.1/32}', '{id: lo0, type: loopback, ip: 10.255.0.1/32, admin_state: down}')).index.devices.get('r1').logical[0].adminState, 'down');
});

function validateWarnings(text) {
  const r = load('validation/validate.js').loadModel(text);
  return r.warnings || (r.issues ? r.issues.filter((x) => x.severity === 'warning') : []);
}

test('the document: schema_version, id, hostname, type, interfaces in natural order, speed from the cable end', () => {
  const r = cfg(NET, 'r1');
  assert.deepEqual(r.blockers, []);
  const c = plain(r);
  assert.deepEqual(Object.keys(c), ['schema_version', 'id', 'hostname', 'type', 'router_id', 'vrfs', 'interfaces', 'routes', 'protocols', 'not_stated', 'not_represented'].filter((k) => k in c));
  assert.equal(c.schema_version, 1);
  assert.equal(c.hostname, 'r1.lab');
  assert.equal(c.router_id, 'lo0');
  assert.deepEqual(c.vrfs, ['RED']);
  assert.deepEqual(c.interfaces.map((i) => i.id), ['Gi0/0', 'Gi0/2', 'Gi0/10', 'lo0'], 'physical in natural order, then the logical ones');
  const g = c.interfaces[0];
  assert.deepEqual(g, { id: 'Gi0/0', type: 'physical', admin_state: 'up', mtu: 1500, speed: '100M', duplex: 'full', vrf: 'RED', addresses: ['10.0.0.1/30'] }, 'the cable end’s speed, never the cable’s (1G)');
  assert.deepEqual(c.interfaces[1], { id: 'Gi0/2', type: 'physical', admin_state: 'down', addresses: ['10.0.2.1/24'] });
  assert.equal('admin_state' in c.interfaces[2], false, 'not written: absent, never up');
  assert.equal('mtu' in c.interfaces[2], false);
  assert.deepEqual(c.interfaces[3], { id: 'lo0', type: 'loopback', addresses: ['10.255.0.1/32'] });
});

test('static routes are sorted (vrf, prefix, distance) and carry only what is written', () => {
  const c = plain(cfg(NET, 'r1'));
  assert.deepEqual(c.routes, [
    { prefix: '10.8.0.0/16', interface: 'Gi0/10' },
    { prefix: '10.9.0.0/16', via: '10.0.0.2', distance: 5 },
    { prefix: '0.0.0.0/0', via: '10.0.0.2', vrf: 'RED' },
  ]);
});

test('protocols: parameters as written, the bindings come from the relations, the neighbour never does', () => {
  const c = plain(cfg(NET, 'r1'));
  assert.deepEqual(c.protocols, { ospf: { process: 1, interfaces: [{ id: 'Gi0/0', area: 0 }] } });
  assert.ok(W.deviceConfigYaml(cfg(NET, 'r1').config).indexOf('r2') < 0, 'the other router is not in the file');
});

test('absent is not empty is not disabled: an enabled protocol with nothing written stays, none written is absent', () => {
  const t = NET.replace('protocols: {ospf: {process: 1}}\n    attrs', 'protocols: {rip: {}}\n    attrs');
  assert.deepEqual(plain(cfg(t, 'r1')).protocols, { rip: {} });
  const bare = NET.replace('    protocols: {ospf: {process: 1}}\n    interfaces:\n      - {id: Gi0/0, ip: 10.0.0.2/30}', '    interfaces:\n      - {id: Gi0/0, ip: 10.0.0.2/30}');
  assert.notEqual(bare, NET);
  assert.equal('protocols' in plain(cfg(bare, 'r2')), false, 'no protocol written: no protocols key');
});

test('exclusions: labels, the device’s description, the values of attrs and a mac never appear; what is left out is named', () => {
  const r = cfg(NET, 'r1');
  const text = W.deviceConfigYaml(r.config);
  assert.deepEqual(r.notRepresented.map((x) => x.what), ['attrs', 'description', 'interfaces.Gi0/0.mac']);
  for (const s of ['Core router', 'the core', 'SN123', '00:11:22:33:44:55', 'uplink']) assert.ok(text.indexOf(s) < 0, `"${s}" is in the file`);
});

test('the YAML is the writer’s, parses back to the same data, and the same model gives the same bytes in any order', () => {
  const r = cfg(NET, 'r1');
  const text = W.deviceConfigYaml(r.config);
  assert.match(text, /^schema_version: 1\n/);
  assert.ok(text.endsWith('\n') && !text.endsWith('\n\n'));
  assert.deepEqual(yaml.toPlain(yaml.parseYaml(text)), DC.dcPlain(r.config));
  // a reordered file: interfaces and routes written the other way round
  const flipped = NET.replace('      - {id: Gi0/10, ip: 10.0.1.1/24}\n', '').replace('      - {id: Gi0/2, ip: 10.0.2.1/24, admin_state: down}\n', '      - {id: Gi0/2, ip: 10.0.2.1/24, admin_state: down}\n      - {id: Gi0/10, ip: 10.0.1.1/24}\n')
    .replace('      - {prefix: 10.9.0.0/16, via: 10.0.0.2, distance: 5}\n', '').replace('      - {prefix: 10.8.0.0/16, interface: Gi0/10}\n', '      - {prefix: 10.8.0.0/16, interface: Gi0/10}\n      - {prefix: 10.9.0.0/16, via: 10.0.0.2, distance: 5}\n');
  assert.notEqual(flipped, NET);
  assert.equal(W.deviceConfigYaml(cfg(flipped, 'r1').config), text);
});

test('secrets are never exported, and a set one is reported', () => {
  const t = `netatlas: 1
title: s
devices:
  - id: srv
    type: server
    interfaces: [{id: eth0, ip: 10.0.0.9/24}]
    services:
      aaa: {protocol: radius, secret: "SuperSecret123", clients: []}
      ntp: {upstreams: [192.0.2.1]}
`;
  const r = cfg(t, 'srv');
  const text = W.deviceConfigYaml(r.config);
  assert.ok(text.indexOf('SuperSecret123') < 0 && text.indexOf('secret:') < 0);
  assert.ok(r.notRepresented.some((f) => f.what === 'services.aaa.secret'), JSON.stringify(r.notRepresented));
  assert.deepEqual(plain(r).services.ntp, { upstreams: ['192.0.2.1'] });
  assert.equal(plain(r).services.aaa.protocol, 'radius');
});

test('blockers: a removed rule key (a model error), model errors, a missing device; a blocked export has no document', () => {
  const t = `netatlas: 1
title: f
devices:
  - id: fw
    type: firewall
    interfaces: [{id: a, ip: 10.0.0.1/24}, {id: b, ip: 10.0.1.1/24}]
    policy: {default: deny, rules: [{action: permit, proto: tcp, dport: "443"}]}
`;
  const lr = validate.loadModel(t);
  assert.ok(lr.errors.some((x) => /unknown key "rules" \(the rules are rows of the device's communication_matrix/.test(x.message)));
  const r = DC.buildDeviceConfig(lr.model, 'fw', { errors: DC.deviceErrors(lr.errors, lr.model.devices.map((d) => d.id), 'fw') });
  assert.equal(r.config, null);
  assert.ok(r.blockers.some((b) => /error on this device/.test(b.why)), JSON.stringify(r.blockers));
  const e = cfg(NET, 'r1', { errors: ['devices.r1.interfaces[0]: bad'] });
  assert.equal(e.config, null);
  assert.match(e.blockers[0].why, /error on this device/);
  const none = DC.buildDeviceConfig(model(NET), 'nope');
  assert.equal(none.config, null);
  assert.equal(DC.deviceErrors([{ severity: 'error', path: 'devices.a.b.interfaces[0]', message: 'x' }, { severity: 'warning', path: 'devices.a.x', message: 'w' }], ['a', 'a.b'], 'a.b').length, 1);
  assert.equal(DC.deviceErrors([{ severity: 'error', path: 'devices.a.b.interfaces[0]', message: 'x' }], ['a', 'a.b'], 'a').length, 0, 'the longest id owns the path');
});

test('the rulesets features block: state is never defaulted, rows keep their order, the blockers of the decision list', () => {
  const ctx = { device: 'fw', interfaces: ['a', 'b'], physical: ['a', 'b'], zones: ['lan'], groups: [] };
  const row = (id, extra) => ({ id, 's-ip': '10.0.0.0/24', 's-port': 'ANY', 'd-ip': 'ANY', 'd-port': '443', 'p-type': 'tcp', action: 'accept', dir: 'uni', ...extra });
  const base = {
    policy: { enabled: true, defaultAction: 'deny', zones: [], filterGroups: [] },
    rows: { communication_matrix: [row('cm-2'), row('cm-1', { description: 'first' })], nat_rules: [] },
    allIds: ['cm-2', 'cm-1'],
    ctx,
  };
  const ok = RF.rulesetFeatures(base);
  assert.deepEqual(ok.blockers, [], JSON.stringify(ok.blockers));
  const out = DC.dcPlain({ entries: ok.entries });
  assert.deepEqual(out.communication_matrix.map((r) => r.id), ['cm-2', 'cm-1'], 'authored order, never sorted');
  assert.equal(out.communication_matrix[0].action, 'ACCEPT', 'the contract spelling');
  assert.equal('p-option-type' in out.communication_matrix[0], false, 'an empty cell is left out, never ANY');
  assert.deepEqual(out.policy, { enabled: true, default_action: 'deny', default_action_scope: 'transit' });
  const block = (patch) => RF.rulesetFeatures({ ...base, ...patch }).blockers.map((b) => b.what);
  assert.ok(block({ policy: { ...base.policy, enabled: undefined } }).includes('policy.enabled'));
  assert.ok(block({ policy: { ...base.policy, defaultAction: undefined } }).includes('policy.default_action'));
  assert.ok(block({ policy: undefined }).includes('communication_matrix'), 'rows without their feature');
  assert.ok(block({ allIds: ['cm-2', 'cm-1', 'cm-1'] }).includes('communication_matrix.cm-1.id'), 'a duplicate id');
  assert.ok(block({ rows: { communication_matrix: [row('cm-1', { 'd-ip': '10.0.0.5' })], nat_rules: [] } }).includes('communication_matrix.cm-1.d-ip'), 'a bare address is an error');
  assert.ok(block({ rows: { communication_matrix: [row('cm-1', { action: 'DENY_REDIRECT' })], nat_rules: [] } }).includes('communication_matrix.cm-1.egress'), 'DENY_REDIRECT needs its egress');
  assert.ok(block({ rows: { communication_matrix: [row('cm-1', { action: 'DENY_REDIRECT', egress: 'lan' })], nat_rules: [] } }).includes('communication_matrix.cm-1.egress'), 'and a physical one');
  const gap = RF.rulesetFeatures({ ...base, rows: { communication_matrix: [row('cm-1', { 'd-port': '' })], nat_rules: [] } });
  assert.deepEqual(gap.blockers, [], 'an empty field warns, it does not block');
  assert.ok(gap.notRepresented.some((f) => /not evaluated/.test(f.why)), JSON.stringify(gap.notRepresented));
});

test('every device of the public examples has a configuration to export, but those that can have none; no written row stands in its way', () => {
  // (what a device is, not what an example wrote wrongly: an unmanaged switch; policies that have no rows yet)
  const NONE = [/is an unmanaged switch: it has no configuration/, /act as policy and have no rows yet/, /acts as policy and has no rows yet/];
  let exported = 0;
  const wrong = [];
  for (const name of publicExampleNames) {
    const r = validate.loadModel(example(name));
    for (const d of r.model.devices) {
      const x = DC.exportDevice(r.model, r.errors, d.id);
      if (x.config) exported++;
      else wrong.push(...x.blockers.filter((b) => !NONE.some((re) => re.test(b.why))).map((b) => `${name} ${d.id} ${b.what}: ${b.why}`));
    }
  }
  assert.deepEqual(wrong, []);
  assert.ok(exported > 300, String(exported));
});

test('the data-center example’s MLAG pair exports the VLAN interface and address it talks over', () => {
  const m = model(example('datacenter-evpn.yaml'));
  for (const [leaf, address] of [['leaf1', '10.255.255.2'], ['leaf2', '10.255.255.1']]) {
    const r = DC.buildDeviceConfig(m, leaf);
    assert.deepEqual([DC.dcPlain(r.config).mlag.peer_interface, DC.dcPlain(r.config).mlag.peer_address], ['Vlan99', address], leaf);
    assert.deepEqual(r.notRepresented.filter((f) => f.what.startsWith('mlag.')), [], leaf);
  }
});
