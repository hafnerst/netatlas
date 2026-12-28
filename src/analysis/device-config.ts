/**
 * The configuration of one device as a standalone document (docs/DEVICE-CONFIG.md):
 * what the model states about the device, and nothing else. DOM-free and
 * YAML-free: it builds a small ordered tree (`DcObj`); the editor layer writes
 * it with the YAML writer (editor/device-config-yaml.ts).
 *
 * The rules of the export:
 *   - Explicit values only. A key the model does not state is absent, never
 *     filled from a default; absent is not empty and not disabled. Defaults of
 *     the registries (`ParamDef.dflt`, `paramDefault`, the simulation's) are
 *     never read here.
 *   - Not exported: labels, documentation links, kind and role, layout,
 *     anything learned or observed. Not exported and reported: `attrs`, the
 *     device's description, `simulation` blocks (but an aggregate's LACP and a
 *     port's spanning tree values are configuration), relations the document
 *     has no place for, and secrets (never printed, only reported as present).
 *   - Other devices appear only as names or addresses, never as objects.
 *   - Deterministic: the same model gives the same bytes, whatever the order of
 *     the file. What the format treats as ordered (the rows of a ruleset, once
 *     they exist) keeps its authored order; every other list is sorted.
 *   - What cannot be represented is listed (`notRepresented`, also written into
 *     the document). What could change the device's resulting policy if it were
 *     left out BLOCKS the export (`blockers`): no document is made.
 * The features block (the ACL / firewall and NAT features and their rows) comes from a
 * `FeatureProvider`: the default one is `deviceRulesetFeatures`
 * (device-config-rulesets.ts), which reads the model's rows.
 */
import { PppoeClient } from '../model/pppoe';
import { compareAddr, comparePrefix } from './ipmath';
import { deviceRulesetFeatures } from './device-config-rulesets';
import { deviceSettingsBlock } from './device-config-settings';
import { bgpNeighbours, durationText, endpointValue, fhrpPreempt, lacpEntry, modelGaps, policyEntries, relationsOf, unsafeText, vlanNames } from './device-config-relations';
import { mergedNtpServers } from './service-clients';
import { vlanIds, vlanRangesText } from '../model/derive';
import { parsePrefix } from '../model/ip';
import { compareNames } from '../model/order';
import { SERVICES, SvcDef, SvcParam, SvcValues } from '../model/service-registry';
import { ParamDef, ServiceDef, paramsAt } from '../model/services';
import { autoIpv6 } from '../model/ipv6';
import type { Device, Interface, Model, Route, ServiceConfig, VpnService } from '../model/types';
import { deviceInterfaces } from '../model/types';
import { capabilities } from '../model/capabilities';
import { deviceVrfs } from '../model/vrfs';
import { gnssConfig, signalPorts } from './device-config-gnss';
import { bfdOn, mlagBlock, vniRows, vrfRows } from './device-config-fabric';
import { VpnParam, VpnValues, WIREGUARD_PARAMS, vpnMissing, vpnParamSets, vpnPeerName, vpnPeerParams, vpnTunnelAddress, vpnUnstated } from '../model/vpn-params';
import { isSecretRef } from '../model/secret-ref';

/** The version of the document format (`schema_version`). */
export const DEVICE_CONFIG_VERSION = 1;
const VLAN_MAX = 4094;

/** A value of the exported tree: text, a number, a flag, a list, or an ordered mapping. */
export type DcValue = string | number | boolean | DcValue[] | DcObj;
/** An ordered mapping: its entries are written in this order. */
export interface DcObj {
  entries: Array<[string, DcValue]>;
  /** a comment after an entry's key, by key (the settings' origins; written as "# …") */
  notes?: Map<string, string>;
}

/** One finding: what it is about, and why it matters. */
export interface DcFinding {
  /** what: "interfaces.Gi0/1.ipv6_ra", "services.dhcp" … */
  what: string;
  why: string;
}

export interface DeviceConfigResult {
  device: string;
  /** the document; null when the export is blocked */
  config: DcObj | null;
  /** what blocks the export: leaving it out could change the device's resulting policy */
  blockers: DcFinding[];
  /** what the document does not carry (also in it, under `not_represented`) */
  notRepresented: DcFinding[];
}

/** What a feature provider adds: the features block, and its own findings. */
export interface FeatureBlock {
  /** entries added to the document, after the services and before `not_represented` */
  entries: Array<[string, DcValue]>;
  blockers: DcFinding[];
  notRepresented: DcFinding[];
}

/** Writes the features of a device (the ACL / firewall and NAT rows). */
export type FeatureProvider = (model: Model, dev: Device) => FeatureBlock;

export interface DeviceConfigOptions {
  /** the validation errors that touch this device, as sentences: any of them blocks the export */
  errors?: string[];
  /** validation errors that no device can be named for (what they refused is not in the model): they block every export */
  unplaced?: string[];
  features?: FeatureProvider;
  /** write where each setting's value comes from (a profile, the device, the port) as a comment */
  origins?: boolean;
}

