// The categories of the built-in examples in README.md and examples/README.md are the catalog's: the same groups, in the
// same order, each with the same examples.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { load } from './helpers.mjs';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const { EXAMPLES, EXAMPLE_CATEGORIES } = load('generated/examples.js');

/** The part of a text from a heading line to the next line that starts with `end`. */
function section(text, heading, end) {
  const start = text.indexOf('\n' + heading + '\n');
  assert.ok(start >= 0, `the heading "${heading}"`);
  const from = start + heading.length + 2;
  const to = text.indexOf('\n' + end, from);
  return text.slice(from, to < 0 ? undefined : to);
}

/** The catalog's categories as [label, sorted files]. */
const catalog = EXAMPLE_CATEGORIES.map((c) => [c.label, EXAMPLES.filter((e) => e.category === c.id).map((e) => e.name).sort()]);

/** What a text lists: a category at each line `heading` matches, then the example each line `item` matches. */
function listed(text, heading, item) {
  const out = [];
  for (const line of text.split('\n')) {
    const h = heading.exec(line);
    const i = item.exec(line);
    if (h) out.push([h[1], []]);
    else if (i) {
      assert.ok(out.length, `${i[1]} is under a category`);
      out[out.length - 1][1].push(i[1]);
    }
  }
  for (const c of out) c[1].sort();
  return out;
}

test('every public example has a category, and every category has an example', () => {
  assert.equal(catalog.reduce((n, [, files]) => n + files.length, 0), EXAMPLES.length);
  for (const [label, files] of catalog) assert.ok(files.length > 0, label);
});

test('README.md lists every example under its category, in the catalog’s order of categories', () => {
  const text = section(readFileSync(join(root, 'README.md'), 'utf8'), '### Choose an example', '### ');
  assert.deepEqual(listed(text, /^\*\*([^*]+)\.\*\* \S/, /^- \[`([\w-]+\.yaml)`\]\(examples\/\1\): \S/), catalog);
});

test('examples/README.md has the same groups in its table and in its descriptions', () => {
  const text = readFileSync(join(root, 'examples', 'README.md'), 'utf8');
  const rows = section(text, '## The public catalog', '## ').split('\n').map((l) => /^\| ([^|`]+) \| `([\w-]+\.yaml)` \| \S/.exec(l)).filter(Boolean);
  const table = [];
  for (const [, label, file] of rows) {
    if (!table.length || table[table.length - 1][0] !== label) table.push([label, []]);
    table[table.length - 1][1].push(file);
  }
  for (const c of table) c[1].sort();
  assert.deepEqual(table, catalog);
  const why = listed(section(text, '## Why each one is in the catalog', '## '), /^### (.+)$/, /^\| \[`([\w-]+\.yaml)`\]\(\1\) \| \S/);
  assert.deepEqual(why.slice(0, catalog.length), catalog);
});
