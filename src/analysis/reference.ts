/**
 * Where a clock's time and a consumer's position come from, and what is left of it when something fails: the ONE rule
 * of the static analysis (timing.ts, dependencies.ts, the checks) and of the simulation.
 *
 *   A clock's references (`services.ptp.reference`, `services.ntp.reference`) are tried in their order; the first usable
 *   one is taken. A reference is followed from the clock's port over the interconnect to the output that feeds it, on
 *   to that device's own GNSS receiver, over its RF port and the cable (a split, or a box with `opaque_transit`) to an
 *   antenna. It is usable while
 *     - every device on the way is on, and has power: a device whose power lines (`class: power`) are modelled needs one
 *       that leads to a supply that is on; a device without a modelled power line is taken to have power;
 *     - every interconnect on the way is whole, and its attachments send and receive in the direction needed;
 *     - the antenna's amplifier (`lna: true`) has power: with `powered_by: rf` from the receiver over the RF cable (so
 *       whenever the signal itself has a way), else by a power line of its own, which must then be in the model; an
 *       antenna without an amplifier needs none;
 *     - the receiver and the antenna have a signal, are not jammed and not spoofed. A CRPA antenna with a receiver of
 *       `anti_jam: crpa` is taken to resist jamming, a receiver with `anti_spoof: true` spoofing: stated, never verified
 *       (listed in `stated`).
 *   A receiver without an RF port in the model has its antenna taken as given; so has any other device that feeds a
 *   timing port without a reference of its own.
 *
 *   A clock whose references are all lost is in holdover for its stated `holdover` (PTP class 7, NTP its own stratum),
 *   then degraded (class 52, stratum 16); without a stated `holdover` at once. Only a clock that had a usable
 *   reference can be in holdover. No drift is computed. A clock without `reference` is taken as given, as written.
 *
 *   A device needs a position when it receives navigation data on a port (`signal_role: nav`) or is a client of an NMEA
 *   relation (every endpoint but the last, which is the source). A receiver never is one. There is no holdover for a
 *   position. A consumer that passes its position on is a source for others while it has one.
 *
 *   Clocks and consumers that feed each other are decided together, from the ones that have a source of their own on: a
 *   ring of them without one has none.
 *
 * Pure and deterministic: ports and endpoints are taken in the order of their names. A model is untrusted input: a way is
 * followed over at most MAX_WAY interconnects, ways and receivers are kept per state, and a text names at most
 * MAX_REASONS reasons.
 */
import { attachmentOf, receives, sends } from '../model/interconnect';
import { splitRefusal } from '../model/cable-parts';
import { NMEA_PROTOCOL, ReferenceKind, SIGNAL_ROLES, STRATUM_LOST, classAfterLoss, CLASS_LOCKED, hasGnssReceiver, isGnssAntenna, portsWithRole, referenceLabel, signalRoleLabel } from '../model/gnss';
import { PoeLine, poeLines } from '../model/poe';
import { protocolBase } from '../model/protocols';
import { PTP_DEFAULTS } from '../model/ptp';
import { Device, Interconnect, Model, Relation, SignalRole, relationDevices } from '../model/types';

/** What is lost in one state of the model (nothing named: nothing). A new object for every state: results are kept by its identity. */
export interface ReferenceLoss {
  /** devices that are off */
  devices?: ReadonlySet<string>;
  /** interconnects that are cut */
  interconnects?: ReadonlySet<string>;
  /** attachments taken off their interconnect: "ic|device:port" */
  detached?: ReadonlySet<string>;
  /** ports shut down, opaque and network ones: "device:port" */
  ports?: ReadonlySet<string>;
  /** cables that are cut (link ids): what they supply over Ethernet loses its power */
  links?: ReadonlySet<string>;
  /** receivers or antennas without a satellite signal, jammed, spoofed (device ids) */
  noSignal?: ReadonlySet<string>;
  jammed?: ReadonlySet<string>;
  spoofed?: ReadonlySet<string>;
  /** how long each clock has been without its reference, "ptp:<device>" in ms (the simulation's state; none: the moment after; Infinity: it never had one) */
  lostFor?: ReadonlyMap<string, number>;
}

export type SignalFault = 'no-signal' | 'jammed' | 'spoofed';

const NOTHING: ReferenceLoss = {};
const cmp = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);
const has = (s: ReadonlySet<string> | undefined, x: string): boolean => !!s && s.has(x);
const uniq = (l: string[]): string[] => Array.from(new Set(l)).sort(cmp);

/** The most interconnects one way is followed over, and the most reasons a text gives. */
export const MAX_WAY = 1000;
const MAX_REASONS = 4;
function reasons(why: string[]): string {
  const l = uniq(why);
  return l.length > MAX_REASONS ? `${l.slice(0, MAX_REASONS).join('; ')}; and ${l.length - MAX_REASONS} more` : l.join('; ');
}

/** Results per model and state. */
const memo = new WeakMap<Model, WeakMap<ReferenceLoss, Map<string, unknown>>>();
function kept<T>(model: Model, loss: ReferenceLoss, key: string, make: () => T): T {
  let m = memo.get(model);
  if (!m) memo.set(model, (m = new WeakMap()));
  let c = m.get(loss);
  if (!c) m.set(loss, (c = new Map()));
  if (!c.has(key)) c.set(key, make());
  return c.get(key) as T;
}

// ------------------------------------------------------------------ power

export interface PowerState {
  /** a power line to the device is in the model */
  modelled: boolean;
  /** it has power (no line modelled: taken as given) */
  live: boolean;
  /** why not */
  why: string;
  /** what it hangs on, live or not */
  refs: string[];
}

