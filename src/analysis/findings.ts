/**
 * The consistency findings as an architect reads them: what is wrong in
 * one line, what follows from it where that is derivable, the evidence
 * (the finding's own message and the objects it concerns), and the next
 * step. Each finding is classified:
 *
 *   contradiction  two parts of the configuration disagree (a next hop on
 *                  no network of its interface, different VLANs at the two
 *                  ends of a cable);
 *   missing        something a configured function needs is not written
 *                  (no DHCP server for a relay, no querier);
 *   risk           consistent, but likely to cause trouble (a duplicate
 *                  route, a speed mismatch, overcommitted hosts);
 *   unsupported    the check can't evaluate what is written.
 *
 * Findings with one cause are grouped: the same configuration field (the
 * same object and field the findings point to), or the same object, named
 * by several checks. A group keeps every finding and its evidence; nothing
 * is hidden, and nothing is changed: the next step is a suggestion, never an
 * automatic fix. Pure and deterministic.
 */
import { asSentence } from '../model/sentence';
import { Finding, checkById } from './checks';

export type FindingClass = 'contradiction' | 'missing' | 'risk' | 'unsupported';

export const CLASS_TEXT: { [c in FindingClass]: string } = {
  contradiction: 'Contradictory configuration',
  missing: 'Missing required information',
  risk: 'Potential risk',
  unsupported: 'Not evaluated',
};

/** What a check's findings mean: their class, what follows from them, and the next step. */
interface CheckMeaning {
  cls: FindingClass;
  consequence?: string;
  action: string;
}

const M = (cls: FindingClass, action: string, consequence?: string): CheckMeaning => (consequence ? { cls, action, consequence } : { cls, action });

