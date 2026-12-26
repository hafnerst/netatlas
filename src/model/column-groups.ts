/**
 * The column groups of a ruleset (DECISIONS-RS-UX D6): the band above the
 * column names in the web editor and in the exported workbook (row 1).
 * One definition for both. Together the groups cover every contract column
 * (model/ruleset.ts COLUMNS) exactly once (test/ruleset-sheet-layout.test.mjs).
 *
 * The groups fix the DISPLAY order (`groupedColumns`): the workbook and the
 * editor show the columns group by group. D6 puts description and priority
 * into Extras and filter-group into Decision, which the contract's order
 * does not keep together, so for communication_matrix the display order
 * differs from the contract's. The contract's order stays the order of the
 * CSV, the YAML and the row fingerprint; import finds columns by header.
 *
 * `tone` picks the group's colour: the tokens --rg-1 … --rg-5 of
 * src/styles.css (the workbook takes the Light theme's values from
 * model/sheet-look.ts, which a test keeps equal to styles.css).
 *
 * DOM-free.
 */
import { COLUMNS, RulesetKind } from './ruleset';

export type GroupTone = 1 | 2 | 3 | 4 | 5;

export interface ColumnGroup {
  id: string;
  /** the band's text: fixed, never model text */
  label: string;
  columns: readonly string[];
  tone: GroupTone;
}

export const COLUMN_GROUPS: { readonly [k in RulesetKind]: readonly ColumnGroup[] } = {
  communication_matrix: [
    { id: 'source', label: 'Source', columns: ['s-host', 's-ip', 's-port'], tone: 1 },
    { id: 'destination', label: 'Destination', columns: ['d-host', 'd-ip', 'd-port'], tone: 2 },
    { id: 'protocol', label: 'Protocol', columns: ['p-type', 'p-option-type', 'p-option-code'], tone: 3 },
    { id: 'decision', label: 'Decision', columns: ['dir', 'action', 'ingress', 'egress', 'filter-group'], tone: 4 },
    { id: 'extras', label: 'Extras', columns: ['priority', 'bandwith', 'max-latency', 'description', 'source', 'Comment'], tone: 5 },
  ],
  nat_rules: [
    { id: 'rule', label: 'Rule', columns: ['nat-type', 's-host', 'd-host'], tone: 1 },
    { id: 'addresses', label: 'Addresses', columns: ['nat-ip', 'translation-ip'], tone: 2 },
    { id: 'ports', label: 'Protocol and ports', columns: ['p-type', 'nat-port', 'translation-port'], tone: 3 },
    { id: 'interface', label: 'Interface', columns: ['network-interface'], tone: 4 },
    { id: 'extras', label: 'Extras', columns: ['Comment'], tone: 5 },
  ],
};

/** The columns in display order: group by group. */
export function groupedColumns(kind: RulesetKind): string[] {
  return COLUMN_GROUPS[kind].flatMap((g) => g.columns.slice());
}

/** The group a contract column belongs to (undefined for a column no group holds, such as netatlas-id). */
export function groupOf(kind: RulesetKind, column: string): ColumnGroup | undefined {
  return COLUMN_GROUPS[kind].find((g) => g.columns.indexOf(column) >= 0);
}

/** An optional column: the contract lets it stay empty without a warning (Column.empty === 'allowed'). */
export function isOptionalColumn(kind: RulesetKind, column: string): boolean {
  const c = COLUMNS[kind].find((x) => x.id === column);
  return !!c && c.empty === 'allowed';
}

/** Every band label of every kind: the texts an imported workbook's row 1 may hold (model/ruleset-sheets.ts). */
export const GROUP_LABELS: readonly string[] = Array.from(new Set(Object.keys(COLUMN_GROUPS).flatMap((k) => COLUMN_GROUPS[k as RulesetKind].map((g) => g.label))));
