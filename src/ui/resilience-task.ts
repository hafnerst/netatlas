/**
 * Analyze → Resilience (extracted from App): single-component failures
 * (the structural report at once, the service and requirement impact
 * checked progressively in slices), Outage impact (components chosen, then
 * compared with the same architecture without them, with its device-pair
 * check), Capacity (stated demands against stated capacity, under an
 * optional failure condition), and the failure domains' editor.
 */
import { ModelDoc } from '../editor/document';
import { pictureBaseName } from './files';
import { Model } from '../model/types';
import { el } from './dom';
import { AnalyzeParts } from './analyze-controller';
import { AnalyzeTaskModule, TaskHost } from './analyze-task';
import { findFocusKey, focusKey } from './focus-key';
import { DialogOpts } from './dialogs';
import { Session } from '../diagram/session';
import { contextText, coverageText, resultInfo } from '../analysis/result';
import { ContextBarState, contextBar } from './analysis-ui';
import { EvidenceView, editorPanel } from './evidence';
import { HistoryEntry, taskLabel } from './overview';
import { ExpectationResult, evaluateExpectation } from '../analysis/expectations';
import { ReachScope, Spof, SpofCandidate, failableRef, failureCondition, failureRefs, lostPairs, scopePairs, simulate, singlePointsOfFailure, spofCandidates } from '../analysis/failure';
import { CapacityChange, CapacityResult, capacityAnalysis, compareCapacity } from '../analysis/capacity';
import { DepChange, DepState, ServiceDependency, compareDependencies, dependencyBaseline, serviceDependencies } from '../analysis/dependencies';
import { expChange, relevantDevices, whatIf } from '../analysis/whatif';
import { CapacityActions, CapacityView, DomainForm, ReqHit, SpofRow, SpofSort, SpofView, WhatIfForm, capacityEvidence, capacityRequest, capacityResults, conditionEntries, domainsEditorBody, newSpofViewState, newWhatIfForm, progressLine, shownSpofRows, spofCsv, spofEvidence, spofRequest, spofResults, spofRows, spofTable, spofText } from './spof';
import { OutageActions, OutagePick, OutageRun, OutageView, addPicks, expandSet, groupDevices, newOutageForm, outageEvidence, outagePreview, outageRequest, outageResults, outageText, pickLabel } from './outage';

/**
 * the report for one model: the structural single points at once, then the
 * service and requirement impact of every candidate, checked in steps
 * (time-sliced, never blocking the page; Stop ends it, the coverage says
 * how far it got; leaving Resilience pauses it, coming back resumes it)
 */
export interface SpofJob {
  model: Model;
  spofs: Spof[];
  cands: SpofCandidate[];
  deps: ServiceDependency[];
  baseline: Map<string, DepState> | null;
  service: Map<string, DepChange[]>;
  /** the saved requirements with nothing failed, and each candidate's effect on them */
  reqBase: ExpectationResult[] | null;
  reqs: Map<string, ReqHit[]>;
  next: number;
  running: boolean;
  cancelled: boolean;
  timer: number | null;
  rows: SpofRow[] | null;
  at: number;
}

/** Capacity's result: before and after its failure condition */
export interface CapRun {
  model: Model;
  at: number;
  before: CapacityResult;
  after: CapacityResult | null;
  changes: CapacityChange[];
  condition: string[];
}

/** What Resilience needs of the app besides every task's needs. */
export interface ResilienceHost extends TaskHost {
  inAnalyze(): boolean;
  editLock(): string;
  refusedEdit(e: unknown): void;
  afterEdit(note?: string): void;
  dialog(opts: DialogOpts): Promise<string>;
  exportOut(kind: string, base: string, what: string, text: () => string, csv?: () => string): void;
  applyHighlight(): void;
  replacePanel(id: string, content: HTMLElement): void;
  renderSide(): void;
  renderOutline(): void;
  /** run an editor action; an edit refused by the lock only says why */
  guarded(run: () => unknown): void;
  /** close the editor shown in the right panel */
  cancelEditor(): void;
  /** Experiments in front with this experiment selected (null: as it was) */
  openExperiment(id: string | null): Promise<boolean>;
}

export class ResilienceTask implements AnalyzeTaskModule {
  constructor(private host: ResilienceHost) {}

  /** the single-component failures' sort and filter (kept while the page is open; never saved) */
  spofState = newSpofViewState();
  /** the single-component failures' report (SpofJob) */
  spofJob: SpofJob | null = null;
  /** Outage impact's question (components, exact refs), its result (frozen with its model), the device pairs being traced, the dependencies of the model on screen */
  oiForm = newOutageForm();
  oiRun: OutageRun | null = null;
  private oiReach: { run: OutageRun; pairs: Array<[string, string]>; next: number; timer: number | null } | null = null;
  oiDeps: { model: Model; deps: ServiceDependency[]; baseline: Map<string, DepState> | null } | null = null;
  domForm: DomainForm | null = null;
  /** Capacity's question (a failure condition, or none) and its result */
  capForm: WhatIfForm = newWhatIfForm();
  capRun: CapRun | null = null;

  /** The job for the model on screen (a new one when the model changed). */
  spofJobNow(): SpofJob {
    const s = this.host.session() as Session;
    const j = this.spofJob;
    // (an edit leaves the report as computed, marked outdated: Refresh, or another model, starts a new one)
    if (j && (j.model === s.model || !this.host.outdatedSince(j.model) || this.host.activeTask() === 'resilience')) return j;
    if (j && j.timer !== null && this.host.doc.defaultView) this.host.doc.defaultView.clearTimeout(j.timer);
    const cands = spofCandidates(s.model);
    const spofs = singlePointsOfFailure(s.model);
    this.spofJob = { model: s.model, spofs, cands, deps: serviceDependencies(s.model), baseline: null, service: new Map(), reqBase: null, reqs: new Map(), next: 0, running: false, cancelled: false, timer: null, rows: null, at: Date.now() };
    return this.spofJob;
  }

