// The routing, VPN, NAT, Layer 2 and fabric fields of the Edit form (headless Chrome through the DevTools protocol;
// skipped without one): what shows where, that nothing is written until a value is, and that a block goes with its last value.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { root, jsLiteral } from './helpers.mjs';
import { findBrowser } from '../scripts/browser-selftest.mjs';
import { openPage } from '../scripts/cdp.mjs';

const url = pathToFileURL(join(root, 'build', 'netatlas-test.html')).href;
const skip = findBrowser() ? false : 'no Chromium-based browser found (set NETATLAS_BROWSER)';

const ROUTING = `netatlas: 1
title: routing forms
devices:
  - id: r1
    type: router
    router_id: 10.255.0.1
    interfaces:
      - {id: ge0, ip: [10.0.0.1/30, 10.0.1.1/30]}
      - {id: ge1, ip: 10.1.0.1/24, protocols: {hsrp: {group: 10, virtual_ip: 10.1.0.254}}}
    logical_interfaces: [{id: lo0, type: loopback, ip: 10.255.0.1/32}]
    protocols: {ospf: {}, bgp: {asn: 65000}, hsrp: {}}
  - id: r2
    type: router
    router_id: 10.255.0.2
    interfaces: [{id: ge0, ip: 10.0.0.2/30}]
    protocols: {ospf: {}, bgp: {asn: 65001}}
links: [{id: l1, a: "r1:ge0", b: "r2:ge0"}]
relations:
  - {id: o1, protocol: ospf, endpoints: ["r1:ge0", "r2:ge0"]}
  - {id: b1, protocol: bgp, endpoints: ["r1:ge0", "r2:ge0"]}
`;

async function open(yaml, width = 1440, height = 900) {
  const page = await openPage(url, { width, height });
  await page.eval(`localStorage.clear(), sessionStorage.clear(), netatlas.loadText(${jsLiteral(yaml)}, 'forms.yaml', 'file'), true`);
  await page.settle(200);
  const errors = await page.eval(`netatlas.mdoc.errors.map((e) => e.path + ': ' + e.message).join(' | ')`);
  if (errors) await page.close(); // (a page left open would keep the run waiting)
  assert.equal(errors, '', 'the model opened without errors');
  return page;
}
const select = async (page, ref) => {
  await page.eval(`(() => { for (const k of ['config', 'ifaces', 'routing', 'netservices', 'vpn']) netatlas.editor.open.add('grp|' + k); netatlas.select(${jsLiteral(ref)}, true); netatlas.regionTabs.reveal('inspector'); return true; })()`);
  await page.settle(80);
};
const set = async (page, sel, value) => {
  assert.ok(await page.eval(`(() => { const c = document.querySelector(${jsLiteral('#side-body ' + sel)}); if (!c) return false; c.focus(); if (c.type === 'checkbox') c.checked = ${jsLiteral(value)}; else c.value = ${jsLiteral(value)}; c.dispatchEvent(new Event('change', { bubbles: true })); return true; })()`), `no control ${sel}`);
  await page.settle(60);
};
const has = (page, sel) => page.eval(`!!document.querySelector(${jsLiteral('#side-body ' + sel)})`);
const text = (page) => page.eval(`netatlas.exportText().split('\\nlayout:')[0]`);
/** the control of a path that ends in these keys, inside a scope */
const at = (scope, ...keys) => `${scope} [data-p$='${JSON.stringify(keys).slice(1)}']`;
const iface = (id) => `[data-iface="${id}"]`;

