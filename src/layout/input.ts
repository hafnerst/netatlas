/**
 * Canonical layout input.
 *
 * Auto-arrange is a pure function of this structure and of nothing else, so
 * two models that differ only in YAML key order, section order, the order of
 * list items (devices, interfaces, links, members, endpoints …), comments,
 * formatting, or fields that do not affect geometry (attrs without an
 * address, protocols, an address replaced by one just as long that is in the
 * same networks …) get exactly the same positions. Addresses and identifiers
 * are drawn in full (model/addresses.ts), so the input holds the sizes they
 * need, never the text itself.
 *
 * Everything is sorted by id with plain code-unit string comparison (never
 * localeCompare, which depends on the browser locale).
 */
import { interiorSize } from './virtual';
import { networkSubText, runsOnText, withVirtualNetworks, isGuest } from '../model/virtual';
import { deviceTypeLine } from '../model/device-types';
import { relationStyle } from '../model/protocols';
import { endTagText, networkMembers, tagMismatch } from '../model/derive';
import { sortedByName } from '../model/order';
import { Device, Link, LinkEnd, Model, ifaceKey, loopbacks, relationDevices, groupKindText } from '../model/types';
import { addressAttrEntries, addressAttrLines, deviceAddressLines, shownAttrEntries, deviceEntries, orderedAddresses, routeTables } from '../model/addresses';
import { STRAND_GAP, bindingKey, bindingOn, buildBundles, laneLabel, portSpans } from './bundles';
import { cmp } from './order';
import { END_LABEL_GAP, EntryText, PORT_STUB, endLabelBox, entriesSize, memberLabelBox, networkSubtitle, portRowH } from './sizes';
import { deviceTier } from '../model/capabilities';
import { serviceBadgesText } from '../model/service-registry';
import { busGroup, interconnectLabel } from '../model/interconnect';
import { PortSideMap, Side, portSideMap } from '../model/port-sides';

export interface LEnd {
  device: string;
  iface?: string;
  /** the aggregate (LAG) the port is a member of: its ports are kept together along the side */
  lag?: string;
  /** the port's layer-2 tagging as its label's second line ("U 10 · T 20,30"; see derive.endTagText) */
  tag?: string;
}
export interface LLink {
  id: string;
  a: LEnd;
  b: LEnd;
}
export interface LDev {
  id: string;
  label: string;
  /** second line of the device box: the type's display name */
  sub: string;
  tier: number;
  group: string | null;
  loopbacks: number;
  /** size [w, h] of the device's address entries in the physical view ([0, 0]: none) */
  physList: [number, number];
  /** size [w, h] of the device's address entries in the logical view, with its route tables ([0, 0]: none) */
  logList: [number, number];
  /** the device's DNS names, each once, sorted (shown under it in the logical view) */
  dns: string[];
  /** least height of the name part of the device's logical box: room for its device-level port (0: none) */
  bodyMin: number;
  /** how far the stubs and end labels of its ports reach out from the sides of its logical box (0: no ports) */
  reach: number;
  /** physical interfaces without a cable, in display order (chips in the physical view's device box) */
  spare: string[];
  /** virtual and tunnel interfaces, in display order (chips under the device in the logical view) */
  logical: string[];
  /** a guest: the host whose box it is drawn in (physical view); none for every other device */
  inside?: string;
  /** a host's interior in its physical box (virtual switches, container networks, guests): [w, h], [0, 0] without one */
  interior: [number, number];
  /** a shared interconnect's bar in the physical view (a bus: its spine), with its number of attachments; never a device */
  bus?: number;
  /** a bus that is the fork of a cable's split: a small block, not a spine */
  fork?: true;
}
export interface LGroup {
  id: string;
  parent: string | null;
  label: string;
  kind: string;
  /** address lines under the title */
  extra: string[];
}
export interface LNet {
  id: string;
  label: string;
  sub: string;
  /** address lines under the prefix */
  extra: string[];
  members: string[];
  /** size [w, h] of the addresses written on each membership line, by member device (sorted) */
  memberLabels: Array<[string, number, number]>;
}
export interface LRel {
  id: string;
  devices: string[];
  /** label of a multipoint relation's hub ('' for two-device relations, which are labelled per pair) */
  hubLabel: string;
  /** address lines of the hub's label */
  hubExtra: string[];
  /** widest end label at the device end of a spoke (0: none) */
  endW: number;
}
/** The relations between one pair of devices: what has to fit between the two. */
export interface LPair {
  a: string;
  b: string;
  /** label texts, one per lane that carries a label */
  labels: string[];
  /** the address lines of each of those labels */
  extras: string[][];
  /** width of the bundle of lanes */
  width: number;
  /** widest end label at the ports of `a` and of `b` (0: none) */
  ends: [number, number];
}
/** Text drawn on a cable. */
export interface LLinkLabel {
  id: string;
  text: string;
  /** cable id and address lines, kept whole */
  extra: string[];
}
export interface LayoutInput {
  devices: LDev[];
  groups: LGroup[];
  links: LLink[];
  networks: LNet[];
  relations: LRel[];
  pairs: LPair[];
  linkLabels: LLinkLabel[];
  /**
   * the non-IP side of the physical view (model/interconnect.ts): a shared
   * interconnect's bar, and the connections to opaque ports — a
   * point-to-point interconnect, a bus's taps (to its bar). Only the
   * physical view takes them (physicalInput); the logical view never does.
   */
  opaque: { devices: LDev[]; links: LLink[] };
  /**
   * the edges the model pins in the physical view (model/port-sides.ts), by device (sorted): the edges
   * its ports may use (`port_sides`; absent: all four) and each pinned port's edge (`side`), by port id.
   * Absent when the model pins nothing, so such a model's input (and its signature) is as before.
   */
  portSides?: LPortSides[];
}
export interface LPortSides {
  device: string;
  allowed?: Side[];
  pinned: Array<[string, Side]>;
}

