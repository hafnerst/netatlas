# Limitations

NetAtlas is an architecture-level workbench: it models, analyzes and
simulates the behaviour that matters for a network's design. It is not a
digital twin and emulates no vendor operating system.

This page is organized by area. Each area says what is **implemented**,
the important **simplifications**, and what is **not supported**. What each
protocol, service and application profile implements is stated once, in the
definitions themselves: [SUPPORT.md](SUPPORT.md) lists those statements (the
application shows the same ones in its ⓘ notes and in Help → User Manual →
*What NetAtlas models*). The README has a short overview.

## Analysis and simulation

**Implemented.** Two ways to ask a question, which never run behind each
other's back:

| | Static analysis (Analyze) | Simulation (Simulate) |
| --- | --- | --- |
| Works on | the configured model, or a snapshot of a running simulation | the model, started from a clean state |
| Answers | what the configuration establishes: paths, policy decisions, listeners, allocation, dependencies, failure impact | what the modeled protocols do over time: exchanges, states, leases, convergence order, delivery |
| Sends | nothing | modeled messages, scheduled on a simulated clock |
| Result | a verdict (satisfied, violated, partial, beyond modeled scope, indeterminate, unsupported) with its context, scope, coverage and assumptions | events, tables and delivery outcomes |

**Simplifications.**

* A path trace is computed once and stays as it was: after an edit it is
  marked *Outdated* until you press **Refresh**. The one Analyze view (what
  breaks, weak spots, addressing) answers again after each edit.
* A snapshot holds what the running simulation had at one moment (leases,
  SLAAC and DHCPv6 addresses with their state, what was up, each router's
  installed routes — what it had learned by its last recomputation); it is
  not updated as the simulation goes on.
* An execution scope runs fewer devices, closed over what they depend on
  (each device added examined in turn); a relation with more than two
  endpoints runs with those inside. Where what is left out can change the
  outcome (such a relation, demands from outside), the scope says it *may
  differ from the entire model*; its results are the scope's.
* Analyses that would blend two states refuse: a hypothetical failure is
  applied to the configured model only, never to a snapshot.
* **Compare with simulation** takes only a send that carried the check's
  identity: its source interface — and, for a check from an exact
  address, a send that left from that address as recorded when it was
  sent (an interface is not an address: Send network packets names the
  interface, which sends from an address of its own choosing, and says
  so) —, the destination by its binding, the family, the port and the
  routing context. While messages are on their way or still to be sent
  the comparison is provisional.
* An execution scope keeps an interconnect's `traffic:` only where its
  initiator, its source, the recipient and every transit device on the
  way are inside; the scope says which transfers it leaves out.
* **Diagnosis** (Trace path) is built only from what was recorded: the
  communication check's layers and, once compared, the structured records
  of the run asked about — a send, a client application's own newest run
  (its retries one message's attempts), or an MQTT client's newest run:
  each message's outcome (answered, refused, unreachable, too big, timed
  out, lost, not sent, no address, name not resolved, cancelled), the
  device that answered and the reason it recorded, every drop recorded in
  its exchange with its cause, what it waited for, its TCP retransmissions,
  its DNS queries' fates, the equal-cost branch it took, and the recorded
  state changes of what it needed. It answers apart whether the run
  finished, what was observed and whether a cause is established. It never
  reads a cause from a log line's words, never takes a later state for the
  state when a packet was sent, and links only what a record links. A
  timeout is an observed outcome: its cause is established only when every
  attempt has a recorded drop; else the drops are *contributing* and the
  cause *not established* — the answer, or its way back, may be what is
  missing. A RST says what its sender recorded (a closed port, a policy's
  rule, no connection), never more. A route there later is an observed
  difference: what changed is not established. Things that merely
  happened at the same time are not linked.
* A prerequisite chain goes as far as the records: a missing route or a
  tunnel down → the relation the configured path uses there → its recorded
  state change (or that it never came up, when the log reaches back to the
  start) → for a session that heard nothing, the recorded fate of its own
  packets in that interval (decisive only when each was dropped, all by one
  cause). A route withdrawn by a routing protocol is linked to the relation
  the path uses, not to the protocol's individual updates.
* What a diagnosis can read is bounded: the event log keeps its latest
  20 000 events, the packet records the latest 8 192 packets, the MQTT
  records the latest 2 000 publications, the transport its last 400 tests,
  the engine the waits of as many. A test's outcome keeps its own drops (at
  most 8) and how far back the log reached when it ended, so a terminal
  outcome stays usable after the log moved on; a diagnosis whose records
  were gone already says it is *evidence-limited* and does not explain it,
  and a link to an event, packet or message no longer kept — or of an
  earlier simulation — says it is unavailable. A diagnosis is kept with its
  result (also across leaving Analyze) and never recomputed; after an edit
  it is marked outdated.
* An MQTT diagnosis reads the run's own publications (one record each, its
  DUP copies counted apart): the broker's receipt (recorded at the broker,
  also at QoS 0), the PUBACK (still pending: waiting), a loss with a closed
  connection, and each subscriber's receipt of them; other publishers',
  other topics' and earlier runs' traffic never count. QoS 2, persistent
  sessions and retained messages are not modelled.
* Drops that still record no structured cause: protocol-internal ones
  (an OSPF Hello ignored, an IKE request outside the window, a DHCP scope
  exhausted …), TCP's sequence checks (a RST or segment ignored), storm
  control and illustrative data on non-IP interconnects. A diagnosis says
  such a failure's cause is not established.
* Static analysis and simulation still differ where one has state the
  other has not. Trace path lets a stateful firewall pass the answer to the
  request it traces, but knows no session that other traffic opened, and no
  session timer: in the simulation a packet can also pass as the reply of
  such a session (for IP protocols without ports, tracked by address pair).
  A tunnel whose keepalives a
  policy denies goes down at run time (no route over it), which the static
  trace, following the configuration, does not foresee.

**Not supported.** Runtime behaviour that no static analysis establishes
(that an application accepts a connection, authenticates, answers or
completes; a TCP session; when a session times out) is reported as such,
never claimed. Opening an analysis result never starts the simulation or
sends traffic.

## Addressing and IP configuration

**Implemented.** IPv4 and IPv6 addresses on interfaces; DHCP (IPv4, through
relays) and DHCPv6 (stateful and stateless) from the servers' scopes; router
advertisements, SLAAC and duplicate address detection; DNS names, zones and
forwarders. The Addressing overview counts each host address once, in its
allocation state (configured, reserved, acquired in a snapshot, DHCP pool,
nested network, unallocated), and suggests only unallocated addresses.

**Simplifications.**

* **Membership is by address.** A network has no VRF of its own: it is
  listed in the VRFs of the interfaces with addresses in it (and of DHCP
  clients on cables carrying its VLAN), and in the default table when it has
  none. VRFs are names on interfaces; the same prefix in two VRFs is one
  network with members from both. Two listings of one network share an
  address space only where a member of one is on the switched segment of
  the other.
* **A VXLAN fabric is configuration only.** VNIs, the VTEP's source, EVPN on a
  BGP session, MLAG's domain and an anycast gateway go into the device
  configuration. The simulation carries a VLAN over cables, not over VNIs, and
  each device of an anycast gateway answers with its own MAC address.
* **Route targets join VRFs within a device only.** A VRF has the routes of the
  VRFs of its device whose export target it imports. Between devices no VPN
  routes are carried: where one would be a better route, the result is
  undecided. Also undecided: whether a device answers on its own address in the
  other VRF, and whether a router passes imported routes on to its routing
  neighbours. Whether a platform needs redistribution for this isn't asked.
* **One prefix per network.** A segment with an IPv4 and an IPv6 prefix is
  two networks (they may share a VLAN). A device without addresses (an
  unmanaged switch, an access point in bridge mode) is a member of no
  network.
* **Addresses known to the model only.** "Unallocated in model" is the
  model's statement: an address used outside NetAtlas is not known.
  Gateways are found where the model writes them (virtual addresses, default
  routes, DHCP scopes). A DHCP client has no address in the configured model
  (a snapshot has its lease); SLAAC interface identifiers are not predicted
  in the configured model (a snapshot has them). IPv6 free ranges include a
  subnet's first address (the subnet-router anycast address), which is
  never offered as the next address; large IPv6 networks list their free
  ranges as ranges.
* **Duplicates in the scope the model establishes.** A link-local address
  is unique on its segment — the broadcast domain of its VLAN, the same one
  the simulation forwards in; any other in a VRF and a connected part of the
  architecture. An owner without a cable or relation has an unknown scope:
  a *possible* conflict.
* **IPv6 interfaces.** Static IPv6 addresses enable IPv6 on an interface:
  its link-local address (written fe80::, else from its MAC) is tentative
  until duplicate address detection passes. A written global address runs
  it too (tentative meanwhile: not a source, not answered for; a duplicate
  found on the link is never used — the first holder keeps it), as do
  acquired addresses (SLAAC, DHCPv6). Validation reports duplicates written
  in the model; the detection is what the running network finds.
* **DHCP and DNS.** One lease per interface; each DHCP message has its leg's
  UDP ports (client 68 → 67, relay ↔ server 67 → 67, to the client 67 → 68)
  in its interface's VRF; renewing and rebinding are sent again after half
  the time left. A negative DNS answer is cached for the zone's TTL (the model has no SOA minimum); there is
  no DNSSEC or TCP fallback and recurses only through the model's DNS servers.
  A name belongs to whole interfaces, never one address of an interface. A
  DHCP client without a DHCP server in the model gets no address (or a
  link-local one with its fallback on). DHCP is not available on loopbacks.
* **PPPoE.** Discovery (PADI, PADO, PADR, PADS) is sent message by message.
  PPP itself is one login and one answer with the address: LCP, PAP or CHAP and
  IPCP are not negotiated option by option, and the login is not checked.
  LCP echoes go out every 30 s; three unanswered ones end the session. When a
  session ends, its address and the NAT translations to it are gone at once.
  A client dials again after 1 s. In the configured model the address is
  unknown, as with DHCP: Analyze and Trace path know it in a snapshot only.
* **Addresses in `attrs`** are recognised by their value (an IPv4 / IPv6
  address or prefix, a MAC address) and drawn with their key; other
  identifiers there (a route target, a VNI) stay in the details.

**Not supported.** IPv6 over PPPoE, prefix delegation, carrier-grade NAT,
DS-Lite, RADIUS at the provider, and the DSL line itself; DHCPRELEASE, INFORM and option 82 (DHCPDECLINE is sent
only by a client whose `arp_probe` finds the offered address in use); DHCPv6
relays and prefix delegation (DHCPv6 is served on the server's own link);
privacy addresses (RFC 8981) and SEND; proxy ARP and proxy NDP; IPv4
address conflict detection's probing (RFC 5227: three ARP Probes and two
announcements before an address is used — it is used at once here, except
the address a DHCP client is offered, which it probes (3 × 1 s) when
`arp_probe` is on, off unless set as in ISC dhclient; a
conflict is detected and defended once, but never given up); the random factor of the NDP reachable
time (RFC 4861 §6.3.2: exactly the configured time here, not 0.5 to 1.5 times).

## Layer 2

**Implemented.** 802.1Q access and trunk ports by VLAN ID, native VLANs,
VLAN interfaces, subinterfaces and aggregates; a spanning tree per VLAN;
LACP; Wi-Fi networks mapped to VLANs; virtual switches with port groups and
container networks; inline and pass-through devices between paired ports.
One definition of a broadcast domain serves the simulation, the
consistency checks and the analyses: a VLAN number alone never joins two
segments, and a port that names no VLAN context (a trunk) is not known
rather than every VLAN.

**Simplifications.**

* **VLANs are IDs.** A VLAN exists in the model when a network or a VLAN
  interface names it (VLAN 1 always does); a trunk's VLANs are its allowed
  list, pruned by nothing else. A routed port with subinterfaces is compared
  with a trunk on its tagged VLANs only.
* **Spanning tree.** The tree is computed from the topology, converged at
  the start; after a change the ports converge with the mode's timer (RSTP
  at once or after 3 hellos, STP 30 or 50 s), not BPDU by BPDU. Loops are
  broken by a tree per VLAN unless the switches' spanning tree is set off;
  a topology change (a port starts forwarding) flushes the VLAN's MAC
  tables at once, except the entries on edge ports; a link that comes back
  gives its own ports the listening and learning of STP and no wait in the
  rapid modes. A port's number, for a tie, is the number in its
  interface's name. Path costs follow the long 802.1D-2004 values (1 Gbit/s:
  20 000); Cisco's STP and Rapid PVST+ use the short values (4) unless
  configured, so set `l2.stp_cost` on the ports when comparing with such a
  switch. A port's cost and priority hold for every VLAN. The path tracer takes
  the shortest cable way through layer-2 devices (as a tree might leave it).
