// The ICMP type and code names (model/icmp-types.ts) the ruleset editor's lists offer.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { pathToFileURL } from 'node:url';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { readFileSync } from 'node:fs';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const M = await import(pathToFileURL(join(root, 'build', 'js', 'model', 'icmp-types.js')).href);

test('type and code labels', () => {
  assert.equal(M.icmpTypeLabel(8), '8 (Echo request)');
  assert.equal(M.icmpTypeLabel(200), '200');
  assert.equal(M.icmpCodeLabel(3, 3), '3 (Port unreachable)');
  assert.equal(M.icmpCodeLabel(8, 0), '0 (No code)');
  assert.equal(M.icmpCodeLabel(8, 3), '3');
});

test('only the codes of the chosen type are listed: every code IANA assigns to it', () => {
  assert.deepEqual(M.icmpCodesOf(3).map((c) => c.code), [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15]);
  assert.deepEqual(M.icmpCodesOf(8), [{ code: 0, name: 'No code' }]);
  assert.deepEqual(M.icmpCodesOf(9).map((c) => c.code), [0, 16]);
  assert.deepEqual(M.icmpCodesOf(43).map((c) => c.code), [0, 1, 2, 3, 4]);
  assert.deepEqual(M.icmpCodesOf(999), []);
  // every listed type has its codes (none is an empty list that the editor would offer as "ANY only")
  for (const t of M.ICMP_TYPES) assert.ok(t.codes.length >= 1, String(t.type));
});

test('a code fits its type exactly when the editor lists it (the list and the rule are one table)', () => {
  for (const t of M.ICMP_TYPES) {
    const listed = new Set(M.icmpCodesOf(t.type).map((c) => c.code));
    for (let code = 0; code <= 255; code++) {
      const ok = M.icmpCodeProblem(t.type, code) === '';
      // (ICMPv6 type 4, parameter problem, has the codes 0-10: accepted under the shared number)
      const v6 = t.type in M.ICMPV6_SHARED_CODES && code <= M.ICMPV6_SHARED_CODES[t.type];
      assert.equal(ok, listed.has(code) || v6, `type ${t.type} code ${code}`);
    }
  }
  // a type that is not in the table takes any code
  for (const type of [1, 2, 6, 128, 200, 255]) for (const code of [0, 7, 255]) assert.equal(M.icmpCodeProblem(type, code), '', `type ${type}`);
  assert.equal(M.icmpCodeProblem(8, 3), '3 is no code of ICMP type 8 (Echo request): it has only code 0, or write ANY');
  assert.equal(M.icmpCodeProblem(9, 1), '1 is no code of ICMP type 9 (Router advertisement): it has the codes 0, 16, or write ANY');
});

test("the editor's code list is the table's: only the chosen type's codes, only ANY without a numeric type", () => {
  // (choicesOf is private UI code: pin that it lists icmpCodesOf of the row's type, and ANY alone without one)
  const src = readFileSync(join(root, 'src', 'ui', 'ruleset-editor.ts'), 'utf8');
  assert.ok(src.includes('if (type === null) return keep([any]);'));
  assert.ok(src.includes('return keep([any].concat(icmpCodesOf(type).map((x) => ({ value: String(x.code), detail: x.name }))));'));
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