/**
 * A device's default tier in the physical view (0 = top): its role's tier
 * when it has a known role, else what it does (model/capabilities.ts):
 * external networks on top, then routers, policy and inline devices,
 * switches, wireless access, and hosts and guests at the bottom. A device
 * without a type sits with the switches; an unknown custom role falls back
 * to what it does, so the order stays deterministic.
 */
export function defaultTier(type: string, d?: { layer3?: boolean; mode?: string; purpose?: string; role?: string }): number {
  return deviceTier({ type, ...(d || {}) });
}

export { cmp };

function byId<T extends { id: string }>(xs: T[]): T[] {
  return xs.slice().sort((p, q) => cmp(p.id, q.id));
}

function uniqSorted(xs: string[]): string[] {
  return Array.from(new Set(xs)).sort(cmp);
}

/**
 * The second line of a device's box in the logical view: its type's name,
 * and for a guest the host it runs on ("runs on esx-01"), a line of its own.
 * (In the physical view a guest is drawn inside its host: its type alone.)
 */
export function deviceSub(m: Model, d: Device): string {
  const t = deviceTypeLine(d);
  const r = runsOnText(m, d);
  const b = serviceBadgesText(d);
  return [t, r, b].filter((x) => !!x).join('\n');
}

/** The layout input of the physical view: without the guests (they are drawn inside their hosts' boxes), with the interconnects' bars and connections. */
export function physicalInput(input: LayoutInput): LayoutInput {
  if (!input.devices.some((d) => d.inside !== undefined) && !input.opaque.devices.length && !input.opaque.links.length) return input;
  let c = physCache.get(input);
  if (!c)
    physCache.set(
      input,
      (c = { ...input, devices: byId(input.devices.filter((d) => d.inside === undefined).concat(input.opaque.devices)), links: byId(input.links.concat(input.opaque.links)) }),
    );
  return c;
}

/**
 * The interconnects as the physical layout takes them: a point-to-point
 * one as a connection between its two opaque ports (canonical order, like a
 * cable); a shared one as a bar of its own (below its participants, in their
 * group when they share one) and a tap from each attachment's port to it.
 */
