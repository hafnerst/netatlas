// The Hosts panel's model side: one address with two names (marks, groups, the fixes, aliases), the hosts the rules name
// and their clear address, the host list as a part of the ruleset draft (Undo with the rows), and the one ModelDoc
// operation that writes rows, host list and other devices' renames as ONE undo step.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { load, validate } from './helpers.mjs';

const H = load('model/host-list.js');
const HD = load('model/host-draft.js');
const RC = load('model/ruleset-ctx.js');
const GD = load('model/grid-draft.js');
const GC = load('model/grid-columns.js');
const ED = load('editor/document.js');

const cm = (o) => ({ 's-host': '', 's-ip': '', 'd-host': '', 'd-ip': '', ...o });
const flow = (id, o) => `      - {id: ${id}, s-host: ${o.sh || 'ANY'}, s-ip: ${o.si || 'ANY'}, s-port: ANY, d-host: ${o.dh || 'ANY'}, d-ip: ${o.di || 'ANY'}, d-port: "443", p-type: TCP, dir: UNI, action: ACCEPT, ingress: ANY, egress: ANY, filter-group: all, description: d}\n`;
const FW = (id, n, rows, more = '') => `  - id: ${id}
    type: firewall
    interfaces: [{id: in, ip: 10.${n}.0.1/24}, {id: out, ip: 192.0.2.${n}/24}]
    policy: {enabled: true, default_action: deny, filter_groups: [{name: all, bind: [{at: ANY, dir: in}]}]}
    communication_matrix:
${rows}${more}`;
const MODEL = (hosts, a, b, more = '') => `netatlas: 1
title: hosts
${hosts}devices:
${FW('fw', 1, a, more)}${FW('edge2', 2, b)}  - id: srv
    type: server
    interfaces: [{id: eth0, ip: 10.1.0.20/24}]
networks:
  - {id: lan1, cidr: 10.1.0.0/24}
`;
const A = flow('cm-1', { sh: 'WEB01', si: '10.1.0.10/32', dh: 'DB', di: '10.1.0.30/32' }) + flow('cm-2', { sh: 'www', si: '10.1.0.10/32', dh: 'srv', di: '10.1.0.20/32' });
const B = flow('cm-11', { dh: 'www', di: '10.1.0.10/32' }) + flow('cm-12', { sh: 'www', dh: 'lonely' }) + flow('cm-13', { sh: 'two', si: '10.5.0.1/32', dh: 'two', di: '10.5.0.2/32' });
const LIST = 'hosts:\n  # the web servers\n  - {name: WEB01, ip: 10.1.0.10, description: Web server}   # front\n  - {name: Mail, ip: 10.1.0.99}\n';

function open(text, device = 'fw') {
  const doc = ED.ModelDoc.fromText(text, 'x.yaml', 'file').doc;
  const model = doc.result.model;
  assert.deepEqual(doc.errors.map((e) => e.message), []);
  const path = ['devices', model.devices.findIndex((d) => d.id === device), 'communication_matrix'];
  const rows = doc.rowsAt(path).map((r) => ({ id: r[0][1], cells: Object.fromEntries(r.slice(1)) }));
  const draft = new GD.Draft(GC.MATRIX_SPEC, rows, [], RC.rulesetCtx(model, model.index.devices.get(device)));
  const hd = new HD.HostDraft(draft, doc.hosts(), doc.otherRulesets(path), RC.hostModelInfo(model));
  const apply = (label = 'Apply') => doc.applyRuleset({ path, rows: draft.rows.map((r) => [['id', r.id], ...Object.entries(r.cells)]), ...hd.result() }, label);
  const cell = (id, col) => draft.rows.find((r) => r.id === id).cells[col];
  return { doc, model, draft, hd, apply, cell, path };
}
const ixOf = (hosts, rows, ...rest) => H.hostIndex(hosts, [{ kind: 'communication_matrix', rows }], ...rest);
const shared = (ix) => H.sharedAddresses(ix).map((g) => `${g.address}: ${g.names.map((n) => `${n.name} ${n.rules}`).join(', ')}`);

