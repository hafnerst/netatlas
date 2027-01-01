/**
 * What to do about a trace that stops: one sentence per stop, with the object
 * and field that set it (as a consistency check's `at`), so that the page can
 * open the field in the Edit form. Named from the same evidence the stop
 * carries; nothing is changed, and a value is proposed only where the model
 * has exactly one. Pure and deterministic.
 */
import { deviceRoutingRole } from '../model/capabilities';
import { IpAddr, parseAddress } from '../model/ip';
import { Model, ifaceKey, relationDevices } from '../model/types';
import { compareAddr, formatAddr, inPrefix } from './ipmath';
import { relationProfile } from './relation-profile';
import { RoutingCtx, connectedIn } from './routing';
import type { Hop, Path, Trace } from './trace';
import { IKE_PORT, NATT_PORT } from './nat-traversal';
import { forwardsOf } from './trace';
import { ikeOpener, respondField } from './tunnel-opener';
import { tunnelRefusal } from './tunnel-settings';

export interface Remedy {
  /** the way it is on: to the destination, or back to the source */
  way: 'there' | 'back';
  /** "pc1 has no default gateway: set one …" */
  text: string;
  /** the object whose form holds it, and the field there (none: the object alone) */
  at: { ref: string; field?: string };
}

/** The one router address on a device's own networks, when there is exactly one ("r1 has 10.0.0.1 there"). */
function gatewayOn(model: Model, dev: string, version: 4 | 6, ctx: RoutingCtx): { device: string; address: string } | null {
  const nets = connectedIn(model, dev, ctx).filter((c) => c.addr.version === version);
  const found: Array<{ device: string; addr: IpAddr }> = [];
  for (const d of model.devices) {
    if (d.id === dev || deviceRoutingRole(d) !== 'router') continue;
    for (const c of connectedIn(model, d.id, ctx)) if (c.addr.version === version && nets.some((n) => inPrefix(n.net, c.addr)) && !found.some((f) => compareAddr(f.addr, c.addr) === 0)) found.push({ device: d.id, addr: c.addr });
  }
  return found.length === 1 ? { device: found[0].device, address: formatAddr(found[0].addr) } : null;
}

/** What a NAT lacks to be evaluated (`open`: trace.ts Hop.natOpen): a row's values, or whether it is on. */
function natRemedy(device: string, open: string, way: Remedy['way']): Remedy {
  const row = /its NAT row (\S+) can't be evaluated/.exec(open);
  return { way, text: row ? `Complete the row ${row[1]} of ${device}’s NAT rules` : `Turn ${device}’s NAT on or off: the model does not say which`, at: { ref: 'device:' + device, field: 'nat' } };
}

/**
 * A tunnel whose packet a NAT stops (trace.ts 'tunnel-nat'): the end behind the NAT opens it, or, where that end does already
 * and the traffic starts outside (IP-in-IP has no packets of its own that keep a translation), the NAT forwards the tunnel's
 * packets: IPsec's are UDP 500 and 4500, ESP inside (nat-traversal.ts).
 */
function tunnelNat(model: Model, hop: Hop, detail: string): { text: string; ref: string } | null {
  const m = /no translation or port forward of (\S+) leads to (\S+)$/.exec(detail);
  const rel = hop.relations.length ? model.index.relations.get(hop.relations[hop.relations.length - 1]) : undefined;
  if (!m || !rel) return null;
  const [nat, inside] = [m[1], m[2]];
  const other = relationDevices(rel).find((d) => d !== inside);
  const ike = relationProfile(model, rel).behaviour === 'ike';
  const opener = other === undefined ? undefined : ike ? ikeOpener(model, rel, inside, other) : relationDevices(rel)[0];
  const packets = ike ? `UDP ${IKE_PORT} and ${NATT_PORT}` : 'the tunnel’s packets';
  if (opener === inside) return { text: `Start the traffic at ${inside}’s side, or add a port forward for ${packets} to ${inside} at ${nat}`, ref: 'device:' + nat };
  return { text: `Let ${inside} open the tunnel from behind the NAT: name it as the first end of ${rel.id}${ike ? ', and don’t set it to wait for the peer' : ''}. Or add a port forward for ${packets} to ${inside} at ${nat}`, ref: 'relation:' + rel.id };
}

