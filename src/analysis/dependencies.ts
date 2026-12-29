/**
 * Service dependencies, and what a failure does to them. Only what the
 * model configures is a dependency; nothing is inferred about business
 * importance:
 *
 *   application   a client application's configured peer (tcp_client,
 *                 udp_client, udp_sender);
 *   MQTT broker   an MQTT client's configured broker;
 *   DNS           a device's resolvers (`dns_servers:`, or what its DHCP
 *                 scopes give out): it can resolve while one of them works;
 *   DHCP          a DHCP client interface (IPv4, and DHCPv6 on its link) and
 *                 the servers with a scope for a network of its segment: it
 *                 gets new leases while one of them serves it. A server
 *                 serves it on the client's broadcast domain (the segment,
 *                 VLAN by VLAN) with a scope for the network of the
 *                 interface the request arrives at, or through a relay on
 *                 that domain (`dhcp_relay:`) whose address (giaddr) is in
 *                 one of the server's scopes, when the relay's unicast to the
 *                 server passes the path, the modeled policy and the
 *                 server's listener (UDP 67), and the answer's path back to
 *                 the relay passes too. Every server, relay and target is
 *                 tried before it is unavailable; a server reachable without
 *                 a relevant scope is no provider. DHCPv6 has no relay in
 *                 the supported model: on the client's link only. Losing
 *                 them stops new assignments and renewals; leases already
 *                 given last until they end (the scope's lease time);
 *   NTP, PTP      a device's timing source path, one per method it is
 *                 configured for (analysis/timing.ts): a PTP source path,
 *                 an NTP source chain to a modeled reference;
 *   reference     a PTP or NTP time source that states what disciplines
 *                 it: one of its references (reference.ts). It is
 *                 unavailable as soon as none is usable, also while the
 *                 clock holds its time: the text says for how long;
 *   position      a device that receives navigation data on a port or by
 *                 an NMEA relation: a receiver with satellites behind one
 *                 of them (reference.ts); over IP the communication check
 *                 of the relation has to pass too;
 *   syslog, AAA   the senders of a syslog collector, the clients of an AAA
 *                 server: the services' own lists and the devices whose
 *                 settings name them (service-clients.ts), each once.
 *
 * A dependency is evaluated by communication checks (the source to the
 * provider's service): available, unavailable, or not determinable. Under a
 * failure, the comparison with the same baseline says what becomes
 * unavailable, what stays available through an alternative (another server,
 * another path), what is degraded (only some evaluated paths reach), and
 * what can't be determined. Static: no convergence or recovery time is
 * claimed. Pure and deterministic.
 */
import { appProfile } from '../model/applications';
import { Model, Relation, deviceInterfaces } from '../model/types';
import { linkNetworks } from '../model/derive';
import { referenceLabel } from '../model/gnss';
import { CommCheck, CommRequest, LAYER_LABEL, checkCommunication } from './communication';
import { addressOwner, resolversOf } from './names';
import { Verdict } from './result';
import { RoutingCtx } from './routing';
import { segmentInfo, segmentOf } from './scope';
import { IpAddr, IpPrefix, parseAddress, parsePrefix } from '../model/ip';
import { formatAddr, inPrefix } from './ipmath';
import { PROXIED_PORTS, proxyOf } from './proxy';
import { ClientService, aaaProtocol, collectorAt, managementEnds, ntpUpstreams, serviceClients } from './service-clients';
import { clockReference, timingSource } from './timing';
import { PositionState, isPositionConsumer, positionState, referencesOf } from './reference';
import { profileTransport, relationProfile } from './relation-profile';
import { Hop, pathRefs } from './trace';

export type DepKind = 'application' | 'mqtt' | 'dns' | 'dhcp' | 'timing' | 'reference' | 'position' | 'proxy' | 'syslog' | 'aaa';

export const DEP_LABEL: { [k in DepKind]: string } = {
  application: 'Application peer',
  mqtt: 'MQTT broker',
  dns: 'Name resolution',
  dhcp: 'DHCP',
  timing: 'Timing source',
  reference: 'Clock reference',
  position: 'Position source',
  proxy: 'Proxy',
  syslog: 'Syslog collector',
  aaa: 'AAA server',
};

/** One way a dependency can be met (any one of them is enough). */
export interface DepOption {
  /** the providing device (none: outside the model) */
  provider?: string;
  /** the check of this option (a communication check); none for DHCP and timing, which have their own */
  request?: CommRequest;
  /** "srv-dns (10.0.0.53)" */
  text: string;
}

