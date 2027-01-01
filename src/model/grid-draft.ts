/**
 * The draft of a ruleset editor session: the rows as the person is changing them, apart from the model. Nothing here
 * touches the YAML: the editor writes the draft with ONE `ModelDoc.replaceRows` on Apply, and Cancel just drops it, so
 * "cancel leaves the YAML unchanged" holds by construction. DOM-free and pure (rows are immutable: an operation makes
 * new row objects for the rows it changes), so every operation, its undo and the diff are unit-tested without a page.
 *
 * Order: the authored order of `rows` is the order that counts; a view (filter, search, sort) is only a list of indexes
 * into it and never reorders anything.
 */
import { GridColumn, RulesetSpec, normalCell, problemsOfRow } from './grid-columns';
import { RowProblem, RulesetDeviceCtx, nextId as contractNextId } from './ruleset';

export interface GridRow {
  id: string;
  /** the cells by column id (the id column is `id`); absent = empty */
  cells: { readonly [col: string]: string };
}

export type Scope = 'selected' | 'filtered' | 'all';

export interface ViewQuery {
  search: string;
  /** a column filter: the cell contains `text` (case-insensitive) or is one of `values` */
  filters: Array<{ col: string; text?: string; values?: string[] }>;
  sort?: { col: string; dir: 'asc' | 'desc' } | null;
  /** only the rows that have an error or a warning */
  onlyProblems?: boolean;
}

export const cellOf = (r: GridRow, col: string): string => (col === 'id' ? r.id : r.cells[col] || '');

export class Draft {
  base: readonly GridRow[];
  rows: GridRow[];
  private past: Array<{ rows: GridRow[]; tag?: object }> = [];
  private future: Array<{ rows: GridRow[]; tag?: object }> = [];
  /** the ids in use elsewhere in the model (ids are unique per model) */
  private elsewhere: readonly string[];
  /** the device the rows belong to, for the reference checks (interfaces, zones, groups, hosts); none: the cells alone */
  ctx: RulesetDeviceCtx | null;
  private memo = new WeakMap<GridRow, RowProblem[]>();
  /** the host marks of a host draft (model/host-draft.ts): they depend on every row, so they are kept per host index */
  private marks: { index(): object; problems(r: GridRow): RowProblem[] } | null = null;
  private marked = new WeakMap<GridRow, RowProblem[]>();
  private markedFor: object | null = null;

  constructor(
    readonly spec: RulesetSpec,
    base: readonly GridRow[],
    elsewhere: readonly string[] = [],
    ctx: RulesetDeviceCtx | null = null,
  ) {
    this.base = base.slice();
    this.rows = base.slice();
    this.elsewhere = elsewhere;
    this.ctx = ctx;
  }

  // ------------------------------------------------------------- history

  private commit(next: GridRow[], tag?: object): void {
    this.past.push({ rows: this.rows, tag });
    if (this.past.length > 200) this.past.shift();
    this.future = [];
    this.rows = next;
  }
  get canUndo(): boolean {
    return this.past.length > 0;
  }
  get canRedo(): boolean {
    return this.future.length > 0;
  }
  /** The tag of the step an Undo would take back (a step made with `replaceAll` may carry one), or undefined. */
  get undoTag(): object | undefined {
    return this.past.length ? this.past[this.past.length - 1].tag : undefined;
  }
  /** The tag of the step a Redo would redo. */
  get redoTag(): object | undefined {
    return this.future.length ? this.future[this.future.length - 1].tag : undefined;
  }
  undo(): boolean {
    const p = this.past.pop();
    if (!p) return false;
    this.future.push({ rows: this.rows, tag: p.tag });
    this.rows = p.rows;
    return true;
  }
  redo(): boolean {
    const f = this.future.pop();
    if (!f) return false;
    this.past.push({ rows: this.rows, tag: f.tag });
    this.rows = f.rows;
    return true;
  }
  /** The model was written meanwhile and has these rows now (nothing was edited here): the draft starts again from them. */
  rebase(rows: readonly GridRow[]): void {
    this.base = rows.slice();
    this.rows = rows.slice();
    this.past = [];
    this.future = [];
  }
  /**
   * Replace all rows as ONE step, even when they are the same rows (the step keeps a twin draft's history in line: the hosts
   * view changes both rulesets in one step and one Undo takes both back). Cells are taken as given.
   */
  replaceAll(next: GridRow[], tag?: object): void {
    this.commit(next, tag);
  }

