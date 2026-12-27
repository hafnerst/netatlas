// Self-test section "analyze" (src/app/selftest.ts runs it; "#selftest=analyze" runs it alone).
import { protocolEntriesOf } from '../../analysis/sim/simulation';
import { type SelfTestContext, tick } from './context';

export async function analyze(ctx: SelfTestContext): Promise<void> {
  const { app, doc, click, q, check } = ctx;
  // ------------------------------------------------ Analyze as architecture validation: verdicts, layers, evidence, snapshots, contextual focus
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
      !!verdict && verdict.getAttribute('data-verdict') === 'satisfied' && verdict.getAttribute('role') === 'status' && /Reachable within scope/.test(verdict.textContent || '') && layers.join(' ') === 'address:satisfied path:satisfied policy:satisfied listener:satisfied return:satisfied' && /^Runtime limitation: /.test(q('#an-runtime-limit')!.textContent || '') && /TCP 502 \(the listener plc\/registers\)/.test(q('#an-paths .trace-ends')!.textContent || '') && doc.querySelectorAll('#ws-an-dock #diag-state').length === 1,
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
    app.exitSimulation();
    await tick();
    app.redrawTrace();
    await tick();
    app.exitTrace();
    app.closeToolWindow();
    await tick();
    app.mdoc!.markSaved();
  }
}
