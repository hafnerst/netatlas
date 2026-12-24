// What NetAtlas works out from fields that already say it: a rule's places from its filter group, a rule that no
// binding of its group can match (paired with the policy's evaluation), a server's clients from their settings, the
// management interface and VRF, a DHCP scope's gateway, the NAT export's inside and outside.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { load, validate } from './helpers.mjs';

const P = load('analysis/policy.js');
const IP = load('model/ip.js');
const RS = load('model/rule-suggest.js');
const FS = load('analysis/field-suggest.js');
const NW = load('model/nat-ways.js');
const SC = load('analysis/service-clients.js');

const model = (text) => {
  const r = validate.loadModel(text);
  assert.deepEqual(r.errors.map((e) => e.message), []);
  return r;
};
const found = (r, check) => r.findings.filter((f) => f.check === check).map((f) => f.message);

// --------------------------------------------------------------- rule-place-unreachable

const FW = (bind, row, kind = '') => `netatlas: 1
devices:
  - id: fw
    type: firewall
    interfaces: [{id: a, ip: 10.0.1.1/24}, {id: b, ip: 10.0.2.1/24}, {id: c, ip: 10.0.3.1/24}]
    policy:
      enabled: true
      default_action: allow
      zones: [{name: za, interfaces: [a]}, {name: zab, interfaces: [a, b]}]
      filter_groups: [{name: g, ${kind}bind: [${bind}]}]
    communication_matrix:
      - {id: cm-1, s-host: ANY, s-ip: ANY, s-port: ANY, d-host: ANY, d-ip: ANY, d-port: "80", p-type: TCP, description: x, filter-group: g, source: t, ${row}}
`;

test('rule-place-unreachable agrees with the evaluation: a flagged row matches no flow through the device, an unflagged one matches some', () => {
  const places = ['ANY', 'a', 'b', 'c', 'za', 'zab'];
  const binds = ['{at: a, dir: in}', '{at: b, dir: out}', '{at: zab, dir: in}', '{at: a, dir: both}', '{at: a, dir: in}, {at: c, dir: out}', '{at: ANY, dir: in}'];
  const flow = (i, o) => ({ src: IP.parseAddress('10.9.0.1'), dst: IP.parseAddress('10.9.0.2'), proto: 'tcp', sport: 40000, dport: 80, inIface: i, outIface: o });
  const seen = { flagged: 0, live: 0 };
  for (const bind of binds) for (const dir of ['UNI', 'BI']) for (const action of ['DENY', 'DENY_REDIRECT']) for (const ingress of places) for (const egress of places) {
    if (action === 'DENY_REDIRECT' && !['a', 'b', 'c'].includes(egress)) continue;
    const text = FW(bind, `dir: ${dir}, action: ${action}, ingress: ${ingress}, egress: ${egress}`);
    const r = validate.loadModel(text);
    const dev = r.model.index.devices.get('fw');
    const flagged = found(r, 'rule-place-unreachable').length > 0;
    let hit = false;
    for (const i of ['a', 'b', 'c']) for (const o of ['a', 'b', 'c']) if (i !== o && P.policyDecision(r.model, dev, flow(i, o)).rule !== undefined) hit = true;
    const name = `${bind} | ${dir} ${action} ${ingress} → ${egress}`;
    if (flagged) {
      assert.equal(hit, false, `flagged, yet it matches: ${name}`);
      assert.ok(ingress !== 'ANY' || egress !== 'ANY', `ANY never triggers: ${name}`);
      seen.flagged++;
    } else if (hit) seen.live++;
  }
  assert.ok(seen.flagged > 20 && seen.live > 100, JSON.stringify(seen));
});

test('rule-place-unreachable: names the place and the bindings; ANY, a zone that holds it, a kind by VLAN or port and an unbound group are quiet', () => {
  const at = (bind, row, kind) => found(model(FW(bind, `dir: UNI, action: DENY, ${row}`, kind)), 'rule-place-unreachable');
  const one = at('{at: a, dir: in}', 'ingress: b, egress: ANY');
  assert.equal(one.length, 1);
  assert.match(one[0], /cm-1/);
  assert.match(one[0], /\bb\b.*\ba\b/);
  assert.deepEqual(at('{at: a, dir: in}', 'ingress: ANY, egress: b'), []);
  assert.deepEqual(at('{at: zab, dir: in}', 'ingress: b, egress: ANY'), []);
  assert.deepEqual(at('{at: a, dir: in}', 'ingress: zab, egress: ANY'), [], 'they share an interface');
  assert.deepEqual(at('{at: e99, dir: in}', 'ingress: b, egress: ANY'), [], 'filter-group-nothing says that');
});

