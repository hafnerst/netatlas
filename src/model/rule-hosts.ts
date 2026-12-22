/**
 * The hosts of a device's rulesets: which labels the rows use as s-host / d-host, with which addresses, and plans that
 * change them safely. DOM-free, pure; the editor shows the plans (ui/plan-view.ts) and writes one to the draft.
 *
 * Kept apart, never merged by label or address alone:
 *  - the HOST cell (a label or a model reference) and the ADDRESS cell next to it are different things: Rename host
 *    changes only host cells, Change address only address cells;
 *  - an address cell is an exact address (a /32 or /128), a prefix, ANY, or empty; changing "10.0.0.5/32" never touches a
 *    prefix that contains it;
 *  - a NAT rule's public address (`nat-ip`) and its translation target (`translation-ip`) are not the host's own
 *    addresses: they are listed under their own roles and changed on their own.
 * A label that stands for several exact addresses is a conflict, shown as one. A rename that would give two labels one
 * name is refused. A host cell that is only an address (an earlier literal) gets proposed matches that the person ticks.
 */
import { GridRow, cellOf } from './grid-draft';
import { parseAddress } from './ip';
import { HostRef, RulesetKind, cellText, isAny, isEmptyCell, parseCidrCell, parseIpv4Cell } from './ruleset';

export interface HostList {
  kind: RulesetKind;
  rows: readonly GridRow[];
}

/** What the model says about a name or an address: the editor's host supplies it. */
export interface HostEnv {
  /** a model reference (device, interface or network) a label names, or null for a free label */
  ref(label: string): HostRef | null;
  /** the model's devices (their ids) that hold this address */
  owners(address: string): string[];
}

export type AddrRole = 's-ip' | 'd-ip' | 'nat-ip' | 'translation-ip';
export type AddrShape = 'exact' | 'prefix' | 'any' | 'empty' | 'invalid';

/** One cell of one row. */
export interface CellRef {
  kind: RulesetKind;
  id: string;
  col: string;
}

/** The rows that carry one address (of one role, one value) next to a host label. */
export interface AddrUse {
  role: AddrRole;
  /** the cell's text as written (canonical: ANY in capitals) */
  value: string;
  shape: AddrShape;
  cells: CellRef[];
}

export interface HostUse {
  label: string;
  /** what the model calls it, when the label is a reference */
  model: HostRef | null;
  /** the rows (by kind) whose s-host or d-host holds the label */
  rows: { communication_matrix: string[]; nat_rules: string[] };
  cells: CellRef[];
  /** the addresses written next to the label, by role and value; the host's own roles first */
  addresses: AddrUse[];
  /** why the label is ambiguous (several exact addresses, or one the model does not give it), or '' */
  conflict: string;
}

/** Where a host cell's address is written. */
function pairedRole(kind: RulesetKind, row: GridRow, hostCol: 's-host' | 'd-host'): AddrRole | null {
  if (kind === 'communication_matrix') return hostCol === 's-host' ? 's-ip' : 'd-ip';
  const t = cellText(cellOf(row, 'nat-type')).toUpperCase();
  // SNAT translates the source: nat-ip is the source's address; DNAT translates the destination: nat-ip is the published one
  if (t === 'SNAT' && hostCol === 's-host') return 'nat-ip';
  if (t === 'DNAT' && hostCol === 'd-host') return 'nat-ip';
  return null;
}

/** An address cell's shape and a comparable value (a /32 and the same address written plain are one exact address). */
export function addrShape(role: AddrRole, raw: string): { shape: AddrShape; key: string } {
  const t = cellText(raw);
  if (isEmptyCell(t)) return { shape: 'empty', key: '' };
  if (role === 'nat-ip' || role === 'translation-ip') {
    const p = parseIpv4Cell(t);
    return 'addr' in p ? { shape: 'exact', key: p.addr + '/32' } : { shape: 'invalid', key: t };
  }
  const c = parseCidrCell(t);
  if ('problem' in c) return { shape: 'invalid', key: t };
  if (c.any) return { shape: 'any', key: 'ANY' };
  const k = c.text.lastIndexOf('/');
  const addr = c.text.slice(0, k);
  const len = c.text.slice(k + 1);
  const a = parseAddress(addr);
  return { shape: a && len === (a.version === 4 ? '32' : '128') ? 'exact' : 'prefix', key: c.text };
}

const hostCols: Array<'s-host' | 'd-host'> = ['s-host', 'd-host'];

