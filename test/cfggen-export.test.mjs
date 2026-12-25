// TASK-CFGGEN-A, "an honest device export": the three scenario models of the config-generator reviews
// (test/examples/cfggen/: Aruba CX, IOS-XE and VyOS), the five defects the reviews found, and the gaps left for
// the later PRs (todo tests).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { load, root, validate } from './helpers.mjs';

const DC = load('analysis/device-config.js');
const W = load('editor/device-config-yaml.js');
const CK = load('analysis/checks.js');

const loadText = (text) => {
  const r = validate.loadModel(text);
  assert.deepEqual(r.errors.map((e) => `${e.path}: ${e.message}`), []);
  return r;
};
const exportOf = (r, id) => DC.exportDevice(r.model, r.errors, id);
const yamlOf = (r, id) => String(W.deviceConfigYaml(exportOf(r, id).config));
const plainOf = (r, id) => DC.dcPlain(exportOf(r, id).config);

// ------------------------------------------------------------ the scenarios

const scenario = (name) => loadText(readFileSync(join(root, 'test', 'examples', 'cfggen', name + '.yaml'), 'utf8'));
const ARUBA = scenario('aruba-cx');
const IOSXE = scenario('iosxe-edge');
const VYOS = scenario('vyos-edge');
const SCENARIOS = { ARUBA, IOSXE, VYOS };

const itf = (c, id) => {
  const i = c.interfaces.find((x) => x.id === id);
  assert.ok(i, `interface ${id} is exported`);
  return i;
};
const listed = (r, id, what) => exportOf(r, id).notRepresented.some((f) => f.what === what);
const managed = (r) => r.model.devices.filter((d) => ['router', 'switch', 'firewall'].includes(d.type));

test('every managed device of the three scenarios is exported, the same bytes twice', () => {
  let n = 0;
  for (const r of Object.values(SCENARIOS)) {
    for (const d of managed(r)) {
      assert.deepEqual(exportOf(r, d.id).blockers, [], d.id);
      assert.equal(yamlOf(r, d.id), yamlOf(r, d.id), d.id);
      n++;
    }
  }
  assert.ok(n >= 12, `${n} devices`);
});

test('every interface description of the scenarios is in the export', () => {
  let n = 0;
  for (const r of Object.values(SCENARIOS)) {
    for (const d of managed(r)) {
      const c = plainOf(r, d.id);
      for (const i of [...d.interfaces, ...d.logical]) {
        if (!i.description) continue;
        assert.equal(itf(c, i.id).description, i.description, `${d.id} ${i.id}`);
        n++;
      }
    }
  }
  assert.ok(n >= 20, `${n} descriptions`);
});

test('VLAN names come from the network labels, and the parking VLAN is among the VLANs', () => {
  const agg = plainOf(ARUBA, 'agg1');
  assert.deepEqual(agg.vlan_names, [{ id: 10, name: 'Users' }, { id: 20, name: 'Voice' }, { id: 30, name: 'Timing' }, { id: 98, name: 'Switch management' }]);
  assert.ok(agg.vlans.includes(999), 'settings.l2.unused_ports_vlan: ' + JSON.stringify(agg.vlans));
  assert.deepEqual(plainOf(IOSXE, 'rtr1').vlan_names, [{ id: 10, name: 'Staff' }, { id: 20, name: 'Servers' }]);
});

test('the LAG says it is LACP, with its mode and rate; STP cost is on the port', () => {
  const agg = plainOf(ARUBA, 'agg1');
  assert.deepEqual(itf(agg, 'lag1').lacp, { mode: 'active', rate: 'fast' });
  assert.equal(itf(agg, 'lag1').stp.cost, 2000);
  assert.ok(itf(plainOf(ARUBA, 'acc1'), 'lag1').lacp, 'the far end of the LACP relation too');
});

test('a first-hop redundancy relation’s preempt is on the group’s interface, and only where it is written', () => {
  const c = plainOf(IOSXE, 'rtr1');
  assert.equal(itf(c, 'GigabitEthernet0/0/1.10').protocols.hsrp.preempt, true);
  assert.equal(itf(c, 'GigabitEthernet0/0/1.20').protocols.hsrp.preempt, undefined);
});

