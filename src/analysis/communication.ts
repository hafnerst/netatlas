/**
 * Communication checks: can a source use a destination application or
 * service, as far as the model establishes it? Trace path answers where
 * packets go; this answers the question an architect asks, layer by layer,
 * without folding them into one "reachable":
 *
 *   address     the source and the destination have an address of the
 *               family (configured, or acquired in a simulation snapshot;
 *               an address only DHCP or SLAAC assigns at runtime is not
 *               known to a static analysis: indeterminate);
 *   name        a host name the source uses resolves within the modeled
 *               DNS (its resolvers, their zones and forwarders);
 *   path        the path tracer's outcome over every evaluated path
 *               (routing and layer 2; a policy stop is not a routing
 *               failure);
 *   policy      what the filtering devices on the way decide (firewalls,
 *               Security gateways, VPN gateways) for this service;
 *   listener    something listens on the destination port, on the address
 *               the traffic arrives at (an application bound to another
 *               interface does not take it);
 *   return      the answer comes back: the way from the destination to the
 *              source's address, with the policies and translations as an
 *              answer meets them (trace.ts returnRequest). A communication
 *              works only when it does; syslog, traps and flow exports need
 *              no answer (needsAnswer), and nor does what a caller says is
 *              one way;
 *   proxy       the connection ends at a proxy, which opens its own: what the
 *               proxy allows, and its leg to the server (analysis/proxy.ts);
 *   runtime     what no static analysis establishes: that the application
 *               accepts it, authentication, protocol behaviour, health and
 *               completion. Always said, never claimed.
 *
 * Ends may name applications ("plc/registers"), whose transport, port and
 * bind interface the check takes, a client application ("hmi/poll"), whose
 * configured peer or broker it checks, or a device's service ("core/dns",
 * "ntp1/ntp"). An MQTT client's leg ends at the broker; what the broker
 * passes on to subscribers is a separate leg each (over the subscriber's own
 * connection), reported apart. A TCP session itself (handshake, timeouts) is
 * the simulation's: offered, never started. Pure and deterministic.
 */
import { runtimeIpv4 } from '../model/pppoe';
import { ProxyConf, clientProxy, proxyOf, proxyRefusal } from './proxy';
import { filtersBridged, policyKind } from './policy';
import { modelKind, ordered, reachRank, sourceRank } from './endpoint-order';
import { AppInstance, AppProfile, appFamily, appProfile, topicMatches } from '../model/applications';
import { parseAddress } from '../model/ip';
import { capabilities } from '../model/capabilities';
import { autoIpv6 } from '../model/ipv6';
import { dnsNameProblem } from '../model/dns';
import { Device, Model, deviceInterfaces, ifaceKey } from '../model/types';
import { NamedService, appListeners, boundInterfaces, deviceListening, namedServices, serviceListeners, writtenListening } from './listeners';
import { ManagementAnswer, managementAnswer, movedSsh } from './management-access';
import { answerAt, addressOwner, resolversOf } from './names';
import { AnalysisContext, ResultInfo, Verdict, allOf, configuredContext, resultInfo } from './result';
import { RoutingCtx, connectedIn, isUp, lookups, ownWays } from './routing';
import { AnalysisSnapshot, ADDR_METHOD_TEXT, methodOf } from './snapshot';
import { Trace, TraceEnd, TraceOutcome, TraceService, arrivingSource, endpointChoices, isAsymmetric, outcomeLines, parseService, parseTraceEnd, returnRequest, traceOutcome, tracePath } from './trace';
import { portsMatch } from './ports';
import { inspectionList } from './inspection';
import { compareAddr, formatAddr, linkLocal } from './ipmath';
import { Remedy, remediesOf } from './remedy';

// ------------------------------------------------------------ ends

/** An end of a communication check. */
export type CommEnd =
  | { kind: 'end'; text: string; end: TraceEnd }
  | { kind: 'app'; text: string; device: string; app: AppInstance; profile: AppProfile }
  | { kind: 'service'; text: string; device: string; service: NamedService }
  | { kind: 'name'; text: string; name: string };

/**
 * Read an end: a device, an interface (device:interface), an address, an
 * application ("device/application"), a service ("device/dns", "ntp1/ntp";
 * an application of that id first), or a host name. An error message when
 * it names nothing.
 */
export function parseCommEnd(model: Model, text: string): CommEnd | string {
  const t = text.trim();
  if (!t) return 'Enter a device, an interface, an address, an application (device/application) or a service (device/service)';
  const slash = t.lastIndexOf('/');
  if (slash > 0 && !parseAddress(t.replace(/\/[0-9]+$/, '')) && t.indexOf(':') < 0) {
    const dev = t.slice(0, slash);
    const id = t.slice(slash + 1);
    const d = model.index.devices.get(dev);
    if (!d) return `“${dev}” is no device of the model`;
    const app = (d.applications || []).find((a) => a.id === id);
    if (app) {
      const p = appProfile(app.profile);
      if (p) return { kind: 'app', text: t, device: dev, app, profile: p };
    }
    const svc = namedServices(d).find((s) => s.id === id);
    if (svc) return { kind: 'service', text: t, device: dev, service: svc };
    const ids = (d.applications || []).map((a) => a.id).concat(namedServices(d).map((s) => s.id));
    return `${dev} has no application or service “${id}”${ids.length ? ` (it has ${ids.join(', ')})` : ''}`;
  }
  const e = parseTraceEnd(model, t);
  if (typeof e !== 'string') return { kind: 'end', text: t, end: e };
  if (!dnsNameProblem(t) && /[a-z]/i.test(t) && t.indexOf('.') > 0) return { kind: 'name', text: t, name: t };
  return e;
}

/** The device an end is on (none for an address outside the model or a host name). */
function endDevice(model: Model, e: CommEnd, ctx: RoutingCtx): string | undefined {
  if (e.kind === 'app' || e.kind === 'service') return e.device;
  if (e.kind === 'name') return undefined;
  if (e.end.kind !== 'address') return e.end.device;
  const c = endpointChoices(model, e.end, ctx);
  return c.length ? c[0].device : undefined;
}

// ------------------------------------------------------------ results

export type LayerId = 'address' | 'name' | 'path' | 'policy' | 'listener' | 'return' | 'proxy' | 'runtime';

export const LAYER_LABEL: { [k in LayerId]: string } = {
  address: 'Addresses',
  name: 'Name resolution',
  path: 'Network path',
  policy: 'Policy',
  listener: 'Destination listener',
  return: 'Way back',
  proxy: 'Proxy',
  runtime: 'Runtime behaviour',
};

export interface CommLayer {
  id: LayerId;
  verdict: Verdict;
  /** one line */
  text: string;
  /** the evidence (shown on demand) */
  detail: string[];
  /** objects it is about (refs), for navigation */
  refs: string[];
}

export interface CommRequest {
  from: string;
  /** none: a client application's configured peer or broker */
  to?: string;
  /** "tcp/443", "udp/53", "icmp"; none: from the applications, else not given */
  service?: string;
  /** the client's source port (TCP and UDP): a rule by source port is decided with it; none: chosen at run time */
  sport?: number;
  vrf?: string;
  /** the address family asked for (none: the ends', or the client application's) */
  family?: 4 | 6;
  /** show the reverse direction too (the way back is always traced and part of the verdict) */
  back?: boolean;
  /** nothing answers (a relayed request whose answer is checked on its own, a one-way feed): the way back is no condition */
  oneWay?: boolean;
}