  private spofRowsNow(): SpofRow[] {
    const j = this.spofJobNow();
    if (!j.rows) j.rows = spofRows(j.model, j.spofs, j.service, j.cands, j.reqs);
    return j.rows;
  }

  /** Check the service and requirement impact of the candidates, a slice at a time (about 40 ms each), until done, paused or stopped. */
  stepSpofJob(): void {
    const j = this.spofJob;
    const win = this.host.doc.defaultView;
    const s0 = this.host.session();
    if (!j || !s0 || j.cancelled) return;
    if (j.model !== s0.model) {
      // the model changed: the report stays as far as it got, outdated
      j.running = false;
      j.cancelled = true;
      j.timer = null;
      j.rows = null;
      this.renderSpofTable();
      return;
    }
    j.running = true;
    const m = j.model;
    if (!j.baseline) j.baseline = dependencyBaseline(m, j.deps);
    const t0 = Date.now();
    while (j.next < j.cands.length && Date.now() - t0 < 40) {
      const c = j.cands[j.next++];
      // (no configured dependency: nothing becomes unavailable, checked)
      if (!j.deps.length) j.service.set(c.ref, []);
      else {
        const res = simulate(m, c.fail);
        const hit = new Set(Array.from(failureRefs(res).keys()));
        j.service.set(c.ref, compareDependencies(m, j.deps, j.baseline, res.ctx, hit, (d) => res.devices.get(d) === 'down'));
      }
      // the saved requirements under this failure, against the same baseline (as Failure scenario evaluates them)
      if (!m.expectations.length) j.reqs.set(c.ref, []);
      else {
        if (!j.reqBase) j.reqBase = m.expectations.map((e) => evaluateExpectation(m, { ...e, failure: e.failure.slice() }));
        const base = j.reqBase;
        const hits: ReqHit[] = [];
        m.expectations.forEach((e, k) => {
          const ch = expChange(base[k], evaluateExpectation(m, { ...e, failure: e.failure.concat(c.fail.filter((x) => e.failure.indexOf(x) < 0)) }));
          if (ch.change !== 'unchanged' && ch.change !== 'already-violated') hits.push({ id: e.id, name: e.name, change: ch.change });
        });
        j.reqs.set(c.ref, hits);
      }
    }
    j.rows = null;
    if (j.next >= j.cands.length) {
      j.running = false;
      j.timer = null;
    } else if (win)
      j.timer = win.setTimeout(() => {
        // (a callback of a job that was replaced — another model, Refresh — does nothing: no stale or duplicate work)
        if (this.spofJob === j && j.running) this.stepSpofJob();
      }, 0);
    else {
      // (no window: finish at once)
      this.stepSpofJob();
      return;
    }
    this.renderSpofTable();
  }

  /** Stop the check where it is (the coverage says how far it got). */
  stopSpofJob(): boolean {
    const j = this.spofJob;
    if (!j || !j.running) return false;
    j.cancelled = true;
    j.running = false;
    if (j.timer !== null && this.host.doc.defaultView) this.host.doc.defaultView.clearTimeout(j.timer);
    j.timer = null;
    j.rows = null;
    this.renderSpofTable();
    const f = this.host.doc.getElementById('spof-filter');
    if (f) f.focus();
    return true;
  }

  /** Pause the check (another task in front): it resumes where it was when Single-component failures is shown again. */
  pauseSpofJob(): void {
    const j = this.spofJob;
    if (!j || !j.running) return;
    j.running = false;
    if (j.timer !== null && this.host.doc.defaultView) this.host.doc.defaultView.clearTimeout(j.timer);
    j.timer = null;
  }

  /** Is the check done (for tests)? */
  spofServiceDone(): boolean {
    const j = this.spofJob;
    return !!j && !j.running && j.next >= j.cands.length;
  }

  /**
   * Analyze → Resilience: single-component failures: the table of the model
   * as written (sort, filter, Show, Scenario, CSV and text), the service and
   * requirement impact checked progressively. Nothing changes mode.
   */
  openSpof(): void {
    if (!this.host.session()) return;
    const j = this.spofJobNow();
    this.host.show('resilience', 'single');
    if (!j.running && j.next < j.cands.length && !j.cancelled) this.stepSpofJob();
    if (!this.host.an().historyOf(j)) this.host.an().remember('resilience', 'single', 'Every cable, device and LAG failing alone', { kind: 'model', scope: 'Every cable, device and LAG, each failing alone' }, ['Hypothetical failure condition'], j.model, j, j.at);
    const f = this.host.doc.getElementById('spof-filter');
    if (f) f.focus();
  }

  private renderSpofWindow(): void {
    if (this.host.activeTask() !== 'resilience' || !this.host.session()) return;
    this.host.an().render();
    if (this.host.an().modes.resilience !== 'single') return;
    const j = this.spofJobNow();
    if (!j.running && j.next < j.cands.length && !j.cancelled) this.stepSpofJob();
  }

