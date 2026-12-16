// The same-server loader tools/netatlas-open.html (no browser here; test/open-loader-browser.test.mjs runs it):
//   - its encoder is NetAtlas' link format: the same parameter as encodeModelLink, which decodeModelLink
//     opens to the same text (ASCII, non-ASCII, a BOM, close to the 2 MiB cap), and the same limits;
//   - its address rules: model and app on the loader's own origin (http/https), app without query or
//     fragment, mode and view checked, the usage text without a model;
//   - its Content-Security-Policy runs only its own script (the hash is pinned) and fetches from 'self';
//   - netatlas.html itself still fetches nothing (connect-src 'none').
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { join } from 'node:path';
import { root, load, example } from './helpers.mjs';

const L = load('model/model-link.js');
const html = readFileSync(join(root, 'tools', 'netatlas-open.html'), 'utf8');
const OPEN = '<script id="netatlas-open">';

/** The loader's one script, cut out at its marked tag (no rewrite of its text). */
function loaderScript() {
  const i = html.indexOf(OPEN);
  assert.ok(i > 0, 'the marked script');
  const j = html.indexOf('</script>', i);
  assert.equal(html.indexOf('<script', i + 1), -1, 'one script only');
  return html.slice(i + OPEN.length, j);
}
const script = loaderScript();
// run as a function in this realm: without document and location it defines its functions and opens nothing
const LO = new Function(`${script}\nreturn { encodeModelText, encodeModelBytes, planOpen, sameServer, shown, MODEL_LINK_PREFIX, MODEL_LINK_MAX_TEXT, MODEL_LINK_MAX_PARAM };`)();

test('the loader encodes a model exactly as NetAtlas does, and NetAtlas opens it to the same text', async () => {
  assert.equal(LO.MODEL_LINK_PREFIX, L.MODEL_LINK_PREFIX);
  assert.equal(LO.MODEL_LINK_MAX_TEXT, L.MODEL_LINK_MAX_TEXT);
  assert.equal(LO.MODEL_LINK_MAX_PARAM, L.MODEL_LINK_MAX_PARAM);
  const lab = example('lab-setup.yaml');
  let big;
  const bytesOf = (t) => new TextEncoder().encode(t).length;
  const labBytes = bytesOf(lab);
  const copies = Math.floor((L.MODEL_LINK_MAX_TEXT - 64) / labBytes);
  big = lab.repeat(copies);
  big += '#' + 'x'.repeat(L.MODEL_LINK_MAX_TEXT - copies * labBytes - 2) + '\n';
  const texts = [
    'netatlas: 1\ntitle: ascii\n',
    lab,
    'netatlas: 1\ntitle: "Grüße, 東京, Ελλάδα, 🛰️"\ndevices:\n  - {id: r1, type: router, label: "Ünïcödé"}\n',
    '﻿netatlas: 1\ntitle: with a BOM\n',
    'a\r\nb c\u0000d',
    big,
  ];
  for (const t of texts) {
    const p = await LO.encodeModelText(t);
    const ref = await L.encodeModelLink(t);
    assert.ok(ref.param && p === ref.param, `the same parameter (${t.length} characters)${ref.error ? ': ' + ref.error : ''}`);
    assert.ok(p.length <= LO.MODEL_LINK_MAX_PARAM);
    assert.deepEqual(await L.decodeModelLink(p), { text: t });
    // the loader encodes the file's bytes as they are: the same as the text's UTF-8
    assert.equal(await LO.encodeModelBytes(new TextEncoder().encode(t)), p);
  }
  assert.equal(new TextEncoder().encode(big).length, L.MODEL_LINK_MAX_TEXT, 'at the cap');
  // empty: the same parameter, which NetAtlas refuses (the loader refuses an empty file before encoding)
  assert.equal(await LO.encodeModelText(''), (await L.encodeModelLink('')).param);
  assert.match((await L.decodeModelLink(await LO.encodeModelText(''))).error, /holds no model/);
  assert.match(script, /bytes\.length === 0\) return \{ error: 'The model file ' \+ shown\(url\) \+ ' is empty\.' \}/);
});