* **Unmanaged switches** pass BPDUs, as most do. One that drops them hides a
  loop through it from the switches around it: that is not modeled. A loop of
  unmanaged switches only is reported (`unmanaged-loop`) and storms in the
  simulation.
* **Layer 2 switches** have one management interface with addresses; a
  switch that routes says `layer3: true`.
* **LACP** (IEEE 802.1AX): each LACPDU carries its actor's LACP_Timeout;
  a member transmits at the rate its partner's timeout asks for (fast
  while it is short) and times out by its own; a member goes back to
  Attached (no traffic) when its partner says it is not in sync, and tells
  its partner at once when it times out. The mode (`lacp_mode`, active or
  passive) is modelled: a passive aggregate sends LACPDUs only after it has
  heard one, two passive ends never bundle, and a member is selected after
  the 2 s wait-while timer. The check `lag-lacp-passive` and the failure analysis read it too (one definition, `src/analysis/lacp.ts`). Not
  modelled: churn detection, marker PDUs, partner key details beyond the aggregate's identity.
* **Wi-Fi without radio.** A client is associated with the network its
  connection names; WPA security is a label (no 4-way handshake or 802.1X).
  A network tunneled to its controller is not simulated (the simulation and
  the tracer say so).
* **Virtual networking is the network side.** Each host's virtual switch is
  its own; a VM moves only by an HA restart in the simulation (on the first
  member, by id, that is on; no admission control or resources); a host's
  inventory (CPU, RAM) is only compared. An overlay container network is one
  network.

**Configuration only.** A port's `voice_vlan` (the simulation carries it only
when it is one of the port's `vlans` too), the MST region, revision and
instances (`l2.mst_instances`: with MSTP the simulation runs a tree per VLAN,
whatever the instances say), quality of service, sFlow, port security, 802.1X,
DHCP snooping, ARP inspection and the setting `l2.storm_control` (the
simulation's storm control is the device's attributes
`storm_control_broadcast` and `storm_control_multicast`).

**Not supported.** Q-in-Q, VLAN translation, private VLANs, QoS queues,
dynamic VLAN assignment (802.1X, VTP, MVRP) and per-VLAN port costs;
radio-frequency models (channels, coverage, interference, rates,
roaming) and a controller's own forwarding; Kubernetes (a node is a
container host, its pods containers), nested virtualization, vMotion,
distributed switches spanning hosts and overlay tunnels between container
hosts.

## Routing

**Implemented.** Connected networks, static routes (longest prefix, then
distance — a missing one counts as 1 — then metric; recursive next hops),
VRFs, and the routes of the enabled routing protocols' adjacencies. In the
simulation the protocols' sessions and adjacencies form and fail with
their timers (see SUPPORT.md for each); each router's routes come from
what the advertisements it received told it (below).

**Simplifications.**

* **Routes follow the adjacencies and a bounded policy, not the protocols'
  algorithms.** Every router of an adjacency originates its connected
  networks (or, with a policy, what it advertises, a default route and
  what it redistributes) and passes on what it learns through the ordered
  import and export filters; the lowest metric wins, with the protocols'
  default costs unless a `cost` is written (OSPF 100 Mbit/s ÷ the
  interface's speed, IS-IS 10, RIP 1, EIGRP's classic composite metric —
  no wide metrics: the model names no platform; a router's
  `reference_bandwidth` replaces OSPF's 100 Mbit/s). An interface whose speed
  is not written (a VLAN interface, a tunnel, a port without one) counts
  as 1 Gbit/s; a tunnel is not given Cisco's 100 kbit/s. OSPF's external
  routes are type 2 only (metric 20); areas, inter-area and type 1
  externals are not modeled. Equal metrics are all used, up to the
  device's maximum paths (`max_paths`, 4). BGP keeps one best
  path (RFC 4271 §9.1.2.2, no multipath): the highest local preference,
  the shortest AS path, eBGP over iBGP, the lowest cost, the lowest BGP
  Identifier of the peer (a reflected route's ORIGINATOR_ID instead), the
  shorter CLUSTER_LIST, the lowest peer address; origin and MED are not
  modelled. RIP counts as the
  protocol does (own networks 1, 16 unreachable). A route redistributed
  into EIGRP has distance 170. In the simulation each router computes them from the
  records it has learned, one database per routing instance (a protocol in
  a VRF): each record is a router's adjacencies of that instance and its
  interfaces that are up, with a sequence number, carried only by that
  protocol's own advertisements (OSPF and IS-IS flood them and send them
  again after 5 s until acknowledged, EIGRP likewise, BGP's UPDATEs go over
  TCP) and flooded only over that instance's sessions — OSPF never teaches
  BGP, nor one VRF another; redistribution is the policy's. A message is
  taken only when the protocol's state machine allows it (OSPF from
  Exchange on, IS-IS and EIGRP adjacencies up, BGP Established). The
  records are an abstraction of the databases, not LSAs or BGP paths field
  by field: the prefixes a router originates are computed from its
  configuration, the knowledge of its adjacencies from the records. A
  router knows another router's interfaces by the newest record of it,
  whatever its instance. An adjacency forms only where the two have a
  network in common (a BGP session may also run between loopbacks; IS-IS
  forms on a cable whatever the addresses), and only where what the two
  ends' Hellos or OPENs carry accepts each other: OSPF's area, hello and
  dead interval, the OSPFv2 network mask (not on point-to-point),
  IS-IS's levels, areas and system IDs, EIGRP's AS, BGP's peer AS; OSPF
  ends whose network types describe the link differently (broadcast or
  non-broadcast against point-to-point or point-to-multipoint) form the
  adjacency but carry no routes over it. The static analysis compares what the model writes; the
  simulation's timer attributes (a device's `simulation:` block) only
  the simulation sees.
* **RIP is a distance vector** of its own: each router's table (prefix,
  metric, the neighbour it came from, a timeout) comes from its
  neighbours' Responses only, with split horizon and poisoned reverse,
  withdrawal with 16, a 180 s timeout and 120 s garbage collection, and
  triggered updates after 1–5 s, from and to UDP 520; a router asks its
  neighbours for their tables (a Request) at every boot and when an
  interface comes up again. RIPng (RFC 2080) on UDP 521: Responses go to
  ff02::9 from the link-local address with hop count 255, the answer to a
  Request unicast to the requester; a Response not from port 521, not
  from a link-local address or (to the group) with another hop count is
  ignored; a Request waits until the link-local address is valid. The
  learned next hop is the neighbour's session address. No hold-down, no
  RIPv1.
* **IS-IS** pairs routers over the cable between them (its PDUs are
  frames), by the NET's system ID and area and the level; its routes over
  an unnumbered interface go to the neighbour's own address out of it,
  numbered interfaces in different subnets get no IPv4 next hop. One
  database for both levels, no designated IS: both ends send a CSNP (the
  database summary) every CSNP interval, a PSNP asks for what is missing or
  older, the next CSNP repairs a loss; an adjacency whose neighbour's IIHs
  stop listing it goes back to Initializing (one-way detection).
* **First-hop redundancy.** A router recognizes its group by what the
  protocol carries — the group number (VRID, VHID) of the address family,
  on the interface the advertisement arrived on — never by its VRF's
  name; a member takes its group's relation (the one naming its
  interface, else one naming the device) for its attributes, preempt;
  a different virtual address under the same group is logged (VRRP,
  HSRP, GLBP) or, for CARP, discarded. VRRP (RFC 9568) preempts by its
  master down timer: a Backup accepts an equal or higher priority (an
  equal one does not preempt, whatever the addresses), discards a lower
  one and takes over when the timer (3 × the interval + its skew)
  expires; a Master steps down for a higher priority, or an equal one
  from a higher primary address; IPv6 from the link-local address. The
  state is called Master, as IOS-XE, Junos and EOS print it (RFC 9568
  renamed it Active). HSRP
  (RFC 2281) decides an equal priority by the address, also for its Coup;
  version 2 (Cisco's) where version 1 can't carry the group — above 255,
  or IPv6 (UDP 2029 to ff02::66). CARP preempts only with `preempt: true`
  (off by default, as carp(4)), then at once for a strictly higher
  priority. Not modelled: a priority-0 advertisement on shutdown
  (an interface or device that goes down simply stops advertising),
  learned advertisement intervals, CARP's authentication (VRRP, HSRP and GLBP
  members that authenticate differently, compared by mode and key reference,
  discard each other's messages and each becomes master or active), a group's
  `preempt_delay` (configuration only) and tracking anything but one interface
  of the device; GLBP is one virtual
  forwarder (no load sharing); HSRP version 2's hop limit in IPv6 (255)
  is assumed.
* **EIGRP**: the init Update is reliable (sent again every 5 s until
  acknowledged — its ACK carries the init's sequence number, an ACK of an
  earlier exchange is ignored —, the neighbour reset after 16 tries; Up only with both
  inits through; a new init from an Up neighbour resets it — the init
  that reset it is not kept, the neighbour learned again from its next
  Hello); a
  lost neighbour is a Query to the others, each answering with a Reply
  (stuck in active after 3 min without one); a Hello of another AS number
  is discarded (no neighbour); DUAL's feasibility condition
  is not modelled (another neighbour's route is used at once). Only the
  init Update has its own sequence numbers and retry limit; other reliable
  packets use the shared 5 s retransmission.
* **OSPF.** The DR election follows RFC 2328 (Waiting, BackupSeen,
  priority, non-preemptive) per interface; Hellos whose intervals, area or
  (not on point-to-point) network mask differ are discarded (RFC 2328
  §10.5). The network type is not in the Hello: ends of different types
  form the adjacency, and a multi-access type against a point-to-point one
  gives no routes (the two-way check of SPF). The database
  exchange negotiates master and slave by router ID and rejects a DBD
  whose MTU is larger than the interface's (stuck in ExStart / Exchange);
  one DBD holds the database (no M-bit paging). A DBD in Exchange,
  Loading or Full is checked as RFC 2328 §10.6 says: a duplicate of the
  last one received is discarded by the master and answered again by the
  slave (in Full for as long as it comes, not only a dead interval);
  anything else that is not the next DBD — the MS bit, the I bit, a DD
  sequence number out of order, any non-duplicate after the exchange — is
  SeqNumberMismatch, back to ExStart. LSUs and LSAcks go unicast to each
  neighbour (RFC 2328 floods to AllSPFRouters / AllDRouters); the unicast
  TTL is not checked against the RFC. Two DROthers reach each
  other through the DR's record. NBMA neighbours are not configured: a
  non-broadcast network behaves as a broadcast one.
* **BGP.** Only the relation's first endpoint connects (no connection
  collision of two simultaneous opens); a second connection of a session
  that is up is closed. Both ends send their OPEN when the TCP connection
  is established (RFC 4271 §8.2.2), the passive one too; a connection is
  the session's when its SYN came from the peer's session, so a test to
  port 179 stays its own. The OPEN's capabilities are its address family;
  every speaker is taken to support 4-byte AS numbers (RFC 6793): the
  model can't name a 2-byte-only speaker, so AS_TRANS (23456) and AS4_PATH
  never appear. The receiver's own BGP
  Identifier is refused only from an internal peer (RFC 6286 §2.2).
  iBGP split horizon and route reflection (RFC 4271 §9.2, RFC 4456) decide
  the routes: a route learned from an internal peer is not passed to
  another internal peer, except by a reflector (a client's route to all
  its peers, a non-client's to its clients; ORIGINATOR_ID and CLUSTER_LIST
  prevent loops). A reflector's cluster ID is its `cluster-id`, else its own
  BGP Identifier; reflectors of one cluster drop a route whose
  CLUSTER_LIST holds it. Without a full mesh or a reflector the routes are
  lost, as in a real network. A route
  passed on over iBGP without reflection has the advertising router as
  next hop (as with next-hop-self); a reflected one the originator's
  address. The records the UPDATEs carry (the speakers' sessions and
  interfaces) still travel the whole iBGP chain: they say what exists, the
  routes follow the rules.
* **BFD** (RFC 5880, 5881): one transmit stream per session, at least 1 s
  apart while not Up, from an ephemeral port to 3784 with TTL 255; Down
  takes down the clients on its own interface or address pair only (a
  client between loopbacks is served by every single-hop BFD session to
  its peer). A BFD relation between addresses on no common network
  (loopbacks) is multihop (RFC 5883): UDP 4784, its packets routed, no TTL
  check; a single-hop Control packet with a TTL other than 255 is
  discarded (RFC 5881 §5).
* **LDP** (RFC 5036): link Hellos to 224.0.0.2, the higher transport
  address opens the session; over IPv6 (RFC 7552) the link Hellos go to
  ff02::2 from the link-local address with hop limit 255. Labels are not
  used for forwarding; the session parameters (keepalive, hold) are not
  negotiated.
* **Ports between peers.** IKE from and to UDP 500, LDP's Hellos 646, RIP
  520 (RIPng 521), GTP-U, L2TP and WireGuard their port both ways; BFD, VXLAN and
  Geneve from an ephemeral port of each side to theirs; client and server
  services keep the client's ephemeral port.
* **IKEv2.** Messages belong to an IKE SA (its identity stands in for the
  SPIs): a delayed IKE_SA_INIT or IKE_AUTH of the established SA, or an old
  request of it, is dropped (outside the window); a rekeyed IKE SA starts
  its message IDs at 0 and the old one is deleted (the Delete is sent once,
  not retransmitted). Until its Delete exchange the old IKE SA keeps its
  responder state: a rekey request sent again (its response lost) is
  answered from the kept response there, a DPD on its way is answered
  there; a DPD of a side's own still outstanding on it ends with it, the
  next one goes in the new SA; a request waiting behind the IKE rekey goes
  in the new SA with message ID 0. Dead peer detection every interval; an
  unanswered DPD request is sent again every interval, `dpd_retries` times
  (as Junos's interval and threshold; strongSwan instead
  retransmits it on its IKE schedule, 4 s × 1.8ⁿ, and gives up after 165 s);
  IKE requests are retransmitted on strongSwan's schedule; either side
  rekeys by its own lifetime — the responder halfway between the
  initiator's rekey time and its lifetime's end (no simultaneous rekeying,
  no nonce comparison). NAT traversal is always on: no
  setting turns it off, and IKE and ESP go in UDP 4500 only where a NAT is on
  the way.
* **A cold start** learns nothing before an adjacency forms: a router's
  first tables hold its connected and static routes only.
* **Equal-cost paths** are all listed (up to 16 end to end; each router
  uses at most its `max_paths`, 4 by default, as the simulation does),
  without hashing; beyond 16 the others' outcome is not known (said so). The return path starts at
  the destination's own address. Asked for a device, a path that ends at
  another device with its address (behind another equal-cost next hop)
  does not reach it: the check is partial, and the destination reported
  is the device the paths reach.
* **Tunnels.** A tunnel's underlay is traced when the model's routes lead
  to its destination — every equal-cost alternative of its outer packet a
  branch of the path (each for the path MTU and the capacity); which one a
  flow takes is the simulation's forwarding choice — otherwise its `over:`
  chain is followed as written. A tunnel's own packets (GRE keepalives,
  WireGuard handshakes …) and its data go between its outer ends with the
  protocol's outer header: GRE and mGRE 47, IP-in-IP 4, IPsec ESP 50
  (behind a NAT inside UDP 4500), UDP to the protocol's port for WireGuard, OpenVPN, L2TP,
  GTP-U, VXLAN and Geneve (IPv6 inside IP-in-IP: 41); other tunnels' outer
  header is not stated (GRE assumed). A tunnel's outer packets are routed in
  the VRF of its source interface. A tunnel interface follows its session's
  state. What each encapsulation adds is one definition for the static path
  MTU, the tunnel-MTU check and the simulation's packet lengths
  (*Encapsulation sizes*, below).
