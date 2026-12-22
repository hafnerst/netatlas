/**
 * The one converter from the earlier rule forms to the rulesets
 * (model/ruleset.ts): a device's `policy.default` and `policy.rules`, a
 * firewall's `simulation.allow`, and the NAT service's `rules`. Validation
 * reads an earlier file through it (the engine sees rows only), and the
 * Convert action writes what it returns — never a second reading.
 *
 * Each earlier item becomes rows and a status:
 *   exact   the rows decide what the item decided (a rule with several
 *           sources, destinations or interfaces becomes several consecutive
 *           rows: the same first match);
 *   review  the rows can't be exact (a device that takes its address at
 *           runtime, a rule by interface and zone at once, a NAT rule of every
 *           protocol, an address the rows can't name): they are proposed, with
 *           the reason, and are not evaluated until the user accepts them.
 *
 * Nothing is dropped or reordered silently. Ids are given in order after
 * the model's highest (`firstIds`), so the same file always converts to the
 * same rows. Pure.
 */

import { parseAddress, parsePrefix } from './ip';
import { RulesetKind, RulesetRow, nextIds, parsePortsCell } from './ruleset';

/** A rule of the earlier `policy.rules`, as read. */
export interface LegacyRule {
  name?: string;
  action: 'permit' | 'deny';
  source: string[];
  destination: string[];
  proto: 'any' | 'tcp' | 'udp' | 'icmp';
  sport?: string;
  dport?: string;
  in: string[];
  out: string[];
  fromZone?: string;
  toZone?: string;
  line: number;
}

/** A rule of the NAT service's earlier `rules`, as read. */
export interface LegacyNatRule {
  type?: string;
  source?: string;
  to?: string;
  port?: number;
  toPort?: number;
  protocol?: string;
  line: number;
}

/** A model reference as the converter needs it. */
export interface Resolved {
  kind: 'device' | 'interface' | 'network';
  /** its written addresses as host prefixes (/32, /128), or a network's cidr */
  prefixes: string[];
  /** it takes an address at runtime (DHCP, SLAAC) the rows can't name */
  runtime: boolean;
}

export interface MigrateCtx {
  device: string;
  /** the device answers denied traffic with a reject (a firewall's deny_action / default_action: reject) */
  reject: boolean;
  /** a spec that names a model object (device, device:interface, network), or null */
  resolve(spec: string): Resolved | null;
  /** the network whose cidr is exactly this prefix, or null */
  networkFor(prefix: string): string | null;
  /** the device owning an address, or null */
  ownerOf(addr: string): string | null;
  /** the NAT service's outside interfaces' written IPv4 addresses; does one of them take its address at runtime */
  outsideAddrs: string[];
  outsideRuntime: boolean;
  /** the NAT service's inside interfaces */
  inside: string[];
  /** the inside interface whose subnet holds an address, or null */
  insideFor(addr: string): string | null;
}

export interface MigrationItem {
  /** where it was ("policy.rules[1]", "services.nat.rules[0]", "simulation.allow") */
  from: string;
  /** what it was, in words */
  was: string;
  status: 'exact' | 'review';
  /** why a review item can't be exact */
  why?: string;
  rows: RulesetRow[];
  line: number;
}

/** The group every converted row belongs to: bound to every interface, inbound (the earlier rules were evaluated once per forwarded packet). */
export const LEGACY_GROUP = 'all';
export const LEGACY_GROUP_DEF = { name: LEGACY_GROUP, bind: [{ at: 'ANY', dir: 'in' as const }] };

/** The most rows one earlier rule may become (sources × destinations × interfaces × families); more: a review item. */
const MAX_ROWS = 256;

interface Side {
  ip: string;
  host: string;
  version?: 4 | 6;
}

