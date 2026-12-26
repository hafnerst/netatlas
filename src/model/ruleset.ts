/**
 * The contract of a device's two rulesets (docs/FORMAT.md, "Rulesets"): the
 * communication matrix (ACL and firewall rules, `communication_matrix`) and
 * the NAT rules (`nat_rules`). One definition of their columns, enumerated
 * values, cell grammar, field legend and row ids, shared by validation, the
 * policy engine's reader, the editors, the spreadsheet import and export and
 * the device configuration export — none of them parses a cell on its own.
 *
 *   columns   the exact ids, casing and order of the field contract;
 *   enums     closed lists, read in any case, written in contract spelling;
 *   empty     only priority, bandwith, max-latency and Comment may be empty;
 *             every other empty cell warns (fill it in), except a field that
 *             does not apply to the row's protocol (p-option-* outside ICMP and IPV6 — for IPV6 the
 *             extension header's Next Header and, with 43, the routing type, both optional: empty is no
 *             extension-header condition,
 *             ports outside TCP/UDP/SCTP), which stays empty silently. Empty
 *             never means ANY: a row with an empty matching field is not
 *             evaluated (`matchingGaps`);
 *   icmp      with p-type ICMP a numeric code is one of its type's (`icmpCodeFit`);
 *   ids       `cm-<n>` and `nat-<n>`, unique per model; the next is the
 *             highest of its prefix plus one (`nextId`).
 *
 * Every parser is linear on its input and refuses cells over CELL_MAX
 * characters before it looks at them. Pure, DOM-free.
 */

import { hasHostBits, parseAddress, parseIPv4, parsePrefix } from './ip';
import { icmpCodeProblem } from './icmp-types';
import { literalSecretIn, secretFindingText } from './secret-ref';
import { textProblems } from './text-problems';

export type RulesetKind = 'communication_matrix' | 'nat_rules';
export const RULESET_KINDS: readonly RulesetKind[] = ['communication_matrix', 'nat_rules'];

/** A ruleset's name in a sentence ("the communication matrix"), for messages: never the YAML key. */
export const RULESET_NAME: { readonly [k in RulesetKind]: string } = { communication_matrix: 'the communication matrix', nat_rules: 'the NAT rules' };

/** Closed lists of the contract (REQ §2), in contract spelling. */
export const P_TYPES = ['TCP', 'UDP', 'ICMP', 'IPV4', 'IPV6', 'PIM', 'IGMP', 'GRE', 'AH', 'ESP', 'OSPF', 'SCTP'] as const;
export const DIRS = ['UNI', 'BI', 'MC', 'BC'] as const;
export const ACTIONS = ['ACCEPT', 'ACCEPT_LOG', 'DENY', 'DENY_LOG', 'DENY_REDIRECT', 'REJECT', 'REJECT_LOG', 'INSPECT', 'LOG_ONLY'] as const;
export const PRIORITIES = ['LOW', 'MEDIUM', 'HIGH', 'INTEGRATION', 'DENY', 'LOG_DENY'] as const;
/** (NO_NAT: an exemption, what it matches is not translated and no later source NAT row is tried) */
export const NAT_TYPES = ['DNAT', 'SNAT', 'NO_NAT'] as const;
/** (TCP,UDP: one row for both protocols; UDP,TCP is read as it) */
export const NAT_P_TYPES = ['TCP', 'UDP', 'TCP,UDP', 'ANY'] as const;

export type PType = (typeof P_TYPES)[number];
export type Dir = (typeof DIRS)[number];
export type Action = (typeof ACTIONS)[number];

/** The IP protocol number of each p-type that names one (IPV4 and IPV6 mean every protocol of that version). */
export const P_TYPE_NUMBER: { readonly [p: string]: number } = { TCP: 6, UDP: 17, ICMP: 1, PIM: 103, IGMP: 2, GRE: 47, AH: 51, ESP: 50, OSPF: 89, SCTP: 132 };

/** The p-types that have ports. */
export const PORT_P_TYPES: readonly string[] = ['TCP', 'UDP', 'SCTP'];

/** The longest cell a parser looks at (characters); a longer one is refused unread. */
export const CELL_MAX = 4096;
/** The most items a port list may have. */
export const PORT_LIST_MAX = 64;

/** What a cell holds: its grammar. */
export type CellKind = 'host' | 'cidr' | 'ports' | 'enum' | 'icmp' | 'place' | 'group' | 'text' | 'number' | 'ipv4' | 'nat-to' | 'port' | 'iface';

/** May the cell be empty: `warn` (a warning asks for it) or `allowed`. */
export type EmptyRule = 'warn' | 'allowed';

export interface Legend {
  /** what the field means */
  meaning: string;
  /** the values it takes */
  values: string;
  /** what an empty cell does */
  empty: string;
}

export interface Column {
  /** the contract id: the YAML key, the CSV and XLSX header */
  id: string;
  kind: CellKind;
  /** the closed list of an `enum` column, in contract spelling */
  values?: readonly string[];
  empty: EmptyRule;
  /** a field the evaluation reads: empty, it leaves the row not evaluated */
  matching: boolean;
  /** an address, port or id column (the editor and the XLSX use a monospace font) */
  mono: boolean;
  legend: Legend;
}

const WARNS = 'warns';
const ALLOWED = 'allowed';

const C = (id: string, kind: CellKind, empty: EmptyRule, matching: boolean, legend: Legend, values?: readonly string[]): Column => ({
  id,
  kind,
  empty,
  matching,
  mono: kind === 'cidr' || kind === 'ports' || kind === 'ipv4' || kind === 'nat-to' || kind === 'port' || kind === 'icmp',
  legend,
  ...(values ? { values } : {}),
});