* **VPN parameters are compared, not computed.** What both ends of a tunnel
  relation write in `services.vpn` (FORMAT.md, *VPN parameters*) has to agree,
  or the tunnel does not come up in Trace path and the simulation. A setting
  that only one end writes is not compared. Neither are keys, certificates,
  lifetimes and dead peer detection: two gateways with different pre-shared
  keys still bring the tunnel up here. IPsec peers without a tunnel relation,
  and peers that name the other end only by a DNS name or by a NAT's address
  and no `tunnel`, are not compared. For IKEv1 the subnets only have to meet,
  though many devices want them equal. Another PFS group with IKEv2 is a
  warning, and the simulation fails the renewal of the keys; Trace path does
  not say it. The simulation's timers follow its own attributes, not
  `ike_lifetime`, `ipsec_lifetime` or `dpd_interval`.
* **Routing services describe their configuration.** Each protocol has a
  fixed set of parameters (a protocol of the model may declare its own);
  areas, costs and timers are per relation end; one router ID per protocol.
  A router ID or AS number is never invented. Duplicate router IDs are
  looked for within the devices one protocol's relations join. BGP's
  `max-prefix` and `next-hop-self`, and an OSPF `area` on an interface without
  a relation, are configuration only.
* **Routing-protocol authentication is compared, not computed.** OSPF,
  IS-IS, BGP (with GTSM), VRRP, HSRP and GLBP authentication is a mode, a key's
  *reference* and a key ID on each end: an adjacency comes up when they are
  the same text on both ends, otherwise it is refused ("authentication
  mismatch") in Trace path and the simulation alike. No key is read, no
  digest is computed, no key chain rolls over, and two references to the
  same secret under different names count as a mismatch. GTSM is checked as
  agreement of both ends, not by the packets' TTL.
* **The source of a service** (`management.sources`, an AAA server's `interface`
  or `vrf`) is simulated for NTP, syslog and AAA requests. For SSH, HTTPS and SNMP
  it says where the device answers, not what it sends from.
* **Static routes.** Routes resolve directly or recursively, never through a
  default route. A device of type access point, IDS/IPS or cloud, or
  without a type, can't have routes; a gateway is a static default route.

**Not supported.** Route maps beyond the policy subset's matches and sets
(FORMAT.md, *Routing policy*), communities, MED, export filters of link-state protocols, OSPF areas and LSA
types, summarisation of learned routes, per-VRF protocol instances,
policy-based routing, MPLS label forwarding (traffic follows the IP path),
and vendor specifics of static routes (tracking objects, BFD for static
routes, resolution through a default route). Without tracking, a static
route is withdrawn only when its own interface goes down (its exit
interface, or the one its next hop resolves on: a dark port, a LAG below
its minimum links, a VLAN interface without a port carrying its VLAN); a
next hop that fails behind a switch leaves the route in use, the traffic
to it is lost and a floating route does not take over. The failure
analysis, the what-if and the simulation decide this alike.

## Policy, NAT and boundaries

**Implemented.** One policy engine for the path tracer, the communication
checks and the simulation: a router's, Layer 3 switch's or firewall's
communication matrix (`communication_matrix`, ordered rows with stable
ids, evaluated when its `policy:` is enabled: addresses, ports, protocol,
ingress, egress, filter groups, UNI / BI, an explicit default action,
stateful or stateless). Besides it: a Security gateway's domain separation
(filtering bridge, filtering router, protocol break), a VPN gateway's
tunnels and an inline IDS/IPS's inspection (its block list, for the service
of a trace; see below). NAT: the device's NAT rows (SNAT, PAT, masquerade,
exemptions and port forwarding, for TCP, UDP or every protocol) in the
simulation, noted (source) and traced on (port forward) by the path tracer; a
load balancer in the simulation, whose backends always see its own address
(its `virtual_address` and `snat` are configuration only); container bridges'
NAT (SNAT to the host's address, DNAT for published ports) in both. A
translation the simulation made expires when idle: TCP 2 h 4 min once its handshake completed, 4 min before that and
after a FIN or RST (RFC 5382), UDP 5 min (RFC 4787), an ICMP echo 60 s (RFC
5508), other IP protocols 10 min; a packet in either direction refreshes
it.

**Simplifications.**

* **Static analysis decides a request and its answer.** The path tracer
  evaluates the rows for the service given (without one, a decision that
  depends on it is said, not guessed). On the way back a stateful policy
  passes the answer to a request it passed, and a stateless one decides it
  by its own rows; session timers are the simulation's. The rows decide the packets of relations and
  tunnels through the device too, in the simulation as in the path tracer
  — and IP protocols without ports by their protocol number (GRE, ESP,
  IGMP …) or IPV4 / IPV6 rows; a stateful policy tracks them by their
  address pair and IP protocol number (Linux conntrack's generic
  tracking), so one protocol's session never permits another's (GRE keys
  and ESP SPIs are not tracked); an ICMP error about a session's packet
  (an echo by its identifier) belongs to it. Exempt only what is scoped to
  the link (224.0.0.0/24, ff02::/16, fe80::/10). The path tracer applies
  the rows to a tunnel's outer packet (its source, protocol and, over UDP,
  its ports as the protocol fixes them); a denial there stops the tunnel, and a
  row that can't be decided leaves the traffic in it undecided. Where the
  exchange that opens a tunnel is refused on one of several equal-cost ways, the
  result is partial.
* **What opens a tunnel** is the first end of its relation: it sends the
  keepalive or handshake, and a stateful policy lets a tunnel's packets back
  only for a session opened that way. For IPsec, an end set to `initiate:
  respond` leaves IKE (UDP 500) to the other; if both are, the tunnel never
  comes up. Where both may start, the first end of the relation does, and
  `traffic` counts as `start`. Rows match a tunnel's packets by their protocol
  (ESP, GRE) or by any IPv4/IPv6 row; the format has no p-type for IP-in-IP.
  IP-in-IP, and VXLAN inside
  IPsec without a NAT on the way, have no exchange of their own: the traffic
  itself opens the session, so each direction that starts traffic needs its own
  row. The input and output rows of a tunnel's end decide each layer of its
  packets: GRE over IPsec needs a row for GRE beside those for ESP and IKE.
* **Tunnels through NAT.** A tunnel's outer packets are translated by the source
  NAT rows, so the end behind the NAT has to open it, or a port forward has to
  take its packets: UDP by the port, IPsec by
  UDP 500 and 4500; GRE and IP-in-IP only by a row for every protocol. Without a source NAT row beside the port forward, a tunnel's
  first packet leaves with its inside address and later ones with the
  forward's: Trace path decides the rows by the first. An L2TP keepalive comes
  every 60 s and a firewall keeps a UDP session for 30 s: in between, the
  simulation can still let an answer in that Trace path calls denied.
* **Several tunnel peers that take each other's answers** are not decided:
  behind one NAT address with a protocol without ports (GRE, IP-in-IP), or on
  one tunnel destination of a WireGuard, OpenVPN or L2TP hub, or of an IPsec
  hub whose peers are behind one NAT. Trace path says that they share it; the
  simulation answers the one that sent last.
* **At most six tunnels of other devices are drawn around a tunnel.** A deeper
  one, and one whose `over` doesn't say which end is on which side, is drawn
  between its own devices.
* **Addresses across sites.** DHCP ranges and static addresses are compared per
  segment; a clash across a Layer 2 overlay (VXLAN, L2TP …) is a warning only. The Addressing view, the design report and the duplicate-address
  warning still call one address used twice in one connected part of the model a
  conflict, also behind different NATs. Two `networks:` entries with the same
  prefix list the same members (membership is by address, not by site): a
  warning and a "same prefix" overlap remain, and with different VLANs no VLAN
  is derived. A PPPoE server's pool is still compared with every static address
  of the model.
* **A `remote_access` `pool` starts no client sessions:** model each client with
  its own tunnel interface.
* **A router's or Layer 3 switch's policy filters what it routes**, not
  what it bridges within a VLAN; it is stateless unless written stateful.
  A **Layer 2 switch's** policy filters the IP packets it bridges, port to
  port, or per VLAN and per port through its filter groups' `kind`; it is
  stateless
  unless written stateful, and its REJECT drops (no reset or ICMP error from
  a switch without an address on the way).
* **Rows match addresses.** `s-ip` and `d-ip` decide; `s-host` and `d-host`
  are names (a model reference is renamed with its object and checked
  against its addresses, never matched). A host that takes its address at
  runtime is matched by the range its row writes; two devices with the same
  address (in two VRFs) are told apart only by `ingress` and `egress`.
* **Not evaluated is not permitted.** A firewall without a policy, a policy
  that doesn't state `enabled` (or has no default action), a row with an
  empty or invalid matching field or an unknown reference: the decision is
  not evaluated. The simulation passes the traffic,
  marks it and says so in the log; the communication check's policy layer
  is indeterminate ("reached does not show that it is allowed"), never
  "Permitted". INSPECT passes and is marked the same way: the further
  inspection is not simulated. A row that a known address, protocol or
  port can't match is skipped; one that might match stops the evaluation
  (first match). A decision that lacks the source or the service is
  undecided and says what it lacks. A row by **source port** (`s-port`) is
  decided by Trace path only when the question gives a **Source port** (the
  client otherwise picks it at run time); the simulation decides it per packet,
  from a port it picks itself (49152 and up), which a send can't be given. A
  demand, the communication matrix and a service's
  dependencies give none, so such a row stays undecided there. Trace path takes a
  source NAT to keep the port, which a real one often doesn't: behind a NAT that
  changes it, an answer decided by such a row doesn't hold; the simulation's gives another only while a
  different flow holds it. LOG_ONLY and the _LOG actions write a log line in
  the simulation; nothing else is logged.
