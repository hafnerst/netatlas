// The comparison of two models over the pairs of files in test/model-diff/, one test for each row of the proposal's test
// table: the whole chain (both halves, the words of the window and of the saved files, the script). Pure (no browser).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { example, exampleNames, load, root, validate, yaml } from './helpers.mjs';
import { compareTexts, diffText } from '../scripts/model-diff.mjs';

const C = load('analysis/comparison.js');
const M = load('analysis/model-diff.js');
const T = load('analysis/functional-diff-text.js');
const W = load('yaml/write.js');

const dir = join(root, 'test', 'model-diff');
const path = (name) => join(dir, name + '.yaml');
const text = (name) => readFileSync(path(name), 'utf8');
const loaded = (name) => validate.loadModel(text(name));
/** what the window shows for a pair */
const window_ = (a, b) => C.compareModels(loaded(a), loaded(b), { before: a + '.yaml', after: b + '.yaml' });
const modelLines = (c) => C.flatObjects(c.model.objects).map(({ o, path: p }) => `${p.join(' > ')}: ${o.change}${C.changeNote(o) ? ' (' + C.changeNote(o) + ')' : ''}${o.fields.map((f) => ` [${f.path} ${M.fieldText(f)}]`).join('')}`);
const rows = (c, part) => c.rows.filter((r) => r.part === part).map((r) => `${r.subject}: ${r.text}`);
const config = (c, id) => c.functional.configurations.find((x) => x.device === id);

test('the fixtures are what they say: every file loads without an error, except the broken one', () => {
  const names = readdirSync(dir).filter((f) => f.endsWith('.yaml'));
  assert.ok(names.length >= 10, names.join(' '));
  for (const f of names) {
    const errors = validate.loadModel(readFileSync(join(dir, f), 'utf8')).errors.map((e) => `${e.path}: ${e.message}`);
    if (f === 'gateway-broken.yaml') assert.ok(errors.length, f);
    else assert.deepEqual(errors, [], f);
  }
});

/** the tree with every mapping's keys turned round, every text quoted and a comment before it */
function reshaped(n) {
  if (n.kind === 'map') return { kind: 'map', line: 0, col: 0, entries: new Map([...n.entries].reverse().map(([k, e]) => [k, { ...e, value: reshaped(e.value) }])) };
  if (n.kind === 'seq') return { kind: 'seq', line: 0, col: 0, items: n.items.map(reshaped) };
  return typeof n.value === 'string' ? { ...n, before: ['# a comment'], quoted: true, style: 'double' } : { ...n };
}

test('row 1: a public example against itself and against a reformatted copy: no model and no functional differences', () => {
  // (every example, the public ones and the test ones: a list that follows a mapping's key order shows up in one)
  assert.ok(exampleNames.length > 20);
  for (const name of exampleNames) {
    const a = example(name);
    const other = W.stringifyYaml(reshaped(yaml.parseYaml(a)));
    assert.notEqual(other, a, name);
    for (const b of [a, other]) {
      const d = compareTexts(a, b);
      assert.equal(d.comparable, true, name);
      assert.deepEqual([d.counts.model, d.counts.display, d.counts.functional], [0, 0, 0], name);
    }
  }
});

test('row 2: a setting moved from a device into a profile: a model change, the effective configuration unchanged', () => {
  const c = window_('setting-on-device', 'setting-in-profile');
  // (two settings moved: each is a removal from the device and an addition to the profile)
  assert.deepEqual(modelLines(c), [
    'device r1: changed [settings.logging.syslog removed: true] [settings.logging.syslog_servers removed: [10.0.0.9]]',
    'device profile base: changed [settings.logging.syslog added: true] [settings.logging.syslog_servers added: [10.0.0.9]]',
  ]);
  assert.equal(config(c, 'r1').status, 'unchanged');
  assert.equal(c.counts.functional, 0);
});

