/**
 * "Fill from the model" of a VPN peer: the prefixes its configuration needs (IPsec `local_subnets` / `remote_subnets`,
 * WireGuard `allowed_ips`), read from the two gateways' own `services.vpn.protected`, so they aren't typed a second time.
 *
 * The other end is found by its ADDRESS only (IPsec `remote`, WireGuard's `endpoint` without its port), and only when
 * exactly one device of the model has it. A name, an address two devices have (two VRFs), this gateway itself or a device
 * without a VPN gives no proposal but a reason: a wrong prefix here sends traffic to the wrong end, so nothing is guessed.
 * A list that would be incomplete (a protected network without a prefix, more prefixes than a list holds) is no proposal
 * either. A proposal is not written until the person asks for it. Configuration only: the simulation doesn't use it. Pure.
 */
import { IpAddr, parseAddress, parsePrefix } from '../model/ip';
import type { Device, Model } from '../model/types';
import { VPN_MAX_PREFIXES, VpnBlock, VpnValues, vpnParamSets } from '../model/vpn-params';
import { comparePrefix, formatAddr, networkOf, prefixText } from './ipmath';
import { addressHolders } from './names';

export interface VpnFillValue {
  key: 'local_subnets' | 'remote_subnets' | 'allowed_ips';
  /** the gateway whose protected networks these are */
  from: string;
  /** canonical prefixes, without duplicates, IPv4 first, in numeric order */
  prefixes: string[];
  /** what is written there now: nothing, the same prefixes (in any order or spelling), or others (filling replaces them) */
  now: 'empty' | 'same' | 'other';
}

/** The proposal for one peer (`peer`: the device at the other end), or why there is none (a sentence for the person). */
export type VpnFill = { peer: string; values: VpnFillValue[] } | { why: string };

/** The address of a peer's other end: undefined when none is written, null when it is a name. */
function peerAddress(b: VpnBlock, p: VpnValues): IpAddr | null | undefined {
  const t = p.get(b === 'wireguard' ? 'endpoint' : 'remote');
  if (typeof t !== 'string') return undefined;
  if (b === 'ipsec') return parseAddress(t);
  const host = t.slice(0, Math.max(0, t.lastIndexOf(':')));
  return parseAddress(host.charAt(0) === '[' && host.charAt(host.length - 1) === ']' ? host.slice(1, -1) : host);
}

/** The protected networks of a gateway as canonical prefixes, or why they can't be listed. */
function protectedPrefixes(model: Model, dev: Device): string[] | { why: string } {
  const list = dev.vpn ? dev.vpn.protected : [];
  if (!list.length) return { why: `${dev.id} states no protected networks.` };
  const nets = new Map<string, ReturnType<typeof networkOf>>();
  for (const x of list) {
    const n = model.index.networks.get(x);
    const p = parsePrefix(n ? n.cidr || '' : x);
    if (!p) return { why: n ? `${dev.id} protects the network ${n.id}, which has no prefix.` : `A protected network of ${dev.id} is neither a network of the model nor a prefix.` };
    nets.set(prefixText(p), networkOf(p));
  }
  if (nets.size > VPN_MAX_PREFIXES) return { why: `${dev.id} protects ${nets.size} networks; a peer takes at most ${VPN_MAX_PREFIXES}.` };
  return Array.from(nets.keys()).sort((a, b) => comparePrefix(nets.get(a)!, nets.get(b)!));
}

function stateOf(now: string | number | string[] | undefined, prefixes: string[]): VpnFillValue['now'] {
  if (!Array.isArray(now) || !now.length) return 'empty';
  const have = new Set(now.map((x) => {
    const p = parsePrefix(x);
    return p ? prefixText(p) : x;
  }));
  return have.size === prefixes.length && prefixes.every((x) => have.has(x)) ? 'same' : 'other';
}

/** What "Fill from the model" writes into peer `k` (its index in the file) of a device's WireGuard or IPsec parameters. */
export function vpnFill(model: Model, device: string, k: number, block?: VpnBlock): VpnFill {
  const dev = model.index.devices.get(device);
  const ps = dev && dev.vpn ? (block === undefined ? dev.vpn.params : vpnParamSets(dev.vpn).find((x) => x.block === block)) : undefined;
  const p = ps ? ps.peers[k] : undefined;
  if (!dev || !ps || !p) return { why: 'There is no such peer.' };
  if (p.has('tunnel')) return { why: 'With a tunnel interface, its routes decide what the tunnel carries.' };
  const field = ps.block === 'wireguard' ? 'endpoint' : 'remote peer';
  const a = peerAddress(ps.block, p);
  if (a === undefined) return { why: `Enter the ${field} first: its address says which device the other end is.` };
  if (a === null) return { why: `The ${field} is a name: only an address says which device the other end is.` };
  const at = formatAddr(a);
  const holders = addressHolders(model, at);
  if (!holders.length) return { why: `No device of the model has the address ${at}.` };
  if (holders.length > 1) return { why: `${holders.length} devices have the address ${at}: which one is the other end can't be told.` };
  if (holders[0] === device) return { why: `${at} is an address of ${device} itself.` };
  const other = model.index.devices.get(holders[0]) as Device;
  if (!other.vpn) return { why: `${at} is an address of ${other.id}, which has no VPN.` };
  const values: VpnFillValue[] = [];
  const wanted: Array<[VpnFillValue['key'], Device]> = ps.block === 'wireguard' ? [['allowed_ips', other]] : [['local_subnets', dev], ['remote_subnets', other]];
  for (const [key, from] of wanted) {
    const prefixes = protectedPrefixes(model, from);
    if (!Array.isArray(prefixes)) return prefixes;
    values.push({ key, from: from.id, prefixes, now: stateOf(p.get(key), prefixes) });
  }
  return { peer: other.id, values };
}