/** Does a device have power: one of its modelled power lines leads to a supply that is on (through boxes that pass power on)? */
export function powerState(model: Model, dev: string, loss: ReferenceLoss = NOTHING): PowerState {
  return kept(model, loss, 'power|' + dev, () => {
    const refs: string[] = [];
    const seen = new Set<string>();
    let modelled = false;
    let why = '';
    // the interconnects that lead to it, supply by supply, breadth first
    let layer: string[] = [];
    const loads = (d: Device, ports: string[]): string[] => ports.map((p) => `${d.id}:${p}`).filter((k) => {
      const at = attachmentOf(model.index, k);
      return !!at && at.ic.class === 'power' && at.a.role === 'load';
    }).sort(cmp);
    const poe = poeLines(model);
    const all = (d: Device): string[] => loads(d, d.opaquePorts.map((p) => p.id)).concat((poe.loads.get(d.id) || []).map(poeId));
    const me = model.index.devices.get(dev);
    if (me) layer = all(me);
    modelled = layer.length > 0;
    let live = !modelled;
    while (layer.length) {
      const next: string[] = [];
      for (const key of layer) {
        const line = poeOf(model, key);
        if (line) {
          if (seen.has(key)) continue;
          seen.add(key);
          line.links.forEach((l) => refs.push('link:' + l));
          line.via.concat(line.supply.device).forEach((d) => refs.push('device:' + d));
          const cut = poeCut(line, loss) || (has(loss.devices, line.supply.device) ? `${line.supply.device} is off` : null);
          const up = all(model.index.devices.get(line.supply.device) as Device);
          if (cut) why = why || cut;
          else if (up.length) next.push(...up);
          else live = true;
          continue;
        }
        const at = attachmentOf(model.index, key);
        if (!at || seen.has(at.ic.id)) continue;
        seen.add(at.ic.id);
        refs.push('interconnect:' + at.ic.id);
        const cut = cutText(at.ic.id, key, loss);
        if (cut) {
          why = why || cut;
          continue;
        }
        for (const s of at.ic.endpoints.filter((e) => e.role === 'supply').sort((a, b) => cmp(a.device + ':' + a.port, b.device + ':' + b.port))) {
          const sk = `${s.device}:${s.port}`;
          refs.push('device:' + s.device);
          if (has(loss.devices, s.device)) {
            why = why || `${s.device} is off`;
            continue;
          }
          if (has(loss.ports, sk) || has(loss.detached, `${at.ic.id}|${sk}`)) {
            why = why || `${sk} is disconnected`;
            continue;
          }
          // a box that passes power on needs its own feed; one with nothing feeding it is the supply
          const sd = model.index.devices.get(s.device);
          const group = sd ? sd.opaqueTransit.find((g) => g.ports.indexOf(s.port) >= 0) : undefined;
          const up = sd && group ? loads(sd, group.ports.filter((p) => p !== s.port)) : [];
          if (up.length) next.push(...up);
          else live = true;
        }
      }
      layer = next;
    }
    return { modelled, live, why: live ? '' : `${dev} has no power${why ? ` (${why})` : ''}`, refs: uniq(refs) };
  });
}

/** A line over Ethernet among the power lines (model/poe.ts): its id, the line of an id, and why it carries nothing. */
type SuppliedPoe = PoeLine & { supply: { device: string; port: string } };
const poeId = (l: PoeLine): string => `poe ${l.device}:${l.port}`;
function poeOf(model: Model, id: string): SuppliedPoe | null {
  const l = id.indexOf('poe ') === 0 ? poeLines(model).byLoad.get(id.slice(4)) : undefined;
  return l && l.supply ? (l as SuppliedPoe) : null;
}
function poeCut(l: SuppliedPoe, loss: ReferenceLoss): string | null {
  const cable = l.links.find((x) => has(loss.links, x));
  if (cable !== undefined) return `the cable ${cable} is cut`;
  const box = l.via.find((d) => has(loss.devices, d));
  if (box !== undefined) return `${box} is off`;
  const port = `${l.supply.device}:${l.supply.port}`;
  return has(loss.ports, port) ? `${port} is shut down` : null;
}

/** Why a power line carries nothing at one of its ends (null: it does). */
function lineCut(model: Model, ic: string, key: string, loss: ReferenceLoss): string | null {
  const l = poeOf(model, ic);
  return l ? poeCut(l, loss) : cutText(ic, key, loss);
}

/** One end of a power line at a device: the line (an interconnect, or a port powered over Ethernet: poeId), and the ports as attached ("device:port"). */
interface PowerEnd {
  ic: string;
  key: string;
}
/** Supplies of a device that get power together: from the load ends of their transit group, or from any of the device's. */
interface PowerGroup {
  device: string;
  supplies: PowerEnd[];
}
interface PowerNet {
  /** every device's load ends */
  loads: Map<string, PowerEnd[]>;
  /** the groups without a load end: the sources */
  sources: PowerGroup[];
  /** by line, the load ends on it, each with the groups it feeds */
  onLine: Map<string, Array<{ end: PowerEnd; device: string; feeds: PowerGroup[] }>>;
  /** the devices with power lines that have power in the model as it is, sorted (antennas left out) */
  fed: string[];
}