export interface CommCheck {
  /** set when the request can't be checked at all (an end names nothing) */
  error?: string;
  request: CommRequest;
  verdict: Verdict;
  /** "Reachable within scope", "Blocked by policy at fw1" … */
  headline: string;
  /** the effective ends */
  from?: { device: string; iface?: string; address?: string; text: string };
  to?: { device?: string; iface?: string; address?: string; text: string };
  service?: TraceService;
  /** how the service was found ("from plc/registers", "given") */
  serviceSource?: string;
  layers: CommLayer[];
  trace?: Trace;
  outcome?: TraceOutcome;
  /** the reverse direction: reverse routing, path symmetry, and what is not established */
  reverse?: { trace: Trace; outcome: TraceOutcome; symmetry: 'symmetric' | 'asymmetric' | 'not comparable'; lines: string[] };
  /** separate legs: a broker's subscribers (each over its own connection), a host name's DNS query */
  legs: Array<{ label: string; check: CommCheck }>;
  /** what to do about each stop, on the way there and back (remedy.ts): the field that sets it, for the Edit form */
  remedies: Remedy[];
  info: ResultInfo;
}

/** UDP services whose receiver never answers: syslog, SNMP traps, NetFlow, IPFIX and sFlow exports. */
const ONE_WAY_UDP = [514, 162, 2055, 4739, 6343];

/** Does a communication need an answer to work? */
export function needsAnswer(svc: TraceService | null | undefined): boolean {
  return !(svc && svc.proto === 'udp' && ONE_WAY_UDP.indexOf(svc.port as number) >= 0);
}

const svcText = (s: TraceService): string => (s.proto === 'icmp' ? 'ICMP' : `${s.proto.toUpperCase()} ${s.port}`);

function failed(req: CommRequest, error: string, context: AnalysisContext): CommCheck {
  return { error, request: req, verdict: 'indeterminate', headline: error, layers: [], legs: [], remedies: [], info: resultInfo(context) };
}

/**
 * The address a device is reached at (as the simulation's applications and Send test pick it, apps.ts addrOf and
 * transport.ts resolveTarget): the bind interface's, else the first interface's of the family by id — loopbacks, then a
 * container bridge's interface, last; never a tunnel's.
 */
export function appAddress(model: Model, dev: string, v: 4 | 6, bind: string | undefined, ctx: RoutingCtx): { iface: string; address: string } | null {
  const d = model.index.devices.get(dev);
  if (!d) return null;
  const conn = connectedIn(model, dev, ctx).filter((c) => c.addr.version === v && isUp(model, ctx, dev, c.iface));
  if (bind !== undefined) {
    const c = conn.find((x) => x.iface === bind);
    return c ? { iface: c.iface, address: formatAddr(c.addr) } : null;
  }
  // (endpoint-order.ts reach: the definition the simulation's senders share)
  const cands = ordered(conn.slice().sort((a, b) => compareAddr(a.addr, b.addr)), (c) => (model.index.interfaces.has(ifaceKey(dev, c.iface)) ? reachRank(modelKind(model.index.interfaces.get(ifaceKey(dev, c.iface)))) : null), (c) => c.iface);
  return cands.length ? { iface: cands[0].iface, address: formatAddr(cands[0].addr) } : null;
}

/**
 * The interface and address a client sends from towards a destination, as the simulation's sender picks it
 * (sim/transport.ts pickSource, its routed case): the default table when it has a route there, else the one VRF
 * that has one; the egress interface of that route (the first of equal-cost next hops) gives its address of the
 * family — not a link-local one —, an unnumbered egress an address in the same VRF, loopbacks first. Null when no
 * route leaves the device (the caller keeps its own choice).
 */
export function egressSource(model: Model, dev: string, dest: string, ctx: RoutingCtx): { iface: string; address: string } | null {
  const a = parseAddress(dest);
  if (!a) return null;
  const conn = connectedIn(model, dev, ctx).filter((c) => c.addr.version === a.version && (linkLocal(a) || !linkLocal(c.addr) || model.index.interfaces.get(ifaceKey(dev, c.iface))?.type === 'loopback') && isUp(model, ctx, dev, c.iface));
  const vrfs = Array.from(new Set(connectedIn(model, dev, ctx).map((c) => c.vrf))).sort();
  const decision = lookups(model, dev, a, ctx);
  const routed = (v: string): string | null => {
    const d = decision(v);
    return d.kind === 'forward' && d.hops.length ? d.hops[0].iface : null;
  };
  const withRoute = ownWays(vrfs.filter((v) => routed(v) !== null), decision);
  const vrf = withRoute.indexOf('') >= 0 ? '' : withRoute.length === 1 ? withRoute[0] : null;
  if (vrf === null) return null;
  const out = routed(vrf) as string;
  const own = conn.find((c) => c.iface === out);
  if (own) return { iface: own.iface, address: formatAddr(own.addr) };
  // (endpoint-order.ts source: loopbacks first, as the simulation's sender)
  const same = ordered(
    conn.filter((c) => c.vrf === vrf),
    (c) => sourceRank(modelKind(model.index.interfaces.get(ifaceKey(dev, c.iface)))),
    (c) => c.iface,
  );
  return same.length ? { iface: same[0].iface, address: formatAddr(same[0].addr) } : null;
}

/** The interfaces of a device that take an address of a family at runtime (DHCP, SLAAC, DHCPv6). */
function autoAddressed(d: Device | undefined, v: 4 | 6): string[] {
  if (!d) return [];
  return deviceInterfaces(d)
    .filter((i) => (v === 4 ? runtimeIpv4(i) : autoIpv6(i.ipv6)))
    .map((i) => i.id);
}

/**
 * Check a communication (see the module comment). `snap` is the simulation
 * snapshot the context is (null: the configured model): its routing state
 * and acquired addresses.
 */
export function checkCommunication(model: Model, req: CommRequest, snap: AnalysisSnapshot | null = null, scope = 'Selected endpoints', depth = 0, failCtx?: RoutingCtx): CommCheck {
  const own = directCheck(model, req, snap, scope, depth, failCtx);
  if (own.error || !own.service || own.service.proto !== 'tcp' || depth > PROXY_LEGS) return own;
  return proxiedCheck(model, own, snap, scope, depth, failCtx) || own;
}

/** How many proxies in a row a check follows. */
const PROXY_LEGS = 4;

/**
 * A TCP connection that a proxy carries (analysis/proxy.ts; the simulation decides the same in sim/transport.ts): the
 * client of a forward proxy connects to the proxy instead, and a connection that ends at a reverse proxy goes on to a
 * server of its published service. Null: no proxy is on this connection.
 */
