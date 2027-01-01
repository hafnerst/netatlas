/**
 * Failure impact: what goes down when cables, ports, devices or relations
 * fail, propagated through the model, and the single points of failure.
 * A model-based approximation, like the path tracer:
 *
 *   * a failed device fails its interfaces and the cables at it; a failed
 *     port (or any interface) fails its cable; a cable that fails takes its
 *     ports down (no carrier);
 *   * an aggregate (a virtual interface with member ports) stays up while
 *     enough members are up: its `min_links`, else one. With members down it
 *     is degraded; a VLAN interface goes down when every port carrying its
 *     VLAN is down; a tunnel interface when its source interface or its
 *     tunnel relation is down;
 *   * a relation fails when what it runs `over` fails (recursively: OSPF over
 *     GRE over IPsec over cables), or when its endpoints fail. A LAG or MLAG
 *     relation (LACP, MLAG) runs over its cables side by side: it is degraded
 *     while enough of them are up. A redundancy group (VRRP, HSRP …) with a
 *     member left is degraded (it fails over), not down; a relation of more
 *     than two devices is degraded while two of them are left;
 *   * a network loses the members whose interfaces are down: degraded, or
 *     down when none is left;
 *   * a static route is decided as its router knows it (analysis/static-route.ts):
 *     it is withdrawn when its own interface goes down (the exit interface, or
 *     the one of the connected network its next hop resolves on), and a route
 *     that is used now and was not before (a floating route) takes over; while
 *     that interface stays up the route stays in use even when the next hop
 *     behind it failed (behind a switch): the traffic is lost, nothing takes
 *     over (the result lists such routes as blackholed);
 *   * virtualization: a failed host takes its guests down (a container in a
 *     VM with the VM), unless a VM's host is in an HA cluster with a member
 *     left: then the VM restarts on the first of them (by id) and is
 *     degraded, a VM with a passthrough port excepted (it is bound to its
 *     host's port). A vNIC goes down when every uplink of its virtual switch
 *     is down (degraded while it has failed over to another), or with its
 *     passthrough port; a macvlan / ipvlan container with its parent;
 *   * power: a device whose power lines are modelled goes down when none of
 *     them leads to a supply that is on any more (analysis/reference.ts
 *     `powerlessUnder`, the rule the simulation asks too); one with a second
 *     supply left, or without a power line in the model, stays up;
 *   * the routing context (analysis/routing.ts RoutingCtx) of the result
 *     lets the routing tables and the path tracer see the failure.
 *
 * Deterministic: the result depends on the set of failed objects and the
 * model, never on the order of either.
 */
import type { DepKind } from './dependencies';
import { configuredWay, pairWay } from './pair-way';
import { lacpHeld, lacpNeverForms } from './lacp';
import { lookupProtocol, protocolBase } from '../model/protocols';
import { Interface, Model, Relation, Route, deviceInterfaces, ifaceKey, relationDevices, Device, FailureDomain } from '../model/types';
import { networkMembers, subinterfaceParent } from '../model/derive';
import { clusterMembers, hostOf, isGuest, portGroupAttachments, portGroupOf, uplinkPorts, vethNetwork, vnicHost, vnicPortGroup, vswitchRef, isVm } from '../model/virtual';
import { prefixText } from './ipmath';
import { RoutingCtx, connectedOf, resolveEntry, routeRef, routeText, staticEntry } from './routing';
import { powerlessUnder } from './reference';
import { wireLosses } from './wire-loss';
import { StaticRouteVerdict, blackholedRoutes, selectedFor } from './static-route';
import { portsOf, tunnelRelation } from './trace';
import { capabilities } from '../model/capabilities';

export type FailState = 'down' | 'degraded' | 'up';

/** What a route does under the failure: fails, takes over (a floating route now used), or stays as it was. */
export type RouteState = 'down' | 'takeover' | 'up';

/** Objects that can be failed: a device, a cable, an interface (port), a relation, an interconnect (an antenna's or a timing cable, a power line). */
export function failableRef(model: Model, ref: string): boolean {
  const i = ref.indexOf(':');
  const kind = ref.slice(0, i);
  const id = ref.slice(i + 1);
  if (kind === 'device') return model.index.devices.has(id);
  if (kind === 'link') return model.index.links.has(id);
  if (kind === 'relation') return model.index.relations.has(id);
  if (kind === 'iface') return model.index.interfaces.has(id);
  if (kind === 'interconnect') return model.index.interconnects.has(id);
  return false;
}

export interface FailureResult {
  /** the failed objects (refs that exist), sorted */
  failed: string[];
  devices: Map<string, FailState>;
  /** of the devices that are down: those that lost their power, not failed themselves (why) */
  powerless: Map<string, string>;
  /** key "device:iface" */
  ifaces: Map<string, FailState>;
  links: Map<string, FailState>;
  relations: Map<string, FailState>;
  networks: Map<string, FailState>;
  /** static routes by ref ("route:<device>:<index>") */
  routes: Map<string, RouteState>;
  /** why an object is down or degraded (by ref) */
  why: Map<string, string>;
  /** what the routing tables and the path tracer see */
  ctx: RoutingCtx;
}

const cmp = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);

/** Is a relation a bundle of parallel cables (LACP, MLAG): up while enough of them are? */
function isBundle(model: Model, r: Relation): boolean {
  const base = protocolBase(model.protocols, r.protocol);
  return base === 'lacp' || base === 'mlag';
}

/** The static routes already blackholed in the configured model (per model: the baseline every failure compares with). */
const baseBlackholed = new WeakMap<Model, Set<string>>();
function baselineBlackholed(model: Model): Set<string> {
  let s = baseBlackholed.get(model);
  if (!s) baseBlackholed.set(model, (s = new Set(blackholedRoutes(model, {}).map((v) => v.ref))));
  return s;
}

const blackholedCache = new WeakMap<FailureResult, StaticRouteVerdict[]>();

/**
 * The static routes in use whose next hop is silent under the failure while their interface is up, and was not
 * before: installed, so the traffic to their prefix is lost and no floating route takes over (static-route.ts).
 * Computed on demand (the single points of failure don't need it), once per result.
 */
export function blackholedUnder(model: Model, res: FailureResult): StaticRouteVerdict[] {
  let out = blackholedCache.get(res);
  if (!out) {
    const before = baselineBlackholed(model);
    out = res.failed.length ? blackholedRoutes(model, res.ctx).filter((v) => !before.has(v.ref)) : [];
    blackholedCache.set(res, out);
  }
  return out;
}

