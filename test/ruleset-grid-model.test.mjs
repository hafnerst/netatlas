// The pure parts of the ruleset editor (model/grid-*.ts): the draft and its history, the view that never reorders, the bulk
// plan, the cell checks and the clipboard parser (untrusted input: caps, linear, no formulas). PLACEHOLDER column model.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { load } from './helpers.mjs';

const C = load('model/grid-columns.js');
const R = load('model/ruleset.js');
const D = load('model/grid-draft.js');
const P = load('model/grid-paste.js');
const G = load('model/column-groups.js');

const rows = (n) => Array.from({ length: n }, (_, i) => ({ id: `cm-${i + 1}`, cells: { 'd-port': String(1000 + i), action: i % 2 ? 'DENY' : 'ACCEPT' } }));
const col = (id) => C.MATRIX_SPEC.columns.find((c) => c.id === id);

test('columns come from the contract module: ids, order, enums, legend, mono flags; the default set is decision 19\'s', () => {
  // the display order is the column groups' (DECISIONS-RS-UX D6: Source, Destination, Protocol, Decision, Extras), the same columns as the contract's
  const sameSet = (a, b) => assert.deepEqual(a.slice().sort(), b.slice().sort());
  assert.deepEqual(C.MATRIX_SPEC.columns.map((c) => c.id), ['id'].concat(G.groupedColumns('communication_matrix')));
  assert.deepEqual(C.NAT_SPEC.columns.map((c) => c.id), ['id'].concat(G.groupedColumns('nat_rules')));
  sameSet(C.MATRIX_SPEC.columns.map((c) => c.id), ['id'].concat(R.columnIds('communication_matrix')));
  sameSet(C.NAT_SPEC.columns.map((c) => c.id), ['id'].concat(R.columnIds('nat_rules')));
  assert.ok(C.MATRIX_SPEC.columns.filter((c) => c.kind !== 'id').every((c) => c.group), 'every column is in a group');
  assert.deepEqual(C.MATRIX_SPEC.columns.filter((c) => c.core).map((c) => c.id), ['id', 's-host', 's-ip', 's-port', 'd-host', 'd-ip', 'd-port', 'p-type', 'dir', 'action', 'description'], 'the Essentials preset: decision 19’s columns (every column is shown by default)');
  assert.ok(C.NAT_SPEC.columns.every((c) => c.core), 'a NAT ruleset shows every column');
  assert.deepEqual(col('action').values, R.ACTIONS);
  assert.equal(col('s-ip').mono, true);
  assert.equal(col('Comment').legend.meaning, 'Free remark');
  assert.equal(C.normalCell(C.MATRIX_SPEC, 'action', ' accept_log '), 'ACCEPT_LOG');
  assert.equal(C.normalCell(C.MATRIX_SPEC, 'action', 'allow'), 'allow', 'an unknown value stays as typed');
  assert.equal(C.normalCell(C.MATRIX_SPEC, 's-ip', 'any'), 'ANY');
});

test('problems: the contract’s row problems per cell — errors and warnings, nothing coerced', () => {
  const d = new D.Draft(C.MATRIX_SPEC, [{ id: 'cm-1', cells: { 's-ip': '10.0.0.1', 'd-port': '-1', 'p-type': 'TCP', action: 'allow' } }]);
  const r = d.rows[0];
  assert.equal(d.issueOf(r, 's-ip').severity, 'error', 'a bare address is not a CIDR');
  assert.equal(d.issueOf(r, 'd-port').severity, 'error');
  assert.equal(d.issueOf(r, 'action').severity, 'error');
  assert.equal(d.issueOf(r, 'description').severity, 'warning', 'empty asks to fill it in');
  assert.equal(d.issueOf(r, 'Comment'), null);
  assert.equal(d.rowIssue(r).severity, 'error');
  assert.deepEqual(d.problemCounts(), { errors: 1, warnings: 0 });
  assert.equal(d.problemsOf(r), d.problemsOf(r), 'cached per row object');
});

test('draft: edit, insert, duplicate (new id after its source), remove, one history step each, undo/redo', () => {
  const d = new D.Draft(C.MATRIX_SPEC, rows(3));
  assert.equal(d.setCell('cm-2', 'action', 'accept'), true);
  assert.equal(d.rows[1].cells.action, 'ACCEPT');
  assert.equal(d.setCell('cm-2', 'action', 'ACCEPT'), false, 'no change, no step');
  assert.equal(d.setCell('cm-2', 'id', 'x'), false, 'the id is not editable');
  const dup = d.duplicate(['cm-1', 'cm-3']);
  assert.deepEqual(dup, ['cm-4', 'cm-5']);
  assert.deepEqual(d.rows.map((r) => r.id), ['cm-1', 'cm-4', 'cm-2', 'cm-3', 'cm-5']);
  const ins = d.insertAfter('cm-2');
  assert.equal(ins, 'cm-6');
  assert.deepEqual(d.rows[3].cells, {}, 'a blank row: nothing defaulted');
  assert.equal(d.remove(['cm-4', 'cm-5']), 2);
  assert.equal(d.rows.length, 4);
  while (d.undo());
  assert.deepEqual(d.rows, rows(3));
  while (d.redo());
  assert.equal(d.rows.length, 4);
  assert.equal(d.nextId(), 'cm-7', 'ids are never reused while the draft or the base has them');
});

