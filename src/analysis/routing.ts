/**
 * Routing tables built from the model, and the forwarding decision of one
 * device for one destination. A model-based approximation, not a protocol
 * simulation:
 *
 *   connected  every interface address with a prefix length gives its
 *              device a connected network in the interface's VRF (an
 *              address without one gives a host route). Distance 0.
 *   static     the device's `routes`, in their VRF. A missing distance is
 *              taken as 1 (the usual default for static routes); a missing
 *              metric as 0. A static route is used only while its next hop
 *              resolves (see resolveRoute) as the router itself knows it:
 *              through an interface that is up (its exit interface, or the
 *              one of the connected network holding `via`, or recursively).
 *              When that interface goes down the route is withdrawn and a
 *              floating route with a higher distance takes over; a next hop
 *              that is silent behind an interface still up (a failed router
 *              behind a switch) is not known to the router: the route stays
 *              installed and its traffic is lost (analysis/static-route.ts
 *              names the three verdicts: ok, withdrawn, blackholed).
 *   dynamic    learned over the routing adjacencies of the model (relations
 *              of OSPF, IS-IS, EIGRP, RIP and BGP): every router of a
 *              protocol's adjacencies originates its connected networks
 *              (or, with a policy, what it advertises, a default route and
 *              what it redistributes: model/routing-policy.ts), and the
 *              routes propagate from neighbour to neighbour through the
 *              filters (export, then import), each router keeping the best: the
 *              cheapest chain of adjacencies, with the relation's `cost`
 *              (per device: `cost.<device>`) per adjacency, else the
 *              protocol's default (defaultCost: OSPF the reference
 *              bandwidth ÷ the interface's, IS-IS 10, RIP a hop; EIGRP's
 *              composite metric of bandwidth and delay, eigrpMetric); a
 *              router's own networks count with their interface's cost; for BGP first the highest local preference and the
 *              shortest AS path (a route with the receiver's AS in its path
 *              is refused), and one best path (rank: no BGP multipath);
 *              iBGP split horizon and route reflection (RFC 4271 §9.2,
 *              RFC 4456: rrClient, ORIGINATOR_ID, CLUSTER_LIST). The distance is the protocol's usual default
 *              (eBGP 20, EIGRP 90, OSPF 110, IS-IS 115, RIP 120, EIGRP
 *              external 170, iBGP 200)
 *              unless the relation writes `distance`. An adjacency whose
 *              ends' Hellos or OPENs refuse each other (OSPF area and
 *              timers, IS-IS levels and areas, EIGRP AS, BGP peer AS:
 *              adjacencyRefusal) is missing, as in the simulation. Without a policy,
 *              static routes are not advertised and nothing is
 *              redistributed; areas, route maps beyond the policy subset,
 *              and communities are not applied (see
 *              dynamicEntries). The simulation installs the same routes
 *              over the adjacencies that are up (RoutingCtx.adjUp).
 *
 *   imported   what another VRF of the device has, when this VRF's `import`
 *              names a target that one exports (model/vrf-targets.ts): its
 *              own routes, next hops found there, at distance 20
 *              (importedRoutes).
 *
 * Selection (lookup): the longest matching prefix among the usable entries
 * of the table; for that prefix the lowest distance, then the lowest
 * metric; every entry left over is used (equal-cost multipath), up to the
 * device's maximum paths (`max_paths`, 4 by default as on Cisco IOS). A next hop
 * is resolved recursively, but never through a default route.
 *
 * Determinism: tables, candidates and next hops are sorted by values
 * (prefix, distance, metric, interface id, address), never by the order of
 * the YAML file.
 *
 * Failures (analysis/failure.ts) plug in through RoutingCtx.up: an interface
 * that is not up has no connected networks and can't be an exit.
 */
import { compareRoutes, routeLine } from '../model/addresses';
import { effectiveLinkBps } from '../model/cable-parts';
import { deviceRoutingRole } from '../model/capabilities';
import { IpAddr, IpPrefix, parseAddress, parsePrefix } from '../model/ip';
import { normalizeProtocol, protocolBase } from '../model/protocols';
import { bgpAsn, eigrpAsn, hasService, ifaceServiceOf, routerIdFor, serviceOf } from '../model/services';
import { Device, Interface, Model, Relation, Route, deviceInterfaces, relationDevices, routeKey } from '../model/types';
import { addrBig, compareAddr, comparePrefix, formatAddr, inPrefix, networkOf, prefixText } from './ipmath';
import { vethNetwork, isContainer } from '../model/virtual';
import { DEFAULT_LOCAL_PREF, DEFAULT_MAX_PATHS, LINK_STATE, RoutingPolicy, filterRoute } from '../model/routing-policy';
import { interfaceVlanPorts, subinterfaceParent } from '../model/derive';
import { VrfImport, importedOn } from '../model/vrf-targets';
import { lacpHeld } from './lacp';
import { l2Domain, netOf } from './net';
import type { ReferenceLoss } from './reference';

/** RIP's infinity: a metric of 16 is unreachable (RFC 2453 §3.6). */
export const RIP_INFINITY = 16;
/** The metric a RIP router advertises for what it originates (a directly connected network's cost; the default metric of a redistributed route). */
export const RIP_OWN_METRIC = 1;

/** Distance a static route without `distance` gets in route selection. */
export const DEFAULT_STATIC_DISTANCE = 1;
/**
 * Distance of a route imported from another VRF of the device (`vrfs`: its `import` names a target the other exports):
 * BGP's for a route from outside, as Cisco IOS gives it. The VRF's own connected and static routes win, an OSPF route loses.
 */
export const IMPORTED_DISTANCE = 20;
/** How deep a next hop may resolve through other routes. */
const MAX_RECURSION = 8;
/** How many routes one lookup resolves at most (routes that cover each other's next hops multiply the ways to resolve them). */
const MAX_RESOLVES = 2000;

/** The routing table a VRF name selects: '' is the default (global) table. */
export function vrfKey(vrf: string | undefined): string {
  return vrf || '';
}

/** "VRF x", or "the default table". */
export function vrfName(vrf: string): string {
  return vrf ? `VRF ${vrf}` : 'the default table';
}

/**
 * What is up (everything without a failure; see analysis/failure.ts), and
 * which interfaces a lookup must not use (the tunnels a packet is already
 * inside, while their underlay is traced). A context is also the key of the
 * cached dynamic routes: reuse one object for one state.
 */
export interface RoutingCtx {
  /**
   * is an interface up — for a routing protocol's computation (`protocol`)
   * as that protocol's advertisements last told this router (the protocol
   * simulation: another protocol's newer news of the same interface does not
   * count); without one, as the router knows it otherwise
   */
  up?: (device: string, iface: string, protocol?: string) => boolean;
  /** is a relation up (a routing adjacency that is down teaches nothing) */
  relUp?: (id: string) => boolean;
  /** is one direction of a relation's adjacency up (the protocol simulation: OSPF neighbours on a segment form some pairs only) */
  adjUp?: (relation: string, from: string, to: string) => boolean;
  /** is a cable up */
  linkUp?: (id: string) => boolean;
  /** what a clock's reference and a position's source have lost in this state (analysis/reference.ts); none: nothing */
  lost?: ReferenceLoss;
  /** networks a device is connected to besides its configured addresses (the protocol simulation: a DHCP lease) */
  leases?: (device: string) => Connected[];
  /** a device's IPv6 link-local addresses in this state (the protocol simulation): no connected networks, but a next hop learned from a router advertisement is one */
  linkLocals?: (device: string) => Connected[];
  /** routes besides the model's (the protocol simulation: a DHCP lease's default route) */
  extraRoutes?: (device: string, vrf: string) => RibEntry[];
  /** the host a VM runs on now, when it is not its own (restarted elsewhere by its HA cluster) */
  hostOf?: (guest: string) => string | undefined;
  /**
   * a device's own state where it differs (the protocol simulation: each
   * router's installed routes, from what it has learned): a lookup at that
   * device uses it
   */
  at?: (device: string) => RoutingCtx | undefined;
  /**
   * a distance-vector protocol's tables as its routers hold them (the
   * protocol simulation's RIP: what each router's neighbours' Responses
   * brought it): the computation takes them instead of propagating that
   * protocol over the model's adjacencies
   */
  dv?: (protocol: string) => DvTables | null;
  /** how many equal-cost next hops a device uses (the simulation's `max_paths` in effect); without it, the device's written `max_paths`, else DEFAULT_MAX_PATHS */
  maxPaths?: (device: string) => number;
}

/** How many equal-cost next hops a device uses: the state's value, else its `simulation: max_paths`, else 4 (DEFAULT_MAX_PATHS). */
export function maxPathsOf(model: Model, device: string, ctx?: RoutingCtx): number {
  if (ctx && ctx.maxPaths) return Math.max(1, ctx.maxPaths(device));
  const d = model.index.devices.get(device);
  const v = d && d.simulation ? Number(d.simulation.get('ecmp-max')) : NaN;
  return Number.isInteger(v) && v >= 1 ? v : DEFAULT_MAX_PATHS;
}

/** A route a distance-vector router holds: the prefix, its metric, the relation and neighbour it came from, where it was originated. */
export interface DvRoute {
  net: IpPrefix;
  metric: number;
  relation: string;
  peer: string;
  origin: RouteOrigin;
}

/** The tables of a distance-vector protocol's routers, by device and VRF. */
export interface DvTables {
  routes(device: string, vrf: string): DvRoute[];
}

/** The state a device's own tables are read in: its own (RoutingCtx.at) when it has one. */
export function deviceCtx(ctx: RoutingCtx | undefined, device: string): RoutingCtx | undefined {
  if (!ctx || !ctx.at) return ctx;
  return ctx.at(device) || ctx;
}

/** A device's connected networks in a state: its configured ones, and what the state adds (a DHCP lease). */
export function connectedIn(model: Model, device: string, ctx?: RoutingCtx): Connected[] {
  const own = connectedOf(model, device);
  const more = ctx && ctx.leases ? ctx.leases(device) : [];
  return more.length ? own.concat(more) : own;
}

/** Is an interface up in a state; without one (the configured model), all are but those an aggregate that never forms holds back. */
export function isUp(model: Model, ctx: RoutingCtx | undefined, device: string, iface: string): boolean {
  return ctx && ctx.up ? ctx.up(device, iface) : !lacpHeld(model).has(device + ':' + iface);
}

/** The state as one routing protocol's computation reads it: interfaces as that protocol last advertised them. */
const PROTO_CTX = new WeakMap<RoutingCtx, Map<string, RoutingCtx>>();
function protoCtx(ctx: RoutingCtx | undefined, protocol: string): RoutingCtx | undefined {
  if (!ctx || !ctx.up) return ctx;
  let m = PROTO_CTX.get(ctx);
  if (!m) PROTO_CTX.set(ctx, (m = new Map()));
  let c = m.get(protocol);
  if (!c) {
    const up = ctx.up;
    m.set(protocol, (c = { ...ctx, up: (device: string, iface: string) => up(device, iface, protocol) }));
  }
  return c;
}

/** A network an interface is directly connected to. */
export interface Connected {
  /** the one far end of a PPPoE session (no subnet: a route out of the interface may name it as its next hop) */
  peer?: IpAddr;
  device: string;
  iface: string;
  vrf: string;
  /** the network (host bits cleared) */
  net: IpPrefix;
  /** the interface's own address in it */
  addr: IpAddr;
  /** the address as written */
  address: string;
}

const connCache = new WeakMap<Model, Map<string, Connected[]>>();

/** The connected networks of a device, sorted by VRF, prefix, interface. */
export function connectedOf(model: Model, device: string): Connected[] {
  let byDev = connCache.get(model);
  if (!byDev) connCache.set(model, (byDev = new Map()));
  const known = byDev.get(device);
  if (known) return known;
  const d = model.index.devices.get(device);
  const out: Connected[] = [];
  if (d) {
    for (const i of deviceInterfaces(d)) {
      // (a container's address without a length is in its network's subnet)
      const len = i.type === 'veth' ? vethPrefixLength(model, i) : undefined;
      for (const address of i.addresses) {
        const p = parsePrefix(len !== undefined && address.indexOf('/') < 0 ? `${address}/${len}` : address, false);
        if (!p) continue;
        out.push({ device, iface: i.id, vrf: vrfKey(i.vrf), net: networkOf(p), addr: { version: p.version, bytes: p.bytes }, address });
      }
    }
  }
  out.sort((a, b) => cmpStr(a.vrf, b.vrf) || comparePrefix(a.net, b.net) || cmpStr(a.iface, b.iface) || compareAddr(a.addr, b.addr));
  byDev.set(device, out);
  return out;
}

/** The prefix length of a veth's container network (its subnet's), if it has one. */
function vethPrefixLength(model: Model, i: Interface): number | undefined {
  const x = vethNetwork(model, i);
  const p = x && x.net.subnet ? parsePrefix(x.net.subnet) : null;
  return p ? p.prefix : undefined;
}

/** The VRF of an interface ('' for the default table). */
export function ifaceVrf(model: Model, device: string, iface: string): string {
  const i = model.index.interfaces.get(device + ':' + iface);
  return i ? vrfKey(i.vrf) : '';
}

/** Is `a` one of the device's own addresses (in any VRF, or in `vrf` when given)? */
export function isOwnAddress(model: Model, device: string, a: IpAddr, vrf?: string): boolean {
  return connectedOf(model, device).some((c) => (vrf === undefined || c.vrf === vrf) && compareAddr(c.addr, a) === 0);
}

