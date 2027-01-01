// A remedy of Trace path opens the form at the setting it names: a NAT's rules or its switch, and the setting of the right
// VPN peer, with the focus in it (headless Chrome through the DevTools protocol; skipped without one).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { root, jsLiteral, load, model } from './helpers.mjs';
import { findBrowser } from '../scripts/browser-selftest.mjs';
import { openPage } from '../scripts/cdp.mjs';

const { checkCommunication } = load('analysis/communication.js');
const skip = findBrowser() ? false : 'no Chromium-based browser found (set NETATLAS_BROWSER)';

const peer = (name, tunnel, remote) => `{name: ${name}, tunnel: ${tunnel}, auth: psk, psk: "vault:v#k", remote: ${remote}, initiate: respond}`;
const vpn = (tunnels, ...peers) => `services: {vpn: {operation: site_to_site, technology: ipsec, tunnels: [${tunnels}], protected: [10.9.9.0/24], ipsec: {peers: [${peers.join(', ')}]}}}`;
// (r1's first peer is another one: the remedy means the second)
const WAIT = `netatlas: 1
title: t
devices:
  - {id: r1, type: router, ${vpn('t, t9', peer('other', 't9', '203.0.113.9'), peer('mine', 't', '198.51.100.2'))}, interfaces: [{id: w, ip: 198.51.100.1/30}], logical_interfaces: [{id: t, type: tunnel, ip: 10.250.0.1/30, source: w, destination: 198.51.100.2}, {id: t9, type: tunnel, ip: 10.250.9.1/30, source: w, destination: 203.0.113.9}]}
  - {id: r2, type: router, ${vpn('t', peer('p', 't', '198.51.100.1'))}, interfaces: [{id: w, ip: 198.51.100.2/30}], logical_interfaces: [{id: t, type: tunnel, ip: 10.250.0.2/30, source: w, destination: 198.51.100.1}]}
links: [{id: l, a: "r1:w", b: "r2:w"}]
relations: [{id: v, protocol: ipsec, endpoints: ["r1:t", "r2:t"]}]
`;
// (settings of the two ends that don't agree, each in the second peer: one in sight, one in a fold; and WireGuard's endpoints)
const DIFFER = (r1, r2) => WAIT.replace(/, initiate: respond/g, '').replace('remote: 198.51.100.2}', `remote: 198.51.100.2, ${r1}}`).replace('remote: 198.51.100.1}', `remote: 198.51.100.1, ${r2}}`);
const wg = (endpoint) => `services: {vpn: {operation: site_to_site, technology: wireguard, tunnels: [t], protected: [10.9.9.0/24], wireguard: {private_key: "vault:w#k", listen_port: 51820, peers: [{public_key: xTIBA5rboUvnH4htodjb6e697QjLERt1NAB4mZqp8Dg=, endpoint: "${endpoint}", allowed_ips: [10.0.0.0/8]}]}}}`;
const WG = WAIT.replace(/services: \{vpn.*?\]\}\}\}/, wg('198.51.100.2:9')).replace(/services: \{vpn: \{operation: site_to_site, technology: ipsec.*?\]\}\}\}/, wg('198.51.100.1:9')).replace('protocol: ipsec', 'protocol: wireguard');
const NAT = (on, source) => `netatlas: 1
title: t
networks: [{id: home, cidr: 192.168.1.0/24}]
devices:
  - {id: c, type: server, interfaces: [{id: e, ip: 192.168.1.10/24}], routes: [{prefix: 0.0.0.0/0, via: 192.168.1.1}]}
  - {id: hr, type: router, services: {nat: {${on}}}, interfaces: [{id: wan, ip: 198.51.100.2/30}, {id: lan, ip: 192.168.1.1/24}], nat_rules: [{id: nat-1, nat-type: SNAT, s-host: ${source}, d-host: ANY, translation-ip: wan, p-type: ANY, network-interface: lan}]}
  - {id: s, type: server, interfaces: [{id: e, ip: 198.51.100.1/30}], routes: [{prefix: 0.0.0.0/0, via: 198.51.100.2}]}
links: [{id: l1, a: "c:e", b: "hr:lan"}, {id: l2, a: "hr:wan", b: "s:e"}]
`;

test('a remedy opens the form at the setting it names, with the focus in it', { skip }, async () => {
  const page = await openPage(pathToFileURL(join(root, 'build', 'netatlas-test.html')).href, { width: 1440, height: 900 });
  try {
    for (const [name, text, from, to, says, where] of [
      ['two peers that wait', WAIT, 'r1:t', 'r2:t', /^Let one end of the tunnel start/, /"r1".*"peers",1,"initiate"/],
      ['another DH group', DIFFER('dh_group: 14', 'dh_group: 19'), 'r1:t', 'r2:t', /^Make the two ends of v agree/, /"r1".*"peers",1,"dh_group"/],
      ['another identity, in a fold', DIFFER('remote_id: a.example', 'local_id: b.example'), 'r1:t', 'r2:t', /^Make the two ends of v agree/, /"r1".*"peers",1,"remote_id"/],
      ['another data cipher, in a fold', DIFFER('esp_encryption: aes-128-gcm', 'esp_encryption: aes-256-gcm'), 'r1:t', 'r2:t', /^Make the two ends of v agree/, /"r1".*"peers",1,"esp_encryption"/],
      ['WireGuard ports', WG, 'r1:t', 'r2:t', /^Make the two ends of v agree/, /"r1".*"wireguard","peers",0,"endpoint"/],
      ['a NAT row without a source', NAT('enabled: true', 'ANY'), 'c', 's', /^Complete the row nat-1/, /"hr".*Configure NAT rules/],
      ['a NAT not stated to be on', NAT('', 'home'), 'c', 's', /^Turn hr’s NAT on or off/, /"hr".*Turn on/],
    ]) {
      const m = model(text);
      const fix = checkCommunication(m, { from, to, service: 'icmp' }).remedies.find((r) => says.test(r.text));
      assert.ok(fix && fix.at.field, `${name}: a remedy that names a field`);
      assert.equal(await page.eval(`netatlas.loadText(${jsLiteral(text)}, 'x.yaml', 'file'), !!netatlas.session`), true, name);
      await page.settle(150);
      await page.eval(`(async () => { await netatlas.openInEdit(${jsLiteral(fix.at.ref)}, ${jsLiteral(fix.at.field)}); return true; })()`);
      await page.settle(150);
      const got = await page.eval(`(() => { const a = document.activeElement; const d = document.querySelector('#side-body h3'); return JSON.stringify([${jsLiteral(fix.at.ref.slice(7))}, d && d.textContent, a.dataset.p || a.textContent, a.closest('#side-body') !== null && a.checkVisibility()]); })()`);
      const [dev, title, at, shown] = JSON.parse(got);
      assert.ok(shown, `${name}: the focus is in the form: ${got}`);
      assert.ok(String(title).includes(dev), `${name}: ${got}`);
      assert.match(JSON.stringify(dev) + at, where, name);
    }
  } finally {
    await page.close();
  }
});
