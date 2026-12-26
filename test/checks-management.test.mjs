// The management checks: management-acl-outside (a row admits management from outside the networks the device's own
// setting allows: logins by management.allowed_networks, SNMP by snmp.allowed_networks) and
// management-admitted-nowhere (a service is on, yet an input group that holds every way in admits it from nowhere).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { validate } from './helpers.mjs';

const found = (text, id) => {
  const r = validate.loadModel(text);
  assert.deepEqual(r.errors.map((e) => e.message), [], 'the format is valid');
  return r.findings.filter((f) => f.check === id).map((f) => f.message);
};

const row = (id, src, port, ptype, group = 'cp') => `      - id: ${id}
        s-host: ANY
        s-ip: ${src}
        s-port: ANY
        d-host: ANY
        d-ip: ANY
        d-port: "${port}"
        p-type: ${ptype}
        dir: UNI
        action: ACCEPT
        ingress: ANY
        egress: ANY
        filter-group: ${group}
`;

const model = ({ rows = [], group = '{name: cp, kind: control-plane, default_action: deny}', enabled = 'true', mgmt = '' } = {}) => `netatlas: 1
devices:
  - id: fw
    type: firewall
    settings:
      management: {ssh: true, ssh_port: 2222, https: true${mgmt}}
      snmp: {enabled: true, allowed_networks: [10.0.99.0/24]}
    interfaces:
      - {id: in, ip: 10.0.99.1/24}
      - {id: out, ip: 192.0.2.1/24}
    policy:
      enabled: ${enabled}
      default_action: deny
      filter_groups:
        - ${group}
${rows.length ? '    communication_matrix:\n' + rows.join('') : ''}`;

test('management-admitted-nowhere: a service that is on, in a group that holds every way in and admits it nowhere', () => {
  const none = found(model(), 'management-admitted-nowhere');
  assert.equal(none.length, 1);
  assert.match(none[0], /^fw: SSH \(TCP 2222\), HTTPS \(TCP 443\), SNMP \(UDP 161\) are on, but its control-plane group cp denies by default/);
  // the SSH port the device states decides: a row for 22 does not admit SSH on 2222
  assert.match(found(model({ rows: [row('cm-1', '10.0.99.0/24', 22, 'TCP')] }), 'management-admitted-nowhere')[0], /SSH \(TCP 2222\)/);
  const all = [row('cm-1', '10.0.99.0/24', 2222, 'TCP'), row('cm-2', '10.0.99.0/24', 443, 'TCP'), row('cm-3', '10.0.99.0/24', 161, 'UDP')];
  assert.deepEqual(found(model({ rows: all }), 'management-admitted-nowhere'), [], 'each service has its row');
  // a row of the other protocol admits nothing
  assert.match(found(model({ rows: [row('cm-1', '10.0.99.0/24', 161, 'TCP')] }), 'management-admitted-nowhere')[0], /SNMP \(UDP 161\)/);
});

test('management-admitted-nowhere: a group bound to some interfaces, an allowing group and an unread policy stay quiet', () => {
  assert.deepEqual(found(model({ group: '{name: cp, kind: input, default_action: deny, bind: [{at: out}]}' }), 'management-admitted-nowhere'), [], 'shut on the outside on purpose');
  assert.equal(found(model({ group: '{name: cp, kind: input, default_action: deny, bind: [{at: ANY}]}' }), 'management-admitted-nowhere').length, 1, 'bound at ANY: every way in');
  assert.deepEqual(found(model({ group: '{name: cp, kind: control-plane, default_action: allow}' }), 'management-admitted-nowhere'), []);
  assert.deepEqual(found(model({ enabled: 'false' }), 'management-admitted-nowhere'), [], 'a policy that is off filters nothing');
});

test('management-acl-outside: SNMP rows are held to snmp.allowed_networks, logins to management.allowed_networks', () => {
  // SNMP from outside snmp.allowed_networks, with management.allowed_networks not written at all
  const snmp = found(model({ rows: [row('cm-1', '10.0.98.0/24', 161, 'UDP')] }), 'management-acl-outside');
  assert.deepEqual(snmp, ['fw cm-1: its control-plane group cp admits SNMP from 10.0.98.0/24, outside snmp.allowed_networks (10.0.99.0/24)']);
  // a network that management.allowed_networks holds is no SNMP source for that reason, and the other way round
  const mixed = found(model({ mgmt: ', allowed_networks: [10.0.98.0/24]', rows: [row('cm-1', '10.0.98.0/24', 161, 'UDP'), row('cm-2', '10.0.98.0/24', 443, 'TCP'), row('cm-3', '10.0.99.0/24', 443, 'TCP')] }), 'management-acl-outside');
  assert.deepEqual(mixed, ['fw cm-1: its control-plane group cp admits SNMP from 10.0.98.0/24, outside snmp.allowed_networks (10.0.99.0/24)', 'fw cm-3: its control-plane group cp admits management from 10.0.99.0/24, outside management.allowed_networks (10.0.98.0/24)']);
});