/** One entry of a routing table. */
export interface RibEntry {
  kind: 'connected' | 'static' | 'dynamic';
  device: string;
  vrf: string;
  /** the destination network (host bits cleared) */
  net: IpPrefix;
  distance: number;
  metric: number;
  /** connected: the interface; static: the exit interface, when one is written */
  iface?: string;
  /** static: the next-hop address */
  via?: IpAddr;
  blackhole: boolean;
  /** static: the route */
  route?: Route;
  /** dynamic: the base protocol ("ospf", "bgp" …), the adjacency (relation id) it was learned over, and the neighbour */
  protocol?: string;
  relation?: string;
  peer?: string;
  /** dynamic: where the route was originated and how (connected, advertised, a default route, redistributed from …) */
  origin?: RouteOrigin;
  /** dynamic, BGP: the AS path (nearest AS first) and the local preference */
  asPath?: number[];
  localPref?: number;
  /** dynamic, BGP, a reflected route (RFC 4456): the device that brought it into the AS, and the reflectors' clusters it crossed */
  originator?: string;
  clusters?: string[];
  /** dynamic: the policy decisions on its way here ("hq-rtr1 export rule 1 (permit 0.0.0.0/0 to br1)") */
  policy?: string[];
  /** static, not written: a container's default route via its network's gateway, in words */
  implicit?: string;
  /** imported from another VRF of the device: which one, by which route target, and the route as that VRF has it (its next hop is found there) */
  leak?: { vrf: string; target: string; entry: RibEntry };
}

/** Where a dynamic route came from. */
export interface RouteOrigin {
  device: string;
  /** connected, advertised (a policy's `advertise`), default (`default_route`), or redistributed */
  how: 'connected' | 'advertised' | 'default' | 'redistributed';
  /** redistributed: from what (connected, static, another protocol) */
  from?: string;
  /** the routing domains it came through before this one, oldest first: "rip@rip-a" (a protocol's connected set of adjacencies, named by its first device) */
  history: string[];
}

/** A static route as a table entry (null when its prefix or next hop can't be read). */
export function staticEntry(r: Route): RibEntry | null {
  const p = parsePrefix(r.prefix);
  if (!p) return null;
  const via = r.via !== undefined ? parseAddress(r.via) : null;
  if (r.via !== undefined && !via) return null;
  return {
    kind: 'static',
    device: r.device,
    vrf: vrfKey(r.vrf),
    net: networkOf(p),
    distance: r.distance !== undefined ? r.distance : DEFAULT_STATIC_DISTANCE,
    metric: r.metric !== undefined ? r.metric : 0,
    iface: r.iface,
    via: via || undefined,
    blackhole: r.blackhole,
    route: r,
  };
}

/**
 * Which of two routes to one prefix a table prefers (0: both are used): the lower distance, then the lower metric. At one
 * distance a VRF's own route wins over an imported one; of imported ones the better in its own VRF, then the first VRF's.
 */
function preference(a: RibEntry, b: RibEntry): number {
  if (a.distance !== b.distance) return a.distance - b.distance;
  if (a.leak && b.leak) return a.leak.entry.distance - b.leak.entry.distance || a.metric - b.metric || cmpStr(a.leak.vrf, b.leak.vrf);
  return a.leak ? 1 : b.leak ? -1 : a.metric - b.metric;
}

/** The routes a table uses among the usable ones to one prefix. */
export function preferred(es: RibEntry[]): RibEntry[] {
  const best = es.reduce<RibEntry | null>((m, e) => (m && preference(m, e) <= 0 ? m : e), null);
  return best ? es.filter((e) => preference(e, best) === 0) : [];
}

/** Deterministic order of table entries: prefix, distance, metric, kind, then next hop. */
export function compareEntries(a: RibEntry, b: RibEntry): number {
  return (
    comparePrefix(a.net, b.net) ||
    preference(a, b) ||
    cmpStr(a.kind, b.kind) ||
    cmpStr(a.iface || '', b.iface || '') ||
    (a.via && b.via ? compareAddr(a.via, b.via) : a.via ? 1 : b.via ? -1 : 0) ||
    Number(a.blackhole) - Number(b.blackhole) ||
    cmpStr(a.route ? routeText(a.route) : '', b.route ? routeText(b.route) : '') ||
    (a.route && b.route ? a.route.index - b.route.index : 0) ||
    cmpStr(a.relation || '', b.relation || '')
  );
}

/** All entries of a device's table for one VRF (connected, static, dynamic, and those imported from the device's other VRFs), sorted. */
export function ribOf(model: Model, device: string, vrf: string, ctx?: RoutingCtx): RibEntry[] {
  const own = ownRib(model, device, vrf, ctx);
  const more = importedRoutes(model, device, vrf, (v) => ownRib(model, device, v, ctx));
  return more.length ? own.concat(more).sort(compareEntries) : own;
}

/**
 * The routes a VRF imports: what each VRF of the device whose export target it imports has itself — connected, static
 * (a default or a blackhole route too) and learned ones, of both families —, never what that one imports, and no
 * link-local network. `keep` leaves out what the caller doesn't ask for.
 */
function importedRoutes(model: Model, device: string, vrf: string, table: (vrf: string) => RibEntry[], keep?: (net: IpPrefix) => boolean, found: Found = new Map()): RibEntry[] {
  const list = importedOn(model, device, vrf);
  let all = found.get(list);
  if (!all) {
    found.set(list, (all = []));
    for (const from of list) for (const entry of table(from.vrf)) if (!(keep && !keep(entry.net)) && !linkLocalNet(entry.net)) all.push({ from, entry });
  }
  return all.filter((x) => x.from.vrf !== vrf).map(({ from, entry }) => ({ ...entry, vrf, distance: IMPORTED_DISTANCE, leak: { vrf: from.vrf, target: from.target, entry } }));
}

/** What `keep` left of the routes behind a list of imports, for the VRFs that share the list. */
type Found = Map<readonly VrfImport[], Array<{ from: VrfImport; entry: RibEntry }>>;

const linkLocalNet = (n: IpPrefix): boolean => n.version === 6 && n.prefix >= 10 && n.bytes[0] === 0xfe && (n.bytes[1] & 0xc0) === 0x80;

/** The entries a VRF's table has itself, without imported ones, sorted. */
export function ownRib(model: Model, device: string, vrf: string, ctx0?: RoutingCtx): RibEntry[] {
  const ctx = deviceCtx(ctx0, device);
  const out: RibEntry[] = [];
  for (const c of connectedIn(model, device, ctx)) {
    if (c.vrf === vrf) out.push({ kind: 'connected', device, vrf, net: c.net, distance: 0, metric: 0, iface: c.iface, blackhole: false });
  }
  const d = model.index.devices.get(device);
  if (d) {
    for (const r of d.routes) {
      if (vrfKey(r.vrf) !== vrf) continue;
      const e = staticEntry(r);
      if (e) out.push(e);
    }
  }
  for (const e of dynamicEntries(model, device, vrf, ctx)) out.push(e);
  if (d && vrf === '') for (const e of containerDefaults(model, d, out)) out.push(e);
  if (ctx && ctx.extraRoutes) for (const e of ctx.extraRoutes(device, vrf)) out.push(e);
  return dedupeConnected(out.sort(compareEntries));
}

/**
 * A container's default route, as its engine sets it: via the gateway of
 * the first of its networks that has one (in the order of its interfaces),
 * unless a default route of that family is written.
 */
function containerDefaults(model: Model, d: Device, written: RibEntry[]): RibEntry[] {
  if (!isContainer(d)) return [];
  const out: RibEntry[] = [];
  for (const i of d.logical) {
    if (i.type !== 'veth') continue;
    const x = vethNetwork(model, i);
    const gw = x && x.net.gateway !== undefined ? parseAddress(x.net.gateway) : null;
    if (!x || !gw) continue;
    if (written.concat(out).some((e) => e.kind === 'static' && e.net.prefix === 0 && e.net.version === gw.version)) continue;
    const net = parsePrefix(gw.version === 4 ? '0.0.0.0/0' : '::/0') as IpPrefix;
    out.push({ kind: 'static', device: d.id, vrf: '', net, distance: DEFAULT_STATIC_DISTANCE, metric: 0, iface: i.id, via: gw, blackhole: false, implicit: `default route via ${x.net.gateway} (the gateway of the network ${x.net.name})` });
  }
  return out;
}

/** Two addresses of one interface in the same network give one connected entry. */
function dedupeConnected(es: RibEntry[]): RibEntry[] {
  const out: RibEntry[] = [];
  for (const e of es) {
    const prev = out[out.length - 1];
    if (prev && e.kind === 'connected' && prev.kind === 'connected' && prev.iface === e.iface && comparePrefix(prev.net, e.net) === 0) continue;
    out.push(e);
  }
  return out;
}

/** The VRFs a device has: of its interfaces and of its routes, sorted ('' first). */
export function deviceVrfs(model: Model, device: string): string[] {
  const d = model.index.devices.get(device);
  if (!d) return [];
  const s = new Set<string>();
  for (const i of deviceInterfaces(d)) s.add(vrfKey(i.vrf));
  for (const r of d.routes) s.add(vrfKey(r.vrf));
  return Array.from(s).sort(cmpStr);
}

// ------------------------------------------------------------ next hops

/** Where an entry sends traffic: out of an interface, to a gateway on it (none: to the destination itself). */
export interface NextHop {
  iface: string;
  gateway?: IpAddr;
}

export type ResolveFailure = 'unresolved' | 'loop' | 'blackhole' | 'self' | 'down' | 'too-deep';

export type Resolution =
  | { ok: true; hops: NextHop[]; recursive: boolean }
  | { ok: false; reason: ResolveFailure; detail: string };

/** How much work the resolution of next hops did (for tests: the work must stay small however the routes cover each other). */
export const resolveStats = { evaluations: 0 };

/**
 * What one lookup computes once: the tables it reads, the connected networks, and the resolution of each route
 * (cached only when it does not depend on the routes above it in the recursion). `low` is the lowest stack
 * position a loop or the depth limit referred to while the current route was resolved (the cache rule).
 */
interface ResolveMemo {
  /** the imported routes that match the destination asked for (importedRoutes) */
  found: Found;
  rib: Map<string, RibEntry[]>;
  conn: Map<string, Connected[]>;
  res: Map<string, Resolution>;
  low: number;
  work: number;
}

function newMemo(): ResolveMemo {
  return { found: new Map(), rib: new Map(), conn: new Map(), res: new Map(), low: Infinity, work: 0 };
}

/** The identity of a table entry in a recursion (not the object: tables are built again on every read). */
function entryKey(e: RibEntry): string {
  return [e.kind, e.device, e.vrf, prefixText(e.net), e.via ? formatAddr(e.via) : '', e.iface || '', e.relation || '', e.blackhole ? 'b' : '', e.distance, e.metric].join('|');
}

/** " 10.0.0.1" for a route with a next hop address, else nothing. */
function hopText(e: RibEntry): string {
  return e.via ? ' ' + formatAddr(e.via) : '';
}

/** (a VRF's own routes: a lookup takes the imported ones it needs from the other tables, which it then reads once) */
function memoRib(model: Model, device: string, vrf: string, ctx: RoutingCtx | undefined, memo: ResolveMemo): RibEntry[] {
  const k = device + '|' + vrf;
  let r = memo.rib.get(k);
  if (!r) memo.rib.set(k, (r = ownRib(model, device, vrf, ctx)));
  return r;
}

function memoConn(model: Model, device: string, ctx: RoutingCtx | undefined, memo: ResolveMemo): Connected[] {
  let r = memo.conn.get(device);
  if (!r) memo.conn.set(device, (r = connectedIn(model, device, ctx)));
  return r;
}

/**
 * Resolve the next hop of a table entry:
 *   connected       out of its interface, to the destination itself;
 *   blackhole       nowhere (an error result with reason "blackhole");
 *   exit interface  out of it (to `via` when written, which must then be in
 *                   one of its networks unless it has no address of its own,
 *                   as an unnumbered point-to-point or tunnel interface);
 *   via only        directly connected: out of the interface whose network
 *                   holds it; else recursively, through the route that the
 *                   table would use for `via` (not through the route itself,
 *                   and never through a default route: a next hop that only
 *                   a default route would reach counts as unreachable, so a
 *                   floating route can take over);
 *   imported        as the VRF it comes from resolves it.
 */
export function resolveEntry(model: Model, e: RibEntry, ctx0?: RoutingCtx, stack: RibEntry[] = [], memo: ResolveMemo = newMemo()): Resolution {
  if (e.leak) return resolveEntry(model, e.leak.entry, ctx0, stack, memo);
  const ctx = deviceCtx(ctx0, e.device);
  if (e.kind === 'connected' || e.blackhole) return resolveCore(model, e, ctx, stack, memo);
  if (stack.length >= MAX_RECURSION) {
    memo.low = -1;
    return { ok: false, reason: 'too-deep', detail: `the next hop${hopText(e)} does not resolve within ${MAX_RECURSION} steps` };
  }
  if (memo.work >= MAX_RESOLVES) {
    memo.low = -1;
    return { ok: false, reason: 'too-deep', detail: `the next hop${hopText(e)} does not resolve: the routes cover each other's next hops in too many ways` };
  }
  const key = entryKey(e);
  const at = stack.findIndex((x) => entryKey(x) === key);
  if (at >= 0) {
    memo.low = Math.min(memo.low, at);
    return { ok: false, reason: 'loop', detail: `the next hop${hopText(e)} resolves through itself` };
  }
  const cached = memo.res.get(key);
  if (cached) return cached;
  memo.work++;
  const outer = memo.low;
  memo.low = Infinity;
  const r = resolveCore(model, e, ctx, stack, memo);
  // (a result that referred to no route above this one is the same wherever it is asked for)
  if (memo.low >= stack.length) {
    memo.res.set(key, r);
    memo.low = outer;
  } else memo.low = Math.min(outer, memo.low);
  return r;
}

