// AAA, syslog and NTP: a device whose settings name an address (or host name) of a server device is that server's
// client, like one the server's service lists; both sides give one relation. A label alone never matches.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { load, validate } from './helpers.mjs';

const SR = load('analysis/sim/service-relations.js');
const Dep = load('analysis/dependencies.js');

const NET = ({ settings, lists = '[other]' }) => `netatlas: 1
title: union
devices:
  - id: r1
    type: router
    settings: ${settings}
    interfaces: [{id: e0, ip: 10.0.0.1/24}]
  - {id: other, type: router, interfaces: [{id: e0, ip: 10.0.0.2/24}]}
  - id: srv
    label: not-a-host-name
    hostname: collector
    dns_names: [{name: log.example.net, interfaces: [e0]}]
    type: server
    services:
      aaa: {protocol: radius, secret: "<radius-secret>", clients: ${lists}}
      syslog: {senders: ${lists}}
      ntp: {stratum: 2, upstreams: [192.0.2.123]}
    interfaces: [{id: e0, ip: 10.0.0.9/24}]
`;
const ALL = (host) => `{logging: {syslog_servers: [${host}], ntp_servers: [${host}]}, aaa: {servers: [{host: ${host}, protocol: radius, key: "vault:x"}]}}`;

const model = (opts) => {
  const r = validate.loadModel(NET(opts));
  assert.deepEqual(r.errors.map((e) => e.message), []);
  return r.model;
};
/** "protocol client>server", sorted: the made-up relations between devices of this model. */
const rel = (m) => SR.serviceRelations(m).filter((r) => r.endpoints[0].device === 'r1').map((r) => `${r.protocol} ${r.endpoints[0].device}>${r.endpoints[1].device}`).sort();
const deps = (m) => Dep.serviceDependencies(m).filter((d) => d.consumer === 'r1' && (d.kind === 'aaa' || d.kind === 'syslog')).map((d) => d.key).sort();

test('a client by its own settings alone is a client: the relations and the dependencies', () => {
  const m = model({ settings: ALL('10.0.0.9') });
  assert.deepEqual(rel(m), ['ntp r1>srv', 'radius r1>srv', 'syslog r1>srv']);
  assert.deepEqual(deps(m), ['aaa:r1>srv', 'syslog:r1>srv']);
});

test('named on both sides: one relation and one dependency each', () => {
  const m = model({ settings: ALL('10.0.0.9'), lists: '[other, r1]' });
  assert.deepEqual(rel(m), ['ntp r1>srv', 'radius r1>srv', 'syslog r1>srv']);
  assert.deepEqual(deps(m), ['aaa:r1>srv', 'syslog:r1>srv']);
});

test('a host name matches the server’s hostname or a DNS name; its label or id does not; an address outside the model is external', () => {
  for (const host of ['collector', 'log.example.net']) assert.deepEqual(rel(model({ settings: `{logging: {syslog_servers: [${host}]}}` })), ['syslog r1>srv'], host);
  for (const host of ['not-a-host-name', '10.0.0.200', 'elsewhere.example.net']) assert.deepEqual(rel(model({ settings: `{logging: {syslog_servers: [${host}]}}` })), [], host);
});
