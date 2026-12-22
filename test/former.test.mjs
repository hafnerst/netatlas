// Error messages that tell a YAML author what to write: keys and values that earlier releases accepted and
// the format no longer has name their replacement (the FORMER table), a "device.interface" or a common
// slip gets a hint, and an empty file is a file, not a "document". Nothing here changes what is valid.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { root, load, validate } from './helpers.mjs';

const { FORMER } = load('yaml/schema.js');
const H = 'netatlas: 1\n';
const DEV = (extra = '') => `devices:\n  - id: a\n    type: router\n${extra}    interfaces:\n      - id: e0\n  - id: b\n    type: router\n    interfaces:\n      - id: e0\n`;
const msgs = (text) => validate.loadModel(text).errors.map((e) => e.message);

/** One file per entry of FORMER, as a release before the change would have written it. */
const FILES = {
  'top key scenarios': { text: H + 'scenarios: []\n', key: 'scenarios', now: 'delete this section' },
  'top key risk_groups': { text: H + 'risk_groups: []\n', key: 'risk_groups', now: 'failure_domains' },
  'device key asn': { text: H + DEV('    asn: 65000\n'), key: 'asn', now: 'protocols: {bgp: {asn' },
  'interface key dhcp': { text: H + 'devices:\n  - id: a\n    type: router\n    interfaces:\n      - id: e0\n        dhcp: true\n', key: 'dhcp', now: 'ipv4: dhcp' },
  'linkEnd key mode': { text: H + DEV() + 'links:\n  - id: l\n    a: {device: a, interface: e0, mode: trunk}\n    b: b:e0\n', key: 'mode', now: '"vlans"' },
  'linkEnd key untagged': { text: H + DEV() + 'links:\n  - id: l\n    a: {device: a, interface: e0, untagged: 10}\n    b: b:e0\n', key: 'untagged', now: '"native"' },
  'linkEnd key tagged': { text: H + DEV() + 'links:\n  - id: l\n    a: {device: a, interface: e0, tagged: [10]}\n    b: b:e0\n', key: 'tagged', now: '"vlans"' },
  'linkEnd key networks': { text: H + DEV() + 'links:\n  - id: l\n    a: {device: a, interface: e0, networks: [n]}\n    b: b:e0\n', key: 'networks', now: '"vlans"' },
  'linkEnd key vlans': { text: H + DEV() + 'links:\n  - id: l\n    a: {device: a, interface: e0, vlans: [10]}\n    b: b:e0\n', key: 'vlans', now: '"vlans"' },
  'relation key directed': { text: H + DEV() + 'relations:\n  - id: r\n    protocol: ospf\n    endpoints: [a:e0, b:e0]\n    directed: true\n', key: 'directed', now: 'direction' },
  'relation key network': { text: H + DEV() + 'relations:\n  - id: r\n    protocol: ospf\n    endpoints: [a:e0, b:e0]\n    network: n\n', key: 'network', now: 'over' },
  'relEndpoint key role': { text: H + DEV() + 'relations:\n  - id: r\n    protocol: ospf\n    endpoints: [{device: a, interface: e0, role: x}, b:e0]\n', key: 'role', now: 'attrs' },
  'relEndpoint key address': { text: H + DEV() + 'relations:\n  - id: r\n    protocol: ospf\n    endpoints: [{device: a, interface: e0, address: 10.0.0.1}, b:e0]\n', key: 'address', now: 'attrs' },
  'relEndpoint key attrs': { text: H + DEV() + 'relations:\n  - id: r\n    protocol: ospf\n    endpoints: [{device: a, interface: e0, attrs: {x: 1}}, b:e0]\n', key: 'attrs', now: 'attrs' },
  'deviceType value separation_gateway': { text: H + 'devices:\n  - id: a\n    type: separation_gateway\n', value: 'separation_gateway', now: 'security_gateway' },
  'simulation key allow': { text: H + 'devices:\n  - id: a\n    type: firewall\n    simulation: {allow: "tcp/443"}\n', key: 'allow', now: 'communication_matrix row', sim: true },
  'policy key default': { text: H + 'devices:\n  - id: a\n    type: router\n    policy: {default: deny}\n', key: 'default', now: 'default_action: allow or deny' },
  'policy key rules': { text: H + 'devices:\n  - id: a\n    type: router\n    policy: {enabled: true, default_action: deny, rules: [{action: permit}]}\n', key: 'rules', now: "communication_matrix" },
  'nat key rules': { text: H + 'devices:\n  - id: a\n    type: router\n    interfaces: [{id: i, ip: 10.0.0.1/24}, {id: o, ip: 10.0.1.1/24}]\n    services:\n      nat: {enabled: true, inside: [i], outside: [o], rules: [{type: pat, source: any}]}\n', key: 'rules', now: 'nat_rules' },
  'simulation key default_action': { text: H + 'devices:\n  - id: a\n    type: firewall\n    simulation: {default_action: reject}\n', key: 'default_action', now: 'deny_action', sim: true },
};

