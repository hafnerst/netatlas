/**
 * Values another part of the model already says, offered beside an empty field of the Edit form (a placeholder and a
 * button that fills it in): never written by themselves, and none when there is more than one answer. Pure.
 */
import { capabilities } from '../model/capabilities';
import { addrKey, parseAddress, parsePrefix, prefixContains } from '../model/ip';
import { Device, Model, deviceInterfaces } from '../model/types';
import { formatAddr } from './ipmath';
import { virtualGateways } from './identity';

/** `settings.management.interface`: the device's one management interface (`management:`), or undefined. */
export function suggestManagementInterface(dev: Device): string | undefined {
  return dev.management.length === 1 ? dev.management[0] : undefined;
}

/** `settings.management.vrf`: the VRF of its management interface (`iface`: the effective management.interface), or undefined. */
export function suggestManagementVrf(dev: Device, iface: string | undefined): string | undefined {
  const i = iface !== undefined ? deviceInterfaces(dev).find((x) => x.id === iface) : undefined;
  return i && i.vrf ? i.vrf : undefined;
}

/**
 * A DHCP scope's `gateway`: the one VRRP or HSRP virtual address in the scope's network, else (without any) the one
 * address a router interface has there; undefined for several, for none, and for an IPv6 network (its routers announce
 * themselves).
 */
export function suggestDhcpGateway(model: Model, network: string | undefined): string | undefined {
  const n = network !== undefined ? model.index.networks.get(network) : undefined;
  const p = n && n.cidr ? parsePrefix(n.cidr) : null;
  if (!p || p.version !== 4) return undefined;
  const one = (found: Map<string, string>): string | undefined => (found.size === 1 ? Array.from(found.values())[0] : undefined);
  const virtual = new Map<string, string>();
  for (const g of virtualGateways(model)) if (prefixContains(p, g.address)) virtual.set(addrKey(g.address), formatAddr(g.address));
  if (virtual.size) return one(virtual);
  // (each interface counts, also the same address on two routers: which of them is meant can't be told)
  const own = new Map<string, string>();
  for (const d of model.devices) {
    if (!capabilities(d).l3Forward) continue;
    for (const i of deviceInterfaces(d)) for (const t of i.addresses) {
      const a = parseAddress(t.split('/')[0]);
      if (a && prefixContains(p, a)) own.set(`${d.id}:${i.id}:${addrKey(a)}`, formatAddr(a));
    }
  }
  return one(own);
}
