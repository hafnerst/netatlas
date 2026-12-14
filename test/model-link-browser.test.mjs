// A model in a link (headless Chrome/Edge/Chromium through the DevTools protocol; skipped without one):
//   - "#model=" opens a public example with its view, through the normal load (no file handle, no simulation);
//   - a hostile model text in a link is shown as text and validated like a file;
//   - a broken link opens nothing, says why, and leaves the start screen usable;
//   - File → Copy link to this model: the clipboard's text, or the dialog's text where the clipboard is
//     refused, is a link that opens the same model (unsaved edits included); disabled without a model.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { root, load, example } from './helpers.mjs';
import { findBrowser } from '../scripts/browser-selftest.mjs';
import { openPage } from '../scripts/cdp.mjs';

const L = load('model/model-link.js');
const base = pathToFileURL(join(root, 'build', 'netatlas-test.html')).href;
const skip = findBrowser() ? false : 'no Chromium-based browser found (set NETATLAS_BROWSER)';
const linkOf = async (text, extra = '') => `${base}#model=${(await L.encodeModelLink(text)).param}${extra}`;
const waitModel = (page) => page.eval(`new Promise((ok) => { const t = Date.now(); const f = () => (netatlas.mdoc || Date.now() - t > 8000 ? ok(!!netatlas.mdoc) : setTimeout(f, 50)); f(); })`);

test('a "#model=" link opens a public example in the chosen view, with no file and nothing running', { skip, timeout: 120000 }, async () => {
  const text = example('private-house.yaml');
  const page = await openPage(await linkOf(text, '&view=logical'));
  try {
    assert.ok(await waitModel(page), 'the model opened');
    await page.settle();
    const s = await page.eval(`({ name: netatlas.mdoc.fileName, text: netatlas.exportText(), view: netatlas.session.state.view, linked: !!netatlas.linkedFileName, state: netatlas.fileState().kind, saveDisabled: document.querySelector('#btn-save').disabled, saveAsDisabled: document.querySelector('#btn-save-as').disabled, copyDisabled: document.querySelector('#btn-copy-link').disabled, sim: document.body.getAttribute('data-sim') })`);
    assert.equal(s.name, 'linked-model.yaml');
    assert.equal(s.text, text);
    assert.equal(s.view, 'logical');
    assert.equal(s.linked, false);
    assert.equal(s.state, 'unlinked');
    assert.equal(s.saveDisabled, true, 'Save asks where to write: Save as is the way');
    assert.equal(s.saveAsDisabled, false);
    assert.equal(s.copyDisabled, false);
    assert.ok(!s.sim, 'no simulation started');
  } finally {
    await page.close();
  }
  // without view=, the default view
  const p2 = await openPage(await linkOf(text));
  try {
    assert.ok(await waitModel(p2));
    assert.equal(await p2.eval(`netatlas.session.state.view`), 'physical');
  } finally {
    await p2.close();
  }
});

test('a hostile model text in a link is shown as text and validated like a file', { skip, timeout: 120000 }, async () => {
  const evil = '<img src=x onerror="window.__pwned=1"><script>window.__pwned=2</script>';
  const text = `netatlas: 1\ntitle: ${JSON.stringify(evil)}\ndevices:\n  - id: r1\n    label: ${JSON.stringify(evil)}\n    type: router\n    description: ${JSON.stringify(evil)}\n  - id: r2\n    type: nonsense\nlinks:\n  - {id: l1, a: r1, b: ghost}\n`;
  const page = await openPage(await linkOf(text));
  try {
    assert.ok(await waitModel(page), 'it opened like a file with problems');
    await page.settle(200);
    const s = await page.eval(`({ pwned: window.__pwned === undefined, imgs: document.querySelectorAll('img[src="x"]').length, scripts: [...document.scripts].filter((x) => /__pwned/.test(x.textContent)).length, errors: netatlas.mdoc.errors.length, shown: document.body.textContent.includes('<img src=x') })`);
    assert.equal(s.pwned, true);
    assert.equal(s.imgs, 0);
    assert.equal(s.scripts, 0);
    assert.ok(s.errors > 0, 'validated: the unknown type and the unknown device are reported');
    assert.equal(s.shown, true, 'the text is on the page as text');
  } finally {
    await page.close();
  }
});

test('a broken or too large link opens nothing, says why, and the start screen stays usable', { skip, timeout: 120000 }, async () => {
  const bad = ['m1.not-a-deflate-stream', 'm1.ab+/', 'm9.AAAA', 'plain', 'm1.'];
  for (const p of bad) {
    const page = await openPage(`${base}#model=${p}`);
    try {
      await page.settle(300);
      const s = await page.eval(`({ model: !!netatlas.mdoc, body: document.body.getAttribute('data-state'), text: document.querySelector('#errors').textContent, open: !document.querySelector('#open').disabled })`);
      assert.equal(s.model, false, p);
      assert.match(s.text, /Could not open the linked model/, p);
      assert.match(s.text, /nothing was opened/i, p);
      assert.ok(s.open, p);
      // the page still works: a new model opens
      await page.eval(`netatlas.runCommand('file.new')`);
      await page.settle(300);
      assert.equal(await page.eval(`!!netatlas.mdoc`), true, p);
    } finally {
      await page.close();
    }
  }
  // a link whose model is invalid YAML shows the usual problem list
  const page = await openPage(await linkOf('netatlas: 1\ndevices: [unclosed\n'));
  try {
    await page.settle(300);
    assert.equal(await page.eval(`!!netatlas.mdoc`), false);
    assert.match(await page.eval(`document.querySelector('#errors').textContent`), /Could not open/);
  } finally {
    await page.close();
  }
});