test('one address, two names: a bare address and its /32, IPv6 spellings; a prefix only with the same prefix; case, ANY and empty are no second name', () => {
  assert.deepEqual(shared(ixOf([{ name: 'A', ip: '10.0.0.5' }], [cm({ 's-host': 'b', 's-ip': '10.0.0.5/32' })])), ['10.0.0.5: b 1, A 0']);
  assert.deepEqual(shared(ixOf([{ name: 'A', ip: '2001:db8::1' }, { name: 'B', ip: '2001:DB8:0:0::1/128' }], [])), ['2001:db8::1: A 0, B 0']);
  assert.deepEqual(shared(ixOf([{ name: 'Net', ip: '10.0.0.0/24' }, { name: 'In', ip: '10.0.0.5' }], [])), []);
  assert.deepEqual(shared(ixOf([{ name: 'Net', ip: '10.0.0.0/24' }], [cm({ 'd-host': 'Lan', 'd-ip': '10.0.0.0/24' })])), ['10.0.0.0/24: Lan 1, Net 0']);
  assert.deepEqual(shared(ixOf([{ name: 'A', ip: '10.0.0.5' }], [cm({ 's-host': 'a', 's-ip': '10.0.0.5/32' }), cm({ 's-host': 'x', 's-ip': 'ANY' }), cm({ 's-host': 'y' })])), []);
  // a NAT row's nat-ip counts where its type pairs it
  const nat = H.hostIndex([{ name: 'Pub', ip: '203.0.113.5' }], [{ kind: 'nat_rules', rows: [{ 'nat-type': 'SNAT', 's-host': 'Out', 'nat-ip': '203.0.113.5' }, { 'nat-type': 'DNAT', 's-host': 'No', 'nat-ip': '203.0.113.5' }] }]);
  assert.deepEqual(shared(nat), ['203.0.113.5: Out 1, Pub 0']);
  // a listed name stands for the list's address only: a cell that writes another one is an `address` mark, no second name there
  const off = ixOf([{ name: 'A', ip: '10.0.0.5' }, { name: 'B', ip: '10.0.0.6' }], [cm({ 's-host': 'A', 's-ip': '10.0.0.6/32' })]);
  assert.deepEqual(shared(off), []);
  assert.equal(H.hostMark('communication_matrix', cm({ 's-host': 'A', 's-ip': '10.0.0.6/32' }), 's-host', off).kind, 'address');
  // a device and its own interface are one object; another name at that address is a second one
  const refs = [(t) => t === 'fw' || t === 'fw:in', () => ['10.0.0.1/32']];
  const own = [cm({ 's-host': 'fw', 's-ip': '10.0.0.1/32', 'd-host': 'fw:in', 'd-ip': '10.0.0.1/32' })];
  assert.deepEqual(shared(ixOf([], own, ...refs)), []);
  assert.deepEqual(shared(ixOf([{ name: 'gw', ip: '10.0.0.1' }], own, ...refs)), ['10.0.0.1: fw 1, fw:in 1, gw 0']);
});