/** Propagate the failure of `refs` (see the module comment). */
export function simulate(model: Model, refs: string[]): FailureResult {
  const failed = Array.from(new Set(refs.filter((r) => failableRef(model, r)))).sort(cmp);
  const fDev = new Set<string>();
  const fIf = new Set<string>();
  const fLink = new Set<string>();
  const fRel = new Set<string>();
  const fIc = new Set<string>();
  for (const r of failed) {
    const id = r.slice(r.indexOf(':') + 1);
    if (r.indexOf('device:') === 0) fDev.add(id);
    else if (r.indexOf('link:') === 0) fLink.add(id);
    else if (r.indexOf('relation:') === 0) fRel.add(id);
    else if (r.indexOf('interconnect:') === 0) fIc.add(id);
    else fIf.add(id);
  }
  const why = new Map<string, string>();
  // guests: down with their host, or restarted by its HA cluster (see the module comment)
  const userFailed = new Set(fDev);
  // (the power first: a host without power takes its guests down)
  const powerless = powerlessUnder(model, { devices: new Set(fDev), interconnects: fIc, links: fLink, ports: fIf });
  powerless.forEach((_, id) => fDev.add(id));
  const guests = guestFates(model, fDev);
  guests.down.forEach((_, id) => fDev.add(id));
  const downWhy = (id: string): string => (userFailed.has(id) ? `${id} failed` : powerless.has(id) ? `${id} has ${powerless.get(id)}` : (guests.down.get(id) as string));
  // cables: failed, or a device or port at an end failed
  const links = new Map<string, FailState>();
  for (const l of model.links) {
    let st: FailState = 'up';
    if (fLink.has(l.id)) {
      st = 'down';
      why.set('link:' + l.id, 'failed');
    } else {
      for (const e of [l.a, l.b]) {
        if (st === 'down') break;
        if (fDev.has(e.device)) {
          st = 'down';
          why.set('link:' + l.id, powerless.has(e.device) ? downWhy(e.device) : `${e.device} failed`);
        } else if (e.iface !== undefined && fIf.has(ifaceKey(e.device, e.iface))) {
          st = 'down';
          why.set('link:' + l.id, `${e.device}:${e.iface} failed`);
        }
      }
    }
    links.set(l.id, st);
  }
  // interfaces and relations: a fixpoint (things only ever go down or degrade)
  const ifaces = new Map<string, FailState>();
  const relations = new Map<string, FailState>();
  const allIfaces: Interface[] = [];
  for (const d of model.devices) for (const i of deviceInterfaces(d)) allIfaces.push(i);
  for (const i of allIfaces) ifaces.set(ifaceKey(i.device, i.id), 'up');
  for (const r of model.relations) relations.set(r.id, 'up');
  const networks = new Map<string, FailState>();
  for (const n of model.networks) networks.set(n.id, 'up');
  const set = <K>(m: Map<K, FailState>, k: K, st: FailState, ref: string, reason: string): boolean => {
    const cur = m.get(k) || 'up';
    const rank = (s: FailState): number => (s === 'down' ? 2 : s === 'degraded' ? 1 : 0);
    if (rank(st) <= rank(cur)) return false;
    m.set(k, st);
    why.set(ref, reason);
    return true;
  };
  const ifState = (device: string, iface: string): FailState => ifaces.get(ifaceKey(device, iface)) || 'up';
  for (let round = 0; round < 50; round++) {
    let changed = false;
    for (const i of allIfaces) {
      const key = ifaceKey(i.device, i.id);
      const ref = 'iface:' + key;
      if (fDev.has(i.device)) {
        changed = set(ifaces, key, 'down', ref, downWhy(i.device)) || changed;
        continue;
      }
      if (fIf.has(key)) {
        changed = set(ifaces, key, 'down', ref, 'failed') || changed;
        continue;
      }
      const vs = virtualState(model, i, ifState, guests.moved);
      if (vs) {
        changed = set(ifaces, key, vs.st, ref, vs.why) || changed;
        continue;
      }
      if (i.type === 'physical') {
        const lid = model.index.ifaceLink.get(key);
        if (lid && links.get(lid) === 'down') changed = set(ifaces, key, 'down', ref, `its cable ${lid} is down`) || changed;
      } else if (i.type === 'virtual' && i.members.length) {
        const never = lacpNeverForms(model, i);
        if (never) {
          changed = set(ifaces, key, 'down', ref, `${never}: the aggregate never forms`) || changed;
          continue;
        }
        const up = i.members.filter((m) => ifState(i.device, m) !== 'down' && !lacpHeld(model).has(ifaceKey(i.device, m))).length;
        const min = i.minLinks !== undefined ? i.minLinks : 1;
        if (up < min) changed = set(ifaces, key, 'down', ref, `${up} of ${i.members.length} member ports up, ${min} needed${i.minLinks !== undefined ? ' (min_links)' : ''}`) || changed;
        else if (up < i.members.length) changed = set(ifaces, key, 'degraded', ref, `${up} of ${i.members.length} member ports up`) || changed;
      } else if (i.type === 'virtual') {
        const ports = portsOf(model, i.device, i.id).filter((p) => p !== i.id);
        if (ports.length && ports.every((p) => ifState(i.device, p) === 'down')) changed = set(ifaces, key, 'down', ref, `every port carrying it is down (${ports.join(', ')})`) || changed;
      } else if (i.type === 'tunnel') {
        if (i.source && i.source.iface !== undefined && ifState(i.device, i.source.iface) === 'down') changed = set(ifaces, key, 'down', ref, `its source ${i.source.iface} is down`) || changed;
        const tr = tunnelRelation(model, i.device, i.id);
        if (tr && relations.get(tr.id) === 'down') changed = set(ifaces, key, 'down', ref, `its tunnel ${tr.id} is down`) || changed;
      }
    }
    for (const n of model.networks) {
      const ms = networkMembers(model, n.id);
      const m: Array<{ device: string; iface: string }> = [];
      for (const x of ms) for (const a of x.matches) m.push({ device: a.device, iface: a.iface });
      if (!m.length) continue;
      const down = m.filter((x) => ifState(x.device, x.iface) === 'down');
      if (down.length === m.length) changed = set(networks, n.id, 'down', 'network:' + n.id, 'none of its members is left') || changed;
      else if (down.length) changed = set(networks, n.id, 'degraded', 'network:' + n.id, `lost ${Array.from(new Set(down.map((x) => x.device))).sort(cmp).join(', ')}`) || changed;
    }
    for (const r of model.relations) {
      const ref = 'relation:' + r.id;
      if (fRel.has(r.id)) {
        changed = set(relations, r.id, 'down', ref, 'failed') || changed;
        continue;
      }
      const devs = relationDevices(r);
      const alive = devs.filter((d) => !fDev.has(d) && r.endpoints.filter((e) => e.device === d).some((e) => e.iface === undefined || ifState(d, e.iface) !== 'down'));
      // the endpoints lost, named as what failed: the device, or its interface
      const lost = devs
        .filter((d) => alive.indexOf(d) < 0)
        .sort(cmp)
        .map((d) => {
          if (fDev.has(d)) return d;
          const e = r.endpoints.find((x) => x.device === d && x.iface !== undefined);
          return e ? `${d}:${e.iface}` : d;
        });
      // what it runs over
      const overStates = r.over.map((o) => ({ id: o, st: links.has(o) ? (links.get(o) as FailState) : relations.has(o) ? (relations.get(o) as FailState) : networks.has(o) ? (networks.get(o) === 'down' ? 'down' : 'up') : 'up' }));
      const overDown = overStates.filter((o) => o.st === 'down').map((o) => o.id);
      const overDeg = overStates.filter((o) => o.st === 'degraded').map((o) => o.id);
      if (isBundle(model, r)) {
        const minOf = r.endpoints.map((e) => (e.iface !== undefined ? model.index.interfaces.get(ifaceKey(e.device, e.iface)) : undefined)).map((i) => (i && i.minLinks !== undefined ? i.minLinks : 1));
        const min = Math.max(1, ...minOf);
        const up = overStates.length - overDown.length;
        if (alive.length < 2) changed = set(relations, r.id, 'down', ref, `${lost.join(', ')} ${lost.length === 1 ? 'is' : 'are'} down`) || changed;
        else if (overStates.length && up < min) changed = set(relations, r.id, 'down', ref, `${up} of ${overStates.length} cables up, ${min} needed`) || changed;
        else if (overDown.length) changed = set(relations, r.id, 'degraded', ref, `${up} of ${overStates.length} cables up (${overDown.join(', ')} down)`) || changed;
        else if (lost.length) changed = set(relations, r.id, 'degraded', ref, `lost ${lost.join(', ')}`) || changed;
        continue;
      }
      if (overDown.length) {
        changed = set(relations, r.id, 'down', ref, `it runs over ${overDown.join(', ')}, which ${overDown.length === 1 ? 'is' : 'are'} down`) || changed;
        continue;
      }
      if (r.category === 'redundancy') {
        if (!alive.length) changed = set(relations, r.id, 'down', ref, 'no member is left') || changed;
        else if (lost.length) changed = set(relations, r.id, 'degraded', ref, `fails over: ${lost.join(', ')} ${lost.length === 1 ? 'is' : 'are'} down, ${alive.slice().sort(cmp).join(', ')} left`) || changed;
        continue;
      }
      if (lost.length && (devs.length <= 2 || alive.length < 2)) {
        changed = set(relations, r.id, 'down', ref, `${lost.join(', ')} ${lost.length === 1 ? 'is' : 'are'} down`) || changed;
        continue;
      }
      if (lost.length) changed = set(relations, r.id, 'degraded', ref, `lost ${lost.join(', ')}`) || changed;
      else if (overDeg.length) changed = set(relations, r.id, 'degraded', ref, `it runs over ${overDeg.join(', ')}, which ${overDeg.length === 1 ? 'is' : 'are'} degraded`) || changed;
    }
    if (!changed) break;
  }
  // devices: failed, or degraded when something of theirs is down
  const devices = new Map<string, FailState>();
  for (const d of model.devices) {
    if (fDev.has(d.id)) {
      devices.set(d.id, 'down');
      why.set('device:' + d.id, userFailed.has(d.id) ? 'failed' : powerless.get(d.id) || (guests.down.get(d.id) as string));
      continue;
    }
    if (guests.moved.has(d.id) || guests.movedWhy.has(d.id)) {
      devices.set(d.id, 'degraded');
      why.set('device:' + d.id, guests.movedWhy.get(d.id) as string);
      continue;
    }
    const lostIfs = deviceInterfaces(d)
      .filter((i) => ifState(d.id, i.id) !== 'up')
      .map((i) => i.id)
      .sort(cmp);
    if (lostIfs.length) {
      devices.set(d.id, 'degraded');
      why.set('device:' + d.id, `${lostIfs.join(', ')} ${lostIfs.length === 1 ? 'is' : 'are'} down or degraded`);
    } else devices.set(d.id, 'up');
  }
  const ctx: RoutingCtx = {
    up: (device, iface) => !fDev.has(device) && ifState(device, iface) !== 'down',
    relUp: (id) => relations.get(id) !== 'down',
    linkUp: (id) => links.get(id) !== 'down',
    // (what a clock's reference and a position's source lose: analysis/reference.ts)
    lost: { devices: fDev, interconnects: fIc, links: fLink, ports: fIf },
  };
  if (guests.moved.size) ctx.hostOf = (g) => guests.moved.get(g);
  const routes = routeStates(model, ctx, why);
  return { failed, devices, powerless, ifaces, links, relations, networks, routes, why, ctx };
}

