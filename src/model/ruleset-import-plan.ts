/**
 * What an imported ruleset (model/ruleset-sheets.ts) would do to a device's rows: the import review's content
 * (DECISIONS-RS-UX D7, D8; HO-RSUX-INV-IMPORT §4) and the apply step's input. Pure: it reads rows, never a ModelDoc.
 * A file never needs the `netatlas-id` column: rows are matched by their id when it holds, else by their key.
 *
 * Each file row lands in exactly one class, and each device row is claimed by at most one file row:
 *  - Tier 1, the id (the column exists, the cell parses, the device and the ruleset fit, the device has the id): taken
 *    when the row's key equals that rule's key, or matches no other rule (a key edited in the file); and the row is
 *    not, word for word, another rule of the same key (two rules with one key whose ids were swapped); a row still as
 *    exported for its id (its text hashes to the cell's baseline) has not moved. Otherwise a
 *    conflict `id-moved`: "this id belongs to rule N, but the row matches rule M" (an id column sorted or pasted apart
 *    from its rows). A taken row is `unchanged` (the same canonical text), `cosmetic` (only spelling differs),
 *    `changed` (its baseline equals the rule now) or a conflict `stale` (the rule changed after the export too).
 *    The other id conflicts: `unknown-id`, `duplicate-id`, `wrong-device`. A malformed id cell is a warning of the
 *    sheet reader and falls through to tier 2. A plain `id` column (the editor's header, ID_ALIAS) is tier 1 without a
 *    baseline: the same id checks, but a changed row is `changed`, never `stale`, and no row counts as "as exported".
 *  - Tier 2, the key (no id column, a blank or malformed id): the match tuple (`KEY_COLUMNS`, canonical). Exactly one
 *    device row and one file row with a key: matched (`unchanged`, `cosmetic` or `changed`; never stale: there is no
 *    baseline). Several on either side: each such file row is `ambiguous`, with the device rows it could be; nothing
 *    is paired automatically. No device row: `new`. Host names are not in the key, but
 *    for the NAT rows whose hosts are the only thing that says what they match (`natHostCells`).
 *  - A device row no file row claims (by id, key, or as a candidate of an ambiguous or id-moved row) is `missing`
 *    ("not in the file"), unless the file is a selection. It is never deleted by default.
 *  - A file row with an error is `invalid`: any invalid row blocks the apply (never partial).
 *  - Hint: a `new` row and a `missing` row whose keys differ in exactly one column, or that name the same two hosts,
 *    are "possibly the same rule (d-port changed)"; the user links them with a choice (`pair`).
 *
 * The user's choices are per entry (`PlanChoices`): take it or not, and per changed cell keep or take; an ambiguous,
 * conflicting or new row may be paired with a device row, or added as new. `bulkChoices` gives the bulk actions'
 * choices (Apply all, Add new, Update changed, Delete not in the file); `planEdits` and `updatedRows` turn choices into
 * edits. The row order of a matched file is reported (`reordered`) and applied by an update only when the choices ask for
 * it (`fileOrder`, model/ruleset-order.ts): the file's rows then stand in its order.
 */
import { columnIds, rowCanonical, RulesetKind, RulesetRow, canonicalCell, cellText, RowProblem } from './ruleset';
import { ImportedTable } from './ruleset-sheets';
import { rowHash } from './sheet-ids';
import { OrderRef, fileOrderRefs, keptOrderRefs, movedRows, turnedPairs } from './ruleset-order';

export type PlanKind = 'new' | 'changed' | 'unchanged' | 'cosmetic' | 'ambiguous' | 'missing' | 'conflict' | 'invalid';
export const PLAN_KINDS: readonly PlanKind[] = ['new', 'changed', 'unchanged', 'cosmetic', 'ambiguous', 'missing', 'conflict', 'invalid'];

export type ConflictReason = 'stale' | 'id-moved' | 'unknown-id' | 'duplicate-id' | 'wrong-device';