function resolveCore(model: Model, e: RibEntry, ctx: RoutingCtx | undefined, stack: RibEntry[], memo: ResolveMemo): Resolution {
  resolveStats.evaluations++;
  if (e.kind === 'connected') {
    const iface = e.iface as string;
    return isUp(model, ctx, e.device, iface) ? { ok: true, hops: [{ iface }], recursive: false } : { ok: false, reason: 'down', detail: `${iface} is down` };
  }
  if (e.blackhole) return { ok: false, reason: 'blackhole', detail: 'a blackhole route drops the traffic' };
  const conn = memoConn(model, e.device, ctx, memo).filter((c) => c.vrf === e.vrf);
  if (e.via && conn.some((c) => compareAddr(c.addr, e.via as IpAddr) === 0)) {
    return { ok: false, reason: 'self', detail: `${formatAddr(e.via)} is an address of ${e.device} itself` };
  }
  if (e.iface !== undefined) {
    const iface = e.iface;
    if (!isUp(model, ctx, e.device, iface)) return { ok: false, reason: 'down', detail: `exit interface ${iface} is down` };
    if (!e.via) return { ok: true, hops: [{ iface }], recursive: false };
    const own = memoConn(model, e.device, ctx, memo).filter((c) => c.iface === iface);
    // (a link-local next hop, fe80::/10, is on the exit interface's link whatever its prefixes: a router's address in router discovery)
    const ll = e.via.version === 6 && e.via.bytes[0] === 0xfe && (e.via.bytes[1] & 0xc0) === 0x80;
    if (own.length && !ll && !own.some((c) => inPrefix(c.net, e.via as IpAddr) || sameAddr(c.peer, e.via))) {
      return { ok: false, reason: 'unresolved', detail: `${formatAddr(e.via)} is not in a network of ${iface} (${own.map((c) => prefixText(c.net)).join(', ')})` };
    }
    return { ok: true, hops: [{ iface, gateway: e.via }], recursive: false };
  }
  const via = e.via as IpAddr;
  // directly connected: the longest connected network holding the next hop (an interface that is down gives none)
  const direct = conn.filter((c) => inPrefix(c.net, via) && isUp(model, ctx, e.device, c.iface));
  if (direct.length) {
    const best = Math.max(...direct.map((c) => c.net.prefix));
    const ifaces = Array.from(new Set(direct.filter((c) => c.net.prefix === best).map((c) => c.iface))).sort(cmpStr);
    return { ok: true, hops: ifaces.map((iface) => ({ iface, gateway: via })), recursive: false };
  }
  // recursively: through the route the table would use for the next hop, never this route itself
  const d = lookupWith(model, e.device, e.vrf, via, ctx, stack.concat(e), memo);
  if (d.kind === 'forward') return { ok: true, hops: d.hops.map((h) => ({ iface: h.iface, gateway: h.gateway || via })), recursive: true };
  if (d.kind === 'local') return { ok: false, reason: 'self', detail: `${formatAddr(via)} is an address of ${e.device} itself` };
  if (d.kind === 'blackhole') return { ok: false, reason: 'blackhole', detail: `the next hop ${formatAddr(via)} resolves to a blackhole route` };
  // (the routes that matched but could not be used say why: a loop or the depth limit is said as such, never as a missing route)
  const nested = d.unusable[0];
  if (!nested) return { ok: false, reason: 'unresolved', detail: `no route to the next hop ${formatAddr(via)} in ${vrfName(e.vrf)}` };
  if (nested.reason === 'loop' || nested.reason === 'too-deep') return { ok: false, reason: nested.reason, detail: nested.detail };
  return { ok: false, reason: 'unresolved', detail: `no usable route to the next hop ${formatAddr(via)} in ${vrfName(e.vrf)} (${nested.detail})` };
}

/** Resolve a route of the model (its next hop; see resolveEntry). */
export function resolveRoute(model: Model, r: Route, ctx?: RoutingCtx): Resolution {
  const e = staticEntry(r);
  if (!e) return { ok: false, reason: 'unresolved', detail: 'the route cannot be read' };
  return resolveEntry(model, e, ctx);
}

// ------------------------------------------------------------- decisions

export interface DecisionHop extends NextHop {
  /** the table entry that gives this hop */
  entry: RibEntry;
}

/** What a device does with traffic to one destination. */
export interface Decision {
  /**
   * forward: out of `hops` (several: equal-cost multipath);
   * local: the destination is an address of the device itself;
   * blackhole: the selected route drops it;
   * none: no usable route.
   */
  kind: 'forward' | 'local' | 'blackhole' | 'none';
  /** the selected entries (empty for local and none) */
  entries: RibEntry[];
  hops: DecisionHop[];
  /** entries that would match but are not usable, with the reason (for explanations) */
  unusable: Array<{ entry: RibEntry; detail: string; reason?: ResolveFailure }>;
  /** more equal-cost next hops than the device uses: `max` of `of` kept (the first in the table's order) */
  capped?: { max: number; of: number };
  /** none, because platforms differ here: what it depends on, in words */
  undecided?: string;
}

/** Of the VRFs that have a route to a destination, those a device sends its own traffic in when nothing names one: not by a route that is only imported there. */
export const ownWays = (vrfs: string[], decision: (vrf: string) => Decision): string[] => vrfs.filter((v) => !decision(v).entries.some((e) => e.leak));

/** The address is one of the device's own, in another VRF than the one asked: whether the device answers there, platforms decide differently. */
export function ownInOtherVrf(device: string, address: string, vrf: string, owner: string): string {
  return `${address} is an address of ${device} itself in ${vrfName(owner)}, asked for in ${vrfName(vrf)}: an imported route leads to the network behind it, and whether the device itself answers depends on the platform`;
}

/** The forwarding decision of `device` in `vrf` for `dest`. */
export const lookup = (model: Model, device: string, vrf: string, dest: IpAddr, ctx?: RoutingCtx): Decision => decide(model, device, vrf, dest, ctx, newMemo());

/**
 * The decisions of several VRFs of one device for one destination, each made when it is asked for, once. They share the
 * tables they read: VRFs that import each other's routes each need all of them.
 */
export function lookups(model: Model, device: string, dest: IpAddr, ctx?: RoutingCtx): (vrf: string) => Decision {
  const { rib, conn, found } = newMemo();
  const made = new Map<string, Decision>();
  return (vrf) => {
    let d = made.get(vrf);
    if (!d) made.set(vrf, (d = decide(model, device, vrf, dest, ctx, { ...newMemo(), rib, conn, found })));
    return d;
  };
}

function decide(model: Model, device: string, vrf: string, dest: IpAddr, ctx: RoutingCtx | undefined, memo: ResolveMemo): Decision {
  const d = lookupWith(model, device, vrf, dest, deviceCtx(ctx, device), [], memo);
  // a router spreads over at most its maximum paths (the first ones in the table's order, as the simulation forwards)
  const max = d.kind === 'forward' ? maxPathsOf(model, device, ctx) : 0;
  if (d.kind !== 'forward' || d.hops.length <= max) return d;
  const hops = d.hops.slice(0, max);
  return { ...d, hops, entries: d.entries.filter((e) => hops.some((h) => h.entry === e)), capped: { max, of: d.hops.length } };
}

function lookupWith(model: Model, device: string, vrf: string, dest: IpAddr, ctx: RoutingCtx | undefined, stack: RibEntry[], memo: ResolveMemo): Decision {
  const none: Decision = { kind: 'none', entries: [], hops: [], unusable: [] };
  if (memoConn(model, device, ctx, memo).some((c) => c.vrf === vrf && compareAddr(c.addr, dest) === 0 && isUp(model, ctx, device, c.iface))) {
    return { kind: 'local', entries: [], hops: [], unusable: [] };
  }
  // resolving a next hop (stack not empty): default routes don't count
  const covers = (net: IpPrefix): boolean => inPrefix(net, dest) && (!stack.length || net.prefix > 0);
  const table = (v: string): RibEntry[] => memoRib(model, device, v, ctx, memo);
  const matching = table(vrf).filter((e) => covers(e.net)).concat(importedRoutes(model, device, vrf, table, covers, stack.length ? undefined : memo.found));
  // longest prefix first; within one prefix by distance and metric (the table's order)
  const byLen = matching.slice().sort((a, b) => b.net.prefix - a.net.prefix || compareEntries(a, b));
  const unusable: Array<{ entry: RibEntry; detail: string; reason?: ResolveFailure }> = [];
  let i = 0;
  while (i < byLen.length) {
    const len = byLen[i].net.prefix;
    const group: RibEntry[] = [];
    while (i < byLen.length && byLen[i].net.prefix === len) group.push(byLen[i++]);
    // usable entries of this prefix: blackholes always, others while their next hop resolves
    const usable: Array<{ e: RibEntry; res: Resolution | null }> = [];
    for (const e of group) {
      if (e.blackhole) {
        usable.push({ e, res: null });
        continue;
      }
      const res = resolveEntry(model, e, ctx, stack, memo);
      if (res.ok) usable.push({ e, res });
      else unusable.push({ entry: e, detail: res.detail, reason: res.reason });
    }
    if (!usable.length) continue;
    const used = preferred(usable.map((u) => u.e));
    const chosen = usable.filter((u) => used.indexOf(u.e) >= 0);
    const leak = chosen[0].e.leak;
    if (leak && memoConn(model, device, ctx, memo).some((c) => c.vrf === leak.vrf && compareAddr(c.addr, dest) === 0 && isUp(model, ctx, device, c.iface))) {
      return { ...none, unusable, undecided: ownInOtherVrf(device, formatAddr(dest), vrf, leak.vrf) };
    }
    // a blackhole among the best drops the traffic (a black hole can't share a destination)
    if (chosen.some((u) => u.e.blackhole)) return { kind: 'blackhole', entries: chosen.filter((u) => u.e.blackhole).map((u) => u.e), hops: [], unusable };
    const hops: DecisionHop[] = [];
    for (const u of chosen) {
      for (const h of (u.res as { ok: true; hops: NextHop[] }).hops) {
        if (!hops.some((x) => x.iface === h.iface && sameAddr(x.gateway, h.gateway))) hops.push({ ...h, entry: u.e });
      }
    }
    hops.sort((a, b) => cmpStr(a.iface, b.iface) || (a.gateway && b.gateway ? compareAddr(a.gateway, b.gateway) : a.gateway ? 1 : b.gateway ? -1 : 0));
    return { kind: 'forward', entries: chosen.map((u) => u.e), hops, unusable };
  }
  return { ...none, unusable };
}

function sameAddr(a: IpAddr | undefined, b: IpAddr | undefined): boolean {
  return a === b || (!!a && !!b && compareAddr(a, b) === 0);
}

// --------------------------------------------------------- dynamic routes

function lookupProtocolLabel(model: Model, id: string): string {
  const s = model.services.get(id);
  return s ? s.label : id;
}

/** The protocols whose relations are routing adjacencies (base protocol ids). */
export const ROUTING_PROTOCOLS: readonly string[] = ['bgp', 'eigrp', 'isis', 'ospf', 'rip'];

const IGP_DISTANCE: { [p: string]: number } = { eigrp: 90, ospf: 110, isis: 115, rip: 120 };
const EBGP_DISTANCE = 20;
/** An external EIGRP route's distance (one redistributed into EIGRP: Cisco's 170). */
const EIGRP_EXTERNAL_DISTANCE = 170;
const IBGP_DISTANCE = 200;

/** The value of a protocol parameter for one endpoint device: `key.<device>`, else the single `key` (undefined when neither). */
export function relParam(r: Relation, key: string, device: string): string | undefined {
  const own = r.attrs.find(([k]) => k === key + '.' + device);
  if (own) return own[1];
  const one = r.attrs.find(([k]) => k === key);
  return one ? one[1] : undefined;
}

/** "300ms", "1s", "1.5", "40" → ms (a bare number in `unit`); null when it isn't one. */
export function parseDuration(text: string, unit: 'ms' | 's'): number | null {
  const m = /^\s*([0-9]+(?:\.[0-9]+)?)\s*(ms|s|sec|min|m|h)?\s*$/i.exec(text);
  if (!m) return null;
  const n = Number(m[1]);
  const u = (m[2] || unit).toLowerCase();
  return Math.round(u === 'ms' ? n : u === 'min' || u === 'm' ? n * 60000 : u === 'h' ? n * 3600000 : n * 1000);
}

/** An OSPF area as a number: "0", "0.0.0.0" and "10" / "0.0.0.10" compare equal. */
export function areaKey(s: string): string {
  const a = parsePrefix(s.trim(), false);
  if (a && a.version === 4 && s.indexOf('/') < 0) return String(Number(addrBig(a)));
  return /^[0-9]+$/.test(s.trim()) ? String(Number(s.trim())) : s.trim().toLowerCase();
}

/** An IS-IS router's identity from its NET (area.system-id.selector: "49.0001.1921.6800.1001.00") and its level; sys '' without a NET. */
export interface IsisIdentity {
  sys: string;
  area: string;
  level: 'level-1' | 'level-2' | 'level-1-2';
}

export function isisNet(d: Device | undefined): IsisIdentity {
  const svc = d ? d.services.find((x) => x.id === 'isis') : undefined;
  const parts = (svc ? svc.values.get('net') || '' : '').trim().toLowerCase().split('.');
  const lv = svc ? svc.values.get('level') : undefined;
  const level = lv === 'level-1' || lv === 'level-1-2' ? lv : 'level-2';
  // a NET: an area of one or more fields, a six-byte system ID (three fields), the selector
  if (parts.length >= 5) return { sys: parts.slice(-4, -1).join('.'), area: parts.slice(0, -4).join('.'), level };
  return { sys: '', area: '', level };
}

