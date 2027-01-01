/**
 * What a change of the model does: the functional part of "Compare with model…" (analysis/model-diff.ts has the model
 * part). The same analyses run on both sides and their results are compared; nothing is evaluated that NetAtlas does
 * not evaluate for one model:
 *
 *   dependencies    serviceDependencies + evaluateDependency, matched by the dependency's key. A dependency that
 *                   lost a cable on its way is no longer established, with the trace's note ("the way … is not drawn"),
 *                   listed with the removed cable (`undrawn`);
 *   configurations  each device's export tree (buildDeviceConfig), never its YAML text: where a value comes from (a
 *                   profile, the device) does not count, rows count in their order. Absent, not stated, not represented
 *                   and a written `false` are four different things. Blocked on both sides is "not comparable", never
 *                   "unchanged";
 *   findings        the warnings and errors of validation and of the consistency checks, new and resolved, matched by the
 *                   check and the objects it names.
 *
 *   weak spots      what the failure analysis finds with one loss at a time (singlePointsOfFailure, with the services),
 *                   matched by the element: the ones only one side has.
 *
 * A secret is never in the result, not even its reference: a changed one is a line with `secret: true`. Every text is
 * plain text of the models: a caller writes it as text only. Pure and deterministic: sorted by names, so the order of
 * the files does not count, and the two loaded models are only read.
 */
import { compareNames } from '../model/order';
import { isSecretName, isSecretRef } from '../model/secret-ref';
import { SERVICES } from '../model/service-registry';
import type { Device, Model } from '../model/types';
import { lostServices } from './breaks';
import { DepKind, DepState, ServiceDependency, evaluateDependency, serviceDependencies } from './dependencies';
import { DcFinding, DcObj, DcValue, DeviceConfigResult, exportDevice } from './device-config';
import { SECRET_SHOWN, holdsSecret, movedKeys } from './diff-parts';
import { WeakSpotsJob, spofCandidates } from './failure';
import type { Verdict } from './result';
import { weakElement, weakLosses } from './weak-text';

/** A validation issue or check finding, as the loader returns it (validation/reader.ts Issue). */
export interface DiffIssue {
  severity: 'error' | 'warning' | 'info';
  path: string;
  message: string;
  check?: string;
  refs?: string[];
}

/** One side: a loaded model (validation/validate.ts LoadResult has all of it). */
export interface FunctionalSide {
  model: Model;
  errors: readonly DiffIssue[];
  warnings: readonly DiffIssue[];
  findings: readonly DiffIssue[];
}

// ------------------------------------------------------------------ result types

/** A dependency on one side. */
export interface DependencySide {
  verdict: Verdict;
  /** the verdict in a word or two: "reachable", "unreachable", "valid chain" … */
  word: string;
  /** what it depends on, as the analysis says it ("gw resolves names with srv (10.0.0.53)") */
  text: string;
  /** the evaluator's reason */
  reason: string;
}

export interface DependencyDiff {
  key: string;
  kind: DepKind;
  /** "gw → msrv syslog" */
  label: string;
  /** the object it belongs to ("device:gw", "iface:pc:eth0") */
  ref: string;
  /**
   * verdict: another outcome; target: the same outcome, but what it depends on or which server answers is another;
   * added, removed: only one side has the dependency
   */
  status: 'verdict' | 'target' | 'added' | 'removed';
  before?: DependencySide;
  after?: DependencySide;
}

/** A dependency that stays available, but whose way is no longer drawn: shown with the cables that were removed. */
export interface UndrawnNote {
  key: string;
  label: string;
  /** the interface without a cable, "gw:mgmt0" */
  iface: string;
  /** the trace's note */
  text: string;
  /** the cables of that interface that only the first model has (ids) */
  links: string[];
}

/** What one side says about a configuration value. */
export interface ConfigSide {
  /**
   * value: written (`false` included); absent: the configuration has no such key; not_stated: the setting applies and
   * nobody stated it; not_represented: the model has it, the export does not carry it
   */
  state: 'value' | 'absent' | 'not_stated' | 'not_represented';
  /** the value in one line of flow style, secrets as SECRET_SHOWN; for not_represented why */
  text?: string;
}

export interface ConfigLine {
  /** the export's keys: "interfaces.Gi0/1.admin_state", "communication_matrix.fw-10.action" */
  path: string;
  /** moved: a row (or a list's entry) in another place among the others; positions from 1 in `before` / `after` */
  change: 'added' | 'removed' | 'changed' | 'moved';
  before: ConfigSide;
  after: ConfigSide;
  /** a secret changed; neither side's text has it */
  secret?: true;
}

