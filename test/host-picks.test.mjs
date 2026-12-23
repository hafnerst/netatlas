// "Add from the model" of the Hosts panel (src/model/host-picks.ts): which addresses are offered, under which names.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { load, model } from './helpers.mjs';

const { modelAddresses, hostPicks } = load('model/host-picks.js');
const { hostIndex } = load('model/host-list.js');

const m = model(`netatlas: 1
devices:
  - id: web
    type: server
    interfaces: [{id: eth0, ip: 10.0.0.5/24}]
  - id: Edge
    type: router
    interfaces: [{id: Gi0/1, ip: 10.0.0.1/24}, {id: Gi0/2}]
  - id: bare
    type: server
networks:
  - {id: lan, cidr: 10.0.0.0/24}
`);
const from = modelAddresses(m);
const show = (hosts, rows = []) => hostPicks(from, hostIndex(hosts, [{ kind: 'communication_matrix', rows }], (t) => ['web', 'Edge', 'lan'].includes(t))).map((g) => `${g.label}: ${g.picks.map((p) => `${p.iface} ${p.ip} ${p.listedAs === undefined ? '-> ' + p.name : 'as ' + p.listedAs}`).join(', ')}`);

test('devices by name ignoring case, the networks last; a device without an address is not offered', () => {
  assert.deepEqual(show([]), ['Edge: Gi0/1 10.0.0.1 -> Edge-Gi0-1', 'web: eth0 10.0.0.5 -> web-eth0', 'Networks: lan 10.0.0.0/24 -> lan']);
});

test('an address the list or the rules name stays visible with that name; a model object in a rule does not take it', () => {
  assert.match(show([{ name: 'WEB01', ip: '10.0.0.5/32' }])[1], /as WEB01$/);
  assert.match(show([], [{ id: 'cm-1', 's-host': 'shop', 's-ip': '10.0.0.5/32' }])[1], /as shop$/);
  assert.match(show([], [{ id: 'cm-1', 's-host': 'web', 's-ip': '10.0.0.5/32' }])[1], /-> web-eth0$/);
});

test('a name the list has for another address, or as an alias, is numbered', () => {
  assert.match(show([{ name: 'WEB-ETH0', ip: '10.9.9.9' }])[1], /-> web-eth0-2$/);
  assert.match(show([{ name: 'x', ip: '10.9.9.9', aliases: ['web-eth0'] }])[1], /-> web-eth0-2$/);
});