/** Every label the rows use, with its rows and the addresses written next to it. Sorted by label. */
export function hostUsage(lists: readonly HostList[], env: HostEnv): HostUse[] {
  const by = new Map<string, HostUse>();
  const addr = new Map<string, AddrUse>();
  for (const list of lists) {
    for (const row of list.rows) {
      for (const hc of hostCols) {
        const label = cellText(cellOf(row, hc));
        if (!label) continue;
        let u = by.get(label);
        if (!u) {
          u = { label, model: env.ref(label), rows: { communication_matrix: [], nat_rules: [] }, cells: [], addresses: [], conflict: '' };
          by.set(label, u);
        }
        const mine = u.rows[list.kind];
        if (mine.indexOf(row.id) < 0) mine.push(row.id);
        u.cells.push({ kind: list.kind, id: row.id, col: hc });
        const role = pairedRole(list.kind, row, hc);
        if (!role) continue;
        const raw = cellOf(row, role);
        const { shape, key } = addrShape(role, raw);
        if (shape === 'empty') continue;
        const k = `${label}\u0000${role}\u0000${key}`;
        let a = addr.get(k);
        if (!a) {
          a = { role, value: shape === 'any' ? 'ANY' : cellText(raw), shape, cells: [] };
          addr.set(k, a);
          u.addresses.push(a);
        }
        a.cells.push({ kind: list.kind, id: row.id, col: role });
      }
    }
  }
  const out = Array.from(by.values());
  const rank = (r: AddrRole): number => ['s-ip', 'd-ip', 'nat-ip', 'translation-ip'].indexOf(r);
  for (const u of out) {
    u.addresses.sort((x, y) => rank(x.role) - rank(y.role) || (x.value < y.value ? -1 : x.value > y.value ? 1 : 0));
    // the host's own exact addresses (source and destination columns); a public NAT address is another thing
    const own = new Set(u.addresses.filter((a) => a.shape === 'exact' && (a.role === 's-ip' || a.role === 'd-ip')).map((a) => addrShape(a.role, a.value).key));
    if (own.size > 1) u.conflict = `“${u.label}” stands for ${own.size} addresses (${Array.from(own).sort().join(', ')}): the rows do not say which host is meant`;
    else if (u.model && u.model.addresses && own.size === 1) {
      const key = Array.from(own)[0];
      if (u.model.addresses.indexOf(key) < 0) u.conflict = `${key} is not an address of “${u.label}” in the model (${u.model.addresses.join(', ')})`;
    }
  }
  return out.sort((x, y) => (x.label.toLowerCase() < y.label.toLowerCase() ? -1 : x.label.toLowerCase() > y.label.toLowerCase() ? 1 : x.label < y.label ? -1 : 1));
}

/** One cell's change. */
export interface CellChange extends CellRef {
  before: string;
  after: string;
}

export interface HostPlan {
  changes: CellChange[];
  /** what stops the plan (nothing is applied while any is left) */
  refused: string[];
  /** remarks that do not stop it */
  notes: string[];
}

const NONE: HostPlan = { changes: [], refused: [], notes: [] };

/** Rename host: the label `from` in every s-host / d-host cell, to `to`. Address cells are never touched. */
export function planRename(lists: readonly HostList[], env: HostEnv, from: string, to: string): HostPlan {
  const a = cellText(from);
  const b = cellText(to);
  const refused: string[] = [];
  const notes: string[] = [];
  if (!a) return NONE;
  if (!b) refused.push('The new name is empty.');
  else if (b === a) refused.push('The new name is the old one.');
  if (b.length > 200) refused.push('The new name is too long (200 characters at most).');
  const usage = hostUsage(lists, env);
  const old = usage.find((u) => u.label === a);
  const other = b ? usage.find((u) => u.label === b) : undefined;
  if (other) refused.push(`“${b}” is already a host in these rows: renaming would merge two hosts into one (${other.cells.length} cells), and a label alone does not say they are the same. Change their addresses first, or choose another name.`);
  const into = b ? env.ref(b) : null;
  if (old && into && into.addresses) {
    const own = old.addresses.filter((x) => x.shape === 'exact' && (x.role === 's-ip' || x.role === 'd-ip')).map((x) => addrShape(x.role, x.value).key);
    const wrong = own.filter((k) => (into.addresses as string[]).indexOf(k) < 0);
    if (wrong.length) refused.push(`“${b}” is a model object that does not hold ${wrong.join(', ')} (it holds ${into.addresses.join(', ')}): the rows' addresses would not belong to the name.`);
  }
  if (into && !(old && old.model)) notes.push(`“${b}” is a model object: the cells become references that follow it when it is renamed.`);
  const changes: CellChange[] = [];
  if (old) for (const c of old.cells) changes.push({ ...c, before: a, after: b });
  if (!old) refused.push(`No row uses “${a}” as a host.`);
  return { changes: refused.length ? [] : changes, refused, notes };
}

