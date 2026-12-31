/**
 * Relations between the same two devices form a bundle. Its relations are
 * grouped into strands by the interfaces they are bound to at the two ends
 * (a device-level endpoint is a binding of its own): every strand runs from
 * one port to one port, so a relation is always drawn from the interfaces it
 * references, never from a neighbour's. Within a strand the relations are
 * parallel lanes, and a relation carried over a tunnel of the same strand
 * is nested inside that tunnel's tube. So is a relation carried over a
 * tunnel that other devices end (GRE between two routers, IPsec between the
 * VPN gateways in front of them): its strand leads from its own port to the
 * gateway, through the tunnel's tube, and from the other gateway to its
 * other port (Strand.through). Both the layout (to reserve room for
 * the lanes, ports and labels) and the logical renderer (to draw them) use
 * this one definition.
 */
import { addressAttrLines } from '../model/addresses';
import { networkMembers } from '../model/derive';
import { relationStyle } from '../model/protocols';
import { Model, ProtocolDef, RelEndpoint, Relation, relationDevices } from '../model/types';
import { isForeignTunnel } from '../model/underlay';
import { cmp } from './order';

export const LANE_GAP = 7;
export const TUBE_WALL = 3;
export const TUBE_MIN = 12;
export const LINE_W = 2.4;
/** gap between two strands that leave the same port */
export const STRAND_GAP = 5;

interface Lane {
  rel: Relation;
  def: ProtocolDef;
  width: number;
  children: Lane[];
  /** strands of other devices inside this tunnel, after the children */
  guests: Guest[];
}

/** A strand of two other devices inside a tunnel: its room, its text, and where it was placed. */
interface Guest {
  id: string;
  width: number;
  labels: string[];
  extra: string[];
  offset: number;
}

export interface PlacedLane {
  rel: Relation;
  def: ProtocolDef;
  /** offset of the lane's center from its strand's center line (along the normal of the direction a → b) */
  offset: number;
  width: number;
  depth: number;
  /** label describing the nested stack, e.g. "IPsec · site-to-site › GRE › OSPF · area 1" */
  stack: string;
  /** true for lanes that are not nested in another one; these carry the label */
  root: boolean;
  /**
   * address lines of the stack (address-like attrs), drawn under the label:
   * the lane's own, then those of the relations nested in it, each of those
   * named by its protocol so the owner is clear
   */
  extra: string[];
  /** index of the strand the lane belongs to (Bundle.strands) */
  strand: number;
}

/** The relations of a bundle bound to the same interface (or to the device) at each end. */
export interface Strand {
  /** interface id at device `a` (undefined: the relations are bound to the device itself) */
  ia?: string;
  /** interface id at device `b` */
  ib?: string;
  lanes: PlacedLane[];
  /** total width across its lanes */
  width: number;
  /** the strand runs inside a tube that two other devices end */
  through?: Through;
}

/** The way of a strand through a tunnel that other devices end. */
export interface Through {
  /** the tunnel's relation */
  carrier: string;
  /** the devices that end the tunnel: the one on the side of the strand's `a`, and the one on the side of its `b` */
  ends: [string, string];
  /** the tunnel's strand (index of its bundle, and of the strand there) */
  bundle: number;
  strand: number;
  /** where the strand's center line lies there, from the center line of the tunnel's strand (along the normal of its direction) */
  offset: number;
}

export interface Bundle {
  a: string;
  b: string;
  strands: Strand[];
  /** every lane of every strand, strand by strand */
  lanes: PlacedLane[];
  /** total width across all lanes (all strands side by side) */
  width: number;
}

/** Text of the label of a root lane: the relation and everything nested in it, each with its own label. */
export function laneLabel(p: PlacedLane): string {
  return p.stack;
}

/** Key of a device pair, independent of endpoint order. */
export function pairKey(a: string, b: string): string {
  return cmp(a, b) <= 0 ? a + '\u0000' + b : b + '\u0000' + a;
}

/**
 * The endpoint by which a relation is attached to a device: its first
 * endpoint on that device. Its interface (if any) is the binding.
 */
export function endpointOn(r: Relation, device: string): RelEndpoint | undefined {
  for (const e of r.endpoints) if (e.device === device) return e;
  return undefined;
}

