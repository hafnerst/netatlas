/**
 * Which end opens an IPsec tunnel: one definition for the path trace and the simulation. Pure.
 */
import { parseAddress } from '../model/ip';
import { Device, Model, Relation, deviceInterfaces, relationDevices } from '../model/types';
import { VpnValues, vpnParamSets } from '../model/vpn-params';
import { formatAddr } from './ipmath';

/** The addresses of a device's interfaces, in one spelling. */
export const addressSet = (d: Device): Set<string> => new Set(deviceInterfaces(d).flatMap((i) => i.addresses).map((t) => parseAddress(t.split('/')[0])).filter((x) => !!x).map((x) => formatAddr(x!)));

/** The IPsec peer a device writes for a relation's tunnel to `other`: the one of its tunnel interface, else the one with an address of `other`. */
function peersFor(d: Device, r: Relation, other: Device): VpnValues[] {
  const set = d.vpn ? vpnParamSets(d.vpn).find((s) => s.block === 'ipsec') : undefined;
  if (!set) return [];
  const own = r.endpoints.filter((e) => e.device === d.id && e.iface !== undefined).map((e) => e.iface);
  const theirs = addressSet(other);
  const remote = (p: VpnValues): boolean | undefined => {
    const a = typeof p.get('remote') === 'string' ? parseAddress(String(p.get('remote'))) : null;
    return a ? theirs.has(formatAddr(a)) : undefined;
  };
  const byTunnel = set.peers.filter((p) => p.has('tunnel') && own.indexOf(String(p.get('tunnel'))) >= 0);
  // (several peers on one tunnel interface: the one with an address of the other end)
  if (byTunnel.length > 1) return byTunnel.filter((p) => remote(p));
  return byTunnel.length ? byTunnel : set.peers.filter((p) => !p.has('tunnel') && remote(p));
}

/**
 * The same with each peer's place in the device's list. `named`: only peers that name an address of `other` (a relation of
 * several ends, where the peer of a hub's tunnel interface is one spoke's, not every spoke's).
 */
export function ipsecPeersFor(d: Device, r: Relation, other: Device, named: boolean): Array<{ p: VpnValues; k: number }> {
  const set = d.vpn ? vpnParamSets(d.vpn).find((s) => s.block === 'ipsec') : undefined;
  if (!set) return [];
  const theirs = named ? addressSet(other) : null;
  const holds = (p: VpnValues): boolean => {
    const a = typeof p.get('remote') === 'string' ? parseAddress(String(p.get('remote'))) : null;
    return !theirs || (!!a && theirs.has(formatAddr(a)));
  };
  return peersFor(d, r, other).filter(holds).map((p) => ({ p, k: set.peers.indexOf(p) }));
}

/** Does a device only wait for the peer (`initiate: respond`)? Not when its settings leave open which peer is meant. */
function onlyResponds(model: Model, r: Relation, dev: string, other: string): boolean {
  const d = model.index.devices.get(dev);
  const o = model.index.devices.get(other);
  const peers = d && o ? peersFor(d, r, o) : [];
  return peers.length > 0 && peers.every((p) => p.get('initiate') === 'respond');
}

/** The form field that makes a device wait for the peer of this tunnel (as a check's `at.field`); null: none. */
export function respondField(model: Model, r: Relation, dev: string, other: string): string | null {
  const d = model.index.devices.get(dev);
  const o = model.index.devices.get(other);
  const set = d && d.vpn ? vpnParamSets(d.vpn).find((s) => s.block === 'ipsec') : undefined;
  const p = d && o ? peersFor(d, r, o).find((x) => x.get('initiate') === 'respond') : undefined;
  return set && p ? `services.vpn.ipsec.peers[${set.peers.indexOf(p)}].initiate` : null;
}

/**
 * The end that sends IKE first: the relation's first of the two, unless its settings say that it only responds
 * (`services.vpn.ipsec.peers`: `initiate: respond`), then the other. Null: both only respond, and the tunnel never comes up.
 */
export function ikeOpener(model: Model, r: Relation, a: string, b: string): string | null {
  const devs = relationDevices(r);
  const first = devs.indexOf(a) <= devs.indexOf(b) ? a : b;
  const second = first === a ? b : a;
  if (!onlyResponds(model, r, first, second)) return first;
  return onlyResponds(model, r, second, first) ? null : second;
}
