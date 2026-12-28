// The functional half of a comparison (src/analysis/functional-diff.ts, functional-diff-text.ts) and the script
// (scripts/model-diff.mjs): dependencies, device configurations and findings compared, nothing taken for unchanged
// that was not compared, and no secret anywhere.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { example, exampleNames, load, root, validate } from './helpers.mjs';
import { compareTexts, diffText, plainLine } from '../scripts/model-diff.mjs';

const F = load('analysis/functional-diff.js');
const T = load('analysis/functional-diff-text.js');
const diff = (a, b) => F.functionalDiff(validate.loadModel(a), validate.loadModel(b));
const config = (d, id) => d.configurations.find((c) => c.device === id);
const lines = (d, id) => config(d, id).lines.map(T.configLineText);

const NET = `netatlas: 1
title: t
devices:
  - id: gw
    type: router
    routes: [{prefix: 10.77.0.0/16, blackhole: true}]
    settings:
      aaa: {enabled: true, servers: [{host: 10.99.0.9, protocol: radius, key: "vault:net/one"}]}
      logging: {syslog: true, syslog_servers: [10.99.0.9]}
    interfaces:
      - {id: e0, ip: 10.1.0.1/24}
      - {id: mgmt0, ip: 10.99.0.1/24}
  - id: msrv
    type: server
    services: {aaa: {protocol: radius, secret: <one>}, syslog: {}}
    interfaces: [{id: m0, ip: 10.99.0.9/24}]
links:
  - {id: lm, medium: copper, a: "gw:mgmt0", b: "msrv:m0"}
`;
const NO_CABLE = NET.replace(/links:[^]*$/, '');
const swap = (t, a, b) => {
  assert.ok(t.includes(a), a);
  return t.replace(a, b);
};

const FW = `netatlas: 1
title: t
devices:
  - id: fw
    type: firewall
    policy: {enabled: true, default_action: deny, stateful: true}
    interfaces: [{id: e0, ip: 10.1.0.1/24}, {id: e1, ip: 10.2.0.1/24}]
    communication_matrix:
      - {id: cm-1, action: ACCEPT, s-ip: 10.1.0.5/32, d-ip: 10.2.0.5/32, p-type: TCP, d-port: 443}
      - {id: cm-2, action: DENY, s-ip: 10.1.0.6/32, d-ip: 10.2.0.6/32, p-type: TCP, d-port: 22}
      - {id: cm-3, action: ACCEPT, s-ip: 10.1.0.7/32, d-ip: 10.2.0.7/32, p-type: UDP, d-port: 53}
`;

test('every example against itself: nothing changed, and every device is accounted for', () => {
  assert.ok(exampleNames.length > 20);
  for (const name of exampleNames) {
    const m = validate.loadModel(example(name));
    const d = F.functionalDiff(m, validate.loadModel(example(name)));
    assert.equal(d.counts.changes, 0, name);
    assert.equal(d.configurations.length, m.model.devices.length, name);
    assert.deepEqual(d.dependencies.undrawn, [], name);
  }
});

test('the management interface removed: the services are lost, with the evaluator’s reason', () => {
  const after = swap(NO_CABLE, '      - {id: mgmt0, ip: 10.99.0.1/24}\n', '');
  const d = diff(NET, after);
  assert.deepEqual(d.dependencies.changes.map((c) => [c.label, c.before.word, c.after.word]), [
    ['gw → msrv syslog', 'reachable', 'unreachable'],
    ['gw → msrv AAA', 'reachable', 'unreachable'],
  ]);
  for (const c of d.dependencies.changes) assert.match(c.after.reason, /no route/);
  assert.deepEqual(config(d, 'gw').lines.map((l) => [l.path, l.change, l.after.state]), [['interfaces.mgmt0', 'removed', 'absent']]);
  assert.equal(config(d, 'msrv').status, 'unchanged');
});

test('only the cable removed: the services are not established any more, and the note names the cable', () => {
  const d = diff(NET, NO_CABLE);
  assert.deepEqual(d.dependencies.changes.map((c) => [c.label, c.before.word, c.after.word]), [
    ['gw → msrv syslog', 'reachable', 'not determinable'],
    ['gw → msrv AAA', 'reachable', 'not determinable'],
  ]);
  assert.deepEqual(d.dependencies.undrawn.map((n) => [n.label, n.iface, n.links]), [
    ['gw → msrv AAA', 'gw:mgmt0', ['lm']],
    ['gw → msrv syslog', 'gw:mgmt0', ['lm']],
  ]);
  assert.match(d.dependencies.undrawn[0].text, /not drawn/);
  // the other way round nothing is newly undrawn
  assert.deepEqual(diff(NO_CABLE, NET).dependencies.undrawn, []);
  assert.match(diffText(compareTexts(NET, NO_CABLE)), /cable lm: removed.*\n(?: {4}.*\n)* {4}note: gw → msrv AAA is not established any more/);
});