* **DENY_REDIRECT sends the packet as it is** to the far end of its port's
  cable, in a frame addressed to the far end's interface: no tunnel, no
  rewriting, no copy (the original is not forwarded). A far end that is a
  switch, or has no address on that cable, takes nothing.
* **Filter-group kinds** (`global`, `vlan`, `port`, `forward`, `input` /
  `control-plane`, `output`) decide by where the packet is and which way it
  goes: one pass per packet, the groups that fit its kind of traffic and
  binding, in the matrix's order. A binding is matched by its text against
  the device's ports, interfaces, zones and VLANs: one that names nothing
  matches nothing. An `input` group filters what reaches the device's own
  addresses, the routing protocols it runs too; no control-plane rate
  limiting (CoPP policing) is modelled.
* **IPv6 extension headers are not evaluated by Trace path or the checks.**
  A row with `p-type: IPV6` and a `p-option-type` (an extension header's
  Next Header number) is undecided there ("decides by an IPv6 extension
  header"), never allowed. The simulation decides it per packet, but its
  own packets carry no extension header except a fragment's (44): a row
  for a hop-by-hop, routing, destination-options, AH or ESP header matches
  no simulated packet.
* **`ingress: ipsec:<peer>`** is decided by the peer's tunnel interface. For a
  peer with subnets only, the model does not know whether a packet came
  through the tunnel: a packet between its subnets is not evaluated.
* **Planning fields are not enforced.** `priority` is not the order (the
  row order is); `bandwith` and `max-latency` are never applied.
* **The host list decides nothing.** `hosts` names addresses for the ruleset
  editor and its warnings; a row matches the addresses it writes, also when
  the list has another one for its host.
* **Rule spreadsheets.** Import reads `.csv`, `.xlsx` and `.xlsm` files of one
  ruleset of one device, never `.xls` or `.xlsb`: at most 8 MiB and 5,000 rows
  for a workbook, 2 MiB for a CSV file. It takes the ruleset's own columns only
  and refuses a cell with a formula, a date or TRUE / FALSE. The macros of an
  `.xlsm` are ignored, and an export never has any. A row is matched by its id
  or, without one, by what it matches; where that fits several rules, you
  choose. Another row order in the file is applied only with **Use the row
  order of the file**, never from a selection. A rule the file lacks then stays
  after the rule it follows now. The pairs the review names are a warning from
  the rows' cells (addresses, ports, protocol, direction), not an evaluation:
  zones, interfaces and filter groups are not compared, so it can name pairs
  that never meet; very large files are not compared completely, and the review
  says so. The workbook's formulas mark malformed values, but not everything
  the import checks (an IPv6 range only by its shape).
* **NAT is one translation per flow** — TCP and UDP by their ports (a NAT
  row translates its `p-type` only: with TCP or UDP, ICMP and other
  protocols leave untranslated; `ANY` takes them all); an ICMP error about a translated packet goes back to the
  inside host with its quoted header translated back (PMTUD through NAT) —
  (no port exhaustion; hairpin NAT only with `services.nat.hairpin`); a NAT row with an empty or invalid
  field, or a NAT service without `enabled`, is not simulated, and the log
  says so. A DNAT row's `network-interface` is not checked. The path tracer
  takes a container for reachable from outside its host only on the ports
  it publishes (its own port numbers count too, as a question about the
  container names them); without a service that is left open. It follows a NAT row's port forward to the inside server, decided by
  the device's forwarding rules, as the simulation does.
* **An IDS/IPS's inspection** matches protocols and destination ports (TCP,
  UDP, ICMP); inline it blocks, passively it alerts. The path trace and the
  communication check apply the block list of an inline (or pass-through)
  device on the way, with the same matching as the simulation: a service
  on the list is denied there ("Blocked by policy"); without a service the
  layer is indeterminate. Passive devices alert in the simulation only.
  Failed open (a state of the simulation), it passes frames unchecked; a
  static check never assumes it.
* **A Security gateway is a model of a boundary**, not of a product: a
  protocol break models HTTPS requests, DNS queries and syslog messages
  only; anything else is reported as a limitation.

**Path MTU.** The static path MTU uses the MTUs the model writes (an
interface's, an aggregate's members', the ports of the cables on the way,
both ends of each cable) and the encapsulation sizes below; an MTU not
written is not known, so the result is an upper bound. Which equal-cost
branch a flow takes is not modeled statically: each branch is given (the
simulation records the branch each Send test's packets took). The
simulation fragments IPv4 without DF, drops a larger packet with DF (and
IPv6) with Fragmentation Needed or Packet Too Big, and the sender learns the
path MTU (PMTUD, per VRF and destination, forgotten after 10 min or when the
route leaves by another interface); TCP segments by it and by the MSS its
peer's SYN announced (out of a tunnel: the tunnel's MTU less the headers),
and an IPv6 sender fragments its own UDP and ICMP to it. A tunnel takes what
its MTU allows — written, else what its underlay's egress leaves room for,
lower once its head learned a smaller path MTU towards the tunnel's
destination: a larger IPv4 packet without DF is fragmented before
encapsulation, one with DF (or IPv6) is refused with Fragmentation Needed or
Packet Too Big carrying what fits (RFC 4459). A frame larger than a port of
its cable takes (its MTU written: the receiving end, or a switch port it
leaves by) is dropped there as oversize, without an ICMP error — the black
hole of an MTU mismatch, which the link-MTU check reports. An outer packet's
fragments are reassembled before it is decapsulated. TCP options other than
the MSS, MSS clamping on tunnel heads, jumbo-frame negotiation and PLPMTUD
are not modelled (an interface's `tcp_mss` is configuration only).

**Encapsulation sizes** (src/analysis/encap.ts, one definition): the outer
IP header of the tunnel's family (20 or 40 bytes; the family written on the
tunnel's ends, IPv4 assumed and said when not written), a UDP tunnel's UDP
header (8), and the tunnel's own format: GRE and mGRE 4 (no key, checksum or
sequence number), IP-in-IP 0, IPsec ESP tunnel mode with AES-CBC and
HMAC-SHA1-96 (8 SPI and sequence number, 16 IV, the inner packet and its 2
trailer bytes padded to 16, 12 ICV: exact for this suite, a few bytes off for
another, such as AES-GCM), WireGuard 16 + a 16-byte tag (its padding to 16
bytes, which never exceeds the interface MTU, is not counted: a packet of the
tunnel's MTU is exact, a smaller one up to 15 bytes short), OpenVPN over UDP
24 (tun mode, P_DATA_V2, an AEAD cipher), L2TPv3 over UDP 12 (no cookie, the
inner counted as an IP packet), GTP-U 8, VXLAN and Geneve 8 + the inner
Ethernet header 14 (untagged; Geneve without options). A tunnel whose
protocol has none of these is taken as GRE, by the simulation and by the
static path MTU alike, which then calls its limit an estimate
(indeterminate).

**Not supported.** Application identification, TLS inspection, user
identities, time ranges,
control-plane policing (rate limits), vendor rule syntax, NAT ALGs and port-block allocation; the
contents of what a Security gateway transfers.

## Multicast

**Implemented.** IGMP and MLD (reports, leaves, queries, the querier
election), IGMP / MLD snooping per VLAN, PIM (sparse, SSM, dense) with the
RPF check, and the multicast forwarding these build; streams and joins as
Network events, attributed to their event.

**Simplifications.**

* **Snooping.** One choice per VLAN covers IGMP and MLD. Forwarding is by
  group: an IGMPv3 / MLDv2 member's sources are shown, not filtered at the
  switch. A switch's snooping querier sends IGMP (IPv4) queries only, from
  its VLAN interface's IPv4 address; IPv6 members are learned from their
  reports and from multicast routers' queries. Access points and virtual
  switches don't snoop (an access point floods to the clients of that Wi-Fi
  network). Unregistered multicast is a per-VLAN policy (`router-ports`,
  `flood`). Port roles come from queries and PIM Hellos. Fast leave removes
  a port at once, also when another member is behind it.
* **The querier election** follows IGMPv2 / v3 and MLDv1 / v2 (the lowest
  address wins, startup queries, the other querier present interval); a
  switch's snooping querier takes part by its VLAN interface's address. A
  leave report is sent once; a lost leave is covered by the membership
  interval. A host repeats its join report
  Robustness Variable − 1 times (the QRV of the last IGMPv3 / MLDv2 general
  query it heard, else 2), and a router's membership interval is robustness × query interval + 2 ×
  response interval for IGMPv3 / MLDv2 (RFC 9776, 9777), one response
  interval for IGMPv2 / MLDv1.
* **PIM.** Each router uses its own RP: its static `rp`, else its PIM
  relations' `rp`, else the candidate RP with the highest router ID among
  those whose Bootstraps reached it (each candidate floods its own every
  Bootstrap period; known for 2.5 periods, then dropped — no separate BSR,
  no C-RP advertisements, no priorities, no group ranges); routers that
  disagree keep their own (said, and their trees do not meet); the DR is
  elected by the priorities the neighbours' Hellos announce; an RPT prune
  is sent only by a router with members of its own whose two trees arrive on
  different interfaces, and acts at the next router up only; otherwise the RP
  keeps receiving a stream that its receivers get on the source's tree. With
  such a prune the RP prunes the source's (S,G) towards it once nothing else
  wants it (RFC 7761 §4.5.7); the shared
  tree's (S,G,rpt) prune is not refreshed in the periodic Join/Prune and
  does not expire; register suppression lasts while the source sends.
* **IGMPv3 / MLDv2.** A join is a state-change record (TO_EX, ALLOW), an
  answer to a query the current state (IS_EX, IS_IN); routers keep a
  timer per source in INCLUDE mode — a new source on a known group gets
  its (S,G), a blocked one leaves when its timer runs out; a BLOCK of
  sources the router does not have changes nothing. A member of every
  source (EXCLUDE {}, or an IGMPv2 / MLDv1 report) beside members of named
  sources: every source is forwarded while that group timer runs; when it
  runs out only the named sources stay (RFC 9776 §6.5) — a member leaving
  or a named source's timer running out does not end the group while
  another member still wants it. A BLOCK is
  followed up with group-specific queries (no group-and-source query);
  snooping keeps one source list per port. An IPv6 stream goes from the
  interface's global address (MLD from its link-local one).
* **IGMP and MLD messages** carry the Router Alert option and TTL 1, their
  lengths by version; MLD goes from the link-local address once it is valid
  (a host's Report before it: from ::), and a router elects the MLD querier
  by link-local address.
* **Network events.** A join's outcome is what a multicast router of its
  segment records (receipt by snooping switches is not part of it); a
  Leave multicast group follows the entries learned on the host's way when
  it is sent. Multicast tests are UDP only.

**Not supported.** IGMPv1, IGMP proxying, statically configured router
ports, vendor variants of unregistered flooding, MSDP and inter-domain
multicast, PIM Assert, Bidir-PIM, embedded or anycast RP, Auto-RP and BSR
candidate election.

## Timing

**Implemented.** PTP (IEEE 1588-2008; the 2019 edition, PTP version 2.1, is compatible with it, but its additions are not modeled: the High Accuracy profile, special ports, the mixed unicast / multicast mode. The Default delay request-response
profile over UDP/IPv4, two-step: the best master clock algorithm, port
states, boundary clocks, end-to-end transparent clocks) and NTP (requests at
the poll interval, synchronization state and stratum) in the simulation. The
static timing check finds a compatible source path.

**Simplifications.** PTP clock states follow the modelled timestamps (a
model of the servo, not of real oscillators); a foreign master is
forgotten one announce receipt timeout after its last Announce; a
transparent clock has no timing state of its own. NTP computes no time: its
state is modelled, its offsets, jitter and clock filter are not; a client
knows its upstreams only by their responses (the stratum each reported,
fresh by the reach register), never by their state. An upstream is an
address (an association): the client asks exactly that address — a
loopback's too, when it has a route —, a response counts for the
upstream it comes from, and two addresses of one server are two
upstreams; an address several devices have is the one the client's
traffic reaches (in the simulation and the static chain alike). An ntp
relation of the model between the two runs instead of the configured
upstream, between the addresses it picks; its responses count only when
they come from a configured upstream's address. Which of several devices
with an upstream's address the client reaches is resolved once, by the
configured routing, when the sessions are built (the simulation's own
tables start empty of learned routes all the same); one it can't tell is
not asked, said, and not reconsidered later. A source is lost exactly 8
polls after its last answer; a device with a stratum of its own is a
reference, whatever upstreams are written beside it. A static
timing check works by the method asked for (PTP, NTP, or either, both then
reported): a PTP source path, or an NTP source chain from upstream to
upstream to a configured reference (a reference's own clock is taken as
given; a chain is followed for at most 15 hops) that is feasible — the
reference's stratum plus the hops down to the client at most 15 (RFC 5905;
the simulation uses the same ceiling), the best feasible alternative taken.
It establishes a source path or chain, never synchronization or accuracy;
a snapshot adds the synchronization the simulation observed.

