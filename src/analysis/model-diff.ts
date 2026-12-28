/**
 * The model differences between two loaded models: what was edited, object by object, never as text. What the edits
 * do (services, device configurations, findings) is the functional half, beside this module.
 *
 * It compares the parsed trees the loader returns (validation/validate.ts loadModel), not the typed models: the
 * trees hold every key of the format as the person wrote it, also what an invalid file gets wrong, and nothing that
 * NetAtlas adds (defaults, derived values). A new key of the format is compared without a change here.
 *
 *   - Formatting, comments, quoting, flow or block style and the order of keys make no difference. Neither do the
 *     spellings the loader reads alike: one value or a list of one, an empty list or no key, `sw1:eth0` or
 *     `{device: sw1, interface: eth0}`. A default written out IS a difference: the file now states it.
 *   - Objects are matched by their id (or name, see LISTS), whatever their order. The rows of a ruleset are matched
 *     by id in order: the first matching row decides, so a moved row is a difference. Every other list is one value.
 *   - A new id is a removed and an added object. Only when the two are equal in everything but the id, and no other
 *     object is, are they called a probable rename.
 *   - `layout`, `views` and `show_attrs` change only what is drawn: they are listed apart (`display`).
 *   - No secret and no secret reference is in the result (diff-parts.ts): only that it changed.
 *
 * Deterministic: sorted by section and name, with no line numbers and no file names. Pure, DOM-free. `analysis/` may
 * import neither `validation/` nor `yaml/`, so the caller loads the files and the tree's type is stated here.
 */
import { compareNames } from '../model/order';
import { normalizeProtocol } from '../model/protocols';
import { secureValueShown } from '../model/gnss';
import { publicSshKeyProblem } from '../model/secret-ref';
import { SECRET_FORMS, settingOf } from '../model/settings-catalog';
import type { Model } from '../model/types';
import { SECRET_SHOWN, holdsSecret, isSecretKey, movedKeys, shownText } from './diff-parts';

// ------------------------------------------------------------ what goes in

/** A parsed YAML node, as far as the comparison reads it (yaml/parse.ts YNode is one). */
export type TreeNode =
  | { kind: 'scalar'; value: string | number | boolean | null; raw: string; quoted: boolean }
  | { kind: 'seq'; items: TreeNode[] }
  | { kind: 'map'; entries: Map<string, { value: TreeNode }> };

export interface LoadedIssue {
  severity: 'error' | 'warning' | 'info';
  line: number;
  path: string;
  message: string;
  check?: string;
  refs?: string[];
}

/** A loaded file (validation/validate.ts LoadResult is one). */
export interface LoadedModel {
  model: Model | null;
  root: TreeNode | null;
  errors: LoadedIssue[];
  warnings: LoadedIssue[];
  findings: LoadedIssue[];
}

// ------------------------------------------------------------ what comes out

export type Side = 'before' | 'after';

/** Why two files can't be compared: a side that is no NetAtlas model (a syntax error, no `netatlas: 1`, too many errors). */
export interface NotComparable {
  side: Side;
  /** 1-based; 0 when it is about no line */
  line: number;
  message: string;
}

/** One field that differs. */
export interface FieldDiff {
  /** its key path in the object, as the file writes it ("settings.logging.syslog_servers") */
  path: string;
  change: 'added' | 'removed' | 'changed';
  /** the values as one text each; absent when the side has none. A secret in them reads SECRET_SHOWN */
  before?: string;
  after?: string;
  /** a secret in the value differs. When `before` and `after` read the same, nothing else does: say "secret changed" */
  secret: boolean;
}

/** `moved`: only its place in an ordered list changed. A row that moved and changed is `changed`, with `moved`. */
export type ObjectChange = 'added' | 'removed' | 'changed' | 'moved';

