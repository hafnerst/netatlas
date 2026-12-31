# Examples: the public catalog and the internal test examples

NetAtlas keeps two kinds of example models apart.

| | Public examples | Internal test examples |
|---|---|---|
| Where | `examples/*.yaml` (this folder) | `test/examples/*.yaml` (and `test/fixtures/*.yaml`, generated) |
| What | One representative, realistic model per kind of network NetAtlas is meant for | Test scenarios: a feature, an edge case, validation, layout or the simulation |
| In the File menu | Yes, grouped by the categories of `scripts/gen-examples.mjs` | Never |
| In `dist/netatlas.html` | Yes (`src/generated/examples.ts`), offline | No |
| In the test build `build/netatlas-test.html` | Yes | Yes (`src/generated/test-examples.ts`), loaded by name |
| Read by the Node tests | Yes (`example(name)` in `test/helpers.mjs`) | Yes, the same way |

## The public catalog

| Category | File | Kind of network |
|---|---|---|
| Home and campus | `private-house.yaml` | Private house: three floors, a DSL modem/router, Wi-Fi networks on VLANs |
| Home and campus | `small-office.yaml` | Small office: a firewall, a switch, Wi-Fi, a NAS, a printer and phones; staff, voice and guests on VLANs |
| Home and campus | `enterprise-campus.yaml` | Enterprise campus: three tiers, controller-managed Wi-Fi, the campus services |
| Home and campus | `dual-stack.yaml` | Dual stack: IPv4 and IPv6 side by side from the provider to the clients, a VLAN with IPv6 only, firewall rules for each family |
| Home and campus | `multicast-video.yaml` | Multicast video: stage cameras, a control room and a foyer; routed multicast with PIM, IGMP and snooping |
| WAN and remote sites | `enterprise-wan.yaml` | Enterprise WAN: HQ and two branches over VPN tunnels, dynamic routing |
| WAN and remote sites | `edge-router.yaml` | Branch edge router: a router with a WAN port, router-on-a-stick VLANs and VRRP, OSPF, an NTP client, a DHCP relay, an ACL / firewall policy with an ordered communication matrix, source NAT and a port forward; the model for *Export device configuration…* |
| WAN and remote sites | `remote-sensor-site.yaml` | Remote sensor site: a pumping station and its control centre; sensor data and VoIP in one GRE over IPsec tunnel, time by NTS and signed DNS from the internet |
| WAN and remote sites | `remote-access.yaml` | Remote access: home workers behind NAT reach the company through one VPN gateway |
| Data center and cloud | `datacenter-evpn.yaml` | Data center: spine/leaf fabric with EVPN/VXLAN |
| Data center and cloud | `virtualization.yaml` | Virtualized servers: a hypervisor cluster, VMs and containers |
| Data center and cloud | `hybrid-cloud.yaml` | Hybrid cloud: a data centre with an AWS VPC and an Azure VNet |
| Data center and cloud | `two-datacenters.yaml` | Two data centers: an application in an active and a standby site, with a stated failover |
| Security boundaries | `dmz-services.yaml` | Internet edge: a firewall with VPN and NAT, IPS, reverse proxy, load balancer |
| Security boundaries | `cross-domain.yaml` | Cross-domain boundary: a Security gateway that breaks the protocol |
| Security boundaries | `operations-center.yaml` | Operations center: three networks of different confidentiality that exchange named transfers through Security gateways; one of them reaches a private cloud by IPsec |
| Industrial and timing | `ot-network.yaml` | OT cell: PLC, HMI, protocol gateway, TAP and passive IDS; applications and MQTT |
| Industrial and timing | `segmented-plant.yaml` | Segmented plant: office, industrial DMZ, control level and two cells, with firewalls between them |
| Industrial and timing | `smart-building.yaml` | Smart building: heating, door access, cameras and the office on the same switches, kept apart by VLANs and a firewall |
| Industrial and timing | `timing-ptp.yaml` | Time synchronization: PTP grandmasters, a boundary and a transparent clock |
| Industrial and timing | `gnss-timing-position.yaml` | Time and position by satellite: civil GPS and Galileo, a MilGPS receiver as the second reference, PTP and NTP, position data over serial and IP |
| Embedded and lab systems | `vme-rack.yaml` | Embedded VME rack, IP and non-IP side by side: every interconnect configuration (backplane, overlay fabric, 1553, CAN, serial both ways and one way, USB), each with traffic, and a VME Layer 2/3 switch board giving every board its IP connection |
| Embedded and lab systems | `lab-setup.yaml` | Lab setup, a motion test bench: a PC and a motion controller on Ethernet, stepper drives with step/direction signals, stages, limit switches, a photodiode and DAQ unit, a scope probing the laser trigger, a 24 V supply through a breakout box (power transit), a USB–GPIB adapter |