  /** Run edits that belong together (a new row and what it starts with): one Undo takes all of them back. */
  asOneStep<T>(run: () => T): T {
    const past = this.past.slice();
    const before = this.rows;
    const out = run();
    if (this.rows !== before) this.past = past.concat([{ rows: before }]).slice(-200);
    return out;
  }

  // ------------------------------------------------------------- ids

  /** The next free id: one above the highest number in this draft, the base and the rest of the model. */
  nextId(taken: readonly string[] = []): string {
    return contractNextId(this.spec.kind, this.rows.map((r) => r.id).concat(this.base.map((r) => r.id), this.elsewhere, taken));
  }
  private freshIds(count: number): string[] {
    const out: string[] = [];
    for (let i = 0; i < count; i++) out.push(this.nextId(out));
    return out;
  }

  // ------------------------------------------------------------- edits

  private column(id: string): GridColumn | undefined {
    return this.spec.columns.find((c) => c.id === id);
  }
  indexOf(id: string): number {
    return this.rows.findIndex((r) => r.id === id);
  }

  /** Set one cell; the id column can't be edited. Returns false when nothing changed. */
  setCell(id: string, col: string, text: string): boolean {
    const c = this.column(col);
    const i = this.indexOf(id);
    if (!c || c.kind === 'id' || i < 0) return false;
    const v = normalCell(this.spec, col, text);
    if (cellOf(this.rows[i], col) === v) return false;
    const next = this.rows.slice();
    const cells = { ...this.rows[i].cells };
    if (v === '') delete cells[col];
    else cells[col] = v;
    next[i] = { id, cells };
    this.commit(next);
    return true;
  }

  /** A blank row after `afterId` (at the end when null or unknown): never defaulted, every cell empty. */
  insertAfter(afterId: string | null): string {
    const id = this.nextId();
    const i = afterId === null ? -1 : this.indexOf(afterId);
    const next = this.rows.slice();
    next.splice(i < 0 ? next.length : i + 1, 0, { id, cells: {} });
    this.commit(next);
    return id;
  }

  /** An empty row directly before `beforeId` (the first row when it is not found): its new id. */
  insertBefore(beforeId: string): string {
    const id = this.nextId();
    const i = this.indexOf(beforeId);
    const next = this.rows.slice();
    next.splice(Math.max(0, i), 0, { id, cells: {} });
    this.commit(next);
    return id;
  }

  /** Copies of the rows (each directly after its source, with a new id): the new ids in order. */
  duplicate(ids: readonly string[]): string[] {
    const set = new Set(ids);
    const fresh = this.freshIds(this.rows.filter((r) => set.has(r.id)).length);
    const out: GridRow[] = [];
    let k = 0;
    for (const r of this.rows) {
      out.push(r);
      if (set.has(r.id)) out.push({ id: fresh[k++], cells: { ...r.cells } });
    }
    if (!k) return [];
    this.commit(out);
    return fresh;
  }

  remove(ids: readonly string[]): number {
    const set = new Set(ids);
    const next = this.rows.filter((r) => !set.has(r.id));
    const n = this.rows.length - next.length;
    if (n) this.commit(next);
    return n;
  }

  /** Move the rows one place up (-1) or down (+1), each keeping its place relative to the others. */
  moveBy(ids: readonly string[], delta: -1 | 1): boolean {
    const set = new Set(ids);
    const next = this.rows.slice();
    let moved = false;
    if (delta < 0) {
      for (let i = 1; i < next.length; i++)
        if (set.has(next[i].id) && !set.has(next[i - 1].id)) {
          [next[i - 1], next[i]] = [next[i], next[i - 1]];
          moved = true;
        }
    } else {
      for (let i = next.length - 2; i >= 0; i--)
        if (set.has(next[i].id) && !set.has(next[i + 1].id)) {
          [next[i + 1], next[i]] = [next[i], next[i + 1]];
          moved = true;
        }
    }
    if (moved) this.commit(next);
    return moved;
  }

