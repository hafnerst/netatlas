/**
 * What a device listens on because of its services and applications: one
 * definition for validation (binding conflicts), the simulation (which
 * ports are open, and on which addresses) and the details. Pure.
 *
 * A service listens on all of the device's addresses, on its port (the
 * profile's conventional one when none is written: NTP udp/123, an MQTT
 * broker tcp/1883 …). A listener application listens on its port, on all
 * addresses or, with `bind`, on one interface's addresses only.
 */
import { appProfile } from '../model/applications';
import { capabilities } from '../model/capabilities';
import { ptpMode } from '../model/ptp';
import { SYSLOG_PORTS } from '../model/settings-catalog';
import { Device, Model, Relation, TRANSFER_PROFILES, relationDevices } from '../model/types';
import { isContainer } from '../model/virtual';
import { PortRule, parsePorts, portsMatch } from './ports';
import { profileTransport, relationProfile } from './relation-profile';
import { proxyOf, proxyPorts } from './proxy';
import type { ParamValue } from './sim/params';

const cmp = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);

export interface Listener {
  proto: 'tcp' | 'udp';
  port: number;
  /** listens on this interface's addresses only (none: all of the device's) */
  bind?: string;
  /** what listens: a service ("NTP") or an application ("app:registers") */
  owner: string;
  /** the application's id, when an application listens */
  app?: string;
}

/** The conventional port of the MQTT broker service (IANA: 1883 without TLS). */
export const MQTT_PORT = 1883;

/** The port of the NTS key exchange (RFC 8915). */
export const NTS_PORT = 4460;

/** What a syslog collector's service listens on: its transport and port, or their defaults (TLS is a TCP connection). */
export function syslogListener(v: { [key: string]: unknown }): { transport: 'udp' | 'tcp' | 'tls'; proto: 'udp' | 'tcp'; port: number } {
  const transport = v.transport === 'tcp' || v.transport === 'tls' ? v.transport : 'udp';
  return { transport, proto: transport === 'udp' ? 'udp' : 'tcp', port: typeof v.port === 'number' ? v.port : SYSLOG_PORTS[transport] };
}

/** The ports a device's services listen on (all addresses). */
export function serviceListeners(d: Device | undefined): Listener[] {
  const out: Listener[] = [];
  if (!d) return out;
  const add = (proto: 'tcp' | 'udp', port: number, owner: string): void => {
    if (!out.some((x) => x.proto === proto && x.port === port)) out.push({ proto, port, owner });
  };
  const s = d.appServices;
  if (s) {
    const ntp = s.get('ntp');
    if (ntp) add('udp', 123, 'NTP');
    if (ntp && ntp.values.nts === true) add('tcp', NTS_PORT, 'NTS key exchange');
    const aaa = s.get('aaa');
    if (aaa) aaa.values.protocol === 'tacacs' ? add('tcp', 49, 'AAA') : add('udp', 1812, 'AAA');
    const log = s.get('syslog');
    if (log) {
      const at = syslogListener(log.values);
      add(at.proto, at.port, 'Syslog collector');
    }
    const px = proxyOf(d);
    for (const port of px ? proxyPorts(px) : []) add('tcp', port, 'Proxy');
    const lb = s.get('load_balancing');
    if (lb && typeof lb.values.port === 'number') add('tcp', lb.values.port as number, 'Load balancing');
    if (s.has('wireless_controller')) add('udp', 5246, 'Wireless controller');
    const st = s.get('storage');
    for (const p of st && Array.isArray(st.values.protocols) ? (st.values.protocols as string[]) : []) add('tcp', p === 'nfs' ? 2049 : p === 'smb' ? 445 : 3260, 'Storage service');
    const mq = s.get('mqtt_broker');
    if (mq) add('tcp', typeof mq.values.port === 'number' ? (mq.values.port as number) : MQTT_PORT, 'MQTT broker');
    const ptp = s.get('ptp');
    if (ptp && ptpMode(ptp.values).transport !== 'ethernet') {
      add('udp', 319, 'PTP (event messages)');
      add('udp', 320, 'PTP (general messages)');
    }
  }
  return out;
}

/** The ports its listener applications listen on, each with its bind interface. */
export function appListeners(d: Device | undefined): Listener[] {
  const out: Listener[] = [];
  for (const a of d && d.applications ? d.applications : []) {
    const p = appProfile(a.profile);
    if (!p || !p.listener || a.port === undefined) continue;
    out.push({ proto: p.transport, port: a.port, bind: a.bind, owner: `application ${a.id}`, app: a.id });
  }
  return out;
}

/** Everything a device listens on: its services' ports, then its applications'. */
export function deviceListeners(d: Device | undefined): Listener[] {
  return serviceListeners(d).concat(appListeners(d));
}

