/**
 * Who uses a device's AAA, syslog or NTP service, from both places the model can say it, read as one: the service's
 * own list on the server (`services.aaa.clients`, `services.syslog.senders`; NTP: the client's `services.ntp.upstreams`)
 * and the client's device settings (`aaa.servers`, `logging.syslog_servers`, `logging.ntp_servers`, profiles
 * included). The simulation (implied.ts, sim/ntp.ts), the dependencies, the timing chains, the checks
 * and the server's card all read this one definition.
 *
 * A host in a setting is a device by an address one of its interfaces has, exactly; or by a name: its `hostname` or
 * one of its `dns_names` (any case), never its id or label. Anything else is outside the model and means nothing here.
 * A host that several devices have is left to the caller's `owner` (the simulation knows which one the client reaches),
 * else to nobody. A feature the settings turn off (`aaa.enabled: false` …) names no server. An AAA entry for the
 * other protocol than the server speaks makes no client (a check says so). Pure; the host index is cached per model.
 *
 * A Security gateway and an IDS/IPS ask the servers their settings name by a management interface only: never through a
 * security domain or a data port, whatever their routes say (`managementRefusal`, `managementEnds`). The path tracer
 * and the simulation both ask these two, so they agree.
 */
import { capabilities } from '../model/capabilities';
import { subinterfaceParent } from '../model/derive';
import { dnsNameKey } from '../model/dns';
import { IpAddr, addrKey, parseAddress } from '../model/ip';
import { compareNames } from '../model/order';
import { ServiceSource, statedSource } from '../model/service-sources';
import { SettingDef, SettingsDevice, SettingsModel, SettingRow, SYSLOG_PORTS, catalogSetting, hostKey, hostRows, lookupFor, settingsClass, syslogTarget, toggleState } from '../model/settings-catalog';
import { Device, Model, deviceInterfaces } from '../model/types';
import { compareAddr, formatAddr, inPrefix } from './ipmath';
import { NTS_PORT, syslogListener } from './listeners';
import { connectedIn, lookup } from './routing';

export type ClientService = 'aaa' | 'syslog' | 'ntp';

/** Which device an address that several devices have is, seen from a client (null: can't be told). */
export type OwnerOf = (client: string, address: string, vrf?: string) => string | null;

const nobody: OwnerOf = () => null;

/** The setting that names each service's servers, and the feature it belongs to. */
export const SERVER_SETTING: { readonly [k in ClientService]: { setting: string; feature: string } } = {
  aaa: { setting: 'aaa.servers', feature: 'aaa.enabled' },
  syslog: { setting: 'logging.syslog_servers', feature: 'logging.syslog' },
  ntp: { setting: 'logging.ntp_servers', feature: 'logging.ntp' },
};

/** A server a device's settings name. */
export interface NamedServer {
  service: ClientService;
  client: string;
  /** as written */
  host: string;
  /** the address asked: the host itself, or the first address of the device a name stands for */
  address?: string;
  /** the devices of the model it can be, sorted ([]: outside the model) */
  holders: string[];
  /** AAA: the protocol of the entry */
  protocol?: string;
  /** syslog: where it sends (always set for one): what the entry says, else UDP 514 */
  target?: { transport: 'udp' | 'tcp' | 'tls'; port: number };
  /** NTP: it asks by NTS (the key exchange over TCP 4460 first) */
  nts?: true;
  /** the interface and VRF stated for the service or this server (model/service-sources.ts); none stated: absent */
  source?: ServiceSource;
}

interface HostIndex {
  addresses: Map<string, string[]>;
  names: Map<string, string[]>;
  settings: Map<string, NamedServer[]>;
}

const cache = new WeakMap<Model, HostIndex>();

function indexOf(model: Model): HostIndex {
  let ix = cache.get(model);
  if (ix) return ix;
  ix = { addresses: new Map(), names: new Map(), settings: new Map() };
  const put = (m: Map<string, string[]>, k: string, d: string): void => {
    const l = m.get(k);
    if (!l) m.set(k, [d]);
    else if (l.indexOf(d) < 0) l.push(d);
  };
  for (const d of model.devices.slice().sort((a, b) => compareNames(a.id, b.id))) {
    for (const i of deviceInterfaces(d)) for (const t of i.addresses) {
      const a = parseAddress(t.split('/')[0]);
      if (a) put(ix.addresses, addrKey(a), d.id);
    }
    if (d.hostname) put(ix.names, dnsNameKey(d.hostname), d.id);
    for (const n of d.dnsNames) put(ix.names, dnsNameKey(n.name), d.id);
  }
  cache.set(model, ix);
  return ix;
}