test('row 3: the gateway loses its management interface and cable: AAA, syslog and NTP unreachable with a reason; its configuration not comparable', () => {
  const c = window_('gateway', 'gateway-no-mgmt');
  assert.deepEqual(modelLines(c), [
    'device gw: changed [management removed: [mgmt0]]',
    'device gw > interface mgmt0: removed',
    'cable lm: removed',
  ]);
  assert.equal(c.counts.model, 3);
  assert.deepEqual(c.functional.dependencies.changes.map((d) => [d.label, d.after.word]).sort(), [
    ['gw NTP source', 'no valid chain'],
    ['gw → msrv AAA', 'unreachable'],
    ['gw → msrv syslog', 'unreachable'],
  ]);
  for (const d of c.functional.dependencies.changes) assert.match(d.after.reason, /gw has no IPv4 address/, d.label);
  assert.equal(config(c, 'gw').status, 'not_comparable');
  assert.ok(rows(c, 'configuration').some((l) => /^gw: not comparable: blocked in both/.test(l)), rows(c, 'configuration').join('\n'));
  for (const id of ['msrv', 'col', 'h']) assert.equal(config(c, id).status, 'unchanged', id);
  assert.equal(c.counts.notComparable, 1);
});

test('row 4: only the cable removed: one model change, the services over it not established any more, the "not drawn" note with the cable', () => {
  const c = window_('gateway', 'gateway-no-cable');
  assert.equal(c.counts.model, 1);
  assert.deepEqual(c.functional.dependencies.changes.map((d) => [d.label, d.before.word, d.after.word]).sort(), [['gw NTP source', 'valid chain', 'not determinable'], ['gw → msrv AAA', 'reachable', 'not determinable'], ['gw → msrv syslog', 'reachable', 'not determinable']]);
  const cable = c.model.objects.find((o) => o.kind === 'cable');
  const notes = C.cableNotes(cable, c.rows);
  assert.deepEqual(notes.map((n) => n.replace(/ is not established any more.*$/, '')), ['gw → msrv AAA', 'gw → msrv syslog']);
  for (const n of notes) assert.match(n, /no longer drawn/);
});

test('row 5: two ACL rows swapped: both moved in the model and in the effective configuration, never unchanged', () => {
  const c = window_('rows', 'rows-swapped');
  assert.deepEqual(modelLines(c), [
    'device fw > rule cm-2: moved (from place 2 to 1)',
    'device fw > rule cm-1: moved (from place 1 to 2)',
  ]);
  assert.equal(config(c, 'fw').status, 'changed');
  assert.deepEqual(config(c, 'fw').lines.map(T.configLineText), ['communication_matrix.cm-2: moved from place 2 to 1', 'communication_matrix.cm-1: moved from place 1 to 2']);
});

test('row 6: a device renamed, nothing else: removed and added, "probably renamed from"', () => {
  const c = window_('gateway', 'gateway-renamed');
  const lines = modelLines(c);
  assert.ok(lines.includes('device h: removed (probably renamed to host1)'), lines.join('\n'));
  assert.ok(lines.includes('device host1: added (probably renamed from h)'), lines.join('\n'));
  assert.ok(lines.some((l) => l.startsWith('cable lh: changed') && l.includes('h:e0 → host1:e0')), lines.join('\n'));
  assert.equal(c.functional.dependencies.changes.length, 0);
});

test('row 7: a changed AAA key reference reads "secret changed"; the reference appears nowhere', () => {
  const c = window_('gateway', 'gateway-new-key');
  assert.deepEqual(modelLines(c), ['device gw: changed [settings.aaa.servers secret changed]']);
  const d = compareTexts(text('gateway'), text('gateway-new-key'));
  const all = JSON.stringify(c) + JSON.stringify(d) + diffText(d) + C.comparisonHtml(c, { version: 'x' }) + C.comparisonCsv(c);
  assert.doesNotMatch(all, /net\/aaa|vault:/);
  assert.match(C.comparisonHtml(c, { version: 'x' }), /secret changed/);
});

test('row 8: a file with a YAML syntax error: no comparison, a clear reason, from either side', () => {
  for (const [a, b, side] of [['gateway', 'gateway-broken', 'after'], ['gateway-broken', 'gateway', 'before']]) {
    const why = M.notComparable(loaded(a), loaded(b));
    assert.equal(why.length, 1);
    assert.equal(why[0].side, side);
    assert.match(why[0].message, /flow collection is not closed/);
    assert.ok(why[0].line > 0);
    assert.equal(compareTexts(text(a), text(b)).comparable, false);
  }
});

test('row 9: the same two files compared twice: the script gives the same bytes', () => {
  const run = () => spawnSync(process.execPath, [join(root, 'scripts', 'model-diff.mjs'), path('gateway'), path('gateway-no-mgmt'), '--json'], { encoding: 'utf8' });
  const one = run();
  assert.equal(one.status, 0, one.stderr);
  assert.equal(one.stdout, run().stdout);
  assert.equal(JSON.parse(one.stdout).counts.model, 3);
});
