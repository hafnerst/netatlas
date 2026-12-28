/**
 * A communication-matrix row and the connections of the model: a row says what a device permits, not what happens, so
 * no row is ever drawn by itself. Each row has a state — its traffic is modelled by a relation, covered by an automatic
 * connection (implied.ts), not modelled, or no connection at all — and for one that is not modelled, the relation that
 * Create relation writes.
 *
 * A row can be a connection when its action lets traffic through (ACCEPT, ACCEPT_LOG, INSPECT), its source and its
 * destination are each one device of the model, and `p-type` with `d-port` names a service: one port or a list of up to
 * ROW_PORTS_MAX. An end is one device by its host cell (a device, "device:interface", or a host of the host list or an
 * address that one device has) with its address cell empty or one address; a network, a prefix or ANY is no device.
 *
 * A relation carries a row's traffic when it joins the two devices with that transport and port, as the simulation
 * reads it (relation-profile.ts): from its clients to its server, its last endpoint, or either way when it is
 * bidirectional or a session between peers. Pure.
 */
import { parsePrefix } from '../model/ip';
import { compareNames } from '../model/order';
import { builtinProtocols, protocolBase } from '../model/protocols';
import { RulesetRow, asciiLower, asciiUpper, cellText, isAny, parsePortsCell } from '../model/ruleset';
import { Model, Relation, relationDevices } from '../model/types';
import { ImpliedConnection, NewRelation, impliedConnections } from './implied';
import { SERVICE_PROTO_ATTR, profileTransport, relationProfile } from './relation-profile';
import { hostDevices } from './service-clients';
import { relationTransport } from './policy';

/** The longest port list that still names one service. */
export const ROW_PORTS_MAX = 4;

const LETS_THROUGH = ['ACCEPT', 'ACCEPT_LOG', 'INSPECT'];

export interface RowEnd {
  device: string;
  iface?: string;
}

/** The traffic of a row that can be a connection. */
export interface RowTraffic {
  from: RowEnd;
  to: RowEnd;
  /** "TCP", "UDP" or "SCTP" */
  transport: 'TCP' | 'UDP' | 'SCTP';
  ports: number[];
  /** BI: either side opens */
  both: boolean;
}

export type RowConnection =
  | { state: 'modelled'; relation: string; relations: string[]; text: string }
  | { state: 'auto'; connection: ImpliedConnection; text: string }
  /** `ports`: those nothing carries yet; `partly`: the relations that carry the others */
  | { state: 'none'; traffic: RowTraffic; ports: number[]; partly: string[]; text: string }
  | { state: 'not-a-connection'; why: string; text: string };

/** Ports a protocol uses beside the simulated one: a relation of it carries them too. */
const COMPANIONS: { readonly [base: string]: ReadonlyArray<{ transport: string; port: number }> } = {
  capwap: [{ transport: 'UDP', port: 5247 }],
  dns: [{ transport: 'TCP', port: 53 }],
  radius: [{ transport: 'UDP', port: 1813 }],
  dhcp: [{ transport: 'UDP', port: 68 }],
};

interface Carrier {
  relation: string;
  devices: string[];
  /** a service: its last endpoint (the server; SNMP's manager, which asks the others: `polls`), one end of all its traffic */
  last?: string;
  polls: boolean;
  /** only its clients open: the relation is unidirectional */
  oneWay: boolean;
  has(transport: string, port: number): boolean;
}

interface RowIndex {
  carriers: Map<string, Carrier[]>;
  implied: Map<string, ImpliedConnection[]>;
  hosts: Map<string, string[]>;
}

const cache = new WeakMap<Model, RowIndex>();
const cmp = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);
const pairKey = (a: string, b: string): string => (a < b ? `${a}>${b}` : `${b}>${a}`);

function carrierOf(model: Model, r: Relation): Carrier {
  const base = protocolBase(model.protocols, r.protocol);
  const prof = relationProfile(model, r);
  const t = profileTransport(prof.proto);
  const also = relationTransport(model, r.protocol);
  const written = r.attrs.some(([k]) => k === SERVICE_PROTO_ATTR);
  const devices = relationDevices(r);
  const c: Carrier = {
    relation: r.id,
    devices,
    polls: !!prof.fromServer,
    oneWay: r.direction === 'unidirectional',
    has: (transport, port) =>
      (t.proto === transport.toLowerCase() && t.ports.indexOf(port) >= 0) ||
      (!written && !!also && also.proto === transport.toLowerCase() && t.proto === also.proto && r.protocol.trim().toLowerCase() === base && also.ports.indexOf(port) >= 0) ||
      (!written && (COMPANIONS[base] || []).some((x) => x.transport === transport && x.port === port)),
  };
  if (prof.behaviour === 'service' || prof.behaviour === 'custom' || prof.behaviour === 'dhcp-server' || prof.behaviour === 'pppoe-server') c.last = devices[devices.length - 1];
  return c;
}

