/**
 * The model's host list (`hosts:`, DECISIONS-RS-UX D2, D4): named addresses that every device's rulesets share, and
 * the marks a row's host cells get against it. DOM-free and pure: validation, the ruleset editor (its cells, its
 * cell menu's one-click fixes), the Edit hosts table and the ModelDoc operations use these same functions.
 *
 *  - A host is `{name, ip, description?}`: `ip` is one IPv4 or IPv6 address (a host, /32 or /128) or a prefix. Names
 *    are unique ignoring case. A rule's host cell names a host by its exact spelling.
 *  - The marks of a host cell (s-host, d-host) and the address cell beside it (s-ip, d-ip; a NAT row's nat-ip where
 *    its type pairs it, as model/rule-hosts.ts):
 *      listed        the exact spelling is in the list: a "listed" badge; the address is checked against it;
 *      address       listed, but the address cell holds another address: a warning with the fix (the list's address);
 *      case          the list writes the name in another case: a warning with the fix (the list's spelling);
 *      other-case    not listed, and other rules write the name in another case: a warning with the fix (the
 *                    spelling most rules use);
 *      plain         none of these (offer "Add to host list").
 *    An empty, ANY or invalid address cell is never an `address` mark: empty and invalid have their own problems, and
 *    ANY is a deliberate choice. A host cell ANY (any case) and a model reference (a device, interface or network id)
 *    are never marked: they keep their own checks.
 *  - Renaming a host or changing its address can update the rules that use it, as the same step (`hostEditChanges`).
 */
import { parseAddress, parsePrefix } from './ip';
import { CELL_MAX, RowProblem, RulesetKind, RulesetRow, cellText, isEmptyCell, parseCidrCell, parseIpv4Cell, asciiLower } from './ruleset';

/** One entry of `hosts:`. */
export interface RuleHost {
  name: string;
  /** as written: an address or a prefix */
  ip: string;
  description?: string;
}

export const HOST_LIMITS = { hosts: 5000, name: 64, description: 500 } as const;

/** A host name: printable, no leading or trailing space, at most 64 characters (it is a rule's s-host / d-host text). */
export function hostNameProblem(name: string): string | null {
  if (!name) return 'a host needs a name';
  if (name.length > HOST_LIMITS.name) return `a host name has at most ${HOST_LIMITS.name} characters`;
  if (name !== name.trim()) return 'a host name has no leading or trailing spaces';
  if (/[\u0000-\u001f\u007f-\u009f\u200e\u200f\u202a-\u202e\u2066-\u2069\u2028\u2029\ufeff]/.test(name)) return 'a host name holds no control or direction characters';
  if (asciiLower(name) === 'any') return 'ANY is no host name: it is the wildcard of an address cell';
  return null;
}

/** Why `ip` is not one address or prefix, or null. */
export function hostIpProblem(ip: string): string | null {
  const t = ip.trim();
  if (!t) return 'a host needs its address (ip): one address or prefix';
  if (/[,; ]/.test(t)) return 'one address or prefix per host: no lists';
  if (t.indexOf('/') < 0) return parseAddress(t) ? null : `"${t.slice(0, 64)}" is no IPv4 or IPv6 address`;
  return parsePrefix(t) ? null : `"${t.slice(0, 64)}" is no IPv4 or IPv6 prefix`;
}

/** The host's address as a rule's s-ip / d-ip cell: a bare address with its host length (/32, /128), a prefix as written. */
export function hostAddressCell(ip: string): string {
  const t = ip.trim();
  if (t.indexOf('/') >= 0) return t;
  const a = parseAddress(t);
  return a ? `${t}/${a.version === 4 ? 32 : 128}` : t;
}

/** A comparable key of an address or prefix ("10.0.0.5" and "10.0.0.5/32" alike; IPv6 spellings alike); '' when none. */
export function addressKey(text: string): string {
  const p = parsePrefix(cellText(text), false);
  return p ? `${p.version}:${p.bytes.join('.')}/${p.prefix}` : '';
}

/** Which address cell a host cell pairs with (model/rule-hosts.ts pairedRole). */
export function pairedAddressColumn(kind: RulesetKind, row: RulesetRow, hostCol: 's-host' | 'd-host'): string | null {
  if (kind === 'communication_matrix') return hostCol === 's-host' ? 's-ip' : 'd-ip';
  const t = cellText(row['nat-type']).toUpperCase();
  if (t === 'SNAT' && hostCol === 's-host') return 'nat-ip';
  if (t === 'DNAT' && hostCol === 'd-host') return 'nat-ip';
  return null;
}