test('the loader opens files from its own server only, and NetAtlas only on its own server', () => {
  const here = 'https://wiki.example.net/lab/netatlas-open.html?x=1';
  const plan = (q) => LO.planOpen(q, here);
  assert.deepEqual(plan('?model=bench.yaml'), { model: 'https://wiki.example.net/lab/bench.yaml', app: 'https://wiki.example.net/lab/netatlas.html', suffix: '&mode=view' });
  assert.deepEqual(plan('?model=/m/a.yaml&mode=edit&view=logical'), { model: 'https://wiki.example.net/m/a.yaml', app: 'https://wiki.example.net/lab/netatlas.html', suffix: '&view=logical' });
  assert.deepEqual(plan('?model=a.yaml&view=physical&mode=view'), { model: 'https://wiki.example.net/lab/a.yaml', app: 'https://wiki.example.net/lab/netatlas.html', suffix: '&view=physical&mode=view' });
  // a query of the model is fetched as written (a version, a token of the server); its fragment never
  assert.equal(plan('?model=' + encodeURIComponent('a.yaml?v=3#x')).model, 'https://wiki.example.net/lab/a.yaml?v=3');
  assert.equal(plan('?model=' + encodeURIComponent('https://wiki.example.net/a.yaml')).model, 'https://wiki.example.net/a.yaml');
  // app: the page's address only (no "?…", no "#…": linkBase's reason), on this server
  assert.equal(plan('?model=a.yaml&app=' + encodeURIComponent('/tools/na.html?token=s3cr3t#model=x')).app, 'https://wiki.example.net/tools/na.html');
  for (const [q, re] of [
    ['', /^Name the YAML file/],
    ['?model=', /^Name the YAML file/],
    ['?mode=edit', /^Name the YAML file/],
  ]) {
    const p = plan(q);
    assert.match(p.usage, re, q);
    assert.match(p.usage, /https:\/\/wiki\.example\.net\/lab\/netatlas-open\.html\?model=mymodel\.yaml/);
    assert.doesNotMatch(p.usage, /x=1/, 'the usage text names the loader without its query');
  }
  const refused = [
    ['?model=a.yaml&mode=edits', /^mode must be "view" or "edit"\.$/],
    ['?model=a.yaml&mode=', /^mode must be "view" or "edit"\.$/],
    ['?model=a.yaml&mode=VIEW', /mode must be/],
    ['?model=a.yaml&view=3d', /^view must be "physical" or "logical"\.$/],
    ['?model=a.yaml&view=', /view must be/],
    ['?model=' + encodeURIComponent('https://evil.example.org/a.yaml'), /^The model address is not on this server \(https:\/\/wiki\.example\.net\)\. The loader opens files from its own server only\.$/],
    ['?model=' + encodeURIComponent('//evil.example.org/a.yaml'), /model address .* not on this server/],
    ['?model=' + encodeURIComponent('http://wiki.example.net/a.yaml'), /not on this server/],
    ['?model=' + encodeURIComponent('https://wiki.example.net:8443/a.yaml'), /not on this server/],
    ['?model=' + encodeURIComponent('file:///etc/passwd'), /not on this server/],
    ['?model=' + encodeURIComponent('data:text/plain,netatlas: 1'), /not on this server/],
    ['?model=' + encodeURIComponent('http://[::1'), /^The model address is not a valid address\.$/],
    ['?model=a.yaml&app=' + encodeURIComponent('https://example.org/netatlas.html'), /The app address .* not on this server/],
    ['?model=a.yaml&app=' + encodeURIComponent('javascript:alert(1)'), /^The app address is not on this server/],
    ['?model=a.yaml&app=' + encodeURIComponent('JaVaScRiPt:alert(1)//'), /app address .* not on this server/],
    ['?model=a.yaml&app=' + encodeURIComponent('data:text/html,<script>alert(1)</script>'), /app address .* not on this server/],
    ['?model=a.yaml&app=' + encodeURIComponent('//evil.example.org/netatlas.html'), /app address .* not on this server/],
    ['?model=a.yaml&app=' + encodeURIComponent('/\\evil.example.org/netatlas.html'), /app address .* not on this server/],
    ['?model=a.yaml&app=' + encodeURIComponent('https:evil.example.org'), null],
    ['?model=a.yaml&app=', /^The app address https:\/\/wiki\.example\.net\/lab\/netatlas-open\.html is this loader, not NetAtlas\.$/],
    ['?model=' + encodeURIComponent('https://user:s3cr3t@wiki.example.net/a.yaml'), /^The model address holds a user name or password \(before "@"\): the loader does not use them\./],
    ['?model=' + encodeURIComponent('//user@wiki.example.net/a.yaml'), /model address holds a user name or password/],
    ['?model=a.yaml&app=' + encodeURIComponent('https://:pw@wiki.example.net/netatlas.html'), /app address holds a user name or password/],
    ['?model=a.yaml&app=netatlas-open.html%3Fmodel%3Db.yaml', /is this loader, not NetAtlas/],
  ];
  for (const [q, re] of refused) {
    const p = plan(q);
    if (re === null) {
      // "https:evil.example.org" is a relative path on an https page: it stays on this server
      assert.equal(p.app, 'https://wiki.example.net/lab/evil.example.org', q);
      continue;
    }
    assert.ok(p.error, `${q} is refused`);
    assert.equal(p.model, undefined, q);
    assert.match(p.error, re, q);
  }
  // a long value is shortened in the message
  assert.ok(plan('?model=a.yaml&mode=' + 'x'.repeat(5000)).error.length < 400);
  // no message repeats a parameter as written (it-security F1): a link cannot put its own text, lines or
  // bidi controls on the server's page, nor a password (I1)
  const spoof = 'x".\n\nSession expired. Sign in again at https://evil.example/login \u202Eeman\u202C.\n';
  for (const q of [
    '?model=a.yaml&mode=' + encodeURIComponent(spoof),
    '?model=a.yaml&view=' + encodeURIComponent(spoof),
    '?model=' + encodeURIComponent('https://evil.example/' + spoof),
    '?model=' + encodeURIComponent('javascript:' + spoof),
    '?model=' + encodeURIComponent('http://[' + spoof),
    '?model=a.yaml&app=' + encodeURIComponent('https://evil.example/' + spoof),
    '?model=' + encodeURIComponent('https://u:s3cr3t@wiki.example.net/' + spoof),
  ]) {
    const e = plan(q).error;
    assert.ok(e, q);
    assert.doesNotMatch(e, /Session|evil|s3cr3t|[\u0000-\u001f\u202a-\u202e]/, q);
  }
  // a same-origin model address is shown only as parsed (lines dropped, spaces escaped by URL), controls replaced
  const m = plan('?model=' + encodeURIComponent('a.yaml\n\nSession expired')).model;
  assert.equal(m, 'https://wiki.example.net/lab/a.yamlSession%20expired');
  assert.equal(LO.shown('OK\u202Egnp.exe\r\nfake line'), 'OK\ufffdgnp.exe\ufffd\ufffdfake line');
});

