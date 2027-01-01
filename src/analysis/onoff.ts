/**
 * What breaks when things are turned off (Analyze, "On / off"): a set of
 * devices, cables and interconnects (a power, signal or data line; and a failure domain's relations) is taken out of the configured model, and the answer is
 * counted in paths, the ordered pairs of addressed devices of the whole
 * architecture (at most PAIR_LIMIT of them, the same pairs every time):
 *
 *   lost      worked before and no longer do (a pair with an off or cut-off
 *             end is lost with it);
 *   rerouted  still work, over another way than before (or on some of their
 *             equal-cost paths only);
 *   kept      take the way they took.
 *
 * A path works when the answer comes back too (pair-way.ts, the rule Weak
 * spots and Failover time share). Counted apart: `undecided`, the working
 * paths that cross a policy which decides by the service, and `unsure`, the
 * pairs whose way the model does not establish (they are in no other count).
 *
 * The failure propagates as the failure analysis models it (`simulate`):
 * nothing of the model is changed and nothing is timed (a static what-if has
 * no convergence or recovery time). Pure, bounded and deterministic: the
 * result depends on the model and the set, never on the order of the set.
 */
import { FailureDomain, Model } from '../model/types';
import { nameWithId } from '../model/names';
import { FailureResult, ReachScope, Spof, domainRefs, failableRef, failureRefs, scopePairs, simulate, structuralImpact } from './failure';
import { WireLosses, wireLosses } from './wire-loss';
import { PairWay, configuredWay, pairWay, sameWay } from './pair-way';

/** At most this many ordered pairs are traced for one set (the devices named by nothing come last, by id). */
export const PAIR_LIMIT = 600;

/** The rerouted paths whose new way is marked in the diagram: at most this many. */
const NEW_WAY_PAIRS = 40;

export interface PairCounts {
  lost: number;
  rerouted: number;
  kept: number;
  /** of the rerouted and kept ones: a policy on the way decides by the service, and none is asked here */
  undecided: number;
  /** pairs left out: the model does not establish their way, before or after */
  unsure: number;
  /** the pairs that worked before (lost + rerouted + kept) */
  total: number;
  /** pairs the architecture has, and the number left out by the limit */
  eligible: number;
  omitted: number;
}

export interface OnOffImpact {
  /** the refs that are off (existing devices and cables, sorted) */
  off: string[];
  result: FailureResult | null;
  /** devices that are lost without being off themselves: cut off from the rest, or taken down with what is off (sorted) */
  lostDevices: string[];
  /** relations that go down although their ends are up */
  lostRelations: string[];
  pairs: PairCounts;
  /** the refs of the new ways the rerouted paths take (marked in the diagram) */
  newWay: Set<string>;
  /**
   * the rerouted paths, then the lost ones between devices that are up, then those with an end down, each in the order
   * they were checked (the failover timeline waits for these, the first ones first)
   */
  affected: Array<[string, string]>;
  /** the structural impact, when something was lost (null: none) */
  structural: Spof | null;
  /** the data and signals of the non-IP side that no longer arrive at devices that are up */
  wires: WireLosses;
}

const cmp = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);
const NO_PAIRS: PairCounts = { lost: 0, rerouted: 0, kept: 0, undecided: 0, unsure: 0, total: 0, eligible: 0, omitted: 0 };

/** Can this ref be switched off here? A device, a cable or an interconnect. */
export function switchable(model: Model, ref: string): boolean {
  return (ref.indexOf('device:') === 0 || ref.indexOf('link:') === 0 || ref.indexOf('interconnect:') === 0) && failableRef(model, ref);
}

/** Can this ref be off here? What has a switch of its own, and a relation: it goes off with a failure domain that lists it. */
export function canBeOff(model: Model, ref: string): boolean {
  return switchable(model, ref) || (ref.indexOf('relation:') === 0 && failableRef(model, ref));
}

/** The failure domains with something to turn off, by id, and what each turns off: the members the failure analysis fails for it. */
export function domainSwitches(model: Model): Array<{ domain: FailureDomain; refs: string[] }> {
  return model.failureDomains
    .map((domain) => ({ domain, refs: domainRefs(model, domain).filter((r) => canBeOff(model, r)).sort(cmp) }))
    .filter((d) => d.refs.length > 0)
    .sort((a, b) => cmp(a.domain.id, b.domain.id));
}

