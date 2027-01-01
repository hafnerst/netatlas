/**
 * Consistency checks of a data-centre fabric (MLAG pairs, anycast gateways, EVPN sessions, VNIs, route targets): where
 * it is less redundant, less protected or less separated than it looks. What nobody stated is quiet.
 *
 *   mlag-peer-link           an MLAG pair without a cable between its two members;
 *   anycast-gateway-alone    an anycast gateway that no other device has;
 *   anycast-mac-differs      one anycast address whose holders state different gateway MAC addresses, or some none;
 *   evpn-session-no-auth     an EVPN session without authentication on a device that authenticates another BGP session;
 *   vni-shared               one VNI for networks of different VLANs, or for VRFs of different names;
 *   vrf-targets-shared       a VRF imports a route target that a VRF of another name exports (a hint).
 */
import { Lookup, SettingsDevice, SettingsModel, lookupFor } from '../model/settings-catalog';
import { canonicalMac } from './mac';
import { addressKey } from '../model/host-list';
import { vrfImports } from '../model/vrf-targets';
import { Device, Interface, Model, Relation, deviceInterfaces, relationDevices } from '../model/types';
import type { CheckDef } from './checks';
import { baseProtocol } from './checks-more';
import { relParam } from './routing';

const look = (model: Model, d: Device): Lookup => lookupFor(model as unknown as SettingsModel, { ...(d as unknown as SettingsDevice), interfaces: deviceInterfaces(d) as unknown as SettingsDevice['interfaces'] });
const some = (l: readonly string[]): string => (l.length > 5 ? `${l.slice(0, 5).join(', ')} and ${l.length - 5} more` : l.join(', '));
const add = <T>(m: Map<string, T[]>, k: string, v: T): void => {
  const l = m.get(k);
  if (l) l.push(v);
  else m.set(k, [v]);
};

/** The anycast gateways by VRF and address. */
function anycastGateways(model: Model): Map<string, Array<{ d: Device; i: Interface; address: string }>> {
  const out = new Map<string, Array<{ d: Device; i: Interface; address: string }>>();
  for (const d of model.devices)
    for (const i of deviceInterfaces(d)) {
      if (i.anycast !== true) continue;
      for (const a of i.addresses) {
        const k = addressKey(a.split('/')[0]);
        if (k) add(out, `${i.vrf || ''}|${k}`, { d, i, address: a.split('/')[0] });
      }
    }
  return out;
}

/** Does a device authenticate a BGP session (a stated mode other than none)? */
const authenticates = (r: Relation, d: string): boolean => (relParam(r, 'auth', d) || 'none').trim() !== 'none';

/** The two devices of a relation, or null. */
function pair(r: Relation): [string, string] | null {
  const l = relationDevices(r);
  return l.length === 2 ? [l[0], l[1]] : null;
}

