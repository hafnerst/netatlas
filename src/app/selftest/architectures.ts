// Self-test section "architectures" (src/app/selftest.ts runs it; "#selftest=architectures" runs it alone).
import { type SelfTestContext, tick } from './context';

export async function architectures(ctx: SelfTestContext): Promise<void> {
  const { app, q, check } = ctx;
  // ---- the representative architectures: each public example's workflow, end to end
  {
    // private house: a saved view with the upper floors collapsed; the VLAN view
    app.loadExampleNamed('private-house.yaml');
    await tick();
    app.openSavedViews();
    await tick();
    (q(':is(#toolwin, [data-an-root]) [data-vw="open"][data-id="basement"]') as HTMLElement).click();
    await tick();
    check('private house: the saved view collapses the upper floors (their uplinks to the basement kept); the IoT VLAN view focuses on VLAN 20', !!q('.node[data-ref="device:⊞floor1"]') && !!q('.node[data-ref="device:⊞floor2"]') && !!q('.node[data-ref="device:core"]') && !q('.node[data-ref="device:ap-1"]'));
    (q(':is(#toolwin, [data-an-root]) [data-vw="open"][data-id="iot-vlan"]') as HTMLElement).click();
    await tick();
    check('… the IoT VLAN view', !!app.session!.state.focus && app.session!.state.focus.context!.kind === 'vlan' && !app.session!.state.collapsed.size && !q('.node[data-ref="device:⊞floor1"]'));
    app.exitFocus();
    app.closeToolWindow();
    // WAN: the branches' routes (default-only, a prefix filter) and the path MTU over the GRE tunnel
    app.loadExampleNamed('enterprise-wan.yaml');
    await tick();
    app.setTraceForm({ from: 'muc-rtr:lan0', to: 'hq-rtr1', service: 'icmp', vrf: 'auto', back: false });
    app.runTrace();
    await tick();
    check('WAN branch: Trace path from Munich to HQ is reachable (the prefix filter keeps HQ’s routes) and gives the path MTU of the GRE tunnel, 1400 bytes', (q('#trace-verdict')!.textContent || '').indexOf('Reachable') >= 0 && /1400/.test(q('#trace-mtu summary') ? q('#trace-mtu summary')!.textContent || '' : ''), q('#trace-mtu summary') ? q('#trace-mtu summary')!.textContent || '' : 'no MTU line');
    app.exitTrace();
    // data center: the stated replication over two spines, and what survives spine 1's power feed
    app.loadExampleNamed('datacenter-evpn.yaml');
    await tick();
    app.turnOff('device:spine1');
    await tick();
    check('data center: turning spine 1 off cuts no other device off — the leaves’ paths take spine 2 (rerouted), only the paths to and from spine 1 itself are lost', !/devices? lost/.test(q('#onoff-sentence')!.textContent || '') && Number((q('[data-onoff-count="rerouted"] strong') as HTMLElement).textContent) > 0, q('#onoff-sentence')!.textContent || '');
    await app.exitWorkspace();
    // embedded / IoT: the repeatable failure experiment
    app.loadExampleNamed('ot-network.yaml');
    await tick();
    await app.enterExperiments();
    await tick();
    const run = app.runExperimentNow('cabinet-outage');
    await tick();
    check('embedded / IoT: the cabinet outage experiment runs on scenario time; every observation satisfied (the telemetry misses its rounds without the broker)', !!run && run.observations.every((o) => o.outcome === 'satisfied') && /5 observations: 5 satisfied/.test(q('#ex-progress')!.textContent || ''));
    await app.exitWorkspace();
    app.mdoc!.markSaved();
  }
}
