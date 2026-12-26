// The import plan's matching (DECISIONS-RS-UX D8, HO-RSUX-INV-IMPORT §3–4): a file never needs the netatlas-id column.
// Ids are taken only when the row's key agrees (ids sorted apart from their rows are caught as `id-moved`), otherwise
// the key matches one-to-one, several are `ambiguous`, the rest `new` and `missing`; hints link a likely pair; the bulk
// actions touch exactly their classes.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { load, model, example } from './helpers.mjs';

const S = load('model/ruleset-sheets.js');
const C = load('model/rules-csv.js');
const RS = load('model/ruleset.js');
const IP = load('model/ruleset-import-plan.js');

const kind = 'communication_matrix';
const edge1 = () => model(example('edge-router.yaml')).index.devices.get('edge1');
const csvOf = (header, rows) => S.importRulesetCsv(kind, C.csvFile(header, rows));

test('the key: the matching columns without the outcome (action; a NAT rule\'s translation)', () => {
  for (const k of RS.RULESET_KINDS) {
    const outcome = k === 'communication_matrix' ? ['action'] : ['translation-ip', 'translation-port'];
    assert.deepEqual(IP.KEY_COLUMNS[k], RS.COLUMNS[k].filter((c) => c.matching && outcome.indexOf(c.id) < 0).map((c) => c.id), k);
  }
  // canonical: case and ANY spelled one way; host names and the outcome are not in it
  const a = { 's-ip': 'any', 's-port': 'ANY', 'd-ip': '10.0.0.1/32', 'd-port': '443', 'p-type': 'tcp', dir: 'uni', ingress: 'ANY', egress: 'ANY', 'filter-group': 'g', 's-host': 'A', action: 'ACCEPT' };
  const b = { ...a, 's-ip': 'ANY', 'p-type': 'TCP', dir: 'UNI', 's-host': 'B', action: 'DENY' };
  assert.equal(IP.ruleKey(kind, a), IP.ruleKey(kind, b));
  assert.notEqual(IP.ruleKey(kind, a), IP.ruleKey(kind, { ...a, 'd-port': '444' }));
});

test('§3 reproduced: the data sorted without the id column moves every id onto another rule: id-moved conflicts, never changes', () => {
  const dev = edge1();
  const rows = dev.commMatrix;
  assert.ok(rows.length >= 6);
  // cm-3 (LOG_ONLY) and cm-4 (ACCEPT) share a key: the content check catches their swap too
  assert.equal(IP.ruleKey(kind, rows[2]), IP.ruleKey(kind, rows[3]));
  const exp = S.rulesetTable({ kind, device: 'edge1', rows });
  // shift the data one row down; the id column stays where it was
  const n = exp.rows.length;
  const sorted = exp.rows.map((r, k) => exp.rows[(k + 1) % n].slice(0, -1).concat([r[r.length - 1]]));
  const plan = IP.planRulesetImport('edge1', rows, csvOf(exp.header, sorted));
  assert.deepEqual(plan.entries.map((e) => e.reason || e.kind), Array(n).fill('id-moved'));
  plan.entries.forEach((e, k) => {
    assert.equal(e.index, k, 'the id\'s rule');
    assert.ok(e.candidates.indexOf((k + 1) % n) >= 0, 'the rule the row matches');
  });
  assert.equal(plan.counts.missing, 0, 'every rule is in the file');
  assert.equal(plan.counts.changed, 0);
  const all = IP.planEdits(plan, rows, IP.bulkChoices(plan, 'apply-all'));
  assert.deepEqual(all, { updates: [], appended: [], deleted: [], deletedIds: [] }, 'Apply all touches no conflict');
  // the user may pair a row with the rule it matches: no change at all
  const pairs = { rows: new Map(plan.entries.map((e, k) => [k, { take: true, pair: e.candidates[0] }])) };
  assert.deepEqual(IP.planEdits(plan, rows, pairs).updates, []);
  // the id column deleted instead: every row matched by its key, unchanged
  const noIds = IP.planRulesetImport('edge1', rows, csvOf(exp.header.slice(0, -1), sorted.map((r) => r.slice(0, -1))));
  assert.equal(noIds.counts.unchanged, n - 2);
  assert.equal(noIds.counts.ambiguous, 2, 'the twins cm-3 and cm-4 are left to the user');
  assert.equal(noIds.scope, 'none');
  assert.ok(noIds.reordered, 'the file\'s order is reported, never applied');
});