function indexOf(model: Model): RowIndex {
  let ix = cache.get(model);
  if (ix) return ix;
  ix = { carriers: new Map(), implied: new Map(), hosts: new Map() };
  const put = <T>(m: Map<string, T[]>, k: string, x: T): void => {
    const l = m.get(k);
    if (l) l.push(x);
    else m.set(k, [x]);
  };
  for (const r of model.relations.slice().sort((a, b) => cmp(a.id, b.id))) {
    const c = carrierOf(model, r);
    // (by device: a relation of many endpoints has too many pairs to list)
    for (const d of c.devices) put(ix.carriers, d, c);
  }
  for (const c of impliedConnections(model).connections) put(ix.implied, pairKey(c.client, c.server), c);
  for (const h of model.hosts) for (const n of [h.name].concat(h.aliases || [])) put(ix.hosts, asciiLower(cellText(n)), h.ip);
  cache.set(model, ix);
  return ix;
}

const isHostPrefix = (t: string): boolean => {
  const p = parsePrefix(t, false);
  return !!p && (t.indexOf('/') < 0 || p.prefix === (p.version === 4 ? 32 : 128));
};

/** The one device a source or destination is, or why it is none. */
function rowEnd(model: Model, ix: RowIndex, row: RulesetRow, side: 's' | 'd'): RowEnd | string {
  const what = side === 's' ? 'source' : 'destination';
  const host = cellText(row[`${side}-host`]);
  const ip = cellText(row[`${side}-ip`]);
  if (isAny(ip) || (!ip && isAny(host))) return `its ${what} is ANY`;
  if (ip && !parsePrefix(ip, false)) return `its ${side}-ip is no address`;
  if (ip && !isHostPrefix(ip)) return `its ${what} is a network (${ip}), not one device`;
  const byAddress = (t: string): RowEnd | string => {
    const a = t.split('/')[0];
    const hs = hostDevices(model, a);
    if (hs.length === 1) return { device: hs[0] };
    return hs.length ? `${hs.length} devices have the ${what} address ${a}` : `no device of the model has the ${what} address ${a}`;
  };
  let named: RowEnd | null = null;
  if (model.index.devices.has(host)) named = { device: host };
  else if (model.index.networks.has(host)) return `its ${what} is a network (${host}), not one device`;
  else {
    const i = model.index.interfaces.get(host);
    if (i) named = { device: i.device, iface: i.id };
  }
  if (named) {
    // (an address no device has beside a device's name: a virtual or translated one, the name says which device)
    const hs = ip ? hostDevices(model, ip.split('/')[0]) : [];
    return hs.length && hs.indexOf(named.device) < 0 ? `its ${side}-host is ${named.device}, but its ${side}-ip ${ip} is ${hs[0]}’s` : named;
  }
  if (ip) return byAddress(ip);
  if (!host) return `it names no ${what}`;
  if (parsePrefix(host, false)) return isHostPrefix(host) ? byAddress(host) : `its ${what} is a network (${host}), not one device`;
  const listed = Array.from(new Set(ix.hosts.get(asciiLower(host)) || []));
  if (listed.length === 1) return isHostPrefix(listed[0]) ? byAddress(listed[0]) : `its ${what} ${host} is a network (${listed[0]}), not one device`;
  return listed.length ? `the host list has several addresses for ${host}` : `its ${what} ${host} is no device of the model`;
}

/** The traffic of a row that can be a connection, or why it is none. */
export function rowTraffic(model: Model, row: RulesetRow): RowTraffic | string {
  const action = asciiUpper(cellText(row.action));
  if (LETS_THROUGH.indexOf(action) < 0) return action ? `its action is ${action}` : 'it has no action';
  const dir = asciiUpper(cellText(row.dir));
  if (dir === 'MC' || dir === 'BC') return `it is a ${dir === 'MC' ? 'multicast' : 'broadcast'} flow`;
  const p = asciiUpper(cellText(row['p-type']));
  if (p !== 'TCP' && p !== 'UDP' && p !== 'SCTP') return p ? `${p} names no service port` : 'it has no protocol';
  const cell = parsePortsCell(row['d-port'] || '');
  if ('problem' in cell) return cellText(row['d-port']) ? 'its d-port is no port' : 'it has no destination port';
  if (cell.any) return 'its destination port is ANY';
  if (cell.ranges.some((r) => r.from !== r.to)) return 'its destination is a range of ports, not one service';
  const ports = Array.from(new Set(cell.ranges.map((r) => r.from))).sort((a, b) => a - b);
  if (ports.length > ROW_PORTS_MAX) return `it lists ${ports.length} ports, not one service`;
  const ix = indexOf(model);
  const from = rowEnd(model, ix, row, 's');
  if (typeof from === 'string') return from;
  const to = rowEnd(model, ix, row, 'd');
  if (typeof to === 'string') return to;
  if (from.device === to.device) return `both ends are ${from.device}`;
  return { from, to, transport: p, ports, both: dir === 'BI' };
}