/** An ordered mapping from entries; an entry whose value is undefined is left out. */
export function obj(entries: Array<[string, DcValue | undefined]>): DcObj {
  return { entries: entries.filter((e): e is [string, DcValue] => e[1] !== undefined) };
}

const isObj = (v: DcValue): v is DcObj => typeof v === 'object' && !Array.isArray(v);

const text = (s: string | undefined): DcValue | undefined => (s === undefined || s === '' ? undefined : s);

/** A value read from a service (as the registry's reader left it) as a tree value. */
function plain(v: unknown): DcValue | undefined {
  if (v === undefined || v === null) return undefined;
  if (typeof v === 'string' || typeof v === 'number' || typeof v === 'boolean') return v;
  if (Array.isArray(v)) return v.map((x) => plain(x)).filter((x): x is DcValue => x !== undefined);
  return String(v);
}

function vlanItems(ids: number[]): DcValue[] {
  return vlanRangesText(ids)
    .split(',')
    .filter((x) => x)
    .map((x) => (x.indexOf('-') < 0 ? Number(x) : x));
}

/** The configured port speed and duplex: written on the cable's end that is this interface, never the cable's own speed. */
function endSettings(model: Model, dev: string, iface: string): { speed?: string; duplex?: string } {
  for (const l of model.links) {
    for (const e of [l.a, l.b]) if (e.device === dev && e.iface === iface && (e.speed !== undefined || e.duplex !== undefined)) return { speed: e.speed, duplex: e.duplex };
  }
  return {};
}

/** A PPPoE client's login (its password as the reference that is written); what is unsafe to paste or missing is listed. */
function pppoeLogin(p: PppoeClient, at: (k: string) => string, notRep: DcFinding[]): DcValue | undefined {
  const out: Array<[string, DcValue]> = [];
  for (const [k, v] of [['username', p.username], ['service_name', p.serviceName]] as Array<[string, string | undefined]>) {
    const bad = v ? unsafeText(v) : '';
    if (bad) notRep.push({ what: at('pppoe.' + k), why: bad });
    else if (v) out.push([k, v]);
  }
  if (p.password) out.push(['password', p.password]);
  if (!p.username || !p.password) notRep.push({ what: at('pppoe'), why: `the PPPoE login has no ${!p.username && !p.password ? 'user name and no password' : !p.username ? 'user name' : 'password'}` });
  return out.length ? { entries: out } : undefined;
}

/** The parent of a subinterface: `Gi0/0.100` is a virtual interface on `Gi0/0` (docs/FORMAT.md, subinterfaces). */
function parentOf(dev: Device, i: Interface): string | undefined {
  if (i.type !== 'virtual' || i.members.length) return undefined;
  const m = /^(.+)\.([0-9]+)$/.exec(i.id);
  return m && dev.interfaces.some((p) => p.id === m[1]) ? m[1] : undefined;
}

function interfaceEntry(model: Model, dev: Device, i: Interface, physical: boolean, defs: Map<string, ServiceDef>, notRep: DcFinding[]): DcObj {
  const at = (k: string): string => `interfaces.${i.id}.${k}`;
  const set = physical ? endSettings(model, dev.id, i.id) : {};
  const ifaceProtocols: Array<[string, DcValue]> = [];
  for (const s of i.services.slice().sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))) {
    const def = defs.get(s.id);
    if (!def) {
      notRep.push({ what: at('protocols.' + s.id), why: 'a protocol of the model’s own definition has no registry here' });
      continue;
    }
    // (a routing protocol's settings at an interface are written with its bindings: protocols.<id>.interfaces)
    if (def.sessions && s.id === 'ospf') continue;
    const v = serviceValues(s, paramsAt(def, 'interface'));
    const preempt = fhrpPreempt(model, i, s.id, notRep);
    if (preempt !== undefined) v.entries.push(['preempt', preempt]);
    ifaceProtocols.push([s.id, v]);
  }
  if (i.ra) notRep.push({ what: at('ipv6_ra'), why: 'router advertisements are not part of the document yet' });
  const badText = i.description ? unsafeText(i.description) : '';
  if (badText) notRep.push({ what: at('description'), why: badText });
  const e: Array<[string, DcValue | undefined]> = [
    ['id', i.id],
    ['type', physical ? 'physical' : i.type],
    ['description', badText ? undefined : text(i.description)],
    ['parent', parentOf(dev, i)],
    ['out_of_band', capabilities(dev).switchFeatures && dev.management.indexOf(i.id) >= 0 ? true : undefined],
    ['admin_state', i.adminState],
    ['mtu', i.mtu],
    ['tcp_mss', i.tcpMss],
    ['speed', text(set.speed)],
    ['duplex', text(set.duplex)],
    ['vrf', text(i.vrf)],
    ['ipv4', i.dhcp ? 'dhcp' : i.pppoe ? 'pppoe' : undefined],
    ['pppoe', i.pppoe ? pppoeLogin(i.pppoe, at, notRep) : undefined],
    ['addresses', i.addresses.length ? i.addresses.slice() : undefined],
    ['ipv6', i.ipv6 && autoIpv6(i.ipv6) ? i.ipv6 : undefined],
    ['dhcp_relay', i.dhcpRelay && i.dhcpRelay.length ? i.dhcpRelay.slice() : undefined],
    ['vlans', i.vlans.length ? vlanItems(vlanIds(i.vlans)) : undefined],
    ['native', i.native],
    ['voice_vlan', i.voiceVlan],
    ['routed', i.routed === true ? true : undefined],
    ['vlan', i.vlan],
    ['members', i.members.length ? i.members.slice().sort(compareNames) : undefined],
    ['min_links', i.minLinks],
    ['lacp', lacpEntry(model, i, notRep)],
    ['source', i.source ? i.source.text : undefined],
    ['destination', i.destination ? i.destination.text : undefined],
    ['tunnel_mode', i.tunnelMode],
    ['vtep_source', i.vtepSource],
    ['anycast', i.anycast],
    ['protocols', ifaceProtocols.length ? obj(ifaceProtocols) : undefined],
  ];
  return obj(e);
}

