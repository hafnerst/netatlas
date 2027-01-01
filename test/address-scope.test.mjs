// DHCP scopes, static addresses and duplicate addresses are judged where they
// can meet: in one segment (relays included), not across the whole model. The
// same private range at two sites passes; what can't be told is a warning.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { load, validate } from './helpers.mjs';

const { Simulation } = load('analysis/sim/simulation.js');

/** One site: a switch with a DHCP server (.2), a client and (more) further devices on it. */
function site(s, opts = {}) {
  const range = opts.range || '192.168.1.100-192.168.1.199';
  return {
    devices: `  - {id: sw${s}, type: switch, interfaces: [{id: p1, vlans: [1]}, {id: p2, vlans: [1]}, {id: p3, vlans: [1]}, {id: p4, vlans: [1]}]}
  - id: srv${s}
    type: server
    services:
      dhcp:
        scopes:
          - {network: ${opts.network || 'lan' + s}, range: ${range}, gateway: 192.168.1.1, dns: 192.168.1.2}
    interfaces: [{id: eth0, ip: 192.168.1.2/24}]
  - {id: pc${s}, type: endpoint, interfaces: [{id: eth0, ipv4: dhcp}]}
`,
    links: `  - {id: s${s}, a: 'srv${s}:eth0', b: 'sw${s}:p1'}
  - {id: c${s}, a: 'pc${s}:eth0', b: 'sw${s}:p2'}
`,
    network: `  - {id: lan${s}, cidr: 192.168.1.0/24}
`,
  };
}

function model(parts, more = {}) {
  return `netatlas: 1
devices:
${parts.map((p) => p.devices).join('')}${more.devices || ''}links:
${parts.map((p) => p.links).join('')}${more.links || ''}networks:
${parts.map((p) => p.network || '').join('')}${more.networks || ''}`;
}

const run = (text) => {
  const r = validate.loadModel(text);
  return { errors: r.errors.map((e) => e.message), warnings: r.warnings.map((e) => e.message), model: r.model };
};
const about = (list) => list.filter((m) => /overlap|statically|also assigned/.test(m));

test('the same range and the same addresses at two separate sites pass, and each client is served at its site', () => {
  const r = run(model([site('a'), site('b')]));
  assert.deepEqual(r.errors, []);
  assert.deepEqual(about(r.warnings), []);
  const sim = new Simulation(r.model, { protocols: ['dhcp'] });
  sim.runTo(20000);
  const leases = sim.leases().filter((l) => l.kind === 'dhcp');
  assert.deepEqual(leases.map((l) => l.dev).sort(), ['pca', 'pcb']);
  assert.deepEqual(leases.map((l) => l.text), ['192.168.1.100/24', '192.168.1.100/24']);
});

test('two servers on one segment with overlapping ranges are an error', () => {
  const two = { devices: `  - id: srv2
    type: server
    services: {dhcp: {scopes: [{network: lanz, range: 192.168.1.150-192.168.1.160, gateway: 192.168.1.1, dns: 192.168.1.2}]}}
    interfaces: [{id: eth0, ip: 192.168.1.3/24}]
`, links: `  - {id: s2, a: 'srv2:eth0', b: 'swa:p3'}
`, networks: `  - {id: lanz, cidr: 192.168.1.0/24}
` };
  const r = run(model([site('a')], two));
  assert.equal(r.errors.filter((m) => /overlaps scope 1 of "srva"/.test(m)).length, 1, r.errors.join('\n'));
});

test('a static address in the range is an error on the scope’s segment only', () => {
  const host = (sw) => ({ devices: `  - {id: nas, type: server, interfaces: [{id: eth0, ip: 192.168.1.150/24}]}
`, links: `  - {id: n, a: 'nas:eth0', b: '${sw}:p3'}
` });
  const here = run(model([site('a')], host('swa')));
  assert.equal(here.errors.filter((m) => /192\.168\.1\.150, statically assigned to nas:eth0/.test(m)).length, 1, here.errors.join('\n'));
  // on site b, whose own range leaves it free: site a's scope doesn't reach it
  const there = run(model([site('a'), site('b', { range: '192.168.1.10-192.168.1.99' })], host('swb')));
  assert.deepEqual(there.errors, []);
  assert.deepEqual(about(there.warnings), []);
});