test('the mark and its message; validation reports the address once, and aliases silence cell and check alike', () => {
  const m = validate.loadModel(MODEL(LIST, A, B)).model;
  const ix = RC.modelHostIndex(m);
  const rows = m.index.devices.get('fw').commMatrix;
  const web = H.hostMark('communication_matrix', rows[0], 's-host', ix);
  assert.deepEqual([web.kind, web.host.name, web.message, web.fix], ['shared-address', 'WEB01', '10.1.0.10 is also named www (3 rules)', undefined]);
  assert.equal(H.hostMark('communication_matrix', rows[1], 's-host', ix).message, '10.1.0.10 is also named WEB01 (1 rule)');
  const found = (t) => validate.loadModel(t).findings.filter((f) => f.check === 'host-address-shared');
  const f = found(MODEL(LIST, A, B));
  assert.deepEqual(f.map((x) => [x.message, x.path, x.refs]), [['10.1.0.10 has 2 names: www (3 rules) and WEB01 (1 rule). Use one, or keep the others as aliases of the host', 'devices.fw.communication_matrix[0].s-host', ['device:fw', 'device:edge2']]]);
  assert.ok(!validate.loadModel(MODEL(LIST, A, B)).warnings.some((w) => /also named/.test(w.message)), 'not once per cell');
  // only in the list: at the entry
  const two = found(MODEL('hosts:\n  - {name: a, ip: 10.9.0.1}\n  - {name: b, ip: 10.9.0.1/32}\n', A.replace('www', 'WEB01'), flow('cm-11', {})));
  assert.deepEqual(two.map((x) => x.path), ['hosts[0].ip']);
  const kept = MODEL(LIST.replace('description', 'aliases: [www], description'), A, B);
  assert.deepEqual(validate.loadModel(kept).errors, []);
  assert.deepEqual(found(kept), []);
  const mk = validate.loadModel(kept).model;
  const a = H.hostMark('communication_matrix', mk.index.devices.get('fw').commMatrix[1], 's-host', RC.modelHostIndex(mk));
  assert.deepEqual([a.kind, a.alias, a.host.name], ['listed', true, 'WEB01']);
  // an alias's address is checked against the host's, and its spelling against the list's
  const kx = RC.modelHostIndex(mk);
  assert.equal(H.hostMark('communication_matrix', cm({ 's-host': 'www', 's-ip': '10.1.0.77/32' }), 's-host', kx).message, 'www is 10.1.0.10 in the host list');
  assert.deepEqual(H.hostMark('communication_matrix', cm({ 's-host': 'WWW', 's-ip': '10.1.0.10/32' }), 's-host', kx).fix, { column: 's-host', value: 'www' });
});

test('aliases in the file: a list or one text; clashes with names and aliases, ANY and non-text are errors at the alias', () => {
  const at = (list) => validate.loadModel(MODEL('hosts:\n' + list, A, B));
  assert.deepEqual(at('  - {name: a, ip: 10.9.0.1, aliases: [b, c]}\n').model.hosts[0].aliases, ['b', 'c']);
  assert.deepEqual(at('  - {name: a, ip: 10.9.0.1, aliases: b}\n').model.hosts[0].aliases, ['b']);
  const bad = at('  - {name: a, ip: 10.9.0.1, aliases: [B, any, x, X, {k: v}]}\n  - {name: b, ip: 10.9.0.2, aliases: [x]}\n');
  assert.deepEqual(bad.errors.map((e) => e.path), ['hosts[0].aliases[4]', 'hosts[0].aliases[0]', 'hosts[0].aliases[1]', 'hosts[0].aliases[3]', 'hosts[1].aliases[0]']);
  assert.deepEqual(bad.model.hosts, [{ name: 'a', ip: '10.9.0.1', aliases: ['x'] }, { name: 'b', ip: '10.9.0.2' }]);
});

test('the list: one row per name with its source and state; the hosts from the rules are those with one clear address', () => {
  const { hd } = open(MODEL(LIST, A, B));
  const rows = hd.rows();
  assert.deepEqual(rows.map((r) => [r.name, r.address, r.source, r.state, r.rules, r.isNew]), [
    ['DB', '10.1.0.30', 'rules', 'ok', 1, true],
    ['lonely', '', 'rules', 'needs-address', 1, false],
    ['Mail', '10.1.0.99', 'list', 'ok', 0, false],
    ['srv', '10.1.0.20', 'model', 'ok', 1, false],
    ['two', '', 'rules', 'needs-address', 1, false],
    ['WEB01', '10.1.0.10', 'list', 'shared-address', 1, false],
    ['www', '10.1.0.10', 'rules', 'shared-address', 3, true],
  ]);
  assert.deepEqual(rows.find((r) => r.name === 'two').choices, ['10.5.0.1', '10.5.0.2']);
  assert.deepEqual(hd.fromRules(), [{ name: 'DB', ip: '10.1.0.30' }, { name: 'www', ip: '10.1.0.10' }]);
  assert.equal(hd.editCount, 0, 'the hosts from the rules are no edit');
  // an address that is none is not clear, also beside a valid one
  const ix = ixOf([], [cm({ 's-host': 'x', 's-ip': '10.0.0.1/32' }), cm({ 's-host': 'x', 's-ip': '10.257.0.1/32' })]);
  assert.deepEqual(H.hostsFromRules(ix), []);
  assert.match(H.hostListRows(ix)[0].problem, /something beside it that is no address/);
});

