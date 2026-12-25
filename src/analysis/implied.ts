/**
 * The connections a device's settings and services imply (automatic connections): one list for the simulation, which
 * runs them, the Logical view, which draws them, the checks, the communication matrix's marks and the exports. They are
 * worked out from the model and never in it: the setting is the one place they live.
 *
 *   syslog      a device to the collector its settings name, or that lists it as a sender
 *   ntp         a client to each server its upstreams or settings name
 *   nts         the key exchange (TCP 4460) before it, for a server the settings name with `nts`
 *   aaa         a device to the RADIUS or TACACS+ server its settings name, or that lists it as a client
 *   snmp        a monitoring server to each target it polls
 *   capwap      an access point to its Wireless controller
 *   snmp-trap   a device to the trap receivers its settings name: drawn only, the simulation sends no traps
 *   dns         a host to the DNS servers its `dns_servers:` names  } the simulation sends these as its own DNS and DHCP
 *   dhcp        a DHCP relay to the servers its interfaces relay to } traffic (sim/netsvc.ts), when a host asks
 *
 * `run` says which: 'relation' (serviceRelations: the simulation runs one relation per association), 'traffic' (it
 * sends the messages itself, on demand: a relation would send them twice) or 'none'.
 *
 * A server is the device of the model that has the address (service-clients.ts); one that several devices have is the one
 * the client's routes lead to (address-owner.ts), as the simulation decides it. Where that can't be told, where no device
 * has it, or where the device runs no such service, there is no connection but an entry of `unresolved` that says why:
 * nothing is guessed. A relation of the model with the same protocol between the same two devices covers a connection:
 * it is drawn and simulated in its place.
 *
 * An NTP upstream is an address, not a device: its relation carries the address configured (the attribute `upstream`),
 * the session asks exactly that address, and two upstreams that are two addresses of one server are two associations
 * (one connection with two relations). Pure and deterministic; cached per model.
 */
import { compareNames } from '../model/order';
import { protocolBase } from '../model/protocols';
import { SettingDef, SettingsDevice, SettingsModel, catalogSetting, effectiveSettings, hostRows, lookupFor, settingsClass, toggleState } from '../model/settings-catalog';
import { statedSource } from '../model/service-sources';
import { Device, Model, Relation, deviceInterfaces, relationDevices } from '../model/types';
import { configuredOwner } from './address-owner';
import { virtualGateways } from './identity';
import { formatAddr } from './ipmath';
import { addressHolders } from './names';
import { SERVICE_PROTO_ATTR, UPSTREAM_ATTR } from './relation-profile';
import { NTS_PORT, syslogListener } from './listeners';
import { NamedServer, SERVER_SETTING, aaaProtocol, collectorAt, hostDevices, namedServers, ntpSource, ntpUpstreams, offersNts, runsService, serverOf, serviceClients, syslogText, targetFits, usesNts } from './service-clients';
import { ifaceVrf } from './routing';

export type ImpliedKind = 'syslog' | 'ntp' | 'nts' | 'aaa' | 'snmp' | 'capwap' | 'snmp-trap' | 'dns' | 'dhcp';

/** Where a connection comes from: a setting, a service or a field of a device. */
export interface ImpliedSource {
  device: string;
  /** in words: "core1 › Logging › Syslog servers" */
  text: string;
  /** what Go to setting opens (as a check's `at`) */
  at: { ref: string; field: string };
  /** the device profile the value comes from, when it isn't the device's own */
  profile?: string;
}

/** A relation as the editor writes it (its `id` is a proposal: the editor makes it unique). */
export interface NewRelation {
  id: string;
  protocol: string;
  category?: 'service';
  label?: string;
  endpoints: Array<{ device: string; iface?: string }>;
  direction: 'unidirectional' | 'bidirectional';
  attrs: Array<[string, string]>;
}

