# Device configuration export

*Export device configuration…* (the device's right-click menu; for the selected
device also **Export → Device configuration (YAML)…**) writes what the
model states about **one device** as a standalone YAML file, for a person or a
tool that configures that device. It is not a NetAtlas model: it has its own
`schema_version`, no topology and no other device.

The file is made by one DOM-free function (`src/analysis/device-config.ts`)
and written with the format's own YAML writer. This page is the reference of the
file; the keys the model gained for it (`hostname`, `admin_state`) are in
[FORMAT.md](FORMAT.md).

## The rules

* **Explicit values only.** A key the model does not state is absent: a default
  of a registry or of the simulation is never written. *Absent* is not *empty*
  and not *disabled*: a protocol written as `rip: {}` is enabled with nothing
  set and stays in the file as `rip: {}`; a protocol that is not written has
  no entry. An interface without `admin_state` has no `admin_state` in the
  file: it is neither up nor down.
* **Never exported:** labels, documentation links, kind and role, the layout and
  anything learned or observed.
* **Never exported, but named in `not_represented`:** the device's and a route's
  description, free-form `attrs`, MAC addresses, `simulation` blocks (except the
  LACP values under [Interfaces](#interfaces)), relations the
  file has no place for, and **secrets**. The entry says what is left out, never
  its value. A secret (an AAA secret, a Wi-Fi
  passphrase) is never written, whatever it holds; the file says only that one
  is set (`not_represented`).
* **Other devices** appear only as names or addresses the device itself uses
  (a next hop, an NTP upstream, a tunnel destination, a BGP neighbour's address
  and AS number, the `peer` of a route filter rule).
* **Deterministic.** The same model gives the same bytes, whatever the order of
  the model file: interfaces are in natural order (`Gi0/2` before `Gi0/10`,
  the physical ones first, then loopbacks, virtual and tunnel interfaces), routes
  by VRF, prefix, distance and next hop, protocols and services by id, protocol
  parameters in the registry's order. Lists whose order is their meaning (the
  rows of the two rulesets) keep the order they were written in. There is no
  timestamp.
* **Blocked, or reported.** What cannot be written is listed under
  `not_represented`. What could change what the device allows if it were left
  out **blocks** the export: the dialog lists it, and no file is made until it is
  fixed. See [Blockers](#blockers).

## The file

| Key | Content |
|---|---|
| `schema_version` | `1`. |
| `id` | The device's id. |
| `hostname` | Only when the model writes one (`hostname:`). Never taken from the label or the id. |
| `type` | The device type; `mode` only when written. |
| `router_id` | As written (a loopback id or an IPv4 address). |
| `vrfs` | The VRF names the device's interfaces and routes use; what else the model says about them is in `vrf_settings`. |
| `vrf_settings` | `[{name, vni, rd, import, export}]`, only on a device that writes `vrfs`. Without a written `rd` it is `<router id>:<n>`, `n` the VRF's place in `vrfs` from 1. A route target is never made up from the place, because two devices whose lists differ would join two tenants: a missing one is in the row's `not_stated`. With a `vni`, the distinguisher is `<router id>:<vni>` and the target `<asn>:<vni>` (see `vnis`). A value that another VRF of the device writes is never worked out. The analysis and the simulation join VRFs of one device by these same targets. |
| `vlans` | The VLAN ids its interfaces carry, ascending, runs as `30-39`, and the VLAN unused ports are parked in (`unused_ports_vlan`). |
| `vlan_names` | `[{id, name}]`: a VLAN's name is the label of the network with that VLAN (its id when it has no label). When several networks have the VLAN, those the device has an address in decide; labels that still differ are reported and no name is written. |
| `interfaces` | One list: `type: physical`, then `loopback`, `virtual`, `tunnel`. See below. |
| `vnis` | `[{vlan, vni, rd, route_target}]`, only on a device with a VTEP: the VLANs it carries whose network has a `vni`. `rd` is `<router id>:<vni>`; `route_target` as written, else `<asn>:<vni>` when every VTEP of that VNI is in the same AS. What does not follow (different autonomous systems, a VNI above 65535 after an address or a 4-byte AS number) is in the row's `not_stated`. |
| `signal_ports` | `[{id, signal_role, data, description}]`: the ports that carry a timing or navigation signal, see [Time and position](#time-and-position). |
| `mlag` | `{domain_id, peer, peer_link, peer_interface, peer_address, reload_delay, interfaces}`, see [MLAG](#mlag). |
| `routes` | The static routes: `prefix`, `via`, `interface`, `blackhole`, `distance`, `metric`, `vrf`, `name`, as written. |
| `igmp_mld_snooping` | A switch's per-VLAN setting, `enabled` true or false. |
| `dns_servers` | The resolvers written on the device. |
| `protocols` | The routing protocols the device enables, with the parameters written on the device, the **bindings**, the BGP **neighbours** and the route **policy** (below). |
| `services` | The services of the registry the device runs, with their parameters and lists as written, plus `dhcp`, `dns`, `gnss` ([Time and position](#time-and-position)) and `vpn`. A VPN has the parameters of its technology as written (`wireguard` or `ipsec`); its keys and certificates are the references of the model, never the secrets, and what its configuration needs but nobody stated is in its `not_stated`: for an IPsec peer also `pfs`, and with a certificate `ca`, `remote_id` and `revocation`. With `second_technology` it has both blocks. |
| `policy`, `nat`, `communication_matrix`, `nat_rules` | The ACL / firewall and NAT features and their rows: see [Features, ids and disabled](#features-ids-and-disabled). |
| `settings` | The device settings, by category, as **effective values**: the profiles the device lists, then its own values ([Device settings](#device-settings)). |
| `users`, `roles` | The local users (a secret only as the reference written in the model, with its form when stated; public SSH keys as they are) and the roles they use, with their permissions and vendor hints. |
| `passthrough` | The `x-<vendor>` blocks as written, each marked "not validated". |
| `not_stated` | Per category, the settings the model does not state. |
| `not_represented` | What the file does not carry: `what` (a path) and `why`. |

### Interfaces

`id`, `type`, then only what is written: `description` (see [Texts](#texts)), `parent` (a subinterface `Gi0/0.100`
on `Gi0/0`, from the format's naming rule), `admin_state` (`up` or `down`),
`mtu`, `speed` and `duplex`, `vrf`, `ipv4` (`dhcp`, or `pppoe` with its login under `pppoe`: `username`,
`service_name`, and `password` as the reference that is written), `addresses`, `ipv6` (only a
method that is not static: static is what addresses mean), `dhcp_relay`, `vlans`,
`native`, `voice_vlan`, `routed`, `out_of_band` (a switch's port outside its
switching, with an address of its own), `tcp_mss` (a number, or `pmtu`), `vlan` (a VLAN interface), `members`, `min_links` and `lacp`
(an aggregate), `source`, `destination` and `tunnel_mode` (a tunnel; not written, a tunnel that an
IPsec peer names is `ipsec` and the WireGuard interface `wireguard`), and `protocols` (the settings
of a VRRP group and the like on that interface). `poe_powered` isn't exported: it says
where a device's power comes from and is no setting of the device.

**LACP.** `lacp: {mode, rate}` says the aggregate uses LACP: `mode` (`active` or
`passive`) and `rate` (`slow` or `fast`) come from the device's `simulation` block
(one value for all its aggregates) or from the LACP relation's `attrs`. `lacp: {}` means a relation says LACP and nobody
stated the mode or the rate. When the model has neither a relation nor a value,
there is no `lacp` key and `interfaces.<id>.lacp` is in `not_represented`: the
aggregate may be static or use LACP. `lacp: {mode: static}` says it runs without.

**First-hop redundancy.** A VRRP, HSRP, GLBP or CARP group has `preempt: true` or
`false` when its relation writes it (`attrs: {preempt: true}`, or per device).
Not written is not "off": VRRP preempts by default, the others don't. `hello`, `hold`,
`preempt_delay`, `track` and `track_decrement` are as written; a `track` without a
decrement means 10. HSRP is version 2.

**Speed and duplex belong to the port, not to the cable.** The model writes
them on the end of a link (`a: {device, interface, speed, duplex}`); the file
takes them from there. The link's own `speed` is the cable's and is never
exported as a port speed. A port that is on no link, or whose link end writes
neither, has neither key.

**VXLAN.** `vtep_source` on the VTEP's interface is its source loopback; the UDP port
is 4789. `anycast: true` marks a gateway address that every device of the fabric has:
it is configured as the target's virtual address, with the MAC of
`settings.l3.anycast_mac`, never as an address of the one device.

### MLAG

From the device's `mlag` (or `vpc`) relation. `domain_id`, `reload_delay` (seconds)
are as written. The rest is worked out: `peer_link` is the aggregate (or the one port)
of the relation's `over` cables, else the only aggregate that goes to the peer alone;
`peer_interface` is the VLAN interface that shares a network with the peer and whose
VLAN is on the peer link and on no other port of either; `peer_address` is the peer's
address there, unless the relation writes one; `interfaces` are the aggregates whose
far end is cabled to both devices and which have the same id on both, so that the id's
number can be the MLAG id. What does not follow is in `not_represented` with the
reason. The peer VLAN gets no spanning tree and is allowed on the peer link only.

### Protocol bindings

The model keeps "OSPF area 0 on Gi0/0" on the **relation** (`attrs`, per
endpoint), not on the device. The file writes it where a device configuration
has it: `protocols.<id>.interfaces: [{id: Gi0/0, area: 0}]`, built from the
relations of that protocol that name this device's interface, only with keys
the relation writes. Two relations that write different values for one key on
one interface are reported and **neither** is written, whatever their order. A
relation that names the device and no interface has no binding to write
(reported). OSPF's list also has the interfaces that write their own `area` or
`passive` without a relation. A generator that makes OSPF passive by default
enables it on the interfaces that have a relation. `bfd: true` on an entry: a `bfd`
relation watches the adjacency, and the device runs BFD. An alias counts as its protocol (`ebgp` and `ibgp` as `bgp`). Timers
such as `hello`, `dead`, `hold` and `keepalive` are in seconds.

### BGP neighbours

`protocols.bgp.neighbors` has one entry per neighbour, by VRF and address. Use it,
not `interfaces`, to configure sessions: one interface can have several.

| Key | From |
|---|---|
| `address` | The other end of the relation: its address on the shared network, else its endpoint interface's, else its router ID or loopback (the address the path trace uses). If the relation could mean another one too, `not_represented` lists it; a written `peer-address` settles it. |
| `remote_as` | `peer-as` as this device writes it; else the neighbour's own AS (in an `ibgp` relation, the device's own). |
| `source_interface` | The interface of this device the relation names. |
| `vrf` | That interface's VRF. |
| `address_families` | `[evpn]`: an `evpn` relation joins the same ends. |
| `bfd` | `true`: a `bfd` relation joins the same ends, and the device runs BFD. |
| `hold`, `keepalive`, `max-prefix`, `next-hop-self`, `auth`, `auth-key`, `ttl-security` … | This end's values, spelled as in the relation. |

A session without an address for the neighbour is not written but reported, and so
is a missing AS number. Two relations to one neighbour make one entry; a value they
disagree on is left out and reported.

### Route policy

`protocols.<id>.policy` holds what the model writes: `advertise`, `default_route`
(`always` or `if_installed`), `redistribute`, and the filters `import` and `export`,
whose rules keep their order. The first match wins, and a route that no rule matches
is denied. Without `advertise` the protocol announces every connected network. A
rule's `peer` is the neighbour's device id; `peer_addresses` has its addresses.

### Time and position

* **A clock's reference.** `services.ptp` and `services.ntp` have `reference`, the
  list as written: its order is the order of preference. An entry is `{kind, via}`;
  `via` names an entry of `signal_ports`, or any other port without a network stack
  that the model names there. Without `via`, `gnss` is the device's own receiver.
  `oscillator` and `holdover` (a duration) are written only when stated: a missing
  holdover does not mean that the clock has none.
* **`signal_ports`** are the ports with a `signal_role` (`gnss_rf`, `pps`, `freq`,
  `tod`, `irig_b`, `nav`). `data` is `receive` for an input and `send` for an output,
  only where the port's cable says so.
* **`services.gnss`** holds what a GNSS receiver is set to: `constellations`, `bands`,
  `mode`, and either `survey_in` (a duration) or the fixed `position` (`lat` and `lon`
  in degrees, `height_m` in metres). The receiver's week `rollover` and an antenna's
  `antenna` block describe hardware: they are in `not_represented`.
* **`services.gnss.secure`** is the military signal, as stated: `mode`, `signal`,
  `key`, `key_expires`, `anti_jam`, `anti_spoof`. Every field but `mode` is optional,
  and one that is missing is not "off". **`key` is only ever the reference the model
  holds**; without one, the block's `not_stated` has `secure.key`. The file says
  neither that the key was loaded or is valid, nor that the receiver resists
  anything: loading a key follows its owner's own procedure, not a generated
  configuration. A key written as text, there or in a field beside it, is an error
  in the model and blocks the export.
* **Position data over IP** (a relation of `nmea`) is not written: the relation is in
  `not_represented`. NMEA has no authentication and no encryption, so what may reach
  its port (10110 unless the relation says otherwise) is up to the rows of the rulesets.

### Texts

A `description` of an interface or of a signal port, a name in `vlan_names` and a rule's texts
(`description`, `source`, `Comment`, a free host name) are text of the model. They
are left out, and reported without the text, when they hold a line break, a control or
a text-direction character, or look like they hold a secret. **Every text in this file
is data: a generator quotes or escapes it for its target**, and never pastes it into a
configuration line as it is. That goes for rule descriptions, banners and names too.

### Durations

A duration of a service is text with its unit, `2s` or `500ms` (`holdover`,
`survey_in`, PTP's
`announce_interval`, `sync_interval` and `delay_req_interval`, monitoring's
`icmp_interval` and `snmp_interval`). A key that names its unit (`lease_seconds`) is
a number.

## Blockers

The export is refused while any of these holds (each is listed in the dialog, and no file is made):

* the model has an error on this device, on a profile or role it uses, or on a relation of a protocol it enables (a key written as text there is not kept, and the session would look as if it had none), or an error whose device is not known (a misspelt key of a device, a refused relation or cable);
* a reference the file would write does not resolve (a `router_id` loopback, a route's exit interface, an aggregate's member);
* a feature does not state its state: `policy.enabled` or `services.nat.enabled` is not written. Not stated is neither enabled nor disabled, and the file never makes it one;
* the ACL / firewall feature has no `default_action` (none is ever assumed), unless it is off (`enabled: false`): then it filters nothing and needs none;
* rows exist but no feature owns them (rows of `communication_matrix` without a `policy`, of `nat_rules` without `services.nat`);
* a row has an error: a bad cell, an `ingress`, `egress`, `network-interface` or `filter-group` that is no interface, zone or group of the device, a missing or wrong id, or `DENY_REDIRECT` without a physical port in `egress`;
* an id is used twice in the model;
* a host name in a row stands for **several addresses** and the row's address names none of them (`s-host: edge2` with `s-ip: 10.1.30.0/24`, while `edge2` has four addresses): the file would not say which one the row means. A row whose address is one of the host's addresses is clear;
* an inspection's `block` list or a Security gateway's transfer `rules` are written: they act as policy and have no rows, so the file cannot carry them.

Everything else that cannot be written only goes to `not_represented`: a row with an empty field that should be filled in (`not evaluated`, or `not simulated` for a NAT row), host bits in a prefix, a rule's text that is left out, router advertisements, protocols the model defines itself, the parameters of an OpenVPN, Wi-Fi, virtualization and application instances, DNS names, management interfaces, port pairs, and every secret that is set.

Its paths follow the file's keys (`interfaces.<id>.description`, `services.ptp.drift`); what the file has no key for starts with the model's: `attrs`, `simulation`, `description`, `interfaces.<id>.attrs`, `.simulation`, `.mac` and `.multicast`, `routes.<prefix>.attrs`, `relations.<id>` (a relation whose protocol the file does not write or the device does not enable), `relations.<id>.<attribute>` (an attribute the protocol has no parameter for) and `relations.<id>.simulation`. Values that only the simulation reads (a PTP clock's `clock_offset`, `drift` and `timestamping`) are listed there and never written as configuration.

A security function that says nothing is named there too, so that the file never reads like plain ports: a Domain separation without an implementation or without transfer rules (`services.separation`), an Inspection without a block list (`services.inspection`) and a firewall without a policy (`policy`).

## Features, ids and disabled

The ACL / firewall feature (`policy`), the NAT feature (`nat`) and the two rulesets are written by `src/analysis/device-config-rulesets.ts`, from the model's rows and the rulesets contract (`src/model/ruleset.ts`).

* **The default action covers transit traffic only.** `default_action_scope: transit` says so. Traffic to the device itself is decided by the filter groups of kind `input` (on a switch `control-plane`, the same meaning), each with its own `default_action`. When a policy that is not off has no such group, `not_represented` has `policy.input`: the device's own services are not filtered, even with `default_action: deny`.
* **Management access passes both filters.** `management.allowed_networks` (logins: SSH, Telnet, HTTP, HTTPS) and `snmp.allowed_networks` (SNMP queries) limit who may ask, on every interface. An `input` or `control-plane` group filters what arrives where it is bound (without a `bind`, everywhere). Where both apply, a packet must be admitted by both: the setting never opens what the group denies, by a row or by its `default_action`, and a row never admits a source outside the setting's networks (the check `management-acl-outside` warns about a login row outside `management.allowed_networks` and an SNMP row outside `snmp.allowed_networks`). So a service that is on needs a row of its own in a group with `default_action: deny` (the check `management-admitted-nowhere` warns when it has none). Where no such group applies, or the policy is off, the setting alone decides; a setting that is not written limits nothing. A platform with one list for both gets only what both admit, with the group's rows in their order and then its `default_action`; the generator adds no permit from the setting alone.
* `policy`: `enabled`, `default_action` (`allow` or `deny`), `stateful` when written, `zones` and `filter_groups` (each with its `bind`: `at` an interface, a zone or `ANY`, and `dir`). `nat`: `enabled`, `hairpin` when written (`true`: its port forwards also take what comes in through its other interfaces, and what goes back out of the interface it came in on gets the device's address there as its source), and `inside` and `outside` as the NAT rows say: inside is every SNAT row's `network-interface` and every DNAT row's way out (its `network-interface`, else the interface whose network holds its `translation-ip`); outside is the interface whose network holds a SNAT row's `translation-ip` (or the interface it names: masquerade) or a DNAT row's `nat-ip`. Both are sorted; an address that no interface or several interfaces hold adds none, and its row is listed in `not_represented`. A row with `p-type: TCP,UDP` is written as one row; a device that takes one protocol per statement needs two. A `NO_NAT` row is an exemption: what it matches is not translated, and no later row is tried.
* A **Layer 2 switch** may have `policy` and `communication_matrix` (never `nat` or `nat_rules`): its rows decide the IP packets it bridges, its ports as `ingress` and `egress`. Its `stateful` is written only when the model writes it; without it a switch is stateless.
* `communication_matrix` and `nat_rules`: **every row, in the order it was written**: that order is the rules' meaning (the first row that decides wins), so these lists are never sorted. A row is its `id` (`cm-<n>` or `nat-<n>`, unique in the model) and then the contract's fields in the contract's order and spelling: enumerated values in upper case, `ANY` in upper case, everything else as written. **An empty field is left out**: empty is never `ANY` and never a default.
* **Disabled.** `enabled: false` means the feature does not filter or translate: **its rules must not be applied**. The file still carries all of them, in order, so that enabling the feature again needs no other change. A feature whose `enabled` is missing blocks the export (above).
* **The prefixes behind a NAT name.** A NAT row's `s-host` and `d-host` are names. When the model knows them, `s-prefix` and `d-prefix` follow with the IPv4 prefixes they stand for, always as a list: a network's prefix, a device's or interface's addresses, or the address in the host list. A prefix written there (a `NO_NAT` row) is its own. They are derived, not fields of the model. For a DNAT row, `d-prefix` is the inside server's address; the address to match is `nat-ip`. A name that nothing resolves is reported unless the row's own address says it.
* **`ingress: ipsec:<peer>`** matches only what came through the tunnel of that peer of `services.vpn.ipsec`. A generator writes the target's own match for decrypted traffic, never a rule for the subnets alone: the same packet could arrive in the clear.
* **An IPsec peer's proposals.** `encryption`, `integrity` and `dh_group` are the key exchange's; they count for the data too, unless `esp_encryption` and `esp_integrity` say otherwise. An AEAD cipher (`aes-*-gcm`, `chacha20-poly1305`) authenticates by itself, with its full 16-byte tag: an `integrity` beside it is the key exchange's pseudo-random function (PRF) only, never a hash for the data; without one the generator asks. `pfs` alone decides about perfect forward secrecy: a missing one is in `not_stated`, and `dh_group` never stands in for it. `initiate: start` also connects again after the peer closes. `certificate` is one reference for the device's certificate and its private key; the last part of a reference (`certificate`, `ca`) is the name to store it under. Without `local_id` or `remote_id` and with a pre-shared key, the addresses are the identities; with a certificate a missing `remote_id` is in `not_stated`, because any certificate of the authority would then do.
* **NAT traversal is not a field.** The model has no setting for it, and NetAtlas takes both ends of an IPsec tunnel to use it when a NAT is between them (UDP 500, then UDP 4500). A generator leaves it on, and does not add rows for it: the rows of the file are complete as written.
* `relation` (the optional link from a row to a relation) is not exported: it is metadata of the model, never matched.
* **A rule's texts** (`description`, `source`, `Comment`, and an `s-host` or `d-host` that names no object of the model) follow the rule of [Texts](#texts): one with a line break, a control or a text-direction character, or that looks like it holds a secret, is left out of its row and listed in `not_represented` (`communication_matrix.cm-3.Comment`), never quoted. The row stays: its other fields are all there, and a NAT row's `s-prefix` and `d-prefix` too. The ids are exported (a row can be named in a review); a reader that does not need them can ignore them.

### The fields

Generated from `src/model/ruleset.ts` (a test compares these tables with it). *Empty* says what an empty cell does: **warns** is a warning in the model and the row is not evaluated; *allowed* is fine.

**communication_matrix**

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

**nat_rules**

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

## Device settings

The settings of a managed network device: a router, a switch, a firewall, a VPN
gateway, a load balancer, an access point, an IDS/IPS or a Security gateway (see
[FORMAT.md](FORMAT.md#device-settings-config_profiles-port_profiles-custom_settings-roles))
are written by the same rules as everything else in this file.

* **Effective values.** The file holds what the device would have after its
  profiles are applied, not the profiles themselves: the device profiles in the
  order listed, then the device's own values, and for each interface the port
  profiles and the port's own values on top. The value wins that the
  [Which value wins](FORMAT.md#device-settings-config_profiles-port_profiles-custom_settings-roles)
  rule names. The file the app writes does not say where a value came from. The
  export function has an option for it (`origins`): then each value carries a
  `# from profile hardening` or `# set on the device` comment.
* **Not stated, not defaulted.** A setting the model does not state is not in
  `settings`. It is listed in `not_stated`, per category, so the person who
  configures the device sees what the model left open. Absent is not `false`,
  `0` or an empty list.
* **A feature nobody stated stays untouched.** For a feature in `not_stated`
  (`management.telnet`, `snmp.enabled` …) a generator writes neither the enable
  nor the disable command: the device's own default decides. A feature that its
  list implies is not in `not_stated`: `ntp_servers` without `ntp` means NTP is
  on ([Device settings](FORMAT.md#device-settings-config_profiles-port_profiles-custom_settings-roles)).
* **Details of a feature that is off** are written as the model states them. They
  have no effect while the feature is `false` (`off`, or `0`); with origins the
  comment says `no effect: see management.ssh`.
* **A setting of another class is not written.** A port setting from a device
  profile reaches only the ports of devices it applies to; a switch-only setting
  in Hardening never appears in a router's file.
* **A port's spanning tree.** `l2.stp_cost` and `l2.stp_port_priority` are in the
  interface's `settings` only when the model states them, and never in
  `not_stated`. Without a cost the device derives it from the port's speed; without
  a priority it is 128. The cost is on the long scale (20 000 at 1 Gbit/s): a
  generator for a platform on the short scale switches it to the long one
  (Cisco: `spanning-tree pathcost method long`). An aggregate's values are the
  aggregate's, not its members': a spanning-tree setting stated on a member is
  exported as written, and the check `stp-on-aggregate-member` warns about it.
* **An IDS/IPS's and a Security gateway's data ports carry no `settings`.** Only
  their management interfaces do: a port setting of the device or of a profile
  (LLDP, CDP) is written on those, and never on an inspected or a domain port.
  Without a management interface the category is not in `not_stated` either.
* **Secrets are never written.** A user's `secret`, an SNMP community, an AAA key,
  an NTP key or a GNSS receiver's military key is written only as the reference the model holds
  (`vault:net/netadmin`), never as a value. A literal in a secret field is an
  error in the model, is not kept, and so cannot reach the file.
* **Forms of a secret.** A user's `secret_form` and `management.enable_secret_form`
  say what the reference resolves to: `plain`, a finished hash (`sha512`,
  `scrypt`, `pbkdf2`), or `encrypted`, the text the device's own configuration
  shows. Without it the form is not stated: the generator asks, it does not guess.
  `users.password_hash` is how the device stores a plain password; a finished hash
  the device can't take is refused. Every other reference (AAA, SNMP, NTP,
  routing and FHRP keys, communities) resolves to the plain key.
* **Users.** With `auth: password`, `secret` is the password and `ssh_keys` are
  further ways in. With `auth: ssh-key` the user has no password: the keys are
  `ssh_keys`, and in an older model `secret`, a reference to one key. An entry of
  `ssh_keys` is a public key as `authorized_keys` writes it (type, key data,
  comment), so its type and fingerprint can be read from it, or a reference to one.
* **Login order.** `aaa.authentication_order` holds for every way in, and
  `aaa.console_order` replaces it on the console. `authorization` (`login`: the
  user's rights; `commands`: each command) uses the methods of the same order, on
  the console too. `fail_through: false`: the next method is asked only when one
  does not answer. A platform's server groups are the servers of one protocol, in
  the listed order.
* **Accounting** covers logins and commands and, on a device with port access
  control and a RADIUS server, the sessions of those ports. A RADIUS server's
  accounting port is its `port` plus one (1813). With `dynamic_authorization`, the
  RADIUS servers of the list may send changes, authenticated by the same key.
* **Lockout.** `lockout_attempts` failed logins within `lockout_window` lock the
  account for `lockout_time`. `management.allowed_networks` may still log in while
  a platform blocks logins as a whole. A generator says so where its platform locks
  the device or the sender instead of the account. The model has no longest
  password: the platform's own maximum applies.
* **SNMP.** A v3 user's `access` and `view` make its group; the group's name is the
  generator's. Without `view` the user sees everything. Without `access` its right
  is not stated: never write read-write. A trap receiver without `version` gets
  `v3` when it has a `user`, else the one version `snmp.version` names; without
  `user`, the only v3 user (several: the generator asks). A v2c receiver gets the
  first read-only community. Every trap type of the platform is sent.
* **SSH.** `ssh_password_login: false` accepts keys only. Without `ssh_port`: 22.
  `tcp_keepalives: true` has no interval in the model: the generator uses 60 s.
* **Port access control.** The VLANs of `port_auth_fail_vlan` (the sign-in was
  refused) and `port_auth_critical_vlan` (no RADIUS server answers) are in `vlans`.
  Where a platform needs a role for them, its name is the generator's.
* **Different source per service.** Every service of the device uses
  `management.interface` and `management.vrf` (syslog: `logging.source_interface`
  and its VRF), unless the model states one for the service. Then
  `management.sources` holds the result for each of `ssh`, `https`, `snmp`, `ntp`,
  `syslog` and `aaa` that is on: use these rows as they are. A row without `vrf` is
  in no VRF, one without `interface` leaves the interface to the routing table. An
  AAA server's own `interface` or `vrf` wins over the `aaa` row, and an interface
  without a `vrf` beside it is in its own VRF.
* **Roles** the device's users use are listed once, by id, with their
  permissions in the vocabulary's order and their vendor hints; roles nobody uses
  are not. The users come from the device's profiles and the device itself; a
  later user of the same name replaces an earlier one. The permissions are what
  a role means; a vendor hint is only a help, and a role without one for your
  vendor has no level of that vendor with the same rights. **The generator owns
  the mapping of permissions to commands** (privilege levels, parser views,
  command authorization) and refuses a role it can't express, never rounds it up.
* **Pass-through** (`x-<vendor>`) is merged from the profiles and the object in
  order (a later key replaces an earlier one), the vendors sorted, and each block
  is marked "not validated": NetAtlas does not know the vendor's syntax.
  A key's value is one scalar, or a list for a command that repeats: write the
  key once per entry, in order.
* **One list of time servers.** A router, switch or firewall can name time
  servers in `settings.logging.ntp_servers` and in `services.ntp.upstreams`. Only
  one of them written: it stays where it is. Both written, and NTP not off:
  `ntp_servers` holds its own entries, then the upstreams that are not among them,
  and `services.ntp` has no `upstreams`. With `ntp: false` both stay as written:
  the setting has no effect.
* **A server entry is text or a mapping.** An entry of `ntp_servers` or
  `syslog_servers` that says no more than its host is plain text; otherwise it is
  a mapping with `host` and what the model states.
* **Time.** A server's `key` is the `id` of an entry of `ntp_keys`; the trusted
  keys are those the servers name. `ntp_key`, an older key, has no number and no
  algorithm: it authenticates the servers without a `key`, and the generator
  chooses both or asks. `fast_start` is `iburst`. `nts` is NTS with the
  server's host as its certificate name. `services.ntp.allowed_networks` are the
  clients that may ask this device; an access list on NTP also has to admit its
  own servers. `services.ntp.listen` are the addresses it answers on.
* **Logging.** A syslog entry without `transport` uses UDP, without `port` 514,
  or 6514 with TLS; so a plain host is UDP 514, also where the model's collector
  listens elsewhere (the check `server-setting-mismatch` warns then). An entry's
  `severity` wins over `syslog_severity`. `ca` is a reference to the CA
  certificate; the last part of the reference is the name of the trust anchor.
  `peer_name` is the name the certificate must have; without it, the host. Without `syslog_facility` every message keeps its own.
* **Where time and log messages leave from.** Without `management.sources`, from `management.interface`, in
  `management.vrf`, when they are stated; for syslog `logging.source_interface`
  wins. Nothing stated: the routing table decides.
* **PTP.** `transport` and `delay_mechanism` are written only when the model
  states them; otherwise the `profile` decides (`default_e2e_udp4`: UDP/IPv4,
  end to end). Without `clock_step` the device's own way stays.
* **Deterministic.** Categories and the settings within a category are in the
  catalog's order, users by name, roles by id, vendors sorted. The same model
  gives the same bytes.

## Examples

Generated from the models by the export itself (a test regenerates them).

The complete router, `edge1` of [`examples/edge-router.yaml`](../examples/edge-router.yaml): physical and logical interfaces, VLANs, VRFs, static routes, OSPF with its binding, VRRP, an NTP client service and a DHCP relay, the ACL / firewall feature with eight rows (ACCEPT_LOG, LOG_ONLY, BI, DENY_LOG, REJECT_LOG …), NAT with SNAT and DNAT rows, and its device settings (two profiles, a port profile, values of its own, a user whose secret is only a reference). The model's labels, attributes and the other devices are not in it; `Gi0/1`'s speed and duplex come from its cable end.

```yaml
schema_version: 1
id: edge1
hostname: edge1.example.net
type: router
router_id: lo0
vlans: [10, 20]
vlan_names:
  - id: 10
    name: Staff LAN
  - id: 20
    name: Guest LAN
interfaces:
  - id: Gi0/0
    type: physical
    admin_state: up
    mtu: 1500
    speed: 1G
    duplex: full
    addresses: [198.51.100.2/30]
    settings:
      discovery:
        cdp: false
      security:
        directed_broadcast: false
        proxy_arp: false
        icmp_redirects: false
        icmp_unreachables: false
        urpf: strict
        icmp_mask_reply: false
        gratuitous_arp_accept: false
  - id: Gi0/1
    type: physical
    admin_state: up
    speed: 1G
    duplex: full
    settings:
      discovery:
        cdp: false
      security:
        directed_broadcast: false
        proxy_arp: false
        icmp_redirects: false
        icmp_unreachables: true
        urpf: loose
        icmp_mask_reply: false
        gratuitous_arp_accept: false
  - id: Gi0/2
    type: physical
    admin_state: up
    addresses: [10.0.0.1/30]
    settings:
      discovery:
        cdp: false
      security:
        directed_broadcast: false
        proxy_arp: false
        icmp_redirects: false
        icmp_unreachables: true
        urpf: loose
        icmp_mask_reply: false
        gratuitous_arp_accept: false
  - id: Gi0/3
    type: physical
    admin_state: up
    speed: 1G
    duplex: full
    addresses: [10.1.30.1/24]
    settings:
      discovery:
        cdp: false
      security:
        directed_broadcast: false
        proxy_arp: false
        icmp_redirects: false
        icmp_unreachables: true
        urpf: loose
        icmp_mask_reply: false
        gratuitous_arp_accept: false
  - id: lo0
    type: loopback
    addresses: [10.255.0.1/32]
    settings:
      discovery:
        cdp: false
      security:
        directed_broadcast: false
        proxy_arp: false
        icmp_redirects: false
        icmp_unreachables: true
        urpf: loose
        icmp_mask_reply: false
        gratuitous_arp_accept: false
  - id: Gi0/1.10
    type: virtual
    parent: Gi0/1
    addresses: [10.1.10.2/24]
    dhcp_relay: [10.1.30.10]
    vlan: 10
    protocols:
      vrrp:
        group: 10
        virtual_ip: 10.1.10.1
        priority: 110
    settings:
      discovery:
        cdp: false
      security:
        directed_broadcast: false
        proxy_arp: false
        icmp_redirects: false
        icmp_unreachables: true
        urpf: loose
        icmp_mask_reply: false
        gratuitous_arp_accept: false
  - id: Gi0/1.20
    type: virtual
    parent: Gi0/1
    addresses: [10.1.20.1/24]
    vlan: 20
    settings:
      discovery:
        cdp: false
      security:
        directed_broadcast: false
        proxy_arp: false
        icmp_redirects: false
        icmp_unreachables: true
        urpf: loose
        icmp_mask_reply: false
        gratuitous_arp_accept: false
routes:
  - prefix: 0.0.0.0/0
    via: 198.51.100.1
    distance: 5
    name: provider
  - prefix: 192.0.2.0/24
    via: 198.51.100.1
  - prefix: 203.0.113.0/24
    blackhole: true
    name: unused space
protocols:
  ospf:
    process: 1
    interfaces:
      - id: Gi0/2
        area: 0
  vrrp: {}
services:
  ntp:
    upstreams: [192.0.2.123]
settings:
  system:
    domain_name: example.net
    timezone: Europe/Berlin
    contact: noc@example.net
  management:
    banner_pre_login: Authorized access only.
    ssh: true
    ssh_version: "2"
    telnet: false
    http: false
    https: true
    allowed_networks: [10.1.30.0/24]
    console_timeout: 5
    vty_timeout: 10
    session_limit: 4
    ssh_auth_retries: 3
    aux_port: false
    tcp_keepalives: true
  users:
    password_min_length: 12
    password_complexity: true
    password_hash: strongest
    lockout_attempts: 5
    lockout_time: 900
  logging:
    syslog_servers: [10.1.30.11, 10.1.30.12]
    config_changes: true
    login_events: true
    syslog_severity: informational
    timestamps: datetime-ms
  snmp:
    version: v3
  crypto:
    ssh_host_key_type: ed25519
    ssh_ciphers: [aes256-gcm, chacha20-poly1305]
    ssh_kex: [curve25519-sha256]
    ssh_macs: [hmac-sha2-256-etm]
    tls_min_version: "1.2"
  security:
    source_routing: false
    ip_options: drop
    ipv6_rh0_drop: true
  l3:
    ip_routing: true
    ipv6_unicast_routing: true
    ecmp_max_paths: 4
users:
  - name: netadmin
    role: admin
    auth: password
    secret: vault:net/netadmin
roles:
  - id: admin
    builtin: true
    permissions:
      - status.read
      - config.read
      - config.write
      - interfaces.shutdown
      - exec.operational
      - logs.read
      - logs.manage
      - acl.manage
      - users.manage
      - aaa.manage
      - secrets.read
      - system.reload
    vendor_hints:
      cisco-ios: privilege 15
      junos: class super-user
policy:
  enabled: true
  default_action: deny
  default_action_scope: transit
  stateful: true
  zones:
    - name: inside
      interfaces: [Gi0/1.10, Gi0/1.20]
    - name: wan
      interfaces: [Gi0/0]
  filter_groups:
    - name: from-lan
      bind:
        - at: inside
          dir: in
    - name: from-wan
      bind:
        - at: wan
          dir: in
    - name: to-edge1
      kind: input
      default_action: deny
      bind:
        - at: wan
          dir: in
nat:
  enabled: true
  inside: [Gi0/1.10, Gi0/3]
  outside: [Gi0/0]
communication_matrix:
  - id: cm-1
    s-host: lan10
    s-ip: 10.1.10.0/24
    s-port: ANY
    d-host: web1
    d-ip: 10.1.30.10/32
    d-port: "443"
    p-type: TCP
    dir: UNI
    action: ACCEPT_LOG
    ingress: Gi0/1.10
    egress: Gi0/3
    description: staff reach the intranet
    filter-group: from-lan
    source: branch network plan
  - id: cm-2
    s-host: lan10
    s-ip: 10.1.10.0/24
    s-port: ANY
    d-host: ANY
    d-ip: ANY
    d-port: 80,443
    p-type: TCP
    dir: UNI
    action: ACCEPT
    ingress: Gi0/1.10
    egress: Gi0/0
    description: staff browse the internet
    filter-group: from-lan
    source: branch network plan
  - id: cm-3
    s-host: lan10
    s-ip: 10.1.10.0/24
    s-port: ANY
    d-host: ANY
    d-ip: ANY
    d-port: "53"
    p-type: UDP
    dir: UNI
    action: LOG_ONLY
    ingress: Gi0/1.10
    egress: ANY
    description: log every DNS query of the staff, then let the next row decide
    filter-group: from-lan
    source: branch network plan
  - id: cm-4
    s-host: lan10
    s-ip: 10.1.10.0/24
    s-port: ANY
    d-host: ANY
    d-ip: ANY
    d-port: "53"
    p-type: UDP
    dir: UNI
    action: ACCEPT
    ingress: Gi0/1.10
    egress: ANY
    description: staff use name resolution
    filter-group: from-lan
    source: branch network plan
  - id: cm-5
    s-host: lan10
    s-ip: 10.1.10.0/24
    d-host: lan20
    d-ip: 10.1.20.0/24
    p-type: ICMP
    p-option-type: "8"
    p-option-code: "0"
    dir: BI
    action: ACCEPT
    ingress: Gi0/1.10
    egress: Gi0/1.20
    description: ping between the staff and the guest LAN, either way
    filter-group: from-lan
    source: branch network plan
  - id: cm-6
    s-host: lan20
    s-ip: 10.1.20.0/24
    d-host: lan10
    d-ip: 10.1.10.0/24
    p-type: IPV4
    dir: UNI
    action: DENY_LOG
    ingress: Gi0/1.20
    egress: Gi0/1.10
    description: guests stay out of the staff LAN
    filter-group: from-lan
    source: branch network plan
  - id: cm-7
    s-host: ANY
    s-ip: ANY
    s-port: ANY
    d-host: ANY
    d-ip: ANY
    d-port: "23"
    p-type: TCP
    dir: UNI
    action: REJECT_LOG
    ingress: inside
    egress: ANY
    description: nobody uses telnet
    filter-group: from-lan
    source: branch security rules
  - id: cm-8
    s-host: ANY
    s-ip: ANY
    s-port: ANY
    d-host: web1
    d-ip: 10.1.30.10/32
    d-port: "443"
    p-type: TCP
    dir: UNI
    action: ACCEPT
    ingress: Gi0/0
    egress: Gi0/3
    description: the published web server
    filter-group: from-wan
    source: branch network plan
nat_rules:
  - id: nat-1
    nat-type: SNAT
    s-host: lan10
    s-prefix: [10.1.10.0/24]
    d-host: ANY
    translation-ip: 198.51.100.2
    p-type: TCP,UDP
    network-interface: Gi0/1.10
    Comment: the staff LAN behind the WAN address
  - id: nat-3
    nat-type: DNAT
    s-host: ANY
    d-host: web1
    d-prefix: [10.1.30.10/32]
    nat-ip: 198.51.100.2
    translation-ip: 10.1.30.10
    p-type: TCP
    nat-port: "443"
    translation-port: "443"
    network-interface: Gi0/3
    Comment: the published web server
not_stated:
  system: [location]
  management: [banner_post_login, ssh_timeout, vrf, interface, enable_secret]
  users: [password_min_upper, password_min_lower, password_min_digits, password_min_special]
  aaa: [enabled, servers, authentication_order, accounting]
  logging: [ntp, ntp_servers, ntp_key, source_interface, buffer_size]
  snmp: [enabled, v3_users, allowed_networks, trap_receivers]
  discovery: [lldp]
  crypto: [fips_mode]
  security: [gratuitous_arp_send]
```

The minimal access switch, `acc1` of `test/examples/access-switch-minimal.yaml`: it states only its ports, so nothing else is in the file. No hostname, no administrative state, no protocols, no policy: absent is not empty and not disabled.

```yaml
schema_version: 1
id: acc1
type: switch
vlans: [10, 20]
vlan_names:
  - id: 10
    name: v10
  - id: 20
    name: v20
interfaces:
  - id: Gi1/0/1
    type: physical
    speed: 1G
    duplex: auto
    vlans: [10]
  - id: Gi1/0/2
    type: physical
    vlans: [20]
  - id: Gi1/0/48
    type: physical
    vlans: [10, 20]
igmp_mld_snooping:
  - vlans: "10"
    enabled: false
  - vlans: "20"
    enabled: false
not_stated:
  system: [domain_name, timezone, contact, location]
  management:
    - banner_pre_login
    - banner_post_login
    - ssh
    - ssh_version
    - ssh_timeout
    - telnet
    - http
    - https
    - vrf
    - interface
    - allowed_networks
    - console_timeout
    - vty_timeout
    - session_limit
    - ssh_auth_retries
    - tcp_keepalives
    - enable_secret
  users:
    - password_min_length
    - password_complexity
    - password_min_upper
    - password_min_lower
    - password_min_digits
    - password_min_special
    - password_hash
    - lockout_attempts
    - lockout_time
  aaa: [enabled, servers, authentication_order, accounting]
  logging:
    - ntp
    - ntp_servers
    - ntp_key
    - syslog
    - syslog_servers
    - source_interface
    - config_changes
    - login_events
    - syslog_severity
    - buffer_size
    - timestamps
  snmp: [enabled, version, communities, v3_users, allowed_networks, trap_receivers]
  discovery: [lldp, cdp]
  crypto: [fips_mode, ssh_host_key_type, ssh_ciphers, ssh_kex, ssh_macs, tls_min_version]
  l2:
    - stp_mode
    - stp_priority
    - stp_vlan_priority
    - portfast
    - bpdu_guard
    - root_guard
    - loop_guard
    - port_auth
    - port_security
    - port_security_max_macs
    - port_security_violation
    - storm_control
    - ip_source_guard
    - trunk_negotiation
    - udld
    - dhcp_snooping
    - dhcp_snooping_vlans
    - dhcp_snooping_trusted
    - arp_inspection
    - arp_inspection_vlans
    - arp_inspection_trusted
    - unused_ports_vlan
    - unused_ports_shutdown
```