function proxiedCheck(model: Model, own: CommCheck, snap: AnalysisSnapshot | null, scope: string, depth: number, failCtx?: RoutingCtx): CommCheck | null {
  const port = (own.service as TraceService).port as number;
  const leg = (from: string, to: string, p: number, sport?: number): CommCheck => checkCommunication(model, { from, to, service: `tcp/${p}`, sport }, snap, scope, depth + 1, failCtx);
  const join = (base: CommCheck, verdict: Verdict, text: string, at: string, legs: CommCheck['legs']): CommCheck => {
    const layers = base.layers.filter((l) => l.id !== 'runtime').concat([{ id: 'proxy', verdict, text, detail: legs.map((x) => `${x.label}: ${x.check.headline}`), refs: ['device:' + at] }], base.layers.filter((l) => l.id === 'runtime'));
    const evaluated = layers.filter((l) => l.id !== 'runtime');
    const out: CommCheck = { ...base, request: own.request, service: own.service, serviceSource: own.serviceSource, to: own.to, layers, legs: own.legs.concat(legs), verdict: allOf(evaluated.map((l) => l.verdict)), headline: '' };
    for (const x of legs) out.remedies = out.remedies.concat(x.check.remedies);
    // (what fails before the proxy fails towards the proxy, not towards the destination behind it)
    out.headline = headlineOf({ ...out, to: base.to }, evaluated);
    return out;
  };
  // ---- the client's forward proxy, and that proxy's parents
  const client = own.from && own.from.device;
  let px = depth === 0 && client ? clientProxy(model, client, port, own.to && own.to.device) : null;
  if (px && client) {
    const base = leg(own.request.from.indexOf('/') >= 0 ? client : own.request.from, px.device, px.listener as number, own.request.sport);
    const first = px.device;
    const dest = own.to && own.to.address ? parseAddress(own.to.address) : null;
    const legs: CommCheck['legs'] = [];
    if (!dest) return join(base, 'indeterminate', `${client} asks its proxy ${first} for a destination without a known address`, first, legs);
    const target = own.to && own.to.device ? own.to.device : formatAddr(dest);
    for (let n = 0; px && n < PROXY_LEGS; n++) {
      const no = proxyRefusal(px, dest, port);
      if (no) return join(base, 'violated', no, px.device, legs);
      if (!px.parent) {
        const c = leg(px.device, formatAddr(dest), port);
        legs.push({ label: `The proxy ${px.device} → ${target}, over its own connection`, check: c });
        return join(base, c.verdict, c.verdict === 'satisfied' ? `Through the proxy ${first}: ${px.device} opens its own connection to ${target}` : `The proxy ${px.device} can't be shown to reach ${target}: ${c.headline}`, px.device, legs);
      }
      const to = formatAddr(px.parent.address);
      const c = leg(px.device, to, px.parent.port);
      legs.push({ label: `The proxy ${px.device} → its parent ${to}`, check: c });
      if (c.verdict !== 'satisfied') return join(base, c.verdict, `The proxy ${px.device} can't be shown to reach its parent ${to}: ${c.headline}`, px.device, legs);
      const next: ProxyConf | null = proxyOf(model.index.devices.get(addressOwner(model, to) || ''));
      if (!next || next.mode !== 'forward' || next.listener !== px.parent.port) return join(base, 'indeterminate', `The parent of ${px.device}, ${to}, is no forward proxy of the model: what it opens is not known`, px.device, legs);
      px = next;
    }
    return join(base, 'indeterminate', `More than ${PROXY_LEGS} proxies in a row: not followed further`, first, legs);
  }
  // ---- a reverse proxy at the destination
  // (behind a port forward: the inside end and the port asked there)
  const inside = own.trace && own.trace.inside;
  const at = inside ? inside.device : own.to && own.to.device;
  const portAt = inside && inside.service ? inside.service.port : port;
  const rev = at ? proxyOf(model.index.devices.get(at)) : null;
  const pub = rev && rev.mode === 'reverse' ? rev.published.find((x) => x.port === portAt) : undefined;
  if (!at || !pub) return null;
  const targets = pub.address ? [formatAddr(pub.address)] : pub.servers;
  const legs = targets.map((x) => ({ label: `The proxy ${at} → ${x}, over its own connection`, check: leg(at, x, pub.serverPort) }));
  const ok = legs.filter((x) => x.check.verdict === 'satisfied').length;
  // (a server that is down has no address that is up: the proxy leaves it out, as the simulation does)
  const down = legs.filter((x) => x.check.verdict === 'violated' && x.check.layers.some((l) => l.id === 'address' && l.verdict === 'violated')).length;
  const verdict: Verdict = !legs.length ? 'violated' : ok && ok + down === legs.length ? 'satisfied' : ok ? 'partial' : allOf(legs.map((x) => x.check.verdict));
  const list = targets.join(', ');
  const text = verdict === 'satisfied' ? `The reverse proxy ${at} opens its own connection to ${list}` : verdict === 'partial' ? `The reverse proxy ${at} reaches ${ok} of its ${legs.length} servers (${list})` : `The reverse proxy ${at} can't be shown to reach ${list || 'any server'}${legs.length ? ': ' + legs[0].check.headline : ''}`;
  return join(own, verdict, text, at, legs);
}

