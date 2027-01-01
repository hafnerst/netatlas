/**
 * The path tracer: the way traffic from a source to a destination takes
 * through the model, hop by hop, as the routing tables of analysis/routing.ts
 * decide it. A model-based approximation, not a simulation of the
 * protocols:
 *
 *   * every router decides by its own table (connected networks, static
 *     routes, routes learned over routing adjacencies), in the VRF of the
 *     interface the traffic came in on; nothing leaks between VRFs;
 *   * a next hop is the device that has the next-hop address (or, for a
 *     virtual address of a redundancy group such as VRRP, its active
 *     member); between the two, the cables are found through layer-2
 *     devices (switches, access points, clouds), following the VLAN of the
 *     network where the link ends say which VLANs they carry, one shortest
 *     way (as a spanning tree would leave it), with all members of a LAG;
 *   * a tunnel interface encapsulates: the encapsulation stack is the
 *     tunnel relation at the interface and the tunnel relations it is
 *     carried `over`; the underlay is traced as a packet from the tunnel's
 *     source to its destination when the tables lead there, else it is the
 *     `over:` chain of the relation, down to its cables;
 *   * equal-cost next hops branch: every branch is followed (up to
 *     MAX_PATHS), the first one (in the tables' order) is the main path.
 *
 *   * virtual networking (analysis/trace-virtual.ts): a guest's vNIC leaves
 *     its host through its port group's virtual switch and the teaming's
 *     uplink (or its passthrough port); ends on one virtual switch or one
 *     container network meet inside the host, without a cable;
 *   * NAT, only for container bridges (a limited model): a container host
 *     forwards its bridge networks' traffic, and with NAT its source address
 *     becomes the host's (SNAT); a container behind NAT is reached from
 *     outside its host only at its host's address, on a published port
 *     (DNAT); a service it does not publish is not forwarded.
 *
 * ACLs, firewall policies, other NAT, policy routing and protocol timers are
 * not modelled. Results are sorted by values, never by the order of the
 * file.
 */
import { isForeignTunnel } from '../model/underlay';
import { carries as portCarries, endPortVlans, ingressVlan, portVlansText } from './net';
import { partsOf, passiveText } from '../model/cable-parts';
import { deviceRoutingRole, isLayer2Switch, capabilities } from '../model/capabilities';
import { addrKey, IpAddr, IpPrefix, parseAddress, parsePrefix } from '../model/ip';
import { pppoeServer, runtimeIpv4, runtimeIpv4Label } from '../model/pppoe';
import { lookupProtocol, protocolBase } from '../model/protocols';
import { Interface, Link, LinkEnd, Model, Relation, deviceInterfaces, ifaceKey, relationDevices, Device } from '../model/types';
import { endL2, interfaceVlanPorts, interfaceVlans, isBridgePort, associationOf, subinterfaceParent } from '../model/derive';
import { compareAddr, comparePrefix, formatAddr, inPrefix, linkLocal, networkOf, prefixText } from './ipmath';
import { VirtualGateway, trackedPriority, virtualGateways } from './identity';
import { sharedDomain, virtEnd, virtRefText } from './trace-virtual';
import { cnetNetworkId, cnetRef, vethNetwork } from '../model/virtual';
import { autoIpv6 } from '../model/ipv6';
import { inspectionBlock, inspectionList } from './inspection';
import { PolicyFlow, PolicyUnknown, filtersBridged, policyDecision, policyKind, policyStateful, relationTransport, udpSessionTimeout, undecided } from './policy';
import { dnatFor, natOpen, forwardsAt, hairpins, natOf, snatFor } from './nat';
import { managementRefusal } from './service-clients';
import { IKE_PORT, NATT_KEEPALIVE, NATT_PORT, natFound } from './nat-traversal';
import { followsPeer, relationProfile } from './relation-profile';
import { ikeOpener } from './tunnel-opener';
import { tunnelRefusal } from './tunnel-settings';
import type { Verdict } from './result';
import { vpnUndecided } from './vpn-routes';
import { decide, decideBreak, profileAt, rulesBetween, ruleServiceText, ruleText, domainOf } from './separation';
import { deviceTypeInText, deviceTypeLine, NO_DEVICE_TYPE, withArticle } from '../model/device-types';
import {
  Connected,
  Decision,
  DecisionHop,
  RibEntry,
  RoutingCtx,
  compareEntries,
  connectedIn,
  connectedOf,
  ifaceVrf,
  lookup,
  ownInOtherVrf,
  ribOf,
  routeRef,
  routeText,
  isUp,
  routingAdjacencies,
  vrfKey,
  vrfName,
} from './routing';

/** At most this many hops on one path (a loop stops earlier). */
export const MAX_HOPS = 32;
/** At most this many equal-cost paths are followed. */
export const MAX_PATHS = 16;
/** Tunnels inside tunnels: at most this deep. */
const MAX_DEPTH = 4;

/** Device types a frame may cross at layer 2 between two hops (without a type: generic). */

// ------------------------------------------------------------ endpoints

/** A source or destination as the user gives it. */
export type TraceEnd = { kind: 'device'; device: string } | { kind: 'iface'; device: string; iface: string } | { kind: 'address'; address: string };

/** Read a source or destination: "device", "device:interface" or an IP address (an error message when none fits). */
export function parseTraceEnd(model: Model, text: string): TraceEnd | string {
  const t = text.trim();
  if (!t) return 'Enter a device, an interface (device:interface) or an IP address';
  if (model.index.interfaces.has(t)) {
    const i = model.index.interfaces.get(t) as Interface;
    return { kind: 'iface', device: i.device, iface: i.id };
  }
  if (model.index.devices.has(t)) return { kind: 'device', device: t };
  const a = parseAddress(t.replace(/\/[0-9]+$/, ''));
  if (a) return { kind: 'address', address: formatAddr(a) };
  return `“${t}” is no device, interface (device:interface) or IP address of the model`;
}

export function traceEndText(e: TraceEnd): string {
  return e.kind === 'device' ? e.device : e.kind === 'iface' ? e.device + ':' + e.iface : e.address;
}

// ------------------------------------------------------------ results

export type StopReason = 'no-route' | 'unresolved' | 'no-adjacency' | 'blackhole' | 'loop' | 'not-forwarding' | 'down' | 'too-long' | 'denied' | 'other-device' | 'runtime-route' | 'vpn-route' | 'not-translated' | 'tunnel-nat';

/** How a path ends. */
export type PathEnd =
  /** at the destination; `unsure`: the model does not establish the way there (a cable not drawn, a tunnel end without a known address, a NAT row that can't be evaluated), and why */
  | { kind: 'reached'; device: string; iface?: string; unsure?: { ref: string; text: string; fix?: string } }
  /** handed to a network the destination is in, where no device of the model has it */
  | { kind: 'delivered'; device: string; network?: string }
  /** sent to a next hop outside the model, towards a destination outside it */
  | { kind: 'exits'; device: string; gateway: string }
  | { kind: 'stopped'; device: string; reason: StopReason; detail: string };

/** One layer of an encapsulation: a tunnel relation (or a tunnel interface without one). */
export interface EncapLayer {
  label: string;
  relation?: string;
  /** IPsec through a NAT: its ESP goes in UDP 4500 (nat-traversal.ts) */
  natt?: true;
}

/** What a hop used to forward. */
export interface HopVia {
  kind: 'local' | 'connected' | 'static' | 'dynamic' | 'blackhole' | 'none';
  /** e.g. "static route 0.0.0.0/0 via 10.0.0.1", "OSPF over ospf-muc, cost 100" */
  text: string;
  route?: string;
  relation?: string;
}

/** A DNAT row at work: the address and port asked, and the inside ones they become (ports: with a TCP or UDP service). */
export interface PortForward {
  device: string;
  vrf: string;
  rule: string;
  address: string;
  port?: number;
  to: string;
  toPort?: number;
  /** its row forwards the whole address, every protocol and port */
  whole?: true;
}

export interface Hop {
  device: string;
  vrf: string;
  /** where the traffic came in (none on the first hop) */
  ingress?: string;
  inAddr?: string;
  /** where it goes out */
  egress?: string;
  outAddr?: string;
  /** the next-hop address, when the route has one */
  gateway?: string;
  via: HopVia;
  /** the encapsulation the packet is in when it leaves (outermost last), and the layers this hop adds */
  encap: EncapLayer[];
  /** to the next hop: cables, layer-2 devices crossed, networks, relations used */
  links: string[];
  l2: string[];
  /** inside a host on the way to the next hop: port groups, virtual switches, container networks, the uplinks used (refs) */
  virtual: string[];
  /** a container host translating the addresses: SNAT (the source becomes its address), DNAT (to a published port) */
  nat?: 'snat' | 'dnat';
  /** SNAT: the address the source becomes here (its answers come back to it) */
  natTo?: string;
  /** and the address it had before */
  natFrom?: string;
  /** a port forward (a NAT rule's DNAT row): where the traffic was addressed to, and where this hop sends it on to */
  forward?: PortForward;
  networks: string[];
  relations: string[];
  /** a tunnel's underlay, traced (the tunnel's outer packet) */
  underlay?: Path;
  /** how many equal-cost next hops this hop had (> 1: the path branches here) */
  ecmp: number;
  /** which of them this path takes (0: the first) */
  branch: number;
  notes: string[];
  /** the way to the next hop is not drawn: the interface without a cable ("gw:mgmt0"), and the note that says so (also in `notes`) */
  undrawn?: { iface: string; text: string };
  /** the tunnel this hop takes may not be up, or another one gets in its way: the interface at the end this is about, the note that says so, and what to do about it where that is not an address */
  unsure?: { iface: string; text: string; fix?: string };
  /** whether this device's NAT translates the traffic is open (a row that can't be evaluated, NAT not stated): why (also in `notes`) */
  natOpen?: string;
  /** why this hop forwards as it does: the decision data the tracer used ("Why this hop?") */
  why?: HopWhy;
}

/** A table entry as the evidence names it. */
export interface RouteChoice {
  /** "static route 0.0.0.0/0 via 10.0.0.1", "OSPF route 10.9.0.0/24 over ospf-a (cost 20, distance 110)" */
  text: string;
  prefix: string;
  distance: number;
  metric: number;
  /** the route's or relation's ref, for navigation */
  ref?: string;
}

/** A matching entry that was not used, and why. */
export interface RouteAlternative extends RouteChoice {
  lost: 'longer-prefix' | 'distance' | 'metric' | 'unusable';
  detail: string;
}

/**
 * The evidence of one hop, collected while the tracer decides (never
 * reconstructed afterwards): the lookup, the entries selected and why they
 * won, the matching entries that lost, the layer-2 way, the policy
 * decisions, the translation, the tunnel, and where it stops the first
 * unmet prerequisite.
 */
export interface HopWhy {
  /** "10.9.0.10 in the default table of r1" */
  lookup: string;
  selected: RouteChoice[];
  /** "longest matching prefix /24, then the lowest distance (1) and metric (0)" */
  rule: string;
  alternatives: RouteAlternative[];
  /** the layer-2 way to the next hop, in words */
  l2?: string;
  /** what a filtering device decided (permitted, or the denial) */
  policy: string[];
  /** the decisions a filtering device could not make here, and what each lacks (structured: never read from the text) */
  policyUndecided?: Array<{ device: string; by: PolicyUnknown; text: string }>;
  nat?: string;
  tunnel?: string;
  /** the first unmet prerequisite, where the path stops at this hop */
  stop?: string;
}

/** At most this many alternatives are listed per hop. */
const MAX_ALTERNATIVES = 6;

export interface Path {
  hops: Hop[];
  end: PathEnd;
}

export interface TraceRequest {
  from: string;
  to: string;
  /** what is sent ("tcp/443", "udp/53", "icmp"): a Security gateway's policy decides by it; none: what its rules would permit */
  service?: string;
  /** the client's source port of a TCP or UDP service, where it is known (none: chosen at run time, so a row by it stays undecided) */
  sport?: number;
  /** the VRF of the source's table ('' the default table); none: the source interface's VRF, else the default table */
  vrf?: string;
  /** the address family asked for: both ends in it only, never the other one instead; none: the ends' (the source's families, IPv4 first) */
  family?: 4 | 6;
  /** the traffic is the answer to another trace's request (returnRequest): what the policies and translations on its way know of it */
  answer?: AnswerTo;
}

/** What the outer packets of a tunnel from one end to the other left on their way. */
export interface TunnelSession {
  from: string;
  to: string;
  passed: string[];
  nat: Array<{ device: string; address: string; to: string; vrf: string }>;
  forwards: PortForward[];
}

/** What an answer answers: a stateful device its request passed lets it back, a translation of the request's source is undone. */
export interface AnswerTo {
  /** the devices the request passed (routed, bridged, its ends), sorted */
  passed: string[];
  /** the address the answer comes from, where it is none of its interface's own (a redundancy group's virtual address) */
  source?: string;
  /** what was asked: its port is the answer's source port */
  service?: string;
  /** the request's source port, where it was given: the port the answer goes to */
  sport?: number;
  /** the request's source translations, the last one first: the address the answer comes to at a device, and what it becomes there */
  nat: Array<{ device: string; address: string; to: string; vrf: string }>;
  /** the tunnels the request took (nested ones too), from the device that encapsulated it: what its outer packets passed, whose sessions the answer's outer packets belong to, and how they were translated on the way (`nat`, `forwards`: as the answer's own) */
  tunnels: TunnelSession[];
  /** the port forwards the request took: their devices give the answer the address the request was sent to */
  forwards: PortForward[];
}

export interface Trace {
  /** set when the request can't be traced: then there are no paths */
  error?: string;
  /** the error is an answer: the model says that nothing gets there (a container that publishes no ports) */
  refused?: true;
  request: TraceRequest;
  source?: { device: string; iface?: string; address?: string; vrf: string };
  /** `virtual`: a redundancy group's virtual address, held by its active member */
  dest?: { address: string; device?: string; iface?: string; virtual?: true };
  /** behind a port forward: the end the traffic really goes to, and the service asked there */
  inside?: { device?: string; iface?: string; address: string; service?: TraceService };
  /** the main path first, then the equal-cost alternatives */
  paths: Path[];
  /** more equal-cost paths existed than were followed */
  truncated: boolean;
  /** a protocol break: the transfer ended at the gateway, which starts a new one of its own (the second leg, traced on its own) */
  legs?: Array<{ note: string; trace: Trace }>;
}

/** A trace's service ("tcp/443", "udp/53", "icmp"; "" none), or the reason it can't be read. */
export interface TraceService {
  proto: 'tcp' | 'udp' | 'icmp';
  port?: number;
}
export function parseService(text: string | undefined): TraceService | null | string {
  const t = (text || '').trim().toLowerCase();
  if (!t) return null;
  if (t === 'icmp' || t === 'ping') return { proto: 'icmp' };
  const m = /^(tcp|udp)[\s/:]+(\d{1,5})$/.exec(t);
  if (!m || Number(m[2]) < 1 || Number(m[2]) > 65535) return `"${text}" is not a service: write tcp/443, udp/53 or icmp`;
  return { proto: m[1] as 'tcp' | 'udp', port: Number(m[2]) };
}

// ------------------------------------------------------------ the tracer

interface Walk {
  model: Model;
  ctx: RoutingCtx;
  dest: IpAddr;
  destText: string;
  /** a device of the model has the destination address */
  destInModel: boolean;
  /** the encapsulation the packet is in */
  encap: EncapLayer[];
  depth: number;
  /** tunnels already in the stack (device:iface): never used again for the outer packet */
  inside: string[];
  truncated: boolean;
  /** the source address (for the SNAT note) */
  srcText?: string;
  /** the destination is a container behind its host's NAT: the walk goes to the host's address, then on to the container */
  dnat?: Dnat;
  /** the source address, and what is sent (a Security gateway's policy decides by them) */
  src?: IpAddr;
  /** where the policy decisions a step could not make are collected (step: into its hop's why) */
  und?: Array<{ device: string; by: PolicyUnknown; text: string }>;
  /** a DENY_REDIRECT decided on the way (the device, the port it sends the traffic out of, the decision in words) */
  redir?: { device: string; port: string; text: string };
  /** the traced ends' devices (an outer packet's: the tunnel's two ends): the owners a policy's device spec is checked against (an address two VRFs have is theirs here) */
  srcDev?: string;
  destDev?: string;
  svc?: TraceService | null;
  /** the client's source port where the question gives it (an answer's: the port it goes to); never a tunnel's outer packet's */
  sport?: number;
  /** the walk of a tunnel's outer packet: its protocol is known — UDP to its port (svc), else an IP protocol without ports (GRE, ESP …), 'other' to a policy */
  outer?: boolean;
  /** that protocol's number, when it has no ports: what an ESP or GRE row decides by */
  outerNum?: number;
  /** its ports, when it has them: from and to the protocol's port, or by a client to it, or by its server back to the client */
  outerPorts?: OuterPorts;
  /** the tunnel's layers inside the outer packet (GRE inside ESP): the rows of the device that sends or ends it decide each */
  carried?: Walk[];
  /** a carried layer between the same ends as the ESP in UDP around it */
  sameEnds?: true;
  /** what opening each tunnel met (openingOf), once per trace */
  openings?: Map<string, Opening>;
  /** the second leg of a protocol break: a transfer the gateway passes on, not a request of its own */
  transfer?: boolean;
  /** the walk is an answer's (`svc`: what was asked, the port it comes from) */
  answer?: AnswerTo;
  /** the walk is the outer packet of an answer: the tunnels of its request, and the devices whose session it belongs to */
  outerAnswer?: { tunnels: AnswerTo['tunnels']; passed: string[]; nat: AnswerTo['nat']; forwards: PortForward[] };
  /** the devices whose port forward the traffic took (each forwards it once) */
  forwarded?: string[];
}

interface Dnat {
  host: string;
  hostAddr: string;
  device: string;
  iface: string;
  address: string;
  /** the container network (its owner and name) */
  owner: string;
  net: string;
  bridge?: string;
  gateway?: string;
  ports: string;
  pubs: Array<{ hostPort: number; port: number; protocol: string }>;
}

/**
 * Trace the way from `req.from` to `req.to` (see the module comment). The
 * context gives what is up (a failure simulation); without one, all is.
 */
export function tracePath(model: Model, req: TraceRequest, ctx: RoutingCtx = {}): Trace {
  const out: Trace = { request: req, paths: [], truncated: false };
  const src = parseTraceEnd(model, req.from);
  if (typeof src === 'string') return { ...out, error: 'Source: ' + src };
  const dst = parseTraceEnd(model, req.to);
  if (typeof dst === 'string') return { ...out, error: 'Destination: ' + dst };
  const vrfGiven = req.vrf !== undefined ? req.vrf.trim() : undefined;
  const svc = parseService(req.service);
  if (typeof svc === 'string') return { ...out, error: 'Service: ' + svc };
  // where it starts
  let srcDev: string;
  let srcIface: string | undefined;
  let srcAddr: IpAddr | undefined;
  const fam = req.family;
  const famText = fam ? `IPv${fam} ` : '';
  if (src.kind === 'address') {
    const a = parseAddress(src.address) as IpAddr;
    if (fam && a.version !== fam) return { ...out, error: `Source: ${src.address} is an IPv${a.version} address, not IPv${fam}` };
    const owners = endHolders(model, a, ctx).filter((h) => vrfGiven === undefined || h.vrf === vrfGiven);
    if (!owners.length) return { ...out, error: `Source: ${src.address} is not an address of a device in the model${vrfGiven !== undefined ? ' in ' + vrfName(vrfGiven) : ''}` };
    srcDev = owners[0].device;
    srcIface = owners[0].iface;
    srcAddr = a;
  } else {
    srcDev = src.device;
    srcIface = src.kind === 'iface' ? src.iface : undefined;
  }
  // where it goes
  let destAddr: IpAddr | null = null;
  let destDev: string | undefined;
  let destIface: string | undefined;
  let destVirtual = false;
  const srcFamilies = fam ? familiesOf(model, srcDev, srcIface, ctx).filter((v) => v === fam) : familiesOf(model, srcDev, srcIface, ctx);
  if (fam && !srcFamilies.length) return { ...out, error: `Source: ${srcIface !== undefined ? `${srcDev}:${srcIface}` : srcDev} has no IPv${fam} address` };
  if (dst.kind === 'address') {
    destAddr = parseAddress(dst.address);
    if (fam && destAddr && destAddr.version !== fam) return { ...out, error: `Destination: ${dst.address} is an IPv${destAddr.version} address, not IPv${fam}` };
    const owners = destAddr ? endHolders(model, destAddr, ctx) : [];
    if (owners.length) {
      destDev = owners[0].device;
      destIface = owners[0].iface;
      if (owners[0].virtual) destVirtual = true;
    }
  } else {
    destDev = dst.device;
    destIface = dst.kind === 'iface' ? dst.iface : undefined;
    const c = pickAddress(model, dst.device, destIface, srcFamilies, undefined, ctx);
    // (a family asked for is that family's address or none: pickAddress prefers, it does not restrict)
    if (!c || (fam && c.addr.version !== fam)) return { ...out, error: `Destination: ${traceEndText(dst)} has no ${famText}address to trace to` };
    destAddr = c.addr;
    destIface = c.iface;
  }
  if (!destAddr) return { ...out, error: 'Destination: not an address' };
  const vrf = vrfGiven !== undefined ? vrfGiven : srcIface !== undefined ? ifaceVrf(model, srcDev, srcIface) : '';
  let pickedIface: string | undefined;
  if (req.answer && req.answer.source !== undefined) srcAddr = parseAddress(req.answer.source) || undefined;
  if (!srcAddr) {
    const c = srcIface !== undefined ? connectedIn(model, srcDev, ctx).find((x) => x.iface === srcIface && x.addr.version === (destAddr as IpAddr).version) : pickAddress(model, srcDev, undefined, [(destAddr as IpAddr).version], vrf, ctx);
    if (c) {
      srcAddr = c.addr;
      pickedIface = c.iface;
    }
  }
  out.source = { device: srcDev, vrf };
  // (the interface whose address the trace starts from, also when only the device was given: shown, it changes nothing)
  if (srcIface !== undefined) out.source.iface = srcIface;
  else if (pickedIface !== undefined) out.source.iface = pickedIface;
  if (srcAddr) out.source.address = formatAddr(srcAddr);
  out.dest = { address: formatAddr(destAddr) };
  if (destDev !== undefined) out.dest.device = destDev;
  if (destIface !== undefined) out.dest.iface = destIface;
  if (destVirtual) out.dest.virtual = true;
  if (destDev === srcDev) return { ...out, error: `Source and destination are the same device (${srcDev})` };
  // a container behind its host's NAT: from outside the host only at the host's address, on a published port
  let dnat: Dnat | undefined;
  if (destDev !== undefined && destIface !== undefined && !req.answer) {
    const r = natDestination(model, srcDev, destDev, destIface, formatAddr(destAddr), srcFamilies.length ? srcFamilies : [destAddr.version]);
    if (typeof r === 'string') return { ...out, error: 'Destination: ' + r, refused: true };
    if (r) dnat = r;
  }
  // (the answer to a translated source goes to the translation first: the device that made it sends it on)
  const natAt = req.answer && req.answer.nat.length ? parseAddress(req.answer.nat[0].address) : null;
  const walkDest = dnat ? (parseAddress(dnat.hostAddr) as IpAddr) : natAt || destAddr;
  const w: Walk = { model, ctx, dest: walkDest, destText: formatAddr(walkDest), destInModel: destDev !== undefined, encap: [], depth: 0, inside: [], truncated: false };
  if (srcAddr) w.srcText = formatAddr(srcAddr);
  if (srcAddr) w.src = srcAddr;
  w.srcDev = srcDev;
  // (the destination's device when it is certain: asked for as a device or an interface, or the one holder of its address)
  if (destDev !== undefined && (dst.kind !== 'address' || endHolders(model, destAddr, ctx).length === 1)) w.destDev = destDev;
  w.svc = svc;
  w.sport = req.answer ? req.answer.sport : req.sport;
  if (dnat) w.dnat = dnat;
  if (depthOf(req) > 0) w.transfer = true;
  if (req.answer) {
    w.answer = req.answer;
    const asked = parseService(req.answer.service);
    if (asked && typeof asked !== 'string') w.svc = asked;
  }
  out.paths = walk(w, { device: srcDev, vrf }, [], new Set());
  out.truncated = w.truncated;
  // behind a port forward: the inside end, from the first path that took one
  const taken = out.paths.map((p) => ({ p, f: forwardsOf(p).slice(-1)[0] })).find((x) => !!x.f);
  if (taken) {
    const f = taken.f;
    const own = holders(model, parseAddress(f.to) as IpAddr, ctx, null);
    out.inside = { address: f.to };
    if (taken.p.end.kind === 'reached') {
      out.inside.device = taken.p.end.device;
      if (taken.p.end.iface !== undefined) out.inside.iface = taken.p.end.iface;
    } else if (own.length === 1) {
      out.inside.device = own[0].device;
      out.inside.iface = own[0].iface;
    }
    if (svc) out.inside.service = f.toPort !== undefined ? { ...svc, port: f.toPort } : svc;
    out.dest.device = forwardsOf(taken.p)[0].device;
  }
  // an address several devices have: the destination is the device the paths reach (all of them the same one), else none
  if (dst.kind === 'address' && !w.destDev && destDev !== undefined && !dnat && !taken) {
    const ends = Array.from(new Set(out.paths.map((p) => (p.end.kind === 'reached' ? `${p.end.device}|${p.end.iface || ''}` : ''))));
    const reached = ends.length === 1 && out.paths.every((p) => p.end.kind === 'reached') ? ends[0].split('|') : null;
    if (reached) {
      out.dest.device = reached[0];
      if (reached[1]) out.dest.iface = reached[1];
      else delete out.dest.iface;
    } else {
      delete out.dest.device;
      delete out.dest.iface;
    }
  }
  if (req.answer) return out;
  const main = out.paths[0];
  // a protocol break: a transfer to one of its listening ports ends there, and the gateway starts the second leg itself
  const askedAt = out.inside && out.inside.service ? out.inside.service : svc;
  if (main && main.end.kind === 'reached' && main.end.iface !== undefined && askedAt && askedAt.proto !== 'icmp' && srcAddr) {
    const g = model.index.devices.get(main.end.device);
    const at = g ? profileAt(g, main.end.iface, askedAt.proto, askedAt.port as number) : undefined;
    if (g && at) {
      const d = decideBreak(g, main.end.iface, srcAddr, at.profile);
      const last = main.hops[main.hops.length - 1];
      if (!d.ok || !d.forward) {
        last.notes.push(`${d.text}: the first leg ends at ${g.id} and no second leg is started`);
        main.end = { kind: 'stopped', device: g.id, reason: 'denied', detail: d.text };
      } else {
        const note = `Protocol break at ${g.id}: the ${at.kind.label.toLowerCase()} from ${formatAddr(srcAddr)} ends at ${g.id}:${main.end.iface} port ${at.profile.listenPort} (leg 1); ${g.id} starts a new ${at.kind.transport.toUpperCase()} transfer of its own to ${formatAddr(d.forward.address)}:${d.forward.port} (leg 2, profile ${at.profile.id}, ${ruleText(d.rule)}). No packet of leg 1 crosses.${at.kind.reply ? ' The answer comes back on leg 2 and the gateway answers on leg 1.' : ' Nothing comes back.'}`;
        last.notes.push(note);
        if (depthOf(req) < 2) {
          const leg2 = tracePath(model, { from: g.id, to: formatAddr(d.forward.address), service: `${at.kind.transport}/${d.forward.port}`, _depth: depthOf(req) + 1 } as TraceRequest, ctx);
          out.legs = [{ note, trace: leg2 }];
        }
      }
    }
  }
  return out;
}