  /** Only the progress line, the table and the selected row's evidence again (the check's steps): the question and the focus stay. */
  private renderSpofTable(): void {
    if (this.host.activeTask() !== 'resilience' || this.host.an().modes.resilience !== 'single' || !this.host.session()) return;
    const body = this.host.doc.getElementById('ws-an-dock');
    const old = body ? (body.querySelector('.spof-tables') as HTMLElement | null) : null;
    const prog = body ? (body.querySelector('#spof-progress') as HTMLElement | null) : null;
    if (!old || !prog) return;
    const a = this.host.doc.activeElement as HTMLElement | null;
    const key = a && old.contains(a) ? focusKey(a) : null;
    const view = this.spofView();
    old.replaceWith(spofTable(this.host.doc, this.spofRowsNow(), this.spofState, view));
    prog.replaceWith(progressLine(this.host.doc, view.progress, { stop: () => void this.stopSpofJob() }));
    if (key && body) {
      const t = findFocusKey(body, key);
      if (t) t.focus({ preventScroll: true });
    }
    // the selected row's evidence follows its check (the row stays selected by its object)
    if (this.host.an().sel && this.host.an().sel !== '-') {
      const right = this.host.an().evidence(this.spofEvidenceNow(), '');
      const w = el(this.host.doc, 'div', { class: 'an-right', 'data-an-root': this.host.an().task }, [right.right]);
      this.host.replacePanel('ws-an-right', w);
      this.host.applyHighlight();
    }
  }

  spofView(): SpofView {
    const j = this.spofJobNow();
    const indet = j.baseline ? Array.from(j.baseline.values()).filter((x) => x.verdict !== 'satisfied' && x.verdict !== 'violated').length : 0;
    const progress = { checked: j.next, total: j.cands.length, running: j.running, cancelled: j.cancelled, deps: j.deps.length, indeterminate: indet, reqs: j.model.expectations.length };
    const bar = this.host.barState('spof', { kind: 'model', scope: 'Every cable, device and LAG, each failing alone' }, j.model, 'Failure analysis evaluates the configured model: applied to a simulation snapshot it would blend the simulation’s state with a hypothetical failure.');
    bar.computedAt = j.at;
    bar.layers = ['Hypothetical failure condition: each component alone'];
    if (j.cancelled && j.next < j.cands.length) bar.incomplete = `Incomplete: the check was stopped after ${j.next} of ${j.cands.length} candidates (Refresh checks them all).`;
    return {
      bar,
      progress,
      cands: j.cands,
      sel: this.host.an().sel.indexOf('spof:') === 0 ? this.host.an().sel.slice(5) : '',
      info: resultInfo(
        { kind: 'model', scope: 'Every cable, device and LAG, each failing alone' },
        ['A failure propagates as the failure analysis models it (interfaces, aggregates, redundancy groups, relations over their underlay, static routes).', 'Service impact: the configured dependencies (application peers, MQTT brokers, DNS, DHCP, timing sources, syslog, AAA), each checked as the communication check does.', 'Requirements: every saved requirement under the failure as well, against its state with nothing failed.'],
        ['Combinations of failures (Outage impact).', 'Dependencies the model does not configure; business importance.', 'Convergence and recovery times; probabilities.'],
        { checked: progress.checked, eligible: progress.total, unit: 'candidates', cancelled: progress.cancelled },
      ),
    };
  }

  /** The evidence of the selected single-component failure. */
  private spofEvidenceNow(): EvidenceView | null {
    const sel = this.host.an().sel;
    if (sel.indexOf('spof:') !== 0) return null;
    const j = this.spofJobNow();
    const r = this.spofRowsNow().find((x) => x.ref === sel.slice(5));
    if (!r) return null;
    return spofEvidence(this.host.doc, r, j.service.get(r.ref) || null, j.reqs.get(r.ref) || null, this.host.an().contextText({ kind: 'model', scope: 'This component failing alone' }, j.at, ['Hypothetical failure condition']), j.running);
  }

  spofParts(): { left: Node; bottom: Node; right: Node; empty: boolean } {
    const s = this.host.session() as Session;
    const st = this.spofState;
    const view = this.spofView();
    const left = spofRequest(this.host.doc, st, view, {
      refresh: () => {
        this.spofJob = null;
        this.host.an().sel = '';
        this.openSpof();
      },
      source: (src) => this.host.setSource(src),
    });
    left.addEventListener('input', (e) => {
      const t = e.target as HTMLInputElement;
      if (!t.hasAttribute('data-spof-filter')) return;
      st.filter = t.value;
      this.host.an().render('results');
    });
    const bottom = spofResults(this.host.doc, this.spofRowsNow(), st, view, { stop: () => void this.stopSpofJob() });
    bottom.addEventListener('click', (e) => {
      const t = e.target as Element;
      const sort = t.closest('[data-spof-sort]');
      if (sort) {
        const k = sort.getAttribute('data-spof-sort') as SpofSort;
        st.desc = st.sort === k ? !st.desc : k === 'reqs' || k === 'cuts' || k === 'relations' || k === 'service';
        st.sort = k;
        this.host.an().render('results');
        const again = this.host.doc.querySelector(`[data-spof-sort="${k}"]`) as HTMLElement | null;
        if (again) again.focus();
        return;
      }
      const show = t.closest('[data-spof-show]');
      if (show) {
        this.host.select(show.getAttribute('data-spof-show'), true);
        return;
      }
      const wi = t.closest('[data-spof-whatif]');
      if (wi) {
        const refs = (wi.getAttribute('data-spof-whatif') || '').split(' ').filter((x) => x);
        this.host.an().go('Resilience: single-component failures', () => void this.prepareOutage(refs));
        return;
      }
      const out = t.closest('[data-spof-out]');
      const d = this.host.mdoc();
      if (!out || !d) return;
      // what the table shows: filtered and sorted as on screen
      const shown = shownSpofRows(this.spofRowsNow(), st);
      const kind = out.getAttribute('data-spof-out') as string;
      const base = pictureBaseName(d.fileName) + '-single-points-of-failure';
      const info = this.spofView().info;
      const ctx = contextText(info.context) + (info.coverage ? ' · ' + coverageText(info.coverage) : '');
      this.host.exportOut(kind, base, 'The single-component failures', () => spofText(s.model, shown, { info, version: this.host.appVersion(), outdated: this.host.outdatedSince(this.spofJobNow().model) }), () => spofCsv(shown, ctx));
    });
    const e = this.host.an().evidence(this.spofEvidenceNow(), 'Select a row to see what its failure affects: the requirements, the configured dependencies, the devices and relations.');
    return { left, bottom, ...e };
  }

