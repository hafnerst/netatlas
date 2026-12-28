/**
 * The device settings of a model (model/settings-catalog.ts, docs/FORMAT.md "Device settings"): the top-level
 * `config_profiles:`, `port_profiles:`, `custom_settings:` and `roles:`, and on devices and interfaces their
 * `profiles:`, `settings:`, `users:` and `x-<vendor>:` blocks. Every value is checked by the catalog
 * (`checkValue`): its type, range and grammar; a setting that doesn't apply to the device's class, or to the scope it
 * is written at, is an error; a secret is a reference only (a literal is an error and is not kept). Cross-checks: a
 * user's role exists, a device with users has an administrator, SSH with no user and no AAA, PortFast on a port
 * cabled to a switch or router, the management interface and VRF. Maps keyed by model text are read into `Map`s.
 * Profiles are a flat list: a profile never lists profiles.
 */
import { runtimeIpv4 } from '../model/pppoe';
import { deviceTypeLabel, withArticle } from '../model/device-types';
import { Device, Interface, Model, deviceInterfaces } from '../model/types';
import {
  AUTH_METHODS,
  BUILTIN_ROLES,
  CATEGORIES,
  CustomRole,
  CustomSettingDef,
  LocalUser,
  PERMISSION_IDS,
  SECRET_FORMS,
  SecretForm,
  SETTINGS,
  SETTINGS_CLASSES,
  SETTINGS_LIMITS,
  SETTINGS_TYPES_TEXT,
  SettingScope,
  SettingValue,
  SettingValues,
  SettingsClass,
  SettingsProfile,
  VENDOR_KEY,
  hostRows,
  lookupFor,
  VendorBlocks,
  checkValue,
  effectiveSettings,
  effectiveUsers,
  portHoldsSettings,
  roleOf,
  settingOf,
  settingsClass,
  settingsDeviceText,
  textProblems,
  dscpValues,
  parseVlanRange,
} from '../model/settings-catalog';
import { SECRET_REF_HINT, customSettingHoldsSecret, isPublicSshKey, isSecretName, isSecretRef, literalSecretIn, publicSshKeyData, publicSshKeyProblem, secretFindingText } from '../model/secret-ref';
import { YMap, YNode } from '../yaml/parse';
import { SvcDef, SvcParam, serviceDef } from '../model/service-registry';
import { paramsAt } from '../model/services';
import { sourceRows } from '../model/service-sources';
import { namedServers } from '../analysis/service-clients';
import { protocolBase } from '../model/protocols';
import { SCHEMA } from '../yaml/schema';
import { Ctx, ID_RE, Reader, allowedNetworks, get, isNull, suggest } from './reader';

/** A YAML node as plain data: scalars, arrays, and Maps for mappings (never objects: keys are model text). */
export function plain(n: YNode | undefined): unknown {
  if (!n) return undefined;
  if (n.kind === 'scalar') return n.value === null && !n.quoted ? undefined : n.quoted ? String(n.value) : n.value;
  if (n.kind === 'seq') return n.items.map(plain);
  const m = new Map<string, unknown>();
  n.entries.forEach((e, k) => m.set(k, plain(e.value)));
  return m;
}

/** The keys a place allows, with the x-<vendor> keys it writes. */
export function withVendorKeys(m: YMap, allowed: string[]): string[] {
  const extra: string[] = [];
  m.entries.forEach((_, k) => {
    if (VENDOR_KEY.test(k)) extra.push(k);
  });
  return extra.length ? allowed.concat(extra) : allowed;
}

/** The x-<vendor> blocks of a mapping: each a mapping of keys to a scalar or a list of scalars, as written (never validated, capped). */
function readVendor(r: Reader, c: Ctx, m: YMap, path: string): VendorBlocks | undefined {
  let out: VendorBlocks | undefined;
  let count = 0;
  m.entries.forEach((e, k) => {
    if (!VENDOR_KEY.test(k)) return;
    const vm = r.map(e.value, `${path}.${k}`);
    if (!vm) return;
    const block = new Map<string, string | string[]>();
    let size = 0;
    vm.entries.forEach((ve, vk) => {
      const vpath = `${path}.${k}.${vk}`;
      const items = ve.value.kind === 'seq' ? ve.value.items : [ve.value];
      if (!items.length || items.some((x) => x.kind !== 'scalar')) {
        c.error(ve.value, vpath, items.length ? 'a passthrough value is a scalar (text, a number, true or false) or a list of them' : 'the list is empty: write its values, or delete the key', { key: vk, line: ve.keyLine });
        return;
      }
      const badKey = textProblems(vk, SETTINGS_LIMITS.line).find((p) => p.severity === 'error');
      if (badKey) {
        c.error(vm, vpath, `the key ${badKey.message}`, { key: vk, line: ve.keyLine });
        return;
      }
      // (one refused item refuses the key: half a list would be another configuration)
      const values: string[] = [];
      for (const it of items) {
        const raw = it.kind === 'scalar' ? it.value : null;
        const v = raw === null ? '' : String(raw);
        if (v.length > SETTINGS_LIMITS.passthroughValue) {
          c.error(it, vpath, `is ${v.length} characters long: at most ${SETTINGS_LIMITS.passthroughValue}`);
          return;
        }
        const bad = textProblems(v, SETTINGS_LIMITS.passthroughValue, true).find((p) => p.severity === 'error');
        if (bad) {
          c.error(it, vpath, bad.message);
          return;
        }
        // never passed on: a secret written as text (the key is the command's head: "snmp-server community": "x RO")
        const found = literalSecretIn(vk + ' ' + v, 'config');
        const secretKey = isSecretName(vk) && v !== '' && !isSecretRef(v.trim()) && !isPublicSshKey(v.trim()) && typeof raw === 'string';
        if (found.length || secretKey) {
          c.error(it, vpath, found.length ? `${secretFindingText(found[0], v.indexOf('\n') >= 0)}; the passthrough value is not kept or exported` : `"${vk}" names a secret: write a reference (${SECRET_REF_HINT}), never the secret itself; the value is not kept or exported`);
          return;
        }
        size += v.length;
        values.push(v);
      }
      size += vk.length;
      const before = count;
      count += values.length;
      if (count > SETTINGS_LIMITS.passthrough) {
        if (before <= SETTINGS_LIMITS.passthrough) c.error(ve.value, vpath, `too many passthrough entries: at most ${SETTINGS_LIMITS.passthrough}`);
        return;
      }
      block.set(vk, ve.value.kind === 'seq' ? values : values[0]);
    });
    if (size > SETTINGS_LIMITS.passthroughBlock) {
      c.error(vm, `${path}.${k}`, `is ${size} characters: at most ${SETTINGS_LIMITS.passthroughBlock} per vendor block`);
      return;
    }
    if (!block.size) return;
    if (!out) out = new Map();
    out.set(k, block);
  });
  return out;
}