/** One object that differs. */
export interface ObjectDiff {
  /** what it is, in words: "device", "cable", "interface", "rule" … */
  kind: string;
  /** its id or name, unique among its siblings of the same kind; '' for the model itself and the checks */
  id: string;
  change: ObjectChange;
  /** a short description: a cable's ends, a relation's protocol and ends, a device's type and label; '' without one */
  about: string;
  /** the fields that differ (`changed` only) */
  fields: FieldDiff[];
  /** the objects in it that differ: a device's interfaces, rules, routes … */
  children: ObjectDiff[];
  /** its place in the ordered list, from 1, when it moved */
  moved?: { from: number; to: number };
  /** on an added object: the removed one it equals in everything but the id */
  renamedFrom?: string;
  /** on a removed object: the added one */
  renamedTo?: string;
  /** what to select in the diagram on each side: its own ref, or that of the object it is in; absent: not in that side's model */
  ref: { before?: string; after?: string };
}

export interface ModelDiff {
  objects: ObjectDiff[];
  /** `layout`, `views`, `show_attrs`: shown folded, as "Layout and views" */
  display: ObjectDiff[];
}

// ------------------------------------------------------------ comparing

/** Why the two can't be compared; empty: they can. Errors of validation don't stand in the way. */
export function notComparable(before: LoadedModel, after: LoadedModel): NotComparable[] {
  const out: NotComparable[] = [];
  const look = (side: Side, x: LoadedModel): void => {
    if (!x.model || !x.root) {
      const last = x.errors[x.errors.length - 1];
      // (a stopped load has its reason last, after the errors it counted)
      out.push({ side, line: last ? last.line : 0, message: last ? shownProblem(last.message) : 'this file is no NetAtlas model' });
      return;
    }
    const version = x.errors.find((e) => e.path === 'netatlas');
    if (version) out.push({ side, line: version.line, message: version.message });
  };
  look('before', before);
  look('after', after);
  return out;
}

/** A syntax error as it may be shown: the one about a repeated key quotes it, and a passthrough key can hold a secret. */
function shownProblem(message: string): string {
  const quote = 'duplicate key "';
  const i = message.indexOf(quote);
  if (i < 0) return message;
  const key = message.slice(i + quote.length, message.lastIndexOf('"'));
  return holdsSecret(key, true) ? message.split(key).join(SECRET_SHOWN) : message;
}

/** The model differences from `before` to `after`. Throws when they can't be compared: ask `notComparable` first. */
export function modelDiff(before: LoadedModel, after: LoadedModel): ModelDiff {
  if (notComparable(before, after).length) throw new Error('these files can’t be compared');
  const c: Cx = { before: before.model as Model, after: after.model as Model, secretKeys: new Set() };
  const a = canonMap(before.root);
  const b = canonMap(after.root);
  for (const t of [a, b]) declaredSecrets(t, c.secretKeys);
  const objects: ObjectDiff[] = [];
  const display: ObjectDiff[] = [];
  const topFields = (keys: (k: string) => boolean): FieldDiff[] => {
    const only = (t: CMap): CMap => new Map(Array.from(t).filter(([k]) => keys(k)));
    return diffMap(only(a), only(b), '', c, { ref: {} }).fields;
  };
  const single = (kind: string, fields: FieldDiff[]): ObjectDiff[] => (fields.length ? [{ kind, id: '', change: 'changed', about: '', fields, children: [], ref: {} }] : []);
  const known = new Set(SECTIONS.map((s) => s.key).concat(['checks', 'layout', 'views', 'show_attrs']));
  objects.push(...single('model', topFields((k) => !known.has(k))));
  for (const s of SECTIONS) objects.push(...diffList(a.get(s.key), b.get(s.key), s, s.key, c, { ref: {} }));
  objects.push(...single('checks', topFields((k) => k === 'checks')));
  display.push(...single('layout', topFields((k) => k === 'layout' || k === 'show_attrs')));
  display.push(...diffList(a.get('views'), b.get('views'), VIEWS, 'views', c, { ref: {} }));
  return { objects, display };
}

/** How many differences a list holds: each added or removed object, each changed field and each move counts one. */
export function countDifferences(objects: readonly ObjectDiff[]): number {
  let n = 0;
  for (const o of objects) n += o.change === 'added' || o.change === 'removed' ? 1 : o.fields.length + (o.moved ? 1 : 0) + countDifferences(o.children);
  return n;
}