test('every entry of FORMER has a file, and each file’s error names the replacement', () => {
  const names = FORMER.map((f) => `${f.scope} ${f.kind === 'key' ? 'key' : 'value'} ${f.old}`);
  assert.deepEqual(Object.keys(FILES).sort(), names.sort(), 'one file per FORMER entry, and no entry without a file');
  for (const f of FORMER) assert.match(f.since, /^0\.1\.\d+$/, `${f.old}: the release`);
  for (const [name, c] of Object.entries(FILES)) {
    const all = msgs(c.text);
    const re = c.sim ? new RegExp(`^unknown simulation attribute "${c.key}" \\(`) : c.key ? new RegExp(`^unknown key "${c.key}" \\(`) : new RegExp(`^unknown device type "${c.value}" \\(`);
    const hit = all.filter((m) => re.test(m));
    assert.ok(hit.length >= 1, `${name}: ${all.join(' | ')}`);
    assert.ok(hit[0].includes(c.now), `${name}: ${hit[0]}`);
    assert.doesNotMatch(hit[0], /\(known: /, `${name}: a replacement, not a list of keys`);
  }
});

test('the messages that already named a replacement are unchanged', () => {
  assert.ok(msgs(FILES['interface key dhcp'].text).includes('unknown key "dhcp" (write "ipv4: dhcp" instead: the IPv4 method replaced the earlier DHCP flag)'));
  assert.ok(msgs(FILES['device key asn'].text).includes('unknown key "asn" (the AS number belongs to BGP: enable it with protocols: {bgp: {asn: …}})'));
  assert.ok(msgs(FILES['linkEnd key mode'].text).includes('unknown key "mode" (a port\'s VLANs are configured on the port: "vlans" on the device\'s interface (one VLAN: access; several: trunk))'));
});

test('FORMAT.md lists every removed key and value, so its claim that they are reported with what to write instead is true', () => {
  const format = readFileSync(join(root, 'docs', 'FORMAT.md'), 'utf8');
  const at = format.indexOf('### Keys and values that were removed');
  assert.ok(at > 0, 'the section exists');
  const section = format.slice(at, format.indexOf('\n### ', at + 10) > 0 ? format.indexOf('\n### ', at + 10) : undefined);
  for (const f of FORMER) assert.ok(section.includes(`\`${f.old}\``), `FORMAT.md names ${f.old}`);
});

test('a link or relation end written device.interface (or with a space or "/") says how to write it', () => {
  const link = (a) => msgs(H + DEV() + `links:\n  - id: l\n    a: ${a}\n    b: b:e0\n`);
  assert.ok(link('a.e0').includes('unknown device "a.e0" — did you mean "a:e0"? (an interface is written device:interface)'), link('a.e0').join('|'));
  assert.ok(link('"a e0"').some((m) => /did you mean "a:e0"\?/.test(m)));
  assert.ok(link('a/e0').some((m) => /did you mean "a:e0"\?/.test(m)));
  const rel = msgs(H + DEV() + 'relations:\n  - id: r\n    protocol: ospf\n    endpoints: [a.e0, b:e0]\n');
  assert.ok(rel.some((m) => /unknown device "a\.e0" — did you mean "a:e0"\?/.test(m)), rel.join('|'));
  // no hint when the part before the separator is no device, and the spelling suggestion stays
  assert.ok(link('zz.e0').includes('unknown device "zz.e0" (known: a, b)'));
  assert.ok(link('aa').some((m) => /unknown device "aa" — did you mean "a"\?/.test(m)));
  // a valid end is still valid
  assert.deepEqual(link('a:e0'), []);
});

test('an unknown key gets the key of the same meaning, else the closest known key', () => {
  const one = (text, key) => msgs(text).find((m) => m.startsWith(`unknown key "${key}"`));
  assert.equal(one(H + 'name: x\n', 'name'), 'unknown key "name" — did you mean "title"? (the model\'s name)');
  assert.match(one(H + 'version: 2\n', 'version'), /netatlas: 1/);
  assert.match(one(H + DEV("    name: r\n"), 'name'), /did you mean "label"\?/);
  assert.match(one(H + 'devices:\n  - id: a\n    type: router\n    interfaces:\n      - id: e0\n        addresses: [10.0.0.1/24]\n', 'addresses'), /did you mean "ip"\?/);
  assert.match(one(H + DEV() + 'links:\n  - id: l\n    ends: [a:e0, b:e0]\n', 'ends'), /"a:" and "b:"/);
  assert.match(one(H + DEV() + 'relations:\n  - id: r\n    protocol: ospf\n    a: a:e0\n    b: b:e0\n', 'a'), /"endpoints:"/);
  assert.match(one(H + 'networks:\n  - id: n\n    subnet: 10.0.0.0/24\n', 'subnet'), /did you mean "cidr"\?/);
  // a typo near a known key still gets the spelling suggestion
  assert.match(one(H + 'titl: x\n', 'titl'), /did you mean "title"\?/);
  // and a key that is nowhere known still gets the list
  assert.match(one(H + 'zzzz: x\n', 'zzzz'), /\(known: netatlas, title,/);
  // a key that is valid where it is written is not touched: "name" is no alias for a protocol parameter, "a" is a link key
  assert.deepEqual(msgs(H + DEV() + 'links:\n  - id: l\n    a: a:e0\n    b: b:e0\n'), []);
});

test('the empty-file message says file and model', () => {
  assert.deepEqual(msgs(''), ['the file is empty — a model starts with "netatlas: 1"']);
  assert.ok(msgs('').every((m) => !/document/i.test(m)));
});
