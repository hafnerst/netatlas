/**
 * The device settings the simulation (and the static spanning tree) uses (model/settings-catalog.ts: the entries marked `simulated: 'yes'` with a
 * `sim` parameter) as configured values of the simulation's parameters (params.ts SimParams.setConfigured): a device
 * setting by "dev:<id>", an interface setting by the interface's reference, each with where it comes from
 * ("security.proxy_arp, from profile hardening"). A configured value wins over the simulation attributes, as the
 * model's other configuration does. Effective values after the profiles (effectiveSettings), so the simulation and
 * the device export read the same values. Pure.
 */
import { SETTINGS, SettingValue, SettingsDevice, SettingsModel, effectiveSettings, originText, parseVlanRange, settingsClass } from '../model/settings-catalog';
import { Model, deviceInterfaces } from '../model/types';
import { STP_DEFAULTS, StpConfig } from './net';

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

const SIM = SETTINGS.filter((s) => s.simulated === 'yes' && s.sim && !s.home);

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
 * l2.stp_vlan_priority), the defaults for the rest: what the static analysis computes the tree with, and what the
 * simulation elects when no simulation attribute says otherwise (the configured values win there too).
 */
export function settingsStpConfig(model: Model): StpConfig {
  const cfg = configuredParams(model);
  const get = (dev: string, key: string): string | number | undefined => {
    const m = cfg.get('dev:' + dev);
    const c = m ? m.get(key) : undefined;
    return c ? c.value : undefined;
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
  };
}
