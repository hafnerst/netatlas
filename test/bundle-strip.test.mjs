// The size reduction of the bundle changes nothing but whitespace and comments:
// tsc's removeComments drops the comments, and scripts/build.mjs removes the
// indentation of lines outside literals. Proven here on adversarial code (run
// before and after, the same results) and on the real bundles (every string,
// template and regular-expression literal unchanged, only line-leading
// whitespace removed, the HTML escaping of </script and <!-- the same).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import vm from 'node:vm';
import ts from 'typescript';
import { root } from './helpers.mjs';
import { literals, page, stripIndentation } from '../scripts/build.mjs';

const tsconfig = ts.parseConfigFileTextToJson('tsconfig.json', readFileSync(join(root, 'tsconfig.json'), 'utf8')).config;
const options = ts.convertCompilerOptionsFromJson(tsconfig.compilerOptions, root).options;

// TypeScript as the project writes it, with everything a text-level edit could break
const TRICKY = [
  '// a comment line, and code after it',
  'export const a = 1;',
  '/* a block comment',
  '   over lines */',
  'const tpl = `first line',
  '    indented inside the template',
  '\t\ttabbed inside the template ${`nested',
  '        template ${1 + 1}`} after',
  '  // not a comment: inside a template',
  '  /* not a comment either */',
  '    last`;',
  'const raw = String.raw`a',
  '    b\\n   c`;',
  "const cont = 'continued \\",
  "    with its indentation kept';",
  'const strs = ["// not a comment", "/* nor this */", "</script>", "<!-- x -->", \'  spaced  \'];',
  'const res = [/\\/\\/ two slashes/g, /\\/\\* star \\*\\//, /[/]/, /<\\/script/i, / +/g];',
  'function div(x: number, y: number, z: number): number {',
  '        return x / y / z;',
  '}',
  'function asi(): number | undefined {',
  '    return',
  '        42;',
  '}',
  'let n = 1;',
  'let m = n',
  '    ++n;',
  'export function run(): unknown {',
  '    const lines = tpl.split("\\n").map((l) => l.length);',
  '    return { tpl, raw, cont, strs, res: res.map((r) => [r.source, r.flags, r.test("  //  ")]), div: div(12, 3, 2), asi: asi(), m, n, lines };',
  '}',
].join('\n');

function evaluate(js) {
  const module = { exports: {} };
  vm.runInNewContext(js, { module, exports: module.exports });
  return JSON.stringify(module.exports.run());
}

test('adversarial code: the comments go, the indentation outside literals goes, the program and every literal stay', () => {
  const js = ts.transpileModule(TRICKY, { compilerOptions: options }).outputText;
  assert.doesNotMatch(js, /a comment line|over lines/, 'tsc dropped the comments (removeComments)');
  assert.match(js, /\/\/ not a comment: inside a template/, 'text that only looks like a comment stays');
  const out = stripIndentation(js, 'tricky.js');
  assert.ok(out.length < js.length, 'something was removed');
  assert.equal(evaluate(out), evaluate(js), 'the same results');
  assert.deepEqual(literals(out).map((l) => l[2]), literals(js).map((l) => l[2]), 'every literal unchanged');
  // whitespace inside templates and continued strings is data
  assert.match(out, /\n {4}indented inside the template\n\t\ttabbed/);
  assert.match(out, /\n {8}template \$\{1 \+ 1\}`\} after/);
  assert.match(out, /\n {4}b\\n {3}c`/);
  assert.match(out, /\\\n {4}with its indentation kept'/);
  // only line-leading whitespace was removed
  const lead = (s) => s.replace(/^[ \t]+/gm, '');
  assert.equal(lead(out), lead(js));
  // an unparsable module is refused, never guessed at
  assert.throws(() => stripIndentation('const x = `open', 'broken.js'), /does not parse/);
});

for (const [entry, file] of [['app/main', 'dist/netatlas.html'], ['app/main-test', 'build/netatlas-test.html']]) {
  test(`${file}: against the unstripped bundle, only line-leading whitespace differs; literals and the </script / <!-- escaping are the same`, () => {
    const script = (html) => {
      // the page as scripts/build.mjs writes it: exactly one inline script, the bundle, between these two tags
      // (no regular expression: the bundle escapes every </script and <!-- inside, so a plain search is exact)
      const open = '<script>';
      const close = '</script>';
      const lower = html.toLowerCase();
      // ("<script" may appear as text inside the bundle, e.g. in the self-test's strings; only "</script" must not)
      assert.equal(lower.split('</script').length - 1, 1, 'one closing tag: every </script inside the bundle is escaped');
      const start = html.indexOf(open);
      assert.equal(lower.indexOf('<script'), start, 'the first <script is the inline script\'s own tag');
      const end = html.indexOf(close, start);
      assert.ok(start >= 0 && end > start, 'the script tags as the build writes them');
      return html.slice(start + open.length, end);
    };
    const full = script(page(entry, { strip: false }).html);
    const built = page(entry).html;
    if (entry === 'app/main') assert.equal(built, readFileSync(join(root, file), 'utf8'), 'the committed release is this build (npm run build)');
    const small = script(built);
    assert.ok(small.length < full.length * 0.9, `${small.length} vs ${full.length}`);
    assert.deepEqual(literals(small, file).map((l) => l[2]), literals(full, file).map((l) => l[2]));
    const lead = (s) => s.replace(/^[ \t]+/gm, '');
    assert.equal(lead(small), lead(full));
    for (const seq of ['<\\/script', '<\\/SCRIPT', '<\\!--']) assert.equal(small.split(seq).length, full.split(seq).length, seq);
    assert.doesNotMatch(small, /<\/script|<!--/i);
  });
}

test('the test build carries an escaped </script (so the escaping above is exercised)', () => {
  assert.ok(readFileSync(join(root, 'build', 'netatlas-test.html'), 'utf8').includes('<\\/script'));
});
