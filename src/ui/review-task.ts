/**
 * Analyze → Design review (extracted from App): the saved requirements
 * (evaluated on demand, statically: nothing is sent) with their explicit
 * editor, and the findings of the consistency checks with their filters.
 */
import { CHECKS, Finding } from '../analysis/checks';
import { ExpectationRun, evaluateExpectations } from '../analysis/expectations';
import { classCounts, groupFindings } from '../analysis/findings';
import { contextText } from '../analysis/result';
import type { AnalysisSnapshot } from '../analysis/snapshot';
import type { Session } from '../diagram/session';
import type { ModelDoc } from '../editor/document';
import type { Model } from '../model/types';
import type { Issue } from '../validation/validate';
import type { AnalyzeParts } from './analyze-controller';
import type { AnalyzeTaskModule, TaskHost } from './analyze-task';
import { DesignActions, DesignView, ExpectForm, FindingFilter, ShownFinding, designCsv, designText, findingEvidence, findingsRequest, findingsResults, formOf, newExpectForm, newFindingFilter, requirementEditorBody, requirementEvidence, requirementsRequest, requirementsResults } from './design-checks';
import type { DialogOpts } from './dialogs';
import { EvidenceView, editorPanel } from './evidence';
import { pictureBaseName } from './files';
import type { HistoryEntry, OverviewFacts } from './overview';

/** the evaluation on screen (computed by Evaluate, never on its own), the model and snapshot it was computed on */
export interface DcRun {
  model: Model;
  snap: AnalysisSnapshot | null;
  run: ExpectationRun;
  at: number;
}

/** What Design review needs of the app besides every task's needs. */
export interface ReviewHost extends TaskHost {
  editLock(): string;
  refusedEdit(e: unknown): void;
  afterEdit(note?: string): void;
  dialog(opts: DialogOpts): Promise<string>;
  /** close the editor shown in the right panel */
  cancelEditor(): void;
  /** go to a model problem (its index in the issue list) */
  gotoIssue(n: number): void;
  /** an export of a result: on the clipboard, or downloaded */
  exportOut(kind: string, base: string, what: string, text: () => string, csv?: () => string): void;
  /** a requirement's communication, checked in Communication (Back returns to it) */
  traceExpectation(id: string): void;
}

export class ReviewTask implements AnalyzeTaskModule {
  constructor(private host: ReviewHost) {}

  run: DcRun | null = null;
  /** the requirement editor's form (null: closed) */
  form: ExpectForm | null = null;
  /** the findings' filters (kept while the page is open) */
  private filter: FindingFilter = newFindingFilter();

  /**
   * Analyze → Design review: requirements: the saved requirements (evaluated
   * on demand, statically: nothing is sent), with an explicit editor.
   */
  open(): void {
    if (!this.host.session()) return;
    this.host.show('review', 'requirements');
    const f = this.host.doc.getElementById('dc-evaluate') as HTMLButtonElement | null;
    if (f && !f.disabled) f.focus();
    else {
      const a = this.host.doc.getElementById('dc-add');
      if (a) a.focus();
    }
  }

  renderWindow(): void {
    if (this.host.activeTask() === 'review' && this.host.session()) this.host.an().render();
  }

  /** Evaluate the saved requirements now (on a snapshot of a running simulation, when one is chosen). */
  refresh(): ExpectationRun | null {
    const s = this.host.session();
    if (!s) return null;
    const snap = this.host.snapshot();
    this.run = { model: s.model, snap, run: evaluateExpectations(s.model, snap), at: Date.now() };
    this.host.an().remember('review', 'requirements', `${s.model.expectations.length} saved requirement${s.model.expectations.length === 1 ? '' : 's'}`, this.run.run.info.context, [], s.model, this.run, this.run.at);
    this.renderWindow();
    this.host.an().revealResults();
    return this.run.run;
  }

  /** The findings of the consistency checks as Design review shows them (with their index in the issue list, for Go to), and the model's input problems. */
  private findings(): DesignView['findings'] {
    const d = this.host.mdoc() as ModelDoc;
    const base = d.errors.length + d.warnings.length;
    const asFinding = (is: Issue): Finding => ({ check: is.check || '', severity: is.severity, message: is.message, refs: is.refs || [], at: { ref: (is.refs && is.refs[0]) || is.path, field: is.path } });
    const fs = d.findings.map(asFinding);
    const { groups, singles } = groupFindings(fs);
    const index = (f: Finding): number => base + fs.indexOf(f);
    return {
      groups: groups.map((g) => ({ g, n: g.findings.map((p) => index(p.finding)) })),
      singles: singles.map((p) => ({ p, n: index(p.finding) })),
      counts: classCounts(fs),
      input: d.errors.concat(d.warnings).map((is, n) => ({ severity: is.severity, message: is.message, path: is.path, n })),
    };
  }

