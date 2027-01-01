/**
 * Routes that the real network would have by route targets and NetAtlas doesn't carry: a VPN's routes between devices
 * (MP-BGP, EVPN), and imported routes that a router passes on to its neighbours. Where one of them would be a better
 * match than what the table uses, the outcome is not known: neither "no route" nor the less specific route's way.
 * Within one device the routing tables hold the imported routes themselves (analysis/routing.ts). Pure.
 */
import { IpAddr } from '../model/ip';
import { Model } from '../model/types';
import { VrfImport, anyVrfRows, importedFromAway, importedHere } from '../model/vrf-targets';
import { formatAddr, inPrefix, prefixText } from './ipmath';
import { Adjacency, Decision, RibEntry, RoutingCtx, ownRib, resolveEntry, routingAdjacencies, vrfName } from './routing';

/** The adjacencies each router learns over, by "device\0vrf". */
const inboundOf = new WeakMap<Adjacency[], Map<string, Adjacency[]>>();
function inbound(model: Model, ctx: RoutingCtx): Map<string, Adjacency[]> {
  const all = routingAdjacencies(model, ctx).adjacencies;
  let m = inboundOf.get(all);
  if (!m) {
    inboundOf.set(all, (m = new Map()));
    for (const a of all) {
      const k = a.from + '\0' + a.fromVrf;
      const l = m.get(k);
      if (l) l.push(a);
      else m.set(k, [a]);
    }
  }
  return m;
}

/** The VRFs' own tables in a state, each read once (a context stands for one state: RoutingCtx). */
const tables = new WeakMap<Model, WeakMap<RoutingCtx, Map<string, RibEntry[]>>>();
function tableOf(model: Model, at: VrfImport, ctx: RoutingCtx): RibEntry[] {
  let byCtx = tables.get(model);
  if (!byCtx) tables.set(model, (byCtx = new WeakMap()));
  let m = byCtx.get(ctx);
  if (!m) byCtx.set(ctx, (m = new Map()));
  const k = at.device + '\0' + at.vrf;
  let t = m.get(k);
  if (!t) m.set(k, (t = ownRib(model, at.device, at.vrf, ctx)));
  return t;
}

/** The first of some imported VRFs with a usable route to the destination that is longer than `than` (`tried`: those looked at before). */
function better(model: Model, from: VrfImport[], dest: IpAddr, than: number, ctx: RoutingCtx, tried: Set<string>): { at: VrfImport; e: RibEntry } | null {
  for (const at of from) {
    const k = at.device + '\0' + at.vrf;
    if (tried.has(k)) continue;
    tried.add(k);
    for (const e of tableOf(model, at, ctx)) if (e.net.prefix > than && inPrefix(e.net, dest) && (e.blackhole || resolveEntry(model, e, ctx).ok)) return { at, e };
  }
  return null;
}

/**
 * Why the forwarding of `device` in `vrf` to `dest` is not known from the model, or null when `d` stands: another device
 * exports a better route to a target this VRF imports, or a router it learns routes from (directly or through others of
 * the same protocol) has imported one, by another way than the one `d` takes.
 */
export function vpnUndecided(model: Model, device: string, vrf: string, dest: IpAddr, d: Decision, ctx: RoutingCtx): string | null {
  if (d.kind === 'local' || !anyVrfRows(model)) return null;
  const than = d.entries.length ? d.entries[0].net.prefix : -1;
  if (than === (dest.version === 4 ? 32 : 128)) return null;
  const to = formatAddr(dest);
  const vpn = better(model, importedFromAway(model, device, vrf), dest, than, ctx, new Set());
  if (vpn) return `whether ${device} reaches ${to} in ${vrfName(vrf)} is not known: it imports the route target ${vpn.at.target}, which ${vpn.at.device} exports from ${vrfName(vpn.at.vrf)} with a route to ${prefixText(vpn.e.net)}, and the model carries no VPN routes between devices`;
  const ways = inbound(model, ctx);
  for (const first of ways.get(device + '\0' + vrf) || []) {
    // (what this neighbour would teach goes where the traffic goes already)
    if (d.hops.length && d.hops.every((h) => !!h.gateway && formatAddr(h.gateway) === formatAddr(first.via))) continue;
    const seen = new Set([device + '\0' + vrf]);
    const tried = new Set<string>();
    const todo = [{ device: first.to, vrf: first.toVrf }];
    for (let n = todo.shift(); n; n = todo.shift()) {
      const k = n.device + '\0' + n.vrf;
      if (seen.has(k)) continue;
      seen.add(k);
      const hit = better(model, importedHere(model, n.device, n.vrf).concat(importedFromAway(model, n.device, n.vrf)), dest, than, ctx, tried);
      if (hit) return `whether ${device} reaches ${to} in ${vrfName(vrf)} is not known: ${n.device} imports a route to ${prefixText(hit.e.net)} from ${vrfName(hit.at.vrf)}${hit.at.device === n.device ? '' : ` of ${hit.at.device}`} (route target ${hit.at.target}), and the model doesn’t say whether it passes imported routes on over ${first.protocol.toUpperCase()}`;
      for (const a of ways.get(k) || []) if (a.protocol === first.protocol) todo.push({ device: a.to, vrf: a.toVrf });
    }
  }
  return null;
}
