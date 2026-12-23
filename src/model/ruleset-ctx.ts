/**
 * What the contract's reference checks need to know about a device and the model's objects: the device's interfaces,
 * zones and filter groups, and what a host name in a row (`s-host`, `d-host`) refers to. One definition for validation,
 * the editors and the device configuration export.
 */
import type { HostModelInfo } from './host-draft';
import { HostIndex, HostRowList, hostIndex, hostProblems } from './host-list';
import { parseAddress } from './ip';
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
    host: (t) => hostRefOf(model, t),
    hostProblems: (kind, row) => hostProblems(kind, row, ix),
  };
}


/** The devices of the model that hold an address (written on an interface), for naming a bare address in a row. */
export function addressOwners(model: Model): (address: string) => string[] {
  const by = new Map<string, string[]>();
  for (const dv of model.devices) {
    for (const i of deviceInterfaces(dv)) {
      for (const t of i.addresses) {
        const a = t.split('/')[0];
        if (!parseAddress(a)) continue;
        const list = by.get(a) || by.set(a, []).get(a)!;
        if (list.indexOf(dv.id) < 0) list.push(dv.id);
      }
    }
  }
  return (address) => (by.get(address.split('/')[0]) || []).slice();
}

/** A host the model suggests for the host list (D2): a device's address, named by its hostname or its id. */
export interface HostSuggestion {
  name: string;
  ip: string;
  device: string;
  iface: string;
}

/**
 * The model's devices as host suggestions (as Propose rows names them): each interface address, named by the device's
 * `hostname` when written, else its id. They become list entries only when picked; names already in the list (ignoring
 * case) with the same address are left out. Sorted by name, then address.
 */
export function hostSuggestions(model: Model): HostSuggestion[] {
  const listed = new Set((model.hosts || []).map((h) => h.name.toLowerCase() + '\u0000' + h.ip.split('/')[0]));
  const out: HostSuggestion[] = [];
  for (const d of model.devices) {
    const name = d.hostname || d.id;
    for (const i of deviceInterfaces(d)) {
      for (const t of i.addresses) {
        const a = t.split('/')[0];
        if (!parseAddress(a) || listed.has(name.toLowerCase() + '\u0000' + a)) continue;
        out.push({ name, ip: a, device: d.id, iface: i.id });
      }
    }
  }
  return out.sort((x, y) => (x.name < y.name ? -1 : x.name > y.name ? 1 : x.ip < y.ip ? -1 : x.ip > y.ip ? 1 : 0));
}