/** What turning off `refs` does (anything but a device, a cable, an interconnect or a relation is ignored). */
export function onOffImpact(model: Model, refs: string[], scope: ReachScope = { kind: 'entire' }): OnOffImpact {
  const off = Array.from(new Set(refs.filter((r) => canBeOff(model, r)))).sort(cmp);
  const none: OnOffImpact = { off, result: null, lostDevices: [], lostRelations: [], pairs: NO_PAIRS, newWay: new Set(), affected: [], structural: null, wires: { losses: [], cut: [], more: false } };
  if (!off.length) return none;
  const res = simulate(model, off);
  const structural = structuralImpact(model, { kind: 'device', ref: off[0], fail: off }, res);
  const lost = new Set<string>();
  if (structural) {
    for (const g of structural.isolated) g.forEach((d) => lost.add(d));
    structural.guests.forEach((d) => lost.add(d));
  }
  res.devices.forEach((st, d) => {
    if (st === 'down' && off.indexOf('device:' + d) < 0) lost.add(d);
  });
  const sp = scopePairs(model, scope, [], PAIR_LIMIT);
  // (what a path can lose: what is down, a cable or port that is degraded; a device merely degraded by one of its other ports changes nothing)
  const hit = new Map<string, string>();
  failureRefs(res).forEach((st, r) => {
    if (st === 'down' || r.indexOf('device:') !== 0) hit.set(r, st);
  });
  const counts: PairCounts = { lost: 0, rerouted: 0, kept: 0, undecided: 0, unsure: 0, total: 0, eligible: sp.eligible, omitted: sp.omitted.length };
  const newWay = new Set<string>();
  const rerouted: Array<[string, string]> = [];
  const lostPairs: Array<[string, string]> = [];
  const endDown: Array<[string, string]> = [];
  let shown = 0;
  const keep = (w: PairWay): void => {
    counts.total++;
    counts.kept++;
    if (w.undecided.length) counts.undecided++;
  };
  for (const [a, b] of sp.pairs) {
    const was = configuredWay(model, a, b);
    if (was.state === 'unsure') counts.unsure++;
    if (!works(was)) continue;
    if (res.devices.get(a) === 'down' || res.devices.get(b) === 'down') {
      counts.total++;
      counts.lost++;
      endDown.push([a, b]);
      continue;
    }
    if (!Array.from(was.refs).some((r) => hit.has(r))) {
      keep(was);
      continue;
    }
    const now = pairWay(model, a, b, res.ctx, was);
    if (now.state === 'unsure') {
      counts.unsure++;
      continue;
    }
    if (works(now) && sameWay(was, now)) {
      keep(now);
      continue;
    }
    counts.total++;
    if (works(now)) {
      counts.rerouted++;
      if (now.undecided.length) counts.undecided++;
      rerouted.push([a, b]);
      if (shown < NEW_WAY_PAIRS) {
        shown++;
        now.refs.forEach((r) => {
          if (!was.refs.has(r) && !hit.has(r)) newWay.add(r);
        });
      }
    } else {
      counts.lost++;
      lostPairs.push([a, b]);
    }
  }
  return { off, result: res, lostDevices: Array.from(lost).sort(cmp), lostRelations: structural ? structural.relations.slice() : [], pairs: counts, newWay, affected: rerouted.concat(lostPairs, endDown), structural, wires: wireLosses(model, res.ctx.lost || {}) };
}

/** Does the way work, on all of its paths or some? */
const works = (w: PairWay): boolean => w.state === 'ok' || w.state === 'partial';

const plural = (n: number, noun: string): string => `${n} ${noun}${n === 1 ? '' : 's'}`;

/** The summary in one sentence ('' when nothing is off). */
export function impactSentence(imp: OnOffImpact, model?: Model): string {
  if (!imp.off.length) return '';
  // (a device by its label and id, as the diagram and the On / off list name it; a cable by its id)
  const label = (id: string): string => {
    const d = model ? model.index.devices.get(id) : undefined;
    return d ? nameWithId(d) : id;
  };
  const names = imp.off.map((r) => (r.indexOf('device:') === 0 ? label(r.slice(7)) : r.slice(r.indexOf(':') + 1)));
  const what = names.length <= 3 ? names.join(', ') : `${names.slice(0, 3).join(', ')} and ${names.length - 3} more`;
  const p = imp.pairs;
  const bits: string[] = [];
  const noPower = imp.result ? imp.result.powerless.size : 0;
  if (imp.lostDevices.length) bits.push(`${plural(imp.lostDevices.length, 'device')} lost (${imp.lostDevices.slice(0, 4).map(label).join(', ')}${imp.lostDevices.length > 4 ? ', …' : ''})${noPower ? `, ${noPower === imp.lostDevices.length ? (noPower === 1 ? '' : 'all ') : `${noPower} of them `}without power` : ''}`);
  if (imp.lostRelations.length) bits.push(`${plural(imp.lostRelations.length, 'relation')} down`);
  const noWire = new Set(imp.wires.losses.reduce((l, x) => l.concat(x.devices.map((d) => d.device)), [] as string[])).size;
  if (noWire) bits.push(`${Array.from(new Set(imp.wires.losses.map((x) => (x.cls === 'data' ? 'data' : 'signals')))).sort(cmp).join(' and ')} lost for ${plural(noWire, 'device')}`);
  if (p.total) bits.push(`${p.lost} of ${plural(p.total, 'path')} lost, ${p.rerouted} rerouted, ${p.kept} kept`);
  if (!bits.length) return `With ${what} off, nothing is lost${p.total ? `: all ${plural(p.total, 'path')} are kept` : ''}.`;
  const more = p.undecided ? ` ${p.undecided} of the paths left cross${p.undecided === 1 ? 'es' : ''} a policy that decides by the service.` : '';
  const open = p.unsure ? ` ${plural(p.unsure, 'more path')} ${p.unsure === 1 ? 'is' : 'are'} not counted: the model does not establish ${p.unsure === 1 ? 'its' : 'their'} way.` : '';
  return `With ${what} off: ${bits.join('; ')}.${more}${open}`;
}