test('a decompression bomb of the largest link stops at the output cap in the browser too, without inflating it all', { skip, timeout: 120000 }, async () => {
  // ~750 KB of deflate that inflates to ~750 MiB: Node's stream stops early anyway, a browser's only when the input is fed in slices
  const { deflateRawSync } = await import('node:zlib');
  const bomb = deflateRawSync(Buffer.alloc(740 * 1024 * 1024, 0x61), { level: 9 });
  const param = L.MODEL_LINK_PREFIX + bomb.toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  assert.ok(param.length <= L.MODEL_LINK_MAX_PARAM, `the bomb fits a link (${param.length} characters)`);
  const page = await openPage(base);
  try {
    await page.settle();
    // count the compressed bytes handed to the inflate: a browser inflates every written chunk to its end
    const r = JSON.parse(await page.eval(`(async () => {
      const write = WritableStreamDefaultWriter.prototype.write;
      let fed = 0;
      WritableStreamDefaultWriter.prototype.write = function (c) { fed += c && c.byteLength ? c.byteLength : 0; return write.call(this, c); };
      try {
        const r = await netatlas.openModelLink(${JSON.stringify(param)});
        return JSON.stringify({ fed, ok: r.ok, errors: r.errors.map((e) => e.message), model: !!netatlas.mdoc });
      } finally { WritableStreamDefaultWriter.prototype.write = write; }
    })()`));
    assert.equal(r.ok, false);
    assert.equal(r.model, false, 'nothing opened');
    assert.match(r.errors.join(' '), /larger than 2 MiB/);
    // written whole, the ~750 KB would be inflated to ~750 MiB before the cap is seen; in slices, a few KB reach it
    assert.ok(r.fed > 0 && r.fed < 64 * 1024, `the inflate got ${r.fed} of ${bomb.length} compressed bytes before it was stopped`);
  } finally {
    await page.close();
  }
});

test('File → Copy link to this model: clipboard or dialog text is a link that opens the same model', { skip, timeout: 180000 }, async () => {
  const page = await openPage(base);
  let clip = '';
  let edited = '';
  try {
    assert.equal(await page.eval(`document.querySelector('#btn-copy-link').disabled`), true, 'disabled without a model');
    assert.match(await page.eval(`document.querySelector('#btn-copy-link').title`), /Open or create a model first/);
    assert.equal(await page.eval(`netatlas.runCommand('file.copylink')`), false);
    await page.eval(`localStorage.clear(), netatlas.loadExampleNamed('private-house.yaml'), netatlas.setView('logical'), true`);
    await page.settle();
    // an unsaved edit travels with the link
    edited = await page.eval(`(() => { netatlas.mdoc.setText(['title'], 'Edited in the page'); return netatlas.exportText(); })()`);
    assert.match(edited, /title: Edited in the page/);
    assert.equal(await page.eval(`netatlas.mdoc.dirty`), true);
    // 1. a clipboard that works
    await page.eval(`window.__clip = null; Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: (t) => { window.__clip = t; return Promise.resolve(); } } }); true`);
    assert.equal(await page.eval(`netatlas.copyModelLink()`), true);
    clip = await page.eval(`window.__clip`);
    assert.match(clip, /#model=m1\.[A-Za-z0-9_-]+&view=logical$/);
    const toast = await page.eval(`document.querySelector('#toast').textContent`);
    assert.match(toast, new RegExp(`${clip.length.toLocaleString('en-US').replace(',', ',')} characters`));
    assert.match(toast, /comments included/);
    assert.match(toast, /unsaved changes/);
    const param = /#model=([^&]+)/.exec(clip)[1];
    assert.deepEqual(await L.decodeModelLink(param), { text: edited });
    // 2. a clipboard that refuses: the dialog holds the same link, selected
    await page.eval(`Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: () => Promise.reject(new Error('refused')) } }); window.__done = netatlas.copyModelLink(); true`);
    await page.settle(200);
    const d = await page.eval(`(() => { const t = document.querySelector('dialog textarea.dl-link, .dialog textarea.dl-link, textarea.dl-link'); return t ? { value: t.value, selected: t.selectionStart === 0 && t.selectionEnd === t.value.length, focused: document.activeElement === t } : null; })()`);
    assert.ok(d, 'the dialog shows the link');
    assert.equal(d.value, clip);
    assert.ok(d.selected && d.focused, 'selected and focused, ready for Ctrl+C');
    await page.eval(`document.querySelector('textarea.dl-link').closest('[role=dialog], dialog, .dialog').querySelector('button.primary').click(), window.__done`);
  } finally {
    await page.close();
  }

  // the copied link opens the edited model, in the same view
  const again = await openPage(clip);
  try {
    assert.ok(await waitModel(again));
    assert.equal(await again.eval(`netatlas.exportText()`), edited);
    assert.equal(await again.eval(`netatlas.session.state.view`), 'logical');
  } finally {
    await again.close();
  }
});
