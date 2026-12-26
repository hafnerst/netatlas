// npm run check:office: a LOCAL, optional check of the exported ruleset files in LibreOffice (not in CI).
// Run after `npm run build`. Without LibreOffice (`soffice` not on PATH) it prints "skipped: no LibreOffice" and
// exits 0: a skip is never a pass.
//
// It writes edge-router.yaml's edge1 rulesets (communication_matrix, nat_rules) as CSV and XLSX with the real
// export code (src/ui/ruleset-exchange.ts exportFile), into a new temporary folder, and only ever opens files it
// wrote there itself. LibreOffice runs headless with a throwaway user profile in that folder (never the user's);
// nothing goes to the network. Then:
//   1. LibreOffice opens each workbook and saves it again (xlsx → xlsx, csv → csv,
//      the CSV read with every column as Text, as the README tells users), and converts it to flat ODS: the sheets
//      (ruleset, Defines, Legend), the Table (a database range), list validations on the enum columns, the
//      conditional formats, the header notes, and the protected sheets are looked for there;
//   2. NetAtlas's importer reads every re-saved file: each row unchanged against the model;
//   3. the workbook's formulas calculate in a plain sheet, and each verdict is compared with the contract's (model/ruleset.ts).
// Exit code 1 when a check fails. `--keep` leaves the temporary folder for a look.
import { spawn, spawnSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const require = createRequire(import.meta.url);
const keep = process.argv.includes('--keep');

const has = spawnSync('soffice', ['--version'], { encoding: 'utf8' });
if (has.error || has.status !== 0) {
  console.log('skipped: no LibreOffice (soffice not found on PATH); nothing was checked');
  process.exit(0);
}
if (!existsSync(join(root, 'build', 'js', 'ui', 'ruleset-exchange.js'))) {
  console.error('build/js is missing: run npm run build first');
  process.exit(2);
}
const load = (m) => require(join(root, 'build', 'js', m));
const V = load('validation/validate.js');
const E = load('ui/ruleset-exchange.js');
const S = load('model/ruleset-sheets.js');
const IP = load('model/ruleset-import-plan.js');
const RS = load('model/ruleset.js');
const G = load('model/column-groups.js');
const { colName } = load('model/xlsx-write.js');

const results = [];
const check = (name, ok, detail = '') => {
  results.push({ name, ok, detail });
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? '  (' + detail + ')' : ''}`);
};
const note = (text) => console.log(`NOTE  ${text}`);

const dir = mkdtempSync(join(tmpdir(), 'netatlas-office-'));
const profile = join(dir, 'profile');
console.log(`LibreOffice: ${has.stdout.trim()}\nfolder: ${dir}${keep ? ' (kept)' : ''}`);

/** soffice headless in the throwaway profile; on a hang only LibreOffice processes of that profile are stopped. */
function office(args, seconds = 120, env = {}) {
  return new Promise((resolve) => {
    rmSync(join(profile, '.lock'), { force: true });
    const p = spawn('soffice', [`-env:UserInstallation=file://${profile}`, '--headless', '--norestore', ...args], { cwd: dir, env: { ...process.env, ...env }, stdio: 'ignore' });
    const timer = setTimeout(() => {
      const mine = spawnSync('pgrep', ['-f', `^/usr/lib/libreoffice/program/(oosplash|soffice\\.bin) -env:UserInstallation=file://${profile}`], { encoding: 'utf8' }).stdout.split('\n').filter((x) => x);
      for (const pid of mine) try { process.kill(Number(pid), 'SIGKILL'); } catch { /* gone */ }
      resolve({ timeout: true });
    }, seconds * 1000);
    p.on('exit', (code) => {
      clearTimeout(timer);
      resolve({ code });
    });
  });
}

