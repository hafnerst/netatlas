/**
 * Non-IP physical interconnects (`interconnects:`) and opaque ports
 * (`stack: opaque`): USB, serial lines, buses, backplanes and fabrics.
 *
 * NetAtlas models them physically only: which ports are connected, by what
 * technology (a name and a version as text, a suggestion list being only a
 * help), carrying what protocol if any, the participants' roles and which
 * way data may go. No protocol of them is simulated — no enumeration,
 * addressing, arbitration, framing, acknowledgment or electrical
 * behaviour; the simulation's "Send illustrative data" moves abstract data
 * along the modelled connections (analysis/sim/opaque.ts).
 *
 *   An opaque port is never an Interface (model/types.ts OpaquePort): the
 *   IP side — addressing, Layer 2, routing, policy, the protocol
 *   simulation's network — cannot take one. A device may have both kinds.
 *   Point to point: exactly two ports. Shared: one medium with several
 *   attachments (a bus is one interconnect, never a mesh of cables).
 *   Roles belong to an attachment, never to the device: Controller, Target,
 *   Controller and target, Peer, Monitor (receive only). Data direction is
 *   each attachment's (send, receive, both); the order of the endpoints
 *   means nothing. "Both" is not full duplex and makes no replies.
 *   A System or an equipment device may pass data between explicitly
 *   grouped opaque ports (`opaque_transit:`), of one technology (an
 *   adapter or an I/O module may convert: USB → GPIB); nothing
 *   else joins two interconnects (not a chassis, not a device, not a
 *   technology name).
 *
 *   An interconnect's class (`class:`) says what it carries: data (the
 *   default), a signal or power. A signal's attachments are peers, each an
 *   output (data: send), an input (receive) or both, or monitors (a
 *   probe); a power line's are its supply and its loads (role required, no
 *   data direction). Neither has an access model, a protocol or
 *   illustrative traffic: only data moves. A transit group passes on one
 *   class only (a signal or power may change technology there: a breakout,
 *   a converter, a PDU). What powers what and which signals a device takes
 *   and gives: model/power-signal.ts.
 *
 * DOM-free.
 */
import { Device, IcAccess, IcAttachment, IcClass, IcData, IcRole, IcTopology, IcTraffic, Interconnect, OpaquePort } from './types';
import { Support } from './support';
import { splitRefusal } from './cable-parts';

export const IC_CLASSES: readonly IcClass[] = ['data', 'signal', 'power'];
export const IC_TOPOLOGIES: readonly IcTopology[] = ['point_to_point', 'shared'];
export const IC_ACCESS: readonly IcAccess[] = ['peer', 'controller_target'];
export const IC_ROLES: readonly IcRole[] = ['controller', 'target', 'controller_target', 'peer', 'monitor', 'supply', 'load'];

/** The roles an attachment may have on an interconnect of a class (data: by its access, see validation). */
export const CLASS_ROLES: { [k in IcClass]: readonly IcRole[] } = {
  data: ['controller', 'target', 'controller_target', 'peer', 'monitor'],
  signal: ['peer', 'monitor'],
  power: ['supply', 'load'],
};
export const CLASS_TEXT: { [k in IcClass]: string } = { data: 'Data', signal: 'Signal', power: 'Power' };
export const IC_DATA: readonly IcData[] = ['both', 'send', 'receive'];

export const TOPOLOGY_TEXT: { [k in IcTopology]: string } = { point_to_point: 'Point to point', shared: 'Shared medium (bus)' };
export const ACCESS_TEXT: { [k in IcAccess]: string } = { peer: 'Peers', controller_target: 'Controller / Target (Master / Slave)' };
export const ROLE_TEXT: { [k in IcRole]: string } = { controller: 'Controller (Master)', target: 'Target (Slave)', controller_target: 'Controller and target', peer: 'Peer', monitor: 'Monitor (receives only)', supply: 'Supply', load: 'Load' };
/** compact role badges for the diagram */
export const ROLE_BADGE: { [k in IcRole]: string } = { controller: 'C', target: 'T', controller_target: 'C/T', peer: 'P', monitor: 'M', supply: 'S', load: 'L' };
export const DATA_TEXT: { [k in IcData]: string } = { both: 'Sends and receives', send: 'Sends only', receive: 'Receives only' };
/** a signal attachment's direction (its `data`) */
export const SIGNAL_DATA_TEXT: { [k in IcData]: string } = { both: 'Input and output', send: 'Output', receive: 'Input' };