/** The communication matrix's columns, in contract order. */
export const CM_COLUMNS: readonly Column[] = [
  C('s-host', 'host', 'warn', false, { meaning: 'Name of the source: a device, interface or network of the model (kept as a link, renamed with it) or a free label', values: 'text', empty: WARNS }),
  C('s-ip', 'cidr', 'warn', true, { meaning: 'Source address range the rule applies to', values: 'CIDR such as 10.1.0.0/24 or 10.1.0.5/32, or ANY', empty: WARNS }),
  C('s-port', 'ports', 'warn', true, { meaning: 'Source port(s); clients usually use ANY', values: 'ANY, 443, a list 80,443, a range 1024-65535', empty: WARNS }),
  C('d-host', 'host', 'warn', false, { meaning: 'Name of the destination, as s-host', values: 'text', empty: WARNS }),
  C('d-ip', 'cidr', 'warn', true, { meaning: 'Destination address range', values: 'as s-ip', empty: WARNS }),
  C('d-port', 'ports', 'warn', true, { meaning: 'Destination port(s): the service, e.g. 443 for HTTPS', values: 'as s-port', empty: WARNS }),
  C('p-type', 'enum', 'warn', true, { meaning: 'IP protocol of the traffic. IPV4/IPV6 mean every protocol of that IP version', values: P_TYPES.join(', '), empty: WARNS }, P_TYPES),
  C('p-option-type', 'icmp', 'warn', true, { meaning: 'ICMP: the ICMP type, e.g. 8 = echo request. IPV6: an extension header the packet carries, by its Next Header number (0 hop-by-hop, 43 routing, 44 fragment, 60 destination options)', values: 'ANY or 0–255', empty: 'warns for ICMP; for IPV6 no extension-header condition; stays empty otherwise' }),
  C('p-option-code', 'icmp', 'warn', true, { meaning: 'ICMP: the code within the type. IPV6 with p-option-type 43: the routing header type, e.g. 0 = RH0', values: 'ANY or 0–255', empty: 'warns for ICMP; for IPV6 no routing-type condition; stays empty otherwise' }),
  C('dir', 'enum', 'warn', true, { meaning: 'Who may open the connection. UNI: the source opens, replies pass on a stateful device. BI: either side opens. MC: a multicast flow (UDP to a group address). BC: a broadcast flow. MC and BC are labels for reading and filtering', values: DIRS.join(', '), empty: WARNS }, DIRS),
  C('action', 'enum', 'warn', true, { meaning: 'What the device does with matching traffic. ACCEPT lets it through. DENY drops it silently. REJECT refuses it with a TCP reset or ICMP unreachable. The _LOG forms do the same and log it. DENY_REDIRECT sends it out of the egress port instead of its normal route. INSPECT lets it through for further inspection, if the device supports it. LOG_ONLY logs it and leaves the decision to the next rule', values: ACTIONS.join(', '), empty: WARNS }, ACTIONS),
  C('ingress', 'place', 'warn', true, { meaning: 'Where the traffic enters this device: an interface or a zone. A filter group goes into filter-group', values: 'an interface, a zone, ANY, or an IPsec peer as ipsec:partner-b (what came through its tunnel)', empty: WARNS }),
  C('egress', 'place', 'warn', true, { meaning: 'Where the traffic leaves this device: an interface or a zone. For DENY_REDIRECT: the physical port it is sent out of', values: 'an interface, a zone or ANY; a physical port for DENY_REDIRECT', empty: WARNS }),
  C('description', 'text', 'warn', false, { meaning: 'Short purpose of the rule, e.g. "web access to the shop"', values: 'text', empty: WARNS }),
  C('priority', 'enum', 'allowed', false, { meaning: 'Business importance of the flow. Not the evaluation order: the row order is', values: PRIORITIES.join(', '), empty: ALLOWED }, PRIORITIES),
  C('filter-group', 'group', 'warn', true, { meaning: 'The device\'s filter group (policy.filter_groups) this row belongs to, never a zone: zones go into ingress and egress. The group\'s bindings say on which interface or zone, and in which direction, it applies', values: 'a filter group of this device', empty: WARNS }),
  C('bandwith', 'number', 'allowed', false, { meaning: 'Expected bandwidth of the flow, for planning; not enforced', values: 'number ≥ 0, Mbit/s', empty: ALLOWED }),
  C('max-latency', 'number', 'allowed', false, { meaning: 'Highest acceptable latency of the flow, for planning; not enforced', values: 'number ≥ 0, ms', empty: ALLOWED }),
  C('source', 'text', 'warn', false, { meaning: 'Where the communication is documented, e.g. a ticket, a document or a page; free text', values: 'text', empty: WARNS }),
  C('Comment', 'text', 'allowed', false, { meaning: 'Free remark', values: 'text', empty: ALLOWED }),
];

/** The NAT rules' columns, in contract order. */
export const NAT_COLUMNS: readonly Column[] = [
  C('nat-type', 'enum', 'warn', true, { meaning: 'DNAT changes the destination: publishes an inside service at an outside address. SNAT changes the source: hides inside hosts behind an outside address. NO_NAT exempts: what it matches is not translated, and no later row is tried', values: NAT_TYPES.join(', '), empty: WARNS }, NAT_TYPES),
  C('s-host', 'host', 'warn', false, { meaning: 'The original source (SNAT: the inside hosts or network being translated; NO_NAT: whose traffic is not)', values: 'text, or a model reference; for NO_NAT also a network such as 10.1.0.0/16', empty: WARNS }),
  C('d-host', 'host', 'warn', false, { meaning: 'The original destination (DNAT: the published service; NO_NAT: towards which nothing is translated)', values: 'text, or a model reference; for NO_NAT also a network such as 10.3.0.0/16, or ANY', empty: WARNS }),
  C('nat-ip', 'ipv4', 'warn', true, { meaning: 'The original IP address to be translated, e.g. 203.0.113.5: the source IP for SNAT, the destination IP for DNAT. A destination NAT rule matches what comes in through the interface whose own network holds this address', values: 'one IPv4 address', empty: WARNS }),
  C('translation-ip', 'nat-to', 'warn', true, { meaning: 'The address after translation: for DNAT the inside server, for SNAT the outside address. A source NAT rule translates what leaves through the interface whose own network holds this address. SNAT may name an interface of the device instead: its address then counts (masquerade)', values: 'one IPv4 address; for SNAT also an interface', empty: WARNS }),
  C('p-type', 'enum', 'warn', true, { meaning: 'Protocol of the translated traffic. TCP,UDP translates both with one rule, ANY every protocol (the ports then stay empty)', values: 'TCP, UDP, TCP,UDP or ANY', empty: 'warns; such a rule isn\'t simulated' }, NAT_P_TYPES),
  C('nat-port', 'port', 'warn', true, { meaning: 'Original destination port', values: '1–65535', empty: WARNS }),
  C('translation-port', 'port', 'warn', true, { meaning: 'Port after translation', values: '1–65535', empty: WARNS }),
  C('network-interface', 'iface', 'warn', true, { meaning: 'The inbound interface for SNAT rules, on this device, e.g. eth0. For DNAT rules the outbound interface, optional: routing decides it', values: 'an interface of this device', empty: 'warns for SNAT; may stay empty for DNAT' }),
  C('Comment', 'text', 'allowed', false, { meaning: 'Free remark', values: 'text', empty: ALLOWED }),
];

