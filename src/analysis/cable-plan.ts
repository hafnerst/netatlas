/**
 * The cable and port plan: what whoever installs, tests and builds the
 * system needs, read from the configured model. DOM-free and text-free of
 * layout: this module builds the data (rows, sheets, counts, test lines,
 * missing data); the HTML and the CSV files are written from it
 * (cable-plan-csv.ts, the HTML writer).
 *
 * Everything is the configured model, never a runtime fact: a test line says
 * what the configuration expects, and an empty cell is NONE ("—" on paper),
 * never a value. Nothing here is invented: cable length, connector,
 * transceiver, rack unit and serial numbers are not in the format, so they
 * appear only where the model holds them as free-form `attrs`.
 *
 * Order never depends on the order of the file: rows sort by location path,
 * device, then port in natural order ("Gi1/0/2" before "Gi1/0/10").
 *
 * Reused, not copied: location (`groups`), a port's layer 2 role
 * (model/derive.ts portL2), the consistency findings (analysis/checks.ts
 * runChecks), the election of a virtual address (analysis/trace.ts vipHolder).
 */
import { runtimeIpv4, runtimeIpv4Label } from '../model/pppoe';
import { Device, IcClass, Interface, Link, LinkEnd, Model, OpaquePort, ifaceKey } from '../model/types';
import { ROLE_TEXT, SIGNAL_DATA_TEXT } from '../model/interconnect';
import { compareNames } from '../model/order';
import { PoeLine, poeLines } from '../model/poe';
import { PART_KIND_TEXT, allParts, channels, endKey, lengthM, partsLine, partsOf, splitName, splitRefusal, totalLengthM } from '../model/cable-parts';
import { INVISIBLE } from '../model/doc-tree';
import { lagOf, portL2, vlanRangesShown, endL2 } from '../model/derive';
import { parseAddress, parsePrefix, prefixContains } from '../model/ip';
import { runChecks } from './checks';
import { virtualGateways } from './identity';
import { formatAddr } from './ipmath';
import { vipHolder } from './trace';

/** Shown for a value the model does not hold. */
export const NONE = '—';

export interface PlanEnd {
  /** site › building › room › rack, outermost first; empty: the device has no group */
  location: string[];
  device: string;
  deviceLabel: string;
  deviceType: string;
  /** the port id; '' when the end names no port */
  port: string;
  /** the port's configured speed and duplex at this end ('' when not set) */
  speed: string;
  duplex: string;
  /** the aggregate it is a member of ('' when none) */
  aggregate: string;
  /** access, trunk, routed, … ('' when the port has no layer 2 role) */
  mode: string;
  /** every VLAN it carries, as "10, 20, 100-199" ('' when none) */
  vlans: string;
  /** a trunk's native VLAN ('' when none) */
  native: string;
  addresses: string[];
}

/** One leg of a split cable: where it ends, and the parts on it. */
export interface PlanLeg {
  /** the leg's far end */
  end: PlanEnd;
  /** the leg's own label ('' when none) */
  label: string;
  description: string;
  /** the parts on the leg itself, as one line ('' when none) */
  via: string;
  /** the whole way from the trunk end to this end: the trunk's parts, then the leg's */
  channelVia: string;
  /** the segments' total length on that way in metres (null: no segment, or one without a length) */
  lengthM: number | null;
  /** the label text for this end: `<cable> <end> → <trunk end>` */
  labelText: string;
}

export interface CableRow {
  /** 'link' (a cable of `links`) or 'interconnect' (a non-IP one) */
  kind: 'link' | 'interconnect';
  /** an interconnect's class (data, signal or power); '' for a cable */
  class: '' | 'data' | 'signal' | 'power';
  /** the id the label carries: the link's `cable`, else its `id` (an interconnect's `id`) */
  cableId: string;
  /** which one `cableId` is: 'cable' (written as the cable's own id), 'id' (the entry's id: no cable id is written) */
  cableIdSource: 'cable' | 'id';
  /** the entry's own id (`links[].id`, `interconnects[].id`) */
  id: string;
  label: string;
  medium: string;
  speed: string;
  /** 'both ways' or 'one way: A → B' */
  direction: string;
  wirelessNetwork: string;
  /** the interconnect's technology, protocol and connector, as text ('' for a link) */
  technology: string;
  /** what it carries: data (every link, a data interconnect), a signal or power (model/interconnect.ts) */
  cls: IcClass;
  /** each end's part, in the order of `a`, `b`, `more`: on a signal "Output", "Input", "Input and output" or "Monitor", on power "Supply" or "Load"; empty for data */
  endRoles: string[];
  /** end A and end B (a shared interconnect: its first two attachments; the rest in `more`) */
  a: PlanEnd;
  b: PlanEnd;
  /** the further attachments of a shared interconnect, as "device:port" */
  more: string[];
  attrs: Array<[string, string]>;
  description: string;
  doc: string[];
  /** the consistency findings that name this cable, as text (check id: message) */
  findings: string[];
  /** the label text for each end: `<cable> <devA>:<portA> → <devB>:<portB>`, the far end first for end B (a split cable: A names every leg's end, B is empty: each leg has its own `labelText`) */
  labelA: string;
  labelB: string;
  /** what is on the cable, as one line: "RJ45 · converter mc-a · fiber-mm 80 m" (a split cable: the trunk's parts only); '' when none */
  via: string;
  /** the segments' total length in metres (a split cable: the trunk's; null: no segment, or one without a length) */
  lengthM: number | null;
  /** a split cable's split in words ('' for one that does not divide) */
  split: string;
  /** a split cable's legs, in order; empty for one that does not divide */
  legs: PlanLeg[];
}