/** The port forwards a path took, in its order. */
export function forwardsOf(p: Path): PortForward[] {
  return p.hops.map((h) => h.forward).filter((f): f is PortForward => !!f);
}

/** (a protocol break's second leg is traced once, never a third) */
function depthOf(req: TraceRequest): number {
  return (req as TraceRequest & { _depth?: number })._depth || 0;
}

/** The devices the hops pass (routed, bridged, their ends), sorted. */
function devicesOn(hops: Hop[]): string[] {
  const out = new Set<string>();
  for (const h of hops) {
    out.add(h.device);
    h.l2.forEach((d) => out.add(d));
  }
  return Array.from(out).sort(cmpStr);
}

/** The source translations of a path, the last one first: what an answer meets on its way back. */
function translationsOn(p: Path): AnswerTo['nat'] {
  const out: AnswerTo['nat'] = [];
  for (const h of p.hops) if (h.nat === 'snat' && h.natTo !== undefined && h.natFrom !== undefined && h.natTo !== h.natFrom) out.unshift({ device: h.device, address: h.natTo, to: h.natFrom, vrf: h.vrf });
  return out;
}

/** The source address a path's traffic arrives with at its end: the last translation's, else its own (undefined: not known). */
export function arrivingSource(t: Trace, p: Path): string | undefined {
  const nat = translationsOn(p);
  return nat.length ? nat[0].address : t.source ? t.source.address : undefined;
}

/** The tunnels the paths that arrive took (nested ones too), and what their outer packets passed. */
function tunnelsOn(paths: Path[]): AnswerTo['tunnels'] {
  const out: AnswerTo['tunnels'] = [];
  const below = (hops: Hop[]): void => {
    for (const h of hops) {
      if (!h.underlay || h.underlay.end.kind !== 'reached') continue;
      out.push({ from: h.device, to: h.underlay.end.device, passed: devicesOn(h.underlay.hops), nat: translationsOn(h.underlay), forwards: forwardsOf(h.underlay) });
      below(h.underlay.hops);
    }
  };
  for (const p of paths) if (p.end.kind === 'reached') below(p.hops);
  return out;
}

/**
 * The return trace of a trace: the answer from its destination back to its source address. The answer knows what it
 * answers: a stateful policy that passed the request passes it, a stateless one decides it by its own rows (from the
 * port asked, to the client's), and a source translated on the way there is translated back where it was.
 */
export function returnRequest(t: Trace): TraceRequest | null {
  if (!t.source || !t.dest || !t.dest.device || !t.source.address) return null;
  const passed = new Set<string>();
  for (const p of t.paths) if (p.end.kind === 'reached') for (const h of p.hops) {
    passed.add(h.device);
    h.l2.forEach((d) => passed.add(d));
  }
  const main = t.paths.find((p) => p.end.kind === 'reached');
  const nat = main ? translationsOn(main) : [];
  const tunnels = tunnelsOn(t.paths);
  const answer: AnswerTo = { passed: Array.from(passed).sort(cmpStr), nat, tunnels, forwards: main ? forwardsOf(main) : [] };
  if (t.request.service) answer.service = t.request.service;
  if (t.request.sport !== undefined) answer.sport = t.request.sport;
  if (t.dest.virtual) answer.source = t.dest.address;
  // (behind a port forward the inside end answers, from the port asked there)
  const inside = answer.forwards.length ? t.inside : undefined;
  if (inside && inside.device !== undefined) {
    if (inside.service && inside.service.port !== undefined) answer.service = `${inside.service.proto}/${inside.service.port}`;
    return { from: inside.iface !== undefined ? inside.device + ':' + inside.iface : inside.device, to: t.source.address, answer };
  }
  return { from: t.dest.iface !== undefined ? t.dest.device + ':' + t.dest.iface : t.dest.device, to: t.source.address, answer };
}

/** The first hop whose way the model does not establish (a tunnel's underlay included), or null. */
function unsureOf(hops: Hop[]): { ref: string; text: string; fix?: string } | null {
  for (const h of hops) {
    if (h.undrawn) return { ref: 'iface:' + h.undrawn.iface, text: h.undrawn.text };
    if (h.unsure) return { ref: 'iface:' + h.unsure.iface, text: h.unsure.text, ...(h.unsure.fix !== undefined ? { fix: h.unsure.fix } : {}) };
    if (h.natOpen) return { ref: 'device:' + h.device, text: h.natOpen };
    const below = h.underlay ? unsureOf(h.underlay.hops) : null;
    if (below) return below;
  }
  return null;
}

/** The end of a path that arrived. */
function reachedEnd(hops: Hop[], device: string, iface?: string): PathEnd {
  const u = unsureOf(hops);
  return { kind: 'reached', device, ...(iface !== undefined ? { iface } : {}), ...(u ? { unsure: u } : {}) };
}

interface At {
  device: string;
  vrf: string;
  ingress?: string;
  inAddr?: string;
  /** a note for the hop there (an answer's translation back) */
  note?: string;
  /** the port forward taken there */
  forward?: PortForward;
}

/**
 * The port forward of traffic that came to one of a device's own addresses: its DNAT row (analysis/nat.ts, the simulation's),
 * decided before anything else there. The walk goes on to the inside address with its source and the way it came in, so the
 * device's forwarding rules decide it, not its input rules.
 */
function forwardOf(w: Walk, at: At): PortForward | null {
  if (at.ingress === undefined || w.answer || (w.outer && at.device === w.destDev) || (w.forwarded || []).indexOf(at.device) >= 0) return null;
  const nat = natOf(w.model, at.device);
  const svc = w.svc;
  const r = nat ? dnatFor(nat, at.ingress, w.dest, svc ? svc.proto : w.outer ? 'other' : '', svc && !(w.outer && w.outerPorts === 'server') ? svc.port : undefined) : null;
  if (!r || !r.translationIp) return null;
  const out: PortForward = { device: at.device, vrf: at.vrf, rule: r.id, address: w.destText, to: formatAddr(r.translationIp) };
  if (r.anyProto) out.whole = true;
  if (svc && svc.port !== undefined) {
    out.port = svc.port;
    out.toPort = r.translationPort !== undefined ? r.translationPort : svc.port;
  }
  return out;
}

/** Walk on with another walk's state made from this one (its own answer to "were there more paths?" counts here too). */
function walkOn(w: Walk, next: Walk, at: At, before: Hop[], seen: Set<string>): Path[] {
  const paths = walk(next, at, before, seen);
  if (next.truncated) w.truncated = true;
  return paths;
}

function walk(w: Walk, at: At, before: Hop[], seen: Set<string>): Path[] {
  // an answer that has passed a device whose port forward its request took: from here on it comes from the address the request was sent to
  const last = before.length ? before[before.length - 1] : undefined;
  const outerBack = w.outerAnswer && last ? w.outerAnswer.forwards.find((f) => f.device === last.device && !!w.src && f.to === formatAddr(w.src)) : undefined;
  if (w.outerAnswer && outerBack) {
    const src = parseAddress(outerBack.address) as IpAddr;
    return walkOn(w, { ...w, src, srcText: outerBack.address, outerAnswer: { ...w.outerAnswer, forwards: w.outerAnswer.forwards.filter((f) => f !== outerBack) } }, at, before, seen);
  }
  const back = w.answer && last ? w.answer.forwards.find((f) => f.device === last.device && !!w.src && f.to === formatAddr(w.src)) : undefined;
  if (w.answer && back) {
    const src = parseAddress(back.address) as IpAddr;
    return walkOn(w, { ...w, src, srcText: back.address, svc: w.svc && back.port !== undefined ? { ...w.svc, port: back.port } : w.svc, answer: { ...w.answer, forwards: w.answer.forwards.filter((f) => f !== back) } }, at, before, seen);
  }
  const { model } = w;
  const hop: Hop = { device: at.device, vrf: at.vrf, via: { kind: 'none', text: '' }, encap: w.encap.slice(), links: [], l2: [], virtual: [], networks: [], relations: [], ecmp: 1, branch: 0, notes: [] };
  if (at.ingress !== undefined) hop.ingress = at.ingress;
  if (at.inAddr !== undefined) hop.inAddr = at.inAddr;
  if (at.note !== undefined) hop.notes.push(at.note);
  if (at.forward) {
    hop.nat = 'dnat';
    hop.forward = at.forward;
  }
  const stop = (reason: StopReason, detail: string): Path[] => {
    hop.via = { kind: reason === 'blackhole' ? 'blackhole' : 'none', text: detail };
    if (!hop.why) hop.why = { lookup: `${w.destText} at ${at.device}`, selected: [], rule: '', alternatives: [], policy: [] };
    hop.why.stop = detail;
    return [{ hops: before.concat(hop), end: { kind: 'stopped', device: at.device, reason, detail } }];
  };
  const key = at.device + '\0' + at.vrf;
  if (seen.has(key)) return stop('loop', `the path comes back to ${at.device} (${vrfName(at.vrf)}): a routing loop`);
  if (before.length >= MAX_HOPS) return stop('too-long', `more than ${MAX_HOPS} hops`);
  const d = model.index.devices.get(at.device);
  if (!d) return stop('unresolved', `${at.device} is not in the model`);
  let decision: Decision = lookup(model, at.device, at.vrf, w.dest, w.ctx);
  // the virtual address of a redundancy group is its active member's own while it is active
  const vip = decision.kind !== 'local' ? vipHere(w, at) : undefined;
  if (vip) decision = { kind: 'local', entries: [], hops: [], unusable: [] };
  hop.why = explainDecision(model, at, w.dest, w.destText, decision, w.ctx);
  if (decision.kind === 'local' && w.dnat && w.dnat.host === at.device) return dnatHops(w, hop, before);
  // an answer at the device that translated its request: on to the address the source had there
  const undo = decision.kind === 'local' && w.answer ? w.answer.nat.find((n) => n.device === at.device && n.address === w.destText) : undefined;
  if (undo && w.answer) {
    const dest = parseAddress(undo.to) as IpAddr;
    const w2: Walk = { ...w, dest, destText: formatAddr(dest), answer: { ...w.answer, nat: w.answer.nat.filter((n) => n !== undo) } };
    return walkOn(w, w2, { ...at, vrf: undo.vrf, note: `NAT: the answer to ${w.destText} goes on to ${undo.to} (${at.device} translated its request)` }, before, new Set());
  }
  // (a tunnel's packet too, where the tunnel's own packets opened the translation, or the request it answers did)
  const undoOuter = decision.kind === 'local' && w.outerAnswer ? w.outerAnswer.nat.find((n) => n.device === at.device && n.address === w.destText) : undefined;
  if (undoOuter && w.outerAnswer) {
    const dest = parseAddress(undoOuter.to) as IpAddr;
    const w2: Walk = { ...w, dest, destText: undoOuter.to, outerAnswer: { ...w.outerAnswer, nat: w.outerAnswer.nat.filter((n) => n !== undoOuter) } };
    return walkOn(w, w2, { ...at, vrf: undoOuter.vrf, note: `NAT: the tunnel's packet to ${w.destText} goes on to ${undoOuter.to} (${at.device} translated the other end's)` }, before, new Set());
  }
  const fwd = decision.kind === 'local' ? forwardOf(w, at) : null;
  if (fwd) {
    const dest = parseAddress(fwd.to) as IpAddr;
    const owners = holders(model, dest, w.ctx, null);
    const port = (n: number | undefined): string => (n !== undefined ? ':' + n : '');
    const w2: Walk = { ...w, dest, destText: fwd.to, destInModel: owners.length > 0, destDev: w.outer ? w.destDev : owners.length === 1 ? owners[0].device : undefined, forwarded: (w.forwarded || []).concat(at.device) };
    if (w.svc && fwd.toPort !== undefined) w2.svc = { ...w.svc, port: fwd.toPort };
    return walkOn(w, w2, { ...at, forward: fwd, note: `DNAT at ${at.device} (${fwd.rule}): ${fwd.address}${port(fwd.port)} → ${fwd.to}${port(fwd.toPort)}. The forwarding rules decide the translated traffic, not the input rules` }, before, seen);
  }
  if (decision.kind === 'local') {
    // (a tunnel whose far end is behind this device's NAT: an outer packet comes through only by a translation or a port forward)
    if (w.outer && w.destDev !== undefined && at.device !== w.destDev && natOf(model, at.device)) return stop('tunnel-nat', `${w.destText} is ${at.device}'s own address, and no translation or port forward of ${at.device} leads to ${w.destDev}`);
    // (the destination asked for is a device, and this path ends at another one that has its address: two VRFs or segments
    // behind equal-cost next hops — this path does not reach it)
    if (w.destDev !== undefined && at.device !== w.destDev && !w.dnat) return stop('other-device', `${at.device} has ${w.destText} too: this path reaches ${at.device}, not ${w.destDev}`);
    if (w.answer && w.answer.forwards.length) {
      const f = w.answer.forwards[0];
      return stop('not-translated', `the answer comes from ${f.to}, not from ${f.address}: it does not pass ${f.device}, which forwarded the request, and ${at.device} takes it for no answer`);
    }
    // (a port forward needs a port: without a service the question is about the device itself, and the hop says what it forwards)
    const natHere = !w.svc && !w.answer && !w.outer && at.ingress !== undefined ? natOf(model, at.device) : undefined;
    const open = natHere && at.ingress !== undefined ? forwardsAt(natHere, at.ingress, w.dest) : [];
    if (open.length) hop.notes.push(`${at.device} forwards ${open.slice(0, 4).join(', ')}${open.length > 4 ? ` and ${open.length - 4} more` : ''}: give the service to follow it there`);
    const own = connectedIn(model, at.device, w.ctx).find((c) => compareAddr(c.addr, w.dest) === 0);
    const ownIface = own ? own.iface : vip ? vip.iface : undefined;
    hop.via = { kind: 'local', text: `${w.destText} is ${vip ? 'a virtual' : 'an'} address of ${at.device}${ownIface !== undefined ? ' (' + ownIface + ')' : ''}` };
    // traffic to the device itself passes its input / control-plane groups where it arrives (decision 17)
    if (before.length > 0 && at.ingress !== undefined) {
      const why = hop.why as HopWhy;
      w.und = [];
      const denied = networkPolicyDenied(w, d, at.ingress, '', hop.notes, { traffic: 'input' }) || carriedDenied(w, d, at.ingress, '', hop.notes, 'input');
      takeUndecided(w, why);
      if (denied) {
        hop.via = { kind: 'none', text: denied };
        why.policy.push(denied);
        why.stop = denied;
        return [{ hops: before.concat(hop), end: { kind: 'stopped', device: at.device, reason: 'denied', detail: denied } }];
      }
      if (w.redir) {
        const r = w.redir;
        w.redir = undefined;
        return redirectHops(w, hop, r, before, new Set(seen).add(key));
      }
    }
    const hops = before.concat(hop);
    return [{ hops, end: reachedEnd(hops, at.device, ownIface) }];
  }
  // only routers pass traffic on (the first hop sends its own)
  // (a container host forwards the traffic of its bridge networks — it came in on the bridge's interface — and the answers it translates back)
  if (before.length > 0 && deviceRoutingRole(d) !== 'router' && !fromBridge(model, at) && (at.note === undefined || at.forward)) {
    const caps = capabilities(d);
    if (caps.sessionBreak && caps.securityGateway) {
      const listens = (d.separation ? d.separation.profiles : []).filter((p) => p.listenInterface !== undefined).map((p) => `${p.id} at ${p.listenInterface} port ${p.listenPort}`);
      return stop('denied', `${at.device} is a protocol break: nothing passes through it. A transfer is addressed to one of its listening ports (${listens.join('; ') || 'it has no transfer profiles'}), and it starts a new one of its own on the other side`);
    }
    if (caps.securityGateway) return stop('denied', `${at.device} transfers nothing: its Domain separation has no implementation chosen`);
    const what = d.type === 'generic' ? 'device without a type' : isLayer2Switch(d) ? 'Layer 2 switch' : deviceTypeLine(d);
    return stop('not-forwarding', `${at.device} is ${withArticle(what)} and does not forward traffic for others`);
  }
  // (an own address in the VRF an imported route leads to; a better route that only route targets between devices would bring)
  const group = decision.entries.length && decision.entries[0].leak ? vipHere(w, { ...at, vrf: decision.entries[0].leak.vrf }) : undefined;
  const open = decision.undecided || (group && ownInOtherVrf(at.device, w.destText, at.vrf, ifaceVrf(model, at.device, group.iface))) || vpnUndecided(model, at.device, at.vrf, w.dest, decision, w.ctx);
  if (open) return stop('vpn-route', open);
  if (decision.kind === 'blackhole') {
    const e = decision.entries[0];
    hop.via = viaOf(model, e);
    hop.via.kind = 'blackhole';
    const detail = `${hop.via.text} drops the traffic (a black hole)`;
    if (hop.why) hop.why.stop = detail;
    return [{ hops: before.concat(hop), end: { kind: 'stopped', device: at.device, reason: 'blackhole', detail } }];
  }
  if (decision.kind === 'none') return noRoute(w, at, hop, before, decision);
  const nextSeen = new Set(seen);
  nextSeen.add(key);
  const paths: Path[] = [];
  decision.hops.forEach((h, i) => {
    if (paths.length >= MAX_PATHS) {
      w.truncated = true;
      return;
    }
    const hp: Hop = { ...hop, encap: hop.encap.slice(), links: [], l2: [], virtual: [], networks: [], relations: [], notes: hop.notes.slice(), ecmp: decision.hops.length, branch: i };
    if (hop.why) hp.why = { ...hop.why, selected: hop.why.selected.slice(), alternatives: hop.why.alternatives.slice(), policy: [] };
    for (const p of step(w, at, hp, h, before, nextSeen)) {
      if (paths.length >= MAX_PATHS) {
        w.truncated = true;
        break;
      }
      paths.push(p);
    }
  });
  return paths;
}

/** The redundancy group whose virtual address the walk goes to, when the device it is at is an active member of it (in the VRF it is in). */
function vipHere(w: Walk, at: At): VirtualGateway | undefined {
  return vipActives(w.model, w.dest, w.ctx).find((g) => g.device === at.device && ifaceVrf(w.model, g.device, g.iface) === at.vrf);
}

/** The device's port in the VRF that gets its address, and with it the default route, by PPPoE. */
function pppoePort(model: Model, device: string, vrf: string): string | undefined {
  const d = model.index.devices.get(device);
  const i = d && d.interfaces.find((x) => runtimeIpv4Label(x) === 'PPPoE' && (x.vrf || '') === (vrf || '') && x.adminState !== 'down');
  return i && i.id;
}

/**
 * The device's port in the VRF that takes its address of the family at runtime (DHCP, SLAAC, DHCPv6), and has none in the
 * state traced: with it come the network its next hops are on and, mostly, the default route.
 */
function leasedPort(w: Walk, device: string, vrf: string, v: 4 | 6): string | undefined {
  if (w.ctx.leases) return undefined;
  const d = w.model.index.devices.get(device);
  const own = connectedIn(w.model, device, w.ctx).filter((c) => c.addr.version === v && !linkLocal(c.addr));
  const i = d && deviceInterfaces(d).find((x) => (v === 4 ? runtimeIpv4(x) : autoIpv6(x.ipv6)) && (x.vrf || '') === (vrf || '') && isUp(w.model, w.ctx, device, x.id) && !own.some((c) => c.iface === x.id));
  return i && i.id;
}

/** The next hop of a PPPoE client, at the port of the concentrator that the client's line reaches. */
function accessPortOf<T extends { device: string; iface: string; vrf: string }>(model: Model, ctx: RoutingCtx, from: { device: string; iface: string }, next: T): T {
  const server = pppoeServer(model.index.devices.get(next.device) as Device);
  const port = server && server.interfaces.find((i) => l2Segment(model, ctx, from, { device: next.device, iface: i }, undefined).kind === 'ok');
  return port ? { ...next, iface: port, vrf: ifaceVrf(model, next.device, port) } : next;
}

