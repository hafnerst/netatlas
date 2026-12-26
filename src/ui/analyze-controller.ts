/**
 * The Analyze workspace (extracted from App, as SimController was): which
 * task is in front (the one view, or the path trace), the item selected in
 * each, Back, the panels' layout, the evidence panel and its diagram
 * actions.
 *
 * The tasks themselves (onoff-task.ts, comm-task.ts) are registered here:
 * the controller asks them for their panels, their marks and their actions
 * from the evidence. Nothing here computes a result, changes the model or
 * moves a clock.
 */
import type { AnalysisContext } from '../analysis/result';
import type { Session } from '../diagram/session';
import type { ModelDoc } from '../editor/document';
import { splitRef } from '../model/queries';
import { clockText, contextKindText } from './analysis-ui';
import { el } from './dom';
import { EvidenceView, evidenceHint, evidencePanel } from './evidence';
import { findFocusKey, focusKey } from './focus-key';
import type { AnalyzeTaskModule } from './analyze-task';
import { ANALYZE_TASKS, AnalyzeTask } from './workspace';

/** The three panels of a task: its question, its answer and results, the evidence of the selected item. */
export interface AnalyzeParts {
  left: Node;
  bottom: Node;
  right: Node;
  empty: boolean;
}


/** What the controller needs of the app. */
export interface AnalyzeHost {
  doc: Document;
  session(): Session | null;
  mdoc(): ModelDoc | null;
  /** is Analyze the workspace in front? */
  inAnalyze(): boolean;
  /** enter Analyze with a task (or switch to it there) */
  show(task: AnalyzeTask): void;
  runCommand(id: string): void;
  /** the next computation reads a snapshot of the simulation */
  readsSnapshot(): boolean;
  refName(ref: string): string;
  select(ref: string | null, reveal: boolean): void;
  toast(text: string): void;
  replacePanel(id: string, content: HTMLElement): void;
  simPanelTab(tab: 'setup' | 'actions' | 'results', focus: boolean): void;
  applyHighlight(): void;
  updateModeBanner(): void;
  updateChrome(): void;
  render(): void;
  fit(): void;
  /** zoom the diagram to the objects drawn for these references (false: none is drawn in this view) */
  fitRefs(refs: string[]): boolean;
  zoom(): { k: number; tx: number; ty: number };
  setZoom(z: { k: number; tx: number; ty: number }): void;
  exitFocus(): void;
  enterContextFocus(spec: { kind: 'timing' | 'app'; device: string }): boolean;
  /** the panels' height back to the layout's default */
  applyDockHeight(): void;
}

export class AnalyzeController {
  /** the tasks, registered by the app */
  private tasks = new Map<AnalyzeTask, AnalyzeTaskModule>();

  /** Register a task's module: its panels, marks and actions are asked of it. */
  register(task: AnalyzeTask, m: AnalyzeTaskModule): void {
    this.tasks.set(task, m);
  }

  /** The module of the task in front. */
  private front(): AnalyzeTaskModule | undefined {
    return this.tasks.get(this.task);
  }

  /** What a task leaves when another takes its place (the path in the diagram, the background check). */
  leaveTask(task: AnalyzeTask): void {
    const t = this.tasks.get(task);
    if (t && t.leave) t.leave();
  }

  /** the task in front in Analyze: the one view, or the path trace */
  task: AnalyzeTask = 'analyze';
  /** the selected result item of each task and mode (kept while another is in front; '-': none chosen, not even the default) */
  sels = new Map<string, string>();
  /** where Back returns: the tasks and items an investigation came from (newest last; at most 12) */
  backStack: Array<{ task: AnalyzeTask; sel: string; label: string; scroll: number }> = [];
  /** the control an evidence selection was opened from: the focus returns to it when the evidence is let go */
  origin: { attr: string; value: string } | null = null;
  /** a focus entered from Analyze (cleared when Analyze is left; a focus from elsewhere is not Analyze's) */
  focusEntered = false;
  /** the view before Fit relevant objects or Show only relevant objects (Restore previous view) */
  savedView: { k: number; tx: number; ty: number; focus: boolean } | null = null;
  /** the selected item's objects (set when the panels are drawn) */
  selRefs: string[] = [];

  constructor(private readonly host: AnalyzeHost) {}

  /** The task in front ('' when Analyze is not). */
  activeTask(): AnalyzeTask | '' {
    return this.host.inAnalyze() ? this.task : '';
  }

