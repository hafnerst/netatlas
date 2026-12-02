// plural(): a count with its noun, "1 error", "2 errors".
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { load } from './helpers.mjs';

const { plural } = load('ui/plural.js');

test('plural: one is singular; zero and many are plural', () => {
  assert.equal(plural(1, 'error'), '1 error');
  assert.equal(plural(0, 'error'), '0 errors');
  assert.equal(plural(2, 'warning'), '2 warnings');
});