/** The key of a rule: its match tuple without the outcome (action; a NAT rule's translation), canonical. */
export const KEY_COLUMNS: { readonly [k in RulesetKind]: readonly string[] } = {
  communication_matrix: ['s-ip', 's-port', 'd-ip', 'd-port', 'p-type', 'p-option-type', 'p-option-code', 'dir', 'ingress', 'egress', 'filter-group'],
  nat_rules: ['nat-type', 'nat-ip', 'p-type', 'nat-port', 'network-interface'],
};

/** The columns `keyCells` gives, in order: KEY_COLUMNS, and for the NAT rules the hosts (natHostCells). */
const keyColumns = (kind: RulesetKind): readonly string[] => (kind === 'nat_rules' ? KEY_COLUMNS[kind].concat(['s-host', 'd-host']) : KEY_COLUMNS[kind]);

/**
 * The hosts of a NAT row that belong to its key, '' where they are only labels. A source NAT without a nat-ip (a PAT)
 * matches what its s-host names, and a NO_NAT row what both hosts name: without them every such row of one interface
 * would have the same key, and a file without ids could match none of them.
 */
function natHostCells(row: RulesetRow): [string, string] {
  const type = canonicalCell('nat_rules', 'nat-type', row['nat-type']);
  const host = (c: string): string => canonicalCell('nat_rules', c, row[c]);
  if (type === 'NO_NAT') return [host('s-host'), host('d-host')];
  return [type === 'SNAT' && cellText(row['nat-ip']) === '' ? host('s-host') : '', ''];
}

/** The cells a row is matched by, canonical, in keyColumns' order. */
function keyCells(kind: RulesetKind, row: RulesetRow): string[] {
  const cells = KEY_COLUMNS[kind].map((c) => canonicalCell(kind, c, row[c]));
  return kind === 'nat_rules' ? cells.concat(natHostCells(row)) : cells;
}

/** A row's key (its keyCells joined by U+001F). */
export function ruleKey(kind: RulesetKind, row: RulesetRow): string {
  return keyCells(kind, row).join('\u001f');
}

export interface FieldDiff {
  column: string;
  before: string;
  after: string;
  /** the same canonical value (spelling only) */
  cosmetic: boolean;
}

/** "Possibly the same rule": the entry on the other side and the one key column that differs (null: the same hosts). */
export interface PlanHint {
  entry: number;
  column: string | null;
  text: string;
}

export interface PlanEntry {
  kind: PlanKind;
  /** the file's row or line; 0 for a missing (device) row */
  line: number;
  /** the row's id: the file's (tier 1, conflicts) or the device row's (key matches, missing) */
  id?: string;
  /** the device row (matched, stale, missing; id-moved, unknown-id: none or the id's row) */
  index?: number;
  /** how it was matched */
  by?: 'id' | 'key';
  /** the file's row (missing: the device's row) */
  row: RulesetRow;
  /** what changes, field by field (changed, cosmetic, stale) */
  diffs?: FieldDiff[];
  /** why a conflict or invalid */
  reason?: ConflictReason | 'errors';
  /** id-moved: the device row the file row's key matches; ambiguous: the device rows it could be */
  candidates?: number[];
  hint?: PlanHint;
  /** the reader's warnings of the row (a malformed id cell, an empty field …) */
  warnings?: RowProblem[];
}

