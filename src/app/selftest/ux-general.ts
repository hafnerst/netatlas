// Self-test section "ux-general" (src/app/selftest.ts runs it; "#selftest=ux-general" runs it alone):
// the first view, the panel chrome, the empty model, named undo, new objects in view, the Problems summary.
import { type SelfTestContext, tick } from './context';

export async function uxGeneral(ctx: SelfTestContext): Promise<void> {
  const { app, doc, q, click, check } = ctx;
  const view = doc.defaultView as Window;
  const rect = (e: Element): DOMRect => e.getBoundingClientRect();
  const zoomK = (): number => (app as unknown as { zoom: { k: number } }).zoom.k;

  // ---- GEN-1: the diagram is fitted once the panels have their width, and again when the canvas changes size
  {
    app.mdoc && app.mdoc.markSaved();
    app.loadExampleNamed('enterprise-wan.yaml');
    app.setView('physical');
    await tick(60);
    const canvas = rect(q('#canvas') as Element);
    const inCanvas = (): boolean => {
      const r = rect(q('#viewport') as Element);
      return r.left >= canvas.left - 1 && r.right <= canvas.right + 1 && r.top >= canvas.top - 1 && r.bottom <= canvas.bottom + 1;
    };
    const first = inCanvas();
    const fb = rect(q('#viewport') as Element);
    const firstBox = [fb.left, fb.top, fb.right, fb.bottom].map(Math.round).join(',');
    const main = q('main') as HTMLElement;
    main.style.gridTemplateColumns = '150px minmax(0, 1fr) 240px';
    await tick(80);
    const c2 = rect(q('#canvas') as Element);
    const r2 = rect(q('#viewport') as Element);
    const refit = r2.left >= c2.left - 1 && r2.right <= c2.right + 1;
    // a zoom by the user ends the automatic fit
    app.zoomBy(1.5);
    const k = zoomK();
    main.style.gridTemplateColumns = '';
    await tick(80);
    const kept = Math.abs(zoomK() - k) < 1e-9;
    check('first view: after a load the whole diagram is inside the canvas; it is fitted again when the canvas changes size, until the user zooms', first && refit && kept, `${first} ${refit} ${kept} · canvas ${[canvas.left, canvas.top, canvas.right, canvas.bottom].map(Math.round).join(',')} · diagram ${firstBox}`);
  }

  // ---- GEN-2: the keys card is folded, remembered; Edit is the default tab; legend rows do not collide (GEN-13)
  {
    app.loadExampleNamed('enterprise-wan.yaml');
    await tick(20);
    const keys = q('#keys') as HTMLDetailsElement;
    const folded = !keys.open;
    (keys.querySelector('summary') as HTMLElement).click();
    await tick();
    const remembered = view.localStorage.getItem('netatlas.keysCard') === 'open';
    (keys.querySelector('summary') as HTMLElement).click();
    await tick();
    const forgot = view.localStorage.getItem('netatlas.keysCard') === 'closed';
    check('the Mouse & keyboard card starts folded, and what the user chooses is remembered', folded && remembered && forgot, `${folded} ${remembered} ${forgot}`);
    check('after a load the Edit tab is the one in front', app.currentTab() === 'edit', app.currentTab());
    click('[data-tab="legend"]');
    await tick(20);
    const words = Array.prototype.slice.call(doc.querySelectorAll('#side-body .legend-row-code')) as HTMLElement[];
    // each code inside its column, its sentence beside it, all sentences starting at one place
    const texts = words.map((w) => w.querySelector('.legend-code + span') as HTMLElement);
    const apart = words.every((w, i) => {
      const code = w.querySelector('.legend-code') as HTMLElement;
      return code.scrollWidth <= code.clientWidth + 1 && rect(code).right <= rect(texts[i]).left + 1 && rect(texts[i]).top < rect(code).bottom && Math.abs(rect(texts[i]).left - rect(texts[0]).left) < 1;
    });
    // no other sample is a text too long for its swatch
    const long = (Array.prototype.slice.call(doc.querySelectorAll('#side-body .legend-row .swatch > text')) as Element[]).filter((t) => (t.textContent || '').length > 3 && !(t.parentElement as Element).querySelector('g'));
    // a sentence starts with a capital letter; a single term (a group kind such as "rack", "iBGP", "dsl") keeps its spelling, as in the exported legend
    const rows = (Array.prototype.slice.call(doc.querySelectorAll('#side-body .legend-row > span')) as HTMLElement[]).map((s) => (s.textContent || '').trim());
    const sentences = rows.filter((t) => /\s/.test(t));
    const capital = sentences.length > 0 && sentences.every((t) => !/^[a-z]/.test(t));
    check('legend: the samples that are text share one column with their sentences beside it, and every sentence starts with a capital letter', words.length > 1 && apart && !long.length && capital, `${words.length} ${apart} ${long.map((t) => t.textContent).join(',')} ${capital} ${sentences.filter((t) => /^[a-z]/.test(t)).slice(0, 2).join(' | ')}`);
    click('[data-tab="edit"]');
  }

  // ---- FORM-11: the marks are inline icons, not font glyphs
  {
    app.openAnalyze();
    await tick(40);
    const mark = q('#ws-icon svg.icon-svg') && !q('#sim-badge');
    await app.exitWorkspace();
    check('the Analyze banner and badge draw their mark as inline icons', !!mark);
    const note = app.mdoc ? doc.querySelector('.support-note .sup-i svg') : null;
    check('the support note’s info mark is an inline icon (when the form shows one)', note !== null || !doc.querySelector('.support-note'));
  }

  // ---- GEN-3, GEN-6, GEN-7: an empty model says what to do; undo names the step; a new object comes into view
  {
    app.mdoc && app.mdoc.markSaved();
    app.closeModel();
    app.newModel();
    await tick(40);
    const card = q('#empty-card') as HTMLElement;
    const shown = !card.hidden && rect(card).width > 0;
    const an = app.command('analyze.open')!.state(app);
    const sim = app.command('sim.start')!.state(app);
    check('a model with no device shows the card in the diagram; Analyze and Simulate give the reason', shown && !an.enabled && an.reason === 'Add at least one device first' && !sim.enabled && sim.reason === 'Add at least one device first', `${shown} ${an.reason} ${sim.reason}`);
    click('#ec-add');
    await tick(40);
    const added = !!app.session && app.session.model.devices.length === 1;
    check('the card’s + Add device adds a device and the card goes', added && (q('#empty-card') as HTMLElement).hidden, `${added}`);
    const ref = app.session!.state.selected;
    const el = ref ? (q(`#viewport [data-ref="${ref}"]`) as Element | null) : null;
    const c = rect(q('#canvas') as Element);
    const r = el ? rect(el) : null;
    check('a new object is in view in the diagram', !!r && r.left >= c.left && r.right <= c.right && r.top >= c.top && r.bottom <= c.bottom, r ? `${r.left} ${r.right} ${r.top} ${r.bottom} / ${c.left} ${c.right}` : 'no element');
    app.undo();
    await tick(20);
    const toast = (q('#toast') as HTMLElement).textContent || '';
    check('Undo names the step it took back, in the toast', /^Undone: Add device/.test(toast), toast);
    const t = q('#toast') as HTMLElement;
    check('the toast sits at the bottom of the diagram, not over its top', rect(t).top > c.top + c.height / 2, `${rect(t).top} ${c.top}`);
    app.redo();
    await tick(20);
    check('Redo names its step too', /^Redone: Add device/.test((q('#toast') as HTMLElement).textContent || ''));
  }

  // ---- GEN-14: the Problems tab says how many errors and warnings, and takes you to the line
  {
    app.mdoc && app.mdoc.markSaved();
    app.loadText('netatlas: 1\ntitle: t\ndevices:\n  - id: a\n  - id: a\n    bogus_key: 1\n', 'bad.yaml', 'file');
    await tick(40);
    click('[data-tab="problems"]');
    await tick(20);
    const sum = q('[data-problems-summary]');
    const text = sum ? sum.textContent || '' : '';
    check('Problems: a summary line counts the errors and warnings of the file (1 error, not 1 error(s))', /^\d+ errors?/.test(text) && !/\(s\)/.test(text), text);
    const go = q('#side-body [data-yaml-line]') as HTMLElement | null;
    if (go) {
      go.click();
      await tick(20);
      const ta = q('#yaml-src') as HTMLTextAreaElement | null;
      const line = Number(go.getAttribute('data-yaml-line'));
      const picked = !!ta && ta.value.slice(ta.selectionStart, ta.selectionEnd) === ta.value.split('\n')[line - 1];
      check('“Go to line” opens the YAML text with that line selected', !!ta && picked && app.currentTab() === 'yaml', `${line}`);
    } else check('“Go to line” is offered for a problem with a line', false, 'no button');
    app.mdoc && app.mdoc.markSaved();
  }

  // ---- UX3: one Analyze layout; the diagram's box is large and never changes size by itself
  {
    app.loadExampleNamed('enterprise-wan.yaml');
    await tick(20);
    const box = (id: string): string => {
      const r = (doc.getElementById(id) as HTMLElement).getBoundingClientRect();
      return `${Math.round(r.width)}x${Math.round(r.height)}`;
    };
    const seen: string[] = [];
    const note = async (): Promise<void> => {
      await tick(40);
      seen.push(box('canvas-wrap'));
    };
    await app.openAddressing();
    await note();
    check('UX3: Analyze has no layout choice (no Balanced / Diagram-focused / Results-focused control)', !q('[data-an-layout]') && !doc.body.hasAttribute('data-an-layout') && !/Results-focused|Diagram-focused|Balanced/.test((doc.getElementById('ws-an-dock') as HTMLElement).textContent || ''));
    app.setTraceForm({ from: 'muc-rtr:lan0', to: 'hq-log', service: '', vrf: 'auto', back: false });
    app.runTrace();
    await note();
    const item = q('#ws-an-dock [data-an-item]') as HTMLElement | null;
    if (item) app.selectAnalysisItem(item.getAttribute('data-an-item') as string);
    await note();
    app.runCommand('analyze.open');
    await note();
    app.analyzeBack();
    await note();
    check('UX3: the diagram keeps one box through a session (enter, result, evidence, another task, Back)', seen.length === 5 && new Set(seen).size === 1, seen.join(' | '));
    const main = (doc.querySelector('main') as HTMLElement).getBoundingClientRect();
    const cw = (doc.getElementById('canvas-wrap') as HTMLElement).getBoundingClientRect();
    const share = (cw.width * cw.height) / (main.width * main.height);
    if (doc.documentElement.clientWidth > 860) {
      check('UX3: the diagram is at least 30 % of the working area, and larger than the results, the question and the evidence', share >= 0.3 && ['sim-dock', 'outline', 'side'].every((id) => { const r = (doc.getElementById(id) as HTMLElement).getBoundingClientRect(); return cw.width * cw.height > r.width * r.height; }), `${Math.round(share * 100)} %`);
    }
    await app.exitWorkspace();
  }
}
