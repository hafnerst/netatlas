/**
 * The ruleset editor: a full-window dialog over one device's ordered ruleset (the communication matrix or the NAT rules).
 * It works on a DRAFT (model/grid-draft.ts) and writes nothing until Apply, which hands the final rows to the host as ONE
 * model change (one undo step, one label); Cancel, Esc and × only drop the draft, so the YAML is untouched. While the dialog is
 * open its own Undo/Redo (Ctrl+Z/Y, the buttons) act on the draft and never reach the model's.
 *
 * Search, column filters and sorting make a VIEW over the rows: the authored order is never changed by them, and Move is
 * off while the view is sorted. Delete, Move to… and Bulk edit… name their scope (selected, filtered, all) with the row count
 * and show what they will do before they do it. Panels (Columns, Legend, Filters, Review, the scope panels, "Edit row…") open
 * inside the dialog, one at a time: `showDialog` has a single <dialog>, so nothing here opens a second one.
 * Model text reaches the page only as text nodes.
 */
import { GridColumn, RulesetSpec } from '../model/grid-columns';
import { BulkOp, Draft, GridRow, Scope, ViewQuery, cellOf, planBulk, scopeIds, viewOf } from '../model/grid-draft';
import { parseClipboard, planPaste, toClipboard } from '../model/grid-paste';
import type { HostDraft } from '../model/host-draft';
import { HostIndex, HostMark, HostRowList, RuleHost, HostCellChange, hostAddressCell, hostFromCell, hostIndex, hostMark, hostProblems, pairedAddressColumn } from '../model/host-list';
import { HostEnv, HostList, HostPlan, AddrUse, Proposal, applyChanges, hostUsage, planAddress, planMatches, planRename, proposeMatches } from '../model/rule-hosts';
import { planBetween } from '../model/rule-plan';
import { ImportedTable } from '../model/ruleset-sheets';
import { planRulesetImport } from '../model/ruleset-import-plan';
import { renderReview } from './ruleset-review';
import { ICMP_TYPES, IPV6_HEADERS, IPV6_ROUTING_TYPES, icmpCodesOf, icmpNumber } from '../model/icmp-types';
import { LEGEND_EXAMPLES, RulesetDeviceCtx, RulesetKind, RulesetRow, applies, asciiUpper, parseEnum, P_TYPES } from '../model/ruleset';
import { valueHelp } from '../model/ruleset-values';
import { asRulesetRow } from '../model/grid-columns';
import { DialogOpts, closeDialogWith } from './dialogs';
import { el, icon } from './dom';
import { renderPlan } from './plan-view';
import { GridCommand, GridHost, RulesetGrid } from './ruleset-grid';
import { Suggestion } from './suggest';

export interface RulesetEditorHost {
  doc: Document;
  spec: RulesetSpec;
  device: string;
  /** the feature's state as the model states it: "enabled", "disabled (rules kept)", "not stated" */
  stateText: string;
  rows: GridRow[];
  /** a row to open on: it is the active cell and selected (a link from the path trace or a diagnosis to the deciding row) */
  focusId?: string;
  /** the ids of the model's other rulesets (ids are unique per model) */
  elsewhere: string[];
  ctx: RulesetDeviceCtx | null;
  /** the reason the model can't be edited now ('' when it can: a simulation or a view-only link) */
  readOnly: string;
  /** the model's version when the editor opened, and now: Apply refuses when they differ */
  version: number;
  currentVersion(): number;
  suggest(col: GridColumn, filter: string): Suggestion[];
  /**
   * The device's other ruleset (the NAT rules beside the matrix, or the reverse), when it has rows: the hosts view shows the
   * hosts of both and changes both in one step. Apply writes both lists in one model change.
   */
  other?: { spec: RulesetSpec; rows: GridRow[] };
  /** what the model says about a host name and an address (the hosts view) */
  hosts?: HostEnv;
  /**
   * The model's host list (D2): the marks on host cells, picking a host fills its address, and the Edit hosts panel. The list is
   * the model's, so a change to it writes into the model at once (one undo step each) and the editor opens again over the new
   * rows: the panel needs a draft with no edits.
   */
  hostList?: {
    hosts(): RuleHost[];
    /** every other ruleset's rows (not this one's): the draft's stand in for them */
    otherLists(): HostRowList[];
    isReference(label: string): boolean;
    ruleCount(name: string): number;
    problem(at: number, next: RuleHost): string | null;
    preview(name: string, next: RuleHost): HostCellChange[];
    add(h: RuleHost): boolean;
    /** change or delete (`next` null) a host; the rules changed, or null when refused */
    set(name: string, next: RuleHost | null, updateRules: boolean): number | null;
    suggestions(): Array<{ name: string; ip: string; device: string; iface: string }>;
    /** the model's networks with a prefix, offered as hosts too (optional) */
    networks?(): Array<{ name: string; cidr: string }>;
    /** add several hosts as ONE undo step; the number added (optional: without it each is its own step) */
    addMany?(hs: RuleHost[]): number;
  };
  /**
   * The host list as a part of the draft (model/host-draft.ts): the editor calls it once with its rows' draft, uses the
   * result's `undo` / `redo` / `editCount` instead of the rows' own, and writes with `applyAll`. It takes the place of
   * `hostList`, `hosts` and `other`.
   */
  hostDraft?(rules: Draft): HostDraft;
  /** Write the rows, the host list and other devices' renames as ONE undo step; why not, or null when written. */
  applyAll?(rows: GridRow[], hosts: HostDraft, label: string): string | null;
  /** open on this panel (after a host-list change reloaded the editor) */
  startSheet?: 'hostlist';
  /** a line to show when it opens (what the host-list change that reloaded it did) */
  startMessage?: string;
  /**
   * Export… / Import… of the toolbar (the rule exchange: CSV, XLSX, XLSM). `panel` returns the element the editor shows in its
   * sheet area (one panel at a time, Esc closes it): it owns its own steps and calls `close('done', message)` when finished (the
   * panel closes, the message is announced) or `close('reload', message)` after writing rows into the model: the editor then closes
   * and the host opens it again over the new rows. Import… is offered only when the editor is not read only and the draft has no edits.
   */
  exchange?: { panel(which: 'export' | 'import', selectedIds: string[], close: (result: 'reload' | 'done', message?: string) => void, review?: (table: ImportedTable, notes: string[]) => void): HTMLElement };
  /** write the rows as one model change; `label` is the undo step's name. `other`: the other ruleset's rows, when the hosts view changed it */
  apply(rows: GridRow[], label: string, other?: GridRow[]): void;
  dialog(opts: DialogOpts): Promise<string>;
}

/** the panels; Legend, Edit hosts and the rows-only hosts view take the editor's body (`PAGE_SHEETS`), the others dock at its right */
type Sheet = 'hostlist' | 'bulk' | 'delete' | 'move' | 'columns' | 'legend' | 'filters' | 'review' | 'confirm' | 'detail' | 'paste' | 'hosts' | 'exchange';

/** 4312 as "4,312" (the count under the search). */
const thousands = (n: number): string => String(n).replace(/\B(?=(\d{3})+(?!\d))/g, ',');

const plural = (n: number, one: string, many = one + 's'): string => `${n} ${n === 1 ? one : many}`;

/** Panels that are a task of their own (nothing in them acts on the rows shown): they take the editor's body instead of the grid. */
const PAGE_SHEETS: ReadonlySet<string> = new Set(['hostlist', 'hosts', 'legend']);

/** The toolbar button that opens each panel (its aria-expanded follows the panel). */
const SHEET_BUTTON: { [s: string]: string } = { filters: 'filters', columns: 'columns', hostlist: 'hosts', hosts: 'hosts', review: 'review', bulk: 'bulk', move: 'move', delete: 'delete' };

/** The columns whose use depends on the row's protocol or NAT type (`applies` in model/ruleset.ts): the only ones worth asking about. */
const APPLICABILITY = new Set(['p-option-type', 'p-option-code', 's-port', 'd-port', 'nat-port', 'translation-port']);

const HIDDEN_KEY = 'netatlas.rs.hidden.';

/** The columns this browser remembers as hidden for a kind of ruleset (none when nothing is remembered or storage is off). */
function savedHidden(kind: string, columns: readonly GridColumn[]): string[] {
  try {
    const raw = typeof localStorage === 'undefined' ? null : localStorage.getItem(HIDDEN_KEY + kind);
    const v = raw ? JSON.parse(raw) : null;
    const known = new Set(columns.filter((c) => c.kind !== 'id').map((c) => c.id));
    return Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string' && known.has(x)) : [];
  } catch {
    return [];
  }
}

function saveHidden(kind: string, hidden: ReadonlySet<string>): void {
  try {
    if (typeof localStorage !== 'undefined') localStorage.setItem(HIDDEN_KEY + kind, JSON.stringify(Array.from(hidden)));
  } catch {
    /* storage is off: the choice lasts until the editor closes */
  }
}

class RulesetEditor {
  readonly draft: Draft;
  /** the other ruleset's draft: only the hosts view changes it, in the same steps as `draft` */
  private readonly twin: Draft | null;
  private readonly twinErrors: number;
  readonly root: HTMLElement;
  private grid!: RulesetGrid;
  private view: number[] = [];
  private query: ViewQuery = { search: '', filters: [], sort: null, onlyProblems: false };
  private selected = new Set<string>();
  private hidden = new Set<string>();
  private sheet: Sheet | null = null;
  private sheetBox: HTMLElement;
  private status: HTMLElement;
  private counts: HTMLElement;
  private live: HTMLElement;
  private banner: HTMLElement;
  private footer: HTMLElement;
  /** the grid and the open panel side by side (or the panel alone: a page panel, a small window, the import review) */
  private body: HTMLElement;
  /** the active row's problem in words, with Next problem (R2-7): the keyboard user's view of what the cell's tooltip says */
  private problemBar: HTMLElement;
  private problemText: HTMLElement;
  /** the control that opened the panel: Close and Esc give it the focus back */
  private opener: HTMLElement | null = null;
  private buttons = new Map<string, HTMLButtonElement>();
  private hostIxCache: HostIndex | null = null;
  private moreMenu!: HTMLElement;
  private moreButton!: HTMLButtonElement;
  private selbar!: HTMLElement;
  private selCount!: HTMLElement;
  private lastLive = '';
  private pending: { rows: string[][]; plan: ReturnType<typeof planPaste> } | null = null;
  private message = '';

  constructor(private readonly h: RulesetEditorHost) {
    // the host marks follow the DRAFT: the index is built from the draft's rows (and the other rulesets'), not the model's
    const ctx = h.ctx && h.hostList ? { ...h.ctx, hostProblems: (kind: RulesetKind, row: RulesetRow) => hostProblems(kind, row, this.hostIx()) } : h.ctx;
    this.draft = new Draft(h.spec, h.rows, h.elsewhere, ctx);
    this.twin = h.other ? new Draft(h.other.spec, h.other.rows, h.elsewhere, ctx) : null;
    this.twinErrors = this.twin ? this.twin.problemCounts().errors : 0;
    // every column is shown unless the person hid some on this browser (DECISIONS-RS-UX D5)
    for (const id of savedHidden(h.spec.kind, h.spec.columns)) this.hidden.add(id);
    const d = h.doc;
    this.status = el(d, 'div', { class: 'rs-status' });
    this.counts = el(d, 'div', { class: 'rs-counts' });
    this.live = el(d, 'div', { class: 'sr-only', role: 'status', 'aria-live': 'polite' });
    this.banner = el(d, 'div', { class: 'rs-banner', role: 'note' });
    this.sheetBox = el(d, 'section', { class: 'rs-sheet', id: 'rs-sheet', 'aria-labelledby': 'rs-sheet-title', hidden: '' });
    this.footer = el(d, 'div', { class: 'rs-footer' });
    this.body = el(d, 'div', { class: 'rs-body' });
    this.problemText = el(d, 'span', { class: 'rs-problem-text' });
    this.problemBar = el(d, 'div', { class: 'rs-problem', hidden: '' }, [icon(d, 'error'), this.problemText]);
    this.root = el(d, 'div', { class: 'rs-editor-root' });
    this.build();
  }

  // ------------------------------------------------------------ pieces

  /** A button of the editor's toolbar or footer: the app's button size (R2-4), not the small `.mini` of the panels and the grid. */
  private btn(label: string, id: string, act: () => void, kind = '', title = ''): HTMLButtonElement {
    const b = el(this.h.doc, 'button', { type: 'button', class: ('btn-std rs-btn ' + kind).trim(), 'data-rs': id, title: title || null }, [label]) as HTMLButtonElement;
    b.addEventListener('click', act);
    this.buttons.set(id, b);
    return b;
  }

  // ------------------------------------------------------------ the host list (D2, D4)