/** One spec as row cells: its prefixes (a model object's addresses), or why it can't be named. */
function sideOf(spec: string, ctx: MigrateCtx): { sides: Side[] } | { why: string } {
  const t = spec.trim();
  if (t === '' || t.toLowerCase() === 'any') return { sides: [{ ip: 'ANY', host: 'ANY' }] };
  const p = parsePrefix(t, false);
  if (p) {
    const text = t.indexOf('/') >= 0 ? t : `${t}/${p.version === 4 ? 32 : 128}`;
    return { sides: [{ ip: text, host: ctx.networkFor(text) || t, version: p.version }] };
  }
  const r = ctx.resolve(t);
  if (!r) return { why: `"${t}" is no address, device, interface or network of the model` };
  if (r.runtime) return { why: `${t} takes an address at runtime (DHCP or SLAAC): a row needs its address written` };
  if (!r.prefixes.length) return { why: `${t} has no address the rows could name` };
  return { sides: r.prefixes.map((x) => ({ ip: x, host: t, version: (parsePrefix(x) as { version: 4 | 6 }).version })) };
}

/** A port spec as cells: itself when the contract takes it, else its items one by one (a list with a range). */
function portCells(spec: string | undefined): string[] {
  if (spec === undefined || spec.trim() === '') return ['ANY'];
  const t = spec.trim();
  if (!('problem' in parsePortsCell(t))) return [t];
  return t
    .split(',')
    .map((x) => x.trim())
    .filter((x) => x !== '');
}

function rulesetIds(kind: RulesetKind, existing: string[], n: number): string[] {
  return nextIds(kind, existing, n);
}

/** In words: "permit tcp 10.0.0.0/8 → web dport 443 (in lan)". */
export function legacyRuleText(r: LegacyRule): string {
  const ends = `${r.source.length ? r.source.join(', ') : 'any'} → ${r.destination.length ? r.destination.join(', ') : 'any'}`;
  const ports = [r.sport ? 'sport ' + r.sport : '', r.dport ? 'dport ' + r.dport : ''].filter((x) => x).join(' ');
  const where = [r.in.length ? 'in ' + r.in.join(',') : '', r.out.length ? 'out ' + r.out.join(',') : '', r.fromZone ? 'from zone ' + r.fromZone : '', r.toZone ? 'to zone ' + r.toZone : ''].filter((x) => x).join(', ');
  return `${r.name ? r.name + ': ' : ''}${r.action} ${r.proto === 'any' ? '' : r.proto + ' '}${ends}${ports ? ' ' + ports : ''}${where ? ` (${where})` : ''}`;
}

/**
 * The earlier policy rules as communication-matrix rows, one item per rule, in order. `ids`: the model's row ids so
 * far (the new ones are appended to it).
 */
