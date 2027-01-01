/**
 * VPN settings that don't match (analysis/tunnel-settings.ts): one rule for the check `vpn-peer-mismatch`, Trace path and the
 * simulation's key exchange. Each case asks all three and expects the same answer, and the same words.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { example, load, model, publicExampleNames } from './helpers.mjs';

const { checkCommunication } = load('analysis/communication.js');
const { runChecks } = load('analysis/checks.js');
const { Simulation } = load('analysis/sim/simulation.js');
const { tunnelMismatches, comparablePairs } = load('analysis/tunnel-settings.js');

const ID = 'vpn-peer-mismatch';
const vpn = (tech, block) => (block === null ? '' : `services: {vpn: {operation: site_to_site, technology: ${tech}, tunnels: [t], protected: [10.0.0.0/8], ${tech}: {${block}}}}, `);
/** a — r — b, with a host behind each gateway and a tunnel between them */
const NET = (protocol, a, b, more = '') => `netatlas: 1
title: t
devices:
  - {id: ha, type: server, interfaces: [{id: e, ip: 10.1.0.10/24}], routes: [{prefix: 0.0.0.0/0, via: 10.1.0.1}]}
  - {id: a, type: router, ${vpn(protocol, a)}interfaces: [{id: w, ip: 192.0.2.1/30}, {id: l, ip: 10.1.0.1/24}], logical_interfaces: [{id: t, type: tunnel, ip: 10.9.0.1/30, source: w, destination: 198.51.100.1}], routes: [{prefix: 198.51.100.0/30, via: 192.0.2.2}, {prefix: 10.2.0.0/24, via: 10.9.0.2}]}
  - {id: r, type: router, interfaces: [{id: x, ip: 192.0.2.2/30}, {id: y, ip: 198.51.100.2/30}]}
  - {id: b, type: router, ${vpn(protocol, b)}interfaces: [{id: w, ip: 198.51.100.1/30}, {id: l, ip: 10.2.0.1/24}], logical_interfaces: [{id: t, type: tunnel, ip: 10.9.0.2/30, source: w, destination: 192.0.2.1}], routes: [{prefix: 192.0.2.0/30, via: 198.51.100.2}, {prefix: 10.1.0.0/24, via: 10.9.0.1}]}
  - {id: hb, type: server, interfaces: [{id: e, ip: 10.2.0.10/24}], routes: [{prefix: 0.0.0.0/0, via: 10.2.0.1}]}
links: [{id: l1, a: "ha:e", b: "a:l"}, {id: l2, a: "a:w", b: "r:x"}, {id: l3, a: "r:y", b: "b:w"}, {id: l4, a: "b:l", b: "hb:e"}]
relations: [{id: v, protocol: ${protocol}, endpoints: ["a:t", "b:t"]${more}}]
`;
const ipsec = (a, b) => NET('ipsec', `peers: [{name: b, tunnel: t, ${a}}]`, `peers: [{name: a, tunnel: t, ${b}}]`);

/** The findings, the verdicts of both directions, the pings and what the simulation wrote, for one model. */
function ask(text, seconds = 60) {
  const m = model(text);
  const s = new Simulation(m);
  s.runTo(seconds * 1000);
  const ways = [['ha', 'hb', '10.2.0.10'], ['hb', 'ha', '10.1.0.10']].map(([from, to, address]) => {
    const c = checkCommunication(m, { from, to, service: 'icmp' });
    const p = s.sendTest({ from, to: address, kind: 'icmp' });
    s.runTo(s.now + 10000);
    return { c, ping: typeof p !== 'string' && p.ok };
  });
  return { m, s, log: s.events().map((e) => e.detail).join('\n'), ways, found: runChecks(m).filter((f) => f.check === ID) };
}