/** The check of one connection from end to end, as if no proxy were on it. */
function directCheck(model: Model, req: CommRequest, snap: AnalysisSnapshot | null = null, scope = 'Selected endpoints', depth = 0, failCtx?: RoutingCtx): CommCheck {
  // (a failure condition of the configured model: its routing context; a snapshot has its own)
  const ctx: RoutingCtx = snap ? snap.ctx : failCtx || {};
  const context: AnalysisContext = snap ? { kind: 'snapshot', at: snap.at, scope } : configuredContext(scope);
  const from = parseCommEnd(model, req.from);
  if (typeof from === 'string') return failed(req, 'Source: ' + from, context);
  if (from.kind === 'name') return failed(req, 'Source: a host name is no source; give the device', context);
  if (from.kind === 'service') return failed(req, `Source: ${from.text} is a service; give the device or a client application`, context);
  const fromDev = endDevice(model, from, ctx);
  if (!fromDev) return failed(req, `Source: no device of the model has ${from.text}`, context);
  // ---- where to: given, or the client application's configured peer / broker
  let toText = req.to !== undefined ? req.to.trim() : '';
  let peerNote = '';
  const clientApp = from.kind === 'app' && from.profile.client ? from : null;
  if (!toText && clientApp) {
    const a = clientApp.app;
    if (clientApp.profile.id === 'mqtt_client') {
      if (!a.broker) return failed(req, `Destination: ${from.text} names no broker`, context);
      toText = `${a.broker}/mqtt_broker`;
      peerNote = `its broker ${a.broker}`;
    } else if (a.peer) {

      toText = a.peer;
      peerNote = `its peer ${a.peer}`;
    } else return failed(req, `Destination: ${from.text} has no peer`, context);
  }
  if (!toText) return failed(req, 'Destination: enter a device, an interface, an address, an application or a service', context);
  const to = parseCommEnd(model, toText);
  if (typeof to === 'string') {
    // a broker without the service: say so precisely
    if (clientApp && clientApp.profile.id === 'mqtt_client') return failed(req, `Destination: ${clientApp.app.broker} runs no MQTT broker service`, context);
    return failed(req, 'Destination: ' + to, context);
  }
  // ---- the service: given, else the destination's listener, else the client's peer port
  let svc: TraceService | null = null;
  let serviceSource = '';
  const given = parseService(req.service);
  if (typeof given === 'string') return failed(req, 'Service: ' + given, context);
  if (given) {
    svc = given;
    serviceSource = 'given';
  } else if (to.kind === 'app' && to.profile.listener && to.app.port !== undefined) {
    svc = { proto: to.profile.transport, port: to.app.port };
    serviceSource = `the listener ${to.text}`;
  } else if (to.kind === 'service') {
    svc = { proto: to.service.proto, port: to.service.port };
    serviceSource = `the ${to.service.label} of ${to.device}`;
  } else if (clientApp && clientApp.app.port !== undefined) {
    svc = { proto: clientApp.profile.transport, port: clientApp.app.port };
    serviceSource = `the port of ${clientApp.text}`;
  }
  if (req.sport !== undefined) {
    if (!Number.isInteger(req.sport) || req.sport < 1 || req.sport > 65535) return failed(req, 'Source port: a whole number from 1 to 65535', context);
    if (!svc || svc.proto === 'icmp') return failed(req, `Source port: only a TCP or UDP service has one — ${svc ? 'ICMP has none' : 'give the service too'}`, context);
  }
  if (to.kind === 'app' && !to.profile.listener) return failed(req, `Destination: ${to.text} is a ${to.profile.short}, not a listener: nothing connects to it`, context);
  // an address written as an address has its family: a different one asked for is a contradiction
  if (req.family) {
    for (const [what, e] of [['Source', from], ['Destination', to]] as Array<[string, typeof from]>) {
      const a = e.kind === 'end' && e.end.kind === 'address' ? parseAddress(e.end.address) : null;
      if (a && a.version !== req.family) return failed(req, `${what}: ${e.text} is an IPv${a.version} address, not IPv${req.family}`, context);
    }
  }
  // ---- the address family: the client's (ip_version, an address peer), else what the ends have
  const famOf = (): 4 | 6 | undefined => {
    if (req.family) return req.family;
    if (clientApp) return appFamily(clientApp.app);
    if (to && typeof to !== 'string' && to.kind === 'end' && to.end.kind === 'address') {
      const a = parseAddress(to.end.address);
      return a ? a.version : undefined;
    }
    return undefined;
  };
  const fam = famOf();
  const layers: CommLayer[] = [];
  const legs: CommCheck['legs'] = [];
  const out: CommCheck = { request: req, verdict: 'indeterminate', headline: '', layers, legs, remedies: [], info: resultInfo(context) };
  if (svc) {
    out.service = svc;
    out.serviceSource = serviceSource;
  }
  // ---- name resolution (a host name the client uses, or one given as the destination)
  let toAddr: string | undefined;
  let toDev: string | undefined;
  let toIface: string | undefined;

  const hostName = to.kind === 'name' ? to.name : '';
  if (hostName) {
    const name = hostName;
    const qtype = (fam || 4) === 6 ? 'AAAA' : 'A';
    const nl = nameLayer(model, fromDev, name, qtype, snap, depth, failCtx);
    layers.push(nl.layer);
    for (const l of nl.legs) legs.push(l);
    if (nl.address) {
      toAddr = nl.address;
      toDev = addressOwner(model, nl.address);
    }
  }
  // ---- the destination of an application or service: its bind interface's (or listen) address; a plain end is the tracer's choice
  if (to.kind === 'app' || to.kind === 'service') {
    toDev = to.device;
    const bind = to.kind === 'app' ? to.app.bind : undefined;
    const listenAddr = to.kind === 'service' ? to.service.address : undefined;
    if (listenAddr) {
      toAddr = listenAddr;
      const own = connectedIn(model, to.device, ctx).find((c) => formatAddr(c.addr) === listenAddr);
      if (own) toIface = own.iface;
    } else {
      const pick = appAddress(model, to.device, fam || 4, bind, ctx);
      if (pick) {
        toAddr = pick.address;
        toIface = pick.iface;
      }
    }
  }
  // ---- the addresses the ends have (before anything is traced)

  const srcEnd: TraceEnd = from.kind === 'end' ? from.end : { kind: 'device', device: fromDev };
  const srcChoices = endpointChoices(model, srcEnd, ctx).filter((c) => fam === undefined || c.version === fam);
  const addr: CommLayer = { id: 'address', verdict: 'satisfied', text: '', detail: [], refs: ['device:' + fromDev] };
  layers.unshift(addr);
  // ("has no IPv4 address", or "has no address" when the family is open)
  const famText = fam ? `IPv${fam} ` : '';
  /** an end without an address: indeterminate where one is assigned at runtime (the configured model), else violated */
  const noAddress = (dev: string, what: string, bind?: string): void => {
    // (in a failure: the interfaces that have an address may be down)
    const down = connectedIn(model, dev, ctx).filter((c) => (fam === undefined || c.addr.version === fam) && (bind === undefined || c.iface === bind) && !!ctx.up && !ctx.up(dev, c.iface));
    if (down.length) {
      addr.verdict = 'violated';
      addr.detail.push(`${dev}:${down.map((c) => c.iface).filter((x, k, a) => a.indexOf(x) === k).join(', ')} ${down.length === 1 ? 'is' : 'are'} down: ${dev} has no ${famText}address that is up`);
      addr.refs.push(`iface:${dev}:${down[0].iface}`);
      return;
    }
    const auto = autoAddressed(model.index.devices.get(dev), fam || 4).filter((i) => bind === undefined || i === bind);
    if (auto.length && !snap) {
      if (addr.verdict !== 'violated') addr.verdict = 'indeterminate';
      addr.detail.push(`${dev}:${auto[0]} takes its ${fam === 6 ? 'IPv6' : 'IPv4'} address ${fam === 6 ? 'by SLAAC or DHCPv6' : 'by DHCP'} at runtime: the configured model has no ${what} address. Analyze a simulation snapshot to use the address it acquired.`);
      addr.refs.push(`iface:${dev}:${auto[0]}`);
    } else {
      addr.verdict = 'violated';
      addr.detail.push(snap && auto.length ? `${dev}:${auto[0]} has no ${famText}address at the snapshot (not acquired yet)` : bind !== undefined ? `${dev}:${bind}, the bind interface of ${to.text}, has no ${famText}address` : `${dev} has no ${famText}address${what === 'source' && from.kind === 'end' && from.end.kind === 'iface' ? ' on ' + from.end.iface : ''}`);
    }
  };
  if (!srcChoices.length) noAddress(fromDev, 'source');
  if ((to.kind === 'app' || to.kind === 'service') && !toAddr) noAddress(to.device, 'destination', to.kind === 'app' ? to.app.bind : undefined);
  // ---- the path (and the policy on it)
  const runtimeLayer = (): CommLayer => ({
    id: 'runtime',
    verdict: 'unsupported',
    text: 'Not established by static analysis: that the application accepts the connection, authentication, protocol behaviour, service health and completion',
    detail: [svc && svc.proto === 'tcp' ? 'A TCP session (handshake, retransmissions, timeouts) is not evaluated.' : 'No packet is exchanged: a static analysis sends nothing.', 'A simulation can exchange it: the action is prefilled, not started.'],
    refs: [],
  });
  const nameFailed = layers.some((l) => l.id === 'name' && l.verdict !== 'satisfied');
  const blocked = addr.verdict !== 'satisfied' || (to.kind === 'name' && !toAddr);
  if (blocked || (nameFailed && !toAddr)) {
    layers.push({ id: 'path', verdict: addr.verdict === 'violated' ? 'violated' : 'indeterminate', text: 'Not traced: ' + (addr.verdict !== 'satisfied' ? 'an end has no address to trace with' : 'the name does not resolve'), detail: [], refs: [] });
  } else {
    let dst = to.kind === 'end' ? to.text : (toAddr as string);
    // a destination device: the interface a sender of the simulation takes for it (appAddress), not another of its
    // interfaces — named with the device, so the device stays the destination (an address alone may be several devices')
    let dstAddr = to.kind === 'end' && to.end.kind === 'address' ? to.end.address : toAddr || '';
    if (to.kind === 'end' && to.end.kind === 'device') {
      const pick = appAddress(model, to.end.device, fam || 4, undefined, ctx) || (fam ? null : appAddress(model, to.end.device, 6, undefined, ctx));
      if (pick) {
        dst = `${to.end.device}:${pick.iface}`;
        dstAddr = pick.address;
      }
    } else if (to.kind === 'end' && to.end.kind === 'iface') {
      const c = endpointChoices(model, to.end, ctx).find((x) => fam === undefined || x.version === fam);
      if (c) dstAddr = c.address;
    }
    // a source device (or client application) without an interface: the route's egress gives the address, as the
    // simulation's sender takes it (egressSource mirrors transport.ts pickSource), not the first address by kind
    let src = from.kind === 'end' ? from.text : fromDev;
    let srcHow = '';
    if (dstAddr && (from.kind === 'app' || (from.kind === 'end' && from.end.kind === 'device'))) {
      const eg = egressSource(model, fromDev, dstAddr, ctx);
      if (eg) {
        src = `${fromDev}:${eg.iface}`;
        srcHow = `the route to ${dstAddr} leaves ${fromDev} by ${eg.iface}: its address is the source, as the simulation’s sender takes it`;
      }
    }
    // (the family the check decided goes to the tracer too: it resolves a device or an interface in it, never in the other)
    const treq = { from: src, to: dst, service: svc ? (svc.proto === 'icmp' ? 'icmp' : `${svc.proto}/${svc.port}`) : undefined, vrf: req.vrf, family: fam, sport: req.sport };
    const trace = tracePath(model, treq, ctx);
    // (the question as asked stays the trace's request: the interfaces chosen for a device are its effective ends)
    trace.request = { ...trace.request, from: from.kind === 'end' ? from.text : fromDev, to: to.kind === 'end' ? to.text : trace.request.to };
    out.trace = trace;
    if (trace.error) {
      if (/^Destination: .* has no (IPv[46] )?address/.test(trace.error) && toDev === undefined && to.kind === 'end' && to.end.kind !== 'address') noAddress(to.end.device, 'destination');
      layers.push({ id: 'path', verdict: addr.verdict === 'violated' || trace.refused ? 'violated' : 'indeterminate', text: trace.error, detail: [], refs: [] });
    } else {
      const o = traceOutcome(trace);
      out.outcome = o;
      const s = trace.source;
      const d = trace.dest;
      if (s) {
        addr.text = `From ${s.device}${s.iface ? ':' + s.iface : ''} · ${s.address || 'no address'}${s.iface && s.address ? ` (${ADDR_METHOD_TEXT[methodOf(snap, s.device, s.iface, s.address)]})` : ''}`;
        if (s.iface) addr.refs.push(`iface:${s.device}:${s.iface}`);
        const same = srcChoices.filter((c) => !s.address || c.version === (parseAddress(s.address) as { version: 4 | 6 }).version);
        if (same.length > 1) addr.detail.push(`${fromDev} has ${same.length} addresses of this family that could be the source; ${srcHow || `the tracer uses ${s.address} (no route leaves ${fromDev} towards the destination: loopbacks first, then by interface)`}`);
      }
      if (d) {
        const how = d.device && d.iface ? ADDR_METHOD_TEXT[methodOf(snap, d.device, d.iface, d.address)] : 'no modeled device has it';
        addr.detail.unshift(`To ${d.device ? d.device + (d.iface ? ':' + d.iface : '') + ' · ' : ''}${d.address} (${how})${to.kind === 'app' && to.app.bind ? `: the bind interface of ${to.text}` : to.kind === 'app' || (to.kind === 'end' && to.end.kind === 'device') ? ': the address a sender takes for the device (first interface, loopbacks last)' : ''}`);
        if (d.device) addr.refs.push(d.iface ? `iface:${d.device}:${d.iface}` : 'device:' + d.device);
        if (toDev && d.device && d.device !== toDev) addr.detail.push(`${d.address} is also an address of ${d.device}: the trace follows ${d.device}`);
      }
      out.from = s ? { device: s.device, iface: s.iface, address: s.address, text: `${s.device}${s.iface ? ':' + s.iface : ''}${s.address ? ' · ' + s.address : ''}` } : { device: fromDev, text: fromDev };
      out.to = d ? { device: d.device, iface: d.iface, address: d.address, text: `${d.device ? d.device + (d.iface ? ':' + d.iface : '') + ' · ' : ''}${d.address}` } : { text: to.text };
      layers.push(pathLayer(trace, o));
      layers.push(policyLayer(model, trace, o, svc));
      // ---- the listener where it arrives
      const listens = svc && svc.proto !== 'icmp' ? listenerLayer(model, trace, o, svc) : null;
      if (listens) layers.push(listens.layer);
      out.reverse = reverseOf(model, trace, ctx);
      const ret = returnLayer(model, trace, o, out.reverse, !req.oneWay && needsAnswer(svc));
      if (ret) layers.push(ret);
      out.remedies = remediesOf(model, trace, 'there', ctx).concat(listens && listens.fix ? [listens.fix] : [], ret && ret.verdict !== 'satisfied' && out.reverse ? remediesOf(model, out.reverse.trace, 'back', ctx) : []);
    }
  }
  if (!addr.text) addr.text = addr.verdict === 'satisfied' ? 'The ends have addresses' : (addr.detail[0] || 'An end has no address').replace(/\. Analyze a simulation snapshot.*$/, '');
  if (!out.from) out.from = srcChoices.length ? { device: fromDev, iface: srcChoices[0].iface, address: srcChoices[0].address, text: `${fromDev}:${srcChoices[0].iface} · ${srcChoices[0].address}` } : { device: fromDev, text: fromDev };
  if (!out.to) out.to = toAddr ? { device: toDev, iface: toIface, address: toAddr, text: `${toDev ? toDev + (toIface ? ':' + toIface : '') + ' · ' : ''}${toAddr}` } : { device: toDev, text: to.text };
  if (peerNote) out.to.text += ` (${peerNote})`;

  layers.push(runtimeLayer());
  // ---- an MQTT publisher's subscribers: each over its own connection to the broker
  if (clientApp && clientApp.profile.id === 'mqtt_client' && clientApp.app.publish.length && depth === 0 && clientApp.app.broker) {
    const broker = clientApp.app.broker;
    for (const sd of model.devices.slice().sort((a, b) => (a.id < b.id ? -1 : 1))) {
      for (const sa of sd.applications || []) {
        if (sa.profile !== 'mqtt_client' || sa.broker !== broker || (sd.id === fromDev && sa.id === clientApp.app.id)) continue;
        const topics = clientApp.app.publish.filter((t) => sa.subscribe.some((f) => topicMatches(f, t)));
        if (!topics.length) continue;
        const sub = checkCommunication(model, { from: `${sd.id}/${sa.id}` }, snap, scope, depth + 1, failCtx);
        legs.push({ label: `Broker ${broker} → subscriber ${sd.id}/${sa.id} (${topics.join(', ')}), over the subscriber’s own connection`, check: sub });
      }
    }
  }
  // ---- the verdict: every evaluated layer (the runtime layer is never a conclusion)
  const evaluated = layers.filter((l) => l.id !== 'runtime');
  out.verdict = allOf(evaluated.map((l) => l.verdict));
  out.headline = headlineOf(out, evaluated);
  // ---- assumptions and limits
  out.info = resultInfo(
    context,
    ['Routing, layer 2 and the modeled policies decide as the path tracer does (a model-based approximation).'].concat(svc ? [`The service is ${svcText(svc)} (${serviceSource}).`] : []),
    ['The answer is checked as the policies see it (a stateful one passes the answer to what it passed); session timers are the simulation’s.', 'Runtime behaviour: authentication, protocol acceptance, service health and completion.'].concat(out.outcome && out.outcome.truncated ? ['Equal-cost paths beyond the evaluated ones.'] : []),
  );
  // (the simulation handoff is made from the check's identity: analysis/comm-identity.ts)
  return out;
}