test('draft: move up/down keep the relative order, Move to… puts the first moved row at the position', () => {
  const d = new D.Draft(C.MATRIX_SPEC, rows(6));
  assert.equal(d.moveBy(['cm-1'], -1), false, 'the first row cannot go up');
  assert.equal(d.moveBy(['cm-2', 'cm-3'], -1), true);
  assert.deepEqual(d.rows.map((r) => r.id), ['cm-2', 'cm-3', 'cm-1', 'cm-4', 'cm-5', 'cm-6']);
  assert.equal(d.moveBy(['cm-6'], 1), false);
  d.moveTo(['cm-5', 'cm-1'], 2);
  assert.deepEqual(d.rows.map((r) => r.id), ['cm-2', 'cm-1', 'cm-5', 'cm-3', 'cm-4', 'cm-6'], 'selected rows keep their relative authored order');
  d.moveTo(['cm-2'], 999);
  assert.equal(d.rows[5].id, 'cm-2', 'clamped to the end');
});

test('diff: added, removed, changed (field before/after) and moved; a reorder counts rows out of the kept order', () => {
  const d = new D.Draft(C.MATRIX_SPEC, rows(5));
  assert.equal(d.dirty, false);
  d.setCell('cm-3', 'd-port', '8443');
  d.remove(['cm-5']);
  const n = d.insertAfter('cm-1');
  d.moveTo(['cm-4'], 1);
  const df = d.diff();
  assert.deepEqual(df.added, [n]);
  assert.deepEqual(df.removed, ['cm-5']);
  assert.deepEqual(df.changed.map((c) => [c.id, c.cells[0].col, c.cells[0].before, c.cells[0].after]), [['cm-3', 'd-port', '1002', '8443']]);
  assert.deepEqual(df.moved, ['cm-4']);
  assert.equal(d.editCount, 4);
  const same = new D.Draft(C.MATRIX_SPEC, rows(4));
  same.setCell('cm-1', 'd-port', '1');
  same.setCell('cm-1', 'd-port', '1000');
  assert.equal(same.dirty, false, 'edited and edited back: no change');
});

test('view: search, column filters and sort are views — the authored order of rows is never changed', () => {
  const d = new D.Draft(C.MATRIX_SPEC, rows(10));
  const before = d.rows.map((r) => r.id).join();
  assert.deepEqual(D.viewOf(d, { search: '', filters: [] }), [0, 1, 2, 3, 4, 5, 6, 7, 8, 9]);
  assert.deepEqual(D.viewOf(d, { search: 'deny', filters: [] }), [1, 3, 5, 7, 9]);
  assert.deepEqual(D.viewOf(d, { search: '', filters: [{ col: 'action', values: ['ACCEPT'] }, { col: 'd-port', text: '100' }] }), [0, 2, 4, 6, 8]);
  assert.deepEqual(D.viewOf(d, { search: '', filters: [], sort: { col: 'd-port', dir: 'desc' } }).slice(0, 3), [9, 8, 7]);
  assert.deepEqual(D.viewOf(d, { search: '', filters: [], sort: { col: 'id', dir: 'asc' } }), [0, 1, 2, 3, 4, 5, 6, 7, 8, 9], 'ids sort by number, cm-10 after cm-9');
  assert.equal(d.rows.map((r) => r.id).join(), before);
  d.setCell('cm-4', 'd-port', 'abc');
  assert.deepEqual(D.viewOf(d, { search: '', filters: [], onlyProblems: true }).length > 0, true);
  assert.deepEqual(D.scopeIds(d, 'selected', new Set(['cm-2', 'cm-9']), [0]), ['cm-2', 'cm-9']);
  assert.deepEqual(D.scopeIds(d, 'filtered', new Set(), [3, 1]), ['cm-4', 'cm-2'], 'the view’s order');
  assert.equal(D.scopeIds(d, 'all', new Set(), []).length, 10);
});