  /** Move the rows (in their authored order) so that the first of them stands at `position` (1-based) in the result. */
  moveTo(ids: readonly string[], position: number): boolean {
    const set = new Set(ids);
    const mine = this.rows.filter((r) => set.has(r.id));
    if (!mine.length) return false;
    const rest = this.rows.filter((r) => !set.has(r.id));
    const at = Math.max(0, Math.min(rest.length, Math.floor(position) - 1));
    const next = rest.slice(0, at).concat(mine, rest.slice(at));
    if (next.every((r, i) => r === this.rows[i])) return false;
    this.commit(next);
    return true;
  }

  /** Set the same cell in several rows: one history step. Returns the number of rows changed. */
  setColumn(ids: readonly string[], col: string, text: string): number {
    const c = this.column(col);
    if (!c || c.kind === 'id') return 0;
    const v = normalCell(this.spec, col, text);
    const set = new Set(ids);
    let n = 0;
    const next = this.rows.map((r) => {
      if (!set.has(r.id) || cellOf(r, col) === v) return r;
      n++;
      const cells = { ...r.cells };
      if (v === '') delete cells[col];
      else cells[col] = v;
      return { id: r.id, cells };
    });
    if (n) this.commit(next);
    return n;
  }

  /**
   * Apply a planned paste (grid-paste.ts planPaste) or an import review's edits (ruleset-import-plan.ts planEdits) as
   * one step: cells set, rows with the ids in `deleted` removed, appended rows given new ids. Returns the cells set
   * plus the rows deleted.
   */
  applyUpdates(updates: ReadonlyArray<{ id: string; col: string; value: string }>, appended: ReadonlyArray<{ [col: string]: string }>, deleted: readonly string[] = [], order?: ReadonlyArray<{ id: string } | { added: number }>): number {
    const by = new Map<string, Array<{ col: string; value: string }>>();
    for (const u of updates) (by.get(u.id) || by.set(u.id, []).get(u.id)!).push(u);
    let n = 0;
    const next = this.rows.map((r) => {
      const us = by.get(r.id);
      if (!us) return r;
      const cells = { ...r.cells };
      let hit = false;
      for (const u of us) {
        const c = this.column(u.col);
        if (!c || c.kind === 'id') continue;
        const v = normalCell(this.spec, u.col, u.value);
        if (cellOf(r, u.col) === v) continue;
        hit = true;
        n++;
        if (v === '') delete cells[u.col];
        else cells[u.col] = v;
      }
      return hit ? { id: r.id, cells } : r;
    });
    if (deleted.length) {
      const gone = new Set(deleted);
      for (let k = next.length - 1; k >= 0; k--)
        if (gone.has(next[k].id)) {
          next.splice(k, 1);
          n++;
        }
    }
    const ids = this.freshIds(appended.length);
    appended.forEach((row, k) => {
      const cells: { [c: string]: string } = {};
      for (const key of Object.keys(row)) {
        const c = this.column(key);
        if (c && c.kind !== 'id' && row[key].trim() !== '') cells[key] = normalCell(this.spec, key, row[key]);
      }
      next.push({ id: ids[k], cells });
      n += Object.keys(cells).length || 1;
    });
    // (an imported file's row order, in the same step: a row it does not name keeps its place at the end)
    let moved = false;
    if (order) {
      const byId = new Map(next.map((r) => [r.id, r]));
      const sorted: GridRow[] = [];
      for (const o of order) {
        const r = byId.get('id' in o ? o.id : ids[o.added]);
        if (r) {
          sorted.push(r);
          byId.delete(r.id);
        }
      }
      sorted.push(...byId.values());
      moved = sorted.some((r, k) => r !== next[k]);
      next.splice(0, next.length, ...sorted);
    }
    if (n || appended.length || moved) this.commit(next);
    return n;
  }

  // ------------------------------------------------------------- problems

