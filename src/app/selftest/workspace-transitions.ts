// Self-test section "workspace-transitions" (src/app/selftest.ts runs it; "#selftest=workspace-transitions" runs it alone).
import { type SelfTestContext, tick } from './context';

export async function workspaceTransitions(ctx: SelfTestContext): Promise<void> {
  const { app, check, q } = ctx;
  // ---- workspace transitions: Analyze over a running simulation (paused, a snapshot), repeated transitions, evidence
  {
    app.loadExampleNamed('enterprise-wan.yaml');
    await tick();
    app.startProtocolSimulation();
    for (let k = 0; k < 20; k++) await tick();
    const ctl = app.simController()!;
    ctl.setPlaying(true);
    await tick();
    app.setTraceForm({ from: 'muc-rtr:lan0', to: 'hq-log', service: '', vrf: 'auto', back: false });
    app.runTrace();
    await tick();
    check('Analyze entered from a running simulation: the simulation pauses and stays (its panels kept, not shown); the trace reads its snapshot, and says so; the model is unchanged', app.workspace() === 'analyze' && app.simulationOn() && ctl.playState() === 'Paused' && ctl.pausedBy === 'analyze' && (q('#sim-setup-body') as HTMLElement).hidden && !!q('#sim-setup-body')!.firstChild && q('[data-an-root] .an-ctx-line')!.getAttribute('data-an-context') === 'snapshot' && /snapshot of the simulation/.test(q('#ws-text')!.textContent || ''));
    // the evidence of a layer: selected, on the right
    const pick = q('[data-an-root] [data-an-item^="layer:"]') as HTMLElement;
    const key = pick.getAttribute('data-an-item') as string;
    pick.click();
    await tick();
    check('a layer’s Evidence selected: its evidence on the right, the layer marked as selected in the results', app.analyzeSelection() === key && !!q('#ws-an-right #an-detail') && !!q('#ws-an-dock .an-selected[data-layer]'));
    (q('#ws-exit-banner') as HTMLElement).click();
    await tick();
    check('Exit Analyze: back to the simulation, which resumes (it was paused by Analyze); its panels as they were; the trace overlay gone', app.workspace() === 'simulate' && ctl.playState() === 'Playing' && !(q('#sim-setup-body') as HTMLElement).hidden && !app.currentTrace() && app.simController() === ctl);
    // repeated transitions: one handler and one loop each time (a sort toggles once, the simulation still runs once)
    for (let k = 0; k < 4; k++) {
      void app.openAddressing();
      await tick();
      await app.exitWorkspace();
      await tick();
    }
    void app.openAddressing();
    await tick();
    (q('[data-an-root] [data-addr-sort="vlan"]') as HTMLElement).click();
    await tick();
    check('after repeated transitions a control acts once (a header sorts ascending, not toggled back and forth by duplicate handlers)', q('[data-an-root] [data-addr-sort="vlan"]')!.closest('th')!.getAttribute('aria-sort') === 'ascending');
    await app.exitWorkspace();
    await tick();
    check('… and the simulation is the same one, playing once (no second controller, the frame loop resumed once)', app.simController() === ctl && ctl.playState() === 'Playing' && app.workspace() === 'simulate');
    app.exitSimulation();
    await tick();
    app.mdoc!.markSaved();
  }
}
