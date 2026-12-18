/**
 * What follows from the signal and power interconnects (`class: signal` /
 * `class: power`, model/interconnect.ts) for one device: what powers it,
 * what it supplies, and its signal inputs and outputs. The one place these
 * facts are derived; the details panel reads them from here.
 *
 *   A power line joins its supply to its loads. A device that passes power
 *   on through an `opaque_transit` group (a PDU, a breakout or junction
 *   box, a UPS) is followed: what powers a drive behind a breakout box is
 *   the supply feeding the box, reached "via" the box. A chain that ends at
 *   a pass-through device with nothing feeding it names that device.
 *   A load fed by two supplies has both (redundancy is allowed).
 *
 *   A signal goes from its outputs (data: send or both) to its inputs
 *   (receive or both; a monitor, a probe, is listed apart), through
 *   transit groups of signal ports in the same way.
 *
 * Bounded by the model, not by its shape (a model is untrusted input): each
 * kind of walk (power towards the supplies, towards the loads, signal
 * towards the outputs, the inputs, the monitors) is a graph built once per
 * model and memoised on its index. Its nodes are the interconnects and the
 * transit groups (ic → group when a far end of the walk enters a group that
 * passes on, group → ic for each port it passes on to), so a group is
 * scanned once, not once per port reaching it. The graph's strongly
 * connected components (a loop of PDUs is one) are found once, and each
 * component's far ends are derived from its successors' (nearest first, at
 * most MAX_ENDS: `more` says the list stops there). A device's panel then
 * reads one list per port; `via` names the pass-through devices on one
 * way there (a shortest one unless it runs through a loop), at most
 * MAX_VIA of them (`viaMore`). The cost is linear in
 * the model times MAX_ENDS, whatever the number of ports or loops
 * (test/equipment.test.mjs counts it on a web at the model limits).
 *
 * Nothing electrical is checked (voltages, currents, impedance). DOM-free.
 */
import { OpaqueIndex, technologyText } from './interconnect';
import { IcAttachment, IcClass, Interconnect } from './types';

/** A far end reached from a device's port: its "device:port", the interconnect it is on, and the pass-through devices crossed on the way (nearest first). */
export interface FarEnd {
  device: string;
  port: string;
  /** the interconnect the far end is attached to (after a transit: not the device's own) */
  ic: string;
  via: string[];
  /** set when the way crosses more than MAX_VIA pass-through devices: `via` names the nearest ones */
  viaMore?: true;
}

/** One of a device's ports on a power or signal interconnect, with what it reaches. */
export interface PortFeed {
  /** the device's own port */
  port: string;
  /** its interconnect and that interconnect's technology ("24 V DC", "TTL trigger") */
  ic: string;
  technology: string;
  /** what it reaches: its supplies or loads, a signal's inputs or outputs */
  ends: FarEnd[];
  /** set when it reaches more than MAX_ENDS far ends: `ends` are the nearest ones */
  more?: true;
}

/** The most far ends listed for one port, and the most pass-through devices named in one `via`. */
export const MAX_ENDS = 32;
export const MAX_VIA = 16;

/** Work done by this module (nodes and edges visited, entries merged), for the bound test: never read by the application. */
export const powerSignalWork = { steps: 0 };

const cmpS = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);
const keyOf = (a: { device: string; port: string }): string => `${a.device}:${a.port}`;

/** A far end in a component's list: where it is, and how it is reached from the component's member `m`. */
interface Entry {
  key: string;
  device: string;
  port: string;
  ic: string;
  /** the member of the component the far end is reached from: its interconnect (a far end on it) or the node leaving the component */
  m: number;
  /** leaving the component: the node entered in the next one, and that one's entry */
  next: { c: number; child: Entry } | null;
  /** steps from `m` to the far end */
  tail: number;
}

/** Per component: its members, its far ends, and (for a loop) the ways inside it. */
interface Comp {
  members: number[];
  entries: Entry[];
  more: boolean;
  /** for a component of several nodes: steps from its first member to each member (by local index) */
  rootDist: Int32Array | null;
  /** for a component of several nodes: towards a member, each member's next node and distance */
  toward: Map<number, { next: Int32Array; dist: Int32Array }>;
}