function opaqueInput(m: Model): LayoutInput['opaque'] {
  const devices: LDev[] = [];
  const links: LLink[] = [];
  const tierOf = (id: string): number => {
    const d = m.index.devices.get(id);
    return d ? (d.tier !== undefined ? d.tier : defaultTier(d.type, d)) : 6;
  };
  for (const ic of byId(m.interconnects)) {
    const eps = ic.endpoints.slice().sort((p, q) => cmp(p.device + ':' + p.port, q.device + ':' + q.port));
    // (nothing valid is attached: no node to lay out, and no tier or group to take from)
    if (!eps.length) continue;
    // (a cable with a split is laid out like a bus: the fork is a small node, the trunk and every leg a connection to it)
    if (ic.topology === 'point_to_point' && !ic.split) {
      if (eps.length === 2) links.push({ id: ic.id, a: { device: eps[0].device, iface: eps[0].port }, b: { device: eps[1].device, iface: eps[1].port } });
      continue;
    }
    devices.push({
      id: ic.id,
      label: ic.split ? forkLabel(ic.split) : interconnectLabel(ic),
      sub: '',
      // (a bus below its participants; a split's fork in the row of the trunk end and its group: the trunk is short, and the legs go around what lies between)
      tier: ic.split ? tierOf(ic.endpoints[0].device) : Math.min(9, Math.max(...eps.map((e) => tierOf(e.device))) + 1),
      group: busGroup(m.index, ic),
      loopbacks: 0,
      physList: [0, 0],
      logList: [0, 0],
      dns: [],
      bodyMin: 0,
      reach: 0,
      spare: [],
      logical: [],
      interior: [0, 0],
      bus: ic.split ? 1 : eps.length,
      ...(ic.split ? { fork: true as const } : {}),
    });
    for (const e of eps) links.push({ id: `${ic.id}~${e.device}:${e.port}`, a: { device: e.device, iface: e.port }, b: { device: ic.id } });
  }
  return { devices, links };
}

/** The short text on a split's fork in the diagram: its label, else its kind's first words. */
export function forkLabel(s: { label?: string; text: string }): string {
  const t = (s.label || s.text.split(/[,/]/)[0]).trim() || 'split';
  return t.length > 12 ? t.slice(0, 11) + '…' : t;
}

const physCache = new WeakMap<LayoutInput, LayoutInput>();