test('BGP sessions name the neighbour’s address and AS, one entry per session', () => {
  const n = plainOf(IOSXE, 'rtr1').protocols.bgp.neighbors;
  assert.deepEqual(n.map((x) => [x.address, x.remote_as, x.source_interface]), [
    ['10.255.0.2', 64500, 'Loopback0'],
    ['198.51.100.1', 64510, 'GigabitEthernet0/0/0'],
  ]);
  const isp = n[1];
  assert.deepEqual([isp.hold, isp.keepalive, isp.auth, isp['auth-key'], isp['ttl-security']], [90, 30, 'md5', 'vault:net/bgp-isp', 1]);
  assert.ok(n.every((x) => !('peer-as' in x)), 'remote_as is the one name for it');
});

test('the routing policy is exported, no longer listed as left out', () => {
  const p = plainOf(IOSXE, 'rtr1').protocols;
  assert.deepEqual(p.bgp.policy.advertise, ['203.0.113.0/28']);
  assert.deepEqual(p.bgp.policy.export.map((x) => x.action), ['permit', 'deny']);
  assert.deepEqual(p.bgp.policy.import.map((x) => x.action), ['permit', 'deny']);
  assert.deepEqual(p.ospf.policy.redistribute, ['static']);
  assert.equal(p.ospf.policy.default_route, 'if_installed');
  assert.ok(!listed(IOSXE, 'rtr1', 'protocols.bgp.policy') && !listed(IOSXE, 'rtr1', 'protocols.ospf.policy'));
});

test('a NAT row that names a network or a host carries its prefix', () => {
  assert.deepEqual(plainOf(IOSXE, 'rtr1').nat_rules[0]['s-prefix'], ['10.1.10.0/24']);
  assert.deepEqual(plainOf(VYOS, 'hq-fw1').nat_rules[0]['s-prefix'], ['10.10.10.0/24']);
  for (const [r, id] of [[IOSXE, 'rtr1'], [VYOS, 'hq-fw1']]) {
    for (const row of plainOf(r, id).nat_rules) {
      for (const [host, prefix] of [['s-host', 's-prefix'], ['d-host', 'd-prefix']]) {
        if (!row[host] || row[host] === 'ANY') assert.equal(row[prefix], undefined, `${id} ${row.id}`);
        else assert.ok(row[prefix] || listed(r, id, `nat_rules.${row.id}.${host}`), `${id} ${row.id} ${host}: a prefix, or listed`);
      }
    }
  }
});

test('durations carry their unit; a simulation-only value is listed, not exported', () => {
  const ptp = plainOf(ARUBA, 'agg1').services.ptp;
  assert.match(String(ptp.announce_interval), /^(1s|1000ms)$/);
  assert.match(String(ptp.sync_interval), /^(500ms|0\.5s)$/);
  for (const [r, id] of [[ARUBA, 'agg1'], [VYOS, 'hq-fw1']]) {
    assert.equal(plainOf(r, id).services.ptp.timestamping, undefined, id);
    assert.ok(listed(r, id, 'services.ptp.timestamping'), id);
  }
});

test('the default action says it covers transit; no input group is listed', () => {
  for (const [r, id] of [[ARUBA, 'agg1'], [IOSXE, 'rtr1'], [VYOS, 'hq-fw1'], [VYOS, 'br-fw1']]) {
    assert.equal(plainOf(r, id).policy.default_action_scope, 'transit', id);
  }
  assert.ok(listed(VYOS, 'br-fw1', 'policy.input'));
  assert.ok(!listed(VYOS, 'hq-fw1', 'policy.input'), 'it has an input group');
});

test('the consistency check finds the firewall that does not filter traffic to itself', () => {
  const found = CK.runChecks(VYOS.model).filter((f) => f.check === 'firewall-device-unfiltered');
  const text = JSON.stringify(found);
  assert.ok(text.includes('br-fw1'), text);
  assert.ok(!text.includes('hq-fw1'), text);
});

