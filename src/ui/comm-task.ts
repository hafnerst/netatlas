/**
 * Analyze → Communication (extracted from App): the question (the Trace
 * form, Diagnose communication's choice), the check on screen with its
 * paths in the diagram, its diagnosis and evidence, the links into the
 * running simulation (prepare, compare, path MTU test), and its exports.
 * Nothing in the model changes; nothing is sent.
 */
import { appRunProblem, commIdentity, compareRun, expectationFields, handoffOf, runMatches, staleProblem } from '../analysis/comm-identity';
import { CommRequest, checkCommunication } from '../analysis/communication';
import { diagnose, diagnosisRefs } from '../analysis/diagnosis';
import { mtuTestSizes, pathMtu } from '../analysis/mtu';
import { allowList } from '../analysis/policy';
import { appRunRecord } from '../analysis/sim/simulation';
import type { Test } from '../analysis/sim/simulation';
import type { AnalysisSnapshot } from '../analysis/snapshot';
import type { Trace, TraceRequest } from '../analysis/trace';
import type { Session } from '../diagram/session';
import { policyRuleText } from '../model/net-policy';
import { appProfile } from '../model/applications';
import { fingerprintId } from '../model/fingerprint';
import { splitRef } from '../model/queries';
import type { Device, Model } from '../model/types';
import type { AnalyzeParts } from './analyze-controller';
import type { AnalyzeTaskModule, TaskHost } from './analyze-task';
import { contextBar } from './analysis-ui';
import { ExpectForm, newExpectForm } from './design-checks';
import { el } from './dom';
import { evidenceHint } from './evidence';
import { downloadText, pictureBaseName } from './files';
import type { HistoryEntry } from './overview';
import type { SimController } from './sim-controller';
import { DiagRuleView, TraceForm, TracePanelActions, TraceRun, TraceViewState, commDefaultItem, commEvidence, commQuestion, commRequest, commResults, formRequest, newTraceForm, sameRequest, traceExportText } from './trace';
import type { Workspace } from './workspace';

/** the check on screen, the model and snapshot it was computed on (computed again only by Trace or Refresh) */
export type CommRun = TraceRun & { model: Model; snap: AnalysisSnapshot | null; request: CommRequest; at: number };

/** What Communication needs of the app besides every task's needs. */
export interface CommHost extends TaskHost {
  editLock(): string;
  /** the running simulation's controller (null: none runs) */
  simCtl(): SimController | null;
  workspace(): Workspace;
  /** the Inspector's Network policy of a device, that rule marked (Edit) */
  revealPolicy(dev: string, rule: 'default' | number): void;
  renderSide(): void;
  applyHighlight(): void;
  updateChrome(): void;
  /** Design review's requirement editor, prefilled (nothing saved) */
  setRequirementForm(f: ExpectForm): void;
  /** keep the check as an experiment (Experiments) */
  toExperiment(): Promise<boolean>;
}

export class CommTask implements AnalyzeTaskModule {
  constructor(private host: CommHost) {}

  /** the Trace path form (kept while the page is open; never saved) */
  form: TraceForm = newTraceForm();
  /** why the form could not be traced ('' = it could) */
  error = '';
  run: CommRun | null = null;
  /** what the last handoff's prefill could not fill in (tests read it) */
  lastPrefillMissed: string[] = [];

  /** The check on screen (it stays as computed: an edit marks it outdated, it is not computed again behind the user's back), or null. */
  current(): TraceRun | null {
    return this.host.session() ? this.run : null;
  }

  /** Is the check on screen outdated (the model changed since)? */
  outdated(): boolean {
    return !!this.run && this.host.outdatedSince(this.run.model);
  }

  /** A check of the model, on a snapshot of the simulation when one is chosen. */
  private compute(req: CommRequest, snap: AnalysisSnapshot | null): TraceRun {
    const model = (this.host.session() as Session).model;
    const check = checkCommunication(model, req, snap);
    const treq: TraceRequest = { from: req.from, to: req.to || '' };
    if (req.vrf !== undefined) treq.vrf = req.vrf;
    if (req.service !== undefined) treq.service = req.service;
    const trace: Trace = check.trace || { request: treq, paths: [], truncated: false, error: check.error || check.headline };
    let back: Trace | null = null;
    if (req.back) back = check.reverse ? check.reverse.trace : { request: { from: treq.to, to: treq.from }, paths: [], truncated: false, error: check.error ? 'Not traced' : 'The destination is not a device of the model: there is no way back to trace' };
    // the communication's identity: the handoff, the comparison and a saved expectation carry it on (nothing chosen again)
    const identity = commIdentity(model, check);
    const mtu = pathMtu(model, check);
    // the diagnosis of the static answer (a recorded send joins it on Compare with simulation)
    const diagnosis = diagnose({ check, context: check.info.context, mtu, canPrepare: !!this.host.simCtl() });
    return { req: trace.request, check, trace, back, identity, handoff: identity ? handoffOf(model, identity) : null, compare: null, mtu, diagnosis };
  }

