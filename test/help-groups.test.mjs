// The manual's contents list is in groups: every topic of the manual is in exactly one group.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const src = readFileSync(join(root, 'src', 'ui', 'help.ts'), 'utf8');

test('every topic of the manual is in exactly one group, and every group id is a topic', () => {
  const topics = [...src.matchAll(/^ {4}id: '([^']+)',\n {4}title: /gm)].map((m) => m[1]);
  const block = /MANUAL_GROUPS[^=]*= \[([\s\S]*?)\n\];/.exec(src)[1];
  const grouped = [...block.matchAll(/'([^']+)'/g)].map((m) => m[1]).filter((id) => topics.includes(id) || !/^[A-Z]/.test(id));
  const ids = [...block.matchAll(/ids: \[([^\]]*)\]/g)].flatMap((m) => [...m[1].matchAll(/'([^']+)'/g)].map((x) => x[1]));
  assert.ok(topics.length >= 40, 'the topics were found');
  assert.deepEqual([...ids].sort(), [...topics].sort());
  assert.equal(new Set(ids).size, ids.length, 'no topic in two groups');
  assert.ok(grouped.length > 0);
});