export interface ImpliedConnection {
  /** stable: `auto:syslog:core1>log1` (the protocol, the client, the server) */
  id: string;
  kind: ImpliedKind;
  /** the protocol a relation of it has: syslog, ntp, radius, tacacs, snmp, capwap, snmp-trap, dns, dhcp */
  protocol: string;
  /** as drawn: "syslog", "NTP", "TACACS+" … */
  label: string;
  /** who asks (or sends), and who listens on the port. SNMP polling: the manager asks the agent. */
  client: string;
  server: string;
  transport: 'tcp' | 'udp';
  ports: number[];
  sources: ImpliedSource[];
  run: 'relation' | 'traffic' | 'none';
  /** the relations of the model that cover it (sorted by id; []: it is drawn as an automatic connection) */
  coveredBy: string[];
  /** what Keep as relation writes: one relation (NTP: one per address of the server that is asked) */
  keep: NewRelation[];
}

export type UnresolvedWhy = 'not-in-model' | 'ambiguous' | 'virtual' | 'no-service' | 'other-protocol';

/** A server a device names that gives no connection, and why. */
export interface UnresolvedServer {
  kind: ImpliedKind;
  client: string;
  /** as written: an address or a name */
  host: string;
  why: UnresolvedWhy;
  /** the devices that have it ([] when none) */
  holders: string[];
  /** "10.0.99.20: not in the model" */
  text: string;
  source: ImpliedSource;
}

export interface Implied {
  /** by client, then server, then kind */
  connections: ImpliedConnection[];
  unresolved: UnresolvedServer[];
}

export type Owner = (client: string, address: string, vrf?: string) => string | null;

/** What each kind is called, and what its many ends are at a hub ("24 senders"). */
const KIND: { readonly [k in ImpliedKind]: { label: string; many: string; server: string } } = {
  syslog: { label: 'syslog', many: 'senders', server: 'syslog collector' },
  ntp: { label: 'NTP', many: 'clients', server: 'NTP server' },
  nts: { label: 'NTS', many: 'clients', server: 'NTS server' },
  aaa: { label: 'RADIUS', many: 'clients', server: 'AAA server' },
  snmp: { label: 'SNMP', many: 'agents', server: 'SNMP agent' },
  capwap: { label: 'CAPWAP', many: 'access points', server: 'Wireless controller' },
  'snmp-trap': { label: 'SNMP trap', many: 'senders', server: 'trap receiver' },
  dns: { label: 'DNS', many: 'clients', server: 'DNS server' },
  dhcp: { label: 'DHCP relay', many: 'relays', server: 'DHCP server' },
};

/** The protocols (canonical names) whose relation covers a connection of a kind. */
const COVERS: { readonly [k in ImpliedKind]: readonly string[] } = {
  syslog: ['syslog'], ntp: ['ntp'], nts: ['nts-ke'], aaa: ['radius'], snmp: ['snmp'], capwap: ['capwap'], 'snmp-trap': ['snmp-trap', 'snmptrap'], dns: ['dns'], dhcp: ['dhcp'],
};

/** The kind a relation's protocol is of, or null. */
export function impliedKindOf(model: Model, protocol: string): ImpliedKind | null {
  const base = protocolBase(model.protocols, protocol);
  return (Object.keys(COVERS) as ImpliedKind[]).find((k) => COVERS[k].indexOf(base) >= 0) || null;
}

/** The trap receivers' setting, beside service-clients.ts SERVER_SETTING. */
const TRAPS = { setting: 'snmp.trap_receivers', feature: 'snmp.enabled' };

const cmp = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);
const settingsDevice = (d: Device): SettingsDevice => ({ ...(d as unknown as SettingsDevice), interfaces: deviceInterfaces(d) as unknown as SettingsDevice['interfaces'] });

const SETTING_WORDS: { readonly [id: string]: string } = {
  'logging.syslog_servers': 'Logging › Syslog servers',
  'logging.ntp_servers': 'Logging › NTP servers',
  'aaa.servers': 'AAA › Servers',
  'snmp.trap_receivers': 'SNMP › Trap receivers',
};

const sourceCache = new WeakMap<Model, Map<string, ImpliedSource>>();