export interface PortRow {
  location: string[];
  device: string;
  deviceLabel: string;
  deviceType: string;
  port: string;
  portLabel: string;
  /** non-IP port (an opaque port): no addresses, VLANs or MTU */
  opaque: boolean;
  /** the cables on it (several on a radio), as cable ids; empty: free */
  cables: string[];
  /** each cable's far end as "device:port"; empty: free */
  farEnds: string[];
  free: boolean;
  /** the port's configured speed and duplex ('' when not set) */
  speed: string;
  duplex: string;
  /** the speed of the cable(s) on it, as written on the cable ('' when none or not set) */
  cableSpeed: string;
  mode: string;
  vlans: string;
  native: string;
  aggregate: string;
  addresses: string[];
  mtu: string;
  management: boolean;
  /** the settings that are set on the interface: services and their parameters, as "service.key=value" */
  settings: string[];
  attrs: Array<[string, string]>;
  description: string;
}

export interface LogicalRow {
  location: string[];
  device: string;
  deviceLabel: string;
  id: string;
  type: string;
  vrf: string;
  addresses: string[];
  /** the aggregate's member ports, a VLAN interface's VLAN, a tunnel's source and destination … in words */
  detail: string;
  mtu: string;
  attrs: Array<[string, string]>;
  description: string;
}

export interface SheetDevice {
  device: string;
  label: string;
  type: string;
  kind: string;
  role: string;
  attrs: Array<[string, string]>;
  description: string;
  ports: PortRow[];
  used: number;
  free: number;
}

export interface BuildSheet {
  /** the location path ('' segments: devices without a group) */
  location: string[];
  devices: SheetDevice[];
}

/** One line of the bill of materials for parts: a kind and text counted over every cable. */
export interface PartCount {
  /** "Connector", "Cable segment", "Adapter", "Media converter" or "Split" */
  kind: string;
  /** the part's text; a segment's medium, lower case */
  text: string;
  count: number;
  /** a segment's total length in metres, counting only the segments that have one (null: none has) */
  lengthM: number | null;
  /** how many of the segments have no length */
  unmeasured: number;
}

export interface Bom {
  cables: Array<{ medium: string; speed: string; count: number }>;
  /** the passive parts of all cables, by kind and text; empty when no cable has one */
  parts: PartCount[];
  ports: Array<{ device: string; label: string; used: number; free: number }>;
  devicesByType: Array<{ type: string; count: number }>;
  devicesByLocation: Array<{ location: string[]; count: number }>;
}

export interface TestLine {
  /** T-001 … in plan order */
  id: string;
  /** link, neighbor, vlan, lag, reachability, adjacency, fhrp */
  category: 'link' | 'neighbor' | 'vlan' | 'lag' | 'reachability' | 'adjacency' | 'fhrp';
  /** what is checked, where */
  check: string;
  /** what the configuration expects */
  expected: string;
}

export interface MissingGroup {
  id: string;
  title: string;
  items: string[];
}

export interface CablePlan {
  title: string;
  /** every cable and interconnect, in plan order */
  cables: CableRow[];
  ports: PortRow[];
  logical: LogicalRow[];
  sheets: BuildSheet[];
  bom: Bom;
  tests: TestLine[];
  missing: MissingGroup[];
  /** the sorted union of the attrs keys of cables, devices and ports */
  cableAttrKeys: string[];
  portAttrKeys: string[];
  deviceAttrKeys: string[];
}

