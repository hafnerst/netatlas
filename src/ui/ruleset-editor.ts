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
import { RulesetDeviceCtx } from '../model/ruleset';
import { DialogOpts, closeDialogWith } from './dialogs';
import { el } from './dom';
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
  /** write the rows as one model change; `label` is the undo step's name */
  apply(rows: GridRow[], label: string): void;
  dialog(opts: DialogOpts): Promise<string>;
}

type Sheet = 'bulk' | 'delete' | 'move' | 'columns' | 'legend' | 'filters' | 'review' | 'confirm' | 'detail' | 'paste';

const plural = (n: number, one: string, many = one + 's'): string => `${n} ${n === 1 ? one : many}`;

class RulesetEditor {
  readonly draft: Draft;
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
  private buttons = new Map<string, HTMLButtonElement>();
  private lastLive = '';
  private pending: { rows: string[][]; plan: ReturnType<typeof planPaste> } | null = null;
  private message = '';

  constructor(private readonly h: RulesetEditorHost) {
    this.draft = new Draft(h.spec, h.rows, h.elsewhere, h.ctx);
    for (const c of h.spec.columns) if (!c.core) this.hidden.add(c.id);
    const d = h.doc;
    this.status = el(d, 'div', { class: 'rs-status' });
    this.counts = el(d, 'div', { class: 'rs-counts' });
    this.live = el(d, 'div', { class: 'sr-only', role: 'status', 'aria-live': 'polite' });
    this.banner = el(d, 'div', { class: 'rs-banner', role: 'note' });
    this.sheetBox = el(d, 'div', { class: 'rs-sheet' });
    this.footer = el(d, 'div', { class: 'rs-footer' });
    this.root = el(d, 'div', { class: 'rs-editor-root' });
    this.build();
  }

  // ------------------------------------------------------------ pieces