/**
 * Suggestions for the editor — configuration helpers only, never a protocol
 * engine or a compatibility statement: a technology, its usual topology and
 * access model, and common versions. Anything else may be written.
 */
export const TECHNOLOGY_SUGGESTIONS: ReadonlyArray<{ name: string; topology: IcTopology; access: IcAccess; versions: string[] }> = [
  { name: 'USB', topology: 'point_to_point', access: 'controller_target', versions: ['2.0', '3.2', '4'] },
  { name: 'RS-232', topology: 'point_to_point', access: 'peer', versions: [] },
  { name: 'RS-422', topology: 'point_to_point', access: 'peer', versions: [] },
  { name: 'RS-485', topology: 'shared', access: 'controller_target', versions: [] },
  { name: 'CAN', topology: 'shared', access: 'peer', versions: ['2.0B', 'FD', 'XL'] },
  { name: 'I²C', topology: 'shared', access: 'controller_target', versions: ['Standard', 'Fast', 'Fast-mode Plus'] },
  { name: 'SPI', topology: 'shared', access: 'controller_target', versions: [] },
  { name: 'VME', topology: 'shared', access: 'controller_target', versions: ['VME64', 'VME64x'] },
  { name: 'PCIe', topology: 'point_to_point', access: 'controller_target', versions: ['3.0', '4.0', '5.0'] },
  { name: 'SRIO', topology: 'point_to_point', access: 'peer', versions: ['2.1', '3.1'] },
  { name: 'MIL-STD-1553', topology: 'shared', access: 'controller_target', versions: ['B'] },
  { name: 'ARINC 429', topology: 'shared', access: 'peer', versions: [] },
];
export const PROTOCOL_SUGGESTIONS: readonly string[] = ['Modbus RTU', 'CANopen', 'J1939', 'SCPI', 'PROFIBUS DP', 'NMEA 0183'];

/** The technology as one text: "USB 2.0", "CAN FD", "Custom revision B". */
export function technologyText(ic: Pick<Interconnect, 'technology'>): string {
  return ic.technology.version ? `${ic.technology.name} ${ic.technology.version}` : ic.technology.name;
}

/** What an interconnect is called in a sentence or a list: "power line", "signal line", "data line", "data bus". */
export function lineKind(ic: Pick<Interconnect, 'class' | 'topology'>): string {
  return `${ic.class} ${ic.class === 'data' && ic.topology === 'shared' ? 'bus' : 'line'}`;
}

/** The conversion between two interconnects a transit joins, "USB → GPIB" ('' when they share a technology). */
export function conversionText(from: Pick<Interconnect, 'technology'>, to: Pick<Interconnect, 'technology'>): string {
  return from.technology.name.toLowerCase() === to.technology.name.toLowerCase() ? '' : `${from.technology.name} → ${to.technology.name}`;
}

/** Can an attachment send / receive data on its interconnect? (A monitor only receives.) */
export function sends(a: IcAttachment): boolean {
  return a.role !== 'monitor' && a.data !== 'receive';
}
export function receives(a: IcAttachment): boolean {
  return a.data !== 'send';
}
/** Can an attachment initiate transfers on an interconnect of its access model? */
export function initiates(ic: Interconnect, a: IcAttachment): boolean {
  return a.role !== 'monitor' && (ic.access === 'peer' || a.role === 'controller' || a.role === 'controller_target');
}

/**
 * The data direction of a point-to-point interconnect as an arrow from its
 * first endpoint's side ("→" a to b, "←" b to a, "↔" both, "" none), from
 * the attachments' own directions — never from their order alone.
 */
export function p2pArrow(ic: Interconnect): string {
  if (ic.endpoints.length !== 2) return '';
  const [a, b] = ic.endpoints;
  const ab = sends(a) && receives(b);
  const ba = sends(b) && receives(a);
  return ab && ba ? '↔' : ab ? '→' : ba ? '←' : '';
}

/** The compact label on the diagram: "USB 2.0 ↔", "RS-232 →", "CAN FD" (a bus). */
export function interconnectLabel(ic: Interconnect): string {
  const arrow = ic.topology === 'point_to_point' ? p2pArrow(ic) : '';
  return (ic.label ? ic.label : technologyText(ic)) + (arrow ? ' ' + arrow : '');
}

/**
 * The group a bus's bar is drawn in: its participants' group when they all share one, else none. The fork of a cable with a
 * split belongs to its trunk end's group (the first endpoint's), whatever the legs' groups are.
 */