/** A device's location: the labels of its group path and the group ids (the identity), outermost first. */
const locationOf = (model: Model, d: Device): { labels: string[]; ids: string[] } => {
  const labels: string[] = [];
  const ids: string[] = [];
  const seen = new Set<string>();
  let g = d.group !== undefined ? model.index.groups.get(d.group) : undefined;
  while (g && !seen.has(g.id)) {
    seen.add(g.id);
    labels.unshift(g.label || g.id);
    ids.unshift(g.id);
    g = g.parent !== undefined ? model.index.groups.get(g.parent) : undefined;
  }
  return { labels, ids };
};

/** A location path as text. */
export function locationText(path: string[]): string {
  return path.length ? path.join(' › ') : NONE;
}

/** Locations sort by their path, a device without one last. */
function cmpLocation(a: string[], b: string[]): number {
  if (!a.length !== !b.length) return a.length ? -1 : 1;
  for (let i = 0; i < a.length && i < b.length; i++) {
    const c = compareNames(a[i], b[i]);
    if (c) return c;
  }
  return a.length - b.length;
}

/** Hyphens, dashes and the minus sign, which print like "-" (U+2010-U+2015, U+2212, small and full-width hyphen-minus). */
const DASHES = /[\u2010-\u2015\u2212\uFE58\uFE63\uFF0D]/g;
const cmpStr = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);
const sortKeys = (keys: Iterable<string>): string[] => Array.from(new Set(keys)).sort((x, y) => (x < y ? -1 : x > y ? 1 : 0));

const mtuText = (i: Interface | undefined): string => (i && i.mtu !== undefined ? String(i.mtu) : '');

function settingsOf(i: Interface): string[] {
  const out: string[] = [];
  for (const s of i.services) {
    const keys = sortKeys(s.values.keys());
    if (!keys.length) out.push(s.id);
    for (const k of keys) out.push(`${s.id}.${k}=${s.values.get(k)}`);
  }
  if (runtimeIpv4(i)) out.push('ipv4=' + runtimeIpv4Label(i).toLowerCase());
  if (i.vrf !== undefined) out.push(`vrf=${i.vrf}`);
  return out;
}

function sortAttrs(a: Array<[string, string]>): Array<[string, string]> {
  return a.slice().sort((x, y) => (x[0] < y[0] ? -1 : x[0] > y[0] ? 1 : x[1] < y[1] ? -1 : x[1] > y[1] ? 1 : 0));
}

