// Self-test section "context-navigation" (src/app/selftest.ts runs it; "#selftest=context-navigation" runs it alone).
import { type SelfTestContext, tick } from './context';

export async function contextNavigation(ctx: SelfTestContext): Promise<void> {
  const { app, check, q } = ctx;
  // ---- navigation by context: applications, VLANs and VRFs, each with a contextual focus
  {
    const nvYaml = 'netatlas: 1\ntitle: Navigation check\ndevices:\n  - id: r1\n    type: router\n    interfaces: [{id: a, ip: 10.0.0.1/24, vrf: blue}, {id: b, ip: 10.0.1.1/24}]\n  - {id: h1, type: server, interfaces: [{id: e0, ip: 10.0.0.2/24}], routes: [{prefix: 0.0.0.0/0, via: 10.0.0.1}]}\n  - {id: h2, type: endpoint, interfaces: [{id: e0, ip: 10.0.1.2/24}]}\nlinks:\n  - {id: l1, a: "r1:a", b: "h1:e0"}\n  - {id: l2, a: "r1:b", b: "h2:e0"}\n';
    app.loadText(nvYaml, 'nav-check.yaml', 'file');
    await tick();
    app.runCommand('find.browse');
    await tick();
    check('Find → Applications, VLANs and VRFs…: a window with each, counted; a VRF lists its devices', app.toolWindow() === 'browse' && /VRFs \(1\)/.test(q('#nav-vrfs summary')!.textContent || '') && /VRF blue/.test(q('#nav-vrfs')!.textContent || '') && /None in this model/.test(q('#nav-vlans')!.textContent || ''));
    (q('#nav-vrfs [data-nav="focus"]') as HTMLElement).click();
    await tick();
    const shown = Array.from(app.session!.shownDevices()).sort().join(',');
    check('… Focus on the VRF: its devices and their neighbours on its interfaces; h2 (outside it) is not shown', !!app.session!.state.focus && app.session!.state.focus.context!.kind === 'vrf' && shown === 'h1,r1', shown);
    app.exitFocus();
    app.closeToolWindow();
    app.mdoc!.markSaved();
  }
}