const MEANING: { [id: string]: CheckMeaning } = {
  'route-nexthop-self': M('contradiction', 'Set the next hop to a neighbour’s address, or remove the route.', 'The route can’t be used: traffic for its prefix takes another route or none.'),
  'route-nexthop-interface': M('contradiction', 'Correct the next hop or the exit interface so the next hop is on the interface’s network.', 'The route is not installed: traffic for its prefix takes another route or none.'),
  'route-nexthop-unresolved': M('contradiction', 'Give the next hop on a connected network (in the route’s VRF), or add the route it resolves through.', 'The route is not installed; a floating route with a higher distance may take over.'),
  'route-nexthop-recursive': M('risk', 'Check that the recursive resolution is intended; a connected next hop is simpler to reason about.'),
  'route-exit-interface': M('contradiction', 'Route through an interface that forwards (the aggregate instead of a member, a cabled port, the route’s VRF).', 'Traffic for the prefix can’t leave by it.'),
  'route-duplicate': M('risk', 'Remove one of the two routes.'),
  'route-conflict': M('contradiction', 'Decide which route is meant and remove or re-rank the other (distance, metric).', 'Traffic may go a way that is not intended.'),
  'vlan-access-mismatch': M('contradiction', 'Put both ends of the cable in the same access VLAN.', 'Frames reach the other end in another VLAN: hosts on the two sides can’t reach each other at layer 2.'),
  'vlan-trunk-mismatch': M('contradiction', 'Allow the same VLANs on both ends of the trunk.', 'A VLAN carried on one end only is cut at this cable: communications in it that need the cable fail.'),
  'vlan-native-mismatch': M('contradiction', 'Use the same native VLAN on both ends.', 'Untagged frames land in different VLANs on the two sides.'),
  'vlan-access-trunk': M('contradiction', 'Make both ends access ports in one VLAN, or both trunks.', 'Untagged frames are dropped or land in the native VLAN.'),
  'vlan-unknown': M('missing', 'Define the VLAN (a network with its VLAN, or a VLAN interface), or remove it from the port.'),
  'lag-member-vlans': M('contradiction', 'Carry the same VLANs on every member’s far end.', 'Traffic hashed onto a member whose far end lacks the VLAN is lost.'),
  'routing-policy': M('missing', 'Write the prefix, enable the protocol or name a neighbour of the protocol; end each filter with an explicit catch-all rule.', 'Routes are not advertised, redistributed or matched as the policy intends.'),
  'link-mtu-mismatch': M('risk', 'Use the same MTU on both ends.', 'Large packets are dropped or fragmented in one direction.'),
  'tunnel-mtu': M('risk', 'Lower the tunnel’s MTU below its underlay’s, less the encapsulation.', 'Full-size packets in the tunnel need fragmentation or are dropped.'),
  'link-speed-mismatch': M('risk', 'Set the same speed on both ends (or auto on both).', 'The link may not come up, or runs at the lower speed.'),
  'part-fibre-mismatch': M('contradiction', 'Use a converter and a segment of the same fibre kind (multimode or single-mode), or change the segment.', 'The link may not come up, or loses signal: multimode and single-mode fibre are not interchangeable.'),
  'part-converters-adjacent': M('risk', 'Put the cable segment between the two converters, or remove one.'),
  'redirect-port': M('contradiction', 'Cable the redirect port to the device that should take the traffic (an interface with an address), or choose another egress.', 'The redirected traffic goes nowhere: it ends at the redirecting device or its far end.'),
  'filter-binding-unknown': M('missing', 'Name a port, interface, zone or VLAN of the device, or delete the binding.', 'The binding matches nothing: its group’s rows do not apply there.'),
  'rule-place-unreachable': M('contradiction', 'Set the rule’s ingress or egress to a place its group is bound to, choose another group, or bind the group there.', 'The rule never matches: the traffic it was written for falls to a later rule or the default action.'),
  'relation-not-in-settings': M('contradiction', 'Add the server to the device’s settings, or connect the relation to the server they name.', 'The diagram and the device’s configuration name different servers.'),
  'server-setting-mismatch': M('contradiction', 'Correct the address or the protocol in the device’s settings, or give the named device the service.', 'The device asks a server that does not answer it.'),
  'host-address-shared': M('risk', 'Use one name in every rule, or keep the others as aliases of the host (Hosts… in the ruleset editor).', 'Rules for one machine look like rules for two: a change to one of them is easily missed in the other.'),
  'filter-group-nothing': M('risk', 'Correct the bindings so they name ports, interfaces, zones or VLANs of the device.', 'The group filters nothing: its rows — and its protection — never apply.'),
  'vlan1-in-use': M('risk', 'Put the port, the trunk’s native VLAN or the management interface in a VLAN of its own.', 'VLAN 1 is where every unconfigured port lands: traffic there reaches it.'),
  'management-in-band': M('risk', 'Set management.vrf (and management.interface) to separate management from the data plane.', 'Management shares the paths and failures of the data it forwards.'),
  'firewall-routing': M('risk', 'Use static routes on the firewall, or route on a router beside it.', 'A routing protocol on a firewall can be used to change where traffic goes.'),
  'firewall-device-unfiltered': M('risk', 'Add a filter group of kind input with its own default action, and rows for the management and routing traffic it must admit.', 'Any host that reaches one of its addresses reaches its management and its services: the default action covers transit traffic only.'),
  'management-acl-outside': M('contradiction', 'Narrow the row’s s-ip to management.allowed_networks (SNMP: snmp.allowed_networks), or add the network there.', 'Management is admitted from where the device’s own setting says it is not.'),
  'stp-on-aggregate-member': M('contradiction', 'Write the setting on the aggregate, and remove it from the member (or from its port profile).', 'The member’s value has no effect: the aggregate takes part in the spanning tree, and a generator may write a value the device ignores or refuses.'),
  'management-admitted-nowhere': M('contradiction', 'Add a row to the group that admits the service from the management network, or turn the service off.', 'The service is on, yet the group that holds every way in admits it from nowhere: the configuration says two things.'),
  'secure-off-not-stated': M('missing', 'Write the features off on the Configuration card (“Write Off”), or list the Hardening profile.', 'The device keeps its own default; an unencrypted login or a neighbour protocol may be open.'),
  'feature-incomplete': M('missing', 'Give the feature what it needs, or turn it off.', 'The device refuses the configuration, or the feature does nothing.'),
  'setting-no-effect': M('risk', 'Turn the feature on, or clear its details.'),
  'unmanaged-vlan-mix': M('risk', 'Give the unmanaged switch one VLAN (an access port), or use a managed switch there.', 'A host on it can send into, and hear, VLANs it should not reach.'),
  'unmanaged-behind-port-auth': M('risk', 'Use a managed switch there, or set the port to authenticate every host by itself.', 'Hosts that never signed in use the port of the one that did.'),
  'unmanaged-behind-port-security': M('contradiction', 'Raise the MAC limit to the number of devices, or cable them to ports of their own.', 'All but the first device behind the port have no connection.'),
  'vpn-weak-crypto': M('contradiction', 'Choose IKEv2, an AES-GCM cipher, SHA-256 or better and DH group 14 or higher, on both ends.', 'Recorded VPN traffic can be decrypted, or its keys negotiated down.'),
  'vpn-pfs-off': M('risk', 'Choose a PFS group (pfs), the same on both ends.', 'Whoever steals one key can decrypt all recorded traffic whose keys came from it.'),
  'vpn-peer-mismatch': M('contradiction', 'Give both ends the same values: what one end writes as its own is what the other must expect.', 'The tunnel does not come up, or ends when its keys are renewed: what runs over it fails.'),
  'vpn-cert-any-peer': M('risk', 'State the identity in the peer’s certificate (remote_id).', 'Anyone with a certificate of the same CA can pose as this peer.'),
  'vpn-cert-no-revocation': M('risk', 'State a revocation check (revocation: crl or ocsp), and make sure the device can reach it.', 'A certificate that was withdrawn still opens the tunnel.'),
  'vpn-psk-identity-open': M('risk', 'Use IKEv2, or certificates.', 'Someone who records one key exchange can try keys against it without limit.'),
  'ipsec-row-wide': M('risk', 'Name the networks behind the peer as the row’s source.', 'The far end reaches what only your own networks should.'),
  'ipsec-row-clear-text': M('risk', 'Set the row’s ingress to ipsec:<peer>, or check that the platform drops clear text for the tunnel’s networks.', 'Someone on the outside network can send packets as if they came from the peer.'),
  'nat-exempt-wide': M('risk', 'Name the networks behind the tunnel as the row’s destination (d-host).', 'The traffic gets no answers, and shows internal addresses outside.'),
  'nat-exempt-unfiltered': M('risk', 'Put a row for the networks behind the peer before the row for every destination.', 'Internal hosts reach the peer’s networks although nobody permitted that on purpose.'),
  'mlag-peer-link': M('risk', 'Join the two by at least two cables and name them in the relation (over).', 'Each of the two acts alone: hosts lose their connection or see each frame twice.'),
  'anycast-gateway-alone': M('risk', 'Give the gateway to the other leaves of the network, or remove anycast.', 'One device’s failure takes the gateway away.'),
  'anycast-mac-differs': M('contradiction', 'State one l3.anycast_mac on all of them, best in a configuration profile.', 'Hosts keep the MAC address of the leaf they left: their traffic is lost until they ask again.'),
  'evpn-session-no-auth': M('risk', 'Give the session authentication (auth and auth-key) on both ends.', 'A false peer can redirect the traffic of any tenant.'),
  'vni-shared': M('contradiction', 'Give each network and each VRF its own VNI.', 'Hosts of the two reach each other directly, past any filter between them.'),
  'vrf-targets-shared': M('risk', 'Check that the two are meant to share routes, and that nothing relies on them being separate.', 'Traffic between the two VRFs passes on the device itself, past any firewall between them.'),
  'ntp-key-weak': M('risk', 'Give the key another algorithm (AES-CMAC, SHA-2) on the device and on the server, or use NTS.', 'Someone on the path can forge the time: logs, certificates and logins depend on it.'),
  'ntp-auth-incomplete': M('contradiction', 'Name an NTP key at every server, or use NTS there.', 'The device takes the time of anyone who answers in that server’s place.'),
  'clock-reference-unstated': M('missing', 'Write what disciplines the clock (reference), or give it the class or stratum of a clock without a reference.', 'The analysis takes its time as given: losing an antenna or a receiver changes nothing in it.'),
  'clock-reference-port': M('contradiction', 'Name the port the reference comes in at, give that port its signal_role, or connect it.', 'The clock has no time from this reference.'),
  'grandmasters-one-antenna': M('risk', 'Give one of the grandmasters another antenna or another kind of reference.', 'One failure takes the reference of every grandmaster: they all go into holdover together.'),
  'poe-no-supply': M('contradiction', 'Connect the port by a copper cable to a switch, router or injector, or remove poe_powered.', 'The model can’t show that the device goes off with what supplies it.'),
  'antenna-split-unamplified': M('risk', 'Put an amplifier before or after the split (an adapter in the cable’s parts), or say that the split is amplified.', 'The signal may be too weak for the receivers.'),
  'antenna-unpowered': M('missing', 'Connect a power line (an interconnect of class power), or write powered_by: rf when the receiver feeds it over the cable.', 'The receivers behind it have no satellites.'),
  'gnss-mode-mismatch': M('contradiction', 'Change the receiver’s mode, or take the time or the position from another receiver.'),
  'gnss-key-missing': M('missing', 'Write a secret reference to the key.', 'Without its key the receiver can’t use the military signal.'),
  'gnss-key-expired': M('contradiction', 'Load a new key and write its date, or correct the model’s date (as_of).', 'With an expired key the receiver can’t use the military signal.'),
  'gnss-rollover-passed': M('risk', 'Update the receiver’s firmware and write the new date.', 'Clocks that follow it may take a wrong date.'),
  'position-source-missing': M('missing', 'Connect the device to a receiver that has an antenna, or remove the navigation input or the relation.', 'The device has no position.'),
  'ntp-nts-with-key': M('contradiction', 'Keep NTS and remove the key, or the other way round.', 'The device refuses the server’s configuration, or ignores one of the two.'),
  'syslog-tls-incomplete': M('risk', 'Name the CA at the server and choose the transport TLS, or remove the certificate details.', 'The logs can be read, or sent to someone who poses as the server.'),
  'ssh-password-no-lockout': M('risk', 'State a lockout (users.lockout_attempts), or accept SSH keys only.', 'Anyone who reaches the login can try passwords for as long as they like.'),
  'snmpv3-write-unencrypted': M('risk', 'Give the user privacy (priv and priv_key), or read-only access.', 'Someone on the path reads every value that is set, secrets included.'),
  'user-secret-plain': M('risk', 'Store a hash the device takes and state its form, or keep the generated file as protected as the password.', 'Whoever sees the generated configuration can log in.'),
  'ssh-key-private': M('contradiction', 'Point the reference at the public key, or write the public key itself.', 'A private key in a device’s configuration lets every reader of it log in as that user.'),
  'fhrp-auth-partial': M('risk', 'Give the group the same kind of authentication (auth and auth-key) on all its members.', 'A host that claims a higher priority takes over the gateway and sees its traffic.'),
  'fips-algorithms': M('contradiction', 'Offer only approved algorithms (AES, NIST curves), or turn FIPS mode off.', 'The device refuses or ignores the algorithm.'),
  'routing-auth-mismatch': M('contradiction', 'Give both ends (all members) the same authentication: mode, key reference and key ID.', 'The adjacency or session does not form; a VRRP, HSRP or GLBP group has two active members.'),
  'part-speed-limit': M('risk', 'Use a converter or adapter of the cable’s speed, or set the cable’s speed to the limit.', 'The link runs at the slower speed of the part.'),
  'link-duplex-mismatch': M('risk', 'Set the same duplex on both ends.', 'Collisions and loss under load.'),
  'lag-member-speed': M('risk', 'Use members of one speed.', 'Load is shared unevenly; some switches reject such a bundle.'),
  'lag-peer-devices': M('contradiction', 'Cable every member to the same peer (or configure MLAG on the peers).', 'The bundle can’t form as written.'),
  'lag-min-links': M('contradiction', 'Lower min_links to the number of members, or add members.', 'The aggregate can never be up.'),
  'lag-lacp-passive': M('contradiction', 'Set LACP active on at least one end.', 'Neither end sends the first LACPDU: the aggregate never forms, and its members carry nothing.'),
  'lag-one-end': M('contradiction', 'Make the far ports an aggregate too, or set `lacp: static` on both ends if none is meant to run LACP.', 'No LACPDU comes back: the member ports are not bundled and carry nothing.'),
  'adjacency-refused': M('contradiction', 'Make the two ends agree on what the message names, or remove the relation.', 'The routers never become neighbours: no route is learned over this relation.'),
  'segment-prefix-mismatch': M('contradiction', 'Give every address of the segment the same prefix length.', 'An end with the longer prefix sends to some neighbours through a router, or not at all, while they answer directly.'),
  'link-subnet-mismatch': M('contradiction', 'Put both ends of the cable in one subnet.', 'The two interfaces can’t reach each other directly; routing over the cable fails.'),
  'address-reserved': M('contradiction', 'Use a host address of the subnet (not its network or broadcast address).'),
  'duplicate-mac': M('contradiction', 'Give each interface its own MAC address.', 'Switches learn the address in two places: frames go to the wrong port.'),
  'ospf-area-mismatch': M('contradiction', 'Use the same OSPF area on both ends of the adjacency.', 'The adjacency does not form: routes over it are missing.'),
  'ospf-network-type-mismatch': M('contradiction', 'Use the same OSPF network type on both ends.', 'The adjacency may not form, or forms but routes wrongly.'),
  'ospf-timer-mismatch': M('contradiction', 'Use the same hello and dead intervals on both ends.', 'The adjacency does not form.'),
  'bgp-cluster-id': M('contradiction', 'Write cluster-id for the reflector only, once, as a dotted quad or a number, on an iBGP session.', 'The cluster ID is not used as written: redundant reflectors may not share a cluster.'),
  'bgp-rr-client': M('contradiction', 'Write rr-client for the reflector only, true, on an iBGP session.', 'No route is reflected over the session as written.'),
  'bgp-peer-as': M('contradiction', 'Make each side’s peer AS match the other’s local AS.', 'The session does not establish: no routes are exchanged.'),
  'bgp-session-type': M('contradiction', 'Correct the session type or the AS numbers.'),
  'tunnel-endpoint-mismatch': M('contradiction', 'Point each tunnel end at the other’s source.', 'The tunnel can’t come up: what runs over it fails.'),
  'tunnel-underlay': M('missing', 'Give the tunnel an underlay that reaches its destination (a route, a relation it runs over).', 'The tunnel has no way to its far end in the model.'),
  'vrf-name-case': M('risk', 'Write the VRF name the same way everywhere (VRF names are case-sensitive).'),
  'relation-vrf-mismatch': M('contradiction', 'Put the relation’s endpoints in the same VRF, or correct the endpoints.'),
  'device-no-type': M('missing', 'Choose the device’s type in its form.', 'The path trace and the simulation treat it as a device that does nothing of its own.'),
  'cable-no-port': M('missing', 'Choose a port of the device at that end, or create one.', 'A router or host is not connected by the cable; a switch bridges it without VLANs.'),
  'address-no-prefix': M('missing', 'Add the prefix length of the subnet to the address.', 'The device reaches none of its neighbours directly.'),
  'unmanaged-loop': M('risk', 'Remove a cable of the loop, or replace a switch on it with a managed one (spanning tree).', 'A broadcast storm: the first broadcast circulates until the loop is broken, and the segment is unusable.'),
  'snooping-not-configured': M('missing', 'Say for the VLAN whether IGMP/MLD snooping is enabled (igmp_mld_snooping).'),
  'multicast-no-querier': M('missing', 'Add a querier for the VLAN (a router running IGMP/PIM, or a snooping querier).', 'Snooping switches age the memberships out: receivers lose the stream.'),
  'multicast-no-rp': M('missing', 'Name the rendezvous point for PIM sparse mode.', 'Sources and receivers don’t meet: no shared tree.'),
  'multicast-rp-conflict': M('contradiction', 'Give the routers of the domain the same RP for the group (one static rp everywhere, or a candidate RP).', 'Sources register with one RP, receivers join towards another: the any-source group is not delivered.'),
  'multicast-rpf-not-pim': M('contradiction', 'Enable PIM on the RPF interface, or change the unicast route to the source.', 'The RPF check fails: the stream is not forwarded.'),
  'dhcp-no-server': M('missing', 'Add a DHCP server with a scope for the network, or a relay to one.', 'The client gets no address (its link-local fallback, if any).'),
  'dhcp-relay-no-server': M('missing', 'Point the relay at a DHCP server of the model that has a scope for the network.', 'The clients behind the relay get no address.'),
  'pppoe-no-server': M('missing', 'Connect it to an access interface of a PPPoE server, or correct the server’s access interfaces or the service name.', 'The client gets no address, no default route and no DNS server.'),
  'changing-address': M('contradiction', 'Name the interface, or let the end with the changing address connect.', 'It works until the next PPPoE session, then it stops.'),
  'protocol-not-enabled': M('missing', 'Enable the protocol on the device (Protocols), or remove the relation.', 'The relation forms no adjacency: what it would carry is missing.'),
  'protocol-unused': M('risk', 'Remove the protocol, or add the relations that use it.'),
  'duplicate-router-id': M('contradiction', 'Give each router its own router ID.', 'Routing protocols confuse the two routers.'),
  'vip-outside-subnet': M('contradiction', 'Put the virtual address in the interface’s subnet.', 'Hosts can’t reach the gateway address.'),
  'fhrp-group-mismatch': M('contradiction', 'Use the same group and virtual address on every member.', 'The members don’t form one redundancy group.'),
  'vswitch-uplink-vlan': M('contradiction', 'Carry the port group’s VLANs on the virtual switch’s uplinks (and their far ends).', 'The guests on the port group are cut off from the network.'),
  'vnic-network-vlan': M('contradiction', 'Match the vNIC’s network to its port group’s VLAN.'),
  'container-parent-vlan': M('contradiction', 'Carry the network’s VLAN on the parent interface.'),
  'ha-restart-portgroup': M('missing', 'Create the port group on every member of the HA cluster.', 'A VM restarted on another host loses its network.'),
  'hypervisor-overcommit': M('risk', 'Check the guests’ vCPU and RAM against the host’s.', 'Guests compete for resources under load.'),
};

