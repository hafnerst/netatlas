/**
 * The profile a relation simulates, and the transport and ports of a
 * profile: one definition for the simulation (analysis/sim) and the static
 * analysis (listeners.ts: the ports a device serves). Pure.
 */
import { lookupProtocol, protocolBase } from '../model/protocols';
import { SimProfile, customProfile, simProfile } from '../model/sim-profiles';
import { NMEA_PROTOCOL } from '../model/gnss';
import { Model, Relation, relationDevices } from '../model/types';

/**
 * The attribute that says which transport and port a service relation's server listens on, when they are not its
 * protocol's ("TCP 6514" for a syslog collector): on the relations made up from a service (implied.ts), and on one kept
 * or created from them.
 */
export const SERVICE_PROTO_ATTR = 'service-proto';
/** The attribute that says which exact address an NTP client asks (its configured upstream). */
export const UPSTREAM_ATTR = 'upstream';

/** "TCP 49", "UDP 5246/5247": a transport and its ports (1-65535), else undefined. */
function transportText(t: string): string | undefined {
  const m = /^(?:TCP|UDP) ([0-9]{1,5}(?:\/[0-9]{1,5}){0,15})$/.exec(t);
  return m && m[1].split('/').every((x) => Number(x) >= 1 && Number(x) <= 65535) ? t : undefined;
}

/** The transport a service relation states ("TCP 49", "UDP 6514"), when it is not its protocol's default; else undefined. */
export function serviceProtoOf(r: Relation): string | undefined {
  const a = r.attrs.find(([k]) => k === SERVICE_PROTO_ATTR);
  return a ? transportText(a[1]) : undefined;
}

/** The address an NTP upstream relation asks (its configured upstream), or undefined for any other relation. */
export function upstreamOf(r: Relation): string | undefined {
  const a = r.attrs.find(([k]) => k === UPSTREAM_ATTR);
  return a ? a[1] : undefined;
}

/**
 * Aliases that differ from their protocol in the transport: IPFIX is UDP 4739 (RFC 7011 §10.3.1; NetFlow v9 is 2055 by convention), sFlow UDP 6343 (sflow.org),
 * TACACS+ is TCP 49 (RFC 8907 §3.1; RADIUS is UDP 1812). Only when the name is the alias, not a definition of the model's own.
 */
const ALIAS_PROTO: { [alias: string]: string } = { ipfix: 'UDP 4739', sflow: 'UDP 6343', tacacs: 'TCP 49', 'tacacs+': 'TCP 49' };
function aliasProto(m: Model, r: Relation, base: string): string | undefined {
  const key = r.protocol.trim().toLowerCase();
  return key !== base && !m.protocols.has(key) ? ALIAS_PROTO[key] : undefined;
}

/** Does a tunnel protocol send to where its peer was last heard from (WireGuard, OpenVPN, L2TP by RFC 2661 §8.1), instead of its configured destination? */
export function followsPeer(base: string): boolean {
  return base === 'wireguard' || base === 'openvpn' || base === 'l2tp';
}

/** The profile a relation's protocol simulates (a custom one for a protocol without a built-in profile). */
export function relationProfile(m: Model, r: Relation): SimProfile {
  const base = protocolBase(m.protocols, r.protocol);
  const p = simProfile(base);
  if (p) {
    // a service relation the simulation makes up from a device's service (TACACS+, a syslog collector's own port): the transport that service listens on
    const own = p.behaviour === 'service' ? serviceProtoOf(r) || aliasProto(m, r, base) : undefined;
    // (position data over UDP is sent by its source, the last endpoint: the consumers listen; over TCP they connect to it)
    if (own && p.id === NMEA_PROTOCOL && own.startsWith('UDP ')) return { ...p, proto: own, fromServer: true, request: p.response, response: undefined };
    return own ? { ...p, proto: own } : p;
  }
  const def = lookupProtocol(m.protocols, r.protocol, r.category);
  const custom = customProfile('custom:' + base, def.label);
  const own = serviceProtoOf(r);
  return own ? { ...custom, proto: own } : custom;
}

/** The transport of a profile ("TCP 443", "UDP 2055 / 4739", "IP 89"): its protocol and its ports. */
export function profileTransport(proto: string): { proto: 'tcp' | 'udp' | 'other'; ports: number[]; num: number } {
  const m = /\b(TCP|UDP)\s+([0-9]{1,5})((?:\s*\/\s*[0-9]{1,5})*)/.exec(proto);
  if (m) {
    const ports = [Number(m[2])];
    for (const x of (m[3] || '').split('/').map((y) => y.trim()).filter((y) => y)) ports.push(Number(x));
    return { proto: m[1] === 'TCP' ? 'tcp' : 'udp', ports, num: m[1] === 'TCP' ? 6 : 17 };
  }
  const ip = /\bIP(?: protocol)?\s+([0-9]{1,3})/.exec(proto);
  return { proto: 'other', ports: [], num: ip ? Number(ip[1]) : 0 };
}

/**
 * The servers of a device's own service relations (it is a client in them), in the order of the relations' ids: a load
 * balancer's pool when it has no backends written, a proxy's upstreams. The simulation and the Edit form both read them here.
 */
export function ownServers(m: Model, dev: string): Array<{ relation: Relation; server: string }> {
  const out: Array<{ relation: Relation; server: string }> = [];
  for (const relation of m.relations.slice().sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))) {
    const devs = relationDevices(relation);
    if (devs.length < 2 || devs[devs.length - 1] === dev || devs.indexOf(dev) < 0) continue;
    const { behaviour } = relationProfile(m, relation);
    if (behaviour === 'service' || behaviour === 'custom') out.push({ relation, server: devs[devs.length - 1] });
  }
  return out;
}