/**
 * What happens to the guests when devices fail: those that go down (with
 * why), the VMs restarted on another member of their host's HA cluster (by
 * their new host), and why each moved guest (and a container moving with
 * its VM) is degraded.
 */
function guestFates(model: Model, failed: Set<string>): { down: Map<string, string>; moved: Map<string, string>; movedWhy: Map<string, string> } {
  const down = new Map<string, string>();
  const moved = new Map<string, string>();
  const movedWhy = new Map<string, string>();
  // hosts before their guests: by the depth of the guest
  const depth = (d: { id: string }): number => {
    let n = 0;
    let x = model.index.devices.get(d.id);
    while (x && isGuest(x) && n < 5) {
      x = hostOf(model, x);
      n++;
    }
    return n;
  };
  const gs = model.devices.filter((d) => isGuest(d) && d.host !== undefined && !failed.has(d.id)).sort((a, b) => depth(a) - depth(b));
  for (const g of gs) {
    const h = hostOf(model, g);
    if (!h) continue;
    const hostGone = failed.has(h.id) || down.has(h.id);
    if (moved.has(h.id) || movedWhy.has(h.id)) {
      if (!hostGone) movedWhy.set(g.id, `moves with ${h.id} (restarted on ${moved.get(h.id) || h.id})`);
      continue;
    }
    if (!hostGone) continue;
    const what = failed.has(h.id) ? `its host ${h.id} failed` : `its host ${h.id} is down`;
    const cluster = isVm(g) && h.hypervisor ? h.hypervisor.cluster : undefined;
    const spare = clusterMembers(model, cluster).filter((m) => m.id !== h.id && !failed.has(m.id)).map((m) => m.id).sort(cmp);
    const pinned = g.logical.some((i) => i.type === 'vnic' && i.passthrough !== undefined);
    if (cluster !== undefined && spare.length && !pinned) {
      moved.set(g.id, spare[0]);
      movedWhy.set(g.id, `${what}: restarts on ${spare[0]} (HA cluster ${cluster})`);
    } else down.set(g.id, cluster !== undefined && spare.length && pinned ? `${what}; with a passthrough port HA can't restart it elsewhere` : what);
  }
  return { down, moved, movedWhy };
}