/** The parameters of a service as written, in the registry's order (never a default). */
function serviceValues(s: ServiceConfig, defs: ParamDef[]): DcObj {
  const e: Array<[string, DcValue | undefined]> = [];
  for (const p of defs) {
    const v = s.values.get(p.key);
    if (v !== undefined) e.push([p.key, p.flag ? v === 'true' : isIntParam(p) && /^-?[0-9]+$/.test(v) ? Number(v) : v]);
  }
  return obj(e);
}

/** A parameter whose whole-number text is written as a number (an int, or an OSPF area written 0), never a quoted string. */
const isIntParam = (p: ParamDef): boolean => p.type === 'int' || p.type === 'area';

/** The bindings of a protocol on this device: the relations of the protocol that name one of its interfaces, with the endpoint settings they write. */
function bindings(model: Model, dev: Device, def: ServiceDef, notRep: DcFinding[]): DcValue[] {
  const params = paramsAt(def, 'endpoint').filter((p) => p.key !== 'peer-address');
  // per interface and parameter, every value the relations write: one is exported, several are a conflict
  const byIface = new Map<string, Map<string, Set<string | number | boolean>>>();
  const watched = new Set<string>();
  for (const r of relationsOf(model, dev.id, def.id)) {
    for (const ep of r.endpoints) {
      if (ep.device !== dev.id) continue;
      if (!ep.iface) {
        notRep.push({ what: `protocols.${def.id}.relation.${r.id}`, why: 'the relation names the device, not one of its interfaces: no binding to write' });
        continue;
      }
      if (def.id === 'ospf' && bfdOn(model, r, dev.id)) watched.add(ep.iface);
      const cur = byIface.get(ep.iface) || new Map<string, Set<string | number | boolean>>();
      for (const p of params) {
        const v = endpointValue(r, p, dev.id);
        if (v !== undefined) cur.set(p.key, (cur.get(p.key) || new Set<string | number | boolean>()).add(v));
      }
      byIface.set(ep.iface, cur);
    }
  }
  // what the interfaces write themselves: an area without a neighbour, passive (validation refuses another area than the relation's)
  const own = new Map<string, ServiceConfig>();
  if (def.id === 'ospf') {
    for (const i of deviceInterfaces(dev)) {
      const s = i.services.find((x) => x.id === def.id);
      if (!s) continue;
      own.set(i.id, s);
      if (!byIface.has(i.id)) byIface.set(i.id, new Map());
    }
  }
  const out: DcValue[] = [];
  for (const id of Array.from(byIface.keys()).sort(compareNames)) {
    const vals = byIface.get(id) as Map<string, Set<string | number | boolean>>;
    const e: Array<[string, DcValue | undefined]> = [['id', id]];
    const mine = own.get(id);
    if (mine) e.push(...serviceValues(mine, paramsAt(def, 'interface')).entries);
    for (const p of params) {
      if (e.some((x) => x[0] === p.key)) continue;
      const v = Array.from(vals.get(p.key) || []);
      if (v.length === 1) e.push([p.key, v[0]]);
      else if (v.length) notRep.push({ what: `protocols.${def.id}.interfaces.${id}.${p.key}`, why: `the relations write different values (${v.map(String).sort(compareNames).join(', ')}); none is exported here${def.id === 'bgp' ? ', each session’s is in neighbors' : ''}` });
    }
    if (watched.has(id)) e.push(['bfd', true]);
    out.push(obj(e));
  }
  return out;
}

function routeEntry(r: Route): DcObj {
  return obj([
    ['prefix', r.prefix],
    ['via', r.via],
    ['interface', r.iface],
    ['blackhole', r.blackhole ? true : undefined],
    ['distance', r.distance],
    ['metric', r.metric],
    ['vrf', text(r.vrf)],
    ['name', text(r.name)],
  ]);
}