function powerNetOf(model: Model): PowerNet {
  return kept(model, NOTHING, 'power-net', () => {
    const net: PowerNet = { loads: new Map(), sources: [], onLine: new Map(), fed: [] };
    const poe = poeLines(model);
    for (const d of model.devices) {
      const loads = new Map<string, PowerEnd>();
      const supplies: Array<PowerEnd & { port: string }> = [];
      for (const p of d.opaquePorts) {
        const key = `${d.id}:${p.id}`;
        const at = attachmentOf(model.index, key);
        if (!at || at.ic.class !== 'power') continue;
        if (at.a.role === 'load') loads.set(p.id, { ic: at.ic.id, key });
        else if (at.a.role === 'supply') supplies.push({ ic: at.ic.id, key, port: p.id });
      }
      // (over Ethernet: one more load, one more supply; what a device supplies this way hangs on all its own lines)
      for (const l of poe.loads.get(d.id) || []) loads.set(poeId(l), { ic: poeId(l), key: `${d.id}:${l.port}` });
      for (const l of poe.supplies.get(d.id) || []) supplies.push({ ic: poeId(l), key: `${d.id}:${(l as SuppliedPoe).supply.port}`, port: poeId(l) });
      if (loads.size) net.loads.set(d.id, Array.from(loads.values()).sort((a, b) => cmp(a.key, b.key)));
      // the supplies by what feeds them: their transit group's load ends when it has any, else all of the device's
      const groupOf = new Map<string, number>();
      d.opaqueTransit.forEach((g, i) => g.ports.forEach((x) => groupOf.has(x) || groupOf.set(x, i)));
      const fedGroups = new Set(d.opaqueTransit.map((_, i) => i).filter((i) => d.opaqueTransit[i].ports.some((x) => loads.has(x))));
      const groups = new Map<number, PowerGroup>();
      for (const s of supplies) {
        const i = groupOf.get(s.port);
        const k = i !== undefined && fedGroups.has(i) ? i : -1;
        if (!groups.has(k)) groups.set(k, { device: d.id, supplies: [] });
        (groups.get(k) as PowerGroup).supplies.push(s);
      }
      const feeds = new Map<string, PowerGroup[]>();
      groups.forEach((g, k) => {
        if (!loads.size) net.sources.push(g);
        for (const x of k < 0 ? loads.keys() : d.opaqueTransit[k].ports) if (loads.has(x)) feeds.set(x, (feeds.get(x) || []).concat(g));
      });
      loads.forEach((end, x) => {
        if (!net.onLine.has(end.ic)) net.onLine.set(end.ic, []);
        (net.onLine.get(end.ic) as unknown[]).push({ end, device: d.id, feeds: feeds.get(x) || [] });
      });
    }
    if (net.loads.size) {
      const live = liveLines(model, net, NOTHING);
      net.fed = Array.from(net.loads.keys()).filter((d) => !isGnssAntenna(model.index.devices.get(d) as Device) && (net.loads.get(d) as PowerEnd[]).some((l) => live.has(l.ic))).sort(cmp);
    }
    return net;
  });
}

/**
 * The power lines with power, followed from the sources on: a supply without a feed of its own is a source, any other
 * passes on what reaches it. So supplies in a ring never keep each other up. Every group gets power once and every load
 * end is looked at once: the cost grows with the ends, not with a device's loads times its supplies.
 */
function liveLines(model: Model, net: PowerNet, loss: ReferenceLoss): Set<string> {
  const live = new Set<string>();
  const on = new Set<PowerGroup>();
  const power = (g: PowerGroup): void => {
    if (on.has(g) || has(loss.devices, g.device)) return;
    on.add(g);
    for (const s of g.supplies) if (!lineCut(model, s.ic, s.key, loss)) live.add(s.ic);
  };
  net.sources.forEach(power);
  // (a set is walked in the order it is filled, what is added on the way included)
  for (const ic of live) for (const l of net.onLine.get(ic) || []) if (!lineCut(model, ic, l.end.key, loss)) l.feeds.forEach(power);
  return live;
}

/**
 * The devices that go off with their power (by device, why): they have power lines in the model, had power, and none of
 * the lines has any now. One without a power line in the model, or without power before, is not judged; an antenna isn't
 * either (its amplifier's power is the receiver's business: receiverState). What such a device feeds goes with it.
 */
export function powerlessUnder(model: Model, loss: ReferenceLoss): Map<string, string> {
  return kept(model, loss, 'powerless', () => {
    const out = new Map<string, string>();
    const net = powerNetOf(model);
    if (!net.fed.length) return out;
    const live = liveLines(model, net, loss);
    const off: string[] = [];
    for (const d of net.fed) if (!has(loss.devices, d) && !(net.loads.get(d) as PowerEnd[]).some((l) => live.has(l.ic) && !lineCut(model, l.ic, l.key, loss))) off.push(d);
    const gone = new Set([...(loss.devices || []), ...off]);
    for (const d of off) out.set(d, noPower(model, net.loads.get(d) as PowerEnd[], loss, gone));
    return out;
  });
}

/** Why no power comes over a device's lines: "no power (pdu is off)". */
function noPower(model: Model, loads: PowerEnd[], loss: ReferenceLoss, gone: ReadonlySet<string>): string {
  for (const l of loads) {
    const cut = lineCut(model, l.ic, l.key, loss);
    if (cut) return `no power (${cut})`;
    const poe = poeOf(model, l.ic);
    if (poe) {
      if (gone.has(poe.supply.device)) return `no power (${poe.supply.device} is off)`;
      continue;
    }
    const ends = (model.index.interconnects.get(l.ic) as Interconnect).endpoints.filter((e) => e.role === 'supply').sort((a, b) => cmp(a.device + ':' + a.port, b.device + ':' + b.port));
    for (const e of ends) {
      if (gone.has(e.device)) return `no power (${e.device} is off)`;
      const c = cutText(l.ic, `${e.device}:${e.port}`, loss);
      if (c) return `no power (${c})`;
    }
  }
  return 'no power';
}

/** Why nothing passes an interconnect at one of its ports (null: it does). */
function cutText(ic: string, key: string, loss: ReferenceLoss): string | null {
  if (has(loss.interconnects, ic)) return `${ic} is cut`;
  if (has(loss.detached, `${ic}|${key}`)) return `${key} is disconnected from ${ic}`;
  if (has(loss.ports, key)) return `${key} is shut down`;
  return null;
}

// ------------------------------------------------------------------ signals

export interface Feeds {
  /** the outputs that feed the port, in the order they are met */
  outputs: Array<{ device: string; port: string }>;
  /** why others do not feed it */
  broken: string[];
  /** everything the ways touch, whole or not */
  refs: string[];
}