  /** The actions of Capacity (its optional failure condition). */
  private capActions(): CapacityActions {
    return {
      refresh: () => void this.runCapacity(),
      source: (src) => this.host.setSource(src),
      wiInput: (k, v) => {
        (this.capForm as unknown as { [key: string]: string })[k] = v;
        if (k === 'mode') {
          this.host.an().render();
          const b = this.host.doc.querySelector(`#ws-an-left [data-wi-mode="${v}"]`) as HTMLElement | null;
          if (b) b.focus();
        } else this.syncCapacityContext();
      },
      capRun: () => void this.runCapacity(),
    };
  }

  /** Capacity's context line again in place (a draft condition shown as typed). */
  private syncCapacityContext(): void {
    const box = this.host.doc.querySelector('#ws-an-left .an-context');
    if (!box || this.host.activeTask() !== 'resilience' || this.host.an().modes.resilience !== 'capacity') return;
    box.replaceWith(contextBar(this.host.doc, this.capacityBar(), this.capActions()));
  }

  // ---- Outage impact (ui/outage.ts): components chosen, then compared with the same architecture without them

  /** The diagram selection when it can join the outage condition: a device, cable, interface, relation or group not in it yet. */
  private outageSelection(): { ref: string; label: string } | null {
    const s = this.host.session();
    const sel = s ? s.state.selected : null;
    if (!s || !sel) return null;
    const ok = failableRef(s.model, sel) || (sel.indexOf('group:') === 0 && groupDevices(s.model, sel.slice(6)).length > 0);
    if (!ok || this.oiForm.picks.some((p) => p.ref === sel)) return null;
    return { ref: sel, label: pickLabel(s.model, sel).id };
  }

  /** The configured dependencies of the model on screen (the single-component report's when it is of this model), their baseline when asked. */
  private outageDeps(baseline: boolean): { deps: ServiceDependency[]; baseline: Map<string, DepState> | null } {
    const s = this.host.session() as Session;
    const j0 = this.spofJob;
    const j = j0 && j0.model === s.model ? j0 : this.oiDeps && this.oiDeps.model === s.model ? this.oiDeps : (this.oiDeps = { model: s.model, deps: serviceDependencies(s.model), baseline: null });
    if (baseline && !j.baseline) j.baseline = dependencyBaseline(j.model, j.deps);
    return { deps: j.deps, baseline: j.baseline };
  }

  /** The device-pair scope the form asks for (none: no device-pair check). */
  private outageScope(): ReachScope | undefined {
    const r = this.oiForm.reach;
    return r === 'entire' ? { kind: 'entire' } : r.indexOf('group:') === 0 ? { kind: 'group', group: r.slice(6) } : undefined;
  }

  private outageBar(): ContextBarState {
    const run = this.oiRun;
    const bar = this.host.barState('oi', run ? run.result.info.context : null, run ? run.model : null, 'Outage impact evaluates the configured model: applied to a simulation snapshot it would blend the simulation’s state with a hypothetical outage.');
    if (run) {
      bar.computedAt = run.at;
      bar.layers = [`Hypothetical outage: ${run.picks.map((p) => p.ref.slice(p.ref.indexOf(':') + 1)).join(', ')}`];
      const key = (ps: OutagePick[]): string => ps.map((p) => p.ref).sort().join('\n');
      if (key(this.oiForm.picks) !== key(run.picks)) bar.draft = 'The condition was changed after this result and is not applied yet: Analyze impact answers the new one; the result below is for the condition before.';
      const c = run.result.reach ? run.result.reach.coverage : null;
      if (c && (c.checked < c.eligible || c.cancelled)) bar.incomplete = `Device pairs: ${coverageText(c)}${run.reachRunning ? ' (still checking)' : ''}.`;
    }
    return bar;
  }

  /** Redraw the outage question with the keyboard on `focus` (a selector). */
  outageRedraw(focus: string): void {
    this.host.an().render();
    const x = this.host.doc.querySelector(focus) as HTMLElement | null;
    if (x) x.focus();
  }

  private outageActions(): OutageActions {
    return {
      refresh: () => {
        const r = this.oiRun;
        if (!r) return;
        this.oiForm = { ...this.oiForm, picks: r.picks.map((p) => ({ ref: p.ref, via: p.via.slice() })), offer: null };
        this.runOutage();
      },
      source: (src) => this.host.setSource(src),
      oiAdd: (ref) => {
        this.addToOutage([ref], '');
        this.outageRedraw('#oi-search');
      },
      oiRemove: (ref) => {
        const i = this.oiForm.picks.findIndex((p) => p.ref === ref);
        this.oiForm = { ...this.oiForm, picks: this.oiForm.picks.filter((p) => p.ref !== ref) };
        this.host.an().render();
        const left = Array.from(this.host.doc.querySelectorAll('#ws-an-left [data-oi-remove]')) as HTMLElement[];
        const b = left[Math.min(i, left.length - 1)] || this.host.doc.getElementById('oi-search');
        if (b) b.focus();
      },
      oiClear: () => {
        this.oiForm = { ...this.oiForm, picks: [], offer: null };
        this.outageRedraw('#oi-search');
      },
      oiQuery: (q) => {
        this.oiForm.query = q;
      },
      oiReach: (v) => {
        this.oiForm = { ...this.oiForm, reach: v };
        this.outageRedraw('#oi-reach');
      },
      oiOffer: (k) => {
        const o = this.oiForm.offer;
        if (!o) return;
        this.oiForm = { ...this.oiForm, offer: null, picks: k === 'replace' ? [] : this.oiForm.picks };
        if (k !== 'dismiss') this.addToOutage(o.refs, o.via);
        this.outageRedraw(k === 'dismiss' ? '#oi-search' : '#oi-go');
      },
      oiSelection: () => {
        const x = this.outageSelection();
        if (x) this.addToOutage([x.ref], '');
        this.outageRedraw('#oi-search');
      },
      oiRun: () => void this.runOutage(),
      oiStop: () => this.stopOutageReach(true),
      oiOut: (k) => {
        if (k === 'experiment') return void this.outageToExperiment();
        const r = this.oiRun;
        const s = this.host.session() as Session;
        const d = this.host.mdoc();
        if (!r || !d) return;
        this.host.exportOut('text-' + k, pictureBaseName(d.fileName) + '-outage-impact', 'The outage impact', () => outageText({ title: s.model.title, version: this.host.appVersion(), outdated: this.host.outdatedSince(r.model) }, r));
      },
      domains: () => this.openDomainsEditor(),
    };
  }

