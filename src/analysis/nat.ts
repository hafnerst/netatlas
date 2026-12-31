/**
 * A device's NAT: its NAT service (`services.nat`: enabled)
 * and its NAT rules (`nat_rules`, model/ruleset.ts), read once for the
 * simulation (analysis/sim/engine.ts) and the path tracer (trace.ts), so
 * both translate by the same rows:
 *
 *   SNAT  from its `network-interface` (where the traffic comes in) out of
 *         the interface whose network holds `translation-ip` (`outside`,
 *         model/nat-ways.ts), a source that is `nat-ip`, or in the network
 *         `s-host` names (many to one: PAT, ports allocated), of its p-type:
 *         the source becomes `translation-ip`;
 *   DNAT  coming in through the interface whose network holds `nat-ip`
 *         (`outside`), to `nat-ip`, its p-type and `nat-port`: the destination becomes
 *         `translation-ip`:`translation-port` (a port forward).
 *
 *   NO_NAT an exemption: from its `network-interface` (out of its translation-ip's interface, when it names one), a source
 *         and a destination its hosts name: not translated, and no later source NAT row is tried.
 *
 * A source NAT whose `translation-ip` names an interface translates to the address that interface has then (masquerade).
 * With p-type ANY a row takes every protocol; a DNAT row then forwards the whole address.
 * The first row that matches decides. An exemption that can't be evaluated still exempts what its other cells fit (and
 * says so): a later row must not translate what may be exempt. A row outside these semantics
 * (an empty or invalid field, an outside address that no interface or
 * several interfaces' networks hold) is not simulated,
 * and said so. A service without `enabled` translates nothing (not stated).
 * Pure; cached per model.
 */
import { IpAddr, IpPrefix, parseAddress, parsePrefix } from '../model/ip';
import { NAT_P_TYPES, NAT_TYPES, RulesetRow, isAny, cellText, isEmptyCell, matchingGaps, natProtocols, parseEnum, parsePortCell } from '../model/ruleset';
import { masqueradeOf, outsideColumn, outsideOf } from '../model/nat-ways';
import { natHostNets } from '../model/ruleset-ctx';
import { Device, Model, deviceInterfaces } from '../model/types';
import { compareAddr, inPrefix, networkOf, formatAddr } from './ipmath';

export interface NatRule {
  id: string;
  type?: 'DNAT' | 'SNAT' | 'NO_NAT';
  /** SNAT: the one source; DNAT: the published address */
  natIp?: IpAddr;
  /** SNAT: the network s-host names (many to one, PAT) */
  natNet?: IpPrefix;
  translationIp?: IpAddr;
  /** SNAT: it translates to the address this interface has then (its translation-ip names it; the row's outside) */
  masquerade?: string;
  /** NO_NAT: the sources and destinations it exempts; [] every one; absent: a gap */
  srcNets?: IpPrefix[];
  dstNets?: IpPrefix[];
  /** p-type ANY: every protocol (protos then holds TCP and UDP too) */
  anyProto?: true;
  /** the protocols it translates (p-type TCP, UDP or TCP,UDP); [] while p-type is empty or invalid */
  protos: Array<'tcp' | 'udp'>;
  natPort?: number;
  translationPort?: number;
  /** its network-interface: SNAT's way in; DNAT's way out (optional, documentation: routing decides) */
  iface?: string;
  /** SNAT: the interface it translates on the way out of; DNAT: the one its packets come in through (none: a gap) */
  outside?: string;
  /** why it is not simulated ([]: it is) */
  gaps: string[];
  row: RulesetRow;
}

export interface NatFeature {
  device: string;
  /** on: enabled: true; off: enabled: false; unstated: no NAT service, or enabled not written */
  state: 'on' | 'off' | 'unstated';
  /** its port forwards take what comes in through its other interfaces too (services.nat.hairpin) */
  hairpin: boolean;
  rules: NatRule[];
}

const cache = new WeakMap<Model, Map<string, NatFeature | null>>();

