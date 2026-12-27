/**
 * The Addressing part of the one Analyze view (extracted from App): the
 * networks of every VRF with their hosts, gateways, use and unallocated
 * space, and the conflicts, reuse, overlaps and addresses outside the
 * declared networks; its filter, sort and open host lists, its CSV. A
 * network's row is collapsed until it is opened. It never changes the model.
 */
import { AddressingOverview, addressingOverview } from '../analysis/addressing';
import { AnalysisContext, contextText } from '../analysis/result';
import type { AnalysisSnapshot } from '../analysis/snapshot';
import type { Session } from '../diagram/session';
import type { Model } from '../model/types';
import { AddrSort, AddrViewState, addressingCsv, addressingRequest, addressingResults, newAddrViewState } from './addressing';
import type { TaskHost } from './analyze-task';
import { el } from './dom';
import { downloadText, pictureBaseName } from './files';
import { plural } from './plural';

/** the overview on screen, and the model and snapshot it was computed on (computed again when either changed) */
export interface AddrRun {
  model: Model;
  snap: AnalysisSnapshot | null;
  ov: AddressingOverview;
  context: AnalysisContext;
  at: number;
}

export class AddressingPart {
  constructor(private host: TaskHost) {}

  /** what Addressing shows (filter, sort, issue filter, open host lists): kept while the page is open, never saved */
  state: AddrViewState = newAddrViewState();

  run: AddrRun | null = null;

  private compute(): AddrRun {
    const s = this.host.session() as Session;
    const snap = this.host.snapshot();
    this.run = { model: s.model, snap, ov: addressingOverview(s.model, snap), context: snap ? { kind: 'snapshot', at: snap.at, scope: 'Entire architecture' } : { kind: 'model', scope: 'Entire architecture' }, at: Date.now() };
    return this.run;
  }

  /** The overview of the model (and snapshot) on screen: computed the first time, and again when either changed. */
  current(): AddrRun {
    const s = this.host.session() as Session;
    const r = this.run;
    return r && r.model === s.model && r.snap === this.host.snapshot() ? r : this.compute();
  }

  /** The part: its summary and filter, the exports, then the tables (a network opens in place). */
  build(): HTMLElement {
    const doc = this.host.doc;
    const run = this.current();
    const ov = run.ov;
    const st = this.state;
    const nets = ov.vrfs.reduce((n, g) => n + g.networks.length, 0);
    const issues = [[ov.duplicates.length, 'conflict'], [ov.overlaps.length, 'overlap'], [ov.orphans.length, 'address'] ].filter(([n]) => (n as number) > 0) as Array<[number, string]>;
    const fold = el(doc, 'button', { type: 'button', class: 'mini addr-fold', id: 'an-addr-fold', 'aria-expanded': st.folded ? 'false' : 'true', 'aria-controls': 'an-addressing', 'aria-labelledby': 'an-addr-h', title: st.folded ? 'Show the networks' : 'Fold Addressing' }, [st.folded ? '▸' : '▾']);
    fold.addEventListener('click', () => this.fold(!st.folded));
    const head = el(doc, 'div', { class: 'addr-head' }, [
      fold,
      el(doc, 'h3', { class: 'an-dock-title', id: 'an-addr-h' }, ['Addressing']),
      el(doc, 'span', { class: 'muted small' }, [run.context.kind === 'snapshot' ? 'Reads a snapshot of the simulation.' : 'Reads the configured model.']),
      el(doc, 'span', { class: 'small addr-counts', id: 'an-addr-counts' }, [`${plural(nets, 'network')} · ${issues.length ? issues.map(([n, w]) => (w === 'address' ? `${n} outside declared networks` : plural(n, w))).join(' · ') : 'no issues'}`]),
    ]);
    const req = addressingRequest(doc, ov, st, {
      issue: (k) => {
        st.issue = k;
        this.redraw();
        const b = this.host.doc.querySelector(`[data-addr-issue="${k}"]`) as HTMLElement | null;
        if (b) b.focus();
      },
    });
    req.addEventListener('input', (e) => {
      const t = e.target as HTMLInputElement;
      if (!t.hasAttribute('data-addr-filter')) return;
      st.filter = t.value;
      this.redrawTables();
    });
    const results = addressingResults(doc, ov, st);
    const wrap = el(doc, 'div', { class: 'addr-window' + (st.folded ? ' is-folded' : ''), id: 'an-addressing' }, [head, req, results]);
    this.wire(results, ov);
    return wrap;
  }