/**
 * A service a device offers, as a communication check names it
 * ("ntp-1/ntp", "core/dns"): its id, what it is called, and the transport
 * and port clients use. The DNS and DHCP servers are network services
 * (`services: dns / dhcp`); the others are the registry services that
 * listen (serviceListeners). A service with several ports (storage, PTP)
 * gives one entry per port; the first has the service's id.
 */
export interface NamedService {
  id: string;
  label: string;
  proto: 'tcp' | 'udp';
  port: number;
  /** listens on this address only (a DNS server's `listen`) */
  address?: string;
}

const SERVICE_IDS: Array<[string, string]> = [
  ['NTP', 'ntp'],
  ['NTS key exchange', 'nts-ke'],
  ['AAA', 'aaa'],
  ['Syslog collector', 'syslog'],
  ['Proxy', 'proxy'],
  ['Load balancing', 'load_balancing'],
  ['Wireless controller', 'wireless_controller'],
  ['Storage service', 'storage'],
  ['MQTT broker', 'mqtt_broker'],
  ['PTP (event messages)', 'ptp'],
  ['PTP (general messages)', 'ptp-general'],
];

/** The DNS and DHCP servers of a device (`services: dns / dhcp`): their ports, and the only address a DNS server listens on. */
export function netServiceListeners(d: Device | undefined): NamedService[] {
  const ns = d && d.netServices;
  const out: NamedService[] = [];
  if (ns && ns.dns) out.push(ns.dns.listen ? { id: 'dns', label: 'DNS server', proto: 'udp', port: 53, address: ns.dns.listen } : { id: 'dns', label: 'DNS server', proto: 'udp', port: 53 });
  if (ns && ns.dhcp) out.push({ id: 'dhcp', label: 'DHCP server', proto: 'udp', port: 67 });
  return out;
}

/** The services of a device a communication check can name, in a fixed order (DNS, DHCP, then the registry's). */
export function namedServices(d: Device | undefined): NamedService[] {
  const out: NamedService[] = netServiceListeners(d);
  if (!d) return out;
  const seen = new Set<string>();
  for (const l of serviceListeners(d)) {
    const m = SERVICE_IDS.find(([owner]) => owner === l.owner);
    let id = m ? m[1] : l.owner.toLowerCase().replace(/[^a-z0-9]+/g, '_');
    if (seen.has(id)) id = `${id}-${l.port}`;
    seen.add(id);
    out.push({ id, label: l.owner, proto: l.proto, port: l.port });
  }
  return out;
}

/** Two listeners claim the same transport, port and address (both on all addresses, or one on all, or the same interface)? */
export function listenersConflict(a: Listener, b: Listener): boolean {
  return a.proto === b.proto && a.port === b.port && (a.bind === undefined || b.bind === undefined || a.bind === b.bind);
}

/** What a device listens on: the port rules, whether its `listening` attribute wrote them, and the rule in words. */
export interface Listening {
  rules: PortRule[];
  written: boolean;
  text: string;
}

/** The ports of the relations a device serves (a load balancer: also those it passes requests on to). */
export function relationServerPorts(m: Model, dev: string, relations: readonly Relation[] = m.relations): PortRule[] {
  const rules: PortRule[] = [];
  const d = m.index.devices.get(dev);
  const relay = !!d && capabilities(d).loadBalancing;
  for (const r of relations) {
    const devs = relationDevices(r);
    if (devs.indexOf(dev) < 0) continue;
    const prof = relationProfile(m, r);
    const t = profileTransport(prof.proto);
    if (t.proto === 'other') continue;
    // a load balancer listens on the ports of the services it passes on
    const server = prof.behaviour === 'service' || prof.behaviour === 'custom' ? relay || (prof.fromServer ? devs.slice(0, -1).indexOf(dev) >= 0 : devs[devs.length - 1] === dev) : true;
    if (!server) continue;
    for (const p of t.ports) if (!rules.some((x) => x.proto === t.proto && x.from === p)) rules.push({ proto: t.proto, from: p, to: p });
  }
  return rules;
}

/**
 * The ports a device listens on, for the simulation and the static analysis
 * alike: its `listening` attribute when it has one (`own`: the value in
 * effect), else a protocol break's transfer profiles, else the ports of the
 * relations it serves, of its services and applications, and of what a
 * container publishes.
 */
