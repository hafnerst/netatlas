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
 *   - an ACL / firewall feature that is not off has no `default_action`;
 *   - rows exist but their feature does not (nobody owns them);
 *   - a row has an error (bad grammar, a reference that does not resolve,
 *     DENY_REDIRECT without a physical egress, a missing or wrong id);
 *   - an id is used twice.
 * It LEAVES OUT a free text (description, source, Comment, a host label) that holds a line break, a control or direction
 * character or what looks like a secret, and reports the cell without its text; the row stays.
 * It only REPORTS (not_represented): a row with an empty field that should be
 * filled in (not evaluated), host bits in a prefix, and a row the simulation
 * does not take (`matchingGaps`).
 */
import { inspectionList } from './inspection';
import { pairedAddressColumn } from '../model/host-list';
import { groupsFilteringNothing } from './checks-rulesets';
import { ACTIONS, COLUMNS, RulesetDeviceCtx, RulesetKind, RulesetRow, allProblems, canonicalCell, cellText, matchingGaps, parseEnum } from '../model/ruleset';
import { natHostNets, rulesetCtx } from '../model/ruleset-ctx';
import { formatAddr, networkOf } from './ipmath';
import { natSides } from '../model/nat-ways';
import { capabilities } from '../model/capabilities';
import { builtInServices } from '../model/service-registry';
import type { Device, Model } from '../model/types';
import type { DcFinding, DcObj, DcValue, FeatureBlock } from './device-config';

export interface RulesetFeatureInput {
  /** the ACL / firewall feature, when the device has one */
  policy?: {
    enabled?: boolean;
    defaultAction?: string;
    stateful?: boolean;
    zones: ReadonlyArray<{ name: string; interfaces: readonly string[] }>;
    filterGroups: ReadonlyArray<{ name: string; kind?: string; defaultAction?: string; bind: ReadonlyArray<{ at: string; dir: string }> }>;
    /** the groups whose bindings all name nothing of the device (checks-rulesets.ts groupsFilteringNothing) */
    filtersNothing?: readonly string[];
  };
  /** the NAT feature, when the device has one; its inside and outside as its rows say (model/nat-ways.ts natSides) */
  nat?: { enabled?: boolean; hairpin?: boolean; inside: readonly string[]; outside: readonly string[] };
  rows: { [k in RulesetKind]: readonly RulesetRow[] };
  /** every row id of the whole model, with repeats: an id is unique per model */
  allIds: Iterable<string>;
  ctx: RulesetDeviceCtx;
  /** the addresses a NAT row's host name stands for in the model; null: nothing resolves it; undefined: no name (empty, ANY) */
  natPrefixes?: (row: RulesetRow, column: 's-host' | 'd-host') => string[] | null | undefined;
}

const pairs = (e: Array<[string, DcValue | undefined]>): DcObj => ({ entries: e.filter((x): x is [string, DcValue] => x[1] !== undefined) });

