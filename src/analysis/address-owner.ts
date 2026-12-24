/**
 * Which device an address is, seen from a device in a VRF, when several devices have it: following the routes from
 * there, the holder of each next hop on the segment it is reached on, to the one that has the address on the last
 * segment. One walk for the simulation (Engine.ownerSeenFrom: its tables and what is up now) and the static analysis
 * (`configuredOwner`: the configured routing, nothing failed), so the automatic connections the view draws go to the
 * servers the simulation asks. Pure.
 */
import { IpAddr, parseAddress } from '../model/ip';
import type { Model } from '../model/types';
import { compareAddr } from './ipmath';
import { addressHolders } from './names';
import { l2Domain, netOf } from './net';
import { Decision, NextHop, connectedOf, ifaceVrf, isOwnAddress, lookup } from './routing';

/** What the walk asks: the engine answers for now, the static analysis for the model as configured. */
export interface OwnerWalk {
  /** has the device the address in this VRF? */
  owns(dev: string, a: IpAddr, vrf: string): boolean;
  route(dev: string, vrf: string, a: IpAddr): Decision;
  /** the one interface that has the address on the segment an interface is on */
  holder(dev: string, iface: string, a: IpAddr): { dev: string; iface: string } | null;
  vrfOf(dev: string, iface: string): string;
}

/**
 * The owner all equal-cost ways lead to; null when it can't be told (no route, several holders on one segment, next
 * hops leading to different owners, more than 16 hops). `first`: which of the first device's next hops are followed
 * (none of them: all).
 */
export function walkToOwner(w: OwnerWalk, dev: string, vrf: string, a: IpAddr, first?: (h: NextHop) => boolean): string | null {
  const owners = new Set<string>();
  let unknown = false;
  const seen = new Set<string>();
  const walk = (at: string, v: string, depth: number): void => {
    if (unknown) return;
    if (depth > 16) {
      unknown = true;
      return;
    }
    if (at !== dev && w.owns(at, a, v)) {
      owners.add(at);
      return;
    }
    const key = `${at}|${v}`;
    if (seen.has(key)) return;
    seen.add(key);
    const d = w.route(at, v, a);
    if (d.kind === 'local') {
      owners.add(at);
      return;
    }
    if (d.kind !== 'forward' || !d.hops.length) {
      unknown = true;
      return;
    }
    const chosen = depth === 0 && first ? d.hops.filter(first) : [];
    for (const h of chosen.length ? chosen : d.hops) {
      const next = w.holder(at, h.iface, h.gateway || a);
      if (!next) {
        unknown = true;
        return;
      }
      if (!h.gateway) owners.add(next.dev);
      else walk(next.dev, w.vrfOf(next.dev, next.iface), depth + 1);
    }
  };
  walk(dev, vrf, 0);
  return !unknown && owners.size === 1 ? Array.from(owners)[0] : null;
}

/** The device an address is, seen from a client, as configured: its only holder, else the one the client's routes lead to; null: none, or it can't be told. */
export function configuredOwner(model: Model): (client: string, address: string, vrf?: string) => string | null {
  const known = new Map<string, string | null>();
  const w: OwnerWalk = {
    owns: (d, a, v) => isOwnAddress(model, d, a, v),
    route: (d, v, a) => lookup(model, d, v, a),
    holder: (d, i, a) => {
      const found = new Map<string, { dev: string; iface: string }>();
      for (const r of l2Domain(netOf(model), { dev: d, iface: i }).reached) if (r.dev !== d && connectedOf(model, r.dev).some((c) => c.iface === r.l3.id && compareAddr(c.addr, a) === 0)) found.set(`${r.dev}:${r.l3.id}`, { dev: r.dev, iface: r.l3.id });
      return found.size === 1 ? Array.from(found.values())[0] : null;
    },
    vrfOf: (d, i) => ifaceVrf(model, d, i),
  };
  return (client, address, vrf = '') => {
    const a = parseAddress(address);
    if (!a) return null;
    const key = JSON.stringify([client, address, vrf]);
    let o = known.get(key);
    if (o === undefined) {
      const hs = addressHolders(model, address);
      o = hs.length <= 1 ? hs[0] || null : walkToOwner(w, client, vrf, a);
      known.set(key, o);
    }
    return o;
  };
}
