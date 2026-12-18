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
const LO = new Function(`${script}\nreturn { encodeModelText, encodeModelBytes, planOpen, sameServer, requestPath, shown, linkTarget, parseList, LIST_LIMITS: [LIST_MAX_BYTES, LIST_MAX_ENTRIES], MODEL_LINK_PREFIX, MODEL_LINK_MAX_TEXT, MODEL_LINK_MAX_PARAM };`)();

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
    '\uFEFFnetatlas: 1\ntitle: with a BOM\n',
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
  const APP = 'https://wiki.example.net/lab/netatlas.html';
  const LIST = 'https://wiki.example.net/lab/models.json';
  // a model and nothing wrong: redirect at once, with the defaults (view only, NetAtlas' default view)
  assert.deepEqual(plan('?model=bench.yaml').redirect, { model: 'https://wiki.example.net/lab/bench.yaml', view: null, mode: 'view', app: APP });
  assert.deepEqual(plan('?model=m/a.yaml&mode=edit&view=logical').redirect, { model: 'https://wiki.example.net/lab/m/a.yaml', view: 'logical', mode: 'edit', app: APP });
  assert.deepEqual(plan('?model=a.yaml&view=physical&mode=view').redirect, { model: 'https://wiki.example.net/lab/a.yaml', view: 'physical', mode: 'view', app: APP });
  assert.equal(LO.linkTarget(APP, 'm1.X', 'logical', 'view'), APP + '#model=m1.X&view=logical&mode=view');
  assert.equal(LO.linkTarget(APP, 'm1.X', null, 'edit'), APP + '#model=m1.X');
  // a query of the model is fetched as written (a version, a token of the server); its fragment never
  assert.equal(plan('?model=' + encodeURIComponent('a.yaml?v=3#x')).redirect.model, 'https://wiki.example.net/lab/a.yaml?v=3');
  assert.equal(plan('?model=' + encodeURIComponent('https://wiki.example.net/lab/sub/a.yaml')).redirect.model, 'https://wiki.example.net/lab/sub/a.yaml');
  // app: the page's address only (no "?…", no "#…": linkBase's reason), on this server
  assert.equal(plan('?model=a.yaml&app=' + encodeURIComponent('/tools/na.html?token=s3cr3t#model=x')).redirect.app, 'https://wiki.example.net/tools/na.html');
  // "https:evil.example.org" is a relative path on an https page: it stays on this server
  assert.equal(plan('?model=a.yaml&app=' + encodeURIComponent('https:evil.example.org')).redirect.app, 'https://wiki.example.net/lab/evil.example.org');

  // no model: the landing page, with what the address preselects; app and list are kept
  for (const q of ['', '?model=', '?mode=edit', '?view=logical&mode=edit&app=/na.html&list=lists/all.json']) {
    const p = plan(q);
    assert.equal(p.redirect, null, q);
    assert.deepEqual(p.notices, [], q);
  }
  assert.deepEqual(plan(''), { app: APP, list: LIST, listGiven: false, view: null, mode: 'view', model: null, notices: [], redirect: null });
  const pre = plan('?view=logical&mode=edit&app=/na.html&list=' + encodeURIComponent('lists/all.json#x'));
  assert.deepEqual([pre.view, pre.mode, pre.app, pre.list, pre.listGiven], ['logical', 'edit', 'https://wiki.example.net/na.html', 'https://wiki.example.net/lab/lists/all.json', true]);

  // a value it can't use: the landing page with a notice, the default selected, nothing repeated as written
  const landing = [
    ['?model=a.yaml&mode=edits', /^mode must be "view" or "edit": View only is selected\.$/, { mode: 'view' }],
    ['?model=a.yaml&mode=', /^mode must be/, { mode: 'view' }],
    ['?model=a.yaml&mode=VIEW', /^mode must be/, { mode: 'view' }],
    ['?model=a.yaml&view=3d', /^view must be "physical" or "logical": Physical is selected\.$/, { view: null }],
    ['?model=a.yaml&view=', /^view must be/, { view: null }],
    ['?model=' + encodeURIComponent('https://evil.example.org/a.yaml'), /^The model address is not on this server \(https:\/\/wiki\.example\.net\)\. The loader opens files from its own server only\.$/, { model: null }],
    ['?model=' + encodeURIComponent('//evil.example.org/a.yaml'), /^The model address starts with "\/" or "\\"/, { model: null }],
    ['?model=' + encodeURIComponent('http://wiki.example.net/a.yaml'), /not on this server/, { model: null }],
    ['?model=' + encodeURIComponent('https://wiki.example.net:8443/a.yaml'), /not on this server/, { model: null }],
    ['?model=' + encodeURIComponent('file:///etc/passwd'), /not on this server/, { model: null }],
    ['?model=' + encodeURIComponent('data:text/plain,netatlas: 1'), /not on this server/, { model: null }],
    ['?model=' + encodeURIComponent('http://[::1'), /^The model address is not a valid address\.$/, { model: null }],
    ['?model=' + encodeURIComponent('https://user:s3cr3t@wiki.example.net/a.yaml'), /^The model address holds a user name or password \(before "@"\): the loader does not use them\./, { model: null }],
    ['?model=' + encodeURIComponent('//user@wiki.example.net/a.yaml'), /^The model address starts with "\/"/, { model: null }],
    ['?model=' + encodeURIComponent('https://user@wiki.example.net/lab/a.yaml'), /model address holds a user name or password/, { model: null }],
    ['?model=a.yaml&app=' + encodeURIComponent('https://example.org/netatlas.html'), /^The app address is not on this server .* The default page is used\.$/, { app: APP, model: 'https://wiki.example.net/lab/a.yaml' }],
    ['?model=a.yaml&app=' + encodeURIComponent('javascript:alert(1)'), /^The app address is not on this server/, { app: APP }],
    ['?model=a.yaml&app=' + encodeURIComponent('JaVaScRiPt:alert(1)//'), /^The app address is not on this server/, { app: APP }],
    ['?model=a.yaml&app=' + encodeURIComponent('data:text/html,<script>alert(1)</script>'), /^The app address is not on this server/, { app: APP }],
    ['?model=a.yaml&app=' + encodeURIComponent('//evil.example.org/netatlas.html'), /^The app address is not on this server/, { app: APP }],
    ['?model=a.yaml&app=' + encodeURIComponent('/\\evil.example.org/netatlas.html'), /^The app address is not on this server/, { app: APP }],
    ['?model=a.yaml&app=' + encodeURIComponent('https://:pw@wiki.example.net/netatlas.html'), /app address holds a user name or password/, { app: APP }],
    ['?model=a.yaml&app=', /^The app address is this redirecter, not NetAtlas: the default page is used\.$/, { app: APP }],
    ['?model=a.yaml&app=netatlas-open.html%3Fmodel%3Db.yaml', /is this redirecter, not NetAtlas/, { app: APP }],
    ['?list=' + encodeURIComponent('https://evil.example.org/models.json'), /^The model list address is not on this server .* No list is read\.$/, { list: null }],
    ['?list=' + encodeURIComponent('javascript:alert(1)'), /^The model list address is not on this server/, { list: null }],
    ['?model=a.yaml&list=' + encodeURIComponent('https://u:p@wiki.example.net/m.json'), /^The model list address holds a user name or password/, { list: null }],
  ];
  for (const [q, re, fields] of landing) {
    const p = plan(q);
    assert.equal(p.redirect, null, `${q}: the landing page, no redirect`);
    assert.equal(p.notices.length, 1, q);
    assert.match(p.notices[0], re, q);
    for (const [k, v] of Object.entries(fields)) assert.equal(p[k], v, `${q}: ${k}`);
  }
  // a model that is fine, with another value refused: preselected on the landing page
  assert.equal(plan('?model=a.yaml&mode=x').model, 'https://wiki.example.net/lab/a.yaml');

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
    '?list=' + encodeURIComponent('https://evil.example/' + spoof),
    '?model=' + encodeURIComponent('https://u:s3cr3t@wiki.example.net/' + spoof),
  ]) {
    const n = plan(q).notices;
    assert.ok(n.length, q);
    for (const e of n) assert.doesNotMatch(e, /Session|evil|s3cr3t|[\u0000-\u001f\u202A-\u202E]/, q);
  }
  // a same-origin model address is kept only as parsed (lines dropped, spaces escaped by URL), controls replaced when shown
  assert.equal(plan('?model=' + encodeURIComponent('a.yaml\n\nSession expired')).model, 'https://wiki.example.net/lab/a.yamlSession%20expired');
  assert.equal(LO.shown('OK\u202Egnp.exe\r\nfake line'), 'OK\uFFFDgnp.exe\uFFFD\uFFFDfake line');
  // the request's path: each segment encoded again, so nothing in it can reach the host; the query after a literal "?"
  const rp = (raw) => LO.requestPath(new URL(raw, 'https://wiki.example.net/lab/netatlas-open.html'));
  assert.equal(rp('a.yaml'), '/lab/a.yaml');
  assert.equal(rp('/sub/My%20lab.yaml?token=a%2Fb&x=1#part'), '/sub/My%20lab.yaml?token=a%2Fb&x=1');
  assert.equal(rp('/d%2F/x%40y:z.yaml'), '/d%2F/x%40y%3Az.yaml');
  assert.equal(rp('/100%.yaml'), '/100%25.yaml');
  assert.equal(rp('/dir/'), '/dir/');
  assert.equal(rp('/x?'), '/x');
  for (const raw of ['a.yaml', '/sub/My%20lab.yaml?q=1', '/%C3%A4%20b.yaml', '/d%2F/x%40y:z.yaml', '/a;b=c,d.yaml']) {
    const u = new URL(raw, 'https://wiki.example.net/lab/');
    const back = new URL('https://wiki.example.net' + LO.requestPath(u));
    assert.equal(back.origin, 'https://wiki.example.net', raw);
    assert.equal(decodeURIComponent(back.pathname), decodeURIComponent(u.pathname), raw);
    assert.equal(back.search, u.search, raw);
  }
  for (const raw of ['//evil.example/x', '/@evil.example/x', '/\\evil.example/x']) assert.equal(new URL('https://wiki.example.net' + rp(raw)).origin, 'https://wiki.example.net', raw);
});

