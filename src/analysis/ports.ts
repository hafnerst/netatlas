/**
 * Port rules: the list grammar of the simulation attributes `listening` and
 * a firewall's `allow` ("tcp/443, udp/53, tcp/8000-8080, icmp, any", or
 * "none"), and whether a packet matches such a list. One definition for the simulation
 * (analysis/sim), the static analysis (policy.ts, communication.ts,
 * inspection.ts, listeners.ts) and validation. Pure.
 *
 * The port and range inside an entry is the one grammar of model/port-spec.ts
 * (docs/FORMAT.md, "Ports and port ranges"), which the bare specs of policy
 * rules (net-policy.ts) and separation rules (separation.ts) share. They have
 * no transport and are lists, so this file stays their sibling, not their parser.
 */

import { parsePortRange } from '../model/port-spec';

/** A port rule of a list: a transport and a port range ("tcp/443", "udp/5000-5010"), ICMP, or anything. */
export interface PortRule {
  proto: 'tcp' | 'udp' | 'icmp' | 'any';
  from: number;
  to: number;
}

/** "tcp/443, udp/53, icmp, any" (or "none") → the rules; an error text for a bad entry. */
export function parsePorts(text: string): { list: PortRule[] } | { error: string } {
  const out: PortRule[] = [];
  const t = text.trim();
  if (t.toLowerCase() === 'none') return { list: out };
  for (const raw of t.split(/[,\s]+/).filter((x) => x)) {
    const r = portRule(raw);
    if (!r) return { error: `has "${raw}": write tcp/443, udp/53, tcp/8000-8080, icmp or any` };
    out.push(r);
  }
  if (!out.length) return { error: 'is empty (write none for no entry)' };
  return { list: out };
}

/** One entry: "tcp/443", "udp/5000-5010", "icmp", "any"; null when it is none of them. */
export function portRule(raw: string): PortRule | null {
  const x = raw.trim().toLowerCase();
  if (x === 'icmp' || x === 'any') return { proto: x, from: 0, to: 0 };
  const m = /^(tcp|udp)\/(.*)$/.exec(x);
  if (!m || /\s/.test(m[2])) return null;
  const r = parsePortRange(m[2]);
  return r ? { proto: m[1] as 'tcp' | 'udp', from: r.from, to: r.to } : null;
}

/** The rules as written: "tcp/443, udp/53, icmp". */
export function portsText(list: PortRule[]): string {
  if (!list.length) return '';
  return list.map((r) => (r.proto === 'icmp' || r.proto === 'any' ? r.proto : `${r.proto}/${r.from}${r.to !== r.from ? '-' + r.to : ''}`)).join(', ');
}

/** Does a port rule list match a packet (its transport and destination port; ICMP by its kind)? */
export function portsMatch(list: PortRule[], proto: string, port: number): boolean {
  return list.some((r) => r.proto === 'any' || (r.proto === proto && (proto === 'icmp' || (port >= r.from && port <= r.to))));
}
