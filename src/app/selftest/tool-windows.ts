// Self-test section "tool-windows" (src/app/selftest.ts runs it; "#selftest=tool-windows" runs it alone).
import { singlePointsOfFailure } from '../../analysis/failure';
import { ModelDoc } from '../../editor/document';
import { spofCsv, spofRows } from '../../ui/spof';
import { type SelfTestContext, tick } from './context';

export async function toolWindows(ctx: SelfTestContext): Promise<void> {
  const { app, doc, click, check, q } = ctx;
  // ------------------------------------------------ tool windows: Analyze and Simulate, no side tabs, no scenarios
  {
    app.loadExampleNamed('enterprise-wan.yaml');
    click('[data-view-btn="physical"]');
    await tick();
    const yamlBefore = app.exportText();
    const menuIds = (id: string): string[] => Array.from(doc.querySelectorAll(`#${id} [data-command]`)).map((e) => e.getAttribute('data-command') || '');
    check(
      'Analyze holds Overview, Communication (with Diagnose communication and Clear path trace), Resilience (single-component failures, outage impact, capacity), Design review (requirements, findings), Addressing, then Focus… and Exit focus; Simulate holds Start simulation…, Experiments… and Exit simulation',
      menuIds('analyze-menu').join(' ') === 'analyze.overview trace.open analyze.diagnose trace.exit analyze.spof analyze.outage analyze.capacity analyze.checks analyze.findings analyze.addressing focus.window focus.exit' && menuIds('simulate-menu').join(' ') === 'sim.start sim.experiments sim.exit' && Array.from(doc.querySelectorAll('#analyze-menu [data-command]')).every((e) => (e.getAttribute('data-command') === 'focus.window') === e.hasAttribute('aria-haspopup')),
      menuIds('analyze-menu').join(' ') + ' | ' + menuIds('simulate-menu').join(' '),
    );
    check('the side panel has no Analysis and no Simulation tab', !q('#side .tabs [data-tab="analysis"]') && !q('#side .tabs [data-tab="simulation"]') && doc.querySelectorAll('#side .tabs button[data-tab]').length === 6);
    // scenarios, X and the step keys are gone
    app.select('link:l-hq-isp1');
    (q('#canvas') as unknown as HTMLElement).focus();
    for (const key of ['x', '[', ']']) doc.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true }));
    await tick();
    check('X, [ and ] do nothing: there is no way to fail objects outside a simulation, and no scenarios', !app.simulationOn() && (q('#mode-banner') as HTMLElement).hidden && !app.commands.some((c) => /^sim\.(add|prev|next|save|templates|traffic)/.test(c.id)) && app.exportText() === yamlBefore);
    // Single points of failure: in the Analyze workspace
    click('#analyze-btn');
    (q('#btn-spof') as HTMLElement).click();
    await tick();
    const left = q('#ws-an-left') as HTMLElement;
    const rows = (): HTMLElement[] => Array.from(doc.querySelectorAll('[data-an-root] .spof-table tbody tr')) as HTMLElement[];
    check(
      'Analyze → Resilience: single-component failures enters the Analyze workspace: its panels named (Question, Evidence, Answer and results), the banner with Exit Analyze, Analyze marked in the menu bar; the filter has the focus; no modal dialog',
      app.analyzeTask() === 'resilience' && app.workspace() === 'analyze' && q('#sim-setup-title')!.textContent === 'Question' && q('#sim-actions-title')!.textContent === 'Evidence' && q('#sim-dock-title')!.textContent === 'Answer and results' && !(q('#mb-ws') as HTMLElement).hidden && /Exit Analyze/.test(q('#ws-exit-banner')!.textContent || '') && q('#analyze-btn')!.getAttribute('aria-current') === 'true' && doc.activeElement === q('#spof-filter') && !(q('#modal') as HTMLDialogElement).open && q('[data-an-task="resilience"]')!.getAttribute('aria-checked') === 'true',
    );
    // the service impact is checked in steps (the page stays usable): wait for it
    for (let k = 0; k < 400 && !app.spofServiceDone(); k++) await tick();
    const heads = Array.from(doc.querySelectorAll('[data-an-root] .spof-table thead th')).map((h) => (h.textContent || '').replace(/[▲▼]/g, '').trim());
    check(
      'what is evaluated is explained (on the left); the table at the bottom has separate measures, none summed — requirements no longer satisfied (most first), configured dependencies unavailable, devices disconnected, relations unavailable — and a status; Show in diagram on each row',
      /failing alone/.test(left.textContent || '') && /none is a business criticality or a probability/.test(left.textContent || '') && heads.slice(0, 7).join('|') === 'Element|Type|Requirements no longer satisfied|Configured dependencies unavailable|Devices disconnected|Relations unavailable|Status' && !heads.some((h) => /Structural impact/.test(h)) && app.spofServiceDone() && rows().length > 5 && q('[data-an-root] [data-spof-sort="reqs"]')!.closest('th')!.getAttribute('aria-sort') === 'descending' && rows().every((r) => !!r.querySelector('[data-spof-show]')) && !!q('#ws-an-dock .spof-table'),
      heads.join('|'),
    );
    const measure = (r: HTMLElement): number => parseInt(((r.children[2] as HTMLElement).textContent || '').replace(/^None affected.*/, '0'), 10) || 0;
    const impacts = rows().map(measure);
    check('the most requirements no longer satisfied first; every value explicit (a count or None affected, never a bare dash)', impacts.every((v, i) => i === 0 || impacts[i - 1] >= v) && rows().every((r) => Array.from(r.querySelectorAll('td[data-measure]')).every((c) => /^(\d|None affected|Checking|Not evaluated)/.test((c.textContent || '').trim()))), impacts.join(','));
    (q('[data-an-root] [data-spof-sort="element"]') as HTMLElement).click();
    await tick();
    const names = rows().map((r) => (r.firstElementChild as HTMLElement).textContent || '');
    check('a header sorts (aria-sort), and keeps the focus', q('[data-an-root] [data-spof-sort="element"]')!.closest('th')!.getAttribute('aria-sort') === 'ascending' && names.join('\n') === names.slice().sort((x, y) => (x.toLowerCase() < y.toLowerCase() ? -1 : x.toLowerCase() > y.toLowerCase() ? 1 : 0)).join('\n') && doc.activeElement === q('[data-an-root] [data-spof-sort="element"]'));
    const filter = q('#spof-filter') as HTMLInputElement;
    filter.focus();
    filter.value = 'hq-fw';
    filter.dispatchEvent(new Event('input', { bubbles: true }));
    await tick();
    check('the filter narrows the rows and says how many are shown; the focus stays in it', rows().length >= 1 && rows().length < impacts.length && rows().every((r) => /hq-fw/.test(r.textContent || '')) && / of \d+ single-component failures shown/.test(q('#spof-status')!.textContent || '') && doc.activeElement === filter);
    (q('[data-an-root] tr[data-spof="device:hq-fw"] [data-spof-show]') as HTMLElement).click();
    await tick();
    check('Show in diagram selects it in the diagram; Analyze stays', app.session!.state.selected === 'device:hq-fw' && app.analyzeTask() === 'resilience');
    (q('[data-an-root] tr[data-spof="device:hq-fw"]') as HTMLElement).click();
    await tick();
    check('a row selected: what its failure affects in the evidence panel (the four measures apart), the row marked, its objects in the diagram', app.analyzeSelection() === 'spof:device:hq-fw' && q('#ws-an-right #an-detail')!.getAttribute('data-ev-kind') === 'Failure impact' && /Requirements no longer satisfied[\s\S]*Configured dependencies unavailable[\s\S]*Devices disconnected[\s\S]*Relations unavailable/.test(q('#ws-an-right #an-detail')!.textContent || '') && !!q('[data-an-root] tr[data-spof="device:hq-fw"].an-selected') && !!q('#viewport [data-ref="device:hq-fw"].ws-sel'));
    (q('[data-an-root] tr[data-spof="device:hq-fw"] [data-spof-whatif]') as HTMLElement).click();
    await tick();
    check('Investigate on a row: Outage impact with the same component prepared — nothing analyzed yet, the keyboard on Analyze impact; Back returns', app.analyzeMode() === 'outage' && !!q('#ws-an-left [data-oi-pick="device:hq-fw"]') && !q('#ws-an-dock #oi-summary') && doc.activeElement === q('#oi-go') && /Back to Resilience/.test((q('#an-back') || { textContent: '' }).textContent || ''));
    (q('#oi-go') as HTMLElement).click();
    await tick();
    check('… Analyze impact: the comparison in the results, the outage’s component marked in the diagram, the model unchanged', /Outage: hq-fw/.test((q('#ws-an-dock #oi-summary') || { textContent: '' }).textContent || '') && !!q('#viewport [data-ref="device:hq-fw"].ws-sel') && app.exportText() === yamlBefore);
    filter.value = '';
    filter.dispatchEvent(new Event('input', { bubbles: true }));
    await tick();
    const csv = spofCsv(spofRows(app.session!.model, singlePointsOfFailure(app.session!.model)));
    check('the table as CSV: a header and a line per structural single point', /^element,type,cuts_off,relations_down,devices_cut_off,relations_down_count,structural_impact,services_unavailable,service_impact,requirements_unsatisfied,requirements,context\n/.test(csv) && csv.trim().split('\n').length === singlePointsOfFailure(app.session!.model).length + 1);
    // F6 / Shift+F6: the focus region by region: the right panel, the bottom panel, the left panel, the diagram
    (q('#canvas') as unknown as HTMLElement).focus();
    const regionOf = (): string => (['topbar', 'outline', 'canvas-wrap', 'side', 'sim-dock', 'toolwin'].find((id) => (q('#' + id) as HTMLElement).contains(doc.activeElement)) || 'none');
    const f6 = (shift = false): string => {
      doc.dispatchEvent(new KeyboardEvent('keydown', { key: 'F6', shiftKey: shift, bubbles: true, cancelable: true }));
      return regionOf();
    };
    const seq = [f6(), f6(), f6(), f6(), f6()];
    const back = f6(true);
    check('F6 moves the keyboard focus region by region in the workspace (the right panel, the results, the header with its menus, the left panel, the diagram), Shift+F6 back', seq.join() === 'side,sim-dock,topbar,outline,canvas-wrap' && back === 'outline', seq.join() + ' / ' + back);
    // the header region lands on a control of the header, and F6 leaves it for the next region
    (q('#canvas') as unknown as HTMLElement).focus();
    f6(true);
    f6(true);
    check('F6 reaches the header: the focus is on one of its buttons (the File menu button or the overflow button), and Shift+F6 leaves it', regionOf() === 'topbar' && (doc.activeElement as HTMLElement).tagName === 'BUTTON' && !!(doc.activeElement as HTMLElement).closest('header.topbar') && f6(true) === 'sim-dock', regionOf());
    (q('#canvas') as unknown as HTMLElement).focus();
    // Esc in the diagram leaves Analyze: the editing panels again, the focus not lost
    doc.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
    await tick();
    check('Esc in the diagram leaves Analyze: the Objects list and the Inspector again; the focus not lost on the page', app.workspace() === 'edit' && !doc.body.hasAttribute('data-workspace') && !!q('#outline-body') && (q('#sim-dock') as HTMLElement).hidden && doc.activeElement !== doc.body && q('#analyze-btn')!.getAttribute('aria-current') !== 'true');
    check('nothing of this changes the model or adds an undo step', app.exportText() === yamlBefore && (q('#btn-undo') as HTMLButtonElement).disabled);
    // both themes: the workspace's panels and frame
    for (const theme of ['light', 'dark'] as const) {
      app.theme.set(theme);
      app.openSpof();
      await tick();
      const cs = doc.defaultView!.getComputedStyle(q('#sim-dock') as Element);
      const th = doc.defaultView!.getComputedStyle(q('[data-an-root] .spof-table th') as Element);
      const frame = doc.defaultView!.getComputedStyle(q('#canvas-wrap') as Element, '::after');
      check(`${theme} theme: the workspace has the theme’s panel colours, and the frame inside the diagram`, cs.backgroundColor !== 'rgba(0, 0, 0, 0)' && th.color !== cs.backgroundColor && /inset/.test(frame.boxShadow || ''));
    }
    await app.exitWorkspace();
    // ---- the tool windows that remain (Saved views here): collapse, move, resize, dock, one at a time, Esc
    app.openSavedViews();
    await tick();
    const win = q('#toolwin') as HTMLElement;
    check('a tool window (Saved views): role dialog without aria-modal, labelled by its title, with a close button', app.toolWindow() === 'views' && win.getAttribute('role') === 'dialog' && !win.hasAttribute('aria-modal') && win.getAttribute('aria-labelledby') === 'tw-title' && q('#tw-title')!.textContent === 'Saved views' && !!q('#toolwin .tw-close[aria-label]'));
    (q('#toolwin .tw-collapse') as HTMLElement).click();
    await tick();
    check('Collapse folds it to its title bar (aria-expanded false); Expand opens it again', (q('#tw-body') as HTMLElement).hidden && q('#toolwin .tw-collapse')!.getAttribute('aria-expanded') === 'false');
    (q('#toolwin .tw-collapse') as HTMLElement).click();
    await tick();
    const g0 = app.windows()!.geometry()!;
    (q('#toolwin .tw-move') as HTMLElement).dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowLeft', shiftKey: true, bubbles: true, cancelable: true }));
    (q('#toolwin .tw-grip') as HTMLElement).dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true, cancelable: true }));
    await tick();
    const g1 = app.windows()!.geometry()!;
    check('the move handle and the resize grip work with the arrow keys (Shift: further)', g1.x === g0.x - 64 && g1.h === g0.h + 16, `${g0.x},${g0.h} → ${g1.x},${g1.h}`);
    app.openBrowse();
    await tick();
    check('opening another window replaces it (one at a time)', app.toolWindow() === 'browse' && doc.querySelectorAll('#toolwin').length === 1);
    app.openSavedViews();
    await tick();
    const g2 = app.windows()!.geometry()!;
    check('… and the window opens again where it was left, at its size (local storage)', g2.x === g1.x && g2.h === g1.h && g2.w === g1.w);
    (q('#toolwin .tw-dock') as HTMLElement).click();
    await tick();
    const r = win.getBoundingClientRect();
    const canvasR = (q('#canvas-wrap') as HTMLElement).getBoundingClientRect();
    check('Dock: a full-width panel at the bottom, under the diagram (it takes room, it covers nothing); the page doesn’t scroll', doc.body.classList.contains('tw-docked') && Math.abs(r.width - doc.documentElement.clientWidth) < 2 && r.top >= canvasR.bottom - 1 && doc.documentElement.scrollHeight <= doc.documentElement.clientHeight + 1 && q('#toolwin .tw-dock')!.getAttribute('aria-pressed') === 'true');
    (q('#toolwin .tw-dock') as HTMLElement).click();
    await tick();
    (q('#vw-name') as HTMLElement).focus();
    (q('#vw-name') as HTMLElement).dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
    await tick();
    check('Esc closes the window; the focus goes back to the main window (not lost on the page)', !app.toolWindowOpen() && win.hidden && doc.activeElement !== doc.body && !win.contains(doc.activeElement));
    for (const theme of ['light', 'dark'] as const) {
      app.theme.set(theme);
      app.openSavedViews();
      await tick();
      const cs = doc.defaultView!.getComputedStyle(win);
      check(`${theme} theme: a tool window has the theme’s panel colours and a border`, cs.backgroundColor !== 'rgba(0, 0, 0, 0)' && cs.borderTopStyle !== 'none');
    }
    app.closeToolWindow();
    app.theme.set('dark');
    app.select(null);
    (app.mdoc as ModelDoc).markSaved();
  }
}