// --------------------------------------------------------------- the editor's proposals

test('a filter group fills a row’s empty places only, from a single binding, and never a redirect’s target', () => {
  const g = (name, bind, kind) => ({ name, bind, ...(kind ? { kind } : {}) });
  const groups = [g('in', [{ at: 'lan', dir: 'in' }]), g('two', [{ at: 'lan', dir: 'in' }, { at: 'dmz', dir: 'in' }]), g('io', [{ at: 'lan', dir: 'in' }, { at: 'wan', dir: 'out' }]), g('both', [{ at: 'lan', dir: 'both' }]), g('any', [{ at: 'ANY', dir: 'both' }]), g('self', [{ at: 'lan', dir: 'in' }], 'input')];
  const fill = (group, row = {}) => RS.placesFromGroup(groups, { 'filter-group': group, ...row });
  assert.deepEqual(fill('in'), { ingress: 'lan' });
  assert.deepEqual(fill('in', { ingress: 'dmz' }), {}, 'a written place stays');
  assert.deepEqual(fill('two'), {});
  assert.deepEqual(fill('io'), { ingress: 'lan', egress: 'wan' });
  assert.deepEqual(fill('io', { action: 'DENY_REDIRECT' }), { ingress: 'lan' }, 'the egress of a redirect is where it sends the traffic');
  assert.deepEqual(fill('both'), {}, 'the same interface in and out would match nothing');
  assert.deepEqual(fill('both', { ingress: 'wan' }), { egress: 'lan' });
  assert.deepEqual(fill('any'), { ingress: 'ANY', egress: 'ANY' });
  assert.deepEqual(fill('self'), {});
  assert.deepEqual(fill('nope'), {});
  assert.deepEqual(RS.newRuleCells([groups[0]]), { 'filter-group': 'in', ingress: 'lan' });
  assert.deepEqual(RS.newRuleCells(groups), {});
  assert.deepEqual(RS.newRuleCells([]), {});
  assert.deepEqual([{ 'nat-type': 'snat' }, { 'nat-type': 'DNAT' }, { 'nat-type': 'SNAT', 'd-host': 'x' }, {}].map(RS.natHostDefaults), [{ 'd-host': 'ANY' }, { 's-host': 'ANY' }, {}, {}]);
});

const GW = (r1, r2, proto = '') => `netatlas: 1
devices:
  - {id: r1, type: router, ${proto ? 'protocols: {vrrp: {}}, ' : ''}interfaces: [{id: e0, ip: ${r1}${proto}}, {id: mg, ip: 10.8.0.1/24, vrf: oob}]}
  - {id: r2, type: router, ${proto ? 'protocols: {vrrp: {}}, ' : ''}interfaces: [{id: e0, ip: ${r2}${proto}}]}
  - {id: pc, type: server, interfaces: [{id: e0, ip: 10.1.0.50/24}]}
networks:
  - {id: lan, cidr: 10.1.0.0/24}
`;

test('a DHCP scope’s gateway: the one virtual address, else the one router address, else nothing', () => {
  const gw = (...a) => FS.suggestDhcpGateway(model(GW(...a)).model, 'lan');
  assert.equal(gw('10.1.0.2/24', '10.2.0.3/24'), '10.1.0.2', 'one router; the server’s address does not count');
  assert.equal(gw('10.1.0.2/24', '10.1.0.3/24'), undefined, 'two routers');
  assert.equal(gw('10.1.0.2/24', '10.1.0.3/24', ', protocols: {vrrp: {group: 1, virtual_ip: 10.1.0.1}}'), '10.1.0.1', 'the virtual address wins');
  assert.equal(gw('10.3.0.2/24', '10.2.0.3/24'), undefined, 'no router there');
  const m = model(GW('10.1.0.2/24', '10.2.0.3/24')).model;
  assert.equal(FS.suggestDhcpGateway(m, 'nope'), undefined);
  assert.equal(FS.suggestManagementInterface({ management: ['mg'] }), 'mg');
  assert.equal(FS.suggestManagementInterface({ management: ['mg', 'mg2'] }), undefined);
  assert.equal(FS.suggestManagementInterface(m.index.devices.get('r2')), undefined);
  assert.equal(FS.suggestManagementVrf(m.index.devices.get('r1'), 'mg'), 'oob');
  assert.equal(FS.suggestManagementVrf(m.index.devices.get('r1'), 'e0'), undefined);
  assert.equal(FS.suggestManagementVrf(m.index.devices.get('r1'), undefined), undefined);
});