/** Does the tunnel carry traffic, by all three; `why`: the words they give when it doesn't. */
function expect(name, text, works, why) {
  const x = ask(text);
  for (const w of x.ways) assert.deepEqual([w.ping, w.c.verdict], [works, works ? 'satisfied' : 'violated'], `${name}: ${w.c.headline}`);
  assert.equal(x.found.length > 0, !works, `${name}: ${x.found.map((f) => f.message).join('; ')}`);
  if (!works) {
    assert.ok(x.found.some((f) => why.test(f.message)), `${name}: ${x.found.map((f) => f.message).join('; ')}`);
    for (const w of x.ways) assert.match(JSON.stringify(w.c.trace.paths), why, name);
    assert.match(x.log, why, `${name}: the log`);
  }
  return x;
}

const BASE = 'ike_version: 2, auth: psk, psk: "vault:v#k", encryption: aes-256-gcm, dh_group: 19';
const CBC = 'ike_version: 2, auth: psk, psk: "vault:v#k", encryption: aes-256-cbc, integrity: sha-256, dh_group: 19';
const CERT = 'ike_version: 2, auth: certificate, certificate: "vault:v#c", encryption: aes-256-gcm, dh_group: 19';

test('settings that both ends write and that can’t agree refuse the tunnel: the check, Trace path and IKE say the same', () => {
  let n = 0;
  for (const [name, a, b, why, answer] of [
    ['IKE version', BASE, BASE.replace('version: 2', 'version: 1'), /the key exchange is IKEv2 on a, IKEv1 on b/, 'INVALID_MAJOR_VERSION'],
    ['cipher', BASE, BASE.replace('256', '128'), /the key exchange’s encryption is AES-256-GCM on a, AES-128-GCM on b/, 'NO_PROPOSAL_CHOSEN'],
    ['integrity', CBC, CBC.replace('sha-256', 'sha-1'), /the key exchange’s integrity is SHA-256 on a, SHA-1 on b/, 'NO_PROPOSAL_CHOSEN'],
    ['DH group', BASE, BASE.replace('19', '14'), /the DH group is 19 \(ECP-256\) on a, 14 \(MODP-2048\) on b/, 'NO_PROPOSAL_CHOSEN'],
    ['authentication', BASE, CERT, /the authentication is Pre-shared key on a, Certificate on b/, 'AUTHENTICATION_FAILED'],
    ['identity b gives', `${BASE}, remote_id: b.example`, `${BASE}, local_id: other.example`, /a expects another identity \(remote_id\) than b gives \(local_id\)/, 'AUTHENTICATION_FAILED'],
    ['identity a gives', `${BASE}, local_id: 192.0.2.1`, `${BASE}, remote_id: 192.0.2.9`, /b expects another identity \(remote_id\) than a gives \(local_id\)/, 'AUTHENTICATION_FAILED'],
    ['data cipher', `${BASE}, esp_encryption: aes-128-gcm`, BASE, /the data’s encryption is AES-128-GCM on a, AES-256-GCM on b/, 'NO_PROPOSAL_CHOSEN'],
    ['data integrity', `${BASE}, esp_encryption: aes-256-cbc, esp_integrity: sha-256`, `${BASE}, esp_encryption: aes-256-cbc, esp_integrity: sha-512`, /the data’s integrity is SHA-256 on a, SHA-512 on b/, 'NO_PROPOSAL_CHOSEN'],
    ['subnets', `${BASE}, local_subnets: [10.1.0.0/24]`, `${BASE}, remote_subnets: [10.7.0.0/24, 10.8.0.0/24]`, /the local subnets of a and the remote subnets b names for it have no address in common/, 'TS_UNACCEPTABLE'],
    ['PFS with IKEv1', `${BASE.replace('version: 2', 'version: 1')}, pfs: 19`, `${BASE.replace('version: 2', 'version: 1')}, pfs: "off"`, /the PFS group is 19 \(ECP-256\) on a, Off on b/, 'NO_PROPOSAL_CHOSEN'],
  ]) {
    const x = expect(name, ipsec(a, b), false, why);
    assert.match(x.log, new RegExp(`b refuses a's IKE_(SA_INIT|AUTH) \\(${answer}\\)`), name);
    assert.ok(!x.s.events().some((e) => e.protocol === 'ipsec' && /Established/.test(e.detail)), `${name}: never established`);
    n++;
  }
  assert.equal(n, 11);
});

