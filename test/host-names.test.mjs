// The names of the host list (src/model/host-names.ts): which text may be a host's name or alias, the names hosts
// picked from the model get, and that such names reach the YAML, the device configuration, CSV and XLSX unchanged.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { load, validate } from './helpers.mjs';

const N = load('model/host-names.js');
const H = load('model/host-list.js');
const DC = load('analysis/device-config.js');
const W = load('editor/device-config-yaml.js');
const ED = load('editor/document.js');
const S = load('model/ruleset-sheets.js');
const Y = load('yaml/parse.js');
const ch = (c) => String.fromCodePoint(c);

test('a host name and an alias: no control, invisible or direction character, only the plain space, at most 64 characters, not ANY', () => {
  for (const ok of ['WEB01', 'web 01', 'B' + ch(0xfc) + 'ro-Server', ch(0x6771) + ch(0x4eac), 'a'.repeat(64), '=1+1', 'any1', '10.0.0.5', 'x' + ch(0x1f5a5)]) {
    assert.equal(N.hostNameProblem(ok), null, ok);
    assert.equal(N.hostNameProblem(ok, 'alias'), null, ok);
  }
  // tab, LF, NUL, C1, soft hyphen, Arabic letter mark, zero width space/joiner, direction marks, overrides, isolates,
  // word joiner, line separator, Hangul filler, variation selector, BOM, a tag character, a lone surrogate
  for (const c of [9, 10, 13, 0, 0x85, 0xad, 0x61c, 0x200b, 0x200d, 0x200e, 0x202e, 0x2066, 0x2060, 0x2028, 0x3164, 0xfe0f, 0xfeff, 0xe0041, 0xd800]) {
    for (const t of ['WE' + ch(c) + 'B', 'WEB' + ch(c), ch(c) + 'WEB']) {
      const p = N.hostNameProblem(t);
      assert.match(p, /control, invisible or direction/, 'U+' + c.toString(16));
      assert.ok(!p.includes('WE'), 'the message does not quote the name');
      assert.equal(N.hostNameProblem(t), p, 'the same answer again (no state in the pattern)');
    }
  }
  for (const c of [0xa0, 0x2009, 0x202f, 0x3000]) assert.match(N.hostNameProblem('WEB' + ch(c) + '01'), /no space but the plain one/);
  assert.match(N.hostNameProblem(' WEB'), /no leading or trailing spaces/);
  assert.match(N.hostNameProblem('a'.repeat(65)), /at most 64/);
  assert.match(N.hostNameProblem(''), /needs a name/);
  assert.match(N.hostNameProblem('', 'alias'), /empty/);
  assert.match(N.hostNameProblem('aNy'), /ANY is no host name/);
  assert.match(N.hostNameProblem('ANY', 'alias'), /ANY is no alias/);
  assert.equal(H.hostNameProblem, N.hostNameProblem, 'the host list uses this rule');
  assert.equal(H.HOST_LIMITS.name, N.HOST_NAME_MAX);
});

test('names and aliases of a list are unique ignoring case; a name wins over an alias wherever it stands', () => {
  const p = (hosts) => N.hostNamesProblems(hosts).map((x) => [x.index, x.alias, x.field, x.message]);
  assert.deepEqual(p([{ name: 'WEB01', aliases: ['www', 'mail'] }, { name: 'DB01', aliases: ['db'] }, { name: 'x' }]), []);
  assert.deepEqual(p([{ name: 'WEB01', aliases: ['db01'] }, { name: 'DB01' }]), [[0, 0, 'aliases', 'alias "db01" is the name of another host: names and aliases are unique ignoring case']]);
  assert.deepEqual(p([{ name: 'WEB01', aliases: ['web01', 'www', 'WWW'] }, { name: 'DB01', aliases: ['Www'] }]).map((x) => [x[0], x[1], x[3]]), [
    [0, 0, 'alias "web01" is the host\'s own name'],
    [0, 2, 'alias "WWW" is written twice'],
    [1, 0, 'alias "Www" is an alias of host "WEB01" already'],
  ]);
  assert.deepEqual(p([{ name: 'A' }, { name: 'a' }, { name: 'A' }]).map((x) => x[3]), ['host "a" is listed as "A" already: names are unique ignoring case', 'host "A" is listed twice']);
  assert.match(p([{ name: 'A', aliases: ['x' + ch(0x202e)] }])[0][3], /^an alias holds no control/);
  const many = Array.from({ length: 40 }, (_, k) => 'a' + k);
  const over = N.hostNamesProblems([{ name: 'A', aliases: many }]);
  assert.deepEqual(over.map((x) => [x.alias, x.message]), [[null, 'a host has at most 32 aliases']]);
});

