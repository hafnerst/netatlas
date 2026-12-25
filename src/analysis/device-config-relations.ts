/**
 * What a device's configuration takes from the relations and simulation blocks of the model (device-config.ts writes
 * it): the BGP neighbours, the route policy, an aggregate's LACP, a first-hop group's preemption, a port's spanning
 * tree cost and priority, the VLANs' names. And `modelGaps`: what the model holds about the device and the document
 * leaves out, so that `not_represented` is complete. Only what the model says is written: a value that two objects
 * state differently is left out and reported, never picked by the order of the file. No gap's text holds a value.
 */
import { bfdOn, evpnOn, evpnWritten } from './device-config-fabric';
import { mlagAttrProblem } from './mlag';
import { relParam, bgpNeighbour, bgpPeerWritten } from './routing';
import { deviceNetworks } from '../model/derive';
import { compareNames } from '../model/order';
import { protocolBase } from '../model/protocols';
import { RouteFilterRule, RoutingPolicy } from '../model/routing-policy';
import { isSecretRef, literalSecretIn } from '../model/secret-ref';
import { ParamDef, ServiceDef, hasService, paramProblem, paramsAt } from '../model/services';
import { textProblems } from '../model/settings-catalog';
import { Device, Interface, Model, Relation, deviceInterfaces, ifaceKey, relationDevices } from '../model/types';
import type { DcFinding, DcObj, DcValue } from './device-config';

type Entries = Array<[string, DcValue]>;

/** the attributes of an MLAG relation that the document reads (analysis/mlag.ts) */
const MLAG_KEYS: readonly string[] = ['domain-id', 'reload-delay', 'peer-address'];
const FHRP: readonly string[] = ['vrrp', 'hsrp', 'glbp', 'carp'];
const cmp = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);
const baseOf = (model: Model, r: Relation): string => protocolBase(model.protocols, r.protocol);
const at = (r: Relation, dev: string, iface?: string): boolean => r.endpoints.some((e) => e.device === dev && e.iface === iface);
const isInt = (v: string): boolean => /^-?[0-9]+$/.test(v);

/** The relations of a protocol that touch the device, by id (never in file order). */
export function relationsOf(model: Model, dev: string, base: string): Relation[] {
  return model.relations.filter((r) => baseOf(model, r) === base && relationDevices(r).indexOf(dev) >= 0).sort((a, b) => cmp(a.id, b.id));
}

/** The longest free text the document takes from a label or a description. */
const TEXT_MAX = 4000;

/**
 * Why a free text of the model (a label, a description) is not written, or ''. A generator puts it into one line of a
 * configuration: a line break would become a command of its own, a direction character would show another text than the
 * one written. And a secret written as text never leaves the model. The reason never holds the text.
 */
export function unsafeText(t: string): string {
  const p = textProblems(t, TEXT_MAX).find((x) => x.severity === 'error');
  if (p) return `it ${p.message}: it could end a line of the configuration or hide what it says`;
  return literalSecretIn(t, 'prose').length ? 'it looks like it holds a secret written as text; it is never exported' : '';
}

/** A relation's parameter for one device as a tree value: whole numbers as numbers; undefined when it is not written or no valid value (a secret written as text is none). */
export function endpointValue(r: Relation, p: ParamDef, dev: string): string | number | boolean | undefined {
  const v = relParam(r, p.key, dev);
  if (v === undefined || paramProblem(p, v) || (p.type === 'secret' && !isSecretRef(v)) || textProblems(v, TEXT_MAX).some((x) => x.severity === 'error') || (p.type === 'text' && literalSecretIn(v, 'prose').length)) return undefined;
  if (p.flag) return v === 'true';
  return (p.type === 'int' || p.type === 'area') && isInt(v) ? Number(v) : v;
}

// ------------------------------------------------------------------ BGP