interface Graph {
  nodeOfIc: Map<string, number>;
  /** a node's interconnect id, or null for a transit group */
  icId: Array<string | null>;
  /** a transit group's device (whose name `via` gives when the way leaves the group) */
  groupDevice: Array<string | null>;
  out: number[][];
  rev: number[][];
  /** the far ends on an interconnect that pass nothing on */
  terminals: IcAttachment[][];
  comp: Int32Array;
  local: Int32Array;
  comps: Comp[];
}

/** The per-model data every walk shares: each port's attachment, each port's transit group. */
interface Shared {
  att: Map<string, { ic: Interconnect; a: IcAttachment }>;
  group: Map<string, number>;
  groups: Array<{ device: string; ports: string[] }>;
  graphs: Map<string, Graph>;
}

const memo = new WeakMap<OpaqueIndex, Shared>();

function sharedOf(index: OpaqueIndex): Shared {
  let s = memo.get(index);
  if (s) return s;
  const att = new Map<string, { ic: Interconnect; a: IcAttachment }>();
  for (const ic of index.interconnects.values()) for (const a of ic.endpoints) {
    powerSignalWork.steps++;
    const k = keyOf(a);
    if (!att.has(k)) att.set(k, { ic, a });
  }
  const group = new Map<string, number>();
  const groups: Shared['groups'] = [];
  for (const d of Array.from(index.devices.values()).sort((x, y) => cmpS(x.id, y.id)))
    for (const g of d.opaqueTransit) {
      const gi = groups.length;
      groups.push({ device: d.id, ports: g.ports.slice().sort(cmpS) });
      for (const p of g.ports) {
        powerSignalWork.steps++;
        const k = `${d.id}:${p}`;
        if (!group.has(k)) group.set(k, gi);
      }
    }
  s = { att, group, groups, graphs: new Map() };
  memo.set(index, s);
  return s;
}

/** The graph of one kind of walk: from a port of class `cls` towards the attachments `far` accepts, on through transit groups from the ports `onward` accepts. */
function graphOf(index: OpaqueIndex, name: string, cls: IcClass, far: (a: IcAttachment) => boolean, onward: (a: IcAttachment) => boolean): Graph {
  const sh = sharedOf(index);
  const known = sh.graphs.get(name);
  if (known) return known;
  const ics = Array.from(index.interconnects.values()).filter((ic) => ic.class === cls).sort((x, y) => cmpS(x.id, y.id));
  const nodeOfIc = new Map<string, number>();
  const icId: Array<string | null> = [];
  const groupDevice: Array<string | null> = [];
  for (const ic of ics) {
    nodeOfIc.set(ic.id, icId.length);
    icId.push(ic.id);
    groupDevice.push(null);
  }
  // each transit group's onward attachments (of this class), found once
  const onwardOf = new Map<number, Array<{ port: string; node: number }>>();
  const groupNode = new Map<number, number>();
  const onwardList = (gi: number): Array<{ port: string; node: number }> => {
    let l = onwardOf.get(gi);
    if (l) return l;
    l = [];
    const g = sh.groups[gi];
    for (const p of g.ports) {
      powerSignalWork.steps++;
      const at = sh.att.get(`${g.device}:${p}`);
      if (at && at.ic.class === cls && onward(at.a)) l.push({ port: p, node: nodeOfIc.get(at.ic.id) as number });
    }
    onwardOf.set(gi, l);
    return l;
  };
  const out: number[][] = ics.map(() => []);
  const terminals: IcAttachment[][] = ics.map(() => []);
  ics.forEach((ic, n) => {
    const into = new Set<number>();
    for (const b of ic.endpoints.slice().sort((x, y) => cmpS(keyOf(x), keyOf(y)))) {
      powerSignalWork.steps++;
      if (!far(b)) continue;
      const gi = sh.group.get(keyOf(b));
      const on = gi === undefined ? [] : onwardList(gi);
      // a far end passes on when its group has another port to pass to
      if (gi === undefined || !on.some((o) => o.port !== b.port)) {
        terminals[n].push(b);
        continue;
      }
      let g = groupNode.get(gi);
      if (g === undefined) {
        g = icId.length;
        groupNode.set(gi, g);
        icId.push(null);
        groupDevice.push(sh.groups[gi].device);
        const succ = Array.from(new Set(on.map((o) => o.node))).sort((x, y) => x - y);
        out.push(succ);
        terminals.push([]);
      }
      if (!into.has(g)) {
        into.add(g);
        out[n].push(g);
      }
    }
  });
  const N = icId.length;
  const rev: number[][] = Array.from({ length: N }, () => []);
  for (let v = 0; v < N; v++) for (const w of out[v]) rev[w].push(v);
  const graph: Graph = { nodeOfIc, icId, groupDevice, out, rev, terminals, comp: new Int32Array(N).fill(-1), local: new Int32Array(N), comps: [] };
  components(graph);
  sh.graphs.set(name, graph);
  return graph;
}

