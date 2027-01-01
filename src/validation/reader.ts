/**
 * Validation plumbing: the issue type and collector, limits, id patterns, and
 * a typed reader over the parsed YAML tree that reports problems with the
 * node they concern. validate.ts holds the rules of the format itself.
 */
import { prefixText } from '../analysis/ipmath';
import { hasHostBits, parsePrefix } from '../model/ip';
import { Attrs, VLAN_MAX, VLAN_MIN } from '../model/types';
import { YMap, YNode } from '../yaml/parse';
import { MAX_DOCS, docUrlProblem } from '../model/doc-link';
import { formerOf } from '../yaml/schema';

export interface Issue {
  /** error and warning: the format's rules (validate.ts); a consistency check (analysis/checks.ts) may also report info */
  severity: 'error' | 'warning' | 'info';
  /** 1-based line in the loaded file; 0 for content created in the editor */
  line: number;
  /** human-readable location, e.g. "devices.r1.interfaces[0].ip[1]" */
  path: string;
  message: string;
  /** the YAML node the issue is about (the containing mapping for a missing key) */
  node?: YNode;
  /** the key concerned, when the issue is about a key of `node` (missing / unknown key) */
  key?: string;
  /** a kind the interface acts on: 'removed-key' (the key `key` of `node` can simply be deleted) */
  code?: 'removed-key';
  /** set for a finding of a consistency check: its id (analysis/checks.ts) */
  check?: string;
  /** a check finding: every object it concerns, as refs ("link:x", "route:d:0" …) */
  refs?: string[];
}

export interface ModelLimits {
  maxGroups: number;
  maxDevices: number;
  maxInterfacesPerDevice: number;
  maxInterfaces: number;
  maxLinks: number;
  maxNetworks: number;
  maxRelations: number;
  maxEndpoints: number;
  maxProtocols: number;
  maxGroupDepth: number;
  maxAttrs: number;
  maxLabel: number;
  maxDescription: number;
  maxErrors: number;
}

export const DEFAULT_MODEL_LIMITS: ModelLimits = {
  maxGroups: 500,
  maxDevices: 1000,
  maxInterfacesPerDevice: 512,
  maxInterfaces: 20000,
  maxLinks: 5000,
  maxNetworks: 2000,
  maxRelations: 5000,
  maxEndpoints: 64,
  maxProtocols: 200,
  maxGroupDepth: 8,
  maxAttrs: 100,
  maxLabel: 200,
  maxDescription: 4000,
  maxErrors: 200,
};

/** Entity ids: letters, digits, "_", ".", "-" (no ":" — it separates device and interface). */
export const ID_RE = /^[A-Za-z0-9_][A-Za-z0-9_.\-]{0,63}$/;
/** Interface ids additionally allow "/" (e.g. "ge-0/0/1", "Ethernet1/1"). */
export const IFACE_RE = /^[A-Za-z0-9_][A-Za-z0-9_.\-\/]{0,63}$/;

export class TooManyErrors extends Error {}

export interface At {
  key?: string;
  line?: number;
  code?: Issue['code'];
}

export class Ctx {
  errors: Issue[] = [];
  warnings: Issue[] = [];
  /** findings of the consistency checks, attached to the place they are about */
  findings: Issue[] = [];
  constructor(readonly limits: ModelLimits) {}
  private mk(severity: Issue['severity'], node: YNode, path: string, message: string, at: At): Issue {
    const is: Issue = { severity, line: at.line !== undefined ? at.line : node.line, path, message, node };
    if (at.key !== undefined) is.key = at.key;
    if (at.code !== undefined) is.code = at.code;
    return is;
  }
  error(node: YNode, path: string, message: string, at: At = {}): void {
    this.errors.push(this.mk('error', node, path, message, at));
    if (this.errors.length >= this.limits.maxErrors) throw new TooManyErrors();
  }
  warn(node: YNode, path: string, message: string, at: At = {}): void {
    if (this.warnings.length < this.limits.maxErrors) this.warnings.push(this.mk('warning', node, path, message, at));
  }
  finding(severity: Issue['severity'], node: YNode, path: string, message: string, at: At, check: string, refs: string[]): void {
    const is = this.mk(severity, node, path, message, at);
    is.check = check;
    is.refs = refs;
    this.findings.push(is);
  }
}

