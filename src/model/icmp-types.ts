/**
 * The ICMP types and codes (IANA "ICMP Parameters") and the IPv6 extension headers, by number, as the ruleset editor's
 * p-option-type and p-option-code lists offer them: one table, read by the grid, the bulk edit and the tests. Names only for the
 * values people write in rules; a number that is not here is still valid (0–255), it just has no name. Pure, DOM-free.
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

/** ICMP for IPv4 (protocol 1). */
export const ICMP_TYPES: readonly IcmpType[] = [
  T(0, 'Echo reply'),
  T(3, 'Destination unreachable', [[0, 'Network unreachable'], [1, 'Host unreachable'], [2, 'Protocol unreachable'], [3, 'Port unreachable'], [4, 'Fragmentation needed and DF set'], [5, 'Source route failed'], [9, 'Network administratively prohibited'], [10, 'Host administratively prohibited'], [13, 'Communication administratively prohibited']]),
  T(4, 'Source quench (deprecated)'),
  T(5, 'Redirect', [[0, 'Redirect for the network'], [1, 'Redirect for the host'], [2, 'Redirect for the type of service and network'], [3, 'Redirect for the type of service and host']]),
  T(8, 'Echo request'),
  T(9, 'Router advertisement'),
  T(10, 'Router solicitation'),
  T(11, 'Time exceeded', [[0, 'TTL exceeded in transit'], [1, 'Fragment reassembly time exceeded']]),
  T(12, 'Parameter problem', [[0, 'Pointer indicates the error'], [1, 'Missing a required option'], [2, 'Bad length']]),
  T(13, 'Timestamp request'),
  T(14, 'Timestamp reply'),
  T(17, 'Address mask request'),
  T(18, 'Address mask reply'),
  T(42, 'Extended echo request'),
  T(43, 'Extended echo reply'),
];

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

/** A cell's text as a whole number 0–255, or null (ANY, empty, or anything else). */
export function icmpNumber(text: string): number | null {
  return /^\d{1,3}$/.test(text.trim()) && Number(text) <= 255 ? Number(text) : null;
}
