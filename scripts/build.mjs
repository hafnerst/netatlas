// Bundles the tsc output (CommonJS, build/js) into ONE inline <script> and
// writes self-contained HTML pages. No third-party runtime code: this is a
// small module wrapper, and it refuses any non-relative require() so a
// runtime dependency can never slip into the artifact.
//
//   dist/netatlas.html         the released application (entry app/main): the
//                              public examples only. Checked in; "--check"
//                              verifies it.
//   build/netatlas-test.html   the test build (entry app/main-test): the same
//                              application with the internal examples and
//                              fixtures, the full self-test and the viewport
//                              check. Never committed or shipped.
//
// Size: tsc drops the comments (tsconfig.json "removeComments"), and each
// module's indentation is removed here by stripIndentation(), which asks
// TypeScript's own parser (the one dev dependency, never bundled) where the
// string, template and regular-expression literals are and never touches
// them; the build then checks that every literal is unchanged.
//
// The release must not contain a test-only module (TEST_ONLY): the build fails if it would.
import { readFileSync, writeFileSync, mkdirSync, existsSync } from 'node:fs';
import { join, dirname, posix, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createHash } from 'node:crypto';
import ts from 'typescript';
import { TEST_ONLY } from './release-check.mjs';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const jsDir = join(root, 'build', 'js');

// TEST_ONLY (scripts/release-check.mjs): the modules only the test build may contain, with everything under app/selftest/

/** The node kinds whose text is data: never changed by the build. */
const LITERAL_KINDS = new Set([
  ts.SyntaxKind.StringLiteral,
  ts.SyntaxKind.NoSubstitutionTemplateLiteral,
  ts.SyntaxKind.TemplateExpression,
  ts.SyntaxKind.RegularExpressionLiteral,
]);

/** A module parsed as JavaScript; throws on a syntax error (the build never guesses). */
function parseJs(src, name) {
  const sf = ts.createSourceFile(name, src, ts.ScriptTarget.Latest, true, ts.ScriptKind.JS);
  const diags = sf.parseDiagnostics || [];
  if (diags.length) {
    const d = diags[0];
    throw new Error(`${name}: does not parse as JavaScript at ${d.start}: ${ts.flattenDiagnosticMessageText(d.messageText, '\n')}`);
  }
  return sf;
}

/** The string, template and regular-expression literals of a module, in source order: [start, end, text]. */
export function literals(src, name = 'module.js') {
  const sf = parseJs(src, name);
  const out = [];
  const visit = (n) => {
    if (LITERAL_KINDS.has(n.kind)) {
      const start = n.getStart(sf);
      out.push([start, n.end, src.slice(start, n.end)]);
      // a template's ${…} parts are inside its range and stay as written
      return;
    }
    ts.forEachChild(n, visit);
  };
  visit(sf);
  return out;
}

/**
 * The module without the indentation of its lines: spaces and tabs at the
 * start of a line are removed unless the line starts inside a literal (a
 * multi-line template, a string continued with a backslash). Whitespace
 * before the first token of a line never has a meaning in JavaScript (the
 * line break, which automatic semicolon insertion reads, stays), so the
 * program is the same. Throws when a literal would differ afterwards.
 */
export function stripIndentation(src, name = 'module.js') {
  const lits = literals(src, name);
  let out = '';
  let li = 0;
  let pos = 0;
  while (pos < src.length) {
    // the line starting at pos: inside a literal (start < pos < end)?
    while (li < lits.length && lits[li][1] <= pos) li++;
    const inside = li < lits.length && lits[li][0] < pos && pos < lits[li][1];
    let from = pos;
    if (!inside) while (from < src.length && (src[from] === ' ' || src[from] === '\t')) from++;
    const nl = src.indexOf('\n', from);
    const end = nl < 0 ? src.length : nl + 1;
    out += src.slice(from, end);
    pos = end;
  }
  const before = lits.map((l) => l[2]);
  const after = literals(out, name).map((l) => l[2]);
  if (before.length !== after.length || before.some((t, i) => t !== after[i])) {
    const i = before.findIndex((t, k) => t !== after[k]);
    throw new Error(`${name}: removing the indentation would change literal #${i} (${JSON.stringify(String(before[i]).slice(0, 60))})`);
  }
  return out;
}

/**
 * One self-contained HTML page from an entry module of the tsc output.
 * `strip: false` keeps each module as tsc wrote it (the tests compare both).
 */