function ofPath(model: Model, p: Path, dest: string, way: Remedy['way'], ctx: RoutingCtx): Remedy | null {
  const e = p.end;
  const last: Hop | undefined = p.hops[p.hops.length - 1];
  const r = (text: string, ref: string, field?: string): Remedy => ({ way, text, at: field !== undefined ? { ref, field } : { ref } });
  if (e.kind === 'reached' && e.unsure && e.unsure.ref.indexOf('device:') === 0) return natRemedy(e.unsure.ref.slice(7), e.unsure.text, way);
  if (e.kind === 'reached' && e.unsure && e.unsure.fix !== undefined) return r(e.unsure.fix, e.unsure.ref);
  if (e.kind === 'reached') return e.unsure ? r(e.unsure.text.indexOf('has no cable') >= 0 ? `${e.unsure.ref.slice(6)} has no cable: connect it` : `${e.unsure.ref.slice(6)} has no address in the model: give it one, or trace in a simulation snapshot, which knows the address it got`, e.unsure.ref, e.unsure.text.indexOf('has no cable') >= 0 ? undefined : 'ip') : null;
  if (e.kind !== 'stopped' || !last) return null;
  const dev = model.index.devices.get(e.device);
  if (!dev) return null;
  const route = last.via.route;
  const a = parseAddress(dest);
  switch (e.reason) {
    case 'no-route': {
      const zero = a && a.version === 6 ? '::/0' : '0.0.0.0/0';
      if (deviceRoutingRole(dev) === 'router') return r(`${dev.id} has no route to ${dest}: add a static route there, or let a routing protocol carry it`, 'device:' + dev.id, 'routes');
      if (dev.routes.some((x) => x.prefix === zero)) return r(`${dev.id}’s default route does not serve ${dest}: check its VRF and next hop`, 'device:' + dev.id, 'routes');
      const gw = gatewayOn(model, dev.id, a ? a.version : 4, ctx);
      return r(`${dev.id} has no default gateway: set one${gw ? ` (${gw.device} has ${gw.address} on its network)` : ''}`, 'device:' + dev.id, 'routes');
    }
    case 'unresolved':
      return r(`${route ? 'Correct the next hop of this route' : `Check ${dev.id}’s next hop`}, or give a device on that network the address`, route || 'device:' + dev.id, route ? 'via' : 'routes');
    case 'no-adjacency':
      if (last.relations.length) return r(`Make the two ends of ${last.relations[last.relations.length - 1]} agree: ${e.detail.replace(/^.*can't form: /, '')}`, 'relation:' + last.relations[last.relations.length - 1]);
      return r(`Connect ${last.device}${last.egress ? ':' + last.egress : ''} to its next hop at Layer 2: check the cables, and that the ports on the way carry its VLAN`, last.egress && model.index.interfaces.has(ifaceKey(last.device, last.egress)) ? `iface:${last.device}:${last.egress}` : 'device:' + e.device);
    case 'blackhole':
      return r(`Remove this blackhole route, or add a more specific route to ${dest}`, route || 'device:' + dev.id, route ? undefined : 'routes');
    case 'loop':
      return r(`The routers send ${dest} back to each other: correct the route of one of them (${p.hops.slice(-3).map((h) => h.device).join(' → ')})`, 'device:' + dev.id, 'routes');
    case 'too-long':
      return r(`Check the routes towards ${dest}: the way is longer than any real one`, 'device:' + dev.id, 'routes');
    case 'not-forwarding': {
      const before = p.hops.length > 1 ? p.hops[p.hops.length - 2] : undefined;
      if ((last.nat === 'dnat' && !last.forward) || /publishes/.test(e.detail)) return r(`Publish the port, or ask for one that ${dev.id} publishes`, 'device:' + dev.id);
      return r(`${dev.id} does not route: use a router as the next hop${before ? ` of ${before.device}` : ''}`, before && before.via.route ? before.via.route : 'device:' + (before ? before.device : dev.id), before && before.via.route ? 'via' : 'routes');
    }
    case 'down': {
      const wait = /the tunnel (\S+) does not come up: (\S+) and (\S+) both wait for the other/.exec(e.detail);
      const rel = wait ? model.index.relations.get(wait[1]) : undefined;
      if (wait && rel) return r(`Let one end of the tunnel start the connection: both are set to wait for the peer`, 'device:' + wait[2], respondField(model, rel, wait[2], wait[3]) || undefined);
      const stray = /the tunnel (\S+) does not come up: (\S+) sends its packets inside (\S+) to (\S+), which is no address of ([^\s(]+)/.exec(e.detail);
      const end = stray ? (model.index.relations.get(stray[1]) || { endpoints: [] }).endpoints.find((x) => x.device === stray[2]) : undefined;
      if (stray && end) return r(`Write an address of ${stray[5]} itself as the tunnel’s destination at ${stray[2]}: ${stray[3]} carries the packets there unchanged`, end.iface !== undefined ? `iface:${end.device}:${end.iface}` : 'device:' + end.device, 'destination');
      const off = /the tunnel (\S+) does not come up: /.exec(e.detail);
      const tun = off ? model.index.relations.get(off[1]) : undefined;
      for (const far of tun ? relationDevices(tun) : []) {
        const no = far === dev.id ? null : tunnelRefusal(model, tun!, dev.id, far);
        if (no && e.detail.indexOf(no.text) >= 0) return r(`Make the two ends of ${tun!.id} agree: ${no.text}`, 'device:' + no.at[0].device, no.at[0].field);
      }
      return r(`Bring up what this route needs, or add another way to ${dest}`, route || 'device:' + dev.id, route ? undefined : 'routes');
    }
    case 'denied':
      return r(way === 'back' ? `Let ${dev.id} pass the answer: a stateful policy does, a stateless one needs a row for it` : `If this traffic is meant to pass, permit it at ${dev.id}`, 'device:' + dev.id, dev.policy ? 'policy' : undefined);
    case 'runtime-route':
      return r(`Trace in a simulation snapshot: it knows the address and the routes ${dev.id} gets at runtime`, 'device:' + dev.id);
    case 'vpn-route':
      return r(`To separate the two, take the route target out of the VRF’s import. To show the way in the model, give ${dev.id} a static route to ${dest}`, 'device:' + dev.id, 'vrfs');
    case 'not-translated':
      return r(`Send the answer back through the device that forwards the port: point ${p.hops[0].device}’s route to ${dest} at it`, 'device:' + p.hops[0].device, 'routes');
    case 'tunnel-nat': {
      const t = tunnelNat(model, last, e.detail);
      return t ? r(t.text, t.ref, t.ref.indexOf('device:') === 0 ? 'nat' : undefined) : null;
    }
    case 'other-device':
      return r(`Give ${dest} to one device only, or keep the two in separate VRFs on every router on the way`, 'device:' + dev.id);
  }
  return null;
}

/** What to do about each stop of a trace (each once, in the order of the paths). */
export function remediesOf(model: Model, t: Trace, way: Remedy['way'], ctx: RoutingCtx = {}): Remedy[] {
  const out: Remedy[] = [];
  for (const p of t.paths) {
    const fwd = forwardsOf(p).slice(-1)[0];
    const r = ofPath(model, p, fwd ? fwd.to : t.dest ? t.dest.address : t.request.to, way, ctx);
    if (r && !out.some((x) => x.text === r.text && x.at.ref === r.at.ref)) out.push(r);
    // (a path that stops may do so because a NAT row on the way could not be evaluated)
    const open = p.end.kind === 'reached' ? undefined : p.hops.find((h) => h.natOpen);
    const n = open ? natRemedy(open.device, open.natOpen || '', way) : null;
    if (n && !out.some((x) => x.text === n.text)) out.push(n);
  }
  return out;
}