/** Prefixes as text in address order; what is no prefix (a network's id) last, by name. */
function comparePrefixText(a: string, b: string): number {
  const pa = parsePrefix(a);
  const pb = parsePrefix(b);
  if (pa && pb) return pa.version - pb.version || comparePrefix(pa, pb) || compareNames(a, b);
  return pa ? -1 : pb ? 1 : compareNames(a, b);
}

function compareRoutes(a: Route, b: Route): number {
  const va = a.vrf || '';
  const vb = b.vrf || '';
  if (va !== vb) return va < vb ? -1 : 1;
  const pa = parsePrefix(a.prefix);
  const pb = parsePrefix(b.prefix);
  if (pa && pb) {
    const c = pa.version !== pb.version ? pa.version - pb.version : comparePrefix(pa, pb);
    if (c) return c;
  } else if (a.prefix !== b.prefix) return a.prefix < b.prefix ? -1 : 1;
  const d = (a.distance === undefined ? 0 : a.distance) - (b.distance === undefined ? 0 : b.distance);
  if (a.distance !== b.distance) return a.distance === undefined ? -1 : b.distance === undefined ? 1 : d;
  const va2 = a.via || '';
  const vb2 = b.via || '';
  const pv = parsePrefix(va2, false);
  const pw = parsePrefix(vb2, false);
  if (pv && pw && pv.version === pw.version) {
    const c = compareAddr(pv, pw);
    if (c) return c;
  } else if (va2 !== vb2) return va2 < vb2 ? -1 : 1;
  const ia = a.iface || '';
  const ib = b.iface || '';
  if (ia !== ib) return compareNames(ia, ib);
  if (a.metric !== b.metric) return (a.metric === undefined ? -1 : b.metric === undefined ? 1 : a.metric - b.metric);
  return (a.name || '') < (b.name || '') ? -1 : (a.name || '') > (b.name || '') ? 1 : 0;
}

/** A generic registry service (`services.<id>`): its parameters and lists as written, secrets never. */
function genericService(def: SvcDef, inst: { values: SvcValues; lists: { [k: string]: Array<{ [k: string]: unknown }> } }, notRep: DcFinding[]): DcObj {
  const e: Array<[string, DcValue | undefined]> = [];
  const param = (p: SvcParam, values: SvcValues, where: string): [string, DcValue] | null => {
    const v = values[p.key];
    if (v === undefined) return null;
    if (p.type === 'secret') {
      notRep.push({ what: where + '.' + p.key, why: 'a secret is set; it is never exported' });
      return null;
    }
    if (p.simulationOnly) {
      notRep.push({ what: where + '.' + p.key, why: 'a value of the simulation: no device has such a setting' });
      return null;
    }
    // (the registry keeps a duration in milliseconds: written with its unit)
    const x = p.type === 'duration' && typeof v === 'number' ? durationText(v) : plain(v);
    return x === undefined ? null : [p.key, x];
  };
  for (const p of def.params) {
    const x = param(p, inst.values, 'services.' + def.id);
    if (x) e.push(x);
  }
  for (const l of def.lists || []) {
    const rows = inst.lists[l.key];
    if (!rows) continue;
    e.push([l.key, rows.map((row) => obj(l.params.map((p) => param(p, row, `services.${def.id}.${l.key}`)).filter((x): x is [string, DcValue] => !!x)))]);
  }
  return obj(e);
}

/**
 * A device's VPN: its operation, technology, tunnels and protected networks (as prefixes), and the parameters of its
 * technology. A secret is written only as its reference; what a configuration needs and the model does not state is in
 * `not_stated`, never filled in.
 */
function vpnConfig(model: Model, dev: Device, notRep: DcFinding[]): DcObj {
  const v = dev.vpn as VpnService;
  const e: Array<[string, DcValue | undefined]> = [['operation', v.operation], ['technology', v.technology]];
  if (v.tunnels.length) e.push(['tunnels', v.tunnels.slice().sort(compareNames)]);
  e.push(['listener', v.listener], ['pool', v.pool]);
  if (v.protected.length) {
    const nets = v.protected.map((x) => {
      const n = model.index.networks.get(x);
      return n && n.cidr ? n.cidr : x;
    });
    e.push(['protected', Array.from(new Set(nets)).sort(comparePrefixText)]);
  }
  const missing: string[] = [];
  if (v.secondTechnology) e.splice(2, 0, ['second_technology', v.secondTechnology]);
  const values = (defs: readonly VpnParam[], vals: VpnValues): Array<[string, DcValue]> => {
    const out: Array<[string, DcValue]> = [];
    for (const d of defs) {
      const x = vals.get(d.key);
      // validation keeps no secret written as text; checked again here, so the export never writes one
      if (x === undefined || (d.type === 'secret' && !isSecretRef(String(x)))) continue;
      out.push([d.key, d.key === 'ike_version' || d.key === 'dh_group' || (d.key === 'pfs' && x !== 'off') ? Number(x) : Array.isArray(x) ? x.slice().sort(comparePrefixText) : x]);
    }
    return out;
  };
  const sets = vpnParamSets(v);
  for (const ps of sets) {
    const own = values(WIREGUARD_PARAMS, ps.own);
    if (ps.peers.length) own.push(['peers', ps.peers.map((p) => obj(values(vpnPeerParams(ps.block), p)))]);
    e.push([ps.block, obj(own)]);
    for (const m of vpnMissing(ps, v.operation, vpnTunnelAddress(dev))) missing.push(`${ps.block}.${m.peer === undefined ? '' : `peers.${vpnPeerName(ps.peers[m.peer], m.peer)}.`}${m.key}`);
    for (const m of vpnUnstated(ps)) missing.push(`${ps.block}.peers.${vpnPeerName(ps.peers[m.peer], m.peer)}.${m.key}`);
  }
  for (const t of [v.technology, v.secondTechnology]) if ((t === 'wireguard' || t === 'ipsec') && !sets.some((x) => x.block === t)) missing.push(t);
  if (v.technology !== 'wireguard' && v.technology !== 'ipsec') notRep.push({ what: 'services.vpn', why: `the model holds no configuration parameters for ${v.technology || 'this VPN'}: its keys, ciphers and peers are not in the document` });
  if (missing.length) e.push(['not_stated', missing]);
  return obj(e);
}

