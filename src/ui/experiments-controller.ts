/**
 * The Experiments workspace (extracted from App, as SimController and
 * AnalyzeController were): the selected experiment and step, a run in
 * progress (headless in slices, or played through the diagram), the runs
 * and comparisons of this session, the three panels, the diagram's marks
 * and the banner line, and the edits the panels make to the model's
 * experiments.
 *
 * The host is App: the model and its document, the edit cycle, dialogs and
 * toasts, the shared panel replacement, and the simulation plumbing that
 * plays a run in the diagram (it builds the playback's SimController).
 */
import { ExpRunResult, ExperimentRunner, RunCompare, compareRuns, experimentScope } from '../analysis/sim/experiment';
import type { Session } from '../diagram/session';
import type { ModelDoc, Path } from '../editor/document';
import { ExpAction, ExpObservation, actionDef, durText, durationYaml, observeDef } from '../model/experiments';
import { modelFingerprint } from '../model/fingerprint';
import type { DialogOpts } from './dialogs';
import { ExpSelection, ExpWsActions, ExpWsView, experimentRefs, experimentText, experimentsDock, experimentsLeft, experimentsRight, targetRefs } from './experiments';
import { SPEEDS, SimController } from './sim-controller';

/** A run in progress: its runner, the experiment, the document it belongs to, and its playback in the diagram (null: none). */
export interface ExpSlot {
  runner: ExperimentRunner;
  id: string;
  doc: ModelDoc | null;
  ctl: SimController | null;
}

/** What the controller needs of the app. */
export interface ExperimentsHost {
  doc: Document;
  session(): Session | null;
  mdoc(): ModelDoc | null;
  /** is Experiments the workspace in front? */
  inExperiments(): boolean;
  /** is a simulation running (the user's, or a run's playback)? */
  simulating(): boolean;
  /** is this playback the simulation running now? */
  isSimulation(ctl: SimController): boolean;
  exitSimulation(): void;
  /** play a prepared run in the diagram: its playback controller is set on the slot, then started; tick runs about four times a second */
  play(slot: ExpSlot, tick: () => void): void;
  editLock(): string;
  refusedEdit(e: unknown): void;
  afterEdit(note?: string): void;
  dialog(opts: DialogOpts): Promise<string>;
  toast(msg: string): void;
  copyText(text: string, done: string): Promise<void>;
  appVersion(): string;
  select(ref: string | null, reveal: boolean): void;
  /** replace a panel body's content, keeping the focus and the scroll */
  replacePanel(id: string, content: HTMLElement): void;
  applyHighlight(): void;
  updateModeBanner(): void;
}

export class ExperimentsController {
  constructor(private host: ExperimentsHost) {}

  /** Is an experiment running (headless or played)? */
  busy(): boolean {
    return this.slot !== null;
  }

  /** Another model is loaded: a run in progress is the old model's (its slot is let go: nothing of it is kept), and so are the runs, comparisons, selection and drafts. */
  forNewModel(): void {
    if (this.slot) {
      // its playback goes with it (the old model's simulation)
      this.slot.runner.cancel();
      this.endPlayback(this.slot);
    }
    this.slot = null;
    this.runs.clear();
    this.compares.clear();
    this.sel = { exp: null, list: null, index: -1 };
    this.focusRefs.clear();
    this.draft.clear();
    this.note = '';
  }

  /** the entry selected in the Experiments workspace: the only selection state of its panels */
  sel: ExpSelection = { exp: null, list: null, index: -1 };
  /** a step's device chosen before its interface or application (a draft: not in the model) */
  private draft = new Map<string, string>();
  private note = '';
  /** the runs and comparisons of this model's experiments (this session; never saved): cleared when another model is loaded */
  private runs = new Map<string, ExpRunResult[]>();
  private compares = new Map<string, RunCompare>();
  private slot: ExpSlot | null = null;
  /** the panels' last drawing of a run's progress (progress is drawn at most every 250 ms) */
  private drawn = 0;

