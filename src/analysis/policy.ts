/**
 * One engine for a device's ACL / firewall feature and its communication
 * matrix (model/net-policy.ts, model/ruleset.ts), used by the path tracer,
 * the communication checks and the simulation alike:
 *
 *   explicit  a written `policy:` with `enabled: true` and its default action:
 *             its rows in their order, the first that decides wins
 *             (LOG_ONLY logs and leaves the decision to the next), else the
 *             default action; stateful as written (a firewall: its sessions
 *             unless written otherwise; anything else stateless);
 *   unstated  a firewall without a policy, a policy without `enabled` or
 *             without its default action, rows without a policy: its traffic
 *             is NOT EVALUATED — passed, and said (never an implicit permit:
 *             drawing a relation creates no rule);
 *   none      no policy, or `enabled: false`: the device filters nothing.
 *
 * A row matches by its addresses (CIDR or ANY), ports, protocol (TCP, UDP,
 * ICMP with its type and code, IPV4 / IPV6 = every protocol of that version,
 * the others by their protocol number), ingress, egress and filter group
 * (where the group is bound). UNI: the source opens; BI: either side; MC
 * and BC are labels, matched as UNI. DENY_REDIRECT sends what it matches
 * out of its egress port (a physical port: no match condition there)
 * instead of where routing or bridging would. Every condition that is known not to
 * hold is checked first; a row that might match but can't be evaluated (an
 * empty or invalid field, an unknown reference) leaves
 * the decision not evaluated — a later row is never applied past it.
 *
 * Static analysis evaluates one direction and service; the simulation each
 * packet, keeping a stateful policy's sessions (analysis/sim/transport.ts),
 * so a return decision is the simulation's, never claimed statically.
 * Domain separation (a Security gateway) and an IDS/IPS's inspection stay
 * their own. Pure.
 */
import { capabilities } from '../model/capabilities';
import { IpAddr, IpPrefix, parseAddress, parsePrefix } from '../model/ip';
import { FilterGroup, LOCAL_KINDS, NetPolicy, PolicyRule, policyRuleText } from '../model/net-policy';
import { protocolBase } from '../model/protocols';
import { P_TYPE_NUMBER, PortsCell, portsHold } from '../model/ruleset';
import { simProfile } from '../model/sim-profiles';
import { Device, Model, deviceInterfaces } from '../model/types';
import { IPSEC_PLACE, VpnValues, vpnParamSets } from '../model/vpn-params';
import { compareAddr, inPrefix, networkOf } from './ipmath';

/** One direction of a flow as a policy sees it. */
export interface PolicyFlow {
  /** none: not known (rows by source can't decide) */
  src?: IpAddr;
  dst: IpAddr;
  proto: 'tcp' | 'udp' | 'icmp' | 'other';
  /** the IP protocol number (the simulation's packet; an `other` one is matched by it) */
  num?: number;
  /** an ICMP message's type and code (none: an echo request, what a trace sends) */
  icmpType?: number;
  icmpCode?: number;
  /** IPv6: the extension headers the packet carries (Next Header, a routing header's type); none: not known (a trace) */
  ext?: Array<{ nh: number; rh?: number }>;
  sport?: number;
  dport?: number;
  /** the destination port is the client's own (an answer): one of the dynamic ports, which one is not known */
  toClient?: boolean;
  /** the device's interfaces it comes in at and leaves by (none: not known, e.g. routed multicast's way out) */
  inIface?: string;
  outIface?: string;
  /** the kind of traffic (filter-group kinds): transit (the default), to the device itself (input), from it (output) */
  traffic?: 'transit' | 'input' | 'output';
  /** a switch bridges it (port groups apply; forward groups don't) */
  bridged?: boolean;
  /** the VLAN it comes in on and leaves in (vlan groups) */
  inVlan?: number;
  outVlan?: number;
}

