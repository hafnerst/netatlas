/**
 * What if a failure condition happens: a failure domain or a small explicit
 * set of components fails together, and the same baseline is compared with
 * the state after it. Structural consequences (what goes down or degrades,
 * devices cut off, relations without an underlay), the configured service
 * dependencies (unavailable, through an alternative, degraded, not
 * determinable), and,
 * when asked for, device pairs in a scope that lose reachability, with the
 * coverage of what was checked. A static what-if: no probability, no
 * convergence or recovery time. Bounded and deterministic; pure.
 */
import { Model } from '../model/types';
import { DepChange, ServiceDependency, compareDependencies, dependencyBaseline, serviceDependencies, DepState } from './dependencies';
import { FailureResult, FailureSummary, LostPair, ReachScope, SpofCandidate, blackholedUnder, failableRef, failureCondition, failureRefs, lostPairs, scopePairs, simulate, structuralImpact, summarize, Spof } from './failure';
import { StaticRouteVerdict } from './static-route';
import { Coverage, ResultInfo, configuredContext, resultInfo } from './result';
import { CapacityChange, CapacityResult, capacityAnalysis, compareCapacity } from './capacity';

/** At most this many components (after expanding the domains) fail in one what-if. */
export const WHATIF_MAX = 64;

export interface WhatIf {
  /** what fails, as given, and expanded */
  entries: string[];
  refs: string[];
  unknown: string[];
  domains: string[];
  /** the condition is larger than WHATIF_MAX: nothing was evaluated */
  tooLarge: boolean;
  result: FailureResult | null;
  summary: FailureSummary | null;
  structural: Spof | null;
  /**
   * static routes in use that the condition blackholes: their interface stays up, so their router keeps them while
   * the next hop is silent; the traffic to their prefix is lost and no floating route takes over (static-route.ts)
   */
  blackholed: StaticRouteVerdict[];
  deps: DepChange[];
  reach?: { pairs: LostPair[]; coverage: Coverage };
  /** the stated traffic against the stated capacity, before and after (not evaluated without traffic) */
  capacity?: { before: CapacityResult; after: CapacityResult; changes: CapacityChange[] };
  info: ResultInfo;
}

/** The devices that the dependencies name (relevant endpoints first in a bounded scope). */
export function relevantDevices(model: Model, deps: ServiceDependency[]): string[] {
  const s = new Set<string>();
  for (const d of deps) {
    s.add(d.consumer);
    for (const o of d.options) if (o.provider) s.add(o.provider);
  }
  return Array.from(s).sort();
}

/**
 * Evaluate a what-if. `baseline` is the dependencies' state without the
 * failure (computed when not given); `reach` adds pairwise reachability in
 * a scope.
 */
export function whatIf(model: Model, entries: string[], opts: { deps?: ServiceDependency[]; baseline?: Map<string, DepState>; reach?: ReachScope; capacityBaseline?: CapacityResult; exact?: boolean } = {}): WhatIf {
  // (exact: the entries are refs as picked — "device:core-a", "link:l1" — never resolved by id precedence)
  const fc = opts.exact ? exactCondition(model, entries) : failureCondition(model, entries);
  const scope = opts.exact ? `Outage of ${entries.map((e) => e.slice(e.indexOf(':') + 1)).join(', ')}` : fc.domains.length === 1 && entries.length === 1 ? `Failure domain ${fc.domains[0]}` : `Failure of ${entries.join(', ')}`;
  const out: WhatIf = { entries: entries.slice(), refs: fc.refs, unknown: fc.unknown, domains: fc.domains, tooLarge: fc.refs.length > WHATIF_MAX, result: null, summary: null, structural: null, blackholed: [], deps: [], info: resultInfo(configuredContext(scope)) };
  if (out.tooLarge || !fc.refs.length) {
    out.info.limits.push(out.tooLarge ? `The condition fails ${fc.refs.length} components; at most ${WHATIF_MAX} are evaluated together.` : 'Nothing of the model fails.');
    return out;
  }
  const res = simulate(model, fc.refs);
  out.result = res;
  out.summary = summarize(model, res);
  out.blackholed = blackholedUnder(model, res);
  const cand: SpofCandidate = { kind: 'device', ref: fc.refs[0], fail: fc.refs };
  out.structural = structuralImpact(model, cand, res);
  const deps = opts.deps || serviceDependencies(model);
  const baseline = opts.baseline || dependencyBaseline(model, deps);
  const hit = new Set(Array.from(failureRefs(res).keys()));
  const devDown = (d: string): boolean => res.devices.get(d) === 'down';
  out.deps = compareDependencies(model, deps, baseline, res.ctx, hit, devDown);
  // capacity: the stated traffic against the stated capacity, the same baseline (overload although still carried is said apart)
  const capBefore = opts.capacityBaseline || capacityAnalysis(model);
  const capAfter = capacityAnalysis(model, res.ctx);
  out.capacity = { before: capBefore, after: capAfter, changes: capBefore.evaluated ? compareCapacity(capBefore, capAfter) : [] };
  if (opts.reach) {
    const sp = scopePairs(model, opts.reach, relevantDevices(model, deps));
    const pairs = lostPairs(model, res, sp.pairs);
    out.reach = { pairs, coverage: { checked: sp.pairs.length, eligible: sp.eligible, unit: 'device pairs', truncated: sp.omitted.length > 0, omitted: sp.omitted.length ? `${sp.omitted.length} device${sp.omitted.length === 1 ? '' : 's'} beyond the limit (${sp.omitted.slice(0, 6).join(', ')}${sp.omitted.length > 6 ? ' …' : ''})` : undefined } };
  }
  out.info = resultInfo(
    configuredContext(scope),
    ['The failure propagates as the failure analysis models it: devices take their interfaces and cables down, aggregates and redundancy groups degrade or fail over, relations fail with their underlay. A static route is withdrawn (a floating route takes over) only when its own interface goes down; while that interface is up it stays in use even when its next hop failed behind a switch, and the traffic to it is lost.', 'The baseline is the configured model with nothing failed.'],
    ['Convergence and recovery times, timers and transient loss.', 'Probabilities: a what-if is a condition, not a reliability estimate.', 'Runtime behaviour of the services (sessions, retries, caches, lease renewals in progress).', 'Capacity is the stated traffic against the stated speeds: no queues, delay or hardware limits; a spread over equal-cost paths or bundle members is not assumed.'],
    out.reach ? out.reach.coverage : undefined,
  );
  return out;
}

/** A condition of exact refs: the failable ones, and what names nothing (no failure domain is expanded). */
function exactCondition(model: Model, refs: string[]): { refs: string[]; unknown: string[]; domains: string[] } {
  const ok = Array.from(new Set(refs.filter((r) => failableRef(model, r)))).sort();
  return { refs: ok, unknown: refs.filter((r) => !failableRef(model, r)), domains: [] };
}

/** The counts of a what-if's service comparison, by change. */
export function depCounts(w: WhatIf): { [k: string]: number } {
  const c: { [k: string]: number } = {};
  for (const d of w.deps) c[d.change] = (c[d.change] || 0) + 1;
  return c;
}
