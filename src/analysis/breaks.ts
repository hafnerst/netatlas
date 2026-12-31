/**
 * The services and requirements a failure breaks, for the lines under What breaks: which kind of service is lost or
 * degraded for how many devices that are still up, and which saved requirements are no longer met. The rules are the
 * dependencies' (dependencies.ts) and the requirements' own (expectations.ts, whatif.ts `expChange`); this file only
 * counts them. A device that is off or down itself is not counted: it is lost, not without a service.
 */
import { Model } from '../model/types';
import { DEP_LABEL, DepKind, DepState, ServiceDependency, compareDependencies, dependencyBaseline, serviceDependencies } from './dependencies';
import { ExpectationResult, evaluateExpectation } from './expectations';
import { FailureResult, failureRefs, simulate } from './failure';
import { expChange } from './whatif';

export interface ServiceBreak {
  kind: DepKind;
  /** no provider is left (lost), or only a worse one (degraded) */
  state: 'lost' | 'degraded';
  /** the devices that are up and depend on it, sorted */
  devices: string[];
}

export interface RequirementBreak {
  id: string;
  name: string;
  /** "blocked" traffic that now passes, or something required that no longer works */
  isolation: boolean;
  /** its own source is off or down itself (listed last: that follows from what is off) */
  sourceDown: boolean;
  reason: string;
}

export interface Breaks {
  services: ServiceBreak[];
  requirements: RequirementBreak[];
  /** services and requirements the model does not decide under this failure though they were met without it, by name */
  undecided: string[];
  /** requirements left out: only the first ones are evaluated (REQS_MAX, CONDITIONS_MAX) */
  notEvaluated: number;
  /** how many services and requirements the model states at all */
  stated: number;
}

interface Baseline {
  deps: ServiceDependency[];
  states: Map<string, DepState>;
  /** each requirement as it is, by its place (worked out when first needed) */
  reqs: Map<number, ExpectationResult>;
}

/** At most this many requirements, and this many different failure conditions among them, are evaluated for one answer. */
export const REQS_MAX = 300;
export const CONDITIONS_MAX = 40;

const cmp = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);
const baselines = new WeakMap<Model, Baseline>();

function baselineOf(model: Model): Baseline {
  let b = baselines.get(model);
  if (!b) {
    const deps = serviceDependencies(model);
    baselines.set(model, (b = { deps, states: dependencyBaseline(model, deps), reqs: new Map() }));
  }
  return b;
}

/** What the failure `res` of `refs` does to the services and requirements the model states. */
export function serviceBreaks(model: Model, refs: string[], res: FailureResult): Breaks {
  const base = baselineOf(model);
  const out: Breaks = { services: [], requirements: [], undecided: [], notEvaluated: 0, stated: base.deps.length + model.expectations.length };
  const by = new Map<string, Set<string>>();
  const changes = compareDependencies(model, base.deps, base.states, res.ctx, new Set(failureRefs(res).keys()), (d) => res.devices.get(d) === 'down');
  for (const c of changes) {
    if (c.change === 'indeterminate' && c.before.verdict === 'satisfied') out.undecided.push(c.dep.text);
    if (c.change !== 'unavailable' && c.change !== 'degraded') continue;
    const k = `${c.change === 'unavailable' ? 'lost' : 'degraded'} ${c.dep.kind}`;
    by.set(k, (by.get(k) || new Set<string>()).add(c.dep.consumer));
  }
  by.forEach((devs, k) => {
    const [state, kind] = k.split(' ') as [ServiceBreak['state'], DepKind];
    out.services.push({ kind, state, devices: Array.from(devs).sort(cmp) });
  });
  out.services.sort((a, b) => cmp(b.state, a.state) || b.devices.length - a.devices.length || cmp(a.kind, b.kind));
  // (many requirements state the same failure or none: each condition is worked out once)
  const known = new Map<string, FailureResult>([[refs.slice().sort(cmp).join('\n'), res]]);
  const under = (r: string[]): FailureResult => {
    const key = r.join('\n');
    if (!known.has(key)) known.set(key, simulate(model, r));
    return known.get(key) as FailureResult;
  };
  const conditions = new Set<string>();
  model.expectations.forEach((e, i) => {
    const own = e.failure.slice().sort(cmp).join('\n');
    if (i >= REQS_MAX || (!conditions.has(own) && conditions.size >= CONDITIONS_MAX)) {
      out.notEvaluated++;
      return;
    }
    conditions.add(own);
    if (!base.reqs.has(i)) base.reqs.set(i, evaluateExpectation(model, e, null, under));
    const before = base.reqs.get(i) as ExpectationResult;
    const after = evaluateExpectation(model, { ...e, failure: e.failure.concat(refs) }, null, under);
    const c = expChange(before, after).change;
    if (c === 'availability-lost' || c === 'isolation-violated') out.requirements.push({ id: e.id, name: e.name, isolation: c === 'isolation-violated', sourceDown: !!after.unavailable && after.unavailable.end === 'source', reason: after.reason });
    else if (c === 'indeterminate' && before.verdict === 'satisfied') out.undecided.push(e.name || e.id);
  });
  out.requirements.sort((a, b) => Number(a.sourceDown) - Number(b.sourceDown) || cmp(a.id, b.id));
  return out;
}

/** "Name resolution lost for 12 devices" (what the device misses, where the kind's own name says whom it asks) */
const MISSED: { [k in DepKind]?: string } = { application: 'Application connection', mqtt: 'MQTT connection', timing: 'Time synchronization', position: 'Position', syslog: 'Syslog', aaa: 'Login (AAA)' };
export function serviceBreakText(b: ServiceBreak): string {
  return `${MISSED[b.kind] || DEP_LABEL[b.kind]} ${b.state} for ${b.devices.length} device${b.devices.length === 1 ? '' : 's'}`;
}