export interface PolicyDecision {
  permit: boolean;
  /** "fw permits tcp/443 …: cm-2 (ACCEPT TCP any → 10.50.0.10/32 dport 443 …)" */
  text: string;
  /** the row that decided (1-based position); none: the default action */
  rule?: number;
  /** its id (cm-<n>) */
  ruleId?: string;
  ruleText?: string;
  kind: 'explicit' | 'unstated';
  /** the default action decided */
  byDefault: boolean;
  /** a denial is answered (REJECT: a TCP reset or ICMP administratively prohibited); else dropped silently */
  reject?: boolean;
  /** what the rows logged on the way (LOG_ONLY, the _LOG actions), in order */
  logged?: string[];
  /** INSPECT: passed for further inspection by the device, which is not simulated */
  inspect?: boolean;
  /** DENY_REDIRECT: not forwarded as routing or bridging would; sent out of this physical port of the device instead */
  redirect?: string;
  /**
   * no decision: what it waits for — the source address (none given), the service (none given), the client's
   * source port, or nothing that more input could give: the policy or a row is not evaluated (`not-evaluated`);
   * `permit` then says nothing
   */
  undecidedBy?: PolicyUnknown;
}

/** The dynamic ports a client sends from (RFC 6335 §6; the simulation's senders pick theirs there). */
const CLIENT_PORTS = [49152, 65535] as const;

/** Does a parsed ports cell hold the client's port, whichever of the dynamic ones it is: all of them, none, or some (null)? */
function holdsClientPort(c: PortsCell): boolean | null {
  if ('problem' in c) return false;
  if (c.any) return true;
  if (c.ranges.some((r) => r.from <= CLIENT_PORTS[0] && r.to >= CLIENT_PORTS[1])) return true;
  return c.ranges.some((r) => r.to >= CLIENT_PORTS[0] && r.from <= CLIENT_PORTS[1]) ? null : false;
}

/** What an undecided policy decision lacks. */
/** (source-port: the client's port, chosen at run time: a row by it can't be decided for a trace; the simulation has the packet's) */
/** (ext-headers: a row by an IPv6 extension header: a trace has no headers; the simulation's packet does) */
export type PolicyUnknown = 'source' | 'service' | 'source-port' | 'ext-headers' | 'not-evaluated';

/** Does a device apply a policy, and is it evaluated? null: it filters nothing. */
export function policyKind(model: Model, dev: Device): 'explicit' | 'unstated' | null {
  void model;
  const p = dev.policy;
  if (p) {
    if (p.enabled === false) return null;
    return p.enabled === true && p.defaultAction !== undefined ? 'explicit' : 'unstated';
  }
  return capabilities(dev).firewallPolicy || (dev.commMatrix && dev.commMatrix.length) ? 'unstated' : null;
}

/** Why a device's traffic is not evaluated (policyKind 'unstated'), in words. */
export function unstatedWhy(dev: Device): string {
  const p = dev.policy;
  if (p && p.enabled === undefined) return `${dev.id}'s policy doesn't say whether it is enabled`;
  if (p && p.defaultAction === undefined) return `${dev.id}'s policy has no default action`;
  if (dev.commMatrix && dev.commMatrix.length) return `${dev.id} has rows but no policy (enabled, default action)`;
  return `${dev.id} has no policy written`;
}

/**
 * Does a device's policy decide what it bridges between its ports: a Layer 2 switch's (it routes nothing; the IP
 * packets it bridges are decided by its communication matrix, its ports as ingress and egress). A transparent
 * firewall's is decided as a firewall's; a router's or Layer 3 switch's policy decides what it routes only.
 */
export function filtersBridged(dev: Device): boolean {
  const c = capabilities(dev);
  if (!c.switchFeatures || c.firewallPolicy) return false;
  if (!c.l3Forward) return true;
  // a Layer 3 switch filters what it bridges with its global, vlan and port groups only (decision 15)
  return !!dev.policy && dev.policy.filterGroups.some((g) => g.kind === 'global' || g.kind === 'vlan' || g.kind === 'port');
}

/** How long a stateful device keeps an idle session of UDP or of a protocol without ports, unless its simulation settings say otherwise (PAN-OS). */
export const UDP_SESSION_TIMEOUT = 30000;

/** That time at a device (ms). */
export function udpSessionTimeout(dev: Device): number {
  const v = dev.simulation ? dev.simulation.get('fw-udp') : undefined;
  return typeof v === 'number' ? v : UDP_SESSION_TIMEOUT;
}

/** Is a device's policy stateful (its replies pass by the session): as written, else a firewall's sessions (`fwStateful`), else not. */
export function policyStateful(dev: Device, fwStateful: boolean): boolean {
  if (dev.policy && dev.policy.stateful !== undefined) return dev.policy.stateful;
  return capabilities(dev).firewallPolicy ? fwStateful : false;
}

