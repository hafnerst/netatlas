/**
 * What a device's MLAG (an `mlag` or `vpc` relation) looks like from its side: its peer, the peer link, the VLAN interface
 * and address the two talk over, and the aggregates whose other end is cabled to both. The relation names the pair; the
 * rest follows from cables, aggregates and addresses. A fact that does not follow is said with the reason, never guessed.
 * Read by the export and the form.
 */
import { interfaceVlans, portL2 } from '../model/derive';
import { addrKey, parsePrefix, prefixContains } from '../model/ip';
import { compareNames } from '../model/order';
import { protocolBase } from '../model/protocols';
import { Device, Interface, Link, Model, Relation, relationDevices } from '../model/types';
import { formatAddr } from './ipmath';
import { relParam } from './routing';

/** A derived fact, or why there is none. */
export type Fact = { value: string } | { why: string };

export interface Mlag {
  relation: string;
  peer: Fact;
  domainId?: string;
  /** seconds */
  reloadDelay?: number;
  /** the aggregate (or the one port) whose cables go to the peer */
  peerLink: Fact;
  /** the VLAN interface it talks to the peer with, and the peer's address there */
  peerInterface: Fact;
  peerAddress: Fact;
  /** its aggregates whose far end is cabled to both devices; `why`: the peer's aggregate to it has another id */
  aggregates: Array<{ id: string; device: string; why?: string }>;
}

/** What is wrong with an `mlag` relation's attribute as written ('': nothing). */
export function mlagAttrProblem(key: string, v: string): string {
  if (key === 'domain-id' && !/^[A-Za-z0-9._-]{1,64}$/.test(v)) return 'a domain id is 1 to 64 letters, digits, ".", "_" or "-"';
  if (key === 'reload-delay' && reloadSeconds(v) === undefined) return 'a reload delay is a whole number of seconds from 0 to 3600 (300, or 300s)';
  return '';
}

function reloadSeconds(v: string): number | undefined {
  const m = /^([0-9]{1,4})s?$/.exec(v.trim());
  return m && Number(m[1]) <= 3600 ? Number(m[1]) : undefined;
}

export const mlagRelations = (model: Model, dev: string): Relation[] => model.relations.filter((r) => protocolBase(model.protocols, r.protocol) === 'mlag' && relationDevices(r).indexOf(dev) >= 0).sort((a, b) => (a.id < b.id ? -1 : 1));

const aggregatesOf = (d: Device): Interface[] => d.logical.filter((i) => i.type === 'virtual' && i.members.length > 0).sort((a, b) => compareNames(a.id, b.id));

/** The cables of a device, each with its own port and the far end. */
function cablesOf(model: Model, dev: string): Array<{ link: Link; port?: string; far: string; farPort?: string }> {
  const out: Array<{ link: Link; port?: string; far: string; farPort?: string }> = [];
  for (const l of model.links) {
    if (l.a.device === dev && l.b.device !== dev) out.push({ link: l, port: l.a.iface, far: l.b.device, farPort: l.b.iface });
    if (l.b.device === dev && l.a.device !== dev) out.push({ link: l, port: l.b.iface, far: l.a.device, farPort: l.a.iface });
  }
  return out;
}

/** The devices an aggregate's cables go to. */
function farDevices(model: Model, agg: Interface): string[] {
  return Array.from(new Set(cablesOf(model, agg.device).filter((x) => x.port !== undefined && agg.members.indexOf(x.port) >= 0).map((x) => x.far))).sort(compareNames);
}

