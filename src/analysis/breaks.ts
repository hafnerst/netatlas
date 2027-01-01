/**
 * The services a failure breaks, for the lines under What breaks: which kind of service is lost or degraded for how many
 * devices that are still up. The rules are the dependencies' (dependencies.ts); this file only counts them. A device
 * that is off or down itself is not counted: it is lost, not without a service.
 */
import { Model } from '../model/types';
import { DEP_LABEL, DepKind, DepState, ServiceDependency, compareDependencies, dependencyBaseline, serviceDependencies } from './dependencies';
import { FailureResult, LostService, failureRefs } from './failure';

export interface ServiceBreak {
  kind: DepKind;
  /** no provider is left (lost), or only a worse one (degraded) */
  state: 'lost' | 'degraded';
  /** the devices that are up and depend on it, sorted */
  devices: string[];
}

export interface Breaks {
  services: ServiceBreak[];
  /** services the model does not decide under this failure though they were there without it, by name */
  undecided: string[];
  /** how many services the model states at all */
  stated: number;
}

interface Baseline {
  deps: ServiceDependency[];
  states: Map<string, DepState>;
}

const cmp = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);
const baselines = new WeakMap<Model, Baseline>();

function baselineOf(model: Model): Baseline {
  let b = baselines.get(model);
  if (!b) {
    const deps = serviceDependencies(model);
    baselines.set(model, (b = { deps, states: dependencyBaseline(model, deps) }));
  }
  return b;
}

/** What the failure `res` of `refs` does to the services the model states. */
export function serviceBreaks(model: Model, res: FailureResult): Breaks {
  const base = baselineOf(model);
  const out: Breaks = { services: [], undecided: [], stated: base.deps.length };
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
  return out;
}

/** The services lost under a failure, for the weak spots (failure.ts), by the rule of What breaks. */
export function lostServices(model: Model): (res: FailureResult) => LostService[] {
  return (res) => serviceBreaks(model, res).services.filter((s) => s.state === 'lost').map(({ kind, devices }) => ({ kind, devices }));
}

/** "Name resolution lost for 12 devices" (what the device misses, where the kind's own name says whom it asks) */
const MISSED: { [k in DepKind]?: string } = { application: 'Application connection', mqtt: 'MQTT connection', timing: 'Time synchronization', position: 'Position', syslog: 'Syslog', aaa: 'Login (AAA)' };
export function serviceBreakText(b: LostService & { state?: ServiceBreak['state'] }): string {
  return `${MISSED[b.kind] || DEP_LABEL[b.kind]} ${b.state || 'lost'} for ${b.devices.length} device${b.devices.length === 1 ? '' : 's'}`;
}
