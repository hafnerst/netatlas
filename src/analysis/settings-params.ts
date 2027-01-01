/**
 * The device settings the simulation (and the static spanning tree) uses (model/settings-catalog.ts: the entries marked `simulated: 'yes'` with a
 * `sim` parameter) as configured values of the simulation's parameters (params.ts SimParams.setConfigured): a device
 * setting by "dev:<id>", an interface setting by the interface's reference, each with where it comes from
 * ("security.proxy_arp, from profile hardening"). A configured value wins over the simulation attributes, as the
 * model's other configuration does. Effective values after the profiles (effectiveSettings), so the simulation and
 * the device export read the same values. Pure.
 */
import { MANAGEMENT_ACCESS, SETTINGS, SettingValue, SettingsDevice, SettingsModel, effectiveSettings, originText, parseVlanRange, settingsClass } from '../model/settings-catalog';
import { Model, deviceInterfaces } from '../model/types';
import { effectiveLinkBps } from '../model/cable-parts';
import { STP_DEFAULTS, StpConfig, stpCostOfSpeed } from './net';

/** A configured value and where it is written (the simulation's params.ts `Configured`). */
export interface Configured {
  value: string | number;
  where: string;
}

/** An interface's reference, as the simulation's parameters name it (params.ts ifaceRef). */
const ifaceRef = (device: string, iface: string): string => `iface:${device}:${iface}`;

/** A setting's value as the parameter's: on / off, the number, the enum value, a VLAN map as "10=4096, 11=4096". */
export function paramValueOf(v: SettingValue): string | number | undefined {
  if (typeof v === 'boolean') return v ? 'on' : 'off';
  if (typeof v === 'number' || typeof v === 'string') return v;
  if (v instanceof Map) {
    const out = new Map<number, number>();
    for (const [range, x] of v) {
      const r = parseVlanRange(range);
      if (r) for (let k = r.from; k <= r.to; k++) out.set(k, x);
    }
    return Array.from(out)
      .sort((a, b) => a[0] - b[0])
      .map(([k, x]) => `${k}=${x}`)
      .join(', ');
  }
  return undefined;
}

const SIM = SETTINGS.filter((s) => s.simulated === 'yes' && s.sim && s.sim !== MANAGEMENT_ACCESS && !s.home);

/** Every configured parameter value of the model, by reference. */
export function configuredParams(model: Model): Map<string, Map<string, Configured>> {
  const out = new Map<string, Map<string, Configured>>();
  const sm = model as unknown as SettingsModel;
  const put = (ref: string, key: string, c: Configured): void => {
    const m = out.get(ref) || new Map<string, Configured>();
    m.set(key, c);
    out.set(ref, m);
  };
  for (const d of model.devices) {
    if (!settingsClass(d)) continue;
    if (!d.settings && !d.profiles && !deviceInterfaces(d).some((i) => i.settings || i.profiles)) continue;
    const sd: SettingsDevice = { ...(d as unknown as SettingsDevice), interfaces: deviceInterfaces(d) as unknown as SettingsDevice['interfaces'] };
    const dev = effectiveSettings(sm, sd);
    for (const s of SIM) {
      if (s.scope === 'interface') continue;
      const ev = dev.get(s.id);
      const v = ev ? paramValueOf(ev.value) : undefined;
      if (ev && v !== undefined) put('dev:' + d.id, s.sim as string, { value: v, where: `${d.id} (${s.id}, ${originText(ev.origin)})` });
    }
    for (const i of sd.interfaces) {
      const eff = effectiveSettings(sm, sd, i.id);
      for (const s of SIM) {
        if (s.scope !== 'interface') continue;
        const ev = eff.get(s.id);
        const v = ev ? paramValueOf(ev.value) : undefined;
        if (ev && v !== undefined) put(ifaceRef(d.id, i.id), s.sim as string, { value: v, where: `${d.id}:${i.id} (${s.id}, ${originText(ev.origin)})` });
      }
    }
  }
  return out;
}

/**
 * The spanning tree's configuration from the device settings alone (l2.stp_priority, l2.stp_mode with
 * l2.stp_vlan_priority, a port's l2.stp_cost, l2.stp_port_priority and l2.root_guard), a cost by the cables' speed and
 * the defaults for the rest: what the static analysis computes the tree with, and what the
 * simulation elects when no simulation attribute says otherwise (the configured values win there too).
 */
export function settingsStpConfig(model: Model): StpConfig {
  const cfg = configuredParams(model);
  const get = (dev: string, key: string): string | number | undefined => {
    const m = cfg.get('dev:' + dev);
    const c = m ? m.get(key) : undefined;
    return c ? c.value : undefined;
  };
  const ofPort = (dev: string, bp: string, key: string): string | number | undefined => cfg.get(ifaceRef(dev, bp))?.get(key)?.value;
  // each cabled port's speed (a cable without one: 1 Gbit/s, the simulation's default); an aggregate has its members' sum
  const speeds = new Map<string, number>();
  for (const l of model.links) for (const e of [l.a, l.b]) if (e.iface) speeds.set(ifaceRef(e.device, e.iface), effectiveLinkBps(l) || 1e9);
  const speedOf = (dev: string, bp: string): number => {
    const d = model.index.devices.get(dev);
    const i = d ? deviceInterfaces(d).find((x) => x.id === bp) : undefined;
    const ports = i && i.members && i.members.length ? i.members : [bp];
    return ports.reduce((n, p) => n + (speeds.get(ifaceRef(dev, p)) || 0), 0) || 1e9;
  };
  return {
    ...STP_DEFAULTS,
    priority: (dev, vlan) => {
      const base = Number(get(dev, 'bridge-priority') ?? 32768);
      const mode = String(get(dev, 'stp-mode') ?? 'rstp');
      if (mode !== 'mstp' && mode !== 'pvst') return base;
      const list = String(get(dev, 'bridge-priority-vlans') ?? '');
      for (const part of list.split(/,\s*/)) {
        const [k, v] = part.split('=');
        if (Number(k) === (vlan || 1) && v !== undefined) return Number(v);
      }
      return base;
    },
    cost: (dev, bp) => Number(ofPort(dev, bp, 'stp-cost') || 0) || stpCostOfSpeed(speedOf(dev, bp)),
    portPriority: (dev, bp) => Number(ofPort(dev, bp, 'stp-port-priority') ?? 128),
    rootGuard: (dev, bp) => ofPort(dev, bp, 'stp-root-guard') === 'on',
  };
}