test('what one end leaves open, or both write in other words, refuses nothing', () => {
  let n = 0;
  for (const [name, a, b] of [
    ['the same', BASE, BASE],
    ['one end writes nothing of it', 'auth: psk, psk: "vault:v#k"', CBC],
    // (two vaults may keep one secret under different names)
    ['other key references', BASE, BASE.replace('vault:v#k', 'vault:other/k')],
    ['an identity only one end writes', `${BASE}, remote_id: b.example`, BASE],
    ['a name in other letters', `${BASE}, remote_id: B.Example`, `${BASE}, local_id: b.example`],
    ['an IPv6 address in another spelling', `${BASE}, remote_id: "2001:db8::1"`, `${BASE}, local_id: "2001:0db8:0:0::1"`],
    ['a subject in the other order', `${CERT}, remote_id: "CN=b, O=Example"`, `${CERT}, local_id: "O=Example,CN=b"`],
    ['a certificate’s other field', `${CERT}, remote_id: "CN=b"`, `${CERT}, local_id: b.example`],
    ['the data cipher written out on one end', `${BASE}, esp_encryption: aes-256-gcm`, BASE],
    ['subnets that meet', `${BASE}, local_subnets: [10.1.0.0/24, 10.3.0.0/24]`, `${BASE}, remote_subnets: [10.1.0.0/16]`],
    ['other lifetimes', `${BASE}, ike_lifetime: 28800, dpd_interval: 10`, `${BASE}, ike_lifetime: 3600, dpd_interval: 30`],
  ]) {
    expect(name, ipsec(a, b), true);
    n++;
  }
  assert.equal(n, 11);
});

test('two ends that both wait for the peer are found by the check too', () => {
  const x = expect('both respond', ipsec(`${BASE}, initiate: respond`, `${BASE}, initiate: respond`), false, /both wait for the other to start the connection/);
  assert.deepEqual(x.found.map((f) => f.at), [{ ref: 'device:a', field: 'services.vpn.ipsec.peers[0].initiate' }]);
});

