// The model redirecter tools/netatlas-open.html in a browser (headless Chrome/Edge/Chromium through the
// DevTools protocol; skipped without one). A local server on 127.0.0.1 serves dist/netatlas.html, the loader,
// model files and model lists that the test changes; a second server on another port is "another site".
//   - a direct ?model=… opens NetAtlas at once (view only; mode=edit, view=logical), leaving no loader in the history;
//   - without a model, the landing page: the list from models.json in order, the defaults, the preselection from
//     the address; Open model opens the chosen one, Back returns; without a list a path field;
//   - a broken, oversize, redirected, missing or hostile list, and every model that can't be opened (404, another
//     origin, user info, invalid UTF-8, empty, a redirect, a bad value): a notice as text; over 2 MiB streamed:
//     the loader cancels at the cap (its reads counted in the page) and the server sees the connection close early;
//   - no parameter is repeated as written, no Referer is sent; a phone width and both themes.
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
/** /huge.yaml on the server: chunks written (400 is all of it, 100 MiB), and whether the connection closed before the end */
const huge = { sent: 0, closed: false, ended: false };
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
    if (path === '/lists/moved.json') return res.writeHead(302, { location: '/models.json' }).end();
    if (path === '/huge.yaml') {
      // more than 2 MiB, sent in chunks without a length: the loader must stop reading on its own. The next chunk
      // goes out only once the last one was flushed (backpressure), writing stops when the connection closes, and
      // the connection can't be kept for another request or cached (so no browser reads the rest for its own use)
      res.writeHead(200, { 'content-type': 'text/yaml', 'cache-control': 'no-store', connection: 'close' });
      const chunk = Buffer.alloc(256 * 1024, 0x61);
      res.on('close', () => (huge.closed = !huge.ended));
      const more = (err) => {
        if (err || res.destroyed) return;
        if (huge.sent >= 400) {
          huge.ended = true;
          return res.end();
        }
        huge.sent++;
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
  files.set('/tools/models/laba/laba-part1.yaml', LAB);
  files.set('/lists/fine/house.yaml', example('private-house.yaml'));
  files.set('/live.yaml', 'netatlas: 1\ntitle: First\n');
  files.set('/bad-utf8.yaml', Buffer.from([0x6e, 0x65, 0x74, 0x3a, 0x20, 0xc3, 0x28, 0x0a]));
  files.set('/empty.yaml', '');
  files.set('/models.json', JSON.stringify([
    { title: 'Lab bench', model: 'lab.yaml', description: 'The motion test bench' },
    { title: 'House', model: 'sub/house.yaml', group: 'Examples' },
    { title: 'Live', model: 'live.yaml' },
    { title: 'Missing model', model: 'missing.yaml' },
  ]));
  files.set('/lists/broken.json', '[{"title": "A", "model": "lab.yaml"');
  files.set('/lists/huge.json', '[' + ' '.repeat(300 * 1024) + ']');
  files.set('/lists/object.json', '{"entries": []}');
  files.set('/lists/hostile.json', JSON.stringify([
    { title: '<img src=x onerror="document.title=\'pwned\'">\u202Egnp.exe', model: 'lab.yaml', description: '<b>bold</b> line one\n\nline two' },
    { title: 'Up', model: '../lab.yaml' },
    { title: 'Off site', model: `${OTHER}/lab.yaml` },
    { title: 'Script', model: 'javascript:document.title="pwned"' },
    { title: 'Password', model: `http://u:p@127.0.0.1:${main.address().port}/lab.yaml` },
    { model: 'lab.yaml' },
    { title: 'Fine', model: 'fine/house.yaml' },
  ]));
});

after(() => {
  if (main) main.close();
  if (other) other.close();
});

/** Wait for the loader's outcome: NetAtlas with a model open, or the landing page. */
async function outcome(page) {
  const t = Date.now();
  for (;;) {
    let s = null;
    try {
      s = await page.eval(`({ path: location.pathname, state: document.body ? document.body.getAttribute('data-state') : null, busy: document.body ? document.body.getAttribute('data-busy') : null, model: !!(window.netatlas && netatlas.mdoc) })`);
    } catch {
      s = null; // between documents
    }
    if (s && (s.model || (s.state === 'landing' && !s.busy))) return s;
    if (Date.now() - t > 15000) throw new Error('no outcome: ' + JSON.stringify(s));
    await new Promise((r) => setTimeout(r, 50));
  }
}

