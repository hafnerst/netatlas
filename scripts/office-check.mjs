// npm run check:office: a LOCAL, optional check of the exported ruleset files in LibreOffice (not in CI).
// Run after `npm run build`. Without LibreOffice (`soffice` not on PATH) it prints "skipped: no LibreOffice" and
// exits 0: a skip is never a pass.
//
// It writes edge-router.yaml's edge1 rulesets (communication_matrix, nat_rules) as CSV, XLSX and XLSM with the real
// export code (src/ui/ruleset-exchange.ts exportFile), into a new temporary folder, and only ever opens files it
// wrote there itself. LibreOffice runs headless with a throwaway user profile in that folder (never the user's),
// macros allowed only there; nothing goes to the network. Then:
//   1. LibreOffice opens each workbook and saves it again (xlsx → xlsx, xlsm → xlsm with its macros, csv → csv,
//      the CSV read with every column as Text, as the README tells users), and converts it to flat ODS: the sheets
//      (ruleset, Defines, Legend), the Table (a database range), list validations on the enum columns, the
//      conditional formats, the header notes, the protected sheets and the VBA modules are looked for there;
//   2. NetAtlas's importer reads every re-saved file: each row unchanged against the model;
//   3. the macro: in the .xlsm, invalid and valid values are written into cells and NetAtlasChecks.NetAtlasCheckAll
//      runs (LibreOffice's VBA support); the fills and notes are read back (a Basic driver in the throwaway profile
//      writes them to a file). LibreOffice is not Excel: what it ran and what it could not is printed.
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

/** The Basic driver (LibreOffice Basic, in the throwaway profile's Standard library): see the header. */
const DRIVER = `REM NetAtlas office check driver: opens $NA_FILE (an .xlsm the check wrote), writes $NA_PROBES into the
REM ruleset sheet, runs NetAtlasChecks.NetAtlasCheckAll, writes what it finds to $NA_OUT.
Sub Main
  Dim kind As String, probes As String
  kind = Environ("NA_KIND")
  probes = Environ("NA_PROBES")
  NALog ""
  On Error GoTo Failed
  Dim args(1) As New com.sun.star.beans.PropertyValue
  args(0).Name = "MacroExecutionMode" : args(0).Value = 4
  args(1).Name = "Hidden" : args(1).Value = (Environ("NA_HIDDEN") = "1")
  Dim doc As Object
  doc = StarDesktop.loadComponentFromURL(ConvertToURL(Environ("NA_FILE")), "_blank", 0, args())
  NALog "opened"
  REM the status cell after opening: Workbook_Open writes "active" when the macros run (LibreOffice raises it just after the load returns)
  Wait 3000
  NALog "status|" & doc.NamedRanges.getByName("NA_Status").getReferredCells().getString()
  NALog "libraries " & Join(doc.BasicLibraries.getElementNames(), ",")
  NALog "modules " & Join(doc.BasicLibraries.getByName("VBAProject").getElementNames(), ",")
  Dim sh As Object
  sh = doc.Sheets.getByName(kind)
  Dim items, i As Integer, parts, c As Integer, lastCol As Integer, k As Integer, hr As Integer, r As Integer, first
  REM the header row: the first of rows 1-5 that holds the first probe's column id (the export's is row 2, below the band)
  first = Split(Split(probes, ";")(0), "|")(0)
  hr = -1
  For r = 0 To 4
    For k = 0 To 63
      If hr < 0 And sh.getCellByPosition(k, r).getString() = first Then hr = r
    Next k
  Next r
  NALog "header-row " & (hr + 1)
  If Environ("NA_BAND") = "1" Then
    REM one more row of one's own above the band: the macro must still find the header (now row 3)
    sh.Rows.insertByIndex(0, 1)
    sh.getCellByPosition(0, 0).setString("A row of one's own")
    hr = hr + 1
  End If
  lastCol = 0
  Do While sh.getCellByPosition(lastCol, hr).getString() <> ""
    lastCol = lastCol + 1
  Loop
  items = Split(probes, ";")
  For i = LBound(items) To UBound(items)
    parts = Split(items(i), "|")
    c = -1
    For k = 0 To lastCol - 1
      If sh.getCellByPosition(k, hr).getString() = parts(0) Then c = k
    Next k
    If c < 0 Then
      NALog "nocol " & parts(0)
    Else
      sh.getCellByPosition(c, CInt(parts(1)) - 1 + hr).setString(parts(2))
    End If
  Next i
  NALog "written"
  Dim scr As Object
  scr = doc.getScriptProvider().getScript("vnd.sun.star.script:VBAProject.NetAtlasChecks.NetAtlasCheckAll?language=Basic&location=document")
  If Environ("NA_SKIPALL") = "1" Then
    NALog "skipped-checkall"
  Else
    scr.invoke(Array(), Array(), Array())
    NALog "ran-checkall"
  End If
  For i = LBound(items) To UBound(items)
    parts = Split(items(i), "|")
    c = -1
    For k = 0 To lastCol - 1
      If sh.getCellByPosition(k, hr).getString() = parts(0) Then c = k
    Next k
    If c >= 0 Then
      Dim cel As Object
      cel = sh.getCellByPosition(c, CInt(parts(1)) - 1 + hr)
      NALog "probe|" & parts(0) & "|" & parts(1) & "|" & Hex(cel.CellBackColor) & "|" & Replace(Replace(cel.getAnnotation().getString(), Chr(10), " / "), Chr(13), "")
    End If
  Next i
  doc.close(True)
  NALog "done"
  Exit Sub
Failed:
  NALog "error " & Err & " " & Error$ & " at line " & Erl
End Sub

Sub NALog(s As String)
  Dim f As Integer
  f = FreeFile
  If s = "" Then
    Open Environ("NA_OUT") For Output As #f
  Else
    Open Environ("NA_OUT") For Append As #f
    Print #f, s
  End If
  Close #f
End Sub
`;