  private view(): DesignView {
    const s = this.host.session() as Session;
    const r = this.run;
    const findings = this.findings();
    // the findings at the place a requirement stops (its stop device and the cables and ports of that hop)
    const related = new Map<string, ShownFinding[]>();
    if (r) {
      const all = findings.singles.concat(...findings.groups.map((g) => g.g.findings.map((p, k) => ({ p, n: g.n[k] }))));
      for (const res of r.run.results) {
        if (res.verdict === 'satisfied' || !res.check || !res.check.trace) continue;
        const stopped = res.check.trace.paths.find((p) => p.end.kind === 'stopped');
        if (!stopped) continue;
        const last = stopped.hops[stopped.hops.length - 1];
        const at = new Set<string>(['device:' + last.device].concat(last.links.map((l) => 'link:' + l), last.l2.map((x) => 'device:' + x), last.egress ? [`iface:${last.device}:${last.egress}`] : [], last.ingress ? [`iface:${last.device}:${last.ingress}`] : []));
        const hit = all.filter((f) => f.p.finding.refs.some((x) => at.has(x)));
        if (hit.length) related.set(res.id, hit.slice(0, 6));
      }
    }
    const findingsMode = this.host.an().modes.review === 'findings';
    const bar = findingsMode ? this.host.barState('dcf', { kind: 'model', scope: 'Entire architecture' }, null, 'The consistency checks read the configured model (they run with every edit).') : this.host.barState('dc', r ? r.run.info.context : null, r ? r.model : null);
    if (!findingsMode && r) {
      bar.computedAt = r.at;
      const added = s.model.expectations.filter((e) => !r.run.results.some((x) => x.id === e.id)).length;
      if (added) bar.draft = `${added} requirement${added === 1 ? ' was' : 's were'} added after this evaluation: Evaluate again includes ${added === 1 ? 'it' : 'them'}.`;
    }
    const off = Array.from(s.model.checks.entries()).filter((x) => x[1] === 'off').map((x) => x[0]).sort();
    return { bar, run: r ? r.run : null, locked: this.host.editLock(), findings, coverage: { total: CHECKS.length, off }, filter: this.filter, related, sel: this.host.an().sel };
  }

  private actions(): DesignActions {
    const s = this.host.session() as Session;
    return {
      refresh: () => void this.refresh(),
      source: (src) => this.host.setSource(src),
      evaluate: () => {
        this.refresh();
        const st = this.host.doc.getElementById('dc-status');
        if (st) st.setAttribute('tabindex', '-1');
        const b = this.host.doc.getElementById('dc-evaluate');
        if (b && !this.host.an().narrow()) b.focus();
      },
      add: () => {
        this.form = newExpectForm();
        this.host.an().editor = 'requirement';
        this.host.an().render('results');
        this.host.an().revealEvidence();
        const f = this.host.doc.getElementById('dc-f-name');
        if (f) f.focus();
      },
      edit: (id) => this.edit(id),
      remove: (id) => void this.remove(id),
      trace: (id) => this.host.an().go(`Design review: ${id}`, () => this.host.traceExpectation(id)),
      goto: (n) => this.host.gotoIssue(n),
      show: (ref) => this.host.select(ref, true),
      filter: (k, v) => {
        this.filter = { ...this.filter, [k]: v };
        this.host.an().render('results');
      },
      out: (kind) => {
        const run = this.run;
        const d = this.host.mdoc();
        if (!run || !d) return;
        const outdated = this.host.outdatedSince(run.model);
        this.host.exportOut(kind, pictureBaseName(d.fileName) + '-design-checks', 'The requirements', () => designText({ title: s.model.title, version: this.host.appVersion(), outdated }, s.model, run.run), () => designCsv(s.model, run.run, outdated));
      },
    };
  }