  /**
   * Go to a piece of a diagnosis' evidence: an object of the diagram (selected), a policy rule or default action (its
   * device's Network policy, that row marked), a layer of the check (its evidence), a recorded packet, message or event
   * (the packet inspector, that packet). A runtime record names its execution: one of an earlier simulation — whose
   * numbers a later one reuses — is not available, and neither is one no longer kept; nothing else is opened instead.
   * It selects or opens: the simulated clock does not move, nothing is sent, the model and its lock do not change.
   */
  gotoEvidence(ref: string): boolean {
    const i = ref.indexOf(':');
    const kind = ref.slice(0, i);
    const rest = ref.slice(i + 1);
    if (kind === 'layer') {
      if (this.host.workspace() === 'analyze') this.host.an().selectItem('layer:' + rest.replace(/^layer:/, ''));
      else {
        const d = this.host.doc.querySelector(`li[data-layer="${rest}"] details`) as HTMLDetailsElement | null;
        if (d) d.open = true;
      }
      return true;
    }
    if (kind === 'policy') {
      const c = rest.lastIndexOf(':');
      const dev = rest.slice(0, c);
      const which = rest.slice(c + 1);
      const s0 = this.host.session();
      if (!s0) return false;
      // in place, in every workspace (read-only: nothing is unlocked): the decision as it was when diagnosed; the current
      // configuration (the Inspector) only when it is still the same
      const view = this.ruleView(ref, dev, which);
      this.rule = view;
      if (s0.model.index.devices.has(dev)) this.host.select('device:' + dev, true);
      if (which !== 'implicit' && this.host.workspace() === 'edit' && !view.current && !view.missing) {
        this.host.revealPolicy(dev, which === 'default' ? 'default' : Number(which));
        this.host.renderSide();
      }
      // (Analyze: the decision is the evidence on the right — a policy decision, the deciding rule marked)
      if (this.host.activeTask() === 'communication') this.host.an().selectItem('rule:' + ref);
      else this.renderWindow();
      const box = this.host.doc.getElementById('diag-rule');
      if (box) box.focus();
      return !view.missing;
    }
    if (kind === 'test' || kind === 'packet' || kind === 'event') {
      const ctl = this.host.simCtl();
      if (!ctl) {
        this.host.toast('That evidence belongs to a simulation that is no longer running: it is not available.');
        return false;
      }
      const [execText, idText] = rest.split(':');
      const n = Number(idText);
      if (Number(execText) !== ctl.sim.exec || !Number.isFinite(n)) {
        this.host.toast('That evidence belongs to an earlier simulation (a later one numbers its records anew): it is not available.');
        return false;
      }
      let ok: boolean;
      if (kind === 'packet') {
        ok = ctl.inspectPacket(n);
        if (!ok) this.host.toast('That packet’s record is no longer kept (the latest packets are): it is not available.');
      } else if (kind === 'event') {
        const kept = ctl.sim.eventKept(n);
        ok = kept === 'kept' && ctl.inspectEvent(n);
        if (!ok) {
          const ev = kept === 'kept' ? ctl.sim.events().find((e) => e.seq === n) : null;
          this.host.toast(ev ? `Recorded at t = ${(ev.t / 1000).toFixed(1)} s at ${ev.device || 'the network'}: ${ev.detail}` : 'That event is no longer kept (the event log keeps the latest events): it is not available.');
        }
      } else {
        ok = ctl.inspectTest(n);
        if (!ok) this.host.toast('That message’s packets are no longer kept, or it sent none: it is not available.');
      }
      return ok;
    }
    this.host.select(ref, true);
    return true;
  }

  /** the trace result left when Analyze or Trace path was left (its path off the diagram), restored on coming back */
  kept: CommRun | null = null;

  /** a policy decision a diagnosis' link opened, shown in place (null: none) */
  rule: DiagRuleView | null = null;