test('two rows swapped are moved, a row changed or added is that, never unchanged', () => {
  const [r1, r2, r3] = FW.split('\n').filter((l) => /id: cm-\d/.test(l));
  const d = diff(FW, swap(FW, `${r1}\n${r2}`, `${r2}\n${r1}`));
  assert.deepEqual(lines(d, 'fw'), ['communication_matrix.cm-2: moved from place 2 to 1', 'communication_matrix.cm-1: moved from place 1 to 2']);
  // one row taken past the others moved alone
  assert.deepEqual(lines(diff(FW, swap(FW, `${r1}\n${r2}\n${r3}`, `${r2}\n${r3}\n${r1}`)), 'fw'), ['communication_matrix.cm-1: moved from place 1 to 3']);
  assert.deepEqual(lines(diff(FW, swap(FW, 'action: DENY', 'action: REJECT')), 'fw'), ['communication_matrix.cm-2.action: DENY → REJECT']);
  // a row added above the others moves none of them
  const added = diff(FW, swap(FW, r1, `${r1.replace('cm-1', 'cm-9').replace('.0.5', '.0.9')}\n${r1}`));
  assert.deepEqual(config(added, 'fw').lines.map((l) => [l.path, l.change]), [['communication_matrix.cm-9', 'added']]);
});

test('blocked: on one side a change with its blockers, on both not comparable, never unchanged', () => {
  const blocked = swap(FW, ', default_action: deny', '');
  const now = config(diff(FW, blocked), 'fw');
  assert.equal(now.status, 'blocked');
  assert.ok(now.blockersAfter.some((b) => b.what === 'policy.default_action'));
  assert.equal(config(diff(blocked, FW), 'fw').status, 'unblocked');
  const both = diff(blocked, blocked);
  assert.equal(config(both, 'fw').status, 'not_comparable');
  // (the device, and the checks, which did not run: a policy without a default action is a format error)
  assert.deepEqual(both.counts, { changes: 0, notComparable: 2 });
  assert.ok(T.functionalRows(both).some((r) => r.kind === 'not_comparable' && r.subject === 'fw' && r.details.length));
});

test('a setting moved into a profile is no functional change; absent, false and not stated are three things', () => {
  const own = 'netatlas: 1\ndevices:\n  - {id: r1, type: router, settings: {logging: {syslog: false}}}\n';
  const profile = 'netatlas: 1\nconfig_profiles:\n  - {id: p, settings: {logging: {syslog: false}}}\ndevices:\n  - {id: r1, type: router, profiles: [p]}\n';
  const none = 'netatlas: 1\ndevices:\n  - {id: r1, type: router}\n';
  assert.equal(config(diff(own, profile), 'r1').status, 'unchanged');
  const l = config(diff(own, none), 'r1').lines.find((x) => x.path === 'settings.logging.syslog');
  assert.deepEqual([l.before, l.after], [{ state: 'value', text: 'false' }, { state: 'not_stated' }]);
  const up = 'netatlas: 1\ndevices:\n  - {id: r1, type: router, interfaces: [{id: e0, admin_state: down}]}\n';
  assert.deepEqual(lines(diff(up, up.replace(', admin_state: down', '')), 'r1'), ['interfaces.e0.admin_state: down → none']);
});

test('findings: new, resolved, and not moved by an entry added before them', () => {
  const routes = (r) => `netatlas: 1\ndevices:\n  - {id: r1, type: router, interfaces: [{id: e0, ip: 10.0.0.1/24}], routes: [${r}]}\n`;
  const self = '{prefix: 10.9.0.0/16, via: 10.0.0.1}';
  const good = '{prefix: 10.8.0.0/16, blackhole: true}';
  const count = (d) => [d.findings.added.length, d.findings.resolved.length, d.findings.changed.length];
  const d = diff(routes(good), routes(`${good}, ${self}`));
  assert.ok(d.findings.added.some((f) => f.check === 'route-nexthop-self'));
  assert.deepEqual(count(diff(routes(self), routes(`${good}, ${self}`))), [0, 0, 0]);
  assert.ok(diff(routes(self), routes(good)).findings.resolved.some((f) => f.check === 'route-nexthop-self'));
});