/**
 * The state of a guest's virtual interface (or a host's own vNIC) from what
 * it depends on: its virtual switch's uplinks, its passthrough port, its
 * macvlan parent, its vNIC (a VLAN subinterface). Null for other interfaces.
 */
function virtualState(model: Model, i: Interface, ifState: (device: string, iface: string) => FailState, moved: Map<string, string>): { st: FailState; why: string } | null {
  if (i.type === 'vnic') {
    const to = moved.get(i.device);
    const host = to !== undefined ? model.index.devices.get(to) : vnicHost(model, i);
    if (i.passthrough !== undefined) {
      const h = vnicHost(model, i);
      return h && ifState(h.id, i.passthrough) === 'down' ? { st: 'down', why: `its passthrough port ${h.id}:${i.passthrough} is down` } : null;
    }
    const x = to !== undefined ? portGroupOf(host, i.portGroup) : vnicPortGroup(model, i);
    if (!host) return null;
    if (!x) return to !== undefined && i.portGroup !== undefined ? { st: 'down', why: `restarted on ${to}, which has no port group ${i.portGroup}` } : null;
    const ports = uplinkPorts(model, host, x.vswitch);
    if (!ports.length) return null;
    const gone = ports.filter((p) => ifState(host.id, p) === 'down');
    if (gone.length === ports.length) return { st: 'down', why: `every uplink of ${x.vswitch.name} on ${host.id} is down (${gone.join(', ')})` };
    if (gone.length) return { st: 'degraded', why: `${x.vswitch.name} on ${host.id} fails over: ${gone.join(', ')} down` };
    return null;
  }
  if (i.type === 'veth') {
    const x = vethNetwork(model, i);
    if (x && (x.net.driver === 'macvlan' || x.net.driver === 'ipvlan') && x.net.parent !== undefined && ifState(x.host.id, x.net.parent) === 'down') return { st: 'down', why: `its parent ${x.host.id}:${x.net.parent} is down` };
    return null;
  }
  if (i.type === 'virtual' && !i.members.length) {
    const p = subinterfaceParent(model, i);
    const pi = p !== undefined ? model.index.interfaces.get(ifaceKey(i.device, p)) : undefined;
    if (pi && pi.type === 'vnic') {
      const st = ifState(i.device, p as string);
      return st === 'up' ? { st: 'up', why: '' } : { st, why: `its vNIC ${p} is ${st}` };
    }
  }
  return null;
}

function routeStates(model: Model, ctx: RoutingCtx, why: Map<string, string>): Map<string, RouteState> {
  const out = new Map<string, RouteState>();
  for (const d of model.devices) {
    for (const r of d.routes) {
      const ref = routeRef(r);
      const e = staticEntry(r);
      if (!e) {
        out.set(ref, 'up');
        continue;
      }
      const before = resolveEntry(model, e).ok || r.blackhole;
      const after = r.blackhole ? !(ctx.up && e.iface !== undefined && !ctx.up(r.device, e.iface)) : resolveEntry(model, e, ctx).ok;
      if (before && !after) {
        const res = resolveEntry(model, e, ctx);
        out.set(ref, 'down');
        why.set(ref, res.ok ? 'down' : `withdrawn: ${res.detail}`);
        continue;
      }
      const p = prefixText(e.net);
      const inUse = (c: RoutingCtx | undefined): boolean => selectedFor(model, r.device, e.vrf, p, c).some((x) => x.route === r);
      if (!inUse(undefined) && inUse(ctx)) {
        out.set(ref, 'takeover');
        why.set(ref, `takes over ${p}: the routes used before failed`);
      } else out.set(ref, 'up');
    }
  }
  return out;
}

/** The state of everything the diagrams mark, by ref (only what is not up). */
export function failureRefs(res: FailureResult): Map<string, 'down' | 'degraded'> {
  const out = new Map<string, 'down' | 'degraded'>();
  const put = (ref: string, st: string): void => {
    if (st === 'down') out.set(ref, 'down');
    else if (st === 'degraded' || st === 'takeover') out.set(ref, 'degraded');
  };
  res.devices.forEach((st, id) => put('device:' + id, st));
  res.ifaces.forEach((st, k) => put('iface:' + k, st));
  res.links.forEach((st, id) => put('link:' + id, st));
  res.relations.forEach((st, id) => put('relation:' + id, st));
  res.networks.forEach((st, id) => put('network:' + id, st));
  res.routes.forEach((st, ref) => put(ref, st));
  return out;
}

export interface Affected {
  ref: string;
  state: FailState | RouteState;
  why: string;
}

/** The affected objects of one kind, down first, then by id. */
function affected<K>(m: Map<K, FailState | RouteState>, ref: (k: K) => string, why: Map<string, string>, keep: (k: K) => boolean = () => true): Affected[] {
  const out: Affected[] = [];
  m.forEach((st, k) => {
    if (st === 'up' || !keep(k)) return;
    const r = ref(k);
    out.push({ ref: r, state: st, why: why.get(r) || '' });
  });
  const rank = (s: string): number => (s === 'down' ? 0 : 1);
  return out.sort((a, b) => rank(a.state) - rank(b.state) || cmp(a.ref, b.ref));
}

export interface FailureSummary {
  devices: Affected[];
  links: Affected[];
  relations: Affected[];
  tunnels: Affected[];
  networks: Affected[];
  routes: Affected[];
}

/** What is affected, per kind (tunnels: relations of category tunnel or overlay). */
export function summarize(model: Model, res: FailureResult): FailureSummary {
  const tunnel = (id: string): boolean => {
    const r = model.index.relations.get(id);
    return !!r && (r.category === 'tunnel' || r.category === 'overlay');
  };
  return {
    devices: affected(res.devices, (k) => 'device:' + k, res.why),
    links: affected(res.links, (k) => 'link:' + k, res.why),
    relations: affected(res.relations, (k) => 'relation:' + k, res.why, (k) => !tunnel(k)),
    tunnels: affected(res.relations, (k) => 'relation:' + k, res.why, tunnel),
    networks: affected(res.networks, (k) => 'network:' + k, res.why),
    routes: affected(res.routes, (k) => k, res.why),
  };
}

