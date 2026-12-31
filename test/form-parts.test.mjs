// What a device's Edit form shows (model/form-parts.ts): the categories of every type, mode and System purpose, the
// services and protocols it offers, and that everything validation refuses on a type can be removed as a leftover.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { load, validate } from './helpers.mjs';

const { ModelDoc } = load('editor/document.js');
const openDoc = (text) => ModelDoc.fromText(text, 't.yaml', 'file').doc;
const FP = load('model/form-parts.js');
const { EQUIPMENT_TYPE_IDS, DEVICE_TYPE_IDS } = load('model/device-types.js');

const yaml = (type, extra = '', body = '') => `netatlas: 1\ndevices:\n  - id: d\n    type: ${type}\n${extra ? `    ${extra}\n` : ''}${body}`;
const guest = (type) => type === 'vm' || type === 'container';
/** A device with one network port that has an address (a guest: its NIC). */
const withPort = (type) => (guest(type) ? `    logical_interfaces: [{id: n0, type: ${type === 'vm' ? 'vnic' : 'veth'}, ip: 10.0.0.1/24}]\n` : '    interfaces: [{id: e0, ip: 10.0.0.1/24}]\n');
const form = (type, extra, body) => openDoc(yaml(type, extra, body === undefined ? withPort(type) : body)).deviceForm(0);
const say = (f) => f.parts.map((p) => p.title + (p.main ? '!' : '') + (p.shown === 'written-only' ? '?' : '')).join(' · ');

const L3 = 'Routing · Services · ACL / firewall policy · NAT rules';
const END = 'Simulation & attributes';
/** [type, its line, the categories: "!" the main function, "?" only what is written] */
const FORMS = [
  ['router', '', `Identity · Interfaces & VLANs · ${L3} · Configuration · ${END}`],
  ['switch', '', `Identity · Interfaces & VLANs · Management · Services · ACL · Configuration · ${END}`],
  ['switch', 'layer3: true', `Identity · Interfaces & VLANs · ${L3} · Configuration · ${END}`],
  ['switch', 'unmanaged: true', `Identity · Ports · ${END}`],
  ['firewall', '', `Identity · Firewall policy! · Interfaces & VLANs · Routing · Services · NAT rules · Configuration · ${END}`],
  ['firewall', 'mode: transparent', `Identity · Firewall policy! · Interfaces · Management · Services · Configuration · ${END}`],
  ['ap', '', `Identity · Wi-Fi networks! · Interfaces · Management · Configuration · ${END}`],
  ['ap', 'mode: controller', `Identity · Wi-Fi networks! · Interfaces · Management · Configuration · ${END}`],
  ['load_balancer', '', `Identity · Load balancing! · Interfaces · Routing · ACL / firewall policy · NAT rules · Configuration · ${END}`],
  ['proxy', '', `Identity · Proxy! · Interfaces · Management · Configuration · ${END}`],
  ['wireless_controller', '', `Identity · Access points! · Interfaces · Management · Configuration · ${END}`],
  ...['modem', 'tap', 'media_converter', 'repeater', 'patch_panel'].map((t) => [t, '', `Identity · Ports · ${END}`]),
  ['ids_ips', '', `Identity · Inspection! · Ports · Configuration · ${END}`],
  ['ids_ips', 'mode: passive', `Identity · Inspection! · Ports · Configuration · ${END}`],
  ['vpn_gateway', '', `Identity · VPN! · Interfaces · Routing · Services · ACL · NAT rules · Configuration · ${END}`],
  ['security_gateway', '', `Identity · Domain separation! · Interfaces · Management · Configuration · ${END}`],
  ['security_gateway', 'services: {separation: {implementation: filtering_bridge}}', `Identity · Domain separation! · Interfaces · Management · Configuration · ${END}`],
  ['security_gateway', 'services: {separation: {implementation: filtering_router}}', `Identity · Domain separation! · Interfaces · Routing · Configuration · ${END}`],
  ['security_gateway', 'services: {separation: {implementation: protocol_break}}', `Identity · Domain separation! · Interfaces · Management · Configuration · ${END}`],
  ['server', '', `Identity · Interfaces · Management · Services · ${END}`],
  ['storage', '', `Identity · Interfaces · Management · Services · ${END}`],
  ['vm', '', `Identity · Virtual machine · Virtual NICs · Management · Services · ${END}`],
  ['vm', 'layer3: true', `Identity · Virtual machine · Virtual NICs · ${L3} · ${END}`],
  ['container', '', `Identity · Container · Network attachments · Management · Services · ${END}`],
  ['endpoint', '', `Identity · Interfaces · Management · Services · ${END}`],
  ['cloud', '', `Identity · Attachments · ${END}`],
  ['system', '', 'Identity · Interfaces?'],
  ['system', 'purpose: host', `Identity · Interfaces · Management · Services · ${END}`],
  ['system', 'purpose: l2_forwarder', `Identity · Interfaces & VLANs · Management · Services · ${END}`],
  ['system', 'purpose: l3_forwarder', `Identity · Interfaces & VLANs · ${L3} · ${END}`],
  ['system', 'purpose: inline', `Identity · Ports · ${END}`],
  ['system', 'purpose: passive_monitor', `Identity · Interfaces · ${END}`],
  ['system', 'purpose: pass_through', `Identity · Ports · ${END}`],
  ['system', 'purpose: external_network', `Identity · Attachments · ${END}`],
  ...EQUIPMENT_TYPE_IDS.map((t) => [t, '', `Identity${t === 'gnss_receiver' ? ' · GNSS reception!' : ''} · Ports · Management · Services · ${END}`]),
  ['sensor', 'kind: gnss_antenna', `Identity · Antenna! · Ports · Management · Services · ${END}`],
];