/** The relations and automatic connections that carry one port of a row's traffic. */
function carrying(model: Model, ix: RowIndex, t: RowTraffic, port: number): { relations: string[]; implied: ImpliedConnection[] } {
  const a = t.from.device;
  const b = t.to.device;
  const relations = (ix.carriers.get(a) || []).filter((c) => {
    if (c.devices.indexOf(b) < 0 || !c.has(t.transport, port)) return false;
    if (c.last === undefined) return true;
    // (between two clients of the relation nothing flows)
    if (c.last !== a && c.last !== b) return false;
    return t.both || !c.oneWay || c.last === (c.polls ? a : b);
  });
  const implied = (ix.implied.get(pairKey(a, b)) || []).filter((c) => c.transport === t.transport.toLowerCase() && c.ports.indexOf(port) >= 0 && (t.both || c.client === a));
  return { relations: relations.map((c) => c.relation), implied };
}

const service = (t: RowTraffic, ports = t.ports): string => `${t.transport} ${ports.join('/')}`;

/**
 * Is a row's traffic modelled (see the module comment)? `device` has the row; the state doesn't depend on it today (a row
 * names its ends itself), but it is part of the question.
 */
export function rowConnection(model: Model, device: string, row: RulesetRow): RowConnection {
  void device;
  const named = cellText(row.relation);
  if (named && model.index.relations.has(named)) return { state: 'modelled', relation: named, relations: [named], text: `Modelled by the relation ${named}` };
  const t = rowTraffic(model, row);
  if (typeof t === 'string') return { state: 'not-a-connection', why: t, text: `Not a connection: ${t}` };
  const ix = indexOf(model);
  const relations: string[] = [];
  let implied: ImpliedConnection | null = null;
  const open: number[] = [];
  for (const p of t.ports) {
    const c = carrying(model, ix, t, p);
    for (const r of c.relations) if (relations.indexOf(r) < 0) relations.push(r);
    if (!c.relations.length && c.implied.length) implied = implied || c.implied[0];
    else if (!c.relations.length) open.push(p);
  }
  if (!open.length && relations.length) return { state: 'modelled', relation: relations[0], relations, text: `Modelled by the relation${relations.length > 1 ? 's' : ''} ${relations.join(', ')}` };
  if (!open.length && implied) return { state: 'auto', connection: implied, text: `Automatic connection, from ${implied.sources.map((s) => s.text).join(' and ')}` };
  return { state: 'none', traffic: t, ports: open, partly: relations, text: `Not modelled: ${t.from.device} → ${t.to.device}, ${service(t, open)}` };
}

let byPort: Map<string, string> | null = null;

/** The built-in service protocol of a port ("TCP 443" → "https"), if there is one. */
function protocolOfPort(model: Model, transport: string, port: number): string | undefined {
  if (!byPort) {
    byPort = new Map();
    // (NetFlow's second port is IPFIX, TACACS+ is a name of its own: relation-profile.ts)
    for (const [k, p] of [['UDP 4739', 'ipfix'], ['UDP 6343', 'sflow'], ['TCP 49', 'tacacs']]) byPort.set(k, p);
    const all = builtinProtocols();
    const plain = { protocols: all } as unknown as Model;
    for (const def of Array.from(all.values())) {
      const t = def.category === 'service' ? relationTransport(plain, def.id) : null;
      for (const p of t ? t.ports : []) if (!byPort.has(`${t!.proto.toUpperCase()} ${p}`)) byPort.set(`${t!.proto.toUpperCase()} ${p}`, def.id);
    }
  }
  const found = byPort.get(`${transport} ${port}`);
  if (found === undefined) return undefined;
  // (a protocol of that name the file defines itself is another one)
  const own = model.protocols.get(found);
  return own && own.custom ? undefined : found;
}