export const COLUMNS: { readonly [k in RulesetKind]: readonly Column[] } = { communication_matrix: CM_COLUMNS, nat_rules: NAT_COLUMNS };

/** The column ids of a ruleset, in contract order. */
export function columnIds(kind: RulesetKind): string[] {
  return COLUMNS[kind].map((c) => c.id);
}

/** A column of a ruleset by its id, or undefined. */
export function columnOf(kind: RulesetKind, id: string): Column | undefined {
  return COLUMNS[kind].find((c) => c.id === id);
}

/**
 * The keys a row has in the YAML: its `id`, the contract's columns, and `relation` (optional, NetAtlas's: the
 * relation the row serves; never matched).
 */
export function rowKeys(kind: RulesetKind): string[] {
  return ['id'].concat(columnIds(kind), ['relation']);
}

/** A row as written: each field's text (trimmed), absent or '' when empty. */
export interface RulesetRow {
  id?: string;
  relation?: string;
  [column: string]: string | undefined;
}

export interface RowProblem {
  /** the column id ('id' for the row id) */
  column: string;
  /** the cell as written; '' for a text that must not be shown (`leftOut`) */
  value: string;
  /** what the cell takes */
  expected: string;
  message: string;
  severity: 'error' | 'warning';
  /** the cell is a free text that the device configuration export leaves out of the row (`freeTextProblem`) */
  leftOut?: true;
}

/** Is a cell empty (absent, or only white space)? */
export function isEmptyCell(v: string | undefined): boolean {
  if (v === undefined) return true;
  for (let i = 0; i < v.length; i++) if (v.charCodeAt(i) > 32) return false;
  return true;
}

/** A cell trimmed of white space at both ends, by a loop (linear). */
export function cellText(v: string | undefined): string {
  if (v === undefined) return '';
  let a = 0;
  let b = v.length;
  while (a < b && v.charCodeAt(a) <= 32) a++;
  while (b > a && v.charCodeAt(b - 1) <= 32) b--;
  return v.slice(a, b);
}

/**
 * Why a free text of a rule (description, source, Comment, a host label) is not written into a device's configuration, or
 * '': it holds a line break, a control or a text-direction character (a generator puts it into one line), or what looks
 * like a secret. The rule of every other free text the export writes. The reason never quotes the text. A cell over
 * CELL_MAX has its own error.
 */
export function freeTextProblem(raw: string | undefined): string {
  const t = cellText(raw);
  if (t === '' || t.length > CELL_MAX) return '';
  const p = textProblems(t, CELL_MAX).find((x) => x.severity === 'error');
  if (p) return p.message;
  const f = literalSecretIn(t, 'prose');
  return f.length ? secretFindingText(f[0], false) : '';
}

/** The warning of a free-text cell that the export leaves out: it names the column and never holds the text. */
function leftOutProblem(col: Column, why: string): RowProblem {
  return { column: col.id, value: '', expected: col.legend.values, message: `${col.id} ${why}; the device configuration leaves this text out`, severity: 'warning', leftOut: true };
}

/** An enumerated value in contract spelling, read in any case; null when it is none of the list. */
/**
 * ASCII upper case: a–z only. The contract's values are ASCII, and String.prototype.toUpperCase maps look-alikes onto
 * them (dotless i \u0131 → I, long s \u017f → S): a value matches only in ASCII.
 */
export function asciiUpper(t: string): string {
  let out = '';
  for (let i = 0; i < t.length; i++) {
    const c = t.charCodeAt(i);
    out += c >= 97 && c <= 122 ? String.fromCharCode(c - 32) : t[i];
  }
  return out;
}

/** ASCII lower case: A–Z only (header spellings: the Kelvin sign \u212a never becomes k). */
export function asciiLower(t: string): string {
  let out = '';
  for (let i = 0; i < t.length; i++) {
    const c = t.charCodeAt(i);
    out += c >= 65 && c <= 90 ? String.fromCharCode(c + 32) : t[i];
  }
  return out;
}

export function parseEnum(values: readonly string[], text: string): string | null {
  const t = cellText(text);
  if (t.length > 32) return null;
  let up = asciiUpper(t);
  // (a pair of protocols in either order, with or without spaces: written TCP,UDP)
  if (up.indexOf(',') >= 0) {
    up = up.split(' ').join('');
    if (up === 'UDP,TCP') up = 'TCP,UDP';
  }
  return values.indexOf(up) >= 0 ? up : null;
}

/** The protocols a NAT row's p-type names, in the order TCP, UDP (ANY: both, and every other one: nat.ts); [] when it is empty or invalid. */
export function natProtocols(ptype: string): Array<'tcp' | 'udp'> {
  const p = parseEnum(NAT_P_TYPES, ptype);
  return p === null ? [] : p === 'TCP,UDP' || p === 'ANY' ? ['tcp', 'udp'] : p === 'TCP' ? ['tcp'] : ['udp'];
}