test('every type, mode and purpose has its categories, in one order', () => {
  for (const [type, extra, want] of FORMS) assert.equal(say(form(type, extra)), want, `${type} ${extra}`);
  assert.deepEqual([...new Set(FORMS.map((x) => x[0]))].sort(), [...DEVICE_TYPE_IDS].sort(), 'no type is left out');
});

test('services: every one the type can run is offered, no other; NAT and built-in ones have their own category', () => {
  const ids = (list) => list.map((s) => s.id).join(' ');
  const off = (type, extra) => ids(form(type, extra).services.off);
  assert.equal(off('server', ''), 'dhcp dns ntp aaa syslog monitoring proxy load_balancing vpn wireless_controller hypervisor container_engine storage ptp mqtt_broker applications');
  assert.equal(off('storage', ''), 'storage ptp applications');
  assert.equal(off('endpoint', ''), 'ptp applications');
  assert.equal(off('container', ''), 'dhcp dns aaa syslog monitoring proxy load_balancing mqtt_broker applications');
  assert.equal(off('router', ''), 'dhcp pppoe dns ntp vpn wireless ptp');
  assert.equal(off('gnss_receiver', ''), 'ntp ptp applications', 'its reception has a category of its own');
  assert.equal(off('firewall', 'mode: transparent'), 'ntp ptp');
  assert.equal(off('system', 'purpose: l2_forwarder'), 'ptp');
  for (const t of ['ap', 'load_balancer', 'proxy', 'wireless_controller', 'modem', 'tap', 'media_converter', 'repeater', 'patch_panel', 'ids_ips', 'security_gateway', 'cloud']) assert.equal(off(t, ''), '', t);
  assert.equal(off('vpn_gateway', ''), 'ntp', 'its VPN has a category of its own');
  const f = form('server', 'services: {ntp: {stratum: 2}}');
  assert.equal(ids(f.services.on), 'ntp');
  assert.ok(!f.services.off.some((s) => s.id === 'ntp'));
});

test('a device that does not route offers no routing protocol', () => {
  for (const [type, extra] of FORMS) {
    const f = form(type, extra);
    if (f.routes !== 'router') assert.equal(f.protocols, false, `${type} ${extra}`);
  }
  assert.equal(form('router', '').protocols, true);
  const gw = form('security_gateway', 'services: {separation: {implementation: filtering_router}}');
  assert.deepEqual([gw.routes, gw.protocols], ['router', false], 'a filtering router has static routes only');
});