function settingSource(model: Model, dev: string, setting: string): ImpliedSource {
  let of = sourceCache.get(model);
  if (!of) sourceCache.set(model, (of = new Map()));
  const key = `${dev}:${setting}`;
  const known = of.get(key);
  if (known) return known;
  const d = model.index.devices.get(dev) as Device;
  // (only a profile's value needs the resolution: the device's own is stronger)
  const e = d.profiles && !(d.settings && d.settings.has(setting)) ? effectiveSettings(model as unknown as SettingsModel, settingsDevice(d)).get(setting) : undefined;
  const out: ImpliedSource = { device: dev, text: `${dev} › ${SETTING_WORDS[setting]}`, at: { ref: 'device:' + dev, field: 'settings.' + setting } };
  if (e && e.origin.kind === 'profile') {
    out.profile = e.origin.profile;
    out.text += ` (profile ${e.origin.profile})`;
  }
  of.set(key, out);
  return out;
}

const fieldSource = (dev: string, words: string, field: string): ImpliedSource => ({ device: dev, text: `${dev} › ${words}`, at: { ref: 'device:' + dev, field } });

const bySource = (a: ImpliedSource, b: ImpliedSource): number => compareNames(a.text, b.text) || cmp(a.at.ref, b.at.ref) || cmp(a.at.field, b.at.field);
const controllerSource = (dev: string): ImpliedSource => fieldSource(dev, 'Wireless access › Controller', 'services.wireless.controller');

/** A device's trap receivers, and the VRF its settings state for SNMP. */
interface Traps {
  hosts: string[];
  vrf?: string;
}
const trapCache = new WeakMap<Model, Map<string, Traps>>();

/** The trap receivers a device's effective settings name, in their order (none while SNMP is off). */
function trapReceivers(model: Model, d: Device): Traps {
  let of = trapCache.get(model);
  if (!of) trapCache.set(model, (of = new Map()));
  let known = of.get(d.id);
  if (!known) of.set(d.id, (known = readTrapReceivers(model, d)));
  return known;
}

function readTrapReceivers(model: Model, d: Device): Traps {
  if (!settingsClass(d) || (!d.settings && !d.profiles)) return { hosts: [] };
  const look = lookupFor(model as unknown as SettingsModel, settingsDevice(d));
  const v = look(TRAPS.setting);
  if (!Array.isArray(v) || toggleState(catalogSetting(TRAPS.feature) as SettingDef, look).state === 'off') return { hosts: [] };
  const source = statedSource(look, deviceInterfaces(d), 'snmp');
  return { hosts: hostRows(v).map((r) => String(r.get('host') || '').trim()).filter((x) => x), vrf: source ? source.vrf : undefined };
}

/** The server a host (an address or a name) is for a client: its only holder, else what `owner` says; null: none, or it can't be told. */
function holderFor(model: Model, client: string, host: string, owner: Owner, vrf?: string): string | null {
  const hs = hostDevices(model, host);
  if (hs.length <= 1) return hs[0] || null;
  const o = owner(client, host, vrf);
  return o !== null && hs.indexOf(o) >= 0 ? o : null;
}

interface Built {
  connections: ImpliedConnection[];
  /** the relations the simulation runs, in its order */
  relations: Relation[];
}

/** The model's relations by protocol and device (a collector can list thousands of senders). */
function relationIndex(model: Model): (protocols: readonly string[], a: string, b: string) => string[] {
  const by = new Map<string, Set<Relation>>();
  for (const r of model.relations) {
    const base = protocolBase(model.protocols, r.protocol);
    for (const d of relationDevices(r)) {
      const k = JSON.stringify([base, d]);
      const s = by.get(k);
      if (s) s.add(r);
      else by.set(k, new Set([r]));
    }
  }
  return (protocols, a, b) => {
    const out: string[] = [];
    for (const p of protocols) {
      const x = by.get(JSON.stringify([p, a]));
      const y = by.get(JSON.stringify([p, b]));
      if (!x || !y) continue;
      const [few, many] = x.size <= y.size ? [x, y] : [y, x];
      few.forEach((r) => { if (many.has(r)) out.push(r.id); });
    }
    return out.sort(cmp);
  };
}