/** The path layer: the tracer's outcome over every path; a policy stop is the policy layer's, not a routing failure. */
function pathLayer(t: Trace, o: TraceOutcome): CommLayer {
  const refs: string[] = [];
  const routed = o.groups.filter((g) => g.reason !== 'denied');
  const denied = o.groups.filter((g) => g.reason === 'denied');
  const n = (k: string): number => routed.filter((g) => g.kind === k).reduce((s, g) => s + g.count, 0);
  const total = routed.reduce((s, g) => s + g.count, 0);
  let verdict: Verdict;
  if (!total) verdict = 'indeterminate';
  else if (n('reached') === total) verdict = 'satisfied';
  else if (n('stopped') === total) verdict = 'violated';
  else if (n('reached') === 0 && n('unsure')) verdict = 'indeterminate';
  else if (n('reached') === 0 && n('stopped') === 0) verdict = 'beyond';
  else verdict = 'partial';
  for (const g of o.groups) if (g.kind === 'stopped') refs.push('device:' + g.device);
  for (const p of t.paths) if (p.end.kind === 'reached' && p.end.unsure && refs.indexOf(p.end.unsure.ref) < 0) refs.push(p.end.unsure.ref);
  const lines = outcomeLines(o);
  let text = lines.join('; ');
  if (!total && denied.length) text = `Routing reaches ${denied.map((g) => g.device).join(', ')}, where a policy stops it: the rest of the path is not evaluated`;
  else if (denied.length) text += '; the denied paths are the policy’s';
  if (o.truncated && verdict === 'satisfied') text += ' (not every equal-cost path was evaluated)';
  const detail = o.groups.filter((g) => g.detail).map((g) => `${g.device}: ${g.detail}`);
  return { id: 'path', verdict, text, detail, refs };
}

