/**
 * What an imported ruleset (model/ruleset-sheets.ts) would do to a device's
 * rows: the preview's content and the apply step's input (REQ-RULESETS §4,
 * DECISIONS-RULESETS 16). Pure: it reads rows, never a ModelDoc.
 *
 *  - A row with an id the device has: unchanged (the same canonical text;
 *    `cosmetic` when only spelling differs, e.g. "tcp" for "TCP"), changed
 *    (its baseline equals the model's row now: the edit was made on what is
 *    in the model), or a conflict `stale` (the model's row changed after the
 *    export, and the file changes it too: the user chooses).
 *  - A row with an id the device does not have: a conflict `unknown-id`
 *    (deleted since the export, or another device's file); an id twice in
 *    the file: both conflicts `duplicate-id` (a copied row).
 *  - A row with a blank id: added (appended, a new id at apply). Without an
 *    id column (the original template) every row is `unmatched`: NetAtlas
 *    never matches by label or address alone, so the user appends them
 *    explicitly or matches them by hand.
 *  - A row with an error (the codec's or the contract's): invalid. Any
 *    invalid or conflicting row blocks the apply: never partial.
 *  - Rows of the device missing from a full export's file are listed
 *    (`missing`): a missing row is never a delete. A different order of the
 *    matched rows is reported (`reordered`) and never applied by an update.
 *  - A selection file is an update of its rows only; it can never be a full
 *    replacement.
 */
import { columnIds, rowCanonical, RulesetKind, RulesetRow, canonicalCell, cellText } from './ruleset';
import { ImportedTable } from './ruleset-sheets';
import { rowHash } from './sheet-ids';

export type PlanKind = 'added' | 'unmatched' | 'changed' | 'unchanged' | 'conflict' | 'invalid';

export interface FieldDiff {
  column: string;
  before: string;
  after: string;
  /** the same canonical value (spelling only) */
  cosmetic: boolean;
}

export interface PlanEntry {
  kind: PlanKind;
  /** the file's row or line */
  line: number;
  /** the row's id (updates, conflicts) */
  id?: string;
  /** the device's row index (updates, unchanged, stale) */
  index?: number;
  /** the imported row (its fields) */
  row: RulesetRow;
  /** what changes, field by field (changed, stale, cosmetic unchanged) */
  diffs?: FieldDiff[];
  /** unchanged, but written differently (case, spaces) */
  cosmetic?: boolean;
  /** why a conflict or invalid */
  reason?: 'stale' | 'unknown-id' | 'duplicate-id' | 'wrong-device' | 'errors';
}

export interface ImportPlan {
  kind: RulesetKind;
  entries: PlanEntry[];
  /** ids of the device's rows a full export's file does not hold (never deleted by the import) */
  missing: string[];
  /** a full export's matched rows are in another order than the device's (not applied by an update) */
  reordered: boolean;
  /** the file is a selection (n of N rows): an update only */
  selection: boolean;
  counts: { [k in PlanKind]: number };
  /** nothing blocks: no invalid row, no conflict (unmatched rows wait for the user's choice) */
  applicable: boolean;
}

/** Field-by-field differences between a device's row and an imported one, over the contract's columns. */
export function rowDiffs(kind: RulesetKind, before: RulesetRow, after: RulesetRow): FieldDiff[] {
  const out: FieldDiff[] = [];
  for (const c of columnIds(kind)) {
    const b = before[c] === undefined ? '' : String(before[c]);
    const a = after[c] === undefined ? '' : String(after[c]);
    if (b === a) continue;
    out.push({ column: c, before: b, after: a, cosmetic: canonicalCell(kind, c, b) === canonicalCell(kind, c, a) });
  }
  return out;
}