function build(model: Model, owner: Owner): Built {
  const connections: ImpliedConnection[] = [];
  const relations: Relation[] = [];
  const byId = new Map<string, ImpliedConnection>();
  const covering = relationIndex(model);

  /** One exchange: its relation (`ends`: the client's, then the server's, as the simulation takes them) and its connection. */
  const add = (o: {
    kind: ImpliedKind; client: string; server: string; transport: 'tcp' | 'udp'; ports: number[]; sources: ImpliedSource[]; run: ImpliedConnection['run'];
    id: string; text: string; ends?: [string, string]; upstream?: string; proto?: string;
  }): void => {
    const { kind, client, server } = o;
    if (client === server || !model.index.devices.has(client) || !model.index.devices.has(server)) return;
    const tacacs = kind === 'aaa' && o.transport === 'tcp';
    const id = `auto:${tacacs ? 'tacacs' : kind === 'aaa' ? 'radius' : kind}:${client}>${server}`;
    const [a, b] = o.ends || [client, server];
    let c = byId.get(id);
    if (!c) {
      // (a file can define a protocol "tacacs" of its own: then only RADIUS with the server's transport says it)
      const own = tacacs && protocolBase(model.protocols, 'tacacs') !== 'radius';
      c = { id, kind, protocol: tacacs && !own ? 'tacacs' : COVERS[kind][0], label: tacacs ? 'TACACS+' : KIND[kind].label, client, server, transport: o.transport, ports: o.ports, sources: [], run: o.run, coveredBy: covering(COVERS[kind], client, server), keep: [] };
      byId.set(id, c);
      connections.push(c);
    }
    for (const s of o.sources) if (!c.sources.some((x) => x.at.ref === s.at.ref && x.at.field === s.at.field)) c.sources.push(s);
    // (the same association again: the server lists the client twice, or two interfaces relay to it)
    if (c.keep.some((k) => (k.attrs.find(([x]) => x === UPSTREAM_ATTR) || [])[1] === o.upstream)) return;
    const attrs: Array<[string, string]> = [];
    if (o.upstream) attrs.push([UPSTREAM_ATTR, o.upstream]);
    if (o.proto) attrs.push([SERVICE_PROTO_ATTR, o.proto]);
    const keep: NewRelation = { id: `${c.protocol}-${client}-${server}`, protocol: c.protocol, endpoints: [{ device: a }, { device: b }], direction: 'unidirectional', attrs: c.protocol === 'tacacs' ? attrs.filter(([k]) => k !== SERVICE_PROTO_ATTR) : attrs.slice() };
    if (kind === 'snmp-trap') keep.category = 'service';
    c.keep.push(keep);
    if (o.run === 'relation' && !c.coveredBy.length) relations.push({ id: o.id, protocol: COVERS[kind][0], category: 'service', label: o.text, endpoints: [{ device: a }, { device: b }], over: [], direction: 'unidirectional', attrs, line: 0 });
  };

  const list = (v: unknown): string[] => (Array.isArray(v) ? (v as unknown[]).map((x) => String(x)) : []);
  const bothSides = (server: string, words: string, field: string, x: { client: string; listed: boolean; settings: boolean }, setting: string): ImpliedSource[] =>
    (x.settings ? [settingSource(model, x.client, setting)] : []).concat(x.listed ? [fieldSource(server, words, field)] : []);
  const devices = model.devices.slice().sort((x, y) => cmp(x.id, y.id));

  for (const d of devices) {
    const svc = d.appServices;
    const own = list(svc && svc.has('ntp') ? (svc.get('ntp') as { values: { [k: string]: unknown } }).values.upstreams : undefined);
    ntpUpstreams(model, d.id).forEach((u, k) => {
      const hs = addressHolders(model, u);
      const o = hs.length === 1 ? hs[0] : hs.length > 1 ? owner(d.id, u, (ntpSource(model, d.id) || {}).vrf) : null;
      if (!o) return;
      // (a server without the NTS its client asks for gives no keys: nothing is exchanged)
      const nts = usesNts(model, d.id, u);
      if (nts && !offersNts(model, o)) return;
      const sources: ImpliedSource[] = [];
      if (namedServers(model, d.id).some((n) => n.service === 'ntp' && serverOf(n, owner) === o)) sources.push(settingSource(model, d.id, SERVER_SETTING.ntp.setting));
      if (own.indexOf(u) >= 0) sources.push(fieldSource(d.id, 'NTP › Upstream servers', 'services.ntp.upstreams'));
      add({ kind: 'ntp', client: d.id, server: o, transport: 'udp', ports: [123], sources, run: 'relation', id: `ntp-of-${d.id}-${k + 1}`, text: `NTP: ${d.id} asks ${o} at ${u}`, upstream: u });
      if (nts) add({ kind: 'nts', client: d.id, server: o, transport: 'tcp', ports: [NTS_PORT], sources, run: 'relation', id: `nts-of-${d.id}-${k + 1}`, text: `NTS: ${d.id} gets its keys from ${o} at ${u}`, upstream: u });
    });
    if (svc) {
      // (TACACS+ is TCP 49, RADIUS UDP 1812: what the server listens on, listeners.ts)
      const tacacs = aaaProtocol(model, d.id) === 'tacacs';
      if (svc.has('aaa')) for (const x of serviceClients(model, d.id, 'aaa', owner)) add({ kind: 'aaa', client: x.client, server: d.id, transport: tacacs ? 'tcp' : 'udp', ports: [tacacs ? 49 : 1812], sources: bothSides(d.id, 'AAA › Clients', 'services.aaa.clients', x, SERVER_SETTING.aaa.setting), run: 'relation', id: `aaa-${x.client}-${d.id}`, text: `AAA: ${x.client} authenticates at ${d.id}`, proto: tacacs ? 'TCP 49' : undefined });
      const log = svc.get('syslog');
      if (log) {
        // (the collector's own port and transport, as it listens: listeners.ts; UDP 514 is the profile's)
        const { proto: transport, port } = syslogListener(log.values);
        const proto = `${transport.toUpperCase()} ${port}`;
        for (const x of serviceClients(model, d.id, 'syslog', owner)) add({ kind: 'syslog', client: x.client, server: d.id, transport, ports: [port], sources: bothSides(d.id, 'Syslog collector › Senders', 'services.syslog.senders', x, SERVER_SETTING.syslog.setting), run: 'relation', id: `syslog-${x.client}-${d.id}`, text: `Syslog: ${x.client} logs to ${d.id}`, proto: proto === 'UDP 514' ? undefined : proto });
      }
      // SNMP: the manager is the relation's last endpoint (it polls each agent)
      const mon = svc.get('monitoring');
      if (mon) for (const t of list(mon.values.targets)) add({ kind: 'snmp', client: d.id, server: t, transport: 'udp', ports: [161], sources: [fieldSource(d.id, 'Monitoring › Targets', 'services.monitoring.targets')], run: 'relation', id: `snmp-${t}-${d.id}`, text: `Monitoring: ${d.id} polls ${t}`, ends: [t, d.id] });
    }
    if (d.wireless && d.wireless.controller) add({ kind: 'capwap', client: d.id, server: d.wireless.controller, transport: 'udp', ports: [5246, 5247], sources: [controllerSource(d.id)], run: 'relation', id: `capwap-${d.id}`, text: `CAPWAP: ${d.id} to its controller ${d.wireless.controller}` });
  }

  // what the simulation runs no relation for: traps (not simulated), DNS queries and relayed DHCP (its own traffic)
  for (const d of devices) {
    const serves = (id: string | null, what: 'dns' | 'dhcp'): id is string => {
      const x = id !== null ? model.index.devices.get(id) : undefined;
      return !!x && !!x.netServices && !!x.netServices[what];
    };
    const traps = trapReceivers(model, d);
    for (const h of traps.hosts) {
      const s = holderFor(model, d.id, h, owner, traps.vrf);
      if (s) add({ kind: 'snmp-trap', client: d.id, server: s, transport: 'udp', ports: [162], sources: [settingSource(model, d.id, TRAPS.setting)], run: 'none', id: '', text: '', proto: 'UDP 162' });
    }
    for (const h of d.dnsServers || []) {
      const s = holderFor(model, d.id, h, owner);
      if (serves(s, 'dns')) add({ kind: 'dns', client: d.id, server: s, transport: 'udp', ports: [53], sources: [fieldSource(d.id, 'DNS servers', 'dns_servers')], run: 'traffic', id: '', text: '' });
    }
    for (const i of deviceInterfaces(d)) for (const h of i.dhcpRelay || []) {
      const s = holderFor(model, d.id, h, owner, ifaceVrf(model, d.id, i.id));
      if (serves(s, 'dhcp')) add({ kind: 'dhcp', client: d.id, server: s, transport: 'udp', ports: [67], sources: [{ device: d.id, text: `${d.id}:${i.id} › DHCP relay`, at: { ref: `iface:${d.id}:${i.id}`, field: 'dhcp_relay' } }], run: 'traffic', id: '', text: '' });
    }
  }
  return { connections, relations };
}