/** The outputs whose signal or data reaches a port: over its interconnect, and on through boxes that pass it on (`opaque_transit`). */
export function feedsOf(model: Model, key: string, loss: ReferenceLoss): Feeds {
  return kept(model, loss, 'feeds|' + key, () => {
    const out: Feeds = { outputs: [], broken: [], refs: [] };
    const refs = new Set<string>();
    const seen = new Set<string>();
    let layer: string[] = [key];
    while (layer.length) {
      const next: string[] = [];
      for (const k of layer) {
        const at = attachmentOf(model.index, k);
        if (!at || at.ic.class === 'power') {
          out.broken.push(`${k} is on no signal or data interconnect`);
          continue;
        }
        // (a cable with a split is entered per port: its legs are not joined)
        const mark = at.ic.split ? `${at.ic.id}|${k}` : at.ic.id;
        if (seen.has(mark)) continue;
        if (seen.size >= MAX_WAY) {
          out.broken.push(`the way to ${key} is not followed over more than ${MAX_WAY} interconnects`);
          continue;
        }
        seen.add(mark);
        refs.add('interconnect:' + at.ic.id);
        const cut = receives(at.a) ? cutText(at.ic.id, k, loss) : `${k} only sends on ${at.ic.id}`;
        if (cut) {
          out.broken.push(cut);
          continue;
        }
        let any = false;
        for (const e of at.ic.endpoints.slice().sort((a, b) => cmp(`${a.device}:${a.port}`, `${b.device}:${b.port}`))) {
          if (e.device === at.a.device || !sends(e) || splitRefusal(at.ic, e, at.a)) continue;
          any = true;
          refs.add('device:' + e.device);
          const d = model.index.devices.get(e.device) as Device;
          // (an antenna's power is its amplifier's: receiverState)
          const pw = isGnssAntenna(d) ? null : powerState(model, e.device, loss);
          if (pw) pw.refs.forEach((r) => refs.add(r));
          const why = has(loss.devices, e.device) ? `${e.device} is off` : cutText(at.ic.id, `${e.device}:${e.port}`, loss) || (pw && !pw.live ? pw.why : null);
          if (why) {
            out.broken.push(why);
            continue;
          }
          const group = d.opaqueTransit.find((g) => g.ports.indexOf(e.port) >= 0);
          if (!group || hasGnssReceiver(d)) {
            out.outputs.push({ device: e.device, port: e.port });
            continue;
          }
          // a box that passes the signal on: from its ports that receive
          const further = group.ports.filter((p) => p !== e.port).map((p) => `${e.device}:${p}`).filter((x) => {
            const on = attachmentOf(model.index, x);
            return !!on && on.ic.class !== 'power' && receives(on.a);
          }).sort(cmp);
          if (further.length) next.push(...further);
          else out.broken.push(`nothing feeds ${e.device}`);
        }
        if (!any) out.broken.push(`nothing on ${at.ic.id} sends to ${k}`);
      }
      layer = next;
    }
    out.refs = Array.from(refs).sort(cmp);
    return out;
  });
}

// ------------------------------------------------------------------ the receiver

export interface ReceiverState {
  device: string;
  /** it has satellites: an antenna reaches it, or its antenna is taken as given */
  locked: boolean;
  /** no antenna of it is in the model: taken as given */
  given: boolean;
  /** the antennas it uses (sorted) */
  antennas: string[];
  /** in words: what it receives, or why it does not */
  text: string;
  /** what took its signal, when it is no broken element */
  fault?: SignalFault;
  /** what is taken as stated and verified by nothing */
  stated: string[];
  /** what it hangs on */
  refs: string[];
}

/** A receiver's own state (a GNSS receiver, or any device with an RF port of its own). `port`: over this RF port only. */
export function receiverState(model: Model, dev: string, loss: ReferenceLoss = NOTHING, port?: string): ReceiverState {
  return kept(model, loss, `receiver|${dev}|${port || ''}`, () => {
    const d = model.index.devices.get(dev) as Device;
    const st: ReceiverState = { device: dev, locked: false, given: false, antennas: [], text: '', stated: [], refs: ['device:' + dev] };
    const lose = (text: string, fault?: SignalFault): ReceiverState => {
      st.text = text;
      if (fault) st.fault = fault;
      st.refs = uniq(st.refs);
      st.stated = uniq(st.stated);
      return st;
    };
    if (has(loss.devices, dev)) return lose(`${dev} is off`);
    const pw = powerState(model, dev, loss);
    st.refs.push(...pw.refs);
    if (!pw.live) return lose(pw.why);
    if (has(loss.noSignal, dev)) return lose(`${dev} receives no satellites`, 'no-signal');
    const secure = d.gnss ? d.gnss.secure : undefined;
    const spoof = (at: string): boolean => {
      if (!has(loss.spoofed, at)) return false;
      if (!secure || !secure.antiSpoof) return true;
      st.stated.push(`${dev} rejects spoofed signals (anti_spoof, as stated)`);
      return false;
    };
    if (spoof(dev)) return lose(`${dev} is spoofed: its time and position are false`, 'spoofed');
    const ports = port !== undefined ? [port] : portsWithRole(d, 'gnss_rf');
    if (!ports.length) {
      if (has(loss.jammed, dev)) return lose(`${dev} is jammed`, 'jammed');
      st.locked = true;
      st.given = true;
      st.stated.push(`the antenna of ${dev} is not in the model: its signal is taken as given`);
      return lose(`${dev} receives satellites (its antenna is not in the model)`);
    }
    const why: string[] = [];
    let fault: SignalFault | undefined;
    for (const p of ports) {
      const f = feedsOf(model, `${dev}:${p}`, loss);
      st.refs.push(...f.refs);
      for (const o of f.outputs) {
        const a = model.index.devices.get(o.device) as Device;
        if (!isGnssAntenna(a)) {
          why.push(`${o.device} is no GNSS antenna`);
          continue;
        }
        const ant = a.antenna;
        if (ant && ant.lna && ant.poweredBy !== 'rf') {
          const ap = powerState(model, a.id, loss);
          st.refs.push(...ap.refs);
          if (!ap.modelled || !ap.live) {
            why.push(ap.modelled ? ap.why : `the amplifier of ${a.id} has no power line in the model`);
            continue;
          }
        }
        if (has(loss.noSignal, a.id)) {
          why.push(`${a.id} receives no satellites`);
          fault = fault || 'no-signal';
          continue;
        }
        if (has(loss.jammed, a.id) || has(loss.jammed, dev)) {
          if (!(ant && ant.type === 'crpa' && secure && secure.antiJam === 'crpa')) {
            why.push(`${has(loss.jammed, a.id) ? a.id : dev} is jammed`);
            fault = fault || 'jammed';
            continue;
          }
          st.stated.push(`${dev} with the CRPA antenna ${a.id} resists jamming (anti_jam, as stated)`);
        }
        if (spoof(a.id)) {
          why.push(`${a.id} is spoofed: the time and position of ${dev} are false`);
          fault = 'spoofed';
          continue;
        }
        st.antennas.push(a.id);
      }
      why.push(...f.broken);
    }
    st.antennas = uniq(st.antennas);
    // (a false signal is not outvoted by a true one: nothing tells the receiver which it is)
    st.locked = st.antennas.length > 0 && fault !== 'spoofed';
    return st.locked ? lose(`${dev} receives satellites over ${st.antennas.join(', ')}`) : lose(`${dev} has no satellite signal: ${reasons(why) || 'no antenna is connected'}`, fault);
  });
}

