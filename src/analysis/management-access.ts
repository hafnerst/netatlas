/**
 * What a managed device answers on its management ports: SSH, Telnet, HTTP, HTTPS and SNMP, as its settings say
 * (docs/DEVICE-CONFIG.md, "Management access passes both filters"). One rule for Trace path's destination listener and
 * the simulation's open ports:
 *
 *   state     a service that is stated on answers on its port (SSH on its `ssh_port`), one that is stated off does not,
 *             whatever a relation expects. Not stated is neither: the device's own default decides. A relation the
 *             device serves on that port, or a monitoring server that lists the device, says that it is used, so it
 *             answers; without one it is undecided;
 *   where     on an IDS/IPS and a Security gateway at the management interfaces only. In the VRF the settings state for
 *             the service (service-sources.ts) only; at another interface than the stated one it is undecided, unless
 *             a relation uses it there;
 *   who       the source, as it arrives (after NAT), is in `management.allowed_networks` (SNMP: `snmp.allowed_networks`)
 *             when that is stated. The networks limit every family: an IPv6 source is in none of a list of IPv4 ones.
 *
 * The device's own input and control-plane rules come before this and are a condition of their own. A port something
 * else of the device listens on (a proxy, an application) is not a management port there. Pure, DOM-free.
 */
import { capabilities } from '../model/capabilities';
import { IpAddr, IpPrefix, parsePrefix } from '../model/ip';
import { effectiveSource } from '../model/service-sources';
import { Lookup, SettingDef, SettingsDevice, SettingsModel, SourceService, catalogSetting, lookupFor, settingsClass, toggleState } from '../model/settings-catalog';
import { Device, Model, deviceInterfaces } from '../model/types';
import { formatAddr, inPrefix } from './ipmath';
import { serviceRelations } from './implied';
import { ownListener, relationServerPorts } from './listeners';
import { PortRule, portsMatch } from './ports';
import { isManagement, managementOnly } from './service-clients';

export interface ManagementService {
  id: 'ssh' | 'telnet' | 'http' | 'https' | 'snmp';
  label: string;
  proto: 'tcp' | 'udp';
  port: number;
  state: 'on' | 'off' | 'none';
  /** the setting that switches it */
  setting: string;
  /** the setting that limits who may ask */
  allowed: 'management.allowed_networks' | 'snmp.allowed_networks';
}

const SERVICES: ReadonlyArray<Omit<ManagementService, 'state'>> = [
  { id: 'ssh', label: 'SSH', proto: 'tcp', port: 22, setting: 'management.ssh', allowed: 'management.allowed_networks' },
  { id: 'telnet', label: 'Telnet', proto: 'tcp', port: 23, setting: 'management.telnet', allowed: 'management.allowed_networks' },
  { id: 'http', label: 'HTTP', proto: 'tcp', port: 80, setting: 'management.http', allowed: 'management.allowed_networks' },
  { id: 'https', label: 'HTTPS', proto: 'tcp', port: 443, setting: 'management.https', allowed: 'management.allowed_networks' },
  { id: 'snmp', label: 'SNMP', proto: 'udp', port: 161, setting: 'snmp.enabled', allowed: 'snmp.allowed_networks' },
];

const lookOf = (m: Model, d: Device): Lookup => lookupFor(m as unknown as SettingsModel, { ...(d as unknown as SettingsDevice), interfaces: deviceInterfaces(d) as unknown as SettingsDevice['interfaces'] });

/** The management services a managed device can have, each with its port and what its settings say (none: no such device). */
function servicesOf(look: Lookup): ManagementService[] {
  const ssh = look('management.ssh_port');
  return SERVICES.map((s) => ({ ...s, port: s.id === 'ssh' && typeof ssh === 'number' ? ssh : s.port, state: toggleState(catalogSetting(s.setting) as SettingDef, look).state }));
}

interface Access {
  services: ManagementService[];
  /** the networks that may ask, by their setting (none: not stated, which limits nothing) */
  nets: Map<string, { written: string[]; nets: IpPrefix[] }>;
  /** the ports that relations of the model, and a monitoring server that lists it, use at it (made once, when first asked) */
  used?: PortRule[];
  /** the interface and VRF the settings state for a service */
  source(id: ManagementService['id']): { interface?: string; vrf?: string } | null;
}

const CACHE = new WeakMap<Model, Map<string, Access | null>>();

function accessOf(m: Model, d: Device): Access | null {
  let of = CACHE.get(m);
  if (!of) CACHE.set(m, (of = new Map()));
  const known = of.get(d.id);
  if (known !== undefined) return known;
  let a: Access | null = null;
  if (settingsClass(d)) {
    const look = lookOf(m, d);
    const nets: Access['nets'] = new Map();
    for (const id of ['management.allowed_networks', 'snmp.allowed_networks']) {
      const v = look(id);
      if (Array.isArray(v)) nets.set(id, { written: v as string[], nets: (v as string[]).map((x) => parsePrefix(x)).filter((x): x is IpPrefix => !!x) });
    }
    // (Telnet and HTTP have no row of their own in management.sources: the management interface and VRF)
    a = { services: servicesOf(look), nets, source: (id) => effectiveSource(id === 'telnet' || id === 'http' ? (x) => (x === 'management.sources' ? undefined : look(x)) : look, deviceInterfaces(d), (id === 'telnet' || id === 'http' ? 'ssh' : id) as SourceService) };
  }
  of.set(d.id, a);
  return a;
}

/** The management services of a device with the port each answers on and its state ([]: not a managed network device). */
export function managementServices(m: Model, d: Device): ManagementService[] {
  const a = accessOf(m, d);
  return a ? a.services : [];
}

