/**
 * A plan of what a set of rows would become: every row added, changed, removed, moved, unchanged or in conflict, with the
 * fields' before → after. DOM-free and shared: the ruleset editor's Review and the hosts view show one, and the rule
 * import's preview (CSV / XLSX) builds the same plan from the imported rows against the current ones, drawn with
 * `ui/plan-view.ts`. Rows are matched by id; the order of `after` is the order that would be written.
 */
import { RulesetSpec } from './grid-columns';
import { GridRow, cellOf } from './grid-draft';

export type PlanStatus = 'conflict' | 'removed' | 'added' | 'changed' | 'moved' | 'unchanged';
/** the order a plan lists its rows in, and the order of its summary */
export const PLAN_STATUSES: readonly PlanStatus[] = ['conflict', 'removed', 'added', 'changed', 'moved', 'unchanged'];

export interface PlanCell {
  col: string;
  before: string;
  after: string;
}

export interface PlanRow {
  id: string;
  status: PlanStatus;
  /** the fields that differ (an added row: all its filled cells with an empty before; a removed row: the reverse) */
  cells: PlanCell[];
  /** why a row is in conflict, or any remark */
  note?: string;
}

export interface RulePlan {
  rows: PlanRow[];
  counts: { [s in PlanStatus]: number };
}

/** The indexes of one longest strictly increasing run of `a` (the rows that keep their relative order). */
function keepOrder(a: readonly number[]): Set<number> {
  const tails: number[] = [];
  const prev: number[] = new Array(a.length).fill(-1);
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
  }
  const out = new Set<number>();
  let k = tails.length ? tails[tails.length - 1] : -1;
  while (k >= 0) {
    out.add(k);
    k = prev[k];
  }
  return out;
}

/**
 * The plan from `before` (the rows now) to `after` (the rows that would be written). `conflicts` names rows (by id) that
 * can't be applied as they stand, with the reason: such a row is listed as a conflict (its field changes still shown).
 * Rows are listed conflicts first, then removed, added, changed, moved and unchanged ones; within a status in the order of
 * `after` (removed rows: of `before`).
 */
export function planBetween(spec: RulesetSpec, before: readonly GridRow[], after: readonly GridRow[], conflicts?: ReadonlyMap<string, string>): RulePlan {
  const cols = spec.columns.filter((c) => c.kind !== 'id');
  const beforeBy = new Map(before.map((r) => [r.id, r]));
  const afterIds = new Set(after.map((r) => r.id));
  const order = new Map(before.map((r, i) => [r.id, i]));
  const common = after.filter((r) => order.has(r.id));
  const keep = keepOrder(common.map((r) => order.get(r.id) as number));
  const moved = new Set(common.filter((_r, i) => !keep.has(i)).map((r) => r.id));
  const rows: PlanRow[] = [];
  const diffCells = (b: GridRow | undefined, a: GridRow | undefined): PlanCell[] =>
    cols.map((c) => ({ col: c.id, before: b ? cellOf(b, c.id) : '', after: a ? cellOf(a, c.id) : '' })).filter((x) => x.before !== x.after);
  for (const r of after) {
    const b = beforeBy.get(r.id);
    const cells = diffCells(b, r);
    const why = conflicts ? conflicts.get(r.id) : undefined;
    let status: PlanStatus;
    if (why !== undefined) status = 'conflict';
    else if (!b) status = 'added';
    else if (cells.length) status = 'changed';
    else if (moved.has(r.id)) status = 'moved';
    else status = 'unchanged';
    rows.push({ id: r.id, status, cells, ...(why !== undefined ? { note: why } : {}) });
  }
  for (const b of before) {
    if (afterIds.has(b.id)) continue;
    const why = conflicts ? conflicts.get(b.id) : undefined;
    rows.push({ id: b.id, status: why !== undefined ? 'conflict' : 'removed', cells: diffCells(b, undefined), ...(why !== undefined ? { note: why } : {}) });
  }
  const rank = new Map(PLAN_STATUSES.map((s, i) => [s, i]));
  const sorted = rows.map((r, i) => ({ r, i })).sort((x, y) => (rank.get(x.r.status) as number) - (rank.get(y.r.status) as number) || x.i - y.i).map((x) => x.r);
  const counts = { conflict: 0, removed: 0, added: 0, changed: 0, moved: 0, unchanged: 0 };
  for (const r of sorted) counts[r.status]++;
  return { rows: sorted, counts };
}

/** How many rows a plan changes (everything but unchanged). */
export function planChangeCount(p: RulePlan): number {
  return p.rows.length - p.counts.unchanged;
}