export interface ConfigDiff {
  device: string;
  /**
   * blocked: exported before, blocked now; unblocked: the reverse; not_comparable: blocked on both sides;
   * no_config: an unmanaged switch on both sides, which has none; added, removed: only one model has the device
   */
  status: 'unchanged' | 'changed' | 'blocked' | 'unblocked' | 'not_comparable' | 'no_config' | 'added' | 'removed';
  lines: ConfigLine[];
  /** what blocks the export, per side */
  blockersBefore: DcFinding[];
  blockersAfter: DcFinding[];
  /** what the export leaves out or remarks on, on either side: a change inside it is not seen here */
  notRepresented: string[];
}

export interface FindingDiff {
  /** the check's id; none: a rule of the format */
  check?: string;
  severity: 'error' | 'warning';
  message: string;
  /** the objects it names (their refs are the ones of the side it is on) */
  refs: string[];
  path: string;
}

/** A weak spot that only one side has: an element whose loss alone takes something down. */
export interface WeakSpotDiff {
  /** "device:gw", "link:l1", "iface:sw1:po1", "domain:rack-a" */
  ref: string;
  /** "device gw", "cable l1 (r1:eth0 ↔ inet)" */
  label: string;
  /** what its loss takes down, on the side that has it */
  takes: string[];
  /** the other side has no such element: it came or went with it */
  alone: boolean;
}

export interface WeakSpots {
  added: WeakSpotDiff[];
  resolved: WeakSpotDiff[];
  /** how many both sides have (what each takes down may differ) */
  unchanged: number;
}

export interface FunctionalDiff {
  dependencies: {
    changes: DependencyDiff[];
    undrawn: UndrawnNote[];
    /** the unchanged ones, by outcome; undecided: neither side could be concluded (partial, outside the model, not determinable) */
    unchanged: { available: number; unavailable: number; undecided: number };
  };
  /** null: still being counted (WeakSpotsDiff) */
  weakSpots: WeakSpots | null;
  /** every device of either model */
  configurations: ConfigDiff[];
  findings: {
    added: FindingDiff[];
    resolved: FindingDiff[];
    /** the same check on the same objects, with another message or severity */
    changed: Array<{ before: FindingDiff; after: FindingDiff }>;
    /** how many are on both sides as they were */
    unchanged: number;
    /**
     * the sides whose consistency checks did not run: the loader runs them only on a file without format errors. With
     * any, the checks' findings are not compared (none of them is in the lists above): only the format's own rules are
     */
    checksNotRun: Array<'before' | 'after'>;
  };
  /** functional changes, and what could not be compared, for the header */
  counts: { changes: number; notComparable: number };
}

const cmp = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);
const byName = (a: string, b: string): number => compareNames(a, b) || cmp(a, b);

// ------------------------------------------------------------------ secrets

/** A text as it may be shown, and the secret it held (to compare; it never leaves this module). `key`: what it is written under, for configuration lines. */
function hide(t: string, config: boolean, key = ''): { text: string; secrets: string[] } {
  // every secret the export writes is a reference, wherever it is; free text and configuration lines may hold one
  const secret = isSecretRef(t) || holdsSecret(t, config) || (config && key !== '' && holdsSecret(key + ' ' + t, true));
  return secret ? { text: SECRET_SHOWN, secrets: [t] } : { text: t, secrets: [] };
}

/**
 * An issue as it may be shown. A passthrough key is a command's head, and its path and its message quote it: a key with a
 * secret in it ("snmp-server community x") is hidden in both. Every list of a comparison's issues goes through this.
 */
export function shownIssue<T extends { path: string; message: string }>(i: T): T {
  // (after the object's id, which may start with "x-" itself: "devices.x-lab.x-cisco.…")
  const from = i.path.indexOf('.') + 1;
  const m = /\.x-[a-z0-9-]{1,40}\./.exec(i.path.slice(from));
  if (!m) return i;
  const at = from + m.index + m[0].length;
  const key = i.path.slice(at);
  // (a key that names a secret may hold it too: "snmp-server community S3cret", with nothing that says where it starts)
  if (!holdsSecret(key, true) && !holdsSecret(key + ' x1', true) && !isSecretName(key)) return i;
  return { ...i, path: i.path.slice(0, at) + SECRET_SHOWN, message: i.message.split(key).join(SECRET_SHOWN) };
}

/** The keys whose content is configuration lines. */
const isConfigText = (key: string): boolean => key === 'passthrough' || key === 'vendor_hints';

// ------------------------------------------------------------------ service dependencies

const KIND_WORD: { [k in DepKind]: string } = { application: '', mqtt: '', dns: 'name resolution', dhcp: 'DHCP', timing: 'time source', reference: 'clock reference', proxy: 'proxy', position: 'position', syslog: 'syslog', aaa: 'AAA' };