/** DHCP scopes and DNS settings of a server (custom services of their own). */
function netServices(model: Model, dev: Device, out: Array<[string, DcValue]>): void {
  const ns = dev.netServices;
  if (!ns) return;
  if (ns.dhcp) {
    const scopes = ns.dhcp.scopes.map((sc) => {
      const net = sc.network ? model.index.networks.get(sc.network) : undefined;
      return {
        key: (net && net.cidr) || sc.network || sc.range || '',
        v: obj([
          ['network', net && net.cidr ? net.cidr : undefined],
          ['range', sc.range],
          ['gateway', sc.gateway],
          ['dns', sc.dns.length ? sc.dns.slice() : undefined],
          ['ntp', sc.ntp ? sc.ntp.slice() : undefined],
          ['lease_seconds', sc.lease !== undefined ? Math.round(sc.lease / 1000) : undefined],
          ['exclude', sc.exclude.length ? sc.exclude.slice() : undefined],
          ['reservations', sc.reservations.length ? sc.reservations.slice().sort((a, b) => (a.mac < b.mac ? -1 : a.mac > b.mac ? 1 : 0)).map((r) => obj([['mac', r.mac], ['ip', r.ip]])) : undefined],
          ['domain', sc.domain],
        ]),
      };
    });
    scopes.sort((a, b) => (a.key < b.key ? -1 : a.key > b.key ? 1 : 0));
    out.push(['dhcp', obj([['scopes', scopes.map((s) => s.v)]])]);
  }
  if (ns.dns) {
    out.push([
      'dns',
      obj([
        ['listen', ns.dns.listen],
        ['forwarders', ns.dns.forwarders.length ? ns.dns.forwarders.slice() : undefined],
        ['reverse_zones', ns.dns.reverse.length ? ns.dns.reverse.slice().sort() : undefined],
        [
          'zones',
          ns.dns.zones.length
            ? ns.dns.zones
                .slice()
                .sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0))
                .map((z) => obj([['name', z.name], ['records', z.records.map((r) => obj([['name', r.name], ['type', r.type], ['value', r.value]]))]]))
            : undefined,
        ],
      ]),
    ]);
  }
}

/** The routing services of the device (`protocols`): enabled ones with their parameters and their bindings from the relations. */
function protocolsBlock(model: Model, dev: Device, notRep: DcFinding[]): DcObj | undefined {
  if (!dev.services.length) return undefined;
  const items: Array<[string, DcValue]> = [];
  for (const s of dev.services.slice().sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))) {
    const def = model.services.get(s.id);
    if (!def || !def.builtin) {
      notRep.push({ what: 'protocols.' + s.id, why: 'a protocol defined in the model itself: its parameters are free-form and not exported' });
      continue;
    }
    const e: Array<[string, DcValue | undefined]> = [];
    const v = serviceValues(s, paramsAt(def, 'device'));
    for (const x of v.entries) e.push([x[0], x[1]]);
    if (s.routerId) e.push(['router_id', s.routerId.text]);
    const b = def.sessions ? bindings(model, dev, def, notRep) : [];
    if (b.length) e.push(['interfaces', b]);
    const nb = s.id === 'bgp' ? bgpNeighbours(model, dev, def, notRep) : [];
    if (nb.length) e.push(['neighbors', nb]);
    if (s.policy) e.push(['policy', policyEntries(model, dev, s.id, s.policy, notRep)]);
    items.push([s.id, obj(e)]);
  }
  return items.length ? obj(items) : undefined;
}

