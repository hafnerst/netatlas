// Safe editing in the page: the Delete key on the diagram, a device deleted with its cables, an id that is
// taken, a file that can't be drawn, what a file held when it opened.
import test from 'node:test';
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { root, jsLiteral } from './helpers.mjs';
import { findBrowser } from '../scripts/browser-selftest.mjs';
import { openPage } from '../scripts/cdp.mjs';

const skip = findBrowser() ? false : 'no Chrome, Edge or Chromium found';
const PAGE = 'file://' + join(root, 'dist', 'netatlas.html');

/** Poll the page until an expression holds. */
async function waitFor(page, expr) {
  for (let i = 0; i < 100; i++) {
    if (await page.eval(`!!(${expr})`)) return;
    await page.settle(50);
  }
  assert.fail(`never true: ${expr}`);
}

const MODEL = `netatlas: 1
devices:
  - {id: a, type: router, interfaces: [e0, e1]}
  - {id: b, type: endpoint, interfaces: [e0]}
links:
  - {id: l1, a: "a:e0", b: "b:e0"}
`;

test('Delete on the diagram, a device with its cables, a taken id, the counts on open', { skip, timeout: 180000 }, async () => {
  const page = await openPage(PAGE);
  try {
    await page.eval(`netatlas.loadText(${jsLiteral(MODEL)}, 'two.yaml', 'file')`);
    await waitFor(page, `document.querySelector('#toast').textContent.includes('2 devices, 1 cable')`);
    // a cable has no Duplicate
    await page.eval(`netatlas.select('link:l1')`);
    assert.equal(await page.eval(`!!document.querySelector('#side-body [data-act="dup-entity"]')`), false);
    // a taken id stays in the field, marked, and nothing is rewritten
    await page.eval(`netatlas.select('device:a')`);
    const text = await page.eval(`netatlas.mdoc.exportText()`);
    await page.eval(`(() => { const f = document.querySelector('#side-body input[data-t="id"]'); f.value = 'b'; f.dispatchEvent(new Event('change', {bubbles: true})); })()`);
    await waitFor(page, `document.querySelector('#toast').textContent.includes('already used')`);
    assert.deepEqual(await page.eval(`(() => { const f = document.querySelector('#side-body input[data-t="id"]'); return [f.value, f.getAttribute('aria-invalid'), netatlas.mdoc.exportText() === ${jsLiteral(text)}]; })()`), ['b', 'true', true]);
    // Delete on the diagram asks; "with its cable" is the default
    await page.eval(`(() => { netatlas.select('device:a'); document.activeElement && document.activeElement.blur(); })()`);
    await page.key('Delete');
    await waitFor(page, `document.querySelector('#modal[open]')`);
    assert.equal(await page.eval(`document.activeElement.getAttribute('data-value')`), 'delete-together');
    assert.match(await page.eval(`document.querySelector('#modal').textContent`), /Delete with its 1 cable: leaves no errors/);
    await page.click('#modal [data-value="delete-together"]');
    await waitFor(page, `!document.querySelector('#modal[open]')`);
    assert.deepEqual(await page.eval(`[netatlas.mdoc.entities('device').length, netatlas.mdoc.entities('link').length, netatlas.mdoc.errors.length]`), [1, 0, 0]);
    // a model whose split cable has no valid end opens (with its errors), and the editor goes on working
    await page.eval(`netatlas.loadText(${jsLiteral('netatlas: 1\ndevices:\n  - id: a\n    interfaces: [{id: p, stack: opaque}]\ninterconnects:\n  - id: ic\n    topology: point_to_point\n    endpoints: []\n    parts:\n      - {split: y, legs: [{end: "gone:p"}, {end: "lost:p"}]}\n')}, 'split.yaml', 'file')`);
    assert.equal(await page.eval(`netatlas.mdoc.fileName`), 'split.yaml');
    // (and the editor goes on: an edit is made)
    assert.equal(await page.eval(`(() => { netatlas.mdoc.addEntity('device'); return netatlas.mdoc.entities('device').length; })()`), 2);
    // a model that fails while it is opened: the one that was open stays, and the file is reported
    const open = await page.eval(`netatlas.mdoc.exportText()`);
    await page.eval(`(() => { const real = netatlas.openDoc; netatlas.openDoc = function () { netatlas.openDoc = real; throw new Error('boom'); }; netatlas.loadText(${jsLiteral(MODEL)}, 'broken.yaml', 'file'); })()`);
    await waitFor(page, `document.querySelector('#modal[open]')`);
    assert.match(await page.eval(`document.querySelector('#modal').textContent`), /“broken.yaml” was not opened/);
    assert.deepEqual(await page.eval(`[netatlas.mdoc.fileName, netatlas.mdoc.exportText() === ${jsLiteral(open)}]`), ['split.yaml', true]);
  } finally {
    await page.close();
  }
});