/** Is a cell ANY (in any case)? */
export function isAny(text: string | undefined): boolean {
  return asciiUpper(cellText(text)) === 'ANY';
}

// ---------------------------------------------------------------- cell grammar (REQ §5)

export type CidrCell = { any: true } | { any: false; text: string; hostBits: boolean } | { problem: string };

/**
 * An address range cell: a CIDR (IPv4 or IPv6, with its prefix length) or ANY. A bare address is refused (write
 * /32 or /128), as is a list; the prefix is never rewritten (host bits set are kept and said: `hostBits`).
 */
export function parseCidrCell(raw: string): CidrCell {
  const t = cellText(raw);
  if (t.length > 64) return { problem: 'too long for an address range' };
  if (asciiUpper(t) === 'ANY') return { any: true };
  if (/[,; ]/.test(t)) return { problem: 'one range per cell: no lists' };
  if (t.indexOf('/') < 0) {
    const a = parseAddress(t);
    return { problem: a ? `a bare address: write ${t}/${a.version === 4 ? 32 : 128}` : `"${t}" is no address range` };
  }
  const p = parsePrefix(t);
  if (!p) return { problem: `"${t}" is no address range` };
  return { any: false, text: t, hostBits: hasHostBits(p) };
}

export interface PortRangeV {
  from: number;
  to: number;
}

export type PortsCell = { any: true } | { any: false; ranges: PortRangeV[] } | { problem: string };

/** One decimal port 1–65535 written without sign, decimals or leading zeros; else null. */
function portNumber(t: string): number | null {
  if (t.length === 0 || t.length > 5) return null;
  for (let i = 0; i < t.length; i++) {
    const c = t.charCodeAt(i);
    if (c < 48 || c > 57) return null;
  }
  if (t.length > 1 && t.charAt(0) === '0') return null;
  const n = Number(t);
  return n >= 1 && n <= 65535 ? n : null;
}

/**
 * A ports cell: ANY, one port (443), a comma list (80,443) or one ascending range (1024-65535). A list and a range
 * are never mixed; -1, 0, 65536, decimals, reversed ranges and empty list items are refused.
 */
export function parsePortsCell(raw: string): PortsCell {
  const t = cellText(raw);
  if (t.length > 6 * PORT_LIST_MAX) return { problem: 'too long for a port list' };
  if (asciiUpper(t) === 'ANY') return { any: true };
  const comma = t.indexOf(',') >= 0;
  const dash = t.indexOf('-') >= 0;
  if (comma && dash) return { problem: 'a list and a range are not mixed: write one or the other' };
  if (dash) {
    const k = t.indexOf('-');
    if (k === 0) return { problem: `"${t}" is no port (1–65535)` };
    const a = portNumber(cellText(t.slice(0, k)));
    const b = portNumber(cellText(t.slice(k + 1)));
    if (a === null || b === null) return { problem: `"${t}" is no range of ports 1–65535` };
    if (a >= b) return { problem: `"${t}" is no ascending range (low-high)` };
    return { any: false, ranges: [{ from: a, to: b }] };
  }
  const parts = t.split(',');
  if (parts.length > PORT_LIST_MAX) return { problem: `more than ${PORT_LIST_MAX} ports in one list` };
  const ranges: PortRangeV[] = [];
  for (const part of parts) {
    const p = cellText(part);
    if (p === '') return { problem: 'an empty item in the list' };
    const n = portNumber(p);
    if (n === null) return { problem: `"${p}" is no port (1–65535)` };
    ranges.push({ from: n, to: n });
  }
  return { any: false, ranges };
}

/** Does a parsed ports cell hold a port? */
export function portsHold(c: PortsCell, port: number): boolean {
  if ('problem' in c) return false;
  if (c.any) return true;
  return c.ranges.some((r) => port >= r.from && port <= r.to);
}

/** One port 1–65535 (a NAT rule's), or a problem. */
export function parsePortCell(raw: string): { port: number } | { problem: string } {
  const t = cellText(raw);
  const n = portNumber(t);
  return n === null ? { problem: `"${t.length > 16 ? t.slice(0, 16) + '…' : t}" is no port (one number 1–65535)` } : { port: n };
}

/** One IPv4 address (a NAT rule's): no prefix, list, range or ANY. */
export function parseIpv4Cell(raw: string): { addr: string } | { problem: string } {
  const t = cellText(raw);
  if (t.length > 15) return { problem: 'one IPv4 address, e.g. 203.0.113.5' };
  if (asciiUpper(t) === 'ANY') return { problem: 'ANY is not allowed: one IPv4 address' };
  if (t.indexOf('/') >= 0) return { problem: 'one IPv4 address, without a prefix length' };
  return parseIPv4(t) ? { addr: t } : { problem: `"${t}" is no IPv4 address` };
}

/** An ICMP type or code: ANY or 0–255. */
export function parseIcmpCell(raw: string): { any: true } | { value: number } | { problem: string } {
  const t = cellText(raw);
  if (asciiUpper(t) === 'ANY') return { any: true };
  if (t.length < 1 || t.length > 3 || /[^0-9]/.test(t) || (t.length > 1 && t.charAt(0) === '0')) return { problem: `"${t.length > 8 ? t.slice(0, 8) + '…' : t}" is no ICMP value (ANY or 0–255)` };
  const n = Number(t);
  return n <= 255 ? { value: n } : { problem: `${t} is over 255` };
}

/** A planning number ≥ 0 (bandwith Mbit/s, max-latency ms): decimals allowed, no sign or unit. */
export function parseNumberCell(raw: string): { value: number } | { problem: string } {
  const t = cellText(raw);
  if (t.length > 20 || !/^[0-9]+(\.[0-9]+)?$/.test(t)) return { problem: `"${t.length > 16 ? t.slice(0, 16) + '…' : t}" is no number ≥ 0 (without a unit)` };
  return { value: Number(t) };
}

