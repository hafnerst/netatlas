/**
 * Port rules: the list grammar of the simulation attributes `listening` and
 * a firewall's `allow` ("tcp/443, udp/53, tcp/8000-8080, icmp, any", or
 * "none"), and whether a packet matches such a list. One definition for the simulation
 * (analysis/sim), the static analysis (policy.ts, communication.ts,
 * inspection.ts, listeners.ts) and validation. Pure.
 *
 * Not the bare port specs of a policy rule (model/net-policy.ts portInSpec:
 * "443, 8000-8080") or of a separation rule (separation.ts portMatches, which
 * also takes "any"): those have no transport and treat bad parts differently.
 */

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
  const m = /^(tcp|udp)\/([0-9]{1,5})(?:-([0-9]{1,5}))?$/.exec(x);
  if (!m) return null;
  const from = Number(m[2]);
  const to = m[3] !== undefined ? Number(m[3]) : from;
  if (from < 1 || to > 65535 || to < from) return null;
  return { proto: m[1] as 'tcp' | 'udp', from, to };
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