function compile(model: Model, dev: Device, row: RulesetRow, extra: string[]): NatRule {
  const r: NatRule = { id: cellText(row.id), row, protos: natProtocols(row['p-type'] || ''), gaps: matchingGaps('nat_rules', row).concat(extra) };
  const t = parseEnum(NAT_TYPES, row['nat-type'] || '');
  if (t) r.type = t as NatRule['type'];
  const ip = (k: string): IpAddr | undefined => {
    const v = cellText(row[k]);
    const a = v ? parseAddress(v) : null;
    return a && a.version === 4 ? a : undefined;
  };
  const n = ip('nat-ip');
  if (n) r.natIp = n;
  const ti = ip('translation-ip');
  if (ti) r.translationIp = ti;
  for (const [k, f] of [['nat-port', 'natPort'], ['translation-port', 'translationPort']] as const) {
    if (isEmptyCell(row[k])) continue;
    const c = parsePortCell(row[k] as string);
    if ('port' in c) r[f] = c.port;
  }
  const iface = cellText(row['network-interface']);
  if (iface) {
    if (deviceInterfaces(dev).some((i) => i.id === iface)) r.iface = iface;
    else r.gaps.push(`network-interface ${iface} is no interface of ${dev.id}`);
  }
  const way = outsideOf(dev, row);
  if (way && 'iface' in way) r.outside = way.iface;
  else if (way) r.gaps.push(`${outsideColumn(row)} ${cellText(row[outsideColumn(row) as string])}: ${way.problem}`);
  if (parseEnum(NAT_P_TYPES, row['p-type'] || '') === 'ANY') r.anyProto = true;
  const own = r.type === 'SNAT' ? masqueradeOf(dev, row) : undefined;
  if (own !== undefined) r.masquerade = own;
  else if (r.type !== 'DNAT' && cellText(row['translation-ip']) !== '' && !ti && !r.gaps.some((g) => g.indexOf('translation-ip') === 0)) r.gaps.push(`translation-ip ${cellText(row['translation-ip'])} is no interface of ${dev.id}`);
  if (r.type === 'NO_NAT') {
    const nets = (col: 's-host' | 'd-host'): IpPrefix[] | undefined => {
      const t = cellText(row[col]);
      if (isAny(t) || (t === '' && col === 'd-host')) return [];
      const found = natHostNets(model, t);
      if (!found.length) r.gaps.push(t === '' ? `no source: nat-ip and ${col} are empty` : `${col} ${t} stands for no IPv4 address or network`);
      return found.length ? found : undefined;
    };
    const src = r.natIp ? [{ ...r.natIp, prefix: 32 }] : nets('s-host');
    const dst = nets('d-host');
    if (src) r.srcNets = src;
    if (dst) r.dstNets = dst;
  }
  if (r.type === 'SNAT' && !r.natIp) {
    const net = model.index.networks.get(cellText(row['s-host']));
    const np = net && net.cidr ? parsePrefix(net.cidr) : null;
    if (np) r.natNet = np;
    else r.gaps.push('no source: nat-ip is empty and s-host names no network');
  }
  return r;
}

/** A device's NAT (undefined: it has neither a NAT service nor NAT rules). */
export function natOf(model: Model, devId: string): NatFeature | undefined {
  let m = cache.get(model);
  if (!m) {
    m = new Map();
    cache.set(model, m);
  }
  if (m.has(devId)) return m.get(devId) || undefined;
  const dev = model.index.devices.get(devId);
  const svc = dev && dev.appServices ? dev.appServices.get('nat') : undefined;
  let out: NatFeature | null = null;
  if (dev && (svc || (dev.natRules && dev.natRules.length))) {
    const enabled = svc ? svc.values.enabled : undefined;
    const state: NatFeature['state'] = !svc ? 'unstated' : enabled === false ? 'off' : enabled === true ? 'on' : 'unstated';
    const rules: NatRule[] = [];
    for (const row of dev.natRules || []) rules.push(compile(model, dev, row, []));
    out = { device: devId, state, hairpin: !!svc && svc.values.hairpin === true, rules };
  }
  m.set(devId, out);
  return out || undefined;
}

const translates = (r: NatRule, proto: string): boolean => !!r.anyProto || r.protos.some((p) => p === proto);
const inSome = (nets: IpPrefix[], a: IpAddr): boolean => !nets.length || nets.some((n) => n.version === a.version && inPrefix(networkOf(n), a));

/** Does an exemption hold a packet: every cell that is known fits it (a gap is no reason to translate what may be exempt)? */
function exempts(r: NatRule, inIface: string, outIface: string, src: IpAddr, dst: IpAddr | undefined, proto: string): boolean {
  if (r.iface !== undefined && r.iface !== inIface) return false;
  if (r.outside !== undefined && r.outside !== outIface) return false;
  if (r.protos.length && !translates(r, proto)) return false;
  return (!r.srcNets || inSome(r.srcNets, src)) && (!r.dstNets || !dst || inSome(r.dstNets, dst));
}

/** May a source NAT row be meant for what goes from one interface out of another: what it names agrees, what it lacks is open? */
export function snatMeant(nat: NatFeature, inIface: string, outIface: string): boolean {
  return nat.rules.some((r) => r.type === 'SNAT' && (r.iface === undefined || r.iface === inIface) && (r.outside === undefined ? outIface !== inIface : r.outside === outIface));
}