test('bulk: a plan with counts before anything changes; replace matches a whole cell only; invalid results are counted', () => {
  const d = new D.Draft(C.MATRIX_SPEC, rows(6));
  const ids = d.rows.map((r) => r.id);
  const p = D.planBulk(d, ids, 'action', { kind: 'set', value: 'deny' });
  assert.equal(p.changes.length, 3);
  assert.equal(p.unchanged, 3);
  assert.equal(p.invalid, 0);
  assert.equal(d.rows[0].cells.action, 'ACCEPT', 'planning changes nothing');
  const r = D.planBulk(d, ids, 'd-port', { kind: 'replace', find: '100', value: '9' });
  assert.equal(r.changes.length, 0, '“100” is not the whole cell of 1000…1005');
  assert.equal(D.planBulk(d, ids, 'action', { kind: 'set', value: 'allow' }).invalid, 6);
  assert.equal(D.planBulk(d, ids, 'id', { kind: 'clear' }).changes.length, 0, 'the id column is out of bulk edits');
  assert.equal(d.setColumn(ids, 'action', 'deny'), 3);
  assert.equal(d.undo(), true);
  assert.equal(d.rows[1].cells.action, 'DENY');
  assert.equal(d.rows[0].cells.action, 'ACCEPT');
});

test('paste parser: spreadsheet TSV with quotes, CRLF, trailing newline; caps refuse; formulas stay text', () => {
  const ok = (t) => {
    const r = P.parseClipboard(t);
    assert.equal(r.ok, true, JSON.stringify(r));
    return r.rows;
  };
  assert.deepEqual(ok('a\tb\r\nc\td\r\n'), [['a', 'b'], ['c', 'd']]);
  assert.deepEqual(ok('a\tb\nc'), [['a', 'b'], ['c']]);
  assert.deepEqual(ok('"multi\nline"\t"tab\there"\t"say ""hi"""'), [['multi\nline', 'tab\there', 'say "hi"']]);
  assert.deepEqual(ok('=cmd|\' /C calc\'!A0\t@SUM(1)\t+1\t-1\t<b>x</b>'), [['=cmd|\' /C calc\'!A0', '@SUM(1)', '+1', '-1', '<b>x</b>']], 'cells stay text, markup is not interpreted');
  assert.deepEqual(ok('a\t\tb'), [['a', '', 'b']]);
  assert.equal(P.parseClipboard('').ok, false);
  assert.equal(P.parseClipboard('"open').ok, false);
  assert.equal(P.parseClipboard('x'.repeat(P.PASTE_MAX_CELL + 1)).ok, false);
  assert.equal(P.parseClipboard(Array(P.PASTE_MAX_ROWS + 2).join('a\n')).ok, false);
  assert.equal(P.parseClipboard(Array(P.PASTE_MAX_COLS + 2).join('a\t')).ok, false);
  assert.equal(P.parseClipboard('a'.repeat(P.PASTE_MAX_CHARS + 1)).ok, false);
  // linear: a limit-sized hostile text of quotes and tabs parses (or is refused) at once
  const t0 = Date.now();
  P.parseClipboard('"\t'.repeat(P.PASTE_MAX_CHARS / 2));
  P.parseClipboard('\t'.repeat(P.PASTE_MAX_CHARS));
  P.parseClipboard('"'.repeat(P.PASTE_MAX_CHARS));
  assert.ok(Date.now() - t0 < 1500, 'a limit-sized input is linear');
  assert.equal(P.toClipboard([['a', 'b\tc'], ['d"e', 'f\ng']]), 'a\t"b\tc"\r\n"d""e"\t"f\ng"', 'copy quotes what a spreadsheet would');
  assert.deepEqual(ok(P.toClipboard([['a', 'b\tc'], ['d"e', 'f\ng']])), [['a', 'b\tc'], ['d"e', 'f\ng']], 'copy → paste round-trips');
});