export interface PresentedFinding {
  finding: Finding;
  /** the check's title */
  check: string;
  cls: FindingClass;
  /** the first line: the problem */
  problem: string;
  consequence?: string;
  /** the finding's message and the objects it concerns */
  evidence: string[];
  action: string;
}

export interface FindingGroup {
  /** a stable key (the object and field) */
  key: string;
  /** "3 findings point to hq-core1:Ethernet49 (vlans)" */
  cause: string;
  /** the object the findings share */
  ref: string;
  field?: string;
  findings: PresentedFinding[];
}

/** One finding as an architect reads it. */
export function presentFinding(f: Finding): PresentedFinding {
  const def = checkById(f.check);
  const m = MEANING[f.check] || M(f.severity === 'error' ? 'contradiction' : 'risk', 'Go to the field it is about and correct the value; where it is intended, switch the check off in the model’s checks: section.');
  const msg = asSentence(f.message, f.refs);
  const out: PresentedFinding = { finding: f, check: def ? def.title : f.check, cls: m.cls, problem: msg, evidence: [`${def ? def.title : f.check} (${f.check}, ${f.severity})`].concat(f.refs.map((r) => r)), action: m.action };
  if (m.consequence) out.consequence = m.consequence;
  return out;
}

/**
 * Group the findings by a shared cause: the same object and field named by
 * more than one finding (of the same check or of different ones). The
 * others stay single. Groups first (largest first), then the singles, in
 * the findings' order.
 */
