/**
 * What a device's configuration adds up to, for the Edit form's category
 * headers and tables: a switch's VLANs in one table (ports, VLAN interface,
 * snooping), the routing it does, and its DNS (its own names, the servers it
 * asks, the zones it serves). Derived from the model on each call, never
 * stored. Pure, DOM-free: the UI words and draws it.
 */
import { runtimeIpv4 } from '../model/pppoe';
import { Device, Interface, Model, Network, deviceInterfaces, relationDevices } from '../model/types';
import { PortL2, interfaceVlans, isBridgePort, isVlanInterface, portL2 } from '../model/derive';
import { SnoopingChoice, hasSnooping, snoopingChoice } from '../model/snooping';
import { protocolBase } from '../model/protocols';

/** One or more consecutive VLANs that are alike in every column (a trunk of 1-4094 is a few rows, not 4094). */
export interface VlanRow {
  from: number;
  to: number;
  /** the networks in the VLAN, in file order */
  networks: Network[];
  /** the switch ports (and aggregates) with the VLAN untagged as their only VLAN */
  access: string[];
  /** the trunks that carry it */
  trunk: string[];
  /** those trunks where it is the native VLAN (untagged) */
  native: string[];
  /** its VLAN interfaces */
  svis: Interface[];
  /** the IGMP / MLD snooping choice; undefined: there is none to make (no switch, or no switch port carries the VLAN and nothing is written) */
  snooping?: SnoopingChoice;
  /** a switch port carries it; false with a written choice: the choice does nothing */
  carried: boolean;
  /** the key the choice is written under ("30-39", "35"), when there is one */
  key?: string;
}

/** The VLANs of a device: those its switch ports carry, those of its VLAN interfaces, and those only a snooping choice names (so that it can be removed). */
export function vlanTable(model: Model, device: string): VlanRow[] {
  const d = model.index.devices.get(device);
  if (!d) return [];
  const ports: Array<{ id: string; l2: PortL2; vlans: Set<number> }> = [];
  const carried = new Set<number>();
  for (const i of d.interfaces.concat(d.logical.filter((x) => x.type === 'virtual' && x.members.length > 0))) {
    const l2 = portL2(model, device, i.id);
    // (a member port's VLANs are its aggregate's)
    if (!l2 || !isBridgePort(l2) || l2.lag !== undefined) continue;
    ports.push({ id: i.id, l2, vlans: new Set(l2.vlans) });
    for (const v of l2.vlans) carried.add(v);
  }
  const svis = new Map<number, Interface[]>();
  for (const i of d.logical) if (isVlanInterface(model, i)) for (const v of interfaceVlans(model, i)) svis.set(v, (svis.get(v) || []).concat([i]));
  const networks = new Map<number, Network[]>();
  for (const n of model.networks) if (n.vlan !== undefined) networks.set(n.vlan, (networks.get(n.vlan) || []).concat([n]));
  const said = hasSnooping(d) ? d.snooping || [] : [];
  const all = new Set<number>(carried);
  svis.forEach((_x, v) => all.add(v));
  for (const r of said) for (let v = r.from; v <= r.to; v++) all.add(v);
  const out: VlanRow[] = [];
  let last = '';
  for (const v of Array.from(all).sort((a, b) => a - b)) {
    const on = ports.filter((p) => p.vlans.has(v));
    const row: VlanRow = {
      from: v,
      to: v,
      networks: networks.get(v) || [],
      access: on.filter((p) => p.l2.kind === 'access').map((p) => p.id),
      trunk: on.filter((p) => p.l2.kind === 'trunk').map((p) => p.id),
      native: on.filter((p) => p.l2.native === v).map((p) => p.id),
      svis: svis.get(v) || [],
      carried: carried.has(v),
    };
    const r = said.find((x) => v >= x.from && v <= x.to);
    if (r) row.key = r.from === r.to ? String(r.from) : `${r.from}-${r.to}`;
    if (hasSnooping(d) && (row.carried || r)) row.snooping = snoopingChoice(d, v);
    const same = JSON.stringify([row.networks.map((n) => n.id), row.access, row.trunk, row.native, row.svis.map((i) => i.id), row.carried, row.key, row.snooping]);
    const prev = out[out.length - 1];
    if (prev && prev.to === v - 1 && same === last) prev.to = v;
    else out.push(row);
    last = same;
  }
  return out;
}

export interface RoutingSummary {
  /** the protocols it enables, by name; `sessions`: its relations of each */
  protocols: Array<{ id: string; label: string; asn?: string; sessions: number }>;
  /** static routes, and the next hops of the default ones ("192.0.2.1", an interface, "blackhole") */
  staticRoutes: number;
  defaults: string[];
  /** the VRFs its interfaces and routes name, by name */
  vrfs: string[];
  routerId?: string;
}

export function routingSummary(model: Model, device: string): RoutingSummary {
  const d = model.index.devices.get(device);
  const out: RoutingSummary = { protocols: [], staticRoutes: 0, defaults: [], vrfs: [] };
  if (!d) return out;
  for (const s of d.services) {
    const def = model.services.get(s.id);
    const p: RoutingSummary['protocols'][0] = { id: s.id, label: def ? def.label : s.id, sessions: model.relations.filter((r) => protocolBase(model.protocols, r.protocol) === s.id && relationDevices(r).indexOf(device) >= 0).length };
    const asn = s.values.get('asn');
    if (asn !== undefined) p.asn = asn;
    out.protocols.push(p);
  }
  out.staticRoutes = d.routes.length;
  for (const r of d.routes) if (r.prefix === '0.0.0.0/0' || r.prefix === '::/0') out.defaults.push(r.blackhole ? 'blackhole' : r.via || r.iface || '?');
  const vrfs = new Set<string>();
  for (const i of deviceInterfaces(d)) if (i.vrf) vrfs.add(i.vrf);
  for (const r of d.routes) if (r.vrf) vrfs.add(r.vrf);
  out.vrfs = Array.from(vrfs).sort();
  if (d.routerId) out.routerId = d.routerId.address || d.routerId.text;
  return out;
}

export interface DnsSummary {
  /** its own names, with the interfaces each stands for */
  names: Array<{ name: string; interfaces: string[] }>;
  /** the DNS servers it is told to ask (`dns_servers`) */
  asks: string[];
  /** an interface takes its address by DHCP, so a lease can give it DNS servers too */
  fromDhcp: boolean;
  /** the DNS server it runs, if any */
  server?: { zones: Array<{ name: string; records: number }>; reverse: string[]; forwarders: string[] };
}

export function dnsSummary(d: Device): DnsSummary {
  const out: DnsSummary = {
    names: d.dnsNames.map((n) => ({ name: n.name, interfaces: n.interfaces.slice() })),
    asks: (d.dnsServers || []).slice(),
    fromDhcp: deviceInterfaces(d).some((i) => runtimeIpv4(i)),
  };
  const s = d.netServices && d.netServices.dns;
  if (s) out.server = { zones: s.zones.map((z) => ({ name: z.name, records: z.records.length })), reverse: s.reverse.slice(), forwarders: s.forwarders.slice() };
  return out;
}