/** Tarjan's strongly connected components (iterative), each derived as it is found: a component's successors are found before it. */
function components(g: Graph): void {
  const N = g.icId.length;
  const idx = new Int32Array(N).fill(-1);
  const low = new Int32Array(N);
  const onStack = new Uint8Array(N);
  const stack: number[] = [];
  let counter = 0;
  for (let s = 0; s < N; s++) {
    if (idx[s] >= 0) continue;
    const call: Array<[number, number]> = [[s, 0]];
    idx[s] = low[s] = counter++;
    stack.push(s);
    onStack[s] = 1;
    while (call.length) {
      const top = call[call.length - 1];
      const v = top[0];
      if (top[1] < g.out[v].length) {
        const w = g.out[v][top[1]++];
        powerSignalWork.steps++;
        if (idx[w] < 0) {
          idx[w] = low[w] = counter++;
          stack.push(w);
          onStack[w] = 1;
          call.push([w, 0]);
        } else if (onStack[w]) low[v] = Math.min(low[v], idx[w]);
        continue;
      }
      call.pop();
      if (call.length) {
        const u = call[call.length - 1][0];
        low[u] = Math.min(low[u], low[v]);
      }
      if (low[v] !== idx[v]) continue;
      const members: number[] = [];
      for (;;) {
        const w = stack.pop() as number;
        onStack[w] = 0;
        members.push(w);
        if (w === v) break;
      }
      members.sort((x, y) => x - y);
      const ci = g.comps.length;
      members.forEach((m, k) => {
        g.comp[m] = ci;
        g.local[m] = k;
      });
      const c: Comp = { members, entries: [], more: false, rootDist: null, toward: new Map() };
      g.comps.push(c);
      if (members.length > 1) c.rootDist = bfs(g, ci, members[0], g.out).dist;
      derive(g, ci);
    }
  }
}

/** Breadth-first inside a component from a member, along `adj` (out: from it; rev: towards it): each member's distance and the node it was reached from. */
function bfs(g: Graph, ci: number, from: number, adj: number[][]): { next: Int32Array; dist: Int32Array } {
  const c = g.comps[ci];
  const dist = new Int32Array(c.members.length).fill(-1);
  const next = new Int32Array(c.members.length).fill(-1);
  dist[g.local[from]] = 0;
  let layer = [from];
  while (layer.length) {
    const nl: number[] = [];
    for (const v of layer)
      for (const w of adj[v]) {
        powerSignalWork.steps++;
        if (g.comp[w] !== ci || dist[g.local[w]] >= 0) continue;
        dist[g.local[w]] = dist[g.local[v]] + 1;
        next[g.local[w]] = v;
        nl.push(w);
      }
    layer = nl;
  }
  return { next, dist };
}

/** Towards a member of a component: each member's next node on a shortest way inside it, and its distance (memoised). */
function toward(g: Graph, ci: number, m: number): { next: Int32Array; dist: Int32Array } {
  const c = g.comps[ci];
  let t = c.toward.get(m);
  if (!t) {
    t = bfs(g, ci, m, g.rev);
    c.toward.set(m, t);
  }
  return t;
}