/** The cable plan of a model. */
export function buildCablePlan(model: Model): CablePlan {
  const findings = runChecks(model);
  const byRef = new Map<string, string[]>();
  for (const f of findings) {
    for (const r of f.refs) {
      if (!r.startsWith('link:') && !r.startsWith('interconnect:')) continue;
      const list = byRef.get(r) || [];
      const t = `${f.check}: ${f.message}`;
      if (list.indexOf(t) < 0) list.push(t);
      byRef.set(r, list);
    }
  }
  for (const list of byRef.values()) list.sort();

  // every link on each port, by "device:port" (a radio has several), sorted by id
  const linksOf = new Map<string, Array<{ link: Link; end: 'a' | 'b' }>>();
  for (const l of model.links.slice().sort((x, y) => compareNames(x.id, y.id))) {
    for (const side of ['a', 'b'] as const) {
      const e = l[side];
      if (e.iface === undefined) continue;
      const k = ifaceKey(e.device, e.iface);
      linksOf.set(k, (linksOf.get(k) || []).concat([{ link: l, end: side }]));
    }
  }

  const devices = model.devices;
  // A location is its group path by id; the labels are for reading. Two different paths whose labels read
  // the same ("Rack 1" in two rooms of one name) get their group id added, so they are never merged or confused.
  const rawLocs = new Map<string, { labels: string[]; ids: string[] }>();
  for (const d of devices) rawLocs.set(d.id, locationOf(model, d));
  const idPaths = new Map<string, Set<string>>();
  for (const l of rawLocs.values()) {
    const t = l.labels.join('\u0000');
    const set = idPaths.get(t) || new Set<string>();
    set.add(l.ids.join('\u0000'));
    idPaths.set(t, set);
  }
  const locs = new Map<string, string[]>();
  const locKeys = new Map<string, string>();
  for (const [id, l] of rawLocs) {
    const clash = (idPaths.get(l.labels.join('\u0000')) as Set<string>).size > 1;
    locs.set(id, clash ? l.labels.slice(0, -1).concat([`${l.labels[l.labels.length - 1]} (${l.ids[l.ids.length - 1]})`]) : l.labels);
    locKeys.set(id, l.ids.join('\u0000'));
  }
  const locOf = (id: string): string[] => locs.get(id) || [];
  const keyOf = (id: string): string => locKeys.get(id) || '';

  const addressesOf = (d: string, p: string | undefined): string[] => {
    const i = p !== undefined ? model.index.interfaces.get(ifaceKey(d, p)) : undefined;
    if (!i) return [];
    const out = i.addresses.slice();
    if (runtimeIpv4(i)) out.unshift(runtimeIpv4Label(i).toLowerCase());
    return out;
  };

  const endOf = (e: LinkEnd | { device: string; iface?: string }): PlanEnd => {
    const dev = model.index.devices.get(e.device);
    const port = e.iface !== undefined ? e.iface : '';
    const l2 = e.iface !== undefined ? endL2(model, e as LinkEnd) : undefined;
    const le = e as LinkEnd;
    return {
      location: locOf(e.device),
      device: e.device,
      deviceLabel: dev ? dev.label : '',
      deviceType: dev ? dev.type : '',
      port,
      speed: le.speed || '',
      duplex: le.duplex || '',
      aggregate: e.iface !== undefined ? lagOf(model, e.device, e.iface) || '' : '',
      mode: l2 ? l2.kind : '',
      vlans: l2 && l2.vlans.length ? vlanRangesShown(l2.vlans, true) : '',
      native: l2 && l2.native !== undefined ? String(l2.native) : '',
      addresses: addressesOf(e.device, e.iface),
    };
  };

  const endName = (e: PlanEnd): string => `${e.device}:${e.port || NONE}`;

  // ---- cables
  const cables: CableRow[] = [];
  for (const l of model.links) {
    const a = endOf(l.a);
    const b = endOf(l.b);
    const id = l.cable !== undefined && l.cable !== '' ? l.cable : l.id;
    cables.push({
      kind: 'link',
      class: '',
      cableId: id,
      cableIdSource: l.cable !== undefined && l.cable !== '' ? 'cable' : 'id',
      id: l.id,
      label: l.label || '',
      medium: l.medium,
      speed: l.speed || '',
      direction: l.direction === 'unidirectional' ? `one way: ${endName(a)} → ${endName(b)}` : 'both ways',
      wirelessNetwork: l.wirelessNetwork || '',
      technology: '',
      cls: 'data',
      endRoles: [],
      a,
      b,
      more: [],
      attrs: sortAttrs(l.attrs),
      description: l.description || '',
      doc: l.doc ? l.doc.slice() : [],
      findings: byRef.get('link:' + l.id) || [],
      labelA: `${id} ${endName(a)} → ${endName(b)}`,
      labelB: `${id} ${endName(b)} → ${endName(a)}`,
      via: partsLine(partsOf(l)),
      lengthM: totalLengthM(partsOf(l)),
      split: '',
      legs: [],
    });
  }
  for (const ic of model.interconnects) {
    const ends = ic.endpoints.map((e) => endOf({ device: e.device, iface: e.port }));
    const empty = endOf({ device: '' });
    const a = ends[0] || empty;
    const b = ends[1] || empty;
    const tech = [ic.technology.name + (ic.technology.version ? ' ' + ic.technology.version : '')]
      .concat(ic.protocol ? ['protocol ' + ic.protocol.name + (ic.protocol.version ? ' ' + ic.protocol.version : '')] : [])
      .concat(ic.connector ? ['connector ' + ic.connector] : [])
      .join(', ');
    const split = ic.split;
    const chans = split ? channels(ic) : [];
    const legs: PlanLeg[] = split
      ? split.legs.map((g, j) => {
          const e = ic.endpoints.find((x) => endKey(x) === g.end);
          const end = e ? endOf({ device: e.device, iface: e.port }) : empty;
          return {
            end,
            label: g.label || '',
            description: g.description || '',
            via: partsLine(g.parts || []),
            channelVia: partsLine(chans[j].parts),
            lengthM: totalLengthM(chans[j].parts),
            labelText: `${ic.id} ${endName(end)} → ${endName(a)}`,
          };
        })
      : [];
    cables.push({
      kind: 'interconnect',
      class: ic.class,
      cableId: ic.id,
      cableIdSource: 'id',
      id: ic.id,
      label: ic.label || '',
      medium: ic.technology.name,
      speed: '',
      direction: ic.topology === 'shared' ? 'shared medium' : 'both ways',
      wirelessNetwork: '',
      technology: tech,
      cls: ic.class,
      endRoles: ic.class === 'data' ? [] : ic.endpoints.map((e) => (e.role === 'monitor' ? 'Monitor' : ic.class === 'power' ? ROLE_TEXT[e.role] : SIGNAL_DATA_TEXT[e.data])),
      a,
      b: split ? empty : b,
      more: split ? [] : ends.slice(2).map(endName),
      attrs: sortAttrs(ic.attrs),
      description: ic.description || '',
      doc: ic.doc ? ic.doc.slice() : [],
      findings: byRef.get('interconnect:' + ic.id) || [],
      labelA: split ? `${ic.id} ${endName(a)} → ${legs.map((g) => endName(g.end)).join(', ')}` : `${ic.id} ${endName(a)} → ${endName(b)}`,
      labelB: split ? '' : `${ic.id} ${endName(b)} → ${endName(a)}`,
      via: partsLine(partsOf(ic)),
      lengthM: totalLengthM(partsOf(ic)),
      split: split ? splitName(split) : '',
      legs,
    });
  }
  cables.sort(
    (x, y) =>
      cmpLocation(x.a.location, y.a.location) ||
      compareNames(x.a.device, y.a.device) ||
      compareNames(x.a.port, y.a.port) ||
      compareNames(x.cableId, y.cableId) ||
      compareNames(x.id, y.id) ||
      (x.kind < y.kind ? -1 : x.kind > y.kind ? 1 : 0),
  );

  // ---- ports
  const ports: PortRow[] = [];
  const logical: LogicalRow[] = [];
  const portRow = (d: Device, i: Interface | OpaquePort, opaque: boolean): PortRow => {
    const key = ifaceKey(d.id, i.id);
    const ls = linksOf.get(key) || [];
    const ics = model.index.portInterconnect.get(key);
    const cablesHere: string[] = [];
    const far: string[] = [];
    let speed = '';
    let duplex = '';
    const cableSpeeds: string[] = [];
    for (const x of ls) {
      if (x.link.speed && cableSpeeds.indexOf(x.link.speed) < 0) cableSpeeds.push(x.link.speed);
      const e = x.link[x.end];
      const o = x.link[x.end === 'a' ? 'b' : 'a'];
      cablesHere.push(x.link.cable !== undefined && x.link.cable !== '' ? x.link.cable : x.link.id);
      far.push(`${o.device}:${o.iface !== undefined ? o.iface : NONE}`);
      if (!speed && e.speed) speed = e.speed;
      if (!duplex && e.duplex) duplex = e.duplex;
    }
    if (ics !== undefined) {
      const ic = model.index.interconnects.get(ics);
      cablesHere.push(ics);
      // a split cable joins the first endpoint with each leg's end, never two legs: a port's far ends are the ones it is joined with
      const mine = ic ? ic.endpoints.find((x) => x.device === d.id && x.port === i.id) : undefined;
      if (ic && mine) for (const e of ic.endpoints) if (e !== mine && splitRefusal(ic, mine, e) === null) far.push(`${e.device}:${e.port}`);
    }
    const l2 = opaque ? undefined : portL2(model, d.id, i.id);
    const phys = opaque ? undefined : (i as Interface);
    return {
      location: locOf(d.id),
      device: d.id,
      deviceLabel: d.label,
      deviceType: d.type,
      port: i.id,
      portLabel: i.label || '',
      opaque,
      cables: cablesHere,
      farEnds: far,
      free: cablesHere.length === 0,
      speed,
      duplex,
      cableSpeed: cableSpeeds.join('; '),
      mode: l2 ? l2.kind : '',
      vlans: l2 && l2.vlans.length ? vlanRangesShown(l2.vlans, true) : '',
      native: l2 && l2.native !== undefined ? String(l2.native) : '',
      aggregate: opaque ? '' : lagOf(model, d.id, i.id) || '',
      addresses: phys ? addressesOf(d.id, i.id) : [],
      mtu: mtuText(phys),
      management: d.management.indexOf(i.id) >= 0,
      settings: phys ? settingsOf(phys) : [],
      attrs: sortAttrs(i.attrs),
      description: i.description || '',
    };
  };
  for (const d of devices) {
    for (const i of d.interfaces) if (i.type === 'physical') ports.push(portRow(d, i, false));
    for (const o of d.opaquePorts) ports.push(portRow(d, o, true));
    for (const i of d.logical) {
      const parts: string[] = [];
      if (i.members.length) parts.push('members ' + i.members.slice().sort(compareNames).join(', '));
      if (i.minLinks !== undefined) parts.push(`at least ${i.minLinks} link(s) up`);
      if (i.vlan !== undefined) parts.push('VLAN ' + i.vlan);
      if (i.source) parts.push('source ' + i.source.text);
      if (i.destination) parts.push('destination ' + i.destination.text);
      if (i.portGroup) parts.push('port group ' + i.portGroup);
      if (i.passthrough) parts.push('passthrough ' + i.passthrough);
      if (i.network) parts.push('network ' + i.network);
      logical.push({
        location: locOf(d.id),
        device: d.id,
        deviceLabel: d.label,
        id: i.id,
        type: i.type,
        vrf: i.vrf || '',
        addresses: addressesOf(d.id, i.id),
        detail: parts.join('; '),
        mtu: mtuText(i),
        attrs: sortAttrs(i.attrs),
        description: i.description || '',
      });
    }
  }
  const cmpDevPort = (x: { location: string[]; device: string }, y: { location: string[]; device: string }): number => cmpLocation(x.location, y.location) || compareNames(x.device, y.device);
  ports.sort((x, y) => cmpDevPort(x, y) || compareNames(x.port, y.port));
  logical.sort((x, y) => cmpDevPort(x, y) || compareNames(x.id, y.id));

  // ---- build sheets
  const sheets: BuildSheet[] = [];
  let sheetKey: string | null = null;
  for (const d of devices.slice().sort((x, y) => cmpLocation(locOf(x.id), locOf(y.id)) || cmpStr(keyOf(x.id), keyOf(y.id)) || compareNames(x.id, y.id))) {
    const loc = locOf(d.id);
    let sheet = sheets[sheets.length - 1];
    if (!sheet || sheetKey !== keyOf(d.id)) {
      sheet = { location: loc, devices: [] };
      sheets.push(sheet);
      sheetKey = keyOf(d.id);
    }
    const mine = ports.filter((p) => p.device === d.id);
    sheet.devices.push({
      device: d.id,
      label: d.label,
      type: d.type,
      kind: d.kind === 'other' && d.kindLabel ? d.kindLabel : d.kind || '',
      role: d.role || '',
      attrs: sortAttrs(d.attrs),
      description: d.description || '',
      ports: mine,
      used: mine.filter((p) => !p.free).length,
      free: mine.filter((p) => p.free).length,
    });
  }

  // ---- bill of materials
  const cableCount = new Map<string, { medium: string; speed: string; count: number }>();
  for (const c of cables) {
    const k = c.medium + '\u0000' + c.speed;
    const e = cableCount.get(k) || { medium: c.medium, speed: c.speed, count: 0 };
    e.count++;
    cableCount.set(k, e);
  }
  const partCount = new Map<string, PartCount>();
  const KIND_ORDER = ['Connector', 'Cable segment', 'Adapter', 'Media converter', 'Split'];
  const countPart = (kind: string, rawText: string, len: number | null | undefined): void => {
    const text = kind === PART_KIND_TEXT.segment ? rawText.trim().toLowerCase() : rawText;
    const k = kind + '\u0000' + text;
    const e = partCount.get(k) || { kind, text, count: 0, lengthM: null, unmeasured: 0 };
    e.count++;
    if (len === undefined) {
      // not a segment: no length to add
    } else if (len === null) e.unmeasured++;
    else e.lengthM = (e.lengthM || 0) + len;
    partCount.set(k, e);
  };
  for (const l of model.links) for (const p of partsOf(l)) countPart(PART_KIND_TEXT[p.kind], p.text, p.kind === 'segment' ? lengthM(p.length) : undefined);
  for (const ic of model.interconnects) {
    for (const p of allParts(ic)) countPart(PART_KIND_TEXT[p.kind], p.text, p.kind === 'segment' ? lengthM(p.length) : undefined);
    if (ic.split) countPart('Split', ic.split.text, undefined);
  }
  const typeCount = new Map<string, number>();
  const locCount = new Map<string, { location: string[]; count: number }>();
  for (const d of devices) {
    typeCount.set(d.type, (typeCount.get(d.type) || 0) + 1);
    const loc = locOf(d.id);
    const k = keyOf(d.id);
    const e = locCount.get(k) || { location: loc, count: 0 };
    e.count++;
    locCount.set(k, e);
  }
  const bom: Bom = {
    cables: Array.from(cableCount.values()).sort((x, y) => compareNames(x.medium, y.medium) || compareNames(x.speed, y.speed)),
    parts: Array.from(partCount.values()).sort((x, y) => KIND_ORDER.indexOf(x.kind) - KIND_ORDER.indexOf(y.kind) || compareNames(x.text, y.text)),
    ports: sheets.reduce((acc, s) => acc.concat(s.devices.map((d) => ({ device: d.device, label: d.label, used: d.used, free: d.free }))), [] as Bom['ports']),
    devicesByType: Array.from(typeCount.entries())
      .map(([type, count]) => ({ type, count }))
      .sort((x, y) => compareNames(x.type, y.type)),
    devicesByLocation: Array.from(locCount.entries())
      .sort((x, y) => cmpLocation(x[1].location, y[1].location) || cmpStr(x[0], y[0]))
      .map((e) => e[1]),
  };

  // ---- test plan
  const tests: TestLine[] = [];
  const add = (category: TestLine['category'], check: string, expected: string): void => {
    tests.push({ id: 'T-' + String(tests.length + 1).padStart(3, '0'), category, check, expected });
  };
  // (at the cable the powered port is on)
  const powered = new Map<string, PoeLine[]>();
  for (const l of poeLines(model).byLoad.values()) if (l.supply) powered.set(l.links[0], (powered.get(l.links[0]) || []).concat(l));
  for (const c of cables) {
    const where = `${c.cableId} (${endName(c.a)} ↔ ${endName(c.b)})`;
    if (c.kind === 'interconnect') {
      const what = c.class === 'power' ? 'Power line' : c.class === 'signal' ? 'Signal line' : 'Interconnect';
      if (c.legs.length) {
        // a split cable: one line per leg, each a way from the trunk end to the leg's end
        for (const g of c.legs) add('link', `${what} ${c.cableId} (${endName(c.a)} ↔ ${endName(g.end)}): the attachments are connected`, `${c.technology || 'technology not stated'}${g.channelVia ? '; via ' + g.channelVia : ''}`);
      } else add('link', `${what} ${where}: the attachments are connected`, `${c.technology || 'technology not stated'}${c.more.length ? '; also ' + c.more.join(', ') : ''}${c.via ? '; via ' + c.via : ''}`);
      // (what an installer measures: the physical line, not something NetAtlas checks)
      if (c.class === 'power') add('link', `Power line ${c.cableId}: the supply is present at the load`, c.technology || 'technology not stated');
      else if (c.class === 'signal') add('link', `Signal line ${c.cableId}: the signal arrives at its input`, c.technology || 'technology not stated');
      continue;
    }
    const sp = c.a.speed || c.b.speed || c.speed;
    const dx = c.a.duplex || c.b.duplex;
    add('link', `Cable ${where}: link up at both ends`, `${sp ? sp : 'speed not set in the model'}${dx ? ', ' + dx + ' duplex' : ', duplex not set in the model'}${c.via ? '; via ' + c.via : ''}`);
    for (const l of powered.get(c.id) || []) add('link', `Cable ${c.cableId}: ${l.device} (port ${l.port}) is powered over it`, `power over Ethernet from ${l.supply!.device}, port ${l.supply!.port}${l.via.length ? ', through ' + l.via.join(', ') : ''}`);
    for (const [e, o] of [[c.a, c.b], [c.b, c.a]] as Array<[PlanEnd, PlanEnd]>) {
      if (e.port === '' || o.port === '') continue;
      add('neighbor', `Cable ${c.cableId}: neighbor seen at ${endName(e)} (LLDP or CDP)`, `${o.device}${o.deviceLabel ? ' (' + o.deviceLabel + ')' : ''}, port ${o.port}`);
    }
    for (const e of [c.a, c.b]) {
      if (e.port === '') continue;
      if (e.mode === 'access') add('vlan', `Cable ${c.cableId}: VLAN at ${endName(e)}`, `access VLAN ${e.vlans || NONE}`);
      else if (e.mode === 'trunk') add('vlan', `Cable ${c.cableId}: VLANs at ${endName(e)}`, `trunk carrying ${e.vlans || NONE}${e.native ? ', native VLAN ' + e.native : ', no native VLAN'}`);
      if (e.aggregate) add('lag', `Cable ${c.cableId}: ${endName(e)} is a member of aggregate ${e.aggregate}`, `member of ${e.device}:${e.aggregate}`);
    }
    // routed: addresses of both ends on one network
    for (const ea of c.a.addresses) {
      for (const eb of c.b.addresses) {
        const pa = parseAddress(ea.split('/')[0]);
        const pb = parseAddress(eb.split('/')[0]);
        const net = parsePrefix(ea);
        if (!pa || !pb || !net || pa.version !== pb.version || !prefixContains(net, pb) || ea.split('/')[0] === eb.split('/')[0]) continue;
        add('reachability', `Cable ${c.cableId}: ${endName(c.a)} reaches ${endName(c.b)}`, `${ea.split('/')[0]} reaches ${eb.split('/')[0]} (same network ${ea.includes('/') ? ea : NONE})`);
      }
    }
  }
  for (const r of model.relations.slice().sort((x, y) => compareNames(x.id, y.id))) {
    if (r.category !== 'adjacency') continue;
    const names = r.endpoints.map((e) => e.device + (e.iface !== undefined ? ':' + e.iface : ''));
    add('adjacency', `${r.protocol.toUpperCase()} relation ${r.id}: ${names.join(' ↔ ')}`, 'adjacency established');
  }
  const seenVip = new Set<string>();
  for (const g of virtualGateways(model).slice().sort((x, y) => compareNames(formatAddr(x.address), formatAddr(y.address)) || compareNames(x.device, y.device) || compareNames(x.iface, y.iface))) {
    const k = g.service + '|' + formatAddr(g.address) + '|' + (g.group !== undefined ? g.group : '');
    if (seenVip.has(k)) continue;
    seenVip.add(k);
    const h = vipHolder(model, g.address, {}, null);
    if (!h) continue;
    add('fhrp', `${g.service.toUpperCase()} ${g.group !== undefined ? 'group ' + g.group + ' ' : ''}virtual address ${formatAddr(g.address)}: active router`, `${h.holder.device}:${h.holder.iface} (by configured priority; the election is computed from the configuration)`);
  }

  // ---- missing data
  const missing: MissingGroup[] = [];
  const miss = (id: string, title: string, items: string[]): void => {
    missing.push({ id, title, items: items.slice().sort(compareNames) });
  };
  const links = cables.filter((c) => c.kind === 'link');
  miss('no-cable-id', 'Cables without a cable id (the entry id is used on labels instead)', links.filter((c) => c.cableIdSource === 'id').map((c) => c.id));
  const byId = new Map<string, string[]>();
  for (const c of links) byId.set(c.cableId, (byId.get(c.cableId) || []).concat([c.id]));
  miss(
    'duplicate-cable-id',
    'Cable ids used more than once (two cables would carry the same label)',
    Array.from(byId.entries())
      .filter((e) => e[1].length > 1)
      .map((e) => `${e[0]}: links ${e[1].sort(compareNames).join(', ')}`),
  );
  // what a printed label can't tell apart: compatibility forms (NFKC), invisible characters, dash look-alikes, case
  const fold = (x: string): string => x.normalize('NFKC').replace(INVISIBLE, '').replace(DASHES, '-').toLowerCase();
  const byLook = new Map<string, Set<string>>();
  for (const c of links) byLook.set(fold(c.cableId), (byLook.get(fold(c.cableId)) || new Set<string>()).add(c.cableId));
  miss(
    'lookalike-cable-id',
    'Cable ids that look alike but differ (invisible characters, case or compatibility forms)',
    Array.from(byLook.values())
      .filter((v) => v.size > 1)
      .map((v) => Array.from(v).sort(cmpStr).map((x) => JSON.stringify(x)).join(' and ')),
  );
  miss('no-medium', 'Cables without a medium', links.filter((c) => c.medium === 'unspecified' || c.medium === '').map((c) => c.cableId));
  miss('no-speed', 'Cables without a speed', links.filter((c) => !c.speed && c.medium !== 'wireless').map((c) => c.cableId));
  const noPort: string[] = [];
  for (const c of cables) {
    if (c.kind === 'link') {
      if (c.a.port === '') noPort.push(`${c.cableId}: end A (${c.a.device})`);
      if (c.b.port === '') noPort.push(`${c.cableId}: end B (${c.b.device})`);
    }
  }
  miss('no-port', 'Cable ends without a port', noPort);
  miss(
    'port-no-speed',
    'Cabled ports with no speed set on the port or on its cable',
    ports.filter((p) => !p.free && !p.speed && !p.cableSpeed && !p.opaque).map((p) => `${p.device}:${p.port}`),
  );
  miss('no-location', 'Devices without a location (no group)', devices.filter((d) => locOf(d.id).length === 0 && d.host === undefined && !d.cloudInstance).map((d) => d.id));

  return {
    title: model.title,
    cables,
    ports,
    logical,
    sheets,
    bom,
    tests,
    missing,
    cableAttrKeys: sortKeys(cables.reduce((a, c) => a.concat(c.attrs.map((x) => x[0])), [] as string[])),
    portAttrKeys: sortKeys(ports.reduce((a, c) => a.concat(c.attrs.map((x) => x[0])), [] as string[])),
    deviceAttrKeys: sortKeys(sheets.reduce((a, s) => a.concat(...s.devices.map((d) => d.attrs.map((x) => x[0]))), [] as string[])),
  };
}
