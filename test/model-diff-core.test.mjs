// The model half of a comparison (src/analysis/model-diff.ts, diff-parts.ts): what counts as a difference, how
// objects are matched, which rows moved, and that no secret gets into the result.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { example, exampleNames, load, validate, yaml } from './helpers.mjs';

const D = load('analysis/model-diff.js');
const P = load('analysis/diff-parts.js');
const W = load('yaml/write.js');

/** a text the loader takes without an error: a fixture it refuses proves nothing about real files */
const valid = (text) => {
  assert.deepEqual(validate.loadModel(text).errors.map((e) => `${e.path}: ${e.message}`), [], text);
  return text;
};
const diff = (a, b) => D.modelDiff(validate.loadModel(valid(a)), validate.loadModel(valid(b)));
/** the same for files with errors on purpose */
const diffBroken = (a, b) => D.modelDiff(validate.loadModel(a), validate.loadModel(b));
/** A difference as short text: "device r1 changed [mtu 1500 → 9000] {interface e0 removed}" */
const line = (o) =>
  [o.kind, o.id, o.change + (o.moved ? ` ${o.moved.from}→${o.moved.to}` : '')].filter(Boolean).join(' ') +
  (o.renamedFrom ? ` from ${o.renamedFrom}` : '') +
  (o.fields.length ? ` [${o.fields.map((f) => `${f.path} ${D.fieldText(f)}`).join('; ')}]` : '') +
  (o.children.length ? ` {${o.children.map(line).join('; ')}}` : '');
const lines = (a, b) => diff(a, b).objects.map(line);
const linesBroken = (a, b) => diffBroken(a, b).objects.map(line);

const HEAD = 'netatlas: 1\n';
const BASE = `${HEAD}title: T
devices:
  - {id: r1, type: router, interfaces: [{id: e0, ip: 10.0.0.1/24}, {id: e1}]}
  - {id: r2, type: router, interfaces: [{id: e0, ip: 10.0.0.2/24}]}
links:
  - {id: l1, a: "r1:e0", b: "r2:e0", medium: copper}
`;

/** the tree with every mapping's keys turned round and every text quoted */
function reshaped(n) {
  if (n.kind === 'map') return { kind: 'map', line: 0, col: 0, entries: new Map([...n.entries].reverse().map(([k, e]) => [k, { ...e, value: reshaped(e.value) }])) };
  if (n.kind === 'seq') return { kind: 'seq', line: 0, col: 0, items: n.items.map(reshaped) };
  return typeof n.value === 'string' ? { ...n, before: ['# a comment'], quoted: true, style: 'double' } : { ...n };
}

test('every example equals itself, also with other key order, quoting, comments and indentation', () => {
  assert.ok(exampleNames.length > 20);
  for (const name of exampleNames) {
    const text = example(name);
    const other = W.stringifyYaml(reshaped(yaml.parseYaml(text)));
    assert.notEqual(other, text);
    for (const b of [text, other]) assert.deepEqual(diff(text, b), { objects: [], display: [] }, name);
  }
});

test('the spellings the loader reads alike are no difference; a written default is one', () => {
  const same = BASE.replace('ip: 10.0.0.1/24', 'ip: ["10.0.0.1/24"]').replace('a: "r1:e0"', 'a: {interface: e0, device: r1}').replace('{id: e1}', '{id: e1, vlans: [], mtu: }');
  assert.deepEqual(lines(BASE, same), []);
  assert.deepEqual(lines(BASE, BASE.replace('medium: copper', 'medium: copper, direction: bidirectional')), ['cable l1 changed [direction added: bidirectional]']);
  assert.deepEqual(lines(BASE, BASE.replace('a: "r1:e0"', 'a: {device: r1, interface: e1}')), ['cable l1 changed [a r1:e0 → r1:e1]']);
});

test('objects are matched by id, whatever their order; a device’s interfaces are listed under it', () => {
  const b = `${HEAD}title: U
devices:
  - {id: r2, type: router, interfaces: [{id: e0, ip: 10.0.0.2/24}]}
  - {id: r1, type: router, interfaces: [{id: e1, mtu: 9000}]}
  - {id: r3, type: switch}
`;
  const d = diff(BASE, b);
  assert.deepEqual(d.objects.map(line), ['model changed [title T → U]', 'device r1 changed {interface e0 removed; interface e1 changed [mtu added: 9000]}', 'device r3 added', 'cable l1 removed']);
  assert.equal(D.countDifferences(d.objects), 5);
  assert.equal(d.objects[3].about, 'r1:e0 – r2:e0');
  assert.deepEqual(d.objects[3].ref, { before: 'link:l1' });
  assert.deepEqual(d.objects[1].children[0].ref, { before: 'iface:r1:e0', after: 'device:r1' }, 'a removed interface leads to its device');
});