  /**
   * A device's policy as a link shows it: its rules in order, the one that decided (a rule number, default, implicit)
   * marked — from the model the diagnosis was made of (frozen with its result), never the model as it is now: a rule
   * edited, removed or reordered since is not shown as the decision. A runtime decision's recorded rule text must be the
   * rule shown, else the decision is said unavailable. A current policy that differs is said, as current configuration.
   */
  private ruleView(ref: string, dev: string, which: string): DiagRuleView {
    const cur = (this.host.session() as Session).model;
    const r = this.run;
    const frozen = r ? r.model : cur;
    const d = frozen.index.devices.get(dev);
    const pt = (x: Device | undefined): string => (x && x.policy ? JSON.stringify([x.policy.default, x.policy.stateful, x.policy.rules.map((y) => policyRuleText(y))]) : '');
    const now = cur.index.devices.get(dev);
    const current = frozen === cur ? undefined : !now ? `${dev} is no longer in the model: shown as it was when diagnosed.` : pt(now) !== pt(d) ? 'The model changed after this diagnosis: these are the rules as they were when it was made (numbered as then). The current policy differs — its current configuration is in the Inspector (Edit), not this decision.' : undefined;
    if (!d) return { ref, device: dev, summary: 'not in the model the diagnosis was made of', rows: [], missing: `${dev}’s policy at the time of the diagnosis is not available`, current };
    const pol = d.policy;
    if (which === 'implicit' || !pol) return { ref, device: dev, summary: pol ? `default ${pol.default}` : `no written network policy: its relations and its allow list decide${allowList(d).raw ? ' (also permits: ' + allowList(d).raw + ')' : ''}`, rows: [], missing: which !== 'implicit' && !pol ? `${dev} had no network policy when diagnosed: the decision is not available` : undefined, current };
    const n = Number(which);
    // (a decision the simulation recorded names its rule's text: the rule shown must be that one)
    const recorded = r && r.diagnosis ? diagnosisRefs(r.diagnosis).find((x) => x.ref === ref && x.decided !== undefined) : undefined;
    const rule = which !== 'default' && n >= 1 && n <= pol.rules.length ? pol.rules[n - 1] : undefined;
    const mismatch = !!recorded && !!rule && policyRuleText(rule) !== recorded.decided;
    const missing = which !== 'default' && !rule ? `${dev} had no rule ${which} in the model diagnosed: the decision is not available` : mismatch ? `The recorded decision was rule ${which} (${recorded ? recorded.decided : ''}), which is not the rule ${which} of the model diagnosed: the decision is not shown` : undefined;
    const rows = pol.rules.map((x, k) => ({ n: k + 1, text: policyRuleText(x), on: !missing && which !== 'default' && k + 1 === n }));
    return { ref, device: dev, summary: `${current ? 'As diagnosed: ' : ''}default ${pol.default}${pol.stateful === false ? ', stateless' : pol.stateful ? ', stateful' : ''} · ${pol.rules.length} rule${pol.rules.length === 1 ? '' : 's'}, first match wins`, rows, def: { text: `Default action: ${pol.default} (what no rule matches)`, on: which === 'default' }, missing, current };
  }

  /** The text a reference gives in the Trace form: a device or an interface; other objects give nothing. */
  private endOf(ref: string): string | null {
    const [kind, id] = splitRef(ref);
    return kind === 'device' || kind === 'iface' ? id : null;
  }

  /**
   * Analyze → Trace path… (T): the Trace path window with its form; a
   * selected device or interface fills an empty From (else an empty To), and
   * the keyboard goes to the first empty field. The path stays marked in the
   * diagram while the window is open; closing it removes the path.
   */
  open(): void {
    const s = this.host.session();
    if (!s) return;
    const sel = s.state.selected;
    const end = sel ? this.endOf(sel) : null;
    if (end && !this.form.from) this.form.from = end;
    else if (end && !this.form.to && this.form.from !== end) this.form.to = end;
    const id = !this.form.from ? 'trace-from' : !this.form.to ? 'trace-to' : 'trace-go';
    if (this.host.activeTask() === 'communication') this.renderWindow();
    else this.host.show('communication');
    const f = this.host.doc.getElementById(id) as HTMLElement | null;
    if (f) f.focus();
  }