test('paste plan: by position from the active cell, by header when the first row names columns, id column skipped, overflow only reported', () => {
  const cols = C.MATRIX_SPEC.columns;
  const vis = cols.filter((c) => c.core);
  const at = vis.findIndex((c) => c.id === 's-host');
  const p = P.planPaste([['web', '10.0.0.0/24'], ['db', '10.0.1.0/24'], ['x', 'y']], cols, vis, at, ['cm-1', 'cm-2']);
  assert.equal(p.matched, 'position');
  assert.deepEqual(p.updates.map((u) => [u.id, u.col, u.value]), [['cm-1', 's-host', 'web'], ['cm-1', 's-ip', '10.0.0.0/24'], ['cm-2', 's-host', 'db'], ['cm-2', 's-ip', '10.0.1.0/24']]);
  assert.deepEqual(p.overflow, [{ 's-host': 'x', 's-ip': 'y' }], 'rows beyond the last are offered, not added');
  const h = P.planPaste([['action', 'd-port', 'nope'], ['deny', '22', 'z']], cols, vis, 0, ['cm-9']);
  assert.equal(h.matched, 'header');
  assert.deepEqual(h.unknown, ['nope']);
  assert.deepEqual(h.updates.map((u) => [u.id, u.col, u.value]), [['cm-9', 'action', 'deny'], ['cm-9', 'd-port', '22']]);
  const id = P.planPaste([['cm-77', 'web']], cols, vis, 0, ['cm-1']);
  assert.equal(id.skipped, 1, 'pasting over the id column changes no id');
  const d = new D.Draft(C.MATRIX_SPEC, rows(2));
  assert.equal(d.applyUpdates(p.updates, p.overflow), 6, 'four cells set, two cells in the appended row');
  assert.equal(d.rows.length, 3);
  assert.equal(d.rows[2].id, 'cm-3');
  assert.equal(d.undo(), true);
  assert.equal(d.rows.length, 2, 'a paste is one history step, appended rows included');
});

test('windowing: only the visible rows and a margin are drawn, whatever the count', () => {
  const G = load('ui/ruleset-grid.js');
  assert.deepEqual(G.windowOf(0, 400, 28, 5000, 10), { first: 0, last: 25 });
  assert.deepEqual(G.windowOf(28 * 1000, 400, 28, 5000, 10), { first: 990, last: 1025 });
  assert.deepEqual(G.windowOf(28 * 4990, 400, 28, 5000, 10), { first: 4980, last: 5000 }, 'clamped at the end');
  assert.deepEqual(G.windowOf(0, 400, 28, 0, 10), { first: 0, last: 0 }, 'no rows, no window');
  for (const top of [0, 12345, 28 * 4999]) assert.ok(G.windowOf(top, 600, 28, 5000, 10).last - G.windowOf(top, 600, 28, 5000, 10).first <= 60, 'about 40 rows');
});

test('ModelDoc.replaceRows: a whole list in ONE undo step with its label; rowsAt reads it back; the order and unknown keys are kept', () => {
  const ED = load('editor/document.js');
  const text = ['netatlas: 1', 'devices:', '  - id: fw', '    type: firewall', '    policy:', '      default: deny', '      rules:', '        - {name: a, action: permit}', '        - {name: b, action: deny}', ''].join('\n');
  const doc = ED.ModelDoc.fromText(text, 'x.yaml', 'file').doc;
  const path = ['devices', 0, 'policy', 'rules'];
  const before = doc.exportText();
  assert.deepEqual(doc.rowsAt(path), [[['name', 'a'], ['action', 'permit']], [['name', 'b'], ['action', 'deny']]]);
  assert.deepEqual(doc.rowsAt(['devices', 0, 'nothing']), []);
  const rows = Array.from({ length: 300 }, (_, i) => [['name', 'r' + i], ['action', i % 2 ? 'deny' : 'permit']]);
  doc.replaceRows(path, rows.slice().reverse(), 'Edit rules of fw (300 changes)');
  assert.equal(doc.rowsAt(path).length, 300);
  assert.equal(doc.rowsAt(path)[0][0][1], 'r299', 'the order given is the order written');
  assert.equal(doc.canUndo(), 'Edit rules of fw (300 changes)');
  assert.equal(doc.undo(), true);
  assert.equal(doc.exportText(), before, 'ONE undo restores the file byte for byte');
  assert.equal(doc.canUndo(), null, 'no second step was made: nothing is left to undo');
  assert.equal(doc.redo(), true);
  assert.equal(doc.rowsAt(path).length, 300);
  // empty cells are left out; no rows removes the key
  doc.replaceRows(path, [[['name', 'x'], ['action', ''], ['dport', '']]], 'one');
  assert.deepEqual(doc.rowsAt(path)[0], [['name', 'x']]);
  doc.replaceRows(path, [], 'none');
  assert.equal(doc.get(path), undefined);
});

test('several changes as one step: one undo takes them all back; a run that changes nothing leaves no step', () => {
  const d = new D.Draft(C.MATRIX_SPEC, rows(2));
  d.asOneStep(() => {
    d.applyUpdates([{ id: 'cm-1', col: 'filter-group', value: 'g' }], []);
    d.applyUpdates([{ id: 'cm-1', col: 'ingress', value: 'lan' }], []);
  });
  assert.equal(d.rows[0].cells['filter-group'], 'g');
  assert.equal(d.rows[0].cells.ingress, 'lan');
  d.undo();
  assert.deepEqual(d.rows[0].cells, rows(1)[0].cells);
  assert.equal(d.canUndo, false);
  assert.equal(d.asOneStep(() => 7), 7);
  assert.equal(d.canUndo, false);
});