const LEFT = `netatlas: 1
title: t
devices:
  - id: r1
    type: router
    description: the edge
    attrs: {serial: SN123}
    interfaces:
      - {id: e0, ip: 10.0.0.1/30, mac: "00:11:22:33:44:55", attrs: {patch: A1}}
    routes:
      - {prefix: 10.9.0.0/16, via: 10.0.0.2, attrs: {ticket: T1}}
  - id: r2
    type: router
    interfaces: [{id: e0, ip: 10.0.0.2/30}]
links:
  - {id: l1, a: "r1:e0", b: "r2:e0"}
relations:
  - {id: g1, protocol: gre, endpoints: ["r1:e0", "r2:e0"]}
`;

test('what the model holds and the file does not carry is listed, by path, without its value', () => {
  const r = loadText(LEFT);
  for (const what of ['attrs', 'description', 'interfaces.e0.attrs', 'interfaces.e0.mac', 'routes.10.9.0.0/16.attrs', 'relations.g1']) {
    assert.ok(listed(r, 'r1', what), what + ': ' + exportOf(r, 'r1').notRepresented.map((f) => f.what).join(' '));
  }
  const y = yamlOf(r, 'r1');
  for (const v of ['SN123', 'the edge', '00:11:22:33:44:55', 'T1']) assert.ok(!y.includes(v), v);
});

// ------------------------------------------------------------ the five defects

const BGP = `netatlas: 1
title: t
devices:
  - id: r1
    type: router
    router_id: 10.0.0.1
    protocols: {bgp: {asn: 65000}}
    interfaces: [{id: e0, ip: 10.0.0.1/30}]
  - id: r2
    type: router
    router_id: 10.0.0.2
    protocols: {bgp: {asn: 64510}}
    interfaces: [{id: e0, ip: 10.0.0.2/30}]
  - id: r3
    type: router
    router_id: 10.0.0.3
    protocols: {bgp: {asn: 64511}}
    interfaces: [{id: e0, ip: 10.0.0.3/30}]
links:
  - {id: l1, a: "r1:e0", b: "r2:e0"}
relations:
`;
const ONE = '  - {id: s1, protocol: bgp, endpoints: ["r1:e0", "r2:e0"], attrs: {peer-as: 64510}}\n';
const TWO = '  - {id: s2, protocol: bgp, endpoints: ["r1:e0", "r3:e0"], attrs: {peer-as: 64511}}\n';

test('defect 1: two BGP relations that write another value for one port: neither is exported, whatever the file order', () => {
  const a = loadText(BGP + ONE + TWO);
  const b = loadText(BGP + TWO + ONE);
  const binding = plainOf(a, 'r1').protocols.bgp.interfaces.find((i) => i.id === 'e0');
  assert.equal(binding['peer-as'], undefined, 'a conflicting value is not written');
  assert.ok(exportOf(a, 'r1').notRepresented.some((f) => f.what === 'protocols.bgp.interfaces.e0.peer-as'));
  assert.equal(yamlOf(a, 'r1'), yamlOf(b, 'r1'), 'the file order does not pick the value');
});

const NAT = (dip) => `netatlas: 1
title: t
hosts:
  - {name: WEB01, ip: 10.1.20.10}
devices:
  - id: fw
    type: firewall
    interfaces: [{id: in, ip: 10.1.20.1/24}, {id: out, ip: 203.0.113.2/29}]
    services: {nat: {enabled: true}}
    nat_rules:
      - {id: nat-1, nat-type: DNAT, s-host: ANY, d-host: WEB01, nat-ip: 203.0.113.3, translation-ip: ${dip}, p-type: TCP, nat-port: "443", translation-port: "443", network-interface: in, Comment: published web}
`;

test('defect 2: a port forward that names the inside host with its own translation-ip is correct', () => {
  const r = loadText(NAT('10.1.20.10'));
  assert.deepEqual(r.warnings.filter((w) => /WEB01|host list/.test(w.message)).map((w) => w.message), []);
});