  /**
   * Analyze → Diagnose communication… (Shift+D): the question taken from the
   * selection — a device's one client application (to its configured peer or
   * broker), else the device or interface as the source; a relation between
   * its first two ends — into the Trace form, checked at once when it is
   * complete, the keyboard on the diagnosis. Nothing else is chosen: an open
   * field stays open (the form says so), nothing is sent.
   */
  diagnoseSelection(): void {
    const s = this.host.session();
    if (!s) return;
    const sel = s.state.selected;
    const [kind, id] = sel ? splitRef(sel) : ['', ''];
    const m = s.model;
    let from = '';
    let to = '';
    this.choice = null;
    if (kind === 'device' || kind === 'iface') {
      const dev = kind === 'device' ? id : id.slice(0, id.indexOf(':'));
      const d = m.index.devices.get(dev);
      const clients = d && kind === 'device' ? (d.applications || []).filter((a) => (a.profile === 'mqtt_client' ? !!a.broker : !!a.peer) && appProfile(a.profile) && (appProfile(a.profile) as { client?: boolean }).client) : [];
      if (clients.length === 1) from = `${dev}/${clients[0].id}`;
      else if (clients.length > 1) {
        // (several: which one is the user's to say — each, or the device itself to a destination still to give)
        this.choice = {
          title: `${dev} runs ${clients.length} client applications: which communication?`,
          options: clients
            .map((a) => ({ label: `${dev}/${a.id} → ${a.profile === 'mqtt_client' ? 'broker ' + a.broker : a.peer}`, from: `${dev}/${a.id}`, to: '', why: `${a.name}: its configured ${a.profile === 'mqtt_client' ? 'broker' : 'peer'}` }))
            .concat([{ label: `${dev} itself, to a destination you give`, from: dev, to: '', why: 'The device as the source: enter the destination' }]),
        };
      } else from = id;
    } else if (kind === 'relation') {
      const r = m.index.relations.get(id);
      const ends = r ? r.endpoints : [];
      if (ends.length >= 2) {
        from = ends[0].iface ? `${ends[0].device}:${ends[0].iface}` : ends[0].device;
        to = ends[1].iface ? `${ends[1].device}:${ends[1].iface}` : ends[1].device;
      }
    }
    // (the task first: opening it takes the selection into an empty field, which this question has chosen already)
    if (this.host.activeTask() !== 'communication') this.host.show('communication');
    // a new question: nothing of the one before it is carried over (its destination, service, VRF, family)
    if (from || this.choice) this.form = { ...this.form, from, to, service: '', vrf: 'auto', family: '' };
    if (this.choice) {
      this.renderWindow();
      const b = this.host.doc.querySelector('#trace-choice button') as HTMLElement | null;
      if (b) b.focus();
      return;
    }
    const ready = !!this.form.from && (!!this.form.to || this.form.from.indexOf('/') >= 0);
    if (!ready || !this.check()) {
      this.open();
      return;
    }
    const sum = this.host.doc.getElementById('diag-summary');
    if (sum) {
      sum.setAttribute('tabindex', '-1');
      sum.focus();
    }
  }

  /** The choice Diagnose communication… asks for (several client applications), until one is taken; null: none. */
  choice: { title: string; options: Array<{ label: string; from: string; to: string; why: string }> } | null = null;

  /** One of the choice's communications: into the form, checked when complete (else the keyboard on the field still open). */
  chooseQuestion(from: string, to: string): void {
    this.choice = null;
    this.form = { ...this.form, from, to, service: '', vrf: 'auto', family: '' };
    const ready = !!from && (!!to || from.indexOf('/') >= 0);
    if (!ready || !this.check()) {
      this.open();
      return;
    }
    const sum = this.host.doc.getElementById('diag-summary');
    if (sum) {
      sum.setAttribute('tabindex', '-1');
      sum.focus();
    }
  }

  /** Fill the Trace form (from the page or a test) without tracing. */
  setForm(f: Partial<TraceForm>): void {
    this.form = { ...this.form, ...f };
    this.renderWindow();
  }

  /** Draw the Trace window again (the check stays as computed). */
  redraw(): void {
    this.renderWindow();
  }

  private renderWindow(): void {
    if (this.host.activeTask() === 'communication' && this.host.session()) this.host.an().render();
  }