  key(task: AnalyzeTask = this.task): string {
    return task;
  }

  /** The item selected in the task in front, as chosen ('' none chosen yet; '-' let go). */
  get sel(): string {
    return this.sels.get(this.key()) || '';
  }

  set sel(v: string) {
    if (v) this.sels.set(this.key(), v);
    else this.sels.delete(this.key());
  }

  /** The item the task in front shows the evidence of: the one chosen, else the task's default (Communication: see commDefaultItem). */
  selection(): string {
    const v = this.sel;
    if (v === '-') return '';
    if (v) return v;
    const t = this.front();
    return t && t.defaultItem ? t.defaultItem() : '';
  }

  /** Analyze's overlays and work are cleared (the path, a focus entered here, the background check); results and selections stay. */
  leave(): void {
    // (what the tasks leave: the path in the diagram, the background check)
    this.tasks.forEach((t) => {
      if (t.leave) t.leave();
    });
    const s = this.host.session();
    if (this.focusEntered && s && s.state.focus) this.host.exitFocus();
    this.focusEntered = false;
    this.savedView = null;
    this.backStack = [];
    this.origin = null;
  }

  /** Escape in Analyze: the selected evidence is let go (true: one was). */
  escape(): boolean {
    // (a default selection — Communication's first item — is no choice to let go: Esc goes on to the path)
    if (this.sel && this.sel !== '-') {
      this.closeEvidence();
      return true;
    }
    return false;
  }

  /** The Analyze banner's line: the task, what the next computation reads, that nothing is changed. */
  noteLine(): string {
    const t = ANALYZE_TASKS.find((x) => x.id === this.task) as { label: string };
    const snap = this.host.readsSnapshot() ? 'a snapshot of the simulation (paused while Analyze is in front)' : 'the configured model';
    const off = this.task === 'analyze' ? ' What you turn off is a what-if only.' : '';
    // the task's name only when it is not the workspace's own (R2-17: "Analyze: Analyze" said it twice)
    return `${t.label === 'Analyze' ? 'Analyze' : `Analyze: ${t.label}`} — reads ${snap}. The model is unchanged; nothing is sent.${off}`;
  }

  /** The diagram's marks of Analyze: the selected item's objects. */
  marks(): Map<string, string> | null {
    if (!this.host.inAnalyze()) return null;
    const t = this.front();
    const own = t && t.marks ? t.marks() : null;
    if (!this.selRefs.length && (!own || !own.size)) return null;
    const out = new Map<string, string>(own || []);
    for (const r of this.selRefs) out.set(r, ((out.get(r) || '') + ' ws-target ws-sel').trim());
    return out;
  }

  /** Is Analyze laid out one surface at a time (a narrow window)? */
  narrow(): boolean {
    const t = this.host.doc.getElementById('spt-setup');
    return !!t && t.getClientRects().length > 0;
  }

  /**
   * Select a result item of the task in front: its evidence on the right,
   * its objects marked. Nothing is computed again and no clock moves. With
   * `reveal`, the evidence comes into view (a narrow window: its tab) and
   * its heading takes the keyboard; the control it was chosen from is where
   * the focus returns when it is let go.
   */
  selectItem(key: string, reveal = true): void {
    const a = this.host.doc.activeElement as HTMLElement | null;
    const dock = this.host.doc.getElementById('ws-an-dock');
    if (key && a && dock && dock.contains(a)) this.origin = focusKey(a);
    this.sel = key || '-';
    this.render('results');
    if (reveal && key) this.revealEvidence();
  }

  /** The evidence in view: a narrow window shows its tab; its heading (or the decision shown) takes the keyboard. */
  revealEvidence(): void {
    if (this.narrow()) this.host.simPanelTab('actions', false);
    const right = this.host.doc.getElementById('ws-an-right');
    const t = right ? ((right.querySelector('#diag-rule') || right.querySelector('#an-ed-h, #an-detail')) as HTMLElement | null) : null;
    if (t) {
      if (!t.hasAttribute('tabindex')) t.setAttribute('tabindex', '-1');
      t.focus({ preventScroll: true });
      // (the panel from its top: what the evidence describes, then the part that took the focus)
      const panel = right ? (right.closest('.sim-panel') as HTMLElement | null) : null;
      if (panel) panel.scrollTop = 0;
      if (t.id === 'diag-rule' && typeof t.scrollIntoView === 'function') t.scrollIntoView({ block: 'nearest' });
    }
  }

