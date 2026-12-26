// (A model file holds at most 2 MiB and 250,000 YAML nodes, so the rules are short: an address pair, a port, the protocol and a note.)
// The ruleset editor with 10,000 rules (headless Chrome; skipped without one): only the visible rows are in the DOM, the editor
// opens and scrolls within a budget, the search and a sort work over every row, and the count says "120 of 10,003 rules".
// (DECISIONS-RS-UX D9.) The budgets are wall-clock milliseconds measured in the page.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { root, jsLiteral } from './helpers.mjs';
import { findBrowser } from '../scripts/browser-selftest.mjs';
import { openPage } from '../scripts/cdp.mjs';

const url = pathToFileURL(join(root, 'build', 'netatlas-test.html')).href;
const skip = findBrowser() ? false : 'no Chromium-based browser found (set NETATLAS_BROWSER)';
const N = 10000;
const OPEN_BUDGET_MS = 6000;
const SCROLL_BUDGET_MS = 6500; // a far jump redraws the whole window (about 35 rows of 21 cells): well under 65 ms each, frame included, on a loaded 2-CPU machine
const STEP_BUDGET_MS = 4500;

function bigModel() {
  const text = readFileSync(join(root, 'examples', 'edge-router.yaml'), 'utf8');
  const at = text.indexOf('    communication_matrix:\n');
  assert.ok(at > 0, 'edge1 has a matrix');
  const head = at + '    communication_matrix:\n'.length;
  let rows = '';
  for (let i = 0; i < N; i++) {
    rows += `      - {id: cm-${1000 + i}, s-ip: 10.${(i >> 8) & 255}.${i & 255}.0/24, d-ip: 10.200.0.${(i % 250) + 1}/32, d-port: ${1000 + (i % 5000)}, p-type: TCP, dir: UNI, action: ACCEPT, description: rule ${i}}\n`;
  }
  return text.slice(0, head) + rows + text.slice(head);
}

test('10,000 rules: a window of rows in the DOM, opens and scrolls within the budget, search and sort cover every row', { skip, timeout: 240000 }, async () => {
  const page = await openPage(url, { width: 1440, height: 900 });
  try {
    await page.eval(`localStorage.clear(), sessionStorage.clear(), true`);
    const out = await page.eval(`(() => { const r = netatlas.loadText(${jsLiteral(bigModel())}, 'big.yaml'); return typeof r === 'string' ? r : JSON.stringify(r).slice(0, 200); })()`);
    assert.ok(out, 'the model loaded: ' + out);
    const t = await page.eval(`(async () => { const t0 = performance.now(); void netatlas.openRulesetEditor('communication_matrix', 'edge1'); for (let k = 0; k < 400 && !document.querySelector('#modal[open] .rs-grid .rs-row'); k++) await new Promise((r) => setTimeout(r, 20)); return document.querySelector('#modal[open] .rs-grid .rs-row') ? performance.now() - t0 : -1; })()`);
    assert.ok(t >= 0, 'the editor opened');
    assert.ok(t < OPEN_BUDGET_MS, `the editor opened in ${Math.round(t)} ms (budget ${OPEN_BUDGET_MS})`);
    const info = await page.eval(`({ rows: document.querySelectorAll('#modal .rs-grid .rs-row').length, count: document.querySelector('#modal .rs-grid').getAttribute('aria-rowcount'), counts: document.querySelector('#modal .rs-counts').textContent })`);
    assert.ok(info.rows < 120, `${info.rows} rows in the DOM`);
    assert.ok(Number(info.count) > N, `aria-rowcount ${info.count}`);
    assert.match(info.counts, /^10,\d{3} rules$/);
    // scroll: 100 jumps over the whole table, each draws the window
    const s = await page.eval(`(async () => { const sc = document.querySelector('#modal .rs-scroll'); const t0 = performance.now(); for (let i = 0; i < 100; i++) { sc.scrollTop = (i * 9973) % (sc.scrollHeight - sc.clientHeight); sc.dispatchEvent(new Event('scroll')); await new Promise((r) => requestAnimationFrame(r)); } return { ms: performance.now() - t0, rows: document.querySelectorAll('#modal .rs-grid .rs-row').length }; })()`);
    // and the way a person scrolls: 200 steps of a few rows, each keeping most of the window
    const w = await page.eval(`(async () => { const sc = document.querySelector('#modal .rs-scroll'); sc.scrollTop = 0; await new Promise((r) => requestAnimationFrame(r)); const t0 = performance.now(); for (let i = 0; i < 200; i++) { sc.scrollTop += 28 * 4; sc.dispatchEvent(new Event('scroll')); await new Promise((r) => requestAnimationFrame(r)); } return performance.now() - t0; })()`);
    assert.ok(w < STEP_BUDGET_MS, `200 scroll steps took ${Math.round(w)} ms (budget ${STEP_BUDGET_MS})`);
    assert.ok(s.ms < SCROLL_BUDGET_MS, `100 scroll jumps took ${Math.round(s.ms)} ms (budget ${SCROLL_BUDGET_MS})`);
    assert.ok(s.rows < 120, `${s.rows} rows in the DOM after scrolling`);
    // search over all cells: "rule 7777" finds exactly one row; the count says so
    await page.eval(`(() => { const i = document.querySelector('#modal .rs-search'); i.value = 'rule 7777'; i.dispatchEvent(new Event('input', { bubbles: true })); return true; })()`);
    await page.settle(100);
    assert.match(await page.eval(`document.querySelector('#modal .rs-counts').textContent`), /^1 of 10,\d{3} rules$/);
    // sort by d-port: a view over every row
    await page.eval(`(() => { const i = document.querySelector('#modal .rs-search'); i.value = ''; i.dispatchEvent(new Event('input', { bubbles: true })); document.querySelector('#modal .rs-hcell[data-h="d-port"] .rs-hbtn').click(); return true; })()`);
    await page.settle(100);
    assert.equal(await page.eval(`document.querySelector('#modal .rs-hcell[data-h="d-port"]').getAttribute('aria-sort')`), 'ascending');
  } finally {
    await page.close();
  }
});
