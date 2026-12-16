// The same-server loader tools/netatlas-open.html in a browser (headless Chrome/Edge/Chromium through the
// DevTools protocol; skipped without one). A local server on 127.0.0.1 serves dist/netatlas.html, the loader
// and model files that the test changes; a second server on another port is "another site".
//   - ?model=… opens NetAtlas with the file, view only; mode=edit editable; view=logical the Logical view;
//   - the same loader address shows the file's current text after it changed on the server;
//   - a 404, a model or app on another origin (javascript:, //host, https://…), a file over 2 MiB (streamed,
//     no length given), invalid UTF-8, a redirect, a bad mode and a missing model: a message as text, no redirect;
//   - the loader is replaced (not in the tab's history), and netatlas.html fetched nothing.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { root, example } from './helpers.mjs';
import { findBrowser } from '../scripts/browser-selftest.mjs';
import { openPage } from '../scripts/cdp.mjs';

const skip = findBrowser() ? false : 'no Chromium-based browser found (set NETATLAS_BROWSER)';
const APP = readFileSync(join(root, 'dist', 'netatlas.html'));
const LOADER = readFileSync(join(root, 'tools', 'netatlas-open.html'));
const LAB = example('lab-setup.yaml');

/** The files of the main server (changed by the tests), and every request it saw. */
const files = new Map();
const seen = [];
const referers = [];
/** chunks of /huge.yaml written before the loader stopped reading (400 is all of it, 100 MiB) */
let hugeSent = -1;
let main;
let other;
let MAIN = '';
let OTHER = '';

function serve(handler) {
  return new Promise((ok) => {
    const s = createServer(handler);
    s.listen(0, '127.0.0.1', () => ok(s));
  });
}

before(async () => {
  if (skip) return;
  main = await serve((req, res) => {
    const path = new URL(req.url, 'http://x').pathname;
    seen.push(path);
    referers.push({ path, referer: req.headers.referer });
    if (path === '/netatlas.html') return res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' }).end(APP);
    if (path === '/tools/netatlas-open.html' || path === '/netatlas-open.html') return res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' }).end(LOADER);
    if (path === '/moved.yaml') return res.writeHead(302, { location: '/lab.yaml' }).end();
    if (path === '/huge.yaml') {
      // more than 2 MiB, sent in chunks without a length: the loader must stop reading on its own
      res.writeHead(200, { 'content-type': 'text/yaml' });
      const chunk = Buffer.alloc(256 * 1024, 0x61);
      let n = 0;
      res.on('close', () => (hugeSent = n));
      const more = () => {
        if (n >= 400 || res.destroyed) return res.end();
        n++;
        res.write(chunk, more);
      };
      return more();
    }
    const f = files.get(path);
    if (f === undefined) return res.writeHead(404, { 'content-type': 'text/plain' }).end('not found');
    res.writeHead(200, { 'content-type': 'text/yaml' }).end(f);
  });
  other = await serve((req, res) => res.writeHead(200, { 'content-type': 'text/yaml', 'access-control-allow-origin': '*' }).end(LAB));
  MAIN = `http://127.0.0.1:${main.address().port}`;
  OTHER = `http://127.0.0.1:${other.address().port}`;
  files.set('/lab.yaml', LAB);
  files.set('/sub/house.yaml', example('private-house.yaml'));
  files.set('/live.yaml', 'netatlas: 1\ntitle: First\n');
  files.set('/bad-utf8.yaml', Buffer.from([0x6e, 0x65, 0x74, 0x3a, 0x20, 0xc3, 0x28, 0x0a]));
  files.set('/empty.yaml', '');
});

after(() => {
  if (main) main.close();
  if (other) other.close();
});

/** Wait for the loader's outcome: NetAtlas with a model open, or the loader showing a message. */
async function outcome(page) {
  const t = Date.now();
  for (;;) {
    let s = null;
    try {
      s = await page.eval(`({ path: location.pathname, state: document.body ? document.body.getAttribute('data-state') : null, model: !!(window.netatlas && netatlas.mdoc) })`);
    } catch {
      s = null; // between documents
    }
    if (s && (s.model || s.state === 'error' || s.state === 'usage')) return s;
    if (Date.now() - t > 15000) throw new Error('no outcome: ' + JSON.stringify(s));
    await new Promise((r) => setTimeout(r, 50));
  }
}

