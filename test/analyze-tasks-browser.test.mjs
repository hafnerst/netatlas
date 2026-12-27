// The Analyze workspace as investigations, with real input (headless Chrome/Edge/Chromium through the DevTools protocol;
// skipped without one): each test is a question asked, its answer understood, its evidence inspected and a next step
// taken — not the existence of controls. The path trace: an application's communication found and checked; an
// indeterminate configured-model answer; a test prepared without sending it; a matching observation attached; a policy
// decision inspected and returned from; evidence opened in a narrow window. The one view: an addressing conflict
// found without leaving it; the path trace and the one view switched without losing a result. Then the layouts (desktop,
// laptop, narrow, 200 %) in both themes: no sideways page scroll, the answer and its actions usable, the evidence panel
// naming what it describes, visible focus. These checks are not a full accessibility audit.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { root } from './helpers.mjs';
import { findBrowser } from '../scripts/browser-selftest.mjs';
import { openPage } from '../scripts/cdp.mjs';

const url = pathToFileURL(join(root, 'build', 'netatlas-test.html')).href;
const skip = findBrowser() ? false : 'no Chromium-based browser found (set NETATLAS_BROWSER)';

// pc's application asks srv/web over TCP 80; fw denies it (row cm-1)
const APP = `netatlas: 1
title: Analyze tasks
devices:
  - id: pc
    type: endpoint
    interfaces: [{id: eth0, ip: 10.0.1.10/24}]
    routes: [{prefix: 0.0.0.0/0, via: 10.0.1.1}]
    services: {applications: [{id: get, name: Get, profile: tcp_client, peer: "srv/web"}]}
  - id: fw
    type: firewall
    interfaces: [{id: in, ip: 10.0.1.1/24}, {id: out, ip: 10.0.2.1/24}]
    policy: {enabled: true, default_action: allow, filter_groups: [{name: all, bind: [{at: ANY, dir: in}]}]}
    communication_matrix:
      - {id: cm-1, s-host: ANY, s-ip: ANY, s-port: ANY, d-host: ANY, d-ip: ANY, d-port: "80", p-type: TCP, dir: UNI, action: DENY, ingress: ANY, egress: ANY, description: no web, filter-group: all, source: test}
      - {id: cm-2, s-host: ANY, s-ip: ANY, d-host: ANY, d-ip: ANY, p-type: ICMP, p-option-type: ANY, p-option-code: ANY, dir: UNI, action: ACCEPT, ingress: ANY, egress: ANY, description: ping, filter-group: all, source: test}
  - id: srv
    type: server
    interfaces: [{id: eth0, ip: 10.0.2.10/24}]
    routes: [{prefix: 0.0.0.0/0, via: 10.0.2.1}]
    services: {applications: [{id: web, name: Web, profile: tcp_server, port: 80}]}
links:
  - {id: l1, a: "pc:eth0", b: "fw:in"}
  - {id: l2, a: "fw:out", b: "srv:eth0"}
`;

// two hosts with the same address on one switched segment: a confirmed conflict
const CONFLICT = `netatlas: 1
title: Address conflict
devices:
  - {id: a, type: endpoint, interfaces: [{id: e0, ip: 10.0.0.5/24}]}
  - {id: b, type: endpoint, interfaces: [{id: e0, ip: 10.0.0.5/24}]}
  - {id: c, type: endpoint, interfaces: [{id: e0, ip: 10.0.0.7/24}]}
  - id: sw
    type: switch
    interfaces: [{id: p1}, {id: p2}, {id: p3}]
networks:
  - {id: lan, label: LAN, cidr: 10.0.0.0/24}
links:
  - {id: l1, a: "a:e0", b: "sw:p1"}
  - {id: l2, a: "b:e0", b: "sw:p2"}
  - {id: l3, a: "c:e0", b: "sw:p3"}
`;

async function waitReady(page) {
  for (let i = 0; i < 100; i++) {
    await new Promise((r) => setTimeout(r, 100));
    try {
      if (await page.eval(`document.readyState === 'complete' && !!window.netatlas`)) return;
    } catch (e) {
      /* navigating */
    }
  }
}

