// The layout status (which Auto-arrange option a view shows) never computes
// an auto-arrangement of a large view on the edit path: what App.updateLayoutStatus
// reads synchronously (ModelDoc.viewSize, arrangedWithKnown, layoutStatusKnown)
// only compares positions already computed; a missing result is "pending" until
// settleLayoutStatus computes it, and then the status is exactly what
// layoutStatus / arrangedWith say. Small views (every example) are settled at
// once by the UI, so they never show "pending".
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { load, root, example, exampleNames } from './helpers.mjs';

const { ModelDoc } = load('editor/document.js');
const { Session } = load('diagram/session.js');
const VIEWS = ['physical', 'logical'];

/** About 300 devices: sites with a router, a switch and servers, an OSPF ring between the routers, addresses and default routes. */
function bigModel(sites = 25, per = 10) {
  let y = 'netatlas: 1\ntitle: layout status cost\ngroups:\n';
  for (let s = 0; s < sites; s++) y += `  - {id: s${s}, label: Site ${s}, kind: site}\n`;
  y += 'networks:\n';
  for (let s = 0; s < sites; s++) y += `  - {id: lan${s}, cidr: 10.0.${s}.0/24}\n  - {id: wan${s}, cidr: 172.16.${s}.0/30}\n`;
  y += 'devices:\n';
  const links = [];
  for (let s = 0; s < sites; s++) {
    y += `  - {id: r${s}, type: router, group: s${s}, router_id: 10.255.0.${s + 1}, protocols: {ospf: {}}, interfaces: [{id: lan, ip: 10.0.${s}.1/24}, {id: w0, ip: 172.16.${s}.1/30}, {id: w1, ip: 172.16.${(s + sites - 1) % sites}.2/30}]}\n`;
    y += `  - {id: sw${s}, type: switch, group: s${s}, interfaces: [${Array.from({ length: per + 1 }, (_, p) => `{id: p${p}, vlans: 1}`).join(', ')}]}\n`;
    links.push([`r${s}:lan`, `sw${s}:p0`], [`r${s}:w0`, `r${(s + 1) % sites}:w1`]);
    for (let h = 0; h < per; h++) {
      y += `  - {id: h${s}-${h}, type: server, group: s${s}, interfaces: [{id: e0, ip: 10.0.${s}.${10 + h}/24}], routes: [{prefix: 0.0.0.0/0, via: 10.0.${s}.1}]}\n`;
      links.push([`h${s}-${h}:e0`, `sw${s}:p${h + 1}`]);
    }
  }
  y += 'links:\n' + links.map(([a, b], i) => `  - {id: l${i}, a: "${a}", b: "${b}"}`).join('\n') + '\n';
  y += 'relations:\n';
  for (let s = 0; s < sites; s++) y += `  - {id: o${s}, protocol: ospf, endpoints: [r${s}:w0, r${(s + 1) % sites}:w1]}\n`;
  return y;
}

/** What App.updateLayoutStatus reads for a large view: no auto-arrangement is computed here. */
function readKnown(doc) {
  return VIEWS.map((v) => ({ size: doc.viewSize(v), status: doc.layoutStatusKnown(v), known: doc.arrangedWithKnown(v) }));
}