/** The interface a relation is bound to on a device (undefined: device level). */
export function bindingOn(r: Relation, device: string): string | undefined {
  const e = endpointOn(r, device);
  return e ? e.iface : undefined;
}

/** Two-device relations grouped by device pair (pairs and relations in id order). */
export function relationPairs(relations: Relation[]): Map<string, Relation[]> {
  const byPair = new Map<string, Relation[]>();
  for (const r of relations.slice().sort((p, q) => cmp(p.id, q.id))) {
    const ds = relationDevices(r);
    if (ds.length !== 2) continue;
    const key = pairKey(ds[0], ds[1]);
    if (!byPair.has(key)) byPair.set(key, []);
    (byPair.get(key) as Relation[]).push(r);
  }
  return new Map(Array.from(byPair.entries()).sort((p, q) => cmp(p[0], q[0])));
}

/**
 * Lanes of the relations of one strand, with nesting, widths and offsets
 * (from the strand's center line). `elsewhere` names, for a relation
 * carried over a tunnel of the same device pair that is bound to other
 * ports (and so runs in another strand), that tunnel's protocol: its label
 * says what it is carried over, as nesting would have shown. `guestsOf`:
 * the strands of other devices inside a tunnel; their offsets are set here.
 */
function strandLanes(model: Model, rels: Relation[], index: number, elsewhere: Map<string, string>, guestsOf: (rel: string) => Guest[]): { lanes: PlacedLane[]; width: number } {
  const inStrand = new Set(rels.map((r) => r.id));
  const lanes = new Map<string, Lane>();
  for (const r of rels) lanes.set(r.id, { rel: r, def: relationStyle(model, r), width: 0, children: [], guests: guestsOf(r.id) });
  const roots: Lane[] = [];
  for (const r of rels) {
    // nested only in a tube of the same strand: a carrier bound to other ports runs elsewhere
    // (the smallest id if it names several, so the order of the list doesn't matter)
    const carrier = r.over
      .filter((o) => inStrand.has(o) && (lanes.get(o) as Lane).def.style === 'tube')
      .sort(cmp)[0];
    if (carrier && carrier !== r.id) (lanes.get(carrier) as Lane).children.push(lanes.get(r.id) as Lane);
    else roots.push(lanes.get(r.id) as Lane);
  }
  // guard against cycles (validated already, but never loop forever)
  const measure = (ln: Lane, depth: number): number => {
    if (depth > 12) ln.children = [];
    const kids = ln.children.map((c) => measure(c, depth + 1)).concat(ln.guests.map((g) => g.width));
    if (ln.def.style === 'tube') {
      const inner = kids.length ? kids.reduce((s, w) => s + w, 0) + 3 * (kids.length - 1) : 0;
      ln.width = Math.max(TUBE_MIN, inner + 2 * TUBE_WALL + 4);
    } else ln.width = LINE_W + 3;
    return ln.width;
  };
  roots.forEach((r) => measure(r, 0));
  // sort lanes: tunnels (widest) in the middle keeps the strand symmetric
  roots.sort((u, v) => u.width - v.width || cmp(u.rel.id, v.rel.id));
  const ordered: Lane[] = [];
  roots.forEach((ln, i) => (i % 2 ? ordered.unshift(ln) : ordered.push(ln)));
  const total = ordered.reduce((s, l) => s + l.width, 0) + LANE_GAP * Math.max(0, ordered.length - 1);
  const placed: PlacedLane[] = [];
  // every relation of the stack is named with its own label, so none is lost by nesting
  const stackLabel = (ln: Lane): string =>
    ln.def.label +
    (ln.rel.label ? ' · ' + ln.rel.label : '') +
    inside(ln.children.map(stackLabel).concat(...ln.guests.map((g) => g.labels)));
  const inside = (labels: string[]): string => (labels.length === 1 ? ' › ' + labels[0] : labels.length > 1 ? ' › (' + labels.join(', ') + ')' : '');
  const rootLabel = (ln: Lane): string => stackLabel(ln) + (elsewhere.has(ln.rel.id) ? ' (over ' + elsewhere.get(ln.rel.id) + ')' : '');
  const stackExtra = (ln: Lane, nested: boolean): string[] =>
    addressAttrLines(ln.rel.attrs)
      .map((l) => (nested ? ln.def.label + ': ' + l : l))
      .concat(...ln.children.map((c) => stackExtra(c, true)))
      .concat(...ln.guests.map((g) => g.extra));
  const place = (ln: Lane, offset: number, depth: number, root: boolean): void => {
    placed.push({ rel: ln.rel, def: ln.def, offset, width: ln.width, depth, stack: root ? rootLabel(ln) : stackLabel(ln), root, extra: stackExtra(ln, false), strand: index });
    const held = ln.children.length + ln.guests.length;
    if (!held) return;
    const inner = ln.children.reduce((s, c) => s + c.width, 0) + ln.guests.reduce((s, g) => s + g.width, 0) + 3 * (held - 1);
    let cur = offset - inner / 2;
    for (const c of ln.children) {
      place(c, cur + c.width / 2, depth + 1, false);
      cur += c.width + 3;
    }
    for (const g of ln.guests) {
      g.offset = cur + g.width / 2;
      cur += g.width + 3;
    }
  };
  let cur = -total / 2;
  for (const ln of ordered) {
    place(ln, cur + ln.width / 2, 0, true);
    cur += ln.width + LANE_GAP;
  }
  return { lanes: placed, width: total };
}