test('defect 2: a wrong translation-ip for the named host is found, and the fix is in that cell', () => {
  const r = loadText(NAT('10.1.20.99'));
  const w = r.warnings.filter((x) => /WEB01 is 10\.1\.20\.10 in the host list/.test(x.message));
  assert.equal(w.length, 1, JSON.stringify(r.warnings.map((x) => x.message)));
  assert.match(w[0].path + ' ' + w[0].message, /translation-ip/);
});

const CUSTOM = (type) => `netatlas: 1
title: t
custom_settings:
  - {id: password_history, label: Password history, type: ${type}, scope: device, applies: [firewall]}
  - {id: password_max_age, label: Password maximum age, type: ${type}, scope: device, applies: [firewall]}
devices:
  - id: fw
    type: firewall
    interfaces: [{id: in, ip: 10.1.0.1/24}]
`;
const secretNamed = (text) => loadText(text).warnings.filter((w) => /names a secret/.test(w.message)).map((w) => w.path);

test('defect 3: a number setting whose name holds "password" names no secret', () => {
  assert.deepEqual(secretNamed(CUSTOM('number')), []);
});

test('defect 3: a text setting of that name still warns', () => {
  assert.equal(secretNamed(CUSTOM('text')).length, 2);
});

const PASS = (value) => `netatlas: 1
title: t
devices:
  - id: r1
    type: router
    interfaces: [{id: e0, ip: 10.0.0.1/30}]
    x-vyos:
      "system login user noc authentication public-keys k1 key": ${JSON.stringify(value)}
`;

test('defect 4: a public SSH key is no secret', () => {
  // complete keys in the wire format (length-prefixed type and numbers): a truncated one is no public key
  for (const k of ['ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIAABAgMEBQYHCAkKCwwNDg8QERITFBUWFxgZGhscHR4f', 'ssh-rsa AAAAB3NzaC1yc2EAAAADAQABAAABAQDBAQIDBAUGBwgJCgsMDQ4PEBESExQVFhcYGRobHB0eHyAhIiMkJSYnKCkqKywtLi8wMTIzNDU2Nzg5Ojs8PT4/QEFCQ0RFRkdISUpLTE1OT1BRUlNUVVZXWFlaW1xdXl9gYWJjZGVmZ2hpamtsbW5vcHFyc3R1dnd4eXp7fH1+f4CBgoOEhYaHiImKi4yNjo+QkZKTlJWWl5iZmpucnZ6foKGio6SlpqeoqaqrrK2ur7CxsrO0tba3uLm6u7y9vr/AwcLDxMXGx8jJysvMzc7P0NHS09TV1tfY2drb3N3e3+Dh4uPk5ebn6Onq6+zt7u/w8fLz9PX29/j5+vv8/f7/', 'ecdsa-sha2-nistp256 AAAAE2VjZHNhLXNoYTItbmlzdHAyNTYAAAAIbmlzdHAyNTYAAABBBAABAgMEBQYHCAkKCwwNDg8QERITFBUWFxgZGhscHR4fICEiIyQlJicoKSorLC0uLzAxMjM0NTY3ODk6Ozw9Pj8=']) {
    const r = loadText(PASS(k));
    assert.ok(yamlOf(r, 'r1').includes(k), k);
  }
});

test('defect 4: a password or a private key in the same place is still refused', () => {
  for (const v of ['hunter2hunter2', '-----BEGIN OPENSSH PRIVATE KEY-----']) {
    const r = validate.loadModel(PASS(v));
    assert.ok(r.errors.length > 0, v);
    assert.ok(r.errors.every((e) => !e.message.includes('hunter2')), 'the message does not quote it');
  }
});

// ------------------------------------------------------------ PR B: time and logging

const logging = (r, id) => plainOf(r, id).settings.logging;