test('what can’t be told is a warning: an uncabled static address or an uncabled server', () => {
  const loose = run(model([site('a')], { devices: `  - {id: spare, type: server, interfaces: [{id: eth0, ip: 192.168.1.150/24}]}
` }));
  assert.deepEqual(loose.errors, []);
  assert.equal(loose.warnings.filter((m) => /192\.168\.1\.150, statically assigned to spare:eth0.*can’t be told/.test(m)).length, 1, loose.warnings.join('\n'));
  const cut = model([site('a'), site('b')]).replace("  - {id: sb, a: 'srvb:eth0', b: 'swb:p1'}\n", '');
  const r = run(cut);
  assert.deepEqual(r.errors, []);
  assert.equal(r.warnings.filter((m) => /overlaps scope 1 of "srva".*can’t be told/.test(m)).length, 1, r.warnings.join('\n'));
});

/** A site whose server is in its own segment and serves the clients' segment through a relay. */
function relayed(s, extra = '') {
  return {
    devices: `  - id: r${s}
    type: router
    interfaces: [{id: e0, ip: 10.0.1.1/24}, {id: e1, ip: 192.168.1.1/24, dhcp_relay: 10.0.1.10}, e2]
  - id: srv${s}
    type: server
    services: {dhcp: {scopes: [{network: lan${s}, range: 192.168.1.100-192.168.1.199, gateway: 192.168.1.1, dns: 10.0.1.10}]}}
    interfaces: [{id: eth0, ip: 10.0.1.10/24}]
  - {id: sw${s}, type: switch, interfaces: [{id: p1, vlans: [1]}, {id: p2, vlans: [1]}, {id: p3, vlans: [1]}]}
  - {id: pc${s}, type: endpoint, interfaces: [{id: eth0, ipv4: dhcp}]}
${extra}`,
    links: `  - {id: s${s}, a: 'srv${s}:eth0', b: 'r${s}:e0'}
  - {id: u${s}, a: 'r${s}:e1', b: 'sw${s}:p1'}
  - {id: c${s}, a: 'pc${s}:eth0', b: 'sw${s}:p2'}
`,
    network: `  - {id: lan${s}, cidr: 192.168.1.0/24}
`,
  };
}

test('relays count: a static address behind the relay is in the scope’s segment, and two identical sites pass', () => {
  const two = run(model([relayed('a'), relayed('b')]));
  assert.deepEqual(two.errors, []);
  assert.deepEqual(about(two.warnings), []);
  const nas = `  - {id: nas, type: server, interfaces: [{id: eth0, ip: 192.168.1.150/24}]}
`;
  const withNas = relayed('a', nas);
  withNas.links += `  - {id: n, a: 'nas:eth0', b: 'swa:p3'}
`;
  const r = run(model([withNas, relayed('b')]));
  assert.equal(r.errors.filter((m) => /statically assigned to nas:eth0/.test(m)).length, 1, r.errors.join('\n'));
  assert.equal(r.errors.length, 1);
});

test('two scopes of one server never overlap, also on separate segments', () => {
  const two = `netatlas: 1
devices:
  - id: srv
    type: server
    services:
      dhcp:
        scopes:
          - {network: lana, range: 192.168.1.100-192.168.1.199, gateway: 192.168.1.1, dns: 192.168.1.2}
          - {network: lanb, range: 192.168.1.100-192.168.1.199, gateway: 192.168.1.1, dns: 192.168.1.2}
    interfaces: [{id: eth0, ip: 192.168.1.2/24}, {id: eth1, ip: 192.168.1.3/24}]
  - {id: swa, type: switch, interfaces: [{id: p1, vlans: [1]}]}
  - {id: swb, type: switch, interfaces: [{id: p1, vlans: [1]}]}
links:
  - {id: a, a: 'srv:eth0', b: 'swa:p1'}
  - {id: b, a: 'srv:eth1', b: 'swb:p1'}
networks:
  - {id: lana, cidr: 192.168.1.0/24}
  - {id: lanb, cidr: 192.168.1.0/24}
`;
  const r = run(two);
  assert.equal(r.errors.filter((m) => /overlaps scope 1 of "srv"/.test(m)).length, 1, r.errors.join('\n'));
});