/** The devices a host (an address or a name) can be, sorted: see the module comment. */
export function hostDevices(model: Model, host: string): string[] {
  const t = host.trim();
  const a = parseAddress(t);
  const ix = indexOf(model);
  return ((a ? ix.addresses.get(addrKey(a)) : ix.names.get(dnsNameKey(t))) || []).slice();
}

/** The device's address a name stands for: the first of the interfaces its DNS name lists, else of all. */
function firstAddress(d: Device, name: string): string | undefined {
  const n = d.dnsNames.find((x) => dnsNameKey(x.name) === dnsNameKey(name));
  const all = deviceInterfaces(d);
  const own = n && n.interfaces && n.interfaces.length ? all.filter((i) => (n.interfaces as string[]).indexOf(i.id) >= 0) : all;
  for (const i of own) for (const t of i.addresses) if (parseAddress(t.split('/')[0])) return t.split('/')[0];
  return undefined;
}

/** Every AAA, syslog and NTP server a device's effective settings name, in the settings' order. */
export function namedServers(model: Model, client: string): NamedServer[] {
  const ix = indexOf(model);
  const known = ix.settings.get(client);
  if (known) return known;
  const d = model.index.devices.get(client);
  const out: NamedServer[] = [];
  ix.settings.set(client, out);
  if (!d || !settingsClass(d) || (!d.settings && !d.profiles)) return out;
  const look = lookupFor(model as unknown as SettingsModel, { ...(d as unknown as SettingsDevice), interfaces: deviceInterfaces(d) as unknown as SettingsDevice['interfaces'] });
  const ports = deviceInterfaces(d);
  for (const service of ['aaa', 'syslog', 'ntp'] as ClientService[]) {
    const s = SERVER_SETTING[service];
    const v = look(s.setting);
    if (!Array.isArray(v) || toggleState(catalogSetting(s.feature) as SettingDef, look).state === 'off') continue;
    for (const x of v as unknown[]) {
      const row = x instanceof Map ? (x as Map<string, unknown>) : null;
      const host = String(row ? row.get('host') || '' : x).trim();
      if (!host) continue;
      const holders = hostDevices(model, host);
      const n: NamedServer = { service, client, host, holders };
      const address = parseAddress(host) ? host : holders.length === 1 ? firstAddress(model.index.devices.get(holders[0]) as Device, host) : undefined;
      if (address !== undefined) n.address = address;
      if (row && row.get('protocol') !== undefined) n.protocol = String(row.get('protocol'));
      if (service === 'syslog') n.target = syslogTarget(row || host);
      if (row && service === 'ntp' && row.get('nts') === true) n.nts = true;
      const source = statedSource(look, ports, service, service === 'aaa' && row ? row : undefined);
      if (source) n.source = source;
      out.push(n);
    }
  }
  return out;
}

/** The source a device's settings state for its NTP client (`management.sources`), whichever place names the server; undefined: none. */
export function ntpSource(model: Model, client: string): ServiceSource | undefined {
  const d = model.index.devices.get(client);
  if (!d || !settingsClass(d) || (!d.settings && !d.profiles)) return undefined;
  const ports = deviceInterfaces(d);
  const look = lookupFor(model as unknown as SettingsModel, { ...(d as unknown as SettingsDevice), interfaces: ports as unknown as SettingsDevice['interfaces'] });
  return statedSource(look, ports, 'ntp') || undefined;
}

/** Does a device run a service (AAA, syslog, NTP) of its own? */
export function runsService(model: Model, dev: string, service: ClientService): boolean {
  const d = model.index.devices.get(dev);
  return !!d && !!d.appServices && d.appServices.has(service);
}

/** The protocol an AAA server speaks (`services.aaa.protocol`; RADIUS when not written). */
export function aaaProtocol(model: Model, dev: string): string {
  const d = model.index.devices.get(dev);
  const s = d && d.appServices ? d.appServices.get('aaa') : undefined;
  return s && s.values.protocol === 'tacacs' ? 'tacacs' : 'radius';
}

/** The device a named server is: its only holder, else what `owner` says; null: outside the model, or it can't be told. */
export function serverOf(n: NamedServer, owner: OwnerOf = nobody): string | null {
  if (n.holders.length === 1) return n.holders[0];
  if (!n.holders.length || n.address === undefined) return null;
  const o = owner(n.client, n.address, n.source && n.source.vrf);
  return o !== null && n.holders.indexOf(o) >= 0 ? o : null;
}

