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
  /** target -> the VRFs that export it, by device and name */
  exporters: Map<string, Array<{ device: string; vrf: string }>> | null;
  imports: Map<string, { own: VrfImport[]; others: VrfImport[] }>;
}

const cache = new WeakMap<Model, Facts>();

function facts(model: Model): Facts {
  let f = cache.get(model);
  if (f) return f;
  f = { byVni: new Map(), rows: new Map(), exporters: null, imports: new Map() };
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
const NONE = { own: [], others: [] };

/**
 * The VRFs whose export target this one imports: `own` of the same device, `others` of other devices (a VRF of the same
 * name there too: that is how a VPN's sites find each other). Sorted by device and name; a VRF that is there by several
 * targets is there once, by the first. Nothing is passed on: a VRF gets what the other one has itself.
 */
export function vrfImports(model: Model, device: string, vrf: string): { own: VrfImport[]; others: VrfImport[] } {
  const d = vrf ? model.index.devices.get(device) : undefined;
  if (!d || !d.vrfs) return NONE;
  const f = facts(model);
  const key = device + '\0' + vrf;
  const known = f.imports.get(key);
  if (known) return known;
  if (!f.exporters) {
    f.exporters = new Map();
    for (const x of model.devices)
      for (const v of x.vrfs ? rowsOf(model, x).values() : [])
        for (const t of new Set(v.export || [])) {
          const l = f.exporters.get(t);
          if (l) l.push({ device: x.id, vrf: v.name });
          else f.exporters.set(t, [{ device: x.id, vrf: v.name }]);
        }
  }
  const row = rowsOf(model, d).get(vrf);
  const from = new Map<string, VrfImport>();
  for (const target of Array.from(new Set((row && row.import) || [])).sort(cmp))
    for (const e of f.exporters.get(target) || []) {
      const k = e.device + '\0' + e.vrf;
      if (k !== key && !from.has(k)) from.set(k, { ...e, target });
    }
  const all = Array.from(from.values()).sort((a, b) => cmp(a.device, b.device) || cmp(a.vrf, b.vrf));
  const out = { own: all.filter((x) => x.device === device), others: all.filter((x) => x.device !== device) };
  f.imports.set(key, out);
  return out;
}

/** Does any device write `vrfs`? Without one nothing is joined. */
export const anyVrfRows = (model: Model): boolean => model.devices.some((d) => !!d.vrfs && d.vrfs.length > 0);
