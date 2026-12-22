/**
 * What the contract's reference checks need to know about a device and the model's objects: the device's interfaces,
 * zones and filter groups, and what a host name in a row (`s-host`, `d-host`) refers to. One definition for validation,
 * the editors and the device configuration export.
 */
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

/** The device's context for the contract's reference checks. */
export function rulesetCtx(model: Model, dev: Device): RulesetDeviceCtx {
  const pol = dev.policy;
  return {
    device: dev.id,
    interfaces: deviceInterfaces(dev).map((i) => i.id),
    physical: dev.interfaces.map((i) => i.id),
    zones: pol ? pol.zones.map((z) => z.name) : [],
    groups: pol ? pol.filterGroups.map((g) => g.name) : [],
    host: (t) => hostRefOf(model, t),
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