// --------------------------------------------------------------- utilities

function levenshtein(a: string, b: string): number {
  if (Math.abs(a.length - b.length) > 3) return 99;
  const dp: number[] = [];
  for (let j = 0; j <= b.length; j++) dp[j] = j;
  for (let i = 1; i <= a.length; i++) {
    let prev = dp[0];
    dp[0] = i;
    for (let j = 1; j <= b.length; j++) {
      const tmp = dp[j];
      dp[j] = Math.min(dp[j] + 1, dp[j - 1] + 1, prev + (a.charAt(i - 1) === b.charAt(j - 1) ? 0 : 1));
      prev = tmp;
    }
  }
  return dp[b.length];
}

/** " — did you mean "x"?" or a short list of valid options. */
export function suggest(name: string, candidates: Iterable<string>, listIfFew = 8): string {
  const all = Array.from(candidates);
  let best = '';
  let bestD = 99;
  const lname = name.toLowerCase();
  for (const c of all) {
    const d = levenshtein(lname, c.toLowerCase());
    if (d < bestD) {
      bestD = d;
      best = c;
    }
  }
  if (best && bestD <= Math.max(1, Math.min(3, Math.floor(name.length / 3)))) return ` — did you mean "${best}"?`;
  if (all.length && all.length <= listIfFew) return ` (known: ${all.join(', ')})`;
  return '';
}

/** Where an unknown key is: the kinds of mapping that have removed keys (FORMER) or common slips (ALIASES). */
export type KeyScope = 'top' | 'device' | 'interface' | 'group' | 'link' | 'linkEnd' | 'network' | 'relation' | 'relEndpoint' | 'policy' | 'nat' | 'wireless_controller';

/**
 * Slips with a known meaning: a key that other formats or the other sections use for what NetAtlas
 * calls something else. Said as "— did you mean …" (only keys that are no key of the place).
 */
const ALIASES: { [scope: string]: { [key: string]: string } } = {
  top: { name: 'did you mean "title"? (the model\'s name)', version: 'the format version is written "netatlas: 1"' },
  group: { name: 'did you mean "label"?' },
  device: { name: 'did you mean "label"? (its "id" is the identifier)' },
  interface: {
    name: 'did you mean "id"? (the interface\'s name, such as eth0, is its "id")',
    address: 'did you mean "ip"? (addresses are listed under "ip:")',
    addresses: 'did you mean "ip"? (addresses are listed under "ip:")',
    ip_address: 'did you mean "ip"? (addresses are listed under "ip:")',
  },
  link: {
    name: 'did you mean "label"?',
    ends: 'a cable\'s two ends are "a:" and "b:", each "device:interface"',
    endpoints: 'a cable\'s two ends are "a:" and "b:", each "device:interface" (relations have "endpoints:")',
  },
  network: {
    name: 'did you mean "label"?',
    prefix: 'did you mean "cidr"? (one prefix per network)',
    prefixes: 'did you mean "cidr"? (one prefix per network)',
    subnet: 'did you mean "cidr"? (one prefix per network)',
  },
  relation: {
    name: 'did you mean "label"?',
    a: 'a relation lists its ends under "endpoints:" (two or more, each "device:interface")',
    b: 'a relation lists its ends under "endpoints:" (two or more, each "device:interface")',
    ends: 'did you mean "endpoints"? (two or more, each "device:interface")',
  },
};

/**
 * A "device:interface" written with "." (or a space or "/") instead of ":": when what comes before a separator
 * is a device of the model, the hint says how to write it. '' when it is no such slip.
 */