test('the model list: entries checked, capped and counted, its texts cleaned; an unusable list says why', () => {
  const here = 'https://wiki.example.net/lab/models.json';
  const parse = (v) => LO.parseList(typeof v === 'string' ? v : JSON.stringify(v), here, here);
  assert.deepEqual(parse([{ title: 'Lab bench', model: 'lab.yaml', description: 'The motion test bench', group: 'Labs' }, { title: 'House', model: 'm/house.yaml' }]), {
    entries: [
      { title: 'Lab bench', model: 'https://wiki.example.net/lab/lab.yaml', description: 'The motion test bench', group: 'Labs' },
      { title: 'House', model: 'https://wiki.example.net/lab/m/house.yaml', description: '', group: '' },
    ],
    left: 0,
  });
  // the object form, models relative to the list file
  assert.deepEqual(parse({ models: [{ title: 'A', model: 'sub/a.yaml#frag' }] }).entries.map((e) => e.model), ['https://wiki.example.net/lab/sub/a.yaml']);
  // bad entries are left out and counted, never shown
  const hostile = [
    { title: 'ok', model: 'ok.yaml' },
    { title: 'off-site', model: 'https://evil.example.org/x.yaml' },
    { title: 'script', model: 'javascript:alert(1)' },
    { title: 'data', model: 'data:text/plain,x' },
    { title: 'password', model: 'https://u:p@wiki.example.net/x.yaml' },
    { title: 'protocol-relative', model: '//evil.example.org/x.yaml' },
    { title: 'up', model: '../x.yaml' },
    { title: 'up and back', model: 'sub/../x.yaml' },
    { title: 'absolute path', model: '/lab/x.yaml' },
    { title: 'outside the folder', model: 'https://wiki.example.net/x.yaml' },
    { title: 'encoded dots', model: 'sub/%2E%2e/x.yaml' },
    { title: '', model: 'x.yaml' },
    { title: '   ', model: 'x.yaml' },
    { title: '\u202E\u200B\u2066\u0007', model: 'x.yaml' },
    { title: '\uFEFF\u00AD\u2060 \u200D', model: 'x.yaml' },
    { title: 'no model' },
    { title: 'empty model', model: '' },
    { title: 7, model: 'x.yaml' },
    { title: 'number model', model: 7 },
    null,
    'a string',
    ['an', 'array'],
  ];
  const h = parse(hostile);
  assert.deepEqual(h.entries.map((e) => e.title), ['ok']);
  assert.equal(h.left, hostile.length - 1);
  // markup stays text (the page writes it with option.text / textContent), controls and bidi characters are replaced
  const m = parse([{ title: '<img src=x onerror=alert(1)>\u202Egnp.exe', model: 'a.yaml', description: 'line one\n\nline two\u0007', group: '<b>g</b>\u2066' }]).entries[0];
  assert.equal(m.title, '<img src=x onerror=alert(1)>\uFFFDgnp.exe');
  // whitespace first (newlines and tabs to one space), then the remaining controls (it-security B I3)
  assert.equal(m.description, 'line one line two\uFFFD');
  assert.equal(parse([{ title: 'a\tb\r\n\u000bc', model: 'a.yaml' }]).entries[0].title, 'a b c');
  assert.equal(m.group, '<b>g</b>\uFFFD');
  // caps: 200 / 500 / 100 characters, 500 entries (the rest counted)
  const long = parse([{ title: 'T'.repeat(5000), model: 'a.yaml', description: 'D'.repeat(5000), group: 'G'.repeat(5000) }]).entries[0];
  assert.deepEqual([long.title.length, long.description.length, long.group.length], [200, 500, 100]);
  const many = parse(Array.from({ length: 620 }, (_, i) => ({ title: 't' + i, model: `m${i}.yaml` })));
  assert.equal(many.entries.length, 500);
  assert.equal(many.left, 120);
  assert.equal(many.entries[499].title, 't499');
  // an unusable list: why, without its text
  assert.match(parse('{"models": [').error, /^The model list is not valid JSON\.$/);
  assert.match(parse('{"x": 1}').error, /neither a JSON array nor an object with a "models" array/);
  assert.match(parse('"<script>"').error, /neither a JSON array/);
  assert.match(parse('null').error, /neither a JSON array/);
  assert.deepEqual(LO.LIST_LIMITS, [256 * 1024, 500]);
});