test('the loader\'s Content-Security-Policy runs only its own script and fetches only from its server', () => {
  const csp = /<meta http-equiv="Content-Security-Policy" content="([^"]*)">/.exec(html);
  assert.ok(csp, 'a CSP meta tag');
  const dir = new Map(csp[1].split(';').map((d) => d.trim().split(/\s+/)).map(([k, ...v]) => [k, v.join(' ')]));
  const hash = createHash('sha256').update(script, 'utf8').digest('base64');
  assert.equal(dir.get('script-src'), `'sha256-${hash}'`, 'the script hash in the CSP is the script\'s (after a change to the script, put this hash into the CSP)');
  assert.equal(dir.get('default-src'), "'none'");
  assert.equal(dir.get('connect-src'), "'self'");
  assert.equal(dir.get('img-src'), "'none'");
  assert.equal(dir.get('base-uri'), "'none'");
  assert.equal(dir.get('form-action'), "'none'");
  assert.equal(dir.get('style-src'), "'unsafe-inline'");
  // the loader's address (a model's query may hold a token) goes out as no Referer (it-security I2)
  assert.match(html, /<meta name="referrer" content="no-referrer">/);
  assert.ok(html.indexOf('name="referrer"') < html.indexOf('<script'));
  // the CSP comes before anything that could load, and the page has one script, no handlers, nothing external
  assert.ok(html.indexOf('Content-Security-Policy') < html.indexOf('<style'));
  assert.doesNotMatch(html, /\son[a-z]+\s*=|\s(?:src|href)\s*=|innerHTML|outerHTML|insertAdjacentHTML|document\.write|eval\(/);
  // errors are written as text, and the way to NetAtlas is location.replace (Back skips the loader)
  assert.match(script, /el\.textContent = msg;/);
  assert.match(script, /location\.replace\(p\.app \+ '#model=' \+ param \+ p\.suffix\)/);
  assert.doesNotMatch(script, /location\.(?:assign|href\s*=)/);
  assert.match(script, /fetch\(url, \{ cache: 'no-cache', credentials: 'same-origin', redirect: 'error' \}\)/);
  assert.match(html, /<noscript>/);
});

test('netatlas.html itself still fetches nothing (connect-src \'none\')', () => {
  const dist = readFileSync(join(root, 'dist', 'netatlas.html'), 'utf8');
  const csp = /<meta http-equiv="Content-Security-Policy" content="([^"]*)"/.exec(dist);
  assert.ok(csp);
  assert.match(csp[1], /(?:^|;)\s*connect-src 'none'\s*(?:;|$)/);
  assert.match(csp[1], /(?:^|;)\s*default-src 'none'\s*(?:;|$)/);
});