export interface ServiceDependency {
  /** stable: kind, consumer and what it depends on */
  key: string;
  kind: DepKind;
  /** the device that depends */
  consumer: string;
  /** the object of the consumer (its application, its interface) */
  consumerRef: string;
  /** "hmi/poll → plc/registers" */
  text: string;
  options: DepOption[];
  /** what it means when the dependency is unavailable */
  consequence: string;
  /** DHCP: the address family (4: DHCP, 6: DHCPv6) */
  family?: 4 | 6;
  /** timing and reference: the method or service (each is a dependency of its own) */
  method?: 'ptp' | 'ntp';
}

const cmp = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);

/**
 * What a client asks a server: the server's service, from the client. A Security gateway or an IDS/IPS that names the
 * server in its settings asks the address named there, from its management interface (service-clients.ts).
 */
function serviceRequest(model: Model, client: string, service: Exclude<ClientService, 'ntp'>, server: string): CommRequest {
  const m = managementEnds(model, client, service, server);
  if (!m) return { from: client, to: `${server}/${service}` };
  const log = collectorAt(model, server);
  const at = service === 'aaa' ? (aaaProtocol(model, server) === 'tacacs' ? 'tcp/49' : 'udp/1812') : log ? `${log.proto}/${log.port}` : 'udp/514';
  return { from: m.iface !== undefined ? `${client}:${m.iface}` : client, to: m.address, service: at };
}

