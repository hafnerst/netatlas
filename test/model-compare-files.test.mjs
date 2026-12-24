// The comparison as people read it (analysis/comparison.ts): the words the window shares with the saved files, and the
// files of Save comparison… (HTML and CSV). Pure (no browser).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { validate, load } from './helpers.mjs';

const C = load('analysis/comparison.js');

const model = ({ title = 'Lab', gw = 'gw', mgmt = true, rules = ['cm-1', 'cm-2'], extra = '' } = {}) => `netatlas: 1
title: ${title}
devices:
  - id: ${gw}
    type: firewall
    interfaces:
      - {id: e0, ip: 10.0.0.1/24}
${mgmt ? '      - {id: mgmt0, ip: 10.9.0.1/24}\n' : ''}    communication_matrix:
${rules.map((r) => `      - {id: ${r}, s-host: ANY, s-ip: ANY, d-host: ANY, d-ip: ANY, p-type: ${r === 'cm-1' ? 'TCP' : 'UDP'}, action: DENY}`).join('\n')}
  - id: srv
    type: server
    interfaces:
      - {id: m0, ip: 10.9.0.9/24}
${mgmt ? `links:\n  - {id: lm, a: "${gw}:mgmt0", b: "srv:m0"}\n` : ''}${extra}`;

const compare = (a, b, names = { before: 'a.yaml', after: 'b.yaml' }) => {
  const x = validate.loadModel(a);
  const y = validate.loadModel(b);
  assert.ok(x.model && y.model);
  return C.compareModels(x, y, names);
};

test('the lines: names, what they are in, moves and renames in words', () => {
  const c = compare(model(), model({ mgmt: false, rules: ['cm-2', 'cm-1'] }));
  const flat = C.flatObjects(c.model.objects).map(({ o, path }) => `${path.join(' > ')}: ${o.change}${C.changeNote(o) ? ' ' + C.changeNote(o) : ''}`);
  assert.ok(flat.includes('device gw > interface mgmt0: removed'), flat.join('\n'));
  assert.ok(flat.includes('cable lm: removed'));
  assert.ok(flat.includes('device gw > rule cm-2: moved from place 2 to 1'), flat.join('\n'));
  assert.ok(!flat.some((l) => l.startsWith('device gw: ')), 'an object that differs only in what is in it has no line of its own');
  const r = compare(model({ mgmt: false }), model({ mgmt: false, gw: 'gw2' }));
  assert.ok(C.flatObjects(r.model.objects).some(({ o }) => C.changeNote(o) === 'probably renamed from gw'));
  assert.equal(C.countsText(compare(model(), model())).split(' · ').slice(0, 2).join(' · '), 'no model changes · no functional changes');
});

test('HTML: every difference, no script, model text escaped, invisible characters marked; the same bytes each time', () => {
  const bad = '"<script>alert(1)</script> a\\u202Eb"';
  const run = () => C.comparisonHtml(compare(model(), model({ title: bad, mgmt: false })), { version: '9.9.9' });
  const html = run();
  assert.equal(html, run());
  assert.ok(!html.includes('<script'));
  assert.ok(html.includes('&lt;script&gt;alert(1)'));
  assert.ok(html.includes('U+202E'));
  for (const t of ['a.yaml', 'b.yaml', 'device gw › interface mgmt0', 'cable lm', 'gw:mgmt0 – srv:m0', 'Services', 'Device configuration', 'Findings', 'Layout and views']) assert.ok(html.includes(t), t);
});

test('CSV: one line per difference; text a spreadsheet would read as a formula is neutralised', () => {
  const csv = C.comparisonCsv(compare(model(), model({ title: '"=1+1"', mgmt: false }), { before: 'a.yaml', after: 'b.yaml' }));
  assert.equal(csv.split('\n')[0], 'part,object,change,details');
  assert.ok(csv.includes('Model differences,cable lm,removed,gw:mgmt0 – srv:m0'), csv);
  assert.ok(csv.split('\n').every((l) => !/(^|,)"?[=+@-]/.test(l)), csv);
});

test('errors of a file that is still compared are listed in both files', () => {
  const c = compare(model(), model({ extra: 'nonsense: 1\n' }));
  assert.equal(c.before.errors.length, 0);
  assert.equal(c.after.errors.length, 1);
  assert.match(C.comparisonHtml(c, { version: 'x' }), /Errors in the files[\s\S]*nonsense/);
  assert.match(C.comparisonCsv(c), /Errors in the files,chosen file,error,.*nonsense/);
});

test('a removed cable carries the note about what still counts as reachable without it', () => {
  const o = { kind: 'cable', id: 'lm', change: 'removed' };
  const rows = [{ kind: 'note', subject: 'gw → srv syslog', text: 'its way is no longer drawn', links: ['lm'] }, { kind: 'note', subject: 'x', text: 'y', links: ['other'] }];
  assert.deepEqual(C.cableNotes(o, rows), ['gw → srv syslog its way is no longer drawn']);
  assert.deepEqual(C.cableNotes({ ...o, change: 'changed' }, rows), []);
});

test('an error that quotes a configuration line hides the secret in it, in both files', () => {
  const line = 'snmp-server community S3cretWord';
  const text = model().replace('    type: firewall\n', `    type: firewall\n    x-cisco: {passthrough: {"${line}": [1, {a: 1}]}}\n`);
  assert.ok(validate.loadModel(text).errors.some((e) => (e.path + e.message).includes('S3cretWord')), 'the loader’s error quotes the line');
  const c = compare(model(), text);
  assert.ok(!(C.comparisonHtml(c, { version: 'x' }) + C.comparisonCsv(c)).includes('S3cretWord'));
});