/** Why two IS-IS routers' IIHs make no adjacency (ISO 10589 §8.4): no level in common, level 1 only across areas, the same system ID; '' when they can. */
export function isisRefusal(me: IsisIdentity, d: { sys?: string; area?: string; level?: string }): string {
  if (d.sys === me.sys) return `the same system ID ${me.sys} (a duplicate system ID)`;
  const l1 = (x: string | undefined): boolean => x === 'level-1' || x === 'level-1-2';
  const l2 = (x: string | undefined): boolean => x === 'level-2' || x === 'level-1-2';
  if (l2(me.level) && l2(d.level)) return '';
  if (l1(me.level) && l1(d.level)) return d.area === me.area ? '' : `level 1 only, and area ${d.area} there, ${me.area} here`;
  return `no level in common (${d.level} there, ${me.level} here)`;
}

/** An OSPF end's network type: the relation's `network-type`, else point-to-point on a tunnel interface, else broadcast. */
export function ospfNetworkType(model: Model, r: Relation, dev: string): string {
  const v = (relParam(r, 'network-type', dev) || '').trim().toLowerCase().replace(/[\s_]+/g, '-');
  if (v === 'point-to-point' || v === 'non-broadcast' || v === 'point-to-multipoint' || v === 'broadcast') return v;
  const ep = r.endpoints.find((e) => e.device === dev && e.iface !== undefined);
  const i = ep ? model.index.interfaces.get(dev + ':' + ep.iface) : undefined;
  return i && i.type === 'tunnel' ? 'point-to-point' : 'broadcast';
}

/**
 * Do two ends' OSPF network types describe their link alike in the router
 * LSAs? Broadcast and non-broadcast both make it a transit network,
 * point-to-point and point-to-multipoint both point-to-point links. A
 * multi-access type against a point-to-point one does not: the Hellos
 * match (the type is not in them) and the adjacency forms, but SPF's
 * two-way check fails (RFC 2328 §12.4.1, §16.1) — no routes over it, as
 * on real routers.
 */
export function ospfTypesAgree(a: string, b: string): boolean {
  const multi = (t: string): boolean => t === 'broadcast' || t === 'non-broadcast';
  return multi(a) === multi(b);
}

/** OSPF's Hello parameters of one end of a relation (RFC 2328 §10.5): its area, hello and dead interval (4 × hello unless written) in ms. */
function ospfHelloParams(r: Relation, dev: string): { area: string; hello: number; dead: number } {
  const hello = parseDuration(relParam(r, 'hello', dev) || '', 's') || 10000;
  const dead = parseDuration(relParam(r, 'dead', dev) || '', 's') || 4 * hello;
  return { area: areaKey(relParam(r, 'area', dev) || '0'), hello, dead };
}

/**
 * OSPFv2's Network Mask check (RFC 2328 §10.5): on an IPv4 network that is
 * not point-to-point, the two ends' prefix lengths on their common network
 * must be the same; '' when they are (or it does not apply).
 */
function ospfPassiveRefusal(model: Model, a: Adjacency): string {
  for (const [dev, iface] of [[a.from, a.iface], [a.to, a.peerIface]] as const) if (ospfPassive(model, dev, iface)) return ospfPassiveText(dev, iface as string);
  return '';
}

/** Is an interface passive for OSPF (`protocols.ospf.passive`): its network is announced, no Hello is sent or taken there. The path trace and the simulation ask here. */
export function ospfPassive(model: Model, device: string, iface: string | undefined): boolean {
  const s = iface !== undefined ? ifaceServiceOf(model.index.interfaces.get(device + ':' + iface), 'ospf') : undefined;
  return !!s && s.values.get('passive') === 'true';
}
export const ospfPassiveText = (device: string, iface: string): string => `OSPF is passive on ${device}:${iface}: no Hello is sent or taken there`;

/** The MTU an interface sends with when it is written: its own, else (a VLAN interface, an aggregate, a subinterface) the smallest of its ports'. */
export function statedMtu(model: Model, device: string, iface: string): number | undefined {
  const i = model.index.interfaces.get(device + ':' + iface);
  if (!i || i.mtu !== undefined) return i ? i.mtu : undefined;
  const parent = subinterfaceParent(model, i);
  const ports = i.members.length ? i.members : parent !== undefined ? [parent] : i.type === 'virtual' ? interfaceVlanPorts(model, i).map((p) => p.iface) : [];
  let m: number | undefined;
  for (const p of ports) {
    const x = model.index.interfaces.get(device + ':' + p);
    if (x && x.mtu !== undefined) m = m === undefined ? x.mtu : Math.min(m, x.mtu);
  }
  return m;
}

/** The MTU a DBD carries where the model writes none: the simulation's default (the `mtu` parameter). */
const DEFAULT_MTU = 1500;

/**
 * Two OSPF ends with different interface MTUs: the one with the smaller MTU rejects the other's DBD (RFC 2328 §10.6),
 * and the adjacency stays in ExStart. Where one end writes no MTU, the default is assumed for it, and the text says so;
 * where neither does, there is nothing to compare.
 */
function ospfMtuRefusal(model: Model, a: Adjacency): string {
  if (!a.iface) return '';
  const x = statedMtu(model, a.from, a.iface);
  const y = statedMtu(model, a.to, a.peerIface);
  if (x === undefined && y === undefined) return '';
  const mx = x !== undefined ? x : DEFAULT_MTU;
  const my = y !== undefined ? y : DEFAULT_MTU;
  if (mx === my) return '';
  const say = (dev: string, i: string, m: number, own: boolean): string => `${m} on ${dev}:${i}${own ? '' : ' (not written: the default is assumed)'}`;
  return `OSPF MTU ${say(a.from, a.iface, mx, x !== undefined)}, ${say(a.to, a.peerIface, my, y !== undefined)}: ${mx < my ? a.from : a.to} rejects the other’s database description, and the adjacency stays in ExStart`;
}

function ospfMaskRefusal(model: Model, r: Relation, a: Adjacency): string {
  if (a.via.version !== 4 || !a.iface) return '';
  if (ospfNetworkType(model, r, a.from) === 'point-to-point' || ospfNetworkType(model, r, a.to) === 'point-to-point') return '';
  const mine = connectedOf(model, a.from).find((c) => c.iface === a.iface && inPrefix(c.net, a.via));
  const theirs = connectedOf(model, a.to).find((c) => c.iface === a.peerIface && compareAddr(c.addr, a.via) === 0);
  if (!mine || !theirs || mine.net.prefix === theirs.net.prefix) return '';
  return `OSPF network mask /${mine.net.prefix} on ${a.from}, /${theirs.net.prefix} on ${a.to}: their Hellos are discarded`;
}

/**
 * Why a routing protocol refuses the adjacency of a relation between two of
 * its devices, as the simulation does from their Hellos or OPENs; '' when
 * nothing written in the model does: OSPF's area, hello and dead interval
 * (RFC 2328 §10.5), IS-IS's levels, areas and system IDs (ISO 10589 §8.4),
 * EIGRP's AS number (RFC 7868 §5.3.1), BGP's peer AS (RFC 4271 §6.2);
 * the interfaces' MTU and mask are compared once the ends' interfaces are
 * known (ospfMtuRefusal, ospfMaskRefusal). The
 * simulation's own timer parameters (a device's `simulation:` block, the
 * simulation-wide values) are not read here.
 */
/**
 * The two ends' authentication of a routing relation (OSPF, IS-IS, BGP: `auth`, `auth-key`, `auth-key-id` and BGP's
 * `ttl-security`, model/services.ts): '' when they agree, else why the adjacency or session is refused. Compared by
 * the mode, the key's reference text and the key id — never a value (a key is a reference only). Not written on
 * either end: none. One end's GTSM alone fails the session (the other sends with TTL 1, or drops TTL 255's replies).
 * The simulation's Hellos and OPENs refuse by the same rule (sim/proto-routing.ts).
 */
export function authRefusal(r: Relation, protocol: string, a: string, b: string): string {
  const side = (d: string): { mode: string; key: string; id: string } => ({ mode: (relParam(r, 'auth', d) || 'none').trim(), key: (relParam(r, 'auth-key', d) || '').trim(), id: (relParam(r, 'auth-key-id', d) || '').trim() });
  const x = side(a);
  const y = side(b);
  const name = protocol === 'bgp' ? 'BGP' : protocol === 'isis' ? 'IS-IS' : 'OSPF';
  const what = protocol === 'bgp' ? 'the session’s TCP segments are dropped' : 'their Hellos are discarded';
  if (x.mode !== y.mode) return `${name} authentication mismatch: ${x.mode} on ${a}, ${y.mode} on ${b} — ${what}`;
  if (x.mode !== 'none') {
    if (!x.key || !y.key) return `${name} authentication ${x.mode} without a key on ${!x.key ? a : b} — ${what}`;
    if (x.key !== y.key) return `${name} authentication mismatch: ${a} uses the key ${x.key}, ${b} ${y.key} — ${what}`;
    if (x.id !== y.id) return `${name} authentication mismatch: key ID ${x.id || '(none)'} on ${a}, ${y.id || '(none)'} on ${b} — ${what}`;
  }
  if (protocol === 'bgp') {
    const ga = relParam(r, 'ttl-security', a);
    const gb = relParam(r, 'ttl-security', b);
    if ((ga === undefined) !== (gb === undefined)) return `BGP TTL security (GTSM) on ${ga !== undefined ? a : b} only: the other end's packets arrive with a TTL it refuses — the session doesn't come up`;
  }
  return '';
}

export function adjacencyRefusal(model: Model, r: Relation, protocol: string, a: string, b: string): string {
  const da = model.index.devices.get(a);
  const db = model.index.devices.get(b);
  if (protocol === 'ospf' || protocol === 'isis' || protocol === 'bgp') {
    const au = authRefusal(r, protocol, a, b);
    if (au) return au;
  }
  if (protocol === 'ospf') {
    const x = ospfHelloParams(r, a);
    const y = ospfHelloParams(r, b);
    const sec = (ms: number): string => `${ms / 1000} s`;
    if (x.area !== y.area) return `OSPF area ${x.area} on ${a}, ${y.area} on ${b}: their Hellos are discarded`;
    if (x.hello !== y.hello) return `OSPF hello interval ${sec(x.hello)} on ${a}, ${sec(y.hello)} on ${b}: their Hellos are discarded`;
    if (x.dead !== y.dead) return `OSPF dead interval ${sec(x.dead)} on ${a}, ${sec(y.dead)} on ${b}: their Hellos are discarded`;
    const ta = ospfNetworkType(model, r, a);
    const tb = ospfNetworkType(model, r, b);
    if (!ospfTypesAgree(ta, tb)) return `OSPF network type ${ta} on ${a}, ${tb} on ${b}: the adjacency forms, but their router LSAs disagree (SPF's two-way check fails)`;
  } else if (protocol === 'isis') {
    const x = isisNet(da);
    const y = isisNet(db);
    const why = x.sys && y.sys ? isisRefusal(x, y) : '';
    if (why) return `IS-IS between ${a} and ${b}: ${why}`;
  } else if (protocol === 'eigrp') {
    const x = eigrpAsn(da);
    const y = eigrpAsn(db);
    if (x !== undefined && y !== undefined && x !== y) return `EIGRP AS ${x} on ${a}, AS ${y} on ${b}: they are no neighbours`;
  } else if (protocol === 'bgp') {
    const ibgp = normalizeProtocol(r.protocol) === 'ibgp';
    for (const [me, peer] of [[a, b], [b, a]]) {
      const own = bgpAsn(model.index.devices.get(me));
      const theirs = bgpAsn(model.index.devices.get(peer));
      const v = relParam(r, 'peer-as', me);
      const expect = v !== undefined && /^\s*[0-9]+\s*$/.test(v) ? Number(v) : ibgp ? own : theirs;
      if (theirs !== undefined && expect !== undefined && expect !== theirs) return `BGP: ${me} expects ${peer} in AS ${expect}, but its OPEN says AS ${theirs} (Bad Peer AS)`;
    }
  }
  return '';
}

/** The routing protocol of a relation ("ospf", "bgp" …), or null when it is not one. */
export function routingProtocol(model: Model, r: Relation): string | null {
  const base = protocolBase(model.protocols, r.protocol);
  return ROUTING_PROTOCOLS.indexOf(base) >= 0 ? base : null;
}

/** One direction of a routing adjacency: what `from` learns from `to` and how it reaches it. */
export interface Adjacency {
  relation: string;
  protocol: string;
  from: string;
  to: string;
  /** the VRF of each side ('' the default table) */
  fromVrf: string;
  toVrf: string;
  /** the interface of `from` towards the neighbour (none: a BGP session to an address that is not on a shared network, resolved through the table) */
  iface?: string;
  /** the neighbour's address the routes point to, and its interface */
  via: IpAddr;
  peerIface: string;
  cost: number;
  distance: number;
  /** the relation writes its distance (else the protocol's default) */
  distanceSet?: boolean;
  /** BGP: an external session (the two ends in different ASes) */
  ebgp?: boolean;
  /** iBGP route reflection (RFC 4456): `to` is a route-reflector client of `from` (`rr-client.<from>: true`), and `from` one of `to` */
  toIsClient?: boolean;
  fromIsClient?: boolean;
  /** EIGRP: the bandwidth (kbit/s) and delay (tens of µs) of `from`'s interface towards the neighbour (RFC 7868 §5.6) */
  eigrp?: EigrpHop;
}

