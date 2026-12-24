/**
 * Where a server that a device's settings name, and the model doesn't have, would go: the plan of + Add server (the
 * network whose subnet holds the address, the way out). Pure: editor/connections-doc.ts writes it. NetAtlas never
 * guesses: several fitting networks, or none, are the person's choice. Where a named server is: implied.ts.
 */
import { networkMembers } from '../model/derive';
import { capabilities } from '../model/capabilities';
import { parseAddress, parsePrefix } from '../model/ip';
import { compareNames } from '../model/order';
import { Model, deviceInterfaces } from '../model/types';
import { addrBig, compareAddr, formatAddr, inPrefix, networkOf, prefixText, reservedOf } from './ipmath';
import type { ImpliedKind } from './implied';
import { hostDevices } from './service-clients';

/** The services + Add server switches on. */
export type AddedService = 'syslog' | 'ntp' | 'aaa' | 'monitoring' | 'dns';

/** The fields whose entries name servers: the connection each implies (implied.ts), and the service an added server runs. */
export const SERVER_FIELDS: ReadonlyMap<string, { kind: ImpliedKind; service: AddedService }> = new Map<string, { kind: ImpliedKind; service: AddedService }>([
  ['logging.syslog_servers', { kind: 'syslog', service: 'syslog' }],
  ['logging.ntp_servers', { kind: 'ntp', service: 'ntp' }],
  ['aaa.servers', { kind: 'aaa', service: 'aaa' }],
  ['snmp.trap_receivers', { kind: 'snmp-trap', service: 'monitoring' }],
  ['dns_servers', { kind: 'dns', service: 'dns' }],
]);

/** What the added server is, in words ("Add a syslog collector …"). */
export const ADDED_WORD: { readonly [k in AddedService]: string } = { syslog: 'syslog collector', ntp: 'NTP server', aaa: 'AAA server', monitoring: 'SNMP manager', dns: 'DNS server' };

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
