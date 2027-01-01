/**
 * The ruleset editor: a full-window dialog over one device's ordered ruleset (the communication matrix or the NAT rules).
 * It works on a DRAFT (model/grid-draft.ts) and writes nothing until Apply, which hands the final rows to the host as ONE
 * model change (one undo step, one label); Cancel, Esc and × only drop the draft, so the YAML is untouched. While the dialog is
 * open its own Undo/Redo (Ctrl+Z/Y, the buttons) act on the draft and never reach the model's.
 *
 * Search, column filters and sorting make a VIEW over the rows: the authored order is never changed by them, and Move is
 * off while the view is sorted. Move to… and Bulk edit… name their scope (selected, filtered, all) with the row count
 * and show what they will do before they do it. Every delete of rows asks first in a small pop-up of the editor that
 * names them (askDelete); a confirmed delete takes them from the draft, and so from the table, as one undo step. Panels (Columns, Legend, Filters, Review, the scope panels, "Edit row…") open
 * inside the dialog, one at a time: `showDialog` has a single <dialog>, so nothing here opens a second one.
 * Model text reaches the page only as text nodes.
 */
import { GridColumn, RulesetSpec } from '../model/grid-columns';
import { BulkOp, Draft, GridRow, Scope, ViewQuery, cellOf, planBulk, scopeIds, viewOf } from '../model/grid-draft';
import { markInvisible } from '../model/doc-tree';
import { parseClipboard, planPaste, toClipboard } from '../model/grid-paste';
import type { HostDraft } from '../model/host-draft';
import { HostMark, RuleHost, SharedAddress, addressCellValue, hostFromCell, hostIdentity, hostMark, newHostListProblem, pairedAddressColumn, pairedHostColumn, suggestHosts } from '../model/host-list';
import { ModelAddresses, hostPicks } from '../model/host-picks';
import { planBetween } from '../model/rule-plan';
import { ImportedTable } from '../model/ruleset-sheets';
import { planRulesetImport } from '../model/ruleset-import-plan';
import { renderReview } from './ruleset-review';
import { ICMP_TYPES, IPV6_HEADERS, IPV6_ROUTING_TYPES, icmpCodesOf, icmpNumber } from '../model/icmp-types';
import { LEGEND_EXAMPLES, RulesetDeviceCtx, RulesetRow, applies, asciiUpper, parseEnum, P_TYPES } from '../model/ruleset';
import type { FilterGroup } from '../model/net-policy';
import { natHostDefaults, newRuleCells, pickedCells, placesFromGroup } from '../model/rule-suggest';
import { valueHelp } from '../model/ruleset-values';
import { asRulesetRow } from '../model/grid-columns';
import { DialogOpts, closeDialogWith } from './dialogs';
import { el, icon } from './dom';
import { renderHostDiff, renderPlan } from './plan-view';
import { GridCommand, GridHost, RowMark, RulesetGrid } from './ruleset-grid';
import { HostPanelRow, HostsPanel, HostsPanelHost } from './ruleset-hosts';
import { Suggestion } from './suggest';

/** The connections of a communication matrix's rows: what is modelled, and what one press creates (the app answers from analysis/implied.ts). */
export interface RowConnections {
  /** the row's state as the model has it: `new` is the editor's own (created with this draft) */
  stateOf(row: GridRow): { state: 'modelled' | 'auto' | 'none' | 'no'; text: string; ref?: string };
  /** the relations these rows make, in words, rows of the same traffic together: what the preview lists and Apply writes */
  plan(rows: GridRow[]): Array<{ text: string; rows: string[] }>;
  /**
   * Write the relations of these rows into the model now, as one undo step of the model (the draft has no edits): the
   * ruleset's rows as the model has them after it and what was written, in words; or why not.
   */
  create(rows: string[]): { rows: GridRow[]; text: string } | string;
  /** close the editor and show a relation or an automatic connection in the Logical view */
  show(ref: string): void;
}

export interface RulesetEditorHost {
  /** the matrix's connection marks (none: no mark column, as for the NAT rules) */
  connections?: RowConnections;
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
  /** the filter groups of the device's policy: what a row's group says about its places (model/rule-suggest.ts) */
  groups?: readonly FilterGroup[];
  /**
   * The host list as a part of the draft (model/host-draft.ts): the editor calls it once with its rows' draft, uses the
   * result's `undo` / `redo` / `editCount` instead of the rows' own, and writes with `applyAll`.
   */
  hostDraft(rules: Draft): HostDraft;
  /** the model's addresses, for "Add from the model" */
  modelAddresses(): ModelAddresses;
  /** Write the rows, the host list, other devices' renames and the relations of the rows `relationsFor` as ONE undo step; why not, or null when written. */
  applyAll(rows: GridRow[], hosts: HostDraft, label: string, relationsFor: string[]): string | null;
  /**
   * Export… / Import… of the toolbar (the rule exchange: CSV and XLSX, import also XLSM). `panel` returns the element the editor shows in its
   * sheet area (one panel at a time, Esc closes it): it owns its own steps and calls `close('done', message)` when finished (the
   * panel closes, the message is announced) or `close('reload', message)` after writing rows into the model: the editor then closes
   * and the host opens it again over the new rows. Import… is offered only when the editor is not read only and the draft has no edits.
   */
  exchange?: { panel(which: 'export' | 'import', selectedIds: string[], close: (result: 'reload' | 'done', message?: string) => void, review?: (table: ImportedTable, notes: string[]) => void): HTMLElement };
  dialog(opts: DialogOpts): Promise<string>;
}