const svcWhat = (f: PolicyFlow): string => (f.toClient && f.sport !== undefined ? `the answer from ${f.proto}/${f.sport}` : f.proto === 'icmp' && (f.icmpType === 0 || f.icmpType === 129) ? 'the ICMP echo reply' : f.proto === 'icmp' ? 'ICMP' : f.proto === 'other' ? (f.num !== undefined ? `IP protocol ${f.num}` : 'the traffic') : `${f.proto}/${f.dport || 0}`);

/** Does a place (an interface, a zone, ANY) hold an interface? undefined interface: only ANY does. */
function placeHolds(pol: NetPolicy, place: string, iface: string | undefined): boolean {
  if (place === 'ANY') return true;
  if (iface === undefined) return false;
  return place === iface || pol.zones.some((z) => z.name === place && z.interfaces.indexOf(iface) >= 0);
}

/** Does a VLAN binding ("10", "20-29") hold a VLAN? */
function vlanHolds(at: string, vlan: number | undefined): boolean {
  if (vlan === undefined) return false;
  if (at === 'ANY') return true;
  const m = /^([0-9]{1,4})(?:-([0-9]{1,4}))?$/.exec(at);
  if (!m) return false;
  const a = Number(m[1]);
  const b = m[2] === undefined ? a : Number(m[2]);
  return vlan >= a && vlan <= b;
}

/** Does one binding hold the flow (in: its way in, out: its way out, both: either)? */
function bindHolds(pol: NetPolicy, g: FilterGroup, b: FilterGroup['bind'][number], f: PolicyFlow): boolean {
  const at = (iface: string | undefined, vlan: number | undefined): boolean => (g.kind === 'vlan' ? vlanHolds(b.at, vlan) : placeHolds(pol, b.at, iface));
  if (b.dir === 'in') return at(f.inIface, f.inVlan);
  if (b.dir === 'out') return at(f.outIface, f.outVlan);
  return at(f.inIface, f.inVlan) || at(f.outIface, f.outVlan);
}

/**
 * Does a filter group filter a flow: its kind fits the traffic (transit: global, vlan, port on bridged traffic,
 * forward on routed traffic, a group without a kind; to the device: input and control-plane; from it: output) and a
 * binding holds it (a forward, input or output group without bindings: everywhere; a group without a kind and without
 * bindings: nowhere, as before kinds).
 */
export function groupApplies(pol: NetPolicy, g: FilterGroup, f: PolicyFlow): boolean {
  const traffic = f.traffic || 'transit';
  const k = g.kind;
  if (traffic === 'input') {
    if (k !== 'input' && k !== 'control-plane') return false;
    return !g.bind.length || g.bind.some((b) => b.dir !== 'out' && placeHolds(pol, b.at, f.inIface));
  }
  if (traffic === 'output') {
    if (k !== 'output') return false;
    return !g.bind.length || g.bind.some((b) => b.dir !== 'in' && placeHolds(pol, b.at, f.outIface));
  }
  if (k !== undefined && LOCAL_KINDS.indexOf(k) >= 0) return false;
  if (k === 'global') return true;
  if (k === 'port' && !f.bridged) return false;
  if (k === 'forward' && f.bridged) return false;
  if (k === 'forward' && !g.bind.length) return true;
  return g.bind.some((b) => bindHolds(pol, g, b, f));
}

/** An IPsec peer a place names (`ipsec:<peer>`), or null. No interface and no zone of the device has such a name (validation). */
function ipsecPeer(dev: Device, place: string): VpnValues | null {
  if (place.indexOf(IPSEC_PLACE) !== 0 || !dev.vpn) return null;
  const name = place.slice(IPSEC_PLACE.length);
  for (const ps of vpnParamSets(dev.vpn)) {
    const p = ps.block === 'ipsec' ? ps.peers.find((x) => x.get('name') === name) : undefined;
    if (p) return p;
  }
  return null;
}