/** A host a device names as a server of a kind, with where it does. */
interface Stated {
  kind: ImpliedKind;
  host: string;
  source: ImpliedSource;
  /** AAA: the protocol the setting says */
  protocol?: string;
  /** syslog: where the entry sends (UDP 514 when it doesn't say); NTP: it asks by NTS */
  target?: NamedServer['target'];
  nts?: true;
  vrf?: string;
}

/** Every server a device's own settings, services and fields name (what a server lists about its clients is not in it). */
export function statedServers(model: Model, dev: string): Stated[] {
  const d = model.index.devices.get(dev);
  const out: Stated[] = [];
  if (!d) return out;
  for (const n of namedServers(model, dev)) {
    const s: Stated = { kind: n.service, host: n.host, source: settingSource(model, dev, SERVER_SETTING[n.service].setting) };
    if (n.protocol !== undefined) s.protocol = n.protocol;
    if (n.target) s.target = n.target;
    if (n.nts) s.nts = true;
    if (n.source) s.vrf = n.source.vrf;
    out.push(s);
  }
  const traps = trapReceivers(model, d);
  for (const h of traps.hosts) out.push({ kind: 'snmp-trap', host: h, vrf: traps.vrf, source: settingSource(model, dev, TRAPS.setting) });
  const ntp = d.appServices ? d.appServices.get('ntp') : undefined;
  if (ntp && Array.isArray(ntp.values.upstreams)) for (const u of ntp.values.upstreams as unknown[]) out.push({ kind: 'ntp', host: String(u), source: fieldSource(dev, 'NTP › Upstream servers', 'services.ntp.upstreams') });
  for (const h of d.dnsServers || []) out.push({ kind: 'dns', host: h, source: fieldSource(dev, 'DNS servers', 'dns_servers') });
  for (const i of deviceInterfaces(d)) for (const h of i.dhcpRelay || []) out.push({ kind: 'dhcp', host: h, vrf: ifaceVrf(model, dev, i.id), source: { device: dev, text: `${dev}:${i.id} › DHCP relay`, at: { ref: `iface:${dev}:${i.id}`, field: 'dhcp_relay' } } });
  return out;
}