  /** The runs of an experiment so far (the newest last). */
  runsOf(id: string): ExpRunResult[] {
    return this.runs.get(id) || [];
  }

  /** Is an experiment running? Its id, or null. */
  running(): string | null {
    return this.slot ? this.slot.id : null;
  }

  /** The Experiments workspace's selection (tests). */
  selection(): ExpSelection {
    return { ...this.sel };
  }

  /** Select an experiment and, optionally, one of its steps (the panels and the diagram follow). */
  selectStep(sel: ExpSelection): void {
    this.sel = sel;
    this.note = '';
    // the step's target in the diagram
    const s = this.host.session();
    const e = s && sel.exp ? s.model.experiments.find((x) => x.id === sel.exp) : undefined;
    const step = e && sel.list ? (sel.list === 'actions' ? e.actions[sel.index] : e.observations[sel.index]) : undefined;
    const def = step ? (sel.list === 'actions' ? actionDef((step as ExpAction).do) : observeDef((step as ExpObservation).of)) : undefined;
    const refs = s && step && def ? targetRefs(s.model, def.target, step.target, e) : [];
    this.focusRefs = new Set(refs);
    this.render();
    this.host.applyHighlight();
  }

  /** the selected step's targets (marked in the diagram) */
  private focusRefs = new Set<string>();

  /**
   * Run the selected (or the given) experiment: a new runner from its
   * defined start, played through the diagram (the simulation's own pacing,
   * dots and inspector, only the experiment's traffic shown), or, without a
   * page to draw on or when asked (`headless`), advanced in slices of the
   * page's time. Both reach the same result: every step is an event of the
   * simulation's clock. Stop cancels it. A runner replaced, stopped or
   * belonging to a model that is no longer loaded is never advanced again
   * and its result is never kept (its slot, compared on every tick).
   */
  run(id: string | null = this.sel.exp, opts: { headless?: boolean } = {}): boolean {
    const s = this.host.session();
    if (!s || !id) return false;
    const e = s.model.experiments.find((x) => x.id === id);
    if (!e || e.problems.length) return false;
    if (this.slot) this.stop();
    // a simulation of the user's ends first (the transitions ask before; one simulation at a time)
    if (this.host.simulating()) this.host.exitSimulation();
    const runner = new ExperimentRunner(s.model, e, modelFingerprint(s.model));
    const slot: ExpSlot = { runner, id, doc: this.host.mdoc(), ctl: null };
    this.slot = slot;
    this.compares.delete(id);
    runner.prepare();
    const win = this.host.doc.defaultView;
    if (!win || runner.over) {
      runner.runAll();
      this.finish(slot);
      return true;
    }
    if (!opts.headless) {
      this.play(slot);
      this.render();
      return true;
    }
    const tick = (): void => {
      if (this.slot !== slot) return;
      if (this.host.mdoc() !== slot.doc) {
        // another model: this run is not its (nothing of it is kept)
        slot.runner.cancel();
        this.slot = null;
        return;
      }
      const done = runner.step(30);
      if (done) this.finish(slot);
      else {
        const now = Date.now();
        if (now - this.drawn > 250) {
          this.drawn = now;
          this.renderDock();
        }
        win.setTimeout(tick, 0);
      }
    };
    this.render();
    win.setTimeout(tick, 0);
    return true;
  }

  /**
   * Play a prepared run in the diagram: the simulation controller of
   * Simulate with the experiment's simulation, only its traffic shown, its
   * clock stopping at the end; no panels of its own (the bottom panel shows
   * the run). Its ticks advance nothing themselves: they draw the progress
   * and end the run when its last event has happened.
   */
  private play(slot: ExpSlot): void {
    this.host.play(slot, () => this.tick(slot));
  }

