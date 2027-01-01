/**
 * Power over Ethernet: a port with `poe_powered: true` takes its device's power from the cable. The supply is what the
 * cable leads to, through patch panels and other passive parts: a device that can supply, at a port that isn't shut. The
 * one definition of it: analysis/reference.ts counts it as one more power line of the device (what breaks, weak spots and
 * the simulation ask there), the panels and the reports list it, the check `poe-no-supply` says why there is none. No
 * watts, classes or standards. Pure.
 */
import { capabilities } from './capabilities';
import { fibreKind, stretches, partsOf } from './cable-parts';
import { Device, Model } from './types';
import type { PortFeed } from './power-signal';

export interface PoeLine {
  /** the powered port */
  device: string;
  port: string;
  /** the supplying port; absent: why not */
  supply?: { device: string; port: string };
  problem?: string;
  /** the cables from the supply's end on, and the passive devices between them, from the powered port */
  links: string[];
  via: string[];
}

/** What a text names a cable without copper pairs: nothing supplies a device over it. */
const noCopper = (medium: string): boolean => fibreKind(medium) !== null || /^(fib|optic|wireless|wi-?fi|dac|twinax)/i.test(medium.trim());

/** What such a cable is, in our words: its medium is free text, which a message does not quote. */
const noCopperKind = (medium: string): string => (/^(wireless|wi-?fi)/i.test(medium.trim()) ? 'wireless' : /^(dac|twinax)/i.test(medium.trim()) ? 'a twinax (DAC) cable' : 'fiber');

/** Can a device of this kind be powered by a cable: it has electronics and ports of its own? */
export function mayBePoePowered(d: Device): boolean {
  const c = capabilities(d);
  return !c.canBeGuest && !c.externalTransit && !(c.passThrough && !c.poweredPassThrough);
}

/** Can a device supply others over its ports: one that passes traffic on (a switch, a router, an access point), or stands in the line (an injector is a repeater or a media converter)? */
function canSupply(d: Device): boolean {
  const c = capabilities(d);
  return !c.canBeGuest && !c.externalTransit && (c.l2Forward || c.l3Forward || c.poweredPassThrough);
}

const MAX_PANELS = 32;

function follow(model: Model, device: string, port: string): PoeLine {
  const out: PoeLine = { device, port, links: [], via: [] };
  const seen = new Set<string>();
  let at = `${device}:${port}`;
  for (;;) {
    const id = model.index.ifaceLink.get(at);
    const l = id === undefined ? undefined : model.index.links.get(id);
    if (!l) return { ...out, problem: out.via.length ? `the way ends at ${at}, which has no cable` : `${at} has no cable` };
    out.links.push(l.id);
    const bad = noCopper(l.medium) ? l.medium : (stretches(partsOf(l), l.medium).find((s) => noCopper(s.medium)) || { medium: '' }).medium;
    if (bad) return { ...out, problem: `the cable ${l.id} is ${noCopperKind(bad)}, which carries no power` };
    if (partsOf(l).some((p) => p.kind === 'converter')) return { ...out, problem: `the cable ${l.id} has a media converter, which passes no power on` };
    const far = `${l.a.device}:${l.a.iface}` === at ? l.b : l.a;
    const d = model.index.devices.get(far.device);
    const key = `${far.device}:${far.iface}`;
    if (!d || far.iface === undefined || seen.has(key)) return { ...out, problem: `the way from ${device}:${port} leads to no device that supplies it` };
    seen.add(key);
    const c = capabilities(d);
    if (!c.passThrough || c.poweredPassThrough) {
      const p = d.interfaces.find((i) => i.id === far.iface);
      if (!canSupply(d)) return { ...out, problem: `${d.id} at the other end supplies no power over Ethernet` };
      if (p && p.poePowered) return { ...out, problem: `${key} at the other end is powered by the cable too` };
      if (p && p.adminState === 'down') return { ...out, problem: `${key} at the other end is administratively down` };
      out.supply = { device: d.id, port: far.iface };
      return out;
    }
    const pair = d.portPairs.find((x) => x.a === far.iface || x.b === far.iface);
    if (!pair || d.kind === 'active') return { ...out, problem: `${d.id} passes no power on from ${key}` };
    if (out.via.length >= MAX_PANELS) return { ...out, problem: `the way leads through more than ${MAX_PANELS} patch panels` };
    out.via.push(d.id);
    at = `${d.id}:${pair.a === far.iface ? pair.b : pair.a}`;
  }
}

export interface PoeLines {
  /** by powered port ("device:port"), in the model's order of devices and ports */
  byLoad: Map<string, PoeLine>;
  /** the lines each device supplies and takes, sorted by port */
  supplies: Map<string, PoeLine[]>;
  loads: Map<string, PoeLine[]>;
}

const cache = new WeakMap<Model, PoeLines>();
const cmp = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);

/** Every port that the model says is powered over Ethernet, with its supply or why there is none. */
export function poeLines(model: Model): PoeLines {
  let r = cache.get(model);
  if (r) return r;
  r = { byLoad: new Map(), supplies: new Map(), loads: new Map() };
  const put = (m: Map<string, PoeLine[]>, k: string, l: PoeLine): void => {
    const x = m.get(k);
    if (x) x.push(l);
    else m.set(k, [l]);
  };
  for (const d of model.devices)
    for (const i of d.interfaces) {
      if (!i.poePowered) continue;
      const l = follow(model, d.id, i.id);
      r.byLoad.set(`${d.id}:${i.id}`, l);
      if (!l.supply) continue;
      put(r.supplies, l.supply.device, l);
      put(r.loads, d.id, l);
    }
  for (const l of r.supplies.values()) l.sort((a, b) => cmp((a.supply as { port: string }).port, (b.supply as { port: string }).port));
  for (const l of r.loads.values()) l.sort((a, b) => cmp(a.port, b.port));
  cache.set(model, r);
  return r;
}

/** A device's lines over Ethernet as the power lists show them, beside its power lines (model/power-signal.ts): what powers it, what it supplies. */
export function poeFeeds(model: Model, device: string): { by: PortFeed[]; supplies: PortFeed[] } {
  const { loads, supplies } = poeLines(model);
  const feed = (l: PoeLine, port: string, far: { device: string; port: string }, via: string[]): PortFeed => ({ port, ic: l.links[0], technology: 'PoE', ends: [{ ...far, ic: l.links[l.links.length - 1], via }] });
  return {
    by: (loads.get(device) || []).map((l) => feed(l, l.port, l.supply as { device: string; port: string }, l.via)),
    supplies: (supplies.get(device) || []).map((l) => feed(l, (l.supply as { port: string }).port, { device: l.device, port: l.port }, l.via.slice().reverse())),
  };
}