/** The device's BGP neighbours, one per session and address family the relations describe, by VRF and address. */
export function bgpNeighbours(model: Model, dev: Device, def: ServiceDef, notRep: DcFinding[]): DcValue[] {
  const params = paramsAt(def, 'endpoint').filter((p) => p.key !== 'peer-as' && p.key !== 'peer-address');
  const found = new Map<string, Array<Map<string, DcValue>>>();
  for (const r of relationsOf(model, dev.id, 'bgp')) {
    const what = `protocols.bgp.neighbors.${r.id}`;
    const ifaces = Array.from(new Set(r.endpoints.filter((e) => e.device === dev.id).map((e) => e.iface)));
    for (const to of relationDevices(r).filter((d) => d !== dev.id).sort(cmp)) {
      const n = bgpNeighbour(model, r, dev.id, to);
      if (typeof n === 'string') {
        notRep.push({ what, why: `the neighbour has no address to write: ${n}` });
        continue;
      }
      const e = new Map<string, DcValue>([['address', n.address]]);
      if (n.remoteAs !== undefined) e.set('remote_as', n.remoteAs);
      else notRep.push({ what: what + '.remote_as', why: 'neither peer-as nor the neighbour’s own AS number is written' });
      if (ifaces.length === 1 && ifaces[0] !== undefined) e.set('source_interface', ifaces[0]);
      else if (!n.direct) notRep.push({ what: what + '.source_interface', why: 'the neighbour is on no shared network and the relation names no interface of the device: the session’s source is not stated' });
      if (n.vrf) e.set('vrf', n.vrf);
      for (const p of params) {
        const v = endpointValue(r, p, dev.id);
        if (v !== undefined) e.set(p.key, v);
      }
      if (evpnOn(model, r, dev.id)) e.set('address_families', 'evpn');
      if (bfdOn(model, r, dev.id)) e.set('bfd', true);
      if (n.others.length) notRep.push({ what: what + '.address', why: `the relation could also mean ${n.others.join(', ')}; ${n.address} is the one the path trace uses` });
      const key = n.vrf + '\0' + n.address;
      found.set(key, (found.get(key) || []).concat([e]));
    }
  }
  const order = ['address', 'remote_as', 'source_interface', 'vrf', 'address_families'].concat(params.map((p) => p.key), 'bfd');
  return Array.from(found.keys())
    .sort((a, b) => compareNames(a, b))
    .map((k) => {
      const all = found.get(k) as Array<Map<string, DcValue>>;
      const entries: Entries = [];
      for (const name of order) {
        const vals = Array.from(new Set(all.map((e) => e.get(name)).filter((v) => v !== undefined)));
        if (vals.length > 1) notRep.push({ what: `protocols.bgp.neighbors.${String(all[0].get('address'))}.${name}`, why: 'two relations to this neighbour write different values; neither is exported' });
        else if (vals.length) entries.push([name, name === 'address_families' ? [vals[0] as DcValue] : (vals[0] as DcValue)]);
      }
      return { entries };
    });
}

/** The addresses the device's neighbours of a protocol have, for a filter rule that names one by its device id. */
function peerAddresses(model: Model, dev: Device, base: string, peer: string): string[] {
  const out = new Set<string>();
  for (const r of relationsOf(model, dev.id, base)) {
    if (relationDevices(r).indexOf(peer) < 0) continue;
    const n = bgpNeighbour(model, r, dev.id, peer);
    if (typeof n !== 'string' && (n.direct || base === 'bgp')) out.add(n.address);
  }
  return Array.from(out).sort(compareNames);
}

