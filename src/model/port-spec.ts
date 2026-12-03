/**
 * The one grammar of a port and a port range (docs/FORMAT.md, "Ports and port
 * ranges"). A port is 1–65535; a range is "8000-8080" (low to high, spaces
 * around the dash allowed); a list is comma-separated ("80, 443, 8000-8080").
 * Every parser of a port spec builds on this: the policy rules' `sport` and
 * `dport` (net-policy.ts), the separation rules' `ports` (analysis/separation.ts)
 * and the transport-qualified entries of `listening` and a firewall's `allow`
 * (analysis/ports.ts). Pure, linear on its input.
 */

export const PORT_MIN = 1;
export const PORT_MAX = 65535;

export interface PortRange {
  from: number;
  to: number;
}

/**
 * One port or range ("443", "8000-8080"); null when it is neither, or when a
 * number is outside 1–65535, or the range is reversed.
 */
export function parsePortRange(text: string): PortRange | null {
  const r = scanPortRange(text);
  return r && !r.problem ? r.range! : null;
}

/** What a bad part is: `syntax` (no port or range at all) or `range` (a number outside 1–65535, or reversed). */
export type PortPartProblem = 'syntax' | 'range';

export interface PortPart {
  /** the part as written, trimmed */
  text: string;
  /** set when the part is valid */
  range?: PortRange;
  problem?: PortPartProblem;
}

function scanPortRange(text: string): { range?: PortRange; problem?: PortPartProblem } | null {
  const m = /^([0-9]{1,5})(?:\s*-\s*([0-9]{1,5}))?$/.exec(text.trim());
  if (!m) return { problem: 'syntax' };
  const from = Number(m[1]);
  const to = m[2] !== undefined ? Number(m[2]) : from;
  if (from < PORT_MIN || to > PORT_MAX || from > to) return { problem: 'range' };
  return { range: { from, to } };
}

/** A comma-separated list ("80, 443, 8000-8080") split into its parts, each valid or with its problem. */
export function parsePortList(spec: string): PortPart[] {
  return spec.split(',').map((raw) => {
    const text = raw.trim();
    const r = scanPortRange(text)!;
    return r.range ? { text, range: r.range } : { text, problem: r.problem };
  });
}

/** Does a list hold a port? A bad part matches nothing. */
export function portInList(spec: string, port: number): boolean {
  return parsePortList(spec).some((p) => p.range !== undefined && port >= p.range.from && port <= p.range.to);
}

/** The first problem of a list as a sentence, or null. */
export function portListProblem(spec: string): string | null {
  for (const p of parsePortList(spec)) {
    if (p.problem === 'syntax') return `"${p.text}" is no port or range (443, 8000-8080)`;
    if (p.problem === 'range') return `"${p.text}" is out of 1–65535 or reversed`;
  }
  return null;
}