  /** The results in view (a narrow window: their tab) after a computation. */
  revealResults(): void {
    if (this.host.inAnalyze() && this.narrow()) this.host.simPanelTab('results', false);
  }

  /** Let the selected evidence go: the results stay; the focus returns to where it was chosen from. */
  closeEvidence(): void {
    const back = this.origin;
    this.sel = '-';
    this.origin = null;
    this.render('results');
    const dock = this.host.doc.getElementById('ws-an-dock');
    const t = back && dock ? findFocusKey(dock, back) : null;
    if (t) {
      if (this.narrow()) this.host.simPanelTab('results', false);
      t.focus();
    }
  }

  /** Open another task from evidence, remembering where Back returns. */
  go(label: string, go: () => void): void {
    const dock = this.host.doc.getElementById('ws-an-dock');
    this.backStack.push({ task: this.task, sel: this.sel, label, scroll: dock ? dock.scrollTop : 0 });
    if (this.backStack.length > 12) this.backStack.shift();
    go();
  }

  /** Back: the task, the item and the place in the results an investigation came from (nothing is computed again). */
  back(): boolean {
    const b = this.backStack.pop();
    if (!b) return false;
    this.host.show(b.task);
    this.sel = b.sel;
    this.render();
    const dock = this.host.doc.getElementById('ws-an-dock');
    if (dock) dock.scrollTop = b.scroll;
    const it = b.sel && dock ? (Array.prototype.find.call(dock.querySelectorAll('[data-an-item]'), (x: Element) => x.getAttribute('data-an-item') === b.sel) as HTMLElement | undefined) : undefined;
    if (it) it.focus({ preventScroll: true });
    else {
      const first = this.host.doc.querySelector('#ws-an-left button, #ws-an-left input') as HTMLElement | null;
      if (first) first.focus();
    }
    return true;
  }

  /**
   * Draw the Analyze panels again (after an edit, a result, a selection).
   * `results`: the question's controls stay as they are (the caret, the
   * focus). `sides`: the one view's left and right panes, not its addressing.
   */
  render(only?: 'results' | 'sides'): void {
    if (!this.host.inAnalyze() || !this.host.session() || !this.host.mdoc()) return;
    const doc = this.host.doc;
    this.selRefs = [];
    const p = this.parts();
    const wrap = (kids: Node[], cls: string): HTMLElement => {
      const w = el(doc, 'div', { class: cls, 'data-an-root': this.task });
      for (const k of kids) w.appendChild(k);
      return w;
    };
    if (only !== 'results') this.host.replacePanel('ws-an-left', wrap(this.head().concat([p.left]), 'an-left'));
    if (only !== 'sides') this.host.replacePanel('ws-an-dock', wrap(this.task === 'analyze' ? [p.bottom] : [this.dockHead(), p.bottom], 'an-dock'));
    this.host.replacePanel('ws-an-right', wrap([p.right], 'an-right'));
    this.host.applyHighlight();
    if (!only) this.host.updateModeBanner();
  }

  /** The Question panel's head: Back, and from the path trace the way back to the one view. */
  private head(): Node[] {
    const doc = this.host.doc;
    const out: Node[] = [];
    if (this.backStack.length) {
      const b = el(doc, 'button', { type: 'button', class: 'mini an-back', id: 'an-back', title: 'Return to the result this investigation came from' }, ['← Back to ' + this.backStack[this.backStack.length - 1].label]);
      b.addEventListener('click', () => void this.back());
      out.push(b);
    }
    if (this.task !== 'analyze') {
      const b = el(doc, 'button', { type: 'button', class: 'mini', id: 'an-to-view', title: 'Turn things off and see what breaks, the weak spots, the addressing' }, ['← Analyze']);
      b.addEventListener('click', () => this.host.runCommand('analyze.open'));
      out.push(b);
    }
    return out;
  }

  /** The results panel's head: what it answers (the path trace; the one view has its own headings). */
  private dockHead(): HTMLElement {
    const doc = this.host.doc;
    const t = ANALYZE_TASKS.find((x) => x.id === this.task) as { label: string };
    return el(doc, 'div', { class: 'an-dock-head' }, [el(doc, 'h3', { class: 'an-dock-title', id: 'an-dock-h' }, [t.label])]);
  }