test('without a network port an end system shows no Management, Services, DNS or logical interfaces, but keeps what is written', () => {
  const opaque = '    interfaces: [{id: p1, stack: opaque}, {id: p2, stack: opaque}]\n';
  for (const type of ['controller', 'sensor', 'endpoint', 'server']) {
    const f = form(type, '', opaque);
    assert.ok(!f.parts.some((p) => p.key === 'routing' || p.key === 'netservices'), `${type}: ${say(f)}`);
    assert.deepEqual([f.dns.names, f.dns.resolvers, f.ports.logical, f.ports.assignVlans, f.networkPort], ['no', 'no', 'no', false, false], type);
  }
  assert.equal(say(form('sensor', '', opaque)), `Identity · Ports · Transit · ${END}`, 'two opaque ports can make a transit group');
  assert.equal(say(form('sensor', '', '    interfaces: [{id: p1, stack: opaque}]\n')), `Identity · Ports · ${END}`);
  const kept = form('sensor', 'services: {applications: []}', `${opaque}    routes: [{prefix: 0.0.0.0/0, via: 10.0.0.9}]\n    dns_servers: [10.0.0.9]\n`);
  assert.equal(say(kept), `Identity · Ports · Transit · Management? · Services? · ${END}`);
  assert.deepEqual([kept.services.on.length, kept.services.off.length, kept.dns.resolvers], [1, 0, 'written-only']);
  // a device that forwards is set up before its ports are: its categories stay
  assert.ok(form('router', '', '').parts.some((p) => p.key === 'routing'));
});

test('DNS stands with the services, else with the routes, else with the ports', () => {
  const at = (type, extra) => form(type, extra).dns.at;
  assert.deepEqual([at('server', ''), at('ap', ''), at('ids_ips', ''), at('cloud', '')], ['netservices', 'routing', 'ifaces', 'ifaces']);
  assert.equal(form('system', 'purpose: external_network').dns.resolvers, 'no', 'a cloud asks no resolver');
  assert.equal(form('cloud', 'dns_servers: [10.0.0.9]').dns.resolvers, 'written-only');
});

/** One value of every device key and service that some type refuses. */
const VALUES = {
  mode: 'mode: routed', purpose: 'purpose: host', icon: 'icon: console', unmanaged: 'unmanaged: true', host: 'host: h', guest_os: 'guest_os: x', vcpu: 'vcpu: 2', ram: 'ram: 2G', image: 'image: x',
  router_id: 'router_id: 1.1.1.1', protocols: 'protocols: {ospf: {}}', routes: 'routes: [{prefix: 0.0.0.0/0, via: 10.0.0.9}]',
  policy: 'policy: {enabled: true, default_action: deny}', communication_matrix: 'communication_matrix: [{id: r1, action: ALLOW}]', nat_rules: 'nat_rules: [{id: n1, nat-type: SNAT}]',
  port_pairs: 'port_pairs: [{a: e0, b: e1}]', management: 'management: [e0]', opaque_transit: 'opaque_transit: [{ports: [o1, o2]}]', igmp_mld_snooping: 'igmp_mld_snooping: {10: enabled}', antenna: 'antenna: {type: patch}',
  dns_names: 'dns_names: [{name: a.example, interfaces: [e0]}]', dns_servers: 'dns_servers: [10.0.0.9]',
  settings: 'settings: {logging: {}}', profiles: 'profiles: [p]', users: 'users: [{name: a, role: admin}]', 'x-acme': 'x-acme: {a: 1}',
  ...Object.fromEntries(load('model/service-registry.js').SERVICES.map((s) => [`services.${s.id}`, s.id === 'separation' ? 'services: {separation: {}}' : `services: {${s.id}: ${s.id === 'applications' ? '[{id: a}]' : '{}'}}`])),
};
const REFUSED = /delete|only |has no |runs no|routes nothing|forwards no|a System's|is a switch's|are an inline|is for |apply to those|runs on|runs no services|unknown key/;

