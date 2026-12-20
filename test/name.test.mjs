// The product is written "NetAtlas" wherever a person reads it: the page's title and header, the documents' prose,
// the examples' header comments. Identifiers keep the lower case (the format key `netatlas: 1`, the file names
// netatlas.html, `window.netatlas`, NETATLAS_* variables, the package name): the patterns below skip those forms.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { root } from './helpers.mjs';

/** The lower-case word as prose: not part of a name (netatlas.html, netatlas-open, NETATLAS_X, a path or URL) and not the format key (`netatlas: 1`). */
const PROSE = /(?<![\w./\-#@$:\\])netatlas(?![\w\-/@])(?!\s*:\s*\d)(?!\.\w)/g;
const prose = (text) => Array.from(text.matchAll(PROSE), (m) => text.slice(Math.max(0, m.index - 30), m.index + 30).replace(/\s+/g, ' '));

/**
 * The page's text a person reads, and its tags, from our own index.html: a scan, not a sanitizer. Tags are cut at
 * "<" … ">", and the contents of script and style elements (any letter case) are skipped up to their closing tag.
 */
function splitMarkup(html) {
  const lower = html.toLowerCase();
  const tags = [];
  let text = '';
  let i = 0;
  while (i < html.length) {
    const lt = html.indexOf('<', i);
    if (lt < 0) {
      text += html.slice(i);
      break;
    }
    text += html.slice(i, lt) + ' ';
    const gt = html.indexOf('>', lt);
    if (gt < 0) break;
    const tag = html.slice(lt, gt + 1);
    tags.push(tag);
    i = gt + 1;
    const name = /^<([a-z]+)/i.exec(tag);
    const raw = name && ['script', 'style'].includes(name[1].toLowerCase()) ? name[1].toLowerCase() : '';
    if (raw) {
      const end = lower.indexOf('</' + raw, i);
      i = end < 0 ? html.length : end;
    }
  }
  return { text, tags };
}

test('the page: the title, the header brand and the tooltips say NetAtlas', () => {
  const html = readFileSync(join(root, 'src', 'index.html'), 'utf8');
  const { text: shown, tags } = splitMarkup(html);
  const titles = tags.flatMap((t) => Array.from(t.matchAll(/\btitle="([^"]*)"/gi), (m) => m[1])).join('\n');
  assert.ok(titles.includes('NetAtlas'), 'the header has tooltips with the name');
  const text = shown + '\n' + titles;
  assert.deepEqual(prose(text), []);
  assert.match(html, /<title>NetAtlas<\/title>/);
  assert.match(html, /<span>NetAtlas<\/span>/);
  assert.match(html, /<meta name="generator" content="NetAtlas __VERSION__">/);
});

test('the application writes the name as a word: window title, messages', () => {
  const src = readFileSync(join(root, 'src', 'ui', 'app.ts'), 'utf8');
  assert.deepEqual(prose(src.split('\n').filter((l) => !/^\s*(\/\/|\*|\/\*)/.test(l) && !l.includes("netatlas|") && !l.includes('NetAtlas|netatlas')).join('\n')), []);
});

const mdFiles = (dir, out = []) => {
  for (const f of readdirSync(dir)) {
    if (['node_modules', '.git', 'dist', 'build'].includes(f)) continue;
    const p = join(dir, f);
    if (statSync(p).isDirectory()) mdFiles(p, out);
    else if (f.endsWith('.md') && f !== 'SUPPORT.md') out.push(p);
  }
  return out;
};

test('the documents: the name is NetAtlas in prose (code spans and the CHANGELOG\'s released entries are left alone)', () => {
  const files = mdFiles(root);
  assert.ok(files.length > 5);
  for (const f of files) {
    let t = readFileSync(f, 'utf8');
    if (f.endsWith('CHANGELOG.md')) t = t.slice(0, t.search(/^## \[\d/m));
    t = t.replace(/```[\s\S]*?```/g, '').replace(/`[^`\n]*`/g, '');
    assert.deepEqual(prose(t), [], f);
  }
});

test('the examples and fixtures: header comments say NetAtlas', () => {
  for (const dir of ['examples', 'test/examples', 'test/fixtures']) {
    const names = readdirSync(join(root, dir)).filter((f) => f.endsWith('.yaml'));
    assert.ok(names.length);
    for (const n of names) {
      const comments = readFileSync(join(root, dir, n), 'utf8').split('\n').filter((l) => /^\s*#/.test(l)).join('\n');
      assert.deepEqual(prose(comments), [], `${dir}/${n}`);
    }
  }
});