export function page(entry, { strip = true } = {}) {
  const modules = new Map();
  function load(id) {
    if (modules.has(id)) return;
    const file = join(jsDir, id + '.js');
    if (!existsSync(file)) throw new Error(`module not found: ${id} (${file})`);
    let src = readFileSync(file, 'utf8');
    if (strip) src = stripIndentation(src, id + '.js');
    modules.set(id, null);
    const deps = [];
    src = src.replace(/require\((["'])([^"']+)\1\)/g, (_m, _q, spec) => {
      if (!spec.startsWith('./') && !spec.startsWith('../')) {
        throw new Error(`non-relative require("${spec}") in ${id}.js — runtime dependencies are not allowed`);
      }
      const target = posix.normalize(posix.join(posix.dirname(id), spec));
      deps.push(target);
      return `__req(${JSON.stringify(target)})`;
    });
    modules.set(id, src);
    deps.forEach(load);
  }
  load(entry);

  let bundle = '(function () {\n"use strict";\nvar __defs = {};\nvar __cache = {};\n' +
    'function __req(id) {\n  var c = __cache[id];\n  if (c) return c.exports;\n  var m = (__cache[id] = { exports: {} });\n' +
    '  __defs[id].call(m.exports, m, m.exports);\n  return m.exports;\n}\n';
  for (const [id, src] of modules) {
    bundle += `__defs[${JSON.stringify(id)}] = function (module, exports) {\n${src.replace(/^\/\/# sourceMappingURL=.*$/m, '')}\n};\n`;
  }
  bundle += `__req(${JSON.stringify(entry)});\n})();\n`;

  // Make the script safe to inline in HTML.
  // "</script" would end the inline script and "<!--" can switch the HTML parser
  // into an escaped state; inside JS strings, regexes and comments "\/" == "/"
  // and "\!" == "!", so the escaped forms are equivalent.
  bundle = bundle.replace(/<\/(script)/gi, (_m, s) => '<\\/' + s).replace(/<!--/g, () => '<\\!--');
  if (/<\/script/i.test(bundle) || bundle.includes('<!--')) throw new Error('unsafe sequence left in bundle');

  const css = readFileSync(join(root, 'src', 'styles.css'), 'utf8');
  const pkg = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'));
  let html = readFileSync(join(root, 'src', 'index.html'), 'utf8');
  if (!html.includes('/*__CSS__*/') || !html.includes('/*__JS__*/')) throw new Error('template markers missing');
  html = html
    .replace('/*__CSS__*/', () => css)
    .replace('/*__JS__*/', () => bundle)
    .replace(/__VERSION__/g, pkg.version);
  return { html, modules: [...modules.keys()] };
}

function main() {
  // the released application: the public examples only (src/app/main.ts)
  const release = page('app/main');
  // and the self-test's sections (src/app/selftest/*), which only app/selftest imports
  const leaked = release.modules.filter((m) => TEST_ONLY.indexOf(m) >= 0 || m.startsWith('app/selftest/'));
  if (leaked.length) throw new Error(`dist/netatlas.html would contain test-only modules: ${leaked.join(', ')} — the release entry (src/app/main.ts) must not import them`);
  const html = release.html;
  const modules = release.modules;

  const sha = (t) => createHash('sha256').update(t).digest('hex');
  const ti = process.argv.indexOf('--target');
  const out = ti > 0 ? process.argv[ti + 1] : join(root, 'dist', 'netatlas.html');
  if (process.argv.includes('--check')) {
    // verify only: the checked-in HTML must be byte-identical to a fresh build of the current source
    let cur = '';
    try {
      cur = readFileSync(out, 'utf8');
    } catch {
      /* missing */
    }
    if (cur !== html) {
      console.error(`${out} does NOT match the current source (checked-in sha256 ${sha(cur).slice(0, 16)}…, fresh build ${sha(html).slice(0, 16)}…).`);
      console.error('Regenerate it with "npm run build" and commit dist/netatlas.html (review the diff first: git diff --stat).');
      process.exit(1);
    }
    console.log(`${out} matches a fresh build of the current source (sha256 ${sha(html).slice(0, 16)}…, ${modules.length} modules)`);
  } else {
    mkdirSync(dirname(out), { recursive: true });
    writeFileSync(out, html);
    console.log(`wrote dist/netatlas.html  ${(html.length / 1024).toFixed(1)} KiB  ${modules.length} modules  sha256 ${sha(html).slice(0, 16)}…`);
    // the test build: the same application with the internal examples, fixtures, the full self-test and the viewport check
    // (src/app/main-test.ts); in build/, never committed or shipped
    if (ti < 0) {
      const t = page('app/main-test');
      mkdirSync(join(root, 'build'), { recursive: true });
      writeFileSync(join(root, 'build', 'netatlas-test.html'), t.html);
      console.log(`wrote build/netatlas-test.html  ${(t.html.length / 1024).toFixed(1)} KiB  ${t.modules.length} modules (the test build: not shipped)`);
    }
  }
}

// run as a script (npm run build, check:dist); imported by the tests for page() and stripIndentation()
if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main();
