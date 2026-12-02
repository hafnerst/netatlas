// jsLiteral (test/helpers.mjs): the escaping the browser tests use for every
// value they put into code sent to the page. The literal evaluates back to the
// value, and no value can end a <script> or a line of the code around it.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { jsLiteral } from './helpers.mjs';

test('jsLiteral: evaluates to the same value; no </script>, no raw < > / or line separators in the literal', () => {
  const nasty = ['</script><script>alert(1)</script>', 'a\u2028b\u2029c', "x'); alert(1); ('", '"${1}"`', '#modal [data-value="ok"]', 'line\nbreak\\'];
  for (const v of [...nasty, { a: nasty, n: 15, b: null }, 15, null, true]) {
    const lit = jsLiteral(v);
    assert.doesNotMatch(lit, /[<>/\u2028\u2029\n]/, lit);
    assert.deepEqual(new Function(`return (${lit});`)(), v, lit);
  }
});