/** The policy layer: the decisions of the filtering devices on the evaluated paths. */
function policyLayer(model: Model, t: Trace, o: TraceOutcome, svc: TraceService | null): CommLayer {
  const denied = o.groups.filter((g) => g.reason === 'denied');
  if (denied.length) {
    const all = denied.reduce((s, g) => s + g.count, 0) === o.total;
    return {
      id: 'policy',
      verdict: all ? 'violated' : 'partial',
      text: `${all ? 'Denied' : 'Denied on some paths'} at ${denied.map((g) => g.device).join(', ')}: ${denied[0].detail || ''}`,
      detail: denied.map((g) => `${g.count} path${g.count === 1 ? '' : 's'} denied at ${g.device}: ${g.detail}`),
      refs: denied.map((g) => 'device:' + g.device),
    };
  }
  // the filtering devices passed, and what they said
  const said: string[] = [];
  const filters = new Set<string>();
  let unknown = false;
  const lacks: string[] = [];
  for (const p of t.paths) {
    p.hops.forEach((h, k) => {
      const d = model.index.devices.get(h.device);
      if (!d || k === 0) return;
      const c = capabilities(d);
      if (!(c.firewallPolicy || c.securityGateway || c.vpnOnlyTransit || !!d.policy)) return;
      filters.add(h.device);
      for (const x of h.why ? h.why.policy : []) {
        const line = `${h.device}: ${x}`;
        if (said.indexOf(line) < 0) said.push(line);
      }
    });
    // (what a filtering device could not decide, as recorded: a service, a source, a source port, or nothing input gives: not evaluated)
    for (const h of p.hops) for (const u of h.why && h.why.policyUndecided ? h.why.policyUndecided : []) {
      unknown = true;
      filters.add(u.device);
      if (lacks.indexOf(u.by) < 0) lacks.push(u.by);
    }
    for (const h of p.hops) for (const l2 of h.l2) {
      const d = model.index.devices.get(l2);
      if (d && (capabilities(d).securityGateway || (capabilities(d).inspection && inspectionList(model, l2).length) || (filtersBridged(d) && policyKind(model, d)))) filters.add(l2);
      // (a Layer 2 switch's decision is said in the hop that crosses it)
    }
  }
  if (!filters.size) return { id: 'policy', verdict: 'satisfied', text: 'No modeled policy on the path', detail: [], refs: [] };
  // undecided is never permitted: indeterminate, saying what it lacks
  // not evaluated (a policy not stated, a row that can't be evaluated): no input decides it — reached is not allowed
  if (unknown && lacks.indexOf('not-evaluated') >= 0) {
    const ne: string[] = [];
    for (const p of t.paths) for (const h of p.hops) for (const u of h.why && h.why.policyUndecided ? h.why.policyUndecided : []) if (u.by === 'not-evaluated' && ne.indexOf(u.device) < 0) ne.push(u.device);
    return { id: 'policy', verdict: 'indeterminate', text: `The policy of ${ne.join(', ')} is not evaluated: reaching the destination does not show that it is allowed`, detail: said, refs: ne.map((x) => 'device:' + x) };
  }
  if (unknown && lacks.indexOf('source') >= 0 && lacks.indexOf('service') < 0) return { id: 'policy', verdict: 'indeterminate', text: `${Array.from(filters).join(', ')} decide${filters.size === 1 ? 's' : ''} by the source address: give a source to evaluate the decision`, detail: said, refs: Array.from(filters).map((x) => 'device:' + x) };
  if (unknown && lacks.indexOf('ext-headers') >= 0 && lacks.indexOf('service') < 0 && lacks.indexOf('source') < 0) return { id: 'policy', verdict: 'indeterminate', text: `${Array.from(filters).join(', ')} decide${filters.size === 1 ? 's' : ''} by an IPv6 extension header, which a static check does not know: the simulation decides it per packet`, detail: said, refs: Array.from(filters).map((x) => 'device:' + x) };
  if (unknown && lacks.indexOf('source-port') >= 0 && lacks.indexOf('service') < 0 && lacks.indexOf('source') < 0) return { id: 'policy', verdict: 'indeterminate', text: `${Array.from(filters).join(', ')} decide${filters.size === 1 ? 's' : ''} by the client's source port, which it chooses at run time: give the Source port in Trace path to decide it (the simulation decides it per packet)`, detail: said, refs: Array.from(filters).map((x) => 'device:' + x) };
  if (unknown || (!svc && filters.size)) return { id: 'policy', verdict: 'indeterminate', text: `${Array.from(filters).join(', ')} filter${filters.size === 1 ? 's' : ''} by service: give a service (or an application) to evaluate the decision`, detail: said, refs: Array.from(filters).map((x) => 'device:' + x) };
  // INSPECT: passed for further inspection by the device, which is not simulated — said with the verdict
  const inspected = said.filter((x) => x.indexOf('for further inspection') >= 0).map((x) => x.slice(0, x.indexOf(':')));
  return { id: 'policy', verdict: 'satisfied', text: `Permitted by ${Array.from(filters).join(', ')}${inspected.length ? ` (${inspected.join(', ')}: passed for further inspection by the device, not simulated — reached is not allowed)` : ''}`, detail: said, refs: Array.from(filters).map((x) => 'device:' + x) };
}