// ------------------------------------------------------------ reachability

export interface LostPair {
  from: string;
  to: string;
  /** where and why the trace stops now (the main path's end) */
  detail: string;
  /** some equal-cost paths still reach: only part of the traffic is lost */
  partial: boolean;
}

/**
 * The ordered device pairs of a scope (the whole architecture by default)
 * that reached each other without the failure and don't with it (there and
 * back, pair-way.ts; a failed device's own pairs are not counted), with the
 * coverage: how many pairs the scope has, how many were checked, which
 * devices a limit left out. Sorted by source and destination. A failure only
 * takes routes away, so a pair whose paths touched nothing affected keeps
 * them: only the others are traced again.
 */
export function lostReachability(model: Model, res: FailureResult, scope: ReachScope = { kind: 'entire' }, relevant: string[] = []): { pairs: LostPair[]; checked: number; total: number; eligible: number; omitted: string[] } {
  const sp = scopePairs(model, scope, relevant);
  return { pairs: lostPairs(model, res, sp.pairs), checked: sp.devices.length, total: sp.devices.length + sp.omitted.length, eligible: sp.eligible, omitted: sp.omitted };
}

// ------------------------------------------------------------ single points of failure

/** A kind of service that is lost, and the devices that are up and depend on it, sorted (breaks.ts counts them). */
export interface LostService {
  kind: DepKind;
  devices: string[];
}

export interface Spof {
  kind: 'cable' | 'device' | 'lag' | 'vswitch' | 'passthrough' | 'interconnect' | 'domain';
  /** the object (link, device, aggregate interface or failure domain) */
  ref: string;
  /** what the simulation fails for it */
  fail: string[];
  /** devices cut off from the rest of the network they were connected to (each group sorted) */
  isolated: string[][];
  /** relations that go down although their endpoints are still up */
  relations: string[];
  /** guests (VMs, containers) that go down or lose every network interface with it, sorted */
  guests: string[];
  /** devices that go down with their power, sorted */
  powerless: string[];
  /** devices that no longer get data or a signal over the non-IP side from a device that is still on, sorted (wire-loss.ts) */
  wires: string[];
  /** the paths lost between devices that stay up (ordered pairs, there and back; of at most SPOF_PAIRS) */
  paths: number;
  /** the services lost for devices that stay up and connected (empty when they are not asked for) */
  services: LostService[];
  /** a virtual switch: why it is one ("one uplink", "its uplinks all go to tor1") */
  note?: string;
}

/**
 * Which of a device's ports it joins (null: all of them, as a switch or a
 * router does). What it can do decides: an inline or pass-through device
 * joins only its paired ports (a pair with its monitor ports); a passive
 * monitor joins none (it only receives); a Security gateway joins its two
 * domains only when its policy permits some transfer between them, and its
 * management interfaces join nothing.
 */
export function portGroups(d: Device): string[][] | null {
  const c = capabilities(d);
  const ports = d.interfaces.map((i) => i.id);
  if (c.inline || c.passThrough) {
    const out: string[][] = d.portPairs.map((p) => [p.a, p.b, ...p.copy]);
    for (const x of ports) if (!out.some((g) => g.indexOf(x) >= 0)) out.push([x]);
    return out;
  }
  if (c.passiveCopy) return ports.map((x) => [x]);
  if (c.securityGateway) {
    const sep = d.separation;
    const doms = sep ? sep.domains.map((x) => x.interfaces.slice()) : [];
    const permits = !!sep && !!sep.implementation && sep.directions.length > 0 && (sep.rules.length > 0 || sep.profiles.length > 0);
    const out: string[][] = permits && doms.length === 2 ? [doms[0].concat(doms[1])] : doms;
    for (const x of ports) if (!out.some((g) => g.indexOf(x) >= 0)) out.push([x]);
    return out;
  }
  if (d.management.length) {
    // (a transparent firewall's or an IDS/IPS's management interfaces are no way through it)
    const data = ports.filter((x) => d.management.indexOf(x) < 0);
    return [data, ...d.management.map((x) => [x])];
  }
  return null;
}

/** The groups of devices joined by cables that are up (each sorted; groups by first id), through each device as far as it joins its ports. */
function components(model: Model, devUp: (d: string) => boolean, linkUp: (l: string) => boolean): string[][] {
  const adj = new Map<string, string[]>();
  // a device that joins only some of its ports: a node per group of ports ("id#n"), the device itself with its first group
  const node = new Map<string, string>();
  const nodeOf = (dev: string, port: string | undefined): string => node.get(dev + '\0' + (port || '')) || dev;
  const join = (x: string, y: string): void => {
    (adj.get(x) as string[]).push(y);
    (adj.get(y) as string[]).push(x);
  };
  for (const d of model.devices) {
    if (!devUp(d.id)) continue;
    adj.set(d.id, []);
    const groups = portGroups(d);
    if (!groups) continue;
    groups.forEach((g, n) => {
      const id = n === 0 ? d.id : `${d.id}#${n}`;
      if (n > 0) adj.set(id, []);
      for (const port of g) node.set(d.id + '\0' + port, id);
    });
  }
  for (const l of model.links) {
    if (!linkUp(l.id) || !adj.has(l.a.device) || !adj.has(l.b.device) || l.a.device === l.b.device) continue;
    join(nodeOf(l.a.device, l.a.iface), nodeOf(l.b.device, l.b.iface));
  }
  const seen = new Set<string>();
  const out: string[][] = [];
  for (const d of Array.from(adj.keys()).sort(cmp)) {
    if (seen.has(d)) continue;
    const comp: string[] = [];
    const q = [d];
    seen.add(d);
    while (q.length) {
      const x = q.shift() as string;
      comp.push(x);
      for (const y of adj.get(x) as string[]) if (!seen.has(y)) (seen.add(y), q.push(y));
    }
    const devs = comp.filter((x) => x.indexOf('#') < 0);
    if (devs.length) out.push(devs.sort(cmp));
  }
  return out;
}

/** A candidate single point of failure: what fails for it. */
export interface SpofCandidate {
  kind: Spof['kind'];
  ref: string;
  fail: string[];
  note?: string;
}

/**
 * The candidates the single-point analysis evaluates: every cable, every
 * device, every LAG (its member cables at once), and for virtualization the
 * virtual switches whose uplinks are one port or all go to one device, and
 * the passthrough ports, and every interconnect (a data or signal line, a
 * bus, a power line). Nothing else is a candidate (a relation, an
 * interface alone, a combination: those are what-if conditions).
 */
