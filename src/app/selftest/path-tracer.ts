// Self-test section "path-tracer" (src/app/selftest.ts runs it; "#selftest=path-tracer" runs it alone).
import { traceText } from '../../analysis/trace';
import { ModelDoc } from '../../editor/document';
import { type SelfTestContext, tick } from './context';

export async function pathTracer(ctx: SelfTestContext): Promise<void> {
  const { app, doc, click, q, check } = ctx;
  // ------------------------------------------------ the path tracer
  {
    app.loadExampleNamed('enterprise-wan.yaml');
    click('[data-view-btn="physical"]');
    await tick();
    const yamlBefore = app.exportText();
    const traced = (cls: string): string[] =>
      Array.from(doc.querySelectorAll('#viewport .' + cls))
        .map((e) => e.getAttribute('data-ref') || '')
        .filter((r, i, a) => a.indexOf(r) === i);
    // T opens the Analysis tab with the form; the selected device fills From
    app.select('device:muc-rtr');
    await tick();
    (q('#canvas') as unknown as HTMLElement).focus();
    doc.dispatchEvent(new KeyboardEvent('keydown', { key: 't', bubbles: true, cancelable: true }));
    await tick();
    const from = q('#trace-from') as HTMLInputElement;
    check(
      'T opens the Trace path window with its form: the selection fills From, the keyboard is in To',
      !!from && from.value === 'muc-rtr' && doc.activeElement === q('#trace-to') && app.analyzeTask() === 'communication' && !q('[data-an-task]') && !!q('#an-to-view') && !!q('label[for="trace-from"]') && !!q('label[for="trace-vrf"]') && !!q('label[for="trace-back"]'),
    );
    // an end that is not in the model: the form says why, nothing is traced
    const to = q('#trace-to') as HTMLInputElement;
    to.value = 'nowhere';
    to.dispatchEvent(new Event('input', { bubbles: true }));
    (q('#trace-go') as HTMLElement).click();
    await tick();
    check('an unknown destination is refused with the reason, at the field', /Destination: “nowhere” is no device/.test(q('#trace-error') ? q('#trace-error')!.textContent || '' : '') && (q('#trace-to') as HTMLElement).getAttribute('aria-invalid') === 'true' && (q('#mb-trace') as HTMLElement).hidden);
    // a device's label is as good as its id, when one device has it; the refusal stands at the field
    const hint = q('#trace-to-bind') as HTMLElement;
    const atField = !!q('#trace-error')!.closest('.tf-row')!.querySelector('#trace-to') && hint.hidden;
    app.setTraceForm({ from: 'internet', to: 'hq-log' });
    (q('#trace-go') as HTMLElement).click();
    await tick();
    check('the reason stands in place of the hint, beside its field; a label typed as an end is taken for its device and written as its id', atField && (q('#trace-from') as HTMLInputElement).value === 'inet' && !q('#trace-error'), (q('#trace-from') as HTMLInputElement).value);
    const f0 = q('#trace-from') as HTMLInputElement;
    f0.blur();
    f0.focus();
    check('focusing From selects what it holds', f0.selectionStart === 0 && f0.selectionEnd === f0.value.length && f0.value.length > 0);
    // what to do about a stop: a sentence and the way to the field (the analysis names it; here one is put in)
    app.setTraceForm({ from: 'muc-rtr', to: 'hq-log' });
    (q('#trace-go') as HTMLElement).click();
    await tick();
    Object.assign(app.currentTrace()!.check, { remedies: [{ way: 'there', text: 'hq-log has no default gateway: set one', at: { ref: 'device:hq-log', field: 'routes' } }] });
    app.openTrace();
    await tick();
    const todo = q('#trace-remedies') ? q('#trace-remedies')!.textContent || '' : '';
    if (q('#trace-remedies [data-remedy]')) (q('#trace-remedies [data-remedy]') as HTMLElement).click();
    await tick(60);
    const landed = doc.activeElement ? doc.activeElement.closest('[data-cat]') : null;
    check('a stopped trace says what to do; its button leaves Analyze, selects the device and puts the focus in the part of its form', /hq-log has no default gateway: set one\./.test(todo) && app.workspace() === 'edit' && app.session!.state.selected === 'device:hq-log' && !!landed && landed.getAttribute('data-cat') === 'routing', `${todo} | ${app.workspace()} | ${landed ? landed.getAttribute('data-cat') : doc.activeElement && doc.activeElement.outerHTML.slice(0, 120)}`);
    app.openTrace();
    await tick();
    // a real trace, with the return path
    app.setTraceForm({ from: 'muc-rtr:lan0', to: 'hq-log', back: true });
    (q('#trace-go') as HTMLElement).click();
    await tick();
    const text = q('#trace-text') ? q('#trace-text')!.textContent || '' : '';
    check(
      'Trace: the banner names the path, that it is reached, the equal-cost alternatives and the return path',
      !(q('#mode-banner') as HTMLElement).hidden && !(q('#mb-trace') as HTMLElement).hidden && /Path trace: muc-rtr:lan0 → hq-log · Reachable within scope: 2 evaluated paths reach hq-log:eno1/.test(text) && /return path: Reachable within scope: 1 evaluated path reaches muc-rtr:lan0/.test(text),
      text,
    );
    const mainSec = q(':is(#toolwin, [data-an-root]) [data-trace-path="trace-main"]') as HTMLElement;
    const hops = Array.from(mainSec.querySelectorAll('tr.hop-row:not(.hop-under)')) as HTMLElement[];
    const cells = (r: HTMLElement): string[] => Array.from(r.children).map((c) => (c.textContent || '').trim());
    const heads = Array.from(mainSec.querySelectorAll('thead th')).map((h) => h.textContent);
    check(
      'the result is a table, one row per hop: device, ingress and egress interface, addresses and next hop, the route or relation used, the encapsulation; under it the switches passed and the cables (here the tunnel’s declared underlay)',
      heads.join('|') === '#|Device|In|Out|Addresses|Route or relation|Encapsulation' && hops.length === 5 &&
        cells(hops[0])[1] === 'muc-rtr' && cells(hops[0])[3] === 'Tunnel10' && /out 172\.16\.10\.2 · next hop 172\.16\.10\.1/.test(cells(hops[0])[4]) && /OSPF route 10\.10\.20\.0\/24 over ospf-muc/.test(cells(hops[0])[5]) && /GRE over IPsec/.test(cells(hops[0])[6]) &&
        /cables l-hq-isp1, l-isp1-inet, l-muc-inet/.test((mainSec.querySelector('tr.hop-more') as HTMLElement).textContent || '') && cells(hops[3])[2] === 'Ethernet49' && /in 10\.0\.1\.2/.test(cells(hops[3])[4]) && !!mainSec.querySelector('caption.sr-only') && hops[0].firstElementChild!.getAttribute('scope') === 'row',
      `${hops.length} ${hops[0] ? cells(hops[0]).join(' | ') : ''}`,
    );
    check('the main path, the equal-cost alternative and the return path are sections of their own, each labelled, each with its end', /Reached: reached hq-log:eno1/.test(mainSec.querySelector('.trace-end')!.textContent || '') && /^Main path$/.test(q('#trace-main-h')!.textContent || '') && /^Equal-cost alternative 1$/.test(q('#trace-alt-1-h')!.textContent || '') && /^Return path$/.test(q('#trace-back-h')!.textContent || '') && (q('#trace-back-h') as HTMLElement).closest('section')!.querySelectorAll('tr.hop-row:not(.hop-under)').length === 5);
    // the diagram: the path, its alternative, the rest dimmed
    const main = traced('trace-main');
    const alt = traced('trace-alt');
    check(
      'physical view: the path’s devices and cables (down to the internet underneath the tunnel) are marked; the equal-cost alternative is marked apart; the rest is dimmed',
      (q('#canvas') as unknown as Element).classList.contains('has-trace') &&
        ['device:muc-rtr', 'device:hq-rtr1', 'device:hq-fw', 'device:hq-core1', 'device:hq-log', 'link:l-hq-isp1', 'link:l-muc-inet', 'link:l-fw-core1', 'link:l-acc-log'].every((r) => main.indexOf(r) >= 0) &&
        alt.indexOf('device:hq-core2') >= 0 && alt.indexOf('link:l-fw-core2') >= 0 && main.indexOf('device:hq-core2') < 0 &&
        doc.querySelectorAll('#viewport .trace-off[data-ref="device:ham-rtr"]').length > 0,
      `main ${main.join(' ')} | alt ${alt.join(' ')}`,
    );
    // not colour alone: the alternative's box is dashed, the path's is solid
    const cssOf = (ref: string): CSSStyleDeclaration => doc.defaultView!.getComputedStyle(q(`#viewport [data-ref="${ref}"] .dev-box`) as Element);
    check('the path is marked by line style and width, not by colour alone: solid and thick; the alternative dashed', cssOf('device:hq-core1').strokeDasharray === 'none' && parseFloat(cssOf('device:hq-core1').strokeWidth) >= 3.5 && cssOf('device:hq-core2').strokeDasharray !== 'none', `${cssOf('device:hq-core2').strokeDasharray}`);
    // the alternative in its own section
    check('the alternative’s hops are in their section (through hq-core2)', /hq-core2/.test(q(':is(#toolwin, [data-an-root]) [data-trace-path="trace-alt-1"]')!.textContent || '') && !/hq-core2/.test(Array.from(mainSec.querySelectorAll('tr.hop-row')).map((r) => r.textContent).join(' ')));
    // the logical view: the relations used
    click('[data-view-btn="logical"]');
    await tick();
    const lmain = traced('trace-main');
    check('logical view: the routing adjacencies and the tunnel stack used are marked', ['relation:ospf-muc', 'relation:gre-muc', 'relation:ipsec-muc', 'relation:ospf-hq-area0', 'device:hq-log'].every((r) => lmain.indexOf(r) >= 0), lmain.join(' '));
    // exports carry the path and say so
    for (const theme of ['light', 'dark']) {
      app.theme.set(theme as 'light' | 'dark');
      await tick();
      const svg = app.exportSvg();
      const parsed = new DOMParser().parseFromString(svg, 'image/svg+xml');
      const note = parsed.querySelector('text.export-note');
      const marked = parsed.querySelectorAll('.trace-main').length;
      const cs = doc.defaultView!.getComputedStyle(q('#mode-banner') as Element);
      check(`${theme} theme: the export shows the traced path and a “Path trace” note; the banner is readable`, !!note && /^Path trace: muc-rtr:lan0 → hq-log/.test(note.textContent || '') && marked > 5 && cs.color !== cs.backgroundColor, `${marked}`);
    }
    // Copy as text gives the hop list (falls back to a file where the clipboard is refused)
    check('the trace as text: the hops, the equal-cost alternative, the return path, the approximation note', /Main path \(1 of 2 equal-cost paths\)[\s\S]*Equal-cost alternative 1[\s\S]*Return path[\s\S]*not a simulation/.test(traceText(app.currentTrace()!.trace, app.currentTrace()!.back)));
    check('tracing changes nothing in the model and adds no undo step', app.exportText() === yamlBefore && (q('#btn-undo') as HTMLButtonElement).disabled);
    // an edit traces again: the server's default gateway removed → the return path stops at it
    const md = app.mdoc as ModelDoc;
    md.remove(['devices', md.findEntity('device', 'hq-log')!.index, 'routes'], 'Remove routes');
    (app as unknown as { afterEdit(n?: string): void }).afterEdit();
    await tick();
    // an edit does not compute it again behind the user's back: the result is marked outdated; Refresh computes it on the model as it is now
    check('after an edit the result is marked outdated (the banner and the window say so), not computed again', /outdated: the model changed/.test(q('#trace-text')!.textContent || '') && !!q(':is(#toolwin, [data-an-root]) .an-outdated [data-an-refresh]') && /return path: Reachable within scope/.test(q('#trace-text')!.textContent || ''), q('#trace-text')!.textContent || '');
    check('the diagnosis says it is outdated and offers Refresh first; it is not recomputed', /Outdated: the model changed after this diagnosis/.test((q('#diag-flags') || { textContent: '' }).textContent || '') && (q('#diag-next [data-diag-act]') as HTMLElement | null)?.getAttribute('data-diag-act') === 'refresh', (q('#diag') || { textContent: 'no diagnosis' }).textContent || '');
    (q(':is(#toolwin, [data-an-root]) [data-an-refresh]') as HTMLElement).click();
    await tick();
    check('Refresh computes it again: without its default route the server has no way back', /return path: Blocked: 1 evaluated path stops at hq-log \(no route\)/.test(q('#trace-text')!.textContent || '') && !q(':is(#toolwin, [data-an-root]) .an-outdated'), q('#trace-text')!.textContent || '');
    app.undo();
    await tick();
    // Esc ends it; the form keeps what was typed
    (q('#canvas') as unknown as HTMLElement).focus();
    doc.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
    await tick();
    check('Esc in the diagram ends the trace first: nothing is marked, its banner row is gone; Analyze stays with the form and its values', (q('#mb-trace') as HTMLElement).hidden && traced('trace-main').length === 0 && !(q('#canvas') as unknown as Element).classList.contains('has-trace') && app.analyzeTask() === 'communication' && (q('#trace-from') as HTMLInputElement).value === 'muc-rtr:lan0');
    // the path stays marked only while Analyze is in front
    (q('#trace-go') as HTMLElement).click();
    await tick();
    const markedOpen = traced('trace-main').length > 0;
    (q('#ws-exit-banner') as HTMLElement).click();
    await tick();
    check('Exit Analyze removes the path from the diagram (a temporary overlay) and brings the editing panels back', markedOpen && traced('trace-main').length === 0 && !app.currentTrace() && app.workspace() === 'edit' && !!q('#outline-body'));
    check('Trace path… and Exit path trace are commands of the Analyze menu', !!q('#btn-trace[data-command="trace.open"]') && !!q('#btn-trace-exit[data-command="trace.exit"]') && (q('#btn-trace-exit') as HTMLButtonElement).disabled);
    app.select(null);
    (app.mdoc as ModelDoc).markSaved();
  }
}