/** The listener layer: does the reached device take the port on the address the traffic arrives at? */
function listenerLayer(model: Model, t: Trace, o: TraceOutcome, asked: TraceService): { layer: CommLayer; fix?: Remedy } {
  // (behind a port forward: the inside address and port)
  const svc = (t.inside && t.inside.service) || asked;
  const at = t.inside ? t.inside.address : t.dest ? t.dest.address : '';
  const port = svc.port as number;
  const proto = svc.proto as 'tcp' | 'udp';
  const reached = t.paths.map((p) => p.end).filter((e) => e.kind === 'reached');
  if (!reached.length) {
    const v: Verdict = o.verdict === 'beyond' ? 'beyond' : 'indeterminate';
    return { layer: { id: 'listener', verdict: v, text: v === 'beyond' ? 'The destination is outside the model: its listener is not known' : 'Not evaluated: no path reaches the destination', detail: [], refs: [] } };
  }
  const e = reached[0] as { kind: 'reached'; device: string; iface?: string };
  const d = model.index.devices.get(e.device);
  const arrives = `${e.device}${e.iface ? ':' + e.iface : ''}${at ? ' (' + at + ')' : ''}`;
  // the DNS and DHCP servers take their ports as services
  const ns = namedServices(d).find((s) => (s.id === 'dns' || s.id === 'dhcp') && s.proto === proto && s.port === port);
  if (ns) {
    if (ns.address && at && ns.address !== at) return { layer: { id: 'listener', verdict: 'violated', text: `The ${ns.label} of ${e.device} listens on ${ns.address} only; the traffic arrives at ${at}`, detail: [], refs: ['device:' + e.device] } };
    return { layer: { id: 'listener', verdict: 'satisfied', text: `The ${ns.label} of ${e.device} takes ${proto.toUpperCase()} ${port}`, detail: ['A configured listener establishes that the configuration is consistent, not that the service answers.'], refs: ['device:' + e.device] } };
  }
  const managed = managementLayer(model, t, e.device, proto, port);
  if (managed) return managed;
  const L = deviceListening(model, e.device, writtenListening(d));
  const shut = !portsMatch(L.rules, proto, port);
  const moved = shut && !L.written ? movedSsh(model, e.device, { proto, port, iface: (t.inside && t.inside.iface) || e.iface }) : null;
  if (shut) return { ...(moved ? { fix: { way: 'there' as const, text: moved.fix.text, at: { ref: 'device:' + e.device, field: moved.fix.field } } } : {}), layer: { id: 'listener', verdict: 'violated', text: `Nothing listens on ${proto.toUpperCase()} ${port} at ${e.device}${moved ? `: ${moved.why}` : ` (${L.text})`}`, detail: ['The address is reachable; the port is closed: a TCP RST or an ICMP port unreachable in the simulation.'], refs: ['device:' + e.device] } };
  const bound = L.written ? null : boundInterfaces(model, e.device, proto, port);
  if (bound && (e.iface === undefined || bound.indexOf(e.iface) < 0)) {
    return { layer: { id: 'listener', verdict: 'violated', text: `${proto.toUpperCase()} ${port} at ${e.device} listens on ${bound.join(', ')} only; the traffic arrives at ${arrives}`, detail: ['A listener bound to an interface takes only what is addressed to that interface’s addresses.'], refs: bound.map((b) => `iface:${e.device}:${b}`) } };
  }
  const app = appListeners(d).find((x) => x.proto === proto && x.port === port && (x.bind === undefined || x.bind === e.iface));
  const svcL = serviceListeners(d).find((x) => x.proto === proto && x.port === port);
  const who = app ? `the application ${e.device}/${app.app}` : svcL ? `its ${svcL.owner}` : L.written ? 'its listening attribute' : 'a relation it serves';
  return { layer: { id: 'listener', verdict: 'satisfied', text: `${proto.toUpperCase()} ${port} at ${arrives}: ${who} listens${app && app.bind ? ' on ' + app.bind : ''}`, detail: ['A configured listener establishes that the configuration is consistent, not that the application accepts or answers.'], refs: ['device:' + e.device] } };
}

/** The listener layer at a managed device's SSH, Telnet, HTTP, HTTPS or SNMP port (management-access.ts): per path, for its source differs behind a NAT. */
function managementLayer(model: Model, t: Trace, dev: string, proto: 'tcp' | 'udp', port: number): { layer: CommLayer; fix?: Remedy } | null {
  const d = model.index.devices.get(dev);
  const own = writtenListening(d);
  const written = own !== undefined ? deviceListening(model, dev, own).rules : undefined;
  const found: ManagementAnswer[] = [];
  for (const p of t.paths) {
    if (p.end.kind !== 'reached' || p.end.device !== dev) continue;
    const src = arrivingSource(t, p);
    const a = managementAnswer(model, dev, { proto, port, iface: (t.inside && t.inside.iface) || p.end.iface, src: src !== undefined ? parseAddress(src) || undefined : undefined, ...(written ? { written } : {}) });
    if (!a) return null;
    found.push(a);
  }
  if (!found.length) return null;
  const open = found.filter((a) => a.verdict === 'open').length;
  const bad = found.find((a) => a.verdict === 'closed') || found.find((a) => a.verdict === 'undecided');
  const name = `${proto.toUpperCase()} ${port} at ${dev}`;
  const refs = ['device:' + dev];
  if (!bad) return { layer: { id: 'listener', verdict: 'satisfied', text: `${name}: ${found[0].why} listens`, detail: ['A configured listener establishes that the configuration is consistent, not that the login or the query succeeds.'], refs } };
  const fix: Remedy | undefined = bad.fix ? { way: 'there', text: bad.fix.text, at: { ref: refs[0], field: bad.fix.field } } : undefined;
  const text = bad.verdict === 'undecided' ? `${name}: ${bad.why}` : bad.source ? `${name} does not take this source: ${bad.why}` : `Nothing listens on ${name}: ${bad.why}`;
  const verdict: Verdict = open && bad.verdict === 'closed' ? 'partial' : bad.verdict === 'closed' && found.every((a) => a.verdict === 'closed') ? 'violated' : 'indeterminate';
  return { layer: { id: 'listener', verdict, text: verdict === 'partial' ? `On some paths: ${text}` : text, detail: bad.verdict === 'undecided' ? ['The simulation takes what is not stated as closed.'] : [], refs }, ...(fix ? { fix } : {}) };
}

/** The name layer: the source's resolvers, the path to the first that answers, and its answer. */
function nameLayer(model: Model, dev: string, name: string, qtype: 'A' | 'AAAA', snap: AnalysisSnapshot | null, depth: number, failCtx?: RoutingCtx): { layer: CommLayer; address?: string; legs: Array<{ label: string; check: CommCheck }> } {
  const rs = resolversOf(model, dev);
  if (!rs.length) return { layer: { id: 'name', verdict: 'indeterminate', text: `${dev} has no DNS server configured (no dns_servers, and no DHCP scope that gives one): ${name} can’t be resolved within the model`, detail: [], refs: ['device:' + dev] }, legs: [] };
  const detail: string[] = [];
  const legs: Array<{ label: string; check: CommCheck }> = [];
  for (const r of rs) {
    const owner = addressOwner(model, r.address);
    if (!owner) {
      detail.push(`${r.address} (from ${r.source}) is not an address of the model: its answer is not known`);
      continue;
    }
    const a = answerAt(model, owner, name, qtype);
    detail.push(`${r.address} (${owner}, from ${r.source}): ${a.why}`);
    if (depth === 0) {
      const q = checkCommunication(model, { from: dev, to: owner + '/dns' }, snap, 'Selected endpoints', depth + 1, failCtx);
      legs.push({ label: `DNS query from ${dev} to ${owner} (${r.address})`, check: q });
      if (q.verdict !== 'satisfied' && a.rcode === 'NOERROR' && a.addresses.length) {
        return { layer: { id: 'name', verdict: q.verdict === 'violated' ? 'violated' : 'indeterminate', text: `${owner} would answer ${name} = ${a.addresses[0]}, but the query ${q.verdict === 'violated' ? 'does not get there' : 'is not established'}: ${q.headline}`, detail, refs: ['device:' + owner] }, address: a.addresses[0], legs };
      }
    }
    if (a.rcode === 'NOERROR' && a.addresses.length) return { layer: { id: 'name', verdict: 'satisfied', text: `${name} resolves to ${a.addresses.join(', ')} (${a.server}${a.forwarder ? ', via the forwarder ' + a.forwarder : ''}, zone ${a.zone})`, detail, refs: ['device:' + owner] }, address: a.addresses[0], legs };
    if (a.rcode === 'NXDOMAIN' || a.rcode === 'NOERROR') return { layer: { id: 'name', verdict: 'violated', text: a.why, detail, refs: ['device:' + owner] }, legs };
  }
  return { layer: { id: 'name', verdict: 'indeterminate', text: `No resolver of ${dev} in the model answers ${name}`, detail, refs: [] }, legs };
}