function depLabel(d: ServiceDependency): string {
  if (d.kind === 'syslog' || d.kind === 'aaa') return `${d.consumer} → ${d.options[0].text} ${KIND_WORD[d.kind]}`;
  if (d.kind === 'dns') return `${d.consumer} ${KIND_WORD.dns}`;
  if (d.kind === 'dhcp') return `${d.consumerRef.slice('iface:'.length)} ${d.family === 6 ? 'DHCPv6' : 'DHCP'}`;
  if (d.kind === 'timing') return `${d.consumer} ${d.method === 'ptp' ? 'PTP' : 'NTP'} source`;
  if (d.kind === 'reference') return `${d.consumer} ${d.method === 'ptp' ? 'PTP' : 'NTP'} reference`;
  if (d.kind === 'position') return `${d.consumer} position`;
  return d.text;
}

function verdictWord(kind: DepKind, v: Verdict): string {
  if (v === 'indeterminate') return 'not determinable';
  if (v === 'unsupported') return 'not evaluated';
  if (v === 'beyond') return 'outside the model';
  if (kind === 'timing') return v === 'satisfied' ? 'valid chain' : v === 'partial' ? 'partly valid chain' : 'no valid chain';
  if (kind === 'dns' || kind === 'dhcp' || kind === 'reference' || kind === 'position') return v === 'satisfied' ? 'available' : v === 'partial' ? 'partly available' : 'unavailable';
  return v === 'satisfied' ? 'reachable' : v === 'partial' ? 'partly reachable' : 'unreachable';
}

interface Evaluated {
  dep: ServiceDependency;
  state: DepState;
}

function evaluated(model: Model): Map<string, Evaluated> {
  const out = new Map<string, Evaluated>();
  for (const dep of serviceDependencies(model)) out.set(dep.key, { dep, state: evaluateDependency(model, dep) });
  return out;
}

const depSide = (e: Evaluated): DependencySide => ({ verdict: e.state.verdict, word: verdictWord(e.dep.kind, e.state.verdict), text: e.dep.text, reason: e.state.text });

/** Which option answers, by what it is, not by its place in the list. */
const answeredBy = (e: Evaluated): string => (e.state.via === undefined || !e.dep.options[e.state.via] ? '' : e.dep.options[e.state.via].text);

function diffDependencies(a: Model, b: Model): FunctionalDiff['dependencies'] {
  const ea = evaluated(a);
  const eb = evaluated(b);
  const changes: DependencyDiff[] = [];
  const undrawn: UndrawnNote[] = [];
  const unchanged = { available: 0, unavailable: 0, undecided: 0 };
  // the cables only the first model has, by the interfaces at their ends
  const gone = new Map<string, string[]>();
  for (const l of a.links) {
    if (b.index.links.has(l.id)) continue;
    for (const e of [l.a, l.b]) {
      const k = e.iface === undefined ? e.device : `${e.device}:${e.iface}`;
      const at = gone.get(k);
      if (!at) gone.set(k, [l.id]);
      else if (at.indexOf(l.id) < 0) at.push(l.id);
    }
  }
  for (const key of new Set([...ea.keys(), ...eb.keys()])) {
    const x = ea.get(key);
    const y = eb.get(key);
    const dep = ((y || x) as Evaluated).dep;
    const base = { key, kind: dep.kind, label: depLabel(dep), ref: dep.consumerRef };
    if (!x || !y) {
      changes.push(x ? { ...base, status: 'removed', before: depSide(x) } : { ...base, status: 'added', after: depSide(y as Evaluated) });
      continue;
    }
    if (x.state.verdict !== y.state.verdict) changes.push({ ...base, status: 'verdict', before: depSide(x), after: depSide(y) });
    else if (x.dep.text !== y.dep.text || answeredBy(x) !== answeredBy(y)) changes.push({ ...base, status: 'target', before: depSide(x), after: depSide(y) });
    else if (x.state.verdict === 'satisfied') unchanged.available++;
    else if (x.state.verdict === 'violated') unchanged.unavailable++;
    else unchanged.undecided++;
    const had = new Set((x.state.undrawn || []).map((n) => n.iface));
    for (const n of y.state.undrawn || []) {
      if (had.has(n.iface)) continue;
      const links = (gone.get(n.iface) || []).concat(gone.get(n.iface.slice(0, n.iface.indexOf(':'))) || []);
      undrawn.push({ key, label: base.label, iface: n.iface, text: n.text, links: Array.from(new Set(links)).sort(byName) });
    }
  }
  const order: DepKind[] = ['application', 'mqtt', 'dns', 'dhcp', 'timing', 'reference', 'position', 'proxy', 'syslog', 'aaa'];
  changes.sort((p, q) => byName(p.ref, q.ref) || order.indexOf(p.kind) - order.indexOf(q.kind) || cmp(p.key, q.key));
  undrawn.sort((p, q) => byName(p.iface, q.iface) || cmp(p.key, q.key) || cmp(p.text, q.text));
  return { changes, undrawn, unchanged };
}