test('tier 1: two rules with one key swapped under their ids are id-moved (by content), never a silent verdict change', () => {
  const rows = edge1().commMatrix;
  const exp = S.rulesetTable({ kind, device: 'edge1', rows });
  const file = exp.rows.map((r) => r.slice());
  const id = file[0].length - 1;
  [file[2][id], file[3][id]] = [file[3][id], file[2][id]];
  const plan = IP.planRulesetImport('edge1', rows, csvOf(exp.header, file));
  assert.deepEqual(plan.entries.map((e) => e.reason || e.kind), ['unchanged', 'unchanged', 'id-moved', 'id-moved', 'unchanged', 'unchanged', 'unchanged', 'unchanged']);
  assert.deepEqual([plan.entries[2].index, plan.entries[2].candidates], [3, [2]]);
});

test('tier 1: an id whose row\'s key was edited is still its rule when no other rule has that key', () => {
  const rows = edge1().commMatrix;
  const exp = S.rulesetTable({ kind, device: 'edge1', rows });
  const dp = exp.header.indexOf('d-port');
  const file = exp.rows.map((r) => r.slice());
  file[0][dp] = '8443';
  const plan = IP.planRulesetImport('edge1', rows, csvOf(exp.header, file));
  assert.equal(plan.entries[0].kind, 'changed');
  assert.equal(plan.entries[0].by, 'id');
  assert.deepEqual(plan.entries[0].diffs.map((d) => [d.column, d.after]), [['d-port', '8443']]);
});

test('tier 2 without ids: unique keys matched (a verdict change is an update), duplicate keys ambiguous, new rows, rules not in the file, hints', () => {
  const rows = edge1().commMatrix;
  const exp = S.rulesetTable({ kind, device: 'edge1', rows });
  const h = (c) => exp.header.indexOf(c);
  const data = exp.rows.map((r) => r.slice(0, -1));
  const header = exp.header.slice(0, -1);
  const file = [0, 1, 4, 7].map((k) => data[k].slice());
  file[0][h('action')] = 'DENY'; // the verdict is not in the key
  file[1][h('d-port')] = '9999'; // a key edit without an id: new, with its old rule not in the file
  const twin = data[4].slice(); // the same rule twice in the file: both ambiguous
  const fresh = data[7].slice();
  fresh[h('s-ip')] = '198.51.100.0/24';
  fresh[h('d-ip')] = '198.51.100.9/32';
  fresh[h('s-host')] = 'nobody-a';
  fresh[h('d-host')] = 'nobody-b';
  const plan = IP.planRulesetImport('edge1', rows, csvOf(header, file.concat([twin, fresh])));
  const kinds = plan.entries.map((e) => e.kind);
  assert.deepEqual(kinds.slice(0, 6), ['changed', 'new', 'ambiguous', 'unchanged', 'ambiguous', 'new']);
  assert.equal(plan.entries[0].by, 'key');
  assert.equal(plan.entries[0].id, rows[0].id, 'a key match names the rule');
  assert.deepEqual(plan.entries[0].diffs.map((d) => d.column), ['action']);
  assert.deepEqual(plan.entries[2].candidates, [4]);
  assert.equal(plan.entries[3].id, rows[7].id);
  // the rules the file lacks (cm-2, its key edited; cm-3, cm-4, cm-6, cm-7), in the device's order
  const missing = plan.entries.filter((e) => e.kind === 'missing');
  assert.deepEqual(missing.map((e) => e.index), [1, 2, 3, 5, 6]);
  // the hint links the edited row and its old rule (one column differs); the unrelated new row gets none
  const m1 = plan.entries.findIndex((e) => e.kind === 'missing' && e.index === 1);
  assert.deepEqual(plan.entries[1].hint, { entry: m1, column: 'd-port', text: 'possibly the same rule (d-port changed)' });
  assert.deepEqual(plan.entries[m1].hint, { entry: 1, column: 'd-port', text: 'possibly the same rule (d-port changed)' });
  assert.equal(plan.entries[5].hint, undefined);
  // linking the hint updates the old rule in place (and it is then not deleted)
  const link = IP.planEdits(plan, rows, { rows: new Map([[1, { take: true, pair: 1 }]]) });
  assert.deepEqual(link.updates.map((u) => [u.id, u.col, u.value]), [[rows[1].id, 'd-port', '9999']]);
  assert.match(IP.planEdits(plan, rows, { rows: new Map([[1, { take: true, pair: 1 }], [m1, { take: true }]]) }).error, /is updated by Line \d+ and chosen for deletion: choose one/);
});

