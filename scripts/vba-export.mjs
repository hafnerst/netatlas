// Writes the VBA modules of the ruleset spreadsheets to build/vba/ as importable .bas files, for the one manual check in
// Excel (docs/TESTING.md, "The VBA rules in Excel"). Needs `npm run build` first.
//
//   node scripts/vba-export.mjs
//
// Per ruleset: <kind>-NetAtlasChecks.bas (the module the .xlsm carries) and <kind>-NetAtlasSelfCheck.bas (the shared
// test vectors, run inside Excel; never part of the shipped workbook).
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const require = createRequire(import.meta.url);
const V = require(join(root, 'build', 'js', 'model', 'ruleset-vba.js'));
const vectors = JSON.parse(readFileSync(join(root, 'test', 'fixtures', 'ruleset-vectors.json'), 'utf8'));
const out = join(root, 'build', 'vba');
mkdirSync(out, { recursive: true });
for (const kind of ['communication_matrix', 'nat_rules']) {
  // (a .bas file is read in the system's ANSI code page: the modules are ASCII, CRLF)
  writeFileSync(join(out, `${kind}-NetAtlasChecks.bas`), V.vbaModuleSource(kind), 'latin1');
  writeFileSync(join(out, `${kind}-NetAtlasSelfCheck.bas`), V.vbaSelfCheckSource(kind, vectors), 'latin1');
  console.log(`wrote build/vba/${kind}-NetAtlasChecks.bas and ...-NetAtlasSelfCheck.bas`);
}
