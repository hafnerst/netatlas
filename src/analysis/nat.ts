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
 * The first row that matches translates. A row outside these semantics
 * (an empty or invalid field, an outside address that no interface or
 * several interfaces' networks hold) is not simulated,
 * and said so. A service without `enabled` translates nothing (not stated).
 * Pure; cached per model.
 */
import { IpAddr, IpPrefix, parseAddress, parsePrefix } from '../model/ip';
import { NAT_TYPES, RulesetRow, cellText, isEmptyCell, matchingGaps, natProtocols, parseEnum, parsePortCell } from '../model/ruleset';
import { outsideColumn, outsideOf } from '../model/nat-ways';
import { Device, Model, deviceInterfaces } from '../model/types';
import { compareAddr, inPrefix, networkOf } from './ipmath';

export interface NatRule {
  id: string;
  type?: 'DNAT' | 'SNAT';
  /** SNAT: the one source; DNAT: the published address */
  natIp?: IpAddr;
  /** SNAT: the network s-host names (many to one, PAT) */
  natNet?: IpPrefix;
  translationIp?: IpAddr;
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
    out = { device: devId, state, rules };
  }
  m.set(devId, out);
  return out || undefined;
}

const translates = (r: NatRule, proto: string): boolean => r.protos.some((p) => p === proto);

/** May a source NAT row be meant for what goes from one interface out of another: what it names agrees, what it lacks is open? */
export function snatMeant(nat: NatFeature, inIface: string, outIface: string): boolean {
  return nat.rules.some((r) => r.type === 'SNAT' && (r.iface === undefined || r.iface === inIface) && (r.outside === undefined ? outIface !== inIface : r.outside === outIface));
}

/** Is a destination NAT row that is not simulated (the row, or the whole NAT) written for this address? */
export function dnatMeant(nat: NatFeature, dst: IpAddr): boolean {
  return nat.rules.some((r) => r.type === 'DNAT' && !!r.natIp && compareAddr(r.natIp, dst) === 0 && (nat.state !== 'on' || r.gaps.length > 0));
}

/** The SNAT row that translates a packet from `inIface` out of `outIface` (the first that matches), or null. */
export function snatFor(nat: NatFeature, inIface: string, outIface: string, src: IpAddr, proto: string): NatRule | null {
  if (nat.state !== 'on') return null;
  for (const r of nat.rules) {
    if (r.type !== 'SNAT' || r.gaps.length) continue;
    if (r.iface !== inIface || r.outside !== outIface || !translates(r, proto)) continue;
    if (r.natIp ? compareAddr(r.natIp, src) === 0 : !!r.natNet && r.natNet.version === src.version && inPrefix(networkOf(r.natNet), src)) return r;
  }
  return null;
}

/** The DNAT row that forwards a packet that came in through `inIface` to `dst`, its protocol and port (the first that matches), or null. */
export function dnatFor(nat: NatFeature, inIface: string, dst: IpAddr, proto: string, dport: number): NatRule | null {
  if (nat.state !== 'on') return null;
  for (const r of nat.rules) {
    if (r.type !== 'DNAT' || r.gaps.length || !r.natIp) continue;
    if (r.outside === inIface && translates(r, proto) && r.natPort === dport && compareAddr(r.natIp, dst) === 0) return r;
  }
  return null;
}

/** The rows that are not simulated, with their reasons ("nat-3: p-type is empty"). */
export function natNotSimulated(nat: NatFeature): string[] {
  return nat.rules.filter((r) => r.gaps.length).map((r) => `${r.id || '(no id)'}: ${r.gaps.join('; ')}`);
}
