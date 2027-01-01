/**
 * What route targets join (RFC 4364 §4.3): the targets each VRF imports and exports, as the device export writes them
 * (`vrfSettings`: written, or following from the VNI), and which VRFs therefore have which others' routes. Within a
 * device the routing tables read it (analysis/routing.ts); across devices it only says what the real network would join
 * (analysis/vpn-routes.ts): NetAtlas carries no routes between devices for a VPN. Pure.
 */
import { asnOf, vniDistinguisher, vniTarget, vtepOf } from './fabric';
import { Device, Model } from './types';
import { VrfSettings, vrfSettings } from './vrfs';

/** A VRF whose routes another one imports, and the target that does it (the first one both lists hold). */
export interface VrfImport {
  device: string;
  vrf: string;
  target: string;
}

interface Facts {
  /** the devices with a VTEP that have a VRF of a VNI: one of each AS (one without an AS number too), which is all a target asks */
  byVni: Map<number, Device[]>;
  rows: Map<Device, Map<string, VrfSettings>>;
  /** who exports each target; who imports what is looked up when asked, never kept: that would be every pair of VRFs */
  exporters: Map<string, Exporters> | null;
  /** the device's exporters of a list of imported targets (importedOn), up to KEPT of them in all */
  here: Map<string, readonly VrfImport[]>;
  kept: number;
}

const KEPT = 100000;

/** The VRFs that export one target. */
interface Exporters {
  /** sorted by device and name */
  all: VrfAt[];
  /** the same by device */
  on: Map<string, VrfAt[]>;
  /** the distinct names, sorted */
  names: string[];
  /** by device: the first names (up to NAMED + 2) that only other devices export it from */
  away: Map<string, string[]>;
}

interface VrfAt {
  device: string;
  vrf: string;
}

const cache = new WeakMap<Model, Facts>();

function facts(model: Model): Facts {
  let f = cache.get(model);
  if (f) return f;
  f = { byVni: new Map(), rows: new Map(), exporters: null, here: new Map(), kept: 0 };
  for (const d of model.devices) {
    if (!d.vrfs || !vtepOf(d)) continue;
    for (const vni of new Set(d.vrfs.map((v) => v.vni))) {
      if (vni === undefined) continue;
      const l = f.byVni.get(vni);
      if (!l) f.byVni.set(vni, [d]);
      else if (!l.some((x) => asnOf(x) === asnOf(d)) && l.length < 2) l.push(d);
    }
  }
  cache.set(model, f);
  return f;
}

/** What a configuration says about the VRFs of a device that writes `vrfs`, with what follows from a VNI: `names` as the export lists them. */
export function vrfFacts(model: Model, dev: Device, names: readonly string[]): VrfSettings[] {
  const { byVni } = facts(model);
  return vrfSettings(dev, names, (vni) => ({ rd: vniDistinguisher(dev, vni), target: vniTarget(dev, vni, byVni.get(vni) || []) }));
}

function rowsOf(model: Model, dev: Device): Map<string, VrfSettings> {
  const { rows } = facts(model);
  let m = rows.get(dev);
  if (!m) rows.set(dev, (m = new Map(vrfFacts(model, dev, (dev.vrfs || []).map((v) => v.name)).map((v) => [v.name, v]))));
  return m;
}

const cmp = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);
const byPlace = (a: VrfAt, b: VrfAt): number => cmp(a.device, b.device) || cmp(a.vrf, b.vrf);

function exportersOf(model: Model): Map<string, Exporters> {
  const f = facts(model);
  if (f.exporters) return f.exporters;
  const out = (f.exporters = new Map<string, Exporters>());
  for (const d of model.devices)
    for (const v of d.vrfs ? rowsOf(model, d).values() : [])
      for (const t of new Set(v.export || [])) {
        let x = out.get(t);
        if (!x) out.set(t, (x = { all: [], on: new Map(), names: [], away: new Map() }));
        x.all.push({ device: d.id, vrf: v.name });
      }
  for (const x of out.values()) {
    x.all.sort(byPlace);
    for (const e of x.all) {
      const l = x.on.get(e.device);
      if (l) l.push(e);
      else x.on.set(e.device, [e]);
    }
    x.names = Array.from(new Set(x.all.map((e) => e.vrf))).sort(cmp);
  }
  return out;
}

/** The targets a VRF of a device imports, sorted; none for the default table. */
function importsOf(model: Model, device: string, vrf: string): string[] {
  const d = vrf ? model.index.devices.get(device) : undefined;
  const row = d && d.vrfs ? rowsOf(model, d).get(vrf) : undefined;
  return Array.from(new Set((row && row.import) || [])).sort(cmp);
}

