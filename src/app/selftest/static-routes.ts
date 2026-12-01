// Self-test section "static-routes" (src/app/selftest.ts runs it; "#selftest=static-routes" runs it alone).
import { ModelDoc } from '../../editor/document';
import { type SelfTestContext, tick } from './context';

export async function staticRoutes(ctx: SelfTestContext): Promise<void> {
  const { app, doc, click, q, count, check, setField } = ctx;
  // ------------------------------------------------ static routes in the diagram and the Edit tab
  {
    app.loadExampleNamed('branch-routing.yaml');
    click('[data-view-btn="logical"]');
    await tick();
    const m = app.session!.model;
    const routeCount = m.devices.reduce((s, d) => s + d.routes.length, 0);
    const routeLines = (): number => doc.querySelectorAll('#viewport .route-table [data-ref^="route:"]').length;
    const txt = (sel: string): string => (q(sel) || { textContent: '' }).textContent || '';
    const boxOf = (id: string): string => {
      const r = (q(`#viewport g.device[data-ref="device:${id}"] .dev-box`) as unknown as SVGGraphicsElement).getBBox();
      return [r.x, r.y, r.width, r.height].map((v) => Math.round(v)).join(',');
    };
    const nhLines = count('.next-hop');
    check(
      'logical view: every static route is a line of its device’s route table (one table per VRF), with dotted next-hop lines to the interfaces of other devices',
      routeLines() === routeCount && count('.route-table') === 8 && nhLines === 13 && /Routes · VRF GUEST/.test(txt('#viewport')),
      `${routeLines()} / ${routeCount} lines, ${nhLines} next-hop lines`,
    );
    const before = boxOf('br-rtr');
    const routes = q('#opt-routes') as HTMLInputElement;
    check('the Routes switch is a logical-view filter, on by default', routes.checked && !routes.disabled && (routes.parentElement as HTMLElement).classList.contains('logical-only'));
    routes.click();
    await tick();
    check('Routes off: no route table and no next-hop line; the device boxes keep their size (nothing moves)', routeLines() === 0 && count('.next-hop') === 0 && boxOf('br-rtr') === before && !app.session!.state.showRoutes);
    const expOff = app.exportSvg();
    routes.click();
    await tick();
    check('Routes on again: tables and lines are back', routeLines() === routeCount && count('.next-hop') === nhLines);
    const exp = app.exportSvg();
    check(
      'an export shows what is on screen: the route tables, next-hop lines and their legend entries with Routes on, none of them with Routes off',
      /0\.0\.0\.0\/0 via 203\.0\.113\.5 AD 250/.test(exp) && /class="[^"]*next-hop/.test(exp) && /Static routes \(route table in the device, per VRF\)/.test(exp) && !/0\.0\.0\.0\/0 via 203\.0\.113\.5 AD 250/.test(expOff) && !/Static routes \(route table/.test(expOff),
    );
    // selecting a route: its line, its device, the interface of its next hop; the Edit tab opens its card
    app.select('route:br-rtr:1');
    click('[data-tab="edit"]');
    await tick();
    const card = q('#side-body details.route-card[open][data-route="1"]');
    const viaIn = card ? (card.querySelector('input[data-p$=\'"via"]\']') as HTMLInputElement | null) : null;
    check(
      'selecting a route marks it and its next hop, and opens its card in the Edit tab, marked as selected',
      !!card && card.classList.contains('sel-mark') && !!viaIn && /203\.0\.113\.5/.test(viaIn.value) &&
        !!q('#viewport [data-ref="route:br-rtr:1"].selected') && !!q('#viewport [data-ref="iface:isp-b-pe:ge-0/0/1"].hl'),
      card ? card.className + ' / ' + (card.textContent || '').slice(0, 200) : 'no card: ' + txt('#side-body').slice(0, 200),
    );
    // duplicate it (the copy is selected), change the copy's distance, undo
    const dupBtn = q('#side-body details.route-card[data-route="1"] [data-act="dup-route"]') as HTMLElement;
    dupBtn.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, cancelable: true, button: 0, pointerId: 5 }));
    await tick();
    const copies = (app.mdoc as ModelDoc).routeEntries(0).filter((e) => e.via === '203.0.113.5' && e.prefix === '0.0.0.0/0').length;
    await setField('#side-body details.route-card[open][data-route="2"] input[data-p=\'["devices",0,"routes",2,"distance"]\']', '240');
    check('Duplicate adds a copy right after the route and selects it; its fields edit the copy', copies === 2 && /distance: 240/.test(app.exportText()) && app.session!.state.selected === 'route:br-rtr:2');
    app.undo();
    app.undo();
    await tick();
    check('… and undo removes the edit and the copy again', (app.mdoc as ModelDoc).routeEntries(0).length === 6 && !/distance: 240/.test(app.exportText()));
    // "+ Route" on a host: a new, empty route to fill in; the check finds a next hop that is not connected
    app.select('device:pc1');
    click('[data-tab="edit"]');
    await tick();
    const add = q('#side-body [data-act="add-route"]') as HTMLElement;
    add.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, cancelable: true, button: 0, pointerId: 6 }));
    await tick();
    const pcIndex = (app.mdoc as ModelDoc).findEntity('device', 'pc1')!.index;
    const base = `["devices",${pcIndex},"routes",1`;
    await setField(`#side-body input[data-p='${base},"prefix"]']`, '10.30.0.0/16');
    await setField(`#side-body input[data-p='${base},"via"]']`, '10.99.0.1');
    const f = (app.mdoc as ModelDoc).findings.filter((x) => x.check === 'route-nexthop-unresolved');
    const msg = txt('#side-body details.route-card[open]');
    check(
      '"+ Route" adds an empty route to the device; the fields write it; a next hop that is not connected is reported at the field (a consistency check) and listed in Problems',
      /routes:\n {6}- \{prefix: 0\.0\.0\.0\/0, via: 10\.20\.10\.1, name: default gateway\}\n {6}- \{prefix: 10\.30\.0\.0\/16, via: 10\.99\.0\.1\}/.test(app.exportText()) && f.length === 1 && /not in a network directly connected to pc1/.test(msg) && /Problems \(1\)/.test(q('[data-tab="problems"]')!.textContent || ''),
      msg,
    );
    click('[data-tab="problems"]');
    await tick();
    const item = q('#side-body .issue.error.clickable');
    check('the finding is in the Problems tab with its check id, and clicking it opens the route', !!item && /route-nexthop-unresolved/.test(item.textContent || ''));
    if (item) item.click();
    await tick();
    check('… the Edit tab shows that route’s card', !!q(`#side-body details.route-card[open][data-route="1"]`));
    app.undo();
    app.undo();
    app.undo();
    (app.mdoc as ModelDoc).markSaved();
  }
}
