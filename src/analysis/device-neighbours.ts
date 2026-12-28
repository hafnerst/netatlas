/**
 * The facts of the Device view (a pop-up over the diagram, ui/device-view-dialog.ts): one device with everything
 * the model says about it, and its neighbours, each with the address it has on that connection.
 *
 *   Physical  the device's cables (`links`), one connection per neighbouring device: parallel cables and the
 *             members of an aggregate (LAG) to the same neighbour are one connection with their count. The
 *             interconnects its opaque ports are attached to, each other device on them a neighbour. A cable
 *             that divides (a split) is followed through its channels (model/cable-parts.ts `channels`): from
 *             its trunk end, one neighbour per leg; from a leg's end, the trunk end only (legs are not joined).
 *             A line names the passive parts on its cable (`parts:`), from the device outward.
 *   Logical   the relations the device is an endpoint of (BGP, OSPF, VRRP, an application …), one connection per
 *             peer device, carrying the protocols of all its relations with that peer.
 *
 * The address of a neighbour is what it has on that connection, never a guess about traffic:
 *
 *   on a cable       the far port's addresses, else those of the aggregate the port is a member of; a DHCP client
 *                    says so; a port with neither is "L2 only" (an access port of a switch, a bridge …);
 *   on a relation    the peer endpoint's interface's addresses when the relation names one (a tunnel without an
 *                    address: its source's); for a device endpoint the peer's address on a subnet the device
 *                    shares with it, else its router ID.
 *
 * IPv4 addresses come first; IPv6 is shown when it is all there is (`shown`), and every address is listed in
 * `addresses`. Pure and deterministic: the order depends on the model's content (port order, ids), never on the
 * order objects were found in.
 */
import { runtimeIpv4 } from '../model/pppoe';
import { orderedAddresses } from '../model/addresses';
import { deviceTypeLine, roleLabel } from '../model/device-types';
import { parseAddress, parsePrefix, prefixContains } from '../model/ip';
import { Channel, channels, endKey, partName, partText, partsOf, splitName } from '../model/cable-parts';
import { compareNames } from '../model/order';
import { hostOf } from '../model/virtual';
import { CablePart, CableSplit, Device, Interconnect, Interface, Link, Model, ifaceKey } from '../model/types';

/** One line of the centre device's facts: what it is (`label`) and its value as written. */
export interface DeviceFact {
  /** the field it is written in ("label", "role", "attrs.vendor" …), for tests and a future "edit" */
  field: string;
  label: string;
  value: string;
}

/** The address a neighbour has on a connection. */
export interface NeighbourAddress {
  /** every address, IPv4 first (orderedAddresses) */
  addresses: string[];
  /** what a compact card shows: the IPv4 addresses, else the IPv6 ones, else the text below */
  shown: string[];
  /** no address: "L2 only", "DHCP", "no address" … (empty when there is one) */
  note: string;
}

export interface Neighbour {
  /** the neighbouring device's id */
  device: string;
  /** its name: the label, else the id */
  name: string;
  /** its type, for the icon (diagram/icons.ts glyphFor) */
  type: string;
  layer3?: boolean;
  unmanaged?: boolean;
  kind?: string;
  kindLabel?: string;
  mode?: string;
  icon?: string;
  purpose?: string;
  address: NeighbourAddress;
  /** the near (centre device's) and far port of each connection, in port order; `count` of them */
  pairs: Array<{ near: string; far: string }>;
  /** the near and far port the line names: an aggregate's id when every pair is a member of it, else the first pair's */
  near: string;
  far: string;
  /** how many cables or relations the line stands for (×n when more than one) */
  count: number;
  /** Logical: the protocols of the relations (their labels, sorted); Physical: the cables' known media and speeds ("fiber 10G"; an unspecified medium is left out) and the interconnects' technologies */
  carries: string[];
  /** what the line is built from ("link:x", "relation:y", "interconnect:z"), in order */
  refs: string[];
  /** Physical: the passive parts on its cables in short, from the device outward ("via mc-a, mc-b": converters,
   *  adapters and a split by name; else the parts themselves, "via RJ45"); '' when none has parts */
  via: string;
  /** Physical: each cable's parts in full, from the device outward ("RJ45 · converter mc-a · fiber-mm 80m"), one
   *  per cable that has any, its id first when the line stands for several */
  partsText: string[];
  /** Physical, a split cable: the leg the line runs over (its label, else "leg to pc:com1") */
  leg?: string;
  /** the column the near port asks for (its `side:` / `logical_side:` left or right), when it does */
  side?: 'left' | 'right';
  /** the near port's place among the device's ports (file order), for a stable order */
  order: number;
}