  /** The evidence panel of an item (or the hint when nothing is selected). */
  evidence(v: EvidenceView | null, hint: string): { right: Node; empty: boolean } {
    if (!v) return { right: evidenceHint(this.host.doc, hint), empty: true };
    this.selRefs = v.objects.map((o) => o.ref);
    const back = this.backStack.length ? 'Back to ' + this.backStack[this.backStack.length - 1].label : '';
    return {
      right: evidencePanel(this.host.doc, v, { restorable: !!this.savedView, back }, { next: (id, ref) => this.next(id, ref), goto: (r) => this.host.select(r, true), view: (k) => this.viewAction(k), back: () => void this.back(), close: () => this.closeEvidence() }),
      empty: false,
    };
  }

  /** A context's words for the evidence panel: the result's source, scope and time. */
  contextText(c: AnalysisContext | null, at: number, layers: string[] = []): string {
    if (!c) return 'No result';
    return `${contextKindText(c)}${layers.length ? ' · ' + layers.join(' · ') : ''} · ${c.scope}${at ? ' · computed ' + clockText(at) : ''}`;
  }

  /** The three panels of the task in front: its question, its answer and results, the evidence of the selected item. */
  private parts(): AnalyzeParts {
    const t = this.front();
    return (t as AnalyzeTaskModule).parts();
  }

  /** An action of the evidence panel's Inspect next (see the module comments of trace.ts). */
  private next(id: string, ref?: string): void {
    const s = this.host.session();
    if (!s) return;
    const r = ref || '';
    switch (id) {
      case 'select':
        return this.selectItem(r);
      case 'focus-timing':
      case 'focus-app':
        this.host.select('device:' + r, true);
        if (s.state.focus) this.host.exitFocus();
        if (this.host.enterContextFocus(id === 'focus-timing' ? { kind: 'timing', device: r } : { kind: 'app', device: r })) this.focusEntered = true;
        return;
    }
    // (the tasks' own actions: each id is one task's)
    for (const t of Array.from(this.tasks.values())) if (t.next && t.next(id, r)) return;
  }

  /** What Back says it returns to: the task and the item in front. */
  backLabel(): string {
    const t = (ANALYZE_TASKS.find((x) => x.id === this.task) as { label: string }).label;
    const sel = this.selection();
    const h = this.host.doc.getElementById('an-ev-h');
    return sel && h ? `${t}: ${h.textContent}` : t;
  }

  /**
   * The diagram actions of the evidence: Locate (the first object selected
   * and in view), Fit (the view zoomed to the objects), Show only (a Focus on
   * the devices they name: a display filter, the analysis keeps its scope),
   * Restore (the zoom and the display as they were before Fit or Show only).
   */
  private viewAction(kind: 'locate' | 'fit' | 'only' | 'restore'): void {
    const s = this.host.session();
    if (!s) return;
    const refs = this.selRefs;
    if (kind === 'locate') {
      if (refs.length) this.host.select(refs[0], true);
      return;
    }
    if (kind === 'restore') {
      const v = this.savedView;
      if (!v) return;
      this.savedView = null;
      if (!v.focus && s.state.focus) this.host.exitFocus();
      this.host.setZoom({ k: v.k, tx: v.tx, ty: v.ty });
      this.render('results');
      return;
    }
    if (!this.savedView) {
      const z = this.host.zoom();
      this.savedView = { k: z.k, tx: z.tx, ty: z.ty, focus: !!s.state.focus };
    }
    if (kind === 'fit') {
      if (!this.host.fitRefs(refs)) this.host.toast('None of these objects is drawn in this view.');
    } else {
      const devs = Array.from(new Set(refs.map((r) => this.deviceOf(r)).filter((d): d is string => !!d)));
      if (!devs.length) this.host.toast('These objects name no device to show.');
      else {
        const h = this.host.doc.getElementById('an-ev-h');
        if (s.state.focus) s.endFocus();
        if (s.setFocus('device:' + devs[0], 1, { kind: 'set', devices: devs, label: h ? h.textContent || 'The result' : 'The result' })) {
          this.focusEntered = true;
          this.host.render();
          this.host.updateChrome();
          this.host.fit();
        }
      }
    }
    this.render('results');
  }

  /** The device an object reference stands for (a device, an interface's device). */
  private deviceOf(ref: string): string | null {
    const [kind, id] = splitRef(ref);
    const m = (this.host.session() as Session).model;
    if (kind === 'device') return m.index.devices.has(id) ? id : null;
    if (kind === 'iface') return id.slice(0, id.indexOf(':'));
    if (kind === 'link') {
      const l = m.index.links.get(id);
      return l ? l.a.device : null;
    }
    return null;
  }
}