  /** The index the marks read: the list, and how the rules (this draft's and the other rulesets') spell each host. */
  private hostIx(): HostIndex {
    const hl = this.h.hostList;
    if (this.hostIxCache) return this.hostIxCache;
    const kinds = (d: Draft): HostRowList => ({ kind: d.spec.kind, rows: d.rows.map((r) => asRulesetRow(r.id, r.cells)) });
    const lists = (hl ? hl.otherLists() : []).concat([kinds(this.draft)]).concat(this.twin ? [kinds(this.twin)] : []);
    this.hostIxCache = hostIndex(hl ? hl.hosts() : [], lists, hl ? (t) => hl.isReference(t) : undefined);
    return this.hostIxCache;
  }

  private markFull(row: GridRow, col: string): HostMark | null {
    if (!this.h.hostList || (col !== 's-host' && col !== 'd-host')) return null;
    return hostMark(this.h.spec.kind, asRulesetRow(row.id, row.cells), col, this.hostIx());
  }

  private markOf(row: GridRow, col: string): { kind: 'listed' | 'warn' | 'plain'; fix?: string } | null {
    const m = this.markFull(row, col);
    if (!m) return null;
    if (m.kind === 'listed') return { kind: 'listed' };
    if (m.kind === 'plain') return { kind: 'plain' };
    return { kind: 'warn', fix: m.fix ? `${m.message || 'Fix'}: set ${m.fix.column} to ${m.fix.value}` : undefined };
  }

  private fixMark(id: string, col: string): void {
    const row = this.draft.rows.find((r) => r.id === id);
    const m = row ? this.markFull(row, col) : null;
    if (!row || !m || !m.fix) return;
    if (this.h.readOnly) return this.say(this.h.readOnly);
    this.draft.setCell(id, m.fix.column, m.fix.value);
    this.update();
    this.say(`${m.fix.column} of ${id} set to ${m.fix.value}`);
  }

  /** A host from the list was written in a host cell: its address goes into the empty address cell beside it. */
  private fillAddress(id: string, col: string): void {
    const hl = this.h.hostList;
    const row = this.draft.rows.find((r) => r.id === id);
    if (!hl || !row) return;
    const kind = this.h.spec.kind;
    const listed = hl.hosts().find((x) => x.name === cellOf(row, col));
    if (!listed || !listed.ip) return;
    const acol = pairedAddressColumn(kind, asRulesetRow(id, row.cells), col as 's-host' | 'd-host');
    if (!acol || cellOf(row, acol)) return; // a different address is not overwritten: the cell's mark says so and offers the fix
    const value = acol === 'nat-ip' ? (listed.ip.indexOf('/') < 0 || /\/32$/.test(listed.ip) ? listed.ip.replace(/\/32$/, '') : '') : hostAddressCell(listed.ip);
    if (value) this.draft.setCell(id, acol, value);
  }

  private addHostOf(id: string, col: string): void {
    const hl = this.h.hostList;
    const row = this.draft.rows.find((r) => r.id === id);
    if (!hl || !row) return;
    if (this.edits() > 0) return this.say('Apply or discard the draft first: the host list is the model’s, and the editor opens again over it');
    const host = hostFromCell(this.h.spec.kind, asRulesetRow(id, row.cells), col as 's-host' | 'd-host');
    if (!host) return this.say('This name cannot be a host-list name');
    if (!hl.add(host)) return this.say('The host list refused it (a name is used once, ignoring case)');
    closeDialogWith(this.root, `reload-hosts:Added ${host.name} to the host list`);
  }

  private closeMore(): void {
    this.moreMenu.setAttribute('hidden', '');
    this.moreButton.setAttribute('aria-expanded', 'false');
  }

  private visible(): GridColumn[] {
    return this.h.spec.columns.filter((c) => !this.hidden.has(c.id));
  }

  private say(t: string): void {
    if (t === this.lastLive) t += ' ';
    this.lastLive = t;
    this.live.textContent = t;
  }