/** Every dependency the model configures, sorted by kind and consumer. */
export function serviceDependencies(model: Model): ServiceDependency[] {
  const out: ServiceDependency[] = [];
  for (const d of model.devices) {
    // applications: a client's peer, an MQTT client's broker
    for (const a of d.applications || []) {
      const p = appProfile(a.profile);
      if (!p || !p.client) continue;
      if (p.id === 'mqtt_client') {
        if (!a.broker) continue;
        out.push({ key: `mqtt:${d.id}/${a.id}`, kind: 'mqtt', consumer: d.id, consumerRef: 'device:' + d.id, text: `${d.id}/${a.id} → broker ${a.broker}`, options: [{ provider: a.broker, request: { from: `${d.id}/${a.id}` }, text: a.broker }], consequence: `${d.id}/${a.id} can’t publish or subscribe: no connection to its broker ${a.broker}` });
      } else if (a.peer) {
        out.push({ key: `app:${d.id}/${a.id}`, kind: 'application', consumer: d.id, consumerRef: 'device:' + d.id, text: `${d.id}/${a.id} → ${a.peer}`, options: [{ provider: a.peer.indexOf('/') > 0 ? a.peer.slice(0, a.peer.indexOf('/')) : addressOwner(model, a.peer) || (model.index.devices.has(a.peer) ? a.peer : undefined), request: { from: `${d.id}/${a.id}` }, text: a.peer }], consequence: `${d.id}/${a.id} can’t reach its peer ${a.peer}` });
      }
    }
    // name resolution: any of its resolvers
    const rs = resolversOf(model, d.id);
    if (rs.length) {
      const opts: DepOption[] = rs.map((r) => {
        const o = addressOwner(model, r.address);
        return o ? { provider: o, request: { from: d.id, to: r.address, service: 'udp/53' }, text: `${o} (${r.address})` } : { text: `${r.address} (outside the model)` };
      });
      out.push({ key: `dns:${d.id}`, kind: 'dns', consumer: d.id, consumerRef: 'device:' + d.id, text: `${d.id} resolves names with ${opts.map((o) => o.text).join(' or ')}`, options: opts, consequence: `${d.id} can’t resolve host names (applications that use names fail before they connect)` });
    }
    // DHCP: each client interface and the servers of its network's scopes
    for (const i of deviceInterfaces(d)) {
      for (const fam of [4, 6] as Array<4 | 6>) {
        if (fam === 4 ? !i.dhcp : i.ipv6 !== 'dhcpv6' && i.ipv6 !== 'slaac_dhcpv6') continue;
        const servers = dhcpServers(model, d.id, i.id, fam);
        if (!servers.length) continue;
        const proto = fam === 4 ? 'DHCP' : 'DHCPv6';
        out.push({ key: `${fam === 4 ? 'dhcp' : 'dhcp6'}:${d.id}:${i.id}`, kind: 'dhcp', consumer: d.id, consumerRef: `iface:${d.id}:${i.id}`, family: fam, text: `${d.id}:${i.id} gets its ${fam === 4 ? 'IPv4' : 'IPv6'} address by ${proto} from ${servers.map((x) => x.server).join(' or ')}`, options: servers.map((x) => ({ provider: x.server, text: `${x.server} (scope${x.networks.length === 1 ? '' : 's'} of ${x.networks.join(', ')}${x.lease ? ', lease ' + x.lease : ''})` })), consequence: `new ${proto} assignments and renewals for ${d.id}:${i.id} are unavailable; an address already leased stays until its lease ends${servers[0].lease ? ' (' + servers[0].lease + ')' : ''}` });
      }
    }
    // timing: a PTP clock's or an NTP client's source path
    const svc = d.appServices;
    const ptp = svc ? svc.get('ptp') : undefined;
    // (a clock that may become the grandmaster is a source, not a dependant: only receivers and boundary clocks depend)
    const ptpOrdinary = !!ptp && (ptp.values.clock === 'boundary' || (ptp.values.clock === 'ordinary' && ptp.values.role === 'receiver_only'));
    const ntpUp = ntpUpstreams(model, d.id).length > 0;
    // (each method it is configured for is a dependency of its own: NTP is never hidden behind PTP, no precedence between them is inferred)
    if (ptpOrdinary) out.push({ key: `timing-ptp:${d.id}`, kind: 'timing', method: 'ptp', consumer: d.id, consumerRef: 'device:' + d.id, text: `${d.id} takes its time by PTP`, options: [{ text: 'a compatible PTP source' }], consequence: `${d.id} has no compatible PTP source path: its clock is not disciplined by PTP (holdover is not modeled)` });
    if (ntpUp) out.push({ key: `timing-ntp:${d.id}`, kind: 'timing', method: 'ntp', consumer: d.id, consumerRef: 'device:' + d.id, text: `${d.id} takes its time by NTP`, options: [{ text: 'its NTP upstreams' }], consequence: `${d.id} has no valid NTP source chain: its clock is not disciplined by NTP` });
    // what disciplines a time source, and where a position comes from (reference.ts)
    for (const method of ['ptp', 'ntp'] as const) {
      if (!referencesOf(model, d.id, method).some((r) => r.kind !== 'free_running')) continue;
      const st = clockReference(model, d.id, method);
      if (!st) continue;
      const name = method.toUpperCase();
      const options = st.inputs.map((x): DepOption => {
        const text = `${referenceLabel(x.kind)}${x.via !== undefined ? ` at ${x.via}` : ''}`;
        return x.source !== undefined && x.source !== d.id ? { provider: x.source, text: `${text} (${x.source})` } : { text };
      });
      out.push({ key: `reference-${method}:${d.id}`, kind: 'reference', method, consumer: d.id, consumerRef: 'device:' + d.id, text: `${d.id} (${name}) is disciplined by ${options.map((o) => o.text).join(' or ')}`, options, consequence: `${d.id} loses what disciplines its ${name} time` });
    }
    const pos = positionState(model, d.id);
    if (pos) {
      const options = pos.inputs.map((x): DepOption => (x.source !== undefined ? { provider: x.source, text: `${x.source} (${x.id})` } : { text: x.id }));
      out.push({ key: `position:${d.id}`, kind: 'position', consumer: d.id, consumerRef: 'device:' + d.id, text: `${d.id} takes its position from ${options.map((o) => o.text).join(' or ')}`, options, consequence: `${d.id} has no position` });
    }
    // a forward proxy's clients and its parent; what a reverse proxy publishes (proxy.ts)
    const px = proxyOf(d);
    const tcp = (from: string, to: string, port: number): CommRequest => ({ from, to, service: `tcp/${port}` });
    if (px && px.listener !== undefined) {
      const at = px.listener;
      for (const c of Array.from(new Set(px.clients)).sort(cmp)) {
        if (c !== d.id) out.push({ key: `proxy:${c}>${d.id}`, kind: 'proxy', consumer: c, consumerRef: 'device:' + c, text: `${c} opens web connections through ${d.id}`, options: [{ provider: d.id, request: tcp(c, d.id, at), text: d.id }], consequence: `${c} opens no web connection (TCP ${PROXIED_PORTS.join(', ')})` });
      }
    }
    if (px && px.parent) {
      const at = formatAddr(px.parent.address);
      const o = addressOwner(model, at);
      out.push({ key: `proxy-parent:${d.id}`, kind: 'proxy', consumer: d.id, consumerRef: 'device:' + d.id, text: `${d.id} passes its clients’ connections to its parent proxy ${at}`, options: [o ? { provider: o, request: tcp(d.id, at, px.parent.port), text: `${o} (${at})` } : { text: `${at} (outside the model)` }], consequence: `the clients of ${d.id} open no web connection` });
    }
    for (const x of px ? px.published : []) {
      const at = x.address ? formatAddr(x.address) : undefined;
      const o = at ? addressOwner(model, at) : undefined;
      const options: DepOption[] = at ? [o ? { provider: o, request: tcp(d.id, at, x.serverPort), text: `${o} (${at})` } : { text: `${at} (outside the model)` }] : x.servers.map((s) => ({ provider: s, request: tcp(d.id, s, x.serverPort), text: s }));
      if (options.length) out.push({ key: `proxy-published:${d.id}:${x.port}`, kind: 'proxy', consumer: d.id, consumerRef: 'device:' + d.id, text: `${d.id} publishes ${x.name || `port ${x.port}`} from ${options.map((y) => y.text).join(' or ')}`, options, consequence: `${d.id} answers port ${x.port} with an error` });
    }
    // syslog senders, AAA clients (service-clients.ts)
    for (const { client: s } of serviceClients(model, d.id, 'syslog')) {
      out.push({ key: `syslog:${s}>${d.id}`, kind: 'syslog', consumer: s, consumerRef: 'device:' + s, text: `${s} logs to ${d.id}`, options: [{ provider: d.id, request: serviceRequest(model, s, 'syslog', d.id), text: d.id }], consequence: `${s}’s log messages to ${d.id} are lost` });
    }
    for (const { client: s } of serviceClients(model, d.id, 'aaa')) {
      out.push({ key: `aaa:${s}>${d.id}`, kind: 'aaa', consumer: s, consumerRef: 'device:' + s, text: `${s} authenticates against ${d.id}`, options: [{ provider: d.id, request: serviceRequest(model, s, 'aaa', d.id), text: d.id }], consequence: `${s} can’t authenticate against ${d.id} (logins that need it fail)` });
    }
  }
  const order: DepKind[] = ['application', 'mqtt', 'dns', 'dhcp', 'timing', 'reference', 'position', 'proxy', 'syslog', 'aaa'];
  return out.sort((a, b) => order.indexOf(a.kind) - order.indexOf(b.kind) || cmp(a.consumer, b.consumer) || cmp(a.key, b.key));
}