  /** The task-wide state of Communication: the context (with a draft question, outdated), what can be prepared, the selection. */
  private view(): TraceViewState {
    const r = this.run;
    const bar = this.host.barState('trace', r ? r.check.info.context : null, r ? r.model : null);
    if (r) {
      bar.computedAt = r.at;
      if (r.diagnosis && r.diagnosis.question.run) bar.layers = ['Recorded runtime exchange: ' + r.diagnosis.question.run];
      const asked = formRequest(this.form);
      const src = this.host.snapshot() ? 'snapshot' : 'model';
      bar.draft = !sameRequest(asked, r.request) ? 'The question was changed after this result: the answer below is to the question before. Check communication answers the new one.' : src !== r.check.info.context.kind ? `The next computation reads the ${src === 'snapshot' ? 'simulation snapshot' : 'configured model'}; the result shown was computed on the ${r.check.info.context.kind === 'snapshot' ? 'snapshot' : 'configured model'}.` : '';
      if (r.diagnosis && r.diagnosis.evidenceLimited) bar.limited = 'Evidence-limited: some recorded evidence of this result is no longer kept.';
    }
    return { formError: this.error, bar, handoffBlocked: this.handoffBlocked(), compareBlocked: this.compareBlocked(), locked: this.host.editLock(), choice: this.choice, rule: r ? this.rule : null, sel: this.host.an().selection() };
  }

  /** The context line of Communication drawn again in place (a draft question shown as typed; the inputs stay as they are). */
  private syncContext(): void {
    const box = this.host.doc.querySelector('#ws-an-left .trace-panel > .an-context');
    if (!box || this.host.activeTask() !== 'communication') return;
    box.replaceWith(contextBar(this.host.doc, this.view().bar, { refresh: () => void this.check(true), source: (src) => this.host.setSource(src) }));
  }

  private actions(): TracePanelActions {
    return {
      input: (field: 'from' | 'to' | 'vrf' | 'service' | 'family' | 'back', value: string | boolean) => {
        if (field === 'back') this.form.back = !!value;
        else this.form[field] = String(value);
        if (this.error && (field === 'from' || field === 'to')) {
          this.error = '';
          const err = this.host.doc.getElementById('trace-error');
          if (err) err.remove();
          const inp = this.host.doc.getElementById('trace-' + field);
          if (inp) inp.removeAttribute('aria-invalid');
        }
        this.syncContext();
      },
      submit: () => {
        // the answer is read next: the focus goes to its summary (a screen reader says it)
        if (!this.check()) return;
        const sum = this.host.doc.getElementById('diag-summary');
        if (sum) {
          sum.setAttribute('tabindex', '-1');
          sum.focus();
        }
      },
      swap: () => {
        this.form = { ...this.form, from: this.form.to, to: this.form.from };
        this.renderWindow();
        const b = this.host.doc.getElementById('trace-swap');
        if (b) b.focus();
      },
      exit: () => {
        this.exit();
        const go = this.host.doc.getElementById('trace-go');
        if (go) go.focus();
      },
      copy: () => void this.copy(),
      save: () => void this.saveText(),
      refresh: () => void this.check(true),
      source: (src) => this.host.setSource(src),
      handoff: () => this.handoff(),
      compare: () => void this.compare(),
      saveExpectation: () => this.toExpectation(),
      mtuTest: () => void this.mtuTest(),
      experiment: () => void this.host.toExperiment(),
      pick: (field, value) => {
        this.form[field] = value;
        this.check();
        const f = this.host.doc.getElementById('trace-pick-' + field) || this.host.doc.getElementById('trace-go');
        if (f) f.focus();
      },
      goto: (ref) => void this.gotoEvidence(ref),
      choose: (from, to) => this.chooseQuestion(from, to),
      select: (key) => this.host.an().selectItem(key),
    };
  }

  /** Communication's three panels: the question, the answer and its results, the evidence of the selected item. */
  parts(): AnalyzeParts {
    const doc = this.host.doc;
    const s = this.host.session() as Session;
    const r = this.run;
    const view = this.view();
    const act = this.actions();
    const left = commRequest(doc, s.model, this.form, r, view, act);
    if (!r) return { left, bottom: el(doc, 'p', { class: 'muted', id: 'an-empty' }, ['Ask a question on the left — From, To and, if it matters, the service — and Check communication: the answer, what is established, what blocks it and its paths appear here. Diagnose selected communication (Shift+D) asks about the selection.']), right: evidenceHint(doc, 'The evidence of a layer, a blocker, a path or a hop appears here: select it in the results.'), empty: true };
    const bottom = commResults(doc, s.model, r, view, act);
    const ctx = this.host.an().contextText(r.check.info.context, r.at, view.bar.layers || []);
    const e = this.host.an().evidence(view.sel ? commEvidence(doc, r, view.sel, view, ctx) : null, 'Select a layer, a blocker, a path or a hop to see its evidence.');
    return { left, bottom, ...e };
  }
  /**
   * Trace the form's request: the communication check with its paths, marked
   * in both views, the result in the window, and a banner that says what is
   * traced. A request that can't be traced (an unknown end, no address) only
   * says why. Nothing in the model changes; no undo step; nothing is sent in
   * a running simulation (a snapshot is read). Opens the window when it isn't.
   * `again`: Refresh, the request on screen computed again.
   */
  check(again = false): boolean {
    const s = this.host.session();
    if (!s) return false;
    if (this.host.activeTask() !== 'communication') this.open();
    const req = again && this.run ? this.run.request : formRequest(this.form);
    const snap = this.host.snapshot();
    const run = this.compute(req, snap);
    if (run.check.error && /^(Source|Destination|Service): /.test(run.check.error)) {
      this.error = run.check.error;
      this.renderWindow();
      const bad = this.host.doc.getElementById(/^Destination/.test(run.check.error) ? 'trace-to' : /^Service/.test(run.check.error) ? 'trace-service' : 'trace-from');
      if (bad) bad.focus();
      return false;
    }
    this.error = '';
    this.rule = null;
    this.kept = null;
    this.run = { ...run, model: s.model, snap, request: req, at: Date.now() };
    // a new result: its default evidence (an established blocker first), and a record of it in the session's history
    this.host.an().sels.delete('communication');
    this.host.an().origin = null;
    this.host.an().remember('communication', '', commQuestion(req), run.check.info.context, [], s.model, this.run, this.run.at);
    this.host.applyHighlight();
    this.renderWindow();
    this.host.updateChrome();
    this.host.an().revealResults();
    return true;
  }