test('the same hosts are a hint too when the keys differ in more than one column', () => {
  const cur = [{ id: 'cm-1', 's-host': 'web', 's-ip': '10.0.0.5/32', 's-port': 'ANY', 'd-host': 'db', 'd-ip': '10.0.1.5/32', 'd-port': '5432', 'p-type': 'TCP', dir: 'UNI', action: 'ACCEPT', ingress: 'ANY', egress: 'ANY', 'filter-group': 'g1', description: 'd', source: 's' }];
  const header = RS.columnIds(kind);
  const row = header.map((c) => cur[0][c] || '');
  row[header.indexOf('s-ip')] = '10.0.0.6/32';
  row[header.indexOf('d-port')] = '5433';
  const plan = IP.planRulesetImport('fw', cur, csvOf(header, [row]));
  assert.deepEqual(plan.entries.map((e) => e.kind), ['new', 'missing']);
  assert.deepEqual(plan.entries[0].hint, { entry: 1, column: null, text: 'possibly the same rule (the same hosts)' });
});

test('a malformed id cell (a warning of the reader) falls through to the key; a blank one too', () => {
  const rows = edge1().commMatrix;
  const exp = S.rulesetTable({ kind, device: 'edge1', rows });
  const t = csvOf(exp.header, exp.rows);
  // as the reader gives it from now on: the id cell's error kept, the problem a warning
  t.rows[0].id = { error: '"netatlas-id" holds no "@"' };
  t.rows[0].problems = [{ column: 'netatlas-id', value: 'x', expected: '<id>@<8 hex digits>', message: 'holds no "@"', severity: 'warning' }];
  t.rows[1].id = { blank: true };
  const plan = IP.planRulesetImport('edge1', rows, t);
  assert.deepEqual(plan.entries.slice(0, 2).map((e) => [e.kind, e.by, e.id]), [['unchanged', 'key', rows[0].id], ['unchanged', 'key', rows[1].id]]);
  assert.equal(plan.entries[0].warnings.length, 1);
  assert.ok(plan.applicable);
});

// Q2 (REQ-UX2): the editor calls the column "id"; a file with that header is matched by id first (tier 1 without a baseline)
const aliasFile = (rows) => {
  const exp = S.rulesetTable({ kind, device: 'edge1', rows });
  return { header: ['id'].concat(exp.header.slice(0, -1)), rows: exp.rows.map((r, k) => [rows[k].id].concat(r.slice(0, -1))) };
};