  /** Take the host cells' problems from a host draft instead of the context's own check. */
  useHostMarks(marks: { index(): object; problems(r: GridRow): RowProblem[] }): void {
    this.marks = marks;
    if (this.ctx) this.ctx = { ...this.ctx, hostProblems: undefined };
    this.memo = new WeakMap();
  }
  /** All problems of a row (cached per row object: rows are immutable; the host marks also per host index). */
  problemsOf(r: GridRow): RowProblem[] {
    const own = this.ownProblems(r);
    if (!this.marks) return own;
    const ix = this.marks.index();
    if (ix !== this.markedFor) {
      this.marked = new WeakMap();
      this.markedFor = ix;
    }
    let all = this.marked.get(r);
    if (!all) {
      const host = this.marks.problems(r);
      all = host.length ? own.concat(host) : own;
      this.marked.set(r, all);
    }
    return all;
  }
  private ownProblems(r: GridRow): RowProblem[] {
    let p = this.memo.get(r);
    if (!p) {
      p = problemsOfRow(this.spec, r.id, r.cells, this.ctx);
      this.memo.set(r, p);
    }
    return p;
  }
  /** The most serious problem of a cell, if any (an error before a warning). */
  issueOf(r: GridRow, col: string): RowProblem | null {
    let warn: RowProblem | null = null;
    for (const p of this.problemsOf(r)) {
      if (p.column !== col) continue;
      if (p.severity === 'error') return p;
      warn = warn || p;
    }
    return warn;
  }
  /** The first problem of a row: errors before warnings. */
  rowIssue(r: GridRow): RowProblem | null {
    const ps = this.problemsOf(r);
    return ps.find((p) => p.severity === 'error') || ps[0] || null;
  }
  /** How many rows have an error / only a warning. */
  problemCounts(): { errors: number; warnings: number } {
    let errors = 0;
    let warnings = 0;
    for (const r of this.rows) {
      const ps = this.problemsOf(r);
      if (ps.some((p) => p.severity === 'error')) errors++;
      else if (ps.length) warnings++;
    }
    return { errors, warnings };
  }
  /** The next cell (after `from`, wrapping) in authored order that has an error; null when none. */
  nextError(visible: readonly GridColumn[], rowIds: readonly string[], from: { row: number; col: number }): { row: number; col: number } | null {
    const nc = visible.length;
    const total = rowIds.length * nc;
    if (!total) return null;
    const byId = new Map(this.rows.map((r) => [r.id, r]));
    for (let k = 1; k <= total; k++) {
      const flat = (from.row * nc + from.col + k) % total;
      const row = Math.floor(flat / nc);
      const col = flat % nc;
      const r = byId.get(rowIds[row]);
      const is = r ? this.issueOf(r, visible[col].id) : null;
      if (is && is.severity === 'error') return { row, col };
    }
    return null;
  }

  // ------------------------------------------------------------- changes

  /** What the draft changes against the base: rows added, removed, changed (a cell differs) and moved (out of their relative order). */
  diff(): { added: string[]; removed: string[]; changed: Array<{ id: string; cells: Array<{ col: string; before: string; after: string }> }>; moved: string[] } {
    const baseBy = new Map(this.base.map((r) => [r.id, r]));
    const nowBy = new Map(this.rows.map((r) => [r.id, r]));
    const added = this.rows.filter((r) => !baseBy.has(r.id)).map((r) => r.id);
    const removed = this.base.filter((r) => !nowBy.has(r.id)).map((r) => r.id);
    const changed: Array<{ id: string; cells: Array<{ col: string; before: string; after: string }> }> = [];
    for (const r of this.rows) {
      const b = baseBy.get(r.id);
      if (!b || b === r) continue;
      const cells = this.spec.columns.filter((c) => cellOf(b, c.id) !== cellOf(r, c.id)).map((c) => ({ col: c.id, before: cellOf(b, c.id), after: cellOf(r, c.id) }));
      if (cells.length) changed.push({ id: r.id, cells });
    }
    // moved: the rows both lists have, not on the longest run that keeps its order
    const order = new Map(this.base.map((r, i) => [r.id, i]));
    const seq = this.rows.filter((r) => order.has(r.id)).map((r) => order.get(r.id) as number);
    const keep = longestIncreasing(seq);
    const common = this.rows.filter((r) => order.has(r.id));
    const moved = common.filter((_r, i) => !keep.has(i)).map((r) => r.id);
    return { added, removed, changed, moved };
  }

  /** How many separate edits the draft holds (for "Apply 5 edits"). */
  get editCount(): number {
    const d = this.diff();
    return d.added.length + d.removed.length + d.changed.length + d.moved.length;
  }
  get dirty(): boolean {
    return this.editCount > 0;
  }
}

/** The indexes of one longest strictly increasing subsequence of `a`. */
function longestIncreasing(a: readonly number[]): Set<number> {
  const tails: number[] = [];
  const prev: number[] = new Array(a.length).fill(-1);
  const idx: number[] = [];
  for (let i = 0; i < a.length; i++) {
    let lo = 0;
    let hi = tails.length;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (a[tails[mid]] < a[i]) lo = mid + 1;
      else hi = mid;
    }
    if (lo > 0) prev[i] = tails[lo - 1];
    tails[lo] = i;
    idx[lo] = i;
  }
  const out = new Set<number>();
  let k = tails.length ? tails[tails.length - 1] : -1;
  while (k >= 0) {
    out.add(k);
    k = prev[k];
  }
  return out;
}