  /** Edit a saved requirement: its editor in the right panel (nothing is saved until Save changes). */
  edit(id: string): void {
    const s = this.host.session();
    if (!s) return;
    const k = s.model.expectations.findIndex((e) => e.id === id);
    const entry = (this.host.mdoc() as ModelDoc).analysisEntries('expectations').find((x) => x.id === id);
    if (k < 0 || !entry) return;
    this.form = formOf(s.model.expectations[k], entry.index);
    this.host.an().editor = 'requirement';
    if (!(this.host.activeTask() === 'review' && this.host.an().modes.review === 'requirements')) this.host.show('review', 'requirements');
    else this.host.an().render('results');
    this.host.an().revealEvidence();
    const f = this.host.doc.getElementById('dc-f-name');
    if (f) f.focus();
  }

  private requirementsParts(): AnalyzeParts {
    const s = this.host.session() as Session;
    const v = this.view();
    const act = this.actions();
    const left = requirementsRequest(this.host.doc, s.model, v, act);
    const bottom = requirementsResults(this.host.doc, s.model, v, act);
    if (this.host.an().editor === 'requirement' && this.form) {
      const f = this.form;
      const lock = this.host.editLock();
      const entry = f.index < 0 ? undefined : (this.host.mdoc() as ModelDoc).analysisEntries('expectations').find((x) => x.index === f.index);
      const orig = entry ? s.model.expectations.find((x) => x.id === entry.id) : undefined;
      const right = editorPanel(
        this.host.doc,
        {
          title: f.index < 0 ? 'New requirement' : `Edit requirement “${orig ? orig.name : f.name}”`,
          note: 'Saved with the model as one undo step (Ctrl+Z undoes it). Results computed before are marked outdated; nothing is evaluated or started.',
          body: requirementEditorBody(this.host.doc, s.model, f, {
            input: (k, val) => {
              (f as unknown as { [key: string]: string | number })[k] = val;
              if (k === 'expect' || k === 'enforce' || k === 'method') {
                this.host.an().render('results');
                const back = this.host.doc.getElementById(k === 'enforce' ? 'dc-f-enforce-' + (val || 'unreachable') : 'dc-f-' + k);
                if (back) back.focus();
              }
            },
          }),
          locked: lock ? `${lock}. Editing is paused; nothing is ended to make it possible.` : '',
          error: f.error,
          saveLabel: f.index < 0 ? 'Add requirement' : 'Save changes',
        },
        { save: () => void this.save(), cancel: () => this.host.cancelEditor() },
      );
      return { left, bottom, right, empty: false };
    }
    const sel = this.host.an().sel;
    let ev: EvidenceView | null = null;
    if (sel.indexOf('exp:') === 0) {
      const e = s.model.expectations.find((x) => x.id === sel.slice(4));
      if (e) {
        const r = this.run ? this.run.run.results.find((x) => x.id === e.id) : undefined;
        ev = requirementEvidence(this.host.doc, s.model, e, r, v.related.get(e.id) || [], this.run ? this.host.an().contextText(this.run.run.info.context, this.run.at) : 'Not evaluated', this.host.editLock());
        if (this.run && this.host.outdatedSince(this.run.model)) ev.flags = ['Outdated: the model changed after this evaluation'];
      }
    }
    const e = this.host.an().evidence(ev, 'Select a requirement to see its evidence: its layers, the failure applied, how it is enforced, the findings where it stops.');
    return { left, bottom, ...e };
  }

  private findingsParts(): AnalyzeParts {
    const v = this.view();
    const act = this.actions();
    const left = findingsRequest(this.host.doc, v, act);
    const bottom = findingsResults(this.host.doc, v);
    const sel = this.host.an().sel;
    const ev = sel.indexOf('finding:') === 0 ? findingEvidence(this.host.doc, v, Number(sel.slice(8)), 'Configured model · checked with the model as it is now') : null;
    const e = this.host.an().evidence(ev, 'Select a finding to see its possible consequence, its evidence and the next step.');
    return { left, bottom, ...e };
  }