test('a file with a format error had no checks run: their findings are not comparable, never resolved or new', () => {
  const good = example('consistency-checks.yaml');
  const bad = `${good}\nnonsense_key: 1\n`;
  assert.ok(validate.loadModel(good).findings.length > 50);
  for (const [a, b, sides, say] of [[good, bad, ['after'], /the second file has errors/], [bad, good, ['before'], /the first file has errors/], [bad, bad, ['before', 'after'], /both files have errors/]]) {
    const d = diff(a, b);
    assert.deepEqual(d.findings.checksNotRun, sides);
    for (const f of [...d.findings.added, ...d.findings.resolved]) assert.equal(f.check, undefined);
    // (the error itself is new or resolved, unless both have it)
    assert.equal(d.findings.added.length + d.findings.resolved.length, sides.length === 1 ? 1 : 0);
    assert.ok(d.counts.notComparable >= 1);
    assert.ok(T.functionalRows(d).some((r) => r.part === 'findings' && r.kind === 'not_comparable' && say.test(r.text)));
  }
  assert.deepEqual(diff(good, good).findings.checksNotRun, []);
});

test('no secret: not a reference, not one written as text, in no field, message, path or key', () => {
  // each place that holds one, with a marker that must not come out
  const text = (m) => `netatlas: 1
title: t
config_profiles:
  - {id: p, settings: {snmp: {version: v2c, communities: [{community: "vault:${m}/ro", access: read-only}]}}}
devices:
  - id: gw
    type: router
    profiles: [p]
    settings:
      management: {enable_secret: "vault:${m}/en"}
      aaa: {enabled: true, servers: [{host: 10.99.0.9, protocol: radius, key: "vault:${m}/aaa"}]}
      logging: {ntp: true, ntp_key: "env:${m}_NTP"}
    x-cisco: {"crypto pki": "password vault:${m}/pki"}
    users: [{name: adm, role: admin, auth: password, secret: "vault:${m}/adm"}]
    interfaces: [{id: e0, ip: 10.99.0.1/24}]
  - id: lit
    type: router
    x-cisco: {"snmp-server community ${m}lit": "RO", "username a password ${m}lit2": "x", "enable secret": "${m}lit3"}
    settings: {management: {enable_secret: "${m}lit4"}}
  - {id: srv, type: server, services: {aaa: {protocol: radius, secret: "<${m}>"}}, interfaces: [{id: m0, ip: 10.99.0.9/24}]}
  - {id: srv2, type: server, services: {aaa: {protocol: radius, secret: "${m}lit5"}}}
`;
  const a = text('MARKONE');
  const b = text('MARKTWO');
  const d = compareTexts(a, b);
  assert.equal(d.comparable, true);
  for (const out of [JSON.stringify(d), diffText(d), JSON.stringify(compareTexts(a, 'netatlas: 1\n')), JSON.stringify(compareTexts('netatlas: 1\n', b))]) assert.doesNotMatch(out, /MARK/i);
  const gw = config(d.functional, 'gw');
  assert.equal(gw.status, 'changed', JSON.stringify(gw.blockersAfter));
  assert.ok(gw.lines.length >= 6);
  for (const l of gw.lines) assert.equal(l.secret, true, l.path);
  assert.deepEqual(lines(d.functional, 'srv'), ['services.aaa.secret: secret changed']);
});

test('the script: the same bytes twice, control characters written out, a clear reason, exit codes', () => {
  const dir = mkdtempSync(join(tmpdir(), 'netatlas-diff-'));
  try {
    const file = (n, t) => {
      writeFileSync(join(dir, n), t);
      return join(dir, n);
    };
    const run = (...args) => spawnSync(process.execPath, [join(root, 'scripts', 'model-diff.mjs'), ...args], { encoding: 'utf8' });
    const a = file('a.yaml', NET);
    const evil = file('b.yaml', swap(NET, 'title: t', 'title: "x\\e[31m\\u202Ey"'));
    const one = run(a, evil, '--json');
    assert.equal(one.status, 0, one.stderr);
    assert.equal(one.stdout, run(a, evil, '--json').stdout);
    assert.equal(JSON.parse(one.stdout).counts.model, 1);
    assert.ok(!one.stdout.includes(dir), 'no path');
    assert.match(one.stdout, /^[\x20-\x7e\n]*$/);
    const plain = run(a, evil);
    assert.match(plain.stdout, /x<U\+001B>\[31m<U\+202E>y/);
    const bad = run(a, file('c.yaml', 'a: [\n'));
    assert.equal(bad.status, 2);
    assert.match(bad.stdout, /^Not compared:\n {2}second file, line 1: YAML/);
    assert.equal(run(a).status, 2);
    assert.equal(run(a, join(dir, 'none.yaml')).status, 2);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
  assert.equal(plainLine('a\nb\u200b→'), 'a<U+000A>b<U+200B>→');
});
