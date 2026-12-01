// The layout status (which Auto-arrange option a view shows) never computes
// an auto-arrangement of a large view on the edit path: what App.updateLayoutStatus
// reads synchronously (ModelDoc.viewSize, arrangedWithKnown, layoutStatusKnown)
// only compares positions already computed; a missing result is "pending" until
// settleLayoutStatus computes it, and then the status is exactly what
// layoutStatus / arrangedWith say. Small views (every example) are settled at
// once by the UI, so they never show "pending".
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { load, example, exampleNames } from './helpers.mjs';

const { ModelDoc } = load('editor/document.js');
const { Session } = load('diagram/session.js');
const LS = load('ui/layout-status.js');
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

test('every example is small enough that the UI settles its status at once (the self-test’s own 96-device model is not: see below)', () => {
  const limit = LS.SYNC_STATUS_NODES;
  for (const f of exampleNames) {
    const doc = ModelDoc.fromText(example(f), f, 'file').doc;
    for (const v of VIEWS) assert.ok(doc.viewSize(v) <= limit, `${f} ${v}: ${doc.viewSize(v)} nodes`);
  }
});

/** The browser self-test's own large model (src/app/selftest.ts, "a large diagram: 96 devices in 8 groups"): above SYNC_STATUS_NODES. */
function selfTestLarge() {
  const lines = ['netatlas: 1', 'title: Large network with many devices', 'groups:'];
  for (let g = 0; g < 8; g++) lines.push(`  - {id: site-${g}, label: Site number ${g} with a long descriptive name, kind: site}`);
  lines.push('devices:');
  for (let g = 0; g < 8; g++)
    for (let n = 0; n < 12; n++) {
      const r = n === 0 ? '' : 'routed: true, ';
      lines.push(`  - id: d${g}-${n}`, `    label: Device ${n} of site ${g}`, `    type: ${n === 0 ? 'router' : 'switch'}`, ...(n === 0 ? [] : ['    layer3: true']), `    group: site-${g}`, '    interfaces:', `      - {id: up, ${r}ip: 10.${g}.0.${n + 1}/24}`, `      - {id: down${r ? ', routed: true' : ''}}`, `      - {id: wan${r ? ', routed: true' : ''}}`);
      lines.push('    logical_interfaces:', `      - {id: lo0, type: loopback, ip: 10.255.${g}.${n + 1}/32}`);
    }
  lines.push('links:');
  for (let g = 0; g < 8; g++) {
    // (exactly as the self-test writes it: several cables on one port, so the model it loads has errors)
    for (let n = 1; n < 12; n++) lines.push(`  - {id: l${g}-${n}, a: "d${g}-${n}:up", b: "d${g}-${n - 1}:${n === 1 ? 'down' : 'down'}", speed: 10G}`.replace(`d${g}-${n - 1}:down`, n % 3 === 1 ? `d${g}-0:down` : `d${g}-${n - 1}:down`));
    lines.push(`  - {id: wan-${g}, a: "d${g}-0:wan", b: "d${(g + 1) % 8}-0:up", speed: 100G, label: backbone ${g}}`);
  }
  lines.push('networks:');
  for (let g = 0; g < 8; g++) lines.push(`  - {id: net-${g}, label: Site ${g} access, cidr: 10.${g}.0.0/24, vlan: ${100 + g}}`);
  lines.push('  - {id: net-lo, label: Loopbacks, cidr: 10.255.0.0/16}');
  return lines.join('\n') + '\n';
}

/** Fake timers: what is armed, run by hand. */
function fakeTimers() {
  const armed = [];
  return { armed, set: (fn) => (armed.push(fn), armed.length), clear: () => armed.splice(0), fire: () => armed.splice(0).forEach((fn) => fn()) };
}

test('the status timer ends every pending state after one run: a request from inside its own run is not taken, so it can never re-arm itself', () => {
  const t = fakeTimers();
  // a run that asks again (as a status that stayed pending would): before the fix the App's timer re-armed itself here, forever
  let timer;
  timer = new LS.LayoutStatusTimer(() => timer.request(), t);
  timer.request();
  timer.request();
  assert.equal(t.armed.length, 1, 'one settling armed at most');
  t.fire();
  assert.equal(timer.runs, 1);
  assert.equal(t.armed.length, 0, 'its own run armed nothing');
  assert.equal(timer.armed, false);
  // a later request (a new edit) arms one again; cancel drops it
  timer.request();
  assert.equal(timer.armed, true);
  timer.cancel();
  assert.equal(timer.armed, false);
});

test('the self-test’s 96-device model: pending at first in both views (complete and filtered), and one exact settling of the view on screen ends it', () => {
  const doc = ModelDoc.fromText(selfTestLarge(), 'large-network.yaml', 'file').doc;
  assert.ok(doc.result.model && doc.result.model.devices.length === 96, 'drawn although it has errors, as in the self-test');
  const s = new Session(doc.result.model);
  for (const v of VIEWS) assert.ok(doc.viewSize(v) > LS.SYNC_STATUS_NODES, `${v}: ${doc.viewSize(v)} nodes`);
  for (const filtered of [false, true]) {
    if (filtered) s.setDevices(doc.result.model.devices.slice(0, 80).map((d) => d.id));
    for (const v of VIEWS) {
      s.setView(v);
      const shown = LS.viewLayoutStatus(doc, s, v, false);
      assert.equal(shown.pending, true, `${v}${filtered ? ' filtered' : ''}: pending before it is settled`);
      const exact = LS.viewLayoutStatus(doc, s, v, true);
      assert.equal(exact.pending, false);
      assert.notEqual(exact.status, 'pending');
      // and from then on known without computing
      assert.deepEqual(LS.viewLayoutStatus(doc, s, v, false), exact, `${v}${filtered ? ' filtered' : ''}`);
    }
  }
});

test('exact never answers pending, even if settling left a strategy unknown (a defect would otherwise re-arm the timer forever)', () => {
  // a document that never learns anything: every strategy stays unknown
  const stuck = { viewSize: () => 500, settleLayoutStatus: () => {}, arrangedWithKnown: () => ({ matches: [], unknown: ['default', 'compact'] }), layoutStatusKnown: () => 'pending' };
  const s = { isFiltered: () => false };
  assert.equal(LS.viewLayoutStatus(stuck, s, 'physical', false).pending, true);
  assert.deepEqual(LS.viewLayoutStatus(stuck, s, 'physical', true), { status: 'manual', matches: [], pending: false });
  const fs = { isFiltered: () => true, filteredViewSize: () => 500, settleFiltered: () => {}, filteredArrangedWithKnown: () => ({ matches: [], unknown: ['default'] }), filteredStatusKnown: () => 'pending' };
  assert.deepEqual(LS.viewLayoutStatus(stuck, fs, 'logical', true), { status: 'manual', matches: [], pending: false });
});