  /** A playing run's tick (about four a second): its end, or its progress drawn. */
  private tick(slot: ExpSlot): void {
    if (this.slot !== slot) return;
    if (this.host.mdoc() !== slot.doc) {
      this.stop();
      return;
    }
    if (slot.runner.over) {
      this.finish(slot);
      return;
    }
    // the panel again when something it lists changed (a step, a verdict, what it waits for, play / pause); else the progress only
    const r = slot.runner.result();
    const c = slot.ctl;
    const key = `${r.actions.map((x) => x.state).join()}|${r.observations.length}|${slot.runner.status().join('|')}|${c ? c.playing : ''}|${c ? c.speed : ''}`;
    if (key !== this.tickKey) {
      this.tickKey = key;
      this.renderDock();
      this.host.applyHighlight();
    } else {
      const p = this.host.doc.getElementById('ex-progress');
      const t = `${c ? (c.playing ? 'Playing' : 'Paused') : 'Running'} on scenario time: t = ${(Math.max(0, r.reached) / 1000).toFixed(1)} s of ${durText(r.duration)}`;
      if (p && p.textContent !== t) p.textContent = t;
      const bar = this.host.doc.getElementById('ex-progress-bar') as HTMLProgressElement | null;
      if (bar) bar.value = Math.max(0, Math.min(r.duration, r.reached));
      // (the action in progress is marked for a few seconds of scenario time)
      if (this.actKey !== this.actNow(r)) this.host.applyHighlight();
    }
    this.host.updateModeBanner();
  }

  /** what the panels last showed of a playing run (redrawn when it changes) */
  private tickKey = '';
  private actKey = '';

  /** The actions submitted in the last 3 s of scenario time (marked in the diagram as the action in progress). */
  private actNow(r: ExpRunResult): string {
    return r.actions.filter((x) => (x.state === 'submitted' || x.state === 'undone' || x.state === 'waiting') && r.reached - x.at <= 3000 && r.reached >= x.at).map((x) => x.index).join(',');
  }

  /** Run an experiment to its end at once (the self-test, small models). */
  runNow(id: string | null = this.sel.exp): ExpRunResult | null {
    if (!this.run(id, { headless: true }) || !this.slot) return null;
    const slot = this.slot;
    slot.runner.runAll();
    this.finish(slot);
    return slot.runner.result();
  }

  /** Skip to the result: the rest of a playing run at once (the same events, not shown). */
  skip(): boolean {
    const slot = this.slot;
    if (!slot) return false;
    slot.runner.runAll();
    this.finish(slot);
    return true;
  }

  /** Play or pause a playing run (its clock); false when none plays. */
  pause(on: boolean): boolean {
    const slot = this.slot;
    if (!slot || !slot.ctl) return false;
    slot.ctl.setPlaying(!on, 'user');
    this.renderDock();
    return true;
  }

  /** The runner of the run in progress (tests: its relevance and status). */
  runner(): ExperimentRunner | null {
    return this.slot ? this.slot.runner : null;
  }

  /** The playback's controller while a run plays (tests, the dock's speed). */
  playback(): SimController | null {
    return this.slot ? this.slot.ctl : null;
  }

  /** The end of a playing run's display: its dots and states go, the model's state is shown again. */
  private endPlayback(slot: ExpSlot): void {
    if (slot.ctl && this.host.isSimulation(slot.ctl)) this.host.exitSimulation();
    else if (slot.ctl) slot.ctl.stop();
    slot.ctl = null;
  }

  private finish(slot: ExpSlot): void {
    if (this.slot !== slot || this.host.mdoc() !== slot.doc) return;
    this.slot = null;
    this.endPlayback(slot);
    const list = (this.runs.get(slot.id) || []).concat([slot.runner.result()]).slice(-5);
    this.runs.set(slot.id, list);
    this.render();
    this.host.applyHighlight();
    this.host.toast(`Experiment ${slot.id}: ${slot.runner.result().summary}.`);
  }