test('picked hosts: device-interface, -addr without an interface name, a network keeps its id, taken names are numbered', () => {
  const n = (picks, taken) => N.pickedHostNames(picks, taken);
  assert.deepEqual(n([{ device: 'edge1', iface: 'Gi0/1.10' }, { device: 'edge1', iface: '' }, { device: 'edge1' }, { device: 'edge1', iface: 'eth0' }, { device: 'edge1', iface: 'eth0' }, { network: 'lan10' }]), [
    'edge1-Gi0-1.10', 'edge1-addr', 'edge1-addr-2', 'edge1-eth0', 'edge1-eth0-2', 'lan10',
  ]);
  // two interfaces that become one name; a name taken in another case
  assert.deepEqual(n([{ device: 'sw', iface: 'Gi0/1' }, { device: 'sw', iface: 'Gi0-1' }], { names: ['SW-GI0-1', 'sw-gi0-1-2'] }), ['sw-Gi0-1-3', 'sw-Gi0-1-4']);
  // a list entry never gets the id of another model object: a rule's cell with it would name that object
  assert.deepEqual(n([{ device: 'a', iface: 'b' }, { device: 'c', iface: 'd' }], { devices: ['a', 'c', 'a-b'], networks: ['c-d'] }), ['a-b-2', 'c-d-2']);
  assert.deepEqual(n([{ network: 'lan' }, { network: 'web' }, { network: 'any' }], { names: ['web'], devices: [], networks: ['lan', 'web', 'any', 'web-2'] }), ['lan', 'web-3', 'any-2']);
  // characters outside A-Z a-z 0-9 . _ - never survive, and no name starts as a formula does
  const odd = n([{ device: '=cmd|x', iface: '../' + ch(0x202e) }, { device: '', iface: '' }, { device: '---', iface: '@a' }]);
  assert.deepEqual(odd, ['cmd-x-..--', 'host-addr', 'host-a']);
});

test('picked names stay within 64 characters, valid and distinct at the model limits, in linear time', () => {
  const long = 'd'.repeat(64);
  const picks = [];
  for (let k = 0; k < 3; k++) picks.push({ device: long, iface: 'TenGigabitEthernet1/0/1' }, { device: long, iface: 'i'.repeat(64) }, { device: long + 'x', iface: 'TenGigabitEthernet1/0/1' });
  picks.push({ network: long }, { network: long });
  const names = N.pickedHostNames(picks);
  assert.ok(names[0].endsWith('-TenGigabitEthernet1-0-1'), 'the interface is kept, the device cut');
  const all = names.concat(N.pickedHostNames(Array.from({ length: 5000 }, () => ({ device: 'edge1', iface: 'eth0' })), { names: Array.from({ length: 5000 }, (_, k) => `edge1-eth0-${k}`) }));
  for (const x of all) assert.equal(N.hostNameProblem(x), null, x);
  assert.equal(new Set(names.map((x) => x.toLowerCase())).size, names.length);
  assert.equal(all[all.length - 1], 'edge1-eth0-9998', '-0 to -4999 are taken: the 5,000 picks get no number and -5000 to -9998');
  // 20,000 hosts of one name each, and a limit-sized odd text: no step grows with the list
  const t0 = process.cpuUsage().user;
  N.pickedHostNames(Array.from({ length: 20000 }, () => ({ device: 'e', iface: 'x' })));
  N.pickedHostNames([{ device: '-'.repeat(1 << 20), iface: '/'.repeat(1 << 20) }]);
  N.hostNamesProblems(Array.from({ length: 5000 }, (_, k) => ({ name: 'n' + k, aliases: Array.from({ length: 32 }, (_x, j) => `a${k}-${j}`) })));
  N.hostNameProblem(' '.repeat(1 << 20) + 'x');
  assert.ok(process.cpuUsage().user - t0 < 3e6, 'under 3 s of CPU (about 0.2 s here)');
});

