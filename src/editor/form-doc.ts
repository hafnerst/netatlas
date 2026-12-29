/**
 * A device's Edit form on the model's YAML (EDIT-UX2): the facts model/form-parts.ts decides from, and the values its file
 * has that the device can't use, each with its size and its Remove (one undo step). The UI calls these through
 * ModelDoc's methods. They read the document as written, so they work while the model has errors.
 */
import type { ModelDoc } from './document';
import { DeviceLike } from '../model/capabilities';
import { catalogSetting, portHoldsSettings, settingsClass } from '../model/settings-catalog';
import { DeviceForm, FormFacts, deviceForm } from '../model/form-parts';
import { YNode } from '../yaml/parse';
import { removalText } from './switch-doc';

type Path = Array<string | number>;

/** A leftover as the form lists it: its label, how much there is of it ('' when its label says it all), where it is written. */
export interface LeftoverEntry {
  id: string;
  label: string;
  size: string;
  /** the messages about it are at these paths */
  paths: Path[];
}

const mapKeys = (n: YNode | undefined): string[] => (n && n.kind === 'map' ? Array.from(n.entries.keys()) : []);

/** The facts of a device as written; `like` when it is asked for what the device would be (a type change). */
export function formFacts(doc: ModelDoc, devIndex: number, like?: DeviceLike): FormFacts {
  const dp: Path = ['devices', devIndex];
  const d = doc.get(dp);
  const keys = new Set<string>();
  if (d && d.kind === 'map') d.entries.forEach((e, k) => {
    if (!(e.value.kind === 'scalar' && e.value.value === null)) keys.add(k);
  });
  let networkPorts = 0;
  let opaquePorts = 0;
  let logical = 0;
  let addressed = false;
  for (const e of doc.interfaceEntries(devIndex)) {
    if (e.kind === 'logical') logical++;
    else if (doc.text(e.path.concat('stack')) === 'opaque') opaquePorts++;
    else networkPorts++;
    const ip = doc.get(e.path.concat('ip'));
    if ((ip && !(ip.kind === 'seq' && !ip.items.length) && !(ip.kind === 'scalar' && ip.value === null)) || ['dhcp', 'pppoe'].indexOf(doc.text(e.path.concat('ipv4')) || '') >= 0 || doc.get(e.path.concat('ipv6'))) addressed = true;
  }
  const wp = dp.concat('services', 'wireless');
  const at = like || doc.deviceLike(devIndex);
  return {
    like: at,
    keys,
    services: mapKeys(doc.get(dp.concat('services'))),
    protocols: mapKeys(doc.get(dp.concat('protocols'))),
    networkPorts,
    opaquePorts,
    logical,
    addressed,
    portSettings: refusedPortSettings(doc, devIndex, at).length > 0,
    unfitSettings: unfitSettings(doc, devIndex, at).length > 0,
    wirelessController: !!doc.get(wp.concat('controller')),
    wirelessForwarding: networksWith(doc, wp, 'forwarding').length > 0,
  };
}

/** The management interfaces of a device as written. */
function managementOf(doc: ModelDoc, devIndex: number): string[] {
  const n = doc.get(['devices', devIndex, 'management']);
  return n && n.kind === 'seq' ? n.items.map((x) => (x.kind === 'scalar' && x.value !== null ? String(x.value) : '')) : [];
}

/** The `profiles` and `settings` of the ports that may hold none on this device: every port, or an IDS/IPS's data ports. */
function refusedPortSettings(doc: ModelDoc, devIndex: number, like: DeviceLike): Path[] {
  const dev = { ...like, management: managementOf(doc, devIndex) };
  const out: Path[] = [];
  for (const e of doc.interfaceEntries(devIndex)) if (!portHoldsSettings(dev, e.id || '')) for (const k of ['profiles', 'settings']) if (doc.get(e.path.concat(k))) out.push(e.path.concat(k));
  return out;
}

/**
 * The settings written on a device or its ports that don't apply to its class (a firewall's proxy ARP on an IDS/IPS):
 * validation refuses each, and the card has no field for it. A profile's are no part of it: they are left out there.
 */
function unfitSettings(doc: ModelDoc, devIndex: number, like: DeviceLike): Path[] {
  const cls = settingsClass(like);
  if (!cls) return [];
  // (as written: a custom setting without "applies" is every class's)
  const custom = (name: string): boolean => {
    const list = doc.get(['custom_settings']);
    const k = list && list.kind === 'seq' ? list.items.findIndex((_x, i) => doc.text(['custom_settings', i, 'id']) === name) : -1;
    const a = k < 0 ? undefined : doc.get(['custom_settings', k, 'applies']);
    return !a || a.kind !== 'seq' || !a.items.length || a.items.some((x) => x.kind === 'scalar' && String(x.value) === cls);
  };
  const out: Path[] = [];
  const at = (sp: Path): void => {
    for (const cat of mapKeys(doc.get(sp))) for (const name of mapKeys(doc.get(sp.concat(cat)))) {
      const def = catalogSetting(`${cat}.${name}`);
      if (def ? !def.home && def.applies.indexOf(cls) < 0 : cat === 'custom' && !custom(name)) out.push(sp.concat(cat, name));
    }
  };
  at(['devices', devIndex, 'settings']);
  const dev = { ...like, management: managementOf(doc, devIndex) };
  for (const e of doc.interfaceEntries(devIndex)) if (portHoldsSettings(dev, e.id || '')) at(e.path.concat('settings'));
  return out;
}