/** A DHCP server's scopes of one family: their networks (prefix, id) and lease time. */
function scopesOf(model: Model, srv: string, fam: 4 | 6): Array<{ id: string; net: IpPrefix; lease?: number }> {
  const d = model.index.devices.get(srv);
  const dh = d && d.netServices ? d.netServices.dhcp : undefined;
  const out: Array<{ id: string; net: IpPrefix; lease?: number }> = [];
  for (const sc of dh ? dh.scopes : []) {
    const n = sc.network ? model.index.networks.get(sc.network) : undefined;
    const p = n && n.cidr ? parsePrefix(n.cidr) : null;
    if (p && p.version === fam) out.push({ id: n ? n.id : '', net: p, lease: sc.lease });
  }
  return out;
}

const leaseText = (ms: number): string => (ms >= 86400000 && ms % 86400000 === 0 ? `${ms / 86400000} d` : ms >= 3600000 ? `${Math.round(ms / 3600000)} h` : `${Math.round(ms / 60000)} min`);

/** The addresses of a family on an interface, as written. */
function addrsOf(model: Model, dev: string, iface: string, fam: 4 | 6): IpAddr[] {
  const i = model.index.interfaces.get(dev + ':' + iface);
  const out: IpAddr[] = [];
  for (const t of i ? i.addresses : []) {
    const a = parseAddress(t.split('/')[0]);
    if (a && a.version === fam) out.push(a);
  }
  return out;
}

/**
 * The DHCP servers that may serve a client interface: those with a scope
 * of the family for a network of its segment (an address of the segment's
 * interfaces in it: a local server's, a relay's), or of the networks its
 * cable carries. A server with no such scope is no candidate, however
 * reachable it is.
 */
function dhcpServers(model: Model, dev: string, iface: string, fam: 4 | 6): Array<{ server: string; networks: string[]; lease?: string }> {
  const seg = segmentOf(model, dev, iface);
  const lid = model.index.ifaceLink.get(dev + ':' + iface);
  const l = lid ? model.index.links.get(lid) : undefined;
  const nets = new Set<string>(l ? linkNetworks(model, l) : []);
  const segAddrs: IpAddr[] = [];
  for (const k of seg ? Array.from(seg) : []) {
    const [d, i] = [k.slice(0, k.indexOf(':')), k.slice(k.indexOf(':') + 1)];
    segAddrs.push(...addrsOf(model, d, i, fam));
  }
  const out: Array<{ server: string; networks: string[]; lease?: string }> = [];
  for (const srv of model.devices) {
    const scopes = scopesOf(model, srv.id, fam).filter((x) => nets.has(x.id) || segAddrs.some((a) => inPrefix(x.net, a)));
    if (!scopes.length) continue;
    const x: { server: string; networks: string[]; lease?: string } = { server: srv.id, networks: Array.from(new Set(scopes.map((c) => c.id))) };
    if (scopes[0].lease) x.lease = leaseText(scopes[0].lease);
    out.push(x);
  }
  return out.sort((p, q) => cmp(p.server, q.server));
}