/** A relation Create relation writes, and the rows it is for (each gets it as its `relation:`). */
export interface PlannedRelation {
  relation: NewRelation;
  rows: Array<{ device: string; row: RulesetRow }>;
  /** "web1 → db1, TCP 5432" */
  text: string;
}

function planned(model: Model, t: RowTraffic, ports: number[]): NewRelation {
  const one = protocolOfPort(model, t.transport, ports[0]);
  const all = !!one && ports.every((p) => protocolOfPort(model, t.transport, p) === one || (COMPANIONS[protocolBase(model.protocols, one)] || []).some((c) => c.transport === t.transport && c.port === p));
  const text = `${t.transport} ${ports.join('/')}`;
  // (a protocol name has no space: "tcp-8443", shown as its label "TCP 8443")
  const slug = text.toLowerCase().replace(/[^a-z0-9]+/g, '-');
  const protocol = all && one ? one : slug;
  // SNMP polling is written with its manager last, the end that asks (sim-profiles.ts `fromServer`)
  const flip = protocol === 'snmp';
  const [a, b] = flip ? [t.to, t.from] : [t.from, t.to];
  const end = (e: RowEnd): { device: string; iface?: string } => (e.iface === undefined ? { device: e.device } : { device: e.device, iface: e.iface });
  return { id: `${protocol}-${t.from.device}-${t.to.device}`, protocol, category: 'service', ...(protocol === slug ? { label: text } : {}), endpoints: [end(a), end(b)], direction: t.both ? 'bidirectional' : 'unidirectional', attrs: [[SERVICE_PROTO_ATTR, text]] };
}

/**
 * The relations to write for rows (of one matrix or several): one for each traffic nothing carries yet. Rows with the
 * same ends, transport and ports share one, a UNI row with a BI one too; a row that is modelled, automatic or no
 * connection is in `skipped`. In the rows' order.
 */
export function relationsForRows(model: Model, rows: ReadonlyArray<{ device: string; row: RulesetRow }>): { create: PlannedRelation[]; skipped: Array<{ device: string; row: RulesetRow; text: string }> } {
  const plans: Array<{ t: RowTraffic; ports: number[]; rows: Array<{ device: string; row: RulesetRow }> }> = [];
  const by = new Map<string, typeof plans>();
  const skipped: Array<{ device: string; row: RulesetRow; text: string }> = [];
  for (const x of rows) {
    const c = rowConnection(model, x.device, x.row);
    if (c.state !== 'none') {
      skipped.push({ device: x.device, row: x.row, text: c.text });
      continue;
    }
    const t = c.traffic;
    const key = `${pairKey(t.from.device, t.to.device)} ${t.transport} ${c.ports.join('/')}`;
    const known = by.get(key) || [];
    // (the other way round it is the same connection only when either side opens it)
    const same = known.find((p) => p.t.from.device === t.from.device || p.t.both || t.both);
    if (same) {
      const turned = same.t.from.device !== t.from.device;
      const iface = (a: RowEnd, b: RowEnd): RowEnd => (a.iface === b.iface ? a : { device: a.device });
      same.t = { ...same.t, from: iface(same.t.from, turned ? t.to : t.from), to: iface(same.t.to, turned ? t.from : t.to), both: same.t.both || t.both };
      same.rows.push(x);
      continue;
    }
    const p = { t, ports: c.ports, rows: [x] };
    plans.push(p);
    by.set(key, known.concat([p]));
  }
  return { create: plans.map((p) => ({ relation: planned(model, p.t, p.ports), rows: p.rows, text: `${p.t.from.device} ${p.t.both ? '↔' : '→'} ${p.t.to.device}, ${service(p.t, p.ports)}` })), skipped };
}

/** What Create relation writes for one row; null when the row has its relation, an automatic connection or no connection. */
export function relationForRow(model: Model, device: string, row: RulesetRow): NewRelation | null {
  const { create } = relationsForRows(model, [{ device, row }]);
  return create.length ? create[0].relation : null;
}

/** The devices whose matrices have rows that are not modelled, with how many, by name (bulk creation over the model). */
export function unmodelledRows(model: Model): Array<{ device: string; rows: RulesetRow[] }> {
  return model.devices
    .filter((d) => !!d.commMatrix && d.commMatrix.length > 0)
    .map((d) => ({ device: d.id, rows: (d.commMatrix as RulesetRow[]).filter((r) => rowConnection(model, d.id, r).state === 'none') }))
    .filter((x) => x.rows.length > 0)
    .sort((a, b) => compareNames(a.device, b.device));
}
