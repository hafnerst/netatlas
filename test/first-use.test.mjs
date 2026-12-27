// What a first model runs into (quality review S1-S3, S8, S9, S11): the unfinished
// states a newcomer leaves (no port, no type, no prefix length) are named, wrong
// values are not accepted in silence, and errors say the way out.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { validate, load } from './helpers.mjs';

const { ModelDoc } = load('editor/document.js');
const { tracePath } = load('analysis/trace.js');
const { Simulation } = load('analysis/sim/simulation.js');
const DEV = (more) => `netatlas: 1\ndevices:\n${more}`;
const findings = (text, id) => {
  const r = validate.loadModel(text);
  assert.deepEqual(r.errors.map((e) => e.message), [], 'the format is valid');
  return r.findings.filter((f) => f.check === id);
};

const between = (m) => DEV(`  - {id: a, type: endpoint, interfaces: [{id: e0, ip: 10.0.0.1/24}]}
  - {id: b, type: endpoint, interfaces: [{id: e0, ip: 10.0.0.2/24}]}
  - ${m}
links:
  - {id: l1, a: "a:e0", b: m}
  - {id: l2, a: "b:e0", b: m}
`);

test('cable-no-port: says what the trace does over such a cable (a router: nothing; a switch: bridged)', () => {
  const cases = [['{id: m, type: router}', false], ['{id: m, type: server}', false], ['{id: m, type: switch}', true], ['{id: m, type: switch, unmanaged: true}', true]];
  for (const [m, passes] of cases) {
    const text = between(m);
    const f = findings(text, 'cable-no-port');
    assert.equal(f.length, 2, m);
    assert.ok(f.every((x) => x.severity === 'info' && /names no port at m/.test(x.message)));
    assert.equal(f.every((x) => /can’t send or receive over it/.test(x.message)), !passes, m);
    assert.equal(tracePath(validate.loadModel(text).model, { from: 'a:e0', to: 'b:e0' }).paths[0].end.kind === 'reached', passes, m);
    assert.deepEqual(f.map((x) => x.path), ['links.l1.b', 'links.l2.b']);
  }
});

test('cable-no-port: silent where there is no port to name (a cloud, an external network) and at a device without a type', () => {
  for (const m of ['{id: m, type: cloud}', '{id: m, type: system, purpose: external_network}', '{id: m}']) assert.deepEqual(findings(between(m), 'cable-no-port'), [], m);
  assert.equal(findings(between('{id: m}'), 'device-no-type').length, 1);
  assert.deepEqual(findings(between('{id: m, type: switch}'), 'device-no-type'), []);
});

test('address-no-prefix: an address alone on its subnet; not with a length, not a loopback', () => {
  const one = (ip) => findings(DEV(`  - {id: r1, type: router, interfaces: [{id: e0, ip: "${ip}"}], logical_interfaces: [{id: lo0, type: loopback, ip: 10.255.0.1/32}]}\n`), 'address-no-prefix');
  assert.match(one('10.0.0.1')[0].message, /10\.0\.0\.1 has no prefix length.*10\.0\.0\.1\/24/);
  assert.match(one('2001:db8::1')[0].message, /2001:db8::1\/64/);
  for (const ok of ['10.0.0.1/24', '10.0.0.1/32', 'fe80::1/64']) assert.deepEqual(one(ok), [], ok);
  assert.equal(one('10.0.0.1')[0].path, 'devices.r1.interfaces[0].ip');
});

test('a MAC address that is none is a warning at its field, from a file and from the form; the usual spellings pass', () => {
  const warn = (mac) => validate.loadModel(DEV(`  - {id: h, type: endpoint, interfaces: [{id: e0, mac: "${mac}"}]}\n`)).warnings.filter((w) => /MAC/.test(w.message));
  for (const bad of ['zz', '02:00:00:00:00', '02:00:00:00:00:0g', '02:00-00:00:00:01', '020000000001', '02:00:00:00:00:01:02']) {
    assert.equal(warn(bad).length, 1, bad);
    assert.equal(warn(bad)[0].path, 'devices.h.interfaces[0].mac');
  }
  for (const ok of ['02:00:00:00:00:01', '02-00-00-00-00-01', '0200.0000.0001', '3C:FD:FE:00:10:03']) assert.deepEqual(warn(ok), [], ok);
  const { doc } = ModelDoc.fromText(DEV('  - {id: h, type: endpoint, interfaces: [{id: e0}]}\n'), 't.yaml', 'file');
  doc.setText(['devices', 0, 'interfaces', 0, 'mac'], 'zz');
  assert.equal(doc.errors.length, 0, 'the file still opens');
  assert.ok(doc.warnings.some((w) => /"zz" is not a MAC address/.test(w.message)));
});