export interface ManagementAsk {
  proto: string;
  port: number;
  /** the interface that has the address asked; undefined: not known */
  iface?: string;
  /** the source as it arrives; undefined: not known */
  src?: IpAddr;
  /** the ports its `listening` attribute names, when it is written: the others are closed, whatever the settings say */
  written?: PortRule[];
}

export interface ManagementAnswer {
  verdict: 'open' | 'closed' | 'undecided';
  /** refused for its source, not for a closed port */
  source?: true;
  service: ManagementService;
  /** "its settings switch SSH off (management.ssh)" */
  why: string;
  /** what to do about it, and the setting it is about (none: nothing to change there) */
  fix?: { text: string; field: string };
}

/**
 * What a device answers on a port of its management services. Null: the port is none of them there (another service or
 * port, something else listens on it, its `listening` attribute leaves it out): deviceListening decides.
 */
export function managementAnswer(m: Model, dev: string, q: ManagementAsk): ManagementAnswer | null {
  const d = m.index.devices.get(dev);
  const a = d ? accessOf(m, d) : null;
  const s = a ? a.services.find((x) => x.proto === q.proto && x.port === q.port) : undefined;
  if (!d || !a || !s || ownListener(d, q.proto, q.port, q.iface) || (q.written && !portsMatch(q.written, s.proto, s.port))) return null;
  const c = capabilities(d);
  // (a protocol break's relations end at its transfer profiles, never at a login)
  if (!a.used) a.used = c.sessionBreak && c.securityGateway ? [] : relationServerPorts(m, dev, m.relations.concat(serviceRelations(m)));
  const used = !!q.written || portsMatch(a.used, s.proto, s.port);
  // (`why` of an undecided one is a clause after "TCP 22 at r1: …")
  const of = (verdict: ManagementAnswer['verdict'], why: string, fix?: ManagementAnswer['fix']): ManagementAnswer => ({ verdict, service: s, why, ...(fix ? { fix } : {}) });
  const at = `settings.${s.setting}`;
  // (an IDS/IPS and a Security gateway are managed at their management interfaces only: elsewhere nothing to state, and a protocol break's transfer profiles say what is open there)
  if (managementOnly(d) && (q.iface === undefined || !isManagement(m, d, q.iface))) return s.state === 'none' || (c.sessionBreak && c.securityGateway) ? null : of('closed', `${s.label} answers at its management interfaces only${d.management.length ? ` (${d.management.join(', ')})` : ', and it has none'}`);
  if (s.state === 'off') return of('closed', `${s.label} is switched off in its settings (${s.setting})`, { text: `Switch ${s.label} on at ${dev}, or use a service that is on`, field: at });
  const from = a.source(s.id);
  const i = q.iface !== undefined ? deviceInterfaces(d).find((x) => x.id === q.iface) : undefined;
  if (from && from.vrf !== undefined && i && (i.vrf || '') !== from.vrf) return of('closed', `${s.label} answers in VRF ${from.vrf} only, and ${q.iface} is ${i.vrf ? `in VRF ${i.vrf}` : 'in none'}`, { text: `Ask ${dev} at an address in VRF ${from.vrf}, or change the VRF of its management`, field: 'settings.management.vrf' });
  const limit = a.nets.get(s.allowed);
  if (limit) {
    if (!q.src) return of('undecided', `not decided, because ${s.label} is limited to ${s.allowed} (${limit.written.join(', ')}) and the source address is not known`);
    const src = q.src;
    if (!limit.nets.some((n) => inPrefix(n, src))) return { ...of('closed', `${s.label} refuses ${formatAddr(src)}: it is outside ${s.allowed} (${limit.written.join(', ')})`, { text: `Ask ${dev} from one of its allowed networks (${limit.written.join(', ')}), or add the network of ${formatAddr(src)} there`, field: `settings.${s.allowed}` }), source: true };
  }
  if (!used && s.state === 'none') return of('undecided', `not stated whether ${s.label} is on (${s.setting}); the device’s own default decides`, { text: `State at ${dev} whether ${s.label} is on`, field: at });
  if (!used && from && from.interface !== undefined && q.iface !== from.interface) return of('undecided', `not stated whether ${s.label} also answers at ${q.iface !== undefined ? q.iface : 'another interface'}; the settings name ${from.interface} for it`, { text: `Ask ${dev} at the address of ${from.interface}, or change the interface of its management`, field: 'settings.management.interface' });
  return of('open', s.state === 'on' ? `its ${s.label} service (${s.setting})` : `its ${s.label} service, which the model uses there (${s.setting} is not stated)`);
}

/**
 * Where SSH is when its well-known port has no listener: the settings name another port for it. Null: they don't, SSH is
 * switched off, or it doesn't answer at that interface at all. Only for a port that is found closed: it decides nothing.
 */
export function movedSsh(m: Model, dev: string, q: Pick<ManagementAsk, 'proto' | 'port' | 'iface'>): { why: string; fix: { text: string; field: string } } | null {
  const d = m.index.devices.get(dev);
  const a = d ? accessOf(m, d) : null;
  const ssh = a ? a.services.find((x) => x.id === 'ssh') : undefined;
  if (!d || !ssh || q.proto !== 'tcp' || q.port !== SERVICES[0].port || ssh.port === q.port || ssh.state === 'off') return null;
  if (managementOnly(d) && (q.iface === undefined || !isManagement(m, d, q.iface))) return null;
  return { why: `the SSH port of ${dev} is TCP ${ssh.port} (management.ssh_port)`, fix: { text: `Ask ${dev} on TCP ${ssh.port}, or change its SSH port`, field: 'settings.management.ssh_port' } };
}