export function busGroup(index: { devices: Map<string, Device> }, ic: Interconnect): string | null {
  if (ic.split && ic.endpoints.length) return (index.devices.get(ic.endpoints[0].device) || { group: undefined }).group || null;
  const gs = Array.from(new Set(ic.endpoints.map((e) => (index.devices.get(e.device) || { group: undefined }).group || '')));
  return gs.length === 1 && gs[0] ? gs[0] : null;
}

export function portKeyOf(device: string, port: string): string {
  return device + ':' + port;
}

/** The index of a model's opaque side: its interconnects, its opaque ports, and which interconnect each port is attached to. */
export function opaqueIndex(devices: Device[], interconnects: Interconnect[]): { interconnects: Map<string, Interconnect>; opaquePorts: Map<string, OpaquePort>; portInterconnect: Map<string, string> } {
  const opaquePorts = new Map<string, OpaquePort>();
  for (const d of devices) for (const p of d.opaquePorts) opaquePorts.set(portKeyOf(d.id, p.id), p);
  const portInterconnect = new Map<string, string>();
  for (const ic of interconnects) for (const e of ic.endpoints) if (!portInterconnect.has(portKeyOf(e.device, e.port))) portInterconnect.set(portKeyOf(e.device, e.port), ic.id);
  return { interconnects: new Map(interconnects.map((ic) => [ic.id, ic] as [string, Interconnect])), opaquePorts, portInterconnect };
}

/**
 * The interconnects of a part of a model (a filter, an execution scope, a
 * collapsed view): each with its attachments on the devices kept; one with
 * fewer than two left is left out (a point-to-point one needs both).
 */
export function keptInterconnects(interconnects: Interconnect[], keep: (device: string) => boolean): Interconnect[] {
  const out: Interconnect[] = [];
  for (const ic of interconnects) {
    const eps = ic.endpoints.filter((e) => keep(e.device));
    if (eps.length < 2 || (ic.topology === 'point_to_point' && eps.length !== ic.endpoints.length)) continue;
    // its traffic: what starts and comes from the part kept, to the recipients kept — whether or not its own attachments
    // changed (a recipient on another interconnect may be left out while every attachment of this one stays)
    const dev = (k: string): string => k.slice(0, k.indexOf(':'));
    let changed = eps.length !== ic.endpoints.length;
    const traffic: IcTraffic[] = [];
    for (const x of ic.traffic) {
      if (!keep(dev(x.initiator)) || !keep(dev(x.from))) {
        changed = true;
        continue;
      }
      const to = x.to.filter((k) => keep(dev(k)));
      if (to.length !== x.to.length) changed = true;
      if (to.length) traffic.push(to.length === x.to.length ? x : { ...x, to });
    }
    out.push(changed ? { ...ic, endpoints: eps, traffic } : ic);
  }
  return out;
}

/**
 * Whether a participant may move data to another on one interconnect, with
 * an initiator (the attachment that starts the transfer): null, or why not.
 * The sender must send and the recipient receive; with Controller / Target
 * access the initiator must be a controller and one end of the data its
 * own (a write: from it; a read: to it, from a target) — a target is not
 * receive-only, and several controllers are allowed (no arbitration is
 * simulated); between peers the sender initiates its own data.
 */
export function hopRule(ic: Interconnect, from: IcAttachment, to: IcAttachment, initiator: IcAttachment): string | null {
  const name = (a: IcAttachment): string => `${a.device}:${a.port}`;
  if (from === to) return `${name(from)} is both the source and the recipient`;
  const legs = splitRefusal(ic, from, to);
  if (legs) return legs;
  if (from.role === 'monitor') return `${name(from)} is a monitor on ${ic.id}: it only receives`;
  if (!sends(from)) return `${name(from)} only receives on ${ic.id}`;
  if (!receives(to)) return `${name(to)} only sends on ${ic.id}`;
  if (ic.access === 'peer') return initiator === from ? null : `between peers the sender starts its own transfer (${name(initiator)} is not ${name(from)})`;
  if (!initiates(ic, initiator)) return `${name(initiator)} is ${ROLE_TEXT[initiator.role].toLowerCase()} on ${ic.id}: only a controller initiates a transfer`;
  if (initiator !== from && initiator !== to) return `the controller ${name(initiator)} is neither the source nor the recipient: a transfer between two other participants needs one of them to be its initiator`;
  return null;
}

/**
 * The first transfer an interconnect's rules allow, as a start for a new entry of its `traffic`: in the order of the
 * endpoints, data an attachment may send and start itself, else one a controller reads from a target. Null: nothing can move.
 */
