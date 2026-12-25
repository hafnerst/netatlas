/**
 * The device settings in the device configuration export (docs/DEVICE-CONFIG.md, decision 10 of the device-settings
 * plan; schema_version 1): the effective values after the profiles (model/settings-catalog.ts effectiveSettings), so
 * a generator never resolves inheritance — the device's `settings` by category, each interface's `settings`, the
 * local `users` (a secret only as its reference), the `roles` they use with their permissions and vendor hints, the
 * x-<vendor> `passthrough` (as written, never validated) and `not_stated`: per category, the settings nobody wrote
 * (never filled with a default). With `origins`, every value carries where it comes from as a comment.
 */
import { CATEGORIES, EffectiveValue, Lookup, SettingDef, SettingRow, SettingValue, SettingsClass, SettingsDevice, SettingsModel, VendorBlocks, catalogSetting, coverage, effectiveSettings, gateOf, lookupFor, effectiveUsers, originText, roleOf, ruledOut, settingsClass } from '../model/settings-catalog';
import type { Device, Interface, Model } from '../model/types';
import { deviceInterfaces } from '../model/types';
import type { DcFinding, DcObj, DcValue } from './device-config';
import { unsafeText } from './device-config-relations';
import { mergedNtpServers } from './service-clients';
import { isSecretRef, literalSecretIn, publicSshKeyProblem } from '../model/secret-ref';
import { exportedSources } from '../model/service-sources';

const o = (entries: Array<[string, DcValue]>, notes?: Map<string, string>): DcObj => (notes && notes.size ? { entries, notes } : { entries });

/** A setting's value as a tree value (table rows as mappings in column order, a VLAN map as a mapping). */
export function settingDc(v: SettingValue): DcValue {
  if (typeof v === 'boolean' || typeof v === 'number' || typeof v === 'string') return v;
  if (v instanceof Map) return o(Array.from(v, ([k, x]) => [k, x] as [string, DcValue]));
  return (v as Array<string | SettingRow>).map((r) => (r instanceof Map ? o(Array.from(r, ([k, x]) => [k, x] as [string, DcValue])) : r));
}

/** Effective values grouped by category, in catalog order (`settings:` of the device or of an interface). */
function byCategory(eff: Map<string, EffectiveValue>, origins: boolean, look: Lookup, cls: SettingsClass): DcObj | undefined {
  const cats: Array<[string, DcValue]> = [];
  for (const c of CATEGORIES) {
    const entries: Array<[string, DcValue]> = [];
    const notes = new Map<string, string>();
    for (const [id, ev] of eff) {
      if (ev.origin.kind === 'field' || id.slice(0, id.indexOf('.')) !== c.id) continue;
      const name = id.slice(id.indexOf('.') + 1);
      entries.push([name, settingDc(ev.value)]);
      if (origins) {
        // a detail of a feature that is written off is still written: the generator decides, the comment says so
        const def = catalogSetting(id);
        const g = def && ruledOut(def, look, cls) ? gateOf(def, cls) : undefined;
        notes.set(name, originText(ev.origin) + (g && def ? `; no effect: ${def.requires && def.requires.label ? 'every remote login is off' : `see ${g.id}`}` : ''));
      }
    }
    if (entries.length) cats.push([c.id, o(entries, notes)]);
  }
  return cats.length ? o(cats) : undefined;
}

/** x-<vendor> blocks merged: the profiles' in order, then the object's own; a later key replaces an earlier one. */
function passthrough(blocks: Array<VendorBlocks | undefined>): DcObj | undefined {
  const out: VendorBlocks = new Map();
  for (const b of blocks) {
    if (!b) continue;
    for (const [vendor, kv] of b) {
      const m = out.get(vendor) || new Map<string, string | string[]>();
      // validation keeps no secret written as text; checked again here, so the export never writes one
      for (const [k, v] of kv) if ((typeof v === 'string' ? [v] : v).every((x) => !literalSecretIn(k + ' ' + x, 'config').length)) m.set(k, typeof v === 'string' ? v : v.slice());
      out.set(vendor, m);
    }
  }
  for (const [v, m] of out) if (!m.size) out.delete(v);
  if (!out.size) return undefined;
  const vendors = Array.from(out.keys()).sort();
  return o(
    vendors.map((v) => [v, o(Array.from(out.get(v) as Map<string, string | string[]>, ([k, x]) => [k, x] as [string, DcValue]))] as [string, DcValue]),
    new Map(vendors.map((v) => [v, 'not validated: written as the model has it'] as [string, string])),
  );
}

export interface SettingsBlock {
  /** top-level entries: settings, users, roles, passthrough, not_stated (only what has content) */
  entries: Array<[string, DcValue]>;
  /** per interface id: the entries its interface object gains (settings, passthrough) */
  interfaces: Map<string, Array<[string, DcValue]>>;
  /** the VLANs its ports' access control puts clients into (fail and critical), where it is not off */
  vlans: number[];
  notRepresented: DcFinding[];
}