export interface DeviceViewFacts {
  device: string;
  name: string;
  type: string;
  layer3?: boolean;
  unmanaged?: boolean;
  kind?: string;
  kindLabel?: string;
  mode?: string;
  icon?: string;
  purpose?: string;
  facts: DeviceFact[];
  neighbours: Neighbour[];
}

const L2_ONLY = 'L2 only';

/** The facts of a device, the empty ones left out, in a fixed order; then every `attrs` entry in its order. */
export function deviceFacts(model: Model, d: Device): DeviceFact[] {
  const out: DeviceFact[] = [];
  const add = (field: string, label: string, value: string | number | undefined): void => {
    if (value === undefined || value === '') return;
    out.push({ field, label, value: String(value) });
  };
  add('label', 'Label', d.label && d.label !== d.id ? d.label : undefined);
  add('id', 'Id', d.id);
  add('type', 'Type', deviceTypeLine(d));
  add('role', 'Role', d.role ? roleLabel(d.role) || d.role : undefined);
  if (d.group) {
    const g = model.index.groups.get(d.group);
    add('group', 'Group', g && g.label && g.label !== g.id ? `${g.label} (${g.id})` : d.group);
  }
  add('tier', 'Tier', d.tier);
  for (const id of d.management) {
    const i = model.index.interfaces.get(ifaceKey(d.id, id));
    const addrs = i ? orderedAddresses(i.addresses) : [];
    add('management', 'Management', addrs.length ? `${id} ${addrs.join(', ')}` : id);
  }
  if (d.routerId) add('router_id', 'Router ID', d.routerId.address && d.routerId.address !== d.routerId.text ? `${d.routerId.text} (${d.routerId.address})` : d.routerId.text);
  if (d.host) {
    const h = hostOf(model, d);
    add('host', 'Host', h && h.label && h.label !== h.id ? `${h.label} (${h.id})` : d.host);
  }
  add('guest_os', 'Guest OS', d.guestOs);
  add('vcpu', 'vCPUs', d.vcpu);
  add('ram', 'Memory', d.ram);
  add('image', 'Image', d.image);
  add('description', 'Description', d.description);
  for (const link of d.doc || []) add('doc', 'Documentation', link);
  for (const [key, value] of d.attrs) add('attrs.' + key, key, value);
  return out;
}

/** The addresses an interface has, as a neighbour shows them; `extra` are those of the aggregate it is a member of. */
function ifaceAddress(model: Model, i: Interface | undefined): NeighbourAddress {
  if (!i) return { addresses: [], shown: [], note: L2_ONLY };
  let addrs = i.addresses;
  let dhcp = runtimeIpv4(i);
  if (!addrs.length && !dhcp) {
    const d = model.index.devices.get(i.device);
    const agg = d ? d.logical.find((x) => x.members.indexOf(i.id) >= 0) : undefined;
    if (agg) {
      addrs = agg.addresses;
      dhcp = agg.dhcp;
    }
  }
  return addressOf(addrs, dhcp ? 'DHCP' : L2_ONLY);
}

function addressOf(addrs: string[], none: string): NeighbourAddress {
  const all = orderedAddresses(addrs.slice());
  const v4 = all.filter((a) => {
    const p = parsePrefix(a, false);
    return !!p && p.version === 4;
  });
  const shown = v4.length ? v4 : all;
  return { addresses: all, shown, note: all.length ? (none === 'DHCP' ? 'DHCP' : '') : none };
}