test('another PFS group lets an IKEv2 tunnel come up, and fails when the traffic keys are renewed', () => {
  const x = ask(ipsec(`${BASE}, pfs: 19`, `${BASE}, pfs: 20`));
  assert.deepEqual(x.ways.map((w) => [w.ping, w.c.verdict]), [[true, 'satisfied'], [true, 'satisfied']]);
  assert.deepEqual(x.found.map((f) => f.message), ['tunnel v: the PFS group is 19 (ECP-256) on a, 20 (ECP-384) on b: the tunnel comes up, and ends when its traffic keys are to be renewed']);
  const run = (b) => {
    const s = new Simulation(model(ipsec(`${BASE}, pfs: 19`, `${BASE}, pfs: ${b}`).replace('id: v, protocol: ipsec', 'id: v, protocol: ipsec, simulation: {child_lifetime: 120s, rekey_margin: 20s}')));
    s.runTo(200000);
    return s.events().map((e) => e.detail).join('\n');
  };
  const bad = run(20);
  assert.match(bad, /refuses .*CREATE_CHILD_SA \(NO_PROPOSAL_CHOSEN\): the PFS group is/);
  assert.match(bad, /rekey failed \(NO_PROPOSAL_CHOSEN: the PFS group is/);
  assert.match(bad, /lifetime .* ended without a rekey/);
  assert.doesNotMatch(run(19), /rekey failed|without a rekey/);
});

test('the remedy names the setting and opens it; no text quotes a key, a reference or an identity', () => {
  const x = ask(ipsec(`${BASE.replace('vault:v#k', 'vault:SECRETREF')}, remote_id: hidden-one.example`, `${BASE}, local_id: hidden-two.example`));
  const r = x.ways[0].c.remedies[0];
  assert.deepEqual(r, { way: 'there', text: 'Make the two ends of v agree: a expects another identity (remote_id) than b gives (local_id)', at: { ref: 'device:a', field: 'services.vpn.ipsec.peers[0].remote_id' } });
  assert.deepEqual(x.found.map((f) => f.at), [r.at]);
  for (const t of [JSON.stringify(x.found), JSON.stringify(x.ways.map((w) => [w.c.headline, w.c.remedies, w.c.trace.paths])), x.log]) assert.doesNotMatch(t, /SECRETREF|hidden-/);
});

test('WireGuard: the port an endpoint names against the port the other end listens on', () => {
  const KEY = 'xTIBA5rboUvnH4htodjb6e697QjLERt1NAB4mZqp8Dg=';
  const wg = (port, endpoint) => `private_key: "vault:w#k"${port ? `, listen_port: ${port}` : ''}, peers: [{public_key: "${KEY}", allowed_ips: [10.0.0.0/8]${endpoint ? `, endpoint: "${endpoint}"` : ''}}]`;
  const net = (a, b) => NET('wireguard', a, b);
  const [A, B] = ['192.0.2.1', '198.51.100.1'];
  expect('both wrong', net(wg(51820, `${B}:51821`), wg(51820, `${A}:51822`)), false, /a sends to UDP 51821 of b, which listens on 51820, and b sends to UDP 51822 of a, which listens on 51820/);
  expect('right', net(wg(51820, `${B}:51820`), wg(51820, `${A}:51820`)), true);
  // (the end with the right port opens it; the other answers where it was heard)
  expect('one right', net(wg(51820, `${B}:51821`), wg(51820, `${A}:51820`)), true);
  expect('no port stated', net(wg(0, `${B}:51821`), wg(0, `${A}:51822`)), true);
  expect('a name says nothing', net(wg(51820, 'b.example:9'), wg(51820, `${A}:51822`)), true);
  expect('an address of nobody may be a NAT’s', net(wg(51820, '203.0.113.9:9'), wg(51820, `${A}:51822`)), true);
});

test('a hub’s peers are compared each with its own spoke, and only when their addresses say which is whose', () => {
  const peer = (name, remote, dh) => `{name: ${name}, tunnel: t, ike_version: 2, auth: psk, psk: "vault:v#k", encryption: aes-256-gcm, dh_group: ${dh}${remote ? `, remote: ${remote}` : ''}}`;
  const hub = (peers) => model(NET('ipsec', `peers: [${peers}]`, `peers: [${peer('hub', '192.0.2.1', 19)}]`)
    .replace('links: [', '  - {id: c, type: router, services: {vpn: {operation: site_to_site, technology: ipsec, tunnels: [t], protected: [10.0.0.0/8], ipsec: {peers: [' + peer('hub', '192.0.2.1', 14) + ']}}}, interfaces: [{id: w, ip: 203.0.113.1/30}], logical_interfaces: [{id: t, type: tunnel, ip: 10.9.0.6/30, source: w, destination: 192.0.2.1}]}\nlinks: [')
    .replace('endpoints: ["a:t", "b:t"]', 'endpoints: ["a:t", "b:t", "c:t"]'));
  const say = (m) => comparablePairs(m, m.relations[0]).map(([x, y]) => [x, y, tunnelMismatches(m, m.relations[0], x, y).length]);
  assert.deepEqual(say(hub(`${peer('b', '198.51.100.1', 19)}, ${peer('c', '203.0.113.1', 14)}`)), [['a', 'b', 0], ['a', 'c', 0]]);
  assert.deepEqual(say(hub(`${peer('b', '198.51.100.1', 19)}, ${peer('c', '203.0.113.1', 19)}`)), [['a', 'b', 0], ['a', 'c', 1]]);
  // (one peer without an address: whose it is, nobody says)
  const open = hub(peer('any', '', 20));
  assert.deepEqual([tunnelMismatches(open, open.relations[0], 'a', 'b'), tunnelMismatches(open, open.relations[0], 'a', 'c')], [[], []]);
});

test('the public examples have peers that are compared, and they agree', () => {
  let compared = 0;
  for (const name of publicExampleNames) {
    const m = model(example(name));
    for (const r of m.relations) for (const [a, b] of r.category === 'tunnel' ? comparablePairs(m, r) : []) {
      assert.deepEqual(tunnelMismatches(m, r, a, b), [], `${name}: ${r.id}`);
      compared++;
    }
  }
  assert.ok(compared >= 2, `${compared} compared`);
});