/** The settings sections of one device (none for a device the catalog doesn't apply to). */
export function deviceSettingsBlock(model: Model, dev: Device, origins = false): SettingsBlock {
  const out: SettingsBlock = { entries: [], interfaces: new Map(), vlans: [], notRepresented: [] };
  const cls = settingsClass(dev);
  const sm = model as unknown as SettingsModel;
  const sd: SettingsDevice = { ...(dev as unknown as SettingsDevice), interfaces: deviceInterfaces(dev) as unknown as SettingsDevice['interfaces'] };
  const profiles = (dev.profiles || []).map((id) => model.configProfiles.find((p) => p.id === id)).filter((p) => !!p);
  if (cls) {
    const eff = effectiveSettings(sm, sd);
    // one list of time servers: the NTP service's upstreams join the settings' (service-clients.ts; the service leaves them out)
    const ntp = mergedNtpServers(model, dev.id);
    const at = eff.get('logging.ntp_servers');
    if (ntp && at) eff.set('logging.ntp_servers', { ...at, value: ntp });
    // each service's effective source, once one is stated for itself (model/service-sources.ts)
    const src = exportedSources(lookupFor(sm, sd), deviceInterfaces(dev));
    const srcAt = eff.get('management.sources');
    if (src && srcAt) eff.set('management.sources', { ...srcAt, value: src });
    const s = byCategory(eff, origins, lookupFor(sm, sd), cls);
    if (s) out.entries.push(['settings', s]);
    const users = effectiveUsers(sm, sd).sort((a, b) => (a.user.name < b.user.name ? -1 : a.user.name > b.user.name ? 1 : 0));
    if (users.length) {
      out.entries.push([
        'users',
        users.map((u) => {
          const e: Array<[string, DcValue]> = [['name', u.user.name], ['role', u.user.role], ['auth', u.user.auth]];
          if (u.user.secret && isSecretRef(u.user.secret)) {
            e.push(['secret', u.user.secret]);
            if (u.user.secretForm) e.push(['secret_form', u.user.secretForm]);
          }
          // (checked again here: only a public key or a reference is ever written)
          const keys = (u.user.sshKeys || []).filter((k) => isSecretRef(k) || publicSshKeyProblem(k) === null);
          if (keys.length) e.push(['ssh_keys', keys]);
          const why = u.user.fullName ? unsafeText(u.user.fullName) : '';
          if (why) out.notRepresented.push({ what: `users.${u.user.name}.full_name`, why });
          else if (u.user.fullName) e.push(['full_name', u.user.fullName]);
          return o(e, origins ? new Map([['name', originText(u.origin)]]) : undefined);
        }),
      ]);
      const roleIds = Array.from(new Set(users.map((u) => u.user.role))).sort();
      const roles: DcValue[] = [];
      for (const id of roleIds) {
        const r = roleOf(id, model.roles);
        if (!r) continue;
        const e: Array<[string, DcValue]> = [['id', r.id], ['builtin', r.builtin], ['permissions', r.permissions.slice()]];
        const hints = Array.from(r.hints.keys()).sort();
        const shown = hints.filter((h) => !literalSecretIn(r.hints.get(h) as string, 'config').length);
        if (shown.length) e.push(['vendor_hints', o(shown.map((h) => [h, r.hints.get(h) as string] as [string, DcValue]))]);
        roles.push(o(e));
      }
      if (roles.length) out.entries.push(['roles', roles]);
    }
  }
  const pt = passthrough(profiles.map((p) => p && p.vendor).concat([dev.vendor]));
  if (pt) out.entries.push(['passthrough', pt]);
  if (cls) {
    const missing = coverage(sm, sd).filter((c) => c.state !== 'stated');
    // by category, the names nobody wrote (never a default: decision 3)
    if (missing.length) out.entries.push(['not_stated', o(missing.map((c) => [c.category, c.missing.map((id) => id.slice(id.indexOf('.') + 1))] as [string, DcValue]))]);
  }
  for (const i of deviceInterfaces(dev) as Interface[]) {
    const e: Array<[string, DcValue]> = [];
    if (cls) {
      const eff = effectiveSettings(sm, sd, i.id);
      const look = lookupFor(sm, sd, i.id);
      const s = byCategory(eff, origins, look, cls);
      for (const id of ['l2.port_auth_fail_vlan', 'l2.port_auth_critical_vlan']) {
        const v = eff.get(id);
        if (v && typeof v.value === 'number' && !ruledOut(catalogSetting(id) as SettingDef, look, cls)) out.vlans.push(v.value);
      }
      if (s) e.push(['settings', s]);
    }
    const pp = (i.profiles || []).map((id) => model.portProfiles.find((p) => p.id === id)).map((p) => p && p.vendor);
    const ipt = passthrough(pp.concat([i.vendor]));
    if (ipt) e.push(['passthrough', ipt]);
    if (e.length) out.interfaces.set(i.id, e);
  }
  return out;
}