  /** Save the requirement editor: a new requirement, or the changed one (one undo step); it says what is missing. Nothing is evaluated. */
  private save(): boolean {
    const f = this.form;
    const d = this.host.mdoc();
    const s = this.host.session();
    if (!f || !d || !s) return false;
    const need = !f.name.trim() ? 'Give the requirement a name.' : !f.from.trim() ? 'Give its source: a device, an interface, an address or an application.' : (f.expect === 'available' || f.expect === 'blocked') && !f.to.trim() && f.from.indexOf('/') < 0 ? 'Give its destination: a device, an address, an application or a service.' : f.expect === 'blocked' && f.enforce === 'boundary' && !f.boundary.trim() ? 'Give the boundary: the device that must deny it.' : f.expect === 'timing' && !f.method ? 'Choose the timing method it accepts: PTP, NTP, or either.' : '';
    if (need) {
      f.error = need;
      this.host.an().render('results');
      const bad = this.host.doc.getElementById(!f.name.trim() ? 'dc-f-name' : !f.from.trim() ? 'dc-f-from' : /boundary/.test(need) ? 'dc-f-boundary' : /timing method/.test(need) ? 'dc-f-method' : 'dc-f-to');
      if (bad) bad.focus();
      return false;
    }
    // (an enforcement goes with a blocked requirement only, a boundary with enforce: boundary)
    const blocked = f.expect === 'blocked';
    const fields = { name: f.name, expect: f.expect, from: f.from, to: f.to, service: f.service, vrf: f.vrf, family: f.family, enforce: blocked ? f.enforce : '', boundary: blocked && f.enforce === 'boundary' ? f.boundary : '', method: f.expect === 'timing' ? f.method : '', failure: f.failure.split(/[\s,]+/).filter((x) => x), description: f.description };
    let k: number;
    try {
      if (f.index < 0) k = d.addExpectation(fields);
      else {
        d.updateExpectation(f.index, fields);
        k = f.index;
      }
    } catch (e) {
      this.host.refusedEdit(e);
      return false;
    }
    this.form = null;
    this.host.an().editor = null;
    this.host.afterEdit(f.index < 0 ? 'The requirement was added: Evaluate checks it.' : 'The requirement was changed: Evaluate checks it again.');
    // (nothing is evaluated: an evaluation on screen is now outdated; the requirement saved is selected)
    const entry = (this.host.mdoc() as ModelDoc).analysisEntries('expectations').find((x) => x.index === k);
    if (entry) this.host.an().sels.set('review:requirements', 'exp:' + entry.id);
    this.renderWindow();
    const b = this.host.doc.getElementById('dc-evaluate') || this.host.doc.getElementById('dc-add');
    if (b) b.focus();
    return true;
  }


  /** Delete an expectation after a confirmation. */
  private async remove(id: string): Promise<void> {
    const d = this.host.mdoc();
    if (!d) return;
    const entry = d.analysisEntries('expectations').find((x) => x.id === id);
    if (!entry) return;
    const a = await this.host.dialog({ help: 'expectations', title: `Delete the requirement “${id}”?`, body: ['The requirement is removed from the model. You can undo this with Ctrl+Z.'], buttons: [{ label: 'Cancel', value: 'cancel' }, { label: 'Delete', value: 'go', kind: 'danger' }] });
    if (a !== 'go') return;
    try {
      d.removeExpectation(entry.index);
    } catch (e) {
      this.host.refusedEdit(e);
      return;
    }
    this.host.an().sels.delete('review:requirements');
    this.host.afterEdit('The requirement was deleted.');
    this.renderWindow();
    const b = this.host.doc.getElementById('dc-add');
    if (b) b.focus();
  }

  /** Its panels in the mode in front: requirements or findings. */
  parts(): AnalyzeParts {
    return this.host.an().modes.review === 'requirements' ? this.requirementsParts() : this.findingsParts();
  }

  result(): unknown {
    return this.host.an().modes.review === 'requirements' ? this.run : null;
  }

  /** Its actions of the evidence's Inspect next: edit a requirement, go to a model problem. */
  next(id: string, r: string): boolean {
    switch (id) {
      case 'edit':
        this.edit(r);
        break;
      case 'goto-field':
        this.host.gotoIssue(Number(r));
        break;
      default:
        return false;
    }
    return true;
  }

  reopen(h: HistoryEntry): void {
    this.run = h.data as DcRun;
  }

  recordBody(h: HistoryEntry, outdated: boolean): string {
    const s = this.host.session() as Session;
    return designText({ title: s.model.title, version: this.host.appVersion(), outdated }, h.model, (h.data as DcRun).run);
  }

  /** The Overview's facts of the evaluated requirements (null: not evaluated). */
  evaluated(): OverviewFacts['evaluated'] {
    return this.run ? { counts: this.run.run.results.reduce((c: { [v: string]: number }, r) => ((c[r.verdict] = (c[r.verdict] || 0) + 1), c), {}), outdated: this.host.outdatedSince(this.run.model), context: contextText(this.run.run.info.context) } : null;
  }

  /** Another model: its evaluation and the editor's form go (the findings' filters stay). */
  forNewModel(): void {
    this.run = null;
    this.form = null;
  }
}
