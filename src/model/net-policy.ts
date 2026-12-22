/**
 * A device's ACL / firewall feature (`policy:`) and its communication matrix
 * (`communication_matrix:`, the rows of model/ruleset.ts), evaluated by one
 * engine (analysis/policy.ts) for the path tracer, the communication checks
 * and the simulation:
 *
 *   enabled         true: evaluated; false: the device filters nothing (its
 *                   rows are kept); omitted: not stated — its traffic is not
 *                   evaluated;
 *   default_action  allow (a denylist) or deny (an allowlist): what no row
 *                   decides; required, never defaulted;
 *   stateful        replies of a flow a row opened pass back by its session;
 *                   omitted: a firewall's sessions, anything else stateless;
 *   zones           named sets of the device's interfaces;
 *   filter_groups   named rule groups, each bound to interfaces or zones in a
 *                   direction (in, out): a row applies where its group is
 *                   bound.
 *
 * The rows are compiled here into `PolicyRule`s: each matching field parsed
 * once, or left out with its reason in `gaps` (an empty or invalid field, an
 * unknown reference, a migration item to review) — the engine then never
 * skips such a row it might match: it leaves the decision not evaluated.
 * Pure types and compilation.
 */

import { IpPrefix, parsePrefix } from './ip';
import { portInList, portListProblem } from './port-spec';
import { ACTIONS, DIRS, P_TYPES, PortsCell, RulesetRow, applies, cellText, isAny, isEmptyCell, matchingGaps, parseCidrCell, parseEnum, parseIcmpCell, parsePortsCell } from './ruleset';

export const POLICY_KEYS: readonly string[] = ['enabled', 'default_action', 'stateful', 'zones', 'filter_groups'];

/**
 * A filter group's kind (decisions 15–19): the traffic its rows filter. Transit: global (all a switch bridges), vlan,
 * port (switches), forward (what a router, firewall or Layer 3 switch routes); to the device itself: input (its
 * switch name: control-plane, the same meaning); from it: output. None written: today's transit group (bound to
 * interfaces or zones).
 */
export const GROUP_KINDS = ['global', 'vlan', 'port', 'control-plane', 'forward', 'input', 'output'] as const;
export type GroupKind = (typeof GROUP_KINDS)[number];
/** the kinds that filter traffic to or from the device itself: each needs its own default action */
export const LOCAL_KINDS: readonly GroupKind[] = ['control-plane', 'input', 'output'];

export interface FilterGroup {
  name: string;
  kind?: GroupKind;
  /** an input / control-plane / output group's own default action (required there; transit uses the policy's) */
  defaultAction?: 'allow' | 'deny';
  /**
   * where the group applies, in a direction (both: either): an interface, a zone or ANY; for a vlan group a VLAN or
   * range. Free text: a binding that names nothing of the device matches nothing (a check says so)
   */
  bind: Array<{ at: string; dir: 'in' | 'out' | 'both' }>;
}

/** One row of the communication matrix as the engine reads it. */
export interface PolicyRule {
  /** its id (cm-<n>) */
  id: string;
  /** the row as written */
  row: RulesetRow;
  /** absent when the field is a gap */
  src?: IpPrefix | 'any';
  dst?: IpPrefix | 'any';
  /** null: the field doesn't apply to the protocol */
  sport?: PortsCell | null;
  dport?: PortsCell | null;
  ptype?: string;
  icmpType?: number | 'any' | null;
  icmpCode?: number | 'any' | null;
  /** IPV6: an extension header the packet must carry (its Next Header number) and, with 43, its routing type; absent: no condition */
  extNh?: number;
  extRh?: number;
  dir?: 'UNI' | 'BI' | 'MC' | 'BC';
  action?: string;
  ingress?: string;
  egress?: string;
  group?: string;
  /** why it can't be evaluated as written ([]: it can) */
  gaps: string[];
  line: number;
}

export interface NetPolicy {
  /** as written; undefined: not stated */
  enabled?: boolean;
  /** as written (or from the earlier `default`); undefined: missing (an error) */
  defaultAction?: 'allow' | 'deny';
  /** written: as written; none: a firewall's sessions, else stateless */
  stateful?: boolean;
  zones: Array<{ name: string; interfaces: string[] }>;
  filterGroups: FilterGroup[];
  /** the communication matrix in order, compiled */
  rules: PolicyRule[];
  line: number;
}

/** Does a port spec of the earlier rules ("443", "8000-8080", "80,443") hold a port? A bad part matches nothing. */
export function portInSpec(spec: string, port: number): boolean {
  return portInList(spec, port);
}

