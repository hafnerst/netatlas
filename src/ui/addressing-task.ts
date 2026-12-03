/**
 * Analyze → Addressing (extracted from App): the networks of every VRF with
 * their members, gateways, use and unallocated space, and the conflicts,
 * reuse, overlaps and addresses outside the declared networks; its filter,
 * sort and open member lists, its CSV. It never changes the model.
 */
import { AddressingOverview, addressingOverview } from '../analysis/addressing';
import { AnalysisContext, contextText } from '../analysis/result';
import type { AnalysisSnapshot } from '../analysis/snapshot';
import type { Session } from '../diagram/session';
import type { Model } from '../model/types';
import { AddrSort, AddrViewState, addressingCsv, addressingRequest, addressingResults, allocText, issueDetail, networkDetail, newAddrViewState } from './addressing';
import type { AnalyzeParts } from './analyze-controller';
import type { AnalyzeTaskModule, TaskHost } from './analyze-task';
import { contextBar } from './analysis-ui';
import { el } from './dom';
import type { EvidenceView } from './evidence';
import { downloadText, pictureBaseName } from './files';
import type { HistoryEntry } from './overview';

/** the overview on screen, and the model and snapshot it was computed on (computed again by Refresh) */
export interface AddrRun {
  model: Model;
  snap: AnalysisSnapshot | null;
  ov: AddressingOverview;
  context: AnalysisContext;
  at: number;
}

export class AddressingTask implements AnalyzeTaskModule {
  constructor(private host: TaskHost) {}

  /** what Addressing shows (filter, sort, issue filter, open member lists): kept while the page is open, never saved */
  state: AddrViewState = newAddrViewState();

  /** Is Addressing in front? */
  get isOpen(): boolean {
    return this.host.activeTask() === 'addressing';
  }

  /**
   * Analyze → Addressing (I): the networks of every VRF with their members,
   * gateways, use and unallocated space, and the conflicts, reuse, overlaps
   * and addresses outside the declared networks. Computed the first time it
   * is opened for a model (an edit marks it outdated; Refresh computes it
   * again). Filter, sort and the open member lists are kept. It never
   * changes the model.
   */
  open(): void {
    if (!this.host.session()) return;
    if (!this.run) this.compute();
    this.host.show('addressing');
    const f = this.host.doc.getElementById('addr-filter');
    if (f) f.focus();
  }

  run: AddrRun | null = null;

  private compute(): void {
    const s = this.host.session() as Session;
    const snap = this.host.snapshot();
    this.run = { model: s.model, snap, ov: addressingOverview(s.model, snap), context: snap ? { kind: 'snapshot', at: snap.at, scope: 'Entire architecture' } : { kind: 'model', scope: 'Entire architecture' }, at: Date.now() };
    this.host.an().remember('addressing', '', 'The networks of every VRF and their issues', this.run.context, [], s.model, this.run, this.run.at);
  }

  /** Refresh: the overview computed again (on a snapshot taken now, when one is chosen). */
  refresh(): void {
    if (!this.host.session()) return;
    this.compute();
    this.renderWindow();
    const f = this.host.doc.getElementById('addr-filter');
    if (f && this.host.doc.activeElement && this.host.doc.activeElement.hasAttribute('data-an-refresh')) f.focus();
  }

  private renderWindow(): void {
    if (this.host.activeTask() === 'addressing' && this.host.session()) this.host.an().render();
  }