export function groupFindings(fs: Finding[]): { groups: FindingGroup[]; singles: PresentedFinding[] } {
  const by = new Map<string, PresentedFinding[]>();
  const order: string[] = [];
  for (const f of fs) {
    const k = f.at.ref + '\n' + (f.at.field || '');
    if (!by.has(k)) {
      by.set(k, []);
      order.push(k);
    }
    (by.get(k) as PresentedFinding[]).push(presentFinding(f));
  }
  const groups: FindingGroup[] = [];
  const singles: PresentedFinding[] = [];
  for (const k of order) {
    const list = by.get(k) as PresentedFinding[];
    if (list.length < 2) {
      singles.push(list[0]);
      continue;
    }
    const [ref, field] = k.split('\n');
    const name = ref.replace(/^[a-z]+:/, '');
    groups.push({ key: k, ref, field: field || undefined, cause: `${list.length} findings point to ${name}${field ? ' (' + field + ')' : ''}: one change there may resolve them`, findings: list });
  }
  groups.sort((a, b) => b.findings.length - a.findings.length || (a.key < b.key ? -1 : 1));
  return { groups, singles };
}

/** The findings of a class, counted. */
export function classCounts(fs: Finding[]): { [c in FindingClass]: number } {
  const out = { contradiction: 0, missing: 0, risk: 0, unsupported: 0 };
  for (const f of fs) out[presentFinding(f).cls]++;
  return out;
}