/** What a hop adds to an EIGRP route: its interface's bandwidth (kbit/s, the minimum counts) and delay (tens of microseconds, summed). */
export interface EigrpHop {
  bw: number;
  delay: number;
}

/** An adjacency of the model that can't form: the two have no network in common (or an interface is down). */
export interface MissingAdjacency {
  relation: string;
  protocol: string;
  from: string;
  to: string;
  detail: string;
  /** what is behind it: the protocol is off at an end, what the ends say refuses it, or no address of one is on a network of the other */
  kind: 'off' | 'refused' | 'unconnected';
}

interface DynState {
  adjacencies: Adjacency[];
  missing: MissingAdjacency[];
  /** "device\0vrf" -> entries */
  entries: Map<string, RibEntry[]>;
  /** "protocol|device\0vrf" -> what that router originates into the protocol (by prefix) */
  originated: Map<string, Map<string, DynRoute>>;
}

const NO_CTX: RoutingCtx = {};
const dynCache = new WeakMap<Model, WeakMap<RoutingCtx, DynState>>();

function dynState(model: Model, ctx: RoutingCtx | undefined): DynState {
  let byCtx = dynCache.get(model);
  if (!byCtx) dynCache.set(model, (byCtx = new WeakMap()));
  const key = ctx || NO_CTX;
  let st = byCtx.get(key);
  if (!st) byCtx.set(key, (st = computeDynamic(model, ctx)));
  return st;
}

/**
 * What a router originates into a routing protocol in a VRF in a state:
 * its connected networks, or its policy's `advertise`, `redistribute` and
 * `default_route` (redistributed routes as the router has them there).
 */
export function originatedRoutes(model: Model, device: string, vrf: string, protocol: string, ctx?: RoutingCtx): Array<{ net: IpPrefix; origin: RouteOrigin }> {
  const m = dynState(model, deviceCtx(ctx, device)).originated.get(protocol + '|' + device + '\0' + vrf);
  return m ? Array.from(m.values()).map((r) => ({ net: r.net, origin: r.origin })) : [];
}

/** The routing adjacencies of the model (one per direction) and those that can't form, sorted. */
export function routingAdjacencies(model: Model, ctx?: RoutingCtx): { adjacencies: Adjacency[]; missing: MissingAdjacency[] } {
  const st = dynState(model, ctx);
  return { adjacencies: st.adjacencies, missing: st.missing };
}

/** The routes a device learns over its adjacencies in one VRF (see the module comment), sorted. */
export function dynamicEntries(model: Model, device: string, vrf: string, ctx?: RoutingCtx): RibEntry[] {
  return dynState(model, deviceCtx(ctx, device)).entries.get(device + '\0' + vrf) || [];
}

/** How `from` reaches its neighbour `to` over a relation; a string says why it can't. */
function adjacencyHop(model: Model, r: Relation, protocol: string, from: string, to: string, ctx: RoutingCtx | undefined): Adjacency | string {
  const ifacesOf = (dev: string): string[] | null => {
    const eps = r.endpoints.filter((e) => e.device === dev);
    if (eps.some((e) => e.iface === undefined)) return null;
    return eps.map((e) => e.iface as string).sort(cmpStr);
  };
  const aIfs = ifacesOf(from);
  const bIfs = ifacesOf(to);
  // BGP: the address each end peers with, when the relation writes one (bgpPeerWritten)
  const toAddr = protocol === 'bgp' ? bgpPeerWritten(model, r, from, to) : null;
  const fromAddr = protocol === 'bgp' ? bgpPeerWritten(model, r, to, from) : null;
  const meant = (want: IpAddr | null, c: Connected): boolean => !want || compareAddr(want, c.addr) === 0;
  const overNets: IpPrefix[] = [];
  for (const o of r.over) {
    const n = model.index.networks.get(o);
    const p = n && n.cidr ? parsePrefix(n.cidr) : null;
    if (p) overNets.push(networkOf(p));
  }
  const written = relParam(r, 'cost', from);
  const own = written !== undefined && /^\s*[0-9]+\s*$/.test(written) && Number(written) >= 1 && Number(written) <= 4294967295 ? Number(written) : null;
  const costOf = (iface: string | undefined): number => (own !== null ? own : defaultCost(model, protocol, from, iface));
  const fa = model.index.devices.get(from);
  const fb = model.index.devices.get(to);
  const ownDistance = positiveInt(relParam(r, 'distance', from), 0, 255);
  // iBGP or eBGP: from the two devices' local AS numbers (an ibgp / ebgp relation says so itself)
  const asA = bgpAsn(fa);
  const asB = bgpAsn(fb);
  const ibgp = normalizeProtocol(r.protocol) === 'ibgp' || (normalizeProtocol(r.protocol) !== 'ebgp' && asA !== undefined && asA === asB);
  const distance = ownDistance || (protocol === 'bgp' ? (ibgp ? IBGP_DISTANCE : EBGP_DISTANCE) : IGP_DISTANCE[protocol]);
  const extra = (iface: string | undefined): { distanceSet?: boolean; ebgp?: boolean; eigrp?: EigrpHop; toIsClient?: boolean; fromIsClient?: boolean } => {
    const x: { distanceSet?: boolean; ebgp?: boolean; eigrp?: EigrpHop; toIsClient?: boolean; fromIsClient?: boolean } = {};
    if (ownDistance) x.distanceSet = true;
    if (protocol === 'bgp') {
      x.ebgp = !ibgp;
      if (ibgp && rrClient(r, from)) x.toIsClient = true;
      if (ibgp && rrClient(r, to)) x.fromIsClient = true;
    }
    // EIGRP: a written cost is the interface's delay (tens of µs, as Cisco's `delay`)
    if (protocol === 'eigrp') x.eigrp = own !== null ? { bw: eigrpHop(model, from, iface).bw, delay: own } : eigrpHop(model, from, iface);
    return x;
  };
  // a network both are connected to (in the relation's `over` first, then the longest prefix)
  type Cand = { a: Connected; b: Connected; over: boolean };
  const cands: Cand[] = [];
  let down = false;
  for (const a of connectedOf(model, from)) {
    if ((aIfs && aIfs.indexOf(a.iface) < 0) || !meant(fromAddr, a)) continue;
    for (const b of connectedOf(model, to)) {
      if ((bIfs && bIfs.indexOf(b.iface) < 0) || !meant(toAddr, b)) continue;
      if (!inPrefix(a.net, b.addr) || !inPrefix(b.net, a.addr)) continue;
      if (!isUp(model, ctx, from, a.iface) || !isUp(model, ctx, to, b.iface)) {
        down = true;
        continue;
      }
      cands.push({ a, b, over: overNets.some((p) => comparePrefix(p, a.net) === 0) });
    }
  }
  cands.sort((x, y) => Number(y.over) - Number(x.over) || y.a.net.prefix - x.a.net.prefix || cmpStr(x.a.iface, y.a.iface) || cmpStr(x.b.iface, y.b.iface) || compareAddr(x.b.addr, y.b.addr));
  if (cands.length) {
    const c = cands[0];
    return { relation: r.id, protocol, from, to, fromVrf: c.a.vrf, toVrf: c.b.vrf, iface: c.a.iface, via: c.b.addr, peerIface: c.b.iface, cost: costOf(c.a.iface), distance, ...extra(c.a.iface) };
  }
  // BGP may peer between addresses that are not on a shared network (loopbacks): the session's next hop resolves through the table
  if (protocol === 'bgp') {
    const peer = toAddr ? connectedOf(model, to).find((c) => isUp(model, ctx, to, c.iface) && (!bIfs || bIfs.indexOf(c.iface) >= 0) && meant(toAddr, c)) : bgpPeerAddress(model, to, bIfs, ctx);
    if (peer) {
      const fromVrf = aIfs && aIfs.length ? ifaceVrf(model, from, aIfs[0]) : '';
      return { relation: r.id, protocol, from, to, fromVrf, toVrf: peer.vrf, via: peer.addr, peerIface: peer.iface, cost: own !== null ? own : 1, distance, ...extra(undefined) };
    }
  }
  // IS-IS forms its adjacency on the link, whatever the addresses (its PDUs are frames): over an unnumbered interface (no
  // address of its own) its routes go out of it to the neighbour's own address (its router ID, else a loopback's); numbered
  // interfaces in different subnets have no IPv4 next hop for each other
  if (protocol === 'isis') {
    const hop = isisLinkHop(model, r, from, to, aIfs, bIfs, ctx);
    if (hop && typeof hop !== 'string') return { relation: r.id, protocol, from, to, fromVrf: ifaceVrf(model, from, hop.iface), toVrf: hop.peer.vrf, iface: hop.iface, via: hop.peer.addr, peerIface: hop.peerIface, cost: costOf(hop.iface), distance, ...extra(hop.iface) };
    if (typeof hop === 'string') return hop;
  }
  if (down) return `an interface between ${from} and ${to} is down`;
  const where = (dev: string, ifs: string[] | null): string => (ifs ? ifs.map((i) => dev + ':' + i).join(', ') : dev);
  return `${where(from, aIfs)} and ${where(to, bIfs)} have no network in common`;
}

/**
 * IS-IS's circuit between two routers: an interface of each (the relation's
 * endpoint interfaces when written) that one's frames reach — over their
 * cable or through the bridges between them (analysis/net.ts l2Domain: one
 * definition with the simulation), whatever their IP addresses; its two
 * interface ids, or null.
 */
export function isisCircuit(model: Model, from: string, to: string, aIfs: string[] | null, bIfs: string[] | null, ctx?: RoutingCtx): { a: string; b: string } | null {
  const net = netOf(model);
  const sa = net.devices.get(from);
  if (!sa) return null;
  const st = ctx && ctx.linkUp ? { cableUp: ctx.linkUp } : {};
  const own = Array.from(sa.l3.values()).filter((l) => l.kind !== 'loopback' && l.kind !== 'tunnel' && (!aIfs || aIfs.indexOf(l.id) >= 0)).sort((x, y) => cmpStr(x.id, y.id));
  for (const l of own) {
    const d = l2Domain(net, { dev: from, iface: l.id }, st);
    const hit = d.reached.filter((x) => x.dev === to && x.l3.kind !== 'loopback' && x.l3.kind !== 'tunnel' && (!bIfs || bIfs.indexOf(x.l3.id) >= 0)).sort((x, y) => cmpStr(x.l3.id, y.l3.id))[0];
    if (hit) return { a: l.id, b: hit.l3.id };
  }
  return null;
}

/**
 * IS-IS's IPv4 next hop over its circuit (isisCircuit) from an unnumbered
 * interface of `from`: the exit interface and the neighbour's own address.
 * The adjacency is one thing, a usable next hop another: it needs an
 * address of `from` for the interface to borrow (its ARP and its packets'
 * source) and one of the neighbour's; a string says why there is none;
 * null: no circuit (or numbered: the common subnet decides, elsewhere).
 */
function isisLinkHop(model: Model, r: Relation, from: string, to: string, aIfs: string[] | null, bIfs: string[] | null, ctx: RoutingCtx | undefined): { iface: string; peerIface: string; peer: Connected } | string | null {
  void r;
  const link = isisCircuit(model, from, to, aIfs, bIfs, ctx);
  if (!link || !isUp(model, ctx, from, link.a) || !isUp(model, ctx, to, link.b)) return null;
  if (connectedOf(model, from).some((c) => c.iface === link.a)) {
    return connectedOf(model, to).some((c) => c.iface === link.b)
      ? `the IS-IS adjacency over ${from}:${link.a} – ${to}:${link.b} has no IP next hop: the interfaces are numbered in different subnets`
      : null;
  }
  if (!connectedOf(model, from).some((c) => isUp(model, ctx, from, c.iface) && c.addr.version === 4))
    return `the IS-IS adjacency over ${from}:${link.a} – ${to}:${link.b} has no IP next hop: ${from} has no IPv4 address for its unnumbered ${link.a} to use`;
  const peer = connectedOf(model, to).filter((c) => isUp(model, ctx, to, c.iface) && c.addr.version === 4);
  const d = model.index.devices.get(to);
  const own = d && d.routerId && d.routerId.address ? parseAddress(d.routerId.address) : null;
  const byRid = own ? peer.find((c) => compareAddr(c.addr, own) === 0) : undefined;
  const loop = peer.find((c) => {
    const i = model.index.interfaces.get(to + ':' + c.iface);
    return !!i && i.type === 'loopback';
  });
  const p = byRid || loop || peer.find((c) => c.iface === link.b);
  return p ? { iface: link.a, peerIface: link.b, peer: p } : `the IS-IS adjacency over ${from}:${link.a} – ${to}:${link.b} has no IP next hop: ${to} has no IPv4 address`;
}

/** The address a BGP session to `device` is made to: its endpoint interface's address, else its BGP router ID or first loopback address, else (as the simulation's pairSides) the first address by interface, IPv4 before IPv6. */
function bgpPeerAddress(model: Model, device: string, ifaces: string[] | null, ctx: RoutingCtx | undefined): Connected | null {
  const conn = connectedOf(model, device).filter((c) => isUp(model, ctx, device, c.iface));
  if (ifaces) return conn.find((c) => ifaces.indexOf(c.iface) >= 0) || null;
  const d = model.index.devices.get(device);
  const own = routerIdFor(d, 'bgp');
  const rid = own && own.address ? parseAddress(own.address) : null;
  const byRid = rid ? conn.find((c) => compareAddr(c.addr, rid) === 0) : undefined;
  if (byRid) return byRid;
  const loop = conn.find((c) => {
    const i = model.index.interfaces.get(device + ':' + c.iface);
    return !!i && i.type === 'loopback';
  });
  if (loop) return loop;
  // (the first one whatever its state: a session is not moved to another address because an interface went down)
  const first = connectedOf(model, device).slice().sort((x, y) => x.addr.version - y.addr.version || cmpStr(x.iface, y.iface))[0];
  return first && isUp(model, ctx, device, first.iface) ? first : null;
}

