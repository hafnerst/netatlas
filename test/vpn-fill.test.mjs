// "Fill from the model" of a VPN peer (src/analysis/vpn-fill.ts): the other end by its address only, nothing guessed.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { load, validate } from './helpers.mjs';

const { vpnFill } = load('analysis/vpn-fill.js');
const KEY = 'xTIBA5rboUvnH4htodjb6e697QjLERt1NAB4mZqp8Dg=';

const gw = (id, wan, prot, params = '', extra = '') => `  - id: ${id}
    type: router
    ${extra}
    services: {vpn: {operation: site_to_site, technology: ${/wireguard/.test(params) ? 'wireguard' : 'ipsec'}, tunnels: [t0], protected: [${prot}]${params ? ', ' + params : ''}}}
    interfaces: [{id: wan, ip: [${wan}]}]
    logical_interfaces: [{id: t0, type: tunnel, source: wan, destination: 192.0.2.99}]
`;
const NETS = `networks: [{id: lan1, cidr: 10.1.0.0/24}, {id: lan2, cidr: 10.2.0.0/24}]
`;
const model = (...devices) => {
  const r = validate.loadModel(`netatlas: 1\ntitle: t\n${NETS}devices:\n${devices.join('')}`);
  assert.deepEqual(r.errors.map((e) => `${e.path}: ${e.message}`), []);
  return r.model;
};
const ipsec = (peer) => `ipsec: {peers: [{name: p1, ${peer}}]}`;
const wg = (peer) => `wireguard: {peers: [{name: p1, public_key: "${KEY}", ${peer}}]}`;
const R2 = gw('r2', '198.51.100.2/30, "2001:db8::2/64"', 'lan2, 10.9.0.7/16, 10.2.0.0/24, "2001:db8:2::/48"');
const REMOTE = ['10.2.0.0/24', '10.9.0.0/16', '2001:db8:2::/48'];

test('IPsec: local from this gateway, remote from the peer; ids resolved, canonical, sorted, no duplicates', () => {
  const m = model(gw('r1', '203.0.113.2/30', 'lan1', ipsec('remote: 198.51.100.2')), R2);
  assert.deepEqual(vpnFill(m, 'r1', 0), {
    peer: 'r2',
    values: [
      { key: 'local_subnets', from: 'r1', prefixes: ['10.1.0.0/24'], now: 'empty' },
      { key: 'remote_subnets', from: 'r2', prefixes: REMOTE, now: 'empty' },
    ],
  });
});

test('WireGuard: the endpoint without its port, IPv4 and bracketed IPv6 in any spelling', () => {
  for (const e of ['198.51.100.2:51820', '[2001:db8::2]:51820', '[2001:DB8:0:0:0:0:0:2]:1']) {
    const f = vpnFill(model(gw('r1', '203.0.113.2/30', 'lan1', wg(`endpoint: "${e}"`)), R2), 'r1', 0);
    assert.deepEqual(f, { peer: 'r2', values: [{ key: 'allowed_ips', from: 'r2', prefixes: REMOTE, now: 'empty' }] }, e);
  }
});

test('what is written now: the same prefixes in another order and spelling are the same, others are others', () => {
  const now = (l) => vpnFill(model(gw('r1', '203.0.113.2/30', 'lan1', wg(`endpoint: "198.51.100.2:1", allowed_ips: [${l}]`)), R2), 'r1', 0).values[0].now;
  assert.equal(now('"2001:db8:2:0::/48", 10.9.0.0/16, 10.2.0.0/24'), 'same');
  assert.equal(now('10.9.0.0/16, 10.2.0.0/24'), 'other');
  assert.equal(now('10.9.0.0/16, 10.2.0.0/24, "2001:db8:2::/48", 0.0.0.0/0'), 'other');
});

test('no proposal, with the reason, when the other end or its networks are not certain', () => {
  const plain = (id, ip, more = '') => `  - {id: ${id}, type: router, ${more}interfaces: [{id: wan, ip: ${ip}}]}\n`;
  const why = (peer, ...others) => vpnFill(model(gw('r1', '203.0.113.2/30', 'lan1', ipsec(peer)), ...others), 'r1', 0).why;
  assert.match(why('ike_version: 2', R2), /Enter the remote peer first/);
  assert.match(why('remote: 198.51.100.9', R2), /No device of the model has the address 198\.51\.100\.9/);
  assert.match(why('remote: 203.0.113.2', R2), /of r1 itself/);
  assert.match(why('remote: 198.51.100.2', plain('x', '198.51.100.2/30')), /x, which has no VPN/);
  assert.match(why('tunnel: t0, remote: 198.51.100.2', R2), /routes decide/);
  // a name is not resolved, not even one that is a device's id, label or hostname
  assert.match(why('remote: r2', gw('r2', '198.51.100.2/30', 'lan2', '', 'label: r2\n    hostname: r2')), /is a name/);
  // the same address in two VRFs: never the first one, with or without a VPN there
  assert.match(why('remote: 198.51.100.2', R2, `  - {id: a, type: router, interfaces: [{id: wan, ip: 198.51.100.2/30, vrf: blue}]}\n`), /2 devices have the address/);
});

test('a list that would be cut is no proposal; 64 networks are', () => {
  const many = (n) => vpnFill(model(gw('r1', '203.0.113.2/30', 'lan1', wg('endpoint: "198.51.100.2:1"')), gw('r2', '198.51.100.2/30', Array.from({ length: n }, (_, k) => `10.20.${k}.0/24`).join(', '))), 'r1', 0);
  assert.equal(many(64).values[0].prefixes.length, 64);
  assert.match(many(65).why, /protects 65 networks; a peer takes at most 64/);
});

test('no such device, VPN or peer', () => {
  const m = model(gw('r1', '203.0.113.2/30', 'lan1', ipsec('remote: 198.51.100.2')), R2);
  for (const [d, k] of [['nope', 0], ['r2', 0], ['r1', 1], ['r1', -1]]) assert.match(vpnFill(m, d, k).why, /no such peer/);
});

test('the proposal, written, is valid', () => {
  const f = vpnFill(model(gw('r1', '203.0.113.2/30', 'lan1', ipsec('remote: 198.51.100.2')), R2), 'r1', 0);
  const list = (k) => JSON.stringify(f.values[k].prefixes);
  const m = model(gw('r1', '203.0.113.2/30', 'lan1', ipsec(`remote: 198.51.100.2, local_subnets: ${list(0)}, remote_subnets: ${list(1)}`)), R2);
  assert.deepEqual(vpnFill(m, 'r1', 0).values.map((v) => v.now), ['same', 'same']);
});