export function endpointHint(text: string, devices: { has(id: string): boolean }): string {
  for (let i = 1; i < text.length - 1; i++) {
    const ch = text[i];
    if ((ch === '.' || ch === ' ' || ch === '/') && devices.has(text.slice(0, i))) {
      return ` — did you mean "${text.slice(0, i)}:${text.slice(i + 1)}"? (an interface is written device:interface)`;
    }
  }
  return '';
}

/**
 * A reference to a device that the model doesn't have: what is wrong and the ways out. `remove`: what can go instead
 * ("this cable"). A slip's correction (endpointHint, suggest) comes first: then nothing has to be removed.
 */
export function noDevice(id: string, devices: { has(id: string): boolean; keys(): Iterable<string> }, remove: string): string {
  const hint = endpointHint(id, devices) || suggest(id, devices.keys());
  return `there is no device "${id}"${hint || ' (deleted or renamed?)'}${hint.indexOf(' — did you mean') === 0 ? '' : `: choose another device or delete ${remove}`}`;
}

export function kindOf(n: YNode): string {
  return n.kind === 'map' ? 'a mapping' : n.kind === 'seq' ? 'a list' : n.value === null ? 'empty (null)' : 'a scalar';
}

export function get(m: YMap, key: string): YNode | undefined {
  const e = m.entries.get(key);
  return e ? e.value : undefined;
}

export function isNull(n: YNode | undefined): boolean {
  return !n || (n.kind === 'scalar' && n.value === null && !n.quoted);
}

/** Text of a scalar as written (numbers keep their spelling, e.g. "010"). */
export function scalarText(n: YNode): string | undefined {
  if (n.kind !== 'scalar' || (n.value === null && !n.quoted)) return undefined;
  return n.quoted ? String(n.value) : n.raw;
}

/** An unknown key's message lists the place's keys up to this many (an interface has 28: its keys stay listed). */
const KNOWN_LISTED = 28;

export class Reader {
  constructor(private readonly c: Ctx) {}

  map(n: YNode | undefined, path: string): YMap | null {
    if (!n) return null;
    if (n.kind !== 'map') {
      this.c.error(n, path, `expected a mapping ("key: value" lines) but found ${kindOf(n)}`);
      return null;
    }
    return n;
  }

  /** A list; a single scalar is accepted as a one-element list when `allowScalar`. */
  list(n: YNode | undefined, path: string, allowScalar = false): YNode[] {
    if (isNull(n)) return [];
    const node = n as YNode;
    if (node.kind === 'seq') return node.items;
    if (allowScalar && node.kind === 'scalar') return [node];
    this.c.error(node, path, `expected a list ("- item" lines or [a, b]) but found ${kindOf(node)}`);
    return [];
  }

  /**
   * Unknown keys are errors, except a removed key that is only ignored (FORMER with severity 'warn': a warning, code `removed-key`). What it says instead: `where` (a place's own hints), else what replaced the key
   * (FORMER, for `scope`), else the key of the same meaning (ALIASES), else the closest known key.
   */
  keys(m: YMap, allowed: string[], path: string, hint = '', where: { [key: string]: string } = {}, scope?: KeyScope): void {
    m.entries.forEach((e, k) => {
      if (allowed.indexOf(k) >= 0) return;
      const own = Object.prototype.hasOwnProperty;
      const gone = scope ? formerOf(scope, 'key', k) : undefined;
      if (gone && gone.severity === 'warn') {
        this.c.warn(m, path ? path + '.' + k : k, `"${k}" is no longer used and is ignored: delete it (${gone.now})`, { key: k, line: e.keyLine, code: 'removed-key' });
        return;
      }
      const former = gone ? gone.now : undefined;
      const alias = scope && own.call(ALIASES, scope) && own.call(ALIASES[scope], k) ? ALIASES[scope][k] : undefined;
      const instead = own.call(where, k) ? ` (${where[k]})` : former !== undefined ? ` (${former})` : alias !== undefined ? ` — ${alias}` : suggest(k, allowed, KNOWN_LISTED) + hint;
      this.c.error(m, path ? path + '.' + k : k, `unknown key "${k}"${instead}`, { key: k, line: e.keyLine });
    });
  }