/**
 * The address of `to` that `from` peers with, as the relation writes it (`peer-address`), or null: not written, or no
 * address of the other end there (a warning of the validation says so; the derived address then counts). The path trace,
 * the simulation's sessions and the device export ask here.
 */
export function bgpPeerWritten(model: Model, r: Relation, from: string, to: string): IpAddr | null {
  const v = relParam(r, 'peer-address', from);
  const a = v !== undefined ? parseAddress(v.trim()) : null;
  if (!a) return null;
  const eps = r.endpoints.filter((e) => e.device === to);
  return connectedOf(model, to).some((c) => compareAddr(c.addr, a) === 0 && eps.some((e) => e.iface === undefined || e.iface === c.iface)) ? a : null;
}

/** One end's BGP session as a configuration has it: the neighbour's address, the VRF it is asked in, and what else the address could be. */
export interface BgpNeighbour {
  address: string;
  vrf: string;
  /** the two ends are on a shared network (else the session is made through the routing table) */
  direct: boolean;
  /** the AS the device expects there: its `peer-as`, else its own (an ibgp relation), else the neighbour's; undefined when nothing says it */
  remoteAs?: number;
  /** further addresses of the neighbour the relation could mean, sorted */
  others: string[];
}

/** How `from` peers with `to` over a BGP relation, by the rule the path tracer uses (adjacencyHop); a string says why it can't. */
export function bgpNeighbour(model: Model, r: Relation, from: string, to: string): BgpNeighbour | string {
  const hop = adjacencyHop(model, r, 'bgp', from, to, undefined);
  if (typeof hop === 'string') return hop;
  const own = (dev: string): ((c: Connected) => boolean) => {
    const eps = r.endpoints.filter((e) => e.device === dev);
    return (c) => eps.some((e) => e.iface === undefined || e.iface === c.iface);
  };
  const mine = connectedOf(model, from).filter(own(from));
  const direct = hop.iface !== undefined;
  const others = bgpPeerWritten(model, r, from, to) ? [] : connectedOf(model, to)
    .filter(own(to))
    .filter((b) => (direct ? mine.some((a) => inPrefix(a.net, b.addr) && inPrefix(b.net, a.addr)) : b.iface === hop.peerIface))
    .filter((b) => compareAddr(b.addr, hop.via) !== 0)
    .map((b) => formatAddr(b.addr));
  const written = relParam(r, 'peer-as', from);
  const remoteAs = written !== undefined && /^\s*[0-9]+\s*$/.test(written) ? Number(written) : bgpAsn(model.index.devices.get(normalizeProtocol(r.protocol) === 'ibgp' ? from : to));
  return { address: formatAddr(hop.via), vrf: hop.fromVrf, direct, remoteAs, others: Array.from(new Set(others)).sort() };
}

/** The speed an interface is taken to run at when none is known (Cisco's GigabitEthernet bandwidth). */
export const DEFAULT_IFACE_BPS = 1e9;

/**
 * An interface's bandwidth in bit/s, as a router takes it for its metrics:
 * its cable's speed (the link's, else the slower of the ports' written
 * speeds); an aggregate the sum of its members'; null when none is
 * written (a VLAN interface, a tunnel, a port without a speed).
 */
export function ifaceBps(model: Model, device: string, iface: string | undefined): number | null {
  if (iface === undefined) return null;
  const i = model.index.interfaces.get(device + ':' + iface);
  if (i && i.members.length) {
    const m = i.members.map((x) => ifaceBps(model, device, x));
    return m.every((x) => x !== null) ? (m as number[]).reduce((a, b) => a + b, 0) : null;
  }
  const l = model.links.find((x) => (x.a.device === device && x.a.iface === iface) || (x.b.device === device && x.b.iface === iface));
  if (!l) return null;
  return effectiveLinkBps(l);
}

/** OSPF's reference bandwidth (100 Mbit/s, the default of Cisco IOS and Junos): an interface's cost is it ÷ the bandwidth, at least 1. */
export const OSPF_REFERENCE_BPS = 1e8;
/** A router's own reference bandwidth in bit/s (`protocols.ospf.reference_bandwidth`, Mbit/s), else the default. */
function ospfReference(model: Model, device: string): number {
  const s = serviceOf(model.index.devices.get(device), 'ospf');
  const v = s ? s.values.get('reference_bandwidth') : undefined;
  return v !== undefined ? Number(v) * 1e6 : OSPF_REFERENCE_BPS;
}
/** IS-IS's default metric of an interface (ISO 10589; Cisco, Junos). */
export const ISIS_DEFAULT_METRIC = 10;

/**
 * The default cost of an interface for a protocol, when nothing is
 * written: OSPF the reference bandwidth (the router's own, else 100 Mbit/s) ÷ its bandwidth (1 to 65535),
 * IS-IS 10, RIP a hop (1), BGP 1 (its tie-break, not a protocol metric);
 * EIGRP's own composite metric is computed from eigrpHop instead.
 */
export function defaultCost(model: Model, protocol: string, device: string, iface: string | undefined): number {
  if (protocol === 'ospf') return Math.min(65535, Math.max(1, Math.floor(ospfReference(model, device) / (ifaceBps(model, device, iface) || DEFAULT_IFACE_BPS))));
  if (protocol === 'isis') return ISIS_DEFAULT_METRIC;
  return 1;
}

/**
 * EIGRP's bandwidth and delay of an interface (RFC 7868 §5.6.2; the
 * defaults of Cisco IOS): its bandwidth in kbit/s, and a delay of 10 µs at
 * 1 Gbit/s and faster, 100 µs at 100 Mbit/s and faster, else 1000 µs.
 */
export function eigrpHop(model: Model, device: string, iface: string | undefined): EigrpHop {
  const bps = ifaceBps(model, device, iface) || DEFAULT_IFACE_BPS;
  return { bw: Math.max(1, Math.floor(bps / 1000)), delay: bps >= 1e9 ? 1 : bps >= 1e8 ? 10 : 100 };
}

/** EIGRP's classic composite metric with K1 = K3 = 1 (RFC 7868 §5.6.2.2): 256 × (10^7 ÷ the minimum bandwidth in kbit/s + the delays in tens of µs). */
export function eigrpMetric(h: EigrpHop): number {
  return 256 * (Math.floor(1e7 / h.bw) + h.delay);
}

/** The metric an OSPF router gives what it redistributes (an external type 2 route: Cisco's default 20, not raised along the way). */
export const OSPF_EXTERNAL_METRIC = 20;

function positiveInt(v: string | undefined, dflt: number, max: number): number {
  if (v === undefined || !/^\s*[0-9]+\s*$/.test(v)) return dflt;
  const n = Number(v);
  return n >= 1 && n <= max ? n : dflt;
}

/** A route as one router holds it for one protocol while routes propagate. */
interface DynRoute {
  net: IpPrefix;
  metric: number;
  /** the first adjacencies of every best chain (none: originated here) */
  via: Adjacency[];
  asPath: number[];
  localPref: number;
  origin: RouteOrigin;
  /** the policy decisions on its way */
  policy: string[];
  /** a link-state import filter refused it here: it is flooded on, not installed */
  notInstalled?: string;
  /** EIGRP: the minimum bandwidth and the summed delay so far (the metric is computed from them) */
  eigrp?: EigrpHop;
  /** OSPF: an external type 2 route (redistributed): its metric stays, `fwd` is the cost of the way to its origin */
  ext2?: boolean;
  fwd?: number;
  /**
   * BGP, a route a reflector passed on (RFC 4456 §8): ORIGINATOR_ID (the
   * device that brought it into the AS), CLUSTER_LIST (the clusters it
   * crossed, nearest first: each reflector's BGP Identifier) and its next
   * hop, unchanged by the reflector (the originator's address as the first
   * reflector learned it)
   */
  originator?: string;
  clusters?: string[];
  nextHop?: IpAddr;
}

/** The policy of a device's routing protocol (none written: none). */
function policyOf(model: Model, device: string, protocol: string): RoutingPolicy | undefined {
  const d = model.index.devices.get(device);
  const svc = d ? d.services.find((x) => x.id === protocol) : undefined;
  return svc ? svc.policy : undefined;
}

/**
 * A device's BGP Identifier as the simulation's OPEN carries it: its BGP
 * (or shared) router ID, else its highest loopback IPv4 address, else its
 * highest IPv4 address; null without any.
 */
export function bgpIdentifier(model: Model, device: string): IpAddr | null {
  const own = routerIdFor(model.index.devices.get(device), 'bgp');
  const rid = own && own.address ? parseAddress(own.address) : null;
  if (rid && rid.version === 4) return rid;
  const v4 = connectedOf(model, device).filter((c) => c.addr.version === 4);
  const isLoop = (c: Connected): boolean => {
    const i = model.index.interfaces.get(device + ':' + c.iface);
    return !!i && i.type === 'loopback';
  };
  const pick = (l: Connected[]): IpAddr | null => (l.length ? l.map((c) => c.addr).sort(compareAddr)[l.length - 1] : null);
  return pick(v4.filter(isLoop)) || pick(v4.filter((c) => !isLoop(c)));
}

/**
 * Is the other end of a BGP relation a route-reflector client of `device`
 * (RFC 4456)? Written on the reflector's side: `rr-client: {<reflector>:
 * true}`, as a reflector's configuration names its clients.
 */
export function rrClient(r: Relation, device: string): boolean {
  return (relParam(r, 'rr-client', device) || '').trim().toLowerCase() === 'true';
}

/**
 * A `cluster-id` value (RFC 4456 §7): an IPv4-style dotted quad or a 32-bit
 * number, as the dotted quad it stands for; null when it is neither.
 */
export function parseClusterId(text: string): string | null {
  const t = text.trim();
  if (/^\d{1,10}$/.test(t)) {
    const n = Number(t);
    if (n > 4294967295) return null;
    return [n >>> 24, (n >>> 16) & 255, (n >>> 8) & 255, n & 255].join('.');
  }
  const a = parseAddress(t);
  return a && a.version === 4 && /^\d{1,3}(\.\d{1,3}){3}$/.test(t) ? formatAddr(a) : null;
}

/**
 * The cluster ID a reflector writes into CLUSTER_LIST (RFC 4456 §7): its
 * `cluster-id` (written on the reflector's side of a BGP relation, like
 * `rr-client`), else its BGP Identifier. Reflectors that share one are
 * redundant members of one cluster. Several different values on one reflector
 * (the check `bgp-cluster-id` reports it) resolve to the lowest.
 */
export function clusterIdOf(model: Model, device: string): string | null {
  let best: IpAddr | null = null;
  for (const r of model.relations) {
    if (routingProtocol(model, r) !== 'bgp') continue;
    const v = relParam(r, 'cluster-id', device);
    const id = v === undefined ? null : parseClusterId(v);
    const a = id ? parseAddress(id) : null;
    if (a && (!best || compareAddr(a, best) < 0)) best = a;
  }
  const own = best || bgpIdentifier(model, device);
  return own ? formatAddr(own) : null;
}

/**
 * Is `a` a better BGP / IGP route than `b` (-1), as good (0), or worse (1)?
 * An IGP: the lower metric; equal ones are both used (equal-cost multipath).
 * BGP picks one best path (RFC 4271 §9.1.2.2; no multipath, as routers do
 * by default): the higher local preference, the shorter AS path, a route
 * from an eBGP peer over one from an iBGP peer, the lower cost of the way
 * (the IGP cost to the next hop), then the lower BGP Identifier of the
 * peer (a reflected route's ORIGINATOR_ID instead, RFC 4456 §9), the
 * shorter CLUSTER_LIST, then the lower peer address. (Origin and MED are
 * not modeled: all equal.)
 */
function rank(protocol: string, a: DynRoute, b: DynRoute, bgpId?: (dev: string) => IpAddr | null): number {
  if (protocol === 'bgp') {
    if (a.localPref !== b.localPref) return a.localPref > b.localPref ? -1 : 1;
    if (a.asPath.length !== b.asPath.length) return a.asPath.length < b.asPath.length ? -1 : 1;
    const ea = !!a.via[0] && !!a.via[0].ebgp;
    const eb = !!b.via[0] && !!b.via[0].ebgp;
    if (ea !== eb) return ea ? -1 : 1;
    if (a.metric !== b.metric) return a.metric < b.metric ? -1 : 1;
    if (a.via[0] && b.via[0] && bgpId) {
      const ia = bgpId(a.originator || a.via[0].to);
      const ib = bgpId(b.originator || b.via[0].to);
      const c = ia && ib ? compareAddr(ia, ib) : 0;
      if (c) return c;
      const ca = a.clusters ? a.clusters.length : 0;
      const cb = b.clusters ? b.clusters.length : 0;
      if (ca !== cb) return ca < cb ? -1 : 1;
      const v = compareAddr(a.via[0].via, b.via[0].via);
      if (v) return v;
    }
    return 0;
  }
  if (protocol === 'ospf') {
    // RFC 2328 §16.4: an intra-domain route over an external one; external type 2 by its metric, then the cost of the way
    if (!!a.ext2 !== !!b.ext2) return a.ext2 ? 1 : -1;
    if (a.metric !== b.metric) return a.metric < b.metric ? -1 : 1;
    const fa = a.fwd || 0;
    const fb = b.fwd || 0;
    return fa < fb ? -1 : fa > fb ? 1 : 0;
  }
  return a.metric < b.metric ? -1 : a.metric > b.metric ? 1 : 0;
}

