/**
 * One catalog of what NetAtlas implements, read from the definitions that
 * carry it (model/support.ts): the protocols of the simulation
 * (model/sim-profiles.ts), the services (model/service-registry.ts), the
 * application profiles (model/applications.ts), and what the static
 * analysis evaluates (below). The User Manual shows it, and
 * docs/SUPPORT.md is generated from it (scripts/gen-support.mjs), so a
 * statement of support is written once. Each entry says what is
 * implemented and what is left out; docs/LIMITATIONS.md adds the
 * simplifications that cut across them.
 */
import { APP_PROFILES } from './applications';
import { IC_SUPPORT } from './interconnect';
import { SERVICES } from './service-registry';
import { SIM_GROUPS, SIM_PROFILES } from './sim-profiles';
import { Support, SupportLevel } from './support';

/** What a static analysis evaluates, and what it does not (no level: it runs no exchanges). */
export interface AnalysisSupport {
  id: string;
  name: string;
  does: string;
  not: string;
}

/**
 * The analyses (Analyze, Trace path, the design report): what each
 * evaluates from the configured model or a simulation snapshot (the failover
 * time: from a private simulation of the configured model), and what only
 * the simulation (or nothing in NetAtlas) establishes.
 */
export const ANALYSIS_SUPPORT: readonly AnalysisSupport[] = [
  {
    id: 'trace',
    name: 'Path tracing (Trace path)',
    does: 'Longest-prefix forwarding over connected networks, static routes (distance, metric, recursive next hops) and the routes of enabled routing protocols’ adjacencies through the routing-policy subset (advertised prefixes, a default route, redistribution with its origin history, ordered import/export filters, BGP’s one best path: local preference, AS path, eBGP over iBGP, cost, BGP Identifier); the IGPs’ default metrics (OSPF reference bandwidth, IS-IS 10, EIGRP’s composite metric) and their equal-cost paths (up to the device’s maximum paths, 4), VRFs, VRRP / HSRP holders, tunnels with their traced underlay, the layer-2 way through VLANs and Wi-Fi networks; the filtering decision of network policies (routers, Layer 3 switches, firewalls) Security gateways and an inline IDS/IPS’s block list for a given service; NAT of container bridges, the NAT rows’ source translation (noted) and port forwards (traced on).',
    not: 'policy-based routing, MPLS label forwarding, multicast forwarding (the simulation forwards multicast), spanning-tree blocking (the cable way is the shortest one through layer-2 devices), an IDS/IPS that has failed open (a state of the simulation).',
  },
  {
    id: 'policy',
    name: 'ACL / firewall policy',
    does: 'One engine for the path trace, the checks, the design report and the simulation: a router’s, switch’s (a Layer 2 switch’s for what it bridges, port to port) or firewall’s communication matrix in its order (addresses, ports, protocol — TCP, UDP, ICMP type and code, IPV4 / IPV6, the others by number —, ingress, egress, filter groups, UNI / BI), the first row that decides, else the explicit default action; ACCEPT, DENY, REJECT and their _LOG forms, LOG_ONLY (logged, the next row decides), INSPECT (passed and marked), DENY_REDIRECT (out of its egress port to the far end of the cable, Trace path following it); the row that decided named by its id, also for the packets of relations and tunnels through it. A firewall’s routed multicast by its rows when its policy is enabled.',
    not: 'a Layer 2 switch’s REJECT as an answer (it drops), a row with an empty or invalid matching field, a policy not stated (a firewall without one, enabled not written): not evaluated — passed and marked, indeterminate statically (reached is not allowed); the inspection INSPECT asks for; a row by source port for a trace (the simulation decides it per packet); a return decision statically; priority, bandwith and max-latency (planning information); application identification, TLS inspection, user identities, VLAN ACLs.',
  },
  {
    id: 'communication',
    name: 'Communication check',
    does: 'Address, name resolution (the model’s DNS zones and forwarders), the path over every evaluated equal-cost path, the modeled policy, the destination’s listener and bind interface, for applications and services; the way back as an answer meets it (reverse routing, policies, translations) and its symmetry.',
    not: 'that the application accepts the connection, authentication, a TCP session, a stateful return decision, health and completion: runtime behaviour, which the simulation exchanges.',
  },
  {
    id: 'mtu',
    name: 'Path MTU',
    does: 'The largest packet that crosses each evaluated path unfragmented, and the payload that fits (TCP MSS, UDP or ICMP payload): the interfaces’ written MTUs, both ends of the cables on the way, tunnels as the largest inner packet their underlay leaves room for, with the encapsulation sizes the simulation’s packets have (the outer header of the tunnel’s family, a UDP tunnel’s UDP, the format’s header, ESP’s padding, VXLAN’s and Geneve’s inner Ethernet; nested layers inside out, each from its own identity: a layer carried over a relation between other addresses has that relation’s family), equal-cost branches and the return path apart.',
    not: 'an MTU that is not written (never taken as 1500: the result is then an upper bound; a tunnel interface without one takes what its underlay leaves room for); formats other than the one assumed per protocol (a GRE key, AES-GCM, Geneve options: a few bytes); a tunnel without a known format is taken as GRE and its limit called an estimate; a layer’s ends from a lease (a layer’s own ends are its relation’s static addresses); the size a flow actually uses (the simulation’s fragmentation, Fragmentation Needed / Packet Too Big and PMTUD show it).',
  },
  {
    id: 'diagnosis',
    name: 'Diagnosis',
    does: 'The answer to one communication question in order — its state (established, blocked, not completed with its cause not established, waiting, in progress, recovered, partial, cancelled, not established), the static and the runtime answer apart (finished or not, what was observed, whether its cause is established), what prevents or limits it with each distinct cause once and its messages, the evidence chain, the separate legs, the next actions — from the communication check and, once compared, the structured records of the run asked about (a send that carries the question — a host name’s in its family —, a client application’s own run with its retries when the question is its own communication, an MQTT client’s run by its own publications, each subscriber’s leg by the topics its filters ask for, those aged out of the records by the run’s tally): each message’s outcome with the device that answered (from the answer itself) and the reason it recorded, the drops of its exchange (decisive only when every attempt has one; the others contributing), its waits, retransmissions and DNS queries, the equal-cost branch taken, the recorded state changes behind a missing route (the routes the device found unusable then) or tunnel, a session’s silence by each message’s own drop; every piece of evidence a link to the exact record of its own simulation (a packet, an event, a policy rule as it was when diagnosed).',
    not: 'causes not recorded (said as not established, never guessed; a configured alternative never taken for what a route needed), coincidences in time as causes, a later state as the reason for an earlier outcome, a single root cause where several causes exist, records no longer kept or of an earlier simulation (said as unavailable), protocol-internal and TCP-sequence drops (no structured cause), QoS 2 and persistent MQTT sessions, a diagnosis of production networks.',
  },
  {
    id: 'addressing',
    name: 'Addressing',
    does: 'Each host address in its allocation state (configured, reserved, acquired in a snapshot, DHCP pool, nested network, unallocated); suggestions outside pools, reservations and used addresses; confirmed and possible conflicts in the scope the model establishes (a link-local address on its VLAN-scoped segment, any other in a VRF and a connected part), reuse the model separates, overlaps, addresses outside the declared networks.',
    not: 'addresses used outside the model, SLAAC interface identifiers in the configured model (a snapshot has them).',
  },
  {
    id: 'dependencies',
    name: 'Service dependencies',
    does: 'Only what the model configures: application peers, MQTT brokers, resolvers, DHCP (a server on the client’s broadcast domain with a scope for it, or an IPv4 relay whose way passes the path, the policy and the listener both ways), timing sources, syslog senders and AAA clients; shown by the contextual focus on an application, and the Experiments’ scope Targets and their dependencies.',
    not: 'dependencies nobody wrote down, business importance, DHCPv6 relays (DHCPv6 is served on the client’s link only), the remaining lease time of addresses already given.',
  },
  {
    id: 'failure',
    name: 'Failures: what breaks, weak spots, capacity',
    does: 'The devices and cables turned off together in Analyze (On / off), compared with the same configured architecture without them: the paths — ordered pairs of addressed devices that work there and back, at most 600 — lost, rerouted and kept, the devices lost besides, and the static routes blackholed behind a switch (a static route fails over only when its own interface goes down). Single-component failures (each cable, device and LAG alone: the weak spots, also in the design report): the devices each one cuts off, the relations it takes down and the paths it ends between others, counted apart. The stated traffic against the stated capacity in the design report (cables, an aggregate’s members, shared radios; overload although still carried said apart).',
    not: 'the services and requirements a single failure or the set turned off breaks (requirements are evaluated without a failure, in the design report and in Experiments), business criticality, probabilities, production availability, protocol convergence, recovery times and transient loss (the failover time and Experiments measure them in the simulation), combinations beyond the condition given, a hypothetical outage on a simulation snapshot, a network or an application unavailable on its own; throughput, queues, delay and hardware forwarding limits; a spread of traffic over equal-cost paths or bundle members (both an equal split and all on one path are evaluated).',
  },
  {
    id: 'failover',
    name: 'Failover time (How long until it notices)',
    does: 'Not static: for the devices and cables turned off in Analyze, a private protocol simulation of the model (its own timers) settles, the set goes off at once, and the simulation runs until it is quiet again (at most 5 minutes of simulated time and a work budget): when each mechanism detected the failure and switched over (ports, routing sessions and adjacencies such as OSPF, BGP and IS-IS, BFD, LACP, redundancy groups such as VRRP and HSRP, static routes, a blackholed one as never), with its configured bound, and when the lost and rerouted paths answered pings again (at most 24 paths).',
    not: 'real devices’ timers, hardware detection and forwarding-table programming times, a path the simulation could not probe (said as not measured, never guessed), failures that do not happen all at once, the timing of a running simulation (it always starts from the configured model).',
  },
  {
    id: 'timing',
    name: 'Timing source paths',
    does: 'By the method asked for (PTP, NTP, or either: both reported). PTP: a source-capable clock of the domain and profile on the clock’s VLAN-scoped segments or behind boundary clocks. NTP: the configured source chain, upstream by upstream — each an address, reachable on UDP 123 (path, policy, listener), the device it is the one its traffic reaches — to a configured reference, with cycles, chains without a reference, upstreams outside the model and alternative roots said apart from a merely reachable upstream; a snapshot adds the synchronization the simulation observed.',
    not: 'accuracy (the simulation models the protocol states, not oscillators or clock discipline); precedence or bridging between NTP and PTP.',
  },
  {
    id: 'experiments',
    name: 'Saved experiments',
    does: 'An explicitly configured sequence run on the shared engine from its defined start (freshly booted, settled, or a cold start: every device with a power lifecycle booting; the entire model, its targets and their dependencies, or another scope), on scenario time: sends prepared from the communication’s identity, failures and restores, interface and power actions (with how long they last), joins and leaves, scenario-time multicast streams, applications; steps after an earlier action’s submission, an action waiting for its device to come up; observations of delivery, reception, MQTT delivery, device, interface and cable state, an address acquired, a neighbor resolved, a route, a protocol session, multicast membership, a timing state, a communication and the saved expectations, each over its window with the moment it was reached; played in the diagram with only its own traffic shown (its operations and their prerequisites); a run compared with the previous one.',
    not: 'real-time streams of Network events (they run on browser time); requirements it was not given (it never checks the architecture as a whole by itself); membership learned by a snooping switch; a state held for a period; convergence time, throughput and synchronization accuracy; a scripting language.',
  },
  {
    id: 'snapshot',
    name: 'Simulation snapshots',
    does: 'The state of a running simulation at one moment for the analyses: leases, SLAAC and DHCPv6 addresses with their state, what is up, the routes learned.',
    not: 'later changes of the running simulation; hypothetical failures applied to it (they would blend two states).',
  },
];

export interface SupportEntry {
  /** the area it is listed under */
  area: string;
  id: string;
  name: string;
  support: Support;
}

/** The protocols, services and application profiles with their support, by area (stable order). */
export function supportCatalog(): SupportEntry[] {
  const out: SupportEntry[] = [];
  for (const g of SIM_GROUPS) {
    if (g === 'Custom') continue;
    for (const p of SIM_PROFILES) if (p.group === g && p.support) out.push({ area: `Protocols: ${g}`, id: p.id, name: p.label, support: p.support });
  }
  for (const s of SERVICES) out.push({ area: 'Services', id: s.id, name: s.label, support: s.support });
  for (const a of APP_PROFILES) out.push({ area: 'Application profiles', id: a.id, name: a.label, support: a.support });
  out.push({ area: 'Non-IP interconnects', id: 'interconnect', name: 'Interconnects and opaque ports', support: IC_SUPPORT });
  return out;
}

/** The areas of the catalog, in order. */
export function supportAreas(): string[] {
  const out: string[] = [];
  for (const e of supportCatalog()) if (out.indexOf(e.area) < 0) out.push(e.area);
  return out;
}

export type { SupportLevel };