/** Steps from member `s` to member `m` of a component. */
function inside(g: Graph, ci: number, s: number, m: number): number {
  return s === m ? 0 : toward(g, ci, m).dist[g.local[s]];
}

/** A component's far ends: those on its interconnects, then those of the components it leads to (nearest first, at most MAX_ENDS). */
function derive(g: Graph, ci: number): void {
  const c = g.comps[ci];
  const best = new Map<string, { e: Entry; len: number }>();
  let more = false;
  const take = (e: Entry, len: number): void => {
    powerSignalWork.steps++;
    const had = best.get(e.key);
    if (!had || len < had.len) best.set(e.key, { e, len });
  };
  for (const m of c.members) {
    const base = c.rootDist ? c.rootDist[g.local[m]] : 0;
    const id = g.icId[m];
    if (id !== null) for (const t of g.terminals[m]) take({ key: keyOf(t), device: t.device, port: t.port, ic: id, m, next: null, tail: 0 }, base);
    for (const n of g.out[m]) {
      const cj = g.comp[n];
      if (cj === ci) continue;
      const child = g.comps[cj];
      if (child.more) more = true;
      for (const ce of child.entries) {
        const tail = 1 + (child.rootDist ? inside(g, cj, n, ce.m) : 0) + ce.tail;
        take({ key: ce.key, device: ce.device, port: ce.port, ic: ce.ic, m, next: { c: n, child: ce }, tail }, base + tail);
      }
    }
  }
  const all = Array.from(best.values()).sort((x, y) => x.len - y.len || cmpS(x.e.key, y.e.key));
  if (all.length > MAX_ENDS) more = true;
  c.entries = all.slice(0, MAX_ENDS).map((x) => x.e);
  c.more = more;
}

/** The pass-through devices from node `s` to a far end of its component (nearest first, at most MAX_VIA). */
function viaOf(g: Graph, s: number, e: Entry): { via: string[]; more: boolean } {
  const via: string[] = [];
  const add = (node: number): boolean => {
    const d = g.groupDevice[node];
    if (d !== null) via.push(d);
    return via.length > MAX_VIA;
  };
  let x = s;
  let cur: Entry | null = e;
  while (cur) {
    const ci = g.comp[x];
    if (g.comps[ci].rootDist) {
      const t = toward(g, ci, cur.m);
      while (x !== cur.m) {
        powerSignalWork.steps++;
        if (add(x)) return { via: via.slice(0, MAX_VIA), more: true };
        x = t.next[g.local[x]];
      }
    }
    if (!cur.next) break;
    powerSignalWork.steps++;
    if (add(cur.m)) return { via: via.slice(0, MAX_VIA), more: true };
    x = cur.next.c;
    cur = cur.next.child;
  }
  return { via, more: false };
}

/** A device's attachments on interconnects of a class (sorted by port). */
function ownAttachments(index: OpaqueIndex, device: string, cls: IcClass): Array<{ ic: Interconnect; a: IcAttachment }> {
  const dev = index.devices.get(device);
  if (!dev) return [];
  const sh = sharedOf(index);
  const out: Array<{ ic: Interconnect; a: IcAttachment }> = [];
  for (const p of dev.opaquePorts.slice().sort((x, y) => cmpS(x.id, y.id))) {
    const at = sh.att.get(`${device}:${p.id}`);
    if (at && at.ic.class === cls) out.push(at);
  }
  return out;
}

/** What one of a device's ports reaches in a graph: the far ends of its interconnect's component, the device's own left out. */
function reach(g: Graph, at: { ic: Interconnect; a: IcAttachment }): { ends: FarEnd[]; more: boolean } {
  const n = g.nodeOfIc.get(at.ic.id);
  if (n === undefined) return { ends: [], more: false };
  const c = g.comps[g.comp[n]];
  const ends: FarEnd[] = [];
  for (const e of c.entries) {
    if (e.device === at.a.device) continue;
    const v = viaOf(g, n, e);
    ends.push(v.more ? { device: e.device, port: e.port, ic: e.ic, via: v.via, viaMore: true } : { device: e.device, port: e.port, ic: e.ic, via: v.via });
  }
  ends.sort((x, y) => cmpS(keyOf(x), keyOf(y)));
  return { ends, more: c.more };
}