  /** Stop the running experiment: it keeps what it observed and says what was not reached; nothing of it runs on. */
  stop(): boolean {
    const slot = this.slot;
    if (!slot) return false;
    slot.runner.cancel();
    this.slot = null;
    this.endPlayback(slot);
    if (this.host.mdoc() === slot.doc) {
      const list = (this.runs.get(slot.id) || []).concat([slot.runner.result()]).slice(-5);
      this.runs.set(slot.id, list);
    }
    this.render();
    this.host.applyHighlight();
    return true;
  }

  /** Reset an experiment's results (the runs of this session): the next Run starts the history again. */
  reset(id: string | null = this.sel.exp): boolean {
    if (!id || (this.slot && this.slot.id === id)) return false;
    this.runs.delete(id);
    this.compares.delete(id);
    this.render();
    this.host.applyHighlight();
    return true;
  }

  /** Compare an experiment's last two runs. */
  compareLast(id: string | null = this.sel.exp): boolean {
    const runs = id ? this.runs.get(id) || [] : [];
    if (!id || runs.length < 2) return false;
    this.compares.set(id, compareRuns(runs[runs.length - 2], runs[runs.length - 1]));
    this.render();
    return true;
  }


  private view(): ExpWsView {
    const s = this.host.session() as Session;
    const d = this.host.mdoc() as ModelDoc;
    const run = this.slot;
    return {
      model: s.model,
      sel: this.sel,
      index: new Map<string, number>(d.analysisEntries('experiments').map((x) => [x.id, x.index] as [string, number])),
      runs: this.runs,
      running: run ? { id: run.id, reached: run.runner.result().reached, duration: run.runner.result().duration, settle: run.runner.result().settle, playback: !!run.ctl, playing: !!run.ctl && run.ctl.playing, speed: run.ctl ? run.ctl.speed : 1, status: run.runner.status(), live: run.runner.result() } : null,
      speeds: SPEEDS,
      compare: this.compares,
      outdated: (r) => r.fingerprint !== modelFingerprint(s.model),
      locked: this.host.editLock(),
      scope: (e) => {
        const sc = experimentScope(s.model, e);
        return { run: sc.devices.size, total: s.model.devices.length, added: sc.included.map((x) => `${x.device}: ${x.why}`), boundary: sc.boundary.length, cannot: sc.cannot, caveats: sc.caveats };
      },
      draft: this.draft,
      note: this.note,
      selected: s.state.selected,
    };
  }

