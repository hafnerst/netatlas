/**
 * What to do about a trace that stops: one sentence per stop, with the object
 * and field that set it (as a consistency check's `at`), so that the page can
 * open the field in the Edit form. Named from the same evidence the stop
 * carries; nothing is changed, and a value is proposed only where the model
 * has exactly one. Pure and deterministic.
 */
import { deviceRoutingRole } from '../model/capabilities';
import { IpAddr, parseAddress } from '../model/ip';
import { Model, ifaceKey } from '../model/types';
import { compareAddr, formatAddr, inPrefix } from './ipmath';
import { RoutingCtx, connectedIn } from './routing';
import type { Hop, Path, Trace } from './trace';
import { forwardsOf } from './trace';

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

/** The NAT rows a path would need evaluated (trace.ts Hop.natOpen). */
function natRemedy(device: string, way: Remedy['way']): Remedy {
  return { way, text: `Complete ${device}’s NAT row, or switch its NAT on or off, so that it is known whether it translates this traffic`, at: { ref: 'device:' + device } };
}

function ofPath(model: Model, p: Path, dest: string, way: Remedy['way'], ctx: RoutingCtx): Remedy | null {
  const e = p.end;
  const last: Hop | undefined = p.hops[p.hops.length - 1];
  const r = (text: string, ref: string, field?: string): Remedy => ({ way, text, at: field !== undefined ? { ref, field } : { ref } });
  if (e.kind === 'reached' && e.unsure && e.unsure.ref.indexOf('device:') === 0) return natRemedy(e.unsure.ref.slice(7), way);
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
    case 'down':
      if (/\(initiate: respond\)$/.test(e.detail)) return r(`Let one end of the tunnel start the connection: both are set to wait for the peer`, 'device:' + dev.id);
      return r(`Bring up what this route needs, or add another way to ${dest}`, route || 'device:' + dev.id, route ? undefined : 'routes');
    case 'denied':
      return r(way === 'back' ? `Let ${dev.id} pass the answer: a stateful policy does, a stateless one needs a row for it` : `If this traffic is meant to pass, permit it at ${dev.id}`, 'device:' + dev.id, dev.policy ? 'policy' : undefined);
    case 'runtime-route':
      return r(`Trace in a simulation snapshot: it knows the address and the routes ${dev.id} gets at runtime`, 'device:' + dev.id);
    case 'not-translated':
      if (last.why && last.why.tunnel) return r(`Let the end behind the NAT open the tunnel (its relation's first end does, or for IPsec the one that is not set to wait for the peer), or forward the tunnel's port to it there`, last.relations.length ? 'relation:' + last.relations[last.relations.length - 1] : 'device:' + dev.id);
      return r(`Send the answer back through the device that forwards the port: point ${p.hops[0].device}’s route to ${dest} at it`, 'device:' + p.hops[0].device, 'routes');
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
    const n = open ? natRemedy(open.device, way) : null;
    if (n && !out.some((x) => x.text === n.text)) out.push(n);
  }
  return out;
}