export function firstTransfer(ic: Interconnect): { initiator: string; from?: string; to: string } | null {
  const name = (a: IcAttachment): string => `${a.device}:${a.port}`;
  const eps = ic.endpoints;
  // (a controller first where there is one: it starts the transfers)
  const starters = eps.filter((a) => initiates(ic, a));
  for (const a of starters) for (const b of eps) if (a !== b && hopRule(ic, a, b, a) === null) return { initiator: name(a), to: name(b) };
  for (const a of starters) for (const b of eps) if (a !== b && hopRule(ic, b, a, a) === null) return { initiator: name(a), from: name(b), to: name(a) };
  return null;
}

/**
 * The ports of other data interconnects that an interconnect is joined with through transit groups, by id: where its data
 * can be sent beyond its own endpoints, whatever the roles on the way allow (opaqueRoute says that for one recipient).
 */
export function joinedPorts(index: OpaqueIndex, ic: Interconnect): string[] {
  const seen = new Set<string>([ic.id]);
  const out: string[] = [];
  // (the list grows while it is walked; an interconnect is entered once, so a loop of transit devices ends)
  const todo: Interconnect[] = [ic];
  for (const at of todo) {
    for (const e of at.endpoints) {
      if (at !== ic) out.push(`${e.device}:${e.port}`);
      const d = index.devices.get(e.device);
      const g = d ? d.opaqueTransit.find((x) => x.ports.indexOf(e.port) >= 0) : undefined;
      for (const p of g ? g.ports : []) {
        const id = index.portInterconnect.get(`${e.device}:${p}`);
        const next = id ? index.interconnects.get(id) : undefined;
        if (!next || next.class !== 'data' || seen.has(next.id)) continue;
        seen.add(next.id);
        todo.push(next);
      }
    }
  }
  return out.sort(cmpS);
}

/** One hop: on an interconnect, from an attachment to another, started by an initiator (after a transit: the forwarding device). */
export interface OpaqueHop {
  ic: Interconnect;
  from: IcAttachment;
  to: IcAttachment;
  initiator: IcAttachment;
  /** the System it crossed to reach this hop's interconnect (its transit group) */
  via?: string;
  /** after a transit that converts (an adapter): the technologies, "USB → GPIB" */
  convert?: string;
}

/** What the route search reads of a model (its index, or a scoped model's). */
export interface OpaqueIndex {
  devices: Map<string, Device>;
  interconnects: Map<string, Interconnect>;
  portInterconnect: Map<string, string>;
}

const cmpS = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);

/** A port's attachment: its interconnect and how it is attached; null when it is on none. */
export function attachmentOf(index: OpaqueIndex, key: string): { ic: Interconnect; a: IcAttachment } | null {
  const id = index.portInterconnect.get(key);
  const ic = id ? index.interconnects.get(id) : undefined;
  const a = ic ? ic.endpoints.find((x) => `${x.device}:${x.port}` === key) : undefined;
  return ic && a ? { ic, a } : null;
}

/**
 * The way from a data source to a recipient (fewest hops, deterministic):
 * along interconnects and through explicit transit groups only. Every hop
 * is checked by its interconnect's rule before the search takes it, so an
 * invalid alternative (a lexically earlier receive-only port, a target that
 * can't initiate) is passed over and a valid one further on is still
 * found; a string says why there is none (the first refusal on the way to
 * the recipient, else that no modelled connection leads there).
 */
