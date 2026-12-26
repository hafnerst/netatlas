/**
 * The model's host list (`hosts:`, DECISIONS-RS-UX D2, D4): named addresses that every device's rulesets share, and
 * the marks a row's host cells get against it. DOM-free and pure: validation, the ruleset editor (its cells, its
 * cell menu's one-click fixes), the Edit hosts table and the ModelDoc operations use these same functions.
 *
 *  - A host is `{name, ip, aliases?, description?}`: `ip` is one IPv4 or IPv6 address (a host, /32 or /128) or a prefix.
 *    `aliases` are other names of the same host, kept on purpose. Names and aliases together are unique ignoring case.
 *    A rule's host cell names a host by the exact spelling of its name or of an alias.
 *  - The marks of a host cell (s-host, d-host) and the address cell beside it (s-ip, d-ip; in a NAT row a SNAT's nat-ip
 *    and a DNAT's translation-ip, `pairedAddressColumn`):
 *      listed        the exact spelling is in the list (`alias`: it is an alias of the mark's host): a "listed" badge; the
 *                    address is checked against it;
 *      address       listed, but the address cell holds another address: a warning with the fix (the list's address);
 *      case          the list writes the name in another case: a warning with the fix (the list's spelling);
 *      other-case    not listed, and other rules write the name in another case: a warning with the fix (the
 *                    spelling most rules use);
 *      shared-address  one address, two names: another name stands for the same address (`shared`: the group with its
 *                    names): a warning; the fix is a choice (use one name, or keep both as aliases), so it has no `fix`.
 *                    The marks above go first. A list entry stands for its own address only: a cell that writes another
 *                    address beside a listed name is an `address` mark and joins no group;
 *      plain         none of these (offer "Add to host list").
 *    An empty, ANY or invalid address cell is never an `address` mark: empty and invalid have their own problems, and
 *    ANY is a deliberate choice. A host cell ANY (any case) and a model reference (a device, interface or network id)
 *    are never marked: they keep their own checks. The one exception is `shared-address`, which a model reference can share.
 *  - Renaming a host or changing its address can update the rules that use it, as the same step (`hostEditChanges`).
 */
import { HOST_ALIASES_MAX, HOST_NAME_MAX, hostNameProblem, hostNamesProblems } from './host-names';
import { parseAddress, parsePrefix } from './ip';
import { CELL_MAX, RowProblem, RulesetKind, RulesetRow, cellText, freeTextProblem, isEmptyCell, parseCidrCell, parseIpv4Cell, asciiLower } from './ruleset';

/** One entry of `hosts:`. */
export interface RuleHost {
  name: string;
  /** as written: an address or a prefix */
  ip: string;
  /** other names of this host, kept on purpose ("Keep both names") */
  aliases?: string[];
  description?: string;
}

export const HOST_LIMITS = { hosts: 5000, name: HOST_NAME_MAX, aliases: HOST_ALIASES_MAX, description: 500 } as const;

export { hostNameProblem };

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

/**
 * Which address cell a host cell pairs with. In a NAT row it is the inside host's own address, as the device export and
 * the vendors read it: a SNAT rule's source is nat-ip, a DNAT rule's server is translation-ip (its nat-ip is the outside
 * address it is published at, never the server's). The other host cell of a NAT row has no address of its own (null).
 */
export function pairedAddressColumn(kind: RulesetKind, row: RulesetRow, hostCol: 's-host' | 'd-host'): string | null {
  if (kind === 'communication_matrix') return hostCol === 's-host' ? 's-ip' : 'd-ip';
  const t = cellText(row['nat-type']).toUpperCase();
  if (t === 'SNAT' && hostCol === 's-host') return 'nat-ip';
  if (t === 'DNAT' && hostCol === 'd-host') return 'translation-ip';
  return null;
}

/** The address cells of a NAT row: one bare IPv4 address, no prefix. */
const isNatColumn = (col: string): boolean => col === 'nat-ip' || col === 'translation-ip';

/** The host's address as a NAT row's address cell (one IPv4 address: a /32 or a bare one), or '' when it is none. */
function natAddress(ip: string): string {
  const t = ip.trim();
  const a = t.endsWith('/32') ? t.slice(0, -3) : t;
  return 'addr' in parseIpv4Cell(a) ? a : '';
}

/** What an address cell holds: nothing, ANY, text that is no address, or an address with its key. */
interface CellAddress {
  state: 'empty' | 'any' | 'invalid' | 'address';
  key: string;
  /** the cell's text */
  text: string;
}