export function layoutInput(m: Model): LayoutInput {
  return {
    devices: byId(
      m.devices.map((d) => ({
        id: d.id,
        label: d.label,
        sub: deviceSub(m, d),
        tier: d.tier !== undefined ? d.tier : defaultTier(d.type, d),
        group: d.group || null,
        loopbacks: loopbacks(d).length,
        physList: entriesSize(entryTexts(m, d, 'physical')),
        logList: entriesSize(entryTexts(m, d, 'logical')),
        dns: uniqSorted(d.dnsNames.map((n) => n.name).filter((n) => !!n)),
        bodyMin: portRowH(modelPortSpans(m).get(bindingKey(d.id, undefined)) || 0),
        reach: portReach(m, d.id),
        // (its ports without a cable, and its opaque ports on no interconnect)
        spare: sortedByName(
          d.interfaces
            .filter((i) => !m.index.ifaceLink.has(ifaceKey(d.id, i.id)))
            .map((i) => i.id)
            .concat(d.opaquePorts.filter((p) => !m.index.portInterconnect.has(ifaceKey(d.id, p.id))).map((p) => p.id)),
          (x) => x,
        ),
        logical: sortedByName(d.logical.filter((i) => i.type !== 'loopback').map((i) => i.id), (x) => x),
        // a guest is drawn in its host's box in the physical view; a host's box holds its interior
        inside: isGuest(d) && d.host !== undefined && m.index.devices.has(d.host) ? d.host : undefined,
        interior: interiorSize(m, d.id),
      })),
    ),
    groups: byId(m.groups.map((g) => ({ id: g.id, parent: g.parent || null, label: g.label, kind: groupKindText(g), extra: addressAttrLines(g.attrs) }))),
    links: byId(
      m.links.map((l) => {
        // endpoints in canonical order so "a/b" swapped is the same cable
        const ea = portEnd(m, l.a);
        const eb = portEnd(m, l.b);
        const ka = ea.device + ':' + (ea.iface || '');
        const kb = eb.device + ':' + (eb.iface || '');
        return cmp(ka, kb) <= 0 ? { id: l.id, a: ea, b: eb } : { id: l.id, a: eb, b: ea };
      }),
    ),
    // (with the container networks the logical view draws as networks: model/virtual.ts withVirtualNetworks)
    networks: byId(
      withVirtualNetworks(m).networks.map((n) => ({
        id: n.id,
        label: n.label,
        sub: networkSubText(m, n, networkSubtitle(n.cidr, n.vlan)),
        extra: addressAttrLines(n.attrs),
        // derived from the addresses inside the network's prefixes
        members: uniqSorted(networkMembers(withVirtualNetworks(m), n.id).map((x) => x.device)),
        memberLabels: memberLabelSizes(withVirtualNetworks(m), n.id),
      })),
    ),
    relations: byId(
      m.relations.map((r) => {
        const devices = uniqSorted(relationDevices(r));
        const hub = devices.length >= 3;
        const endW = hub ? devices.reduce((w, d) => Math.max(w, endLabelWidth(m, d, bindingOn(r, d))), 0) : 0;
        return { id: r.id, devices, hubLabel: hub ? relationStyle(m, r).label + (r.label ? ' · ' + r.label : '') : '', hubExtra: hub ? addressAttrLines(r.attrs) : [], endW };
      }),
    ),
    pairs: pairsInput(m),
    linkLabels: byId(m.links.map((l) => ({ id: l.id, text: linkLabelText(m, l), extra: linkLabelExtra(l, m.showAttrs) })).filter((x) => x.text !== '' || x.extra.length > 0)),
    opaque: opaqueInput(m),
    ...portSidesInput(m),
  };
}

/** What has to fit between the devices of each pair; a strand inside a tunnel of two others pulls its ends towards those instead. */
function pairsInput(m: Model): LPair[] {
  const out: LPair[] = [];
  const legs: LPair[] = [];
  for (const bundle of buildBundles(m, m.relations)) {
    const own = bundle.strands.filter((s) => !s.through);
    const roots = own.reduce((all: typeof bundle.lanes, s) => all.concat(s.lanes), []).filter((p) => p.root);
    const ends: [number, number] = [0, 0];
    for (const st of own) {
      ends[0] = Math.max(ends[0], endLabelWidth(m, bundle.a, st.ia));
      ends[1] = Math.max(ends[1], endLabelWidth(m, bundle.b, st.ib));
    }
    if (own.length) out.push({ a: bundle.a, b: bundle.b, labels: roots.map(laneLabel), extras: roots.map((p) => p.extra), width: bundle.width, ends });
    for (const st of bundle.strands) {
      if (!st.through) continue;
      for (const [d, iface, gw] of [[bundle.a, st.ia, st.through.ends[0]], [bundle.b, st.ib, st.through.ends[1]]] as Array<[string, string | undefined, string]>) {
        const w = endLabelWidth(m, d, iface);
        legs.push(cmp(d, gw) <= 0 ? { a: d, b: gw, labels: [], extras: [], width: st.width, ends: [w, 0] } : { a: gw, b: d, labels: [], extras: [], width: st.width, ends: [0, w] });
      }
    }
  }
  return legs.length ? out.concat(legs).sort((p, q) => cmp(p.a, q.a) || cmp(p.b, q.b)) : out;
}

/** The pinned edges of the physical view as the layout input holds them (canonical: sorted); nothing when none. */
function portSidesInput(m: Model): { portSides?: LPortSides[] } {
  const out: LPortSides[] = [];
  portSideMap(m).forEach((s, device) => {
    const pinned = Array.from(s.pinned.entries()).sort((p, q) => cmp(p[0], q[0]));
    out.push(s.allowed ? { device, allowed: s.allowed.slice(), pinned } : { device, pinned });
  });
  return out.length ? { portSides: out.sort((p, q) => cmp(p.device, q.device)) } : {};
}

