/**
 * The way between two devices as What breaks, Weak spots and Failover time
 * count it, one rule for all three:
 *
 *   ends     the destination at the address a sender takes for the device
 *            (communication.ts appAddress), the source at the address its
 *            route gives it (egressSource) — as Trace path and the
 *            simulation's pings do. Under a failure the destination keeps the
 *            address it had before: who sends to it knows no other;
 *   both     a path works only when the answer comes back
 *   ways     (trace.ts returnRequest);
 *   state    'ok' on every equal-cost path in both directions, 'partial' on
 *            some, 'unsure' when the model does not establish it (a cable
 *            that is not drawn, a tunnel end without a known address, a
 *            route that only route targets between devices would bring),
 *            'lost' else. What a policy would decide by the service is
 *            listed in `undecided`: the path counts, with that said.
 *
 * Pure and deterministic.
 */
import { Model } from '../model/types';
import { appAddress, egressSource, undecidedOn } from './communication';
import { RoutingCtx } from './routing';
import { Trace, pathRefs, returnRequest, tracePath } from './trace';

export interface PairWay {
  state: 'ok' | 'partial' | 'unsure' | 'lost';
  /** where and why it stops, first on the way there ('' when it works) */
  detail: string;
  /** what the paths of both directions touch */
  refs: Set<string>;
  /** the same without what is no part of the way itself (the networks and routes along it): two ways are one when these are equal */
  way: Set<string>;
  /** the devices where a direction stops */
  stops: Set<string>;
  /** the destination's address (without its prefix length) */
  address: string;
  /** the interface that has it */
  iface?: string;
  /** decisions a policy on the way leaves open without a service */
  undecided: string[];
}

type State = PairWay['state'];
const WORST: State[] = ['lost', 'unsure', 'partial', 'ok'];

function stateOf(t: Trace): { state: State; detail: string } {
  if (t.error || !t.paths.length) return { state: 'lost', detail: t.error || 'no path' };
  let reached = 0;
  let unsure = '';
  let bad = '';
  for (const p of t.paths) {
    const e = p.end;
    if (e.kind === 'reached' && !e.unsure) reached++;
    else if (e.kind === 'reached') unsure = unsure || (e.unsure as { text: string }).text;
    else if (e.kind === 'stopped' && e.reason === 'vpn-route') unsure = unsure || e.detail;
    else if (!bad) bad = e.kind === 'stopped' ? `stops at ${e.device}: ${e.detail}` : e.kind === 'exits' ? `leaves the model at ${e.device}` : `delivered by ${e.device}`;
  }
  if (reached === t.paths.length) return { state: 'ok', detail: '' };
  if (reached) return { state: 'partial', detail: bad || unsure };
  return unsure ? { state: 'unsure', detail: unsure } : { state: 'lost', detail: bad };
}

/** The way from `from` to `to` and back in a state (none: the configured model), to the address it had in `was`. */
export function pairWay(model: Model, from: string, to: string, ctx: RoutingCtx = {}, was?: PairWay): PairWay {
  const out: PairWay = { state: 'lost', detail: 'no path', refs: new Set(), way: new Set(), stops: new Set(), address: was ? was.address : '', undecided: [] };
  if (was && was.iface !== undefined) out.iface = was.iface;
  let src: string | undefined;
  if (!was) {
    for (const v of [4, 6] as const) {
      const d = appAddress(model, to, v, undefined, ctx);
      if (!d) continue;
      const s = egressSource(model, from, d.address, ctx);
      if (!out.address || s) {
        out.address = d.address;
        out.iface = d.iface;
      }
      if (s) {
        src = s.iface;
        break;
      }
    }
  } else if (out.address) {
    const s = egressSource(model, from, out.address, ctx);
    if (s) src = s.iface;
  }
  const add = (t: Trace): void => {
    for (const p of t.paths) {
      pathRefs(p).forEach((r) => {
        out.refs.add(r);
        if (r.indexOf('network:') !== 0 && r.indexOf('route:') !== 0) out.way.add(r);
      });
      if (p.end.kind === 'stopped') out.stops.add(p.end.device);
    }
    for (const u of undecidedOn(t)) if (out.undecided.indexOf(u) < 0) out.undecided.push(u);
  };
  const there = tracePath(model, { from: src !== undefined ? `${from}:${src}` : from, to: out.iface !== undefined ? `${to}:${out.iface}` : to, ...(out.address ? { family: out.address.indexOf(':') >= 0 ? (6 as const) : (4 as const) } : {}) }, ctx);
  add(there);
  const a = stateOf(there);
  out.state = a.state;
  out.detail = a.detail;
  if (a.state === 'lost') return out;
  const req = returnRequest(there);
  if (!req) return { ...out, state: 'lost', detail: 'the answer has no address to go to' };
  const back = tracePath(model, req, ctx);
  add(back);
  const b = stateOf(back);
  if (WORST.indexOf(b.state) < WORST.indexOf(a.state)) {
    out.state = b.state;
    out.detail = `the answer ${b.detail}`;
  }
  return out;
}

const same = (a: Set<string>, b: Set<string>): boolean => a.size === b.size && Array.from(a).every((x) => b.has(x));

/** Do the two take the same way: the same devices, cables and interfaces, on the same equal-cost paths? */
export function sameWay(a: PairWay, b: PairWay): boolean {
  return same(a.way, b.way);
}

const BEFORE = new WeakMap<Model, Map<string, PairWay>>();

/** The way with nothing off (once per model and pair). */
export function configuredWay(model: Model, from: string, to: string): PairWay {
  let m = BEFORE.get(model);
  if (!m) BEFORE.set(model, (m = new Map()));
  const k = from + '\n' + to;
  let w = m.get(k);
  if (!w) m.set(k, (w = pairWay(model, from, to)));
  return w;
}