// ---------------------------------------------------------------- applicability

/** Does a column apply to a row (by its protocol and NAT type)? One that doesn't must stay empty. */
export function applies(kind: RulesetKind, column: string, row: RulesetRow): boolean {
  if (kind === 'communication_matrix') {
    const p = parseEnum(P_TYPES, row['p-type'] || '');
    if (column === 'p-option-type') return p === 'ICMP' || p === 'IPV6';
    // (IPV6: the routing header's type, only with p-option-type 43)
    if (column === 'p-option-code') return p === 'ICMP' || (p === 'IPV6' && cellText(row['p-option-type']) === '43');
    if (column === 's-port' || column === 'd-port') return p === null || PORT_P_TYPES.indexOf(p) >= 0;
    return true;
  }
  // (a source NAT changes no port: its ports don't apply — PAT allocates, a static SNAT keeps them)
  const t = parseEnum(NAT_TYPES, row['nat-type'] || '');
  if (column === 'nat-port' || column === 'translation-port') return t !== 'SNAT' && t !== 'NO_NAT' && parseEnum(NAT_P_TYPES, row['p-type'] || '') !== 'ANY';
  return true;
}

/** An empty cell that is no gap: IPV6's extension-header columns, where empty means no extension-header condition; a DNAT row's network-interface (its way out follows from routing); a NO_NAT row's addresses (it translates to nothing). */
export function optionalEmpty(kind: RulesetKind, column: string, row: RulesetRow): boolean {
  if (kind === 'nat_rules') {
    const t = parseEnum(NAT_TYPES, row['nat-type'] || '');
    return t === 'DNAT' ? column === 'network-interface' : t === 'NO_NAT' && (column === 'nat-ip' || column === 'translation-ip');
  }
  return (column === 'p-option-type' || column === 'p-option-code') && parseEnum(P_TYPES, row['p-type'] || '') === 'IPV6';
}

/**
 * A NAT row's translation-ip: one IPv4 address, or (a source NAT) an interface of the device, whose address then counts
 * (masquerade). A NO_NAT row names only an interface. What has the dots of an address is read as one.
 */
function translationProblem(raw: string, row: RulesetRow): string | null {
  const t = cellText(raw);
  const type = parseEnum(NAT_TYPES, row['nat-type'] || '');
  const c = parseIpv4Cell(raw);
  const other = t.split('.').length > 3 || isAny(t) || t.length > 64 || /[,;: ]/.test(t);
  if (type === 'NO_NAT') return other ? 'a NO_NAT row translates to nothing: name the interface its traffic leaves by, or leave it empty' : null;
  if (!('problem' in c)) return null;
  return type === 'SNAT' && !other ? null : c.problem;
}

function cellProblem(col: Column, raw: string, row: RulesetRow): string | null {
  if (col.kind === 'nat-to') return translationProblem(raw, row);
  switch (col.kind) {
    case 'cidr': {
      const c = parseCidrCell(raw);
      return 'problem' in c ? c.problem : null;
    }
    case 'ports': {
      const c = parsePortsCell(raw);
      return 'problem' in c ? c.problem : null;
    }
    case 'enum':
      return parseEnum(col.values as readonly string[], raw) ? null : `"${clip(cellText(raw))}" is not one of ${col.legend.values}`;
    case 'icmp': {
      const c = parseIcmpCell(raw);
      return 'problem' in c ? c.problem : null;
    }
    case 'ipv4': {
      const c = parseIpv4Cell(raw);
      return 'problem' in c ? c.problem : null;
    }
    case 'port': {
      const c = parsePortCell(raw);
      return 'problem' in c ? c.problem : null;
    }
    case 'number': {
      const c = parseNumberCell(raw);
      return 'problem' in c ? c.problem : null;
    }
    default:
      return null;
  }
}

/**
 * Does an ICMP row's code fit its type ('' when it does, or when it isn't for this rule to say)? A numeric code needs a
 * numeric type and must be one of that type's codes (model/icmp-types.ts icmpCodeProblem); with the type ANY or empty
 * only ANY is a code. Only for p-type ICMP and cells of good grammar (a bad cell has its own error). An error, as a
 * value written where it doesn't apply is: the row is still evaluated as written (it can only match no real message).
 */
export function icmpCodeFit(row: RulesetRow): string {
  if (parseEnum(P_TYPES, row['p-type'] || '') !== 'ICMP') return '';
  const codeRaw = row['p-option-code'] === undefined ? '' : row['p-option-code'];
  if (isEmptyCell(codeRaw)) return '';
  const code = parseIcmpCell(codeRaw);
  if (!('value' in code)) return '';
  const typeRaw = row['p-option-type'] === undefined ? '' : row['p-option-type'];
  if (isEmptyCell(typeRaw)) return `${code.value} needs a p-option-type: choose the type first, or write ANY`;
  const type = parseIcmpCell(typeRaw);
  if ('any' in type) return `${code.value} is a code of one type, but p-option-type is ANY: choose the type, or write ANY`;
  if ('problem' in type) return '';
  return icmpCodeProblem(type.value, code.value);
}

/** Why a NAT row's port columns don't apply. */
function natPortWhy(row: RulesetRow): string {
  const t = parseEnum(NAT_TYPES, row['nat-type'] || '');
  return t === 'SNAT' ? "doesn't apply to a source NAT rule" : t === 'NO_NAT' ? "doesn't apply to a NO_NAT rule" : "doesn't apply with p-type ANY";
}

function clip(t: string): string {
  return t.length > 40 ? t.slice(0, 40) + '…' : t;
}

/**
 * What is wrong with a row on its own (its cells' grammar, empties, applicability), each with its column, value,
 * what was expected and a message. Errors: a cell that is not of its grammar, one written where it doesn't
 * apply, a cell over CELL_MAX. Warnings: an empty cell that should be filled in, a range with host bits, a free text
 * that the device configuration leaves out (`freeTextProblem`; a host label's is `refProblems`', which knows the model).
 * References (interfaces, zones, groups, hosts) are `refProblems`'.
 */