/** A free-text field (a description): as read, with a warning when it seems to hold a secret (never quoting it). */
function proseField(r: Reader, c: Ctx, m: YMap, key: string, path: string, max: number): string | undefined {
  const v = r.field(m, key, path, max);
  if (v === undefined) return v;
  const found = literalSecretIn(v, 'prose');
  if (found.length) c.warn(get(m, key) as YNode, `${path}.${key}`, secretFindingText(found[0], v.indexOf('\n') >= 0));
  return v;
}

/** What a place may hold: the scopes, and the device class (null: any class, as a profile). */
interface Place {
  scopes: readonly SettingScope[];
  cls: SettingsClass | null;
  /** in words, for messages ("the port profile user-port", "switch sw1") */
  what: string;
  /** the interface's own keys that hold a catalog setting (`home`) */
  homes: boolean;
}

/** `settings:` — a mapping of categories, each a mapping of names to values. */
function readValues(r: Reader, c: Ctx, n: YNode | undefined, path: string, place: Place, custom: readonly CustomSettingDef[]): SettingValues | undefined {
  if (isNull(n)) return undefined;
  const m = r.map(n, path);
  if (!m) return undefined;
  const out: SettingValues = new Map();
  const cats = CATEGORIES.map((x) => x.id as string);
  m.entries.forEach((ce, cat) => {
    const cpath = `${path}.${cat}`;
    if (cats.indexOf(cat) < 0) {
      c.error(m, cpath, `unknown settings category "${cat}"${suggest(cat, cats, 12)}`, { key: cat, line: ce.keyLine });
      return;
    }
    const cm = r.map(ce.value, cpath);
    if (!cm) return;
    cm.entries.forEach((e, name) => {
      const id = `${cat}.${name}`;
      const spath = `${path}.${id}`;
      const at = { key: name, line: e.keyLine };
      const def = settingOf(id, custom);
      if (!def) {
        const names = SETTINGS.filter((s) => s.category === cat).map((s) => s.id.slice(cat.length + 1)).concat(custom.filter((s) => s.id.indexOf(cat + '.') === 0).map((s) => s.id.slice(cat.length + 1)));
        c.error(cm, spath, `unknown setting "${id}"${cat === 'custom' ? ' (define it under custom_settings)' : suggest(name, names, 12)}`, at);
        return;
      }
      if (def.home) {
        c.error(cm, spath, `${id} is written as the ${def.scope === 'interface' ? 'interface' : 'device'}’s own "${def.home}" key, not under settings`, at);
        return;
      }
      if (place.scopes.indexOf(def.scope) < 0) {
        c.error(cm, spath, `${id} is a ${def.scope} setting: ${place.what} holds ${place.scopes.join(' and ')} settings only`, at);
        return;
      }
      if (place.cls && def.applies.indexOf(place.cls) < 0) {
        c.error(cm, spath, `${id} does not apply to ${place.what} (it applies to ${def.applies.join(', ')})`, at);
        return;
      }
      if (out.size >= SETTINGS_LIMITS.settings) {
        if (out.size === SETTINGS_LIMITS.settings) c.error(cm, spath, `too many settings: at most ${SETTINGS_LIMITS.settings}`, at);
        return;
      }
      const v = plain(e.value);
      if (v === undefined) {
        c.error(e.value, spath, `${id} has no value: write one, or delete the key (not stated)`);
        return;
      }
      const res = checkValue(def, v);
      for (const p of res.problems) (p.severity === 'error' ? c.error : c.warn).call(c, e.value, spath, `${id} ${p.message}`);
      if (res.value === undefined || res.problems.some((p) => p.severity === 'error')) return;
      const nets = def.type.kind === 'list' && def.type.item === 'cidr';
      out.set(id, nets ? allowedNetworks(res.value as string[], (message, k) => c.warn(e.value, spath, `${id} entry ${k + 1}: ${message}`)) : (res.value as SettingValue));
    });
  });
  return out.size ? out : undefined;
}

/** A list of ids, each defined (`known`), none twice, at most `max`. */
function idList(r: Reader, c: Ctx, n: YNode | undefined, path: string, known: (id: string) => boolean, what: string, max: number): string[] | undefined {
  if (isNull(n)) return undefined;
  const out: string[] = [];
  r.list(n, path, true).forEach((it, k) => {
    const v = r.str(it, `${path}[${k}]`, 64);
    if (v === undefined) return;
    if (!known(v)) c.error(it, path, `"${v}" is no ${what} of the model`);
    else if (out.indexOf(v) >= 0) c.error(it, path, `"${v}" is listed twice`);
    else if (out.length >= max) c.error(it, path, `too many profiles: at most ${max}`);
    else out.push(v);
  });
  return out.length ? out : undefined;
}

