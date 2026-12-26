/**
 * The edits of the device settings (model/settings-catalog.ts) on the model's YAML, each one undo step through
 * ModelDoc.change: set or reset a setting on a device, a port or a profile; add, duplicate, rename and delete a
 * profile (its references follow); apply a device profile to devices or a port profile to ports (with a preview of
 * what changes); the users of a device or profile; custom roles. The UI calls these through ModelDoc's methods and
 * never builds YAML. Values are written as the catalog types them (`settingNode`).
 */
import type { ModelDoc } from './document';
import { CATEGORIES, CustomRole, EffectiveValue, LocalUser, SETTINGS, SettingRow, SettingValue, SettingsDevice, SettingsModel, catalogSetting, checkValue, effectiveSettings, holdsLiteralSecret, hostKey, hostRows, sameValue } from '../model/settings-catalog';
import { isSecretRef, literalSecretIn, publicSshKeyProblem } from '../model/secret-ref';
import { Device, Model, deviceInterfaces } from '../model/types';
import { YMap, YNode, boolNode, cloneNode, mapNode, numNode, seqNode, strNode } from '../yaml/parse';
import { SCHEMA } from '../yaml/schema';

type Path = Array<string | number>;

/** What holds settings: a device, a port of it, or a profile. */
export type SettingsTarget = { device: string } | { device: string; iface: string } | { profile: 'config' | 'port'; id: string };

const PROFILE_KEY = { config: 'config_profiles', port: 'port_profiles' } as const;

/** A value as the YAML node the catalog reads back (a banner keeps its line breaks in a literal block). */
export function settingNode(v: SettingValue): YNode {
  if (typeof v === 'boolean') return boolNode(v);
  if (typeof v === 'number') return numNode(v);
  if (typeof v === 'string') {
    const n = strNode(v);
    if (v.indexOf('\n') >= 0) {
      n.quoted = true;
      n.style = 'literal';
    }
    return n;
  }
  if (v instanceof Map) return mapNode(Array.from(v, ([k, x]) => [k, numNode(x)] as [string, YNode]), true);
  if ((v as unknown[]).some((r) => r instanceof Map))
    return seqNode(
      (v as Array<string | SettingRow>).map((r) => (r instanceof Map ? mapNode(Array.from(r, ([k, x]) => [k, typeof x === 'boolean' ? boolNode(x) : typeof x === 'number' ? numNode(x) : strNode(x)] as [string, YNode]), true) : strNode(r))),
      false,
    );
  return seqNode((v as string[]).map((x) => strNode(x)), true);
}

/** The path of a target's mapping (null: no such device, port or profile). */
export function targetPath(doc: ModelDoc, t: SettingsTarget): Path | null {
  if ('profile' in t) {
    const key = PROFILE_KEY[t.profile];
    const list = doc.get([key]);
    if (!list || list.kind !== 'seq') return null;
    const k = list.items.findIndex((n) => n.kind === 'map' && idOf(n) === t.id);
    return k < 0 ? null : [key, k];
  }
  if ('iface' in t) return doc.portPathOf(t.device, t.iface);
  const k = doc.deviceIndexOf(t.device);
  return k < 0 ? null : ['devices', k];
}

const idOf = (n: YNode): string => {
  if (n.kind !== 'map') return '';
  const e = n.entries.get('id');
  return e && e.value.kind === 'scalar' && e.value.value !== null ? String(e.value.value) : '';
};

/** A setting id as its path under `settings:` (category, then the rest). */
const idPath = (id: string): [string, string] => {
  const i = id.indexOf('.');
  return [id.slice(0, i), id.slice(i + 1)];
};

const CAT_ORDER = CATEGORIES.map((c) => c.id as string);
const nameOrder = (cat: string): string[] => SETTINGS.filter((s) => s.category === cat).map((s) => idPath(s.id)[1]);