test('NTP servers are rows with key, prefer, fast start and NTS; the keys carry their number and algorithm', () => {
  const agg = logging(ARUBA, 'agg1');
  assert.deepEqual(agg.ntp_servers, [{ host: '10.0.99.10', key: 1, prefer: true, fast_start: true }, { host: '10.0.99.11', key: 1, fast_start: true }]);
  assert.deepEqual(agg.ntp_keys, [{ id: 1, algorithm: 'sha-1', key: 'vault:net/ntp' }]);
  const rtr = logging(IOSXE, 'rtr1');
  assert.deepEqual(rtr.ntp_keys, [{ id: 5, algorithm: 'sha-256', key: 'vault:net/ntp' }]);
  assert.deepEqual(rtr.ntp_servers, [{ host: '10.0.99.10', key: 5 }, { host: '10.0.99.11', key: 5 }]);
});

test('one NTP list: the upstreams join the NTP servers, names included, and are not exported a second time', () => {
  const fw = plainOf(VYOS, 'hq-fw1');
  assert.deepEqual(fw.settings.logging.ntp_servers, [{ host: 'ptbtime1.ptb.de', nts: true }, { host: 'nts.netnod.se', nts: true }, '192.0.2.123']);
  assert.equal(fw.services.ntp.upstreams, undefined);
  // the same servers in both places are one list, not two
  assert.equal(logging(IOSXE, 'rtr1').ntp_servers.length, 2);
  assert.equal(plainOf(IOSXE, 'rtr1').services.ntp?.upstreams, undefined);
});

test('an NTP server says who may ask it and where it listens', () => {
  const ntp = plainOf(VYOS, 'hq-fw1').services.ntp;
  assert.deepEqual(ntp.allowed_networks, ['10.10.10.0/24', '10.10.20.0/24']);
  assert.deepEqual(ntp.listen, ['10.10.99.1']);
});

test('syslog servers are rows with transport, port, CA reference and peer name; the facility is exported', () => {
  const agg = logging(ARUBA, 'agg1');
  assert.deepEqual(agg.syslog_servers, [{ host: '10.0.99.20', transport: 'tls', port: 6514, ca: 'vault:pki/syslog-ca' }, '10.0.99.21']);
  assert.equal(agg.syslog_facility, 'local6');
  assert.equal(logging(IOSXE, 'rtr1').syslog_facility, 'local6');
  const fw = logging(VYOS, 'hq-fw1');
  assert.deepEqual(fw.syslog_servers, [{ host: '10.10.99.30', transport: 'tls', port: 6514, ca: 'vault:pki/log-ca', peer_name: 'log1.corp.example' }, '10.10.99.31']);
  assert.equal(fw.timestamps, 'datetime-ms-tz');
  assert.equal(fw.syslog_facility, undefined, 'none written, none filled in');
});

test('a PTP clock step is exported where it is written, and nothing is filled in where it is not', () => {
  assert.equal(plainOf(ARUBA, 'acc1').services.ptp.clock_step, 'one-step');
  assert.equal(plainOf(ARUBA, 'agg1').services.ptp.clock_step, 'two-step');
  const fw = plainOf(VYOS, 'hq-fw1').services.ptp;
  for (const k of ['clock_step', 'transport', 'delay_mechanism']) assert.equal(fw[k], undefined, k);
});

const PTP = (extra) => `netatlas: 1
title: t
devices:
  - id: sw1
    type: router
    interfaces: [{id: e0, ip: [10.0.0.1/30, "fd00::1/64"]}, {id: e1, ip: [10.0.1.1/30, "fd00:1::1/64"]}]
    services:
      ptp: {clock: boundary, domain: 10, ${extra}, interfaces: [e0, e1]}
`;

