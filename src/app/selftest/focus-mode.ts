// Self-test section "focus-mode" (src/app/selftest.ts runs it; "#selftest=focus-mode" runs it alone).
import { ModelDoc } from '../../editor/document';
import { type SelfTestContext, tick } from './context';

export async function focusMode(ctx: SelfTestContext): Promise<void> {
  const { app, doc, click, q, check } = ctx;
  // ------------------------------------------------ focus mode
  {
    app.loadExampleNamed('enterprise-wan.yaml');
    click('[data-view-btn="physical"]');
    await tick();
    const yamlBefore = app.exportText();
    const all = (): number => doc.querySelectorAll('#viewport g.device').length;
    const total = all();
    const posBefore = JSON.stringify(Array.from(app.session!.positionsFor('physical')));
    const zf = q('#zoom-focus') as HTMLButtonElement;
    check('Focus is unavailable without a selection, and says why', zf.disabled && /Select an object first/.test(zf.title), zf.title);
    app.select('device:hq-fw');
    await tick();
    check('with a selection, the Focus button under the diagram is available', !zf.disabled && /hq-fw/.test(zf.title), zf.title);
    doc.dispatchEvent(new KeyboardEvent('keydown', { key: 'F', shiftKey: true, bubbles: true, cancelable: true }));
    await tick();
    const banner = q('#mode-banner') as HTMLElement;
    const shown = all();
    check(
      'Shift+F focuses on the selection: only it and what is one cable away are drawn; a banner names it, the hops, how many devices are shown and that positions are temporary',
      !banner.hidden && shown === 5 && shown < total && /Focus: hq-fw/.test(q('#mode-text')!.textContent || '') && /1 hop \(cables\)/.test(q('#mode-text')!.textContent || '') && /5 of 15 devices/.test(q('#mode-text')!.textContent || '') && /temporary and are not saved/.test(q('#mode-text')!.textContent || '') &&
        (q('#filter-hint') as HTMLElement).hidden && /5 of 15/.test(q('#devices-count')!.textContent || ''),
      `${shown}/${total} ${q('#mode-text')!.textContent}`,
    );
    check('the banner’s controls: one hop fewer is unavailable at 1, one more and Exit are available; Focus itself is unavailable (already focused)', (q('#focus-fewer') as HTMLButtonElement).disabled && !(q('#focus-more') as HTMLButtonElement).disabled && !(q('#focus-exit') as HTMLButtonElement).disabled && zf.disabled);
    (q('#focus-more') as HTMLElement).click();
    await tick();
    check('+ shows 2 hops: more devices', /2 hops/.test(q('#focus-hops')!.textContent || '') && all() > shown, `${all()}`);
    // the other view: hops along relations
    click('[data-view-btn="logical"]');
    await tick();
    check('in the logical view the hops follow relations', !banner.hidden && /\(relations\)/.test(q('#mode-text')!.textContent || '') && all() < total);
    // an export shows exactly what is drawn, and says it is a focus
    const svg = app.exportSvg();
    const drawn = all();
    const exported = new (doc.defaultView as Window & typeof globalThis).DOMParser().parseFromString(svg, 'image/svg+xml').querySelectorAll('g.device').length;
    check('an export shows exactly the focused part, with a “Focus” note in the picture', /class="export-note"[^>]*>Focus: hq-fw/.test(svg) && exported === drawn, `${exported} / ${drawn}`);
    // both themes: the banner is drawn in the theme's colours
    for (const theme of ['light', 'dark']) {
      app.theme.set(theme as 'light' | 'dark');
      await tick();
      const cs = doc.defaultView!.getComputedStyle(banner);
      check(`${theme} theme: the focus banner is drawn and readable`, cs.display !== 'none' && cs.color !== cs.backgroundColor && banner.getBoundingClientRect().height > 20);
    }
    check('focus mode changes nothing in the model and adds no undo step', app.exportText() === yamlBefore && (q('#btn-undo') as HTMLButtonElement).disabled);
    // Esc ends it: the complete diagram, positions unchanged
    click('[data-view-btn="physical"]');
    await tick();
    (q('#canvas') as unknown as HTMLElement).focus();
    doc.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
    await tick();
    check(
      'Esc exits focus (Analyze stays: a focus ends before it does): every device is back, at the positions it had; the focus banner row is gone; the selection stays',
      (q('#mb-focus') as HTMLElement).hidden && app.toolWindow() === 'focus' && all() === total && JSON.stringify(Array.from(app.session!.positionsFor('physical'))) === posBefore && app.session!.state.selected === 'device:hq-fw' && !app.session!.state.focus,
    );
    // through the palette as well
    app.runCommand('focus.enter');
    await tick();
    const viaCommand = !(q('#mb-focus') as HTMLElement).hidden;
    app.runCommand('focus.exit');
    await tick();
    check('Focus… and Exit focus are commands (menu, palette)', viaCommand && (q('#mb-focus') as HTMLElement).hidden && !!q('#btn-focus[data-command="focus.window"]') && !!q('#btn-focus-exit[data-command="focus.exit"]'));
    // the Focus window: the selection, 1–3 hops, Focus and Exit focus
    app.select('device:hq-fw');
    click('#analyze-btn');
    (q('#btn-focus') as HTMLElement).click();
    await tick();
    check(
      'Analyze → Focus… opens the Focus window: the selected object, the hops as a radio group (the hops in effect checked), Focus and Exit focus; with a selection it focuses at once',
      app.toolWindow() === 'focus' && /hq-fw/.test(q(':is(#toolwin, [data-an-root]) .focus-sel')!.textContent || '') && doc.querySelectorAll(':is(#toolwin, [data-an-root]) [role="radio"][data-focus-hops]').length === 3 && doc.querySelectorAll(':is(#toolwin, [data-an-root]) [data-focus-hops][aria-checked="true"]').length === 1 && new RegExp('^' + q(':is(#toolwin, [data-an-root]) [data-focus-hops][aria-checked="true"]')!.getAttribute('data-focus-hops') + ' hops?$').test(q('#focus-hops')!.textContent || '') && !banner.hidden && !(q('#focus-exit-w') as HTMLButtonElement).disabled,
    );
    (q(':is(#toolwin, [data-an-root]) [data-focus-hops="1"]') as HTMLElement).focus();
    (q(':is(#toolwin, [data-an-root]) [data-focus-hops="1"]') as HTMLElement).dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true, cancelable: true }));
    await tick();
    check('→ in the hops: 2 hops, at once in the diagram and the banner (the focus stays on the radio group)', /2 hops/.test(q('#focus-hops')!.textContent || '') && q(':is(#toolwin, [data-an-root]) [data-focus-hops="2"]')!.getAttribute('aria-checked') === 'true' && doc.activeElement === q(':is(#toolwin, [data-an-root]) [data-focus-hops="2"]'));
    (q('#focus-exit-w') as HTMLElement).click();
    await tick();
    check('Exit focus in the window: the complete diagram; the Focus tool stays and says focus mode is off', (q('#mb-focus') as HTMLElement).hidden && app.toolWindow() === 'focus' && /Focus mode is off/.test(q(':is(#toolwin, [data-an-root]) .focus-now')!.textContent || ''));
    app.closeToolWindow();
    app.select(null);
    (app.mdoc as ModelDoc).markSaved();
  }
}