/** Change address: the chosen address cells (one role and value each, from `hostUsage`) to `to`. Host cells are never touched. */
export function planAddress(lists: readonly HostList[], uses: readonly AddrUse[], to: string): HostPlan {
  const refused: string[] = [];
  const notes: string[] = [];
  const t = cellText(to);
  const roles = new Set(uses.map((u) => u.role));
  if (!uses.length) return NONE;
  if (roles.size > 1) refused.push('Pick addresses of one kind: a source or destination address, a public NAT address or a translation target are changed one kind at a time.');
  const role = uses[0].role;
  const shapes = new Set(uses.map((u) => u.shape));
  if (shapes.size > 1) refused.push('Pick addresses of one shape: an exact address, a prefix and ANY are different things and are changed one shape at a time.');
  const shape = uses[0].shape;
  if (!t) refused.push('The new address is empty.');
  else {
    const n = addrShape(role, t);
    if (n.shape === 'invalid') refused.push(role === 'nat-ip' || role === 'translation-ip' ? `“${t}” is no single IPv4 address.` : `“${t}” is no address range: write a CIDR such as 10.1.0.5/32, or ANY.`);
    else if (n.shape !== shape) notes.push(`The new value is ${n.shape === 'exact' ? 'an exact address' : n.shape === 'prefix' ? 'a prefix' : n.shape === 'any' ? 'ANY' : 'another shape'}, the old ones ${shape === 'exact' ? 'exact addresses' : shape === 'prefix' ? 'prefixes' : shape}: the rows change their meaning.`);
  }
  const rows = new Map<string, GridRow>();
  for (const l of lists) for (const r of l.rows) rows.set(`${l.kind}\u0000${r.id}`, r);
  const seen = new Set<string>();
  const changes: CellChange[] = [];
  for (const u of uses) {
    for (const c of u.cells) {
      const k = `${c.kind}\u0000${c.id}\u0000${c.col}`;
      if (seen.has(k)) continue;
      seen.add(k);
      const r = rows.get(`${c.kind}\u0000${c.id}`);
      const before = r ? cellOf(r, c.col) : '';
      if (before !== t) changes.push({ ...c, before, after: t });
    }
  }
  if (!refused.length && !changes.length) refused.push('Nothing would change.');
  return { changes: refused.length ? [] : changes, refused, notes };
}

/** A host cell that holds only an address: the earlier literal form. */
export interface Proposal {
  cell: CellRef;
  /** the literal as written */
  literal: string;
  /** model devices that hold the address; one is a proposal, several a conflict the person decides */
  candidates: string[];
  /** the address cell next to it, and what is written there */
  addrCol: AddrRole | null;
  addrNow: string;
}

/** The host cells that hold an address instead of a name, each with the model objects that hold that address. */
export function proposeMatches(lists: readonly HostList[], env: HostEnv): Proposal[] {
  const out: Proposal[] = [];
  for (const list of lists) {
    for (const row of list.rows) {
      for (const hc of hostCols) {
        const t = cellText(cellOf(row, hc));
        if (!t || isAny(t)) continue;
        const c = t.indexOf('/') >= 0 ? parseCidrCell(t) : null;
        const plain = t.indexOf('/') < 0 ? parseAddress(t) : null;
        const host = c && !('problem' in c) && !c.any ? c.text.slice(0, c.text.lastIndexOf('/')) : plain ? t : '';
        if (!host || !parseAddress(host)) continue;
        // a prefix shorter than a host is a network, not a host: only exact addresses are matched to a device
        if (c && !('problem' in c) && !c.any) {
          const a = parseAddress(host);
          if (!a || c.text.slice(c.text.lastIndexOf('/') + 1) !== (a.version === 4 ? '32' : '128')) continue;
        }
        const role = pairedRole(list.kind, row, hc);
        out.push({ cell: { kind: list.kind, id: row.id, col: hc }, literal: t, candidates: env.owners(host).slice().sort(), addrCol: role, addrNow: role ? cellOf(row, role) : '' });
      }
    }
  }
  return out;
}

/** The plan for the ticked proposals: each host cell becomes its chosen name, and an empty address cell gets the literal (as /32 or /128). */
export function planMatches(chosen: ReadonlyArray<{ proposal: Proposal; name: string }>): HostPlan {
  const changes: CellChange[] = [];
  const refused: string[] = [];
  const notes: string[] = [];
  for (const { proposal: p, name } of chosen) {
    if (!name || p.candidates.indexOf(name) < 0) {
      refused.push(`${p.cell.id}: choose which of ${p.candidates.length ? p.candidates.join(', ') : 'no device'} the address ${p.literal} is.`);
      continue;
    }
    changes.push({ ...p.cell, before: p.literal, after: name });
    if (p.addrCol && isEmptyCell(p.addrNow)) {
      const bare = p.literal.indexOf('/') >= 0 ? p.literal : `${p.literal}/${parseAddress(p.literal)?.version === 6 ? 128 : 32}`;
      changes.push({ kind: p.cell.kind, id: p.cell.id, col: p.addrCol, before: '', after: bare });
      notes.push(`${p.cell.id}: ${p.addrCol} is empty, it gets ${bare} so the row keeps its address.`);
    }
  }
  return { changes: refused.length ? [] : changes, refused, notes };
}

/** The rows with a plan's changes written in (new row objects only where a cell changed). */
export function applyChanges(kind: RulesetKind, rows: readonly GridRow[], changes: readonly CellChange[]): GridRow[] {
  const mine = changes.filter((c) => c.kind === kind);
  if (!mine.length) return rows.slice();
  const by = new Map<string, CellChange[]>();
  for (const c of mine) (by.get(c.id) || by.set(c.id, []).get(c.id)!).push(c);
  return rows.map((r) => {
    const cs = by.get(r.id);
    if (!cs) return r;
    const cells: { [k: string]: string } = { ...r.cells };
    for (const c of cs) {
      if (c.after === '') delete cells[c.col];
      else cells[c.col] = c.after;
    }
    return { id: r.id, cells };
  });
}