/** The plan of importing `table` into a device (`device`, its rows of the table's kind as written, in order). */
export function planRulesetImport(device: string, current: readonly RulesetRow[], table: ImportedTable): ImportPlan {
  const kind = table.kind;
  const byId = new Map<string, number>();
  current.forEach((r, k) => {
    const id = cellText(r.id);
    if (id && !byId.has(id)) byId.set(id, k);
  });
  const scope = table.scope && 'scope' in table.scope ? table.scope : null;
  const wrongDevice = !!scope && scope.device !== device;
  const fileIds = new Map<string, number>();
  for (const r of table.rows) if (r.id && 'id' in r.id) fileIds.set(r.id.id, (fileIds.get(r.id.id) || 0) + 1);
  const entries: PlanEntry[] = [];
  const order: number[] = [];
  for (const r of table.rows) {
    const base = { line: r.line, row: r.row };
    if (r.problems.some((p) => p.severity === 'error')) {
      entries.push({ ...base, kind: 'invalid', reason: 'errors', id: r.id && 'id' in r.id ? r.id.id : undefined });
      continue;
    }
    if (!r.id) {
      entries.push({ ...base, kind: 'unmatched' });
      continue;
    }
    if ('blank' in r.id) {
      entries.push({ ...base, kind: 'added' });
      continue;
    }
    if (!('id' in r.id)) {
      entries.push({ ...base, kind: 'invalid', reason: 'errors' });
      continue;
    }
    const id = r.id.id;
    if (wrongDevice) {
      entries.push({ ...base, kind: 'conflict', id, reason: 'wrong-device' });
      continue;
    }
    if ((fileIds.get(id) || 0) > 1) {
      entries.push({ ...base, kind: 'conflict', id, reason: 'duplicate-id' });
      continue;
    }
    const k = byId.get(id);
    if (k === undefined) {
      entries.push({ ...base, kind: 'conflict', id, reason: 'unknown-id' });
      continue;
    }
    order.push(k);
    const now = rowCanonical(kind, current[k]);
    const diffs = rowDiffs(kind, current[k], r.row);
    if (rowCanonical(kind, r.row) === now) {
      entries.push({ ...base, kind: 'unchanged', id, index: k, ...(diffs.length ? { cosmetic: true, diffs } : {}) });
      continue;
    }
    if (r.id.hash === rowHash(now)) entries.push({ ...base, kind: 'changed', id, index: k, diffs });
    else entries.push({ ...base, kind: 'conflict', id, index: k, reason: 'stale', diffs });
  }
  const selection = !!scope && scope.scope === 'selection';
  const full = !!scope && scope.scope === 'full' && !wrongDevice;
  // missing: a device row whose id the file does not hold at all (a copied or invalid row with the id still holds it)
  const missing = full ? current.map((r, k) => (fileIds.has(cellText(r.id)) ? '' : cellText(r.id) || `row ${k + 1}`)).filter((x) => x) : [];
  let reordered = false;
  if (full) for (let i = 1; i < order.length; i++) if (order[i] < order[i - 1]) reordered = true;
  const counts = { added: 0, unmatched: 0, changed: 0, unchanged: 0, conflict: 0, invalid: 0 };
  for (const e of entries) counts[e.kind]++;
  return { kind, entries, missing, reordered, selection, counts, applicable: !counts.conflict && !counts.invalid };
}

/** The user's choices on a plan: append the template's unmatched rows; take the file's text for these stale rows (ids). */
export interface PlanChoices {
  appendUnmatched?: boolean;
  takeFile?: ReadonlySet<string>;
}

/**
 * The edits of an update import (the default, REQ §4: update + append): per changed row its changed contract
 * fields (an empty cell in the file clears the field: empty is never ANY), and the rows to append (new ids are the
 * editor's or the model's, never the file's). Nothing is deleted or moved. Refused while anything blocks: an
 * invalid row, a conflict the user did not resolve, or the template's rows while not chosen to be appended (any
 * error means nothing is applied).
 */