/** Is a custom setting of type secret (read from the YAML: `custom_settings` with `type: secret`)? */
function customSecret(doc: ModelDoc, id: string): boolean {
  const l = doc.get(['custom_settings']);
  if (!l || l.kind !== 'seq' || id.indexOf('custom.') !== 0) return false;
  return l.items.some((n) => {
    if (n.kind !== 'map' || idOf(n) !== id.slice(7)) return false;
    const t = n.entries.get('type');
    return !!t && t.value.kind === 'scalar' && String(t.value.value) === 'secret';
  });
}


/**
 * Set a setting (or with undefined reset it: inherited or not stated again); empty maps go with the last key.
 * False, and nothing written, for a secret written as text where a reference belongs (it-security: a typed password
 * never reaches the model file).
 */
export function setSetting(doc: ModelDoc, t: SettingsTarget, id: string, value: SettingValue | undefined): boolean {
  return setSettings(doc, t, [[id, value]], value === undefined ? `Reset ${id}` : `Set ${id}`);
}

/**
 * Several settings of one object in one undo step (the card's "Clear details": a feature's details taken back
 * together). False, and nothing written, when one of them is a secret written as text where a reference belongs.
 */
export function setSettings(doc: ModelDoc, t: SettingsTarget, changes: ReadonlyArray<readonly [string, SettingValue | undefined]>, label?: string): boolean {
  const owner = targetPath(doc, t);
  if (!owner || !changes.length) return false;
  for (const [id, value] of changes) {
    if (value === undefined) continue;
    const def = catalogSetting(id);
    if (def && holdsLiteralSecret(def, value)) return false;
    if (!def && customSecret(doc, id) && holdsLiteralSecret({ type: { kind: 'secret' } }, value)) return false;
  }
  const sp: Path = owner.concat('settings');
  doc.change(
    label || `Set ${changes.length} settings`,
    () => {
      for (const [id, value] of changes) {
        const [cat, name] = idPath(id);
        if (value === undefined) {
          doc.removeAt(sp.concat(cat, name));
          const c = doc.get(sp.concat(cat));
          if (c && c.kind === 'map' && c.entries.size === 0) doc.removeAt(sp.concat(cat));
          const s = doc.get(sp);
          if (s && s.kind === 'map' && s.entries.size === 0) doc.removeAt(sp);
          continue;
        }
        doc.ensureMap(owner);
        doc.ensureMap(sp, ownerOrder(owner));
        doc.ensureMap(sp.concat(cat), CAT_ORDER);
        doc.setAt(sp.concat(cat, name), settingNode(value), nameOrder(cat));
      }
    },
    { layout: false },
  );
  return true;
}

/** The upstreams a device's NTP service writes and the list its NTP servers setting would hold with them. */
function ntpMove(doc: ModelDoc, index: number): { problem: string } | { value: SettingValue; added: number } {
  const model = doc.result.model;
  const dev = model && model.devices.find((d) => doc.deviceIndexOf(d.id) === index);
  const svc = dev && dev.appServices ? dev.appServices.get('ntp') : undefined;
  const ups = svc && Array.isArray(svc.values.upstreams) ? (svc.values.upstreams as unknown[]).map(String) : [];
  if (!model || !dev || !ups.length) return { problem: 'Correct the upstream servers first.' };
  // (with the ports and logical interfaces the resolution does not need: these are device settings)
  const eff = effectiveSettings(model as unknown as SettingsModel, dev as unknown as SettingsDevice);
  const off = eff.get('logging.ntp');
  if (off && off.value === false) return { problem: 'NTP is off in its Configuration: turn it on there first.' };
  const at = eff.get('logging.ntp_servers');
  const have = at ? (at.value as unknown[]) : [];
  const hosts = new Set(hostRows(have).map((r) => hostKey(String(r.get('host')))));
  const more = ups.filter((u, k) => !hosts.has(hostKey(u)) && ups.findIndex((x) => hostKey(x) === hostKey(u)) === k);
  const r = checkValue(catalogSetting('logging.ntp_servers') as (typeof SETTINGS)[number], have.concat(more));
  const bad = r.problems.find((x) => x.severity === 'error');
  if (bad || r.value === undefined) return { problem: `NTP servers ${bad ? bad.message : 'can’t hold them'}.` };
  return { value: r.value, added: more.length };
}