export function spofCandidates(model: Model): SpofCandidate[] {
  const cands: SpofCandidate[] = [];
  for (const l of model.links) cands.push({ kind: 'cable', ref: 'link:' + l.id, fail: ['link:' + l.id] });
  for (const d of model.devices) cands.push({ kind: 'device', ref: 'device:' + d.id, fail: ['device:' + d.id] });
  for (const d of model.devices) {
    for (const i of d.logical) {
      if (!i.members.length) continue;
      const ls = i.members.map((m) => model.index.ifaceLink.get(ifaceKey(d.id, m))).filter((x): x is string => !!x);
      if (ls.length < 2) continue;
      // one LAG between two devices is listed once (from the device first by id)
      const far = ls.map((id) => {
        const l = model.index.links.get(id);
        return l ? (l.a.device === d.id ? l.b.device : l.a.device) : '';
      });
      if (far.every((f) => f && f < d.id && model.devices.some((x) => x.id === f && x.logical.some((j) => j.members.length && ls.every((lid) => j.members.some((m) => model.index.ifaceLink.get(ifaceKey(f, m)) === lid)))))) continue;
      cands.push({ kind: 'lag', ref: `iface:${d.id}:${i.id}`, fail: Array.from(new Set(ls)).sort(cmp).map((x) => 'link:' + x) });
    }
  }
  cands.push(...virtualCandidates(model));
  for (const id of model.interconnects.map((x) => x.id).sort(cmp)) cands.push({ kind: 'interconnect', ref: 'interconnect:' + id, fail: ['interconnect:' + id] });
  // a failure domain: its members together (one that holds a single thing is that thing's own row)
  for (const d of model.failureDomains) {
    const fail = domainRefs(model, d);
    if (fail.length > 1) cands.push({ kind: 'domain', ref: 'domain:' + d.id, fail });
  }
  return cands;
}

/**
 * What one candidate takes down (null: nothing), with the failure it was computed from. `count`: also the paths lost
 * between devices that stay up, which costs a trace per path it touches (false: `paths` stays 0), and the services lost
 * (`services`, breaks.ts `lostServices`).
 */
export function structuralImpact(model: Model, c: SpofCandidate, res: FailureResult = simulate(model, c.fail), count = false, services: ((res: FailureResult) => LostService[]) | null = null): Spof | null {
  const before = baseComponents(model);
  const compOf = new Map<string, number>();
  before.forEach((g, i) => g.forEach((d) => compOf.set(d, i)));
  {
    const after = components(model, (d) => res.devices.get(d) !== 'down', (l) => res.links.get(l) !== 'down');
    // groups of survivors cut off from devices they were connected to: every group but the largest of each former group
    const isolated: string[][] = [];
    const byFormer = new Map<number, string[][]>();
    for (const g of after) {
      const k = compOf.get(g[0]) as number;
      if (!byFormer.has(k)) byFormer.set(k, []);
      (byFormer.get(k) as string[][]).push(g);
    }
    byFormer.forEach((gs) => {
      if (gs.length < 2) return;
      const sorted = gs.slice().sort((a, b) => b.length - a.length || cmp(a[0], b[0]));
      for (const g of sorted.slice(1)) isolated.push(g);
    });
    isolated.sort((a, b) => cmp(a[0], b[0]));
    const relations: string[] = [];
    res.relations.forEach((st, id) => {
      if (st !== 'down') return;
      const r = model.index.relations.get(id) as Relation;
      if (relationDevices(r).every((d) => res.devices.get(d) !== 'down')) relations.push(id);
    });
    relations.sort(cmp);
    // guests (not the failed object itself) that go down, or keep no network interface that is up
    const failedDevs = new Set(c.fail.filter((f) => f.indexOf('device:') === 0).map((f) => f.slice(7)));
    const guests = model.devices
      .filter((d) => isGuest(d) && d.host !== undefined && !failedDevs.has(d.id) && !res.powerless.has(d.id))
      .filter((d) => {
        if (res.devices.get(d.id) === 'down') return true;
        const nics = d.logical.filter((i) => i.type === 'vnic' || i.type === 'veth');
        return nics.length > 0 && nics.every((i) => res.ifaces.get(ifaceKey(d.id, i.id)) === 'down');
      })
      .map((d) => d.id)
      .sort(cmp);
    const paths = count ? lostPaths(model, res, after) : 0;
    const powerless = Array.from(res.powerless.keys()).sort(cmp);
    const wires = wireLosses(model, res.ctx.lost || {}).cut;
    // (a device that is cut off or down with its host is named as that: it is not listed once more for each service)
    const cut = new Set(guests.concat(...isolated));
    const lost = count && services
      ? services(res).map((s) => ({ kind: s.kind, devices: s.devices.filter((d) => !cut.has(d)) })).filter((s) => s.devices.length)
      : [];
    if (isolated.length || relations.length || guests.length || powerless.length || wires.length || paths || lost.length) {
      const s: Spof = { kind: c.kind, ref: c.ref, fail: c.fail, isolated, relations, guests, powerless, wires, paths, services: lost };
      if (c.note !== undefined) s.note = c.note;
      return s;
    }
  }
  return null;
}

/** At most this many ordered pairs are traced for one candidate. */
export const SPOF_PAIRS = 600;

const pairCache = new WeakMap<Model, Array<[string, string]>>();
function spofPairs(model: Model): Array<[string, string]> {
  let p = pairCache.get(model);
  if (!p) pairCache.set(model, (p = scopePairs(model, { kind: 'entire' }, [], SPOF_PAIRS).pairs));
  return p;
}

/**
 * How many ordered pairs lose their way, both devices up and the destination's address too (a port that goes down with
 * the device at its other end takes its address along: that is the end's loss, not one between others). `groups`: what
 * the cables still join, so that a pair in two groups needs no trace.
 */
function lostPaths(model: Model, res: FailureResult, groups: string[][]): number {
  const at = new Map<string, number>();
  groups.forEach((g, i) => g.forEach((d) => at.set(d, i)));
  const hit = failureRefs(res);
  // (a guest reaches the network through its host, which the groups do not say)
  const guest = (d: string): boolean => isGuest(model.index.devices.get(d) as Device);
  const check: Array<[string, string]> = [];
  let n = 0;
  for (const [a, b] of spofPairs(model)) {
    if (res.devices.get(a) === 'down' || res.devices.get(b) === 'down') continue;
    const was = configuredWay(model, a, b);
    if (!(was.state === 'ok' || was.state === 'partial') || (was.iface !== undefined && res.ifaces.get(ifaceKey(b, was.iface)) === 'down')) continue;
    if (!Array.from(was.refs).some((r) => hit.has(r))) continue;
    if (at.get(a) !== at.get(b) && !guest(a) && !guest(b)) n++;
    else check.push([a, b]);
  }
  return n + lostPairs(model, res, check).filter((p) => !p.partial).length;
}