test('whatever validation refuses on a type is a leftover, and removing it is one undo step that ends the error', () => {
  let seen = 0;
  for (const [type, extra] of FORMS) {
    const ports = '    interfaces: [{id: e0}, {id: e1}, {id: o1, stack: opaque}, {id: o2, stack: opaque}]\n';
    const key = (extra || '').split(':')[0];
    const base = new Set(validate.loadModel(yaml(type, extra, ports)).errors.map((e) => e.message));
    for (const [id, line] of Object.entries(VALUES)) {
      if (id === key || (key === 'services' && id.startsWith('services.'))) continue;
      const text = yaml(type, extra, `    ${line}\n${ports}`);
      const doc = openDoc(text);
      const top = id.split('.')[0];
      const mine = doc.result.errors.filter((e) => !base.has(e.message) && REFUSED.test(e.message) && (e.path === 'devices.d' || e.path.startsWith(`devices.d.${id}`) || e.path === `devices.d.${top}`));
      const left = doc.leftovers(0).filter((x) => x.id === id || x.id.startsWith(id + '.'));
      const form = doc.deviceForm(0);
      const fits = id.startsWith('services.') ? form.services.on.concat(form.services.off).some((s) => `services.${s.id}` === id) || form.parts.some((p) => p.builtIn && `services.${p.key}` === id) || (id === 'services.gnss' && form.parts.some((p) => p.key === 'gnss')) || (id === 'antenna' && form.parts.some((p) => p.key === 'antenna')) || (id === 'services.nat' && form.parts.some((p) => p.key === 'nat')) : !left.length;
      if (!left.length) {
        assert.ok(fits, `${type} ${extra}: ${id} is neither usable nor a leftover`);
        const refused = mine.filter((e) => /managed network device|has no routing table|Only|only a|forwards no IP|routes nothing: NAT|unmanaged is for|runs on /.test(e.message));
        assert.deepEqual(refused.map((e) => e.message), [], `${type} ${extra}: ${id} is refused but not a leftover`);
        continue;
      }
      seen++;
      const before = doc.exportText();
      assert.equal(doc.removeLeftover(0, left[0].id), true);
      assert.equal(doc.leftovers(0).some((x) => x.id === left[0].id), false, `${type}: ${id} is gone`);
      const still = new Set(doc.result.errors.map((e) => e.message));
      assert.deepEqual(mine.map((e) => e.message).filter((m) => still.has(m)), [], `${type} ${extra}: ${id}`);
      doc.undo();
      assert.equal(doc.exportText(), before, `${type}: ${id} comes back in one step`);
    }
  }
  assert.ok(seen > 400, `${seen} leftovers tried`);
});

test('a leftover says how much there is of it', () => {
  const doc = openDoc(yaml('server', '', '    policy: {enabled: true, default_action: deny}\n    communication_matrix: [{id: r1}, {id: r2}]\n    protocols: {ospf: {}}\n    interfaces: [{id: e0, settings: {a: 1}}, {id: e1}]\n'));
  assert.deepEqual(doc.leftovers(0).map((x) => [x.id, x.label, x.size]), [
    ['policy', 'ACL / firewall policy', '2 values'],
    ['communication_matrix', 'Communication matrix', '2 rows'],
    ['ports.settings', 'Port settings and profiles', '1 port'],
    ['protocols.ospf', 'Routing protocol OSPF', ''],
  ]);
  assert.equal(doc.removeLeftover(0, 'nat_rules'), false, 'nothing to remove');
});

test('a type change removes the services the new type can’t run, and lists the rulesets and settings that stay', () => {
  const text = yaml('firewall', '', `    policy: {enabled: true, default_action: deny}
    communication_matrix: [{id: r1}, {id: r2}]
    nat_rules: [{id: n1}]
    settings: {logging: {syslog_servers: [10.0.0.9]}}
    services: {proxy: {mode: forward, listener: 3128}, ntp: {stratum: 2}}
    interfaces: [{id: e0}]
`);
  const doc = openDoc(text);
  const plan = doc.deviceModelPlan(0, 'type', 'ids_ips');
  assert.deepEqual(plan.removed.map((x) => x.text), ['the NTP service', 'the Proxy service'].reverse());
  assert.deepEqual(plan.kept, ['ACL / firewall policy · 2 values', 'Communication matrix · 2 rows', 'NAT rules · 1 rule'], 'its settings are an IDS/IPS’s too');
  const before = doc.exportText();
  doc.applyDeviceModel(0, 'type', 'ids_ips');
  assert.equal(doc.get(['devices', 0, 'services']), undefined);
  assert.deepEqual(doc.leftovers(0).map((x) => x.id), ['policy', 'communication_matrix', 'nat_rules']);
  doc.undo();
  assert.equal(doc.exportText(), before);
  // an access point that is no longer controller-managed keeps its controller as a leftover
  const ap = openDoc(yaml('ap', 'mode: controller', '    services: {wireless: {controller: w, networks: [{id: a, forwarding: tunneled}]}}\n    interfaces: [{id: r0}]\n'));
  assert.deepEqual(ap.leftovers(0), []);
  assert.equal(ap.deviceModelPlan(0, 'mode', 'standalone').kept.length, 2);
  ap.applyDeviceModel(0, 'mode', 'standalone');
  assert.deepEqual(ap.leftovers(0).map((x) => x.id), ['wireless.controller', 'wireless.forwarding']);
  ap.removeLeftover(0, 'wireless.forwarding');
  assert.doesNotMatch(ap.exportText(), /forwarding/);
});