test('an ordered ruleset: a moved row is a difference, once for a long move, twice for a swap', () => {
  const rows = (ids) => `${HEAD}devices:\n  - id: fw\n    type: firewall\n    communication_matrix:\n${ids.map((i) => `      - {id: cm-${i}, action: ACCEPT, Comment: c${i}}\n`).join('')}`;
  assert.deepEqual(lines(rows([1, 2, 3, 4]), rows([1, 3, 2, 4])), ['device fw changed {rule cm-3 moved 3→2; rule cm-2 moved 2→3}']);
  assert.deepEqual(lines(rows([1, 2, 3, 4]), rows([2, 3, 4, 1])), ['device fw changed {rule cm-1 moved 1→4}']);
  assert.deepEqual(lines(rows([1, 2, 3]), rows([1, 9, 2, 3])), ['device fw changed {rule cm-9 added}'], 'an inserted row moves nothing');
  const d = diff(rows([1, 2]), rows([2, 1]).replace('c2', 'x'));
  assert.equal(d.objects[0].children[0].change, 'changed');
  assert.ok(d.objects[0].children[0].moved);
});

test('movedKeys agrees with a search of every longest common subsequence', () => {
  const brute = (a, b) => {
    const keys = b.filter((k) => a.includes(k));
    let best = [];
    let len = -1;
    for (let m = 0; m < 1 << keys.length; m++) {
      const s = keys.filter((_, i) => m & (1 << i));
      if (s.length < len || s.some((k, i) => i && a.indexOf(s[i - 1]) > a.indexOf(k))) continue;
      if (s.length > len) best = [];
      len = s.length;
      best.push(s);
    }
    return keys.filter((k) => !best.every((s) => s.includes(k)));
  };
  let seed = 7;
  const next = (n) => (seed = (seed * 1103515245 + 12345) % 2147483648) % n;
  const shuffled = () => {
    const x = ['a', 'b', 'c', 'd', 'e', 'f', 'g'];
    for (let i = x.length - 1; i > 0; i--) {
      const j = next(i + 1);
      [x[i], x[j]] = [x[j], x[i]];
    }
    return x.slice(0, 4 + next(4));
  };
  for (let n = 0; n < 300; n++) {
    const a = shuffled();
    const b = shuffled();
    assert.deepEqual([...P.movedKeys(a, b)], brute(a, b), `${a} / ${b}`);
  }
  const many = Array.from({ length: 50000 }, (_, i) => 'k' + i);
  assert.deepEqual([...P.movedKeys(many, many.slice(1).concat('k0'))], ['k0']);
});

test('a rename is only called one when everything else is equal and nothing else could be it', () => {
  const dev = (...ids) => `${HEAD}devices:\n${ids.map((i) => `  - {id: ${i}, type: switch, role: core}\n`).join('')}`;
  const d = diff(dev('a'), dev('b'));
  assert.deepEqual(d.objects.map(line), ['device a removed', 'device b added from a']);
  assert.equal(d.objects[0].renamedTo, 'b');
  assert.ok(!diff(dev('a'), dev('b').replace('core', 'access')).objects.some((o) => o.renamedFrom));
  assert.ok(!diff(dev('a', 'c'), dev('b')).objects.some((o) => o.renamedFrom), 'two could be it');
});

test('routes are named by destination, and by their way where several lead there', () => {
  const r = (routes) => `${HEAD}devices:\n  - id: r\n    type: router\n    routes: [${routes}]\n`;
  assert.deepEqual(lines(r('{prefix: 0.0.0.0/0, via: 10.0.0.1}'), r('{prefix: 0.0.0.0/0, via: 10.0.0.2}')), ['device r changed {route 0.0.0.0/0 changed [via 10.0.0.1 → 10.0.0.2]}']);
  assert.deepEqual(lines(r('{prefix: 0.0.0.0/0, via: 10.0.0.1}'), r('{prefix: 0.0.0.0/0, via: 10.0.0.2}, {prefix: 0.0.0.0/0, via: 10.0.0.1}')), ['device r changed {route 0.0.0.0/0 via 10.0.0.2 added}']);
});

test('services, settings and the display group', () => {
  const dev = (more) => `${HEAD}devices:\n  - {id: r, type: router, router_id: 10.0.0.1${more}}\n`;
  assert.deepEqual(lines(dev(''), dev(', protocols: {ospf: }')), ['device r changed [protocols.ospf added: {}]'], 'a service that is on without parameters');
  assert.deepEqual(lines(dev(', protocols: {ospf: }'), dev(', protocols: {ospf: {}}')), []);
  assert.deepEqual(lines(dev(''), dev(', settings: {logging: {syslog_servers: [10.0.0.9]}}')), ['device r changed [settings.logging.syslog_servers added: [10.0.0.9]]']);
  assert.deepEqual(lines(dev(', settings: {logging: {ntp_servers: []}}'), dev('')), ['device r changed [settings.logging.ntp_servers removed: []]'], 'an empty list overrides a profile');
  const d = diff(BASE, BASE + 'show_attrs: [serial]\nlayout: {physical: {r1: [10, 20]}}\nviews: [{id: v1, name: V, view: physical}]\n');
  assert.deepEqual(d.objects, []);
  assert.deepEqual(d.display.map(line), ['layout changed [layout.physical.r1 added: [10, 20]; show_attrs added: [serial]]', 'saved view v1 added']);
});