export function planUpdates(plan: ImportPlan, choices: PlanChoices = {}): { updates: Array<{ id: string; col: string; value: string }>; appended: Array<{ [col: string]: string }> } | { error: string } {
  const take = choices.takeFile || new Set<string>();
  const updates: Array<{ id: string; col: string; value: string }> = [];
  const appended: Array<{ [col: string]: string }> = [];
  const cols = columnIds(plan.kind);
  const cellsOf = (r: RulesetRow): { [col: string]: string } => {
    const o: { [col: string]: string } = {};
    for (const c of cols) if (r[c] !== undefined && r[c] !== '') o[c] = String(r[c]);
    return o;
  };
  for (const e of plan.entries) {
    if (e.kind === 'invalid') return { error: `Line ${e.line} has errors: nothing is imported until it is fixed.` };
    if (e.kind === 'conflict' && !(e.reason === 'stale' && e.id && take.has(e.id))) return { error: `Line ${e.line} is a conflict (${e.reason}): resolve it first.` };
    if (e.kind === 'unmatched' && !choices.appendUnmatched) return { error: 'The file has no netatlas-id column: choose to append its rows, or export from NetAtlas and edit that file.' };
    if (e.kind === 'added' || e.kind === 'unmatched') appended.push(cellsOf(e.row));
    else if ((e.kind === 'changed' || e.kind === 'conflict') && e.diffs && e.id) for (const d of e.diffs) updates.push({ id: e.id, col: d.column, value: d.after });
  }
  return { updates, appended };
}

/**
 * A full replacement (REQ §4: separate and confirmed; never from a selection): the file's rows in the file's order,
 * a matched row keeping its id and its keys outside the contract (relation), a new row an id from `newIds`.
 * Refused for a selection, an invalid row or a conflict other than a stale one (the file wins for those, as the
 * user confirmed replacing everything).
 */
export function replaceAllRows(plan: ImportPlan, current: readonly RulesetRow[], newIds: (count: number) => string[]): RulesetRow[] | { error: string } {
  if (plan.selection) return { error: 'A selection never replaces the whole ruleset: use it to update rows instead.' };
  for (const e of plan.entries) {
    if (e.kind === 'invalid') return { error: `Line ${e.line} has errors: nothing is imported until it is fixed.` };
    if (e.kind === 'conflict' && e.reason !== 'stale') return { error: `Line ${e.line} is a conflict (${e.reason}): resolve it first.` };
  }
  const fresh = newIds(plan.entries.filter((e) => e.kind === 'added' || e.kind === 'unmatched').length);
  let f = 0;
  const cols = columnIds(plan.kind);
  return plan.entries.map((e) => {
    const keep = e.index !== undefined ? current[e.index] : null;
    const out: RulesetRow = { id: keep ? keep.id : fresh[f++] };
    for (const c of cols) if (e.row[c] !== undefined && e.row[c] !== '') out[c] = e.row[c];
    if (keep && keep.relation) out.relation = keep.relation;
    return out;
  });
}

/**
 * The rows after an update import (planUpdates folded into the current rows): changed fields set (an empty cell
 * removes the field), new rows appended with ids from `newIds`, nothing deleted or moved, keys outside the
 * contract (relation) kept. Refused exactly when planUpdates refuses.
 */
export function updatedRows(plan: ImportPlan, current: readonly RulesetRow[], choices: PlanChoices, newIds: (count: number) => string[]): RulesetRow[] | { error: string } {
  const u = planUpdates(plan, choices);
  if ('error' in u) return u;
  const out = current.map((r) => ({ ...r }));
  const at = new Map<string, number>();
  out.forEach((r, k) => {
    const id = cellText(r.id);
    if (id && !at.has(id)) at.set(id, k);
  });
  for (const x of u.updates) {
    const k = at.get(x.id);
    if (k === undefined) return { error: `The row ${x.id} is no longer there: export again.` };
    if (x.value === '') delete out[k][x.col];
    else out[k][x.col] = x.value;
  }
  const ids = newIds(u.appended.length);
  u.appended.forEach((cells, i) => out.push({ id: ids[i], ...cells }));
  return out;
}