/**
 * What a client's own settings, services and fields say against a relation of it to a server (a drawn syslog relation to
 * another device than the configured collector): the servers they name instead, and where. Null when they agree, when they
 * name none of that kind, when the server lists the client, or when the relation is the other way round there.
 */
export function contradictedRelation(model: Model, protocol: string, client: string, server: string): { kind: ImpliedKind; what: string; named: string[]; source: ImpliedSource } | null {
  const kind = impliedKindOf(model, protocol);
  if (!kind || kind === 'snmp') return null;
  const named = (dev: string): Array<{ holders: string[]; text: string; source: ImpliedSource }> => {
    const d = model.index.devices.get(dev);
    if (kind === 'capwap') return d && d.wireless && d.wireless.controller ? [{ holders: [d.wireless.controller], text: d.wireless.controller, source: controllerSource(dev) }] : [];
    return statedServers(model, dev).filter((s) => s.kind === kind).map((s) => {
      const holders = hostDevices(model, s.host);
      return { holders, text: holders.length === 1 ? `${s.host} (${holders[0]})` : s.host, source: s.source };
    });
  };
  const mine = named(client);
  if (!mine.length || mine.some((s) => s.holders.indexOf(server) >= 0) || named(server).some((s) => s.holders.indexOf(client) >= 0)) return null;
  if (kind === 'aaa' || kind === 'syslog') {
    if (serviceClients(model, server, kind).some((c) => c.client === client)) return null;
  }
  return { kind, what: KIND[kind].server, named: Array.from(new Set(mine.map((s) => s.text))).sort(compareNames), source: mine.map((s) => s.source).sort(bySource)[0] };
}

