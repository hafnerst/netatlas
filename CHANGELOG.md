# Changelog

All notable changes to NetAtlas are listed here. The format follows
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and versions follow
[semantic versioning](https://semver.org/). While the version is 0.x, minor
releases may still change behaviour.

Two version numbers are involved. The **application version** (0.1.17) names
a NetAtlas release and is shown next to the logo. The **model format
version** (`netatlas: 1`) names the YAML format a model file is written in;
it is described in [docs/FORMAT.md](docs/FORMAT.md).

## [Unreleased]

## [0.1.17] - 2027-01-01

A release about **known limitations**. Analyze follows power, services, failure
domains and non-IP connections, and Compare with model shows which weak spots a
change adds or removes. IPsec works through NAT, route targets join VRFs, and the
settings for management access decide who gets in. The diagram works by
keyboard. NetAtlas is still one self-contained, offline HTML file. The model
format is still `netatlas: 1`
([Changes since 0.1.16](docs/FORMAT.md#changes-since-0116)). A file with
`expectations:` has to drop that section; every other file valid for 0.1.16
stays valid. **Some results change**, because more of a model is evaluated (see
*Changed* and *Fixed*).

### Added

* **Power failures.** A device whose power lines all lose their supply goes off,
  and what it supplies goes with it; one with a second supply stays on. What
  breaks, the weak spots, the failover time and the simulation use the same
  rule. In the simulation the devices boot again when the power is back.
* **What breaks names the services lost.** Below the counted paths, one line for
  each kind of service that is lost ("Name resolution lost for 3 devices").
* **Failure domains have a switch.** On / off lists the model's failure domains
  (a rack, a room, shared power) at the top; one switch turns all members of a
  domain off or on.
* **Weak spots name the services they take away** ("Name resolution lost for 3
  devices"), in Analyze and in the design report. A device whose loss only takes
  the last provider of a service away is listed now. Each failure domain is
  tried as one loss: two name servers in one rack are a weak spot when the rack
  is a domain.
* **Compare with model** and `npm run diff` list the weak spots that appear or
  disappear, with what the loss of each takes down. The window counts them
  while the rest can be read.
* Trace path takes an optional source port (TCP and UDP): a rule by source port
  is then decided, on the way there and back, also through a source NAT and a
  port forward.
* **Power over Ethernet.** `poe_powered: true` on a port says that the device takes
  its power from the cable. It goes off with the switch, the cable or the
  supplying port, in What breaks, the weak spots, the failover time and the
  simulation; with a second supply it stays on. The check `poe-no-supply` names a
  port whose cable leads to no supply. Three examples use it.
* **Route targets join VRFs.** A VRF has the routes of the VRFs of its device whose
  export target it imports, in Trace path, the checks and the simulation. Where
  only another device exports the target, the answer is "not decided".
* **Interconnects have a switch in Analyze.** On / off turns a data, signal or power
  line off like a cable: in the list (chip **Non-IP**), by a click, `Space` or the
  right-click menu, which now also offers **Turn off** for devices and cables. What
  breaks names the devices that no longer get their data or signal. Every
  interconnect is tried among the weak spots, so a model with interconnects lists
  more of them.
* The Edit form of an interconnect has its illustrative data (`traffic`): every key,
  with problems at the field.
* **Management access is checked.** Trace path and the simulation answer SSH,
  Telnet, HTTP, HTTPS and SNMP as the device's settings say: on or off, on the
  stated SSH port, VRF and interface, and only from `allowed_networks`. A service
  that nothing is said about is "not stated", no longer "nothing listens", unless
  a relation or a monitoring server uses it.
* **Send network packets** has an optional source port (TCP and UDP), and Trace
  path hands its source port over.
* Rule import: **Use the row order of the file** takes the file's order with
  the ticked rows; the review shows which rules move and which pairs may then
  decide the same traffic differently.
* **NAT traversal for IPsec.** Where a NAT is between the two ends of an IPsec
  tunnel, IKE and ESP go on in UDP 4500, as real devices do, in Trace path, the
  checks and the simulation. There is nothing to set. Firewalls on the way then
  need rows for UDP 500 and 4500 instead of ESP, a waiting gateway behind the
  NAT needs port forwards of both, and each packet is 8 bytes larger. Several
  clients behind one NAT can have tunnels to the same gateway. **Results
  change** for models with a NAT between the ends of an IPsec tunnel.
* The diagram works by keyboard. `Tab` or `F6` brings a ring onto an object; the arrow keys take it to the nearest box, group title,
  cable or relation, `Page Down` / `Page Up` through all of them. `Enter` does what a click does, `Shift+F10` opens the menu,
  `Ctrl` + an arrow key moves the object, `Esc` takes the ring away. A screen reader hears each object's name, type and state.
* The settings that the two ends of an IPsec or WireGuard tunnel write are
  compared: IKE version, ciphers, DH group, PFS, authentication, identities,
  subnets, and WireGuard's ports. If they can't agree, the new check
  `vpn-peer-mismatch` names the setting, Trace path says why the tunnel does not
  come up and opens the field, and the simulation's key exchange is refused with
  the same reason. Keys and certificates are not compared.

### Changed

* **Results of existing models can change:**
  * A device goes off with its last modeled supply; only GNSS receivers and
    antennas followed it before.
  * A tunnel whose two ends write settings that can't agree no longer comes up.
  * With a NAT between two IPsec ends, a firewall on the way has to permit UDP
    500 and 4500, no longer ESP.
  * Questions about management ports follow the device's settings, see
    *Management access is checked*.
  * A VRF reaches what its imported route targets bring.
  * The weak spots list more: services, failure domains and interconnects.
* **Two sites may use the same private DHCP range.** DHCP ranges, reservations and
  static addresses are compared only where they can meet: in a segment the scope
  serves, relays included. When the segment can't be told, or a VXLAN or another
  Layer 2 overlay stretches it, it is a warning instead of an error. The
  duplicate-address warning no longer fires between parts of the model that
  nothing connects.

### Removed

* **Saved requirements** (`expectations:`). Their screen went in 0.1.11, and they
  could only be written by hand. The key is an error now that says to delete
  it, the design report's section is **Findings**, and an experiment no longer
  observes them. Trace path answers the same questions.

### Fixed

* The check `dhcp-relay-no-server` took a server at another, separate site with the
  same address for the relay's own. It now reports the relay and says that the
  server is in a separate part of the model.
* A model with hundreds of DHCP relays and servers at the same address took many
  seconds to load.
* A site without a DHCP server counted as served when a server at another, separate
  site had the address its relay names.
* The simulation sent the IKE messages of a tunnel interface without an address
  of its own to the peer's inside address. They go to the tunnel's
  `destination` now.
* Trace path called GRE or IP-in-IP inside WireGuard, OpenVPN or L2TP reachable
  when it was sent to the public address of a NAT. Only the outermost packets are
  translated: the tunnel does not come up, and the remedy names the address to
  write.
* The check of rules that admit logins from outside the allowed networks looked
  at port 22 also where `management.ssh_port` names another.
* Zoomed out below 60 %, the titles of groups (locations, racks, sites) are
  enlarged like the names of the boxes. They kept their size before and were
  too small to read, 3 to 7 pixels in the built-in examples at Fit.

### Known limitations

As in [0.1.16](#0116---2026-12-31), but for IPsec through NAT, which works now.
New in this area: VPN routes between devices are not followed (route targets join
VRFs of one device only); no login, role or SNMP community is checked; Power over
Ethernet has no watts or power budget; Analyze looks for no other way when a data
line is off. Tunnel peers that share one address are still shown as
indeterminate. See [docs/LIMITATIONS.md](docs/LIMITATIONS.md).

## [0.1.16] - 2026-12-31

A release about **examples and tunnels**. Nine new built-in examples, now sorted
into categories, show networks from a small office to an operations center with
Security gateways. Trace path, the communication check and the simulation agree
about tunnels in many more cases: through NAT, through port forwards, inside each
other and with rules on the way. NetAtlas is still one self-contained, offline
HTML file. The model format is still `netatlas: 1`
([Changes since 0.1.15](docs/FORMAT.md#changes-since-0115)): a file valid for
0.1.15 stays valid, but **some results change**, because wrong ones were
corrected (see *Changed* and *Fixed*).

### Added

* A built-in example **Remote sensor site** (`remote-sensor-site.yaml`): a
  pumping station whose sensor data and phone calls reach a control centre
  through GRE over IPsec. Only the VPN gateways are on the internet, and only
  their own requests for time (NTS) and names (a signed DNS zone) go there
  outside the tunnel. NetAtlas shows DNSSEC as the model states it and verifies no
  signature.
* A built-in example **Small office** (`small-office.yaml`): one firewall, one
  switch, Wi-Fi, a NAS, a printer and phones, with guests kept apart.
* A built-in example **Segmented plant** (`segmented-plant.yaml`): office,
  industrial DMZ, control level and two cells, separated by firewalls.
* A built-in example **Operations center** (`operations-center.yaml`): three
  networks of different confidentiality that exchange only named transfers
  through Security gateways, and a private cloud over IPsec. The
  confidentiality is a label: NetAtlas doesn't judge it and checks no contents.
* A built-in example **Two data centers** (`two-datacenters.yaml`): a stated
  failover between an active and a standby site, with two experiments.
* A built-in example **Remote access** (`remote-access.yaml`): home workers
  behind NAT reach the company through one VPN gateway.
* A built-in example **Dual stack** (`dual-stack.yaml`): IPv4 and IPv6 side by
  side, a VLAN with IPv6 only, and firewall rules for each family.
* A built-in example **Smart building** (`smart-building.yaml`): heating, doors,
  cameras and office share one network but are kept apart.
* A built-in example **Multicast video** (`multicast-video.yaml`): live pictures
  in a concert hall, only where a receiver has joined.
* `service` on a traffic demand (`tcp/443`, `udp/16384`, `icmp`): the rules on
  its way decide it, in the simulation and in the design report. A demand
  without one is shown as not checked against rules. At a Security gateway that
  breaks the protocol, its transfer profiles and rules decide it; where no rule
  can, the report says "unknown".
* A **VPN gateway** can run NTP and give the devices behind it the time.
* **A tunnel through other devices' tunnel.** `over` can name a tunnel that other
  devices on the way end, such as GRE between two routers through the IPsec
  tunnel of their VPN gateways. The logical view draws it inside that tunnel.

### Changed

* **Multicast through a router with rules.** The rules of a router or Layer 3
  switch now decide the multicast streams it routes, as they decide unicast;
  before, only a firewall's did. A row's `egress` and a filter group bound to
  `out` count for multicast too, also at a firewall. **A model whose router has
  a policy and routes multicast needs a row that permits the group.** A stream
  that an INSPECT row passes is marked as not evaluated, as unicast is.
* **A tunnel inside a tunnel (GRE over IPsec).** The input and output rows of the
  device that sends or ends it decide every layer, in Trace path and in the
  simulation, and a stateful device lets the answers of each back in. **Such a
  group needs a row for the inner tunnel's protocol beside those for ESP and
  IKE.**
* **Fit to screen** leaves no device under the zoom buttons where the window has
  room for it.
* **What to do about a stopped trace** names the setting and opens it: the NAT
  row or switch, or the VPN peer that has to start the connection.
* **File → Open example** and the example pickers group the examples by
  category. The category headings stand out on a strip that stays in view, with
  the examples indented under them. Links with an example's number
  (`#example=0`) still open the same example. README.md describes the categories
  and lists every example.

### Fixed

* **Tunnels in Trace path and the communication check.** A tunnel is no longer
  called reachable when its own packets have no way there or back, when a rule
  denies the packets that open it, when a policy on their way isn't evaluated,
  or when a stateful firewall holds no session for them. Rows for ESP and GRE
  match a tunnel's packets. Where one of several equal-cost ways refuses what
  opens the tunnel, it is partially reachable.
* The simulation applies a device's input rules to the tunnel packets it ends,
  and a tunnel behind a NAT router receives its replies.
* Trace path to a VRRP, HSRP, GLBP or CARP address ends at the active member
  instead of a routing loop. On a simulation's state it finds a default router
  learned from a router advertisement.
* The check `tunnel-endpoint-mismatch` no longer reports a tunnel whose far end
  is reached at the address of a NAT row that carries the tunnel's packets.
* Renaming a device no longer renames ports of the same name in zones, rules,
  routes and settings, nor a relation's attribute, an experiment's step or a
  view's focus of that name. Renaming a port leaves a VLAN of the same number
  alone.
* An experiment's `member` observation reads a multicast router's IGMP / MLD
  table and compares the whole group address. Before, `present` always failed
  and `absent` always passed there. A device that keeps no memberships is now
  indeterminate.
* An experiment's `send` from a device without a named interface leaves by the
  route, as Send test does.
* A multicast demand is counted at its receivers in a model without other
  demands.
* **A device's own input and output rows.** Where such a row can't be evaluated,
  the check and Trace path say "indeterminate" instead of "satisfied". They
  follow DENY_REDIRECT in such a group, as the simulation does.
* **Rules beyond a NAT** are decided by the translated source address in Trace
  path and the check, for all traffic. Before, both could be wrong either way.
* **Tunnels through NAT.** Trace path translates a tunnel's outer packets: a
  tunnel that the outer end opens is unreachable unless a port forward lets it
  in. In the simulation a port forward takes a tunnel's outer packets, and two
  peers behind one address, or a client beside the router's own tunnel, get
  their answers.
* `initiate` of an IPsec peer decides which end opens the tunnel, in the
  simulation and in Trace path. Two ends that both only respond never bring it
  up.
* Trace path follows a route that names only a tunnel interface, names a NAT row
  that can't be evaluated and leaves the way undecided there, and calls the
  routes of a DHCP client undecided in the model instead of missing.
* **Tunnels in the simulation.** Ends without an address send their own packets
  and protocol header; IKE waits for a DHCP lease; one relation with a hub and
  several spokes works; L2TP comes up again after a restart. The demonstration
  packets of IP-in-IP, VXLAN and similar tunnels no longer open a firewall
  session or a NAT translation. A router that doesn't end a tunnel no longer
  unwraps its packets and routes the content in clear text.
* **Tunnel peers in each other's way.** Trace path no longer calls peers
  reachable that share one NAT address or one tunnel destination and take each
  other's answers: it says "indeterminate" and why. A GRE and an IPsec tunnel
  behind one NAT address work side by side in the simulation.
* Trace path from a PPPoE client's own router reaches its provider.
* A file with wide networks under many tunnels opens fast.
* A VPN gateway that runs PIM no longer routes multicast between its ordinary
  interfaces: like any other traffic, a stream passes only to and from its VPN.
* A Security gateway's transfer profile listens only at its own interface.
* The check `tunnel-endpoint-mismatch` no longer accepts a NAT that the peer's
  packets don't pass: a model that has one gets a new finding.
* A powered-off device is no multicast member, and `..._LOG` rows log multicast
  streams.
* **Capacity.** An application's answers pass a stateful firewall that let the
  request pass, its port decides at rules and port forwards, and an end without
  an address in the model counts as not known, not as not carried.
* VMs and containers in a VPC, VNet or cloud region are drawn in it again.
  Reports and the default layout of such models change.
* Zoomed out, container networks show their name, names are not broken inside a
  word, ports without a cable no longer cover them, and the labels of automatic
  connections are hidden like all others. A host's uplink no longer runs
  through the host's name.
* Findings, saved expectations and the diagnosis of a failed test show an id as
  it is written, also at the start of a sentence.
* The example **Data center (EVPN)** exports its MLAG pair's peer interface and
  address, and its comment on the replication says which way it takes.
* In the physical view, a cable that has to turn right under its own device no
  longer crosses the port beside its own. The logical view and its draw.io page
  place address labels the same way whatever the order of the file.

### Known limitations

As in [0.1.15](#0115---2026-12-29). IPsec has no NAT traversal (UDP 4500), and a
VPN gateway's `remote_access` `pool` starts no client sessions. Tunnel peers that
share one address are shown as indeterminate, not decided. See
[docs/LIMITATIONS.md](docs/LIMITATIONS.md).

## [0.1.15] - 2026-12-29

A release about **modelling a network as it is built**. Seven network device
types that were missing can be picked directly: a proxy (forward or reverse),
a wireless LAN controller, a modem, a network TAP, a media converter, a
repeater and a patch panel. A DSL line can be modelled as it works, with
PPPoE and a changing address. Trace path follows a connection through a proxy
and through a port forward to the server inside, as the simulation does.
NetAtlas is still one self-contained, offline HTML file. The model format is
still `netatlas: 1` with new, optional keys
([Changes since 0.1.14](docs/FORMAT.md#changes-since-0114)): a file valid for
0.1.14 stays valid, but Trace path and what builds on it can give another
answer than 0.1.14 for traffic to a port forward (see *Fixed*).

### Added

* **Six network device types.**
  * **Proxy**, as a forward or a reverse proxy. A forward proxy has clients,
    allowed destinations and an optional parent proxy. A reverse proxy
    publishes services, each with its servers.
  * **Wireless LAN controller**, which its access points name.
  * **Modem** (DSL, cable, fiber ONT, LTE/5G), **Network TAP**, **Media
    converter** and **Repeater**, which pass traffic between their paired
    ports.
* **Patch panel** as a network device type (copper, fiber, wall outlet, splice
  box). **+ Panel ports…** creates its ports: each has a front and a back that
  are joined. It passes signals without power.
* Trace path and the simulation follow a connection through a proxy: they
  show the client's connection and the proxy's own, and why one fails.
* **Hairpin NAT** (`hairpin: true` in the NAT service, **Hairpin NAT** in the
  NAT rules category): clients inside reach a published server at its outside
  address too, in Trace path and in the simulation. Off unless you switch it on.
* A trace without a service says which ports a device forwards at the address.
* **PPPoE access lines.** An interface can get its address by PPPoE
  (`ipv4: pppoe`), as on most DSL lines. The provider's side is a new service
  of routers and firewalls, with its address pool, DNS servers and session
  limit. In the simulation you see the client dial in and get its address,
  default route and DNS servers. When the session ends (at its limit, or with
  the new action **Reconnect**), the address and its NAT translations are gone,
  and the next session usually has another address.
* The provider's sessions as a table (**Show PPPoE sessions**).
* Two consistency checks: `pppoe-no-server` (a client that reaches no server)
  and `changing-address` (a NAT rule, tunnel, VPN peer or DNS record that
  names an address of such a pool).

### Changed

* Examples use the new types: *Enterprise campus* (its wireless controller, and
  a forward proxy for web access), *Internet edge* (its reverse proxy, a media
  converter), *OT cell* (its TAP) and *Enterprise WAN* (an LTE modem).
* The Proxy service of a server, VM, container or firewall has the same new
  settings. Fields that do not apply to the chosen mode are hidden.
* The example *Private house* dials in by PPPoE. The provider's access router
  gives it a new address every 24 hours, and its NAT rules name the interface.
* The README is easier to read: *What you can do* is a set of short lists, and
  long sentences are split.

### Fixed

* Trace path decides a port forward (a DNAT row) as the simulation does: before
  the device's own input rules, and then by its forwarding rules. It follows the
  traffic to the inside server, checks its listener on the translated port, and
  reports an answer that does not pass the device again. Before, a published
  server could show as blocked by the firewall that publishes it.
* Renaming an interface now also renames it in the `translation-ip` of the
  device's NAT rules.

### Known limitations

As in [0.1.14](#0114---2026-12-28). A forward proxy carries TCP 80 and 443 of
the clients it lists, without logins, caching or TLS inspection. A modem's
access line is a cable with a speed and a latency. An optical splitter (one
port to many) has no type. See [docs/LIMITATIONS.md](docs/LIMITATIONS.md).

## [0.1.14] - 2026-12-28

A release about **satellite time and position** and about **quality**. A GPS
or military GPS (MilGPS) receiver, its antenna and the cables between can be
modelled, and the clocks and devices that depend on them follow a failure in
Analyze and in the simulation alike. A review of the whole application then
corrected answers that were wrong or too optimistic: above all, a path counts
as working only when the answer comes back. The editor is easier to start
with and to use: a first-network chapter, messages that say what to do,
suggestions at one click, and names of one size in a zoomed-out diagram.
NetAtlas is still one self-contained, offline HTML file. The model format is
still `netatlas: 1` with new, optional keys
([Changes since 0.1.13](docs/FORMAT.md#changes-since-0113)): a file valid for
0.1.13 stays valid, but results of Trace path, What breaks and Weak spots can
differ from those of 0.1.13 (see *Changed* and *Fixed*).

### Added

- **Satellite time and position.** A GNSS receiver (`gnss_receiver`, for
  timing or navigation) and a GNSS antenna (a sensor of kind `gnss_antenna`)
  can be modelled with what connects them: RF cables with splitters and
  amplifiers, 1PPS, 10 MHz, time of day, IRIG-B and navigation ports
  (`signal_role`), and NMEA over IP (the built-in protocol `nmea`). A PTP or
  NTP clock names its references in order of preference (`reference`), its
  `oscillator` and how long it keeps time without them (`holdover`). A
  receiver states its satellite systems, bands, timing or position mode,
  survey-in or fixed position and week rollover. The model's own date is
  `as_of`: dates are compared with it, never with the computer's clock.
- **A clock follows its reference to the antenna**, in Analyze and the
  simulation alike, by one rule: when the receiver, the antenna, a cable or
  splitter on the way, or their power fails, the clock announces holdover
  (class 7) for its stated holdover and then degraded time (class 52), NTP
  keeps its stratum and then has none, and the best master clock election
  follows. Devices that take their position from a receiver lose and regain
  it. What-ifs and Weak spots can fail an antenna cable alone.
- **Military GNSS (MilGPS) as configuration only**: `services.gnss.secure`
  with SAASM or M-code, the P(Y) or M signal, the key as a secret reference
  with its expiry date, anti-jam and anti-spoofing. A jammed or spoofed
  receiver loses its signal unless its resistance is stated; NetAtlas never
  verifies that resistance and says so.
- **Experiments**: GNSS signal lost, jamming, spoofing and restore on a
  receiver or antenna, fail and restore of a non-IP interconnect, and
  observations of a clock's reference and a device's position; the failover
  timeline names reference losses, holdover ends, lost positions and
  grandmaster takeovers.
- **Ten consistency checks**: `clock-reference-unstated`,
  `clock-reference-port`, `grandmasters-one-antenna`,
  `antenna-split-unamplified`, `antenna-unpowered`, `gnss-mode-mismatch`,
  `gnss-key-missing`, `gnss-key-expired`, `gnss-rollover-passed`,
  `position-source-missing`.
- **Forms, report and export.** GNSS receivers and antennas have their own
  category in the Edit form, an opaque port says what it carries, and a clock
  lists its references with ↑ ↓; the forms show what each clock, receiver and
  consumer has now. The design report has a *Time and position sources* part.
  The device configuration export writes `services.gnss` (the military key
  only as its reference) and the timing ports (`signal_ports`).
- **Example `gnss-timing-position`**: a command post with two time servers on
  a shared civil GPS and Galileo antenna, an M-code receiver with an anti-jam
  antenna as their second reference, and a vehicle whose receiver gives its
  position to a mission computer and a camera. It has three saved
  experiments: a lost civil antenna, jammed antennas and a lost vehicle
  receiver. The manual has a topic *Time and position by satellite*.
- **A first-network chapter** in the manual, *Your first network, step by
  step* (two PCs, a switch, a router, addresses, Trace path and a ping), opened
  by **Getting started** and by *New here? First steps* on the start screen;
  *Private house* is marked as the example to start with.
- **Six consistency checks and messages for silent mistakes**:
  `cable-no-port` (Info: a cable end without a port at a device that takes
  ports), `address-no-prefix` and `device-no-type` (Info), `lag-one-end`
  (error: an aggregate at one end only), `adjacency-refused` (warning: a
  routing session that Trace path knows can't form, where no other check names
  the reason) and `segment-prefix-mismatch` (warning: two prefix lengths in
  one segment). A `mac` that is no MAC address is a warning.
- **Trace path says what to do** when a path stops (*pc1 has no default
  gateway: set one; r1 has 10.0.1.1 on its network*), and **Open in Edit**
  opens that field.

### Changed

- **A path works only when the answer comes back.** Trace path always traces
  the way back and says in its headline when it fails (*Reaches hmi, but hmi
  has no route back*); one-way traffic (syslog, SNMP traps, flow export,
  DHCP relay) needs none. What breaks, Weak spots and Failover time use one
  definition of a working path, between the addresses a sender really uses.
- **What breaks counts a path as rerouted only when its way changed**; before,
  any degraded network on the way counted (74 % of those paths in the examples
  had kept their way). Paths a policy decides by service are named.
- **Weak spots count the paths each device and cable carries alone**, so a
  router that is the only one between two VLANs is listed (CSV column
  `paths_lost`, report column *Paths lost*). With nothing connected, the
  section says there is nothing to lose instead of a green check.
- **Deleting a device or a group** offers *Delete with its N cables* or *Move
  members to the parent* as the default, in one undo step, and the dialog
  counts the problems each choice leaves. `Delete` works on the diagram too.
- **Connecting**: a left click on a highlighted endpoint completes the
  connection, the new-link form creates a port on each end (*Create a port on
  each end*, ticked), and only the Edit workspace starts one.
- **An Edit menu** holds Profiles, Coverage, Compare devices, Roles and users
  and Keep all automatic connections, which were under Find.
- **Analyze**: devices are named by label and id and found by either; a cable
  in Weak spots shows its ends; the banner says when the model has errors;
  Addressing starts folded to one line; the result of a switch-off is in the
  banner of a narrow window; one banner instead of a badge in the diagram.
- **Zoomed out** below 60 %, a device box shows only its name and icon,
  larger; all names in the picture have the same, or nearly the same, size
  (screen only; exports unchanged).
- **One click shows the suggestions** in every field that has some (Medium,
  Speed, Protocol, Connector, From and To of Trace path, bindings and the
  others): the whole list, also when the field already has a value; typing
  filters it. A click from a field just edited into the next one is no longer
  lost when the form is redrawn.
- **Start simulation** shows protocols, senders and parameters as one line
  each; the first `Esc` in a running simulation pauses it and the second exits.
- A copied device leaves out values only one device may have and says which;
  cables have no Duplicate; opening a file says how many devices and cables it
  has; a YAML file that is no NetAtlas model is refused with that message.
- Focus, names and sizes for keyboard and screen-reader use: the focus stays
  on a meaningful control after New, Open, Close, a failed open and `Esc` in
  the connect bar; an address's message is tied to its field and announced;
  the diagram is named by its view and counts; repeated buttons have distinct
  names; the page has an `h1`; pointer targets are at least 24 × 24 px.
- The manual pictures are smaller (821 630 to about 660 000 bytes).
- The example `timing-ptp`: gm-a is a GNSS receiver that states its reference
  (it claimed a GPS clock class with nothing behind it).

### Fixed

- The simulation took down the virtual machines of one host when another
  host was turned off (their parked standby cable), decided an `input` filter
  by the destination address instead of the arrival port, dropped the answers
  to a stateful firewall's own traffic when it had only an `input` group, and
  said *Port Unreachable* to a working DNS server.
- Trace path called a routed port's untagged address unreachable when the
  port also had tagged subinterfaces, an end without a cable reachable,
  container addresses reachable on unpublished ports, and decided a network
  by its stated VLAN instead of its ports'. A tunnel end without a known
  address is no longer established. The OSPF MTU rule and a LAG at one end are
  decided by static analysis as by the simulation.
- `enterprise-wan`: the Hamburg tunnel had no MTU and never came up in the
  simulation, and its LTE backup had no address server.
- The editor crashed on a split cable without valid ends (after two deletes in
  *Lab setup*); a failed edit or open now leaves the model as it was and says
  so.
- Renaming now updates every reference (DHCP scopes, syslog and AAA lists,
  wireless, PTP inputs and references, VPN tunnels, port pairs, saved views,
  experiments, MLAG roles), and an id that is taken or invalid is refused.
- Smaller wording and layout faults: `inet:undefined` in On / off, *4 of 12
  checked*, a cloud with *0 ports*, cut-off Objects list headings, the Trace
  path button hidden behind the bottom panel, a trace field that appended to
  its text, the firewall mode *Routed (not written: the first)*, a duplicated
  error for `devices` written as a mapping, the manual's wrong places for
  messages and Undo, and characters drawn as empty boxes in the event log.

### Known limitations

As in [0.1.13](#0113---2026-12-26). Satellite reception is a state, not a
signal: no sky view, signal level or drift is computed. Resistance to jamming
and spoofing is taken as stated and never verified, and the military signal
is configuration only. See [docs/LIMITATIONS.md](docs/LIMITATIONS.md)
(*Time and position by satellite*).

## [0.1.13] - 2026-12-26

A feature release about **device configuration**. A router, switch,
firewall and the other network devices can now carry their configuration
in the model: management access, AAA, users and roles, time and logging,
SNMP, security, Layer 2 and Layer 3 settings, routing, VPN, NAT and the
data-centre fabric, shared through device and port profiles, with secrets
only as references. Their **rulesets** (the communication matrix and the
NAT rules) are edited in a full-window table, exchanged as CSV or Excel,
and evaluated by one engine in Trace path, the checks and the simulation.
**Export device configuration…** writes one device's configuration as a
standalone YAML file for a generator. It was checked against four complete
target configurations of different platforms: each of their lines is in the
file, follows from it by a documented rule, or is a stated passthrough line.
It refuses, saying why, when leaving something out could change what the
device allows. Also new: connections that settings imply are drawn
automatically, **Compare with model…** shows what changed between two
models, the Edit page is calmer, and simulation parameters belong to a
whole device. The model format is still `netatlas: 1`; the rule forms of
0.1.12 are removed (see *Changed*).

### Added

- **Consistency check `stp-on-aggregate-member`:** a member of an aggregate
  whose own settings or port profile state PortFast, BPDU, root or loop
  guard, STP path cost or port priority: the aggregate is the spanning-tree
  port, so the member's value has no effect.

- **STP path cost and port priority of a switch port** (`l2.stp_cost`,
  `l2.stp_port_priority`): settings in the port's Configuration card, under
  More…. The simulation elects the spanning tree with them, and the device
  export writes them in the interface's `settings`.

- **Consistency check `management-admitted-nowhere`:** SSH, Telnet, HTTP,
  HTTPS or SNMP is stated on, but an input or control-plane group that
  applies everywhere and denies by default has no row that admits it, so
  nobody can reach it.

- **Routing, VPN, NAT and Layer 2 for configuration:** BGP maximum prefixes,
  next-hop-self and a peer address; OSPF area and passive on a network
  without a neighbour, and the reference bandwidth; FHRP timers, preempt
  delay and tracked interfaces; IPsec identities, CA and revocation, PFS, dead
  peer detection, who initiates, separate ciphers for the data and "came
  through IPsec" as an ingress in filter rows; IPsec and WireGuard on one
  device; NAT exemption, masquerade and any protocol; MSTP region and
  instances, voice VLAN, static aggregates, TCP MSS clamp, an out-of-band
  management port, a DHCP scope's NTP servers, and VRFs with route
  distinguishers and targets. What the simulation uses (OSPF passive, BGP
  peer address, FHRP tracking, NAT values, "came through IPsec") agrees with
  the path analysis; the rest is configuration only. The device export
  carries all of it. The Edit form has fields for them, with VRFs as a list.
- **Data-centre fabric for configuration:** VLAN and VRF VNIs, VTEP, EVPN and
  BFD on BGP and OSPF sessions, MLAG, anycast gateways, quality of service and
  sFlow. Values that follow from the model (route distinguishers, targets,
  the MLAG peer link and address) are exported as worked out and never
  guessed.
- Checks for IPsec peers (PFS off, certificate peers without an identity or a
  revocation check, an identity open to guessing), for rows about tunnel
  traffic, for NAT exemptions, and for data-centre fabrics (MLAG pairs without
  a cable, anycast gateways on one leaf or with different MACs, EVPN sessions
  without authentication, shared VNIs and route targets).
- **Identity and access:** a user's password says what its reference holds
  (plain text or a hash form), SSH keys are a list of public keys or
  references, and a user can have a full name. New settings for password
  history, age and changed characters, the lockout window, SSH password login
  and port, AAA authorization, fail-through, console order and change of
  authorization, a server's timeout and source, SNMPv3 access and views, trap
  receivers with a version and user, 802.1X clients, reauthentication and
  fail and critical VLANs, and a different source per service (which NTP,
  syslog and AAA follow, statically and in the simulation). HSRP and GLBP
  groups take authentication. The device export carries all of it, and old
  files load and export unchanged.
- Roles and users has one row per user; AAA servers, trap receivers and
  SNMPv3 users have their details in the row's Options.
- Checks `ssh-password-no-lockout`, `snmpv3-write-unencrypted`,
  `user-secret-plain`, `ssh-key-private` and `fhrp-auth-partial`: access that
  is less protected than it looks.
- **Time and logging:** NTP servers can carry a key, "prefer", "fast start"
  and NTS; NTP keys have a number and an algorithm; syslog servers can carry
  a transport (UDP, TCP, TLS), port, trusted CA, certificate name and
  severity; the syslog facility can be set. An NTP server can say which
  networks may ask it (one written with host bits set gets a warning and is
  exported as its network), where it listens and that it offers NTS. PTP has more
  profiles, a transport, a delay mechanism and a clock step (configuration
  only: the simulation runs the default end-to-end profile). Passthrough
  takes a list per key. The device export carries all of it.
- `management.allowed_networks` and `snmp.allowed_networks`: a network written
  with host bits set (`10.0.99.5/24`) gets a warning that names the network, and
  the device export writes the network, each one once.
- NTP servers, NTP keys, syslog servers, AAA servers and SNMP users are
  edited as rows on the Configuration card; what is rarely needed is behind a
  row's Options or the group's More…. *Move to NTP servers* brings a network
  device's NTP upstreams into its one list.
- Checks `ntp-key-weak`, `ntp-auth-incomplete`, `ntp-nts-with-key` and
  `syslog-tls-incomplete`: time and logs that are less protected than they
  look.
- Device export: BGP neighbours, route policy, LACP, spanning tree, VLAN names,
  interface descriptions, preemption and the prefixes behind NAT names;
  `not_represented` lists what the file leaves out.
- Check `firewall-device-unfiltered`: a firewall or router that filters transit
  traffic but not traffic to itself.
- **Compare with model…** (File menu, palette) compares the open model with
  a NetAtlas file and lists the differences in a tool window:
  - **Model differences:** objects added, removed or changed, matched by
    their id; formatting, comments and key order don't count. ACL and NAT
    rows are compared in order, so moved rows show. Layout and saved views
    are in a folded group. A rename shows as removed and added, with
    "probably renamed from …" when nothing else changed. Secrets are never
    shown.
  - **Functional differences:** the same analyses on both models: the
    services each device depends on (reachable or not, with the reason),
    each device's effective configuration as the device export writes it
    ("not comparable" when it is blocked in both), and the consistency
    findings that are new or resolved.
  - A click selects the object in the diagram. After an edit the window
    says Outdated and offers *Compare again*. *Save comparison…* writes the
    same content as a standalone HTML or CSV file.
- `npm run diff -- a.yaml b.yaml [--json]` prints the same comparison
  without a browser.

- **Automatic connections**: connections that device settings and services
  imply (syslog, NTP, AAA, SNMP polling and traps, CAPWAP, DNS, DHCP relay)
  are drawn in the Logical view as thin dashed lines from client to server,
  labelled "… · auto", with their source. They are worked out once for the
  diagram, the simulation, the checks and the communication matrix, and never
  written to the file. Eight or more clients of one server are bundled into
  one line. *Automatic connections* (Filters, palette) shows or hides them;
  on by default.
- **Keep as relation**: an automatic connection, a selection of them or all
  of them (*Keep all automatic connections…*, with a preview) become
  ordinary relations, in one undo step.
- A device's form lists its connections, automatic and drawn, and the
  servers its settings name that the model does not have, with
  **+ Add server**. Fields that name servers say where each server is.
- **The communication matrix marks each row**: modelled, covered by an
  automatic connection, not modelled, or no connection. One click on a
  hollow mark creates the relation; *Not modelled (n)* filters the rows, and
  *Create relations for n rows* creates them all after a preview. The
  spreadsheet has a read-only `connection` column.
- The check `relation-not-in-settings`: a drawn relation to a server that
  its client's settings don't name.
- draw.io and PDF exports put automatic connections on a layer of their own,
  and the design report lists them by device.

- **Configuration for more device types**: VPN gateways, load balancers,
  access points, IDS/IPS and Security gateways can hold device settings,
  configuration profiles and local users, and their Edit form has the
  Configuration category. VPN gateways and load balancers take the same
  settings as a firewall, the others the management settings. On an IDS/IPS
  and a Security gateway, port settings and port profiles are for the
  management interfaces only; a management or logging source interface that
  names a data or domain port is warned about. The device configuration
  export of these types lists their settings and what is not stated.
- A Security gateway and an IDS/IPS ask the AAA, syslog and NTP servers
  their settings name by a management interface only, in Trace path, the
  dependencies and the simulation, also when the management cable fails.

- **Edit several ports…** (formerly *Bulk edit ports…*): ports are picked
  on a port strip (click, `Shift`+click or drag for a run, quick picks), the
  picked ports are marked in the diagram, and the actions are Access VLAN,
  Set VLAN list, Add VLANs, Remove VLANs and Port profile; each port has its
  own On / Off. The preview groups the changes.
- **One NAT rule for TCP and UDP**: `p-type: TCP,UDP` on a NAT row.
- **Clients from the device settings**: a switch, router or firewall whose
  settings name an AAA, syslog or NTP server (`aaa.servers`,
  `logging.syslog_servers`, `logging.ntp_servers`) is that server's client
  in the simulation and the checks; the server's card lists them. The check
  `server-setting-mismatch` reports a setting that names a device without
  that service, or the other protocol.
- The check `rule-place-unreachable` reports a ruleset row whose ingress or
  egress its filter group's bindings can never match.
- Fill from the model: a VPN peer's `local_subnets`, `remote_subnets` or
  `allowed_ips` from the two gateways' protected networks; suggestions for a
  DHCP scope's gateway, the management interface and the management VRF.

- **Hosts… in the ruleset editor**: a panel at the right of the table that
  lists every host the rules name, with its address, source (list, rules,
  model) and state. Host changes are draft steps and are written by the same
  Apply as the rules; hosts that the rules name with one valid address are
  added to `hosts:` then. One address with two names is a warning
  (`host-address-shared`): use one name everywhere, or keep both, which
  records the others as the host's `aliases`. Typing in a host or address
  cell suggests hosts with their addresses and fills both cells.
- **Unmanaged switches** (`unmanaged: true`, switches only): chosen beside
  Layer 2 and Layer 3 on the Edit page. They forward every frame as it came,
  BPDUs too, in Trace path and in the simulation; they have no VLANs,
  addresses, services or configuration, and Export → Device configuration
  says why it is off. The check `unmanaged-loop` finds a loop of unmanaged
  switches that no spanning tree blocks, and three checks report what an
  unmanaged switch undoes behind a port (VLAN mix, port authentication,
  port security).
- **VPN parameters for routers and firewalls.** `services.vpn` can state
  its WireGuard (`wireguard`) or IPsec (`ipsec`) parameters, as additive
  keys. Keys and pre-shared keys are secret references (`vault:` …), never
  literal; the VPN card shows "set", and the device configuration names
  what is missing.
- **New device settings** for password rules, AAA, NTP, syslog, port
  security, DHCP snooping and ARP inspection, with the implied-on rule, and
  new consistency checks (`secure-off-not-stated`, `feature-incomplete`,
  `setting-no-effect`, `fips-algorithms`, `vpn-weak-crypto`).
- **Rulesets in the model.** A router, Layer 3 switch or firewall carries
  its ACL / firewall rules and its NAT rules in the model, as two ordered
  lists with stable ids: `communication_matrix` (cm-1, cm-2 …) and
  `nat_rules` (nat-1 …), with the exact field ids of the field contract
  (`s-host`, `s-ip`, `s-port`, `d-host`, `d-ip`, `d-port`, `p-type`, `dir`,
  `action`, `ingress`, `egress`, `filter-group`, `priority`, `bandwith`,
  `max-latency`, `source`, `Comment` …; `nat-type`, `nat-ip`,
  `translation-ip`, `nat-port`, `translation-port`, `network-interface`).
  The feature blocks say whether a feature is on and where it applies:
  `policy:` gains `enabled`, `default_action` (allow or deny, never
  assumed) and `filter_groups` (a group bound to interfaces or zones, in or
  out); the NAT service gains `enabled`. Disabling a feature keeps its rows.
  Every field has an explanation (the editor's tooltips, FORMAT.md's
  legend). An empty field is never ANY: it is a warning, and the row is not
  evaluated until it is filled in.
- **The ruleset editor.** A device's ACL / firewall policy card shows each
  ruleset as one line (rows and problems) and **Configure entries…** opens
  the rows in a full-window editor: a windowed table that stays fast with
  thousands of rows, keyboard navigation, editing in place (drop-downs for
  the closed lists, suggestions for hosts and interfaces), multi-cell paste
  from a spreadsheet (cells are only ever text), search, column filters and
  sorting as views that never change the evaluation order, insert,
  duplicate, move up and down and move to a position, move and bulk edit
  with the rows they touch (selected, filtered or all) counted and previewed
  first, and delete after a confirmation that names the rows. Errors and empty fields are marked in the cell, **Next
  problem** jumps to them, **Legend** explains every field. The editor works
  on a draft: nothing reaches the model before **Apply**, which is one undo
  step; Cancel or Esc leaves it as it was. During a simulation or in a
  view-only link it opens read-only. A trace or diagnosis that names the
  deciding row opens the editor on that row.
- **The communication matrix is evaluated** by the one policy engine of
  Trace path, the checks and the simulation: addresses, ports, protocol
  (TCP, UDP, ICMP type and code, IPV4 / IPV6 for every protocol of that
  version, the others by protocol number), ingress, egress, filter groups,
  UNI and BI, the first row that decides, the default action; ACCEPT, DENY,
  REJECT and their _LOG forms, LOG_ONLY (logged, the next row decides),
  INSPECT (passed and marked: the further inspection is not simulated),
  DENY_REDIRECT (sent out of the row's egress port to the far end of its
  cable, which takes it as a frame addressed to it). What is not evaluated passes in the
  simulation, marked in the log, and is indeterminate in the checks:
  reached is not allowed. A firewall's routed multicast is decided by its
  rows when its policy is enabled.
- The NAT rows are simulated (SNAT, PAT when `s-host` names a network,
  port forwards), and Trace path traces a port forward on from the NAT
  device.
- The Inspector lists both rulesets under the device's **ACL / firewall
  policy** card (add, move, delete; **Configure entries…** opens the editor), and
  *Assign missing ids* gives rows their ids. A diagnosis names the deciding
  row by its id.
- **Export device configuration…** (a device's right-click menu): the configuration of one device as a standalone YAML file (`schema_version: 1`, [docs/DEVICE-CONFIG.md](docs/DEVICE-CONFIG.md)): interfaces with MTU, port speed and duplex (from the cable end), addresses and VLANs, VRFs, static routes, routing protocols with their parameters and interface bindings, and the services' parameters. With the rulesets it writes the ACL / firewall and NAT features with their state, and every row of `communication_matrix` and `nat_rules` in the order it was written; a disabled feature keeps its rules with `enabled: false`. It refuses (and says why) when leaving something out could change what the device allows: a feature that does not say whether it is enabled, no default action, a row with an error, a host name that stands for several addresses. Only values the model states, deterministic, never labels, attributes or secrets; a dialog names what the file leaves out and what blocks it.
- The new public example **edge-router** (a branch edge router with VRRP, OSPF, NTP, a DHCP relay, an ACL / firewall policy and NAT) is the model for the device configuration export.
- Two optional keys: a device's `hostname` and an interface's `admin_state` (`up` or `down`), in the Edit form and in [docs/FORMAT.md](docs/FORMAT.md). Neither changes the analysis or the simulation.

- **ACL rules on Layer 2 switches.** A switch that routes nothing may hold
  a policy and a communication matrix: its rows decide the IP packets it
  bridges, its ports (or zones, or ANY) as ingress and egress, in Trace
  path, the checks and the simulation alike. Non-IP frames pass. A
  switch's *Stateful* toggle is off by default. NAT rules stay refused on
  an L2 switch. Propose rows from relations… works for an L2 switch too.
- **Device configuration.** A router, Layer 2 or Layer 3 switch or firewall
  can carry its configuration: hostname and pre- and post-login banners,
  management access, AAA, users and roles, time and logging, SNMP, discovery,
  crypto, security, Layer 2 and Layer 3 settings, on the device and on each
  port. Each of the 134 settings is defined once, with its value type and
  range, the device classes it applies to, an explanation and an example
  (FORMAT.md, *Device settings*, has the full table). A setting nobody wrote
  has no value: it is never filled in with a default, and *absent* is not
  *off*. The device and port forms have a **Configuration** card that shows
  each setting as set here, inherited (and from where) or not stated, with a
  badge on those the simulation uses.
- **Configuration profiles.** Device profiles (`config_profiles`) and port
  profiles (`port_profiles`) hold settings to share; a device or port lists
  them in order, a later profile wins, and its own value wins over all of
  them. A device-profile setting that does not apply to a device is skipped,
  so one Hardening profile serves routers and switches. Starter profiles
  (Hardening, Campus access switch, Core router, User port, Uplink, AP port,
  Server port) are copied into the model to change. **Find → Device
  configuration → Profiles…** adds, duplicates, renames and deletes profiles and applies one
  to devices or ports after a preview of what changes; **Edit several
  ports…** sets a port profile on many ports. **Find → Device configuration →
  Coverage…**
  shows per device and category what is stated, partly stated or missing,
  and **Compare devices…** sets devices side by side.
- **Roles and users.** Six built-in roles (admin, network-engineer,
  security-admin, operator, auditor, read-only) on a vocabulary of twelve
  permissions; a custom role (`roles`) starts from one, adds or removes
  permissions and carries vendor hints. Users are listed on a device or in a
  device profile with their role and how they log in. **Find → Roles and
  users…** shows them.
- **Custom settings and vendor passthrough.** `custom_settings` defines your
  own settings (ids `custom.<id>`), validated like the built-in ones;
  `x-<vendor>` blocks on a device, port or profile carry vendor lines that
  NetAtlas exports as written and does not validate.
- **Secret references.** Every secret (a user's password, the enable secret,
  SNMP communities and keys, AAA and NTP keys, routing-protocol keys) is a
  reference such as `vault:net/netadmin` or `env:NAME`, never the secret
  itself. A literal secret is an error, is not kept and is never exported.
  Banners and passthrough text that look like they hold a secret are warned
  about.
- **Hardening checks.** The settings follow the common hardening guides
  (CIS, DISA STIG, NSA, BSI), and validation warns about what they warn
  about: users without anyone who may manage users, SSH on without a way
  to log in, a single syslog, NTP or AAA server, SNMPv3 without privacy, a
  read-write community, local login before the AAA servers, PortFast on an
  uplink, a management interface or VRF that does not exist. New
  consistency checks: `management-acl-outside` (an input row that admits
  management from outside `management.allowed_networks`),
  `management-in-band` (a device with VRFs managed in-band) and
  `firewall-routing` (a firewall that runs a routing protocol).
- **VLAN 1 hygiene.** On a switch configured with settings, an access port
  in VLAN 1, a trunk with native VLAN 1, the management interface in VLAN 1
  or unused ports parked in VLAN 1 are warnings (the check `vlan1-in-use`).
- **Filter-group kinds.** A filter group may say which traffic it filters
  with `kind`: `global`, `vlan` and `port` on switches (VLAN ACLs and port
  ACLs), `forward` for routed transit traffic, `input` (also called
  `control-plane`) for traffic to the device itself and `output` for
  traffic it sends. Bindings name ports, VLANs (also ranges) or interfaces
  with `dir: in | out | both`; the policy card suggests the device's own
  and marks those that exist. A binding that names nothing of the device
  matches nothing (the info `filter-binding-unknown`), and a group that
  filters nothing is a warning (`filter-group-nothing`). Input and output
  groups have their own default action. Trace path, the checks and the
  simulation apply every kind.
- **Routing-protocol authentication.** OSPF, IS-IS and BGP relations and
  VRRP groups take an authentication mode, a key as a secret reference and
  a key ID where the protocol has one; BGP also GTSM (`ttl-security`). Both
  ends must agree, compared by the reference's text, never a key: otherwise
  the adjacency or session does not come up, in Trace path and in the
  simulation alike, VRRP members that disagree each become master, and the
  check `routing-auth-mismatch` names the pair. The device export writes the
  settings with the key's reference.
- **IPv6 extension headers in rules.** A row with `p-type: IPV6` can match an
  extension header by its Next Header number in `p-option-type` (0
  hop-by-hop, 43 routing, 44 fragment, 60 destination options, 50 ESP, 51
  AH) and, with 43, the routing header's type in `p-option-code` (0 for the
  deprecated RH0). The simulation's packets carry their header chain and are
  decided per packet; Trace path leaves such a row undecided. The `.xlsx`
  exchange checks the new combinations.
- **The simulation uses the configured settings** marked as simulated, and a
  configured value wins over a simulation attribute: proxy ARP and ICMP
  redirects (off unless configured: a router then answers ARP for what it
  routes elsewhere, or tells a sender of the better next hop on its subnet
  and forwards anyway; neither was simulated before), ICMP unreachables, gratuitous ARP sent and accepted
  (on unless configured off), directed broadcasts, the spanning-tree mode,
  bridge priority (also per VLAN), PortFast, BPDU guard and root guard, and
  the number of ECMP paths. The simulation's parameters name where each
  value came from (the device, a port or a profile). The spanning tree of
  the static views elects the same root from the configured priority.
- **The device export writes the configuration** (still `schema_version: 1`,
  [docs/DEVICE-CONFIG.md](docs/DEVICE-CONFIG.md)): the effective settings by
  category and per port after the profiles, the users with their secret references, the roles they
  use with permissions and vendor hints, the vendor passthrough, a
  `not_stated` list of what nobody wrote, the filter groups with their kind
  and bindings, and the routing protocols' authentication.
- **A host list** (`hosts`, a new optional top-level key): named hosts with
  one address or prefix each, shared by the rules of every device. A rule's
  `s-host` or `d-host` written as listed is marked *listed* and its address
  is checked against the list; written in another case ("The host list
  writes WEB01"), with another address ("WEB01 is 10.1.0.10 in the host
  list"), or in another case than other rules write it ("Written WEB01 in 3
  other rules"), it is a warning with a one-click fix. Renaming a host or
  changing its address asks whether the rules that use it change too, in
  the same undo step. The list changes no evaluation: a rule matches the
  addresses it writes. The model's devices are offered as hosts to add.
- **Importing rules without the `netatlas-id` column.** A spreadsheet's rows
  are matched to the rules by their id when it holds, otherwise by what the
  rule matches (addresses, ports, protocol and options, direction,
  interfaces, filter group; a NAT rule's type, address, protocol, port and
  interface). Each row is new, changed, unchanged, ambiguous (it fits
  several rules: you choose), or a conflict; the rules the file does not
  hold are listed as *not in the file*. An id that a sort or a paste moved
  onto another rule's row is a conflict ("this id belongs to rule 4, but
  the row matches rule 7"), never applied as a change. A row and a rule
  that differ in one column are shown as possibly the same rule, to link
  with one choice. You choose per row and per changed cell, or by bulk
  action: apply all (new and changed rows), add new rows, update changed
  rows, delete the rules not in the file (separate, with the count). The
  whole import is one undo step.
- **Excel checks without macros.** The `.xlsx` of a ruleset marks
  addresses with an octet over 255 or a prefix over 32, ports outside
  1–65535, malformed port lists and ranges, and ICMP values over 255 by
  their formatting alone; a one-port or ICMP cell warns as you type it.
- **Find → Device configuration**: Profiles…, Coverage…, Compare devices…
  and Roles and users…, also linked from a device's Configuration card;
  **Export → Device configuration (YAML)…** for the selected device.
- **Hosts…: Add from the model.** Search the model's devices,
  interface addresses and networks, tick one or several and add them as
  hosts with their addresses in one undo step. An address the list already
  has is not offered again.
- **The ruleset editor's row menu**: a right-click on a row, Shift+F10 or
  the menu key opens Insert above, Insert below, Duplicate, Edit row… and
  Delete…; on a host not in the list, Add to host list.
- **An ICMP code must belong to its type**, in the editor, the checks, the
  import review and both workbooks (a conditional format): only the type's codes or ANY, and only ANY when the type is ANY
  or empty. The editor's code lists hold every code IANA assigns to each
  listed type, and a filled ICMP cell shows its name, such as
  8 (Echo request).
- **A column named `id`** (as the editor names it) is read as the row ids
  on import and matched first, without a baseline; a file cannot have both
  `id` and `netatlas-id`.

### Changed

- **The rule forms of 0.1.12 are removed**: a device's `policy.default` and
  `policy.rules`, a firewall's `simulation.allow` and the NAT service's
  `rules` are errors that name what to write instead (`default_action`,
  `communication_matrix`, `nat_rules`); `services.nat.inside` / `outside` and
  `services.wireless_controller.aps` warn and are ignored. FORMAT.md lists
  every removed key. A firewall's `simulation.default_action` is
  `deny_action`; NAT translates TCP and UDP only.

- **Edit several ports…** is one tool (it replaces Assign VLANs to ports…):
  every port is shown at once, and **On** / **Off** under a port enables or
  disables it with one click. **Port placement** stands at the top of a
  device's interfaces; the last category is **Simulation & attributes**.
  The hint of **Routed port** says what a routed port is.
- **Simulation parameters are set for a whole device**, in one place of its
  form with those of its services; ports, logical interfaces and service
  cards show none. LACP mode and rate, storm control, link-up delay,
  loss-of-signal detection, the PIM DR priority and others are attributes
  of the device. The design report's Spanning tree table reads edge ports
  from the port setting and has no column for ports without spanning tree.
- **Rule tables:** one click opens a cell with suggestions (hosts,
  addresses, interfaces, zones, filter groups) and shows the whole list;
  the row keys also work from the open cell.
  Choosing a NAT host no longer overwrites a written `nat-ip` or
  `translation-ip`.
- **Rule spreadsheets:** import reads CSV, `.xlsx` and `.xlsm` (its macros
  are ignored: only the cells are read); export writes `.xlsx` and CSV.
- **Edit several ports…** has **Set VLAN list** (was *Trunk VLANs*), **Add
  VLANs** and **Remove VLANs**: the last two take several VLANs and ranges,
  work on every chosen port and keep its other VLANs (an access port that
  gains a VLAN becomes a trunk with its VLAN as native). The bulk *Enable /
  disable* is gone: each port has its On / Off.
- **Rule grids** (communication matrix, NAT rules): select several rows and
  delete them at once with `Delete`, the bar's **Delete…** or the row menu.
  Every delete of rows asks first in a small pop-up that names them, in
  place of the "Delete rows" panel; `Delete` with rows selected deletes them
  rather than emptying a cell.
- **Removed:** `simulation:` on an interface or a logical interface is
  ignored with a warning; write the attributes in the device's
  `simulation:`. `stp_cost`, `stp_port_priority` and `stp_root_guard` are
  the port's settings; `flapping` and `stp` have no replacement (flapping is
  started during a simulation).

- A plain syslog host means UDP 514 everywhere, as the device export says. A
  collector of the model that listens only on another port, on TCP or on TLS
  gets no connection from it, and `server-setting-mismatch` says what to write
  in the server's row. Before, the plain host followed the collector.
- The device export states one NTP list for a managed network device: where
  both the NTP servers and the NTP service's upstreams are written, they are
  merged into the NTP servers.
- A TCP service is refused in the simulation on a port its server's written
  `listening` leaves out, as the static analysis already decided, and it
  accepts the new connection of a client that was powered off.
- Device export: durations have a unit; PTP's simulation-only values are left
  out; the default action says it covers transit traffic.
- Export device configuration: what the file leaves out is grouped by part, and
  entries with the same reason share a line. A problem about missing filter
  groups leads to the button that adds one.
- The attribute `service-proto` gives a relation of a custom protocol its
  port in the simulation.
- The release size budget is 7 MiB (was 6 MiB), by the maintainer's
  decision, for the ruleset editor, the hosts view, the spreadsheet exchange
  and the device configuration.
- When a device's type changes, the settings the new type can't hold are
  listed under *Not used by this device* ("Settings that do not apply"),
  with one Remove.
- The Coverage view names each device's type under its id.
- *Edit several ports* and *Profiles › Apply…* offer port profiles only for
  ports that can hold settings.
- **The Edit form of every device type** follows the router and switch form.
  The categories follow the device, and its main function comes second:
  Firewall policy, Inspection, VPN, Domain separation, Wi-Fi networks or
  Load balancing. A built-in function shows a
  "Built in" chip and no switch. Ports show only the fields they can use,
  unless a value is written.
- **Services and routing protocols are switches**, on routers and switches
  too: the ones in use first, then an Off line for every other one the
  device can run (more than six are folded). What a device can't run is not
  listed. Turning one off asks first when values would go.
- **Devices that don't route** (servers, endpoints, access points, VMs as
  hosts …) have *Management* with a default gateway and static routes only,
  and no routing protocols.
- **Not used by this device** lists the values a device can't use, each
  with Remove. Changing a device's type, mode or purpose says which values
  stay.
- A VM is a host or a virtual router or firewall, in one choice. A
  firewall's policy says "Off: passes everything" or "Not stated: filtering
  not evaluated". A transparent firewall shows no Layer 3 settings and no
  addresses on its data ports unless they are written. Equipment shows its
  network and opaque ports apart, adds an opaque port in one step, and says
  what passes between them under Transit.
- A load balancer's virtual address and Source NAT are marked as not
  simulated. The device export names missing domain separation, inspection
  or firewall policy in `not_represented`.

- **NAT works out its interfaces from its rows.** A SNAT row translates on
  the way out of the interface whose network holds its `translation-ip`, a
  DNAT row on the way in through the interface whose network holds its
  `nat-ip`; none or several is said and not simulated. The NAT service asks
  only for `enabled`, a DNAT row's `network-interface` is optional, and the
  configuration export derives the inside and outside interfaces.
- **A Wireless controller lists no access points**: each access point names
  its controller, and the controller's card shows them.
- The ruleset editor fills a row's empty ingress and egress from its filter
  group's binding, starts new rows in a device's only filter group, and a
  new NAT row's other host with ANY.

- **Add from the model** (Hosts…) lists the devices folded, one line each,
  and names a picked host `<device>-<interface>`. *Rename inside these rows
  only…* is gone: every rename is a draft step now.
- **A calmer Edit page.** A device's form shows one line per category with
  a summary; open what you need. ACL / firewall policy, NAT, services and
  routing protocols each have one On / Off switch: off or not stated writes
  nothing, and Off keeps the policy and NAT rules. A switch's VLANs are one
  table with IGMP / MLD snooping per VLAN. Long port and route lists have a
  filter. Hostname, group, notes and documentation link share one fold in
  Identity.
- **The Configuration card** shows its settings in groups, with one switch
  per feature and an overview of what is on, off and not in the
  configuration.
- **Field hints** show only on the ⓘ (pointer, click) and on keyboard focus;
  "Show all field hints" is removed.
- A switched VLAN without an IGMP / MLD snooping choice is a **warning**,
  no longer an error.
- **The NAT rules are easy to find.** Every device that routes shows its
  NAT rules as a section of their own, also before it has any (**Add the
  first NAT rule…**), with a NAT chip in the form's index. They were folded
  inside the ACL / firewall policy card and offered only once a device had
  NAT rows or a NAT service. The ruleset buttons say what they open
  (**Configure communication matrix…**, **Configure NAT rules…**), and
  **Remove policy** sits at the end of the policy card.
- **Every text field uses one style** (1 px border, rounded, theme
  colours): the Configuration card, filter groups, Trace path, Analyze, the
  simulation forms and the ruleset editor no longer show the browser's grey
  boxes. The ruleset editor's buttons have the app's size.
- **The ruleset editor's panels work one way.** Columns, Filter…, Export…,
  Import…, Review changes, Bulk edit… and the others open at the right of
  the table, one at a time, with their title and Close at the top and their
  actions (such as Download) at the bottom; Legend and Hosts… take the
  whole editor, and so does every panel in a small window. Esc closes one
  step at a time and returns to the button that opened the panel. F6 moves
  between the toolbar, the table, a panel and the footer.
- **The import review takes the whole editor**, with its Note column first
  (the "possibly the same rule" hint and the choice of the rule to update),
  the table's column widths and the column groups. Its buttons say what
  they do: Tick all, Tick new, Tick changed, Tick deletions, and Take the
  ticked rows into the draft.
- The ruleset editor: a line under the table says the active row's problem
  in words, with Next problem (F8); the row buttons have a column of their
  own with line icons; the title line names the device and the ruleset
  once; Review changes lists each change with the old value struck through.
- Import messages name the ruleset ("the communication matrix") instead of
  its YAML key, and say what to do with an unknown column.
- The Configuration card: a chip with the number of settings set; the
  categories on one row (a list in a narrow panel); "configuration only"
  said once per tab, with "simulated" on the settings the simulation uses.
  **Add profile ▾** is a menu, the Profiles window opens with the focus on
  its selected tab, its Delete is red, and Compare names the device in its
  results ("only edge1").
- Trace path's button is **Trace path** (was Check communication), and
  Analyze's banner no longer says "Analyze: Analyze".
- A window 640 px high or less (800 × 600) shows one region at a time
  (was 560 px), so the diagram gets the window's height.
- The status line no longer shows "· ·" when its counts are hidden; the
  empty-model card and the simulation setup's summary fit a 600 px window.

- **An import no longer stops at a conflict**: the rows you take are
  applied, and conflicting or ambiguous rows stay as they are until you
  choose for them. A row with an error still stops the whole import. A file
  without the `netatlas-id` column is no longer only appended.
- **A firewall without a policy is not evaluated.** It no longer permits
  the traffic of the model's relations through it and its `allow` list:
  drawing a relation creates no rule. Its traffic passes in the
  simulation, marked, and the checks say indeterminate. Write a `policy:`
  with its rows.
- A firewall's simulation attribute `default_action` (drop or reject) is
  renamed `deny_action`; `default_action` is now the policy's allow or deny.
- A Layer 2 switch's policy can now filter per VLAN and per port
  (filter-group kinds); a filter group without a `kind` filters transit
  traffic at its interfaces or zones exactly as before, and a model without
  input or output groups filters no traffic to or from a device.
- A device setting the simulation uses wins over the simulation attribute
  of the same meaning (`bridge_priority`, `stp_edge`, `max_paths` …), which
  still applies where no setting is written.

### Fixed

- **Edit several ports…** always shows why **Apply** is unavailable and what
  it changed, right above the button; with many ports or in a small window
  this was out of view. VLAN ranges with spaces (`1 - 100`) or a pasted dash
  are accepted, and the quick picks follow changes made in the dialog.

- **Communication matrix:** `filter-group` offers the device's filter groups,
  not its zones and interfaces; NAT `network-interface` offers interfaces only.
- **Rule spreadsheets:** an exported workbook no longer marks `ANY` in
  `s-port` or `d-port` of a protocol without ports; NAT rules imported
  without the `netatlas-id` column match masquerade and NO_NAT rows of one
  interface by their hosts instead of reporting them as ambiguous.
- An interface's configuration no longer shows an empty **Quality of
  service** section while the device's is not on.

- **`management-acl-outside` and SNMP:** a row that admits SNMP is compared
  with `snmp.allowed_networks`, the setting that limits SNMP, and no longer
  with `management.allowed_networks`, which limits logins only.

- Clearing a relation's value for one end no longer leaves an empty block in
  the file.
- SNMPv2c communities and SNMPv3 users were not shown on the Configuration
  card, although a file could state them.
- Device export: conflicting relation values are no longer exported; eBGP and
  iBGP relations are; a refused relation key blocks the export.
- Device export: an error whose device is not known blocks the export instead of
  leaving a part out unsaid; a secret in a relation's text parameter is left out.
- A correct port forward no longer warns about its host's address; password rules
  and public SSH keys are no longer taken for secrets; `privilege 15` is
  suggested for administrators only.
- *Edit several ports…* no longer offers opaque ports.
- A policy that is switched off no longer needs a default action (it blocked
  the device export).
- NTP without a stratum or an upstream server gives one message, not two.
- Turning a Wireless controller off asks first and lists the access points
  that name it. A VM changed from router to host keeps its addresses.
- Messages say "an IDS/IPS" and "an Access point".

- An unapplied edit in the ruleset editor no longer disables *Add from the
  model*.
- Trace path and the simulation agree on frames through devices that are
  not VLAN-aware (access points, inline IDS, Layer 2 forwarders): such a
  port passes a frame as it came.
- After a change to the host list, the ruleset editor closed instead of
  opening again on Edit hosts.
- A second Esc in the ruleset editor could close it with a panel open, or
  skip "Discard the draft?".

### Security

* A model never needs to hold a secret. Passwords, keys and SNMP
  communities of the device settings, users, VPN peers and routing
  protocols are references (`vault:…`, `env:…`, `${NAME}`, `<name>`). One
  written as text is an error, is not kept in the loaded model and blocks
  that device's configuration export. Vendor passthrough lines and role
  hints that look like they hold a secret are refused the same way;
  banners get a warning.
* The device configuration export writes no secret from a secret field,
  only its reference. Interface descriptions, VLAN names, relation texts and
  a rule's texts (`Comment`, `description`, `source`, a free host name)
  with a line break, a control or text-direction character, or what looks
  like a secret are left out and listed; a rule's text also gets a warning
  at its cell. An error that can't be placed at one device blocks every
  export. Names of zones and filter groups are written without this check:
  put no secret there.
* A spreadsheet is untrusted input. Import limits the file, its parts and
  the unpacked size, refuses document type declarations and entities in
  its XML, and refuses cells with formulas. The macros and other code parts
  of an `.xlsm` are never unpacked, and exported workbooks hold none.
  Nothing of a file reaches the model before you review and apply it.
* Rulesets and model comparisons saved as CSV neutralize cells that a
  spreadsheet would read as a formula.
* *Compare with model…*, its saved files and `npm run diff` show neither
  secrets nor their references, only that one changed, also for a file
  whose secrets were written as text.

### Known limitations

As in [0.1.5](https://github.com/hafnerst/netatlas/blob/main/CHANGELOG.md#015---2026-10-31).
The device configuration export is NetAtlas's own YAML, not a vendor's
configuration: a generator turns it into one. Most device settings are
configuration only, not simulated; the Configuration card marks those the
simulation uses. Simulation parameters can't differ between two ports of
one device, except through port settings. See
[docs/LIMITATIONS.md](docs/LIMITATIONS.md) (*Device configuration export*,
*Comparing two models*, *Model and editing*).

## [0.1.12] - 2026-12-21

A feature release about **cables and devices**. A cable can now list its
**passive parts** from end to end — connectors, segments with their own
medium and length, adapters and media converters — and a point-to-point
interconnect can **split** into legs, such as a console Y cable. Parts are
drawn on the cable with their labels, edited in the form, counted in the
bill of materials and shown in every document and export. The new
**Device view** shows one device with everything the model says about it
and its neighbours around it. NetAtlas 0.1.12 is still one self-contained,
offline HTML file (`dist/netatlas.html`) with no third-party code that loads
nothing, and reads and writes YAML model format 1 (`netatlas: 1`).

### Upgrading from 0.1.11

Nothing to convert in a model file: a file valid for 0.1.11 is valid as it
is and is drawn as before. The format gains one **new, optional key** on
links and interconnects, `parts`, whose last part on a point-to-point
interconnect may be a `split`; it is still `netatlas: 1`. 0.1.11 reports
`parts` as an unknown key (an error), so open a file that uses it with this
version or a later one. The **cable list CSV** has five new columns (`via`,
`length_m`, `split`, `leg`, `leg_label`) before the attribute columns, and a
split cable takes one row per leg: a script that reads the columns by header
keeps working, one that reads them by position must be updated. See
[Changes since 0.1.11](docs/FORMAT.md#changes-since-0111).

### Added

* **Device view.** One device in a pop-up over the diagram, in the middle, with everything the model says about it (type, label, role, group, management address, router ID, notes, documentation links and every attribute), and its neighbours around it as compact cards: their type and the address they have on that connection (*L2 only* without one). Each line names both ports, with `×n` for parallel cables or an aggregate. **Physical** shows the cables and interconnects, **Logical** the relations with their protocols and the peer's session address. A card puts that device in the middle, **← Back** returns, **Show in diagram** selects it, and **Save picture ▾** saves the drawing as a PNG or SVG (as the view's picture export does, named `<model>-<device>-<view>`). Open it with `V`, **Device view…** in a device's right-click menu or the command palette, or the Device view icon at the top of the device's Edit tab. It is read-only.
* **Passive parts on a cable (`parts`).** A link or a point-to-point interconnect can list the passive parts of its cable from end to end — connectors, cable segments (with a medium and a length), adapters and media converters — which belong to the cable and are never devices. Analysis reads the cable as one connection: its speed is no more than its slowest converter or adapter, segment lengths add propagation delay (about 5 µs per km) unless the cable has its own latency, a traced hop names the converters it passes ("via mc-a, mc-b: passive"), and three warnings catch multimode meeting single-mode fibre at a converter, two converters with no segment between them and a part slower than its cable. The `lab-setup` and `vme-rack` examples use it. Format addition under `netatlas: 1` ([FORMAT.md](docs/FORMAT.md#parts-on-a-cable-parts)); 0.1.11 reports `parts` as an unknown key. In the Physical view, converters and adapters are pills (⇄ label) on the cable, connectors ticks and each stretch is drawn in its own medium; the Edit form's **Parts** section edits the chain (add, replace, remove, one undo step each), a click on a part in the diagram selects it there, and right-click a cable → **Insert media converter…** adds one converter or a pair with the fibre between them in one undo step.
* **A cable that divides (`split`).** A point-to-point interconnect's `parts` can end in a `split` with two to eight `legs`, each to one other endpoint with parts of its own: a Y cable, a breakout, a console cable with two RS-232 legs (one through an RS-232 / USB adapter). The endpoints stay in one list (one plus one per leg); data moves between the first endpoint and each leg's end, never from one leg to another — in the route search and the simulation alike, and a `traffic` entry between two legs is an error. The three part checks run per channel, and the `lab-setup` example has a console Y cable. Format addition under `netatlas: 1` ([FORMAT.md](docs/FORMAT.md#splits-a-cable-that-divides)); 0.1.11 reports `split` as an unknown key. In the Physical view the cable is drawn as a trunk from the first endpoint to a small **fork** block (laid out like a bus) and one line to each leg's end, with the parts of the trunk and of every leg on their own line; the Edit form's **Parts** section shows the trunk's chain, the split as a fork and one chain per leg, where **+** at the trunk's end offers **Split**, **Add leg** takes a free opaque port (and the role, when the interconnect's access needs one), and **Remove leg** and **Remove split** (choose the leg the cable keeps) are one undo step each.
* **Cable parts in the documents and the views.** The cable and port plan says what is on each cable ("RJ45 · converter mc-a · fiber-mm 80m · converter mc-b"); a split cable shows its trunk and one entry per leg (its end, label, parts and label text) instead of "further ends", its test lines go per leg and a port's far ends follow the channels. The bill of materials counts the parts by kind and text, with segment lengths added in metres. The cable list CSV gets `via`, `length_m` (a number), `split`, `leg` and `leg_label` columns, one row per leg of a split. The design report lists the parts of interconnects and the cables that have parts, and the PDF follows. The new CSV columns come before the attribute columns, so a reader that takes the columns by position rather than by header must be updated. A model without parts keeps its documents as they were. The Device view names a cable's parts on its line (in short; all of them in its tooltip) and follows a split cable leg by leg; Export as draw.io draws the parts and the fork as the diagram does, each part with its tooltip.

### Changed

* **The name is written NetAtlas** in the web app (window title, header, tooltips, the "not valid NetAtlas YAML" message, the page's `generator` meta), the documents, the code comments and the examples' header comments. The format key `netatlas: 1`, the file names, `window.netatlas` and the `NETATLAS_*` variables keep the lower case, and a page or script that reads the generator meta still accepts the old spelling.
* **A device's group has its own section.** The device form's **Group / location** is a section of its own right after Identity and Notes, always open. Below it, the folded **Port placement** holds the tier, **Ports on** and **Logical view: own port on**; its summary names those and it opens on its own only when a port edge is set.
* **A part's label is always shown.** A connector or a cable segment with a `label` now carries it in the Physical view (the connector's beside its tick, the segment's — with its length — beside its stretch), on links and interconnects alike, kept clear of port labels and the other marks (and left out, with the tooltip saying so, when the cable has no room). Export as draw.io writes the labels as texts of the cable, the Device view names a labelled connector or segment by its label, and the Legend lists the cable parts a model has (converter or adapter, connector, segment, split), also in the exported SVG.
* **The release size budget is 6 MiB** (was 5.5 MiB), decided by the maintainer for cable parts: parts and splits brought `dist/netatlas.html` to 99.5 % of the old budget before their exports.

### Security

* A model is untrusted input, and so is what it puts on a cable. A part's
  text and label are written only as text: on the diagram, in the Edit form,
  the Device view and the Legend; in the cable and port plan and the design
  report (HTML and PDF), where invisible, bidi and unsupported characters
  are shown as visible marks; in the cable list CSV, whose new cells are
  neutralized like the others; and in draw.io, whose part tooltips are
  escaped for HTML. The Device view's **Save picture** copies the drawn
  scene with the same filtering as the view's picture export. Nothing is
  sent.

### Known limitations

As in [0.1.5](https://github.com/hafnerst/netatlas/blob/main/CHANGELOG.md#015---2026-10-31).
Of a cable's parts, only a converter's or adapter's speed and a segment's
length count for the network: there is no loss or power budget, no
maximum length and no connector fit, and the speed cap applies to links
only. The legs of a split are never joined to each other. In draw.io, a
stretch's coloured line is not attached to the ports and part labels are
not rotated. See [docs/LIMITATIONS.md](docs/LIMITATIONS.md#cable-parts).

## [0.1.11] - 2026-12-19

A feature release that makes **Analyze** simple. Analyze is now one view
with no setup: switch devices and cables off, see what breaks and **how long
the network takes to notice and switch over** (measured by the protocol
simulation with the model's own timers), the weak spots, and the address
overview with networks that open to their hosts. **Notes and attributes**
are easier to find, and a new optional key draws chosen attributes on the
diagram. A static route's failover is now decided as its router knows it.
NetAtlas 0.1.11 is still one self-contained, offline HTML file
(`dist/netatlas.html`) with no third-party code that loads nothing, and reads
and writes YAML model format 1 (`netatlas: 1`).

### Upgrading from 0.1.10

Nothing to convert in a model file: a file valid for 0.1.10 is valid as it
is and is drawn as before. Only a model that uses the new `show_attrs`
key draws more: its device boxes grow by the lines they show. The format gains one **new,
optional top-level key**, `show_attrs`; it is still `netatlas: 1`. 0.1.10
reports it as an unknown key (an error), so open a file that uses it with
this version or a later one. The Analyze screens Overview, Outage impact,
Capacity, Requirements and Findings are gone; the model keys they used
(`demands`, `expectations`, `failure_domains`, `experiments`) stay valid,
are kept when a file is saved and are still read by the design report and
Experiments. See
[Changes since 0.1.10](docs/FORMAT.md#changes-since-0110).

### Added

* **Notes and attributes are easier to see.** An object with a note (a `description`) shows a small pencil beside its link icon on the screen (never in an export) and a ✎ in the Objects list; hovering the pencil shows the note, clicking it opens the object's Details. Every hover text shows the first line of the note. **Find** and the Objects filter also search notes and attribute values (after the matches of a name). Details lists a guest's operating system, image, vCPUs and memory, and an opaque port's attributes (which the form now edits). The device form puts **Notes** right after **Identity**, open when there is a note; the form group **More** is now **Attributes** and says that a value with an IP, prefix or MAC is drawn on the diagram; **Kind name** is shown only for the kind Other.
* **How long until it notices** (Analyze, right pane, below What breaks): for what is off, the protocol simulation measures when each mechanism detects the failure and switches over (ports, OSPF, BGP, BFD, LACP, VRRP, static routes), with bars on a log scale, the configured bound beside the measured time, a static route behind a switch as **never**, when the affected paths work again, and tips (BFD, tracking the next hop). It runs in the background in slices; a new switch starts it again.
* **Attributes on the diagram** (`show_attrs`, a new optional top-level key): name the free attributes to draw, e.g. `show_attrs: [serial, rack_unit, length]`, and their values appear as `key value` lines on device boxes (both views) and under cable labels, in that order, in every export of the diagram too (SVG, PNG, PDF, draw.io). Set it under **Edit model settings → Attributes on the diagram**, which offers the keys the devices and cables use. Attributes that hold an address are drawn as before. **Upgrading:** 0.1.10 reports `show_attrs` as an unknown key; a file without it is unchanged.
* **Exports show more of what the model says:** the port list CSV has the device's own attributes as `device_attr:<key>` columns; the design report has the networks' attributes, a static route's name *and* description and its attributes, and a table of the protocols the model defines with their descriptions.

### Changed

* **Analyze is one view.** Opening **Analyze** (menu, `Shift+A`) shows everything at once: **On / off** on the left (every device and cable with a switch, a search, the chips All, Devices, Cables and Off; click a box or cable in the diagram or press `Space` on the selection to toggle it, `Shift+Space` turns all back on, `Ctrl+Z` takes the last switch back), **What breaks** (paths lost, rerouted and kept, in one sentence) and **Weak spots** (the single points of failure, most impact first, each with a **Turn off** that flips its switch) on the right, and **Addressing** at the bottom. What is off is a what-if: the model is not changed and nothing is saved. The diagram draws what is off dashed red, the devices lost besides outlined, and the new way of the rerouted paths. In a window 1000 px wide or less, or 560 px high or less, the view shows one pane at a time under the tabs **On / off**, **Diagram**, **What breaks** and **Addressing**, and the diagram keeps at least 160 px above the Addressing panel. The switch list is one Tab stop: `↑` `↓` `Home` `End` move between the switches, a letter types into the search, `Esc` empties it, and the focus stays on the switch after a toggle. A screen reader hears what is off and what breaks once, when it changes, and a switch reads “hq-fw, firewall, on”.
* **Addressing: every network opens to its hosts.** A network is collapsed until you open it (a chevron in front of its name, the whole row clickable, `Enter` and `Space`); open, it lists every host with its address and how it is assigned. Conflicts, overlaps and the CSV stay.
* **Trace path** leaves the Analyze menu's task list but stays: `T`, **Analyze → Trace path…**, or **Trace path to…** in a device's right-click menu (the device is the source); **← Analyze** returns to the one view. **Diagnose selected communication** (`Shift+D`) stays in the command palette.
* The Analyze menu is **Open Analyze**, **Turn selection off**, **Turn all back on**, **Weak spots**, **Addressing** and **Trace path…**.

### Removed

* The Analyze screens **Overview** (with recent and pinned results), **Outage impact**, **Capacity**, **Design review: requirements** and **Findings** (the findings stay in the **Problems** tab), and **Save as requirement…** in the path trace. The model keys they used (`demands`, `expectations`, `failure_domains`, `experiments`) stay valid and are kept when a file is saved; only their screens are gone.

### Fixed

* **A static route fails over only when its own interface goes down.** The
  failure analysis and the what-if decide a static route as its router
  knows it, as the simulation does: it is withdrawn, and a floating route
  takes over, when its exit interface (or the interface its next hop
  resolves on) goes down. A next hop that fails behind a switch leaves the
  route in use and its traffic is lost: the what-if now lists such
  *blackholed* routes (device, VRF, prefix, next hop, why), and the path
  tracer says the next hop does not answer instead of calling it no address
  of the model. The texts no longer say that static routes fail with their
  next hop.

### Security

* A model is untrusted input, and so is what the new features show of it:
  notes in hover texts, attribute values drawn by `show_attrs` and the
  attribute and note columns of the exports are written as text only, never
  as markup; `show_attrs` takes at most 100 keys of at most 200 characters.
  The pencil mark and the failover-time section are on screen only and never
  in an export. The failover time runs in a private simulation of the page;
  nothing is sent.

### Known limitations

As in [0.1.5](https://github.com/hafnerst/netatlas/blob/main/CHANGELOG.md#015---2026-10-31).
The failover time is the simulation's, measured with the model's timers, not
a real network's; a path a ping cannot probe (for example through a firewall
that drops ICMP) is shown as not measured. Analyze, the failover time and
the weak spots cover the IP side only. See
[docs/LIMITATIONS.md](docs/LIMITATIONS.md#failure-analysis-and-dependencies).

## [0.1.10] - 2026-12-18

A feature release. Models can now be **shared as links** (also view only)
and opened from a web server with the new redirecter
`tools/netatlas-open.html`; a model can be exported as a **design report**
and a **cable and port plan** (HTML and PDF, with CSV lists); **equipment,
signals and power** join the device types; the edges ports sit on can be
chosen; several objects can be selected and moved together. NetAtlas
0.1.10 is still one self-contained, offline HTML file (`dist/netatlas.html`)
with no third-party code that loads nothing, and reads and writes YAML
model format 1 (`netatlas: 1`).

### Upgrading from 0.1.9

Nothing to convert in a model file: a file valid for 0.1.9 is valid as it
is and is drawn as before (boxes with ports on a left or right edge may be
more compact, see *Changed*). The format gains **new, optional keys**
(`port_sides`, `side`, `logical_side`, and `class` on an interconnect) and
**twelve device types** for equipment; it is still `netatlas: 1`. 0.1.9
reports the new keys as unknown and a device of a new type as an error:
open a file that uses them with this version or a later one. See
[Changes since 0.1.9](docs/FORMAT.md#changes-since-019).

### Added

* **Open a model from a web server with a stable address.** The new
  redirecter `tools/netatlas-open.html` (in the repository, not part of a
  release) is put next to `netatlas.html` on a web server:
  `netatlas-open.html?model=lab.yaml` reads the file from the same server
  and opens it in NetAtlas, view only (`&mode=edit` for editing,
  `&view=logical` for the Logical view). The address always opens the file
  as it is now. Without `model` it shows a small landing page to choose a
  model from a `models.json` list on the server, the view and the mode.
  `netatlas.html` itself still loads nothing. Models and lists may be in the
  redirecter's folder or any subfolder of it
  (`?model=models/laba/laba-part1.json`), never above it: a `.` or `..`
  part in any spelling, a path starting with `/`, or an encoded `/`, `\` or
  NUL is refused. `tools/models.json` is a sample list to copy next to the
  redirecter and adapt.
* **Equipment, signals and power: NetAtlas is not only for computer
  networks.** Twelve new device types model the electronics of a lab setup,
  a test bench or a machine: Controller, Drive, Actuator, Sensor, Detector,
  Instrument, Source, Power, I/O module, Adapter, Connection box and the
  generic Component, each with kinds (stepper drive, linear stage, limit
  switch, photodiode, oscilloscope, laser, USB–GPIB adapter …) and icons for
  the common ones. An interconnect has a **class**: *data* (as before),
  *signal* (a trigger, an encoder, step/direction, motor phases: outputs,
  inputs and probes) or *power* (supplies and loads), and the details panel
  says what a device is *powered by* and what it supplies, through PDUs and
  breakout boxes. A device with only non-IP ports is normal. An Adapter or an
  I/O module may join data connections of different technologies (PC, USB–GPIB
  adapter, old instrument). Unknown values such as `psu` or `stepper_driver`
  suggest the right type. Signals are not simulated, nothing electrical is
  checked and power failures are not analyzed.
* **A new example, `lab-setup.yaml`:** a motion test bench with a PC and a
  motion controller on Ethernet, stepper drives, stages, limit switches, a
  photodiode on a DAQ unit, an oscilloscope probing the laser trigger, a 24 V
  supply through a breakout box and a USB–GPIB adapter.
* **Select several objects and move them together.** In the diagram,
  `Shift`+click or `Ctrl`+click (`Cmd`+click on a Mac) adds a device, network
  or bus to the selection and takes it out again; `Shift`+drag on the
  background selects everything in a rectangle (`Shift`+`Ctrl`+drag adds).
  The Edit tab lists the selected objects, each a link that selects it alone.
  Dragging one of them moves all of them, and with a selection the arrow keys
  move it by 10 (`Shift`: 50) instead of panning. A drag, or a burst of arrow
  presses, is one undo step; a filtered view keeps the positions temporary.
  Not in view-only mode or during a simulation. Commands for one object
  (Focus, Diagnose, Connect …) say that they need one.
* **A ghost link icon.** The selected device, cable, network, group, relation
  or interconnect without a documentation link shows a faint dashed link icon
  where the real one would stand (“Add a documentation link”); a click opens
  its Edit form with the first link field focused. It is a screen invitation
  only: not in any export, not in view-only mode, not during a simulation. The
  manual now says where **Link base URL** is and gives a Windows example
  (`file:///C:/myfolder/`).
* **View-only links.** Add `&mode=view` to a model link (or an example link,
  `#example=<file>&mode=view`), or use *File → Copy view-only link*, and the
  model opens view only: a “View only” marker in the header, every edit,
  device and port drag and Save refused with the reason, while the views,
  filters, search, Analyze, the simulation and every export keep working.
  *File → Allow editing* (or the marker’s button) leaves the mode. It is a
  convenience for showing a model, not protection: anyone can remove
  `mode=view` from the address. *Open example* in the File menu now scrolls
  its list into view in a short window.
* **Open a model from a link, copy a link to a model.** *File → Copy link to
  this model* copies a link such as `netatlas.html#model=m1.…&view=logical`
  that opens the model as it is now, unsaved changes included. The model
  is compressed into the part after the `#`, so nothing is uploaded and it
  works from a file, a web server and a bookmark; where the browser refuses
  the clipboard the link is shown to copy by hand. The message gives the
  link's length, warns above about 8,000 characters, and says that the
  whole model, comments included, is in the link. A link that is cut,
  damaged or larger than 2 MiB opens nothing and says why. See *Share a
  model as a link* in the manual.
* **Choose the edges ports sit on.** `port_sides: [left, right]` on a
  device keeps its ports in the Physical view on those edges; `side: top`
  on an interface (also a logical interface or an opaque port) puts that
  port on its own edge, which wins over `port_sides`; on an aggregate it
  places the member ports. In the Logical view `logical_side: left` or
  `right` on an interface, or on a device for its own port, fixes the side
  of the box. In the Edit tab a device’s Diagram section (Ports on, own
  port in the Logical view) and an interface’s side fields set them, and
  dragging a port to another edge (Physical) or the other side of its box
  (Logical) sets its side in one undo step; dropping it on its automatic
  edge removes the setting. Without them every port sits where its cable
  leads, as before. A wrong value is a warning and the side stays automatic.
* **Export → Design report → HTML…** saves the whole model as one printable HTML
  file for a design review: a summary, the diagrams and each saved view with
  their legends, locations, the device inventory, addressing per VRF, the
  VLAN plan and spanning tree, routing, services, security policies and
  VPNs, multicast and non-IP interconnects, traffic demands with their
  bottleneck, single points of failure, requirements and consistency
  findings, what the model leaves unknown, and every documentation link.
  **Export → Cable and port plan → HTML…, Cable list (CSV)… and Port list (CSV)…**:
  every cable with both ends (location, device, port, speed, duplex, VLANs,
  addresses, label text), every port cabled or free, build sheets per rack,
  a bill of materials, a test plan with columns to sign, and the facts the
  model lacks. Both documents are static, from the configured model; they
  run no script and load nothing, and free-form attributes (length,
  connector, serial …) appear as written.
* **Export → Design report → PDF… and Cable and port plan → PDF…**: the
  same documents as PDF, A4 with a cover, contents, bookmarks, links and
  page numbers, tables whose header repeats on every page, and the diagrams
  as vector graphics. Written by NetAtlas itself, with no library and no
  font file; the same model gives the same file. The Export menu shows each
  document once: Design report and Cable and port plan open a submenu with
  HTML… and PDF….

### Changed

* **Compact boxes for ports on a left or right edge.** A device box is no
  longer taller than its ports need: its normal height, or the stack of its
  side ports (a name above each cable end that has one) plus a small margin.
  A box used to grow so that each port could sit opposite its peer, even a peer
  far above it, which made a box with four cables to peers above and to the right
  about 2.5 times a normal box (issue #164); now those ports stack at the end of
  the edge nearest their peers. Models with ports on a left or right edge may
  be drawn a little more compactly than before.
* **Manual:** the picture of the input helpers shows the MAC field's
  **Generate** button, as its caption says (it was cut off).
* **A device's “Ports on” is easier to find.** In the Edit form the old
  Placement and Diagram sections are one folded section, **Placement &
  ports**, right after Identity; its summary names the group, the tier and the
  edges (“group core · tier auto · ports left, right”). **Right-click a device**
  in the diagram for a menu: **Connect from here** (what the right-click did
  before), **Ports on** with the four edges (in the Logical view **Own port
  on**; it stays open while you untick two) and **Edit…**. A right-click on a
  port still starts a cable at once. From the keyboard: select the device and
  press Shift+F10 or the Menu key.
* **The device type picker is grouped** (Network, Compute, Security,
  Equipment …) now that there are 27 types.
* **A new object appears where you are looking.** **+ Add** (a device, network
  or group) now puts the new object in the middle of the diagram as shown, or
  at the nearest free spot, instead of in a row at the bottom left of the
  plan, and **Duplicate** puts the copy beside the original when that is in
  view. The view does not pan or zoom; an object connected at once still goes
  beside the one it connects to, and one Ctrl+Z takes it back.
* **Dragging a group's frame moves the group.** A drag on a location's or
  rack's frame, by its title or its edge, now moves every device in it,
  nested groups included, in one undo step; it used to pan the diagram.
  Further inside the frame a drag still pans, and a click still selects the
  group.
* **Several documentation links in an exported SVG.** An object with several
  links used to export as one icon with only a tooltip. It now exports one
  small hyperlink icon per link (each with its own URL as its tooltip), as the
  draw.io export has them. A PNG has no links; the PDF documents (design
  report, cable and port plan) list every link as before.

### Security

* A model is untrusted input, and so is what it puts in a link, a document
  or an export. A model link is decoded only up to 1 MiB of link and 2 MiB
  of model, and a damaged one opens nothing. The design report and the cable
  and port plan (HTML and PDF) write model text only as text and show
  invisible, bidi and unsupported characters as visible marks; the HTML
  documents run no script and load nothing; CSV lists neutralize cells that
  could act as spreadsheet formulas. An exported SVG writes each
  documentation link as its parsed address.
* `netatlas.html` still loads nothing: it never fetches a model from a URL.
  The redirecter `tools/netatlas-open.html` (not a release asset) reads files
  from its own server only, from its own folder and subfolders, under a
  strict content security policy, and refuses `.`/`..` parts in any
  spelling, paths from `/` and encoded separators. That is a check on the
  address, not access control: restrict files on the web server.
* *View only* is a convenience, not protection: anyone can remove
  `mode=view` from the address.

### Known limitations

As in [0.1.5](https://github.com/hafnerst/netatlas/blob/main/CHANGELOG.md#015---2026-10-31).
Signals and power are drawn and listed, not simulated or checked
electrically. What model links, view only and the redirecter can and cannot
do is listed in
[docs/LIMITATIONS.md](docs/LIMITATIONS.md#browsers-and-files).

## [0.1.9] - 2026-12-06

A feature release with two changes: an **export to draw.io**
(diagrams.net) and a reworked **Assign VLANs to ports…** dialog. NetAtlas
0.1.9 is still one self-contained, offline HTML file (`dist/netatlas.html`)
with no third-party code, and reads and writes YAML model format 1
(`netatlas: 1`): the format has not changed, so a file valid for 0.1.8 is
valid as it is, and 0.1.8 reads a file written by 0.1.9.

### Upgrading from 0.1.8

Nothing to convert in a model file.

### Added

* **Export → Export as draw.io…** saves the whole model as a `.drawio` file
  for draw.io (diagrams.net) and the tools that embed it: a Physical and a
  Logical page with NetAtlas's icons and light colours, then a page for
  each saved view as opening it shows it, each page with its legend and
  networks overview on a layer of its own; devices and groups as
  containers, cables fixed to their ports, one layer per protocol, the
  tooltips and data of each object, and its documentation links.

### Changed

* **Assign VLANs to ports…** no longer asks for a range *From* / *To*: pick the
  ports in a drop-down list of the device's ports and aggregates (each with
  its current mode and what it connects to), filter it, use *Select all shown*
  or Shift+click for a run. Then choose **Access** (one VLAN from the model's
  VLANs, or another number), **Trunk** (tick VLANs and add ranges; the native
  VLAN can only be one of them) or **Remove VLANs**. The preview names the
  ports that change and those already unchanged. Routed ports and aggregate
  members are listed but cannot be chosen. One undo step, as before.

### Security

* A model is untrusted input, and so is what it puts in a draw.io file:
  names and labels are written as plain text, tooltips (which draw.io shows
  as HTML) are escaped, and only absolute `http:`, `https:` and `file:`
  documentation links are written, since draw.io resolves a relative one
  against its own address. A saved view's page shows only what opening the
  view shows.

### Known limitations

As in [0.1.5](https://github.com/hafnerst/netatlas/blob/main/CHANGELOG.md#015---2026-10-31).
What a draw.io file keeps and leaves out is listed in
[docs/LIMITATIONS.md](docs/LIMITATIONS.md#diagram-layout-and-export).

## [0.1.8] - 2026-12-03

A feature release with one change: an object may link to **several
documentation files** ([#115](https://github.com/hafnerst/netatlas/issues/115)).
NetAtlas 0.1.8 is still one self-contained, offline HTML file
(`dist/netatlas.html`) with no third-party code, and reads and writes YAML
model format 1 (`netatlas: 1`): a file valid for 0.1.7 is valid as it is.

### Upgrading from 0.1.7

Nothing to convert in a model file
([Changes since 0.1.7](docs/FORMAT.md#changes-since-017)). One thing to
know: when you edit a documentation link, 0.1.8 writes `doc` as a list,
also for a single link, and 0.1.7 reports such a list as an error (and
leaves that object's link out). Open a model whose links you edited with
0.1.8 or later.

### Changed

* **Several documentation links per object** ([#115](https://github.com/hafnerst/netatlas/issues/115)):
  `doc` on a device, cable, network, group, relation or interconnect may be
  a list of links (at most 20; a single link still works and means a list of
  one). Each link is checked on its own, and an error names it. The
  diagram's icon of several links is two stacked boxes; a click on it, the
  Edit tab's **Open documentation** and the command palette open a menu of
  the links. The Edit tab has one row per link with **Open ↗**, **×** and
  **+ Add link**, and an empty row suggests the links already used in the
  model. Edited links are written as a list, also a single one, which
  0.1.7 reports as an error. In an exported SVG the icon of several links
  lists them in its tooltip.
* **Releasing** (CONTRIBUTING.md): push only the tag and let the Release
  workflow create the draft. A release published on GitHub before the
  workflow runs is immutable and can never get its assets, as happened to
  v0.1.7.

### Security

* The menu of links and the suggestions show a link's **host** next to its
  file name (`files.example › core1.pdf`), so a link from an untrusted model
  can't pass for a local file under the same name. Every link is still
  checked before it is shown or opened, and a refused one is never opened.

### Known limitations

As in [0.1.5](https://github.com/hafnerst/netatlas/blob/main/CHANGELOG.md#015---2026-10-31).

## [0.1.7] - 2026-12-03

NetAtlas 0.1.7 is still one self-contained, offline HTML file
(`dist/netatlas.html`) with no third-party code. It reads and writes YAML
model format 1 (`netatlas: 1`): a file valid for 0.1.6 is valid as it is,
and the new keys are optional. Its largest changes:

- **A reviewed user interface**: a one-line toolbar at every width from
  600 px, compact
  forms with folded sections, a usable layout in small windows and at 200 %
  zoom, Help buttons in the dialogs, and an Analyze workspace with one layout whose
  diagram is about twice as large and keeps its size.
- **Documentation links** on devices, cables, networks, groups, relations
  and interconnects, opened from the diagram, the form and the command
  palette.
- **Protocols closer to their standards and to real devices' defaults**:
  BGP route reflection and cluster IDs, iBGP split horizon, one best BGP
  path, standard routing metrics, MQTT 5.0, LACP modes, and standard
  timers. Where Analyze decides them, it decides as Simulate does.
- **A smaller, faster page**: the file is almost a quarter smaller, editing a large
  model no longer freezes the page, and reading a model stays linear in its
  size.
- **Safer exports**: CSV cells can no longer act as spreadsheet formulas.

The simulation remains a teaching and planning model within its declared
subset, not an emulator or a compliance test (see *Known limitations*).

### Upgrading from 0.1.6

Nothing to convert in a model file
([Changes since 0.1.6](docs/FORMAT.md#changes-since-016)). Some results
change because the protocols now follow their standards (see *Changed*):

- **iBGP without a full mesh or a route reflector loses routes**, as a real
  network does. Add the missing sessions, or mark clients with
  `rr-client`.
- **Paths can move** where links of different speeds meet, or where only
  some adjacencies have a `cost`: OSPF, IS-IS and EIGRP now compute their
  default costs as real devices do (it was 1 per adjacency), and EIGRP's
  `cost` is now the interface delay. Write `cost` on a relation to keep a
  path.
- **Fewer paths in Analyze and Trace path:** BGP installs one best path per
  prefix instead of equal-cost paths, and Analyze uses at most 4
  equal-cost paths (`max_paths`), as the simulation does.
- **CARP no longer takes the master role back** by default: write
  `preempt: true` for the old behaviour.
- **MQTT `retry_interval`** stays valid but has no effect (MQTT 5.0).
- **A separation rule with a port outside 1–65535 or a reversed range** now
  gets a warning, and that part matches nothing.

In the application, Analyze's Balanced / Diagram-focused / Results-focused
choice is gone, and **File → Open
example** is a submenu.

### Added

* **Documentation links** ([#115](https://github.com/hafnerst/netatlas/issues/115)):
  a device, a cable, a network, a group, a relation and an interconnect can
  each have one link in the new optional key `doc` (an `http:`, `https:` or
  `file:` URL), and the new top-level `doc_base` is where relative links
  point. The diagram draws a small link icon on each such object: the
  pointer over it shows the URL, and a click opens it in a new tab. The Edit
  tab has the field at the top of every such object's form (Identity), never
  folded, with an **Open ↗** button, and the form's header has **Open
  documentation** when a link is set; the command palette
  has **Open documentation link of selection**, and an exported SVG makes
  each icon a hyperlink. Any other scheme is a validation error and is
  never opened. Model format stays `netatlas: 1`; files without the keys
  are unchanged.

* **BGP route reflection** (RFC 4456): the new relation key
  `rr-client: {<reflector>: true}` marks a session's peer as a client of
  the reflector. A reflector passes a client's routes to all its peers and a
  non-client's routes to its clients, with ORIGINATOR_ID and CLUSTER_LIST
  for loop prevention and the best-path tie-breaks. Trace path's Why names
  the reflection. The editor has the field "Route-reflector client", and
  the Design-review error `bgp-rr-client` reports it on an eBGP session.
* **LACP mode:** the new simulation setting `lacp_mode` (`active` or
  `passive`, default `active`) on an aggregate (IEEE 802.1AX-2020). A
  passive end sends LACPDUs only after it has received one. Two passive
  ends never bundle: the simulation, the failure analysis and the new
  Design-review error `lag-lacp-passive` say so.
  Model format stays `netatlas: 1`; files without the keys are unchanged.

* **BGP cluster ID** (RFC 4456 §7): the new relation key
  `cluster-id: {<reflector>: <id>}` (a dotted quad or a 32-bit number) lets
  redundant route reflectors share one cluster. Without it a reflector's
  cluster is its router ID, as before. Reflectors of one cluster drop a
  route whose CLUSTER_LIST already holds it (§8), in Analyze and Simulate
  alike, so a client that peers with only one of them no longer learns
  routes through the other, as on real routers. The editor has the field
  "Cluster ID", and the Design-review error `bgp-cluster-id` reports it on
  an eBGP session, written for both ends, malformed, or different on one
  reflector. Model format stays `netatlas: 1`.

### Changed

* **User interface review** (one pass over the toolbar, the forms and the
  general flow; the model format is unchanged and no capability is removed):
  * **The toolbar is one line at every window width** from 600 px. As the
    window narrows, Auto-arrange becomes one **Arrange** menu, the filters one
    **Filters** popover, Help, Export and Find move into a **⋯** menu, and
    below about 1,000 px the menus go into **☰ Menu**. A button that hides a
    setting other than the default says so. F6 now reaches the toolbar, and
    touch screens get larger targets.
  * **Forms are compact:** a field's hint shows while the field is in use or
    has an error, or with its ⓘ button. **Show all field hints** brings them
    all back. A default is shown in the empty field ("10 (default)") instead
    of as a button. A device's form starts with Identity and Interfaces, the
    rarely used sections are folded with a one-line summary, and a section
    index jumps to each part. Every service is a folded card added through
    **Add service…**. A protocol's per-end parameters are one table with a
    column per end, and parameters that don't apply (route reflection on
    eBGP) are hidden. Protocol, medium, speed and group kind list their
    known values.
  * **+ Add** on Links and Relations opens a draft, as Connect does: nothing
    is written until both ends (and a protocol) are chosen. A new device
    starts at Type.
  * **Keyboard and screen readers:** every form field has its name, its hint
    and its error attached. Tab after an edit moves to the next field. The
    Inspector tabs are real tabs, and the Objects list is one Tab stop per
    section with the arrow keys inside.
  * **The first view:** a loaded model is fitted once the panels have their
    size, and again when the window or a panel changes size, until you pan
    or zoom. The Edit tab is shown first; **Mouse & keyboard** is folded (your
    choice is kept) and is also in **Help → Keyboard shortcuts**. An empty
    model shows what to do next on the canvas, and Analyze and Simulate say
    that a device is needed first.
  * **Readability in both themes:** what a selection, a trace or a
    simulation dims stays readable (3:1). Cable media have line patterns as
    well as colours. Buttons have a visible border, disabled controls one
    colour per theme, and forced colours (Windows High Contrast) show what
    is pressed, current and selected. Symbols that some systems drew as
    empty boxes are now icons.
  * **Smaller changes:** Undo and Redo name the step ("Undone: Add
    device"); the command palette lists available commands first; a file
    that is not linked says "not linked to a file" instead of "read-only";
    counts read "1 error"; the Analyze menu has group headings; long menus
    show that they scroll; the status line puts the counts before the
    description; the Communication form keeps **Check communication** in
    view; the Problems tab has a summary and **Go to line**; Help has
    **Getting started**, **Keyboard shortcuts** and **About**, and the
    manual's topics are grouped, with a filter.
  * **Small windows:** below about 560 px of height or 720 px of width (for
    example at 200 % zoom), the Edit workspace shows one region at a time,
    switched with the **Diagram · Objects · Inspector** tabs. **Edit <name>**
    opens the selection's form. A command that needs another region (Find,
    Connect, + Add) brings it to the front. In a window under about 700 px
    high, the workspace banner is a small badge in the toolbar.
  * **Menus:** File has an **Open example** submenu with each example's
    title and what it shows. The Export menu lists **Export view as PNG**
    and **as SVG** directly. Closed sections of the Filters popover say what
    they hide. The current Arrange option can be reached with Tab and
    is announced as pressed.
  * **Help in dialogs:** dialogs with a matching chapter have a **Help**
    button that opens it on top of the dialog. Closing the manual returns
    to the dialog with everything typed in it.
  * **Analyze has one layout with a larger diagram.** The Balanced,
    Diagram-focused and Results-focused choices are gone. The Question and
    Evidence columns have fixed widths and the results a fixed share of the
    height, so the diagram is the largest region at every width where the
    panels are side by side (about twice as large as before) and keeps its
    size while you ask, select and go back. The splitters still resize the
    panels; Home and End on the results splitter now go to its smallest and
    largest size.
  * **Form problems are shown once:** at their field, as a count on the
    folded section that holds them (a click opens it), or in the list under
    the header when no field shows them. The header still counts them all.

* **Smaller file:** `netatlas.html` ships without the source comments and
  indentation, which saves about a quarter of its size: it is 5.0 MiB,
  against 6.6 MiB for 0.1.6, despite the additions. Nothing else changes:
  the same code, texts and behaviour.
* **Error messages for model files say what to write.** A link or relation end
  written `a.e0` (or with a space or `/`) says to write `a:e0`. A key that
  an earlier release accepted and the format no longer has now names its
  replacement: `scenarios`, `risk_groups`, a relation's `directed`, `network`
  and endpoint `role`, `address`, `attrs`, a link end's `networks` and
  `vlans`, and the device type `separation_gateway`
  ([the list](docs/FORMAT.md#keys-and-values-that-were-removed)). Common
  slips get the key that is meant (`name` → `title` or `label`,
  `addresses` → `ip`, a link's `ends`, a network's `subnet`). An empty file
  is reported as a file, not a document. What is valid does not change.
* **Protocols follow their current standards and real devices' defaults**
  (Analyze and Simulate alike). What you will see differ:
  * **Routing metrics:** without a written `cost`, OSPF costs 100 Mbit/s
    ÷ the link speed (at least 1), IS-IS 10 per link and EIGRP its
    composite metric from bandwidth and delay, as Cisco and Junos do (it was
    1 per hop). Paths can change where links of different speeds meet.
    OSPF external (E2) routes cost 20, and redistributed EIGRP routes have
    distance 170. A written `cost` or `distance` still wins.
  * **BGP** installs one best path per prefix (RFC 4271 §9.1.2.2), each
    with its own AS path, instead of equal-cost paths.
  * **Analyze and Trace path** use at most 4 equal-cost paths, as the
    simulation does, and say so.
  * **CARP** no longer takes the master role back by default, as carp(4):
    write `preempt: true` on the relation for the old behaviour.
  * **IGMPv3 and MLDv2** memberships expire after 270 s by default
    (RFC 9776 / 9777; Linux still uses 260 s).
  * **Timings follow the standards:** IKEv2 retransmits on strongSwan's
    schedule (4, 7.2, 13 … s, given up after 165 s); NAT translations
    expire when idle (TCP 2 h 4 min, 4 min before the handshake completes
    or after FIN, UDP 5 min, ICMP 60 s); DHCPv6 waits about 1 s for a
    better server; SNMP polls retry 5 times (Not responding after 6 s);
    RADIUS retransmits (RFC 5080); IPv6 Router Solicitations back off
    (RFC 7559); a DHCP REQUEST is sent again when it is not answered.
  * **Ports and addresses:** IPFIX uses UDP 4739, sFlow UDP 6343, TACACS+
    TCP 49; level-1 IS-IS sends to AllL1ISs; LDP over IPv6 says Hello to
    ff02::2; a BFD session between addresses on no common network is a
    multihop session (UDP 4784); GLBP's virtual MAC is Cisco's
    (00:07:b4:00:01:01 for group 1); LLDP's TTL is 121 s.
* **New optional simulation setting** `arp_probe` (interfaces with
  `ipv4: dhcp`): the client probes the offered address with ARP and declines
  one that answers. Off unless set, as ISC dhclient. Model format stays
  `netatlas: 1`.
* **MQTT 5.0** replaces MQTT 3.1.1 in the simulation (OASIS MQTT 5.0):
  CONNECT says protocol level 5 with Clean Start; CONNACK, SUBACK, UNSUBACK
  and PUBACK carry reason codes (PUBACK 0x10 when no one subscribes); a
  client whose identifier is taken over gets DISCONNECT 0x8E, a silent one
  DISCONNECT 0x8D; most packets are one byte larger (the properties
  length). An unacknowledged QoS 1 PUBLISH is no longer sent again while
  connected (MQTT 5.0 §4.4): the `retry_interval` settings stay valid in a
  model but have no effect. Model format stays `netatlas: 1`.

* **iBGP split horizon** (RFC 4271 §9.2): a route learned from an internal
  peer is no longer passed to another internal peer. **A model whose iBGP
  speakers of one AS are not fully meshed and have no reflector now loses
  those routes** in Analyze, Trace path, Communication and the simulation,
  as a real network does. Fix it with a full mesh or `rr-client`. The
  example `port-bindings.yaml` gets its reflector.
* **LACP members bundle about 2 s later,** after the wait-while timer of
  IEEE 802.1AX.

### Fixed

* **Static routes that resolve through each other** no longer slow the analysis down:
  routes whose next hops lie only inside their own prefix used to take seconds
  to resolve (about eight times longer with every extra route). They are now
  resolved in milliseconds, and the explanation says "the next hop resolves
  through itself" or "does not resolve within 8 steps" instead of "no route to
  the next hop".
* **Accessibility:** a screen reader no longer hears the running simulation
  clock several times a second; it announces *Playing*, *Paused* and
  *Simulation stopped* only. A confirmation that only offers a destructive
  action (such as Delete) opens with the keyboard on **Cancel**, so a stray
  `Enter` cannot confirm it. A message at the top of the diagram now stays
  longer when it is longer, and waits while the pointer is over it. In the
  light theme the warning colour is darker, so it reads at 4.5:1 on every
  tinted background (menu highlight, banners). The *Mouse & keyboard* card
  also lists `/`, `Ctrl+K` and `F6`.
* **Communication and the path trace no longer contradict the simulation** in two cases:
  a policy rule by source port is now "undecided" for a trace (the client picks
  its port at run time) instead of being skipped, and an inline IDS/IPS's
  block list is applied, so a service it blocks is reported as blocked by
  policy, not as reachable. The simulation is unchanged.
* **Static analysis and simulation agree on routing protocols:** Analyze,
  Trace path and Communication no longer route over an OSPF, IS-IS, EIGRP
  or BGP adjacency that the protocols refuse (different OSPF area, hello
  or dead interval or network mask, IS-IS level or area, EIGRP AS, BGP
  peer AS). Trace path names the reason. Two EIGRP routers of different AS
  are no longer neighbours in the simulation, and RIP metrics in Analyze
  match the simulation (16 is unreachable). An eBGP session between
  routers with the same router ID now comes up (RFC 6286).
* **First-hop redundancy:** a group's `virtual_ipv6` is now simulated (it
  was never elected or answered), and Trace path names the same active
  gateway as the simulation (default priority 100, the address owner
  first). A VRRP master answers a lower-priority advertisement at once
  (RFC 9568 §6.4.3).
* **Services:** TACACS+ clients connect over TCP 49 (they were simulated as
  RADIUS over UDP), and a syslog collector receives on its own port and
  transport. The DNS resolver asks each server in turn and moves on at
  SERVFAIL, and caches negative answers (RFC 2308).
* **Layer 2:** STP shows the configured bridge priority and breaks port
  ties by number (p2 before p10); a restored link converges without waiting
  for max age, a topology change no longer flushes edge ports, and only
  designated ports send BPDUs. ARP detects and defends address conflicts
  (RFC 5227). IGMP / MLD hosts repeat an unsolicited report as the
  querier's robustness variable says.
* **Editing a large model no longer freezes the page for seconds** after
  each change. The Auto-arrange buttons used to work out, on every edit,
  which option the diagram matches by arranging the whole model with all
  three options. Now a large view's buttons show "checking" for a moment
  and settle shortly afterwards, results are reused (also after undo and
  redo), and small models show the state at once as before.

* **A text block that keeps its trailing blank lines** (`|+`) no longer loses
  them when it is the last thing in the file: saving and reloading used to cut
  the value short. A text block as the whole document is written with its
  indent too.

* **Port numbers and ranges follow one grammar** (policy `sport` / `dport`,
  separation rules' `ports`, and `tcp/…` entries; [the grammar](docs/FORMAT.md#ports-and-port-ranges)):
  ports 1–65535, a range low to high. Valid specs match exactly as before.
  A separation rule whose `ports` has a number out of range or a reversed
  range now gets a warning naming the rule (it was accepted silently), and
  that part matches nothing; a range with one bad end, such as
  `100-70000`, used to match 100–65535. Policy and listening specs keep the
  errors they already had.

### Security

* Opening or pasting a model with a very long line no longer makes the
  page unresponsive: reading a model now takes time in proportion to its
  size, as [docs/YAML-SUBSET.md](docs/YAML-SUBSET.md) states, also at the
  2 MiB input limit.
* CSV exports (Copy CSV and Save CSV in Addressing, Single points of
  failure and the design checks) no longer let text from a model act as a
  spreadsheet formula: a text cell that starts with `=`, `+`, `-`, `@`, a
  tab or a carriage return now begins with an apostrophe (`'`). Numbers stay numbers, and every
  other cell is written as before.
* For maintainers: the Release workflow now checks, after the `release`
  environment's approval, that the tag still names the commit it verified,
  and attaches nothing if the tag moved; the draft release targets that
  commit. Nothing changes in the app.

### Known limitations

As in [0.1.5](https://github.com/hafnerst/netatlas/blob/main/CHANGELOG.md#015---2026-10-31).

## [0.1.6] - 2026-11-02

A patch release: the application is the same as 0.1.5, and only the
version shown next to the logo differs. It reads and writes YAML model
format 1 (`netatlas: 1`) unchanged. It makes the release's automated
checks reliable: 0.1.5's push to `main` failed CI's browser regression
tests on one check that fails at random on a busy runner, though the same
code had passed on `dev`.

### Upgrading from 0.1.5

Nothing to do: model files, saved settings and the behaviour are
unchanged.

### Fixed

- The in-browser self-test's check of the simulation panel waits for the
  panel to settle (its texts are written on a refresh; the status and the
  event log sit side by side only once the panel has its width) and names
  each part that is wrong, instead of failing without detail on a loaded
  machine.
- The browser test of the readable pace (every hop 3–5 s of real time)
  measures with the frame time the display clock moves by, so a hop is
  never measured shorter than it is.

### Known limitations

As in [0.1.5](https://github.com/hafnerst/netatlas/blob/main/CHANGELOG.md#015---2026-10-31).

## [0.1.5] - 2026-10-31

NetAtlas 0.1.5 is still one self-contained, offline HTML file
(`dist/netatlas.html`) with no third-party code. It reads and writes YAML
model format 1 (`netatlas: 1`) unchanged: a file valid for 0.1.4 is valid
as it is. Its largest changes:

- **Analyze, organized by the question asked**: Overview, Communication,
  Resilience, Design review and Addressing, each with the question on the
  left, the answer and results at the bottom and the evidence of the
  selected item on the right; recent and pinned results of the session,
  and **← Back** from an investigation to the result it came from.
- **Communication with a diagnosis**: one workflow for checking and
  diagnosing a communication (**Diagnose selected communication**,
  `Shift+D`). It shows the state of the answer, what is established and
  what is not, the cause only where the evidence establishes one, the
  static answer and a simulation run apart, and the evidence chain.
  Comparisons, MQTT conclusions and policy evidence are read from the
  recorded identity of what was sent, not from text.
- **Resilience → Outage impact**, components first: choose components in
  a searchable picker (a saved failure domain is an optional shortcut),
  and compare the modeled consequences with the same architecture without
  the outage. What was assumed is kept apart from what follows from it,
  and checks that could not run are said instead of shown as zero.
  **Single-component failures** show separate measures. **Capacity** has
  its own mode.
- **Network semantics**: one definition of each encapsulation's size for
  the path MTU, the checks and the simulation; a tunnel's MTU enforced at
  run time; each layer of a tunnel stack with its own ends, family and VRF;
  Analyze taking the same ends a sender in the simulation takes.
- **Readable playback**: a packet takes 3–5 s per hop at 1×, scaled by the
  model's own cable costs.
- **Documentation**: the README explains IP, non-IP and mixed
  architectures, what each device type can do and what each level —
  model, analysis, simulation — establishes, with examples to start from.
- **Correctness fixes** across diagnosis, MQTT, tunnels, ARP/NDP queuing,
  policy evidence and the packet inspector (see *Fixed*).

The simulation remains a teaching and planning model within its declared
subset, not an emulator or a compliance test (see *Known limitations*).

### Upgrading from 0.1.4

Nothing to change in a model file: the keys and their meaning are those of
0.1.4. A few keys' run-time effect is stated more precisely (a tunnel's
`mtu` is enforced, an interface's `mtu` limits what arrives too; see
*Changed*, and [Changes since 0.1.4](docs/FORMAT.md#changes-since-014)).
In the application, some places have new names:

- **Trace path** and **Diagnose communication** are now **Analyze →
  Communication** (`T`; **Diagnose selected communication**, `Shift+D`).
- **Resilience → Failure scenario** is now **Resilience → Outage impact**;
  its failure domains are edited under **Define failure domains…** /
  **Edit failure domains…**.

### Added

- **Diagnosis** in Trace path: under the verdict, the answer to the
  question in order — its state (established, blocked, not completed with
  its cause not established, waiting, in progress, recovered, partial,
  cancelled, not established), a short explanation, the static answer and
  the simulation's apart (finished or not, what was observed, whether its
  cause is established), the question as resolved (from, to, family,
  service — *none given* when it has none —, routing context, configured
  model or snapshot, the run compared), what prevents or limits it (each
  distinct cause once, with the messages it stands for), the evidence
  chain, the separate legs and the next actions, which prefill and never
  submit. Each piece of evidence says whether it is a recorded cause,
  contributing, a prerequisite (with the recorded state change behind it),
  a related observation or not established, and links to the exact record
  it names: the object, the policy decision (the device's rules in order,
  the deciding one marked, in place), the layer, the packet, message or
  event of its own simulation; following it moves no clock, sends nothing
  and changes nothing. **Compare with simulation** adds the recorded
  run's evidence — a send, a client application's own newest run with its
  retries, an MQTT client's newest run by its own publications; the
  diagnosis is kept with the result (also across leaving Analyze) and
  marked outdated after an edit.
- **Analyze → Diagnose communication…** (`Shift+D`): the question from the
  selection (a device's client application to its peer or broker, a device
  or interface, a relation between its ends), checked at once; a device
  with several client applications asks which, and nothing of the
  previous question is carried over.
- **Structured runtime evidence**: a drop records its cause on its own log
  line where the engine or the firewall decided it (the kind, the packet,
  the packets inside an outer one, its sender and session, its outer
  header, the interface, MTU, next hop, relation, cable, or the policy's
  device, rule and default); a RST or ICMP error records why its sender
  sent it (a closed port, a policy's rejection with its decision, no
  connection) and which device sent it — a firewall's RST is no longer
  taken for the destination's; a test records its outcome kind, every drop
  of its exchange (marked when it was one of its attempts), how far back
  the log reached, what it waited for (met or not) and how long, its TCP
  retransmissions and its DNS queries' fates; an equal-cost choice records
  the branch taken; interfaces, cables and sessions record their state
  changes; packets keep a record of their first frame (the latest 8 192);
  an MQTT publication its own record (its packets, the broker's receipt,
  its PUBACK or loss, each subscriber's receipt; the latest 2 000).
- The text export of Trace path starts with the diagnosis and names the
  model by a fingerprint id.
- Tests: hand-worked encapsulation sizes (also for nested layers of
  different families, IPv6 outer headers, UDP tunnels, ESP's padding at run
  time, per-layer VRFs and equal-cost underlays), identity across Analyze
  and the simulation, the diagnosis regression matrix and its faithfulness
  to evidence (completion, outcome and cause certainty apart; RST reasons;
  contributing drops; reworded records; several causes; prerequisite
  chains), runtime evidence scoped to the question (MQTT publications,
  application runs, records of their own execution), bounded property
  tests of generated models and legal action sequences with a reducer
  (dual stack, four tunnel kinds, equal-cost links, a reused address in
  another VRF, DHCP, an application with retries and Stop; every refusal
  classified, every intended branch required; test-only), and browser
  checks of the workflow with real keys, in a narrow window and both
  themes.
- **Analyze, organized by the question asked**: **Overview**,
  **Communication**, **Resilience** (single-component failures, failure
  scenario, capacity), **Design review** (findings, requirements) and
  **Addressing**, each with one interaction model: the question on the
  left (one primary action, secondary choices under Advanced options), the
  answer and its results at the bottom, the evidence of the selected item
  on the right — what it is, the result's context, the explanation, the
  evidence and decisions, the objects it concerns and what to inspect
  next. Each task keeps its question, result and selection when another
  is in front; **← Back** returns to the result and item an investigation
  came from. Layouts: **Balanced**, **Diagram-focused**,
  **Results-focused**; in a narrow window one surface at a time
  (Question, Results, Evidence, Diagram), selecting a result showing its
  evidence with its heading focused.
- **Overview**: the starting questions, what is known about the model
  (requirements and whether they were evaluated, findings, invalid input,
  results outdated by an edit, interfaces addressed at run time; nothing
  is computed on opening, no overall score), starting points from the
  selection, and **Explore its dependencies**: a component's **Depends
  on**, **Used by** and, on request, **Failure affects**, each leading
  into Communication, Resilience or a contextual focus.
- **Recent and pinned results** of the session (12 recent, 8 pinned):
  reopened as computed with their selection (outdated after an edit),
  pinned, saved as a text record. Not saved with the model; loading
  another model clears them.
- **Resilience → Capacity**: the stated demands against the stated
  capacity directly, with or without a failure condition (the existing
  capacity analysis).
- One context line for every task: the source of the **next
  computation**, the context of the **result shown** (configured model or
  frozen snapshot, a hypothetical failure condition or a recorded runtime
  exchange, the scope, when it was computed), a question changed since it
  (a draft), outdated, incomplete coverage, evidence no longer kept.
- The evidence panel's diagram actions: **Locate in diagram**, **Fit
  relevant objects**, **Show only relevant objects** (a Focus on the
  result's devices; a saved view keeps it as a device selection),
  **Restore previous view**.

### Changed

- **README**: what an IP and a non-IP component is in NetAtlas, how one
  device can have both kinds of port without converting between them, a
  table of what each of the 15 device types (and each System purpose) can
  do and where it stops, what modeling, analysis and simulation each
  establish, and three examples to start from (IP, industrial IP, non-IP
  and mixed).
- The release size budget of `dist/netatlas.html` is 6.6 MiB (was
  6.5 MiB), for the Analyze rework.
- **Communication** replaces Trace path and Diagnose communication as one
  workflow (`T`; **Diagnose selected communication**, `Shift+D`, asks
  about the selection): searchable ends — devices, interfaces, exact
  addresses, applications, services, host names — each saying how it
  binds; **Automatic family** (was *Any family*); VRF, family and the
  return direction under Advanced options; **Check communication**. The
  answer comes once (no separate verdict competing with it), then what is
  established, the main blocker, the runtime observation and the paths.
  Layers, blockers, paths, hops (**Why?**) and policy decisions are
  evidence on the right; the first shown is an established blocker, else
  what needs attention, else the main path — never the runtime
  limitation, which is said as a limitation of static analysis. Next
  steps: **Inspect deciding rule**, **Inspect limiting interface**,
  **Prepare modeled test**, **Compare matching observation**, **Prepare
  MTU test**, **Save as requirement…**, **Use in experiment…**.
- **Single-component failures** show separate measures — the saved
  requirements no longer satisfied (now checked per candidate), the
  configured dependencies unavailable, the devices disconnected, the
  relations unavailable — and a status, with explicit values (*None
  affected*, *Checking*, *Not evaluated*, *indeterminate*); the summed
  *structural impact* is no longer shown (the CSV keeps its column and adds
  `requirements_unsatisfied` and `requirements`). A selected row stays
  selected while the check goes on; leaving Resilience pauses the check.
  **Outage impact** is its own mode, its condition the question;
  failure domains are edited in **Define failure domains…** (an explicit
  model edit).
- **Resilience → Outage impact** replaces *Failure scenario*, components
  first: *What stops working, what remains available, and what becomes
  uncertain if these components become unavailable?* Find components in a
  searchable picker (name, ID, type, endpoint; ↑/↓ and Enter; a partial
  name is never picked for you), see them as removable entries, and
  **Analyze impact** — no failure domain, scenario name, saving, YAML,
  simulation or experiment is needed, and nothing in the model changes.
  **Analyze outage impact…** on the diagram selection (Overview, command
  palette) and **Investigate** on a single-component failure prepare the
  same component without analyzing it; with a condition already there
  they offer **Add to the condition** or **Start a new condition with it**.
  A group adds its devices by membership; a saved failure domain is an
  optional shortcut (**Add saved failure set…**) whose components are
  copied, each marked as coming from it. The condition is previewed (how
  many chosen, from which set, how the outage propagates, what is
  compared); more than 64 components, or one no longer in the model, is
  refused with why, never cut off. The answer compares the same
  configured architecture without the outage and keeps apart what was
  assumed unavailable, what follows from it, requirements and
  dependencies newly lost, kept through an alternative, not determinable
  or already broken before; it says when no requirement or dependency
  exists instead of showing zeros, and *No additional modeled effect
  found within the checks performed* instead of *no effect*. Device pairs
  in a scope are traced in slices with **Stop** and their coverage. The
  evidence shows each item without and under the outage; its
  Communication actions say they check the architecture without it.
  **Prepare an experiment…** adds an experiment failing these components
  (one undo step) for what happens over time. The command is
  `analyze.outage` (was `analyze.whatif`).
- **Design review** separates **Findings** (filters by category,
  severity and object; invalid model input apart; findings at one place
  are related, not an established shared cause; *no findings* says which
  checks ran) and **Requirements** (an explicit editor with **Save
  changes** and **Cancel**; an isolation requirement says in its primary
  fields how it must be enforced). Saving a requirement no longer
  evaluates it: results are marked outdated until **Evaluate**.
- **Addressing**: a compact table with the issue filter (**All networks**,
  **Conflicts**, **Overlaps**, **Outside declared networks**); a
  network's or an issue's details in the evidence panel.
- **Focus** is a view aid of every workspace, in its own window (`Shift+F`,
  Analyze → Focus…), no longer a task of Analyze.
- The Analyze menu, the command palette, the manual and the shortcuts
  use the task names in one order. Menu entries that open the workspace
  (and Simulate → Experiments) no longer announce a dialog.
- Changing the source while a simulation runs no longer recomputes the
  result on screen: the next computation reads it.

- **Packet dots take 3–5 s per hop at 1×** (Readable pacing), from the
  hop's modelled traversal: a cable's latency and its frame's serialization
  (the engine's own wire time, counted once), a relation's lane its
  underlay — now each traced cable's own latency and speed, not a count of
  cables at the default — on a log scale of the model's cables, so a WAN
  link shows longer than a LAN cable; a network line, a hub's spokes or a
  bus drawn in two halves take the time of one line; a hop without a
  modelled time takes 4 s. Before: 2–6 s around the typical cable, and a
  long line slower still (70 px a second). That limit now applies to
  Proportional pacing only, so Readable stays within its bounds. The
  seconds are presentation: simulated times, order and outcomes are
  unchanged; pause, the speed, a view switch and Exit behave as before.
- **MQTT conclusions by topic and by what is recorded.** A subscriber's
  leg counts the run's publications on the topics its own filters ask
  for; another topic the broker kept from it is no failure. Publication
  records that age out (the latest 2000 are kept) are counted from their
  run's tally as they had settled; those not settled then are said
  unavailable and keep the whole run from *established*. Stop discards
  unacknowledged QoS 1 publications with the clean session: cancelled.
  The run's state follows the same rule as a send's messages.
- **Comparisons answer the communication asked.** An application's run is
  compared only with a question about its own communication (another
  destination, service, family or VRF is refused, said why); a send carries
  a host-name check only in its family.
- **Evidence stays historical.** A policy link shows the rules of the
  model the diagnosis was made of, the recorded rule marked; a policy
  edited since is said to differ, never shown as the decision. A missing
  route's prerequisite comes from the device's own recorded decision (the
  routes it found unusable then); without it every configured alternative
  is named as related. A session's silence is a cause only when each of
  its messages has its own recorded drop. A lost attempt before a RST or
  ICMP error is listed as contributing.
- **One definition of encapsulation sizes** for the static path MTU, the
  tunnel-MTU check, the MTU suggestions and the simulation's packet lengths
  (the packet inspector, a frame's time on the wire): the outer header of
  the tunnel's family (IPv6: 40), a UDP tunnel's UDP header, each format's
  header, ESP's padding (AES-CBC, HMAC-SHA1-96: exact instead of the worst
  case), the inner Ethernet header of VXLAN and Geneve; OpenVPN and mGRE
  have figures now. Static limits change accordingly (GRE over ESP over
  1500 bytes: 1414 instead of 1403); the simulation's packets grow to
  their real size (they counted 4 bytes per layer, ESP 36, no UDP).
- A tunnel enforces its MTU at run time — written, else what its underlay
  leaves room for — fragmenting IPv4 without DF before encapsulation and
  refusing DF (and IPv6) with Fragmentation Needed / Packet Too Big
  carrying what fits; its head passes on the path MTU it learned of its
  underlay (PMTUD through the tunnel), and TCP over a tunnel announces the
  matching MSS. Models whose TCP crossed a tunnel at 1500 bytes now show
  that PMTUD.
- A frame larger than the MTU written on the receiving end of its cable
  (or on a switch port it leaves by) is dropped there, silently, as the
  static path MTU already counted it: an MTU mismatch is a black hole.
- A tunnel's outer packets are routed in the VRF of its source interface
  (a front-door VRF), as Trace path traces them; IPv6 inside IP-in-IP is
  protocol 41.
- Analyze takes the ends a sender in the simulation takes: a device as the
  source sends from its route's egress interface (not its first address by
  kind, a loopback first), a device as the destination is reached at its
  first interface, loopbacks and container bridges last; the question
  stays shown as asked.
- A host name checked for IPv6 is carried into Send network packets with
  its family (the send asks for AAAA).
- Compare with simulation, application retries and the status of Network
  events read the structured outcomes instead of matching the result's
  words. A difference with the static result says only what the records
  show: a route there later is an observed difference (never "learned
  after the send"), a neighbour that did not answer is no missing route, a
  RST says what its sender recorded.
- **Each layer of a tunnel stack from its own identity**: a relation a
  tunnel is carried over between other addresses (IPsec between WAN
  addresses under GRE between loopbacks, of another family or in another
  VRF) gives its layer its own ends — in the tunnel-MTU check, the path MTU,
  Trace path (the outer packet routed by its outermost layer) and the
  simulation (each header between its ends, keepalives too). The
  tunnel-MTU check takes the stack as Trace path and the simulation do (one
  relation per level).
- One order for a device as an address (an ordinary interface, a loopback,
  a container bridge's), shared by the static check, the applications,
  Send test, health checks and an MQTT client's broker.
- A tunnel interface without an MTU of its own takes what its underlay
  leaves room for in the static path MTU too (it counted as unknown, so
  every tunnel path's MTU was only an upper bound).
- Preparing a send resets what an earlier send left in the form (the
  source interface when none is given, the count, the size, Don't
  fragment, keep open).

### Fixed

- A host name checked for IPv6 never matched its AAAA send: Compare with
  simulation found nothing to compare; and one checked for IPv4 matched
  the IPv6 send of the same name.
- A custom protocol's short background label kept its prefix
  (*CUSTOM:TEL*): it is the protocol's own name (*TEL*).
- A client application's run was compared with a question that asked
  another service or destination.
- Following a policy link after the policy was edited marked the current
  rule with that number as the decision.
- An MQTT subscriber that subscribes to some of a publisher's topics was
  *partial* although it received every publication of its topics; a run
  stopped before it published was *not established* rather than
  cancelled; QoS 1 publications in flight at Stop stayed *waiting for
  PUBACK*.
- A missing route's prerequisite was taken from the first configured
  path, and a session's silence was a cause when its drops merely
  numbered its messages.
- A TCP test's answer recorded no sender, and an ICMP or UDP answer's was
  found by its address alone (another routing context may reuse it): the
  sender comes from the answer itself, with its address.
- An outer packet fragmented on its way was decapsulated fragment by
  fragment, delivering the inner packet more than once: it is reassembled
  first.
- Object links in the Analyze bottom panel (a hop's device, interface,
  cable) did nothing; they select the object.
- Preparing a send no longer writes another value where the form can't
  take the analysis' choice (a lease's placeholder as an address, a
  missing interface): what it could not fill in is said.
- Packets waiting for the same ARP or NDP answer were released in the
  exchange of the test whose request got it: another test's drop was
  noted as that test's, and became its last drop. Each now goes in its
  own exchange.
- An MQTT client took its broker's container bridge address when the
  bridge's interface sorted first; the static check took the broker's
  ordinary interface.
- A tunnel keepalive that waited for the IPsec it rides went without that
  layer once it was up.
- The simulation's tunnel limit took the first of equal-cost underlay next
  hops, not the one the outer flow takes.
- A Security gateway noted a denied flow once: a later test's packet it
  denied left no record.
- Closing the packet inspector opened again from another link returned the
  focus to the first one.

### Known limitations

* The protocol simulation is a teaching and planning model within its
  declared subset, not an emulator or a test of standards compliance: no
  convergence, accuracy or throughput figure is guaranteed. What each
  protocol models is in [docs/SUPPORT.md](docs/SUPPORT.md), the
  simplifications in [docs/LIMITATIONS.md](docs/LIMITATIONS.md).
* Analyze is static: a satisfied communication is feasible in the
  configured model (or a snapshot), not proof that an application
  completes; outage impact does not establish convergence, recovery time,
  transient loss, probability or production availability.
* Non-IP interconnects show connectivity and illustrative data; they do
  not simulate USB, serial, bus or fabric protocols, and Analyze and
  experiments cover the IP side only.
* Which of several devices with an NTP upstream's address a client reaches
  is resolved once, when the simulation is built, not again at run time.
* Stateful policies track IP protocols without ports by address pair and
  protocol number (no GRE keys or ESP SPIs); IPsec NAT traversal is not
  modelled; IGMPv3 / MLDv2 routers send group-specific queries, not
  group-and-source queries.
* An experiment's `start_app` waits for its device to boot, not for its
  links: a message sent before the link-up delay finds no route.
* The automated browser tests run in Chromium-based browsers; Firefox and
  Safari are covered by the manual checks in
  [docs/TESTING.md](docs/TESTING.md) only.

## [0.1.4] - 2026-10-22

NetAtlas 0.1.4 is still one self-contained, offline HTML file
(`dist/netatlas.html`) with no third-party code. It reads and writes YAML
model format 1 (`netatlas: 1`, changed within version 1: see *Upgrading
from 0.1.3*). Its largest additions:

- **Analyze** as an architecture-validation workflow: verdicts with their
  context and coverage, communication checks by application and service,
  allocation-aware addressing, failure domains with service impact and
  what-if checks, saved expectations, and Focus.
- **Experiments**: scripted actions and observations on the simulated
  clock, played in the diagram with only their own traffic shown, a cold
  start, durations with units; **workspaces** for Experiments and Analyze.
- **Applications** on host-capable devices (TCP and UDP request/answer,
  one-way datagrams, MQTT 3.1.1 QoS 0 and 1), **IPv6** hosts, **NTP**
  state and **PTP**; support levels saying what each protocol models.
- **Non-IP interconnects** (USB, serial lines, buses, backplanes,
  fabrics) between opaque ports, with illustrative traffic — connectivity
  drawn and checked, not a simulation of the named technologies; a
  **VME rack** example.
- **Auto-arrange** presets (Default, Compact, Structured with right-angle
  lines) and a one-line **Examples** menu.
- **Readable playback**: a delivery happens once the dot that brings it
  has arrived on screen; TCP flags on every segment's label.
- Release **verification**: required CI checks, a strict browser run, an
  offline check from outside the page, and release assets with checksums
  and provenance.
- Many **correctness fixes** across the Layer 1–4 simulation, the routing
  protocols, TCP, policy, tunnels, multicast, applications and Analyze
  (see *Fixed*).

The simulation remains a teaching and planning model within its declared
subset, not an emulator or a compliance test (see *Known limitations*).

### Upgrading from 0.1.3

NetAtlas is not released for production use yet, so model format 1 still
changes within version 1 (files keep `netatlas: 1`); there is no migration
and no compatibility layer. A file written for 0.1.3 with the earlier keys
gets errors that say what to write instead, and a file with errors still
opens as a draft so it can be fixed in the editor. The built-in examples are
already changed. What to change by hand is in
[Changes since 0.1.3](docs/FORMAT.md#changes-since-013).

- **Changed, not backward compatible:** `ipv4: dhcp` replaces
  `dhcp: true` (`ipv4: static` or nothing for written addresses;
  `dhcp: false` is deleted), and an interface's IPv4 method no longer
  touches its IPv6 addresses; applications are a list,
  `services.applications`, each with its id, name and profile — the single
  `services.application` (a name and ports) is gone. Applications may also
  run on a host-capable Endpoint and a Storage device.
- **New, optional** (a file without them means what it meant): an
  interface's IPv6 method and a router's advertisements, DHCPv6 scopes,
  the `mqtt_broker` and `ptp` services; a routing protocol's `advertise`,
  `default_route`, `redistribute`, `import` and `export` and a device's
  `policy:`; the top-level sections `failure_domains:`, `expectations:`
  (an expectation's `family`, `enforce`, `boundary` and `method`),
  `experiments:`, `views:` and `interconnects:`, with opaque ports
  (`stack: opaque`) and a System's `opaque_transit`; `layout.routing`,
  written by Auto-arrange's Structured option.
- A file that loaded in 0.1.3 can get new consistency findings from checks
  added since; findings never block loading.

### Added

#### Applications, IPv6, MQTT and time synchronization

- **Applications on host-capable devices.** An Endpoint that is a host (a
  PLC, an HMI, a camera, a printer, an IoT device …), a Server, a VM, a
  container, a storage device and a host System run any number of
  applications without changing type; passive devices and a Security
  gateway run none. Profiles: TCP listener and TCP request/response, UDP
  listener, UDP request/response, UDP receiver, periodic one-way UDP
  messages, MQTT client. In the editor each is a collapsed entry (*Name ·
  profile · port or peer*), opened with its basic fields and a closed
  Advanced section; Add application focuses the profile; Duplicate; Remove
  lists the applications that name it first; one undo step each; renames
  follow. Validation: listener conflicts (also with a service's port),
  peers that are missing or can't answer the profile, bind interfaces,
  client identifiers per broker.
- **Traffic profiles in the simulation.** Network events → **Start
  application** starts a client, a periodic sender or an MQTT client; one
  entry per start in Active events with what each message came to. No
  application sends anything unless started (or `start:
  simulation_start`). Request and answer sizes, response delay, timeout and
  retries are modelling defaults unless set; a host name is resolved for the
  application's IP version only, with no fallback to the other family.
- **MQTT 3.1.1.** An `mqtt_broker` service; clients connect, subscribe
  (`+` and `#` filters), publish at QoS 0 or 1 (PUBACK, DUP retry), keep
  alive, reconnect, unsubscribe and disconnect; the broker fans each
  publication out to the matching subscribers; a client identifier in use
  takes the session over. Show MQTT sessions and Show MQTT clients; the
  inspection shows topic, QoS and size, never a payload.
- **IPv6 host configuration.** An interface's `ipv6` method (static, SLAAC,
  DHCPv6, both) and a router interface's explicit `ipv6_ra` (prefixes
  required; flags, DNS servers, lifetimes and interval collapsed under
  Advanced). Simulated: link-local addresses, duplicate address detection,
  Router Solicitations and Advertisements, SLAAC with lifetimes and the
  two-hour rule, default router discovery and expiry, DNS from RDNSS or
  DHCPv6, stateful and stateless DHCPv6 with renewal, rebinding and expiry.
  A DHCP scope of an IPv6 network is a DHCPv6 server and has no gateway.
  Short statuses (*SLAAC address acquired*, *DHCPv6 pending*, *No default
  router*, *Duplicate address*, *Address deprecated*) and Show IPv6
  configuration.
- **What NetAtlas models.** Every protocol, service and application profile
  states its level — *Diagram only*, *Configuration and validation* or
  *Modeled behavior* — and what is and isn't simulated, as a compact,
  keyboard-operable ⓘ disclosure where it is chosen or configured and in
  the simulation's protocol list; user-defined protocols are *Diagram
  only*.
- **NTP state.** A client is unsynchronized (stratum 16) until a usable
  upstream answered, then synchronized at one stratum more, and loses it
  after 8 unanswered polls; Show NTP status separates configured upstreams
  from the source in use and serving time from being synchronized.
- **PTP.** A `ptp` service: IEEE 1588-2008, its Default delay
  request-response profile over UDP/IPv4 multicast, two-step; ordinary,
  boundary and end-to-end transparent clocks; the best master clock
  algorithm from Announces, port states, Sync / Follow_Up / Delay_Req /
  Delay_Resp, residence-time correction, modelled local clocks with offset
  and drift, acquiring / synchronized / holdover / unsynchronized,
  grandmaster failure and recovery, domain and connectivity isolation. A
  compact mark per clock in the diagram and Show PTP clock.
- **Examples.** `private-house.yaml` has a dual-stack Internal network and a
  thermostat with two applications; `ot-network.yaml` the PLC's
  applications, an MQTT broker and a matching and a non-matching
  subscriber; the new `timing-ptp.yaml` two grandmaster candidates, a
  transparent and a boundary clock and receiving clocks.

#### Analyze

- **One meaning for every result.** Every Analyze result says its verdict
  in a mark and words: *Satisfied* / *Reachable within scope*, *Violated* /
  *Blocked*, *Partially*, *Beyond modeled scope*, *Indeterminate* and
  *Unsupported*. A context line says what it was computed on (the
  configured model, or a **simulation snapshot** at a simulated time) and
  its scope; a coverage line says how much was checked where a limit or
  Stop applies; assumptions and limits are under an expansion. After an
  edit a result is marked **Outdated** with **Refresh**; nothing is computed
  again behind the user's back. Exports carry the context, the coverage, the
  version and the assumptions.
- **Simulation snapshots for analysis.** While a simulation runs, Trace
  path, the Addressing overview and Design checks evaluate a frozen
  snapshot of it (by default; the configured model can be chosen): its DHCP
  leases, SLAAC and DHCPv6 addresses with their state, what is up and what
  was learned. The snapshot never changes after it was taken. Single points
  of failure evaluates the configured model only, and says so.
- **Communication checks in Trace path.** An end may be an application
  (`plc/registers`), a client application (`hmi/poll`: its configured peer
  or broker is checked), or a device's service (`core/dns`, `ntp1/ntp`). The
  result separates addresses, name resolution (by the model's DNS servers;
  the query is a leg of its own), the network path over every evaluated
  equal-cost path ("3 evaluated paths reach …, 1 stops at fw2"), the policy
  decision, the destination listener (on the address the traffic arrives
  at: a listener bound to another interface does not take it) and runtime
  behaviour (never established statically). An MQTT client's leg ends at the
  broker; each subscriber is a leg of its own. The effective ends are shown,
  with another address to choose where an end has several. **Why?** opens a
  hop's decision evidence: the lookup, the route that won and why, the
  routes that lost, the layer-2 way, the policy, a translation, the tunnel,
  the stop. The return direction is reverse routing and path symmetry, said
  apart from a session, which is not evaluated. **Prepare in simulation**
  fills Network events with the same exchange, unsent.
- **Allocation-aware addressing.** Each address of a network is counted
  once, as configured, reserved (DHCP reservations, a scope's gateway, a
  gateway routes name), acquired (in a snapshot), in a DHCP pool, in nested
  networks, or unallocated. Host use and prefix allocation are shown apart.
  Suggestions (the next unallocated address, the Edit tab's Next free) are
  never in a pool, reserved or used in the same address space, and are
  called *unallocated in model*. Members say how they are obtained; DHCP and
  IPv6 autoconfiguration clients are listed as configured intent. Duplicates
  are judged in the scope the model establishes: link-local addresses on
  their segment, others in a VRF and a connected part of the architecture;
  reuse in separate parts is listed apart, an unknown scope is a possible
  conflict. The CSV has the allocation by state and the context.
- **Service impact and what if.** Single points of failure checks every
  candidate's **service impact** progressively (cancellable, with its
  coverage): the configured dependencies that become unavailable (application
  peers, MQTT brokers, DNS, DHCP, timing sources, syslog, AAA). The former
  impact is now called **Structural impact** (an object count). **What if…**
  fails a failure domain or a few components together and compares with the
  same baseline: unavailable, through an alternative, degraded, cannot be
  determined, the saved expectations before and after, and optionally the
  device pairs of a bounded scope with their coverage. Losing a DHCP server
  stops new assignments, not existing leases.
- **Failure domains** (`failure_domains:`): racks, rooms, sites, shared
  power, conduits and providers by explicit membership (devices, cables,
  relations, groups), added and edited in the Single points of failure
  window.
- **Saved expectations** (`expectations:`) and **Analyze → Design checks…**:
  requirements kept with the model (must be available, must be blocked,
  also after a failure condition; a dependency must be viable; a
  timing-source path must exist), evaluated statically with the actual
  reason (a block by policy is told apart from a missing route), grouped by
  a shared stop point, with the findings where they stop. The consistency
  findings are shown there by kind (contradiction, missing information,
  potential risk) with consequence, evidence and next step, grouped by the
  field they share. Renames update the expectations; deleting an object
  they name lists them first.
- **Contextual Focus**: the members of a VLAN, the dependencies of a
  device's applications and services, a multicast group's configured
  distribution, a timing domain — configured structure, not proof of
  reachability.
- The examples `private-house`, `enterprise-wan`, `ot-network` and
  `timing-ptp` have saved expectations and failure domains.

#### Analysis integration

- **Communication identity across Analyze and Simulate.** Trace path's
  result names what it chose (source interface, family, destination,
  port); **Send in simulation** carries exactly that, says what is not
  carried, and stops when a reference went stale. **Compare with
  simulation** sets the static result beside a run and explains a
  difference from recorded state only (a route not there when sent, too
  big, membership, an end unavailable). **Save as expectation** keeps the
  fields; expectations have an address `family`.
- **Isolation that is enforced.** A blocked expectation may require how:
  `enforce: unreachable`, `policy` (an evaluated policy's denial on every
  path) or `boundary` (a named device's). A missing route or listener is
  no isolation, partial ECMP is none.
- **NTP and PTP chosen explicitly.** A timing expectation names its
  `method` (`ptp`, `ntp`, `either`); NTP source chains to a modeled
  reference, with cycles, external upstreams and an upstream that a
  failure takes down said apart; snapshots add the synchronization the
  simulation observed. Accuracy is never claimed.
- **Path MTU** over every evaluated path and branch and the way back, with
  nested encapsulation and the limiting component; **Test path MTU**
  prefills a send of that size with DF.
- **Routing policy** (a bounded subset): `advertise`, `default_route`,
  `redistribute`, ordered `import`/`export` rules with prefixes, ge/le
  and peers, BGP local preference and AS-path prepending — one routing
  computation for Analyze and Simulate, with each route's origin and the
  rules it passed.
- **Network policy:** one ordered rule engine (`policy:` on routers,
  Layer 3 switches and firewalls: zones, objects, ports, stateful or
  stateless) for Trace path, the communication checks and the simulation;
  a transparent firewall's policy now applies to what it bridges.
- **Capacity under failure:** What if compares the stated traffic (demands,
  applications with an interval) with the stated capacity before and after
  the failure, without assuming how multipath spreads.
- **Saved experiments** (`experiments:`, Simulate → Experiments…): a short
  declarative sequence of actions and observations, run on demand from a
  clean start on scenario time — repeatable, stoppable, compared with the
  previous run, copied as text. Trace path's **Use in experiment…** adds
  one.
- **Execution scopes** in Start simulation: the entire model (the
  default), the traced communication, a device's dependency slice, a group,
  a VLAN or a failure domain. A scope runs only its devices (and says what
  it added to run faithfully); the others are marked **Not run**, traffic
  towards them is logged where it leaves the scope. The panel counts what
  runs and what does not, and suggests a smaller scope when the
  simulation stays behind its rate.
- **Larger models:** **Saved views** (`views:`, Find → Saved views…: the
  diagram, focus, filters, collapsed groups and zoom); **collapsed groups**
  drawn as one box with their connections out of it; **Applications,
  VLANs and VRFs…** with a contextual Focus (VRF is new); **Bulk edit
  ports…** with a preview and one undo step.
- **What NetAtlas models**, one catalog for the manual and
  [docs/SUPPORT.md](docs/SUPPORT.md) (generated, checked by
  `npm run check:dist`); LIMITATIONS is ordered by area.
- The public examples show each representative architecture's workflow:
  private house (views), campus (policy, alternative DHCP), WAN
  (default-only and prefix filters, path MTU), data center (surviving
  capacity), OT (a repeatable outage experiment), timing (NTP and PTP
  apart).

#### Workspaces

- **Experiments workspace.** Simulate → Experiments… opens a workspace
  in place of the Objects list and the Inspector. On the left are the
  experiments and the selected one's name, duration, start (freshly booted
  or **settled**) and **scope** (the entire model, a group, a VLAN, a
  failure domain or a device's dependency slice), with its coverage. Below
  them is the sequence, as readable entries marked ✓ (configured) or ⚠
  (what is missing), with shortcuts for the diagram's selection. On the
  right is the selected step: what it does or observes, **when** (after
  the start, or after an earlier action is *submitted*), its target and
  fields, and for an observation its expectation, window and the meaning
  of each verdict. At the bottom are Run, Stop, Reset results, Compare and
  Copy, the plan before a run, the progress, each action submitted or
  refused, the verdicts, the events and the comparison. The diagram marks
  the targets and, after a run, the verdicts.
- **New experiment steps:** `start_stream` / `stop_stream` (multicast on
  scenario time), `after` and `within` on steps, observations of a
  receiver's multicast (`receive`), and of the model's own saved
  expectations (`expectations`) on the run's state. Only implemented
  observations are offered.
- **Analyze workspace.** Every Analyze entry opens one workspace: the
  tools, scope and request on the left, the evidence of what you select on
  the right, verdicts, tables, coverage and exports at the bottom, and
  highlighting in the diagram. A banner names the tool and what it reads,
  with **Exit Analyze**. Analyze is marked in the menu bar, and the regions
  have accessible names.
- **One workspace lifecycle** shared by Edit, Simulate, Experiments and
  Analyze: one at a time. Ending running work asks first. Analyze over a
  running simulation pauses it, reads a snapshot, and resumes it on exit.
  Exit restores the editing panels, the tab and the selection, and clears
  the overlays. `Esc` in a panel never leaves a workspace.
- An example experiment in `ot-network.yaml` uses `after` and an
  observation window.

#### Experiments played in the diagram

- **Experiments play in the diagram.** Run plays a run with the
  simulation's own pacing, dots, labels, hit areas and packet inspector,
  and shows only the experiment's traffic: its actions' messages and what
  they cause, plus its devices' prerequisites (a host's DHCP, DNS, address
  resolution, router discovery; a receiver's LAN's IGMP / MLD queries; the
  sessions or clocks an observation reads). The rest of the network runs,
  hidden. It never holds the run back and never makes its display wait.
  - **Playback controls:** Pause, the speed and **Skip to result** (the
    same result, at once).
  - **Diagram:** device states show Powered off → Booting → Operational,
    and the action in progress is outlined.
  - **Status lines** say what the run waits for (booting, DHCP, a
    neighbor, a session, a receiver's delivery).
  - **Results while it plays:** the bottom panel shows them as they come
    in.
  - **Before a run,** a short summary (start, duration, actions,
    observations, scope) and what is missing.
- **Cold start — boot all devices:** every device with a power lifecycle
  starts off and boots as it normally does.
  - A VM boots after its host; a container starts by its restart policy.
  - Cables, patch panels, TAPs and external networks have no lifecycle
    and are not powered.
  - Boot time counts as experiment time.
  - An action whose device is still coming up **waits** for it (the run
    says so and for how long), or is **timed out**.
- **Numeric durations with sec / min / hours.** Every experiment duration
  is a number and a unit: length, settling time, delay, window, interval
  and the new **For**.
  - Changing the unit converts the number and keeps the duration.
  - Only a valid number you enter is written, in a canonical form.
  - A unit choice changes nothing in the model.
- **For:** an action that lasts (fail, shut, power off, flap, stream,
  application) is undone after that long.
- **New observations, read from state the simulation keeps:**
  - an address acquired (DHCPv4 with its binding time, SLAAC, DHCPv6);
  - a neighbor resolved (ARP / neighbor table);
  - a route available;
  - a protocol session established (with a peer);
  - a timing state (PTP or NTP synchronized: a state, never an accuracy);
  - an MQTT publication delivered to a subscriber (on a topic, at least N);
  - a reception with a minimum count;
  - a device that is operational or booting.

  A state reports whether it was *already so* when its window opened or
  *reached* at a named moment.
- **Targets and their dependencies:** an execution scope that runs what the
  steps name with what it needs.
- **Examples:**
  - `private-house.yaml`: a cold start (the TV gets an address and reaches
    the thermostat) and a multicast join / stream / leave;
  - `ot-network.yaml`: an MQTT dashboard receiving the PLC's temperatures.

#### Non-IP interconnects

- **Opaque ports** (`stack: opaque`): ports without a network stack — no
  address, VLAN, MAC or protocol of the IP side, and never a cable or
  relation end.
- **Interconnects** (`interconnects:`): `point_to_point` or `shared` (a bus
  or backplane), a technology and version as text (with suggestions), an
  optional application protocol and connector, `peer` or
  `controller_target` access, and per endpoint a role (Controller, Target,
  Controller and target, Peer, Monitor), a data direction (`both`, `send`,
  `receive`; never taken from the order) and a system-controller mark.
  Separate interconnects never join; a **System** passes data only between
  the ports of an explicit `opaque_transit` group, of one technology —
  nothing converts. Validation explains every refused role, direction,
  port and group.
- **The physical view** draws them: dashed lines labelled with technology
  and direction (*USB 2.0 ↔*, *RS-232 →*), movable bus bars with a tap
  and role badge per attachment, diamond opaque ports, and a Non-IP legend;
  **IP** / **Non-IP** switches in the toolbar show either side or both. The
  logical view never shows them. The editor edits them (endpoints,
  roles, transit groups; renames follow); Find reaches them by technology,
  protocol or port.
- **Send illustrative data** (Network events): abstract data from an
  initiator, a source to recipients, with count, interval and size, along
  the modelled connections only, one way, without a reply or a header; its
  dots on the lines and taps, and the inspector's notice *Illustrative
  traffic — protocol behaviour not simulated*. **Non-IP failures**: an
  interconnect, an attachment or an opaque port, each restored from Active
  events. Results say *delivered along the modelled connection* or where
  and why the data stopped.

#### Interconnect traffic; transit editing

- **`traffic:` on an interconnect**: illustrative data that runs with the
  simulation (an initiator, a data source, recipients, an interval, a
  count, a size), drawn every time as the scenario's, shown or hidden as
  **Non-IP data** in the setup's list — which the model's illustrative
  dots needed: before, they were never drawn. Format stays `netatlas: 1`.
- **A System's transit groups in the Edit tab**: added, edited (its opaque
  ports only), removed, with undo and renames.

#### VME rack example; the Examples menu

- **`vme-rack.yaml`**, a public example of non-IP interconnects as a system
  uses them: a VME64x crate whose CPUs (one the system controller), ADC,
  digital I/O and MIL-STD-1553 boards share the VMEbus backplane, the 1553
  bus to two remote terminals and a bus monitor, RS-232 console lines to a
  console server, and Ethernet only for the operators.
- **File → Examples lists each example on one line.** The menu's
  *open · modified* state shared a class with the Experiments panel, whose
  rule widened the empty state and wrapped every name onto a second line;
  it has its own class now, and a long name ends with an ellipsis.

#### CI and release verification

- **CI on every pull request into `dev` or `main`** and every push to them
  (`.github/workflows/ci.yml`), one stable check per job: *Source and
  generated files*, *Model and analysis tests*, *Compatibility* (Node 22 on
  Linux, Node 24 on Windows), *Browser regression tests*, *Public artifact*,
  *Viewport checks*, *Workflow lint* and *Release PR source* (a pull request
  into `main` must come from `dev`). A newer push cancels a pull request's
  older run; runs on `dev` and `main` are never cancelled.
- **Committed artifacts are checked before anything regenerates them.**
  `npm run check:dist` writes nothing and now also covers the test
  fixtures; `npm run check:repro` then builds twice and fails if the builds
  differ or a committed file changed. Each failure names the command that
  regenerates the file; CI never commits a repair.
- **Test suites** (`scripts/run-tests.mjs`): `unit`, `browser`, `public` and
  `viewport`, every test file in exactly one, run as `npm run test:<suite>`;
  `npm test` runs all four and `npm run verify` everything CI checks.
  Browser suites run two files at a time. Each file's log, the results and
  the environment (Node, OS, commit, browser version) are written to
  `test-results/`.
- **Strict browser runs:** with `--strict` (CI), a missing browser or a
  skipped browser test fails; locally they are still skipped with a
  warning. CI installs Chrome for Testing at an exact version.
  `NETATLAS_BROWSER=none` tries the behaviour without a browser.
- **Failure evidence:** browser pages record console errors and exceptions
  and a last screenshot, the self-tests their full results; kept for failed
  files only and uploaded by CI for 7 days.
- **The offline contract, observed from outside** (`test/offline.test.mjs`):
  every request of the shipped page through its workflows in both themes,
  with a control that proves the observation sees an external request.
- **Release package check** (`npm run release:check`): no test-only module
  or internal example, one inline script, the strict CSP, the version, the
  size budget (6.5 MiB). `npm run release:prepare` writes `netatlas.html`,
  `SHA256SUMS`, `provenance.json` and the release notes to `release/`.
- **Release workflow** (`.github/workflows/release.yml`), started by hand
  for an existing tag: checks the tag, the version and the CHANGELOG
  section, verifies and tests, attests the build provenance and attaches
  the assets to a draft release after the `release` environment's
  approval. It never creates a tag, never publishes, never replaces a
  differing asset.
- **Security and maintenance:** CodeQL and a dependency review
  (`.github/workflows/security.yml`, advisory), actionlint and zizmor on
  the workflows, rules for the workflows in `test/workflows.test.mjs`
  (read-only default token, SHA-pinned actions, no expressions in shell
  scripts), monthly grouped Dependabot updates into `dev` without
  auto-merge.
- **An optional pre-push hook** (`.githooks/pre-push`), enabled by hand.
- **Proposed repository settings**: a ruleset with the required checks, the
  `release` environment, an optional ruleset for release tags
  (`docs/rulesets/`), and the applied state as read on 2026-10-19
  (docs/REPOSITORY-SETTINGS.md).

### Changed

#### Documentation

- **The README is a short landing page** (what NetAtlas is, four
  screenshots, getting started); the detail moved to the User Manual and
  to [docs/LIMITATIONS.md](docs/LIMITATIONS.md) and
  [docs/TESTING.md](docs/TESTING.md). [docs/SUPPORT.md](docs/SUPPORT.md)
  is generated from the support catalog and says what NetAtlas models for
  each protocol, analysis and simulated behaviour.

#### Auto-arrange

- **Structured replaces Spacious.** It puts each group's devices in the
  rows of the physical Default layout (in both views; networks and hubs of
  the logical view in a row under the highest row they connect), aligns
  every device with what it is connected to on a 10 px grid, leaves a lane
  between rows for every line that bends there, and draws every cable and
  relation (and membership and next-hop line) with **horizontal and
  vertical segments and right-angle bends only**, around boxes, ports and
  end labels; lines that share a corridor run side by side, ends stay at
  their interfaces, tunnels keep what they carry inside them.
- **Its routing is part of the model:** `layout.routing: {physical:
  orthogonal}` (or `logical`), written with the positions in one undo step
  and removed by Default, Compact and Remove stored positions. A device
  moved afterwards has its lines routed again at right angles and nothing
  else moves; the status says the lines keep Structured's right angles. The
  screen, the SVG and PNG export and a reloaded file show the same lines. A
  filtered view follows the document's routing until it is arranged itself.
  The format version stays 1: the key is optional and new
  ([docs/FORMAT.md](docs/FORMAT.md#layout-diagram-positions), which now
  describes the whole `layout` section).
- **Compact packs instead of only shrinking.** Group by group it tries the
  Default rows with the slack taken out, leaf rows (the clients under a
  switch) folded, and unconnected groups and parts side by side, and keeps
  the smallest that adds no more than a crossing or two and (logical view)
  doesn't send more lines through boxes; a device never comes to stand
  beside what it is cabled to above it. Sizes and port-label room are taken
  from the result itself. It is never larger than Default: where Default is
  already tight, Compact gives the same positions. Typical drawn pictures
  are 14–25 % smaller in the physical view and 30–55 % in the logical view.
- **Default is unchanged** — its positions and drawn scenes are compared
  with a snapshot of every example on every test run — and it stays the
  preset unless another one is chosen.
- The buttons' hover texts and the command palette say what each option
  does (and find them by words like *grid*, *orthogonal*, *tight*); in a
  very narrow toolbar the three buttons are only as wide as their names.

#### Readable playback waits for the dots

- **A delivery waits for its dot.** In Readable and Proportional pacing the
  simulation stops before a delivery whose dot is still on its way on
  screen and processes it, at its own simulated time, once the dot has
  arrived: ARP is resolved, a TCP connection established, a switch's
  member port learned when the message that does it visibly arrives, and
  what it causes (the answer, the next hop, the packet that waited) starts
  from there. Before, the simulated clock ran at its rate and the dots
  followed, so state changes and dependent traffic appeared while their
  causes were still on their way. Per hop, never per conversation:
  everything already on its way keeps moving, so independent exchanges are
  on screen together. Nothing is reordered: the waiting delivery and
  everything after it wait (the engine's `hold`, asked event by event).
  Network delays, protocol timers, application intervals and retries still
  use simulated time; the same actions at the same scenario times give the
  same events, connections and outcomes in every pacing, at every speed,
  with every filter (tested). Real time pacing is the overview and waits
  for nothing; headless runs, runTo and an experiment's result never wait.
- **The steady state is cable activity.** A kind of the scenario's message
  drawn once (an ARP request, a DHCP Discover, a TCP handshake, a Hello) is
  a lit cable the next times, not waited for, until the next Network event
  makes the scenario news again; the startup is shown one of each kind,
  then the simulation runs at its rate. A multicast stream stays a flow,
  with one datagram after each join or leave shown hop by hop. Your own
  Network events, their prerequisites and the message you follow are
  always shown in detail. Cable activity now counts as something on screen
  for idle skipping.
- **Control changes** (the view, the protocols or senders shown, the
  pacing) remove the dots of what was delivered meanwhile instead of
  letting them travel behind the tables; nothing is resubmitted or
  reordered. **Step** processes the next delivery on screen and what it
  causes at once, nothing later.
- The pacing text says what the simulation waits for: *waiting for packet
  arrival*, with *neighbor resolution*, *establishing TCP*, *retransmitting
  SYN* or *membership report in transit* where the held packet says so.

#### TCP flags on packet labels

- **Every TCP segment's label names its flags**, from its own header, in
  one notation: the letters S, F, R, P, A, U, E, C in that order, in
  brackets — *TCP [S] → 10.0.2.10:80*, *TCP [S,A]*, *TCP [A]*,
  *TCP [P,A] · 120 B*, *TCP [F,A]*, *TCP [R]*; *[]* for none. A protocol
  over TCP keeps its name: *BGP OPEN [P,A]*, *MQTT PUBLISH [P,A]*,
  *BGP TCP [S,A]* for its connection's own segments. The log, the packet
  inspector (the flags with their names) and the grey background labels
  use the same notation; the help explains it.
- **The handshake shows in both views.** A relation's TCP segments (its
  handshake, its acknowledgments, its messages) are drawn along the
  relation in the logical view, one dot per segment sent; a logical dot
  opens its inspector too. A drawn handshake is drawn whole in a busy
  model (its SYN-ACK and ACK are never turned into cable activity behind
  its SYN); Follow message tells two connections between the same hosts
  apart by their ports.

#### Experiments played

- An application started by an experiment tags its messages as the
  experiment's traffic. It still runs on scenario time.
- Experiments keep `netatlas: 1`. New keys: `start`, `for`, `family`,
  `protocol`, `topic`, `min`, and `scope: targets`.

#### VME rack example

- **vme-rack.yaml** shows every interconnect configuration — a VMEbus
  backplane, an overlay SRIO fabric through a switch card, MIL-STD-1553
  with a monitor, a CAN bus of peers, RS-232 both ways and one way, USB —
  each carrying data while the simulation runs, and the Ethernet side
  runs applications (a telemetry poll, console sessions, syslog): before,
  only gratuitous ARP was shown.

- **vme-rack.yaml** has a VME Layer 2/3 Ethernet switch board (a
  fictional model of a kind several vendors build): a target on the
  VMEbus that gives every board its IP connection over the backplane and
  routes the crate to the operators' LAN.

#### CI and release verification

- **Node.js 22 or later** is required to build and test (`engines`); CI and
  releases use Node 24 (`.nvmrc`). Node 18 and 20 are no longer supported.
- `npm run typecheck` no longer regenerates the embedded examples first: it
  checks the committed source as it is.
- The released application's own self-test moved from
  `test/browser.test.mjs` to `test/public-artifact.test.mjs`.
- `npm test` no longer runs `node --test test/`, which on newer Node
  versions also runs the helper modules as tests.
- The record of Ruleset A now says what is applied: *Require approval of
  the most recent reviewable push* is off.

### Fixed

#### Applications, MQTT, policy, tunnels, multicast and RIPng

- **Applications** that start with the simulation wait for a booting
  device (cold start, power-on, a guest's host) and start once it is up;
  a run going on no longer drops out of the history after 200 later
  runs; outcomes are counted per original message across retries that
  could not be sent; Stop works while the last message is on its way.
- **MQTT**: a periodic publisher keeps publishing after its connection
  recovers (broker restart, cable, power cycle); a client whose first
  attempt fails at once tries again; packet identifiers stay within
  1–65535, wrap and skip those in flight; strings are sized in UTF-8
  bytes.
- **Policy**: a stateful policy keeps IP protocols without ports apart by
  their number; Fragmentation Needed and Packet Too Big about an echo
  pass a stateful firewall.
- **Tunnels**: WireGuard and the other session tunnels on tunnel
  interfaces come up (their packets go between the outer ends, with the
  protocol's own outer header); the path tracer decides a UDP tunnel's
  outer packet by its port and evaluates every underlay alternative.
- **TCP**: a connection whose SYN could not leave is not retransmitted.
- **IGMPv3 / MLDv2**: a member of every source beside members of named
  sources gets every source; a member leaving or a source expiring no
  longer ends the group. IPv6 multicast streams are routed (they went
  from a link-local address).
- **RIPng** uses UDP 521, link-local sources and hop count 255, checked on
  input.

#### IKEv2, policy owners, IP protocols without ports, EIGRP, cold start, first-hop redundancy

- **IKEv2**: an IKE SA rekey whose response was lost no longer fails — the
  old SA keeps its responder state until its Delete (a retransmitted
  request answered from the kept response, a DPD on its way answered);
  what waited behind the rekey goes in the new SA.
- **Policy owners**: a router on the way that has the destination's
  address only in another VRF is not its owner; the packet's own next hop
  decides among gateways that share an interface.
- **Written policies** decide GRE, ESP and the other IP protocols without
  ports too (a default deny no longer lets them through); the path tracer
  applies the rules to a tunnel's outer packet.
- **EIGRP**: an ACK of an earlier adjacency no longer acknowledges a new
  init Update; a neighbour's restart settles (the init that reset the
  adjacency is not kept for the new one: the two routers no longer reset
  each other without end, at one instant).
- **A cold start** has no learned route before its adjacency (resolving an
  NTP upstream's owner had seeded the routers' first tables).
- **First-hop redundancy**: each group takes its own relation's
  attributes. **IGMPv3 / MLDv2**: a BLOCK of unknown sources changes
  nothing.

#### First-hop redundancy, NTP, policy ownership, OSPF and the audited protocols

- **First-hop redundancy.** Routers whose LAN interfaces are in VRFs of
  different names did not recognize each other (two Masters, two holders);
  a group is now what the protocol carries. A VRRP Backup with an equal
  priority and a higher address took over an established Master, and a
  higher-priority one at its first advertisement: VRRP preempts by its
  master down timer now (RFC 5798 §6.4.2). GLBP's text said TTL 1 for
  packets sent with 255; IPv6 VRRP is sent from the link-local address;
  HSRP in IPv6 and above group 255 is version 2.
- **NTP.** A client synchronized "to 192.0.2.1" after exchanging NTP with
  10.0.0.1: an upstream is an address now, asked exactly and answered by
  that association only. A source silent for 8 polls could hang the
  simulation (a check re-armed at one instant); experiment observations
  read the NTP state itself; a reboot synchronizes within seconds.
- **Policy owners** several hops away followed the first interface of a
  router with the address (the outcome depended on the order of its
  interfaces); equal-cost next hops to different owners give none; a
  written rule base decides the packets of relations through a firewall;
  a path ending at another holder of the address does not reach the
  destination asked for.
- **OSPF** ignored DBDs RFC 2328 §10.6 treats as a sequence mismatch.
- **Routing and sessions** (the audit): EIGRP's init Update is reliable;
  IS-IS detects one-way adjacencies and repairs its database by periodic
  CSNPs; RIP asks for its neighbours' tables after a reboot; BFD sends one
  stream, slowly while not Up, and its Down reaches its own clients only;
  BGP's passive side sends its OPEN at once; the UDP ports between peers
  (IKE, LDP, RIP, BFD …) and BFD's TTL 255.
- **LACP** follows its partner's timeout and stops distributing when the
  partner is out of sync. **IKEv2** drops delayed requests of an
  established SA, restarts message IDs after a rekey, runs DPD every
  interval, and the responder rekeys too.
- **Multicast and PTP.** IGMPv3 / MLDv2 joins are state-change records and
  routers keep sources apart; the RP prunes (S,G) after the switchover; a
  PTP foreign master is forgotten on time.
- **Transport and host services.** TCP's retransmission timeout follows
  the round trip (RFC 6298); a test's connection ends with it; DNS follows
  a CNAME into another zone and a host without DNS refuses a query;
  DHCPv6 caps its Request retransmission; NDP's unsolicited NA no longer
  confirms an entry; nothing a server scheduled before a power cycle is
  sent after it.
- **Capacity** traced an application client from its loopback; it follows
  the address the client sends from.

#### Policy identity across VRFs, non-IP traffic, capacity and playback

- **Overlapping addresses in two VRFs.** A rule permitting srvR permitted
  traffic to srvB with the same address in another VRF (the simulation),
  and the path tracer followed an address's first holder in the model
  (it could not reach the other VRF's device). The owner of an address is
  now the device the traffic reaches — the holder on the segment a hop
  reaches, the firewall's routes in the simulation; with several holders
  and none known, a rule naming one decides nothing.
- **Undecided policy decisions** are carried as what they lack (the
  source, the service, a runtime identity) into the communication check:
  a rule depending on a DHCP host's address showed "Permitted"; it is
  indeterminate now. A TCP/80 rule no longer makes a UDP/53 flow
  undecided.
- **Compare with simulation** took a send from another address of the
  source interface as the evidence of a check from an exact address. It
  needs a send that left from that address (recorded when sent); the
  handoff says an interface is not an address.
- **Renaming a device or an opaque port** left an interconnect's
  `traffic:` naming the old one (the model invalid). Its initiator,
  source and recipients follow now, in one undo step, and deleting
  reports them.
- **Execution scopes** kept a transfer to a recipient outside the scope
  (it failed at runtime). A transfer is kept only where its ends and
  every transit device are inside, said in the scope's caveats.
- **Capacity** traced an application's transfer to its peer device's
  default address: a listener bound to a slow management interface
  "fit" on the fast data cable, an IPv6 application went over IPv4. It
  follows the application's resolved ends now.
- **Playback at its end.** A moment exactly at an experiment's end that
  a frame's budget ended partway was never finished: the run never
  ended (a regression within this release).

#### Playback and simulation

- **Only a dot the diagram draws holds the simulation.** A delivery waited
  for its dot even when the dot's track was filtered out, inside a
  collapsed group or switched off by IP / Non-IP — the simulation waited
  for something not drawn. It waits only while the scene has the track;
  when the track comes back, what was delivered meanwhile is not drawn as
  on its way.
- **Failures and recovery make the scenario news again.** The steady state
  started afresh only with an entry of Active events: a failure or
  restore, a power change, a shut or no shut from the diagram's menus left
  the recovery traffic summarized. Every successful change from outside
  counts now (flapping you started and its transitions too; not the
  model's own flapping, not packets).
- **Equal simulated times.** A delivery processed at the engine's own time
  could stay drawn as travelling towards it after a change of view, filter
  or pacing. Each flight now knows whether its delivery is pending or
  processed.
- **A moment of very many events** no longer runs in one frame: the frame
  budget holds within it, in order.
- **A broadcast's source interface** follows the VRF asked for, a usable
  address and an interface that is up (it could leave by another VRF's
  interface that sorted first).

#### Analyze

- **The family asked for is the one evaluated.** An IPv6 check between
  dual-stack devices traced IPv4, and one to an IPv4-only host came out
  reachable over IPv4. Both ends are now in the family asked for, or the
  check says the family is missing; identity, saved expectation and
  prefill keep it (a host name can't carry IPv6 into Send network packets,
  and the handoff says so).
- **Policy rules and effective addresses.** A rule naming a device or
  interface matched its written addresses only: a DHCP or SLAAC host was
  never the device its rule named (dropped in the simulation, "denied" in
  a snapshot), and an address two VRFs both have matched either host. A
  device is its effective addresses now (acquired ones in the simulation
  and a snapshot), checked against the address's owner when known; in the
  configured model a rule that depends on a runtime address is undecided.
- **Compare with simulation** took any send from the source device to the
  destination as the check's evidence — another source interface, the
  destination's other address, another family. It takes only a send with
  the check's whole identity, and while messages are on their way or still
  to be sent the comparison is provisional, never "They agree".
- **Capacity**: one MQTT publication per topic (a subscriber each matching
  publication once); a client's answers at its responder's size (not
  always the default); a written zero is zero; a single flow limited by
  the aggregate's members that are up; each direction of a full-duplex
  cable its own budget.
- **NTP chains** must be feasible: a reference's stratum plus the hops to
  the client at most 15 (a stratum-15 upstream, or three hops below a
  stratum-13 reference, is not a valid source chain); the best feasible
  alternative is taken.

- The path tracer ignored a firewall's `allow:` list (it read the wrong key);
  it now permits what the simulation permits.
- A trace's headline was the first equal-cost path's; a path that left the
  model or ended in a network without the destination was marked as
  reached. Both are now judged over every evaluated path.
- During a simulation, Trace path used only what was failed; it now uses a
  snapshot with the leased and autoconfigured addresses.
- The next free address could be in a DHCP pool, a reservation, a scope's
  gateway, or an address another VRF's member uses on the same segment.
- Duplicate addresses were reported across disconnected parts of a model
  and for link-local addresses on different links.
- Pairwise reachability after a failure checked the first 40 devices by id;
  it now checks a scope, relevant endpoints first, and reports its coverage.
- The empty single-points list claimed that nothing could fail; it now
  says what was checked.

#### Analysis integration

- VLAN-scoped segments: DHCP, PTP and link-local conflicts no longer leak
  across isolated VLANs on one switch; the analyses and the simulation use
  one broadcast-domain definition.
- A route alone no longer makes a DHCP relay target a provider; a failing
  first relay no longer hides a working second one; DHCPv6 is a
  dependency of its own.
- What if now compares blocked expectations too (a failure that exposes a
  forbidden path), and an end that the failure takes down leaves an
  isolation "not exercised" instead of proven.
- A reachable NTP cycle was accepted as a source chain; an NTP upstream on
  a failed device read as "beyond the model".
- The path tracer ignored a transparent firewall's policy.
- The documentation contradicted itself on DHCPv6 support.
- An experiment's application started on real time and never ran on
  scenario time; an MQTT client's delivery is read from its own counts.

#### Workspaces

- **The simulation's cable-activity line and label jumped** between the
  two sides of a cable, about every half second. The activity took the
  direction of the oldest hop in its window, and the lanes are
  directional. The line now uses the cable's canonical geometry, and the
  label keeps its side until the geometry changes. It stays stable through
  pause and resume, pan and zoom, theme changes and redraws.
- **An experiment step's new action or observation was not kept.** An
  incomplete step was an error and was dropped from the model, so the
  editor redrew without it. Drafts are now kept with what they miss (a
  warning). They stay editable and can't run until complete. Every change
  is one undo step and survives navigation, saving and reloading.
- **Design checks after loading another model** showed the old model's
  verdicts. Loading or replacing a model now clears results, pending work
  (a single-points-of-failure check, an experiment run), snapshots and
  selections, and late callbacks of the old model are ignored. An edit
  still marks a result **Outdated** instead.
- An experiment run reported its sequence finishing as if it were a
  result. Only observations give verdicts now, and Stop and Reset cancel
  the work.

#### Non-IP interconnects

- **Route discovery** checked a way's rules only on arriving at the
  recipient, so an invalid hop sorted first ended the search though a
  valid way existed. Hops are checked before they are taken.
- **A failure while data is on its way** (an interconnect, an attachment,
  a port, a device) let the hop arrive "delivered", even when restored
  before its end. It stops there now, its dot lost where it is.
- **Retention**: every series, transfer and inspector row was kept for
  good. A series keeps its last transfers and counts; finished ones are
  released; the rows go with the dots.

#### TCP connection attempts

- **A connection attempt its application gave up on is abandoned.** When a
  test's or an application's response timeout ran out while its
  connection was still in SYN_SENT, the connection stayed and retransmitted
  its SYN for the whole SYN-retry budget (about two minutes) beside every
  newer attempt: up to 20 half-open connections on one host of the
  examples, many apparent connections on screen. The application closing
  its socket now deletes the attempt (RFC 9293 §3.10.4). An audit of the
  examples (connections counted where the transport creates them): every
  other connection is configured — endpoint test traffic every 10 s per
  target, a load balancer's health checks every 2 s, a proxy's upstream
  connection per request, one per BGP session; the rest of what looked
  like many connections was slow dots of earlier exchanges, which the
  waiting playback no longer leaves behind. No example's traffic changed.

#### IP correctness

- **Routing knowledge stays in its protocol and VRF.** A router's view of
  learned routes was keyed by VRF name alone, so OSPF could use what RIP
  learned and a VRF's routes leaked into another of the same name on a
  neighbour; adjacency checks now ask about the protocol in question.
- **OSPF.** A lost DBD in ExStart or Exchange stalled the adjacency: the
  master retransmits until acknowledged, the slave answers duplicates,
  stale DBDs are discarded and an out-of-order one restarts with
  SeqNumberMismatch. LSAs are flooded to neighbours in Exchange and
  Loading too (RFC 2328 13.3).
- **RIP.** Received metrics plus the link's own cost (1), 16 unreachable,
  malformed entries ignored and noted; timers of a table that was replaced
  (a power cycle) no longer fire.
- **NTP.** A server of stratum 15 or an unsynchronized one is not usable;
  a power cycle forgets what was learned; losing the upstream picks a
  fresh usable alternative.
- **IKE.** One request in flight per IKE SA (a window of one): a rekey
  while a CREATE_CHILD_SA waited queued instead of crossing it; a new
  IKE_SA_INIT while established keeps the SAs until IKE_AUTH completes.
- **IS-IS** forms adjacencies over bridged circuits and without IPv4
  addresses: it no longer borrowed an IP to reach a neighbour.
- **TCP.** A conversation is its connection: two connections that share
  addresses (after NAT, in two VRFs, a reused port) no longer mix their
  segments; the MSS option counts in the SYN's header length (24 bytes).
- **Audit.** LLDP / CDP neighbours end with their link or device and keep
  the advertised TTL; DHCPv6 answers a Renew without a binding with
  NoBinding (the client then requests again), checks the server
  identifier, and a stale T2 timer no longer rebinds.

#### Protocol correctness

- **TCP.** A health check reset its connection before the third ACK and
  called the handshake completed; it is a connect check now (ACK, then
  RST). A power-off left its connections' timers alive: after a quick
  reboot the old connection sent again. Unacceptable segments are refused
  as RFC 9293 says (an ACK of something never sent drops the segment; a
  RST answers with [R] when the segment had an ACK, [R,A] otherwise; the
  handshake's ACK is checked). A FIN closes one direction (CLOSE_WAIT), a
  FIN sent again restarts TIME_WAIT, and each SYN carries its MSS.
- **Routing information stays in its protocol.** One database per router
  was filled by every protocol: with BGP UPDATEs lost, OSPF's floods made
  the BGP routes appear. Each routing instance (a protocol in a VRF) has
  its own database now, filled only by its own advertisements and only
  when its state machine allows; RIP is a distance vector (metrics, split
  horizon with poisoned reverse, timeouts, withdrawal, triggered updates);
  IS-IS forms its adjacency on the link whatever the addressing, by its
  NET and level; OSPF's database exchange negotiates master and slave and
  rejects a larger MTU; EIGRP sends the Queries its support text claimed.
- **DHCP.** The relay and the server talked to each other from port 67 to
  68 (a firewall permitting UDP 67 dropped them), every DHCP packet was in
  the default table, renewals were never sent again, a unicast renewal
  from another network found no scope, and a relayed rebind was answered
  past the relay.
- **Multicast and IPv6.** MLD went out from a global address; it uses the
  link-local one (:: before it is valid), with the Router Alert option and
  the lengths of its version, and the MLD querier is elected by it. The
  dynamic RP was read from the other routers' configuration and power
  state; it is the candidate whose Bootstraps reached the router, until
  their holdtime. Written global IPv6 addresses run duplicate address
  detection.
- **Redundancy and tunnels.** One Master/Backup algorithm stood for VRRP,
  HSRP, GLBP and CARP; each has its own election and transport now (VRRP
  owner at 255, HSRP's Active and Standby with Listen routers). IKEv2's DPD
  set the peer's session Idle and its recovery timer was voided; each end
  has its own exchanges, retransmissions and SA lifetimes. HTTPS sent data
  before the client's Finished; WireGuard never rekeyed and took
  keepalives for liveness.
- **Identities and NAT.** A MAC written twice was replaced on the second
  interface; written MACs are kept, and generated ones and the random
  streams no longer change when an unrelated device is added. Two hosts
  pinging one destination through PAT shared one translation; echoes are
  translated by identifier, and ICMP errors (PMTUD) are translated back.
- **NTP** clients read their server's state; they know it only by its
  responses now. **BFD** detected by its own timers instead of the peer's,
  **PIM** elected its DR by the neighbours' configuration, **LACP**
  bundled members of different partners, and a **DNS** forwarding server
  decided by the forwarders' configuration — each now by what it received.

#### Layer 1–4 simulation

- **Routing is learned.** A session coming up taught a router every prefix
  behind its neighbour at once, from the model as a whole; the LSUs and
  UPDATEs drawn were decoration. Each router now computes its routes from
  the records its neighbours' advertisements brought it; a lost
  advertisement or withdrawal delays the routers behind it (OSPF, IS-IS
  and EIGRP send it again after 5 s, BGP's TCP retransmits, RIP waits for
  its next Response). Analysis snapshots use each router's installed
  routes.
- **OSPF.** Priority 0 was read as 1; the DR was re-ranked at every Hello
  with no Waiting state or incumbency, and whether a segment elects was
  guessed from its number of routers. Now the RFC 2328 election per
  interface (`network-type`, broadcast unless written; `priority` 0–255),
  and Hellos with other intervals, area or network type make no adjacency.
- **TCP.** Sequence and acknowledgement numbers were invented. A connection
  is now a byte stream: SYN and FIN take a number each, cumulative
  acknowledgements, retransmissions keep their range, duplicates and
  out-of-order segments, every message delivered once after its last byte,
  connection tables per VRF.
- **BGP, LDP, HTTPS and SSL VPN over the common TCP.** They imitated TCP
  themselves. BGP's OPEN checks the peer AS and the hold time (the smaller
  one; 0 for none; 1 and 2 refused) and answers with a NOTIFICATION; a
  device without an AS runs no speaker, and port 179 / 646 is open only
  where one runs.
- **Multicast: each router's own RP**, of the group's address family; the
  first static RP of the whole model no longer serves every router, and
  routers that disagree are said (new check *multicast-rp-conflict*).
- **VRF-local state.** The path MTU (per VRF and destination, aged after
  10 min, forgotten on a path change), firewall sessions and NAT
  translations are per VRF; the source address follows the route in its
  VRF (an ambiguous unbound send is refused). PAT gave two inside hosts the
  same translation; an IPv6 sender fragments its own packets to the path
  MTU it learned.
- **IPv6.** Static IPv6 addresses enable IPv6 on an interface with its
  link-local address and duplicate address detection; a tentative address
  is never announced or answered for.
- **Execution scopes** close over dependencies to a fixed point, keep a
  relation with more than two endpoints with those inside, and say where
  their results may differ from the entire model's.
- **Layer 2 per hop.** A frame is decided at each device when it arrives
  there, with its state then.
- **Streams and repeating applications of Network events** run on the
  simulated clock (they ran on the page's clock and skipped datagrams when
  it stalled).
- **Demands** say that their simulated packets are representative, apart
  from the stated bandwidth that only capacity analysis uses.
- **Simulation UI.** The Senders choose what is shown, never what is
  generated; the protocol list is *Protocol traffic shown*; the count of a
  Send test is named for its protocol; the inspector's pause lasts until it
  is closed; the packet inspector says what is computed, left out and
  described; a senders list no longer leaves a listener on the document
  each time it is built. A redundancy group's virtual address no longer
  'leaves the model' before a member holds it.

#### CI and release verification

- **Start simulation fits a 1366 × 768 window again.** Since execution
  scopes, the scope's box took 110 px and the dialog scrolled with the
  parameters collapsed; squeezed, the senders also spilled over the
  parameters' heading. The scope is one row (its name, the choice and what
  it runs; the explanation is the choice's description and tooltip), and
  the senders never shrink below their own controls and two rows of the
  list.
- **The simulation panel shows three rows of each table at 200 % again.**
  The line "Execution scope: Entire model" cost the tables a row; the line
  is now shown only for a narrowed scope, where it says what does not run.
- Two browser tests expected the Start dialog's protocols first; the
  execution scope comes first since execution scopes.

#### Applications and multicast

- A router delivered multicast for a group its own interface had joined
  only to multicast routing, never to itself.
- The simulation's owner lookup took any device with a virtual address for
  the owner of any address.

### Known limitations

* The protocol simulation is a teaching and planning model within its
  declared subset, not an emulator or a test of standards compliance: the
  timers and states stated in the documentation follow their RFCs, other
  details are simplified, and no convergence, accuracy or throughput
  figure is guaranteed. What each protocol models is in
  [docs/SUPPORT.md](docs/SUPPORT.md), the simplifications in
  [docs/LIMITATIONS.md](docs/LIMITATIONS.md).
* Non-IP interconnects show connectivity and illustrative data; they do
  not simulate USB, serial, bus or fabric protocols.
* Which of several devices with an NTP upstream's address a client reaches
  is resolved once, when the simulation is built, not again at run time.
* Stateful policies track IP protocols without ports by address pair and
  protocol number (no GRE keys or ESP SPIs); IPsec NAT traversal is not
  modelled; IGMPv3 / MLDv2 routers send group-specific queries, not
  group-and-source queries.
* An experiment's `start_app` waits for its device to boot, not for its
  links: a message sent before the link-up delay finds no route.
* The automated browser tests run in Chromium-based browsers (Chrome on
  Linux in CI; on Windows for this release's preparation); Firefox and
  Safari are covered by the manual checks in
  [docs/TESTING.md](docs/TESTING.md) only.
* Model format 1 changed within version 1 without migration (see
  *Upgrading from 0.1.3*).

## [0.1.3] - 2026-10-17

NetAtlas 0.1.3 is still one self-contained, offline HTML file
(`dist/netatlas.html`) with no third-party code. It reads and writes YAML
model format 1 (`netatlas: 1`). Its largest addition is the protocol
simulation (Simulate ▸ Start simulation…): Layer 1–4 behaviour, routing,
DHCP and DNS, virtualization, multicast with IGMP / MLD snooping and the
querier election, Network events, real-time streams and the packet
inspector.

### Upgrading from 0.1.2

NetAtlas is not released for production use yet, so model format 1 still
changes. These changes are made within version 1 (files keep `netatlas: 1`);
there is no conversion of files written for 0.1.2 or the earlier drafts.
Keys that 0.1.2 accepted and this release rejects get an error that says
what to write instead, and a file with errors still opens as a draft so it
can be fixed in the editor. The built-in examples are already migrated.
The changes:

- **Static routes:** a device may have `routes`, each with `prefix` and a
  next hop (`via`, `interface`, both, or `blackhole: true`), and optionally
  `distance` (1–255), `metric`, `vrf`, `name`, `description` and `attrs`.
  Allowed on devices that forward (a router, a switch, a routed firewall, a
  load balancer, a VPN gateway, a filtering router, a Layer 3 forwarder
  System) and on hosts; an error on access points, IDS/IPS, clouds,
  pass-through Systems and devices without a type. A host's default gateway
  is a static default route.
- **VLANs on ports** replace the per-end `networks` list (and the link-end
  tagging of earlier drafts): a physical port, or an aggregate for its
  members, has `vlans` (VLAN IDs and ranges such as `30-39`): one VLAN makes
  an access port (untagged), several a trunk, with an optional `native`
  VLAN (untagged, one of its VLANs; without it every VLAN is tagged). On a
  Layer 3 switch a port may be `routed: true` instead. A switch's port needs
  its VLANs (an error until they are filled in); on a router and other
  Layer 3 devices a port without VLANs is routed; hosts are unaffected. A
  port with VLANs is a bridge port: an address on it is an error. A member
  of an aggregate takes the aggregate's VLANs (VLANs of its own are an
  error). Subinterfaces (`<port>.<n>`) stay for router-on-a-stick; a port
  can't be a bridge port and a subinterface parent for the same VLAN. VLANs
  are referenced by ID, as on networks and VLAN interfaces; the networks a
  cable carries are derived from its two ports. A link end holds only
  `device`, `interface`, `speed` and `duplex`: `mode`, `untagged`,
  `tagged` and `networks` there are unknown keys that say where the VLANs
  go.
- **VLAN interfaces bind to their bridge ports:** a VLAN interface is
  written once per device and VLAN, and is bound to every bridge port of
  its VLAN (access ports, trunks, aggregates) by itself; it has no member
  list. Two for one VLAN are an error, one whose VLAN no port carries a
  warning, and a Layer 2 switch has one (its management interface).
- **Consistency facts as fields:** an interface may have `mtu`; an aggregate
  (a virtual interface with members) `min_links`; a device `router_id` (an
  IPv4 address) and `asn`; a link end the port's `speed` and `duplex`
  (`full`, `half`, `auto`). The examples write these as fields instead of
  `attrs` (`router-id`, `asn`, `local-as`, a GRE relation's `mtu`).
- **`checks:`** (top level) switches consistency checks off or changes their
  severity: `checks: {duplicate-mac: info, relation-vrf-mismatch: off}`.
- **Routing services (`protocols:` on a device):** a Layer 3+ device lists
  the protocols it runs, each with its parameters
  (`protocols: {bgp: {asn: 65010}, ospf: {}}`), defined by a registry (BGP,
  OSPF, IS-IS, EIGRP, RIP, LDP, PIM, BFD, VRRP, HSRP, GLBP, CARP). Static
  routes are no protocol: a device's `routes` are always in effect, and
  `static` under `protocols:` (or as a relation's protocol) is unknown. Mandatory parameters (BGP's `asn`, IS-IS's `net`,
  a group's `group` and `virtual_ip`) are errors until written; OSPF needs a
  router ID. `protocols:` on a device that isn't Layer 3+ is an error.
- **The device's `asn` key is gone:** the AS number is BGP's parameter;
  `asn` on a device is an unknown key that says where it belongs.
- **`router_id`** is shared by the protocols that use one, and may name a
  loopback of the device (`router_id: lo0`, its IPv4 address) or be an
  IPv4 address; a protocol may have its own (`ospf: {router_id: …}`).
  Without an enabled protocol that uses a router ID it is reported as not
  applicable.
- **VRRP / HSRP groups at their interfaces:** an interface's
  `protocols: {vrrp: {group: 10, virtual_ip: 10.10.10.1, priority: 200}}`
  (also `virtual_ipv6`) replaces the virtual addresses in relation `attrs`
  (`virtual-ip`, `vip`, `master`, `priority`) and interface attributes
  (`vrrp-virtual-ip`), which nothing reads any more.
- **A link's `direction`:** `direction: unidirectional` makes a cable carry
  traffic from end `a` to end `b` only (simplex fibre, a data diode, a TAP
  or SPAN feed), consistent with relations; drawn with an arrow at end `b`;
  the path tracer never uses it the other way.
- **`demands:`** (top level, optional): traffic demands, each a `source`
  and `destination` (as Trace path takes them) and a `bandwidth`, with an
  optional `label`, `class` and `description`, for the protocol simulation.
  Analysis data: never changing the network objects; an end that names
  nothing is a warning.
- **A protocol of the model can declare `params`** (key, label, type,
  scope, required, range or values, suggestions, description) and
  `router_id` (`required` / `optional` / `none`); it is then a routing
  service like the built-in ones.
- **No compatibility messages for earlier drafts:** keys that earlier
  development versions used (`loopbacks`, `children`, `directed`, `prefixes`,
  `vlans`, `vendor` …) are reported like any other unknown key, with the
  closest known key as a suggestion; group kind `row` is free text like
  every other kind. `router_id` is an address now: the earlier
  `router_id: lo0` is an error ("not a router ID").

- **`layer3`** on switches (`layer3: true`): a Layer 3 switch with the full
  Layer 3+ feature set. Without it a switch is a Layer 2 switch: one
  management interface with addresses, static routes in the default table
  or its VRF, and nothing else of layer 3 (protocols, router ID, a second
  addressed interface, groups, tunnels, other VRFs, routing relations are
  errors). The examples write `layer3: true` on their routing switches.
- **`simulation:` on a device**: its simulation attributes, overrides only
  (`simulation: {arp_timeout: 300, spf_delay: 50ms, boot_time: 2min}`),
  checked against the registry, the device's type, the range and the unit.
  The ARP and NDP timers live here now: `arp_timeout` and
  `ndp_reachable_time` directly on a device or an interface are unknown
  keys.
- **`simulation:` on a link**: the cable's `latency`, `loss` and
  `flapping: true`, configured on the object and so first in the order of
  precedence.
- **`multicast:` on an interface**: the groups it joins (`join`: a group,
  or `{group, sources}` for a source-specific one) and the streams it sends
  (`streams`: `group`, `port`, `interval`, `size`); groups are checked
  (multicast, never link-local, SSM with sources and IGMPv3). PIM's device
  parameters `rp`, `candidate_rp` and `candidate_bsr`. Multicast device
  attributes: `igmp_version`, `unsolicited_report_interval`;
  `igmp_querier`, `igmp_query_interval`, `igmp_max_response`,
  `igmp_robustness`, `last_member_query_interval`, `pim_dr_priority`,
  `spt_switchover` (routers); `igmp_snooping`, `snooping_querier`,
  `fast_leave`, `unknown_multicast`, `router_port_aging` (switches);
  `multicast_passthrough` (firewalls), `multicast_over_tunnel` (gateways),
  `multicast_to_unicast` (access points), `multicast` (clouds).
- **More simulation attributes on devices** (Layers 3 and 4, broadcast):
  `respond_to_ping`, `respond_to_broadcast_ping`, `icmp_errors`,
  `icmp_rate_limit`, `tcp_syn_retries`, `tcp_keepalive`,
  `closed_port_reply` (devices with an address); `directed_broadcast`
  (routers); `storm_control_broadcast`, `storm_control_multicast` and
  `stp_mode: off` (switches); `default_action`, `allow`, `stateful`,
  `tcp_session_timeout`, `tcp_handshake_timeout`, `udp_session_timeout`,
  `icmp_session_timeout` (firewalls); `listening` (servers, VMs,
  containers, storage, load balancers, proxies); `health_check_interval`,
  `health_check_timeout`, `health_check_threshold`, `persistence_timeout`,
  `algorithm` (load balancers); `client_timeout`, `upstream_timeout`
  (proxies); `test_traffic`, `test_targets`, `test_interval`, `test_type`,
  `app_timeout` (endpoints); `icmp_probe_interval` (monitoring systems);
  `beacon_interval`, `client_idle_timeout` (access points). A list
  (`allow`, `listening`, `test_targets`) is one text or a YAML list; on /
  off may be written `true` / `false`.
- Built-in protocols **`stp`** (aliases `rstp`, `mstp`), **`lldp`**, **`cdp`**
  and **`igmp`** (alias `mld`).
- **Simulation attributes at their level:** `simulation:` is also allowed
  on interfaces (physical and logical), on networks with a `vlan` (for the
  VLAN) and on relations, and on a DHCP scope and a DNS zone. Each
  attribute has one level: ARP / NDP timers, `respond_to_ping`,
  `icmp_errors`, `link_up_delay`, `los_detection`, storm control, the IGMP
  attributes, `pim_dr_priority`, `directed_broadcast`, `lacp_rate`,
  `beacon_interval`, `multicast_to_unicast`, `multicast_passthrough` are an
  interface's; `igmp_snooping`, `snooping_querier`, `fast_leave`,
  `unknown_multicast` a VLAN's; `vrrp_advert`, the IPsec lifetimes and DPD,
  `multicast_over_tunnel`, a load balancer pool's health checks,
  persistence and algorithm, and `response_time` a relation's. Some may be
  written on the device as the default for its objects. An attribute at
  the wrong level is an error naming its level (files using the old device
  attributes for these must move them; there is no conversion).
- **Spanning tree per port:** `stp`, `stp_cost`, `stp_port_priority`,
  `stp_edge`, `stp_bpdu_guard`, `stp_root_guard`, `stp_link_type` on a
  switch port or aggregate; `bridge_priority` and, for the new modes
  `mstp` and `pvst`, `bridge_priority_vlans` on the switch. The device
  attribute `stp-priority` is gone (`bridge_priority` replaces it).
- **Network services:** `services: {dhcp: {scopes: […]}, dns: {listen,
  zones: […], forwarders, reverse_zones}}` on a server, VM or container;
  `dhcp_relay` (helper addresses) on a routed interface with an address;
  `dns_servers` on a device. Simulation attributes `offer_delay` and
  `ping_check` (a scope's, or the server's), `record_ttl` (a zone's), and
  `dhcp_retries`, `dhcp_backoff`, `link_local_fallback` (a DHCP client
  interface's).
- **Virtualization: guests and their hosts.** There is no `hypervisor`
  device type (an unknown type whose error says what to do): a hypervisor
  is a server with `services: {hypervisor: {platform, cluster, cpu, ram,
  vswitches: [{name, type, uplinks, teaming, mtu, port_groups: [{name,
  vlans, native, guest_tagging}], simulation}], simulation}}`, a container
  host a server or VM with `services: {container_engine: {engine,
  networks: [{name, driver, interface, subnet, gateway, nat, parent, mode,
  hosts, range}], simulation}}`. A VM or a container needs `host` (of the
  right kind), has no `interfaces`, no cables and no `group` (its host's
  location), and optionally `guest_os`, `vcpu`, `ram` (VMs) or `image`
  (containers). New logical interface types: `vnic` (`port_group` or
  `passthrough` with `vf`; a hypervisor's host interface with `role`) and
  `veth` (`network`, `aliases`, `publish: [{host_port, port, protocol,
  host_ip}]`); a bridge network's interface on its host is derived. A VM
  may have `layer3: true` (a virtual router). The simulation attribute
  `vm_restart` moved from the device to the Hypervisor service; new are
  `failover_detection` (a virtual switch), `container_start` (a Container
  engine) and `restart_policy` (a container). The logical layout may hold a
  container network's place as `<host>/<network>`.
- **The device model: 15 types, kinds, roles, modes and System purposes.**
  The types are `router`, `switch`, `firewall`, `ap`, `load_balancer`,
  `ids_ips`, `vpn_gateway`, `security_gateway`, `server`, `vm`,
  `container`, `storage`, `endpoint`, `cloud` and `system`; the generic
  `gateway` and the `proxy` types are gone (unknown types whose errors say
  what they became). New device keys: `kind` (optional, the type's kinds,
  `other` with `kind_label`), `role` (suggested or custom), `mode`
  (firewall `routed`/`transparent`, IDS/IPS `inline`/`passive`, access point
  `standalone`/`controller`), `purpose` (required on a System: `host`,
  `l2_forwarder`, `l3_forwarder`, `inline`, `passive_monitor`,
  `pass_through`, `external_network`) and `icon` (a System's, among its
  purpose's), `port_pairs` (`{a, b, direction, copy}`, required on inline
  and pass-through devices) and `management`. A device's `role` is no
  longer an unknown key. Groups gain the kinds `cloud_region`, `vpc` and
  `vnet` with a `provider`; a VM or container in a cloud group may have no
  `host` (a cloud instance, with interfaces and cables of its own).
- **VPN gateway and Security gateway functions.** A VPN gateway's
  `services: {vpn: {operation, technology, tunnels | listener + pool,
  protected}}` and a Security gateway's `services: {separation:
  {implementation, domains, directions, rules, profiles, simulation}}` are
  required on them and errors anywhere else. The separation's simulation
  attributes are `transfer_delay` and `transfer_loss`. The proxy's
  `client_timeout` and `upstream_timeout` went with the `proxy` type.
- **Services by the service registry:** `services:` on any device may hold
  the services of the registry (`dhcp`, `dns`, `ntp`, `aaa`, `syslog`,
  `monitoring`, `proxy`, `load_balancing`, `vpn`, `nat`, `wireless`,
  `wireless_controller`, `hypervisor`, `container_engine`, `storage`,
  `application`, `inspection`, `separation`), each where the registry
  allows it; elsewhere an error with the reason. DHCP and DNS are no longer
  limited to hosts: a router, a Layer 3 switch and a routed firewall may
  run them. An access point's `wireless` is required (built in); a
  load balancer's `load_balancing` and an IDS/IPS's `inspection` are
  optional built-in configuration. A DNS server needs a zone or forwarders.
- **Wireless access and Wi-Fi networks:** `services.wireless` (an access
  point's, a router's) has `networks`, each with `id`, `ssid`, `vlan` or
  `untagged: true`, `radio`, `security` and `passphrase` (a placeholder),
  and on a controller-managed access point `forwarding` (`local`,
  `tunneled`) and a `controller`. A wireless connection at a radio names
  its network in the link's new key `wireless_network`; a radio takes
  several such connections. Access points may have static routes (their
  management address's default gateway).
- **The Separation gateway is now called the Security gateway:** the type
  `separation_gateway` is renamed `security_gateway` (no conversion of
  files written for the earlier draft); its function stays *Domain
  separation* (`services.separation`).
- **Examples converted by behaviour:** `device-types.yaml` (a remote-access
  VPN gateway, the proxy as a server in the DMZ, a NAS behind a filtering
  bridge, a System of purpose host), `metro-ring.yaml` (console servers as
  Systems of purpose host), `ospf-reroute.yaml` (a passive IDS);
  roles replace `tier` workarounds and role words in labels in
  `datacenter-evpn.yaml`, `enterprise-wan.yaml`, `long-labels.yaml` and
  `campus-services.yaml`.
- **IGMP / MLD snooping is a switch's configuration, per VLAN:**
  `igmp_mld_snooping: {10: enabled, 20: enabled, 30-39: disabled}` on a
  switch (Layer 2, and the switched VLANs of a Layer 3 switch), one
  explicit choice for every VLAN its ports carry, for IGMP and MLD
  together. A VLAN without a choice is not configured: an error of the new
  check `snooping-not-configured`, never read as either value. A wrong
  value, a VLAN twice and the key on another type are errors; a choice for
  a VLAN no port carries is a warning. The simulation attributes
  `igmp_snooping` and `unknown_multicast` (and their precedence) are gone:
  in a `simulation:` block they are unknown attributes whose error says
  where snooping is configured now. Every switch of the repository's
  examples has its choice (`private-house.yaml`: VLAN 10, 20 and 30
  enabled, management and transit disabled; the IoT network has the
  snooping querier).
- **Flapping is a port's, never a cable's:** a link's `simulation:` no
  longer has `flapping` (an unknown key whose error says where it goes); a
  port flaps from the start with its own `simulation: {flapping: "on"}`
  (an interface attribute, ports only), its cable following.

### Added

- **A pending leave is visible.** While a leave waits for its last member
  queries, a switch's member port is *leave pending* in the snooping table
  and in the forwarding decision of each datagram it still gets (*member
  port, leave pending: it goes in 1.2 s unless a member answers*).

- **Every snooping VLAN's role on the diagram.** During the simulation a
  switch shows one badge per VLAN where its IGMP / MLD snooping is enabled,
  stacked in VLAN order beside its box: its own part (★ Querier, ☆ Querier
  (startup), ◇ Standby, ✕ Candidate down, ○ Snooping, ⏻ Off / Booting) and, apart
  from it, whether the VLAN has a querier (*querier heard*, *no querier*) —
  e.g. *VLAN 30 · Snooping · querier heard*. From the protocol's state per
  switch and VLAN, updated live, kept while your events are in front, in
  exports and in Fit; the tooltip and accessible name name the querier and
  the router ports, the same as Show snooping table. A block keeps its
  place and size while roles change. Replaces a switch's single querier
  mark and the *No querier* mark (routers keep theirs). The legend explains
  the badges.
- **Forwarding decisions in the packet inspector.** A multicast hop shows
  the switching decision of the switch that sent it and of the one it
  arrived at, port by port (*→ up: sent — multicast router port (4 min 50 s
  left)*, *✕ ap1: not sent — no member and no multicast router port*, the
  ingress port), and a Layer 3 switch's routing decision apart.
- **`unregistered_multicast`** (VLAN attribute, snooping enabled only):
  `router-ports` (the default, RFC 4541 §2.1.2) or `flood`. The policy that
  was implicit is now explicit, documented and applied alike at every
  switch.
- **Short grey labels on background traffic** while your events are in
  front: *IGMP Query*, *IGMP Report*, *ARP*, *DHCP*, *DNS*, *UDP* … — one
  per cable and kind, only where there is room, never clickable.
- Internal example `snooping-roles.yaml` (test build): one switch, four
  snooping VLANs, four different roles, and a separate LAN with the same
  VLAN ID.

- **Background dots: moving, grey, not clickable.** While one of your
  Network events is active (a send with messages left, a stream, a join
  until recorded, a leave until its cleanup settles, flapping) and until
  its last dots arrived, the scenario's dots keep moving in the theme's
  muted grey, without labels, without `data-flight`, with
  `pointer-events: none` and out of the hit test: no outline and no
  inspector from them. Before, the scenario showed as cable activity only.
  Attribution is by causal ownership (the operation's id goes with all its
  messages cause: copies, replies, the ARP it needs); several actions at
  once are all in front; finished events and kept cards mute nothing.
- **Querier marks for every role.** Grey *Standby · VLAN 10* for a
  candidate that yields, dashed grey *No querier · VLAN 10* on a snooping
  switch's VLAN with members and nobody querying; *Querier (startup)*
  replaces *Querier?*. Each tooltip gives the next deadline (next query,
  next startup query, takeover), and **Show querier election** has a
  *Next* column (*query at t = 33.3 s (startup 2 of 2)*). The legend
  explains them.
- **Query diagnostics** for support: `netatlas.simController().queryDiagnostics()`
  says per candidate whether its next query is scheduled (and when), not
  scheduled, or overdue (the simulation behind), and for each hop of its
  last query whether it is still to come on screen, on screen, arrived,
  not drawn (its protocol not shown, or bundled as cable activity) or lost
  on the way.

- **The IGMP / MLD querier election, by the protocol.** It starts by itself
  with the simulation: every candidate (a multicast router's interface
  with its querier on; a switch's VLAN with the snooping querier on,
  snooping enabled and an address there) takes itself for the querier and
  sends its startup queries (robustness of them, a quarter of the query
  interval apart); whoever hears a lower address stops; the lowest of each
  LAN is the elected querier once its startup queries are sent and queries
  every query interval; a non-querier takes over after the other querier
  present interval; a candidate that comes back starts afresh. Per LAN, as
  far as its queries reach: two LANs with the same VLAN ID elect apart, a
  router can hold different roles on its interfaces. Snooping switches
  take part like routers (before: a switch's snooping querier queried only
  while it had no router port).
- **The active querier in the diagram:** *Querier · VLAN 10* beside the
  device's status (several LANs listed, more than two counted), dashed
  *Querier? · VLAN 10* while it is the querier only for now; a tooltip and
  accessible name with the LAN, interface and address; in the Legend; gone
  at Exit.
- **Show querier election** (a router's or a switch candidate's menu): per
  LAN its address, role (*Querier (starting)*, *Querier*, *Non-querier*,
  *Not a candidate*, *Down*), the querier it yields to, how long until it
  would take over, its general queries. **Show group memberships** says
  who queries the host's LAN (the last query heard), or that none did.
- **Leave multicast group** in Network events, right below Join multicast
  group (and in Expand all / Collapse all, a host's menu, a join's Leave
  group): a host, its interface and one of that interface's groups (none
  chosen for you; IGMP or MLD by its family), with a note of what it sends.
  Its event follows what the network had learned on the host's way (a
  snooping switch's port facing it, a router's group on its subnet):
  *leave sent · cleanup pending*, then *removed at …* or *kept at …:
  another member there answered*; *Failed* when its interface or device is
  down (its membership ends at the host all the same). Its leave report is
  drawn and inspectable with the event's id.
- A switch that is a VLAN's querier answers a leave with group-specific
  queries, so another member behind the same port keeps it.
- The internal example `multicast-querier.yaml` (test build only): two
  querier candidates, a snooping switch, a sender and four receivers, and
  a second LAN with the same VLAN ID.

- **Expand all / Collapse all for Network events.** Two icon buttons beside
  the heading open or close the four actions' forms at once (not Active
  events, not a form's More options). Each is disabled when it would change
  nothing, so the heading never moves; a button that disables itself hands
  the keyboard to the other. Hiding a form keeps its values and stops
  nothing. Accessible names and tooltips *Expand all / Collapse all Network
  events sections*.
- **Every device's status in the diagram while a simulation runs.** A small
  indicator on each device's box edge, an LED and a word: **Operational**
  (green), **Powered off** (red), **Booting** (blue, dashed), **External**
  or **Passive** (hollow grey: no power state of its own), **Unknown**.
  From the simulation's own state (the one packet processing uses), with
  the tooltip and the device menu's state line; placed where no text,
  port, cable, relation or other indicator is drawn, the box never moved or
  resized; the diagram's accessible name lists the devices powered off or
  booting; the Legend explains it; gone at Exit.
- **IGMP / MLD snooping in the switch's Edit tab:** a row per VLAN (or
  range) its ports carry with *Not configured — choose*, *Enabled* or
  *Disabled* (one undo step each; written in flow style, by VLAN).
- **Show group memberships** (a host's own groups: interface, group,
  version, filter, when and how it joined, what it received) and a new
  **Show snooping table** (a switch: per VLAN its router ports and each
  group's member ports with version, sources, reporter and time left; the
  notes say each VLAN's setting and what it means, the switch's querier
  role, and whether it routes multicast besides). The tables update while
  open.

- **Multicast streams of Network events in real time, side by side.** A
  stream started under Network events sends its first datagram at once,
  then one every interval of real time (1 s: every second), whatever the
  pacing, the playback speed, the model's size or the scenario. Each
  stream keeps its own schedule from its own start (deadlines from the
  start, so no drift); several run at once, those due together in the
  order they were started, so two 1 s streams each send every second and
  never take turns. Datagrams go at the current simulated time through the
  simulation's own forwarding; while a stream runs, the simulated clock
  runs with real time (*· streams in real time*), so they are forwarded at
  once and the scenario goes on behind them, and in Readable pacing
  several datagrams are on their way at once. Paused or hidden, the
  schedule stands (nothing caught up); Stop cancels a stream's later
  datagrams, Exit all of them; a stall sends one datagram, not a burst,
  and counts the rest as skipped. The schedule (`realtime.ts`) takes an
  injected clock, so its tests never sleep.
- **A device's state in the diagram.** Powered off: a **⏻ Off** badge at
  the box's top right corner; booting after Power on: **↻ Booting** until
  its boot time is over; operational: no badge. Symbol, word and frame, in
  both themes, over the box (nothing moves); the tooltip, its accessible
  name and the device's menu say the state with its time (*Booting:
  powered on, up at t = 45 s*). It is the state packet processing reads,
  and only the device's own: a shut interface or a cable down never mark
  a device off. An external network, a patch panel or a TAP has no power
  state (no badge, no Power off). The Legend tab explains the badges
  while a simulation runs.
- **Paused** as an event state: a stream while the simulation is paused.
- **Foreground and background in the simulation's display.** While a
  Network event with traffic of its own runs (a send, a stream, a join),
  its traffic alone holds the clock and the gaps between its messages are
  skipped: the next message appears as soon as the last one was seen,
  never behind the scenario's dots. The scenario goes on as the
  background, shown as **cable activity** (a lit cable with a short count
  such as *OSPF ×3*) instead of dots; the panel says *your events in
  front*. One network and one clock: both share every state change.
- **Bundling:** with nothing of yours running, at most 6 of the
  scenario's exchanges are drawn as dots at once, the rest as cable
  activity.
- **Next exchange** beside Step: on to the end of the exchange on screen.
- **Real time pacing** (*1 s = 1 s*): the simulated clock runs with the
  real one (× the speed), every hop briefly; behind when the simulation
  can't keep up, never catching up in a burst.
- **Interface actions show the interface's state** and its reverse action:
  shut, the form is marked *⏻ Shut* and its button is **Bring interface
  up**; flapping, *↯ Flapping* with the cycle and **Stop flapping**. The
  administrative state and the link are said apart. It follows whatever
  changed the interface (the form, the diagram's menus, Active events, the
  flap's own transitions).
- **Shut interface ends a flapping first** (no flap transition can bring
  the interface up again); a shut interface can't start flapping.
- **Network events as direct actions:** the Actions panel starts with
  **Send network packets**, **Join multicast group**, **Start multicast
  stream** and **Interface actions** (Shut interface, Start flapping), each
  with a form that chooses its own device and interface. Nothing has to be
  selected in the diagram first, and the diagram's selection never changes
  a form (a device's menu fills in its device when asked).
- **Active events as one event list,** below the actions: every operation
  as one event with a stable id, its state (*Queued*, *In progress*,
  *Completed*, *Failed*, *Stopped*, *Cancelled*, as an icon and a word,
  read from the simulation), its progress and outcome, its controls (Stop,
  No shut, Leave group) and details (the basis of its outcome, its
  messages, the packet inspector). A series is one event with *sent of
  requested* and an outcome bar; success rates only for unicast (answered)
  and multicast (received by a member); a broadcast without an answer is
  *unknown*; a pending message is never a failure. A join completes when a
  multicast router records it (or its reports are sent) and shows its
  membership; a shut completes at once and shows the interface down. Up to
  50 finished events are kept; **Clear finished**.
- **A stream counts what each member received** apart from the datagrams
  it sent.
- **Send test asks for the delivery type first:** Unicast, Multicast,
  Local broadcast (limited, or the source interface's subnet) or Directed
  broadcast (an explicit subnet of the model). From and To stay greyed
  until it is chosen; then only the fields it uses are shown. One shared
  definition (`test-plan.ts`) sets the protocols each type offers (no TCP
  for a group or a broadcast), when a port applies, and what blocks Send,
  for the form and the simulation alike.
- **Messages and interval in Send test:** a series of up to 1000 messages,
  message *n* at the start plus (*n* − 1) intervals of simulated time,
  independent of the replies, on the simulation's own timeline (paused,
  nothing is sent). The list shows a series' sent, answered and failed
  counts with **Stop**.
- **The destination's interface** for a unicast test: each address of the
  destination device an option (a DHCP client's lease as it is when each
  message leaves); one of several must be chosen.
- **A larger hit area for packets:** a dot opens from up to 12 screen
  pixels away at any zoom; the one that will open is outlined with a ring
  (and the pointer is a hand); the nearest wins, ties to the earlier
  message.
- **Send test's sources for every device.** **From** lists every device;
  one that can't send (no IP stack by the capability resolver, or no
  interface with an address or DHCP) is listed greyed with the reason. Under
  it the source's state, kept current: its address, or a DHCP client's lease
  (server, gateway, DNS) with its Wi-Fi network and VLAN, or why it has
  none. **Interface** chooses the interface a device with several sends
  from. **Send test…** is in every device's menu.
- **A timed-out test says where it ended:** the last drop of one of its
  packets (a firewall's policy, no route, a VLAN a port doesn't carry).

- **A curated example catalog** (one change across the app): the **File**
  menu offers nine examples instead of twenty-four, one representative model
  per kind of network — enterprise WAN, enterprise campus, data center,
  virtualized servers, a private house, Internet edge, hybrid cloud, OT, a
  cross-domain boundary — each with a concise title and description. The
  other models are **internal test examples** (`test/examples/`): the tests
  read them, and the new **test build** loads them by name. See
  `examples/README.md`.
- **The private-house example** (`private-house.yaml`): three floors; a
  combined DSL modem/router with NAT, DNS and a firewall policy; a Layer 3
  switch in the basement as the core with the Internal, IoT and Guest
  networks in VRFs; a Layer 2 distribution switch on the second floor; an
  access point on every floor with Internal, IoT and Guest on VLANs 10, 20
  and 30 over one uplink. Each zone reaches the Internet, IoT and Guest
  reach nothing of Internal; the riser cable is the upper floors' single
  point of failure.
- **A test build** (`build/netatlas-test.html`, written by `npm run build`
  next to `dist/netatlas.html`, never shipped): the application plus the
  internal examples and fixtures, the full in-browser self-test and the
  viewport check. `dist/netatlas.html` contains only the public examples,
  and the build fails if it would contain a test-only module. The released
  application keeps a self-test of its own (`#selftest`: its examples in
  both themes, the Objects list, offline; `npm run selftest:public`);
  its `#viewportcheck` says that the check runs on the test build.
- **A firewall's policy in the path tracer:** with a service, a trace
  through a routed firewall stops where its policy (the relations through
  it, its allow list) denies it, as in the simulation; without one, the hop
  says that it filters.
- **Deep links by file name:** `#example=private-house.yaml` as well as
  `#example=4` (the test build also opens the internal examples so).

- **The service registry and the Services card** (one change across the
  app): every service is described once — its parameters with their types
  and conditions, who may run it and why not, its badge and its
  simulation. The Edit tab's **Services** card holds a card per service;
  **Add service…** lists the services the device may run and the others
  disabled with their reason; **Remove** shows its change plan (one undo
  step). Badges in a line under the device's type (at most three and a
  count, a tooltip with all, the legend). Find and the palette by SSID,
  VLAN and service. The service matrix in docs/FORMAT.md is generated from
  the registry (`node scripts/capability-matrix.mjs --write`).
- **Wi-Fi networks mapped to VLANs** over one uplink, by the device's
  Wireless access: validation (the VLAN is carried, nothing is added),
  each client in its network's VLAN in the path tracer and the simulation
  (DHCP, ARP and broadcasts stay there), the shared uplink as a single
  point of failure, a tunneled network reported as not simulated, the
  networks and their clients in the Wireless access card, *SSID “…” · A n*
  at the radio's end of each connection.
- **The catalog in the simulation:** NTP requests to upstreams, RADIUS /
  TACACS+ from an AAA server's clients, syslog from its senders, SNMP polls
  of monitored devices, CAPWAP between controller-managed access points
  and their controller, a reverse proxy, a load balancer's own backends and
  algorithm, NAT (PAT, source NAT, port forwards; noted by the path
  tracer), an inline IPS's blocks and a passive one's alerts; the services'
  ports are listening.
- **Examples:** `enterprise-campus.yaml` (three tiers, controller-managed
  Wi-Fi, a services server) and `dmz-services.yaml` (a VPN and NAT on a
  firewall, an IPS, a reverse proxy, a load balancer, a NAS); the test
  examples `multi-ssid-ap.yaml` and `home-network.yaml`.

- **Capability-based behaviour** (one change across the app): every
  module decides by what a device can do — one resolver
  (`src/model/capabilities.ts`) derives it from the type, mode, Supports
  Layer 3, a System's purpose and a Security gateway's implementation —
  instead of by type names; an architecture test keeps type comparisons out
  of everything but the registry and the resolver. The capability matrix
  in docs/FORMAT.md is generated from the resolver and checked by a test.
  * **Editing:** the device's *Identity* card in order — Type, Kind (with
    *Other* and its name), Role, Mode or a System's Purpose and Icon;
    changing the type, mode, purpose or implementation asks first, lists
    what no longer fits and what stays but is reported, and removes it in
    one undo step. The **VPN gateway** and **Domain separation** cards
    (built in, not removable; nothing preselected), **Port pairs** and
    **Management interfaces**.
  * **VPN gateway:** forwards only to and from its VPN, in the path tracer
    and in the simulation.
  * **Security gateway:** exactly two domains, permitted directions,
    ordered allow rules with every match written, a default deny both ways,
    replies of a permitted transfer and nothing else the other way; a
    filtering bridge, a filtering router, or a protocol break with transfer
    profiles (HTTPS, DNS, syslog) whose two legs are traced, simulated and
    correlated; management interfaces never forwarded; its own icon, the
    domain under each port, and its policy in the Details tab.
  * **Path tracer:** an optional **Service** (`tcp/443`, `udp/53`, `icmp`)
    a Security gateway decides by; a protocol break's **Leg 2**; port
    pairs, TAP copies and a VPN gateway's tunnels; a stop reason *denied*.
  * **Simulation:** a transparent firewall filters what it bridges; inline
    devices and pass-through Systems keep to their pairs (one way where
    set) and copy to monitor ports; passive monitors report what they
    observe; a Cloud is one Layer 3 hop (TTL one lower; TTL-1 hellos end
    at it).
  * **Single points of failure** follow what each device joins: a
    Security gateway's domains only with a permitted transfer, port
    pairs, never a management interface.
  * **Diagram, legend, Find, palette:** icons for the VPN gateway, the
    Security gateway, the kinds with an icon (Cloud gateway, PLC, HMI,
    camera …) and the System purposes (console, protocol gateway, TAP,
    diode …); the subtitle with mode, purpose and kind; the legend lists
    the types and kinds used; ports say "domain Red", "management",
    "pair 1", "copy"; Find and the palette find devices by kind and role;
    Auto-arrange puts a known role in its row.
- **Five examples:** `wan-vpn.yaml` (an MPLS Cloud and a dedicated VPN
  Gateway), `hybrid-cloud.yaml` (region, VPC, VNet, Cloud gateway routers,
  cloud instances), `ot-network.yaml` (PLC, HMI, a protocol gateway System,
  a TAP and a passive IDS), `cross-domain.yaml` (a protocol break with a
  permitted and a denied transfer) and `separation-filtering.yaml` (a
  filtering bridge and a filtering router).
- **Hypervisors, VMs and containers** (one change across the app):
  * **Editing:** the **Services** card's **Hypervisor** and **Container
    engine** checkboxes with their collapsible configuration (virtual
    switches with uplinks, teaming and port groups; container networks of
    every driver); a host's guests with **+ VM** / **+ Container**; a
    guest's **Host** picker (only the hosts that can run it) as its first
    field; **+ Virtual NIC** / **+ Host interface** / **+ Network
    attachment** with pickers of what the host offers (port groups,
    passthrough ports, networks), MAC generation with the platform's OUI and
    the next free address; unticking a service or deleting a host asks
    first and names the guests; renaming a host updates them; Connect
    refuses a guest.
  * **Validation and checks:** every rule of the format, and the checks
    `vswitch-uplink-vlan`, `vnic-network-vlan`, `container-parent-vlan`,
    `ha-restart-portgroup` and `hypervisor-overcommit` (info).
  * **Physical view:** guests inside their host's box (a container in a VM
    inside the VM) with the virtual switches and container networks as
    bars, port groups as pills, wires from the vNICs and veths, uplink and
    passthrough wires from the host's ports; dragging a guest moves its
    host. **Logical view:** a guest's box names its host (*runs on …*);
    bridge and overlay networks are networks of their own host (dashed,
    *NAT*). Legend entries for both.
  * **Filters, Find and related objects:** *Server* in **Device types ▾**
    has **Hypervisor**, **Container host** and **Other** under it; the
    physical view shows a guest only with its host and says which it leaves
    out; focus keeps a host's guests; Find by host, port group and network;
    related objects both ways.
  * **Path tracer:** through the port group's virtual switch and the
    teaming's uplink (or the passthrough port), inside a host without a
    cable, SNAT out of a container host and DNAT to a published port (a
    limited NAT model), a container's default route by its network's
    gateway. **Failures and single points of failure:** a host takes its
    guests (an HA cluster restarts its VMs), a vNIC follows its uplinks;
    SPOF lists a host for its guests, a virtual switch with one uplink or
    uplinks to one switch, and a passthrough port.
  * **Simulation:** each virtual switch is a bridge without spanning tree
    (split horizon, teaming), failing over after its detection time with a
    RARP per guest; a host powered off takes its guests, an HA cluster
    restarts its VMs on another member after the VM restart time (drawn
    there during the simulation); container NAT, published ports and
    macvlan; the container start time and restart policies; new events
    **Stop / Start container engine**, and a host's uplink as a port;
    **Show MAC table** of a virtual switch or container network.
- Example **`virtualization.yaml`**: two ESXi hosts in an HA cluster with
  teamed uplinks to two ToR switches, VMs on access port groups, with guest
  tagging, with passthrough and a virtual router; a Docker host with a NAT
  bridge network (published ports) and a macvlan network; a VM running a
  container. `device-types.yaml` and `consistency-checks.yaml` use the new
  model.
- User Manual sections *Model hypervisors, VMs and containers* and *Follow
  virtual networking in a simulation* with three screenshots; a README
  screenshot of the virtualization example.
- Tests: `test/virtual.test.mjs`, `test/virtual-diagram.test.mjs`,
  `test/virtual-analysis.test.mjs`, `test/sim-virtual.test.mjs`,
  `test/virtual-ui.test.mjs` (the Edit tab with real input); a self-test
  block on the virtualization example in both themes and a viewport state
  for a hypervisor's Services card.

- **Send and play** in the Send test form while paused. A test's messages
  are marked **Test** (in their labels, *Test ·*, and in the event log)
  and draw a trail.

- **DHCP and DNS servers.** A server's **Services** card with **DHCP
  server** and **DNS server** checkboxes (off by default): scopes with
  network, range, gateway, DNS servers, lease, exclusions, reservations and
  domain, suggested by the input helpers; zones with the records derived
  from the model's DNS names (read-only, with their source) and their own
  A, AAAA and CNAME records; listening address, forwarders, reverse zones.
  What a service still needs is reported as errors; validation of ranges,
  gateways, reservations, overlaps, records and relays; the checks
  `dhcp-no-server` and `dhcp-relay-no-server`. A host's DNS servers, a
  routed interface's DHCP relay. The diagram marks servers with **DHCP** /
  **DNS** badges (in the legend) and DHCP client interfaces with *DHCP
  client* and a reserved lease line.
- **DHCP and DNS in the protocol simulation:** DORA for every client in
  parallel, through relays, the lease applied (address, default route, DNS
  servers) and everything else waiting for it; renew at T1, rebind at T2,
  expiry; an exhausted pool (no answer, or a NAK); retries with backoff and
  a link-local fallback; DNS resolution by host name for Send test and test
  traffic (CNAMEs, NXDOMAIN, SERVFAIL, forwarders, timeouts, the cache) as a
  dependency of the connection. Labels such as *DHCPOFFER 10.10.10.100 ·
  lease 1 d*, *DNS A? web.campus.example*. Tables **Show DHCP leases**,
  **Show DNS zone** and **Show DNS cache**. The diagram writes a lease into
  its client's line: *10.10.10.100/24 (DHCP lease)*.
- **Per-object Simulation subsections** in the Edit tab (collapsed) for
  interfaces, networks with a VLAN, relations, DHCP scopes and DNS zones,
  with the same inherit / override / reset fields as a device's.
- **Spanning tree per port in the simulation:** 802.1D path costs by speed,
  root and designated ports, port priorities, root guard, edge ports
  (forwarding at once; without one a host port waits 2 × forward delay in
  STP mode), BPDU guard (err-disabling the port), shared links; MSTP and
  PVST with a root per VLAN.
- New example **`campus-services.yaml`**: a DHCP and DNS server for two
  VLANs (one behind a relay on a Layer 3 switch), a Layer 2 access switch
  with per-port spanning-tree settings, test traffic by host name.

- **Senders** in the protocol simulation: choose which devices you watch,
  in Start simulation… (after the protocols, open) and in the Simulation
  setup (collapsed, its heading summing the choice up: *Senders (3 of 23):
  hq-rtr1, muc-rtr, client-1…*). A filter box, **All**, **None**,
  **Selected in diagram**, **By type ▾**, **By group / site ▾**, and a
  checklist grouped by type or by group / site with icons, L2 / L3 badges
  and foldable groups with counts. Only the senders' messages and the
  exchanges they start (replies, errors, forwarded copies) are drawn and
  logged; the log counts the others, and **Show all senders** lists them.
  Endpoint test traffic comes from senders only; every protocol still runs
  on every device. The diagram's selection is preselected; the choice is
  remembered for the session. **Use as sender** / **Stop as sender** in a
  device's menu and in Actions; a ▶ badge marks the senders. Every message
  carries its sender and origin in the engine.
- The playback state beside Play and Step (*Playing*, *Paused*, *Paused:
  inspecting packet*), announced politely.
- Speeds 0.1× (the slowest) to 4×.


- **Device types ▾** filter, directly next to **Devices ▾** with the same
  look: a checkbox per device type the model uses (display names, with each
  type's number of devices; types the model doesn't use are left out),
  **Select all** and **Clear**; *Switch* has **Layer 2** and **Layer 3**
  under it when the model has both. The button and the status bar say what
  is shown (*Device types: 3 of 8*). Unticking a type hides its devices and
  what only they connect; nothing is deleted or moved; it combines with
  Devices (a device hidden by its type stays ticked there, *hidden: type
  Server off*); both views and exports; full keyboard support.
- **The simulation layout:** while a simulation runs, **Simulation setup**
  (the protocols, open, and the Layer 1–4 parameters, collapsed) replaces
  the Objects list, **Actions** (the selected object's network events, the
  active events, Send test, the device's Simulation settings) replaces the
  Inspector's tabs, and the **simulation panel** is docked under the
  diagram (Play, Step, speed, pacing, skip idle time, the time and Exit;
  status and the selected device's tables beside the event log). Its height
  is set with a keyboard-operable splitter and remembered. Narrower than
  1100 px the side panels narrow; below 860 px Setup and Actions are tabs
  above the panel (with Diagram in a window that is also not tall).
- **Pacing of the simulation** (`analysis/sim/pacing.ts`): every message
  travels its whole way (hop by hop and across switches in the physical
  view, along the whole relation in the logical view), fades in at its
  sender, pulses at its receiver, and a lost one shows ✕ where it was lost
  for about a second. **Readable** pacing (the default: about 1 s per hop,
  scaled by the link's latency, 0.6–3 s) or **Proportional to latency**
  (*1 ms = 1 s*), a speed of 0.25×–4× on top, **Skip idle time** (on;
  *⏩ 9.8 s skipped*), **Follow message** (a message and its replies hold
  the pace, with a trail), **Step** to the next message event; the sending
  and receiving devices are marked. Under reduced motion each message is a
  still labelled arrow for the same paced time. Pacing never changes what
  is simulated.
- `F6` / `Shift+F6` move the keyboard focus between the left panel, the
  diagram, the right panel, the simulation panel and a tool window.
- The protocol list gets a **Multicast** group, and each protocol says how
  many devices, relations, demands or streams use it.
- The event log can be filtered by protocol.


- **Multicast in the simulation.** IGMPv2 / v3 and MLDv1 / v2: querier
  election and takeover, general and group-specific queries, reports with
  random delays and v2 report suppression, leaves, expiry. IGMP / MLD
  snooping on switches: router and member ports, reports only to routers,
  fast leave, the snooping querier, unknown multicast flooded or dropped.
  PIM sparse mode (the DR's joins to the RP, Register and Register-Stop, the
  switch to the source's tree and the RPT prune), SSM and dense mode (flood,
  prune, graft); the RPF check, and trees that move when the unicast routes
  change. Streams from hosts, Join group… / Leave group / Start stream… /
  Stop stream as network events (from a host's menu and the window's
  Multicast section); Show IGMP groups, Show multicast table, Show
  multicast routes; IGMP / MLD in the packet inspector; multicast tests
  that list the members that received them. The start dialog's Layer 2 and
  Layer 3 get their eighth parameters (IGMP / MLD snooping, the query
  interval); the test traffic type multicast.
- **Multicast consistency checks:** `multicast-no-querier`,
  `multicast-no-rp`, `multicast-rpf-not-pim`.
- The example `protocol-simulation.yaml` streams an any-source and a
  source-specific group to receivers in two VLANs behind a snooping switch,
  with two queriers, a static RP, a link whose failure moves the tree and a
  VLAN without a querier.
- **Layers 3 and 4 in the simulation.** ICMP and ICMPv6 errors from where a
  packet stops (net and host unreachable, TTL exceeded, fragmentation
  needed / packet too big, port unreachable, administratively prohibited,
  reassembly time exceeded), quoting the packet's header, never about a
  broadcast or multicast packet or another error, rate-limited per device,
  none from a blackhole route; MTU per interface (`mtu`, else the default
  MTU) with IPv4 fragmentation and reassembly, and path MTU discovery. TCP
  (handshake, SYN retransmissions with exponential backoff and the
  connection timeout, RST from closed ports, data in segments that fit the
  path MTU, FIN and TIME_WAIT, keepalive) and UDP (answers, port
  unreachable); BGP's TCP connection retransmits its SYN the same way.
  Listening ports per device (its attribute, else the ports of the
  relations it serves). Firewalls apply their policy (the model's
  relations, an allow list, a stateful session table with timeouts; drop or
  reject). Load balancers (health checks, round robin / least connections /
  source hash, persistence) and proxies (upstream connect timeout, client
  timeout) relay TCP; monitoring systems ping the devices they poll by SNMP.
- **Layer 4 parameters** (Layer 4 – Transport (8)): TCP SYN retries, the
  initial retransmission timeout, the keepalive time, reply to closed
  ports, endpoint test traffic with its interval and type, the application
  response timeout; Layer 2 gets the default MTU, Layer 3 *Send ICMP
  errors*; the spanning tree mode can be off.
- **Test traffic and Send test…:** endpoints ping their gateway and test the
  servers of their service relations (or their own targets) every
  interval when test traffic is on; Send test… (a device's menu, the
  window) runs one ICMP echo, TCP connection or UDP request from any device
  to a device, interface, address, subnet broadcast, 255.255.255.255 or a
  group, with the data size, DF and keeping a TCP connection open. Results
  in the window, the status table and the event log.
- **The packet inspector:** a dot, or a message of the event log (also by
  keyboard), shows its frame layer by layer: MACs and what they are, the
  VLAN tag, the IP headers (TTL, DF, protocol, length, fragment), ports and
  TCP flags, ICMP type and code with the quoted header, the payload.
  Every message, a relation's too, carries its transport header.
- **Broadcast:** limited broadcasts stay in their subnet; directed
  broadcasts only where a router forwards them; broadcast pings answered
  only where that is on. **Highlight broadcast domain** on a device or a
  cable marks what a broadcast reaches. A loop of switches without
  spanning tree storms (warned in the banner and the window, MAC addresses
  moving); storm control drops the looping frames.
- **Dots by cast:** a circle for unicast, a square for broadcast, a
  diamond for multicast (explained in the window). The event log filters
  by layer and by cast; ARP and NDP messages have log lines of their own.
- **Show connections** (a device's open ports and connections with their
  states and timers) and **Show sessions** (a firewall's session table).
- **Wireless clients** are disassociated after their access point's
  client idle timeout and wait for the next beacon to come back.
- The example `protocol-simulation.yaml` shows them: pc1's test traffic
  (an open and a closed port of srv, the DMZ server behind a firewall that
  rejects, an address without a route), a path with a smaller MTU, and a
  lab loop without spanning tree that storms.
- **Simulation parameters for Layers 1–3.** Start simulation… opens a
  dialog with one collapsible section per layer (Layer 1 – Physical (8),
  Layer 2 – Data link (6), Layer 3 – Network (6)): latency, packet loss,
  loss-of-signal detection, link-up delay, default speed, flapping times
  and cycles; ARP timeout, retransmit and retries, NDP reachable time, MAC
  aging, spanning-tree mode; default TTL, OSPF hello, BGP keepalive, BFD
  interval × multiplier, VRRP advertisement, route recomputation delay.
  Every field has its default with its source, its unit and a range check;
  changed values are marked modified, with Reset per section and for all;
  the values are remembered for the browser session. The same sections are
  in the Simulation window, where a change applies at once (timers
  rescheduled, tables checked against new timeouts) and is logged.
- **One order of precedence** for every value: configured on the object,
  the device's attribute, the simulation's value, the default; every place
  that shows a value says which (`src/analysis/sim/params.ts`).
- **A device's Simulation section** in the Edit tab (collapsed, its count
  in its name): the attributes that apply to the device (ARP / NDP timers,
  TTL, boot time; route recomputation delay, ECMP paths; MAC aging and
  table size, spanning-tree mode and timers, LACP rate; HA failover; IPS
  fail mode and latency; IKE / Child SA lifetimes, rekey margin, DPD;
  service response time; VM restart time; SNMP polling; a cloud's latency
  and loss; an access point's association time), inherited values shown
  with their source, overrides written as one undo step, Reset to
  inherited. It stays editable during a simulation, where its changes apply
  at once (and Undo takes them back).
- **Network events**, several at once: Fail link / Restore on cables and
  relations, Start / Stop flapping on cables and ports, Shut interface /
  No shut, Power off / Power on (boot time, a fresh start; an IPS failing
  open or closed; VMs restarted on another server), from the in-diagram
  menus and from the window's Network events list, each event with its way
  back.
- **Layer 1 in the engine:** a frame takes its cable's latency plus its
  serialization time; packet loss from a fixed seed; ports notice a dark
  cable after the loss-of-signal detection time and come back after the
  link-up delay. Routers keep their old routes for their route
  recomputation delay; the spanning tree converges as its mode says.
- **The protocol simulation** (Simulate → Start simulation…): a freshly
  booted network (every ARP, neighbour and MAC table empty, every adjacency
  down, the interfaces up at t = 0) whose protocols exchange their messages
  as labelled dots, cable by cable in the physical view and along the
  relations in the logical view, with lanes per direction, labels placed
  where they cover nothing, at most 48 dots (the rest in the event log). Its
  window: Play, Pause, Step, speed 0.25×–10×, the simulated time, the
  protocols shown (grouped, Layer 2 first; changed at any time without a
  restart), failing a link, the ARP and MAC tables, the status table and a
  filterable event log. Every built-in protocol has a **simulation
  profile** in the registry (messages, transport, timers with their
  defaults and sources, states, failure and restore behaviour); the model's
  values are used where written, defaults are marked in the log. Messages
  over tunnels travel inside them (OSPF in GRE in ESP); protocols of the
  model's own send dummy packets in the relation's direction; the demands
  send data packets. Deterministic (a fixed seed), requestAnimationFrame,
  paused while the page is hidden; reduced motion: steps with static
  labelled arrows; exports: a still picture with a *Protocol simulation,
  t = …* note. It never changes the model.
- **Layer 2 in the simulation:** ARP (request broadcast, unicast reply, the
  waiting packet released) and NDP (solicited-node multicast, advertisement)
  before unicast traffic; multicast to the group's MAC; gratuitous ARP when
  an interface comes up and when a VRRP / HSRP master changes (with the
  virtual MAC); switches learning per port and VLAN, flooding within the
  VLAN, known unicast to the learned port; access ports untagged and trunks
  tagged except their native VLAN (the 802.1Q tag in the packet
  inspector), a VLAN interface reached through any bridge port of its
  VLAN, a disallowed VLAN dropped and a native mismatch leaking, both
  explained in the log; a spanning tree per VLAN on the bridge ports
  (BPDUs, LLDP and CDP where the model has their
  relations); LACP on aggregates; routers and Layer 3 switches rewriting the
  MACs and decrementing the TTL hop by hop, in the event log. Interfaces
  without a MAC get a generated, locally administered one, from a fixed
  seed, marked *(simulated)*.
- **ARP, neighbour and MAC tables** per device, hidden until asked for:
  clicking a device in the simulation offers **Show ARP table** (and **Show
  MAC table** for switches), the window lists them too; small movable
  non-modal panels, several at once, closed by Esc and when the simulation
  ends; entries with type, state, age and the time to expiry, the timers in
  effect (configured or default with its source) and a **timer scale**.
- **Failing a link** in the diagram (Fail this link / Restore link at the
  spot clicked, one link at a time; the window offers the same): dropped
  frames marked where they were lost, timers expiring (OSPF dead interval,
  BGP hold time, BFD, DPD, VRRP master down), states going down,
  reconvergence (LSU flooding, withdrawals), VRRP failover, traffic
  rerouted or lost; after the restore the full handshakes.
- **Layer 2 / Layer 3 switches** in the Edit tab (a **Layer 3** checkbox;
  making a configured Layer 3 switch Layer 2 asks first and lists what
  goes, one undo step), the diagram (an **L2** / **L3** badge on the icon
  and a Layer 3 glyph, in both views and exports, explained in the legend),
  the details, the object list, Find and the palette; the same rule in the
  Protocols card, the checks, the path tracer, Single points of failure
  and the simulation.
- **New example `protocol-simulation.yaml`**: hosts without MACs, a Layer 2
  access switch, a Layer 3 core switch routing two VLANs, trunks, a VRRP
  pair, a configured ARP timeout, an OSPF ring with costs, iBGP between
  loopbacks, BFD, IPsec with GRE and OSPF, PIM with a source and a
  receiver, a custom protocol on a one-way relation.

- **New example `ospf-reroute.yaml`:** OSPF costs that make one way
  preferred, a VRRP pair, a camera VLAN routed by one router, a one-way TAP
  cable and two demands.
- **New entries are ready to fill in:** after any create action (+ Add,
  Duplicate, Connect, an interface, loopback, port range, route, DNS name,
  address, protocol, VRRP group, attribute, endpoint, member port, underlay)
  the entry is selected and marked, its card opened and
  scrolled into view (smoothly unless reduced motion is preferred), and the
  cursor is in its first field with the proposed text selected; a new object
  is selected in the diagram with its outline row in view. The creation is
  announced to screen readers. Ctrl+Z in the untouched new field takes it
  back; after an undo the focus returns to the creating button and the
  selection to what it was.
- **A resizable side panel:** 480 px by default (was 410), with a splitter
  (drag, double-click to reset; a keyboard-operable separator with ← → Home
  End Enter); the width is remembered in local storage, the diagram keeps at
  least 360 px, and the tabs wrap instead of being cut off.
- **Analyze in tool windows:** every entry of **Analyze ▾** opens its own
  non-modal window over the diagram (`role="dialog"`, no `aria-modal`):
  movable by its title bar, resizable at its grip (both also with the arrow
  keys), foldable, dockable; its size, position, docking and folding
  remembered in local storage; never outside the browser window; one at a
  time (opening another replaces it); closed with × or Esc, the focus
  returning to where it was; `F6` moves the keyboard focus between the
  window and the page. Below 860 px wide (200 % zoom on most screens) it is
  docked: a full-width panel at the bottom, above the status bar, and the
  page never scrolls. The **Addressing overview** is one (a click selects
  without closing it); **Focus…** (`Shift+F`) shows the selected object,
  1–3 hops as a radio group, Focus and Exit focus (the banner stays);
  **Trace path…** (`T`) has From, To, VRF and the return path, and a hop
  table (device, in, out, addresses, route or relation, encapsulation) per
  path, the alternatives and the return path in labelled sections, Copy and
  Save as text, the path marked while it is on; **Single points of
  failure…** is a table (element, type, cuts off, relations down, impact),
  most impact first, sortable by every column and filterable, with Show in
  diagram per row, a short explanation, CSV and text (copy or save) of the
  rows shown.
- **Simulate ▾** holds **Start simulation…** and **Exit simulation**.
- **Input helpers in the Edit tab** (each an explicit action, one undo
  step, validated like typing, nothing written by itself): MTU chips (1500,
  9000, and for tunnels 1476, 1400 and the underlay's MTU less the
  encapsulation overhead), **Generate** for a MAC address (random, locally
  administered unicast, unique in the model, in the model's style, from
  `crypto.getRandomValues`), a **VRF combobox** (the VRFs in use with their
  counts; case-only differences flagged), VLAN IDs (next free, defined),
  an interface name that follows the device's pattern, the router ID from
  the loopbacks, AS numbers in use, VRRP / HSRP group numbers and virtual
  IPs on the segment, the registry's common parameter values, default
  route prefixes and a floating distance, an IS-IS NET from the router ID,
  a BGP end's peer AS from the other device. The palette offers *Generate a
  MAC address* and *MTU 1500* for the selected interface. A protocol
  defined in the model has a *Routing service* card (*Uses a router ID*).
- **Check `vrf-name-case`:** VRF names that differ only in case.

- **Routing services in the Edit tab:** a device's **Protocols** card shows
  the protocols it runs with their parameters (typed fields, choices,
  suggestions), the shared **Router ID** while one of them uses it (its
  loopbacks offered), an own router ID per protocol, one-click
  suggestions for protocols the device's relations use but it doesn't
  enable, **Enable a protocol…**, and **Disable** (listing what goes, one
  undo step). Interfaces get their VRRP/HSRP group card; relations of OSPF,
  BGP … a card with their per-end parameters. The palette has *Enable a
  protocol on the selected device…*; Find and the palette find protocols,
  AS numbers, router IDs and virtual addresses.
- **Checks** `protocol-not-enabled`, `protocol-unused`, `static-not-enabled`
  and `fhrp-group-mismatch`; `duplicate-router-id` per protocol domain;
  `vip-outside-subnet` on the interfaces' groups.

- **Static routes in the diagram and the editor.** The logical view shows
  each device's routes as a route table in its box (one per VRF), a line per
  route (`0.0.0.0/0 via 203.0.113.5 AD 250`), and a dotted line with an arrow
  from a route to the interface its next hop belongs to. A **Routes** switch
  in the toolbar's Filters hides them without moving anything. The Edit tab
  has a **Static routes** section per device (add, edit, duplicate, delete,
  each one undo step; an exit-interface picker and next-hop suggestions).
  Details, tooltips, **Find** (prefix, next hop, name) and selection include
  routes; a route is related to its device, its exit interface and the
  interface its next hop belongs to.
- **Port VLANs in the diagram and the editor.** The physical view writes
  each port's VLANs under its name (`A 10`, `T 10,20,30–39 · N 10`, `R · T
  10,20` for a routed port's tagged subinterfaces), draws trunks larger with
  a thick frame (in the legend) and marks a cable whose ports disagree with
  ⚠ *VLANs differ*. A port's card has a keyboard-operable multi-select
  **VLANs** combobox (the model's VLANs with their names; new IDs and
  ranges), a **Native VLAN** picker on trunks and a **Routed port**
  checkbox on a Layer 3 switch; a mode badge in words (*Access · VLAN 10*,
  *Trunk · 10, 20, 30–39 (native 10)*, *Routed*) in the card, the device's
  port list and, per cable, the Objects list; suggestions (*Same as
  Gi1/0/1*, *VLANs of the connected port*); **Assign VLANs to ports…** for a
  port range in one undo step; a switch port's missing VLANs as an error at
  the field and in Problems, which leads back to the field. A VLAN
  interface shows its **Bridge ports** read-only, by mode, each a link; it
  and its ports highlight each other. **Find** finds ports and cables by
  VLAN (`vlan 20`) and ports by mode (`trunk`).
- **Analysis module** (`src/analysis/`): address arithmetic for IPv4 and
  IPv6, routing tables (connected networks, static routes per VRF,
  longest-prefix match, distance, metric, equal-cost multipath, recursive
  next hops never through a default route) and a registry of **consistency
  checks**, each with a stable id, a severity and the fields it reads. Its
  findings appear in the Problems tab (with the check id, and a click opens
  the object) and at their field in the Edit tab; they never make a model
  invalid. Checks in this release: `route-nexthop-self`,
  `route-nexthop-unresolved`, `route-nexthop-recursive` (info),
  `route-nexthop-interface`, `route-exit-interface`, `route-duplicate`,
  `route-conflict`, `vlan-access-mismatch`, `vlan-trunk-mismatch`,
  `vlan-native-mismatch`, `vlan-access-trunk`, `vlan-unknown` (VLAN 1
  aside), `lag-member-vlans`.
- **Addressing overview** (Analyze → Addressing overview…, `I`): the
  networks of each VRF nested by containing prefix, with VLAN, name,
  members (device, interface, address, DNS name, DHCP), gateway or VIP, used
  addresses and size, utilization (IPv4 percent; IPv6 number of /64s), free
  ranges and the next free address; duplicate addresses, overlapping
  prefixes and addresses in no network. Filter, sort, a click selects the
  object in the diagram, Copy CSV and Save CSV. The Edit tab offers the next
  free address of a network when an address is added to an interface.
  Computed in `src/analysis/addressing.ts`.
- **Analyze menu** between Find and Help, for the analysis views.
- **Command palette** (`Ctrl+K`, `Cmd+K` on a Mac; Find → Command
  palette…): fuzzy search over every command (with its shortcut; an
  unavailable one disabled, with the reason) and every object of the model
  (devices, interfaces, cables, networks, relations, routes, locations);
  recent entries first; Enter runs or selects, Esc closes; the number of
  results is announced. The menus, the keyboard shortcuts and the palette
  now come from one command registry (`src/ui/commands.ts`).
- **Focus mode** (`Shift+F`, the ◎ Focus button under the diagram, Analyze →
  Focus on selection): only the selected object and what is within 1–3 hops
  of it, along cables (physical view) or relations (logical view). A banner
  names it, changes the hops and exits (also `Esc`); it combines with the
  other filters, positions are temporary, and leaving it restores the
  diagram and zoom exactly. Exports carry a *Focus* note. Computed in
  `src/analysis/focus.ts`.
- **Path tracer** (Analyze → Trace path…, `T`): from a device, interface or
  address to another, optionally in a VRF, by the model's connected
  networks, static routes and routes learned over the routing adjacencies
  (OSPF, IS-IS, EIGRP, RIP, BGP: `cost` per adjacency, else a hop count;
  longest prefix, administrative distance, equal-cost multipath), VRRP
  virtual gateways, the cables through switches in the network's VLAN, and
  tunnels with their encapsulation stack (GRE over IPsec) and underlay. The
  new **Analysis** tab lists the hops (device, interfaces and addresses, the
  route or adjacency, the encapsulation, the cables), the equal-cost
  alternatives, where and why a trace stops, and an optional return path
  that reveals asymmetric routing; Copy / Save as text. Both views mark the
  path (solid), the alternatives (dashed) and the return path (dotted);
  exports carry it with a *Path trace* note. A model-based approximation,
  computed in `src/analysis/trace.ts`; the routing tables now include the
  dynamic routes (`src/analysis/routing.ts`).
- **The mode banner** has a row per analysis mode on (simulation, focus,
  path trace).
- **Single points of failure** (Analyze → Single points of failure…): the
  cables, devices and LAGs whose failure alone partitions the physical
  network or brings down relations without a redundant underlay, found by
  propagating each failure through the model (`src/analysis/failure.ts`).
- **More consistency checks**, each with a positive and a negative test:
  `link-mtu-mismatch`, `tunnel-mtu` (with the encapsulation overhead it
  assumes in the message, added up over a tunnel stack),
  `link-speed-mismatch`, `link-duplex-mismatch`, `lag-member-speed`,
  `lag-peer-devices` (unless an MLAG pairs the peers), `lag-min-links`,
  `link-subnet-mismatch`, `address-reserved`, `vip-outside-subnet`,
  `duplicate-router-id`, `duplicate-mac`, `ospf-area-mismatch`,
  `ospf-network-type-mismatch`, `ospf-timer-mismatch`, `bgp-peer-as`,
  `bgp-session-type`, `tunnel-endpoint-mismatch`, `tunnel-underlay`,
  `relation-vrf-mismatch`.
- **Problems tab** in two parts, the file's own problems and the consistency
  checks; findings can be narrowed by severity and name the objects they
  concern as links; the checks a model changes are listed. **Model settings
  → Consistency checks** sets each check to its default, another severity or
  off. The Edit tab has MTU, minimum links, router ID, AS number, and per link
  end the port's speed and duplex; the device box shows `router-id` and `AS`.
- Example **`consistency-checks.yaml`**: one deliberate inconsistency per
  check.
- Example **`branch-routing.yaml`**: a dual-homed branch with a floating
  static default route, equal-cost routes to HQ, a blackhole, a guest VRF,
  host default gateways and a router-on-a-stick (a routed router port with
  subinterfaces, the switch's trunk with a native VLAN).
- Example **`vlan-ports.yaml`**: an L2 access switch (ports 1–10 in VLAN
  10, 11–20 in VLAN 20, a trunk uplink with a native VLAN), an L3 core with
  Vlan10 and Vlan20 bound to their bridge ports, a routed uplink, a LAG
  trunk, a router with a bridge port and its BVI, and deliberate
  mismatches (a native VLAN that differs, a VLAN one end doesn't allow).
- User Manual section *Static routes and port VLANs* with three
  screenshots; README screenshots of route tables and port VLANs.
- Tests: `test/analysis.test.mjs`, `test/routes.test.mjs`,
  `test/port-vlans.test.mjs` (the port model, validation, VLAN interfaces,
  every VLAN check positive and negative, editing, display),
  `test/sim-vlans.test.mjs` (port VLANs in the simulation), and self-test
  blocks for the routes UI, the Routes switch and its effect on exports,
  and the port VLANs on the VLAN example in both themes.

- **Relations and links attached to their interfaces.** In the logical view
  every interface a relation is bound to has a **port** beside its row on the
  side of the device box, and every relation starts and ends exactly there,
  found by the interface's id. Several relations on one interface leave its
  port side by side in parallel lanes; a relation bound to the device as a
  whole leaves from a separate, hollow **device-level port** beside the
  device's name. Each port has an **end label** with the interface's name and,
  for a tunnel, the underlay it is sourced from (`src: Gi0/0 203.0.113.1`).
  Routes leave the port on the side facing the peer, never cross another row
  or box, nest so that no route passes another port's stub or end label, and
  go around boxes corner by corner without two routes sharing a corner.
- **Physical view:** a cable to a device as a whole ends in a hollow square;
  the member ports of an aggregate (LAG, port-channel) are kept together and
  drawn in a bracket named by the aggregate; bending cables go around other
  devices together with their ports and port labels.
- **Pointing marks what belongs together:** an interface's row, port and end
  label and every relation and cable attached to it; for a relation or
  cable, the interfaces at its ends. In the diagram, in the Objects list and
  on the endpoints of the Edit tab, which also marks the two ends of a
  selected relation or link and says which port each is drawn from.
- Example **`port-bindings.yaml`**: several tunnel interfaces and
  subinterfaces per router, three relations on one interface, tunnels
  sourced from an interface and from an address, device-level relations, a
  LAG and a three-device relation.
- Legend entries for interface ports, device-level ports, LAG brackets and
  device-level cable ends.
- Tests: `test/ports.test.mjs` checks for every example, every Auto-arrange
  option, after dragging, with labels off and protocols hidden that every
  lane and cable end lies in the port area of the interface it references,
  that no lane crosses a box and no cable another port, and that end labels
  are beside their port and clear of text and lines; the browser self-test
  repeats this with real fonts, in both themes and on the exported SVG, and
  the viewport check at every window size and zoom.

- **Save model** and **Save model as…** replace *Download model…*. *Save
  model as…* saves to a file name and place you choose and links the model
  to that file; *Save model* (Ctrl+S) then updates it without asking (the
  browser may ask once for permission). In browsers without a save picker
  (Firefox, Safari) *Save model as…* says so and downloads a copy, which is
  not linked. *Open model…* through the browser's picker (Chromium-based
  browsers) links the opened file; a file read through a plain file input or
  dropped without a handle is never linked. A cancelled picker, a refused
  permission or a failed write is reported and keeps every change unsaved.
- **Auto-arrange** has three options in the toolbar: **Default** (the
  existing layout), **Compact** (the same arrangement with the empty space
  taken out, group by group) and **Spacious** (spread out by 1.4). All are
  deterministic and idempotent, in complete and filtered views.
- **Every interface is drawn:** ports without a cable as chips in their
  device box (physical view), every loopback and the virtual and tunnel
  interfaces as chips (logical view). Each can be selected.
- **Connecting in the diagram:** right-click a device or an interface, then a
  second one, to open a new physical link (physical view) or logical relation
  (logical view) in the Edit tab with both endpoints filled in; it is created
  only when it is complete and you press *Create*. Compatible endpoints are
  marked; incompatible ones are refused with the reason. Esc cancels. The
  keyboard equivalent is **C** on a selected device or interface and the
  connect bar. A logical interface can take part in several relations; only a
  relation that repeats an existing one is refused.
- The open example is marked in the **File** menu, with whether its model was
  modified.
- A **Help** menu next to **Find**. **User Manual** opens a large dialog with a
  short, task-by-task guide to the basic features (opening or creating a
  model, saving and exporting, the Physical and Logical views, finding and
  filtering, selecting and editing, connecting, Auto-arrange, keyboard
  shortcuts), illustrated with screenshots of the application. **License**
  names the license, the Apache License, Version 2.0, and shows its full text.
  Both are embedded in `netatlas.html` and work offline; they close with ×,
  Close or Esc and return the focus to **Help**.
- **Quick actions in the object list:** the row under the pointer shows
  **Duplicate** and **Delete**, the same actions as in the Edit tab (same
  confirmation, undo, selection and modified state). The row with the
  keyboard focus shows them too, and on touch screens the selected row. Their
  accessible names say the action and the object (*Delete device hq-fw*).
- **Dark and Light themes, Dark by default.** A toggle at the right end of
  the toolbar with a tooltip and an accessible name that say the theme in
  effect and what a press does. The choice is remembered in the browser,
  never in the model, and is in effect before the first paint (no flash of
  the other theme); without a stored choice, or without storage, the theme
  is Dark. The whole application and
  the diagram are drawn from one set of design tokens (WCAG 2.2 AA in both
  themes; dark grey surfaces, off-white text, calmer accent and status
  colours); cable and protocol colours are adjusted per theme so every line
  keeps 3:1 contrast.
- **Exports in the selected theme.** PNG and SVG are drawn in the theme on
  screen. The SVG carries resolved colours and an explicit background (no
  stylesheet, CSS variable or `prefers-color-scheme`), so it looks the same in
  every viewer; the PNG has the same colours on an opaque background.
- **Every address in the diagram.** Each device's box holds an entry per
  interface with its name, addresses (IPv4 then IPv6, secondary and dual
  stack together), VLAN, VRF, DHCP, MAC address, tunnel source and
  destination and member ports, in a monospace font and never shortened.
  Membership lines carry every address of the device in the network; cables
  show their cable id; addresses in `attrs` (VRRP / HSRP virtual addresses,
  router IDs, NAT and peer addresses …) are written next to their device,
  interface, network, cable, relation or group. Auto-arrange reserves the
  room they need.
- **No overlaps, or a note when there are.** A label with no free place next
  to its line takes the nearest free place, tied to it by a dashed leader
  line; an overlap made by moving nodes by hand is reported over the diagram.
- The left panel is titled **Objects** (*Select, duplicate, or delete*), a
  region with that name and a heading for assistive technology; the right
  panel is named *Inspector* for screen readers.
- **The selection in the Edit tab.** The part of the configuration that
  belongs to what is selected (in either view or the object list) is marked
  with a tint, an accent bar and a *▸ Selected* tag, and `aria-current`: the
  object's header, the selected interface's card, or the very field of the
  line that was clicked in the diagram (an address, VLAN, VRF, DHCP, MAC,
  tunnel end, member ports, a network's prefix, a cable id, an attribute).
  It is scrolled into view when off screen (smoothly, unless reduced motion
  is preferred), never moves the focus, and follows edits, undo / redo,
  renames and view switches.
- The example **addressing.yaml**: a router with many interfaces, dual-stack
  and secondary addresses, VLAN subinterfaces, tunnels and long IPv6
  addresses.

### Changed

- **Multicast data is shown as a flow.** Each copy of a datagram is on its
  cable from the moment it is forwarded, on every cable of the tree at once,
  instead of waiting for the copy before it to arrive on screen. A join or a
  leave now shows with the next datagram.
- **Moving packet labels stay with their dots.** A label keeps the place
  (side and distance) it got when its dot appeared and moves with it,
  passing over a name or another label for a moment instead of jumping
  away; every moving dot keeps its label. Background labels stay with one
  dot. Static labels, addresses, badges and indicators keep their rules.
- **Snooping badges fit their text**: each border ends just after its
  words; the block still keeps its place while roles change.

- **The private house: the core is the snooping querier of VLANs 10, 20
  and 30** (it was of VLAN 20 only). Without a querier, VLANs 10 and 30
  learned no multicast router port, so a stream stayed at the first switch
  and a member's report never left the switch it reached.
- **The snooping table tells router ports from member ports** (*multicast
  router port: every group goes there … not a membership*, *member port:
  IGMPv3 …*), lists each VLAN's role as the badges do, and says the
  unregistered policy.

- **The animation no longer holds the simulation.** The simulated clock
  runs at its own rate (1 s per real second × the speed in Readable and
  Real time pacing, 1/scale in Proportional), at most 25 ms of work a
  frame (*· behind* when it can't keep up). Independent operations — timers,
  startup queries, two sends, a stream and a send — run side by side; a
  slow exchange on screen delays nothing else. The dots keep each
  operation's causal order: a hop after the one before it, an answer after
  its request, a packet released by ARP after the ARP reply (the engine
  records the delivering flight as `Flight.cause`). A send's next message
  no longer comes "as soon as the last was seen" but at its interval.
  An exchange whose dots would lag more than 15 s is cable activity.
  Idle time is skipped only in Readable and Proportional pacing.
- **Bundling keeps every protocol visible:** besides the 6 exchanges, up
  to 3 more of protocols with nothing on screen are drawn, so a startup
  burst of DHCP / ARP / NDP never hides an IGMP query or a Hello.
- **Follow message** keeps its conversation drawn; it no longer holds the
  clock.

- **Flapping is an interface action only.** A cable's menu no longer has
  Start / Stop flapping, and the simulation refuses a cable as a flapping
  target (*… is no interface: flapping is an interface action*); a port
  flaps, its cable goes down and up with it, the port stays
  administratively up. One cable flaps from one end at a time (the other
  end's attempt says which end flaps).
- **Members stay members:** a join's membership lasts until the host
  leaves; its answers to the queries keep the network's entries alive, and
  a leave stops them for good (no later answer, whatever queries come).
- A join of Network events is recorded by the first device that learns
  it: a snooping switch's port (*membership recorded by sw (VLAN 1, port
  p4)*) or a multicast router.
- Network events has five actions: Send network packets, Join multicast
  group, Leave multicast group, Start multicast stream, Interface actions.

- **Snooping enabled never floods a group without members.** A switch with
  snooping enabled sends a group only to the ports where a member of that
  group reported it in that VLAN, and to its multicast router ports; a
  group nobody joined goes to the router ports only (before: flooded by
  default, the *unknown multicast* setting). Reports and leaves go to the
  router ports only, queries and other link-local groups are flooded.
  Disabled (or not configured) floods the VLAN. Where a stream ends at a
  switch for want of members its event says so (*forwards 239.20.0.1 to no
  port in VLAN 20: no member reported it there …*).
- A switch's snooping querier queries from its VLAN interface's address
  only (before: 0.0.0.0 without one) and only where its snooping is
  enabled; the log says when it can't.
- The device menus' tables: **Show IGMP / MLD groups**, **Show snooping
  table** (was *Show multicast table*), **Show group memberships**; the
  status side's tabs *IGMP / MLD*, *Snooping*, *Memberships*. Only switches
  have a snooping table (not access points).
- **Simulation parameters, Layer 2:** 7 rows (IGMP / MLD snooping left it).
- The device lifecycle badges (*⏻ Off*, *↻ Booting*) are the status
  indicator now, on every device; an external network says *External*,
  a passive object *Passive* (before: no badge).
- **A stream of Network events' interval is real time** (before:
  simulated time, so in Readable pacing a 1 s stream showed a datagram
  about every 10 s, and a second stream took turns with the first). Its
  event says so (*every 1 s of real time*), counts the datagrams its
  source sent, and says when its source is off (*not sending: srv is
  off*). The model's own streams keep to simulated time.
- **A booting device is marked apart from one powered off** (blue dashed
  outline instead of red dotted).
- **Power off is not offered** for an external network, a patch panel or
  a TAP.
- **The scenario's dots beyond 6 exchanges at once** are cable activity
  instead of more dots (before: up to 48 dots, the rest not drawn).
- **Send test is Send network packets** (its form and a device's menu
  entry); **Join group…** and **Start stream…** are **Join multicast
  group…** and **Start multicast stream…**.
- **The Actions panel has no object list any more,** and Network events no
  table viewers (Show ARP table …): those are in the diagram's menus and on
  the simulation panel's status side, as before. Fail link and Power off
  are started from the diagram's menus and listed in Active events. The
  list of latest tests under Send test is replaced by Active events.
- **Send test's interfaces are options "name - address"** (several
  addresses of one interface listed with commas as a source, as separate
  destinations), a device with one interface shows it as text, and the
  long status line under From is gone. A device that can't send says so in
  a few words (*Cannot send IP packets*, *No IP address*, *Powered off*).
  Join group… and Start stream… label their interfaces the same way.
- **Send test's protocol starts unselected and the port empty:** the port
  is asked for only for TCP and UDP and is cleared when it stops applying
  (before, it started at 80).
- **Auto-arrange orders rows by exchanges too**, as it already did blocks:
  two devices of a row are exchanged when that makes the cabling shorter
  and less crossed, and a cable whose straight line runs through a third
  device counts against a placement. All three strategies start from this
  ordering. Arranging a model of a few hundred devices takes longer (about
  1 s for 300 devices, 0.7 s before); above 400 devices the exchanges are
  skipped.
- **Cables go around a device on the side that crosses nothing**, when
  either side would do: each cable is routed again knowing where the others
  run. Over all examples, crossings fell from 26 to 15 (Default) and from
  24 to 14 (Spacious).

- **VPN gateway** is the display name of the type `vpn_gateway` (it was
  *VPN Gateway*), in sentence case like *Access point* and *Load balancer*:
  every place shows the registry's name, and a type named inside a sentence
  keeps its acronyms (*VPN gateways*, *IDS/IPS*, not *vpn gateways*). The
  identifier, the behaviour and labels written in a model are unchanged.

- **Send test runs at once**: a test is sent at the current simulated
  time, in parallel with the traffic on screen, after only its real
  dependencies (ARP / NDP, DNS, a DHCP lease, the TCP handshake). Its
  messages and answers (replies, ICMP errors, RSTs) are always shown,
  whatever the senders and the protocols ticked, take display priority at
  the dot limit, and while the test is on its way it alone sets the pace
  (as Follow message does). Paused, Send sends at the current time and
  the panel says it starts when the simulation plays.
- The logical view's typical hop (what readable pacing scales by) is two
  cables, fixed for the whole simulation, instead of being learned from
  its first 64 hops.

- **The simulation indicator** is a thin solid 2 px border inside the
  diagram (3:1 or more in both themes, `pointer-events: none`) and the
  label *◈ Simulation running*, instead of the hatched frame.
- **One layer scale** for the whole page, as tokens in `:root`: diagram <
  overlays < panels < toolbar < menus / popovers < tooltips < dialogs <
  announcements. Every `z-index` uses it.
- **Supports Layer 3:** a switch's Layer 3 checkbox is now *Supports Layer
  3* (tooltip *Routing, routing protocols, and gateways*). On a Layer 2
  switch the routing protocols are listed disabled in a group *Requires
  Layer 3* with the reason, nothing of Layer 3 is suggested, and relation
  endpoint pickers, the input helpers and the palette follow the same rule.
- **Precedence** has an object level: configured → object → device →
  simulation → default; values show the object they come from.
- The simulated built-in `dhcp` relation is only drawn now (its messages
  come from the DHCP servers of the model).
- A DHCP interface's entry says *DHCP client* (was *DHCP*).
- A device's DNS names: the hint no longer says that no record is created
  (a DNS server's zone answers them).

- **Independent protocol exchanges run in parallel.** The cause of the
  one-after-another display: each session started at its own random moment
  between 0.2 and 1.7 s (and the boot announcements between 0 and 0.9 s),
  and the periodic timers kept those phases; a hop takes about 0.1 ms of
  simulated time, and the readable pacing holds the simulated clock at the
  first arrival on screen, so a message that started more than a hop later
  could only be drawn after that dot arrived, three seconds later. Now
  everything is scheduled by its actual preconditions only: every cable
  comes up after the link-up delay, every session and multicast or
  broadcast protocol starts the moment its interface is up, all together,
  with a seeded jitter of less than a hop (timers too, without drifting);
  unicast waits for its own next hop's ARP; BGP connects the moment there
  is a route to its peer (no more polling every second); what runs over a
  tunnel waits for the tunnel instead of being dropped, a PIM Register for
  a route to the RP, a Join for its RPF route (a wait, no longer *cannot
  join*); BFD for its client session; an aggregate's traffic for LACP to
  bundle a member; a tunnel's own keepalives run over the interface of its
  source. The event log has *waiting* rows with the reason and groups the
  events of one moment; the packet inspector shows a message's *Timing*
  (caused by, waited for). The dot limit and the pacing never change a
  simulated time.
- **The simulation panel is its header and exactly three rows** of the
  status and of the log by default, measured from the rows and headers as
  the theme and zoom make them, and that is its minimum; the panel is never
  taller than the diagram. Remembered under a new key
  (`netatlas.simPanelHeight3`); a double-click resets it. The status has a
  one-line summary like the log's, so both tables start level; the log
  stays at its newest rows when the panel's height changes.

- **Slower default pacing:** about 3 s per hop (2–6 s by relative latency,
  before 1 s, 0.6–3 s), a dot never faster than 70 px a second at 100 %
  zoom, 0.6 s across a switch, the arrival pulse and a lost message's ✕
  1.5 s. Measured in the browser, the configured pacing was applied; the
  dots were fast because the time per hop did not depend on the length of
  the line on screen and was short.
- **The packet inspector pauses only while it is in use:** opening it from a
  dot or a log message pauses; closing it, leaving it (a click or the focus
  elsewhere) or losing sight of it plays again, unless the user paused.
  Follow message plays on beside it.
- **A smaller simulation panel:** about a quarter of the window by default
  (24 %, at least its toolbar and 3½ rows), its height remembered under a
  new key (`netatlas.simPanelHeight`); its table rows are one line each.
- The event log waits for new events while the pointer is on it or the
  keyboard in it, so that a row doesn't move away under a click.


- **Start simulation…** puts the protocols first: open at the top, grouped
  by layer with counts, Select all and Clear per group and for all; the
  Layer 1–4 parameters collapsed below, a collapsed layer saying how many
  of its values are modified (*Layer 3 – Network (8) · 2 modified*, also in
  its accessible name). Start is the primary action, `Enter` starts, `Esc`
  cancels; the focus starts on the first protocol; with the parameters
  collapsed it fits without scrolling at common window sizes, only the
  protocol list scrolls. The choice of protocols is remembered for the
  session, like the parameters.
- The device tables (ARP, MAC, connections, sessions, IGMP, multicast)
  show in the simulation panel instead of floating panels; only the packet
  inspector floats.
- The Objects panel has no subtitle any more (and its region no
  description).
- The Filters ▾ overflow order is Routes, Networks, Groups / Locations,
  Labels; Devices and Device types always stay in the row.
- The simulation's speeds are 0.25×, 0.5×, 1×, 2× and 4× (they now apply
  to the paced display, not the simulated clock).
- The size limit of the built file in the build test is 4 MiB.


- **PIM and IGMP in the simulation** are no longer just the relations'
  messages: the multicast data follows the trees PIM builds (a router
  without an RP for a sparse-mode group joins nothing; the old fallback,
  the PIM router with the highest router ID, is gone: the check
  `multicast-no-rp` reports it). An IGMP relation's `group` is the host's
  join; a demand to a group is a stream.
- **The MAC table** shows only entries learned by the current time (a
  frame's way is decided when it is sent).
- **ARP Requests are labelled by their cast:** *ARP Request (broadcast):
  who has 10.0.0.2?* (a refresh: *(unicast)*); the full *Who has … Tell …*
  is in the event log.
- **The simulation's timing is real:** a message takes its latency and
  serialization time instead of a fixed 0.3 s per cable; the playback slows
  down while a message is on its way so that it can still be followed, and
  the event log shows times to the microsecond. One link at a time is no
  longer the limit, and the in-diagram menu says *Fail link*.
- **Simulate → Start simulation…** replaces the greyed-out placeholder
  *Protocol simulation…*: available with a model when no simulation runs
  (unavailable without one, and while one runs: *A simulation is already
  running*); Exit simulation the other way round. The banner offers
  **Simulation window**.

- The side panel has six tabs: the **Analysis** and **Simulation** tabs are
  gone; their content lives in the tool windows.
- **Static routing is no longer a protocol:** removed from the registry,
  Enable a protocol…, the suggestions and the checks (`static-not-enabled`
  is gone; `protocol-unused` no longer looks at routes). Static routes work
  on every Layer 3+ device whatever it enables; the examples no longer
  write `static: {}`.
- The path tracer and the failure analysis use only the protocols a device
  enables (an adjacency forms between devices that both enable its
  protocol); iBGP or eBGP follows from the two local AS numbers; a VRRP
  gateway's active member is the group with the highest `priority`. The
  diagram writes the router ID and the AS number only where they apply, and
  a group's virtual address in its interface's entry (`VRRP 10 10.10.10.1`).
- Every example enables the protocols its devices run.

- **Address arithmetic** compares addresses and prefixes byte by byte (no
  BigInt) where the routing tables and the simulation call it often.

- **`enterprise-wan.yaml`** routes end to end: the firewall's two router
  ports share a transit VLAN (`vlan5`), the firewall and the core switches
  have transit addresses (so their OSPF adjacencies can form), the servers'
  gateway is a VRRP address, and host routes keep the tunnel endpoints on
  the internet uplinks.

- The examples and fixtures write VLANs on their ports instead of per-end
  network lists; every switch port has its VLANs. Cable labels no longer
  list networks (the port labels carry the VLANs).
- A Problems entry puts the cursor in the field it is about, when that is
  an editable field.
- Making a Layer 3 switch a Layer 2 switch also lists its routed ports
  (they need their VLANs afterwards).
- Logical-view routing: a relation whose route has to go around a box turns
  beyond the end labels of the rows it passes (the stubs are nested again with
  the turn the route really makes).
- The File menu scrolls inside a short window a little earlier, so its last
  example is always reachable.

- **A relation is nested in a tunnel's tube only when both are bound to the
  same interfaces.** GRE on a tunnel interface carried over IPsec between the
  WAN ports is drawn from its own ports, and its label says *(over IPsec)*;
  OSPF on the same tunnel interface as GRE is still drawn inside it.
- A physical interface a relation is bound to has an entry in the logical
  view even without an address (its relations attach to it).
- **Auto-arrange** (all three options) leaves room for ports, stubs and end
  labels: rows with ports are taller, and devices, networks and hubs keep
  their ports' reach apart. Logical diagrams get somewhat larger (8–35 % per
  side for the examples); stored positions don't change, but a view arranged
  with an earlier version shows *edited since arranged* until it is arranged
  again.
- A group's kind (e.g. *SITE*) is kept free of labels, like its title.
- DNS chips are a little higher, so their text stays inside at small zoom.

- The **Find & Filter** menu is now called **Find** (also its tooltip and
  accessible name), to save room in the toolbar. *Find in diagram…* and
  *Filter object list…* are unchanged.
- The dashed frames of the **View**, **Auto-arrange** and **Filters** groups
  are clearly visible: their colour has at least 3:1 contrast against the
  toolbar in the light and the dark theme. Same frame and spacing for all
  three.
- While a dialog is open, the page's one-key shortcuts (P, L, A, C, arrows …)
  no longer act on the page behind it.
- The **View** menu (Find in diagram…, Filter object list…) is now called
  **Find & Filter** (also its tooltip and accessible name), so it isn't
  mistaken for the **View** group of Physical / Logical. Its entries,
  shortcuts and behaviour are unchanged.
- The Find & Filter menu (then called View) says what its entries work on: **Find…** is now **Find in
  diagram…** (`/`), **Filter outline…** is now **Filter object list…** (it
  narrows the model outline; the diagram is not changed). Hover texts, the
  Find bar's accessible name and the outline filter's placeholder follow.
- The File menu says *model* in every entry (New model, Open model…, Save
  model, Save model as…, Close model) and uses "…" exactly where input
  follows; the start screen's card is **Open model…**.
- **Modified** is now a comparison with what was opened or last saved: undo
  back to that state clears it. The file name in the status bar shows a small
  dot and says how the model is saved; no button changes its border colour.
- The *Auto-arrange* label sits above its three buttons, and label and buttons
  share a subtle dashed frame; the label stays visible in a narrow toolbar.
- **View** (Physical, Logical) and **Filters** (Devices, Labels, Groups /
  Locations, Networks, Endpoints, Servers and the Filters drop-down) are
  grouped the same way: a label above the controls, in the same dashed
  frame. In a window 400 px high or less the three labels are hidden (they
  remain the groups' accessible names); the frames stay.
- The Auto-arrange option the view on screen is arranged with is selected and
  disabled; the check mark and edit icons are gone. The state is derived
  from the current positions of the complete or filtered view, and the `A`
  key (Default) follows it.
- The **Edit** tab groups each object's fields into titled cards (Identity,
  Placement, Ends, Cable, Addressing, Protocol, Endpoints, Underlay, Notes,
  More); the **Details** tab shows its sections in the same cards.
- The logical view shows every loopback (there was a limit of three), and
  every address of a loopback (it showed the first one and "+N").
- Chips of uncabled ports show their full names; a long run of similar names
  no longer writes the shared prefix once.
- The logical view shows every DNS name of a device (it showed two and
  "+N more names").
- In the logical view a device's box holds its interfaces and DNS names, and
  lines attach to the whole box. Group titles are drawn above the lines, with
  a halo.
- **Compact** keeps room for the port labels on the facing sides of two
  devices side by side, as **Default** does.
- The number in a multipoint hub is written in the text colour (the ring
  keeps the protocol's colour), and the light theme's muted text, selection
  and line colours are a little darker, for WCAG AA contrast.
- The example *device-types.yaml* has six free ports on its access switch.

### Removed

- The **`gateway`** and **`proxy`** device types (converted by behaviour:
  a VPN gateway, a router, a System, a Security gateway, a server …), and
  with the proxy its request relaying and its two simulation attributes;
  the Proxy service brings them back as a service of a server, VM or
  container.
- The **hypervisor** as an implied role of a server cabled to VMs (VMs and
  containers are no longer cabled), and the device-level `vm_restart`.
- The **Endpoints** and **Servers** toolbar switches, their overflow
  entries and commands (Device types ▾ replaces them).
- The floating **Simulation window**, its command and the banner's
  *Simulation window* button.


Development features of this version that never were in a release; the
live protocol simulation replaces them.

- **Scenarios:** the `scenarios:` section (now an unknown key), saving,
  playing and stepping through them, the Simulation tab, **Simulate failure
  of selection** (`X`), **Previous / Next step** (`[` `]`).
- **Scenario templates**, **risk groups** (`risk_groups`, now an unknown
  key, and their Edit-tab fields), planned maintenance (`maintain`) and the
  `group` / `risk` step targets.
- The **traffic animation** of scenario steps (the flows themselves,
  `src/analysis/traffic.ts`, stay for the protocol simulation).
- The **Analysis** side tab (the path tracer and the single points of
  failure are tool windows now).

### Fixed

- **Multicast seemed to go on for about 10 s after a leave.** Forwarding
  stopped when the protocol said (the leave's last member queries, 2 × 1 s),
  but the display chained each copy after the one before it, so a 5-hop
  path showed every datagram about 13 s after it was forwarded: dots kept
  reaching the receiver for ~18 s after the leave. Now at most the 2 s of
  the pending leave plus one hop's display time.
- A membership a leave shortened went at the next second's sweep, up to
  1 s late; switches and routers now drop it exactly when the last member
  queries are over, and the log says why (*nobody answered the
  group-specific queries after the leave*, no longer *no report within the
  membership interval*).

- **The NAS got nothing after joining the laptop's group in the private
  house.** The laptop and the NAS are in the same VLAN 10, but VLAN 10 had
  no querier: dist had no router port, so the laptop's stream ended at
  dist, and the NAS's report, sent to router ports only, never left the
  core — which showed the membership while the stream never came. With the
  core querying VLAN 10, dist forwards to its router port up, and the
  NAS's join is delivered from the next datagram, without a restart or an
  extra query. The thermostat's stream going to the core without a receiver
  was correct (the router port), and stays so.
- A switch that is the VLAN's querier itself no longer says *no querier
  there* when a group has no member (it says it is the querier and no
  multicast router is there).

- **No IGMP traffic after starting the simulation in the private house.**
  The core's first query was due at t = 2 s (its first port up after the
  link-up delay), but the clock waited for the startup burst's dots (DHCP,
  ARP, NDP of every host) to arrive, tens of seconds of real time, and the
  query then often wasn't drawn because the 6-exchange limit was full.
  Now it is sent at 2 s simulated, about 1 s real after Start, and drawn
  within about a second; the second startup query follows at 33.3 s. IGMP
  is also offered under the protocols to tick in the house (the core's
  VLAN 20 snooping querier), so it can't be filtered out unseen.

- **Multicast without a member reached the hosts in the private house.**
  The thermostat's VLAN 20 stream was flooded by the distribution switch
  to the first-floor access point and by the core's switching to ap-b and
  the TV, with nobody joined: snooping was on by default but *unknown
  multicast* defaulted to *flood*, so a group without members went to
  every port of the VLAN. The core never routed it (it runs no PIM); its
  flooding was Layer 2. Now both switches snoop VLAN 20 explicitly, the
  core is the VLAN's snooping querier, and the stream goes to the core and
  stops there until a device of VLAN 20 joins; then only towards it.
- **A port whose link went down kept its snooping entries** until they
  aged out; it now loses its member and router ports at once (logged).
- **Real time pacing stood still after a Step.** A Step or Next exchange
  (or a jump) moved the simulation ahead of the real-time clock's
  reference, and the clock waited until the display caught up with it;
  it now goes on from where the simulation was left.
- **Multicast from Network events was not drawn.** A join's reports and a
  stream's datagrams were generated and forwarded, and their events
  listed, but the diagram draws only the protocols ticked in the setup,
  and a model without multicast (the private house) has no IGMP or stream
  protocol to tick; the senders could hide them too. They now carry their
  event's id, as a send's messages do: drawn whatever is ticked, marked in
  the log, opened from the event, with the stream's event saying where its
  copies stop.
- **An answer took the sender's VRF.** A packet delivered to a device kept
  the VRF of the interface it was sent from, so the answer was routed there:
  core's ping from VLAN 30 (VRF *guest*) to the guest phone was answered,
  but the phone looked for 192.168.30.1 in VRF *guest*, which it doesn't
  have, and the ping timed out. A packet is now delivered in the VRF of the
  interface it arrives on, as routers already forwarded it.
- **Send test left out DHCP clients.** Its source list kept only devices
  with a configured address, so a client like *guest-phone* in
  `private-house.yaml` could not be chosen, and the list was built once.
  The engine could already send from it (the test waited for the lease).
- **A test waiting for a DHCP lease waited forever** when DHCP got no
  answer; it now ends *not sent* with the reason.
- **`private-house.yaml`: the core's cable to the DSL router crossed its
  cable to the NAS** (Default and Spacious): the cable went around the NAS
  on the side of the NAS cable.

- **The Objects list's headings moved when a section was folded or
  unfolded.** A folded section had a smaller top margin than an open one
  (4 px instead of 10 px), so the heading itself jumped by 6 px, for an
  empty section too; the caret also changed glyph (▸ / ▾). Every section
  now has the same spacing, the caret is one glyph turned by a transform,
  the heading's parts share one line box (a folded section's badge changes
  nothing), and the keyboard focus stays on the heading (or *Collapse all*)
  after it is pressed. The sections below still move up or down.
- **The simulation routed a packet in its sender's VRF at every hop.** A
  router now looks it up in the VRF of the interface it came in on, as the
  path tracer does, so traffic between VRFs takes the routes of its VRF.
- **A relation's exchange through NAT** (an HTTPS session from a NATed
  client to a server on the Internet) was answered to the client's own
  address; the server now answers the translated address it came from, and
  the NAT translates it back.

- **Test messages were delayed.** A test sent while many dots were on
  screen was not drawn at all (beyond the 48-dot limit, or from a sender or
  protocol not chosen); hops that are not drawn do not hold the simulated
  clock, so the simulation ran through the test unseen (idle skipping
  jumped past it too) and only its result appeared. A drawn test's next hop
  could only be processed once every message on screen that arrived
  earlier in simulated time had reached its end on screen, seconds later.
- **The first packets moved faster than later ones.** The display clock
  took its reference when the animation was scheduled, before the
  simulation layout was set up, so the first frame counted the setup time
  (up to 250 ms, and a negative step before it); the hops on screen jumped
  ahead. In the logical view the typical hop was still being learned
  during the startup burst, so the first hops were paced on another
  scale. The clock now starts with the first frame drawn, a frame counts
  at most 100 ms, and the typical hop is fixed.
- **The "Editing is paused" notice stayed after Exit simulation**, with a
  greyed-out Exit simulation button, a read-only form and the outline's
  Add buttons disabled: stopping the simulation brought the Inspector back
  while the editing lock was still set (it was cleared just after, and
  nothing drew the Inspector again). The lock is now cleared first, and the
  notice is shown only while a simulation runs.

- **Menus behind the simulation frame.** The top bar's menus (and the
  palette, the in-diagram menu and the packet inspector) could appear
  behind the simulation frame and the simulation panel's splitter: the top
  bar, the canvas and the panel are container-query containers, and
  `container-type` makes each a stacking context, so a menu's z-index only
  counted inside the top bar, which came before the canvas in the page.
  The regions now have explicit layers on the new scale.
- The Find bar's results were covered by the side panel at narrow widths.
- A click on a checkbox in the Edit tab was lost when a field was still
  being typed in (the commit re-rendered the form), or right after a button
  whose own click had landed elsewhere.
- A scripted or stale choice could enable a routing protocol on a Layer 2
  switch.
- A broadcast domain counted a cable whose far end the spanning tree
  blocks.
- Skipping idle time could run hours ahead on a slow machine: an idle jump
  cut short by its work budget started a new jump the next frame instead of
  going on to the same end, so it never rested. It now goes on, and rests.

- A jump over idle time could do minutes of work in one frame when most
  messages were hidden; it now does at most 25 ms per frame.
- Messages that were not shown (another view, a hidden protocol) took
  places of the 48-dot limit.


- `Esc` on the Devices ▾ button (not only inside its list) closes the list.
- A collapsed parameter section's fields were laid out (though hidden) and
  could make the Start dialog scroll.


- In a narrow toolbar, switching off a filter that sits in the **Filters**
  drop-down could move the filter group to another row, after which the
  button no longer counted it (*Filters · 1 off*). The group now keeps room
  for the button's longest label, and the row settles in one pass.
- Physical view: a port's VLAN line no longer overlaps the name of the
  port below it or the title of a group (the rows and frames keep room for
  it), the ⚠ of a cable whose ports differ is
  kept clear of other labels, and a cable no longer runs through a device
  when its way around starts at another port of that device.
- In the **View** and **Auto-arrange** groups, a hovered or keyboard-focused
  segment lost part of its border (e.g. the right edge of *Default*): the
  next segment, which shares that border column, was drawn over it. A
  segment whose border changes is now drawn above its neighbours, in every
  state and at every zoom.
- On the start screen, **Labels**, **Groups / Locations** and **Networks**
  were still enabled; now every diagram filter (and the **Filters**
  drop-down) is disabled until a model is open, and shows its default.

### Known limitations

* The protocol simulation is a teaching and planning model, not an
  emulator: timers and protocol state follow the RFCs where stated, but
  convergence details (spanning tree, OSPF flooding, BGP policy) are
  simplified, and IGMPv1, statically configured multicast router ports and
  vendor variants of unregistered-multicast handling are not modelled.
* Auto-arrange reserves no room for the simulation's per-VLAN snooping
  badges; they are placed in free space beside their switch.
* Real-time streams follow the browser's frames: a datagram goes in the
  first frame at or after its moment; a busy model can fall behind real
  time (*· behind*).
* See the README's "Limitations" section for details.

## [0.1.2] - 2026-10-02

NetAtlas 0.1.2 is still one self-contained, offline HTML file
(`dist/netatlas.html`) with no third-party code. It reads and writes YAML
model format 1 (`netatlas: 1`).

### Upgrading from 0.1.1

Model format 1 was tightened in this release. Some keys that 0.1.1 accepted
are now rejected, each with an error that says what to write instead;
nothing is converted, guessed or dropped, and a file with errors still opens
as a draft so it can be fixed in the editor:

- a network's `cidr` is **one** prefix (a list, even of one, is an error):
  make one network per prefix;
- a link end's `vlans` is replaced by `networks: [network ids]`;
- a relation's `network` is removed (put a network it runs over in `over`),
  and endpoints lose `role`, `address` and `attrs` (use the relation's
  `attrs`);
- a relation's `directed: true|false` is replaced by
  `direction: bidirectional|unidirectional` (omitted = bidirectional).

The built-in examples are already migrated.

### Added

- **DHCP on interfaces.** Physical, virtual and tunnel interfaces have a
  `dhcp` flag (omitted = `false`) and a **DHCP** switch next to their
  addresses. While it is on, manual addresses can't be entered; turning it
  on for an interface with addresses or DNS names asks first and removes
  them in one undo step. A loopback can't use DHCP, and `dhcp: true` with
  addresses on the same interface is an error that keeps both values. A
  DHCP interface is in no network, because its address isn't known.
- **DNS names on devices.** `dns_names` lists names, each entered once and
  associated with one or more of the device's interfaces (DHCP interfaces
  excluded). Names are checked for host-name syntax, duplicates and unknown
  interfaces; renaming or deleting an interface keeps the associations
  valid. Details, tooltips and **Find…** show them, and the **Logical view**
  writes each name once under its device in a dashed chip (long names wrap,
  more than two end in *+n more names*). They follow Labels and the device
  filters and are part of the logical PNG and SVG exports, whose legend
  calls them *DNS name (as configured, not looked up)*. No DNS record is
  derived.
- **Device-filtered views.** **Devices** at the top right chooses which
  devices the diagram shows. A filtered view shows those devices with the
  cables, relations, networks, groups and protocols relevant to them, is
  auto-arranged for the subset, and keeps its positions only for the
  session (never in the YAML file); *Select all* restores the complete
  diagram with its saved positions. Exports show the filtered view.
- **Endpoints** and **Servers** switches hide the devices of those types,
  on screen and in exports, combined with the Devices selection, without
  changing the model or the saved layout.
- **Groups / Locations** switch in both views: shows or hides group frames
  without moving devices.
- **View menu** next to Export: **Find…** (`/`) opens a Find bar over the
  diagram; **Filter outline…** shows the model outline's filter box.
- **Filters ▾**: in a narrow toolbar the diagram filters stay on one row and
  the switches that don't fit move into a drop-down that says how many of
  them are off.
- **The YAML tab marks the selected object's entry**, found by the object's
  ID in the parsed text, and keeps the YAML tab open while you select.

### Changed

- **Networks have exactly one prefix**, and **link ends carry networks**
  (`networks: [...]` per end) instead of VLAN lists. Carriage is not
  membership; a difference between the two ends is a warning, never
  synchronized, and the "Trunk" wording is gone. Cable labels name the
  networks, and a VLAN interface's *Ports carrying its networks* are derived
  from the link ends.
- **Relations:** endpoints are only what they connect, `over` is the one
  dependency field, and **direction** is a *Bidirectional / Unidirectional*
  switch (unidirectional relations are drawn with an arrow, from the first
  endpoint to the last).
- **Logical view:** devices are clustered by group, with the group's frame
  around them; a network or hub whose devices all lie in one group is placed
  inside its frame. Stored positions are not changed, but a logical view
  that was auto-arranged with 0.1.1 may show *Edited since arranged* until it
  is arranged again.
- **Edit and Details headers:** one design for both tabs: the object's type,
  its problem state (*No problems*, or the number of errors and warnings),
  its name with its ID beside it, and, in Edit, **Duplicate** and **Delete**
  (red) as icon buttons with names and tooltips. Details no longer starts
  with an *id* row.
- **Shorter help** in the editor and the legend; the physical legend shows
  ports and the ⚠ for ends with different networks as symbols. Validation
  messages are unchanged.
- **Mouse & keyboard help** is a foldable box with *Pointer* and *Keyboard*
  groups (folded at first in windows under 560 px of height).
- **The model outline doesn't shift** when something is selected.
- **Bottom bar:** the file name is a badge at its start (shortened when
  long); "everything stays in this page" is gone.
- Narrow editor panels put section buttons (*+ Interface*, *+ Port Range*)
  on a second line instead of past the edge.

### Removed

- The **Underlay** option of the logical view.
- The search box in the toolbar (now **View → Find…**) and the outline
  filter box that was always shown (now **View → Filter outline…**).
- The keys listed under *Upgrading from 0.1.1*.

### Known limitations

- A file that 0.1.1 accepted with the keys above opens with errors and must
  be edited before it can be downloaded without *Download anyway*. The model
  format version stays `netatlas: 1`.
- In a very small window (about 620 px wide, e.g. a 1920×1080 screen at
  300 % zoom) the diagram filters move to a second toolbar row as one group.
- Adding the first DNS name to a device changes its size in the logical
  view; like any such edit, it stores the shown positions in the file's
  `layout` section.
- The automated browser test runs in Chromium-based browsers only.
- See the README's "Limitations" section for the full list.

## [0.1.1] - 2026-09-30

NetAtlas 0.1.1 is still one self-contained, offline HTML file
(`dist/netatlas.html`). It reads and writes YAML model format 1.

### YAML model format 1

Model format 1 ([docs/FORMAT.md](docs/FORMAT.md)) is the only model format
NetAtlas supports. Every file starts with `netatlas: 1`.

* **Strict validation.** A missing `netatlas:` line, any other value, an
  unknown key and the keys listed under
  [Rejected keys and values](docs/FORMAT.md#keys-and-values-that-were-removed) are
  errors, located at the key, each saying what to write instead. Nothing is
  converted, guessed or accepted as an alias. A file with errors opens as a
  draft, keeps everything it contains, and is downloaded only after an
  explicit **Download anyway**.
* **Configure once, derive elsewhere.** Each fact has one place in the file;
  everything that follows from it is shown read-only (marked *derived*) and
  never written back:
  * a network is its `cidr` prefixes (each with a prefix length) and an
    optional `vlan` (1–4094); its **members are derived** from the interface
    and loopback addresses inside a prefix;
  * the **VLAN of an interface address** is derived from the network that
    contains it; networks with different VLANs give an explicit *ambiguous*
    and a warning;
  * `speed` and `medium` are configured on the **link** only;
  * each **link end** lists the VLANs it permits (`vlans`): several are a
    *Trunk*, one is *VLAN n*, none is *No VLAN*; different lists at the two
    ends give a warning and ⚠ on the cable;
  * `vrf` is set on interfaces and loopbacks.
* **Two categories of interfaces.** A device has `interfaces` (physical
  ports, without a type) and `logical_interfaces` (`type: loopback`,
  `virtual` or `tunnel`), with one set of ids per device. Only a physical
  interface can be cabled. An aggregate lists its `members`; a VLAN
  interface names its `vlan`, and the ports carrying it are derived from the
  link ends; a tunnel names its `source` and `destination`.
* **Devices** have `id`, `label`, `type` (one of 15), `group`, `tier`,
  `description`, `attrs` and the two interface lists. Other facts go in
  `attrs`.
* **Groups:** `kind` is free text; `floor` is the kind for a storey.

### Editor

* **Start screen** with three ways to begin: **New model**, **Open YAML
  file…** (also a drop target; a file dropped anywhere on the page is
  opened) and **Load example** (a picker with the six examples). A file that
  can't be opened is reported with the reason and a way back.
* **File menu:** **New model**, **Open model…**, **Download model…**
  (Ctrl+S), **Close model** and **Examples**. *Close model* asks first when
  there are unsaved changes: **Download and close**, **Discard changes** or
  **Cancel**.
* **Interfaces** are edited in two sections, *Physical interfaces* and
  *Logical interfaces*, with **+ Interface**, **+ Port Range**,
  **+ Loopback**, **+ Virtual** and **+ Tunnel**. **+ Port Range** creates
  a numbered range of ports (`ge 1/1` … `ge 1/24`) in one undoable step,
  with a preview; invalid ranges are rejected as a whole with the reason.
* Interfaces are listed alphabetically (digits by value) in the editor,
  the details and the pickers; the order in the file is not changed.
* VLAN pickers per link end; derived values are marked *derived* and can't
  be edited.
* The model outline's sections fold (*Collapse all* / *Expand all*); a
  folded section still shows its count, problems and related entries.
* The model's title and description are edited with **Edit model
  settings** in the Edit tab. The model panel is always visible and adapts
  to narrow windows.

### Diagrams and Auto-arrange

* **Sized for their text.** Labels wrap and nothing is shortened with "…";
  boxes, network pills, group titles and relation labels grow to fit, and
  networks show all their prefixes.
* **Readable cabling.** Ports that face each other are lined up, cables bend
  around devices instead of crossing them, and every cable with a speed,
  VLANs or a label shows it. Cable, relation and address labels avoid nodes
  and each other.
* **Groups are placed by their cabling** in the physical view.
* **Auto-arrange works on the view on screen only.** If that view has
  positions set by hand, a confirmation names what moves; Cancel changes
  nothing. The button shows the view's layout status (✓ auto-arranged,
  ✎ manually adjusted, ● edited since arranged).
* Selecting a logical interface highlights the ports it uses and their
  cables; selecting a port highlights the logical interfaces that use it.

### Export

* **Export → Export view as… → PNG / SVG.** Both formats save the selected
  view (Physical or Logical) as the same picture: the whole diagram
  whatever the zoom, full labels, the legend and a **Networks overview**
  that lists the networks relevant to that view, with a margin. Files are
  named `<model>-<view>.png` / `.svg`. The PNG is drawn at twice the
  diagram's size (less for very large diagrams). A failed export is
  reported in a dialog and nothing is downloaded.
* The submenu opens by click, tap, Enter, Space or arrow right, never on
  hover; arrow left or Esc closes it.

### Fixed

* The application fits the browser viewport: in a window that isn't
  maximized the page no longer gets a scrollbar of its own, and the
  right-hand panel no longer extends below the status bar. Long forms and
  lists scroll inside their panels.

### Known limitations

* **YAML:** not full YAML (anchors, aliases and multi-line plain scalars
  are rejected); formatting is normalised on export, comments and key
  order are kept.
* **Saving** always downloads a new file; a web page can't overwrite the
  file it opened.
* **Auto-arrange** is heuristic: dense meshes still cross, and relation
  lines are straight.
* **Network semantics** are only partly checked; membership is by address
  only (VRFs don't separate address spaces).
* **Logical interfaces** have three kinds of association: member ports, a
  VLAN, and a tunnel's source and destination.
* **Very large diagrams** may exceed what a browser can draw as one PNG;
  the SVG export has no such limit.
* **Browsers:** diagram elements aren't individually keyboard-focusable;
  the automated browser test runs in Chromium-based browsers only; Firefox
  and Safari are covered by the manual `#selftest` check.
* See the README's "Limitations" section for details.

## [0.1.0] - 2026-09-29

First release: a usable initial version, not a complete one.

### What it does

* **One self-contained HTML file** (`dist/netatlas.html`, about 0.5 MB):
  * opens directly from disk (`file://`) in Chrome, Edge, Firefox or Safari;
  * no server, no network access (enforced by a Content-Security-Policy with
    `default-src 'none'`), no external assets, no third-party runtime code.
* **YAML model** (format version 1, [docs/FORMAT.md](docs/FORMAT.md)):
  * devices with interfaces, links (physical cabling), networks and logical
    relations;
  * groups (sites, rooms, racks …) and custom protocol definitions;
  * a documented, safe YAML subset
    ([docs/YAML-SUBSET.md](docs/YAML-SUBSET.md)) with line-precise error
    messages and suggestions.
* **Physical view:**
  * devices with ports and interface names;
  * cables by medium and speed;
  * nested location boxes.
* **Logical view:**
  * networks, routing adjacencies, overlays, redundancy groups and services;
  * tunnels drawn as hollow tubes, with nesting (e.g. OSPF over GRE over
    IPsec);
  * multipoint hubs and loopback chips.
* **Loopbacks:**
  * multiple IPv4/IPv6 loopbacks per device, with strict address checks;
  * `router_id` pointing at a loopback.
* **Device types:** 15 types, each with its own icon and display name:
  * router, switch, firewall, ap, server, vm, container, storage;
  * load_balancer, proxy, ids_ips, gateway, endpoint, cloud, system.
* **Editor:**
  * create, edit, duplicate and delete every element;
  * rename ids with all references updated;
  * protocol-specific attributes as an editable tree;
  * a raw YAML tab;
  * undo/redo;
  * validation as you type, with errors shown at the field.
* **No implicit defaults:** new elements get only an id. Type, kind,
  protocol and category stay unset until you choose them.
* **Round trip:** export and reload keep comments, key order, unknown keys and
  attributes no view shows. Invalid models are only exported after an
  explicit "Download anyway".
* **Positions:**
  * drag devices and networks; positions are stored in the model's `layout:`
    section;
  * deterministic **Auto-arrange** for either or both views;
  * a per-view status: *Auto-arranged* / *Manually adjusted* / *Edited since
    arranged*.
* **Selection and navigation:**
  * selecting an element highlights related elements in the diagram and marks
    the directly related entries in the element lists;
  * search and SVG export.

### Known limitations

* **YAML:**
  * not full YAML: anchors, aliases and multi-line plain scalars are
    rejected;
  * formatting (indentation, flow spacing) is normalised on export; comments
    and key order are kept.
* **Saving** always downloads a new file; a web page can't overwrite the file
  it opened.
* **Auto-arrange** is heuristic: dense meshes still cross, and lines are
  straight, not orthogonally routed.
* **Network semantics** are only partly checked: addresses, duplicates and
  prefix membership are checked; routing and VLAN consistency are not.
* **Browsers:**
  * the element lists are hidden in windows narrower than 1100 px;
  * diagram elements aren't individually keyboard-focusable;
  * the automated browser test runs in Chromium-based browsers only; Firefox
    and Safari are covered by the manual `#selftest` check.
* See the README's "Limitations" section for details.

[0.1.17]: https://github.com/hafnerst/netatlas/releases/tag/v0.1.17
[0.1.16]: https://github.com/hafnerst/netatlas/releases/tag/v0.1.16
[0.1.15]: https://github.com/hafnerst/netatlas/releases/tag/v0.1.15
[0.1.14]: https://github.com/hafnerst/netatlas/releases/tag/v0.1.14
[0.1.13]: https://github.com/hafnerst/netatlas/releases/tag/v0.1.13
[0.1.12]: https://github.com/hafnerst/netatlas/releases/tag/v0.1.12
[0.1.11]: https://github.com/hafnerst/netatlas/releases/tag/v0.1.11
[0.1.10]: https://github.com/hafnerst/netatlas/releases/tag/v0.1.10
[0.1.9]: https://github.com/hafnerst/netatlas/releases/tag/v0.1.9
[0.1.8]: https://github.com/hafnerst/netatlas/releases/tag/v0.1.8
[0.1.7]: https://github.com/hafnerst/netatlas/releases/tag/v0.1.7
[0.1.6]: https://github.com/hafnerst/netatlas/releases/tag/v0.1.6
[0.1.5]: https://github.com/hafnerst/netatlas/releases/tag/v0.1.5
[0.1.4]: https://github.com/hafnerst/netatlas/releases/tag/v0.1.4
[0.1.3]: https://github.com/hafnerst/netatlas/releases/tag/v0.1.3
[0.1.2]: https://github.com/hafnerst/netatlas/releases/tag/v0.1.2
[0.1.1]: https://github.com/hafnerst/netatlas/releases/tag/v0.1.1
[0.1.0]: https://github.com/hafnerst/netatlas/releases/tag/v0.1.0