/** The transport and port a service's client asks a server at (the default ones where no device of the model serves it). */
function servicePorts(model: Model, n: NamedServer): Array<{ proto: string; port: number }> {
  if (n.service === 'ntp') return [{ proto: 'udp', port: 123 }].concat(n.nts ? [{ proto: 'tcp', port: NTS_PORT }] : []);
  if (n.service === 'aaa') {
    const spoken = n.protocol !== undefined ? [n.protocol] : n.holders.length ? n.holders.map((h) => aaaProtocol(model, h)) : ['radius'];
    return spoken.map((p) => (p === 'tacacs' ? { proto: 'tcp', port: 49 } : { proto: 'udp', port: 1812 }));
  }
  const to = n.target || syslogTarget(n.host);
  return [{ proto: to.transport === 'udp' ? 'udp' : 'tcp', port: to.port }];
}

/** What a device's syslog collector listens on (null: it runs none). */
export function collectorAt(model: Model, dev: string): ReturnType<typeof syslogListener> | null {
  const d = model.index.devices.get(dev);
  const s = d && d.appServices ? d.appServices.get('syslog') : undefined;
  return s ? syslogListener(s.values) : null;
}

/** "TLS 6514": a syslog transport and port in words. */
export const syslogText = (t: { transport: string; port: number } | null | undefined): string => (t ? `${t.transport.toUpperCase()} ${t.port}` : 'UDP 514');

/** Does a syslog entry send to where the collector listens? One that states neither transport nor port sends to UDP 514, as the export says. */
export function targetFits(model: Model, n: Pick<NamedServer, 'target' | 'host'>, collector: string): boolean {
  const at = collectorAt(model, collector);
  const to = n.target || syslogTarget(n.host);
  return !at || (to.transport === at.transport && to.port === at.port);
}

/** What a syslog entry has to state to reach a collector: "transport: tls", "transport: tcp, port: 1514" ('': it reaches it). */
export function syslogRowFix(model: Model, n: Pick<NamedServer, 'target' | 'host'>, collector: string): string {
  const at = collectorAt(model, collector);
  if (!at || targetFits(model, n, collector)) return '';
  const same = (n.target || syslogTarget(n.host)).transport === at.transport;
  const parts = same ? [] : [`transport: ${at.transport}`];
  if (same || at.port !== SYSLOG_PORTS[at.transport]) parts.push(`port: ${at.port}`);
  return parts.join(', ');
}

/** Does a device offer NTS with its NTP service? */
export function offersNts(model: Model, dev: string): boolean {
  const d = model.index.devices.get(dev);
  const s = d && d.appServices ? d.appServices.get('ntp') : undefined;
  return !!s && s.values.nts === true;
}

/** Does a client ask an NTP upstream (an address) by NTS: a server its settings name with `nts`, at that address or as that one device? */
export function usesNts(model: Model, client: string, upstream: string): boolean {
  const a = parseAddress(upstream);
  const hs = a ? hostDevices(model, upstream) : [];
  return namedServers(model, client).some((n) => {
    if (n.service !== 'ntp' || !n.nts) return false;
    const x = n.address !== undefined ? parseAddress(n.address) : null;
    return (!!a && !!x && compareAddr(a, x) === 0) || (hs.length === 1 && n.holders.length === 1 && n.holders[0] === hs[0]);
  });
}

/**
 * The one list of time servers a managed network device's export states (docs/DEVICE-CONFIG.md): when its settings name
 * servers (and NTP is not off) and its NTP service has upstreams too, the settings' entries, then the upstreams that
 * are not among them. Null: at most one list is written, or the settings' one has no effect; nothing to merge.
 */
export function mergedNtpServers(model: Model, dev: string): Array<string | SettingRow> | null {
  const d = model.index.devices.get(dev);
  const s = d && d.appServices ? d.appServices.get('ntp') : undefined;
  const ups = s && Array.isArray(s.values.upstreams) ? (s.values.upstreams as unknown[]).map(String) : [];
  const named = namedServers(model, dev).filter((n) => n.service === 'ntp');
  if (!d || !ups.length || !named.length) return null;
  const look = lookupFor(model as unknown as SettingsModel, { ...(d as unknown as SettingsDevice), interfaces: deviceInterfaces(d) as unknown as SettingsDevice['interfaces'] });
  const out = (look(SERVER_SETTING.ntp.setting) as Array<string | SettingRow>).slice();
  const have = new Set(hostRows(out).map((r) => hostKey(String(r.get('host')))));
  for (const u of ups) if (!have.has(hostKey(u))) {
    have.add(hostKey(u));
    out.push(u);
  }
  return out;
}