/** A routing protocol's policy as written; the rules of a filter in their order. */
export function policyEntries(model: Model, dev: Device, id: string, p: RoutingPolicy, notRep: DcFinding[]): DcObj {
  const rules = (list: RouteFilterRule[], dir: string): DcValue[] =>
    list.map((r, k) => {
      const e: Entries = [['action', r.action]];
      if (r.prefix !== undefined) e.push(['prefix', r.prefix]);
      if (r.ge !== undefined) e.push(['ge', r.ge]);
      if (r.le !== undefined) e.push(['le', r.le]);
      if (r.peer !== undefined) {
        e.push(['peer', r.peer]);
        const a = peerAddresses(model, dev, id, r.peer);
        if (a.length) e.push(['peer_addresses', a]);
        else notRep.push({ what: `protocols.${id}.policy.${dir}.${k + 1}.peer`, why: 'no address of that neighbour is known: the rule has only its name' });
      }
      if (r.localPref !== undefined) e.push(['local_pref', r.localPref]);
      if (r.prepend !== undefined) e.push(['prepend', r.prepend]);
      return { entries: e };
    });
  const e: Entries = [];
  // (an empty `advertise` is a statement: it originates nothing)
  if (p.advertise) e.push(['advertise', p.advertise.slice()]);
  if (p.defaultRoute) e.push(['default_route', p.defaultRoute]);
  if (p.redistribute.length) e.push(['redistribute', p.redistribute.slice()]);
  if (p.import.length) e.push(['import', rules(p.import, 'import')]);
  if (p.export.length) e.push(['export', rules(p.export, 'export')]);
  return { entries: e };
}

// ------------------------------------------------------------------ interfaces

/** Does a relation bundle this aggregate: it names it or one of its members, or only the device and what a member is cabled to? */
function bundles(model: Model, r: Relation, agg: Interface): boolean {
  if (at(r, agg.device, agg.id) || agg.members.some((m) => at(r, agg.device, m))) return true;
  if (!at(r, agg.device)) return false;
  const far = new Set<string>();
  for (const m of agg.members) {
    const l = model.index.links.get(model.index.ifaceLink.get(ifaceKey(agg.device, m)) || '');
    if (l) far.add(l.a.device === agg.device && l.a.iface === m ? l.b.device : l.a.device);
  }
  return relationDevices(r).some((d) => far.has(d));
}

/** What an aggregate's LACP can state: the key (a relation's attribute, and `lacp-<key>` of the simulation block) and its values. */
const LACP_KEYS: ReadonlyArray<readonly [string, readonly string[]]> = [['mode', ['active', 'passive']], ['rate', ['slow', 'fast']]];
const lacpValue = (r: Relation, key: string, values: readonly string[], dev: string): string | undefined => {
  const v = (relParam(r, key, dev) || '').trim().toLowerCase();
  return values.indexOf(v) >= 0 ? v : undefined;
};

/**
 * An aggregate's LACP: its mode and rate as its simulation block or its relation writes them; empty when a relation only
 * says that it is LACP; undefined when nothing does (reported).
 */
export function lacpEntry(model: Model, i: Interface, notRep: DcFinding[]): DcObj | undefined {
  if (i.type !== 'virtual' || !i.members.length) return undefined;
  if (i.lacpStatic) return { entries: [['mode', 'static']] };
  const e: Entries = [];
  const rels = relationsOf(model, i.device, 'lacp').filter((r) => bundles(model, r, i));
  let stated = rels.length > 0;
  for (const [key, values] of LACP_KEYS) {
    const own = i.simulation && i.simulation.get('lacp-' + key);
    const all = new Set(rels.map((r) => lacpValue(r, key, values, i.device)).concat([own === undefined ? undefined : String(own)]).filter((v): v is string => v !== undefined));
    if (all.size) stated = true;
    if (all.size === 1) e.push([key, Array.from(all)[0]]);
    else if (all.size) notRep.push({ what: `interfaces.${i.id}.lacp.${key}`, why: 'its simulation block and its LACP relations state different values; none is exported' });
  }
  if (stated) return { entries: e };
  notRep.push({ what: `interfaces.${i.id}.lacp`, why: 'no LACP relation and no LACP mode or rate: whether the aggregate uses LACP or is static is not stated' });
  return undefined;
}

/** A port's spanning tree cost and priority as written (a cost of 0 means "by speed": nothing to configure). */
export function stpEntry(i: Interface): DcObj | undefined {
  const e: Entries = [];
  const cost = i.simulation && i.simulation.get('stp-cost');
  const prio = i.simulation && i.simulation.get('stp-port-priority');
  if (cost !== undefined && cost !== 0) e.push(['cost', cost]);
  if (prio !== undefined) e.push(['port_priority', prio]);
  return e.length ? { entries: e } : undefined;
}