const namesText = (ids: string[]): string => (ids.length > 5 ? `${ids.slice(0, 5).join(', ')} and ${ids.length - 5} more` : ids.length > 1 ? `${ids.slice(0, -1).join(', ')} and ${ids[ids.length - 1]}` : ids[0] || '');

/** Why a stated server gives no connection; null when it does (or names the device itself). */
function unresolvedWhy(model: Model, client: string, s: Stated, owner: Owner, virtual: () => Map<string, string[]>): UnresolvedServer | null {
  const holders = hostDevices(model, s.host);
  const say = (why: UnresolvedWhy, text: string, hs = holders): UnresolvedServer => ({ kind: s.kind, client, host: s.host, why, holders: hs, text: `${s.host}: ${text}`, source: s.source });
  if (!holders.length) {
    const vs = virtual().get(s.host);
    return vs ? say('virtual', `a virtual address of ${namesText(vs)}, not a device’s own`, vs) : say('not-in-model', 'not in the model');
  }
  const o = holderFor(model, client, s.host, owner, s.vrf);
  if (o === null) return say('ambiguous', `${holders.length === 2 ? 'two' : holders.length} devices have this address (${namesText(holders)})`);
  if (o === client) return null;
  const d = model.index.devices.get(o) as Device;
  const runs = s.kind === 'syslog' || s.kind === 'ntp' || s.kind === 'aaa' ? runsService(model, o, s.kind) : s.kind === 'dns' ? !!d.netServices && !!d.netServices.dns : s.kind === 'dhcp' ? !!d.netServices && !!d.netServices.dhcp : true;
  if (!runs) return say('no-service', `${o} runs no ${KIND[s.kind].server}`);
  if (s.kind === 'aaa' && s.protocol !== undefined && s.protocol !== aaaProtocol(model, o)) return say('other-protocol', `${o} speaks ${aaaProtocol(model, o) === 'tacacs' ? 'TACACS+' : 'RADIUS'}, not ${s.protocol === 'tacacs' ? 'TACACS+' : 'RADIUS'}`);
  if (s.kind === 'syslog' && !targetFits(model, s, o)) return say('other-protocol', `${o} listens on ${syslogText(collectorAt(model, o))}, not ${syslogText(s.target)}`);
  if (s.nts && !offersNts(model, o)) return say('other-protocol', `${o} offers no NTS`);
  return null;
}

const cache = new WeakMap<Model, Implied>();

/**
 * The connections a model's settings and services imply, and the servers they name that give none (see the module
 * comment). `owner`: which device an address several devices have is, seen from a client; left out: as the configured
 * routing says (then cached per model).
 */
export function impliedConnections(model: Model, owner?: Owner): Implied {
  const known = owner ? undefined : cache.get(model);
  if (known) return known;
  const who = owner || configuredOwner(model);
  const { connections } = build(model, who);
  // (nothing here may depend on the file's order: two interfaces that relay to one server, two addresses of it)
  const upstream = (k: NewRelation): string => (k.attrs.find(([x]) => x === UPSTREAM_ATTR) || ['', ''])[1];
  for (const c of connections) {
    c.sources.sort(bySource);
    c.keep.sort((a, b) => compareNames(upstream(a), upstream(b)));
  }
  connections.sort((a, b) => compareNames(a.client, b.client) || compareNames(a.server, b.server) || cmp(a.id, b.id));
  let vips: Map<string, string[]> | null = null;
  const virtual = (): Map<string, string[]> => {
    if (vips) return vips;
    vips = new Map();
    for (const g of virtualGateways(model)) {
      const k = formatAddr(g.address);
      const l = vips.get(k) || [];
      if (l.indexOf(g.device) < 0) l.push(g.device);
      vips.set(k, l.sort(compareNames));
    }
    return vips;
  };
  const unresolved: UnresolvedServer[] = [];
  const drawn = new Set(connections.map((c) => JSON.stringify([c.kind, c.client, c.server])));
  for (const d of model.devices.slice().sort((a, b) => compareNames(a.id, b.id))) {
    const seen = new Set<string>();
    for (const s of statedServers(model, d.id)) {
      const k = JSON.stringify([s.kind, s.host, s.source.at.ref, s.source.at.field, s.protocol || '']);
      if (seen.has(k)) continue;
      seen.add(k);
      const u = unresolvedWhy(model, d.id, s, who, virtual);
      // (an NTP upstream is asked whatever the device there runs: the connection is drawn, a check says the rest)
      if (u && !(u.why === 'no-service' && u.holders.some((h) => drawn.has(JSON.stringify([s.kind, d.id, h]))))) unresolved.push(u);
    }
  }
  unresolved.sort((a, b) => compareNames(a.client, b.client) || cmp(a.kind, b.kind) || compareNames(a.host, b.host) || bySource(a.source, b.source));
  const out = { connections, unresolved };
  if (!owner) cache.set(model, out);
  return out;
}