/** The host's address as a NAT row's nat-ip (one IPv4 address: a /32 or a bare one), or '' when it is none. */
function natAddress(ip: string): string {
  const t = ip.trim();
  const a = t.endsWith('/32') ? t.slice(0, -3) : t;
  return 'addr' in parseIpv4Cell(a) ? a : '';
}

/** The address an address cell holds, as a key; '' for empty, ANY or invalid. */
function cellAddressKey(col: string, raw: string | undefined): string {
  if (isEmptyCell(raw)) return '';
  const t = cellText(raw);
  if (col === 'nat-ip') {
    const p = parseIpv4Cell(t);
    return 'addr' in p ? addressKey(p.addr) : '';
  }
  const c = parseCidrCell(t);
  return 'problem' in c || c.any ? '' : addressKey(c.text);
}

/** A list of rows of one kind (a device's matrix or NAT rules, or an editor's draft of them). */
export interface HostRowList {
  kind: RulesetKind;
  rows: readonly RulesetRow[];
}

/**
 * What the marks need: the list by name (exact and ignoring case) and how the model's rules spell each unlisted name.
 * Build it once per model (or per draft) with `hostIndex`.
 */
export interface HostIndex {
  hosts: readonly RuleHost[];
  exact: Map<string, RuleHost>;
  folded: Map<string, RuleHost>;
  /** lower-cased label → spelling → the number of host cells written so */
  spellings: Map<string, Map<string, number>>;
  /** a model reference (device, interface, network id): never marked */
  isReference(label: string): boolean;
}

export function hostIndex(hosts: readonly RuleHost[], lists: readonly HostRowList[], isReference: (label: string) => boolean = () => false): HostIndex {
  const exact = new Map<string, RuleHost>();
  const folded = new Map<string, RuleHost>();
  for (const h of hosts) {
    if (!exact.has(h.name)) exact.set(h.name, h);
    const f = asciiLower(h.name);
    if (!folded.has(f)) folded.set(f, h);
  }
  const spellings = new Map<string, Map<string, number>>();
  for (const l of lists)
    for (const r of l.rows)
      for (const col of ['s-host', 'd-host']) {
        const t = cellText(r[col]);
        if (!t || t.length > CELL_MAX || asciiLower(t) === 'any') continue;
        const f = asciiLower(t);
        const m = spellings.get(f) || spellings.set(f, new Map()).get(f)!;
        m.set(t, (m.get(t) || 0) + 1);
      }
  return { hosts, exact, folded, spellings, isReference };
}

export type HostMarkKind = 'listed' | 'address' | 'case' | 'other-case' | 'plain';

/** A cell to set to fix a mark (one click). */
export interface HostFix {
  column: string;
  value: string;
}

export interface HostMark {
  kind: HostMarkKind;
  /** the host cell */
  column: 's-host' | 'd-host';
  /** the list's entry (listed, address, case) */
  host?: RuleHost;
  /** the warning's text (address, case, other-case) */
  message?: string;
  fix?: HostFix;
}

/** The mark of one host cell of a row (null: the cell is empty or a model reference). */
export function hostMark(kind: RulesetKind, row: RulesetRow, column: 's-host' | 'd-host', ix: HostIndex): HostMark | null {
  const label = cellText(row[column]);
  if (!label || label.length > CELL_MAX || asciiLower(label) === 'any' || ix.isReference(label)) return null;
  const listed = ix.exact.get(label);
  if (listed) {
    const acol = pairedAddressColumn(kind, row, column);
    if (acol) {
      const want = addressKey(listed.ip);
      const have = cellAddressKey(acol, row[acol]);
      if (want && have && want !== have) {
        const value = acol === 'nat-ip' ? natAddress(listed.ip) : hostAddressCell(listed.ip);
        return { kind: 'address', column, host: listed, message: `${listed.name} is ${listed.ip} in the host list`, ...(value ? { fix: { column: acol, value } } : {}) };
      }
    }
    return { kind: 'listed', column, host: listed };
  }
  const f = asciiLower(label);
  const other = ix.folded.get(f);
  if (other) return { kind: 'case', column, host: other, message: `The host list writes ${other.name}`, fix: { column, value: other.name } };
  const sp = ix.spellings.get(f);
  if (sp) {
    let best = '';
    let n = 0;
    let total = 0;
    for (const [s, c] of sp) {
      if (s === label) continue;
      total += c;
      if (c > n || (c === n && s < best)) {
        best = s;
        n = c;
      }
    }
    if (best) return { kind: 'other-case', column, message: `Written ${best} in ${n === 1 ? '1 other rule' : `${n} other rules`}${total > n ? ' (and other spellings)' : ''}`, fix: { column, value: best } };
  }
  return { kind: 'plain', column };
}