test('about 300 devices, a stored layout, one label edit: the status update computes no layout and takes well under 100 ms; settled, it is exactly the status computed from scratch', () => {
  const doc = ModelDoc.fromText(bigModel(), 'big.yaml', 'file').doc;
  assert.deepEqual(doc.result.errors, []);
  assert.ok(doc.result.model.devices.length >= 300, String(doc.result.model.devices.length));
  doc.arrange(VIEWS, 'default');
  assert.ok(VIEWS.every((v) => doc.hasStoredLayout(v)));
  // the edit: a longer label makes its box larger, so the layout signature changes and no result computed so far applies
  const di = doc.result.model.devices.findIndex((d) => d.id === 'h0-0');
  doc.setText(['devices', di, 'label'], 'a much longer label for the first server of site zero');
  const runs = doc.layoutRuns;
  const t0 = performance.now();
  const known = readKnown(doc);
  const ms = performance.now() - t0;
  // the work counter: nothing was arranged; the time budget is generous (it takes a few milliseconds)
  assert.equal(doc.layoutRuns, runs, 'no auto-arrangement on the synchronous path');
  assert.ok(ms < 100, `${ms.toFixed(1)} ms`);
  for (const k of known) {
    assert.ok(k.size > 40, `a large view (${k.size} nodes) is not settled at once by the UI`);
    assert.equal(k.status, 'pending');
    assert.deepEqual(k.known.matches, []);
    assert.deepEqual(k.known.unknown, ['default', 'compact'], 'the strategies of the standard routing are undecided');
  }
  // settling computes what is missing: Default and Compact of each view, each once (Compact from the Default it keeps)
  for (const v of VIEWS) doc.settleLayoutStatus(v);
  assert.equal(doc.layoutRuns, runs + 4);
  const settled = VIEWS.map((v) => [doc.layoutStatusKnown(v), doc.arrangedWithKnown(v)]);
  assert.ok(settled.every(([, k]) => k.unknown.length === 0));
  // exactly what the status is from scratch (a fresh document of the same text, nothing cached)
  const fresh = ModelDoc.fromText(doc.exportText(), 'big.yaml', 'file').doc;
  assert.deepEqual(settled, VIEWS.map((v) => [fresh.layoutStatus(v), { matches: fresh.arrangedWith(v), unknown: [] }]));
  assert.deepEqual(settled.map(([s]) => s), ['edited', 'edited']);
  // undo: the arranged model's results are still kept (per layout signature), so its status is known at once, without computing
  doc.undo();
  const before = doc.layoutRuns;
  assert.deepEqual(VIEWS.map((v) => [doc.layoutStatusKnown(v), doc.arrangedWithKnown(v).matches]), [['auto', ['default']], ['auto', ['default']]]);
  assert.equal(doc.layoutRuns, before);
});

test('a large filtered view: its status is pending until settled, then exactly filteredArrangedWith; each strategy computed once', () => {
  const doc = ModelDoc.fromText(bigModel(), 'big.yaml', 'file').doc;
  const s = new Session(doc.result.model);
  assert.ok(s.setDevices(doc.result.model.devices.map((d) => d.id).filter((id) => !/^h0-/.test(id))));
  s.setView('physical');
  s.positionsFor('physical'); // drawn: the filtered view is arranged (Default) when it is first shown
  const runs = s.layoutRuns;
  const k = s.filteredArrangedWithKnown('physical');
  assert.equal(s.layoutRuns, runs, 'reading what is known computes nothing');
  assert.ok(s.filteredViewSize('physical') > 40);
  // Default is known from drawing it; Compact is not computed yet, and Default already matching makes the status auto
  assert.deepEqual(k, { matches: ['default'], unknown: ['compact'] });
  assert.equal(s.filteredStatusKnown('physical'), 'auto');
  s.settleFiltered('physical');
  assert.equal(s.layoutRuns, runs + 1, 'Compact from the Default kept');
  assert.deepEqual(s.filteredArrangedWithKnown('physical').unknown, []);
  assert.deepEqual(s.filteredArrangedWithKnown('physical').matches, s.filteredArrangedWith('physical'));
  assert.equal(s.layoutRuns, runs + 1);
});

test('every example is small enough that the UI settles its status at once (no pending state in the self-test)', () => {
  const m = /const SYNC_STATUS_NODES = (\d+);/.exec(readFileSync(join(root, 'src', 'ui', 'app.ts'), 'utf8'));
  assert.ok(m, 'SYNC_STATUS_NODES in src/ui/app.ts');
  const limit = Number(m[1]);
  for (const f of exampleNames) {
    const doc = ModelDoc.fromText(example(f), f, 'file').doc;
    for (const v of VIEWS) assert.ok(doc.viewSize(v) <= limit, `${f} ${v}: ${doc.viewSize(v)} nodes`);
  }
});