test('no secret and no reference is in the result, wherever it stands; that it changed is', () => {
  // each place holds `S` in one file and `T` in the other
  const places = [
    `devices: [{id: r, type: router, services: {aaa: {secret: X}}}]`,
    `devices: [{id: r, type: router, settings: {management: {enable_secret: X}}}]`,
    `devices: [{id: r, type: router, settings: {aaa: {servers: [{host: 10.0.0.1, protocol: radius, key: X}]}}}]`,
    `devices: [{id: r, type: router, users: [{name: a, role: admin, auth: password, secret: X}]}]`,
    `devices: [{id: r, type: router, x-cisco-ios: {snmp-server community: "X RO"}}]`,
    `devices: [{id: r, type: router, x-cisco-ios: {"enable secret X": ""}}]`,
    `devices: [{id: r, type: vpn_gateway, services: {vpn: {wireguard: {private_key: X, peers: [{name: p, preshared_key: X}]}}}}]`,
    `devices: [{id: r, type: vpn_gateway, services: {vpn: {ipsec: {peers: [{name: p, certificate: X}]}}}}]`,
    `devices: [{id: r, type: access_point, services: {wireless: {networks: [{id: w, passphrase: X}]}}}]`,
    `devices: [{id: r, type: router, description: "password: X"}]`,
    `devices: [{id: r, type: router, doc: "https://u:X@h.example/"}]`,
    `devices: [{id: r, type: router, attrs: {tunnel: {key: X}}}]`,
    `roles: [{id: o, base: admin, vendor_hints: {cisco-ios: "username x secret X"}}]`,
    `protocols: [{id: foo, category: other, params: [{key: phrase, label: P, type: secret, scope: device}]}]\ndevices: [{id: r, type: router, protocols: {foo: {phrase: X}}}]`,
    `custom_settings: [{id: foo, label: F, scope: device, type: secret}]\ndevices: [{id: r, type: router, settings: {custom: {foo: X}}}]`,
  ];
  const pairs = [['Zq9canaryX7', 'Zq9canaryX8'], ['vault:Zq9canary/a', 'vault:Zq9canary/b'], ['${Zq9canary_A}', '${Zq9canary_B}']];
  for (const p of places) {
    for (const [s, t] of pairs) {
      const text = (x) => HEAD + p.replace(/\bX\b/g, () => (/X\b(?=[},\]])/.test(p) && !/"[^"]*X[^"]*"/.test(p) ? JSON.stringify(x) : x)) + '\n';
      for (const [a, b] of [[text(s), text(t)], [HEAD, text(t)], [text(s), HEAD]]) {
        assert.ok(validate.loadModel(a).root && validate.loadModel(b).root, a);
        const unknown = [a, b].flatMap((x) => validate.loadModel(x).errors.filter((e) => /unknown (key|setting)/.test(e.message)));
        assert.deepEqual(unknown.map((e) => e.path), [], 'the fixture writes it where the format has it');
        const d = diffBroken(a, b);
        assert.ok(d.objects.length > 0, p);
        const out = JSON.stringify(d) + d.objects.map(line).join();
        assert.ok(!out.includes('Zq9canary'), `${p}: ${out}`);
        if (a !== HEAD && b !== HEAD) assert.match(out, /secret (changed|added|removed)/, p);
      }
    }
  }
  assert.deepEqual(linesBroken(HEAD + places[2].replace('X', 'vault:a') + '\n', HEAD + places[2].replace('X', 'vault:b') + '\n'), ['device r changed [settings.aaa.servers secret changed]']);
  assert.equal(P.isSecretKey('public_key'), false);
});