// ------------------------------------------------------------------ the clock

/** How a reference entry fares. */
export interface ReferenceInput {
  /** its place in the list */
  index: number;
  kind: ReferenceKind;
  /** the clock's own port it comes in at */
  via?: string;
  usable: boolean;
  /** the device it comes from (its own id: a built-in receiver, its PTP clock) */
  source?: string;
  /** the receiver and the antennas behind it, when it leads to one */
  receiver?: string;
  antennas: string[];
  /** in words: what it is, or why it is not usable */
  text: string;
  fault?: SignalFault;
  stated: string[];
  refs: string[];
}

/** given: no reference is stated; free_running: none, as stated; locked: to `using`; holdover, lost: every reference is lost. */
export type ReferenceMode = 'given' | 'free_running' | 'locked' | 'holdover' | 'lost';

export interface ReferenceState {
  device: string;
  service: 'ptp' | 'ntp';
  mode: ReferenceMode;
  /** the inputs in the order of the list (free_running is none) */
  inputs: ReferenceInput[];
  /** the input in use (an index of `inputs`) */
  using?: number;
  /** PTP: the clock class it announces in this state */
  clockClass?: number;
  /** NTP: the stratum it answers with (16: unsynchronized) */
  stratum?: number;
  /** the stated holdover, ms */
  holdover?: number;
  text: string;
  stated: string[];
  refs: string[];
}

export interface ReferenceOptions {
  /** ms since its last usable reference was lost; none: the moment after the loss */
  lostFor?: number;
  /** did it have a usable reference before (a clock that never had one can't hold it over); none: whether it has one with nothing lost */
  wasLocked?: boolean;
  /** does the device's own PTP clock, which takes its time from another, have it (for `kind: ptp`); none: taken as given */
  ptp?: (dev: string) => boolean;
}

const holdText = (ms: number): string => (ms % 86400000 === 0 ? `${ms / 86400000} d` : ms % 3600000 === 0 ? `${ms / 3600000} h` : ms % 60000 === 0 ? `${ms / 60000} min` : `${ms / 1000} s`);

/** Is the device a time source of its own by this service: an ordinary clock that may become the grandmaster or a boundary clock, an NTP server with a stratum? */
function sourceValues(model: Model, dev: string, service: 'ptp' | 'ntp'): { [k: string]: unknown } | null {
  const d = model.index.devices.get(dev);
  const s = d && d.appServices ? d.appServices.get(service) : undefined;
  if (!s) return null;
  if (service === 'ntp') return typeof s.values.stratum === 'number' ? s.values : null;
  return s.values.clock === 'boundary' || (s.values.clock === 'ordinary' && s.values.role === 'source_capable') ? s.values : null;
}

/** A clock's references as written ([] when it states none). */
export function referencesOf(model: Model, dev: string, service: 'ptp' | 'ntp'): Array<{ kind: ReferenceKind; via?: string }> {
  const d = model.index.devices.get(dev);
  const s = d && d.appServices ? d.appServices.get(service) : undefined;
  const l = s ? s.lists.reference : undefined;
  return (l || []).filter((x) => typeof x.kind === 'string').map((x) => (typeof x.via === 'string' ? { kind: x.kind as ReferenceKind, via: x.via } : { kind: x.kind as ReferenceKind }));
}

/**
 * The state of a clock's reference (see the module comment), or null when the device is no time source by this service
 * (it runs none, only receives, or is a transparent clock).
 */
export function referenceState(model: Model, dev: string, service: 'ptp' | 'ntp', loss: ReferenceLoss = NOTHING, opts: ReferenceOptions = {}): ReferenceState | null {
  return stateOf(model, dev, service, loss, opts, () => lockedClocks(model, loss, opts));
}

/** Which clocks that state references have one ("ptp:<device>"), asked only where a clock takes its time from another. */
type Locked = () => ReadonlySet<string>;