export function migratePolicyRules(rules: LegacyRule[], ctx: MigrateCtx, ids: string[]): MigrationItem[] {
  return rules.map((r, k) => {
    const item: MigrationItem = { from: `policy.rules[${k}]`, was: legacyRuleText(r), status: 'exact', rows: [], line: r.line };
    const review = (why: string): void => {
      item.status = 'review';
      item.why = item.why ? item.why + '; ' + why : why;
    };
    const srcs: Side[] = [];
    const dsts: Side[] = [];
    for (const [specs, out] of [[r.source, srcs], [r.destination, dsts]] as Array<[string[], Side[]]>) {
      for (const s of specs.length ? specs : ['any']) {
        const x = sideOf(s, ctx);
        if ('why' in x) review(x.why);
        else out.push(...x.sides);
      }
    }
    if ((r.in.length && r.fromZone) || (r.out.length && r.toZone)) review('it names an interface and a zone on one side; a row has one ingress and one egress');
    const ins = r.fromZone ? [r.fromZone] : r.in.length ? r.in : ['ANY'];
    const outs = r.toZone ? [r.toZone] : r.out.length ? r.out : ['ANY'];
    const sports = r.proto === 'tcp' || r.proto === 'udp' ? portCells(r.sport) : [''];
    const dports = r.proto === 'tcp' || r.proto === 'udp' ? portCells(r.dport) : [''];
    const action = r.action === 'permit' ? 'ACCEPT' : ctx.reject ? 'REJECT' : 'DENY';
    const rows: RulesetRow[] = [];
    for (const s of srcs.length ? srcs : [{ ip: '', host: '' } as Side])
      for (const d of dsts.length ? dsts : [{ ip: '', host: '' } as Side]) {
        // (a source and a destination of different IP versions can never meet: no row)
        if (s.version && d.version && s.version !== d.version) continue;
        const families: string[] = r.proto !== 'any' ? [r.proto.toUpperCase()] : s.version || d.version ? ['IPV' + (s.version || d.version)] : ['IPV4', 'IPV6'];
        for (const pt of families)
          for (const i of ins)
            for (const o of outs)
              for (const sp of sports)
                for (const dp of dports) {
                  const row: RulesetRow = { 's-host': s.host, 's-ip': s.ip, 's-port': sp, 'd-host': d.host, 'd-ip': d.ip, 'd-port': dp, 'p-type': pt, dir: 'UNI', action, ingress: i, egress: o, description: r.name || `rule ${k + 1}`, 'filter-group': LEGACY_GROUP };
                  if (pt === 'ICMP') {
                    row['p-option-type'] = 'ANY';
                    row['p-option-code'] = 'ANY';
                  }
                  if (pt !== 'TCP' && pt !== 'UDP') {
                    row['s-port'] = '';
                    row['d-port'] = '';
                  }
                  rows.push(row);
                }
      }
    if (rows.length > MAX_ROWS) {
      review(`it would become ${rows.length} rows`);
      rows.length = MAX_ROWS;
    }
    const fresh = rulesetIds('communication_matrix', ids, rows.length);
    rows.forEach((x, j) => {
      x.id = fresh[j];
      ids.push(fresh[j]);
    });
    item.rows = rows;
    return item;
  });
}

/** A firewall's earlier `allow` list ("tcp/22, udp/53, icmp, any") as rows from anywhere to anywhere. */
export function migrateAllow(text: string, ctx: MigrateCtx, ids: string[], line: number): MigrationItem {
  const item: MigrationItem = { from: 'simulation.allow', was: `allow ${text}`, status: 'exact', rows: [], line };
  const rows: RulesetRow[] = [];
  const base = { 's-host': 'ANY', 's-ip': 'ANY', 'd-host': 'ANY', 'd-ip': 'ANY', dir: 'UNI', action: 'ACCEPT', ingress: 'ANY', egress: 'ANY', description: `allow list of ${ctx.device}`, 'filter-group': LEGACY_GROUP };
  for (const raw of text.split(/[,\s]+/).filter((x) => x)) {
    const x = raw.toLowerCase();
    if (x === 'none') continue;
    if (x === 'any') rows.push({ ...base, 'p-type': 'IPV4' }, { ...base, 'p-type': 'IPV6' });
    else if (x === 'icmp') rows.push({ ...base, 'p-type': 'ICMP', 'p-option-type': 'ANY', 'p-option-code': 'ANY' });
    else {
      const m = /^(tcp|udp)\/([0-9]{1,5}(?:-[0-9]{1,5})?)$/.exec(x);
      if (m && !('problem' in parsePortsCell(m[2]))) rows.push({ ...base, 'p-type': m[1].toUpperCase(), 's-port': 'ANY', 'd-port': m[2] });
      else {
        item.status = 'review';
        item.why = `"${raw}" is no entry the rows can take`;
      }
    }
  }
  const fresh = rulesetIds('communication_matrix', ids, rows.length);
  rows.forEach((x, j) => {
    x.id = fresh[j];
    ids.push(fresh[j]);
  });
  item.rows = rows;
  return item;
}

