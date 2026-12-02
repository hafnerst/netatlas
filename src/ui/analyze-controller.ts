/**
 * The Analyze workspace (extracted from App, as SimController was): which
 * task and mode are in front, the item selected in each, Back, the
 * session's history of results, the panels' layout, the evidence panel and
 * its diagram actions, and the overview with its explored component.
 *
 * The tasks themselves (Communication, Resilience, Design review,
 * Addressing) still live in App: the controller asks the host for their
 * panels, their result on screen, their actions from the evidence, and their
 * state when a result is reopened from the history. Nothing here computes a
 * result, changes the model or moves a clock.
 */
import { AnalysisContext, contextText } from '../analysis/result';
import { serviceDependencies } from '../analysis/dependencies';
import { whatIf } from '../analysis/whatif';
import type { Session } from '../diagram/session';
import type { ModelDoc } from '../editor/document';
import { fingerprintId } from '../model/fingerprint';
import { splitRef } from '../model/queries';
import type { Model } from '../model/types';
import { clockText, contextKindText } from './analysis-ui';
import { el } from './dom';
import { EvidenceView, evidenceHint, evidencePanel, radioNav } from './evidence';
import { downloadText, pictureBaseName } from './files';
import { findFocusKey, focusKey } from './focus-key';
import { Explorer, HistoryEntry, OverviewFacts, boundHistory, overviewEvidence, overviewRequest, overviewResults, runtimeAddressed, taskLabel } from './overview';
import type { AnalyzeTaskModule } from './analyze-task';
import { ANALYZE_TASKS, AnalyzeTask, REVIEW_MODES, RESILIENCE_MODES, ResilienceMode, ReviewMode } from './workspace';

/** The three panels of a task: its question, its answer and results, the evidence of the selected item. */
export interface AnalyzeParts {
  left: Node;
  bottom: Node;
  right: Node;
  empty: boolean;
}

export type AnalyzeLayout = 'balanced' | 'diagram' | 'results';

/** What the controller needs of the app. */
export interface AnalyzeHost {
  doc: Document;
  session(): Session | null;
  mdoc(): ModelDoc | null;
  /** is Analyze the workspace in front? */
  inAnalyze(): boolean;
  /** enter Analyze with a task (or switch to it there) */
  show(task: AnalyzeTask, mode?: ResilienceMode | ReviewMode): void;
  /** the Overview's facts of the evaluated requirements */
  evaluatedRequirements(): OverviewFacts['evaluated'];
  /** Overview: communication from this device or interface ('' none) */
  communicationFrom(id: string): void;
  /** Overview: the network in Addressing */
  addressingAt(id: string): void;
  diagnoseSelection(): void;
  prepareOutage(refs: string[]): void;
  /** Resilience and Design review in one of their modes */
  openResilience(mode: ResilienceMode): void;
  openReview(mode: ReviewMode): void;
  runCommand(id: string): void;
  /** the next computation reads a snapshot of the simulation */
  readsSnapshot(): boolean;
  /** a simulation is running */
  simulating(): boolean;
  /** the model changed since this one (a result computed on it is outdated) */
  outdatedSince(m: Model): boolean;
  appVersion(): string;
  refName(ref: string): string;
  select(ref: string | null, reveal: boolean): void;
  toast(text: string): void;
  replacePanel(id: string, content: HTMLElement): void;
  simPanelTab(tab: 'setup' | 'actions' | 'results', focus: boolean): void;
  cancelEditor(): void;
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
  resetDockHeight(): void;
  applyDockHeight(): void;
}

export class AnalyzeController {
  /** the tasks (the overview is the controller's own), registered by the app */
  private tasks = new Map<AnalyzeTask, AnalyzeTaskModule>();

  /** Register a task's module: its panels, result, actions and history are asked of it. */
  register(task: AnalyzeTask, m: AnalyzeTaskModule): void {
    this.tasks.set(task, m);
  }

