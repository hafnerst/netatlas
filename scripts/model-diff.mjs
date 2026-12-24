// Compares two NetAtlas models, as File → Compare with model… does, and prints the differences: what was edited, and
// what that does (services, device configurations, findings). Needs the compiled modules: `npm run build` first.
//
//   npm run diff -- <before.yaml> <after.yaml> [--json]
//
// The output depends on the two models only: no file names, no paths, no time, and every list is sorted, so the same
// two models always give the same bytes. A secret is never in it, only that it changed. The files are read, never written.
//
// Exit codes: 0 compared (whatever the result), 2 not compared (wrong arguments, a file that can't be read or is no model).
import { existsSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const js = join(root, 'build', 'js');

/**
 * A model's text as a terminal or a log may get it: control characters (a terminal acts on them), line breaks, and
 * invisible or direction-changing characters are written as <U+XXXX>. (JSON has the text itself, escaped.)
 */
export function plainLine(text) {
  let out = '';
  for (const c of text) out += /[\p{Cc}\p{Cf}\p{Zl}\p{Zp}\p{Cs}]/u.test(c) ? `<U+${c.codePointAt(0).toString(16).toUpperCase().padStart(4, '0')}>` : c;
  return out;
}

/** JSON in ASCII: what a terminal or an editor would act on or hide is a \u escape. */
const asciiJson = (v) => JSON.stringify(v, null, 2).replace(/[\u007f-\uffff]/g, (c) => '\\u' + c.charCodeAt(0).toString(16).padStart(4, '0'));

/** The comparison of two model texts: `{ comparable: false, reasons }` or everything the comparison holds. */
export function compareTexts(before, after, require = createRequire(import.meta.url)) {
  const { loadModel } = require(join(js, 'validation', 'validate.js'));
  const M = require(join(js, 'analysis', 'model-diff.js'));
  const F = require(join(js, 'analysis', 'functional-diff.js'));
  const a = loadModel(before);
  const b = loadModel(after);
  const reasons = M.notComparable(a, b);
  if (reasons.length) return { netatlas_diff: 1, comparable: false, reasons };
  const errors = (x) => x.errors.map(F.shownIssue).map((e) => ({ path: e.path, message: e.message })).sort((p, q) => (p.path < q.path ? -1 : p.path > q.path ? 1 : p.message < q.message ? -1 : p.message > q.message ? 1 : 0));
  const model = M.modelDiff(a, b);
  const functional = F.functionalDiff(a, b);
  return {
    netatlas_diff: 1,
    comparable: true,
    counts: { model: M.countDifferences(model.objects), display: M.countDifferences(model.display), functional: functional.counts.changes, not_comparable: functional.counts.notComparable },
    errors: { before: errors(a), after: errors(b) },
    model,
    functional,
  };
}

/** The comparison as text, one line per difference. */
export function diffText(d, require = createRequire(import.meta.url)) {
  const out = [];
  const say = (depth, t) => out.push('  '.repeat(depth) + plainLine(t));
  if (!d.comparable) {
    say(0, 'Not compared:');
    for (const r of d.reasons) say(1, `${r.side === 'before' ? 'first' : 'second'} file${r.line ? `, line ${r.line}` : ''}: ${r.message}`);
    return out.join('\n') + '\n';
  }
  const { fieldText } = require(join(js, 'analysis', 'model-diff.js'));
  const { functionalRows, PART_TITLE } = require(join(js, 'analysis', 'functional-diff-text.js'));
  const n = (k, one, many = one + 's') => `${k} ${k === 1 ? one : many}`;
  say(0, `${n(d.counts.model, 'model change')}, ${n(d.counts.functional, 'functional change')}, ${d.counts.not_comparable} not comparable`);
  for (const side of ['before', 'after']) {
    if (!d.errors[side].length) continue;
    out.push('');
    say(0, `The ${side === 'before' ? 'first' : 'second'} file has ${n(d.errors[side].length, 'error')}:`);
    for (const e of d.errors[side]) say(1, `${e.path ? e.path + ': ' : ''}${e.message}`);
  }
  const rows = functionalRows(d.functional);
  const objects = (list, depth) => {
    for (const o of list) {
      const moved = o.moved ? `${o.change === 'moved' ? '' : ', moved'} from place ${o.moved.from} to ${o.moved.to}` : '';
      const renamed = o.renamedFrom !== undefined ? `, probably renamed from ${o.renamedFrom}` : o.renamedTo !== undefined ? `, probably renamed to ${o.renamedTo}` : '';
      say(depth, `${o.kind}${o.id !== '' ? ' ' + o.id : ''}: ${o.change}${moved}${renamed}${o.about ? ` (${o.about})` : ''}`);
      for (const f of o.fields) say(depth + 1, `${f.path}: ${fieldText(f)}`);
      // a cable that is gone, and what still counts as reachable without it
      if (depth === 1 && o.kind === 'cable' && o.change === 'removed') for (const r of rows) if (r.links && r.links.includes(o.id)) say(depth + 1, `note: ${r.subject} ${r.text}`);
      objects(o.children, depth + 1);
    }
  };
  out.push('');
  say(0, 'Model differences');
  if (!d.model.objects.length) say(1, 'none');
  objects(d.model.objects, 1);
  if (d.model.display.length) {
    out.push('');
    say(0, `Layout and views (${d.counts.display})`);
    objects(d.model.display, 1);
  }
  out.push('');
  say(0, 'Functional differences');
  let part = '';
  for (const r of rows) {
    if (r.part !== part) say(1, PART_TITLE[r.part]);
    part = r.part;
    say(2, `${r.kind === 'note' ? 'note: ' : ''}${r.subject}: ${r.text}`);
    for (const t of r.details) say(3, t);
  }
  return out.join('\n') + '\n';
}

function main(argv) {
  const fail = (t) => {
    process.stderr.write(plainLine(t) + '\n');
    return 2;
  };
  const json = argv.includes('--json');
  const files = argv.filter((a) => a !== '--json');
  const odd = files.find((a) => a.startsWith('-'));
  if (odd !== undefined || files.length !== 2) return fail(`${odd !== undefined ? `unknown option ${odd}; ` : ''}usage: npm run diff -- <before.yaml> <after.yaml> [--json]`);
  if (!existsSync(join(js, 'analysis', 'functional-diff.js'))) return fail('build/js is missing or old: run npm run build first');
  const texts = [];
  for (const f of files) {
    try {
      texts.push(readFileSync(f, 'utf8'));
    } catch (e) {
      return fail(`can't read ${f}: ${e.code || 'error'}`);
    }
  }
  const d = compareTexts(texts[0], texts[1]);
  // (written whole before the process ends, also into a pipe)
  process.stdout.write(json ? asciiJson(d) + '\n' : diffText(d));
  return d.comparable ? 0 : 2;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) process.exitCode = main(process.argv.slice(2));