  /** Add components (a saved failure set or a group adds its components) to the condition; nothing is evaluated. */
  addToOutage(refs: string[], via: string): void {
    const s = this.host.session() as Session;
    let picks = this.oiForm.picks;
    const notes: string[] = [];
    for (const r of refs) {
      const x = expandSet(s.model, r);
      if (x.invalid.length) notes.push(`Not added from the ${x.label}: ${x.invalid.join(', ')} (not in the model).`);
      if (!x.refs.length && x.via) notes.push(`The ${x.label} has no component to add.`);
      picks = addPicks(picks, x.refs, x.via || via).picks;
    }
    this.oiForm = { ...this.oiForm, picks, query: '' };
    if (notes.length) this.host.toast(notes.join(' '));
  }

  /**
   * Prepare components in Outage impact (from the diagram selection, a
   * single-component failure, a dependency's provider): added when the
   * condition is empty or has them already; otherwise offered, to add or to
   * start a new condition with — an existing condition is never replaced
   * silently. Nothing is evaluated, edited or started.
   */
  prepareOutage(refs: string[]): boolean {
    const s = this.host.session();
    if (!s || !refs.length) return false;
    const have = new Set(this.oiForm.picks.map((p) => p.ref));
    if (!this.oiForm.picks.length || refs.every((r) => expandSet(s.model, r).refs.every((x) => have.has(x)))) {
      this.oiForm = { ...this.oiForm, offer: null };
      this.addToOutage(refs, '');
    } else this.oiForm = { ...this.oiForm, offer: { refs: refs.slice(), via: '', label: refs.map((r) => pickLabel(s.model, r).id).join(', ') } };
    if (!(this.host.activeTask() === 'resilience' && this.host.an().modes.resilience === 'outage')) this.host.show('resilience', 'outage');
    else this.host.an().render();
    const f = this.host.doc.querySelector(this.oiForm.offer ? '#oi-offer [data-oi-offer="add"]' : '#oi-go') as HTMLElement | null;
    if (f) f.focus();
    return true;
  }

  /** Is the diagram selection something Outage impact takes (a device, cable, interface, relation, or a group with devices)? */
  outageSelectable(): boolean {
    const s = this.host.session();
    const sel = s ? s.state.selected : null;
    return !!s && !!sel && (failableRef(s.model, sel) || (sel.indexOf('group:') === 0 && groupDevices(s.model, sel.slice(6)).length > 0));
  }

  /** Analyze outage impact…: the diagram selection prepared in Outage impact (not analyzed until asked). */
  outageFromSelection(): boolean {
    const s = this.host.session();
    const sel = s ? s.state.selected : null;
    if (!s || !sel) return false;
    if (!this.outageSelectable()) {
      this.host.toast('Outage impact takes devices, cables, interfaces, relations and groups: select one of them.');
      return false;
    }
    if (this.host.inAnalyze()) this.host.an().go(taskLabel(this.host.an().task, this.host.an().mode()), () => void this.prepareOutage([sel]));
    else this.prepareOutage([sel]);
    return true;
  }

  outageParts(): { left: Node; bottom: Node; right: Node; empty: boolean } {
    const s = this.host.session() as Session;
    const run = this.oiRun;
    const scope = this.outageScope();
    const sp = scope ? scopePairs(s.model, scope) : null;
    const view: OutageView = { model: s.model, form: this.oiForm, run, bar: this.outageBar(), sel: this.host.an().sel, locked: this.host.editLock(), selection: this.outageSelection(), depsTotal: this.outageDeps(false).deps.length, pairs: sp ? { checked: sp.pairs.length, eligible: sp.eligible } : null };
    const act = this.outageActions();
    const left = outageRequest(this.host.doc, view, act);
    const bottom = outageResults(this.host.doc, view, act);
    if (this.host.an().editor === 'domains') return { left, bottom, right: this.domainsEditor(), empty: false };
    const v = run && this.host.an().sel ? outageEvidence(this.host.doc, run, this.host.an().sel, this.host.an().contextText(run.result.info.context, run.at, view.bar.layers || [])) : null;
    if (v) this.host.an().selRefs = v.objects.map((o) => o.ref);
    const e = this.host.an().evidence(v, run ? 'Select a changed item — a component, requirement, dependency, demand or device pair — to see its state without and under the outage, and why.' : 'The evidence of a changed item appears here, under the outage it was computed for.');
    // (with nothing selected, the diagram marks what is assumed unavailable)
    if (!v && run) this.host.an().selRefs = run.result.refs.slice();
    return { left, bottom, ...e };
  }