test('a VM that is a host again keeps its addresses; what only a router has goes, its NAT rules stay as a leftover', () => {
  const doc = openDoc(yaml('vm', 'layer3: true', '    protocols: {ospf: {}}\n    services: {nat: {enabled: true}}\n    nat_rules: [{id: n1}]\n    logical_interfaces: [{id: n0, type: vnic, ip: 10.0.0.1/24, protocols: {ospf: {area: 0}}}, {id: t0, type: tunnel, ip: 10.9.0.1/30}]\n'));
  const plan = doc.layer2Removal(0);
  assert.deepEqual([plan.removed.length, plan.kept], [3, ['NAT rules · 1 rule']], plan.removed.join(' | '));
  doc.setLayer3(0, false);
  const text = doc.exportText();
  assert.match(text, /10\.0\.0\.1\/24/);
  assert.match(text, /id: t0/);
  assert.doesNotMatch(text, /ospf|layer3|services/);
  doc.undo();
  assert.match(doc.exportText(), /layer3: true/);
});

test('turning a service off names what goes and what still names it', () => {
  const doc = openDoc(`netatlas: 1
devices:
  - id: s
    type: server
    services: {dhcp: {scopes: [{network: n}, {network: m}]}, dns: {zones: []}, wireless_controller: {}, hypervisor: {vswitches: [{name: v}]}}
    interfaces: [{id: e0}]
  - id: ap1
    type: ap
    mode: controller
    services: {wireless: {controller: s}}
  - {id: v1, type: vm, host: s}
  - {id: c1, type: container, host: s}
`);
  assert.deepEqual(doc.appServiceRemoval(0, 'dhcp'), { values: ['2 DHCP scopes'], kept: [] });
  assert.deepEqual(doc.appServiceRemoval(0, 'dns'), { values: [], kept: [] }, 'nothing written: nothing to ask');
  assert.deepEqual(doc.appServiceRemoval(0, 'wireless_controller'), { values: [], kept: ['access point ap1 (it names s as its controller)'] });
  assert.deepEqual(doc.appServiceRemoval(0, 'hypervisor'), { values: ['1 virtual switch'], kept: ['guest v1 (VM), which runs on s'] });
});

test('a policy that is off needs no default action; one that is on, or does not say, does', () => {
  const errs = (pol) => validate.loadModel(yaml('router', '', `    policy: {${pol}}\n    interfaces: [{id: e0}]\n`)).errors.map((e) => e.message).filter((m) => /default action/.test(m)).length;
  assert.deepEqual([errs('enabled: false'), errs('enabled: true'), errs('stateful: true')], [0, 1, 1]);
});

test('assigning VLANs to ports leaves opaque ports alone', () => {
  const doc = openDoc(yaml('endpoint', '', '    interfaces: [{id: e0}, {id: p1, stack: opaque}]\n'));
  assert.deepEqual(doc.assignPortVlans(0, ['e0', 'p1'], '10', ''), { missing: [], done: 1 });
  assert.equal(doc.get(['devices', 0, 'interfaces', 1, 'vlans']), undefined);
  assert.deepEqual(doc.assignPortVlans(0, ['p1'], '10', ''), { missing: [], done: 0 }, 'nothing to write: no step');
  assert.equal(FP.hasNetworkPort({ networkPorts: 0, logical: 0 }), false);
});