test('Q2: a column named exactly "id" is the row id: matched by id, never stale (no baseline), ids sorted apart still caught', () => {
  const rows = edge1().commMatrix;
  const f = aliasFile(rows);
  const t = csvOf(f.header, f.rows);
  assert.equal(t.scope, null, 'no scope: like a file without netatlas-id');
  assert.deepEqual(t.rows[0].id, { id: rows[0].id, hash: null });
  const same = IP.planRulesetImport('edge1', rows, t);
  assert.deepEqual(same.entries.map((e) => [e.kind, e.by, e.id]), rows.map((r) => ['unchanged', 'id', r.id]));
  assert.equal(same.scope, 'none');
  // a row edited in the file, while its rule changed in the model too: an update by id (there is no baseline to call it stale)
  const dp = f.header.indexOf('d-port');
  const edited = f.rows.map((r) => r.slice());
  edited[0][dp] = '8443';
  const now = rows.map((r, k) => (k === 0 ? { ...r, Comment: 'changed in the model' } : r));
  const plan = IP.planRulesetImport('edge1', now, csvOf(f.header, edited));
  assert.equal(plan.entries[0].kind, 'changed');
  assert.equal(plan.entries[0].by, 'id');
  assert.deepEqual(plan.entries[0].diffs.map((d) => [d.column, d.after]), [['d-port', '8443'], ['Comment', rows[0].Comment || '']]);
  // the twins cm-3 / cm-4 (one key) swapped under their ids: id-moved by content, as with netatlas-id
  const swapped = f.rows.map((r) => r.slice());
  [swapped[2][0], swapped[3][0]] = [swapped[3][0], swapped[2][0]];
  const sw = IP.planRulesetImport('edge1', rows, csvOf(f.header, swapped));
  assert.deepEqual(sw.entries.slice(2, 4).map((e) => e.reason), ['id-moved', 'id-moved']);
  // the id checks: unknown, duplicate
  const other = f.rows.map((r) => r.slice());
  other[0][0] = 'cm-999';
  other[2][0] = other[1][0];
  const o = IP.planRulesetImport('edge1', rows, csvOf(f.header, other));
  assert.deepEqual(o.entries.slice(0, 3).map((e) => e.reason), ['unknown-id', 'duplicate-id', 'duplicate-id']);
});

test('Q2: a cell of the "id" column that is no row id of the ruleset warns and the row is matched by its content', () => {
  const rows = edge1().commMatrix;
  const f = aliasFile(rows);
  const file = f.rows.map((r) => r.slice());
  file[0][0] = 'r1';
  file[1][0] = 'nat-1';
  file[2][0] = '';
  const t = csvOf(f.header, file);
  assert.deepEqual(t.rows[0].problems.map((p) => [p.column, p.severity, p.message]), [['id', 'warning', '"id" holds no row id of the communication matrix (cm-1, cm-2 …). The row is matched by its content instead.']]);
  assert.equal(t.rows[0].problems[0].value, 'r1', 'the cell is the value, never quoted in the message');
  assert.ok('error' in t.rows[1].id);
  assert.deepEqual(t.rows[2].id, { blank: true });
  const plan = IP.planRulesetImport('edge1', rows, t);
  assert.deepEqual(plan.entries.slice(0, 2).map((e) => [e.kind, e.by, e.id]), [['unchanged', 'key', rows[0].id], ['unchanged', 'key', rows[1].id]]);
  assert.ok(plan.applicable);
  // NAT rules: the same column
  const m = model(example('edge-router.yaml'));
  const dev = m.devices.find((d) => d.natRules && d.natRules.length);
  const nexp = S.rulesetTable({ kind: 'nat_rules', device: dev.id, rows: dev.natRules });
  const nt = S.importRulesetCsv('nat_rules', C.csvFile(['id'].concat(nexp.header.slice(0, -1)), nexp.rows.map((r, k) => [dev.natRules[k].id].concat(r.slice(0, -1)))));
  assert.deepEqual(IP.planRulesetImport(dev.id, dev.natRules, nt).entries.map((e) => [e.kind, e.by]), dev.natRules.map(() => ['unchanged', 'id']));
});