const loaderAt = (query) => `${MAIN}/netatlas-open.html${query}`;

test('?model= opens the file in NetAtlas view only; mode=edit editable, view=logical the Logical view', { skip, timeout: 120000 }, async () => {
  const page = await openPage(loaderAt('?model=lab.yaml'), { observe: true, loopback: true });
  try {
    const s = await outcome(page);
    assert.equal(s.model, true, 'the model opened');
    assert.equal(s.path, '/netatlas.html');
    await page.settle();
    const r = await page.eval(`({ text: netatlas.exportText(), viewOnly: netatlas.isViewOnly(), pill: !document.querySelector('#view-pill').hidden, view: netatlas.session.state.view, hash: location.hash })`);
    assert.equal(r.text, LAB);
    assert.equal(r.viewOnly, true);
    assert.equal(r.pill, true, 'the View only marker is shown');
    assert.equal(r.view, 'physical');
    assert.match(r.hash, /^#model=m1\.[A-Za-z0-9_-]+&mode=view$/);
    // the loader is not in the tab's history: Back leads to the page before it
    const h = await page.cmd('Page.getNavigationHistory');
    assert.ok(h.entries.length >= 1);
    assert.deepEqual(h.entries.filter((e) => e.url.includes('netatlas-open.html')), [], JSON.stringify(h.entries.map((e) => e.url)));
    // netatlas.html loaded nothing: the only requests are the loader, the model and the page itself
    const urls = page.requests.map((q) => q.url.replace(/#.*/, '')).filter((u) => !u.startsWith('data:') && !u.startsWith('blob:'));
    assert.deepEqual(Array.from(new Set(urls)).sort(), [`${MAIN}/lab.yaml`, `${MAIN}/netatlas-open.html?model=lab.yaml`, `${MAIN}/netatlas.html`].sort());
  } finally {
    await page.close();
  }
  const p2 = await openPage(loaderAt('?model=sub/house.yaml&mode=edit&view=logical'), { loopback: true });
  try {
    const s = await outcome(p2);
    assert.equal(s.model, true);
    const r = await p2.eval(`({ text: netatlas.exportText(), viewOnly: netatlas.isViewOnly(), pill: !document.querySelector('#view-pill').hidden, view: netatlas.session.state.view })`);
    assert.equal(r.text, example('private-house.yaml'));
    assert.equal(r.viewOnly, false);
    assert.equal(r.pill, false);
    assert.equal(r.view, 'logical');
  } finally {
    await p2.close();
  }
  // the loader in another folder, app named from the server root
  const p3 = await openPage(`${MAIN}/tools/netatlas-open.html?model=/lab.yaml&app=/netatlas.html`, { loopback: true });
  try {
    assert.equal((await outcome(p3)).model, true);
    assert.equal(await p3.eval('netatlas.exportText()'), LAB);
  } finally {
    await p3.close();
  }
});

test('the same loader address shows the file as it is now on the server', { skip, timeout: 120000 }, async () => {
  for (const title of ['First', 'Second, after an edit on the server']) {
    files.set('/live.yaml', `netatlas: 1\ntitle: ${JSON.stringify(title)}\n`);
    const page = await openPage(loaderAt('?model=live.yaml'), { loopback: true });
    try {
      assert.equal((await outcome(page)).model, true, title);
      assert.equal(await page.eval('netatlas.exportText()'), `netatlas: 1\ntitle: ${JSON.stringify(title)}\n`);
    } finally {
      await page.close();
    }
  }
});

test('errors are shown as text on the loader, and nothing is opened', { skip, timeout: 240000 }, async () => {
  const cases = [
    ['?model=missing.yaml', /the server answered 404/],
    ['?model=' + encodeURIComponent(`${OTHER}/lab.yaml`), /^The model address is not on this server \(http:\/\/127\.0\.0\.1:\d+\)/],
    ['?model=lab.yaml&app=' + encodeURIComponent('https://example.org/netatlas.html'), /^The app address is not on this server/],
    ['?model=lab.yaml&app=' + encodeURIComponent('javascript:document.title="pwned"'), /^The app address is not on this server/],
    ['?model=lab.yaml&app=' + encodeURIComponent(`//127.0.0.1:${OTHER.split(':')[2]}/netatlas.html`), /^The app address is not on this server/],
    ['?model=' + encodeURIComponent(`http://user:s3cr3t@127.0.0.1:${MAIN.split(':')[2]}/lab.yaml`), /^The model address holds a user name or password/],
    ['?model=huge.yaml', /larger than 2 MiB/],
    ['?model=bad-utf8.yaml', /is not UTF-8 text/],
    ['?model=empty.yaml', /is empty/],
    ['?model=moved.yaml', /answered with a redirect/],
    ['?model=lab.yaml&mode=edits', /^mode must be "view" or "edit"\.$/],
    ['?model=lab.yaml&view=3d', /view must be "physical" or "logical"/],
    ['', /Name the YAML file/],
  ];
  for (const [q, re] of cases) {
    const page = await openPage(loaderAt(q), { loopback: true });
    try {
      const s = await outcome(page);
      assert.equal(s.path, '/netatlas-open.html', `${q}: no redirect`);
      assert.equal(s.model, false, q);
      const r = await page.eval(`({ error: document.querySelector('#error').textContent, usage: document.querySelector('#usage').textContent, html: document.querySelector('main').innerHTML, title: document.title, hash: location.hash })`);
      assert.match(r.error + r.usage, re, q);
      assert.equal(r.hash, '', q);
      assert.notEqual(r.title, 'pwned', q);
      assert.ok(!/<(?!\/?(?:h1|p|pre|noscript)\b)/.test(r.html), `${q}: text only, no markup from the address`);
    } finally {
      await page.close();
    }
  }
  // the loader stopped reading the huge file past 2 MiB (it cancels the stream): the server did not send all 100 MiB (socket buffers take a few MiB)
  assert.ok(seen.includes('/huge.yaml'));
  await new Promise((r) => setTimeout(r, 300));
  assert.ok(hugeSent >= 0 && hugeSent < 400, `chunks sent: ${hugeSent}`);
});

test('no message repeats a parameter as written: no markup, no lines of a link\'s own text on the page', { skip, timeout: 60000 }, async () => {
  const evil = '<img src=x onerror="document.title=\'pwned\'">';
  const spoof = 'x".\n\nSession expired. Sign in again at https://evil.example/login';
  for (const q of ['?model=lab.yaml&mode=' + encodeURIComponent(evil), '?model=lab.yaml&mode=' + encodeURIComponent(spoof), '?model=lab.yaml&view=' + encodeURIComponent(spoof), '?model=' + encodeURIComponent('https://evil.example/' + spoof)]) {
    const page = await openPage(loaderAt(q), { loopback: true });
    try {
      assert.equal((await outcome(page)).state, 'error', q);
      const r = await page.eval(`({ imgs: document.querySelectorAll('img').length, title: document.title, text: document.querySelector('main').textContent })`);
      assert.equal(r.imgs, 0, q);
      assert.notEqual(r.title, 'pwned', q);
      assert.doesNotMatch(r.text, /img src|Session expired|evil\.example/, q);
    } finally {
      await page.close();
    }
  }
  // the page sends no Referer (the loader's address may hold a token): the model's request comes without one
  referers.length = 0;
  const page = await openPage(loaderAt('?model=lab.yaml&token=s3cr3t'), { loopback: true });
  try {
    assert.equal((await outcome(page)).model, true);
    assert.deepEqual(referers.filter((x) => x.path === '/lab.yaml').map((x) => x.referer), [undefined]);
  } finally {
    await page.close();
  }
});