  /** The module of the task in front (none: the overview). */
  private front(): AnalyzeTaskModule | undefined {
    return this.tasks.get(this.task);
  }

  /** What a task leaves when another takes its place (the path in the diagram, the background check). */
  leaveTask(task: AnalyzeTask): void {
    const t = this.tasks.get(task);
    if (t && t.leave) t.leave();
  }

  /** the task in front in Analyze, and the mode inside Resilience and Design review */
  task: AnalyzeTask = 'overview';
  modes: { resilience: ResilienceMode; review: ReviewMode } = { resilience: 'single', review: 'requirements' };
  /** the selected result item of each task and mode (kept while another is in front; '-': none chosen, not even the default) */
  sels = new Map<string, string>();
  /** an editor in the right panel (it says it is one; Save or Cancel leaves it) */
  editor: 'requirement' | 'domains' | null = null;
  /** where Back returns: the tasks and items an investigation came from (newest last; at most 12) */
  backStack: Array<{ task: AnalyzeTask; mode: string; sel: string; label: string; scroll: number }> = [];
  /** the control an evidence selection was opened from: the focus returns to it when the evidence is let go */
  origin: { attr: string; value: string } | null = null;
  /** a focus entered from Analyze (cleared when Analyze is left; a focus from elsewhere is not Analyze's) */
  focusEntered = false;
  /** the view before Fit relevant objects or Show only relevant objects (Restore previous view) */
  savedView: { k: number; tx: number; ty: number; focus: boolean } | null = null;
  /** the panels' layout (a view setting of this page, never saved) */
  layout: AnalyzeLayout = 'balanced';
  /** has the person chosen a layout themselves (then a result never changes it)? */
  layoutChosen = false;
  /** the component explored in the overview: chosen on purpose (selecting another object does not replace it) */
  explore: Explorer | null = null;
  /** this session's recent and pinned results (bounded: overview.ts; never saved) */
  history: HistoryEntry[] = [];
  private histId = 0;
  /** the selected item's objects (set when the panels are drawn) */
  selRefs: string[] = [];

  constructor(private readonly host: AnalyzeHost) {}

  /** The task in front ('' when Analyze is not). */
  activeTask(): AnalyzeTask | '' {
    return this.host.inAnalyze() ? this.task : '';
  }

  /** The mode of the task in front ('' for a task without modes). */
  mode(): string {
    return this.task === 'resilience' ? this.modes.resilience : this.task === 'review' ? this.modes.review : '';
  }