/** No usable route: say why (the routes that would match but can't be used, or a routing adjacency that can't form). */
function noRoute(w: Walk, at: At, hop: Hop, before: Hop[], decision: Decision): Path[] {
  const { model } = w;
  const end = (reason: StopReason, detail: string): Path[] => {
    hop.via = { kind: 'none', text: detail };
    if (hop.why) hop.why.stop = detail;
    return [{ hops: before.concat(hop), end: { kind: 'stopped', device: at.device, reason, detail } }];
  };
  // (a route whose next hop no known network holds, at a device that gets one of its networks at runtime)
  const leased = leasedPort(w, at.device, at.vrf, w.dest.version);
  const waits = leased ? decision.unusable.find((x) => x.reason === 'unresolved' && x.entry.via && x.entry.iface === undefined) : undefined;
  if (waits && waits.entry.via) {
    const r = end('runtime-route', `whether ${at.device} reaches the next hop ${formatAddr(waits.entry.via)} of its route to ${prefixText(waits.entry.net)} depends on the address ${leased} gets at runtime: only a simulation or its snapshot knows it`);
    if (waits.entry.route) r[0].hops[r[0].hops.length - 1].via.route = routeRef(waits.entry.route);
    return r;
  }
  if (decision.unusable.length) {
    const u = decision.unusable[0];
    const what = u.entry.route ? `the route ${routeText(u.entry.route)}` : u.entry.implicit ? `the ${u.entry.implicit}` : u.entry.kind === 'dynamic' ? `the ${protoLabel(model, u.entry.protocol || '')} route to ${prefixText(u.entry.net)}` : `the connected network ${prefixText(u.entry.net)}`;
    if (u.entry.route) hop.relations = [];
    const r = end(/down/.test(u.detail) ? 'down' : 'unresolved', `no usable route to ${w.destText}: ${what} can't be used (${u.detail})`);
    if (u.entry.route) r[0].hops[r[0].hops.length - 1].via.route = routeRef(u.entry.route);
    return r;
  }
  // a routing adjacency of this device that can't form, in a protocol that would know the destination
  // (only one whose neighbour knows the way: it has a route to the destination)
  const miss = routingAdjacencies(model, w.ctx).missing.filter((m) => m.from === at.device && lookup(model, m.to, routingVrf(model, m), w.dest, w.ctx).kind !== 'none');
  if (miss.length) {
    const m = miss[0];
    const r = end('no-adjacency', `no route to ${w.destText} in ${vrfName(at.vrf)}; the ${protoLabel(model, m.protocol)} adjacency ${m.relation} to ${m.to} can't form: ${m.detail}`);
    r[0].hops[r[0].hops.length - 1].relations = [m.relation];
    return r;
  }
  // a PPPoE client's default route comes with its session: the model alone can't say that there is none
  const ppp = w.dest.version === 4 && !w.ctx.leases ? pppoePort(model, at.device, at.vrf) : undefined;
  if (ppp) return end('runtime-route', `the default route of ${at.device} comes with the PPPoE session of ${ppp}: a simulation or its snapshot knows it, the model alone doesn’t`);
  if (leased) return end('runtime-route', `${at.device} has no written route to ${w.destText}, and ${leased} gets its address at runtime, perhaps with a default route: only a simulation or its snapshot knows it`);
  return end('no-route', `no route to ${w.destText} in ${vrfName(at.vrf)} of ${at.device}`);
}

/** The VRF of the neighbour's end of a routing adjacency (its endpoint interface's, else the default table). */
function routingVrf(model: Model, m: { relation: string; to: string }): string {
  const r = model.index.relations.get(m.relation);
  const e = r ? r.endpoints.find((x) => x.device === m.to && x.iface !== undefined) : undefined;
  return e && e.iface !== undefined ? ifaceVrf(model, m.to, e.iface) : '';
}

/** What the policies of a hop could not decide goes into its why. */
function takeUndecided(w: Walk, why: HopWhy): void {
  if (w.und && w.und.length) why.policyUndecided = (why.policyUndecided || []).concat(w.und);
  w.und = undefined;
}

/** Follow one next hop of a decision. */
function step(w: Walk, at: At, hop: Hop, h: DecisionHop, before: Hop[], seen: Set<string>): Path[] {
  const { model } = w;
  hop.via = viaOf(model, h.entry);
  if (h.entry.relation) hop.relations.push(h.entry.relation);
  hop.egress = h.iface;
  const why = hop.why as HopWhy;
  // what may pass this hop: a filtering router's policy, a VPN gateway's tunnels (traffic it forwards, not its own)
  if (before.length > 0 && at.ingress !== undefined) {
    const dev = model.index.devices.get(at.device) as Device;
    const n0 = hop.notes.length;
    w.und = [];
    const denied = forwardDenied(w, dev, at.ingress, h.iface, hop.notes);
    takeUndecided(w, why);
    for (const n of hop.notes.slice(n0)) why.policy.push(n);
    if (denied) {
      hop.via = { kind: 'none', text: denied };
      why.policy.push(denied);
      why.stop = denied;
      return [{ hops: before.concat(hop), end: { kind: 'stopped', device: at.device, reason: 'denied', detail: denied } }];
    }
    if (w.redir) {
      const r = w.redir;
      w.redir = undefined;
      return redirectHops(w, hop, r, before, seen);
    }
  } else if (before.length === 0) {
    // what the source device sends itself passes its output groups where it leaves (decision 17)
    const dev = model.index.devices.get(at.device) as Device;
    // (first: a Security gateway or an IDS/IPS asks the servers its settings name by a management interface only)
    const held = w.svc && !w.outer && !w.transfer && !w.answer ? managementRefusal(model, at.device, h.iface, w.dest, w.svc.proto, w.svc.port) : null;
    w.und = [];
    const denied = held || networkPolicyDenied(w, dev, '', h.iface, hop.notes, { traffic: 'output' }) || carriedDenied(w, dev, '', h.iface, hop.notes, 'output');
    takeUndecided(w, why);
    if (denied) {
      hop.via = { kind: 'none', text: denied };
      why.policy.push(denied);
      why.stop = denied;
      return [{ hops: before.concat(hop), end: { kind: 'stopped', device: at.device, reason: 'denied', detail: denied } }];
    }
    if (w.redir) {
      const r = w.redir;
      w.redir = undefined;
      return redirectHops(w, hop, r, before, seen);
    }
  }
  const target = h.gateway || w.dest;
  if (h.gateway) hop.gateway = formatAddr(h.gateway);
  const conn = connectedIn(model, at.device, w.ctx).filter((c) => c.iface === h.iface);
  const outNet = conn.filter((c) => inPrefix(c.net, target)).sort((a, b) => b.net.prefix - a.net.prefix)[0] || conn.find((c) => c.addr.version === target.version) || conn[0];
  if (outNet) hop.outAddr = outNet.address.replace(/\/[0-9]+$/, '');
  // a NAT service on the way out: the translation in the hop
  const n1 = hop.notes.length;
  if (before.length > 0 && at.ingress !== undefined && !w.answer && !(w.outerAnswer && w.outerAnswer.forwards.some((f) => f.device === at.device))) natNote(w, model.index.devices.get(at.device) as Device, at.ingress, h.iface, hop);
  if (outNet) for (const n of networksOf(model, outNet.net)) hop.networks.push(n);
  const iface = model.index.interfaces.get(ifaceKey(at.device, h.iface));
  // from a container bridge with NAT out of another interface: the host's address becomes the source
  const snat = w.answer ? undefined : natBridgeIn(model, at);
  if (snat && h.iface !== at.ingress && hop.outAddr) {
    hop.nat = 'snat';
    hop.natTo = hop.outAddr;
    hop.notes.push(`SNAT: source ${w.srcText || 'address'} → ${hop.outAddr} (${devLabel(model, at.device)} masquerades the network ${snat})`);
  }
  if (hop.nat) why.nat = hop.notes.slice(n1).join('; ');
  if (hop.nat === 'snat' && w.src) hop.natFrom = formatAddr(w.src);
  // (what comes after sees the translated source; an address only known at runtime: none)
  const to = hop.nat === 'snat' ? (hop.natTo !== undefined && parseAddress(hop.natTo)) || undefined : w.src;
  if (hop.nat !== 'snat' || (to && w.src && compareAddr(to, w.src) === 0)) return stepOn(w, at, hop, h, before, seen, iface, outNet);
  const moved: Walk = { ...w, src: to, srcText: to ? hop.natTo : undefined };
  const paths = stepOn(moved, at, hop, h, before, seen, iface, outNet);
  if (moved.truncated) w.truncated = true;
  return paths;
}

/** On from the way out of a hop, with the source the packet has there: the next device, a tunnel's outer packet or the cables, and the walk from there. */
function stepOn(w: Walk, at: At, hop: Hop, h: DecisionHop, before: Hop[], seen: Set<string>, iface: Interface | undefined, outNet: Connected | undefined): Path[] {
  const { model } = w;
  const why = hop.why as HopWhy;
  const target = h.gateway || w.dest;
  // the next device: the one with the next-hop address (or the destination, when it is connected)
  let owners = holders(model, target, w.ctx, at.device);
  // an address several devices have (two VRFs, two segments): the one this hop reaches — the destination asked for first,
  // then the one on the segment the egress interface is on — never merely the first of them all
  if (owners.length > 1) {
    const dest = compareAddr(target, w.dest) === 0 && w.destDev !== undefined ? owners.filter((o) => o.device === w.destDev) : [];
    const onSeg = iface && iface.type === 'tunnel' ? [] : owners.filter((o) => l2Segment(model, w.ctx, { device: at.device, iface: h.iface }, { device: o.device, iface: o.iface }, hopVlan(model, outNet ? outNet.net : undefined, { device: at.device, iface: h.iface }, o).vlan).kind !== 'none');
    const picked = dest.filter((o) => onSeg.length === 0 || onSeg.indexOf(o) >= 0).concat(onSeg.filter((o) => dest.indexOf(o) < 0));
    if (picked.length) {
      if (picked.length > 1 || owners.length > picked.length) hop.notes.push(`${formatAddr(target)} is an address of ${owners.map((o) => o.device + ':' + o.iface).join(' and ')}; the one this hop reaches is ${picked[0].device}`);
      owners = picked;
    } else hop.notes.push(`${formatAddr(target)} is an address of ${owners.map((o) => o.device + ':' + o.iface).join(' and ')}; none of them is on the segment of ${at.device}:${h.iface}: the trace follows ${owners[0].device}`);
  }
  let next: { device: string; iface: string; vrf: string; address: string } | null = owners.length ? owners[0] : null;
  if (!next) {
    const vip = vipHolder(model, target, w.ctx, at.device);
    if (vip) {
      next = vip.holder;
      if (vip.relation) hop.relations.push(vip.relation);
      hop.notes.push(vip.note);
    }
  }
  // (a packet out of a tunnel interface goes to the tunnel's far end, whoever has the destination or the next hop's address)
  const far = iface && iface.type === 'tunnel' && (next || (!h.gateway && h.entry.kind !== 'connected')) ? tunnelFar(w, at.device, iface) : null;
  if (far && (!next || next.device !== far.device)) {
    if (!isUp(model, w.ctx, far.device, far.iface)) {
      why.stop = `the far end of the tunnel ${h.iface}, ${far.device}:${far.iface}, is down`;
      return [{ hops: before.concat(hop), end: { kind: 'stopped', device: at.device, reason: 'down', detail: why.stop } }];
    }
    next = far;
  }
  if (!next) {
    if (!h.gateway) {
      // (an address of the model that no interface has now — its device is off, no member of its group is left — answers nobody)
      const ans = nextHopAnswer(model, at.device, h.iface, target, w.ctx, 'the destination');
      if (ans.known && !ans.ok) {
        why.stop = ans.detail;
        return [{ hops: before.concat(hop), end: { kind: 'stopped', device: at.device, reason: 'unresolved', detail: ans.detail } }];
      }
      const net = hop.networks[0];
      return [{ hops: before.concat(hop), end: { kind: 'delivered', device: at.device, network: net } }];
    }
    const ans = nextHopAnswer(model, at.device, h.iface, h.gateway, w.ctx);
    if (!w.destInModel && !ans.known) return [{ hops: before.concat(hop), end: { kind: 'exits', device: at.device, gateway: formatAddr(h.gateway) } }];
    // a next hop of the model that is silent now: a static route stays in use while its interface is up (no failover)
    const detail = ans.known
      ? ans.detail + (h.entry.kind === 'static' ? `; the static route stays in use while ${h.iface} is up, so the traffic is lost (no floating route takes over)` : '')
      : `the next hop ${formatAddr(h.gateway)} is not an address of a device in the model`;
    why.stop = detail;
    return [{ hops: before.concat(hop), end: { kind: 'stopped', device: at.device, reason: 'unresolved', detail } }];
  }
  // a PPPoE session ends at the concentrator: what is sent to it arrives at its access port, whichever of its addresses is the next hop
  if (iface && runtimeIpv4Label(iface) === 'PPPoE') next = accessPortOf(model, w.ctx, { device: at.device, iface: h.iface }, next);
  // between the two: a tunnel's underlay, or the cables
  if (iface && iface.type === 'tunnel') {
    // (each of the outer packet's equal-cost alternatives is one of this path's: the path branches here, every alternative
    // evaluated — never the first alone; which one the simulation's flow takes is its own forwarding's choice)
    const ts = tunnelStep(w, at.device, iface, next.device);
    const nx = next;
    const out: Path[] = [];
    ts.forEach((t, k) => {
      if (out.length >= MAX_PATHS) {
        w.truncated = true;
        return;
      }
      const many = ts.length > 1;
      const ways = ts.filter((x) => !x.opening).length;
      const hk: Hop = many ? { ...hop, encap: hop.encap.slice(), links: [], l2: [], virtual: hop.virtual.slice(), networks: hop.networks.slice(), relations: hop.relations.slice(), notes: hop.notes.slice() } : hop;
      const wk: HopWhy = many ? { ...why, selected: why.selected.slice(), alternatives: why.alternatives.slice(), policy: why.policy.slice() } : why;
      hk.why = wk;
      for (const l of t.layers) hk.encap.push(l);
      for (const r of t.layers) if (r.relation && hk.relations.indexOf(r.relation) < 0) hk.relations.push(r.relation);
      hk.links = t.links;
      hk.l2 = t.devices;
      for (const n of t.networks) if (hk.networks.indexOf(n) < 0) hk.networks.push(n);
      for (const r of t.relations) if (hk.relations.indexOf(r) < 0) hk.relations.push(r);
      if (t.underlay) hk.underlay = t.underlay;
      if (t.note) hk.notes.push(t.note);
      // (what a policy could not decide about the tunnel's own packets leaves the traffic in it undecided as well)
      if (t.undecided && t.undecided.length) {
        wk.policyUndecided = (wk.policyUndecided || []).concat(t.undecided);
        for (const u of t.undecided) wk.policy.push(`the tunnel's own packets: ${u.text}`);
      }
      if (t.unsure) {
        hk.unsure = t.unsure;
        hk.notes.push(t.unsure.text);
      }
      if (ways > 1 && !t.opening) hk.notes.push(`the outer packet has ${ways} equal-cost alternatives; this is alternative ${k + 1}`);
      const alt = ways > 1 && !t.opening ? ` (alternative ${k + 1} of ${ways})` : '';
      wk.tunnel = `${h.iface} encapsulates it (${encapText(t.layers)}) to ${nx.device}: ${t.underlay && !t.stop ? `the outer packet is traced from ${at.device} to ${nx.device}${alt}` : t.stop ? t.stop.detail + alt : t.note || 'the underlay is not in the model'}`;
      if (t.stop) {
        wk.stop = t.stop.detail;
        out.push({ hops: before.concat(hk), end: { kind: 'stopped', device: at.device, reason: t.stop.reason, detail: t.stop.detail } });
        return;
      }
      for (const p of walk(w, { device: nx.device, vrf: nx.vrf, ingress: nx.iface, inAddr: nx.address || undefined }, before.concat(hk), seen)) {
        if (out.length >= MAX_PATHS) {
          w.truncated = true;
          break;
        }
        out.push(p);
      }
    });
    return out;
  } else {
    const hv = hopVlan(model, outNet ? outNet.net : undefined, { device: at.device, iface: h.iface }, next);
    const vlan = hv.vlan;
    if (hv.note) hop.notes.push(hv.note);
    w.und = [];
    const seg = l2Segment(model, w.ctx, { device: at.device, iface: h.iface }, { device: next.device, iface: next.iface }, vlan, (dev, inPort, outPort, notes) => crossDenied(w, dev, inPort, outPort, notes, vlan));
    takeUndecided(w, why);
    if (seg.kind === 'none' && seg.denied && w.redir) {
      const r = w.redir;
      w.redir = undefined;
      if (seg.at && hop.l2.indexOf(seg.at) < 0) hop.l2.push(seg.at);
      return redirectHops(w, hop, r, before, seen);
    }
    if (seg.kind === 'none') {
      why.l2 = (vlan !== undefined ? `VLAN ${vlan}: ` : '') + seg.detail;
      if (seg.denied) why.policy.push(seg.detail);
      why.stop = seg.detail;
      return [{ hops: before.concat(hop), end: { kind: 'stopped', device: seg.at || at.device, reason: seg.denied ? 'denied' : 'no-adjacency', detail: seg.detail } }];
    }
    if (seg.kind === 'uncabled') {
      hop.notes.push(seg.detail);
      hop.undrawn = { iface: seg.iface, text: seg.detail };
      why.l2 = seg.detail;
    } else {
      hop.links = seg.links;
      hop.l2 = seg.devices;
      const inside = (seg.notes || []).find((n) => n.indexOf('inside ') === 0);
      why.l2 =
        (vlan !== undefined ? `VLAN ${vlan}: ` : '') +
        (inside && !seg.links.length ? inside : `${seg.devices.length ? 'through ' + seg.devices.join(', ') : 'a direct cable'}${seg.links.length ? ` (cable${seg.links.length > 1 ? 's' : ''} ${seg.links.map((id) => cableWithParts(model, id)).join(', ')})` : ''}`) +
        ` to ${next.device}:${next.iface}`;
    }
    for (const r of seg.virtual || []) if (hop.virtual.indexOf(r) < 0) hop.virtual.push(r);
    for (const n of seg.notes || []) hop.notes.push(n);
  }
  return walk(w, { device: next.device, vrf: next.vrf, ingress: next.iface, inAddr: next.address }, before.concat(hop), seen);
}

/** A cable's id with its passive parts on a hop: "l-cam via mc-a, mc-b: passive" (no extra hop: they pass the traffic on as it is). */
function cableWithParts(model: Model, id: string): string {
  const l = model.index.links.get(id);
  const p = l ? passiveText(partsOf(l)) : '';
  return p ? `${id} ${p}` : id;
}

/** What a table entry is, in words. */
function viaOf(model: Model, e: RibEntry): HopVia {
  if (e.leak) {
    const v = viaOf(model, e.leak.entry);
    return { ...v, text: `route of ${vrfName(e.leak.vrf)}, imported by target ${e.leak.target}: ${v.text}` };
  }
  if (e.kind === 'connected') return { kind: 'connected', text: `connected network ${prefixText(e.net)}` };
  if (e.kind === 'dynamic') {
    const p = protoLabel(model, e.protocol || '');
    // where it was originated and how, its BGP attributes, the policy decisions on its way
    const o = e.origin;
    // (a plain connected network of the router it was learned from needs no word; anything else is said)
    const origin = o && (o.how !== 'connected' || o.history.length) ? `; originated by ${o.device} (${o.how === 'redistributed' ? `redistributed out of ${o.from}` : o.how === 'default' ? 'its default route' : o.how === 'advertised' ? 'advertised' : 'connected'}${o.history.length ? ', through ' + o.history.join(' → ') : ''})` : '';
    const bgp = e.asPath ? `; AS path ${e.asPath.length ? e.asPath.join(' ') : '(empty: own AS)'}, local preference ${e.localPref}${e.originator ? `, reflected by ${e.peer} (originator ${e.originator}, cluster list ${(e.clusters || []).join(' ')})` : ''}` : '';
    const pol = e.policy && e.policy.length ? `; ${e.policy.join('; ')}` : '';
    return { kind: 'dynamic', text: `${p} route ${prefixText(e.net)} over ${e.relation} (cost ${e.metric}, distance ${e.distance}${origin}${bgp}${pol})`, relation: e.relation };
  }
  const r = e.route;
  if (!r && e.implicit) return { kind: 'static', text: e.implicit };
  return r ? { kind: 'static', text: `static route ${routeText(r)}`, route: routeRef(r) } : { kind: 'static', text: `static route ${prefixText(e.net)}` };
}

/**
 * The evidence of a forwarding decision, from the decision itself and the
 * table it was made from: the selected entries and the rule that chose them,
 * and the matching entries that lost (to a longer prefix, a lower distance
 * or metric) or could not be used (with the resolver's reason).
 */
function explainDecision(model: Model, at: At, dest: IpAddr, destText: string, d: Decision, ctx: RoutingCtx): HopWhy {
  const why: HopWhy = { lookup: `${destText} in ${vrfName(at.vrf)} of ${at.device}`, selected: [], rule: '', alternatives: [], policy: [] };
  if (d.kind === 'local') {
    why.rule = `${destText} is an address of ${at.device}`;
    return why;
  }
  const choice = (e: RibEntry): RouteChoice => {
    const v = viaOf(model, e);
    const c: RouteChoice = { text: v.text, prefix: prefixText(e.net), distance: e.distance, metric: e.metric };
    if (v.route) c.ref = v.route;
    else if (v.relation) c.ref = 'relation:' + v.relation;
    return c;
  };
  const same = (a: RibEntry, b: RibEntry): boolean => a.kind === b.kind && !a.leak === !b.leak && compareEntries(a, b) === 0;
  why.selected = d.entries.map(choice);
  const best = d.entries[0];
  if (best) {
    why.rule =
      d.kind === 'blackhole'
        ? `the selected entry for ${prefixText(best.net)} is a blackhole route`
        : `the longest matching prefix ${prefixText(best.net)}, then the lowest distance (${best.distance}) and metric (${best.metric})${d.capped ? `: ${d.hops.length} of ${d.capped.of} equal-cost next hops (its maximum paths, ${d.capped.max})` : d.hops.length > 1 ? `: ${d.hops.length} equal-cost next hops` : ''}`;
  } else why.rule = 'no matching entry can be used';
  const matching = ribOf(model, at.device, at.vrf, ctx)
    .filter((e) => inPrefix(e.net, dest) && !d.entries.some((x) => same(x, e)))
    .sort((a, b) => b.net.prefix - a.net.prefix || compareEntries(a, b));
  for (const e of matching) {
    if (why.alternatives.length >= MAX_ALTERNATIVES) break;
    const c = choice(e);
    const u = d.unusable.find((x) => same(x.entry, e));
    if (u) why.alternatives.push({ ...c, lost: 'unusable', detail: `can't be used: ${u.detail}` });
    else if (!best) continue;
    else if (e.net.prefix < best.net.prefix) why.alternatives.push({ ...c, lost: 'longer-prefix', detail: `${prefixText(best.net)} is a longer match` });
    else if (e.distance > best.distance) why.alternatives.push({ ...c, lost: 'distance', detail: `distance ${e.distance} is higher than ${best.distance}` });
    else if (e.leak) why.alternatives.push({ ...c, lost: 'metric', detail: best.leak ? `${vrfName(best.leak.vrf)} has the better route` : 'the VRF’s own route is preferred' });
    else why.alternatives.push({ ...c, lost: 'metric', detail: `metric ${e.metric} is higher than ${best.metric}` });
  }
  return why;
}

function protoLabel(model: Model, p: string): string {
  return p ? lookupProtocol(model.protocols, p).label : 'routing';
}

// ------------------------------------------------------------ container NAT

function devLabel(model: Model, id: string): string {
  const d = model.index.devices.get(id);
  return d ? d.label : id;
}

