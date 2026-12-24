/**
 * The exchanges a device's services imply, as relations the simulation
 * runs (they are not added to the model, and not drawn): an NTP server's
 * requests to its upstreams, an AAA server's clients' authentication
 * requests, a syslog collector's senders' messages, a monitoring server's
 * SNMP polls of its targets, a controller-managed access point's CAPWAP
 * control channel to its controller. An exchange a relation of the model
 * already describes (the same protocol between the same two devices) is not
 * added again.
 *
 * AAA, syslog and NTP clients come from both the service and the clients' device
 * settings (service-clients.ts), each pair once.
 *
 * An NTP upstream is an address, not a device: its relation carries the
 * address configured (the attribute `upstream`), the session asks exactly
 * that address, and two upstreams that are two addresses of one server are
 * two associations. Which device has the address is the one the client's
 * traffic reaches (`owner`: the simulation's forwarding context), so an
 * address two VRFs both have is not the first device listed.
 */
import { addressHolders } from '../names';
import { ntpUpstreams, serviceClients } from '../service-clients';
import { protocolBase } from '../../model/protocols';
import { Model, Relation, relationDevices } from '../../model/types';
import { SERVICE_PROTO_ATTR } from '../relation-profile';

/** The address an NTP upstream relation asks (its configured upstream), or undefined for any other relation. */
export function upstreamOf(r: Relation): string | undefined {
  const a = r.attrs.find(([k]) => k === 'upstream');
  return a ? a[1] : undefined;
}

/**
 * The relations a model's services imply (see the module comment), in a stable order. `owner`: which device an
 * address several devices have is, seen from a client (null: it can't be told — no relation is made up).
 */
export function serviceRelations(model: Model, owner: (client: string, address: string) => string | null = () => null): Relation[] {
  const out: Relation[] = [];
  // (looked up by key: a collector can list thousands of senders)
  const drawn = new Map<string, Set<Relation>>();
  for (const r of model.relations) {
    const base = protocolBase(model.protocols, r.protocol);
    for (const d of relationDevices(r)) {
      const k = JSON.stringify([base, d]);
      const s = drawn.get(k);
      if (s) s.add(r);
      else drawn.set(k, new Set([r]));
    }
  }
  const made = new Set<string>();
  const madeKey = (protocol: string, a: string, b: string, upstream?: string): string => JSON.stringify([protocol, a, b, upstream === undefined ? null : upstream]);
  const has = (protocol: string, a: string, b: string, upstream?: string): boolean => {
    if (made.has(madeKey(protocol, a, b, upstream))) return true;
    const x = drawn.get(JSON.stringify([protocol, a]));
    const y = drawn.get(JSON.stringify([protocol, b]));
    if (!x || !y) return false;
    const [few, many] = x.size <= y.size ? [x, y] : [y, x];
    return Array.from(few).some((r) => many.has(r));
  };
  const add = (id: string, protocol: string, client: string, server: string, label: string, upstream?: string, proto?: string): void => {
    if (client === server || !model.index.devices.has(client) || !model.index.devices.has(server) || has(protocol, client, server, upstream)) return;
    made.add(madeKey(protocol, client, server, upstream));
    const attrs: Array<[string, string]> = [];
    if (upstream) attrs.push(['upstream', upstream]);
    if (proto) attrs.push([SERVICE_PROTO_ATTR, proto]);
    out.push({ id, protocol, category: 'service', label, endpoints: [{ device: client }, { device: server }], over: [], direction: 'unidirectional', attrs, line: 0 });
  };
  const list = (v: unknown): string[] => (Array.isArray(v) ? (v as unknown[]).map((x) => String(x)) : []);
  for (const d of model.devices.slice().sort((x, y) => (x.id < y.id ? -1 : x.id > y.id ? 1 : 0))) {
    const svc = d.appServices;
    ntpUpstreams(model, d.id).forEach((u, k) => {
      const hs = addressHolders(model, u);
      const o = hs.length === 1 ? hs[0] : hs.length > 1 ? owner(d.id, u) : null;
      if (o) add(`ntp-of-${d.id}-${k + 1}`, 'ntp', d.id, o, `NTP: ${d.id} asks ${o} at ${u}`, u);
    });
    if (svc) {
      const aaa = svc.get('aaa');
      // (TACACS+ is TCP 49, RADIUS UDP 1812: what the server listens on, listeners.ts)
      if (aaa) for (const { client: c } of serviceClients(model, d.id, 'aaa', owner)) add(`aaa-${c}-${d.id}`, 'radius', c, d.id, `AAA: ${c} authenticates at ${d.id}`, undefined, aaa.values.protocol === 'tacacs' ? 'TCP 49' : undefined);
      const log = svc.get('syslog');
      // (the collector's own port and transport, as it listens: listeners.ts; UDP 514 is the profile's)
      const logProto = log ? `${log.values.transport === 'tcp' ? 'TCP' : 'UDP'} ${typeof log.values.port === 'number' ? log.values.port : 514}` : '';
      if (log) for (const { client: s } of serviceClients(model, d.id, 'syslog', owner)) add(`syslog-${s}-${d.id}`, 'syslog', s, d.id, `Syslog: ${s} logs to ${d.id}`, undefined, logProto === 'UDP 514' ? undefined : logProto);
      // SNMP: the manager is the relation's last endpoint (it polls each agent)
      const mon = svc.get('monitoring');
      if (mon) for (const t of list(mon.values.targets)) add(`snmp-${t}-${d.id}`, 'snmp', t, d.id, `Monitoring: ${d.id} polls ${t}`);
    }
    if (d.wireless && d.wireless.controller) add(`capwap-${d.id}`, 'capwap', d.id, d.wireless.controller, `CAPWAP: ${d.id} to its controller ${d.wireless.controller}`);
  }
  return out;
}