/** The interface a peer without a tunnel interface receives its packets at: the one with its `local` address; undefined: not said. */
function ipsecLocalIface(dev: Device, p: VpnValues): string | undefined {
  const a = parseAddress(String(p.get('local') || ''));
  const i = a ? deviceInterfaces(dev).find((x) => x.addresses.some((t) => {
    const own = parsePrefix(t);
    return !!own && compareAddr(own, a) === 0;
  })) : undefined;
  return i && i.id;
}

/**
 * Did the flow come through an IPsec peer's tunnel (`way` in; out: does it go into it)? With a tunnel interface: it is
 * the flow's interface there. A peer without one (its subnets only) is not decrypted by the model: a flow between its
 * subnets at the interface with its local address can't be decided, and is never taken as a match; every other is none.
 */
function ipsecHolds(dev: Device, p: VpnValues, f: PolicyFlow, way: 'in' | 'out'): boolean | 'not-evaluated' {
  const iface = way === 'in' ? f.inIface : f.outIface;
  const tunnel = p.get('tunnel');
  if (typeof tunnel === 'string') return iface === tunnel;
  const at = ipsecLocalIface(dev, p);
  if (iface === undefined || (at !== undefined && iface !== at)) return false;
  const inSome = (key: string, a: IpAddr | undefined): boolean => {
    const list = p.get(key);
    if (!a || !Array.isArray(list) || !list.length) return true;
    return list.some((t) => {
      const n = parsePrefix(t);
      return !!n && addrIn(n, a);
    });
  };
  const [far, near] = way === 'in' ? [f.src, f.dst] : [f.dst, f.src];
  return inSome('remote_subnets', far) && inSome('local_subnets', near) ? 'not-evaluated' : false;
}

/** The interfaces a place stands for (an interface, a zone's, an IPsec peer's); null: every one (ANY, or a peer that doesn't say). */
function placeInterfaces(pol: NetPolicy, dev: Device, place: string): string[] | null {
  if (place === 'ANY') return null;
  const peer = ipsecPeer(dev, place);
  if (peer) {
    const i = typeof peer.get('tunnel') === 'string' ? String(peer.get('tunnel')) : ipsecLocalIface(dev, peer);
    return i === undefined ? null : [i];
  }
  return deviceInterfaces(dev).map((i) => i.id).filter((i) => placeHolds(pol, place, i));
}

const placesMeet = (a: string[] | null, b: string[] | null): boolean => (a === null || b === null ? (a || b || ['*']).length > 0 : a.some((x) => b.indexOf(x) >= 0));

/**
 * Can a row never match because of where its group is bound: its ingress and egress against the bindings, exactly as
 * ruleMatches decides them (groupApplies and the row's places on the same packet)? Says which of the row's places no
 * binding can hold; null when some packet may meet both, when the group has no bindings, applies by VLAN, by port or
 * everywhere, or names nothing of the device (another check says that), or a place of the row is a gap.
 */
export function unreachablePlace(dev: Device, r: PolicyRule): { column: 'ingress' | 'egress'; place: string; bound: string[] } | null {
  const pol = dev.policy;
  const g = pol && r.group !== undefined ? pol.filterGroups.find((x) => x.name === r.group) : undefined;
  if (!pol || !g || !g.bind.length || g.kind === 'global' || g.kind === 'vlan' || g.kind === 'port') return null;
  if (r.ingress === undefined || r.egress === undefined) return null;
  const input = g.kind === 'input' || g.kind === 'control-plane';
  const output = g.kind === 'output';
  const binds = g.bind.map((b) => ({ at: b.at, on: placeInterfaces(pol, dev, b.at), in: b.dir !== 'out' && !output, out: b.dir !== 'in' && !input }));
  if (binds.every((b) => b.on !== null && !b.on.length)) return null;
  const redirect = r.action === 'DENY_REDIRECT';
  const ways: Array<{ in: string | undefined; out: string | undefined }> = [{ in: r.ingress, out: redirect ? undefined : r.egress }];
  if (r.dir === 'BI') ways.push({ in: redirect ? undefined : r.egress, out: r.ingress });
  const at = (p: string | undefined): string[] | null => (p === undefined ? null : placeInterfaces(pol, dev, p));
  for (const w of ways) if (binds.some((b) => (b.in && placesMeet(b.on, at(w.in))) || (b.out && placesMeet(b.on, at(w.out))))) return null;
  // (every binding failed: the row's way in is what to correct when a binding filters what comes in, else its way out)
  const column = binds.some((b) => b.in) ? 'ingress' : 'egress';
  return { column, place: column === 'ingress' ? r.ingress : r.egress, bound: Array.from(new Set(binds.filter((b) => (column === 'ingress' ? b.in : b.out)).map((b) => b.at))) };
}

