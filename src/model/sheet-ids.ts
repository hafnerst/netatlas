/**
 * The reserved last column of an exported ruleset (CSV and XLSX):
 * `netatlas-id` (DECISIONS-RULESETS 16).
 *
 *  - Each cell is `<rule id>@<8 hex digits>`: the row's id, and a hash of
 *    the row's values at export (its baseline). On import, a row whose
 *    baseline differs from the model's rule now was changed in the model
 *    after the export (a stale review). A blank cell is a new row.
 *  - The column's header cell is the scope marker: `netatlas-id full
 *    <device> <ruleset>`, or `netatlas-id selection <device> <ruleset> n/N`
 *    for an export of some rows (never applied as a full replacement).
 *    `netatlas-id` alone: the original template without ids.
 *
 * These are checks against accidents, not security: anyone can edit them.
 * The row ids follow the model's id rule (ID_RE of validation/reader.ts; a
 * test keeps the two equal), which has no "@" and no space. DOM-free.
 */
import { sha256Hex } from './sha256';

export const ID_COLUMN = 'netatlas-id';
/** validation/reader.ts ID_RE (the model layer may not import validation). */
const RULE_ID = /^[A-Za-z0-9_][A-Za-z0-9_.\-]{0,63}$/;
const HASH = /^[0-9a-f]{8}$/;

/** The baseline of a row: the first 8 hex digits of the SHA-256 of its canonical text (model/ruleset.ts rowCanonical). */
export function rowHash(canonical: string): string {
  return sha256Hex(new TextEncoder().encode(canonical)).slice(0, 8);
}

/** The id cell of a row. */
export const idCell = (id: string, hash: string): string => `${id}@${hash}`;

/** `hash` null: an id without a baseline (the plain `id` column, model/ruleset.ts ID_ALIAS): matched by id, never stale. */
export type IdCellRead = { id: string; hash: string | null } | { blank: true } | { error: string };

/** What an id cell says: an id and its baseline, blank (a new row), or why it is not an id cell. */
export function parseIdCell(cell: string): IdCellRead {
  const s = cell.trim();
  if (!s) return { blank: true };
  const at = s.lastIndexOf('@');
  if (at < 0) return { error: `"${ID_COLUMN}" holds no "@": expected <id>@<8 hex digits>, as exported.` };
  const id = s.slice(0, at);
  const hash = s.slice(at + 1).toLowerCase();
  if (!RULE_ID.test(id)) return { error: `"${ID_COLUMN}" holds an id that is not one (letters, digits, "_", "." and "-", at most 64).` };
  if (!HASH.test(hash)) return { error: `"${ID_COLUMN}" holds a baseline that is not 8 hex digits.` };
  return { id, hash };
}

export interface Scope {
  scope: 'full' | 'selection';
  device: string;
  ruleset: string;
  /** a selection: the rows exported and the rows the ruleset had */
  count?: number;
  total?: number;
}

/** The id column's header cell for an export. */
export function scopeHeader(s: Scope): string {
  return `${ID_COLUMN} ${s.scope} ${s.device} ${s.ruleset}` + (s.scope === 'selection' ? ` ${s.count}/${s.total}` : '');
}

export type ScopeRead = Scope | { template: true } | { error: string };

/** Is a header cell the id column (any scope)? */
export const isIdHeader = (cell: string): boolean => cell.trim() === ID_COLUMN || cell.trim().startsWith(ID_COLUMN + ' ');

/** What the id column's header says, for the rulesets `rulesets` (exact names). */
export function parseScopeHeader(cell: string, rulesets: readonly string[]): ScopeRead {
  const parts = cell.trim().split(/ +/);
  if (parts[0] !== ID_COLUMN) return { error: `The column is not "${ID_COLUMN}".` };
  if (parts.length === 1) return { template: true };
  const bad = { error: `The "${ID_COLUMN}" header is not one NetAtlas writes ("${ID_COLUMN} full <device> <ruleset>" or "… selection <device> <ruleset> n/N").` };
  const [, scope, device, ruleset, frac] = parts;
  if ((scope !== 'full' && scope !== 'selection') || !device || !RULE_ID.test(device) || rulesets.indexOf(ruleset) < 0) return bad;
  if (scope === 'full') return parts.length === 4 ? { scope, device, ruleset } : bad;
  const m = parts.length === 5 ? /^([0-9]{1,6})\/([0-9]{1,6})$/.exec(frac) : null;
  if (!m || Number(m[1]) > Number(m[2])) return bad;
  return { scope, device, ruleset, count: Number(m[1]), total: Number(m[2]) };
}