  private actions(): ExpWsActions {
    const edit = (f: () => void, note?: string): boolean => {
      try {
        f();
      } catch (e) {
        this.host.refusedEdit(e);
        return false;
      }
      this.host.afterEdit(note);
      return true;
    };
    const d = (): ModelDoc => this.host.mdoc() as ModelDoc;
    const k = (): number => {
      const e = this.sel.exp ? d().analysisEntries('experiments').find((x) => x.id === this.sel.exp) : undefined;
      return e ? e.index : -1;
    };
    return {
      newExperiment: () => {
        const n = (this.host.session() as Session).model.experiments.length + 1;
        let idx = -1;
        if (!edit(() => (idx = d().addExperiment(`Experiment ${n}`, '60s')), 'An experiment was added: add its actions and observations.')) return;
        const e = (this.host.session() as Session).model.experiments[idx];
        if (e) this.selectStep({ exp: e.id, list: null, index: -1 });
        const name = this.host.doc.getElementById('ex-name') as HTMLInputElement | null;
        if (name) name.focus();
      },
      select: (sel) => this.selectStep(sel),
      set: (path, kind, value) => {
        const p = JSON.parse(path) as Path;
        this.note = '';
        edit(() => (kind === 'int' ? d().setInteger(p, value) : d().setText(p, value)));
      },
      setDuration: (path, ms) => {
        // the model keeps one canonical value; the unit shown is the control's
        const p = JSON.parse(path) as Path;
        this.note = '';
        edit(() => d().setText(p, ms === null ? '' : durationYaml(ms)));
      },
      setStart: (start) => void edit(() => d().setExperimentStart(k(), start)),
      setKind: (list, n, kind) => {
        let cleared: string[] = [];
        if (!edit(() => (cleared = d().setStepKind(k(), list, n, kind)))) return;
        const def = list === 'actions' ? actionDef(kind) : observeDef(kind);
        this.note = cleared.length ? `Cleared: ${cleared.join(', ')} — ${def ? def.label : kind} takes ${cleared.length === 1 ? 'it' : 'them'} differently or not at all.` : '';
        this.render();
      },
      addStep: (list, kind, target) => {
        let n = -1;
        if (!edit(() => (n = d().addStep(k(), list, kind, target)))) return;
        this.selectStep({ exp: this.sel.exp, list, index: n });
        const kindSel = this.host.doc.getElementById('ex-target') || this.host.doc.getElementById('ex-target-dev') || this.host.doc.getElementById('ex-kind');
        if (kindSel) (kindSel as HTMLElement).focus();
      },
      moveStep: (list, n, delta) => {
        if (edit(() => d().moveStep(k(), list, n, delta))) this.selectStep({ exp: this.sel.exp, list, index: n + delta });
      },
      deleteStep: (list, n) => {
        if (!edit(() => d().remove(['experiments', k(), list, n], 'Delete step'))) return;
        const e = (this.host.session() as Session).model.experiments.find((x) => x.id === this.sel.exp);
        const left = e ? (list === 'actions' ? e.actions.length : e.observations.length) : 0;
        this.selectStep({ exp: this.sel.exp, list: left ? list : null, index: left ? Math.min(n, left - 1) : -1 });
      },
      setAfter: (list, n, a) => void edit(() => d().setStepAfter(k(), list, n, a)),
      setScope: (kind, value) => void edit(() => d().setExperimentScope(k(), kind, value)),
      setDraft: (key, dev) => {
        // a device alone is a draft: the interface or application completes the target
        this.draft.set(key, dev);
        const [, list, n] = key.split('|');
        const p = ['experiments', k(), list, Number(n), 'target'];
        const cur = d().text(p) || '';
        if (cur && !cur.startsWith(dev + ':') && !cur.startsWith(dev + '/')) edit(() => d().setText(p, ''));
        else this.render();
        const own = this.host.doc.getElementById('ex-target-own') as HTMLElement | null;
        if (own) own.focus();
      },
      deleteExperiment: (id) => void this.remove(id),
      run: () => void this.run(),
      pause: (on) => void this.pause(on),
      speed: (x) => {
        const c = this.playback();
        if (c) c.setSpeed(x);
        this.renderDock();
      },
      skip: () => void this.skip(),
      stop: () => void this.stop(),
      reset: () => void this.reset(),
      compare: () => void this.compareLast(),
      copy: () => {
        const s = this.host.session() as Session;
        const id = this.sel.exp;
        const e = s.model.experiments.find((x) => x.id === id);
        const runs = id ? this.runs.get(id) || [] : [];
        if (!e || !runs.length) return;
        void this.host.copyText(experimentText({ title: s.model.title, version: this.host.appVersion() }, e, runs[runs.length - 1], this.compares.get(e.id)), 'The experiment’s result was copied as text.');
      },
      showRef: (ref) => {
        this.host.select(ref, true);
        this.render();
      },
    };
  }

  /** Draw the Experiments panels again, keeping the keyboard focus on the same control and each panel's scroll. */
  render(): void {
    if (!this.host.inExperiments() || !this.host.session() || !this.host.mdoc()) return;
    const v = this.view();
    const act = this.actions();
    this.host.replacePanel('ws-exp-left', experimentsLeft(this.host.doc, v, act));
    this.host.replacePanel('ws-exp-right', experimentsRight(this.host.doc, v, act));
    this.host.replacePanel('ws-exp-dock', experimentsDock(this.host.doc, v, act));
    this.host.updateModeBanner();
  }