test('every PTP profile, transport, delay mechanism and clock step is accepted and exported as written', () => {
  let n = 0;
  for (const profile of ['default_e2e_udp4', 'default_p2p', 'aes67', 'smpte_2059_2', 'g8275_1', 'g8275_2']) {
    assert.equal(plainOf(loadText(PTP(`profile: ${profile}`)), 'sw1').services.ptp.profile, profile);
    n++;
  }
  // (a profile that fixes its delay mechanism refuses the other one)
  for (const [profile, key, values] of [['default_e2e_udp4', 'transport', ['udp4', 'udp6', 'ethernet']], ['default_e2e_udp4', 'delay_mechanism', ['e2e']],
    ['default_p2p', 'delay_mechanism', ['p2p']], ['default_e2e_udp4', 'clock_step', ['one-step', 'two-step']]]) {
    for (const v of values) {
      assert.equal(plainOf(loadText(PTP(`profile: ${profile}, ${key}: ${v}`)), 'sw1').services.ptp[key], v, key);
      n++;
    }
  }
  assert.equal(n, 13);
});

const LIST = (value) => `netatlas: 1
title: t
devices:
  - id: r1
    type: router
    interfaces: [{id: e0, ip: 10.0.0.1/30}]
    x-cisco-ios:
      ip domain list: ${value}
`;

test('passthrough takes a list of scalars per key; an empty or nested list is an error', () => {
  const r = loadText(LIST('[corp.example, example.net]'));
  assert.deepEqual(plainOf(r, 'r1').passthrough['x-cisco-ios']['ip domain list'], ['corp.example', 'example.net']);
  assert.ok(yamlOf(r, 'r1').includes('corp.example'));
  for (const v of ['[]', '[[a]]', '[{a: b}]']) assert.ok(validate.loadModel(LIST(v)).errors.length > 0, v);
});

// ------------------------------------------------------------ identity and access

test('password history, maximum age, changed characters and lockout window are exported', () => {
  const aruba = plainOf(ARUBA, 'agg1').settings.users;
  assert.deepEqual([aruba.password_history, aruba.password_min_changed], [5, 4]);
  const iosxe = plainOf(IOSXE, 'rtr1').settings.users;
  assert.deepEqual([iosxe.password_max_age, iosxe.password_min_changed, iosxe.lockout_window], [90, 8, 60]);
});

test('a user has a password with its form and SSH keys beside it; a public key is a value, never a secret', () => {
  const user = (r, dev, name) => plainOf(r, dev).users.find((u) => u.name === name);
  const ansible = user(ARUBA, 'agg1', 'ansible');
  assert.deepEqual([ansible.auth, ansible.secret, ansible.secret_form, ansible.ssh_keys.length], ['password', 'vault:net/ansible', 'encrypted', 1]);
  assert.match(ansible.ssh_keys[0], /^ecdsa-sha2-nistp256 AAAA/);
  const backup = user(IOSXE, 'rtr1', 'backup');
  assert.equal(backup.secret, undefined);
  assert.match(backup.ssh_keys[0], /^ssh-rsa AAAA/);
  assert.equal(user(IOSXE, 'rtr1', 'netadmin').secret_form, 'plain');
  assert.equal(plainOf(IOSXE, 'rtr1').settings.management.enable_secret_form, 'plain');
  assert.equal(user(VYOS, 'hq-fw1', 'breakglass').secret_form, 'sha512');
  assert.equal(user(VYOS, 'hq-fw1', 'netadmin').full_name, 'Network admin');
  assert.ok(yamlOf(VYOS, 'hq-fw1').includes(user(VYOS, 'hq-fw1', 'noc').ssh_keys[0]));
});

test('AAA authorization, going on after a reject, and a server’s timeout and source are exported', () => {
  assert.deepEqual(plainOf(IOSXE, 'rtr1').settings.aaa.authorization, ['login', 'commands']);
  const aruba = plainOf(ARUBA, 'agg1').settings.aaa;
  assert.deepEqual([aruba.authorization, aruba.fail_through, aruba.dynamic_authorization], [['commands'], true, true]);
  assert.deepEqual(plainOf(IOSXE, 'rtr1').settings.aaa.servers.map((s) => s.timeout), [5, 5, undefined]);
  const [radius] = plainOf(VYOS, 'hq-fw1').settings.aaa.servers;
  assert.deepEqual([radius.timeout, radius.interface], [5, 'eth1.99']);
  const [row] = plainOf(loadText(readFileSync(join(root, 'test', 'examples', 'cfggen', 'aruba-cx.yaml'), 'utf8')
    .replace('{host: 10.0.99.5, protocol: tacacs, key: "vault:net/tacacs"}', '{host: 10.0.99.5, protocol: tacacs, key: "vault:net/tacacs", vrf: mgmt}')), 'agg1').settings.aaa.servers;
  assert.equal(row.vrf, 'mgmt');
});