  parts(): AnalyzeParts {
    const doc = this.host.doc;
    if (!this.run) this.compute();
    const run = this.run as AddrRun;
    const ov = run.ov;
    const st = this.state;
    const bar = this.host.barState('addr', run.context, run.model);
    bar.computedAt = run.at;
    const src = this.host.snapshot() ? 'snapshot' : 'model';
    if (src !== run.context.kind) bar.draft = `The next computation reads the ${src === 'snapshot' ? 'simulation snapshot' : 'configured model'}: Refresh answers on it; the result shown was computed on the ${run.context.kind === 'snapshot' ? 'snapshot' : 'configured model'}.`;
    const ctxAct = { refresh: () => this.refresh(), source: (s2: 'model' | 'snapshot') => this.host.setSource(s2) };
    const req = addressingRequest(doc, ov, st, {
      issue: (k) => {
        st.issue = k;
        this.host.an().render();
        const b = this.host.doc.querySelector(`[data-addr-issue="${k}"]`) as HTMLElement | null;
        if (b) b.focus();
      },
    });
    req.addEventListener('input', (e) => {
      const t = e.target as HTMLInputElement;
      if (!t.hasAttribute('data-addr-filter')) return;
      st.filter = t.value;
      this.host.an().render('results');
    });
    const left = el(doc, 'div', { class: 'addr-window' }, [contextBar(doc, bar, ctxAct), req]);
    const bottom = addressingResults(doc, ov, st, this.host.an().sel);
    bottom.addEventListener('click', (e) => {
      const t = e.target as Element;
      const go = t.closest('[data-addr-goto]');
      if (go) {
        this.host.select(go.getAttribute('data-addr-goto'), true);
        return;
      }
      const sort = t.closest('[data-addr-sort]');
      if (sort) {
        const k = sort.getAttribute('data-addr-sort') as AddrSort;
        st.desc = st.sort === k ? !st.desc : false;
        st.sort = k;
        this.host.an().render('results');
        const again = this.host.doc.querySelector(`[data-addr-sort="${k}"]`) as HTMLElement | null;
        if (again) again.focus();
        return;
      }
      const tog = t.closest('[data-addr-toggle]');
      if (tog) {
        const key = tog.getAttribute('data-addr-toggle') as string;
        const open = !st.open.has(key);
        if (open) st.open.add(key);
        else st.open.delete(key);
        tog.setAttribute('aria-expanded', open ? 'true' : 'false');
        tog.setAttribute('title', open ? 'Hide the members' : 'Show the members');
        tog.textContent = tog.textContent!.replace(/^[▸▾]/, open ? '▾' : '▸');
        const row = this.host.doc.getElementById(tog.getAttribute('aria-controls') as string);
        if (row) row.hidden = !open;
        const all = this.host.doc.querySelector('[data-addr-all]') as HTMLElement;
        all.setAttribute('data-addr-all', st.open.size ? 'close' : 'open');
        all.textContent = st.open.size ? 'Collapse all members' : 'Expand all members';
        return;
      }
      const all = t.closest('[data-addr-all]');
      if (all) {
        if (all.getAttribute('data-addr-all') === 'open') for (const g of ov.vrfs) for (const n of g.networks) st.open.add(g.vrf + '|' + n.id);
        else st.open.clear();
        this.host.an().render('results');
        (this.host.doc.querySelector('[data-addr-all]') as HTMLElement).focus();
        return;
      }
      const csvBtn = t.closest('[data-addr-csv]');
      if (csvBtn) {
        if (csvBtn.getAttribute('data-addr-csv') === 'save') this.saveCsv();
        else void this.host.copyText(addressingCsv(ov, this.contextLine()), 'The network table was copied as CSV.');
      }
    });
    // the selected network's or issue's details: on the right
    const sel = this.host.an().sel;
    const ctx = this.host.an().contextText(run.context, run.at);
    let v: EvidenceView | null = null;
    if (sel.indexOf('net:') === 0) {
      const i = sel.indexOf('|');
      const vrf = sel.slice(4, i);
      const g = ov.vrfs.find((x) => x.vrf === vrf);
      const n = g ? g.networks.find((x) => x.id === sel.slice(i + 1)) : undefined;
      if (n) v = { kind: 'Network', title: `${n.label} — ${n.text}`, context: `${ctx} · ${vrf === '' ? 'default table' : 'VRF ' + vrf}`, explanation: [el(doc, 'p', { class: 'small' }, [`${n.members.length + n.dhcp.length + n.auto.length} member${n.members.length + n.dhcp.length + n.auto.length === 1 ? '' : 's'}; ${allocText(n)}. Unallocated in the model is not a claim that an address is free in the real network.`])], evidence: [networkDetail(doc, n)], objects: [{ ref: 'network:' + n.id, label: n.label }].concat(n.members.map((m) => ({ ref: 'device:' + m.device, label: m.device }))), next: [] };
    } else if (sel.indexOf('issue:') === 0) {
      const d = issueDetail(doc, ov, sel);
      if (d) v = { kind: d.kind, title: d.title, context: ctx, explanation: d.explanation, evidence: d.evidence, objects: d.refs.map((r) => ({ ref: r, label: r.replace(/^[a-z]+:/, '') })), next: [] };
    }
    const e = this.host.an().evidence(v, 'Select a network (its row) or an issue to see its members, pools and reservations, allocation, unallocated ranges or its evidence.');
    return { left, bottom, ...e };
  }

  /** Save the network table as "<model>-addressing.csv", downloaded like an exported picture (Addressing's Save CSV). */
  saveCsv(): boolean {
    const s = this.host.session();
    const d = this.host.mdoc();
    if (!s || !d) return false;
    const name = `${pictureBaseName(d.fileName)}-addressing.csv`;
    if (!this.run) this.compute();
    downloadText(this.host.doc, addressingCsv((this.run as AddrRun).ov, this.contextLine()), name, 'text/csv');
    this.host.toast(`Exported “${name}”.`);
    return true;
  }

  /** The context of the overview on screen in words, for its CSV (and that it is outdated). */
  private contextLine(): string {
    const r = this.run;
    if (!r) return 'Configured model · Entire architecture';
    return contextText(r.context) + (this.host.outdatedSince(r.model) ? ' (outdated)' : '') + (this.host.appVersion() ? ' · NetAtlas ' + this.host.appVersion() : '');
  }

  result(): unknown {
    return this.run;
  }

  reopen(h: HistoryEntry): void {
    this.run = h.data as AddrRun;
  }

  recordBody(h: HistoryEntry): string {
    return addressingCsv((h.data as AddrRun).ov, contextText(h.context));
  }

  /** Another model: its result and the open member lists go (filter and sort stay). */
  forNewModel(): void {
    this.run = null;
    this.state.open.clear();
  }
}
