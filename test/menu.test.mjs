// The toolbar (File and Export menus, direct controls) and the folding
// sections of the model outline, as far as they can be checked without a
// browser. How they behave is checked in the browser self-test.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { root, load } from './helpers.mjs';

const html = readFileSync(join(root, 'src', 'index.html'), 'utf8');
const header = /<header class="topbar"[^>]*>([\s\S]*?)<\/header>/.exec(html)[1];
const menu = /<div id="main-menu"[^>]*>([\s\S]*?)\n    <\/div>/.exec(header)[1];
const css = readFileSync(join(root, 'src', 'styles.css'), 'utf8');

test('toolbar: logo and version, then File, Export, Find, Help, undo/redo, views, Auto-arrange, the diagram filters; no Current model button', () => {
  const order = ['class="brand"', 'class="version"', 'id="menu-btn"', 'id="export-btn"', 'id="find-btn"', 'id="help-btn"', 'id="btn-undo"', 'id="btn-redo"', 'data-view-btn="physical"', 'data-view-btn="logical"', 'id="arrange-group"', 'id="view-filters"'];
  const at = order.map((x) => header.indexOf(x));
  assert.ok(at.every((p) => p >= 0), JSON.stringify(at));
  assert.deepEqual(at, at.slice().sort((p, q) => p - q), 'in this order');
  assert.match(header, /<span>NetAtlas<\/span><span class="version"[^>]*>v__VERSION__<\/span>/);
  // these stay direct controls: none of them is inside the menu
  for (const id of ['btn-undo', 'btn-redo', 'arrange-group', 'btn-arrange-default', 'btn-arrange-compact', 'btn-arrange-structured']) assert.ok(!menu.includes(`id="${id}"`), id);
  // Find is not in the toolbar any more: it opens from the Find menu (or "/") as a bar over the diagram
  assert.ok(!header.includes('id="search"') && html.includes('id="find-bar"'));
  assert.ok(!/data-view-btn/.test(menu));
  // the "Current model" button is gone, with its styles, its handler and the state it showed
  const appSrc = readFileSync(join(root, 'src', 'ui', 'app.ts'), 'utf8');
  assert.doesNotMatch(html + css + appSrc, /btn-model|model-badge|model-btn|Current model/);
});