**Not supported.** One-step clocks, peer delay, gPTP / IEEE 802.1AS,
telecom or power profiles, IPv6 or Layer 2 PTP transport (a clock can be
configured and exported with them, but it is then no clock of the simulation
and a timing check calls it unsupported), management messages, TSN, holdover quality. An NTP server takes its time from the PTP clock of the same device only where its `reference` says so; nothing else ties the two together.

## Time and position by satellite

**Implemented.** GNSS receivers and antennas, the ports and cables that carry
their signals, what a PTP or NTP clock takes its time from (`reference`), how
long it keeps it (`holdover`), and which devices take their position from a
receiver, over a serial port or by NMEA over IP. The analysis follows each of
them to the antenna and its power, and says what a failure takes away.

**Simplifications.**

* **No satellites and no signals.** A receiver has its time and position when
  the way to an antenna is whole and powered. Sky view, satellites in view,
  signal levels, cable delay and accuracy are not modeled; the
  constellations and bands of a receiver and its antenna are not compared.
  A receiver without an antenna in the model is taken as given.
* **Holdover is a state and a time.** For the stated `holdover` a clock counts
  as within its specification, after it as degraded. The `oscillator` is
  documentation: no drift is computed, and nothing checks that it can keep the
  stated time.
* **The military signal is configuration only.** No cryptography is simulated: not
  the key, its loading or its validity, nor whether the receiver may use the
  signal. `key_expires` is compared with the model's own date (`as_of`), and
  not at all without one.
* **Resistance is stated, never verified.** `anti_jam` and `anti_spoof` say what
  the receiver is meant to resist. An analysis that counts on them says "as
  stated": it is no evidence that a real receiver would keep its time or its
  position. A receiver that states nothing loses them when it is jammed or
  spoofed.
* **Position data over IP is not protected.** NMEA 0183 has no authentication,
  integrity protection or encryption: whoever reaches a UDP consumer's port can
  send it a false position, and whoever is on the path can read or change a
  real one. NetAtlas shows whether the data arrives, not whether it can be
  trusted, and no check warns about it. Limit the sources with the
  communication matrix, or carry the data through a VPN. Broadcast and
  multicast senders are not modeled.
* **A position can be sensitive.** A receiver's fixed `position` is in the model
  file, a link to the model, the device export and a comparison of two models.
  NetAtlas doesn't treat it as a secret: leave it out if the file will be shared.

## Applications and services

**Implemented.** Application profiles send TCP or UDP requests and answers,
one-way datagrams or MQTT 5.0 (QoS 0 and 1) between the model's devices;
services (DNS, NTP, syslog, RADIUS / TACACS+, SNMP, CAPWAP, storage, proxies,
load balancers) as their request / answer exchanges.

**Automatic connections.** What settings and services imply (syslog, NTP and
NTS, AAA, SNMP polling and traps, CAPWAP, DNS, DHCP relay) is worked out from
the model as it is, and never written to the file.

* A server is found by an exact address of one of its interfaces, by its
  `hostname` or by one of its `dns_names`, never by its id or label. An address
  that no device has, a virtual address, or one of several devices where the
  routes don't tell which is meant gives no connection; the device's form says
  why.
* They say who asks whom, not that it works: Trace path and the simulation
  answer that. SNMP traps are drawn only; the simulation sends none. DNS and
  DHCP messages are sent when a host asks.
* The Logical view draws them between boxes, not from ports, after everything
  else is placed: they never move the layout. From 8 connections of one
  protocol at one device on they are one line with their number.
* A drawn relation of the same protocol between the same two devices takes
  their place, also when its attributes differ from the settings.
* The mark of a communication-matrix row is about relations, not about
  permission. Only a row that lets traffic through between two single devices,
  with one to four ports, can have one; a network, a prefix or ANY can't.

**Simplifications.** An application's name (*Modbus TCP*, *OPC UA*) only
labels it; payloads are sizes, never contents. TCP has no congestion
control, windows or delayed acknowledgements (a request and an answer, each
acknowledged; a connection's byte stream has real sequence and
acknowledgement numbers, the MSS each SYN announces, every segment of a
write goes at once, and a lost one waits for the retransmission timer —
RFC 6298's, from the measured round trip (SRTT, RTTVAR, Karn's rule; at
least 1 s or the configured initial RTO if lower; 3 s after a SYN timed
out) — no fast retransmit, no SACK, no timestamps; a test's connection
ends with its test (an ICMP error about its SYN; an abort, [R,A], at its
response timeout); unacceptable segments are refused as RFC 9293
says; a FIN closes one direction, CLOSE_WAIT until the application
closes — the test's request/answer and BGP and MQTT close at once; no
urgent data, no ECN, no simultaneous open, no window scaling);
a load balancer's health check is a TCP connect check (the handshake
completed, then a RST);
tests use fixed sizes (a 120-byte request, a 1460-byte
answer). Load balancers and proxies relay TCP only (UDP to them is answered
by themselves); each client connection gets one of its own to a server. A
forward proxy serves the devices in its `clients`, for TCP 80 and 443 only:
no proxy auto-configuration, no login, no caching, no TLS inspection. An
application of the model that connects by itself (its register polling, its
MQTT session) does not use the proxy. A modem's access line (DSL, cable, GPON,
LTE) is a cable with its speed and latency: its own protocols and signal levels
are not modeled.
Service traffic of relations (DNS, NTP, syslog …) is sent at a fixed
demonstration interval. An application that starts with the simulation
starts 3 s after the start or, when its device is not operational then
(booting, off, waiting for its host), 3 s after the device's latest boot
(said, shown as Waiting); it starts once — a run going on is not doubled,
also not by a reboot; a configuration problem is refused, said and not
tried again. An experiment's `start_app` waits for the device to boot,
not for its links: a message sent before the link-up delay has passed
finds no route, as on a device. The runs' history keeps the last 200
finished runs; a run still going on always stays. Each original message
has one outcome, from its last attempt (sent or not); retries are counted
apart. Stop is accepted while the last message is on its way: nothing
more is sent and no retry follows; what is already on its way finishes.
MQTT: a periodic publisher's schedule belongs to its run — it goes on
across reconnections; a round that falls while it is not connected is not
published (nor counted toward a count). Packet identifiers are 1–65535
per side, wrap and skip those awaiting acknowledgment (all in use:
nothing is sent, said). Topics, filters and client identifiers are sized
in UTF-8 bytes (client identifiers are ASCII by validation). A TCP
connection whose SYN cannot leave is closed at once and not retransmitted.
A Cloud is one opaque Layer 3 hop with its latency and loss.

**Not supported.** Industrial or building protocol engines (Modbus, OPC UA,
BACnet), MQTT QoS 2, persistent sessions, retained messages, wills,
authentication and TLS; EAP, MIBs, CAPWAP join or image download; a public
cloud's hosts behind its instances.

## Simulation time and display

**Implemented.** A simulated clock with scheduled events; three pacings
(Readable, Proportional, Real time) that change what is shown and how long
it takes, never what happens; in Readable and Proportional pacing a
delivery drawn as a dot waits until its dot has arrived on screen (Real
time waits for nothing); Network events (sends, streams, joins, interface
and device actions) from the user.

**Simplifications.**

* **Visible travel time is presentation.** In Readable pacing at 1× a dot
  crosses its line in 3–5 s: the modelled traversal cost (a cable's latency
  and its frame's serialization; a relation's lane, the cables of the first
  path traced for its underlay, each its own latency and speed) on a log
  scale from the model's cheapest cable to four times its dearest, widened
  to two decades when the cables differ less (a homogeneous model's hops
  about 3.3 s). The seconds are never network time; a long line on screen
  is crossed faster than a short one of the same cost; a hop without a
  modelled cost takes 4 s. The speed control divides these times; a long
  path adds a hop's time per cable and 0.6 s per switch it crosses.
* **Scenario time.** Everything runs on scenario time, in every pacing:
  a send's intervals, streams and repeating applications of Network events
  as much as the model's own traffic; the same history gives the same
  datagrams at the same simulated times however it was played. Real time
  pacing shows a simulated second in a real one and, on a heavy model, may
  fall behind (*· behind*).
* **Determinism.** Jitter of starts and timers comes from a fixed seed, under
  a hop's time — each device's and each cable's own stream, from the
  model's title and its id, so adding a device changes nobody else's; a
  generated MAC comes from the title and the interface alone (a written MAC
  is always kept, a duplicate too); packet loss is a share of frames from a
  fixed seed; there is
  no queuing beyond each cable's serialization and no CPU limit. A broadcast
  storm follows each frame for 6 rounds.
* **Waiting for the dots is strictly chronological.** While a delivery
  waits for its dot, nothing later in simulated time happens — not even an
  unrelated device's timer — so messages a few milliseconds apart are shown
  one after the other, each a hop's display time. Only what was already on
  its way moves meanwhile. A busy startup is therefore shown one message
  of each kind (the steady state below); the examples' startups take one to
  four minutes of Readable display before the simulation runs at its rate.