/** Key of a strand within its bundle: the binding at `a`, then at `b` (device level first). */
function strandKey(ia: string | undefined, ib: string | undefined): string {
  return (ia === undefined ? '' : '\u0001' + ia) + '\u0000' + (ib === undefined ? '' : '\u0001' + ib);
}

/** The tunnel a relation runs in that two other devices end, and which of them is on the side of its first and second device. */
interface Way {
  carrier: Relation;
  ends: [string, string];
}

/** How many entries of a relation's `over` lead from one device to each other one (missing: no way), not counting the tunnel `but`. */
function entriesFrom(model: Model, r: Relation, but: string, from: string): Map<string, number> {
  const at = new Map<string, number>([[from, 0]]);
  let left = r.over.filter((o) => o !== but).map((o) => joinedBy(model, o));
  for (let n = 1; left.length; n++) {
    const met = left.filter((ds) => ds.some((d) => at.has(d)));
    if (!met.length) break;
    left = left.filter((ds) => met.indexOf(ds) < 0);
    // (all of this round first, or the order of the list would count)
    const next = met.reduce((all: string[], ds) => all.concat(ds), []).filter((d) => !at.has(d));
    for (const d of next) at.set(d, n);
  }
  return at;
}

/** The devices an entry of `over` joins: a cable's two, a network's members, a relation's. */
function joinedBy(model: Model, id: string): string[] {
  const l = model.index.links.get(id);
  if (l) return [l.a.device, l.b.device];
  const r = model.index.relations.get(id);
  return r ? relationDevices(r) : networkMembers(model, id).map((x) => x.device);
}

/**
 * So many tunnels of others are drawn around one, no more: each makes the way longer and the tube wider, and a chain of
 * a hundred would take minutes. A real network has two or three.
 */
const DEEPEST = 6;

/**
 * The relations carried over a tunnel that two other devices end, each with
 * that tunnel (the smallest id if it names several). Which gateway is on
 * which side is read from the rest of `over` (the cables and networks that
 * lead to them), never from the drawing. Where that doesn't tell, or tunnels
 * would run inside each other in a ring, it is no way: the relation is drawn
 * between its own devices then, and its label says what it is carried over.
 */