/** the panels; Legend takes the editor's body (`PAGE_SHEETS`), the others dock at its right (Hosts… the widest) */
type Sheet = 'hostlist' | 'bulk' | 'move' | 'columns' | 'legend' | 'filters' | 'review' | 'confirm' | 'detail' | 'paste' | 'exchange' | 'relations';

/** 4312 as "4,312" (the count under the search). */
const thousands = (n: number): string => String(n).replace(/\B(?=(\d{3})+(?!\d))/g, ',');

const plural = (n: number, one: string, many = one + 's'): string => `${n} ${n === 1 ? one : many}`;

/** Panels that are a task of their own (nothing in them acts on the rows shown): they take the editor's body instead of the grid. */
const PAGE_SHEETS: ReadonlySet<string> = new Set(['legend']);

/** The toolbar button that opens each panel (its aria-expanded follows the panel). */
const SHEET_BUTTON: { [s: string]: string } = { filters: 'filters', columns: 'columns', hostlist: 'hosts', review: 'review', bulk: 'bulk', move: 'move', relations: 'relations' };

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
  /** the host list, and what a host's rename changes in the model's other rulesets; its Undo and Redo are the editor's */
  private readonly hosts: HostDraft;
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
  private hostsPanel: HostsPanel | null = null;
  /** the table shows only the rules that name this host (a click in the Hosts panel) */
  private onlyHost: string | null = null;
  /** the rows whose relation this draft creates (their mark was pressed): a step of the draft like any edit */
  private creating: ReadonlySet<string> = new Set();
  private creatingPast = new Map<object, { before: ReadonlySet<string>; after: ReadonlySet<string> }>();
  private marks = new WeakMap<GridRow, ReturnType<RowConnections['stateOf']>>();
  /** the model's version the draft is of: the one the editor opened on, or the one its own Create relation wrote */
  private version: number;
  /** the table shows only the rows whose traffic is not modelled */
  private onlyUnmodelled = false;
  private pickCache: { ix: object; picks: ReturnType<typeof hostPicks> } | null = null;
  private addresses: ModelAddresses | null = null;
  private moreMenu!: HTMLElement;
  private moreButton!: HTMLButtonElement;
  private selbar!: HTMLElement;
  private selCount!: HTMLElement;
  private lastLive = '';
  /** closes the open delete question without deleting (null: none is open) */
  private popup: (() => void) | null = null;
  private pending: { rows: string[][]; plan: ReturnType<typeof planPaste> } | null = null;
  private message = '';

  constructor(private readonly h: RulesetEditorHost) {
    this.version = h.version;
    this.draft = new Draft(h.spec, h.rows, h.elsewhere, h.ctx);
    // (from here on the marks of the host cells follow the draft: its hosts, its rows and the other rulesets as it leaves them)
    this.hosts = h.hostDraft(this.draft);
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

  // ------------------------------------------------------------ the hosts

  private markFull(row: GridRow, col: string): HostMark | null {
    if (col !== 's-host' && col !== 'd-host') return null;
    return hostMark(this.h.spec.kind, asRulesetRow(row.id, row.cells), col, this.hosts.index);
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

  /** The hosts and addresses a host or address cell offers while the person types (null: neither). */
  private hostSuggest(row: GridRow, col: GridColumn, filter: string): Suggestion[] | null {
    const isHost = col.id === 's-host' || col.id === 'd-host';
    const r = asRulesetRow(row.id, row.cells);
    // (an address column that pairs no host in this row, a NAT target for one, keeps its own suggestions)
    if (!isHost && !pairedHostColumn(this.h.spec.kind, r, col.id)) return null;
    const out: Suggestion[] = suggestHosts(this.hosts.choices(), this.h.spec.kind, r, col.id, filter).map((c) => {
      const own = c.cells.find((x) => x.col === col.id);
      return { value: own ? own.value : c.name, detail: isHost ? c.address : c.name, cells: c.cells };
    });
    const f = filter.trim().toLowerCase();
    const any: Suggestion[] = !f || 'any'.indexOf(f) === 0 ? [{ value: 'ANY', detail: 'any' }] : [];
    if (!isHost) return any.concat(out);
    // after the hosts: the other names a host cell may hold (interfaces, zones)
    const seen = new Set(any.concat(out).map((x) => x.value));
    return any.concat(out, this.h.suggest(col, filter).filter((x) => !seen.has(x.value)));
  }

  /** What setting a cell also says about empty cells of its row (model/rule-suggest.ts): a filter group's places, a NAT type's open end. */
  private alsoFills(row: GridRow, col: string, text: string): Array<{ col: string; value: string }> {
    if (!text.trim() || (col !== 'filter-group' && col !== 'nat-type')) return [];
    const next = asRulesetRow(row.id, { ...row.cells, [col]: text.trim() });
    const more: { [c: string]: string | undefined } = col === 'nat-type' ? natHostDefaults(next) : { ...placesFromGroup(this.h.groups || [], next) };
    return Object.keys(more).filter((c) => more[c]).map((c) => ({ col: c, value: more[c] as string }));
  }

  /** Set a cell and what it also says, as one step; the text says what else was filled ('' nothing). */
  private setWithFills(id: string, col: string, text: string): string {
    const row = this.draft.rows.find((r) => r.id === id);
    const more = row ? this.alsoFills(row, col, text) : [];
    if (!more.length || (row && cellOf(row, col) === text.trim())) {
      this.draft.setCell(id, col, text);
      return '';
    }
    this.draft.applyUpdates([{ id, col, value: text }].concat(more.map((x) => ({ id, ...x }))), []);
    return `${more.map((x) => `${x.col} set to ${x.value}`).join(', ')} too`;
  }

  /** A cell was edited: a host of the list also fills the empty address cell beside it, in the same step. What else was filled, in words. */
  private editCell(id: string, col: string, text: string): string {
    const row = this.draft.rows.find((r) => r.id === id);
    if (row && (col === 's-host' || col === 'd-host')) {
      const name = text.trim();
      const ix = this.hosts.index;
      const listed = ix.exact.get(name) || ix.aliases.get(name);
      const r = asRulesetRow(id, row.cells);
      const acol = pairedAddressColumn(this.h.spec.kind, r, col);
      // (another address is not overwritten: the cell's mark says so and offers the fix)
      const value = listed && acol && !cellOf(row, acol) ? addressCellValue(acol, listed.ip) : '';
      if (acol && value) {
        this.hosts.fill(id, [{ col, value: name }, { col: acol, value }]);
        return '';
      }
    }
    return this.setWithFills(id, col, text);
  }

  /** A new row; with one filter group on the device it starts in it (and in its places), as part of the same step. */
  private addRow(insert: () => string): string {
    const cells = this.h.spec.kind === 'communication_matrix' ? newRuleCells(this.h.groups || []) : {};
    const cols = Object.keys(cells);
    if (!cols.length) return insert();
    return this.draft.asOneStep(() => {
      const id = insert();
      this.draft.applyUpdates(cols.map((col) => ({ id, col, value: cells[col] })), []);
      return id;
    });
  }

  private startText(id: string): string {
    const row = this.draft.rows.find((r) => r.id === id);
    const set = row ? Object.keys(row.cells) : [];
    return row && set.length ? ` in the device’s only filter group: ${set.map((c) => `${c} ${row.cells[c]}`).join(', ')}` : ': empty, nothing defaulted';
  }

  private addHostOf(id: string, col: string): void {
    const row = this.draft.rows.find((r) => r.id === id);
    if (!row) return;
    if (this.h.readOnly) return this.say(this.h.readOnly);
    const host = hostFromCell(this.h.spec.kind, asRulesetRow(id, row.cells), col as 's-host' | 'd-host');
    if (!host) return this.say('This name cannot be a host-list name');
    if (!host.ip) {
      this.showHosts();
      if (this.hostsPanel) this.hostsPanel.showName(host.name);
      return this.say(`${host.name} needs an address: write it in the Hosts panel`);
    }
    const why = this.hosts.addHosts([host]);
    this.update();
    this.say(why || `Added ${host.name} to the host list`);
  }

  /** Open the Hosts panel (or leave it open). */
  private showHosts(): void {
    if (this.sheet !== 'hostlist') this.open('hostlist');
  }

  /** Is this row one of the rules that name the host the table is narrowed to? */
  private namesHost(row: GridRow, id: string): boolean {
    return ['s-host', 'd-host'].some((c) => !!cellOf(row, c) && hostIdentity(this.hosts.index, cellOf(row, c)) === id);
  }

  private panelRows(): HostPanelRow[] {
    const ix = this.hosts.index;
    const here = new Map<string, number>();
    for (const r of this.draft.rows) for (const id of new Set(['s-host', 'd-host'].map((c) => cellOf(r, c)).filter((t) => t).map((t) => hostIdentity(ix, t)))) here.set(id, (here.get(id) || 0) + 1);
    return this.hosts.rows().map((r) => ({
      name: r.name,
      ip: r.address || (r.source === 'model' ? r.choices.join(', ') : ''),
      description: r.description,
      source: r.source,
      ...(r.state === 'needs-address' ? { needs: r.problem, choices: r.choices } : {}),
      ...(r.state === 'invalid' ? { invalid: r.problem } : {}),
      shared: r.shared ? r.shared.names.map((n) => n.name).filter((n) => n !== r.name) : [],
      aliases: r.aliases.slice(),
      fresh: r.isNew,
      rules: r.rules,
      here: here.get(hostIdentity(ix, r.name)) || 0,
    }));
  }

  /** "2 rules here, 6 rules on edge2": where a host step changes cells. */
  private effectText(p: ReturnType<HostDraft['previewHost']>): string {
    const own = new Set(p.changes.filter((c) => c.list === 0).map((c) => c.row)).size;
    const parts = own ? [`${plural(own, 'rule')} here`] : [];
    for (const e of p.elsewhere) parts.push(e.device === this.h.device ? `${plural(e.rules, 'rule')} in its ${this.h.spec.kind === 'nat_rules' ? 'communication matrix' : 'NAT rules'}` : `${plural(e.rules, 'rule')} on ${e.device}`);
    return parts.join(', ');
  }

  /** After a step of the Hosts panel: draw the draft (and the panel with it) and say what happened, or give back why not. */
  private hostStep(refused: string | null, done: string): string {
    if (refused) return refused;
    this.update();
    this.say(done);
    return '';
  }

  private panelHost(): HostsPanelHost {
    const hd = this.hosts;
    const entry = (name: string): RuleHost | undefined => hd.hosts.find((x) => x.name === name);
    // (the panel edits name, address and description: the entry's aliases stay)
    const whole = (name: string, next: RuleHost): RuleHost => {
      const cur = entry(name);
      const f = next.name.toLowerCase();
      const aliases = ((cur && cur.aliases) || []).filter((a) => a.toLowerCase() !== f);
      return aliases.length ? { ...next, aliases } : next;
    };
    const groupOf = (key: string): SharedAddress | undefined => hd.index.usage().shared.find((g) => g.key === key);
    const gone = 'This address no longer has these names';
    const others = (p: ReturnType<HostDraft['previewUse']>): string => (p.rules ? `: ${this.effectText(p)} changed` : '');
    return {
      doc: this.h.doc,
      readOnly: () => this.h.readOnly,
      rows: () => this.panelRows(),
      groups: () => hd.index.usage().shared.map((g) => ({ key: g.key, ip: g.address, names: g.names.map((n) => ({ name: n.name, rules: n.rules, source: n.source })) })),
      picks: () => {
        const ix = hd.index;
        this.addresses = this.addresses || this.h.modelAddresses();
        if (!this.pickCache || this.pickCache.ix !== ix) this.pickCache = { ix, picks: hostPicks(this.addresses, ix) };
        return this.pickCache.picks;
      },
      problem: (name, next) => {
        const cur = name === null ? undefined : entry(name);
        return newHostListProblem(hd.hosts, cur ? hd.hosts.map((x) => (x === cur ? whole(cur.name, next) : x)) : hd.hosts.concat([next]));
      },
      effect: (name, next) => this.effectText(hd.previewHost(name, whole(name, next))),
      add: (hs) => this.hostStep(hd.addHosts(hs), hs.length === 1 ? `Added ${hs[0].name}` : `Added ${hs.length} hosts`),
      change: (name, next) => {
        const p = hd.previewHost(name, whole(name, next));
        const why = hd.setHost(name, whole(name, next), true);
        if (!why && this.onlyHost === name) this.onlyHost = next.name;
        return this.hostStep(why, `Changed ${next.name}${others(p)}`);
      },
      remove: (name) => this.hostStep(hd.removeHosts([name]) ? null : `${name} is not in the list`, `Deleted ${name} from the list`),
      useEffect: (g, name) => {
        const now = groupOf(g.key);
        return now ? this.effectText(hd.previewUse(now, name)) : '';
      },
      useEverywhere: (g, name) => {
        const now = groupOf(g.key);
        if (!now) return gone;
        const p = hd.previewUse(now, name);
        const why = hd.useName(now, name);
        if (!why && this.onlyHost !== null && now.names.some((n) => n.name === this.onlyHost)) this.onlyHost = name;
        return this.hostStep(why, `${name} is the name of ${now.address}${others(p)}`);
      },
      keepNames: (g, main) => {
        const now = groupOf(g.key);
        return now ? this.hostStep(hd.keepNames(now, main), `The names of ${now.address} are kept, as aliases of ${main}`) : gone;
      },
      fromRules: () => hd.fromRules(),
      filterRules: (name) => {
        this.onlyHost = name;
        this.update();
        this.say(name === null ? 'All rules are shown' : `The rules that name ${name}: ${this.view.length} of ${this.draft.rows.length}`);
      },
      filtered: () => this.onlyHost,
      announce: (t) => this.say(t),
    };
  }

  // ------------------------------------------------------------ the rows' connections

  private stateOf(row: GridRow): ReturnType<RowConnections['stateOf']> {
    let m = this.marks.get(row);
    if (!m) {
      m = (this.h.connections as RowConnections).stateOf(row);
      this.marks.set(row, m);
    }
    return m;
  }

  private markOfRow(row: GridRow): RowMark {
    const m = this.stateOf(row);
    if (m.state !== 'none') return m;
    if (this.creating.has(row.id)) return { state: 'new', text: `Its relation is created with Apply: ${m.text}. Press to leave it out` };
    return { state: 'none', text: this.h.readOnly ? `Not modelled: ${m.text}` : `Not modelled. Create relation: ${m.text}` };
  }

  /** The rows whose relation Apply creates: chosen, still here, and still without one. */
  private creatingRows(): GridRow[] {
    return this.creating.size ? this.draft.rows.filter((r) => this.creating.has(r.id) && this.stateOf(r).state === 'none') : [];
  }

  private unmodelled(): GridRow[] {
    return this.h.connections ? this.draft.rows.filter((r) => this.stateOf(r).state === 'none' && !this.creating.has(r.id)) : [];
  }

  /** Create (or leave out) the relations of these rows: one step of the draft. */
  private setCreating(ids: readonly string[], on: boolean): void {
    const next = new Set(this.creating);
    for (const id of ids) on ? next.add(id) : next.delete(id);
    const tag = {};
    this.creatingPast.set(tag, { before: this.creating, after: next });
    this.creating = next;
    this.draft.replaceAll(this.draft.rows.slice(), tag);
  }

  /**
   * Create the relations of these rows. With no edits waiting they are written at once, one undo step of the model;
   * beside unapplied edits they join the draft (Apply writes all of it as one step), as the rows are not in the model yet.
   */
  private createRelations(ids: string[], what: string): void {
    if (this.edits() > 0) {
      this.setCreating(ids, true);
      this.update();
      return this.say(`${what}: added to the draft. Apply writes it with your other changes`);
    }
    if (this.h.currentVersion() !== this.version) {
      this.message = 'The model changed since the editor opened: close it and open it again.';
      return this.update();
    }
    const r = (this.h.connections as RowConnections).create(ids);
    if (typeof r === 'string') {
      this.message = `Not created: ${r}`;
      this.update();
      return this.say(this.message);
    }
    this.version = this.h.currentVersion();
    this.hosts.rebase(r.rows);
    this.marks = new WeakMap();
    this.creating = new Set();
    this.creatingPast.clear();
    this.message = '';
    this.update();
    this.say(r.text);
  }

  private pressMark(id: string): void {
    const row = this.draft.rows.find((r) => r.id === id);
    const con = this.h.connections;
    if (!row || !con) return;
    const m = this.stateOf(row);
    if (m.state === 'none') {
      if (this.h.readOnly) return this.say(this.h.readOnly);
      if (!this.creating.has(id)) return this.createRelations([id], `Relation of ${id}`);
      this.setCreating([id], false);
      this.update();
      return this.say(`The relation of ${id} is left out`);
    }
    if (m.state === 'no' || !m.ref) return this.say(m.text);
    if (this.edits() > 0) return this.say(`${m.text}. Apply or discard the draft to see it in the diagram`);
    closeDialogWith(this.root, 'cancel');
    con.show(m.ref);
  }

  /** The preview of Create relations for n rows: what each relation joins, and which rows it comes from. */
  private relationsSheet(body: HTMLElement, foot: HTMLElement): void {
    const d = this.h.doc;
    const rows = this.unmodelled();
    const plan = rows.length ? (this.h.connections as RowConnections).plan(rows) : [];
    body.appendChild(el(d, 'p', {}, [rows.length ? `${plural(plan.length, 'relation')} for ${plural(rows.length, 'row')}. They are drawn in the Logical view, and each row names its relation. Rows of the same traffic share one.` : 'Every row that describes a connection has one.']));
    if (!rows.length) return;
    const SHOWN = 200;
    body.appendChild(el(d, 'ul', { class: 'rs-relplan' }, plan.slice(0, SHOWN).map((p) => el(d, 'li', {}, [p.text + ' ', el(d, 'span', { class: 'muted small' }, [p.rows.slice(0, 6).join(', ') + (p.rows.length > 6 ? ` and ${p.rows.length - 6} more` : '')])]))));
    if (plan.length > SHOWN) body.appendChild(el(d, 'p', { class: 'muted' }, [`and ${plan.length - SHOWN} more`]));
    const go = el(d, 'button', { type: 'button', class: 'mini primary', 'data-rs': 'relations-go' }, [`Create ${plural(plan.length, 'relation')}`]);
    go.addEventListener('click', () => {
      this.close();
      this.createRelations(rows.map((r) => r.id), plural(plan.length, 'relation'));
    });
    foot.appendChild(go);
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
      hasSelection: () => this.selected.size > 0,
      select: (ids, mode) => {
        if (mode === 'set') this.selected = new Set(ids);
        else for (const id of ids) mode === 'toggle' && this.selected.has(id) ? this.selected.delete(id) : this.selected.add(id);
        this.update(false);
      },
      readOnly: () => this.h.readOnly,
      edit: (id, col, text) => {
        const also = this.editCell(id, col, text);
        this.update();
        if (also) this.say(also);
      },
      command: (c) => this.command(c),
      paste: (text, row, col) => this.pasteText(text, row, col),
      copyText: () => this.copyText(),
      suggest: (c, f) => this.h.suggest(c, f),
      choices: (row, c, f) => this.choicesOf(row, c, f),
      hostSuggest: (row, c, f) => this.hostSuggest(row, c, f),
      pick: (id, col, it) => {
        const row = this.draft.rows.find((r) => r.id === id);
        if (!row) return;
        const cells = pickedCells(this.h.spec.kind, asRulesetRow(id, row.cells), col, it.cells || []);
        const n = this.hosts.fill(id, cells);
        this.update();
        if (n) this.say(cells.map((c) => `${c.col} of ${id} set to ${c.value}`).join(', '));
      },
      hostMark: (row, c) => this.markOf(row, c.id),
      hostFix: (id, col) => this.fixMark(id, col),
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
      ...(this.h.connections ? { rowMark: (row: GridRow) => this.markOfRow(row), pressMark: (id: string) => this.pressMark(id) } : {}),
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
      this.onlyUnmodelled = false;
      this.onlyHost = null;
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
      ...(this.h.connections ? [
        this.btn('Not modelled', 'unmodelled', () => {
          this.onlyUnmodelled = !this.onlyUnmodelled;
          this.update();
          this.say(this.onlyUnmodelled ? `${plural(this.view.length, 'row')} without a relation` : 'All rows are shown');
        }, 'rs-chipbtn', 'Show only the rows whose traffic no relation or automatic connection shows'),
        this.btn('Create relations', 'relations', () => this.open('relations'), '', 'A preview first; Apply writes them with the draft, as one undo step'),
      ] : []),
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
      ...(this.h.exchange ? [this.btn('Import…', 'import', () => this.openExchange('import'), '', 'Read rows from CSV, XLSX or XLSM; previewed before anything is written'), this.btn('Export…', 'export', () => this.openExchange('export'), '', 'Write the rows as CSV or XLSX')] : []),
      this.btn('Hosts…', 'hosts', () => this.open('hostlist'), '', 'Every host the rules name, with its address, and hosts to add from the model'),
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
      this.btn('Delete…', 'delete', () => this.command('delete'), 'danger', 'Delete, Ctrl+Delete'),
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
      // while a delete is being asked about, only Esc (and the buttons' own keys) do anything
      if (this.popup && e.key !== 'Escape') {
        if (e.key === 'F6' || e.key === 'F8' || e.ctrlKey || e.metaKey) {
          e.preventDefault();
          e.stopPropagation();
        }
        return;
      }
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
    this.view = viewOf(this.draft, this.query);
    if (this.onlyHost !== null) {
      const id = hostIdentity(this.hosts.index, this.onlyHost);
      this.view = this.view.filter((k) => this.namesHost(this.draft.rows[k], id));
    }
    if (this.onlyUnmodelled) this.view = this.view.filter((k) => this.stateOf(this.draft.rows[k]).state === 'none' && !this.creating.has(this.draft.rows[k].id));
    // the selection keeps only rows that still exist
    const ids = new Set(this.draft.rows.map((r) => r.id));
    for (const id of Array.from(this.selected)) if (!ids.has(id)) this.selected.delete(id);
    if (grid) this.grid.refresh();
    else this.grid.refresh();
    const total = this.draft.rows.length;
    const pc = this.draft.problemCounts();
    const filtered = !!(this.query.search.trim() || this.query.filters.length || this.query.onlyProblems || this.onlyHost !== null || this.onlyUnmodelled);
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
    set('review', edits > 0);
    set('apply', !ro && edits > 0 && pc.errors === 0);
    set('hosts', true);
    set('import', !ro);
    if (this.h.connections) {
      const n = this.unmodelled().length;
      const chip = this.buttons.get('unmodelled') as HTMLButtonElement;
      const all = this.buttons.get('relations') as HTMLButtonElement;
      chip.textContent = `Not modelled (${thousands(n)})`;
      chip.setAttribute('aria-pressed', this.onlyUnmodelled ? 'true' : 'false');
      set('unmodelled', n > 0 || this.onlyUnmodelled);
      all.textContent = `Create relations for ${n === 1 ? '1 row' : thousands(n) + ' rows'}`;
      all.hidden = n === 0 || ro;
    }
    const apply = this.buttons.get('apply');
    if (apply) apply.setAttribute('title', pc.errors ? `Fix the ${plural(pc.errors, 'row')} with errors first` : edits ? '' : 'Nothing has changed');
    const draftEl = this.footer.firstChild as HTMLElement;
    draftEl.textContent = edits ? `Draft: ${plural(edits, 'edit')}${pc.errors ? ` · ${plural(pc.errors, 'row')} with errors` : ''}` : 'No changes yet';
    this.drawProblem();
    if (this.sheet && this.sheet !== 'bulk' && this.sheet !== 'move' && this.sheet !== 'hostlist' && this.sheet !== 'exchange') {
      // a panel that shows the draft is drawn again; the focus stays on the field it was on
      const a = this.h.doc.activeElement as HTMLElement | null;
      const keep = a && this.sheetBox.contains(a) && a.id ? a.id : '';
      this.renderSheet();
      const again = keep ? (this.h.doc.getElementById(keep) as HTMLElement | null) : null;
      if (again) again.focus();
    }
    if (this.sheet === 'hostlist' && this.hostsPanel) this.hostsPanel.refresh();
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
        // (the order names the device's rows by the ids they have in the draft the plan was made against)
        const before = rows();
        const order = edits.order && edits.order.map((r) => ('at' in r ? { id: String(before[r.at].id) } : r));
        const n = this.draft.applyUpdates(edits.updates.map((u) => ({ id: u.id, col: u.col, value: u.value })), edits.appended, edits.deletedIds, order);
        this.endReview();
        this.update();
        this.say(`Imported into the draft: ${plural(edits.appended.length, 'rule')} added, ${plural(n, 'cell')} updated, ${plural(edits.deletedIds.length, 'rule')} deleted${order ? ', the rows in the file’s order' : ''}. Nothing is in the model until Apply.`);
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

  /** the edits of the draft: the rows', the host list's and those of other devices' rules */
  private edits(): number {
    return this.hosts.editCount + this.creatingRows().length;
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
        const id = this.addRow(() => this.draft.insertBefore(act.id as string));
        this.update();
        this.grid.activate(this.view.findIndex((k) => this.draft.rows[k].id === id), this.grid.position.col);
        this.say(`Row ${id} inserted above${this.startText(id)}`);
        return;
      }
      case 'insert': {
        const id = this.addRow(() => this.draft.insertAfter(act.id));
        this.update();
        this.grid.activate(this.view.findIndex((k) => this.draft.rows[k].id === id), this.grid.position.col);
        this.say(`Row ${id} inserted${this.startText(id)}`);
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
        return this.askDelete(this.selected.size ? this.ids('selected') : act.id ? [act.id] : []);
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
      case 'undo':
        {
          const t = this.draft.undoTag;
          const c = t ? this.creatingPast.get(t) : undefined;
          if (!this.hosts.undo()) return;
          if (c) this.creating = c.before;
          this.update();
        }
        return;
      case 'redo':
        {
          const t = this.draft.redoTag;
          const c = t ? this.creatingPast.get(t) : undefined;
          if (!this.hosts.redo()) return;
          if (c) this.creating = c.after;
          this.update();
        }
        return;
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
    const type = asciiUpper(cellOf(row, 'nat-type'));
    if (type === 'NO_NAT') return 'A row without NAT changes no port (NO_NAT)';
    if (type === 'DNAT' && asciiUpper(cellOf(row, 'p-type')) === 'ANY') return 'Every protocol (ANY) has no ports: the whole address is translated';
    return `A source NAT changes no port (${type || 'SNAT'})`;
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
    for (const id of ['filters', 'columns', 'hosts', 'review', 'import', 'export', 'bulk', 'move', 'relations']) {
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
    const con = this.h.connections ? this.draft.rows.find((r) => r.id === rowId) : undefined;
    if (con) {
      const st = this.markOfRow(con).state;
      if (st === 'none' && !ro) items.push({ label: 'Create relation', run: () => this.pressMark(rowId) });
      else if (st === 'new' && !ro) items.push({ label: 'Leave its relation out', run: () => this.pressMark(rowId) });
      else if (st === 'modelled' || st === 'auto') items.push({ label: st === 'auto' ? 'Show its automatic connection' : 'Show its relation', run: () => this.pressMark(rowId) });
    }
    items.push({ label: 'Edit row…', run: () => (at(), this.open('detail')) });
    if (!ro && (col === 's-host' || col === 'd-host')) {
      const row = this.draft.rows.find((r) => r.id === rowId);
      const m = row ? this.markFull(row, col) : null;
      if (m && m.kind === 'plain') items.push({ label: 'Add to host list', run: () => this.addHostOf(rowId, col) });
      const shared = m && m.kind === 'shared-address' ? m.shared : undefined;
      if (m && shared) {
        for (const n of shared.names.filter((x) => x.name !== m.name).slice(0, 4))
          items.push({ label: `Use ${markInvisible(n.name)} here`, run: () => {
            this.draft.setCell(rowId, col, n.name);
            this.update();
            this.say(`${col} of ${rowId} set to ${n.name}`);
          } });
        items.push({ label: `Choose a name for ${shared.address}…`, run: () => {
          this.showHosts();
          if (this.hostsPanel) this.hostsPanel.showAddress(shared.key);
        } });
      }
    }
    // a right-click on one of several selected rows means them all; on another row, that row
    const many = this.selected.has(rowId) && this.selected.size > 1;
    if (!ro) items.push({ label: many ? `Delete ${this.selected.size} rules…` : 'Delete the row…', run: () => (many ? this.command('delete') : (at(), this.command('delete'))), danger: true });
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
    // (one pasted cell is an edit of that cell: it fills what the same text typed there would)
    const one = plan.updates.length === 1 && !(append && plan.overflow.length) ? plan.updates[0] : null;
    const was = this.draft.rows;
    const also = one ? this.setWithFills(one.id, one.col, one.value) : '';
    const n = one ? (this.draft.rows !== was ? 1 : 0) : this.draft.applyUpdates(plan.updates, append ? plan.overflow : []);
    this.message = '';
    this.pending = null;
    this.close();
    const extra = [plan.skipped ? `${plural(plan.skipped, 'cell')} on the id column skipped` : '', plan.unknown.length ? `unknown columns ignored: ${plan.unknown.join(', ')}` : '', !append && plan.overflow.length ? `${plural(plan.overflow.length, 'row')} beyond the last row not added` : ''].filter((x) => x).join('; ');
    this.update();
    this.say(`Pasted ${plural(n, 'cell')}${plan.matched === 'header' ? ' by column names' : ''}${also ? ', ' + also : ''}${extra ? '. ' + extra : ''}. Nothing is in the model until Apply.`);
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
    const title = { bulk: 'Bulk edit', move: 'Move rows to…', columns: 'Columns', legend: 'Legend: what every column means', filters: 'Filters', review: 'Review changes', confirm: 'Discard the draft?', detail: 'Edit row', paste: 'Paste', hostlist: 'Hosts', relations: 'Create relations', exchange: this.exchangeKind === 'export' ? `Export the ${kindName}` : `Import into the ${kindName}` }[this.sheet];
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
        return this.hostsSheet(body, foot);
      case 'exchange':
        return this.exchangeSheet(body, foot);
      case 'relations':
        return this.relationsSheet(body, foot);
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

  /** Hosts… (ui/ruleset-hosts.ts): the same panel while the editor is open, so its filter, ticks and open devices stay. */
  private hostsSheet(body: HTMLElement, foot: HTMLElement): void {
    if (!this.hostsPanel) this.hostsPanel = new HostsPanel(this.panelHost());
    else this.hostsPanel.refresh();
    body.appendChild(this.hostsPanel.body);
    foot.appendChild(this.hostsPanel.foot);
  }

  private legendSheet(body: HTMLElement): void {
    const d = this.h.doc;
    const t = el(d, 'table', { class: 'rs-legend' }, [el(d, 'thead', {}, [el(d, 'tr', {}, ['Field', 'What it means', 'Values', 'Empty', 'Example'].map((x) => el(d, 'th', { scope: 'col' }, [x])))])]);
    const tb = el(d, 'tbody');
    const ex = LEGEND_EXAMPLES[this.h.spec.kind];
    body.appendChild(el(d, 'p', { class: 'rs-keys' }, ['Keys: Tab and Shift+Tab move from cell to cell, as in Excel. F6 and Shift+F6 move between the toolbar, the table, an open panel and the footer. A click opens a cell that has a list; Enter or F2 edits any cell, Esc cancels. F8 goes to the next problem. Shift+F10 or the menu key opens the row’s menu (Insert, Duplicate, Delete). Click a row’s number to select it (Shift for a range, Ctrl to add); Delete then deletes the selected rows after asking. With no row selected, Delete or Backspace empties the cell.']));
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
    const made = this.creatingRows();
    if (made.length && this.h.connections) {
      const plan = this.h.connections.plan(made);
      body.appendChild(el(d, 'p', {}, [el(d, 'strong', {}, [`${plural(plan.length, 'relation')} created: `]), plan.slice(0, 20).map((p) => p.text).join('; ') + (plan.length > 20 ? ` and ${plan.length - 20} more` : '')]));
    }
    const hosts = renderHostDiff(d, this.hosts.diff(), this.h.device);
    if (hosts) body.appendChild(hosts);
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
        const also = this.setWithFills(row.id, c.id, f.value);
        this.update();
        if (!also) return;
        // (what it filled in shows in the sheet's other fields too)
        const now = this.draft.rows.find((r) => r.id === id);
        for (const o of now ? this.h.spec.columns : []) {
          const x = body.querySelector('#rs-d-' + CSS.escape(o.id)) as HTMLInputElement | HTMLSelectElement | null;
          if (x && now) x.value = cellOf(now, o.id);
        }
        this.say(also);
      });
      const p = this.draft.issueOf(row, c.id);
      body.appendChild(el(d, 'div', { class: 'rs-detail-row' }, [el(d, 'label', { for: fid, title: c.legend.meaning }, [c.id]), f, p ? el(d, 'span', { class: p.severity === 'error' ? 'rs-detail-bad' : 'rs-detail-warn' }, [(p.severity === 'error' ? '✖ ' : '⚠ ') + p.message]) : null]));
    }
  }

  /** Move to… and Bulk edit…: the scope first, with its count, then what will happen, then the act. */
  private scopeSheet(body: HTMLElement, foot: HTMLElement, kind: 'move' | 'bulk'): void {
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
    const actBtn = el(d, 'button', { type: 'button', class: 'mini primary' }, [kind === 'move' ? 'Move' : 'Apply to the draft']) as HTMLButtonElement;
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
      if (kind === 'move') {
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
      if (kind === 'move') {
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

  // ------------------------------------------------------------ deleting

  /**
   * "Delete 3 rules?" with their ids (bounded), over the editor: the page has one <dialog>, so this is a part of it and the
   * rest is inert. Cancel has the focus, as in the project's dialogs for a deletion; Esc and Cancel change nothing.
   */
  private askDelete(ids: string[]): void {
    if (this.h.readOnly) return this.say(this.h.readOnly);
    if (!ids.length) return this.say('Select rows first');
    if (this.popup) return;
    const d = this.h.doc;
    const SHOWN = 8;
    const shown = new Set(this.view.map((k) => this.draft.rows[k].id));
    const unseen = ids.filter((id) => !shown.has(id)).length;
    const names = ids.slice(0, SHOWN).join(', ') + (ids.length > SHOWN ? ` and ${ids.length - SHOWN} more` : '');
    const no = el(d, 'button', { type: 'button', class: 'mini', 'data-rs': 'confirm-cancel' }, ['Cancel']);
    const yes = el(d, 'button', { type: 'button', class: 'mini danger', 'data-rs': 'confirm-delete' }, ['Delete']);
    const box = el(d, 'div', { class: 'rs-confirm', role: 'alertdialog', 'aria-modal': 'true', 'aria-labelledby': 'rs-confirm-title', 'aria-describedby': 'rs-confirm-rows' }, [
      el(d, 'h3', { id: 'rs-confirm-title' }, [`Delete ${plural(ids.length, 'rule')}?`]),
      el(d, 'p', { id: 'rs-confirm-rows' }, [names + (unseen ? `. ${plural(unseen, 'rule')} of these not shown by the search or filter.` : '')]),
      el(d, 'div', { class: 'rs-confirm-btns' }, [no, yes]),
    ]);
    const scrim = el(d, 'div', { class: 'rs-confirm-scrim' }, [box]);
    const back = d.activeElement as HTMLElement | null;
    // (only what was not inert already is set free again: an import review keeps the toolbar inert)
    const held = Array.from(this.root.children).filter((c) => c !== this.live && !c.hasAttribute('inert'));
    for (const c of held) c.setAttribute('inert', '');
    const shut = (): void => {
      this.popup = null;
      scrim.remove();
      for (const c of held) c.removeAttribute('inert');
    };
    this.popup = () => {
      shut();
      if (back && back.isConnected && this.root.contains(back)) back.focus();
      else this.grid.focusCell();
    };
    no.addEventListener('click', () => this.popup && this.popup());
    yes.addEventListener('click', () => {
      shut();
      const n = this.draft.remove(ids);
      this.update();
      if (this.view.length) this.grid.focusCell();
      else (this.buttons.get('insert') as HTMLButtonElement).focus();
      this.say(`${plural(n, 'rule')} deleted from the draft. Undo brings ${n === 1 ? 'it' : 'them'} back`);
    });
    this.root.appendChild(scrim);
    no.focus();
  }

  // ------------------------------------------------------------ ending

  /** Esc, ×: the inner thing first (a cell edit, a panel), then the draft's question. */
  confirmCancel(): boolean {
    if (this.popup) {
      this.popup();
      return false;
    }
    if (this.grid.isEditing) {
      this.grid.endEdit(true);
      return false;
    }
    if (this.grid.closeMenu()) return false;
    if (this.sheet === 'hostlist' && this.hostsPanel && this.hostsPanel.escape()) return false;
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
    if (this.h.currentVersion() !== this.version) {
      this.message = 'The model changed since the editor opened: close it and open it again.';
      return this.update();
    }
    const edits = this.edits();
    if (!edits || this.draft.problemCounts().errors) return;
    const why = this.h.applyAll(this.draft.rows.slice(), this.hosts, `Edit ${this.draft.editCount || !this.hosts.hostEditCount ? this.h.spec.title.toLowerCase() + ' of ' + this.h.device : 'the host list'} (${plural(edits, 'change')})`, this.creatingRows().map((r) => r.id));
    if (why) {
      this.message = `Not applied: ${why}`;
      this.update();
      return this.say(this.message);
    }
    closeDialogWith(this.root, 'applied');
  }
}

/**
 * Open the editor; resolves 'applied' (the host wrote the rows), 'cancelled' (nothing was written), 'reload' (an import wrote
 * the model: open it again).
 */
export async function openRulesetEditor(h: RulesetEditorHost): Promise<'applied' | 'cancelled' | 'reload'> {
  const ed = new RulesetEditor(h);
  const answer = await h.dialog({
    title: `${h.spec.title} — ${h.device}`,
    body: [ed.root],
    buttons: [],
    className: 'ruleset-dialog',
    focus: '.rs-cell[tabindex="0"]',
    confirmCancel: () => ed.confirmCancel(),
  });
  return answer === 'applied' ? 'applied' : answer === 'reload' ? 'reload' : 'cancelled';
}