  private build(): void {
    const d = this.h.doc;
    const host: GridHost = {
      columns: () => this.visible(),
      count: () => this.view.length,
      rowAt: (i) => this.draft.rows[this.view[i]],
      position: (i) => this.view[i] + 1,
      viewIndexOf: (id) => this.view.findIndex((k) => this.draft.rows[k].id === id),
      problem: (r, c) => this.draft.issueOf(r, c),
      isSelected: (id) => this.selected.has(id),
      select: (ids, mode) => {
        if (mode === 'set') this.selected = new Set(ids);
        else for (const id of ids) mode === 'toggle' && this.selected.has(id) ? this.selected.delete(id) : this.selected.add(id);
        this.update(false);
      },
      readOnly: () => this.h.readOnly,
      edit: (id, col, text) => {
        this.draft.setCell(id, col, text);
        if (col === 's-host' || col === 'd-host') this.fillAddress(id, col);
        this.update();
      },
      command: (c) => this.command(c),
      paste: (text, row, col) => this.pasteText(text, row, col),
      copyText: () => this.copyText(),
      suggest: (c, f) => this.h.suggest(c, f),
      choices: (row, c, f) => this.choicesOf(row, c, f),
      hostMark: this.h.hostList ? (row, c) => this.markOf(row, c.id) : undefined,
      hostFix: this.h.hostList ? (id, col) => this.fixMark(id, col) : undefined,
      hostAdd: this.h.hostList ? (id, col) => this.addHostOf(id, col) : undefined,
      rowMenu: (id, col) => this.rowMenu(id, col),
      unavailable: (row, c) => this.unavailableText(row, c),
      sort: (col) => {
        const s = this.query.sort;
        this.query.sort = !s || s.col !== col ? { col, dir: 'asc' } : s.dir === 'asc' ? { col, dir: 'desc' } : null;
        this.update();
        this.say(this.query.sort ? `Sorted by ${col}, ${this.query.sort.dir === 'asc' ? 'ascending' : 'descending'}: a view, the order of the rows is unchanged` : 'Sort off: the rows show in their authored order');
      },
      sortState: () => this.query.sort || null,
      announce: (t) => this.say(t),
    };
    this.grid = new RulesetGrid(d, host, `${this.h.spec.title} of ${this.h.device}`);

    const search = el(d, 'input', { type: 'search', class: 'rs-search', 'aria-label': 'Search all columns', placeholder: 'Search all columns…', autocomplete: 'off' }) as HTMLInputElement;
    search.addEventListener('input', () => {
      this.query.search = search.value;
      this.update();
    });
    const problems = el(d, 'input', { type: 'checkbox', id: 'rs-only-problems' }) as HTMLInputElement;
    problems.addEventListener('change', () => {
      this.query.onlyProblems = problems.checked;
      this.update();
    });
    const reset = this.btn('Reset', 'reset', () => {
      this.query = { search: '', filters: [], sort: null, onlyProblems: false };
      search.value = '';
      problems.checked = false;
      this.update();
      this.say('Search, filters and sort are reset');
    }, '', 'Clear the search, the filters and the sort');
    // Few buttons (DECISIONS-RS-UX D10): the toolbar has what is used all the time; what acts on rows shows only while rows are
    // selected; the rest is in the ⋯ menu. A row's own actions appear when the pointer or the focus is on it (the grid).
    const moreMenu = el(d, 'div', { class: 'rs-more-menu', role: 'menu', hidden: '' }, [
      this.btn('Legend', 'legend', () => { this.closeMore(); this.open('legend'); }, '', 'What every column means'),
      this.btn('Edit row…', 'detail', () => { this.closeMore(); this.open('detail'); }, '', 'All fields of the active row, one under the other'),
    ]);
    this.moreMenu = moreMenu;
    for (const b of Array.from(moreMenu.querySelectorAll('button'))) b.setAttribute('role', 'menuitem');
    const more = el(d, 'button', { type: 'button', class: 'btn-std rs-btn', 'data-rs': 'more', 'aria-haspopup': 'menu', 'aria-expanded': 'false', title: 'More: the legend, edit a whole row' }, ['⋯']) as HTMLButtonElement;
    more.addEventListener('click', () => {
      const open = moreMenu.hasAttribute('hidden');
      if (open) moreMenu.removeAttribute('hidden');
      else moreMenu.setAttribute('hidden', '');
      more.setAttribute('aria-expanded', open ? 'true' : 'false');
    });
    this.moreButton = more;
    moreMenu.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        this.closeMore();
        more.focus();
      }
    });
    this.buttons.set('more', more);
    const tools1 = el(d, 'div', { class: 'rs-tools' }, [
      search,
      this.btn('Filter…', 'filters', () => this.open('filters')),
      el(d, 'label', { class: 'rs-chk', for: 'rs-only-problems' }, [problems, ' only rows with problems']),
      reset,
      this.counts,
    ]);
    tools1.setAttribute('data-rs-region', 'find');
    // the problem bar: the active row's problem in words (the cell itself only marks it), and the way to the next one
    this.problemBar.appendChild(this.btn('Next problem ▸', 'next', () => this.nextProblem(), '', 'Jump to the next cell with an error (F8)'));
    const tools2 = el(d, 'div', { class: 'rs-tools rs-tools-main' }, [
      this.btn('Add rule', 'insert', () => this.command('insert'), 'primary', 'Add an empty row below the active one (Insert)'),
      this.btn('Undo', 'undo', () => this.command('undo'), '', 'Undo in this editor (Ctrl+Z)'),
      this.btn('Redo', 'redo', () => this.command('redo'), '', 'Redo in this editor (Ctrl+Y)'),
      ...(this.h.exchange ? [this.btn('Import…', 'import', () => this.openExchange('import'), '', 'Read rows from CSV, XLSX or XLSM; previewed before anything is written'), this.btn('Export…', 'export', () => this.openExchange('export'), '', 'Write the rows as CSV, XLSX or XLSM')] : []),
      this.btn('Edit hosts', 'hosts', () => this.open(this.h.hostList ? 'hostlist' : 'hosts'), '', 'The host list: names and addresses, with the rules that use them'),
      this.btn('Columns', 'columns', () => this.open('columns'), '', 'Which columns are shown'),
      el(d, 'span', { class: 'rs-more' }, [more, moreMenu]),
    ]);
    tools2.setAttribute('data-rs-region', 'tools');
    // the actions on the selected rows: only while some are selected
    this.selCount = el(d, 'strong', { class: 'rs-selcount' });
    this.selbar = el(d, 'div', { class: 'rs-tools rs-selbar', role: 'toolbar', 'aria-label': 'Actions on the selected rows', hidden: '' }, [
      this.selCount,
      this.btn('Duplicate', 'duplicate', () => this.command('duplicate'), '', 'Ctrl+D'),
      this.btn('Move up', 'up', () => this.command('up'), '', 'Alt+Up'),
      this.btn('Move down', 'down', () => this.command('down'), '', 'Alt+Down'),
      this.btn('Move to…', 'move', () => this.open('move')),
      this.btn('Bulk edit…', 'bulk', () => this.open('bulk')),
      this.btn('Delete…', 'delete', () => this.open('delete'), 'danger', 'Ctrl+Delete'),
      this.btn('Clear selection', 'clearsel', () => { this.selected = new Set(); this.update(false); }),
    ]);
    this.footer.setAttribute('data-rs-region', 'footer');
    const cancel = this.btn('Cancel', 'cancel', () => this.cancel());
    const review = this.btn('Review changes', 'review', () => this.open('review'));
    const apply = this.btn('Apply', 'apply', () => this.apply(), 'primary');
    this.footer.appendChild(el(d, 'span', { class: 'rs-draft' }));
    this.footer.appendChild(cancel);
    this.footer.appendChild(review);
    this.footer.appendChild(apply);
    this.root.appendChild(this.status);
    this.root.appendChild(this.banner);
    this.root.appendChild(tools1);
    this.root.appendChild(tools2);
    this.root.appendChild(this.selbar);
    this.body.appendChild(this.grid.root);
    this.body.appendChild(this.sheetBox);
    this.root.appendChild(this.body);
    this.root.appendChild(this.problemBar);
    this.root.appendChild(this.footer);
    // the problem bar follows the active cell (a click, a key, Next problem)
    this.grid.root.addEventListener('focusin', () => this.drawProblem());
    this.root.appendChild(this.live);
    // the dialog's own keys: the draft's undo and redo never reach the model's; F8 jumps to the next problem
    this.root.addEventListener('keydown', (e) => {
      const t = e.target as HTMLElement;
      const typing = t.tagName === 'INPUT' || t.tagName === 'SELECT' || t.tagName === 'TEXTAREA';
      if (e.key === 'Escape' && !e.defaultPrevented) {
        // Esc is the editor's own, step by step (a cell edit, a panel, then the draft's question): the dialog's `cancel` event
        // cannot be refused again without a new click in Chrome, so a second Esc would otherwise close the editor at once
        e.preventDefault();
        e.stopPropagation();
        if (this.confirmCancel()) closeDialogWith(this.root, 'cancel');
      } else if (e.key === 'F8') {
        e.preventDefault();
        e.stopPropagation();
        this.nextProblem();
      } else if (e.key === 'F6' && !e.ctrlKey && !e.altKey && !e.metaKey) {
        // F6 / Shift+F6 cycle the editor's regions (R2-22): Tab stays Excel's (cell to cell) inside the grid
        e.preventDefault();
        e.stopPropagation();
        this.cycleRegion(e.shiftKey ? -1 : 1);
      } else if ((e.ctrlKey || e.metaKey) && !e.altKey && (e.key.toLowerCase() === 'z' || e.key.toLowerCase() === 'y')) {
        e.stopPropagation(); // never the model's undo while a draft is open
        if (!typing) {
          e.preventDefault();
          this.command(e.key.toLowerCase() === 'y' || e.shiftKey ? 'redo' : 'undo');
        }
      }
    });
    this.update();
    this.syncSheetButtons();
    if (this.h.startMessage) this.message = this.h.startMessage;
    if (this.h.startSheet === 'hostlist' && this.h.hostList) this.open('hostlist');
    if (this.h.focusId) {
      const at = this.view.findIndex((k) => this.draft.rows[k].id === this.h.focusId);
      if (at >= 0) {
        this.selected = new Set([this.h.focusId]);
        this.grid.activate(at, 0, false);
        this.update(false);
      } else this.message = `The row ${this.h.focusId} is not in this ruleset any more.`;
    }
  }

  // ------------------------------------------------------------ state

  private get sorted(): boolean {
    return !!this.query.sort;
  }

  private update(grid = true): void {
    this.hostIxCache = null;
    this.view = viewOf(this.draft, this.query);
    // the selection keeps only rows that still exist
    const ids = new Set(this.draft.rows.map((r) => r.id));
    for (const id of Array.from(this.selected)) if (!ids.has(id)) this.selected.delete(id);
    if (grid) this.grid.refresh();
    else this.grid.refresh();
    const total = this.draft.rows.length;
    const pc = this.draft.problemCounts();
    const filtered = !!(this.query.search.trim() || this.query.filters.length || this.query.onlyProblems);
    const d = this.h.doc;
    // the title line (R2-9): the device and the ruleset once, the feature's state as a chip, the problems; the count is at the right
    this.status.textContent = '';
    this.status.appendChild(el(d, 'strong', { class: 'rs-title' }, [`${this.h.device} · ${this.h.spec.title}`]));
    this.status.appendChild(d.createTextNode(' · '));
    this.status.appendChild(el(d, 'span', { class: 'rs-state' + (/^enabled$|present/.test(this.h.stateText) ? ' rs-state-on' : '') }, [this.h.stateText]));
    if (pc.errors || pc.warnings) this.status.appendChild(el(d, 'span', { class: 'rs-status-problems' }, [`${pc.errors ? ` · ${plural(pc.errors, 'row')} with errors` : ''}${pc.warnings ? ` · ${plural(pc.warnings, 'row')} to fill in` : ''}`]));
    this.counts.textContent = filtered ? `${thousands(this.view.length)} of ${thousands(total)} rules` : `${thousands(total)} rules`;
    const banners: string[] = [];
    if (this.h.readOnly) banners.push(`Read only: ${this.h.readOnly}`);
    if (this.sorted) banners.push('The view is sorted: the rows keep their authored order, which is what counts (the first column shows it). Moving rows is off until the sort is reset.');
    else if (filtered) banners.push(`A filtered view: ${this.view.length} of ${total} rows. Moving rows moves them within the authored order.`);
    if (this.message) banners.push(this.message);
    this.banner.textContent = banners.join(' ');
    this.banner.hidden = banners.length === 0;
    const ro = !!this.h.readOnly;
    const sel = this.selected.size;
    const noRows = total === 0;
    const set = (id: string, on: boolean): void => {
      const b = this.buttons.get(id);
      if (b) b.disabled = !on;
    };
    this.selbar.hidden = sel === 0;
    this.selCount.textContent = `${plural(sel, 'row')} selected`;
    set('insert', !ro);
    set('duplicate', !ro && sel > 0);
    set('delete', !ro && !noRows);
    set('up', !ro && sel > 0 && !this.sorted);
    set('down', !ro && sel > 0 && !this.sorted);
    set('move', !ro && !noRows && !this.sorted);
    set('bulk', !ro && !noRows);
    set('detail', !noRows);
    set('undo', !ro && this.draft.canUndo);
    set('redo', !ro && this.draft.canRedo);
    set('next', pc.errors > 0);
    const edits = this.edits();
    const twinBad = this.twin ? this.twin.problemCounts().errors > this.twinErrors : false;
    set('review', edits > 0);
    set('apply', !ro && edits > 0 && pc.errors === 0 && !twinBad);
    set('hosts', true);
    set('import', !ro);
    const apply = this.buttons.get('apply');
    if (apply) apply.setAttribute('title', pc.errors ? `Fix the ${plural(pc.errors, 'row')} with errors first` : edits ? '' : 'Nothing has changed');
    const draftEl = this.footer.firstChild as HTMLElement;
    draftEl.textContent = edits ? `Draft: ${plural(edits, 'edit')}${pc.errors ? ` · ${plural(pc.errors, 'row')} with errors` : ''}` : 'No changes yet';
    this.drawProblem();
    if (this.sheet && this.sheet !== 'bulk' && this.sheet !== 'move' && this.sheet !== 'delete' && this.sheet !== 'hosts' && this.sheet !== 'hostlist' && this.sheet !== 'exchange') {
      // a panel that shows the draft is drawn again; the focus stays on the field it was on
      const a = this.h.doc.activeElement as HTMLElement | null;
      const keep = a && this.sheetBox.contains(a) && a.id ? a.id : '';
      this.renderSheet();
      const again = keep ? (this.h.doc.getElementById(keep) as HTMLElement | null) : null;
      if (again) again.focus();
    }
  }

  private exchangeKind: 'export' | 'import' = 'export';

  private openExchange(which: 'export' | 'import'): void {
    if (!this.h.exchange) return;
    if (which === 'import' && this.h.readOnly) return this.say(this.h.readOnly);
    this.exchangeKind = which;
    this.sheet = null;
    this.open('exchange');
  }

  private exchangeSheet(body: HTMLElement, foot: HTMLElement): void {
    const ex = this.h.exchange;
    if (!ex) return;
    const panel = body.appendChild(
      ex.panel(this.exchangeKind, Array.from(this.selected), (result, message) => {
        if (message) this.say(message);
        if (result === 'reload') closeDialogWith(this.root, 'reload');
        else this.close();
      }, (table, notes) => this.startReview(table, notes)),
    );
    // the panel's actions (Download) go into the footer that stays in sight (R2-5)
    const acts = panel.querySelector(':scope > .rs-exchange-actions');
    if (acts) foot.appendChild(acts);
  }

  // ------------------------------------------------------------ the import review (D7)

  private reviewBox: HTMLElement | null = null;

  /** Show the file's rows in the table's place, as a review against the DRAFT's rows (an import may follow edits). */
  private startReview(table: ImportedTable, notes: string[]): void {
    this.endReview();
    const rows = (): RulesetRow[] => this.draft.rows.map((r) => asRulesetRow(r.id, r.cells));
    const plan = planRulesetImport(this.h.device, rows(), table);
    this.reviewBox = renderReview({
      doc: this.h.doc,
      plan,
      draftLine: `The draft: ${plural(this.draft.rows.length, 'rule')}${this.edits() ? ` with ${plural(this.edits(), 'edit')} not applied yet` : ''}. The review applies to it; nothing is in the model until the editor’s Apply.`,
      columns: this.visible().filter((c) => c.kind !== 'id'),
      current: rows,
      readOnly: this.h.readOnly,
      notes,
      announce: (t) => this.say(t),
      cancel: () => {
        this.endReview();
        this.say('Import discarded: nothing changed');
      },
      apply: (edits, label) => {
        void label;
        const n = this.draft.applyUpdates(edits.updates.map((u) => ({ id: u.id, col: u.col, value: u.value })), edits.appended, edits.deletedIds);
        this.endReview();
        this.update();
        this.say(`Imported into the draft: ${plural(edits.appended.length, 'rule')} added, ${plural(n, 'cell')} updated, ${plural(edits.deletedIds.length, 'rule')} deleted. Nothing is in the model until Apply.`);
        return null;
      },
    });
    // Q3 (a): the review takes the editor's body while it is open; the toolbar, the selection bar and the editor's own footer
    // (its Apply) step aside, so the review's footer is the only place that acts
    this.grid.root.hidden = true;
    this.body.insertBefore(this.reviewBox, this.grid.root);
    this.root.classList.add('rs-reviewing');
    for (const t of Array.from(this.root.querySelectorAll('.rs-tools, .rs-footer'))) t.setAttribute('inert', '');
    this.drawProblem();
    const first = this.reviewBox.querySelector('.rs-rv-bar button:not([disabled]), .rs-rv-foot button') as HTMLElement | null;
    if (first) first.focus();
    this.say(`Review the import: ${plural(plan.entries.length, 'row')} in the file`);
  }

  private endReview(): void {
    if (!this.reviewBox) return;
    if (this.reviewBox.parentNode) this.reviewBox.parentNode.removeChild(this.reviewBox);
    this.reviewBox = null;
    this.grid.root.hidden = false;
    this.root.classList.remove('rs-reviewing');
    for (const t of Array.from(this.root.querySelectorAll('.rs-tools, .rs-footer'))) t.removeAttribute('inert');
    this.grid.refresh();
    this.grid.focusCell();
    this.drawProblem();
  }

  /** the edits of the draft and, with the hosts view, of the other ruleset's */
  private edits(): number {
    return this.draft.editCount + (this.twin ? this.twin.editCount : 0);
  }

  private ids(scope: Scope): string[] {
    return scopeIds(this.draft, scope, this.selected, this.view);
  }

  // ------------------------------------------------------------ commands

  private command(c: GridCommand): void {
    if (this.h.readOnly && c !== 'detail') return this.say(this.h.readOnly);
    const act = this.grid.position;
    switch (c) {
      case 'insert-above': {
        if (!act.id) return;
        const id = this.draft.insertBefore(act.id);
        this.update();
        this.grid.activate(this.view.findIndex((k) => this.draft.rows[k].id === id), this.grid.position.col);
        this.say(`Row ${id} inserted above: empty, nothing defaulted`);
        return;
      }
      case 'insert': {
        const id = this.draft.insertAfter(act.id);
        this.update();
        this.grid.activate(this.view.findIndex((k) => this.draft.rows[k].id === id), this.grid.position.col);
        this.say(`Row ${id} inserted: empty, nothing defaulted`);
        return;
      }
      case 'duplicate': {
        const ids = this.selected.size ? this.ids('selected') : act.id ? [act.id] : [];
        const fresh = this.draft.duplicate(ids);
        if (fresh.length) {
          this.selected = new Set(fresh);
          this.update();
          this.say(`${plural(fresh.length, 'row')} duplicated: ${fresh.join(', ')}`);
        }
        return;
      }
      case 'delete':
        return this.open('delete');
      case 'up':
      case 'down': {
        if (this.sorted) return this.say('Moving is off while the view is sorted');
        const ids = this.ids('selected');
        if (!ids.length) return this.say('Select rows first');
        if (this.draft.moveBy(ids, c === 'up' ? -1 : 1)) {
          this.update();
          this.say(`${plural(ids.length, 'row')} moved ${c}`);
        }
        return;
      }
      case 'undo': {
        const t = this.draft.undoTag;
        if (this.draft.undo()) {
          if (t && this.twin && this.twin.undoTag === t) this.twin.undo();
          this.update();
        }
        return;
      }
      case 'redo': {
        if (this.draft.redo()) {
          const t = this.draft.undoTag;
          if (t && this.twin && this.twin.redoTag === t) this.twin.redo();
          this.update();
        }
        return;
      }
      case 'detail':
        return this.open('detail');
    }
  }

  /** The closed list a cell offers (null: free text). The ICMP lists follow the row's protocol and type. */
  private choicesOf(row: GridRow, c: GridColumn, filter: string): Suggestion[] | null {
    const kind = this.h.spec.kind;
    const f = filter.trim().toLowerCase();
    const keep = (xs: Suggestion[]): Suggestion[] => (f ? xs.filter((s) => s.value.toLowerCase().indexOf(f) >= 0 || (s.detail || '').toLowerCase().indexOf(f) >= 0) : xs);
    if (c.kind === 'enum' && c.values) return keep(c.values.map((v) => ({ value: v, detail: valueHelp(kind, c.id, v) || undefined })));
    if (kind !== 'communication_matrix' || c.kind !== 'icmp') return null;
    const p = parseEnum(P_TYPES, cellOf(row, 'p-type'));
    const any: Suggestion = { value: 'ANY', detail: 'Any value' };
    if (c.id === 'p-option-type') {
      if (p === 'ICMP') return keep([any].concat(ICMP_TYPES.map((t) => ({ value: String(t.type), detail: t.name }))));
      if (p === 'IPV6') return keep(IPV6_HEADERS.map((t) => ({ value: String(t.number), detail: t.name })));
      return null;
    }
    // p-option-code: only the codes of the chosen type
    const type = icmpNumber(cellOf(row, 'p-option-type'));
    if (p === 'ICMP') {
      if (type === null) return keep([any]);
      return keep([any].concat(icmpCodesOf(type).map((x) => ({ value: String(x.code), detail: x.name }))));
    }
    if (p === 'IPV6' && type === 43) return keep(IPV6_ROUTING_TYPES.map((t) => ({ value: String(t.number), detail: t.name })));
    return null;
  }

  /** Why a cell takes no value for this row ('' when it does). A cell that already holds text stays editable, so it can be cleared. */
  private unavailableText(row: GridRow, c: GridColumn): string {
    if (c.kind === 'id' || !APPLICABILITY.has(c.id) || cellOf(row, c.id)) return '';
    const r = asRulesetRow(row.id, row.cells);
    if (applies(this.h.spec.kind, c.id, r)) return '';
    if (this.h.spec.kind === 'communication_matrix') {
      const p = parseEnum(P_TYPES, cellOf(row, 'p-type'));
      if (c.id === 'p-option-type') return p ? `${p} has no ${c.id}: it applies to ICMP and IPV6` : 'Choose the protocol first: this applies to ICMP and IPV6';
      if (c.id === 'p-option-code') return p === 'IPV6' ? 'For IPV6 the code applies only with p-option-type 43 (the routing header)' : p ? `${p} has no ${c.id}: it applies to ICMP` : 'Choose the protocol first: this applies to ICMP';
      return `${p || 'This protocol'} has no ports`;
    }
    return `A source NAT changes no port (${asciiUpper(cellOf(row, 'nat-type')) || 'SNAT'})`;
  }

  private nextProblem(): void {
    const vis = this.visible();
    const p = this.grid.position;
    const ids = this.view.map((k) => this.draft.rows[k].id);
    const at = this.draft.nextError(vis, ids, { row: p.row, col: p.col });
    if (!at) return this.say('No errors');
    this.grid.activate(at.row, at.col);
    const r = this.draft.rows[this.view[at.row]];
    const is = this.draft.issueOf(r, vis[at.col].id);
    this.say(`Row ${r.id}, ${vis[at.col].id}: ${is ? is.message : ''}`);
  }

  /**
   * The problem bar (R2-7): the active row's problem in words, shown while that row has one, with Next problem beside it;
   * while the active row is fine but others are not, it says how many and still offers Next problem. Written only when
   * its text changes (it is no live region: the cell itself carries its problem for assistive technology).
   */
  private drawProblem(): void {
    const pc = this.draft.problemCounts();
    const p = this.grid.position;
    const row = p.id ? this.draft.rows.find((r) => r.id === p.id) : undefined;
    let text = '';
    let warn = false;
    if (row) {
      const vis = this.visible();
      const here = vis[p.col] ? this.draft.issueOf(row, vis[p.col].id) : null;
      const issues = vis.map((c) => this.draft.issueOf(row, c.id)).filter((x): x is NonNullable<typeof x> => !!x);
      // a warning (a cell to fill in) only for the active cell itself; an error of the row from any of its cells
      const first = here || issues.find((x) => x.severity === 'error') || null;
      if (first) {
        text = `Row ${row.id} · ${first.message}`;
        warn = first.severity !== 'error';
      }
    }
    if ((!text || warn) && pc.errors) {
      text = `${plural(pc.errors, 'row')} with errors: Apply is off until they are fixed`;
      warn = false;
    }
    if (this.reviewBox) text = '';
    if (this.problemText.textContent !== text) this.problemText.textContent = text;
    this.problemBar.classList.toggle('rs-problem-warn', warn);
    this.problemBar.hidden = !text;
  }

  /** F6 / Shift+F6: the toolbar, the grid (or the review), the open panel, the footer, round. */
  private cycleRegion(dir: 1 | -1): void {
    const d = this.h.doc;
    const shown = (e: HTMLElement | null): e is HTMLElement => !!e && !e.hidden && e.getClientRects().length > 0;
    const firstIn = (box: HTMLElement): HTMLElement | null => (Array.from(box.querySelectorAll('button, input, select, [tabindex="0"]')) as HTMLElement[]).find((x) => !(x as HTMLButtonElement).disabled && shown(x)) || null;
    const regions: Array<{ box: HTMLElement; go: () => boolean }> = [];
    const tools = this.root.querySelector('[data-rs-region="tools"]') as HTMLElement;
    const find = this.root.querySelector('[data-rs-region="find"]') as HTMLElement;
    const plain = (box: HTMLElement): { box: HTMLElement; go: () => boolean } => ({
      box,
      go: () => {
        const f = firstIn(box);
        if (f) f.focus();
        return !!f;
      },
    });
    regions.push(plain(find), plain(tools));
    if (!this.selbar.hidden) regions.push(plain(this.selbar));
    if (this.reviewBox) regions.push(plain(this.reviewBox));
    else if (shown(this.grid.root)) regions.push({ box: this.grid.root, go: () => (this.grid.focusCell(), this.grid.root.contains(d.activeElement)) });
    if (this.sheet) regions.push(plain(this.sheetBox));
    if (shown(this.problemBar)) regions.push(plain(this.problemBar));
    regions.push(plain(this.footer));
    const a = d.activeElement;
    let at = regions.findIndex((r) => r.box.contains(a));
    for (let k = 0; k < regions.length; k++) {
      at = (at + dir + regions.length) % regions.length;
      if (shown(regions[at].box) && regions[at].go()) return;
    }
  }

  /** The toolbar buttons that open panels say whether their panel is open. */
  private syncSheetButtons(): void {
    const open = this.sheet === 'exchange' ? this.exchangeKind : this.sheet ? SHEET_BUTTON[this.sheet] || '' : '';
    for (const id of ['filters', 'columns', 'hosts', 'review', 'import', 'export', 'bulk', 'move', 'delete']) {
      const b = this.buttons.get(id);
      if (!b) continue;
      b.setAttribute('aria-controls', 'rs-sheet');
      b.setAttribute('aria-expanded', open === id ? 'true' : 'false');
    }
  }

  /** The right-click menu of a row (D10): the strip's actions, Edit row…, and "Add to host list" on an unlisted host cell. */
  private rowMenu(rowId: string, col: string): Array<{ label: string; run: () => void; danger?: boolean }> {
    const items: Array<{ label: string; run: () => void; danger?: boolean }> = [];
    const ro = !!this.h.readOnly;
    const at = (): void => {
      this.selected = new Set([rowId]);
      this.update(false);
    };
    if (!ro) {
      items.push({ label: 'Insert a row above', run: () => (at(), this.command('insert-above')) });
      items.push({ label: 'Insert a row below', run: () => (at(), this.command('insert')) });
      items.push({ label: 'Duplicate the row', run: () => (at(), this.command('duplicate')) });
    }
    items.push({ label: 'Edit row…', run: () => (at(), this.open('detail')) });
    if (!ro && this.h.hostList && (col === 's-host' || col === 'd-host')) {
      const row = this.draft.rows.find((r) => r.id === rowId);
      const m = row ? this.markFull(row, col) : null;
      if (m && m.kind === 'plain') items.push({ label: 'Add to host list', run: () => this.addHostOf(rowId, col) });
    }
    if (!ro) items.push({ label: 'Delete the row…', run: () => (at(), this.command('delete')), danger: true });
    return items;
  }

  // ------------------------------------------------------------ clipboard

  private copyText(): string {
    const cols = this.visible();
    const rows = this.selected.size ? this.ids('selected') : this.grid.position.id ? [this.grid.position.id] : [];
    const byId = new Map(this.draft.rows.map((r) => [r.id, r]));
    const out: string[][] = [cols.map((c) => c.id)];
    for (const id of rows) {
      const r = byId.get(id);
      if (r) out.push(cols.map((c) => cellOf(r, c.id)));
    }
    return toClipboard(out);
  }

  private pasteText(text: string, viewRow: number, col: number): void {
    if (this.h.readOnly) return this.say(this.h.readOnly);
    const parsed = parseClipboard(text);
    if (!parsed.ok) {
      this.message = parsed.error;
      this.update();
      return this.say(parsed.error);
    }
    const targetIds: string[] = [];
    for (let i = viewRow; i < this.view.length; i++) targetIds.push(this.draft.rows[this.view[i]].id);
    const plan = planPaste(parsed.rows, this.h.spec.columns, this.visible(), col, targetIds);
    if (plan.overflow.length) {
      this.pending = { rows: parsed.rows, plan };
      this.open('paste');
      return;
    }
    this.finishPaste(plan, false);
  }

  private finishPaste(plan: ReturnType<typeof planPaste>, append: boolean): void {
    const n = this.draft.applyUpdates(plan.updates, append ? plan.overflow : []);
    this.message = '';
    this.pending = null;
    this.close();
    const extra = [plan.skipped ? `${plural(plan.skipped, 'cell')} on the id column skipped` : '', plan.unknown.length ? `unknown columns ignored: ${plan.unknown.join(', ')}` : '', !append && plan.overflow.length ? `${plural(plan.overflow.length, 'row')} beyond the last row not added` : ''].filter((x) => x).join('; ');
    this.update();
    this.say(`Pasted ${plural(n, 'cell')}${plan.matched === 'header' ? ' by column names' : ''}${extra ? '. ' + extra : ''}. Nothing is in the model until Apply.`);
  }

  // ------------------------------------------------------------ panels

  /**
   * Open a panel, or close it when it is open (its toolbar button toggles it). ONE pattern for every panel (UX2): a header
   * with its title and Close, a body that scrolls, and a footer that stays in sight for its actions; Esc or Close gives the
   * focus back to what opened it. One panel at a time. It docks at the right of the grid; a panel that is a task of its own
   * (PAGE_SHEETS) takes the editor's body, and so does every panel in a small window (the CSS).
   */
  private open(s: Sheet): void {
    const was = this.sheet;
    this.sheet = this.sheet === s && s !== 'confirm' ? null : s;
    if (this.sheet && !was) {
      const a = this.h.doc.activeElement as HTMLElement | null;
      this.opener = a && this.root.contains(a) && !this.sheetBox.contains(a) ? a : null;
    }
    this.renderSheet();
    if (this.sheet) {
      const f = this.sheetBox.querySelector('.rs-sheet-body input:not([disabled]), .rs-sheet-body select:not([disabled]), .rs-sheet-body button:not([disabled]), .rs-sheet-foot button:not([disabled])') as HTMLElement | null;
      (f || (this.sheetBox.querySelector('.rs-sheet-close') as HTMLElement)).focus();
    } else this.giveBack();
  }

  private close(): void {
    this.sheet = null;
    this.renderSheet();
    this.giveBack();
  }

  /** After a panel closed: the focus goes back to what opened it when that is still there, else to the active cell. */
  private giveBack(): void {
    const o = this.opener;
    this.opener = null;
    // (the grid was hidden behind a page panel: draw its window again before focusing in it)
    this.grid.refresh();
    if (this.reviewBox) {
      // the import panel closed because its file went into the review: the focus goes there
      const f = this.reviewBox.querySelector('.rs-rv-bar button:not([disabled]), .rs-rv-foot button') as HTMLElement | null;
      if (f) f.focus();
      return;
    }
    const target = o && o.closest('[role="menu"]') ? this.moreButton : o;
    if (target && target.isConnected && !(target as HTMLButtonElement).disabled && target.getClientRects().length > 0) target.focus();
    else this.grid.focusCell();
  }

  private renderSheet(): void {
    const b = this.sheetBox;
    while (b.firstChild) b.removeChild(b.firstChild);
    b.hidden = !this.sheet;
    this.syncSheetButtons();
    this.body.setAttribute('data-sheet', this.sheet ? (PAGE_SHEETS.has(this.sheet) ? 'page' : 'side') : 'none');
    if (this.sheet) b.setAttribute('data-sheet', this.sheet);
    else b.removeAttribute('data-sheet');
    if (!this.sheet) return;
    const d = this.h.doc;
    const kindName = this.h.spec.kind === 'nat_rules' ? 'NAT rules' : 'communication matrix';
    const title = { bulk: 'Bulk edit', delete: 'Delete rows', move: 'Move rows to…', columns: 'Columns', legend: 'Legend: what every column means', filters: 'Filters', review: 'Review changes', confirm: 'Discard the draft?', detail: 'Edit row', paste: 'Paste', hosts: 'Hosts: names and addresses in the rows', hostlist: 'Edit hosts', exchange: this.exchangeKind === 'export' ? `Export the ${kindName}` : `Import into the ${kindName}` }[this.sheet];
    const closeBtn = el(d, 'button', { type: 'button', class: 'mini rs-sheet-close', title: 'Close this panel (Esc)', 'aria-keyshortcuts': 'Escape' }, ['Close']);
    closeBtn.addEventListener('click', () => this.close());
    b.appendChild(el(d, 'div', { class: 'rs-sheet-head' }, [el(d, 'h3', { id: 'rs-sheet-title' }, [title]), closeBtn]));
    const body = el(d, 'div', { class: 'rs-sheet-body' });
    const foot = el(d, 'div', { class: 'rs-sheet-foot' });
    b.appendChild(body);
    b.appendChild(foot);
    this.sheetContent(this.sheet, body, foot);
    foot.hidden = !foot.firstChild;
  }

  private sheetContent(s: Sheet, body: HTMLElement, foot: HTMLElement): void {
    switch (s) {
      case 'columns':
        return this.columnsSheet(body);
      case 'legend':
        return this.legendSheet(body);
      case 'filters':
        return this.filtersSheet(body);
      case 'review':
        return this.reviewSheet(body);
      case 'confirm':
        return this.confirmSheet(body, foot);
      case 'detail':
        return this.detailSheet(body);
      case 'paste':
        return this.pasteSheet(body, foot);
      case 'hostlist':
        return this.hostListSheet(body);
      case 'hosts':
        return this.hostsSheet(body);
      case 'exchange':
        return this.exchangeSheet(body, foot);
      case 'delete':
        return this.scopeSheet(body, foot, 'delete');
      case 'move':
        return this.scopeSheet(body, foot, 'move');
      case 'bulk':
        return this.scopeSheet(body, foot, 'bulk');
    }
  }

  /** The Columns panel: one switch per column group with the group's columns as small toggles, and the presets All / Essentials. */
  private columnsSheet(body: HTMLElement): void {
    const d = this.h.doc;
    const cols = this.h.spec.columns.filter((c) => c.kind !== 'id');
    body.classList.add('rs-colpanel');
    const boxes = new Map<string, HTMLInputElement>();
    const switches: Array<{ el: HTMLInputElement; ids: string[] }> = [];
    const presets: Array<{ b: HTMLElement; on: () => boolean }> = [];
    const sync = (): void => {
      for (const p of presets) p.b.setAttribute('aria-pressed', p.on() ? 'true' : 'false');
      for (const [id, cb] of boxes) cb.checked = !this.hidden.has(id);
      for (const sw of switches) {
        const on = sw.ids.filter((id) => !this.hidden.has(id)).length;
        sw.el.checked = on === sw.ids.length;
        sw.el.indeterminate = on > 0 && on < sw.ids.length;
      }
    };
    const changed = (): void => {
      saveHidden(this.h.spec.kind, this.hidden);
      this.grid.refresh();
      sync();
    };
    const preset = (label: string, title: string, run: () => void, on: () => boolean): HTMLElement => {
      const b = el(d, 'button', { type: 'button', class: 'mini rs-preset', title, 'aria-pressed': 'false' }, [label]);
      presets.push({ b, on });
      b.addEventListener('click', () => {
        run();
        changed();
      });
      return b;
    };
    body.appendChild(el(d, 'div', { class: 'rs-colpresets' }, [
      preset('All', 'Show every column', () => this.hidden.clear(), () => this.hidden.size === 0),
      preset('Essentials', 'Show only the columns most rules need', () => {
        this.hidden.clear();
        for (const c of cols) if (!c.core) this.hidden.add(c.id);
      }, () => cols.every((c) => this.hidden.has(c.id) === !c.core)),
      el(d, 'span', { class: 'help' }, ['Remembered in this browser, not in the model.']),
    ]));
    const groups: Array<{ id: string; label: string; tone: number; cols: GridColumn[] }> = [];
    for (const c of cols) {
      const gid = c.group ? c.group.id : '';
      let g = groups[groups.length - 1];
      if (!g || g.id !== gid) groups.push((g = { id: gid, label: c.group ? c.group.label : 'Other', tone: c.group ? c.group.tone : 5, cols: [] }));
      g.cols.push(c);
    }
    const wrap = el(d, 'div', { class: 'rs-colgroups' });
    for (const g of groups) {
      const sw = el(d, 'input', { type: 'checkbox', id: 'rs-colgroup-' + g.id, 'aria-label': `Show the ${g.label} columns` }) as HTMLInputElement;
      const ids = g.cols.map((c) => c.id);
      switches.push({ el: sw, ids });
      sw.addEventListener('change', () => {
        for (const id of ids) {
          if (sw.checked) this.hidden.delete(id);
          else this.hidden.add(id);
        }
        changed();
      });
      const box = el(d, 'div', { class: 'rs-colgroup rs-g' + g.tone }, [el(d, 'label', { class: 'rs-chk rs-colhead', for: 'rs-colgroup-' + g.id }, [sw, ' ' + g.label])]);
      for (const c of g.cols) {
        const cb = el(d, 'input', { type: 'checkbox', id: 'rs-col-' + c.id }) as HTMLInputElement;
        boxes.set(c.id, cb);
        cb.addEventListener('change', () => {
          if (cb.checked) this.hidden.delete(c.id);
          else this.hidden.add(c.id);
          changed();
        });
        box.appendChild(el(d, 'label', { class: 'rs-chk rs-colitem', for: 'rs-col-' + c.id, title: c.legend.meaning }, [cb, ' ' + c.id]));
      }
      wrap.appendChild(box);
    }
    body.appendChild(wrap);
    sync();
  }

  /**
   * Edit hosts (D3, redone for UX2): the model's host list as a table (name, address, description, the rules that use each,
   * Edit and Delete), the add row under its own columns, then "Add from the model": the model's devices and their interface
   * addresses (and networks, when the host gives them) to search and tick, several at once, each added with its address;
   * then the names the rules use that the list lacks. A change to a name or an address that rules use asks "14 rules use
   * WEB01. Update them too?" first. Each change is one undo step in the model, and the editor opens again over the new list.
   */
  private hostListSheet(body: HTMLElement): void {
    const d = this.h.doc;
    const hl = this.h.hostList;
    if (!hl) return;
    const ro = this.h.readOnly || (this.edits() > 0 ? 'Apply or discard the draft first: the host list is the model’s, and the editor opens again over it' : '');
    body.classList.add('rs-hostlist');
    const msg = el(d, 'p', { class: 'rs-hl-msg', role: 'status' }, [ro || 'A host is named once here. Picking it in a rule’s host cell fills the address beside it.']);
    if (ro) msg.classList.add('rs-hl-ro');
    body.appendChild(msg);
    const done = (n: number | null, what: string): void => {
      if (n === null) {
        msg.textContent = 'The change was refused.';
        return;
      }
      this.message = `${what}${n ? `: ${plural(n, 'cell')} in the rules changed` : ''}`;
      closeDialogWith(this.root, 'reload-hosts:' + this.message);
    };
    const mk = (t: string, run: () => void, cls = '', attrs: { [k: string]: string | null } = {}): HTMLButtonElement => {
      const b = el(d, 'button', { type: 'button', class: ('mini ' + cls).trim(), ...attrs }, [t]) as HTMLButtonElement;
      b.addEventListener('click', run);
      return b;
    };
    const hosts = hl.hosts();
    const taken = new Set(hosts.map((x) => x.name.toLowerCase()));
    const confirmBox = el(d, 'div', { class: 'rs-hl-confirm', role: 'alert', hidden: '' });
    const ask = (name: string, next: RuleHost, label: string): void => {
      const uses = hl.ruleCount(name);
      const at = hosts.findIndex((x) => x.name === name);
      const bad = hl.problem(at, next);
      if (bad) {
        msg.textContent = bad;
        return;
      }
      if (!uses) return done(hl.set(name, next, false), label);
      const cells = hl.preview(name, next);
      confirmBox.removeAttribute('hidden');
      confirmBox.textContent = '';
      confirmBox.appendChild(el(d, 'strong', {}, [`${plural(uses, 'rule')} use ${name}. Update them too?`]));
      confirmBox.appendChild(el(d, 'span', { class: 'help' }, [` ${plural(cells.length, 'cell')} would change.`]));
      confirmBox.appendChild(mk('Update rules', () => done(hl.set(name, next, true), label), 'primary'));
      confirmBox.appendChild(mk('Only the list', () => done(hl.set(name, next, false), label)));
      confirmBox.appendChild(mk('Cancel', () => { confirmBox.setAttribute('hidden', ''); this.renderSheet(); }));
      (confirmBox.querySelector('button') as HTMLElement).focus();
    };

    // ---- the list
    body.appendChild(el(d, 'h4', { class: 'rs-hl-h' }, [`The host list (${hosts.length})`]));
    const table = el(d, 'table', { class: 'rs-hl-table' });
    table.appendChild(el(d, 'thead', {}, [el(d, 'tr', {}, ['Name', 'Address', 'Description', 'Used by', ''].map((x, k) => el(d, 'th', { scope: 'col', ...(k === 4 ? { 'aria-label': 'Actions' } : {}) }, [x])))]));
    const tb = el(d, 'tbody');
    const field = (cls: string, label: string, value: string, max: string, ph = ''): HTMLInputElement => el(d, 'input', { type: 'text', class: cls, maxlength: max, 'aria-label': label, value, placeholder: ph || null, autocomplete: 'off', spellcheck: 'false' }) as HTMLInputElement;
    const showRules = (name: string): void => {
      // "Used by": the rules that name the host, as the grid's search (a view; nothing changes)
      const search = this.root.querySelector('.rs-search') as HTMLInputElement | null;
      this.query.search = name;
      if (search) search.value = name;
      this.close();
      this.update();
      this.say(`The rules that mention ${name}: ${this.view.length} of ${this.draft.rows.length}`);
    };
    const viewRow = (h: RuleHost): HTMLElement => {
      const uses = hl.ruleCount(h.name);
      const usedBy = uses ? mk(plural(uses, 'rule'), () => showRules(h.name), 'ref', { title: `Show the rules that mention ${h.name}` }) : el(d, 'span', { class: 'muted' }, ['not used']);
      const edit = mk('Edit', () => {
        const e = editRow(h);
        tr.replaceWith(e);
        (e.querySelector('input') as HTMLElement).focus();
      }, '', { 'data-act': 'rs-hl-edit', 'aria-label': `Edit ${h.name}`, disabled: ro ? '' : null });
      let armed = false;
      const del = mk('Delete', () => {
        if (!armed && uses) {
          armed = true;
          del.textContent = 'Delete: press again';
          del.title = `${plural(uses, 'rule')} name ${h.name}: they keep the name, without the list’s address`;
          return;
        }
        done(hl.set(h.name, null, false), `Deleted ${h.name} from the list`);
      }, 'danger', { 'data-act': 'rs-hl-delete', 'aria-label': `Delete ${h.name} from the list`, disabled: ro ? '' : null });
      const tr = el(d, 'tr', { 'data-host': h.name }, [
        el(d, 'td', { class: 'mono rs-hl-name' }, [h.name]),
        el(d, 'td', { class: 'mono rs-hl-ip' }, [h.ip]),
        el(d, 'td', { class: 'rs-hl-desc' }, [h.description || '']),
        el(d, 'td', { class: 'rs-hl-uses' }, [usedBy]),
        el(d, 'td', { class: 'rs-hl-acts' }, [edit, del]),
      ]);
      return tr;
    };
    const editRow = (h: RuleHost): HTMLElement => {
      const name = field('mono', `Name of ${h.name}`, h.name, '64');
      const ip = field('mono', `Address of ${h.name}`, h.ip, '64');
      const desc = field('', `Description of ${h.name}`, h.description || '', '500');
      const save = (): void => ask(h.name, { name: name.value.trim(), ip: ip.value.trim(), ...(desc.value.trim() ? { description: desc.value.trim() } : {}) }, `Changed ${h.name}`);
      const back = (): void => {
        const v = viewRow(h);
        tr.replaceWith(v);
        (v.querySelector('[data-act="rs-hl-edit"]') as HTMLElement).focus();
      };
      for (const f of [name, ip, desc]) {
        f.addEventListener('keydown', (e) => {
          if (e.key === 'Enter') {
            e.preventDefault();
            save();
          } else if (e.key === 'Escape') {
            e.preventDefault();
            e.stopPropagation(); // the row's edit ends, the panel stays
            back();
          }
        });
      }
      const tr = el(d, 'tr', { 'data-host': h.name, class: 'rs-hl-editing' }, [
        el(d, 'td', {}, [name]),
        el(d, 'td', {}, [ip]),
        el(d, 'td', {}, [desc]),
        el(d, 'td', { class: 'rs-hl-uses' }, [plural(hl.ruleCount(h.name), 'rule')]),
        el(d, 'td', { class: 'rs-hl-acts' }, [mk('Save', save, 'primary', { 'data-act': 'rs-hl-save' }), mk('Cancel', back)]),
      ]);
      return tr;
    };
    for (const h of hosts) tb.appendChild(viewRow(h));
    if (!hosts.length) tb.appendChild(el(d, 'tr', {}, [el(d, 'td', { colspan: '5', class: 'help' }, ['No hosts yet: type one in the row below, or add them from the model.'])]));
    table.appendChild(tb);
    // the add row, under the columns it fills
    const nn = field('mono', 'Name of the new host', '', '64', 'name, e.g. WEB01');
    const ni = field('mono', 'Address of the new host', '', '64', 'address or prefix');
    const nd = field('', 'Description of the new host', '', '500', 'description (optional)');
    const addOne = (): void => {
      const h: RuleHost = { name: nn.value.trim(), ip: ni.value.trim(), ...(nd.value.trim() ? { description: nd.value.trim() } : {}) };
      const bad = hl.problem(-1, h);
      if (bad) {
        msg.textContent = bad;
        return;
      }
      if (!hl.add(h)) {
        msg.textContent = 'The host list refused it.';
        return;
      }
      done(0, `Added ${h.name}`);
    };
    for (const f of [nn, ni, nd]) {
      f.disabled = !!ro;
      f.addEventListener('keydown', (e) => {
        if (e.key === 'Enter') {
          e.preventDefault();
          addOne();
        }
      });
    }
    table.appendChild(el(d, 'tfoot', {}, [el(d, 'tr', { class: 'rs-hl-add' }, [el(d, 'td', {}, [nn]), el(d, 'td', {}, [ni]), el(d, 'td', {}, [nd]), el(d, 'td', {}), el(d, 'td', {}, [mk('Add host', addOne, 'primary', { disabled: ro ? '' : null })])])]));
    body.appendChild(el(d, 'div', { class: 'rs-hl-scroll' }, [table]));
    body.appendChild(confirmBox);

    // ---- add from the model: search, tick, add (R2-10: grouped by device, a name per pick that the list does not have)
    // (an address the list has under any name is not offered again: the model's suggestions leave out only name + address)
    const listedIps = new Set(hosts.map((x) => x.ip.trim().toLowerCase().replace(/\/(32|128)$/, '')));
    const sugg = hl.suggestions().filter((x) => !listedIps.has(x.ip.toLowerCase()));
    const nets = (hl.networks ? hl.networks() : []).filter((n) => !listedIps.has(n.cidr.toLowerCase()));
    if (sugg.length || nets.length) {
      type Pick = { key: string; group: string; label: string; ip: string; base: string; alt: string };
      const picks: Pick[] = [];
      const ifaces = new Map<string, number>();
      for (const x of sugg) ifaces.set(x.device, (ifaces.get(x.device) || 0) + 1);
      for (const x of sugg) picks.push({ key: `d\u0000${x.device}\u0000${x.iface}\u0000${x.ip}`, group: x.name === x.device ? x.device : `${x.device} (${x.name})`, label: `${x.iface || 'address'} · ${x.ip}`, ip: x.ip, base: x.name, alt: `${x.name}-${x.iface || x.ip}` });
      for (const n of nets) picks.push({ key: `n\u0000${n.name}`, group: 'Networks', label: `${n.name} · ${n.cidr}`, ip: n.cidr, base: n.name, alt: `${n.name}-net` });
      const chosen = new Set<string>();
      /** The names the ticked picks get: the device's name when it is free and only one of its addresses is ticked, else name-interface. */
      const namesOf = (): Map<string, string> => {
        const out = new Map<string, string>();
        const used = new Set(taken);
        const perBase = new Map<string, number>();
        for (const p of picks) if (chosen.has(p.key)) perBase.set(p.base, (perBase.get(p.base) || 0) + 1);
        for (const p of picks) {
          if (!chosen.has(p.key)) continue;
          let n = perBase.get(p.base) === 1 && !used.has(p.base.toLowerCase()) ? p.base : p.alt;
          for (let k = 2; used.has(n.toLowerCase()); k++) n = `${p.alt}-${k}`;
          used.add(n.toLowerCase());
          out.set(p.key, n);
        }
        return out;
      };
      const sec = el(d, 'section', { class: 'rs-hl-pick', 'aria-labelledby': 'rs-hl-pick-h' });
      sec.appendChild(el(d, 'h4', { class: 'rs-hl-h', id: 'rs-hl-pick-h' }, ['Add from the model']));
      sec.appendChild(el(d, 'p', { class: 'help' }, ['The model’s devices with their interface addresses' + (nets.length ? ', and its networks' : '') + '. Tick one or several: each is added with its address. Addresses already in the list are not offered.']));
      const find = el(d, 'input', { type: 'search', class: 'rs-search rs-hl-find', 'aria-label': 'Find a device, interface or address', placeholder: 'Find a device, interface or address…', autocomplete: 'off' }) as HTMLInputElement;
      const list = el(d, 'div', { class: 'rs-hl-picklist', role: 'group', 'aria-label': 'Devices and addresses' });
      const addBtn = mk('Add the ticked hosts', () => {
        const names = namesOf();
        const add = picks.filter((p) => chosen.has(p.key)).map((p) => ({ name: names.get(p.key) as string, ip: p.ip }));
        if (!add.length) return;
        const n = hl.addMany ? hl.addMany(add) : add.filter((h) => hl.add(h)).length;
        done(n ? 0 : null, `Added ${plural(n, 'host')}: ${add.slice(0, 4).map((h) => h.name).join(', ')}${add.length > 4 ? ', …' : ''}`);
      }, 'primary', { 'data-act': 'rs-hl-addpicked', disabled: '' });
      const clear = mk('Clear ticks', () => {
        chosen.clear();
        draw();
      });
      const count = el(d, 'span', { class: 'rs-hl-count', role: 'status' });
      const draw = (): void => {
        list.textContent = '';
        const f = find.value.trim().toLowerCase();
        const names = namesOf();
        let shown = 0;
        let group = '';
        let ul: HTMLElement | null = null;
        for (const p of picks) {
          if (f && (p.group + ' ' + p.label).toLowerCase().indexOf(f) < 0 && !chosen.has(p.key)) continue;
          if (++shown > 200) continue;
          if (p.group !== group) {
            group = p.group;
            ul = el(d, 'ul', { class: 'rs-hl-plist', 'aria-label': group });
            list.appendChild(el(d, 'div', { class: 'rs-hl-pgroup' }, [el(d, 'div', { class: 'rs-hl-pdev mono' }, [group, el(d, 'span', { class: 'muted' }, [p.group === 'Networks' ? '' : ` · ${plural(ifaces.get(p.key.split('\u0000')[1]) || 0, 'address', 'addresses')}`])]), ul]));
          }
          const id = 'rs-hl-p' + picks.indexOf(p);
          const cb = el(d, 'input', { type: 'checkbox', id, 'data-pick': p.key, ...(ro ? { disabled: '' } : {}) }) as HTMLInputElement;
          cb.checked = chosen.has(p.key);
          cb.addEventListener('change', () => {
            if (cb.checked) chosen.add(p.key);
            else chosen.delete(p.key);
            draw();
            const again = list.querySelector(`#${id}`) as HTMLElement | null;
            if (again) again.focus();
          });
          const as = names.get(p.key);
          (ul as HTMLElement).appendChild(el(d, 'li', {}, [el(d, 'label', { class: 'rs-chk', for: id }, [cb, ' ', el(d, 'span', { class: 'mono' }, [p.label]), as ? el(d, 'span', { class: 'rs-hl-as' }, [' → ', el(d, 'span', { class: 'mono' }, [as])]) : ''])]));
        }
        if (shown > 200) list.appendChild(el(d, 'p', { class: 'muted' }, [`…and ${shown - 200} more: narrow the search.`]));
        if (!shown) list.appendChild(el(d, 'p', { class: 'muted' }, ['Nothing matches.']));
        count.textContent = chosen.size ? `${plural(chosen.size, 'host')} ticked` : '';
        addBtn.disabled = !!ro || chosen.size === 0;
        addBtn.textContent = chosen.size ? `Add ${plural(chosen.size, 'host')}` : 'Add the ticked hosts';
      };
      find.addEventListener('input', draw);
      sec.appendChild(find);
      sec.appendChild(list);
      sec.appendChild(el(d, 'div', { class: 'rs-form' }, [addBtn, clear, count]));
      body.appendChild(sec);
      draw();
    }

    // ---- names the rules use that the list does not have
    const ix = this.hostIx();
    const unlisted: RuleHost[] = [];
    const seen = new Set<string>();
    for (const r of this.draft.rows) {
      for (const col of ['s-host', 'd-host'] as const) {
        const m = hostMark(this.h.spec.kind, asRulesetRow(r.id, r.cells), col, ix);
        if (!m || m.kind !== 'plain') continue;
        const h = hostFromCell(this.h.spec.kind, asRulesetRow(r.id, r.cells), col);
        if (!h || seen.has(h.name.toLowerCase())) continue;
        seen.add(h.name.toLowerCase());
        unlisted.push(h);
        if (unlisted.length >= 50) break;
      }
      if (unlisted.length >= 50) break;
    }
    if (unlisted.length) {
      body.appendChild(el(d, 'h4', { class: 'rs-hl-h' }, [`Named in the rules, not in the list (${unlisted.length})`]));
      const ul = el(d, 'ul', { class: 'rs-hl-sug' });
      for (const h of unlisted) {
        const why = h.ip ? hl.problem(-1, h) : 'no address is written beside it: add it in the row above with its address';
        const b = mk('Add to list', () => done(hl.add(h) ? 0 : null, `Added ${h.name}`), '', { disabled: ro || why ? '' : null, title: why || null });
        ul.appendChild(el(d, 'li', {}, [el(d, 'span', { class: 'mono' }, [h.name]), el(d, 'span', { class: 'help' }, [' ' + (h.ip || 'no address written') + ' ']), b]));
      }
      body.appendChild(ul);
    }
    const rowsOnly = el(d, 'button', { type: 'button', class: 'mini', 'data-act': 'rs-rowhosts', title: 'Rename a host or change an address in the rows of this editor only, previewed, kept in the draft' }, ['Rename inside these rows only…']);
    rowsOnly.addEventListener('click', () => {
      this.sheet = null;
      this.open('hosts');
    });
    body.appendChild(el(d, 'p', { class: 'rs-hl-more' }, [rowsOnly]));
  }

  private legendSheet(body: HTMLElement): void {
    const d = this.h.doc;
    const t = el(d, 'table', { class: 'rs-legend' }, [el(d, 'thead', {}, [el(d, 'tr', {}, ['Field', 'What it means', 'Values', 'Empty', 'Example'].map((x) => el(d, 'th', { scope: 'col' }, [x])))])]);
    const tb = el(d, 'tbody');
    const ex = LEGEND_EXAMPLES[this.h.spec.kind];
    body.appendChild(el(d, 'p', { class: 'rs-keys' }, ['Keys: Tab and Shift+Tab move from cell to cell, as in Excel. F6 and Shift+F6 move between the toolbar, the table, an open panel and the footer. Enter or F2 edits a cell, Esc cancels. F8 goes to the next problem. Shift+F10 or the menu key opens the row’s menu (Insert, Duplicate, Delete).']));
    for (const c of this.h.spec.columns) tb.appendChild(el(d, 'tr', {}, [el(d, 'th', { scope: 'row', class: c.mono ? 'mono' : '' }, [c.id]), el(d, 'td', {}, [c.legend.meaning]), el(d, 'td', {}, [c.legend.values]), el(d, 'td', {}, [c.legend.empty]), el(d, 'td', { class: 'mono' }, [ex[c.id] || (c.id === 'id' ? this.h.spec.idPrefix + '1' : '')])]));
    t.appendChild(tb);
    body.appendChild(t);
  }

  private filtersSheet(body: HTMLElement): void {
    const d = this.h.doc;
    const colSel = el(d, 'select', { 'aria-label': 'Column to filter' }, this.h.spec.columns.map((c) => el(d, 'option', { value: c.id }, [c.id]))) as HTMLSelectElement;
    const text = el(d, 'input', { type: 'text', 'aria-label': 'The cell contains…', placeholder: 'the cell contains…' }) as HTMLInputElement;
    const add = el(d, 'button', { type: 'button', class: 'mini' }, ['Add filter']);
    const go = (): void => {
      const v = text.value.trim();
      if (!v) return;
      this.query.filters.push({ col: colSel.value, text: v });
      text.value = '';
      this.update();
    };
    add.addEventListener('click', go);
    text.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        e.preventDefault();
        go();
      }
    });
    body.appendChild(el(d, 'div', { class: 'rs-form' }, [colSel, text, add]));
    this.query.filters.forEach((f, k) => {
      const x = el(d, 'button', { type: 'button', class: 'mini', 'aria-label': `Remove the filter on ${f.col}` }, ['×']);
      x.addEventListener('click', () => {
        this.query.filters.splice(k, 1);
        this.update();
      });
      body.appendChild(el(d, 'div', { class: 'rs-chip' }, [`${f.col} contains “${f.text}” `, x]));
    });
  }

  private reviewSheet(body: HTMLElement): void {
    const d = this.h.doc;
    body.appendChild(el(d, 'p', {}, ['Nothing is in the model until Apply; Apply is one undo step.']));
    body.appendChild(renderPlan(d, planBetween(this.h.spec, this.draft.base, this.draft.rows), { lead: `${this.h.spec.title}:` }));
    if (this.twin && this.twin.editCount) body.appendChild(renderPlan(d, planBetween(this.twin.spec, this.twin.base, this.twin.rows), { lead: `${this.twin.spec.title} (changed by the hosts view):` }));
  }

  private confirmSheet(body: HTMLElement, foot: HTMLElement): void {
    const d = this.h.doc;
    const keep = el(d, 'button', { type: 'button', class: 'mini' }, ['Keep editing']);
    const drop = el(d, 'button', { type: 'button', class: 'mini danger' }, [`Discard ${plural(this.edits(), 'edit')}`]);
    keep.addEventListener('click', () => this.close());
    drop.addEventListener('click', () => closeDialogWith(this.root, 'cancel'));
    body.appendChild(el(d, 'p', {}, [`The draft has ${plural(this.edits(), 'edit')} that are not in the model. Discarding leaves the model as it is.`]));
    foot.appendChild(keep);
    foot.appendChild(drop);
  }

  private pasteSheet(body: HTMLElement, foot: HTMLElement): void {
    const d = this.h.doc;
    const p = this.pending;
    if (!p) return;
    const only = el(d, 'button', { type: 'button', class: 'mini' }, ['Paste into the existing rows only']);
    const more = el(d, 'button', { type: 'button', class: 'mini primary' }, [`Also add ${plural(p.plan.overflow.length, 'row')}`]);
    only.addEventListener('click', () => this.finishPaste(p.plan, false));
    more.addEventListener('click', () => this.finishPaste(p.plan, true));
    body.appendChild(el(d, 'p', {}, [`The pasted text has ${plural(p.plan.overflow.length, 'row')} more than the rows from the active one down. Add them as new rows (blank ids are assigned), or paste only what fits?`]));
    foot.appendChild(only);
    foot.appendChild(more);
  }

  private detailSheet(body: HTMLElement): void {
    const d = this.h.doc;
    const id = this.grid.position.id;
    const row = this.draft.rows.find((r) => r.id === id);
    if (!row) return;
    body.appendChild(el(d, 'p', { class: 'muted' }, [`All fields of ${row.id}, one under the other. A change goes into the draft when you leave the field.`]));
    const ro = !!this.h.readOnly;
    for (const c of this.h.spec.columns) {
      const fid = 'rs-d-' + c.id;
      const cur = cellOf(row, c.id);
      let f: HTMLInputElement | HTMLSelectElement;
      if (c.kind === 'enum' && c.values) {
        const s = el(d, 'select', { id: fid }, [el(d, 'option', { value: '' }, ['(empty)'])].concat(c.values.map((v) => el(d, 'option', { value: v }, [v])))) as HTMLSelectElement;
        s.value = cur;
        f = s;
      } else {
        const i = el(d, 'input', { type: 'text', id: fid, class: c.mono ? 'mono' : '', autocomplete: 'off' }) as HTMLInputElement;
        i.value = cur;
        f = i;
      }
      if (c.kind === 'id' || ro) f.disabled = true;
      f.addEventListener('change', () => {
        this.draft.setCell(row.id, c.id, f.value);
        this.update();
      });
      const p = this.draft.issueOf(row, c.id);
      body.appendChild(el(d, 'div', { class: 'rs-detail-row' }, [el(d, 'label', { for: fid, title: c.legend.meaning }, [c.id]), f, p ? el(d, 'span', { class: p.severity === 'error' ? 'rs-detail-bad' : 'rs-detail-warn' }, [(p.severity === 'error' ? '✖ ' : '⚠ ') + p.message]) : null]));
    }
  }

  /** Delete, Move to… and Bulk edit…: the scope first, with its count, then what will happen, then the act. */
  private scopeSheet(body: HTMLElement, foot: HTMLElement, kind: 'delete' | 'move' | 'bulk'): void {
    const d = this.h.doc;
    const scopes: Scope[] = kind === 'move' ? ['selected', 'filtered'] : ['selected', 'filtered', 'all'];
    const name = `rs-scope-${kind}`;
    let scope: Scope = this.selected.size ? 'selected' : 'filtered';
    const radios: HTMLInputElement[] = [];
    const box = el(d, 'div', { class: 'rs-scope', role: 'radiogroup', 'aria-label': 'Which rows' });
    const countOf = (s: Scope): number => this.ids(s).length;
    for (const s of scopes) {
      const r = el(d, 'input', { type: 'radio', name, value: s, id: `${name}-${s}` }) as HTMLInputElement;
      r.checked = s === scope;
      radios.push(r);
      r.addEventListener('change', () => {
        scope = s;
        draw();
      });
      box.appendChild(el(d, 'label', { class: 'rs-chk', for: `${name}-${s}` }, [r, ` ${s} (${countOf(s)})`]));
    }
    body.appendChild(box);
    const out = el(d, 'div', { class: 'rs-preview', role: 'status' });
    const form = el(d, 'div', { class: 'rs-form' });
    body.appendChild(form);
    body.appendChild(out);
    const actBtn = el(d, 'button', { type: 'button', class: 'mini ' + (kind === 'delete' ? 'danger' : 'primary') }, [kind === 'delete' ? 'Delete' : kind === 'move' ? 'Move' : 'Apply to the draft']) as HTMLButtonElement;
    const colSel = el(d, 'select', { 'aria-label': 'Column' }, this.h.spec.columns.filter((c) => c.kind !== 'id').map((c) => el(d, 'option', { value: c.id }, [c.id]))) as HTMLSelectElement;
    const opSel = el(d, 'select', { 'aria-label': 'What to do' }, [el(d, 'option', { value: 'set' }, ['set to']), el(d, 'option', { value: 'clear' }, ['clear']), el(d, 'option', { value: 'replace' }, ['replace a whole cell'])]) as HTMLSelectElement;
    const find = el(d, 'input', { type: 'text', 'aria-label': 'The cell is exactly', placeholder: 'cell is exactly…' }) as HTMLInputElement;
    const val = el(d, 'input', { type: 'text', 'aria-label': 'New value', placeholder: 'new value' }) as HTMLInputElement;
    const pos = el(d, 'input', { type: 'number', min: '1', max: String(Math.max(1, this.draft.rows.length)), value: '1', 'aria-label': 'Position', class: 'mono' }) as HTMLInputElement;
    if (kind === 'bulk') {
      for (const x of [colSel, opSel, find, val]) {
        x.addEventListener('input', () => draw());
        form.appendChild(x);
      }
    } else if (kind === 'move') {
      form.appendChild(el(d, 'label', {}, ['the first of them to position ', pos]));
      pos.addEventListener('input', () => draw());
    }
    foot.appendChild(actBtn);
    const op = (): BulkOp => (opSel.value === 'clear' ? { kind: 'clear' } : opSel.value === 'replace' ? { kind: 'replace', find: find.value, value: val.value } : { kind: 'set', value: val.value });
    const draw = (): void => {
      const ids = this.ids(scope);
      find.hidden = opSel.value !== 'replace';
      val.hidden = opSel.value === 'clear';
      let text = '';
      let ok = ids.length > 0 && !this.h.readOnly;
      if (kind === 'delete') {
        text = `${plural(ids.length, 'row')} (${scope}) will be deleted: ${ids.slice(0, 8).join(', ')}${ids.length > 8 ? ', …' : ''}.`;
      } else if (kind === 'move') {
        const p = Math.max(1, Math.floor(Number(pos.value) || 1));
        text = `${plural(ids.length, 'row')} (${scope}), keeping their relative order, will stand from position ${p} on.`;
        if (this.sorted) ok = false;
      } else {
        const pl = planBulk(this.draft, ids, colSel.value, op());
        text = `${scope}: ${plural(ids.length, 'row')} — ${plural(pl.changes.length, 'row')} will change, ${plural(pl.unchanged, 'row')} stay as they are${pl.invalid ? `, ${plural(pl.invalid, 'result')} would be invalid` : ''}.`;
        const sample = pl.changes.slice(0, 6).map((c) => `${c.id}: “${c.before}” → “${c.after}”`).join('; ');
        if (sample) text += ' ' + sample + (pl.changes.length > 6 ? '; …' : '');
        ok = ok && pl.changes.length > 0;
      }
      out.textContent = text;
      actBtn.disabled = !ok;
    };
    actBtn.addEventListener('click', () => {
      const ids = this.ids(scope);
      if (kind === 'delete') {
        const n = this.draft.remove(ids);
        this.say(`${plural(n, 'row')} deleted from the draft`);
      } else if (kind === 'move') {
        this.draft.moveTo(ids, Math.floor(Number(pos.value) || 1));
        this.say(`${plural(ids.length, 'row')} moved`);
      } else {
        const o = op();
        const pl = planBulk(this.draft, ids, colSel.value, o);
        this.draft.setColumn(pl.changes.map((c) => c.id), colSel.value, o.kind === 'clear' ? '' : o.kind === 'set' ? o.value : o.value);
        this.say(`${plural(pl.changes.length, 'row')} changed in the draft`);
      }
      this.close();
      this.update();
    });
    draw();
    void radios;
  }

  // ------------------------------------------------------------ hosts

  private hostLists(): HostList[] {
    const out: HostList[] = [{ kind: this.h.spec.kind, rows: this.draft.rows }];
    if (this.twin) out.push({ kind: this.twin.spec.kind, rows: this.twin.rows });
    return out;
  }

  private hostEnv(): HostEnv {
    if (this.h.hosts) return this.h.hosts;
    const ctx = this.h.ctx;
    return { ref: (t) => (ctx && ctx.host ? ctx.host(t) : null), owners: () => [] };
  }

  /** Write a plan into the draft(s) as ONE step: an Undo takes it back from both rulesets. */
  private applyHostPlan(plan: HostPlan, what: string): void {
    if (!plan.changes.length || this.h.readOnly) return;
    const tag = {};
    this.draft.replaceAll(applyChanges(this.h.spec.kind, this.draft.rows, plan.changes), tag);
    if (this.twin) this.twin.replaceAll(applyChanges(this.twin.spec.kind, this.twin.rows, plan.changes), tag);
    this.say(`${what}: ${plural(plan.changes.length, 'cell')} changed in the draft`);
    this.update();
    this.renderSheet();
  }

  /** What a plan would do, per ruleset, as the shared plan view; refusals and notes above it. */
  private hostPreview(plan: HostPlan): HTMLElement {
    const d = this.h.doc;
    const box = el(d, 'div', { class: 'rs-preview', role: 'status', 'data-rs-hosts-preview': '' });
    for (const r of plan.refused) box.appendChild(el(d, 'p', { class: 'rs-refused' }, ['Not possible: ' + r]));
    for (const n of plan.notes) box.appendChild(el(d, 'p', { class: 'muted' }, [n]));
    if (!plan.changes.length) {
      if (!plan.refused.length) box.appendChild(el(d, 'p', { class: 'muted' }, ['Nothing chosen yet.']));
      return box;
    }
    const drafts: Draft[] = this.twin ? [this.draft, this.twin] : [this.draft];
    for (const dr of drafts) {
      if (!plan.changes.some((c) => c.kind === dr.spec.kind)) continue;
      box.appendChild(renderPlan(d, planBetween(dr.spec, dr.rows, applyChanges(dr.spec.kind, dr.rows, plan.changes)), { lead: `${dr.spec.title}:`, cap: 40 }));
    }
    return box;
  }

  private hostsSheet(body: HTMLElement): void {
    const d = this.h.doc;
    const lists = this.hostLists();
    const env = this.hostEnv();
    const uses = hostUsage(lists, env);
    const ro = !!this.h.readOnly;
    body.appendChild(el(d, 'p', { class: 'muted' }, [
      `The hosts named in ${lists.map((l) => (l.kind === 'nat_rules' ? 'the NAT rules' : 'the communication matrix')).join(' and ')} of ${this.h.device}. Rename host changes names only, Change address changes address cells only; each is previewed first and goes into the draft as one step (Undo takes it back, Apply writes it). A host is never merged with another by its name or its address alone.`,
    ]));
    // the list of hosts
    const find = el(d, 'input', { type: 'search', id: 'rs-hosts-find', class: 'rs-search', 'aria-label': 'Find a host', placeholder: 'Find a host…', autocomplete: 'off' }) as HTMLInputElement;
    const listBox = el(d, 'div', { class: 'rs-hosts-list', role: 'listbox', 'aria-label': 'Hosts' });
    const detail = el(d, 'div', { class: 'rs-hosts-detail', 'data-rs-hosts-detail': '' });
    const state = this.hostState;
    const shape = (a: AddrUse): string => (a.shape === 'exact' ? 'exact' : a.shape === 'prefix' ? 'prefix' : a.shape === 'any' ? 'ANY' : a.shape);
    const roleName = (a: AddrUse): string => ({ 's-ip': 'source address', 'd-ip': 'destination address', 'nat-ip': 'public NAT address', 'translation-ip': 'translation target' }[a.role]);
    const drawList = (): void => {
      while (listBox.firstChild) listBox.removeChild(listBox.firstChild);
      const f = find.value.trim().toLowerCase();
      const shown = uses.filter((u) => !f || u.label.toLowerCase().indexOf(f) >= 0 || u.addresses.some((a) => a.value.toLowerCase().indexOf(f) >= 0));
      for (const u of shown.slice(0, 200)) {
        const n = u.rows.communication_matrix.length + u.rows.nat_rules.length;
        const b = el(d, 'button', { type: 'button', role: 'option', class: 'rs-host' + (state.label === u.label ? ' on' : ''), 'aria-selected': state.label === u.label ? 'true' : 'false', 'data-host': u.label }, [
          el(d, 'span', { class: 'mono' }, [u.label]),
          ` · ${plural(n, 'row')}${u.model ? ' · ' + u.model.kind : ''}${u.conflict ? ' · conflict' : ''}`,
        ]);
        b.addEventListener('click', () => {
          state.label = u.label;
          state.pick = new Set();
          drawList();
          drawDetail();
        });
        listBox.appendChild(b);
      }
      if (shown.length > 200) listBox.appendChild(el(d, 'p', { class: 'muted' }, [`…and ${shown.length - 200} more: narrow the search.`]));
      if (!shown.length) listBox.appendChild(el(d, 'p', { class: 'muted' }, [uses.length ? 'No host matches.' : 'No row names a host yet.']));
    };
    const drawDetail = (): void => {
      while (detail.firstChild) detail.removeChild(detail.firstChild);
      const u = uses.find((x) => x.label === state.label);
      if (!u) {
        detail.appendChild(el(d, 'p', { class: 'muted' }, ['Choose a host to see where it is used.']));
        return;
      }
      detail.appendChild(el(d, 'h4', {}, [u.label]));
      detail.appendChild(el(d, 'p', {}, [`Used in ${plural(u.rows.communication_matrix.length, 'matrix row')}${this.twin || this.h.spec.kind === 'nat_rules' ? ` and ${plural(u.rows.nat_rules.length, 'NAT rule')}` : ''}${u.model ? `; the model's ${u.model.kind}${u.model.addresses ? ' with ' + u.model.addresses.join(', ') : u.model.cidr ? ' ' + u.model.cidr : ''}` : '; a free label'}.`]));
      if (u.conflict) detail.appendChild(el(d, 'p', { class: 'rs-refused', role: 'alert', 'data-rs-conflict': '' }, ['Conflict: ' + u.conflict]));
      // Rename host
      const nn = el(d, 'input', { type: 'text', id: 'rs-host-new', class: 'mono', 'aria-label': 'New name', placeholder: 'new name', value: state.rename, maxlength: '200' }) as HTMLInputElement;
      const rpv = el(d, 'div', {});
      const rb = el(d, 'button', { type: 'button', class: 'mini primary', 'data-rs': 'host-rename' }, ['Rename host in the draft']) as HTMLButtonElement;
      const drawRename = (): void => {
        state.rename = nn.value;
        const pl = planRename(lists, env, u.label, nn.value);
        while (rpv.firstChild) rpv.removeChild(rpv.firstChild);
        if (nn.value.trim() !== '') rpv.appendChild(this.hostPreview(pl));
        rb.disabled = ro || !pl.changes.length;
        rb.onclick = () => {
          state.rename = '';
          this.applyHostPlan(pl, `Renamed ${u.label}`);
        };
      };
      nn.addEventListener('input', drawRename);
      detail.appendChild(el(d, 'fieldset', { class: 'rs-fs' }, [el(d, 'legend', {}, ['Rename host (names only; addresses stay)']), el(d, 'div', { class: 'rs-form' }, [nn, rb]), rpv]));
      // Change address
      const fs = el(d, 'fieldset', { class: 'rs-fs' }, [el(d, 'legend', {}, ['Change address (address cells only; names stay)'])]);
      if (!u.addresses.length) fs.appendChild(el(d, 'p', { class: 'muted' }, ['No row writes an address next to this host.']));
      const keyOf = (a: AddrUse): string => `${a.role}\u0000${a.value}`;
      for (const a of u.addresses) {
        const id = `rs-addr-${u.addresses.indexOf(a)}`;
        const cb = el(d, 'input', { type: 'checkbox', id, 'data-addr': keyOf(a) }) as HTMLInputElement;
        cb.checked = state.pick.has(keyOf(a));
        cb.addEventListener('change', () => {
          if (cb.checked) state.pick.add(keyOf(a));
          else state.pick.delete(keyOf(a));
          drawAddr();
        });
        fs.appendChild(el(d, 'label', { class: 'rs-chk', for: id }, [cb, ' ', el(d, 'span', { class: 'mono' }, [a.value]), ` · ${roleName(a)} · ${shape(a)} · ${plural(a.cells.length, 'cell')}`]));
      }
      const na = el(d, 'input', { type: 'text', id: 'rs-addr-new', class: 'mono', 'aria-label': 'New address', placeholder: 'new address', value: state.addr, maxlength: '64' }) as HTMLInputElement;
      const apv = el(d, 'div', {});
      const ab = el(d, 'button', { type: 'button', class: 'mini primary', 'data-rs': 'host-address' }, ['Change address in the draft']) as HTMLButtonElement;
      const drawAddr = (): void => {
        state.addr = na.value;
        const chosen = u.addresses.filter((a) => state.pick.has(keyOf(a)));
        while (apv.firstChild) apv.removeChild(apv.firstChild);
        const pl = planAddress(lists, chosen, na.value);
        if (chosen.length) apv.appendChild(this.hostPreview(pl));
        ab.disabled = ro || !pl.changes.length;
        ab.onclick = () => {
          state.addr = '';
          state.pick = new Set();
          this.applyHostPlan(pl, 'Changed an address');
        };
      };
      na.addEventListener('input', drawAddr);
      if (u.addresses.length) fs.appendChild(el(d, 'div', { class: 'rs-form' }, [na, ab]));
      fs.appendChild(apv);
      detail.appendChild(fs);
      drawRename();
      drawAddr();
    };
    find.addEventListener('input', drawList);
    body.appendChild(find);
    body.appendChild(el(d, 'div', { class: 'rs-hosts' }, [listBox, detail]));
    // proposed matches for host cells that hold only an address
    const props = proposeMatches(lists, env);
    if (props.length) body.appendChild(this.matchesBox(props, lists, env));
    drawList();
    drawDetail();
  }

  /** The hosts view's selection, kept while its panel is drawn again. */
  private hostState: { label: string; pick: Set<string>; rename: string; addr: string } = { label: '', pick: new Set(), rename: '', addr: '' };

  /** Host cells that hold only an address: each gets the devices that hold it; the person ticks the ones to change. */
  private matchesBox(props: Proposal[], lists: HostList[], _env: HostEnv): HTMLElement {
    const d = this.h.doc;
    void _env;
    const box = el(d, 'fieldset', { class: 'rs-fs', 'data-rs-matches': '' }, [el(d, 'legend', {}, [`Names for addresses (${props.length})`])]);
    box.appendChild(el(d, 'p', { class: 'muted' }, ['These host cells hold an address instead of a name. A model device that holds the address is proposed; nothing is preselected unless exactly one device holds it, and nothing changes until you tick it and confirm.']));
    const picks = props.map((p) => ({ p, on: false, name: p.candidates.length === 1 ? p.candidates[0] : '' }));
    const out = el(d, 'div', {});
    const pv = el(d, 'div', {});
    const go = el(d, 'button', { type: 'button', class: 'mini primary', 'data-rs': 'host-match' }, ['Use the ticked names in the draft']) as HTMLButtonElement;
    const redraw = (): void => {
      const chosen = picks.filter((x) => x.on).map((x) => ({ proposal: x.p, name: x.name }));
      const pl = planMatches(chosen);
      while (pv.firstChild) pv.removeChild(pv.firstChild);
      if (chosen.length) pv.appendChild(this.hostPreview(pl));
      go.disabled = !!this.h.readOnly || !pl.changes.length;
      go.onclick = () => this.applyHostPlan(pl, 'Named addresses');
    };
    picks.slice(0, 100).forEach((x, i) => {
      const id = `rs-match-${i}`;
      const cb = el(d, 'input', { type: 'checkbox', id, 'data-match': x.p.cell.id }) as HTMLInputElement;
      cb.addEventListener('change', () => {
        x.on = cb.checked;
        redraw();
      });
      const kids: Array<Node | string> = [cb, ` ${x.p.cell.id} ${x.p.cell.col}: `, el(d, 'span', { class: 'mono' }, [x.p.literal]), ' → '];
      if (x.p.candidates.length > 1) {
        const sel = el(d, 'select', { 'aria-label': `Which device holds ${x.p.literal}`, 'data-match-pick': x.p.cell.id }, [el(d, 'option', { value: '' }, ['choose…']), ...x.p.candidates.map((c) => el(d, 'option', { value: c }, [c]))]) as HTMLSelectElement;
        sel.addEventListener('change', () => {
          x.name = sel.value;
          redraw();
        });
        kids.push(sel, ' (several devices hold it: decide)');
      } else if (x.p.candidates.length === 1) kids.push(el(d, 'span', { class: 'mono' }, [x.p.candidates[0]]));
      else kids.push('no device in the model holds it: stays as it is');
      if (x.p.candidates.length === 0) cb.disabled = true;
      out.appendChild(el(d, 'label', { class: 'rs-chk', for: id }, kids));
    });
    if (props.length > 100) out.appendChild(el(d, 'p', { class: 'muted' }, [`…and ${props.length - 100} more after these are done.`]));
    box.appendChild(out);
    box.appendChild(pv);
    box.appendChild(el(d, 'div', { class: 'rs-form' }, [go]));
    void lists;
    redraw();
    return box;
  }

  // ------------------------------------------------------------ ending

  /** Esc, ×: the inner thing first (a cell edit, a panel), then the draft's question. */
  confirmCancel(): boolean {
    if (this.grid.isEditing) {
      this.grid.endEdit(true);
      return false;
    }
    if (this.grid.closeMenu()) return false;
    if (this.sheet) {
      this.close();
      return false;
    }
    if (this.reviewBox) {
      this.endReview();
      this.say('Import discarded: nothing changed');
      return false;
    }
    if (!this.moreMenu.hasAttribute('hidden')) {
      this.closeMore();
      this.moreButton.focus();
      return false;
    }
    if (this.edits() > 0) {
      this.open('confirm');
      return false;
    }
    return true;
  }

  private cancel(): void {
    if (this.confirmCancel()) closeDialogWith(this.root, 'cancel');
  }

  private apply(): void {
    if (this.h.readOnly) return;
    if (this.h.currentVersion() !== this.h.version) {
      this.message = 'The model changed since the editor opened: close it and open it again.';
      return this.update();
    }
    const edits = this.edits();
    if (!edits || this.draft.problemCounts().errors) return;
    if (this.twin && this.twin.problemCounts().errors > this.twinErrors) return;
    const both = !!this.twin && this.twin.editCount > 0;
    this.h.apply(this.draft.rows.slice(), `Edit ${both ? 'the rulesets' : this.h.spec.title.toLowerCase()} of ${this.h.device} (${plural(edits, 'change')})`, both && this.twin ? this.twin.rows.slice() : undefined);
    closeDialogWith(this.root, 'applied');
  }
}

/**
 * Open the editor; resolves 'applied' (the host wrote the rows), 'cancelled' (nothing was written), 'reload' (an import wrote
 * the model: open it again) or 'reload-hosts:<message>' (the host list changed: open it again on Edit hosts with the message).
 */
export async function openRulesetEditor(h: RulesetEditorHost): Promise<'applied' | 'cancelled' | 'reload' | `reload-hosts:${string}`> {
  const ed = new RulesetEditor(h);
  const answer = await h.dialog({
    title: `${h.spec.title} — ${h.device}`,
    body: [ed.root],
    buttons: [],
    className: 'ruleset-dialog',
    focus: '.rs-cell[tabindex="0"]',
    confirmCancel: () => ed.confirmCancel(),
  });
  // (before UX2 a host-list change came back as 'cancelled', so the editor never opened again over the new list)
  if (answer.indexOf('reload-hosts:') === 0) return answer as `reload-hosts:${string}`;
  return answer === 'applied' ? 'applied' : answer === 'reload' ? 'reload' : 'cancelled';
}
