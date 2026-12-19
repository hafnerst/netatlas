/**
 * What breaks when things are turned off (Analyze, "On / off"): a set of
 * devices and cables is taken out of the configured model, and the answer is
 * counted in paths, the ordered pairs of addressed devices of the whole
 * architecture (at most PAIR_LIMIT of them, the same pairs every time):
 *
 *   lost      reached each other before and no longer do (a pair with an off
 *             or cut-off end is lost with it);
 *   rerouted  still reach each other, over another way than before (or on
 *             some of their equal-cost paths only);
 *   kept      their way did not touch anything that is off.
 *
 * The failure propagates as the failure analysis models it (`simulate`):
 * nothing of the model is changed and nothing is timed (a static what-if has
 * no convergence or recovery time). Pure, bounded and deterministic: the
 * result depends on the model and the set, never on the order of the set.
 */
import { Model } from '../model/types';
import { FailureResult, ReachScope, Spof, failableRef, failureRefs, scopePairs, simulate, structuralImpact } from './failure';
import { pathRefs, tracePath } from './trace';

/** At most this many ordered pairs are traced for one set (the devices named by nothing come last, by id). */
export const PAIR_LIMIT = 600;

/** The rerouted paths whose new way is marked in the diagram: at most this many. */
const NEW_WAY_PAIRS = 40;

export interface PairCounts {
  lost: number;
  rerouted: number;
  kept: number;
  /** the pairs that reached each other before (lost + rerouted + kept) */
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
}

const cmp = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);
const NO_PAIRS: PairCounts = { lost: 0, rerouted: 0, kept: 0, total: 0, eligible: 0, omitted: 0 };

/** Can this ref be switched off here? A device or a cable. */
export function switchable(model: Model, ref: string): boolean {
  return (ref.indexOf('device:') === 0 || ref.indexOf('link:') === 0) && failableRef(model, ref);
}

interface Way {
  ok: boolean;
  partial: boolean;
  refs: Set<string>;
}

/** per model and ordered pair: its way with nothing off */
const before = new WeakMap<Model, Map<string, Way>>();

function wayOf(model: Model, a: string, b: string, ctx?: FailureResult['ctx']): Way {
  const t = tracePath(model, { from: a, to: b }, ctx);
  const refs = new Set<string>();
  for (const p of t.paths) pathRefs(p).forEach((r) => refs.add(r));
  if (t.error || !t.paths.length) return { ok: false, partial: false, refs };
  const reached = t.paths.filter((p) => p.end.kind === 'reached').length;
  return { ok: reached === t.paths.length, partial: reached > 0 && reached < t.paths.length, refs };
}

/** What turning off `refs` does (anything but a device or a cable is ignored). */
export function onOffImpact(model: Model, refs: string[], scope: ReachScope = { kind: 'entire' }): OnOffImpact {
  const off = Array.from(new Set(refs.filter((r) => switchable(model, r)))).sort(cmp);
  const none: OnOffImpact = { off, result: null, lostDevices: [], lostRelations: [], pairs: NO_PAIRS, newWay: new Set(), affected: [], structural: null };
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
  let cache = before.get(model);
  if (!cache) before.set(model, (cache = new Map()));
  // (what a path can lose: what is down, a cable or port that is degraded; a device merely degraded by one of its other ports changes nothing)
  const hit = new Map<string, string>();
  failureRefs(res).forEach((st, r) => {
    if (st === 'down' || r.indexOf('device:') !== 0) hit.set(r, st);
  });
  const counts: PairCounts = { lost: 0, rerouted: 0, kept: 0, total: 0, eligible: sp.eligible, omitted: sp.omitted.length };
  const newWay = new Set<string>();
  const rerouted: Array<[string, string]> = [];
  const lostPairs: Array<[string, string]> = [];
  const endDown: Array<[string, string]> = [];
  let shown = 0;
  for (const [a, b] of sp.pairs) {
    const k = a + '\n' + b;
    let was = cache.get(k);
    if (was === undefined) cache.set(k, (was = wayOf(model, a, b)));
    if (!(was.ok || was.partial)) continue;
    counts.total++;
    if (res.devices.get(a) === 'down' || res.devices.get(b) === 'down') {
      counts.lost++;
      endDown.push([a, b]);
      continue;
    }
    if (!Array.from(was.refs).some((r) => hit.has(r))) {
      counts.kept++;
      continue;
    }
    const now = wayOf(model, a, b, res.ctx);
    if (now.ok || now.partial) {
      counts.rerouted++;
      rerouted.push([a, b]);
      if (shown < NEW_WAY_PAIRS) {
        shown++;
        now.refs.forEach((r) => {
          if (!was!.refs.has(r) && !hit.has(r)) newWay.add(r);
        });
      }
    } else {
      counts.lost++;
      lostPairs.push([a, b]);
    }
  }
  return { off, result: res, lostDevices: Array.from(lost).sort(cmp), lostRelations: structural ? structural.relations.slice() : [], pairs: counts, newWay, affected: rerouted.concat(lostPairs, endDown), structural };
}

const plural = (n: number, noun: string): string => `${n} ${noun}${n === 1 ? '' : 's'}`;

/** The summary in one sentence ('' when nothing is off). */
export function impactSentence(imp: OnOffImpact): string {
  if (!imp.off.length) return '';
  const names = imp.off.map((r) => r.slice(r.indexOf(':') + 1));
  const what = names.length <= 3 ? names.join(', ') : `${names.slice(0, 3).join(', ')} and ${names.length - 3} more`;
  const p = imp.pairs;
  const bits: string[] = [];
  if (imp.lostDevices.length) bits.push(`${plural(imp.lostDevices.length, 'device')} lost (${imp.lostDevices.slice(0, 4).join(', ')}${imp.lostDevices.length > 4 ? ', …' : ''})`);
  if (imp.lostRelations.length) bits.push(`${plural(imp.lostRelations.length, 'relation')} down`);
  if (p.total) bits.push(`${p.lost} of ${plural(p.total, 'path')} lost, ${p.rerouted} rerouted, ${p.kept} kept`);
  if (!bits.length) return `With ${what} off, nothing is lost${p.total ? `: all ${plural(p.total, 'path')} are kept` : ''}.`;
  return `With ${what} off: ${bits.join('; ')}.`;
}
