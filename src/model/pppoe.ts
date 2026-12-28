/**
 * PPPoE access (RFC 2516), as the model writes it: a client interface (`ipv4: pppoe`, with its login under `pppoe:`)
 * and the provider's side (`services.pppoe`: the access concentrator, with the pool it assigns from).
 *
 * The client's address comes with its session: one address without a subnet (a /32), the concentrator as its default
 * gateway, and DNS servers. Unlike a DHCP lease a session is not renewed: when it ends (the provider's limit, a
 * reconnect, a cable), the address is gone, and the next session may bring another one.
 */
import { DhcpClientLike } from './ipv6';
import { IpAddr, parseAddress } from './ip';
import type { Device } from './types';

/** What PPPoE and PPP take of an Ethernet frame's 1500 bytes. */
export const PPPOE_OVERHEAD = 8;
/** The MTU of a PPPoE interface that writes none (RFC 2516 §7). */
export const PPPOE_MTU = 1500 - PPPOE_OVERHEAD;
/** The longest session limit: a year. */
export const PPPOE_LIMIT_MAX = 366 * 86400000;

/** What a PPPoE client writes under `pppoe:`. */
export interface PppoeClient {
  username?: string;
  /** a secret reference (model/secret-ref.ts), never the password */
  password?: string;
  /** the service it asks for (a PADI's Service-Name tag); none: any */
  serviceName?: string;
}

/** Does an interface get its IPv4 address at run time, by DHCP or with a PPPoE session? */
export function runtimeIpv4(i: DhcpClientLike): boolean {
  return i.dhcp || !!i.pppoe;
}

/** How an interface gets its IPv4 address at run time, in words ('' when it does not). */
export function runtimeIpv4Label(i: DhcpClientLike): '' | 'DHCP' | 'PPPoE' {
  return i.dhcp ? 'DHCP' : i.pppoe ? 'PPPoE' : '';
}

/** A pool as written, `start-end` or one address (null: it is none). */
export function parsePool(text: string): { start: IpAddr; end: IpAddr } | null {
  const parts = text.split('-');
  if (parts.length > 2) return null;
  const start = parseAddress(parts[0].trim());
  const end = parts.length === 2 ? parseAddress(parts[1].trim()) : start;
  if (!start || !end || start.version !== 4 || end.version !== 4) return null;
  for (let k = 0; k < 4; k++) {
    if (start.bytes[k] < end.bytes[k]) break;
    if (start.bytes[k] > end.bytes[k]) return null;
  }
  return { start, end };
}

/** The provider's side of a device (`services.pppoe`), as read. */
export interface PppoeServer {
  interfaces: string[];
  start: IpAddr;
  end: IpAddr;
  /** its own address the clients use as their gateway */
  gateway: IpAddr;
  dns: IpAddr[];
  /** a session ends after this long (ms); none: it stays */
  limit?: number;
  /** a new session gets another address than the last one, while the pool has one */
  renumber: boolean;
  serviceName?: string;
}

/** The PPPoE server of a device (null: none, or one whose pool or gateway is not usable). */
export function pppoeServer(d: Device): PppoeServer | null {
  const s = d.appServices ? d.appServices.get('pppoe') : undefined;
  if (!s) return null;
  const v = s.values;
  const pool = typeof v.pool === 'string' ? parsePool(v.pool) : null;
  const gateway = typeof v.gateway === 'string' ? parseAddress(v.gateway) : null;
  if (!pool || !gateway || gateway.version !== 4) return null;
  return {
    interfaces: Array.isArray(v.interfaces) ? (v.interfaces as string[]) : [],
    start: pool.start,
    end: pool.end,
    gateway,
    dns: (Array.isArray(v.dns) ? (v.dns as string[]) : []).map((x) => parseAddress(x)).filter((x): x is IpAddr => !!x && x.version === 4),
    limit: typeof v.session_limit === 'number' ? v.session_limit : undefined,
    renumber: v.new_address !== false,
    serviceName: typeof v.service_name === 'string' ? v.service_name : undefined,
  };
}