/** The neighbour's fields that come from its device. */
function who(d: Device | undefined, id: string): Pick<Neighbour, 'device' | 'name' | 'type' | 'layer3' | 'unmanaged' | 'kind' | 'kindLabel' | 'mode' | 'icon' | 'purpose'> {
  if (!d) return { device: id, name: id, type: 'generic' };
  return { device: d.id, name: d.label || d.id, type: d.type, layer3: d.layer3, unmanaged: d.unmanaged, kind: d.kind, kindLabel: d.kindLabel, mode: d.mode, icon: d.icon, purpose: d.purpose };
}

/** The place of a port among a device's ports (its interfaces, then logical ones, then opaque ports), by file order. */
function portOrder(d: Device, port: string | undefined): number {
  if (port === undefined) return Number.MAX_SAFE_INTEGER;
  const all = d.interfaces.map((i) => i.id).concat(d.logical.map((i) => i.id), d.opaquePorts.map((p) => p.id));
  const at = all.indexOf(port);
  return at < 0 ? all.length : at;
}

/** The aggregate (a virtual interface with members) a port of `d` is a member of. */
function aggregateOf(d: Device | undefined, port: string | undefined): string | undefined {
  if (!d || port === undefined) return undefined;
  const agg = d.logical.find((x) => x.members.indexOf(port) >= 0);
  return agg ? agg.id : undefined;
}

const sideOf = (s: string | undefined): 'left' | 'right' | undefined => (s === 'left' || s === 'right' ? s : undefined);

/** Sort neighbours: by the near port's place, then by name and id. */
function byPort(a: Neighbour, b: Neighbour): number {
  return a.order - b.order || compareNames(a.name, b.name) || compareNames(a.device, b.device);
}

/** What a cable's line says it is: its medium (none when it is unspecified) and its speed, as written ("fiber 10G"). */
function cableText(l: Link): string {
  const m = l.medium && l.medium.toLowerCase() !== 'unspecified' ? l.medium : '';
  return [m, l.speed || ''].filter((x) => !!x).join(' ');
}

/** A cable's parts in order, with its split (where the trunk ends and a leg begins) as a step of its own. */
type Step = { part: CablePart } | { split: CableSplit };

/** A run of steps in full words: "RJ45 · converter mc-a · split y1 · DB9". */
function stepsText(steps: readonly Step[]): string {
  return steps.map((x) => ('part' in x ? partText(x.part) : `split ${splitName(x.split)}`)).join(' · ');
}

/** The names a line shows in short: converters, adapters, a split and any connector or segment that has a label; when it has none of them, the parts' own words. */
function stepNames(steps: readonly Step[]): string[] {
  const named = steps.filter((x) => !('part' in x) || x.part.kind === 'converter' || x.part.kind === 'adapter' || !!x.part.label);
  return named.length ? named.map((x) => ('part' in x ? partName(x.part) : splitName(x.split))) : steps.map((x) => ('part' in x ? partText(x.part) : ''));
}

/** A link's parts from the device's end outward (they are written from end a to end b). */
function linkSteps(l: Link, d: Device): Step[] {
  const steps: Step[] = partsOf(l).map((part) => ({ part }));
  return l.b.device === d.id && l.a.device !== d.id ? steps.reverse() : steps;
}

/** A channel's steps from its first endpoint to its leg's end: the trunk, the split, the leg. */
function channelSteps(ic: Interconnect, ch: Channel): Step[] {
  const steps: Step[] = ch.parts.map((part) => ({ part }));
  if (ic.split && ch.leg >= 0) steps.splice(ch.trunk, 0, { split: ic.split });
  return steps;
}

/** The line's parts in short and in full, over the cables it stands for (`runs`: each one's id and steps). */
function viaOf(runs: Array<{ id: string; steps: Step[] }>): Pick<Neighbour, 'via' | 'partsText'> {
  const withParts = runs.filter((r) => r.steps.length);
  const names: string[] = [];
  for (const r of withParts) for (const x of stepNames(r.steps)) if (x && names.indexOf(x) < 0) names.push(x);
  return {
    via: names.length ? 'via ' + names.join(', ') : '',
    partsText: withParts.map((r) => (runs.length > 1 ? `${r.id}: ` : '') + stepsText(r.steps)),
  };
}

