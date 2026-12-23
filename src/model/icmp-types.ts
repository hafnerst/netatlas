/**
 * The ICMP types and codes (IANA "ICMP Parameters") and the IPv6 extension headers, by number, as the ruleset editor's
 * p-option-type and p-option-code lists offer them: one table, read by the grid, the bulk edit, the cell rules
 * (model/ruleset.ts: a code must be one of its type's) and the tests. A type that is not here is still valid (0–255)
 * and takes any code; it just has no name. Pure, DOM-free.
 */

export interface IcmpCode {
  code: number;
  name: string;
}

export interface IcmpType {
  type: number;
  name: string;
  codes: readonly IcmpCode[];
}

const T = (type: number, name: string, codes: ReadonlyArray<[number, string]> = []): IcmpType => ({ type, name, codes: codes.map(([code, n]) => ({ code, name: n })) });

/** "No code": the one code (0) of a type that has no others (IANA). */
const NO_CODE: ReadonlyArray<[number, string]> = [[0, 'No code']];

/**
 * ICMP for IPv4 (protocol 1), with every code IANA assigns to each type: a code not listed under its type is a
 * problem (`icmpCodeProblem`). Types not listed here (unassigned, deprecated, experimental, ICMPv6's) take any code.
 */
export const ICMP_TYPES: readonly IcmpType[] = [
  T(0, 'Echo reply', NO_CODE),
  T(3, 'Destination unreachable', [[0, 'Network unreachable'], [1, 'Host unreachable'], [2, 'Protocol unreachable'], [3, 'Port unreachable'], [4, 'Fragmentation needed and DF set'], [5, 'Source route failed'], [6, 'Destination network unknown'], [7, 'Destination host unknown'], [8, 'Source host isolated'], [9, 'Network administratively prohibited'], [10, 'Host administratively prohibited'], [11, 'Network unreachable for the type of service'], [12, 'Host unreachable for the type of service'], [13, 'Communication administratively prohibited'], [14, 'Host precedence violation'], [15, 'Precedence cutoff in effect']]),
  T(4, 'Source quench (deprecated)', NO_CODE),
  T(5, 'Redirect', [[0, 'Redirect for the network'], [1, 'Redirect for the host'], [2, 'Redirect for the type of service and network'], [3, 'Redirect for the type of service and host']]),
  T(8, 'Echo request', NO_CODE),
  T(9, 'Router advertisement', [[0, 'Normal router advertisement'], [16, 'Does not route common traffic']]),
  T(10, 'Router solicitation', NO_CODE),
  T(11, 'Time exceeded', [[0, 'TTL exceeded in transit'], [1, 'Fragment reassembly time exceeded']]),
  T(12, 'Parameter problem', [[0, 'Pointer indicates the error'], [1, 'Missing a required option'], [2, 'Bad length']]),
  T(13, 'Timestamp request', NO_CODE),
  T(14, 'Timestamp reply', NO_CODE),
  T(17, 'Address mask request', NO_CODE),
  T(18, 'Address mask reply', NO_CODE),
  T(42, 'Extended echo request', [[0, 'No error']]),
  T(43, 'Extended echo reply', [[0, 'No error'], [1, 'Malformed query'], [2, 'No such interface'], [3, 'No such table entry'], [4, 'Multiple interfaces satisfy the query']]),
];

/**
 * ICMPv6 numbers below 128 that are also ICMP (IPv4) types, with the codes ICMPv6 gives them. p-type ICMP covers
 * both versions and a row names no version, so these codes are accepted too: ICMPv6 type 4 (parameter problem)
 * has codes 0–10; its type 3 (time exceeded, codes 0–1) is already within ICMP's.
 */
export const ICMPV6_SHARED_CODES: { readonly [type: number]: number } = { 4: 10 };

/** The IPv6 extension headers, by Next Header number (what p-option-type means for IPV6). */
export const IPV6_HEADERS: ReadonlyArray<{ number: number; name: string }> = [
  { number: 0, name: 'Hop-by-hop options' },
  { number: 43, name: 'Routing header' },
  { number: 44, name: 'Fragment header' },
  { number: 60, name: 'Destination options' },
];

/** The routing header's types (what p-option-code means for IPV6 with p-option-type 43). */
export const IPV6_ROUTING_TYPES: ReadonlyArray<{ number: number; name: string }> = [
  { number: 0, name: 'RH0 (deprecated, drop it)' },
  { number: 2, name: 'Mobile IPv6' },
  { number: 3, name: 'RPL source route' },
  { number: 4, name: 'Segment routing (SRH)' },
];

/** The name of a type number ('' when it has none). */
export function icmpTypeName(type: number): string {
  const t = ICMP_TYPES.find((x) => x.type === type);
  return t ? t.name : '';
}

/** "8 (Echo request)", or just the number when it has no name. */
export function icmpTypeLabel(type: number): string {
  const n = icmpTypeName(type);
  return n ? `${type} (${n})` : String(type);
}

/** The codes with a name under a type (none when the type has no named codes). */
export function icmpCodesOf(type: number): readonly IcmpCode[] {
  const t = ICMP_TYPES.find((x) => x.type === type);
  return t ? t.codes : [];
}

/** "3 (Port unreachable)" for a code of a type, or the number. */
export function icmpCodeLabel(type: number, code: number): string {
  const c = icmpCodesOf(type).find((x) => x.code === code);
  return c ? `${code} (${c.name})` : String(code);
}

/**
 * Why a numeric code doesn't fit a numeric ICMP type ('' when it does): the code must be one IANA assigns to the
 * type. A type this table doesn't hold takes any code 0–255.
 */
export function icmpCodeProblem(type: number, code: number): string {
  const t = ICMP_TYPES.find((x) => x.type === type);
  if (!t || t.codes.some((c) => c.code === code)) return '';
  const v6 = ICMPV6_SHARED_CODES[type];
  if (v6 !== undefined && code >= 0 && code <= v6) return '';
  const codes = t.codes.map((c) => c.code);
  const list = codes.length === 1 ? `only code ${codes[0]}` : `the codes ${codes.join(', ')}`;
  return `${code} is no code of ICMP type ${type} (${t.name}): it has ${list}, or write ANY`;
}

/** A cell's text as a whole number 0–255, or null (ANY, empty, or anything else). */
export function icmpNumber(text: string): number | null {
  return /^\d{1,3}$/.test(text.trim()) && Number(text) <= 255 ? Number(text) : null;
}