test('Q2 / R2-6: the header messages: both id columns, a mis-spelt "ID", any other unknown column (by the ruleset\'s name)', () => {
  const ids = RS.COLUMNS[kind].map((c) => c.id);
  const err = (h) => S.importRulesetCsv(kind, h.join(',') + '\n').error;
  assert.equal(err(['id'].concat(ids, ['netatlas-id'])), 'The header has both "netatlas-id" and "id": keep one of them (Export writes "netatlas-id").');
  assert.equal(err(['id'].concat(ids, ['id'])), 'The header has two "id" columns.');
  assert.equal(err(['ID'].concat(ids)), 'The column "ID" must be written "id" (the row\'s id) or "netatlas-id" (as Export writes it).');
  assert.equal(err(['row'].concat(ids)), 'The column "row" is not a column of the communication matrix: rename it to one of its columns, or delete it. For row ids use "netatlas-id" (Export fills it) or "id".');
  assert.match(S.importRulesetCsv('nat_rules', ['x'].concat(RS.COLUMNS.nat_rules.map((c) => c.id)).join(',') + '\n').error, /not a column of the NAT rules:/);
  // the header of the editor (id first, then the columns) imports
  assert.equal(err(['id'].concat(ids)), undefined);
});

test('the bulk actions touch exactly their classes; a selection has no rules "not in the file"', () => {
  const rows = edge1().commMatrix;
  const exp = S.rulesetTable({ kind, device: 'edge1', rows });
  const h = (c) => exp.header.indexOf(c);
  const file = exp.rows.slice(0, 3).map((r) => r.slice());
  file[0][h('description')] = 'edited';
  const extra = exp.rows[3].slice(0, -1).concat(['']);
  extra[h('d-port')] = '7777';
  const plan = IP.planRulesetImport('edge1', rows, csvOf(exp.header, file.concat([extra])));
  const of = (action) => Array.from(IP.bulkChoices(plan, action).rows.keys()).map((i) => plan.entries[i].kind).sort();
  assert.deepEqual(of('add-new'), ['new']);
  assert.deepEqual(of('update-changed'), ['changed']);
  assert.deepEqual(of('apply-all'), ['changed', 'new']);
  assert.deepEqual(of('delete-missing'), Array(rows.length - 3).fill('missing'));
  // combined: added to the choices so far
  const both = IP.bulkChoices(plan, 'delete-missing', IP.bulkChoices(plan, 'add-new'));
  assert.equal(both.rows.size, 1 + rows.length - 3);
  const r = IP.updatedRows(plan, rows, both, (n) => RS.nextIds(kind, rows.map((x) => x.id), n));
  assert.equal(r.length, 4);
  assert.equal(r[0].description, rows[0].description, 'add-new does not update');
  // a selection: an update of its rows only
  const sel = S.rulesetTable({ kind, device: 'edge1', rows: rows.slice(0, 2), selectionOf: rows.length });
  const sp = IP.planRulesetImport('edge1', rows, csvOf(sel.header, sel.rows));
  assert.equal(sp.scope, 'selection');
  assert.equal(sp.counts.missing, 0);
  assert.equal(IP.bulkChoices(sp, 'delete-missing').rows.size, 0);
  assert.match(IP.replaceAllRows(sp, rows, () => []).error, /selection never replaces/);
});

