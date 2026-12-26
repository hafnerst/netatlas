/**
 * A device's VRFs (`devices[].vrfs`, docs/FORMAT.md): the route distinguisher and the route targets of each. A VRF exists
 * by its name on an interface or a route; a row only adds what a configuration says about it. Configuration only: the
 * analysis and the simulation keep VRFs apart whatever they import (LIMITATIONS.md). Pure.
 */
import { parseAddress } from './ip';
import { Device, deviceInterfaces } from './types';

export interface VrfConfig {
  name: string;
  /** the VXLAN network identifier it is routed with (its Layer 3 VNI) */
  vni?: number;
  /** route distinguisher, as written */
  rd?: string;
  /** route targets, as written; undefined: not written (an empty list is a statement: none) */
  import?: string[];
  export?: string[];
  line: number;
}

export const VRF_LIMITS = { vrfs: 256, targets: 32 } as const;

/** Is it a route distinguisher or target: `<asn>:<n>` or `<IPv4>:<n>` (RFC 4364: a 4-byte ASN or an address leaves 16 bits for n)? */
export function isRouteTarget(t: string): boolean {
  if (t.length > 21) return false;
  const k = t.lastIndexOf(':');
  const left = t.slice(0, Math.max(0, k));
  const n = t.slice(k + 1);
  if (!/^(0|[1-9][0-9]{0,9})$/.test(n)) return false;
  if (/^(0|[1-9][0-9]{0,9})$/.test(left)) return Number(left) <= 65535 ? Number(n) <= 4294967295 : Number(left) <= 4294967295 && Number(n) <= 65535;
  const a = parseAddress(left);
  return !!a && a.version === 4 && Number(n) <= 65535;
}

/** The VRFs of a device by name, sorted: those of its interfaces, its routes and its rows. The export's `vrfs`. */
export function deviceVrfs(dev: Device, ports = deviceInterfaces(dev)): string[] {
  const out = new Set<string>();
  for (const i of ports) if (i.vrf) out.add(i.vrf);
  for (const r of dev.routes) if (r.vrf) out.add(r.vrf);
  for (const v of dev.vrfs || []) out.add(v.name);
  return Array.from(out).sort();
}

export interface VrfSettings {
  name: string;
  vni?: number;
  rd?: string;
  import?: string[];
  export?: string[];
  /** what a configuration needs and nothing states: never made up */
  notStated: string[];
}

/**
 * What a configuration says about each VRF of a device that writes `vrfs`: the written values, and by rule the missing
 * route distinguisher, `<router id>:<n>`, n the VRF's place in `names` from 1 (it only has to be unique, and the router
 * ID is the device's own). A route target is never made from the place: two devices whose lists differ would give two
 * tenants one target, and join them. Not written, it is said to be missing. With a VNI both follow from it (`fromVni`:
 * model/fabric.ts), which is the same on every device. A value that another VRF of the device has is never worked out.
 */
export function vrfSettings(dev: Device, names: readonly string[], fromVni: (vni: number) => { rd?: string; target?: string } = () => ({})): VrfSettings[] {
  if (!dev.vrfs || !dev.vrfs.length) return [];
  const rows = new Map(dev.vrfs.map((v) => [v.name, v]));
  const rid = dev.routerId && dev.routerId.address;
  const taken = new Set(dev.vrfs.map((v) => v.rd).filter((x) => x !== undefined));
  return names.filter((n) => rows.has(n)).map((name) => {
    const row = rows.get(name) as VrfConfig;
    const out: VrfSettings = { name, notStated: [] };
    if (row.vni !== undefined) out.vni = row.vni;
    const by = row.vni !== undefined ? fromVni(row.vni) : {};
    const rd = row.vni !== undefined ? by.rd : rid ? `${rid}:${names.indexOf(name) + 1}` : undefined;
    if (row.rd !== undefined) out.rd = row.rd;
    else if (rd !== undefined && !taken.has(rd)) {
      out.rd = rd;
      taken.add(rd);
    } else out.notStated.push('rd');
    for (const k of ['import', 'export'] as const) {
      const v = row[k];
      if (v !== undefined) out[k] = v.slice();
      else if (by.target !== undefined) out[k] = [by.target];
      else out.notStated.push(k);
    }
    return out;
  });
}

