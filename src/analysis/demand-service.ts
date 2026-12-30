/**
 * What a traffic demand's packets are (the optional `service` of a
 * `demands:` entry): with one they carry its protocol and port, and the
 * rules on their way decide them like other traffic; without one no rule
 * is asked, and whatever shows the demand says so. The static side takes
 * the service as its trace's; the simulation gives its packets the layer 4
 * header made here.
 */
import { parseService } from './trace';

/** A layer 4 header, as the simulation's packets have it (its L4). */
export interface DemandL4 {
  proto: 'tcp' | 'udp' | 'icmp';
  num: number;
  sport?: number;
  dport?: number;
  flags?: string[];
  icmpType?: number;
  icmpCode?: number;
  icmpName?: string;
  echoId?: number;
}

/** Said wherever a demand without a service is shown. */
export const DEMAND_NOT_CHECKED = 'not checked against rules (it states no service)';

/** The port of a demand without a service: a load test's (iperf's default). */
export const DEMAND_PORT = 5001;

/** The first source port (an echo's first identifier) of the demands' packets, one per demand. */
const FIRST_SOURCE = 40000;

/**
 * The layer 4 header of a demand's packets; `nth` tells the demands apart.
 * Each packet stands for the demand's flow and is what opens it: a TCP one
 * is a SYN, an ICMP one an echo request, as Trace path decides them.
 */
export function demandL4(service: string | undefined, version: 4 | 6, nth: number): DemandL4 {
  const s = parseService(service);
  if (!s || typeof s === 'string') return { proto: 'udp', num: 17, sport: DEMAND_PORT, dport: DEMAND_PORT };
  const source = FIRST_SOURCE + nth;
  if (s.proto === 'icmp') return { proto: 'icmp', num: version === 4 ? 1 : 58, icmpType: version === 4 ? 8 : 128, icmpCode: 0, icmpName: 'Echo Request', echoId: source };
  if (s.proto === 'tcp') return { proto: 'tcp', num: 6, sport: source, dport: s.port, flags: ['SYN'] };
  return { proto: 'udp', num: 17, sport: source, dport: s.port };
}

/** Is a message a demand's that states its service, so that rules decide it? */
export function ruledDemand(msg: { protocol: string; data?: unknown }): boolean {
  return msg.protocol === 'demand' && !!msg.data && !!(msg.data as { service?: string }).service;
}

/** How the simulation's texts say what decides a demand's packets. */
export function demandRulesText(service: string | undefined): string {
  return service ? `sent as ${service}, decided by the rules on its way` : DEMAND_NOT_CHECKED;
}