const loaderAt = (query) => `${MAIN}/netatlas-open.html${query}`;
/** What the landing page shows: its notices, the model field, the selects, the error, the focus. */
const landing = (page) =>
  page.eval(`(() => {
    const sel = document.querySelector('#model-select');
    return {
      title: document.title,
      heading: document.querySelector('h1').textContent.replace(/\\s+/g, ' ').trim(),
      notices: [...document.querySelectorAll('#notice p')].map((p) => p.textContent),
      noticeShown: !document.querySelector('#notice').hidden,
      select: !sel.hidden,
      options: [...sel.options].map((o) => o.text),
      groups: [...sel.querySelectorAll('optgroup')].map((g) => g.label),
      chosen: sel.hidden ? null : sel.options[sel.selectedIndex].text,
      path: document.querySelector('#model-path').hidden ? null : document.querySelector('#model-path').value,
      hint: document.querySelector('#model-hint').textContent,
      list: document.querySelector('#list-path').hidden ? null : document.querySelector('#list-path').textContent,
      view: document.querySelector('#view').value,
      mode: document.querySelector('#mode').value,
      error: document.querySelector('#error').hidden ? '' : document.querySelector('#error').textContent,
      button: !document.querySelector('#open').disabled,
      focus: document.activeElement && document.activeElement.id,
      app: document.querySelector('#app-path').textContent,
      hash: location.hash,
    };
  })()`);
/** A real click on an element that may navigate the page away (page.click waits on the page afterwards). */
async function press(page, sel) {
  const r = await page.rect(sel);
  const x = r.x + r.w / 2;
  const y = r.y + r.h / 2;
  await page.mouse('mouseMoved', x, y);
  await page.mouse('mousePressed', x, y, 'left');
  await page.mouse('mouseReleased', x, y, 'left');
}
/** Choose a list entry by its text and press Open model. */
async function openChosen(page, text) {
  if (text !== null) await page.call((t) => { const s = document.querySelector('#model-select'); s.value = [...s.options].find((o) => o.text === t).value; s.dispatchEvent(new Event('change')); }, text);
  await press(page, '#open');
}