test('a setting is a secret by its type, not its name: a weakened password policy is shown', () => {
  const K = load('model/settings-catalog.js');
  const text = (type, key, v) => {
    const [cat, name] = key.split('.');
    return `${HEAD}devices:\n  - {id: r, type: ${type}, settings: {${cat}: {${name}: ${v}}}}\n`;
  };
  const dev = (key, v) => text('router', key, v);
  assert.deepEqual(lines(dev('users.password_min_length', 14), dev('users.password_min_length', 6)), ['device r changed [settings.users.password_min_length 14 → 6]']);
  let shown = 0;
  let hidden = 0;
  for (const s of K.SETTINGS) {
    const t = s.type;
    const pair = t.kind === 'bool' ? ['true', 'false'] : t.kind === 'number' ? [t.min, t.max] : t.kind === 'enum' ? [t.values[0], t.values[1]] : t.kind === 'secret' ? ['vault:a', 'vault:b'] : null;
    if (!pair || pair[1] === undefined) continue;
    // at its own place in a file: a device's setting on a class that has it, an interface's in a port profile
    const [cat, name] = s.id.split('.');
    const file = (v) => (s.scope === 'interface' ? `${HEAD}port_profiles: [{id: p, settings: {${cat}: {${name}: ${v}}}}]\n` : `${HEAD}config_profiles: [{id: p, settings: {${cat}: {${name}: ${v}}}}]\n`);
    const [x, y] = pair.map(file);
    if (s.home) continue; // (written as a key of the device or port, not under settings)
    const f = diff(x, y).objects[0].fields[0];
    if (t.kind === 'secret') hidden++;
    else shown++;
    assert.equal(f.path, 'settings.' + s.id);
    assert.equal(D.fieldText(f), t.kind === 'secret' ? 'secret changed' : `${pair[0]} → ${pair[1]}`, s.id);
  }
  assert.ok(shown > 20 && hidden >= 2, `${shown} / ${hidden}`);
  // every secret column of a table is hidden
  for (const s of K.SETTINGS.filter((x) => x.type.kind === 'table')) {
    for (const col of s.type.columns.filter((x) => x.type === 'secret')) assert.deepEqual(linesBroken(dev(s.id, `[{${col.id}: Zq9a}]`), dev(s.id, `[{${col.id}: Zq9b}]`)), [`device r changed [settings.${s.id} secret changed]`]);
  }
  // a value its type doesn't take may be the secret itself
  assert.deepEqual(linesBroken(dev('users.password_hash', 'Zq9a'), dev('users.password_hash', 'Zq9b')), ['device r changed [settings.users.password_hash secret changed]']);
  const custom = (type, v) => `${HEAD}custom_settings: [{id: key_rotation, label: K, scope: device, ${type}}]\n` + dev('custom.key_rotation', v).slice(HEAD.length);
  assert.deepEqual(lines(custom('type: number, min: 1, max: 90', 30), custom('type: number, min: 1, max: 90', 60)), ['device r changed [settings.custom.key_rotation 30 → 60]']);
  // a secret by its declaration alone, also when the file (wrongly) holds it as text
  assert.deepEqual(linesBroken(custom('type: secret', 'Zq9a').replaceAll('key_rotation', 'phrase'), custom('type: secret', 'Zq9b').replaceAll('key_rotation', 'phrase')), ['device r changed [settings.custom.phrase secret changed]']);
  // a category that one side doesn't have: each setting is still a field of its own
  assert.deepEqual(lines(HEAD + 'devices: [{id: r, type: router}]\n', valid(`${HEAD}devices: [{id: r, type: router, settings: {users: {password_min_length: 6, password_min_digits: 1}}}]\n`)), ['device r changed [settings.users.password_min_digits added: 1; settings.users.password_min_length added: 6]']);
  assert.equal(P.isSecretKey('auth-key-id'), false, 'the number of a key');
  assert.equal(P.isSecretKey('auth-key'), true);
});

test('files that are no model are not compared; files with errors are', () => {
  const ok = validate.loadModel(BASE);
  for (const bad of ['a: [1', '- 1\n', '', 'title: x\n', 'netatlas: 2\n']) {
    const why = D.notComparable(ok, validate.loadModel(bad));
    assert.equal(why.length, 1, bad);
    assert.equal(why[0].side, 'after');
    assert.ok(why[0].message.length > 5);
    assert.throws(() => D.modelDiff(ok, validate.loadModel(bad)));
  }
  const twice = D.notComparable(ok, validate.loadModel(HEAD + 'x:\n  enable secret Zq9canary: a\n  enable secret Zq9canary: b\n'));
  assert.match(twice[0].message, /duplicate key "\(secret\)"/);
  assert.deepEqual(linesBroken(BASE, BASE.replace('medium: copper', 'medium: copper, colour: red')), ['cable l1 changed [colour added: red]']);
});

test('the result does not depend on the order of the file, and model text can’t reach a prototype', () => {
  const b = BASE.replace('type: router, interfaces: [{id: e0, ip: 10.0.0.2/24}]', 'type: router, attrs: {__proto__: x, constructor: y}, interfaces: [{id: e0, ip: 10.0.0.2/24}]');
  const turned = W.stringifyYaml(reshaped(yaml.parseYaml(b)));
  assert.equal(JSON.stringify(diff(BASE, b)), JSON.stringify(diff(BASE, turned)));
  assert.match(lines(BASE, b)[0], /attrs\.__proto__ added: x; attrs\.constructor added: y/);
});
