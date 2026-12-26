/**
 * One line of meaning for each value of the closed lists of the contract (p-type, dir, action, priority, nat-type): what the
 * ruleset editor's drop-down shows beside the value. The long explanation stays in the legend (`model/ruleset.ts`); these are the
 * words a person needs to choose. Pure, DOM-free.
 */
import { RulesetKind } from './ruleset';

const P_TYPE: { [v: string]: string } = {
  TCP: 'Stream connections: web, SSH, mail, databases',
  UDP: 'Datagrams: DNS, NTP, VoIP, syslog',
  ICMP: 'Ping and the network’s error messages (needs a type)',
  IPV4: 'Every IP protocol of IPv4',
  IPV6: 'Every IP protocol of IPv6 (optionally one extension header)',
  PIM: 'Multicast routing (protocol 103)',
  IGMP: 'Multicast group membership (protocol 2)',
  GRE: 'Tunnels (protocol 47)',
  AH: 'IPsec authentication header (protocol 51)',
  ESP: 'IPsec encrypted payload (protocol 50)',
  OSPF: 'OSPF routing (protocol 89)',
  SCTP: 'Stream control transmission, e.g. signalling (protocol 132)',
  'TCP,UDP': 'Both, with one NAT rule',
  ANY: 'Every protocol, with one NAT rule; the ports stay empty',
};

const VALUES: { [column: string]: { [v: string]: string } } = {
  'p-type': P_TYPE,
  dir: { UNI: 'The source opens the connection; replies pass on a stateful device', BI: 'Either side may open it', MC: 'A multicast flow (UDP to a group address)', BC: 'A broadcast flow' },
  action: {
    ACCEPT: 'Let it through',
    ACCEPT_LOG: 'Let it through and log it',
    DENY: 'Drop it silently',
    DENY_LOG: 'Drop it silently and log it',
    DENY_REDIRECT: 'Send it out of the egress port instead of its route',
    REJECT: 'Refuse it: a TCP reset or an ICMP unreachable',
    REJECT_LOG: 'Refuse it and log it',
    INSPECT: 'Let it through for further inspection (if the device can)',
    LOG_ONLY: 'Log it and leave the decision to the next row',
  },
  priority: { LOW: 'Nice to have', MEDIUM: 'Normal business flow', HIGH: 'Business-critical', INTEGRATION: 'Needed to integrate a system', DENY: 'A flow that must stay blocked', LOG_DENY: 'A blocked flow that must be logged' },
  'nat-type': { DNAT: 'Changes the destination: publishes an inside service', SNAT: 'Changes the source: hides inside hosts behind an address', NO_NAT: 'Not translated: an exemption from the rows below it' },
};

/** The one-line meaning of a value of a closed list ('' when there is none). */
export function valueHelp(kind: RulesetKind, column: string, value: string): string {
  void kind;
  const t = VALUES[column];
  return t && t[value] ? t[value] : '';
}