/** Did the traffic come in on a container network's bridge interface (docker0) of this device? */
function fromBridge(model: Model, at: At): boolean {
  if (at.ingress === undefined) return false;
  const i = model.index.interfaces.get(ifaceKey(at.device, at.ingress));
  return !!i && i.type === 'bridge' && i.derived !== undefined;
}

/** The NAT bridge network the traffic came in on (its name), if any. */
function natBridgeIn(model: Model, at: At): string | undefined {
  if (!fromBridge(model, at)) return undefined;
  const i = model.index.interfaces.get(ifaceKey(at.device, at.ingress as string)) as Interface;
  const d = model.index.devices.get(at.device);
  const net = d && d.containerEngine ? d.containerEngine.networks.find((n) => n.name === i.derived) : undefined;
  return net && net.nat ? net.name : undefined;
}

/**
 * A destination behind its host's NAT: a container's veth on a bridge with
 * NAT, traced from a device that is not on that bridge. Then it is reached
 * at its host's address on a published port (the DNAT), or not at all (a
 * message). Null when there is no NAT in between.
 */
function natDestination(model: Model, srcDev: string, destDev: string, destIface: string, destAddr: string, families: Array<4 | 6>): Dnat | string | null {
  const di = model.index.interfaces.get(ifaceKey(destDev, destIface));
  const x = di && di.type === 'veth' ? vethNetwork(model, di) : undefined;
  if (!di || !x || x.net.driver !== 'bridge' || !x.net.nat) return null;
  const { owner, net } = x;
  // the host itself and the containers on the same bridge reach it directly
  if (srcDev === owner.id) return null;
  const src = model.index.devices.get(srcDev);
  if (src && src.logical.some((i) => i.type === 'veth' && (() => { const y = vethNetwork(model, i); return !!y && y.owner === owner && y.net === net; })())) return null;
  const pubs = di.publish || [];
  if (!pubs.length) return `${destDev} (${destAddr}) is behind the NAT of ${owner.label} (network ${net.name}) and publishes no ports: it can't be reached from outside its host`;
  const outside = connectedOf(model, owner.id).filter((c) => {
    const i = model.index.interfaces.get(ifaceKey(owner.id, c.iface));
    return !!i && i.type !== 'bridge' && families.indexOf(c.addr.version) >= 0 && c.addr.version === 4;
  });
  if (!outside.length) return `${destDev} (${destAddr}) is behind the NAT of ${owner.label}, which has no address to publish its ports on`;
  const ports = pubs.map((p) => `${p.hostPort}→${p.port}/${p.protocol}`).join(', ');
  const out: Dnat = { host: owner.id, hostAddr: formatAddr(outside[0].addr), device: destDev, iface: destIface, address: destAddr, owner: owner.id, net: net.name, ports, pubs };
  if (net.iface !== undefined) out.bridge = net.iface;
  if (net.gateway !== undefined) out.gateway = net.gateway;
  return out;
}

/** The host's DNAT to a published port, then the container behind it. */
function dnatHops(w: Walk, hop: Hop, before: Hop[]): Path[] {
  const n = w.dnat as Dnat;
  // only a published port is forwarded: by its port on the host, or by the container's own (asked of the container itself)
  const svc = w.svc;
  const hit = svc ? n.pubs.find((p) => p.protocol === svc.proto && p.hostPort === svc.port) || n.pubs.find((p) => p.protocol === svc.proto && p.port === svc.port) : undefined;
  if (svc && !hit) {
    const detail = `${n.host} forwards only the ports ${n.device} publishes (${n.ports}): ${svc.proto === 'icmp' ? 'ICMP' : `${svc.proto}/${svc.port}`} is not one of them`;
    hop.via = { kind: 'none', text: detail };
    if (hop.why) hop.why.stop = detail;
    return [{ hops: before.concat(hop), end: { kind: 'stopped', device: n.host, reason: 'not-forwarding', detail } }];
  }
  if (!svc && hop.why) hop.why.policyUndecided = (hop.why.policyUndecided || []).concat({ device: n.host, by: 'service', text: `${n.host} forwards only the ports ${n.device} publishes (${n.ports}): give a service to decide it` });
  hop.nat = 'dnat';
  hop.via = { kind: 'connected', text: `DNAT: ${n.hostAddr} (published ${n.ports}) → ${n.address}` };
  if (n.bridge !== undefined) hop.egress = n.bridge;
  if (n.gateway !== undefined) hop.outAddr = n.gateway;
  hop.virtual = [cnetRef(n.owner, n.net)];
  hop.networks = [cnetNetworkId(n.owner, n.net)];
  hop.notes.push(`${devLabel(w.model, n.host)} forwards its published port${n.ports.indexOf(',') >= 0 ? 's' : ''} to ${n.device} on the bridge ${n.bridge || n.net}${hit ? `: from outside it answers at ${n.hostAddr}, port ${hit.hostPort}/${hit.protocol}` : ' (a service decides whether it is one of them)'}`);
  const last: Hop = { device: n.device, vrf: '', ingress: n.iface, inAddr: n.address, via: { kind: 'local', text: `${n.address} is an address of ${n.device} (${n.iface})` }, encap: w.encap.slice(), links: [], l2: [], virtual: [], networks: [], relations: [], ecmp: 1, branch: 0, notes: [] };
  const hops = before.concat(hop, last);
  return [{ hops, end: reachedEnd(hops, n.device, n.iface) }];
}

// ------------------------------------------------------------ address owners

interface Holder {
  device: string;
  iface: string;
  vrf: string;
  address: string;
}

const HOLDERS = new WeakMap<Model, Map<string, Holder[]>>();

/** Every configured address and the interfaces that have it, built once per model (sorted by device and interface). */
function holderIndex(model: Model): Map<string, Holder[]> {
  let ix = HOLDERS.get(model);
  if (ix) return ix;
  ix = new Map();
  for (const d of model.devices)
    for (const c of connectedOf(model, d.id)) {
      const k = addrKey(c.addr);
      const l = ix.get(k);
      const h: Holder = { device: d.id, iface: c.iface, vrf: c.vrf, address: formatAddr(c.addr) };
      if (l) l.push(h);
      else ix.set(k, [h]);
    }
  for (const l of ix.values()) l.sort((x, y) => cmpStr(x.device, y.device) || cmpStr(x.iface, y.iface));
  HOLDERS.set(model, ix);
  return ix;
}

/** The interfaces that have an address (and are up), other than on `except`; sorted by device and interface. */
function holders(model: Model, a: IpAddr, ctx: RoutingCtx, except: string | null): Holder[] {
  // (without leased addresses the configured ones are all there are: no walk over every device per question)
  if (!ctx.leases) return (holderIndex(model).get(addrKey(a)) || []).filter((h) => h.device !== except && isUp(model, ctx, h.device, h.iface)).map((h) => ({ ...h }));
  const out: Holder[] = [];
  // (a link-local address, made from the MAC, is known only in a state: the next hop a router advertisement gave)
  const local = linkLocal(a) ? ctx.linkLocals : undefined;
  for (const d of model.devices) {
    if (d.id === except) continue;
    for (const c of connectedIn(model, d.id, ctx).concat(local ? local(d.id) : [])) {
      if (compareAddr(c.addr, a) !== 0 || !isUp(model, ctx, d.id, c.iface) || out.some((x) => x.device === d.id && x.iface === c.iface)) continue;
      out.push({ device: d.id, iface: c.iface, vrf: c.vrf, address: formatAddr(c.addr) });
    }
  }
  return out.sort((x, y) => cmpStr(x.device, y.device) || cmpStr(x.iface, y.iface));
}

/** Who has an address as the end of a path: the interfaces it is configured on, else the active member of the redundancy group whose virtual address it is (one per side of a group split by authentication). */
function endHolders(model: Model, a: IpAddr, ctx: RoutingCtx): Array<Holder & { virtual?: true }> {
  const own = holders(model, a, ctx, null);
  if (own.length) return own;
  return vipActives(model, a, ctx).map((g) => ({ device: g.device, iface: g.iface, vrf: ifaceVrf(model, g.device, g.iface), address: formatAddr(a), virtual: true as const }));
}

/**
 * Does a next hop answer a router on the segment of one of its interfaces (the router's ARP or neighbour
 * discovery, which is all it learns of it): an interface of another device holding the address, up and on that
 * segment now (or a redundancy group's virtual address with an active member). `known: false` when no device of
 * the model has the address at all (beyond the model: nothing to say). The router itself does not learn why a
 * next hop is silent; `detail` says it for the reader. The same holds for a destination on the interface's own network (`what`).
 */
export function nextHopAnswer(model: Model, device: string, iface: string, gateway: IpAddr, ctx: RoutingCtx, what = 'the next hop'): { ok: boolean; known: boolean; detail: string } {
  const own = model.index.interfaces.get(ifaceKey(device, iface));
  const conn = connectedIn(model, device, ctx).filter((c) => c.iface === iface);
  const outNet = conn.filter((c) => inPrefix(c.net, gateway)).sort((a, b) => b.net.prefix - a.net.prefix)[0] || conn[0];
  const now = holders(model, gateway, ctx, device);
  const reasons: string[] = [];
  for (const o of now) {
    // a tunnel's far end: its underlay decides whether the tunnel interface is up (then it answers)
    if (own && own.type === 'tunnel') return { ok: true, known: true, detail: '' };
    const seg = l2Segment(model, ctx, { device, iface }, { device: o.device, iface: o.iface }, hopVlan(model, outNet ? outNet.net : undefined, { device, iface }, o).vlan);
    if (seg.kind !== 'none') return { ok: true, known: true, detail: '' };
    reasons.push(`${o.device}:${o.iface} is not reachable from ${device}:${iface} (${seg.detail})`);
  }
  if (!now.length && vipHolder(model, gateway, ctx, device)) return { ok: true, known: true, detail: '' };
  const before = holders(model, gateway, {}, device);
  if (!now.length && !before.length && !vipHolder(model, gateway, {}, device)) return { ok: true, known: false, detail: '' };
  for (const o of before) if (!isUp(model, ctx, o.device, o.iface)) reasons.push(`${o.device}:${o.iface} is down`);
  return { ok: false, known: true, detail: `${what} ${formatAddr(gateway)} does not answer on ${iface}: ${reasons.length ? reasons.join('; ') : 'no interface with the address is up'}` };
}

/**
 * A virtual address of a redundancy group (VRRP, HSRP …: the `virtual_ip`
 * or `virtual_ipv6` of an interface's group) and its active member, elected
 * as the protocols (and the simulation) do: the owner of the address — VRRP
 * and CARP, an interface that has it as its own — with priority 255 (RFC
 * 9568 §6.1), else the `priority` (100 when not written: RFC 9568 §5.2.4,
 * RFC 2281 §5.1, Cisco GLBP), the highest wins; an equal one goes to the
 * higher primary address, the interface's first of the family (RFC 9568
 * §6.4.3, RFC 2281 §5.1; IPv6 elects by link-local addresses, which the
 * model may not write: then by device id). A member that is down hands
 * over to the next. The group's relation (the redundancy relation one of
 * the member interfaces is an endpoint of) is marked with it.
 */
/**
 * The active members of a virtual address's group: one per authentication (fhrpAuth) — members whose authentication
 * differs discard each other's advertisements, so each side elects its own (the simulation's installFhrp alike). In the
 * election's order (priority, the address owner, then the primary address); only members that are up.
 */
export function vipActives(model: Model, a: IpAddr, ctx: RoutingCtx, except: string | null = null): VirtualGateway[] {
  const live = vipMembers(model, a, ctx, false).filter((g) => g.device !== except && isUp(model, ctx, g.device, g.iface));
  const sides = new Map<string, VirtualGateway[]>();
  for (const g of live) sides.set(g.auth || '', (sides.get(g.auth || '') || []).concat([g]));
  const now = vipMembers(model, a, ctx, true);
  return Array.from(sides.values())
    .map((side) => vipWinner(side, now))
    .sort((x, y) => now.indexOf(x) - now.indexOf(y));
}

/** A virtual address's members in the election's order: priority (the address owner 255), then the primary address; `tracked`: with the priorities that tracked interfaces leave them now. */
function vipMembers(model: Model, a: IpAddr, ctx: RoutingCtx, tracked: boolean): VirtualGateway[] {
  const own = (g: VirtualGateway): IpAddr[] => connectedOf(model, g.device).filter((c) => c.iface === g.iface && c.addr.version === a.version).map((c) => c.addr);
  const prio = (g: VirtualGateway): number => {
    if ((g.service === 'vrrp' || g.service === 'carp') && own(g).some((x) => compareAddr(x, a) === 0)) return 255;
    const p = g.priority !== undefined ? g.priority : 100;
    return tracked && g.track !== undefined && !isUp(model, ctx, g.device, g.track) ? trackedPriority(g.service, p, g.trackDecrement as number) : p;
  };
  const primary = (g: VirtualGateway): IpAddr | undefined => (a.version === 4 ? own(g)[0] : undefined);
  const byAddr = (x: VirtualGateway, y: VirtualGateway): number => {
    const px = primary(x);
    const py = primary(y);
    return px && py ? compareAddr(py, px) : 0;
  };
  return virtualGateways(model)
    .filter((g) => compareAddr(g.address, a) === 0)
    .sort((x, y) => prio(y) - prio(x) || byAddr(x, y) || cmpStr(x.device, y.device) || cmpStr(x.iface, y.iface));
}

/** Who holds it among members in the order of their own priorities: the first, unless its tracked interface is down and one that preempts outranks it now (`now`: the order of today's priorities). */
function vipWinner(side: VirtualGateway[], now: VirtualGateway[]): VirtualGateway {
  const first = side[0];
  return side.filter((g) => g === first || (!!g.preempt && now.indexOf(g) < now.indexOf(first))).sort((x, y) => now.indexOf(x) - now.indexOf(y))[0];
}

export function vipHolder(model: Model, a: IpAddr, ctx: RoutingCtx, except: string | null): { holder: Holder; relation?: string; note: string } | null {
  const members = vipMembers(model, a, ctx, false);
  if (!members.length) return null;
  const svc = (model.services.get(members[0].service) || { label: members[0].service }).label;
  const what = `${svc}${members[0].group !== undefined ? ' group ' + members[0].group : ''}`;
  const live = members.filter((g) => g.device !== except && isUp(model, ctx, g.device, g.iface));
  if (!live.length) return null;
  const h = vipWinner(live.filter((g) => (g.auth || '') === (live[0].auth || '')), vipMembers(model, a, ctx, true));
  // members with another authentication discard its advertisements and elect their own (vipActives): said
  const split = vipActives(model, a, ctx, except).filter((g) => g.device !== h.device || g.iface !== h.iface);
  const c = connectedOf(model, h.device).find((x) => x.iface === h.iface);
  const rel = model.relations
    .filter((r) => r.category === 'redundancy' && r.endpoints.some((e) => members.some((g) => g.device === e.device && (e.iface === undefined || e.iface === g.iface))))
    .sort((x, y) => cmpStr(x.id, y.id))[0];
  const first = members[0];
  const why = h !== live[0] ? `${live[0].device}'s tracked interface ${live[0].track} is down` : `${first.device} is down`;
  const note =
    h === first
      ? `${formatAddr(a)} is the virtual address of ${what}; the active member is ${h.device}`
      : `${formatAddr(a)} is the virtual address of ${what}; ${why}, ${h.device} has taken over`;
  const out: { holder: Holder; relation?: string; note: string } = { holder: { device: h.device, iface: h.iface, vrf: c ? c.vrf : '', address: formatAddr(a) }, note: split.length ? `${note}; ${split.map((g) => g.device).join(', ')} ${split.length === 1 ? 'is' : 'are'} active too (authentication mismatch: each side discards the other's advertisements)` : note };
  if (rel) out.relation = rel.id;
  return out;
}

/** The families (4, 6) a device (or one interface) has addresses of. */
function familiesOf(model: Model, device: string, iface: string | undefined, ctx?: RoutingCtx): Array<4 | 6> {
  const fams: Array<4 | 6> = [];
  for (const c of connectedIn(model, device, ctx)) if ((iface === undefined || c.iface === iface) && fams.indexOf(c.addr.version) < 0) fams.push(c.addr.version);
  return fams.sort();
}

/**
 * The address to trace to (or from) for a device or interface: of a family
 * the other end has (IPv4 first), a loopback before other interfaces, then
 * by interface id and address.
 */
function pickAddress(model: Model, device: string, iface: string | undefined, families: Array<4 | 6>, vrf?: string, ctx?: RoutingCtx): Connected | null {
  const d = model.index.devices.get(device);
  if (!d) return null;
  const kind = (c: Connected): number => {
    const i = model.index.interfaces.get(ifaceKey(device, c.iface));
    // (a guest's vNIC as a port; a container bridge's interface last: it is no address of the host's own)
    const order = ['loopback', 'physical', 'vnic', 'virtual', 'veth', 'tunnel', 'bridge'];
    return i && order.indexOf(i.type) >= 0 ? order.indexOf(i.type) : order.length;
  };
  // an interface that is down (a failure simulation) is not picked for a device as a whole
  const cands = connectedIn(model, device, ctx).filter((c) => (iface === undefined || c.iface === iface) && (vrf === undefined || c.vrf === vrf) && (iface !== undefined || !ctx || isUp(model, ctx, device, c.iface)));
  const fam = (c: Connected): number => (families.length === 0 || families.indexOf(c.addr.version) >= 0 ? 0 : 1);
  cands.sort((a, b) => fam(a) - fam(b) || a.addr.version - b.addr.version || kind(a) - kind(b) || cmpStr(a.iface, b.iface) || compareAddr(a.addr, b.addr));
  return cands[0] || null;
}

/** The networks of the model with exactly this prefix. */
function networksOf(model: Model, net: IpPrefix): string[] {
  const out: string[] = [];
  for (const n of model.networks) {
    const p = n.cidr ? parsePrefix(n.cidr) : null;
    if (p && comparePrefix(networkOf(p), net) === 0) out.push(n.id);
  }
  return out.sort(cmpStr);
}

function vlanOfNet(model: Model, net: IpPrefix): number | undefined {
  for (const id of networksOf(model, net)) {
    const n = model.index.networks.get(id);
    if (n && n.vlan !== undefined) return n.vlan;
  }
  return undefined;
}

/**
 * The VLAN a hop's frame is in: the network's — or, where the ports say another one, theirs, for they are what tags and
 * bridges it (the simulation knows only them); the contradiction is said.
 */
function hopVlan(model: Model, net: IpPrefix | undefined, a: { device: string; iface: string }, b: { device: string; iface: string }): { vlan?: number; note?: string } {
  const want = net ? vlanOfNet(model, net) : undefined;
  if (want === undefined) return {};
  const mine = portsVlan(model, a);
  const is = mine !== undefined ? mine : portsVlan(model, b);
  if (is === undefined || is === want) return { vlan: want };
  const id = networksOf(model, net as IpPrefix).find((n) => (model.index.networks.get(n) || { vlan: undefined }).vlan === want);
  return { vlan: is, note: `network ${id} is VLAN ${want}, but the ports between ${a.device}:${a.iface} and ${b.device}:${b.iface} put it in VLAN ${is}: the ports decide` };
}

/** The VLAN an interface's own frames are in by the ports: its own (a VLAN interface, a subinterface), else the untagged VLAN of the switch port its cable goes to. */
function portsVlan(model: Model, e: { device: string; iface: string }): number | undefined {
  const i = model.index.interfaces.get(ifaceKey(e.device, e.iface));
  if (!i) return undefined;
  if (i.vlan !== undefined) return i.vlan;
  if (subinterfaceParent(model, i) !== undefined) return interfaceVlans(model, i)[0];
  for (const p of portsOf(model, e.device, e.iface)) {
    const lid = model.index.ifaceLink.get(ifaceKey(e.device, p));
    const l = lid ? model.index.links.get(lid) : undefined;
    if (!l) continue;
    const near = l.a.device === e.device && l.a.iface === p ? l.a : l.b;
    const far = near === l.a ? l.b : l.a;
    if (isBridgePort(endL2(model, near)) || !isBridgePort(endL2(model, far))) continue;
    const v = endPortVlans(model, far).untagged;
    if (v) return v;
  }
  return undefined;
}

// ------------------------------------------------------------ layer 2

interface L2State {
  device: string;
  via: Link | null;
  prev: L2State | null;
  /** the VLAN the device bridges the frame in (0: untagged on a transparent device); undefined: not followed */
  inside?: number;
}

/** A frame on a cable: untagged (null) or with its 802.1Q tag; undefined: not known, and then not checked. */
type Wire = number | null | undefined;

type Segment = ({ kind: 'ok'; links: string[]; devices: string[] } | { kind: 'uncabled'; detail: string; iface: string } | { kind: 'none'; detail: string; denied?: boolean; at?: string }) & { virtual?: string[]; notes?: string[] };

/**
 * May a frame cross a Layer 2 device from one of its ports to another? Its
 * reason when not (null: it crosses; notes say on what condition). By
 * capability: a bridge between any ports, an inline or pass-through device
 * only between paired ports (the way the pair permits), a filtering bridge
 * only into its other domain and as far as its policy permits.
 */
type Cross = (dev: Device, inPort: string | undefined, outPort: string | undefined, notes: string[]) => string | null;

/** The physical ports an interface sends out of: itself, an aggregate's members, a VLAN interface's bridge ports, a subinterface's port (aggregates as their members). */
export function portsOf(model: Model, device: string, iface: string): string[] {
  const i = model.index.interfaces.get(ifaceKey(device, iface));
  if (!i) return [];
  if (i.type === 'physical') return [i.id];
  if (i.type !== 'virtual') return [];
  if (i.members.length) return i.members.slice().sort(cmpStr);
  const out: string[] = [];
  for (const p of interfaceVlanPorts(model, i)) {
    const pi = model.index.interfaces.get(ifaceKey(device, p.iface));
    for (const x of pi && pi.members.length ? pi.members : [p.iface]) if (out.indexOf(x) < 0) out.push(x);
  }
  return out.sort(cmpStr);
}

/**
 * Does the port at a link end carry a VLAN? A port that says nothing about VLANs (a host's, a plain routed port) carries
 * what comes; so does a routed port with tagged subinterfaces for its own untagged address (`own`: the two interfaces
 * traced between) — whether its frame is tagged is followed on the way (ownTag).
 */
function carries(model: Model, e: LinkEnd, vlan: number | undefined, own: Array<{ device: string; iface: string }>): boolean {
  const l = endL2(model, e);
  if (vlan === undefined || !l || !(isBridgePort(l) || (l.kind === 'routed' && l.tagged.length > 0))) return true;
  if (l.kind === 'routed' && own.some((o) => o.device === e.device && (o.iface === e.iface || (l.lag !== undefined && o.iface === l.lag)))) return true;
  return l.vlans.indexOf(vlan) >= 0;
}

function endUp(model: Model, ctx: RoutingCtx, e: LinkEnd): boolean {
  return e.iface === undefined || isUp(model, ctx, e.device, e.iface);
}

/**
 * The cables between an interface and the next hop's interface: the
 * shortest way over cables through layer-2 devices (in the VLAN, where the
 * ports say which they carry); ties go to the lower link ids. A cable
 * end without an interface could be any port of its device. When one of
 * the two interfaces has no cable in the model, nothing is known (uncabled);
 * when both have cables but no way joins them, the hop can't be made.
 */