const sideMaps = new WeakMap<LayoutInput, PortSideMap>();

/** The pinned edges of a layout input, by device, as the port layout takes them (layout/physical.ts layoutPorts). */
export function inputPortSides(input: LayoutInput): PortSideMap {
  let m = sideMaps.get(input);
  if (!m) {
    m = new Map();
    for (const s of input.portSides || []) m.set(s.device, s.allowed ? { allowed: s.allowed, pinned: new Map(s.pinned) } : { pinned: new Map(s.pinned) });
    sideMaps.set(input, m);
  }
  return m;
}

/**
 * The aggregate (a virtual interface with member ports: a LAG or
 * port-channel) a port of a device is a member of; the smallest id when
 * several list it.
 */
export function aggregateOf(m: Model, device: string, iface: string | undefined): string | undefined {
  if (iface === undefined) return undefined;
  const d = m.index.devices.get(device);
  if (!d) return undefined;
  const ids = d.logical.filter((i) => i.members.indexOf(iface) >= 0).map((i) => i.id);
  return ids.length ? ids.sort(cmp)[0] : undefined;
}

/** A link end as the port layout sees it: device, interface, the aggregate the interface belongs to, and the port's tagging. */
export function portEnd(m: Model, e: LinkEnd): LEnd {
  const out: LEnd = e.iface ? { device: e.device, iface: e.iface } : { device: e.device };
  const lag = aggregateOf(m, e.device, e.iface);
  if (lag !== undefined) out.lag = lag;
  const tag = endTagText(m, e);
  if (tag) out.tag = tag;
  return out;
}

/** The interconnects' connections as the physical view's ports take them (a point-to-point line, a bus's taps). */
export function opaquePortLinks(m: Model): LLink[] {
  return opaqueInput(m).links;
}

/** The links of a model as the port layout takes them, ends as in the model (a, b). */
export function portLinks(m: Model): LLink[] {
  return m.links.map((l) => ({ id: l.id, a: portEnd(m, l.a), b: portEnd(m, l.b) }));
}

/**
 * The entries a device's box holds in a view: its own address lines (an
 * entry without a name), then one entry per interface (model/addresses.ts),
 * then, in the logical view, its route tables (one per VRF). The room of
 * the route tables is kept while the Routes switch hides them, so switching
 * moves nothing.
 */
export function entryTexts(m: Model, d: Device, view: 'physical' | 'logical'): EntryText[] {
  const own = deviceAddressLines(d, m.services, m.showAttrs);
  const out: EntryText[] = own.length ? [{ header: '', lines: own }] : [];
  const spans = view === 'logical' ? modelPortSpans(m) : null;
  for (const e of deviceEntries(m, d, view)) {
    // in the logical view the row of an interface with a port is high enough for the lanes leaving it
    const span = spans ? spans.get(bindingKey(d.id, e.id)) || 0 : 0;
    // … and for the port's end label, written beside the row above the lanes
    const minH = span ? portRowH(span) + endLabelH(m, d.id, e.id) : 0;
    out.push(minH ? { header: e.header, lines: e.lines, minH } : { header: e.header, lines: e.lines });
  }
  if (view === 'logical') for (const t of routeTables(d)) out.push({ header: t.header, lines: t.lines });
  return out;
}

const spanCache = new WeakMap<Model, Map<string, number>>();

/** portSpans() of a model, computed once per model object (a new model is built after every edit). */
export function modelPortSpans(m: Model): Map<string, number> {
  let s = spanCache.get(m);
  if (!s) spanCache.set(m, (s = portSpans(m)));
  return s;
}

/**
 * The end label at a port in the logical view, line by line: the name of
 * the interface the relations are bound to and, for a tunnel sourced from
 * an underlay interface or address, that source ("src: Gi0/0 203.0.113.1"),
 * so the underlay is named and never mistaken for the binding. A
 * device-level port has no end label (it is beside the device's name).
 */
