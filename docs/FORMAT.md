# NetAtlas YAML format (version 1)

This document is the contract of **NetAtlas YAML model format version 1**,
the only model format NetAtlas supports. Every file declares it with
`netatlas: 1`; a missing line or any other value is an error. The model
format version is independent of the application version: an application
release reads and writes model format 1.

> **Note: the version stays 1 while NetAtlas is not in production.**
> NetAtlas has no production release yet, so incompatible changes to the
> format are made within version 1 instead of raising it. A file written for
> an earlier release can therefore fail to load even though it says
> `netatlas: 1`: there is no backward compatibility and no conversion. Keys
> that are gone are reported as errors that say what to write instead (see
> [Keys and values that were removed](#keys-and-values-that-were-removed)).

A NetAtlas file describes **one** network architecture. It separates two
things that are often mixed up in diagrams:

| Concept | Section | Drawn in | Meaning |
|---|---|---|---|
| Physical connectivity | `links` | Physical view | A real cable / radio link between two ports (what each port carries is configured on the port) |
| Non-IP connections | `interconnects` | Physical view | A USB, serial, bus, backplane or fabric connection between opaque ports (`stack: opaque`), apart from the IP side ([Interconnects](#interconnects-non-ip-physical-connections)) |
| Logical relationships | `relations` | Logical view | Protocol sessions, tunnels, overlays, redundancy groups, service dependencies |
| IP networks | `networks` | Logical view | One IP prefix each, optionally with the VLAN it lives in. Members are derived from addresses. |
| Static routes | `routes` of a device | Logical view | Destination prefix and next hop, per device and VRF |
| Locations | `groups` | Physical view | Sites, buildings, floors, rooms, racks, providers (nestable) |

A tunnel is **never** a `link`. It is a `relation` whose `over:` field says what
it rides on (cables, networks, or other relations), for example GRE over IPsec
over two internet uplinks.

The file must use the [supported YAML subset](YAML-SUBSET.md).

```yaml
netatlas: 1            # required format version
title: My network      # optional
description: |         # optional
  Free text.
doc_base: file:///srv/netdocs/  # optional: where relative documentation links point
as_of: 2026-12-01      # optional: the model's own date, the only one the checks compare a date with
show_attrs: [serial]   # optional: attrs keys whose values are drawn on device boxes and cable labels
protocols: [...]       # optional: define or restyle protocols
groups: [...]
devices: [...]
links: [...]
networks: [...]
relations: [...]
demands: [...]         # optional: traffic demands (traced; never change the network)
failure_domains: [...] # optional: components assumed to fail together (saved outage sets)
experiments: [...]     # optional: saved, repeatable simulation experiments (Simulate → Experiments)
views: [...]           # optional: saved views (display state: diagram, focus, filters, zoom)
config_profiles: [...] # optional: device settings to share between devices
port_profiles: [...]   # optional: port settings to share between ports
custom_settings: [...] # optional: device settings of your own
roles: [...]           # optional: roles of your own for the devices' local users
hosts: [...]           # optional: named addresses that the rules of every device share
checks: {...}          # optional: switch consistency checks off or change their severity
layout: {...}          # optional: diagram positions and routing (written by NetAtlas)
```

### Changes since 0.1.16

`expectations` (saved design requirements) is gone: delete the section. New and
optional: `poe_powered` on an [interface](#interfaces), which 0.1.16 reports as
unknown, and the [consistency check](#consistency-checks) `poe-no-supply`.
Nothing else has to change in a file that is valid for 0.1.16. Some results
change, because more of what a file already says is evaluated:

* A device whose [power lines](#signal-and-power-class) all lose their supply
  goes off in What breaks, the weak spots and the simulation.
* The parameters of `services.vpn.ipsec` and `wireguard` that both ends of a
  tunnel write are compared (*VPN parameters*); before, they were configuration
  only.
* With a NAT between the two ends of an IPsec tunnel, IKE and ESP go on in UDP
  4500 (*NAT traversal*): rows on the way need UDP 500 and 4500 instead of ESP.
* The [management settings](#management-interfaces) decide who reaches SSH,
  Telnet, HTTP, HTTPS and SNMP of a device, `allowed_networks` included. A
  service that nothing is said about is "not stated".
* A [VRF](#vrfs-vrfs) has the routes of the VRFs of its device whose route
  target it imports; before, the targets were configuration only.
* [DHCP](#dhcp) ranges, reservations and static addresses are compared only
  where they can meet, no longer across separate sites.

### Changes since 0.1.15

New and optional: `service` on a [demand](#demands-traffic-demands). With it
the rules on the way decide the demand's packets. A file valid for 0.1.15 stays
valid and gives the same results, but for the changes below and the corrections
listed in the changelog. 0.1.15 reports the new key as an error.

New: a `vpn_gateway` may run `services.ntp`, which 0.1.15 refuses. `over` of a
tunnel relation may name a tunnel that other devices on the way end (GRE between
two routers through the IPsec tunnel of their VPN gateways); 0.1.15 warns about
it. `initiate` of an IPsec peer now decides which end opens the tunnel; before,
it was configuration only.

Changed: the rules of a **router** or **Layer 3 switch** decide the multicast
streams it routes, as they decide unicast; before, only a firewall's did. A
model whose router has a policy and routes multicast needs a row that permits
the group (`d-ip: 239.1.1.1/32`, its UDP port), or the stream stops there in the
simulation. A row's `egress`, and a filter group bound to `out`, count for
multicast too, also at a firewall, where they matched no stream before.
Link-local groups, IGMP and PIM are decided as before.

### Changes since 0.1.14

Everything here is new and optional ([PPPoE](#pppoe),
[Proxies](#proxies)):

* the [device types](#device-types) `proxy`, `wireless_controller`, `modem`,
  `tap`, `media_converter`, `repeater` and `patch_panel`;
* `clients`, `published` and `allowed` in `services.proxy`. A reverse proxy
  needs a published service, or its `upstream` as before;
* `hairpin` in `services.nat`: port forwards take inside clients too;
* `ipv4: pppoe` on an interface, with its login under `pppoe`;
* the service `pppoe` of a router or firewall: the provider's side;
* the [consistency checks](#consistency-checks) `pppoe-no-server` and
  `changing-address`.

A file valid for 0.1.14 stays valid. 0.1.14 reports the new keys and the new
value as errors.

### Changes since 0.1.13

Everything here is new and optional; no key was removed and none changed its
meaning ([Satellite time and position](#satellite-time-and-position-gnss)).

* `as_of` at the top level: the model's own date;
* the device type `gnss_receiver` with `services.gnss`, and the sensor kind
  `gnss_antenna` with `antenna`;
* `signal_role` on an [opaque port](#opaque-ports-stack-opaque);
* `reference`, `oscillator` and `holdover` in `services.ptp` and
  `services.ntp`;
* the protocol `nmea`. A `protocols` entry of your own with that id now
  restyles the built-in one.

A PTP clock of class 6 and an NTP server of stratum 1 that state no
`reference` are still taken as given, but the new check
`clock-reference-unstated` reports them. Ten
[consistency checks](#consistency-checks) about time and position are new,
and six others: `cable-no-port`, `address-no-prefix`, `device-no-type`,
`lag-one-end`, `adjacency-refused` and `segment-prefix-mismatch`. A `mac`
that is no MAC address is a warning. A file valid for 0.1.13 stays valid.

0.1.13 reports every new key as unknown and every new value as invalid
(errors).

### Changes since 0.1.12

Keys were removed and renamed, others are new, and some mean something else
than before. The file still says `netatlas: 1`.

Removed or renamed ([the table](#keys-and-values-that-were-removed)):

* errors: `policy.default` and `policy.rules`, `services.nat.rules`, and a
  firewall's simulation attributes `allow` and `default_action` (now
  `deny_action`);
* ignored with a warning: `simulation` on an interface or a logical
  interface, `services.nat.inside` and `outside`, and
  `services.wireless_controller.aps`.

New, optional top-level keys:

* `config_profiles`, `port_profiles`, `custom_settings` and `roles`
  ([Device settings](#device-settings-config_profiles-port_profiles-custom_settings-roles));
* `hosts`, the host list of the rulesets
  ([Rulesets](#rulesets-the-acl--firewall-policy-and-the-nat-rules)).

New, optional keys of a device:

* `hostname`, `profiles`, `settings`, `users` and `x-<vendor>` blocks (the
  last also on a profile and a port);
* `communication_matrix` and `nat_rules`, and in `policy` `enabled`,
  `default_action` and `filter_groups`;
* `unmanaged` on a switch ([Unmanaged switches](#unmanaged-switches));
* `vrfs` ([VRFs](#vrfs-vrfs)).

New, optional keys of interfaces, networks and services:

* on every interface: `admin_state`, `tcp_mss`, `profiles` and `settings`;
  on a port `voice_vlan`; on a logical interface `lacp`, `tunnel_mode`,
  `vtep_source` and `anycast` ([Interfaces](#interfaces),
  [VXLAN fabric](#vxlan-fabric-vtep_source-vni-anycast));
* on a network: `vni` and `route_target`;
* `services.vpn`: `second_technology`, `wireguard` and `ipsec`
  ([VPN parameters](#vpn-parameters)); `services.nat`: `enabled`;
  `services.ntp`: `allowed_networks`, `listen` and `nts`; a DHCP scope: `ntp`;
  `services.ptp`: `transport`, `delay_mechanism` and `clock_step`;
* protocol parameters ([Routing services](#routing-services-protocols)):
  `auth`, `auth-key` and `auth-key-id` (OSPF, IS-IS, BGP; `auth` and
  `auth-key` for VRRP, HSRP and GLBP); BGP's `peer-address`, `max-prefix`,
  `next-hop-self` and `ttl-security`; OSPF's `reference_bandwidth`, and
  `area` and `passive` on an interface; `hello`, `hold`, `preempt_delay`,
  `track` and `track_decrement` of a first-hop group;
* the simulation attributes `proxy_arp`, `icmp_redirects`,
  `icmp_unreachables`, `gratuitous_arp_send` and `gratuitous_arp_accept` of a
  router, switch or firewall. The attributes that were an interface's are the
  whole device's now ([Levels](#levels-where-an-attribute-is-written)).

New values: more PTP profiles (`default_p2p`, `aes67`, `smpte_2059_2`,
`g8275_1`, `g8275_2`; configuration only), `transport: tls` of a syslog
collector, host names in an NTP service's `upstreams`, the protocol `nts-ke`.
A switch may list out-of-band ports under `management`, and an AAA service no
longer needs `clients`.

Keys whose meaning changed:

* a firewall without a `policy` no longer permits the traffic of the model's
  relations and denies the rest: it is *not evaluated*. Its traffic passes in
  the simulation, marked, and the checks answer indeterminate;
* what an interface's `simulation:` said has no effect any more (an edge port,
  a path cost, a timer);
* a device setting that the simulation uses wins over the simulation
  attribute of the same meaning;
* relation `attrs` that were free text are parameters now, where the protocol
  has one of that name (the list above; `domain-id`, `reload-delay` and
  `peer-address` of an MLAG): they are checked, and `auth`, `auth-key`,
  `auth-key-id` and `ttl-security` decide whether a session comes up. An
  `auth-key` that is no secret reference is an error;
* `snooping-not-configured` is a warning, no longer an error.

47 consistency checks are new ([Consistency checks](#consistency-checks)).

0.1.12 reports every new key as unknown and every new value as invalid
(errors).

### Changes since 0.1.11

No key was removed or renamed: a file valid for 0.1.11 loads as it is, and
still says `netatlas: 1`. Nothing needs converting.

New, optional key of a `links` entry and of a point-to-point `interconnects`
entry — a file without it means what it meant and is drawn as before:

* `parts`: the passive parts of the cable — connectors, cable segments,
  adapters and media converters, from end `a` to end `b`
  ([Parts on a cable](#parts-on-a-cable-parts)).
* On a point-to-point interconnect, the last entry of `parts` may be a
  `split` with its `legs`: one cable that divides (a Y cable, a breakout)
  between the first endpoint and two to eight other endpoints
  ([Splits](#splits-a-cable-that-divides)). Such an interconnect has one
  endpoint plus one per leg instead of exactly two.

0.1.11 reports it as an unknown key (an error), so open a file that uses it
with this version or a later one.

### Changes since 0.1.10

No key was removed or renamed: a file valid for 0.1.10 loads as it is, and
still says `netatlas: 1`. Nothing needs converting.

New, optional top-level key — a file without it means what it meant and is
drawn as before:

* `show_attrs`: the `attrs` keys whose values are drawn on device boxes and
  cable labels ([Attributes on the diagram](#attributes-on-the-diagram-show_attrs)).

It only changes what the diagrams show. 0.1.10 reports it as an unknown key
(an error), so open a file that uses it with this version or a later one.

### Changes since 0.1.9

No key was removed or renamed: a file valid for 0.1.9 loads as it is, and
still says `netatlas: 1`. Nothing needs converting.

New, optional keys — a file without them means what it meant and is drawn
as before:

* `port_sides` on a device: the edges its ports may sit on in the Physical
  view (`[left, right]`);
* `side` on an interface, a logical interface or an opaque port: its edge
  in the Physical view;
* `logical_side` on an interface, a logical interface or a device: the
  side of the box (`left` or `right`) its port sits on in the Logical view.

They only place ports in the diagrams. 0.1.9 reports each of them as an
unknown key, so open a file that uses them with this version or a later
one. See [Where the ports sit](#where-the-ports-sit-port_sides-side-logical_side).

New values and a new key for equipment, signals and power:

* twelve device types (`controller`, `drive`, `actuator`, `sensor`,
  `detector`, `instrument`, `source`, `power`, `io_module`, `adapter`,
  `connection_box`, `component`) with their kinds ([Device types](#device-types));
* `class` on an interconnect: `data` (the default, not written), `signal` or
  `power` ([Signal and power](#signal-and-power-class)).

0.1.9 reports a device of a new type as an error (an unknown device type)
and `class` as an unknown key, so open a file that uses them with this
version or a later one.

### Changes since 0.1.7

No key was removed or renamed: a file valid for 0.1.7 loads as it is, and
still says `netatlas: 1`. Nothing needs converting.

Keys whose meaning changed — the same file can give other results:

* `doc` on a device, a link, a network, a group, a relation and an
  interconnect may now be a **list** of links; a single link, as 0.1.7
  writes it, still means a list of one
  ([Documentation links](#documentation-links-doc-doc_base)). A list was an
  error before. NetAtlas writes `doc` as a list when you edit it, also for
  one link, and 0.1.7 reports every such list as an error (and leaves that
  object's link out), so open a file whose links you edited with this
  version or a later one. A `doc` you don't edit keeps its text.

### Changes since 0.1.6

No key was removed or renamed: a file valid for 0.1.6 loads as it is, and
still says `netatlas: 1`. Nothing needs converting.

New, optional keys — a file without them means what it meant:

* `doc` on a device, a link, a network, a group, a relation and an
  interconnect, and the top-level `doc_base`
  ([Documentation links](#documentation-links-doc-doc_base));
* on an iBGP relation, `rr-client` and `cluster-id`, written for the route
  reflector's end ([Routing policy](#routing-policy), the paragraph on
  iBGP);
* the simulation attributes `lacp_mode` of a device with aggregates and
  `arp_probe` of a device with a DHCP client (`ipv4: dhcp`)
  ([The parameters](#the-parameters)).

Keys whose meaning changed — the same file can give other results:

* without a written `cost`, OSPF's cost is 100 Mbit/s ÷ the interface's
  speed, IS-IS's 10, and EIGRP's metric the composite of bandwidth and
  delay; it was 1 per adjacency. EIGRP's `cost` is now the interface's
  delay ([Routing policy](#routing-policy));
* `max_paths` (default 4) now limits the equal-cost next hops in Analyze,
  Trace path and Communication too, not only in the simulation;
* CARP's `preempt` is off unless written, as HSRP's and GLBP's (it was on);
  VRRP's stays on;
* MQTT's `retry_interval` (broker and client) is still accepted but has no
  effect ([MQTT](#mqtt-broker-and-clients));
* a port is 1–65535 and a range low to high everywhere
  ([Ports and port ranges](#ports-and-port-ranges)): a separation rule's
  `ports` with a number out of range or a reversed range now gets a
  warning, and that part matches nothing.

The error for a key that an earlier release had now names its replacement
([Keys and values that were removed](#keys-and-values-that-were-removed)).
New consistency checks can report findings on a file that had none:
`lag-lacp-passive`, `bgp-rr-client` and `bgp-cluster-id`
([Consistency checks](#consistency-checks)).

### Changes since 0.1.4

None to the keys: a file valid for 0.1.4 is valid as it is, and still says
`netatlas: 1`. What some keys mean at run time is stated more precisely
(see *MTU and fragmentation* under the simulation's behaviour, and the
encapsulation sizes under the consistency checks): a tunnel's `mtu` is
enforced, an interface's `mtu` limits what arrives on its cable as well as
what leaves, and each encapsulation's size is one definition shared by the
path MTU, the checks and the simulation. A tunnel interface without an `mtu`
takes what its underlay leaves room for, statically as at run time (the
path MTU no longer counts it as unknown). A relation a tunnel is carried
`over` gives its layer its own ends — its endpoint interfaces' addresses,
family and VRF — where it names interfaces (see *Relations* under
`over`).

### Keys and values that were removed

Each of these was accepted by an earlier release. The format is still
`netatlas: 1` and nothing is converted: a file that uses one gets an error
that names the replacement, and still opens as a draft so it can be fixed in
the editor. A key marked *warning, ignored* is no error: the file loads, a
warning at the key says to delete it, and its value has no effect anywhere.
The table is the `FORMER` list in `src/yaml/schema.ts`; a test
loads one file per row.

| Where | Removed | Since | Write instead |
|---|---|---|---|
| top level | `scenarios` | 0.1.3 | delete it: the protocol simulation replaced the scenarios |
| top level | `risk_groups` | 0.1.3 | delete it; shared failures are [`failure_domains`](#failure_domains-shared-failure-domains) |
| top level | `expectations` | 0.1.17 | delete it: saved requirements are gone; Trace path answers such a question |
| a device | `asn` | 0.1.3 | the AS number is BGP's parameter: `protocols: {bgp: {asn: …}}` |
| a device's `type` | `separation_gateway` | 0.1.3 | `security_gateway` |
| an interface | `dhcp` | 0.1.4 | `ipv4: dhcp` (`dhcp: false` is deleted) |
| an interface or logical interface | `simulation` (warning, ignored) | 0.1.13 | the simulation attributes are the whole device's: its own `simulation:`; `stp_cost`, `stp_port_priority` and `stp_root_guard` are the port's device settings `l2.stp_cost`, `l2.stp_port_priority` and `l2.root_guard`; `flapping` and `stp` have no replacement ([Levels](#levels-where-an-attribute-is-written)) |
| a link end (`a`, `b`) | `mode`, `untagged`, `tagged`, `networks`, `vlans` | 0.1.3 | the port's `vlans` and `native` on the device's interface |
| a relation | `directed` | 0.1.2 | `direction: unidirectional` (or `bidirectional`, the default) |
| a relation | `network` | 0.1.2 | the network goes into `over` |
| a relation's endpoint | `role`, `address`, `attrs` | 0.1.2 | nothing: an endpoint is a device or `device:interface`; other data goes in the relation's `attrs` |
| a firewall's `simulation` | `default_action` | 0.1.13 | `deny_action` (drop or reject: how it answers what its policy denies); `default_action` is now the policy's allow or deny |
| a firewall's `simulation` | `allow` | 0.1.13 | a policy (`enabled`, `default_action`) with a `communication_matrix` row per permitted service |
| a device's `policy` | `default`, `rules` | 0.1.13 | `default_action: allow \| deny`; the rules as rows of the device's `communication_matrix` ([Rulesets](#rulesets-the-acl--firewall-policy-and-the-nat-rules)) |
| the NAT service (`services.nat`) | `rules` | 0.1.13 | rows of the device's `nat_rules` |
| the NAT service (`services.nat`) | `inside` (warning, ignored) | 0.1.13 | delete it: NetAtlas works the inside and outside interfaces out from the NAT rows |
| the NAT service (`services.nat`) | `outside` (warning, ignored) | 0.1.13 | delete it: NetAtlas works the inside and outside interfaces out from the NAT rows |
| the Wireless controller (`services.wireless_controller`) | `aps` (warning, ignored) | 0.1.13 | delete it: the access points name their controller (`services.wireless.controller`) |

An interface end is written `device:interface`; `device.interface` names no
device, and the error says to use the colon.

### Changes since 0.1.3

These changes are made within format 1 (files keep `netatlas: 1`), and they
are not backward compatible: a file written for 0.1.3 that uses the earlier
keys gets errors until it is changed by hand. There is no migration.

| Written for 0.1.3 | Now |
|---|---|
| `dhcp: true` on an interface | `ipv4: dhcp` ([DHCP](#dhcp)); `ipv4: static` or nothing for written addresses |
| `dhcp: false` | delete it |
| `services: {application: {name: …, ports: [tcp/443]}}`, one per device | `services: {applications: [{id: …, name: …, profile: tcp_server, port: 443}, …]}`, a list ([Applications](#applications-servicesapplications)) |
| applications on Servers, VMs and containers only | also on a host-capable Endpoint (a PLC, an HMI, a camera, a printer, an IoT device …) and a Storage device |

New, with nothing to convert — optional additions to format 1, so a file
without them means what it meant:

* an interface's IPv6 method and a router's advertisements
  ([IPv6 host configuration](#ipv6-host-configuration-ipv6-ipv6_ra)),
  DHCPv6 scopes, the `mqtt_broker` and `ptp` services;
* a routing protocol's policy keys `advertise`, `default_route`,
  `redistribute`, `import` and `export` ([Routing policy](#routing-policy))
  and a device's ACL / firewall policy and rulesets ([Rulesets](#rulesets-the-acl--firewall-policy-and-the-nat-rules));
* the top-level sections [`failure_domains`](#failure_domains-shared-failure-domains),
  [`experiments`](#experiments-saved-repeatable-experiments),
  [`views`](#views-saved-views) and
  [`interconnects`](#interconnects-non-ip-physical-connections), with
  opaque ports (`stack: opaque` on an interface) and a System's
  `opaque_transit`;
* `layout.routing` ([`layout`](#layout-diagram-positions)), written by
  Auto-arrange's Structured option.

A file that loaded in 0.1.3 can also get new consistency findings from
checks added since; findings never block loading, and each says what it
is about.

Unknown keys are errors (with "did you mean …?" suggestions, and for a few
common slips such as `name:` or `addresses:` the key that is meant), so
typos never silently disappear. That includes `scenarios:` and
`risk_groups:`, which earlier development versions had: the protocol
simulation replaces the scenarios, and a file that still has them gets them
reported; delete them ([removed keys](#keys-and-values-that-were-removed)). Put any custom data under `attrs:`: every value is in the Details tab, the design report and the cable and port plan, Find and the Objects filter search it, a value with an IP, prefix or MAC is also drawn on the diagram, and so is any key that [`show_attrs`](#attributes-on-the-diagram-show_attrs) names (on device boxes and cable labels).

## Configure once, derive elsewhere

Every fact has **one** authoritative place in the file. Everything else that
shows it is computed from there, is read-only in the editor (marked
*derived*), updates as soon as its source changes, and is **never written to
the YAML file**.

| Fact | Configured in (authoritative) | Derived, read-only |
|---|---|---|
| Which devices belong to a network | the network's `cidr` and the `ip` addresses of interfaces and loopbacks (an interface with `ipv4: dhcp` has none, so it is in no network) | the network's member list (details, editor, membership lines in the logical view, selection context, layout) |
| The VLAN of an IP network | `vlan` on the network | the VLAN shown for each interface address inside that network |
| The VLANs a port carries | `vlans` and `native` on the port, or on its aggregate (one VLAN: access; several: trunk); `routed: true` on a Layer 3 switch's routed port | its mode (access / trunk / routed) and badge, the port's diagram tag, the networks a cable carries (the networks of its ports' VLANs), the "VLANs differ" mark, the cables listed with a network, the VLAN checks |
| Speed and medium of a physical connection | `speed` and `medium` on the link | cable width, colour and label |
| The VRF of an interface | `vrf` on the interface | — |
| The member ports of a bond / aggregate | `members` on the virtual interface | highlighting of the ports and their cables |
| The VLAN of a VLAN interface | `vlan` on the virtual interface, or (when that is left out) the `vlan` of the network containing its address | — |
| Which ports a VLAN interface uses | the `vlans` of the device's ports and aggregates (nothing on the interface) | *Bridge ports* of the VLAN interface (every port of its VLAN, by mode), its highlighting |
| What a relation depends on | `over` on the relation (links, relations or networks) | highlighting of the underlay path |
| The interface a tunnel is sourced from, when its source is written as an address | the `ip` of the interface that has the address | the tunnel's source interface (highlighting, details) |
| Where a static route leads | `routes` on the device (`via`, `interface`) and the `ip` of interfaces | the interface its next hop belongs to, how the next hop resolves, the next-hop line in the logical view |

Three facts about networks are easy to confuse and are deliberately separate;
none is derived from another:

* **Membership** (IP containment, *derived*): a device is a member of a
  network when a configured address of one of its interfaces lies inside the
  network's prefix. It says nothing about cables.
* **Port VLANs** (layer-2 carriage, *configured* per port): `vlans` and
  `native` on a port (or its aggregate) say which VLANs *that port* carries,
  untagged or tagged. The networks a cable carries follow from its two
  ports: the networks whose `vlan` is one of their VLANs. A port's VLANs
  don't make anyone a member and aren't derived from addresses. The two
  ends of a cable are independent.
* **Relation underlay** (dependency, *configured*): `over` on a relation
  says what the relation rides on — links, other relations or networks.

And separately: **`vlan` on a network** says which VLAN an IP subnet lives
in. It answers "which VLAN is 10.10.10.0/24?" and gives interfaces with an
address in the subnet their (derived) VLAN. VLANs are referenced by their ID
everywhere: on a network, on a VLAN interface and on a port. There is no
separate list of VLANs; a VLAN *exists in the model* when a network or a VLAN
interface names it.

## Identifiers

* Every entity in `groups`, `devices`, `links`, `networks` and `relations`
  has an `id`. **Ids are unique across all of these sections**, so a reference
  such as `over: x` is never ambiguous.
* Ids: 1–64 characters from `A–Z a–z 0–9 _ . -`, starting with a letter or
  digit. `:` is reserved.
* Interface ids are unique **within their device** and may also contain `/`
  (`ge-0/0/1`, `Ethernet1/49`). Physical and logical interfaces share that
  one set of ids, so `device:interface` names exactly one interface,
  whichever list it is in.
* Ids are the stable keys of the model. Labels can change freely.

## Endpoint references

Links and relation endpoints refer to devices or interfaces:

```yaml
- r1                      # a device
- r1:ge-0/0/1             # an interface of a device, physical or logical
                          # (quote it inside [ ] or { } if you like)
- {device: r1, interface: ge-0/0/1}   # the same, as a mapping
```

A **relation endpoint** is a device or one of its interfaces, nothing else:
as a mapping it accepts only `device` and `interface`. Anything that
describes an endpoint's part in the relation (a role, an address, an AS
number …) goes into the relation's `attrs`. A **link end** written as a
mapping accepts `device`, `interface` and the port settings `speed` and
`duplex` (see [Port settings](#port-settings-on-a-link-end)); what a port
carries is configured on the port (see [Port VLANs](#port-vlans-access-trunk-routed)). A link end can
only name a physical interface; a relation endpoint can name any interface.

**An endpoint binds its relation or link to what it names.** The diagrams
draw it from there and from nowhere else: a relation endpoint
`r1:Tunnel10` is drawn from the port of `Tunnel10` (beside that interface's
row in `r1`'s box in the logical view), a link end `r1:ge-0/0/1` ends at the
port `ge-0/0/1`, and an endpoint that names only the device (`r1`) is drawn
from the device as a whole (its device-level port beside its name, or a
hollow cable end). The interface is found by its id, never by a position.
An endpoint that names an interface the device doesn't have is an error at
that endpoint, and nothing is attached in its place. A relation with more
than one endpoint on the same device is bound by the first of them.

## Documentation links (`doc`, `doc_base`)

A device, a link (cable), a network, a group, a relation and an interconnect
can each have **documentation links** in `doc`: a datasheet, a runbook, a
wiki page, a cable plan, an IPAM or inventory entry. `doc` is a list of
links, or a single link (the same as a list of one).

```yaml
doc_base: file:///srv/netdocs/            # optional, top level (Windows: file:///C:/myfolder/)
devices:
  - id: core1
    doc:
      - https://wiki.example.org/core1    # absolute
      - runbooks/core1.pdf                # relative: file:///srv/netdocs/runbooks/core1.pdf
  - id: core2
    doc: runbooks/core2.pdf               # one link: the same as a list of one
links:
  - {id: l1, a: core1:e1, b: core2:e1, doc: ["file:///srv/netdocs/cables/l1.pdf"]}
```

* **Allowed links:** `http:`, `https:` and `file:` URLs only. Any other
  scheme (`mailto:`, `javascript:`, `data:`, `ftp:` …) is an error, and so
  are control characters (a tab or a line break), invisible formatting
  characters (zero-width, right-to-left marks and overrides) and text over
  2048 characters. Each link of a list is checked on its own; the error
  names it (`documentation link 2 uses "mailto:" …`, at `doc[1]`). A link
  with an error is left out: nothing is drawn or offered for it, and the
  other links of the list still count. A
  Windows path is an error that says how to write it as a `file:` URL
  (`C:\docs\a.pdf` → `file:///C:/docs/a.pdf`, `\\server\share\a.pdf` →
  `file://server/share/a.pdf`). Spaces are allowed; the link opens with them
  percent-encoded.
* **The list:** at most 20 links per object; the 21st is an error, and it
  and the ones after it are left out. A link written twice in the same list
  is a warning and counts once. An empty list (`doc: []`) is the same as no
  `doc`. The order is kept: it is the order of the menu and of the Edit tab.
* **Written by NetAtlas:** editing an object's links writes `doc` as a
  block list (`- …` lines), also for one link; inside a one-line `{…}`
  object, where YAML has no block list, as `[…]`. Removing the last link
  removes the key. A `doc` you don't edit keeps its text.
* **A base on Windows:** write the folder as a `file:` URL with the drive
  letter and forward slashes, `doc_base: file:///C:/myfolder/` for
  `C:\myfolder\` (a `\\server\share\` folder is `file://server/share/`).
  In the app: nothing selected → **Edit model settings** → **Link base URL**.
* **Relative links:** a link without a scheme (`runbooks/core2.pdf`,
  `../plans/l1.pdf`) is resolved against `doc_base`. `doc_base` must be an
  absolute `http:`, `https:` or `file:` URL without a query or fragment. It
  is always taken as a folder: a missing `/` at the end is added, so
  `file:///srv/netdocs` and `file:///srv/netdocs/` mean the same. Without a
  `doc_base`, a relative link is resolved against where `netatlas.html`
  itself is opened from (the browser does not tell the page where the
  model file is).
* **In the diagram:** an object with links gets a small link icon: at the
  top right corner of a device, a network, a group's frame, a bus's bar or
  a relation's label, beside the label of a cable or a point-to-point
  interconnect, and on the line where the label is hidden. With several
  links the icon is two stacked boxes, so one and several differ by shape.
  The pointer over it shows the URL as written (and where it leads when
  that differs), or the list of URLs. A click opens the one link in a new
  tab, or, with several, a menu beside the icon with one entry per link
  (a link with a host shows it, "host › last part of the path", a long
  host by its end; a relative or `file:///` link its file name; the full
  URL as its tooltip); it does not select the object. With the object selected, the
  command palette's **Open documentation link of selection** and the Edit
  tab's **Open documentation** do the same, and the Edit tab has one row
  per link with an **Open ↗** button (Identity).
* **In an exported SVG:** the icon of one link is a hyperlink to it, as the
  diagram has it (a relative link without a `doc_base` stays relative). An
  object with several links gets one small icon per link side by side, each
  a hyperlink to its own URL (the parsed URL) with that URL as its
  tooltip (`<title>`), because a picture can't open a menu. A PNG has no
  links. The faint icon that the screen shows on a selected object without
  links (an invitation to add one) is never in a file.
* **Nothing is fetched:** NetAtlas never loads a link. It is opened only when
  you click it, in a new tab with no access back to NetAtlas and no
  referrer. Whether a browser opens a `file:` link from a page that was
  itself opened from a file, or from a web server, is the browser's
  decision (see [LIMITATIONS](LIMITATIONS.md)).

## Attributes on the diagram (`show_attrs`)

Free-form `attrs` hold what the format has no key for: a serial number, a
rack unit, a cable's length or connector. An attribute whose value holds an
address (an IPv4 or IPv6 address or prefix, or a MAC) is always drawn on
its object. Any other attribute is drawn only when the model names its key
in `show_attrs`:

```yaml
show_attrs: [serial, rack_unit, length]   # optional, top level
devices:
  - id: core1
    attrs: {serial: FDO2231X0AB, rack_unit: 12, vendor: Cisco}   # draws "serial FDO2231X0AB" and "rack_unit 12"
links:
  - {id: l1, a: core1:e1, b: core2:e1, attrs: {length: 3 m}}     # draws "length 3 m" under the cable's label
```

* **Where:** on a device's box, in both views, under its routing identity
  and its address-like attributes; and under a cable's label in the Physical
  view (with the cable labels on). Other objects (interfaces, networks,
  groups, relations) still draw their address-like attributes only.
* **How:** one line per key, `key value`, in the order of `show_attrs`; a
  line longer than 48 characters wraps onto the next ones (nothing is cut).
  The box grows to hold the lines. A key the object doesn't have draws nothing, and an
  address-like value is drawn once, where it always is.
* **Keys:** an attribute is named as written; a nested one as its keys
  joined with `.` (`rack.unit` for `attrs: {rack: {unit: 12}}`). A key that
  no object has is no error (it draws nothing). An empty key is an error, a
  key listed twice a warning, and at most 100 keys are taken. `show_attrs:
  []` is the same as no `show_attrs`.
* **Everywhere the diagram goes:** SVG, PNG, PDF and draw.io files draw the
  same lines, because they draw the same diagram.
* In the app: nothing selected → **Edit model settings** → **Attributes on
  the diagram**, which offers the keys the model's devices and cables use.

## `groups`

| Key | Required | Description |
|---|---|---|
| `id` | yes | |
| `label` | | Display name (defaults to the id) |
| `kind` | | Free text, e.g. `site`, `building`, `floor`, `room`, `rack`, `provider`, `cloud`, `zone`. There is no default: a group without a kind is drawn as a plain box. `site`/`campus`/`building`/`datacenter`/`region` are emphasised; `provider`/`cloud`/`external` are drawn dashed. The kind is shown in the group's title bar and in the legend. A public cloud has three kinds of its own: `cloud_region`, `vpc` and `vnet` (see [Public cloud](#public-cloud-regions-vpcs-and-vnets)). |
| `provider` | | A cloud group's (`cloud_region`, `vpc`, `vnet`) provider: `aws`, `azure`, `gcp`, `oci` or any other name. Drawn with the kind ("VPC · AWS"). An error on any other group. |
| `parent` | | Id of the enclosing group (at most 8 levels) |
| `doc` | | Its [documentation links](#documentation-links-doc-doc_base): a list of `http:`, `https:` or `file:` URLs, or one |
| `description`, `attrs` | | |

## `devices`

| Key | Required | Description |
|---|---|---|
| `id` | yes | |
| `label` | | Display name. Drawn in full: long labels wrap, and line breaks in the label are kept. |
| `hostname` | | Optional: the name the device calls itself, as a DNS-style name (letters, digits and hyphens, dots between labels; 253 characters, each label 63 at most). It is not the `label` (display text) and is never taken from it or from the `id`. Not written: no hostname is stated, and the [device configuration export](DEVICE-CONFIG.md) says so. Two devices with one hostname give a warning. |
| `type` | | One of the [device types](#device-types) below, written exactly as listed (lower case). Any other value is an error. Without a type the device gets a generic icon. |
| `kind`, `kind_label` | | Optional (required on a Component): what kind of its type it is ([kinds](#kinds)), e.g. `kind: ngfw` on a firewall, `kind: plc` on an endpoint. Every type offers `other`, which needs its name in `kind_label` ("Fiber modem"). Some kinds have an icon of their own. |
| `role` | | Optional: its role in the network, one of the [suggested roles](#roles) (`core`, `access`, `spine`, `leaf`, `border` …) or a name of your own. Auto-arrange puts a known role in its row; Find and the command palette find devices by role. |
| `mode` | | Firewalls (`routed`, `transparent`), IDS/IPS (`inline`, `passive`) and access points (`standalone`, `controller`) only: how it works ([modes](#modes)). Not written: the first. |
| `purpose` | Systems: yes | What a System does: `host`, `l2_forwarder`, `l3_forwarder`, `inline`, `passive_monitor`, `pass_through` or `external_network` ([System purposes](#system-purposes)). Required on a System, an error on any other type. |
| `icon` | | Systems only: one of its purpose's icons (`console`, `protocol_gateway`, `tap` …). Not written: the purpose's first. |
| `host` | VMs and containers: yes | A **guest's host**: the device it runs on — for a VM a server with the Hypervisor service, for a container a server or a VM with the Container engine service. Required on a VM or a container (except a [cloud instance](#public-cloud-regions-vpcs-and-vnets)), an error on any other type. See [Virtualization](#virtualization-hypervisors-vms-and-containers). |
| `layer3` | | Switches and VMs only: `layer3: true` makes a switch a **Layer 3 switch** (a VM a virtual router or firewall), with the full Layer 3+ feature set (routing protocols, a router ID, addresses on several interfaces, VRRP / HSRP groups, tunnels, VRFs). Without it a switch is a **Layer 2 switch** (see [Layer 2 and Layer 3 switches](#layer-2-and-layer-3-switches)). On any other type it is an error. |
| `unmanaged` | | Switches only: `unmanaged: true` makes it an **unmanaged switch**: it forwards every frame as it came and has no VLANs, addresses, services or configuration. Never together with `layer3: true`. See [Unmanaged switches](#unmanaged-switches). |
| `igmp_mld_snooping` | switches: every VLAN of their ports | Switches only: **IGMP / MLD snooping per VLAN**, `enabled` or `disabled` for each VLAN (or range) its ports carry: `igmp_mld_snooping: {10: enabled, 20: enabled, 99: disabled}`. A VLAN without a choice is a warning of the checks (`snooping-not-configured`). See [IGMP / MLD snooping per VLAN](#igmp--mld-snooping-per-vlan). |
| `group` | | Id of the group the device is located in. A guest (VM or container) has none of its own: it is where its host is, and `group` on it is an error — except a cloud instance, which is in its cloud group. |
| `tier` | | 0–9: vertical row in the physical view (0 = top). By default this comes from the device's role, else from what it does (see [Roles](#roles)). Set it to place a device elsewhere. |
| `port_sides` | | Physical view: the edges of its box its ports may sit on, a list of 1–4 of `top`, `bottom`, `left`, `right` (`port_sides: [left, right]`). Not written: all four. See [Where the ports sit](#where-the-ports-sit-port_sides-side-logical_side). |
| `logical_side` | | Logical view: the side of its box (`left` or `right`) of its own port, where relations bound to the device as a whole start. Not written: chosen automatically. See [Where the ports sit](#where-the-ports-sit-port_sides-side-logical_side). |
| `guest_os`, `vcpu`, `ram` | | VMs only, optional: the guest operating system (text), its virtual CPUs (a whole number) and its memory (`8G`, `512M`). The host's inventory (`cpu`, `ram`) counts them. |
| `image` | | Containers only, optional: the image it runs (`nginx:1.27`). |
| `router_id` | | The router ID the device's protocols share: the id of one of its **loopbacks** (`lo0`: its IPv4 address is used) or an **IPv4 address** without a prefix length (`10.255.0.1`). Applies only while an enabled protocol uses a router ID (OSPF, BGP, EIGRP, LDP); otherwise it is reported as not applicable. See [Routing services](#routing-services-protocols). |
| `simulation` | | The device's **simulation attributes** (for the whole device: all its interfaces, never one; also the default for its relations, DHCP scopes … where an attribute allows it), for the [protocol simulation](#simulation-parameters-and-device-attributes): only what it overrides, e.g. `simulation: {arp_timeout: 300, spf_delay: 50ms, boot_time: 2min}`. Everything else it inherits from the simulation's values or the defaults. |
| `protocols` | | The **routing services** the device runs, with their parameters: `protocols: {bgp: {asn: 65001}, ospf: {}}`. Layer 3+ devices only (a switch with `layer3: true`). See [Routing services](#routing-services-protocols). |
| `doc` | | Its [documentation links](#documentation-links-doc-doc_base): a list of `http:`, `https:` or `file:` URLs, or one, drawn as a link icon |
| `description`, `attrs` | | |
| `interfaces` | | List of the device's **physical interfaces** (its ports, below). The shorthand `interfaces: [eth0, eth1]` is allowed. |
| `logical_interfaces` | | List of the device's **logical interfaces** (below): loopbacks, virtual interfaces and tunnel interfaces; a VM's virtual NICs (`vnic`) and a container's network attachments (`veth`). |
| `vrfs` | | The route distinguisher and route targets of the device's VRFs. See [VRFs](#vrfs-vrfs). |
| `dns_names` | | List of the device's **DNS names**, each associated with one or more of its interfaces. See [DNS names](#dns-names). |
| `dns_servers` | | The DNS servers the device asks (a list of addresses), when they are not given by a DHCP lease. See [DNS servers of a host](#dns-servers-of-a-host-dns_servers). |
| `services` | | The **services** the device runs, by the [service registry](#services-the-registry-and-its-catalog): `services: {dhcp: {…}, ntp: {…}, wireless: {…}}`. Who may run which is the registry's (with the reason when a device may not); the built-in functions of the appliances are written here too: a VPN gateway's `vpn`, a Security gateway's `separation`, an access point's `wireless` (required), a load balancer's `load_balancing` and an IDS/IPS's `inspection` (optional). See also [Network services](#network-services-services-dhcp-and-dns-servers), [Virtualization](#virtualization-hypervisors-vms-and-containers), [VPN gateway](#vpn-gateway), [Security gateway](#security-gateway) and [Wireless access](#wireless-access-wi-fi-networks-on-vlans). |
| `port_pairs` | inline and pass-through devices: yes | The pairs of ports traffic passes between: `port_pairs: [{a: in, b: out}]`, with `direction: a_to_b` for one way and `copy: [mon]` for monitor ports that get a copy. See [Port pairs](#port-pairs). |
| `management` | | The device's management interfaces (`management: [mgmt0]`): never forwarded, in no domain. Firewalls, IDS/IPS, Security gateways, passive monitors and switches (an out-of-band port). See [Management interfaces](#management-interfaces). |
| `policy`, `communication_matrix`, `nat_rules` | | Its ACL / firewall policy, the policy's rules and its NAT rules, in order. See [Rulesets](#rulesets-the-acl--firewall-policy-and-the-nat-rules). |
| `profiles`, `settings`, `users`, `x-<vendor>` | | Its configuration: the profiles it uses, its own settings, its local users, and vendor lines that are passed through. Managed network devices only. See [Device settings](#device-settings-config_profiles-port_profiles-custom_settings-roles). |
| `antenna` | | GNSS antennas only (`type: sensor`, `kind: gnss_antenna`): its type, amplifier, power and bands. See [Satellite time and position](#satellite-time-and-position-gnss). |
| `opaque_transit` | | Which of its opaque ports pass data, a signal or power on to each other. See [Transit through a device](#transit-through-a-device-opaque_transit). |
| `routes` | | List of the device's **static routes**. See [Static routes](#static-routes). Only devices whose type has a routing table may have them. |

A device has no `vendor`, `model` or `mgmt` key; like every key the
format doesn't define, each is an error ("unknown key"). Such facts can be
kept as free-form `attrs`: every value is in the Details tab, the design report and the cable and port plan, and one with an IP, prefix or MAC is also drawn on the diagram. A device has
no `asn` either: the AS number is BGP's parameter (`protocols: {bgp: {asn:
65001}}`), and `asn` on the device is reported as an unknown key that names
where it belongs.

### Where the ports sit (`port_sides`, `side`, `logical_side`)

By default NetAtlas puts each port where its cable leads: on the edge of
the box that faces the device at its other end. Three optional keys
change that. They only place ports in the diagrams; nothing else reads
them.

```yaml
devices:
  - id: rack-sw1
    type: switch
    port_sides: [left, right]        # Physical view: ports only on the left and right edges
    logical_side: right              # Logical view: its own port on the right
    interfaces:
      - {id: Gi1/0/1, vlans: 10}                   # placed automatically, on the left or right
      - {id: Gi1/0/48, vlans: 10, side: top}       # always on the top edge
      - {id: Gi1/0/2, vlans: 10, logical_side: left}
      - Gi1/0/3
      - Gi1/0/4
    logical_interfaces:
      - {id: Po1, type: virtual, members: [Gi1/0/3, Gi1/0/4], vlans: 10, side: bottom}   # its members on the bottom edge
```

**Physical view.** For each cable end, the port's edge is:

1. the interface's (or opaque port's) own `side`, when written, even an
   edge outside `port_sides`; on an aggregate's member without one, the
   aggregate's `side`;
2. else the edge that faces the cable's other device, when `port_sides`
   allows it (without `port_sides` every edge is allowed, so this is the
   default);
3. else, of the edges `port_sides` allows, the one that faces the other
   device best. When two face it equally well, the first of right, left,
   bottom, top is used.

The ports on one edge are then spread along it as usual, and the box grows
to hold them. A cable from a port that faces away from its peer leaves the
box outward and goes around it, in both routings.

**Logical view.** A box has ports on its left and right only.
`logical_side` on an interface fixes the side of the port beside its row;
on the device it fixes the side of the device's own port (beside its name).
The route takes the shortest way from there. Without it, the side is chosen
as before.

**Problems are warnings, never errors.** Each of these is reported and
then ignored, so the side is chosen automatically: a value other than
`top`, `bottom`, `left` or `right`; a `port_sides` that is empty, not a
list, or names an edge twice; and `logical_side: top` or `bottom` (the
Logical view has no ports there). A `side` outside the device's
`port_sides` is no problem: the port's own `side` wins.

### Routing services (`protocols`)

A Layer 3+ device (router, Layer 3 switch or VM, routed firewall, load
balancer, VPN gateway, a System that is a Layer 3 forwarder: what
[can run routing protocols](#capabilities)) lists the
protocols it runs under `protocols:`, each with its parameters. A protocol
without parameters is enabled with an empty mapping. Static routes are not
a protocol: a device's [`routes`](#static-routes) are always in effect, and
`static` under `protocols:` is reported like any other unknown protocol:

```yaml
- id: hq-rtr1
  type: router
  router_id: lo0                # shared by the protocols that use a router ID
  protocols:
    bfd: {}
    bgp: {asn: 65010}           # the local AS number is mandatory
    ospf: {}                    # OSPF requires a router ID: the device's, or its own
  logical_interfaces:
    - {id: lo0, type: loopback, ip: 10.255.0.1/32}
```

What each protocol has is defined by a registry (the built-in protocols
below; a protocol of the model's [`protocols:` section](#protocols-defining-new-protocols)
can declare its own). A parameter is written in one of three places, its
**scope**:

* `device`: in the device's block: `protocols: {bgp: {asn: 65010}}`;
* `interface`: in an interface's own `protocols:` block, for what applies
  per interface; the device must enable the protocol:
  `protocols: {vrrp: {group: 10, virtual_ip: 10.10.10.1, priority: 200}}`;
* `endpoint`: in the `attrs` of the protocol's relations, per endpoint
  device (`area: {r1: 0, r2: 0}`) or one value for both ends (`area: 0`).
  See [protocol-specific attributes](#protocol-specific-attributes).

| Protocol | Device parameters | Interface parameters | Endpoint parameters (relation `attrs`) | Router ID |
|---|---|---|---|---|
| `bgp` | **`asn`** (1–4294967295) | | `peer-as`, `peer-address` (which address of the other end it peers with, when that end has several; one the other end doesn't have is a warning and not used), `hold` (0 or 3–65535 s), `keepalive`, `max-prefix` and `next-hop-self` (`true`, `false`; iBGP only), both configuration only, `rr-client` (`true` on the reflector's side), `cluster-id` (the reflector's cluster), `auth` (`none`, `md5`, `tcp-ao`), `auth-key`, `auth-key-id` (0–255), `ttl-security` (GTSM, 1–254 hops), `distance` | optional |
| `ospf` | `process` (1–65535), `reference_bandwidth` (Mbit/s, 1–4294967; not written: 100) | `passive` (`true`: its network is announced, no adjacency forms on it), `area` (for an interface without an OSPF relation; configuration only) | `area`, `network-type`, `priority` (0–255), `hello`, `dead`, `cost`, `auth` (`none`, `simple`, `md5`, `hmac-sha-1` … `hmac-sha-512`), `auth-key`, `auth-key-id` (1–255), `distance` | **required** |
| `isis` | **`net`** (a NET: `49.0001.1921.6800.1001.00`), `level` (`level-1`, `level-2`, `level-1-2`) | | `cost`, `auth` (as OSPF's), `auth-key`, `auth-key-id` (0–65535), `distance` | |
| `eigrp` | **`asn`** (1–65535) | | `cost`, `distance` | optional |
| `rip` | `version` (`1`, `2`, `ng`) | | `distance` | |
| `ldp` | | | | optional |
| `pim` | `mode` (`sparse`, `dense`, `ssm`); `rp` (the static rendezvous point, an address); `candidate_rp`, `candidate_bsr` (`yes`, `no`) | | `rp` (a relation's, as before) | |
| `bfd` | | | `interval`, `multiplier` | |
| `vrrp`, `hsrp`, `glbp`, `carp` | | **`group`**, **`virtual_ip`**, `virtual_ipv6`, `priority`, `hello` (1–254 s), HSRP and GLBP: `hold` (2–255 s, above `hello`), `preempt_delay` (0–3600 s; configuration only), `track` (an interface of the device: while it is down the priority is lower) and `track_decrement` (by how much, 1–255; not written: 10); VRRP, HSRP, GLBP: `auth` (`none`, `text`, `md5`), `auth-key` | | |

Bold: mandatory once the protocol is enabled. Rules:

* **Mandatory parameters** are errors until they are written: nothing is
  chosen for the user. OSPF without a router ID (neither the device's nor
  its own) is an error.
* **Router ID.** The device's `router_id` is shared by its protocols that
  use one; a protocol may write its own `router_id` in its block instead
  (`ospf: {router_id: 10.255.9.9}`). A router ID is an IPv4 address or the id
  of a loopback of the device that has an IPv4 address. Without an enabled
  protocol that uses a router ID, `router_id` is **not applicable** (a
  warning). A protocol that uses none has no `router_id` key.
* **AS number** only with BGP (or EIGRP's own): the device has no `asn` key.
* **Layer 3+ only**: `protocols:` on another device type is an error.
* **OSPF on an interface without a relation** is its own `protocols:` block:
  `{id: lo0, protocols: {ospf: {area: 0, passive: true}}}`. An `area` other
  than the interface's relation says is an error; `passive: true` beside a
  relation is a warning (its adjacency can't form).
* **Unknown** protocols and parameters, and parameters written in the wrong
  scope, are errors that say where they belong.
* Values are checked by their type: whole numbers in their range, IPv4 and
  IP addresses, a list of allowed values, OSPF areas (a number or a dotted
  id), NETs, and secret references.
* **Authentication.** `auth-key` is a secret reference (`vault:<path>` …),
  never the key itself: a literal is an error, is not kept and is never
  exported. Both ends must agree on `auth`, the key's reference and
  `auth-key-id`, compared as written: otherwise OSPF and IS-IS discard the
  Hellos and a BGP session's segments are dropped — Trace path's adjacencies
  and the simulation refuse it alike, and the check `routing-auth-mismatch`
  says so. BGP's `ttl-security` (GTSM) on one end only fails the session too.
  VRRP, HSRP and GLBP members that authenticate differently discard each
  other's messages, and each becomes master or active (statically and in the
  simulation).

#### Routing policy

A routing protocol (BGP, OSPF, IS-IS, EIGRP, RIP) may carry a bounded
policy in its block. Without one, a device originates every connected
network into the protocol and accepts every route (as before). The path
tracer and the simulation apply it alike (one routing computation; the
simulation over the adjacencies that are up).

```yaml
- id: hq-rtr1
  protocols:
    bgp:
      asn: 65010
      advertise: [10.10.0.0/16]          # originate these instead of every connected network
      default_route: always              # or if_installed: only while the device has a default route
      redistribute: [static, ospf]       # connected, static, bgp, ospf, isis, eigrp, rip (not itself)
      export:                            # what it advertises to its neighbours, first match wins
        - {peer: br1-rtr, prefix: 0.0.0.0/0, action: permit}
        - {peer: br1-rtr, action: deny}  # br1-rtr gets the default route only
        - {action: permit}
      import:                            # what it accepts
        - {prefix: 10.0.0.0/8, ge: 16, le: 24, action: permit, local_pref: 200}
        - {action: deny}
    ospf: {}
```

| Key | Meaning |
|---|---|
| `advertise` | the prefixes the device originates, instead of every connected network; each must exist on the device as a connected network or a static route (a black-hole route anchors a summary), else it is not advertised (`routing-policy` check) |
| `default_route` | `always`: originate a default route (IPv4, and IPv6 where the device has IPv6 networks); `if_installed`: only while the device has one of its own (a static route, or one another protocol installed) |
| `redistribute` | other sources the device originates too: `connected`, `static` (routes whose next hop is on a connected network, an exit interface or a black hole), another routing protocol's routes it learned. A route keeps the routing domains it came through (a protocol's connected set of adjacencies) and never re-enters one of them: no redistribution loop |
| `import`, `export` | ordered rules, the first that matches decides, an implicit deny at the end. `action` (`permit`, `deny`) is required; `prefix` (none: every route) matches a route inside it of exactly its length, or of a length from `ge` to `le`; `peer` limits a rule to one neighbour. BGP: `local_pref` on an import rule, `prepend` (1–10) on an export rule |

Selection: the lowest metric over the adjacencies, each adding its `cost`,
else the protocol's default: OSPF 100 Mbit/s ÷ the interface's speed (at
least 1; a speed not written counts as 1 Gbit/s), IS-IS 10, RIP 1; a router's
own networks count with their interface's cost (OSPF, IS-IS) or metric 1
(RIP). EIGRP uses the classic composite metric (RFC 7868 §5.6, K1 = K3 = 1):
256 × (10⁷ ÷ the lowest bandwidth in kbit/s on the way + the summed delays in
tens of µs), a delay of 1 at 1 Gbit/s and faster, 10 at 100 Mbit/s, 100
below; its `cost` is the interface's delay. OSPF gives what it
redistributes an external type 2 metric of 20 (an intra-area route wins
over it). A router uses at most 4 equal-cost next hops (its `max_paths`).
For BGP first the highest local preference (100 unless an import rule sets it;
eBGP resets it), then the shortest AS path, then eBGP over iBGP, the lowest
cost, the lowest BGP Identifier of the peer and the lowest peer address — one
best path, no BGP multipath; a route whose AS path holds the receiver's AS is
refused. Export filters apply to BGP, EIGRP and RIP; OSPF
and IS-IS flood what they learn, so they have no `export` (an error), and
their `import` decides only what a router installs (the routers behind it
still learn the route). The hop evidence of Trace path names a route's
origin, its AS path and local preference, and the rules on its way.

iBGP follows RFC 4271 §9.2: a route learned from an internal peer is not
passed to another internal peer, so a partial iBGP mesh does not learn
everything — unless a **route reflector** passes it on (RFC 4456). The
reflector names its clients on its side of each iBGP relation,
`rr-client: {<reflector>: true}`, as a reflector's configuration names its
clients. It passes a client's route to every peer and a non-client's to its
clients only. A reflected route keeps its next hop (the originator's
address, reached through the routing table), and carries its ORIGINATOR_ID
and CLUSTER_LIST: a router refuses its own route back, a reflector a route
that already crossed its cluster, and between equal routes the originator's
BGP Identifier and then the shorter CLUSTER_LIST decide (RFC 4456 §9). A
reflector's cluster ID is its own BGP Identifier, unless the reflector
names one, `cluster-id: {<reflector>: 10.0.0.100}` (an IPv4-style dotted quad
or a number from 0 to 4294967295, as `router_id` is an IPv4 address): redundant
reflectors with one cluster ID drop each other's reflections of a client's
route, because the CLUSTER_LIST already holds it (RFC 4456 §7 and §8). Write it
on the reflector's side of any of its sessions, once per reflector. Trace
path's Why names the reflection. The check `bgp-rr-client` reports an
`rr-client` on an eBGP session, one written for both ends, or a value other
than true or false; `bgp-cluster-id` does the same for `cluster-id`, and for
a reflector with two different values.

```yaml
- {id: ibgp-hub-s1, protocol: ibgp, endpoints: ["hub:lo0", "s1:lo0"], attrs: {rr-client: {hub: true}}}   # s1 is a client of hub
```

Not modeled: communities, MED,
summarisation of learned routes, areas, route maps beyond these matches and
sets.

The [consistency checks](#consistency-checks) read the AS numbers and router
IDs from the enabled protocols (iBGP or eBGP follows from the two local AS
numbers; duplicate router IDs are looked for per protocol domain) and
report a protocol that a device's relations use but that it does not
enable, and one enabled but used by no relation. The path tracer and the
failure analysis use only the protocols a device enables: a routing
adjacency forms only between devices that both enable its protocol. The
diagram writes the router ID and the AS number only where they apply.

### Ports and port ranges

One grammar everywhere a file writes a port. A **port** is a number from
**1 to 65535** (leading zeros are allowed). A **range** is `low-high`, low
not above high, with or without spaces around the dash (`8000-8080`,
`8000 - 8080`). Port `0` and numbers above 65535 are not ports.

| Where | Written as | What else |
|---|---|---|
| a network policy's `sport` and `dport` | a comma-separated list: `"443"`, `"80, 443"`, `"8000-8080"` | with `proto: tcp` or `udp` |
| a domain-separation rule's `ports` | the same list, or `any` | with `protocol: tcp` or `udp` |
| the simulation attribute `listening` | entries with a transport, comma- or space-separated: `tcp/443`, `udp/5000-5010`, `icmp`, `any`, or `none` | the transport is written before a slash; no spaces inside an entry |

**A bad part** is a part that is no port or range (`web`), a number outside
1–65535 (`70000`, `0`) or a reversed range (`90-80`). A bad part matches
nothing, in the static analysis (Analyze and Trace path) and in
the simulation alike; the other parts of its list still match. A range with
one bad end (`100-70000`) is bad as a whole: it does not match the ports
below the bad end. What validation says about it:

* a policy rule's `sport` / `dport`: an **error** that names the part (as
  before);
* a separation rule's `ports`: a part that is no port or range is an
  **error** (as before); a number outside 1–65535 or a reversed range is a
  **warning** that names the rule and the part, and the file still loads;
* `listening`: an **error** that names the entry (as before).

### Rulesets: the ACL / firewall policy and the NAT rules

A router, a switch (Layer 2 or Layer 3) or a firewall carries its filter
rules, and a device that routes its NAT rules, in the model, as two ordered lists of its own beside the feature
blocks: `communication_matrix` (ACL and firewall rules) and `nat_rules`.
The feature blocks say whether the feature is on and how it is bound:
`policy:` for the ACL / firewall, `services.nat` for NAT. Disabling a
feature keeps its rows. Drawing a relation never creates a row. One engine
evaluates the communication matrix for Trace path, the communication checks
and the simulation (see *What is evaluated* below); a Security gateway's
Domain separation stays its own (a `policy:` or rows there are an error).

```yaml
- id: edge-fw
  type: firewall
  interfaces: [{id: lan, ip: 10.1.0.1/24}, {id: dmz, ip: 10.9.0.1/24}, {id: wan, ip: 203.0.113.2/30}]
  services:
    nat: {enabled: true}
  policy:
    enabled: true                       # true | false; omitted: not stated (its traffic is not evaluated)
    default_action: deny                # required unless enabled: false: deny (an allowlist) or allow (a denylist); never assumed
    stateful: true                      # optional; without it a firewall keeps sessions, a router is stateless
    zones:
      - {name: inside, interfaces: [lan]}
    filter_groups:                      # where rows apply: an interface, a zone or ANY, in or out
      - {name: from-inside, bind: [{at: inside, dir: in}]}
  communication_matrix:                 # in order: the first row that decides wins
    - {id: cm-1, s-host: lan, s-ip: 10.1.0.0/24, s-port: ANY, d-host: web, d-ip: 10.9.0.10/32, d-port: "443",
       p-type: TCP, dir: UNI, action: ACCEPT, ingress: inside, egress: dmz, description: web access,
       filter-group: from-inside, source: ticket 4711}
  nat_rules:                            # in order: the first that matches translates
    - {id: nat-1, nat-type: SNAT, s-host: lan, d-host: ANY, translation-ip: 203.0.113.2, p-type: "TCP,UDP", network-interface: lan}
    - {id: nat-2, nat-type: DNAT, s-host: ANY, d-host: web, nat-ip: 203.0.113.2, translation-ip: 10.9.0.10,
       p-type: TCP, nat-port: 443, translation-port: 443, network-interface: dmz}
```

**Field contract.** The rows' keys are the contract's field ids, exactly
as written here (hyphens and the capital `C` of `Comment` included; the
misspelt `bandwith` too): the same ids are the CSV and XLSX column headers
and the device export's keys. Enumerated values are closed lists, read in
any case and written in the contract's spelling. Besides the fields a row
has its `id` and, optionally, `relation` (the relation it serves; never
matched). The legend (from `src/model/ruleset.ts`, which the editor's
tooltips and the spreadsheet's legend sheet also show):

| Field | What it means | Values | Empty |
|---|---|---|---|
| `s-host` | Name of the source: a device, interface or network of the model (kept as a link, renamed with it) or a free label | text | warns |
| `s-ip` | Source address range the rule applies to | CIDR such as 10.1.0.0/24 or 10.1.0.5/32, or ANY | warns |
| `s-port` | Source port(s); clients usually use ANY | ANY, 443, a list 80,443, a range 1024-65535 | warns |
| `d-host` | Name of the destination, as s-host | text | warns |
| `d-ip` | Destination address range | as s-ip | warns |
| `d-port` | Destination port(s): the service, e.g. 443 for HTTPS | as s-port | warns |
| `p-type` | IP protocol of the traffic. IPV4/IPV6 mean every protocol of that IP version | TCP, UDP, ICMP, IPV4, IPV6, PIM, IGMP, GRE, AH, ESP, OSPF, SCTP | warns |
| `p-option-type` | ICMP: the ICMP type, e.g. 8 = echo request. IPV6: an extension header the packet carries, by its Next Header number (0 hop-by-hop, 43 routing, 44 fragment, 60 destination options) | ANY or 0–255 | warns for ICMP; for IPV6 no extension-header condition; stays empty otherwise |
| `p-option-code` | ICMP: the code within the type. IPV6 with p-option-type 43: the routing header type, e.g. 0 = RH0 | ANY or 0–255 | warns for ICMP; for IPV6 no routing-type condition; stays empty otherwise |
| `dir` | Who may open the connection. UNI: the source opens, replies pass on a stateful device. BI: either side opens. MC: a multicast flow (UDP to a group address). BC: a broadcast flow. MC and BC are labels for reading and filtering | UNI, BI, MC, BC | warns |
| `action` | What the device does with matching traffic. ACCEPT lets it through. DENY drops it silently. REJECT refuses it with a TCP reset or ICMP unreachable. The _LOG forms do the same and log it. DENY_REDIRECT sends it out of the egress port instead of its normal route. INSPECT lets it through for further inspection, if the device supports it. LOG_ONLY logs it and leaves the decision to the next rule | ACCEPT, ACCEPT_LOG, DENY, DENY_LOG, DENY_REDIRECT, REJECT, REJECT_LOG, INSPECT, LOG_ONLY | warns |
| `ingress` | Where the traffic enters this device: an interface or a zone. A filter group goes into filter-group | an interface, a zone, ANY, or an IPsec peer as ipsec:partner-b (what came through its tunnel) | warns |
| `egress` | Where the traffic leaves this device: an interface or a zone. For DENY_REDIRECT: the physical port it is sent out of | an interface, a zone or ANY; a physical port for DENY_REDIRECT | warns |
| `description` | Short purpose of the rule, e.g. "web access to the shop" | text | warns |
| `priority` | Business importance of the flow. Not the evaluation order: the row order is | LOW, MEDIUM, HIGH, INTEGRATION, DENY, LOG_DENY | allowed |
| `filter-group` | The device's filter group (policy.filter_groups) this row belongs to, never a zone: zones go into ingress and egress. The group's bindings say on which interface or zone, and in which direction, it applies | a filter group of this device | warns |
| `bandwith` | Expected bandwidth of the flow, for planning; not enforced | number ≥ 0, Mbit/s | allowed |
| `max-latency` | Highest acceptable latency of the flow, for planning; not enforced | number ≥ 0, ms | allowed |
| `source` | Where the communication is documented, e.g. a ticket, a document or a page; free text | text | warns |
| `Comment` | Free remark | text | allowed |

| Field | What it means | Values | Empty |
|---|---|---|---|
| `nat-type` | DNAT changes the destination: publishes an inside service at an outside address. SNAT changes the source: hides inside hosts behind an outside address. NO_NAT exempts: what it matches is not translated, and no later row is tried | DNAT, SNAT, NO_NAT | warns |
| `s-host` | The original source (SNAT: the inside hosts or network being translated; NO_NAT: whose traffic is not) | text, or a model reference; for NO_NAT also a network such as 10.1.0.0/16 | warns |
| `d-host` | The original destination (DNAT: the published service; NO_NAT: towards which nothing is translated) | text, or a model reference; for NO_NAT also a network such as 10.3.0.0/16, or ANY | warns |
| `nat-ip` | The original IP address to be translated, e.g. 203.0.113.5: the source IP for SNAT, the destination IP for DNAT. A destination NAT rule matches what comes in through the interface whose own network holds this address | one IPv4 address | warns |
| `translation-ip` | The address after translation: for DNAT the inside server, for SNAT the outside address. A source NAT rule translates what leaves through the interface whose own network holds this address. SNAT may name an interface of the device instead: its address then counts (masquerade) | one IPv4 address; for SNAT also an interface | warns |
| `p-type` | Protocol of the translated traffic. TCP,UDP translates both with one rule, ANY every protocol (the ports then stay empty) | TCP, UDP, TCP,UDP or ANY | warns; such a rule isn't simulated |
| `nat-port` | Original destination port | 1–65535 | warns |
| `translation-port` | Port after translation | 1–65535 | warns |
| `network-interface` | The inbound interface for SNAT rules, on this device, e.g. eth0. For DNAT rules the outbound interface, optional: routing decides it | an interface of this device | warns for SNAT; may stay empty for DNAT |
| `Comment` | Free remark | text | allowed |

**Empty is not ANY.** Only `priority`, `bandwith`, `max-latency` and
`Comment` may be empty. Every other empty field is a warning asking for it;
a field that does not apply stays empty without one (`p-option-*` outside
ICMP; ports outside TCP, UDP and SCTP; `nat-port` and `translation-port` of
a source NAT rule, and its `nat-ip` when `s-host` names a network). A row
with an empty matching field is not evaluated (not simulated). Cells:
`s-ip` and `d-ip` are a CIDR with its prefix length or `ANY` (a bare
address, a list or a range is an error; a prefix with host bits set is kept
as written, with a warning); ports are `ANY`, one port, a comma list or one
ascending range (never a list and a range together; -1, 0, 65536, decimals,
reversed ranges and empty items are errors); `nat-ip` and `translation-ip`
are one IPv4 address; `nat-port` and `translation-port` one port 1–65535;
`p-option-type` and `-code` `ANY` or 0–255. `ingress` and `egress` name an
interface or a zone of the device, or `ANY` (a zone may not have the name of
an interface); `filter-group` a group of its policy; `network-interface` an
interface of the device. Invalid values are never changed to `ANY`, 0 or a
default. `description`, `source`, `Comment` and a host name that is no object
of the model are free text: a line break, a control or text-direction
character, or what looks like a secret is a warning (which never quotes the
text), and the [device configuration](DEVICE-CONFIG.md#texts) leaves that
text out. It changes nothing in the evaluation.

**Ids.** Each row has an `id`: `cm-<n>` in the communication matrix,
`nat-<n>` in the NAT rules, unique in the model. A new row gets one more
than the highest number of its prefix in the whole model, so ids never
depend on a row's position: reordering keeps them, a duplicated row or
device gets new ones. A missing or duplicated id is an error; the editor's
*Assign missing ids* gives them (one undo step).

**`enabled`.** `true`: the feature is applied. `false`: the device filters
(translates) nothing, and its rows are kept and validated. Omitted: not
stated — a warning, and the device's traffic is not evaluated (its NAT rules
not simulated). A firewall without a `policy:` is not evaluated either: no
traffic is permitted because of a relation.

**What is evaluated** (static analysis and simulation alike):

| Evaluated | How |
|---|---|
| `s-ip`, `d-ip` | the addresses (CIDR or ANY); `s-host` and `d-host` are names, never matched |
| `s-port`, `d-port` | TCP, UDP (and SCTP). The client chooses its source port at run time, so a row by `s-port` is decided by Trace path only when a **Source port** is given there (1–65535, TCP and UDP): the request from it, and the answer back to it, also through a source NAT and a port forward. Without one the row stays undecided; the simulation decides it per packet |
| `p-type` | TCP, UDP, ICMP (with `p-option-type` and `-code`; a trace's ICMP is an echo request), IPV4 / IPV6 (every protocol of that IP version), the others by their protocol number (PIM 103, IGMP 2, GRE 47, AH 51, ESP 50, OSPF 89, SCTP 132) |
| `ingress`, `egress`, `filter-group` | where the traffic comes in and leaves; a row applies only where its group is bound (`in`: at its way in, `out`: at its way out) |
| `dir` | UNI: the source opens (replies pass by the session on a stateful device; stateless, they need a row of their own); BI: either side opens, one row; MC and BC: labels, matched as UNI |
| `action` | ACCEPT, DENY (dropped silently), REJECT (a TCP reset or ICMP administratively prohibited), their `_LOG` forms (the same and a log line), LOG_ONLY (a log line; the next row decides), INSPECT (passed and marked: further inspection by the device is not simulated), DENY_REDIRECT (sent out of its `egress` port instead: see below) |
| order, `default_action` | the first row that decides wins; none: the default action (a firewall's `deny_action` says drop or reject) |

**DENY_REDIRECT.** What the row matches is not forwarded as the device's
routing or bridging would: it leaves by the row's `egress` — a physical
port of the device, which for this action is where the traffic goes, not a
condition it must meet — to the far end of that port's cable. The packet is
unchanged (no address or port is rewritten); it goes in a frame addressed
to the far end's interface (its MAC), so the far end takes it as any frame
addressed to it: delivered when the destination address is its own, routed
on by its own table when it routes, else it ends there. On a stateful
device the redirected flow keeps its session: its later packets in the
same direction are redirected too, and its replies pass back. A port
without a cable or down, or a far end without an address of the packet's
family on that cable, stops the traffic at the redirecting device (the
simulation says so in the log; the consistency check `redirect-port` warns
about the model). Trace path follows the same way, from the redirect port's
far end.

**IPv6 extension headers.** For `p-type: IPV6`, `p-option-type` names an
extension header the packet must carry, by its Next Header number (0
hop-by-hop options, 43 routing, 44 fragment, 60 destination options; 50 ESP
and 51 AH too), and with 43 `p-option-code` the routing header's type (0:
RH0, deprecated by RFC 5095). Both may stay empty or be ANY: no
extension-header condition, as before. The simulation's packets carry their
header chain (a fragment its fragment header), so it decides such a row per
packet; Trace path and the checks know no packet's headers and leave it
undecided ("decides by an IPv6 extension header"), never allowed.

**ICMP codes follow their type.** For `p-type: ICMP`, a numeric
`p-option-code` must be one of the codes IANA assigns to the numeric
`p-option-type` (8 echo request: only 0; 3 destination unreachable: 0–15;
11 time exceeded: 0 and 1 …); with `p-option-type` ANY or empty, the code can
only be ANY. Anything else is an error of the row (it is still evaluated as
written, and matches no real message). A type NetAtlas has no table for (an
unassigned number, or an ICMPv6 number such as 128) takes any code 0–255; the
codes 0–10 are accepted under type 4 too, ICMPv6's parameter problem.

Not evaluated: a row with an empty or invalid matching field or an unknown
reference. Such a row is never skipped
when it might match: the decision is **not evaluated** — the simulation
passes the traffic and marks it, Trace path and the checks say
indeterminate. Reached is not allowed. `priority` (not the order),
`bandwith` (Mbit/s) and `max-latency` (ms) are planning information, never
enforced; `description`, `source` and `Comment` are text. Routed multicast
is decided by the rows like routed unicast, at a router, a Layer 3 switch
and a firewall: each copy at the interface it leaves by. (A firewall's
`multicast_passthrough` counts only while no policy is enabled, with a
warning.) What is scoped
to the link (224.0.0.0/24, ff02::/16, fe80::/10) is not decided by the
rows, and an ICMP error about a session's packet belongs to that session.
A router's or Layer 3 switch's policy applies to what it routes; a
transparent firewall's to what it bridges. A **Layer 2 switch's** policy
decides the IP packets it bridges between its ports: its ports (or zones
of them, or ANY) are the rows' `ingress` and `egress`, and a filter group
binds to ports. Non-IP frames (ARP, STP, LLDP …) are not decided by the
rows. A switch is stateless unless `stateful: true` is written (the
Inspector's *Stateful* toggle), so a UNI row's answers need a row of their
own, or `dir: BI`. A REJECT on a Layer 2 switch drops (it has no address on
the way to answer from: the simulation says so). `nat_rules` on a Layer 2
switch are an error: it translates nothing.

**The host list (`hosts`).** An optional top-level list names the hosts
the rules of every device share, each with one address or prefix:

```yaml
hosts:
  - {name: WEB01, ip: 10.1.0.10, description: Web server}
  - {name: Staff, ip: 10.20.0.0/24}
  - {name: WEB02, ip: 10.1.0.11, aliases: [www, mail]}
```

| Key | Meaning |
|---|---|
| `name` | required: the text a rule's `s-host` / `d-host` writes; unique ignoring case; not `ANY` |
| `ip` | required: one IPv4 or IPv6 address (a host) or a prefix; a rule's address cell writes a bare address with /32 or /128 |
| `aliases` | optional list (at most 32): other names of the same host, kept on purpose; each follows the rules of `name`, and names and aliases together are unique ignoring case |
| `description` | optional text |

A row's host cell is compared with the list, as a warning, never an error:
written exactly as listed, its address cell (`s-ip`, `d-ip`; in a NAT row
the `nat-ip` beside a SNAT row's `s-host` and the `translation-ip` beside a
DNAT row's `d-host`, the inside server) must hold the list's address, or
the warning names it ("WEB01 is 10.1.0.10 in the host list"); written in another case, the warning names the list's spelling ("The host
list writes WEB01"); not listed but written in another case by other rules,
the warning names theirs ("Written WEB01 in 3 other rules"). An empty, ANY
or invalid address cell is not compared, and a name that is a model id
stays a reference to that object. A cell that writes an alias counts as
listed: its address is compared with the host's. The list changes no
evaluation: a row matches its addresses as written.

Two names for one address are reported once per address
(`host-address-shared`, a consistency check). The names of the list, of every
device's rules and of the model objects used in the cells are compared.
`10.0.0.5` and `10.0.0.5/32` are one address, and so are two spellings of an
IPv6 address; a prefix is only the same as the same prefix. Names that differ
only in case are one name, and the `aliases` of a host are never reported.

The ruleset editor changes the host list together with the rules: Apply writes
both as one undo step, with the renames in other devices' rules. It also adds
the hosts that only the rules name when their address is clear: exactly one
valid address stands beside the name.

**Filter-group kinds.** A filter group may say which traffic its rows
filter with `kind`. Its name stays free, and a row's `filter-group` names it
as before. A group without a `kind` is a transit group bound to interfaces
or zones, exactly as before kinds.

| `kind` | Filters | Binding (`bind: [{at, dir}]`) | On |
|---|---|---|---|
| `global` | all IP traffic the switch bridges | none | Layer 2 and Layer 3 switches |
| `vlan` | IP traffic in the listed VLANs (bridged, or routed through an SVI) | a VLAN or range (`"20"`, `"20-29"`), `dir` | Layer 2 and Layer 3 switches |
| `port` | IP traffic the switch bridges at the listed ports | a port or zone, `dir` | Layer 2 and Layer 3 switches |
| `forward` | transit traffic the device routes | optional: an interface or zone, `dir` (none: everywhere) | routers, firewalls, Layer 3 switches |
| `input`, `control-plane` | IP traffic to the device itself (ping, SSH, SNMP, routing protocols); the two names mean the same | optional: the interface it arrives on | every device with a policy |
| `output` | IP traffic the device sends itself | optional: the interface it leaves by | routers, firewalls, Layer 3 switches |

`dir` is `in` (entering there), `out` (leaving there) or `both`. It is
required on a binding of a transit group (a binding without it warns and
matches nothing) and implied for `input` and `output`. A binding is free
text: one that names no port, interface, zone or VLAN of the device matches
nothing (the check `filter-binding-unknown`, an info), and a group none of
whose bindings names anything filters nothing (the check
`filter-group-nothing`, a warning; the device export lists it).

Each packet is one kind of traffic: transit, to the device or from it. The
rows of the groups that fit that traffic and its binding are evaluated in
the matrix's order, and the first that decides wins; a row without a group
filters transit traffic, as before. Transit traffic that no row decides
takes the policy's `default_action`. Traffic to or from the device is
filtered only when a group of its kind holds it, and then takes **that
group's own `default_action`** (required on `input`, `control-plane` and
`output` groups, an error on any other). So a model without such groups
behaves exactly as before, and an input group that admits no routing
protocol breaks the device's adjacencies, as on real equipment: nothing
scoped to the link is exempt there. A firewall or router whose policy is on
and has no such group leaves its own services open (the check
`firewall-device-unfiltered`, a warning). The simulation and Trace path apply
every kind; a Layer 3 switch's `global`, `vlan` and `port` groups decide
what it bridges, its `forward` and ungrouped rows what it routes.

```yaml
  policy:
    enabled: true
    default_action: allow
    filter_groups:
      - {name: mgmt-in, kind: input, default_action: deny, bind: [{at: mgmt}]}
      - {name: guests, kind: vlan, bind: [{at: "20", dir: in}]}
```

**NAT rules.** `services.nat` says whether NAT is `enabled`; where a row
applies follows from its addresses. A `SNAT` row translates traffic that
comes in on its `network-interface` and leaves through the interface whose
own IPv4 network holds its `translation-ip`, from its `nat-ip` (one address, ports kept)
or from the network its `s-host` names (many to one: PAT, ports allocated),
of its `p-type`, to `translation-ip`. A `DNAT` row forwards traffic that
comes in through the interface whose own IPv4 network holds its `nat-ip`, to
`nat-ip`, its `p-type` and `nat-port`, to `translation-ip`:`translation-port`
(its `network-interface` is the outbound interface, optional and written for
the export; routing decides the way out). The replies are translated back.
Every address of an interface counts, secondary ones too; a loopback never
does. When no interface or more than one holds the outside address, the row
gets a warning and is not simulated: nothing is guessed. A row whose inside
and outside would be the same interface gets a warning too. A row outside these
semantics (an empty or invalid field) is not simulated either, and
the simulation says so. `p-type: TCP,UDP`
translates both with one row (`UDP,TCP` is read as the same; in a `{…}`
mapping it is quoted, `"TCP,UDP"`), and `p-type: ANY` every protocol: its port
fields stay empty, and a DNAT row then forwards the whole address. Trace path notes
the source translation. It follows a port forward to the inside server: the row
comes before the device's own input rules, its forwarding rules decide the
translated traffic, and the answer has to pass the device again. Without a
service, the hop names the ports it forwards.

* **Hairpin NAT** (`services.nat.hairpin: true`). A DNAT row then also takes
  what comes in through the device's other interfaces, so a client inside
  reaches the published server at its outside address. Traffic that leaves
  through the interface it came in on gets the device's own IPv4 address there
  as its source, or the server would answer the client directly. Without it
  (the default) such traffic is for the device itself.

* **Masquerade.** A SNAT row's `translation-ip` may name an interface of the
  device instead of an address: the row translates what leaves there to the
  address the interface has at that time, one from DHCP too.
* **Exemption.** A `NO_NAT` row says what is *not* translated, for example what
  goes into a VPN: from its `s-host` (or `nat-ip`) to its `d-host` (names of the
  model, a prefix such as `10.3.0.0/16`, or `ANY`), coming in on its
  `network-interface`, and with an interface in `translation-ip` only on the way
  out there. No later SNAT row is tried, so it stands above the row it exempts
  from. The filter rules decide as always. When such a row can't be evaluated,
  what its other fields fit stays untranslated and is reported.

```yaml
nat_rules:
  - {id: nat-1, nat-type: NO_NAT, s-host: lan, d-host: 10.3.0.0/16, p-type: ANY, network-interface: lan}
  - {id: nat-2, nat-type: SNAT, s-host: lan, d-host: ANY, translation-ip: wan, p-type: ANY, network-interface: lan}
```

**What came through IPsec.** A row's `ingress` may name an IPsec peer of the
device, `ipsec:<peer>`: only what came through that peer's tunnel matches, never
the same addresses in the clear. A peer with a `tunnel` interface: what came in
there. A peer with subnets only: the model does not decrypt, so a packet between
its subnets at the interface with its `local` address is *not evaluated*, never
a match. It is no `egress` and no binding of a group; a zone with that name is an
error.

**Rules written for 0.1.12.** The rule forms of 0.1.12 are removed keys
(see the table above): `policy.default`, `policy.rules`, a firewall's
`simulation.allow` and the NAT service's `rules` are errors that name what
to write instead. Rewrite them by hand: `default: permit | deny` is
`default_action: allow | deny`; each rule is a row of the device's
`communication_matrix` (its addresses as `s-ip` / `d-ip` CIDRs, `proto` as
`p-type`, `dport` as `d-port`, `in` / `out` / zones as `ingress` /
`egress`, `permit` / `deny` as `ACCEPT` / `DENY`, the rows in a filter
group); an allow list is a policy (enabled, default deny) with a row per
service; a NAT rule is a row of `nat_rules` (PAT: a SNAT row whose `s-host`
names the inside network, one per inside interface, with `p-type: ANY`; a port
forward: a DNAT row). Incompatibilities: a firewall without a `policy:` no
longer permits the traffic of the model's relations through it (it is not
evaluated: *Propose rows from relations…* below proposes rows for that
traffic); a NAT row translates the protocols its `p-type` names (`ANY`: every
protocol, as a source NAT rule of 0.1.12 did); the firewall's simulation
attribute `default_action` (drop / reject) is now `deny_action`.

**Propose rows from relations…** (Edit → a firewall without a policy → its
*ACL / firewall policy* card) proposes the rows that would permit what the
model's relations carry through the device: one BI row per pair of a
relation's devices whose traced path crosses it, with the relation's
ports, the device's interfaces on the way and `relation:`. A host that
takes its address at runtime is traced in a private simulation of the model
(60 s, deterministic; nothing of it is kept) and named by its network, to
review; a pair that can't be traced is listed, never guessed. The ticked
rows are added — the device gets a policy (enabled, default deny) — in one
undo step. Nothing is added by itself: drawing a relation never creates a
row.

### Device types

| Display name | `type` | Kinds (`kind`) | Modes (`mode`) | What it does |
|---|---|---|---|---|
| Router | `router` | `router`, `cpe`, `sd_wan`, `cloud_gateway`★, `other` | | routes between its interfaces |
| Switch | `switch` | `campus`, `data_center`, `industrial`, `other` | | bridges by VLAN; with `layer3: true` also routes; with `unmanaged: true` forwards every frame as it came |
| Firewall | `firewall` | `ngfw`, `utm`, `cloud_firewall`, `other` | `routed`, `transparent` | routes with its policy; transparent: bridges its data ports with its policy |
| Access point | `ap` | `indoor`, `outdoor`, `mesh`, `bridge`, `other` | `standalone`, `controller` | bridges its wireless side to its wired side (Wireless access) |
| Load balancer | `load_balancer` | `hardware`, `virtual`, `other` | | routes; ends client connections and passes them to its pool |
| Proxy | `proxy` | `hardware`, `virtual`, `other` | | a host; ends client connections and opens its own, as a [forward or reverse proxy](#proxies) |
| Wireless LAN controller | `wireless_controller` | `hardware`, `virtual`, `other` | | a host; controls the access points that name it (Wireless controller) |
| Modem | `modem` | `dsl`, `cable`, `fiber_ont` (fiber ONT), `mobile` (LTE / 5G), `other` | | passes traffic between its paired ports: the access line and the router behind it (bridge mode) |
| Network TAP | `tap` | `passive`, `active`, `other` | | passes traffic between its paired ports and copies it to its monitor ports |
| Media converter | `media_converter` | `copper_fiber`, `fiber_mode` (multimode to single-mode), `other` | | passes traffic between its paired ports |
| Repeater | `repeater` | `copper`, `fiber`, `other` | | passes traffic between its paired ports |
| Patch panel | `patch_panel` | `copper`, `fiber`, `wall_outlet`, `splice_box`, `other` | | joins the front and the back of each port, without power |
| IDS/IPS | `ids_ips` | `appliance`, `virtual`, `other` | `inline`, `passive` | inline: passes traffic between its paired ports, may drop it; passive: receives copies, forwards nothing |
| VPN gateway | `vpn_gateway` | `hardware`, `virtual`, `remote_access`, `other` | | ends its VPNs; forwards only to and from them |
| Security gateway | `security_gateway` | `cross_domain`, `red_black`, `it_ot`, `other` | | transfers between exactly two domains only what its policy permits, the way its implementation does it |
| Server | `server` | `physical`, `appliance`, `other` | | a host; may run DHCP, DNS, a hypervisor, a container engine |
| Virtual machine | `vm` | `general`, `virtual_appliance`, `other` | | a guest of a hypervisor (or a cloud instance); with `layer3: true` routes |
| Container | `container` | `application`, `infrastructure`, `other` | | a guest of a container engine (or a cloud instance) |
| Storage | `storage` | `nas`, `san`, `backup`, `other` | | a host |
| Endpoint | `endpoint` | `pc`, `mobile`★, `printer`★, `camera`★, `voip`★, `iot`★, `media`★, `plc`★, `hmi`★, `other` | | a host; sends test traffic |
| Cloud | `cloud` | `internet`, `carrier`, `mpls`, `mobile`★, `other` | | an external network crossed as one opaque Layer 3 hop |
| System | `system` | `other` | | what its [purpose](#system-purposes) says (required) |
| Controller | `controller` | `plc`★, `motion`★, `microcontroller`★, `fpga`★, `embedded`★ (single-board computer), `daq`★, `safety`, `robot`, `other` | | [equipment](#equipment-types) |
| Drive | `drive` | `stepper`★, `servo`★, `frequency_inverter`★ (VFD), `piezo`, `valve`, `other` | | equipment |
| Actuator | `actuator` | `motor`★, `linear_stage`★, `rotation_stage`★, `goniometer`, `valve`★, `pump`, `shutter`, `gripper`, `heater`, `other` | | equipment |
| Sensor | `sensor` | `temperature`★, `pressure`★, `position`★, `limit_switch`★, `gnss_antenna`★, `flow`, `level`, `force`, `vibration`, `humidity`, `current`, `voltage`, `light`, `other` | | equipment |
| Detector | `detector` | `photodiode`★, `pmt`, `camera`★, `spectrometer`★, `particle`★, `other` | | equipment |
| Instrument | `instrument` | `oscilloscope`★, `multimeter`★, `signal_generator`★, `spectrum_analyzer`★, `network_analyzer`, `logic_analyzer`, `lock_in`, `power_meter`, `counter`, `other` | | equipment |
| Source | `source` | `laser`★, `light`★, `xray`, `rf`, `other` | | equipment |
| Power | `power` | `power_supply`★, `ups`★, `pdu`★, `battery`★, `converter`, `other` | | equipment |
| I/O module | `io_module` | `digital_io`★, `analog_io`★, `fieldbus_coupler`★, `remote_io`, `adc_dac`, `other` | | equipment |
| Adapter | `adapter` | `usb_serial`★, `usb_gpib`★, `can`★, `protocol_converter`★, `level_shifter`, `other` | | equipment |
| Connection box | `connection_box` | `breakout`★, `junction`★, `terminal_block`, `feedthrough`, `patch`, `other` | | equipment |
| Component | `component` | `other` (required, with `kind_label`) | | equipment: anything else, named by its kind |
| GNSS receiver | `gnss_receiver` | `timing`, `navigation`, `other` | | equipment: receives satellites and gives time or position ([Satellite time and position](#satellite-time-and-position-gnss)); may run PTP and NTP itself |
| *(no type)* | | | | unknown: drawn generic, routes nothing |

★ the kind has an icon of its own. Every type has its own icon; the display
name (with the switch's layer, the mode, a System's purpose and the kind:
"Firewall · Transparent · NGFW") appears in the diagram subtitle, the
details, tooltips, the legend and the editor. The error for any other value
suggests the closest type (`Router` → `router`, `load-balancer` →
`load_balancer`), names the type of what it describes (`stepper_driver` →
`drive` of kind `stepper`, `psu` → `power`, `scope` → `instrument`, `daq`
→ `controller` or `io_module`, `camera` → `detector` or `endpoint`) or
lists all of them.

#### Equipment types

The thirteen types from Controller to GNSS receiver describe the electronic and
lab systems around a network: an experiment's motion controllers, drives,
stages, sensors and detectors, a test bench's instruments, a cabinet's
power supplies and I/O. They are connected by [signal and power
interconnects](#signal-and-power-class) (and data buses) through opaque
ports; a network port is optional.

* **On the IP side** each is a host, like a server or a storage system: an
  address (or DHCP), ping, a default gateway, PTP and applications (an
  instrument's SCPI listener, a camera's stream); it forwards and routes
  nothing. It runs no DHCP, DNS or other network services; only a GNSS
  receiver may also serve NTP.
* **Opaque ports only is normal.** A device wired only by signals, power or
  a bus has no address and no cable, and that is no problem: no check,
  single-point or outage analysis warns about it; Send test lists it as
  "Non-IP ports only".
* **`opaque_transit`** is allowed on every equipment type: a PDU or a
  breakout box passes power on, a connection box a signal, an adapter or an
  I/O module data — and these two alone may convert data between
  technologies (USB to GPIB, a fieldbus to its terminal bus; see
  [transit](#transit-through-a-device-opaque_transit)).
* **Controller or endpoint?** A `controller` is automation equipment on the
  machine side (a PLC in the cabinet, a motion controller, a DAQ). An
  `endpoint` of kind `plc` or `hmi` is the same device seen from the IT
  side: an addressed host that sends test traffic. Both stay valid; choose
  `controller` when its signals and power are modelled.
* A **Component** is anything else, named by its kind: `kind: other` with
  its `kind_label` is required (`kind_label: Filter wheel`).

Equipment has rows of its own in the Physical view's Auto-arrange, below
the network's hosts, following the control hierarchy: controllers (7);
drives, I/O modules, instruments, power, adapters, connection boxes and
components (8); actuators, sensors, detectors and sources (9). A role or
`tier` places it elsewhere.

A modem, network TAP, media converter, repeater and patch panel have no
address and no settings: what they do is in their [port pairs](#port-pairs).
A patch panel's ports are a front and a back each, joined by a pair: the
editor's **+ Panel ports…** creates them (`front-1` and `back-1`, …). A modem that
routes (most home routers) is a **Router** of kind `cpe`.

There is no generic gateway type. What was written as one is converted by
what it does: a VPN gateway becomes a **VPN gateway** (`vpn_gateway`, with
its VPN gateway function); a NAT gateway a **router**; a public cloud's
gateway a **router** of kind `cloud_gateway` in its cloud group; a protocol
or OT gateway a **System** with its purpose (usually `l3_forwarder`), unless
it is a cross-domain boundary, which is a **Security gateway**. The values
`gateway` and `hypervisor` are unknown types whose errors say so. There is
no hypervisor type either: a hypervisor is a **server with the Hypervisor
service** (see [Virtualization](#virtualization-hypervisors-vms-and-containers)).

#### Kinds

A kind is optional and says what kind of its type a device is: a firewall's
`ngfw`, a switch's `industrial`, an endpoint's `plc`. It changes nothing a
device does (that is its type's, its mode's and its purpose's); some kinds
have an icon of their own. Every type offers `other` with a name of your own
in `kind_label` (required with it, an error without it); a Component has
only `other`, and must write it:

```yaml
- id: modem
  type: router
  kind: other
  kind_label: Fiber modem
```

The legend lists the types and kinds the model uses.

#### Roles

A device's `role` is its role in the network. The suggested roles, with the
row Auto-arrange gives them (0 = top):

| `role` | Name | Row |
|---|---|---|
| `border` | Border / Edge | 1 |
| `wan_edge` | WAN edge | 1 |
| `pe`, `ce`, `p` | PE, CE, P | 1 |
| `dmz` | DMZ | 2 |
| `core`, `spine` | Core, Spine | 3 |
| `distribution`, `leaf` | Distribution, Leaf | 4 |
| `access` | Access | 5 |
| `management` | Management / OOB | 6 |

Any other role of your own is allowed (letters, digits, spaces, `- _ . /`).
Without a known role a device's row follows from what it does: external
networks on top (0), then routers (1), policy, inline and separation devices
(2), switches and pass-through devices (4), wireless access (5), hosts,
guests and passive monitors (6), and [equipment](#equipment-types) in rows
7 to 9; a device without a type sits with the switches. An unknown custom role takes that row too, so the layout stays
deterministic. `tier` overrides both. Find and the command palette find a
device by its role ("core", "role spine").

#### Modes

A firewall is `routed` (the default: it routes and applies its policy to
what it forwards) or `transparent` (it bridges its data ports and applies
its policy to what passes; its data ports have no addresses, a
[management interface](#management-interfaces) may). An IDS/IPS is `inline`
(the default: traffic passes through it between its
[paired ports](#port-pairs), and it may drop what it inspects) or `passive`
(it receives copies, from a TAP or a SPAN port, and never forwards
anything). An access point is `standalone` or `controller`-managed.

#### System purposes

A System says what it does in `purpose` (required: a System without one is
an error, and does nothing):

| `purpose` | Name | What it does | Icons (`icon`) |
|---|---|---|---|
| `host` | Host | sends and receives, forwards nothing (a console server, a controller appliance, a building management system) | `system`, `console`, `controller` |
| `l2_forwarder` | Layer 2 forwarder | bridges its ports, by VLAN where its ports have VLANs (an industrial bridge, a point-to-point radio, a converter that switches) | `bridge`, `radio`, `converter` |
| `l3_forwarder` | Layer 3 forwarder | routes; may run routing protocols (a protocol gateway, a routed WAN optimizer) | `protocol_gateway`, `router` |
| `inline` | Inline | passes traffic between its paired ports, may delay or drop it, one way if a pair says so (a WAN optimizer, an inline encryptor, a simplified data diode) | `inline`, `diode` |
| `passive_monitor` | Passive monitor | receives copies, forwards nothing (a sensor, a monitoring probe) | `sensor` |
| `pass_through` | Pass-through | joins its paired ports physically, without an IP stack (a patch panel, a splice, a passive optical part) | `patch`, `tap` |
| `external_network` | External network | an opaque transit, crossed as one hop (a private carrier, a partner network) | `cloud` |

Its `kind_label` names what it is ("Industrial protocol gateway"), its
`icon` is one of its purpose's (the first when not written). A security
boundary between domains is a [Security gateway](#security-gateway),
not a System.

A **TAP** or packet broker is modelled with both of its paths: the original
traffic passes between a port pair, and the copy leaves by the pair's
`copy` ports, to a passive monitor. A receive-only passive monitor is not a
TAP: without a through path and a copy, nothing passes it.

#### Capabilities

Every module (validation, the editor, Connect, the Layer 3+ rules, the path
tracer, single points of failure, the simulation, Auto-arrange and the
helpers) decides by what a device **can do**, never by its type's name.
One resolver (`src/model/capabilities.ts`) derives it from the type, the
mode, Supports Layer 3, a System's purpose and a Security gateway's
implementation; an architecture test fails on any comparison with a type
name outside the registry and the resolver. A capability is what a device
can do, not connectivity: what actually passes still depends on its
interfaces, cables, VLANs, routes and policy.

<!-- capability-matrix:begin (generated by scripts/capability-matrix.mjs) -->
| Device | host | L2 forward | L3 forward | policy | inline (pairs) | passive copy | pass-through | external transit | hosts guests | is a guest | VPN | separation | session break | routing protocols | management ifaces |
|---|:-:|:-:|:-:|:-:|:-:|:-:|:-:|:-:|:-:|:-:|:-:|:-:|:-:|:-:|:-:|
| Router |  |  | ✓ |  |  |  |  |  |  |  |  |  |  | ✓ |  |
| Switch |  | ✓ |  |  |  |  |  |  |  |  |  |  |  |  | ✓ |
| Switch · Unmanaged |  | ✓ |  |  |  |  |  |  |  |  |  |  |  |  |  |
| Switch · Supports Layer 3 |  | ✓ | ✓ |  |  |  |  |  |  |  |  |  |  | ✓ |  |
| Firewall · Routed |  |  | ✓ | ✓ |  |  |  |  |  |  |  |  |  | ✓ | ✓ |
| Firewall · Transparent |  | ✓ |  | ✓ |  |  |  |  |  |  |  |  |  |  | ✓ |
| Access point · Standalone |  | ✓ |  |  |  |  |  |  |  |  |  |  |  |  |  |
| Access point · Controller-managed |  | ✓ |  |  |  |  |  |  |  |  |  |  |  |  |  |
| Load balancer |  |  | ✓ |  |  |  |  |  |  |  |  |  | ✓ | ✓ |  |
| Proxy | ✓ |  |  |  |  |  |  |  |  |  |  |  | ✓ |  |  |
| Wireless LAN controller | ✓ |  |  |  |  |  |  |  |  |  |  |  |  |  |  |
| Modem |  |  |  |  |  |  | ✓ |  |  |  |  |  |  |  |  |
| Network TAP |  |  |  |  |  |  | ✓ |  |  |  |  |  |  |  |  |
| Media converter |  |  |  |  |  |  | ✓ |  |  |  |  |  |  |  |  |
| Repeater |  |  |  |  |  |  | ✓ |  |  |  |  |  |  |  |  |
| Patch panel |  |  |  |  |  |  | ✓ |  |  |  |  |  |  |  |  |
| IDS/IPS · Inline |  |  |  |  | ✓ |  |  |  |  |  |  |  |  |  | ✓ |
| IDS/IPS · Passive |  |  |  |  |  | ✓ |  |  |  |  |  |  |  |  | ✓ |
| VPN gateway |  |  | ✓ |  |  |  |  |  |  |  | terminates; only via its VPN |  |  | ✓ |  |
| Security gateway (no implementation yet) |  |  |  | ✓ |  |  |  |  |  |  |  | none yet |  |  | ✓ |
| Security gateway · filtering bridge |  | ✓ |  | ✓ |  |  |  |  |  |  |  | filtering bridge |  |  | ✓ |
| Security gateway · filtering router |  |  | ✓ | ✓ |  |  |  |  |  |  |  | filtering router |  |  | ✓ |
| Security gateway · protocol break |  |  |  | ✓ |  |  |  |  |  |  |  | protocol break | ✓ |  | ✓ |
| Server | ✓ |  |  |  |  |  |  |  | VMs, containers |  |  |  |  |  |  |
| Virtual machine | ✓ |  |  |  |  |  |  |  | containers | vm |  |  |  |  |  |
| Virtual machine · Supports Layer 3 |  |  | ✓ |  |  |  |  |  | containers | vm |  |  |  | ✓ |  |
| Container | ✓ |  |  |  |  |  |  |  |  | container |  |  |  |  |  |
| Storage | ✓ |  |  |  |  |  |  |  |  |  |  |  |  |  |  |
| Endpoint | ✓ |  |  |  |  |  |  |  |  |  |  |  |  |  |  |
| Cloud |  |  |  |  |  |  |  | ✓ |  |  |  |  |  |  |  |
| System · Host | ✓ |  |  |  |  |  |  |  |  |  |  |  |  |  |  |
| System · Layer 2 forwarder |  | ✓ |  |  |  |  |  |  |  |  |  |  |  |  |  |
| System · Layer 3 forwarder |  |  | ✓ |  |  |  |  |  |  |  |  |  |  | ✓ |  |
| System · Inline |  |  |  |  | ✓ |  |  |  |  |  |  |  |  |  |  |
| System · Passive monitor |  |  |  |  |  | ✓ |  |  |  |  |  |  |  |  | ✓ |
| System · Pass-through |  |  |  |  |  |  | ✓ |  |  |  |  |  |  |  |  |
| System · External network |  |  |  |  |  |  |  | ✓ |  |  |  |  |  |  |  |
| Controller | ✓ |  |  |  |  |  |  |  |  |  |  |  |  |  |  |
| Drive | ✓ |  |  |  |  |  |  |  |  |  |  |  |  |  |  |
| Actuator | ✓ |  |  |  |  |  |  |  |  |  |  |  |  |  |  |
| Sensor | ✓ |  |  |  |  |  |  |  |  |  |  |  |  |  |  |
| Detector | ✓ |  |  |  |  |  |  |  |  |  |  |  |  |  |  |
| Instrument | ✓ |  |  |  |  |  |  |  |  |  |  |  |  |  |  |
| Source | ✓ |  |  |  |  |  |  |  |  |  |  |  |  |  |  |
| Power | ✓ |  |  |  |  |  |  |  |  |  |  |  |  |  |  |
| I/O module | ✓ |  |  |  |  |  |  |  |  |  |  |  |  |  |  |
| Adapter | ✓ |  |  |  |  |  |  |  |  |  |  |  |  |  |  |
| Connection box | ✓ |  |  |  |  |  |  |  |  |  |  |  |  |  |  |
| Component | ✓ |  |  |  |  |  |  |  |  |  |  |  |  |  |  |
| GNSS receiver | ✓ |  |  |  |  |  |  |  |  |  |  |  |  |  |  |
<!-- capability-matrix:end -->

*host*: an end system with an IP stack that forwards nothing; *L2/L3
forward*: bridges / routes between its interfaces; *policy*: applies a
policy to what it forwards; *inline*: passes traffic only between paired
ports; *passive copy*: receives copies only; *pass-through*: joins paired
ports without an IP stack; *external transit*: an opaque network crossed as
one hop; *session break*: ends connections and starts its own (a load
balancer, a protocol break); *routing protocols*: may run OSPF, BGP and the
others.

#### Proxies

A proxy never forwards packets. It ends a client's TCP connection and opens
one of its own. The device type **Proxy** has this built in; a server, VM,
container or routed firewall can run it as a service with the same keys.

```yaml
- id: web-proxy                 # forward: the clients reach out through it
  type: proxy
  services:
    proxy:
      mode: forward
      listener: 3128
      clients: [pc1, pc2]       # devices that use it
      allowed:                  # optional: nothing else is opened
        - {destination: any, port: 443}
        - {destination: 203.0.113.0/24}
      upstream: 10.0.9.5        # optional: a parent proxy
      upstream_port: 8080
- id: rproxy                    # reverse: it stands in front of servers
  type: proxy
  services:
    proxy:
      mode: reverse
      published:
        - {name: Web shop, port: 443, servers: [web1, web2], server_port: 8443}
```

* **Forward.** A connection of one of its `clients` to TCP port 80 or 443
  goes to the proxy's listener instead. The proxy then connects to the
  address that was asked for, or to its parent. A client's other ports, and
  devices that are not in `clients`, go directly. If several proxies name a
  client, the first by id serves it.
* **Allowed destinations.** Without `allowed`, a forward proxy opens every
  destination. With it, only what a row names: an address, a network or
  `any`, and optionally one port. The proxy answers anything else with an
  error, and the client's test fails with it.
* **Reverse.** Each published service leads from one port to its `servers`,
  one after the other. Servers that are off are left out. `server_port` is
  the published port when it is not written. The older form, one `listener`
  with one `upstream` address, still works.

The communication check (Trace path) and the simulation decide this in the
same way. The check shows both connections: the client's to the proxy, and the
proxy's own.

#### Port pairs

An inline device (an inline IDS/IPS, an inline System) and a pass-through
System pass traffic only between paired ports; `port_pairs` is required on
them and an error elsewhere:

```yaml
port_pairs:
  - {a: net-a, b: net-b, copy: [mon]}     # both ways; a copy of what passes to mon
  - {a: in2, b: out2, direction: a_to_b}  # one way: from in2 to out2 only
```

`a` and `b` are two different physical interfaces of the device, each in
one pair; `copy` lists monitor ports that get a copy of what passes and send
nothing back. The tracer and the simulation keep to the pairs (a frame from
an unpaired port, or from `b` of a one-way pair, ends there, and says so);
a TAP's copy is noted on the trace and arrives at the monitor in the
simulation. The physical view writes "pair 1", "copy of pair 1" under the
ports.

#### Management interfaces

`management` lists a device's management interfaces: they are its own (an
address, SSH, SNMP), never forwarded, in no domain and in no port pair.
Firewalls, IDS/IPS, Security gateways, passive monitors and switches may have
them; on a switch it is its **out-of-band port**: a physical port without VLANs
and outside every aggregate, with an address and a VRF of its own, never
switched. A transparent firewall's and a filtering bridge's management
interface is the only one with an address. The physical view writes
"management" under the port.

#### VPN gateway

A VPN gateway (`vpn_gateway`) ends VPNs. Its **VPN gateway** function is
built in and required (`services: {vpn: …}`); nothing of it is chosen for
you:

| Key | Required | Description |
|---|---|---|
| `operation` | yes | `site_to_site` (tunnels to fixed peers) or `remote_access` (clients connect to it) |
| `technology` | yes | `ipsec` (IKEv2), `wireguard` or `openvpn`; any other is reported as not supported |
| `tunnels` | site to site | its tunnel interfaces (logical interfaces of type `tunnel`), each with its `source` (the local end) and `destination` (the peer) |
| `listener` | remote access | the interface its clients connect to (with an address) |
| `pool` | remote access | the clients' addresses, a prefix (`10.250.0.0/24`); no fixed peer |
| `protected` | yes | the networks behind it its VPN reaches: network ids or prefixes |

The keys of the other operation are errors. A VPN gateway **forwards only
to and from its VPN**: traffic in or out of one of its tunnels, or to and
from its remote-access pool; anything else between its interfaces is
refused, in the path tracer and in the simulation ("hq-vpn is a VPN
Gateway: it forwards only to and from its VPN"). Its tunnels behave as any
tunnel does (IKE, ESP, the encapsulation, the underlay and the
decapsulation in the trace and the simulation). It may run NTP
(`services.ntp`) and give the devices behind it the time: what it asks and
answers itself is not forwarded. A VPN is not a separation:
it protects traffic on its way, it does not decide what may cross between
domains.

##### NAT traversal

There is no key for it: where a NAT is between the two ends of an IPsec
tunnel, IKE finds it and both ends use it (RFC 7296 §2.23, RFC 3948). A NAT
is a source NAT row that translates the first IKE packet, or a port forward
that takes it. IKE_SA_INIT goes from and to UDP 500; everything after it,
ESP too, goes from and to UDP 4500. So:

* the rules of the devices on the way need **UDP 500 and 4500**, and no row
  for ESP. Without a NAT they need UDP 500 and ESP (`p-type: ESP`);
* a gateway that is behind the NAT and does not open the tunnel itself needs
  port forwards of **both** ports (or one row with `p-type: ANY`);
* several gateways or clients behind one NAT address can have tunnels to one
  gateway: their ports tell them apart. Each needs a tunnel interface of its
  own there;
* each packet is 8 bytes larger, so less fits (see *Encapsulation
  sizes* below the table of checks).

##### VPN parameters

What the configuration of a VPN needs beyond that, for any device that runs
one (a VPN gateway, a router, a firewall, a server). The block is optional
and named after the technology: `wireguard:` or `ipsec:` (OpenVPN has none
yet). Without it nothing changes. Once it is written, what a configuration
needs and the block does not state is a warning at its key and is listed by
the [device configuration](DEVICE-CONFIG.md); **nothing is assumed**. The block of
another technology is an error. A rule's `ingress` can name an IPsec peer
([rulesets](#rulesets-the-acl--firewall-policy-and-the-nat-rules)).

**Settings of the two ends that don't agree.** Where a tunnel relation joins
two devices that both write such a block, their settings are compared. A
tunnel whose ends can't agree does not come up in the path trace or in the
simulation, with the reason, and the check `vpn-peer-mismatch` reports it:

* IPsec: `ike_version`, `encryption`, `integrity`, `dh_group`, the data's
  cipher and integrity (`esp_encryption`, `esp_integrity`; without them the
  key exchange's), `auth`, one end's `remote_id` with the other's `local_id`,
  one end's `local_subnets` with the other's `remote_subnets` (one common
  address is enough), and `initiate: respond` on both ends.
* `pfs`: with IKEv1 the tunnel does not come up. With IKEv2 it does, and ends
  when its traffic keys are to be renewed.
* WireGuard: the port in each end's `endpoint` with the `listen_port` of the
  device that has the address. One end that names the right port is enough.

What only one end writes is not compared, and neither are keys and
certificates (two references can name one secret), lifetimes and the dead
peer check. An IPsec peer is tied to the other end by its `tunnel`, or by an
address of that end in `remote`; in a relation of more than two devices only
by the address.

A device that runs **IPsec and WireGuard** names the other one as
`second_technology` (`ipsec` or `wireguard`) and writes both blocks;
`wireguard: {tunnel: wg0}` then says which of the `tunnels` is the WireGuard
interface.

Every private key, pre-shared key and certificate is a **secret reference**
(`vault:`, `env:` … as for [users](#device-settings-config_profiles-port_profiles-custom_settings-roles)), never the secret: a
literal is an error, is not kept, and no message quotes it.

`wireguard:`

| Key | Needed | Description |
|---|---|---|
| `private_key` | yes | the device's private key, a secret reference |
| `tunnel` | beside IPsec | which of the VPN's `tunnels` is the WireGuard interface |
| `address` | unless its tunnel interface has one | the WireGuard interface's addresses, with their prefix length |
| `listen_port` | remote access | the UDP port it listens on (1–65535) |
| `peers` | yes | at most 128: `name`, `public_key` (needed), `preshared_key` (a secret reference), `endpoint` (`address:port` or `name:port`; an IPv6 address in brackets; none: the peer connects to the device), `allowed_ips` (needed; prefixes), `keepalive` (seconds) |

`ipsec:` has `peers` (at most 128), each with:

| Key | Needed | Description |
|---|---|---|
| `name` | | what the connection is called here |
| `tunnel` | | the VPN's tunnel interface it protects; its source and destination are then the two peers |
| `ike_version` | yes | `2` or `1` |
| `local`, `remote` | without `tunnel` (`remote`: site to site) | this device's address; the other end's address or name |
| `auth` | yes | `psk` or `certificate` |
| `psk`, `certificate` | the one `auth` names | a secret reference |
| `ca` | | with a certificate: the authority that must have signed the peer's, a secret reference |
| `revocation` | | `crl`, `ocsp` or `off`: how a withdrawn certificate of the peer is noticed |
| `local_id`, `remote_id` | | what this device calls itself, and what the peer must: an address, a DNS name, an e-mail address or a certificate's subject (`CN=…, O=…`). Quotes, backslashes, invisible characters and a value every peer matches (`%any`, `*`, `0.0.0.0`) are errors |
| `local_subnets`, `remote_subnets` | without `tunnel` (`remote_subnets`: site to site) | the prefixes the tunnel carries |
| `encryption` | yes | `aes-256-gcm`, `aes-128-gcm`, `chacha20-poly1305`, `aes-256-cbc`, `aes-128-cbc`, `3des-cbc` |
| `integrity` | with a CBC cipher | `sha-256`, `sha-384`, `sha-512`, `sha-1` |
| `dh_group` | yes | 14, 15, 16, 19, 20, 21, 31, or the legacy 5 and 2 |
| `esp_encryption`, `esp_integrity` | `esp_integrity` with a CBC `esp_encryption` | the ciphers of the traffic, when they aren't those of the key exchange |
| `pfs` | | perfect forward secrecy: `off`, or a group as `dh_group` |
| `initiate` | | `start` (at start, and again when it closes), `traffic` (when there is traffic) or `respond` (it waits for the peer) |
| `dpd_interval`, `dpd_retries`, `dpd_action` | | the dead peer check: seconds between checks (0–3600; 0: none), unanswered ones until it is dead (1–100), and then `restart`, `clear` or `trap` (connect again when there is traffic) |
| `ike_lifetime`, `ipsec_lifetime` | | seconds (60–604800) |

```yaml
services:
  vpn:
    operation: site_to_site
    technology: wireguard
    tunnels: [wg0]
    protected: [10.1.0.0/16]
    wireguard:
      private_key: vault:vpn/hq/wg0
      listen_port: 51820
      peers:
        - name: branch-1
          public_key: xTIBA5rboUvnH4htodjb6e697QjLERt1NAB4mZqp8Dg=
          endpoint: 198.51.100.6:51820
          allowed_ips: [10.2.0.0/16]
          keepalive: 25
```

IKEv1, 3DES, SHA-1 and DH groups 2 and 5 are accepted, because devices
still run them, and reported (`vpn-weak-crypto`).

#### Security gateway

A Security gateway (`security_gateway`) is a security boundary between
**exactly two domains**: it transfers only what its policy explicitly
permits, the way its implementation does it. Its **Domain separation** is
built in and required (`services: {separation: …}`), and exists on no other
device. NetAtlas models how such a boundary behaves; it does not reproduce
a particular product or give any assurance of a real device's separation.

```yaml
services:
  separation:
    implementation: protocol_break
    domains:
      - {name: Red, interfaces: [red0]}
      - {name: Black, interfaces: [black0]}
    directions:
      - {from: Red, to: Black}
    profiles:
      - id: web
        type: https
        listen: {interface: red0, port: 443}
        forward: {address: 10.20.0.80, port: 443}
    rules:
      - id: red-web
        description: Red workstations may fetch from the Black web server
        from: Red
        to: Black
        source: 10.10.0.0/24
        destination: 10.20.0.80
        protocol: tcp
        ports: "443"
        profile: web
management: [mgmt0]
```

| Key | Required | Description |
|---|---|---|
| `implementation` | yes, no default | `filtering_bridge`: passes the permitted frames between its domains unchanged (both domains share their networks; no address in them). `filtering_router`: routes the permitted packets (each domain its own network, the gateway an address in each). `protocol_break`: nothing passes through; a permitted transfer ends at the gateway and the gateway starts a new one of its own on the other side. |
| `domains` | yes | exactly two, each with its `name` and its data `interfaces`. Any names: `Red`/`Black` are suggestions only (as are `HIGH`/`LOW`, `IT`/`OT`); NetAtlas reads no classification, trust, encryption or direction from a name or colour. An interface is in one domain at most; a management interface in none. |
| `directions` | yes | the permitted directions of transfer: `{from: A, to: B}`, one or both |
| `rules` | | the allow rules, in order (an empty list permits nothing) |
| `profiles` | protocol breaks | the transfer profiles a protocol break can model |
| `simulation` | | `transfer_delay`, `transfer_loss` (the gateway's own delay and loss per permitted transfer) |

A rule has a stable `id`, an optional `description`, its domains (`from`,
`to`), its `source` and `destination` (an address, a prefix, or `any`),
its `protocol` (`tcp`, `udp`, `icmp` or `any`), its destination `ports`
(tcp and udp: `"443"`, `"80, 443"`, `"8000-8080"` or `any`, as in [Ports and port ranges](#ports-and-port-ranges)) and, in a
protocol break, its `profile`. **Every match is written**: an empty field is
an error, never "any"; a broad match is written `any`.

How the policy decides (the same in the tracer, single points of failure
and the simulation):

1. A transfer comes in on an interface of one domain and leaves by an
   interface of the other; an interface in no domain (a management
   interface, an unassigned port) transfers nothing.
2. Its direction must be one of `directions`.
3. The rules are checked in their written order; the first whose domains,
   source, destination, protocol and ports match permits it.
4. Nothing matching: denied (the **default deny**, both ways).

A permitted transfer's **replies** come back (the TCP handshake and
answers, a DNS answer, an echo reply, an ICMP error about it): a reply is
not a transfer of its own. Starting a transfer the other way needs that
direction and a rule of its own; `directions` with both ways opens nothing
by itself. A protocol break is no physical data diode either: its replies
come back on the legs.

A **protocol break** forwards nothing. A transfer is addressed to one of
its transfer profiles' listening ports; when a rule naming the profile
permits it (its `source` matches the client, its `destination` and `ports`
the profile's `forward` address and port), the gateway ends the transfer
there (leg 1) and starts a new one of its own to the forward address (leg
2); the answer comes back on leg 2 and the gateway answers on leg 1. The
profiles NetAtlas can model:

| `type` | Transfer | Transport | Reply |
|---|---|---|---|
| `https` | HTTPS request | TCP 443 | the answer on leg 1 |
| `dns` | DNS query | UDP 53 | the answer on leg 1 |
| `syslog` | Syslog message | UDP 514 | none |

Any other type is an error ("not a transfer NetAtlas can model"), and a
profile that is incomplete transfers nothing: a limitation is reported,
never a success. Path trace (with a service, e.g. `tcp/443`) shows both
legs and their correlation; the simulation shows them in the timeline and
the packet details. A transfer that is not permitted ends at the gateway
with its reason.

In the diagram the Security gateway has its own icon; each domain-facing
port says its domain ("domain Red"), the management port "management" —
text, not colour, carries it. The Details tab lists the implementation, the
domains, the directions and the rules in order. Single points of failure
count a gateway as joining its domains only when its policy permits a
transfer, and never through its management interfaces.

Changing a device's type, mode, purpose or a Security gateway's
implementation asks first when something would no longer fit, lists it
(its kind, its built-in function, its port pairs, a protocol break's
profiles …) and what stays but is then reported (its guests, the relations
that need routing), and removes it in one undo step; nothing more
permissive takes its place and nothing new is chosen.

#### Cloud: an external network

A Cloud (`cloud`, or a System of purpose `external_network`) is a network
outside the model whose internals are not modelled: the internet, a
carrier, an MPLS / VPN service, a mobile network. It carries traffic
between its attachments as **one opaque Layer 3 hop**: an IP packet crosses
it with its TTL one lower; what has no hop left (a routing protocol's TTL-1
hellos, link-local multicast) ends at it, so routing protocols across a
Cloud run through a tunnel. Its cables' latency and loss apply; routed
multicast crosses it only with `simulation: {multicast: on}`.

#### Public cloud: regions, VPCs and VNets

A public cloud is drawn with groups of the kinds `cloud_region`, `vpc` and
`vnet`, each with its `provider`; they nest (a VPC in its region). In them
are the provider's gateways (a router of kind `cloud_gateway`), and **cloud
instances**: VMs and containers in a cloud group that have no `host` — the
provider's hosts are not modelled. A cloud instance's interfaces are its
attachments to the virtual network (physical interfaces, cabled to its
gateway or a switch of the VPC); its group is its cloud group. See
`examples/hybrid-cloud.yaml`.

### Layer 2 and Layer 3 switches

A switch is a **Layer 2 switch** unless it says `layer3: true` (or
`unmanaged: true`, see [below](#unmanaged-switches)). A Layer 2
switch forwards frames between its ports and routes nothing; it keeps a
**management address** and **static routes** (for example a default
gateway towards management). Exactly these rules apply, and validation
reports anything else on a Layer 2 switch as an error:

| A Layer 2 switch may have | It may not have (errors) |
|---|---|
| ports that are switch ports: each with its VLANs (or its aggregate's), see [Port VLANs](#port-vlans-access-trunk-routed) | a port without VLANs, a routed port (`routed: true`), an address on a port |
| addresses on **one** interface: its management interface (its one VLAN interface), or DHCP there | addresses on a second interface (that would route between subnets or VLANs), a `dhcp_relay` |
| an out-of-band port (listed under `management`) with an address and a VRF of its own | VLANs on it |
| a VRF on that management interface | a VRF on any other interface |
| static routes in the default table or in the VRF of the management interface or an out-of-band port | routes in another VRF |
| relations of services (SNMP, syslog, NTP …), LACP, MLAG, STP, LLDP, CDP and the model's own protocols | `protocols:` (routing services), `router_id`, VRRP / HSRP / GLBP / CARP groups on an interface, tunnel interfaces |
| | being an endpoint of a routing, BFD, LDP, PIM or first-hop redundancy relation, or of a tunnel or overlay |

A **Layer 3 switch** (`layer3: true`) has the full Layer 3+ feature set of
a router and routes between its VLANs. The same rule is used by the
Inspector, the Protocols card and its suggestions, the input helpers, the
consistency checks, the path tracer (a Layer 2 switch stops a trace as a
device that does not forward), Single points of failure and the protocol
simulation. The diagram marks every switch with an **L2** or **L3** badge
on its icon (and a Layer 3 switch with its own glyph), explained in the
legend of both views.

```yaml
- id: acc-sw
  type: switch                # a Layer 2 switch
  interfaces:
    - {id: p1, vlans: 10}                 # access ports
    - {id: p2, vlans: 20}
    - {id: up1, vlans: [10, 20, 99], native: 99}   # the trunk uplink
  logical_interfaces:
    - {id: Vlan99, type: virtual, vlan: 99, ip: 10.99.0.10/24}   # its management address
  routes:
    - {prefix: 0.0.0.0/0, via: 10.99.0.1}
- id: core1
  type: switch
  layer3: true                # a Layer 3 switch: routes between VLAN 10 and 20
  interfaces:
    - {id: down1, vlans: [10, 20, 99], native: 99}
    - {id: wan, routed: true, ip: 192.0.2.2/30}    # a routed port
  logical_interfaces:
    - {id: Vlan10, type: virtual, vlan: 10, ip: 10.10.10.1/24}
    - {id: Vlan20, type: virtual, vlan: 20, ip: 10.10.20.1/24}
```

In the Edit tab this is one choice, **Switch**: *Layer 2 (managed)*, *Layer 3
(managed)* or *Unmanaged*. A Layer 2 switch's form lists no routing protocols,
and nothing of Layer 3 is suggested; the relation endpoint pickers leave the switch out
of relations that need Layer 3 (and say why), and the command palette's
*Enable a protocol on the selected device…* names the reason.

#### IGMP / MLD snooping per VLAN

Whether a switch snoops IGMP (IPv4) and MLD (IPv6) is **its own
configuration**, chosen explicitly for **each VLAN its ports carry** — the
switched VLANs of a Layer 3 switch too (not its routed ports, and not a VLAN
that only has a VLAN interface). Two switches may choose differently for
the same VLAN. One choice covers both address families (IGMP and MLD
together; the format has no separate MLD setting):

```yaml
- id: dist
  type: switch
  igmp_mld_snooping: {10: enabled, 20: enabled, 30-39: enabled, 99: disabled}
  interfaces:
    - {id: up, vlans: [10, 20, 30-39, 99]}
```

| Value | In the simulation |
|---|---|
| `enabled` | The switch learns **router ports** (where IGMP / MLD queries or PIM Hellos arrive) and **member ports** per VLAN and group (where a member's report arrives). A group's data goes to its member ports in that VLAN and to the router ports, never back out of the port it came in on. A group **without members** goes to the router ports only — **never flooded to the hosts**. Reports and leaves go to the router ports only (no other host hears them); queries and the other link-local groups (224.0.0.0/24, ff02::/16: routing protocols' control traffic) are flooded. |
| `disabled` | Every multicast frame is flooded to every port of the VLAN (and only that VLAN). |
| not written | **Not configured**: a warning of the consistency checks (`snooping-not-configured`, one finding per switch listing its VLANs), never taken as either value: the switch's own default decides, which the model does not know. Until it is chosen the simulation floods that VLAN's multicast, as a switch without snooping, and its log says so. |

Keys are VLAN IDs (1–4094) or ranges (`30-39`); values `enabled` or
`disabled`; a VLAN chosen twice, any other value and the key on a device
that is not a switch are errors; a choice for a VLAN none of the switch's
ports carries is a warning (it does nothing). In the Edit tab a switch has
one table of its **VLANs** with a **Snooping** switch in each row; a VLAN
without a choice says *not stated*.

Snooping is Layer 2 only. What crosses a VLAN interface of a Layer 3 switch
is **multicast routing** (PIM, see [Multicast](#multicast)): snooping never
routes, and routing never needs snooping. The snooping querier, fast
leave and where unregistered multicast goes are the VLAN's [simulation
attributes](#vlan-attributes-3).

Making a Layer 3 switch a Layer 2 switch
asks first and lists what goes with it, in one undo step: its protocols
and router ID, the groups on its interfaces, the addresses of every
interface but its management interface, the VRFs of the others, its tunnel
interfaces, routes in other VRFs, and `routed: true` on its routed ports
(which then need their VLANs: nothing is chosen for them, so they are
reported until they get them). Relations at it that need routing are
listed but kept (they belong to other devices too) and reported until they
are changed.

### Unmanaged switches

`unmanaged: true` on a switch says that it cannot be configured: a small
desk or plug-in switch.

```yaml
devices:
  - {id: desk1, type: switch, unmanaged: true, interfaces: [{id: p1}, {id: p2}, {id: p3}]}
```

* **What it does.** It learns MAC addresses and forwards every frame as it
  came: an untagged frame stays untagged, a tagged one keeps its tag. It
  assigns no VLAN and filters none. A host behind it is in the VLAN that the
  managed port above it sends untagged (an access port's VLAN, a trunk's
  native VLAN); a trunk's tagged VLANs pass through it too, and a host that
  does not tag drops them. Multicast is flooded. Path trace and the
  simulation follow the same rule.
* **What it may have.** Its identity, label, group, description, placement
  and attributes; ports with `id`, `label`, `mac`, `mtu`, `description` and
  their placement; cables; the simulation attributes that apply to it.
  Everything else is an error: `layer3`, `logical_interfaces`, `protocols`,
  `routes`, `services`, `policy`, `communication_matrix`, `nat_rules`,
  `igmp_mld_snooping`, `dns_names`, `dns_servers`, `management`, `profiles`,
  `settings`, `users`, and on a port `vlans`, `native`, `routed`,
  addresses, `vrf`, `dhcp_relay`, `protocols`, `multicast`, `admin_state`,
  `profiles` and `settings`. It speaks no protocol, so it is no endpoint of
  a relation either.
* **Spanning tree.** It runs none and passes the BPDUs of the switches
  around it, which then see one shared segment: they block their own ports,
  never one of the unmanaged switch. (A real one may drop BPDUs instead;
  then a loop through it is not found.) A loop made only of unmanaged
  switches is blocked by nobody: the check `unmanaged-loop` reports it, and
  the simulation shows the broadcast storm.
* **No device configuration.** Export → Device configuration is not
  available for it, and the configuration analyses leave it out.

### Interfaces

A device stores each of its interfaces once, in one of two lists. The list
says which category an interface is in:

| Written in | Category | `type` | Can be cabled |
|---|---|---|---|
| `interfaces` | **Physical**: a port of the device | none to choose | yes |
| `logical_interfaces` | **Logical**: an interface without a port of its own | `loopback`, `virtual` or `tunnel` (required) | no |

A device may have any number of either, including none.

```yaml
devices:
  - id: core1
    type: switch
    layer3: true
    interfaces:                                     # physical
      - {id: Ethernet1, routed: true, ip: 198.51.100.2/30}   # a routed port
      - {id: Ethernet2, vlans: 10}                  # an access port
      - Ethernet51                                  # the short form (a member: it takes Port-Channel1's VLANs)
      - Ethernet52
    logical_interfaces:
      - {id: lo0, type: loopback, label: Router ID, ip: [10.255.0.1/32, 2001:db8:ffff::1/128]}
      - {id: Port-Channel1, type: virtual, members: [Ethernet51, Ethernet52], vlans: [10, 20]}   # a bond, a trunk
      - {id: Vlan10, type: virtual, vlan: 10, ip: 10.10.10.2/24}                # a VLAN interface
      - {id: Vxlan1, type: virtual}                                             # neither of the two
      - {id: tun0, type: tunnel, source: lo0, destination: 203.0.113.9}         # sourced from the loopback
```

**Keys of every interface:**

| Key | Description |
|---|---|
| `id` | required, unique within the device across both lists. This is the stable identifier and the interface name used in references (`core1:Vlan10`). |
| `label` | optional display name (defaults to the id) |
| `ipv4` | the IPv4 method: `static` (the addresses are the ones under `ip`; the same as not written) `dhcp` (the interface obtains its address by DHCP) or `pppoe` (the provider assigns it when the interface dials in). With the last two it has no IPv4 address under `ip`; neither is for a loopback. See [DHCP](#dhcp) and [PPPoE](#pppoe). |
| `pppoe` | the login of an interface with `ipv4: pppoe`: `username`, `password` (a secret reference), `service_name`. See [PPPoE](#pppoe). |
| `ipv6`, `ipv6_ra` | the IPv6 method, and a router's advertisements. See [IPv6 host configuration](#ipv6-host-configuration-ipv6-ipv6_ra). |
| `protocols` | the parameters of a routing protocol or first-hop group on this interface. See [Routing services](#routing-services-protocols). |
| `profiles`, `settings`, `x-<vendor>` | a managed network device's: the port profiles it uses, its own port settings, and vendor lines that are passed through. See [Device settings](#device-settings-config_profiles-port_profiles-custom_settings-roles). |
| `ip` | the manually configured addresses: one address or a list, `ip: 10.0.0.1/30` or `ip: [192.0.2.1/24, 2001:db8::1/64]`. Addresses that aren't valid IPv4/IPv6 addresses give a *warning* and are shown as written (on a loopback they are an error); for `ip: dhcp` the warning says to write `ipv4: dhcp` instead (on a loopback: to write its address). **The addresses decide which networks the device belongs to.** |
| `vrf` | name of the VRF the interface is assigned to (free text). Membership in a network is decided by the address alone. Its route distinguisher and targets: the device's [`vrfs`](#vrfs-vrfs). |
| `tcp_mss` | an interface with an address or a tunnel: the largest TCP segment size its connections may state, 500–9000, or `pmtu` (by the path MTU). Configuration only. |
| `vlans`, `native`, `routed` | a port's (or an aggregate's) VLANs: see [Port VLANs](#port-vlans-access-trunk-routed). |
| `admin_state` | `up` or `down`: the interface's administrative state (shut down or not), on a physical or a logical interface. Not written: **not stated**, which is neither `up` nor `down`: nothing is derived from cabling, and the analysis and the simulation ignore it (the simulation has its own interface events). Read by the [device configuration export](DEVICE-CONFIG.md). |
| `mtu` | the interface's MTU in bytes, a whole number from 68 to 65535: the largest IP packet it sends, and receives from its cable. Omitted: not modelled (no MTU is assumed, so nothing is compared; the simulation sends with its default MTU). On a tunnel interface: the largest inner packet it takes (omitted: what its underlay leaves room for). Read by the [consistency checks](#consistency-checks) `link-mtu-mismatch` and `tunnel-mtu`, the path MTU and the simulation. |
| `multicast` | the groups the device joins on the interface and the streams it sends from it, for the protocol simulation. See [Multicast](#multicast). |
| `voice_vlan` | a switch's physical port: the VLAN its phone tags, another one than the port's access VLAN. Configuration only: the simulation carries it only when it is one of the port's `vlans` too. |
| `poe_powered` | on a physical port: `true`, the device takes its power from this cable. See [Power over Ethernet](#power-over-ethernet-poe_powered). |
| `dhcp_relay` | the **DHCP relay** (helper addresses) of a routed interface with an address: `dhcp_relay: [10.10.10.10]`. It forwards the DHCP broadcasts of its subnet to these servers. See [DHCP](#dhcp). |
| `side` | Physical view: the edge of its device's box its port sits on, `top`, `bottom`, `left` or `right`. It wins over the device's `port_sides`. On an aggregate: the edge of its member ports (a member's own `side` wins). Not written: chosen automatically. See [Where the ports sit](#where-the-ports-sit-port_sides-side-logical_side). |
| `logical_side` | Logical view: the side of its device's box (`left` or `right`) of the port beside its row. Not written: chosen automatically. See [Where the ports sit](#where-the-ports-sit-port_sides-side-logical_side). |
| `mac` | the interface's MAC address: six pairs of hex digits (`02:00:00:00:00:01`, also with `-`) or three groups of four (`0200.0000.0001`). Other text is a warning and shown as written. |
| `description`, `attrs` | |

A **physical interface** has no other keys but its VLANs (`vlans`, `native`,
`routed`). In particular it has **no `type` key**: every entry of `interfaces` is a physical interface, and writing
`type:` there is an error, whatever its value.

A **logical interface** additionally has:

| Key | Description |
|---|---|
| `type` | required: `loopback`, `virtual` or `tunnel`. No other value is accepted. |
| `members` | `virtual` only. See [Aggregates](#aggregates-member-ports). An aggregate carries VLANs like a port (`vlans`, `native`). |
| `min_links` | `virtual` with `members` only: how many member links must be up for the aggregate to be up (1–64). See [Aggregates](#aggregates-member-ports). |
| `lacp` | an aggregate only: `static`, it runs without LACP. Together with an LACP relation, `lacp_mode` or `lacp_rate` it is an error. |
| `vlan` | `virtual` only. See [VLAN interfaces](#vlan-interfaces-bound-to-their-bridge-ports). |
| `source`, `destination` | `tunnel` only. See [Tunnel interfaces](#tunnel-interfaces-source-and-destination). |
| `vtep_source` | `virtual` only: the loopback the device's VXLAN tunnels start from. See [VXLAN fabric](#vxlan-fabric-vtep_source-vni-anycast). |
| `anycast` | a VLAN interface with an address: `true`, every device of the fabric has this address. See [VXLAN fabric](#vxlan-fabric-vtep_source-vni-anycast). |
| `tunnel_mode` | `tunnel` only: `gre`, `ipip`, `ipsec`, `wireguard` or `vxlan`. Not written: what the device's VPN says about it (its IPsec peer's `tunnel`, its WireGuard interface); against that it is an error. Configuration only. |

* `loopback`: an address of the device itself. See [Loopbacks](#loopbacks).
* `virtual`: every other interface that isn't a port and isn't a tunnel: a
  VLAN interface (SVI, IRB, BVI), a bond or LAG, a subinterface, a VTEP, a
  bridge. What it is follows from what is written: `members` make an
  aggregate; a name `<port>.<n>` makes a subinterface of that port (or
  aggregate); a VLAN (`vlan`, or the network of its address) otherwise makes
  a VLAN interface; anything else is just virtual.
* `tunnel`: a tunnel endpoint (GRE, IPsec VTI, WireGuard …).

**A logical interface has no generic parent.** There is no "parent physical
interface" field. What a logical interface is associated with depends on
what it is, and each association is written (or derived) in the way that
fits its meaning; the three cases follow. A key on the wrong type (`members`
on a tunnel, `source` on a loopback …) is an error, never ignored.

An interface has **no** `speed` or `media` key, and a physical interface has
no `vlan` key (it has `vlans`, the VLANs it carries):

* speed and medium belong to the cable and are set on the [link](#links-physical-cabling-only);
  what a port is *set to* (its speed and duplex) is a setting of the link end
  (see [Port settings on a link end](#port-settings-on-a-link-end));
* the VLAN of an address is derived. For each address, NetAtlas looks up the
  networks whose prefix contains it and shows that network's `vlan`:

| The address lies in … | Derived VLAN shown |
|---|---|
| no network | none ("no network") |
| networks that define no `vlan` | none ("no VLAN defined") — a VLAN is never invented |
| one or more networks that all define the same `vlan` | that VLAN |
| networks that define **different** VLANs | *ambiguous: VLAN x or y*, plus a warning. Nothing is chosen. |

An interface with several addresses gets one result per address, so it can
be associated with several networks and VLANs. That is not an ambiguity.
This applies to physical and logical interfaces alike.

#### Port VLANs: access, trunk, routed

What a port carries is configured **on the port** (a physical interface,
or an aggregate for its members), by VLAN ID:

```yaml
interfaces:
  - {id: Gi1/0/1, vlans: 10}                        # an access port in VLAN 10 (untagged)
  - {id: Gi1/0/48, vlans: [10, 20, 30-39], native: 99}   # a trunk: 99 untagged, the others tagged
  - {id: Gi1/0/47, vlans: [10, 20]}                 # a trunk without a native VLAN: every VLAN tagged
  - {id: Te1/3, routed: true, ip: 10.0.0.2/30}      # a routed port (a Layer 3 switch's)
```

| Key | Description |
|---|---|
| `vlans` | the VLANs the port carries: one ID (1–4094), a range `100-199`, or a list of both (`[10, 20, 30-39]`). **One VLAN** makes an **access port** (its frames untagged); **several** make a **trunk** (802.1Q-tagged). |
| `native` | a trunk's **native VLAN**: one of its `vlans`, sent and taken untagged; every other VLAN is tagged. Without it every VLAN of the trunk is tagged. |
| `routed` | `true`: a **routed port** of a Layer 3 switch (a Layer 3 interface: no VLANs, it may have addresses). |

* A port with VLANs is a **bridge port** (a switch port). It has **no
  address of its own**: an `ip` or `ipv4: dhcp` on it is an error (the
  address goes on the VLAN interface of its VLAN, or the port is made
  routed).
* **Per device type:**

  | Device | A port without `vlans` |
  |---|---|
  | switch (Layer 2) | an **error** (*needs its VLANs*) until they are filled in: every port says what it carries |
  | Layer 3 switch | the same, unless it is a routed port (`routed: true`) |
  | router, firewall and other Layer 3 devices | a **routed port**: VLANs are optional; with VLANs it is a bridge port (for a BVI / IRB) |
  | hosts (servers, endpoints …) | unaffected: their ports are just ports |
  | unmanaged switch | the only possibility: `vlans`, `native` and `routed` are errors. It passes every frame as it came, untagged or with its tag |

* **Aggregates:** the VLANs are written on the aggregate, and its member
  ports take them. A member with VLANs (or `native`, `routed`) of its own is
  an error. A switch's aggregate needs its VLANs like a port.
* **Subinterfaces** (router-on-a-stick) stay: a virtual interface named
  `<port>.<n>` (`ge-0/0/1.10`) is a subinterface of that port or aggregate,
  in its VLAN (`vlan`, or the network of its address), always 802.1Q-tagged.
  Its port stays a routed port; it shows the VLANs it tags (*Routed · tagged
  10, 20*). A port can't be both a bridge port of a VLAN and the parent of a
  subinterface for the same VLAN: that is an error.
* Errors: a VLAN ID outside 1–4094 or a bad range (one whose end is lower
  than its start), a VLAN listed twice, a `native` VLAN that isn't one of
  the port's VLANs, `native` on an access port (one VLAN is untagged
  anyway), `routed` on a Layer 2 switch or on a device that isn't a switch,
  `routed` together with `vlans`, and `vlans` / `native` / `routed` on a
  loopback, a tunnel or a VLAN interface.
* **The networks a cable carries are derived** from its two ports: the
  networks whose `vlan` is one of their VLANs. Carriage is not membership:
  it makes no device a member of a network.
* The **VLAN checks** (see [Consistency checks](#consistency-checks)) compare
  the two ends of every cable: access ports in different VLANs, trunks with
  different lists, a native VLAN mismatch, an access port facing a trunk
  whose native VLAN is another one, VLANs nothing defines, and aggregate
  members whose far ends differ. **Neither end is changed**: fix the one
  that is wrong.
* **Display:** the port's card, the device's port list and the details show
  its mode as a badge in words — *Access · VLAN 10*, *Trunk · 10, 20, 30–39
  (native 10)*, *Routed* — never in colour alone. In the **physical view**
  the port's label has its VLANs as a second line: `A 10` (access), `T
  10,20,30–39 · N 10` (trunk, its native VLAN), `R · T 10,20` (a routed port
  with tagged subinterfaces); a trunk is drawn larger, with a thick frame.
  A cable shows what both its ports carry, and one whose ends disagree is
  marked ⚠ with *VLANs differ*. The Objects list shows the same on each
  cable. **Find** finds ports and cables by VLAN (`vlan 20` or `20`) and by
  mode (`trunk`, `access port`, `routed port`).
* **Editing:** the VLANs are a multi-select combobox (chips, the model's
  VLANs with their names as you type, new IDs and ranges accepted; Enter or
  a comma adds, Backspace removes the last one); a trunk gets a **Native
  VLAN** picker; a Layer 3 switch's port a **Routed port** checkbox.
  Suggestions copy the VLANs of a neighbouring port (*Same as Gi1/0/1*) or
  of the port at the other end of the cable (*VLANs of the connected
  port*). **Edit several ports…** on a device gives the ports chosen among
  its physical ports and aggregates the same access VLAN, the same trunk
  VLANs and native VLAN, or adds or removes VLANs and keeps the others, in
  one undo step. Each change is one undo step.

#### Aggregates: member ports

A virtual interface that represents a bond, LAG or other aggregate lists the
physical interfaces that belong to it:

```yaml
- {id: Port-Channel1, type: virtual, members: [Ethernet51, Ethernet52]}
```

* `members` is one interface id or a list. Each must be a **physical
  interface of the same device**; an unknown id, a logical interface and an
  id listed twice are errors, located at the entry.
* A port that is a member of two aggregates gives a *warning*.
* `min_links` is the number of member links that must be up for the
  aggregate to be up (LACP "minimum links"). An aggregate whose `min_links`
  is larger than its number of cabled member ports can never be up (the
  check `lag-min-links`). `min_links` on an interface without members is an
  error.
* Members whose cables end on **several devices** make a multi-chassis
  aggregate: that is consistent only when an `mlag` (or `vpc`) relation pairs
  those devices; otherwise the check `lag-peer-devices` reports it. Members
  with different speeds are reported by `lag-member-speed`.
* The members are the only place this is written. The ports themselves say
  nothing about the aggregate.
* An aggregate carries VLANs like a port (`vlans`, `native`): its members
  take them and have none of their own (see [Port VLANs](#port-vlans-access-trunk-routed)).
* What the aggregate *does* (LACP towards another device, MLAG) is a
  relation with the aggregate as its endpoint.
* The physical view draws an aggregate as a bracket around its cabled member
  ports on each side of the device, named by the aggregate's id (`Po1`); the
  member ports keep their own names and cables. The logical view draws the
  aggregate as an entry of its own, and relations bound to it (LACP) start
  from its port.

#### VLAN interfaces: bound to their bridge ports

A virtual interface that is the interface of a VLAN (an SVI, an IRB or BVI
interface) is written **once per device and VLAN**, and references that
VLAN, not ports:

```yaml
- {id: Vlan10, type: virtual, vlan: 10, ip: 10.10.10.2/24}
- {id: Vlan20, type: virtual, ip: 10.10.20.2/24}     # VLAN 20, from the network containing 10.10.20.2
```

* `vlan` is a VLAN ID (1–4094). It may be left out when an address of the
  interface lies in a network that defines a `vlan`: the VLAN is then taken
  from that network, so it is entered once. If both are present and differ,
  a *warning* says so.
* It is **bound to every bridge port of its VLAN** on its device by itself:
  the access ports in that VLAN, the trunks that carry it and the
  aggregates that do (their members with them). There is **no member list**
  to keep: `members` makes an aggregate, and `vlans` on a VLAN interface is
  an error. The binding changes as soon as a port's VLANs change.
* **Bridge ports** is derived and read-only in the Edit panel and the
  details: the ports grouped by mode (*Access: Gi1/0/1–10 · Trunk: Gi1/0/48,
  Po1*), each a link to its port. Selecting the VLAN interface highlights
  its bridge ports and their cables; selecting a port highlights the VLAN
  interfaces of its VLANs.
* Validation: two VLAN interfaces for the same VLAN on one device are an
  error; a VLAN interface whose VLAN no port of the device carries is a
  warning (it reaches no one); a Layer 2 switch has one VLAN interface, its
  management interface (another one is an error).
* Membership in a network follows the VLAN interface's address, as for any
  interface; the logical view draws each VLAN interface once, as a row of
  its device.
* A virtual interface without a VLAN (no `vlan` and no address in a network
  with one; e.g. a VTEP) has no bridge ports.

#### Tunnel interfaces: source and destination

```yaml
- {id: tun0, type: tunnel, source: ge-0/0/0, destination: 203.0.113.9}
- {id: tun1, type: tunnel, source: lo0, destination: edge-b:lo0}
- {id: tun2, type: tunnel, source: 198.51.100.2, destination: 10.255.0.2}
```

* `source` is where the tunnel is sourced from on this device: the id of
  **any other interface of the device, physical or logical** (a port, a
  loopback, a VLAN interface …), or an IP address. An id that isn't an
  interface of the device is an error. When an address is written and an
  interface of the device has that address, that interface is derived as the
  source interface; if none has it, a *warning* says the source interface
  can't be derived.
* `destination` is the remote end: an IP address, or a device or
  `device:interface` of this model. A name that is neither is an error. When
  an address is written and an interface in the model has it, the device is
  derived.
* Both are optional.
* The tunnel itself (GRE, IPsec …, and what it is carried over) is a
  [relation](#relations-logical-layer) between the two tunnel interfaces.
  `source` and `destination` describe the interface; they don't replace the
  relation.

**In the diagrams.** The physical view draws a physical interface as a port
when it is cabled; logical interfaces are never ports. Selecting a logical
interface (in the details, the editor or through a relation) highlights what
it is associated with: the member ports of an aggregate, the ports carrying
the VLAN of a VLAN interface, a tunnel's source interface, each with its
cable, and the device a tunnel's destination names. Selecting a port
highlights the logical interfaces that use it. Tunnels and other relations
between logical interfaces are drawn in the logical view. The device details
list the physical and the logical interfaces in two tables; the second one
says what each logical interface is associated with.

**Display order.** The editor and the details show the interfaces of each
category in alphabetical order of their ids: letters without regard to case,
runs of digits by their value (`eth2` before `eth10`). Ids that are equal in
that comparison are ordered by their exact spelling, and identical ids
(possible only in a draft with errors) keep the order of the file. This is
display only: the order of the lists in the YAML file means nothing to
NetAtlas, is never changed by viewing or editing an entry, and new entries
are appended to the end of their list.

### VRFs (`vrfs`)

A VRF exists by its name on an interface or a route (`vrf: blue`). What its
configuration needs beyond the name is a row of the device's `vrfs`:

```yaml
vrfs:
  - {name: blue, rd: "65001:10", import: ["65001:10"], export: ["65001:10"]}
  - {name: red, vni: 50001}
```

| Key | Description |
|---|---|
| `name` | required, once per device; a VRF that no interface and no route of the device uses is a warning |
| `vni` | the VXLAN network identifier the VRF is routed with (its Layer 3 VNI, 1–16777215), once per device; never the one of a network |
| `rd` | the route distinguisher, `<asn>:<number>` or `<IPv4 address>:<number>`; two VRFs of a device with the same one are an error |
| `import`, `export` | the route targets, lists in the same form (at most 32); `[]` says: none |

The `rd` is configuration only. A missing one is worked out by the
[export](DEVICE-CONFIG.md); a missing target is listed as not stated, because
a made-up one could join two tenants. With a `vni` both follow from it.

**Route targets join VRFs of one device.** A VRF that imports a target another
VRF of the device exports (written, or following from the `vni`) has that VRF's
routes, in Trace path, in what breaks and in the simulation:

* **What is exported**: the VRF's own routes — connected networks, static routes
  (a default and a blackhole route too) and routes learned by a routing protocol or
  with an address — IPv4 and IPv6, without link-local networks. An
  imported route is never exported again: with *green → blue → red*, red doesn't
  have green's. Whether a platform needs a `redistribute` for that is not asked.
* **One way is one way.** If only red imports blue's target, traffic from red
  reaches blue and no answer comes back, unless blue has another route there.
* **Which route is used**: the longest prefix, as always. For one prefix an
  imported route has distance 20: the VRF's own connected and static routes
  win, an OSPF route loses; at equal distance its own route wins. Of two
  VRFs that export one prefix, the better route (distance, then metric) is used, then the
  first VRF's by name.
* **The next hop** is found in the VRF the route comes from; the traffic leaves
  by that VRF's interface. Rules between the two interfaces and NAT decide it as
  any other traffic. When the route is withdrawn there, it is gone here.
* **The device's own addresses** in the other VRF: platforms answer
  differently, so Trace path leaves it undecided, and the simulation drops the
  packet and says so.

**Between devices** no VPN route is carried. Where a target says the real network
has a better route (another device exports it, or a router that imported one could pass
it on to a neighbour of its routing protocol), Trace path and the checks
of a communication say *not decided* with that reason, and the simulation uses
the routes it has.

### VXLAN fabric (`vtep_source`, `vni`, `anycast`)

```yaml
devices:
  - id: leaf1
    type: switch
    layer3: true
    router_id: Lo0
    vrfs: [{name: tenant-a, vni: 50001}]
    settings: {l3: {anycast_mac: "00:1c:73:00:00:99"}}
    logical_interfaces:
      - {id: Lo0, type: loopback, ip: 10.255.0.11/32}
      - {id: Lo1, type: loopback, ip: 10.255.1.12/32}
      - {id: Vxlan1, type: virtual, vtep_source: Lo1}
      - {id: Vlan110, type: virtual, vlan: 110, vrf: tenant-a, ip: 10.1.110.1/24, anycast: true}
networks:
  - {id: web, cidr: 10.1.110.0/24, vlan: 110, vni: 10110}
```

* **VTEP.** `vtep_source` on a virtual interface makes it the device's VXLAN
  tunnel endpoint and names the **loopback** its tunnels start from. A device has
  one; it has no address, VLAN or members of its own.
* **VNIs.** A network's `vni` belongs to its VLAN, a VRF's to the VRF. One VNI on
  a network and a VRF, or on two VRFs of a device, is an error.
* **Anycast gateway.** `anycast: true` on a VLAN interface says that every
  device of the fabric has this address. It is then no duplicate; when one
  holder doesn't say so, the warning names it. The MAC address they answer with
  is the setting `l3.anycast_mac`.
* **EVPN and BFD on a session** are the relations: an `evpn` relation between the
  same ends as a BGP relation says that the session carries EVPN, a `bfd`
  relation between the ends of a BGP or OSPF relation that BFD watches it.
* **MLAG** is an `mlag` (or `vpc`) relation between the two devices. Its `attrs`
  take `domain-id` (1–64 letters, digits, `.`, `_`, `-`), `reload-delay` (seconds,
  0–3600) and, per device, `peer-address`. The peer link (the relation's `over`,
  else the aggregate that goes to the peer only), the VLAN interface the two talk
  over and the dual-homed aggregates are worked out from the cables.

All of this is configuration only, for the [device configuration](DEVICE-CONFIG.md);
the simulation does not run it.

### Loopbacks

A loopback is a logical interface with `type: loopback`: an address of the
device itself. It has no port, no cable and normally no physical interface
it depends on, so nothing of the kind is written for it. A device can have
zero, one or several, and a device may have loopbacks and no physical
interface at all.

```yaml
devices:
  - id: edge-a
    type: router
    interfaces:
      - {id: ge-0/0/0, ip: 192.0.2.1/31}
    logical_interfaces:
      - {id: lo0, type: loopback, label: Router ID, ip: [10.255.0.1/32, 2001:db8:ffff::1/128]}
      - {id: lo1, type: loopback, label: BGP source (IPv6), ip: [2001:db8:ffff::a/128]}
relations:
  - id: ibgp-v6
    protocol: ibgp
    endpoints: [edge-a:lo1, edge-b:lo1]  # a session sourced from loopbacks
  - id: gre-lab
    protocol: gre
    endpoints: [edge-a:lo0, edge-b:lo0]  # a tunnel whose endpoints are loopbacks
```

Rules (errors unless noted):

* `ip`: at least one address. Each must be an IPv4 or IPv6 address **with a
  prefix length** (`10.255.0.1/32`, `2001:db8::1/128`); `/0–32` for IPv4 and
  `/0–128` for IPv6. The same address can't appear twice on one loopback.
  If the same address is used on another interface anywhere in the model, you
  get a *warning*.
* A loopback has no `members`, `vlan`, `source` or `destination`, and can't
  be the end of a physical link. Its addresses count for network membership
  like any other interface's.
* A loopback may be used anywhere an interface can be referenced: as a
  relation endpoint (tunnel endpoints, BGP/LDP session sources) and as the
  `source` of a tunnel interface. It doesn't have to be referenced at all.
* There is no router-ID field. If a loopback provides the router ID, say so
  in its `label`.
* Display: in the **logical view** each device shows every loopback as a row
  under the device, in alphabetical order, and its virtual and tunnel
  interfaces as small chips under them (a device with any logical interface
  is shown even if it has no relations). The device's **details** list them
  with the other logical interfaces. The **physical view** never draws them,
  because they have no port or cable; it draws every physical interface: a
  cabled one as a port on its cable, an uncabled one as a chip at the bottom
  of its device box.

### DHCP

Every physical interface and every virtual or tunnel interface has an explicit DHCP state (a loopback can't use DHCP, below):

```yaml
    interfaces:
      - {id: wan1, ipv4: dhcp, description: LTE modem}   # address assigned by DHCP
      - {id: lan0, ip: 10.30.0.1/24}                     # ipv4 omitted: static
      - {id: eth3}                                       # no address, and not DHCP either
```

* `ipv4` is the interface's IPv4 method: `dhcp` (it obtains its address by
  DHCP) or `static` (its IPv4 addresses are the ones written under `ip:`);
  omitted, it is static. An interface without addresses is **not** assumed
  to use DHCP. The editor creates every interface with DHCP off and writes
  nothing for it; switching DHCP on writes `ipv4: dhcp`, switching it off
  removes the key again. Its IPv6 addresses are independent of it (`ipv6`,
  below): `ipv4: dhcp` with IPv6 addresses written under `ip:` is fine.
* DHCP and manual IPv4 addresses exclude each other. `ipv4: dhcp` together
  with an IPv4 address under `ip` is an **error** (attached to the addresses). Neither value is
  dropped or chosen: fix the file by deleting one of them.
* DHCP is not an address. The address the interface will obtain is unknown,
  so it contributes to no network's membership and has no derived VLAN until
  an address is written. It can't carry a DNS name (below). The diagram
  marks it *DHCP client* and keeps a line for its lease, which the
  protocol simulation fills in ("10.10.10.100/24 (DHCP lease)"); the model
  is unchanged. Its DHCP server is modelled as well: see
  [Network services](#network-services-services-dhcp-and-dns-servers).
* **A loopback can't use DHCP.** It is an address of the device itself and is
  always configured, so `ipv4: dhcp` on a loopback is an **error** (kept in
  the file, not dropped), and the loopback still needs its address.
  `ipv4: static` on a loopback is accepted. The editor shows no DHCP switch on
  a loopback card; if the file has `ipv4: dhcp` there, the switch is shown
  only so that it can be turned off.
* In the editor the **DHCP** switch sits next to the addresses (not on a loopback). While it is
  on, manual addresses can't be entered. Turning it on for an interface that
  has addresses or DNS names first lists what will be deleted, and deletes
  it in the same undo step only after confirmation. Turning it off does not
  bring deleted addresses back.

#### PPPoE

Many home lines (DSL, some fibre) are dialled in with PPPoE. The provider
assigns the address, the default route and the DNS servers for one session,
and often another address for the next one.

The customer's side is an interface with `ipv4: pppoe`:

```yaml
    interfaces:
      - id: wan
        ipv4: pppoe
        pppoe: {username: house@provider.example, password: "vault:wan/dsl#password"}
```

| Key of `pppoe` | Meaning |
|---|---|
| `username` | the user name of the login |
| `password` | a secret reference (such as `vault:wan/dsl#password`), never the password itself |
| `service_name` | only if the provider asks for one: the service the client looks for |

* All three are optional, and so is the block. The simulation does not check
  the login.
* As with DHCP, the address is unknown in the model: no IPv4 address under
  `ip`, no DNS name on the interface, no network membership.
* It is for a port or a VLAN subinterface, not for a loopback or a tunnel.
* Without an `mtu` of its own the interface has an MTU of 1492 in the
  simulation (PPPoE takes 8 of Ethernet's 1500 bytes).
* A source NAT rule names the interface (`translation-ip: wan`), so it stays
  right when the address changes.

The provider's side is the service `pppoe` of a router or firewall:

```yaml
    services:
      pppoe:
        interfaces: [dsl1]                 # where the clients connect
        pool: 203.0.113.10-203.0.113.50    # the addresses it assigns
        gateway: 203.0.113.1               # its own address, e.g. a loopback's
        dns: [203.0.113.53]
        session_limit: 24h
```

| Key | Meaning |
|---|---|
| `interfaces` | required: the ports or VLAN subinterfaces its clients connect to. They need no address |
| `pool` | required: the first and the last IPv4 address it assigns. Not its gateway, and no address written at an interface |
| `gateway` | required: an IPv4 address of the device itself, the clients' default gateway |
| `dns` | the DNS servers it gives its clients |
| `session_limit` | it ends each session after this long (up to 366 days). Not written: never |
| `new_address` | whether the next session gets another address: `true` unless written |
| `service_name` | it answers only clients that ask for this service, or for any |

A Cloud can't run it: a Cloud is one opaque hop without addresses of its own.
Model the provider's access router as a router.

#### DHCP relay

A routed interface with an address can relay DHCP to servers in other
subnets: `dhcp_relay` lists their addresses (the *helper addresses*).

```yaml
    logical_interfaces:
      - {id: Vlan20, type: virtual, vlan: 20, ip: 10.10.20.1/24, dhcp_relay: [10.10.10.10]}
```

It forwards the clients' DHCP broadcasts as unicast to each server, with
its own address as the relay address (`giaddr`), so the server picks the
scope of that subnet, and passes the answers back to the clients. Only on
an interface of a device that routes (a router, a Layer 3 switch, a
firewall …) and that has an address; elsewhere it is an error, and so is a
value that isn't an IPv4 address. The consistency check `dhcp-relay-no-server`
reports a helper address that is no DHCP server of the model, or only one in a
separate part of it (another site with the same addresses that no cable,
relation or host connects).

### IPv6 host configuration (`ipv6`, `ipv6_ra`)

An interface's IPv6 addresses are written under `ip:` like its IPv4 ones
(`ip: [192.168.10.1/24, fd00:10::1/64]`), or configured automatically.
`ipv6` chooses how, one method instead of independent flags:

| `ipv6` | What it does |
|---|---|
| omitted | the IPv6 addresses written under `ip:` (none written: no IPv6) |
| `static` | the same, said explicitly (an error without an IPv6 address under `ip:`) |
| `slaac` | an address in each advertised prefix (SLAAC, RFC 4862); default routers and DNS from the advertisements |
| `dhcpv6` | its address from a DHCPv6 server (stateful); default routers from the advertisements |
| `slaac_dhcpv6` | both |

```yaml
    interfaces:
      - {id: wlan0, ipv4: dhcp, ipv6: slaac}
    logical_interfaces:
      - {id: Vlan10, type: virtual, vlan: 10, ip: [192.168.10.1/24, fd00:10::1/64], ipv6_ra: {prefixes: [fd00:10::/64]}}
```

Every interface with IPv6 also has its **link-local address** (fe80::/64,
from its MAC address, EUI-64), checked by duplicate address detection
before it is used. A loopback or a tunnel configures nothing automatically
(an error); written addresses and `ipv6:` combine (a static address beside
SLAAC).

**Router advertisements** are configured on the router's interface, never
implied: `ipv6_ra` turns them on, and its `prefixes` are required (no
connected prefix is advertised without being written). Only on a device that
routes, and not on a loopback or a tunnel.

| `ipv6_ra` key | Meaning | Default |
|---|---|---|
| **`prefixes`** | the prefixes it advertises (Prefix Information options) | — (required) |
| `autonomous` | the hosts may form SLAAC addresses in them (A flag); then each must be a /64 | `true` |
| `managed` | addresses from DHCPv6 (M flag) | `false` |
| `other` | other configuration (DNS) from DHCPv6 (O flag) | `false` |
| `dns` | DNS servers (RDNSS option, RFC 8106), IPv6 addresses | none |
| `interval` | MaxRtrAdvInterval | 600 s (RFC 4861) |
| `router_lifetime` | how long it is a default router; 0: never one; at least `interval` | 3 × interval |
| `valid_lifetime`, `preferred_lifetime` | of the prefixes; preferred ≤ valid | 30 days, 7 days |
| `dns_lifetime` | of the DNS servers (needs `dns`) | 3 × interval |

**DHCPv6** servers are DHCP scopes of an IPv6 network
([Network services](#network-services-services-dhcp-and-dns-servers)): with a
`range` stateful (it leases addresses, renewed at T1, rebound at T2, expired
after the valid lifetime), without one stateless (information only: its
`dns` are required then). A DHCPv6 scope has **no `gateway`** (an error:
hosts learn their default router from the advertisements, not from DHCPv6)
and no reservations. The server answers on its own link; DHCPv6 relay and
prefix delegation are not modelled.

In the simulation (`analysis/sim/ipv6.ts`) routers send their advertisements
(RFC 4861: the initial ones faster, then at random within the interval, an
answer to a Router Solicitation); hosts solicit after their link comes up,
form addresses, run duplicate address detection, keep each router until its
lifetime ends and each address until its valid lifetime ends (deprecated
after the preferred one; the two-hour rule of RFC 4862 §5.5.3 e). An
interface's status says it briefly: *SLAAC address acquired*, *DHCPv6
pending*, *No default router*, *Duplicate address*, *Address deprecated*;
*Show IPv6 configuration* lists its addresses with their origin and lifetimes, its default
routers and its DNS servers. An application or a test to a host name takes
the family of its own `ip_version` (AAAA for IPv6) and never falls back to
the other family.

### DNS names

`dns_names` lists names of the device. Each entry is a name and the
interfaces of the same device it is associated with, by interface id; a
name is written once, however many interfaces it belongs to:

```yaml
devices:
  - id: hq-rtr1
    interfaces:
      - {id: ge-0/0/0, ip: 198.51.100.2/30}
      - {id: ge-0/0/1, ip: 10.0.0.2/28}
    logical_interfaces:
      - {id: lo0, type: loopback, ip: 10.255.0.1/32}
    dns_names:
      - {name: vpn1.acme.example, interfaces: [ge-0/0/0]}
      - {name: hq-rtr1.acme.example, interfaces: [lo0, ge-0/0/1]}
```

| Key | Description |
|---|---|
| `name` | required. A host name: dot-separated labels of letters, digits and hyphens (1–63 characters each, not starting or ending with a hyphen), at most 253 characters, optionally ending in a dot; the last label is not all digits. |
| `interfaces` | required, at least one: ids of physical or logical interfaces of this device. A single id may be written without brackets. |

* The association is to the **interface**, not to one of its addresses: an
  interface with several addresses is associated as a whole. Nothing is
  derived from it: no A or AAAA record is created or implied, and no DNS
  server is consulted. Associating a name with one particular address would
  be a separate, future addition to the format.
* An interface with `ipv4: dhcp` can't be associated; that is an error.
* Errors: an invalid name; the same name twice on one device (names are
  compared without case and without a trailing dot); an unknown interface;
  an interface listed twice for a name; no interface. The same name on
  another device is a *warning*.
* Editing keeps every association valid. Renaming an interface updates its
  associations. Deleting an interface, or turning DHCP on for it, removes
  its associations in the same undo step (the editor says so first); a name
  that is left without interfaces is deleted with them.
* Display: the device's **details** list its names with their interfaces,
  and an interface's details and tooltip name its DNS names. The **logical
  view** writes each name once under its device (hidden with *Labels*); the
  physical view doesn't show them. Showing a name says only that it is
  configured: no DNS record is looked up or derived. **Find in diagram…**
  finds a device by a DNS name.

### DNS servers of a host (`dns_servers`)

`dns_servers` lists the addresses of the DNS servers a device asks:
`dns_servers: [10.10.10.10]`. A DHCP client gets them from its lease (the
scope's `dns`); while it has a lease, those are used instead. A value that
isn't an address is an error. In the protocol simulation a
host resolves names (test traffic to a host name, `Send test` to a name)
through them.

### Services: the registry and its catalog

Every service a device may run is in the **service registry**
(`src/model/service-registry.ts`): its key under `services:`, its
parameters (each with its type, whether it is required — always, or by the
others' values — and where it applies), who may run it, its badge, and its
simulation. Nothing is enabled implicitly: a service is there when it is
written, and its required fields are errors until they are. A device that
may not run a service is told why ("a Layer 2 switch routes nothing: make it
a Layer 3 switch first"); the Edit tab offers no switch for those, and a
written one stands under **Not used by this device** with its **Remove**. A **built-in** function is its
appliance's: always there and not removable (an access point's Wireless
access, a load balancer's Load balancing, an IDS/IPS's Inspection, a VPN
Gateway's VPN gateway, a Security gateway's Domain separation); where its
configuration is required, a missing one is an error. **A Security gateway
runs nothing but its Domain separation**: no service may bypass its
boundary.

<!-- service-matrix:begin (generated by scripts/capability-matrix.mjs) -->
| Service | Key | Badge | Built into | Optional on | Conditions |
|---|---|---|---|---|---|
| DHCP server | `dhcp` | DHCP |  | Router, Switch, Firewall, Server, Virtual machine, Container | a Layer 2 switch routes nothing: make it a Layer 3 switch first; a transparent firewall forwards no IP of its own: make it routed |
| PPPoE server | `pppoe` | PPPOE |  | Router, Firewall | a transparent firewall forwards no IP of its own: make it routed |
| DNS server | `dns` | DNS |  | Router, Firewall, Server, Virtual machine, Container | a transparent firewall forwards no IP of its own: make it routed |
| NTP | `ntp` | NTP |  | Router, Switch, Firewall, VPN gateway, Server, Virtual machine, System, GNSS receiver | only a System whose purpose is Host runs services |
| AAA | `aaa` | AAA |  | Server, Virtual machine, Container |  |
| Syslog collector | `syslog` | LOG |  | Server, Virtual machine, Container, System | only a System whose purpose is Host runs services |
| Monitoring | `monitoring` | MON |  | Server, Virtual machine, Container, System | only a System whose purpose is Host runs services |
| Proxy | `proxy` | PRX | Proxy (its configuration required) | Server, Virtual machine, Container, Firewall | a transparent firewall forwards no IP of its own: make it routed |
| Load balancing | `load_balancing` | LB | Load balancer | Server, Virtual machine, Container |  |
| VPN gateway | `vpn` | VPN | VPN gateway (its configuration required) | Router, Firewall, Server, Virtual machine | a transparent firewall forwards no IP of its own: make it routed |
| NAT | `nat` | NAT |  | Router, Switch, Firewall, Load balancer, VPN gateway, Virtual machine, System | NAT is a Layer 3 forwarder’s: it routes nothing |
| Wireless access | `wireless` | WIFI | Access point (its configuration required) | Router |  |
| Wireless controller | `wireless_controller` | WLC | Wireless LAN controller | Server, Virtual machine, System | only a System whose purpose is Host runs services |
| Hypervisor | `hypervisor` | HV |  | Server |  |
| Container engine | `container_engine` | CTR |  | Server, Virtual machine |  |
| Storage service | `storage` | STOR |  | Storage, Server, Virtual machine |  |
| GNSS reception | `gnss` | GNSS |  | GNSS receiver |  |
| PTP | `ptp` | PTP |  | Endpoint, Server, Storage, System, Switch, Router, Firewall, Controller, Drive, Actuator, Sensor, Detector, Instrument, Source, Power, I/O module, Adapter, Connection box, Component, GNSS receiver | only a System that is a host or a forwarder keeps a PTP clock |
| MQTT broker | `mqtt_broker` | MQTT |  | Server, Virtual machine, Container, System | only a System whose purpose is Host runs services |
| Applications | `applications` | APP |  | Server, Virtual machine, Container, Storage, System, Endpoint, Controller, Drive, Actuator, Sensor, Detector, Instrument, Source, Power, I/O module, Adapter, Connection box, Component, GNSS receiver | only a System whose purpose is Host runs services |
| Inspection | `inspection` | IPS | IDS/IPS |  |  |
| Domain separation | `separation` | SEP | Security gateway (its configuration required) |  |  |
<!-- service-matrix:end -->

The parameters of the services without a section of their own:

| Service | Parameters (required in **bold**) | What the simulation does |
|---|---|---|
| `ntp` | **`stratum`** (1–15) or **`upstreams`** (addresses or names): one of them, unless the [settings](#device-settings-config_profiles-port_profiles-custom_settings-roles) of a managed network device name its servers; `allowed_networks` (the networks that may ask it; one with host bits set, `10.0.0.5/24`, is a warning and counts and exports as its network) and `listen` (its own addresses it answers on), both not simulated; `nts` (`true`: it also offers NTS); with a stratum: `reference`, `oscillator`, `holdover` ([what disciplines a clock](#what-disciplines-a-clock-reference-holdover)) | asks its upstreams (NTP client request / server response, every 64 s); listens on UDP 123. With a stratum it serves time as a reference (taken as given, unless it states its `reference`); with upstreams it is *unsynchronized* (stratum 16) until a usable upstream answered, then *synchronized* to it at one stratum more, and unsynchronized again after 8 unanswered polls. With `nts` it also listens on TCP 4460. No offset or accuracy is computed. An NTP server follows the PTP clock of its own device only when it says so (`reference: [{kind: ptp}]`); PTP never follows NTP |
| `aaa` | **`protocol`** (`radius`, `tacacs`), **`secret`** (a placeholder), `clients` (devices) | each client's authentication request and the answer; listens on UDP 1812 (TACACS+: TCP 49) |
| `syslog` | `port` (514, with TLS 6514), `transport` (`udp`, `tcp`, `tls`), `senders` (devices) | its senders' messages (one way), besides its syslog relations; TLS as its TCP connection, without certificates or encryption |
| `monitoring` | **`targets`** (devices), `icmp_interval`, `snmp_interval` | polls each target by SNMP (and the ICMP probes of the monitoring attributes) |
| `proxy` | **`mode`** (`forward`, `reverse`), `listener` (port; **required for a forward proxy** and with `upstream`), `clients` (devices; forward), `upstream` (address), `upstream_port`, `published` (reverse: `name`, `port`, `servers`, `server_port`), `allowed` (forward: `destination`, `port`) | ends the client's connection and opens its own; the answer goes back on the first connection ([Proxies](#proxies)); listens on its listener and published ports |
| `load_balancing` | `virtual_address`, `port`, `backends` (devices), `algorithm`, `snat` | its backends (else its service relations' servers) are its pool: health checks, the algorithm, persistence. `virtual_address` and `snat` are not simulated: clients connect to an address of its interfaces, and backends always see the load balancer's own |
| `nat` | `enabled`; the rules are the device's [`nat_rules`](#rulesets-the-acl--firewall-policy-and-the-nat-rules), which also say its inside and outside; `hairpin` (`true`: its port forwards take what comes in through its other interfaces too) | translates by its NAT rules on the way out (SNAT, PAT) and forwards outside ports in (DNAT), the replies translated back; the path tracer notes the translation |
| `wireless_controller` | none (`wireless_controller: {}`; a Wireless LAN controller needs no entry): it manages every access point whose `services.wireless.controller` names it | the CAPWAP control channel with each access point (echo every 30 s); listens on UDP 5246 |
| `storage` | **`protocols`** (`nfs`, `smb`, `iscsi`) | listens on TCP 2049, 445, 3260 |
| `mqtt_broker` | `port` (1883), `retry_interval` (advanced) | an MQTT 5.0 broker: [MQTT](#mqtt-broker-and-clients) |
| `applications` | a list: [Applications](#applications-servicesapplications) | each listener, client and periodic sender |
| `ptp` | [PTP](#ptp-servicesptp) | a PTP clock |
| `inspection` | `block` (`tcp/23`, `udp/69`, `icmp`) | an inline IDS/IPS drops what it blocks; a passive one raises an alert and lets it pass |

A secret (an AAA shared secret, a Wi-Fi passphrase) is written as a
placeholder, `<name>` or `${NAME}`; anything else is a warning: a model file
is shared. The exchanges a service implies (NTP to its upstreams, RADIUS
from its clients, syslog from its senders, SNMP polls of its targets,
CAPWAP to the controller) are simulated as relations the model doesn't
have to draw; an exchange a relation of the model already describes is not
added twice. They are **automatic connections**: worked out from the
settings and services, never written to the file. So are a host's DNS
servers (`dns_servers`) and a DHCP relay's servers (`dhcp_relay`), whose
messages the simulation sends when a host asks, and the SNMP trap receivers
(`snmp.trap_receivers`), which are drawn only: traps are not simulated.

Two attributes of a service relation (`attrs`) say what its protocol alone
doesn't; a relation kept from an automatic connection or created from a
matrix row carries them:

| Attribute | Example | Meaning |
|---|---|---|
| `service-proto` | `TCP 6514`, `UDP 5246/5247` | the transport and ports its server listens on, when they are not the protocol's own; also gives a protocol of the model's own its port |
| `upstream` | `192.0.2.1` | NTP: the exact address the client asks |

An `nmea` relation reads `service-proto` too: `UDP 10110` makes the source send
([Position data](#position-data)).

**A client is written once, on either side.** A device is a client of an AAA,
syslog or NTP server of the model when the server lists it (`clients`,
`senders`; NTP: the client's own `upstreams`) or when the device's
[settings](#device-settings-config_profiles-port_profiles-custom_settings-roles) name the server:
`aaa.servers`, `logging.syslog_servers` or `logging.ntp_servers`, from the
device or a profile, unless the feature is off. Written on both sides it is
still one exchange. A setting names a device by the exact address of one of
its interfaces, by its `hostname` or by one of its `dns_names`, never by its
id or label; an address or name that no device has is outside the model and
means nothing here, and one that several devices have is taken only where
routing tells which one the client reaches (the simulation). An
`aaa.servers` entry with the other `protocol` than the server's makes no
client; the check `server-setting-mismatch` reports that, and a setting that
names a device without the service.

**Where a syslog message goes.** An entry of `logging.syslog_servers` sends by UDP
when it writes no `transport`, to port 514 (with TLS 6514) when it writes no
`port`: a plain host means UDP 514, here as in the device export. A collector of
the model that listens elsewhere gets nothing, also when it lists the device in
its `senders`: it makes no client, and `server-setting-mismatch` says what to
write in the row. A sender that only the collector lists sends to where the
collector listens.

**NTS.** An `ntp_servers` row with `nts: true` makes two automatic connections:
the key exchange (`nts-ke`, TCP 4460), then NTP (UDP 123). The client asks for
no time before its key exchange was answered. A server of the model without
`services.ntp.nts` gives it none.

A Security gateway and an IDS/IPS ask a server their settings name **by a
management interface only** (`management`): from its address, to the address
the settings name. Where their route leaves by a domain's or a data port, the
request is not sent. Trace path, the dependencies and the simulation all say
so. A protocol break's permitted transfer to the same collector is not
affected, and a server that only the server's own list or a drawn relation
connects to the device follows its routes as before.

The diagram writes a device's services as **badges** in a line under its
type — at most three, then how many more (`DHCP · DNS · NTP +3`); its
tooltip names every one, and the legend lists the badges the model uses.

### What NetAtlas models: support levels

Every protocol, service and application profile says how far NetAtlas goes
with it, in one of three levels, where it is chosen or configured (a compact
**ⓘ** disclosure: closed, keyboard operable, two short lines when opened)
and in the simulation's protocol list:

| Level | Meaning |
|---|---|
| *Diagram only* | drawn and documented; no configuration is checked and nothing is simulated (a user-defined protocol: its demonstration packets carry nothing of it) |
| *Configuration and validation* | its configuration is structured and checked; its behaviour is not simulated |
| *Modeled behavior* | the simulation runs it: what it does is the first line, what it does not the second (*Not modeled: …*) |

The statements are kept with their definitions (`model/support.ts`, the
service registry, `model/sim-profiles.ts`, `model/applications.ts`).

### Applications (`services.applications`)

A device runs any number of applications, a list under `services:`. A
Server, a VM, a container, a Storage device, a System whose purpose is Host
and a **host-capable Endpoint** (a PC, a PLC, an HMI, a camera, a printer, an
IoT device …) may run them; an Endpoint stays an Endpoint. Passive devices
(a pass-through or monitoring System, a TAP) and a Security gateway run
none (the latter only its Domain separation).

```yaml
    services:
      applications:
        - {id: registers, name: Modbus TCP registers, profile: tcp_server, port: 502}
        - {id: telemetry, name: Telemetry, profile: mqtt_client, broker: edge, publish: [plant/cell1/plc-1/temperature], qos: "1", interval: 5s}
```

Each has an **`id`** (unique on the device; others name it
`device/id`), a **`name`** (a label: "Modbus TCP" names it, NetAtlas
simulates TCP, not Modbus) and a **`profile`**, which says what it does and
which fields it has:

| `profile` | What it does | Its fields (required in **bold**) |
|---|---|---|
| `tcp_server` | TCP listener: accepts connections on its port and answers each request | **`port`**, `bind`, `response_size`, `response_delay` |
| `udp_server` | UDP listener: answers each datagram on its port | **`port`**, `bind`, `response_size`, `response_delay` |
| `udp_receiver` | UDP receiver: takes datagrams on its port, answers none | **`port`**, `bind` |
| `tcp_client` | TCP request/response: connects to its peer, sends a request, waits for the answer | **`peer`** (and **`port`** when the peer is no application), `interval`, `count`, `start`, `request_size`, `timeout`, `retries`, `ip_version` |
| `udp_client` | UDP request/response: a request datagram, waits for the answer | the same |
| `udp_sender` | periodic one-way UDP messages to its peer | **`peer`** (**`port`**), `interval`, `count`, `start`, `request_size`, `ip_version` |
| `mqtt_client` | MQTT client: publisher, subscriber or both | **`broker`**, `client_id`, `publish`, `subscribe`, `qos`, `interval`, `count`, `start`, `payload_size`, `keepalive`, `retry_interval` |

* **`peer`**: an application (`plc/registers`: its device and port follow
  from it, and its profile must answer this one: a TCP client's peer is a
  TCP listener), or a device, an address or a host name with a `port`. A
  renamed device or application renames its peers; a removed one lists the
  applications that name it first, and they report their missing peer.
* **Sizes, delays, timeouts** are modelling defaults when empty (TCP request
  120 bytes, answer 1460; UDP 40 and 200; MQTT payload 64), shown as
  placeholders and never written for you; the editor keeps them in a closed
  *Advanced* section.
* **`start`**: empty or `manual`, it runs when started (*Network events →
  Start application*); `simulation_start`, with the simulation (3 s after
  the senders start). An application sends nothing unless started: there is
  no hidden startup traffic. With an `interval` it repeats every interval of
  real time, `count` times or until stopped (*Active events*); without one it
  sends one request. Each start is one entry in *Active events*: its
  messages as one operation, with what each came to.
* **`ip_version`** (`4`, `6`): the family to its peer, IPv4 if empty (an
  address peer: its own). A host name is resolved for that family only
  (A or AAAA); without an address of that family the application fails and
  says so: there is no fallback to the other family.
* **Conflicts**: two listeners on one port and protocol of one device (and
  of an overlapping `bind`), or a listener on a port a service of the device
  listens on (NTP 123, the MQTT broker's 1883, PTP 319/320 …), are errors.
  `bind` must name an interface of the device; a `count` needs an
  `interval`.

### MQTT broker and clients

A device with the `mqtt_broker` service is an MQTT broker (version 5.0,
the only one modelled), listening on TCP `port` (1883). An application with the
profile `mqtt_client` connects to its `broker` (a device of the model with
the service); it publishes to its `publish` topics (no wildcards: each
topic gets one message every `interval`) and subscribes to its `subscribe`
filters (`+` one level, `#` the rest, MQTT §4.7; a `$…` topic matches no
filter starting with a wildcard). Its `client_id` (empty:
`device-application`) must be unique at its broker (an error; in the
simulation a second CONNECT with an identifier in use takes the session
over, as the standard says).

In the simulation, over TCP: CONNECT (protocol level 5, Clean Start 1,
session expiry 0) and CONNACK (clean sessions only),
SUBSCRIBE and SUBACK, PUBLISH to the broker, which forwards a copy to every
matching subscription at the lower QoS of the two; QoS 0, and QoS 1 with
PUBACK (reason code 0x10 when nobody is subscribed); a PUBLISH is not sent
again while the connection lasts (MQTT 5.0 §4.4 allows a resend only when a
session that outlived its connection is resumed, and these sessions are
clean), so `retry_interval`, of earlier versions, has no effect and is kept
only so that saved models load (QoS 2 is not modelled); a client with an
identifier in use is sent DISCONNECT 0x8E when another connects with it;
PINGREQ and PINGRESP
after `keepalive` of silence (the broker sends DISCONNECT 0x8D and drops a client after 1.5 ×);
UNSUBSCRIBE and DISCONNECT when stopped; a reconnect 5 s after a lost
connection. Every message goes through the broker: no IP multicast, no
IGMP. *Show MQTT sessions* (the broker) lists its clients and their
subscriptions, *Show MQTT clients* a client's state, its publications and
what it received by topic. A message's inspection shows its fixed header,
topic, QoS, reason code and packet id and the payload's size, never its contents or any
credentials (none are modelled: no authentication, no TLS, no retained
messages, no will).

### PTP (`services.ptp`)

A PTP clock: PTPv2 of IEEE 1588-2008. The simulation and the timing analysis
know its **Default delay request-response profile over UDP/IPv4**
(`profile: default_e2e_udp4`):
event messages to UDP 319 and general messages to UDP 320 of 224.0.1.129
(TTL 1), two-step clocks, end-to-end delay measurement. Nothing is inferred
from a device's type or kind, and no device type is added: a clock is
written where it runs.

```yaml
    services:
      ptp: {clock: ordinary, profile: default_e2e_udp4, domain: 0, interfaces: [eth0], role: source_capable, priority1: 100}
```

| Key | Meaning |
|---|---|
| **`clock`** | `ordinary` (one port), `boundary` (several ports: a slave port toward the grandmaster, master ports elsewhere), `transparent` (an end-to-end transparent clock: a switch that corrects the residence time of what it forwards; never a time source) |
| **`profile`** | `default_e2e_udp4`; as configuration only: `default_p2p`, `aes67`, `smpte_2059_2`, `g8275_1` (over Ethernet), `g8275_2` |
| **`domain`** | 0–127; only clocks of one domain take part in one election (not for a transparent clock, which corrects every domain) |
| **`interfaces`** | its PTP ports: an ordinary clock's one IPv4 interface, a boundary clock's IPv4 interfaces on a device that routes (at least two), a transparent clock's switch ports (no addresses, at least two, on a device that bridges) |
| **`role`** | an ordinary clock's: `source_capable` (it may become the grandmaster) or `receiver_only` (slave only: clock class 255) |
| `reference`, `oscillator`, `holdover` | what disciplines it and how long it keeps time without it ([below](#what-disciplines-a-clock-reference-holdover)); not on a transparent clock, `reference` not on one that only receives |
| advanced | `priority1`, `clock_class`, `clock_accuracy`, `variance`, `priority2` (its data set: 128, 248, 254, 65535, 128); `announce_interval` (1–16 s, 2 s), `sync_interval` (0.5–2 s, 1 s), `delay_req_interval` (1–32 s, 1 s), `announce_receipt_timeout` (3); `clock_offset` (`+250us`, `-3ms`) and `drift` (`20ppm`): its modelled local clock (empty: from the device); `timestamping`: `hardware` (8 ns, on the wire) or `software` (1 µs, before queueing; the default); `transport` (`udp4`, `udp6`, `ethernet`) and `delay_mechanism` (`e2e`, `p2p`), empty: the profile's; `clock_step` (`one-step`, `two-step`), not simulated |

A clock with another profile, transport or delay mechanism is **configuration
only**: it is checked and exported, but it is no clock of the simulation, and a
timing check answers *unsupported*, never a success. The intervals of the other
profiles start at 0.125 s. A transport or delay mechanism that the profile
doesn't have is an error.

In the simulation (`analysis/sim/ptp.ts`) the ports join 224.0.1.129 by
IGMP; the clocks send Announces and elect the grandmaster with the best
master clock algorithm (foreign master qualification, the data set
comparison and the state decision of §9.3), and each port goes through its
states (INITIALIZING, LISTENING, PRE_MASTER, MASTER, PASSIVE, UNCALIBRATED,
SLAVE, FAULTY). Masters send Sync and Follow_Up; slaves send Delay_Req and
get Delay_Resp, and compute their offset and mean path delay from the
modelled timestamps; a servo corrects their clock. Every clock is a
modelled local clock (offset and drift) beside the simulation's own time,
which it never moves. A clock is *synchronized* after three offsets in a
row below 1 µs (hardware timestamps) or 100 µs (software), the model's
rule; *acquiring* before; in *holdover* when its master went silent (its
clock runs free from its last correction; holdover quality is not
modelled); *unsynchronized* without a master. A grandmaster that fails is
forgotten after the announce receipt timeout, and the next best clock takes
over; when it comes back it wins again. Clocks in different domains or
without a path between them never synchronize. Each clock's state is a
compact mark on its box (*★ PTP · Grandmaster*, *✓ PTP · Synchronized*,
*PTP · Acquiring*, *✕ PTP · Holdover*, *PTP · Transparent clock*); *Show PTP clock* lists its ports and their
states, its data sets, parent and grandmaster, its last offset and path
delay, and a transparent clock's corrected residence times. Not modelled:
one-step clocks, peer delay, gPTP / IEEE 802.1AS, other profiles, TSN,
management messages, clock accuracy against a reference.

### Satellite time and position (GNSS)

A GNSS receiver takes time and position from satellites: GPS, Galileo and the
others, also the military GPS signals. The model says which receiver a clock or a
device depends on, over which cable and which antenna, and what has power.
Analyze and the simulation follow that way by one rule
(`src/analysis/reference.ts`). **Stated, not simulated:** satellites,
signal levels, coverage, accuracy, drift, the cryptography of a military signal,
and any resistance to jamming or spoofing. The public example
[`gnss-timing-position.yaml`](../examples/gnss-timing-position.yaml) shows
all of it.

```yaml
as_of: 2026-12-01
devices:
  - id: ant
    type: sensor
    kind: gnss_antenna
    antenna: {type: choke_ring, gain_db: 40, lna: true, powered_by: rf, bands: [L1, E1]}
    interfaces: [{id: rf, stack: opaque, signal_role: gnss_rf}]
  - id: gm
    type: gnss_receiver
    kind: timing
    services:
      gnss: {constellations: [gps, galileo], bands: [L1, E1], mode: timing, survey_in: 1h}
      ptp:
        clock: ordinary
        profile: default_e2e_udp4
        domain: 0
        interfaces: [eth0]
        role: source_capable
        clock_class: 6
        reference: [{kind: gnss, via: rf}, {kind: irig_b, via: irig}]
        holdover: 24h
      ntp: {stratum: 1, reference: [{kind: ptp}], holdover: 24h}
    interfaces:
      - {id: eth0, ip: 192.0.2.10/24}
      - {id: rf, stack: opaque, signal_role: gnss_rf}
      - {id: irig, stack: opaque, signal_role: irig_b}
interconnects:
  - id: ant-cable
    class: signal
    topology: point_to_point
    technology: {name: Coax}
    endpoints: [{port: "ant:rf", data: send}, {port: "gm:rf", data: receive}]
```

The device that feeds `irig` is left out here; the check `clock-reference-port`
reports the open port.

`as_of` is a date (`YYYY-MM-DD`). A key's expiry and a receiver's rollover are
compared with it and with nothing else: without `as_of` no check says anything
about a date, because the result would depend on the day the file is opened.

#### The receiver (`services.gnss`)

On a `gnss_receiver` only; every key is optional.

| Key | Meaning |
|---|---|
| `constellations` | a list of `gps`, `galileo`, `glonass`, `beidou`, `qzss`, `navic`, `sbas` |
| `bands` | a list of `L1`, `L2`, `L5`, `E1`, `E5a`, `E5b`, `E6`, `B1`, `B2`, `B3`, `G1`, `G2` |
| `mode` | `timing`: at a fixed place, gives time; `position`: mobile, gives position, velocity and time |
| `survey_in` | `mode: timing` only: how long it measures its own place (`1h`; at most 90 days) |
| `position` | `mode: timing` only, instead of `survey_in`: its known place, `{lat, lon, height_m}` (degrees, metres; `height_m` may be left out) |
| `rollover` | the date its week counter rolls over, from its maker |
| `secure` | a military signal, below. A civil receiver has none |

| Key of `secure` | Meaning |
|---|---|
| **`mode`** | `saasm` or `m_code` |
| `signal` | `p_y` (with `saasm`) or `m` (with `m_code`) |
| `key` | a **reference** to the key in a secret store (`"vault:gnss/rx1"`), never the key: anything else is an error, is not kept in the model, and is not quoted |
| `key_expires` | the date the key expires |
| `anti_jam` | `crpa` (with a `crpa` antenna: taken to resist jamming) or `none` |
| `anti_spoof` | `true`: taken to reject spoofed signals |

A device of another type with a port of `signal_role: gnss_rf` (a server with a
GNSS card) is a receiver too, without `services.gnss`.

#### The antenna (`antenna`)

| Key | Meaning |
|---|---|
| `type` | `patch`, `choke_ring`, `crpa` (controlled reception pattern) or `helix` |
| `gain_db` | its gain in dB, for the reader: no level is computed |
| `lna` | `true`: it has an amplifier, which needs power |
| `powered_by` | with `lna: true` only: `rf` (over its cable, from the receiver) or `external` (the default: a power line of its own, an interconnect of [class `power`](#signal-and-power-class)) |
| `bands` | as the receiver's |

Its cable is an interconnect of class `signal`. Lightning arresters and
amplifiers are its [`parts`](#parts-on-a-cable-parts), and a splitter is a
[split](#splits-a-cable-that-divides). A split without an amplifier (an
`adapter`, or the split itself, whose text names one) is a warning.

#### Timing and navigation ports (`signal_role`)

What an opaque port carries. The direction is the interconnect's
(`data: send` or `receive`).

| `signal_role` | Carries | Can be a clock's reference |
|---|---|---|
| `gnss_rf` | the antenna's signal | `gnss` |
| `pps` | one pulse per second | `pps` |
| `tod` | the time of day, serial | `tod` |
| `irig_b` | IRIG-B time code | `irig_b` |
| `freq` | a frequency, such as 10 MHz | no: it holds no time |
| `nav` | position and navigation data | no |

#### What disciplines a clock (`reference`, `holdover`)

`services.ptp` and `services.ntp` (a server with a `stratum`) take the same
three keys:

| Key | Meaning |
|---|---|
| `reference` | a list of `{kind, via}` in order of preference: the first usable one is taken |
| `holdover` | how long the clock stays within its specification without a reference (`4h`, at most 90 days); needs a `reference` |
| `oscillator` | `tcxo`, `ocxo`, `rubidium` or `cesium`: configuration only, no drift follows from it |

| `kind` | The reference | `via` |
|---|---|---|
| `gnss` | the device's own receiver | optional: its `gnss_rf` port |
| `pps`, `tod`, `irig_b` | a signal from another device | required: its own port with that role |
| `ptp` | NTP only: the PTP clock of the same device | none |
| `free_running` | none, said explicitly | none |

A reference is usable while every device on its way to the antenna is on and
has power, every cable is whole, and the receiver has a signal that is neither
jammed nor spoofed. A device with no power line in the model is taken to have
power. A receiver with no antenna in the model has its signal taken as given,
and so has a source at a timing port that states no reference of its own.

| State | PTP clock class | NTP stratum |
|---|---|---|
| a reference is usable | its `clock_class` (not written: 6) | its `stratum` |
| all are lost, within `holdover` | 7 (from 13: 14) | its `stratum` |
| after it, or without a `holdover` | 52 (from 13: 58) | 16, unsynchronized |
| no `reference` stated | its `clock_class`, taken as given | its `stratum`, taken as given |

The best master clock comparison takes the class of that state, after
`priority1`: a degraded clock with the better `priority1` stays grandmaster.

#### Position data

No key marks a device that needs a position. It is one when it receives `nav` data at a port, or when
it is a client in an `nmea` relation:

```yaml
relations:
  - {id: nmea-cam, protocol: nmea, endpoints: ["cam:eth0", "rx-nav:eth0"]}
```

The **last** endpoint is the source. Each other endpoint connects to it on TCP
10110; with `attrs: {service-proto: UDP 10110}` the source sends to them. A
device has a position while one of its sources has one: there is no holdover for
a position. A device that has a position may pass it on.

### Wireless access: Wi-Fi networks on VLANs

An access point's **Wireless access** (built in) and a router's (a
service) have the same model: their **Wi-Fi networks**, each bridged to one
VLAN of the device's wired side.

```yaml
- id: ap1
  type: ap
  services:
    wireless:
      networks:
        - {id: staff, ssid: Staff, vlan: 10, radio: radio0, security: wpa3_enterprise}
        - {id: guest, ssid: Guest, vlan: 20, radio: radio0, security: wpa2_psk, passphrase: "<guest-psk>"}
        - {id: iot, ssid: IoT, vlan: 30, radio: radio0, security: wpa2_psk, passphrase: "<iot-psk>"}
  interfaces:
    - {id: eth0, vlans: [10, 20, 30]}   # the one uplink: a trunk that carries the three VLANs
    - {id: radio0}                      # the radio: a physical interface
links:
  - {id: w-laptop, a: "ap1:radio0", b: "laptop:wlan0", medium: wireless, wireless_network: staff}
```

| Key | Required | Description |
|---|---|---|
| `id` | yes | the network's id: what a connection names (an SSID need not be unique) |
| `ssid` | yes | the name clients see (at most 32 characters; one per radio) |
| `vlan` | yes, or `untagged` | the VLAN it is bridged to. Never inferred and never VLAN 1 by default |
| `untagged` | | `true`: bridged to the untagged domain of the uplink (its access VLAN, or a trunk's native one) instead |
| `radio` | yes | the physical interface it is on |
| `security` | yes | `open`, `wpa2_psk`, `wpa3_sae`, `wpa2_enterprise`, `wpa3_enterprise` |
| `passphrase` | PSK / SAE | a placeholder (`"<guest-psk>"`) |
| `forwarding` | | a controller-managed access point's: `local` (bridged at the access point, the default) or `tunneled` (to the controller: not simulated, and said so) |

A controller-managed access point (`mode: controller`) names its
`controller` in `services.wireless` (a device with the Wireless controller
service, whose access points are the ones that name it).

**Physical interfaces, VLANs and attachment points stay apart.** The radio
is a physical interface; the uplink is a wired port with its VLANs, as any
port has them (access, trunk, native); a Wi-Fi network is an attachment
point, not a port: its connections are bridged into its VLAN. A wireless
connection at a radio names its network (`wireless_network`) — required
there, an error anywhere else — and several connections share the radio.
The physical view writes the network under the radio's end of each
connection (*SSID “Guest” · A 20*); the Details tab lists the networks
with their VLANs and clients.

What is checked (errors, nothing is added for you): a VLAN-backed
network's VLAN is carried by one of the device's wired ports (a router: or
it has a VLAN interface for it); an untagged network needs a wired port
with an untagged VLAN; the uplink's tagging must agree with the far end's,
by the rules of [port VLANs](#port-vlans-access-trunk-routed); the radio is
a physical interface that no cable but wireless connections uses; each
connection names a network of its radio.

What follows: a client is in its network's VLAN only. Two networks on one
radio share the radio and the uplink, never a frame: Staff and Guest are as
far apart as two VLANs (inter-VLAN traffic needs a routed path, and the
policy on it). DHCP, ARP and broadcasts stay in the network's VLAN unless a
relay sends them on. Frames leave the uplink tagged (or untagged in its
native VLAN) as the port says; the uplink is one cable: its failure cuts
every network of the access point at once, and single points of failure
say so. A cable's latency and loss count once, on the cable they are
written on; the association itself (its beacon wait and association time)
is the access point's. There is no radio-frequency or roaming model.

### Network services (`services`): DHCP and DNS servers

A router, a Layer 3 switch, a routed firewall, a server, a VM or a
container can run a **DHCP server**; a router, a routed firewall, a
server, a VM or a container a **DNS server** (a router's and a
firewall's usually a forwarder: `forwarders` without zones). Both are off
unless written; the Edit tab's *Services* have a switch for each.

```yaml
  - id: srv
    type: server
    services:
      dhcp:
        scopes:
          - network: users                     # a network of the model (IPv4)
            range: 10.10.10.100-10.10.10.199   # the addresses it leases
            gateway: 10.10.10.1                # the default gateway it gives
            dns: [10.10.10.10]                 # the DNS servers it gives
            ntp: [10.10.10.10]                 # optional: the NTP servers it gives (configuration only)
            lease: 8h                          # optional (default 1 day)
            exclude: [10.10.10.150]            # optional: never leased
            reservations:                      # optional: always this address
              - {mac: "02:00:00:00:10:21", ip: 10.10.10.21}
            domain: campus.example             # optional (option 15)
            simulation: {offer_delay: 500ms}   # optional: the scope's simulation attributes
      dns:
        listen: 10.10.10.10                    # optional: the address it answers on (default: all)
        zones:
          - name: campus.example
            records:                           # its own records (A, AAAA, CNAME)
              - {name: www, type: CNAME, value: web.campus.example}
            simulation: {record_ttl: 300}
        forwarders: [192.0.2.53]               # optional: where other names are asked
        reverse_zones: [10.10.0.0/16]          # optional: PTR answers for these networks
    interfaces: [{id: eth0, ip: 10.10.10.10/24}]
```

**DHCP scopes.** Each scope needs its `network`, `range`, `gateway` and
`dns`; a missing one is an error, as is a DHCP server without a scope.
The range lies inside the network and is written `start-end`; it may not
contain the gateway or an address configured statically on a segment the
scope serves (below). The
gateway must be in the network; the lease time is a duration (`8h`,
`1d`, a bare number is in seconds). An exclusion must lie in the range; a
reservation needs a MAC address and an address inside the network that
isn't configured statically there, and two reservations may not share
either.

**Where addresses meet.** A scope serves the segments (broadcast domains)
where its server has an address of the scope's network, and those where a
router relays to the server (`dhcp_relay`). Static addresses and other
scopes' ranges are compared there only, so two sites may use the same
private range, each with its own server. Two scopes of one server, or of
one `networks:` entry, may never overlap. When the segment can't be told
(a server or a static address without a cable, a port that names no VLAN,
a relay address that several servers have, segments that both reach an end
of a VXLAN, EVPN, VPLS, Geneve, OTV, L2TP, pseudowire or `gretap`
relation, which may carry them to each other) it is a warning, not an error,
unless the model draws the two apart: no cable, relation or host leads
from one to the other. The warning about one address on two interfaces
follows the same reasoning: none between such separate parts, and none for
two segments in different VRFs or of link-local addresses.

**DNS zones.** A zone's `name` is a domain. Its A and AAAA records come
from the model: every DNS name (`dns_names`) inside the zone gives one
record per address of its interfaces (shown read-only in the editor, with
the device and interface they come from). A zone's own `records` add A,
AAAA and CNAME records (`name` relative to the zone or ending in it); a
name outside the zone, a record written twice or already derived from a
DNS name, a CNAME next to another record of the same name, and an A record
whose value isn't an IPv4 address (AAAA: IPv6) are errors. A DNS server without a zone is an error; `listen` must be one
of its own addresses; `forwarders` and `reverse_zones` are optional.

**Clients.** A DHCP client is an interface with `ipv4: dhcp`. Its segment
needs a DHCP server: one in its broadcast domain, or a relay on its gateway
interface (`dhcp_relay`); else the consistency check `dhcp-no-server`
reports it. A host's DNS servers come from its lease, else from
`dns_servers`.

### Virtualization: hypervisors, VMs and containers

A hypervisor is a **server with the Hypervisor service**; a container host is
a **server or a VM with the Container engine service**. VMs and containers
are **guests**: each names its `host`, and its network goes through the
host's virtual networking, never through a cable of its own.

```yaml
  - id: hv1
    type: server
    group: rack1
    services:
      hypervisor:
        platform: esxi                       # kvm, esxi, hyperv, proxmox, xen, other
        cluster: prod                        # optional: its HA cluster
        cpu: 64                              # optional inventory: physical cores …
        ram: 512G                            # … and memory (overcommit is reported as info)
        vswitches:
          - name: vSwitch0
            type: standard                   # standard, distributed, linux_bridge, ovs
            uplinks: [vmnic0, vmnic1]        # the host's ports (or a bond), in teaming order
            teaming: active_standby          # active_standby, load_based, source_based, lacp
            mtu: 1500                        # optional
            port_groups:
              - {name: Servers, vlans: 10}                  # access: one VLAN
              - {name: Trunk, vlans: [10, 20], native: 10}  # trunk, with an optional native VLAN
              - {name: VGT, guest_tagging: true}            # the guest tags (VGT)
            simulation: {failover_detection: 1s}
        simulation: {vm_restart: 30}
    interfaces: [vmnic0, vmnic1, vmnic2]
    logical_interfaces:
      # a host interface (VMkernel port): a vnic of the host itself, with its role
      - {id: vmk0, type: vnic, port_group: Servers, role: management, ip: 10.10.0.11/24}
  - id: web1
    type: vm
    host: hv1                                # required: a server with the Hypervisor service
    guest_os: Ubuntu 24.04                   # optional: guest_os, vcpu, ram
    vcpu: 2
    ram: 4G
    logical_interfaces:
      - {id: eth0, type: vnic, port_group: Servers, mac: "00:50:56:01:00:21", ip: 10.10.0.21/24}
  - id: db1
    type: vm
    host: hv1
    logical_interfaces:
      - {id: eth0, type: vnic, passthrough: vmnic2, ip: 10.10.0.40/24}   # PCI passthrough (vf: SR-IOV)
  - id: ctr1
    type: server
    services:
      container_engine:
        engine: docker                       # docker, podman, containerd, lxc, other
        networks:
          - name: bridge
            driver: bridge                   # creates the bridge interface on the host
            interface: docker0
            subnet: 172.17.0.0/16
            gateway: 172.17.0.1              # the bridge interface's address
            nat: true                        # masquerade to the host's address
            range: 172.17.0.100-172.17.0.199 # optional: IPAM, where "next free" takes from
          - {name: lan, driver: macvlan, parent: eth1, subnet: 10.10.0.0/24, gateway: 10.10.0.1, mode: bridge}
          - {name: host, driver: host}
        simulation: {container_start: 2s}
    interfaces: [{id: eth0, ip: 10.20.0.50/24}, eth1]
  - id: web
    type: container
    host: ctr1                               # required: a server or VM with the Container engine
    image: nginx:1.27
    simulation: {restart_policy: always}
    logical_interfaces:
      - id: eth0
        type: veth
        network: bridge
        ip: 172.17.0.2                       # static; without a length it is in the subnet
        aliases: [web.local]                 # optional: DNS aliases on the network
        publish:
          - {host_port: 8080, port: 80, protocol: tcp}    # host_ip: optional
```

**Guests.** A VM or a container needs its `host`: a VM a server with the
Hypervisor service, a container a server or a VM with the Container engine
service (a container in a VM runs inside the VM). A guest has **no physical
interfaces** and **no cables**: `interfaces` on it, or a link end naming it,
is an error, and Connect refuses it (cable its host instead). It is where its
host is: `group` on a guest is an error, and its location is its host's.
Renaming a host updates its guests; deleting a host, or unticking its
service, asks first and lists the guests whose `host` then breaks (they are
reported until moved or deleted). `guest_os`, `vcpu` and `ram` (VMs) and
`image` (containers) are optional facts.

**Hypervisor service** (`services.hypervisor`, servers only; on a VM it is
an error: nested virtualization is not modelled):

| Key | Required | Description |
|---|---|---|
| `platform` | yes | `kvm`, `esxi`, `hyperv`, `proxmox`, `xen` or `other`; it also picks the OUI the MAC generator uses for its VMs |
| `cluster` | | The name of its **HA cluster**: the members restart each other's VMs (see the simulation and the failure analysis) |
| `cpu`, `ram` | | Its inventory: physical cores and memory. With it, the VMs' `vcpu` and `ram` are added up and an overcommit is reported (info) |
| `vswitches` | yes | Its virtual switches (at least one) |
| `simulation` | | The service's simulation attributes (`vm_restart`) |

A **virtual switch** has a `name` (unique on its host), a `type`
(`standard`, `distributed`, `linux_bridge` or `ovs`), its `uplinks` (the
host's ports or aggregates, in teaming order; none: an internal switch), its
`teaming` (`active_standby`, `load_based`, `source_based` or `lacp`; LACP
needs one aggregate of the host as the uplink; without uplinks `teaming` is
an error), an optional `mtu`, its `port_groups` (at least one) and its
`simulation` (`failover_detection`). A port is the uplink of one virtual
switch; an uplink with an address is an error (the host's addresses belong
on host interfaces).

A **port group** has a `name` (unique on its host: a VM names it) and its
VLAN mode, as a port: `vlans` with one VLAN (access) or several (a trunk,
with an optional `native` VLAN among them), or `guest_tagging: true` (the
guest tags; every VLAN of the uplinks passes). Both, or neither, is an
error.

**Virtual NICs** (`type: vnic`, on a VM, or on a hypervisor as its host
interface): `port_group` (a port group of its host) or `passthrough` (a
physical port of its host, bound to the VM; `vf` its SR-IOV virtual
function), never both. A port used for passthrough is exclusive and can't
be an uplink. A host interface has a `role` (`management`, `migration` or
`storage`) and no passthrough. A VM's VLAN subinterfaces (`eth0.10`, type
`virtual`) sit on a vnic whose port group passes their tags (guest tagging
or a trunk). A vnic is Layer 3 like any interface: `ip`, `mac`, `mtu`,
`vrf`; a VM with `layer3: true` routes (a virtual router or firewall).

**Container engine** (`services.container_engine`, servers and VMs):

| Key | Required | Description |
|---|---|---|
| `engine` | yes | `docker`, `podman`, `containerd`, `lxc` or `other` |
| `networks` | yes | Its container networks (at least one) |
| `simulation` | | The service's simulation attributes (`container_start`) |

A **container network** has a `name` (unique on its engine) and a `driver`:

| Driver | Keys | What it is |
|---|---|---|
| `bridge` | `interface` (the bridge it creates on the host, e.g. `docker0`), `subnet`, `gateway` (the bridge interface's address), `nat` (masquerade to the host), `range` | a network behind its host; with NAT its containers reach out with the host's address, and are reached from outside only on their published ports |
| `macvlan` | `parent` (a port, an aggregate or a VLAN subinterface of the host; in a VM a vnic), `subnet`, `gateway`, `mode` (`bridge`, `private`, `vepa`, `passthru`), `range` | its containers have their own MAC addresses on the parent's LAN; the host can't reach them through the parent |
| `ipvlan` | as macvlan, `mode` (`l2`, `l3`) | its containers share the parent's MAC address |
| `overlay` | `subnet`, `gateway`, `hosts` (the other container engines that take part), `range` | a network across hosts (its tunnel between the hosts is not modelled) |
| `host` | — | the container uses its host's interfaces and addresses: its own address is an error |
| `none` | — | no network |

The bridge interface is derived (never written): it appears under the host's
logical interfaces with the gateway's address. A subnet is a network with its
prefix length and no host bits; the gateway lies in it and is not its network
or broadcast address; the `range` (`start-end`) lies in it.

**Container network attachments** (`type: veth`, on a container): its
`network` (a network of its host's engine, or an overlay that lists the
host), its address (`ip`: static, inside the subnet, not the gateway; without
a prefix length it takes the subnet's — the editor's *Next free* takes the
lowest free one of the range; DHCP only on macvlan networks), an optional
`mac` and DNS `aliases`, and `publish` (bridge networks only): published
ports, each `host_port`, `port`, `protocol` (`tcp`, `udp`) and an optional
`host_ip` (an address of the host); a host address and port can be published
once.

**Out of scope.** Kubernetes (pods, services, CNI plugins, ingress) is not
modelled: a Kubernetes node is a container host (`engine: containerd`) with
its networks, its pods are containers. The overlay's tunnel between hosts,
nested virtualization, vMotion (a VM moves only by an HA restart in the
simulation), and a distributed switch spanning hosts (each host's switch is
its own) are not modelled either.

**Validation.** Besides the rules above (a container's address outside its
network's subnet is an error), these consistency checks apply (warnings
unless said): `vswitch-uplink-vlan` (error: the switch port at an uplink
doesn't carry a port group's VLAN), `vnic-network-vlan` (a VM's address
outside the network of its port group's VLAN, or of its passthrough port's),
`duplicate-mac` (one MAC address on two interfaces, vnics included),
`container-parent-vlan` (a macvlan network in another VLAN than its parent),
`ha-restart-portgroup` (a VM of an HA cluster can't restart on another
member: a port group missing there, or a passthrough port) and
`hypervisor-overcommit` (info: more vCPUs or RAM than the host has).

**In the diagrams.** The physical view draws each guest **inside its host's
box** (a container in a VM inside the VM), with the virtual switches and
container networks as bars, their port groups as pills, a wire from each
vnic and veth to its port group or network, and the uplink wires from the
host's ports; the layout keeps positions for the hosts only (dragging a
guest moves its host). The logical view draws each guest as a device whose
second line names its host ("runs on esx-01"), and each bridge or overlay
network with a subnet as a **network of its own host** (dashed; "NAT" when
it masquerades): its members are that host's bridge interface and the
containers on it, never another host's with the same subnet. Its place in
the logical layout is stored under `<host>/<network>` (`ctr1/bridge: [x,
y]`), an id no device or network can have.

**In the analyses.** The path tracer leaves a vnic through its port group's
virtual switch and the uplink its teaming uses (active / standby: the first
that is up; LACP: the bond; load- and source-based: the first that is up),
or through its passthrough port; two guests on one virtual switch (in one
VLAN) or one container network meet inside the host without a cable. NAT is
modelled for container bridges only: a container host forwards for its
bridge networks; with `nat` the source becomes the host's address (SNAT); a
container behind NAT is reached from outside only at its host's address, on
a published port (DNAT; the port numbers are named, not checked); without a
published port it can't be reached. A macvlan container and its own host
can't reach each other. A container's default route is its network's
gateway unless it has one written. Failures: a host takes its guests down,
unless it is in an HA cluster with a member left (its VMs restart there,
except one with a passthrough port); a vnic goes down when every uplink of
its virtual switch is down. Single points of failure add a host for its
guests, a virtual switch with one uplink or uplinks to only one switch, and
a passthrough port.

**In the simulation.** Each virtual switch is a bridge without spanning
tree: it learns its guests, not its uplinks, sends what isn't theirs by its
teaming's uplink, never from one uplink to another, and takes broadcasts
from the active uplink only. When the active uplink goes down it fails over
after its `failover_detection` and announces each guest's MAC address with a
RARP on the new uplink; it fails back when the uplink returns. A host powered
off takes its guests down; in an HA cluster its VMs restart on another member
after `vm_restart` (then their boot time) and are drawn there during the
simulation only. A container host forwards between its bridge networks and
the rest with NAT (shown in the event log and the packet inspector),
forwards published ports to their containers, and a container starts after
its engine's `container_start`; when its host boots or its engine starts
again, its `restart_policy` decides whether it does (`no`, `on-failure`: not
after a clean stop; `always`; `unless-stopped`: unless stopped by hand). The
simulation's events include powering a VM or container off and on, a
host's uplink (shut, flapping, its cable failed) and stopping or starting a
container engine.

### Static routes

`routes` lists the static routes of a device: where traffic to a
destination prefix goes. A device that *forwards* (a router, a Layer 3
switch, a routed firewall, a load balancer, a VPN gateway, a filtering
router, a Layer 3 forwarder System) may have any route; a *host* (server,
VM, container, storage, endpoint, a Layer 2 switch, a transparent firewall,
a filtering bridge or protocol break, a host System) may have routes too.
**A host's default gateway is a static route** to `0.0.0.0/0` (or `::/0`)
via the gateway's address: there is no separate gateway field.

```yaml
devices:
  - id: br-rtr
    type: router
    interfaces:
      - {id: wan1, ip: 198.51.100.2/30}
      - {id: wan2, ip: 203.0.113.6/30}
      - {id: tun0}
    routes:
      - {prefix: 0.0.0.0/0, via: 198.51.100.1, name: default via ISP A}
      - {prefix: 0.0.0.0/0, via: 203.0.113.5, distance: 250, name: floating default}
      - {prefix: 10.10.0.0/16, via: 198.51.100.1, distance: 10}    # these two: equal-cost
      - {prefix: 10.10.0.0/16, via: 203.0.113.5, distance: 10}
      - {prefix: 10.30.0.0/16, interface: tun0}                    # out of an interface
      - {prefix: 192.0.2.0/24, via: 198.51.100.1, interface: wan1} # both
      - {prefix: 198.18.0.0/15, blackhole: true}                   # a null route
      - {prefix: 0.0.0.0/0, vrf: GUEST, blackhole: true}           # in a VRF
  - id: pc1
    type: endpoint
    interfaces:
      - {id: eth0, ip: 10.20.10.50/24}
    routes:
      - {prefix: 0.0.0.0/0, via: 10.20.10.1}                       # the default gateway
```

| Key | Description |
|---|---|
| `prefix` | required: the destination, an IPv4 or IPv6 prefix with its length. `0.0.0.0/0` and `::/0` are default routes. |
| `via` | the next-hop address, without a prefix length, of the same family as `prefix` |
| `interface` | the exit interface: an interface id of the same device |
| `blackhole` | `true`: traffic to the prefix is dropped (a null route). A blackhole route has no `via` and no `interface`. |
| `distance` | administrative distance, 1–255. Among routes to the same prefix the lowest distance is used; a route with a higher distance is a *floating* backup that takes over when the better one can't be used. |
| `metric` | optional, a whole number ≥ 0: among routes with the same prefix and distance the lowest metric is used |
| `vrf` | the VRF the route belongs to (the same names as `vrf` on interfaces); without it the default table |
| `name`, `description`, `attrs` | |

* A route needs a next hop: `via`, `interface`, both, or `blackhole: true`.
* Several routes may have the same prefix: with the same distance and metric
  they are **equal-cost** (all used), with a higher distance they are
  **floating** backups.
* A route is identified by its place in its device's list; in the app it is
  `route:<device>:<index>`. The order of the list means nothing else: the
  diagram, the details and the route selection sort routes by VRF,
  prefix, distance, metric and next hop.
* Errors: a missing or invalid prefix; a `via` that isn't an address (or has
  a prefix length, or the wrong family); an `interface` the device doesn't
  have; no next hop; `blackhole: true` together with `via` or `interface`; a
  distance outside 1–255; a metric that isn't a whole number ≥ 0; routes on a
  device whose type has no routing table. A prefix with bits set beyond its
  length is a *warning*: the route is for the whole prefix. A route with an
  error is left out of the model (and kept in the file).
* **Route selection** (used by the next-hop line, the details and the
  analyses): the longest matching prefix among the usable routes and the
  connected networks (every interface address with its prefix length, in the
  interface's VRF, distance 0); for that prefix the lowest distance, then the
  lowest metric; what is left is used together. **A missing `distance` is
  taken as 1** and a missing metric as 0, the usual defaults for static
  routes. A route is usable while its next hop resolves: directly connected
  (in a network of an interface of the device in the route's VRF; with an
  exit interface, in a network of that interface, unless the interface has no
  address of its own, as an unnumbered or tunnel interface), or
  **recursively** through another route of the same VRF, but **never through
  a default route**. Under a failure (the failure analysis, the what-if, the
  simulation) a route is withdrawn, and a floating route takes over, only
  when the interface it resolves through goes down; a next hop that fails
  behind a switch is not known to the router (there is no route tracking):
  the route stays in use and its traffic is lost. This is a model of static
  routing, not of any one vendor's implementation.
* The **consistency checks** for routes (see [Consistency
  checks](#consistency-checks)) report a next hop that is the device's own
  address, one that is neither connected nor resolvable (or connected only
  in another VRF), one outside the exit interface's networks, an exit
  interface that can't forward (a loopback, a member port of an aggregate, a
  port without a cable, another VRF), the same route twice, and routes to one
  prefix at one distance that contradict each other.
* Display: in the **logical view** the device's box has a **route table**
  per VRF (*Routes*, *Routes · VRF GUEST*), a line per route, written
  `prefix via address dev interface AD distance metric metric` or `prefix
  blackhole` (only what is written). A route whose next hop is an interface
  of another device has a thin **dotted line with an arrow** from its line
  to that interface's row; for a route with only an exit interface, to the
  far end of its cable or to a tunnel's destination. The **Routes** switch
  (in Filters) hides tables and lines; their room stays, so nothing moves.
  The physical view doesn't show routes. Selecting a route highlights its
  device, its exit interface and the interface (and device) its next hop
  belongs to.
* Editing keeps routes valid: renaming an interface updates the routes that
  leave through it; deleting it leaves them as errors to fix.

## Device settings (`config_profiles`, `port_profiles`, `custom_settings`, `roles`)

A managed network device can carry its configuration: the hostname and banners, management and AAA, users and roles,
logging and SNMP, security and Layer 2 or Layer 3 settings. Every setting is
defined once in a **catalog** (`src/model/settings-catalog.ts`): its id, value
type and range, the device classes it applies to, a legend text and an example,
and whether the simulation uses it. The editor, the validation, the export and
this page all read it; a new setting is one entry there.

The device classes, as `applies` names them:

| Class | Devices | Settings |
|---|---|---|
| `l2switch`, `l3switch` | a switch, by `layer3` | management, Layer 2; a Layer 3 switch also Layer 3 |
| `router` | a router | management, Layer 3 |
| `firewall` | a firewall, routed or transparent | management, Layer 3 except turning routing on |
| `appliance_l3` | a VPN gateway, a load balancer | the same as a firewall |
| `appliance` | an access point, an IDS/IPS, a Security gateway | management only: system, remote access, users, AAA, time and logging, SNMP, crypto, and LLDP / CDP per port |

Any other device (a server, a VM, a container, storage, an endpoint, a cloud, a
System, equipment, an unmanaged switch) holds no `settings`, `profiles` or
`users`: writing them is an error.

```yaml
config_profiles:                 # device profiles
  - id: hardening
    label: Hardening
    settings:
      management: {telnet: false, ssh: true}
      security: {proxy_arp: false}     # a port setting here is the default of every port
    users:
      - {name: netadmin, role: admin, auth: password, secret: "vault:net/netadmin"}
port_profiles:                   # port settings only
  - {id: user-port, label: User port, settings: {l2: {portfast: true, bpdu_guard: true}}}
roles:                           # custom roles; the six built-in ones are in code
  - {id: noc, base: operator, add: [logs.manage], remove: [interfaces.shutdown], vendor_hints: {cisco-ios: "privilege 10"}}
custom_settings:                 # your own settings; ids become custom.<id>
  - {id: fan_mode, label: Fan mode, type: enum, values: [quiet, normal, max], scope: device, applies: [router]}
devices:
  - id: sw1
    type: switch
    profiles: [hardening]        # in order: a later profile wins
    settings: {l2: {stp_mode: rstp, stp_priority: 4096}}
    users: [...]
    x-cisco-ios: {"spanning-tree extend": "system-id"}
    interfaces:
      - {id: p1, profiles: [user-port], settings: {l2: {bpdu_guard: false}}}
```

* **`settings` is nested by category.** The setting `l2.stp_priority` is
  `settings: {l2: {stp_priority: 4096}}`; the id is the same in the editor, the
  export and the documentation. A key without a value is an error: write one or
  delete the key.
* **Not stated is never defaulted.** A setting nobody wrote has no value. It is
  not exported, it is not "off", and the coverage view and the export's
  `not_stated` list it. *Absent* is not *disabled*: `telnet: false` is a
  statement, no `telnet` key is not.
* **Features and their details.** Many settings only matter while another is on:
  `ssh_version` while `management.ssh` is, `snmp.v3_users` while the version
  includes v3. A detail may be written while its feature is off or not stated;
  it is kept and exported, and has no effect while the feature is written off
  (the coverage view then counts it as not applicable). The editor shows a
  feature as one switch and its details only while it is on; it draws "not
  stated" as off and says "not in the configuration", and writes nothing until
  you act.
* **A feature its list implies.** `logging.ntp`, `logging.syslog`,
  `aaa.enabled`, `l2.dhcp_snooping`, `l2.arp_inspection` and
  `l2.port_security` state whether the feature is on. Not stated, the feature
  is on while its main detail is written (`ntp_servers`, `syslog_servers`,
  `aaa.servers`, `dhcp_snooping_vlans`, `arp_inspection_vlans`,
  `port_security_max_macs`), so a list alone means what it always meant;
  `ntp: false` beside a list turns it off and keeps the list.
* **Servers: a host or a row.** Each entry of `ntp_servers` and `syslog_servers`
  is a plain host, or a row that says more: `{host: time.example.net, nts: true}`.
  A plain host is kept and written back as one. An NTP server's `key` is the
  number of an entry of `ntp_keys`; one that is not there is an error. `ntp_key`,
  of earlier versions, still loads and is exported as before: one key without a
  number or an algorithm, for the servers that name none.
* **Which value wins**, weakest first: the device profiles in the order listed,
  the device's own value, the port profiles in order, the port's own value. A
  port setting written on a device, or in a device profile, is the default of
  every port of that device. A setting of a device profile that does not apply to
  the device's class is skipped, so one Hardening profile serves routers and
  switches; the same setting written on the device or the port itself is an
  error.
* **On an IDS/IPS and a Security gateway only the management interfaces**
  (`management:`) hold port settings and port profiles. Their other ports are
  inspected or belong to a security domain: the device itself speaks nothing
  there, and LLDP or CDP would tell one domain about the other. `settings` or
  `profiles` on such a port is an error, and a port setting written on the device
  or in a device profile is the default of its management interfaces alone. A
  `management.interface` or `logging.source_interface` that is not a management
  interface is reported.
* **A custom setting without `applies`** is for every class, so also for
  VPN gateways, load balancers, access points, IDS/IPS and Security gateways.
  Name the classes to limit it.
* **Profiles are flat.** A profile cannot list profiles. They are per model: a
  starter profile (Hardening, Campus access switch, Core router, User port,
  Uplink, AP port, Server port) is copied into the model and is yours to change.
* **Secrets are references, never values.** A secret setting, a table's secret
  column and a user's `secret` hold a reference such as `vault:net/netadmin`. A
  literal is an error, is not kept in the model and is never exported. A user's
  `ssh_keys` hold public keys, which are no secret, or references. In
  `x-<vendor>` blocks, vendor hints and free text, where text is allowed, a
  complete public SSH key (`ssh-ed25519 …`, `ssh-rsa …`, `ecdsa-sha2-…`) is no
  secret and is kept.
* **Settings the model already writes elsewhere** keep that key: `hostname`,
  `description`, `admin_state` and `mtu`. They are shown with the others, but
  writing them under `settings:` is an error that names the key to use.
* **Users.** A user has a `name`, a `role`, an `auth` and:

  | Key | Values | Meaning |
  |---|---|---|
  | `auth` | `password` (when not written), `ssh-key`, `aaa` | `ssh-key`: no password; `aaa`: the AAA servers decide, `secret` and `ssh_keys` are not used (a warning) |
  | `secret` | a secret reference | the password. With `auth: ssh-key`, the older form of one key |
  | `secret_form` | `plain`, `sha512`, `scrypt`, `pbkdf2`, `encrypted` | what the reference holds: the password itself, a finished hash, or the text the device's own configuration shows. Not with `ssh-key` |
  | `ssh_keys` | one or a list, at most 16 | each a complete public key on one line (`ssh-ed25519 AAAA… comment`; Ed25519, RSA or ECDSA) or a secret reference. With `auth: password` a second way in |
  | `full_name` | one line | the person or purpose |

  A text in `ssh_keys` that is neither is an error, and the message does not
  repeat it: it may be a private key. A key is listed once, whatever its comment.
* **The source of each service.** SSH, HTTPS, SNMP, NTP, syslog and AAA use
  `management.interface` and `management.vrf`. A row of `management.sources`
  gives one service another `interface`, `vrf` or both; an AAA server's own
  `interface` or `vrf` wins over that, and `logging.source_interface` comes
  after the syslog row. An interface brings its own VRF. A source stated in a
  row also decides where NTP, syslog and AAA requests leave from, in the
  analysis and in the simulation. `management.interface` alone does not: the
  routes decide (but see the management interfaces of an IDS/IPS and a Security
  gateway).
* **Management access** is decided the same way in Trace path and in the
  simulation, for SSH (on its `ssh_port`), Telnet, HTTP, HTTPS and SNMP:

  | The settings say | A request to the port |
  |---|---|
  | the service is on | is answered |
  | the service is off | is refused, also when a relation uses the port |
  | nothing about the service | undecided: the device's own default decides. A relation the device serves on that port, or a monitoring server that lists the device, says that it is used, and it is answered. The simulation takes what stays undecided as closed and says why |
  | `allowed_networks` | is refused when its source, as it arrives after NAT, is in none of them. They limit both families: a list of IPv4 networks refuses every IPv6 source. In the simulation a login gets a reset, an SNMP query no answer |
  | a VRF for the service | is refused at an address in another VRF |
  | an interface for the service | is undecided at another interface's address, unless a relation uses the port |

  An IDS/IPS and a Security gateway answer at their management interfaces only.
  The device's `input` or `control-plane` rules come first and are a condition of
  their own. Where another service of the device listens on the port, that
  service answers. No login, user or community is checked.
* **Trap receivers** are hosts, or rows `{host, version, user}`; a list of plain
  hosts stays one. The `user` is one of `snmp.v3_users`, a v3 user's `view` one
  of `snmp.views`: a name that is not there is an error.
* **Roles.** The built-in roles are `admin`, `network-engineer`,
  `security-admin`, `operator` (limited), `auditor` and `read-only` (both
  read-only), over a vocabulary of twelve permissions. A custom role names a
  `base`, permissions to `add` and to `remove`, and `vendor_hints` (free text
  for a vendor's own privilege levels). A user names a `role` that exists. A
  built-in role has a hint only where the vendor's own level means its
  permissions: `privilege 15` is every right, so only `admin` has it.
* **`x-<vendor>`** blocks (on a device, a port or a profile) pass through to the
  device configuration export as written: each key with one scalar, or a list of
  scalars for a command that repeats (`"logging host": [10.0.0.1, 10.0.0.2]`).
  NetAtlas does not validate them, and
  limits their size.
* **Limits** (errors): 64 profiles, 32 profiles per object, 200 settings per
  object, 100 custom settings, 64 users, 64 roles; text values have character
  rules (no control, bidi or line-separator characters; a banner has at most
  2,000 characters and 40 lines).


In `management.allowed_networks` and `snmp.allowed_networks`, a network with host bits
set (`10.0.99.5/24`) is a warning; it counts and exports as its network, each network once.

**The catalog.** Every setting, as the catalog in the code defines it (a test keeps this table equal to it). "configuration only": the simulation does not use it.

| id | scope | applies to | value | meaning | example | simulated |
|---|---|---|---|---|---|---|
| `system.hostname` (the `hostname` key) | device | every class | text (name) | The name the device calls itself (prompt, logs, SNMP sysName) | `core-sw-1` | configuration only |
| `system.domain_name` | device | every class | text (domain) | The DNS domain the device appends to its hostname and to short names | `example.net` | configuration only |
| `system.timezone` | device | every class | text (timezone) | The time zone of its clock, logs and timestamps (an IANA zone or UTC with an offset) | `Europe/Berlin` | configuration only |
| `system.contact` | device | every class | text (line) | Who is responsible for the device (also SNMP sysContact) | `noc@example.net` | configuration only |
| `system.location` | device | every class | text (line) | Where the device is (also SNMP sysLocation) | `Building A, rack 3` | configuration only |
| `management.banner_pre_login` | device | every class | banner | The text shown before a user logs in (a legal notice) | `"Authorized access only."` | configuration only |
| `management.banner_post_login` | device | every class | banner | The text shown after a user has logged in (message of the day) | `"Changes need a ticket."` | configuration only |
| `management.ssh` | device | every class | bool | Whether the device accepts SSH logins | `true` | yes |
| `management.ssh_version` | device | every class | 2 / 1-2 | The SSH protocol versions it accepts (2 only, or 1 and 2) | `"2"` | configuration only |
| `management.ssh_timeout` | device | every class | 1–3600 s | How long an SSH login may take before the device drops it (seconds) | `60` | configuration only |
| `management.ssh_password_login` | device | every class | bool | Whether SSH accepts passwords (off: SSH keys only) | `false` | configuration only |
| `management.ssh_port` | device | every class | 1–65535 | The TCP port SSH answers on (not stated: 22) | `22` | yes |
| `management.telnet` | device | every class | bool | Whether the device accepts Telnet logins (unencrypted) | `false` | yes |
| `management.http` | device | every class | bool | Whether its web interface answers on HTTP (unencrypted) | `false` | yes |
| `management.https` | device | every class | bool | Whether its web interface answers on HTTPS | `true` | yes |
| `management.vrf` | device | every class | text (name) | The VRF its management traffic uses (one of its interfaces’ VRFs) | `mgmt` | yes |
| `management.interface` | device | every class | text (name) | The interface its management traffic leaves by and is answered from (one of its interfaces) | `mgmt0` | yes |
| `management.sources` | device | every class | rows: service, interface, vrf | The services that use another interface or VRF than the management interface and VRF | `[{service: syslog, interface: Loopback0}]` | yes |
| `management.allowed_networks` | device | every class | list of cidr | The networks management logins may come from; others are refused | `[10.0.99.0/24]` | yes |
| `management.console_timeout` | device | every class | 0–1440 min | Idle minutes before a console session is closed (0: never) | `10` | configuration only |
| `management.vty_timeout` | device | every class | 0–1440 min | Idle minutes before an SSH or Telnet session is closed (0: never) | `10` | configuration only |
| `management.session_limit` | device | every class | 1–64 | The most management sessions at the same time | `4` | configuration only |
| `management.ssh_auth_retries` | device | every class | 1–5 | Failed SSH authentication attempts before the session is dropped | `3` | configuration only |
| `management.aux_port` | device | Router | bool | Whether the auxiliary (modem) port accepts logins | `false` | configuration only |
| `management.tcp_keepalives` | device | every class | bool | Whether idle management TCP sessions are probed and closed when dead | `true` | configuration only |
| `management.enable_secret` | device | every class | secret reference | The secret for privileged mode (enable), as a reference to a vault | `vault:net/enable` | configuration only |
| `management.enable_secret_form` | device | every class | plain / sha512 / scrypt / pbkdf2 / encrypted | What the reference holds: plain text, a finished hash, or the text the device’s configuration shows | `scrypt` | configuration only |
| `users.password_min_length` | device | every class | 1–128 | The shortest password a local user may set | `12` | configuration only |
| `users.password_complexity` | device | every class | bool | Whether passwords must mix character classes | `true` | configuration only |
| `users.password_min_upper` | device | every class | 0–16 | The fewest upper-case letters a password must hold | `1` | configuration only |
| `users.password_min_lower` | device | every class | 0–16 | The fewest lower-case letters a password must hold | `1` | configuration only |
| `users.password_min_digits` | device | every class | 0–16 | The fewest digits a password must hold | `1` | configuration only |
| `users.password_min_special` | device | every class | 0–16 | The fewest special characters (neither letter nor digit) a password must hold | `1` | configuration only |
| `users.password_hash` | device | every class | strongest / sha512 / scrypt / pbkdf2 | How local passwords are stored (a one-way hash: the strongest the device has, or a named one) | `scrypt` | configuration only |
| `users.lockout_attempts` | device | every class | 0–100 | Failed logins before the account is locked (0: no lockout) | `5` | configuration only |
| `users.lockout_time` | device | every class | 1–86400 s | How long a locked account stays locked (seconds) | `900` | configuration only |
| `users.lockout_window` | device | every class | 1–86400 s | Failed logins count towards the lockout when they fall within this time (seconds) | `60` | configuration only |
| `users.password_history` | device | every class | 0–64 | How many earlier passwords a new one must differ from (0: none) | `5` | configuration only |
| `users.password_max_age` | device | every class | 0–9999 days | Days until a password has to be changed (0: never) | `180` | configuration only |
| `users.password_min_changed` | device | every class | 0–64 | The fewest characters in which a new password differs from the last one | `4` | configuration only |
| `aaa.enabled` | device | every class | bool | Whether logins are checked with RADIUS or TACACS+ servers (not stated with servers listed: on) | `true` | configuration only |
| `aaa.servers` | device | every class | rows: host, protocol, key (secret), port, timeout, interface, vrf | The RADIUS and TACACS+ servers it asks, in order, each with its shared key as a reference | `[{host: 10.0.99.5, protocol: tacacs, key: "vault:net/tacacs"}]` | configuration only |
| `aaa.authentication_order` | device | every class | list of local / radius / tacacs | The methods a login is checked with, in order | `[tacacs, local]` | configuration only |
| `aaa.accounting` | device | every class | bool | Whether logins, commands and the sessions of ports with port access control are reported to the AAA servers | `true` | configuration only |
| `aaa.authorization` | device | every class | list of login / commands | What the AAA servers decide after the login: the user’s rights (login), each command (commands) | `[login, commands]` | configuration only |
| `aaa.fail_through` | device | every class | bool | Whether the next method is asked when one refuses the login (off: only when it does not answer) | `false` | configuration only |
| `aaa.console_order` | device | every class | list of local / radius / tacacs | The methods a console login is checked with (not stated: the authentication order) | `[local]` | configuration only |
| `aaa.dynamic_authorization` | device | every class | bool | Whether the RADIUS servers may change or end a running session (RFC 5176) | `true` | configuration only |
| `logging.ntp` | device | every class | bool | Whether its clock follows NTP servers (not stated with servers listed: on) | `true` | configuration only |
| `logging.ntp_servers` | device | every class | hosts, or rows: host, key, prefer, fast_start, nts | The time servers its clock follows, each a host or a row (the simulation asks those that are NTP servers of the model) | `[10.0.99.10, {host: time.example.net, nts: true}]` | configuration only |
| `logging.ntp_keys` | device | every class | rows: id, algorithm, key (secret) | The keys NTP packets are authenticated with, each with its number and algorithm; a server names one by its number | `[{id: 1, algorithm: sha-256, key: "vault:net/ntp"}]` | configuration only |
| `logging.ntp_key` | device | every class | secret reference | One key without a number or an algorithm, as a reference, for every server that names no key (use ntp_keys) | `vault:net/ntp` | configuration only |
| `logging.syslog` | device | every class | bool | Whether it sends its log messages to syslog servers (not stated with servers listed: on) | `true` | configuration only |
| `logging.syslog_servers` | device | every class | hosts, or rows: host, transport, port, ca (secret), peer_name, severity | The servers its log messages are sent to, each a host or a row | `[10.0.99.20, {host: 10.0.99.21, transport: tls, ca: "vault:pki/log-ca"}]` | configuration only |
| `logging.source_interface` | device | every class | text (name) | The interface its log messages are sent from (one of its interfaces) | `Loopback0` | configuration only |
| `logging.config_changes` | device | every class | bool | Whether every configuration change is logged (who, what, when) | `true` | configuration only |
| `logging.login_events` | device | every class | bool | Whether successful and failed logins are logged | `true` | configuration only |
| `logging.syslog_severity` | device | every class | emergency / alert / critical / error / warning / notice / informational / debugging | The least severe message it sends to the syslog servers | `informational` | configuration only |
| `logging.syslog_facility` | device | every class | kern / user / daemon / auth / syslog / local0 / local1 / local2 / local3 / local4 / local5 / local6 / local7 | The facility its syslog messages carry (not stated: each message keeps its own) | `local6` | configuration only |
| `logging.buffer_size` | device | every class | 4096–2147483647 bytes | The size of its local log buffer (bytes) | `65536` | configuration only |
| `logging.timestamps` | device | every class | none / uptime / datetime / datetime-ms / datetime-ms-tz | How its log messages are stamped (tz: with the time zone) | `datetime-ms` | configuration only |
| `logging.sflow` | device | Layer 2 switch, Layer 3 switch, Router, Firewall, VPN gateway / load balancer | bool | Whether it sends samples of its traffic to collectors (not stated with collectors listed: on) | `true` | configuration only |
| `logging.sflow_collectors` | device | Layer 2 switch, Layer 3 switch, Router, Firewall, VPN gateway / load balancer | hosts, or rows: host, port | Where it sends its samples, each a host or a row | `[10.0.99.50]` | configuration only |
| `logging.sflow_sample_rate` | device | Layer 2 switch, Layer 3 switch, Router, Firewall, VPN gateway / load balancer | 256–16777216 | One packet in this many is sampled | `16384` | configuration only |
| `logging.sflow_interval` | device | Layer 2 switch, Layer 3 switch, Router, Firewall, VPN gateway / load balancer | 1–3600 s | How often it sends the counters of its ports (seconds) | `20` | configuration only |
| `logging.sflow_port` | interface | Layer 2 switch, Layer 3 switch, Router, Firewall, VPN gateway / load balancer | bool | Whether the port’s traffic is sampled (not stated: as the device) | `false` | configuration only |
| `snmp.enabled` | device | every class | bool | Whether the device answers SNMP | `true` | yes |
| `snmp.version` | device | every class | v2c / v3 / v2c-v3 | The SNMP versions it answers | `v3` | configuration only |
| `snmp.communities` | device | every class | rows: community (secret), access | The v2c communities it answers (a community is a password: a reference only) | `[{community: "vault:net/snmp-ro", access: read-only}]` | configuration only |
| `snmp.v3_users` | device | every class | rows: name, auth, auth_key (secret), priv, priv_key (secret), access, view | The v3 users, their authentication and privacy, with their keys as references | `[{name: monitor, auth: sha-256, auth_key: "vault:net/snmp-auth", priv: aes-128, priv_key: "vault:net/snmp-priv"}]` | configuration only |
| `snmp.views` | device | every class | rows: name, oid, mode | The parts of the SNMP tree a v3 user can be limited to; a view may have several rows | `[{name: interfaces, oid: 1.3.6.1.2.1.2, mode: include}]` | configuration only |
| `snmp.allowed_networks` | device | every class | list of cidr | The networks that may query it by SNMP; others are refused | `[10.0.99.0/24]` | yes |
| `snmp.trap_receivers` | device | every class | hosts, or rows: host, version, user | Where it sends its SNMP traps, each a host or a row | `[10.0.99.30, {host: 10.0.99.31, version: v3, user: monitor}]` | configuration only |
| `discovery.lldp` | interface | every class | bool | Whether the port sends and receives LLDP (written on the device: every port’s) | `true` | configuration only |
| `discovery.cdp` | interface | every class | bool | Whether the port sends and receives CDP (written on the device: every port’s) | `false` | configuration only |
| `crypto.fips_mode` | device | every class | bool | Whether only FIPS-approved algorithms are used | `true` | configuration only |
| `crypto.ssh_host_key_type` | device | every class | rsa-2048 / rsa-3072 / rsa-4096 / ecdsa-p256 / ecdsa-p384 / ed25519 | The algorithm (and size) of its SSH host key | `ed25519` | configuration only |
| `crypto.ssh_ciphers` | device | every class | list of aes128-ctr / aes192-ctr / aes256-ctr / aes128-gcm / aes256-gcm / chacha20-poly1305 | The SSH ciphers it offers | `[aes256-gcm, chacha20-poly1305]` | configuration only |
| `crypto.ssh_kex` | device | every class | list of curve25519-sha256 / ecdh-sha2-nistp256 / ecdh-sha2-nistp384 / ecdh-sha2-nistp521 / diffie-hellman-group14-sha256 / diffie-hellman-group16-sha512 | The SSH key exchanges it offers | `[curve25519-sha256]` | configuration only |
| `crypto.ssh_macs` | device | every class | list of hmac-sha2-256 / hmac-sha2-512 / hmac-sha2-256-etm / hmac-sha2-512-etm | The SSH message authentication codes it offers | `[hmac-sha2-256-etm]` | configuration only |
| `crypto.tls_min_version` | device | every class | 1.2 / 1.3 | The lowest TLS version its HTTPS and API accept | `"1.2"` | configuration only |
| `security.directed_broadcast` | interface | Layer 3 switch, Router, Firewall, VPN gateway / load balancer | bool | Whether a packet to the broadcast address of the port’s subnet is sent out as a broadcast (RFC 2644: off) | `false` | yes |
| `security.proxy_arp` | interface | Layer 3 switch, Router, Firewall, VPN gateway / load balancer | bool | Whether the port answers ARP for addresses it has a route to on another interface | `false` | yes |
| `security.icmp_redirects` | interface | Layer 3 switch, Router, Firewall, VPN gateway / load balancer | bool | Whether it tells a sender of a better next hop on the same subnet (ICMP redirect) | `false` | yes |
| `security.icmp_unreachables` | interface | Layer 3 switch, Router, Firewall, VPN gateway / load balancer | bool | Whether it answers what it can’t deliver with ICMP destination unreachable | `true` | yes |
| `security.source_routing` | device | Layer 3 switch, Router, Firewall, VPN gateway / load balancer | bool | Whether it honours IP source-route options | `false` | configuration only |
| `security.urpf` | interface | Layer 3 switch, Router, Firewall, VPN gateway / load balancer | off / strict / loose | Checks a packet’s source: strict (route back out of this port), loose (any route), off | `strict` | configuration only |
| `security.icmp_mask_reply` | interface | Layer 3 switch, Router, Firewall, VPN gateway / load balancer | bool | Whether it answers ICMP address-mask requests | `false` | configuration only |
| `security.ip_options` | device | Layer 3 switch, Router, Firewall, VPN gateway / load balancer | forward / ignore / drop | What it does with packets that carry IP options | `drop` | configuration only |
| `security.ipv6_rh0_drop` | device | Layer 3 switch, Router, Firewall, VPN gateway / load balancer | bool | Whether IPv6 packets with a type-0 routing header are dropped (RFC 5095) | `true` | configuration only |
| `security.gratuitous_arp_send` | interface | Layer 3 switch, Router, Firewall, VPN gateway / load balancer | bool | Whether the port announces its address with a gratuitous ARP when it comes up | `true` | yes |
| `security.gratuitous_arp_accept` | interface | Layer 3 switch, Router, Firewall, VPN gateway / load balancer | bool | Whether an unsolicited ARP reply updates the port’s ARP table | `false` | yes |
| `l2.stp_mode` | device | Layer 2 switch, Layer 3 switch | rstp / mstp / pvst / stp / off | Its spanning-tree protocol: RSTP, MSTP, Rapid PVST+, STP, or off | `rstp` | yes |
| `l2.stp_priority` | device | Layer 2 switch, Layer 3 switch | 0–61440, step 4096 | Its bridge priority (lower wins the root election), a multiple of 4096 | `4096` | yes |
| `l2.stp_vlan_priority` | vlan | Layer 2 switch, Layer 3 switch | VLAN range: number | MSTP or Rapid PVST+: its bridge priority per VLAN (range: priority) | `{"10": 4096, "20-29": 8192}` | yes |
| `l2.mst_region` | device | Layer 2 switch, Layer 3 switch | text (name) | The name of its MST region: switches share instances only when name, revision and VLANs agree | `CAMPUS` | configuration only |
| `l2.mst_revision` | device | Layer 2 switch, Layer 3 switch | 0–65535 | The revision number of its MST region, the same on every switch of it | `1` | configuration only |
| `l2.mst_instances` | device | Layer 2 switch, Layer 3 switch | rows: id, vlans | Which VLANs share a spanning tree; its priority is the one of its VLANs (l2.stp_vlan_priority) | `[{id: 1, vlans: "10,20"}, {id: 2, vlans: "30-39"}]` | configuration only |
| `l2.portfast` | interface | Layer 2 switch, Layer 3 switch | bool | Whether the port forwards at once as an edge port (for hosts, never for uplinks) | `true` | yes |
| `l2.bpdu_guard` | interface | Layer 2 switch, Layer 3 switch | bool | Whether the port shuts down when a BPDU arrives | `true` | yes |
| `l2.root_guard` | interface | Layer 2 switch, Layer 3 switch | bool | Whether the port refuses a better root bridge behind it | `false` | yes |
| `l2.stp_cost` | interface | Layer 2 switch, Layer 3 switch | 1–200000000 | The port’s path cost to the root; lower is preferred (not stated: by its speed) | `20000` | yes |
| `l2.stp_port_priority` | interface | Layer 2 switch, Layer 3 switch | 0–240, step 16 | Decides between equal paths; lower wins, a multiple of 16 (not stated: 128) | `64` | yes |
| `l2.loop_guard` | interface | Layer 2 switch, Layer 3 switch | bool | Whether a port that stops receiving BPDUs is blocked rather than forwarding | `true` | configuration only |
| `l2.port_auth` | interface | Layer 2 switch, Layer 3 switch | off / dot1x / mab / dot1x-mab | Port-based access control: off, 802.1X, MAC authentication bypass, or both | `dot1x-mab` | configuration only |
| `l2.port_auth_clients` | interface | Layer 2 switch, Layer 3 switch | 1–256 | The most clients that may sign in on the port | `2` | configuration only |
| `l2.port_auth_reauth` | interface | Layer 2 switch, Layer 3 switch | 0–65535 s | Seconds until a client has to sign in again (0: never) | `3600` | configuration only |
| `l2.port_auth_fail_vlan` | interface | Layer 2 switch, Layer 3 switch | 1–4094 | The VLAN of a client whose sign-in was refused | `998` | configuration only |
| `l2.port_auth_critical_vlan` | interface | Layer 2 switch, Layer 3 switch | 1–4094 | The VLAN of a client while no RADIUS server answers | `997` | configuration only |
| `l2.port_security` | interface | Layer 2 switch, Layer 3 switch | bool | Whether the port limits the MAC addresses it learns (not stated with a limit written: on) | `true` | configuration only |
| `l2.port_security_max_macs` | interface | Layer 2 switch, Layer 3 switch | 1–4096 | The most MAC addresses the port learns | `2` | configuration only |
| `l2.port_security_violation` | interface | Layer 2 switch, Layer 3 switch | protect / restrict / shutdown | What the port does with a further MAC address: drop it, drop and log, or shut down | `restrict` | configuration only |
| `l2.storm_control` | interface | Layer 2 switch, Layer 3 switch | 0.01–100 % | The share of the port’s bandwidth broadcasts may use before they are dropped (percent) | `5` | configuration only |
| `l2.ip_source_guard` | interface | Layer 2 switch, Layer 3 switch | bool | Whether the port drops IP packets whose source is not in the DHCP snooping table | `true` | configuration only |
| `l2.trunk_negotiation` | interface | Layer 2 switch, Layer 3 switch | bool | Whether the port negotiates trunking (DTP) | `false` | configuration only |
| `l2.udld` | interface | Layer 2 switch, Layer 3 switch | off / normal / aggressive | Unidirectional link detection on the port (normal: reports a one-way link; aggressive: also disables the port) | `aggressive` | configuration only |
| `l2.dhcp_snooping` | device | Layer 2 switch, Layer 3 switch | bool | Whether it inspects DHCP, so that only trusted ports may answer (not stated with VLANs listed: on) | `true` | configuration only |
| `l2.dhcp_snooping_vlans` | device | Layer 2 switch, Layer 3 switch | list of vlan | The VLANs whose DHCP it inspects (only trusted ports may answer) | `["10", "20-29"]` | configuration only |
| `l2.dhcp_snooping_trusted` | interface | Layer 2 switch, Layer 3 switch | bool | Whether DHCP servers may answer through the port | `false` | configuration only |
| `l2.arp_inspection` | device | Layer 2 switch, Layer 3 switch | bool | Whether it checks ARP against the DHCP snooping table (not stated with VLANs listed: on) | `true` | configuration only |
| `l2.arp_inspection_vlans` | device | Layer 2 switch, Layer 3 switch | list of vlan | The VLANs whose ARP it checks against the DHCP snooping table | `["10"]` | configuration only |
| `l2.arp_inspection_trusted` | interface | Layer 2 switch, Layer 3 switch | bool | Whether ARP through the port skips dynamic ARP inspection | `false` | configuration only |
| `l2.unused_ports_vlan` | device | Layer 2 switch, Layer 3 switch | 1–4094 | The VLAN its unused ports are parked in (never VLAN 1) | `999` | configuration only |
| `l2.unused_ports_shutdown` | device | Layer 2 switch, Layer 3 switch | bool | Whether ports without a cable are administratively down | `true` | configuration only |
| `l3.ip_routing` | device | Layer 3 switch, Router | bool | Whether it routes IPv4 between its interfaces | `true` | configuration only |
| `l3.ipv6_unicast_routing` | device | Layer 3 switch, Router | bool | Whether it routes IPv6 between its interfaces | `true` | configuration only |
| `l3.ecmp_max_paths` | device | Layer 3 switch, Router, Firewall, VPN gateway / load balancer | 1–64 | The most equal-cost next hops it uses for one destination | `4` | yes |
| `l3.anycast_mac` | device | Layer 3 switch, Router | text (mac) | The MAC address its anycast gateways answer with, the same on every device of the fabric | `"00:1c:73:00:00:99"` | configuration only |
| `qos.enabled` | device | Layer 2 switch, Layer 3 switch, Router | bool | Whether it sorts traffic into queues by its marking | `true` | configuration only |
| `qos.trust` | interface | Layer 2 switch, Layer 3 switch, Router | none / cos / dscp | Which marking of incoming traffic the port believes: none, the VLAN tag’s (CoS) or the IP header’s (DSCP) | `dscp` | configuration only |
| `qos.classes` | device | Layer 2 switch, Layer 3 switch, Router | rows: dscp, queue, schedule, share | Which marking goes into which queue, and how the queues are served | `[{dscp: "46", queue: 5, schedule: strict}, {dscp: "10,12,14", queue: 3, schedule: weighted, share: 40}]` | configuration only |
| `interface.description` (the `description` key) | interface | every class | text (line) | What the port is for | `uplink to core-1` | configuration only |
| `interface.admin_state` (the `admin_state` key) | interface | every class | up / down | Whether the port is enabled | `up` | yes |
| `interface.mtu` (the `mtu` key) | interface | every class | 68–65535 | The largest IP packet the port sends (bytes) | `9000` | yes |

The export of these values is in [DEVICE-CONFIG.md](DEVICE-CONFIG.md).

## `links` (physical cabling only)

| Key | Required | Description |
|---|---|---|
| `id` | yes | |
| `a`, `b` | yes | The two ends. `device:interface`, or just `device` when the port is unknown or irrelevant (e.g. "Internet"), or a mapping `{device, interface, speed, duplex}`. What each port carries is configured on the port ([Port VLANs](#port-vlans-access-trunk-routed)). |
| `medium` | | `fiber`, `copper`, `dac`, `aoc`, `wireless`/`lte`/`5g`/`microwave`, `serial`, `virtual`, or any other text (it gets its own colour). **The only place the medium of the connection is configured**; without it the cable is drawn as "Unspecified". |
| `speed` | | e.g. `1G`, `10G`, `100G`, `250M`. **The only place the speed of the connection is configured**; it sets the line width. |
| `direction` | | `unidirectional`: traffic only from end `a` to end `b` (simplex fibre, a data diode, a TAP or SPAN feed), drawn with an arrow at end `b`; the path tracer and the simulated traffic never use it the other way. `bidirectional` is the default and is not written. Anything else is an error. |
| `simulation` | | The cable's settings for the [protocol simulation](#simulation-parameters-and-device-attributes): `latency` (its propagation delay; a bare number is in ms, or `250us`, `2ms`), `loss` (the share of frames lost, in percent). Flapping is not a cable's: a port flaps (Interface actions → Start flapping, or an experiment's `flap`) and its cable follows; `flapping` here is an unknown key that says so. Configured here, they take precedence over everything else. |
| `parts` | | The cable's passive parts, from end `a` to end `b`: connectors, cable segments, adapters, media converters ([Parts on a cable](#parts-on-a-cable-parts)). |
| `wireless_network` | wireless connections at a radio: yes | The Wi-Fi network (its `id`) of the end with Wireless access the connection is associated with: it takes that network's VLAN. An error on any other link. |
| `doc` | | Its [documentation links](#documentation-links-doc-doc_base): a list of `http:`, `https:` or `file:` URLs, or one (a cable plan, a circuit's contract) |
| `label`, `cable` (cable/circuit id), `description`, `attrs` | | |

Rules: a port can have at most one cable — except a radio of a Wireless
access, which takes every wireless connection associated with one of its
Wi-Fi networks (each names it in `wireless_network`). Only physical interfaces can be
cabled: a link end that names a logical interface is an error (cable the
member ports of an aggregate, or the port a tunnel is sourced from, instead).
A link can't connect a port to itself.

A link is the physical connection: one cable (or radio path) between two
ports. `cable` is only its label or circuit id. There is no separate cable
object, so `medium` and `speed` exist exactly once per connection.

### Parts on a cable (`parts`)

A cable is not always one piece of wire: a media converter at each end of a
fibre run, an extension lead, a DB9 to USB adapter. These **passive parts
belong to their cable and are never devices** (they have no ports, no
address, nothing to configure). `parts` lists them in order, from end `a` to
end `b` of a link, from the first endpoint to the second of a point-to-point
interconnect:

```yaml
links:
  - id: l-cam
    a: "sw1:ge6"
    b: "cam1:eth0"
    medium: copper          # the cable's medium from end a, until a converter/segment changes it
    speed: 100M
    parts:
      - {converter: "RJ45 / FO MM", label: mc-a, speed: 100M}
      - {segment: fiber-mm, length: 450m}
      - {converter: "FO MM / RJ45", label: mc-b}
interconnects:
  - id: gps-serial
    topology: point_to_point
    technology: {name: RS-232}
    endpoints: [{port: "gps:com1", data: send}, {port: "ctl:com1", data: receive}]
    parts:
      - {connector: DB9}
      - {segment: "extension 1 m"}
      - {adapter: "RS-232 / USB", label: FTDI}
      - {connector: USB-A}
```

Each part is a mapping with **exactly one** kind key, whose value is free
text, and optional keys:

| Key | Description |
|---|---|
| `connector` | A connector: `RJ45`, `DB9`, `LC`. |
| `segment` | A piece of cable; the value is **its medium**, in the same vocabulary as a link's `medium` (`copper`, `fiber-mm`, `fiber-sm`; any text is allowed). |
| `adapter` | An adapter that changes the plug or the signalling: `RS-232 / USB`. |
| `converter` | A (media) converter: `RJ45 / FO MM`. Write its two sides separated by one `/`, the side facing end `a` first. |
| `label` | A short name shown on the cable (`mc-a`). |
| `length` | A segment's length with its unit: `450m`, `1.2km`, `30cm`, `10ft`. Another text is kept, with a warning, and counts for nothing. Only on a segment. |
| `speed` | A converter's or adapter's speed: `100M`, `1G`. Only on a converter or an adapter. |
| `description`, `attrs` | |

Rules: a part without a kind key, with two, with an unknown key, an empty
kind value, `length` on anything but a segment or `speed` on anything but a
converter or adapter is an error; at most 24 parts (on a split cable, the
trunk and all legs together). `parts` on a `shared` interconnect is an error
(a bus is not one cable). A `split` (a cable that divides) is only on a
point-to-point interconnect ([Splits](#splits-a-cable-that-divides)), and an
error on a link.

**The medium along the cable.** Converters cut the cable into *stretches*:

1. The first stretch is in the link's `medium` (an interconnect has none:
   "unspecified"), unless it holds a `segment`: then the medium of the
   first segment in it.
2. A stretch after a converter is in the medium of the first `segment` in it.
3. A stretch after a converter without a segment of its own is back in the
   link's medium when that converter closes a pair (the 2nd, 4th …), and
   "unspecified" otherwise: what a lone converter's far side is, nothing says.

Further segments of one stretch belong to it (their lengths add up). A
cable without converters is one stretch.

**What the parts change.** Analysis and the simulation read the cable as one
connection:

* *Speed.* A cable's speed is its own `speed` (else the smaller of its ports')
  but no more than the slowest `speed` of a converter or adapter on it:
  capacity analysis, the routing costs and the simulation use that one value.
* *Delay.* In the simulation the lengths of the segments add propagation delay
  (about 5 µs per km) when the cable has no `simulation: {latency}` of its
  own; an explicit latency always wins.
* *Path trace.* A hop that crosses the cable names its converters and
  adapters ("via mc-a, mc-b: passive"). They add no hop: they pass the
  traffic on as it is.
* *Checks* (warnings; text that says nothing is never a finding):
  `part-fibre-mismatch`, `part-converters-adjacent`, `part-speed-limit`
  ([Consistency checks](#consistency-checks)).

**Where the parts are shown.** The physical view draws them on the cable
(converters and adapters as pills, connectors as ticks, each stretch in its
own medium, a connector's or segment's `label` beside it), and so do the
picture exports and Export as draw.io; the Legend lists the kinds a model
has. The Device view names them on a neighbour's line (*via mc-a, mc-b*;
all of them in its tooltip). The cable and port plan says what is on each
cable, counts the parts in its bill of materials and writes them to the
cable list CSV (`via`, `length_m`); the design report lists them.

#### Splits: a cable that divides

A point-to-point interconnect may be one cable that divides: a console cable
with an RJ45 plug on one end and two RS-232 legs on the other, one of them
through an RS-232 / USB adapter. The **trunk** is the interconnect's `parts`
from its first endpoint, ending in a `split`; each of its **legs** goes to one
other endpoint, with parts of its own (a PCI serial card is not a part: it is
the device's opaque port the leg ends on).

```yaml
interconnects:
  - id: console-y
    topology: point_to_point
    technology: {name: RS-232}
    endpoints:                       # every port stays listed here, with its role and data
      - {port: "srv:console"}        # the first endpoint is the trunk's end
      - {port: "plc:com1"}
      - {port: "pc:usb0", data: receive}
    parts:
      - {connector: RJ45}
      - {segment: "flat cable", length: 2m}
      - split: "Y, RJ45 / 2 x RS-232"   # always the last part of the trunk
        label: y1
        legs:                        # two to eight
          - end: "plc:com1"          # one endpoint's port, never the first
            parts: [{connector: DB9}]
          - end: "pc:usb0"
            label: to the PC
            parts:
              - {adapter: "RS-232 / USB", label: FTDI}
              - {connector: USB-A}
```

| Key of a split | Description |
|---|---|
| `split` | Its kind, as text (`Y, RJ45 / 2 x RS-232`). Required. |
| `legs` | Two to eight legs. Required. |
| `label`, `description`, `attrs` | |

| Key of a leg | Description |
|---|---|
| `end` | The `device:port` of the endpoint the leg ends at. Required; not the first endpoint, and each endpoint once. |
| `parts` | The leg's passive parts, from the split to its end (the same parts, with the same rules, as on the trunk, but no split). |
| `label`, `description` | |

Why `end` names a port and the role and data stay in `endpoints`: every
port stays in one list, so the rules for endpoints (an opaque port, attached
once, its role, direction and class), `traffic` and the drawing keep one
source.

Rules (errors unless said otherwise):

* A `split` is only on a `point_to_point` interconnect (on a link it is an
  error: a link has two ends), at most one, and it is the **last** entry of
  the trunk's `parts`. A leg holds no split.
* With a split an interconnect has **one endpoint plus one per leg**
  (instead of exactly two). Each leg's `end` names a different endpoint,
  never the first, and every endpoint but the first is the end of exactly
  one leg; a misspelled port gets a suggestion.
* **Channels.** Data moves between the first endpoint and each leg's end,
  **never from one leg to another** (it is one cable, not a bus). A `traffic`
  entry between two leg ends is an error ("the legs of split y1 are not
  joined"); Send illustrative data between two legs is refused with the same
  words, in the static route search and in the simulation alike. The warning
  "no data can move" is judged per channel (the first endpoint and one leg's
  end).
* **The medium along the cable.** The trunk's stretches are as above; a split
  is a stretch boundary like a converter, but keeps the medium: each leg
  continues from the medium the trunk ended in, until its own first segment
  says otherwise. The checks (`part-fibre-mismatch`,
  `part-converters-adjacent`) run per channel, trunk then leg; a finding on
  a trunk part is made once, and its field points at the part: `parts.<i>`,
  or `parts.<s>.legs.<j>.parts.<k>` on a leg (`s` is the number of trunk
  parts: the split's own index).
* **Where a split is shown.** The physical view draws the trunk to a small
  fork and one line to each leg's end, and Export as draw.io does the same.
  The cable and port plan shows the trunk and one entry per leg (its end,
  label and parts), with test lines per leg and one row per leg in the cable
  list CSV (`split`, `leg`, `leg_label`); the design report lists the split
  and its legs with the interconnect. The Device view follows the
  channels: from the first endpoint one neighbour per leg, from a leg's end
  only the first endpoint.

### Port settings on a link end

What each port is **set to** is written at its end of the link, because the
two ends can be set differently (and a mismatch is the point of recording
them):

```yaml
links:
  - id: srv-7
    a: {device: acc1, interface: Gi1/0/7, speed: 1G, duplex: full}
    b: {device: srv7, interface: eno1, speed: 1G, duplex: full}
    speed: 1G
```

| Key | Description |
|---|---|
| `speed` | the speed the port is set to, written like the link's `speed` (`100M`, `1G`, `2.5G`, `10G` …). Compared by value: `1000M` is `1G`. |
| `duplex` | `full`, `half` or `auto`. Any other value is an error. |

* The link's own `speed` stays **the** speed of the connection: it sets the
  line width and the legend. The ends' settings are only compared: with each
  other and with the link's speed (`link-speed-mismatch`), and the duplex of
  the two ends with each other (`link-duplex-mismatch`; `auto` against a
  fixed setting is reported too, since the auto end usually falls back to
  half duplex).
* Omitted: not modelled. Nothing is assumed, nothing is compared.
* The details of a link list each end's settings; the diagram doesn't draw
  them.

### VLANs: configured on the ports

A link holds no VLANs: what a cable carries follows from its two ports'
`vlans` and `native` (see [Port VLANs](#port-vlans-access-trunk-routed)).
The cable shows what both ends carry, the networks of those VLANs, and ⚠
*VLANs differ* when they disagree. `mode`, `untagged` and `tagged` on a
link end are unknown keys; the error says where the VLANs go.

## `interconnects` (non-IP physical connections)

Some connections carry no network stack the model knows about: a USB
instrument, a serial line, an RS-485 or CAN bus, a VME backplane, a
RapidIO / PCIe fabric in a chassis. They are modelled apart from the IP
side, in two parts: **opaque ports** on the devices, and **interconnects**
that join them. NetAtlas does not simulate what runs on them; it shows
where they go and moves [illustrative data](#illustrative-data-on-interconnects)
along them.

### Opaque ports (`stack: opaque`)

A port written with `stack: opaque` has no network stack:

```yaml
devices:
  - id: ctl
    type: system
    interfaces:
      - {id: eth0, ip: 192.0.2.10/24}
      - {id: usb0, stack: opaque}
      - {id: rs485, stack: opaque, label: "Meter bus", description: "terminated"}
```

* It takes only `id`, `label`, `stack`, `side` (its edge in the Physical
  view, see [Where the ports sit](#where-the-ports-sit-port_sides-side-logical_side)), `signal_role` (what a
  timing or navigation port [carries](#timing-and-navigation-ports-signal_role)), `description` and `attrs`. Any
  key of a network port (addresses, VLANs, `mode`, `speed`, `mtu`,
  services …) is an error that says so.
* It is never an IP interface: no address, no MAC, no VLAN, no ARP, no
  route, no adjacency, no path, no simulation of any protocol of the IP
  side. Analyses, paths, routing, the logical view and the simulation's
  IP side never see it.
* It connects only through an interconnect. A `links` end or a relation
  endpoint that names it is an error.
* `stack: network` is the default and is not written; any other value is
  an error.

### Interconnects

```yaml
interconnects:
  - id: scope-usb
    topology: point_to_point
    technology: {name: USB, version: "2.0"}
    protocol: {name: SCPI}
    connector: USB-B
    access: controller_target
    endpoints:
      - {port: "ctl:usb0", role: controller}
      - {port: "scope:usb0", role: target}
  - id: meter-bus
    topology: shared
    technology: {name: RS-485}
    protocol: {name: Modbus RTU}
    access: controller_target
    endpoints:
      - {port: "ctl:rs485", role: controller}
      - {port: "meter1:rs485", role: target}
      - {port: "meter2:rs485", role: target}
  - id: gps-serial
    topology: point_to_point
    technology: {name: RS-232}
    endpoints:
      - {port: "gps:com1", data: send}
      - {port: "ctl:com1", data: receive}
```

| Key | Required | Description |
|---|---|---|
| `id` | yes | Unique among all the model's ids. |
| `class` | | What it carries: `data` (the default, not written), `signal` or `power` ([below](#signal-and-power-class)). |
| `topology` | yes | `point_to_point`: exactly two ports (one plus one per leg when its cable [divides](#splits-a-cable-that-divides)). `shared`: one medium with two or more attachments (a bus, a backplane), drawn as a bar with a tap per attachment. |
| `technology` | yes | `{name, version}`: what the connection is, as text (`USB` `2.0`, `RS-485`, `CAN FD`, `VME` `VME64x`, `SRIO` `3.1`). The editor suggests common names; any text is accepted and nothing is derived from it. |
| `protocol` | | `{name, version}`: the application protocol over it (`SCPI`, `Modbus RTU`, `NMEA 0183`), as text. Shown, never simulated. |
| `connector` | | The connector, as text (`USB-B`, `DB9`, `M12`). |
| `access` | | `peer` (the default): every participant may send its own data. `controller_target`: controllers initiate every transfer with targets (Master / Slave). |
| `endpoints` | yes | The attachments: `{port: device:port, role, data, system_controller}`. `port` names an opaque port; a port is attached to one interconnect only. With a [split](#splits-a-cable-that-divides): the first, then one per leg. |
| `traffic` | | Illustrative data it carries while the simulation runs ([below](#illustrative-data-on-interconnects)): a list of `{initiator, from, to, interval, count, size}`. |
| `parts` | | A `point_to_point` interconnect's passive parts, from its first endpoint to its second ([Parts on a cable](#parts-on-a-cable-parts)). An error on a `shared` one. |
| `doc` | | Its [documentation links](#documentation-links-doc-doc_base): a list of `http:`, `https:` or `file:` URLs, or one |
| `label`, `description`, `attrs` | | |

An endpoint's keys:

| Key | Description |
|---|---|
| `role` | With `peer` access: `peer` (the default) or `monitor`. With `controller_target` access (required there): `controller`, `target`, `controller_target` (both, as on a VME card that is master and slave) or `monitor`. A monitor only receives. |
| `data` | The direction of this port's data: `both` (the default), `send` or `receive`. A monitor's is `receive`. **Direction comes from here, never from the order of the endpoints.** |
| `system_controller` | `true` for the attachment that is the system controller of a backplane (VME slot 1); shown, not simulated. |

Rules (errors unless said otherwise):

* An endpoint names an opaque port of a known device; a network port, an
  unknown port or a port attached twice is an error with a suggestion.
* A `point_to_point` interconnect has exactly two endpoints (with a
  [split](#splits-a-cable-that-divides): the first and one per leg); a
  `shared` one two or more.
* A role must fit the access: `peer` only with `peer` access; `controller`,
  `target` and `controller_target` only with `controller_target`.
* Warnings: no endpoint can send, or none other receives (no data can
  move); `controller_target` access without a controller (nothing can
  initiate).
* Separate interconnects never join, even of the same technology: two
  RS-485 segments are two networks unless a device passes data between
  them (below).

### Signal and power (`class`)

An interconnect carries data unless its `class` says otherwise:

```yaml
  - id: x-step
    class: signal
    topology: point_to_point
    technology: {name: Step/Dir}
    connector: D-sub 9
    endpoints:
      - {port: "mc:axis1", data: send}
      - {port: "drv-x:step", data: receive}
  - id: trig-probe
    class: signal
    topology: shared
    technology: {name: TTL trigger}
    endpoints:
      - {port: "mc:trig", data: send}
      - {port: "laser:trig-in", data: receive}
      - {port: "scope:ch1", role: monitor}
  - id: dc24
    class: power
    topology: point_to_point
    technology: {name: 24 V DC}
    endpoints:
      - {port: "psu:out1", role: supply}
      - {port: "box:in", role: load}
```

| `class` | What it is | Endpoint `role` | Endpoint `data` |
|---|---|---|---|
| `data` (default) | a bus, a serial line, USB …: everything above | by `access` | `both`, `send`, `receive` |
| `signal` | an analog or digital signal, a trigger, an encoder, motor phases | `peer` (the default) or `monitor` (a probe: it only receives) | `send` = an output, `receive` = an input, `both` (the default) |
| `power` | a supply line | `supply` or `load`, **required** | none: an error |

* `technology` stays required: on a signal what it is (`TTL trigger`,
  `Analog 0–10 V`, `Quadrature encoder`), on power the supply (`24 V DC`,
  `230 V AC`). `topology`, `connector`, `endpoints`, `doc`, `label`,
  `description` and `attrs` are as for data.
* `access`, `protocol` and `traffic` are errors on a signal or power
  interconnect, and so is an endpoint's `system_controller`. Any other
  `class` is an error with a suggestion.
* Warnings: a signal with no output, or with no input other than a
  monitor; a power line with no supply, or with no load. A load fed by two
  supplies is allowed (redundant supplies).
* **A device goes off with its power.** In What breaks, the weak spots and
  the simulation, a device whose power lines all lost their supply is off,
  and what it supplies goes with it. A device with another supply left, or
  with no power line in the model, stays on. A port powered over Ethernet
  is one more power line ([below](#power-over-ethernet-poe_powered)).
* **Every interconnect has a switch** in Analyze → On / off, and is a
  candidate of the weak spots. A power line that is off takes its supply
  from the devices it feeds. A data or signal line that is off, or a device
  that passes them on, takes its data and signals along: What breaks names
  the devices that no longer get them. Data counts as lost where
  [illustrative data](#illustrative-data-on-interconnects) would no longer
  arrive; a signal stays while another output still drives it.
* Signals and power never carry illustrative data, and the data rules (no
  data can move, controller and target) apply to data only. Nothing
  electrical is checked: voltages, currents, impedance, polarity.
* **Powered by and Supplies.** The details panel, the design report and the
  cable plan show what powers a device (its supplies, through PDUs and
  connection boxes that pass power on with `opaque_transit`) and what it
  supplies, and a device's signal inputs and outputs. A loop of transit
  devices ends where it starts.

### Power over Ethernet (`poe_powered`)

An access point, a phone or a camera that gets its power from its switch says
so on its own port:

```yaml
devices:
  - id: ap-1
    type: ap
    interfaces:
      - {id: eth0, ip: 10.20.0.10/24, poe_powered: true}
links:
  - {id: l-ap, a: "sw:p8", b: "ap-1:eth0"}
```

* **The supply** is what the cable leads to, through patch panels and passive
  TAPs: a device that passes traffic on (a switch, a router, a firewall, an
  access point), or a powered device in the line (a repeater or a media
  converter: an injector). It isn't written. A switch may be powered so and
  supply others in turn.
* **It counts as a power line.** In What breaks, the weak spots and the
  simulation the device goes off with the switch, with a cable on the way, and
  with the supplying port when that is shut down. With another supply, a power
  line or a second powered port, it stays on.
* **No supply** is there when the cable is fibre, wireless or has a media
  converter among its `parts`, or when the other end is a host, is powered by
  the cable itself or has `admin_state: down`. The check `poe-no-supply` names
  the reason, and the device counts as one whose power the model doesn't know:
  it stays on.
* It is an error on a patch panel, a passive TAP, a cloud, a VM and a container. Watts,
  PoE classes and a switch's power budget aren't modelled.

### Transit through a device (`opaque_transit`)

A backplane switch module, an active hub or a fabric switch passes data
between some of its opaque ports. That is written on the device, never
assumed:

```yaml
  - id: fsw
    type: system
    interfaces: [{id: f1, stack: opaque}, {id: f2, stack: opaque}, {id: f4, stack: opaque}, {id: f3, stack: opaque, label: console}]
    opaque_transit:
      - {ports: [f1, f2, f4]}
```

* Only a **System** device and the [equipment types](#equipment-types) (a
  PDU, a breakout or junction box, an adapter) take `opaque_transit`; on
  any other type it is an error.
* Each group lists two or more of the device's opaque ports; data passes
  between the ports of one group, and a port is in one group at most.
  Without `opaque_transit` a device passes nothing (the default).
* A group passes on one [class](#signal-and-power-class): data, a signal
  or power. Ports on interconnects of different classes in one group are
  an error.
* A data group joins interconnects of one technology: it **converts
  nothing**, and ports of different technologies in one data group are an
  error — on a System and every type but two. An **Adapter**
  (`adapter`, any kind) and an **I/O module** (`io_module`, any kind: a
  fieldbus coupler bridges its fieldbus to its terminal bus) convert:
  their data groups may join technologies, so `PC —USB— usb_gpib adapter
  —GPIB— instrument` is one data path, and illustrative data crossing it
  says so ("after crossing gpib1's transit (USB → GPIB)"). Nothing of
  either technology is simulated on the way.
* A signal or power group may change technology on any type (a breakout
  box from a D-sub to terminals, a PDU, a DC/DC converter).

### Illustrative data on interconnects

In the protocol simulation, **Network events → Send illustrative data**
moves abstract data along these connections (data interconnects only; a
signal or power line carries none): an interconnect, the
attachment that initiates it, where the data comes from and where it goes,
Count, Interval and an illustrative size. Each hop follows its
interconnect's rules — a sender that sends, a recipient that receives, a
controller that initiates (one end of the data is its own: a read carries
a target's data to it), peers that send their own data, transit only where
written. No reply is made, no header of any layer exists, nothing of the
technology or protocol is simulated (no enumeration, addressing,
arbitration, collisions, framing, acknowledgment or timing). The result
says "delivered along the modelled connection", or where and why the data
stopped. **Non-IP failures** fail an interconnect (a point-to-point
connection or a bus segment), detach one attachment or shut one opaque
port, each restored from Active events. A failure (or a device powered
off) while data is on its way stops that transfer where it is: its dot is
lost there, nothing goes on from it, and a restore does not bring it back.
Interconnects are passive: they take no power and do not boot.

An interconnect's **`traffic`** is illustrative data that runs whenever
the simulation runs — the scenario's, as the applications that start with
it (3 s after the start, every `interval` of simulated time, `count`
transfers or until the simulation ends):

```yaml
  - id: meter-bus
    # … topology, technology, access, endpoints as above
    traffic:
      - {initiator: "ctl:rs485", to: ["meter1:rs485", "meter2:rs485"], interval: 1s, size: 8}
      - {initiator: "ctl:rs485", from: "meter1:rs485", to: "ctl:rs485", interval: 2s, size: 16}
```

| Key | Required | Description |
|---|---|---|
| `initiator` | yes | The attachment that starts each transfer (`device:port`, an endpoint of this interconnect). |
| `from` | | Where the data comes from (an endpoint of this interconnect); the initiator when not written. A controller reads a target by naming the target here. |
| `to` | yes | The recipients: one `device:port` or a list; any opaque port, reached over interconnects and transit groups. |
| `interval` | yes | Between two transfers (`500ms`, `2s`; a bare number is seconds), 100 ms to 1 day. |
| `count` | | Transfers in all; empty: until the simulation ends. |
| `size` | | Illustrative size in bytes, shown only (0–65536; empty: 64). |

In the editor: the interconnect's **Illustrative data**, with a field for
every key.

The same rules apply as to Send illustrative data, checked when each
transfer is sent (a transfer the rules refuse says why in the log, and the
editor says it under the recipient). Its
dots are the background's and are drawn every time (the setup's list
shows or hides them as **Non-IP data**), never summarized as the steady
state and never waited for: they cause nothing on the IP side.

### In the diagram

The physical view draws a point-to-point interconnect as a dashed line in
its own colour labelled with its technology and data direction
(`USB 2.0 ↔`, `RS-232 →`), a shared one as a movable bar with a tap to each
attachment and the attachment's role as a badge (`C`, `T`, `C/T`, `P`,
`M`; `*` for a system controller), and opaque ports as diamonds. The
toolbar's **IP** / **Non-IP** switches show either side alone or both
(only for a model with interconnects). The logical view never draws them.
Their positions are kept in `layout.physical` under their ids.

## `networks`

| Key | Description |
|---|---|
| `id` | required |
| `label` | |
| `cidr` | required: **exactly one** IPv4 or IPv6 prefix **with a prefix length**, written as one value: `10.10.10.0/24` or `2001:db8::/64`. The prefix decides who is a member. A list is an error, even a one-element list; use one network per prefix (e.g. an IPv4 and an IPv6 network for one segment, both with the same `vlan`). |
| `vlan` | the VLAN ID (1–4094) this IP network lives in, if any |
| `vni` | the VXLAN network identifier (1–16777215) its VLAN has between the VTEPs; needs `vlan`. Two networks may share one (an IPv4 and an IPv6 prefix of one VLAN); a VRF may not have the same one. Configuration only. See [VXLAN fabric](#vxlan-fabric-vtep_source-vni-anycast). |
| `route_target` | with `vni`: the EVPN route target, `<asn>:<number>` or `<IPv4 address>:<number>`. Needed where the VTEPs are in different autonomous systems; else it follows from the VNI. |
| `simulation` | the VLAN's **simulation attributes** (the snooping querier, unregistered multicast, fast leave), for every switch carrying the VLAN (IGMP / MLD snooping itself is each switch's `igmp_mld_snooping`); only on a network with a `vlan`. See [Levels](#levels-where-an-attribute-is-written). |
| `doc` | its [documentation links](#documentation-links-doc-doc_base): a list of `http:`, `https:` or `file:` URLs, or one |
| `description`, `attrs` | |

A network is always an IP network: there is no `kind`. It has no `vrf` (a VRF
is assigned on [interfaces](#interfaces)) and **no `members` list**.

### Membership (derived)

A device is a member of a network when **at least one statically configured
address of one of its interfaces (physical or logical) lies inside the
network's prefix**. An interface with `ipv4: dhcp` has no configured
address, so it makes its device a member of nothing.
The list is computed from the current model every time it is shown. It names
the device once, with every matching interface (or loopback) and address.

```yaml
devices:
  - id: core1
    logical_interfaces:
      - {id: Vlan10, type: virtual, ip: 10.10.10.2/24}   # member of "users", VLAN 10
      - {id: lo0, type: loopback, ip: 10.255.0.1/32}     # in no network
networks:
  - {id: users, cidr: 10.10.10.0/24, vlan: 10}         # members: core1 (Vlan10 10.10.10.2/24)
```

The exact rules:

* **The network's prefix is the authority.** Only the address part of an
  interface address is compared. The interface's own prefix length doesn't
  have to match the network's and isn't used: `10.10.10.2`, `10.10.10.2/24`,
  `10.10.10.2/16` and `10.10.10.2/32` are all inside `10.10.10.0/24`, and
  `10.10.11.2/16` is not.
* **Every address inside the prefix matches**, including the first and last
  address of the range. `/32` and `/128` match exactly one address; `/0`
  matches every address of its family.
* **IPv4 and IPv6 never match each other.** An IPv4-mapped IPv6 address
  (`::ffff:10.1.0.1`) is an IPv6 address. IPv6 addresses are compared by
  value, so upper/lower case and `::` compression don't matter.
* **Overlapping networks:** an address inside the prefixes of several
  networks (a `/24` inside a `/16`, say) belongs to **every** one of them,
  so the device is a member of each; nothing is chosen. Where the distinction
  matters it is reported, never guessed: the derived VLAN of such an address
  is shown only when all those networks agree on it, otherwise it is
  *ambiguous* with a warning (see [Interfaces](#interfaces)). Two networks
  with exactly the same prefix are a *warning*: they would list the same
  members.
* **Invalid or incomplete addresses belong to no network**: text that isn't
  an address (`dhcp`), a wrong octet or group, a prefix length that is
  missing after the slash or out of range (`10.1.0.1/`, `10.1.0.1/33`), a
  zone suffix (`fe80::1%eth0`). On an ordinary interface they are a warning
  and are shown as written; on a loopback they are an error.
* **The network's prefix must be valid.** A missing `cidr`, an empty list,
  a list of several prefixes, and a value that isn't an address with a
  prefix length are *errors*; such a network has no members until it is
  fixed, and its value is kept in the file as written. A prefix with bits
  set beyond its length (`10.10.10.9/24`) is a *warning*; the network is the
  whole `/24`.
* A device without addresses is in no network. To add a member, give one of
  its interfaces an address in the prefix.
* `vrf` on an interface doesn't take part: membership is by address only.

## `relations` (logical layer)

| Key | Required | Description |
|---|---|---|
| `id` | yes | |
| `protocol` | yes | **Any** name (case-insensitive). Built-in names get a default category and colour (list below). |
| `category` | | Overrides the protocol's category. One of `tunnel`, `adjacency`, `overlay`, `redundancy`, `service`, `other`. |
| `endpoints` | yes | Two or more endpoint references. With 3+ distinct devices the relation is drawn as a hub with spokes (e.g. an OSPF area, a VXLAN VNI, DMVPN). |
| `over` | | Id, or list of ids, of the **links, relations or networks this relation is carried over** (its underlay: what it depends on). This is how GRE-over-IPsec, OSPF-over-GRE, a tunnel over specific internet uplinks, LACP over member cables, or VRRP and OSPF on a LAN segment (`over: net-users`) is expressed. It may also name a tunnel that **other devices on the way** end ([below](#a-tunnel-that-other-devices-end)). Nothing is assumed when it is left out. Cycles are rejected. |
| `direction` | | `bidirectional` (the default when the key is left out) or `unidirectional`: the relation flows one way, **from the first endpoint to the last**, and is drawn with an arrow at the last endpoint's device (e.g. syslog, replication). The order of the endpoints then carries meaning. A multipoint relation (3+ devices, drawn as a hub) gets no arrow. Any other value is an error. |
| `label`, `description` | | |
| `doc` | | Its [documentation links](#documentation-links-doc-doc_base): a list of `http:`, `https:` or `file:` URLs, or one |
| `attrs` | | **Protocol-specific attributes**, free-form (see below) |
| `simulation` | | The relation's **simulation attributes** (a VRRP group's advertisement interval, an IPsec tunnel's lifetimes and DPD, a load balancer pool's health checks, a server's response time): only what it overrides. See [Levels](#levels-where-an-attribute-is-written). |

### Protocol-specific attributes

The core model never needs to change for a new protocol. All protocol
details go into the relation's `attrs`, including what is specific to one
endpoint (endpoints themselves carry nothing but what they connect):

```yaml
- id: ipsec-hq-branch
  protocol: ipsec
  endpoints: ["hq-rtr1:ge-0/0/0", "br-rtr:wan0"]
  over: [uplink-hq, uplink-branch]
  attrs:
    ike: {version: 2, dh-group: [19, 20]}   # nested maps are flattened to "ike.version", "ike.dh-group"
    encryption: aes-256-gcm
    local-id: {hq-rtr1: hq.example, br-rtr: branch.example}
```

**Parameters the consistency checks read.** A few attribute keys have a
meaning for the [consistency checks](#consistency-checks). A value that
belongs to one endpoint is written keyed by its device (it is then
flattened to `area.r1`, `area.r2`); a single value is the same at both ends,
so it can't disagree:

```yaml
- id: ospf-r1-r2
  protocol: ospf
  endpoints: ["r1:e0", "r2:e0"]
  attrs:
    area: {r1: 0.0.0.0, r2: 0.0.0.0}            # compared: 0 and 0.0.0.0 are the same area
    network-type: {r1: point-to-point, r2: point-to-point}
    hello: {r1: 10, r2: 10}                      # seconds; and dead
- id: ebgp-r1-isp
  protocol: ebgp
  endpoints: ["r1:xe0", "isp:xe1"]
  attrs:
    peer-as: {r1: 64500, isp: 65001}             # the AS each device expects the other to be in
```

| Relations | Keys | Compared with |
|---|---|---|
| `ospf` (and its aliases) | `area`, `network-type`, `hello`, `dead`, per device | the same key of the other endpoint |
| `bgp`, `ebgp`, `ibgp` | `peer-as` per device; `type: ibgp`/`ebgp` on a plain `bgp` relation | the other device's BGP `asn` |
| `bgp`, `ibgp` | `rr-client`, `cluster-id` per device (the reflector's) | an iBGP session: both ends in one AS |

These keys are the protocols' [endpoint parameters](#routing-services-protocols):
the Edit tab shows them as fields of the relation, one per endpoint device.
A redundancy group's virtual address is not a relation attribute: it is the
`virtual_ip` of each member interface's group (`protocols: {vrrp: {group:
10, virtual_ip: 10.10.10.1}}`), compared with the interface's subnets.

**Parameters the path tracer reads.** The path tracer (**Analyze → Trace path…**, see *Trace a path and check a communication* in Help → User Manual)
learns routes over the relations of the routing protocols (`ospf`, `isis`,
`eigrp`, `rip`, `bgp` and their aliases) and reads a few more keys, each a
single value or per device:

| Relations | Key | Meaning (without it) |
|---|---|---|
| routing protocols | `cost` (1–16777215) | what an adjacency adds to a route's metric, from that device: OSPF's interface cost (default 100 Mbit/s ÷ the speed), IS-IS's metric (default 10), EIGRP's delay in tens of µs, RIP's hops (default 1) |
| routing protocols | `distance` (1–255) | the administrative distance of the routes learned over it (eBGP 20, EIGRP 90, OSPF 110, IS-IS 115, RIP 120, iBGP 200) |

```yaml
- {id: ospf-muc, protocol: ospf, endpoints: ["hq-rtr1:st0.10", "muc-rtr:Tunnel10"], over: gre-muc, attrs: {cost: 100}}
```

The active member of a redundancy group is the interface whose group has
the highest `priority` (a member without one counts as 0), then the first by
device id.

**A relation names only what it rides on.** There is no field for a network
that a relation *carries* or *serves* (the VNI network of a VXLAN, the
customer networks of an L3VPN): such a network is not its underlay, so it
doesn't go into `over`. Keep the reference in `attrs` (e.g.
`attrs: {vni: 10100}`); it is shown in the details but not drawn or
highlighted. This is an intentional limitation of the format.

### How to draw a relation: categories and styles

| Category | Default style | Typical protocols |
|---|---|---|
| `tunnel` | hollow **tube** (never a plain line, so it can't be mistaken for a cable) | GRE, IPsec, IP-in-IP, WireGuard, OpenVPN, L2TP, DMVPN, GTP, RSVP-TE/SR-TE LSPs, pseudowires |
| `adjacency` | solid line | BGP (eBGP/iBGP/MP-BGP), OSPF, IS-IS, EIGRP, RIP, LDP, PIM, BFD |
| `overlay` | dashed | VXLAN, Geneve, EVPN, L3VPN, VPLS, SD-WAN, OTV |
| `redundancy` | dotted | LACP/LAG, MLAG/vPC, VRRP, HSRP, GLBP, CARP, HA sync |
| `service` | dash-dot | DNS, NTP, syslog, SNMP, RADIUS/TACACS+, DHCP relay, HTTPS, NetFlow/IPFIX |
| `other` | dash-dot | anything not categorised |

When a relation is carried `over` a **tunnel** between the same two devices,
it is drawn *inside* that tube. GRE over IPsec shows as a GRE tube inside an
IPsec tube, and OSPF over that GRE as a line inside it. Several relations
between the same pair of devices get separate parallel lanes, so none of them
hide each other.

The layers of such a stack each have their own ends: the tunnel relation
between the tunnel interfaces' `source` and `destination`, a relation it is
carried `over` between that relation's own endpoint interfaces (their first
addresses of a family both ends have) — GRE between loopbacks over IPsec
between the WAN addresses, of the same or the other family, in the VRF of
the endpoint interface. Trace path routes the outer packet by its outermost
layer's ends, the path MTU and the tunnel-MTU check size each layer with its
own family, and the simulation sends each header between its ends. A
relation whose endpoints name no interface (or a tunnel interface) rides the
tunnel's own ends.

Each tunnel in a stack sends its own packets to its own `destination`. A NAT on the
way translates only the outermost ones: GRE or IP-in-IP inside WireGuard, OpenVPN or
L2TP arrives with the addresses it was sent with. So the far end writes an address
the end behind the NAT itself has as the inner tunnel's destination, not the NAT's
public one; else the tunnel does not come up, and Trace path says so. GRE between
the ends of the IPsec that carries it follows the IPsec's addresses.

#### A tunnel that other devices end

GRE between two routers can go through the IPsec tunnel of the VPN gateways in
front of them. `over` then names that tunnel and the cables (or networks) that
lead from the routers to its ends:

```yaml
- {id: ipsec-sites, protocol: ipsec, endpoints: ["gw-a:st0", "gw-b:st0"], over: [wan-a, wan-b]}
- {id: gre-sites, protocol: gre, endpoints: ["rtr-a:tun0", "rtr-b:tun0"], over: [rtr-a-gw, ipsec-sites, rtr-b-gw]}
```

Such a tunnel is part of the way, not a layer that the routers put on: they send
plain GRE, and the gateways put it into IPsec, by their own routes and rules.
Trace path, the path MTU and the simulation decide it so. What the relation
depends on is the same as for any other `over`: with `ipsec-sites` down,
`gre-sites` is down.

The tunnel must lie between the relation's devices. It is a warning when the
rest of the list does not lead from each of them to an end of it, or when the
cables and networks in the list join the devices without it. A tunnel that
only some of the relation's devices end is a warning as well.

### `protocols`: defining new protocols

Unknown protocol names are accepted without any declaration. They're drawn in
category `other` (or the relation's `category`) with a colour derived
deterministically from the name, and a warning suggests declaring them. To give
a new protocol a proper look, or to restyle a built-in one:

```yaml
protocols:
  - id: srv6            # the name used in relations (lower-case)
    label: SRv6 policy
    category: tunnel    # tunnel | adjacency | overlay | redundancy | service | other
    color: "#e03131"    # #rgb or #rrggbb only
    style: tube         # optional: tube | solid | dashed | dotted | dashdot
    description: Segment routing over IPv6
```

A protocol of the model becomes a [routing service](#routing-services-protocols)
devices can enable when it declares `params` (a list, possibly empty) or
`router_id` (`required`, `optional` or `none`: whether it uses the router
ID). Each parameter is a mapping:

| Key | Description |
|---|---|
| `key` | the parameter's YAML key (lower case, digits, `_` and `-`) |
| `label` | its name in the Edit tab (default: the key) |
| `type` | `int`, `text`, `ipv4`, `address`, `enum`, `area` or `net` (default `text`) |
| `scope` | `device`, `interface` or `endpoint` (default `device`) |
| `required` | `true`: mandatory once the protocol is enabled |
| `min`, `max` | `int`: the range |
| `values` | `enum`: the allowed values |
| `suggest` | values the Edit tab offers |
| `description` | its help text |

```yaml
protocols:
  - id: macsec
    label: MACsec
    category: other
    params:
      - {key: cipher, type: enum, values: [gcm-aes-128, gcm-aes-xpn-256], required: true}
```

The built-in routing services (the table in
[Routing services](#routing-services-protocols)) keep their parameters: a
`params` or `router_id` on their ids is an error.

Built-in protocol ids: `gre`, `ipsec`, `ipip`, `wireguard`, `openvpn`, `l2tp`,
`dmvpn`, `gtp`, `rsvp-te`, `sr-te`, `pseudowire`, `ssl-vpn`, `vxlan`, `geneve`,
`evpn`, `l3vpn`, `vpls`, `sd-wan`, `otv`, `bgp`, `ospf`, `isis`, `eigrp`, `rip`,
`ldp`, `pim`, `bfd`, `lacp`, `mlag`, `vrrp`, `hsrp`, `glbp`, `carp`,
`ha-sync`, `dns`, `ntp`, `nts-ke`, `nmea`, `syslog`, `snmp`, `radius`, `dhcp`, `https`,
`netflow`, `stp`, `lldp`, `cdp` and `igmp`. There are also aliases such as
`ebgp`, `ibgp`, `mp-bgp`, `ospfv3`, `is-is`, `wg`, `ikev2`, `mpls-te`, `pw`,
`lag`, `port-channel`, `vpc`, `tacacs+`, `ipfix`, `sflow`, `rstp`, `mstp` and
`mld`.

Every built-in protocol has a **simulation profile** (its messages,
transport, timers with their defaults, states, and what it does on a
failure and after a restore; `src/model/sim-profiles.ts`), used by
Simulate → Start simulation. The simulation reads these relation
attributes where they are written (they are *configured*, the first in the
[order of precedence](#order-of-precedence); else the simulation's value or
the protocol's default, as the event log says): OSPF `hello`, `dead`,
`area`, `network-type` and `priority`; BGP `hold`, `keepalive` and
`peer-as`; BFD
`interval` (`300ms`, `1s`) and `multiplier`; PIM `rp` (the RP: an address
or a device); IGMP `group` (default 239.1.1.1); VRRP / HSRP / GLBP / CARP
`preempt` (`true` or `false`; on by default for VRRP, off for HSRP, GLBP and
CARP, as the vendors and carp(4) default). A switch's spanning-tree bridge priority is its
simulation attribute `bridge_priority` (default 32768; per VLAN with
`bridge_priority_vlans` for MSTP and PVST); a port's path cost and priority
are its settings `l2.stp_cost` (default: by its speed) and
`l2.stp_port_priority` (default 128). A protocol the model defines
itself is simulated with dummy packets labelled with its name, in the
relation's direction.

OSPF. `network-type` is `broadcast` unless written (a tunnel interface:
`point-to-point`). Broadcast and non-broadcast networks elect a DR and a
BDR after the Wait timer (the dead interval, or sooner when a Hello shows
one already elected), by `priority` (default 1; 0: never DR or BDR; no
eligible router: no DR, and no adjacency beyond 2-Way on the segment),
non-preemptively; point-to-point and point-to-multipoint never elect.
Hellos whose hello or dead interval, area or network type differ from
the receiver's are discarded: no adjacency forms (the log says why). A
direct router-to-router cable is usually written `point-to-point`.

BGP. A session is a TCP connection to port 179 (the relation's first
endpoint connects; a device without an AS runs no speaker and nothing
listens). Each OPEN carries the device's AS, its `hold` time and its BGP
identifier: the peer refuses it with a NOTIFICATION when the AS is not the
expected one (`peer-as`, else for iBGP its own, else the peer's `asn`), the
hold time is 1 or 2, or the identifier is its own. The session uses the
smaller hold time of the two (0: no keepalives and no hold timer) and
keepalives at most a third of it.

Routes in the simulation are learned: each router computes its routes from
the records the routing protocols' advertisements brought it (OSPF and
IS-IS flooding, EIGRP and RIP updates, BGP UPDATEs), not from the model as
a whole; an advertisement lost on the way delays what the routers behind it
learn (OSPF, IS-IS and EIGRP send it again after 5 s, BGP's TCP retransmits
it, RIP waits for its next periodic Response). PIM: each router's RP is its
own static `rp`, else the `rp` of its own PIM relations, else the candidate
RP of its PIM domain, of the group's address family.

## `demands` (traffic demands)

Optional. Traffic that flows between two points of the network, for the
protocol simulation (Simulate → Start simulation…: its data packets follow
the routing, are rerouted when a link fails, or are lost where they stop;
a multicast destination is delivered by PIM to the group's receivers). A
demand is analysis data:
it is traced like **Trace path**, never changes the network objects, and a
file means the same network with or without it.

```yaml
demands:
  - id: users-app                 # required, unique among the demands
    label: Users to the app server
    source: w-host                # a device, an interface (device:interface) or an IP address
    destination: e-srv
    bandwidth: 400M               # required: a number with k, M, G or T (bits per second)
    service: tcp/443              # optional: tcp/<port>, udp/<port> or icmp; the rules on the way decide it
    class: business               # optional: a traffic class, free text
    description: …                # optional
```

`source` and `destination` take what the path tracer takes. A demand is
traced from its source to its destination like Trace path; the traffic
animation shows equal-cost paths sharing it equally.

**Rules.** With a `service` the demand's packets carry that protocol and
port, and every ruleset on their way decides them like other traffic, in the
simulation as in the design report: a demand that a rule refuses is lost.
A Security gateway that breaks the protocol decides it as a transfer: one to
its listening port, from a source its rule permits, arrives at the gateway;
anything else over TCP or UDP is refused. Where the rules can't decide it (a policy
that isn't stated, a row by the source port), the report says "unknown" with
the reason; the simulation passes what isn't evaluated and names the device.
A demand to a multicast group can only be `udp/<port>`; routers and firewalls
decide it where they route it. Without a `service` no rule is asked: the
demand passes, and the simulation and the design report say "not checked
against rules". Two exceptions: a firewall that routes a multicast demand
decides it as `udp/5001`, and the design report shows no path where the rules
on the way permit nothing at all between the two ends.

**Capacity.** The design report compares the stated traffic with the
stated capacity of the configured model (no failure applied): the
demands, and the applications with an `interval` (their sizes, written or
the profile's defaults; payload rates). A resource is counted once: a cable
(its `speed`; VLANs and tunnels riding it share it), an aggregate (the
speeds of its members that are up; one flow at most one member's), a radio
(its Wi-Fi associations share it). How a demand spreads over equal-cost
paths or members is not assumed: a resource fits when even all of a demand
on one path fits, exceeds when even an equal split exceeds, else it depends
on the distribution. Without stated traffic capacity is not evaluated; a
cable without a speed is insufficient information. No queues, delay or
hardware forwarding limits are modeled.

Validation: unknown keys, a missing `source`, `destination` or `bandwidth`,
a bandwidth that isn't one, a `service` that can't be read, one other than
`udp/<port>` to a multicast group and a duplicate id are **errors**; an end that
names nothing of the model is a **warning** (the demand can't be traced and
is shown as lost). At most 2000 demands.

## `failure_domains` (shared-failure domains)

Optional. Components that fail together: a rack, a room or site, shared
power, a shared conduit, a shared provider. Membership is explicit: a
group of the diagram is never a failure domain by itself (it may stay
purely organizational), only one written here is. A failure domain is
analysis data: an experiment can take it as its scope, the design report lists it, and
Analyze has a switch for it that turns all its members off at once and tries it
as one loss among the weak spots. It is a what-if
condition, never a probability, and a file means the same network with or
without it.

```yaml
failure_domains:
  - id: hq-rack-a           # required, unique, and no id of a device, cable, relation, network or group
    label: HQ rack A        # optional (the id if empty)
    kind: rack              # required: rack, room, site, power, conduit, provider, other
    members: [hq-core1, l-uplink-1, power-a-devices]   # required: devices, cables, relations, groups
    description: …          # optional
```

A member is a device, a cable (a link's id), a relation or a group (every
device in it, nested groups included). What a failed member takes with it
is what the failure analysis propagates: a device its interfaces and
cables, a cable its ports, a relation what runs over it.

Validation: unknown keys, a missing or unknown `kind`, no `members`, a
member that names nothing of the model, a duplicate id and an id that is
already another object's are **errors**. At most 500 failure domains.

## `experiments` (saved, repeatable experiments)

Optional. A repeatable, explicitly configured sequence of actions and
observations applied to a defined architecture and starting state
(Simulate → **Experiments…**, **Run**): not an automatic test of everything,
and not a scripting language. Analysis data: saving or editing one never
starts it, and a file means the same network with or without it.

```yaml
experiments:
  - id: cold-tv                        # required, unique among the experiments
    name: Cold start — the TV gets an address   # required (a draft without one is kept: not runnable)
    duration: 2min                     # required to run: it always ends (at most 1h of scenario time)
    start: cold                        # optional: booted (the default) or cold
    settle: 30s                        # optional, booted only: the network runs this long first (not the experiment's time)
    scope: targets                     # optional: targets, or one of {group: …}, {vlan: …}, {domain: …}, {device: …}; none: the entire model
    params: {link_up_delay: 1s}        # optional: parameters of Start simulation (the rest: their defaults)
    actions:                           # at one time, in the order written
      - {id: ctl, at: 0s, do: start_app, target: tv/control}
      - {id: join, at: 5s, do: join, target: "rx:e0", group: 239.1.1.1}
      - {at: 2s, after: join, do: start_stream, target: "src:e0", group: 239.1.1.1, interval: 500ms, for: 30s}
      - {at: 40s, do: fail, target: cell-cabinet, for: 40s}   # a device, cable, relation or failure domain; restored after 40 s
    observe:                           # read after that time's actions; without at: at the end
      - {id: up, at: 0s, within: 60s, of: device, target: tv, expect: operational}
      - {at: 0s, within: 90s, of: address, target: "tv:wlan0", family: ipv4, expect: acquired}
      - {at: 3s, after: join, within: 10s, of: receive, target: "rx:e0", group: 239.1.1.1, min: 3, expect: received}
      - {at: 0s, within: 110s, of: session, target: r1, protocol: ospf, to: r2, expect: established}
      - {of: app, target: ctl, expect: delivered}
    description: …
```

**Durations.** Every duration (`duration`, `settle`, `at`, `within`,
`interval`, `for`) is one value: a number with `ms`, `s`, `min` or `h`
(`90s`, `1.5min` is read as 90 s). The editor writes it canonically, in the
largest whole unit (`2h`, `5min`, `90s`, `1500ms`); the unit it shows (sec,
min, hours) is the editor's, not the model's.

**Starting state.** `booted` (the default): the network starts up at the
start, every device on. With `settle`, it runs that long first; that time is
not the experiment's. `cold`: every device with a power lifecycle is off
when the run starts and is powered on at t = 0, then boots as the simulation
boots it — its boot time, its ports negotiating, a VM once its host is up, a
container by its restart policy. Cables, patch panels, TAPs and external
networks have no lifecycle and are not powered. Boot time is experiment
time. A cold start never changes the model's devices.

**Timing.** A step's time is `at` after the start, or `at` after the action
named by `after` was **submitted** (its own time, resolved along the chain).
A submitted action is no completed one: a time never promises that a
protocol's prerequisite has happened; an observation says what happened.
An action whose device is still coming up (booting, or waiting for its
host) **waits** for it — said in the run, with how long — and is submitted
when the device is operational, or **timed out** when the run ends first; a
time after the start never waits for the whole network. A cycle of `after`,
or an `after` naming no action, keeps the experiment from running (and is
said).

| `do` | Target | Required / optional |
|---|---|---|
| `send` | the source (device, device:interface, device/application, address) | `to` / `service` (`tcp/443`, `udp/53`, `icmp`), `count`, `interval`; prepared from the communication's identity, as Trace path's handoff |
| `fail`, `restore` | a device (powered off, on), a cable, a relation, a non-IP interconnect, a failure domain (its members) | — / `for` (fail: restored after it) |
| `shut`, `no_shut` | device:interface | — / `for` (shut: brought up after it) |
| `flap`, `stop_flap` | device:interface | — / `for` (flap: stopped after it) |
| `power_off`, `power_on` | a device | — / `for` (power_off: powered on again after it, and booting) |
| `join`, `leave` | a host's device:interface | `group` |
| `start_stream`, `stop_stream` | a host's device:interface | `group` / `port` (5000), `interval` (1s), `size` (1000), `for`; on scenario time |
| `start_app`, `stop_app` | device/application | — / `for` (start_app: stopped after it) |
| `gnss_loss`, `jam`, `spoof`, `gnss_restore` | a GNSS receiver or antenna | — / `for` (the first three: the signal back after it) |

`for` is how long an action lasts; an action that is instantaneous (a join,
a send, a power-on) has none.

| `of` | Target | Other fields | `expect` | Window | Evidence (the simulation's own state) |
|---|---|---|---|---|---|
| `send` | a send action's `id` | | `delivered` (every message), `failed` | traffic | each message's answer |
| `app` | a start action's `id`, or device/application | | `delivered`, `failed` | traffic | the application's exchanges (an MQTT client: its publication rounds) |
| `receive` | a host's device:interface | `group` / `min` | `received`, `not received` | traffic | datagrams of the group that arrived at the host |
| `mqtt` | a subscribing client (device/application) | — / `topic`, `min` | `delivered`, `not delivered` | traffic | publications the client received from its broker |
| `reach` | the source | `to` / `service` | `available`, `unavailable` | state | the communication check on the simulation's state |
| `device` | a device | | `operational`, `booting`, `on`, `off` | state | its power lifecycle |
| `interface` | device:interface | | `up`, `down` | state | the port's operational state |
| `link` | a cable | | `up`, `down` | state | the cable at both ends |
| `address` | a host's device:interface | — / `family` (`ipv4`, `ipv6`) | `acquired`, `none` | state | its DHCPv4 lease (with its binding time), or a preferred SLAAC / DHCPv6 address |
| `neighbor` | a device | `to` (an address, a device, an interface) | `resolved`, `unresolved` | state | its ARP or neighbor table: a complete entry |
| `route` | a device | `to` | `present`, `absent` | state | its effective route lookup |
| `session` | a device | `protocol` / `to` (the peer) | `established`, `down` | state | the protocol's session state |
| `member` | a multicast router or a host | `group` | `present`, `absent` | state | a router's IGMP / MLD membership table; the groups the device joined itself |
| `timing` | a device | — / `protocol` (`ptp`, `ntp`) | `synchronized`, `unsynchronized` | state | its PTP clock state, or its NTP client's |
| `reference` | a device | — / `protocol` (`ptp`, `ntp`) | `locked`, `holdover`, `lost` | state | the state of the clock's stated `reference` |
| `position` | a device | | `available`, `unavailable` | state | the source, receiver, antenna and data path of its position |

**Evaluation.** `within` is an evaluation window: a *state* is satisfied as
soon as it holds within it — *already* so when the window opened, or
*reached* at a moment the result names (the evidence's own time where it
has one: a boot's end, a lease's binding, a first datagram; else when it was
read, every 0.1 s of scenario time, a communication
every second) — and violated when it does not by its end. *Traffic* is
counted until the window ends: what was sent is not what arrived, a route
is no delivery, and a timing state is a protocol state, never an accuracy.
Without a window, an observation is read at once. Verdicts: **satisfied**,
**violated**, **indeterminate** (not decidable: nothing sent yet, still on
its way, outside the scope, stopped before it was reached) and
**unsupported** (the target has no such state: a device observation of an
external network). A target is always named: nothing defaults to the
whole architecture. Finishing the sequence proves nothing; only
observations do.

**Scope.** `targets` runs the devices the steps name (targets, destinations,
an application's peer or broker) with their dependencies (DHCP and DNS
providers, the routing domains and switches they need: the dependency slice
of each); `group`, `vlan`, `domain` and `device` as in Start simulation. A
narrower scope runs fewer devices: what runs outside it — load on a shared
link, another host's traffic — is not modeled, and a run says how many
devices of the model it ran.

**Runs.** Each run starts from the experiment's defined start (a new
simulation of the model, or of its scope's sub-model, on the shared engine),
on scenario time only, so a run is repeatable; every step is an event of the
simulation's clock. A run plays in the diagram with the simulation's own
pacing and shows only the experiment's traffic: its operations and what they
cause, and the prerequisite traffic of its devices (a host's DHCP, DNS,
address resolution and router discovery; the queries of a receiver's LAN;
the sessions or clocks an observation reads). The rest of the network runs,
hidden, and never holds the display or the run back. Shown or not, a run
gives the same result. An action is **submitted**, **refused** (with the
simulation's reason, or outside the scope), **waiting**, **timed out** or
**undone** (its `for` ran out). A run can be paused, sped up, skipped to
its result and stopped; it is compared with the previous one. Not measured:
convergence time, throughput, synchronization accuracy.

**Validation.** What is written wrong is an **error**: an unknown key,
action or observation, a value that is no duration or number, a time after
the end, an expected outcome the observation can't have, an unknown
parameter, family or protocol, `start: cold` with `settle`, a duplicate id.
What is not configured yet — a missing `name`, `duration`, `target`, `to`,
`group`, `protocol` or `expect` — and what names nothing of the model (a
target, a scope, an `after`) is a **warning**: the step stays in the model
with what it misses, so that it can be finished, and the experiment can't
run until nothing is missing. A field the step does not take (`for` on a
join) is a warning and is not used. At most 200 experiments, 200 actions and
200 observations each. Renaming a device, cable or relation updates the
targets.

## `views` (saved views)

Optional. A named way of looking at the model (Find → **Saved views…**):
display state only. Opening one changes what is drawn — never the
network, an analysis or a simulation (a running one goes on). **Save
current view** writes the one on screen.

```yaml
views:
  - id: iot-vlan                       # required, unique among the views
    name: The IoT VLAN                 # required
    view: logical                      # required: physical or logical
    focus: {target: core-sw, context: vlan, vlan: 30}   # optional
    devices: [core-sw, ap1, cam1, cam2]                 # optional: only these (left out: every device)
    collapse: [garage]                 # optional: groups drawn as one box each
    hide_types: [server, switch:l2]    # optional: device types left out (a type stands for each of its kinds)
    hide_protocols: [ospf]             # optional: protocols not drawn
    options: {labels: false}           # optional: labels, groups, networks, routes (each on when left out)
    viewport: {x: 420, y: 180, zoom: 1.25}   # optional: the diagram's centre and zoom; left out: fitted
    description: …
```

`focus`: `target` (a device, `device:interface`, or `network:…`,
`group:…`, `link:…`) with `hops` (1–3), or a contextual focus with
`context`: `vlan` (with `vlan`), `dependencies`, `multicast` (with
`group`), `timing`, `vrf` (with `vrf`) — as Focus… has them. (A focus Analyze makes of a result's objects — Show only relevant objects — is saved as the device selection it shows.)

Validation: unknown keys, a missing `name` or `view`, an unknown device
type, context or option, a zoom outside 0.05–6, hops outside 1–3 and a
duplicate id are **errors**; a device or focus target that names nothing of
the model is a **warning** (the view opens without it). Renaming a device
or interface updates its views.

## Simulation parameters and device attributes

Simulate → Start simulation… opens a dialog with the simulation's
**Layer 1–4 parameters** (eight per layer): one collapsible section per
layer, every field prefilled with its
default, its unit, a short help with the default and its source, and a
range check; changed values are marked *modified*, and each section and
the whole form can be reset. The same sections are in the Simulation
window, where a change applies at once, at the current simulated time
(and is written to the event log). The values are remembered for the next
start in the same browser session; they are **never written to the
model**. What a device or a cable overrides is written in the model, in
its optional `simulation:` block (only the overrides).

### Order of precedence

One order decides which value is in effect, everywhere (the engine, the
window, the tables, the Edit tab):

1. **configured**: explicit configuration on the object in the model, for
   example a relation's OSPF `hello` / `dead` or BFD `interval` /
   `multiplier`, a cable's `simulation: {latency, loss}` or `speed`, an
   interface's `mtu`, a [device setting](#device-settings-config_profiles-port_profiles-custom_settings-roles)
   the simulation uses (its own or a profile's);
2. **object**: the simulation attribute written on the object itself, at
   its [level](#levels-where-an-attribute-is-written): a
   VLAN's (its network's), a relation's, a DHCP scope's or a DNS zone's
   `simulation:`;
3. **device**: the device's simulation attribute (`simulation:` on it): a
   device-level attribute, or the device-wide default of an object-level
   attribute that allows one (the tables say which);
4. **simulation**: the simulation-wide value (the dialog, the window);
5. **default**: the built-in common default, with its source.

Wherever a value is shown it says where it comes from: *configured on …*,
*VLAN …* / *relation …* / *scope …* / *zone …*, *device*,
*simulation* or *default* (with its source). A derived timer
follows its base: OSPF's dead interval is 4 × the hello interval, BGP's
hold time 3 × the keepalive (a written `hold` is the device's own; the
session negotiates the smaller of the two ends'). A cable's latency and loss come from the
cable, else from one of its devices (a cloud's `latency` and `loss`: the
larger of the two ends), else from the simulation.

### Levels: where an attribute is written

Every simulation attribute belongs to one level, and is written in that
object's `simulation:` block. An interface has none: a device's attribute
holds for all its interfaces.

| Level | Written in | Examples |
|---|---|---|
| device | the device's `simulation:` | boot time, ECMP paths, the spanning-tree mode and bridge priority, a firewall's policy; for all its interfaces: ARP timers, link-up delay, edge port and BPDU guard, the LACP mode and rate, IGMP, a DHCP client's retries |
| VLAN | the `simulation:` of a network with a `vlan` | the snooping querier, unregistered multicast, fast leave |
| relation | a relation's `simulation:` | a VRRP group's advertisement interval, an IPsec tunnel's lifetimes, a load balancer pool's health checks |
| service | a DHCP scope's or a DNS zone's `simulation:`; a Hypervisor service's, a virtual switch's or a Container engine's | the offer delay and ping check of a scope, a zone's record TTL; the VM restart time, the teaming failover detection, the container start time |

Some relation and service attributes may also be written on the device, as
the default for its objects (the column *Also device-wide*): `ike_lifetime`
on a gateway holds for each of its IPsec relations unless one says otherwise.
An attribute written at a level it doesn't belong to is an **error** that
names its level; it is never moved automatically.

What a single port does is configuration, not a simulation attribute: the
[device settings](#device-settings-config_profiles-port_profiles-custom_settings-roles) `l2.portfast`, `l2.bpdu_guard`,
`l2.root_guard`, `l2.stp_cost` and `l2.stp_port_priority` of a port (and the
`security.*` settings of an interface) are used by the simulation, and win over the device's attribute. An
interface's `simulation:`, which earlier releases accepted, is ignored with a
warning. Its attributes are the device's now, except five without a
device-wide meaning: `stp_root_guard`, `stp_cost` and `stp_port_priority`
(write the port's settings `l2.root_guard`, `l2.stp_cost` and
`l2.stp_port_priority`), `flapping` (start it in the simulation or in an
experiment) and `stp` (the device's `stp_mode: "off"` turns it off for every
port).

**Path cost and port priority.** On an aggregate, write them on the aggregate:
its member ports are one port of the spanning tree. A port without
`l2.stp_cost` has the cost of its speed (20 Tbit/s ÷ speed: 20 000 at
1 Gbit/s), one without `l2.stp_port_priority` has 128. The cost counts at the
port that receives the root's BPDUs. The port priority is compared by the
neighbour, so set it on the switch nearer to the root. Both hold for every VLAN.

In the Edit tab all attributes of a device, and those of its services, are
in one place of its form; a network and a relation have a collapsed
*Simulation* section. Each attribute shows whether it is inherited (and from
where), overridden, or reset.

### The parameters

The tables below are generated from the registry
(`src/analysis/sim/params.ts`). A duration may be written with a unit
(`250us`, `300ms`, `30s`, `5min`, `4h`); a bare number is in the unit the
attribute names (seconds, or milliseconds for latencies, BFD, the route
recomputation delay, the ICMP rate limit and the beacon interval). A
choice of on and off may also be written `true` / `false`. A list
(`listening`, `test_targets`) is one text with commas or a YAML
list; `none` is an empty one. A per-VLAN value (`bridge_priority_vlans`) is
a list of `VLAN: value` pairs, ranges allowed.

#### Layer 1 – Physical (8)

| Parameter | Default | Range | Source of the default | Also |
|---|---|---|---|---|
| Link latency | 100 µs | 0 s – 10 s | about 20 km of fibre (5 µs per km); a cable in one building is far shorter | attribute `latency` (device); configured: a cable’s simulation: latency |
| Packet loss | 0 % | 0 % – 100 % | a healthy link loses nothing | attribute `loss` (device); configured: a cable’s simulation: loss |
| Loss-of-signal detection | 0 s | 0 s – 1 min | Junos hold-time down 0 ms (Cisco carrier-delay is the same idea) | attribute `los_detection` (device) |
| Link-up delay | 2 s | 0 s – 5 min | 1000BASE-T autonegotiation and link training (IEEE 802.3 clauses 28 and 40) take about 2 s | attribute `link_up_delay` (device) |
| Default speed | 1 Gbit/s | 1 kbit/s – 1600 Gbit/s | 1000BASE-T, the usual access port | configured: a cable’s speed |
| Flapping: down time | 5 s | 100 ms – 1 h | a demonstration value |  |
| Flapping: up time | 10 s | 100 ms – 1 h | a demonstration value |  |
| Flapping: cycles | 3 (0: continuous) | 0 (continuous) – 1000 | a demonstration value |  |

#### Layer 2 – Data link (7)

| Parameter | Default | Range | Source of the default | Also |
|---|---|---|---|---|
| ARP timeout | 4 h | 1 s – 2147483 s | Cisco IOS (4 h); RFC 826 sets none | attribute `arp_timeout` (device) |
| ARP retransmit interval | 1 s | 100 ms – 1 min | RFC 4861 RETRANS_TIMER (used for ARP as well) | attribute `arp_retransmit` (device) |
| ARP retries | 3 | 1 – 10 | RFC 4861 MAX_MULTICAST_SOLICIT (used for ARP as well) | attribute `arp_retries` (device) |
| NDP reachable time | 30 s | 1 s – 1 h | RFC 4861 REACHABLE_TIME | attribute `ndp_reachable_time` (device) |
| MAC aging time | 5 min | 10 s – 1000000 s | IEEE 802.1D-2004 recommended ageing time | attribute `mac_aging` (device) |
| Spanning tree | RSTP | `rstp`, `mstp`, `pvst`, `stp`, `off` | IEEE 802.1D-2004 (RSTP, the default of current switches) | attribute `stp_mode` (device) |
| Default MTU | 1500 | 68 – 65535 | RFC 894 (IP over Ethernet) | configured: an interface’s mtu |

#### Layer 3 – Network (8)

| Parameter | Default | Range | Source of the default | Also |
|---|---|---|---|---|
| Default TTL / hop limit | 64 | 1 – 255 | RFC 1700 (IANA); Linux, macOS and most routers | attribute `ttl` (device) |
| Send ICMP errors | On | `on`, `off` | RFC 1812 §4.3 and RFC 4443 (routers and hosts send them) | attribute `icmp_errors` (device) |
| OSPF hello interval | 10 s | 1 s – 65535 s | RFC 2328 Appendix C.3 | configured: an OSPF relation’s hello and dead |
| BGP keepalive | 1 min | 1 s – 21845 s | Cisco IOS: keepalive 60 s, hold 180 s; RFC 4271 §10 suggests 30 s and 90 s | configured: a BGP relation’s keepalive and hold |
| BFD interval | 300 ms | 3 ms – 10 s | a common configuration (RFC 5880 sets none) | configured: a BFD relation’s interval and multiplier |
| BFD multiplier | 3 | 1 – 255 | a common configuration (RFC 5880 sets none) | configured: a BFD relation’s multiplier |
| VRRP advertisement interval | 1 s | 10 ms – 40.95 s | RFC 9568 §5.2.7 (100 centiseconds) | attribute `vrrp_advert` (relation) |
| IGMP / MLD query interval | 125 s | 1 s – 3175 s | RFC 9776 §8.2 and RFC 9777 §9.2 (125 s) | attribute `igmp_query_interval` (device) |
| Route recomputation delay | 200 ms | 0 s – 1 min | Junos spf-options delay (200 ms) | attribute `spf_delay` (device) |

#### Layer 4 – Transport (8)

| Parameter | Default | Range | Source of the default | Also |
|---|---|---|---|---|
| TCP SYN retries | 6 | 0 – 20 | Linux net.ipv4.tcp_syn_retries (about 127 s in all) | attribute `tcp_syn_retries` (device) |
| TCP initial retransmission timeout | 1 s | 10 ms – 1 min | RFC 6298 §2.1 |  |
| TCP keepalive time | 2 h | 1 s – 24 h | RFC 1122 §4.2.3.6 (at least 2 h); Linux tcp_keepalive_time | attribute `tcp_keepalive` (device) |
| Reply to closed ports | On | `on`, `off` | RFC 9293 §3.10.7.1 (RST) and RFC 1122 §3.2.2.1 (port unreachable) | attribute `closed_port_reply` (device) |
| Endpoint test traffic | Off | `on`, `off` | off, so that the timeline shows the protocols alone until it is wanted | attribute `test_traffic` (device) |
| Test traffic interval | 5 s | 100 ms – 1 h | a demonstration value | attribute `test_interval` (device) |
| Test traffic type | ICMP echo | `icmp`, `tcp`, `udp`, `multicast` | ping, the usual first test | attribute `test_type` (device) |
| Application response timeout | 5 s | 100 ms – 10 min | dig’s default timeout (5 s); Windows ping waits 4 s | attribute `app_timeout` (device) |

#### Device attributes (79)

| Key | Attribute | Default | Range | Source of the default | Applies to | Also device-wide |
|---|---|---|---|---|---|---|
| `latency` | Link latency (ms) | 100 µs | 0 s – 10 s | about 20 km of fibre (5 µs per km); a cable in one building is far shorter | clouds |  |
| `loss` | Packet loss | 0 % | 0 % – 100 % | a healthy link loses nothing | clouds |  |
| `los_detection` | Loss-of-signal detection (ms) | 0 s | 0 s – 1 min | Junos hold-time down 0 ms (Cisco carrier-delay is the same idea) | devices with ports |  |
| `link_up_delay` | Link-up delay (s) | 2 s | 0 s – 5 min | 1000BASE-T autonegotiation and link training (IEEE 802.3 clauses 28 and 40) take about 2 s | devices with ports |  |
| `arp_timeout` | ARP timeout (s) | 4 h | 1 s – 2147483 s | Cisco IOS (4 h); RFC 826 sets none | devices with an address |  |
| `arp_retransmit` | ARP retransmit interval (s) | 1 s | 100 ms – 1 min | RFC 4861 RETRANS_TIMER (used for ARP as well) | devices with an address |  |
| `arp_retries` | ARP retries | 3 | 1 – 10 | RFC 4861 MAX_MULTICAST_SOLICIT (used for ARP as well) | devices with an address |  |
| `ndp_reachable_time` | NDP reachable time (s) | 30 s | 1 s – 1 h | RFC 4861 REACHABLE_TIME | devices with an address |  |
| `mac_aging` | MAC aging time (s) | 5 min | 10 s – 1000000 s | IEEE 802.1D-2004 recommended ageing time | switches |  |
| `stp_mode` | Spanning tree | RSTP | `rstp`, `mstp`, `pvst`, `stp`, `off` | IEEE 802.1D-2004 (RSTP, the default of current switches) | switches |  |
| `ttl` | Default TTL / hop limit | 64 | 1 – 255 | RFC 1700 (IANA); Linux, macOS and most routers | devices with an address |  |
| `icmp_errors` | Send ICMP errors | On | `on`, `off` | RFC 1812 §4.3 and RFC 4443 (routers and hosts send them) | devices with an address |  |
| `igmp_query_interval` | IGMP / MLD query interval (s) | 125 s | 1 s – 3175 s | RFC 9776 §8.2 and RFC 9777 §9.2 (125 s) | routers and Layer 3 devices (Layer 3 switches, firewalls, gateways …); switches |  |
| `spf_delay` | Route recomputation delay (ms) | 200 ms | 0 s – 1 min | Junos spf-options delay (200 ms) | routers and Layer 3 devices (Layer 3 switches, firewalls, gateways …) |  |
| `tcp_syn_retries` | TCP SYN retries | 6 | 0 – 20 | Linux net.ipv4.tcp_syn_retries (about 127 s in all) | devices with an address |  |
| `tcp_keepalive` | TCP keepalive time (s) | 2 h | 1 s – 24 h | RFC 1122 §4.2.3.6 (at least 2 h); Linux tcp_keepalive_time | devices with an address |  |
| `closed_port_reply` | Reply to closed ports | On | `on`, `off` | RFC 9293 §3.10.7.1 (RST) and RFC 1122 §3.2.2.1 (port unreachable) | devices with an address |  |
| `test_traffic` | Endpoint test traffic | Off | `on`, `off` | off, so that the timeline shows the protocols alone until it is wanted | endpoints |  |
| `test_interval` | Test traffic interval (s) | 5 s | 100 ms – 1 h | a demonstration value | endpoints |  |
| `test_type` | Test traffic type | ICMP echo | `icmp`, `tcp`, `udp`, `multicast` | ping, the usual first test | endpoints |  |
| `app_timeout` | Application response timeout (s) | 5 s | 100 ms – 10 min | dig’s default timeout (5 s); Windows ping waits 4 s | endpoints |  |
| `boot_time` | Boot time (s) | 30 s (container 2 s, vm 20 s, router 1 min, firewall 1 min, vpn_gateway 1 min, security_gateway 1 min, load_balancer 1 min) | 0 s – 1 h | a demonstration value (containers start in seconds, chassis routers in minutes) | every device |  |
| `max_paths` | Maximum ECMP paths | 4 | 1 – 64 | Cisco IOS maximum-paths (4) | routers and Layer 3 devices (Layer 3 switches, firewalls, gateways …) |  |
| `mac_table_size` | MAC table size | 8192 | 1 – 1000000 | a small access switch (data sheets: 8 K–16 K entries) | switches |  |
| `stp_hello` | STP hello time (s) | 2 s | 1 s – 10 s | IEEE 802.1D-2004 Table 17-1 | switches |  |
| `stp_forward_delay` | STP forward delay (s) | 15 s | 4 s – 30 s | IEEE 802.1D-2004 Table 17-1 | switches |  |
| `stp_max_age` | STP max age (s) | 20 s | 6 s – 40 s | IEEE 802.1D-2004 Table 17-1 | switches |  |
| `bridge_priority` | Bridge priority | 32768 | 0 – 61440 | IEEE 802.1D-2004 §17.13.7 (32768) | switches |  |
| `bridge_priority_vlans` | Bridge priority per VLAN | empty: the bridge priority in every VLAN | a value, or per VLAN: `4096, 20: 8192, 30-39: 12288` | MSTP instances and Rapid PVST+ (one tree per VLAN) | switches |  |
| `stp_edge` | Edge port (PortFast) | Off | `on`, `off` | off unless configured (Cisco spanning-tree portfast) | switches |  |
| `stp_bpdu_guard` | BPDU guard | Off | `on`, `off` | off unless configured (Cisco spanning-tree bpduguard) | switches |  |
| `stp_link_type` | Link type | Auto | `auto`, `point-to-point`, `shared` | IEEE 802.1w (auto: by duplex) | switches |  |
| `lacp_rate` | LACP rate | Slow | `slow`, `fast` | IEEE 802.1AX (slow periodic time) | devices with an aggregate (LACP): all of them |  |
| `lacp_mode` | LACP mode | Active | `active`, `passive` | IEEE 802.1AX-2020 (Actor_Activity: active or passive), Cisco channel-group mode, Junos lacp passive | devices with an aggregate (LACP): all of them |  |
| `ha_failover` | HA failover detection (s) | 3 s | 100 ms – 5 min | a common setting (3 missed heartbeats of 1 s) | firewalls |  |
| `fail_mode` | When it fails | Fail open | `open`, `closed` | the hardware bypass of most inline appliances | IDS / IPS |  |
| `inspection_latency` | Inspection latency (ms) | 0 s | 0 s – 10 s | none unless set (see the appliance’s data sheet) | IDS / IPS |  |
| `restart_policy` | Restart policy | No | `no`, `always`, `on-failure`, `unless-stopped` | Docker (no) | containers |  |
| `snmp_interval` | SNMP polling interval (s) | 1 min | 1 s – 24 h | a demonstration value (300 s is common in production) | systems and SNMP managers |  |
| `snmp_timeout` | SNMP timeout (s) | 1 s | 100 ms – 1 min | net-snmp (1 s) | systems and SNMP managers |  |
| `association_time` | Client association time (s) | 1 s | 0 s – 1 min | a demonstration value (WPA2-PSK takes well under a second, 802.1X longer) | access points |  |
| `beacon_interval` | Beacon interval (ms) | 102.4 ms | 10 ms – 10 s | IEEE 802.11 (100 TU = 102.4 ms) | access points |  |
| `client_idle_timeout` | Client idle timeout (s) | 5 min | 10 s – 24 h | Cisco WLC user idle timeout (300 s) | access points |  |
| `respond_to_ping` | Respond to ping | On | `on`, `off` | RFC 1122 §3.2.2.6 (every host answers echo requests) | devices with an address |  |
| `respond_to_broadcast_ping` | Respond to broadcast ping | Off | `on`, `off` | Linux icmp_echo_ignore_broadcasts (RFC 1122 §3.2.2.6 allows ignoring them) | devices with an address |  |
| `icmp_rate_limit` | ICMP error rate limit (ms) | 500 ms | 0 s – 1 min | Cisco IOS ip icmp rate-limit unreachable (500 ms); RFC 1812 §4.3.2.8 | devices with an address |  |
| `directed_broadcast` | Forward directed broadcasts | Off | `on`, `off` | RFC 2644 (off by default since 1999) | routers and Layer 3 devices (Layer 3 switches, firewalls, gateways …) |  |
| `proxy_arp` | Proxy ARP | Off | `on`, `off` | off unless configured (security.proxy_arp; Cisco IOS answers by default, the hardening guides switch it off) | routers and Layer 3 devices (Layer 3 switches, firewalls, gateways …); switches; firewalls |  |
| `icmp_redirects` | Send ICMP redirects | Off | `on`, `off` | off unless configured (security.icmp_redirects; RFC 1812 §5.2.7.2; Cisco IOS sends them by default) | routers and Layer 3 devices (Layer 3 switches, firewalls, gateways …); switches; firewalls |  |
| `icmp_unreachables` | Send ICMP unreachables | On | `on`, `off` | RFC 1812 §4.3.2 (routers send them; security.icmp_unreachables switches them off) | routers and Layer 3 devices (Layer 3 switches, firewalls, gateways …); switches; firewalls |  |
| `gratuitous_arp_send` | Send gratuitous ARP | On | `on`, `off` | RFC 5227 §2.3 (an interface announces its address when it comes up) | routers and Layer 3 devices (Layer 3 switches, firewalls, gateways …); switches; firewalls |  |
| `gratuitous_arp_accept` | Accept gratuitous ARP | On | `on`, `off` | RFC 826 merge (an entry it has is updated; none is created) | routers and Layer 3 devices (Layer 3 switches, firewalls, gateways …); switches; firewalls |  |
| `storm_control_broadcast` | Storm control: broadcast | off | 0 (off) – 100000000 | off unless configured (Cisco storm-control) | switches |  |
| `storm_control_multicast` | Storm control: multicast | off | 0 (off) – 100000000 | off unless configured (Cisco storm-control) | switches |  |
| `deny_action` | Deny action | Drop | `drop`, `reject` | the implicit deny of PAN-OS and Cisco ASA (silent) | firewalls |  |
| `stateful` | Stateful | On | `on`, `off` | every current firewall | firewalls |  |
| `tcp_session_timeout` | TCP session timeout (s) | 1 h | 1 s – 168 h | PAN-OS (3600 s) | firewalls |  |
| `tcp_handshake_timeout` | TCP handshake timeout (s) | 5 s | 1 s – 1 h | PAN-OS tcp-init (5 s) | firewalls |  |
| `udp_session_timeout` | UDP session timeout (s) | 30 s | 1 s – 168 h | PAN-OS (30 s) | firewalls |  |
| `icmp_session_timeout` | ICMP session timeout (s) | 6 s | 1 s – 1 h | PAN-OS (6 s) | firewalls |  |
| `listening` | Listening services | empty: its service relations’ ports | a list: `tcp/443`, `udp/53`, `tcp/8000-8080`, `icmp`, `any`; `none` | the ports of the service relations it serves | servers, VMs, containers, storage; load balancers; proxies |  |
| `test_targets` | Test targets | empty: its gateway and service relations | a list: a device, `device:interface` or an address (or a host name), each optionally with `tcp/<port>`, `udp/<port>` or `icmp`; `none` | its gateway and the servers of its service relations | endpoints |  |
| `dhcp_retries` | DHCP retries | 4 | 1 – 20 | RFC 2131 §4.1 (4, 8, 16, 32 s: about a minute) | devices with a DHCP client (`ipv4: dhcp`) |  |
| `dhcp_backoff` | DHCP retransmission delay (s) | 4 s | 100 ms – 64 s | RFC 2131 §4.1 (4 s, doubled each time up to 64 s) | devices with a DHCP client (`ipv4: dhcp`) |  |
| `link_local_fallback` | Link-local fallback | Off | `on`, `off` | off unless set (RFC 3927: Windows and macOS use it) | devices with a DHCP client (`ipv4: dhcp`) |  |
| `arp_probe` | ARP probe of the offered address | Off | `on`, `off` | RFC 2131 §3.1 step 5 (SHOULD); off unless set: ISC dhclient does not probe, Windows and dhcpcd do | devices with a DHCP client (`ipv4: dhcp`) |  |
| `igmp_version` | IGMP / MLD version | IGMPv3 / MLDv2 | `v3`, `v2` | Linux, Windows and current routers (RFC 9776, RFC 9777) | devices with an address |  |
| `unsolicited_report_interval` | Unsolicited report interval (s) | by version: v2 10 s, v3 1 s | 0 (by version: v2 10 s, v3 1 s) – 1 min | RFC 2236 §8.10 (10 s) and RFC 9776 §8.11 (1 s) | devices with an address |  |
| `igmp_querier` | IGMP / MLD querier | On | `on`, `off` | on where a router runs PIM or IGMP (Cisco IOS, Junos) | routers and Layer 3 devices (Layer 3 switches, firewalls, gateways …) |  |
| `igmp_max_response` | Query response interval (s) | 10 s | 100 ms – 25 s | RFC 9776 §8.3 (10 s) | routers and Layer 3 devices (Layer 3 switches, firewalls, gateways …); switches |  |
| `igmp_robustness` | Robustness variable | 2 | 1 – 7 | RFC 9776 §8.1 (2) | routers and Layer 3 devices (Layer 3 switches, firewalls, gateways …); switches |  |
| `last_member_query_interval` | Last member query interval (s) | 1 s | 100 ms – 25 s | RFC 9776 §8.8 (1 s) | routers and Layer 3 devices (Layer 3 switches, firewalls, gateways …); switches |  |
| `pim_dr_priority` | PIM DR priority | 1 | 0 – 4294967295 | RFC 7761 §4.3.2 (1) | routers and Layer 3 devices (Layer 3 switches, firewalls, gateways …) |  |
| `spt_switchover` | SPT switchover | Immediately | `immediately`, `never` | Cisco IOS spt-threshold 0 (immediately) | routers and Layer 3 devices (Layer 3 switches, firewalls, gateways …) |  |
| `router_port_aging` | Router port aging (s) | 5 min | 10 s – 1 h | Cisco IOS multicast router port (5 min) | switches |  |
| `multicast_passthrough` | Multicast passthrough | Off | `on`, `off` | firewalls drop multicast unless configured (PAN-OS, Cisco ASA) | firewalls |  |
| `multicast_to_unicast` | Multicast to unicast | Off | `on`, `off` | off unless configured (Cisco VideoStream, Aruba) | access points |  |
| `multicast` | Carries multicast | Off | `on`, `off` | the internet routes no multicast | clouds |  |
| `icmp_probe_interval` | ICMP probe interval (s) | 1 min | 1 s – 24 h | Zabbix simple checks (1 min) | systems and SNMP managers |  |

#### VLAN attributes (3)

IGMP / MLD snooping itself is no simulation attribute: it is each switch's
own configuration, [`igmp_mld_snooping`](#igmp--mld-snooping-per-vlan). The
former attributes `igmp_snooping` and `unknown_multicast` are unknown
attributes now (the error says where snooping is configured). Where a group
without members goes with snooping enabled is the VLAN's own explicit
policy, `unregistered_multicast` (it applies only where snooping is enabled:
disabled or not configured floods anyway): `router-ports` (the default) —
to the multicast router ports only, as RFC 4541 §2.1.2 requires, and
nowhere where the VLAN has none — or `flood` — to every port of the VLAN,
which the RFC allows.

| Key | Attribute | Default | Range | Source of the default | Applies to | Also device-wide |
|---|---|---|---|---|---|---|
| `snooping_querier` | Snooping querier | Off | `on`, `off` | off unless configured (Cisco ip igmp snooping querier) | every switch carrying the VLAN |  |
| `unregistered_multicast` | Unregistered multicast | To the router ports only | `router-ports`, `flood` | RFC 4541 §2.1.2: unregistered packets must reach the router ports; flooding them is allowed | every switch carrying the VLAN |  |
| `fast_leave` | Fast leave | Off | `on`, `off` | off unless configured (Cisco immediate-leave) | every switch carrying the VLAN |  |

#### Relation attributes (13)

| Key | Attribute | Default | Range | Source of the default | Applies to | Also device-wide |
|---|---|---|---|---|---|---|
| `vrrp_advert` | VRRP advertisement interval (s) | 1 s | 10 ms – 40.95 s | RFC 9568 §5.2.7 (100 centiseconds) | `vrrp`, `hsrp`, `carp`, `glbp` relations |  |
| `ike_lifetime` | IKE SA lifetime (s) | 24 h | 1 min – 8760 h | Cisco IKEv2 (86 400 s) | `ipsec` relations | yes |
| `child_lifetime` | Child SA lifetime (s) | 1 h | 1 min – 8760 h | Cisco IOS and strongSwan (1 h) | `ipsec` relations | yes |
| `rekey_margin` | Rekey margin (s) | 9 min | 0 s – 24 h | strongSwan margintime (9 min) | `ipsec` relations | yes |
| `dpd_interval` | DPD interval (s) | 10 s | 1 s – 1 h | a common setting (RFC 7296 sets none) | `ipsec` relations | yes |
| `dpd_retries` | DPD retries | 3 | 1 – 20 | a common setting | `ipsec` relations | yes |
| `response_time` | Service response time (ms) | 0 s | 0 s – 1 min | none unless set | a server’s service relations | yes |
| `health_check_interval` | Health check interval (s) | 2 s | 100 ms – 1 h | HAProxy inter (2 s) | a load balancer’s pool (its member relations) |  |
| `health_check_timeout` | Health check timeout (s) | 2 s | 100 ms – 10 min | HAProxy timeout check (defaults to inter) | a load balancer’s pool (its member relations) |  |
| `health_check_threshold` | Health check failure threshold | 3 | 1 – 100 | HAProxy fall (3) | a load balancer’s pool (its member relations) |  |
| `persistence_timeout` | Persistence timeout (s) | 3 min | 0 s – 24 h | F5 BIG-IP source address affinity (180 s) | a load balancer’s pool (its member relations) |  |
| `algorithm` | Balancing algorithm | Round robin | `round-robin`, `least-connections`, `source-hash` | HAProxy and F5 BIG-IP (round robin) | a load balancer’s pool (its member relations) |  |
| `multicast_over_tunnel` | Multicast over tunnels | On | `on`, `off` | GRE carries multicast; plain IPsec does not (RFC 4301) | `ipsec`, `gre`, `vxlan`, `wireguard`, `openvpn`, `l2tp` relations | yes |

#### Service attributes (8)

| Key | Attribute | Default | Range | Source of the default | Applies to | Also device-wide |
|---|---|---|---|---|---|---|
| `offer_delay` | Offer delay (ms) | 0 s | 0 s – 1 min | none unless set (Windows Server: a delay for the secondary of a split scope) | a DHCP server’s scopes | yes |
| `ping_check` | Ping check before offering | Off | `on`, `off` | Windows Server conflict detection (0 attempts: off) | a DHCP server’s scopes | yes |
| `record_ttl` | Record TTL (s) | 1 h | 0 s – 168 h | a common zone default (1 h) | a DNS server’s zones |  |
| `vm_restart` | VM restart time (s) | 1 min | 0 s – 1 h | a demonstration value (HA failure detection plus the restart) | a Hypervisor service (`services.hypervisor.simulation`) |  |
| `failover_detection` | Teaming failover detection (ms) | 1 s | 0 s – 1 min | a demonstration value (link-status failover detection takes about a second) | a virtual switch |  |
| `container_start` | Container start time (s) | 2 s | 0 s – 10 min | a demonstration value (a container starts in seconds) | a Container engine service (`services.container_engine.simulation`) |  |
| `transfer_delay` | Transfer delay (ms) | 1 ms | 0 s – 1 min | a demonstration value (a security gateway inspects what it transfers) | a Security gateway's Domain separation (`services.separation.simulation`) |  |
| `transfer_loss` | Transfer loss (%) | 0 % | 0 % – 100 % | none unless set | a Security gateway's Domain separation (`services.separation.simulation`) |  |

| Device type | Device-wide simulation attributes |
|---|---|
| Router (`router`) | `los_detection`, `link_up_delay`, `arp_timeout`, `arp_retransmit`, `arp_retries`, `ndp_reachable_time`, `ttl`, `icmp_errors`, `igmp_query_interval`, `spf_delay`, `tcp_syn_retries`, `tcp_keepalive`, `closed_port_reply`, `boot_time`, `max_paths`, `lacp_rate`, `lacp_mode`, `respond_to_ping`, `respond_to_broadcast_ping`, `icmp_rate_limit`, `directed_broadcast`, `proxy_arp`, `icmp_redirects`, `icmp_unreachables`, `gratuitous_arp_send`, `gratuitous_arp_accept`, `dhcp_retries`, `dhcp_backoff`, `link_local_fallback`, `arp_probe`, `igmp_version`, `unsolicited_report_interval`, `igmp_querier`, `igmp_max_response`, `igmp_robustness`, `last_member_query_interval`, `pim_dr_priority`, `spt_switchover` |
| Switch (`switch`) | `los_detection`, `link_up_delay`, `arp_timeout`, `arp_retransmit`, `arp_retries`, `ndp_reachable_time`, `mac_aging`, `stp_mode`, `ttl`, `icmp_errors`, `igmp_query_interval`, `spf_delay`, `tcp_syn_retries`, `tcp_keepalive`, `closed_port_reply`, `boot_time`, `max_paths`, `mac_table_size`, `stp_hello`, `stp_forward_delay`, `stp_max_age`, `bridge_priority`, `bridge_priority_vlans`, `stp_edge`, `stp_bpdu_guard`, `stp_link_type`, `lacp_rate`, `lacp_mode`, `respond_to_ping`, `respond_to_broadcast_ping`, `icmp_rate_limit`, `directed_broadcast`, `proxy_arp`, `icmp_redirects`, `icmp_unreachables`, `gratuitous_arp_send`, `gratuitous_arp_accept`, `storm_control_broadcast`, `storm_control_multicast`, `dhcp_retries`, `dhcp_backoff`, `link_local_fallback`, `arp_probe`, `igmp_version`, `unsolicited_report_interval`, `igmp_querier`, `igmp_max_response`, `igmp_robustness`, `last_member_query_interval`, `pim_dr_priority`, `spt_switchover`, `router_port_aging` |
| Firewall (`firewall`) | `los_detection`, `link_up_delay`, `arp_timeout`, `arp_retransmit`, `arp_retries`, `ndp_reachable_time`, `ttl`, `icmp_errors`, `igmp_query_interval`, `spf_delay`, `tcp_syn_retries`, `tcp_keepalive`, `closed_port_reply`, `boot_time`, `max_paths`, `lacp_rate`, `lacp_mode`, `ha_failover`, `respond_to_ping`, `respond_to_broadcast_ping`, `icmp_rate_limit`, `directed_broadcast`, `proxy_arp`, `icmp_redirects`, `icmp_unreachables`, `gratuitous_arp_send`, `gratuitous_arp_accept`, `deny_action`, `stateful`, `tcp_session_timeout`, `tcp_handshake_timeout`, `udp_session_timeout`, `icmp_session_timeout`, `dhcp_retries`, `dhcp_backoff`, `link_local_fallback`, `arp_probe`, `igmp_version`, `unsolicited_report_interval`, `igmp_querier`, `igmp_max_response`, `igmp_robustness`, `last_member_query_interval`, `pim_dr_priority`, `spt_switchover`, `multicast_passthrough` |
| Access point (`ap`) | `los_detection`, `link_up_delay`, `arp_timeout`, `arp_retransmit`, `arp_retries`, `ndp_reachable_time`, `ttl`, `icmp_errors`, `tcp_syn_retries`, `tcp_keepalive`, `closed_port_reply`, `boot_time`, `association_time`, `beacon_interval`, `client_idle_timeout`, `respond_to_ping`, `respond_to_broadcast_ping`, `icmp_rate_limit`, `dhcp_retries`, `dhcp_backoff`, `link_local_fallback`, `arp_probe`, `igmp_version`, `unsolicited_report_interval`, `multicast_to_unicast` |
| Load balancer (`load_balancer`) | `los_detection`, `link_up_delay`, `arp_timeout`, `arp_retransmit`, `arp_retries`, `ndp_reachable_time`, `ttl`, `icmp_errors`, `igmp_query_interval`, `spf_delay`, `tcp_syn_retries`, `tcp_keepalive`, `closed_port_reply`, `boot_time`, `max_paths`, `lacp_rate`, `lacp_mode`, `respond_to_ping`, `respond_to_broadcast_ping`, `icmp_rate_limit`, `directed_broadcast`, `proxy_arp`, `icmp_redirects`, `icmp_unreachables`, `gratuitous_arp_send`, `gratuitous_arp_accept`, `listening`, `dhcp_retries`, `dhcp_backoff`, `link_local_fallback`, `arp_probe`, `igmp_version`, `unsolicited_report_interval`, `igmp_querier`, `igmp_max_response`, `igmp_robustness`, `last_member_query_interval`, `pim_dr_priority`, `spt_switchover` |
| IDS/IPS (`ids_ips`) | `los_detection`, `link_up_delay`, `boot_time`, `fail_mode`, `inspection_latency` |
| VPN gateway (`vpn_gateway`) | `los_detection`, `link_up_delay`, `arp_timeout`, `arp_retransmit`, `arp_retries`, `ndp_reachable_time`, `ttl`, `icmp_errors`, `igmp_query_interval`, `spf_delay`, `tcp_syn_retries`, `tcp_keepalive`, `closed_port_reply`, `boot_time`, `max_paths`, `lacp_rate`, `lacp_mode`, `ike_lifetime`, `child_lifetime`, `rekey_margin`, `dpd_interval`, `dpd_retries`, `respond_to_ping`, `respond_to_broadcast_ping`, `icmp_rate_limit`, `directed_broadcast`, `proxy_arp`, `icmp_redirects`, `icmp_unreachables`, `gratuitous_arp_send`, `gratuitous_arp_accept`, `dhcp_retries`, `dhcp_backoff`, `link_local_fallback`, `arp_probe`, `igmp_version`, `unsolicited_report_interval`, `igmp_querier`, `igmp_max_response`, `igmp_robustness`, `last_member_query_interval`, `pim_dr_priority`, `spt_switchover`, `multicast_over_tunnel` |
| Security gateway (`security_gateway`) | `los_detection`, `link_up_delay`, `arp_timeout`, `arp_retransmit`, `arp_retries`, `ndp_reachable_time`, `ttl`, `icmp_errors`, `tcp_syn_retries`, `tcp_keepalive`, `closed_port_reply`, `boot_time`, `respond_to_ping`, `respond_to_broadcast_ping`, `icmp_rate_limit`, `dhcp_retries`, `dhcp_backoff`, `link_local_fallback`, `arp_probe`, `igmp_version`, `unsolicited_report_interval` |
| Server (`server`) | `los_detection`, `link_up_delay`, `arp_timeout`, `arp_retransmit`, `arp_retries`, `ndp_reachable_time`, `ttl`, `icmp_errors`, `tcp_syn_retries`, `tcp_keepalive`, `closed_port_reply`, `boot_time`, `lacp_rate`, `lacp_mode`, `response_time`, `respond_to_ping`, `respond_to_broadcast_ping`, `icmp_rate_limit`, `listening`, `dhcp_retries`, `dhcp_backoff`, `link_local_fallback`, `arp_probe`, `igmp_version`, `unsolicited_report_interval` |
| Virtual machine (`vm`) | `arp_timeout`, `arp_retransmit`, `arp_retries`, `ndp_reachable_time`, `ttl`, `icmp_errors`, `igmp_query_interval`, `spf_delay`, `tcp_syn_retries`, `tcp_keepalive`, `closed_port_reply`, `boot_time`, `max_paths`, `lacp_rate`, `lacp_mode`, `response_time`, `respond_to_ping`, `respond_to_broadcast_ping`, `icmp_rate_limit`, `directed_broadcast`, `proxy_arp`, `icmp_redirects`, `icmp_unreachables`, `gratuitous_arp_send`, `gratuitous_arp_accept`, `listening`, `dhcp_retries`, `dhcp_backoff`, `link_local_fallback`, `arp_probe`, `igmp_version`, `unsolicited_report_interval`, `igmp_querier`, `igmp_max_response`, `igmp_robustness`, `last_member_query_interval`, `pim_dr_priority`, `spt_switchover` |
| Container (`container`) | `arp_timeout`, `arp_retransmit`, `arp_retries`, `ndp_reachable_time`, `ttl`, `icmp_errors`, `tcp_syn_retries`, `tcp_keepalive`, `closed_port_reply`, `boot_time`, `lacp_rate`, `lacp_mode`, `response_time`, `restart_policy`, `respond_to_ping`, `respond_to_broadcast_ping`, `icmp_rate_limit`, `listening`, `dhcp_retries`, `dhcp_backoff`, `link_local_fallback`, `arp_probe`, `igmp_version`, `unsolicited_report_interval` |
| Storage (`storage`) | `los_detection`, `link_up_delay`, `arp_timeout`, `arp_retransmit`, `arp_retries`, `ndp_reachable_time`, `ttl`, `icmp_errors`, `tcp_syn_retries`, `tcp_keepalive`, `closed_port_reply`, `boot_time`, `lacp_rate`, `lacp_mode`, `response_time`, `respond_to_ping`, `respond_to_broadcast_ping`, `icmp_rate_limit`, `listening`, `dhcp_retries`, `dhcp_backoff`, `link_local_fallback`, `arp_probe`, `igmp_version`, `unsolicited_report_interval` |
| Endpoint (`endpoint`) | `los_detection`, `link_up_delay`, `arp_timeout`, `arp_retransmit`, `arp_retries`, `ndp_reachable_time`, `ttl`, `icmp_errors`, `tcp_syn_retries`, `tcp_keepalive`, `closed_port_reply`, `test_traffic`, `test_interval`, `test_type`, `app_timeout`, `boot_time`, `respond_to_ping`, `respond_to_broadcast_ping`, `icmp_rate_limit`, `test_targets`, `dhcp_retries`, `dhcp_backoff`, `link_local_fallback`, `arp_probe`, `igmp_version`, `unsolicited_report_interval` |
| Cloud (`cloud`) | `latency`, `loss`, `los_detection`, `link_up_delay`, `boot_time`, `multicast` |
| System (`system`) | `los_detection`, `link_up_delay`, `arp_timeout`, `arp_retransmit`, `arp_retries`, `ndp_reachable_time`, `ttl`, `icmp_errors`, `tcp_syn_retries`, `tcp_keepalive`, `closed_port_reply`, `boot_time`, `snmp_interval`, `snmp_timeout`, `respond_to_ping`, `respond_to_broadcast_ping`, `icmp_rate_limit`, `dhcp_retries`, `dhcp_backoff`, `link_local_fallback`, `arp_probe`, `igmp_version`, `unsolicited_report_interval`, `icmp_probe_interval` |
| The thirteen [equipment types](#equipment-types) | `los_detection`, `link_up_delay`, `arp_timeout`, `arp_retransmit`, `arp_retries`, `ndp_reachable_time`, `ttl`, `icmp_errors`, `tcp_syn_retries`, `tcp_keepalive`, `closed_port_reply`, `boot_time`, `lacp_rate`, `lacp_mode`, `response_time`, `respond_to_ping`, `respond_to_broadcast_ping`, `icmp_rate_limit`, `listening`, `dhcp_retries`, `dhcp_backoff`, `link_local_fallback`, `arp_probe`, `igmp_version`, `unsolicited_report_interval` |

Validation reports, as errors: an unknown key in a `simulation:` block
(with a suggestion), an attribute written at the wrong level (it names the
right one), an attribute that does not apply to the device's
type or the object (the table above; the Edit tab lists the ones that apply to the
device itself, e.g. LACP only with an aggregate, the VPN attributes only on
a gateway or an IPsec endpoint), a value out of its range, and a value
that isn't one (a duration without a known unit, a speed that isn't one,
a choice that isn't offered).

```yaml
devices:
  - id: core1
    type: switch
    layer3: true
    simulation: {arp_timeout: 300, mac_aging: 120, stp_mode: stp, spf_delay: 50ms}
  - id: inet
    type: cloud
    simulation: {latency: 15, loss: 0.5}
  - id: fw1
    type: firewall
    simulation: {deny_action: reject, udp_session_timeout: 60}
  - id: web
    type: server
    simulation: {listening: [tcp/443, tcp/80], respond_to_ping: false}
  - id: pc1
    type: endpoint
    simulation: {test_traffic: "on", test_targets: "web tcp/443, 10.0.0.53 udp/53"}
  - id: lab-sw1
    type: switch
    simulation: {stp_mode: "off", storm_control_broadcast: 1000}
    interfaces:
      - {id: p1, vlans: 10}
      - {id: up2, vlans: [10, 20]}
networks:
  - {id: users, cidr: 10.10.10.0/24, vlan: 10, simulation: {snooping_querier: "on"}}
relations:
  - {id: gw, protocol: vrrp, endpoints: [core1, core2], simulation: {vrrp_advert: 300ms}}
links:
  - {id: uplink2, a: "acc-sw:up2", b: "core2:down1"}
```

### Multicast

An interface may join groups and send streams (`multicast:`), for the
protocol simulation:

```yaml
devices:
  - id: pc2
    type: endpoint
    interfaces:
      - id: eth0
        ip: 10.10.20.22/24
        multicast:
          join:
            - 239.1.1.1                                     # any source (ASM)
            - {group: 232.1.1.1, sources: [10.30.0.30]}     # source-specific (SSM)
  - id: mcsrc
    type: server
    interfaces:
      - id: eth0
        ip: 10.30.0.30/24
        multicast:
          streams:
            - {group: 239.1.1.1, port: 5004, interval: 2s, size: 1316}
```

| Key | Description |
|---|---|
| `join` | groups: an address, or `{group, sources}`. A group is in 224.0.0.0/4 or ff00::/8 and not link-local (224.0.0.0/24, ff02::/16: those are never joined or routed). A source-specific group (232.0.0.0/8, ff3x::/32) needs its `sources` (unicast addresses of the same family), and a device whose simulation sets `igmp_version: v2` cannot join with a source list. A group is joined once per interface. |
| `streams` | UDP streams: `group` (required), `port` (1–65535, default 5004, RTP), `interval` (a duration, default 1 s; a bare number in seconds), `size` (bytes, 1–65000, default 1316: seven MPEG-TS packets). |

The interface needs an address. An IGMP relation's `group` attribute is a
join of its host end too, and a demand to a group is a stream (UDP 5001).
PIM's rendezvous point is a router's `protocols: {pim: {rp: …}}`, else a PIM
relation's `rp`, else the candidate RP (`candidate_rp: yes`) with the
highest router ID.

What the simulation does with them:

- **The querier election** (IGMPv2 / IGMPv3, MLDv1 / MLDv2; RFC 9776 §6.6,
  RFC 9777 §7.6). The **candidates** are configured: every interface with
  an address of a router that runs PIM (or is the router end of an IGMP
  relation) whose `igmp_querier` is on (the default there), and every VLAN
  of a switch with the VLAN's `snooping_querier: on`, its snooping enabled
  and an IPv4 address on its VLAN interface there (it queries from it).
  Enabling snooping makes no candidate; a candidate is not yet the querier.
  The **role** is the election's: it starts by itself with the simulation —
  each candidate, as soon as its interface is up (a switch: its first
  port), takes itself for the querier *for now* and sends its **startup
  queries**: robustness of them, a quarter of the query interval apart.
  Every candidate that hears a query from a **lower address** stops
  querying (a non-querier); the lowest address of the LAN keeps querying,
  and once its startup queries are sent it is the elected querier, which
  sends a General Query every query interval. A non-querier that hears
  nothing from the querier for the **other querier present interval**
  (robustness × query interval + response interval ÷ 2) takes over. The
  election is the LAN's: only the queries that reach a candidate count (its
  cables, VLANs and ports), so two LANs with the same VLAN ID elect apart,
  and a device can be the querier on one LAN and a non-querier on another.
  A candidate whose interface or device goes down stops (its schedule with
  it); up again, it starts afresh (startup queries; a lower one silences it
  again). One schedule per candidate: a newer start ends the older one.
  **Timing**: a candidate's first query goes when its interface is up (a
  port comes up after the link-up delay: in the private house the core's
  VLAN 20 query is at t = 2 s), the next startup query a quarter of the
  query interval later (125 s ÷ 4 = 31.25 s: t = 33.25 s), then one every
  query interval; a non-querier takes over at its last-heard query plus
  the other querier present interval. These are deadlines of the
  simulated clock, which runs on its own whatever is on screen: the query
  is sent at its time and drawn as it is sent (see the README's
  *Concurrency*). Every candidate's next deadline is recorded and shown
  (the mark's tooltip, **Show querier election**'s *Next*).
- **Members** (`igmp_version` of the host): a host reports a join at once
  and again after the unsolicited report interval, and keeps its
  membership (its intent) until it leaves: it answers every query after a
  random delay (from the seed) up to the response interval, and (v2) sends
  none when it heard another member's report first. What the switches and
  routers learned of it lasts the membership interval (robustness × query
  interval + 2 × response interval; IGMPv2 / MLDv1: one response interval) and is refreshed by these answers; if they
  don't arrive (its cable down, a filter), the network forgets it while the
  host still wants the group, and learns it again from its next answer. A
  host that is off sends nothing; on again it reports its groups. A
  **leave** ends the host's membership at once (no later answer for the
  group) and sends an IGMPv2 Leave / MLDv1 Done, or a v3 / MLDv2 report
  that blocks its sources; the querier (a router, or a switch that is the
  VLAN's querier) asks with group-specific queries, robustness times a last
  member query interval apart, and stops when a member answers; unanswered,
  the group goes at the routers and the port at the switches. Reports: v2
  to the group, v3 to 224.0.0.22, MLDv2 to ff02::16 (ICMPv6 143), all with
  TTL 1.
- **Snooping** (RFC 4541), each switch's own choice per VLAN
  ([`igmp_mld_snooping`](#igmp--mld-snooping-per-vlan)). Enabled: router
  ports from queries and PIM Hellos (for the router-port aging time), member
  ports per VLAN and group from reports (for the membership interval:
  robustness × query interval + 2 × response interval (IGMPv2 / MLDv1: one); refreshed by the
  answers to queries; with fast leave a leave removes the port at once,
  else the port is *leave pending* for robustness × last member query
  interval — the querier's group-specific queries, 2 × 1 s by default —
  and goes exactly then unless a member answers (still forwarded
  meanwhile, and the forwarding decision says so); a join applies to the
  next packet after its report was processed (in the order the events
  happen: a report and a packet at the same moment go as they come); a
  port whose link goes down loses
  its entries at once; a switch powered off forgets them; a new simulation
  starts with none). Each port of the VLAN has an explicit role for a
  group's packet: a **member port** (a report of that group arrived there),
  a **multicast router port** (a query or a PIM Hello arrived there: a
  multicast router or the VLAN's querier is behind it — a port is never one
  because the device behind it is a Layer 3 device or an uplink; it gets
  every group, members or not, and is no membership), the **ingress port**
  (never sent back), or neither. Reports and leaves go to the router ports
  only (RFC 4541 §2.1.1), so a member's report reaches the switches on the
  way to the querier and the routers, each learning the port it arrived on
  — nothing is copied between switches; a group's data goes to its member
  ports in that VLAN and the router ports (§2.1.2); a group without members
  (unregistered) goes by the VLAN's `unregistered_multicast`: the router
  ports only (the default; none there, nowhere — the log says where it
  ends) or flooded; link-local groups (queries, routing protocols) are
  always flooded. A port must also carry the VLAN, be up and not blocked by
  the spanning tree. A membership learned from a report applies to the
  very next packet: there is no forwarding cache to refresh, and no query
  is needed first. Without a querier in a snooping VLAN the switches learn
  no router port: a stream stays at the first switch, and a member's report
  never leaves the switch it reached (the diagram's badge says *no
  querier*; configure a multicast router or the snooping querier).
  Forwarding is by group: the sources an IGMPv3 / MLDv2 member names are
  shown in the snooping table but not filtered at the switch. Disabled, or
  not configured (an error of the checks): everything is flooded in the
  VLAN. A switch with `snooping_querier: on` (and snooping enabled) is a
  querier candidate of that VLAN (see the election above), from its VLAN
  interface's IPv4 address; without one it is no candidate (the log says
  so). Its queries are IGMP only (no MLD queries): IPv6 members are learned
  from their unsolicited reports and from the queries of a multicast
  router.
- **Snooping is not routing.** On a Layer 3 switch snooping decides what
  goes out of the ports of each VLAN; what crosses its VLAN interfaces to
  other VLANs is multicast routing, which needs PIM (and a member there).
  A Layer 3 switch without PIM routes no multicast, whatever its snooping:
  a membership in another VLAN is learned there, but nothing is routed to
  it.
- **Each snooping VLAN's role** (the simulation's badges beside the switch,
  one per VLAN with snooping enabled, in VLAN order): its own part —
  *Querier*, *Querier (startup)*, *Standby* (a candidate that yields),
  *Candidate down*, *Snooping* (no candidate), *Off* / *Booting* (powered off, still booting) — and,
  apart from it, whether the VLAN has a querier (*querier heard*, *no
  querier*). From the protocol's state per switch and VLAN (the queries
  that reached it), never from the configuration alone; a router port is
  where a querier or router is, not the switch being one.
- **Forwarding decisions.** For a multicast packet, each switch records
  its decision per port (sent as member port or router port, with the time
  left; or not, with a short reason) and each router its Layer 3 decision
  (its outgoing interfaces, or why none): the packet inspector shows them
  for a hop.
- **PIM sparse mode**: the designated router of a segment (the highest
  `pim_dr_priority`, then address) joins (*, G) towards the RP for its
  members, hop by hop along the unicast route (each RPF neighbour must be
  a PIM neighbour; while it is not, the join is tried again every 5 s).
  Joins are refreshed every 60 s and held 210 s; a router with no outgoing
  interface left prunes upstream. A source's first-hop router sends its data
  to the RP in Registers until the RP, which joins (S, G) towards the
  source, gets it natively and answers with a Register-Stop. A last-hop
  router joins (S, G) at the first packet (`spt_switchover: immediately`;
  `never` stays on the shared tree) and prunes the source off the shared
  tree ((S, G, rpt)). **SSM** groups are joined (S, G) towards each source,
  without an RP. **Dense mode** floods to every PIM neighbour and member
  interface; a router without receivers, or one that got a copy on another
  interface than its RPF interface, prunes it (for 210 s); a new member
  grafts it back.
- **The RPF check**: data that arrives on another interface than the one
  towards its source (or the RP, on the shared tree) is dropped. When the
  unicast routes change, every entry's RPF interface is checked again: a
  join to the new neighbour, a prune to the old one; the receivers miss the
  stream until the tree is rebuilt (logged when one receives nothing for
  three intervals).
- **Never routed**: link-local groups and packets with TTL 1 (each router
  decrements it). A router without PIM routes no multicast; a firewall only
  with `multicast_passthrough: on`; a cloud carries routed multicast only
  with `multicast: on`; a tunnel carries it only with its router's
  `multicast_over_tunnel` on (GRE carries multicast; plain IPsec does not).
  An access point with `multicast_to_unicast: on` sends a group to its
  wireless client as unicast frames.
- **Tests**: a UDP datagram to a group (Send test…, or test traffic of the
  multicast type: to every group joined in the model) is answered by
  nobody; the test lists the members that received it.

**Network events** (and a host's menu) join a group (**Join multicast
group**), leave one (**Leave multicast group**: the interface's
memberships offered, none chosen for you; its event follows what the
network had learned on the host's way — a snooping switch's port facing
it, a router's group on its subnet — until each is removed, or kept
because another member there answered) or start a stream (**Start
multicast stream**, ended by **Stop stream**); the groups and streams of
the model can be left or stopped the same way. A model's `interval` is simulated time (its stream belongs to
the scenario); a stream started during the simulation sends every
interval of real time instead, side by side with any others (see the
README's *Foreground and background*). **Show IGMP / MLD groups** (a router: its interfaces' querier state and
groups, with the last reporter, version, sources and expiry), **Show
snooping table** (a switch: per VLAN its router ports and each group's
member ports with version, sources, reporter and time left, and each VLAN's
setting), **Show group memberships** (a host: its own groups, version,
filter and what it received, and who queries its LAN), **Show querier
election** (a router or a switch candidate: per LAN its address, its
role — *Querier (startup)*, *Querier*, *Standby (non-querier)*, *Not a
candidate*, *Down* — the querier it yields to and how long until it would
take over, its next query or takeover, its general queries) and **Show multicast routes** (a router: (*, G) and (S, G) with their
RPF interface and neighbour, outgoing interfaces and flags, and the RP)
show the state, with the timers in effect.

### Layers 3 and 4, and broadcast

What the parameters and attributes above act on (the simulation is a
teaching and design-review model, not a protocol implementation; see the
README's limitations):

- **ICMP errors** (ICMPv6 for IPv6): *net unreachable* (a router without a
  route; type 3 code 0, ICMPv6 1/0), *host unreachable* (a next hop that
  does not answer ARP or neighbour solicitations after its retries; 3/1,
  ICMPv6 1/3), *TTL exceeded* (11/0, ICMPv6 3/0), *fragmentation needed*
  (DF set and a smaller MTU on the way; 3/4 with the MTU, ICMPv6 *packet
  too big* 2/0: IPv6 routers never fragment), *port unreachable* (a closed
  UDP port; 3/3, ICMPv6 1/4), *administratively prohibited* (a firewall
  that rejects; 3/13, ICMPv6 1/1), *reassembly time exceeded* (fragments
  missing after 30 s, Linux `ipfrag_time`). An error quotes the header of
  the packet it is about; its source is the address of the interface it
  is sent from (RFC 1812 §4.3.2.4). None is sent about an ICMP error, a
  fragment but the first, or a broadcast or multicast packet (an IPv6
  packet too big excepted, RFC 4443 §2.4), none where *Send ICMP errors* is
  off, at most one per the device's *ICMP error rate limit*; a blackhole
  route drops silently. A sender's own failure (no route, no ARP answer,
  larger than its own MTU) ends its test at once, without an ICMP error on
  the wire.
- **MTU and fragmentation**: an interface's MTU is its `mtu`, else the
  default MTU. An IPv4 packet without DF is cut into fragments (multiples
  of 8 bytes) and reassembled at its destination; with DF, or IPv6, it is
  dropped with the error above, and the sender lowers its **path MTU** to
  that destination (PMTUD, RFC 1191 / RFC 8201): TCP sends smaller segments.
  A frame larger than the `mtu` written on the receiving end of its cable
  (or on a switch port it leaves by) is dropped there without an error (an
  MTU mismatch). A tunnel takes what its `mtu` allows, else what its
  underlay leaves room for once encapsulated (the sizes under
  *Encapsulation sizes*), lower once its head learned a smaller path MTU:
  it fragments a larger IPv4 packet without DF before encapsulation and
  refuses one with DF (or IPv6) with the error, carrying what fits.
- **TCP** (RFC 9293): the three-way handshake; an unanswered SYN is sent
  again after the initial retransmission timeout, doubling each time
  (RFC 6298, at most 120 s), until the SYN retries are spent (the
  connection times out); unacknowledged data the same way (up to 15
  times, Linux `tcp_retries2`); a closed port answers with a RST; the
  client closes with FIN (TIME_WAIT 60 s); a connection kept open is
  probed after the keepalive time, then 9 probes 75 s apart (Linux), and
  reset when none is answered. BGP's TCP connection retransmits its SYN
  the same way before its ConnectRetry timer. **UDP**: a request is
  answered from an open port, else ICMP port unreachable (never for a
  broadcast or multicast destination). With *Reply to closed ports* off,
  nothing answers.
- **Listening services**: a device listens on its `listening` ports, else
  on the ports of the relations it serves (their profile's transport, e.g.
  HTTPS TCP 443, DNS UDP 53; both ends of BGP or LDP; a load balancer
  also on the ports it passes requests on to; a protocol break on its
  transfer profiles' ports). A request of a
  relation to a port its `listening` leaves out is refused like any other.
  A managed network device answers SSH, Telnet, HTTP(S) and SNMP as its
  settings say (*Management access* in [Device settings](#device-settings-config_profiles-port_profiles-custom_settings-roles)).
- **Firewalls** (routing ones) and devices with a policy: an enabled
  `policy:` decides each packet by its communication matrix (see
  *Rulesets*), keeping sessions when it is stateful: a reply passes when it
  belongs to a session (and ICMP errors about it), else the first row that
  decides wins and the default action decides the rest. A denying row
  drops (DENY) or rejects (REJECT: TCP RST from the destination's address,
  else ICMP administratively prohibited); the default action is answered as
  the firewall's `deny_action` says. A firewall without a policy, or with
  one that doesn't state `enabled`, is not evaluated: its traffic passes,
  marked in the log ("forwards … unevaluated"). Sessions time out by the
  timeouts (half-open, TCP, UDP, ICMP; a closed TCP session after 15 s,
  PAN-OS `tcp-time-wait`). Stateless, each packet is checked alone.
- **Test traffic**: an endpoint with test traffic on pings its gateway (its
  default route's next hop) and tests the servers of its service relations
  on their protocol and port, every test interval; its `test_targets`
  replace that list (a target without a test gets the test type: TCP to
  port 80, UDP to port 53). A test without an answer within the
  application response timeout fails. **Send test…** runs one test from
  any device to a device, an interface, an address, a subnet broadcast,
  255.255.255.255 or a multicast group, with the data size, DF and (TCP)
  keeping the connection open.
- **Load balancers and proxies** are full proxies for TCP: a client's
  connection ends at them; a load balancer passes the request to a
  healthy pool member (the servers of its own service relations) by its
  algorithm, a client keeping its member within the persistence timeout;
  health checks every interval (a TCP handshake, else the member's
  protocol), a member down after the failure threshold, up again at the
  first success. A Security gateway that breaks the protocol ends the
  request (leg 1) and opens a connection of its own to its transfer
  profile's forward address (leg 2), when its policy permits; the answer
  goes back on leg 1, and a transfer it does not permit is reset.
- **Monitoring**: a device that polls agents by SNMP pings each every ICMP
  probe interval (unanswered after 500 ms, fping's default).
- **Broadcast**: a broadcast frame (ff:ff:ff:ff:ff:ff) is flooded to every
  port of its VLAN but the one it came in on, trunks included, and never
  crosses a router. A router takes 255.255.255.255 itself and forwards it
  nowhere; a packet to a connected subnet's broadcast address goes out as a
  broadcast only where *forward directed broadcasts* is on (off by default,
  RFC 2644). A host answers a broadcast ping only with *respond to
  broadcast ping* on (off by default, as Linux). IPv6 has no broadcast: its
  all-nodes group ff02::1 (multicast) takes its place. **Highlight
  broadcast domain** (a device's or a cable's menu) marks the devices,
  ports and cables a broadcast from there reaches now.
- **Loops and storms**: a switch with its spanning tree `off` blocks none
  of its ports; a loop whose switches all run none stays open, and a
  flooded frame that comes back circulates and multiplies (a broadcast
  storm: a warning in the banner and the window, MAC addresses moving
  between ports). A frame is followed for 6 rounds (a real one circulates
  until the loop is broken). Storm control at a port (frames per second,
  broadcast and multicast) drops the looping frames: a loop forwards at
  line rate, above any threshold. The storm is over when the loop is
  broken (a cable down, a spanning tree on).
- **Wireless**: a client silent for its access point's client idle
  timeout is disassociated (the access point's frames to it are dropped);
  its next frame, and a link that comes back, waits for the next beacon
  (beacons at whole multiples of the beacon interval) and the association
  time.

Every message carries its headers: the **packet inspector** (a dot, or a
message of the event log) shows the frame layer by layer: source and
destination MAC (what a broadcast or multicast MAC is, and how an IP group
maps to it: 01:00:5e + the low 23 bits, 33:33 + the low 32 bits), the
802.1Q tag on that cable, the IP headers (outermost first: TTL, DF,
protocol, length, fragment, the Router Alert option), the transport header
(ports, TCP flags and the MSS option, ICMP type and code with the quoted
header) and what it carries. A TCP segment's dot is labelled with the flags
of its own header — its letters S, F, R, P, A, U, E, C in that order, in
brackets: *TCP [S,A]*, *BGP OPEN [P,A]* (the application's message keeps
its name, the flags are the transport's); *[]* has none. A relation's
message has its profile's transport (OSPF IP 89, BGP TCP 179 …).

### DHCP and DNS

With DHCP and DNS servers in the model
([Network services](#network-services-services-dhcp-and-dns-servers)),
the simulation runs their exchanges (protocols *DHCP* and *DNS*, group
Services):

* **DHCP (RFC 2131).** A client's interface starts without an address. As
  soon as its link is up it broadcasts a DHCPDISCOVER; a server in its
  broadcast domain gets it, or a relay there (`dhcp_relay`) forwards it as
  unicast with its own address as `giaddr`. The server offers the
  client's reservation, the address it had, else the first free one of the
  scope's range (not excluded, leased or reserved; with the ping check, none
  that answers), after its offer delay: "DHCPOFFER 10.10.10.100 · lease
  1 d". The client requests it, the server acknowledges, and the lease
  applies: the address (with a gratuitous ARP), the gateway as its default
  route, the DNS servers as its resolver's. Clients run in parallel;
  everything else a client sends waits for its lease (logged as a wait).
  It renews at T1 (half the lease) by unicast, rebinds at T2 (7/8) by
  broadcast, and loses the address when the lease ends. A pool without a
  free address does not answer a DISCOVER; a request for an address it
  can't give gets a DHCPNAK. Without an offer the client tries again after
  its retransmission delay (`dhcp_backoff`, doubled each time up to 64 s)
  for `dhcp_retries` times, then pauses five minutes; with
  `link_local_fallback` it takes a link-local address (169.254.0.0/16,
  RFC 3927) meanwhile.
* **DNS (RFC 1034 / 1035).** A host resolves a name through its DNS
  servers (from its lease, else `dns_servers`) over UDP 53: "DNS A?
  web.campus.example", answered "DNS A web.campus.example = 10.10.30.10".
  A server answers from its zones (following a CNAME within them),
  NXDOMAIN for a missing name in a zone it has, through its forwarders for
  other names (a DNS server of the model), else SERVFAIL. The resolver
  caches each answer for the record's TTL (`record_ttl` of the zone) and a
  negative answer (NXDOMAIN, or the name without a record of the type) for
  the same TTL (RFC 2308's SOA minimum; the model has no SOA), asks each
  server in turn with a 5 s timeout, goes round twice and hands over to the
  next server at a SERVFAIL, and else reports a timeout. *Send
  test* and test traffic accept a host name: the resolution is a dependency
  of the connection, which waits for it.
* **Tables.** *Show DHCP leases* on a DHCP server (each lease with its
  client, address and expiry, under its scopes' settings), *Show DNS zone*
  on a DNS server (every record with its TTL and source) and *Show DNS
  cache* on a host (each cached name with its server and what is left of
  its TTL).

Simplifications: one lease per interface; DHCPv6 on the server's own link
only (no DHCPv6 relay or prefix delegation);
no DHCPRELEASE or DHCPINFORM (DHCPDECLINE only after the optional `arp_probe`); no relay agent information
(option 82); offers are broadcast; a negative DNS answer is cached for the zone's TTL; no DNSSEC or TCP
fallback, and no recursion beyond the model's DNS servers.

### What the parameters do

* **Layer 1.** A frame takes its cable's latency plus its serialization
  time (its size at the cable's speed, the default speed when the cable
  has none); frames on one cable and direction go one after the other. A
  share of frames is lost where the packet loss says, from a fixed seed. A
  cable that goes down (failed, flapping, a shut port, a device powered
  off) drops what is on it at once; its ports notice after the
  loss-of-signal detection time (a port whose own device took it down: at
  once). When it comes back, its ports come up after the link-up delay
  (an access point's wireless links: its association time); a loss shorter
  than the detection time is never noticed. Flapping is an interface's
  (a cabled port's; a cable is no target): the port goes down for the
  flapping down time and up for the up time, for its cycles, its cable
  with it, while the port stays administratively up; one cable flaps from
  one of its ends at a time.
* **Layer 2.** The ARP and neighbour timers below; the MAC aging time and
  the MAC table size (a full table learns nothing new: frames to an
  unknown address are flooded); the spanning tree's convergence after a
  change: RSTP takes over at once at the switch at the change, after 3 ×
  the hello time (6 s) further away; STP after 2 × the forward delay
  (30 s) at the change, max age + 2 × the forward delay (50 s) further
  away. A topology change flushes the VLAN's MAC tables.
  Ports carry what they are configured with ([Port VLANs](#port-vlans-access-trunk-routed)):
  an access port sends and takes its VLAN's frames untagged; a trunk tags
  every VLAN but its native one (the packet inspector shows the 802.1Q
  tag). A VLAN interface is reached through any bridge port of its VLAN,
  answers ARP there and routes between VLANs on a Layer 3 device; the MAC
  tables learn per VLAN. A frame of a VLAN that a port doesn't allow is
  dropped, and an untagged frame between two ports whose native (or
  access) VLANs differ arrives in the other VLAN: the log explains both
  (*VLAN 30 is not allowed on the port (trunk of VLANs 10,20 (native
  10))*, *VLAN mismatch … it leaks from VLAN 10 into VLAN 20*). The
  spanning tree runs per bridge port; routed ports act at Layer 3.
* **Layer 3.** A device sends with its default TTL / hop limit (a
  protocol that sets one, e.g. OSPF's 1, keeps it). The protocols' timers
  follow the parameters through the order above. After anything that
  changes the routes (an adjacency, an interface) a router keeps using its
  old routes for its route recomputation delay (routers that recompute at
  the same moment share it; the log says *Routes recomputed at …*). Equal
  -cost next hops are used up to the device's maximum ECMP paths.
* **Devices.** Power off: its ports go dark, its tables and sessions are
  gone; power on: it boots for its boot time, then its ports come up and
  its sessions start afresh. An inline IDS / IPS that fails open passes
  frames on (nothing else); failing closed, nothing. A server's VMs and
  containers (devices of those types cabled to it) go down with it and are
  restarted after its VM restart time where another server is cabled to
  them (else when it is back). The IPsec lifetimes are rekeyed their
  margin before they end; DPD gives up after its retries. A server answers
  its service requests after its response time; an SNMP manager reports
  an agent that does not answer within its SNMP timeout as *Not
  responding*. The LACP rate is slow (30 s, timeout 90 s) or fast (1 s,
  timeout 3 s), IEEE 802.1AX.

During a simulation a change applies at once: pending periodic timers are
rescheduled (the next OSPF Hello goes at its last one plus the new
interval, or now when that has passed), the tables are checked against
their new timeouts (a shorter ARP timeout expires older entries now), and
latency, loss and flapping act from the next frame or cycle on. Each
change is written to the log, e.g. *Parameter changed: ARP timeout 4 h →
60 s (simulation)*. A device's Simulation section in the Edit tab is the
one part of the model that can be edited during a simulation: its changes
are normal edits (Undo takes them back) and apply there at once. The
timeline stays deterministic: the same model, start values and changes at
the same simulated times give the same result.

### ARP and neighbour timers

The protocol simulation keeps an **ARP table** (IPv4) and a **neighbour
table** (IPv6) for every device with an IP stack, and a **MAC table** for
every switch. They start empty and are filled only by what the simulation
resolves and learns. Their timers follow the order of precedence above;
each table shows the values in effect with where they come from:

| Timer | Device attribute | Default | Source of the default |
|---|---|---|---|
| ARP timeout | `arp_timeout` | 4 h | the Cisco IOS default (RFC 826 sets none; Linux uses neighbour unreachability detection instead) |
| NDP reachable time | `ndp_reachable_time` | 30 s | RFC 4861 §10, REACHABLE_TIME (30 000 ms) |
| Retransmit interval (ARP and NDP) | `arp_retransmit` | 1 s | RFC 4861 §10, RETRANS_TIMER (used for ARP as well) |
| Requests before an incomplete entry is dropped | `arp_retries` | 3 | RFC 4861 §10, MAX_MULTICAST_SOLICIT (used for ARP as well) |
| Delay before the first NDP probe | — | 5 s | RFC 4861 §10, DELAY_FIRST_PROBE_TIME |
| MAC aging time | `mac_aging` | 5 min | IEEE 802.1D-2004, the recommended ageing time |
| MAC table size | `mac_table_size` | 8192 | a small access switch |

An ARP entry that was used since it was learned is refreshed by a unicast
ARP Request when its timeout ends (and removed when that goes unanswered
after the retries); an unused one expires. IPv6 entries follow RFC 4861
(INCOMPLETE, REACHABLE, STALE, DELAY, PROBE). The simulation window's
**timer scale** (1:1, 1:60, 1:240, 1:3600) makes these timers run faster in
the simulation only; the values shown as in effect do not change.

### Generated MAC addresses

An interface without `mac` gets a generated one in the simulation: a
locally administered unicast address (`x2:…`), unique in the model, derived
from a fixed seed (the model's title and interfaces) and the interface's
`device:interface` id, so the same model always gives the same addresses.
They are marked *(simulated)* wherever they are shown and never written to
the model.

## `layout` (diagram positions)

Presentation only: the section never changes what the model means, and
a broken entry is a warning and ignored. NetAtlas writes it; you don't
have to.

```yaml
layout:
  routing: {physical: orthogonal}   # optional: lines at right angles (Structured)
  physical:                         # device id: [x, y]
    core: [520, 140]
    ap-1: [300, 420]
  logical:                          # devices, networks and multipoint relations
    core: [480, 300]
    internal: [480, 520]
  manual:                           # optional: what was placed by hand, per view
    physical: [ap-1]
```

| Key | Meaning |
|---|---|
| `physical`, `logical` | The centre of each node of the view: in the physical view the devices (a guest is drawn inside its host and has no entry); in the logical view the devices, the networks, the relations with three or more devices (their hubs) and a container network drawn as a network (`host/name`). Coordinates are numbers from −1 000 000 to 1 000 000. A view without entries shows the Default arrangement; a node without an entry is placed next to its neighbours, and nothing else moves. |
| `manual` | The nodes of each view placed by hand (`physical: [ids]`, `logical: [ids]`). It only tells *Manually adjusted* from *Edited since arranged* after a reload. |
| `routing` | How a view's cables (physical) and relations, memberships and next-hop lines (logical) are drawn: `orthogonal` for horizontal and vertical segments with right-angle bends only, the routing of **Structured**. Without an entry for a view, the standard routing: straight lines that bend around boxes. Any other value is a warning and ignored. |

Opening a file never writes positions. They are written when you drag a
node, make the first edit that changes the geometry (the positions shown
are stored, so nothing moves by itself) or use Auto-arrange. **Remove
stored positions** removes the whole section, routing included.

### Auto-arrange

Auto-arrange computes the positions of the view on screen from the model
alone, deterministically: the same model (in any key and list order) gets
the same positions, and arranging twice moves nothing the second time.
It writes them, with the routing, in one undo step:

| Option | Positions | `routing` of the view |
|---|---|---|
| **Default** | Rows by tier, groups placed by their cabling, each row ordered to keep cables short and uncrossed (physical); evenly spaced relations (logical). The layout every model starts with. | removed (standard) |
| **Compact** | The Default rows packed tight: the slack taken out, rows of leaf devices folded, unconnected groups side by side; the smallest of these that keeps the lines readable, never larger than Default (then Default's positions). | removed (standard) |
| **Structured** | Rows and columns on a 10 px grid: the rows of the physical Default layout in both views (networks and hubs of the logical view in a row under the highest row they connect), every item aligned with what it is connected to, room between rows for the lines that bend there. | `orthogonal` |

The option a view is arranged with is recognised from its positions *and*
its routing, so it is right after undo, reload and manual moves. After a
move the routing stays: a view arranged with Structured keeps its
right-angle lines.

## Validation and limits

Validation reports **all** problems it finds (up to 200). Each one comes with
a line number, a path such as `relations.gre-1.over`, the offending source line
and, where possible, a suggestion. In the editor the same problems are shown
next to the object and field they concern.

**Errors** cover:
* a missing `netatlas:` line, or any value other than `1`;
* missing required keys, wrong value types and unknown keys (with the closest
  known key as a suggestion; custom data belongs under `attrs`);
* invalid or duplicate ids, and unknown references (devices, interfaces,
  groups, networks, `over`);
* two cables on one port, or a cable on a logical interface;
* an interface id used twice on a device (across both lists), a `type` on a
  physical interface, a logical interface without a type or with one other
  than `loopback`, `virtual` or `tunnel`;
* a member port that isn't a physical interface of the same device or is
  listed twice; a tunnel source that is neither an address nor an interface
  of the device; a tunnel destination that is neither an address nor a
  device or interface of the model; `members`, `vlan`, `source` or
  `destination` on an interface of another type;
* `ipv4` that isn't `dhcp`, `pppoe` or `static`; `ipv4: dhcp` or
  `ipv4: pppoe` on an interface that also has IPv4 addresses, or on a
  loopback; `pppoe` without `ipv4: pppoe`, or with a password that is no
  secret reference; a PPPoE server whose pool holds its gateway or a static
  address, or whose gateway is no address of its own; an `ipv6`
  method that isn't one, `ipv6: static` without an IPv6 address, router
  advertisements on a device that routes nothing or without prefixes;
* a DNS name that isn't a valid host name, is listed twice on a device, has
  no interface, names an unknown interface or one with `ipv4: dhcp`, or
  lists an interface twice;
* `over` cycles;
* a relation `direction` other than `bidirectional` or `unidirectional`;
* a network without exactly one valid prefix (missing, an empty list,
  several prefixes, not a prefix);
* port VLANs: a switch port (or a switch's aggregate) without VLANs; VLAN
  IDs outside 1–4094, a bad range, a VLAN listed twice; a `native` VLAN that
  isn't one of the port's VLANs, or on an access port; `routed` where it
  doesn't apply or together with `vlans`; VLANs on an aggregate's member;
  an address on a bridge port; a subinterface for a VLAN its port carries
  as a bridge port; see [Port VLANs](#port-vlans-access-trunk-routed);
* VLAN interfaces: two for one VLAN on a device, `members` or `vlans` on
  one, a second one on a Layer 2 switch;
* static routes: see [Static routes](#static-routes);
* `mtu` outside 68–65535, `min_links` outside 1–64 or on an interface
  without members, a `router_id` that is neither an IPv4 address (without
  prefix length) nor a loopback of the device with an IPv4 address, routing
  services on a device that is not Layer 3+, unknown or misplaced protocol
  parameters, a mandatory parameter left out or a value of the wrong type,
  a link end's `duplex` other than
  `full`, `half` or `auto`;
* simulation attributes: an unknown key, one written at the wrong level
  (the message names its level: device, VLAN, relation or
  service), one that doesn't apply to the device or object, a value out of
  range or not one; see [Levels](#levels-where-an-attribute-is-written);
* network services: a service on a device that
  [may not run it](#services-the-registry-and-its-catalog); a DHCP server without a scope or a scope missing its network,
  range, gateway or DNS servers; a range outside its network, containing
  the gateway or a static address on a segment it serves, or overlapping a
  scope there; a bad
  lease time, exclusion, reservation or domain; a DNS server without a
  zone, a zone without a name or written twice, a bad record, a `listen`
  address that isn't the server's; a `dhcp_relay` on an interface that
  doesn't route or has no address; an address in `dns_servers`,
  `dhcp_relay`, `dns` or `forwarders` that isn't one;
* in `checks:`, an id that isn't a check, or a value other than `off`,
  `error`, `warning` or `info`;
* invalid loopback addresses, invalid VLAN IDs, and bad colours, categories
  or styles.

**Warnings** don't block rendering:
* an unknown protocol without a category;
* an address whose derived VLAN is ambiguous (overlapping networks with
  different VLANs);
* a prefix with bits beyond its length (of a network or a route), or the same
  prefix on two networks;
* a relation carried over another relation whose endpoints don't match;
* an interface address that isn't a valid IP address;
* the same address assigned twice;
* a port that is a member of two aggregates;
* a VLAN interface whose `vlan` differs from the VLAN of the network its
  address lies in, or whose VLAN no port of its device carries;
* a tunnel source address that no interface of the device has;
* the same DNS name on two devices;
* a demand whose source or destination names nothing of the model.

A file with **errors can still be opened and drawn**. Everything that
validated is shown, so an incomplete draft stays usable. Only files that
aren't valid YAML in the supported subset (or aren't a mapping) are refused
before editing.

### Consistency checks

Beyond the format's rules, NetAtlas checks whether the network the model
describes is consistent. Each check has a **stable id**, a severity
(**error**, **warning** or **info**), a message, every object it concerns and
a place to jump to; the Problems tab lists the findings with their check id,
and the Edit tab shows each one at its field. Findings never make a model
invalid, and they are reported only while the format has no errors.

**A check runs only on data that is present.** Where a value it compares is
missing, it says nothing; no default is assumed (a router's port without
VLANs is routed, not "access in VLAN 1").

| Id | Severity | Finds | Reads |
|---|---|---|---|
| `route-nexthop-self` | error | a next hop that is an address of the device itself | routes: `via`; interfaces: `ip` |
| `route-nexthop-interface` | error | a next hop outside the networks of the route's exit interface (not checked for an interface without an address) | routes: `via`, `interface`; interfaces: `ip` |
| `route-nexthop-unresolved` | error | a next hop that is neither in a network directly connected to the device in the route's VRF nor resolvable through another route (it names the VRF when the next hop is connected in another one) | routes: `prefix`, `via`, `interface`, `vrf`, `blackhole`; interfaces: `ip`, `vrf` |
| `route-nexthop-recursive` | info | a next hop that resolves through another route | the same |
| `route-exit-interface` | error | an exit interface that can't forward the route: a loopback, a member port of an aggregate, a physical port without a cable, an interface in another VRF | routes: `interface`, `vrf`; interfaces: `type`, `members`, `vrf`; links |
| `route-duplicate` | warning | the same route twice (prefix, next hop, distance, metric, VRF) | routes |
| `route-conflict` | warning | a blackhole and a forwarding route to one prefix at the same distance; routes via the same next hop at the same distance with different metrics | routes |
| `vlan-access-mismatch` | warning | access ports in different VLANs at the two ends of a cable (the cable joins the two VLANs) | interfaces: `vlans` (of the ports at both ends of a link) |
| `vlan-trunk-mismatch` | warning | trunks with different VLAN lists at the two ends (a VLAN only one end allows is dropped by the other); a routed port with subinterfaces counts as a trunk of their VLANs | interfaces: `vlans` |
| `vlan-native-mismatch` | error | trunks whose native VLANs differ, or one with a native VLAN and one without (untagged frames leak into another VLAN or are dropped) | interfaces: `vlans`, `native` |
| `vlan-access-trunk` | warning | an access port cabled to a trunk whose native VLAN isn't the access port's VLAN | interfaces: `vlans`, `native` |
| `vlan-unknown` | warning | VLANs on a port that no network and no VLAN interface defines (VLAN 1, the default VLAN, aside) | interfaces: `vlans`; networks and VLAN interfaces: `vlan` |
| `lag-member-vlans` | warning | members of an aggregate whose far ends carry different VLANs (a bundle carries the same VLANs on every member) | logical interfaces: `members`, `vlans`, `native`; interfaces: `vlans`, `native` at the far ends; links |
| `routing-policy` | warning | a routing policy that names what the model does not have: an advertised prefix the device has no connected network or static route for, a redistributed protocol it does not enable, a filter rule's peer that is no neighbour of the protocol, a filter without a catch-all rule (the implicit deny) | devices: `protocols:` (advertise, redistribute, import, export); interfaces' addresses; routes; the protocol's relations |
| `link-mtu-mismatch` | warning | different MTUs at the two ends of a cable | interfaces: `mtu`; links |
| `tunnel-mtu` | warning | a tunnel interface whose MTU plus the encapsulation overhead (table below) is larger than the MTU of its underlay; the message names the overhead assumed and the largest MTU that fits | tunnel interfaces: `mtu`, `source`; the MTU of the source interface, else of the device's ports on the links in `over`; the tunnel relations bound to it and the tunnels they ride on |
| `link-speed-mismatch` | warning | port speeds that differ between the ends, or from the link's speed | links: `speed`, `a`/`b` `speed` |
| `part-fibre-mismatch` | warning | a converter side that is multimode (`MM`, `multimode`, `OM3`) facing a segment that is single-mode (`SM`, `single-mode`, `OS2`), or the other way round; only where both are recognisable | links, interconnects: `parts` (`converter` sides, `segment`) |
| `part-converters-adjacent` | warning | two converters on a cable with no segment between them | links, interconnects: `parts` |
| `part-speed-limit` | warning | a converter or adapter whose `speed` is below the cable's (or its ports') speed: "limited to 100M by mc-a" | links: `parts` (`speed`), `speed`, `a`/`b` `speed` |
| `redirect-port` | warning | a DENY_REDIRECT row whose `egress` port has no cable, or whose cable's far end has no address there to take the traffic | devices: `communication_matrix` (`action`, `egress`); links; the far interface's addresses |
| `filter-binding-unknown` | info | a filter-group binding that names no port, interface, zone or VLAN of its device: it matches nothing | devices: `policy.filter_groups` (`kind`, `bind`); interfaces, zones, VLANs |
| `filter-group-nothing` | warning | a filter group none of whose bindings names anything of its device: it filters nothing (also listed by the device export) | devices: `policy.filter_groups` |
| `firewall-device-unfiltered` | warning | a firewall or router whose policy is on (`enabled: true`) and that has no filter group of kind `input` (or `control-plane`): traffic to the device itself is not filtered, whatever `default_action` says | devices: `type`, `policy` (`enabled`, `filter_groups`: `kind`) |
| `rule-place-unreachable` | warning | a rule whose `ingress` (or `egress`) no binding of its filter group can hold, because every one names another place: it never matches (`ANY` never triggers it; a group by VLAN, port or everywhere is left out) | devices: `communication_matrix` (`ingress`, `egress`, `dir`, `filter-group`), `policy` (`zones`, `filter_groups`) |
| `host-address-shared` | warning | one address with two host names or more, with the rules that use each; not the `aliases` of a host | `hosts`; devices: `communication_matrix`, `nat_rules` (`s-host`, `d-host` and the address beside them) |
| `vlan1-in-use` | warning | on a switch configured with settings: an access port in VLAN 1, a trunk with native VLAN 1, or the management interface in VLAN 1 | interfaces: `vlans`, `native`, `vlan`; `settings.management.interface` |
| `management-in-band` | info | a device configured with settings that uses VRFs, has users or remote management (SSH, HTTP(S), Telnet) and no `management.vrf` (not an IDS/IPS or a Security gateway with a management interface) | `settings.management`; `users` |
| `firewall-routing` | info | a firewall configured with settings that runs a routing protocol | devices: `protocols` |
| `management-acl-outside` | warning | an input or control-plane row that admits a login (TCP: SSH, Telnet, HTTP(S), NETCONF) from a source outside `management.allowed_networks`, or SNMP (UDP 161) from a source outside `snmp.allowed_networks` | `communication_matrix`, `policy.filter_groups`; `settings.management.allowed_networks`, `settings.snmp.allowed_networks` |
| `management-admitted-nowhere` | warning | on a device configured with settings: SSH (on its `ssh_port`), Telnet, HTTP, HTTPS or SNMP is stated on, while an input or control-plane group that applies everywhere (no `bind`, or one at `ANY`) with `default_action: deny` has no accepting row that admits its port, so nobody can reach it. A group bound to some interfaces is not reported: it shuts the service there on purpose. A row that can't be evaluated counts as admitting; a policy with `enabled: false` is not read | `policy.filter_groups`, `communication_matrix`; `settings.management`, `settings.snmp.enabled` |
| `stp-on-aggregate-member` | warning | on a switch configured with settings: a member of an aggregate whose own settings or port profile state a spanning-tree port setting (`l2.portfast`, `l2.bpdu_guard`, `l2.root_guard`, `l2.loop_guard`, `l2.stp_cost`, `l2.stp_port_priority`). The aggregate is the spanning-tree port, so the member's value has no effect; a default the device writes for every port is not reported | `logical_interfaces[].members`; `interfaces[].settings.l2`, `port_profiles` |
| `secure-off-not-stated` | info | on a device configured with settings: features whose hardened state is off (Telnet, HTTP, auxiliary port, CDP, proxy ARP, directed broadcasts, source routing, ICMP redirects and mask replies, accepting gratuitous ARP, trunk negotiation) that nobody states; the device's own default decides. One finding per device | `settings.management`, `settings.discovery`, `settings.security`, `settings.l2` |
| `feature-incomplete` | warning | a feature that is on without what it needs: NTP, syslog or AAA without a server, SNMPv3 without a user, SNMPv2c without a community, DHCP snooping or ARP inspection without a VLAN, ARP inspection without DHCP snooping, port access control without a RADIUS server | the same feature's settings; `settings.aaa.servers` |
| `server-setting-mismatch` | warning | a server that a device's settings name is a device of the model that runs no such service, an AAA server that speaks the other protocol, a syslog collector that listens on another transport or port than the entry sends to (a plain host: UDP 514), or an NTP server without the NTS the row asks for | settings: `aaa.servers`, `logging.syslog_servers`, `logging.ntp_servers`; the named device's `services` |
| `relation-not-in-settings` | warning | a syslog, NTP, AAA, SNMP trap, DNS, DHCP relay or CAPWAP relation to a server that its client's settings don't name, though they name others; not when the server lists the client, or the settings say nothing | relations; `settings`: `logging`, `aaa.servers`, `snmp.trap_receivers`; `dns_servers`, `dhcp_relay`; `services`: `ntp`, `wireless` |
| `setting-no-effect` | info | a setting the device or port itself writes for a feature that is written off (values from a profile are left out) | `settings` |
| `fips-algorithms` | warning | `crypto.fips_mode` on with an SSH cipher or key exchange that is not FIPS-approved (`chacha20-poly1305`, `curve25519-sha256`) | `settings.crypto` |
| `clock-reference-unstated` | warning | a PTP clock of class 6 or an NTP server of stratum 1 that states no reference, or says that it runs free: what happens when its reference is lost can't be told | `services.ptp` (`clock_class`, `reference`), `services.ntp` (`stratum`, `reference`) |
| `clock-reference-port` | warning | a reference whose `via` port is no input for it: another `signal_role`, a port that only sends, or a port connected to nothing | `services.ptp`, `services.ntp` (`reference`); interfaces: `signal_role`; interconnects: `endpoints` |
| `grandmasters-one-antenna` | warning | two or more grandmasters of a PTP domain that all lose their reference when one antenna fails | `services.ptp` (`domain`, `reference`); the way of each reference to its antenna |
| `antenna-split-unamplified` | warning | an interconnect that splits an antenna's signal with no amplifier (an `adapter`, or the split itself, whose text or label names one: `amplifier`, `LNA`, `preamp`) on the way to a receiver. No signal level is computed | interconnects: `parts` |
| `antenna-unpowered` | warning | an antenna with `lna: true`, no `powered_by: rf`, and no power line that leads to a supply | sensors: `antenna`; interconnects of class `power` |
| `poe-no-supply` | warning | a port with `poe_powered: true` whose cable leads to nothing that supplies it: no cable, fibre or wireless, a host at the other end, a supplying port that is shut down | interfaces: `poe_powered`, `admin_state`; links: `medium`, `parts`; `port_pairs` |
| `gnss-mode-mismatch` | warning | a receiver in mode `position` that is a clock's reference, or one in mode `timing` that gives a position | `services.gnss` (`mode`); the clocks and position consumers behind it |
| `gnss-key-missing` | warning | a receiver with a `secure` block that names no `key` | `services.gnss` (`secure`) |
| `gnss-key-expired` | warning | a `key_expires` before the model's date `as_of`. Without `as_of` nothing is said: the machine's clock is never read | `services.gnss` (`secure`); `as_of` |
| `gnss-rollover-passed` | warning | a receiver's week `rollover` on or before the model's date `as_of` (without it: nothing is said) | `services.gnss` (`rollover`); `as_of` |
| `position-source-missing` | warning | a device that receives navigation data (a connected port with `signal_role: nav`, or an NMEA relation) and has no source with a position | interfaces: `signal_role`; relations of `nmea`; the way to the receiver and its antenna |
| `ntp-key-weak` | warning | an NTP key with the algorithm `md5` (RFC 8573); it is still read and exported, but not offered for a new key. `sha-1` is not reported: many devices offer nothing stronger | `settings.logging.ntp_keys` |
| `ntp-auth-incomplete` | warning | on a device with NTP keys and no `ntp_key`: an NTP server with neither `key` nor `nts` | `settings.logging` (`ntp_servers`, `ntp_keys`, `ntp_key`); `services.ntp`: `upstreams` |
| `ntp-nts-with-key` | warning | an NTP server with both `nts: true` and `key` | `settings.logging.ntp_servers` |
| `syslog-tls-incomplete` | warning | a syslog server with `transport: tls` and no `ca`; or one with `ca` or `peer_name` and another transport | `settings.logging.syslog_servers` |
| `ssh-password-no-lockout` | warning | `management.ssh_password_login: true` with SSH on, and `users.lockout_attempts` not stated or 0; not when only AAA servers check logins | `settings.management`, `settings.users`, `settings.aaa` |
| `snmpv3-write-unencrypted` | warning | an SNMPv3 user with `access: read-write` and no `priv` | `settings.snmp.v3_users` |
| `user-secret-plain` | info | a user's `secret` or `management.enable_secret` whose stated form is `plain`: the generated configuration holds the password in clear text. A form that is not stated is not reported | `users`; `settings.management` |
| `ssh-key-private` | warning | an SSH key user whose key is a reference named like a private key (its last name or field has the word `private` or `priv`). A private key written as text is a format error | `users`: `ssh_keys`, `secret` |
| `fhrp-auth-partial` | warning | an HSRP or GLBP group without authentication on a device that authenticates another VRRP, HSRP or GLBP group | interfaces: `protocols` |
| `vpn-weak-crypto` | warning | a VPN whose IPsec parameters use IKEv1, 3DES, SHA-1, or DH or PFS group 2 or 5 (`esp_encryption` and `esp_integrity` too) | `services.vpn` |
| `vpn-pfs-off` | warning | an IPsec peer with `pfs: off`. PFS that is not stated is not reported (the export lists it) | `services.vpn` |
| `vpn-peer-mismatch` | warning | two ends of an IPsec or WireGuard tunnel whose written settings can't agree ([VPN parameters](#vpn-parameters)). What only one end writes, keys and certificates are not compared | tunnel relations; `services.vpn` |
| `vpn-cert-any-peer` | warning | an IPsec peer with `auth: certificate`, a `ca` and no `remote_id`: every certificate of that CA is accepted as this peer. Not for remote access, whose clients are meant to be any | `services.vpn` |
| `vpn-cert-no-revocation` | warning | an IPsec peer with `auth: certificate` and a `ca` whose `revocation` is `off` or not stated | `services.vpn` |
| `vpn-psk-identity-open` | warning | an IPsec peer with IKEv1, `auth: psk` and a `local_id` or `remote_id` that is no address: this needs aggressive mode, which shows the identity and lets a listener guess the key offline | `services.vpn` |
| `ipsec-row-wide` | warning | a permit row with `ingress: ipsec:<peer>`, for a peer with a tunnel interface, whose `s-ip` is `ANY` or outside the peer's `remote_subnets` (when they are written) | `communication_matrix`; `services.vpn` |
| `ipsec-row-clear-text` | info | a permit row whose source is within the `remote_subnets` of a peer without a tunnel interface, and whose `ingress` holds the interface with the peer's `local` address: clear text matches it as well. `ipsec:<peer>` as ingress does not have this. Some platforms drop such clear text by themselves | `communication_matrix`; `services.vpn` |
| `nat-exempt-wide` | warning | a `NO_NAT` row for every destination, or for public addresses that no VPN peer names, before an `SNAT` row for the same traffic | `nat_rules`; `services.vpn` |
| `nat-exempt-unfiltered` | warning | a `NO_NAT` row into the `remote_subnets` of a peer without a tunnel interface, when the first filter row that lets it pass permits every destination: no row names those networks | `nat_rules`, `communication_matrix`; `services.vpn` |
| `mlag-peer-link` | warning | an `mlag` (or `vpc`) relation between two devices that no cable joins | relations; links |
| `anycast-gateway-alone` | warning | an interface with `anycast: true` whose address no other device has in that VRF | interfaces: `anycast`, `ip` |
| `anycast-mac-differs` | warning | anycast gateways of one address whose devices state different `l3.anycast_mac`, or only some state one | interfaces: `anycast`; `settings.l3` |
| `evpn-session-no-auth` | warning | an `evpn` relation whose BGP session has no `auth`, on a device that authenticates another BGP session | relations: `auth` |
| `vni-shared` | warning | one VNI for two networks of different VLANs, or for two VRFs of different names on different devices. A network and a VRF with one VNI is a format error | `networks`: `vni`; `vrfs` |
| `vrf-targets-shared` | info | a VRF whose `import` holds a target that a VRF of another name exports, written or derived from its `vni`. It is a legal way to join them. Within one device they are joined here too, and the message says when only one of them has the other's routes; between devices no VPN routes are carried (see [VRFs](#vrfs-vrfs)) | `vrfs` |
| `unmanaged-vlan-mix` | warning | an unmanaged switch (or several cabled together) whose neighbours' ports carry more than one VLAN: it does not separate them | `unmanaged` |
| `unmanaged-behind-port-auth` | warning | an unmanaged switch behind a port with `l2.port_auth` other than `off`: one host's sign-in can open the port for all | `settings` of the port |
| `unmanaged-behind-port-security` | info | two or more devices on an unmanaged switch behind a port with `l2.port_security_max_macs: 1` | `settings` of the port |
| `routing-auth-mismatch` | warning | the two ends of an OSPF, IS-IS or BGP relation with another authentication mode, key reference, key ID or GTSM; VRRP, HSRP or GLBP members that authenticate differently | relations: `attrs` (`auth`, `auth-key`, `auth-key-id`, `ttl-security`); interfaces: `vrrp` |
| `link-duplex-mismatch` | error | duplex that differs between the ends | links: `a`/`b` `duplex` |
| `lag-member-speed` | warning | member links of one aggregate with different speeds | virtual interfaces: `members`; links: `speed`, `a`/`b` `speed` |
| `lag-peer-devices` | error | an aggregate whose member links end on several devices, which no `mlag` (or `vpc`) relation pairs | virtual interfaces: `members`; links; `mlag` relations |
| `lag-min-links` | warning | an aggregate with fewer cabled member ports than `min_links` | virtual interfaces: `members`, `min_links`; links |
| `lag-lacp-passive` | error | an aggregate whose members all have a passive LACP partner and are passive themselves (`lacp_mode: passive` on both devices): it never forms, and the failure analysis treats it as down | virtual interfaces: `members`; links; devices: simulation `lacp_mode` |
| `lag-one-end` | error | an aggregate with a member whose cable ends on a port that is in no aggregate, or in one with `lacp: static`: LACP finds no partner there. An aggregate without another member never forms, and the failure analysis treats it as down. Not reported: an aggregate that is `lacp: static` itself, and a cable to a cloud | virtual interfaces: `members`, `lacp`; links |
| `adjacency-refused` | warning | an OSPF, IS-IS, EIGRP, RIP or BGP adjacency that can't form, for a reason no other check reports: different OSPF MTUs (an MTU that is not written at one end only counts as the default, 1500) or masks, a passive interface, IS-IS areas or levels, EIGRP or BGP AS numbers, or two addressed ends without a common network. Two routers of a relation with more than two devices need no common network | relations: `endpoints`, `attrs`; devices: `protocols`; interfaces: `ip`, `mtu` |
| `segment-prefix-mismatch` | warning | addresses on one segment, behind any number of switches, that lie in each other's subnet but have different prefix lengths (/32 and /128 aside) | interfaces: `ip`, `vlans`; links |
| `link-subnet-mismatch` | error | addresses at the two ends of a cable in different subnets (per IP version, where both ends have one with a prefix length) | interfaces: `ip`; links |
| `address-reserved` | error | an IPv4 network or broadcast address used as an interface address (not for /31 and /32) | interfaces: `ip`; networks: `cidr` (for an address without a prefix length) |
| `vip-outside-subnet` | error | a group's virtual address outside its interface's subnet | interfaces: `protocols` (`virtual_ip`, `virtual_ipv6` of VRRP, HSRP, GLBP, CARP), `ip` |
| `fhrp-group-mismatch` | warning | members of one virtual address in different groups | interfaces: `protocols` (`group`, `virtual_ip`) |
| `duplicate-router-id` | error | the same router ID on two devices of one protocol domain (devices that relations of the protocol join) | devices: `router_id`, `protocols` (a protocol's own `router_id`); relations of each protocol |
| `protocol-not-enabled` | warning | a Layer 3+ device that is an endpoint of a protocol's relation but does not enable the protocol | relations; devices: `protocols` |
| `protocol-unused` | info | a protocol enabled on a device but used by none of its relations (a redundancy protocol: by no interface group) | devices: `protocols`; relations |
| `duplicate-mac` | warning | the same MAC address on two interfaces (compared without separators and case) | interfaces: `mac` |
| `vswitch-uplink-vlan` | error | a port group's VLAN that the switch port at an uplink of its virtual switch doesn't carry (the VLAN can't leave the host) | `services.hypervisor`: `vswitches` (`uplinks`, `port_groups`); links; interfaces: `vlans`, `native` (at the uplinks' far ends) |
| `vnic-network-vlan` | warning | a VM's (or host interface's) address in a network of another VLAN than its port group's (a passthrough vnic: than its port's) | logical interfaces (`vnic`): `port_group`, `passthrough`, `ip`; port groups; networks: `cidr`, `vlan`; links |
| `container-parent-vlan` | warning | a macvlan or ipvlan network whose subnet is the network of another VLAN than its parent interface's | `services.container_engine`: `networks` (`parent`, `subnet`); interfaces; networks: `cidr`, `vlan`; links |
| `ha-restart-portgroup` | warning | a VM of an HA cluster that can't restart on another member: a port group of its vnics is missing there, or it has a passthrough port | `services.hypervisor`: `cluster`, `port_groups`; VMs: `host`; vnics: `port_group`, `passthrough` |
| `hypervisor-overcommit` | info | a hypervisor whose VMs have more vCPUs or memory than its `cpu` or `ram` | `services.hypervisor`: `cpu`, `ram`; VMs: `host`, `vcpu`, `ram` |
| `ospf-area-mismatch` | error | an OSPF adjacency whose ends are in different areas | OSPF relations: `area.<device>` |
| `ospf-network-type-mismatch` | warning | different OSPF network types at the two ends | OSPF relations: `network-type.<device>` |
| `ospf-timer-mismatch` | error | different hello or dead intervals at the two ends | OSPF relations: `hello.<device>`, `dead.<device>` |
| `bgp-peer-as` | error | a peer AS that is not the other device's AS | BGP relations: `peer-as.<device>`; devices: `protocols.bgp.asn` |
| `bgp-cluster-id` | error | a `cluster-id` on an eBGP session, written for both ends, not a dotted quad or number, or two different ones on one reflector | BGP relations: `cluster-id.<device>`; devices: `protocols.bgp.asn` |
| `bgp-rr-client` | error | an `rr-client` on an eBGP session, written for both ends, or not `true` / `false` | BGP relations: `rr-client.<device>`; devices: `protocols.bgp.asn` |
| `bgp-session-type` | error | iBGP between devices in different AS numbers, or eBGP within one | `ibgp`/`ebgp` relations (or `bgp` with `type`); devices: `protocols.bgp.asn` |
| `tunnel-endpoint-mismatch` | error | a tunnel whose destination is not what its peer is sourced from, nor the address of a NAT row on the peer's way that carries the tunnel's outer header | tunnel relations between two tunnel interfaces; tunnel interfaces: `source`, `destination`; interfaces: `ip`; NAT rules |
| `tunnel-underlay` | warning | a tunnel whose `over` does not connect its endpoints (links join their two devices, networks their members, relations their devices) | tunnel relations: endpoints, `over` |
| `vrf-name-case` | warning | VRF names that differ only in case (the spelling used most is taken as meant; the others are reported) | interfaces: `vrf`; routes: `vrf` |
| `relation-vrf-mismatch` | warning | a relation between interfaces in different VRFs (only where both name a VRF: a VRF interface facing one without, as a provider edge facing a customer, is normal) | relation endpoints; interfaces: `vrf` |
| `snooping-not-configured` | warning | a switch that carries VLANs on its ports without an IGMP / MLD snooping choice for each (one finding per switch, listing them); until chosen the simulation floods their multicast | devices (switches): `igmp_mld_snooping`; their ports' and aggregates' `vlans` |
| `unmanaged-loop` | warning | cables that close a loop of unmanaged switches only (or lead from one back to itself): no spanning tree blocks it | devices (switches): `unmanaged`; links |
| `device-no-type` | info | a device without a `type`: it routes nothing and offers no services | devices: `type` |
| `cable-no-port` | info | a cable's end that names only the device, at a device that has ports (not a cloud or an external network): a router or a host can't send over it, a switch bridges it without a port to set VLANs on. Not at a device without a type | links: `a`, `b`; devices: `type` |
| `address-no-prefix` | info | an interface's address without a prefix length (`10.0.0.1`): it is alone on its subnet. Not a loopback's, nor a container's on its container network | interfaces, logical interfaces: `ip` |
| `dhcp-no-server` | warning | a DHCP client that no DHCP server of the model reaches: none with a scope of its subnet in its broadcast domain, and no DHCP relay there to one. Nothing is reported in a model without a DHCP server, or for an interface cabled to a cloud | interfaces: `ipv4`, `dhcp_relay`; `services.dhcp`: `scopes`; links and VLANs |
| `dhcp-relay-no-server` | warning | a `dhcp_relay` address that is no DHCP server of the model, or only one in a separate part of it | interfaces: `dhcp_relay`; `services.dhcp` |
| `pppoe-no-server` | warning | a PPPoE client that no PPPoE server of the model reaches: none has an access interface in its broadcast domain, for the service it asks for. Nothing is reported when the model has no PPPoE server, or when the client's cable goes to a Cloud | interfaces: `ipv4`, `pppoe`; `services.pppoe`; the links |
| `changing-address` | warning | a NAT rule, a tunnel destination, a VPN peer or a DNS record that names an address of a PPPoE pool, when the server gives another address for each session | `services.pppoe`; `nat_rules`; tunnel `destination`; `services.vpn`; `services.dns` |
| `multicast-no-querier` | warning | an interface that joins a group in a subnet where no multicast router (PIM, its querier not off) has an interface, and no switch on its Layer 2 way is a snooping querier | interfaces: `multicast.join`, `ip`; devices: `protocols.pim`, simulation `igmp_querier`, `snooping_querier`; links |
| `multicast-no-rp` | warning | routers in PIM sparse mode and any-source groups joined or streamed, but no rendezvous point (no `rp`, no `candidate_rp: yes`, no relation `rp`) | devices: `protocols.pim`; relations: `rp`; interfaces: `multicast` |
| `multicast-rp-conflict` | warning | routers of one PIM domain whose RP for a joined or streamed any-source group differs (each uses its own static `rp`, else its PIM relations' `rp`, else the domain's candidate RP) | devices: `protocols.pim`; relations: `rp`; interfaces: `multicast` |
| `multicast-rpf-not-pim` | warning | a PIM router whose unicast route towards a stream's source (or the RP) leaves through an interface to a device it has no PIM relation with there: joins cannot go that way and the traffic fails the RPF check | devices: `protocols.pim`, `routes`; interfaces: `multicast.streams`, `ip`; PIM relations |

**Encapsulation sizes**, one definition for `tunnel-mtu`, the MTU
suggestions, the path MTU and the simulation's packets: around an inner
packet of *n* bytes, the outer IP header of the tunnel's family (20 for
IPv4, 40 for IPv6: the family of the tunnel's written ends, IPv4 assumed and
said when none is written), a UDP tunnel's UDP header and the format below.
A tunnel stack (GRE over IPsec) nests them, innermost first; a tunnel
protocol not in the table is not checked (the simulation and the path MTU
take it as GRE, the path MTU calling its limit an estimate).

| Protocol | Around *n* (IPv4 outer) | Format assumed |
|---|---|---|
| `gre`, `dmvpn` | 20 + 4 + *n* | GRE without key, checksum or sequence number |
| `ipip` | 20 + *n* | the outer IP header only (protocol 4; 41 for an IPv6 inner packet) |
| `ipsec` | 20 + 24 + ⌈(*n* + 2) / 16⌉ × 16 + 12 | ESP tunnel mode, AES-CBC (16-byte IV and blocks), HMAC-SHA1-96 (12-byte ICV) |
| `ipsec` through a NAT | 20 + 8 + 24 + ⌈(*n* + 2) / 16⌉ × 16 + 12 | the same, in UDP 4500 ([NAT traversal](#nat-traversal)) |
| `wireguard` | 20 + 8 + 16 + *n* + 16 | transport data message; its padding (never beyond the interface MTU) not counted |
| `openvpn` | 20 + 8 + 24 + *n* | UDP, tun mode, P_DATA_V2 with an AEAD cipher |
| `l2tp` | 20 + 8 + 12 + *n* | L2TPv3 over UDP, no cookie, L2-specific sublayer; the inner as an IP packet |
| `gtp` | 20 + 8 + 8 + *n* | GTP-U without extension headers |
| `vxlan` | 20 + 8 + 8 + 14 + *n* | the inner Ethernet frame, untagged, without FCS |
| `geneve` | 20 + 8 + 8 + 14 + *n* | without options; the inner Ethernet frame |

For 1500 bytes of underlay that leaves 1476 for GRE, 1438 for ESP (1422
through a NAT), 1414 for GRE over ESP, 1440 for WireGuard and 1450 for VXLAN.

#### `checks`: switching checks off

A model can switch a check off or give it another severity, in the
top-level `checks` mapping (check id → `off`, `error`, `warning` or `info`):

```yaml
checks:
  relation-vrf-mismatch: off        # route leaking between VRFs is intended here
  duplicate-mac: info
```

A check that isn't listed keeps its default. In the editor, **Model
settings → Consistency checks** lists every check with its default and
writes this section (choosing the default removes the entry); the Problems
tab names the checks the model changes.

| Limit | Value |
|---|---|
| File size | 2 MiB |
| Lines | 100 000 |
| Nesting depth | 32 |
| YAML nodes | 250 000 |
| Scalar length | 10 000 characters |
| Groups / devices / links / networks / relations | 500 / 1 000 / 5 000 / 2 000 / 5 000 |
| Interfaces per device / total (physical and logical together) | 512 / 20 000 |
| Endpoints per relation | 64 |
| Group nesting | 8 levels |
| Attributes per entity | 100 |