export function opaqueRoute(index: OpaqueIndex, from: string, to: string, initiator: string): OpaqueHop[] | string {
  const src = attachmentOf(index, from);
  if (!src) return `${from} is on no interconnect`;
  const init = attachmentOf(index, initiator);
  if (!init) return `the initiator ${initiator} is on no interconnect`;
  if (!attachmentOf(index, to)) return `${to} is on no interconnect`;
  if (src.ic.class !== 'data') return `${from} is on ${src.ic.id}, a ${CLASS_TEXT[src.ic.class].toLowerCase()} interconnect: only data interconnects move illustrative data`;
  if (init.ic.id !== src.ic.id) return `the initiator ${initiator} is not on ${src.ic.id}, the data source's interconnect`;
  type State = { at: { ic: Interconnect; a: IcAttachment }; hops: OpaqueHop[]; via?: string; convert?: string };
  const seen = new Set<string>([from]);
  let refusedTo: string | null = null;
  let refused: string | null = null;
  let layer: State[] = [{ at: src, hops: [] }];
  for (let depth = 0; depth < 32 && layer.length; depth++) {
    const next: State[] = [];
    for (const st of layer) {
      const others = st.at.ic.endpoints.filter((x) => x !== st.at.a).sort((x, y) => cmpS(`${x.device}:${x.port}`, `${y.device}:${y.port}`));
      for (const b of others) {
        const hop: OpaqueHop = { ic: st.at.ic, from: st.at.a, to: b, initiator: st.hops.length ? st.at.a : init.a, via: st.via, ...(st.convert ? { convert: st.convert } : {}) };
        const key = `${b.device}:${b.port}`;
        // (a hop its interconnect's rule refuses is never taken: it marks nothing and ends nothing)
        const why = hopRule(hop.ic, hop.from, hop.to, hop.initiator);
        if (why) {
          if (key === to) refusedTo = refusedTo || why;
          else refused = refused || why;
          continue;
        }
        if (key === to) return st.hops.concat([hop]);
        // through a System's transit group: on from the group's other ports (the same technology, never converted)
        const dev = index.devices.get(b.device);
        const group = dev ? dev.opaqueTransit.find((g) => g.ports.indexOf(b.port) >= 0) : undefined;
        if (!group) continue;
        for (const p of group.ports.slice().sort(cmpS)) {
          const k = `${b.device}:${p}`;
          if (p === b.port || seen.has(k)) continue;
          const on = attachmentOf(index, k);
          // (a transit group passes on one class: data never leaves for a signal or a power line)
          if (!on || on.ic.class !== 'data') continue;
          seen.add(k);
          const convert = conversionText(hop.ic, on.ic);
          next.push({ at: on, hops: st.hops.concat([hop]), via: b.device, ...(convert ? { convert } : {}) });
        }
      }
    }
    layer = next;
  }
  if (refusedTo) return refusedTo;
  return `no modelled connection from ${from} to ${to} (interconnects and explicit transit groups only)${refused ? `; refused on the way: ${refused}` : ''}`;
}


/**
 * An interconnect's traffic in a part of a model (an execution scope): a transfer runs only where its initiator
 * and data source are kept, to the recipients kept whose way — in the whole model — crosses kept devices only
 * (a transit device left out takes its recipients with it; a way the whole model has none of is kept as it is:
 * it fails there as here). Returns the traffic and what was left out, in words.
 */
export function scopedTraffic(index: OpaqueIndex, ic: Interconnect, keep: (device: string) => boolean): { traffic: IcTraffic[]; left: string[] } {
  const dev = (k: string): string => k.slice(0, k.indexOf(':'));
  const traffic: IcTraffic[] = [];
  const left: string[] = [];
  for (const x of ic.traffic) {
    if (!keep(dev(x.initiator)) || !keep(dev(x.from))) {
      left.push(`${ic.id}: ${x.from} → ${x.to.join(', ')} (its ${!keep(dev(x.initiator)) ? 'initiator' : 'source'} is outside)`);
      continue;
    }
    const to = x.to.filter((k) => {
      if (!keep(dev(k))) return false;
      const r = opaqueRoute(index, x.from, k, x.initiator);
      return typeof r === 'string' || r.every((h) => keep(h.from.device) && keep(h.to.device));
    });
    for (const k of x.to) if (to.indexOf(k) < 0) left.push(`${ic.id}: ${x.from} → ${k} (${keep(dev(k)) ? 'its way crosses a device outside' : 'the recipient is outside'})`);
    if (to.length) traffic.push(to.length === x.to.length ? x : { ...x, to });
  }
  return { traffic, left };
}

/** What NetAtlas does for the non-IP interconnects (the support catalog, docs/SUPPORT.md). */
export const IC_SUPPORT: Support = {
  level: 'configured',
  does: 'Opaque ports and point-to-point or shared interconnects validated (endpoints, roles against the access, data directions, transit groups of one technology on Systems and equipment), signal and power interconnects validated (their roles, outputs and inputs, supplies and loads, transit of one class) and followed for Powered by and Supplies, drawn in the physical view, edited and found; illustrative data moves along them one way, hop by hop under their roles, directions, explicit transit and failures (an interconnect, an attachment, a port, a device), and says why it stops.',
  not: 'any technology or application protocol (enumeration, addressing, arbitration, collisions, framing, timing, bandwidth, acknowledgment, replies); conversion between technologies; anything electrical (voltages, currents, impedance, faults); signals and power carry no illustrative data, and a failure of either reaches the outage and single-point analysis only through a clock’s stated reference and a position (an antenna, a receiver, their power); the IP side never uses them.',
};