const SERVICE_WORD: { readonly [k in ClientService]: string } = { aaa: 'AAA', syslog: 'syslog', ntp: 'NTP' };

/** Does a device ask the servers its settings name by its management interfaces only (a Security gateway, an IDS/IPS)? */
export function managementOnly(d: Device): boolean {
  const c = capabilities(d);
  return c.securityGateway || c.inspection;
}

/** Is an interface one of the device's management interfaces, or a subinterface of one? */
export function isManagement(model: Model, d: Device, iface: string): boolean {
  if (d.management.indexOf(iface) >= 0) return true;
  const i = model.index.interfaces.get(`${d.id}:${iface}`);
  const parent = i ? subinterfaceParent(model, i) : undefined;
  return parent !== undefined && d.management.indexOf(parent) >= 0;
}

/**
 * Why a device does not send a packet of its own out of an interface (null: it does): the packet asks an AAA, syslog or
 * NTP server its settings name, and the interface is none of its management interfaces. Never asked for what the
 * device forwards, nor for a protocol break's transfers (a permitted syslog transfer may go to the same collector).
 */
export function managementRefusal(model: Model, dev: string, out: string, dst: IpAddr, proto: string, port: number | undefined): string | null {
  const d = model.index.devices.get(dev);
  if (!d || port === undefined || !managementOnly(d) || isManagement(model, d, out)) return null;
  const to = formatAddr(dst);
  for (const n of namedServers(model, dev)) {
    const a = n.address !== undefined ? parseAddress(n.address) : null;
    if (!(a && compareAddr(a, dst) === 0) && !hostDevices(model, to).some((h) => n.holders.indexOf(h) >= 0)) continue;
    if (!servicePorts(model, n).some((x) => x.proto === proto && x.port === port)) continue;
    return `${dev} asks the ${SERVICE_WORD[n.service]} server ${to} its settings name by a management interface only, and its route there leaves by ${out}: not sent`;
  }
  return null;
}

/**
 * The two ends of what a device asks a server its settings name, when the way out is not left to its routes: the source
 * stated for the service or the server (model/service-sources.ts), or a Security gateway's and an IDS/IPS's management
 * interfaces. The address is the one the settings name; the interface is the stated one, else of the stated VRF's or the
 * management interfaces one on the server's network, else the one the route leaves by, else the first by name with an
 * address of the family (none: undefined). Null: neither holds, or a server the settings don't name. As configured: the
 * choice doesn't move when an interface fails.
 */
export function managementEnds(model: Model, client: string, service: ClientService, server: string, asked?: string): { address: string; iface?: string } | null {
  const d = model.index.devices.get(client);
  if (!d) return null;
  const same = (x: string): boolean => {
    const p = parseAddress(x);
    const q = asked !== undefined ? parseAddress(asked) : null;
    return !!p && !!q && compareAddr(p, q) === 0;
  };
  const n = namedServers(model, client).find((x) => x.service === service && x.address !== undefined && x.holders.indexOf(server) >= 0 && (asked === undefined || same(x.address)));
  // (an upstream only the NTP service names is asked from the source stated for NTP too)
  const stated = !n && service === 'ntp' && asked !== undefined ? ntpSource(model, client) : undefined;
  const address = n ? (n.address as string) : stated ? asked : undefined;
  const a = address !== undefined ? parseAddress(address) : null;
  const from = n ? n.source : stated;
  if (address === undefined || !a || (!from && !managementOnly(d))) return null;
  const may = (c: { iface: string; vrf: string }): boolean => (!from ? isManagement(model, d, c.iface) : from.interface !== undefined ? c.iface === from.interface : c.vrf === from.vrf);
  const own = connectedIn(model, client).filter((c) => c.addr.version === a.version && may(c)).sort((x, y) => compareNames(x.iface, y.iface));
  const by = own.find((c) => inPrefix(c.net, a)) || own.find((c) => {
    const r = lookup(model, client, c.vrf, a);
    return r.kind === 'forward' && r.hops.some((h) => h.iface === c.iface);
  }) || own[0];
  return by ? { address, iface: by.iface } : { address };
}