test('one address twice: a warning on one segment or when not known, none where the model separates them', () => {
  const same = run(model([site('a')], { devices: `  - {id: twin, type: server, interfaces: [{id: eth0, ip: 192.168.1.2/24}]}
`, links: `  - {id: t, a: 'twin:eth0', b: 'swa:p3'}
` }));
  assert.equal(same.warnings.filter((m) => /192\.168\.1\.2 is also assigned/.test(m)).length, 1);
  const vrfs = run(`netatlas: 1
devices:
  - {id: r, type: router, interfaces: [{id: e0, ip: 10.0.0.1/24, vrf: red}, {id: e1, ip: 10.0.0.1/24, vrf: blue}]}
  - {id: s0, type: switch, interfaces: [{id: p1, vlans: [1]}]}
  - {id: s1, type: switch, interfaces: [{id: p1, vlans: [1]}]}
links:
  - {id: a, a: 'r:e0', b: 's0:p1'}
  - {id: b, a: 'r:e1', b: 's1:p1'}
`);
  assert.deepEqual(about(vrfs.warnings), []);
});

test('a relay is not served by another site’s server at the same address', () => {
  const { runChecks } = load('analysis/checks.js');
  const unserved = (m) => runChecks(m).filter((f) => f.check === 'dhcp-no-server').map((f) => f.message.split(' ')[0]).sort();
  assert.deepEqual(unserved(run(model([relayed('a'), relayed('b')])).model), []);
  // site b has the same relay, but its server runs no DHCP
  const without = relayed('b');
  without.devices = without.devices.replace(/^    services: \{dhcp.*\n/m, '');
  without.network = '';
  const r = run(model([relayed('a'), without]));
  assert.deepEqual(r.errors, []);
  assert.deepEqual(unserved(r.model), ['pcb:eth0']);
});

test('dhcp-relay-no-server: a server at a separate site is none, one the relay is connected to is', () => {
  const { runChecks } = load('analysis/checks.js');
  const relays = (m) => runChecks(m).filter((f) => f.check === 'dhcp-relay-no-server').map((f) => f.message);
  assert.deepEqual(relays(run(model([relayed('a'), relayed('b')])).model), []);
  const without = relayed('b');
  without.devices = without.devices.replace(/^    services: \{dhcp.*\n/m, '');
  without.network = '';
  const apart = relays(run(model([relayed('a'), without])).model);
  assert.equal(apart.length, 1, apart.join('\n'));
  assert.match(apart[0], /^\S*b:\S+ relays DHCP to \S+, which is a DHCP server only in a separate part of the model: nothing connects the two$/);
  // the address is nowhere a DHCP server: the message says so
  const nowhere = relays(run(model([without])).model);
  assert.equal(nowhere.length, 1, nowhere.join('\n'));
  assert.match(nowhere[0], /which is no DHCP server of the model$/);
  // joined by a cable between the sites, the relay may use site a's server
  const joined = model([relayed('a'), without], { links: `  - {id: wan, a: 'ra:e2', b: 'rb:e2'}
` });
  const r = run(joined);
  assert.ok(r.model.links.some((l) => l.id === 'wan'), r.errors.join('\n'));
  assert.deepEqual(relays(r.model), []);
});

/** Two leaves with a server's scope on one and a static address (or a second server) on the other, joined by an overlay. */
function stretched(protocol, other) {
  const leaf = (n) => `  - {id: leaf${n}, type: switch, layer3: true, interfaces: [{id: p1, vlans: [10]}, {id: up, routed: true, ip: 192.0.2.${n}/24}], logical_interfaces: [{id: lo0, type: loopback, ip: 198.51.100.${n}/32}, {id: tn1, type: tunnel, source: lo0}]}
`;
  return `netatlas: 1
devices:
  - {id: dh, type: server, interfaces: [{id: eth0, ip: 10.0.0.2/24}], services: {dhcp: {scopes: [{network: lan, range: 10.0.0.100-10.0.0.200, gateway: 10.0.0.1, dns: 10.0.0.2}]}}}
${other}${leaf(1)}${leaf(2)}links:
  - {id: l1, a: 'dh:eth0', b: 'leaf1:p1'}
  - {id: l2, a: 'st:eth0', b: 'leaf2:p1'}
  - {id: l3, a: 'leaf1:up', b: 'leaf2:up'}
networks:
  - {id: lan, cidr: 10.0.0.0/24, vlan: 10}
  - {id: lan2, cidr: 10.0.0.0/24}
${protocol ? `relations:\n  - {id: ov, protocol: ${protocol}, endpoints: ['leaf1:tn1', 'leaf2:tn1'], over: [l3]}\n` : ''}`;
}
const STATIC = `  - {id: st, type: server, interfaces: [{id: eth0, ip: 10.0.0.150/24}]}
`;
const SCOPE2 = `  - {id: st, type: server, interfaces: [{id: eth0, ip: 10.0.0.3/24}], services: {dhcp: {scopes: [{network: lan2, range: 10.0.0.150-10.0.0.160, gateway: 10.0.0.1, dns: 10.0.0.2}]}}}
`;

test('a segment that reaches into a Layer 2 overlay is not known: a clash at its other end is a warning', () => {
  for (const protocol of ['vxlan', 'l2tp', 'pseudowire', 'gretap']) {
    const nas = run(stretched(protocol, STATIC));
    assert.deepEqual(nas.errors, [], protocol);
    assert.equal(nas.warnings.filter((m) => /10\.0\.0\.150, statically assigned to st:eth0.*can’t be told/.test(m)).length, 1, protocol + ': ' + nas.warnings.join('\n'));
    const two = run(stretched(protocol, SCOPE2));
    assert.equal(two.warnings.filter((m) => /overlaps scope 1 of "dh".*can’t be told/.test(m)).length, 1, protocol + ': ' + two.warnings.join('\n'));
  }
  // a routed GRE tunnel carries no segment: the two leaves' VLANs stay apart
  const routed = run(stretched('gre', STATIC));
  assert.deepEqual(about(routed.warnings).filter((m) => /statically/.test(m)), []);
});

/** CPU seconds of loading, for files at the format's limits. */
function loadSeconds(text) {
  const before = process.cpuUsage();
  const r = validate.loadModel(text);
  const used = process.cpuUsage(before);
  return { r, seconds: (used.user + used.system) / 1e6 };
}

/** Routers of 64 interfaces each, cabled in pairs: `n` interfaces in all. */
function routers(n, iface) {
  const count = n / 64;
  let devices = '';
  let links = '';
  for (let d = 0; d < count; d++) devices += `  - id: h${d}\n    type: router\n    interfaces: [${Array.from({ length: 64 }, (_, i) => iface(d, i)).join(', ')}]\n`;
  for (let d = 0; d + 1 < count; d += 2) for (let i = 0; i < 64; i++) links += `  - {id: m${d}x${i}, a: "h${d}:p${i}", b: "h${d + 1}:p${i}"}\n`;
  return { devices, links };
}

test('one address on thousands of interfaces loads quickly', () => {
  // (the earlier pairwise comparison took over 100 s here)
  const x = routers(5120, (d, i) => `{id: p${i}, vrf: v${d}x${i}, ip: 10.0.0.1/24}`);
  const { r, seconds } = loadSeconds(`netatlas: 1\ndevices:\n${x.devices}links:\n${x.links}`);
  assert.deepEqual(r.errors, []);
  assert.ok(seconds < 15, `${seconds} s`);
});

test('many scopes against many static addresses load quickly', () => {
  // (9216 addresses in every range, none on a scope's segment; the earlier scan of all of them per scope grew with the product)
  const x = routers(9216, (d, i) => `{id: p${i}, vrf: v${i}, ip: 10.0.${1 + (d % 200)}.${i + 1}/16}`);
  let servers = '';
  let networks = '';
  let cables = '';
  for (let s = 0; s < 500; s++) {
    servers += `  - {id: s${s}, type: server, interfaces: [{id: e0, ip: 10.0.0.1/16}], services: {dhcp: {scopes: [{network: n${s}, range: ${s % 2 ? '10.0.101.0-10.0.200.200' : '10.0.1.0-10.0.100.200'}, gateway: 10.0.0.2, dns: 10.0.0.2}]}}}\n`;
    networks += `  - {id: n${s}, cidr: 10.0.0.0/16}\n`;
  }
  for (let s = 0; s < 500; s += 2) cables += `  - {id: c${s}, a: "s${s}:e0", b: "s${s + 1}:e0"}\n`;
  const { r, seconds } = loadSeconds(`netatlas: 1\ndevices:\n${servers}${x.devices}networks:\n${networks}links:\n${cables}${x.links}`);
  // (no error: every pair was gone through, none was cut short by the limit on reported problems)
  assert.deepEqual(r.errors, []);
  assert.ok(seconds < 30, `${seconds} s`);
});
