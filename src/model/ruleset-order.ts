/**
 * What taking an imported file's row order does to a ruleset (model/ruleset-import-plan.ts): where each rule goes, which
 * rules move, and which pairs may then be decided differently (the first matching row decides). Pure: rows in, rows out.
 *
 * The pairs are a warning, not an evaluation: two rows are named when nothing in their cells rules out that one packet
 * matches both, and they say something else about it. Zones, interfaces and filter groups are not compared.
 */
import { parsePrefix, prefixContains } from './ip';
import { RulesetKind, RulesetRow, canonicalCell, cellText, matchingGaps, parsePortsCell, PortsCell } from './ruleset';

/** A row of the result: a row the device has (`at`, its index now) or a new one (`added`, its index among the appended). */
export type OrderRef = { at: number } | { added: number };

/**
 * The result's order when the file's is taken. The rows the file places (`placed`: its own line order) stand in that order;
 * a row the file does not place stays right after the placed row it follows now, and one with none before it stays first.
 */
export function fileOrderRefs(count: number, deleted: ReadonlySet<number>, placed: ReadonlyArray<OrderRef>): OrderRef[] {
  const inFile = new Set<number>();
  for (const p of placed) if ('at' in p) inFile.add(p.at);
  const after = new Map<number, OrderRef[]>();
  const first: OrderRef[] = [];
  let anchor: number | null = null;
  for (let k = 0; k < count; k++) {
    if (deleted.has(k)) continue;
    if (inFile.has(k)) anchor = k;
    else if (anchor === null) first.push({ at: k });
    else (after.get(anchor) || after.set(anchor, []).get(anchor)!).push({ at: k });
  }
  const out = first.slice();
  for (const p of placed) {
    if ('at' in p && deleted.has(p.at)) continue;
    out.push(p);
    if ('at' in p) out.push(...(after.get(p.at) || []));
  }
  return out;
}

/** The order without the file's: the device's rows as they are (less the deleted), then the new ones. */
export function keptOrderRefs(count: number, deleted: ReadonlySet<number>, added: number): OrderRef[] {
  const out: OrderRef[] = [];
  for (let k = 0; k < count; k++) if (!deleted.has(k)) out.push({ at: k });
  for (let k = 0; k < added; k++) out.push({ added: k });
  return out;
}

/** The fewest rows to move to get from one order to the other: those outside a longest run kept in order (indexes into `next`). */
export function movedRows(before: ReadonlyArray<OrderRef>, next: ReadonlyArray<OrderRef>): number[] {
  const key = (r: OrderRef): string => ('at' in r ? 'a' + r.at : 'n' + r.added);
  const was = new Map(before.map((r, i) => [key(r), i]));
  const seq = next.map((r) => was.get(key(r)) as number);
  // a longest increasing subsequence (patience sorting)
  const tails: number[] = [];
  const prev: number[] = [];
  seq.forEach((v, i) => {
    let lo = 0;
    let hi = tails.length;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (seq[tails[mid]] < v) lo = mid + 1;
      else hi = mid;
    }
    prev[i] = lo ? tails[lo - 1] : -1;
    tails[lo] = i;
  });
  const stay = new Set<number>();
  for (let i = tails.length ? tails[tails.length - 1] : -1; i >= 0; i = prev[i]) stay.add(i);
  return next.map((_, i) => i).filter((i) => !stay.has(i));
}

interface Cells {
  src: ReturnType<typeof parsePrefix>;
  dst: ReturnType<typeof parsePrefix>;
  sport: PortsCell;
  dport: PortsCell;
  ptype: string;
  bi: boolean;
  nat: { type: string; ip: string; port: string; iface: string };
  outcome: string;
}

function cellsOf(kind: RulesetKind, r: RulesetRow): Cells {
  const c = (col: string): string => canonicalCell(kind, col, r[col]);
  const prefix = (col: string): ReturnType<typeof parsePrefix> => parsePrefix(cellText(r[col]));
  const isNat = kind === 'nat_rules';
  // (a matrix row that can't be evaluated passes what it may match, whatever its action says, and its unreadable
  // protocol rules nothing out)
  const gaps = isNat ? [] : matchingGaps(kind, r);
  return {
    src: prefix('s-ip'),
    dst: prefix('d-ip'),
    sport: parsePortsCell(cellText(r['s-port'])),
    dport: parsePortsCell(cellText(r['d-port'])),
    ptype: gaps.some((g) => g.indexOf('p-type ') === 0) ? '' : c('p-type'),
    bi: c('dir') === 'BI',
    nat: { type: c('nat-type'), ip: c('nat-ip'), port: c('nat-port'), iface: c('network-interface') },
    // (what the row does with a packet it matches: a _LOG action decides as its plain form)
    outcome: gaps.length ? 'not evaluated' : isNat ? [c('nat-type'), c('translation-ip'), c('translation-port')].join(' ') : c('action').replace(/_LOG$/, '') + (c('action') === 'DENY_REDIRECT' ? ' ' + c('egress') : ''),
  };
}