function l2Segment(model: Model, ctx: RoutingCtx, a: { device: string; iface: string }, b: { device: string; iface: string }, vlan: number | undefined, cross?: Cross): Segment {
  const upf = (d: string, i: string): boolean => isUp(model, ctx, d, i);
  const va = virtEnd(model, a.device, a.iface, upf, 0, ctx.hostOf);
  const vb = virtEnd(model, b.device, b.iface, upf, 0, ctx.hostOf);
  const pa = va ? va.ports : portsOf(model, a.device, a.iface);
  const pb = vb ? vb.ports : portsOf(model, b.device, b.iface);
  if (!va && !vb) return cabled(model, ctx, a, b, vlan, a.device, pa, b.device, pb, true, cross);
  const refs: string[] = [];
  const notes: string[] = [];
  for (const v of [va, vb]) {
    if (!v) continue;
    for (const r of v.refs) if (refs.indexOf(r) < 0) refs.push(r);
    for (const n of v.notes) if (notes.indexOf(n) < 0) notes.push(n);
  }
  // a macvlan / ipvlan container and its own host can't reach each other
  for (const [v, o, ov] of [
    [va, b, vb],
    [vb, a, va],
  ] as Array<[typeof va, { device: string }, typeof va]>) {
    if (v && v.childOf !== undefined && v.childOf === o.device && !(ov && ov.childOf === v.childOf)) {
      return { kind: 'none', detail: `${devLabel(model, v.childOf)} can't reach its own macvlan / ipvlan containers: its parent interface does not pass traffic between them` };
    }
  }
  const shared = sharedDomain(va, vb);
  if (shared && va && vb && va.vlan !== undefined && vb.vlan !== undefined && va.vlan !== vb.vlan) {
    return { kind: 'none', detail: `${a.device}:${a.iface} (VLAN ${va.vlan}) and ${b.device}:${b.iface} (VLAN ${vb.vlan}) are on ${virtRefText(shared)} in different VLANs (missing layer-2 adjacency)` };
  }
  if (shared) {
    const host = (va as NonNullable<typeof va>).device;
    return { kind: 'ok', links: [], devices: [], virtual: refs, notes: [`inside ${devLabel(model, host)}: on ${virtRefText(shared)}, no cable`].concat(notes) };
  }
  for (const v of [va, vb]) if (v && v.closed) return { kind: 'none', detail: v.closed };
  // out of the host(s) by the ports found, then over the cables
  for (const v of [va, vb]) if (v) for (const p of v.ports) if (refs.indexOf(`iface:${v.device}:${p}`) < 0) refs.push(`iface:${v.device}:${p}`);
  const seg = cabled(model, ctx, a, b, vlan, va ? va.device : a.device, pa, vb ? vb.device : b.device, pb, false, cross);
  return { ...seg, virtual: refs, notes };
}

/** The cabled part of a segment: from ports of one device to ports of another (`a` and `b` name the two ends in messages). */
function cabled(
  model: Model,
  ctx: RoutingCtx,
  a: { device: string; iface: string },
  b: { device: string; iface: string },
  vlan: number | undefined,
  devA: string,
  pa: string[],
  devB: string,
  pb: string[],
  plain: boolean,
  cross?: Cross,
): Segment {
  const links = model.links.slice().sort((x, y) => cmpStr(x.id, y.id));
  const atA = (e: LinkEnd): boolean => e.device === devA && (e.iface === undefined || pa.indexOf(e.iface) >= 0);
  const atB = (e: LinkEnd): boolean => e.device === devB && (e.iface === undefined || pb.indexOf(e.iface) >= 0);
  const startLinks = links.filter((l) => atA(l.a) || atA(l.b));
  const anyAtB = links.some((l) => atB(l.a) || atB(l.b));
  const vtext = vlan !== undefined ? ` in VLAN ${vlan}` : '';
  // a VLAN interface whose VLAN none of its device's tagged cables carries is not connected at all
  for (const [s, ports] of (plain ? [
    [a, pa],
    [b, pb],
  ] : []) as Array<[{ device: string; iface: string }, string[]]>) {
    const i = model.index.interfaces.get(ifaceKey(s.device, s.iface));
    const vl = i ? interfaceVlans(model, i) : [];
    if (!ports.length && vl.length && i && !i.members.length) {
      return { kind: 'none', detail: `VLAN ${vl.join(', ')} of ${s.device}:${s.iface} is on none of ${s.device}’s ports (missing layer-2 adjacency)` };
    }
  }
  if (!startLinks.length || !anyAtB) {
    const side = !startLinks.length ? `${a.device}:${a.iface}` : `${b.device}:${b.iface}`;
    return { kind: 'uncabled', iface: side, detail: `${side} has no cable in the model: the way between ${a.device} and ${b.device} is not drawn` };
  }
  const linkUp = (l: Link): boolean => (!ctx.linkUp || ctx.linkUp(l.id)) && endUp(model, ctx, l.a) && endUp(model, ctx, l.b);
  // the frame as each cable carries it, by the port rules the simulation uses (net.ts carries, ingressVlan): a device
  // that is not VLAN-aware passes it as it came, so whether it is tagged where a VLAN-aware port or the far
  // interface takes it is decided further back. Not followed without a VLAN, or from an end inside a host.
  let dropped = '';
  const drop = (e: LinkEnd, tag: Wire): void => {
    if (!dropped) dropped = `${e.device}${e.iface !== undefined ? ':' + e.iface : ''} drops it: it arrives ${tag === null ? 'untagged' : `tagged with VLAN ${tag}`}${isBridgePort(endL2(model, e)) ? ` (${portVlansText(endPortVlans(model, e))})` : ''}`;
  };
  /** How an end's own interface sends and takes its frames at its port. */
  const ownTag = (at: { device: string; iface: string }, e: LinkEnd): Wire => {
    if (vlan === undefined || !plain) return undefined;
    if (isBridgePort(endL2(model, e))) return portCarries(endPortVlans(model, e), vlan) === 'tagged' ? vlan : null;
    const i = model.index.interfaces.get(ifaceKey(at.device, at.iface));
    return i && subinterfaceParent(model, i) !== undefined ? interfaceVlans(model, i)[0] : null;
  };
  /** Out of a bridging device: the frame on the cable; false: the port does not carry it. */
  const leaves = (e: LinkEnd, inside: number | undefined): Wire | false => {
    if (inside === undefined) return undefined;
    const c = portCarries(endPortVlans(model, e), inside);
    return c === null ? false : c === 'untagged' ? null : inside;
  };
  /** Into a device that is not the destination: the VLAN it bridges the frame in; false: dropped at the port. */
  const enters = (e: LinkEnd, tag: Wire): number | undefined | false => {
    if (tag === undefined) return undefined;
    const v = ingressVlan(endPortVlans(model, e), tag);
    if (v !== null) return v;
    drop(e, tag);
    return false;
  };
  /** Does the destination's interface take the frame? */
  const arrives = (e: LinkEnd, tag: Wire): boolean => {
    const own = ownTag(b, e);
    if (tag === undefined || own === undefined) return true;
    const ok = isBridgePort(endL2(model, e)) ? ingressVlan(endPortVlans(model, e), tag) === vlan : tag === own;
    if (!ok) drop(e, tag);
    return ok;
  };
  // breadth-first over devices (and the VLAN each bridges the frame in); a step leaves a device through a cable end and
  // enters the next through the far end
  const queue: L2State[] = [];
  const at = (device: string, inside: number | undefined): string => `${device}|${inside === undefined ? '' : inside}`;
  const seenDev = new Set<string>();
  for (const l of startLinks) {
    if (!linkUp(l)) continue;
    const near = atA(l.a) ? l.a : l.b;
    const far = near === l.a ? l.b : l.a;
    // a unidirectional cable carries traffic from its end a to its end b only
    if (l.direction === 'unidirectional' && near !== l.a) continue;
    if (!carries(model, near, vlan, [a, b]) || !carries(model, far, vlan, [a, b])) continue;
    const tag = ownTag(a, near);
    if (atB(far)) {
      if (!arrives(far, tag)) continue;
      return finish(model, ctx, { device: far.device, via: l, prev: null });
    }
    if (far.device === devA) continue;
    const inside = enters(far, tag);
    if (inside === false) continue;
    queue.push({ device: far.device, via: l, prev: null, inside });
  }
  for (const s of queue) seenDev.add(at(s.device, s.inside));
  let denial: string | null = null;
  let denialAt = '';
  const crossNotes = new Map<L2State, string[]>();
  while (queue.length) {
    const s = queue.shift() as L2State;
    const dev = model.index.devices.get(s.device);
    if (!dev) continue;
    const inEnd = s.via ? (s.via.a.device === s.device ? s.via.a : s.via.b) : null;
    // (a router or a firewall bridges between its VLAN ports only: an access port or a trunk is a switch port of it)
    const transit = l2Transit(dev);
    if (!transit && !(inEnd && isBridgePort(endL2(model, inEnd)))) continue;
    for (const l of links) {
      if (l === s.via || !linkUp(l)) continue;
      const near = l.a.device === s.device ? l.a : l.b.device === s.device ? l.b : null;
      if (!near || (!transit && !isBridgePort(endL2(model, near)))) continue;
      const far = near === l.a ? l.b : l.a;
      if (l.direction === 'unidirectional' && near !== l.a) continue;
      if (!carries(model, near, vlan, [a, b]) || !carries(model, far, vlan, [a, b]) || (inEnd && near.iface !== undefined && inEnd.iface === near.iface)) continue;
      const notes: string[] = (crossNotes.get(s) || []).slice();
      // a Wi-Fi network tunneled to a controller is not traced: a limitation, said so
      const tunneled = [inEnd, near].map((e) => (e ? associationOf(model, e) : undefined)).find((x) => !!x && x.network.forwarding === 'tunneled');
      const why = tunneled ? `${dev.id} tunnels the Wi-Fi network ${tunneled.network.id} to its controller: the tunnel is not traced (a limitation)` : crossing(dev, inEnd ? inEnd.iface : undefined, near.iface, notes, cross);
      const assoc = [inEnd, near].map((e) => (e ? associationOf(model, e) : undefined)).find((x) => !!x);
      if (!why && assoc) notes.push(`${dev.id} bridges the Wi-Fi network ${assoc.network.id} (SSID “${assoc.network.ssid || ''}”) ${assoc.network.vlan !== undefined ? 'to VLAN ' + assoc.network.vlan : 'to its untagged VLAN'}`);
      if (why === false) continue;
      if (why) {
        if (!denial) {
          denial = why;
          denialAt = dev.id;
        }
        continue;
      }
      const tag = leaves(near, s.inside);
      if (tag === false) continue;
      const end = atB(far);
      if (end ? !arrives(far, tag) : far.device === devA) continue;
      const inside = end ? undefined : enters(far, tag);
      if (inside === false) continue;
      const next: L2State = { device: far.device, via: l, prev: s, inside };
      crossNotes.set(next, notes);
      if (end) {
        const seg = finish(model, ctx, next);
        return notes.length ? { ...seg, notes } : seg;
      }
      if (seenDev.has(at(far.device, inside))) continue;
      seenDev.add(at(far.device, inside));
      queue.push(next);
    }
  }
  if (denial) return { kind: 'none', detail: denial, denied: true, at: denialAt };
  if (dropped) return { kind: 'none', detail: `no way from ${a.device}:${a.iface} to ${b.device}:${b.iface}${vtext}: ${dropped} (missing layer-2 adjacency)` };
  return { kind: 'none', detail: `no cable path from ${a.device}:${a.iface} to ${b.device}:${b.iface}${vtext} in the model (missing layer-2 adjacency)` };
}

/** Does a device carry frames between its ports at all (a bridge, an inline or pass-through device, an external network; a device without a type is taken as one)? */
function l2Transit(dev: Device): boolean {
  const c = capabilities(dev);
  return dev.type === NO_DEVICE_TYPE || c.l2Transit || c.externalTransit;
}

/**
 * May a frame cross a device from one port to another: the pairing of an
 * inline or pass-through device, then the caller's policy (null: it may; a
 * reason: it is denied; false: that port is no way at all, a management
 * interface or a Security gateway's port in neither domain).
 */
function crossing(dev: Device, inPort: string | undefined, outPort: string | undefined, notes: string[], cross?: Cross): string | null | false {
  const c = capabilities(dev);
  if (dev.management.length && ((inPort !== undefined && dev.management.indexOf(inPort) >= 0) || (outPort !== undefined && dev.management.indexOf(outPort) >= 0))) return false;
  if (c.securityGateway && dev.separation && outPort !== undefined && !domainOf(dev.separation, outPort)) return false;
  if ((c.inline || c.passThrough) && inPort !== undefined && outPort !== undefined) {
    const pair = dev.portPairs.find((p) => (p.a === inPort && p.b === outPort) || (p.b === inPort && p.a === outPort));
    if (!pair) return `${dev.id} passes traffic between its paired ports only: ${inPort} is not paired with ${outPort}`;
    if (pair.direction === 'a_to_b' && pair.a !== inPort) return `${dev.id} passes traffic one way only, from ${pair.a} to ${pair.b}`;
    if (pair.copy.length) notes.push(`${dev.id} gives a copy of what passes ${pair.a} ${pair.direction === 'a_to_b' ? '→' : '↔'} ${pair.b} to ${pair.copy.join(', ')} (${pair.copy.length === 1 ? 'a monitor port' : 'monitor ports'}); the original passes on`);
  }
  return cross ? cross(dev, inPort, outPort, notes) : null;
}

/** A Layer 2 crossing the walk's traffic is not permitted: a filtering bridge's policy, a transparent firewall's or a Layer 2 switch's (the same engine as a routed hop's). */
function crossDenied(w: Walk, dev: Device, inPort: string | undefined, outPort: string | undefined, notes: string[], vlan?: number): string | null {
  const c = capabilities(dev);
  if (inPort === undefined || outPort === undefined) return null;
  if (c.securityGateway) return policyDenied(w, dev, inPort, outPort, notes);
  if (c.inspection && (c.inline || c.passThrough)) return inspectionDenied(w, dev, notes);
  // (a router's or Layer 3 switch's policy applies to what it routes, not to what it bridges within a VLAN; a Layer 2
  // switch's to what it bridges, its ports as ingress and egress)
  if (!(c.firewallPolicy || filtersBridged(dev))) return null;
  // (a switch bridges it, in its VLAN — an untagged frame's is its ingress port's: port and vlan groups; a transparent
  // firewall's is no switch's bridging)
  let v = vlan;
  if (!v) {
    const l = w.model.links.find((x) => (x.a.device === dev.id && x.a.iface === inPort) || (x.b.device === dev.id && x.b.iface === inPort));
    if (l) {
      const pv = endPortVlans(w.model, l.a.device === dev.id && l.a.iface === inPort ? l.a : l.b);
      if (pv.untagged) v = pv.untagged;
    }
  }
  const r = networkPolicyDenied(w, dev, inPort, outPort, notes, c.firewallPolicy ? {} : { bridged: true, inVlan: v || 1, outVlan: v || 1 });
  return r || (w.redir && w.redir.device === dev.id ? w.redir.text : null);
}

/**
 * A device's network policy on the walk's traffic (analysis/policy.ts, the
 * engine the simulation uses): an explicit `policy:` or a firewall's
 * implicit one. Without a service, a decision that depends on one is said,
 * not guessed.
 */
function networkPolicyDenied(w: Walk, dev: Device, inIface: string, outIface: string, notes: string[], extra: Partial<PolicyFlow> = {}): string | null {
  const kind = policyKind(w.model, dev);
  if (!kind) return null;
  const asked = w.answer && w.svc ? w.svc : null;
  if (w.answer) {
    const passed = w.answer.passed.indexOf(dev.id) >= 0;
    // (a policy not evaluated was said on the way there; a stateful one keeps the session its request opened)
    if (passed && kind === 'unstated') return null;
    if (kind === 'explicit' && policyStateful(dev, !dev.simulation || dev.simulation.get('fw-stateful') !== 'off')) {
      if (passed) {
        notes.push(`${dev.id} passes the answer: it belongs to the session its request opened`);
        return null;
      }
      // (as the simulation's firewall: a UDP answer looks like a new flow, so the rows decide it)
      if (asked && asked.proto !== 'udp') return `${dev.id} drops the answer: it belongs to no session it knows (the request did not pass it)`;
    }
  }
  if (w.outerAnswer && w.outerAnswer.passed.indexOf(dev.id) >= 0 && (kind === 'unstated' || (kind === 'explicit' && policyStateful(dev, !dev.simulation || dev.simulation.get('fw-stateful') !== 'off')))) {
    if (kind === 'explicit') notes.push(`${dev.id} passes the tunnel’s answer: it belongs to the session the request’s outer packet opened`);
    return null;
  }
  const flow: PolicyFlow = { src: w.src, dst: w.dest, proto: w.svc ? (w.svc.proto as PolicyFlow['proto']) : 'other', inIface, outIface, ...extra };
  if (!w.svc && w.outerNum !== undefined) flow.num = w.outerNum;
  if (extra.traffic === 'input') delete flow.outIface;
  if (extra.traffic === 'output') delete flow.inIface;
  // (an SVI's VLAN: what a vlan group of a Layer 3 switch matches on routed traffic)
  if (!extra.traffic && !extra.bridged) {
    const iv = w.model.index.interfaces.get(ifaceKey(dev.id, inIface));
    const ov = w.model.index.interfaces.get(ifaceKey(dev.id, outIface));
    if (iv && iv.vlan !== undefined) flow.inVlan = iv.vlan;
    if (ov && ov.vlan !== undefined) flow.outVlan = ov.vlan;
  }
  if (asked) {
    if (asked.proto === 'icmp') flow.icmpType = w.dest.version === 4 ? 0 : 129;
    else {
      flow.sport = asked.port;
      flow.toClient = true;
      // (a port forward and a source translation leave the client's port as it was)
      if (w.sport !== undefined) flow.dport = w.sport;
    }
  } else if (w.svc && w.svc.proto !== 'icmp') {
    if (w.outerPorts === 'same' || w.outerPorts === 'server') flow.sport = w.svc.port;
    if (w.outerPorts === 'server') flow.toClient = true;
    else flow.dport = w.svc.port;
    // (a source translation keeps the port: the simulation's gives another one only while a different flow holds it)
    if (!w.outer && w.sport !== undefined) flow.sport = w.sport;
  }
  const d = policyDecision(w.model, dev, flow, !!w.svc || !!w.outer);
  if (!d) return null;
  // DENY_REDIRECT: not denied, sent out of a port of the device instead — the caller follows it (redirectHops)
  if (d.redirect) {
    notes.push(d.text);
    w.redir = { device: dev.id, port: d.redirect, text: d.text };
    return null;
  }
  // (undecided: said, and recorded as what it lacks — the communication check reads that, never the text)
  if (undecided(d) && w.und) w.und.push({ device: dev.id, by: d.undecidedBy as PolicyUnknown, text: d.text });
  if (undecided(d) || d.permit) {
    notes.push(d.text);
    for (const l of d.logged || []) notes.push(l);
    return null;
  }
  for (const l of d.logged || []) notes.push(l);
  return d.text;
}

/** What a device's own rows make of the layers inside a tunnel packet it sends or ends, as the simulation asks them for each. */
function carriedDenied(w: Walk, dev: Device, inIface: string, outIface: string, notes: string[], traffic: 'input' | 'output'): string | null {
  for (const x of w.carried || []) {
    // (GRE between the ends of the IPsec that a NAT changed: where it is taken out it has that packet's addresses, sim/engine.ts)
    const c: Walk = x.sameEnds && traffic === 'input' ? { ...x, src: w.src, srcText: w.srcText, dest: w.dest, destText: w.destText } : x;
    if (traffic === 'input' && !connectedIn(w.model, dev.id, w.ctx).some((x) => compareAddr(x.addr, c.dest) === 0)) continue;
    c.und = w.und;
    const denied = networkPolicyDenied(c, dev, inIface, outIface, notes, { traffic });
    if (denied) return denied;
    if (c.redir) return c.redir.text;
  }
  return null;
}

/**
 * An inline IDS/IPS's Inspection on the walk's traffic (analysis/inspection.ts, the matching the simulation uses): a
 * service its block list names is denied there. Without a service (and not an outer packet of a tunnel, which is no
 * TCP, UDP or ICMP flow of the block list) a non-empty block list leaves the decision to the service: undecided.
 */
function inspectionDenied(w: Walk, dev: Device, notes: string[]): string | null {
  if (!inspectionList(w.model, dev.id).length) return null;
  // (an answer from the port asked is no request for a blocked service; an echo reply is ICMP like its request)
  if (w.answer && (w.answer.passed.indexOf(dev.id) >= 0 || (w.svc && w.svc.proto !== 'icmp'))) return null;
  if (!w.svc) {
    if (w.outer) return null;
    const text = `${dev.id}'s Inspection blocks some services: give a service to trace its decision`;
    notes.push(text);
    if (w.und) w.und.push({ device: dev.id, by: 'service', text });
    return null;
  }
  const rule = inspectionBlock(w.model, dev.id, w.svc.proto, w.svc.port);
  const what = w.svc.proto === 'icmp' ? 'ICMP' : `${w.svc.proto}/${w.svc.port === undefined ? 0 : w.svc.port}`;
  if (rule) return `${dev.id} blocks ${what}: its Inspection blocks ${rule}`;
  notes.push(`${dev.id} inspects it: ${what} is not in its block list`);
  return null;
}

/** A routed hop the walk's traffic may not take: a filtering router's policy, a VPN gateway's tunnels. */
function forwardDenied(w: Walk, dev: Device, inIface: string, outIface: string, notes: string[]): string | null {
  const c = capabilities(dev);
  if (c.securityGateway) return policyDenied(w, dev, inIface, outIface, notes);
  // a policy: a router's, Layer 3 switch's or firewall's communication matrix (or not evaluated), as the simulation applies it
  const np = networkPolicyDenied(w, dev, inIface, outIface, notes);
  if (np) return np;
  if (c.vpnOnlyTransit && dev.vpn) {
    const v = dev.vpn;
    const tunnel = v.tunnels.indexOf(inIface) >= 0 || v.tunnels.indexOf(outIface) >= 0;
    const pool = v.pool !== undefined ? parsePrefix(v.pool) : null;
    const client = !!pool && ((w.src !== undefined && inPrefix(pool, w.src)) || inPrefix(pool, w.dest));
    if (!tunnel && !client) return `${dev.id} is a ${deviceTypeInText('vpn_gateway')}: it forwards only to and from its VPN (${v.tunnels.length ? 'tunnels ' + v.tunnels.join(', ') : 'remote-access clients in ' + (v.pool || 'its pool')}), not from ${inIface} to ${outIface}`;
    notes.push(tunnel ? `${dev.id} forwards it through its VPN (${v.tunnels.filter((t) => t === inIface || t === outIface).join(', ')})` : `${dev.id} forwards it for a remote-access client (${v.pool})`);
  }
  return null;
}

/** A Security gateway's decision on the walk's traffic, between two of its interfaces (see analysis/separation.ts). */
function policyDenied(w: Walk, dev: Device, inIface: string, outIface: string, notes: string[]): string | null {
  // (the replies of a permitted transfer go back: a reply is no transfer of its own)
  if (w.answer) {
    if (w.answer.passed.indexOf(dev.id) < 0) return `${dev.id} passes no answer to a transfer that did not cross it`;
    notes.push(`${dev.id} passes the answer to a transfer it permitted`);
    return null;
  }
  if (!w.src) return `${dev.id} decides by the source address: the trace has none`;
  if (w.svc) {
    const d = decide(dev, { inIface, outIface, src: w.src, dst: w.dest, proto: w.svc.proto, dport: w.svc.port });
    if (!d.ok) return d.text;
    notes.push(d.text);
    return null;
  }
  // no service given: it passes if a rule permits something between the two, and says what
  const rules = rulesBetween(dev, inIface, outIface, w.src, w.dest);
  if (!rules.length) {
    const d = decide(dev, { inIface, outIface, src: w.src, dst: w.dest, proto: 'other' });
    return d.text;
  }
  const text = `${dev.id} permits only ${rules.map((r) => `${ruleServiceText(r)} (rule ${r.id})`).join(', ')} between these addresses; give a service to trace it exactly`;
  notes.push(text);
  if (w.und) w.und.push({ device: dev.id, by: 'service', text });
  return null;
}