/** Why a device's NTP upstreams can't move to its NTP servers setting ('' when they can). */
export function ntpMoveProblem(doc: ModelDoc, index: number): string {
  const r = ntpMove(doc, index);
  return 'problem' in r ? r.problem : '';
}

/**
 * "Move to NTP servers" (one NTP list per managed network device): the service's upstreams that the setting doesn't name
 * are added to it, after its own (a profile's list is written out on the device with them), and leave the service, which
 * stays on. One undo step; returns how many were added, -1 when it is not possible.
 */
export function moveNtpUpstreams(doc: ModelDoc, index: number): number {
  const r = ntpMove(doc, index);
  if ('problem' in r) return -1;
  const owner: Path = ['devices', index];
  doc.change(
    'Move the upstream servers to NTP servers',
    () => {
      if (r.added) {
        const sp = owner.concat('settings');
        doc.ensureMap(sp, ownerOrder(owner));
        doc.ensureMap(sp.concat('logging'), CAT_ORDER);
        doc.setAt(sp.concat('logging', 'ntp_servers'), settingNode(r.value), nameOrder('logging'));
      }
      doc.removeAt(owner.concat('services', 'ntp', 'upstreams'));
    },
    { layout: false },
  );
  return r.added;
}

const ownerOrder = (owner: Path): string[] =>
  owner[0] === 'config_profiles' ? SCHEMA.configProfile : owner[0] === 'port_profiles' ? SCHEMA.portProfile : owner.length > 2 ? SCHEMA.interface : SCHEMA.device;

/** A new profile's id: the wanted one, else with -2, -3 … (ids are unique among the profiles of its kind). */
function freshId(doc: ModelDoc, kind: 'config' | 'port', want: string): string {
  const list = doc.get([PROFILE_KEY[kind]]);
  const have = new Set(list && list.kind === 'seq' ? list.items.map(idOf) : []);
  const base = (want.toLowerCase().replace(/[^a-z0-9_.-]+/g, '-').replace(/^-+|-+$/g, '') || 'profile').slice(0, 56);
  if (!have.has(base)) return base;
  for (let k = 2; ; k++) if (!have.has(`${base}-${k}`)) return `${base}-${k}`;
}

/** Add a profile (empty, or a copy of a template's YAML mapping); returns its id. */
export function addProfile(doc: ModelDoc, kind: 'config' | 'port', label: string, template?: YMap): string {
  return doc.change(
    `Add ${kind === 'port' ? 'port ' : ''}profile`,
    () => {
      const id = freshId(doc, kind, label);
      const list = doc.ensureSeq([PROFILE_KEY[kind]]);
      const m = template ? (cloneNode(template) as YMap) : mapNode();
      m.entries.delete('id');
      const entries: Array<[string, YNode]> = [['id', strNode(id)]];
      if (label && !m.entries.has('label')) entries.push(['label', strNode(label)]);
      for (const [k, e] of m.entries) entries.push([k, e.value]);
      list.items.push(mapNode(entries));
      return id;
    },
    { layout: false },
  );
}

/** Duplicate a profile (a cheap variant: decision of the UX); returns the copy's id, or '' when there is none. */
export function duplicateProfile(doc: ModelDoc, kind: 'config' | 'port', id: string): string {
  const p = targetPath(doc, { profile: kind, id });
  if (!p) return '';
  const src = doc.get(p) as YMap;
  const copy = cloneNode(src) as YMap;
  const le = copy.entries.get('label');
  const label = le && le.value.kind === 'scalar' && le.value.value !== null ? `${String(le.value.value)} (copy)` : '';
  if (le) copy.entries.delete('label');
  return addProfile(doc, kind, label || `${id}-copy`, copy);
}

