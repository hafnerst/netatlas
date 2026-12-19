/**
 * What a static route does in a state of the network, as the router itself
 * can know it. One rule for the failure analysis, the what-if, the path
 * tracer and the protocol simulation (analysis/sim imports it):
 *
 *   ok          installed and its next hop answers (or it needs none: an
 *               exit interface without `via`, a blackhole route), or its next
 *               hop is beyond the model (nothing to say about it);
 *   withdrawn   not installed: its resolving interface is down (the exit
 *               interface, or the interface of the connected network its
 *               `via` resolves on: a dark port, a LAG below its minimum
 *               links, a VLAN interface with no port carrying its VLAN, a
 *               tunnel interface down), or the next hop resolves to no
 *               connected network any more (resolveEntry). A floating route
 *               with a higher distance can take over;
 *   blackholed  installed, because its interface is still up, but the next
 *               hop does not answer on that segment (it failed, or a cable
 *               or switch between them did): the router does not learn that
 *               (no tracking: IP SLA or BFD for static routes is not in the
 *               format), so it keeps the route and the traffic is lost; a
 *               floating route does not take over.
 *
 * A router learns only what its own interfaces tell it: the reachability of
 * a next hop beyond its interface is not known to it. The simulation's ARP
 * makes the same distinction at run time (a silent next hop: "does not
 * answer ARP").
 */
import { Model, Route } from '../model/types';
import { formatAddr, prefixText } from './ipmath';
import { RibEntry, RoutingCtx, resolveEntry, ribOf, routeRef, staticEntry, vrfName } from './routing';
import { nextHopAnswer } from './trace';

export type StaticRouteKind = 'ok' | 'withdrawn' | 'blackholed';

export interface StaticRouteVerdict {
  /** "route:<device>:<index>" */
  ref: string;
  kind: StaticRouteKind;
  device: string;
  /** the VRF key ('' for the default table) */
  vrf: string;
  prefix: string;
  /** the next hop address as written, or undefined */
  via?: string;
  /** the interface it leaves through (the exit interface, or where `via` resolves) when it is installed */
  iface?: string;
  /** why it is withdrawn or blackholed ('' when ok) */
  why: string;
}

/** The verdict on one route of the model in a state (`ctx`; without one: the configured model). */
export function staticRouteVerdict(model: Model, r: Route, ctx: RoutingCtx = {}): StaticRouteVerdict {
  const e = staticEntry(r);
  const base = { ref: routeRef(r), device: r.device, vrf: e ? e.vrf : '', prefix: e ? prefixText(e.net) : '', via: e && e.via ? formatAddr(e.via) : undefined };
  if (!e) return { ...base, kind: 'withdrawn', why: 'the route cannot be read' };
  return entryVerdict(model, e, ctx, base);
}

function entryVerdict(model: Model, e: RibEntry, ctx: RoutingCtx, base: Omit<StaticRouteVerdict, 'kind' | 'why'>): StaticRouteVerdict {
  const at = (ctx.at && ctx.at(e.device)) || ctx;
  if (e.blackhole) {
    const dark = e.iface !== undefined && at.up && !at.up(e.device, e.iface);
    return dark ? { ...base, kind: 'withdrawn', why: `its interface ${e.iface} is down` } : { ...base, kind: 'ok', why: '' };
  }
  const res = resolveEntry(model, e, at);
  if (!res.ok) return { ...base, kind: 'withdrawn', why: res.detail };
  const iface = res.hops[0] ? res.hops[0].iface : undefined;
  // the hops with a gateway: does any of them answer? (equal-cost hops of one route: one answering keeps traffic flowing)
  const gws = res.hops.filter((h) => h.gateway);
  if (!gws.length) return { ...base, iface, kind: 'ok', why: '' };
  const silent: string[] = [];
  for (const h of gws) {
    const a = nextHopAnswer(model, e.device, h.iface, h.gateway as NonNullable<typeof h.gateway>, ctx);
    if (a.ok) return { ...base, iface: h.iface, kind: 'ok', why: '' };
    silent.push(a.detail);
  }
  return { ...base, iface, kind: 'blackholed', why: `${silent.join('; ')}; ${iface} is up, so ${e.device} keeps the route and drops the traffic (no floating route takes over)` };
}

/** The entries a table selects for exactly one prefix (the lowest distance, then metric, among the usable ones). */
export function selectedFor(model: Model, device: string, vrf: string, prefix: string, ctx: RoutingCtx | undefined): RibEntry[] {
  const same = ribOf(model, device, vrf, ctx).filter((e) => prefixText(e.net) === prefix && (e.blackhole || resolveEntry(model, e, ctx).ok));
  if (!same.length) return [];
  const d = Math.min(...same.map((e) => e.distance));
  const atD = same.filter((e) => e.distance === d);
  const m = Math.min(...atD.map((e) => e.metric));
  return atD.filter((e) => e.metric === m);
}

/**
 * The static routes of the model that are blackholed in a state and in use (selected for their prefix: a
 * floating route not in use loses nothing), by device, VRF, prefix and ref.
 */
export function blackholedRoutes(model: Model, ctx: RoutingCtx): StaticRouteVerdict[] {
  const out: StaticRouteVerdict[] = [];
  for (const d of model.devices) {
    for (const r of d.routes) {
      const v = staticRouteVerdict(model, r, ctx);
      if (v.kind !== 'blackholed') continue;
      const at = (ctx.at && ctx.at(r.device)) || ctx;
      if (!selectedFor(model, r.device, v.vrf, v.prefix, at).some((x) => x.route === r)) continue;
      out.push(v);
    }
  }
  const c = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);
  return out.sort((a, b) => c(a.device, b.device) || c(a.vrf, b.vrf) || c(a.prefix, b.prefix) || c(a.ref, b.ref));
}

/** "r1 10.9.0.0/16 via 10.0.0.2 (VRF x)": one line naming a verdict's route. */
export function verdictRouteText(v: StaticRouteVerdict): string {
  return `${v.device} ${v.prefix}${v.via ? ' via ' + v.via : ''}${v.vrf ? ' in ' + vrfName(v.vrf) : ''}`;
}
