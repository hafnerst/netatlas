// The ICMP type and code names (model/icmp-types.ts) the ruleset editor's lists offer.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { pathToFileURL } from 'node:url';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const M = await import(pathToFileURL(join(root, 'build', 'js', 'model', 'icmp-types.js')).href);

test('type and code labels', () => {
  assert.equal(M.icmpTypeLabel(8), '8 (Echo request)');
  assert.equal(M.icmpTypeLabel(200), '200');
  assert.equal(M.icmpCodeLabel(3, 3), '3 (Port unreachable)');
  assert.equal(M.icmpCodeLabel(8, 0), '0');
});

test('only the codes of the chosen type are listed', () => {
  assert.ok(M.icmpCodesOf(3).length >= 5);
  assert.deepEqual(M.icmpCodesOf(8), []);
  assert.deepEqual(M.icmpCodesOf(999), []);
});

test('the table has unique numbers within 0-255 and the numbers parse', () => {
  const nums = M.ICMP_TYPES.map((t) => t.type);
  assert.equal(new Set(nums).size, nums.length);
  for (const t of M.ICMP_TYPES) {
    assert.ok(t.type >= 0 && t.type <= 255);
    assert.equal(new Set(t.codes.map((c) => c.code)).size, t.codes.length);
  }
  assert.equal(M.icmpNumber('8'), 8);
  assert.equal(M.icmpNumber('256'), null);
  assert.equal(M.icmpNumber('ANY'), null);
  assert.ok(M.IPV6_HEADERS.some((h) => h.number === 43));
});