  /**
   * Analyze impact: the condition in the form, compared with the same
   * configured architecture without it (exact refs; bounded; the result is
   * frozen with the model it was computed on). Device pairs, when asked,
   * are traced in slices with Stop. A condition that can't be evaluated —
   * empty, naming what is no longer in the model, over the limit — is
   * refused with why; nothing is cut off silently.
   */
  runOutage(): OutageRun | null {
    const s = this.host.session();
    if (!s) return null;
    const f = this.oiForm;
    const pv = outagePreview(s.model, f.picks);
    if (pv.blocked) {
      this.host.toast(pv.blocked);
      const x = this.host.doc.getElementById(f.picks.length ? 'oi-refuse' : 'oi-search') || this.host.doc.getElementById('oi-search');
      if (x) x.focus();
      return null;
    }
    this.stopOutageReach(false);
    const d = this.outageDeps(true);
    const result = whatIf(s.model, pv.refs, { deps: d.deps, baseline: d.baseline || undefined, exact: true });
    const run: OutageRun = { model: s.model, at: Date.now(), result, picks: f.picks.map((p) => ({ ref: p.ref, via: p.via.slice() })), depsTotal: d.deps.length, reachRunning: false };
    this.oiRun = run;
    this.oiForm = { ...f, offer: null };
    const scope = this.outageScope();
    if (scope && result.result) this.startOutageReach(run, scope, d.deps);
    const names = run.picks.map((p) => p.ref.slice(p.ref.indexOf(':') + 1)).join(', ');
    this.host.an().remember('resilience', 'outage', `Outage of ${names}`, result.info.context, [`Hypothetical outage: ${names}`], s.model, run, run.at);
    this.host.an().sels.delete('resilience:outage');
    if (!(this.host.activeTask() === 'resilience' && this.host.an().modes.resilience === 'outage')) this.host.show('resilience', 'outage');
    else this.host.an().render();
    this.host.an().revealResults();
    const r = this.host.doc.getElementById('oi-summary');
    if (r) {
      r.focus();
      if (typeof r.scrollIntoView === 'function') r.scrollIntoView({ block: 'nearest' });
    }
    return run;
  }

  /** Trace the device pairs of a scope under the outage, a slice at a time (about 40 ms each), until done or stopped. */
  private startOutageReach(run: OutageRun, scope: ReachScope, deps: ServiceDependency[]): void {
    const sp = scopePairs(run.model, scope, relevantDevices(run.model, deps));
    run.result.reach = { pairs: [], coverage: { checked: 0, eligible: sp.eligible, unit: 'device pairs', truncated: sp.omitted.length > 0, omitted: sp.omitted.length ? `${sp.omitted.length} device${sp.omitted.length === 1 ? '' : 's'} beyond the limit (${sp.omitted.slice(0, 6).join(', ')}${sp.omitted.length > 6 ? ' …' : ''})` : undefined } };
    run.reachRunning = true;
    this.oiReach = { run, pairs: sp.pairs, next: 0, timer: null };
    this.stepOutageReach();
  }

  private stepOutageReach(): void {
    const j = this.oiReach;
    const w = j ? j.run.result : null;
    if (!j || !w || !w.reach || !w.result) return;
    j.timer = null;
    const t0 = Date.now();
    while (j.next < j.pairs.length && Date.now() - t0 < 40) {
      const part = j.pairs.slice(j.next, j.next + 8);
      for (const p of lostPairs(j.run.model, w.result, part)) w.reach.pairs.push(p);
      j.next += part.length;
      w.reach.coverage.checked = j.next;
    }
    if (j.next >= j.pairs.length) this.stopOutageReach(false);
    else if (this.host.doc.defaultView) j.timer = this.host.doc.defaultView.setTimeout(() => this.stepOutageReach(), 0);
    if (this.oiRun === j.run && this.host.activeTask() === 'resilience' && this.host.an().modes.resilience === 'outage') this.host.an().render('results');
  }

  /** End the device-pair check (Stop: cancelled, the coverage says how far it got). */
  stopOutageReach(cancel: boolean): void {
    const j = this.oiReach;
    if (!j) return;
    if (j.timer !== null && this.host.doc.defaultView) this.host.doc.defaultView.clearTimeout(j.timer);
    this.oiReach = null;
    const w = j.run.result;
    j.run.reachRunning = false;
    if (w.reach) {
      if (j.next < j.pairs.length) w.reach.coverage.cancelled = true;
      w.info = { ...w.info, coverage: w.reach.coverage };
    }
    if (cancel && this.oiRun === j.run) {
      this.host.an().render();
      const b = this.host.doc.getElementById('oi-summary');
      if (b) b.focus();
    }
  }

  /** Prepare an experiment from the outage: its components failed 10 s after the start (one undo step; nothing runs). For recovery and transient behaviour over time. */
  async outageToExperiment(): Promise<boolean> {
    const r = this.oiRun;
    const d = this.host.mdoc();
    const s = this.host.session();
    if (!r || !d || !s) return false;
    if (this.host.editLock()) {
      this.host.toast(this.host.editLock());
      return false;
    }
    const refs = r.picks.map((p) => p.ref).filter((x) => failableRef(s.model, x));
    if (!refs.length || refs.length > 16) {
      this.host.toast(refs.length ? `An experiment is prepared for at most 16 components; this outage has ${refs.length}.` : 'Nothing of this outage is in the model any more.');
      return false;
    }
    const actions = refs.map((x, i): Array<[string, string]> => [['id', `out${i + 1}`], ['at', '10s'], ['do', x.indexOf('iface:') === 0 ? 'shut' : 'fail'], ['target', x.slice(x.indexOf(':') + 1)]]);
    let k: number;
    try {
      k = d.addExperiment(`Outage of ${refs.map((x) => x.slice(x.indexOf(':') + 1)).join(', ')}`, '60s', { actions });
    } catch (e) {
      this.host.refusedEdit(e);
      return false;
    }
    this.host.afterEdit('The experiment was added (Ctrl+Z undoes it): it fails these components 10 s after the start. Add the observations you need, then Run.');
    const e = (this.host.session() as Session).model.experiments[k];
    return this.host.openExperiment(e ? e.id : null);
  }