/** A user's `ssh_keys`: complete public keys as they are, or secret references. What is refused is never quoted: it may be a private key. */
function readSshKeys(r: Reader, c: Ctx, n: YNode | undefined, path: string): string[] | undefined {
  if (isNull(n)) return undefined;
  const items = r.list(n, path, true);
  if (items.length > SETTINGS_LIMITS.sshKeys) c.error(items[SETTINGS_LIMITS.sshKeys], path, `too many SSH keys: at most ${SETTINGS_LIMITS.sshKeys} per user`);
  const out: string[] = [];
  const seen = new Set<string>();
  items.slice(0, SETTINGS_LIMITS.sshKeys).forEach((it, k) => {
    const at = `${path}[${k}]`;
    const t = it.kind === 'scalar' && it.value !== null ? String(it.value).trim() : '';
    if (!isSecretRef(t)) {
      const why = publicSshKeyProblem(t);
      if (why) return c.error(it, at, `SSH key ${k + 1}: ${why}`);
    }
    const id = isSecretRef(t) ? t : publicSshKeyData(t);
    if (seen.has(id)) return c.error(it, at, `SSH key ${k + 1} is listed twice`);
    seen.add(id);
    out.push(t);
  });
  return out.length ? out : undefined;
}

/** `users:` of a device or a device profile. */
function readUsers(r: Reader, c: Ctx, n: YNode | undefined, path: string, roleKnown: (id: string) => boolean): LocalUser[] | undefined {
  if (isNull(n)) return undefined;
  const out: LocalUser[] = [];
  const items = r.list(n, path);
  if (items.length > SETTINGS_LIMITS.users) c.error(items[SETTINGS_LIMITS.users], path, `too many users: at most ${SETTINGS_LIMITS.users}`);
  items.slice(0, SETTINGS_LIMITS.users).forEach((it, k) => {
    const upath = `${path}[${k}]`;
    const m = r.map(it, upath);
    if (!m) return;
    r.keys(m, SCHEMA.localUser, upath);
    const name = r.reqStr(m, 'name', upath, 64);
    if (name === undefined) return;
    if (!/^[A-Za-z0-9_][A-Za-z0-9_.@-]{0,63}$/.test(name)) {
      c.error(get(m, 'name') as YNode, upath + '.name', `"${name}" is no user name: letters, digits, "_", ".", "@" and "-"`);
      return;
    }
    if (out.some((u) => u.name === name)) c.error(get(m, 'name') as YNode, upath + '.name', `the user "${name}" is listed twice`);
    const role = r.reqStr(m, 'role', upath, 64);
    if (role !== undefined && !roleKnown(role)) c.error(get(m, 'role') as YNode, upath + '.role', `"${role}" is no role: ${BUILTIN_ROLES.map((x) => x.id).join(', ')} or one of roles:`);
    const auth = r.field(m, 'auth', upath, 20) || 'password';
    if ((AUTH_METHODS as readonly string[]).indexOf(auth) < 0) c.error(get(m, 'auth') as YNode, upath + '.auth', `"${auth}" is no authentication method: ${AUTH_METHODS.join(', ')}`);
    const sn = get(m, 'secret');
    let secret: string | undefined;
    if (!isNull(sn)) {
      const s = sn && sn.kind === 'scalar' && sn.value !== null ? String(sn.value) : undefined;
      if (s === undefined || !isSecretRef(s.trim())) c.error(sn as YNode, upath + '.secret', `the secret must be a secret reference (${SECRET_REF_HINT}), never the password or key itself: a literal is not stored or exported`);
      else secret = s.trim();
    }
    const form = r.field(m, 'secret_form', upath, 20);
    // (the text is not quoted: it may be the password, typed into the wrong key)
    if (form !== undefined && (SECRET_FORMS as readonly string[]).indexOf(form) < 0) c.error(get(m, 'secret_form') as YNode, upath + '.secret_form', `the secret form is one of ${SECRET_FORMS.join(', ')}`);
    else if (form !== undefined && auth === 'ssh-key') c.error(get(m, 'secret_form') as YNode, upath + '.secret_form', `the user "${name}" logs in with SSH keys and has no password: delete secret_form, or write auth: password`);
    else if (form !== undefined && isNull(sn)) c.error(get(m, 'secret_form') as YNode, upath + '.secret_form', 'a secret form needs the secret whose form it is');
    const keys = readSshKeys(r, c, get(m, 'ssh_keys'), upath + '.ssh_keys');
    if (isNull(sn) && auth !== 'aaa' && !(auth === 'ssh-key' && !isNull(get(m, 'ssh_keys')))) c.warn(m, upath + '.secret', `the user "${name}" has no secret reference: its ${auth === 'ssh-key' ? 'key' : 'password'} is not stated`, { key: 'secret' });
    if (auth === 'aaa' && keys) c.warn(get(m, 'ssh_keys') as YNode, upath + '.ssh_keys', 'a user authenticated by AAA has no local SSH keys: they are not used');
    const full = proseField(r, c, m, 'full_name', upath, SETTINGS_LIMITS.line);
    const badName = full === undefined ? undefined : textProblems(full, SETTINGS_LIMITS.line).find((p) => p.severity === 'error');
    if (badName) c.error(get(m, 'full_name') as YNode, upath + '.full_name', `the full name ${badName.message}`);
    if (auth === 'aaa' && secret) c.warn(sn as YNode, upath + '.secret', 'a user authenticated by AAA has no local secret: the reference is not used');
    if (role === undefined || !roleKnown(role)) return;
    const u: LocalUser = { name, role, auth: auth as LocalUser['auth'] };
    if (secret) u.secret = secret;
    if (secret && form !== undefined && auth !== 'ssh-key' && (SECRET_FORMS as readonly string[]).indexOf(form) >= 0) u.secretForm = form as SecretForm;
    if (keys) u.sshKeys = keys;
    if (full !== undefined && full.trim() && !badName) u.fullName = full.trim();
    out.push(u);
  });
  return out.length ? out : undefined;
}