test('File menu: New model, Open model…, Save model, Save model as…, Close model and the examples; "model" throughout, "…" only where input follows', () => {
  assert.match(header, /<button id="menu-btn"[^>]*aria-haspopup="menu"[^>]*aria-expanded="false"[^>]*aria-controls="main-menu"[^>]*>File /);
  assert.match(header, /<div id="main-menu" class="dropdown menu" role="menu"[^>]*hidden>/);
  const entries = [...menu.matchAll(/<button id="([^"]+)"[^>]*role="menuitem"[^>]*><span class="mi-label">([^<]+)</g)].map((m) => [m[1], m[2]]);
  // (ux2-menus: the examples are one entry, "Open example", that opens a submenu; it is tested below)
  assert.deepEqual(entries, [['btn-new', 'New model'], ['open', 'Open model…'], ['btn-save', 'Save model'], ['btn-save-as', 'Save model as…'], ['btn-copy-link', 'Copy link to this model'], ['btn-copy-view-link', 'Copy view-only link'], ['btn-allow-edit', 'Allow editing'], ['btn-compare-model', 'Compare with model…'], ['btn-close', 'Close model'], ['btn-examples', 'Open example']]);
  // one wording rule for every entry: verb + "model", sentence case; "…" (the character, not three dots)
  // exactly where the command asks for something first (a file to open, a name and place to save to);
  // Save model and Close model act at once (Close asks only when there are unsaved changes)
  const modelEntries = entries.filter(([id]) => id !== 'btn-examples');
  for (const [, label] of modelEntries.filter(([id]) => !/^btn-(copy|allow|compare)/.test(id))) assert.match(label, /^(New|Open|Save|Close) model( as)?(…)?$/);
  assert.equal(entries.find(([id]) => id === 'btn-copy-link')[1], 'Copy link to this model');
  for (const [id, label] of modelEntries) assert.equal(label.endsWith('…'), id === 'open' || id === 'btn-save-as' || id === 'btn-compare-model', label);
  assert.doesNotMatch(menu + header, /\.\.\.|YAML file…|Download model/);
  // both save entries are always there; until a model is open, they (and Close) are unavailable
  for (const id of ['btn-save', 'btn-save-as', 'btn-copy-link', 'btn-copy-view-link', 'btn-allow-edit', 'btn-compare-model', 'btn-close']) assert.match(menu, new RegExp(`<button id="${id}" type="button" role="menuitem" data-command="[^"]+" title="[^"]*" disabled( hidden)?>`), id);
  // Allow editing is in the menu only while the model is view only
  assert.match(menu, /id="btn-allow-edit"[^>]* hidden>/);
  assert.match(menu, /id="btn-close"[^>]*title="Close the current model and return to the start screen"/);
  // tooltips say what each command does; the shortcuts are on the save entries
  assert.match(menu, /id="btn-new"[^>]*title="Start a new, empty model"/);
  assert.match(menu, /id="open"[^>]*title="Open a model from a YAML file on this computer \(nothing is uploaded\)"/);
  assert.deepEqual([...menu.matchAll(/class="mi-hint">([^<]*)</g)].map((m) => m[1]), ['Ctrl+S', 'Ctrl+Shift+S']);
  // the save entries' tooltips follow the state: linked or not, a browser that can save to a chosen file or only download
  // (they come from the command registry, which the menus, the keyboard and the palette share)
  const app = readFileSync(join(root, 'src', 'ui', 'app.ts'), 'utf8');
  const cmds = readFileSync(join(root, 'src', 'ui', 'commands.ts'), 'utf8');
  assert.match(cmds, /const name = app\.linkedFileName;/);
  assert.match(app, /return this\.linked && this\.handle \? this\.handle\.name : null;/);
  assert.match(cmds, /`Save the model to “\$\{name\}” \(Ctrl\+S\)/);
  assert.match(cmds, /'Not available: this model is not linked to a file\. Use Save model as… to write it\.'/);
  assert.match(cmds, /'Download a copy of the model as a YAML file: this browser can’t save to a file you choose \(Ctrl\+Shift\+S\)'/);
  // the start screen and the error page use the same words
  assert.match(html, /<button id="open-empty"[^>]*>\s*<span class="start-title">Open model…<\/span>\s*<span class="start-sub">Choose a YAML file, or drop one here<\/span>/);
  assert.match(app, /\['Open another model…'\]/);
  // the examples: an entry "Open example ▸" that opens a submenu (the same keyboard model as the other submenus), closed at first, enabled without a model
  assert.match(menu, /<button id="btn-examples" type="button" role="menuitem" aria-haspopup="menu" aria-expanded="false" aria-controls="menu-examples"[^>]*>\s*<span class="mi-label">Open example<\/span>/);
  assert.doesNotMatch(menu, /<button id="btn-examples"[^>]*disabled/);
  assert.match(menu, /<div id="menu-examples" class="submenu" role="menu" aria-label="Open example" hidden><\/div>/);
  // and nowhere else in the toolbar
  const outside = header.replace(menu, '');
  for (const gone of ['id="btn-new"', 'id="open"', 'id="btn-save"', 'id="btn-save-as"', 'id="btn-download"', 'id="examples"', '<select']) assert.ok(!outside.includes(gone), gone);
  // the examples are filled in from the embedded files, one entry each, with a place for the "open · modified" state
  assert.match(app, /const menu = this\.\$\('menu-examples'\);\s+const groups = exampleGroups\(\);\s+for \(const g of groups\) \{/);
  assert.match(app, /el\(this\.doc, 'span', \{ class: 'mi-hint mi-state' \}\)/);
  // each by its human title (exampleInfo) with a one-line subtitle
  assert.match(app, /const info = exampleInfo\(ex\);/);
  assert.match(css, /#menu-examples button \.mi-sub \{[^}]*white-space: nowrap;[^}]*text-overflow: ellipsis;/);
  // one line per example: the name never wraps (cut with an ellipsis instead), the state takes no room while empty, and no
  // other panel's rule reaches the menu's state (the Experiments panel's .ex-state used to: it widened the empty state and
  // wrapped every name onto a second line)
  assert.match(css, /#menu-examples button \.mi-label \{[^}]*white-space: nowrap;[^}]*text-overflow: ellipsis;/);
  assert.match(css, /#menu-examples button \.mi-state:empty \{ display: none; \}/);
  assert.doesNotMatch(app, /'mi-hint ex-state'/);
  // modified state is shown by a dot, never by a different border colour of a button
  assert.doesNotMatch(css, /data-dirty="true"\][^{]*\{[^}]*border-color/);
  // drop-downs open over the page: the toolbar must not clip or scroll them
  const topbar = /\n\.topbar \{([^}]*)\}/.exec(css)[1];
  assert.doesNotMatch(topbar, /overflow|max-height/);
  assert.match(css, /\.dropdown\.menu \{[^}]*max-height: calc\(100dvh - 70px\);/);
});

test('"model", not "document": the outline has no Document entry and the inspector is titled by the model', () => {
  const inspector = readFileSync(join(root, 'src', 'ui', 'inspector.ts'), 'utf8');
  const appSrc = readFileSync(join(root, 'src', 'ui', 'app.ts'), 'utf8');
  // user-facing strings (quoted text containing the word), not identifiers or comments
  for (const [name, src] of [['inspector.ts', inspector], ['app.ts', appSrc], ['index.html', html]]) {
    const strings = [...src.matchAll(/'([^'\n]*)'|`([^`\n]*)`|>([^<>\n]+)</g)].map((m) => m[1] || m[2] || m[3] || '').filter((t) => /\b[Dd]ocuments?\b/.test(t) && /\s/.test(t));
    assert.deepEqual(strings, [], name);
  }
  assert.doesNotMatch(inspector, /ol-doc|'Document: '/);
  assert.match(inspector, /this\.header\('model', this\.doc\.text\(\['title'\]\) \|\| 'Untitled model', null, docIssues\)/);
  assert.match(inspector, /\['Edit model settings'\]/);
  // the model settings are still opened from the Edit tab and for a new model
  assert.match(appSrc, /private editModel\(\): void \{/);
  assert.match(appSrc, /editModel: \(\) => this\.editModel\(\)|this\.editModel\(\);/);
});

test('outline sections: folding is view state of the editor, with Links and Protocols folded at the start', () => {
  const inspector = readFileSync(join(root, 'src', 'ui', 'inspector.ts'), 'utf8');
  assert.match(inspector, /private collapsed = new Set<EntityKind>\(\['link', 'protocol'\]\);/);
  // headings are real buttons that announce their state
  assert.match(inspector, /class: 'ol-toggle', 'data-act': 'fold', 'data-kind': kind, 'aria-expanded': folded \? 'false' : 'true', 'aria-controls': listId/);
  // folding goes through the refresh that neither edits nor validates the model
  const fold = /case 'fold':([\s\S]*?)case 'fold-all':/.exec(inspector)[1];
  assert.match(fold, /this\.host\.changed\('filter'\);/);
  assert.doesNotMatch(fold, /doc\./);
  // the editing core knows nothing about it
  assert.doesNotMatch(readFileSync(join(root, 'src', 'editor', 'document.ts'), 'utf8'), /collapsed|fold/);
  assert.ok(load('ui/inspector.js').Editor);
});

test('examples: the File menu offers the curated public catalog; the internal examples and fixtures are in the test build only', async () => {
  const { readdirSync, readFileSync: read } = await import('node:fs');
  const { EXAMPLES } = load('generated/examples.js');
  const { INTERNAL_EXAMPLES, FIXTURES } = load('generated/test-examples.js');
  // one representative example per architecture family, in the File menu's order
  assert.deepEqual(EXAMPLES.map((e) => e.name), ['enterprise-wan.yaml', 'enterprise-campus.yaml', 'datacenter-evpn.yaml', 'virtualization.yaml', 'private-house.yaml', 'dmz-services.yaml', 'hybrid-cloud.yaml', 'ot-network.yaml', 'timing-ptp.yaml', 'gnss-timing-position.yaml', 'cross-domain.yaml', 'vme-rack.yaml', 'lab-setup.yaml', 'edge-router.yaml', 'remote-sensor-site.yaml', 'small-office.yaml', 'segmented-plant.yaml', 'operations-center.yaml', 'dual-stack.yaml', 'two-datacenters.yaml', 'smart-building.yaml', 'multicast-video.yaml', 'remote-access.yaml']);
  assert.deepEqual(readdirSync(join(root, 'examples')).filter((f) => /\.ya?ml$/.test(f)).sort(), EXAMPLES.map((e) => e.name).sort(), 'examples/ holds exactly the public catalog');
  assert.deepEqual(INTERNAL_EXAMPLES.map((e) => e.name), readdirSync(join(root, 'test', 'examples')).filter((f) => /\.ya?ml$/.test(f)).sort());
  assert.equal(INTERNAL_EXAMPLES.length, 24);
  assert.deepEqual(FIXTURES.map((e) => e.name).sort(), ['editor-new-network.yaml', 'metro-ring-arranged.yaml', 'minimal-edited.yaml']);
  assert.ok(!INTERNAL_EXAMPLES.some((x) => EXAMPLES.some((e) => e.name === x.name)), 'no internal example has a public name');
  // every public example has a title and a description
  for (const e of EXAMPLES) assert.match(e.text, /^title: \S[^\n]{8,80}\ndescription: /m, e.name);
  // only the test build's entry and its self-test and viewport check import the internal examples and fixtures
  const importers = [];
  const walk = (dir) => {
    for (const f of readdirSync(join(root, 'src', dir), { withFileTypes: true })) {
      const rel = dir ? dir + '/' + f.name : f.name;
      if (f.isDirectory()) walk(rel);
      else if (/\.ts$/.test(f.name) && /from '[./]*\/?generated\/test-examples'|from '\.\.\/generated\/test-examples'/.test(read(join(root, 'src', rel), 'utf8'))) importers.push(rel);
    }
  };
  walk('');
  assert.deepEqual(importers.sort(), ['app/main-test.ts', 'app/selftest.ts']);
  for (const f of ['ui/app.ts', 'ui/inspector.ts', 'ui/panels.ts', 'ui/examples.ts', 'app/main.ts', 'app/boot.ts', 'app/public-selftest.ts', 'index.html']) assert.doesNotMatch(read(join(root, 'src', f), 'utf8'), /from '[^']*(?:test-examples|\/selftest|viewport-check)'|FIXTURES|INTERNAL_EXAMPLES/, f);
});

test('every public example is valid, without warnings, and without consistency findings but the one it shows on purpose', () => {
  const V = load('validation/validate.js');
  const C = load('analysis/checks.js');
  const { EXAMPLES } = load('generated/examples.js');
  // virtualization.yaml shows that a VM on a passthrough port can't be restarted by HA on another host
  const intended = { 'virtualization.yaml': ['ha-restart-portgroup'] };
  for (const e of EXAMPLES) {
    const r = V.loadModel(e.text);
    assert.deepEqual(r.errors.map((x) => x.message), [], e.name);
    assert.deepEqual(r.warnings.map((x) => x.message), [], e.name);
    assert.deepEqual(C.runChecks(r.model).map((f) => f.check), intended[e.name] || [], e.name);
  }
});

test('packaging: dist/netatlas.html carries the public examples and none of the internal examples, fixtures, the full self-test or the viewport check; the test build has them', async () => {
  const { readFileSync: read, existsSync } = await import('node:fs');
  const { EXAMPLES } = load('generated/examples.js');
  const { INTERNAL_EXAMPLES, FIXTURES } = load('generated/test-examples.js');
  const dist = read(join(root, 'dist', 'netatlas.html'), 'utf8');
  // a long, distinctive piece of each file, as the bundle embeds it (a JSON string)
  const piece = (e) => JSON.stringify(e.text).slice(1, 400);
  for (const e of EXAMPLES) assert.ok(dist.includes(piece(e)), `${e.name} is in the release (offline)`);
  for (const e of INTERNAL_EXAMPLES.concat(FIXTURES)) assert.ok(!dist.includes(piece(e)), `${e.name} is not in the release`);
  for (const m of ['generated/test-examples', 'app/selftest', 'app/viewport-check', 'app/main-test']) assert.ok(!dist.includes(`__defs[${JSON.stringify(m)}]`), `${m} is not in the release`);
  assert.ok(dist.includes('__defs["app/public-selftest"]'), 'the release has its own self-test');
  assert.ok(existsSync(join(root, 'build', 'netatlas-test.html')), 'npm run build writes the test build');
  const testBuild = read(join(root, 'build', 'netatlas-test.html'), 'utf8');
  for (const e of EXAMPLES.concat(INTERNAL_EXAMPLES, FIXTURES)) assert.ok(testBuild.includes(piece(e)), `${e.name} is in the test build`);
  for (const m of ['generated/test-examples', 'app/selftest', 'app/viewport-check']) assert.ok(testBuild.includes(`__defs[${JSON.stringify(m)}]`), `${m} is in the test build`);
  // the build refuses a release that would contain a test-only module
  // (the list is shared with the release package check, scripts/release-check.mjs)
  assert.match(read(join(root, 'scripts', 'release-check.mjs'), 'utf8'), /export const TEST_ONLY = \['generated\/test-examples', 'app\/selftest', 'app\/viewport-check', 'app\/main-test'\];/);
  assert.match(read(join(root, 'scripts', 'build.mjs'), 'utf8'), /import \{ TEST_ONLY \} from '\.\/release-check\.mjs';[\s\S]*if \(leaked\.length\) throw/);
  // build/ is never committed
  assert.match(read(join(root, '.gitignore'), 'utf8'), /^build\/$/m);
});

test('selection hint of the outline: "selected" and "related (n)" in the always-present tools row, without a note about dimming', () => {
  const inspector = readFileSync(join(root, 'src', 'ui', 'inspector.ts'), 'utf8');
  assert.doesNotMatch(inspector, /others dimmed/);
  const at = inspector.indexOf("class: 'ol-ctx-hint small'");
  const hint = inspector.slice(at, inspector.indexOf("'fold-all'", at));
  assert.match(hint, /' selected · ',/);
  // the text ends after the count: no trailing separator, no empty element after it
  assert.match(hint, /` related \(\$\{ctx\.related\.size\}\)`,\s*\]\s*: \[\],/);
  // it shares the row of "Collapse all", which is there with or without a selection: nothing below it moves
  const row = inspector.slice(inspector.lastIndexOf("this.e('div', { class: 'ol-tools' }", at), at);
  assert.ok(row.length > 0 && row.length < 200, String(row.length));
  assert.doesNotMatch(inspector, /if \(ctx\) \{\s*box\.appendChild/);
  // every entry keeps the slot of the selection mark, so its label never moves sideways
  assert.match(inspector, /this\.e\('span', \{ class: 'ctx-mark' \+ \(st === 'selected' \? ' sel' : st === 'related' \? ' rel' : ''\), 'aria-hidden': 'true' \}/);
});

test('Find menu: next to Export, with Find in diagram… (/) and Filter object list…, each the one place of its action', () => {
  const at = ['id="export-btn"', 'id="find-btn"', 'id="btn-undo"'].map((x) => header.indexOf(x));
  assert.ok(at[0] >= 0 && at[0] < at[1] && at[1] < at[2], JSON.stringify(at));
  // the same markup as File and Export, driven by the same code; named "Find" (visible, tooltip and the menu's accessible name),
  // so it isn't mistaken for the View group of Physical / Logical, and takes little room
  assert.match(header, /<button id="find-btn" type="button" class="menu-btn" aria-haspopup="menu" aria-expanded="false" aria-controls="find-menu" title="Find: find in the diagram, filter the object list">Find <span class="caret"/);
  assert.doesNotMatch(html, /Find &amp; Filter|Find & Filter/, 'the old name is gone');
  assert.doesNotMatch(header, />View <span class="caret"|aria-label="View"|title="View:/);
  assert.match(header, /<span id="view-title" class="tool-group-title">View<\/span>/, 'the View group of Physical / Logical keeps its name');
  const view = /<div id="find-menu" class="dropdown menu" role="menu" aria-label="Find" hidden>([\s\S]*?)\n    <\/div>/.exec(header)[1];
  const entries = [...view.matchAll(/<button id="([^"]+)"[^>]*role="menuitem"[^>]*disabled><span class="mi-label">([^<]+)</g)].map((m) => [m[1], m[2]]);
  assert.deepEqual(entries, [['btn-find', 'Find in diagram…'], ['btn-outline-filter', 'Filter object list…'], ['btn-views', 'Saved views…'], ['btn-browse', 'Applications, VLANs and VRFs…']], 'disabled until a model is open');
  // what edits is in the Edit menu, the last one, beside Undo and Redo (U12): the device configuration's windows under their
  // own heading, each a dialog naming its command, then the automatic connections; Find holds none of them
  const edit = /<div id="edit-menu" class="dropdown menu" role="menu" aria-label="Edit" hidden>([\s\S]*?)\n    <\/div>/.exec(header)[1];
  assert.deepEqual([...edit.matchAll(/<button id="([^"]+)"[^>]*role="menuitem"[^>]*disabled><span class="mi-label">([^<]+)</g)].map((m) => [m[1], m[2]]), [['btn-profiles', 'Profiles…'], ['btn-coverage', 'Coverage…'], ['btn-compare', 'Compare devices…'], ['btn-roles', 'Roles and users…'], ['btn-keep-auto', 'Keep all automatic connections…']]);
  assert.doesNotMatch(view, /data-command="edit\./);
  const place = ['id="help-btn"', 'id="edit-btn"', 'id="btn-undo"'].map((x) => header.indexOf(x));
  assert.ok(place[0] >= 0 && place[0] < place[1] && place[1] < place[2], JSON.stringify(place));
  assert.deepEqual([...edit.matchAll(/<div class="menu-title" role="presentation">([^<]*)<\/div>/g)].map((m) => m[1]), ['Device configuration']);
  assert.match(edit, /<div class="menu-title" role="presentation">Device configuration<\/div>\s*<button id="btn-profiles"[\s\S]*?<button id="btn-roles"[^>]*>[^\n]*\n\s*<div class="menu-sep" role="separator"><\/div>\s*<button id="btn-keep-auto"/);
  for (const [id, cmd] of [['btn-profiles', 'edit.profiles'], ['btn-coverage', 'edit.coverage'], ['btn-compare', 'edit.compare'], ['btn-roles', 'edit.roles']]) assert.match(edit, new RegExp(`<button id="${id}" type="button" role="menuitem" aria-haspopup="dialog" data-command="${cmd.replace('.', '\\.')}"`));
  // the labels say what each one works on: Find searches the diagram, the filter narrows the object list (not the diagram)
  assert.ok(!/Filter outline…|>Find…</.test(html), 'the old labels are gone');
  assert.match(html, /<div id="find-bar" class="find-bar" role="search" aria-label="Find in diagram" hidden>/);
  assert.deepEqual([...view.matchAll(/class="mi-hint">([^<]*)</g)].map((m) => m[1]), ['/', 'Ctrl+K'], 'and the command palette, with its shortcut');
  const app = readFileSync(join(root, 'src', 'ui', 'app.ts'), 'utf8');
  assert.match(app, /\['export-btn', 'export-menu'\],\s*\['find-btn', 'find-menu'\],\s*\['analyze-btn', 'analyze-menu'\],\s*\['simulate-btn', 'simulate-menu'\],\s*\['help-btn', 'help-menu'\],\s*\['edit-btn', 'edit-menu'\],/);
  const cmds = readFileSync(join(root, 'src', 'ui', 'commands.ts'), 'utf8');
  assert.match(cmds, /id: 'find\.diagram',[\s\S]{0,80}keys: \{ combos: \[\{ key: '\/' \}\] \},[\s\S]{0,300}run: \(app\) => void app\.openFind\(\),/);
  // the old places are gone: no search box in the toolbar, no filter box always at the top of the outline
  assert.ok(!header.includes('class="search-wrap"'));
  const inspector = readFileSync(join(root, 'src', 'ui', 'inspector.ts'), 'utf8');
  assert.match(inspector, /if \(this\.filterOpen \|\| this\.filter\) \{/);
});

test('diagram filters: one group at the right of the toolbar, with a Filters drop-down for what does not fit', () => {
  const group = /<div id="filters-slot" class="filters-slot">\s*<div id="filters-group" class="tool-group filters-group" role="group" aria-label="Diagram filters">\s*<span id="filters-title" class="tool-group-title">Filters<\/span>\s*<div id="view-filters" class="view-filters">([\s\S]*?)\n  <\/div>\n  <\/div>\n  <\/div>\n  <div id="filters-pop-wrap"[\s\S]*?<\/div>\n  <div class="theme-wrap">[\s\S]*?<\/div>\n<\/header>/.exec(html);
  assert.ok(group, 'the filters are one labelled group, the last thing in the toolbar before the theme switch');
  const opts = [...group[1].matchAll(/<label class="opt[^"]*" data-priority="(\d)"[^>]*><input id="([^"]+)"/g)].map((m) => [m[2], Number(m[1])]);
  // (IP and Non-IP: the physical view's connections, shown when the model has non-IP interconnects)
  assert.deepEqual(opts, [['opt-labels', 4], ['opt-groups', 3], ['opt-ip', 2], ['opt-nonip', 2], ['opt-networks', 2], ['opt-routes', 1], ['opt-auto', 0]]);
  // the Device types filter stays next to Devices; the old Endpoints and Servers switches are gone
  assert.ok(group[1].indexOf('class="devices-wrap"') < group[1].indexOf('class="types-wrap"') && group[1].indexOf('class="types-wrap"') < group[1].indexOf('id="opt-labels"'));
  assert.doesNotMatch(group[1], /opt-type-|data-device-type/);
  assert.match(group[1], /<button id="more-filters-btn" type="button" class="menu-btn" aria-haspopup="dialog" aria-expanded="false" aria-controls="more-filters" hidden disabled>Filters/);
  // on the start screen every filter is disabled; the app enables them once a model is drawn
  const inputs = [...group[1].matchAll(/<input id="(opt-[^"]+)"[^>]*>/g)];
  assert.equal(inputs.length, 7);
  for (const m of inputs) assert.match(m[0], / disabled>$/, m[1]);
  assert.match(group[1], /<button id="devices-btn"[^>]* disabled>/);
  assert.match(group[1], /<button id="types-btn"[^>]* disabled>/);
  assert.match(css, /\.view-filters \{[^}]*flex-wrap: nowrap;/);
});

test('Export menu: next to File: "Export view as PNG…", "Export view as SVG…", "Export as draw.io…", then "Design report ▸" and "Cable and port plan ▸" (each a submenu with HTML… and PDF…) and the CSV lists; the zoom bar has no Save SVG', () => {
  // order in the toolbar: File, Export, then the rest
  const at = ['id="menu-btn"', 'id="export-btn"', 'id="btn-undo"'].map((x) => header.indexOf(x));
  assert.ok(at[0] >= 0 && at[0] < at[1] && at[1] < at[2], JSON.stringify(at));
  assert.match(header, /<button id="export-btn" type="button" class="menu-btn" aria-haspopup="menu" aria-expanded="false" aria-controls="export-menu"[^>]*>Export <span class="caret"/);
  const exp = /<div id="export-menu" class="dropdown menu" role="menu" aria-label="Export" hidden>([\s\S]*?)\n    <\/div>/.exec(header)[1];
  const entries = (s) => [...s.matchAll(/<button id="([^"]+)"[^>]*role="menuitem"[^>]*><span class="mi-label">([^<]+)</g)].map((m) => [m[1], m[2]]);
  const reEscape = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  // the top level: one entry per document; a document with two formats opens a submenu, a single format is a plain entry
  const SUBS = [['btn-export-report-formats', 'Design report', 'menu-export-report'], ['btn-export-cableplan-formats', 'Cable and port plan', 'menu-export-cableplan']];
  const top = exp.replace(/<div id="menu-export-[^"]+" class="submenu"[\s\S]*?\n      <\/div>/g, '');
  assert.deepEqual(entries(top), [['btn-export-png', 'Export view as PNG…'], ['btn-export-svg', 'Export view as SVG…'], ['btn-export-drawio', 'Export as draw.io…'], [SUBS[0][0], SUBS[0][1]], [SUBS[1][0], SUBS[1][1]], ['btn-export-cables', 'Cable list (CSV)…'], ['btn-export-ports', 'Port list (CSV)…'], ['btn-export-device-config', 'Device configuration (YAML)…']]);
  // the device configuration export (R2-3): the selected device's, after a separator; without one it says "Select a device first"
  assert.match(top, /<button id="btn-export-ports"[^\n]*\n\s*<div class="menu-sep" role="separator"><\/div>\s*<button id="btn-export-device-config" type="button" role="menuitem" data-command="export\.device-config" title="Open or create a model first" disabled>/);
  // each parent: the File menu's submenu pattern (aria-haspopup, aria-expanded, aria-controls, the caret), disabled until there is a diagram;
  // its submenu follows it at once: a named menu, hidden, with HTML… and PDF… (the command ids and button ids as before)
  const DOCS = { 'menu-export-report': [['btn-export-report', 'HTML…', 'export.report', 'report', 'any browser'], ['btn-export-report-pdf', 'PDF…', 'export.report.pdf', 'report.pdf', 'A4, printable']], 'menu-export-cableplan': [['btn-export-cableplan', 'HTML…', 'export.cableplan', 'cableplan', 'any browser'], ['btn-export-cableplan-pdf', 'PDF…', 'export.cableplan.pdf', 'cableplan.pdf', 'A4, printable']] };
  const cmds = readFileSync(join(root, 'src', 'ui', 'commands.ts'), 'utf8');
  for (const [id, label, subId] of SUBS) {
    assert.match(exp, new RegExp(`<button id="${id}" type="button" role="menuitem" aria-haspopup="menu" aria-expanded="false" aria-controls="${subId}" data-title="[^"]+" title="Open or create a model first" disabled><span class="mi-label">${label}</span><span class="mi-hint sub-caret" aria-hidden="true">▸</span></button>\\s*<div id="${subId}" class="submenu" role="menu" aria-label="${label}" hidden>`));
    const sub = new RegExp(`<div id="${subId}" class="submenu"[^>]*>([\\s\\S]*?)\\n      </div>`).exec(exp)[1];
    assert.deepEqual(entries(sub), DOCS[subId].map((d) => [d[0], d[1]]));
    for (const [bid, , cmd, kind, hint] of DOCS[subId]) {
      assert.match(sub, new RegExp(`<button id="${bid}" type="button" role="menuitem" data-command="${reEscape(cmd)}"[^>]*disabled><span class="mi-label">[^<]+</span><span class="mi-hint">${hint}</span>`));
      assert.match(cmds, new RegExp(`id: '${reEscape(cmd)}'[^\\n]*menuLabel: '${kind.endsWith('pdf') ? 'PDF' : 'HTML'}…'[^\\n]*needDiagram\\([^\\n]*run: \\(app\\) => void app\\.exportDocument\\('${kind}'\\)`));
    }
  }
  // the palette still finds each format as a command of its own, named in full
  assert.match(cmds, /id: 'export\.report\.pdf', label: 'Export design report \(PDF\)'/);
  assert.match(cmds, /id: 'export\.cableplan', label: 'Export cable and port plan \(HTML\)'/);
  for (const [id, cmd, kind] of [['btn-export-cables', 'export.cables.csv', 'cables'], ['btn-export-ports', 'export.ports.csv', 'ports']]) {
    assert.match(top, new RegExp(`<button id="${id}" type="button" role="menuitem" data-command="${reEscape(cmd)}"[^>]*disabled>`));
    assert.match(cmds, new RegExp(`id: '${reEscape(cmd)}'[^\\n]*needDiagram\\([^\\n]*run: \\(app\\) => void app\\.exportDocument\\('${kind}'\\)`));
  }
  assert.doesNotMatch(exp, /export-formats|btn-export-as/);
  assert.match(cmds, /id: 'export\.device-config',[\s\S]{0,600}off\('Select a device first'\)[\s\S]{0,200}run: \(app\) => \{ const d = app\.configTarget\(\); if \(d\) void app\.exportDeviceConfig\(d\); \},/);
  assert.equal([...exp.matchAll(/aria-haspopup/g)].length, 2);
  assert.match(exp, /<button id="btn-export-png"[^>]*disabled>/);
  assert.match(exp, /<button id="btn-export-svg"[^>]*disabled>/);
  assert.match(exp, /<button id="btn-export-drawio"[^>]*disabled>/);
  // PDF only for the two documents (the pictures stay PNG and SVG)
  assert.deepEqual([...exp.matchAll(/<span class="mi-label">([^<]*PDF[^<]*)</gi)].map((m) => m[1]), ['PDF…', 'PDF…']);
  // a parent takes its state from its submenu's commands, in syncCommands (one place, for every such submenu)
  assert.match(readFileSync(join(root, 'src', 'ui', 'app.ts'), 'utf8'), /syncCommands\(\): void \{[\s\S]*?\[aria-haspopup="menu"\]\[aria-controls\][\s\S]*?entry\.disabled = !enabled\.length;[\s\S]*?this\.setSubmenu\(entry, false\)/);
  // the same markup pattern as the File menu, and the same code drives both
  const fileBtn = /<button id="menu-btn"[^>]*>/.exec(header)[0];
  for (const attr of ['class="menu-btn"', 'aria-haspopup="menu"', 'aria-expanded="false"']) assert.ok(fileBtn.includes(attr), attr);
  const app = readFileSync(join(root, 'src', 'ui', 'app.ts'), 'utf8');
  assert.match(app, /\['menu-btn', 'main-menu'\],\s*\['export-btn', 'export-menu'\],/);
  assert.match(cmds, /id: 'export\.svg'[^\n]*run: \(app\) => void app\.exportView\('svg'\)/);
  assert.match(cmds, /id: 'export\.png'[^\n]*run: \(app\) => void app\.exportView\('png'\)/);
  assert.match(cmds, /id: 'export\.drawio'[^\n]*needDiagram\([^\n]*run: \(app\) => void app\.exportDrawio\(\)/);
  assert.match(html, /<button id="btn-export-png" type="button" role="menuitem" data-command="export\.png"/);
  assert.match(html, /<button id="btn-export-svg" type="button" role="menuitem" data-command="export\.svg"/);
  assert.match(html, /<button id="btn-export-drawio" type="button" role="menuitem" data-command="export\.drawio"/);
  // the examples submenu opens on a press or a key, never on hover
  assert.doesNotMatch(app, /mouseenter|mouseover|pointerenter/);
  assert.doesNotMatch(css, /:hover[^{]*\.submenu|\.submenu[^{]*\{[^}]*display:\s*none/);
  // both formats are made from one picture, entirely in the page
  assert.match(app, /exportSvg\(\): string \{\s*return this\.buildExport\(\)\.text;/);
  assert.match(app, /const pic = this\.buildExport\(\);[\s\S]*?return svgToPng\(this\.doc, pic\.text, pic\.width, pic\.height,/);
  const files = readFileSync(join(root, 'src', 'ui', 'files.ts'), 'utf8');
  assert.match(files, /img\.src = 'data:image\/svg\+xml;charset=utf-8,' \+ encodeURIComponent\(svgText\);/);
  assert.doesNotMatch(files, /fetch\(|XMLHttpRequest|import\(/);
  // available only with a diagram
  assert.match(cmds, /id: 'export\.png'[^\n]*state: \(app\) => needDiagram\(/);
  assert.match(cmds, /id: 'export\.svg'[^\n]*state: \(app\) => needDiagram\(/);
  // the old button is gone everywhere
  assert.doesNotMatch(html + app, /save-svg|Save SVG/);
  const zoom = /<div class="zoombar"[^>]*>([\s\S]*?)<\/div>/.exec(html)[1];
  assert.deepEqual([...zoom.matchAll(/<button id="([^"]+)"/g)].map((m) => m[1]), ['zoom-in', 'zoom-out', 'zoom-fit', 'zoom-focus'], 'zoom, fit, and Focus on the selection');
});

test('start screen: name, one sentence, three ways to begin; no link row, no long text', () => {
  const start = /<div id="empty" class="overlay">([\s\S]*?)\n    <\/div>\n    <div id="errors"/.exec(html)[1];
  assert.match(start, /<h1>NetAtlas<\/h1>/);
  assert.match(start, /<div class="start-brand">\s*<svg /, 'a logo next to the name');
  assert.match(start, /<p class="start-tagline">Create and explore network architecture diagrams, fully offline\.<\/p>/);
  const titles = [...start.matchAll(/class="start-title"[^>]*>([^<]+)</g)].map((m) => m[1]);
  assert.deepEqual(titles, ['New model', 'Open model…', 'Load example']);
  assert.match(start, /<button id="open-empty" type="button" class="start-card start-drop">[\s\S]*?drop one here/);
  assert.match(start, /<label class="start-title" for="start-example">Load example<\/label>[\s\S]*?<select id="start-example"[^>]*><option value="">Choose an example…<\/option><\/select>\s*<button id="start-load" type="button" disabled>Load<\/button>/);
  // every action is a native, focusable control
  assert.equal((start.match(/<button /g) || []).length, 4, 'New model, Open model…, Load, and the way to the first chapter of the manual');
  assert.match(start, /<button id="start-help" type="button" data-command="help\.start">/);
  assert.doesNotMatch(start, /tabindex|<a |linkish|example-buttons|onclick/);
  // short: the visible text besides the example names
  const text = start.replace(/<svg[\s\S]*?<\/svg>/g, '').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
  assert.ok(text.length < 260, `${text.length}: ${text}`);
  assert.doesNotMatch(text, /Content-Security-Policy|IPsec|physical|logical|\.yaml/i);
  assert.match(start, /<p class="start-note muted small">Your files stay on this computer\.<\/p>/);
  // the picker is filled from the user-facing examples only, by title
  const app = readFileSync(join(root, 'src', 'ui', 'app.ts'), 'utf8');
  assert.match(app, /for \(const pick of \[this\.\$\('start-example'\), this\.\$\('ec-example'\)\]\) \{\s*for \(const g of groups\) \{\s*const box = el\(this\.doc, 'optgroup', \{ label: g\.label \}\);/);
  assert.doesNotMatch(app, /FIXTURES/);
  // drops are always taken over by the page, and replacing unsaved work is confirmed
  assert.match(app, /doc\.addEventListener\('dragover', \(e\) => \{\s*e\.preventDefault\(\);/);
  assert.match(app, /doc\.addEventListener\('drop', async \(e\) => \{\s*e\.preventDefault\(\);/);
  assert.match(app, /else if \(await this\.confirmDiscard\('Opening the dropped file'\)\) \{/);
  // a dropped file is linked for saving only when the browser hands over a handle the page may write
  assert.match(app, /void this\.loadFile\(f, isWritable\(h\) \? h : null\);/);
});

test('PNG export: scale and file names', () => {
  const files = load('ui/files.js');
  // twice the diagram's size, as long as the picture stays within what a canvas can hold
  assert.equal(files.PNG_SCALE, 2);
  assert.equal(files.pngScale(1200, 800), 2);
  assert.equal(files.pngScale(3000, 3000), 2);
  assert.equal(files.pngScale(8000, 2000), 2);
  // too long on one side: reduced so the longest side is the limit
  assert.equal(files.pngScale(20000, 1000), files.PNG_MAX_SIDE / 20000);
  assert.ok(Math.round(20000 * files.pngScale(20000, 1000)) <= files.PNG_MAX_SIDE);
  // too many pixels: reduced so the area is the limit
  const s = files.pngScale(12000, 12000);
  assert.ok(s < 2 && s > 0 && 12000 * s * 12000 * s <= files.PNG_MAX_PIXELS * 1.0000001, String(s));
  // never enlarged beyond the preferred scale, never zero or NaN
  for (const [w, h] of [[1, 1], [0, 0], [NaN, 5], [1e7, 1e7]]) {
    const v = files.pngScale(w, h);
    assert.ok(v > 0 && v <= 2, `${w}x${h}: ${v}`);
  }
  // file names: the model's file name without its extension
  assert.equal(files.pictureBaseName('enterprise-wan.yaml'), 'enterprise-wan');
  assert.equal(files.pictureBaseName('my.network.v2.yml'), 'my.network.v2');
  assert.equal(files.pictureBaseName(''), 'netatlas');
  assert.equal(files.pictureBaseName('a/b:c.yaml'), 'a_b_c');
});

test('Auto-arrange: three direct options (Default, Compact, Structured) in one labelled group; the matching one is selected and aria-disabled (still focusable); no Spacious anywhere', () => {
  // (the application: App and its Auto-arrange controller)
  const app = readFileSync(join(root, 'src', 'ui', 'app.ts'), 'utf8') + '\n' + readFileSync(join(root, 'src', 'ui', 'arrange-controller.ts'), 'utf8');
  const group = /<div id="arrange-group"[^>]*>([\s\S]*?)\n  <\/div>/.exec(header);
  assert.ok(group, 'the group is in the toolbar');
  assert.match(header, /<div id="arrange-group" class="tool-group arrange-group" role="group" aria-labelledby="arrange-title" aria-describedby="arrange-status">/);
  assert.match(group[1], /<span id="arrange-title" class="tool-group-title arrange-title">Auto-arrange<\/span>/);
  // three buttons, directly in the toolbar (no menu, no dialog to pick one), each named for assistive technology
  const buttons = [...group[1].matchAll(/<button id="btn-arrange-(\w+)" type="button" class="arrange-btn" data-strategy="(\w+)" aria-label="Auto-arrange: (\w+)" aria-pressed="false" disabled>(\w+)<\/button>/g)].map((m) => [m[1], m[2], m[3], m[4]]);
  assert.deepEqual(buttons, [['default', 'default', 'Default', 'Default'], ['compact', 'compact', 'Compact', 'Compact'], ['structured', 'structured', 'Structured', 'Structured']]);
  // Spacious is gone from the page, the application, the commands, the manual and the strategies
  const help = readFileSync(join(root, 'src', 'ui', 'help.ts'), 'utf8');
  const strategies = readFileSync(join(root, 'src', 'layout', 'strategies.ts'), 'utf8');
  for (const [name, text] of [['index.html', html], ['app.ts and arrange-controller.ts', app], ['help.ts', help], ['strategies.ts', strategies], ['commands.ts', readFileSync(join(root, 'src', 'ui', 'commands.ts'), 'utf8')]]) assert.doesNotMatch(text, /spacious/i, name);
  // no check mark or edit icon any more
  assert.doesNotMatch(html + app + css, /arrange-icon|LAYOUT_STATUS_ICON|\\u270E/);
  // the state comes from the positions (document or filtered session), never from the last button pressed
  // (what is known of them without computing a large view's auto-arrangement: ui/layout-status.ts viewLayoutStatus; pending until
  // settled, never guessed)
  const ls = readFileSync(join(root, 'src', 'ui', 'layout-status.ts'), 'utf8');
  assert.match(app, /const k = viewLayoutStatus\(d, s, v, exact && v === s\.state\.view\);/);
  assert.match(app, /const matches = known\.matches;/);
  assert.match(ls, /const k = s\.filteredArrangedWithKnown\(v\);\s+if \(!exact \|\| !k\.unknown\.length\) return \{ status: s\.filteredStatusKnown\(v\), matches: k\.matches, pending: k\.unknown\.length > 0 \};/);
  assert.match(ls, /const k = d\.arrangedWithKnown\(v\);\s+const status = d\.layoutStatusKnown\(v\);\s+if \(!exact \|\| !k\.unknown\.length\) return \{ status, matches: k\.matches, pending: k\.unknown\.length > 0 \};/);
  assert.match(app, /const isCurrent = st === current;\s+const same = !isCurrent && matches\.indexOf\(st\) >= 0;\s+(?:\/\/[^\n]*\n\s+)?b\.disabled = same;\s+if \(isCurrent\) b\.setAttribute\('aria-disabled', 'true'\);\s+else b\.removeAttribute\('aria-disabled'\);\s+b\.setAttribute\('aria-pressed', isCurrent \? 'true' : 'false'\);/);
  // the A key and any other caller go through the same check, so a disabled option cannot be bypassed
  assert.match(app, /if \(\(s\.isFiltered\(\) \? s\.filteredArrangedWith\(view\) : d\.arrangedWith\(view\)\)\.indexOf\(strategy\) >= 0\) return;/);
  const cmds = readFileSync(join(root, 'src', 'ui', 'commands.ts'), 'utf8');
  assert.match(cmds, /keys: st === 'default' \? \{ combos: \[\{ key: 'a' \}\] \} : undefined,/);
  assert.match(cmds, /run: \(app\) => void app\.arrangeCurrentView\(st\),/);
  // identical results are never presented as different
  assert.match(app, /gives exactly the same positions as \$\{STRATEGY_LABEL\[current as ArrangeStrategy\]\}/);
  // the selected option looks like the active view switch; the CSS has no orange or dashed treatment
  assert.match(css, /\.arrange-btn\.current, \.arrange-btn\.current:disabled \{[^}]*background: var\(--accent-soft\);[^}]*border-color: var\(--accent\);/);
  assert.doesNotMatch(css, /\.arrange-btn\[data-status/);
  // presentation: the label above one row of the three buttons, the whole group in a dashed frame
  assert.match(group[1], /<span id="arrange-title"[^>]*>Auto-arrange<\/span>\s*<div class="arrange-btns">\s*<button id="btn-arrange-default"[\s\S]*?<button id="btn-arrange-structured"[^>]*>Structured<\/button>\s*<\/div>/);
  // (a thin divider, not a dashed frame: the dashes looked like the start screen's drop zone)
  assert.match(css, /\.tool-group \{[^}]*flex-direction: column;/);
  assert.match(css, /\.tool-group \{ border: 0; border-left: 1px solid var\(--frame\);/);
  assert.match(css, /\.arrange-btns \{ display: flex; \}/);
  // the labels are for wide windows: below 1600 px the container rule hides them visually and keeps them as the groups' names (clip, never display: none)
  for (const block of css.match(/@container[^{]*\{(?:[^{}]*\{[^}]*\})*[^{}]*\}/g) || []) if (/tool-group-title/.test(block)) { assert.match(block, /max-width: 1600px/); assert.match(block, /clip: rect\(0 0 0 0\)/); assert.doesNotMatch(block, /display: none/); }
});

test('toolbar groups: View, Auto-arrange and Filters each have a label above their controls, in the same frame (one definition for all three)', () => {
  // the same classes, so one CSS definition gives all three the same frame, spacing and label
  assert.match(header, /<div id="view-group" class="tool-group view-group" role="group" aria-labelledby="view-title">\s*<span id="view-title" class="tool-group-title">View<\/span>\s*<div class="seg">\s*<button type="button" data-view-btn="physical" title="Physical view \(P\)">Physical<\/button>\s*<button type="button" data-view-btn="logical" title="Logical view \(L\)">Logical<\/button>\s*<\/div>\s*<\/div>/);
  assert.match(header, /<div id="arrange-group" class="tool-group arrange-group"[^>]*>\s*<span id="arrange-title" class="tool-group-title arrange-title">Auto-arrange<\/span>/);
  assert.match(header, /<div id="filters-group" class="tool-group filters-group" role="group" aria-label="Diagram filters">\s*<span id="filters-title" class="tool-group-title">Filters<\/span>/);
  assert.equal((header.match(/class="tool-group /g) || []).length, 3);
  assert.equal((header.match(/class="tool-group-title/g) || []).length, 3);
  // order unchanged: the views, then Auto-arrange, then the filters
  const at = ['id="view-group"', 'data-view-btn="physical"', 'data-view-btn="logical"', 'id="arrange-group"', 'id="filters-group"', 'id="devices-btn"', 'id="types-btn"', 'id="opt-labels"', 'id="opt-routes"', 'id="more-filters-btn"'].map((x) => header.indexOf(x));
  assert.deepEqual(at, at.slice().sort((p, q) => p - q));
  // frame, label and padding are defined once, so the groups can't drift apart
  assert.doesNotMatch(css, /\.(view-group|arrange-group|filters-group) \{[^}]*(border|padding)/);
  assert.match(css, /\.tool-group-title \{[^}]*font-size: 10px;/);
  // the frame is clearly visible: its colour has at least 3:1 contrast against the toolbar, in the light and the dark theme,
  // and stays a hairline, dashed, so it does not outweigh the controls
  const lum = (hex) => {
    const c = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).map((v) => (v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4)));
    return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
  };
  const ratio = (a, b) => (Math.max(lum(a), lum(b)) + 0.05) / (Math.min(lum(a), lum(b)) + 0.05);
  const light = /:root\[data-theme="light"\] \{([^}]*)\}/.exec(css)[1];
  const dark = /:root, :root\[data-theme="dark"\] \{([^}]*)\}/.exec(css)[1];
  for (const [name, vars] of [['light', light], ['dark', dark]]) {
    const v = (k) => new RegExp('--' + k + ': (#[0-9a-f]{6});').exec(vars)[1];
    assert.ok(ratio(v('frame'), v('panel')) >= 3, `${name}: frame ${v('frame')} on ${v('panel')} = ${ratio(v('frame'), v('panel')).toFixed(2)}:1`);
    assert.ok(ratio(v('frame'), v('panel')) > ratio(v('border'), v('panel')) + 1, `${name}: clearly stronger than the old border colour`);
  }
  assert.match(css, /\.tool-group \{[^}]*padding: 2px 6px 4px;/);
  // the filter row keeps its collapsing (App.layoutFilters); it now measures the slot that holds the group
  const app = readFileSync(join(root, 'src', 'ui', 'app.ts'), 'utf8');
  assert.match(app, /const avail = slot\.clientWidth - chrome;/);
});

test('Help menu: right after Simulate, with Getting started, User Manual, Keyboard shortcuts, About and License (always available, each opening a dialog)', () => {
  const at = ['id="analyze-btn"', 'id="simulate-btn"', 'id="help-btn"', 'id="btn-undo"'].map((x) => header.indexOf(x));
  assert.ok(at[0] >= 0 && at[0] < at[1] && at[1] < at[2] && at[2] < at[3], JSON.stringify(at));
  // nothing else stands between the Analyze and Simulate menus, and between Simulate and Help
  assert.match(header, /<div id="analyze-menu"[\s\S]*?\n    <\/div>\n  <\/div>\n  <div class="menu-wrap">\n    <button id="simulate-btn"/);
  assert.match(header, /<div id="simulate-menu"[\s\S]*?\n    <\/div>\n  <\/div>\n  <div class="menu-wrap">\n    <button id="help-btn"/);
  assert.match(header, /<button id="help-btn" type="button" class="menu-btn" aria-haspopup="menu" aria-expanded="false" aria-controls="help-menu" title="Help: manual, shortcuts, about and license">Help <span class="caret"/);
  const help = /<div id="help-menu" class="dropdown menu" role="menu" aria-label="Help" hidden>([\s\S]*?)\n    <\/div>/.exec(header)[1];
  const entries = [...help.matchAll(/<button id="([^"]+)" type="button" role="menuitem" data-command="[^"]+" aria-haspopup="dialog"[^>]*><span class="mi-label">([^<]+)</g)].map((m) => [m[1], m[2]]);
  assert.deepEqual(entries, [['btn-help-start', 'Getting started'], ['btn-manual', 'User Manual'], ['btn-help-keys', 'Keyboard shortcuts'], ['btn-about', 'About NetAtlas'], ['btn-license', 'License']]);
  assert.doesNotMatch(help, /disabled/, 'Help needs no model');
  const app = readFileSync(join(root, 'src', 'ui', 'app.ts'), 'utf8');
  const cmds = readFileSync(join(root, 'src', 'ui', 'commands.ts'), 'utf8');
  assert.match(cmds, /id: 'help\.manual'[^\n]*run: \(app\) => void app\.openHelp\('manual'\)/);
  assert.match(cmds, /id: 'help\.start'[^\n]*run: \(app\) => void app\.openHelp\('manual', 'first-network'\)/);
  assert.match(cmds, /id: 'help\.keys'[^\n]*run: \(app\) => void app\.openHelp\('manual', 'keys'\)/);
  assert.match(cmds, /id: 'help\.about'[^\n]*run: \(app\) => void app\.openHelp\('about'\)/);
  assert.match(cmds, /id: 'help\.license'[^\n]*run: \(app\) => void app\.openHelp\('license'\)/);
  // both dialogs: a × as well as Close, Esc, and the focus back on the Help button afterwards
  assert.match(app, /closeButton: true,/);
  assert.match(app, /await done;[\s\S]{0,200}this\.\$\('help-btn'\)\.focus\(\);/);
});

test('Help → License names the license of LICENSE and package.json, and embeds its full text', () => {
  const pkg = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'));
  assert.equal(pkg.license, 'Apache-2.0');
  const license = readFileSync(join(root, 'LICENSE'), 'utf8').replace(/\r\n/g, '\n');
  assert.match(license, /^\s*Apache License\n\s*Version 2\.0, January 2004\n/);
  const help = load('ui/help.js');
  assert.equal(help.LICENSE_ID, pkg.license);
  assert.equal(help.LICENSE_NAME, 'Apache License, Version 2.0');
  const { LICENSE_TEXT, MANUAL_IMAGES } = load('generated/help-assets.js');
  assert.equal(LICENSE_TEXT, license, 'the embedded text is the LICENSE file');
  // every screenshot the manual refers to is embedded, as a data: URL (the page may load nothing else)
  const src = readFileSync(join(root, 'src', 'ui', 'help.ts'), 'utf8');
  const named = [...src.matchAll(/\['([a-z-]+)', '[^']+'\]/g)].map((m) => m[1]);
  assert.ok(named.length >= 8, named.join());
  for (const n of named) {
    assert.ok(MANUAL_IMAGES[n], 'missing screenshot ' + n);
    assert.match(MANUAL_IMAGES[n].src, /^data:image\/webp;base64,/);
    assert.ok(MANUAL_IMAGES[n].width > 100 && MANUAL_IMAGES[n].height > 50, n);
  }
});

test('Analyze menu: between Find and Simulate, built like the others: Open Analyze, Turn selection off, Turn all back on, Weak spots, Addressing, Trace path…, then Focus — a view aid in a window; entries that open the workspace do not announce a dialog', () => {
  const header = /<header class="topbar"[^>]*>([\s\S]*?)<\/header>/.exec(html)[1];
  const order = [...header.matchAll(/<button id="([a-z-]+-btn)" type="button" class="menu-btn"/g)].map((m) => m[1]);
  assert.deepEqual(order.slice(0, 6), ['menu-btn', 'export-btn', 'find-btn', 'analyze-btn', 'simulate-btn', 'help-btn']);
  const whole = /<div id="analyze-menu" class="dropdown menu" role="menu" aria-label="Analyze" hidden>([\s\S]*?)\n    <\/div>/.exec(header)[1];
  assert.deepEqual([...whole.matchAll(/data-command="([^"]+)"/g)].map((m) => m[1]), ['analyze.open', 'analyze.toggle', 'analyze.all-on', 'analyze.weak', 'analyze.addressing', 'trace.open', 'trace.exit', 'focus.window', 'focus.exit']);
  assert.match(whole, /<button id="btn-analyze" type="button" role="menuitem" data-command="analyze\.open"[^>]*><span class="mi-label">Open Analyze<\/span><span class="mi-hint">Shift\+A<\/span><\/button>/);
  assert.match(whole, /<button id="btn-an-toggle" type="button" role="menuitem" data-command="analyze\.toggle"[^>]*><span class="mi-label">Turn selection off<\/span><span class="mi-hint">Space<\/span>/);
  assert.match(whole, /<button id="btn-an-allon" type="button" role="menuitem" data-command="analyze\.all-on"[^>]*><span class="mi-label">Turn all back on<\/span><span class="mi-hint">Shift\+Space<\/span>/);
  assert.match(whole, /<button id="btn-addressing" type="button" role="menuitem" data-command="analyze\.addressing" title="Open or create a model first" disabled><span class="mi-label">Addressing<\/span><span class="mi-hint">I<\/span><\/button>/);
  assert.match(whole, /<button id="btn-trace" type="button" role="menuitem" data-command="trace\.open"[^>]*><span class="mi-label">Trace path…<\/span><span class="mi-hint">T<\/span>/);
  assert.match(whole, /<button id="btn-trace-exit" type="button" role="menuitem" data-command="trace\.exit"[^>]*><span class="mi-label">Clear path trace<\/span>/);
  assert.match(whole, /<button id="btn-weak" type="button" role="menuitem" data-command="analyze\.weak"[^>]*><span class="mi-label">Weak spots<\/span><\/button>/);
  // no overview page, no resilience or design-review entries: the one view holds them
  assert.doesNotMatch(whole, /analyze\.(overview|spof|outage|capacity|checks|findings|diagnose)/);
  assert.deepEqual([...whole.matchAll(/<div class="menu-title" role="presentation">([^<]*)<\/div>/g)].map((m) => m[1]), []);
  // focus mode: a tool window of every workspace (a dialog), and its exit
  assert.match(header, /<button id="btn-focus" type="button" role="menuitem" data-command="focus\.window" aria-haspopup="dialog"[^>]*><span class="mi-label">Focus…<\/span><span class="mi-hint">Shift\+F<\/span>/);
  assert.match(header, /<button id="btn-focus-exit" type="button" role="menuitem" data-command="focus\.exit"[^>]*><span class="mi-label">Exit focus<\/span>/);
  // (an entry that opens the workspace is no dialog: only Focus… says it opens one)
  assert.deepEqual([...whole.matchAll(/data-command="([^"]+)"[^>]*aria-haspopup="dialog"|aria-haspopup="dialog"[^>]*data-command="([^"]+)"/g)].map((m) => m[1] || m[2]), ['focus.window']);
  assert.match(header, /<button id="analyze-btn"[^>]*title="Analyze: questions about the architecture the model describes, answered with their evidence"/);
  // … but no simulation: Analyze is "what is", the model as written
  assert.doesNotMatch(whole, /data-command="sim\./);
  // Simulate ("what if", a state that never changes the model) is the menu right after it
  const sim = /<div id="simulate-menu" class="dropdown menu" role="menu" aria-label="Simulate" hidden>([\s\S]*?)\n    <\/div>/.exec(header)[1];
  // the protocol simulation (a dialog), the saved experiments (a workspace: run on demand), and Exit simulation; no scenarios, no X, no steps
  assert.deepEqual([...sim.matchAll(/data-command="([^"]+)"/g)].map((m) => m[1]), ['sim.start', 'sim.experiments', 'sim.exit']);
  assert.match(sim, /<button id="btn-experiments" type="button" role="menuitem" data-command="sim\.experiments"[^>]*><span class="mi-label">Experiments…<\/span>/);
  assert.doesNotMatch(sim, /data-command="sim\.experiments" aria-haspopup/, 'Experiments opens a workspace, not a dialog');
  assert.match(sim, /<button id="btn-sim-start" type="button" role="menuitem" data-command="sim\.start" aria-haspopup="dialog"[^>]*><span class="mi-label">Start simulation…<\/span>/);
  assert.match(sim, /<button id="btn-sim-exit" type="button" role="menuitem" data-command="sim\.exit"[^>]*><span class="mi-label">Exit simulation<\/span>/);
  const cmds = readFileSync(join(root, 'src', 'ui', 'commands.ts'), 'utf8');
  assert.match(cmds, /id: 'analyze\.open',\s+label: 'Open Analyze',\s+group: 'Analyze',[\s\S]{0,200}keys: \{ combos: \[\{ key: 'A', shift: true \}\] \},/);
  assert.match(cmds, /id: 'analyze\.weak',\s+label: 'Weak spots',\s+group: 'Analyze',/);
  assert.doesNotMatch(cmds, /id: 'sim\.spof'/);
  assert.match(cmds, /id: 'analyze\.addressing',[\s\S]{0,120}keys: \{ combos: \[\{ key: 'i' \}\] \},[\s\S]{0,400}state: \(app\) => needDevices\(app,/);
});

test('File → Open example: each example by its human title with a one-line subtitle (ux2-menus)', () => {
  const { EXAMPLES } = load('generated/examples.js');
  const { exampleInfo } = load('ui/examples.js');
  const infos = EXAMPLES.map(exampleInfo);
  assert.equal(infos.length, EXAMPLES.length);
  infos.forEach((i, n) => {
    assert.ok(i.title && i.title !== EXAMPLES[n].name, `${EXAMPLES[n].name}: a title, not the file name`);
    assert.ok(i.subtitle.length > 0 && i.subtitle.length <= 90 && !/\n/.test(i.subtitle), `${EXAMPLES[n].name}: one-line subtitle "${i.subtitle}"`);
  });
  assert.deepEqual(exampleInfo({ name: 'x.yaml', text: 'netatlas: 1\ntitle: Enterprise campus — three tiers and Wi-Fi\n' }), { title: 'Enterprise campus', subtitle: 'Three tiers and Wi-Fi' });
  assert.deepEqual(exampleInfo({ name: 'x.yaml', text: 'title: Cross-domain boundary (protocol break)\n' }), { title: 'Cross-domain boundary', subtitle: 'Protocol break' });
  assert.deepEqual(exampleInfo({ name: 'x.yaml', text: 'netatlas: 1\n' }), { title: 'x.yaml', subtitle: '' });
});

test('the examples are grouped by category, in the categories’ order and catalog order inside; the number stays the catalog’s', () => {
  const { EXAMPLES, EXAMPLE_CATEGORIES } = load('generated/examples.js');
  const { exampleGroups } = load('ui/examples.js');
  const groups = exampleGroups();
  assert.deepEqual(groups.map((g) => [g.id, g.label]), EXAMPLE_CATEGORIES.map((c) => [c.id, c.label]));
  const all = groups.flatMap((g) => g.items);
  // every example exactly once, with its own number and in its own category
  assert.deepEqual(all.map((x) => x.index).sort((a, b) => a - b), EXAMPLES.map((_, i) => i));
  for (const x of all) assert.equal(x.example, EXAMPLES[x.index]);
  for (const g of groups) {
    assert.ok(g.items.length > 0, `${g.id}: not empty`);
    assert.ok(g.items.every((x, n) => x.example.category === g.id && (n === 0 || x.index > g.items[n - 1].index)), g.id);
  }
  // the command palette offers them in the same order, each found by its category; its id keeps the number
  const commands = load('ui/commands.js').buildCommands().filter((c) => c.group === 'Example');
  assert.deepEqual(commands.map((c) => c.id), all.map((x) => `example.${x.index}`));
  const labels = groups.flatMap((g) => g.items.map(() => g.label));
  commands.forEach((c, n) => assert.ok(c.keywords.includes(labels[n]), `${c.id}: ${labels[n]}`));
});

test('no id is used twice in the page’s markup', () => {
  const ids = [...readFileSync(join(root, 'src', 'index.html'), 'utf8').matchAll(/\sid="([^"]+)"/g)].map((m) => m[1]);
  assert.ok(ids.length > 100);
  assert.deepEqual(ids.filter((x, i) => ids.indexOf(x) !== i), []);
});