/** A row as the document writes it; `leftOut`: the free-text columns it leaves out. */
function rowObj(kind: RulesetKind, row: RulesetRow, leftOut: ReadonlySet<string>, prefixes?: RulesetFeatureInput['natPrefixes']): DcObj {
  const e: Array<[string, DcValue | undefined]> = [['id', row.id]];
  for (const c of COLUMNS[kind]) {
    const t = cellText(row[c.id]);
    if (t !== '' && !leftOut.has(c.id)) e.push([c.id, canonicalCell(kind, c.id, t)]);
    // the prefixes behind a NAT row's name: the file has no table of networks to look it up in
    if (kind === 'nat_rules' && prefixes && (c.id === 's-host' || c.id === 'd-host')) {
      const p = prefixes(row, c.id);
      if (p && p.length) e.push([c.id === 's-host' ? 's-prefix' : 'd-prefix', p]);
    }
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
    // (a policy that is off filters nothing: its state is complete without one)
    if (p.enabled !== false && p.defaultAction === undefined) blockers.push({ what: 'policy.default_action', why: 'the ACL / firewall feature has no default action (allow or deny); none is ever assumed' });
    entries.push([
      'policy',
      pairs([
        ['enabled', p.enabled],
        ['default_action', p.defaultAction],
        ['default_action_scope', p.defaultAction === undefined ? undefined : 'transit'],
        ['stateful', p.stateful],
        ['zones', p.zones.length ? p.zones.map((z) => pairs([['name', z.name], ['interfaces', z.interfaces.slice().sort()]])) : undefined],
        ['filter_groups', p.filterGroups.length ? p.filterGroups.map((g) => pairs([['name', g.name], ['kind', g.kind], ['default_action', g.defaultAction], ['bind', g.bind.length ? g.bind.map((b) => pairs([['at', b.at], ['dir', b.dir]])) : undefined]])) : undefined],
      ]),
    ]);
    // the default action decides transit only: without a group for the device's own traffic, its services are open
    if (p.enabled !== false && !p.filterGroups.some((g) => g.kind === 'input' || g.kind === 'control-plane')) notRepresented.push({ what: 'policy.input', why: 'no filter group of kind input or control-plane: traffic to the device itself is not filtered (default_action covers transit traffic only)' });
    // a group whose bindings name nothing filters nothing: said, so a hardening review sees it (it-security)
    for (const name of p.filtersNothing || []) notRepresented.push({ what: `policy.filter_groups.${name}`, why: 'none of its bindings names a port, interface, zone or VLAN of the device: it filters nothing (exported as written)' });
  } else if (cm.length) blockers.push({ what: 'communication_matrix', why: 'the device has communication matrix rows but no ACL / firewall feature that owns them' });
  const n = input.nat;
  if (n) {
    if (n.enabled === undefined) blockers.push({ what: 'nat.enabled', why: 'the NAT feature does not state whether it is enabled; not stated is neither enabled nor disabled' });
    entries.push(['nat', pairs([['enabled', n.enabled], ['inside', n.inside.length ? n.inside.slice().sort() : undefined], ['outside', n.outside.length ? n.outside.slice().sort() : undefined], ['hairpin', n.hairpin]])]);
    // two rows can put one interface on both sides (one row alone is a warning of the row)
    for (const i of n.inside.filter((x) => n.outside.indexOf(x) >= 0).sort()) notRepresented.push({ what: `nat.inside.${i}`, why: `the NAT rows make ${i} both an inside and an outside interface (written in both lists)` });
  } else if (nat.length) blockers.push({ what: 'nat_rules', why: 'the device has NAT rows but no NAT feature that owns them' });

  // the rows
  for (const kind of ['communication_matrix', 'nat_rules'] as RulesetKind[]) {
    const rows = input.rows[kind];
    const objs: DcObj[] = [];
    for (const row of rows) {
      const leftOut = new Set<string>();
      const id = cellText(row.id);
      const at = (col: string): string => `${kind}.${id || '(no id)'}.${col}`;
      for (const pr of allProblems(kind, row, input.ctx)) {
        if (pr.severity === 'error') blockers.push({ what: at(pr.column), why: pr.message });
        else if (pr.leftOut) {
          leftOut.add(pr.column);
          notRepresented.push({ what: at(pr.column), why: `${pr.message} (the rest of the row is exported)` });
        }
        else notRepresented.push({ what: at(pr.column), why: `${pr.message} (the row is exported as written; empty is never ANY)` });
      }
      if (kind === 'communication_matrix' && parseEnum(ACTIONS, row.action || '') === 'DENY_REDIRECT' && cellText(row.egress) === '') blockers.push({ what: at('egress'), why: 'DENY_REDIRECT needs its target: a physical port of the device in egress' });
      if (id !== '' && (counts.get(id) || 0) > 1) blockers.push({ what: `${kind}.${id}.id`, why: `the id "${id}" is used by more than one row; an id is unique in the model` });
      if (kind === 'nat_rules' && input.natPrefixes) {
        for (const c of ['s-host', 'd-host'] as const) {
          // (the row's own address of that end says it without the name)
          const pair = pairedAddressColumn('nat_rules', row, c);
          const said = !!pair && cellText(row[pair]) !== '';
          if (!said && input.natPrefixes(row, c) === null) notRepresented.push({ what: at(c), why: leftOut.has(c) ? 'the name is left out and stands for no IPv4 address or network of the model: the file does not say this end of the row' : 'the name stands for no IPv4 address or network of the model: the file has only the name' });
        }
      }
      for (const g of matchingGaps(kind, row)) notRepresented.push({ what: at('row'), why: `${kind === 'nat_rules' ? 'not simulated' : 'not evaluated'}: ${g}` });
      objs.push(rowObj(kind, row, leftOut, input.natPrefixes));
    }
    if (rows.length) entries.push([kind, objs]);
  }
  return { entries, blockers, notRepresented };
}

/** Does a row's address cell pin one of the host's addresses (its address part equals one of them)? Then the name is no longer ambiguous. */
function pinned(cell: string | undefined, addresses: readonly string[]): boolean {
  const a = cellText(cell).split('/')[0];
  return addresses.some((x) => x.split('/')[0] === a);
}

/** The IPv4 prefixes a NAT row's host name stands for: a network's, a device's or interface's addresses, or a host of the host list. */
function natPrefixes(model: Model, row: RulesetRow, column: 's-host' | 'd-host'): string[] | null | undefined {
  const t = cellText(row[column]);
  if (t === '' || t.toUpperCase() === 'ANY') return undefined;
  const v4 = natHostNets(model, t).map((p) => `${formatAddr(networkOf(p))}/${p.prefix}`);
  // several addresses: the one the row's own address names, when it does
  const pair = pairedAddressColumn('nat_rules', row, column);
  const own = pair ? cellText(row[pair]) : '';
  const one = v4.length > 1 && own !== '' ? v4.filter((x) => x === own.split('/')[0] + '/32') : [];
  const out = Array.from(new Set(one.length ? one : v4)).sort();
  return out.length ? out : null;
}