/** The device's configuration as a tree, or why it cannot be made. */
export function buildDeviceConfig(model: Model, deviceId: string, opts: DeviceConfigOptions = {}): DeviceConfigResult {
  const dev = model.index.devices.get(deviceId);
  if (!dev) return { device: deviceId, config: null, blockers: [{ what: 'device', why: `"${deviceId}" is not a device of the model` }], notRepresented: [] };
  if (dev.unmanaged) return { device: deviceId, config: null, blockers: [{ what: 'device', why: `${deviceId} is an unmanaged switch: it has no configuration` }], notRepresented: [] };
  const blockers: DcFinding[] = [];
  const notRep: DcFinding[] = [];
  for (const e of (opts.errors || []).slice(0, 10)) blockers.push({ what: 'model', why: 'the model has an error on this device: ' + e });
  for (const e of (opts.unplaced || []).filter((x) => (opts.errors || []).indexOf(x) < 0).slice(0, 10)) blockers.push({ what: 'model', why: 'the model has an error whose device is not known, so this file could lack what it refused: ' + e });

  // references the document writes must resolve (a dangling one would be written as if it were configuration)
  const ifaceIds = new Set<string>(dev.interfaces.map((i) => i.id).concat(dev.logical.map((i) => i.id)));
  if (dev.routerId && !dev.routerId.address) blockers.push({ what: 'router_id', why: `"${dev.routerId.text}" does not resolve to an address` });
  for (const r of dev.routes) if (r.iface !== undefined && !ifaceIds.has(r.iface)) blockers.push({ what: `routes.${r.prefix}.interface`, why: `"${r.iface}" is no interface of the device` });
  for (const i of dev.logical) for (const m of i.members) if (!ifaceIds.has(m)) blockers.push({ what: `interfaces.${i.id}.members`, why: `"${m}" is no interface of the device` });

  const feat = (opts.features || deviceRulesetFeatures)(model, dev);
  blockers.push(...feat.blockers);
  notRep.push(...feat.notRepresented);

  const physical = dev.interfaces.slice().sort((a, b) => compareNames(a.id, b.id));
  const logical = dev.logical.filter((i) => i.type !== 'bridge' && i.derived === undefined).sort((a, b) => (a.type < b.type ? -1 : a.type > b.type ? 1 : compareNames(a.id, b.id)));
  for (const i of dev.logical) if (i.type === 'vnic' || i.type === 'veth' || i.type === 'bridge') notRep.push({ what: `interfaces.${i.id}`, why: `a ${i.type} interface belongs to virtualization, which is not part of the document` });
  const exported = logical.filter((i) => i.type !== 'vnic' && i.type !== 'veth');
  const defs = model.services;
  const settings = deviceSettingsBlock(model, dev, !!opts.origins);
  notRep.push(...settings.notRepresented);
  const interfaces = physical.map((i) => interfaceEntry(model, dev, i, true, defs, notRep)).concat(exported.map((i) => interfaceEntry(model, dev, i, false, defs, notRep)));
  // each interface's effective settings and passthrough (after its own keys)
  for (const io of interfaces) {
    const idE = io.entries.find((e) => e[0] === 'id');
    const more = idE ? settings.interfaces.get(String(idE[1])) : undefined;
    if (more) io.entries.push(...more);
  }

  const vlanSet = new Set<number>();
  for (const i of physical.concat(exported)) {
    for (const v of vlanIds(i.vlans)) vlanSet.add(v);
    if (i.vlan !== undefined) vlanSet.add(i.vlan);
    if (i.native !== undefined) vlanSet.add(i.native);
    if (i.voiceVlan !== undefined) vlanSet.add(i.voiceVlan);
  }
  // the VLAN unused ports are parked in has to exist too
  const own = settings.entries.find((e) => e[0] === 'settings');
  const l2 = own && isObj(own[1]) ? own[1].entries.find((e) => e[0] === 'l2') : undefined;
  const parking = l2 && isObj(l2[1]) ? l2[1].entries.find((e) => e[0] === 'unused_ports_vlan') : undefined;
  if (parking && typeof parking[1] === 'number') vlanSet.add(parking[1]);
  // … and so do the VLANs a port puts a client into whose sign-in fails, or who can't be asked about
  for (const id of settings.vlans) vlanSet.add(id);
  const vlans = Array.from(vlanSet).filter((v) => v >= 1 && v <= VLAN_MAX).sort((a, b) => a - b);

  const named = vlanNames(model, dev, vlans, notRep);

  const vrfNames = deviceVrfs(dev, physical.concat(exported));
  const vrfs = vrfRows(model, dev, vrfNames);
  const vnis = vniRows(model, dev, vlans, notRep);
  const mlag = mlagBlock(model, dev, notRep);

  const signals = signalPorts(model, dev, notRep);

  const routes = dev.routes.slice().sort(compareRoutes).map(routeEntry);

  // services of the registry (generic ones), then the DHCP and DNS servers
  const svc: Array<[string, DcValue]> = [];
  const apps = dev.appServices;
  if (apps) {
    for (const def of SERVICES) {
      const inst = apps.get(def.id);
      if (!inst || def.id === 'nat' || def.id === 'inspection' || def.id === 'separation') continue;
      if (def.custom) {
        notRep.push({ what: 'services.' + def.id, why: `${def.label} has its own structure, which the document does not carry yet` });
        continue;
      }
      const merged = def.id === 'ntp' && mergedNtpServers(model, deviceId) !== null;
      svc.push([def.id, genericService(merged ? { ...def, params: def.params.filter((p) => p.key !== 'upstreams') } : def, inst, notRep)]);
    }
  }
  netServices(model, dev, svc);
  const gnss = gnssConfig(dev, notRep);
  if (gnss) svc.push(['gnss', gnss]);
  if (dev.vpn) svc.push(['vpn', vpnConfig(model, dev, notRep)]);
  if (dev.wireless) notRep.push({ what: 'services.wireless', why: 'Wi-Fi networks are not part of the document yet (a passphrase is a secret and is never exported)' });
  if (dev.hypervisor) notRep.push({ what: 'services.hypervisor', why: 'virtualization is not part of the document' });
  if (dev.containerEngine) notRep.push({ what: 'services.container_engine', why: 'virtualization is not part of the document' });
  if (dev.applications && dev.applications.length) notRep.push({ what: 'services.applications', why: 'application instances are traffic of the model, not device configuration' });
  if (dev.dnsNames.length) notRep.push({ what: 'dns_names', why: 'the names of the device’s interfaces are DNS records, not part of the document' });
  if (dev.management.length && !capabilities(dev).switchFeatures) notRep.push({ what: 'management', why: 'management interfaces are not part of the document yet' });
  if (dev.portPairs.length) notRep.push({ what: 'port_pairs', why: 'inline port pairs are not part of the document yet' });

  const protocols = protocolsBlock(model, dev, notRep);
  notRep.push(...modelGaps(model, dev));
  const snoop = dev.snooping && dev.snooping.length ? dev.snooping.map((s) => obj([['vlans', s.from === s.to ? String(s.from) : `${s.from}-${s.to}`], ['enabled', s.enabled]])) : undefined;

  const list = (f: DcFinding[]): DcFinding[] => {
    const seen = new Set<string>();
    return f
      .filter((x) => (seen.has(x.what + '\n' + x.why) ? false : (seen.add(x.what + '\n' + x.why), true)))
      .sort((a, b) => (a.what < b.what ? -1 : a.what > b.what ? 1 : a.why < b.why ? -1 : a.why > b.why ? 1 : 0));
  };
  const notRepresented = list(notRep);
  const sortedBlockers = list(blockers);
  if (sortedBlockers.length) return { device: dev.id, config: null, blockers: sortedBlockers, notRepresented };

  const top: Array<[string, DcValue | undefined]> = [
    ['schema_version', DEVICE_CONFIG_VERSION],
    ['id', dev.id],
    ['hostname', dev.hostname],
    ['type', dev.type],
    ['mode', dev.mode],
    ['router_id', dev.routerId ? dev.routerId.text : undefined],
    ['vrfs', vrfNames.length ? vrfNames : undefined],
    ['vrf_settings', vrfs.length ? vrfs : undefined],
    ['vlans', vlans.length ? vlanItems(vlans) : undefined],
    ['vlan_names', named.length ? named : undefined],
    ['vnis', vnis.length ? vnis : undefined],
    ['interfaces', interfaces.length ? interfaces : undefined],
    ['signal_ports', signals.length ? signals : undefined],
    ['mlag', mlag],
    ['routes', routes.length ? routes : undefined],
    ['igmp_mld_snooping', snoop],
    ['dns_servers', dev.dnsServers && dev.dnsServers.length ? dev.dnsServers.slice() : undefined],
    ['protocols', protocols],
    ['services', svc.length ? obj(svc) : undefined],
  ];
  for (const e of settings.entries) if (e[0] !== 'not_stated') top.push(e);
  for (const e of feat.entries) top.push(e);
  for (const e of settings.entries) if (e[0] === 'not_stated') top.push(e);
  top.push(['not_represented', notRepresented.length ? notRepresented.map((f) => obj([['what', f.what], ['why', f.why]])) : undefined]);
  return { device: dev.id, config: obj(top), blockers: [], notRepresented };
}