// (a cell that is ANY, empty or unreadable rules nothing out)
function apart(a: ReturnType<typeof parsePrefix>, b: ReturnType<typeof parsePrefix>): boolean {
  return !!a && !!b && !(a.version === b.version && (prefixContains(a, b) || prefixContains(b, a)));
}

function portsApart(a: PortsCell, b: PortsCell): boolean {
  if ('problem' in a || 'problem' in b || a.any || b.any) return false;
  return !a.ranges.some((x) => b.ranges.some((y) => x.from <= y.to && y.from <= x.to));
}

const VERSION_WIDE = new Set(['IPV4', 'IPV6']);

/** May one packet match both rows? False only where their cells rule it out. */
function mayBothMatch(kind: RulesetKind, a: Cells, b: Cells): boolean {
  if (kind === 'nat_rules') {
    // (a port forward reads what comes in, a source translation and its exemption what goes out: they never compete)
    if ((a.nat.type === 'DNAT') !== (b.nat.type === 'DNAT')) return false;
    // (a port forward is not decided by its network-interface: analysis/nat.ts dnatFor never reads it)
    if (a.nat.type !== 'DNAT' && a.nat.iface && b.nat.iface && a.nat.iface !== b.nat.iface) return false;
    if (a.nat.ip && b.nat.ip && a.nat.ip !== b.nat.ip) return false;
    if (a.nat.port && b.nat.port && a.nat.port !== b.nat.port) return false;
    return !(a.ptype && b.ptype && a.ptype !== b.ptype && ['TCP', 'UDP'].indexOf(a.ptype) >= 0 && ['TCP', 'UDP'].indexOf(b.ptype) >= 0);
  }
  if (a.ptype && b.ptype && a.ptype !== b.ptype && !VERSION_WIDE.has(a.ptype) && !VERSION_WIDE.has(b.ptype)) return false;
  if (VERSION_WIDE.has(a.ptype) && VERSION_WIDE.has(b.ptype) && a.ptype !== b.ptype) return false;
  const forward = !apart(a.src, b.src) && !apart(a.dst, b.dst) && !portsApart(a.sport, b.sport) && !portsApart(a.dport, b.dport);
  if (forward || (!a.bi && !b.bi)) return forward;
  return !apart(a.src, b.dst) && !apart(a.dst, b.src) && !portsApart(a.sport, b.dport) && !portsApart(a.dport, b.sport);
}

/** Two rows whose order turns over: `now` comes first with the file's order, though `then` does without it. */
export interface Turned {
  now: number;
  then: number;
}

/** At most this many pairs are looked at; more, and the answer says it is incomplete. */
export const ORDER_PAIR_CAP = 200000;

/**
 * The pairs (indexes into `next`) whose order turns over, that one packet may match both of and that decide it
 * differently. `rows` gives a ref's cells as they will be. `complete`: every pair was looked at.
 */
export function turnedPairs(kind: RulesetKind, before: ReadonlyArray<OrderRef>, next: ReadonlyArray<OrderRef>, rows: (r: OrderRef) => RulesetRow, limit = 20): { pairs: Turned[]; complete: boolean } {
  const key = (r: OrderRef): string => ('at' in r ? 'a' + r.at : 'n' + r.added);
  const was = new Map(before.map((r, i) => [key(r), i]));
  const parsed: Array<Cells | undefined> = [];
  const at = (i: number): Cells => parsed[i] || (parsed[i] = cellsOf(kind, rows(next[i])));
  const order = next.map((r) => was.get(key(r)) as number);
  const moved = new Set(movedRows(before, next));
  const pairs: Turned[] = [];
  let looked = 0;
  // (every pair that turned over holds a row that moved)
  for (const m of moved) {
    for (let o = 0; o < next.length; o++) {
      if (o === m || (moved.has(o) && o < m)) continue;
      const [first, second] = m < o ? [m, o] : [o, m];
      if (order[first] < order[second]) continue;
      if (++looked > ORDER_PAIR_CAP) return { pairs, complete: false };
      const a = at(first);
      const b = at(second);
      if (a.outcome !== b.outcome && mayBothMatch(kind, a, b)) {
        pairs.push({ now: first, then: second });
        if (pairs.length >= limit) return { pairs, complete: false };
      }
    }
  }
  return { pairs, complete: true };
}