/** A field's difference in words, after its path: "10G → 25G", "added: 10G", "secret changed". One wording for every reader. */
export function fieldText(f: FieldDiff): string {
  const only = f.before === SECRET_SHOWN || f.after === SECRET_SHOWN;
  if (f.change !== 'changed') return only ? 'secret ' + f.change : f.change + ': ' + (f.change === 'added' ? f.after : f.before);
  if (f.before === f.after) return 'secret changed';
  return `${f.before} → ${f.after}` + (f.secret && !only ? ' (secret changed)' : '');
}

// ------------------------------------------------------------ the lists of objects

interface ListDef {
  key: string;
  kind: string;
  /** the key that names an entry; a function: its natural name */
  by: string;
  /** the order of the entries means something: a moved one is a difference */
  ordered?: boolean;
  /** the prefix of its ref in the diagram */
  ref?: string;
}

/** The top-level lists, in the order the differences are shown. */
const SECTIONS: readonly ListDef[] = [
  { key: 'devices', kind: 'device', by: 'id', ref: 'device:' },
  { key: 'links', kind: 'cable', by: 'id', ref: 'link:' },
  { key: 'interconnects', kind: 'interconnect', by: 'id', ref: 'interconnect:' },
  { key: 'networks', kind: 'network', by: 'id', ref: 'network:' },
  { key: 'relations', kind: 'relation', by: 'id', ref: 'relation:' },
  { key: 'groups', kind: 'group', by: 'id', ref: 'group:' },
  { key: 'config_profiles', kind: 'device profile', by: 'id' },
  { key: 'port_profiles', kind: 'port profile', by: 'id' },
  { key: 'custom_settings', kind: 'custom setting', by: 'id' },
  { key: 'roles', kind: 'role', by: 'id' },
  { key: 'hosts', kind: 'host', by: 'name' },
  { key: 'protocols', kind: 'protocol', by: 'id' },
  { key: 'demands', kind: 'demand', by: 'id' },
  { key: 'failure_domains', kind: 'failure domain', by: 'id' },
  { key: 'expectations', kind: 'expectation', by: 'id' },
  { key: 'experiments', kind: 'experiment', by: 'id' },
];
const VIEWS: ListDef = { key: 'views', kind: 'saved view', by: 'id' };

/** The lists inside an object whose entries are objects too, by their place (entries of the lists above them as `[]`). */
const LISTS: ReadonlyMap<string, ListDef> = new Map(
  (
    [
      ['devices[].interfaces', 'interface', 'id', 'iface'],
      ['devices[].logical_interfaces', 'logical interface', 'id', 'iface'],
      ['devices[].routes', 'route', 'route'],
      ['devices[].vrfs', 'VRF', 'name'],
      ['devices[].users', 'user', 'name'],
      ['devices[].dns_names', 'DNS name', 'name'],
      ['devices[].communication_matrix', 'rule', 'id', 'ordered'],
      ['devices[].nat_rules', 'NAT rule', 'id', 'ordered'],
      ['devices[].policy.zones', 'zone', 'name'],
      ['devices[].policy.filter_groups', 'filter group', 'name'],
      ['devices[].services.applications', 'application', 'id'],
      ['devices[].services.wireless.networks', 'Wi-Fi network', 'id'],
      ['devices[].services.vpn.wireguard.peers', 'WireGuard peer', 'name'],
      ['devices[].services.vpn.ipsec.peers', 'IPsec peer', 'name'],
      ['devices[].services.separation.domains', 'security domain', 'name'],
      ['devices[].services.separation.rules', 'transfer rule', 'id', 'ordered'],
      ['devices[].services.separation.profiles', 'transfer profile', 'id'],
      ['devices[].services.hypervisor.vswitches', 'virtual switch', 'name'],
      ['devices[].services.hypervisor.vswitches[].port_groups', 'port group', 'name'],
      ['devices[].services.container_engine.networks', 'container network', 'name'],
      ['devices[].services.dhcp.scopes', 'DHCP scope', 'network'],
      ['devices[].services.dns.zones', 'DNS zone', 'name'],
      ['config_profiles[].users', 'user', 'name'],
      ['protocols[].params', 'parameter', 'key'],
      ['experiments[].actions', 'action', 'id'],
      ['experiments[].observe', 'observation', 'id'],
    ] as Array<[string, string, string, string?]>
  ).map(([at, kind, by, more]) => [at, { key: at, kind, by, ...(more === 'ordered' ? { ordered: true } : more ? { ref: more } : {}) }]),
);