* **The steady state is summarized.** A kind of the scenario's message (its
  protocol, its message type and a TCP segment's flags) drawn once is cable
  activity the next times, and nothing waits for it, until the next change
  from outside makes the scenario news again — a Network event, a failure
  or restore, a power change, a shut or no shut, flapping you started and
  its transitions, a join or a stream (not a
  packet): a second host's DHCP Discover, the next Hello, the next periodic
  test are lit cables, not dots. The model's illustrative non-IP data
  (an interconnect's `traffic:`) is drawn every time and never waited for.
* **Only a dot the diagram draws holds.** A delivery waits for its dot only
  while the dot's track is in the scene: filtered out (devices, types),
  inside a collapsed group, switched off by IP / Non-IP, or without
  geometry, it holds nothing; a track outside the pan and zoom still holds.
  When it comes back, what was delivered meanwhile is not drawn as on its
  way. A very large moment (thousands of events at one simulated time)
  may take several frames, in its order; at the playback's end (an
  experiment's) the rest of such a moment is still processed, never
  beyond it. An action of yours while a moment is partly done takes
  effect then: after its events already done, before those still queued
  (they see it). Your own
  Network events, their prerequisites (the ARP a send needs) and the
  conversation followed are always dots. A multicast stream is a flow on
  every cable of its tree; one datagram after each Network event is shown
  hop by hop. Real time pacing is an overview and waits for nothing.
* **Foreground and background are a display choice.** Senders choose what is
  shown, not what runs: every device's protocols are computed. A dot not
  waited for (the scenario's muted background while Network events run, a
  stream's flow, Real time) may still run behind the tables, up to 15 s,
  beyond which the exchange shows as cable activity — but what goes on with what
  is drawn (the next cable of a message on screen, the next message of a
  conversation on screen: a TCP handshake's SYN-ACK and ACK) up to 60 s,
  beyond the dot limit; at most 48 messages start being drawn at once and
  the event log keeps the last 20 000 events. Following a message keeps
  its conversation drawn: a TCP or UDP conversation is its two ends with
  their ports (an ICMP echo its identifier), as its sender sent it — a
  conversation through NAT is two, one each side of the translation. Cable
  activity shows the last 3 s of display. A browser tab in the background
  stops the display clock. Switching the view, the protocols or senders
  shown, or the pacing removes the dots of what was delivered meanwhile
  (history), rather than letting them travel behind the tables.
* **Order on screen** follows the deliveries the engine records; a reply
  sent after a delay of its own (a service's response time, an ARP
  retransmission) is ordered by its conversation and counts as the
  replier's.
* **Simulation attributes are set per device.** Its timers and modes (link-up
  delay, LACP mode and rate, storm control, ARP timers …) hold for all its
  ports: two aggregates of one switch can't have different LACP modes. A port
  has only what is a setting: its admin state, MTU, PortFast, BPDU guard, root
  guard, STP path cost and priority, and the ARP and ICMP behaviour of an
  interface.
* **Devices and interfaces.** A device is powered on, off or booting (its
  boot is one wait); Power off then Power on is a reboot. A failed-open
  IDS/IPS passes frames unchecked. Shut interface ends its flapping first; a
  shut interface can't start flapping; one flapping per cable; flapping
  uses the Layer 1 parameters for every flap. Changing a dead or hold
  interval during a simulation applies from the next message heard. A
  change of a switch's VLANs or snooping needs the simulation started again
  (the model is locked meanwhile).
* **Send test.** A series plays at the animation's pace; the source port is
  an ephemeral one unless you give one; a directed broadcast must name a subnet of the
  model; Stop ends a series but not the messages on their way. At most 50
  finished events are kept.

* **An execution scope runs a part of the model.** The devices outside are
  not run (never frozen as participants, never answering); traffic towards
  them is logged where it leaves the scope. A scope adds the routing domain
  its routes come from, the switches between, its DHCP and DNS servers and
  gateway-group members; a protocol whose peers are all outside it does not
  form. An experiment runs the entire model unless its `scope` names a
  narrower one (below). A scope inside one large
  routing domain still runs every router of that domain (its routes come
  from them), so where route convergence dominates, a smaller scope gains
  little: the routes are computed again for each routing message's
  estimate, which grows with the domain.
* **Satellite time and position are simulated as states.** The simulation
  asks the same rule as Analyze which clock has its stated reference and
  which device has a position, and adds when a holdover runs out. No signal,
  drift, time step or position offset is computed: a spoofed or jammed
  receiver is one without a usable signal. A PTP clock announces its new
  class and the election runs; an NTP client learns a new stratum with the
  next response (up to 64 s later). Whether position data over IP arrives is
  the static path check on the simulated state, not the delivery of its
  messages. GNSS faults are set by experiments only, not by Network events.
* **Saved experiments run on scenario time.** A run starts from the
  experiment's defined start (freshly booted, settled, or a cold start) and
  is repeatable; at one time, actions apply in the order written. A step
  after an earlier action counts from its submission, not its effect; an
  action waits only for its own device to come up, never for the whole
  network. A stream of Network events is no experiment action.
  Observations read states and deliveries over their window: no
  convergence time, throughput or accuracy is measured. A state's moment is
  the evidence's own time where it has one (a boot's end, a lease's
  binding, a first datagram), else when it was read (every 0.1 s of
  scenario time; a communication every second).
  Not observed: membership learned by a snooping switch (a router's
  membership is), and a state held for a period (a window says only whether
  it was reached).
* **A cold start boots what has a lifecycle.** Devices with a power
  lifecycle start off and boot by their boot time; a VM starts with its
  host, a container by its restart policy (one that does not restart stays
  off). Cables, patch panels, TAPs and external networks have none: they are
  never powered. Boot times are the simulation parameters' (a device's
  boot-time), not a vendor's.
* **An experiment shows only its own traffic.** While it plays, the diagram
  shows its actions' messages and what they cause (forwarding, answers,
  address resolution) and its devices' own prerequisite traffic (DHCP, DNS,
  ARP, router discovery and duplicate address detection, a receiver's LAN's
  IGMP / MLD queries, the sessions or clocks an observation reads). This is
  attribution by cause and by device role, not proof: traffic of the
  experiment's devices that it did not name (a host's other applications)
  is hidden, and a shared resource's other users — load on a link — are
  hidden too, though they run and may change a result. The rest runs and
  never holds the run or its display back; the result is the same shown or
  not.
* **A narrower execution scope leaves activity out.** The **Targets and
  their dependencies** scope (and a group, VLAN, domain or dependency
  slice) runs fewer devices: what runs outside it — load on a shared link,
  other hosts, a protocol domain it does not reach — is not modeled. A run
  says how many devices of the model it ran; it does not claim the entire
  model's result.
* **Analyze over a simulation reads a snapshot.** Entering Analyze pauses
  a running simulation; the path trace and Addressing read a frozen
  snapshot, never the live state (what breaks, the weak spots and the
  failover time always read the configured model), and the simulation
  resumes when Analyze is left. The source chosen
  for the next computation never changes a result already on screen: it
  keeps the context it was computed on until the question is asked again.
* **A path trace is this session's.** Its result is kept in memory while
  you work (also across leaving Analyze), not saved with the model; a
  packet or event of a simulation it names may be gone when it is
  followed, and is then said unavailable.
* **Not in NetAtlas: a service-connectivity matrix** (applications against
  services, each cell a path trace). Two revisions of a model are compared by
  *Compare with model…* ([below](#comparing-two-models)), which asks the same
  fixed questions of both, not a trace of your choice.

**Not supported.** Real timing jitter, vendor-specific behaviour beyond the
parameters, CPU limits, full TCP-stack fidelity.

## Failure analysis and dependencies

**Implemented.** In Analyze: **What breaks** for the devices, cables and interconnects you
turn off together, compared with the same configured architecture without
them (paths lost, rerouted and kept, devices lost besides, static routes
blackholed); **Weak spots**, the single failures (each cable, device, LAG
and interconnect alone, and each failure domain as one loss) with the
devices each one cuts off, the relations it takes down, the paths it ends
between devices that stay up and the services those lose; **How long until it notices**, the failover time measured in
the protocol simulation. In the design report: the weak spots and the
stated capacity. The contextual focus shows an
application's configured dependencies.

**Simplifications.**

* **Failures follow what the model writes.** A relation goes down when
  anything it runs `over` goes down (`over` is a chain: a relation is only as
  redundant as its `over:` list says); a LACP or MLAG relation's cables count
  side by side; a relation without `over` is affected only through its
  endpoints. A VLAN interface goes down when every port carrying its VLAN
  does. A static route fails over to a floating route only when its own
  interface goes down; behind a switch a failed next hop *blackholes* it
  (still in use, its traffic lost), and What breaks lists such routes. The
  weak spots fail each cable, device, LAG and interconnect alone, and the
  failure domains the model writes; other combinations are the switches you
  turn off, never enumerated. The measures are counted apart
  and never added up: none is a business criticality. What breaks and the
  weak spots name the services lost by the same rule. A device that is off or
  down itself is not counted as one without a service, and a weak spot doesn't
  list the services of the devices it cuts off. A service is what a device's
  settings, services and applications depend on: a relation that is only drawn
  counts as a relation that is down.
* **What breaks is a static comparison.** The devices, cables and interconnects you turn
  off are assumed unavailable together, on the configured model, and
  compared with the same architecture without them. It counts paths, the
  ordered pairs of addressed devices, each traced there and back: a path
  counts only when the answer returns too, from the address the route gives
  the source to the address a sender takes for the destination, which it
  keeps under the failure. At most 600 are traced, the pairs among the first
  25 addressed devices by id, the same every
  time (the answer says how many it left out). No service is asked: a path
  across a policy that decides by the service counts, and the answer says
  how many do. A path over a cable that is not drawn, or through a tunnel
  whose end gets its address at runtime, is counted apart. It does not establish
  that protocols converge, transient packet loss, how likely the outage is
  or the availability of the production network. *Unavailable together* is
  an assumption you make, not shared fate the model knows: objects drawn
  near each other, or in one group, are never assumed to share power, a
  duct or a rack: only a power line or a failure domain in the model says so.
  A network, route, VLAN, interface, relation or application is
  not switched off on its own (turn off its device or cable; a relation goes
  off with a failure domain that lists it). What is off is never applied to a
  simulation snapshot (it would blend two states).
* **The failover time is the simulation's, not a real network's.** How
  long until it notices runs a private simulation of the configured model
  with its own timers: it settles, everything that is off goes off at the
  same moment, and it runs until it is quiet again, at most 5 minutes of
  simulated time and a work budget. Detection and switch-over are what the
  simulation's mechanisms log (a port, a session or adjacency, BFD, LACP, a
  redundancy group, a static route); hardware detection, forwarding-table
  programming and vendor timers are not modeled. At most 24 affected paths
  are probed with pings; a path it could not probe is *not measured*, never
  guessed. An OSPF adjacency is noticed after up to its dead interval,
  depending on when the last hello arrived: plan with the bound shown
  beside it.
* **Capacity is stated traffic against stated speeds** (the design
  report). An application's transfer is traced between its own ends — its
  family, the peer listener's bind interface's address (else its device's
  address of the family), the client's address it sends from (its egress
  interface towards the peer), as the simulation's applications pick them;
  a bound listener whose interface is down is not carried, never rerouted
  to another address. The traffic is traced with its port, so the rules on
  its way and port forwards decide it. An end that is only a DNS name, or a
  client that gets its address at run time, is not evaluated: the result counts
  it as not known. Demands and applications with an interval (payload
  rates: one MQTT publication per topic, each subscriber a matching
  publication once; a client's answers at its responder's response size,
  assumed and said when the responder is not known; a written 0 is 0)
  against cables and aggregates per direction when full duplex (a single
  flow at most one member), half-duplex cables and shared radios as one
  medium. The spread over equal-cost paths or bundle members is not
  assumed (an equal split and all on one path are both evaluated). Not
  modeled: queues, delay, microbursts, QoS, hardware forwarding
  performance, the throughput a protocol achieves.
* **A demand is checked against rules only when it states its `service`.** Then
  every ruleset on its way decides its packets, in the simulation and in the
  design report. Without one the simulation asks no rule (a firewall that routes
  a multicast demand sees it as `udp/5001`), and the texts say "not checked
  against rules". A demand's packets go one way and open the flow; whether
  something listens at the destination, or an answer comes back, is not part of
  it: use an application, a test message or Trace path. A gateway's second
  leg is not part of a demand either: it arrives at the gateway. A row by the
  source port can't be decided for one, as the simulation's source port is made
  up.
* **Dependencies are what the model configures** (an application's peer, an
  MQTT client's broker, resolvers, DHCP servers, a timing source, syslog
  senders and AAA clients, as the server lists them or their settings say; a
  Security gateway or an IDS/IPS asks the servers its settings name by a
  management interface only). A DHCP server's loss stops new assignments; leases
  already given are taken to last.
* **Contextual focus shows configured structure** (VLAN members, configured
  dependencies, a multicast group's configured senders and receivers, a
  timing domain's clocks); being shown together proves no path.

**Not supported.** Probabilities, business importance, dependencies nobody
wrote down, and design requirements kept with the model and checked against it:
Trace path answers one question at a time, and an experiment observes what its
steps name.

## Non-IP interconnects

**Implemented.** Opaque ports, point-to-point and shared interconnects
with a technology, an application protocol and a connector as text, peer
and controller / target access with per-attachment roles and data
directions, explicit transit through Systems, their drawing in the
physical view (IP / Non-IP switches), the editor, Find, and illustrative
data with failures of an interconnect, an attachment or a port, sent as a
Network event or written as an interconnect's `traffic:` (the scenario's,
with the simulation).

**Simplifications.**

* **Illustrative only.** Data moves where the model says it can, one
  direction, no reply. No technology or protocol is simulated:
  enumeration, addressing, arbitration, collisions, framing, timing,
  bandwidth, acknowledgment, error handling and termination are not. Two
  controllers of a bus send at the same moment without contention. A hop
  takes 1 ms of simulated time; the size is a label. A failure while data
  is on its way stops it there (a restore does not bring it back); a
  series keeps its last 50 transfers in detail and counts all of them.
* **Editing.** Interconnects, their endpoints and a System's transit
  groups have their controls in the Edit tab; an interconnect's `traffic:`
  has its form there too, and its references (initiator, source, recipients)
  follow a renamed device or port and are reported when one is deleted.
* **Text, not semantics.** Technology, version, protocol and connector are
  free text: nothing checks that a USB version matches on both ends, that
  a connector fits, or that an RS-232 line is short enough.
* **Conversion only where written.** A transit group passes data between
  ports of one technology, except on an Adapter or an I/O module, whose
  group may join data connections of different technologies (a USB–GPIB
  adapter). Nothing is converted on any other type, and what an adapter
  does to the data (framing, rates, protocol) is not modelled.