// ---- where a name goes

const ROW = (id, sh, sip, dh, dip) => ({ id, 's-host': sh, 's-ip': sip, 's-port': 'ANY', 'd-host': dh, 'd-ip': dip, 'd-port': '443', 'p-type': 'TCP', dir: 'UNI', action: 'ACCEPT', ingress: 'ANY', egress: 'ANY', 'filter-group': 'all', description: 'd', source: 's' });
const MODEL = (rows) => `netatlas: 1
title: names
devices:
  - id: fw
    type: firewall
    interfaces: [{id: in, ip: 10.1.0.1/24}, {id: out, ip: 192.0.2.1/24}]
    policy: {enabled: true, default_action: deny, stateful: true, filter_groups: [{name: all, bind: [{at: ANY, dir: in}]}]}
    communication_matrix:
${rows.map((r) => '      - ' + JSON.stringify(r)).join('\n')}
`;
// picked names (also ones that YAML or a spreadsheet could read as a number, a date or a keyword), and typed names and aliases
const PICKED = N.pickedHostNames([{ device: 'edge1', iface: 'Gi0/1.10' }, { device: '2026', iface: '12-23' }, { device: '1', iface: '2' }, { network: '1e5' }, { network: 'null' }, { network: 'true' }, { network: '0x10' }, { network: '010' }, { network: '1.10' }, { network: 'yes' }]);
const TYPED = ['=1+1', '@web', '-x', '+49', '# note', 'a: b', '- a', '"q"', "it's", 'a;=b', '<b>&amp;</b>', '{x}', '[y]', 'B' + ch(0xfc) + 'ro 1', '~', '*a', '&b', '%c', '!d', '\\n'];
const NAMES = PICKED.concat(TYPED);
const ROWS = NAMES.map((n, k) => ROW(`cm-${k + 1}`, n, `10.2.0.${k + 1}/32`, NAMES[NAMES.length - 1 - k], `10.2.0.${NAMES.length - k}/32`));

test('names and aliases reach the host list and the device configuration export as written', () => {
  for (const n of NAMES) assert.equal(N.hostNameProblem(n), null, n);
  const doc = ED.ModelDoc.fromText(MODEL(ROWS), 'x.yaml', 'file').doc;
  assert.equal(doc.addHosts(NAMES.map((name, k) => ({ name, ip: `10.2.0.${k + 1}` }))), NAMES.length);
  const back = validate.loadModel(doc.exportText());
  assert.deepEqual(back.errors.map((e) => e.message), []);
  assert.deepEqual(back.model.hosts.map((h) => h.name), NAMES, 'YAML keeps every name a text');
  const r = DC.buildDeviceConfig(back.model, 'fw');
  assert.deepEqual(r.blockers, [], JSON.stringify(r.blockers));
  const read = Y.parseYaml(W.deviceConfigYaml(r.config));
  assert.deepEqual(read.errors || [], []);
  const seq = (read.root || read.value || read).entries.get('communication_matrix').value;
  const cell = (it, k) => it.entries.get(k).value.value;
  assert.deepEqual(seq.items.map((it) => cell(it, 's-host')), NAMES, 'the exported file reads back as the same texts');
  assert.deepEqual(seq.items.map((it) => cell(it, 'd-host')), NAMES.slice().reverse());
});