/**
 * The export of one device of a loaded model: what validation refused about the device blocks it. The one way to
 * decide "blocked", for the app's export and for the comparison of two models.
 */
export function exportDevice(model: Model, issues: ReadonlyArray<{ severity: string; path: string; message: string }>, id: string): DeviceConfigResult {
  const dev = model.index.devices.get(id);
  // (a relation's id may contain dots too: an error of "s1.x" is not one of "s1")
  const ids = Array.from(model.index.relations.keys());
  const scopes = dev ? deviceErrorScopes(model, dev) : [];
  const other = ids.filter((r) => scopes.indexOf('relations.' + r) < 0).map((r) => 'relations.' + r);
  const under = (p: string, s: string): boolean => p === s || p.indexOf(s + '.') === 0;
  const mine = issues.filter((x) => {
    const best = scopes.filter((s) => s.indexOf('relations.') === 0 && under(x.path, s)).reduce((n, s) => Math.max(n, s.length), 0);
    return !best || !other.some((s) => s.length > best && under(x.path, s));
  });
  const errors = deviceErrors(mine, model.devices.map((d) => d.id), id, scopes);
  return buildDeviceConfig(model, id, { errors, unplaced: unplacedErrors(model, issues) });
}

/**
 * The errors that nobody can place at one device: what they refused is not in the model, so whose configuration it was
 * part of is not known. A key misspelt on a device ("devices[0].polcy"), an entry without a usable id, a whole section,
 * a relation or cable that was refused, an endpoint that names nothing. They block every device: the file would
 * otherwise lack a policy or a session without a word.
 */