* **No coupling with the IP side, except for power and satellite time and
  position.** An opaque port's device being powered off stops its data; nothing
  else of the IP simulation affects or is affected by an interconnect. The
  exceptions are a power line (a device without power goes off, see [Equipment,
  signals and power](#equipment-signals-and-power)) and an interconnect on the
  way from an antenna to a clock or a device that takes its position from a
  receiver ([Time and position by satellite](#time-and-position-by-satellite)).
  A failure is one of the connection only: no electrical fault (a shorted bus
  taking everything down) is inferred.
* **In Analyze, only what is lost.** On / off, What breaks and the weak spots say
  which devices lose data, a signal or power over an interconnect. They do not
  look for another way: data takes the one way the simulation takes, and is lost
  when a part of it is off. At most 2000 connections are looked at; What breaks
  says when some are left out, the weak spots don't. The path trace covers the IP
  side only. The failover time and experiments follow power, and satellite time
  and position, over interconnects, nothing else.

## Cable parts

**Implemented.** Passive parts on a link or a point-to-point interconnect
(`parts`: connectors, cable segments with a medium and a length, adapters,
media converters) and a split of an interconnect's cable into two to eight
legs; their editing in the Parts section and **Insert media converter…**;
their drawing in the physical view, the picture and draw.io exports and the
Legend; the Device view; the cable and port plan (its bill of materials and
CSV) and the design report; three warnings (`part-fibre-mismatch`,
`part-converters-adjacent`, `part-speed-limit`).

**Simplifications.**

* **Documentation, with two effects on the network.** A cable is still one
  connection for analysis and the simulation. Only two facts of its parts
  count: the slowest converter's or adapter's `speed` caps a link's speed,
  and the segments' lengths add propagation delay (about 5 µs per km) when
  the link has no latency of its own. Path trace names the converters and
  adapters a hop crosses but adds no hop. No loss, optical or power budget,
  attenuation, maximum length, wavelength, or connector fit is evaluated;
  `part-fibre-mismatch` only compares multimode with single-mode.
* **Links only for the speed.** The speed cap and `part-speed-limit` apply
  to links. An interconnect's parts carry their `speed` as text: non-IP
  data is illustrative and has no speed.
* **The cable plan's speed** is the speed written on the cable or its ports;
  its test line does not lower it to a converter's limit (the warning does).
* **A split's legs are never joined.** Data moves between the first
  endpoint and each leg's end; a split is only on a point-to-point
  interconnect, never on a link, and holds no further split.
* **A converter is not turned around.** Its text names the side facing end
  `a` first; the Device view, seen from end `b`, still shows it as written
  ("RJ45 / FO MM").
* **Two legs to one device** appear as two neighbours in the Device view,
  one per leg.
* **Room on the line.** A short cable shows its pills as a glyph only, and a
  cable's marks or a part's label that do not fit are left out (a tooltip
  says so). A stretch of an unspecified medium, and on an interconnect one
  of an unknown medium, is not drawn in a style of its own.
* **draw.io.** A stretch's coloured line is drawn over the cable but not
  attached to its ports: moving a device in draw.io moves the cable and the
  marks, not the stretch. draw.io does not rotate a label on a line, so a
  connector's tick is upright or flat, whichever is nearer to across the
  line.

## Equipment, signals and power

**Implemented.** Thirteen equipment device types (Controller, Drive, Actuator,
Sensor, Detector, GNSS receiver, Instrument, Source, Power, I/O module,
Adapter, Connection box, Component) with kinds, and interconnects of class `signal` and `power`
beside `data`, with their roles (output, input, monitor; supply, load),
structural warnings, transit by class, and the derived *Powered by*,
*Supplies* and signal inputs and outputs, in the details panel, the design
report and the cable plan.

**Simplifications.**

* **Power failures follow the modeled power lines, nothing else.** A device
  goes off when none of its power lines leads to a supply that is on; one with
  a second supply stays on. A device without a power line in the model stays
  on whatever fails, and so does one that had no power to begin with. Power
  over Ethernet is followed where the powered port says `poe_powered: true`;
  without it an access point keeps running when its switch is off. No watts, PoE
  classes or power budget, and a cable that flaps in the simulation doesn't
  interrupt the power. No battery run time, load, capacity or fuse: a UPS is a supply that
  is on or off, and one with a power line of its own goes off with it. A power
  line has a switch in Analyze, and the simulation can fail it. *Powered by* shows the model, not a failure.
* **Long power and signal lists are cut.** A port lists its 32 nearest
  supplies, loads, inputs or outputs, and a way names at most 16
  pass-through devices; in a loop of PDUs the devices named are one way
  round, not necessarily the shortest from that port.
* **Signals are not simulated.** A signal or power interconnect carries no
  illustrative data, no `traffic:`, and no timing or waveform.
* **Nothing electrical is checked.** Voltage, current, impedance, polarity,
  grounding and connector fit are text: a 24 V line may feed a 5 V load
  without a finding.
* **Equipment is a host on the IP side.** With a network interface it acts
  like a server or storage host (an address, DHCP, ping): it forwards and
  routes nothing, and does not send test traffic. Trace path covers
  its IP side only; On / off and the weak spots also cover its data, signal and
  power connections (see [Non-IP interconnects](#non-ip-interconnects)).
* **Types are a fixed list.** There are no user-defined types: a device that
  fits none is a Component with a kind name.

## Model and editing

**Implemented.** One YAML model with validation, an editor that writes it
back (comments and key order kept), undo and redo, consistency checks, input
helpers and the command palette.

**Simplifications.**

* **YAML subset, not full YAML.** Anchors, aliases and multi-line plain
  scalars must be rewritten (the error says so and points to the line).
  Formatting is normalized on export: indentation, flow spacing, `>` blocks
  and runs of blank lines change; a comment attached to something deleted
  moves to the next item or goes with it. Comments are edited in the YAML
  tab.
* **Consistency checks compare what the model writes down.** They don't read
  device configurations: they find contradictions in the model, not in the
  network. The tunnel-MTU check uses the encapsulation sizes of
  *Policy, NAT and boundaries* (the outer header of the tunnel's family; ESP
  with its padding for the MTU it checks) and skips protocols without a
  format. The underlay check asks whether `over:`
  connects the endpoints as a graph. OSPF and BGP parameters are read from
  relation attributes with fixed names (`area`, `network-type`, `hello`,
  `dead`, `peer-as`); one value for both ends is taken as agreement. A
  multi-chassis aggregate is accepted when an `mlag`/`vpc` relation includes
  its peers. A VRF mismatch is reported only where both interfaces name a
  VRF.
* **Device settings are mostly configuration only.** Of the 134 settings
  the simulation uses the value of 28 (FORMAT.md's *Device settings* table
  says which):
  directed broadcasts, proxy ARP, ICMP redirects and unreachables,
  gratuitous ARP sent and accepted, the spanning-tree mode, bridge priority
  (also per VLAN), PortFast, BPDU guard, root guard, a port's STP path
  cost and priority, the number of ECMP paths, a port's admin state and MTU,
  and who gets in to the management: SSH and its port, Telnet, HTTP, HTTPS, SNMP,
  their VRF, interface, sources and allowed networks.
  The AAA, syslog and NTP servers they name (with a server's port, transport,
  NTS and source) also make the device their client in the simulation: it
  sends them requests and messages at a fixed interval, not for real events.
  The others (users and roles, session limits and timeouts, NETCONF, SNMP
  communities and traps, discovery, crypto, port security, 802.1X, storm control …) are validated, compared and exported,
  never simulated: no login is checked, no role's permissions are enforced, no
  password rule or lockout refuses anybody, and no SNMP
  trap is sent. A secret reference is never resolved, and nobody checks that it
  exists. Custom settings and `x-<vendor>` passthrough are exported as
  written; passthrough is not validated.
* **Secrets are recognized by their field, in free text only by their look.** A
  setting, user, VPN or routing key takes a reference only. An AAA server's
  shared secret and a Wi-Fi passphrase (`services`) written as text are only
  warned about and stay in the model file (and in a link to the model); the
  documents, the pictures and the device configuration never show them. In
  banners, descriptions, a rule's texts and vendor lines a secret is found by
  keywords and known forms, so an unusual one passes.
* **Relations name only their underlay.** A network a relation carries (a
  VNI, the customer networks of an L3VPN) and endpoint roles go into the
  relation's `attrs`.
* **Associations of logical interfaces** are member ports, a VLAN (with its
  derived bridge ports), a subinterface's port (`<port>.<n>`) and a tunnel's
  source and destination; a VLAN interface's bridge ports are its own
  device's.
* **Input helpers only suggest**, from the model as it is (a VRRP group
  number is free on the segment as the model describes it; a generated MAC
  is unique in the model only).
* **Connecting in the diagram** creates two-endpoint links and relations;
  more endpoints, an underlay or attributes are added in the Edit tab.
* **Device types are a fixed list** of 35, 13 of them equipment
  ([FORMAT.md](FORMAT.md#device-types)); a kind and a role say more.
* **Alphabetical means natural order** (`eth2` before `eth10`), not
  locale-aware.

**Not supported.** Other import or export formats. In: YAML, and a device's
rulesets as CSV, XLSX or XLSM. Out: YAML, PNG, SVG, draw.io; the design report
and the cable and port plan as HTML or PDF; a model comparison as HTML or CSV;
a device's configuration as YAML; its rulesets as XLSX or CSV; and CSV for the
tables of Addressing, Single points of failure and the
cable and port lists. Neither are page layouts other than the
documents' own print styles and the PDF's A4 pages (no Letter), or multi-user
editing. A CSV text cell that
starts with `=`, `+`, `-`, `@` or a tab, or holds one of them after a `;`,
is neutralised so a spreadsheet does not read it as a formula.

## Device configuration export

**Implemented.** One device's configuration as a YAML file of its own
(`schema_version: 1`, [DEVICE-CONFIG.md](DEVICE-CONFIG.md)): what the model
states, what follows from it, what nobody stated (`not_stated`) and what the
file leaves out (`not_represented`).

**Simplifications.**

* **It is no vendor's configuration.** NetAtlas writes no commands, connects to
  no device and reads no running configuration. A generator of yours turns the
  file into commands, resolves the secret references, and decides or asks about
  what is not stated.
* **It is refused rather than incomplete** where a gap could change what the
  device allows ([Blockers](DEVICE-CONFIG.md#blockers)): an error on the
  device, or one that can't be placed at any, a policy that doesn't say
  whether it is on, or an inspection's block list or a Security gateway's
  transfer rules, for which the file has no place.
* **Complete only as far as it says.** Wi-Fi networks, virtualization,
  applications, OpenVPN's parameters, router advertisements and free `attrs`
  are in `not_represented`, not in the file. Read that list and `not_stated`
  before you use the file.
* **Texts are data.** Interface and signal port descriptions, VLAN names, relation texts and
  a rule's texts (`description`, `source`, `Comment`, a free host name) with a
  line break, a control or direction character, or what looks like a secret
  are left out and listed. A banner that looks like it holds a secret only
  gets a warning, and the names of zones and filter groups are written
  without this check: never write a secret there, and let the generator
  quote or escape every text.
* **Worked-out values can be missing.** Route distinguishers and targets, the
  MLAG peer link and address and a VLAN's name follow from the model; where
  they don't follow clearly, none is written and the file says so.
* An unmanaged switch has no configuration to export.

## Comparing two models

**Implemented.** *Compare with model…* and `npm run diff` compare the open
model with a NetAtlas file: what was edited, and what that does to service
dependencies, to the weak spots, to each device's configuration export and to
the findings.

**Simplifications.**

* **Static, and only these questions.** Nothing is simulated or traced beyond
  the dependencies the model configures (applications, MQTT, DNS, DHCP, time
  sources, syslog, AAA). Of the failure analysis the weak spots are
  compared: which appear and which disappear, not what an unchanged one takes
  down. A path no service uses and capacity are not compared.
* **By id.** An object with another id is removed and added; "probably renamed"
  is said only when nothing else changed and no other object fits. Relations
  or devices that were split or merged are not recognized.
* **Two files, one direction, no merge.** Nothing is taken over into the open
  model, and the file is read once: *Compare again* uses the content read then.
* **What can't be compared is said.** A file that is no NetAtlas model is
  refused. With format errors in a file the consistency checks don't run, so
  their findings are not compared; a device whose export is blocked in both is
  *not comparable*; a change inside something the export leaves out shows only
  as a model difference.
* **Secrets are only "changed".** Neither a secret nor its reference is shown.
  In free text a secret is found by its look, so read a saved comparison
  before you share it: it also holds addresses, names and rules.

## Diagram, layout and export

**Simplifications.**

* **Auto-arrange is heuristic.** It reduces crossings and overlaps without
  minimizing them (two spines to four leaves cross six times; dense meshes
  cross). Cables are routed around boxes with a few bends (orthogonally in
  the Structured arrangement), not around group boxes, titles or other
  cables; relation lines in the logical view are straight and may cross
  another group's frame. Group placement follows the cabling layer by
  layer. Network membership lines end at the device box. Positions are
  deterministic within one version (verified in V8; Firefox and Safari run
  the same check with `#selftest`); stored positions never change by an
  upgrade, and the view says *edited since arranged* until you arrange
  again. Once positions are stored, new objects are placed next to their
  neighbours.
* **Performance** (Node, a generated model with 1000 devices in 20 sites):
  Auto-arrange 73 ms (physical) and 170 ms (logical); an edit with
  validation 35–65 ms; browser rendering comes on top. The logical layout
  grows with the square of the largest connected component (stress layout
  up to 300 nodes, a force layout above). Above 400 devices the exchange
  passes of Auto-arrange are skipped.
* **Zoomed out below 60 %** the screen shows only the name and icon of each
  box; addresses, port names and cable labels are hidden until you zoom in.
  The names have one size where the boxes allow it: a box without the room
  has a slightly smaller name, and a long name is cut with "…". The titles of
  groups are enlarged the same way, at the top edge of their frames; a frame
  without the room keeps a smaller title. Exports are not affected.
* **Lists of suggestions** draw at most 100 choices at once; type to narrow
  them.
* **Labels** keep clear of nodes, group titles and each other, not of lines
  (a halo keeps them readable); a label without a free place takes the
  nearest one with a dashed leader, or overlaps least (reported). Text
  width is estimated (no font metrics), so boxes have a little spare room.
  The estimate fits Segoe UI, Roboto and Arial-like fonts. Where the
  system's UI font is wider, such as DejaVu Sans on many Linux desktops, a
  long label can reach a few pixels past its box (seen in CI on Ubuntu,
  whose browser jobs therefore use Liberation Sans:
  `.github/fontconfig/fonts.conf`).
* **Badges.** Snooping badges and status pills are placed where nothing is
  drawn, not reserved by Auto-arrange; on a crowded box they take its top
  right corner. A device with many uncabled ports gets a tall strip of
  chips; every address is written out.
* **Port sides** (`port_sides`, `side`, `logical_side`) choose an edge,
  not a place on it: the ports of one edge are still spread by where their
  cables lead. A port pinned to an edge that faces away from its cable gets
  a longer cable around its device, and its box grows on that edge as for
  any other port. The Logical view has ports only on the left and right of
  a box, so `logical_side` has no top or bottom. An aggregate's `side`
  places its member ports; it has no port of its own in the Physical view.
* **Filtered views are not saved**; only the complete diagrams' positions
  are stored in the file.
* **Exports.** The SVG legend is a single column (a model with many
  protocols gives a tall legend); the Networks box makes pictures wider.
  The PNG is drawn at twice the diagram's size, less for very large ones; a
  diagram too large for the browser to draw can't be exported as PNG (the
  SVG export has no such limit).
* **The draw.io export goes one way.** Changes made in draw.io never come
  back into the model, and the file holds no YAML. It holds what the two
  diagrams draw of the complete model with its stored layout, and a page
  per saved view as opening it draws it (not the window's filters, focus
  or simulation, not analyses, simulations, demands or
  experiments). A saved view's zoom is not kept: draw.io shows the whole
  page. A view that shows no device gets no page, and one whose focus can't
  be shown is drawn without it; the export's message names both. The
  legend's swatches are pictures, not shapes to edit. draw.io has one link
  per shape: an object with several documentation links gets one small
  link icon per link. draw.io measures text with its own fonts, so a long
  label can wrap or overflow a little differently; a shape moved in
  draw.io is joined by straight lines, not routed around other shapes. A
  PDF made by draw.io loses links, layers and tooltips. The file is for
  draw.io and the tools that embed it (Confluence, Jira, VS Code); Visio
  can't open it, and a Visio export from draw.io is not tested.
* **A draw.io file carries more than a picture.** Besides what the diagrams
  draw, each object holds the lines of its tooltip and its data for
  draw.io's *Edit Data*: addresses, MAC addresses, VRFs, interface
  descriptions, roles, kinds. Share it as you would share the model's
  details. A relation's free attributes (`attrs:`, where a key or a
  community might be written) are left out, as they are of every picture;
  service secrets and Wi-Fi passphrases are never in it.
* **Documentation links in a draw.io file** open only when they are
  absolute `http:`, `https:` or `file:` URLs (a relative link resolved
  against the model's `doc_base` counts). draw.io would resolve a relative
  link against its own address, so a relative one (no `doc_base`) is named
  in the object's tooltip as text and opens nothing.
* **The design report and the cable and port plan describe the configured
  model**, not the installed network: every route, adjacency, reachable
  service, FHRP active router and test-plan line is a static,
  configuration-derived expectation, and a value the model leaves out shows
  as "—". Left out of the report: the protocol simulation and its results,
  simulation parameters, diagram positions, saved experiments' runs, the
  services each single point of failure breaks (What breaks
  names them for what you turn off), relation attributes, service secrets and Wi-Fi
  passphrases. A saved view's zoom is not kept; its focus note is its
  caption. Diagrams are embedded as SVG pictures (no links inside them;
  the documentation links are listed in the appendix). The format has no
  keys for a cable's length, connector or transceiver, rack units, hardware
  models or serial numbers: as free `attrs` they appear as written. **The
  free attributes (`attrs`) of devices, groups, ports, cables and
  interconnects are printed exactly as written, so never keep a secret in
  them** (a relation's attributes, where an authentication key might be
  written, are left out, as in draw.io). A secret parameter of a service
  (AAA's shared secret) is printed only when it is a placeholder such as
  `<radius-secret>`, otherwise as "(set, not shown)"; Wi-Fi passphrases are
  never printed. Both documents and the CSVs carry addresses, descriptions
  and free attributes: share them as you would the model. Invisible and bidirectional control
  characters in model text are shown as visible marks (`⟨U+202E⟩`), in the
  HTML and the CSV.
* **The PDF documents** (Design report → PDF…, Cable and port plan → PDF…)
  have the HTML's content, written by NetAtlas itself. A4 only (portrait,
  landscape for wide sections and diagrams). Text uses the viewer's
  built-in Helvetica and Courier with the WinAnsi (Latin-1) character set:
  any other character (other scripts, emoji, symbols) prints as a visible
  `<U+XXXX>` mark, and so do invisible and bidirectional control
  characters, so `C-<U+202E>12` can't read as "C-21"; the PDF's own arrows
  and marks have Latin stand-ins (`->`, `>`). Bookmarks and the document
  title are full Unicode. Diagrams are vectors drawn from the same SVG as
  the HTML's pictures, without its links or tooltips; what the drawing
  can't carry (a filter or glow, an image, a line-end marker, a clip path,
  a gradient) is left out and named in the export's message, and
  `letter-spacing` is not kept. Opacity is rounded to steps of 0.05. No
  tagged PDF (no accessibility structure beyond the text order), no
  PDF/A, no signature, no encryption, no metadata stream; only page links
  and validated `http:`, `https:` or `file:` links, nothing that runs. A
  documentation link opens its parsed address (a non-ASCII host in
  punycode, `\` read as `/`), in the HTML and the PDF alike, and the PDF
  prints that address beside a label that differs from it. **A `file:`
  link to another machine** (`file://server/share/…`) is printed in the PDF
  but not clickable: a PDF viewer or the system could open a network
  connection to that server on a click and send your credentials. The HTML
  report keeps it a link, as the app does.
* **Focus mode counts hops between devices** (a cable in the physical view,
  a relation in the logical view) on the complete model, then narrowed by
  the other filters.
* **Small windows.** The page never scrolls; each panel scrolls on its own.
  Below 1100 px the panels get narrower, below 860 px they move under the
  diagram; at 720 px of width or 640 px of height or less (for example
  800 × 600, or 200 % zoom) the Edit workspace shows one region at a time (the **Diagram ·
  Objects · Inspector** tabs). The toolbar stays on one line: as the window
  narrows, its parts move into **Arrange**, **Filters**, **⋯** and
  **☰ Menu**. Analyze shows one pane at a time at 1000 px of width or
  less, or 560 px of height or less, and the
  simulation layout's side panels have fixed widths and become tabs below
  860 px. At 300 % zoom on a 1080p screen only the toolbar and
  the simulation panel's controls fit.
* **Themes:** Dark and Light; the operating system's setting is not
  followed. A modal dialog blocks the page behind it.
* **Keyboard access:** forms, panels and the objects of the diagram are
  keyboard-operable. In the diagram the keys reach boxes, group titles, cables,
  relations and interconnects; single ports, the rows inside a box,
  documentation icons and the packets of a simulation are not reached there
  (the forms, the Objects list and the event log hold them). A selection
  rectangle and moving a port to another edge need the pointer; the form sets
  the edge. It was not tested with a screen reader. The command palette's
  `Ctrl+K` / `Cmd+K` is taken from the browser while NetAtlas has the focus.

## Browsers and files

* **Saving to a file depends on the browser.** Chromium-based browsers let
  *Save model as…* write to a chosen file and *Save model* update it (with
  a permission prompt once per session). Firefox and Safari download a
  copy, not linked to the model; a file opened through their picker, or
  dropped onto the page, is never linked. The `beforeunload` prompt is the
  browser's generic one.
* **A model link carries the whole model.** *File → Copy link to this
  model* puts the model's YAML, compressed, after the `#` of the page's
  address (`#model=m1.…`), and opening such a link loads it. It works from a
  file, a web server and a bookmark, and the fragment is never sent to a
  server. The model is in the link, so it, comments included, stays in the
  browser history and wherever the link is pasted. A link is long: mail and
  chat tools may cut one above about 8,000 characters (the message warns),
  and a link over 1 MiB, or a model over 2 MiB, is refused. A link cannot name
  a file or an address, and the link's start is the page that made it (a
  `file:` page's link points to that file on that computer). A page opened from a file may not read other files
  and NetAtlas loads nothing. The start is the address without its `?…`
  query, so a token in the address does not travel; a received link is like
  a file from its sender, and where the browser history is synced the model
  goes with it. While the linked model is open the address keeps `#model=`
  (a reload reopens it); opening another model or closing it removes it.
  Entering a link in a tab that shows NetAtlas opens it there (asking first
  when there are unsaved changes). A browser without `CompressionStream` (before
  2023) can neither make nor open a link. Where the clipboard is refused,
  the link is shown to copy by hand.
* **View only is a convenience, not protection.** `&mode=view` on a
  `#model=` or `#example=` link opens the model with every edit, drag and
  Save refused (the lock of a simulation, with its own reason, kept while a
  simulation runs and after it). Anyone can remove `mode=view` from the
  address or choose *File → Allow editing*, and the whole model is in the
  link, so it hides and protects nothing. Copy link from a view-only window
  copies an editable link. It is no separate viewer file: the page, its
  size and its Edit tools are the same. `netatlas.html` never opens a YAML
  file from a URL (it loads nothing); the separate redirecter
  `tools/netatlas-open.html` can open one from the same web server, as a
  `#model=` link, directly or from its landing page.
* **The redirecter (`tools/netatlas-open.html`) opens files from its own
  server only.** It needs a web server (not a page opened as a file), a
  browser with `CompressionStream` (2023 or later), a file of at most 2 MiB
  in UTF-8 at its final address (it follows no redirect), and a NetAtlas
  page on the same server. Its landing page reads a model list
  (`models.json` or `&list=`) from the same server: at most 256 KiB and 500
  entries. Models and lists are only in the redirecter's folder or below
  (no `.` or `..` part, no path from `/`, no encoded separator); this is a
  check on the address, not access control, and a symbolic link, alias or
  rewrite on the server can still lead elsewhere. An entry with a model
  outside the folder is left out and counted,
  and the list has no other options (no per-entry view or mode). It is a convenience, not protection: the opened model is a
  normal link, `&mode=view` can be removed, and the file is as readable as
  the server makes it.
* The automated browser test needs a Chromium-based browser; Firefox and
  Safari are covered by the manual `#selftest` procedure.
* **Documentation links (`doc:`) open as the browser allows.** NetAtlas
  opens a link only on a click, in a new tab. Whether a `file:` link opens
  depends on the browser and on where NetAtlas itself was opened from:
  browsers generally refuse `file:` links from a page served over `http:`
  or `https:`, and some (or their policies) also from a page opened from a
  file. Such a click then does nothing; copy the URL from the Edit tab
  instead. A `file://server/…` link on Windows reaches that server over the
  network when it is opened, as any such link does, and Windows may offer
  that server the user's sign-in (NTLM) while connecting: open `file://host/…`
  links only from models you trust. The page cannot tell
  where the model file is, so a relative link without a `doc_base` resolves
  against where `netatlas.html` was opened from. At most 20 links per
  object, and none on interfaces. In an exported SVG, an icon of several
  links opens nothing: its tooltip lists them.