/** The static routes of a device in a VRF that resolve directly (a next hop on a connected network, an exit interface, or a black hole): what `advertise`, `redistribute: [static]` and `if_installed` read. */
function directStatics(model: Model, device: string, vrf: string, ctx: RoutingCtx | undefined): IpPrefix[] {
  const d = model.index.devices.get(device);
  if (!d) return [];
  const conn = connectedOf(model, device).filter((c) => c.vrf === vrf && isUp(model, ctx, device, c.iface));
  const out: IpPrefix[] = [];
  for (const r of d.routes) {
    if (vrfKey(r.vrf) !== vrf) continue;
    const e = staticEntry(r);
    if (!e) continue;
    // (a null route is installed: the usual anchor of an advertised summary)
    if (e.blackhole) {
      out.push(e.net);
      continue;
    }
    if ((e.iface !== undefined && isUp(model, ctx, device, e.iface)) || (e.via && conn.some((c) => inPrefix(c.net, e.via as IpAddr)))) out.push(e.net);
  }
  return out;
}

/** A prefix's text as a table key, cached per prefix object (a learned route passes its own on). */
const PREFIX_KEYS = new WeakMap<IpPrefix, string>();
function prefixKey(net: IpPrefix): string {
  let k = PREFIX_KEYS.get(net);
  if (k === undefined) {
    k = prefixText(net);
    PREFIX_KEYS.set(net, k);
  }
  return k;
}

/** Are two routes the same for the fixpoint (metric, preference, AS path, adjacencies, history, installed)? */
function sameRoute(a: DynRoute, b: DynRoute): boolean {
  if (a.metric !== b.metric || a.localPref !== b.localPref || !!a.notInstalled !== !!b.notInstalled || (a.fwd || 0) !== (b.fwd || 0) || !!a.ext2 !== !!b.ext2) return false;
  if (a.originator !== b.originator || (a.clusters || []).join(',') !== (b.clusters || []).join(',') || !sameAddr(a.nextHop, b.nextHop)) return false;
  if (a.asPath.length !== b.asPath.length || a.via.length !== b.via.length || a.origin.history.length !== b.origin.history.length) return false;
  for (let i = 0; i < a.asPath.length; i++) if (a.asPath[i] !== b.asPath[i]) return false;
  for (let i = 0; i < a.via.length; i++) if (a.via[i] !== b.via[i]) return false;
  for (let i = 0; i < a.origin.history.length; i++) if (a.origin.history[i] !== b.origin.history[i]) return false;
  return true;
}

/** Are two route tables the same (by prefix)? */
function sameTable(a: Map<string, DynRoute>, b: Map<string, DynRoute>): boolean {
  if (a.size !== b.size) return false;
  for (const [k, r] of a) {
    const o = b.get(k);
    if (!o || !sameRoute(r, o)) return false;
  }
  return true;
}

function computeDynamic(model: Model, ctx: RoutingCtx | undefined): DynState {
  const adjacencies: Adjacency[] = [];
  const missing: MissingAdjacency[] = [];
  const rels = model.relations.slice().sort((a, b) => cmpStr(a.id, b.id));
  // a distance-vector protocol whose routers' own tables the state gives (the simulation's RIP): its adjacencies say only how a
  // neighbour is reached; what is learned over them is in those tables
  const dvs = new Map<string, DvTables>();
  if (ctx && ctx.dv) for (const p of ROUTING_PROTOCOLS) {
    const t = ctx.dv(p);
    if (t) dvs.set(p, t);
  }
  for (const r of rels) {
    const protocol = routingProtocol(model, r);
    if (!protocol) continue;
    if (ctx && ctx.relUp && !ctx.relUp(r.id)) continue;
    const devs = relationDevices(r).slice().sort(cmpStr);
    for (const from of devs) {
      for (const to of devs) {
        if (from === to) continue;
        if (ctx && ctx.adjUp && !dvs.has(protocol) && !ctx.adjUp(r.id, from, to)) continue;
        // only devices that enable the protocol (their protocols:) take part in its adjacencies
        const off = [from, to].filter((d) => !hasService(model, d, protocol));
        if (off.length) {
          missing.push({ relation: r.id, protocol, from, to, detail: `${lookupProtocolLabel(model, protocol)} is not enabled on ${off.join(' and ')}`, kind: 'off' });
          continue;
        }
        // what the two ends' Hellos or OPENs say refuses the adjacency (the simulation's sessions refuse it alike)
        const refused = adjacencyRefusal(model, r, protocol, from, to);
        if (refused) {
          missing.push({ relation: r.id, protocol, from, to, detail: refused, kind: 'refused' });
          continue;
        }
        const a = adjacencyHop(model, r, protocol, from, to, protoCtx(ctx, protocol));
        const mask = typeof a === 'string' || protocol !== 'ospf' ? '' : ospfPassiveRefusal(model, a) || ospfMaskRefusal(model, r, a) || ospfMtuRefusal(model, a);
        if (typeof a === 'string') missing.push({ relation: r.id, protocol, from, to, detail: a, kind: 'unconnected' });
        else if (mask) missing.push({ relation: r.id, protocol, from, to, detail: mask, kind: 'refused' });
        else adjacencies.push(a);
      }
    }
  }
  const node = (dev: string, vrf: string): string => dev + '\0' + vrf;
  const protocols = ROUTING_PROTOCOLS.filter((p) => adjacencies.some((a) => a.protocol === p));
  // each protocol's routers, and the adjacencies each learns over (by the learning node)
  const nodesOf = new Map<string, string[]>();
  const inbound = new Map<string, Adjacency[]>();
  for (const p of protocols) {
    const adj = adjacencies.filter((a) => a.protocol === p);
    nodesOf.set(p, Array.from(new Set(adj.map((a) => node(a.from, a.fromVrf)).concat(adj.map((a) => node(a.to, a.toVrf))))).sort(cmpStr));
    for (const a of adj) {
      const k = p + '|' + node(a.from, a.fromVrf);
      if (!inbound.has(k)) inbound.set(k, []);
      (inbound.get(k) as Adjacency[]).push(a);
    }
  }
  // each protocol's routing domains: its connected sets of adjacencies (a route never re-enters a domain it came through)
  const domain = new Map<string, string>();
  for (const p of protocols) {
    const parent = new Map<string, string>();
    const find = (x: string): string => {
      let r = x;
      while (parent.get(r) !== r) r = parent.get(r) as string;
      return r;
    };
    for (const n of nodesOf.get(p) as string[]) parent.set(n, n);
    for (const a of adjacencies.filter((x) => x.protocol === p)) {
      const ra = find(node(a.from, a.fromVrf));
      const rb = find(node(a.to, a.toVrf));
      if (ra !== rb) parent.set(ra < rb ? rb : ra, ra < rb ? ra : rb);
    }
    for (const n of nodesOf.get(p) as string[]) domain.set(p + '|' + n, p + '@' + find(n).split('\0')[0]);
  }
  const domainOf = (p: string, n: string): string => domain.get(p + '|' + n) || p + '@' + n.split('\0')[0];
  // the best routes per protocol and node, by prefix
  const best = new Map<string, Map<string, DynRoute>>();
  const tableOf = (p: string, n: string): Map<string, DynRoute> => best.get(p + '|' + n) || new Map();
  // (a router's networks and statics as each protocol knows them: an origin's interfaces as that protocol last advertised them)
  const connMemo = new Map<string, Connected[]>();
  const conn = (p: string, dev: string, vrf: string): Connected[] => {
    const k = p + '\0' + dev + '\0' + vrf;
    let v = connMemo.get(k);
    if (!v) {
      const pc = protoCtx(ctx, p);
      connMemo.set(k, (v = connectedOf(model, dev).filter((c) => c.vrf === vrf && isUp(model, pc, dev, c.iface))));
    }
    return v;
  };
  const staticsMemo = new Map<string, IpPrefix[]>();
  const staticsOf = (p: string, dev: string, vrf: string): IpPrefix[] => {
    const k = p + '\0' + dev + '\0' + vrf;
    let v = staticsMemo.get(k);
    if (!v) staticsMemo.set(k, (v = directStatics(model, dev, vrf, protoCtx(ctx, p))));
    return v;
  };
  /** what a router originates into a protocol now (its own routes: metric 0; RIP 1) */
  const originate = (p: string, n: string): Map<string, DynRoute> => {
    const [dev, vrf] = n.split('\0');
    const pol = policyOf(model, dev, p);
    const out = new Map<string, DynRoute>();
    // what a router originates, with the protocol's metric of it: its interface's cost for a connected network (OSPF the
    // reference bandwidth ÷ the bandwidth, IS-IS 10, EIGRP the interface's bandwidth and delay), RIP 1 (RFC 2453 §3.6),
    // OSPF external type 2 with 20 for what it redistributes or a default route, BGP 0
    const ownRoute = (p: string, net: IpPrefix, origin: RouteOrigin, iface: string | undefined): DynRoute => {
      const r: DynRoute = { net, metric: 0, via: [], asPath: [], localPref: DEFAULT_LOCAL_PREF, origin, policy: [] };
      const connected = origin.how === 'connected' || origin.how === 'advertised' || (origin.how === 'redistributed' && origin.from === 'connected' && p !== 'ospf');
      if (p === 'rip') r.metric = RIP_OWN_METRIC;
      else if (p === 'ospf' && !connected) {
        r.metric = OSPF_EXTERNAL_METRIC;
        r.ext2 = true;
        r.fwd = 0;
      } else if (p === 'ospf') r.metric = iface !== undefined ? defaultCost(model, p, dev, iface) : 0;
      // (IS-IS: what it redistributes with metric 0, Cisco's default)
      else if (p === 'isis') r.metric = iface !== undefined && origin.how !== 'redistributed' ? defaultCost(model, p, dev, iface) : 0;
      else if (p === 'eigrp') {
        // (a redistributed or default route: the seed metric of `default-metric 1000000 1 …`, a 1 Gbit/s, 10 µs hop)
        r.eigrp = connected && iface !== undefined ? eigrpHop(model, dev, iface) : { bw: DEFAULT_IFACE_BPS / 1000, delay: 1 };
        r.metric = eigrpMetric(r.eigrp);
      }
      return r;
    };
    const add = (net: IpPrefix, origin: RouteOrigin, iface?: string): void => {
      const k = prefixKey(net);
      if (!out.has(k)) out.set(k, ownRoute(p, net, origin, iface));
    };
    const own = conn(p, dev, vrf);
    const statics = staticsOf(p, dev, vrf);
    if (pol && pol.advertise) {
      for (const t of pol.advertise) {
        const pp = parsePrefix(t);
        if (!pp) continue;
        const net = networkOf(pp);
        const c = own.find((x) => comparePrefix(x.net, net) === 0);
        if (c || statics.some((x) => comparePrefix(x, net) === 0)) add(net, { device: dev, how: 'advertised', history: [] }, c ? c.iface : undefined);
      }
    } else for (const c of own) add(c.net, { device: dev, how: 'connected', history: [] }, c.iface);
    if (pol) {
      for (const src of pol.redistribute) {
        if (src === 'connected') for (const c of own) add(c.net, { device: dev, how: 'redistributed', from: 'connected', history: [] }, c.iface);
        else if (src === 'static') for (const x of statics) add(x, { device: dev, how: 'redistributed', from: 'static', history: [] });
        else {
          // another protocol's routes this router learned (not its own: they are its connected networks already), never back into a domain they came through
          const into = domainOf(p, n);
          for (const r of Array.from(tableOf(src, n).values())) {
            if (!r.via.length || r.notInstalled) continue;
            const history = r.origin.history.concat([domainOf(src, n)]);
            if (history.indexOf(into) >= 0) continue;
            add(r.net, { device: dev, how: 'redistributed', from: src, history });
          }
        }
      }
      if (pol.defaultRoute) {
        const fams = new Set(own.map((c) => c.net.version));
        for (const v of [4, 6] as Array<4 | 6>) {
          if (!fams.has(v)) continue;
          const def = parsePrefix(v === 4 ? '0.0.0.0/0' : '::/0') as IpPrefix;
          const installed = statics.some((x) => x.version === v && x.prefix === 0) || protocols.some((q) => q !== p && Array.from(tableOf(q, n).values()).some((r) => r.net.version === v && r.net.prefix === 0 && r.via.length > 0 && !r.notInstalled));
          if (pol.defaultRoute === 'always' || installed) add(def, { device: dev, how: 'default', history: [] });
        }
      }
    }
    return out;
  };
  // a route reflector: a BGP speaker with a client on one of its relations
  const reflectors = new Set<string>();
  for (const r of rels) if (routingProtocol(model, r) === 'bgp') for (const d of relationDevices(r)) if (rrClient(r, d)) reflectors.add(d);
  const isReflector = (dev: string): boolean => reflectors.has(dev);
  const bgpIds = new Map<string, IpAddr | null>();
  const bgpIdOf = (dev: string): IpAddr | null => {
    if (!bgpIds.has(dev)) bgpIds.set(dev, bgpIdentifier(model, dev));
    return bgpIds.get(dev) as IpAddr | null;
  };
  const clusters = new Map<string, string | null>();
  const clusterOf = (dev: string): string | null => {
    if (!clusters.has(dev)) clusters.set(dev, clusterIdOf(model, dev));
    return clusters.get(dev) as string | null;
  };
  // propagate until nothing changes (bounded: a route is never longer than the routers there are)
  const maxRounds = Array.from(nodesOf.values()).reduce((x, l) => x + l.length, 0) + 4;
  const originMemo = new Map<string, Map<string, DynRoute>>();
  const originated = new Map<string, Map<string, DynRoute>>();
  // a router's table is computed again in a round only when what it reads changed in the round before: a neighbour's
  // table of the protocol, or one of its own tables (redistribution, a default route if installed) — the same fixpoint, less work
  let changedTables = new Set<string>();
  let changedNodes = new Set<string>();
  for (let round = 0; round < maxRounds; round++) {
    let changed = false;
    const next = new Map<string, Map<string, DynRoute>>();
    const nowTables = new Set<string>();
    const nowNodes = new Set<string>();
    for (const p of protocols) {
      const ls = LINK_STATE.indexOf(p) >= 0;
      for (const n of nodesOf.get(p) as string[]) {
        if (round > 0 && !changedNodes.has(n) && !(inbound.get(p + '|' + n) || []).some((a) => changedTables.has(p + '|' + node(a.to, a.toVrf)))) continue;
        const [dev] = n.split('\0');
        // (what it originates reads no learned table unless it redistributes another protocol or has a conditional default: then once)
        let mine = originMemo.get(p + '|' + n);
        if (!mine) {
          mine = originate(p, n);
          const pol = policyOf(model, dev, p);
          if (!pol || (!pol.redistribute.some((x) => x !== 'connected' && x !== 'static') && pol.defaultRoute !== 'if_installed')) originMemo.set(p + '|' + n, mine);
        }
        originated.set(p + '|' + n, mine);
        const out = new Map<string, DynRoute>(mine);
        const dv = dvs.get(p);
        if (dv) {
          // what the router's own table holds (its neighbours' updates, through its filters): over the adjacency it came by
          const [, vrf] = n.split('\0');
          for (const r of dv.routes(dev, vrf)) {
            const a = (inbound.get(p + '|' + n) || []).find((x) => x.relation === r.relation && x.to === r.peer);
            const k = prefixKey(r.net);
            if (!a || (out.get(k) && !(out.get(k) as DynRoute).via.length)) continue;
            out.set(k, { net: r.net, metric: r.metric, via: [a], asPath: [], localPref: DEFAULT_LOCAL_PREF, origin: r.origin, policy: [] });
          }
          if (sameTable(out, tableOf(p, n))) continue;
          next.set(p + '|' + n, out);
          nowTables.add(p + '|' + n);
          nowNodes.add(n);
          changed = true;
          continue;
        }
        const myAs = p === 'bgp' ? bgpAsn(model.index.devices.get(dev)) : undefined;
        const myPol = policyOf(model, dev, p);
        for (const a of inbound.get(p + '|' + n) || []) {
          const from = node(a.to, a.toVrf);
          const theirPol = policyOf(model, a.to, p);
          const theirAs = p === 'bgp' ? bgpAsn(model.index.devices.get(a.to)) : undefined;
          const ebgp = p === 'bgp' && myAs !== undefined && theirAs !== undefined && myAs !== theirAs;
          for (const r of Array.from(tableOf(p, from).values())) {
            // (what it holds but did not install, a link-state router still floods; a distance vector does not pass on what it refused)
            if (r.notInstalled && !ls) continue;
            const evidence = r.policy.slice();
            let prepend = 0;
            if (!ls && theirPol && theirPol.export.length) {
              const d = filterRoute(theirPol.export, r.net, dev, 'export');
              if (!d.permit) continue;
              evidence.push(`${a.to} ${d.text}`);
              prepend = d.prepend || 0;
            }
            // iBGP (RFC 4271 §9.2): a route learned from an internal peer is not advertised to another internal peer — unless the
            // advertiser reflects it (RFC 4456 §8): one from a client to every peer, one from a non-client to its clients only
            let reflect: { originator: string; clusters: string[]; nextHop: IpAddr } | null = null;
            if (p === 'bgp' && !ebgp && r.via.length) {
              const lv = r.via[0];
              if (bgpAsn(model.index.devices.get(lv.to)) === theirAs) {
                if (!lv.toIsClient && !a.fromIsClient) continue;
                if (lv.to === dev) continue;
                const cluster = clusterOf(a.to);
                reflect = { originator: r.originator || lv.to, clusters: [cluster || a.to].concat(r.clusters || []), nextHop: r.nextHop || lv.via };
              }
            }
            // the reflection's loop prevention (RFC 4456 §8): its own ORIGINATOR_ID, or its own cluster in the CLUSTER_LIST
            if (reflect) {
              if (reflect.originator === dev) continue;
              const mine = isReflector(dev) ? clusterOf(dev) : null;
              if (mine && reflect.clusters.indexOf(mine) >= 0) continue;
            }
            // BGP: the AS path, loop prevention, local preference (eBGP resets it)
            let asPath = r.asPath;
            let localPref = r.localPref;
            if (ebgp) {
              if (r.asPath.indexOf(myAs as number) >= 0) continue;
              asPath = Array(prepend + 1).fill(theirAs as number).concat(r.asPath);
              localPref = DEFAULT_LOCAL_PREF;
            }
            // the protocol's metric over this hop: RIP 1 to 15 per hop and 16 unreachable (RFC 2453 §3.6, as sim/rip.ts); EIGRP
            // the composite of the minimum bandwidth and the summed delays (RFC 7868 §5.6); OSPF external type 2 keeps its
            // metric and counts the way apart; the others add the hop's cost
            let metric = r.metric + a.cost;
            let eig: EigrpHop | undefined;
            if (p === 'rip') metric = r.metric + Math.min(a.cost, RIP_INFINITY - 1);
            else if (p === 'eigrp' && r.eigrp && a.eigrp) {
              eig = { bw: Math.min(r.eigrp.bw, a.eigrp.bw), delay: r.eigrp.delay + a.eigrp.delay };
              metric = eigrpMetric(eig);
            } else if (p === 'ospf' && r.ext2) metric = r.metric;
            if (p === 'rip' && metric >= RIP_INFINITY) continue;
            const cand: DynRoute = { net: r.net, metric, via: [a], asPath, localPref, origin: r.origin, policy: evidence };
            if (eig) cand.eigrp = eig;
            if (reflect) {
              cand.originator = reflect.originator;
              cand.clusters = reflect.clusters;
              cand.nextHop = reflect.nextHop;
            }
            if (p === 'ospf' && r.ext2) {
              cand.ext2 = true;
              cand.fwd = (r.fwd || 0) + a.cost;
            }
            if (myPol && myPol.import.length) {
              const d = filterRoute(myPol.import, r.net, a.to, 'import');
              if (!d.permit) {
                if (!ls) continue;
                cand.notInstalled = `${dev} ${d.text}`;
              } else {
                cand.policy = evidence.concat([`${dev} ${d.text}`]);
                if (d.localPref !== undefined) cand.localPref = d.localPref;
              }
            }
            const k = prefixKey(r.net);
            const cur = out.get(k);
            if (!cur) {
              out.set(k, cand);
              continue;
            }
            if (!cur.via.length) continue; // its own route
            const c = rank(p, cand, cur, bgpIdOf);
            if (c < 0) out.set(k, cand);
            else if (c === 0 && p !== 'bgp' && !!cand.notInstalled === !!cur.notInstalled) for (const x of cand.via) if (cur.via.indexOf(x) < 0) cur.via.push(x);
          }
        }
        if (sameTable(out, tableOf(p, n))) continue;
        next.set(p + '|' + n, out);
        nowTables.add(p + '|' + n);
        nowNodes.add(n);
        changed = true;
      }
    }
    for (const [k, v] of next) best.set(k, v);
    if (!changed) break;
    changedTables = nowTables;
    changedNodes = nowNodes;
  }
  // the routes each router installs: what it learned (not its own connected networks), one entry per first adjacency
  const entries = new Map<string, RibEntry[]>();
  for (const p of protocols) {
    for (const n of nodesOf.get(p) as string[]) {
      const [srcDev, srcVrf] = n.split('\0');
      const ownNets = connectedOf(model, srcDev).filter((c) => c.vrf === srcVrf);
      const list = entries.get(n) || [];
      for (const r of Array.from(tableOf(p, n).values())) {
        if (!r.via.length || r.notInstalled) continue;
        if (ownNets.some((o) => comparePrefix(o.net, r.net) === 0)) continue;
        for (const a of r.via) {
          // EIGRP: a route redistributed into it is external — distance 170 (Cisco), unless the relation writes one
          const distance = p === 'eigrp' && r.origin.how === 'redistributed' && !a.distanceSet ? EIGRP_EXTERNAL_DISTANCE : a.distance;
          // (a reflected route's next hop is its originator's address, unchanged by the reflector: resolved through the table)
          const e: RibEntry = { kind: 'dynamic', device: srcDev, vrf: srcVrf, net: r.net, distance, metric: r.metric, iface: r.nextHop ? undefined : a.iface, via: r.nextHop || a.via, blackhole: false, protocol: p, relation: a.relation, peer: a.to, origin: r.origin };
          if (p === 'bgp') {
            e.asPath = r.asPath.slice();
            e.localPref = r.localPref;
            if (r.originator) {
              e.originator = r.originator;
              e.clusters = (r.clusters || []).slice();
            }
          }
          if (r.policy.length) e.policy = r.policy.slice();
          list.push(e);
        }
      }
      entries.set(n, list.sort(compareEntries));
    }
  }
  return { adjacencies, missing, entries, originated };
}