  /** A whole number from `min` to `max` (a missing value: undefined; anything else is an error). */
  int(n: YNode | undefined, path: string, min: number, max: number, what: string): number | undefined {
    if (isNull(n)) return undefined;
    const node = n as YNode;
    const t = node.kind === 'scalar' ? (scalarText(node) as string) : '';
    const v = /^(0|[1-9][0-9]{0,9})$/.test(t) ? Number(t) : NaN;
    if (!(v >= min && v <= max)) {
      this.c.error(node, path, `${node.kind === 'scalar' ? `"${t}"` : kindOf(node)} is not a valid ${what}: use a whole number from ${min} to ${max}`);
      return undefined;
    }
    return v;
  }

  str(n: YNode | undefined, path: string, max: number): string | undefined {
    if (isNull(n)) return undefined;
    const node = n as YNode;
    if (node.kind !== 'scalar') {
      this.c.error(node, path, `expected a single value but found ${kindOf(node)}`);
      return undefined;
    }
    const s = scalarText(node) as string;
    if (s.length > max) {
      this.c.error(node, path, `value is ${s.length} characters long; the limit is ${max}`);
      return s.slice(0, max);
    }
    return s;
  }

  field(m: YMap, key: string, path: string, max: number): string | undefined {
    return this.str(get(m, key), path + '.' + key, max);
  }

  reqStr(m: YMap, key: string, path: string, max: number): string | undefined {
    const n = get(m, key);
    if (isNull(n)) {
      this.c.error(m, path, `missing required key "${key}"`, { key });
      return undefined;
    }
    return this.str(n, path + '.' + key, max);
  }

  id(m: YMap, path: string, re = ID_RE, what = 'id'): string | undefined {
    const v = this.reqStr(m, 'id', path, 200);
    if (v === undefined) return undefined;
    if (!re.test(v)) {
      this.c.error(
        get(m, 'id') as YNode,
        path + '.id',
        `invalid ${what} "${v}": use 1–64 characters from A–Z a–z 0–9 _ . -${re === IFACE_RE ? ' /' : ''}, starting with a letter or digit` +
          (v.indexOf(':') >= 0 ? ' (":" is reserved to separate device and interface)' : ''),
      );
      return undefined;
    }
    return v;
  }

  /** A VLAN ID: a whole number from 1 to 4094. */
  vlanId(n: YNode | undefined, path: string): number | undefined {
    if (isNull(n)) return undefined;
    const node = n as YNode;
    const t = node.kind === 'scalar' ? (scalarText(node) as string) : '';
    const v = /^[1-9][0-9]{0,3}$/.test(t) ? Number(t) : 0;
    if (v < VLAN_MIN || v > VLAN_MAX) {
      this.c.error(node, path, `${node.kind === 'scalar' ? `"${t}"` : kindOf(node)} is not a VLAN ID: use a whole number from ${VLAN_MIN} to ${VLAN_MAX}`);
      return undefined;
    }
    return v;
  }

  bool(n: YNode | undefined, path: string): boolean | undefined {
    if (isNull(n)) return undefined;
    const node = n as YNode;
    if (node.kind !== 'scalar' || typeof node.value !== 'boolean') {
      this.c.error(node, path, 'expected true or false');
      return undefined;
    }
    return node.value;
  }

