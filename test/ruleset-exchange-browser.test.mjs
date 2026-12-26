// The ruleset exchange through the editor (headless Chrome/Edge/Chromium through the DevTools protocol; skipped
// without one), over the public example edge-router.yaml (edge1's matrix rows):
//   - Export… → .xlsx and .csv downloads (captured in the page): read back by the importer in Node, every row
//     unchanged against the model, ids and baselines intact; a selection export is marked n/N;
//   - Import… of an edited CSV (a changed port, a new row with a blank id): the plan names both, Import writes ONE
//     undo step, the editor reopens over the new rows, one Undo gives the YAML back byte for byte;
//   - a file with an error (-1 port, a bare address instead of a CIDR) shows the plan with the error and writes nothing;
//   - Import… of an .xlsm with a corrupt VBA project: its rows, and the note that the macros were ignored;
//   - a stale file (the model changed after the export) is a conflict until the user takes the file's version;
//   - view only: Import… refuses, the model unchanged.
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
const IP = load('model/ruleset-import-plan.js');
const C = load('model/rules-csv.js');
const Z = load('model/zip.js');

/** An exported .xlsx as a macro-enabled workbook with a VBA project (stored, its checksum then broken: reading it would fail). */
async function xlsmOf(bytes) {
  const dir = Z.readZipDirectory(bytes);
  const files = [];
  for (const name of dir.entries.keys()) {
    const { data } = await Z.readZipPart(dir, name);
    const type = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml';
    files.push({ name, data: name === '[Content_Types].xml' ? new TextEncoder().encode(new TextDecoder().decode(data).replace(type, 'application/vnd.ms-excel.sheet.macroEnabled.main+xml')) : data });
  }
  const mark = 'NOT A VBA PROJECT';
  const out = Buffer.from(Z.storedZip(files.concat([{ name: 'xl/vbaProject.bin', data: new TextEncoder().encode(mark) }])));
  out[out.indexOf(mark)] ^= 1;
  assert.match((await Z.readZipPart(Z.readZipDirectory(new Uint8Array(out)), 'xl/vbaProject.bin')).error, /checksum/);
  return out;
}

/** The page's downloads (Blob URLs and anchor clicks captured, nothing saved): [{name, base64}]. */
const CAPTURE = `(() => {
  window.__dl = [];
  const blobs = new Map();
  const make = URL.createObjectURL;
  URL.createObjectURL = (b) => { const u = make.call(URL, b); blobs.set(u, b); return u; };
  HTMLAnchorElement.prototype.click = function () {
    const b = blobs.get(this.href);
    if (b) window.__dl.push(b.arrayBuffer().then((buf) => { let s = ''; const a = new Uint8Array(buf); for (let i = 0; i < a.length; i++) s += String.fromCharCode(a[i]); return { name: this.download, b64: btoa(s) }; }));
  };
  return true;
})()`;

async function downloads(page) {
  return (await page.eval(`Promise.all(window.__dl).then((x) => (window.__dl = [], x))`)).map((d) => ({ name: d.name, bytes: new Uint8Array(Buffer.from(d.b64, 'base64')) }));
}

async function waitFor(page, expr, what, ms = 10000) {
  const t = Date.now();
  for (;;) {
    if (await page.eval(expr)) return;
    if (Date.now() - t > ms) throw new Error('timed out waiting for ' + what);
    await new Promise((r) => setTimeout(r, 50));
  }
}

const modelRows = (page, kind) => page.eval(`netatlas.mdoc.rowsAt(['devices', netatlas.session.model.devices.findIndex((d) => d.id === 'edge1'), ${jsLiteral(kind)}]).map((r) => Object.fromEntries(r))`);

async function openExchange(page, kind, which) {
  await page.eval(`void netatlas.openRulesetEditor(${jsLiteral(kind)}, 'edge1'), true`);
  await waitFor(page, `!!document.querySelector('#modal[open] .rs-grid')`, 'the editor');
  await page.eval(`document.querySelector('#modal [data-rs="${which}"]').click(), true`);
  await waitFor(page, `!!document.querySelector('#modal .rs-exchange')`, 'the exchange panel');
}