/** The clocks that have a reference, decided together (see the module comment). */
function lockedClocks(model: Model, loss: ReferenceLoss, opts: ReferenceOptions): ReadonlySet<string> {
  const clocks = kept(model, NOTHING, 'clocks', () =>
    model.devices
      .flatMap((d) => (['ptp', 'ntp'] as const).filter((s) => !!sourceValues(model, d.id, s)).map((service) => ({ dev: d.id, service, refs: referencesOf(model, d.id, service) })))
      .filter((x) => x.refs.length > 0)
      .sort((a, b) => cmp(a.dev, b.dev) || cmp(a.service, b.service)),
  );
  const decide = (): ReadonlySet<string> => {
    const asked = new Map<string, boolean>();
    const ptp = opts.ptp;
    const once: ReferenceOptions = ptp ? { ptp: (d) => (asked.has(d) ? (asked.get(d) as boolean) : (asked.set(d, ptp(d)), asked.get(d) as boolean)) } : {};
    const out = new Set<string>();
    let open = clocks.filter((x) => !has(loss.devices, x.dev));
    for (let grew = true; grew; ) {
      grew = false;
      const left: typeof open = [];
      for (const x of open) {
        if (x.refs.some((r, i) => r.kind !== 'free_running' && inputOf(model, x.dev, r, i, loss, once, () => out).usable)) {
          out.add(`${x.service}:${x.dev}`);
          grew = true;
        } else left.push(x);
      }
      open = left;
    }
    return out;
  };
  // (the answer of `ptp` belongs to its caller: kept only when no clock asks it)
  return opts.ptp && clocks.some((x) => x.refs.some((r) => r.kind === 'ptp')) ? decide() : kept(model, loss, 'locked', decide);
}

function stateOf(model: Model, dev: string, service: 'ptp' | 'ntp', loss: ReferenceLoss, opts: ReferenceOptions, locks: Locked): ReferenceState | null {
  const v = sourceValues(model, dev, service);
  if (!v) return null;
  const written = typeof v.clock_class === 'number' ? (v.clock_class as number) : undefined;
  const st: ReferenceState = { device: dev, service, mode: 'given', inputs: [], text: '', stated: [], refs: ['device:' + dev] };
  const level = (cls: number, stratum: number): void => {
    if (service === 'ptp') st.clockClass = cls;
    else st.stratum = stratum;
  };
  const levelText = (): string => (service === 'ptp' ? `clock class ${st.clockClass}` : `stratum ${st.stratum}`);
  const own = service === 'ntp' ? (v.stratum as number) : 0;
  const refs = referencesOf(model, dev, service);
  if (!refs.length) {
    level(written !== undefined ? written : PTP_DEFAULTS.clockClass, own);
    st.text = `${dev} states no reference: its ${levelText()} is taken as given`;
    return st;
  }
  refs.forEach((r, index) => {
    if (r.kind !== 'free_running') st.inputs.push(inputOf(model, dev, r, index, loss, opts, locks));
  });
  st.refs = uniq(st.refs.concat(...st.inputs.map((x) => x.refs)));
  st.stated = uniq(([] as string[]).concat(...st.inputs.map((x) => x.stated)));
  const at = st.inputs.findIndex((x) => x.usable);
  // (a class that says "locked" is what it announces while it is: never what a clock that is not may claim)
  const locked = written !== undefined ? written : CLASS_LOCKED;
  const off = has(loss.devices, dev);
  if (at >= 0 && !off) {
    st.mode = 'locked';
    st.using = at;
    level(locked, own);
    st.text = `${dev} has its reference: ${st.inputs[at].text} (${levelText()})`;
    return st;
  }
  if (!st.inputs.length) {
    st.mode = 'free_running';
    level(written !== undefined && written !== 6 && written !== 13 ? written : PTP_DEFAULTS.clockClass, own);
    st.text = `${dev} runs free, as stated (${levelText()})`;
    return st;
  }
  if (typeof v.holdover === 'number') st.holdover = v.holdover as number;
  const before = opts.wasLocked !== undefined ? opts.wasLocked : refs.some((r, i) => r.kind !== 'free_running' && inputOf(model, dev, r, i, NOTHING, opts, () => lockedClocks(model, NOTHING, opts)).usable);
  const since = opts.lostFor !== undefined ? opts.lostFor : loss.lostFor ? loss.lostFor.get(`${service}:${dev}`) : undefined;
  const holds = !off && before && st.holdover !== undefined && (since === undefined || since < st.holdover);
  st.mode = holds ? 'holdover' : 'lost';
  level(classAfterLoss(locked, holds), holds ? own : STRATUM_LOST);
  const after = service === 'ptp' ? `clock class ${classAfterLoss(locked, false)}` : `stratum ${STRATUM_LOST}, unsynchronized`;
  const why = reasons(st.inputs.map((x) => x.text));
  st.text = holds
    ? `${dev} has lost its reference (${why}): it holds its time for ${holdText(st.holdover as number)} as stated (${levelText()}), then ${after}`
    : before
      ? `${dev} has lost its reference (${why}): ${st.holdover === undefined ? 'it states no holdover' : `its holdover of ${holdText(st.holdover)} is over`}, so ${after}`
      : `${dev} has no usable reference (${why}): ${after}`;
  return st;
}