  private capacityBar(): ContextBarState {
    const c = this.capRun;
    const bar = this.host.barState('cap', c ? { kind: 'model', scope: 'The stated demands' } : null, c ? c.model : null, 'Capacity evaluates the configured model’s stated traffic and speeds.');
    if (c) {
      bar.computedAt = c.at;
      if (c.condition.length) bar.layers = [`Hypothetical failure condition: ${c.condition.join(', ')}`];
      if (conditionEntries(this.capForm).join(',') !== c.condition.join(',')) bar.draft = 'The condition was changed after this result: Evaluate capacity answers the new one.';
    }
    return bar;
  }

  capacityParts(): { left: Node; bottom: Node; right: Node; empty: boolean } {
    const s = this.host.session() as Session;
    const c = this.capRun;
    const view: CapacityView = { model: s.model, form: this.capForm, result: c ? { before: c.before, after: c.after, changes: c.changes, condition: c.condition } : null, bar: this.capacityBar(), sel: this.host.an().sel };
    const left = capacityRequest(this.host.doc, view, this.capActions());
    const bottom = capacityResults(this.host.doc, view);
    const v = c && this.host.an().sel ? capacityEvidence(this.host.doc, view, this.host.an().sel, this.host.an().contextText({ kind: 'model', scope: 'The stated demands' }, c.at, view.bar.layers || [])) : null;
    const e = this.host.an().evidence(v, c ? 'Select a demand to see the resources and directions it crosses.' : 'The evidence of a demand appears here.');
    return { left, bottom, ...e };
  }

  /** Evaluate the stated demands against the stated capacity: in the configured model, and under Capacity's failure condition when one is given. */
  runCapacity(): boolean {
    const s = this.host.session();
    if (!s) return false;
    const entries = conditionEntries(this.capForm);
    const before = capacityAnalysis(s.model);
    let after: CapacityResult | null = null;
    if (entries.length) {
      const fc = failureCondition(s.model, entries);
      if (fc.unknown.length) {
        this.host.toast(`Not in the model: ${fc.unknown.join(', ')}.`);
        return false;
      }
      after = capacityAnalysis(s.model, simulate(s.model, fc.refs).ctx);
    }
    this.capRun = { model: s.model, at: Date.now(), before, after, changes: after && before.evaluated ? compareCapacity(before, after) : [], condition: entries };
    this.host.an().remember('resilience', 'capacity', entries.length ? `Capacity under the failure of ${entries.join(', ')}` : 'Capacity of the stated demands', { kind: 'model', scope: 'The stated demands' }, entries.length ? [`Hypothetical failure condition: ${entries.join(', ')}`] : [], s.model, this.capRun, this.capRun.at);
    this.host.an().sels.delete('resilience:capacity');
    if (!(this.host.activeTask() === 'resilience' && this.host.an().modes.resilience === 'capacity')) this.host.show('resilience', 'capacity');
    else this.host.an().render();
    this.host.an().revealResults();
    const sum = this.host.doc.getElementById('cap-summary');
    if (sum) sum.focus();
    return true;
  }

  // ---- the failure domains' editor (an explicit editor in the right panel)

  /** Configure failure domains…: the editor in the right panel (nothing is evaluated by it). */
  openDomainsEditor(): void {
    this.host.an().editor = 'domains';
    if (!(this.host.activeTask() === 'resilience' && this.host.an().modes.resilience === 'outage')) this.host.show('resilience', 'outage');
    else this.host.an().render('results');
    this.host.an().revealEvidence();
  }

  private domainsEditor(): HTMLElement {
    const s = this.host.session() as Session;
    const f = this.domForm;
    const lock = this.host.editLock();
    const body = domainsEditorBody(this.host.doc, s.model, f, lock, {
      edit: (id) => {
        const d = s.model.failureDomains.find((x) => x.id === id);
        const entry = (this.host.mdoc() as ModelDoc).analysisEntries('failure_domains').find((x) => x.id === id);
        if (!d || !entry) return;
        this.domForm = { index: entry.index, label: d.label, kind: d.kind, members: d.members.join(', '), error: '' };
        this.host.an().render('results');
        const x = this.host.doc.getElementById('dom-f-label');
        if (x) x.focus();
      },
      remove: (id) => void this.removeFailureDomain(id),
      add: () => {
        this.domForm = { index: -1, label: '', kind: 'rack', members: '', error: '' };
        this.host.an().render('results');
        const x = this.host.doc.getElementById('dom-f-label');
        if (x) x.focus();
      },
      input: (k, v) => {
        if (this.domForm) (this.domForm as unknown as { [key: string]: string | number })[k] = v;
      },
    });
    return editorPanel(
      this.host.doc,
      {
        title: f ? (f.index < 0 ? 'New failure domain' : `Edit failure domain “${f.label}”`) : 'Failure domains',
        note: f ? 'Saved with the model as one undo step (Ctrl+Z undoes it). Results computed before are marked outdated; nothing is evaluated or started.' : 'The model’s failure domains. Add or edit one; Done leaves the editor.',
        body,
        locked: lock ? `${lock}. Editing is paused; nothing is ended to make it possible.` : '',
        error: f ? f.error : '',
        saveLabel: f ? (f.index < 0 ? 'Add failure domain' : 'Save changes') : 'Done',
      },
      {
        save: () => {
          if (this.domForm) this.saveDomainForm();
          else this.host.cancelEditor();
        },
        cancel: () => this.host.cancelEditor(),
      },
    );
  }


