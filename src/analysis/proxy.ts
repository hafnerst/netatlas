/**
 * What a Proxy (the device type, or the service on a server, VM, container or firewall) does with a connection: the one
 * definition the analysis (analysis/communication.ts), the simulation (sim/transport.ts) and the forms share.
 *
 * A **forward** proxy serves the clients that are set to use it: their web connections (TCP 80 and 443) go to its
 * listener, and it opens its own to the address the client asks for, directly or through its parent proxy; its allowed
 * destinations, when it lists any, are all it opens. A **reverse** proxy publishes services: each listener port leads to
 * its servers, by turns.
 */
import { IpAddr, parseAddress, parsePrefix } from '../model/ip';
import type { Device, Model } from '../model/types';
import { formatAddr, inPrefix } from './ipmath';

/** The ports whose connections a client sends to its forward proxy (HTTP and HTTPS). */
export const PROXIED_PORTS: readonly number[] = [80, 443];

/** A service a reverse proxy publishes. */
export interface Published {
  name: string;
  port: number;
  /** its servers: devices, or the one upstream address */
  servers: string[];
  address?: IpAddr;
  serverPort: number;
}

export interface ProxyConf {
  device: string;
  mode: 'forward' | 'reverse';
  /** forward: the port its clients connect to */
  listener?: number;
  /** forward: its clients, the parent proxy it passes everything to, and the only destinations it opens (none: all) */
  clients: string[];
  parent?: { address: IpAddr; port: number };
  allowed: Array<{ to: string; port?: number }>;
  /** reverse: what it publishes */
  published: Published[];
}

const num = (x: unknown): number | undefined => (typeof x === 'number' ? x : undefined);
const texts = (x: unknown): string[] => (Array.isArray(x) ? (x as string[]) : []);

/** The proxy a device runs, or null. */
export function proxyOf(d: Device | undefined): ProxyConf | null {
  const s = d && d.appServices ? d.appServices.get('proxy') : undefined;
  if (!d || !s) return null;
  const v = s.values;
  const up = typeof v.upstream === 'string' ? parseAddress(v.upstream) : null;
  const listener = num(v.listener);
  const reverse = v.mode === 'reverse';
  const published: Published[] = [];
  if (reverse) {
    if (listener !== undefined && up) published.push({ name: '', port: listener, servers: [], address: up, serverPort: num(v.upstream_port) || listener });
    for (const x of s.lists.published || []) {
      const port = num(x.port);
      if (port !== undefined) published.push({ name: String(x.name || ''), port, servers: texts(x.servers), serverPort: num(x.server_port) || port });
    }
  }
  return {
    device: d.id,
    mode: reverse ? 'reverse' : 'forward',
    listener: reverse ? undefined : listener,
    clients: reverse ? [] : texts(v.clients),
    ...(!reverse && up ? { parent: { address: up, port: num(v.upstream_port) || 3128 } } : {}),
    allowed: reverse ? [] : (s.lists.allowed || []).map((x) => ({ to: String(x.destination || 'any'), port: num(x.port) })),
    published,
  };
}

/** Every TCP port a proxy listens on, in ascending order. */
export function proxyPorts(p: ProxyConf): number[] {
  const all = p.mode === 'forward' ? (p.listener === undefined ? [] : [p.listener]) : p.published.map((x) => x.port);
  return Array.from(new Set(all)).sort((a, b) => a - b);
}

/** The forward proxy a client's TCP connection to a port goes through: the first by id that names it as a client. */
export function clientProxy(m: Model, client: string, port: number, to: string | undefined): ProxyConf | null {
  if (PROXIED_PORTS.indexOf(port) < 0) return null;
  const found: ProxyConf[] = [];
  for (const d of m.devices) {
    const p = d.id === client ? null : proxyOf(d);
    if (p && p.mode === 'forward' && p.listener !== undefined && p.clients.indexOf(client) >= 0) found.push(p);
  }
  found.sort((a, b) => (a.device < b.device ? -1 : 1));
  // (a connection to the proxy itself is no request through it)
  return found.length && found[0].device !== to ? found[0] : null;
}

/** Why a forward proxy doesn't open a connection to an address and port ('' it does). */
export function proxyRefusal(p: ProxyConf, to: IpAddr, port: number): string {
  if (!p.allowed.length) return '';
  const fits = (x: { to: string; port?: number }): boolean => {
    if (x.port !== undefined && x.port !== port) return false;
    if (x.to === 'any') return true;
    const net = parsePrefix(x.to, false);
    return !!net && inPrefix(net, to);
  };
  return p.allowed.some(fits) ? '' : `${p.device} does not allow ${formatAddr(to)} port ${port}: it is none of its allowed destinations`;
}