export function endLabelLines(m: Model, device: string, iface: string | undefined): string[] {
  if (iface === undefined) return [];
  const i = m.index.interfaces.get(ifaceKey(device, iface));
  const out = [iface];
  if (i && i.source) {
    const src = i.source;
    if (src.iface) {
      // the address as written, else the underlay interface's first one
      const under = m.index.interfaces.get(ifaceKey(device, src.iface));
      const addr = src.address || (under ? orderedAddresses(under.addresses)[0] : undefined);
      out.push('src: ' + src.iface + (addr ? ' ' + addr.replace(/\/\d+$/, '') : ''));
    } else if (src.address) out.push('src: ' + src.address);
    else out.push('src: ' + src.text);
  }
  return out;
}

/**
 * How far the ports of a device reach out from the side of its logical box,
 * at most: the routes leaving a side nest, each turning beyond the ones
 * nearer its row and beyond the end labels of the rows it passes, so the
 * outermost one turns past the widest end label of the device and the lanes
 * of all the others (as if all of them left on one side).
 */
export function portReach(m: Model, device: string): number {
  let label = 0;
  let lanes = 0;
  let any = false;
  const prefix = bindingKey(device, undefined);
  modelPortSpans(m).forEach((span, k) => {
    if (k.indexOf(prefix) !== 0) return;
    any = true;
    const iface = k.slice(prefix.length);
    if (iface) label = Math.max(label, endLabelWidth(m, device, iface) + 7);
    lanes += span + STRAND_GAP;
  });
  return any ? Math.max(PORT_STUB, label + 6) + lanes + 8 : 0;
}

/** Height an end label takes beside its row, above the lanes (0: none). */
export function endLabelH(m: Model, device: string, iface: string | undefined): number {
  const lines = endLabelLines(m, device, iface);
  return lines.length ? endLabelBox(lines).h + END_LABEL_GAP : 0;
}

/** Width of the end label at a port (0: none). */
export function endLabelWidth(m: Model, device: string, iface: string | undefined): number {
  const lines = endLabelLines(m, device, iface);
  return lines.length ? endLabelBox(lines).w : 0;
}

/**
 * The addresses written on the membership line of a device and a network:
 * every address of the device that lies in the network, in display order.
 */
export function memberAddresses(m: Model, networkId: string, device: string): string[] {
  const mem = networkMembers(m, networkId).find((x) => x.device === device);
  if (!mem) return [];
  const all = mem.matches.map((x) => x.address);
  return orderedAddresses(Array.from(new Set(all)));
}

function memberLabelSizes(m: Model, networkId: string): Array<[string, number, number]> {
  return uniqSorted(networkMembers(m, networkId).map((x) => x.device)).map((d) => {
    const b = memberLabelBox(memberAddresses(m, networkId, d));
    return [d, b.w, b.h] as [string, number, number];
  });
}

/** Lines under a cable's label, kept whole: its cable id, its address-like attrs and the attrs `show_attrs` names. */
export function linkLabelExtra(l: Link, shown?: readonly string[]): string[] {
  return linkLabelExtraFields(l, shown).map((x) => x.line);
}

/** linkLabelExtra with the field each line is written from. */
export function linkLabelExtraFields(l: Link, shown?: readonly string[]): Array<{ line: string; field: string; value: string }> {
  return (l.cable ? [{ line: 'cable ' + l.cable, field: 'cable', value: '' }] : []).concat(addressAttrEntries(l.attrs).concat(shownAttrEntries(l.attrs, shown)).map((a) => ({ line: a.line, field: 'attr', value: a.key })));
}

/**
 * The note on a cable whose two ports disagree about their VLANs
 * ('' when they agree, or when a port says nothing about VLANs).
 */
export function linkTagNote(m: Model, l: Link): string {
  return tagMismatch(m, l) ? 'VLANs differ' : '';
}

/** The text drawn on a cable: speed, a note when the tagging of its ends differs, label. */
export function linkLabelText(m: Model, l: Link): string {
  return [l.speed, linkTagNote(m, l), l.label].filter((s) => !!s).join(' · ');
}

/** Stable text form of the input: equal signatures always give equal auto-arrange results. */
export function layoutSignature(i: LayoutInput): string {
  return JSON.stringify(i);
}