function readProfiles(r: Reader, c: Ctx, top: YMap, key: 'config_profiles' | 'port_profiles', custom: readonly CustomSettingDef[], roleKnown: (id: string) => boolean): SettingsProfile[] {
  const out: SettingsProfile[] = [];
  const items = r.list(get(top, key), key);
  if (items.length > SETTINGS_LIMITS.profiles) c.error(items[SETTINGS_LIMITS.profiles], key, `too many profiles: at most ${SETTINGS_LIMITS.profiles}`);
  const port = key === 'port_profiles';
  items.slice(0, SETTINGS_LIMITS.profiles).forEach((n, i) => {
    const path = `${key}[${i}]`;
    const m = r.map(n, path);
    if (!m) return;
    r.keys(m, withVendorKeys(m, port ? SCHEMA.portProfile : SCHEMA.configProfile), path, '', { profiles: 'profiles are a flat list: list both on the device or port instead' });
    const id = r.id(m, path, ID_RE, 'profile id');
    if (!id) return;
    const ppath = `${key}.${id}`;
    if (out.some((p) => p.id === id)) {
      c.error(get(m, 'id') as YNode, ppath + '.id', `duplicate profile id "${id}"`);
      return;
    }
    const p: SettingsProfile = { id, settings: new Map() };
    const label = r.field(m, 'label', ppath, 200);
    if (label !== undefined) p.label = label;
    const desc = proseField(r, c, m, 'description', ppath, 2000);
    if (desc !== undefined) p.description = desc;
    const vals = readValues(r, c, get(m, 'settings'), ppath + '.settings', { scopes: port ? ['interface'] : ['device', 'vlan', 'interface'], cls: null, what: `the ${port ? 'port profile' : 'profile'} ${id}`, homes: false }, custom);
    if (vals) p.settings = vals;
    if (!port) {
      const users = readUsers(r, c, get(m, 'users'), ppath + '.users', roleKnown);
      if (users) p.users = users;
    }
    const v = readVendor(r, c, m, ppath);
    if (v) p.vendor = v;
    out.push(p);
  });
  return out;
}

function readCustomSettings(r: Reader, c: Ctx, top: YMap): CustomSettingDef[] {
  const out: CustomSettingDef[] = [];
  const items = r.list(get(top, 'custom_settings'), 'custom_settings');
  if (items.length > SETTINGS_LIMITS.customSettings) c.error(items[SETTINGS_LIMITS.customSettings], 'custom_settings', `too many custom settings: at most ${SETTINGS_LIMITS.customSettings}`);
  items.slice(0, SETTINGS_LIMITS.customSettings).forEach((n, i) => {
    const path = `custom_settings[${i}]`;
    const m = r.map(n, path);
    if (!m) return;
    r.keys(m, SCHEMA.customSetting, path);
    const name = r.reqStr(m, 'id', path, 41);
    if (name === undefined) return;
    if (!/^[a-z][a-z0-9_]{0,40}$/.test(name)) {
      c.error(get(m, 'id') as YNode, path + '.id', `"${name}" is no setting name: lower-case letters, digits and "_", starting with a letter (it becomes custom.${name})`);
      return;
    }
    const id = 'custom.' + name;
    const cpath = 'custom_settings.' + name;
    if (out.some((x) => x.id === id)) {
      c.error(get(m, 'id') as YNode, cpath + '.id', `duplicate custom setting "${name}"`);
      return;
    }
    const label = r.field(m, 'label', cpath, 200) || name;
    const scope = r.field(m, 'scope', cpath, 20) || 'device';
    if (scope !== 'device' && scope !== 'interface') {
      c.error(get(m, 'scope') as YNode, cpath + '.scope', `"${scope}" is no scope: device or interface`);
      return;
    }
    const type = r.reqStr(m, 'type', cpath, 20);
    let t: CustomSettingDef['type'];
    if (type === 'bool') t = { kind: 'bool' };
    else if (type === 'text') t = { kind: 'text', text: 'line', max: SETTINGS_LIMITS.line };
    else if (type === 'secret') t = { kind: 'secret' };
    else if (type === 'number') {
      const min = r.int(get(m, 'min'), cpath + '.min', 0, 2147483647, 'minimum');
      const max = r.int(get(m, 'max'), cpath + '.max', 0, 2147483647, 'maximum');
      t = { kind: 'number', min: min === undefined ? 0 : min, max: max === undefined ? 2147483647 : max };
      if (t.min > t.max) c.error(m, cpath + '.min', `min ${t.min} is above max ${t.max}`);
    } else if (type === 'enum') {
      const values: string[] = [];
      const seen = new Set<string>();
      const items = r.list(get(m, 'values'), cpath + '.values');
      if (items.length > SETTINGS_LIMITS.enumValues) c.error(items[SETTINGS_LIMITS.enumValues], cpath + '.values', `too many values: at most ${SETTINGS_LIMITS.enumValues}`);
      items.slice(0, SETTINGS_LIMITS.enumValues).forEach((it, k) => {
        const v = r.str(it, `${cpath}.values[${k}]`, 64);
        if (v !== undefined && v.trim() && !seen.has(v.trim())) {
          seen.add(v.trim());
          values.push(v.trim());
        }
      });
      if (!values.length) {
        c.error(m, cpath + '.values', 'an enum setting needs its values', { key: 'values' });
        return;
      }
      t = { kind: 'enum', values };
    } else {
      if (type !== undefined) c.error(get(m, 'type') as YNode, cpath + '.type', `"${type}" is no custom setting type: bool, enum, number, text or secret`);
      return;
    }
    const applies: SettingsClass[] = [];
    r.list(get(m, 'applies'), cpath + '.applies', true).forEach((it, k) => {
      const v = r.str(it, `${cpath}.applies[${k}]`, 20);
      if (v === undefined) return;
      if ((SETTINGS_CLASSES as readonly string[]).indexOf(v) < 0) c.error(it, cpath + '.applies', `"${v}" is no device class: ${SETTINGS_CLASSES.join(', ')}`);
      else if (applies.indexOf(v as SettingsClass) < 0) applies.push(v as SettingsClass);
    });
    if (t.kind !== 'secret' && customSettingHoldsSecret(name, t.kind)) c.warn(get(m, 'type') as YNode, cpath + '.type', `"${name}" names a secret: give it type: secret, so it holds a reference only and is never written as text`);
    const d: CustomSettingDef = { id, label, scope, type: t, applies };
    const desc = proseField(r, c, m, 'description', cpath, 2000);
    if (desc !== undefined) d.description = desc;
    out.push(d);
  });
  return out;
}