export function deviceListening(m: Model, dev: string, own: ParamValue | undefined): Listening {
  if (own !== undefined) {
    const r = parsePorts(String(own) || 'none');
    return { rules: 'list' in r ? r.list : [], written: true, text: `listening ${String(own) || 'on nothing'} (device)` };
  }
  const md = m.index.devices.get(dev);
  const caps = md ? capabilities(md) : null;
  if (md && caps && caps.sessionBreak && caps.securityGateway) {
    const prof = (md.separation ? md.separation.profiles : []).filter((x) => x.listenPort !== undefined && TRANSFER_PROFILES.some((k) => k.id === x.type));
    const pr: PortRule[] = prof.map((x) => ({ proto: (TRANSFER_PROFILES.find((k) => k.id === x.type) as (typeof TRANSFER_PROFILES)[number]).transport, from: x.listenPort as number, to: x.listenPort as number }));
    return { rules: pr, written: false, text: pr.length ? `listening on its transfer profiles' ports: ${prof.map((x) => `${x.id} at ${x.listenInterface} port ${x.listenPort}`).join(', ')}` : 'a protocol break without transfer profiles: no port open' };
  }
  const rules = relationServerPorts(m, dev);
  // the ports of the services it runs (NTP, AAA, syslog, a proxy's listener, storage, an application …)
  for (const x of serviceListening(md)) if (!rules.some((y) => y.proto === x.proto && y.from === x.from)) rules.push(x);
  // its DNS and DHCP servers (services: dns / dhcp), as a communication check's listener layer takes them
  for (const x of netServiceListeners(md)) if (!rules.some((y) => y.proto === x.proto && y.from === x.port)) rules.push({ proto: x.proto, from: x.port, to: x.port });
  // a container serves the ports it publishes
  if (md && isContainer(md)) for (const i of md.logical) for (const p of i.publish || []) if (!rules.some((x) => x.proto === p.protocol && x.from === p.port)) rules.push({ proto: p.protocol, from: p.port, to: p.port });
  rules.sort((a, b) => cmp(a.proto, b.proto) || a.from - b.from);
  return { rules, written: false, text: rules.length ? `listening on the ports of the relations and services it serves${md && isContainer(md) ? ' and the ports it publishes' : ''}: ${rules.map((r) => r.proto + '/' + r.from).join(', ')}` : 'serving no relation: no port open' };
}

/** The interfaces a port is bound to: a protocol break's transfer profiles', or where only bound applications listen on it (else null: all addresses). */
export function boundInterfaces(m: Model, dev: string, proto: 'tcp' | 'udp', port: number, relRules: PortRule[] = relationServerPorts(m, dev)): string[] | null {
  const md = m.index.devices.get(dev);
  // (a protocol break listens where its transfer profiles say, never at its other addresses)
  if (md && capabilities(md).sessionBreak && capabilities(md).securityGateway) {
    const at = (md.separation ? md.separation.profiles : []).filter((x) => x.listenInterface !== undefined && x.listenPort === port && TRANSFER_PROFILES.some((k) => k.id === x.type && k.transport === proto));
    return at.length ? Array.from(new Set(at.map((x) => x.listenInterface as string))).sort(cmp) : null;
  }
  const mine = appListeners(md).filter((x) => x.proto === proto && x.port === port);
  if (!mine.length || mine.some((x) => x.bind === undefined)) return null;
  if (serviceListeners(md).some((x) => x.proto === proto && x.port === port)) return null;
  if (portsMatch(relRules, proto, port)) return null;
  return mine.map((x) => x.bind as string);
}

/**
 * Does something of the device itself listen on a port at an interface: a service, an application (at its bind
 * interface), its DNS or DHCP server, a container's published port, a protocol break's transfer profile? The ports of
 * the relations it serves are not in it: they say what is asked, not what listens.
 */
export function ownListener(d: Device | undefined, proto: string, port: number, iface: string | undefined): boolean {
  if (!d) return false;
  const c = capabilities(d);
  if (c.sessionBreak && c.securityGateway) return (d.separation ? d.separation.profiles : []).some((x) => x.listenPort === port && (x.listenInterface === undefined || x.listenInterface === iface) && TRANSFER_PROFILES.some((k) => k.id === x.type && k.transport === proto));
  if (deviceListeners(d).some((x) => x.proto === proto && x.port === port && (x.bind === undefined || x.bind === iface))) return true;
  if (netServiceListeners(d).some((x) => x.proto === proto && x.port === port)) return true;
  return isContainer(d) && d.logical.some((i) => (i.publish || []).some((p) => p.protocol === proto && p.port === port));
}

/** The `listening` attribute a device's model writes (its `simulation:` block), undefined when it writes none. */
export function writtenListening(d: Device | undefined): ParamValue | undefined {
  const v = d && d.simulation ? d.simulation.get('listening') : undefined;
  return v === undefined ? undefined : v;
}

/** The ports a device's services and applications listen on (analysis/listeners.ts). */
export function serviceListening(d: Device | undefined): PortRule[] {
  const out: PortRule[] = [];
  for (const x of deviceListeners(d)) if (!out.some((y) => y.proto === x.proto && y.from === x.port)) out.push({ proto: x.proto, from: x.port, to: x.port });
  return out;
}