/** The state of a dependency in one state of the model. */
export interface DepState {
  verdict: Verdict;
  /** the option that meets it (its index), when one does */
  via?: number;
  text: string;
  /** what its evaluation touched (devices, cables, relations …): a failure that touches none of it leaves it as it is */
  refs: Set<string>;
  /** the way it is met, as a signature (the option, the devices of its path): another way under a failure is an alternative */
  way?: string;
  /** the consumer itself is down in this state */
  consumerDown?: boolean;
  /** where the way that meets it is not drawn in the model: the interface without a cable, and the trace's note about it */
  undrawn?: Array<{ iface: string; text: string }>;
}

/** The hops of a check's paths (what it needs first included) whose way is not drawn, each interface once. */
function undrawnOf(c: CommCheck): Array<{ iface: string; text: string }> {
  const out = new Map<string, { iface: string; text: string }>();
  const walk = (hops: Hop[]): void => {
    for (const h of hops) {
      if (h.undrawn && !out.has(h.undrawn.text)) out.set(h.undrawn.text, h.undrawn);
      if (h.underlay) walk(h.underlay.hops);
    }
  };
  for (const x of [c, ...c.legs.map((g) => g.check)]) for (const p of x.trace ? x.trace.paths : []) walk(p.hops);
  return Array.from(out.values());
}

/**
 * Evaluate a dependency: the first option that is available (in the
 * options' order); else partial, indeterminate or unavailable, in that order
 * of the options' outcomes. `down` is the failure's set of down devices.
 */
export function evaluateDependency(model: Model, dep: ServiceDependency, ctx: RoutingCtx = {}, devDown: (d: string) => boolean = () => false): DepState {
  const refs = new Set<string>();
  if (devDown(dep.consumer)) return { verdict: 'indeterminate', text: `${dep.consumer} itself is down`, refs, consumerDown: true };
  const outcomes: Array<{ v: Verdict; text: string; undrawn?: Array<{ iface: string; text: string }> }> = [];
  if (dep.kind === 'timing') {
    const t = timingSource(model, dep.consumer, ctx, dep.method || 'either');
    if (t) t.refs.forEach((r) => refs.add(r));
    for (const d of t ? t.chain : []) refs.add('device:' + d);
    return { verdict: t ? t.verdict : 'unsupported', via: t && t.verdict === 'satisfied' ? 0 : undefined, text: t ? t.text : 'no timing configuration', refs, way: t ? t.chain.join('<') : undefined };
  }
  if (dep.kind === 'reference') {
    const st = clockReference(model, dep.consumer, dep.method || 'ptp', ctx);
    if (!st) return { verdict: 'unsupported', text: 'no reference is stated', refs };
    st.refs.forEach((r) => refs.add(r));
    return st.mode === 'locked' ? { verdict: 'satisfied', via: st.using, text: st.text, refs, way: String(st.using) } : { verdict: 'violated', text: st.text, refs };
  }
  if (dep.kind === 'position') {
    const { state: st, unsure } = positionUnder(model, dep.consumer, ctx, refs);
    if (!st) return { verdict: 'unsupported', text: 'it needs no position', refs };
    st.refs.forEach((r) => refs.add(r));
    return st.fix ? { verdict: 'satisfied', via: st.using, text: st.text, refs, way: String(st.using) } : { verdict: unsure ? 'indeterminate' : 'violated', text: unsure ? `${st.text} (${unsure})` : st.text, refs };
  }
  for (let k = 0; k < dep.options.length; k++) {
    const o = dep.options[k];
    if (o.provider) refs.add('device:' + o.provider);
    if (dep.kind === 'dhcp') {
      const r = dhcpReach(model, dep, o, ctx, devDown);
      r.refs.forEach((x) => refs.add(x));
      if (r.verdict === 'satisfied') return { verdict: 'satisfied', via: k, text: r.text, refs, way: `${k}|${r.way}` };
      outcomes.push({ v: r.verdict, text: r.text });
      continue;
    }
    if (!o.request) {
      outcomes.push({ v: 'beyond', text: `${o.text}: outside the model` });
      continue;
    }
    if (o.provider && devDown(o.provider)) {
      outcomes.push({ v: 'violated', text: `${o.provider} is down` });
      continue;
    }
    // (depth 0: a host name's DNS query is checked too, under the same failure)
    const c: CommCheck = checkCommunication(model, o.request, null, 'Service dependencies', 0, ctx);
    if (c.trace) for (const p of c.trace.paths) pathRefs(p).forEach((x) => refs.add(x));
    // (what it needs first: a host name's DNS query, and the objects of every layer)
    for (const g of c.legs) if (g.check.trace) for (const p of g.check.trace.paths) pathRefs(p).forEach((x) => refs.add(x));
    for (const l of c.layers) for (const r of l.refs) refs.add(r);
    if (c.verdict === 'satisfied') {
      const st: DepState = { verdict: 'satisfied', via: k, text: `${o.text}: ${c.headline}`, refs, way: `${k}|${c.trace && c.trace.paths[0] ? c.trace.paths[0].hops.map((h) => h.device + (h.l2.length ? '(' + h.l2.join(',') + ')' : '')).join('>') : ''}` };
      return st;
    }
    const undrawn = undrawnOf(c);
    outcomes.push({ v: c.verdict, text: `${o.text}: ${c.headline}`, ...(undrawn.length ? { undrawn } : {}) });
  }
  const pick = (v: Verdict): (typeof outcomes)[number] | undefined => outcomes.find((x) => x.v === v);
  const best = pick('partial') || pick('indeterminate') || pick('beyond') || pick('unsupported') || outcomes[0];
  return { verdict: best ? best.v : 'indeterminate', text: outcomes.map((x) => x.text).join('; '), refs, ...(best && best.undrawn ? { undrawn: best.undrawn } : {}) };
}