function readRoles(r: Reader, c: Ctx, top: YMap): CustomRole[] {
  const out: CustomRole[] = [];
  const items = r.list(get(top, 'roles'), 'roles');
  if (items.length > SETTINGS_LIMITS.roles) c.error(items[SETTINGS_LIMITS.roles], 'roles', `too many roles: at most ${SETTINGS_LIMITS.roles}`);
  items.slice(0, SETTINGS_LIMITS.roles).forEach((n, i) => {
    const path = `roles[${i}]`;
    const m = r.map(n, path);
    if (!m) return;
    r.keys(m, SCHEMA.role, path);
    const id = r.id(m, path, ID_RE, 'role id');
    if (!id) return;
    const rpath = 'roles.' + id;
    if (BUILTIN_ROLES.some((b) => b.id === id)) {
      c.error(get(m, 'id') as YNode, rpath + '.id', `"${id}" is a built-in role: give a custom role an id of its own (base: ${id} starts from it)`);
      return;
    }
    if (out.some((x) => x.id === id)) {
      c.error(get(m, 'id') as YNode, rpath + '.id', `duplicate role id "${id}"`);
      return;
    }
    const role: CustomRole = { id, add: [], remove: [], hints: new Map() };
    const label = r.field(m, 'label', rpath, 200);
    if (label !== undefined) role.label = label;
    const desc = proseField(r, c, m, 'description', rpath, 2000);
    if (desc !== undefined) role.description = desc;
    const base = r.field(m, 'base', rpath, 64);
    if (base !== undefined) {
      if (!BUILTIN_ROLES.some((b) => b.id === base)) c.error(get(m, 'base') as YNode, rpath + '.base', `"${base}" is no built-in role: ${BUILTIN_ROLES.map((b) => b.id).join(', ')}`);
      else role.base = base;
    }
    for (const k of ['add', 'remove'] as const) {
      r.list(get(m, k), `${rpath}.${k}`, true).forEach((it, j) => {
        const v = r.str(it, `${rpath}.${k}[${j}]`, 64);
        if (v === undefined) return;
        if ((PERMISSION_IDS as readonly string[]).indexOf(v) < 0) c.error(it, `${rpath}.${k}`, `"${v}" is no permission${suggest(v, PERMISSION_IDS, 12)}`);
        else if (role[k].indexOf(v) < 0) role[k].push(v);
      });
    }
    const both = role.add.filter((p) => role.remove.indexOf(p) >= 0);
    if (both.length) c.error(m, rpath, `${both.join(', ')} is both added and removed`);
    const hn = get(m, 'vendor_hints');
    if (!isNull(hn)) {
      const hm = r.map(hn, rpath + '.vendor_hints');
      if (hm && hm.entries.size > SETTINGS_LIMITS.vendorHints) c.error(hm, rpath + '.vendor_hints', `too many vendor hints: at most ${SETTINGS_LIMITS.vendorHints}`);
      else if (hm)
        hm.entries.forEach((e, k) => {
          if (!/^[a-z0-9][a-z0-9-]{0,31}$/.test(k)) {
            c.error(hm, `${rpath}.vendor_hints.${k}`, `"${k}" is no vendor name: lower-case letters, digits and "-" (cisco-ios, junos)`, { key: k, line: e.keyLine });
            return;
          }
          const v = r.str(e.value, `${rpath}.vendor_hints.${k}`, 255);
          if (v === undefined) return;
          const bad = textProblems(v, 255).find((p) => p.severity === 'error');
          const found = bad ? [] : literalSecretIn(v, 'config');
          if (bad) c.error(e.value, `${rpath}.vendor_hints.${k}`, bad.message);
          else if (found.length) c.error(e.value, `${rpath}.vendor_hints.${k}`, `${secretFindingText(found[0], false)}; the hint is not kept or exported`);
          else role.hints.set(k, v);
        });
    }
    if (!role.base && !role.add.length) c.warn(m, rpath, `the role "${id}" has no permissions: give it a base or permissions to add`);
    out.push(role);
  });
  return out;
}

/** The model's own setting definitions and profiles (top level); read before the devices' settings. */
export function readSettingsTop(r: Reader, c: Ctx, top: YMap, model: Model): void {
  model.customSettings = readCustomSettings(r, c, top);
  model.roles = readRoles(r, c, top);
  const roleKnown = (id: string): boolean => !!roleOf(id, model.roles);
  model.configProfiles = readProfiles(r, c, top, 'config_profiles', model.customSettings, roleKnown);
  model.portProfiles = readProfiles(r, c, top, 'port_profiles', model.customSettings, roleKnown);
}

/** The settings keys of one interface (`profiles`, `settings`, x-<vendor>). */
function readIfaceSettings(r: Reader, c: Ctx, m: YMap, path: string, model: Model, dev: Device, iface: Interface): void {
  const cls = settingsClass(dev);
  const what = `${dev.id}:${iface.id}`;
  const pn = get(m, 'profiles');
  const sn = get(m, 'settings');
  if (!cls && (!isNull(pn) || !isNull(sn))) {
    c.error((pn || sn) as YNode, path + '.settings', dev.unmanaged ? `${dev.id} is an unmanaged switch: it has no configuration — delete its ports' profiles and settings` : `${dev.id} is no managed network device: port profiles and settings are for ${SETTINGS_TYPES_TEXT} only`);
    return;
  }
  if (cls && !portHoldsSettings(dev, iface.id) && (!isNull(pn) || !isNull(sn))) {
    c.error((isNull(sn) ? pn : sn) as YNode, path + (isNull(sn) ? '.profiles' : '.settings'), `${what} is not a management interface of ${dev.id}: only ${withArticle(deviceTypeLabel(dev.type))}’s management interfaces hold port settings and port profiles — delete them, or list "${iface.id}" under "management"`);
    return;
  }
  const profiles = idList(r, c, pn, path + '.profiles', (id) => model.portProfiles.some((p) => p.id === id), 'port profile', SETTINGS_LIMITS.profilesPerObject);
  if (profiles) iface.profiles = profiles;
  const vals = readValues(r, c, sn, path + '.settings', { scopes: ['interface'], cls, what, homes: true }, model.customSettings);
  if (vals) iface.settings = vals;
  const v = readVendor(r, c, m, path);
  if (v) iface.vendor = v;
}