/** The device's physical neighbours: its cables' far devices and the devices on its interconnects. */
export function physicalNeighbours(model: Model, d: Device): Neighbour[] {
  const by = new Map<string, { links: Link[]; ends: Array<{ near: string | undefined; far: string | undefined }> }>();
  const linkIds = Array.from(model.index.links.keys()).sort(compareNames);
  for (const id of linkIds) {
    const l = model.index.links.get(id) as Link;
    const mine = l.a.device === d.id ? l.a : l.b.device === d.id ? l.b : null;
    if (!mine) continue;
    const other = mine === l.a ? l.b : l.a;
    // a cable from a device to itself (a loop) is drawn to the device as its own neighbour
    const key = other.device;
    const e = by.get(key) || { links: [], ends: [] };
    e.links.push(l);
    e.ends.push({ near: mine.iface, far: other.iface });
    by.set(key, e);
  }
  const out: Neighbour[] = [];
  for (const [far, e] of by) {
    const fd = model.index.devices.get(far);
    const idx = e.ends.map((_, i) => i).sort((i, j) => portOrder(d, e.ends[i].near) - portOrder(d, e.ends[j].near) || compareNames(e.links[i].id, e.links[j].id));
    const pairs = idx.map((i) => ({ near: e.ends[i].near || '—', far: e.ends[i].far || '—' }));
    const nearAgg = e.ends.map((x) => aggregateOf(d, x.near));
    const farAgg = e.ends.map((x) => aggregateOf(fd, x.far));
    const oneAgg = (xs: Array<string | undefined>): string | undefined => (xs[0] !== undefined && xs.every((x) => x === xs[0]) ? xs[0] : undefined);
    const nAgg = e.ends.length > 1 ? oneAgg(nearAgg) : undefined;
    const fAgg = e.ends.length > 1 ? oneAgg(farAgg) : undefined;
    const first = e.ends[idx[0]];
    // the far address: the aggregate's when there is one, else the first far port's that has one
    let address: NeighbourAddress = { addresses: [], shown: [], note: L2_ONLY };
    for (const i of idx) {
      const fi = e.ends[i].far !== undefined ? model.index.interfaces.get(ifaceKey(far, e.ends[i].far as string)) : undefined;
      const a = ifaceAddress(model, fi);
      if (a.addresses.length || (a.note && a.note !== L2_ONLY)) {
        address = a;
        break;
      }
    }
    const nearIface = first.near !== undefined ? model.index.interfaces.get(ifaceKey(d.id, first.near)) : undefined;
    const media = Array.from(new Set(idx.map((i) => cableText(e.links[i])).filter((m) => !!m))).sort(compareNames);
    out.push({
      ...who(fd, far),
      address,
      pairs,
      near: nAgg || pairs[0].near,
      far: fAgg || pairs[0].far,
      count: e.ends.length,
      carries: media,
      refs: idx.map((i) => 'link:' + e.links[i].id),
      ...viaOf(idx.map((i) => ({ id: e.links[i].id, steps: linkSteps(e.links[i], d) }))),
      side: sideOf(nearIface ? nearIface.side : undefined),
      order: portOrder(d, first.near),
    });
  }
  // interconnects: every other device attached to one the device is attached to; a point-to-point one through its
  // channels (a split: the trunk end reaches each leg's end, a leg's end only the trunk end), each split leg a line of its own
  const icIds = Array.from(model.index.interconnects.keys()).sort(compareNames);
  const icBy = new Map<string, Neighbour & { runs: Array<{ id: string; steps: Step[] }> }>();
  const legs: Neighbour[] = [];
  for (const id of icIds) {
    const ic = model.index.interconnects.get(id);
    if (!ic) continue;
    const mine = ic.endpoints.filter((x) => x.device === d.id);
    if (!mine.length) continue;
    const tech = ic.technology.name;
    const address: NeighbourAddress = { addresses: [], shown: [], note: tech ? `${tech} (no IP)` : 'no IP' };
    // the pairs (near endpoint, far endpoint) and the steps between them, from the near end
    const reach: Array<{ near: string; far: { device: string; port: string }; steps: Step[]; leg?: string }> = [];
    const chs = channels(ic);
    if (chs.length) {
      const first = ic.endpoints[0];
      for (const ch of chs) {
        const end = ic.endpoints.find((x) => endKey(x) === ch.end);
        if (!first || !end) continue;
        const steps = channelSteps(ic, ch);
        const g = ic.split && ch.leg >= 0 ? ic.split.legs[ch.leg] : undefined;
        const leg = g ? g.label || `leg to ${g.end}` : undefined;
        if (first.device === d.id && end.device !== d.id) reach.push({ near: first.port, far: end, steps, leg });
        else if (end.device === d.id && first.device !== d.id) reach.push({ near: end.port, far: first, steps: steps.slice().reverse(), leg });
      }
    } else for (const x of ic.endpoints) if (x.device !== d.id) reach.push({ near: mine[0].port, far: x, steps: [] });
    for (const r of reach) {
      const fd = model.index.devices.get(r.far.device);
      const line: Neighbour = {
        ...who(fd, r.far.device),
        address,
        pairs: [{ near: r.near, far: r.far.port }],
        near: r.near,
        far: r.far.port,
        count: 1,
        carries: [tech],
        refs: ['interconnect:' + id],
        via: '',
        partsText: [],
        order: portOrder(d, r.near),
      };
      if (r.leg !== undefined) {
        // a leg is a line of its own: its own end, parts and label (two legs to one device are two lines)
        legs.push({ ...line, ...viaOf([{ id, steps: r.steps }]), leg: r.leg });
        continue;
      }
      const have = icBy.get(r.far.device);
      if (!have) {
        icBy.set(r.far.device, { ...line, runs: [{ id, steps: r.steps }] });
        continue;
      }
      if (have.refs.indexOf('interconnect:' + id) >= 0) continue;
      have.refs.push('interconnect:' + id);
      have.count++;
      have.pairs.push({ near: r.near, far: r.far.port });
      have.runs.push({ id, steps: r.steps });
      if (have.carries.indexOf(tech) < 0) have.carries = have.carries.concat([tech]).sort(compareNames);
    }
  }
  for (const n of icBy.values()) Object.assign(n, viaOf(n.runs));
  for (const { runs, ...n } of icBy.values()) {
    // a device reached by a cable and an interconnect: one card each would repeat it, so the cable's card says both
    const cabled = out.find((x) => x.device === n.device);
    if (cabled) {
      const lines = cabled.refs.map((ref) => ({ id: ref.slice(5), steps: linkSteps(model.index.links.get(ref.slice(5)) as Link, d) }));
      cabled.refs = cabled.refs.concat(n.refs);
      cabled.carries = cabled.carries.concat(n.carries.filter((c) => cabled.carries.indexOf(c) < 0));
      cabled.count += n.count;
      cabled.pairs = cabled.pairs.concat(n.pairs);
      Object.assign(cabled, viaOf(lines.concat(runs)));
    } else out.push(n);
  }
  return out.concat(legs).sort(byPort);
}