  /**
   * Documentation links (`doc:`, model/doc-link.ts): one link, or a list of
   * them, each an http:, https: or file: URL, absolute or relative. A refused
   * item is an error at that item and left out; a repeated one is a warning
   * and kept once; more than MAX_DOCS is an error (the rest are left out).
   * An empty list is the same as no key. Undefined: no allowed link.
   */
  doc(m: YMap, path: string): string[] | undefined {
    const n = get(m, 'doc');
    if (isNull(n)) return undefined;
    const node = n as YNode;
    if (node.kind !== 'scalar' && node.kind !== 'seq') {
      this.c.error(node, path + '.doc', `expected a link or a list of links but found ${kindOf(node)}`);
      return undefined;
    }
    const one = node.kind === 'scalar';
    const items = one ? [node] : node.items;
    const out: string[] = [];
    items.forEach((item, j) => {
      const ipath = one ? path + '.doc' : `${path}.doc[${j}]`;
      const what = one ? 'the documentation link' : `documentation link ${j + 1}`;
      if (j === MAX_DOCS) this.c.error(item, ipath, `${what}: an object has at most ${MAX_DOCS} documentation links; this one and the ones after it are left out`);
      if (j >= MAX_DOCS) return;
      if (item.kind !== 'scalar' || isNull(item)) {
        this.c.error(item, ipath, `${what} is ${isNull(item) ? 'empty' : kindOf(item)}: write one URL per item`);
        return;
      }
      // read whole: an overlong link is refused by docUrlProblem (with its length), never kept cut short
      const s = scalarText(item) as string;
      const problem = docUrlProblem(s);
      if (problem) {
        this.c.error(item, ipath, `${what} ${problem}`);
        return;
      }
      const t = s.trim();
      const k = out.indexOf(t);
      if (k >= 0) {
        this.c.warn(item, ipath, `${what} repeats link ${items.findIndex((x) => x.kind === 'scalar' && (scalarText(x) || '').trim() === t) + 1}: it is shown once`);
        return;
      }
      out.push(t);
    });
    return out.length ? out : undefined;
  }

  /** Display-only flattening of attrs; the document keeps the full structure. */
  attrs(n: YNode | undefined, path: string): Attrs {
    const out: Attrs = [];
    if (isNull(n)) return out;
    const m = this.map(n, path);
    if (!m) return out;
    const walk = (node: YNode, prefix: string, depth: number): void => {
      if (out.length >= this.c.limits.maxAttrs) {
        this.c.error(node, path, `more than ${this.c.limits.maxAttrs} attributes`);
        return;
      }
      if (node.kind === 'scalar') {
        const s = node.quoted ? String(node.value) : node.raw;
        out.push([prefix, s.length > 500 ? s.slice(0, 500) + '…' : s]);
      } else if (node.kind === 'seq') {
        if (node.items.every((i) => i.kind === 'scalar')) {
          out.push([prefix, node.items.map((i) => (i.kind === 'scalar' ? (i.quoted ? String(i.value) : i.raw) : '')).join(', ')]);
        } else node.items.forEach((i, k) => walk(i, prefix + '[' + k + ']', depth + 1));
      } else if (depth > 4) {
        out.push([prefix, '{…}']);
      } else {
        node.entries.forEach((e, k) => walk(e.value, prefix ? prefix + '.' + k : k, depth + 1));
      }
    };
    walk(m, '', 0);
    return out;
  }
}

/**
 * A list of allowed networks (each a valid prefix, as written) as the model holds it: the networks, each once. One
 * written with host bits set is reported to `warn` and held as its network, so nothing exports an address of it in its
 * place; the file stays as written.
 */
export function allowedNetworks(written: readonly string[], warn: (message: string, k: number) => void): string[] {
  const out = new Map<string, string>();
  written.forEach((t, k) => {
    const p = parsePrefix(t);
    if (!p) return;
    const net = prefixText(p);
    const host = hasHostBits(p);
    if (host) warn(`${t} has bits set beyond /${p.prefix}: write the network, ${net}`, k);
    if (!out.has(net)) out.set(net, host ? net : t);
  });
  return Array.from(out.values());
}