/**
 * The devices' and interfaces' settings keys, after the model is built (profiles, roles and custom settings are
 * known); then the cross-checks.
 */
export function readDeviceSettings(r: Reader, c: Ctx, top: YMap, model: Model): void {
  const roleKnown = (id: string): boolean => !!roleOf(id, model.roles);
  // (a "devices" that is no list was reported when the model was read)
  const list = get(top, 'devices');
  (list && list.kind === 'seq' ? list.items : []).forEach((n, i) => {
    if (n.kind !== 'map') return;
    const idn = get(n, 'id');
    const id = idn && idn.kind === 'scalar' && idn.value !== null ? String(idn.value) : '';
    const dev = model.index.devices.get(id);
    if (!dev) return;
    const path = `devices.${id}`;
    const cls = settingsClass(dev);
    const pn = get(n, 'profiles');
    const sn = get(n, 'settings');
    const un = get(n, 'users');
    if (!cls) {
      if (!isNull(pn) || !isNull(sn) || !isNull(un)) c.error((pn || sn || un) as YNode, path, dev.unmanaged ? `${id} is an unmanaged switch: it has no configuration — delete its profiles, settings and users` : `${id} is no managed network device: profiles, settings and users are for ${SETTINGS_TYPES_TEXT} only`);
    } else {
      const profiles = idList(r, c, pn, path + '.profiles', (x) => model.configProfiles.some((p) => p.id === x), 'device profile', SETTINGS_LIMITS.profilesPerObject);
      if (profiles) dev.profiles = profiles;
      const vals = readValues(r, c, sn, path + '.settings', { scopes: ['device', 'vlan', 'interface'], cls, what: settingsDeviceText(dev), homes: false }, model.customSettings);
      if (vals) dev.settings = vals;
      const users = readUsers(r, c, un, path + '.users', roleKnown);
      if (users) dev.users = users;
    }
    const v = readVendor(r, c, n, path);
    if (v) dev.vendor = v;
    for (const key of ['interfaces', 'logical_interfaces']) {
      const list = get(n, key);
      if (!list || list.kind !== 'seq') continue;
      list.items.forEach((inode, k) => {
        if (inode.kind !== 'map') return;
        const iid = get(inode, 'id');
        const ifid = iid && iid.kind === 'scalar' && iid.value !== null ? String(iid.value) : '';
        const iface = deviceInterfaces(dev).find((x) => x.id === ifid);
        if (iface) readIfaceSettings(r, c, inode, `${path}.${key}[${k}]`, model, dev, iface);
      });
    }
    void i;
    if (cls) crossChecks(c, n, path, model, dev);
  });
}