  key(task: AnalyzeTask = this.task): string {
    const m = task === 'resilience' ? this.modes.resilience : task === 'review' ? this.modes.review : '';
    return m ? `${task}:${m}` : task;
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

  /** Escape in Analyze, layered: an editor is cancelled, then the selected evidence is let go (true: one of them was). */
  escape(): boolean {
    if (this.editor && this.editorOpen()) {
      this.host.cancelEditor();
      return true;
    }
    // (a default selection — Communication's first item — is no choice to let go: Esc goes on to the path)
    if (this.sel && this.sel !== '-') {
      this.closeEvidence();
      return true;
    }
    return false;
  }

  /** Is the editor of the task in front shown? */
  private editorOpen(): boolean {
    return (this.editor === 'requirement' && this.task === 'review' && this.modes.review === 'requirements') || (this.editor === 'domains' && this.task === 'resilience' && this.modes.resilience === 'outage');
  }

  /** The Analyze banner's line: the task, what the next computation reads, that nothing is changed. */
  noteLine(): string {
    const t = ANALYZE_TASKS.find((x) => x.id === this.task) as { label: string };
    const m = this.mode();
    const snap = this.host.readsSnapshot() ? 'a snapshot of the simulation (paused while Analyze is in front)' : 'the configured model';
    return `Analyze: ${t.label}${m ? ' (' + (RESILIENCE_MODES.concat(REVIEW_MODES as never) as Array<{ id: string; label: string }>).find((x) => x.id === m)!.label.toLowerCase() + ')' : ''} — reads ${snap}. The model is unchanged; nothing is sent.`;
  }

  /** The diagram's marks of Analyze: the selected item's objects. */
  marks(): Map<string, string> | null {
    if (!this.host.inAnalyze() || !this.selRefs.length) return null;
    const out = new Map<string, string>();
    for (const r of this.selRefs) out.set(r, 'ws-target ws-sel');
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
    this.backStack.push({ task: this.task, mode: this.mode(), sel: this.sel, label, scroll: dock ? dock.scrollTop : 0 });
    if (this.backStack.length > 12) this.backStack.shift();
    go();
  }

  /** Back: the task, the item and the place in the results an investigation came from (nothing is computed again). */
  back(): boolean {
    const b = this.backStack.pop();
    if (!b) return false;
    this.host.show(b.task, (b.mode || undefined) as ResilienceMode | ReviewMode | undefined);
    this.sel = b.sel;
    this.render();
    const dock = this.host.doc.getElementById('ws-an-dock');
    if (dock) dock.scrollTop = b.scroll;
    const it = b.sel && dock ? (Array.prototype.find.call(dock.querySelectorAll('[data-an-item]'), (x: Element) => x.getAttribute('data-an-item') === b.sel) as HTMLElement | undefined) : undefined;
    if (it) it.focus({ preventScroll: true });
    else {
      const nav = this.host.doc.querySelector(`#ws-an-left [data-an-task="${b.task}"]`) as HTMLElement | null;
      if (nav) nav.focus();
    }
    return true;
  }

  /** Choose the panels' layout: balanced, diagram-focused or results-focused. */
  setLayout(l: AnalyzeLayout, byPerson = true): void {
    if (byPerson) this.layoutChosen = true;
    this.layout = l;
    this.host.resetDockHeight();
    this.host.doc.body.setAttribute('data-an-layout', l);
    this.host.applyDockHeight();
    this.render('results');
  }

  /** Keep a result in the session's history (the newest first; bounded). */
  remember(task: AnalyzeTask, mode: string, question: string, context: AnalysisContext, layers: string[], model: Model, data: unknown, at: number, limited = false): void {
    const prev = this.history.find((h) => h.data === data);
    if (prev) return;
    this.history.unshift({ id: ++this.histId, task, mode, question, context, layers, fingerprint: fingerprintId(model), model, at, sel: '', evidenceLimited: limited, pinned: false, data });
    this.history = boundHistory(this.history);
    // the first result: the results get the room, but only while no layout was chosen on purpose (its caller renders next)
    if (!this.layoutChosen && this.layout === 'balanced') {
      this.layout = 'results';
      this.host.doc.body.setAttribute('data-an-layout', 'results');
      this.host.resetDockHeight();
      this.host.applyDockHeight();
    }
  }

  /** The history entry of a result on screen (its selection follows it). */
  historyOf(data: unknown): HistoryEntry | undefined {
    return this.history.find((h) => h.data === data);
  }

  /** A history action: reopen, pin, unpin, save its record. */
  historyAction(kind: 'open' | 'pin' | 'unpin' | 'export' | 'forget', id: number): boolean {
    const h = this.history.find((x) => x.id === id);
    if (!h || !this.host.session()) return false;
    if (kind === 'pin' || kind === 'unpin') {
      h.pinned = kind === 'pin';
      this.history = boundHistory(this.history);
      this.render('results');
      return true;
    }
    if (kind === 'forget') {
      this.history = this.history.filter((x) => x !== h);
      this.render('results');
      return true;
    }
    if (kind === 'export') {
      const mdoc = this.host.mdoc();
      if (!mdoc) return false;
      const name = `${pictureBaseName(mdoc.fileName)}-analysis-record-${h.id}.txt`;
      downloadText(this.host.doc, this.historyRecord(h), name, 'text/plain');
      this.host.toast(`Saved the record as “${name}”.`);
      return true;
    }
    // reopen: the result as it was computed, in its task, with its selection (outdated when the model changed since)
    const back = this.host.inAnalyze() ? `${taskLabel(this.task, this.mode())}` : '';
    const open = (): void => {
      const t = this.tasks.get(h.task);
      if (t) t.reopen(h);
      this.host.show(h.task, (h.mode || undefined) as ResilienceMode | ReviewMode | undefined);
      if (h.sel) this.sel = h.sel;
      this.host.applyHighlight();
      this.host.updateChrome();
      this.render();
      this.revealResults();
    };
    if (back) this.go(back, open);
    else open();
    return true;
  }

  /** A history entry as an offline record: the question, its context and scope, the fingerprint, when, its status, the answer. */
  private historyRecord(h: HistoryEntry): string {
    const s = this.host.session() as Session;
    const outdated = this.host.outdatedSince(h.model);
    const version = this.host.appVersion();
    const head = [`NetAtlas analysis record — ${s.model.title}`, `Task: ${taskLabel(h.task, h.mode)}`, `Question: ${h.question}`, `Context: ${contextText(h.context)}${h.layers.length ? ' · ' + h.layers.join(' · ') : ''}`, `Computed: ${new Date(h.at).toISOString()}`, `Model fingerprint: ${h.fingerprint}`, `Status: ${[outdated ? 'outdated (the model changed since)' : 'current', h.evidenceLimited ? 'evidence-limited' : ''].filter((x) => !!x).join(', ')}`, h.sel ? `Selected: ${h.sel}` : '', version ? `NetAtlas ${version}` : '', ''].filter((x, i, a) => x !== '' || i === a.length - 1);
    const t = this.tasks.get(h.task);
    const body = t ? t.recordBody(h, outdated) : '';
    return head.join('\n') + '\n' + body + '\nA model-based result: it does not prove the behaviour of a production network.\n';
  }

  /** Draw the Analyze panels again (after an edit, a result, a selection). `results`: the question's controls stay as they are (the caret, the focus). */
  render(only?: 'results'): void {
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
    this.host.replacePanel('ws-an-dock', wrap([this.dockHead(), p.bottom], 'an-dock'));
    this.host.replacePanel('ws-an-right', wrap([p.right], 'an-right'));
    doc.body.setAttribute('data-an-evidence', p.empty ? 'empty' : 'on');
    doc.body.setAttribute('data-an-layout', this.layout);
    // (the history follows the selection of the result it holds)
    const t = this.front();
    const h = t ? t.result() : null;
    if (h) {
      const e = this.historyOf(h);
      if (e) e.sel = this.sel === '-' ? '' : this.sel;
    }
    this.host.applyHighlight();
    if (only !== 'results') this.host.updateModeBanner();
  }

  /** The Question panel's head: Back, the task areas, the task's modes. */
  private head(): Node[] {
    const doc = this.host.doc;
    const out: Node[] = [];
    if (this.backStack.length) {
      const b = el(doc, 'button', { type: 'button', class: 'mini an-back', id: 'an-back', title: 'Return to the result this investigation came from' }, ['← Back to ' + this.backStack[this.backStack.length - 1].label]);
      b.addEventListener('click', () => void this.back());
      out.push(b);
    }
    out.push(radioNav(doc, 'Analysis task', ANALYZE_TASKS.map((t) => ({ id: t.id, label: t.label, help: t.answers })), this.task, 'data-an-task', (id) => this.host.runCommand((ANALYZE_TASKS.find((t) => t.id === id) as { command: string }).command)));
    if (this.task === 'resilience') out.push(radioNav(doc, 'Resilience', RESILIENCE_MODES, this.modes.resilience, 'data-an-mode', (id) => this.host.openResilience(id)));
    if (this.task === 'review') out.push(radioNav(doc, 'Design review', REVIEW_MODES, this.modes.review, 'data-an-mode', (id) => this.host.openReview(id)));
    return out;
  }

  /** The results panel's head: what it answers, and the layout of the panels. */
  private dockHead(): HTMLElement {
    const doc = this.host.doc;
    const t = ANALYZE_TASKS.find((x) => x.id === this.task) as { label: string };
    const m = this.mode();
    const seg = el(doc, 'div', { class: 'seg an-layout', role: 'radiogroup', 'aria-label': 'Layout' });
    const opts: Array<[AnalyzeLayout, string, string]> = [
      ['balanced', 'Balanced', 'The diagram, the question, the results and the evidence in balance'],
      ['diagram', 'Diagram-focused', 'More room for the diagram'],
      ['results', 'Results-focused', 'More room for the results'],
    ];
    for (const [k, label, why] of opts) {
      const on = this.layout === k;
      const b = el(doc, 'button', { type: 'button', role: 'radio', class: 'mini' + (on ? ' active' : ''), 'aria-checked': on ? 'true' : 'false', tabindex: on ? '0' : '-1', 'data-an-layout': k, title: why }, [label]);
      b.addEventListener('click', () => {
        this.setLayout(k);
        const again = this.host.doc.querySelector(`[data-an-layout="${k}"]`) as HTMLElement | null;
        if (again) again.focus();
      });
      seg.appendChild(b);
    }
    seg.addEventListener('keydown', (e) => {
      const k = (e as KeyboardEvent).key;
      if (k !== 'ArrowLeft' && k !== 'ArrowRight') return;
      e.preventDefault();
      const i = opts.findIndex((o) => o[0] === this.layout);
      const n = opts[(i + (k === 'ArrowRight' ? 1 : opts.length - 1)) % opts.length][0];
      this.setLayout(n);
      const again = this.host.doc.querySelector(`[data-an-layout="${n}"]`) as HTMLElement | null;
      if (again) again.focus();
    });
    const label = m ? `${t.label}: ${(RESILIENCE_MODES as ReadonlyArray<{ id: string; label: string }>).concat(REVIEW_MODES).find((x) => x.id === m)!.label}` : t.label;
    return el(doc, 'div', { class: 'an-dock-head' }, [el(doc, 'h3', { class: 'an-dock-title', id: 'an-dock-h' }, [label]), seg]);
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
    return t ? t.parts() : this.overviewParts();
  }

  /** An action of the evidence panel's Inspect next (see the module comments of trace.ts, spof.ts, design-checks.ts and overview.ts). */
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
      case 'requirement':
        return this.go(this.backLabel(), () => {
          this.host.show('review', 'requirements');
          this.selectItem('exp:' + r);
        });
      case 'finding':
        return this.go(this.backLabel(), () => {
          this.host.show('review', 'findings');
          this.selectItem('finding:' + r);
        });
      case 'hist-open':
      case 'hist-pin':
      case 'hist-unpin':
      case 'hist-export':
        return void this.historyAction(id.slice(5) as 'open' | 'pin' | 'unpin' | 'export', Number(r));
    }
    // (the tasks' own actions: each id is one task's)
    for (const t of Array.from(this.tasks.values())) if (t.next && t.next(id, r)) return;
  }

  /** What Back says it returns to: the task and the item in front. */
  backLabel(): string {
    const t = taskLabel(this.task, this.mode());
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

  // ---- the overview

  private overviewParts(): AnalyzeParts {
    const doc = this.host.doc;
    const s = this.host.session() as Session;
    const d = this.host.mdoc() as ModelDoc;
    const sel = s.state.selected;
    const [kind] = sel ? splitRef(sel) : [''];
    const kinds: { [k: string]: string } = { device: 'device', iface: 'interface', relation: 'relation', link: 'cable', network: 'network' };
    const ex = this.explore && s.model.index.devices.has(this.explore.ref.slice(7)) ? this.explore : null;
    const act = {
      task: (t: AnalyzeTask) => this.host.runCommand((ANALYZE_TASKS.find((x) => x.id === t) as { command: string }).command),
      start: (k: string, ref: string) => this.overviewStart(k, ref),
      explore: (ref: string | null) => this.exploreComponent(ref),
      impact: () => this.exploreImpact(),
      history: (k: 'open' | 'pin' | 'unpin' | 'export' | 'forget', id: number) => void this.historyAction(k, id),
    };
    const left = overviewRequest(doc, s.model, sel && kinds[kind] ? { ref: sel, name: this.host.refName(sel), kind: kinds[kind] } : null, ex ? { ref: ex.ref, name: ex.name } : null, act);
    const key = fingerprintId(s.model);
    const facts: OverviewFacts = {
      requirements: s.model.expectations.length,
      evaluated: this.host.evaluatedRequirements(),
      findings: d.findings.length,
      input: d.errors.length + d.warnings.length,
      checksOff: Array.from(s.model.checks.values()).filter((v) => v === 'off').length,
      outdated: this.history.filter((h) => h.model !== s.model && h.fingerprint !== key).map((h) => ({ id: h.id, question: h.question, task: taskLabel(h.task, h.mode) })),
      runtimeAddressed: runtimeAddressed(s.model),
      simulation: this.host.simulating(),
    };
    const bottom = overviewResults(doc, facts, ex, this.history, { model: s.model, key }, this.selection(), act);
    const v = overviewEvidence(doc, ex, this.history, this.selection(), { model: s.model, key });
    const e = this.evidence(v, 'Select a dependency or a recent result to see its evidence here.');
    return { left, bottom, ...e };
  }

  /** A starting point of the overview for the selection. */
  private overviewStart(kind: string, ref: string): void {
    const [k, id] = splitRef(ref);
    if (kind === 'diagnose') {
      this.host.select(ref, false);
      return this.go('Overview', () => this.host.diagnoseSelection());
    }
    if (kind === 'from') return this.go('Overview', () => this.host.communicationFrom(k === 'device' || k === 'iface' ? id : ''));
    if (kind === 'explore') return this.exploreComponent(ref);
    if (kind === 'whatif') return this.go('Overview', () => void this.host.prepareOutage([ref]));
    if (kind === 'addressing') return this.go('Overview', () => this.host.addressingAt(id));
  }

  /** Explore a component's dependencies (null: stop exploring). Nothing is evaluated until Evaluate its failure. */
  exploreComponent(ref: string | null): void {
    const s = this.host.session();
    if (!s) return;
    if (!ref) this.explore = null;
    else {
      const dev = this.deviceOf(ref);
      const d = dev ? s.model.index.devices.get(dev) : undefined;
      if (!dev || !d) {
        this.host.toast('Only a device (or an interface of one) has dependencies to explore.');
        return;
      }
      const deps = serviceDependencies(s.model);
      this.explore = {
        ref: 'device:' + dev,
        name: dev,
        dependsOn: deps.filter((x) => x.consumer === dev),
        usedBy: deps.filter((x) => x.consumer !== dev && x.options.some((o) => o.provider === dev)),
        guests: s.model.devices.filter((g) => g.host === dev).map((g) => g.id),
        host: d.host || '',
        impact: null,
      };
    }
    if (this.activeTask() !== 'overview') this.host.show('overview');
    else this.render();
    const h = this.host.doc.getElementById(ref ? 'an-ex-h' : 'an-ov-sel-h');
    if (h) {
      h.setAttribute('tabindex', '-1');
      h.focus();
    }
  }

  /** The explored component's failure, evaluated now (the failure analysis, against the same baseline). */
  private exploreImpact(): void {
    const s = this.host.session();
    const ex = this.explore;
    if (!s || !ex) return;
    ex.impact = { model: s.model, result: whatIf(s.model, [ex.name]) };
    this.render('results');
    const sum = this.host.doc.getElementById('an-ex-impact-sum');
    if (sum) {
      sum.setAttribute('tabindex', '-1');
      sum.focus();
    }
  }
}