const baseCache = new WeakMap<Model, string[][]>();

/** The groups of devices the cables join with nothing failed (cached per model). */
function baseComponents(model: Model): string[][] {
  let b = baseCache.get(model);
  if (!b) baseCache.set(model, (b = components(model, () => true, () => true)));
  return b;
}

/** A single point's structural impact: devices cut off (guests that go down and devices that lose their power included), relations that go down, and devices that lose data or a signal. */
export function structuralWeight(s: Spof): number {
  return s.isolated.reduce((n, g) => n + g.length, 0) + s.relations.length + s.guests.length + s.powerless.length + s.wires.length;
}

const KIND_RANK: { [k in Spof['kind']]: number } = { domain: 0, device: 1, lag: 2, vswitch: 3, passthrough: 4, cable: 5, interconnect: 6 };

/** How many devices lose a service, each kind counted apart. */
const serviceWeight = (s: Spof): number => s.services.reduce((n, x) => n + x.devices.length, 0);

/** Most structural impact first, then most paths lost, then most services, then domains before devices, LAGs … cables, then by ref. */
export function compareSpofs(a: Spof, b: Spof): number {
  return structuralWeight(b) - structuralWeight(a) || b.paths - a.paths || serviceWeight(b) - serviceWeight(a) || KIND_RANK[a.kind] - KIND_RANK[b.kind] || cmp(a.ref, b.ref);
}

/**
 * The cables, devices and LAGs whose failure alone would partition the
 * physical network (devices that were connected by cables no longer are,
 * leaving out the failed device itself), bring down relations whose
 * endpoints are still up (no redundant underlay), or end the last way
 * between two devices that stay up (the only router between two VLANs:
 * the cables are whole, the routing is not); and the failure domains, whose
 * members fail together. With `services` (breaks.ts `lostServices`) also what
 * takes the last provider of a service away. Most impact first.
 */
export function singlePointsOfFailure(model: Model, services: ((res: FailureResult) => LostService[]) | null = null): Spof[] {
  const job = new WeakSpotsJob(model, services);
  while (!job.step(Infinity, () => 0));
  return job.spots;
}

/**
 * The same in slices, for a page that stays responsive: `spots` holds the structural ones at once, and each step counts
 * the lost paths and services of more candidates; a candidate that only loses those joins the list then. When `done`, the result is
 * the one `singlePointsOfFailure` returns. `structuralFirst` false: nothing is listed before the end, and the constructor
 * does not work out every loss at once (seconds on a large model).
 */
export class WeakSpotsJob {
  spots: Spof[];
  done = false;
  /** 0 … 1 */
  fraction = 0;
  private readonly cands: SpofCandidate[];
  private readonly found = new Map<string, Spof>();
  private next = 0;

  constructor(private readonly model: Model, private readonly services: ((res: FailureResult) => LostService[]) | null = null, structuralFirst = true) {
    this.cands = spofCandidates(model);
    this.spots = [];
    if (!structuralFirst) return;
    for (const c of this.cands) this.put(c, structuralImpact(model, c));
    this.sort();
  }

  /**
   * Count for about `budget` ms of the page's time and at most `most` candidates, one at least; true when all are counted.
   * (The count bounds a slice where the clock stands still inside a task, as under a browser's virtual time.)
   */
  step(budget = 30, clock: () => number = () => Date.now(), most = 4): boolean {
    const end = clock() + budget;
    for (let n = 0; this.next < this.cands.length; ) {
      const c = this.cands[this.next++];
      this.put(c, structuralImpact(this.model, c, simulate(this.model, c.fail), true, this.services));
      if (++n >= most || clock() >= end) break;
    }
    this.fraction = this.cands.length ? this.next / this.cands.length : 1;
    this.done = this.next >= this.cands.length;
    if (this.done) this.sort();
    return this.done;
  }

  private put(c: SpofCandidate, s: Spof | null): void {
    if (s) this.found.set(c.kind + ' ' + c.ref, s);
  }

  private sort(): void {
    this.spots = Array.from(this.found.values()).sort(compareSpofs);
  }
}

// ------------------------------------------------------------ failure conditions

/** The failable refs of a failure domain: its devices, cables and relations, a group's devices (nested groups included). */
export function domainRefs(model: Model, d: FailureDomain): string[] {
  const out = new Set<string>();
  const inGroup = (gid: string | undefined, target: string): boolean => {
    let g = gid ? model.index.groups.get(gid) : undefined;
    for (let n = 0; g && n < 32; n++) {
      if (g.id === target) return true;
      g = g.parent ? model.index.groups.get(g.parent) : undefined;
    }
    return false;
  };
  for (const m of d.members) {
    if (model.index.devices.has(m)) out.add('device:' + m);
    else if (model.index.links.has(m)) out.add('link:' + m);
    else if (model.index.relations.has(m)) out.add('relation:' + m);
    else if (model.index.groups.has(m)) for (const x of model.devices) if (inGroup(x.group, m)) out.add('device:' + x.id);
  }
  return Array.from(out).sort(cmp);
}

/** A failure condition as written (devices, cables, relations, interfaces device:interface, failure domains): the refs that fail, and what names nothing. */
export function failureCondition(model: Model, entries: string[]): { refs: string[]; unknown: string[]; domains: string[] } {
  const refs = new Set<string>();
  const unknown: string[] = [];
  const domains: string[] = [];
  for (const e of entries) {
    const d = model.failureDomains.find((x) => x.id === e);
    if (d) {
      domains.push(d.id);
      for (const r of domainRefs(model, d)) refs.add(r);
    } else if (model.index.devices.has(e)) refs.add('device:' + e);
    else if (model.index.links.has(e)) refs.add('link:' + e);
    else if (model.index.relations.has(e)) refs.add('relation:' + e);
    else if (model.index.interfaces.has(e)) refs.add('iface:' + e);
    else if (model.index.interconnects.has(e)) refs.add('interconnect:' + e);
    else if (failableRef(model, e)) refs.add(e);
    else unknown.push(e);
  }
  return { refs: Array.from(refs).sort(cmp), unknown, domains };
}

// ------------------------------------------------------------ scoped reachability

/** At most this many ordered device pairs are traced for one failure. */
export const REACH_MAX_PAIRS = 1600;

/** What pairwise reachability covers. */
export type ReachScope = { kind: 'devices'; devices: string[] } | { kind: 'group'; group: string } | { kind: 'entire' };