// ------------------------------------------------------------------ effective configuration

const isObj = (v: DcValue): v is DcObj => typeof v === 'object' && !Array.isArray(v);
const isList = (v: DcValue): v is DcValue[] => Array.isArray(v);

/** A value as one exact text, to compare (keys sorted: a mapping's key order does not count). Never shown: it has the secrets. */
function exact(v: DcValue): string {
  if (isList(v)) return '[' + v.map(exact).join(',') + ']';
  if (isObj(v)) return '{' + v.entries.map(([k, x]) => JSON.stringify(k) + ':' + exact(x)).sort().join(',') + '}';
  return JSON.stringify(v);
}

/** A text that would be ambiguous inside a flow list or mapping is quoted. */
const quoted = (t: string): string => (t === '' || /[,[\]{}"\n\r\t]|: |^ | $/.test(t) ? JSON.stringify(t) : t);

/** A value in one line of flow style, secrets hidden. */
function shown(v: DcValue, config = false, inner = false, key = ''): { text: string; secrets: string[] } {
  if (isList(v)) {
    const xs = v.map((x) => shown(x, config, true));
    return { text: '[' + xs.map((x) => x.text).join(', ') + ']', secrets: xs.flatMap((x) => x.secrets) };
  }
  if (isObj(v)) {
    const xs = v.entries.map(([k, x]) => ({ k: hide(k, config), x: shown(x, config || isConfigText(k), true, k) }));
    return { text: '{' + xs.map((e) => `${quoted(e.k.text)}: ${e.x.text}`).join(', ') + '}', secrets: xs.flatMap((e) => e.k.secrets.concat(e.x.secrets)) };
  }
  if (typeof v !== 'string') return { text: String(v), secrets: [] };
  const h = hide(v, config, key);
  return { text: inner ? quoted(h.text) : h.text, secrets: h.secrets };
}

const ABSENT: ConfigSide = { state: 'absent' };

/**
 * Lists whose order says nothing: those the export sorts itself, and `igmp_mld_snooping`, which follows the order of a
 * mapping's VLAN keys (key order never counts). Every other list is as the model wrote it.
 */
const SORTED_LISTS = new Set(['interfaces', 'routes', 'users', 'roles', 'scopes', 'reservations', 'zones', 'igmp_mld_snooping', 'neighbors', 'vlan_names', 'signal_ports']);

/** What names an entry of a list of mappings: the first of these that every entry has, no two the same. */
const NAME_KEYS: ReadonlyArray<readonly string[]> = [['id'], ['name'], ['mac'], ['address'], ['vrf', 'address'], ['host', 'protocol'], ['host', 'protocol', 'port'], ['public_key'], ['vlans'], ['network'], ['range'], ['prefix'], ['vrf', 'prefix'], ['vrf', 'prefix', 'via', 'interface'], ['host']];

const entry = (o: DcObj, key: string): DcValue | undefined => {
  const e = o.entries.find((x) => x[0] === key);
  return e ? e[1] : undefined;
};

/** The names of two lists' entries, by one rule that fits both; null: they have none. */
function names(a: DcObj[], b: DcObj[]): { a: string[]; b: string[] } | null {
  for (const keys of NAME_KEYS) {
    const of = (list: DcObj[]): string[] | null => {
      const out: string[] = [];
      for (const o of list) {
        const vs = keys.map((k) => entry(o, k));
        // (all but the last of several may be missing: a route without a VRF)
        if (keys.length === 1 && vs[0] === undefined) return null;
        if (vs.every((v) => v === undefined)) return null;
        const t = vs.filter((v): v is DcValue => v !== undefined).map((v) => shown(v));
        // an entry is never named by a secret
        if (t.some((x) => x.secrets.length)) return null;
        out.push(t.map((x) => x.text).join(' '));
      }
      return new Set(out).size === out.length ? out : null;
    };
    const na = of(a);
    const nb = na && of(b);
    if (na && nb) return { a: na, b: nb };
  }
  return null;
}

class ConfigCompare {
  readonly lines: ConfigLine[] = [];
  constructor(
    private readonly before: ConfigNotes,
    private readonly after: ConfigNotes,
  ) {}

  private side(v: DcValue | undefined, path: string, notes: ConfigNotes, config: boolean, key: string): { side: ConfigSide; secrets: string[] } {
    if (v !== undefined) {
      const s = shown(v, config, false, key);
      return { side: { state: 'value', text: s.text }, secrets: s.secrets };
    }
    if (notes.notStated.has(path)) return { side: { state: 'not_stated' }, secrets: [] };
    const why = notes.notRepresented.get(path);
    return { side: why === undefined ? ABSENT : { state: 'not_represented', text: why }, secrets: [] };
  }

  /** One line for a value that is different (or on one side only). */
  leaf(a: DcValue | undefined, b: DcValue | undefined, path: string, config = false, key = ''): void {
    const x = this.side(a, path, this.before, config, key);
    const y = this.side(b, path, this.after, config, key);
    const line: ConfigLine = { path, change: a === undefined ? 'added' : b === undefined ? 'removed' : 'changed', before: x.side, after: y.side };
    if (a !== undefined && b !== undefined && x.secrets.join('\n') !== y.secrets.join('\n')) line.secret = true;
    this.lines.push(line);
  }

  value(a: DcValue | undefined, b: DcValue | undefined, path: string, key: string, config = false): void {
    if (a === undefined && b === undefined) return;
    if (a !== undefined && b !== undefined && exact(a) === exact(b)) return;
    const some = (a !== undefined ? a : b) as DcValue;
    const other = a !== undefined ? b : undefined;
    const like = (f: (v: DcValue) => boolean): boolean => f(some) && (other === undefined || f(other));
    // a mapping: key by key (one that is there and empty is not the same as none)
    if (like(isObj)) {
      const oa = a as DcObj | undefined;
      const ob = b as DcObj | undefined;
      if ((!oa && ob && !ob.entries.length) || (!ob && oa && !oa.entries.length)) return this.leaf(a, b, path, config, key);
      const keys = Array.from(new Set([...(oa ? oa.entries : []), ...(ob ? ob.entries : [])].map((e) => e[0]))).sort(byName);
      for (const k of keys) {
        const name = hide(k, config).text;
        this.value(oa && entry(oa, k), ob && entry(ob, k), path ? `${path}.${name}` : name, k, config || isConfigText(k));
      }
      return;
    }
    const mappings = (v: DcValue): boolean => isList(v) && v.length > 0 && v.every(isObj);
    if (like(mappings)) return this.list((a || []) as DcObj[], (b || []) as DcObj[], path, SORTED_LISTS.has(key));
    this.leaf(a, b, path, config, key);
  }

  private list(a: DcObj[], b: DcObj[], path: string, sorted: boolean): void {
    const n = names(a, b);
    if (!n) return this.unnamed(a, b, path);
    const at = (name: string): string => `${path}.${name}`;
    const ia = new Map(n.a.map((x, i) => [x, i] as [string, number]));
    const ib = new Map(n.b.map((x, i) => [x, i] as [string, number]));
    const moved = sorted ? new Set<string>() : movedKeys(n.a, n.b);
    // the second list in its order, then what is only in the first
    for (const name of n.b.concat(n.a.filter((x) => !ib.has(x)))) {
      const x = ia.get(name);
      const y = ib.get(name);
      if (x === undefined || y === undefined) {
        this.leaf(x === undefined ? undefined : a[x], y === undefined ? undefined : b[y], at(name));
        continue;
      }
      if (moved.has(name)) this.lines.push({ path: at(name), change: 'moved', before: { state: 'value', text: String(x + 1) }, after: { state: 'value', text: String(y + 1) } });
      this.value(a[x], b[y], at(name), name);
    }
  }

  /** Entries without a name: the equal ones pair, the rest one by one when as many are left on both sides. */
  private unnamed(a: DcObj[], b: DcObj[], path: string): void {
    const key = (list: DcObj[]): string[] => {
      const seen = new Map<string, number>();
      return list.map((x) => {
        const t = exact(x);
        const k = (seen.get(t) || 0) + 1;
        seen.set(t, k);
        return `${k} ${t}`;
      });
    };
    const ka = key(a);
    const kb = key(b);
    const inA = new Set(ka);
    const inB = new Set(kb);
    const moved = movedKeys(ka, kb);
    const restA = ka.map((k, i) => ({ k, i })).filter((x) => !inB.has(x.k));
    const restB = kb.map((k, i) => ({ k, i })).filter((x) => !inA.has(x.k));
    ka.forEach((k, i) => {
      if (moved.has(k)) this.lines.push({ path: `${path}[${kb.indexOf(k) + 1}]`, change: 'moved', before: { state: 'value', text: String(i + 1) }, after: { state: 'value', text: String(kb.indexOf(k) + 1) } });
    });
    if (restA.length === restB.length) restB.forEach((y, j) => this.value(a[restA[j].i], b[y.i], `${path}[${y.i + 1}]`, ''));
    else {
      for (const x of restA) this.leaf(a[x.i], undefined, `${path}[${x.i + 1}]`);
      for (const y of restB) this.leaf(undefined, b[y.i], `${path}[${y.i + 1}]`);
    }
  }
}

/** What an export says about keys it does not write. */
interface ConfigNotes {
  /** the paths of the settings nobody stated */
  notStated: Set<string>;
  /** path → why */
  notRepresented: Map<string, string>;
}

/** The services whose block has a `not_stated` of its own. */
const OWN_NOTES: readonly string[] = ['vpn', 'gnss'];

function notesOf(r: DeviceConfigResult): ConfigNotes {
  const out: ConfigNotes = { notStated: new Set(), notRepresented: new Map() };
  for (const f of r.notRepresented) out.notRepresented.set(f.what, out.notRepresented.has(f.what) ? `${out.notRepresented.get(f.what)}; ${f.why}` : f.why);
  const cfg = r.config as DcObj;
  const ns = entry(cfg, 'not_stated');
  if (ns !== undefined && isObj(ns)) for (const [cat, list] of ns.entries) for (const k of isList(list) ? list : []) out.notStated.add(`settings.${cat}.${String(k)}`);
  const svc = entry(cfg, 'services');
  for (const id of OWN_NOTES) {
    const s = svc !== undefined && isObj(svc) ? entry(svc, id) : undefined;
    const vs = s !== undefined && isObj(s) ? entry(s, 'not_stated') : undefined;
    if (vs !== undefined && isList(vs)) for (const k of vs) out.notStated.add(`services.${id}.${String(k)}`);
  }
  return out;
}

/** The secrets of a device's services, which the export only reports as set. */
function serviceSecrets(dev: Device): Map<string, string> {
  const out = new Map<string, string>();
  for (const def of dev.appServices ? SERVICES : []) {
    const inst = dev.appServices ? dev.appServices.get(def.id) : undefined;
    if (!inst) continue;
    for (const p of def.params) if (p.type === 'secret' && inst.values[p.key] !== undefined) out.set(`services.${def.id}.${p.key}`, String(inst.values[p.key]));
    for (const l of def.lists || []) {
      const ps = l.params.filter((p) => p.type === 'secret');
      if (ps.length && inst.lists[l.key]) out.set(`services.${def.id}.${l.key}`, JSON.stringify(inst.lists[l.key].map((row) => ps.map((p) => row[p.key]))));
    }
  }
  return out;
}

/** The keys that `ConfigCompare` reads as notes, not as configuration. */
const NOTE_KEYS = new Set(['not_stated', 'not_represented', 'schema_version']);
function withoutNotes(o: DcObj): DcObj {
  return {
    entries: o.entries
      .filter((e) => !NOTE_KEYS.has(e[0]))
      .map(([k, v]) => {
        if (k !== 'services' || !isObj(v)) return [k, v] as [string, DcValue];
        return [k, { entries: v.entries.map(([s, x]) => [s, OWN_NOTES.indexOf(s) >= 0 && isObj(x) ? { entries: x.entries.filter((e) => e[0] !== 'not_stated') } : x] as [string, DcValue]) }] as [string, DcValue];
      }),
  };
}

function configLines(ra: DeviceConfigResult, rb: DeviceConfigResult, da: Device, db: Device): ConfigLine[] {
  const na = notesOf(ra);
  const nb = notesOf(rb);
  const c = new ConfigCompare(na, nb);
  c.value(withoutNotes(ra.config as DcObj), withoutNotes(rb.config as DcObj), '', '');
  const done = new Set(c.lines.map((l) => l.path));
  // a secret the export only reports as set
  const sa = serviceSecrets(da);
  const sb = serviceSecrets(db);
  for (const [path, v] of sa) {
    const w = sb.get(path);
    if (w === undefined || w === v || done.has(path)) continue;
    c.lines.push({ path, change: 'changed', before: { state: 'value', text: SECRET_SHOWN }, after: { state: 'value', text: SECRET_SHOWN }, secret: true });
    done.add(path);
  }
  // what a side does not state or does not represent, where the other side says something else about it
  const state = (path: string, n: ConfigNotes): ConfigSide => (n.notRepresented.has(path) ? { state: 'not_represented', text: n.notRepresented.get(path) } : n.notStated.has(path) ? { state: 'not_stated' } : ABSENT);
  // (a remark inside something that is new or gone as a whole is part of that one difference)
  const whole = new Set(c.lines.filter((l) => l.change === 'added' || l.change === 'removed').map((l) => l.path));
  const written = (path: string): boolean => {
    if (done.has(path)) return true;
    for (let i = path.indexOf('.'); i >= 0; i = path.indexOf('.', i + 1)) if (whole.has(path.slice(0, i))) return true;
    return false;
  };
  for (const path of Array.from(new Set([...na.notStated, ...nb.notStated, ...na.notRepresented.keys(), ...nb.notRepresented.keys()])).sort(byName)) {
    if (written(path)) continue;
    const x = state(path, na);
    const y = state(path, nb);
    if (x.state === y.state && x.text === y.text) continue;
    c.lines.push({ path, change: x.state === 'absent' ? 'added' : y.state === 'absent' ? 'removed' : 'changed', before: x, after: y });
  }
  return c.lines;
}

function diffConfigurations(a: FunctionalSide, b: FunctionalSide): ConfigDiff[] {
  const ia = a.model.devices.map((d) => d.id);
  const ib = b.model.devices.map((d) => d.id);
  const out: ConfigDiff[] = [];
  for (const id of Array.from(new Set(ia.concat(ib))).sort(byName)) {
    const da = a.model.index.devices.get(id);
    const db = b.model.index.devices.get(id);
    const d: ConfigDiff = { device: id, status: 'unchanged', lines: [], blockersBefore: [], blockersAfter: [], notRepresented: [] };
    out.push(d);
    if (da && db && da.unmanaged && db.unmanaged) {
      d.status = 'no_config';
      continue;
    }
    const ra = da ? exportDevice(a.model, a.errors, id) : null;
    const rb = db ? exportDevice(b.model, b.errors, id) : null;
    d.blockersBefore = ra ? ra.blockers : [];
    d.blockersAfter = rb ? rb.blockers : [];
    d.notRepresented = Array.from(new Set([...(ra ? ra.notRepresented : []), ...(rb ? rb.notRepresented : [])].map((f) => f.what))).sort(byName);
    if (!ra || !rb) d.status = ra ? 'removed' : 'added';
    else if (!ra.config || !rb.config) d.status = ra.config ? 'blocked' : rb.config ? 'unblocked' : 'not_comparable';
    else {
      d.lines = configLines(ra, rb, da as Device, db as Device);
      if (d.lines.length) d.status = 'changed';
    }
  }
  return out;
}

// ------------------------------------------------------------------ findings

const ofIssue = (i: DiffIssue): FindingDiff => {
  const f: FindingDiff = { severity: i.severity as 'error' | 'warning', message: i.message, refs: (i.refs || []).slice(), path: i.path };
  if (i.check !== undefined) f.check = i.check;
  return f;
};

/** Is a ref an entry's place in a list ("route:r1:3")? It moves when another entry is added before it. */
const placeRef = (r: string): boolean => r.indexOf('route:') === 0;

function diffFindings(a: FunctionalSide, b: FunctionalSide): FunctionalDiff['findings'] {
  // (validation/validate.ts: no check runs while the file has an error; an empty list is then no result)
  const checksNotRun = ([['before', a], ['after', b]] as Array<['before' | 'after', FunctionalSide]>).filter((x) => x[1].errors.length > 0).map((x) => x[0]);
  const list = (s: FunctionalSide): FindingDiff[] => [...s.errors, ...s.warnings, ...(checksNotRun.length ? [] : s.findings)].filter((i) => i.severity !== 'info').map(ofIssue);
  // the check and the objects it names; a rule of the format has its path, whose list places don't count
  const key = (f: FindingDiff): string =>
    f.check !== undefined ? `check\n${f.check}\n${f.refs.map((r) => (placeRef(r) ? r.slice(0, r.lastIndexOf(':')) : r)).sort().join('\n')}` : `format\n${f.path.replace(/\[[0-9]+\]/g, '[]')}`;
  const group = (l: FindingDiff[]): Map<string, FindingDiff[]> => {
    const out = new Map<string, FindingDiff[]>();
    for (const f of l) {
      const k = key(f);
      const g = out.get(k);
      if (g) g.push(f);
      else out.set(k, [f]);
    }
    return out;
  };
  const ga = group(list(a));
  const gb = group(list(b));
  const out: FunctionalDiff['findings'] = { added: [], resolved: [], changed: [], unchanged: 0, checksNotRun };
  for (const k of new Set([...ga.keys(), ...gb.keys()])) {
    const restA: FindingDiff[] = [];
    // equal ones pair first, each once
    const same = new Map<string, FindingDiff[]>();
    const text = (f: FindingDiff): string => `${f.severity}\n${f.message}`;
    for (const f of gb.get(k) || []) {
      const l = same.get(text(f));
      if (l) l.push(f);
      else same.set(text(f), [f]);
    }
    for (const f of ga.get(k) || []) {
      const l = same.get(text(f));
      if (l && l.length) {
        l.pop();
        out.unchanged++;
      } else restA.push(f);
    }
    const restB = Array.from(same.values()).flat();
    const bySay = (p: FindingDiff, q: FindingDiff): number => cmp(p.message, q.message) || cmp(p.severity, q.severity);
    restA.sort(bySay);
    restB.sort(bySay);
    // the same check on the same named objects says something else now; where only a place in a list names the object, or several are left, they are not paired
    const sure = restA.length === 1 && restB.length === 1 && restA[0].check !== undefined && !restA[0].refs.some(placeRef);
    if (sure) out.changed.push({ before: restA[0], after: restB[0] });
    else {
      out.resolved.push(...restA);
      out.added.push(...restB);
    }
  }
  const order = (p: FindingDiff, q: FindingDiff): number => cmp(p.severity, q.severity) || cmp(p.check || '', q.check || '') || byName(p.message, q.message) || cmp(p.path, q.path);
  out.added.sort(order);
  out.resolved.sort(order);
  out.changed.sort((p, q) => order(p.after, q.after));
  return out;
}

// ------------------------------------------------------------------ all of it

/** The functional differences from the model `before` to the model `after`. */
/**
 * The weak spots of both sides, compared. Each element's loss is a failure to work out, so a page does it in slices:
 * `step` until it is true, then `result` is what the comparison shows.
 */
export class WeakSpotsDiff {
  result: WeakSpots | null = null;
  private jobs: Array<{ model: Model; job: WeakSpotsJob }> = [];

  constructor(private readonly before: Model, private readonly after: Model) {}

  step(budget?: number, clock?: () => number): boolean {
    if (this.result) return true;
    const n = this.jobs.length;
    const last = n ? this.jobs[n - 1].job : null;
    if (last && !last.done) last.step(budget, clock);
    else if (n < 2) {
      const model = n ? this.after : this.before;
      this.jobs.push({ model, job: new WeakSpotsJob(model, lostServices(model)) });
    } else this.result = this.compare();
    return this.result !== null;
  }

  private compare(): WeakSpots {
    const key = (x: { kind: string; ref: string }): string => `${x.kind} ${x.ref}`;
    const only = (at: number): WeakSpotDiff[] => {
      const { model, job } = this.jobs[at];
      const other = this.jobs[1 - at];
      const has = new Set(other.job.spots.map(key));
      const there = new Set(spofCandidates(other.model).map(key));
      return job.spots
        .filter((s) => !has.has(key(s)))
        .map((s) => ({ ref: s.ref, label: weakElement(model, s), takes: weakLosses(s), alone: !there.has(key(s)) }))
        .sort((x, y) => byName(x.label, y.label));
    };
    const added = only(1);
    return { added, resolved: only(0), unchanged: this.jobs[1].job.spots.length - added.length };
  }
}

/** The comparison with its weak spots, when they were counted after the rest. */
export function withWeakSpots(d: FunctionalDiff, weakSpots: WeakSpots): FunctionalDiff {
  const was = d.weakSpots ? d.weakSpots.added.length + d.weakSpots.resolved.length : 0;
  return { ...d, weakSpots, counts: { ...d.counts, changes: d.counts.changes - was + weakSpots.added.length + weakSpots.resolved.length } };
}

/** `weakLater`: the weak spots are left out (null), for a page that counts them in slices (WeakSpotsDiff). */
export function functionalDiff(before: FunctionalSide, after: FunctionalSide, weakLater = false): FunctionalDiff {
  const safe = (s: FunctionalSide): FunctionalSide => ({ model: s.model, errors: s.errors.map(shownIssue), warnings: s.warnings.map(shownIssue), findings: s.findings.map(shownIssue) });
  const a = safe(before);
  const b = safe(after);
  const dependencies = diffDependencies(a.model, b.model);
  const configurations = diffConfigurations(a, b);
  const findings = diffFindings(a, b);
  const quiet = new Set(['unchanged', 'no_config', 'not_comparable']);
  const out: FunctionalDiff = {
    dependencies,
    weakSpots: null,
    configurations,
    findings,
    counts: {
      changes: dependencies.changes.length + configurations.filter((c) => !quiet.has(c.status)).length + findings.added.length + findings.resolved.length + findings.changed.length,
      notComparable: configurations.filter((c) => c.status === 'not_comparable').length + (findings.checksNotRun.length ? 1 : 0),
    },
  };
  if (weakLater) return out;
  const weak = new WeakSpotsDiff(a.model, b.model);
  while (!weak.step(Infinity, () => 0));
  return withWeakSpots(out, weak.result as WeakSpots);
}