/** The peer's address on a subnet the device has an address in, else its router ID's address. */
function sessionAddress(model: Model, d: Device, peer: Device | undefined, iface: string | undefined): NeighbourAddress {
  if (!peer) return { addresses: [], shown: [], note: 'no address' };
  if (iface !== undefined) {
    let i = model.index.interfaces.get(ifaceKey(peer.id, iface));
    // a tunnel without an address of its own is reached at its source (a VXLAN VTEP's loopback)
    if (i && i.type === 'tunnel' && !i.addresses.length && i.source) {
      if (i.source.address) return addressOf([i.source.address], 'no address');
      if (i.source.iface) i = model.index.interfaces.get(ifaceKey(i.source.device || peer.id, i.source.iface)) || i;
    }
    const a = ifaceAddress(model, i);
    return a.note === L2_ONLY ? { ...a, note: 'no address' } : a;
  }
  const mine: Array<NonNullable<ReturnType<typeof parsePrefix>>> = [];
  for (const i of d.interfaces.concat(d.logical)) for (const a of i.addresses) {
    const p = parsePrefix(a, false);
    if (p) mine.push(p);
  }
  const shared: string[] = [];
  for (const i of peer.interfaces.concat(peer.logical)) for (const a of i.addresses) {
    const ip = parseAddress(a.split('/')[0]);
    if (ip && mine.some((p) => p.prefix < (p.version === 4 ? 32 : 128) && prefixContains(p, ip))) shared.push(a);
  }
  if (shared.length) return addressOf(shared, 'no address');
  if (peer.routerId && peer.routerId.address) return addressOf([peer.routerId.address], 'no address');
  return { addresses: [], shown: [], note: 'no address' };
}