async function main() {
  // the model and the exports, with the real export code
  const model = V.loadModel(readFileSync(join(root, 'examples', 'edge-router.yaml'), 'utf8')).model;
  const dev = model.devices.find((d) => d.id === 'edge1');
  const kinds = ['communication_matrix', 'nat_rules'];
  const rowsOf = (kind) => (kind === 'nat_rules' ? dev.natRules : dev.commMatrix);
  const files = [];
  for (const kind of kinds)
    for (const f of ['csv', 'xlsx']) {
      const r = E.exportFile({ kind, device: 'edge1', rows: () => rowsOf(kind) }, f, null);
      if (r.error) throw new Error(r.error);
      const p = join(dir, r.name);
      writeFileSync(p, r.text !== undefined ? r.text : Buffer.from(await r.blob.arrayBuffer()));
      files.push({ kind, f, p, name: r.name });
    }

  // 1. re-save in LibreOffice, and flat ODS to inspect
  const cols = Array.from({ length: 64 }, (_, i) => `${i + 1}/2`).join('/');
  for (const x of files) {
    const out = join(dir, 'resaved', x.f);
    mkdirSync(out, { recursive: true });
    const args =
      x.f === 'csv'
        ? [`--infilter=Text - txt - csv (StarCalc):44,34,76,1,${cols}`, '--convert-to', 'csv:Text - txt - csv (StarCalc):44,34,76,1,,0,false,true', '--outdir', out, x.p]
        : ['--convert-to', 'xlsx', '--outdir', out, x.p];
    const r = await office(args);
    check(`LibreOffice opens and saves ${x.name} again`, !r.timeout && existsSync(join(out, x.name)), r.timeout ? 'timed out' : '');
    if (x.f !== 'csv') {
      // saved as .xlsm: LibreOffice's macro-enabled workbook, for the import below
      await office(['--convert-to', 'xlsm:Calc MS Excel 2007 VBA XML', '--outdir', out, x.p]);
      const fo = join(dir, 'fods', x.f);
      mkdirSync(fo, { recursive: true });
      await office(['--convert-to', 'fods', '--outdir', fo, x.p]);
      const fods = join(fo, x.name.replace(/\.xlsx$/, '.fods'));
      if (!existsSync(fods)) {
        check(`${x.name} converts to flat ODS`, false);
        continue;
      }
      const t = readFileSync(fods, 'utf8');
      const sheets = [...t.matchAll(/<table:table table:name="([^"]+)"/g)].map((m) => m[1]);
      check(`${x.name}: the sheets ${x.kind}, Defines, Legend`, sheets.join(',') === `${x.kind},Defines,Legend`, sheets.join(','));
      check(`${x.name}: the Table is a database range with filter buttons`, /<table:database-range table:name="NetAtlasRules" [^>]*table:display-filter-buttons="true"/.test(t));
      const enums = x.kind === 'nat_rules' ? ['NA_nat_type', 'NA_p_type'] : ['NA_p_type', 'NA_dir', 'NA_action', 'NA_priority'];
      const lists = [...t.matchAll(/table:condition="of:cell-content-is-in-list\(([A-Za-z_]+)\)"/g)].map((m) => m[1]);
      check(`${x.name}: list validations on the enum columns from Defines`, enums.every((n) => lists.includes(n)), lists.join(','));
      const cf = (t.match(/<calcext:condition /g) || []).length;
      check(`${x.name}: conditional formats (the warnings)`, cf >= S.sheetWarnings(x.kind, 5001).length, `${cf} conditions`);
      const notes = (t.match(/<office:annotation[ >]/g) || []).length;
      check(`${x.name}: a note on every header cell (the legend, and the netatlas-id note)`, notes >= RS.COLUMNS[x.kind].length + 1, `${notes} notes`);
      const prot = [...t.matchAll(/<table:table table:name="([^"]+)"[^>]*table:protected="true"/g)].map((m) => m[1]);
      check(`${x.name}: Defines and Legend protected`, prot.includes('Defines') && prot.includes('Legend'), prot.join(','));
      check(`${x.name}: Text number formats`, /<number:text-style /.test(t));
      // the layout (DECISIONS-RS-UX D6, D11): the band's merged group cells in row 1, the header in row 2, the status cell
      const groups = G.COLUMN_GROUPS[x.kind].filter((g) => g.columns.length > 1).length;
      const spans = (t.match(/table:number-columns-spanned="[2-9]"/g) || []).length;
      check(`${x.name}: the column groups' band survives (merged cells)`, spans >= groups, `${spans} merged, ${groups} groups`);
      check(`${x.name}: the status cell and its name NA_Status`, t.includes(S.STATUS_TEXT) && /<table:named-range table:name="NA_Status"/.test(t));
    }
  }

  // 2. NetAtlas reads every re-saved file back: no row changes
  for (const x of files) {
    const p = join(dir, 'resaved', x.f, x.name);
    if (!existsSync(p)) continue;
    let t;
    if (x.f === 'csv') t = S.importRulesetCsv(x.kind, readFileSync(p, 'utf8'));
    else {
      const r = await S.importRulesetXlsx(new Uint8Array(readFileSync(p)), [x.kind]);
      if (r.error) t = r;
      else t = r.tables[0];
    }
    if (!t || t.error) {
      check(`${x.name} after LibreOffice imports`, false, t ? t.error : 'no sheet');
      continue;
    }
    const plan = IP.planRulesetImport('edge1', rowsOf(x.kind), t);
    const c = plan.counts;
    check(`${x.name} after LibreOffice: every row unchanged`, c.unchanged === rowsOf(x.kind).length && !c.changed && !c.new && !c.conflict && !c.invalid, JSON.stringify(c));
  }
  for (const x of files.filter((f) => f.f === 'xlsx')) {
    const p = join(dir, 'resaved', x.f, x.name.replace(/\.xlsx$/, '.xlsm'));
    if (!existsSync(p)) {
      check(`LibreOffice saves ${x.name} as .xlsm`, false);
      continue;
    }
    const r = await E.readImportFile(new File([readFileSync(p)], 'rules.xlsm'), x.kind);
    const c = r.error ? null : IP.planRulesetImport('edge1', rowsOf(x.kind), r.table).counts;
    check(`${x.name} saved as .xlsm by LibreOffice: every row unchanged`, !!c && c.unchanged === rowsOf(x.kind).length && !c.changed && !c.new && !c.conflict && !c.invalid, r.error || JSON.stringify(c));
  }
  note('a CSV opened in LibreOffice with the default (Standard) columns turns "80,443" into 80443: NetAtlas refuses that row on import; read CSVs with every column as Text, or use the .xlsx');

  // 3. the grammar formulas of the sheets (model/sheet-formulas.ts, the conditional formats' and validations' code):
  //    each shared vector's cell is put into a sheet with its formula next to it, LibreOffice calculates them (csv),
  //    and the verdict is compared with the contract's. IPv6 is a light check by design: it may pass a cell the
  //    contract refuses (a wrong group count), never the other way round.
  {
    const F = load('model/sheet-formulas.js');
    const Z = load('model/zip.js');
    const vectors = JSON.parse(readFileSync(join(root, 'test', 'fixtures', 'ruleset-vectors.json'), 'utf8'));
    const rows = [];
    const seen = new Set();
    for (const v of vectors) {
      if (v.kind === 'any') continue;
      const col = RS.columnOf(v.kind, v.column);
      if (!col || !F.GRAMMAR_FORMULA[col.kind]) continue;
      const key = col.kind + '\u0000' + v.value;
      if (seen.has(key)) continue;
      seen.add(key);
      if (v.value.trim() !== '') rows.push({ kind: col.kind, value: v.value });
    }
    // more edge cases than the shared vectors have: the maintainer's own wrong values, spellings spreadsheets accept
    const extra = {
      cidr: ['10.257.0.254/32', '300.1.1.1/24', '10.0.0.1/33', '10.0.0.0/08', '010.0.0.0/8', '10.0.0/24', '10.0.0.0.0/24', '10.0.0.0/', '/24', '10.0.0.0/24/1', '+10.0.0.0/24', '1e1.0.0.0/8', '10.0.0.0/24 ', '10.0.0.0/0', '0.0.0.0/0', '255.255.255.255/32', '256.0.0.0/8', '10.-1.0.0/8', '10..0.0/8', 'any', '2001:db8::/32', '2001:db8::/129', 'fe80::1:2:3:4:5:6:7:8/64', ':::/0', 'g::/8'],
      ipv4: ['203.0.113.5', '203.0.113.256', '203.0.113', '203.0.113.5/32', 'ANY', '1.2.3.4.5', '01.2.3.4', ' 1.2.3.4'],
      ports: ['443', '0', '65535', '65536', '70000', '-1', '1.5', '01', '80,443', '80,,443', '80,', ',80', '80-', '-80', '1024-65535', '65535-1024', '80-80', '80-90-100', '80,90-100', '1e3', '0x50', '+80', ' 80 , 443 ', 'any', 'ANY,80'],
      port: ['1', '65535', '0', '65536', '08', '80.0', '1e2', ' 80', 'ANY', '80,81'],
      icmp: ['0', '255', '256', '-1', '08', '1.5', '1e2', 'ANY', 'any', '+5', '0x10', '300'],
    };
    for (const [kind, list] of Object.entries(extra)) for (const value of list) if (!seen.has(kind + '\u0000' + value)) rows.push({ kind, value });
    const parse = { cidr: RS.parseCidrCell, ipv4: RS.parseIpv4Cell, ports: RS.parsePortsCell, port: RS.parsePortCell, icmp: RS.parseIcmpCell };
    const esc = (t) => t.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
    const cells = rows.map((r, i) => `<row r="${i + 1}"><c r="A${i + 1}" t="inlineStr"><is><t xml:space="preserve">${esc(r.value)}</t></is></c><c r="B${i + 1}"><f>${esc(F.GRAMMAR_FORMULA[r.kind]('A' + (i + 1)))}</f></c></row>`);
    const enc = (t) => new TextEncoder().encode(t);
    const H = '<?xml version="1.0" encoding="UTF-8"?>';
    const sheetZip = (cells, names = '') => Z.zipFiles([
      { name: '[Content_Types].xml', data: enc(H + '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/></Types>') },
      { name: '_rels/.rels', data: enc(H + '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>') },
      { name: 'xl/workbook.xml', data: enc(H + '<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets><sheet name="t" sheetId="1" r:id="rId1"/></sheets>' + (names ? `<definedNames>${names}</definedNames>` : '') + '</workbook>') },
      { name: 'xl/_rels/workbook.xml.rels', data: enc(H + '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/></Relationships>') },
      { name: 'xl/worksheets/sheet1.xml', data: enc(H + '<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData>' + cells.join('') + '</sheetData></worksheet>') },
    ]);
    const fdir = join(dir, 'formulas');
    mkdirSync(fdir, { recursive: true });
    writeFileSync(join(fdir, 'f.xlsx'), sheetZip(cells));
    const r = await office(['--convert-to', 'csv:Text - txt - csv (StarCalc):44,34,76,1,,0,false,true', '--outdir', fdir, join(fdir, 'f.xlsx')]);
    const csvPath = join(fdir, 'f.csv');
    check('the grammar formulas calculate in LibreOffice', !r.timeout && existsSync(csvPath), r.timeout ? 'timed out' : '');
    if (existsSync(csvPath)) {
      const lines = readFileSync(csvPath, 'utf8').split('\n').filter((l, i) => i < rows.length);
      const wrong = [];
      let light = 0;
      rows.forEach((row, i) => {
        const got = (lines[i] || '').split(',').pop().trim().replace(/"/g, '').toUpperCase();
        const contractBad = 'problem' in parse[row.kind](row.value);
        const gotBad = got === 'TRUE';
        const valid = got === 'TRUE' || got === 'FALSE';
        if (valid && gotBad === contractBad) return;
        if (valid && row.kind === 'cidr' && row.value.includes(':') && contractBad && !gotBad) {
          light++;
          return;
        }
        wrong.push(`${row.kind} "${row.value.slice(0, 30)}": formula ${got || '?'}, contract ${contractBad ? 'refuses' : 'accepts'}`);
      });
      check(`the grammar formulas agree with the contract on ${rows.length} cells (the shared vectors and more)`, wrong.length === 0 && rows.length >= 180, wrong.slice(0, 5).join('; ') || `${rows.length} cells`);
      note(`the IPv6 check is light: ${light} cell(s) the contract refuses (group counts) pass the formula, the import catches them`);
    }

    // 3b. the one rule across cells: an ICMP code that doesn't fit its type (sheet-formulas.ts icmpCodeBad), on every
    //     shared vector of p-option-code with its p-type and p-option-type, against model/ruleset.ts icmpCodeFit
    const fit = [];
    const fseen = new Set();
    for (const v of vectors) {
      if (v.kind !== 'communication_matrix' || v.column !== 'p-option-code') continue;
      const k = [v.ptype, v.optype || '', v.value].join('\u0000');
      if (fseen.has(k)) continue;
      fseen.add(k);
      fit.push({ ptype: v.ptype, optype: v.optype || '', value: v.value });
    }
    for (const [ptype, optype, value] of [['ICMP', '8', '0'], ['ICMP', '8', '3'], ['ICMP', ' 3 ', '13'], ['ICMP', '3', '16'], ['ICMP', '43', '4'], ['ICMP', '43', '5'], ['ICMP', '4', '10'], ['ICMP', '4', '11'], ['ICMP', '250', '99'], ['ICMP', 'ANY', '0'], ['ICMP', '', '0'], ['TCP', '', '3'], ['ICMP', '3', '1e1'], ['ICMP', '3', '+1']])
      fit.push({ ptype, optype, value });
    const t = (r, c, v) => `<c r="${c}${r}" t="inlineStr"><is><t xml:space="preserve">${esc(v)}</t></is></c>`;
    const fcells = fit.map((x, i) => `<row r="${i + 1}">${t(i + 1, 'A', x.ptype)}${t(i + 1, 'B', x.optype)}${t(i + 1, 'C', x.value)}<c r="D${i + 1}"><f>${esc(F.icmpCodeBad('C' + (i + 1), 'B' + (i + 1), 'A' + (i + 1)))}</f></c></row>`);
    writeFileSync(join(fdir, 'g.xlsx'), sheetZip(fcells));
    const r2 = await office(['--convert-to', 'csv:Text - txt - csv (StarCalc):44,34,76,1,,0,false,true', '--outdir', fdir, join(fdir, 'g.xlsx')]);
    const gPath = join(fdir, 'g.csv');
    if (!existsSync(gPath)) check('the ICMP code formula calculates in LibreOffice', false, r2.timeout ? 'timed out' : 'no output');
    else {
      const lines = readFileSync(gPath, 'utf8').split('\n');
      const wrong = [];
      let bad = 0;
      fit.forEach((x, i) => {
        const got = (lines[i] || '').split(',').pop().trim().replace(/"/g, '').toUpperCase();
        const row = { id: 'cm-1', 'p-type': x.ptype, 'p-option-type': x.optype, 'p-option-code': x.value };
        const contractBad = RS.icmpCodeFit(row) !== '';
        if (contractBad) bad++;
        if ((got === 'TRUE' || got === 'FALSE') && (got === 'TRUE') === contractBad) return;
        wrong.push(`${x.ptype}/${x.optype}/"${x.value}": formula ${got || '?'}, contract ${contractBad ? 'refuses' : 'accepts'}`);
      });
      check(`the ICMP code formula agrees with the contract on ${fit.length} rows (${bad} refused)`, wrong.length === 0 && fit.length >= 150 && bad >= 40, wrong.slice(0, 5).join('; ') || `${fit.length} rows`);
    }

    // 3c. the port columns: every formula of sheetWarnings on s-port and d-port, for each protocol, against rowProblems
    //     (ANY is allowed in both, also where the protocol has no ports: never marked)
    const kind = 'communication_matrix';
    const sheetCols = S.sheetColumns(kind);
    const pTypes = RS.columnOf(kind, 'p-type').values;
    const listCol = colName(sheetCols.length + 6);
    const prow = [];
    for (const p of [...pTypes, 'icmp', '']) for (const v of ['', 'ANY', 'any', ' ANY ', '443', '70000']) prow.push({ id: 'cm-1', 's-host': 'web', 'p-type': p, 's-port': v, 'd-port': v });
    const pcells = prow.map((x, i) => {
      const r = i + 1;
      const w = S.sheetWarnings(kind, r, r);
      const own = sheetCols.map((c, k) => (x[c.id] ? t(r, colName(k), x[c.id]) : '')).join('');
      const f = ['s-port', 'd-port'].map((id, k) => {
        const at = colName(sheetCols.findIndex((c) => c.id === id));
        const mine = w.filter((q) => q.sqref.startsWith(`${at}${r}:`));
        if (mine.length < 3) throw new Error(`${id} has ${mine.length} formulas`);
        return `<c r="${colName(sheetCols.length + 1 + k)}${r}"><f>${esc(`OR(${mine.map((q) => q.formula).join(',')})`)}</f></c>`;
      });
      return `<row r="${r}">${own}${f.join('')}${pTypes[i] ? t(r, listCol, pTypes[i]) : ''}</row>`;
    });
    writeFileSync(join(fdir, 'h.xlsx'), sheetZip(pcells, `<definedName name="${S.definesName('p-type')}">t!$${listCol}$1:$${listCol}$${pTypes.length}</definedName>`));
    const r3 = await office(['--convert-to', 'csv:Text - txt - csv (StarCalc):44,34,76,1,,0,false,true', '--outdir', fdir, join(fdir, 'h.xlsx')]);
    const hPath = join(fdir, 'h.csv');
    if (!existsSync(hPath)) check('the port formulas calculate in LibreOffice', false, r3.timeout ? 'timed out' : 'no output');
    else {
      const lines = readFileSync(hPath, 'utf8').split('\n');
      const wrong = [];
      let bad = 0;
      let any = 0;
      prow.forEach((x, i) => {
        const cells = (lines[i] || '').replace(/"/g, '').split(',');
        const problems = RS.rowProblems(kind, x);
        ['s-port', 'd-port'].forEach((id, k) => {
          const got = (cells[sheetCols.length + 1 + k] || '').toUpperCase();
          const contractBad = problems.some((q) => q.column === id);
          if (contractBad) bad++;
          else if (RS.isAny(x[id])) any++;
          if (got !== (contractBad ? 'TRUE' : 'FALSE')) wrong.push(`${id} "${x[id]}" with p-type "${x['p-type']}": formula ${got || '?'}, contract ${contractBad ? 'marks' : 'accepts'}`);
        });
      });
      check(`the port formulas agree with the contract on ${prow.length * 2} cells (${bad} marked, ANY never)`, wrong.length === 0 && bad >= 40 && any === (pTypes.length + 2) * 3 * 2, wrong.slice(0, 5).join('; '));
    }
  }

  const failed = results.filter((r) => !r.ok);
  console.log(`\n${results.length - failed.length}/${results.length} checks passed in LibreOffice${failed.length ? '; FAILED: ' + failed.map((f) => f.name).join('; ') : ''}`);
  console.log('LibreOffice is not Excel: Excel itself is still the manual check in docs/TESTING.md.');
  return failed.length ? 1 : 0;
}

main()
  .then((code) => {
    if (!keep) rmSync(dir, { recursive: true, force: true });
    process.exit(code);
  })
  .catch((e) => {
    console.error(e);
    if (!keep) rmSync(dir, { recursive: true, force: true });
    process.exit(1);
  });