  renderDock(): void {
    if (!this.host.inExperiments() || !this.host.session() || !this.host.mdoc()) return;
    this.host.replacePanel('ws-exp-dock', experimentsDock(this.host.doc, this.view(), this.actions()));
    this.host.updateModeBanner();
  }


  /** The diagram's marks of the Experiments workspace: the selected experiment's targets, the selected step's, and after a run each observation's verdict. */
  marks(): Map<string, string> | null {
    const s = this.host.session();
    if (!this.host.inExperiments() || !s || !this.sel.exp) return null;
    const e = s.model.experiments.find((x) => x.id === this.sel.exp);
    if (!e) return null;
    const out = new Map<string, string>();
    for (const r of experimentRefs(s.model, e)) out.set(r, 'ws-target');
    const runs = this.runs.get(e.id) || [];
    const playing = this.slot && this.slot.id === e.id ? this.slot.runner.result() : null;
    const last = playing || runs[runs.length - 1];
    if (playing) {
      // the action in progress (submitted or waiting in the last 3 s of scenario time)
      const now = this.actNow(playing);
      this.actKey = now;
      for (const k of now ? now.split(',').map(Number) : []) {
        const a = e.actions[k];
        const def = a ? actionDef(a.do) : undefined;
        for (const r of def ? targetRefs(s.model, def.target, a.target, e) : []) out.set(r, 'ws-act');
      }
    }
    if (last)
      for (const o of last.observations) {
        const def = observeDef(o.obs.of);
        for (const r of def ? targetRefs(s.model, def.target, o.obs.target, e) : []) out.set(r, o.outcome === 'satisfied' ? 'ws-ok' : o.outcome === 'violated' ? 'ws-bad' : out.get(r) || 'ws-target');
      }
    for (const r of this.focusRefs) out.set(r, (out.get(r) || 'ws-target') + ' ws-sel');
    return out;
  }

  /** The Experiments banner's line: the selected experiment and its state, said in words. */
  noteLine(): string {
    const s = this.host.session();
    const e = s && this.sel.exp ? s.model.experiments.find((x) => x.id === this.sel.exp) : undefined;
    if (!e) return 'Experiments: nothing runs until Run; the model is edited as usual.';
    const runs = this.runs.get(e.id) || [];
    const run = this.slot && this.slot.id === e.id ? this.slot : null;
    const st = run ? `${run.ctl ? (run.ctl.playing ? 'playing' : 'paused') : 'running'} at t = ${(Math.max(0, run.runner.result().reached) / 1000).toFixed(1)} s, only its traffic shown` : e.problems.length ? 'not runnable yet' : runs.length ? 'run' : 'ready, not run';
    return `Experiments: ${e.name} — ${st}.${run ? "" : " Nothing runs until Run."}`;
  }

  /** Delete an experiment after a confirmation. */
  private async remove(id: string): Promise<void> {
    const d = this.host.mdoc();
    if (!d) return;
    const entry = d.analysisEntries('experiments').find((x) => x.id === id);
    if (!entry) return;
    const a = await this.host.dialog({ help: 'experiments', title: `Delete the experiment “${id}”?`, body: ['It is removed from the model with its actions and observations. You can undo this with Ctrl+Z.'], buttons: [{ label: 'Cancel', value: 'cancel' }, { label: 'Delete', value: 'go', kind: 'danger' }] });
    if (a !== 'go') return;
    if (this.slot && this.slot.id === id) this.stop();
    try {
      d.removeExperiment(entry.index);
    } catch (e) {
      this.host.refusedEdit(e);
      return;
    }
    this.runs.delete(id);
    this.compares.delete(id);
    const left = (this.host.session() as Session).model.experiments;
    this.sel = { exp: left.length ? left[Math.min(entry.index, left.length - 1)].id : null, list: null, index: -1 };
    this.host.afterEdit('The experiment was deleted.');
  }
}