/** The links and layer-2 devices of a found way, with the other up members of each LAG it crosses. */
function finish(model: Model, ctx: RoutingCtx, last: L2State): Segment {
  const links: string[] = [];
  const devices: string[] = [];
  let s: L2State | null = last;
  const chain: Link[] = [];
  while (s) {
    if (s.via) chain.unshift(s.via);
    if (s.prev) devices.unshift(s.prev.device);
    s = s.prev;
  }
  for (const l of chain) {
    links.push(l.id);
    for (const sib of lagSiblings(model, ctx, l)) if (links.indexOf(sib) < 0) links.push(sib);
  }
  return { kind: 'ok', links, devices };
}

/** The other member cables of the aggregate a cable's port belongs to, between the same two devices (and up). */
function lagSiblings(model: Model, ctx: RoutingCtx, l: Link): string[] {
  const out: string[] = [];
  for (const end of [l.a, l.b]) {
    if (end.iface === undefined) continue;
    const d = model.index.devices.get(end.device);
    if (!d) continue;
    const far = end === l.a ? l.b : l.a;
    for (const agg of d.logical) {
      if (agg.members.indexOf(end.iface) < 0) continue;
      for (const m of agg.members) {
        if (m === end.iface) continue;
        const lid = model.index.ifaceLink.get(ifaceKey(end.device, m));
        const o = lid ? model.index.links.get(lid) : undefined;
        if (!o || (ctx.linkUp && !ctx.linkUp(o.id)) || !isUp(model, ctx, end.device, m)) continue;
        const ofar = o.a.device === end.device && o.a.iface === m ? o.b : o.a;
        // a unidirectional member joins only a cable that runs one way in the same orientation
        if (o.direction === 'unidirectional' && (l.direction !== 'unidirectional' || o.a.device !== l.a.device)) continue;
        if (ofar.device === far.device && out.indexOf(o.id) < 0) out.push(o.id);
      }
    }
  }
  return out.sort(cmpStr);
}

// ------------------------------------------------------------ tunnels

interface TunnelStep {
  layers: EncapLayer[];
  links: string[];
  devices: string[];
  networks: string[];
  relations: string[];
  underlay?: Path;
  note?: string;
  /** the tunnel may not be up (an end's address is not known), or another peer gets in its way (rivalOf) */
  unsure?: { iface: string; text: string; fix?: string };
  stop?: { reason: StopReason; detail: string };
  /** what the policies on the way of the tunnel's own packets could not decide */
  undecided?: HopWhy['policyUndecided'];
  /** not a way of the outer packet: one of the equal-cost ways the exchange that brings the tunnel up can take, refused there */
  opening?: true;
}

/** The tunnel relation at an interface (category tunnel or overlay), the first by id. */
export function tunnelRelation(model: Model, device: string, iface: string): Relation | undefined {
  return model.relations
    .filter((r) => (r.category === 'tunnel' || r.category === 'overlay') && r.endpoints.some((e) => e.device === device && e.iface === iface))
    .sort((a, b) => cmpStr(a.id, b.id))[0];
}

/**
 * The encapsulation stack of a tunnel relation: itself, then the tunnel relations it is carried over (first by id at each
 * level). A tunnel that other devices end (`isForeignTunnel`) is on the way, not a layer these devices put on.
 */
export function encapStack(model: Model, r: Relation): EncapLayer[] {
  const out: EncapLayer[] = [];
  let cur: Relation | undefined = r;
  const seen = new Set<string>();
  while (cur && !seen.has(cur.id)) {
    seen.add(cur.id);
    out.push({ label: lookupProtocol(model.protocols, cur.protocol, cur.category).label, relation: cur.id });
    const at: Relation = cur;
    cur = cur.over
      .map((o) => model.index.relations.get(o))
      .filter((x): x is Relation => !!x && (x.category === 'tunnel' || x.category === 'overlay') && !isForeignTunnel(at, x))
      .sort((a, b) => cmpStr(a.id, b.id))[0];
  }
  return out;
}

/**
 * The outer ends of one layer of a tunnel stack at a device, as the model writes them: the layer's relation bound to an
 * interface at this device and at its peer (not a tunnel interface), their first addresses of a family both have — the
 * one of `want` first, else IPv4 —, and the VRF of this device's interface. A layer carried over another (GRE over an
 * IPsec relation between other addresses) has its own header between those; null when the relation names no such
 * interfaces with an address: that layer rides the tunnel's own ends. Static addresses only (a lease is not known here).
 */
export function layerEnds(model: Model, device: string, relation: string, want?: 4 | 6): { iface: string; vrf: string; src: string; dst: string; family: 4 | 6 } | null {
  const r = model.index.relations.get(relation);
  if (!r) return null;
  const mine = r.endpoints.find((e) => e.device === device);
  const peer = r.endpoints.find((e) => e.device !== device);
  if (!mine || !peer || mine.iface === undefined || peer.iface === undefined) return null;
  const a = model.index.interfaces.get(ifaceKey(device, mine.iface));
  const b = model.index.interfaces.get(ifaceKey(peer.device, peer.iface));
  if (!a || !b || a.type === 'tunnel' || b.type === 'tunnel') return null;
  const addrs = (i: Interface): IpAddr[] => i.addresses.map((x) => parseAddress(x.split('/')[0])).filter((x): x is IpAddr => !!x);
  for (const v of want === 6 ? [6, 4] : [4, 6]) {
    const x = addrs(a).find((p) => p.version === v);
    const y = addrs(b).find((p) => p.version === v);
    if (x && y) return { iface: a.id, vrf: a.vrf || '', src: formatAddr(x), dst: formatAddr(y), family: v as 4 | 6 };
  }
  return null;
}

/** UDP-carried tunnels and overlays whose data goes in UDP to the protocol's own port (their control and data share it). */
const UDP_DATA = ['wireguard', 'openvpn', 'l2tp', 'gtp', 'vxlan', 'geneve'];

/**
 * The outer header of a tunnel or overlay protocol's data (not its control's, where they differ), as the simulation sends it
 * and a policy on the way decides it: UDP to the protocol's port (WireGuard, OpenVPN, L2TP, GTP-U, VXLAN, Geneve), an IP
 * protocol without ports (GRE and DMVPN's mGRE 47, IP-in-IP 4, IPsec's ESP 50 — behind a NAT in UDP 4500, sentFlow); null where the model
 * does not say (MPLS, TLS over TCP, SD-WAN …).
 */
export function tunnelOuter(model: Model, protocol: string): { proto: 'udp'; port: number } | { proto: 'other'; num: number } | null {
  const id = protocolBase(model.protocols, protocol);
  if (id === 'ipsec') return { proto: 'other', num: 50 };
  if (id === 'gre' || id === 'dmvpn') return { proto: 'other', num: 47 };
  if (id === 'ipip') return { proto: 'other', num: 4 };
  if (UDP_DATA.indexOf(id) < 0) return null;
  const t = relationTransport(model, protocol);
  return t && t.proto === 'udp' && t.ports.length ? { proto: 'udp', port: t.ports[0] } : null;
}

/** The cables, networks and relations a relation is carried over, down to the cables. */
export function declaredUnderlay(model: Model, r: Relation): { links: string[]; networks: string[]; relations: string[] } {
  const links: string[] = [];
  const networks: string[] = [];
  const relations: string[] = [];
  const visit = (x: Relation): void => {
    for (const o of x.over) {
      if (model.index.links.has(o)) {
        if (links.indexOf(o) < 0) links.push(o);
      } else if (model.index.networks.has(o)) {
        if (networks.indexOf(o) < 0) networks.push(o);
      } else {
        const c = model.index.relations.get(o);
        if (c && relations.indexOf(o) < 0) {
          relations.push(o);
          visit(c);
        }
      }
    }
  };
  visit(r);
  return { links: links.sort(cmpStr), networks: networks.sort(cmpStr), relations: relations.sort(cmpStr) };
}

/**
 * A packet leaving through a tunnel interface: its encapsulation, and the
 * way of the outer packet (traced from the tunnel's source to its
 * destination; else the relation's `over:` chain).
 */
function tunnelStep(w: Walk, device: string, t: Interface, farDevice: string): TunnelStep[] {
  const steps = tunnelSteps(w, device, t, farDevice);
  const unsure = tunnelEndUnknown(w.model, device, t, farDevice, w.ctx) || (steps.some((x) => !x.stop) ? rivalOf(w, device, t, farDevice) : undefined);
  return unsure ? steps.map((x) => (x.stop ? x : { ...x, unsure })) : steps;
}

/**
 * An end of a tunnel whose source interface has no address in the state traced (DHCP gives it at runtime, or none is
 * written): it has nothing to send its outer packets from, so whether the tunnel is up is not known.
 */
function tunnelEndUnknown(model: Model, device: string, t: Interface, farDevice: string, ctx: RoutingCtx): { iface: string; text: string } | undefined {
  const rel = tunnelRelation(model, device, t.id);
  const ends = [{ device, iface: t.id }].concat(rel ? rel.endpoints.filter((e) => e.device === farDevice && e.iface !== undefined).map((e) => ({ device: e.device, iface: e.iface as string })) : []);
  for (const e of ends) {
    const i = model.index.interfaces.get(ifaceKey(e.device, e.iface));
    if (!i || i.type !== 'tunnel' || !i.source || i.source.iface === undefined || i.source.address !== undefined) continue;
    const src = i.source.iface;
    const si = model.index.interfaces.get(ifaceKey(e.device, src));
    if (!si || connectedIn(model, e.device, ctx).some((c) => c.iface === src)) continue;
    return { iface: ifaceKey(e.device, src), text: `the tunnel ${e.device}:${e.iface} sends from ${src}, which ${si.dhcp || autoIpv6(si.ipv6) ? 'takes its address at runtime' : 'has no address in the model'}: whether the tunnel comes up is not known` };
  }
  return undefined;
}

/** A tunnel interface that sends to a peer: its outer packets' destination and transport, whatever carries them. */
interface TunnelSender {
  device: string;
  t: Interface;
  layers: EncapLayer[];
  dest: IpAddr;
}

const SENDERS = new WeakMap<Model, Map<string, TunnelSender[]>>();
/** Every tunnel interface of the model, by the address its outer packets go to (once per model). */
function tunnelSenders(model: Model): Map<string, TunnelSender[]> {
  let m = SENDERS.get(model);
  if (m) return m;
  SENDERS.set(model, (m = new Map()));
  for (const d of model.devices) {
    for (const t of deviceInterfaces(d)) {
      if (t.type !== 'tunnel') continue;
      const rel = tunnelRelation(model, d.id, t.id);
      const layers = rel ? encapStack(model, rel) : [{ label: `tunnel ${t.id}` }];
      const ends = outerEnds(model, d.id, t, layers);
      if (!ends) continue;
      const k = formatAddr(ends.dest);
      m.set(k, (m.get(k) || []).concat({ device: d.id, t, layers, dest: ends.dest }));
    }
  }
  return m;
}

/** Where the far end sees a tunnel's outer packets come from, and the NAT nearest to it that gave them that address (none: their own). */
interface SeenFrom {
  address: IpAddr;
  nat?: string;
}

const SEEN = new WeakMap<Model, WeakMap<RoutingCtx, Map<string, SeenFrom | null>>>();
/** The address the packets of a tunnel interface arrive from at another device, in the state traced; null: they don't arrive, or it does not come up. */
function seenFrom(w: Walk, s: TunnelSender, far: string): SeenFrom | null {
  const { model, ctx } = w;
  let byCtx = SEEN.get(model);
  if (!byCtx) SEEN.set(model, (byCtx = new WeakMap()));
  let known = byCtx.get(ctx);
  if (!known) byCtx.set(ctx, (known = new Map()));
  const key = [s.device, s.t.id, far, w.dest.version].join('\n');
  const was = known.get(key);
  if (was !== undefined) return was;
  known.set(key, null); // (a tunnel that runs through itself is no way)
  const res = ((): SeenFrom | null => {
    if (!isUp(model, ctx, s.device, s.t.id) || (ctx.relUp && s.layers.some((l) => l.relation && !(ctx.relUp as (id: string) => boolean)(l.relation)))) return null;
    const ends = outerEnds(model, s.device, s.t, s.layers);
    if (!ends || openingOf(w, s.device, s.t, far, s.layers).stop) return null;
    const o = outerWalk(w, s.device, s.t, far, s.layers, ends, sentFlow(w, s.device, far, s.t, s.layers));
    const p = walk(o, { device: s.device, vrf: ends.vrf }, [], new Set()).find((x) => x.end.kind === 'reached' && x.end.device === far);
    const nat = p && translationsOn(p)[0];
    const address = nat ? parseAddress(nat.address) : o.src;
    return p && address ? { address, ...(nat ? { nat: nat.device } : {}) } : null;
  })();
  known.set(key, res);
  return res;
}

/**
 * Another peer that gets in a tunnel's way: the far end sees both from the one address it sends to, and nothing in the
 * packets tells the two apart.
 * - A protocol without ports (GRE, IP-in-IP) behind one NAT address: the NAT has one translation for that protocol and
 *   far end, which leads to the peer that sent last. (ESP goes in UDP there: its ports tell the peers apart.)
 * - One that answers where its peer was heard from (WireGuard, OpenVPN, L2TP, IPsec behind a NAT): an end keeps one such address per relation and
 *   destination, so two peers that share it, behind a NAT or not, take each other's answers.
 * The simulation does both (engine.ts natTable, peerAt); which peer sent last is not decided statically.
 */
function rivalOf(w: Walk, device: string, t: Interface, farDevice: string): TunnelStep['unsure'] {
  const { model } = w;
  if (w.depth >= MAX_DEPTH) return undefined;
  const rel = tunnelRelation(model, device, t.id);
  const far = tunnelFar(w, device, t);
  const back = rel ? tunnelAt(model, rel, farDevice) : far && far.device === farDevice ? model.index.interfaces.get(ifaceKey(farDevice, far.iface)) : undefined;
  if (!back || back.type !== 'tunnel') return undefined;
  const layers = rel ? encapStack(model, rel) : [{ label: `tunnel ${t.id}` }];
  const natt = !!openingOf(w, device, t, farDevice, layers).natt;
  // (the outermost layer's relation: GRE inside it goes where that one goes)
  const outer = rel && model.index.relations.get(layers[layers.length - 1].relation as string);
  const own = outer && (natt || followsPeer(protocolBase(model.protocols, outer.protocol))) ? outer : undefined;
  for (const [peer, pt, end, et] of [[device, t, farDevice, back], [farDevice, back, device, t]] as Array<[string, Interface, string, Interface]>) {
    const mine = outerEnds(model, peer, pt, layers);
    const to = outerEnds(model, end, et, layers);
    if (!mine || !to) continue;
    const others = (tunnelSenders(model).get(formatAddr(mine.dest)) || []).filter((s) => s.device !== peer && s.device !== end);
    if (!others.length) continue;
    const text = own ? sharedPeer(w, own, peer, pt, end, et, others) : sharedNat(w, peer, pt, end, to.dest, layers, others);
    if (text) return text;
  }
  return undefined;
}

/** Another peer behind the NAT address an end sends a tunnel's packets to, with the same protocol without ports. */
function sharedNat(w: Walk, peer: string, pt: Interface, end: string, to: IpAddr, layers: EncapLayer[], others: TunnelSender[]): TunnelStep['unsure'] {
  const { model } = w;
  const flow = sentFlow(w, peer, end, pt, layers);
  // (a device takes the packets of its own tunnel itself, before it translates anything back)
  if (!('num' in flow) || !anyNat(model) || connectedIn(model, peer, w.ctx).some((c) => compareAddr(c.addr, to) === 0)) return undefined;
  for (const s of others) {
    const f = sentFlow(w, s.device, end, s.t, s.layers);
    if (!('num' in f) || f.num !== flow.num) continue;
    const seen = seenFrom(w, s, end);
    if (!seen || compareAddr(seen.address, to) !== 0) continue;
    const at = seen.nat || s.device;
    return {
      iface: ifaceKey(peer, pt.id),
      text: `${end} reaches both ${peer} and ${s.device} at ${formatAddr(to)}, and ${flowText(flow)} has no ports by which ${at} could tell their tunnels apart: it hands what ${end} sends to one of them, so whether the tunnel of ${peer} works is not known`,
      fix: `Give ${peer} and ${s.device} an outside address each at ${at}, or let their tunnels go to different addresses of ${end}`,
    };
  }
  return undefined;
}

/** Another peer of the relation whose packets an end takes in on the same tunnel destination, so that it answers the one heard last. */
function sharedPeer(w: Walk, rel: Relation, peer: string, pt: Interface, end: string, et: Interface, others: TunnelSender[]): TunnelStep['unsure'] {
  const { model } = w;
  const d = model.index.devices.get(end);
  const carriedBy = (layers: EncapLayer[]): boolean => layers[layers.length - 1].relation === rel.id;
  const theirs = others.filter((s) => carriedBy(s.layers));
  if (!d || !theirs.length) return undefined;
  // (as the simulation takes them out: the end's tunnel of the relation to the address they come from, else its first one)
  const stackAt = (i: Interface): EncapLayer[] => ((r) => (r ? encapStack(model, r) : []))(tunnelRelation(model, i.device, i.id));
  const tunnels = deviceInterfaces(d).filter((i) => i.type === 'tunnel' && ((l) => l.length > 0 && carriedBy(l))(stackAt(i)));
  const destOf = (i: Interface | undefined): IpAddr | undefined => (i ? (outerEnds(model, i.device, i, stackAt(i)) || { dest: undefined }).dest : undefined);
  const slot = (seen: SeenFrom): IpAddr | undefined => destOf(tunnels.find((i) => ((x) => !!x && compareAddr(x, seen.address) === 0)(destOf(i))) || tunnels[0]);
  const self = (tunnelSenders(model).get(formatAddr(destOf(pt) as IpAddr)) || []).find((s) => s.device === peer && s.t.id === pt.id);
  const seen = self && seenFrom(w, self, end);
  const mine = seen ? slot(seen) : destOf(et);
  if (!mine) return undefined;
  for (const s of theirs) {
    const x = seenFrom(w, s, end);
    const its = x && slot(x);
    if (!its || compareAddr(its, mine) !== 0) continue;
    return {
      iface: ifaceKey(end, et.id),
      text: `${end} has one tunnel destination (${formatAddr(mine)}) for both ${peer} and ${s.device} in ${rel.id}, and sends to the one it heard from last, so whether the tunnel of ${peer} works is not known`,
      fix: `Give ${peer} and ${s.device} a tunnel relation each, with a tunnel interface of its own at ${end}`,
    };
  }
  return undefined;
}

function tunnelSteps(w: Walk, device: string, t: Interface, farDevice: string): TunnelStep[] {
  const { model } = w;
  const rel = tunnelRelation(model, device, t.id);
  let layers: EncapLayer[] = rel ? encapStack(model, rel) : [{ label: `tunnel ${t.id}` }];
  const res: TunnelStep = { layers, links: [], devices: [], networks: [], relations: [] };
  if (w.ctx.relUp && rel) {
    const down = layers.find((l) => l.relation && !(w.ctx.relUp as (id: string) => boolean)(l.relation));
    if (down) {
      res.stop = { reason: 'down', detail: `the tunnel ${down.relation} is down` };
      return [res];
    }
  }
  const outer = w.depth < MAX_DEPTH ? outerEnds(model, device, t, layers) : null;
  if (outer) {
    const flow = outerFlow(model, device, farDevice, t, layers, w.dest.version);
    const opening = openingOf(w, device, t, farDevice, layers);
    if (opening.stop) {
      res.stop = opening.stop;
      if (opening.path) res.underlay = opening.path;
      return [res];
    }
    // whose session the packet belongs to at a stateful policy: the one the tunnel's opening end opened with its own
    // packets, where they renew it before it times out; where nothing but the traffic opens one (IP-in-IP, plain ESP), an
    // answer belongs to its request's; and where each end sends from a port of its own (VXLAN), to none
    const asked = w.answer ? w.answer.tunnels : w.outerAnswer ? w.outerAnswer.tunnels : null;
    const answers = asked ? sessionOf(asked, farDevice, device) : undefined;
    const kept = opening.session && { ...opening.session, passed: opening.session.passed.filter((d) => sessionKept(model, d, opening.every)).concat(answers ? answers.passed : []) };
    const session = 'ports' in flow && flow.ports === 'to' ? addressOnly(answers) : opening.by === undefined ? answers : opening.by === device ? undefined : kept || answers;
    const to = opening.heard && opening.by !== device && opening.heard.version === outer.dest.version ? opening.heard : outer.dest;
    // (IPsec through a NAT: ESP goes in the session IKE opened on UDP 4500, to where the end that answers heard the other)
    const natt = opening.natt;
    if (natt) layers = res.layers = layers.map((l, k) => (k === layers.length - 1 ? { ...l, label: `${l.label} in UDP ${NATT_PORT}`, natt: true } : l));
    const dest = natt ? nattDest(natt, device, outer.dest) : to;
    const nattSession = natt && natt.by !== device ? { ...natt.session, passed: natt.session.passed.filter((d) => sessionKept(model, d, NATT_KEEPALIVE)).concat(answers ? answers.passed : []) } : undefined;
    const inner = outerWalk(w, device, t, farDevice, layers, { ...outer, dest }, natt ? NATT_FLOW : flow, natt ? nattSession : session);
    inner.carried = carriedWalks(w, device, t, farDevice, layers, session, !!natt);
    const paths = walk(inner, { device, vrf: outer.vrf }, [], new Set());
    // (more equal-cost underlay paths than evaluated: their outcome is not known — said as the trace's own)
    if (inner.truncated) w.truncated = true;
    // every alternative of the outer packet that reaches the far end, or that stops on the way: one step each (a stopped
    // one carries nothing: never "not in the model" instead). Only the device that sends it can put it on the underlay its
    // relation is written to run over, where its own routing has no way (the simulation alike)
    const declared = !!rel && declaredUnderlay(model, rel).links.length > 0;
    const variants: TunnelStep[] = [];
    for (const p of paths) {
      const v: TunnelStep = { layers, links: [], devices: [], networks: [], relations: [], underlay: p };
      if (p.end.kind === 'stopped' && (p.end.reason === 'denied' || p.end.reason === 'tunnel-nat' || !declared || p.hops.length > 1)) {
        v.stop = { reason: p.end.reason, detail: `the tunnel's outer packet (${inner.srcText || '?'} → ${formatAddr(dest)}) ${p.end.reason === 'denied' ? 'is denied' : `does not get from ${device} to ${farDevice}`}: ${p.end.detail}` };
        variants.push(v);
      } else if (p.end.kind === 'reached' && p.end.device === farDevice) {
        for (const h of p.hops) {
          for (const l of h.links) if (v.links.indexOf(l) < 0) v.links.push(l);
          for (const d of h.l2.concat(h.device === device ? [] : [h.device])) if (d !== farDevice && v.devices.indexOf(d) < 0) v.devices.push(d);
          for (const n of h.networks) if (v.networks.indexOf(n) < 0) v.networks.push(n);
          for (const r of h.relations) if (v.relations.indexOf(r) < 0) v.relations.push(r);
        }
        v.undecided = undecidedOn([p], opening.undecided);
        variants.push(v);
      }
    }
    // (the exchange can take a way that refuses it: then nothing crosses the tunnel, whichever way the outer packet has)
    if (opening.partly && variants.length && variants.every((v) => !v.stop)) variants.push(opening.partly);
    if (variants.length) return variants;
  }
  // else what the relation is written to run over
  if (rel) {
    const u = declaredUnderlay(model, rel);
    if (u.links.length || u.networks.length) {
      res.links = u.links;
      res.networks = u.networks;
      res.relations = u.relations;
      for (const id of u.links) {
        const l = model.index.links.get(id) as Link;
        for (const d of [l.a.device, l.b.device]) if (d !== device && d !== farDevice && res.devices.indexOf(d) < 0) res.devices.push(d);
      }
      res.devices.sort(cmpStr);
      const downLink = w.ctx.linkUp ? u.links.find((id) => !(w.ctx.linkUp as (x: string) => boolean)(id)) : undefined;
      if (downLink) res.stop = { reason: 'down', detail: `the cable ${downLink} under ${rel.id} is down` };
      else res.note = `the outer packet is not routed in the model; the underlay is the over: chain of ${rel.id}`;
      return [res];
    }
  }
  res.note = `the underlay of ${t.id} is not in the model`;
  return [res];
}

