/**
 * Which data and signals of the non-IP side are lost when things are off: the connections an interconnect of class
 * `data` or `signal` makes between two devices, directly or through devices that pass them on (`opaque_transit`), and
 * which of them a failure ends. Power is not here: a device without it is off (reference.ts `powerlessUnder`).
 *
 *   data     a connection is a way the simulation's illustrative data takes (model/interconnect.ts `opaqueRoute`, the
 *            roles and directions included). It is lost when anything on that way is off: the simulation sends no data
 *            round another way either.
 *   signal   a device gets a signal while one of the outputs that drive it still does (reference.ts `feedsOf`, the rule
 *            of the clocks).
 *
 * Who loses what is said of devices that are up. The connections are worked out once per model, at most CONNECTIONS_MAX
 * of them and with WORK_MAX steps (a model is untrusted input): `more` says that some are left out.
 */
import { attachmentOf, hopRule, initiates, opaqueRoute, receives, technologyText } from '../model/interconnect';
import { hasGnssReceiver } from '../model/gnss';
import { IcAttachment, Interconnect, Model } from '../model/types';
import { ReferenceLoss, feedsOf } from './reference';

/** The most connections looked at in one model, and the most objects walked to find them. */
export const CONNECTIONS_MAX = 2000;
export const WORK_MAX = 400000;

/** What a device receives on one interconnect from one other device. */
interface Connection {
  cls: 'data' | 'signal';
  /** the interconnect it arrives on, and its technology ("RS-485") */
  ic: string;
  technology: string;
  /** the receiving port, its device, and the sending device and port */
  key: string;
  device: string;
  from: string;
  fromKey: string;
  /** what it hangs on: refs of interconnects and devices (data: its way; a signal: everything that may carry it) */
  refs: string[];
}

export interface WireLoss {
  cls: 'data' | 'signal';
  technology: string;
  /** nothing of it arrives any more, or only from some of the devices that sent it */
  state: 'lost' | 'degraded';
  /** the devices that are up and miss it, sorted, each with the devices it no longer hears (sorted) */
  devices: Array<{ device: string; from: string[] }>;
}

export interface WireLosses {
  losses: WireLoss[];
  /** the devices that lost data or a signal although what sent it is still on (sorted): what a weak spot counts */
  cut: string[];
  /** connections left out by the limits: the model has more than are looked at */
  more: boolean;
}

const cmp = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);
const keyOf = (a: IcAttachment): string => `${a.device}:${a.port}`;
const NOTHING: ReferenceLoss = {};

const memo = new WeakMap<Model, { list: Connection[]; more: boolean }>();

/** The way data takes from one port to another, whoever may start it; null: none does. */
function dataWay(model: Model, from: string, to: string): string[] | null {
  const src = attachmentOf(model.index, from);
  const dst = attachmentOf(model.index, to);
  if (!src || !dst) return null;
  const starters = [src.a, ...src.ic.endpoints.filter((e) => e !== src.a && initiates(src.ic, e))].slice(0, 4);
  const refs = (ics: Interconnect[], devs: string[]): string[] => Array.from(new Set([...ics.map((x) => 'interconnect:' + x.id), ...devs.map((d) => 'device:' + d)]));
  if (src.ic === dst.ic) {
    // (on one interconnect the two ends start it, or nobody does: no search)
    if (hopRule(src.ic, src.a, dst.a, src.a) === null || hopRule(src.ic, src.a, dst.a, dst.a) === null) return refs([src.ic], [src.a.device, dst.a.device]);
  }
  for (const s of starters) {
    const way = opaqueRoute(model.index, from, to, keyOf(s));
    if (typeof way !== 'string') return refs(way.map((h) => h.ic), way.reduce((l, h) => l.concat(h.from.device, h.to.device), [s.device]));
  }
  return null;
}

/** A port of a box that only passes on what it gets (feedsOf takes it for no sender either): what it loses is lost by who is behind it. */
function passesOn(model: Model, a: IcAttachment): boolean {
  const d = model.index.devices.get(a.device);
  return !!d && !hasGnssReceiver(d) && d.opaqueTransit.some((g) => g.ports.indexOf(a.port) >= 0);
}