/** The security function of a device that the document leaves out and that blocks nothing (its rows or block list would). */
function securityGaps(model: Model, dev: Device): DcFinding[] {
  const caps = capabilities(dev);
  const out: DcFinding[] = [];
  const sep = dev.separation;
  if ((caps.securityGateway || sep) && !(sep && sep.rules.length)) {
    const why = sep && sep.implementation ? 'its Domain separation has no transfer rules' : 'its Domain separation has no implementation chosen';
    out.push({ what: 'services.separation', why: `${why}: it transfers nothing between its domains, and the document does not carry the separation` });
  }
  const insp = dev.appServices ? dev.appServices.get('inspection') : undefined;
  const like = { type: dev.type, mode: dev.mode, layer3: dev.layer3 };
  if ((insp || builtInServices(like).some((x) => x.id === 'inspection')) && !inspectionList(model, dev.id).length) {
    out.push({ what: 'services.inspection', why: `its Inspection names nothing to ${dev.mode === 'passive' ? 'alert on' : 'block: it passes everything'}, and the document does not carry the inspection` });
  }
  if (caps.firewallPolicy && !dev.policy && !(dev.commMatrix && dev.commMatrix.length)) {
    out.push({ what: 'policy', why: 'the firewall has no policy: whether it filters is not stated, and the document says nothing about it' });
  }
  return out;
}

/**
 * The features block of a device from the model: the rows as written, the state and settings of the ACL / firewall and
 * NAT features, and what blocks. Blocks besides the rows' own (see rulesetFeatures):
 *   - a host name in a row that stands for several addresses, when the row's address does not pin one of them (the name
 *     would not say which address the row means);
 *   - what the document cannot carry yet and that acts as policy: the inspection's `block` list and a Security gateway's
 *     separation rules.
 * A security function that is there but says nothing is not silent (what a reader of the file could take for plain ports):
 * a Domain separation without rules, an Inspection without a block list and a firewall without a policy each give one
 * `not_represented` line.
 */
export function deviceRulesetFeatures(model: Model, dev: Device): FeatureBlock {
  const nat = dev.appServices ? dev.appServices.get('nat') : undefined;
  const allIds: string[] = [];
  for (const d of model.devices) for (const r of (d.commMatrix || []).concat(d.natRules || [])) if (r.id) allIds.push(r.id);
  const pol = dev.policy;
  const ctx = rulesetCtx(model, dev);
  const out = rulesetFeatures({
    policy: pol ? { enabled: pol.enabled, defaultAction: pol.defaultAction, stateful: pol.stateful, zones: pol.zones, filterGroups: pol.filterGroups, filtersNothing: groupsFilteringNothing(dev).map((x) => x.group.name) } : undefined,
    nat: nat ? { enabled: typeof nat.values.enabled === 'boolean' ? nat.values.enabled : undefined, hairpin: typeof nat.values.hairpin === 'boolean' ? nat.values.hairpin : undefined, ...natSides(dev, dev.natRules || []) } : undefined,
    rows: { communication_matrix: dev.commMatrix || [], nat_rules: dev.natRules || [] },
    allIds,
    ctx,
    natPrefixes: (row, column) => natPrefixes(model, row, column),
  });
  const blockers = out.blockers.slice();
  const insp = dev.appServices ? dev.appServices.get('inspection') : undefined;
  if (insp && insp.values.block !== undefined && (!Array.isArray(insp.values.block) || inspectionList(model, dev.id).length)) blockers.push({ what: 'services.inspection.block', why: 'an inspection’s block list acts as policy and has no rows yet: the document cannot carry it, and leaving it out could change what the device allows' });
  if (dev.separation && dev.separation.rules.length) blockers.push({ what: 'services.separation.rules', why: 'a Security gateway’s transfer rules act as policy and have no rows yet: the document cannot carry them' });
  const notRepresented = out.notRepresented.concat(securityGaps(model, dev));
  // a host name that stands for several addresses
  for (const [kind, rows] of [['communication_matrix', dev.commMatrix || []], ['nat_rules', dev.natRules || []]] as Array<[RulesetKind, RulesetRow[]]>) {
    for (const row of rows) {
      for (const host of ['s-host', 'd-host'] as const) {
        const ip = pairedAddressColumn(kind, row, host);
        const t = cellText(row[host]);
        const ref = t !== '' && ctx.host ? ctx.host(t) : null;
        if (ref && ref.addresses && ref.addresses.length > 1 && !pinned(ip ? row[ip] : undefined, ref.addresses)) {
          blockers.push({ what: `${kind}.${cellText(row.id) || '(no id)'}.${host}`, why: `"${t}" stands for ${ref.addresses.length} addresses and ${ip ? `${ip} names none of them` : 'no field of the row names one of them'}: the file would not say which one the row means` });
        }
      }
    }
  }
  return { entries: out.entries, blockers, notRepresented };
}