  private btn(label: string, id: string, act: () => void, kind = '', title = ''): HTMLButtonElement {
    const b = el(this.h.doc, 'button', { type: 'button', class: 'mini ' + kind, 'data-rs': id, title: title || null }, [label]) as HTMLButtonElement;
    b.addEventListener('click', act);
    this.buttons.set(id, b);
    return b;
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
        this.update();
      },
      command: (c) => this.command(c),
      paste: (text, row, col) => this.pasteText(text, row, col),
      copyText: () => this.copyText(),
      suggest: (c, f) => this.h.suggest(c, f),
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
    const tools1 = el(d, 'div', { class: 'rs-tools' }, [
      search,
      this.btn('Filter…', 'filters', () => this.open('filters')),
      el(d, 'label', { class: 'rs-chk', for: 'rs-only-problems' }, [problems, ' only rows with problems']),
      reset,
      this.counts,
      this.btn('Next problem ▸', 'next', () => this.nextProblem(), '', 'Jump to the next cell with an error (F8)'),
      this.btn('Columns…', 'columns', () => this.open('columns')),
      this.btn('Legend', 'legend', () => this.open('legend'), '', 'What every column means'),
    ]);
    const tools2 = el(d, 'div', { class: 'rs-tools' }, [
      this.btn('Insert row', 'insert', () => this.command('insert')),
      this.btn('Duplicate', 'duplicate', () => this.command('duplicate'), '', 'Ctrl+D'),
      this.btn('Delete…', 'delete', () => this.open('delete'), 'danger', 'Ctrl+Delete'),
      this.btn('Move up', 'up', () => this.command('up'), '', 'Alt+Up'),
      this.btn('Move down', 'down', () => this.command('down'), '', 'Alt+Down'),
      this.btn('Move to…', 'move', () => this.open('move')),
      this.btn('Bulk edit…', 'bulk', () => this.open('bulk')),
      this.btn('Edit row…', 'detail', () => this.open('detail'), '', 'All fields of the active row, one under the other'),
      this.btn('Undo', 'undo', () => this.command('undo'), '', 'Undo in this editor (Ctrl+Z)'),
      this.btn('Redo', 'redo', () => this.command('redo'), '', 'Redo in this editor (Ctrl+Y)'),
    ]);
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
    this.root.appendChild(this.sheetBox);
    this.root.appendChild(this.grid.root);
    this.root.appendChild(this.footer);
    this.root.appendChild(this.live);
    // the dialog's own keys: the draft's undo and redo never reach the model's; F8 jumps to the next problem
    this.root.addEventListener('keydown', (e) => {
      const t = e.target as HTMLElement;
      const typing = t.tagName === 'INPUT' || t.tagName === 'SELECT' || t.tagName === 'TEXTAREA';
      if (e.key === 'F8') {
        e.preventDefault();
        e.stopPropagation();
        this.nextProblem();
      } else if ((e.ctrlKey || e.metaKey) && !e.altKey && (e.key.toLowerCase() === 'z' || e.key.toLowerCase() === 'y')) {
        e.stopPropagation(); // never the model's undo while a draft is open
        if (!typing) {
          e.preventDefault();
          this.command(e.key.toLowerCase() === 'y' || e.shiftKey ? 'redo' : 'undo');
        }
      }
    });
    this.update();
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
    // the selection keeps only rows that still exist
    const ids = new Set(this.draft.rows.map((r) => r.id));
    for (const id of Array.from(this.selected)) if (!ids.has(id)) this.selected.delete(id);
    if (grid) this.grid.refresh();
    else this.grid.refresh();
    const total = this.draft.rows.length;
    const pc = this.draft.problemCounts();
    const filtered = !!(this.query.search.trim() || this.query.filters.length || this.query.onlyProblems);
    const d = this.h.doc;
    this.status.textContent = '';
    this.status.appendChild(el(d, 'strong', {}, [`${this.h.device} · ${this.h.spec.title}`]));
    this.status.appendChild(d.createTextNode(` · ${this.h.stateText} · ${plural(total, 'rule')}${pc.errors ? ` · ${plural(pc.errors, 'row')} with errors` : ''}${pc.warnings ? ` · ${plural(pc.warnings, 'row')} to fill in` : ''}`));
    this.counts.textContent = filtered ? `${this.view.length} of ${total} rows match` : `${total} rows`;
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
    const edits = this.draft.editCount;
    set('review', edits > 0);
    set('apply', !ro && edits > 0 && pc.errors === 0);
    const apply = this.buttons.get('apply');
    if (apply) apply.setAttribute('title', pc.errors ? `Fix the ${plural(pc.errors, 'row')} with errors first` : edits ? '' : 'Nothing has changed');
    const draftEl = this.footer.firstChild as HTMLElement;
    draftEl.textContent = edits ? `Draft: ${plural(edits, 'edit')}${pc.errors ? ` · ${plural(pc.errors, 'row')} with errors` : ''}` : 'No changes yet';
    if (this.sheet && this.sheet !== 'bulk' && this.sheet !== 'move' && this.sheet !== 'delete') {
      // a panel that shows the draft is drawn again; the focus stays on the field it was on
      const a = this.h.doc.activeElement as HTMLElement | null;
      const keep = a && this.sheetBox.contains(a) && a.id ? a.id : '';
      this.renderSheet();
      const again = keep ? (this.h.doc.getElementById(keep) as HTMLElement | null) : null;
      if (again) again.focus();
    }
  }

  private ids(scope: Scope): string[] {
    return scopeIds(this.draft, scope, this.selected, this.view);
  }

  // ------------------------------------------------------------ commands

  private command(c: GridCommand): void {
    if (this.h.readOnly && c !== 'detail') return this.say(this.h.readOnly);
    const act = this.grid.position;
    switch (c) {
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
      case 'undo':
        if (this.draft.undo()) this.update();
        return;
      case 'redo':
        if (this.draft.redo()) this.update();
        return;
      case 'detail':
        return this.open('detail');
    }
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

  private open(s: Sheet): void {
    this.sheet = this.sheet === s && s !== 'confirm' ? null : s;
    this.renderSheet();
    if (this.sheet) {
      const f = this.sheetBox.querySelector('input, select, button') as HTMLElement | null;
      if (f) f.focus();
    }
  }

  private close(): void {
    this.sheet = null;
    this.renderSheet();
    this.grid.focusCell();
  }

  private renderSheet(): void {
    const b = this.sheetBox;
    while (b.firstChild) b.removeChild(b.firstChild);
    b.hidden = !this.sheet;
    if (!this.sheet) return;
    const d = this.h.doc;
    const title = { bulk: 'Bulk edit', delete: 'Delete rows', move: 'Move rows to…', columns: 'Columns', legend: 'Legend: what every column means', filters: 'Filters', review: 'Review changes', confirm: 'Discard the draft?', detail: 'Edit row', paste: 'Paste' }[this.sheet];
    const closeBtn = el(d, 'button', { type: 'button', class: 'mini', 'aria-label': 'Close this panel' }, ['Close']);
    closeBtn.addEventListener('click', () => this.close());
    b.appendChild(el(d, 'div', { class: 'rs-sheet-head' }, [el(d, 'strong', {}, [title]), closeBtn]));
    const body = el(d, 'div', { class: 'rs-sheet-body' });
    b.appendChild(body);
    switch (this.sheet) {
      case 'columns':
        return this.columnsSheet(body);
      case 'legend':
        return this.legendSheet(body);
      case 'filters':
        return this.filtersSheet(body);
      case 'review':
        return this.reviewSheet(body);
      case 'confirm':
        return this.confirmSheet(body);
      case 'detail':
        return this.detailSheet(body);
      case 'paste':
        return this.pasteSheet(body);
      case 'delete':
        return this.scopeSheet(body, 'delete');
      case 'move':
        return this.scopeSheet(body, 'move');
      case 'bulk':
        return this.scopeSheet(body, 'bulk');
    }
  }

  private columnsSheet(body: HTMLElement): void {
    const d = this.h.doc;
    for (const c of this.h.spec.columns) {
      const cb = el(d, 'input', { type: 'checkbox', id: 'rs-col-' + c.id }) as HTMLInputElement;
      cb.checked = !this.hidden.has(c.id);
      if (c.kind === 'id') cb.disabled = true;
      cb.addEventListener('change', () => {
        if (cb.checked) this.hidden.delete(c.id);
        else this.hidden.add(c.id);
        this.grid.refresh();
      });
      body.appendChild(el(d, 'label', { class: 'rs-chk', for: 'rs-col-' + c.id }, [cb, ' ' + c.id]));
    }
  }

  private legendSheet(body: HTMLElement): void {
    const d = this.h.doc;
    const t = el(d, 'table', { class: 'rs-legend' }, [el(d, 'thead', {}, [el(d, 'tr', {}, ['Field', 'What it means', 'Values', 'Empty'].map((x) => el(d, 'th', { scope: 'col' }, [x])))])]);
    const tb = el(d, 'tbody');
    for (const c of this.h.spec.columns) tb.appendChild(el(d, 'tr', {}, [el(d, 'th', { scope: 'row', class: c.mono ? 'mono' : '' }, [c.id]), el(d, 'td', {}, [c.legend.meaning]), el(d, 'td', {}, [c.legend.values]), el(d, 'td', {}, [c.legend.empty])]));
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
    const df = this.draft.diff();
    const li = (t: string): HTMLElement => el(d, 'li', {}, [t]);
    body.appendChild(el(d, 'p', {}, [`${plural(df.added.length, 'row')} added, ${plural(df.removed.length, 'row')} removed, ${plural(df.changed.length, 'row')} changed, ${plural(df.moved.length, 'row')} moved. Nothing is in the model until Apply; Apply is one undo step.`]));
    const ul = el(d, 'ul', { class: 'rs-review' });
    const cap = 100;
    let n = 0;
    const room = (): boolean => n++ < cap;
    for (const id of df.added) if (room()) ul.appendChild(li(`+ ${id} added`));
    for (const id of df.removed) if (room()) ul.appendChild(li(`− ${id} removed`));
    for (const c of df.changed) if (room()) ul.appendChild(li(`~ ${c.id}: ` + c.cells.map((x) => `${x.col} “${x.before}” → “${x.after}”`).join('; ')));
    for (const id of df.moved) if (room()) ul.appendChild(li(`↕ ${id} moved`));
    body.appendChild(ul);
    if (n > cap) body.appendChild(el(d, 'p', { class: 'muted' }, [`…and ${n - cap} more.`]));
  }

  private confirmSheet(body: HTMLElement): void {
    const d = this.h.doc;
    const keep = el(d, 'button', { type: 'button', class: 'mini' }, ['Keep editing']);
    const drop = el(d, 'button', { type: 'button', class: 'mini danger' }, [`Discard ${plural(this.draft.editCount, 'edit')}`]);
    keep.addEventListener('click', () => this.close());
    drop.addEventListener('click', () => closeDialogWith(this.root, 'cancel'));
    body.appendChild(el(d, 'p', {}, [`The draft has ${plural(this.draft.editCount, 'edit')} that are not in the model. Discarding leaves the model as it is.`]));
    body.appendChild(el(d, 'div', { class: 'rs-form' }, [keep, drop]));
  }

  private pasteSheet(body: HTMLElement): void {
    const d = this.h.doc;
    const p = this.pending;
    if (!p) return;
    const only = el(d, 'button', { type: 'button', class: 'mini' }, ['Paste into the existing rows only']);
    const more = el(d, 'button', { type: 'button', class: 'mini primary' }, [`Also add ${plural(p.plan.overflow.length, 'row')}`]);
    only.addEventListener('click', () => this.finishPaste(p.plan, false));
    more.addEventListener('click', () => this.finishPaste(p.plan, true));
    body.appendChild(el(d, 'p', {}, [`The pasted text has ${plural(p.plan.overflow.length, 'row')} more than the rows from the active one down. Add them as new rows (blank ids are assigned), or paste only what fits?`]));
    body.appendChild(el(d, 'div', { class: 'rs-form' }, [only, more]));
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
  private scopeSheet(body: HTMLElement, kind: 'delete' | 'move' | 'bulk'): void {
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
    form.appendChild(actBtn);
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

  // ------------------------------------------------------------ ending

  /** Esc, ×: the inner thing first (a cell edit, a panel), then the draft's question. */
  confirmCancel(): boolean {
    if (this.grid.isEditing) {
      this.grid.endEdit(true);
      return false;
    }
    if (this.sheet) {
      this.close();
      return false;
    }
    if (this.draft.dirty) {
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
    const edits = this.draft.editCount;
    if (!edits || this.draft.problemCounts().errors) return;
    this.h.apply(this.draft.rows.slice(), `Edit ${this.h.spec.title.toLowerCase()} of ${this.h.device} (${plural(edits, 'change')})`);
    closeDialogWith(this.root, 'applied');
  }
}

/** Open the editor; resolves 'applied' (the host wrote the rows) or 'cancelled' (nothing was written). */
export async function openRulesetEditor(h: RulesetEditorHost): Promise<'applied' | 'cancelled'> {
  const ed = new RulesetEditor(h);
  const answer = await h.dialog({
    title: `${h.spec.title} — ${h.device}`,
    body: [ed.root],
    buttons: [],
    className: 'ruleset-dialog',
    focus: '.rs-cell[tabindex="0"]',
    confirmCancel: () => ed.confirmCancel(),
  });
  return answer === 'applied' ? 'applied' : 'cancelled';
}