type OuterEnds = { vrf: string; dest: IpAddr; src?: IpAddr };
/** What a policy decides an outer packet by: a UDP port, or the number of an IP protocol without ports. */
type OuterFlow = { svc: TraceService; ports: OuterPorts } | { num: number };

/**
 * The ports of a tunnel's UDP packets, as the simulation sends them (SimProfile.ports): 'same' — from and to the protocol's
 * port (IKE, WireGuard, L2TP, GTP-U); 'to' — each end from a port of its own to it (VXLAN, Geneve), so a packet of one end
 * is no answer to the other's; else the end that opens it is the client, the other its server (OpenVPN).
 */
type OuterPorts = 'same' | 'to' | 'client' | 'server';

/** What opening a tunnel met on the way (openingOf). */
interface Opening {
  /** the end that opens the session of the tunnel's own packets (none: the traffic itself does) */
  by?: string;
  /** that session: the devices its first packet passed, and the tunnels it took */
  session?: Walk['outerAnswer'];
  /** where the other end sends all the tunnel's packets from then on: the address it heard the opening one from (undefined: to its configured destination) */
  heard?: IpAddr;
  /** how often its packets renew it (ms) */
  every?: number;
  /** IPsec whose IKE found a NAT on the way (nat-traversal.ts): what goes in UDP 4500 from then on */
  natt?: Natt;
  /** what the policies on the way of the exchange could not decide */
  undecided?: TunnelStep['undecided'];
  /** a policy refuses it on some of its equal-cost ways: whether the tunnel comes up depends on the one it takes */
  partly?: TunnelStep;
  /** a policy refuses the exchange, so the tunnel does not come up */
  stop?: TunnelStep['stop'];
  path?: Path;
}

/** The UDP 4500 session of an IPsec tunnel through a NAT: the end that opened it, the session, and where the other end heard it from. */
interface Natt {
  by: string;
  session: NonNullable<Walk['outerAnswer']>;
  heard?: IpAddr;
}

/** Where an end of it sends: the one that opened it to its configured destination, the other to where it heard that one. */
function nattDest(n: Natt, from: string, configured: IpAddr): IpAddr {
  return from !== n.by && n.heard && n.heard.version === configured.version ? n.heard : configured;
}

/**
 * The ends of a tunnel's outer packet, by its outermost layer's header: a layer carried over a relation between other
 * addresses (GRE over IPsec between the WAN addresses) is routed by that relation's own ends (layerEnds), as the simulation
 * sends it.
 */
function outerEnds(model: Model, device: string, t: Interface, layers: EncapLayer[]): OuterEnds | null {
  const own = outerAddresses(model, device, t);
  const top = layers[layers.length - 1];
  const e = own && layers.length > 1 && top.relation ? layerEnds(model, device, top.relation, own.dest.version) : null;
  return e ? { dest: parseAddress(e.dst) as IpAddr, src: parseAddress(e.src) as IpAddr, vrf: e.vrf } : own;
}

/**
 * The outer packet's own transport, as the simulation sends it: the outermost layer's — UDP to its port for WireGuard,
 * VXLAN …, an IP protocol's number otherwise (GRE where the model does not say). IP-in-IP is 4, with an IPv6 packet inside 41.
 */
function outerFlow(model: Model, device: string, farDevice: string, t: Interface, layers: EncapLayer[], inside: 4 | 6): OuterFlow {
  const top = layers[layers.length - 1];
  const rel = top.relation ? model.index.relations.get(top.relation) : undefined;
  const o = rel ? tunnelOuter(model, rel.protocol) : null;
  if (!o) return { num: 47 };
  if (o.proto === 'udp') {
    const devs = relationDevices(rel as Relation);
    const ports: OuterPorts = relationProfile(model, rel as Relation).ports || (devs.indexOf(device) <= devs.indexOf(farDevice) ? 'client' : 'server');
    return { svc: { proto: 'udp', port: o.port }, ports };
  }
  // (what it carries: the traffic, or the header of the layer below it)
  const below = layers.length > 1 ? outerEnds(model, device, t, layers.slice(0, -1)) : null;
  return { num: o.num === 4 && (below ? below.dest.version : inside) === 6 ? 41 : o.num };
}

/** The transport the outer packets of a tunnel really have: its header's (outerFlow), or UDP 4500 where IKE found a NAT. */
function sentFlow(w: Walk, device: string, farDevice: string, t: Interface, layers: EncapLayer[]): OuterFlow {
  return openingOf(w, device, t, farDevice, layers).natt ? NATT_FLOW : outerFlow(w.model, device, farDevice, t, layers, w.dest.version);
}

/** Does a device still hold the session of a tunnel's own packets when the next of them comes (`every`, ms)? */
function sessionKept(model: Model, device: string, every: number | undefined): boolean {
  const d = model.index.devices.get(device);
  return every === undefined || !d || policyKind(model, d) !== 'explicit' || every < udpSessionTimeout(d);
}

/** The session the outer packets from one end to the other opened: every way they took, and the translations of the first. */
function sessionOf(tunnels: AnswerTo['tunnels'], from: string, to: string): NonNullable<Walk['outerAnswer']> {
  const mine = tunnels.filter((x) => x.from === from && x.to === to);
  return { tunnels, passed: mine.reduce((l: string[], x) => l.concat(x.passed), []), nat: mine.length ? mine[0].nat : [], forwards: mine.length ? mine[0].forwards : [] };
}

/** What an answer from a port of its own (VXLAN) still has of its request's session: the forwards of a whole address, which ask for no port. */
function addressOnly(s: Walk['outerAnswer']): Walk['outerAnswer'] {
  const forwards = s ? s.forwards.filter((f) => f.whole) : [];
  return s && forwards.length ? { tunnels: s.tunnels, passed: [], nat: [], forwards } : undefined;
}

/** The walk of an outer packet of a tunnel; `session`: it belongs to the one another packet opened. */
function outerWalk(w: Walk, device: string, t: Interface, farDevice: string, layers: EncapLayer[], outer: OuterEnds, flow: OuterFlow, session?: Walk['outerAnswer']): Walk {
  const { model } = w;
  if (!w.openings) w.openings = new Map();
  const inside = w.inside.concat(device + ':' + t.id);
  const inner: Walk = {
    model,
    ctx: withoutTunnels(w.ctx, inside),
    dest: outer.dest,
    destText: formatAddr(outer.dest),
    destInModel: true,
    encap: w.encap.concat(layers),
    depth: w.depth + 1,
    inside,
    truncated: false,
    srcDev: device,
    destDev: farDevice,
    outer: true,
    openings: w.openings,
  };
  // (its own source: the tunnel's source address — its interface's, or the address written — a policy on the way decides it by it)
  const src = outer.src || (t.source && t.source.iface !== undefined ? (pickAddress(model, device, t.source.iface, [outer.dest.version], undefined, w.ctx) || { addr: undefined }).addr : undefined);
  if (src) {
    inner.src = src;
    inner.srcText = formatAddr(src);
  }
  if ('svc' in flow) {
    inner.svc = flow.svc;
    inner.outerPorts = flow.ports;
  }
  else inner.outerNum = flow.num;
  if (session) inner.outerAnswer = session;
  return inner;
}

/** The walks of a tunnel's layers below the outermost one: never walked, only decided by the rows of the device at each end. */
function carriedWalks(w: Walk, device: string, t: Interface, farDevice: string, layers: EncapLayer[], session?: Walk['outerAnswer'], natt = false): Walk[] | undefined {
  if (layers.length < 2 || !anyFilter(w.model)) return undefined;
  const out: Walk[] = [];
  const top = natt ? outerEnds(w.model, device, t, layers) : null;
  for (let k = 1; k < layers.length; k++) {
    const part = layers.slice(0, k);
    const ends = outerEnds(w.model, device, t, part);
    if (!ends) continue;
    const flow = outerFlow(w.model, device, farDevice, t, part, w.dest.version);
    const c = outerWalk(w, device, t, farDevice, part, ends, flow, 'ports' in flow && flow.ports === 'to' ? addressOnly(session) : session);
    if (top && compareAddr(top.dest, ends.dest) === 0 && (!top.src || !c.src || compareAddr(top.src, c.src) === 0)) c.sameEnds = true;
    out.push(c);
  }
  return out;
}

const FILTERS = new WeakMap<Model, boolean>();
const NATS = new WeakMap<Model, boolean>();
/** Does any device of the model translate addresses (once per model)? */
function anyNat(model: Model): boolean {
  let v = NATS.get(model);
  if (v === undefined) NATS.set(model, (v = model.devices.some((d) => !!natOf(model, d.id))));
  return v;
}

/** Can anything in the model deny a tunnel's own packets (once per model)? */
function anyFilter(model: Model): boolean {
  let v = FILTERS.get(model);
  if (v === undefined) FILTERS.set(model, (v = model.devices.some((d) => !!d.policy || capabilities(d).securityGateway || inspectionList(model, d.id).length > 0)));
  return v;
}

/** IKE, which brings an IPsec tunnel up before any ESP crosses it. */
const IKE_FLOW: OuterFlow = { svc: { proto: 'udp', port: IKE_PORT }, ports: 'same' };
/** What follows once IKE found a NAT on the way: the rest of IKE, and ESP. */
const NATT_FLOW: OuterFlow = { svc: { proto: 'udp', port: NATT_PORT }, ports: 'same' };

/** Does a NAT change the ends of a packet on this way (a translation to an address known only at runtime too)? */
function nattedOn(p: Path, src: string, dst: string): boolean {
  const nat = translationsOn(p)[0];
  const fwd = forwardsOf(p).slice(-1)[0];
  return p.hops.some((h) => h.nat === 'snat' && h.natTo === undefined) || !!natFound({ src, dst }, { src: nat ? nat.address : src, dst: fwd ? fwd.to : dst });
}

/**
 * How a tunnel comes up between two of its ends: what a policy on the way makes of the exchange the simulation needs before
 * anything crosses the tunnel — IKE for IPsec, the keepalive or handshake of GRE, WireGuard … — sent by the first of the two
 * ends in the relation, for IKE by the one that starts it (tunnel-opener.ts, as sim/protocols.ts pairs them), and answered by the other. The first packet opens the session at a
 * stateful policy, so the rows must permit that direction, whichever way the traffic traced goes. Only a denial stops the
 * tunnel here: what else can fail is said by the traffic's own outer packet.
 */
function openingOf(w: Walk, device: string, t: Interface, farDevice: string, layers: EncapLayer[]): Opening {
  const { model } = w;
  const outermost = layers[layers.length - 1];
  const ike = outermost && outermost.relation ? model.index.relations.get(outermost.relation) : undefined;
  if (ike && relationProfile(model, ike).behaviour === 'ike' && ikeOpener(model, ike, device, farDevice) === null) {
    return { stop: { reason: 'down', detail: `the tunnel ${ike.id} does not come up: ${device} and ${farDevice} both wait for the other to start the connection (initiate: respond)` } };
  }
  const rels = layers.map((l) => (l.relation ? model.index.relations.get(l.relation) : undefined));
  for (const r of rels) {
    const no = r && tunnelRefusal(model, r, device, farDevice);
    if (r && no) return { stop: { reason: 'down', detail: `the tunnel ${r.id} does not come up: ${no.text}` } };
  }
  // (the innermost layer with a session of its own: its first packet, in what carries it, is the first the policies see)
  const own = rels.find((r) => !!r && relationProfile(model, r).behaviour === 'session');
  // what a layer inside needs, whatever its outermost packets met: the way of this direction, and of both where it has a session
  const stray = (natt: boolean): string | null => {
    if (layers.length < 2) return null;
    const back = own && own !== rels[rels.length - 1] ? tunnelAt(model, rels[0] as Relation, farDevice) : undefined;
    return strayLayer(w, device, t, farDevice, layers, natt) || (own && back ? strayLayer(w, farDevice, back, device, layers, natt, own.id) : null);
  };
  if (!anyFilter(model) && !anyNat(model)) {
    const no = stray(false);
    return no ? { stop: { reason: 'down', detail: no } } : {};
  }
  const key = [device, t.id, farDevice].concat(w.inside, layers.map((l) => l.relation || '')).join('\n');
  const known = w.openings && w.openings.get(key);
  if (known) return known;
  const res: Opening = {};
  // (`within`: the UDP 4500 session of the IPsec that carries it; `floated`: IKE goes on there)
  type Exchanged = { session: NonNullable<Walk['outerAnswer']>; heard?: IpAddr; by: string; nat: boolean };
  const exchange = (r: Relation, flow: (from: string, ti: Interface) => OuterFlow, own: boolean, within?: Natt, floated = false): Exchanged | null => {
    const devs = relationDevices(r);
    const first = (own ? null : ikeOpener(model, r, device, farDevice)) || (devs.indexOf(device) <= devs.indexOf(farDevice) ? device : farDevice);
    const second = first === device ? farDevice : device;
    res.by = first;
    let session: Walk['outerAnswer'];
    let heard: IpAddr | undefined;
    let seen: IpAddr | undefined;
    let nat = false;
    const goesOn = floated ? `a NAT is on the way, so IKE goes on in UDP ${NATT_PORT}, and ` : '';
    for (const from of [first, second]) {
      const to = from === first ? second : first;
      const ti = from === device ? t : tunnelAt(model, rels[0] as Relation, from);
      const ends = ti && outerEnds(model, from, ti, layers);
      if (!ti || !ends) return null;
      const f = flow(from, ti);
      // (IKE, WireGuard, OpenVPN and L2TP answer the address the first packet came from, the others the tunnel's destination)
      // (one that goes to another address than the first packet came from belongs to no session a policy on the way knows)
      const other = !within && !!seen && !heard && compareAddr(seen, ends.dest) !== 0;
      const dest = within ? nattDest(within, from, ends.dest) : heard && heard.version === ends.dest.version ? heard : ends.dest;
      const elsewhere = compareAddr(dest, ends.dest) !== 0;
      const outerSession = within ? (from === within.by ? undefined : within.session) : other && session ? { ...session, passed: [] } : session;
      const o = outerWalk(w, from, ti, to, layers, { ...ends, dest }, f, outerSession);
      if (own) o.carried = carriedWalks(w, from, ti, to, layers, session, !!within);
      const paths = walk(o, { device: from, vrf: ends.vrf }, [], new Set());
      const there = paths.filter((p) => p.end.kind === 'reached' && p.end.device === to);
      const denied = paths.find((p) => p.end.kind === 'stopped' && p.end.reason === 'denied');
      // (the first packet of a tunnel's own session is the traffic's outer packet, when it goes that way: that one says it)
      if (!there.length && denied && denied.end.kind === 'stopped' && !(own && from === first && first === device)) {
        res.stop = { reason: 'denied', detail: `the tunnel ${r.id} does not come up: ${first} opens it, and ${goesOn}${from === first ? (floated ? 'its packet there' : 'its first packet') : `the answer of ${from}`} (${flowText(f)}, ${o.srcText || '?'} → ${o.destText}) is denied: ${denied.end.detail}` };
        res.path = denied;
      }
      // (a NAT on the way that has no translation for it: the end behind it would have to open the tunnel)
      const lost = paths.find((p) => p.end.kind === 'stopped' && (elsewhere || floated || p.end.reason === 'tunnel-nat'));
      if (!there.length && !denied && lost && lost.end.kind === 'stopped' && !(own && from === first && first === device)) {
        res.stop = { reason: lost.end.reason, detail: `the tunnel ${r.id} does not come up: ${first} opens it, and ${goesOn}${from === first ? (floated ? 'its packet there' : 'its first packet') : `the answer of ${from}`} (${flowText(f)}, ${o.srcText || '?'} → ${o.destText}) does not get to ${to}: ${lost.end.detail}` };
        res.path = lost;
      }
      if (!there.length) return null;
      if (denied && denied.end.kind === 'stopped' && !res.partly && !(own && from === first && first === device)) {
        const detail = `the tunnel ${r.id} comes up only by some of its equal-cost ways: ${from === first ? 'the first packet' : 'the answer'} of ${from} (${flowText(f)}, ${o.srcText || '?'} → ${o.destText}) is denied on another: ${denied.end.detail}`;
        res.partly = { layers, links: [], devices: [], networks: [], relations: [], underlay: denied, stop: { reason: 'denied', detail }, opening: true };
      }
      res.undecided = undecidedOn(there, res.undecided);
      nat = nat || nattedOn(there[0], o.srcText || '', formatAddr(dest));
      if (from === first) {
        const moved = translationsOn(there[0])[0];
        const roams = followsPeer(protocolBase(model.protocols, r.protocol));
        seen = (moved && parseAddress(moved.address)) || o.src;
        if (!own || roams) heard = seen;
        // (those send all their packets where the peer was last heard from)
        if (own && roams && layers.length === 1) res.heard = heard;
      }
      if (from === first) session = { tunnels: tunnelsOn(there), passed: Array.from(new Set(there.reduce((l: string[], p) => l.concat(devicesOn(p.hops)), []))), nat: translationsOn(there[0]), forwards: forwardsOf(there[0]) };
    }
    return session ? { session, by: first, nat, ...(heard ? { heard } : {}) } : null;
  };
  const top = rels[rels.length - 1];
  if (top && relationProfile(model, top).behaviour === 'ike') {
    const init = exchange(top, () => IKE_FLOW, false);
    // (a NAT between the two: IKE goes on in UDP 4500, with ESP — another session at every device on the way)
    if (init && init.nat && !res.stop) {
      const natt = exchange(top, () => NATT_FLOW, false, undefined, true);
      if (natt) res.natt = natt;
    }
    res.by = undefined;
  }
  if (own && !res.stop) {
    const natt = res.natt;
    const opened = exchange(own, (from, ti) => (natt ? NATT_FLOW : outerFlow(model, from, from === device ? farDevice : device, ti, layers, w.dest.version)), true, natt);
    if (opened) {
      res.session = opened.session;
      const hello = relationProfile(model, own).timers.find((x) => x.key === 'hello');
      if (hello) res.every = hello.seconds * 1000;
    }
  }
  const no = res.stop ? null : stray(!!res.natt);
  if (no) res.stop = { reason: 'down', detail: no };
  if (!w.openings) w.openings = new Map();
  w.openings.set(key, res);
  return res;
}

/**
 * A layer inside a tunnel that `from` sends to an address `to` does not have: a NAT translates the outermost packets only, and
 * what WireGuard, OpenVPN, L2TP or an ESP carry arrives with the addresses it was sent with. (A GRE between the ends of the
 * IPsec that carries it follows that one's addresses, as ESP in transport mode does.) Null: every layer arrives at an address
 * of `to`, or an address of `to` is known only at runtime.
 */
function strayLayer(w: Walk, from: string, ti: Interface, to: string, layers: EncapLayer[], natt: boolean, only?: string): string | null {
  const { model } = w;
  const top = outerEnds(model, from, ti, layers);
  const far = model.index.devices.get(to);
  if (!top || !far) return null;
  const leased = deviceInterfaces(far).some((i) => runtimeIpv4(i) || autoIpv6(i.ipv6));
  for (let k = 0; k < layers.length - 1; k++) {
    const id = layers[k].relation;
    const e = outerEnds(model, from, ti, layers.slice(0, k + 1));
    if (!e || id === undefined || (only !== undefined && id !== only)) continue;
    if (natt && compareAddr(e.dest, top.dest) === 0 && (!e.src || !top.src || compareAddr(e.src, top.src) === 0)) continue;
    const held = endHolders(model, e.dest, {});
    if (held.some((h) => h.device === to) || (!held.length && leased)) continue;
    return `the tunnel ${id} does not come up: ${from} sends its packets inside ${layers[layers.length - 1].relation} to ${formatAddr(e.dest)}, which is no address of ${to}${anyNat(model) ? ' (a NAT translates only the outermost packets)' : ''}`;
  }
  return null;
}

/**
 * Does the IPsec that carries a tunnel interface's packets go through a NAT, by the configured model, so that its ESP goes in
 * UDP 4500? (Where the interface's own far end is not clear, one of the relation's ends behind a NAT is enough.)
 */
export function natTraversal(model: Model, device: string, iface: string): boolean {
  const t = model.index.interfaces.get(ifaceKey(device, iface));
  const rel = tunnelRelation(model, device, iface);
  if (!t || !rel || !anyNat(model)) return false;
  const layers = encapStack(model, rel);
  const top = model.index.relations.get(layers[layers.length - 1].relation as string);
  if (!top || relationProfile(model, top).behaviour !== 'ike') return false;
  const dest = outerAddresses(model, device, t);
  if (!dest) return false;
  const w: Walk = { model, ctx: {}, dest: dest.dest, destText: '', destInModel: true, encap: [], depth: 0, inside: [], truncated: false };
  const far = tunnelFar(w, device, t);
  return (far ? [far.device] : relationDevices(rel).filter((d) => d !== device)).some((d) => !!openingOf(w, device, t, d, layers).natt);
}

/** What a tunnel's own packets are, in words. */
function flowText(f: OuterFlow): string {
  return 'svc' in f ? `${f.svc.proto.toUpperCase()} ${f.svc.port}` : `IP protocol ${f.num}`;
}

/** What the policies on some paths could not decide, each once, added to a list. */
function undecidedOn(paths: Path[], to: TunnelStep['undecided'] = []): NonNullable<TunnelStep['undecided']> {
  const out = to.slice();
  for (const p of paths) for (const h of p.hops) for (const u of (h.why && h.why.policyUndecided) || []) if (!out.some((x) => x.device === u.device && x.text === u.text)) out.push(u);
  return out;
}

/**
 * Where a tunnel interface's packets come out: at its relation's other end when it has one, else at the device that has the
 * tunnel's destination address; there on the tunnel interface back to this end (the first by id when none says so), as the
 * simulation takes them out. Null: the model doesn't say.
 */
function tunnelFar(w: Walk, device: string, t: Interface): Holder | null {
  const { model } = w;
  const rel = tunnelRelation(model, device, t.id);
  const others = rel ? relationDevices(rel).filter((d) => d !== device) : [];
  const outer = outerAddresses(model, device, t);
  const owner = outer ? holders(model, outer.dest, w.ctx, device)[0] : undefined;
  const far = others.length === 1 ? others[0] : owner && (!rel || others.indexOf(owner.device) >= 0) ? owner.device : undefined;
  const d = far !== undefined ? model.index.devices.get(far) : undefined;
  if (!d) return null;
  const tunnels = deviceInterfaces(d).filter((i) => i.type === 'tunnel').sort((a, b) => cmpStr(a.id, b.id));
  const mine = connectedIn(model, device, w.ctx).map((c) => c.addr);
  const back = (rel && tunnelAt(model, rel, d.id)) || tunnels.find((i) => ((e) => !!e && mine.some((a) => compareAddr(a, e.dest) === 0))(outerAddresses(model, d.id, i))) || tunnels[0];
  if (!back) return null;
  const own = connectedIn(model, d.id, w.ctx).find((c) => c.iface === back.id);
  return { device: d.id, iface: back.id, vrf: back.vrf || '', address: own ? formatAddr(own.addr) : '' };
}

/** A relation's tunnel interface at a device. */
function tunnelAt(model: Model, r: Relation, device: string): Interface | undefined {
  for (const e of r.endpoints) {
    const i = e.device === device && e.iface !== undefined ? model.index.interfaces.get(ifaceKey(device, e.iface)) : undefined;
    if (i && i.type === 'tunnel') return i;
  }
  return undefined;
}

/**
 * The tunnel's outer source VRF, source address when written as one, and destination address (none when the destination has
 * no address) — as the simulation's tunnel ends: a destination naming a device alone is the far end's tunnel source.
 */