// ------------------------------------------------------------ route text

/** A route as the diagram and the lists write it (model/addresses.ts routeLine). */
export const routeText = routeLine;

/** The ref of a route ("route:<device>:<index>"). */
export function routeRef(r: Route): string {
  return 'route:' + routeKey(r.device, r.index);
}

/** May a device of this type carry routes, and does it forward traffic for others? */
export function canRoute(model: Model, device: string): boolean {
  const d = model.index.devices.get(device);
  return !!d && deviceRoutingRole(d) !== null;
}

export function forwards(model: Model, device: string): boolean {
  const d = model.index.devices.get(device);
  return !!d && deviceRoutingRole(d) === 'router';
}

/** Routes of a device in display order (model/addresses.ts compareRoutes): never file order. */
export function sortedRoutes(model: Model, device: string): Route[] {
  const d = model.index.devices.get(device);
  return d ? d.routes.slice().sort(compareRoutes) : [];
}

/** Integer key of an address, for sets and maps. */
export function addrId(a: IpAddr): string {
  return a.version + ':' + addrBig(a).toString(16);
}

function cmpStr(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/** Where the diagram's next-hop line of a route leads: an interface (or a device as a whole) of another device. */
export interface NextHopTarget {
  device: string;
  iface?: string;
}

/**
 * The resolved next hop of a route, as the diagram points at it: the
 * interfaces of other devices that have the next-hop address; when no
 * interface has it, the owners of the gateway it resolves to; for a route
 * with only an exit interface, the far end of that interface: the peer
 * port of its cable, or a tunnel's destination. A blackhole route and a
 * next hop outside the model point nowhere. Sorted by device and interface.
 */
export function nextHopTargets(model: Model, r: Route): NextHopTarget[] {
  if (r.blackhole) return [];
  const out: NextHopTarget[] = [];
  const add = (device: string, iface?: string): void => {
    if (device === r.device || out.some((t) => t.device === device && t.iface === iface)) return;
    out.push(iface === undefined ? { device } : { device, iface });
  };
  const owners = (a: IpAddr): void => {
    for (const c of model.devices) {
      if (c.id === r.device) continue;
      for (const k of connectedOf(model, c.id)) if (compareAddr(k.addr, a) === 0) add(c.id, k.iface);
    }
  };
  if (r.via !== undefined) {
    const via = parseAddress(r.via);
    if (via) owners(via);
    if (!out.length) {
      const res = resolveRoute(model, r);
      if (res.ok) for (const h of res.hops) if (h.gateway) owners(h.gateway);
    }
  } else if (r.iface !== undefined) {
    const i = model.index.interfaces.get(r.device + ':' + r.iface);
    const lid = model.index.ifaceLink.get(r.device + ':' + r.iface);
    const l = lid ? model.index.links.get(lid) : undefined;
    if (l) {
      const far = l.a.device === r.device && l.a.iface === r.iface ? l.b : l.a;
      add(far.device, far.iface);
    } else if (i && i.destination && i.destination.device) add(i.destination.device, i.destination.iface);
  }
  return out.sort((a, b) => cmpStr(a.device, b.device) || cmpStr(a.iface || '', b.iface || ''));
}

/** An address a route of a device could use as its next hop: another device's address in a network the device is connected to. */
export interface NextHopCandidate {
  address: string;
  device: string;
  iface: string;
  /** the interface of the route's device that is connected to it */
  via: string;
}

/**
 * Next hops a device can reach directly in one VRF: the addresses of other
 * devices' interfaces inside a network one of its own interfaces in that
 * VRF is connected to. Sorted by address. (Suggestions for the editor.)
 */
export function nextHopCandidates(model: Model, device: string, vrf: string): NextHopCandidate[] {
  const own = connectedOf(model, device).filter((c) => c.vrf === vrf);
  const out: Array<NextHopCandidate & { a: IpAddr }> = [];
  for (const d of model.devices) {
    if (d.id === device) continue;
    for (const c of connectedOf(model, d.id)) {
      const mine = own.find((o) => inPrefix(o.net, c.addr));
      if (!mine || out.some((x) => compareAddr(x.a, c.addr) === 0)) continue;
      out.push({ address: formatAddr(c.addr), device: d.id, iface: c.iface, via: mine.iface, a: c.addr });
    }
  }
  return out.sort((p, q) => compareAddr(p.a, q.a)).map(({ address, device: dv, iface, via }) => ({ address, device: dv, iface, via }));
}