/** The paths of a key on the Wi-Fi networks that have it. */
function networksWith(doc: ModelDoc, wp: Path, key: string): Path[] {
  const n = doc.get(wp.concat('networks'));
  return n && n.kind === 'seq' ? n.items.map((_x, k) => wp.concat('networks', k, key)).filter((p) => !!doc.get(p)) : [];
}

/** The device's form (model/form-parts.ts) from the document as it is now. */
export function formOf(doc: ModelDoc, devIndex: number): DeviceForm {
  return deviceForm(formFacts(doc, devIndex));
}

/** What the file has that the device (or, with `like`, the device it would become) can't use, in words. */
export function leftoverEntries(doc: ModelDoc, devIndex: number, like?: DeviceLike): LeftoverEntry[] {
  const dp: Path = ['devices', devIndex];
  return deviceForm(formFacts(doc, devIndex, like)).leftovers.map((x) => {
    const paths = pathsOf(doc, devIndex, x.id, like || doc.deviceLike(devIndex));
    const n = doc.get(paths[0] || dp);
    if (x.id.indexOf('protocols.') === 0) {
      const id = x.id.slice('protocols.'.length);
      return { id: x.id, label: `Routing protocol ${(doc.servicesRegistry().get(id) || { label: id }).label}`, size: '', paths };
    }
    if (x.id === 'settings.unfit') return { id: x.id, label: x.label, size: `${paths.length} setting${paths.length === 1 ? '' : 's'}`, paths };
    if (x.id === 'ports.settings') {
      const ports = new Set(paths.map((p) => p.slice(0, 4).join('/'))).size;
      return { id: x.id, label: x.label, size: `${ports} port${ports === 1 ? '' : 's'}`, paths };
    }
    return { id: x.id, label: x.label, size: n ? sizeText(x.id, n) : '', paths };
  });
}

/** One leftover as a line for a confirmation: "Communication matrix (12 communication matrix rows)" reads twice, so its size alone where it names the thing. */
export function leftoverText(x: LeftoverEntry): string {
  return x.size ? `${x.label} · ${x.size}` : x.label;
}

/** How much a leftover holds: "12 rows", "3 values", a scalar's value. */
function sizeText(id: string, n: YNode): string {
  if (n.kind === 'scalar') return n.value === null ? '' : String(n.value);
  const c = n.kind === 'seq' ? n.items.length : n.entries.size;
  const count = (one: string): string => `${c} ${one}${c === 1 ? '' : 's'}`;
  if (id === 'communication_matrix') return count('row');
  if (id === 'nat_rules') return count('rule');
  if (id === 'settings') return removalText(id, n);
  return c ? (n.kind === 'seq' ? `${c} ${c === 1 ? 'entry' : 'entries'}` : count('value')) : '';
}

/** Where a leftover is written. */
function pathsOf(doc: ModelDoc, devIndex: number, id: string, like: DeviceLike): Path[] {
  const dp: Path = ['devices', devIndex];
  const wp = dp.concat('services', 'wireless');
  if (id === 'ports.settings') return refusedPortSettings(doc, devIndex, like);
  if (id === 'settings.unfit') return unfitSettings(doc, devIndex, like);
  if (id === 'wireless.controller') return [wp.concat('controller')];
  if (id === 'wireless.forwarding') return networksWith(doc, wp, 'forwarding');
  const m = /^(services|protocols)\.(.+)$/.exec(id);
  return [m ? dp.concat(m[1], m[2]) : dp.concat(id)];
}

/** Remove one leftover, wherever it is written; one undo step. False: there is no such leftover on this device (any more). */
export function removeLeftover(doc: ModelDoc, devIndex: number, id: string): boolean {
  const x = leftoverEntries(doc, devIndex).find((y) => y.id === id);
  if (!x) return false;
  // (a protocol goes with its blocks on the interfaces and a router ID nobody else uses, as when it is turned off)
  if (id.indexOf('protocols.') === 0) {
    doc.disableService(devIndex, id.slice('protocols.'.length));
    return true;
  }
  doc.change(`Remove ${x.label}`, () => {
    // (every path is a key of a mapping: removing one moves no other)
    for (const p of x.paths) doc.removeAt(p);
    // (a category and a settings block that this emptied go too)
    if (id === 'settings.unfit') for (const p of x.paths) for (const up of [p.slice(0, -1), p.slice(0, -2)]) {
      const n = doc.get(up);
      if (n && n.kind === 'map' && !n.entries.size) doc.removeAt(up);
    }
    const services = doc.get(['devices', devIndex, 'services']);
    if (services && services.kind === 'map' && !services.entries.size) doc.removeAt(['devices', devIndex, 'services']);
  });
  return true;
}