function cellAddress(col: string, raw: string | undefined): CellAddress {
  if (isEmptyCell(raw)) return { state: 'empty', key: '', text: '' };
  const text = cellText(raw);
  if (asciiLower(text) === 'any') return { state: 'any', key: '', text };
  let key = '';
  if (isNatColumn(col)) {
    const p = parseIpv4Cell(text);
    if ('addr' in p) key = addressKey(p.addr);
  } else {
    const c = parseCidrCell(text);
    if (!('problem' in c) && !c.any) key = addressKey(c.text);
  }
  return key ? { state: 'address', key, text } : { state: 'invalid', key: '', text };
}

/** The address an address cell holds, as a key; '' for empty, ANY or invalid. */
const cellAddressKey = (col: string, raw: string | undefined): string => cellAddress(col, raw).key;

/** An address as the list writes it: a bare address for a /32 or /128, a prefix as written. */
export function hostListAddress(text: string): string {
  const t = cellText(text);
  const p = parsePrefix(t);
  return p && p.prefix === (p.version === 4 ? 32 : 128) ? t.slice(0, t.indexOf('/')) : t;
}

/** The value an address cell gets for a host's address ('' when the cell can't hold it: a prefix or IPv6 in a NAT row). */
export function addressCellValue(col: string, ip: string): string {
  return isNatColumn(col) ? natAddress(ip) : hostAddressCell(ip);
}

/** The host cell an address cell belongs to (the reverse of `pairedAddressColumn`), or null. */
export function pairedHostColumn(kind: RulesetKind, row: RulesetRow, addressCol: string): 's-host' | 'd-host' | null {
  for (const col of ['s-host', 'd-host'] as const) if (pairedAddressColumn(kind, row, col) === addressCol) return col;
  return null;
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
  /** exact alias → its host */
  aliases: Map<string, RuleHost>;
  /** lower-cased alias → its spelling and its host */
  foldedAliases: Map<string, { alias: string; host: RuleHost }>;
  /** a model reference (device, interface, network id): only ever marked `shared-address` */
  isReference(label: string): boolean;
  /** the addresses of a model reference (a network: its prefix); [] when not known */
  refAddresses(label: string): readonly string[];
  /** every name with its rules and addresses, and the shared addresses (built when first asked for) */
  usage(): HostUsage;
}