function waysThrough(model: Model, pairs: Map<string, Relation[]>): { ways: Map<string, Way>; unclear: Map<string, Relation> } {
  const ways = new Map<string, Way>();
  const unclear = new Map<string, Relation>();
  const byId = new Map<string, { rel: Relation; key: string }>();
  pairs.forEach((rels, key) => rels.forEach((rel) => byId.set(rel.id, { rel, key })));
  byId.forEach(({ rel, key }) => {
    if (!rel.over.length) return;
    const [a, b] = key.split('\u0000');
    const tubes = rel.over.filter((o) => o !== rel.id && byId.has(o) && relationStyle(model, (byId.get(o) as { rel: Relation }).rel).style === 'tube').sort(cmp);
    // (nested in a tunnel of its own two devices, it goes where that one goes)
    if (tubes.some((o) => (byId.get(o) as { key: string }).key === key)) return;
    for (const o of tubes) {
      const c = byId.get(o) as { rel: Relation; key: string };
      const [p, q] = c.key.split('\u0000');
      if (!isForeignTunnel(rel, c.rel)) continue;
      const fa = entriesFrom(model, rel, o, a);
      const fb = entriesFrom(model, rel, o, b);
      const far = (m: Map<string, number>, d: string): number => (m.has(d) ? (m.get(d) as number) : Infinity);
      const straight = far(fa, p) + far(fb, q);
      const crossed = far(fa, q) + far(fb, p);
      if (straight === crossed) unclear.set(rel.id, c.rel);
      else ways.set(rel.id, { carrier: c.rel, ends: straight < crossed ? [p, q] : [q, p] });
      return;
    }
  });
  // a tunnel inside itself, by way of others: none of them is nested; nor is one inside more than DEEPEST others
  const up = (id: string): string[] => {
    const e = byId.get(id) as { rel: Relation; key: string };
    const w = ways.get(id);
    return (w ? [w.carrier.id] : []).concat(e.rel.over.filter((o) => byId.has(o) && (byId.get(o) as { key: string }).key === e.key));
  };
  const apart: string[] = [];
  ways.forEach((_w, id) => {
    const seen = new Set<string>();
    const queue = up(id);
    let through = 1;
    while (queue.length && through <= DEEPEST) {
      const x = queue.pop() as string;
      if (seen.has(x)) continue;
      seen.add(x);
      if (ways.has(x)) through++;
      queue.push(...up(x));
    }
    if (seen.has(id) || through > DEEPEST) apart.push(id);
  });
  for (const id of apart) {
    unclear.set(id, (ways.get(id) as Way).carrier);
    ways.delete(id);
  }
  return { ways, unclear };
}