/** One reference of a clock, followed to where it comes from. */
function inputOf(model: Model, dev: string, r: { kind: ReferenceKind; via?: string }, index: number, loss: ReferenceLoss, opts: ReferenceOptions, locks: Locked): ReferenceInput {
  const d = model.index.devices.get(dev) as Device;
  const x: ReferenceInput = { index, kind: r.kind, usable: false, antennas: [], text: '', stated: [], refs: ['device:' + dev] };
  if (r.via !== undefined) x.via = r.via;
  const receiver = (dv: string, port?: string): void => {
    const s = receiverState(model, dv, loss, port);
    x.usable = s.locked;
    x.receiver = dv;
    x.antennas = s.antennas;
    x.text = s.text;
    x.stated.push(...s.stated);
    x.refs.push(...s.refs);
    if (s.fault) x.fault = s.fault;
  };
  const done = (): ReferenceInput => {
    x.refs = uniq(x.refs);
    x.stated = uniq(x.stated);
    return x;
  };
  if (r.kind === 'ptp') {
    x.source = dev;
    const source = !!sourceValues(model, dev, 'ptp');
    if (source && referencesOf(model, dev, 'ptp').length) {
      x.usable = locks().has('ptp:' + dev);
      x.text = x.usable ? 'its own PTP clock, which has its reference' : 'its own PTP clock has no reference';
    } else if (opts.ptp && !source) {
      x.usable = opts.ptp(dev);
      x.text = x.usable ? 'its own PTP clock' : 'its own PTP clock has no source';
    } else {
      x.usable = !!d.appServices && d.appServices.has('ptp');
      x.text = x.usable ? 'its own PTP clock, whose source is taken as given' : 'it runs no PTP';
      if (x.usable) x.stated.push(`the time of ${dev}’s own PTP clock is taken as given`);
    }
    return done();
  }
  if (r.kind === 'gnss' && r.via === undefined) {
    x.source = dev;
    if (hasGnssReceiver(d)) receiver(dev);
    else x.text = `${dev} has no GNSS receiver of its own`;
    return done();
  }
  const port = d.opaquePorts.find((p) => p.id === r.via);
  const refusal = viaRefusal(model, dev, r);
  if (!port || refusal) {
    x.text = refusal || `${dev} has no port ${r.via}`;
    return done();
  }
  if (r.kind === 'gnss') {
    x.source = dev;
    receiver(dev, port.id);
    return done();
  }
  const f = feedsOf(model, `${dev}:${port.id}`, loss);
  x.refs.push(...f.refs);
  const why = f.broken.slice();
  for (const o of f.outputs) {
    const s = model.index.devices.get(o.device) as Device;
    const role = (s.opaquePorts.find((p) => p.id === o.port) || { signalRole: undefined }).signalRole;
    if (role !== undefined && role !== port.signalRole) {
      why.push(`${o.device}:${o.port} gives ${signalRoleLabel(role)}, not ${signalRoleLabel(port.signalRole as string)}`);
      continue;
    }
    x.source = o.device;
    if (hasGnssReceiver(s)) receiver(o.device);
    else {
      // another clock's output: it is as good as that clock's own reference
      const own = (['ptp', 'ntp'] as const).filter((k) => referencesOf(model, o.device, k).length > 0 && !!sourceValues(model, o.device, k));
      x.usable = !own.length || own.some((k) => locks().has(`${k}:${o.device}`));
      x.text = !own.length ? `${o.device}, taken as given` : x.usable ? `${o.device} has its reference` : `${o.device} has no reference itself`;
      if (!own.length) x.stated.push(`the time of ${o.device} is taken as given`);
    }
    if (x.usable) {
      x.text = `${referenceLabel(r.kind)} at ${port.id} from ${o.device}: ${x.text}`;
      delete x.fault;
      return done();
    }
    why.push(x.text);
  }
  x.text = `${referenceLabel(r.kind)} at ${port.id}: ${reasons(why) || 'nothing feeds it'}`;
  return done();
}

/** Why a reference can't come in at the port it names (null: it can, or the port does not exist): its role, its attachment. */
export function viaRefusal(model: Model, dev: string, r: { kind: ReferenceKind; via?: string }): string | null {
  const d = model.index.devices.get(dev);
  const port = d && r.via !== undefined ? d.opaquePorts.find((p) => p.id === r.via) : undefined;
  if (!port) return null;
  const role = SIGNAL_ROLES.find((x) => x.id === port.signalRole);
  if (!role) return `${port.id} has no signal_role: nothing says that it takes ${referenceLabel(r.kind)}`;
  if (role.reference !== r.kind) return `${port.id} carries ${role.label}, not ${referenceLabel(r.kind)}`;
  const at = attachmentOf(model.index, `${dev}:${port.id}`);
  if (at && !receives(at.a)) return `${port.id} is an output on ${at.ic.id}`;
  return null;
}

// ------------------------------------------------------------------ position

/** One way a consumer gets its position. */
export interface PositionInput {
  kind: 'port' | 'relation';
  /** the consumer's own port, or the relation's id */
  id: string;
  /** the device it comes from, as configured (a relation's last endpoint; a port: what feeds it now) */
  source?: string;
  usable: boolean;
  receiver?: string;
  antennas: string[];
  text: string;
  fault?: SignalFault;
  stated: string[];
  refs: string[];
}

export interface PositionState {
  device: string;
  /** it has a position */
  fix: boolean;
  inputs: PositionInput[];
  /** the input in use: the first usable one (ports by id, then relations by id) */
  using?: number;
  text: string;
  stated: string[];
  refs: string[];
}

export interface PositionOptions {
  /** does the position data of a relation arrive from its source at the consumer (path, policy, listener); none: taken to */
  reach?: (relation: Relation, consumer: string, source: string) => boolean;
}

/** The relations that carry position data to a device (it is not their last endpoint), by id. */
function nmeaRelations(model: Model, dev: string): Relation[] {
  return model.relations.filter((r) => {
    if (protocolBase(model.protocols, r.protocol) !== NMEA_PROTOCOL) return false;
    const devs = relationDevices(r);
    return devs.length > 1 && devs.indexOf(dev) >= 0 && devs[devs.length - 1] !== dev;
  }).sort((a, b) => cmp(a.id, b.id));
}

/** The device's ports that receive navigation data, by id. */
function navInputs(model: Model, dev: Device): string[] {
  return portsWithRole(dev, 'nav' as SignalRole).filter((p) => {
    const at = attachmentOf(model.index, `${dev.id}:${p}`);
    return !!at && at.ic.class !== 'power' && receives(at.a);
  });
}

/** Does a device need a position from elsewhere (see the module comment)? */
export function isPositionConsumer(model: Model, dev: string): boolean {
  const d = model.index.devices.get(dev);
  return !!d && !hasGnssReceiver(d) && !isGnssAntenna(d) && (navInputs(model, d).length > 0 || nmeaRelations(model, dev).length > 0);
}

/** Every position consumer of the model, by id. */
export function positionConsumers(model: Model): string[] {
  return kept(model, NOTHING, 'consumers', () => model.devices.map((d) => d.id).filter((d) => isPositionConsumer(model, d)).sort(cmp));
}