// a real click on an element, scrolled into view first (the panels scroll on their own)
async function press(page, sel) {
  // (the selector is passed as a value: no page code is built from it)
  await page.call((s) => {
    const e = document.querySelector(s);
    if (!e) throw new Error('nothing matches ' + s);
    e.scrollIntoView({ block: 'center' });
    return true;
  }, sel);
  await page.settle(40);
  await page.click(sel);
}

// what the evidence panel says it describes, and what has the keyboard
const EV = `(() => { const d = document.querySelector('#ws-an-right #an-detail'); const a = document.activeElement; return { kind: d ? d.getAttribute('data-ev-kind') : null, title: (document.getElementById('an-ev-h') || { textContent: '' }).textContent, ctx: (document.querySelector('#ws-an-right [data-an-ev-ctx]') || { textContent: '' }).textContent, sel: netatlas.analyzeSelection(), task: netatlas.analyzeTask(), active: a.id || a.getAttribute('data-an-item') || a.tagName, tab: document.body.getAttribute('data-panel-tab') }; })()`;
const SIM = `(() => { const c = netatlas.simController(); return JSON.stringify({ t: c ? c.sim.now : null, acts: c ? c.sim.actionCount : null, tests: c ? c.sim.tests().length : null }); })()`;

test('Communication: an application’s communication found and checked; an indeterminate answer understood; a test prepared without sending; a matching observation attached; a policy decision inspected and returned from', { skip, timeout: 240000 }, async () => {
  const page = await openPage(url, { width: 1440, height: 900 });
  try {
    await waitReady(page);
    // (1) find an application's communication in the path trace and check it: the binding is said, the answer once
    await page.eval(`localStorage.clear(), netatlas.loadExampleNamed('ot-network.yaml'), netatlas.runCommand('trace.open'), true`);
    await page.settle(200);
    assert.equal(await page.eval(`netatlas.analyzeTask()`), 'communication');
    await page.click('#trace-from');
    const opts = await page.eval(`Array.from(document.querySelectorAll('.trace-form [role="option"]')).filter((o) => /^hmi/.test(o.getAttribute('data-value'))).map((o) => o.textContent)`);
    assert.ok(opts.some((o) => /^hmi\/poll Application/.test(o)) && opts.some((o) => /^hmi:\S+ Interface/.test(o)), 'the ends are searchable by kind: ' + opts.join(' | '));
    await page.eval(`document.getElementById('trace-from').focus(), true`);
    await page.type('hmi/poll');
    assert.match(await page.eval(`document.getElementById('trace-from-bind').textContent`), /^Binding: application .* on hmi, from its bind interface; with To empty, to its configured peer/);
    assert.match(await page.eval(`document.getElementById('trace-to-bind').textContent`), /configured peer/);
    // (Enter in the field: the form's one primary action, Trace path)
    await page.key('Enter', 'Enter', 13);
    await page.settle(150);
    const ans = await page.eval(`({ states: document.querySelectorAll('#ws-an-dock #diag-state').length, state: document.getElementById('diag-state').textContent, est: !!document.getElementById('an-established'), limit: (document.getElementById('an-runtime-limit') || { textContent: '' }).textContent, family: document.getElementById('trace-family').options[0].textContent })`);
    assert.deepEqual([ans.states, ans.state, ans.est], [1, '✓ Established', true], 'one answer, then what is established');
    assert.match(ans.limit, /^Runtime limitation: /);
    assert.equal(ans.family, 'Automatic family');
    const ev1 = await page.eval(EV);
    assert.equal(ev1.kind, 'Path', 'the default evidence is the main path, not the runtime limitation');
    assert.match(ev1.ctx, /^Configured model · Selected endpoints · computed \d\d:\d\d:\d\d$/);
    // (2) an indeterminate configured-model answer: the evidence that needs attention first, not the runtime limitation
    await page.eval(`netatlas.loadExampleNamed('private-house.yaml'), netatlas.runCommand('trace.open'), netatlas.setTraceForm({ from: 'laptop', to: 'nas', service: '', family: '' }), netatlas.runTrace(), true`);
    await page.settle(200);
    const ind = await page.eval(EV);
    assert.equal(await page.eval(`document.getElementById('diag-state').textContent`), '? Not established');
    assert.equal(ind.sel, 'layer:address', 'the layer that needs attention is the evidence shown');
    assert.match(await page.eval(`document.getElementById('an-detail').textContent`), /DHCP at runtime/);
    assert.ok(await page.eval(`!!document.getElementById('an-runtime-limit')`), 'the runtime limitation stays visible in the summary');
    // (3) prepare a test without sending it: the simulation's clock, actions and tests unchanged
    await page.eval(`netatlas.loadText(${JSON.stringify(APP)}, 'tasks.yaml'), netatlas.startProtocolSimulation({ params: {} }), netatlas.simController().setPlaying(false), netatlas.simController().runTo(5000), netatlas.simController().refresh(true), true`);
    await page.settle(150);
    await page.eval(`netatlas.select('device:pc', true), netatlas.runCommand('analyze.diagnose'), true`);
    await page.settle(200);
    assert.equal(await page.eval(`document.getElementById('diag').getAttribute('data-state')`), 'blocked');
    const s0 = await page.eval(SIM);
    const prep = await page.eval(`document.getElementById('trace-handoff').textContent`);
    assert.equal(prep, 'Prepare modeled test');
    await press(page, '#trace-handoff');
    assert.equal(await page.eval(SIM), s0, 'preparing sends nothing and moves no clock');
    // (4) attach a matching observation: the application's own run, said as a recorded runtime exchange
    await page.eval(`(() => { const c = netatlas.simController(); const a = c.sim.actApp('pc', 'get', 'event'); if (a.error) throw new Error(a.error); c.runTo(c.sim.now + 6000); c.refresh(true); return true; })()`);
    await page.settle(100);
    await press(page, '#trace-compare');
    await page.settle(150);
    const rt = await page.eval(`({ outcome: document.getElementById('diag-runtime').getAttribute('data-outcome'), ctx: document.querySelector('#ws-an-left .an-ctx-line').textContent, run: document.getElementById('diag-question').textContent })`);
    assert.equal(rt.outcome, 'failed');
    assert.match(rt.ctx, /Recorded runtime exchange: application run #\d+ of pc\/get/);
    // (5) the deciding rule: inspected in the evidence panel, read-only, the rule marked; Close returns to where it was chosen
    const ruleBtn = `#diag-next [data-diag-act="goto"][data-diag-ref^="policy:"]`;
    assert.match(await page.eval(`document.querySelector('${ruleBtn}').textContent`), /^Inspect deciding rule/);
    const s1 = await page.eval(SIM);
    await page.eval(`document.querySelector('${ruleBtn}').focus(), true`);
    await page.key('Enter', 'Enter', 13);
    await page.settle(120);
    const rule = await page.eval(`(() => { const b = document.getElementById('diag-rule'); return { kind: document.getElementById('an-detail').getAttribute('data-ev-kind'), focus: document.activeElement === b, on: Array.from(b.querySelectorAll('li[aria-current="true"]')).map((x) => x.getAttribute('data-rule')) }; })()`);
    assert.deepEqual(rule, { kind: 'Policy decision', focus: true, on: ['1'] });
    await page.key('Escape', 'Escape', 27);
    await page.settle(100);
    assert.equal(await page.eval(`document.activeElement.getAttribute('data-diag-ref')`), (await page.eval(`document.querySelector('${ruleBtn}').getAttribute('data-diag-ref')`)), 'Escape lets the evidence go; the focus is back on the action it was opened from');
    assert.equal(await page.eval(SIM), s1, 'inspecting evidence moves no clock and sends nothing');
  } finally {
    await page.close();
  }
});

test('The one view: an addressing conflict found without leaving it; the path trace and the one view switched without losing a result', { skip, timeout: 240000 }, async () => {
  const page = await openPage(url, { width: 1440, height: 900 });
  try {
    await waitReady(page);
    // (9) a conflict: Conflicts shows it with its owners; networks are collapsed until opened; nothing is said free in the real network
    await page.eval(`localStorage.clear(), netatlas.loadText(${JSON.stringify(CONFLICT)}, 'conflict.yaml'), netatlas.runCommand('analyze.addressing'), true`);
    await page.settle(150);
    assert.equal(await page.eval(`netatlas.analyzeTask()`), 'analyze');
    assert.equal(await page.eval(`document.querySelector('.addr-row[data-addr-net="lan"]').getAttribute('aria-expanded')`), 'false', 'a network is collapsed by default');
    await page.click('[data-addr-issue="conflicts"]');
    assert.equal(await page.eval(`document.querySelector('[data-addr-issue="conflicts"]').getAttribute('aria-checked')`), 'true');
    assert.match(await page.eval(`document.getElementById('addr-summary').textContent`), /1 confirmed conflict/);
    assert.match(await page.eval(`document.querySelector('#ws-an-dock [data-addr-list="duplicates"]').textContent`), /Conflict: 10\.0\.0\.5[\s\S]*a:e0, b:e0/);
    await page.click('[data-addr-issue="all"]');
    await press(page, '#ws-an-dock tr[data-addr-net="lan"] td:nth-child(2)');
    assert.equal(await page.eval(`document.querySelector('.addr-row[data-addr-net="lan"]').getAttribute('aria-expanded')`), 'true');
    assert.match(await page.eval(`document.getElementById('addr-m-default-lan').textContent`), /10\.0\.0\.5\/24[\s\S]*10\.0\.0\.7\/24/, 'every host with its address');
    // (10) a result in the path trace with a hop selected; the one view; back: the same result and the same hop
    await page.eval(`netatlas.runCommand('trace.open'), netatlas.setTraceForm({ from: 'a', to: 'c' }), netatlas.runTrace(), true`);
    await page.settle(150);
    const hop = await page.eval(`document.querySelector('#ws-an-dock .why-btn[data-an-item]').getAttribute('data-an-item')`);
    await press(page, `#ws-an-dock .why-btn[data-an-item="${hop}"]`);
    assert.equal(await page.eval(`netatlas.analyzeSelection()`), hop);
    const run0 = await page.eval(`netatlas.currentTrace().check.headline`);
    await press(page, '#an-to-view');
    assert.equal(await page.eval(`netatlas.analyzeTask()`), 'analyze');
    await page.eval(`netatlas.runCommand('trace.open'), true`);
    await page.settle(100);
    assert.deepEqual([await page.eval(`netatlas.analyzeSelection()`), await page.eval(`netatlas.currentTrace().check.headline`)], [hop, run0], 'the path trace: the same result, the same item');
  } finally {
    await page.close();
  }
});

test('(11) evidence in a narrow window: one surface at a time; selecting an item reveals the evidence with its heading focused; Close returns to the results and the item', { skip, timeout: 180000 }, async () => {
  const page = await openPage(url, { width: 600, height: 800 });
  try {
    await waitReady(page);
    await page.eval(`localStorage.clear(), netatlas.loadExampleNamed('private-house.yaml'), netatlas.runCommand('trace.open'), true`);
    await page.settle(150);
    const tabs = await page.eval(`Array.from(document.querySelectorAll('#sim-paneltabs [role="tab"]')).filter((t) => t.getClientRects().length).sort((a, b) => getComputedStyle(a).order - getComputedStyle(b).order).map((t) => t.textContent)`);
    assert.deepEqual(tabs, ['Question', 'Results', 'Evidence', 'Diagram']);
    await page.eval(`netatlas.runCommand('analyze.open'), true`);
    await page.settle(100);
    const viewTabs = await page.eval(`Array.from(document.querySelectorAll('#sim-paneltabs [role="tab"]')).filter((t) => t.getClientRects().length).sort((a, b) => getComputedStyle(a).order - getComputedStyle(b).order).map((t) => t.textContent)`);
    assert.deepEqual(viewTabs, ['On / off', 'Diagram', 'What breaks', 'Addressing'], 'the one view: its three panes and the diagram are the tabs, in this order (the path trace keeps its own order)');
    await page.eval(`netatlas.runCommand('trace.open'), true`);
    await page.settle(100);
    assert.equal(await page.eval(`document.body.getAttribute('data-panel-tab')`), 'setup', 'the question first');
    await page.eval(`netatlas.setTraceForm({ from: 'laptop', to: 'nas' }), true`);
    await page.click('#trace-go');
    await page.settle(120);
    assert.equal(await page.eval(`document.body.getAttribute('data-panel-tab')`), 'results', 'the answer comes into view');
    const item = await page.eval(`document.querySelector('#ws-an-dock .an-pick[data-an-item^="layer:path"]').getAttribute('data-an-item')`);
    await page.eval(`document.querySelector('#ws-an-dock .an-pick[data-an-item="${item}"]').focus(), true`);
    await page.key('Enter', 'Enter', 13);
    await page.settle(100);
    const ev = await page.eval(EV);
    assert.deepEqual([ev.tab, ev.sel, ev.kind, ev.active], ['actions', item, 'Communication layer', 'an-detail'], 'the evidence tab, its panel focused (no hidden update)');
    assert.ok(await page.eval(`document.getElementById('an-detail').getBoundingClientRect().height > 0`), 'the evidence is shown, not updated in a hidden panel');
    await press(page, '[data-ev-close]');
    const back = await page.eval(EV);
    assert.deepEqual([back.tab, back.active], ['results', item], 'Close: the results again, the keyboard on the item it was opened from');
    assert.equal(await page.eval(`document.documentElement.scrollWidth - document.documentElement.clientWidth`), 0, 'no sideways page scroll');
  } finally {
    await page.close();
  }
});

test('layouts in both themes (desktop, laptop, narrow, 200 %): the answer and its actions usable without sideways page scroll; the evidence panel names what it describes; focus visible; one layout with a large, steady diagram', { skip, timeout: 300000 }, async () => {
  const page = await openPage(url, { width: 1440, height: 900 });
  try {
    await waitReady(page);
    await page.eval(`localStorage.clear(), netatlas.loadExampleNamed('enterprise-wan.yaml'), true`);
    for (const theme of ['light', 'dark']) {
      await page.eval(`netatlas.theme.set(${JSON.stringify(theme)}), true`);
      for (const [W, H, z] of [[1440, 900, 1], [1280, 720, 1], [600, 800, 1], [1440, 900, 2]]) {
        await page.cmd('Emulation.setDeviceMetricsOverride', { width: Math.round(W / z), height: Math.round(H / z), deviceScaleFactor: z, mobile: false });
        await page.settle(100);
        for (const run of [`netatlas.runCommand('trace.open'), netatlas.setTraceForm({ from: 'hq-fw', to: 'hq-log', service: 'udp/514' }), netatlas.runTrace()`, `netatlas.runCommand('analyze.addressing')`, `netatlas.runCommand('analyze.open'), netatlas.turnOff('device:hq-core1'), netatlas.turnOff('link:' + netatlas.session.model.links[0].id)`, `netatlas.runCommand('analyze.weak')`]) {
          await page.eval(`(${run}, true)`);
          await page.settle(120);
          const where = `${theme} ${W}×${H} ${z * 100}% ${run.slice(0, 40)}`;
          const narrow = await page.eval(`document.getElementById('spt-setup').getClientRects().length > 0`);
          if (narrow) await page.eval(`document.getElementById('spt-results').click(), true`);
          await page.settle(60);
          const g = await page.eval(`(() => { const d = document.documentElement; const head = document.querySelector('#ws-an-dock .an-dock-head h3, #ws-an-dock #an-addr-h'); const dock = document.getElementById('ws-an-dock').getBoundingClientRect(); return { scroll: d.scrollWidth - d.clientWidth, head: head ? head.textContent : '', headIn: !!head && head.getBoundingClientRect().width > 0 && head.getBoundingClientRect().right <= d.clientWidth + 1, dockW: Math.round(dock.width), vw: d.clientWidth }; })()`);
          assert.ok(g.scroll <= 0 && g.headIn, `${where}: ${JSON.stringify(g)}`);
          // the first item of the results shows its evidence, which names what it describes
          const has = await page.eval(`!!document.querySelector('#ws-an-dock [data-an-item]')`);
          if (has) {
            await page.eval(`(() => { const b = document.querySelector('#ws-an-dock .an-pick[data-an-item], #ws-an-dock tr[data-an-item], #ws-an-dock li[data-an-item]'); b.focus(); return true; })()`);
            await page.key('Enter', 'Enter', 13);
            await page.settle(80);
            const ev = await page.eval(EV);
            assert.ok(ev.kind && ev.title && ev.ctx, `${where}: the evidence names its kind, its item and its context ${JSON.stringify(ev)}`);
            const ring = await page.eval(`(() => { const a = document.activeElement; const cs = getComputedStyle(a); return cs.outlineStyle !== 'none' && parseFloat(cs.outlineWidth) >= 1; })()`);
            assert.ok(ring, `${where}: the evidence heading shows the keyboard focus`);
            await page.key('Escape', 'Escape', 27);
            await page.settle(60);
          }
          // every button of the workspace has an accessible name
          const unnamed = await page.eval(`Array.from(document.querySelectorAll('#ws-an-left button, #ws-an-dock button, #ws-an-right button')).filter((b) => !(b.getAttribute('aria-label') || b.textContent || '').trim()).length`);
          assert.equal(unnamed, 0, `${where}: unnamed buttons`);
        }
      }
      // one layout: the diagram is the largest region and its box does not move with the results, the evidence or a task
      await page.cmd('Emulation.setDeviceMetricsOverride', { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false });
      await page.eval(`netatlas.runCommand('analyze.addressing'), true`);
      await page.settle(100);
      assert.equal(await page.eval(`document.querySelectorAll('[data-an-layout]').length`), 0, 'no layout control');
      const box = `(() => { const r = (id) => { const b = document.getElementById(id).getBoundingClientRect(); return Math.round(b.width) + 'x' + Math.round(b.height); }; return r('canvas-wrap') + ' ' + r('outline') + ' ' + r('side') + ' ' + r('sim-dock'); })()`;
      const seen = [await page.eval(box)];
      for (const run of [`netatlas.runCommand('trace.open'), netatlas.setTraceForm({ from: 'hq-fw', to: 'hq-log', service: 'udp/514' }), netatlas.runTrace()`, `netatlas.selectAnalysisItem(document.querySelector('#ws-an-dock [data-an-item]').getAttribute('data-an-item'))`, `netatlas.runCommand('analyze.open')`, `netatlas.runCommand('trace.open')`]) {
        await page.eval(`(${run}, true)`);
        await page.settle(120);
        seen.push(await page.eval(box));
      }
      assert.equal(new Set(seen).size, 1, `${theme}: the panels keep their boxes through a session ${JSON.stringify(seen)}`);
      // the diagram is the largest region, and at least 30 % of the working area, at every size where the panels sit side by side
      const REGIONS = `(() => { const a = (id) => { const b = document.getElementById(id).getBoundingClientRect(); return b.width * b.height; }; const m = document.querySelector('main').getBoundingClientRect(); const c = a('canvas-wrap'); return { share: c / (m.width * m.height), largest: ['sim-dock', 'outline', 'side'].every((id) => c > a(id)), boxes: ['canvas-wrap', 'outline', 'side', 'sim-dock'].map((id) => { const b = document.getElementById(id).getBoundingClientRect(); return Math.round(b.width) + 'x' + Math.round(b.height); }).join(' ') }; })()`;
      for (const [W, H] of [[880, 700], [960, 540], [1024, 768], [1440, 900], [1920, 1080]]) {
        await page.cmd('Emulation.setDeviceMetricsOverride', { width: W, height: H, deviceScaleFactor: 1, mobile: false });
        await page.settle(120);
        const r0 = await page.eval(REGIONS);
        for (const run of [`netatlas.runCommand('trace.open'), netatlas.setTraceForm({ from: 'hq-fw', to: 'hq-log', service: 'udp/514' }), netatlas.runTrace()`, `netatlas.selectAnalysisItem(document.querySelector('#ws-an-dock [data-an-item]').getAttribute('data-an-item'))`]) {
          await page.eval(`(${run}, true)`);
          await page.settle(120);
          const r = await page.eval(REGIONS);
          assert.equal(r.boxes, r0.boxes, `${theme} ${W}×${H}: the boxes keep their size`);
        }
        const r = await page.eval(REGIONS);
        assert.ok(r.largest && r.share >= 0.3, `${theme} ${W}×${H}: the diagram is the largest region and at least 30 % of the area ${JSON.stringify(r)}`);
      }
      // the dock's splitter (window-splitter keys): Home the results' smallest, End their largest
      await page.cmd('Emulation.setDeviceMetricsOverride', { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false });
      await page.settle(120);
      await page.eval(`document.getElementById('dock-splitter').focus(), true`);
      const dockH = `Math.round(document.getElementById('sim-dock').getBoundingClientRect().height)`;
      await page.key('Home', 'Home', 36);
      assert.equal(await page.eval(dockH), await page.eval(`netatlas.dockBounds().min`), 'Home: the results at their smallest');
      await page.key('End', 'End', 35);
      assert.equal(await page.eval(dockH), await page.eval(`netatlas.dockBounds().max`), 'End: the results at their largest');
      await page.key('Enter', 'Enter', 13);
    }
  } finally {
    await page.close();
  }
});