function feed(at: { ic: Interconnect; a: IcAttachment }, r: { ends: FarEnd[]; more: boolean }): PortFeed {
  const f: PortFeed = { port: at.a.port, ic: at.ic.id, technology: technologyText(at.ic), ends: r.ends };
  if (r.more) f.more = true;
  return f;
}

const isSupply = (a: IcAttachment): boolean => a.role === 'supply';
const isLoad = (a: IcAttachment): boolean => a.role === 'load';
const isOutput = (a: IcAttachment): boolean => a.role !== 'monitor' && a.data !== 'receive';
const isInput = (a: IcAttachment): boolean => a.role !== 'monitor' && a.data !== 'send';
const isMonitor = (a: IcAttachment): boolean => a.role === 'monitor';

const toSupplies = (index: OpaqueIndex): Graph => graphOf(index, 'power>supply', 'power', isSupply, isLoad);
const toLoads = (index: OpaqueIndex): Graph => graphOf(index, 'power>load', 'power', isLoad, isSupply);
const toOutputs = (index: OpaqueIndex): Graph => graphOf(index, 'signal>output', 'signal', isOutput, isInput);
const toInputs = (index: OpaqueIndex): Graph => graphOf(index, 'signal>input', 'signal', isInput, isOutput);
const toMonitors = (index: OpaqueIndex): Graph => graphOf(index, 'signal>monitor', 'signal', isMonitor, isOutput);

/** "Powered by": for each of its load ports, the supplies feeding it (through PDUs and connection boxes). */
export function poweredBy(index: OpaqueIndex, device: string): PortFeed[] {
  const own = ownAttachments(index, device, 'power').filter((at) => isLoad(at.a));
  if (!own.length) return [];
  const g = toSupplies(index);
  return own.map((at) => feed(at, reach(g, at)));
}

/** "Supplies": for each of its supply ports, the loads it feeds (through PDUs and connection boxes). */
export function suppliesOf(index: OpaqueIndex, device: string): PortFeed[] {
  const own = ownAttachments(index, device, 'power').filter((at) => isSupply(at.a));
  if (!own.length) return [];
  const g = toLoads(index);
  return own.map((at) => feed(at, reach(g, at)));
}

/**
 * A device's signals: its inputs (with the outputs that drive each), its outputs (with the inputs each
 * drives, and the monitors watching it apart) and its monitor ports (a probe: with the outputs it sees).
 * A port with data: both is an input and an output.
 */
export function signalsOf(index: OpaqueIndex, device: string): { inputs: PortFeed[]; outputs: Array<PortFeed & { monitors: FarEnd[] }>; monitors: PortFeed[] } {
  const own = ownAttachments(index, device, 'signal');
  if (!own.length) return { inputs: [], outputs: [], monitors: [] };
  const inputs = own.filter((at) => isInput(at.a)).map((at) => feed(at, reach(toOutputs(index), at)));
  const outputs = own.filter((at) => isOutput(at.a)).map((at) => ({ ...feed(at, reach(toInputs(index), at)), monitors: reach(toMonitors(index), at).ends }));
  const monitors = own.filter((at) => isMonitor(at.a)).map((at) => feed(at, reach(toOutputs(index), at)));
  return { inputs, outputs, monitors };
}

/** The devices that power a device, each once (sorted): the supplies of "Powered by". */
export function powerSources(index: OpaqueIndex, device: string): string[] {
  const out = new Set<string>();
  for (const f of poweredBy(index, device)) for (const e of f.ends) out.add(e.device);
  return Array.from(out).sort(cmpS);
}

/** The devices a device powers, each once (sorted): the loads of "Supplies". */
export function powerLoads(index: OpaqueIndex, device: string): string[] {
  const out = new Set<string>();
  for (const f of suppliesOf(index, device)) for (const e of f.ends) out.add(e.device);
  return Array.from(out).sort(cmpS);
}