export function rowProblems(kind: RulesetKind, row: RulesetRow): RowProblem[] {
  const out: RowProblem[] = [];
  const nat = kind === 'nat_rules';
  for (const col of COLUMNS[kind]) {
    const raw = row[col.id];
    const expected = col.legend.values;
    if (raw !== undefined && raw.length > CELL_MAX) {
      out.push({ column: col.id, value: raw.slice(0, 40) + '…', expected, message: `${col.id} is longer than ${CELL_MAX} characters`, severity: 'error' });
      continue;
    }
    const value = raw === undefined ? '' : raw;
    if (!applies(kind, col.id, row)) {
      // (not applicable: empty silently; ANY written in a port column of a port-less protocol is harmless)
      const ipv6Code = col.id === 'p-option-code' && parseEnum(P_TYPES, row['p-type'] || '') === 'IPV6';
      if (!isEmptyCell(value) && !((col.kind === 'ports' || ipv6Code) && isAny(value)))
        out.push({ column: col.id, value, expected: 'empty', message: nat ? `${col.id} ${natPortWhy(row)}: leave it empty` : ipv6Code ? `${col.id} applies to IPV6 only with p-option-type 43 (the routing header's type): leave it empty or ANY` : `${col.id} applies only to ${col.kind === 'icmp' ? 'ICMP and IPV6 (an extension header)' : 'TCP, UDP and SCTP'}: leave it empty`, severity: 'error' });
      continue;
    }
    if (isEmptyCell(value)) {
      if (optionalEmpty(kind, col.id, row)) continue;
      // (SNAT's nat-ip may stay empty when s-host names a network — a PAT: refProblems decides with the model)
      if (nat && col.id === 'nat-ip' && parseEnum(NAT_TYPES, row['nat-type'] || '') === 'SNAT') continue;
      if (col.empty === 'warn') out.push({ column: col.id, value: '', expected, message: col.matching ? `${col.id} is empty: fill it in (an empty field is never ANY; the row isn't ${nat ? 'simulated' : 'evaluated'} until it is)` : `${col.id} is empty: fill it in`, severity: 'warning' });
      continue;
    }
    const p = cellProblem(col, value, row);
    if (p) {
      out.push({ column: col.id, value, expected, message: `${col.id}: ${p}`, severity: 'error' });
      continue;
    }
    const fit = kind === 'communication_matrix' && col.id === 'p-option-code' ? icmpCodeFit(row) : '';
    if (fit) {
      out.push({ column: col.id, value, expected, message: `${col.id}: ${fit}`, severity: 'error' });
      continue;
    }
    if (col.kind === 'text') {
      const why = freeTextProblem(value);
      if (why) out.push(leftOutProblem(col, why));
    }
    if (col.kind === 'cidr') {
      const c = parseCidrCell(value);
      if ('hostBits' in c && c.hostBits) out.push({ column: col.id, value, expected, message: `${col.id}: ${cellText(value)} has host bits set; it matches its whole network (kept as written)`, severity: 'warning' });
    }
  }
  const idText = row.id === undefined ? '' : cellText(row.id);
  if (idText === '') out.push({ column: 'id', value: '', expected: `${ID_PREFIX[kind]}<n>`, message: 'the row has no id: assign one (Assign missing ids)', severity: 'error' });
  else {
    const p = parseRowId(idText);
    if (!p || p.kind !== kind) out.push({ column: 'id', value: idText, expected: `${ID_PREFIX[kind]}<n>`, message: `"${clip(idText)}" is no ${nat ? 'NAT rule' : 'communication matrix'} id (${ID_PREFIX[kind]}1, ${ID_PREFIX[kind]}2 …)`, severity: 'error' });
  }
  return out;
}

/** The header of a file's plain row-id column (the editor's "id"): an import tolerance beside `netatlas-id`, matched without a baseline. */
export const ID_ALIAS = 'id';

/**
 * What is wrong with a cell of the plain `id` column ('' when it is blank or a row id of this ruleset): a warning on
 * import, where the row is then matched by its content.
 */
export function idAliasProblem(kind: RulesetKind, raw: string): string {
  const t = cellText(raw);
  if (t === '') return '';
  const p = parseRowId(t);
  if (p && p.kind === kind) return '';
  // (the cell's text is never quoted: it comes from a file, and the problem carries it as its value)
  return `"${ID_ALIAS}" holds no row id of ${RULESET_NAME[kind]} (${ID_PREFIX[kind]}1, ${ID_PREFIX[kind]}2 …).`;
}

/** What a model reference in s-host / d-host is, as the device's context resolves it. */
export interface HostRef {
  kind: 'device' | 'interface' | 'network';
  /** a network's prefix */
  cidr?: string;
  /** a device's or an interface's written addresses (with their prefix length); more than one makes the name ambiguous as a label for one address */
  addresses?: string[];
}

/** What `refProblems` needs to know about the owning device. */
export interface RulesetDeviceCtx {
  device: string;
  /** its interfaces (physical and logical) */
  interfaces: readonly string[];
  /** its physical ports */
  physical: readonly string[];
  /** its policy's zones */
  zones: readonly string[];
  /** its policy's filter groups */
  groups: readonly string[];
  /** its IPsec peers as an ingress names them (`ipsec:<peer>`): what came in through that peer's tunnel */
  ipsec?: readonly string[];
  /** the prefixes a name or a CIDR in a NO_NAT row's s-host / d-host stands for; [] for none (the row isn't simulated) */
  natNets?(text: string): string[];
  /** a model reference in s-host / d-host, or null for a free label */
  host?(text: string): HostRef | null;
  /** why no single interface holds a NAT row's outside address (model/nat-ways.ts): the row isn't simulated; null when one does */
  natWay?(row: RulesetRow): { column: string; value: string; problem: string } | null;
  /** the interface that is both the inside and the outside of a NAT row (model/nat-ways.ts bothSides) */
  natBothSides?(row: RulesetRow): string | undefined;
  /** the host list's marks as warnings (model/host-list.ts hostProblems); none without a host list or rules to compare */
  hostProblems?(kind: RulesetKind, row: RulesetRow): RowProblem[];
}