test('names survive CSV and XLSX both ways; a name the list refuses is still imported as the cell\'s text, never as a host', async () => {
  const e = { kind: 'communication_matrix', device: 'fw', rows: ROWS };
  const csv = S.rulesetCsv(e);
  assert.deepEqual(csv.notRoundTripping, []);
  // no cell starts as a formula, neither after a comma nor for a spreadsheet that splits at ";"
  for (const line of csv.text.split('\r\n')) for (const c of line.split(/[,;]/)) assert.ok(!/^"?[=+@-]/.test(c), c);
  const x = S.rulesetXlsx(e);
  assert.ok(x.bytes, x.error);
  const xt = await S.importRulesetXlsx(x.bytes);
  assert.ok(!xt.error, xt.error);
  for (const t of [S.importRulesetCsv('communication_matrix', csv.text), xt.tables[0]]) {
    assert.ok(!t.error, t.error);
    assert.deepEqual(t.rows.map((r) => r.row['s-host']), NAMES);
    assert.deepEqual(t.rows.map((r) => r.row['d-host']), NAMES.slice().reverse());
  }
  const bad = ['WEB' + ch(0x200b) + '01', 'WEB' + ch(0xa0) + '01', 'evil' + ch(0x202e) + 'x', 'n'.repeat(65)];
  const t = S.importRulesetCsv('communication_matrix', S.rulesetCsv({ ...e, rows: bad.map((n, k) => ROW(`cm-${k + 1}`, n, '10.2.0.1/32', 'DB01', '10.2.0.2/32')) }).text);
  assert.deepEqual(t.rows.map((r) => r.row['s-host']), bad, 'nothing is repaired silently');
  for (const r of t.rows) assert.equal(H.hostFromCell('communication_matrix', r.row, 's-host'), null, 'not proposed for the host list');
});

test('aliases reach the host list, a rule\'s cell and the device configuration export as written; bad ones are refused by validation', () => {
  const group = (list) => list.map((n) => JSON.stringify(n)).join(', ');
  const hosts = `hosts:\n  - {name: MAIN, ip: 10.2.0.1, aliases: [${group(NAMES.slice(0, 16))}]}\n  - {name: SECOND, ip: 10.2.0.2, aliases: [${group(NAMES.slice(16))}]}\n`;
  const rows = NAMES.map((n, k) => ROW(`cm-${k + 1}`, n, k < 16 ? '10.2.0.1/32' : '10.2.0.2/32', 'ANY', 'ANY'));
  const text = MODEL(rows).replace('devices:\n', hosts + 'devices:\n');
  const back = validate.loadModel(ED.ModelDoc.fromText(text, 'x.yaml', 'file').doc.exportText());
  assert.deepEqual(back.errors.map((e) => e.message), []);
  assert.deepEqual(back.model.hosts.flatMap((h) => h.aliases), NAMES);
  assert.deepEqual(back.warnings.filter((w) => /host list|also named/.test(w.message)), [], 'an alias beside its host\'s address is no problem');
  const r = DC.buildDeviceConfig(back.model, 'fw');
  assert.deepEqual(r.blockers, [], JSON.stringify(r.blockers));
  const plain = DC.dcPlain(r.config);
  assert.deepEqual(plain.communication_matrix.map((x) => x['s-host']), NAMES, 'the alias, not the main name');
  assert.ok(!/MAIN|SECOND|aliases/.test(W.deviceConfigYaml(r.config)), 'the host list itself is not in a device\'s file');
  const bad = validate.loadModel(MODEL([ROWS[0]]).replace('devices:\n', `hosts:\n  - {name: A, ip: 10.2.0.1, aliases: [ok, "x${ch(0x200b)}", ANY, a, "${'n'.repeat(65)}"]}\ndevices:\n`));
  const m = bad.errors.map((e) => e.message).join('\n');
  for (const want of [/an alias holds no control/, /ANY is no alias/, /alias "a" is the host's own name/, /an alias has at most 64/]) assert.match(m, want);
  assert.deepEqual(bad.model ? bad.model.hosts[0].aliases : ['ok'], ['ok']);
});