/** The groups of the device's own traffic (input / control-plane, output) that filter a flow, in their order. */
export function localGroups(pol: NetPolicy, f: PolicyFlow): FilterGroup[] {
  return pol.filterGroups.filter((g) => groupApplies(pol, g, f));
}

function addrIn(p: IpPrefix | 'any', a: IpAddr): boolean {
  return p === 'any' || (p.version === a.version && inPrefix(networkOf(p), a));
}

/** The decision of one orientation of a row (as written, or swapped for BI): false, true, or what it lacks. */
function orientMatches(dev: Device, pol: NetPolicy, r: PolicyRule, f: PolicyFlow, svcKnown: boolean, swap: boolean): boolean | PolicyUnknown {
  // (a DENY_REDIRECT row's egress is where it sends the traffic, not where the traffic would leave: no condition)
  const redirect = r.action === 'DENY_REDIRECT';
  const ingress = swap ? (redirect ? undefined : r.egress) : r.ingress;
  const egress = redirect ? (swap ? r.ingress : undefined) : swap ? r.ingress : r.egress;
  const holds = (place: string | undefined, way: 'in' | 'out'): boolean | 'not-evaluated' => {
    if (place === undefined) return true;
    const peer = ipsecPeer(dev, place);
    return peer ? ipsecHolds(dev, peer, f, way) : placeHolds(pol, place, way === 'in' ? f.inIface : f.outIface);
  };
  const cameIn = holds(ingress, 'in');
  const goesOut = holds(egress, 'out');
  if (!cameIn || !goesOut) return false;
  const src = swap ? r.dst : r.src;
  const dst = swap ? r.src : r.dst;
  const sport = swap ? r.dport : r.sport;
  const dport = swap ? r.sport : r.dport;
  const unknown: PolicyUnknown[] = [];
  if (dst !== undefined && !addrIn(dst, f.dst)) return false;
  if (src !== undefined) {
    if (!f.src) {
      if (src !== 'any') unknown.push('source');
    } else if (!addrIn(src, f.src)) return false;
  }
  // the protocol: IPV4 / IPV6 by the address's version; TCP, UDP, ICMP by the flow; the others by their number
  if (r.ptype !== undefined) {
    if (r.ptype === 'IPV4' || r.ptype === 'IPV6') {
      if (f.dst.version !== (r.ptype === 'IPV4' ? 4 : 6)) return false;
      // an extension header the packet must carry (by its Next Header; a routing header by its type too)
      if (r.extNh !== undefined) {
        if (!f.ext) unknown.push('ext-headers');
        else if (!f.ext.some((h) => h.nh === r.extNh && (r.extRh === undefined || h.rh === r.extRh))) return false;
      }
    } else if (!svcKnown) unknown.push('service');
    else {
      const want = r.ptype === 'TCP' ? 'tcp' : r.ptype === 'UDP' ? 'udp' : r.ptype === 'ICMP' ? 'icmp' : 'other';
      if (want !== f.proto) return false;
      if (want === 'other' && f.num !== P_TYPE_NUMBER[r.ptype]) return false;
      if (want === 'icmp') {
        // (a trace's ICMP is an echo request: type 8, ICMPv6 128, code 0)
        const type = f.icmpType !== undefined ? f.icmpType : f.dst.version === 4 ? 8 : 128;
        const code = f.icmpCode !== undefined ? f.icmpCode : 0;
        if (typeof r.icmpType === 'number' && r.icmpType !== type) return false;
        if (typeof r.icmpCode === 'number' && r.icmpCode !== code) return false;
      }
      if (want === 'tcp' || want === 'udp' || r.ptype === 'SCTP') {
        if (dport && f.toClient && f.dport === undefined) {
          const h = holdsClientPort(dport);
          if (h === false) return false;
          if (h === null) unknown.push('source-port');
        } else if (dport && !('any' in dport && dport.any) && (f.dport === undefined || !portsHold(dport, f.dport))) return false;
        if (sport && !('any' in sport && sport.any)) {
          // (a TCP or UDP flow without a source port — a trace: the client picks it at run time — leaves the row undecided)
          if (f.sport === undefined) unknown.push('source-port');
          else if (!portsHold(sport, f.sport)) return false;
        }
      }
    }
  }
  if (r.gaps.length || cameIn !== true || goesOut !== true) unknown.push('not-evaluated');
  // (what is missing first, in the order a user can supply it: a source, a service; then the source port; then what no input gives)
  for (const k of ['source', 'service', 'source-port', 'ext-headers', 'not-evaluated'] as PolicyUnknown[]) if (unknown.indexOf(k) >= 0) return k;
  return true;
}