/** Warnings and errors that need the effective values. */
function crossChecks(c: Ctx, n: YMap, path: string, model: Model, dev: Device): void {
  const eff = effectiveSettings(model, dev);
  const users = effectiveUsers(model, dev);
  const at = (get(n, 'settings') || get(n, 'profiles') || n) as YNode;
  if (users.length && !users.some((u) => {
    const role = roleOf(u.user.role, model.roles);
    return !!role && role.permissions.indexOf('users.manage') >= 0;
  }))
    c.warn((get(n, 'users') || at) as YNode, path + '.users', `${dev.id} has local users but none may manage users (an admin or security-admin): nobody could change them`);
  const ssh = eff.get('management.ssh');
  if (ssh && ssh.value === true && !users.length && !eff.has('aaa.servers')) c.warn(at, path + '.settings', `${dev.id} accepts SSH but has no local user and no AAA server: nobody can log in`);
  const mi = eff.get('management.interface');
  if (mi && !deviceInterfaces(dev).some((x) => x.id === mi.value)) c.error(at, path + '.settings', `management.interface: "${String(mi.value)}" is no interface of ${dev.id}`);
  const ls = eff.get('logging.source_interface');
  if (ls && !deviceInterfaces(dev).some((x) => x.id === ls.value)) c.error(at, path + '.settings', `logging.source_interface: "${String(ls.value)}" is no interface of ${dev.id}`);
  // on an IDS/IPS or a Security gateway management belongs on a management interface, never on a data or domain port
  for (const [id, v] of [['management.interface', mi], ['logging.source_interface', ls]] as const) if (v && deviceInterfaces(dev).some((x) => x.id === v.value) && !portHoldsSettings(dev, String(v.value))) c.warn(at, path + '.settings', `${id}: ${dev.id}:${String(v.value)} is not a management interface: management traffic would use a port of the data path — choose one listed under "management"`);
  // the hardening guides' cross-checks (it-security's HO-DS-HARDENING.md): stated values that leave a single point
  // of failure or a weak choice
  const count = (id: string): number => {
    const v = eff.get(id);
    return v && Array.isArray(v.value) ? v.value.length : 0;
  };
  for (const [id, what] of [['logging.syslog_servers', 'syslog server'], ['logging.ntp_servers', 'NTP server']] as const) if (count(id) === 1) c.warn(at, path + '.settings', `${dev.id} has one ${what} (${id}): the hardening guides ask for two, so one failure doesn't lose ${id === 'logging.ntp_servers' ? 'the time' : 'the logs'}`);
  // a server's key names one of the device's NTP keys; the one that is not there would leave the server unauthenticated
  const timeServers = eff.get('logging.ntp_servers');
  const ntpKeys = eff.get('logging.ntp_keys');
  const ids = new Set(hostRows(ntpKeys && ntpKeys.value).map((k) => k.get('id')));
  for (const row of hostRows(timeServers && timeServers.value)) if (row.has('key') && !ids.has(row.get('key'))) c.error(at, path + '.settings', `logging.ntp_servers: ${String(row.get('host'))} names the key ${String(row.get('key'))}, but ${dev.id} has no NTP key with that number (logging.ntp_keys)`);
  // an NTP service takes its time from somewhere: its stratum, its upstreams, or the servers the settings name
  const ntp = dev.appServices ? dev.appServices.get('ntp') : undefined;
  const block = get(n, 'services');
  const nm = block && block.kind === 'map' ? get(block, 'ntp') : undefined;
  if (ntp && nm && (nm.kind !== 'map' || (isNull(get(nm, 'stratum')) && isNull(get(nm, 'upstreams')))) && !namedServers(model, dev.id).some((x) => x.service === 'ntp')) {
    const def = serviceDef('ntp') as SvcDef;
    c.error(nm, `${path}.services.ntp.upstreams`, `${def.label} needs ${(def.params.find((p) => p.key === 'upstreams') as SvcParam).either || 'a stratum or an upstream server'} (or NTP servers in its settings: logging.ntp_servers)`, { key: 'upstreams' });
  }
  sourceChecks(c, at, path, model, dev);
  if (eff.has('management.enable_secret_form') && !eff.has('management.enable_secret')) c.warn(at, path + '.settings', `${dev.id} states the form of its privileged-mode secret (management.enable_secret_form), but no management.enable_secret: it has no effect`);
  // SNMP: a user's view and a trap receiver's user are rows of the same device
  const rowsOf = (id: string): Array<Map<string, unknown>> => hostRows((eff.get(id) || { value: undefined }).value);
  const views = new Set(rowsOf('snmp.views').map((x) => x.get('name')));
  const v3names = new Set(rowsOf('snmp.v3_users').map((x) => x.get('name')));
  for (const u of rowsOf('snmp.v3_users')) if (u.has('view') && !views.has(u.get('view'))) c.error(at, path + '.settings', `snmp.v3_users: ${String(u.get('name'))} is limited to the view "${String(u.get('view'))}", but ${dev.id} has no view of that name (snmp.views)`);
  for (const t of rowsOf('snmp.trap_receivers')) {
    if (!t.has('user')) continue;
    if (t.get('version') === 'v2c') c.error(at, path + '.settings', `snmp.trap_receivers: ${String(t.get('host'))} has version v2c and a user: only v3 traps are sent as a user`);
    else if (!v3names.has(t.get('user'))) c.error(at, path + '.settings', `snmp.trap_receivers: ${String(t.get('host'))} names the user "${String(t.get('user'))}", but ${dev.id} has no SNMPv3 user of that name (snmp.v3_users)`);
  }
  const order = eff.get('aaa.authentication_order');
  const servers = count('aaa.servers');
  if (order && Array.isArray(order.value) && servers) {
    const o = order.value as string[];
    if (o.indexOf('local') >= 0 && o[o.length - 1] !== 'local') c.warn(at, path + '.settings', `${dev.id}: aaa.authentication_order puts local before the AAA servers; local is the fallback, last`);
    if (o[0] !== 'local' && servers === 1) c.warn(at, path + '.settings', `${dev.id} asks one AAA server first: the hardening guides ask for two`);
  }
  // (a user that may write without privacy is the check snmpv3-write-unencrypted's to report)
  const v3 = eff.get('snmp.v3_users');
  if (v3 && Array.isArray(v3.value)) for (const row of v3.value as Array<Map<string, unknown>>) if (row instanceof Map && !row.has('priv') && row.get('access') !== 'read-write') c.warn(at, path + '.settings', `${dev.id}: the SNMPv3 user ${String(row.get('name'))} has no privacy (priv): its traffic is not encrypted`);
  const comm = eff.get('snmp.communities');
  if (comm && Array.isArray(comm.value) && (comm.value as Array<Map<string, unknown>>).some((r) => r instanceof Map && r.get('access') === 'read-write')) c.warn(at, path + '.settings', `${dev.id} has a read-write SNMPv2c community: anyone who learns it can change the configuration`);
  // QoS: a marking is in one class; the shares of the weighted queues fit the link
  const marked = new Map<number, number>();
  const shares = new Map<number, number>();
  rowsOf('qos.classes').forEach((row, k) => {
    const queue = row.get('queue') as number;
    for (const v of dscpValues(String(row.get('dscp'))) || []) {
      const other = marked.get(v);
      if (other !== undefined) c.error(at, path + '.settings', `qos.classes: DSCP ${v} is in row ${other} and in row ${k + 1}: a marking goes into one queue`);
      else marked.set(v, k + 1);
    }
    const share = row.get('share') as number | undefined;
    if (share === undefined) return;
    if (row.get('schedule') === 'strict') c.warn(at, path + '.settings', `qos.classes: row ${k + 1} is served strictly before the others: its share of ${share} % is not used`);
    else shares.set(queue, Math.max(shares.get(queue) || 0, share));
  });
  const total = Array.from(shares.values()).reduce((a, b) => a + b, 0);
  if (total > 100) c.error(at, path + '.settings', `qos.classes: the shares of the queues are ${total} % together: at most 100 %`);
  // MSTP: a VLAN is in one instance, and the VLANs of an instance share one tree, so one priority
  const inst = new Map<number, number>();
  const vprio = eff.get('l2.stp_vlan_priority');
  const prioOf = (v: number): number | undefined => {
    if (vprio && vprio.value instanceof Map) for (const [k, p] of vprio.value) {
      const x = parseVlanRange(k);
      if (x && x.from <= v && v <= x.to) return p as number;
    }
    return undefined;
  };
  for (const row of rowsOf('l2.mst_instances')) {
    const vs: number[] = [];
    for (const t of String(row.get('vlans')).split(',')) {
      const x = parseVlanRange(t.trim());
      if (x) for (let v = x.from; v <= x.to; v++) vs.push(v);
    }
    const id = row.get('id') as number;
    const twice = vs.find((v) => inst.has(v));
    if (twice !== undefined) c.error(at, path + '.settings', `l2.mst_instances: VLAN ${twice} is in instance ${inst.get(twice)} and in instance ${id}: a VLAN is in one of them`);
    for (const v of vs) inst.set(v, id);
    if (new Set(vs.map(prioOf)).size > 1) c.warn(at, path + '.settings', `l2.mst_instances: the VLANs of instance ${id} have different priorities (l2.stp_vlan_priority): an instance has one spanning tree, so one priority`);
  }
  const park = eff.get('l2.unused_ports_vlan');
  if (park && park.value === 1) c.warn(at, path + '.settings', `${dev.id}: l2.unused_ports_vlan is VLAN 1, the default VLAN: park unused ports in a VLAN of their own`);
  const mv = eff.get('management.vrf');
  if (mv && !deviceInterfaces(dev).some((x) => x.vrf === mv.value)) c.warn(at, path + '.settings', `management.vrf: no interface of ${dev.id} is in the VRF "${String(mv.value)}"`);
  // (the management interface says the VRF too: a stated one that differs is a contradiction)
  const mif = mi ? deviceInterfaces(dev).find((x) => x.id === mi.value) : undefined;
  if (mv && mif && mif.vrf !== mv.value) c.warn(at, path + '.settings', `management.vrf is "${String(mv.value)}", but the management interface ${mif.id} is in ${mif.vrf ? `the VRF "${mif.vrf}"` : 'no VRF'}: write the interface's VRF, or choose an interface of that VRF`);
  // PortFast on a port cabled to a switch or a router (an uplink): a loop is not blocked at once
  for (const iface of dev.interfaces) {
    const pf = effectiveSettings(model, dev, iface.id).get('l2.portfast');
    if (!pf || pf.value !== true) continue;
    const link = model.links.find((l) => (l.a.device === dev.id && l.a.iface === iface.id) || (l.b.device === dev.id && l.b.iface === iface.id));
    if (!link) continue;
    const far = link.a.device === dev.id && link.a.iface === iface.id ? link.b.device : link.a.device;
    const fd = model.index.devices.get(far);
    const fc = fd ? settingsClass(fd) : null;
    // (an appliance's or an access point's port is an edge port like a host's: it runs no spanning tree)
    if (fd && fc && fc !== 'appliance' && fc !== 'appliance_l3') c.warn(at, path + '.settings', `${dev.id}:${iface.id} has PortFast (${pf.origin.kind === 'port-profile' ? 'port profile ' + pf.origin.profile : pf.origin.kind === 'profile' ? 'profile ' + pf.origin.profile : 'set here'}) but is cabled to the ${settingsDeviceText(fd)}: an uplink is no edge port`);
  }
}