  /** Remove the path trace from the diagram (the form keeps what was typed; the window stays open). */
  exit(): boolean {
    if (!this.run) return false;
    this.run = null;
    this.host.applyHighlight();
    this.renderWindow();
    this.host.updateChrome();
    const back = this.host.doc.activeElement;
    if (!back || back === this.host.doc.body) (this.host.doc.getElementById('canvas') as unknown as HTMLElement).focus();
    return true;
  }

  /** Why the check on screen can't be prepared in the simulation now ('' it can). */
  private handoffBlocked(): string {
    const r = this.run;
    if (!r || !r.handoff || !r.identity) return 'Nothing to prepare: the check names no source and destination it could resolve';
    const ctl = this.host.simCtl();
    if (!ctl) return 'Start a simulation first (Simulate → Start simulation…)';
    if (this.outdated()) return 'The model changed since this check: press Refresh first';
    return staleProblem(ctl.sim.model, r.identity) || '';
  }

  /** Why there is nothing to compare the check with ('' there is). */
  private compareBlocked(): string {
    const r = this.run;
    if (!r || !r.identity || !r.handoff) return 'Only a send of the simulation, or a client application’s own run, can be compared';
    return this.host.simCtl() ? '' : 'No simulation runs';
  }

  /** Prepare the same exchange in the running simulation: its Network events form, prefilled with the check's own choices; nothing is sent. */
  handoff(): boolean {
    const r = this.run;
    const h = r ? r.handoff : undefined;
    const blocked = this.handoffBlocked();
    const ctl = this.host.simCtl();
    if (!ctl || !h || blocked) {
      if (blocked) this.host.toast(blocked + '.');
      return false;
    }
    let missed: string[] = [];
    if (h.kind === 'app' && h.app) ctl.appFrom(h.device);
    else if (h.prefill) missed = ctl.prefillSend(h.prefill);
    this.lastPrefillMissed = missed;
    this.host.toast(`${h.text}: prefilled in Network events, not sent.${missed.length ? ' Not filled in: ' + missed.join('; ') + '.' : ''}`);
    return true;
  }

  /**
   * Prepare a path MTU test in the simulation: the same send, one byte over
   * the payload the static path MTU allows, with Don't fragment. Nothing is
   * sent; what to expect is said.
   */
  mtuTest(): boolean {
    const r = this.run;
    const h = r ? r.handoff : undefined;
    const sizes = r && r.mtu ? mtuTestSizes(r.mtu) : null;
    const ctl = this.host.simCtl();
    if (!ctl || !r || !h || !h.prefill || !sizes || this.handoffBlocked()) return false;
    // (a TCP connection segments by the path MTU: the test is an ICMP echo of that payload, as large as a segment's data)
    const icmp = h.prefill.kind === 'tcp';
    const pre = { ...h.prefill, kind: icmp ? ('icmp' as const) : h.prefill.kind, port: icmp ? undefined : h.prefill.port, size: icmp && r.mtu ? r.mtu.mtu! - (r.mtu.family === 4 ? 28 : 48) + 1 : sizes.tooBig, df: true };
    ctl.prefillSend(pre);
    this.host.toast(`A send of ${pre.size} bytes with Don’t fragment is prefilled, not sent: one byte over what the static path MTU (${r.mtu ? r.mtu.mtu : '?'}) lets through.`);
    return true;
  }