/** Who uses a profile: devices (config) or ports (port), as "device" / "device:port". */
export function profileUsers(model: Model, kind: 'config' | 'port', id: string): string[] {
  const out: string[] = [];
  for (const d of model.devices) {
    if (kind === 'config' && d.profiles && d.profiles.indexOf(id) >= 0) out.push(d.id);
    if (kind === 'port') for (const i of deviceInterfaces(d)) if (i.profiles && i.profiles.indexOf(id) >= 0) out.push(`${d.id}:${i.id}`);
  }
  return out;
}

/** Every `profiles:` list in the YAML that may name a profile of the kind: [path of the list]. */
function profileLists(doc: ModelDoc, kind: 'config' | 'port'): Path[] {
  const out: Path[] = [];
  const devs = doc.get(['devices']);
  if (!devs || devs.kind !== 'seq') return out;
  devs.items.forEach((d, i) => {
    if (d.kind !== 'map') return;
    if (kind === 'config') {
      if (d.entries.has('profiles')) out.push(['devices', i, 'profiles']);
      return;
    }
    for (const key of ['interfaces', 'logical_interfaces']) {
      const l = d.entries.get(key);
      if (!l || l.value.kind !== 'seq') continue;
      l.value.items.forEach((n, k) => {
        if (n.kind === 'map' && n.entries.has('profiles')) out.push(['devices', i, key, k, 'profiles']);
      });
    }
  });
  return out;
}

/** Remove a profile id from (or rename it in) every list that names it; an emptied list goes. */
function rewriteRefs(doc: ModelDoc, kind: 'config' | 'port', id: string, to: string | null): void {
  for (const lp of profileLists(doc, kind)) {
    const l = doc.get(lp);
    if (!l) continue;
    const items = l.kind === 'seq' ? l.items : [l];
    const keep: YNode[] = [];
    for (const n of items) {
      const v = n.kind === 'scalar' && n.value !== null ? String(n.value) : '';
      if (v !== id) keep.push(n);
      else if (to !== null) keep.push(strNode(to));
    }
    if (!keep.length) doc.removeAt(lp);
    else doc.setAt(lp, seqNode(keep, true));
  }
}

/** Delete a profile; the devices and ports that listed it no longer do (one step). Returns who used it. */
export function removeProfile(doc: ModelDoc, kind: 'config' | 'port', id: string): string[] {
  const p = targetPath(doc, { profile: kind, id });
  const model = doc.result.model;
  const users = model ? profileUsers(model, kind, id) : [];
  if (!p) return users;
  doc.change(
    `Delete ${kind === 'port' ? 'port ' : ''}profile ${id}`,
    () => {
      rewriteRefs(doc, kind, id, null);
      doc.removeAt(p);
      const l = doc.get([PROFILE_KEY[kind]]);
      if (l && l.kind === 'seq' && !l.items.length) doc.removeAt([PROFILE_KEY[kind]]);
    },
    { layout: false },
  );
  return users;
}

/** Rename a profile; its references follow. False: no such profile, or the new id is taken or no id. */
export function renameProfile(doc: ModelDoc, kind: 'config' | 'port', id: string, to: string): boolean {
  const p = targetPath(doc, { profile: kind, id });
  if (!p || !/^[A-Za-z0-9_][A-Za-z0-9_.-]{0,63}$/.test(to) || (to !== id && targetPath(doc, { profile: kind, id: to }))) return false;
  if (to === id) return true;
  doc.change(
    `Rename profile ${id}`,
    () => {
      doc.setAt(p.concat('id'), strNode(to));
      rewriteRefs(doc, kind, id, to);
    },
    { layout: false },
  );
  return true;
}

/** Set a device's or port's profile list (order matters: later wins); empty removes the key. */
export function setProfiles(doc: ModelDoc, t: { device: string } | { device: string; iface: string }, ids: string[]): boolean {
  const owner = targetPath(doc, t);
  if (!owner) return false;
  doc.change(
    'Set profiles',
    () => {
      if (!ids.length) doc.removeAt(owner.concat('profiles'));
      else {
        doc.ensureMap(owner);
        doc.setAt(owner.concat('profiles'), seqNode(ids.map(strNode), true), ownerOrder(owner));
      }
    },
    { layout: false },
  );
  return true;
}