/** A first-hop group's `preempt`: from the relation that names the interface, else the one that names the device (as sim/proto-other.ts). */
export function fhrpPreempt(model: Model, i: Interface, base: string, notRep: DcFinding[]): boolean | undefined {
  if (FHRP.indexOf(base) < 0) return undefined;
  const all = relationsOf(model, i.device, base);
  const own = all.filter((r) => at(r, i.device, i.id));
  const vals = Array.from(new Set((own.length ? own : all.filter((r) => at(r, i.device))).map((r) => relParam(r, 'preempt', i.device)).filter((v): v is string => v !== undefined)));
  if (!vals.length) return undefined;
  if (vals.length === 1 && (vals[0] === 'true' || vals[0] === 'false')) return vals[0] === 'true';
  notRep.push({ what: `interfaces.${i.id}.protocols.${base}.preempt`, why: vals.length > 1 ? 'two relations write different values; neither is exported' : 'it is neither true nor false' });
  return undefined;
}

/** The names of VLANs: the label of the network with that VLAN; with several, of those the device has an address in. */
export function vlanNames(model: Model, dev: Device, vlans: readonly number[], notRep: DcFinding[]): DcValue[] {
  const mine = new Set(deviceNetworks(model, dev.id));
  const out: DcValue[] = [];
  for (const v of vlans) {
    const nets = model.networks.filter((n) => n.vlan === v);
    const labels = (list: typeof nets): string[] => Array.from(new Set(list.map((n) => n.label || n.id)));
    let names = labels(nets);
    if (names.length > 1) {
      const own = labels(nets.filter((n) => mine.has(n.id)));
      if (own.length) names = own;
    }
    const bad = names.length === 1 ? unsafeText(names[0]) : '';
    if (bad) notRep.push({ what: `vlan_names.${v}`, why: `the label of its network is left out: ${bad}` });
    else if (names.length === 1) out.push({ entries: [['id', v], ['name', names[0]]] });
    else if (names.length) notRep.push({ what: `vlan_names.${v}`, why: 'several networks with this VLAN have different labels: none is taken as its name' });
  }
  return out;
}

// ------------------------------------------------------------------ what is left out

/** Attribute names for a message: a few, and none that looks like it holds a secret. */
function namesText(keys: string[]): string {
  const ok = Array.from(new Set(keys)).filter((k) => k.length <= 60 && !textProblems(k, 60).length && !literalSecretIn(k, 'config').length).sort();
  return ok.length ? ` (${ok.slice(0, 6).join(', ')}${ok.length > 6 ? ` and ${ok.length - 6} more` : ''})` : '';
}