  /**
   * The check beside what the simulation recorded of the same communication, with what explains a difference: for a
   * client application, its own newest run (an MQTT client's: its run's own publications and each subscriber's receipt
   * of them) — never a send prepared like it, never an earlier run; for any other question, the newest send that
   * carries it (runMatches). Which run it is is said; nothing else is substituted when there is none.
   */
  compare(): boolean {
    const r = this.run;
    const ctl = this.host.simCtl();
    if (!r || !r.identity || !ctl || this.compareBlocked()) return false;
    const id = r.identity;
    const sim = ctl.sim;
    const h = r.handoff;
    if (h && h.kind === 'app' && id.source.device && h.app) {
      const name = `${id.source.device}/${h.app}`;
      // (its run answers only the communication it made: a question that overrides its destination, service, family or
      // VRF is another communication — never compared with it, whatever the handoff warned)
      const differs = (run: { tests: readonly Test[] }): boolean => {
        const why = appRunProblem(r.model, id, run);
        if (why) this.host.toast(`Not compared: ${name}’s run is not this question’s communication — ${why}. Ask about ${name} as configured, or send this communication itself (Prepare modeled test).`);
        return !!why;
      };
      if (id.profile === 'mqtt_client') {
        // (each subscriber leg is a check from that subscriber's application: "dev/app")
        const subs = r.check.legs.map((g) => g.check.request.from.split('/')).filter((x) => x.length === 2).map((x) => ({ dev: x[0], app: x[1] }));
        const mq = sim.mqttEvidence(id.source.device, h.app, subs);
        if (!mq) {
          this.host.toast(`Nothing to compare yet: ${name} has not run in this simulation — start it (Prepare modeled test), then compare.`);
          return false;
        }
        if (differs({ tests: [] })) return false;
        r.compare = null;
        r.diagnosis = diagnose({ check: r.check, context: r.check.info.context, mtu: r.mtu, canPrepare: true, mqtt: mq });
      } else {
        const run = sim.appRunsOf(id.source.device, h.app)[0];
        if (!run) {
          this.host.toast(`Nothing to compare yet: ${name} has not run in this simulation — start it (Prepare modeled test), then compare. A send prepared like it is not its run.`);
          return false;
        }
        if (differs(run)) return false;
        r.compare = compareRun(r.model, r.check, appRunRecord(run), ctl.snapshot());
        r.diagnosis = diagnose({ check: r.check, context: r.check.info.context, mtu: r.mtu, canPrepare: true, runtime: { ...sim.appEvidence(run), comparison: r.compare } });
      }
      this.renderWindow();
      const sum = this.host.doc.getElementById('diag-summary');
      if (sum) {
        sum.setAttribute('tabindex', '-1');
        sum.focus();
      }
      return true;
    }
    // (the newest send that carries it: testRuns lists the newest first)
    const run = sim.testRuns().find((x) => runMatches(id, x, r.model));
    if (!run) {
      this.host.toast('Nothing to compare yet: no send carries this check (the same source interface — and the source address, for a check from an exact address —, destination address, family, port and routing context) — prepare it in the simulation and send it first.');
      return false;
    }
    r.compare = compareRun(r.model, r.check, run, ctl.snapshot());
    // the diagnosis with the recorded send: its records as they are now, frozen with the result (never recomputed later)
    r.diagnosis = diagnose({ check: r.check, context: r.check.info.context, mtu: r.mtu, canPrepare: true, runtime: { ...sim.runEvidence(run), comparison: r.compare } });
    this.renderWindow();
    const sec = this.host.doc.getElementById('trace-compare-res');
    if (sec) {
      sec.setAttribute('tabindex', '-1');
      sec.focus();
    }
    return true;
  }

  /** Keep the check on screen as a saved requirement: Design review's editor with its fields prefilled (nothing entered again, nothing saved yet). */
  toExpectation(): boolean {
    const r = this.run;
    if (!r || !r.identity || this.host.editLock()) return false;
    const f = expectationFields(r.identity);
    this.host.an().go('Communication', () => {
      this.host.setRequirementForm({ ...newExpectForm(), expect: f.expect, from: f.from, to: f.to || '', service: f.service || '', vrf: f.vrf !== undefined ? f.vrf : '', family: f.family ? String(f.family) : '' });
      this.host.an().editor = 'requirement';
      this.host.show('review', 'requirements');
      this.host.an().revealEvidence();
    });
    const n = this.host.doc.getElementById('dc-f-name');
    if (n) n.focus();
    return true;
  }