test('a Wi-Fi network has one VLAN control: a VLAN ID or untagged, never both, one undo step', () => {
  const doc = openDoc('netatlas: 1\ndevices:\n  - id: ap\n    type: ap\n    mode: standalone\n    services: {wireless: {networks: [{id: a, ssid: A, vlan: 10, radio: r0, security: open}]}}\n    interfaces: [{id: e0, vlans: [10]}, {id: r0}]\n');
  const np = ['devices', 0, 'services', 'wireless', 'networks', 0];
  const at = () => [doc.text(np.concat('vlan')), doc.text(np.concat('untagged'))];
  const before = doc.exportText();
  doc.setWifiVlan(np, 'Untagged');
  assert.deepEqual(at(), [undefined, 'true']);
  doc.setWifiVlan(np, '20');
  assert.deepEqual(at(), ['20', undefined]);
  doc.setWifiVlan(np, '');
  assert.deepEqual(at(), [undefined, undefined]);
  for (let k = 0; k < 3; k++) doc.undo();
  assert.equal(doc.exportText(), before);
});

test('settings the new class refuses are one leftover, on the device and its ports; Remove takes them alone, in one step', () => {
  const doc = openDoc(`netatlas: 1
custom_settings:
  - {id: fw_only, type: bool, applies: [firewall]}
  - {id: any, type: bool}
devices:
  - id: d
    type: firewall
    settings: {management: {ssh: true}, security: {proxy_arp: false, icmp_redirects: false}, custom: {fw_only: true, any: true}}
    management: [m0]
    interfaces: [{id: e0, settings: {discovery: {lldp: false}}}, {id: m0, settings: {security: {proxy_arp: false}}}]
`);
  assert.deepEqual(doc.leftovers(0), [], 'all of it is the firewall’s');
  // a VPN gateway has the firewall's Layer 3 set: only the custom setting is a firewall's alone
  assert.deepEqual(doc.deviceModelPlan(0, 'type', 'vpn_gateway').kept, ['Settings that do not apply · 1 setting']);
  assert.deepEqual(doc.deviceModelPlan(0, 'type', 'ids_ips').kept, ['Port settings and profiles · 1 port', 'Settings that do not apply · 4 settings']);
  assert.deepEqual(doc.deviceModelPlan(0, 'type', 'server').kept, ['Configuration settings · 5 settings', 'Port settings and profiles · 2 ports'], 'a server has none at all');
  doc.applyDeviceModel(0, 'type', 'ids_ips');
  const left = doc.leftovers(0);
  assert.deepEqual(left.map((x) => [x.id, x.size, x.paths.length]), [['ports.settings', '1 port', 1], ['settings.unfit', '4 settings', 4]], 'an IDS/IPS’s data port holds none; its management interface does');
  const refused = () => doc.result.errors.filter((e) => /does not apply to/.test(e.message)).length;
  assert.equal(refused(), 4, 'one per refused setting');
  const before = doc.exportText();
  assert.equal(doc.removeLeftover(0, 'settings.unfit'), true);
  assert.equal(refused(), 0);
  assert.match(doc.exportText(), /lldp: false/);
  assert.equal(doc.removeLeftover(0, 'ports.settings'), true);
  assert.deepEqual(doc.result.errors.filter((e) => /settings|profiles/.test(e.path)), []);
  assert.deepEqual(doc.leftovers(0), []);
  assert.match(doc.exportText(), /ssh: true/);
  assert.match(doc.exportText(), /any: true/);
  assert.doesNotMatch(doc.exportText(), /proxy_arp|icmp_redirects|security|settings: \{\}|fw_only: true/, 'an emptied category goes too');
  doc.undo();
  doc.undo();
  assert.equal(doc.exportText(), before);
});

test('Port placement stands with the interfaces: its keys keep that category, not Simulation, on a System without a purpose', () => {
  assert.equal(say(form('system', 'tier: 2', '')), 'Identity · Interfaces?');
  assert.equal(say(form('system', 'attrs: {a: b}', '')), `Identity · ${END}?`);
});

test('Edit several ports is offered where ports carry VLANs, or where there are several; never on an unmanaged switch', () => {
  const several = (type, extra, n) => form(type, extra, `    interfaces: [${Array.from({ length: n }, (_, k) => `{id: e${k}}`).join(', ')}]\n`).ports.several;
  assert.deepEqual([several('switch', '', 1), several('switch', '', 0), several('ids_ips', '', 1), several('ids_ips', '', 2), several('switch', 'unmanaged: true', 4)], [true, false, false, true, false]);
});