/** The exporters of some targets, each once by the first target, sorted; `of`: which of a target's. */
function collect(model: Model, targets: string[], of: (x: Exporters) => readonly VrfAt[]): VrfImport[] {
  const exporters = exportersOf(model);
  const lists = targets.flatMap((target) => {
    const x = exporters.get(target);
    return x ? [{ target, l: of(x) }] : [];
  });
  const from = new Map<string, VrfImport>();
  for (const { target, l } of lists)
    for (const e of l) {
      const k = e.device + '\0' + e.vrf;
      if (!from.has(k)) from.set(k, { ...e, target });
    }
  const out = Array.from(from.values());
  return lists.length > 1 ? out.sort(byPlace) : out;
}

/** The VRFs of the device that export what one of them imports, itself among them when it does: one list for all that import the same. */
export function importedOn(model: Model, device: string, vrf: string): readonly VrfImport[] {
  const targets = importsOf(model, device, vrf);
  if (!targets.length) return [];
  const f = facts(model);
  const key = JSON.stringify([device, targets]);
  let l = f.here.get(key);
  if (!l) {
    l = collect(model, targets, (x) => x.on.get(device) || []);
    if ((f.kept += l.length) <= KEPT) f.here.set(key, l);
  }
  return l;
}

/**
 * The VRFs of the same device whose export target this one imports, sorted by name; one that is there by several targets
 * is there once, by the first. Nothing is passed on: a VRF gets what the other one has itself.
 */
export const importedHere = (model: Model, device: string, vrf: string): VrfImport[] => importedOn(model, device, vrf).filter((e) => e.vrf !== vrf);

/** The same on other devices, by device and name (a VRF of the same name there too: that is how a VPN's sites find each other). */
export const importedFromAway = (model: Model, device: string, vrf: string): VrfImport[] => collect(model, importsOf(model, device, vrf), (x) => x.all).filter((e) => e.device !== device);

/** The most names a list of joined VRFs holds. */
const NAMED = 5;
export interface Named {
  names: string[];
  /** there are others */
  more: boolean;
}
const named = (l: string[]): Named => ({ names: l.slice(0, NAMED), more: l.length > NAMED });

/**
 * Which VRFs a VRF is joined to, for a message: the first names of this device (`oneWay`: those of them that don't import
 * from this one), and of other devices only. The cost is bounded by the VRF's own targets, however many VRFs share them.
 */
export function joinedNames(model: Model, device: string, vrf: string): { here: Named; oneWay: string[]; away: Named } {
  const exporters = exportersOf(model);
  const targets = importsOf(model, device, vrf);
  const wanted = new Set(targets);
  const d = model.index.devices.get(device) as Device;
  const rows = rowsOf(model, d);
  const mine = new Set((rows.get(vrf) || { export: [] }).export || []);
  const first = (lists: string[][], skip: (n: string) => boolean): string[] => Array.from(new Set(lists.flat())).filter((n) => !skip(n)).sort(cmp);
  const found = targets.flatMap((t) => exporters.get(t) || []);
  // (the first names of a union are among the first ones of each list; one of them can be this VRF itself)
  const here = named(first(found.map((x) => (x.on.get(device) || []).slice(0, NAMED + 2).map((e) => e.vrf)), (n) => n === vrf));
  const oneWay = here.names.filter((n) => !((rows.get(n) as VrfSettings).import || []).some((t) => mine.has(t)));
  const awayOf = (x: Exporters): string[] => {
    let l = x.away.get(device);
    if (l) return l;
    const own = new Set((x.on.get(device) || []).map((e) => e.vrf));
    l = [];
    for (const n of x.names) {
      if (!own.has(n)) l.push(n);
      if (l.length >= NAMED + 2) break;
    }
    x.away.set(device, l);
    return l;
  };
  const far = first(found.map(awayOf), (n) => n === vrf);
  // (not those that are named above by another target already; if that leaves none of a list that was cut, they are)
  const apart = far.filter((n) => !((rows.get(n) || { export: [] }).export || []).some((t) => wanted.has(t)));
  return { here, oneWay, away: named(apart.length || far.length <= NAMED ? apart : far) };
}

/** Does any device write `vrfs`? Without one nothing is joined. */
export const anyVrfRows = (model: Model): boolean => model.devices.some((d) => !!d.vrfs && d.vrfs.length > 0);