test('host edits are draft steps: Undo and Redo take rows, list and other devices back together; a later edit drops the redo', () => {
  const { draft, hd, cell } = open(MODEL(LIST, A, B));
  draft.setCell('cm-1', 'description', 'edited');
  assert.equal(hd.addHosts([{ name: 'new', ip: '10.7.0.1' }]), null, 'also with an unapplied edit of the rows');
  const g = hd.index.usage().shared[0];
  assert.deepEqual([hd.previewUse(g, 'WEB01').rules, hd.previewUse(g, 'WEB01').elsewhere], [3, [{ device: 'edge2', rules: 2 }]]);
  assert.equal(hd.useName(g, 'WEB01'), null);
  assert.equal(cell('cm-2', 's-host'), 'WEB01');
  assert.deepEqual(hd.diff().others.map((o) => [o.device, o.rows.map((r) => r.id)]), [['edge2', ['cm-11', 'cm-12']]]);
  assert.equal(hd.editCount, 5, 'two rows, one host, two rules of edge2');
  assert.deepEqual(draft.problemsOf(draft.rows[0]).filter((p) => /also named/.test(p.message)), []);
  hd.undo();
  assert.deepEqual([cell('cm-2', 's-host'), hd.diff().others.length, hd.hosts.length], ['www', 0, 3]);
  // the row object did not change, its problem did: it follows the index
  assert.equal(draft.problemsOf(draft.rows[0]).filter((p) => /also named www/.test(p.message)).length, 1);
  hd.redo();
  assert.deepEqual([cell('cm-2', 's-host'), hd.diff().others.length], ['WEB01', 1]);
  hd.undo();
  hd.undo();
  assert.equal(hd.hosts.length, 2);
  assert.equal(cell('cm-1', 'description'), 'edited');
  draft.setCell('cm-1', 'description', 'again');
  assert.equal(hd.redo(), false);
  hd.undo();
  hd.undo();
  assert.equal(hd.editCount, 0);
  assert.equal(hd.undo(), false);
});