/** Why the answer does not come back, in words that follow "Reaches x, but …"; the devices it is about. */
export function returnFailure(rev: { trace: Trace; outcome: TraceOutcome }): { text: string; refs: string[] } {
  const g = rev.outcome.groups.find((x) => x.kind === 'stopped');
  if (!g) return { text: rev.trace.error || 'the way back is not established', refs: [] };
  const from = rev.trace.source ? rev.trace.source.device : '';
  const to = rev.trace.dest ? rev.trace.dest.address : 'the source';
  const refs = ['device:' + g.device];
  if (g.reason === 'denied') return { text: `the answer is denied at ${g.device}: ${g.detail}`, refs };
  if (g.reason === 'no-route' && g.device === from) return { text: `${from} has no route back to ${to}`, refs };
  if (g.reason === 'no-route') return { text: `the answer stops at ${g.device}, which has no route back to ${to}`, refs };
  return { text: `the answer stops at ${g.device}: ${g.detail}`, refs };
}

/** The policies on a trace's way that could not decide it (a service, a port, a row not evaluated): their texts. */
export function undecidedOn(t: Trace): string[] {
  const out: string[] = [];
  for (const p of t.paths) for (const h of p.hops) for (const u of (h.why && h.why.policyUndecided) || []) if (out.indexOf(u.text) < 0) out.push(u.text);
  return out;
}

/** The way back: does the answer reach the source? None when nothing arrived to answer, or nothing answers. */
function returnLayer(model: Model, t: Trace, o: TraceOutcome, rev: CommCheck['reverse'], needed: boolean): CommLayer | null {
  void model;
  if (!rev || !t.dest || !t.dest.device || !o.groups.some((g) => g.kind === 'reached')) return null;
  const to = t.source ? t.source.device : 'the source';
  const from = (t.inside && t.inside.device) || t.dest.device;
  if (!needed) return { id: 'return', verdict: 'satisfied', text: 'No answer is needed: the traffic goes one way', detail: rev.lines.slice(), refs: [] };
  const b = rev.outcome;
  const detail = rev.lines.concat(b.groups.filter((g) => g.detail).map((g) => `${g.device}: ${g.detail}`));
  if (rev.trace.error) return { id: 'return', verdict: 'indeterminate', text: `The way back is not traced: ${rev.trace.error}`, detail, refs: [] };
  if (b.verdict === 'violated') {
    const f = returnFailure(rev);
    return { id: 'return', verdict: 'violated', text: f.text.charAt(0) === 't' && f.text.indexOf('the answer') === 0 ? 'T' + f.text.slice(1) : f.text, detail, refs: f.refs };
  }
  const und = undecidedOn(rev.trace);
  if (b.verdict === 'satisfied' && !und.length) return { id: 'return', verdict: 'satisfied', text: `The answer of ${from} comes back to ${to}`, detail, refs: [] };
  if (b.verdict === 'partial') return { id: 'return', verdict: 'partial', text: `Only some paths back to ${to} arrive: ${returnFailure(rev).text}`, detail, refs: returnFailure(rev).refs };
  const unsure = b.groups.find((g) => g.kind === 'unsure');
  return { id: 'return', verdict: 'indeterminate', text: `Whether the answer of ${from} comes back is not decided: ${unsure ? unsure.detail : und[0] || outcomeLines(b).join('; ')}`, detail, refs: [] };
}

/** The reverse direction: reverse routing back to the source address, and whether it takes the same routers. */
function reverseOf(model: Model, t: Trace, ctx: RoutingCtx): CommCheck['reverse'] {
  const rq = returnRequest(t);
  const lines: string[] = [];
  if (!rq) {
    const tr: Trace = { request: { from: t.request.to, to: t.request.from }, paths: [], truncated: false, error: 'The destination is not a device of the model: there is no way back to trace' };
    return { trace: tr, outcome: traceOutcome(tr), symmetry: 'not comparable', lines: ['Reverse routing is not evaluated: the destination is outside the model.'] };
  }
  const back = tracePath(model, rq, ctx);
  const o = traceOutcome(back);
  const sym = !back.error && o.verdict === 'satisfied' && traceOutcome(t).verdict === 'satisfied' ? (isAsymmetric(t, back) ? 'asymmetric' : 'symmetric') : 'not comparable';
  lines.push(...outcomeLines(o));
  lines.push(sym === 'asymmetric' ? 'Asymmetric: the way back crosses other routers (a stateful device on one way sees only half of the exchange).' : sym === 'symmetric' ? 'Symmetric: the same routers in reverse.' : 'Symmetry is not compared: a direction does not reach.');
  lines.push('The policies on the way back decide it as an answer: a stateful one passes the answer to a request it passed, a stateless one needs a row for it. Session timers are not evaluated.');
  return { trace: back, outcome: o, symmetry: sym, lines };
}

function headlineOf(c: CommCheck, layers: CommLayer[]): string {
  const bad = layers.find((l) => l.verdict === 'violated');
  if (bad) {
    if (bad.id === 'policy') return `Blocked by policy: ${bad.text.replace(/^Denied( on some paths)? at /, 'at ')}`;
    if (bad.id === 'listener') return `Reachable, but ${/^[A-Z][a-z]/.test(bad.text) ? bad.text.charAt(0).toLowerCase() + bad.text.slice(1) : bad.text}`;
    if (bad.id === 'path') return `Unreachable: ${bad.text}`;
    if (bad.id === 'return') return `Reaches ${c.trace && c.trace.inside && c.trace.inside.device ? c.trace.inside.device : c.to && c.to.device ? c.to.device : 'the destination'}, but ${bad.text.replace(/^The answer/, 'the answer')}`;
    if (bad.id === 'name') return `Name resolution fails: ${bad.text}`;
    return bad.text;
  }
  const ind = layers.find((l) => l.verdict === 'indeterminate');
  if (ind) return `Indeterminate: ${ind.text}`;
  const part = layers.find((l) => l.verdict === 'partial');
  if (part) return `Partially reachable: ${part.text}`;
  const out = layers.find((l) => l.verdict === 'beyond');
  if (out) return `Beyond modeled scope: ${out.text}`;
  return c.service && c.service.proto !== 'icmp' ? 'Reachable within scope, and something listens there; runtime behaviour is not established' : 'Reachable within scope';
}

/** A communication check as text lines (exports, Copy as text). */
export function commText(c: CommCheck): string[] {
  const lines: string[] = [];
  lines.push(`Communication check: ${c.request.from} → ${c.request.to || '(its configured peer)'}${c.service ? ', ' + svcText(c.service) : ''}${c.request.sport !== undefined ? `, from source port ${c.request.sport}` : ''}`);
  if (c.error) {
    lines.push(c.error);
    return lines;
  }
  lines.push(`Verdict: ${c.headline}`);
  if (c.from) lines.push(`From: ${c.from.text}`);
  if (c.to) lines.push(`To: ${c.to.text}`);
  for (const l of c.layers) {
    lines.push(`  ${LAYER_LABEL[l.id]}: ${l.verdict} — ${l.text}`);
    for (const d of l.detail) lines.push(`      ${d}`);
  }
  for (const r of c.remedies) lines.push(`  What to do: ${r.text}`);
  for (const g of c.legs) {
    lines.push(`  ${g.label}: ${g.check.headline}`);
  }
  if (c.reverse && c.request.back) for (const x of c.reverse.lines) lines.push(`  Reverse: ${x}`);
  return lines;
}