function connectionsOf(model: Model): { list: Connection[]; more: boolean } {
  let c = memo.get(model);
  if (c) return c;
  const list: Connection[] = [];
  let more = false;
  let work = 0;
  scan: for (const ic of model.interconnects.slice().sort((a, b) => cmp(a.id, b.id))) {
    if (ic.class === 'power') continue;
    for (const a of ic.endpoints.slice().sort((x, y) => cmp(keyOf(x), keyOf(y)))) {
      if (!receives(a) || passesOn(model, a)) continue;
      const key = keyOf(a);
      const feeds = feedsOf(model, key, NOTHING);
      work += feeds.refs.length + ic.endpoints.length;
      for (const o of feeds.outputs) {
        if (o.device === a.device) continue;
        const fromKey = `${o.device}:${o.port}`;
        if (ic.class === 'data') work += feeds.refs.length;
        if (list.length >= CONNECTIONS_MAX || work > WORK_MAX) {
          more = true;
          break scan;
        }
        const refs = ic.class === 'data' ? dataWay(model, fromKey, key) : feeds.refs;
        if (refs) list.push({ cls: ic.class, ic: ic.id, technology: technologyText(ic), key, device: a.device, from: o.device, fromKey, refs });
      }
      if (work > WORK_MAX) {
        more = true;
        break scan;
      }
    }
  }
  c = { list, more };
  memo.set(model, c);
  return c;
}

/** The data and signals lost under a failure (what is off: devices, those without power included, and interconnects). */
export function wireLosses(model: Model, loss: ReferenceLoss): WireLosses {
  if (!model.interconnects.length) return { losses: [], cut: [], more: false };
  const all = connectionsOf(model);
  const off = new Set<string>();
  (loss.devices || new Set<string>()).forEach((d) => off.add('device:' + d));
  (loss.interconnects || new Set<string>()).forEach((i) => off.add('interconnect:' + i));
  const by = new Map<string, { cls: 'data' | 'signal'; technology: string; device: string; gone: Set<string>; left: boolean }>();
  const cut = new Set<string>();
  for (const c of all.list) {
    if (off.has('device:' + c.device)) continue;
    const k = `${c.cls}\0${c.technology}\0${c.device}`;
    let g = by.get(k);
    if (!g) by.set(k, (g = { cls: c.cls, technology: c.technology, device: c.device, gone: new Set(), left: false }));
    const hit = c.refs.some((r) => off.has(r));
    if (!hit || (c.cls === 'signal' && feedsOf(model, c.key, loss).outputs.some((o) => `${o.device}:${o.port}` === c.fromKey))) {
      g.left = true;
      continue;
    }
    g.gone.add(c.from);
    if (!off.has('device:' + c.from)) cut.add(c.device);
  }
  const out = new Map<string, WireLoss>();
  by.forEach((g) => {
    if (!g.gone.size) return;
    const state = g.left ? 'degraded' : 'lost';
    const k = `${g.cls}\0${g.technology}\0${state}`;
    if (!out.has(k)) out.set(k, { cls: g.cls, technology: g.technology, state, devices: [] });
    (out.get(k) as WireLoss).devices.push({ device: g.device, from: Array.from(g.gone).sort(cmp) });
  });
  const losses = Array.from(out.values());
  for (const l of losses) l.devices.sort((a, b) => cmp(a.device, b.device));
  losses.sort((a, b) => cmp(b.state, a.state) || b.devices.length - a.devices.length || cmp(a.cls, b.cls) || cmp(a.technology, b.technology));
  return { losses, cut: Array.from(cut).sort(cmp), more: all.more };
}

/** "RS-485 data lost for 2 devices", "Step/Dir signal partly lost for 1 device". */
export function wireLossText(l: WireLoss): string {
  return `${l.technology} ${l.cls}${l.state === 'lost' ? '' : ' partly'} lost for ${l.devices.length} device${l.devices.length === 1 ? '' : 's'}`;
}