test('NAT: a changed translation target is an update of the same rule (not in the key)', () => {
  const m = model(example('edge-router.yaml'));
  const dev = m.devices.find((d) => d.natRules && d.natRules.length);
  assert.ok(dev, 'the example has NAT rules');
  const exp = S.rulesetTable({ kind: 'nat_rules', device: dev.id, rows: dev.natRules });
  const header = exp.header.slice(0, -1);
  const file = exp.rows.map((r) => r.slice(0, -1));
  // the example's three rules have distinct keys (SNAT TCP, SNAT UDP, the DNAT port forward)
  const k = dev.natRules.findIndex((r) => r['nat-type'] === 'DNAT');
  assert.ok(k >= 0);
  file[k][header.indexOf('translation-ip')] = '10.99.0.9';
  const plan = IP.planRulesetImport(dev.id, dev.natRules, S.importRulesetCsv('nat_rules', C.csvFile(header, file)));
  assert.deepEqual(plan.entries.map((e) => e.kind), dev.natRules.map((_, i) => (i === k ? 'changed' : 'unchanged')));
  assert.deepEqual(plan.entries[k].diffs.map((d) => d.column), ['translation-ip']);
  assert.equal(plan.entries[k].id, dev.natRules[k].id);
});

test('NAT rules without ids: masquerade and NO_NAT rows of one interface are told apart by their hosts', () => {
  const nat = 'nat_rules';
  const rows = [
    { id: 'nat-1', 'nat-type': 'NO_NAT', 's-host': '10.1.0.0/16', 'd-host': '10.3.0.0/16', 'p-type': 'ANY', 'network-interface': 'lan' },
    { id: 'nat-2', 'nat-type': 'NO_NAT', 's-host': '10.1.0.0/16', 'd-host': '10.4.0.0/16', 'p-type': 'ANY', 'network-interface': 'lan' },
    { id: 'nat-3', 'nat-type': 'SNAT', 's-host': 'staff', 'd-host': 'ANY', 'translation-ip': 'wan', 'p-type': 'ANY', 'network-interface': 'lan' },
    { id: 'nat-4', 'nat-type': 'SNAT', 's-host': 'guests', 'd-host': 'ANY', 'translation-ip': 'wan', 'p-type': 'ANY', 'network-interface': 'lan' },
    { id: 'nat-5', 'nat-type': 'DNAT', 's-host': 'ANY', 'd-host': 'web', 'nat-ip': '203.0.113.5', 'translation-ip': '10.0.0.10', 'p-type': 'TCP', 'nat-port': '443', 'translation-port': '8443' },
  ];
  const exp = S.rulesetTable({ kind: nat, device: 'fw-1', rows });
  const header = exp.header.slice(0, -1);
  const planOf = (edit) => {
    const cells = exp.rows.map((r) => r.slice(0, -1));
    edit(cells, (c) => header.indexOf(c));
    return IP.planRulesetImport('fw-1', rows, S.importRulesetCsv(nat, C.csvFile(header, cells)));
  };
  assert.deepEqual(planOf(() => {}).entries.map((e) => [e.kind, e.by, e.id]), rows.map((r) => ['unchanged', 'key', r.id]));
  // the translation is the outcome: a change of it is an update of the right row
  const moved = planOf((x, c) => (x[3][c('translation-ip')] = 'wan2'));
  assert.deepEqual(moved.entries.map((e) => e.kind), ['unchanged', 'unchanged', 'unchanged', 'changed', 'unchanged']);
  assert.equal(moved.entries[3].id, 'nat-4');
  // another source: a new rule, hinted as the old one with the column that differs
  const other = planOf((x, c) => (x[3][c('s-host')] = 'visitors'));
  const fresh = other.entries.find((e) => e.kind === 'new');
  assert.equal(fresh.hint.column, 's-host');
  assert.equal(other.entries[fresh.hint.entry].id, 'nat-4');
  // where the addresses say what a row matches, a host stays a label: renaming it is a change of the same rule
  const label = planOf((x, c) => (x[4][c('d-host')] = 'www'));
  assert.deepEqual([label.entries[4].kind, label.entries[4].id], ['changed', 'nat-5']);
  // two rows with the same key are still left to the person
  assert.equal(planOf((x) => (x[3] = x[2].slice())).counts.ambiguous, 2);
});