export const FABRIC_CHECKS: CheckDef[] = [
  {
    id: 'mlag-peer-link',
    severity: 'warning',
    title: 'An MLAG pair without a peer link',
    reads: 'relations with protocol mlag (or vpc): endpoints; links',
    run(model, emit) {
      for (const r of model.relations) {
        const p = baseProtocol(model, r) === 'mlag' ? pair(r) : null;
        if (!p) continue;
        if (model.links.some((l) => (l.a.device === p[0] && l.b.device === p[1]) || (l.a.device === p[1] && l.b.device === p[0]))) continue;
        emit({ message: `relation ${r.id} (MLAG between ${p[0]} and ${p[1]}): no cable joins them: without a peer link the two do not work as a pair`, refs: [`relation:${r.id}`], at: { ref: `relation:${r.id}` } });
      }
    },
  },
  {
    id: 'anycast-gateway-alone',
    severity: 'warning',
    title: 'An anycast gateway on one device only',
    reads: 'interfaces: anycast, ip, vrf',
    run(model, emit) {
      const all = anycastGateways(model);
      for (const l of all.values()) {
        const { d, i, address } = l[0];
        if (l.some((x) => x.d !== d)) continue;
        // (an address that others hold without "anycast" is reported where it is written twice)
        const key = addressKey(address);
        if (model.devices.some((o) => o !== d && deviceInterfaces(o).some((x) => (x.vrf || '') === (i.vrf || '') && x.addresses.some((a) => addressKey(a.split('/')[0]) === key)))) continue;
        emit({ message: `${d.id}:${i.id} is an anycast gateway (${address}), but no other device has it: when ${d.id} fails, its hosts have no gateway`, refs: [`iface:${d.id}:${i.id}`], at: { ref: `device:${d.id}`, field: `interfaces.${i.id}.anycast` } });
      }
    },
  },
  {
    id: 'anycast-mac-differs',
    severity: 'warning',
    title: 'One anycast gateway with different MAC addresses',
    reads: 'interfaces: anycast, ip, vrf; settings: l3.anycast_mac',
    run(model, emit) {
      const seen = new Set<string>();
      for (const l of anycastGateways(model).values()) {
        const by = new Map<string, string[]>();
        for (const id of Array.from(new Set(l.map((x) => x.d.id)))) {
          const v = look(model, model.index.devices.get(id) as Device)('l3.anycast_mac');
          add(by, typeof v === 'string' ? canonicalMac(v) || v : '', id);
        }
        if (by.size < 2) continue;
        // (once per set of devices, not once per gateway)
        const devs = Array.from(by.values()).flat().sort();
        if (seen.has(devs.join('|'))) continue;
        seen.add(devs.join('|'));
        const text = Array.from(by, ([mac, ids]) => `${mac || 'none stated'} on ${some(ids)}`).sort();
        emit({ message: `the anycast gateway ${l[0].address} has different MAC addresses (${some(text)}): a host that moves keeps the old one and loses its gateway`, refs: devs.map((x) => `device:${x}`), at: { ref: `device:${(by.get('') || devs)[0]}`, field: 'settings.l3.anycast_mac' } });
      }
    },
  },
  {
    id: 'evpn-session-no-auth',
    severity: 'warning',
    title: 'An EVPN session without authentication beside a BGP session with it',
    reads: 'relations (BGP, EVPN): endpoints, over, attrs auth',
    run(model, emit) {
      const bgp = model.relations.filter((r) => baseProtocol(model, r) === 'bgp');
      for (const e of model.relations) {
        const p = baseProtocol(model, e) === 'evpn' ? pair(e) : null;
        if (!p) continue;
        const between = bgp.filter((r) => p.every((d) => relationDevices(r).indexOf(d) >= 0));
        // the session it runs over when it says so, else those between the two devices
        const named = between.filter((r) => e.over.indexOf(r.id) >= 0);
        const own = named.length ? named : between;
        if (!own.length || p.some((d) => authenticates(e, d)) || own.some((r) => p.some((d) => authenticates(r, d)))) continue;
        const other = bgp.find((r) => own.indexOf(r) < 0 && p.some((d) => relationDevices(r).indexOf(d) >= 0 && authenticates(r, d)));
        if (!other) continue;
        emit({ message: `relation ${e.id} (EVPN between ${p[0]} and ${p[1]}): its BGP session ${own[0].id} has no authentication, but ${other.id} has: whoever can pose as one end adds hosts and gateways to the fabric`, refs: [`relation:${e.id}`, `relation:${own[0].id}`], at: { ref: `relation:${own[0].id}`, field: 'attrs' } });
      }
    },
  },
  {
    id: 'vni-shared',
    severity: 'warning',
    title: 'One VNI for two segments',
    reads: 'networks: vni; devices: vrfs (vni)',
    run(model, emit) {
      // (a network and a VRF with one VNI is an error of the format; so are two VRFs of one device)
      const nets = new Map<number, Array<{ id: string; vlan?: number }>>();
      for (const n of model.networks) if (n.vni !== undefined) (nets.get(n.vni) || nets.set(n.vni, []).get(n.vni)!).push(n);
      for (const [vni, l] of nets) {
        // (one VLAN: the IPv4 and the IPv6 network of one segment)
        if (new Set(l.map((n) => n.vlan)).size < 2) continue;
        l.sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
        emit({ message: `VNI ${vni} stands for the networks ${some(l.map((n) => n.id))}, which have different VLANs: the fabric joins what the model draws apart`, refs: l.map((n) => `network:${n.id}`), at: { ref: `network:${l[0].id}`, field: 'vni' } });
      }
      const vrfs = new Map<number, Map<string, string>>();
      for (const d of model.devices) for (const v of d.vrfs || []) if (v.vni !== undefined) {
        const m = vrfs.get(v.vni) || vrfs.set(v.vni, new Map()).get(v.vni)!;
        if (!m.has(v.name)) m.set(v.name, d.id);
      }
      for (const [vni, m] of vrfs) {
        if (m.size < 2) continue;
        const refs = Array.from(new Set(m.values()), (d) => `device:${d}`);
        emit({ message: `VNI ${vni} stands for the VRFs ${some(Array.from(m, ([v, d]) => `${v} (${d})`))}: the fabric joins these tenants`, refs, at: { ref: refs[0], field: 'vrfs' } });
      }
    },
  },
  {
    id: 'vrf-targets-shared',
    severity: 'info',
    title: 'A VRF imports the routes of another VRF',
    reads: 'devices: vrfs (name, vni, import, export); the AS numbers a target is derived from',
    run(model, emit) {
      for (const d of model.devices)
        for (const v of d.vrfs || []) {
          const { own, others } = vrfImports(model, d.id, v.name);
          const here = own.map((x) => x.vrf);
          const away = Array.from(new Set(others.map((x) => x.vrf))).filter((n) => n !== v.name && here.indexOf(n) < 0).sort();
          const parts: string[] = [];
          if (here.length) {
            const oneWay = here.filter((n) => !vrfImports(model, d.id, n).own.some((x) => x.vrf === v.name));
            parts.push(`has the routes of VRF ${some(here)} (it imports a route target exported there)${oneWay.length ? `; ${oneWay.length === here.length ? 'not the other way round' : `VRF ${some(oneWay)} has none of its routes`}: an answer needs a way back` : ''}`);
          }
          if (away.length) parts.push(`imports a route target that VRF ${some(away)} exports on other devices: the real network joins them, the analysis and the simulation carry no VPN routes between devices`);
          if (parts.length) emit({ message: `${d.id}: VRF ${v.name} ${parts.join('; it also ')}`, refs: [`device:${d.id}`], at: { ref: `device:${d.id}`, field: 'vrfs' } });
        }
    },
  },
];