function peerLinkOf(model: Model, dev: Device, peer: string, rel: Relation): Fact {
  const cables = cablesOf(model, dev.id).filter((x) => x.far === peer);
  const named = cables.filter((x) => rel.over.indexOf(x.link.id) >= 0);
  const ports = Array.from(new Set(named.map((x) => x.port).filter((x): x is string => x !== undefined)));
  const aggs = aggregatesOf(dev);
  if (ports.length) {
    const agg = aggs.filter((a) => ports.every((p) => a.members.indexOf(p) >= 0));
    if (agg.length === 1) return { value: agg[0].id };
    if (ports.length === 1 && !aggs.some((a) => a.members.indexOf(ports[0]) >= 0)) return { value: ports[0] };
    return { why: `the cables the relation runs over (${named.map((x) => x.link.id).sort(compareNames).join(', ')}) are not the members of one aggregate of ${dev.id}` };
  }
  const only = aggs.filter((a) => {
    const f = farDevices(model, a);
    return f.length === 1 && f[0] === peer;
  });
  if (only.length === 1) return { value: only[0].id };
  if (only.length) return { why: `several aggregates go to ${peer} (${only.map((a) => a.id).join(', ')}): name the peer link's cables in the relation's "over"` };
  return { why: cables.length ? `no aggregate goes to ${peer} only: name the peer link's cables in the relation's "over"` : `no cable goes to ${peer}` };
}

/** The interface pairs on which a device and its peer share a network. */
function sharedNetworks(dev: Device, peer: Device): Array<{ i: Interface; far: Interface; address: string }> {
  const out: Array<{ i: Interface; far: Interface; address: string }> = [];
  for (const i of dev.logical) for (const t of i.type === 'virtual' && !i.members.length ? i.addresses : []) {
    const p = parsePrefix(t);
    if (!p || p.version !== 4) continue;
    for (const f of peer.logical) for (const u of f.type === 'virtual' && !f.members.length && (f.vrf || '') === (i.vrf || '') ? f.addresses : []) {
      const q = parsePrefix(u);
      if (q && q.version === 4 && q.prefix === p.prefix && prefixContains(p, q) && addrKey(p) !== addrKey(q)) out.push({ i, far: f, address: formatAddr(q) });
    }
  }
  return out;
}

/** The VLAN interface the pair talks over: its VLAN is on the peer link and on no other port of either (else hosts use it). */
function peerInterfaceOf(model: Model, dev: Device, peer: Device, link: Fact): { iface: Fact; address: Fact } {
  const no = (why: string): { iface: Fact; address: Fact } => ({ iface: { why }, address: { why } });
  if (!('value' in link)) return no('the peer link is not known');
  const own = dev.interfaces.concat(dev.logical).find((x) => x.id === link.value);
  const carried = own ? (portL2(model, dev.id, own.id) || { vlans: [] as number[] }).vlans : [];
  const peers = cablesOf(model, dev.id).filter((x) => x.far === peer.id);
  const onlyBetween = (d: Device, ports: string[], vlan: number): boolean =>
    d.interfaces.concat(d.logical).every((x) => x.id === link.value || ports.indexOf(x.id) >= 0 || x.members.some((m) => ports.indexOf(m) >= 0) || (portL2(model, d.id, x.id) || { vlans: [] as number[] }).vlans.indexOf(vlan) < 0);
  const mine = peers.map((x) => x.port).filter((x): x is string => x !== undefined);
  const theirs = peers.map((x) => x.farPort).filter((x): x is string => x !== undefined);
  const fits = sharedNetworks(dev, peer).filter((x) => {
    const v = interfaceVlans(model, x.i);
    return v.length === 1 && carried.indexOf(v[0]) >= 0 && onlyBetween(dev, mine, v[0]) && onlyBetween(peer, theirs, v[0]);
  });
  const ids = Array.from(new Set(fits.map((x) => x.i.id)));
  if (!ids.length) return no(`no VLAN interface shares a network with ${peer.id} whose VLAN is on the peer link only`);
  if (ids.length > 1) return no(`several VLAN interfaces could be the one between the two (${ids.sort(compareNames).join(', ')})`);
  const addrs = Array.from(new Set(fits.map((x) => x.address)));
  return { iface: { value: ids[0] }, address: addrs.length === 1 ? { value: addrs[0] } : { why: `${peer.id} has several addresses there` } };
}