/**
 * Why it is open whether NAT translates what goes from one interface out of another: a source NAT or exemption row that may
 * hold it and can't be evaluated, or NAT whose service does not state that it is on (null: nothing open). The simulation
 * sends it untranslated and says so; a static check can't claim the way.
 */
export function natOpen(nat: NatFeature, inIface: string, outIface: string, src: IpAddr, proto: string, dst?: IpAddr): string | null {
  if (nat.state === 'off' || src.version !== 4) return null;
  const decides = snatFor(nat, inIface, outIface, src, proto, dst);
  if (decides) return decides.gaps.length ? `its NAT row ${decides.id} can't be evaluated (${decides.gaps.join('; ')})` : null;
  const r = nat.rules.find(
    (x) =>
      x.type === 'SNAT' &&
      (nat.state === 'unstated' || x.gaps.length > 0) &&
      (x.iface === undefined || x.iface === inIface) &&
      (x.outside === undefined ? outIface !== inIface : x.outside === outIface) &&
      ((!x.anyProto && !x.protos.length) || translates(x, proto)) &&
      (x.natIp ? compareAddr(x.natIp, src) === 0 : !x.natNet || inPrefix(networkOf(x.natNet), src)),
  );
  if (!r) return null;
  return r.gaps.length ? `its NAT row ${r.id} can't be evaluated (${r.gaps.join('; ')})` : `the model does not say whether its NAT is on (row ${r.id})`;
}

/** Is a destination NAT row that is not simulated (the row, or the whole NAT) written for this address? */
export function dnatMeant(nat: NatFeature, dst: IpAddr): boolean {
  return nat.rules.some((r) => r.type === 'DNAT' && !!r.natIp && compareAddr(r.natIp, dst) === 0 && (nat.state !== 'on' || r.gaps.length > 0));
}

/** The row that decides the source of a packet from `inIface` out of `outIface` to `dst` (the first that matches): a SNAT row translates it, a NO_NAT row exempts it; null: none. */
export function snatFor(nat: NatFeature, inIface: string, outIface: string, src: IpAddr, proto: string, dst?: IpAddr): NatRule | null {
  if (nat.state !== 'on') return null;
  for (const r of nat.rules) {
    if (r.type === 'NO_NAT' && src.version === 4 && exempts(r, inIface, outIface, src, dst, proto)) return r;
    if (r.type !== 'SNAT' || r.gaps.length) continue;
    if (r.iface !== inIface || r.outside !== outIface || !translates(r, proto)) continue;
    if (r.natIp ? compareAddr(r.natIp, src) === 0 : !!r.natNet && r.natNet.version === src.version && inPrefix(networkOf(r.natNet), src)) return r;
  }
  return null;
}

/** The DNAT row that forwards a packet that came in through `inIface` to `dst`, its protocol and port (the first that matches), or null. */
export function dnatFor(nat: NatFeature, inIface: string, dst: IpAddr, proto: string, dport: number | undefined): NatRule | null {
  if (nat.state !== 'on') return null;
  for (const r of nat.rules) {
    if (r.type !== 'DNAT' || r.gaps.length || !r.natIp) continue;
    if ((r.outside === inIface || nat.hairpin) && translates(r, proto) && (r.anyProto || r.natPort === dport) && compareAddr(r.natIp, dst) === 0) return r;
  }
  return null;
}

/**
 * Does forwarded traffic get the device's own address as its source (hairpin NAT)? When it leaves through the interface it
 * came in on: the server would answer its neighbour, the client, directly, and the client would not know the answer.
 */
export function hairpins(nat: NatFeature, inIface: string, outIface: string): boolean {
  return nat.state === 'on' && nat.hairpin && inIface === outIface;
}

/** The port forwards of an address that need a port to match ("tcp/443 to 10.0.0.80:8443 (nat-2)"): what a question without a service leaves open. */
export function forwardsAt(nat: NatFeature, inIface: string, dst: IpAddr): string[] {
  if (nat.state !== 'on') return [];
  return nat.rules
    .filter((r) => r.type === 'DNAT' && !r.gaps.length && !r.anyProto && (r.outside === inIface || nat.hairpin) && !!r.natIp && compareAddr(r.natIp, dst) === 0 && r.natPort !== undefined && !!r.translationIp)
    .map((r) => `${r.protos.join('/')}/${r.natPort} to ${formatAddr(r.translationIp as IpAddr)}:${r.translationPort !== undefined ? r.translationPort : r.natPort} (${r.id})`);
}

/** The rows that are not simulated, with their reasons ("nat-3: p-type is empty"). */
export function natNotSimulated(nat: NatFeature): string[] {
  return nat.rules.filter((r) => r.gaps.length).map((r) => `${r.id || '(no id)'}: ${r.gaps.join('; ')}`);
}