/** Where a server field's entry leads: the connection it gives, or why it gives none; null: the device doesn't name it (or names itself). */
export function serverStatus(model: Model, client: string, kind: ImpliedKind, host: string): { connection: ImpliedConnection } | { unresolved: UnresolvedServer } | null {
  const im = impliedConnections(model);
  const unresolved = im.unresolved.find((u) => u.client === client && u.kind === kind && u.host === host);
  if (unresolved) return { unresolved };
  const s = statedServers(model, client).find((x) => x.kind === kind && x.host === host);
  if (!s) return null;
  const o = holderFor(model, client, host, configuredOwner(model), s.vrf);
  const connection = im.connections.find((c) => c.kind === kind && c.client === client && c.server === o);
  return connection ? { connection } : null;
}

/** From how many connections of one protocol at one device on they are drawn as one hub line. */
export const HUB_FROM = 8;

export interface ImpliedHub {
  /** `auto-hub:syslog>log1` (what the many ends reach) or `auto-hub:nms>snmp` (what one device polls) */
  id: string;
  kind: ImpliedKind;
  protocol: string;
  /** "syslog · 24 senders" */
  label: string;
  /** the device the many connections share, and whether they come `in` to it or go `out` from it (SNMP polling) */
  hub: string;
  direction: 'in' | 'out';
  members: ImpliedConnection[];
}

/** What the Logical view draws: the connections no relation covers, those of a busy device gathered into one hub line. */
export function drawnImplied(model: Model): { lines: ImpliedConnection[]; hubs: ImpliedHub[] } {
  const by = new Map<string, ImpliedHub>();
  const open = impliedConnections(model).connections.filter((c) => !c.coveredBy.length);
  const keyOf = (c: ImpliedConnection): string => (c.kind === 'snmp' ? `auto-hub:${c.client}>snmp` : `auto-hub:${c.kind === 'aaa' ? c.protocol : c.kind}>${c.server}`);
  for (const c of open) {
    const id = keyOf(c);
    const h = by.get(id);
    if (h) h.members.push(c);
    else by.set(id, { id, kind: c.kind, protocol: c.protocol, label: c.label, hub: c.kind === 'snmp' ? c.client : c.server, direction: c.kind === 'snmp' ? 'out' : 'in', members: [c] });
  }
  const hubs = Array.from(by.values()).filter((h) => h.members.length >= HUB_FROM);
  for (const h of hubs) h.label = `${h.label} · ${h.members.length} ${KIND[h.kind].many}`;
  const gathered = new Set(hubs.map((h) => h.id));
  return { lines: open.filter((c) => !gathered.has(keyOf(c))), hubs: hubs.sort((a, b) => cmp(a.id, b.id)) };
}

/**
 * The relations the simulation runs for a model's services (not in the model): one per connection it runs as a relation
 * that no relation of the model covers, NTP one per association, in a stable order. `owner`: which device an address
 * several devices have is, seen from a client (null: it can't be told — no relation is made up).
 */
export function serviceRelations(model: Model, owner: Owner = () => null): Relation[] {
  return build(model, owner).relations;
}