test('name: on an interface is answered with its id', () => {
  const e = validate.loadModel(DEV('  - {id: h, type: endpoint, interfaces: [{name: eth0}]}\n')).errors.map((x) => x.message);
  assert.ok(e.some((m) => /unknown key "name" — did you mean "id"\?/.test(m)), e.join('|'));
});

test('a reference to a deleted device: one wording, with the way out; a slip gets its correction only', () => {
  const many = Array.from({ length: 9 }, (_, i) => `  - {id: device${i}x, type: server}\n`).join('');
  const err = (more, devs = many) => validate.loadModel(DEV(devs) + more).errors.map((e) => e.message);
  assert.deepEqual(err('links:\n  - {id: l1, a: gone, b: device1x}\n'), ['there is no device "gone" (deleted or renamed?): choose another device or delete this cable']);
  assert.deepEqual(err('relations:\n  - {id: x, protocol: bgp, endpoints: [device1x, gone]}\n'), ['there is no device "gone" (deleted or renamed?): choose another device or delete this relation']);
  assert.ok(err('', many + '  - {id: s, type: server, services: {aaa: {protocol: radius, secret: "<x>", clients: [gone]}}}\n').some((m) => m === 'there is no device "gone" (deleted or renamed?): choose another device or delete this entry'));
  assert.deepEqual(err('links:\n  - {id: l1, a: devics1x, b: device1x}\n'), ['there is no device "devics1x" — did you mean "device1x"?']);
});

test('YAML that is no model is refused; a model without its version opens and hears of that first', () => {
  const k8s = ModelDoc.fromText('apiVersion: v1\nkind: Pod\nmetadata: {name: x}\nspec: {}\n', 'pod.yaml', 'file');
  assert.equal(k8s.doc, undefined);
  assert.equal(k8s.errors.length, 1);
  assert.match(k8s.errors[0].message, /^this is YAML, but not a NetAtlas model/);
  const noVersion = ModelDoc.fromText('bogus: 1\ndevices: []\n', 'm.yaml', 'file').doc;
  assert.match(noVersion.errors[0].message, /missing format version/);
  assert.match(noVersion.errors[1].message, /unknown key "bogus"/);
  assert.ok(ModelDoc.fromText('netatlas: 1\nspec: {}\n', 'm.yaml', 'file').doc, 'with the version it is a model with a mistake');
});

test('the network of the manual\'s first chapter: no error, no warning, a path both ways, an answered ping; without the gateway of pc2, no answer', () => {
  const text = (gw2) => DEV(`  - {id: pc1, type: endpoint, interfaces: [{id: eth0, ip: 10.0.1.10/24}], routes: [{prefix: 0.0.0.0/0, via: 10.0.1.1}]}
  - {id: sw1, type: switch, interfaces: [{id: eth0, vlans: 1}, {id: eth1, vlans: 1}]}
  - {id: r1, type: router, interfaces: [{id: eth0, ip: 10.0.1.1/24}, {id: eth1, ip: 10.0.2.1/24}]}
  - {id: pc2, type: endpoint, interfaces: [{id: eth0, ip: 10.0.2.10/24}]${gw2 ? ', routes: [{prefix: 0.0.0.0/0, via: 10.0.2.1}]' : ''}}
links:
  - {id: pc1-sw1, a: "pc1:eth0", b: "sw1:eth0"}
  - {id: sw1-r1, a: "sw1:eth1", b: "r1:eth0"}
  - {id: r1-pc2, a: "r1:eth1", b: "pc2:eth0"}
`);
  const r = validate.loadModel(text(true));
  assert.deepEqual([r.errors, r.warnings], [[], []]);
  assert.deepEqual(r.findings.map((f) => f.check), ['snooping-not-configured'], 'only the warning the chapter names');
  assert.equal(r.findings[0].severity, 'warning');
  for (const [from, to] of [['pc1', 'pc2'], ['pc2', 'pc1']]) assert.equal(tracePath(r.model, { from, to }).paths[0].end.kind, 'reached');
  const ping = (m, at) => {
    const sim = new Simulation(m);
    sim.runTo(at);
    const t = sim.sendTest({ from: 'pc1', to: 'pc2', kind: 'icmp' });
    assert.equal(typeof t, 'object', String(t));
    sim.runTo(at + 15000);
    return sim.tests().find((x) => x.id === t.id);
  };
  assert.match(JSON.stringify(ping(r.model, 5000)), /answered/, 'from 5 s on, as the chapter says');
  assert.doesNotMatch(JSON.stringify(ping(r.model, 0)), /answered/, 'before the ports are up');
  const broken = validate.loadModel(text(false)).model;
  assert.notEqual(tracePath(broken, { from: 'pc2', to: 'pc1' }).paths[0]?.end.kind, 'reached');
  assert.doesNotMatch(JSON.stringify(ping(broken, 5000)), /answered/);
});
