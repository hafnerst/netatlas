/**
 * The columns of the ruleset grid (ui/ruleset-grid.ts), taken from the contract module (`model/ruleset.ts`: exact ids,
 * enums, legend texts, monospace flags, the cell grammar and `rowProblems`). This file adds only what the grid needs on
 * top: the id column, the default column set (decision 19), widths, and the row → problems bridge.
 */
import { groupOf, groupedColumns } from './column-groups';
import { CellKind, COLUMNS, Column, ID_PREFIX, Legend, RowProblem, RulesetDeviceCtx, RulesetKind, RulesetRow, canonicalCell, refProblems, rowProblems } from './ruleset';

export type ColKind = 'id' | CellKind;

export interface GridColumn {
  id: string;
  kind: ColKind;
  values?: readonly string[];
  mono: boolean;
  /** in the "Essentials" preset of the Columns panel (every column is shown by default: DECISIONS-RS-UX D5) */
  core: boolean;
  /** the column group (model/column-groups.ts): its id, label and colour tone (1-5), and whether it opens its group */
  group?: { id: string; label: string; tone: number; first: boolean };
  /** the contract lets it stay empty without a warning */
  optional?: boolean;
  width: number;
  legend: Legend;
  /** an empty cell warns (fill it in) or is allowed */
  empty: 'warn' | 'allowed';
}

export interface RulesetSpec {
  kind: RulesetKind;
  title: string;
  idPrefix: string;
  columns: readonly GridColumn[];
}

/** The communication matrix's default columns (decision 19); a NAT ruleset shows them all. */
const MATRIX_CORE = ['id', 's-host', 's-ip', 's-port', 'd-host', 'd-ip', 'p-type', 'd-port', 'action', 'dir', 'description'];

const WIDTH: { [k: string]: number } = { host: 130, cidr: 140, ports: 110, enum: 120, icmp: 110, place: 120, group: 130, text: 220, number: 100, ipv4: 140, 'nat-to': 140, port: 110, iface: 130 };
const NARROW: { [id: string]: number } = { dir: 70, 'p-type': 90, 'nat-type': 90, id: 84 };

const TITLE: { [k in RulesetKind]: string } = { communication_matrix: 'Communication matrix', nat_rules: 'NAT rules' };

const ID_LEGEND: Legend = { meaning: 'The row’s stable id: it stays when the row is moved, and a duplicate gets a new one', values: 'cm-<number> or nat-<number>', empty: 'assigned by the editor' };

export function specOf(kind: RulesetKind): RulesetSpec {
  const cols: GridColumn[] = [{ id: 'id', kind: 'id', mono: true, core: true, width: NARROW.id, legend: ID_LEGEND, empty: 'allowed' }];
  // the display order is the groups' (Source, Destination, Protocol, Decision, Extras), not the contract's
  const byId = new Map((COLUMNS[kind] as readonly Column[]).map((c) => [c.id, c]));
  const shown = groupedColumns(kind).map((id) => byId.get(id)).filter((c): c is Column => !!c);
  for (const c of shown) {
    const g = groupOf(kind, c.id);
    cols.push({
      group: g ? { id: g.id, label: g.label, tone: g.tone, first: g.columns[0] === c.id } : undefined,
      optional: c.empty === 'allowed',
      id: c.id,
      kind: c.kind,
      values: c.values,
      mono: c.mono,
      core: kind === 'nat_rules' || MATRIX_CORE.indexOf(c.id) >= 0,
      width: NARROW[c.id] || WIDTH[c.kind] || 120,
      legend: c.legend,
      empty: c.empty,
    });
  }
  return { kind, title: TITLE[kind], idPrefix: ID_PREFIX[kind], columns: cols };
}

export const MATRIX_SPEC = specOf('communication_matrix');
export const NAT_SPEC = specOf('nat_rules');

/** A grid row as the contract module's row. */
export function asRulesetRow(id: string, cells: { readonly [col: string]: string }): RulesetRow {
  return { ...cells, id };
}

/** A cell as the draft stores it: contract spelling for enums and ANY, other text trimmed. */
export function normalCell(spec: RulesetSpec, col: string, text: string): string {
  return spec.columns.find((c) => c.id === col && c.kind !== 'id') ? canonicalCell(spec.kind, col, text) : text.trim();
}

/** The problems of one row: the cells alone, then against the device when a context is given. */
export function problemsOfRow(spec: RulesetSpec, id: string, cells: { readonly [col: string]: string }, ctx?: RulesetDeviceCtx | null): RowProblem[] {
  const row = asRulesetRow(id, cells);
  const out = rowProblems(spec.kind, row);
  return ctx ? out.concat(refProblems(spec.kind, row, ctx)) : out;
}