/**
 * A consumer's position in one state of the model (reference.ts), its NMEA relations checked as communications: TCP from
 * the consumer to the source, UDP from the source to the consumer. `unsure`: why one of them can't be determined.
 */
export function positionUnder(model: Model, dev: string, ctx: RoutingCtx = {}, refs: Set<string> = new Set()): { state: PositionState | null; unsure: string } {
  let unsure = '';
  if (!isPositionConsumer(model, dev)) return { state: null, unsure };
  const reach = (r: Relation, consumer: string, source: string): boolean => {
    if (ctx.relUp && !ctx.relUp(r.id)) return false;
    const prof = relationProfile(model, r);
    const t = profileTransport(prof.proto);
    const end = (d: string): string => {
      const e = r.endpoints.find((x) => x.device === d);
      return e && e.iface !== undefined ? `${d}:${e.iface}` : d;
    };
    const [from, to] = prof.fromServer ? [end(source), end(consumer)] : [end(consumer), end(source)];
    const c = checkCommunication(model, { from, to, service: `${t.proto}/${t.ports[0]}`, ...(t.proto === 'udp' ? { oneWay: true } : {}) }, null, 'Service dependencies', 1, ctx);
    if (c.trace) for (const p of c.trace.paths) pathRefs(p).forEach((x) => refs.add(x));
    for (const l of c.layers) for (const x of l.refs) refs.add(x);
    if (c.verdict === 'indeterminate' || c.verdict === 'beyond' || c.verdict === 'unsupported') unsure = unsure || `${r.id}: ${c.headline}`;
    return c.verdict === 'satisfied' || c.verdict === 'partial';
  };
  const state = positionState(model, dev, ctx.lost, { reach });
  return { state, unsure };
}

/**
 * Does a DHCP server serve a client interface (see the module comment):
 * on the client's broadcast domain with a scope for the receiving
 * interface's network, or through any relay there. Every way is tried;
 * what each failed one lacks is kept as evidence.
 */
