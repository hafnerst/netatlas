// Self-test section "device-model" (src/app/selftest.ts runs it; "#selftest=device-model" runs it alone).
import { type SelfTestContext, tick } from './context';

export async function deviceModel(ctx: SelfTestContext): Promise<void> {
  const { app, doc, click, q, check, drawnProblems } = ctx;
  // ------------------------------------------------ the device model: VPN gateway, Security gateway, Systems, both themes
  {
    const html = doc.documentElement;
    const before = html.getAttribute('data-theme');
    for (const theme of ['light', 'dark']) {
      html.setAttribute('data-theme', theme);
      app.loadExampleNamed('cross-domain.yaml');
      app.setView('physical');
      await tick(20);
      app.select('device:cdg');
      click('[data-tab="edit"]');
      await tick(20);
      const side = q('#side-body') as HTMLElement;
      const impl = side.querySelector('select[data-key="implementation"]') as HTMLSelectElement | null;
      check(
        `${theme}: a Security gateway's Edit tab: Domain separation is its first category, built in (no switch, no remove), its implementation chosen, two domains, the permitted direction, its transfer profile and its rule; management interfaces apart`,
        (side.querySelector('.cat-wrap') as HTMLElement).getAttribute('data-cat') === 'separation' && (side.querySelector('[data-cat="separation"] .cat-chip') || { textContent: '' }).textContent === 'Built in' && !side.querySelector('[data-cat="separation"] [role="switch"]') && !!impl && impl.value === 'protocol_break' && side.querySelectorAll('.domain-card').length === 2 && side.querySelectorAll('.profile-card').length === 1 && side.querySelectorAll('.rule-card').length === 1 &&
          side.querySelectorAll('.sep-dirs input:checked').length === 1 && /Management interfaces/.test(side.textContent || '') && !side.querySelector('[data-act="disable-service"][data-svc="separation"]'),
        (side.textContent || '').slice(0, 200),
      );
      const drawn = Array.prototype.map.call(doc.querySelectorAll('#viewport text'), (e: Element) => e.textContent || '').join('|');
      check(`${theme}: the gateway's ports say their domain and the management port says so, in text`, /domain Red/.test(drawn) && /domain Black/.test(drawn) && /management/.test(drawn), drawn.slice(0, 200));
      const probs = drawnProblems();
      check(`${theme}: cross-domain example, measured in the browser: nothing overlaps`, !probs.length, probs.slice(0, 3).join('; '));
    }
    if (before === null) html.removeAttribute('data-theme');
    else html.setAttribute('data-theme', before);
    await tick(20);
    // the trace with a service: leg 1 ends at the gateway, leg 2 is the gateway's own
    app.select(null);
    app.setTraceForm({ from: 'red-ws', to: '10.10.0.1', service: 'tcp/443', back: false });
    app.openTrace();
    await tick(20);
    if (q('#trace-go')) (q('#trace-go') as HTMLElement).click();
    await tick(20);
    const leg = q('section.trace-leg');
    check(
      'Trace path with a service through a protocol break: leg 1 reaches the gateway, leg 2 is listed as the gateway\'s own transfer and both are marked',
      !!q('#trace-service') && !!leg && /Leg 2 \(started by the gateway\)/.test(leg.textContent || '') && /protocol break at cdg|Protocol break at cdg/.test(leg.textContent || '') && !!q('#viewport .trace-main[data-ref="device:black-web"]'),
      leg ? leg.textContent || '' : 'no leg',
    );
    app.exitTrace();
    await app.exitWorkspace();
    await tick(10);
    // changing a type asks first, lists what goes, cancels or does it in one undo step
    app.loadExampleNamed('device-types.yaml');
    await tick(20);
    app.select('device:fw');
    click('[data-tab="edit"]');
    await tick(20);
    const yaml0 = app.exportText();
    const typeSel = q('#side-body select[data-key="type"]') as HTMLSelectElement;
    typeSel.value = 'switch';
    typeSel.dispatchEvent(new Event('change', { bubbles: true }));
    await tick(30);
    const dlgText = q('#modal[open]') ? q('#modal')!.textContent || '' : '';
    check('changing a device\'s type asks first and lists what no longer fits (its kind)', /Change the type of fw\?/.test(dlgText) && /kind: ngfw/.test(dlgText), dlgText.slice(0, 200));
    const cancel = Array.prototype.find.call(doc.querySelectorAll('#modal[open] .modal-btns button'), (b: Element) => /Cancel/.test(b.textContent || '')) as HTMLElement | undefined;
    if (cancel) cancel.click();
    await tick(30);
    check('Cancel keeps the device as it was', app.exportText() === yaml0);
    const typeSel2 = q('#side-body select[data-key="type"]') as HTMLSelectElement;
    typeSel2.value = 'switch';
    typeSel2.dispatchEvent(new Event('change', { bubbles: true }));
    await tick(30);
    const go = Array.prototype.find.call(doc.querySelectorAll('#modal[open] .modal-btns button'), (b: Element) => /Change the type/.test(b.textContent || '')) as HTMLElement | undefined;
    if (go) go.click();
    await tick(30);
    const changed = /- id: fw\n {4}label: fw1\n {4}type: switch\n/.test(app.exportText());
    click('#btn-undo');
    await tick(30);
    check('confirming changes the type and removes the kind in one step; one undo brings both back', changed && app.exportText() === yaml0);
    // a System's purpose is required and offered without a default; Find finds by role
    app.select('device:nms');
    await tick(20);
    const purpose = q('#side-body select[data-key="purpose"]') as HTMLSelectElement | null;
    check('a System shows its purpose (required, no default offered) and its icon among its purpose\'s', !!purpose && purpose.value === 'host' && Array.prototype.some.call(purpose.options, (o: HTMLOptionElement) => o.value === '' && /Select what it does/.test(o.textContent || '')));
    app.mdoc!.markSaved();
  }
}
