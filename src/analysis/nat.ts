/**
 * A device's NAT: its NAT service (`services.nat`: enabled, inside, outside)
 * and its NAT rules (`nat_rules`, model/ruleset.ts), read once for the
 * simulation (analysis/sim/engine.ts) and the path tracer (trace.ts), so
 * both translate by the same rows:
 *
 *   SNAT  from its `network-interface` (where the traffic comes in) out of an
 *         outside interface, a source that is `nat-ip`, or in the network
 *         `s-host` names (many to one: PAT, ports allocated), of its p-type:
 *         the source becomes `translation-ip`;
 *   DNAT  to `nat-ip`, its p-type and `nat-port`: the destination becomes
 *         `translation-ip`:`translation-port` (a port forward).
 *
 * The first row that matches translates. A row outside these semantics
 * (an empty or invalid field, an earlier rule to review) is not simulated,
 * and said so. A service without `enabled` translates nothing (not stated).
 * Pure; cached per model.
 */
import { IpAddr, IpPrefix, parseAddress, parsePrefix } from '../model/ip';
import { NAT_P_TYPES, NAT_TYPES, RulesetRow, cellText, isEmptyCell, matchingGaps, parseEnum, parsePortCell } from '../model/ruleset';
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
  proto?: 'tcp' | 'udp';
  natPort?: number;
  translationPort?: number;
  iface?: string;
  /** why it is not simulated ([]: it is) */
  gaps: string[];
  row: RulesetRow;
}

export interface NatFeature {
  device: string;
  /** on: enabled: true (or the earlier form); off: enabled: false; unstated: no NAT service, or enabled not written */
  state: 'on' | 'off' | 'unstated';
  inside: string[];
  outside: string[];
  rules: NatRule[];
}

const cache = new WeakMap<Model, Map<string, NatFeature | null>>();

function compile(model: Model, dev: Device, row: RulesetRow, extra: string[]): NatRule {
  const r: NatRule = { id: cellText(row.id), row, gaps: matchingGaps('nat_rules', row).concat(extra) };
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
  const p = parseEnum(NAT_P_TYPES, row['p-type'] || '');
  if (p) r.proto = p.toLowerCase() as 'tcp' | 'udp';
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
    const list = (v: unknown): string[] => (Array.isArray(v) ? (v as string[]) : []);
    const legacy = dev.legacy ? dev.legacy.nat : [];
    const enabled = svc ? svc.values.enabled : undefined;
    const state: NatFeature['state'] = !svc ? 'unstated' : enabled === false ? 'off' : enabled === true || (enabled === undefined && legacy.length > 0 && !(dev.natRules && dev.natRules.length)) ? 'on' : 'unstated';
    const rules: NatRule[] = [];
    if (dev.natRules && dev.natRules.length) for (const row of dev.natRules) rules.push(compile(model, dev, row, []));
    else for (const it of legacy) for (const row of it.rows) rules.push(compile(model, dev, row, it.status === 'review' ? [`an earlier rule to review: ${it.why}`] : []));
    out = { device: devId, state, inside: svc ? list(svc.values.inside) : [], outside: svc ? list(svc.values.outside) : [], rules };
  }
  m.set(devId, out);
  return out || undefined;
}

/** The SNAT row that translates a packet from `inIface` out of `outIface` (the first that matches), or null. */
export function snatFor(nat: NatFeature, inIface: string, outIface: string, src: IpAddr, proto: string): NatRule | null {
  if (nat.state !== 'on' || nat.outside.indexOf(outIface) < 0) return null;
  for (const r of nat.rules) {
    if (r.type !== 'SNAT' || r.gaps.length) continue;
    if (r.iface !== inIface || r.proto !== proto) continue;
    if (r.natIp ? compareAddr(r.natIp, src) === 0 : !!r.natNet && r.natNet.version === src.version && inPrefix(networkOf(r.natNet), src)) return r;
  }
  return null;
}

/** The DNAT row that forwards a packet to `dst`, its protocol and port (the first that matches), or null. */
export function dnatFor(nat: NatFeature, dst: IpAddr, proto: string, dport: number): NatRule | null {
  if (nat.state !== 'on') return null;
  for (const r of nat.rules) {
    if (r.type !== 'DNAT' || r.gaps.length || !r.natIp) continue;
    if (r.proto === proto && r.natPort === dport && compareAddr(r.natIp, dst) === 0) return r;
  }
  return null;
}

/** The rows that are not simulated, with their reasons ("nat-3: p-type is empty"). */
export function natNotSimulated(nat: NatFeature): string[] {
  return nat.rules.filter((r) => r.gaps.length).map((r) => `${r.id || '(no id)'}: ${r.gaps.join('; ')}`);
}