function dhcpReach(model: Model, dep: ServiceDependency, o: DepOption, ctx: RoutingCtx, devDown: (d: string) => boolean): { verdict: Verdict; text: string; refs: Set<string>; way?: string } {
  const refs = new Set<string>();
  const srv = o.provider as string;
  const fam = dep.family || 4;
  if (devDown(srv)) return { verdict: 'violated', text: `${srv} is down`, refs };
  const ifaceRef = dep.consumerRef.slice('iface:'.length);
  const dev = ifaceRef.slice(0, ifaceRef.indexOf(':'));
  const iface = ifaceRef.slice(ifaceRef.indexOf(':') + 1);
  if (ctx.up && !ctx.up(dev, iface)) return { verdict: 'violated', text: `${dev}:${iface} is down`, refs };
  const si = segmentInfo(model, dev, iface, undefined, ctx);
  if (!si.members) return { verdict: 'indeterminate', text: si.unknown || `the segment of ${dev}:${iface} is not known`, refs };
  const seg = si.members;
  seg.forEach((k) => refs.add('iface:' + k));
  const scopes = scopesOf(model, srv, fam);
  const scopeFor = (a: IpAddr): { id: string } | undefined => scopes.find((x) => inPrefix(x.net, a));
  const evidence: string[] = [];
  let unsure = '';
  // on the segment: an interface of the server there, up, with a scope for its network
  const sd = model.index.devices.get(srv);
  for (const i of sd ? deviceInterfaces(sd) : []) {
    if (!seg.has(srv + ':' + i.id) || (ctx.up && !ctx.up(srv, i.id))) continue;
    const at = addrsOf(model, srv, i.id, fam).find((a) => !!scopeFor(a));
    if (at) return { verdict: 'satisfied', text: `${srv}:${i.id} is on the broadcast domain of ${dev}:${iface}${si.vlan ? ' (VLAN ' + si.vlan + ')' : ''} with a scope for ${(scopeFor(at) as { id: string }).id}`, refs, way: 'segment ' + srv + ':' + i.id };
    evidence.push(`${srv}:${i.id} is on the broadcast domain but has no ${fam === 4 ? 'DHCP' : 'DHCPv6'} scope for its network`);
  }
  if (fam === 6) {
    evidence.push(`DHCPv6 relays are not part of the supported model: a server serves the clients on its own link only`);
    return { verdict: 'violated', text: `${srv} is not on the link of ${dev}:${iface} with a DHCPv6 scope for it. ${evidence.join('; ')}`, refs };
  }
  // a relay on the segment: every relay interface, every target of this server
  const srvAddrs = sd ? deviceInterfaces(sd).flatMap((i) => i.addresses.map((a) => a.split('/')[0])) : [];
  for (const k of Array.from(seg).sort()) {
    const rd = k.slice(0, k.indexOf(':'));
    const ri = k.slice(k.indexOf(':') + 1);
    const i = model.index.interfaces.get(k);
    if (!i || !i.dhcpRelay) continue;
    if (devDown(rd) || (ctx.up && !ctx.up(rd, ri))) {
      evidence.push(`the relay ${k} is down`);
      continue;
    }
    const giaddr = addrsOf(model, rd, ri, 4)[0];
    for (const target of i.dhcpRelay.filter((x) => srvAddrs.indexOf(x) >= 0)) {
      if (!giaddr) {
        evidence.push(`the relay ${k} has no IPv4 address to relay from`);
        continue;
      }
      const sc = scopeFor(giaddr);
      if (!sc) {
        evidence.push(`the relay ${k} forwards to ${srv} (${target}), which has no scope for the relay’s network (giaddr ${formatAddr(giaddr)})`);
        continue;
      }
      // the relay's unicast to the server: path, policy, the server's listener
      const fwd = checkCommunication(model, { from: k, to: target, service: 'udp/67', oneWay: true }, null, 'Service dependencies', 1, ctx);
      if (fwd.trace) for (const p of fwd.trace.paths) pathRefs(p).forEach((x) => refs.add(x));
      for (const l of fwd.layers) for (const r of l.refs) refs.add(r);
      if (fwd.verdict !== 'satisfied') {
        // (a policy that stops it is the reason, not the path it stops)
        const bad = fwd.layers.find((l) => l.id === 'policy' && l.verdict !== 'satisfied') || fwd.layers.find((l) => l.verdict !== 'satisfied' && l.id !== 'runtime');
        if (fwd.verdict === 'indeterminate' || fwd.verdict === 'beyond') unsure = unsure || `the relay ${k} to ${srv} (${target}): ${bad ? bad.text : fwd.headline}`;
        evidence.push(`the relay ${k} to ${srv} (${target}): ${bad ? `${LAYER_LABEL[bad.id]}: ${bad.text}` : fwd.headline}`);
        continue;
      }
      // the answer back to the relay (giaddr, UDP 67): path and policy (a relay is no listener of its own)
      const back = checkCommunication(model, { from: srv, to: formatAddr(giaddr), service: 'udp/67', oneWay: true }, null, 'Service dependencies', 1, ctx);
      if (back.trace) for (const p of back.trace.paths) pathRefs(p).forEach((x) => refs.add(x));
      const bad = back.layers.find((l) => l.id === 'policy' && l.verdict !== 'satisfied') || back.layers.find((l) => (l.id === 'path' || l.id === 'address') && l.verdict !== 'satisfied');
      if (bad) {
        if (bad.verdict === 'indeterminate' || bad.verdict === 'beyond') unsure = unsure || `${srv}’s answer to the relay ${k}: ${bad.text}`;
        evidence.push(`${srv}’s answer to the relay ${k} (${formatAddr(giaddr)}): ${LAYER_LABEL[bad.id]}: ${bad.text}`);
        continue;
      }
      return { verdict: 'satisfied', text: `the relay ${k} forwards to ${srv} (${target}, scope ${sc.id}): the path, the modeled policy and the listener pass both ways`, refs, way: 'relay ' + k + '>' + target };
    }
  }
  if (!evidence.length) evidence.push(`${srv} is not on the broadcast domain of ${dev}:${iface}${si.vlan ? ' (VLAN ' + si.vlan + ')' : ''}, and no relay there forwards to it`);
  return { verdict: unsure ? 'indeterminate' : 'violated', text: evidence.join('; '), refs };
}