test('Apply writes rows, host list and the other device in ONE undo step and keeps comments; the hosts from the rules are added', () => {
  const { doc, draft, hd, apply } = open(MODEL(LIST, A, B));
  // (the first edit writes long lines the way NetAtlas does: compare with that text)
  doc.change('x', () => doc.removeAt(['title']));
  doc.undo();
  const text = doc.exportText();
  draft.setCell('cm-1', 'description', 'edited');
  hd.useName(hd.index.usage().shared[0], 'WEB01');
  assert.equal(hd.setHost('WEB01', { name: 'WEB-1', ip: '10.1.0.11', description: 'Web server' }, true), null);
  assert.equal(apply(), null);
  assert.deepEqual(doc.errors.map((e) => e.message), []);
  const out = doc.exportText();
  assert.match(out, /# the web servers\n {2}- \{name: WEB-1, ip: 10\.1\.0\.11, description: Web server\} +# front\n {2}- \{name: Mail, ip: 10\.1\.0\.99\}\n {2}- \{name: DB, ip: 10\.1\.0\.30\}\n/);
  const cells = doc.result.model.devices.slice(0, 2).map((d) => d.commMatrix.map((r) => `${r['s-host']} ${r['s-ip']} ${r['d-host']} ${r['d-ip']}`));
  assert.deepEqual(cells, [
    ['WEB-1 10.1.0.11/32 DB 10.1.0.30/32', 'WEB-1 10.1.0.11/32 srv 10.1.0.20/32'],
    ['ANY ANY WEB-1 10.1.0.11/32', 'WEB-1 ANY lonely ANY', 'two 10.5.0.1/32 two 10.5.0.2/32'],
  ]);
  doc.undo();
  assert.equal(doc.exportText(), text, 'one undo step');
});

test('a change of the host list alone leaves the rows and their comments as written', () => {
  const { doc, hd, apply } = open(MODEL(LIST, A.replace('description: d}', 'description: d} # why'), B));
  assert.equal(hd.addHosts([{ name: 'new', ip: '10.7.0.1' }]), null);
  assert.equal(apply(), null);
  assert.match(doc.exportText(), /# why/);
  assert.equal(doc.hosts().some((h) => h.name === 'new'), true);
});

test('an address follows only cells that held the old one: with none or an invalid one before, ANY, empty and invalid cells stay', () => {
  const rows = ['ANY', '', '10.0.0.300', '10.0.0.7/32'].map((ip) => cm({ 's-host': 'A', 's-ip': ip }));
  const lists = [{ kind: 'communication_matrix', rows }];
  for (const ip of ['', '10.0.0.300', '10.0.0.8']) assert.deepEqual(H.hostEditChanges({ name: 'A', ip }, { name: 'A', ip: '10.0.0.1' }, lists), [], ip);
  assert.deepEqual(H.hostEditChanges({ name: 'A', ip: '10.0.0.7' }, { name: 'A', ip: '10.0.0.1' }, lists).map((c) => [c.row, c.after]), [[3, '10.0.0.1/32']]);
  // the name still follows
  assert.equal(H.hostEditChanges({ name: 'A', ip: '' }, { name: 'B', ip: '10.0.0.1' }, lists).length, 4);
});

test('Keep both names: the others become aliases of one entry, no rule changes; a model object is never written by Use X everywhere', () => {
  const both = LIST + '  - {name: www, ip: 10.1.0.10/32, aliases: [shop]}\n';
  const { doc, hd, apply } = open(MODEL(both, A, B));
  assert.equal(hd.keepNames(hd.index.usage().shared[0], 'WEB01'), null);
  assert.deepEqual(hd.index.usage().shared, []);
  assert.deepEqual([hd.diff().removed.map((h) => h.name), hd.diff().others], [['www'], []]);
  assert.equal(hd.rows().find((r) => r.name === 'WEB01').state, 'aliases');
  assert.equal(apply(), null);
  assert.match(doc.exportText(), /\{name: WEB01, ip: 10\.1\.0\.10, aliases: \[www, shop\], description: Web server\}/);
  assert.deepEqual(doc.result.findings.filter((f) => f.check === 'host-address-shared'), []);
  const s = open(MODEL('hosts:\n  - {name: S, ip: 10.1.0.20}\n', A + flow('cm-3', { sh: 'S', si: '10.1.0.20/32' }), B));
  const g = s.hd.index.usage().shared.find((x) => x.address === '10.1.0.20');
  assert.equal(s.hd.useName(g, 'srv'), null);
  assert.equal(s.cell('cm-3', 's-host'), 'srv');
  assert.deepEqual(s.hd.hosts, []);
});

test('Use X everywhere leaves a name alone where it stands for another address; a deleted host is not added back from the rules', () => {
  const { hd, cell } = open(MODEL('', flow('cm-1', { sh: 'a', si: '10.1.0.1/32', dh: 'b', di: '10.1.0.1/32' }) + flow('cm-2', { sh: 'b', si: '10.1.0.2/32', dh: 'b' }), flow('cm-11', {})));
  assert.equal(hd.useName(hd.index.usage().shared[0], 'a'), null);
  assert.deepEqual([cell('cm-1', 'd-host'), cell('cm-2', 's-host'), cell('cm-2', 'd-host')], ['a', 'b', 'b']);
  assert.deepEqual(hd.hosts.map((h) => [h.name, h.ip]), [['a', '10.1.0.1']]);
  assert.equal(hd.removeHosts(['a']), 1);
  assert.ok(!hd.fromRules().some((h) => h.name === 'a'));
  hd.undo();
  assert.equal(hd.hosts.length, 1);
});

test('refused edits say why and change nothing; a stale draft is not written', () => {
  const { doc, draft, hd, apply } = open(MODEL(LIST, A, B));
  assert.match(hd.addHosts([{ name: 'mail', ip: '10.7.0.1' }]), /is listed as "Mail" already/);
  assert.match(hd.addHosts([{ name: 'ok', ip: 'nope' }]), /no IPv4 or IPv6 address/);
  assert.match(hd.setHost('two', { name: 'two', ip: '' }, false), /needs its address/);
  assert.equal(draft.canUndo, false);
  assert.equal(hd.setHost('two', { name: 'two', ip: '10.5.0.1' }, false), null, 'a name of the rules gets its address');
  assert.equal(hd.hosts.at(-1).name, 'two');
  hd.useName(hd.index.usage().shared[0], 'WEB01');
  doc.change('elsewhere', () => doc.setAt(['devices', 1, 'communication_matrix', 0, 'd-host'], doc.get(['devices', 1, 'communication_matrix', 1, 'd-host'])));
  const before = doc.exportText();
  assert.match(apply(), /cm-11 of edge2 changed since the editor opened/);
  assert.equal(doc.exportText(), before);
});

test('suggestions while typing: host and address cells, both cells filled in one step; NAT addresses without a prefix', () => {
  const { draft, hd, cell } = open(MODEL(LIST, A, B));
  const row = GC.asRulesetRow('cm-1', draft.rows[0].cells);
  const s = (col, typed, r = row, kind = 'communication_matrix') => H.suggestHosts(hd.choices(), kind, r, col, typed).map((x) => `${x.name} ${x.address} ${x.source}`);
  assert.deepEqual(s('s-host', 'w'), ['WEB01 10.1.0.10 list', 'www 10.1.0.10 rules', 'two 10.5.0.1 rules', 'two 10.5.0.2 rules', 'fw 10.1.0.1 model', 'fw 192.0.2.1 model'], 'matches at the start first, then list, rules, model');
  assert.deepEqual(s('d-ip', '10.1.0.2'), ['srv 10.1.0.20 model']);
  assert.deepEqual(s('d-host', 'lan'), ['lan1 10.1.0.0/24 model']);
  assert.deepEqual(s('s-port', 'w'), []);
  assert.deepEqual(s('nat-ip', '10.1.0', { 'nat-type': 'SNAT' }, 'nat_rules').filter((x) => /\//.test(x)), [], 'a prefix does not fit nat-ip');
  const pick = H.suggestHosts(hd.choices(), 'communication_matrix', row, 'd-ip', '10.1.0.2')[0];
  assert.deepEqual(pick.cells, [{ col: 'd-host', value: 'srv' }, { col: 'd-ip', value: '10.1.0.20/32' }]);
  assert.equal(hd.fill('cm-1', pick.cells), 2);
  assert.deepEqual([cell('cm-1', 'd-host'), cell('cm-1', 'd-ip')], ['srv', '10.1.0.20/32']);
  hd.undo();
  assert.equal(cell('cm-1', 'd-host'), 'DB');
});

test('untrusted names: thousands on one address give short messages in little time; a second bad name is not hidden by a first', () => {
  const rows = Array.from({ length: 4000 }, (_, i) => cm({ 's-host': `name-${i}`, 's-ip': '10.0.0.1/32' }));
  const ix = ixOf([], rows);
  const t = performance.now();
  const marks = rows.map((r) => H.hostMark('communication_matrix', r, 's-host', ix));
  assert.ok(performance.now() - t < 2000, 'linear in the rows');
  assert.ok(marks.every((m) => m.kind === 'shared-address' && m.message.length < 200));
  assert.match(marks[0].message, /^10\.0\.0\.1 is also named (name-\d+ \(1 rule\), ){5}?and 3994 more$|^10\.0\.0\.1 is also named (name-\d+ \(1 rule\)(, | and )){5}3994 more$/);
  const bad = (n) => ({ name: `x\u202e${n}`, ip: '10.0.0.2' });
  assert.equal(H.newHostListProblem([bad(1)], [bad(1)]), null);
  assert.match(H.newHostListProblem([bad(1)], [bad(1), bad(2)]), /direction characters/);
  assert.match(H.newHostListProblem([bad(1)], [bad(1), bad(1)]), /direction characters/);
});