test('models and lists only in the loader\'s folder and its subfolders: no "." or "..", no absolute path, no encoded separator', () => {
  const here = 'https://wiki.example.net/lab/netatlas-open.html';
  const plan = (q) => LO.planOpen(q, here);
  const at = (raw) => plan('?model=' + encodeURIComponent(raw));
  const L = 'https://wiki.example.net/lab/';
  // accepted: the folder and any depth below it, a query (a token) kept, the fragment dropped
  for (const [raw, url] of [
    ['lab.yaml', L + 'lab.yaml'],
    ['models/laba/laba-part1.json', L + 'models/laba/laba-part1.json'],
    ['a/b/c/d/e.yaml', L + 'a/b/c/d/e.yaml'],
    ['models/lab.yaml?token=a%2Fb..c&v=../x', L + 'models/lab.yaml?token=a%2Fb..c&v=../x'],
    ['models/lab.yaml#part', L + 'models/lab.yaml'],
    ['models\\lab.yaml', L + 'models/lab.yaml'],
    ['my%20lab.yaml', L + 'my%20lab.yaml'],
    ['.hidden.yaml', L + '.hidden.yaml'],
    ['v1.2/lab..yaml', L + 'v1.2/lab..yaml'],
    ['  lab.yaml\n', L + 'lab.yaml'],
    ['mod\u00E8le.yaml', L + 'mod%C3%A8le.yaml'],
    ['%C3%A4/\uFF21.yaml', L + '%C3%A4/%EF%BC%A1.yaml'],
    ['a\u2024b.yaml', L + 'a%E2%80%A4b.yaml'],
    [L + 'models/lab.yaml', L + 'models/lab.yaml'],
  ]) {
    const p = at(raw);
    assert.deepEqual(p.notices, [], raw);
    assert.equal(p.model, url, raw);
    assert.equal(p.redirect.model, url, raw);
  }
  // refused: the landing page with one notice, no model, nothing of the value repeated
  const DOT = /^The model address has a "\." or "\.\." part: .* The loader opens files in its own folder \(https:\/\/wiki\.example\.net\/lab\/\) and its subfolders only\.$/;
  const ABS = /^The model address starts with "\/" or "\\": name the file by its path from the loader's folder, like models\/lab\.yaml\. The loader opens files in its own folder/;
  const ENC = /^The model address holds an encoded "\/", "\\", "\." or NUL character/;
  const OUT = /^The model address is outside the loader's folder\. The loader opens files in its own folder/;
  const refused = [
    ['../x.yaml', DOT], ['..', DOT], ['.', DOT], ['./lab.yaml', DOT], ['models/../lab.yaml', DOT], ['models/./lab.yaml', DOT],
    ['models/..', DOT], ['%2e%2e/x.yaml', DOT], ['%2E%2e/x.yaml', DOT], ['.%2E/x.yaml', DOT], ['%2e/x.yaml', DOT],
    ['models/%2e%2e/x', DOT], ['..\\x.yaml', DOT], ['models\\..\\..\\x.yaml', DOT], ['models/.\t./x.yaml', DOT],
    ['.../x.yaml', DOT], ['.. /x.yaml', DOT], ['..;a=b/x.yaml', DOT], ['models/%2e%2e;/x.yaml', DOT],
    ['models/..?x=1', DOT],
    // Unicode dot look-alikes that a normalising server (NFKC) makes into dots, raw and as percent-encoded UTF-8 (it-security F1)
    ['．．/x.yaml', DOT], ['%EF%BC%8E%ef%bc%8e/x.yaml', DOT], ['.．/x.yaml', DOT], ['%ef%bc%8e/x.yaml', DOT],
    ['‥/x.yaml', DOT], ['%E2%80%A5/x.yaml', DOT], ['․․/x.yaml', DOT], ['%e2%80%a4./x.yaml', DOT], ['…/x.yaml', DOT],
    ['models/．．/．．/x.yaml', DOT], ['‥;a/x.yaml', DOT], [L + '%EF%BC%8E%EF%BC%8E/x.yaml', DOT],
    ['models／..／x.yaml', ENC], ['models＼..＼x.yaml', ENC], [L + 'models/../lab.yaml', DOT], [L + '%2e%2e/x.yaml', DOT], ['https://wiki.example.net/../x', DOT],
    ['/x.yaml', ABS], ['/lab/x.yaml', ABS], ['//evil/x', ABS], ['\\\\evil\\x', ABS], ['\\x.yaml', ABS], ['/\\evil/x', ABS], [' /x.yaml', ABS],
    ['models%2f..%2fx', ENC], ['models%2F..%2Fx', ENC], ['models%5c..%5cx', ENC], ['lab.yaml%00.txt', ENC], ['%252e%252e/x.yaml', ENC],
    ['models/%252f/x', ENC], ['a\u0000b.yaml', ENC],
    ['https://wiki.example.net/x.yaml', OUT], ['https://wiki.example.net/labx/x.yaml', OUT], ['https://wiki.example.net/lab', OUT],
    ['https://evil.example.org/lab/x.yaml', /^The model address is not on this server/],
    ['http://wiki.example.net/lab/x.yaml', /^The model address is not on this server/],
    ['https://u:p@wiki.example.net/lab/x.yaml', /^The model address holds a user name or password/],
    ['https:lab.yaml', /^The model address is not a valid address\.$/],
    ['models/', /^The model address names a folder, not a file\./],
    ['?x=1', /^The model address names a folder, not a file\./],
  ];
  for (const [raw, re] of refused) {
    const p = at(raw);
    assert.equal(p.model, null, raw);
    assert.equal(p.redirect, null, raw);
    assert.equal(p.notices.length, 1, raw);
    assert.match(p.notices[0], re, raw);
    assert.doesNotMatch(p.notices[0], /evil|x\.yaml|u:p|\.\.\/|%2e|%2f|%5c|%252|%2F\./, raw); // the message's own "%2F, %5C" is upper case
  }
  // the same rule for ?list= (the default list is in the folder)
  assert.equal(plan('').list, L + 'models.json');
  assert.equal(plan('?list=lists/all.json').list, L + 'lists/all.json');
  for (const raw of ['../models.json', '/models.json', 'lists/%2e%2e/models.json', 'lists%2f..%2fmodels.json', 'https://wiki.example.net/models.json']) {
    const p = plan('?list=' + encodeURIComponent(raw));
    assert.equal(p.list, null, raw);
    assert.match(p.notices[0], /^The model list address (has a|starts with|holds an encoded|is outside)/, raw);
  }
  // a list in a subfolder: its entries resolve against it, and must still be inside the loader's folder
  const sub = LO.parseList(JSON.stringify([
    { title: 'Here', model: 'a.yaml' },
    { title: 'Deeper', model: 'more/b.yaml?t=1' },
    { title: 'Up', model: '../a.yaml' },
    { title: 'Absolute', model: '/lab/a.yaml' },
    { title: 'Full', model: L + 'c.yaml' },
    { title: 'Outside', model: 'https://wiki.example.net/c.yaml' },
  ]), L + 'lists/all.json', here);
  assert.deepEqual(sub.entries.map((e) => [e.title, e.model]), [['Here', L + 'lists/a.yaml'], ['Deeper', L + 'lists/more/b.yaml?t=1'], ['Full', L + 'c.yaml']]);
  assert.equal(sub.left, 3);
  // a loader at the server's root: its folder is "/", and nothing is above it
  const root = (raw) => LO.planOpen('?model=' + encodeURIComponent(raw), 'https://wiki.example.net/netatlas-open.html');
  assert.equal(root('models/laba/laba-part1.json').model, 'https://wiki.example.net/models/laba/laba-part1.json');
  assert.match(root('../etc/passwd').notices[0], /has a "\." or "\.\." part.*\(https:\/\/wiki\.example\.net\/\)/);
  // long hostile text stays linear (the trims are loops)
  const t = Date.now();
  at(' '.repeat(500000) + 'x' + ' '.repeat(500000) + 'y');
  at('a/'.repeat(200000) + '..');
  assert.ok(Date.now() - t < 2000, 'linear');
  // the path field of the landing page uses the same check
  assert.match(script, /inFolder\('model', typed, location\.href, location\.href\)/);
  assert.doesNotMatch(script, /sameServer\('(model|list)'/);
});

test('the sample list tools/models.json: the loader\'s own parser accepts every entry, none refused by the folder rule', () => {
  const text = readFileSync(join(root, 'tools', 'models.json'), 'utf8');
  const here = 'https://wiki.example.net/lab/netatlas-open.html';
  const list = LO.parseList(text, 'https://wiki.example.net/lab/models.json', here);
  assert.equal(list.error, undefined);
  assert.ok(list.entries.length >= 3, 'the sample list is not empty');
  assert.equal(list.left, 0, 'no entry left out');
  assert.equal(list.entries.length, JSON.parse(text).models.length);
  for (const e of list.entries) {
    assert.ok(e.model.startsWith('https://wiki.example.net/lab/'), e.model);
    assert.match(e.title, /^Sample/, 'obviously a sample');
  }
  // a subfolder, as the README shows
  assert.ok(list.entries.some((e) => e.model === 'https://wiki.example.net/lab/models/laba/laba-part1.json'));
  // within the caps
  assert.ok(Buffer.byteLength(text) < LO.LIST_LIMITS[0]);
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
  // a direct link replaces the loader (Back skips it), the landing page's button assigns (Back returns to it)
  assert.deepEqual(script.match(/location\.(?:replace|assign)\([^)]*\)/g), ['location.replace(got.target)', 'location.assign(got.target)']);
  assert.doesNotMatch(script, /location\.href\s*=|window\.open|\.innerHTML|\.outerHTML/);
  // texts reach the page only as text: textContent, option.text, an optgroup's label
  assert.doesNotMatch(script, /createElement\('(?!p'|option'|optgroup')/);
  // every request is this page's origin plus a rebuilt path (CodeQL js/client-side-request-forgery): one fetch in the script
  assert.deepEqual(script.match(/fetch\(.*/g), ["fetch(location.origin + requestPath(url), { cache: 'no-cache', credentials: 'same-origin', redirect: 'error' });"]);
  assert.match(html, /<noscript>/);
});

test('the redirecter\'s file holds no literal control, bidi or invisible character (Trojan Source)', () => {
  const hidden = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f-\u009f\u00ad\u061c\u180e\u200b-\u200f\u202a-\u202e\u2060-\u2064\u2066-\u2069\ufeff\ufffd]/u;
  for (const f of [join(root, 'tools', 'netatlas-open.html'), join(root, 'test', 'open-loader.test.mjs'), join(root, 'test', 'open-loader-browser.test.mjs')]) {
    const m = hidden.exec(readFileSync(f, 'utf8'));
    assert.equal(m, null, m ? `${f}: U+${m[0].codePointAt(0).toString(16)} at ${m.index}` : '');
  }
  // cleanText and shown share one set, written with \u escapes
  assert.match(script, /var HIDDEN_CHARS = \/\[\\u0000-\\u001f/);
  assert.match(script, /String\(href\)\.replace\(HIDDEN_CHARS, '\\ufffd'\)/);
});

test('netatlas.html itself still fetches nothing (connect-src \'none\')', () => {
  const dist = readFileSync(join(root, 'dist', 'netatlas.html'), 'utf8');
  const csp = /<meta http-equiv="Content-Security-Policy" content="([^"]*)"/.exec(dist);
  assert.ok(csp);
  assert.match(csp[1], /(?:^|;)\s*connect-src 'none'\s*(?:;|$)/);
  assert.match(csp[1], /(?:^|;)\s*default-src 'none'\s*(?:;|$)/);
});