/** Mappings that only hold keys: one that is not there is the same as an empty one, and each key is a field. */
const HOLDERS = /(^|\.)(services|protocols|settings|settings\.[^.[]+|attrs|simulation|checks|layout|physical|logical|manual)$/;
/** Whose keys switch something on by being there, with nothing under them: `protocols: {ospf: }`. */
const SWITCHED = /(^|\.)(services|protocols)$/;
/** Free text keyed by commands or vendors: configuration lines. */
const CONFIG = /(^|\.)(x-[^.]*|vendor_hints)$/;

// ------------------------------------------------------------ one spelling of a value

/** A value with one spelling: text, a list, or a mapping. Compared, never shown: it holds the secrets. */
type CNode = string | CNode[] | CMap;
type CMap = Map<string, CNode>;

/** Where a node is: its key path, with `[]` for an entry of a list of objects. */
function canon(n: TreeNode, at: string): CNode | undefined {
  if (n.kind === 'scalar') {
    if (n.value === null && !n.quoted) return undefined;
    const text = n.quoted || typeof n.value === 'boolean' ? String(n.value) : n.raw;
    return at === 'relations[].protocol' || at === 'protocols[].id' ? normalizeProtocol(text) : text;
  }
  if (n.kind === 'seq') {
    const items = n.items.map((x) => canon(x, at + '[]') ?? '');
    const inSettings = /(^|\.)settings\.[^[]*$/.test(at);
    // (an empty list of a setting is a value: it overrides a profile's)
    if (!items.length) return inSettings ? items : undefined;
    return items;
  }
  const end = at === 'links[].a' || at === 'links[].b' || at === 'relations[].endpoints[]';
  const row = at === 'devices[].communication_matrix[]' || at === 'devices[].nat_rules[]';
  const m: CMap = new Map();
  n.entries.forEach((e, k) => {
    let v = canon(e.value, at ? at + '.' + k : k);
    if (v === undefined && SWITCHED.test(at) && e.value.kind === 'scalar') v = new Map();
    // (an empty cell of a ruleset is the same as none)
    if (v === undefined || (row && typeof v === 'string' && v.trim() === '')) return;
    m.set(k, v);
  });
  if (end && typeof m.get('device') === 'string') {
    const iface = m.get('interface');
    const text = m.get('device') + (typeof iface === 'string' ? ':' + iface : '');
    m.delete('device');
    m.delete('interface');
    if (!m.size) return text;
    m.set('port', text);
  }
  return m;
}

function canonMap(n: TreeNode | null): CMap {
  const c = n ? canon(n, '') : undefined;
  return c instanceof Map ? c : new Map();
}

/** A value's identity: equal texts, equal values. One value and a list of just it are equal; key order never counts. */
function identity(v: CNode | undefined, skip?: string): string {
  if (v === undefined) return '';
  if (typeof v === 'string') return JSON.stringify(v);
  if (Array.isArray(v)) return v.length === 1 && typeof v[0] === 'string' ? JSON.stringify(v[0]) : '[' + v.map((x) => identity(x)).join(',') + ']';
  const keys = Array.from(v.keys()).filter((k) => k !== skip).sort();
  return '{' + keys.map((k) => JSON.stringify(k) + ':' + identity(v.get(k))).join(',') + '}';
}

// ------------------------------------------------------------ showing a value

interface Cx {
  before: Model;
  after: Model;
  /** the keys the models themselves declare to be secrets: a protocol's parameter, a custom setting */
  secretKeys: Set<string>;
}

/** The keys a model declares as secrets, whatever their name. */
function declaredSecrets(t: CMap, out: Set<string>): void {
  const each = (v: CNode | undefined, f: (m: CMap) => void): void => {
    if (Array.isArray(v)) for (const x of v) if (x instanceof Map) f(x);
  };
  const add = (m: CMap, key: string, prefix = ''): void => {
    const k = m.get(key);
    if (m.get('type') === 'secret' && typeof k === 'string') out.add(prefix + k);
  };
  each(t.get('protocols'), (p) => each(p.get('params'), (m) => add(m, 'key')));
  each(t.get('custom_settings'), (m) => add(m, 'id', 'custom.'));
}

/**
 * Is a value a secret by the key it is written under? A setting the catalog (or the model) defines is one when its type
 * says so, whatever its name; its name decides only when the value isn't one its type takes (a hash pasted into
 * `users.password_hash`), and for every other key.
 */
function secretUnder(at: string, key: string, v: CNode, c: Cx): boolean {
  // (written nested, `settings: {users: {password_min_length: 14}}`: the id is the category and the name)
  const id = /(?:^|\.)settings\.([^.]+\.[^.]+)$/.exec(at);
  // (what a password's reference holds, never the password; a text that is none of the forms may be one)
  if (key === 'secret_form' && /(^|\.)users\[\]\.secret_form$/.test(at)) return !(typeof v === 'string' && (SECRET_FORMS as readonly string[]).indexOf(v) >= 0);
  // (the military signal of a GNSS receiver: a key gets pasted into the field beside its own)
  const military = /(?:^|\.)services\.gnss\.secure(?:\.(.+))?$/.exec(at);
  if (military) return military[1] === undefined ? !(v instanceof Map) : !(typeof v === 'string' && secureValueShown(military[1], v));
  // (a PPPoE login: its password gets pasted into the fields beside its own)
  if (/(^|\.)interfaces\[\]\.pppoe\.|(^|\.)pppoe\.(username|password|service_name)$/.test(at)) return !/(^|\.)services\./.test(at);
  // (a public key is shown; anything else written there may be a private key or a password)
  if (/(^|\.)users\[\]\.ssh_keys$/.test(at)) return typeof v === 'string' && publicSshKeyProblem(v) !== null;
  if (c.secretKeys.has(key) || (id && c.secretKeys.has(id[1]))) return true;
  // (a table's column says itself whether it holds a secret: `ca` does, an NTP server's `key` is the number of one)
  const cell = /(?:^|\.)settings\.([^.]+\.[^.]+)\.([^.]+)$/.exec(at);
  const table = cell ? settingOf(cell[1], c.before.customSettings.concat(c.after.customSettings)) : undefined;
  const col = table && table.type.kind === 'table' && cell ? table.type.columns.find((x) => x.id === cell[2]) : undefined;
  if (col && col.type === 'secret') return true;
  if (col && col.type === 'number') return !(typeof v === 'string' && /^[0-9]{1,5}$/.test(v)) && isSecretKey(key);
  const def = id ? settingOf(id[1], c.before.customSettings.concat(c.after.customSettings)) : undefined;
  if (!def) return isSecretKey(key);
  const t = def.type;
  if (t.kind === 'secret') return true;
  // (their entries are judged one by one, a table's by its columns)
  if (t.kind === 'list' || t.kind === 'table') return typeof v === 'string' && isSecretKey(key);
  const fits = typeof v === 'string' && (t.kind === 'bool' ? v === 'true' || v === 'false' : t.kind === 'number' ? /^-?[0-9]{1,15}$/.test(v) : t.kind === 'enum' && t.values.indexOf(v) >= 0);
  return !fits && isSecretKey(key);
}

/**
 * A value as one text without its secrets, which go to `secrets` (compared, never shown). `at` is its key path; what
 * is under a secret key is a secret as a whole.
 */
function show(v: CNode, at: string, key: string, c: Cx, secrets: string[], inside = false, config = CONFIG.test(at)): string {
  // (ids stand as keys in these two: a device called key-server is no secret)
  const plainKeys = /^(layout|checks)(\.|$)/.test(at) || (key === 'key' && /params/.test(at));
  if (!plainKeys && secretUnder(at, key, v, c)) {
    secrets.push(identity(v));
    return SECRET_SHOWN;
  }
  if (typeof v === 'string') {
    // (`key` was judged above; as part of a configuration line it can give the value away)
    const t = plainKeys ? v : shownText('', config ? key + ' ' + v : v, config);
    if (t === SECRET_SHOWN) {
      secrets.push(identity(v));
      return t;
    }
    return inside ? quoted(v) : v;
  }
  if (Array.isArray(v)) return '[' + v.map((x) => show(x, at, '', c, secrets, true, config)).join(', ') + ']';
  const keys = Array.from(v.keys()).sort(compareNames);
  return (
    '{' +
    keys
      .map((k) => {
        const text = show(v.get(k) as CNode, at + '.' + k, k, c, secrets, true, config || CONFIG.test(at + '.' + k));
        return `${shownKey(k, config, secrets)}: ${text}`;
      })
      .join(', ') +
    '}'
  );
}

/** A key as shown: in a passthrough block it is the start of a command, which may hold the secret itself. */
function shownKey(k: string, config: boolean, secrets: string[]): string {
  if (!holdsSecret(k, config)) return k;
  secrets.push(k);
  return SECRET_SHOWN;
}

/** A text inside a list or mapping: quoted when it would read as more than one value. */
function quoted(t: string): string {
  return t === '' || t !== t.trim() || /[,[\]{}"\n\r\t]|: /.test(t) ? JSON.stringify(t) : t;
}

// ------------------------------------------------------------ comparing objects

interface Parent {
  /** the ref of the object it is in, per side */
  ref: { before?: string; after?: string };
  /** the device it is in */
  device?: string;
}

function field(path: string, at: string, key: string, a: CNode | undefined, b: CNode | undefined, c: Cx, config: boolean): FieldDiff {
  const sa: string[] = [];
  const sb: string[] = [];
  const before = a === undefined ? undefined : show(a, at, key, c, sa, false, config);
  const after = b === undefined ? undefined : show(b, at, key, c, sb, false, config);
  return {
    path,
    change: a === undefined ? 'added' : b === undefined ? 'removed' : 'changed',
    ...(before !== undefined ? { before } : {}),
    ...(after !== undefined ? { after } : {}),
    secret: JSON.stringify(sa) !== JSON.stringify(sb),
  };
}

/** Two mappings: the fields that differ, and the objects in them that do. `at` is where they are, `path` the fields' prefix. */
function diffMap(a: CMap, b: CMap, at: string, c: Cx, parent: Parent, path = '', skip?: string): { fields: FieldDiff[]; children: ObjectDiff[] } {
  const fields: FieldDiff[] = [];
  const children: ObjectDiff[] = [];
  const config = CONFIG.test(at);
  for (const k of Array.from(new Set([...a.keys(), ...b.keys()])).sort(compareNames)) {
    if (k === skip) continue;
    const va = a.get(k);
    const vb = b.get(k);
    if (identity(va) === identity(vb)) continue;
    const kat = at ? at + '.' + k : k;
    const kpath = (path ? path + '.' : '') + shownKey(k, config, []);
    const def = LISTS.get(kat);
    const list = (v: CNode | undefined): boolean => v === undefined || Array.isArray(v);
    if (def && list(va) && list(vb)) {
      children.push(...diffList(va, vb, def, kat, c, parent));
      continue;
    }
    const holder = HOLDERS.test(kat);
    const under = (v: CNode | undefined): CMap | null => (v instanceof Map ? v : v === undefined && holder ? new Map() : null);
    const ma = under(va);
    const mb = under(vb);
    // (what is under a secret key is one secret)
    if (ma && mb && (/^layout/.test(kat) || !secretUnder(kat, k, (va || vb) as CNode, c))) {
      const d = diffMap(ma, mb, kat, c, parent, kpath);
      fields.push(...d.fields);
      children.push(...d.children);
      continue;
    }
    fields.push(field(kpath, kat, k, va, vb, c, config || CONFIG.test(kat)));
  }
  return { fields, children };
}

interface Entry {
  name: string;
  value: CNode;
  /** from 1 */
  place: number;
}

/**
 * The entries of a list with a name each, unique in the list. An entry without one (a row not numbered yet) is named
 * by its content, so that it matches an equal one; a repeated name (an error of the file) gets a number.
 */
function entries(v: CNode | undefined, def: ListDef, extended: ReadonlySet<string>): Entry[] {
  const seen = new Map<string, number>();
  return (Array.isArray(v) ? v : []).map((value, i) => {
    let name = '';
    if (value instanceof Map) {
      if (def.by === 'route') {
        name = routeName(value);
        if (extended.has(name)) name += routeWay(value);
      } else {
        const id = value.get(def.by);
        if (typeof id === 'string') name = id;
      }
    }
    if (name === '') name = NO_NAME + identity(value);
    const n = (seen.get(name) || 0) + 1;
    seen.set(name, n);
    return { name: n > 1 ? `${name} (${n})` : name, value, place: i + 1 };
  });
}

/** Marks a name made of an entry's content (never shown: U+0000 can't be in a parsed file's id). */
const NO_NAME = '\u0000';

/** A route has no id: its destination and VRF name it, and its way where several lead there. */
function routeName(r: CMap): string {
  const prefix = r.get('prefix');
  const vrf = r.get('vrf');
  return typeof prefix === 'string' ? prefix + (typeof vrf === 'string' ? ' in VRF ' + vrf : '') : '';
}

function routeWay(r: CMap): string {
  const via = r.get('via');
  const iface = r.get('interface');
  return (typeof via === 'string' ? ' via ' + via : '') + (typeof iface === 'string' ? ' on ' + iface : '') + (r.get('blackhole') === 'true' ? ' blackhole' : '');
}

/** The destinations with several routes on either side: there the next hop is part of the name. */
function severalWays(lists: ReadonlyArray<CNode | undefined>): Set<string> {
  const out = new Set<string>();
  for (const v of lists) {
    const seen = new Set<string>();
    for (const r of Array.isArray(v) ? v : []) {
      const n = r instanceof Map ? routeName(r) : '';
      if (seen.has(n)) out.add(n);
      seen.add(n);
    }
  }
  return out;
}

function diffList(a: CNode | undefined, b: CNode | undefined, def: ListDef, at: string, c: Cx, parent: Parent): ObjectDiff[] {
  const several = def.by === 'route' ? severalWays([a, b]) : new Set<string>();
  const ea = entries(a, def, several);
  const eb = entries(b, def, several);
  const inA = new Map(ea.map((e) => [e.name, e] as [string, Entry]));
  const inB = new Map(eb.map((e) => [e.name, e] as [string, Entry]));
  const moved = def.ordered ? movedKeys(ea.map((e) => e.name), eb.map((e) => e.name)) : new Set<string>();
  const removed = ea.filter((e) => !inB.has(e.name));
  const added = eb.filter((e) => !inA.has(e.name));
  const renames = probableRenames(removed, added, def);
  const eat = at + '[]';
  const one = (e: Entry, change: ObjectChange, old?: Entry): ObjectDiff => {
    const unnamed = e.name.charAt(0) === NO_NAME;
    const id = unnamed ? `${e.place} (no ${def.by === 'name' ? 'name' : 'id'})` : e.name;
    const own = (side: Side): string | undefined => (side === 'before' ? change !== 'added' : change !== 'removed') && !unnamed ? ownRef(c[side], def, id, parent) : undefined;
    const before = own('before') || parent.ref.before;
    const after = own('after') || parent.ref.after;
    return {
      kind: def.kind,
      id,
      change,
      about: about(e.value, def, c),
      fields: [],
      children: [],
      ...(old && moved.has(e.name) ? { moved: { from: old.place, to: e.place } } : {}),
      ref: { ...(before ? { before } : {}), ...(after ? { after } : {}) },
    };
  };
  const out: ObjectDiff[] = [];
  for (const e of eb) {
    const old = inA.get(e.name);
    if (!old) {
      const from = renames.get(e.name);
      out.push({ ...one(e, 'added'), ...(from !== undefined ? { renamedFrom: from } : {}) });
      continue;
    }
    const o = one(e, 'changed', old);
    if (identity(old.value) !== identity(e.value)) {
      if (old.value instanceof Map && e.value instanceof Map) {
        const here: Parent = { ref: o.ref, device: def.key === 'devices' ? o.id : parent.device };
        const d = diffMap(old.value, e.value, eat, c, here, '', def.by);
        o.fields = d.fields;
        o.children = d.children;
      } else o.fields = [field('', eat, '', old.value, e.value, c, false)];
    } else if (o.moved) o.change = 'moved';
    else continue;
    out.push(o);
  }
  const back = new Map(Array.from(renames, ([to, from]) => [from, to] as [string, string]));
  for (const e of removed) {
    const to = back.get(e.name);
    out.push({ ...one(e, 'removed'), ...(to !== undefined ? { renamedTo: to } : {}) });
  }
  // the rows of an ordered list keep the order of the new one, then the removed ones; everything else goes by name
  return def.ordered ? out : out.sort((x, y) => compareNames(x.id, y.id));
}

/** Added name -> removed name, where the two are equal in everything but the name and nothing else is equal to them. */
function probableRenames(removed: readonly Entry[], added: readonly Entry[], def: ListDef): Map<string, string> {
  const out = new Map<string, string>();
  if (def.by === 'route' || !removed.length || !added.length) return out;
  const by = (list: readonly Entry[]): Map<string, string[]> => {
    const m = new Map<string, string[]>();
    for (const e of list) {
      // (an entry that is nothing but its name equals every other such entry: no hint)
      if (e.name.charAt(0) === NO_NAME || !(e.value instanceof Map) || e.value.size < 2) continue;
      const k = identity(e.value, def.by);
      const l = m.get(k);
      if (l) l.push(e.name);
      else m.set(k, [e.name]);
    }
    return m;
  };
  const gone = by(removed);
  by(added).forEach((names, k) => {
    const from = gone.get(k);
    if (from && from.length === 1 && names.length === 1) out.set(names[0], from[0]);
  });
  return out;
}

/** An object's own ref in the diagram, when that side's model has it (a refused object is in the file only). */
function ownRef(m: Model, def: ListDef, id: string, parent: Parent): string | undefined {
  const x = m.index;
  switch (def.ref) {
    case 'device:':
      return x.devices.has(id) ? def.ref + id : undefined;
    case 'link:':
      return x.links.has(id) ? def.ref + id : undefined;
    case 'interconnect:':
      return x.interconnects.has(id) ? def.ref + id : undefined;
    case 'network:':
      return x.networks.has(id) ? def.ref + id : undefined;
    case 'relation:':
      return x.relations.has(id) ? def.ref + id : undefined;
    case 'group:':
      return x.groups.has(id) ? def.ref + id : undefined;
    case 'iface': {
      const k = (parent.device || '') + ':' + id;
      return x.interfaces.has(k) || x.opaquePorts.has(k) ? 'iface:' + k : undefined;
    }
  }
  return undefined;
}

/** A few words that say which object it is, without its secrets. */
function about(v: CNode, def: ListDef, c: Cx): string {
  if (!(v instanceof Map)) return '';
  const t = (k: string): string => {
    const x = v.get(k);
    return x === undefined ? '' : show(x, def.key + '[].' + k, k, c, []);
  };
  const end = (k: string): string => {
    const x = v.get(k);
    const port = x instanceof Map ? x.get('port') : x;
    return typeof port === 'string' ? shownText('', port) : '?';
  };
  switch (def.key) {
    case 'links':
      return `${end('a')} – ${end('b')}`;
    case 'relations': {
      const eps = v.get('endpoints');
      const ends = Array.isArray(eps) ? eps.map((e) => (typeof e === 'string' ? shownText('', e) : '?')) : [];
      return [t('protocol'), ends.join(' – ')].filter((x) => x !== '').join(' ');
    }
    case 'networks':
      return t('cidr');
    case 'hosts':
      return t('ip');
    default:
      return [t('type'), t('label')].filter((x) => x !== '').join(', ');
  }
}