test('SNMPv3 users have a right and a view, the views are listed and a trap receiver names its user', () => {
  const snmp = plainOf(IOSXE, 'rtr1').settings.snmp;
  assert.deepEqual([snmp.v3_users[0].access, snmp.v3_users[0].view], ['read-only', 'RO-VIEW']);
  assert.deepEqual(snmp.views, [{ name: 'RO-VIEW', oid: '1', mode: 'include' }]);
  assert.deepEqual(snmp.trap_receivers, [{ host: '10.0.99.30', version: 'v3', user: 'nms' }]);
  assert.deepEqual(plainOf(VYOS, 'hq-fw1').settings.snmp.trap_receivers, [{ host: '10.10.99.40', user: 'nms' }]);
});

test('SSH keys only and the port are exported', () => {
  const m = plainOf(VYOS, 'hq-fw1').settings.management;
  assert.deepEqual([m.ssh_password_login, m.ssh_port], [false, 22]);
});

test('with a different source for one service the export states the source of each service that is on', () => {
  const sources = plainOf(VYOS, 'hq-fw1').settings.management.sources;
  const by = Object.fromEntries(sources.map((s) => [s.service, s.interface]));
  assert.equal(by.snmp, 'eth1.99');
  assert.equal(by.syslog, 'lo', 'the syslog source setting');
  assert.equal(by.aaa, 'eth1.99');
  assert.equal(plainOf(IOSXE, 'rtr1').settings.management.sources, undefined, 'nothing is added where nobody wrote a row');
});

test('802.1X clients, reauthentication and the critical VLAN are on the port, and the VLAN is among the VLANs', () => {
  const l2 = itf(plainOf(ARUBA, 'acc1'), '1/1/1').settings.l2;
  assert.deepEqual([l2.port_auth_clients, l2.port_auth_reauth, l2.port_auth_critical_vlan], [2, 28800, 10]);
  assert.ok(plainOf(ARUBA, 'acc1').vlans.map((v) => v.id ?? v).includes(10));
});

test('HSRP authentication is on the group’s interface, on both routers', () => {
  let n = 0;
  for (const dev of ['rtr1', 'rtr2']) {
    for (const [id, group] of [['GigabitEthernet0/0/1.10', 10], ['GigabitEthernet0/0/1.20', 20]]) {
      const h = itf(plainOf(IOSXE, dev), id).protocols.hsrp;
      assert.deepEqual([h.auth, h['auth-key']], ['md5', `vault:net/hsrp${group}`], `${dev} ${id}`);
      n++;
    }
  }
  assert.equal(n, 4);
});

// ------------------------------------------------------------ left for the later PRs (TASK-CFGGEN.md), pinned

const LATER = {
  D: [
    'BGP: several neighbours per interface, max-prefix; OSPF passive and area of a network without a neighbour',
    'IPsec identity, CA, revocation, DPD, PFS, separate IKE and ESP proposals, initiator, tunnel mode, "came through IPsec"',
    'NAT exemption, masquerade, any protocol; IPsec and WireGuard on one device',
    'MSTP region and instances; out-of-band management port on a Layer 2 switch; voice VLAN, STP port priority, MSS clamp, VRF RD and RT',
  ],
  E: ['data-centre fabric: EVPN-VXLAN, MLAG, anycast gateway, BFD, QoS, sFlow (REVIEW-CFGGEN-arista.md)'],
};
for (const [pr, gaps] of Object.entries(LATER)) for (const gap of gaps) test(`PR ${pr}: ${gap}`, { todo: true }, () => {});