  /** The check as text: its context, verdict and layers, the hops, the assumptions. */
  private exportText(): string {
    const r = this.run as CommRun;
    return traceExportText({ title: (this.host.session() as Session).model.title, version: this.host.appVersion(), outdated: this.outdated(), fingerprint: fingerprintId(r.model) }, r);
  }

  /** The check as text, on the clipboard (where the browser refuses: as a text file). */
  copy(): boolean {
    if (!this.run) return false;
    void this.host.copyText(this.exportText(), 'The path trace was copied as text.', () => this.saveText());
    return true;
  }

  /** The check as a text file. */
  saveText(): boolean {
    const d = this.host.mdoc();
    if (!this.run || !d) return false;
    const name = `${pictureBaseName(d.fileName)}-path-trace.txt`;
    downloadText(this.host.doc, this.exportText(), name, 'text/plain');
    this.host.toast(`Saved the path trace as “${name}”.`);
    return true;
  }

  result(): unknown {
    return this.run;
  }

  defaultItem(): string {
    return this.run ? commDefaultItem(this.run) : '';
  }

  /** Its actions of the evidence's Inspect next. */
  next(id: string, r: string): boolean {
    const an = this.host.an();
    switch (id) {
      case 'goto':
        void this.gotoEvidence(r);
        break;
      case 'refresh':
        void this.check(true);
        break;
      case 'handoff':
        void this.handoff();
        break;
      case 'compare':
        void this.compare();
        break;
      case 'mtu-test':
        void this.mtuTest();
        break;
      case 'save-exp':
        void this.toExpectation();
        break;
      case 'experiment':
        void this.host.toExperiment();
        break;
      case 'communication':
        an.go(an.backLabel(), () => {
          const q = JSON.parse(r) as CommRequest;
          this.form = { ...newTraceForm(), from: q.from, to: q.to || '', service: q.service || '', vrf: q.vrf !== undefined ? q.vrf : 'auto', family: q.family ? String(q.family) : '' };
          this.choice = null;
          this.host.show('communication');
          this.check();
        });
        break;
      case 'trace':
        an.go(an.backLabel(), () => this.checkRequirement(r));
        break;
      default:
        return false;
    }
    return true;
  }

  /** Another task takes its place: the path leaves the diagram (the result is kept for coming back). */
  leave(): void {
    if (this.run) {
      this.kept = this.run;
      this.exit();
    }
  }

  /** Back to Communication: the result left there, as it was (marked outdated when the model changed since; never recomputed). */
  enter(): void {
    if (!this.run && this.kept) this.run = this.kept;
    this.kept = null;
  }

  reopen(h: HistoryEntry): void {
    if (this.run && this.run !== h.data) this.exit();
    this.run = h.data as CommRun;
    this.kept = null;
    this.rule = null;
    this.form = { ...newTraceForm(), from: this.run.request.from, to: this.run.request.to || '', vrf: this.run.request.vrf !== undefined ? this.run.request.vrf : 'auto', service: this.run.request.service || '', family: this.run.request.family ? String(this.run.request.family) : '', back: !!this.run.request.back };
  }

  recordBody(h: HistoryEntry, outdated: boolean): string {
    const s = this.host.session() as Session;
    return traceExportText({ title: s.model.title, version: this.host.appVersion(), outdated, fingerprint: h.fingerprint }, h.data as TraceRun);
  }

  /** A requirement's communication, checked in Communication (Back returns to it). */
  checkRequirement(id: string): void {
    const s = this.host.session() as Session;
    const e = s.model.expectations.find((x) => x.id === id);
    if (!e) return;
    this.form = { from: e.from, to: e.to || '', vrf: e.vrf !== undefined ? e.vrf : 'auto', service: e.service || '', family: e.family ? String(e.family) : '', back: false };
    this.choice = null;
    this.host.show('communication');
    this.check();
  }

  /** Overview: communication from this device or interface (the destination still to give). */
  from(id: string): void {
    this.form = { ...this.form, from: id, to: '', service: '', vrf: 'auto', family: '' };
    this.choice = null;
    this.host.show('communication');
    const f = this.host.doc.getElementById('trace-to');
    if (f) f.focus();
  }

  /** Another model (or none): the check and the one kept go, and the form's error. */
  forNewModel(): void {
    this.run = null;
    this.kept = null;
    this.error = '';
  }
}