/** Does a row match a flow: true, false, or what it can't be decided without. */
function ruleMatches(dev: Device, pol: NetPolicy, r: PolicyRule, f: PolicyFlow, svcKnown: boolean): boolean | PolicyUnknown {
  const local = f.traffic === 'input' || f.traffic === 'output';
  const g = r.group !== undefined ? pol.filterGroups.find((x) => x.name === r.group) : undefined;
  // (a row without a group, or of a group not defined, filters transit traffic, as before kinds)
  if (g ? !groupApplies(pol, g, f) : local) return false;
  const fwd = orientMatches(dev, pol, r, f, svcKnown, false);
  if (fwd === true || r.dir !== 'BI') return fwd;
  const back = orientMatches(dev, pol, r, f, svcKnown, true);
  if (back === true) return true;
  return fwd === false ? back : back === false ? fwd : fwd;
}

/** A row's action as the engine applies it (undefined: none to apply — an empty field). */
function actionOf(r: PolicyRule): 'accept' | 'deny' | 'reject' | 'inspect' | 'log' | 'redirect' | undefined {
  switch (r.action) {
    case 'ACCEPT':
    case 'ACCEPT_LOG':
      return 'accept';
    case 'DENY':
    case 'DENY_LOG':
      return 'deny';
    case 'REJECT':
    case 'REJECT_LOG':
      return 'reject';
    case 'INSPECT':
      return 'inspect';
    case 'LOG_ONLY':
      return 'log';
    case 'DENY_REDIRECT':
      return 'redirect';
    default:
      return undefined;
  }
}

/**
 * The policy's decision on a flow at a device (see the module comment), or
 * null when the device filters nothing. `svcKnown` false: the protocol and
 * ports are not known (a trace without a service): a decision that depends
 * on them says so instead of guessing.
 */