/** The host problems of a row (warnings): what validation reports and the editor marks. */
export function hostProblems(kind: RulesetKind, row: RulesetRow, ix: HostIndex): RowProblem[] {
  const out: RowProblem[] = [];
  for (const col of ['s-host', 'd-host'] as const) {
    const m = hostMark(kind, row, col, ix);
    if (!m || !m.message) continue;
    const at = m.kind === 'address' ? (pairedAddressColumn(kind, row, col) as string) : col;
    out.push({ column: at, value: cellText(row[at]).slice(0, 80), expected: m.fix ? m.fix.value : '', message: `${col}: ${m.message}`, severity: 'warning' });
  }
  return out;
}

/** The rules (cells) that use a host: host cells whose text equals its name, ignoring case. */
export interface HostUseCell {
  list: number;
  row: number;
  column: string;
}

export function hostUses(name: string, lists: readonly HostRowList[]): { rules: number; cells: HostUseCell[] } {
  const f = asciiLower(name);
  const cells: HostUseCell[] = [];
  let rules = 0;
  lists.forEach((l, li) =>
    l.rows.forEach((r, ri) => {
      let used = false;
      for (const col of ['s-host', 'd-host']) {
        const t = cellText(r[col]);
        if (t && asciiLower(t) === f) {
          cells.push({ list: li, row: ri, column: col });
          used = true;
        }
      }
      if (used) rules++;
    }),
  );
  return { rules, cells };
}

/** One cell a host edit changes. */
export interface HostCellChange extends HostUseCell {
  before: string;
  after: string;
}

/**
 * What "Update rules too" changes when a host is renamed or gets another address (D3): every host cell naming it
 * (ignoring case) gets the new name; the address cell beside such a cell gets the new address when it held the old
 * one (a cell with another address keeps it and keeps its `address` mark; empty and ANY cells are left as written).
 * Deleting a host changes no rule.
 */
export function hostEditChanges(before: RuleHost, after: RuleHost, lists: readonly HostRowList[]): HostCellChange[] {
  const out: HostCellChange[] = [];
  const oldKey = addressKey(before.ip);
  const newKey = addressKey(after.ip);
  for (const u of hostUses(before.name, lists).cells) {
    const l = lists[u.list];
    const r = l.rows[u.row];
    const cur = cellText(r[u.column]);
    if (cur !== after.name) out.push({ ...u, before: cur, after: after.name });
    if (oldKey === newKey) continue;
    const acol = pairedAddressColumn(l.kind, r, u.column as 's-host' | 'd-host');
    if (!acol || cellAddressKey(acol, r[acol]) !== oldKey) continue;
    const value = acol === 'nat-ip' ? natAddress(after.ip) : hostAddressCell(after.ip);
    if (!value) continue;
    out.push({ list: u.list, row: u.row, column: acol, before: cellText(r[acol]), after: value });
  }
  return out;
}

/** Why a host list (as it would be written) is not valid: per entry index, its problems (errors). */
export function hostListProblems(hosts: readonly RuleHost[]): Array<{ index: number; field: 'name' | 'ip' | 'description'; message: string }> {
  const out: Array<{ index: number; field: 'name' | 'ip' | 'description'; message: string }> = [];
  const seen = new Map<string, string>();
  hosts.forEach((h, index) => {
    const np = hostNameProblem(h.name);
    if (np) out.push({ index, field: 'name', message: np });
    else {
      const f = asciiLower(h.name);
      const prev = seen.get(f);
      if (prev !== undefined) out.push({ index, field: 'name', message: prev === h.name ? `host "${h.name}" is listed twice` : `host "${h.name}" is listed as "${prev}" already: names are unique ignoring case` });
      else seen.set(f, h.name);
    }
    const ip = hostIpProblem(h.ip);
    if (ip) out.push({ index, field: 'ip', message: ip });
    if (h.description !== undefined && h.description.length > HOST_LIMITS.description) out.push({ index, field: 'description', message: `a description has at most ${HOST_LIMITS.description} characters` });
  });
  if (hosts.length > HOST_LIMITS.hosts) out.push({ index: HOST_LIMITS.hosts, field: 'name', message: `too many hosts: at most ${HOST_LIMITS.hosts}` });
  return out;
}

/** The entry "Add to host list" proposes for a host cell: its name and the address cell beside it (blank when none). */
export function hostFromCell(kind: RulesetKind, row: RulesetRow, column: 's-host' | 'd-host'): RuleHost | null {
  const name = cellText(row[column]);
  if (!name || hostNameProblem(name)) return null;
  const acol = pairedAddressColumn(kind, row, column);
  const raw = acol ? cellText(row[acol]) : '';
  const ip = raw && !hostIpProblem(raw) && asciiLower(raw) !== 'any' ? raw : '';
  return { name, ip };
}
