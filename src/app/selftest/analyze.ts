// Self-test section "analyze" (src/app/selftest.ts runs it; "#selftest=analyze" runs it alone).
import { protocolEntriesOf } from '../../analysis/sim/simulation';
import { type SelfTestContext, tick } from './context';

export async function analyze(ctx: SelfTestContext): Promise<void> {
  const { app, doc, click, q, check } = ctx;
  // ------------------------------------------------ Analyze as architecture validation: verdicts, layers, evidence, snapshots, design checks, what if, contextual focus
  {
    app.loadExampleNamed('ot-network.yaml');
    click('[data-view-btn="physical"]');
    await tick();
    const yamlBefore = app.exportText();
    // an application to its peer: the service from the listener, layer by layer, verdict first
    app.setTraceForm({ from: 'hmi/poll', to: '', service: '', vrf: 'auto', back: false });
    app.runTrace();
    await tick();
    const verdict = q('#trace-verdict') as HTMLElement | null;
    const layers = Array.from(doc.querySelectorAll(':is(#toolwin, [data-an-root]) .comm-layers > li[data-layer]')).map((l) => `${l.getAttribute('data-layer')}:${(l.className.match(/v-(\w+)/) || [])[1]}`);
    check(
      'Communication: an application end takes its peer’s transport and port; the answer once, what is established (the static verdict, a mark and words, then the layers: addresses, path, policy, listener), and runtime behaviour said as a limitation of static analysis, not as a failed layer',
      !!verdict && verdict.getAttribute('data-verdict') === 'satisfied' && verdict.getAttribute('role') === 'status' && /Reachable within scope/.test(verdict.textContent || '') && layers.join(' ') === 'address:satisfied path:satisfied policy:satisfied listener:satisfied' && /^Runtime limitation: /.test(q('#an-runtime-limit')!.textContent || '') && /TCP 502 \(the listener plc\/registers\)/.test(q('#an-paths .trace-ends')!.textContent || '') && doc.querySelectorAll('#ws-an-dock #diag-state').length === 1,
      layers.join(' '),
    );
    check('the default evidence is the main path, never the runtime limitation (static analysis establishes nothing more there)', app.analyzeSelection() === 'path:trace-main' && q('#ws-an-right #an-detail')!.getAttribute('data-ev-kind') === 'Path', app.analyzeSelection());
    // "Why this hop?": the hop's decision evidence in the evidence panel (the same place as every other evidence)
    const why = q(':is(#toolwin, [data-an-root]) [data-trace-path="trace-main"] .why-btn[data-an-item]') as HTMLButtonElement | null;
    const key = why ? why.getAttribute('data-an-item') || '' : '';
    if (why) why.click();
    await tick();
    const ev = q('#ws-an-right #an-detail') as HTMLElement | null;
    check('“Why?” shows the hop’s decision evidence in the evidence panel (aria-pressed): the lookup, the selected route and why it won, the layer-2 way; the hop’s row marked', !!why && /^hop:trace-main:\d/.test(key) && app.analyzeSelection() === key && (q(`[data-an-item="${key}"].why-btn`) as HTMLElement).getAttribute('aria-pressed') === 'true' && !!ev && ev.getAttribute('data-ev-kind') === 'Hop' && /Lookup/.test(ev.textContent || '') && /Layer 2/.test(ev.textContent || '') && !!q(`tr.hop-row.an-selected[data-an-item="${key}"]`), key);
    // a closed port: reachable, but nothing listens; the layer says it
    app.setTraceForm({ from: 'hmi', to: 'plc', service: 'tcp/9999' });
    app.runTrace();
    await tick();
    check('a reachable address without a listener is not a success: the listener layer is violated, the path satisfied', (q('#trace-verdict') as HTMLElement).getAttribute('data-verdict') === 'violated' && /Reachable, but nothing listens on TCP 9999 at plc/.test(q('#trace-verdict')!.textContent || '') && !!q(':is(#toolwin, [data-an-root]) .comm-layers > li[data-layer="path"].v-satisfied') && !!q(':is(#toolwin, [data-an-root]) .comm-layers > li[data-layer="listener"].v-violated'));
    check('the context line says the configured model; no simulation was started by a check', /^Result shown: Configured model · Selected endpoints · computed \d\d:\d\d:\d\d$/.test(q(':is(#toolwin, [data-an-root]) .an-ctx-line')!.textContent || '') && !app.simulationOn() && app.exportText() === yamlBefore);
    // both themes: the verdicts' marks in the theme's colours, never colour alone (a mark and words)
    for (const theme of ['light', 'dark']) {
      app.theme.set(theme as 'light' | 'dark');
      await tick();
      const bg = doc.defaultView!.getComputedStyle(q('#toolwin') as Element).backgroundColor;
      const mark = q(':is(#toolwin, [data-an-root]) .comm-layers > li[data-layer="listener"] .v-mark') as HTMLElement | null;
      const ok = q(':is(#toolwin, [data-an-root]) .comm-layers > li[data-layer="path"] .v-mark') as HTMLElement | null;
      const col = mark ? doc.defaultView!.getComputedStyle(mark).color : bg;
      check(`${theme} theme: a verdict is a mark and words in the theme’s colours (✕ violated and ✓ satisfied differ from the background and from each other)`, !!mark && !!ok && /✕/.test(mark.textContent || '') && /✓/.test(ok.textContent || '') && col !== bg && col !== doc.defaultView!.getComputedStyle(ok).color && /Destination listener/.test(mark.parentElement!.textContent || ''));
    }
    app.theme.set('dark');
    await tick();
    app.exitTrace();
    app.closeToolWindow();
    await tick();
    // contextual focus: the dependencies of the PLC's applications (configured, not proof of reachability)
    app.select('device:plc');
    app.openFocusWindow();
    await tick();
    const ctxBtn = q(':is(#toolwin, [data-an-root]) [data-focus-ctx*="\\"app\\""]') as HTMLElement | null;
    check('Focus: contextual actions that apply to the selection only (the PLC: its application and service dependencies)', !!ctxBtn && /Application and service dependencies/.test(ctxBtn.textContent || ''));
    if (ctxBtn) ctxBtn.click();
    await tick();
    const shown = app.session!.shownDevices();
    check('the dependencies are shown (the broker and the HMI), the banner says it is configured structure; Exit focus ends it', shown.has('edge') && shown.has('hmi') && shown.has('plc') && /not proof that they reach each other/.test(q('#mode-text')!.textContent || '') && (q('#focus-more') as HTMLButtonElement).disabled);
    app.exitFocus();
    app.closeToolWindow();
    await tick();
    check('… and the complete diagram is back', !app.session!.state.focus && app.session!.shownDevices().size === app.session!.model.devices.length);
    // Design checks: add an expectation with the form (one undo step), evaluate it statically
    app.openDesignChecks();
    await tick();
    check('Analyze → Design review: requirements: the example’s saved requirements, not evaluated until Evaluate (nothing runs on its own); Findings is the other mode; Evaluate has the focus', app.analyzeTask() === 'review' && app.analyzeMode() === 'requirements' && /^3 saved requirements, not evaluated yet.$/.test(q('#dc-status')!.textContent || '') && doc.activeElement === q('#dc-evaluate') && !!q('[data-an-mode="findings"]') && !app.simulationOn());
    (q('#dc-add') as HTMLElement).click();
    await tick();
    const setF = (id: string, v: string): void => {
      const i = q('#' + id) as HTMLInputElement;
      i.value = v;
      i.dispatchEvent(new Event('input', { bubbles: true }));
    };
    check('Add requirement: an editor in the right panel that says it is one (its title, Save and Cancel), the basic fields (name, outcome, source, destination, failure condition) with the rest collapsed under Advanced; the name has the focus', doc.activeElement === q('#dc-f-name') && /^New requirement$/.test(q('#an-ed-h')!.textContent || '') && !!q('#ws-an-right #an-editor #an-ed-save') && !!q('#an-ed-cancel') && !!q('#dc-f-expect') && !!q('#dc-f-from') && !!q('#dc-f-to') && !!q('#dc-f-failure') && !(q(':is(#toolwin, [data-an-root]) .dc-adv') as HTMLDetailsElement).open);
    setF('dc-f-name', 'Polling the PLC');
    setF('dc-f-from', 'hmi/poll');
    (q('#an-ed-save') as HTMLElement).click();
    await tick();
    const rowE0 = q(':is(#toolwin, [data-an-root]) tr[data-exp="polling-the-plc"]') as HTMLElement | null;
    check('saved with the model (one undo step), not evaluated on its own: its row says Not evaluated, the editor is closed', (/expectations:\n {2}- \{?id: polling-the-plc/.test(app.exportText()) || /id: polling-the-plc/.test(app.exportText())) && !!rowE0 && /Not evaluated/.test(rowE0.textContent || '') && !q('#an-editor'), app.exportText().slice(app.exportText().indexOf('expectations:'), app.exportText().indexOf('expectations:') + 160));
    (q('#dc-evaluate') as HTMLElement).click();
    await tick();
    const rowE = q(':is(#toolwin, [data-an-root]) tr[data-exp="polling-the-plc"]') as HTMLElement | null;
    check('… Evaluate: its row has the verdict chip (a mark and words), the requirement, the reason', !!rowE && /Satisfied/.test(rowE.textContent || '') && /hmi\/poll → its configured peer/.test(rowE.textContent || '') && /Reachable within scope/.test(rowE.textContent || ''));
    app.undo();
    await tick();
    check('undo removes it again', app.exportText() === yamlBefore);
    // a blocked expectation: its enforcement under Advanced, the boundary only when a boundary is chosen
    (q('#dc-add') as HTMLElement).click();
    await tick();
    const expSel = q('#dc-f-expect') as HTMLSelectElement;
    expSel.value = 'blocked';
    expSel.dispatchEvent(new Event('change', { bubbles: true }));
    await tick();
    check('an isolation requirement: how it is enforced is in the primary fields, not under Advanced — no communication possible (the default), a modeled policy must deny it, a specified boundary must deny it; no boundary field until one is asked for', !!q('#dc-f-enforce') && !q('#dc-f-enforce')!.closest('.dc-adv') && (q('#dc-f-enforce-unreachable') as HTMLInputElement).checked && !!q('#dc-f-enforce-policy') && !!q('#dc-f-enforce-boundary') && !q('#dc-f-boundary') && doc.activeElement === q('#dc-f-expect'));
    const enfB = q('#dc-f-enforce-boundary') as HTMLInputElement;
    enfB.click();
    await tick();
    check('… A specified boundary must deny it shows the boundary field, with its help', !!q('#dc-f-boundary') && /selected enforcement boundary must deny/.test(q('#dc-f-enforce-help')!.textContent || '') && (q('#dc-f-enforce-boundary') as HTMLInputElement).checked);
    setF('dc-f-name', 'IT kept out at the gateway');
    setF('dc-f-from', 'eng-ws');
    setF('dc-f-to', 'plc/registers');
    (q('#an-ed-save') as HTMLElement).click();
    await tick();
    check('… without the boundary the editor says what is missing, and the boundary field has the focus', /Give the boundary/.test(q('#an-ed-error')!.textContent || '') && doc.activeElement === q('#dc-f-boundary'));
    setF('dc-f-boundary', 'pgw');
    (q('#an-ed-save') as HTMLElement).click();
    await tick();
    (q('#dc-evaluate') as HTMLElement).click();
    await tick();
    const rowB = q(':is(#toolwin, [data-an-root]) tr[data-exp="it-kept-out-at-the-gateway"]') as HTMLElement | null;
    check('… saved with enforce and boundary, evaluated: violated, with the reason (the path reaches the PLC)', /enforce: boundary/.test(app.exportText()) && /boundary: pgw/.test(app.exportText()) && !!rowB && /\(denied at pgw\)/.test(rowB.textContent || '') && rowB.classList.contains('v-violated') && /Reachable: 1 of 1 evaluated path reaches plc/.test(rowB.textContent || ''), rowB ? rowB.textContent || '' : 'no row');
    app.undo();
    await tick();
    check('… undo removes it', app.exportText() === yamlBefore);
    app.closeToolWindow();
    await tick();
    // Single points of failure: a failure domain added in the window, then what if it fails
    app.openSpof();
    for (let k = 0; k < 400 && !app.spofServiceDone(); k++) await tick();
    check('the service and requirement impact of every candidate is checked; the coverage line says so', /Service and requirement impact: Checked all \d+ candidates, against \d+ configured dependenc/.test(q('#spof-progress')!.textContent || ''), q('#spof-progress')!.textContent || '');
    // failure domains: an explicit editor (Outage impact → Edit failure domains…), not part of every question
    app.openResilience('outage');
    await tick();
    (q('#dom-config') as HTMLElement).click();
    await tick();
    check('Edit failure domains… opens an editor in the right panel that says it is one; nothing is evaluated by it', /^Failure domains$/.test(q('#an-ed-h')!.textContent || '') && !!q('#ws-an-right #an-editor #dom-add'));
    (q('#dom-add') as HTMLElement).click();
    await tick();
    setF('dom-f-label', 'Edge shelf');
    setF('dom-f-members', 'edge');
    (q('#an-ed-save') as HTMLElement).click();
    await tick();
    check('a failure domain is added by its explicit members (one undo step)', app.session!.model.failureDomains.length === 2 && app.session!.model.failureDomains[1].id === 'edge-shelf' && app.session!.model.failureDomains[1].members.join() === 'edge' && /id: edge-shelf/.test(app.exportText()));
    const sel = q('#oi-set') as HTMLSelectElement;
    sel.value = 'domain:cell-cabinet';
    (q('#oi-set-add') as HTMLElement).click();
    await tick();
    check('a saved failure set is an optional shortcut: its components are added and shown, each said to come from the set', ['device:tap', 'device:cell-sw', 'device:edge'].every((r) => !!q(`#ws-an-left [data-oi-pick="${r}"]`)) && /3 from the saved failure set Cell cabinet/.test(q('#oi-counts')!.textContent || '') && /does not change the saved failure set/.test(q('#oi-condition')!.textContent || ''), q('#oi-condition')!.textContent || '');
    (q('#oi-go') as HTMLElement).click();
    await tick();
    check('… capacity: the applications with an interval are the stated traffic, evaluated (what the outage leaves without a path is said: not carried)', /^Capacity under the outage: \d+ demands?: \d+ fit.*\d+ not carried$/.test(q('#oi-capacity summary')!.textContent || ''), q('#oi-capacity summary') ? q('#oi-capacity summary')!.textContent || '' : 'no capacity group');
    check('Outage impact of the set: the comparison with the same baseline says which dependencies become unavailable (the MQTT clients lose their broker), with the context (a hypothetical outage on the configured model)', /Outage: cell-sw, edge, tap/.test(q('#oi-summary')!.textContent || '') && /configured dependenc(y becomes|ies become) unavailable/.test(q('#oi-summary')!.textContent || '') && !!q('[data-an-root] .wi-group[data-change="unavailable"]') && /Outage of cell-sw, edge, tap/.test(q('#ws-an-left .an-ctx-line')!.textContent || '') && /Hypothetical outage: cell-sw, edge, tap/.test(q('#ws-an-left .an-ctx-line')!.textContent || ''), q('#oi-summary')!.textContent || '');
    app.undo();
    await tick();
    check('undo removes the domain; the outage result is marked outdated, not computed again', app.exportText() === yamlBefore && !!q('#ws-an-left .an-outdated') && /Outage: cell-sw, edge, tap/.test(q('#oi-summary')!.textContent || ''));
    app.closeToolWindow();
    await tick();
    // a snapshot: the guest's address from its lease, the policy's decision
    app.loadExampleNamed('private-house.yaml');
    await tick();
    app.setTraceForm({ from: 'guest-phone', to: 'core', service: 'tcp/22', vrf: 'auto', back: false });
    app.runTrace();
    await tick();
    check('configured model: a DHCP client has no address yet: Indeterminate, with the reason (not a guess)', (q('#trace-verdict') as HTMLElement).getAttribute('data-verdict') === 'indeterminate' && /takes its IPv4 address by DHCP at runtime/.test(q('#trace-verdict')!.textContent || ''));
    // pause before the first await: under Chrome's virtual time Date.now stands still inside a frame, so the pacer's 25 ms work budget never ends
    // and a frame that gets in before the pause runs the whole simulation to its 600 s cap (70–80 s of CPU here on a loaded machine; the CI timeout)
    app.startProtocolSimulation({ protocols: protocolEntriesOf(app.session!.model).map((e) => e.id), params: {}, senders: [] });
    const ctl = app.simController()!;
    ctl.setPlaying(false);
    check('a simulation started for a snapshot is paused before any frame runs (nothing simulated yet; virtual time has no work budget)', ctl.sim.now === 0, String(ctl.sim.now));
    await tick();
    ctl.runTo(30000);
    ctl.refresh(true);
    await tick();
    app.openTrace();
    app.runTrace();
    await tick();
    check('a simulation snapshot (the default while one runs): the lease is the source, the firewall’s policy blocks SSH; the context says the snapshot’s time', (q('#trace-verdict') as HTMLElement).getAttribute('data-verdict') === 'violated' && /Blocked by policy/.test(q('#trace-verdict')!.textContent || '') && /DHCPv4/.test(q(':is(#toolwin, [data-an-root]) .comm-layers > li[data-layer="address"]')!.textContent || '') && /^Result shown: Frozen simulation snapshot at t = \d+ s · Selected endpoints · computed \d\d:\d\d:\d\d$/.test(q(':is(#toolwin, [data-an-root]) .an-ctx-line')!.textContent || '') && !!q(':is(#toolwin, [data-an-root]) [data-an-source="snapshot"][aria-checked="true"]'), `${(q('#trace-verdict') as HTMLElement).textContent} | ${(q(':is(#toolwin, [data-an-root]) .an-ctx-line') || { textContent: 'no context' }).textContent}`);
    check('the handoff prepares the same exchange in Network events, prefilled, nothing sent', !!q('#trace-handoff') && !(q('#trace-handoff') as HTMLButtonElement).disabled && (() => {
      const before = ctl.sim.actions().length;
      (q('#trace-handoff') as HTMLElement).click();
      // (the same destination interface, its effective address when sent; the same source interface and port)
      return ctl.sim.actions().length === before && (q('#sim-t-to') as HTMLSelectElement).value === 'core' && /\|192\.168\.10\.1$/.test((q('#sim-t-toif') as HTMLSelectElement).value) && (q('#sim-t-port') as HTMLInputElement).value === '22' && (q('#sim-t-kind') as HTMLSelectElement).value === 'tcp';
    })(), `${q('#trace-handoff') ? (q('#trace-handoff') as HTMLButtonElement).disabled + ' ' + q('#trace-handoff')!.getAttribute('title') : 'no button'} | toif ${(q('#sim-t-toif') as HTMLSelectElement | null)?.value} port ${(q('#sim-t-port') as HTMLInputElement | null)?.value} to ${(q('#sim-t-to') as HTMLSelectElement | null)?.value} kind ${(q('#sim-t-kind') as HTMLSelectElement | null)?.value}`);
    check('the path MTU: one line under the layers (collapsed), honest about MTUs the model does not write', !!q('#trace-mtu') && !(q('#trace-mtu') as HTMLDetailsElement).open && /^. ?Path MTU: /.test(q('#trace-mtu summary')!.textContent || '') && (/not known|At most|No evaluated path reaches the destination: there is no path MTU/.test(q('#trace-mtu summary')!.textContent || '') || !!q('#trace-mtu-test')), q('#trace-mtu') ? q('#trace-mtu summary')!.textContent || '' : 'no section');
    check('what the simulation gets is said under the result: carried over, and what is not', !!q('#trace-carry') && /Source: guest-phone/.test(q('#trace-carry')!.textContent || '') && /Not carried over: Expected outcome/.test(q('#trace-carry')!.textContent || ''));
    check('nothing to compare before a send of it (said, nothing sent)', !!q('#trace-compare') && !app.compareTrace() && !q('#trace-compare-res') && /send it first/.test(q('#toast')!.textContent || ''));
    check('the diagnosis comes first under the verdict: blocked by the policy layer, the question with its context, and a next action that only prepares', (() => {
      const d = q('#diag') as HTMLElement | null;
      if (!d || d.getAttribute('data-state') !== 'blocked' || !/Policy — Violated/.test((q('#diag-blockers') || { textContent: '' }).textContent || '') || !/Simulation snapshot at t =/.test((q('#diag-question') || { textContent: '' }).textContent || '')) return false;
      const before = ctl.sim.actions().length;
      const now = ctl.sim.now;
      const b = q('#diag-next [data-diag-act="handoff"]') as HTMLButtonElement | null;
      if (!b || b.disabled) return false;
      b.click();
      return ctl.sim.actions().length === before && ctl.sim.now === now && (q('#sim-t-port') as HTMLInputElement).value === '22';
    })(), (q('#diag') || { textContent: 'no diagnosis' }).textContent || '');
    // the user sends it; the comparison is then offered, and agrees (blocked statically, not delivered)
    (q('#sim-t-send') as HTMLElement).click();
    ctl.runTo(ctl.sim.now + 30000);
    ctl.refresh(true);
    app.redrawTrace();
    await tick();
    check('after the send: Compare with simulation sets the static result beside it', !!q('#trace-compare') && !(q('#trace-compare') as HTMLButtonElement).disabled && app.compareTrace() && !!q('#trace-compare-res') && q('#trace-compare-res [data-agree]')!.getAttribute('data-agree') === 'yes' && /They agree/.test(q('#trace-compare-res')!.textContent || ''), q('#trace-compare-res') ? q('#trace-compare-res')!.textContent || '' : 'no comparison');
    check('after Compare the diagnosis has the recorded send: its runtime cause is the firewall’s policy, with the packet and the rule', (() => {
      const d = q('#diag') as HTMLElement | null;
      return !!d && d.getAttribute('data-state') === 'blocked' && /send #\d+/.test((q('#diag-question') || { textContent: '' }).textContent || '') && !!q('#diag-blockers [data-source="runtime"][data-rel="cause"]') && !!q('#diag-blockers [data-diag-ref^="policy:"]');
    })(), (q('#diag') || { textContent: 'no diagnosis' }).textContent || '');
    check('navigating the evidence selects, and moves no clock, sends nothing, changes no model', (() => {
      const before = ctl.sim.actions().length;
      const tests = ctl.sim.tests().length;
      const now = ctl.sim.now;
      const y = app.exportText();
      const ref = q('#diag-blockers [data-diag-ref^="policy:"]') as HTMLElement;
      ref.click();
      const dev = (ref.getAttribute('data-diag-ref') || '').split(':')[1];
      return app.session!.state.selected === 'device:' + dev && ctl.sim.now === now && ctl.sim.actions().length === before && ctl.sim.tests().length === tests && app.exportText() === y;
    })());
    check('while the simulation runs the model is locked: Save as expectation… says so', (q('#trace-save-exp') as HTMLButtonElement).disabled && !app.traceToExpectation());
    app.exitSimulation();
    await tick();
    app.redrawTrace();
    await tick();
    check('Save as requirement… opens Design review’s editor with the fields of the check, nothing saved yet; Back returns to Communication', !(q('#trace-save-exp') as HTMLButtonElement).disabled && app.traceToExpectation() && app.analyzeTask() === 'review' && /^New requirement$/.test(q('#an-ed-h')!.textContent || '') && (q('#dc-f-from') as HTMLInputElement).value === 'guest-phone' && (q('#dc-f-to') as HTMLInputElement).value === 'core' && (q('#dc-f-service') as HTMLInputElement).value === 'tcp/22' && (q('#dc-f-expect') as HTMLSelectElement).value === 'blocked' && app.session!.model.expectations.length === 4 && /Back to Communication/.test((q('#an-back') || { textContent: '' }).textContent || ''));
    (q('#an-ed-cancel') as HTMLElement).click();
    await tick();
    check('Cancel leaves the editor: the model unchanged, the requirements again', !q('#an-editor') && app.session!.model.expectations.length === 4 && !!q('#dc-status'));
    app.exitTrace();
    app.closeToolWindow();
    await tick();
    app.mdoc!.markSaved();
  }
}