export function unplacedErrors(model: Model, issues: ReadonlyArray<{ severity: string; path: string; message: string }>): string[] {
  const known = (path: string, section: string, ids: Iterable<string>): boolean => {
    for (const id of ids) if (path === section + id || path.indexOf(section + id + '.') === 0) return true;
    return false;
  };
  const unplaced = (p: string): boolean => {
    // a whole section, or a key of the model itself that is not known ("relationsq")
    if (!/[.[]/.test(p)) return true;
    if (/^(devices|links|networks|relations|protocols|config_profiles|port_profiles|roles)\[/.test(p)) return true;
    if (p.indexOf('relations.') === 0) return /\.endpoints(\[|$)/.test(p) || !known(p, 'relations.', model.index.relations.keys());
    if (p.indexOf('links.') === 0) return !known(p, 'links.', model.index.links.keys());
    // a refused VLAN or prefix is gone: which VLAN name, DHCP scope or NAT row wanted it is not known
    return p.indexOf('networks.') === 0 && /\.(vlan|cidr|vni|route_target)$/.test(p);
  };
  return issues.filter((x) => x.severity === 'error' && unplaced(x.path)).map((x) => `${x.path}: ${x.message}`);
}

/** A tree value as plain JavaScript (for tests and diffs): mappings become objects in entry order. */
export function dcPlain(v: DcValue): unknown {
  if (isObj(v)) return Object.fromEntries(v.entries.map(([k, x]) => [k, dcPlain(x)]));
  if (Array.isArray(v)) return v.map(dcPlain);
  return v;
}

/**
 * The paths outside `devices.<id>` whose errors are about a device too: the device and port profiles it uses, the
 * roles of its users and the relations of the protocols it enables. An error there (a secret written as text in a profile's user or passthrough, which validation
 * does not keep) would otherwise leave the export to go on without it.
 */
export function deviceErrorScopes(model: Model, dev: Device): string[] {
  const out = new Set<string>();
  for (const p of dev.profiles || []) out.add('config_profiles.' + p);
  for (const i of [...dev.interfaces, ...dev.logical]) for (const p of i.profiles || []) out.add('port_profiles.' + p);
  for (const pid of dev.profiles || []) {
    const p = model.configProfiles.find((x) => x.id === pid);
    for (const u of (p && p.users) || []) out.add('roles.' + u.role);
  }
  for (const u of dev.users || []) out.add('roles.' + u.role);
  // the relations its protocols are written from: a value refused there (a key written as text) is not kept, and the
  // session would be exported as if it had none
  for (const s of dev.services) for (const r of relationsOf(model, dev.id, s.id)) out.add('relations.' + r.id);
  // an aggregate's LACP comes from a relation too, and a port's speed and duplex from its cable's end
  for (const p of ['lacp', 'mlag', 'evpn']) for (const r of relationsOf(model, dev.id, p)) out.add('relations.' + r.id);
  for (const l of model.links) if (l.a.device === dev.id || l.b.device === dev.id) out.add('links.' + l.id);
  return Array.from(out).sort();
}

/**
 * The messages of the errors that are about one device: an issue's path starts with `devices.<id>` (a device id may
 * contain dots, so the longest device id that fits the path owns it), or with one of `scopes`
 * (`deviceErrorScopes`: the profiles, roles and relations it uses).
 */
export function deviceErrors(issues: ReadonlyArray<{ severity: string; path: string; message: string }>, deviceIds: readonly string[], id: string, scopes: readonly string[] = []): string[] {
  const owner = (path: string): string | null => {
    let best: string | null = null;
    for (const d of deviceIds) {
      const p = 'devices.' + d;
      if ((path === p || path.indexOf(p + '.') === 0 || path.indexOf(p + '[') === 0) && (best === null || d.length > best.length)) best = d;
    }
    return best;
  };
  const scoped = (path: string): boolean => scopes.some((p) => path === p || path.indexOf(p + '.') === 0 || path.indexOf(p + '[') === 0);
  return issues.filter((x) => x.severity === 'error' && (owner(x.path) === id || scoped(x.path))).map((x) => `${x.path}: ${x.message}`);
}