  /** Fold it to its title and counts, or open it (the keyboard stays on the button). */
  fold(folded: boolean): void {
    if (this.state.folded === folded) return;
    this.state.folded = folded;
    const had = this.host.doc.activeElement === this.host.doc.getElementById('an-addr-fold');
    this.redraw();
    const b = this.host.doc.getElementById('an-addr-fold');
    if (had && b) b.focus();
  }

  private redraw(): void {
    const old = this.host.doc.getElementById('an-addressing');
    if (old && this.host.session()) old.replaceWith(this.build());
  }

  /** Only the tables and their status line again (the filter's typing keeps its caret). */
  private redrawTables(): void {
    const doc = this.host.doc;
    const old = doc.querySelector('#an-addressing .addr-results');
    if (!old || !this.host.session()) return;
    const results = addressingResults(doc, this.current().ov, this.state);
    this.wire(results, this.current().ov);
    old.replaceWith(results);
  }

  /** Open or close one network's hosts (its row's state, its chevron and its title follow). */
  private toggle(row: Element): void {
    const st = this.state;
    const key = row.getAttribute('data-addr-toggle') as string;
    const open = !st.open.has(key);
    if (open) st.open.add(key);
    else st.open.delete(key);
    row.setAttribute('aria-expanded', open ? 'true' : 'false');
    row.setAttribute('title', open ? 'Hide the hosts' : 'Show the hosts');
    const chev = row.querySelector('.addr-chev');
    if (chev) chev.textContent = open ? '▾' : '▸';
    const more = this.host.doc.getElementById(row.getAttribute('aria-controls') as string);
    if (more) more.hidden = !open;
    const all = this.host.doc.querySelector('[data-addr-all]');
    if (all) {
      all.setAttribute('data-addr-all', st.open.size ? 'close' : 'open');
      all.textContent = st.open.size ? 'Collapse all networks' : 'Expand all networks';
    }
  }

  private wire(results: HTMLElement, ov: AddressingOverview): void {
    const st = this.state;
    results.addEventListener('keydown', (e) => {
      const k = e as KeyboardEvent;
      const t = k.target as Element;
      // (the row itself: Enter and Space open and close it; a button or link inside it keeps its own keys)
      if ((k.key !== 'Enter' && k.key !== ' ') || !t.hasAttribute('data-addr-toggle')) return;
      k.preventDefault();
      this.toggle(t);
    });
    results.addEventListener('click', (e) => {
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
        this.redrawTables();
        const again = this.host.doc.querySelector(`[data-addr-sort="${k}"]`) as HTMLElement | null;
        if (again) again.focus();
        return;
      }
      const all = t.closest('[data-addr-all]');
      if (all) {
        if (all.getAttribute('data-addr-all') === 'open') for (const g of ov.vrfs) for (const n of g.networks) st.open.add(g.vrf + '|' + n.id);
        else st.open.clear();
        this.redrawTables();
        const b = this.host.doc.querySelector('[data-addr-all]') as HTMLElement | null;
        if (b) b.focus();
        return;
      }
      const csvBtn = t.closest('[data-addr-csv]');
      if (csvBtn) {
        if (csvBtn.getAttribute('data-addr-csv') === 'save') this.saveCsv();
        else void this.host.copyText(addressingCsv(ov, this.contextLine()), 'The network table was copied as CSV.');
        return;
      }
      // (the whole row opens and closes it: a click on the row, not on a link or a button inside it)
      const row = t.closest('[data-addr-toggle]');
      if (row && !t.closest('summary, button, a')) this.toggle(row);
    });
  }

  /** Save the network table as "<model>-addressing.csv", downloaded like an exported picture (Save CSV). */
  saveCsv(): boolean {
    const s = this.host.session();
    const d = this.host.mdoc();
    if (!s || !d) return false;
    const name = `${pictureBaseName(d.fileName)}-addressing.csv`;
    downloadText(this.host.doc, addressingCsv(this.current().ov, this.contextLine()), name, 'text/csv');
    this.host.toast(`Exported “${name}”.`);
    return true;
  }

  /** The context of the overview on screen in words, for its CSV. */
  private contextLine(): string {
    const r = this.current();
    return contextText(r.context) + (this.host.appVersion() ? ' · NetAtlas ' + this.host.appVersion() : '');
  }

  /** Another model: its result and the open host lists go (filter and sort stay). */
  forNewModel(): void {
    this.run = null;
    this.state.open.clear();
  }
}
