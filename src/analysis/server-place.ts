/**
 * Where the servers a device's settings name lead, and where a missing one would go: what the settings card and the
 * device's DNS servers show beside each entry ("→ log1", "not in the model", "two devices have this address"), and
 * the plan of + Add server (the network whose subnet holds the address, the way out). Pure: the plan is written by
 * editor/connections-doc.ts, and NetAtlas never guesses: several fitting networks, or none, are the person's choice.
 */
import { networkMembers } from '../model/derive';
import { capabilities } from '../model/capabilities';
import { parseAddress, parsePrefix } from '../model/ip';
import { compareNames } from '../model/order';
import { Model, deviceInterfaces } from '../model/types';
import { addrBig, compareAddr, formatAddr, inPrefix, networkOf, prefixText, reservedOf } from './ipmath';
import { hostDevices } from './service-clients';

/** The services + Add server switches on. */
export type AddedService = 'syslog' | 'ntp' | 'aaa' | 'monitoring' | 'dns';

/** The settings whose entries name servers, with the service a server for one runs. */
export const SERVER_FIELDS: ReadonlyMap<string, AddedService> = new Map<string, AddedService>([
  ['logging.syslog_servers', 'syslog'],
  ['logging.ntp_servers', 'ntp'],
  ['aaa.servers', 'aaa'],
  ['snmp.trap_receivers', 'monitoring'],
  ['dns_servers', 'dns'],
]);

/** What the added server is, in words ("Add a syslog collector …"). */
export const ADDED_WORD: { readonly [k in AddedService]: string } = { syslog: 'syslog collector', ntp: 'NTP server', aaa: 'AAA server', monitoring: 'SNMP manager', dns: 'DNS server' };

export interface ServerStatus {
  /** as written */
  host: string;
  state: 'device' | 'missing' | 'ambiguous';
  /** the devices that have it, by name */
  devices: string[];
  /** an address no device has: + Add server can make one (a name has no address to give it) */
  canAdd: boolean;
}

/** Where one entry of a server field leads. */
export function serverStatus(model: Model, host: string): ServerStatus {
  const devices = hostDevices(model, host);
  return { host, state: devices.length === 1 ? 'device' : devices.length ? 'ambiguous' : 'missing', devices, canAdd: !devices.length && !!parseAddress(host.trim()) };
}

/** What a status says beside its entry. */
export function statusText(s: ServerStatus): string {
  if (s.state === 'device') return `→ ${s.devices[0]}`;
  if (s.state === 'missing') return 'not in the model';
  return `${s.devices.length === 2 ? 'two' : s.devices.length} devices have this address`;
}

export interface ServerPlace {
  /** the address in its usual form, without a prefix length */
  address: string;
  /** the networks whose subnet holds it, the narrowest first, then by name */
  networks: Array<{ id: string; label: string; cidr: string }>;
  /** exactly one: the narrowest is the only one of its length */
  network?: string;
  /** the prefix proposed for a new network, when none holds it */
  proposed?: string;
}

/** Where a server with this address can go, or why it can't have it. */
export function serverPlace(model: Model, address: string): ServerPlace | { problem: string } {
  const a = parseAddress(address.trim());
  if (!a) return { problem: 'It is not an IP address.' };
  const text = formatAddr(a);
  if (hostDevices(model, text).length) return { problem: `A device of the model already has ${text}.` };
  const found: Array<{ id: string; label: string; cidr: string; bits: number }> = [];
  for (const n of model.networks) {
    const p = n.cidr ? parsePrefix(n.cidr) : null;
    if (!p || !inPrefix(p, a)) continue;
    if (reservedOf(p).some((r) => r === addrBig(a))) return { problem: `${text} is the network or broadcast address of ${n.id}.` };
    found.push({ id: n.id, label: n.label, cidr: prefixText(networkOf(p)), bits: p.prefix });
  }
  found.sort((x, y) => y.bits - x.bits || compareNames(x.id, y.id));
  const networks = found.map(({ id, label, cidr }) => ({ id, label, cidr }));
  const out: ServerPlace = { address: text, networks };
  if (found.length === 1 || (found.length > 1 && found[0].bits > found[1].bits)) out.network = found[0].id;
  if (!found.length) out.proposed = prefixText(networkOf({ version: a.version, bytes: a.bytes, prefix: a.version === 4 ? 24 : 64 }));
  return out;
}

/**
 * The default gateway of a network: the address its only router has in it. Undefined when no router or several have one
 * (which of them is the gateway, or whether a virtual address is, is the person's to say).
 */
export function soleGateway(model: Model, network: string, version: 4 | 6): string | undefined {
  const n = model.index.networks.get(network);
  const p = n && n.cidr ? parsePrefix(n.cidr) : null;
  if (!p || p.version !== version) return undefined;
  const found: string[] = [];
  for (const id of new Set(networkMembers(model, network).map((m) => m.device))) {
    const d = model.index.devices.get(id);
    if (!d || !capabilities(d).l3Forward) continue;
    for (const i of deviceInterfaces(d)) for (const t of i.addresses) {
      const a = parseAddress(t.split('/')[0]);
      if (a && inPrefix(p, a) && !found.some((x) => compareAddr(parseAddress(x) as typeof a, a) === 0)) found.push(formatAddr(a));
    }
  }
  return found.length === 1 ? found[0] : undefined;
}