// --------------------------------------------------------------- settings against the model

test('management.vrf that is not the management interface’s VRF gets a warning; the same one does not', () => {
  const warn = (vrf, iface) => validate.loadModel(`netatlas: 1
devices:
  - id: r1
    type: router
    settings: {management: {interface: ${iface}, vrf: ${vrf}}}
    interfaces: [{id: e0, ip: 10.0.0.1/24, vrf: data}, {id: e1, ip: 10.0.1.1/24, vrf: mgmt}]
`).warnings.map((w) => w.message).filter((m) => /management interface/.test(m));
  assert.equal(warn('mgmt', 'e0').length, 1);
  assert.match(warn('mgmt', 'e0')[0], /"mgmt".*e0.*"data"/);
  assert.deepEqual(warn('mgmt', 'e1'), []);
});

const SRV = (settings, services) => `netatlas: 1
devices:
  - id: sw
    type: router
    settings: ${settings}
    interfaces: [{id: e0, ip: 10.0.0.1/24}]
  - {id: srv, type: server, services: ${services}, interfaces: [{id: e0, ip: 10.0.0.9/24}]}
links: [{id: l, a: "sw:e0", b: "srv:e0"}]
`;

test('server-setting-mismatch: a named device without the service or with the other AAA protocol; an address outside the model is quiet', () => {
  const AAA = '{aaa: {protocol: tacacs, secret: "<s>"}}';
  const aaa = (host, protocol) => `{aaa: {enabled: true, servers: [{host: ${host}, protocol: ${protocol}, key: "vault:x"}]}}`;
  const says = (...a) => found(model(SRV(...a)), 'server-setting-mismatch');
  assert.match(says(aaa('10.0.0.9', 'radius'), AAA).join('|'), /RADIUS.*TACACS\+/);
  assert.deepEqual(says(aaa('10.0.0.9', 'tacacs'), AAA), []);
  assert.deepEqual(says(aaa('192.0.2.1', 'radius'), AAA), []);
  assert.match(says('{logging: {syslog_servers: [10.0.0.9]}}', AAA).join('|'), /no syslog collector/);
  assert.match(says('{logging: {ntp: true, ntp_servers: [10.0.0.9]}}', AAA).join('|'), /no NTP server/);
  const clients = (...a) => SC.serviceClients(model(SRV(...a)).model, 'srv', 'aaa').map((c) => c.client);
  assert.deepEqual(clients(aaa('10.0.0.9', 'tacacs'), AAA), ['sw']);
  assert.deepEqual(clients(aaa('10.0.0.9', 'radius'), AAA), [], 'the check says why');
});

test('the NAT export’s sides: sorted, each once; a loopback and an address of two interfaces add none', () => {
  const m = model(`netatlas: 1
devices:
  - id: r
    type: router
    services: {nat: {enabled: true}}
    interfaces: [{id: z, ip: 10.0.1.1/24}, {id: a, ip: 10.0.2.1/24}, {id: wan, ip: 203.0.113.1/24}, {id: v1, ip: 198.51.100.1/24, vrf: x}, {id: v2, ip: 198.51.100.2/24, vrf: y}]
    logical_interfaces: [{id: lo0, type: loopback, ip: 192.0.2.1/32}]
`).model;
  const dev = m.index.devices.get('r');
  const row = (o) => ({ 'nat-type': 'SNAT', 'network-interface': 'z', 'translation-ip': '203.0.113.1', ...o });
  const dnat = { 'nat-type': 'DNAT', 'nat-ip': '203.0.113.1', 'translation-ip': '10.0.2.9' };
  assert.deepEqual(NW.natSides(dev, [row({}), row({ 'network-interface': 'a' }), row({}), dnat]), { inside: ['a', 'z'], outside: ['wan'] });
  assert.deepEqual(NW.natSides(dev, [row({ 'translation-ip': '192.0.2.1' }), row({ 'translation-ip': '198.51.100.9' })]).outside, []);
  assert.ok('problem' in NW.outsideOf(dev, row({ 'translation-ip': '198.51.100.9' })));
  assert.deepEqual(NW.outsideOf(dev, dnat), { iface: 'wan' });
});