export function policyDecision(model: Model, dev: Device, f: PolicyFlow, svcKnown = true): PolicyDecision | null {
  const kind = policyKind(model, dev);
  if (!kind) return null;
  const what = svcWhat(f);
  const local = f.traffic === 'input' || f.traffic === 'output';
  // the device's own traffic is filtered only by a group of its kind that holds it (decision 17): none — nothing filters it
  const pol0 = dev.policy;
  const own = local && pol0 && kind === 'explicit' ? localGroups(pol0, f) : [];
  if (local && !own.length) return null;
  if (kind === 'unstated') return { permit: true, text: `${unstatedWhy(dev)}, so its traffic is not evaluated`, kind, byDefault: false, undecidedBy: 'not-evaluated' };
  const pol = dev.policy as NetPolicy;
  const logged: string[] = [];
  const withLog = (d: PolicyDecision): PolicyDecision => (logged.length ? { ...d, logged } : d);
  for (let k = 0; k < pol.rules.length; k++) {
    const r = pol.rules[k];
    const m = ruleMatches(dev, pol, r, f, svcKnown);
    if (m === false) continue;
    const at = policyRuleText(r);
    if (m === 'source-port') return withLog({ permit: true, text: `${dev.id}’s policy decides by the source port at ${at}: the client chooses it at run time — give the Source port in Trace path to decide it; the simulation decides it per packet`, kind, byDefault: false, rule: -(k + 1), ruleId: r.id, undecidedBy: m });
    if (m === 'ext-headers') return withLog({ permit: true, text: `${dev.id}’s policy decides by an IPv6 extension header at ${at}: a static trace knows no packet's headers — the simulation decides it per packet`, kind, byDefault: false, rule: -(k + 1), ruleId: r.id, undecidedBy: m });
    if (m === 'service' || m === 'source') return withLog({ permit: true, text: `${dev.id}’s policy decides by ${m === 'service' ? 'the service' : 'the source address'} at ${at}: give ${m === 'service' ? 'a service' : 'a source'} to evaluate it`, kind, byDefault: false, rule: -(k + 1), ruleId: r.id, undecidedBy: m });
    if (m === 'not-evaluated') return withLog({ permit: true, text: `${dev.id} can't evaluate ${at}, which may match ${what}: ${r.gaps.length ? r.gaps.join('; ') : `whether it came through ${r.ingress}'s tunnel is not known (the peer has no tunnel interface)`} — not evaluated`, kind, byDefault: false, rule: -(k + 1), ruleId: r.id, undecidedBy: m });
    const act = actionOf(r);
    if (act === 'log') {
      logged.push(`${dev.id} logs ${what} (${r.id}, LOG_ONLY)`);
      continue;
    }
    const base = { kind, byDefault: false, rule: k + 1, ruleId: r.id, ruleText: policyRuleText(r) } as const;
    if (r.action && /_LOG$/.test(r.action)) logged.push(`${dev.id} logs ${what} (${r.id}, ${r.action})`);
    if (act === 'redirect') return withLog({ ...base, permit: false, redirect: r.egress, text: `${dev.id} redirects ${what} out of ${r.egress}: ${at}` });
    if (act === 'inspect') return withLog({ ...base, permit: true, inspect: true, text: `${dev.id} passes ${what} for further inspection by the device: ${at} — the inspection is not simulated (reached ≠ allowed)` });
    if (act === 'accept') return withLog({ ...base, permit: true, text: `${dev.id} permits ${what}: ${at}` });
    return withLog({ ...base, permit: false, reject: act === 'reject', text: `${dev.id} ${act === 'reject' ? 'rejects' : 'denies'} ${what}: ${at}` });
  }
  if (local) {
    // the first group that holds it decides by its own default action
    const g = own[0];
    if (g.defaultAction === undefined) return withLog({ permit: true, text: `${dev.id}’s ${g.kind} group ${g.name} has no default action, so its traffic is not evaluated`, kind, byDefault: false, undecidedBy: 'not-evaluated' });
    const ok = g.defaultAction === 'allow';
    return withLog({ permit: ok, text: `${dev.id} ${ok ? 'permits' : 'denies'} ${what} ${f.traffic === 'input' ? 'to itself' : 'it sends'}: no row decides (the default action of its ${g.kind} group ${g.name}, ${g.defaultAction})`, kind, byDefault: true });
  }
  const allow = pol.defaultAction === 'allow';
  return withLog({ permit: allow, text: `${dev.id} ${allow ? 'permits' : 'denies'} ${what}: no row decides (its default action, ${pol.defaultAction})`, kind, byDefault: true });
}

/** Is a decision one that waits for something (a service, a source) or is not evaluated: no decision? */
export function undecided(d: PolicyDecision | null): boolean {
  return !!d && d.undecidedBy !== undefined;
}

/** Is a decision "not evaluated" (a policy not stated, a row that can't be evaluated): passed by the simulation, indeterminate statically. */
export function notEvaluated(d: PolicyDecision | null): boolean {
  return !!d && d.undecidedBy === 'not-evaluated';
}

/** The transport and ports of a relation's protocol ("TCP 443", "UDP 1812/1813"), or none. */
export function relationTransport(model: Model, protocol: string): { proto: string; ports: number[] } | null {
  const p = simProfile(protocolBase(model.protocols, protocol));
  const re = /\b(TCP|UDP)\s+([0-9]{1,5})((?:\s*\/\s*[0-9]{1,5})*)/;
  const m = p ? re.exec(p.proto) : null;
  if (!m) return null;
  const ports = [Number(m[2])].concat((m[3] || '').split('/').map((y) => y.trim()).filter((y) => y).map(Number));
  // (its IPv6 port too, the same transport: RIPng's UDP 521 beside RIPv2's 520)
  const m6 = p && p.proto6 ? re.exec(p.proto6) : null;
  if (m6 && m6[1] === m[1] && ports.indexOf(Number(m6[2])) < 0) ports.push(Number(m6[2]));
  return { proto: m[1].toLowerCase(), ports };
}
