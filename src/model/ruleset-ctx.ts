/**
 * What the contract's reference checks need to know about a device and the model's objects: the device's interfaces,
 * zones and filter groups, and what a host name in a row (`s-host`, `d-host`) refers to. One definition for validation,
 * the editors and the device configuration export.
 */
import type { HostModelInfo } from './host-draft';
import { HostIndex, HostRowList, hostIndex, hostProblems } from './host-list';
import { IpPrefix, parseAddress, parsePrefix } from './ip';
import { IPSEC_PLACE, vpnParamSets } from './vpn-params';
import { bothSides, outsideColumn, outsideOf } from './nat-ways';
import type { RulesetDeviceCtx, HostRef } from './ruleset';
import { cellText } from './ruleset';
import { Device, Model, deviceInterfaces, ifaceKey } from './types';

/** The written addresses of an interface as host prefixes. */
export function hostPrefixes(addrs: string[]): string[] {
  const out: string[] = [];
  for (const t of addrs) {
    const a = parseAddress(t.split('/')[0]);
    if (a) out.push(`${t.split('/')[0]}/${a.version === 4 ? 32 : 128}`);
  }
  return out;
}

/** What a model reference in s-host / d-host is: a device, device:interface or network id. */
export function hostRefOf(model: Model, text: string): HostRef | null {
  const t = cellText(text);
  const dv = model.index.devices.get(t);
  if (dv) {
    const addrs = deviceInterfaces(dv).flatMap((i) => hostPrefixes(i.addresses));
    return addrs.length ? { kind: 'device', addresses: addrs } : { kind: 'device' };
  }
  const n = model.index.networks.get(t);
  if (n) return n.cidr ? { kind: 'network', cidr: n.cidr } : { kind: 'network' };
  const k = t.indexOf(':');
  const ifc = k > 0 ? model.index.interfaces.get(ifaceKey(t.slice(0, k), t.slice(k + 1))) : undefined;
  if (ifc) {
    const addrs = hostPrefixes(ifc.addresses);
    return addrs.length ? { kind: 'interface', addresses: addrs } : { kind: 'interface' };
  }
  return null;
}

/** Every device's rows as lists (its matrix, then its NAT rules), in model order. */
export function modelRowLists(model: Model): HostRowList[] {
  const out: HostRowList[] = [];
  for (const d of model.devices) {
    if (d.commMatrix && d.commMatrix.length) out.push({ kind: 'communication_matrix', rows: d.commMatrix });
    if (d.natRules && d.natRules.length) out.push({ kind: 'nat_rules', rows: d.natRules });
  }
  return out;
}

/** The addresses of a model reference as the host index takes them: a device's or interface's, or a network's prefix. */
export function refAddressesOf(model: Model, text: string): string[] {
  const r = hostRefOf(model, text);
  if (!r) return [];
  return r.kind === 'network' ? (r.cidr ? [r.cidr] : []) : (r.addresses || []).slice();
}

/** The devices and networks a host cell can name, each with its addresses: suggestions while typing (host-list.ts hostChoices). */
export function modelHostObjects(model: Model): Array<{ name: string; addresses: string[] }> {
  return model.devices.map((d) => d.id).concat(model.networks.map((n) => n.id)).map((name) => ({ name, addresses: refAddressesOf(model, name) }));
}

/** What a ruleset editor's host draft (model/host-draft.ts) asks the model. */
export function hostModelInfo(model: Model): HostModelInfo {
  let objects: ReturnType<typeof modelHostObjects> | null = null;
  return {
    isReference: (t) => hostRefOf(model, t) !== null,
    refAddresses: (t) => refAddressesOf(model, t),
    objects: () => objects || (objects = modelHostObjects(model)),
  };
}

const hostIndexes = new WeakMap<Model, HostIndex>();

/**
 * The model's host index (model/host-list.ts): its host list and how its rules spell host names; a model reference is
 * never marked. Built once per model. An editor with a draft builds its own with `hostIndex` (the draft's rows in
 * place of the device's).
 */
export function modelHostIndex(model: Model, lists?: readonly HostRowList[]): HostIndex {
  if (lists) return hostIndex(model.hosts || [], lists, (t) => hostRefOf(model, t) !== null, (t) => refAddressesOf(model, t));
  let ix = hostIndexes.get(model);
  if (!ix) {
    ix = hostIndex(model.hosts || [], modelRowLists(model), (t) => hostRefOf(model, t) !== null, (t) => refAddressesOf(model, t));
    hostIndexes.set(model, ix);
  }
  return ix;
}

/**
 * The prefixes a NAT row's host cell stands for: a CIDR as written, a network's, a device's or an interface's addresses,
 * or a host of the host list; IPv4 only; [] for a free label.
 */
export function natHostNets(model: Model, text: string, ix = modelHostIndex(model)): IpPrefix[] {
  const t = cellText(text);
  let found = hostRefOf(model, t) ? refAddressesOf(model, t) : [];
  if (!hostRefOf(model, t)) {
    const h = ix.exact.get(t) || ix.aliases.get(t);
    found = [h ? h.ip : t];
  }
  return found.map((x) => parsePrefix(x, false)).filter((p): p is IpPrefix => !!p && p.version === 4);
}

/** Where a peer of the device's IPsec VPN is named in a row's `ingress`: `ipsec:<peer>`. No interface id holds a colon, and a zone of that name is an error. */
export function ipsecPlaces(dev: Device): string[] {
  const out: string[] = [];
  for (const ps of dev.vpn ? vpnParamSets(dev.vpn) : []) if (ps.block === 'ipsec') for (const p of ps.peers) if (typeof p.get('name') === 'string') out.push(IPSEC_PLACE + String(p.get('name')));
  return out;
}

/** The device's context for the contract's reference checks (`hosts`: another host index, e.g. a draft's). */
export function rulesetCtx(model: Model, dev: Device, hosts?: HostIndex): RulesetDeviceCtx {
  const pol = dev.policy;
  const ix = hosts || modelHostIndex(model);
  return {
    device: dev.id,
    interfaces: deviceInterfaces(dev).map((i) => i.id),
    physical: dev.interfaces.map((i) => i.id),
    zones: pol ? pol.zones.map((z) => z.name) : [],
    groups: pol ? pol.filterGroups.map((g) => g.name) : [],
    ipsec: ipsecPlaces(dev),
    natNets: (t) => natHostNets(model, t, ix).map((p) => p.bytes.join('.') + '/' + p.prefix),
    host: (t) => hostRefOf(model, t),
    natBothSides: (row) => bothSides(dev, row),
    natWay: (row) => {
      const way = outsideOf(dev, row);
      const column = outsideColumn(row);
      return way && 'problem' in way && column ? { column, value: cellText(row[column]), problem: way.problem } : null;
    },
    hostProblems: (kind, row) => hostProblems(kind, row, ix),
  };
}