/** The device's logical neighbours: the peers of the relations it is an endpoint of. */
export function logicalNeighbours(model: Model, d: Device): Neighbour[] {
  const by = new Map<string, Neighbour>();
  const relIds = Array.from(model.index.relations.keys()).sort(compareNames);
  for (const id of relIds) {
    const r = model.index.relations.get(id);
    if (!r) continue;
    const mine = r.endpoints.find((e) => e.device === d.id);
    if (!mine) continue;
    const def = model.protocols.get(r.protocol);
    const proto = def ? def.label : r.protocol;
    for (const e of r.endpoints) {
      if (e.device === d.id) continue;
      const near = mine.iface || 'device';
      const far = e.iface || 'device';
      const have = by.get(e.device);
      if (have) {
        have.count++;
        have.refs.push('relation:' + id);
        have.pairs.push({ near, far });
        if (have.carries.indexOf(proto) < 0) have.carries = have.carries.concat([proto]).sort(compareNames);
        // an interface-bound session's address wins over a derived one
        if (e.iface !== undefined && have.far === 'device') {
          have.address = sessionAddress(model, d, model.index.devices.get(e.device), e.iface);
          have.far = far;
          have.near = near;
        }
        continue;
      }
      const peer = model.index.devices.get(e.device);
      const nearIface = mine.iface !== undefined ? model.index.interfaces.get(ifaceKey(d.id, mine.iface)) : undefined;
      by.set(e.device, {
        ...who(peer, e.device),
        address: sessionAddress(model, d, peer, e.iface),
        pairs: [{ near, far }],
        near,
        far,
        count: 1,
        carries: [proto],
        refs: ['relation:' + id],
        via: '',
        partsText: [],
        side: sideOf(nearIface ? nearIface.logicalSide : d.logicalSide),
        order: portOrder(d, mine.iface),
      });
    }
  }
  return Array.from(by.values()).sort(byPort);
}

/** Everything the Device view shows of `device` in a view; null when there is no such device. */
export function deviceViewFacts(model: Model, device: string, view: 'physical' | 'logical'): DeviceViewFacts | null {
  const d = model.index.devices.get(device);
  if (!d) return null;
  return {
    ...who(d, d.id),
    facts: deviceFacts(model, d),
    neighbours: view === 'logical' ? logicalNeighbours(model, d) : physicalNeighbours(model, d),
  };
}

/** The text of a neighbour's address on a compact card: the first shown address and how many more, or the note. */
export function addressText(a: NeighbourAddress): string {
  if (!a.shown.length) return a.note;
  const more = a.addresses.length - 1;
  return a.shown[0] + (more > 0 ? ` +${more}` : '') + (a.note ? ` (${a.note})` : '');
}

/** The ports a line names: "Gi0/1 → Gi0/24", with "×n" for several cables or relations. */
export function portsText(n: Neighbour): string {
  return `${n.near} → ${n.far}` + (n.count > 1 ? ` ×${n.count}` : '');
}