// ----------------------------------------------------------------- the view

const lower = (s: string): string => s.toLowerCase();

/** The indexes (into `rows`, in authored order unless sorted) that the query shows. Never reorders `rows`. */
export function viewOf(draft: Draft, q: ViewQuery): number[] {
  const rows = draft.rows;
  const search = lower(q.search.trim());
  const cols = draft.spec.columns;
  let out: number[] = [];
  for (let i = 0; i < rows.length; i++) {
    const r = rows[i];
    if (search && !cols.some((c) => lower(cellOf(r, c.id)).indexOf(search) >= 0)) continue;
    let ok = true;
    for (const f of q.filters) {
      const v = cellOf(r, f.col);
      if (f.values && f.values.indexOf(v) < 0) ok = false;
      if (f.text && lower(v).indexOf(lower(f.text)) < 0) ok = false;
      if (!ok) break;
    }
    if (!ok) continue;
    if (q.onlyProblems && !draft.rowIssue(r)) continue;
    out.push(i);
  }
  if (q.sort) {
    const { col, dir } = q.sort;
    const c = cols.find((x) => x.id === col);
    const num = !!c && (c.kind === 'number' || c.id === 'id');
    const key = (i: number): string | number => {
      const v = cellOf(rows[i], col);
      if (c && c.id === 'id') return Number(v.replace(/^\D+/, '')) || 0;
      return num ? (v === '' ? -1 : Number(v)) : lower(v);
    };
    out = out.slice().sort((a, b) => {
      const x = key(a);
      const y = key(b);
      const d = x < y ? -1 : x > y ? 1 : a - b;
      return dir === 'desc' && d !== 0 ? -d : d;
    });
  }
  return out;
}

/** The ids a scope names: the selected rows, the rows the view shows, or every row. */
export function scopeIds(draft: Draft, scope: Scope, selected: ReadonlySet<string>, view: readonly number[]): string[] {
  if (scope === 'all') return draft.rows.map((r) => r.id);
  if (scope === 'filtered') return view.map((i) => draft.rows[i].id);
  return draft.rows.filter((r) => selected.has(r.id)).map((r) => r.id);
}

// ----------------------------------------------------------------- bulk plan

export type BulkOp = { kind: 'set'; value: string } | { kind: 'clear' } | { kind: 'replace'; find: string; value: string };

export interface BulkPlan {
  col: string;
  /** the rows that change, with the cell before and after */
  changes: Array<{ id: string; before: string; after: string; invalid: boolean }>;
  /** rows in scope that stay as they are (already that value, or the replace found no exact cell match) */
  unchanged: number;
  /** changes that would leave an error in the cell */
  invalid: number;
}

/** What a bulk edit of one column would do to the rows in scope (nothing is changed). `replace` matches a whole cell, never part of one. */
export function planBulk(draft: Draft, ids: readonly string[], col: string, op: BulkOp): BulkPlan {
  const c = draft.spec.columns.find((x) => x.id === col);
  const plan: BulkPlan = { col, changes: [], unchanged: 0, invalid: 0 };
  if (!c || c.kind === 'id') return plan;
  const set = new Set(ids);
  for (const r of draft.rows) {
    if (!set.has(r.id)) continue;
    const before = cellOf(r, col);
    let after = before;
    if (op.kind === 'clear') after = '';
    else if (op.kind === 'set') after = normalCell(draft.spec, col, op.value);
    else if (before === op.find.trim() || (c.kind === 'enum' && lower(before) === lower(op.find.trim()))) after = normalCell(draft.spec, col, op.value);
    if (after === before) {
      plan.unchanged++;
      continue;
    }
    const cells = { ...r.cells };
    if (after === '') delete cells[col];
    else cells[col] = after;
    const invalid = problemsOfRow(draft.spec, r.id, cells, draft.ctx).some((p) => p.column === col && p.severity === 'error');
    if (invalid) plan.invalid++;
    plan.changes.push({ id: r.id, before, after, invalid });
  }
  return plan;
}