/** Where a consumer's position comes from, or null when the device needs none from elsewhere. */
export function positionState(model: Model, dev: string, loss: ReferenceLoss = NOTHING, opts: PositionOptions = {}): PositionState | null {
  return positionOf(model, dev, loss, opts, () => fixedConsumers(model, loss, opts));
}

/** The consumers that have a position ("their own device id"), decided together like the clocks. */
function fixedConsumers(model: Model, loss: ReferenceLoss, opts: PositionOptions): ReadonlySet<string> {
  const decide = (): ReadonlySet<string> => {
    const asked = new Map<string, boolean>();
    const reach = opts.reach;
    const once: PositionOptions = reach
      ? {
          reach: (r, c, s) => {
            const k = `${r.id}|${c}`;
            if (!asked.has(k)) asked.set(k, reach(r, c, s));
            return asked.get(k) as boolean;
          },
        }
      : {};
    const out = new Set<string>();
    let open = positionConsumers(model);
    for (let grew = true; grew; ) {
      grew = false;
      const left: string[] = [];
      for (const d of open) {
        if ((positionOf(model, d, loss, once, () => out) as PositionState).fix) {
          out.add(d);
          grew = true;
        } else left.push(d);
      }
      open = left;
    }
    return out;
  };
  return opts.reach ? decide() : kept(model, loss, 'fixed', decide);
}

function positionOf(model: Model, dev: string, loss: ReferenceLoss, opts: PositionOptions, fixed: () => ReadonlySet<string>): PositionState | null {
  if (!isPositionConsumer(model, dev)) return null;
  const d = model.index.devices.get(dev) as Device;
  const st: PositionState = { device: dev, fix: false, inputs: [], text: '', stated: [], refs: ['device:' + dev] };
  const from = (x: PositionInput, source: string, given: boolean): string => {
    const s = model.index.devices.get(source) as Device;
    x.source = source;
    if (hasGnssReceiver(s)) {
      const rs = receiverState(model, source, loss);
      x.usable = rs.locked;
      x.receiver = source;
      x.antennas = rs.antennas;
      x.stated.push(...rs.stated);
      x.refs.push(...rs.refs);
      if (rs.fault) x.fault = rs.fault;
      return rs.text;
    }
    if (isPositionConsumer(model, source)) {
      x.usable = source !== dev && fixed().has(source);
      return x.usable ? `${source} has its position` : `${source} has no position itself`;
    }
    if (!given) return `${source} has no position in the model`;
    x.usable = true;
    x.stated.push(`the position of ${source} is taken as given`);
    return `${source}, taken as given`;
  };
  const off = has(loss.devices, dev);
  for (const p of navInputs(model, d)) {
    const x: PositionInput = { kind: 'port', id: p, usable: false, antennas: [], text: '', stated: [], refs: [] };
    const f = feedsOf(model, `${dev}:${p}`, loss);
    x.refs.push(...f.refs);
    const why = f.broken.slice();
    for (const o of f.outputs) {
      const s = model.index.devices.get(o.device) as Device;
      const role = (s.opaquePorts.find((q) => q.id === o.port) || { signalRole: undefined }).signalRole;
      const t = role !== undefined && role !== 'nav' ? `${o.device}:${o.port} gives ${signalRoleLabel(role)}, no position` : from(x, o.device, role === 'nav');
      if (x.usable) {
        x.text = `navigation data at ${p} from ${o.device}: ${t}`;
        break;
      }
      why.push(t);
    }
    if (x.usable) delete x.fault;
    else x.text = `navigation data at ${p}: ${reasons(why)}`;
    st.inputs.push(x);
  }
  for (const r of nmeaRelations(model, dev)) {
    const devs = relationDevices(r);
    const source = devs[devs.length - 1];
    const x: PositionInput = { kind: 'relation', id: r.id, source, usable: false, antennas: [], text: '', stated: [], refs: ['relation:' + r.id, 'device:' + source] };
    const pw = powerState(model, source, loss);
    x.refs.push(...pw.refs);
    const t = has(loss.devices, source) ? `${source} is off` : !pw.live ? pw.why : from(x, source, false);
    if (x.usable && opts.reach && !opts.reach(r, dev, source)) {
      x.usable = false;
      x.text = `position data of ${r.id} does not arrive from ${source}`;
    } else x.text = `position data of ${r.id} from ${source}: ${t}`;
    st.inputs.push(x);
  }
  for (const x of st.inputs) {
    x.refs = uniq(x.refs);
    x.stated = uniq(x.stated);
  }
  const at = st.inputs.findIndex((x) => x.usable);
  st.fix = at >= 0 && !off;
  if (st.fix) st.using = at;
  st.refs = uniq(st.refs.concat(...st.inputs.map((x) => x.refs)));
  st.stated = uniq(st.fix ? st.inputs[at].stated : ([] as string[]).concat(...st.inputs.map((x) => x.stated)));
  st.text = off ? `${dev} is off` : st.fix ? st.inputs[at].text : `${dev} has no position: ${reasons(st.inputs.map((x) => x.text))}`;
  return st;
}

// ------------------------------------------------------------------ what everything hangs on

/** The interconnects that a stated clock reference or a position hangs on in the configured model, by id: what is worth failing alone (failure.ts). */
export function referenceInterconnects(model: Model): string[] {
  return kept(model, NOTHING, 'interconnects', () => {
    const out = new Set<string>();
    const take = (refs: string[]): void => refs.forEach((r) => r.indexOf('interconnect:') === 0 && out.add(r.slice('interconnect:'.length)));
    if (!model.interconnects.length) return [];
    for (const d of model.devices) {
      for (const s of ['ptp', 'ntp'] as const) {
        const st = referencesOf(model, d.id, s).length ? referenceState(model, d.id, s) : null;
        if (st) take(st.refs);
      }
    }
    for (const d of positionConsumers(model)) take((positionState(model, d) as PositionState).refs);
    return Array.from(out).sort(cmp);
  });
}