test('a direct ?model= opens the file in NetAtlas view only, with no landing page; mode=edit editable, view=logical the Logical view', { skip, timeout: 120000 }, async () => {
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
    // no list was read, and netatlas.html loaded nothing: the loader, the model and the page itself
    const urls = page.requests.map((q) => q.url.replace(/#.*/, '')).filter((u) => !u.startsWith('data:') && !u.startsWith('blob:'));
    assert.deepEqual(Array.from(new Set(urls)).sort(), [`${MAIN}/lab.yaml`, `${MAIN}/netatlas-open.html?model=lab.yaml`, `${MAIN}/netatlas.html`].sort());
  } finally {
    await page.close();
  }
  const p2 = await openPage(loaderAt('?model=sub/house.yaml&mode=edit&view=logical'), { loopback: true });
  try {
    assert.equal((await outcome(p2)).model, true);
    const r = await p2.eval(`({ text: netatlas.exportText(), viewOnly: netatlas.isViewOnly(), pill: !document.querySelector('#view-pill').hidden, view: netatlas.session.state.view })`);
    assert.equal(r.text, example('private-house.yaml'));
    assert.equal(r.viewOnly, false);
    assert.equal(r.pill, false);
    assert.equal(r.view, 'logical');
  } finally {
    await p2.close();
  }
  // the loader in another folder, a model in a subfolder of it, app named from the server root
  const p3 = await openPage(`${MAIN}/tools/netatlas-open.html?model=models/laba/laba-part1.yaml&view=logical&app=/netatlas.html`, { loopback: true });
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

test('the landing page: the list in order, the defaults, the preselection from the address; Open model opens it and Back returns', { skip, timeout: 180000 }, async () => {
  const page = await openPage(loaderAt(''), { loopback: true });
  try {
    assert.equal((await outcome(page)).state, 'landing');
    const s = await landing(page);
    assert.equal(s.title, 'NetAtlas · Model redirecter');
    assert.equal(s.heading, 'NetAtlas · Model redirecter');
    assert.deepEqual(s.notices, []);
    assert.equal(s.noticeShown, false);
    assert.deepEqual(s.options, ['Lab bench', 'House', 'Live', 'Missing model']);
    assert.deepEqual(s.groups, ['Examples']);
    assert.equal(s.chosen, 'Lab bench');
    assert.match(s.hint, /^The motion test bench · \/lab\.yaml$/);
    assert.deepEqual([s.view, s.mode], ['physical', 'view']);
    assert.equal(s.focus, 'model-select', 'the first field has the focus');
    assert.equal(s.list, null, 'the default models.json is not named');
    assert.equal(s.app, '/netatlas.html');
    // choose House, Logical, Edit and open it: NetAtlas with that model, view and mode
    await page.call(() => { document.querySelector('#view').value = 'logical'; document.querySelector('#mode').value = 'edit'; });
    await openChosen(page, 'House');
    assert.equal((await outcome(page)).model, true);
    const r = await page.eval(`({ text: netatlas.exportText(), viewOnly: netatlas.isViewOnly(), view: netatlas.session.state.view })`);
    assert.deepEqual(r, { text: example('private-house.yaml'), viewOnly: false, view: 'logical' });
    // Back returns to the landing page (assign, not replace), usable again
    await page.eval('history.back()');
    // wait for the landing page's address (NetAtlas is still showing until the browser has gone back)
    for (let t = Date.now(); Date.now() - t < 15000; await new Promise((r) => setTimeout(r, 50))) {
      const at = await page.eval('location.pathname').catch(() => '');
      if (at === '/netatlas-open.html') break;
    }
    const b = await outcome(page);
    assert.equal(b.path, '/netatlas-open.html');
    assert.equal(b.state, 'landing');
    assert.equal((await landing(page)).button, true);
  } finally {
    await page.close();
  }
  // ?view=logical&mode=edit: both preselected
  const p2 = await openPage(loaderAt('?view=logical&mode=edit'), { loopback: true });
  try {
    await outcome(p2);
    const s = await landing(p2);
    assert.deepEqual([s.view, s.mode, s.chosen, s.notices], ['logical', 'edit', 'Lab bench', []]);
  } finally {
    await p2.close();
  }
  // a model from the list with a bad mode: the landing page, the model preselected, the notice, View only selected
  const p3 = await openPage(loaderAt('?model=sub/house.yaml&view=logical&mode=' + encodeURIComponent('EDIT"\n\nSession expired')), { loopback: true });
  try {
    assert.equal((await outcome(p3)).state, 'landing');
    const s = await landing(p3);
    assert.deepEqual([s.chosen, s.view, s.mode], ['House', 'logical', 'view']);
    assert.deepEqual(s.notices, ['mode must be "view" or "edit": View only is selected.']);
    // pressing Enter in the form does what Open model does
    await p3.cmd('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13, text: '\r' });
    await p3.cmd('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13 });
    assert.equal((await outcome(p3)).model, true);
    assert.equal(await p3.eval('netatlas.isViewOnly()'), true);
  } finally {
    await p3.close();
  }
});

test('the landing page without a list: a path field that opens a typed path; a broken, oversize or hostile list says so', { skip, timeout: 180000 }, async () => {
  // /tools/ has no models.json (a 404): no notice, the text field
  const page = await openPage(`${MAIN}/tools/netatlas-open.html?app=/netatlas.html`, { loopback: true });
  try {
    assert.equal((await outcome(page)).state, 'landing');
    const s = await landing(page);
    assert.deepEqual([s.select, s.path, s.notices, s.focus], [false, '', [], 'model-path']);
    assert.match(s.hint, /put a models\.json next to this page/);
    // empty: an error in the card; then a typed path opens
    await press(page, '#open');
    assert.match((await landing(page)).error, /Type the path of a model file/);
    // a path above the loader's folder: refused in the card, nothing fetched; then a path in a subfolder opens
    const before = seen.length;
    await page.call(() => { document.querySelector('#model-path').value = '../lab.yaml'; });
    await press(page, '#open');
    assert.match((await landing(page)).error, /^The model address has a "\." or "\.\." part/);
    assert.deepEqual(seen.slice(before), []);
    await page.call(() => { document.querySelector('#model-path').value = 'models/laba/laba-part1.yaml'; });
    await press(page, '#open');
    assert.equal((await outcome(page)).model, true);
    assert.equal(await page.eval('netatlas.exportText()'), LAB);
  } finally {
    await page.close();
  }
  const lists = [
    ['lists/broken.json', /^The model list is not valid JSON\. Type the path of a model instead\.$/],
    ['lists/huge.json', /^The model list http:\/\/127\.0\.0\.1:\d+\/lists\/huge\.json is larger than 256 KiB and was not read\./],
    ['lists/moved.json', /could not be read \(no answer, or a redirect\)/],
    ['lists/none.json', /^The model list http:\/\/127\.0\.0\.1:\d+\/lists\/none\.json was not found\./],
    ['lists/object.json', /neither a JSON array nor an object/],
  ];
  for (const [list, re] of lists) {
    const p = await openPage(loaderAt('?list=' + encodeURIComponent(list)), { loopback: true });
    try {
      assert.equal((await outcome(p)).state, 'landing', list);
      const s = await landing(p);
      assert.equal(s.notices.length, 1, list + ' ' + JSON.stringify(s.notices));
      assert.match(s.notices[0], re, list);
      assert.equal(s.select, false, list);
      assert.equal(s.path, '', list);
    } finally {
      await p.close();
    }
  }
  // hostile entries: left out and counted; markup and controls shown as text
  const p = await openPage(loaderAt('?list=lists/hostile.json'), { loopback: true });
  try {
    await outcome(p);
    const s = await landing(p);
    assert.deepEqual(s.options, ['<img src=x onerror="document.title=\'pwned\'">\uFFFDgnp.exe', 'Fine']);
    assert.deepEqual(s.notices, ['5 entries of the model list were left out (no title or model, or a model outside the loader\'s folder).']);
    assert.match(s.hint, /^<b>bold<\/b> line one line two · \/lists\/lab\.yaml$/);
    // a list chosen by the link is named on the card (it-security B I1)
    assert.equal(s.list, 'List: /lists/hostile.json');
    const r = await p.eval(`({ imgs: document.querySelectorAll('img, b, script:not(#netatlas-open)').length, title: document.title })`);
    assert.deepEqual(r, { imgs: 0, title: 'NetAtlas · Model redirecter' });
  } finally {
    await p.close();
  }
});

test('a model above the loader\'s folder is refused before any request; a model in a subfolder opens', { skip, timeout: 120000 }, async () => {
  for (const [at, raw] of [['/tools/netatlas-open.html', '../lab.yaml'], ['/tools/netatlas-open.html', '/lab.yaml'], ['/netatlas-open.html', 'sub/../lab.yaml'], ['/netatlas-open.html', 'sub/%2e%2e/lab.yaml'], ['/netatlas-open.html', 'sub%2f..%2flab.yaml']]) {
    const before = seen.length;
    const page = await openPage(`${MAIN}${at}?model=${encodeURIComponent(raw)}&app=/netatlas.html`, { loopback: true });
    try {
      const s = await outcome(page);
      assert.equal(s.path, at, raw);
      const r = await landing(page);
      assert.equal(r.notices.length, 1, raw + ' ' + JSON.stringify(r.notices));
      assert.match(r.notices[0], /^The model address (has a "\." or "\.\." part|starts with "\/"|holds an encoded)/, raw);
      assert.doesNotMatch(r.notices[0].replace('like models/lab.yaml', ''), /lab\.yaml|sub\/|%2e|%2f/, raw); // the value is not repeated (the message names "%2F" in upper case)
      // the server saw the loader and the default list, never the model
      const folder = at.slice(0, at.lastIndexOf('/') + 1);
      assert.deepEqual(seen.slice(before), [at, folder + 'models.json'], raw);
    } finally {
      await page.close();
    }
  }
  const page = await openPage(`${MAIN}/tools/netatlas-open.html?model=models/laba/laba-part1.yaml&app=/netatlas.html`, { loopback: true });
  try {
    assert.equal((await outcome(page)).model, true);
    assert.equal(await page.eval('netatlas.exportText()'), LAB);
  } finally {
    await page.close();
  }
});

test('a model that can\'t be opened: on the direct path the landing page says why, from the form the card says why and stays usable', { skip, timeout: 240000 }, async () => {
  const cases = [
    ['?model=missing.yaml', /the server answered 404/],
    ['?model=' + encodeURIComponent(`${OTHER}/lab.yaml`), /^The model address is not on this server \(http:\/\/127\.0\.0\.1:\d+\)/],
    ['?model=lab.yaml&app=' + encodeURIComponent('https://example.org/netatlas.html'), /^The app address is not on this server/],
    ['?model=lab.yaml&app=' + encodeURIComponent('javascript:document.title="pwned"'), /^The app address is not on this server/],
    ['?model=lab.yaml&app=' + encodeURIComponent(`//127.0.0.1:${OTHER.split(':')[2]}/netatlas.html`), /^The app address is not on this server/],
    ['?model=' + encodeURIComponent(`http://user:s3cr3t@127.0.0.1:${MAIN.split(':')[2]}/lab.yaml`), /^The model address holds a user name or password/],
    ['?model=bad-utf8.yaml', /is not UTF-8 text/],
    ['?model=empty.yaml', /is empty/],
    ['?model=moved.yaml', /answered with a redirect/],
    ['?model=lab.yaml&view=3d', /^view must be "physical" or "logical": Physical is selected\.$/],
  ];
  for (const [q, re] of cases) {
    const page = await openPage(loaderAt(q), { loopback: true });
    try {
      const s = await outcome(page);
      assert.equal(s.path, '/netatlas-open.html', `${q}: no redirect`);
      assert.equal(s.model, false, q);
      const r = await landing(page);
      assert.ok(r.notices.some((n) => re.test(n)), `${q}: ${JSON.stringify(r.notices)}`);
      assert.equal(r.hash, '', q);
      assert.notEqual(r.title, 'pwned', q);
      assert.equal(r.app, '/netatlas.html', q);
      for (const n of r.notices) assert.doesNotMatch(n, /s3cr3t|pwned|example\.org/, q);
    } finally {
      await page.close();
    }
  }
  // from the form: a 404 shows in the card, the form stays usable and opens another model
  const page = await openPage(loaderAt(''), { loopback: true });
  try {
    await outcome(page);
    await openChosen(page, 'Missing model');
    await outcome(page);
    const s = await landing(page);
    assert.match(s.error, /^Could not load http:\/\/127\.0\.0\.1:\d+\/missing\.yaml: the server answered 404/);
    assert.equal(s.button, true);
    await openChosen(page, 'Lab bench');
    assert.equal((await outcome(page)).model, true);
  } finally {
    await page.close();
  }
});

test('a model over 2 MiB: the loader reads no further than the first chunk past the cap, cancels, and the transfer stops', { skip, timeout: 120000 }, async () => {
  const page = await openPage('about:blank', { loopback: true });
  try {
    // count what the page's stream readers return and what they held when cancelled (CDP's script is not bound by the CSP)
    await page.cmd('Page.addScriptToEvaluateOnNewDocument', {
      source: `(() => {
        const P = ReadableStreamDefaultReader.prototype, read = P.read, cancel = P.cancel, got = new WeakMap();
        window.__reads = { cancels: [] };
        P.read = function () {
          return read.call(this).then((x) => {
            if (!x.done && x.value) { const g = got.get(this) || { bytes: 0, last: 0 }; g.bytes += x.value.byteLength; g.last = x.value.byteLength; got.set(this, g); }
            return x;
          });
        };
        P.cancel = function (why) { window.__reads.cancels.push(got.get(this) || { bytes: 0, last: 0 }); return cancel.call(this, why); };
      })();`,
    });
    await page.cmd('Page.navigate', { url: loaderAt('?model=huge.yaml') });
    let s;
    for (const t = Date.now(); ; ) {
      try {
        s = await page.eval(`({ path: location.pathname, state: document.body && document.body.getAttribute('data-state'), busy: document.body && document.body.getAttribute('data-busy'), reads: window.__reads })`);
      } catch {
        s = null;
      }
      if (s && s.path === '/netatlas-open.html' && s.state === 'landing' && !s.busy) break;
      if (Date.now() - t > 15000) throw new Error('no landing page: ' + JSON.stringify(s));
      await new Promise((r) => setTimeout(r, 50));
    }
    const r = await landing(page);
    assert.ok(r.notices.some((n) => /larger than 2 MiB/.test(n)), JSON.stringify(r.notices));
    assert.equal(r.hash, '');
    // the loader: one cancelled reader, which had passed 2 MiB only with its last chunk
    const cap = 2 * 1024 * 1024;
    assert.equal(s.reads.cancels.length, 1, JSON.stringify(s.reads));
    const [c] = s.reads.cancels;
    assert.ok(c.bytes > cap && c.bytes - c.last <= cap, JSON.stringify(c));
    // the server: the connection closed long before the end (socket buffers hold a few MiB; 200 chunks are 50 MiB),
    // while the page is still open (the cancel closed it, not the browser's exit)
    for (const t = Date.now(); !huge.closed && Date.now() - t < 10000; ) await new Promise((w) => setTimeout(w, 50));
    assert.ok(huge.closed && !huge.ended && huge.sent < 200, JSON.stringify(huge));
  } finally {
    await page.close();
  }
});

test('no message repeats a parameter as written: no markup, no lines of a link\'s own text on the page; no Referer', { skip, timeout: 60000 }, async () => {
  const evil = '<img src=x onerror="document.title=\'pwned\'">';
  const spoof = 'x".\n\nSession expired. Sign in again at https://evil.example/login';
  for (const q of ['?model=lab.yaml&mode=' + encodeURIComponent(evil), '?model=lab.yaml&mode=' + encodeURIComponent(spoof), '?model=lab.yaml&view=' + encodeURIComponent(spoof), '?model=' + encodeURIComponent('https://evil.example/' + spoof), '?list=' + encodeURIComponent('https://evil.example/' + spoof)]) {
    const page = await openPage(loaderAt(q), { loopback: true });
    try {
      assert.equal((await outcome(page)).state, 'landing', q);
      const r = await page.eval(`({ imgs: document.querySelectorAll('img').length, title: document.title, text: document.querySelector('main').textContent })`);
      assert.equal(r.imgs, 0, q);
      assert.notEqual(r.title, 'pwned', q);
      assert.doesNotMatch(r.text, /img src|Session expired|evil\.example/, q);
    } finally {
      await page.close();
    }
  }
  // the page sends no Referer (the loader's address may hold a token): neither the model's nor the list's request
  referers.length = 0;
  const page = await openPage(loaderAt('?model=lab.yaml&token=s3cr3t'), { loopback: true });
  try {
    assert.equal((await outcome(page)).model, true);
  } finally {
    await page.close();
  }
  const p2 = await openPage(loaderAt('?token=s3cr3t'), { loopback: true });
  try {
    await outcome(p2);
  } finally {
    await p2.close();
  }
  const fetched = referers.filter((x) => x.path === '/lab.yaml' || x.path === '/models.json');
  assert.deepEqual(fetched.map((x) => [x.path, x.referer]), [['/lab.yaml', undefined], ['/models.json', undefined]]);
});

test('the landing page fits a phone and is readable in both themes', { skip, timeout: 60000 }, async () => {
  const page = await openPage(loaderAt(''), { width: 390, height: 844, loopback: true });
  try {
    await outcome(page);
    const r = await page.eval(`(() => { const c = document.querySelector('.card').getBoundingClientRect(); const b = document.querySelector('#open').getBoundingClientRect(); return { scroll: document.documentElement.scrollWidth, inner: window.innerWidth, left: c.left, right: c.right, button: b.right <= window.innerWidth && b.left >= 0 }; })()`);
    assert.ok(r.scroll <= r.inner, `no horizontal scrolling (${r.scroll} > ${r.inner})`);
    assert.ok(r.left >= 0 && r.right <= r.inner, JSON.stringify(r));
    assert.equal(r.button, true);
  } finally {
    await page.close();
  }
  for (const [dark, text, bg] of [[true, 'rgb(227, 230, 234)', 'rgb(32, 37, 44)'], [false, 'rgb(31, 35, 40)', 'rgb(255, 255, 255)']]) {
    const p = await openPage(loaderAt(''), { dark, loopback: true });
    try {
      await outcome(p);
      const c = await p.eval(`({ text: getComputedStyle(document.querySelector('label')).color, bg: getComputedStyle(document.querySelector('.card')).backgroundColor, hint: getComputedStyle(document.querySelector('.hint')).color, opacity: [...document.querySelectorAll('main *')].filter((e) => getComputedStyle(e).opacity !== '1').length })`);
      assert.deepEqual([c.text, c.bg], [text, bg], dark ? 'dark' : 'light');
      assert.notEqual(c.hint, c.bg);
      assert.equal(c.opacity, 0, 'text states use colours, not opacity');
    } finally {
      await p.close();
    }
  }
});