test('one interface as the inside and the outside is said: on the row, and in the export when two rows do it (it-security F3)', () => {
  const X = load('analysis/device-config-rulesets.js');
  const text = (rows) => `netatlas: 1
devices:
  - id: r
    type: router
    services: {nat: {enabled: true}}
    interfaces: [{id: lan, ip: 192.168.1.1/24}, {id: wan, ip: 203.0.113.1/24}]
    nat_rules:
${rows.map((r, k) => `      - {id: nat-${k + 1}, ${r}}`).join('\n')}
networks: [{id: n, cidr: 192.168.1.0/24}]
`;
  const snat = (ip, i) => `nat-type: SNAT, s-host: n, d-host: ANY, translation-ip: ${ip}, p-type: TCP, network-interface: ${i}`;
  const dnat = (ip, to, i) => `nat-type: DNAT, s-host: ANY, d-host: x, nat-ip: ${ip}, translation-ip: ${to}, p-type: TCP, nat-port: 80, translation-port: 80${i ? ', network-interface: ' + i : ''}`;
  const both = (...rows) => {
    const r = model(text(rows));
    const out = X.deviceRulesetFeatures(r.model, r.model.index.devices.get('r'));
    return [r.warnings.filter((w) => /both the inside and the outside/.test(w.message)).length, out.notRepresented.filter((n) => /^nat\.inside\./.test(n.what)).map((n) => n.what)];
  };
  assert.deepEqual(both(snat('203.0.113.1', 'lan'), dnat('203.0.113.1', '192.168.1.9')), [0, []]);
  assert.deepEqual(both(dnat('203.0.113.1', '192.168.1.9', 'wan')), [1, ['nat.inside.wan']]);
  assert.deepEqual(both(dnat('203.0.113.1', '203.0.113.9')), [1, ['nat.inside.wan']], 'an empty network-interface: the way to translation-ip');
  assert.deepEqual(both(snat('192.168.1.1', 'lan')), [1, ['nat.inside.lan']]);
  assert.deepEqual(both(snat('203.0.113.1', 'lan'), dnat('192.168.1.1', '203.0.113.9')), [0, ['nat.inside.lan', 'nat.inside.wan']], 'two rows, each fine alone');
});

test('many devices: a mismatch names five holders and how many more (F4), and many senders are not looked up in a list (F5)', () => {
  const many = model(`netatlas: 1\ndevices:\n${Array.from({ length: 12 }, (_, k) => `  - {id: r${k}, type: router, settings: {logging: {syslog_servers: [10.0.0.1]}}, interfaces: [{id: e, ip: 10.0.0.1/24}]}`).join('\n')}\n`);
  const f = many.findings.filter((x) => x.check === 'server-setting-mismatch');
  assert.equal(f.length, 12);
  assert.ok(f.every((x) => /and 7 more/.test(x.message) && x.refs.length <= 6));
  const SR = load('analysis/sim/service-relations.js');
  const ids = Array.from({ length: 300 }, (_, k) => `s${k}`);
  const big = model(`netatlas: 1\ndevices:\n${ids.map((d) => `  - {id: ${d}, type: server}`).join('\n')}\n${Array.from({ length: 40 }, (_, k) => `  - {id: c${k}, type: server, services: {syslog: {senders: [${ids.join(', ')}]}}}`).join('\n')}\n`).model;
  const t0 = performance.now();
  assert.equal(SR.serviceRelations(big).length, 12000);
  assert.ok(performance.now() - t0 < 1500, `${Math.round(performance.now() - t0)} ms`);
});