const xmlEsc = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

async function main() {
  // the model and the exports, with the real export code
  const model = V.loadModel(readFileSync(join(root, 'examples', 'edge-router.yaml'), 'utf8')).model;
  const dev = model.devices.find((d) => d.id === 'edge1');
  const kinds = ['communication_matrix', 'nat_rules'];
  const rowsOf = (kind) => (kind === 'nat_rules' ? dev.natRules : dev.commMatrix);
  const files = [];
  for (const kind of kinds)
    for (const f of ['csv', 'xlsx', 'xlsm']) {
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
        : ['--convert-to', x.f === 'xlsm' ? 'xlsm:Calc MS Excel 2007 VBA XML' : 'xlsx', '--outdir', out, x.p];
    const r = await office(args);
    check(`LibreOffice opens and saves ${x.name} again`, !r.timeout && existsSync(join(out, x.name)), r.timeout ? 'timed out' : '');
    if (x.f !== 'csv') {
      const fo = join(dir, 'fods', x.f);
      mkdirSync(fo, { recursive: true });
      await office(['--convert-to', 'fods', '--outdir', fo, x.p]);
      const fods = join(fo, x.name.replace(/\.xls[xm]$/, '.fods'));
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
      const status = x.f === 'xlsm' ? S.STATUS_TEXT.macrosOff : S.STATUS_TEXT.xlsx;
      check(`${x.name}: the status cell and its name NA_Status`, t.includes(status) && /<table:named-range table:name="NA_Status"/.test(t));
      if (x.f === 'xlsm') check(`${x.name}: the VBA modules imported (Option VBASupport)`, t.includes('NetAtlasChecks') && /Option VBASupport 1/.test(t));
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
      else {
        t = r.tables[0];
        if (x.f === 'xlsm') check(`${x.name} after LibreOffice: still flagged as holding macros (never read)`, r.macros === true);
      }
    }
    if (!t || t.error) {
      check(`${x.name} after LibreOffice imports`, false, t ? t.error : 'no sheet');
      continue;
    }
    const plan = IP.planRulesetImport('edge1', rowsOf(x.kind), t);
    const c = plan.counts;
    check(`${x.name} after LibreOffice: every row unchanged`, c.unchanged === rowsOf(x.kind).length && !c.changed && !c.new && !c.conflict && !c.invalid, JSON.stringify(c));
  }
  note('a CSV opened in LibreOffice with the default (Standard) columns turns "80,443" into 80443: NetAtlas refuses that row on import; read CSVs with every column as Text, or use the .xlsx');

  // 3. the macro, through a Basic driver in the throwaway profile
  const lib = join(profile, 'user', 'basic', 'Standard');
  if (!existsSync(join(lib, 'Module1.xba'))) await office(['--terminate_after_init']);
  if (!existsSync(join(lib, 'Module1.xba'))) {
    check('the throwaway profile has a Basic library for the driver', false);
  } else {
    writeFileSync(
      join(lib, 'Module1.xba'),
      `<?xml version="1.0" encoding="UTF-8"?>\n<!DOCTYPE script:module PUBLIC "-//OpenOffice.org//DTD OfficeDocument 1.0//EN" "module.dtd">\n<script:module xmlns:script="http://openoffice.org/2000/script" script:name="Module1" script:language="StarBasic" script:moduleType="normal">${xmlEsc(DRIVER)}</script:module>\n`,
    );
    const probes = {
      communication_matrix: [
        ['s-ip', 2, '10.0.0.1', 'error', /bare address/],
        ['d-port', 3, '-1', 'error', /no port/],
        ['p-type', 4, 'tcpx', 'error', /not one of/],
        ['s-ip', 5, '10.9.0.0/16', 'none', null],
        ['d-port', 5, '443', 'none', null],
        ['action', 6, 'accept', 'none', null],
        // the ICMP code follows its type, read from the row (model/ruleset.ts icmpCodeFit)
        ['p-type', 7, 'ICMP', 'none', null],
        ['p-option-type', 7, '8', 'none', null],
        ['p-option-code', 7, '3', 'error', /no code of ICMP type 8/],
        ['p-type', 8, 'icmp', 'none', null],
        ['p-option-type', 8, '3', 'none', null],
        ['p-option-code', 8, '3', 'none', null],
      ],
      nat_rules: [
        ['nat-ip', 2, '203.0.113.0/24', 'error', /IPv4 address/],
        ['translation-ip', 3, '10.0.0.5', 'none', null],
      ],
    };
    const ERR = 'FFC7CE';
    for (const kind of kinds) {
      for (const [hidden, label] of [['0', 'with a view'], ['1', 'hidden (no view)']]) {
        const out = join(dir, `macro-${kind}-${hidden}.txt`);
        const r = await office(['macro:///Standard.Module1.Main'], 120, {
          NA_OUT: out,
          NA_FILE: join(dir, `edge1-${kind}.xlsm`),
          NA_KIND: kind,
          NA_HIDDEN: hidden,
          NA_PROBES: probes[kind].map((p) => `${p[0]}|${p[1]}|${p[2]}`).join(';'),
        });
        const log = existsSync(out) ? readFileSync(out, 'utf8') : '';
        const ran = /\nran-checkall\n/.test(log) && /\ndone\n?$/.test(log);
        if (hidden === '1') {
          const marked = log.split('\n').some((l) => l.startsWith('probe|') && l.split('|')[3] === ERR);
          note(`macro ${kind}, ${label}: ${marked ? 'marks cells' : 'marks nothing (Range.End needs a view in LibreOffice: "No ViewShell available")'}`);
          continue;
        }
        check(`macro ${kind} ${label}: the workbook opens with its VBA project and NetAtlasCheckAll runs`, !r.timeout && ran, r.timeout ? 'timed out' : log.split('\n').find((l) => l.startsWith('error')) || '');
        const mods = (log.match(/^modules (.*)$/m) || ['', ''])[1];
        check(`macro ${kind}: the modules NetAtlasChecks and NetAtlasSheet are in the document`, /NetAtlasChecks/.test(mods) && /NetAtlasSheet/.test(mods), mods);
        const status = (log.match(/^status\|(.*)$/m) || ['', '(no status line)'])[1];
        check(`macro ${kind}: Workbook_Open marks the status cell active`, status === S.STATUS_TEXT.active, status.slice(0, 80));
        for (const [col, row, value, want, re] of probes[kind]) {
          const line = log.split('\n').find((l) => l.startsWith(`probe|${col}|${row}|`));
          const [, , , back, text] = line ? line.split('|') : [];
          const ok = want === 'none' ? back === 'FFFFFFFF' && !text : back === ERR && re.test(text || '') && /^NetAtlas: /.test(text || '');
          check(`macro ${kind}: ${col} = "${value}" ${want === 'none' ? 'stays unmarked' : 'gets the error fill and an explaining note'}`, ok, line ? `fill ${back}, note "${(text || '').slice(0, 90)}"` : 'no probe line');
        }
      }
    }
    // one more row above the band (the header in row 3): the macro still finds it by the column ids
    {
      const out = join(dir, 'macro-band.txt');
      const kind = 'communication_matrix';
      const r = await office(['macro:///Standard.Module1.Main'], 120, { NA_OUT: out, NA_FILE: join(dir, `edge1-${kind}.xlsm`), NA_KIND: kind, NA_HIDDEN: '0', NA_BAND: '1', NA_PROBES: probes[kind].map((p) => `${p[0]}|${p[1]}|${p[2]}`).join(';') });
      const log = existsSync(out) ? readFileSync(out, 'utf8') : '';
      check("macro with a row of one's own above the band: NetAtlasCheckAll runs", !r.timeout && /\nran-checkall\n/.test(log), log.split('\n').find((l) => l.startsWith('error')) || '');
      for (const [col, row, value, want, re] of probes[kind]) {
        const line = log.split('\n').find((l) => l.startsWith(`probe|${col}|${row}|`));
        const [, , , back, text] = line ? line.split('|') : [];
        const ok = want === 'none' ? back === 'FFFFFFFF' && !text : back === ERR && re.test(text || '');
        check(`macro, extra row above the band: ${col} = "${value}" ${want === 'none' ? 'stays unmarked' : 'gets the error fill and a note'}`, ok, line ? `fill ${back}` : 'no probe line');
      }
    }
    // Worksheet_Change: LibreOffice raises it for edits in its own UI, not for cells written through the API
    const out = join(dir, 'macro-change.txt');
    await office(['macro:///Standard.Module1.Main'], 120, { NA_OUT: out, NA_FILE: join(dir, 'edge1-communication_matrix.xlsm'), NA_KIND: 'communication_matrix', NA_HIDDEN: '0', NA_SKIPALL: '1', NA_PROBES: 's-ip|2|10.0.0.1' });
    const log = existsSync(out) ? readFileSync(out, 'utf8') : '';
    const line = log.split('\n').find((l) => l.startsWith('probe|s-ip|2|'));
    note(`Worksheet_Change on a cell written through the API: ${line && line.split('|')[3] === ERR ? 'ran' : 'did not run (LibreOffice raises it for UI edits; not provable headless)'}`);
  }

  // 4. the grammar formulas of the sheets (model/sheet-formulas.ts, the conditional formats' and validations' code):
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
    const sheetZip = (cells) => Z.zipFiles([
      { name: '[Content_Types].xml', data: enc(H + '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/></Types>') },
      { name: '_rels/.rels', data: enc(H + '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>') },
      { name: 'xl/workbook.xml', data: enc(H + '<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets><sheet name="t" sheetId="1" r:id="rId1"/></sheets></workbook>') },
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
      note(`the IPv6 check is light: ${light} cell(s) the contract refuses (group counts) pass the formula, the macro and the import catch them`);
    }

    // 4b. the one rule across cells: an ICMP code that doesn't fit its type (sheet-formulas.ts icmpCodeBad), on every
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