/** The peer's address as the relation writes it for this device; a value written once for both ends counts only where it is the peer's (null: it isn't, undefined: none is written). */
function writtenPeerAddress(rel: Relation, dev: Device, peer: Device): string | null | undefined {
  const own = rel.attrs.find(([k]) => k === 'peer-address.' + dev.id);
  const v = parsePrefix((own ? own[1] : relParam(rel, 'peer-address', dev.id) || '').trim(), false);
  if (!v) return undefined;
  const holds = peer.interfaces.concat(peer.logical).some((i) => i.addresses.some((t) => {
    const p = parsePrefix(t, false);
    return !!p && addrKey(p) === addrKey(v);
  }));
  return own || holds ? formatAddr(v) : null;
}

/** A device's MLAG; null without an MLAG relation. */
export function mlagOf(model: Model, dev: Device): Mlag | null {
  const rels = mlagRelations(model, dev.id);
  if (!rels.length) return null;
  const rel = rels[0];
  const out: Mlag = { relation: rel.id, peer: { why: '' }, peerLink: { why: '' }, peerInterface: { why: '' }, peerAddress: { why: '' }, aggregates: [] };
  const domain = relParam(rel, 'domain-id', dev.id);
  if (domain !== undefined && !mlagAttrProblem('domain-id', domain)) out.domainId = domain;
  const delay = reloadSeconds(relParam(rel, 'reload-delay', dev.id) || '');
  if (delay !== undefined) out.reloadDelay = delay;
  const others = relationDevices(rel).filter((x) => x !== dev.id);
  const peer = others.length === 1 ? model.index.devices.get(others[0]) : undefined;
  if (rels.length > 1 || !peer) {
    const why = rels.length > 1 ? `${dev.id} is in several MLAG relations (${rels.map((r) => r.id).join(', ')}): a device has one peer` : 'an MLAG pairs two devices, and the relation names more';
    out.peer = out.peerLink = out.peerInterface = out.peerAddress = { why };
    return out;
  }
  out.peer = { value: peer.id };
  out.peerLink = peerLinkOf(model, dev, peer.id, rel);
  const at = peerInterfaceOf(model, dev, peer, out.peerLink);
  out.peerInterface = at.iface;
  const written = writtenPeerAddress(rel, dev, peer);
  if (written) out.peerAddress = { value: written };
  else if (written === null && 'why' in at.address) out.peerAddress = { why: `the relation writes one peer-address for both ends, and it is no address of ${peer.id} in the model: write it per device (peer-address: {${dev.id}: …})` };
  else out.peerAddress = at.address;
  const theirs = aggregatesOf(peer);
  for (const a of aggregatesOf(dev)) {
    const far = farDevices(model, a);
    if (far.length !== 1 || far[0] === peer.id) continue;
    const f = model.index.devices.get(far[0]) as Device;
    // what the other end bundles: its aggregate with this one's cables, when it has one, else its cables
    const farPorts = cablesOf(model, dev.id).filter((x) => x.far === f.id && x.port !== undefined && a.members.indexOf(x.port) >= 0).map((x) => x.farPort);
    const bundle = aggregatesOf(f).find((b) => farPorts.some((p) => p !== undefined && b.members.indexOf(p) >= 0));
    const toPeer = cablesOf(model, f.id).filter((x) => x.far === peer.id && (!bundle || (x.port !== undefined && bundle.members.indexOf(x.port) >= 0)));
    if (!toPeer.length) continue;
    const twin = theirs.find((b) => toPeer.some((x) => x.farPort !== undefined && b.members.indexOf(x.farPort) >= 0));
    out.aggregates.push({ id: a.id, device: f.id, ...(twin && twin.id === a.id ? {} : { why: twin ? `${peer.id}'s aggregate to ${f.id} is ${twin.id}: which id the two share is not stated` : `${peer.id} has no aggregate to ${f.id}` }) });
  }
  return out;
}