  /** Save the failure domain form (one undo step); the form says what is missing. Nothing is evaluated. */
  saveDomainForm(): boolean {
    const f = this.domForm;
    const d = this.host.mdoc();
    if (!f || !d) return false;
    const members = f.members.split(/[\s,]+/).filter((x) => x);
    if (!f.label.trim() || !members.length) {
      f.error = !f.label.trim() ? 'Give the failure domain a name.' : 'Name its members: devices, cables, relations or groups.';
      this.host.an().render('results');
      const bad = this.host.doc.getElementById(!f.label.trim() ? 'dom-f-label' : 'dom-f-members');
      if (bad) bad.focus();
      return false;
    }
    try {
      if (f.index < 0) d.addFailureDomain({ label: f.label.trim(), kind: f.kind, members });
      else d.updateFailureDomain(f.index, { label: f.label.trim(), kind: f.kind, members });
    } catch (e) {
      this.host.refusedEdit(e);
      return false;
    }
    this.domForm = null;
    this.host.afterEdit(f.index < 0 ? 'The failure domain was added.' : 'The failure domain was changed.');
    this.renderSpofWindow();
    const b = this.host.doc.getElementById('dom-add');
    if (b) b.focus();
    return true;
  }

  /** Delete a failure domain after a confirmation that names the requirements that use it. */
  private async removeFailureDomain(id: string): Promise<void> {
    const d = this.host.mdoc();
    if (!d) return;
    const entry = d.analysisEntries('failure_domains').find((x) => x.id === id);
    if (!entry) return;
    const users = d.failureDomainUsers(id);
    const a = await this.host.dialog({
      help: 'spof', title: `Delete the failure domain “${id}”?`,
      body: users.length ? [`${users.length === 1 ? 'This requirement names it in its' : `These ${users.length} requirements name it in their`} failure condition; ${users.length === 1 ? 'it keeps' : 'they keep'} the name and can’t be evaluated until you change ${users.length === 1 ? 'it' : 'them'}:`, el(this.host.doc, 'ul', { class: 'removal-list' }, users.map((u) => el(this.host.doc, 'li', {}, [u]))) as unknown as string, 'You can undo this with Ctrl+Z.'] : ['Nothing names it. You can undo this with Ctrl+Z.'],
      buttons: [{ label: 'Cancel', value: 'cancel' }, { label: 'Delete', value: 'go', kind: 'danger' }],
    });
    if (a !== 'go') return;
    try {
      d.removeFailureDomain(entry.index);
    } catch (e) {
      this.host.refusedEdit(e);
      return;
    }
    this.host.afterEdit('The failure domain was deleted.');
    this.renderSpofWindow();
    const b = this.host.doc.getElementById('dom-add');
    if (b) b.focus();
  }

  /** Its panels in the mode in front: single-component failures, outage impact or capacity. */
  parts(): AnalyzeParts {
    const mode = this.host.an().modes.resilience;
    return mode === 'single' ? this.spofParts() : mode === 'outage' ? this.outageParts() : this.capacityParts();
  }

  result(): unknown {
    const mode = this.host.an().modes.resilience;
    return mode === 'outage' ? this.oiRun : mode === 'capacity' ? this.capRun : null;
  }

  /** Its actions of the evidence's Inspect next. */
  next(id: string, r: string): boolean {
    const an = this.host.an();
    switch (id) {
      case 'scenario':
        an.go(an.backLabel(), () => void this.prepareOutage(r.split(' ').filter((x) => x)));
        break;
      case 'whatif-provider':
        an.go(an.backLabel(), () => void this.prepareOutage(['device:' + r]));
        break;
      case 'outage-add':
        // (the same Outage impact: the provider joins the condition, not analyzed until asked)
        this.addToOutage([r], '');
        this.outageRedraw('#oi-go');
        break;
      default:
        return false;
    }
    return true;
  }

  /** Another task takes its place: the background check pauses. */
  leave(): void {
    this.pauseSpofJob();
  }

  reopen(h: HistoryEntry): void {
    if (h.mode === 'single') {
      // (the report it was: its check stays where it got, outdated when the model changed since)
      if (this.spofJob && this.spofJob !== h.data) this.pauseSpofJob();
      this.spofJob = h.data as SpofJob;
    } else if (h.mode === 'outage') {
      // (the result as computed; the question shows its condition again, so the two agree)
      this.stopOutageReach(false);
      this.oiRun = h.data as OutageRun;
      this.oiForm = { ...this.oiForm, picks: this.oiRun.picks.map((p) => ({ ref: p.ref, via: p.via.slice() })), offer: null };
    } else if (h.mode === 'capacity') this.capRun = h.data as CapRun;
  }

  recordBody(h: HistoryEntry, outdated: boolean): string {
    const s = this.host.session() as Session;
    let body = '';
    if (h.mode === 'outage') body = outageText({ title: s.model.title, version: this.host.appVersion(), outdated }, h.data as OutageRun);
    else if (h.mode === 'single') {
      const j = h.data as SpofJob;
      body = spofText(h.model, shownSpofRows(spofRows(j.model, j.spofs, j.service, j.cands, j.reqs), this.spofState), { info: this.spofView().info, version: this.host.appVersion(), outdated });
    } else if (h.mode === 'capacity') {
      const c = h.data as CapRun;
      const res = c.after || c.before;
      body = [res.text].concat(res.demands.map((d) => `${d.demand.label}: ${d.text}`), res.assumptions).join('\n') + '\n';
    }
    return body;
  }

  /** Another model: the report's background work and every result and question of the old one go (sort and filter stay). */
  forNewModel(): void {
    const j = this.spofJob;
    if (j) {
      j.cancelled = true;
      j.running = false;
      if (j.timer !== null && this.host.doc.defaultView) this.host.doc.defaultView.clearTimeout(j.timer);
      j.timer = null;
    }
    this.spofJob = null;
    this.stopOutageReach(false);
    this.oiRun = null;
    this.oiForm = newOutageForm();
    this.oiDeps = null;
    this.domForm = null;
    this.capRun = null;
    this.capForm = newWhatIfForm();
  }
}