async function closeEditor(page) {
  // an open panel closes first (as Esc does), then the editor
  for (let i = 0; i < 3 && (await page.eval(`!!document.querySelector('#modal[open]')`)); i++) {
    await page.eval(`document.querySelector('#modal [data-rs="cancel"]').click(), true`);
    await page.settle(40);
  }
  await waitFor(page, `!document.querySelector('#modal[open]')`, 'the editor closed');
}

async function importFile(page, path) {
  const { root: doc } = await page.cmd('DOM.getDocument', { depth: -1, pierce: true });
  const { nodeId } = await page.cmd('DOM.querySelector', { nodeId: doc.nodeId, selector: '#modal input[data-act="rs-import-file"]' });
  await page.cmd('DOM.setFileInputFiles', { nodeId, files: [path] });
  await waitFor(page, `!!document.querySelector('#modal .rs-review-box') || (document.querySelector('#modal .rs-exchange-msg') && /\\S/.test(document.querySelector('#modal .rs-exchange-msg').textContent))`, 'the review or a message');
}

test('export CSV/XLSX and import through the ruleset editor: one undo step, nothing on error', { skip, timeout: 240000 }, async () => {
  const dir = mkdtempSync(join(tmpdir(), 'netatlas-exchange-'));
  const page = await openPage(url, { width: 1440, height: 900 });
  try {
    await page.eval(`localStorage.clear(), sessionStorage.clear(), netatlas.loadExampleNamed('edge-router.yaml'), true`);
    await page.settle(200);
    assert.ok(await page.eval(`!!netatlas.session.model.devices.find((d) => d.id === 'edge1')`), 'the example opened');
    await page.eval(CAPTURE);
    const rows = await modelRows(page, 'communication_matrix');
    const n = rows.length;
    assert.ok(n >= 5, `${n} rows`);

    // ---- export: each format, read back in Node, every row unchanged
    for (const fmt of ['xlsx', 'csv']) {
      await openExchange(page, 'communication_matrix', 'export');
      assert.equal(await page.eval(`[...document.querySelectorAll('#modal input[name="rs-export-format"]')].map((x) => x.value).join()`), 'xlsx,csv');
      await page.eval(`document.querySelector('#modal input[name="rs-export-format"][value="${fmt}"]').click(), document.querySelector('#modal [data-act="rs-export-go"]').click(), true`);
      const [d] = await downloads(page);
      assert.equal(d.name, `edge1-communication_matrix.${fmt}`);
      const t = fmt === 'csv' ? S.importRulesetCsv('communication_matrix', new TextDecoder().decode(d.bytes)) : (await S.importRulesetXlsx(d.bytes, ['communication_matrix'])).tables[0];
      const plan = IP.planRulesetImport('edge1', rows, t);
      assert.equal(plan.counts.unchanged, n, `${fmt}: ${JSON.stringify(plan.counts)}`);
      await waitFor(page, `!document.querySelector('#modal .rs-exchange')`, 'the panel closed after the download');
      await closeEditor(page);
    }
    // a selection export is marked
    await page.eval(`void netatlas.openRulesetEditor('communication_matrix', 'edge1', 'cm-3'), true`);
    await waitFor(page, `!!document.querySelector('#modal .rs-row[data-id="cm-3"].rs-sel')`, 'cm-3 selected');
    await page.eval(`document.querySelector('#modal [data-rs="export"]').click(), true`);
    await waitFor(page, `!!document.querySelector('#modal .rs-exchange')`, 'the export panel');
    await page.eval(`document.querySelector('#modal input[name="rs-export-format"][value="csv"]').click(), document.querySelector('#modal input[name="rs-export-selection"]').click(), document.querySelector('#modal [data-act="rs-export-go"]').click(), true`);
    const [sel] = await downloads(page);
    assert.equal(sel.name, 'edge1-communication_matrix-selection.csv');
    assert.ok(new TextDecoder().decode(sel.bytes).includes(`netatlas-id selection edge1 communication_matrix 1/${n}\r\n`));
    await closeEditor(page);

    // ---- import an edited CSV: a changed port and a new row
    const before = await page.eval('netatlas.exportText()');
    const table = S.rulesetTable({ kind: 'communication_matrix', device: 'edge1', rows });
    const h = table.header;
    const edited = table.rows.map((r) => r.slice());
    const dport = h.indexOf('d-port');
    const target = edited.findIndex((r) => /^\d+$/.test(r[dport]));
    assert.ok(target >= 0, 'a row with one destination port');
    edited[target][dport] = String(Number(edited[target][dport]) + 1);
    const fresh = edited[0].slice(0, -1).concat(['']);
    fresh[h.indexOf('description')] = 'imported row';
    const good = join(dir, 'edited.csv');
    writeFileSync(good, C.csvFile(h, edited.concat([fresh])));
    await openExchange(page, 'communication_matrix', 'import');
    await importFile(page, good);
    // the review shows the file's rows in the table: one changed (old value struck through), one new, the rest unchanged (hidden)
    const kinds = await page.eval(`[...document.querySelectorAll('#modal .rs-rv-row')].map((r) => r.dataset.kind).sort().join(',')`);
    assert.equal(kinds, 'changed,new', kinds);
    assert.ok(await page.eval(`!!document.querySelector('#modal .rs-rv-row[data-kind="changed"] s.rs-rv-old')`), 'the old value is struck through');
    await page.eval(`[...document.querySelectorAll('#modal .rs-rv-bar button')].find((b) => /^Tick all/.test(b.textContent)).click(), true`);
    await page.eval(`document.querySelector('#modal [data-act="rs-review-apply"]').click(), true`);
    await page.settle(50);
    assert.equal(await page.eval('netatlas.exportText()'), before, 'the review only changes the draft: the model is as it was');
    await page.eval(`document.querySelector('#modal [data-rs="apply"]').click(), true`);
    await waitFor(page, `!document.querySelector('#modal[open]')`, 'the editor closed after Apply');
    const after = await modelRows(page, 'communication_matrix');
    assert.equal(after.length, n + 1);
    assert.equal(after[target]['d-port'], edited[target][dport]);
    assert.equal(after[n].description, 'imported row');
    assert.match(after[n].id, /^cm-\d+$/);
    assert.ok(!rows.some((r) => r.id === after[n].id), 'a new id from the model');
    await page.eval('netatlas.undo(), true');
    await page.settle(50);
    assert.equal(await page.eval('netatlas.exportText()'), before, 'one Undo: the YAML is byte-identical');

    // ---- the same edit in an .xlsm: read like an .xlsx, the note names the ignored macros
    const macroRows = rows.map((r, i) => (i === target ? { ...r, 'd-port': edited[target][dport] } : r));
    const macroPath = join(dir, 'edited.xlsm');
    writeFileSync(macroPath, await xlsmOf(S.rulesetXlsx({ kind: 'communication_matrix', device: 'edge1', rows: macroRows }).bytes));
    await openExchange(page, 'communication_matrix', 'import');
    assert.match(await page.eval(`document.querySelector('#modal input[data-act="rs-import-file"]').accept`), /\.xlsm/);
    await importFile(page, macroPath);
    assert.equal(await page.eval(`document.querySelectorAll('#modal .rs-rv-row').length`), 1, 'one changed row (the rest unchanged and hidden)');
    assert.match(await page.eval(`document.querySelector('#modal .rs-rv-notes').textContent`), /The workbook's macros were ignored: NetAtlas reads only its cells\./);
    assert.ok(await page.eval(`document.querySelector('#modal .rs-rv-notes').checkVisibility()`), 'the note is shown');
    await closeEditor(page);
    assert.equal(await page.eval('netatlas.exportText()'), before, 'closed without taking anything');

    // ---- a file with errors: the review shows them, nothing can be applied
    const bad = table.rows.map((r) => r.slice());
    bad[0][dport] = '-1';
    bad[1][h.indexOf('s-ip')] = '10.0.0.1';
    const badPath = join(dir, 'bad.csv');
    writeFileSync(badPath, C.csvFile(h, bad));
    await openExchange(page, 'communication_matrix', 'import');
    await importFile(page, badPath);
    assert.equal(await page.eval(`document.querySelectorAll('#modal .rs-rv-row[data-kind="invalid"]').length`), 2, 'two rows with errors');
    await page.eval(`document.querySelector('#modal [data-act="rs-review-apply"]').click(), true`);
    await page.settle(50);
    assert.equal(await page.eval('netatlas.exportText()'), before, 'nothing written');
    await closeEditor(page);

    // ---- a stale file: the model changed after the export
    const staleFile = join(dir, 'stale.csv');
    writeFileSync(staleFile, C.csvFile(h, edited));
    await page.eval(`netatlas.mdoc.setText(['devices', netatlas.session.model.devices.findIndex((d) => d.id === 'edge1'), 'communication_matrix', ${target}, 'description'], 'changed in NetAtlas'), netatlas.afterEdit(), true`);
    const changed = await page.eval('netatlas.exportText()');
    await openExchange(page, 'communication_matrix', 'import');
    await importFile(page, staleFile);
    assert.equal(await page.eval(`document.querySelectorAll('#modal .rs-rv-row[data-kind="conflict"]').length`), 1, 'one conflict');
    // Tick all never takes a conflict: the stale row stays as NetAtlas has it (nothing ticked: the button is off)
    await page.eval(`[...document.querySelectorAll('#modal .rs-rv-bar button')].find((b) => /^Tick all/.test(b.textContent)).click(), true`);
    assert.equal(await page.eval(`document.querySelector('#modal [data-act="rs-review-apply"]').disabled`), true, 'a conflict is not taken unless chosen');
    // choose it: tick the stale row, then take the ticked rows into the draft, then the editor's Apply
    await page.eval(`document.querySelector('#modal .rs-rv-row[data-kind="conflict"] input[type="checkbox"]').click(), document.querySelector('#modal [data-act="rs-review-apply"]').click(), true`);
    await page.eval(`document.querySelector('#modal [data-rs="apply"]').click(), true`);
    await waitFor(page, `!document.querySelector('#modal[open]')`, 'the editor closed after Apply');
    const taken = await modelRows(page, 'communication_matrix');
    assert.equal(taken[target]['d-port'], edited[target][dport], "the file's version taken");
    assert.notEqual(taken[target].description, 'changed in NetAtlas');
    await page.eval('netatlas.undo(), true');
    await page.settle(50);
    assert.equal(await page.eval('netatlas.exportText()'), changed, 'one Undo');

    // ---- view only: Import… refuses
    await page.eval(`netatlas.setViewOnly(true), true`);
    assert.equal(await page.eval('netatlas.isViewOnly()'), true, 'view only on');
    {
      await page.eval(`void netatlas.openRulesetEditor('communication_matrix', 'edge1'), true`);
      await waitFor(page, `!!document.querySelector('#modal[open] .rs-grid')`, 'the editor');
      await page.eval(`document.querySelector('#modal [data-rs="import"]').click(), true`);
      await page.settle(50);
      const off = await page.eval(`(() => { const i = document.querySelector('#modal input[data-act="rs-import-file"]'); return !i || i.disabled; })()`);
      assert.ok(off, 'no file can be chosen');
      assert.equal(await page.eval('netatlas.exportText()'), changed);
    }
  } finally {
    await page.close();
    rmSync(dir, { recursive: true, force: true });
  }
});