/** How a dependency fares under a failure, against the same baseline. */
export type DepChangeKind = 'unavailable' | 'alternative' | 'degraded' | 'unchanged' | 'indeterminate' | 'consumer-down' | 'not-before';

export const DEP_CHANGE_TEXT: { [k in DepChangeKind]: string } = {
  unavailable: 'Becomes unavailable',
  alternative: 'Available through an alternative',
  degraded: 'Degraded',
  unchanged: 'Unaffected',
  indeterminate: 'Cannot be determined',
  'consumer-down': 'Its consumer fails',
  'not-before': 'Not available before the failure',
};

export interface DepChange {
  dep: ServiceDependency;
  before: DepState;
  after: DepState;
  change: DepChangeKind;
  /** in words: why */
  text: string;
}

/** The baseline of the dependencies: each one's state in the configured model. */
export function dependencyBaseline(model: Model, deps: ServiceDependency[]): Map<string, DepState> {
  const out = new Map<string, DepState>();
  for (const d of deps) out.set(d.key, evaluateDependency(model, d));
  return out;
}

/**
 * Compare each dependency under a failure with its baseline. Only what the
 * failure can touch is evaluated again: a dependency whose evaluation
 * touched nothing that failed keeps its state (a failure only takes things
 * away). `hit` holds the refs the failure takes down or degrades.
 */
export function compareDependencies(model: Model, deps: ServiceDependency[], baseline: Map<string, DepState>, ctx: RoutingCtx, hit: Set<string>, devDown: (d: string) => boolean): DepChange[] {
  const out: DepChange[] = [];
  for (const d of deps) {
    const before = baseline.get(d.key) || evaluateDependency(model, d);
    // (a timing path runs over segments whose every cable is not in its evidence: always evaluated again)
    const chain = d.kind === 'timing' || d.kind === 'reference' || d.kind === 'position';
    const touched = chain || devDown(d.consumer) || Array.from(before.refs).some((r) => hit.has(r)) || d.options.some((o) => !!o.provider && hit.has('device:' + o.provider));
    if (!touched) {
      out.push({ dep: d, before, after: before, change: before.verdict === 'satisfied' ? 'unchanged' : before.verdict === 'violated' ? 'not-before' : 'indeterminate', text: before.verdict === 'satisfied' || before.verdict === 'violated' ? before.text : 'not determinable, before the failure too: ' + before.text });
      continue;
    }
    const after = evaluateDependency(model, d, ctx, devDown);
    let change: DepChangeKind;
    if (after.consumerDown) change = 'consumer-down';
    else if (before.verdict === 'violated') change = 'not-before';
    // (a time source already without its reference, and nothing about it changed)
    else if (chain && before.verdict === 'partial' && after.verdict === 'partial' && before.text === after.text) change = 'unchanged';
    // (not determinable before, but a provider that is gone makes it unavailable whatever the rest was)
    else if (before.verdict !== 'satisfied') change = after.verdict === 'violated' ? 'unavailable' : 'indeterminate';
    else if (after.verdict === 'satisfied') change = after.via !== before.via || after.way !== before.way ? 'alternative' : 'unchanged';
    else if (after.verdict === 'partial') change = 'degraded';
    else if (after.verdict === 'violated') change = 'unavailable';
    else change = 'indeterminate';
    const text = change === 'alternative' ? `still available: ${after.text}${after.via !== before.via ? ` (before: ${d.options[before.via as number] ? d.options[before.via as number].text : ''})` : ''}` : change === 'unavailable' ? `${d.consequence}. ${after.text}` : after.text;
    out.push({ dep: d, before, after, change, text });
  }
  const rank: DepChangeKind[] = ['unavailable', 'degraded', 'indeterminate', 'alternative', 'consumer-down', 'not-before', 'unchanged'];
  return out.sort((a, b) => rank.indexOf(a.change) - rank.indexOf(b.change) || cmp(a.dep.key, b.dep.key));
}