/** The source interfaces and VRFs of `management.sources` and of the AAA servers' rows (model/service-sources.ts). */
function sourceChecks(c: Ctx, at: YNode, path: string, model: Model, dev: Device): void {
  const ports = deviceInterfaces(dev);
  const look = lookupFor(model, { ...dev, interfaces: ports });
  const rows = sourceRows(look).map((row) => ({ row, what: `management.sources: ${String(row.get('service'))}` }));
  for (const x of rows) if (!x.row.has('interface') && !x.row.has('vrf')) c.error(at, path + '.settings', `${x.what} names neither an interface nor a VRF`);
  const servers = look('aaa.servers');
  if (Array.isArray(servers)) for (const row of servers as unknown[]) if (row instanceof Map) rows.push({ row, what: `aaa.servers: ${String(row.get('host'))}` });
  for (const { row, what } of rows) {
    const id = row.get('interface');
    const vrf = row.get('vrf');
    const p = ports.find((x) => x.id === id);
    if (id !== undefined && !p) c.error(at, path + '.settings', `${what}: "${String(id)}" is no interface of ${dev.id}`);
    if (p && !p.addresses.length && !runtimeIpv4(p) && !p.ipv6) c.warn(at, path + '.settings', `${what}: ${dev.id}:${p.id} has no address to send from`);
    if (p && !portHoldsSettings(dev, p.id)) c.warn(at, path + '.settings', `${what}: ${dev.id}:${p.id} is not a management interface: management traffic would use a port of the data path — choose one listed under "management"`);
    if (p && vrf !== undefined && p.vrf !== vrf) c.warn(at, path + '.settings', `${what}: the VRF is "${String(vrf)}", but ${dev.id}:${p.id} is in ${p.vrf ? `the VRF "${p.vrf}"` : 'no VRF'}`);
    else if (!p && vrf !== undefined && !ports.some((x) => x.vrf === vrf)) c.warn(at, path + '.settings', `${what}: no interface of ${dev.id} is in the VRF "${String(vrf)}"`);
  }
  const log = look('logging.source_interface');
  const own = sourceRows(look).find((r) => r.get('service') === 'syslog');
  if (log !== undefined && own && own.get('interface') !== log) c.warn(at, path + '.settings', `management.sources has its own row for syslog: logging.source_interface (${String(log)}) is not used`);
}

/**
 * A relation's secret-typed endpoint parameters (a routing protocol's `auth-key`, model/services.ts): a reference only.
 * A literal is an error and is taken out of the relation's attributes, so nothing uses or exports it.
 */
export function checkRelationSecrets(r: Reader, c: Ctx, top: YMap, model: Model): void {
  void r;
  const nodes = new Map<string, YMap>();
  const list = get(top, 'relations');
  if (list && list.kind === 'seq')
    for (const n of list.items) {
      if (n.kind !== 'map') continue;
      const idn = get(n, 'id');
      if (idn && idn.kind === 'scalar' && idn.value !== null) nodes.set(String(idn.value), n);
    }
  for (const rel of model.relations) {
    const def = model.services.get(protocolBase(model.protocols, rel.protocol));
    if (!def) continue;
    const secrets = paramsAt(def, 'endpoint').filter((p) => p.type === 'secret').map((p) => p.key);
    if (!secrets.length) continue;
    const keep = rel.attrs.filter(([k, v]) => {
      const base = k.split('.')[0];
      if (secrets.indexOf(base) < 0 || isSecretRef(String(v).trim())) return true;
      const node = nodes.get(rel.id);
      c.error((node && (get(node, 'attrs') as YNode)) || (node as YNode) || top, `relations.${rel.id}.attrs.${k}`, `${base} must be a secret reference (vault:<path>, env:<name> …), never the secret itself: a literal is not stored or exported`);
      return false;
    });
    if (keep.length !== rel.attrs.length) rel.attrs = keep;
  }
}