/** What is wrong with a row's references to its device (interfaces, zones, groups) and model objects. */
export function refProblems(kind: RulesetKind, row: RulesetRow, ctx: RulesetDeviceCtx): RowProblem[] {
  const out: RowProblem[] = [];
  const has = (list: readonly string[], v: string): boolean => list.indexOf(v) >= 0;
  // a host cell that names no model object is a free label: the rule of the text columns
  const unsafeHosts = new Set<string>();
  for (const col of COLUMNS[kind]) {
    if (col.kind !== 'host') continue;
    const why = freeTextProblem(row[col.id]);
    if (!why || (ctx.host && ctx.host(cellText(row[col.id])))) continue;
    unsafeHosts.add(col.id);
    out.push(leftOutProblem(col, why));
  }
  if (kind === 'communication_matrix') {
    const redirect = parseEnum(ACTIONS, row.action || '') === 'DENY_REDIRECT';
    for (const col of ['ingress', 'egress']) {
      const v = cellText(row[col]);
      if (v === '' || v.length > CELL_MAX) continue;
      if (col === 'egress' && redirect) {
        if (!has(ctx.physical, v)) out.push({ column: col, value: v, expected: `a physical port of ${ctx.device}`, message: `egress: DENY_REDIRECT sends the traffic out of a physical port of ${ctx.device}; "${clip(v)}" is none`, severity: 'error' });
        continue;
      }
      if (isAny(v)) continue;
      if (col === 'ingress' && has(ctx.ipsec || [], v)) continue;
      if (v.slice(0, 6) === 'ipsec:' && !has(ctx.zones, v)) out.push({ column: col, value: v, expected: `an interface or zone of ${ctx.device}, or ANY`, message: col === 'egress' ? 'egress: ipsec:<peer> says where traffic came from: it goes into ingress' : `ingress: ${ctx.device} has no IPsec peer "${clip(v.slice(6))}" (services.vpn.ipsec.peers)`, severity: 'error' });
      else if (!has(ctx.interfaces, v) && !has(ctx.zones, v)) out.push({ column: col, value: v, expected: `an interface or zone of ${ctx.device}, or ANY`, message: `${col}: "${clip(v)}" is no interface or zone of ${ctx.device}`, severity: 'error' });
    }
    const g = cellText(row['filter-group']);
    if (g !== '' && g.length <= CELL_MAX && !has(ctx.groups, g)) out.push({ column: 'filter-group', value: g, expected: `a filter group of ${ctx.device}`, message: `filter-group: ${ctx.device} has no filter group "${clip(g)}" (policy.filter_groups)`, severity: 'error' });
  } else {
    const v = cellText(row['network-interface']);
    if (v !== '' && v.length <= CELL_MAX && !has(ctx.interfaces, v)) out.push({ column: 'network-interface', value: v, expected: `an interface of ${ctx.device}`, message: `network-interface: "${clip(v)}" is no interface of ${ctx.device}`, severity: 'error' });
    const nt = parseEnum(NAT_TYPES, row['nat-type'] || '');
    const to = cellText(row['translation-ip']);
    if ((nt === 'SNAT' || nt === 'NO_NAT') && to !== '' && to.length <= CELL_MAX && !translationProblem(to, row) && 'problem' in parseIpv4Cell(to) && !has(ctx.interfaces, to)) out.push({ column: 'translation-ip', value: to, expected: nt === 'SNAT' ? `one IPv4 address, or an interface of ${ctx.device}` : `an interface of ${ctx.device}, or empty`, message: `translation-ip: "${clip(to)}" is no ${nt === 'SNAT' ? 'IPv4 address and no ' : ''}interface of ${ctx.device}`, severity: 'error' });
    if (nt === 'NO_NAT' && ctx.natNets) {
      for (const col of ['s-host', 'd-host'] as const) {
        const h = cellText(row[col]);
        // (the message quotes the name: not one that is left out)
        if (h !== '' && !unsafeHosts.has(col) && h.length <= CELL_MAX && !isAny(h) && !(col === 's-host' && !isEmptyCell(row['nat-ip'])) && !ctx.natNets(h).length) out.push({ column: col, value: h, expected: 'a device, network or host with an IPv4 address, a network such as 10.3.0.0/16, or ANY', message: `${col}: "${clip(h)}" stands for no IPv4 address or network, so the row isn't simulated`, severity: 'warning' });
      }
    }
    const way = ctx.natWay ? ctx.natWay(row) : null;
    if (way) out.push({ column: way.column, value: way.value, expected: `an address in the network of one interface of ${ctx.device}`, message: `${way.column} ${way.value}: ${way.problem}, so the row isn't simulated (${way.column === 'nat-ip' ? 'it translates what comes in through that interface' : 'it translates what leaves through that interface'})`, severity: 'warning' });
    const both = ctx.natBothSides ? ctx.natBothSides(row) : undefined;
    if (both !== undefined) {
      const snat = parseEnum(NAT_TYPES, row['nat-type'] || '') === 'SNAT';
      out.push({ column: 'network-interface', value: v, expected: snat ? 'the interface the inside traffic comes in on' : 'empty, or the interface towards the inside server', message: `network-interface: ${both} would be both the inside and the outside of this row (the network of ${both} holds its ${snat ? 'translation-ip' : 'nat-ip'})${snat ? '' : v === '' ? ' and its translation-ip' : ': leave it empty, or name the interface towards the inside server'}`, severity: 'warning' });
    }
    if (parseEnum(NAT_TYPES, row['nat-type'] || '') === 'SNAT' && isEmptyCell(row['nat-ip'])) {
      const s = cellText(row['s-host']);
      const r = s && ctx.host ? ctx.host(s) : null;
      if (!r || r.kind !== 'network') out.push({ column: 'nat-ip', value: '', expected: 'one IPv4 address', message: 'nat-ip is empty: fill in the source address, or name a network in s-host (many to one, PAT); the row isn\'t simulated until then', severity: 'warning' });
    }
  }
  if (ctx.hostProblems) for (const p of ctx.hostProblems(kind, row)) out.push(p);
  return out;
}