/** What applying a profile would change: per target, the settings whose effective value changes (from → to). */
export interface ApplyChange {
  target: string;
  changes: Array<{ id: string; from?: EffectiveValue; to?: EffectiveValue }>;
  /** already listed: nothing to do */
  already: boolean;
}

const diff = (a: Map<string, EffectiveValue>, b: Map<string, EffectiveValue>): ApplyChange['changes'] => {
  const out: ApplyChange['changes'] = [];
  // in catalog order (custom settings after it)
  const rank = (id: string): number => {
    const k = SETTINGS.findIndex((x) => x.id === id);
    return k < 0 ? SETTINGS.length : k;
  };
  const ids = Array.from(new Set([...a.keys(), ...b.keys()])).sort((x, y) => rank(x) - rank(y) || (x < y ? -1 : x > y ? 1 : 0));
  for (const id of ids) {
    const x = a.get(id);
    const y = b.get(id);
    if (x && y && sameValue(x.value, y.value)) continue;
    const c: ApplyChange['changes'][number] = { id };
    if (x) c.from = x;
    if (y) c.to = y;
    out.push(c);
  }
  return out;
};

/**
 * The preview of applying a profile (appended to each target's list: it wins over the ones listed before, never over
 * the target's own values). Targets: device ids (a device profile) or "device:port" (a port profile).
 */
export function applyPreview(model: Model, kind: 'config' | 'port', id: string, targets: string[]): ApplyChange[] {
  const sm = model as unknown as SettingsModel;
  return targets.map((t) => {
    const cut = t.indexOf(':');
    const dev = kind === 'port' ? t.slice(0, cut) : t;
    const port = kind === 'port' ? t.slice(cut + 1) : undefined;
    const real = model.index.devices.get(dev);
    if (!real) return { target: t, changes: [], already: false };
    // the device as the resolution reads it: its ports and logical interfaces alike
    const d: SettingsDevice = { ...(real as unknown as SettingsDevice), interfaces: deviceInterfaces(real as Device) as unknown as SettingsDevice['interfaces'] };
    const iface = port === undefined ? undefined : d.interfaces.find((i) => i.id === port);
    const listed = kind === 'config' ? d.profiles || [] : iface ? iface.profiles || [] : [];
    if (listed.indexOf(id) >= 0) return { target: t, changes: [], already: true };
    const before = effectiveSettings(sm, d, port);
    const after = kind === 'config' ? effectiveSettings(sm, { ...d, profiles: listed.concat(id) }) : effectiveSettings(sm, { ...d, interfaces: d.interfaces.map((i) => (i.id === port ? { ...i, profiles: listed.concat(id) } : i)) }, port);
    return { target: t, changes: diff(before, after), already: false };
  });
}

/** Apply a profile to devices (device profile) or ports ("device:port", port profile): appended, in one step. */
export function applyProfile(doc: ModelDoc, kind: 'config' | 'port', id: string, targets: string[]): number {
  if (!targetPath(doc, { profile: kind, id })) return 0;
  return doc.change(
    `Apply ${kind === 'port' ? 'port ' : ''}profile ${id}`,
    () => {
      let n = 0;
      for (const t of targets) {
        const owner = kind === 'config' ? targetPath(doc, { device: t }) : targetPath(doc, { device: t.slice(0, t.indexOf(':')), iface: t.slice(t.indexOf(':') + 1) });
        if (!owner) continue;
        doc.ensureMap(owner);
        const cur = doc.get(owner.concat('profiles'));
        const ids = cur ? (cur.kind === 'seq' ? cur.items : [cur]).map((x) => (x.kind === 'scalar' && x.value !== null ? String(x.value) : '')) : [];
        if (ids.indexOf(id) >= 0) continue;
        doc.setAt(owner.concat('profiles'), seqNode(ids.concat(id).map(strNode), true), ownerOrder(owner));
        n++;
      }
      return n;
    },
    { layout: false },
  );
}

