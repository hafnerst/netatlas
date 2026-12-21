/**
 * The features block of a device configuration: the ACL / firewall feature
 * (`policy`), the NAT feature and the two rulesets, from the rulesets contract
 * (model/ruleset.ts). It is a FeatureProvider's core (analysis/device-config.ts),
 * pure over a small input, so it does not depend on how the model stores the
 * rows: the adapter from a Model builds `RulesetFeatureInput` for one device.
 *
 * What it writes: a feature's state (`enabled`, never defaulted), its settings,
 * and every row of both rulesets in AUTHORED ORDER (order is the rules'
 * meaning; they are never sorted), each cell in the contract's spelling; an
 * empty cell is left out (empty is not ANY). What it never does: evaluate,
 * reorder, merge or repair a row.
 *
 * It BLOCKS the export (leaving it out could change the policy) when:
 *   - a feature the device has does not state `enabled`;
 *   - an ACL / firewall feature has no `default_action`;
 *   - rows exist but their feature does not (nobody owns them);
 *   - a row has an error (bad grammar, a reference that does not resolve,
 *     DENY_REDIRECT without a physical egress, a missing or wrong id);
 *   - an id is used twice;
 *   - a row is a migration item nobody has reviewed.
 * It only REPORTS (not_represented): a row with an empty field that should be
 * filled in (not evaluated), host bits in a prefix, and a row the simulation
 * does not take (`matchingGaps`).
 */
import { ACTIONS, COLUMNS, RulesetDeviceCtx, RulesetKind, RulesetRow, canonicalCell, cellText, matchingGaps, parseEnum, refProblems, rowProblems } from '../model/ruleset';
import type { DcFinding, DcObj, DcValue, FeatureBlock } from './device-config';

export interface RulesetFeatureInput {
  /** the ACL / firewall feature, when the device has one */
  policy?: {
    enabled?: boolean;
    defaultAction?: string;
    stateful?: boolean;
    zones: ReadonlyArray<{ name: string; interfaces: readonly string[] }>;
    filterGroups: ReadonlyArray<{ name: string; bind: ReadonlyArray<{ at: string; dir: string }> }>;
  };
  /** the NAT feature, when the device has one */
  nat?: { enabled?: boolean; inside: readonly string[]; outside: readonly string[] };
  rows: { [k in RulesetKind]: readonly RulesetRow[] };
  /** every row id of the whole model, with repeats: an id is unique per model */
  allIds: Iterable<string>;
  /** ids of rows that came from the converter and have not been reviewed */
  unreviewed?: ReadonlySet<string>;
  ctx: RulesetDeviceCtx;
}

const pairs = (e: Array<[string, DcValue | undefined]>): DcObj => ({ entries: e.filter((x): x is [string, DcValue] => x[1] !== undefined) });

function rowObj(kind: RulesetKind, row: RulesetRow): DcObj {
  const e: Array<[string, DcValue | undefined]> = [['id', row.id]];
  for (const c of COLUMNS[kind]) {
    const t = cellText(row[c.id]);
    if (t !== '') e.push([c.id, canonicalCell(kind, c.id, t)]);
  }
  return pairs(e);
}

/** The features block of one device. */
export function rulesetFeatures(input: RulesetFeatureInput): FeatureBlock {
  const blockers: DcFinding[] = [];
  const notRepresented: DcFinding[] = [];
  const entries: Array<[string, DcValue]> = [];
  const cm = input.rows.communication_matrix;
  const nat = input.rows.nat_rules;

  const counts = new Map<string, number>();
  for (const id of input.allIds) counts.set(id, (counts.get(id) || 0) + 1);

  // the features: their state is never defaulted
  const p = input.policy;
  if (p) {
    if (p.enabled === undefined) blockers.push({ what: 'policy.enabled', why: 'the ACL / firewall feature does not state whether it is enabled; not stated is neither enabled nor disabled' });
    if (p.defaultAction === undefined) blockers.push({ what: 'policy.default_action', why: 'the ACL / firewall feature has no default action (allow or deny); none is ever assumed' });
    entries.push([
      'policy',
      pairs([
        ['enabled', p.enabled],
        ['default_action', p.defaultAction],
        ['stateful', p.stateful],
        ['zones', p.zones.length ? p.zones.map((z) => pairs([['name', z.name], ['interfaces', z.interfaces.slice().sort()]])) : undefined],
        ['filter_groups', p.filterGroups.length ? p.filterGroups.map((g) => pairs([['name', g.name], ['bind', g.bind.map((b) => pairs([['at', b.at], ['dir', b.dir]]))]])) : undefined],
      ]),
    ]);
  } else if (cm.length) blockers.push({ what: 'communication_matrix', why: 'the device has communication matrix rows but no ACL / firewall feature that owns them' });
  const n = input.nat;
  if (n) {
    if (n.enabled === undefined) blockers.push({ what: 'nat.enabled', why: 'the NAT feature does not state whether it is enabled; not stated is neither enabled nor disabled' });
    entries.push(['nat', pairs([['enabled', n.enabled], ['inside', n.inside.length ? n.inside.slice().sort() : undefined], ['outside', n.outside.length ? n.outside.slice().sort() : undefined]])]);
  } else if (nat.length) blockers.push({ what: 'nat_rules', why: 'the device has NAT rows but no NAT feature that owns them' });

  // the rows
  for (const kind of ['communication_matrix', 'nat_rules'] as RulesetKind[]) {
    const rows = input.rows[kind];
    for (const row of rows) {
      const id = cellText(row.id);
      const at = (col: string): string => `${kind}.${id || '(no id)'}.${col}`;
      for (const pr of rowProblems(kind, row).concat(refProblems(kind, row, input.ctx))) {
        if (pr.severity === 'error') blockers.push({ what: at(pr.column), why: pr.message });
        else notRepresented.push({ what: at(pr.column), why: `${pr.message} (the row is exported as written; empty is never ANY)` });
      }
      if (kind === 'communication_matrix' && parseEnum(ACTIONS, row.action || '') === 'DENY_REDIRECT' && cellText(row.egress) === '') blockers.push({ what: at('egress'), why: 'DENY_REDIRECT needs its target: a physical port of the device in egress' });
      if (id !== '' && (counts.get(id) || 0) > 1) blockers.push({ what: `${kind}.${id}.id`, why: `the id "${id}" is used by more than one row; an id is unique in the model` });
      if (id !== '' && input.unreviewed && input.unreviewed.has(id)) blockers.push({ what: `${kind}.${id}`, why: 'the row was converted from an older key and has not been reviewed' });
      for (const g of matchingGaps(kind, row)) notRepresented.push({ what: at('row'), why: `${kind === 'nat_rules' ? 'not simulated' : 'not evaluated'}: ${g}` });
    }
    if (rows.length) entries.push([kind, rows.map((r) => rowObj(kind, r))]);
  }
  return { entries, blockers, notRepresented };
}
