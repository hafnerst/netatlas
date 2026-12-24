/**
 * Who uses a device's AAA, syslog or NTP service, from both places the model can say it, read as one: the service's
 * own list on the server (`services.aaa.clients`, `services.syslog.senders`; NTP: the client's `services.ntp.upstreams`)
 * and the client's device settings (`aaa.servers`, `logging.syslog_servers`, `logging.ntp_servers`, profiles
 * included). The simulation (sim/service-relations.ts, sim/ntp.ts), the dependencies, the timing chains, the checks
 * and the server's card all read this one definition.
 *
 * A host in a setting is a device by an address one of its interfaces has, exactly; or by a name: its `hostname` or
 * one of its `dns_names` (any case), never its id or label. Anything else is outside the model and means nothing here.
 * A host that several devices have is left to the caller's `owner` (the simulation knows which one the client reaches),
 * else to nobody. A feature the settings turn off (`aaa.enabled: false` …) names no server. An AAA entry for the
 * other protocol than the server speaks makes no client (a check says so). Pure; the host index is cached per model.
 */
import { dnsNameKey } from '../model/dns';
import { addrKey, parseAddress } from '../model/ip';
import { compareNames } from '../model/order';
import { SettingDef, SettingsDevice, SettingsModel, catalogSetting, lookupFor, settingsClass, toggleState } from '../model/settings-catalog';
import { Device, Model, deviceInterfaces } from '../model/types';

export type ClientService = 'aaa' | 'syslog' | 'ntp';

/** Which device an address that several devices have is, seen from a client (null: can't be told). */
export type OwnerOf = (client: string, address: string) => string | null;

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
      out.push(n);
    }
  }
  return out;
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
  const o = owner(n.client, n.address);
  return o !== null && n.holders.indexOf(o) >= 0 ? o : null;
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
  const out: ServiceClient[] = [];
  for (const id of Array.isArray(v) ? (v as unknown[]).map(String) : []) if (id !== server && model.index.devices.has(id) && !out.some((x) => x.client === id)) out.push({ client: id, listed: true, settings: false });
  const more: ServiceClient[] = [];
  for (const c of model.devices) {
    if (c.id === server) continue;
    const names = namedServers(model, c.id).some((n) => n.service === service && serverOf(n, owner) === server && (service !== 'aaa' || n.protocol === undefined || n.protocol === aaaProtocol(model, server)));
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
  const out = s && Array.isArray(s.values.upstreams) ? (s.values.upstreams as unknown[]).map(String) : [];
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