export interface ImportPlan {
  kind: RulesetKind;
  /** file rows in file order, then the missing device rows in device order */
  entries: PlanEntry[];
  /** the file's scope: a full export, a selection (an update only: no missing rows), or none (no id column, or the template) */
  scope: 'full' | 'selection' | 'none';
  /** matched rows (by id or key) are in another order than the device's (applied by an update only on request) */
  reordered: boolean;
  /** taking the file's order can differ from keeping the device's: rows are reordered, or a new row stands before a matched one */
  orderDiffers: boolean;
  counts: { [k in PlanKind]: number };
  /** nothing blocks: no invalid row (conflicts, ambiguous rows and missing rows wait for the user's choice) */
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

function matched(kind: RulesetKind, cur: RulesetRow, row: RulesetRow): Pick<PlanEntry, 'kind' | 'diffs'> {
  const diffs = rowDiffs(kind, cur, row);
  if (!diffs.length) return { kind: 'unchanged' };
  return rowCanonical(kind, cur) === rowCanonical(kind, row) ? { kind: 'cosmetic', diffs } : { kind: 'changed', diffs };
}

/** The plan of importing `table` into a device (`device`, its rows of the table's kind as written, in order). */
export function planRulesetImport(device: string, current: readonly RulesetRow[], table: ImportedTable): ImportPlan {
  const kind = table.kind;
  const byId = new Map<string, number>();
  current.forEach((r, k) => {
    const id = cellText(r.id);
    if (id && !byId.has(id)) byId.set(id, k);
  });
  const curKeys = current.map((r) => ruleKey(kind, r));
  const curText = current.map((r) => rowCanonical(kind, r));
  const byText = new Map<string, number[]>();
  curText.forEach((x, k) => (byText.get(x) || byText.set(x, []).get(x)!).push(k));
  const byKey = new Map<string, number[]>();
  curKeys.forEach((key, k) => (byKey.get(key) || byKey.set(key, []).get(key)!).push(k));
  const scopeRead = table.scope && 'scope' in table.scope ? table.scope : null;
  const wrongDevice = !!scopeRead && scopeRead.device !== device;
  const scope: ImportPlan['scope'] = scopeRead ? scopeRead.scope : 'none';
  const fileIds = new Map<string, number>();
  for (const r of table.rows) if (r.id && 'id' in r.id) fileIds.set(r.id.id, (fileIds.get(r.id.id) || 0) + 1);

  const entries: PlanEntry[] = [];
  const taken = new Set<number>();
  const claimed = new Set<number>();
  const tier2: number[] = [];
  for (const r of table.rows) {
    const warnings = r.problems.filter((p) => p.severity !== 'error');
    const base: PlanEntry = { kind: 'new', line: r.line, row: r.row, ...(warnings.length ? { warnings } : {}) };
    const fileId = r.id && 'id' in r.id ? r.id : null;
    if (r.problems.some((p) => p.severity === 'error')) {
      // the row is in the file, only invalid: its rule is not "not in the file"
      const k = fileId && !wrongDevice ? byId.get(fileId.id) : undefined;
      if (k !== undefined) claimed.add(k);
      entries.push({ ...base, kind: 'invalid', reason: 'errors', ...(fileId ? { id: fileId.id } : {}) });
      continue;
    }
    if (!fileId) {
      // no id column, a blank or a malformed id: the key decides (tier 2)
      tier2.push(entries.length);
      entries.push(base);
      continue;
    }
    const id = fileId.id;
    const conflict = (reason: ConflictReason, more: Partial<PlanEntry> = {}): void => {
      entries.push({ ...base, kind: 'conflict', id, reason, ...more });
    };
    if (wrongDevice) {
      conflict('wrong-device');
      continue;
    }
    if ((fileIds.get(id) || 0) > 1) {
      conflict('duplicate-id');
      continue;
    }
    const k = byId.get(id);
    if (k === undefined) {
      conflict('unknown-id');
      continue;
    }
    const key = ruleKey(kind, r.row);
    const text = rowCanonical(kind, r.row);
    // the row matches another rule: by its key (its own key changed), or it is that rule exactly (twins with one key);
    // a row still as exported for this id (its text hashes to the cell's baseline) has not moved
    const asExported = fileId.hash !== null && rowHash(text) === fileId.hash;
    const others = asExported ? [] : key !== curKeys[k] ? (byKey.get(key) || []).filter((x) => x !== k) : text !== curText[k] ? (byText.get(text) || []).filter((x) => x !== k) : [];
    if (others.length) {
      conflict('id-moved', { index: k, candidates: others });
      claimed.add(k);
      for (const x of others) claimed.add(x);
      continue;
    }
    taken.add(k);
    claimed.add(k);
    const m = matched(kind, current[k], r.row);
    // (an id without a baseline, the plain `id` column, can't know whether the rule changed since: never stale)
    if (m.kind === 'changed' && fileId.hash !== null && fileId.hash !== rowHash(rowCanonical(kind, current[k]))) entries.push({ ...base, kind: 'conflict', id, index: k, by: 'id', reason: 'stale', diffs: m.diffs });
    else entries.push({ ...base, ...m, id, index: k, by: 'id' });
  }
  // tier 2: the key, among the device rows tier 1 did not take
  const fileByKey = new Map<string, number[]>();
  for (const e of tier2) {
    const key = ruleKey(kind, entries[e].row);
    (fileByKey.get(key) || fileByKey.set(key, []).get(key)!).push(e);
  }
  for (const [key, es] of fileByKey) {
    const cands = (byKey.get(key) || []).filter((k) => !taken.has(k));
    if (!cands.length) continue;
    for (const k of cands) claimed.add(k);
    if (es.length === 1 && cands.length === 1) {
      const k = cands[0];
      taken.add(k);
      const e = entries[es[0]];
      Object.assign(e, matched(kind, current[k], e.row), { index: k, by: 'key' as const, id: cellText(current[k].id) || undefined });
      if (e.id === undefined) delete e.id;
    } else for (const x of es) Object.assign(entries[x], { kind: 'ambiguous' as const, candidates: cands.slice() });
  }
  // the device rows no file row claims
  if (scope !== 'selection' && !wrongDevice)
    current.forEach((r, k) => {
      if (claimed.has(k)) return;
      const id = cellText(r.id);
      entries.push({ kind: 'missing', line: 0, index: k, row: r, ...(id ? { id } : {}) });
    });
  addHints(kind, entries);
  let reordered = false;
  let last = -1;
  if (scope !== 'selection')
    for (const e of entries) {
      if (e.kind === 'missing' || e.by === undefined || e.index === undefined) continue;
      if (e.index < last) reordered = true;
      last = e.index;
    }
  let orderDiffers = reordered;
  let fresh = false;
  if (scope !== 'selection')
    for (const e of entries) {
      if (e.kind === 'new') fresh = true;
      else if (fresh && e.kind !== 'missing' && e.index !== undefined) orderDiffers = true;
    }
  const counts = { new: 0, changed: 0, unchanged: 0, cosmetic: 0, ambiguous: 0, missing: 0, conflict: 0, invalid: 0 };
  for (const e of entries) counts[e.kind]++;
  return { kind, entries, scope, reordered, orderDiffers, counts, applicable: !counts.invalid };
}

/** "Possibly the same rule": a new row and a missing row whose keys differ in one column, or that name the same hosts. One-to-one. */
function addHints(kind: RulesetKind, entries: PlanEntry[]): void {
  const cols = keyColumns(kind);
  const missing = entries.map((e, i) => (e.kind === 'missing' ? i : -1)).filter((i) => i >= 0);
  const news = entries.map((e, i) => (e.kind === 'new' ? i : -1)).filter((i) => i >= 0);
  if (!missing.length || !news.length) return;
  const cells = (r: RulesetRow): string[] => keyCells(kind, r);
  // per key column: the key with that column blanked → the missing rows
  const near = cols.map(() => new Map<string, number[]>());
  const hosts = new Map<string, number[]>();
  const hostKey = (r: RulesetRow): string => {
    const s = cellText(r['s-host']);
    const d = cellText(r['d-host']);
    return s && d ? s + '\u001f' + d : '';
  };
  for (const m of missing) {
    const c = cells(entries[m].row);
    cols.forEach((_, j) => {
      const k = c.map((x, i) => (i === j ? '' : x)).join('\u001f');
      (near[j].get(k) || near[j].set(k, []).get(k)!).push(m);
    });
    const h = hostKey(entries[m].row);
    if (h) (hosts.get(h) || hosts.set(h, []).get(h)!).push(m);
  }
  const used = new Set<number>();
  for (const n of news) {
    const c = cells(entries[n].row);
    let pick: { m: number; col: string | null } | null = null;
    for (let j = 0; j < cols.length && !pick; j++) {
      const list = (near[j].get(c.map((x, i) => (i === j ? '' : x)).join('\u001f')) || []).filter((m) => !used.has(m));
      if (list.length === 1) pick = { m: list[0], col: cols[j] };
    }
    if (!pick) {
      const h = hostKey(entries[n].row);
      const list = h ? (hosts.get(h) || []).filter((m) => !used.has(m)) : [];
      if (list.length === 1) pick = { m: list[0], col: null };
    }
    if (!pick) continue;
    used.add(pick.m);
    const text = pick.col ? `possibly the same rule (${pick.col} changed)` : 'possibly the same rule (the same hosts)';
    entries[n].hint = { entry: pick.m, column: pick.col, text };
    entries[pick.m].hint = { entry: n, column: pick.col, text };
  }
}

/** One entry's choice: take it (apply), per cell of a change keep the device's value (false), pair it, or add it as new. */
export interface RowChoice {
  take: boolean;
  /** a changed cell set to false keeps the device's value */
  cells?: { [column: string]: boolean };
  /** update this device row (by index) with the file row: an ambiguous row, a conflict, a new row linked by its hint */
  pair?: number;
  /** add the row as a new rule (an ambiguous row, a conflict) */
  asNew?: boolean;
}

/** The user's choices, by entry index. */
export interface PlanChoices {
  rows: Map<number, RowChoice>;
  /** put the rows in the file's order (never for a selection) */
  fileOrder?: boolean;
}

export type BulkAction = 'apply-all' | 'add-new' | 'update-changed' | 'delete-missing';

/**
 * The choices of a bulk action added to `base` (D7, HO-RSUX-INV-IMPORT §4): Add new takes the new rows; Update changed
 * the changed ones (by id or key); Apply all both — never ambiguous rows, conflicts or missing rows; Delete not in the
 * file the missing rows (separate and confirmed by the UI with the count; none for a selection).
 */
export function bulkChoices(plan: ImportPlan, action: BulkAction, base?: PlanChoices): PlanChoices {
  const rows = new Map(base ? base.rows : []);
  plan.entries.forEach((e, i) => {
    const on = (action === 'apply-all' && (e.kind === 'new' || e.kind === 'changed')) || (action === 'add-new' && e.kind === 'new') || (action === 'update-changed' && e.kind === 'changed') || (action === 'delete-missing' && e.kind === 'missing');
    if (on) rows.set(i, { ...(rows.get(i) || {}), take: true });
  });
  return { rows, fileOrder: base ? base.fileOrder : false };
}

/**
 * The edits the choices make: cell updates of device rows (by index, and by id for the editor's draft: Draft.applyUpdates
 * takes `updates`, `appended` and `deletedIds` as one step), rows to append, device rows to delete.
 */
export interface PlanEdits {
  updates: Array<{ index: number; id: string; col: string; value: string }>;
  appended: Array<{ [col: string]: string }>;
  deleted: number[];
  deletedIds: string[];
  /** the file's order, only when it was asked for and differs: every row of the result */
  order?: OrderRef[];
}

/**
 * The edits of the chosen entries, or why they can't be made: an invalid row blocks everything; a chosen conflict or
 * ambiguous row needs a pair or "as new" (a stale one may simply be taken: the file wins); a device row may receive
 * one file row only, and is not deleted while a file row updates it. An empty file cell clears the field (empty is
 * never ANY). New rows never take the file's ids.
 */
export function planEdits(plan: ImportPlan, current: readonly RulesetRow[], choices: PlanChoices): PlanEdits | { error: string } {
  const cols = columnIds(plan.kind);
  const cellsOf = (r: RulesetRow): { [col: string]: string } => {
    const o: { [col: string]: string } = {};
    for (const c of cols) if (r[c] !== undefined && r[c] !== '') o[c] = String(r[c]);
    return o;
  };
  const out: PlanEdits = { updates: [], appended: [], deleted: [], deletedIds: [] };
  const target = new Map<number, number>();
  // the entry each appended row comes from, and the device row each paired entry stands for
  const from: number[] = [];
  const paired = new Map<number, number>();
  const where = (e: PlanEntry): string => (e.line ? `Line ${e.line}` : `Rule ${e.id || (e.index !== undefined ? `row ${e.index + 1}` : '')}`);
  for (const e of plan.entries) if (e.kind === 'invalid') return { error: `Line ${e.line} has errors: nothing is imported until it is fixed.` };
  for (const [i, ch] of choices.rows) {
    const e = plan.entries[i];
    if (!e || !ch.take) continue;
    if (e.kind === 'unchanged') continue;
    if (e.kind === 'missing') {
      if (e.index !== undefined) out.deleted.push(e.index);
      continue;
    }
    if (ch.asNew) {
      from.push(i);
      out.appended.push(cellsOf(e.row));
      continue;
    }
    let k: number | undefined;
    if (ch.pair !== undefined) {
      if (ch.pair < 0 || ch.pair >= current.length) return { error: `${where(e)}: there is no rule ${ch.pair + 1} to pair it with.` };
      k = ch.pair;
    } else if (e.kind === 'new') {
      from.push(i);
      out.appended.push(cellsOf(e.row));
      continue;
    } else if (e.kind === 'changed' || e.kind === 'cosmetic' || (e.kind === 'conflict' && e.reason === 'stale')) k = e.index;
    else return { error: `${where(e)} is ${e.kind === 'ambiguous' ? 'ambiguous' : `a conflict (${e.reason})`}: pair it with a rule or add it as new.` };
    if (k === undefined) continue;
    const prev = target.get(k);
    if (prev !== undefined) return { error: `${where(e)} and ${where(plan.entries[prev])} would both update rule ${cellText(current[k].id) || k + 1}: choose one.` };
    target.set(k, i);
    paired.set(i, k);
    for (const d of rowDiffs(plan.kind, current[k], e.row)) {
      if (ch.cells && ch.cells[d.column] === false) continue;
      out.updates.push({ index: k, id: cellText(current[k].id), col: d.column, value: d.after });
    }
  }
  // a device row updated by a file row is not deleted, and a row that holds a taken match is never missing
  for (const k of out.deleted) if (target.has(k)) return { error: `Rule ${cellText(current[k].id) || k + 1} is updated by ${where(plan.entries[target.get(k) as number])} and chosen for deletion: choose one.` };
  out.deleted.sort((a, b) => a - b);
  out.deletedIds = out.deleted.map((k) => cellText(current[k].id)).filter((x) => x);
  if (choices.fileOrder && plan.scope !== 'selection') {
    const order = fileOrderRefs(current.length, new Set(out.deleted), placedRows(plan, choices, paired, from));
    if (movedRows(keptOrderRefs(current.length, new Set(out.deleted), out.appended.length), order).length) out.order = order;
  }
  return out;
}

/**
 * What the file places, in its line order: each new row taken, and each device row a file row stands for — the one it was
 * paired with, else its match (also when nothing in it changes or the change is not taken: the order is its own choice).
 */
function placedRows(plan: ImportPlan, choices: PlanChoices, paired: ReadonlyMap<number, number>, from: readonly number[]): OrderRef[] {
  const added = new Map(from.map((entry, k) => [entry, k]));
  const claimed = new Set(paired.values());
  const out: OrderRef[] = [];
  plan.entries.forEach((e, i) => {
    const a = added.get(i);
    if (a !== undefined) out.push({ added: a });
    else if (paired.has(i)) out.push({ at: paired.get(i) as number });
    else if (e.kind !== 'missing' && e.index !== undefined && !(choices.rows.get(i) || { take: false }).asNew && (e.kind !== 'conflict' || e.reason === 'stale') && !claimed.has(e.index)) out.push({ at: e.index });
  });
  return out;
}

/** What taking the file's order would do with these choices: the rules that move, and the pairs then decided differently. */
export interface OrderEffect {
  moved: string[];
  /** `first` is then decided before `second`, which comes first without the file's order; both may match the same traffic */
  turned: Array<{ first: string; second: string }>;
  /** false: there are more pairs than were listed or looked at */
  complete: boolean;
}

export function orderEffect(plan: ImportPlan, current: readonly RulesetRow[], choices: PlanChoices): OrderEffect | { error: string } {
  const u = planEdits(plan, current, { ...choices, fileOrder: true });
  if ('error' in u) return u;
  if (!u.order) return { moved: [], turned: [], complete: true };
  const rows = current.map((r) => ({ ...r }));
  for (const x of u.updates) rows[x.index][x.col] = x.value;
  const row = (r: OrderRef): RulesetRow => ('at' in r ? rows[r.at] : (u.appended[r.added] as RulesetRow));
  const name = (r: OrderRef): string => ('at' in r ? cellText(current[r.at].id) || `row ${r.at + 1}` : `new row ${r.added + 1}`);
  const before = keptOrderRefs(current.length, new Set(u.deleted), u.appended.length);
  const order = u.order;
  const t = turnedPairs(plan.kind, before, order, row);
  return { moved: movedRows(before, order).map((i) => name(order[i])), turned: t.pairs.map((p) => ({ first: name(order[p.now]), second: name(order[p.then]) })), complete: t.complete };
}

/**
 * The rows after the chosen edits (one undo step in the editor): updated fields set (an empty cell removes the field),
 * deleted rows removed, new rows appended with ids from `newIds`; the order of the remaining rows (unless the file's
 * was asked for) and their keys outside the contract (relation) are kept. Refused exactly when planEdits refuses.
 */
export function updatedRows(plan: ImportPlan, current: readonly RulesetRow[], choices: PlanChoices, newIds: (count: number) => string[]): RulesetRow[] | { error: string } {
  const u = planEdits(plan, current, choices);
  if ('error' in u) return u;
  const out = current.map((r) => ({ ...r }));
  for (const x of u.updates) {
    if (x.value === '') delete out[x.index][x.col];
    else out[x.index][x.col] = x.value;
  }
  const gone = new Set(u.deleted);
  const kept = out.filter((_, k) => !gone.has(k));
  const ids = newIds(u.appended.length);
  const added = u.appended.map((cells, i) => ({ id: ids[i], ...cells }) as RulesetRow);
  if (u.order) return u.order.map((r) => ('at' in r ? out[r.at] : added[r.added]));
  return kept.concat(added);
}

/**
 * A full replacement (separate and confirmed; never from a selection): the file's rows in the file's order, a matched
 * row (by id or key) keeping its id and its keys outside the contract (relation), every other row a new id from
 * `newIds`. Refused for a selection or an invalid row; an ambiguous row or a conflict comes in as a new row.
 */
export function replaceAllRows(plan: ImportPlan, current: readonly RulesetRow[], newIds: (count: number) => string[]): RulesetRow[] | { error: string } {
  if (plan.scope === 'selection') return { error: 'A selection never replaces the whole ruleset: use it to update rows instead.' };
  for (const e of plan.entries) if (e.kind === 'invalid') return { error: `Line ${e.line} has errors: nothing is imported until it is fixed.` };
  const file = plan.entries.filter((e) => e.kind !== 'missing');
  const keeps = (e: PlanEntry): boolean => e.index !== undefined && (e.kind === 'unchanged' || e.kind === 'cosmetic' || e.kind === 'changed' || (e.kind === 'conflict' && e.reason === 'stale'));
  const fresh = newIds(file.filter((e) => !keeps(e)).length);
  let f = 0;
  const cols = columnIds(plan.kind);
  return file.map((e) => {
    const keep = keeps(e) ? current[e.index as number] : null;
    const out: RulesetRow = { id: keep ? keep.id : fresh[f++] };
    for (const c of cols) if (e.row[c] !== undefined && e.row[c] !== '') out[c] = e.row[c];
    if (keep && keep.relation) out.relation = keep.relation;
    return out;
  });
}