/** Every problem of a row: its own cells (`rowProblems`), then its references to the device (`refProblems`). */
export function allProblems(kind: RulesetKind, row: RulesetRow, ctx: RulesetDeviceCtx): RowProblem[] {
  return rowProblems(kind, row).concat(refProblems(kind, row, ctx));
}

/**
 * Why a communication-matrix row can't be evaluated on its own cells (an empty or invalid matching field), as
 * short reasons; [] when every matching field is usable. A NAT row's: why it isn't simulated.
 */
export function matchingGaps(kind: RulesetKind, row: RulesetRow): string[] {
  const out: string[] = [];
  for (const col of COLUMNS[kind]) {
    if (!col.matching || !applies(kind, col.id, row)) continue;
    const v = row[col.id];
    if (v !== undefined && v.length > CELL_MAX) {
      out.push(`${col.id} is too long`);
      continue;
    }
    if (isEmptyCell(v)) {
      if (optionalEmpty(kind, col.id, row)) continue;
      if (kind === 'nat_rules' && col.id === 'nat-ip' && parseEnum(NAT_TYPES, row['nat-type'] || '') === 'SNAT') continue;
      out.push(`${col.id} is empty`);
    } else if (cellProblem(col, v as string, row)) out.push(`${col.id} is invalid`);
  }
  return out;
}

// ---------------------------------------------------------------- ids

export const ID_PREFIX: { readonly [k in RulesetKind]: string } = { communication_matrix: 'cm-', nat_rules: 'nat-' };

/** A row id's ruleset and number ("cm-12" → communication_matrix, 12), or null when it is no row id. */
export function parseRowId(text: string): { kind: RulesetKind; n: number } | null {
  const t = cellText(text);
  if (t.length > 24) return null;
  for (const kind of RULESET_KINDS) {
    const p = ID_PREFIX[kind];
    if (t.slice(0, p.length) !== p) continue;
    const d = t.slice(p.length);
    if (!/^[1-9][0-9]{0,14}$/.test(d)) return null;
    return { kind, n: Number(d) };
  }
  return null;
}

/** The next id of a ruleset: its prefix and one more than the highest number among `existing` (every row id of the model). */
export function nextId(kind: RulesetKind, existing: Iterable<string>): string {
  let max = 0;
  for (const id of existing) {
    const p = parseRowId(id);
    if (p && p.kind === kind && p.n > max) max = p.n;
  }
  return ID_PREFIX[kind] + (max + 1);
}

/** `count` new ids in order, after the highest of `existing`. */
export function nextIds(kind: RulesetKind, existing: Iterable<string>, count: number): string[] {
  const first = parseRowId(nextId(kind, existing)) as { n: number };
  const out: string[] = [];
  for (let k = 0; k < count; k++) out.push(ID_PREFIX[kind] + (first.n + k));
  return out;
}

// ---------------------------------------------------------------- canonical text

/** A cell in its canonical spelling: an enumerated value in contract spelling, ANY upper case, else trimmed. */
export function canonicalCell(kind: RulesetKind, column: string, raw: string | undefined): string {
  const t = cellText(raw);
  const col = columnOf(kind, column);
  if (!col || t === '') return t;
  if (col.kind === 'enum') return parseEnum(col.values as readonly string[], t) || t;
  if ((col.kind === 'cidr' || col.kind === 'ports' || col.kind === 'icmp' || col.kind === 'place') && asciiUpper(t) === 'ANY') return 'ANY';
  return t;
}

/**
 * A row's canonical text, for its baseline hash: the contract's columns in order, each canonical (canonicalCell),
 * joined by U+001F. The id and the relation are not part of it.
 */
export function rowCanonical(kind: RulesetKind, row: RulesetRow): string {
  return COLUMNS[kind].map((c) => canonicalCell(kind, c.id, row[c.id])).join('\u001f');
}

/** Header spellings other tools and older templates use, mapped to the contract id. */
export const HEADER_VARIANTS: { readonly [spelling: string]: string } = {
  bandwidth: 'bandwith',
  'max_latency': 'max-latency',
  maxlatency: 'max-latency',
  'max latency': 'max-latency',
};

/** One example value per field, for the Legend sheet and the editor's Legend panel (the legend texts say what a field means; these show it). */
export const LEGEND_EXAMPLES: { readonly [kind in RulesetKind]: { readonly [column: string]: string } } = {
  communication_matrix: {
    's-host': 'web-1',
    's-ip': '10.1.0.0/24',
    's-port': 'ANY',
    'd-host': 'db-1',
    'd-ip': '10.2.0.5/32',
    'd-port': '5432',
    'p-type': 'TCP',
    'p-option-type': '8 (ICMP echo request); 43 (IPV6 routing header)',
    'p-option-code': '0 (ICMP); 0 (IPV6 with 43: RH0)',
    dir: 'UNI',
    action: 'ACCEPT',
    ingress: 'inside',
    egress: 'ANY',
    description: 'web servers to the database',
    priority: 'HIGH',
    'filter-group': 'inbound',
    bandwith: '100',
    'max-latency': '20',
    source: 'CHG-1234',
    Comment: 'reviewed 2026-12',
  },
  nat_rules: {
    'nat-type': 'DNAT',
    's-host': 'internet',
    'd-host': 'web-1',
    'nat-ip': '203.0.113.5',
    'translation-ip': '10.1.0.10',
    'p-type': 'TCP',
    'nat-port': '443',
    'translation-port': '8443',
    'network-interface': 'eth0',
    Comment: 'published shop',
  },
};