/**
 * The device pairs of a scope (the devices with an address), with how many
 * pairs the scope has. The whole architecture beyond the limit: the devices
 * that configured dependencies name come first, the
 * others by id, and the coverage says how many were left out.
 */
export function scopePairs(model: Model, scope: ReachScope, relevant: string[] = [], limit = REACH_MAX_PAIRS): { pairs: Array<[string, string]>; eligible: number; devices: string[]; omitted: string[] } {
  const addressed = (id: string): boolean => connectedOf(model, id).length > 0;
  let devs: string[];
  if (scope.kind === 'devices') devs = scope.devices.filter((d) => model.index.devices.has(d) && addressed(d));
  else if (scope.kind === 'group') {
    const inGroup = (gid: string | undefined): boolean => {
      let g = gid ? model.index.groups.get(gid) : undefined;
      for (let n = 0; g && n < 32; n++) {
        if (g.id === scope.group) return true;
        g = g.parent ? model.index.groups.get(g.parent) : undefined;
      }
      return false;
    };
    devs = model.devices.filter((d) => inGroup(d.group) && addressed(d.id)).map((d) => d.id);
  } else devs = model.devices.filter((d) => addressed(d.id)).map((d) => d.id);
  const rel = new Set(relevant);
  devs = Array.from(new Set(devs)).sort((a, b) => Number(rel.has(b)) - Number(rel.has(a)) || cmp(a, b));
  const eligible = devs.length * (devs.length - 1);
  const keep = Math.max(2, Math.floor((1 + Math.sqrt(1 + 4 * limit)) / 2));
  const used = devs.slice(0, keep);
  const pairs: Array<[string, string]> = [];
  for (const a of used) for (const b of used) if (a !== b) pairs.push([a, b]);
  return { pairs: pairs.slice(0, limit), eligible, devices: used, omitted: devs.slice(keep) };
}

/** The pairs of a list that reached each other without the failure and don't (or only partly) with it. */
export function lostPairs(model: Model, res: FailureResult, pairs: Array<[string, string]>): LostPair[] {
  const out: LostPair[] = [];
  const hit = failureRefs(res);
  for (const [a, b] of pairs) {
    if (res.devices.get(a) === 'down' || res.devices.get(b) === 'down') continue;
    const was = configuredWay(model, a, b);
    if (!(was.state === 'ok' || was.state === 'partial') || !Array.from(was.refs).some((r) => hit.has(r))) continue;
    const now = pairWay(model, a, b, res.ctx, was);
    if (now.state === 'ok') continue;
    if (now.state !== 'partial') out.push({ from: a, to: b, detail: now.detail, partial: false });
    else if (was.state === 'ok') out.push({ from: a, to: b, detail: now.detail, partial: true });
  }
  return out;
}

/**
 * The virtual candidates: each virtual switch with guests on it whose
 * uplinks are one port (its failure) or all go to one device (that
 * device's failure), and each passthrough port.
 */
function virtualCandidates(model: Model): Array<{ kind: Spof['kind']; ref: string; fail: string[]; note?: string }> {
  const out: Array<{ kind: Spof['kind']; ref: string; fail: string[]; note?: string }> = [];
  for (const h of model.devices) {
    if (!h.hypervisor) continue;
    for (const vs of h.hypervisor.vswitches) {
      const used = vs.portGroups.some((pg) => portGroupAttachments(model, h, pg.name).some((i) => i.device !== h.id));
      const ports = uplinkPorts(model, h, vs);
      if (!used || !ports.length) continue;
      if (ports.length === 1) {
        out.push({ kind: 'vswitch', ref: vswitchRef(h.id, vs.name), fail: [`iface:${h.id}:${ports[0]}`], note: `one uplink (${ports[0]})` });
        continue;
      }
      const far = new Set<string>();
      for (const p of ports) {
        const lid = model.index.ifaceLink.get(ifaceKey(h.id, p));
        const l = lid ? model.index.links.get(lid) : undefined;
        if (l) far.add(l.a.device === h.id ? l.b.device : l.a.device);
      }
      if (far.size === 1) {
        const f = Array.from(far)[0];
        out.push({ kind: 'vswitch', ref: vswitchRef(h.id, vs.name), fail: ['device:' + f], note: `its uplinks all go to ${f}` });
      }
    }
    for (const g of model.devices) {
      if (!isVm(g) || g.host !== h.id) continue;
      for (const i of g.logical) if (i.type === 'vnic' && i.passthrough !== undefined) out.push({ kind: 'passthrough', ref: `iface:${h.id}:${i.passthrough}`, fail: [`iface:${h.id}:${i.passthrough}`] });
    }
  }
  return out;
}

/** What failed, named: "hq-fw, cable l-peer1". */
export function failedText(model: Model, res: FailureResult): string {
  return res.failed.map((r) => refLabel(model, r)).join(', ');
}

/** A failure as one line: "failed hq-fw, cable l-peer1 · 9 down, 6 degraded". */
export function failureLine(model: Model, res: FailureResult): string {
  let down = 0;
  let deg = 0;
  failureRefs(res).forEach((st, ref) => {
    if (ref.indexOf('device:') === 0 || ref.indexOf('link:') === 0 || ref.indexOf('relation:') === 0 || ref.indexOf('network:') === 0 || ref.indexOf('route:') === 0) {
      if (st === 'down') down++;
      else deg++;
    }
  });
  const names = res.failed.map((r) => refLabel(model, r));
  return `failed ${names.join(', ')} · ${down} down, ${deg} degraded`;
}

/** A ref as the lists name it: "hq-fw", "cable l-peer1", "hq-core1:Ethernet51", "relation ipsec-muc", "route 0.0.0.0/0 via … (br-rtr)". */
export function refLabel(model: Model, ref: string): string {
  const id = ref.slice(ref.indexOf(':') + 1);
  if (ref.indexOf('device:') === 0) return id;
  if (ref.indexOf('link:') === 0) return 'cable ' + id;
  if (ref.indexOf('interconnect:') === 0) return 'interconnect ' + id;
  if (ref.indexOf('iface:') === 0) return id;
  if (ref.indexOf('relation:') === 0) {
    const r = model.index.relations.get(id);
    return r ? `${lookupProtocol(model.protocols, r.protocol, r.category).label} ${id}` : id;
  }
  if (ref.indexOf('network:') === 0) return 'network ' + id;
  if (ref.indexOf('route:') === 0) {
    const r = model.index.routes.get(id) as Route | undefined;
    return r ? `${routeText(r)} (${r.device})` : id;
  }
  return id;
}