/** What is wrong with a port spec of the earlier rules, or null. */
export function portSpecProblem(spec: string): string | null {
  return portListProblem(spec);
}

function cidr(raw: string | undefined): IpPrefix | 'any' | undefined {
  if (isEmptyCell(raw)) return undefined;
  const c = parseCidrCell(raw as string);
  if ('problem' in c) return undefined;
  if (c.any) return 'any';
  return parsePrefix(c.text) || undefined;
}

function ports(raw: string | undefined): PortsCell | undefined {
  if (isEmptyCell(raw)) return undefined;
  const c = parsePortsCell(raw as string);
  return 'problem' in c ? undefined : c;
}

function icmp(raw: string | undefined): number | 'any' | undefined {
  if (isEmptyCell(raw)) return undefined;
  const c = parseIcmpCell(raw as string);
  return 'problem' in c ? undefined : 'any' in c ? 'any' : c.value;
}

/**
 * A row compiled for the engine. `refGaps`: the reasons its references don't hold (model/ruleset.ts refProblems'
 * errors, an unknown group), added to its own gaps.
 */
export function compileRule(row: RulesetRow, line: number, refGaps: string[] = []): PolicyRule {
  const r: PolicyRule = { id: cellText(row.id), row, gaps: matchingGaps('communication_matrix', row).concat(refGaps), line };
  const s = cidr(row['s-ip']);
  if (s) r.src = s;
  const d = cidr(row['d-ip']);
  if (d) r.dst = d;
  const p = parseEnum(P_TYPES, row['p-type'] || '');
  if (p) r.ptype = p;
  if (!applies('communication_matrix', 's-port', row)) {
    r.sport = null;
    r.dport = null;
  } else {
    const sp = ports(row['s-port']);
    if (sp) r.sport = sp;
    const dp = ports(row['d-port']);
    if (dp) r.dport = dp;
  }
  if (!applies('communication_matrix', 'p-option-type', row)) {
    r.icmpType = null;
    r.icmpCode = null;
  } else if (p === 'IPV6') {
    // (an extension header's Next Header, and with 43 the routing header's type: ANY or empty is no condition)
    r.icmpType = null;
    r.icmpCode = null;
    const t = icmp(row['p-option-type']);
    if (typeof t === 'number') r.extNh = t;
    const c = applies('communication_matrix', 'p-option-code', row) ? icmp(row['p-option-code']) : undefined;
    if (typeof c === 'number') r.extRh = c;
  } else {
    const t = icmp(row['p-option-type']);
    if (t !== undefined) r.icmpType = t;
    const c = icmp(row['p-option-code']);
    if (c !== undefined) r.icmpCode = c;
  }
  const dir = parseEnum(DIRS, row.dir || '');
  if (dir) r.dir = dir as PolicyRule['dir'];
  const a = parseEnum(ACTIONS, row.action || '');
  if (a) r.action = a;
  for (const k of ['ingress', 'egress'] as const) {
    const v = row[k];
    if (!isEmptyCell(v)) r[k] = isAny(v) ? 'ANY' : cellText(v);
  }
  if (!isEmptyCell(row['filter-group'])) r.group = cellText(row['filter-group']);
  return r;
}

/** A row in words: "cm-3: ACCEPT TCP 10.1.0.0/16 → 10.50.0.10/32 dport 443 (UNI, in outside, group web)". */
export function policyRuleText(r: PolicyRule): string {
  const w = r.row;
  const v = (k: string): string => (isEmptyCell(w[k]) ? '(empty)' : cellText(w[k]));
  const ptype = parseEnum(P_TYPES, w['p-type'] || '') || v('p-type');
  const portsText = r.sport === null ? '' : `${isAny(w['s-port']) ? '' : ' sport ' + v('s-port')}${isAny(w['d-port']) ? '' : ' dport ' + v('d-port')}`;
  const icmpText = r.icmpType === null || r.icmpType === undefined ? '' : ` type ${v('p-option-type')} code ${v('p-option-code')}`;
  const where = [`${parseEnum(DIRS, w.dir || '') || v('dir')}`, isAny(w.ingress) ? '' : 'in ' + v('ingress'), isAny(w.egress) ? '' : 'out ' + v('egress'), 'group ' + v('filter-group')].filter((x) => !!x).join(', ');
  return `${r.id || '(no id)'}: ${parseEnum(ACTIONS, w.action || '') || v('action')} ${ptype} ${v('s-ip')} → ${v('d-ip')}${portsText}${icmpText} (${where})`;
}