/** What the model holds about the device that the document has no place for. */
export function modelGaps(model: Model, dev: Device): DcFinding[] {
  const out: DcFinding[] = [];
  const attrs = (what: string, list: ReadonlyArray<[string, string]>): void => {
    if (list.length) out.push({ what, why: `free-form attributes${namesText(list.map((x) => x[0]))}: text of the model, not configuration` });
  };
  const sim = (what: string, count: number): void => {
    if (count) out.push({ what, why: `${count} simulation attribute${count === 1 ? '' : 's'}: values of the simulation, not configuration` });
  };
  if (dev.description) out.push({ what: 'description', why: 'the device’s description is text of the model, not configuration' });
  attrs('attrs', dev.attrs);
  sim('simulation', dev.simulation ? dev.simulation.size : 0);
  for (const i of deviceInterfaces(dev)) {
    if (i.derived !== undefined) continue;
    const p = `interfaces.${i.id}`;
    attrs(p + '.attrs', i.attrs);
    const lag = i.type === 'virtual' && i.members.length > 0;
    const written = (k: string): boolean => k === 'stp-cost' || k === 'stp-port-priority' || (lag && (k === 'lacp-mode' || k === 'lacp-rate'));
    sim(p + '.simulation', i.simulation ? Array.from(i.simulation.keys()).filter((k) => !written(k)).length : 0);
    if (i.mac) out.push({ what: p + '.mac', why: 'a MAC address belongs to the hardware, not to the configuration' });
    if (i.multicast) out.push({ what: p + '.multicast', why: 'the groups joined and the streams sent are traffic of the model' });
  }
  for (const o of dev.opaquePorts) out.push({ what: `interfaces.${o.id}`, why: 'a port without a network stack has no configuration here' });
  for (const r of dev.routes) {
    attrs(`routes.${r.prefix}.attrs`, r.attrs);
    if (r.description) out.push({ what: `routes.${r.prefix}.description`, why: 'a route’s description is not exported (its name is)' });
  }
  const ns = dev.netServices;
  if (ns && ns.dhcp) sim('services.dhcp.simulation', ns.dhcp.scopes.reduce((n, s) => n + (s.simulation ? s.simulation.size : 0), 0));
  if (ns && ns.dns) sim('services.dns.simulation', ns.dns.zones.reduce((n, z) => n + (z.simulation ? z.simulation.size : 0), 0));

  const aggs = dev.logical.filter((i) => i.type === 'virtual' && i.members.length > 0);
  for (const r of model.relations) {
    const devs = relationDevices(r);
    if (devs.indexOf(dev.id) < 0) continue;
    const base = baseOf(model, r);
    const what = `relations.${r.id}`;
    const def = model.services.get(base);
    const session = !!def && def.sessions && def.builtin;
    if (session && !hasService(model, dev.id, base)) {
      out.push({ what, why: `a relation of ${def.label}, which the device does not enable: nothing of it is written` });
      continue;
    }
    // (an EVPN relation says that the BGP session between its ends carries it: written there)
    if (base === 'evpn' && evpnWritten(model, r, dev.id)) {
      sim(what + '.simulation', r.simulation ? r.simulation.size : 0);
      attrs(what + '.attrs', r.attrs);
      continue;
    }
    if (!session && base !== 'mlag' && !(base === 'lacp' && aggs.some((a) => bundles(model, r, a)))) {
      out.push({ what, why: 'a relation of this protocol is not written: the document has only what the device’s own interfaces, services and settings state' });
      continue;
    }
    sim(what + '.simulation', r.simulation ? r.simulation.size : 0);
    const params = def ? paramsAt(def, 'endpoint') : [];
    const seen = new Set<string>();
    for (const [k] of r.attrs) {
      // `key.<device>`: the value of one end; the other end's is not this device's
      const end = devs.find((d) => k.length > d.length + 1 && k.slice(-d.length - 1) === '.' + d);
      if (end !== undefined && end !== dev.id) continue;
      const key = end === undefined ? k : k.slice(0, -end.length - 1);
      const lacp = base === 'lacp' ? LACP_KEYS.find((x) => x[0] === key) : undefined;
      if (base === 'mlag' && MLAG_KEYS.indexOf(key) >= 0 && !mlagAttrProblem(key, relParam(r, key, dev.id) || '')) continue;
      if (seen.has(key) || (key === 'preempt' && FHRP.indexOf(base) >= 0) || (lacp && lacpValue(r, key, lacp[1], dev.id) !== undefined)) continue;
      seen.add(key);
      const p = params.find((x) => x.key === key);
      if (base === 'bgp' && key === 'peer-address') {
        if (!devs.some((to) => to !== dev.id && bgpPeerWritten(model, r, dev.id, to)) && relParam(r, key, dev.id) !== undefined) out.push({ what: `${what}.${key}`, why: 'it is no address of the neighbour there: the address is derived' });
        continue;
      }
      if (!p) out.push({ what: literalSecretIn(k, 'config').length || key.length > 60 ? what + '.attrs' : `${what}.${key}`, why: 'an attribute the protocol has no parameter for: it is free-form and not written' });
      else if (endpointValue(r, p, dev.id) === undefined && relParam(r, key, dev.id) !== undefined) out.push({ what: `${what}.${key}`, why: p.type === 'secret' ? 'it is no secret reference: a secret is never written' : 'it is no valid value of this parameter' });
    }
  }
  return out;
}