export function hostIndex(hosts: readonly RuleHost[], lists: readonly HostRowList[], isReference: (label: string) => boolean = () => false, refAddresses: (label: string) => readonly string[] = () => []): HostIndex {
  const exact = new Map<string, RuleHost>();
  const folded = new Map<string, RuleHost>();
  for (const h of hosts) {
    if (!exact.has(h.name)) exact.set(h.name, h);
    const f = asciiLower(h.name);
    if (!folded.has(f)) folded.set(f, h);
  }
  const aliases = new Map<string, RuleHost>();
  const foldedAliases = new Map<string, { alias: string; host: RuleHost }>();
  for (const h of hosts)
    for (const a of h.aliases || []) {
      const f = asciiLower(a);
      if (folded.has(f) || foldedAliases.has(f)) continue;
      aliases.set(a, h);
      foldedAliases.set(f, { alias: a, host: h });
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
  let usage: HostUsage | null = null;
  const ix: HostIndex = { hosts, exact, folded, spellings, aliases, foldedAliases, isReference, refAddresses, usage: () => usage || (usage = buildUsage(ix, lists)) };
  return ix;
}

// ----------------------------------------------------------------- names and addresses

/** Where a name comes from: the list (its name or an alias), only the rules, or a model object a cell references. */
export type HostSource = 'list' | 'rules' | 'model';

/** A name the list or the rules use, over every list of the index. A list entry's aliases count as the entry. */
export interface HostNameUse {
  /** the list's spelling, a model reference as written, else the spelling most rules use */
  name: string;
  source: HostSource;
  host?: RuleHost;
  /** the rules that name it (rows, each counted once), aliases included */
  rules: number;
  /** the addresses written beside it, by key, in the order they are met */
  addresses: Map<string, { text: string; rows: Set<number> }>;
  /** the rows that write no address beside it (empty, ANY, or a NAT row that pairs none) */
  without: Set<number>;
  /** a rule writes a text beside it that is no address */
  invalid: boolean;
}

export interface SharedName {
  name: string;
  source: HostSource;
  /** the rules that "Use another name everywhere" would rename */
  rules: number;
  aliases?: readonly string[];
}

/** One address that two names or more stand for (names that differ only in case, and aliases, are one name). */
export interface SharedAddress {
  key: string;
  /** the address as the list writes it */
  address: string;
  /** the names, the one most rules use first */
  names: SharedName[];
}

export interface HostUsage {
  /** by `hostIdentity` */
  names: Map<string, HostNameUse>;
  /** address key → every name that stands for it */
  byAddress: Map<string, SharedAddress>;
  /** the ones with two names or more, sorted by address key */
  shared: SharedAddress[];
  sharedKeys: Set<string>;
}

/** What a label stands for: its list entry (by name or alias), else itself; case is ignored. */
export function hostIdentity(ix: HostIndex, label: string): string {
  const f = asciiLower(cellText(label));
  const a = ix.folded.has(f) ? undefined : ix.foldedAliases.get(f);
  return a ? asciiLower(a.host.name) : f;
}

function mostUsed(spellings: Map<string, number> | undefined): string {
  let best = '';
  let n = 0;
  if (spellings) for (const [s, c] of spellings) if (c > n || (c === n && s < best)) [best, n] = [s, c];
  return best;
}

/** The one address a name stands for (its list entry's, the only one written beside it, a model object's only one), or ''. */
function soleAddress(ix: HostIndex, u: HostNameUse): string {
  if (u.host) return addressKey(u.host.ip);
  if (u.addresses.size) return u.addresses.size === 1 ? (u.addresses.keys().next().value as string) : '';
  const own = u.source === 'model' ? ix.refAddresses(u.name) : [];
  return own.length === 1 ? addressKey(own[0]) : '';
}

function buildUsage(ix: HostIndex, lists: readonly HostRowList[]): HostUsage {
  const names = new Map<string, HostNameUse>();
  const all = new Map<string, Set<number>>();
  const start = (id: string, name: string, source: HostSource, host?: RuleHost): HostNameUse => {
    const u: HostNameUse = { name, source, ...(host ? { host } : {}), rules: 0, addresses: new Map(), without: new Set(), invalid: false };
    names.set(id, u);
    all.set(id, new Set());
    return u;
  };
  for (const [f, h] of ix.folded) start(f, h.name, 'list', h);
  // (the same address text stands in many rows: read each once)
  const read = new Map<string, CellAddress>();
  const addressOf = (col: string, raw: string | undefined): CellAddress => {
    const k = (isNatColumn(col) ? 'n' : 'c') + (raw || '');
    return read.get(k) || read.set(k, cellAddress(col, raw)).get(k)!;
  };
  let serial = 0;
  for (const l of lists)
    for (const r of l.rows) {
      serial++;
      for (const col of ['s-host', 'd-host'] as const) {
        const label = cellText(r[col]);
        if (!label || label.length > CELL_MAX || asciiLower(label) === 'any') continue;
        const id = hostIdentity(ix, label);
        let u = names.get(id);
        if (!u) u = start(id, mostUsed(ix.spellings.get(id)), 'rules');
        if (u.source === 'rules' && ix.isReference(label)) {
          u.source = 'model';
          u.name = label;
        }
        (all.get(id) as Set<number>).add(serial);
        const acol = pairedAddressColumn(l.kind, r, col);
        const c = acol ? addressOf(acol, r[acol]) : null;
        if (c && c.state === 'address') (u.addresses.get(c.key) || u.addresses.set(c.key, { text: c.text, rows: new Set() }).get(c.key)!).rows.add(serial);
        else if (c && c.state === 'invalid') u.invalid = true;
        else u.without.add(serial);
      }
    }
  const byAddress = new Map<string, SharedAddress>();
  for (const [id, u] of names) {
    u.rules = (all.get(id) as Set<number>).size;
    const sole = soleAddress(ix, u);
    // a listed name stands for the list's address; any other for each address written beside it
    const keys = u.host ? (sole ? [sole] : []) : u.addresses.size ? Array.from(u.addresses.keys()) : sole ? [sole] : [];
    for (const key of keys) {
      const at = u.addresses.get(key);
      const rows = new Set(at ? at.rows : []);
      if (key === sole) for (const n of u.without) rows.add(n);
      const text = hostListAddress(u.host ? u.host.ip : at ? at.text : ix.refAddresses(u.name)[0]);
      const g = byAddress.get(key) || byAddress.set(key, { key, address: text, names: [] }).get(key)!;
      g.names.push({ name: u.name, source: u.source, rules: rows.size, ...(u.host && u.host.aliases && u.host.aliases.length ? { aliases: u.host.aliases } : {}) });
    }
  }
  const shared: SharedAddress[] = [];
  for (const g of byAddress.values()) {
    if (g.names.length < 2) continue;
    g.names.sort((a, b) => b.rules - a.rules || (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
    // a device and its own interface ("fw", "fw:in") are one model object written in two ways
    const own = new Set(g.names.map((n) => (n.source === 'model' ? asciiLower(n.name.split(':')[0]) : asciiLower(n.name))));
    if (own.size > 1) shared.push(g);
  }
  shared.sort((a, b) => (a.key < b.key ? -1 : a.key > b.key ? 1 : 0));
  return { names, byAddress, shared, sharedKeys: new Set(shared.map((g) => g.key)) };
}

/** Every address with the names that stand for it and their rule counts, by `addressKey`. */
export function addressNames(ix: HostIndex): Map<string, SharedName[]> {
  return new Map(Array.from(ix.usage().byAddress, ([k, g]) => [k, g.names]));
}

/** The addresses two names or more stand for: what validation reports once each (`host-address-shared`). */
export function sharedAddresses(ix: HostIndex): SharedAddress[] {
  return ix.usage().shared;
}

const countRules = (n: number): string => (n === 1 ? '1 rule' : `${n} rules`);

/** The most names a message lists: it stands at every cell of the address, and an address can have thousands of names. */
const NAMES_SHOWN = 5;

/** "SHOP (3 rules) and web-shop (1 rule)": the names of a shared address, without `except`; many: the first, "and 12 more". */
export function sharedNamesText(g: SharedAddress, except = ''): string {
  const t: string[] = [];
  const total = g.names.length - (except ? 1 : 0);
  for (let i = 0; i < g.names.length && t.length < NAMES_SHOWN; i++) if (g.names[i].name !== except) t.push(`${g.names[i].name} (${countRules(g.names[i].rules)})`);
  if (total > t.length) t.push(`${total - t.length} more`);
  return t.length < 2 ? t.join('') : `${t.slice(0, -1).join(', ')} and ${t[t.length - 1]}`;
}

/** The shared address a cell takes part in, or null. */
function sharedOf(kind: RulesetKind, row: RulesetRow, column: 's-host' | 'd-host', ix: HostIndex): { group: SharedAddress; name: string } | null {
  const usage = ix.usage();
  if (!usage.shared.length) return null;
  const u = usage.names.get(hostIdentity(ix, cellText(row[column])));
  if (!u) return null;
  const acol = pairedAddressColumn(kind, row, column);
  const c = acol ? cellAddress(acol, row[acol]) : null;
  if (c && c.state === 'invalid') return null;
  const key = c && c.key ? c.key : soleAddress(ix, u);
  if (!key || !usage.sharedKeys.has(key)) return null;
  // (does the name stand for this address? the rule of buildUsage, without a search through the names)
  const member = !u.host && u.addresses.size ? u.addresses.has(key) : key === soleAddress(ix, u);
  return member ? { group: usage.byAddress.get(key) as SharedAddress, name: u.name } : null;
}

export type HostMarkKind = 'listed' | 'address' | 'case' | 'other-case' | 'shared-address' | 'plain';

/** A cell to set to fix a mark (one click). */
export interface HostFix {
  column: string;
  value: string;
}

export interface HostMark {
  kind: HostMarkKind;
  /** the host cell */
  column: 's-host' | 'd-host';
  /** the list's entry (listed, address, case, and shared-address when the name is listed) */
  host?: RuleHost;
  /** the cell writes an alias of `host` */
  alias?: boolean;
  /** shared-address: the address with all its names */
  shared?: SharedAddress;
  /** shared-address: the name in `shared` this cell stands for */
  name?: string;
  /** the warning's text (address, case, other-case, shared-address) */
  message?: string;
  fix?: HostFix;
}

/** The mark of one host cell of a row (null: the cell is empty or a model reference). */
export function hostMark(kind: RulesetKind, row: RulesetRow, column: 's-host' | 'd-host', ix: HostIndex): HostMark | null {
  const label = cellText(row[column]);
  if (!label || label.length > CELL_MAX || asciiLower(label) === 'any') return null;
  const shared = (more: Partial<HostMark> = {}): HostMark | null => {
    const s = sharedOf(kind, row, column, ix);
    return s ? { kind: 'shared-address', column, ...more, shared: s.group, name: s.name, message: `${s.group.address} is also named ${sharedNamesText(s.group, s.name)}` } : null;
  };
  if (ix.isReference(label)) return shared();
  const own = ix.exact.get(label);
  const listed = own || ix.aliases.get(label);
  const alias = !own && listed ? { alias: true } : {};
  if (listed) {
    const acol = pairedAddressColumn(kind, row, column);
    if (acol) {
      const want = addressKey(listed.ip);
      const have = cellAddressKey(acol, row[acol]);
      if (want && have && want !== have) {
        const value = addressCellValue(acol, listed.ip);
        return { kind: 'address', column, host: listed, ...alias, message: `${label} is ${listed.ip} in the host list`, ...(value ? { fix: { column: acol, value } } : {}) };
      }
    }
    return shared({ host: listed, ...alias }) || { kind: 'listed', column, host: listed, ...alias };
  }
  const f = asciiLower(label);
  const other = ix.folded.get(f);
  if (other) return { kind: 'case', column, host: other, message: `The host list writes ${other.name}`, fix: { column, value: other.name } };
  const oa = ix.foldedAliases.get(f);
  if (oa) return { kind: 'case', column, host: oa.host, alias: true, message: `The host list writes ${oa.alias}`, fix: { column, value: oa.alias } };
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
  return shared() || { kind: 'plain', column };
}

/**
 * The host problems of a row (warnings): what validation reports and the editor marks. A shared address is the
 * model's, not one row's: the editor asks for it at each cell (`shared`), validation reports it once per address
 * (the check `host-address-shared`).
 */
export function hostProblems(kind: RulesetKind, row: RulesetRow, ix: HostIndex, shared = false): RowProblem[] {
  const out: RowProblem[] = [];
  for (const col of ['s-host', 'd-host'] as const) {
    const m = hostMark(kind, row, col, ix);
    if (!m || !m.message || (m.kind === 'shared-address' && !shared)) continue;
    // (a label the export leaves out has its own warning; the marks quote the label)
    if (!ix.isReference(cellText(row[col])) && freeTextProblem(row[col])) continue;
    const at = m.kind === 'address' ? (pairedAddressColumn(kind, row, col) as string) : col;
    out.push({ column: at, value: cellText(row[at]).slice(0, 80), expected: m.fix ? m.fix.value : '', message: `${col}: ${m.message}`, severity: 'warning' });
  }
  return out;
}

/** The rules (cells) that use a host: host cells whose text equals its name (or one of `aliases`), ignoring case. */
export interface HostUseCell {
  list: number;
  row: number;
  column: string;
}

export function hostUses(name: string, lists: readonly HostRowList[], aliases: readonly string[] = []): { rules: number; cells: HostUseCell[] } {
  const f = new Set([name].concat(aliases).map(asciiLower));
  const cells: HostUseCell[] = [];
  let rules = 0;
  lists.forEach((l, li) =>
    l.rows.forEach((r, ri) => {
      let used = false;
      for (const col of ['s-host', 'd-host']) {
        const t = cellText(r[col]);
        if (t && f.has(asciiLower(t))) {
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
 * A cell that writes an alias keeps the alias; its address follows.
 * Deleting a host changes no rule.
 */
export function hostEditChanges(before: RuleHost, after: RuleHost, lists: readonly HostRowList[]): HostCellChange[] {
  const out: HostCellChange[] = [];
  const oldKey = addressKey(before.ip);
  const newKey = addressKey(after.ip);
  const named = asciiLower(before.name);
  for (const u of hostUses(before.name, lists, before.aliases).cells) {
    const l = lists[u.list];
    const r = l.rows[u.row];
    const cur = cellText(r[u.column]);
    if (cur !== after.name && asciiLower(cur) === named) out.push({ ...u, before: cur, after: after.name });
    // (an old address that is none matches no cell: without this, ANY, empty and invalid cells would count as holding it)
    if (!oldKey || oldKey === newKey) continue;
    const acol = pairedAddressColumn(l.kind, r, u.column as 's-host' | 'd-host');
    if (!acol || cellAddressKey(acol, r[acol]) !== oldKey) continue;
    const value = addressCellValue(acol, after.ip);
    if (!value) continue;
    out.push({ list: u.list, row: u.row, column: acol, before: cellText(r[acol]), after: value });
  }
  return out;
}

export interface HostListProblem {
  index: number;
  field: 'name' | 'ip' | 'description' | 'aliases';
  /** the alias concerned (field aliases): its position in the entry's list */
  alias?: number;
  message: string;
}

/** Why a host list (as it would be written) is not valid: per entry index, its problems (errors). The names and aliases by hostNamesProblems. */
export function hostListProblems(hosts: readonly RuleHost[]): HostListProblem[] {
  const out: HostListProblem[] = hostNamesProblems(hosts).map((p) => ({ index: p.index, field: p.field, ...(p.alias === null ? {} : { alias: p.alias }), message: p.message }));
  hosts.forEach((h, index) => {
    const ip = hostIpProblem(h.ip);
    if (ip) out.push({ index, field: 'ip', message: ip });
    if (h.description !== undefined && h.description.length > HOST_LIMITS.description) out.push({ index, field: 'description', message: `a description has at most ${HOST_LIMITS.description} characters` });
  });
  if (hosts.length > HOST_LIMITS.hosts) out.push({ index: HOST_LIMITS.hosts, field: 'name', message: `too many hosts: at most ${HOST_LIMITS.hosts}` });
  return out;
}

/**
 * The first problem `after` has that `before` did not have (an edit is not refused for what was wrong already), or null.
 * Problems are told apart by the text they are about, and counted: the names' messages never quote a bad name.
 */
export function newHostListProblem(before: readonly RuleHost[], after: readonly RuleHost[]): string | null {
  const keyOf = (hosts: readonly RuleHost[], p: HostListProblem): string => {
    const h = hosts[p.index];
    const about = p.field === 'aliases' ? (p.alias === undefined ? h.name : (h.aliases as string[])[p.alias]) : (h && h[p.field]) || '';
    return JSON.stringify([p.field, about, p.message]);
  };
  const had = new Map<string, number>();
  for (const p of hostListProblems(before)) had.set(keyOf(before, p), (had.get(keyOf(before, p)) || 0) + 1);
  for (const p of hostListProblems(after)) {
    const k = keyOf(after, p);
    const n = had.get(k) || 0;
    if (!n) return p.message;
    had.set(k, n - 1);
  }
  return null;
}

// ----------------------------------------------------------------- one address, two names: the fixes

/**
 * "Use X everywhere": every host cell that names another name of the group gets `keep`. A name can also stand for other
 * addresses: only its cells with THIS address change, and its cells without one when this is its only address.
 */
export function useNameChanges(ix: HostIndex, group: SharedAddress, keep: string, lists: readonly HostRowList[]): HostCellChange[] {
  const out: HostCellChange[] = [];
  const kept = hostIdentity(ix, keep);
  const usage = ix.usage();
  const others = new Set(group.names.map((n) => hostIdentity(ix, n.name)).filter((id) => id !== kept));
  lists.forEach((l, list) =>
    l.rows.forEach((r, row) => {
      for (const column of ['s-host', 'd-host'] as const) {
        const before = cellText(r[column]);
        if (!before) continue;
        const id = hostIdentity(ix, before);
        if (!others.has(id)) continue;
        const acol = pairedAddressColumn(l.kind, r, column);
        const c = acol ? cellAddress(acol, r[acol]) : null;
        if (c && c.state === 'invalid') continue;
        const key = c && c.key ? c.key : soleAddress(ix, usage.names.get(id) as HostNameUse);
        if (key === group.key) out.push({ list, row, column, before, after: keep });
      }
    }),
  );
  return out;
}

/**
 * The host list after a choice for a shared address. The group's other list entries go. The kept name's entry stays; when
 * it has none, it takes the place of the first entry that goes, or is added (a model object is never written unless both
 * names are kept). With `aliases` ("Keep both names") the entry also records the group's other names and their aliases.
 */
export function listWithChoice<H extends RuleHost>(hosts: readonly H[], group: SharedAddress, keep: string, aliases: boolean): Array<H | RuleHost> {
  const f = asciiLower(keep);
  const inGroup = new Set(group.names.map((n) => asciiLower(n.name)));
  const goes = (h: RuleHost): boolean => asciiLower(h.name) !== f && inGroup.has(asciiLower(h.name)) && addressKey(h.ip) === group.key;
  const main = hosts.find((h) => asciiLower(h.name) === f);
  const gone = hosts.filter(goes);
  const chosen = group.names.find((n) => asciiLower(n.name) === f);
  if (!main && !aliases && chosen && chosen.source === 'model') return hosts.filter((h) => !goes(h));
  const from: H | RuleHost = main || (gone.length ? { ...gone[0], name: keep } : { name: keep, ip: group.address });
  const entry = { ...from };
  delete entry.aliases;
  let own = (main && main.aliases) || [];
  if (aliases) {
    const seen = new Set([f]);
    own = own.concat(group.names.map((n) => n.name), ...gone.map((h) => h.aliases || [])).filter((a) => !seen.has(asciiLower(a)) && !!seen.add(asciiLower(a)));
    const described = gone.find((h) => h.description);
    if (!entry.description && described) entry.description = described.description;
  }
  if (own.length) entry.aliases = own;
  const out: Array<H | RuleHost> = [];
  let put = false;
  for (const h of hosts) {
    if (h === main || (!main && h === gone[0])) {
      out.push(entry);
      put = true;
    } else if (!goes(h)) out.push(h);
  }
  if (!put) out.push(entry);
  return out;
}

// ----------------------------------------------------------------- the hosts the rules name

/**
 * The address of a name that only the rules use, when it is clear: exactly one address beside it, and no text beside it
 * that is no address (empty and ANY cells say nothing). Else why not, with the addresses to choose from.
 */
export function clearAddress(u: HostNameUse): { ip: string } | { problem: string; choices: string[] } {
  const choices = Array.from(u.addresses.values(), (a) => hostListAddress(a.text));
  if (choices.length > 1) return { problem: `the rules write ${choices.length} addresses beside it`, choices };
  // (the cell's text is not quoted: it can hold line breaks and direction characters)
  if (u.invalid) return { problem: 'a rule writes something beside it that is no address', choices };
  if (!choices.length) return { problem: 'no rule writes an address beside it', choices };
  const p = hostIpProblem(choices[0]);
  return p ? { problem: p, choices: [] } : { ip: choices[0] };
}

/** The hosts Apply adds to the list: names only the rules use whose address is clear. Sorted by name. */
export function hostsFromRules(ix: HostIndex): RuleHost[] {
  const out: RuleHost[] = [];
  for (const u of ix.usage().names.values()) {
    if (u.source !== 'rules' || hostNameProblem(u.name)) continue;
    const a = clearAddress(u);
    if ('ip' in a) out.push({ name: u.name, ip: a.ip });
  }
  return out.sort(byName);
}

const byName = (a: { name: string }, b: { name: string }): number => {
  const x = asciiLower(a.name);
  const y = asciiLower(b.name);
  return x < y ? -1 : x > y ? 1 : a.name < b.name ? -1 : a.name > b.name ? 1 : 0;
};

/** ok; needs an address; one address, two names; other names kept as aliases; a name or an entry the list can't hold. */
export type HostState = 'ok' | 'needs-address' | 'shared-address' | 'aliases' | 'invalid';

/** One row of the Hosts panel. */
export interface HostListRow {
  name: string;
  /** the address, or '' when there is none or no single one */
  address: string;
  source: HostSource;
  state: HostState;
  /** what is wrong, in words ('' when nothing is) */
  problem: string;
  /** needs-address: the addresses the rules write, to choose from; a model object: its addresses */
  choices: string[];
  /** shared-address: the group, for the band and the choice */
  shared?: SharedAddress;
  aliases: readonly string[];
  description: string;
  /** the rules that name it, over every device */
  rules: number;
  host?: RuleHost;
}

/** Every host the list has or the rules name, one row per name, sorted by name: the Hosts panel's list. */
export function hostListRows(ix: HostIndex): HostListRow[] {
  const usage = ix.usage();
  const group = new Map<string, SharedAddress>();
  for (const g of usage.shared) for (const n of g.names) if (!group.has(n.name)) group.set(n.name, g);
  const bad = new Map<RuleHost, string>();
  for (const p of hostListProblems(ix.hosts)) {
    const h = ix.hosts[p.index];
    if (h && !bad.has(h)) bad.set(h, p.message);
  }
  const out: HostListRow[] = [];
  const row = (u: HostNameUse, h: RuleHost | undefined): HostListRow => {
    const r: HostListRow = { name: h ? h.name : u.name, address: h ? h.ip : '', source: u.source, state: 'ok', problem: '', choices: [], aliases: (h && h.aliases) || [], description: (h && h.description) || '', rules: u.rules, ...(h ? { host: h } : {}) };
    if (u.source === 'rules') {
      const a = clearAddress(u);
      if ('ip' in a) r.address = a.ip;
      else Object.assign(r, { state: 'needs-address', problem: a.problem, choices: a.choices });
    } else if (u.source === 'model') {
      r.choices = ix.refAddresses(u.name).map(hostListAddress);
      if (r.choices.length === 1) r.address = r.choices[0];
    }
    const wrong = h ? bad.get(h) : u.source === 'rules' ? hostNameProblem(u.name) : null;
    const g = group.get(r.name);
    if (g) r.shared = g;
    if (wrong) Object.assign(r, { state: 'invalid', problem: wrong });
    else if (g && r.state === 'ok') Object.assign(r, { state: 'shared-address', problem: `${g.address} is also named ${sharedNamesText(g, r.name)}` });
    else if (r.state === 'ok' && r.aliases.length) r.state = 'aliases';
    return r;
  };
  for (const u of usage.names.values()) if (!u.host) out.push(row(u, undefined));
  // (every entry, also a second one with a name taken: it has to be seen to be put right)
  for (const h of ix.hosts) out.push(row(usage.names.get(asciiLower(h.name)) as HostNameUse, h));
  return out.sort(byName);
}

// ----------------------------------------------------------------- suggestions while typing

/** A name with one address, as a suggestion ('' when it has none). */
export interface HostChoice {
  name: string;
  address: string;
  source: HostSource;
}

const SOURCE_ORDER: { [s in HostSource]: number } = { list: 0, rules: 1, model: 2 };

/**
 * What the host and address cells suggest: the list's entries (and their aliases), the names the rules use with each
 * address beside them, and the model's objects with each address. Build it once per index.
 */
export function hostChoices(ix: HostIndex, objects: ReadonlyArray<{ name: string; addresses: readonly string[] }> = []): HostChoice[] {
  const out: HostChoice[] = [];
  const seen = new Set<string>();
  const add = (name: string, address: string, source: HostSource): void => {
    // (a name with invisible or direction characters could reorder the address shown beside it)
    if (hostNameProblem(name)) return;
    const k = asciiLower(name) + '\u0000' + addressKey(address);
    if (seen.has(k)) return;
    seen.add(k);
    out.push({ name, address: hostListAddress(address), source });
  };
  for (const h of ix.hosts) for (const n of [h.name].concat(h.aliases || [])) add(n, hostIpProblem(h.ip) ? '' : h.ip, 'list');
  for (const u of ix.usage().names.values()) {
    if (u.source !== 'rules') continue;
    for (const a of u.addresses.values()) add(u.name, a.text, 'rules');
    if (!u.addresses.size) add(u.name, '', 'rules');
  }
  for (const o of objects) {
    for (const a of o.addresses) add(o.name, a, 'model');
    if (!o.addresses.length) add(o.name, '', 'model');
  }
  return out.sort((a, b) => SOURCE_ORDER[a.source] - SOURCE_ORDER[b.source] || byName(a, b));
}

export interface HostCellSuggestion extends HostChoice {
  /** the cells a click sets, in one step: the host cell and the address cell beside it (only the one when it has no pair) */
  cells: Array<{ col: string; value: string }>;
}

/**
 * The suggestions for a host cell (names that match, or an address that starts so) or an address cell (addresses that
 * match, or a name that starts so), at most `max`: matches at the start first. [] for a column that is neither.
 */
export function suggestHosts(choices: readonly HostChoice[], kind: RulesetKind, row: RulesetRow, column: string, typed: string, max = 50): HostCellSuggestion[] {
  const isHost = column === 's-host' || column === 'd-host';
  const hostCol = isHost ? (column as 's-host' | 'd-host') : pairedHostColumn(kind, row, column);
  if (!hostCol) return [];
  const acol = pairedAddressColumn(kind, row, hostCol);
  const q = asciiLower(cellText(typed));
  const ranks: HostCellSuggestion[][] = [[], [], []];
  for (const c of choices) {
    const main = asciiLower(isHost ? c.name : c.address);
    const at = main.indexOf(q);
    const rank = at === 0 ? 0 : at > 0 ? 1 : asciiLower(isHost ? c.address : c.name).indexOf(q) === 0 ? 2 : -1;
    if (rank < 0 || ranks[rank].length >= max) continue;
    const value = acol && c.address ? addressCellValue(acol, c.address) : '';
    if (!isHost && !value) continue;
    ranks[rank].push({ ...c, cells: [{ col: hostCol as string, value: c.name }].concat(acol && value ? [{ col: acol, value }] : []) });
    if (ranks[0].length >= max) break;
  }
  return ranks[0].concat(ranks[1], ranks[2]).slice(0, max);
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
