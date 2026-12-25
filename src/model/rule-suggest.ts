/**
 * What a ruleset editor fills in from what the device already says, when a person sets a cell: a matrix row's places
 * from its filter group, the one group of a new row, a NAT row's open end. Only empty cells, only from a single
 * possible answer; the person sees the value in the row and can change it (an empty cell is still never ANY). Pure.
 */
import type { FilterGroup } from './net-policy';
import { ACTIONS, NAT_TYPES, RulesetRow, cellText, isEmptyCell, parseEnum } from './ruleset';

/** The kinds whose bindings are no way through the device a row's places could take. */
const NO_PLACES = ['control-plane', 'input', 'output', 'global', 'vlan', 'port'];

/**
 * The empty places of a row that its filter group answers: `ingress` from the group's one binding for what comes in
 * (dir in, or both), `egress` from its one for what goes out (dir out, or both). {} for an unknown group, several
 * such bindings or a kind without places. One interface or zone is never filled in (or added) as both ways of a row:
 * such a row would match nothing that passes through; a binding for both directions then fills nothing. A DENY_REDIRECT
 * row's egress is the port it sends the traffic to, never filled in.
 */
export function placesFromGroup(groups: ReadonlyArray<FilterGroup>, row: RulesetRow): { ingress?: string; egress?: string } {
  const name = cellText(row['filter-group']);
  const g = name ? groups.find((x) => x.name === name) : undefined;
  if (!g || (g.kind !== undefined && NO_PLACES.indexOf(g.kind) >= 0)) return {};
  const one = (dir: 'in' | 'out'): string | undefined => {
    const b = g.bind.filter((x) => x.dir === dir || x.dir === 'both');
    return b.length === 1 ? b[0].at : undefined;
  };
  const out: { ingress?: string; egress?: string } = {};
  const i = isEmptyCell(row.ingress) ? one('in') : undefined;
  const e = isEmptyCell(row.egress) && parseEnum(ACTIONS, row.action || '') !== 'DENY_REDIRECT' ? one('out') : undefined;
  if (i !== undefined && i !== cellText(row.egress)) out.ingress = i;
  if (e !== undefined && e !== cellText(row.ingress)) out.egress = e;
  if (out.ingress !== undefined && out.ingress === out.egress && out.ingress !== 'ANY') return {};
  return out;
}

/** What Add rule starts a matrix row with: the device's one filter group and its places; {} with none or several. */
export function newRuleCells(groups: ReadonlyArray<FilterGroup>): { [column: string]: string } {
  if (groups.length !== 1) return {};
  const row = { 'filter-group': groups[0].name };
  return { ...row, ...placesFromGroup(groups, row) };
}

/** What setting a NAT row's `nat-type` fills in: the other end, when it is empty (SNAT and NO_NAT: d-host ANY, DNAT: s-host ANY). */
export function natHostDefaults(row: RulesetRow): { [column: string]: string } {
  const t = parseEnum(NAT_TYPES, row['nat-type'] || '');
  const col = t === 'SNAT' || (t as string) === 'NO_NAT' ? 'd-host' : t === 'DNAT' ? 's-host' : '';
  return col && isEmptyCell(row[col]) ? { [col]: 'ANY' } : {};
}
