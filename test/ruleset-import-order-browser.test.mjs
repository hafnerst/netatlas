// "Use the row order of the file" in the import review (headless Chrome; skipped without one): off by default, its
// effect shown before anything is taken, taken with the ticked rows as one step of the draft and one undo of the model.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { pathToFileURL } from 'node:url';
import { root, load, jsLiteral } from './helpers.mjs';
import { findBrowser } from '../scripts/browser-selftest.mjs';
import { openPage } from '../scripts/cdp.mjs';

const url = pathToFileURL(join(root, 'build', 'netatlas-test.html')).href;
const skip = findBrowser() ? false : 'no Chromium-based browser found (set NETATLAS_BROWSER)';
const S = load('model/ruleset-sheets.js');
const C = load('model/rules-csv.js');

async function waitFor(page, expr, what, ms = 10000) {
  const t = Date.now();
  for (;;) {
    if (await page.eval(expr)) return;
    if (Date.now() - t > ms) throw new Error('timed out waiting for ' + what);
    await new Promise((r) => setTimeout(r, 50));
  }
}

test('import with the file’s row order: unticked nothing moves; ticked, the effect is shown and one undo restores', { skip, timeout: 180000 }, async () => {
  const dir = mkdtempSync(join(tmpdir(), 'netatlas-order-'));
  const page = await openPage(url, { width: 1440, height: 900 });
  try {
    await page.eval(`localStorage.clear(), sessionStorage.clear(), netatlas.loadExampleNamed('edge-router.yaml'), true`);
    await page.settle(200);
    const rows = () => page.eval(`netatlas.mdoc.rowsAt(['devices', netatlas.session.model.devices.findIndex((d) => d.id === 'edge1'), 'communication_matrix']).map((r) => Object.fromEntries(r))`);
    const current = await rows();
    assert.ok(current.length >= 5, 'the example opened');
    const before = await page.eval('netatlas.exportText()');
    // the last rule moved to the top
    const table = S.rulesetTable({ kind: 'communication_matrix', device: 'edge1', rows: current });
    const file = join(dir, 'order.csv');
    writeFileSync(file, C.csvFile(table.header, [table.rows[table.rows.length - 1]].concat(table.rows.slice(0, -1))));
    const closeEditor = async () => {
      for (let i = 0; i < 3 && (await page.eval(`!!document.querySelector('#modal[open]')`)); i++) {
        await page.eval(`document.querySelector('#modal [data-rs="cancel"]').click(), true`);
        await page.settle(40);
      }
      await waitFor(page, `!document.querySelector('#modal[open]')`, 'the editor closed');
    };
    const open = async (path) => {
      await page.eval(`void netatlas.openRulesetEditor(${jsLiteral('communication_matrix')}, 'edge1'), true`);
      await waitFor(page, `!!document.querySelector('#modal[open] .rs-grid')`, 'the editor');
      await page.eval(`document.querySelector('#modal [data-rs="import"]').click(), true`);
      await waitFor(page, `!!document.querySelector('#modal .rs-exchange')`, 'the import panel');
      const { root: doc } = await page.cmd('DOM.getDocument', { depth: -1, pierce: true });
      const { nodeId } = await page.cmd('DOM.querySelector', { nodeId: doc.nodeId, selector: '#modal input[data-act="rs-import-file"]' });
      await page.cmd('DOM.setFileInputFiles', { nodeId, files: [path] });
      await waitFor(page, `!!document.querySelector('#modal .rs-review-box')`, 'the review');
    };
    // the first rule moved to the end turns pairs over: a warning with its icon
    const turning = join(dir, 'turn.csv');
    writeFileSync(turning, C.csvFile(table.header, [...table.rows].reverse()));
    await open(turning);
    const warn = await page.eval(`(() => { const w = document.querySelector('#modal .rs-rv-turned'); return w ? { icon: !!w.querySelector('.icon-svg'), warn: w.classList.contains('rs-problem-warn'), pairs: w.querySelectorAll('li').length, shown: w.checkVisibility() } : null; })()`);
    assert.ok(warn && warn.icon && warn.warn && warn.shown && warn.pairs > 0, JSON.stringify(warn));
    await closeEditor();
    await open(file);
    const state = () => page.eval(`({ checked: document.querySelector('#modal [data-act="rs-import-order"]').checked, text: document.getElementById('rs-rv-order-effect').textContent, go: !document.querySelector('#modal [data-act="rs-review-apply"]').disabled, shown: document.getElementById('rs-rv-order-effect').checkVisibility() })`);
    const off = await state();
    assert.deepEqual([off.checked, off.go, off.shown], [false, false, true], JSON.stringify(off));
    const last = current[current.length - 1].id;
    assert.match(off.text, new RegExp(`If ticked: 1 rule moves \\(${last}\\)`));
    await page.click('#modal [data-act="rs-import-order"]');
    const on = await state();
    assert.deepEqual([on.checked, on.go], [true, true], JSON.stringify(on));
    assert.match(on.text, /The first matching rule/);
    // this order turns no pair over, so there is no warning
    assert.equal(await page.eval(`!!document.querySelector('#modal .rs-rv-turned')`), false);
    if (process.env.SHOT) writeFileSync(process.env.SHOT, Buffer.from((await page.cmd('Page.captureScreenshot', {})).data, 'base64'));
    await page.click('#modal [data-act="rs-review-apply"]');
    assert.equal(await page.eval('netatlas.exportText()'), before, 'only the draft changed');
    await page.eval(`document.querySelector('#modal [data-rs="apply"]').click(), true`);
    await waitFor(page, `!document.querySelector('#modal[open]')`, 'the editor closed after Apply');
    assert.deepEqual((await rows()).map((r) => r.id), [last].concat(current.slice(0, -1).map((r) => r.id)));
    await page.eval('netatlas.undo(), true');
    await page.settle(50);
    assert.equal(await page.eval('netatlas.exportText()'), before, 'one Undo: the YAML is byte-identical');
  } finally {
    await page.close();
    rmSync(dir, { recursive: true, force: true });
  }
});
