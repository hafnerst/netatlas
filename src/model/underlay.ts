/**
 * A tunnel that other devices on the way end, named in a relation's `over`: GRE between two routers through the IPsec
 * tunnel of the VPN gateways in front of them. It is part of the way, not a layer the relation's own devices put on.
 */
import { Relation, relationDevices } from './types';

/** Is `carrier` a tunnel (or overlay) that none of the relation's devices ends? (With one in common it is a layer of that device's, as before.) */
export function isForeignTunnel(r: Relation, carrier: Relation): boolean {
  const ends = relationDevices(carrier);
  return (carrier.category === 'tunnel' || carrier.category === 'overlay') && !relationDevices(r).some((d) => ends.indexOf(d) >= 0);
}

/** An `over` list longer than this is not searched (each tunnel in it costs one pass over the list). */
const MAX_SEARCHED = 100;

/**
 * Does a foreign tunnel lie between the relation's devices, by what `over` names: the rest of the list leads from each of
 * them to an end of the tunnel, to more than one of its ends in all, and its cables and networks alone don't join the
 * devices already? `joins` gives the devices an entry of `over` joins; `tunnel` whether the entry is a tunnel.
 */
export function onTheWay(r: Relation, carrier: Relation, joins: (id: string) => string[], tunnel: (id: string) => boolean): boolean {
  if (r.over.length > MAX_SEARCHED) return false;
  const devs = relationDevices(r);
  const groupOf = (ids: string[]): ((d: string) => string) => {
    const up = new Map<string, string>();
    const root = (d: string): string => {
      let x = d;
      while (up.has(x)) x = up.get(x) as string;
      if (x !== d) up.set(d, x);
      return x;
    };
    for (const id of ids) {
      const ds = joins(id);
      for (const d of ds) if (root(d) !== root(ds[0])) up.set(root(d), root(ds[0]));
    }
    return root;
  };
  const rest = r.over.filter((o) => o !== carrier.id);
  const wired = groupOf(rest.filter((o) => !tunnel(o)));
  if (devs.every((d) => wired(d) === wired(devs[0]))) return false;
  const group = groupOf(rest);
  const reached = new Set<string>();
  for (const d of devs) {
    const at = relationDevices(carrier).filter((e) => group(e) === group(d));
    if (!at.length) return false;
    for (const e of at) reached.add(e);
  }
  return reached.size > 1;
}