/** The bundles of these relations, one per device pair (in the order of relationPairs), each with its strands in the order of their bindings. */
export function buildBundles(model: Model, relations: Relation[]): Bundle[] {
  const pairs = relationPairs(relations);
  const { ways, unclear } = waysThrough(model, pairs);
  interface Group {
    ia?: string;
    ib?: string;
    rels: Relation[];
    way?: Way;
  }
  interface Pair {
    a: string;
    b: string;
    keys: string[];
    groups: Map<string, Group>;
    elsewhere: Map<string, string>;
  }
  const all: Pair[] = Array.from(pairs.entries()).map(([key, rels]) => {
    const [a, b] = key.split('\u0000');
    const byId = new Map(rels.map((r) => [r.id, r] as [string, Relation]));
    const ports = (r: Relation): string => strandKey(bindingOn(r, a), bindingOn(r, b));
    const carrierOf = (r: Relation): Relation | undefined => {
      const o = r.over.filter((x) => byId.has(x) && x !== r.id && relationStyle(model, byId.get(x) as Relation).style === 'tube').sort(cmp)[0];
      return o === undefined ? undefined : byId.get(o);
    };
    // what is nested in a relation at the same ports goes the way of that one
    const wayOf = (r: Relation): Way | undefined => {
      let cur: Relation = r;
      for (let i = 0; i < 12; i++) {
        const c = carrierOf(cur);
        if (!c || ports(c) !== ports(r)) break;
        cur = c;
      }
      return ways.get(cur.id);
    };
    const groups = new Map<string, Group>();
    const strandOf = new Map<string, string>();
    for (const r of rels) {
      const way = wayOf(r);
      const k = ports(r) + (way ? '\u0002' + way.carrier.id : '');
      if (!groups.has(k)) groups.set(k, { ia: bindingOn(r, a), ib: bindingOn(r, b), rels: [], way });
      (groups.get(k) as Group).rels.push(r);
      strandOf.set(r.id, k);
    }
    // a relation carried over a tunnel of this pair that runs in another strand (bound to other ports), or over one it is not drawn in
    const elsewhere = new Map<string, string>();
    for (const r of rels) {
      const carrier = carrierOf(r);
      if (carrier && strandOf.get(carrier.id) !== strandOf.get(r.id)) elsewhere.set(r.id, relationStyle(model, carrier).label);
      else if (!carrier && unclear.has(r.id)) elsewhere.set(r.id, relationStyle(model, unclear.get(r.id) as Relation).label);
    }
    return { a, b, keys: Array.from(groups.keys()).sort(cmp), groups, elsewhere };
  });

  /** the strands inside each tunnel */
  const inside = new Map<string, Array<[number, number]>>();
  all.forEach((p, bi) =>
    p.keys.forEach((k, si) => {
      const w = (p.groups.get(k) as Group).way;
      if (w) inside.set(w.carrier.id, (inside.get(w.carrier.id) || []).concat([[bi, si]]));
    }),
  );
  const built = new Map<string, Strand>();
  const build = (bi: number, si: number): Strand => {
    const id = bi + ':' + si;
    const done = built.get(id);
    if (done) return done;
    const g = all[bi].groups.get(all[bi].keys[si]) as Group;
    const guests: Guest[] = [];
    const guestsOf = (rel: string): Guest[] =>
      (inside.get(rel) || []).map(([gb, gs]) => {
        const s = build(gb, gs);
        const roots = s.lanes.filter((l) => l.root);
        const guest: Guest = {
          id: gb + ':' + gs,
          width: s.width,
          labels: roots.map((l) => l.stack),
          // (its own address lines are named by its protocol here, as any nested relation's)
          extra: roots.reduce((out: string[], l) => out.concat(l.extra.map((x, i) => (i < addressAttrLines(l.rel.attrs).length ? l.def.label + ': ' + x : x))), []),
          offset: 0,
        };
        guests.push(guest);
        return guest;
      });
    const s = strandLanes(model, g.rels, si, all[bi].elsewhere, guestsOf);
    const strand: Strand = { ia: g.ia, ib: g.ib, lanes: s.lanes, width: s.width };
    built.set(id, strand);
    for (const x of guests) {
      const [gb, gs] = x.id.split(':').map(Number);
      const w = all[gb].groups.get(all[gb].keys[gs]) as Group;
      (built.get(x.id) as Strand).through = { carrier: (w.way as Way).carrier.id, ends: (w.way as Way).ends, bundle: bi, strand: si, offset: x.offset };
    }
    return strand;
  };
  return all.map((p, bi) => {
    const strands = p.keys.map((_k, si) => build(bi, si));
    const lanes = strands.reduce((out: PlacedLane[], s) => out.concat(s.lanes), []);
    // (what runs inside another tunnel needs no room between the two devices)
    const own = strands.filter((s, si) => !(p.groups.get(p.keys[si]) as Group).way);
    const width = own.reduce((s, x) => s + x.width, 0) + STRAND_GAP * Math.max(0, own.length - 1);
    return { a: p.a, b: p.b, strands, lanes, width };
  });
}

/** Width of the spoke of a multipoint relation (to its hub). */
export function spokeWidth(model: Model, r: Relation): number {
  return relationStyle(model, r).style === 'tube' ? TUBE_MIN : LINE_W + 3;
}

/** Key of a port binding: "device:iface", or "device:" for the device-level port. */
export function bindingKey(device: string, iface: string | undefined): string {
  return device + ':' + (iface === undefined ? '' : iface);
}

/**
 * The room the ports of each binding need along the side of their device:
 * every strand and every spoke bound to it, side by side, as if all of them
 * left on the same side (the side is only chosen when they are drawn).
 * Keyed by bindingKey().
 */
export function portSpans(model: Model, relations: Relation[] = model.relations): Map<string, number> {
  const parts = new Map<string, number[]>();
  const add = (device: string, iface: string | undefined, w: number): void => {
    const k = bindingKey(device, iface);
    if (!parts.has(k)) parts.set(k, []);
    (parts.get(k) as number[]).push(w);
  };
  for (const bundle of buildBundles(model, relations)) {
    for (const s of bundle.strands) {
      add(bundle.a, s.ia, s.width);
      add(bundle.b, s.ib, s.width);
    }
  }
  for (const r of relations.slice().sort((p, q) => cmp(p.id, q.id))) {
    const ds = relationDevices(r);
    if (ds.length < 3) continue;
    for (const d of ds) add(d, bindingOn(r, d), spokeWidth(model, r));
  }
  const out = new Map<string, number>();
  parts.forEach((ws, k) => out.set(k, ws.reduce((s, w) => s + w, 0) + STRAND_GAP * (ws.length - 1)));
  return out;
}