function outerAddresses(model: Model, device: string, t: Interface): { vrf: string; dest: IpAddr; src?: IpAddr } | null {
  const srcAddr = t.source && t.source.address !== undefined ? parseAddress(t.source.address) || undefined : undefined;
  const srcIface = t.source && t.source.iface !== undefined ? t.source.iface : srcAddr ? (connectedIn(model, device).find((c) => compareAddr(c.addr, srcAddr) === 0) || { iface: undefined }).iface : undefined;
  const vrf = srcIface !== undefined ? ifaceVrf(model, device, srcIface) : '';
  const d = t.destination;
  if (!d) return null;
  const done = (dest: IpAddr | null): { vrf: string; dest: IpAddr; src?: IpAddr } | null => (dest ? { vrf, dest, ...(srcAddr && srcAddr.version === dest.version ? { src: srcAddr } : {}) } : null);
  if (d.address !== undefined) return done(parseAddress(d.address));
  if (d.device !== undefined) {
    if (d.iface !== undefined) {
      const c = pickAddress(model, d.device, d.iface, srcAddr ? [srcAddr.version] : []);
      return done(c ? c.addr : null);
    }
    // the far end's tunnel source (the interface its tunnel is sourced from)
    const far = model.index.devices.get(d.device);
    for (const fi of far ? deviceInterfaces(far) : []) {
      if (fi.type !== 'tunnel' || !fi.source || fi.source.iface === undefined) continue;
      const c = pickAddress(model, d.device, fi.source.iface, srcAddr ? [srcAddr.version] : []);
      if (c) return done(c.addr);
    }
    const c = pickAddress(model, d.device, undefined, []);
    return done(c ? c.addr : null);
  }
  return null;
}

const ctxCache = new WeakMap<RoutingCtx, Map<string, RoutingCtx>>();

/** The context with some tunnel interfaces taken out (the outer packet can't go back into its own tunnel); one object per set, so the routes stay cached. */
function withoutTunnels(ctx: RoutingCtx, ifaces: string[]): RoutingCtx {
  let m = ctxCache.get(ctx);
  if (!m) ctxCache.set(ctx, (m = new Map()));
  const key = ifaces.slice().sort(cmpStr).join('\n');
  let c = m.get(key);
  if (!c) {
    const base = ctx;
    c = { ...ctx, up: (d, i) => ifaces.indexOf(d + ':' + i) < 0 && (!base.up || base.up(d, i)) };
    m.set(key, c);
  }
  return c;
}

// ------------------------------------------------------------ reading a trace

/** The stop reasons in a few words. */
export const STOP_LABEL: { [r in StopReason]: string } = {
  'not-translated': 'the answer is not translated back',
  'tunnel-nat': 'a NAT on the way stops the tunnel',
  'no-route': 'no route',
  unresolved: 'next hop can’t be resolved',
  'no-adjacency': 'missing adjacency',
  blackhole: 'black hole',
  loop: 'routing loop',
  'not-forwarding': 'does not forward',
  down: 'down',
  'too-long': 'too many hops',
  denied: 'denied by policy',
  'other-device': 'reaches another device with the address',
  'runtime-route': 'the route is known only at runtime',
  'vpn-route': 'route targets leave it open',
};

/** Is a stop no answer: the model doesn't know the route, so nothing says that the traffic ends there? */
const openStop = (r: StopReason): boolean => r === 'runtime-route' || r === 'vpn-route';

/** One kind of end of the evaluated paths, with how many paths end so. */
export interface OutcomeGroup {
  /** (unsure: at the destination, but the model does not establish the way there; never counted as reached) */
  kind: PathEnd['kind'] | 'unsure';
  count: number;
  device: string;
  /** a stop's reason */
  reason?: StopReason;
  /** "reach web-1:eth0", "stop at fw2: denied by policy" */
  text: string;
  detail?: string;
  /** the indices of the paths (0: the main path) */
  paths: number[];
}

/** The outcome of a trace over every evaluated path (never the first path alone). */
export interface TraceOutcome {
  verdict: Verdict;
  groups: OutcomeGroup[];
  total: number;
  /** more equal-cost paths existed than were evaluated: their outcome is not known */
  truncated: boolean;
  /** every path stopped by a policy decision (a firewall, a Security gateway, a VPN gateway's rule), not by routing */
  policyOnly: boolean;
}

/**
 * The outcome of a trace: all evaluated paths reach the destination
 * (satisfied), none does and all stop (violated), they differ (partial), or
 * they leave the modeled architecture or end in a network where no modeled
 * device has the address (beyond). An error is indeterminate. Paths are
 * grouped by how and where they end, in the order of the first path of each.
 */
export function traceOutcome(t: Trace): TraceOutcome {
  const groups: OutcomeGroup[] = [];
  t.paths.forEach((p, i) => {
    const e = p.end;
    const unsure = e.kind === 'reached' ? e.unsure : undefined;
    // a route that only the running network knows: nothing is established, so it is no failure either
    const runtime = e.kind === 'stopped' && openStop(e.reason);
    const kind: OutcomeGroup['kind'] = unsure || runtime ? 'unsure' : e.kind;
    const detail = unsure ? unsure.text : e.kind === 'stopped' ? e.detail : undefined;
    const key = (g: OutcomeGroup): boolean => g.kind === kind && g.device === e.device && g.detail === detail && (e.kind !== 'stopped' || g.reason === e.reason);
    const cur = groups.find(key);
    if (cur) {
      cur.count++;
      cur.paths.push(i);
      return;
    }
    const g: OutcomeGroup = { kind, count: 1, device: e.device, text: '', paths: [i] };
    if (e.kind === 'reached' && unsure) {
      g.text = `lead to ${e.device}${e.iface ? ':' + e.iface : ''}, but this is not established: ${unsure.text}`;
      g.detail = unsure.text;
    } else if (runtime && e.kind === 'stopped') {
      g.text = `are not decided at ${e.device}: ${e.detail}`;
      g.detail = e.detail;
    } else if (e.kind === 'reached') g.text = `reach ${e.device}${e.iface ? ':' + e.iface : ''}`;
    else if (e.kind === 'delivered') g.text = `are handed into ${e.network ? 'network ' + e.network : 'the connected network'} by ${e.device}; no modeled device has ${t.dest ? t.dest.address : 'the address'}, so receipt is not established`;
    else if (e.kind === 'exits') g.text = `leave the modeled architecture at ${e.device} towards ${e.gateway}`;
    else {
      g.reason = e.reason;
      g.detail = e.detail;
      g.text = `stop at ${e.device} (${STOP_LABEL[e.reason]})`;
    }
    groups.push(g);
  });
  const n = (k: OutcomeGroup['kind']): number => groups.filter((g) => g.kind === k).reduce((s, g) => s + g.count, 0);
  const total = t.paths.length;
  const reached = n('reached');
  const stopped = n('stopped');
  let verdict: Verdict;
  if (t.refused) verdict = 'violated';
  else if (t.error || !total) verdict = 'indeterminate';
  else if (reached === total) verdict = 'satisfied';
  else if (stopped === total) verdict = 'violated';
  else if (reached === 0 && n('unsure')) verdict = 'indeterminate';
  else if (reached === 0 && stopped === 0) verdict = 'beyond';
  else verdict = 'partial';
  const policyOnly = stopped === total && total > 0 && groups.every((g) => g.reason === 'denied');
  return { verdict, groups, total, truncated: t.truncated, policyOnly };
}

/** The outcome as lines: "3 evaluated paths reach web-1:eth0", "1 evaluated path stops at fw2 (denied by policy)". */
export function outcomeLines(o: TraceOutcome): string[] {
  const lines = o.groups.map((g) => {
    const verb = g.text.replace(/^(\S+)/, (w) => (g.count === 1 ? singular(w) : w));
    return `${g.count} evaluated path${g.count === 1 ? '' : 's'} ${verb}`;
  });
  if (o.truncated) lines.push(`More equal-cost paths exist than the ${o.total} evaluated (limit ${MAX_PATHS}): their outcome is not known.`);
  return lines;
}

function singular(verb: string): string {
  return verb === 'reach' ? 'reaches' : verb === 'stop' ? 'stops' : verb === 'leave' ? 'leaves' : verb === 'lead' ? 'leads' : verb === 'are' ? 'is' : verb;
}

/** An address a device or interface could be traced from or to. */
export interface EndpointChoice {
  device: string;
  iface: string;
  vrf: string;
  /** without the prefix length */
  address: string;
  version: 4 | 6;
}

/**
 * The addresses an end could stand for (configured, and in a snapshot the
 * acquired ones), sorted as the tracer prefers them: loopback before ports,
 * then by interface and address. One choice means nothing needs choosing.
 */
export function endpointChoices(model: Model, end: TraceEnd, ctx: RoutingCtx = {}): EndpointChoice[] {
  if (end.kind === 'address') {
    const a = parseAddress(end.address);
    return a ? endHolders(model, a, ctx).map((h) => ({ device: h.device, iface: h.iface, vrf: h.vrf, address: h.address, version: a.version })) : [];
  }
  const out: EndpointChoice[] = [];
  const order = ['loopback', 'physical', 'vnic', 'virtual', 'veth', 'tunnel', 'bridge'];
  const kind = (i: string): number => {
    const x = model.index.interfaces.get(ifaceKey(end.device, i));
    return x && order.indexOf(x.type) >= 0 ? order.indexOf(x.type) : order.length;
  };
  const cs = connectedIn(model, end.device, ctx).filter((c) => (end.kind !== 'iface' || c.iface === end.iface) && isUp(model, ctx, end.device, c.iface));
  cs.sort((a, b) => a.addr.version - b.addr.version || kind(a.iface) - kind(b.iface) || cmpStr(a.iface, b.iface) || compareAddr(a.addr, b.addr));
  for (const c of cs) {
    const text = formatAddr(c.addr);
    if (!out.some((x) => x.iface === c.iface && x.address === text)) out.push({ device: c.device, iface: c.iface, vrf: c.vrf, address: text, version: c.addr.version });
  }
  return out;
}

/** The effective ends of a trace in words: "pc1:eth0 · 10.0.0.5", and the VRF. */
export function resolvedEnds(t: Trace): { from: string; to: string; vrf: string } | null {
  if (!t.source || !t.dest) return null;
  const s = t.source;
  const d = t.dest;
  return {
    from: `${s.device}${s.iface ? ':' + s.iface : ''}${s.address ? ' · ' + s.address : ' · no address'}`,
    to: d.device ? `${d.device}${d.iface ? ':' + d.iface : ''} · ${d.address}` : `${d.address} (no modeled device has it)`,
    vrf: s.vrf ? 'VRF ' + s.vrf : 'Default table',
  };
}

/** What a path's end says, in words. */
export function endText(e: PathEnd, destText: string): string {
  if (e.kind === 'reached') return `${e.unsure ? 'leads to' : 'reached'} ${e.device}${e.iface ? ':' + e.iface : ''}${e.unsure ? `, but this is not established: ${e.unsure.text}` : ''}`;
  if (e.kind === 'delivered') return `delivered by ${e.device} into ${e.network ? 'network ' + e.network : 'its connected network'} (no device of the model has ${destText})`;
  if (e.kind === 'exits') return `leaves the model at ${e.device} towards ${e.gateway}`;
  return `stops at ${e.device}: ${e.detail}`;
}

/** Short status of a path end: Reached, Delivered, Leaves the model, Stopped. */
export function endStatus(e: PathEnd): string {
  return e.kind === 'reached' ? (e.unsure ? 'Not established' : 'Reached') : e.kind === 'delivered' ? 'Delivered' : e.kind === 'exits' ? 'Leaves the model' : 'Stopped';
}

/** The refs (as the diagrams mark them) of a path: devices, interfaces, cables, networks, relations, routes. */
export function pathRefs(p: Path): Set<string> {
  const out = new Set<string>();
  const add = (hs: Hop[]): void => {
    for (const h of hs) {
      out.add('device:' + h.device);
      if (h.ingress) out.add(`iface:${h.device}:${h.ingress}`);
      if (h.egress) out.add(`iface:${h.device}:${h.egress}`);
      for (const l of h.links) out.add('link:' + l);
      for (const d of h.l2) out.add('device:' + d);
      for (const r of h.virtual) out.add(r);
      for (const n of h.networks) out.add('network:' + n);
      for (const r of h.relations) out.add('relation:' + r);
      if (h.via.route) out.add(h.via.route);
      if (h.underlay) add(h.underlay.hops);
    }
  };
  add(p.hops);
  return out;
}

/** The refs of a trace: the main path, the equal-cost alternatives (what only they use), and the device where it stops. */
export function traceRefs(t: Trace): { main: Set<string>; alt: Set<string>; stop: string | null } {
  const main = t.paths.length ? pathRefs(t.paths[0]) : new Set<string>();
  // a protocol break's second leg is part of the transfer
  for (const l of t.legs || []) if (l.trace.paths.length) pathRefs(l.trace.paths[0]).forEach((r) => main.add(r));
  const alt = new Set<string>();
  for (const p of t.paths.slice(1)) for (const r of Array.from(pathRefs(p))) if (!main.has(r)) alt.add(r);
  const e = t.paths.length ? t.paths[0].end : null;
  return { main, alt, stop: e && e.kind === 'stopped' ? 'device:' + e.device : null };
}

/** The devices of a path in order: each hop, then the layer-2 devices between it and the next (underlays not included). */
export function pathDevices(p: Path): string[] {
  const out: string[] = [];
  for (const h of p.hops) {
    if (out[out.length - 1] !== h.device) out.push(h.device);
    for (const d of h.l2) if (out[out.length - 1] !== d) out.push(d);
  }
  return out;
}

/** Does the return path cross other routers than the way there (asymmetric routing)? Compares the routers of the main paths. */
export function isAsymmetric(there: Trace, back: Trace): boolean {
  if (!there.paths.length || !back.paths.length || there.paths[0].end.kind !== 'reached' || back.paths[0].end.kind !== 'reached') return false;
  const a = there.paths[0].hops.map((h) => h.device);
  const b = back.paths[0].hops.map((h) => h.device).reverse();
  return a.join('\n') !== b.join('\n');
}

/** One hop as a line of text. */
export function hopLine(h: Hop, n: string): string {
  const parts: string[] = [];
  parts.push(`${n} ${h.device}${h.vrf ? ' [VRF ' + h.vrf + ']' : ''}`);
  if (h.ingress) parts.push(`in ${h.ingress}${h.inAddr ? ' (' + h.inAddr + ')' : ''}`);
  if (h.egress) parts.push(`out ${h.egress}${h.outAddr ? ' (' + h.outAddr + ')' : ''}`);
  if (h.gateway) parts.push(`next hop ${h.gateway}`);
  if (h.via.text) parts.push(h.via.text);
  if (h.encap.length) parts.push('encapsulation: ' + encapText(h.encap));
  if (h.virtual.length) parts.push('inside: ' + h.virtual.filter((r) => r.indexOf('iface:') !== 0).map(virtRefText).join(', '));
  if (h.nat) parts.push(h.nat.toUpperCase());
  if (h.l2.length) parts.push('through ' + h.l2.join(', '));
  if (h.links.length) parts.push('cables ' + h.links.join(', '));
  if (h.ecmp > 1) parts.push(`equal-cost ${h.branch + 1} of ${h.ecmp}`);
  return parts.join(' · ');
}

/** "GRE over IPsec" (the innermost first). */
export function encapText(layers: EncapLayer[]): string {
  return layers.map((l) => l.label).join(' over ');
}

/** The whole trace as plain text (Copy as text). */
export function traceText(t: Trace, back?: Trace | null): string {
  const lines: string[] = [];
  lines.push(`Path trace: ${t.request.from} → ${t.request.to}${t.request.vrf !== undefined ? ' (' + vrfName(t.request.vrf) + ')' : ''}${t.request.service ? ', ' + t.request.service : ''}`);
  if (t.error) {
    lines.push(t.error);
    return lines.join('\n');
  }
  const desc = (tr: Trace): void => {
    if (tr.source && tr.dest) lines.push(`from ${tr.source.device}${tr.source.address ? ' (' + tr.source.address + ')' : ''} in ${vrfName(tr.source.vrf)} to ${tr.dest.address}${tr.dest.device ? ' (' + tr.dest.device + (tr.dest.iface ? ':' + tr.dest.iface : '') + ')' : ''}`);
    tr.paths.forEach((p, i) => {
      lines.push('');
      lines.push(i === 0 ? (tr.paths.length > 1 ? `Main path (1 of ${tr.paths.length} equal-cost paths):` : 'Path:') : `Equal-cost alternative ${i}:`);
      const put = (hs: Hop[], prefix: string, indent: string): void => {
        hs.forEach((h, k) => {
          lines.push(indent + hopLine(h, `${prefix}${k + 1}.`));
          for (const note of h.notes) lines.push(indent + '   note: ' + note);
          if (h.underlay) {
            lines.push(indent + `   underlay (${encapText(h.encap)}):`);
            put(h.underlay.hops, `${prefix}${k + 1}.`, indent + '   ');
          }
        });
      };
      put(p.hops, '', '');
      lines.push(`→ ${endText(p.end, tr.dest ? tr.dest.address : '')}`);
    });
    if (tr.truncated) lines.push(`(only the first ${MAX_PATHS} equal-cost paths are listed)`);
  };
  desc(t);
  for (const l of t.legs || []) {
    lines.push('');
    lines.push(`Leg 2 (protocol break): ${l.trace.request.from} → ${l.trace.request.to}, ${l.trace.request.service || ''}`);
    if (l.trace.error) lines.push(l.trace.error);
    else desc(l.trace);
  }
  if (back) {
    lines.push('');
    lines.push(`Return path: ${back.request.from} → ${back.request.to}${isAsymmetric(t, back) ? ' (asymmetric: it takes another way back)' : ' (the same routers in reverse)'}`);
    if (back.error) lines.push(back.error);
    else desc(back);
  }
  lines.push('');
  lines.push('Model-based approximation: computed from the routes and adjacencies in the model, not a simulation of the protocols. The communication matrices of enabled policies (a router’s, a Layer 3 switch’s or a firewall’s, by the service you give; a policy not stated is not evaluated), a Security gateway’s policy, a VPN gateway’s tunnels and paired ports are considered; NAT for container bridges (SNAT out of the host, DNAT to published ports) and the NAT rows (source translation noted, a port forward traced on).');
  return lines.join('\n');
}

/** The VRF choices for a source: its interfaces' and routes' VRFs. */
export function sourceVrfs(model: Model, end: TraceEnd): string[] {
  const dev = end.kind === 'address' ? null : end.device;
  if (!dev) return [];
  const d = model.index.devices.get(dev);
  if (!d) return [];
  const s = new Set<string>();
  for (const i of deviceInterfaces(d)) s.add(vrfKey(i.vrf));
  for (const r of d.routes) s.add(vrfKey(r.vrf));
  return Array.from(s).sort(cmpStr);
}

function cmpStr(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/**
 * DENY_REDIRECT on the way (analysis/policy.ts, as the simulation's Engine.redirect): the traffic leaves the
 * redirecting device by the row's port, whatever its routing or bridging would do, to the far end of that port's
 * cable; the walk goes on there (delivered when the destination is its own, routed on when it routes). A port without
 * a cable, down in the routing context, or a far end without an address of the destination's family stops it there.
 */
function redirectHops(w: Walk, hop: Hop, r: { device: string; port: string; text: string }, before: Hop[], seen: Set<string>): Path[] {
  const { model } = w;
  const why = hop.why as HopWhy;
  why.policy.push(r.text);
  const stop = (detail: string): Path[] => {
    hop.via = { kind: 'none', text: detail };
    why.stop = detail;
    return [{ hops: before.concat(hop), end: { kind: 'stopped', device: r.device, reason: 'denied', detail } }];
  };
  const link = model.links.find((l) => (l.a.device === r.device && l.a.iface === r.port) || (l.b.device === r.device && l.b.iface === r.port));
  if (!link) return stop(`${r.text} — but ${r.port} has no cable: the traffic ends at ${r.device}`);
  if ((w.ctx.up && !w.ctx.up(r.device, r.port)) || (w.ctx.linkUp && !w.ctx.linkUp(link.id))) return stop(`${r.text} — but ${r.port} is down: the traffic ends at ${r.device}`);
  const far = link.a.device === r.device && link.a.iface === r.port ? link.b : link.a;
  const fi = far.iface ? model.index.interfaces.get(ifaceKey(far.device, far.iface)) : undefined;
  const addr = fi ? fi.addresses.map((t) => parseAddress(t.split('/')[0])).find((a) => !!a && a.version === w.dest.version) : undefined;
  if (!fi || !addr) return stop(`${r.text} — but the far end ${far.device}${far.iface ? ':' + far.iface : ''} has no address there to take it: the traffic ends there`);
  if (r.device === hop.device) hop.egress = r.port;
  hop.via = { kind: 'connected', text: `redirected out of ${r.port} to ${far.device}:${far.iface}` };
  hop.links.push(link.id);
  hop.notes.push(`${r.text} (to ${far.device}:${far.iface}, whatever its routing would do)`);
  return walk(w, { device: far.device, vrf: ifaceVrf(model, far.device, far.iface as string), ingress: far.iface, inAddr: formatAddr(addr as IpAddr) }, before.concat(hop), seen);
}

/** A NAT row translating the walk's source on its way from its interface out of the one its translation-ip belongs to (analysis/nat.ts, the simulation's rows): said in the hop. */
function natNote(w: Walk, dev: Device, inIface: string, outIface: string, hop: Hop): void {
  const nat = natOf(w.model, dev.id);
  if (!nat || !w.src) return;
  if (hop.forward && hairpins(nat, inIface, outIface)) {
    const own = connectedIn(w.model, dev.id, w.ctx).find((c) => c.iface === outIface && c.addr.version === 4);
    if (own) {
      hop.nat = 'snat';
      hop.natTo = formatAddr(own.addr);
      hop.notes.push(`Hairpin NAT: source ${formatAddr(w.src)} → ${hop.natTo} (${dev.id} sends it back out of ${outIface}, so the answer has to come back to it)`);
    }
    return;
  }
  // (a row is TCP, UDP, both or ANY: with a service, that one's; without one, the first that translates TCP or UDP, said so)
  const protos = w.svc ? [w.svc.proto] : w.outer ? ['other'] : ['tcp', 'udp'];
  const rule = protos.map((p) => snatFor(nat, inIface, outIface, w.src as IpAddr, p, w.dest)).find((r) => !!r);
  const open = !rule || rule.gaps.length ? protos.map((p) => natOpen(nat, inIface, outIface, w.src as IpAddr, p, w.dest)).find((x) => !!x) : undefined;
  if (open) {
    hop.natOpen = `whether ${dev.id} translates the source ${formatAddr(w.src)} is not known: ${open}. The trace goes on without a translation, as the simulation does`;
    if (!rule) hop.notes.push(`NAT not simulated: ${hop.natOpen}`);
  }
  if (!rule) return;
  if (rule.type === 'NO_NAT') {
    hop.notes.push(`NAT: the source ${formatAddr(w.src)} is not translated (${dev.id}'s NAT, ${rule.id}, NO_NAT)${rule.gaps.length ? `; the row can't be evaluated: ${rule.gaps.join('; ')}` : ''}`);
    return;
  }
  const own = rule.masquerade !== undefined ? connectedIn(w.model, dev.id, w.ctx).find((c) => c.iface === rule.masquerade && c.addr.version === 4) : undefined;
  const to = rule.translationIp ? formatAddr(rule.translationIp) : own ? formatAddr(own.addr) : rule.masquerade !== undefined ? `the address ${rule.masquerade} has then` : '';
  if (!to) return;
  hop.nat = 'snat';
  if (parseAddress(to)) hop.natTo = to;
  hop.notes.push(`${rule.natNet ? 'PAT' : 'SNAT'}: source ${formatAddr(w.src)} → ${to} (${dev.id}'s NAT, ${inIface} → ${outIface}: ${rule.id}${w.svc || rule.anyProto ? '' : `, ${rule.protos.map((p) => p.toUpperCase()).join(' and ')}`})`);
}