/** The NAT service's earlier rules as NAT rows, one item per rule, in order. */
export function migrateNatRules(rules: LegacyNatRule[], ctx: MigrateCtx, ids: string[]): MigrationItem[] {
  return rules.map((r, k) => {
    const type = (r.type || '').toLowerCase();
    const item: MigrationItem = { from: `services.nat.rules[${k}]`, was: `${type || '?'}${r.source ? ' ' + r.source : ''}${r.protocol ? ' ' + r.protocol : ''}${r.port !== undefined ? '/' + r.port : ''}${r.to ? ' → ' + r.to : ''}${r.toPort !== undefined ? ':' + r.toPort : ''}`, status: 'exact', rows: [], line: r.line };
    const review = (why: string): void => {
      item.status = 'review';
      item.why = item.why ? item.why + '; ' + why : why;
    };
    const rows: RulesetRow[] = [];
    const outside = ctx.outsideAddrs.length === 1 && !ctx.outsideRuntime ? ctx.outsideAddrs[0] : '';
    if (type === 'dnat') {
      if (!outside) review(ctx.outsideRuntime ? 'the outside interface takes its address at runtime: nat-ip must be written' : ctx.outsideAddrs.length ? 'the outside has several addresses: choose the nat-ip' : 'the outside interface has no IPv4 address for nat-ip');
      const to = r.to || '';
      const iface = ctx.inside.length === 1 ? ctx.inside[0] : (to && ctx.insideFor(to)) || '';
      if (!iface) review('no inside interface holds the translated address: choose the network-interface');
      rows.push({ 'nat-type': 'DNAT', 's-host': 'ANY', 'd-host': (to && ctx.ownerOf(to)) || to, 'nat-ip': outside, 'translation-ip': to, 'p-type': (r.protocol || '').toUpperCase(), 'nat-port': r.port !== undefined ? String(r.port) : '', 'translation-port': r.toPort !== undefined ? String(r.toPort) : r.port !== undefined ? String(r.port) : '', 'network-interface': iface });
    } else if (type === 'pat' || type === 'snat') {
      // the earlier source NAT translated every protocol; the rows name TCP and UDP: always a review item
      review('the earlier rule translated every protocol; NAT rows are TCP or UDP (ICMP and others are no longer translated)');
      const src = r.source && r.source !== 'any' ? r.source : '';
      const p = src ? parsePrefix(src, false) : null;
      const single = !!p && (src.indexOf('/') < 0 || p.prefix === (p.version === 4 ? 32 : 128));
      const net = src && !single ? ctx.networkFor(src) : null;
      if (!src) review('it translated any source: name the inside network in s-host');
      else if (!single && !net) review(`no network of the model is ${src}: name one in s-host`);
      if (type === 'snat' && !single) review('a source NAT of a whole range kept the ports; with a network in s-host the rows allocate ports (PAT)');
      const to = r.to || outside;
      if (!to) review('the outside address is not known: write translation-ip');
      for (const iface of ctx.inside.length ? ctx.inside : [''])
        for (const pt of ['TCP', 'UDP'])
          rows.push({ 'nat-type': 'SNAT', 's-host': net || src, 'd-host': 'ANY', 'nat-ip': single && p ? (src.indexOf('/') >= 0 ? src.slice(0, src.indexOf('/')) : src) : '', 'translation-ip': to, 'p-type': pt, 'network-interface': iface });
    } else review(`"${type}" is no NAT rule type`);
    // (an address the contract can't take: IPv6, or none)
    for (const x of rows) for (const key of ['nat-ip', 'translation-ip']) if (x[key] && !(parseAddress(x[key] as string) || { version: 0 }).version) review(`${key} "${x[key]}" is no address`);
    const fresh = rulesetIds('nat_rules', ids, rows.length);
    rows.forEach((x, j) => {
      x.id = fresh[j];
      ids.push(fresh[j]);
    });
    item.rows = rows;
    return item;
  });
}