test('OSPF at an interface, a redundancy group’s rare fields and a BGP peer address', { skip, timeout: 60000 }, async () => {
  const page = await open(ROUTING);
  try {
    await select(page, 'device:r1');
    const before = await text(page);
    const area = at(iface('lo0'), 'protocols', 'ospf', 'area');
    assert.ok(await has(page, area), 'a loopback without a relation has its area');
    assert.ok(!(await has(page, at(iface('ge0'), 'protocols', 'ospf', 'area'))), 'where a relation ends, the relation says it');
    await set(page, area, '0');
    assert.match(await text(page), /id: lo0[^\n]*protocols: \{ ?ospf: \{ ?area: /);
    await set(page, at(iface('lo0'), 'protocols', 'ospf', 'passive'), 'true');
    await set(page, area, '');
    await set(page, at(iface('lo0'), 'protocols', 'ospf', 'passive'), '');
    assert.equal(await text(page), before, 'the block goes with its last value');

    // the group's timers are behind More…, whose line counts them; the tracked interface is chosen
    const hsrp = `${iface('ge1')} [data-svc="hsrp"]`;
    assert.ok(await has(page, `${hsrp} > [data-rare]:not([open]) [data-p$='"hello"]']`));
    await page.eval(`document.querySelector(${jsLiteral(`#side-body ${hsrp} > [data-rare] > summary`)}).click(), true`);
    await page.settle(50);
    await set(page, `${hsrp} [data-p$='"track"]']`, 'ge0');
    assert.equal(await page.eval(`document.querySelector(${jsLiteral(`#side-body ${hsrp} > [data-rare] > summary`)}).textContent`), 'More… · 1 set');
    assert.match(await text(page), /track: ge0/);
    assert.equal(await page.eval(`netatlas.mdoc.errors.length`), 0);

    await select(page, 'relation:b1');
    assert.ok(await has(page, '[data-group="endpoint-params"] .ep-more [data-param="peer-address"]'), 'r1 has several addresses');
  } finally {
    await page.close();
  }
});

const VPN = `netatlas: 1
title: vpn forms
devices:
  - id: gw
    type: vpn_gateway
    interfaces: [{id: wan, ip: 203.0.113.2/30}, {id: lan, ip: 10.1.0.1/24}]
    logical_interfaces:
      - {id: tun0, type: tunnel, ip: 10.9.0.1/30, source: wan, destination: 198.51.100.2}
      - {id: wg0, type: tunnel, ip: 10.8.0.1/24, source: wan, destination: 198.51.100.6}
    services:
      vpn:
        operation: site_to_site
        technology: ipsec
        tunnels: [tun0, wg0]
        protected: [10.1.0.0/24]
        ipsec:
          peers:
            - {name: b1, tunnel: tun0, ike_version: "2", auth: psk, psk: "vault:vpn/b1", encryption: aes-256-gcm, dh_group: "19", ike_lifetime: 28800}
`;

test('the IPsec peer folds what is rare, a second technology has its own card, a peer decides the tunnel mode', { skip, timeout: 60000 }, async () => {
  const page = await open(VPN);
  try {
    await select(page, 'device:gw');
    const peer = '[data-vpn-params="ipsec"] [data-vpn-peer="0"]';
    const inFold = (name, key) => has(page, `${peer} [data-vpn-fold="${name}"] [data-p$='"${key}"]']`);
    for (const k of ['ike_lifetime', 'ipsec_lifetime', 'pfs', 'dpd_interval', 'initiate', 'local_id', 'remote_id']) assert.ok(await inFold('more', k), `${k} is under More…`);
    assert.ok(!(await has(page, at(peer, 'ca'))), 'no CA with a pre-shared key');
    assert.equal(await page.eval(`document.querySelector('#side-body ${peer} [data-vpn-fold="more"] > summary').textContent`), 'More… · 1 set');

    // the data's own cipher: its integrity shows only with a CBC cipher
    assert.ok(await inFold('data', 'esp_encryption'));
    assert.ok(!(await inFold('data', 'esp_integrity')));
    await set(page, at(peer, 'esp_encryption'), 'aes-256-cbc');
    assert.ok(await inFold('data', 'esp_integrity'));
    await set(page, at(peer, 'esp_encryption'), '');

    // a certificate brings the CA and the identities into sight
    await set(page, at(peer, 'auth'), 'certificate');
    assert.ok(await has(page, at(peer, 'ca')));
    assert.ok(!(await inFold('more', 'remote_id')) && (await has(page, at(peer, 'remote_id'))));
    await set(page, at(peer, 'auth'), 'psk');

    // the tunnel mode says what the peer decides; the other tunnel says nothing
    const mode = (id) => page.eval(`document.querySelector('#side-body [data-iface="${id}"] [data-p$=\\'"tunnel_mode"]\\'] option').textContent`);
    assert.equal(await mode('tun0'), 'Automatic: IPsec');
    assert.equal(await mode('wg0'), '(not stated)');

    await set(page, at('', 'second_technology'), 'wireguard');
    assert.ok(await has(page, 'details[data-vpn-params="wireguard"]') && (await has(page, 'details[data-vpn-params="ipsec"]')), 'a card each');
    await set(page, '[data-vpn-params="wireguard"] [data-p$=\'"wireguard","tunnel"]\']', 'wg0');
    assert.equal(await mode('wg0'), 'Automatic: WireGuard');
    assert.equal(await page.eval(`netatlas.mdoc.errors.map((e) => e.message).join(' | ')`), '');
  } finally {
    await page.close();
  }
});

const L2 = `netatlas: 1
title: layer 2 forms
devices:
  - id: acc
    type: switch
    settings: {l2: {stp_mode: mstp}}
    interfaces: [{id: p1, vlans: 10}, {id: p2}, {id: p3, vlans: [10, 20]}, {id: mgmt, admin_state: up, vlans: 10}]
    logical_interfaces: [{id: lag1, type: virtual, members: [p2], vlans: [10, 20]}]
  - id: core
    type: router
    router_id: 10.255.0.9
    protocols: {bgp: {asn: 65010}}
    interfaces: [{id: e1, ip: 10.7.0.1/24, vrf: red}, {id: e2, ip: 10.8.0.1/24, vrf: blue}]
`;

test('MST rows, an out-of-band port, a voice VLAN, a static aggregate and the VRFs in use', { skip, timeout: 60000 }, async () => {
  const page = await open(L2);
  try {
    await select(page, 'device:acc');
    for (const id of ['mst_region', 'mst_instances', 'mst_revision']) assert.ok(await has(page, `[data-group="config"] [data-cfg-id="l2.${id}"]`), `${id} shows with MSTP`);
    assert.ok(await has(page, '[data-group="config"] .cfg-more [data-cfg-id="l2.mst_revision"]'));
    assert.ok(await has(page, at(iface('p1'), 'voice_vlan')), 'an access port');
    assert.ok(!(await has(page, at(iface("p3"), "voice_vlan"))), 'not a trunk');
    await set(page, at(iface('p1'), 'voice_vlan'), '20');
    await set(page, at(iface('lag1'), 'lacp'), 'static');

    // out of band: the VLANs go by hand, then it has an address
    await page.eval(`document.querySelector(${jsLiteral(`#side-body ${iface('mgmt')} [data-act="oob-port"]`)}).click(), true`);
    await page.settle(80);
    assert.match(await text(page), /management: \[mgmt\]/);
    assert.ok(await has(page, at(iface('mgmt'), 'vlans')), 'a VLAN that is written stays in sight, with its error');
    await page.eval(`(() => { const d = netatlas.mdoc; d.remove(d.portPathOf('acc', 'mgmt').concat('vlans')); netatlas.select('device:acc', true); return true; })()`);
    await select(page, 'device:acc');
    assert.ok(await has(page, `${iface('mgmt')} [data-p$='"ip"]']`) && !(await has(page, at(iface('mgmt'), 'vlans'))));
    assert.equal(await page.eval(`netatlas.mdoc.errors.map((e) => e.message).join(' | ')`), '');
    await page.eval(`document.querySelector(${jsLiteral(`#side-body ${iface('mgmt')} [data-act="oob-port"]`)}).click(), true`);
    await page.settle(80);
    assert.doesNotMatch(await text(page), /management:/, 'the list goes with its last port');

    // the VRFs its interfaces are in, each with what a generator derives
    await select(page, 'device:core');
    const before = await text(page);
    const vrf = (n, k) => `[data-cfg-vrf="${n}"] [data-vrf-key="${k}"]`;
    assert.equal(await page.eval(`[...document.querySelectorAll('#side-body [data-cfg-vrf]')].map((x) => x.dataset.cfgVrf).join()`), 'blue,red');
    assert.equal(await page.eval(`document.querySelector('#side-body ${vrf('red', 'rd')}').placeholder`), 'automatic: 10.255.0.9:2');
    assert.doesNotMatch(await page.eval(`document.querySelector('#side-body ${vrf('red', 'import')}').placeholder`), /automatic/, 'a target is never derived from the position');
    await set(page, vrf('red', 'import'), '65010:7, 65010:8');
    assert.match(await text(page), /vrfs:\s+- \{ ?name: red, import: \["?65010:7"?, "?65010:8"?\] ?\}/);
    // (mgmt of acc is a switch port again, which needs its VLANs)
    assert.equal(await page.eval(`netatlas.mdoc.errors.filter((e) => !/"mgmt" of switch "acc" needs its VLANs/.test(e.message)).map((e) => e.message).join(' | ')`), '');
    await set(page, vrf('red', 'import'), '');
    assert.equal(await text(page), before, 'the row goes with its last value');
  } finally {
    await page.close();
  }
});

const leaf = (n) => `  - id: leaf${n}
    type: switch
    layer3: true
    router_id: Lo0
    protocols: {bgp: {asn: 65000}}
    interfaces: [{id: Et1}, {id: Et2}, {id: Et3}]
    logical_interfaces:
      - {id: Lo0, type: loopback, ip: 10.255.0.${n}/32}
      - {id: Lo1, type: loopback, ip: 10.255.1.9/32}
      - {id: Vx1, type: virtual}
      - {id: Po1, type: virtual, members: [Et1, Et2], vlans: [10, 4094]}
      - {id: Po3, type: virtual, members: [Et3], vlans: 10}
      - {id: Vlan10, type: virtual, vlan: 10, vrf: blue, ip: 10.10.0.1/24}
      - {id: Vlan4094, type: virtual, vlan: 4094, ip: 10.255.255.${n}/30}
`;
const FABRIC = `netatlas: 1
title: fabric forms
devices:
${leaf(1)}${leaf(2)}  - id: srv
    type: server
    interfaces: [{id: e1}, {id: e2}]
    logical_interfaces: [{id: bond0, type: virtual, members: [e1, e2], ip: 10.10.0.20/24}]
networks:
  - {id: tenant, cidr: 10.10.0.0/24, vlan: 10}
links:
  - {id: p1, a: "leaf1:Et1", b: "leaf2:Et1"}
  - {id: p2, a: "leaf1:Et2", b: "leaf2:Et2"}
  - {id: s1, a: "leaf1:Et3", b: "srv:e1"}
  - {id: s2, a: "leaf2:Et3", b: "srv:e2"}
relations:
  - {id: pair, protocol: mlag, endpoints: [leaf1, leaf2], over: [p1, p2]}
`;

test('a fabric: VTEP, VNIs and what follows from them, an anycast gateway, the MLAG pair, QoS and sFlow rows', { skip, timeout: 60000 }, async () => {
  const page = await open(FABRIC);
  const errs = () => page.eval(`netatlas.mdoc.errors.map((e) => e.path + ': ' + e.message).join(' | ')`);
  try {
    await select(page, 'network:tenant');
    assert.ok(!(await has(page, '[data-p$=\'"vni"]\']')), 'without a VTEP nobody is asked for a VNI');
    await select(page, 'device:leaf1');
    assert.ok(!(await has(page, at(iface('Vlan10'), 'anycast'))));
    assert.ok(!(await has(page, at(iface('Vlan10'), 'vtep_source'))), 'a VLAN interface is no VTEP');
    await set(page, at(iface('Vx1'), 'vtep_source'), 'Lo1');
    await set(page, at(iface('Vlan10'), 'anycast'), 'true');
    assert.match(await text(page), /id: Vlan10[^\n]*anycast: true/);
    assert.ok(await has(page, '[data-group="config"] .cfg-more [data-cfg-id="l3.anycast_mac"]'));

    // the VRF's distinguisher and targets follow from its VNI
    const vrf = (k) => `[data-cfg-vrf="blue"] [data-vrf-key="${k}"]`;
    const ph = (k) => page.eval(`document.querySelector(${jsLiteral('#side-body ' + vrf(k))}).placeholder`);
    await set(page, vrf('vni'), '50001');
    assert.equal(await ph('rd'), 'automatic: 10.255.0.1:50001');
    assert.equal(await ph('import'), 'automatic: 65000:50001');

    await select(page, 'network:tenant');
    await set(page, '[data-p$=\'"vni"]\']', '10010');
    assert.ok(await has(page, '[data-rare]:not([open]) [data-p$=\'"route_target"]\']'));
    assert.equal(await errs(), '');

    // the pair: what follows is read-only, for both
    await select(page, 'relation:pair');
    const facts = (id) => page.eval(`[...document.querySelectorAll('#side-body [data-mlag="${id}"] li')].map((x) => x.textContent).join(' | ')`);
    assert.equal(await facts('leaf1'), 'Peer link: Po1 | Interface to the peer: Vlan4094 | Address of the peer: 10.255.255.2 | Shared aggregates: Po3 (srv)');
    assert.match(await facts('leaf2'), /Address of the peer: 10\.255\.255\.1 /);
    assert.equal(await page.eval(`document.querySelectorAll('#side-body [data-mlag] :is(input, select)').length`), 0);
    const before = await text(page);
    await set(page, at('[data-group="mlag"]', 'domain-id'), '10');
    assert.match(await text(page), /domain-id: "?10/);
    await set(page, at('[data-group="mlag"]', 'peer-address', 'leaf1'), '10.255.0.2');
    assert.match(await facts('leaf1'), /Address of the peer: 10\.255\.0\.2 /, 'a written address wins');
    await set(page, at('[data-group="mlag"]', 'peer-address', 'leaf1'), '');
    await set(page, at('[data-group="mlag"]', 'domain-id'), '');
    assert.equal(await text(page), before);

    // QoS: off, its rows are not asked for; a class is a row with its queue in sight
    await select(page, 'device:leaf1');
    const row = (id) => `[data-group="config"] [data-cfg-id="${id}"]`;
    assert.ok(await has(page, row('qos.enabled')) && !(await has(page, row('qos.classes'))));
    await page.eval(`(() => { const b = document.querySelector(${jsLiteral('#side-body ' + row('qos.enabled'))}).querySelector('[role="switch"], input[type="checkbox"]'); b.click(); return true; })()`);
    await page.settle(80);
    assert.ok(await has(page, row('qos.classes')));
    assert.equal(await page.eval(`[...document.querySelectorAll(${jsLiteral('#side-body ' + row('qos.classes') + ' button:not([hidden])')})].map((x) => x.textContent).join()`), '+ Traffic class');
    assert.equal(await errs(), '');
  } finally {
    await page.close();
  }
});

test('a VRF row shows a derived value only where the export writes one', { skip, timeout: 60000 }, async () => {
  const pair = (asn1, asn2, vni) => FABRIC.replaceAll('{id: Vx1, type: virtual}', '{id: Vx1, type: virtual, vtep_source: Lo1}')
    .replaceAll('    interfaces: [{id: Et1}', `    vrfs: [{name: blue, vni: ${vni}}]\n    interfaces: [{id: Et1}`)
    .replace('asn: 65000', `asn: ${asn1}`).replace('asn: 65000', `asn: ${asn2}`);
  const cases = [
    ['one AS', pair(65000, 65000, 50001), { rd: 'automatic: 10.255.0.1:50001', import: 'automatic: 65000:50001' }],
    ['the other leaf in another AS', pair(65000, 65001, 50001), { rd: 'automatic: 10.255.0.1:50001', import: '' }],
    ['a 4-byte AS and a large VNI', pair(4200000000, 4200000000, 70000), { rd: '', import: '' }],
  ];
  for (const [name, yaml, want] of cases) {
    const page = await open(yaml);
    try {
      await select(page, 'device:leaf1');
      for (const k of ['rd', 'import', 'export']) {
        const ph = await page.eval(`document.querySelector('#side-body [data-cfg-vrf="blue"] [data-vrf-key="${k}"]').placeholder`);
        const w = want[k === 'export' ? 'import' : k];
        if (w) assert.equal(ph, w, `${name}: ${k}`);
        else assert.doesNotMatch(ph, /automatic/, `${name}: ${k}`);
      }
    } finally {
      await page.close();
    }
  }
});