export interface ServiceClient {
  client: string;
  /** in the server's own list */
  listed: boolean;
  /** its settings name the server */
  settings: boolean;
}

/**
 * The clients of a device's AAA or syslog service, each once: those it lists, in the list's order, then those only
 * their settings say, by name. Only devices of the model, never the server itself.
 */
export function serviceClients(model: Model, server: string, service: 'aaa' | 'syslog', owner: OwnerOf = nobody): ServiceClient[] {
  const d = model.index.devices.get(server);
  const s = d && d.appServices ? d.appServices.get(service) : undefined;
  if (!s) return [];
  const v = service === 'aaa' ? s.values.clients : s.values.senders;
  // (a syslog entry that sends to another transport or port than the collector's reaches no listener: no client, even where the collector lists it)
  const entries = (c: string): NamedServer[] => namedServers(model, c).filter((n) => n.service === service && serverOf(n, owner) === server);
  const misses = (c: string): boolean => { const l = service === 'syslog' ? entries(c) : []; return l.length > 0 && l.every((n) => !targetFits(model, n, server)); };
  const out: ServiceClient[] = [];
  for (const id of Array.isArray(v) ? (v as unknown[]).map(String) : []) if (id !== server && model.index.devices.has(id) && !out.some((x) => x.client === id) && !misses(id)) out.push({ client: id, listed: true, settings: false });
  const more: ServiceClient[] = [];
  for (const c of model.devices) {
    if (c.id === server) continue;
    const names = entries(c.id).some((n) => (service === 'aaa' ? n.protocol === undefined || n.protocol === aaaProtocol(model, server) : targetFits(model, n, server)));
    if (!names) continue;
    const l = out.find((x) => x.client === c.id);
    if (l) l.settings = true;
    else more.push({ client: c.id, listed: false, settings: true });
  }
  return out.concat(more.sort((a, b) => compareNames(a.client, b.client)));
}

/**
 * The NTP servers a device asks, as addresses: its service's upstreams, then the servers its settings name that are an
 * NTP server of the model and not already among them (each server device once). [] when it takes no time by NTP.
 */
export function ntpUpstreams(model: Model, client: string): string[] {
  const d = model.index.devices.get(client);
  const s = d && d.appServices ? d.appServices.get('ntp') : undefined;
  const out: string[] = [];
  for (const u of s && Array.isArray(s.values.upstreams) ? (s.values.upstreams as unknown[]).map(String) : []) {
    // (a name stands for the address of the one device that has it; any other is outside the model and stays a name)
    const hs = parseAddress(u) ? [] : hostDevices(model, u);
    const a = (hs.length === 1 ? firstAddress(model.index.devices.get(hs[0]) as Device, u) : undefined) || u;
    if (out.indexOf(a) < 0) out.push(a);
  }
  for (const n of namedServers(model, client)) {
    if (n.service !== 'ntp' || n.address === undefined || out.indexOf(n.address) >= 0) continue;
    const servers = n.holders.filter((h) => h !== client);
    if (!servers.some((h) => runsService(model, h, 'ntp'))) continue;
    if (servers.length === 1 && out.some((u) => { const h = hostDevices(model, u); return h.length === 1 && h[0] === servers[0]; })) continue;
    out.push(n.address);
  }
  return out;
}

/** The devices that take their time from a device's NTP service, by name: `listed` by their own upstreams, `settings` by their settings. */
export function ntpClients(model: Model, server: string): ServiceClient[] {
  if (!runsService(model, server, 'ntp')) return [];
  const is = (host: string): boolean => { const h = hostDevices(model, host); return h.length === 1 && h[0] === server; };
  const out: ServiceClient[] = [];
  for (const c of model.devices) {
    if (c.id === server) continue;
    const s = c.appServices ? c.appServices.get('ntp') : undefined;
    const listed = !!s && Array.isArray(s.values.upstreams) && (s.values.upstreams as unknown[]).some((u) => is(String(u)));
    const settings = namedServers(model, c.id).some((n) => n.service === 'ntp' && serverOf(n) === server);
    if (listed || settings) out.push({ client: c.id, listed, settings });
  }
  return out.sort((a, b) => compareNames(a.client, b.client));
}

/** The access points a Wireless controller manages: every device whose Wireless access names it, by name. */
export function managedAccessPoints(model: Model, controller: string): string[] {
  return model.devices.filter((d) => !!d.wireless && d.wireless.controller === controller).map((d) => d.id).sort(compareNames);
}