[Why each one is in the catalog](#why-each-one-is-in-the-catalog) is below. A public example has a concise `title` and a `description`,
loads without errors, warnings or consistency findings (`virtualization.yaml` shows one
finding on purpose; each public example
is checked in both views and both themes by the released application's own
self-test), and shows one architecture rather than a list of features.

## How the separation is kept

* **The folder decides, and the catalog is explicit.** `scripts/gen-examples.mjs`
  embeds exactly the files listed in its `CATALOG` from this folder, and
  fails when a file here is not listed (or a listed file is missing), or when
  an internal example has the name of a public one. Everything in
  `test/examples/` and `test/fixtures/` goes to
  `src/generated/test-examples.ts` instead.
* **Only the test build imports them.** `src/app/main-test.ts` (the test
  build's entry) registers the internal examples (`ui/examples.ts`), which
  makes them loadable by name (`netatlas.loadExampleNamed('metro-ring.yaml')`,
  or `#example=metro-ring.yaml`); they are never listed in the File menu.
  `src/app/main.ts` (the release) imports none of it.
* **The build checks the release.** `scripts/build.mjs` writes both pages and
  fails if `dist/netatlas.html` would contain a test-only module
  (`generated/test-examples`, `app/selftest`, `app/viewport-check`,
  `app/main-test`).
* **Tests check it.** `test/menu.test.mjs` checks the catalog and its order,
  that every internal example and fixture is absent from
  `dist/netatlas.html` (by a long, distinctive part of each file) and present
  in the test build, and which source files import the test module.

## Adding an example

* A **public** example: write it here, add it with its category at the end of
  `CATALOG_ENTRIES` in `scripts/gen-examples.mjs` (its position is its number
  in a `#example=0` link, so never reorder), run `npm run build`, and describe
  it under [its category](#why-each-one-is-in-the-catalog) below and in
  [README.md](../README.md#choose-an-example).
* A **test scenario**: write it in `test/examples/`; the tests read it with
  `example(name)`, the test build loads it with `loadExampleNamed`. Any model
  in either folder can also be opened with **Open model…**.

## Why each one is in the catalog

The **File** menu offers one representative model for each kind of network
NetAtlas is meant for, grouped by category. Each is a coherent architecture
rather than a list of features. They are in [`examples/`](.) and are the
only models built into `dist/netatlas.html`.

### Home and campus

One building or site and the services its users need: Wi-Fi, VLANs, address assignment, name resolution.

| File | Architecture | Why it is in the catalog |
|---|---|---|
| [`private-house.yaml`](private-house.yaml) | **Private house.** Three floors; a DSL modem/router that dials in by PPPoE, with NAT and a firewall; the provider's access router; a Layer 3 switch in the basement as the core; a distribution switch on the second floor; an access point on every floor with Internal, IoT and Guest on VLANs 10, 20 and 30 over one uplink; Internal dual-stack (SLAAC from the core's router advertisements); a thermostat with two applications. | The smallest complete network: floors as groups, several Wi-Fi networks per access point, zones with a policy point, and a shared uplink as a single point of failure; saved expectations whose clients take their addresses by DHCP (indeterminate in the configured model, observed in an experiment on the running simulation) and a shared-power failure domain; saved views (the IoT VLAN, the floors collapsed); two experiments that play in the diagram: a cold start in which the TV boots, gets its address and reaches the thermostat, and the TV joining, receiving and leaving the thermostat's multicast stream. See [the private house](#the-private-house-example). |
| [`small-office.yaml`](small-office.yaml) | **Small office.** About ten people on one internet line: a firewall that is gateway, NAT, DHCP and DNS server, a switch, an access point, a NAS, a printer, PCs and two VoIP phones; staff, voice and guests on VLANs 10, 20 and 30, the staff network dual-stack inside the office. | The plain template to copy, between the private house and the campus: the smallest realistic office with every rule written out. The phones reach only their provider, guests only the internet, and only staff may manage the firewall. Saved expectations for these rules (to evaluate on the running simulation, because the clients take their addresses by DHCP) and a saved view of the guest network. |
| [`enterprise-campus.yaml`](enterprise-campus.yaml) | **Enterprise campus.** Core, distribution and access switches by role; a Wireless LAN controller with two access points, Staff and Guest on VLANs; a forward proxy for the staff's web access; a services server with DHCP (through the core's relays), DNS, NTP, AAA, syslog and monitoring. | A three-tier campus with VLAN-backed Wi-Fi and the services that run it; the simulation shows the leases, CAPWAP, RADIUS and the rest; the staff reach web sites only through the proxy, the core's network policy keeps the guests out, the Staff relay has an alternative DHCP server, the traced communication can be the execution scope, and a saved Guest VLAN view. |
| [`dual-stack.yaml`](dual-stack.yaml) | **Dual stack.** A company network with both families from the provider to the clients: staff and servers with IPv4 and IPv6, screens with IPv6 only by DHCPv6, and a website reached through a port forward in IPv4 and at its own address in IPv6. | What differs between the families, and that a rule for one doesn't cover the other: four pairs of rules say the same for each, and without one of a pair the website is gone in that family only. |
| [`multicast-video.yaml`](multicast-video.yaml) | **Multicast video.** Two stage cameras, four routers with OSPF and PIM sparse mode, a control room and a foyer with IGMP snooping. | The one with routed multicast: a stream goes only to ports with a member, a screen joins and leaves, and the picture comes back over the spare cable. |

### WAN and remote sites

Sites joined over networks someone else runs: tunnels, dynamic routing, the edge router and its rules.

| File | Architecture | Why it is in the catalog |
|---|---|---|
| [`enterprise-wan.yaml`](enterprise-wan.yaml) | **Enterprise WAN.** HQ with two ISPs and two branches; IPsec → GRE → OSPF over the internet uplinks, eBGP and BFD to the providers, a WireGuard backup through an LTE modem, VRRP, LACP and routing services per device. | Overlay tunnels on an underlay, dynamic routing and redundancy: how a WAN with VPNs is drawn in both views and traced through its tunnels; saved expectations and two failure domains (a rack, the core room) for the design report and Experiments; a routing policy (Hamburg takes the default route only, Munich a prefix-filtered set) and the path MTU over the GRE tunnel. |
| [`edge-router.yaml`](edge-router.yaml) | **Branch edge router.** One router that carries what a device configuration has: a WAN port with MTU, speed and administrative state, a routed LAN port with two tagged VLANs and a VRRP address shared with a second router, a link to it that runs OSPF, a DMZ port, a loopback, static routes (with a floating distance and a null route), an NTP client service and a DHCP relay, an ACL / firewall policy (zones, filter groups, eight rows with ACCEPT, ACCEPT_LOG, LOG_ONLY, BI, DENY_LOG, REJECT_LOG), NAT (source NAT for the LAN, a port forward) and its settings: two device profiles (Hardening, Core router), a port profile for the WAN port and values of its own. | The device configuration export has a complete, realistic source: right-click `edge1` → *Export device configuration…* and compare the file with [docs/DEVICE-CONFIG.md](../docs/DEVICE-CONFIG.md). The rulesets show the contract's fields and the order that is their meaning. |
| [`remote-sensor-site.yaml`](remote-sensor-site.yaml) | **Remote sensor site.** An unattended pumping station and its control centre, joined over the internet by two devices each: a VPN gateway, alone on the internet line, ends IPsec; the router behind it ends GRE and runs OSPF. A flow sensor sends its readings to a collector; a phone at each site and a call server have a voice VLAN of their own. Only the gateways ask outside the tunnel: two external time servers by NTS and an external DNS service with a signed zone. They pass the time on to the routers, and those to the sensor and the servers. | A tunnel in a tunnel with one device for each (`over` names a tunnel that other devices end), and rules that deny by default on all four of them: the readings, the calls, time and DNS pass, nothing else does, and without IPsec nothing internal leaves in clear text. NTS runs in the simulation; DNSSEC is shown as stated, and no signature is verified. SIP and RTP are names of TCP and UDP applications, a call's load is two stated demands. A saved experiment cuts the station's line and brings it back. |
| [`remote-access.yaml`](remote-access.yaml) | **Remote access.** Three home workers behind their own routers' NAT, a WireGuard tunnel each to one VPN gateway, and a firewall that denies by default in front of the company's servers. | Many clients on one VPN gateway: what they may reach inside, internet access beside the tunnel, and an outage of the gateway that cuts them off and nobody in the office. |

### Data center and cloud

Where the servers run: a routed fabric, virtual machines and containers, public clouds.

| File | Architecture | Why it is in the catalog |
|---|---|---|
| [`datacenter-evpn.yaml`](datacenter-evpn.yaml) | **Data center.** A spine/leaf fabric in racks: an eBGP underlay, EVPN between loopbacks, a VXLAN VNI, MLAG and a tenant VRF. | A routed fabric with an overlay: the physical racks and the logical sessions apart; stated replication traffic across the fabric and what turning one off breaks (Analyze) and the stated capacity (design report), and a view with a compute rack collapsed. |
| [`virtualization.yaml`](virtualization.yaml) | **Virtualized servers.** Two hypervisors in an HA cluster with teamed uplinks, VMs on port groups, a virtual router, a container host with a NAT bridge and macvlan. | Hosts with their guests and virtual switches; in the simulation an HA restart, an uplink failover and NAT. |
| [`hybrid-cloud.yaml`](hybrid-cloud.yaml) | **Hybrid cloud.** A data centre joined over a private interconnect to an AWS VPC and an Azure VNet, each with a cloud gateway and cloud instances. | Public cloud as groups (region, VPC, VNet) and instances without a host of their own. |
| [`two-datacenters.yaml`](two-datacenters.yaml) | **Two data centers.** An application with its load balancer, server and database in two sites, and its users in an office with a line to each site. The front and data networks span both sites. The load balancers share the service address by VRRP, the routers the gateway addresses; OSPF leads the users to site A as long as its line works. | What runs on when a site, the line between the sites or one of the office's lines is lost, as saved expectations and two experiments. When only the line between the sites is cut, both sites live: users stay with site A, and a witness in the office decides which database may write. The copying of the data and the change of the main database are stated, not simulated. |

### Security boundaries

What may cross between networks of different trust, and what enforces it.

| File | Architecture | Why it is in the catalog |
|---|---|---|
| [`dmz-services.yaml`](dmz-services.yaml) | **Internet edge.** A firewall with a site-to-site VPN and NAT (PAT, a port forward), an inline IPS, a reverse proxy in front of a load balancer with two application servers, a NAS reached over the VPN, a media converter at the branch's fiber. | The services of a perimeter, end to end: a request through DNAT, the proxy and the pool, and what the IPS blocks. |
| [`cross-domain.yaml`](cross-domain.yaml) | **Cross-domain boundary.** Red and Black domains joined by a Security gateway that breaks the protocol: one permitted web transfer in two legs, one denied transfer, a management network apart. | A separation boundary with an explicit policy, traced with a service. |
| [`operations-center.yaml`](operations-center.yaml) | **Operations center.** Restricted, Internal and Public information, each on its own switch; two Security gateways that break the protocol between them; two VPN gateways with IPsec from Internal to a private cloud with three virtual machines. | Several boundaries in one model: reports go one way, weather data the other, everything else is refused, and local work goes on when the cloud is lost. The confidentiality is a label: NetAtlas doesn't judge it and checks no contents, and a Security gateway stands for no certified product. |

### Industrial and timing

Control networks and the exact time and position they depend on.

| File | Architecture | Why it is in the catalog |
|---|---|---|
| [`ot-network.yaml`](ot-network.yaml) | **OT cell.** A PLC and an HMI behind a protocol gateway, a pass-through TAP feeding a passive IDS; the PLC's applications (a register listener the HMI polls, telemetry published by MQTT) and an MQTT broker with a matching and a non-matching subscriber. | Industrial devices, port pairs and a monitoring copy that forwards nothing; Endpoints that run applications without becoming servers, and MQTT's fan-out by topic filter; dependency expectations, a violated isolation requirement (a forwarder without a policy) and the broker every MQTT client depends on; repeatable experiments of the cabinet's outage and of the HMI's dashboard receiving the PLC's temperatures by MQTT. |
| [`segmented-plant.yaml`](segmented-plant.yaml) | **Segmented plant.** An office, an industrial DMZ with a jump host, a historian's copy and a file server, a control level and two cells with a PLC and an HMI each; two firewalls that deny by default between them. | How the levels of a plant are kept apart, the question the OT cell leaves open: no connection passes through the DMZ, and the cells can't reach each other. Saved expectations name the firewall that has to deny each refused connection; an experiment shows the cells running on while the control room has no power. In the manner of the Purdue model; no conformance to a standard is claimed. |
| [`smart-building.yaml`](smart-building.yaml) | **Smart building.** Heating and ventilation, door access and cameras on the office's switches, a VLAN each, one firewall between them and one management workstation. | Shows that a shared network can keep systems apart but not independent: one riser cable takes a floor of every system with it, while a failed firewall stops none of them. |
| [`timing-ptp.yaml`](timing-ptp.yaml) | **Time synchronization.** Two cells in one PTP domain: two grandmaster candidates behind a transparent-clock switch, a router as boundary clock, a PLC and a drive receiving time. | The PTP election, boundary and transparent clocks, and a grandmaster failing and coming back, in the simulation; timing expectations with an explicit method (PTP keeps a source without one grandmaster; the router's NTP chain does not) that never claim synchronization. |
| [`gnss-timing-position.yaml`](gnss-timing-position.yaml) | **Time and position by satellite.** A deployable command post. In the shelter, two time servers (PTP grandmaster candidates that also serve NTP) with built-in GPS and Galileo receivers share one choke ring antenna through an amplifier and a splitter; an M-code receiver with a CRPA antenna gives both IRIG-B as the second reference, its key a secret reference. In the vehicle, a mobile receiver gives its position to the mission computer over RS-422 and to a camera by NMEA over IP. Two transparent-clock switches, two supplies. | Where time and position come from, followed to the antenna and its power: turning the civil antenna off changes the reference and not the time, turning both sources off starts the stated holdover, turning the vehicle's antenna off takes the position from both devices; timing expectations without the antenna, a supply and a time server; saved experiments of a lost civil antenna, jammed antennas and a lost vehicle receiver. Resistance to jamming and spoofing is stated, never verified. |

### Embedded and lab systems

Buses, serial lines, signals and power beside the IP network.

| File | Architecture | Why it is in the catalog |
|---|---|---|
| [`vme-rack.yaml`](vme-rack.yaml) | **Embedded VME rack.** A VME64x crate in a control-room rack: a system-controller CPU, a second CPU, ADC and digital I/O boards and a MIL-STD-1553 board on the VMEbus backplane, and a VXS-style SRIO fabric overlaid on it through a switch card; the 1553 bus to two remote terminals and a bus monitor, and a CAN bus to a pump drive and a valve controller in the field; RS-232 console lines from both CPUs to a console server, a GPS receiver's NMEA line into one CPU (with a 10 m extension lead as the cable's `parts`), a USB log stick; a 6U VME Layer 2/3 Ethernet switch board in the crate (a fictional vendor and model) that is itself a board on the VMEbus, connects every board's Ethernet over the backplane into the crate VLAN and routes it to the operators' LAN, where an engineering workstation polls the controller's telemetry, opens console sessions and collects the boards' syslog. | A reference for a mixed architecture, one of each non-IP configuration: a shared backplane with controller-and-target cards (one the system controller), an overlay fabric of point-to-point lanes with an explicit transit group (and a port outside it), a command/response bus with a monitor, a bus of peers with a receive-only node and its protocol, serial lines both ways and one way, USB host and device, opaque ports beside IP interfaces on the same boards, and a switch board that is both a VME target and the crate's Layer 3 switch. Every interconnect carries illustrative data while the simulation runs (`traffic:`), the IP side its applications; **Send illustrative data** and **Non-IP failures** show where data can go and why it can't; the IP side never uses the interconnects. |
| [`lab-setup.yaml`](lab-setup.yaml) | **Lab setup.** A motion test bench in an optics lab: a PC and a motion controller on a small Ethernet network (the controller's cable runs over a media converter on each end of 80 m of multimode fibre, the passive `parts` of that link); three stepper drives moving an XY stage and a rotation stage (step/direction and motor-phase signals); limit switches; a photodiode read by a DAQ unit; a laser with a TTL trigger probed by an oscilloscope; a 24 V DC supply reaching the drives and the controller through a breakout box; a USB–GPIB adapter to an old multimeter; the controller's service console is one Y cable that divides into two RS-232 legs, one through an RS-232 / USB adapter (a `split` of its `parts`). | The electronics of an experiment, not a computer network: the equipment types and kinds, data, signal and power interconnects with their roles, power passing through a connection box (`opaque_transit` of one class) and an adapter converting USB to GPIB; *Powered by* and *Supplies* in the details. Nothing of it is simulated or electrically checked, and the PC and the controller are the only IP devices. |

### The private-house example

The floors are groups in the house: **Basement**, **First floor (above the
basement)** and **Second floor (top)**; every device is in the floor where it
stands, also when its cable runs to a switch on another floor. The physical
view draws the house as a cross-section (each device's `tier`).

* **WAN edge.** The **combined DSL modem/router** dials in to the provider by
  PPPoE (`ipv4: pppoe`). The provider's access router *isp* assigns the public
  address, the default route and the DNS server. It ends each session after
  24 hours and then gives another address, as is common for a home line. So no
  rule names the public address: the NAT rules translate to the interface
  `wan`. The router also filters by its rows and answers DNS for `home.arpa`.
  Its type is *Firewall* (the type whose policy NetAtlas enforces) with the
  kind *DSL modem/router*. The Layer 3 switch only routes: no NAT, no
  firewall, no DSL.
* **Inside.** The Layer 3 switch *core* in the basement is the gateway of
  every VLAN and the DHCP server of all three Wi-Fi networks. The distribution
  switch *dist* on the second floor feeds the first- and second-floor access
  points; the basement access point is on the core.

  | Wi-Fi network | SSID | VLAN | Subnet | VRF on the core |
  |---|---|---|---|---|
  | Internal | Home | 10 | 192.168.10.0/24 | default |
  | IoT | Home-IoT | 20 | 192.168.20.0/24 | `iot` |
  | Guest | Home-Guest | 30 | 192.168.30.0/24 | `guest` |
  | management | – | 99 | 192.168.99.0/24 | default |

  Every access point has the same three networks on its radio and one wired
  uplink, a trunk with VLANs 10, 20, 30 and 99, all tagged, the same at the
  switch end; the riser cable between the core and *dist* carries the same.
  The core's trunk to the DSL router carries three transit VLANs (110, 120,
  130), one per VRF.
* **Policy.** The core routes inside each VRF only; traffic between the
  zones, and to the Internet, goes to the DSL router, whose
  communication matrix has one row per zone: its devices may open HTTPS to the
  Internet; nothing else crosses between zones (default action: deny). So Internal
  reaches the NAS directly, IoT and Guest reach the Internet but not the NAS,
  and management (VLAN 99) is routed with Internal only.
* **Dual stack.** Internal is IPv4 and IPv6: the core's VLAN 10 interface
  has a second address, `fd00:10::1/64` (a unique local prefix; the provider
  gives the house no IPv6 here), and sends router advertisements for
  `fd00:10::/64`. The laptop and the phone (`ipv6: slaac`) form an address
  in it after duplicate address detection and take the core as their IPv6
  default router, while DHCP still leases their IPv4 address. The other
  networks stay IPv4 only.
* **Applications.** The thermostat stays an Endpoint and runs two
  applications: *Local control*, a TCP listener on port 8080, and *Cloud
  sync*, a TCP client of the web server's HTTPS application every 30 s. The
  TV's *Thermostat control* is a client of the first (both are in IoT).
  *Network events → Start application* starts a client.
* **What to try.** Start a simulation, click the port `wan` of the DSL router
  and choose **Reconnect (PPPoE)**: the address is gone, open connections
  break, and new ones use the next address. *isp* shows its sessions (**Show
  PPPoE sessions**). Each client is leased in its network's VLAN; the laptop finds the NAS by name and opens it; the TV's and
  the guest phone's attempts at the NAS are dropped by the DSL router. Trace
  path from `core:Vlan30` to `192.168.10.20` with the service `tcp/445`: it
  stops at the DSL router's policy. Fail `l-core-dist`: both upper-floor
  access points lose their uplink; Analyze's **Weak spots** lists it.
* **Limits.** Nothing is permitted between the zones here. "Internal may open
  IoT, IoT may not open Internal" would be one more row of the DSL router's
  matrix (`dir: UNI`, see [docs/FORMAT.md](../docs/FORMAT.md)); the example
  does not have it. There is no radio or roaming model, and the DSL line itself
  is only a cable (see [Limitations](../docs/LIMITATIONS.md)).

### Internal test examples

[`test/examples/`](../test/examples/) holds twenty-four more models. They are test
scenarios, not architectures: each exercises a feature, an edge case,
validation, layout or the simulation (`addressing.yaml`, `long-labels.yaml`,
`consistency-checks.yaml`, `protocol-simulation.yaml`, `metro-ring.yaml`,
`vlan-ports.yaml` …), and several were examples of the File menu before the
catalog was curated. `test/examples/broken/errors-demo.yaml` is
intentionally invalid. The tests read them, and the **test build**
(`build/netatlas-test.html`, written by `npm run build` next to the release)
can load them by name for the in-browser self-test, the viewport check and
the screenshots; `dist/netatlas.html` does not contain them. Any of them
opens with **Open model…**.

Three more files, in `test/fixtures/`, are generated test data:
`editor-new-network.yaml` (a model built from *New model* with the editor's
operations), `minimal-edited.yaml` (`test/examples/minimal.yaml` imported and
edited) and `metro-ring-arranged.yaml` (`test/examples/metro-ring.yaml` after
Auto-arrange in both views). `scripts/make-fixtures.mjs` produces them with
the same editing core the page uses; tests check that they're up to date,
and the in-browser self-test checks that the browser computes the same
positions. The browser self-test ([docs/TESTING.md](../docs/TESTING.md)) also builds a model and edits an
imported one through the real UI. It saves the files it "downloaded" in
`dist/selftest-downloads/`.

How the two kinds are kept apart is described
[above](#how-the-separation-is-kept).