/** A user as its YAML mapping. */
const userNode = (u: LocalUser): YMap => {
  const e: Array<[string, YNode]> = [['name', strNode(u.name)], ['role', strNode(u.role)], ['auth', strNode(u.auth)]];
  if (u.secret) e.push(['secret', strNode(u.secret)]);
  if (u.secret && u.secretForm) e.push(['secret_form', strNode(u.secretForm)]);
  if (u.sshKeys && u.sshKeys.length) e.push(['ssh_keys', seqNode(u.sshKeys.map(strNode), true)]);
  if (u.fullName) e.push(['full_name', strNode(u.fullName)]);
  return mapNode(e, true);
};

/** Add, replace (same name) or with null remove a user of a device or a device profile. */
export function setUser(doc: ModelDoc, t: { device: string } | { profile: 'config'; id: string }, name: string, user: LocalUser | null): boolean {
  const owner = targetPath(doc, t);
  if (!owner) return false;
  // a password or key typed as text is refused: only a reference is written (decision 7)
  if (user && user.secret !== undefined && !isSecretRef(user.secret)) return false;
  // (an SSH key is a complete public key or a reference: never a private one)
  if (user && (user.sshKeys || []).some((k) => !isSecretRef(k) && publicSshKeyProblem(k) !== null)) return false;
  doc.change(
    user ? `Set user ${user.name}` : `Delete user ${name}`,
    () => {
      const lp = owner.concat('users');
      const l = doc.get(lp);
      const items = l && l.kind === 'seq' ? l.items : [];
      const k = items.findIndex((n) => n.kind === 'map' && (n.entries.get('name') || { value: { kind: 'scalar', value: null } }).value.kind === 'scalar' && String((n.entries.get('name') as { value: { value: unknown } }).value.value) === name);
      if (!user) {
        if (k >= 0) doc.removeAt(lp.concat(k));
        const after = doc.get(lp);
        if (after && after.kind === 'seq' && !after.items.length) doc.removeAt(lp);
        return;
      }
      const seq = doc.ensureSeq(lp, false, ownerOrder(owner));
      if (k >= 0) seq.items[k] = userNode(user);
      else seq.items.push(userNode(user));
    },
    { layout: false },
  );
  return true;
}

/** Add or replace (same id) a custom role, or with null delete it. False: an id of a built-in role. */
export function setRole(doc: ModelDoc, id: string, role: CustomRole | null): boolean {
  if (['admin', 'network-engineer', 'security-admin', 'operator', 'auditor', 'read-only'].indexOf(id) >= 0) return false;
  // a vendor hint that writes a secret as text is refused
  if (role && Array.from(role.hints.values()).some((h) => literalSecretIn(h, 'config').length > 0)) return false;
  doc.change(
    role ? `Set role ${role.id}` : `Delete role ${id}`,
    () => {
      const l = doc.get(['roles']);
      const items = l && l.kind === 'seq' ? l.items : [];
      const k = items.findIndex((n) => idOf(n) === id);
      if (!role) {
        if (k >= 0) doc.removeAt(['roles', k]);
        const after = doc.get(['roles']);
        if (after && after.kind === 'seq' && !after.items.length) doc.removeAt(['roles']);
        return;
      }
      const e: Array<[string, YNode]> = [['id', strNode(role.id)]];
      if (role.label) e.push(['label', strNode(role.label)]);
      if (role.description) e.push(['description', strNode(role.description)]);
      if (role.base) e.push(['base', strNode(role.base)]);
      if (role.add.length) e.push(['add', seqNode(role.add.map(strNode), true)]);
      if (role.remove.length) e.push(['remove', seqNode(role.remove.map(strNode), true)]);
      if (role.hints.size) e.push(['vendor_hints', mapNode(Array.from(role.hints, ([v, h]) => [v, strNode(h)] as [string, YNode]), true)]);
      const seq = doc.ensureSeq(['roles']);
      if (k >= 0) seq.items[k] = mapNode(e);
      else seq.items.push(mapNode(e));
    },
    { layout: false },
  );
  return true;
}
