# NetAtlas

NetAtlas is a tool to create, edit and explore network architectures and the
electronic systems around them. It covers home and office networks, campus, WAN
and data-center networks, and industrial cells. It also covers lab setups, test
benches and automation. Every model has two views. The **physical** view shows
devices, ports, cables, non-IP interconnects and locations. The **logical** view
shows IP networks, routing, tunnels and services.

The whole application is one self-contained HTML file. It runs locally in a
browser. It needs no server, no installation and no network connection, so it
also works on an air-gapped machine. Models are saved as YAML files. You don't
need to write YAML yourself: the graphical editor creates and changes every part
of a model.

NetAtlas can also **analyze** an architecture and **simulate** it. You can watch
how protocols behave, trigger events and inspect what happens. The simulation is
a model with a documented scope, not an emulation of real devices.

![An industrial cell in the physical view: a protocol gateway, a network TAP with an IDS sensor, a cell switch, an HMI, a PLC and an MQTT broker in the zone "OT cell 1", cabled to an engineering workstation in the IT zone; every port with its name and VLAN, every cable with its speed](docs/img/readme-physical.png)

*The physical view of the built-in example `ot-network.yaml`: devices with their
interfaces and addresses, cables with their speeds, zones drawn as groups.*

## What you can do

### Model

* Add devices: [35 types](#what-each-device-type-can-do) in five categories.
* Give them interfaces, addresses, VLANs, routes, services and applications.
* Connect them with cables. A cable can have connectors, adapters and media
  converters, or split into several legs.
* Add IP networks, routing sessions and tunnels.
* Add [non-IP connections](#non-ip-components-and-interconnects), such as USB,
  serial lines and buses. Signal and power connections work the same way.
* Place devices in locations, from a site down to a rack.
* Configure network and security devices: management, users, logging, SNMP,
  Layer 2, Layer 3 and security. Profiles share settings between devices. Write
  a reference to a password or key, never the secret itself.
* Edit ACL, firewall and NAT rules in a table, or in a spreadsheet.
* Export the configuration of one device as YAML.
* Link any object to its own documentation.

### Visualize

* Switch between the physical and the logical view.
* Find objects by name, note or attribute. Filter what is shown.
* Focus on one part of the network. The **Device view** shows one device and
  everything it connects to.
* See connections that come from settings, such as syslog, NTP or DNS. They are
  drawn automatically.
* Arrange a view with one click: Default, Compact or Structured.
* Show chosen attributes on devices and cables. A pencil marks an object that
  has a note.

### Analyze

* Turn devices, cables, non-IP connections or a whole failure domain off. See
  which paths are lost, rerouted or kept, and which services, data or power go
  with them.
* See how long a failover takes. The time is measured in the simulation.
* Find weak spots: single components, or failure domains such as a rack, that
  the network or its services depend on.
* Check addressing: conflicts, and which addresses are in use.
* **Trace path** checks whether an application or service can communicate, in
  both directions. It shows each hop. If the path stops, it says what to do.
* The **Problems** tab lists mistakes and inconsistencies in the model.
* **Compare with model…** lists the differences from another model file, what
  they change, and which weak spots appear or disappear.

### Simulate

* Start the protocol simulation, and follow its messages and tables.
* Send packets, join multicast groups, and start streams and applications.
* Send example data over non-IP connections.
* Fail, shut or power off parts of the network.
* Build experiments that you can repeat, and define what they observe.

### Share

* Save the model as a YAML file and open it on any other machine.
* Copy a link that contains the whole model. Nothing is uploaded. A link can
  open the model for viewing only, but this is no protection.
* Export a view as a PNG or SVG picture, in the light or dark theme.
* Export the model as a draw.io file and edit it in diagrams.net.
* Create a **design report** for a review. It holds the diagrams, the
  inventory, addressing, routing, security and the findings.
* Create a **cable and port plan** for installation and testing. It includes a
  bill of materials and CSV lists.
* Both documents come as a printable HTML file or as a PDF.

### Who it is for

It is meant for anyone who designs, documents, reviews or teaches networks:

| Environment | Typical use |
|---|---|
| Home and small office | Wi-Fi with VLANs, a router with DHCP, DNS and NAT, a NAS and IoT devices |
| Campus, WAN and data center | Tiered switching, OSPF and BGP, VPN tunnels, spine/leaf fabrics with EVPN/VXLAN, virtualization |
| Embedded, IoT and industrial | Cells and zones, PLCs and HMIs, MQTT, time by NTP, PTP or satellite, racks with a shared backplane, field buses and serial lines |

![The logical view of a campus: the core switch with its VLAN interfaces, the Staff, Guest, Servers and Management networks with each member's address, the server room and building as groups, and the automatic connections (syslog, NTP, RADIUS, SNMP, CAPWAP, DHCP relay) as dashed lines](docs/img/readme-logical.png)

*The logical view of `enterprise-campus.yaml`, arranged with **Compact**:
networks with their members, VLAN interfaces, routes and next hops. The dashed
lines are connections that settings and services imply.*

## IP and non-IP architectures

One model can hold two kinds of connections. They are modeled at very
different depths, and NetAtlas keeps them apart.

### IP networking

A device's **interfaces** (ports, aggregates, VLAN interfaces, tunnel
interfaces, loopbacks) are joined by **cables**; clients join an access point's
Wi-Fi networks. On them NetAtlas models a networking stack, where the device can
take part in it:

- **Layer 2**: Ethernet links, switching by VLAN (access and trunk ports,
  spanning tree, LACP and MLAG), Wi-Fi networks on access points.
- **Layer 3**: IPv4 and IPv6 addresses, networks, VRFs, static routes and
  the routing protocols of a bounded subset (OSPF, IS-IS, BGP, EIGRP, RIP),
  first-hop redundancy (VRRP, HSRP, GLBP, CARP).
- **Policies and boundaries**: routers' and Layer 3 switches' ACLs,
  firewalls' rule bases, NAT, VPN gateways, IDS/IPS inspection, and
  Security gateways between two domains.
- **Tunnels and overlays**: IPsec, GRE, WireGuard, VXLAN/EVPN and others,
  each over the underlay it names, also through the tunnel of other devices
  (GRE between routers inside the IPsec of their VPN gateways).
- **Services and applications**: DHCP, DNS, NTP, PTP, syslog, AAA,
  monitoring, and applications (TCP and UDP clients and listeners,
  periodic messages, MQTT 5.0).
- **Virtual networking**: hypervisors and container engines, their virtual
  switches, VMs and containers bound to their hosts.

A device's **type** decides what it does, never its name or icon. Some types
have a further choice, such as Layer 3 for a switch or a VM, or the purpose of a
System. A Layer 2 switch bridges but never routes. An endpoint never forwards
for others. The [table below](#what-each-device-type-can-do) says what each type
does.

### Non-IP components and interconnects

A port can be written as a **non-IP port** (`stack: opaque`): it has no MAC,
VLAN or IP address and never takes a cable. Non-IP ports are joined by
**interconnects**:

- **Point to point** (exactly two ports: a USB link, an RS-232 line, a PCIe or
  SRIO lane) or a **shared medium** (one bus with several attachments: a VME
  backplane, a CAN bus, a MIL-STD-1553 bus).
- A **technology** and version, an optional application protocol and a
  connector, all as text. The editor suggests common ones (USB, RS-232, RS-422,
  RS-485, CAN, I²C, SPI, VME, PCIe, SRIO, MIL-STD-1553, ARINC 429; Modbus RTU,
  CANopen, J1939 and others). Nothing about a technology is checked or
  simulated.
- **Access and roles** per attachment: peers, or controller and target (also
  *controller and target*, and *monitor*, which only receives).
- **Direction** per attachment: sends, receives, or both.
- **Transit** only where it is written (`opaque_transit`). A System or an
  equipment device can pass data, a signal or power on between non-IP ports that
  you group. Examples are a fabric switch card, a breakout box and a PDU. Data
  stays within one technology, except on an Adapter or an I/O module (a USB–GPIB
  adapter). No other type joins two interconnects.
- A **class**: *data* (the default), *signal* (a trigger, an encoder,
  step/direction, motor phases: outputs, inputs, probes) or *power* (a supply
  line: supplies and loads, and what powers a device through a PDU or a breakout
  box). Signals and power carry no illustrative data and nothing electrical is
  checked (see [Equipment](#equipment-lab-setups-and-test-benches)).

In the simulation, **illustrative data** moves along these connections. Start it
under **Network events → Send illustrative data**. An interconnect can also send
its own (`traffic:`) while the simulation runs. It goes one way, hop by hop, as
the roles, directions, transit groups and failures (of an interconnect, an
attachment, a port or a device) allow. When it stops, it says why. It is drawn
in the physical view and listed in the packet inspector.

This does **not** model the technology or its protocol: no enumeration,
addressing, arbitration, collisions, framing, timing, bandwidth,
acknowledgements or replies. It also does not model what an adapter converts, or
any electrical behaviour. The data has no content, and its size is only a label.
Analyze can turn an interconnect off and names the devices that lose their data,
signal or power; weak spots count such losses too. It looks for no other way for
the data. The path trace covers the IP side only. Details are in
[docs/LIMITATIONS.md](docs/LIMITATIONS.md#non-ip-interconnects) and
[docs/FORMAT.md](docs/FORMAT.md).

### Equipment: lab setups and test benches

NetAtlas can also document the electronics of an experiment or a machine.
Thirteen equipment types cover it (no user-defined types): **Controller**,
**Drive**, **Actuator**, **Sensor**, **Detector**, **Instrument**, **Source**,
**Power**, **I/O module**, **Adapter**, **Connection box**, **GNSS receiver**
and the generic **Component**, each with kinds (a stepper drive, a linear stage,
a limit switch, a photodiode, an oscilloscope, a laser, a USB–GPIB adapter …;
[all of them](#equipment)). Their ports are usually non-IP; the interconnects
between them are data (GPIB, USB, CAN), signal (a TTL trigger, step/direction,
motor phases) or power (24 V DC). In [`lab-setup.yaml`](examples/lab-setup.yaml)
a motion controller drives three stepper drives with step/direction signals. The
drives move an XY stage and a rotation stage. An oscilloscope probes the laser
trigger. A 24 V supply reaches the drives through a breakout box. Open a drive,
and its details say that it is *powered by* that supply. The model is
documentation with structural checks. Signals are not simulated, and nothing
electrical is checked. A device whose modeled supplies all fail goes off, in
Analyze and in the simulation. Power can also come over a network cable (Power
over Ethernet); watts and power budgets are not modeled
([limitations](docs/LIMITATIONS.md#equipment-signals-and-power)).

A cable, IP or not, can list its **passive parts**: connectors, cable segments,
adapters and media converters. In `lab-setup.yaml` the controller's Ethernet
cable runs over 80 m of multimode fibre, with a media converter on each end. Its
console cable divides into two RS-232 legs. One of them goes through an RS-232 /
USB adapter. The parts are drawn on the cable, named in the Device view and
listed in the cable and port plan with a bill of materials. For the network only
a converter's speed and a segment's length count
([limitations](docs/LIMITATIONS.md#cable-parts)).

### Time and position by satellite

You can model a **GNSS receiver** and its antenna (a Sensor of kind
`gnss_antenna`), and what connects them. That can be RF cables with splitters,
1PPS, 10 MHz, IRIG-B, serial position data or NMEA over IP. A PTP or NTP clock
names the receiver as its reference and says how long it keeps time without it
(holdover). Analyze and the simulation follow each clock, and each device that
takes its position from a receiver, to the antenna and its power. The simulation
shows the holdover and its end, and an experiment can remove, jam or spoof the
signal. [`gnss-timing-position.yaml`](examples/gnss-timing-position.yaml) shows
it. Satellites, signal levels and accuracy are not modeled
([limitations](docs/LIMITATIONS.md#time-and-position-by-satellite)).

### Devices with both

"IP" and "non-IP" describe ports and connections, not devices. One device can
have network interfaces and non-IP ports side by side; only VMs and containers
have no ports of their own. In [`vme-rack.yaml`](examples/vme-rack.yaml), the
CPU board `cpu1` is a server with two sides. Its IP side is an Ethernet port
over the backplane, reached from the operators' LAN. Its non-IP side is a VMEbus
and an SRIO port. The bus controller `mil` has an Ethernet port and a
MIL-STD-1553 port.

Having both kinds of port on one device does **not** make it a protocol
converter, a gateway or an application relay. Nothing passes between its IP side
and its non-IP side. The failure of a data or signal connection does not affect
its IP communication, except that it can take away a clock's reference or a
position. A device that loses its power goes off and stops both. Drawing a connection documents it. Only
what the model and the simulation define moves over it.

## What each device type can do

There are 35 device types, in the five categories in which the editor offers
them:

| Category | Device types |
|---|---|
| [Network](#network) | Router, Switch, Access point, Load balancer, Proxy, Wireless LAN controller, Modem, Network TAP, Media converter, Repeater, Patch panel, Cloud |
| [Security](#security) | Firewall, IDS/IPS, VPN gateway, Security gateway |
| [Compute](#compute) | Server, Virtual machine, Container, Storage, Endpoint |
| [Equipment](#equipment) | Controller, Drive, Actuator, Sensor, Detector, Instrument, Source, Power, I/O module, Adapter, Connection box, Component, GNSS receiver |
| [General](#general) | System |

The capabilities come from one resolver (`src/model/capabilities.ts`). The
[capability matrix in docs/FORMAT.md](docs/FORMAT.md#capabilities) is generated
from it and has every mode and combination. A capability is what a device can
do; what actually passes still depends on its interfaces, cables, VLANs, routes
and policy. A type's **kind** (a CPE router, an IP camera, a servo drive …)
names it more closely. It may change the icon, but never what the device does on
the network. [docs/FORMAT.md](docs/FORMAT.md#device-types) lists every kind.

### Network

| Device type (`type`) | Typical modeled role | What NetAtlas supports | Important limits |
|---|---|---|---|
| Router (`router`) | Routing between networks, WAN and internet edge, a home router with Wi-Fi | Routes with static routes and the modeled routing subset; ACLs, NAT, DHCP server or relay, tunnels; its own Wi-Fi networks | Routing databases abstracted (no LSA fields, no BGP MED or communities); bridges only its Wi-Fi networks |
| Switch (`switch`) | Access, distribution, core, leaf | Bridges by VLAN with spanning tree, MAC learning, LACP/MLAG and IGMP/MLD snooping; as **Layer 3** also routes (VLAN interfaces, DHCP); ACL rows on both; **Unmanaged**: forwards every frame, no VLANs or configuration | A Layer 2 switch routes nothing; static path tracing does not apply spanning-tree blocking |
| Access point (`ap`) | Wi-Fi access | Bridges its Wi-Fi networks (on VLANs) to its wired side; standalone or controller-managed | No radio model (channels, coverage, roaming); WPA is a label; traffic tunneled to a controller is not simulated |
| Load balancer (`load_balancer`) | Service front end | Routes; ends client connections and passes them to its pool members; TCP health checks | Relays TCP only; one connection each way; no layer 7 rules or TLS offload |
| Proxy (`proxy`) | Web access of clients, front end of servers | **Forward**: opens its clients' web connections, optionally only to allowed destinations or through a parent proxy; **Reverse**: publishes services and passes each connection to one of their servers | TCP only; no logins, caching or TLS inspection; it forwards no packets |
| Wireless LAN controller (`wireless_controller`) | Central control of access points | Keeps the control channel to each access point that names it | No radio or firmware management; traffic tunneled to it is not simulated |
| Modem (`modem`) | DSL, cable, fiber (ONT) or LTE/5G access line | Passes traffic between the line and the router behind it (bridge mode) | The line is a cable with speed and latency; a modem that routes is a Router |
| Network TAP (`tap`) | Monitoring | Passes traffic between its paired ports and copies it to its monitor ports | Copies in one direction only: nothing comes back from a monitor port |
| Media converter (`media_converter`) | Copper to fiber, multimode to single-mode | Passes traffic between its paired ports | No address, no settings |
| Repeater (`repeater`) | Longer cable runs | Passes traffic between its paired ports | No address, no settings; cable lengths are not checked |
| Patch panel (`patch_panel`) | Copper, fiber, wall outlet, splice box | Joins the front and the back of each port | No address, no settings, no power |
| Cloud (`cloud`) | Internet, carrier, MPLS service, mobile network | An external network crossed as one Layer 3 hop with its latency and loss | Its inside is not modeled |

### Security

| Device type (`type`) | Typical modeled role | What NetAtlas supports | Important limits |
|---|---|---|---|
| Firewall (`firewall`) | Perimeter and zone boundaries | **Routed**: routes and applies its rule base with sessions, also NAT and VPN tunnels; **Transparent**: bridges its data ports with its policy | Without a written policy its traffic is not evaluated; no application identification, TLS inspection, user identities or vendor rule syntax |
| IDS/IPS (`ids_ips`) | Inspection | **Inline**: passes traffic between paired ports and may block it; **Passive**: receives copies from a TAP and alerts | Matches protocols and ports only; no signatures or payload inspection |
| VPN gateway (`vpn_gateway`) | VPN termination | Terminates its VPN tunnels; forwards only to and from them; may give the devices behind it the time (NTP) | No plain transit; remote-access client logins are not simulated |
| Security gateway (`security_gateway`) | Cross-domain boundary | Transfers between exactly two domains what its policy permits, as a filtering bridge, a filtering router or a protocol break | A model of a boundary, not of a product; transfers nothing until its implementation is chosen; a protocol break models HTTPS requests, DNS queries and syslog only |

### Compute

| Device type (`type`) | Typical modeled role | What NetAtlas supports | Important limits |
|---|---|---|---|
| Server (`server`) | Hosts, services, virtualization | An end system with applications and network services (DHCP, DNS, …); hosts VMs and containers | Forwards nothing for others; no CPU or memory model (an inventory is only compared) |
| Virtual machine (`vm`) | A guest of a server | As a server, on its host's virtual switches; may host containers; with **Supports Layer 3** it routes, as a virtual router or firewall | No ports of its own; hosts no VMs |
| Container (`container`) | A guest of a server or a VM | An end system with applications and network services | No ports of its own; hosts nothing |
| Storage (`storage`) | NAS, SAN, backup | An end system with applications; its storage protocols' ports are open | NFS, SMB and iSCSI themselves are not simulated |
| Endpoint (`endpoint`) | PCs, phones, printers, cameras, IoT, PLCs, HMIs | An end system with applications; may send test traffic on its own | A kind (PLC, HMI, camera …) is an icon only, never a different behaviour |

### Equipment

All thirteen behave the same way on the network. With a network port, each is an
end system: it can have an address or use DHCP, answer ping, and run PTP and
applications. It forwards nothing and runs no DHCP or DNS service. What sets
them apart is their role in a setup and their kinds. They are mostly joined by
[signal, power and data interconnects](#non-ip-components-and-interconnects)
between non-IP ports. Each can pass a signal, power or data on between ports
that you group (`opaque_transit`). Signals are not simulated and nothing
electrical is checked.

| Device type (`type`) | What it stands for (kinds) | Specific to it |
|---|---|---|
| Controller (`controller`) | PLC, motion controller, microcontroller, FPGA board, single-board computer, DAQ, safety or robot controller | The machine side of automation; a PLC seen from the IT side can be an Endpoint instead |
| Drive (`drive`) | Stepper or servo drive, frequency inverter, piezo or valve driver | |
| Actuator (`actuator`) | Motor, linear or rotation stage, goniometer, valve, pump, shutter, gripper, heater | |
| Sensor (`sensor`) | Temperature, pressure, position, limit switch, flow, level, force, vibration, humidity, current, voltage, light, GNSS antenna | A GNSS antenna states its bands and how it is powered; a receiver's time and position depend on it |
| Detector (`detector`) | Photodiode, photomultiplier, camera, spectrometer, particle detector | |
| Instrument (`instrument`) | Oscilloscope, multimeter, signal generator, spectrum, network or logic analyzer, lock-in amplifier, power meter, counter | |
| Source (`source`) | Laser, light, X-ray or RF source | |
| Power (`power`) | Power supply, UPS, PDU, battery, converter | What it supplies is shown (*Supplies*, *Powered by*); a device that loses its last supply goes off with it |
| I/O module (`io_module`) | Digital or analog I/O, fieldbus coupler, remote I/O, ADC / DAC board | May join data interconnects of different technologies |
| Adapter (`adapter`) | USB–serial, USB–GPIB or CAN adapter, protocol converter, level shifter | May join data interconnects of different technologies |
| Connection box (`connection_box`) | Breakout or junction box, terminal block, feedthrough, patch box | |
| Component (`component`) | Anything else | Named by its kind, which is required (`kind: other` with a `kind_label`) |
| GNSS receiver (`gnss_receiver`) | Timing receiver or time server, navigation receiver | Gives clocks their reference and devices their position; may serve NTP and PTP. No satellites, signal levels or accuracy; resistance to jamming is taken as stated |

### General

| Device type (`type`) | Typical modeled role | What NetAtlas supports | Important limits |
|---|---|---|---|
| System (`system`) | Whatever its required **purpose** says | **Host** (an end system), **Layer 2 forwarder**, **Layer 3 forwarder**, **Inline**, **Passive monitor**, **Pass-through** (a TAP or patch panel without an IP stack) or **External network**; like equipment, it may pass non-IP data, signals or power between its own ports (`opaque_transit`) | Behaves only as its purpose says; its name, kind or icon never adds behaviour |

**Non-IP participation**: every type except VM and container can have non-IP
ports and take part in interconnects. On a data interconnect, an attachment is a
controller, a target, both, a peer or a receive-only monitor. It sends, receives
or both. On a signal it is an output, an input or a probe. On power it is a
supply or a load. Data is illustrative only, no technology protocol is emulated
(see [above](#non-ip-components-and-interconnects)).

## Model, analyze, simulate: what each establishes

NetAtlas works at three levels, and each one establishes less than real
hardware would:

| Level | What it is | What it establishes |
|---|---|---|
| **Model and visualize** | What you draw and write: devices, connections, configuration | What the architecture *is meant to be*. Validation and the consistency checks find contradictions. A drawn connection is not proof that anything communicates over it. |
| **Analyze** | Static evaluation of the configured model or of a frozen simulation snapshot | Whether the configuration *allows* a communication. What is lost when devices, cables or non-IP connections are off. Which components and failure domains are weak spots. Static feasibility is not proof that an application completes. |
| **Simulate** | Supported exchanges played over simulated time | What *that modeled exchange* observed: its messages, tables and outcome. Not what other exchanges, real implementations or real timing would do. An illustrative non-IP transfer is not proof that the real protocol would complete. |

Behaviour NetAtlas does not support is reported as a limitation. It is not
treated as permitted or successful. No result proves production
performance, availability or compliance.

**Analysis** looks at the architecture as it is written down, or at a snapshot
of a running simulation. It answers these questions:

- Can a source use an application or service, and does the answer come back?
  Addresses, name resolution, path, policy and listener are each reported.
- How are the addresses of each network allocated?
- Which cable, device or LAG cuts something off, or takes a service away?
- What changes when you turn devices, cables or non-IP connections off?
- What is the path MTU?
- Which settings contradict each other?

There are two views: the Analyze view with its switches, and the path trace.
Both have the question or the switches on the left. The answer is at the bottom
or on the right, with the evidence for what you select beside it. Every result
gives its verdict with its context, coverage and limits. It never changes the
model and never sends anything.

![The one Analyze view in the dark theme: the switches of every device and cable on the left with one cable off, the diagram with what is lost marked, and on the right what breaks and how long until the network notices, with two static routes that never notice](docs/img/readme-analyze.png)

*Analyze on `enterprise-campus.yaml` with the cable between core and
distribution turned off. Seven devices are lost. The ports notice at once. The
access points' static default routes behind the switch never notice, so their
traffic is lost until someone fixes it. The weak spots follow below; Addressing
is folded to one line at the bottom.*

![Trace path in the dark theme: the question on the left, the answer and what is established at the bottom, the evidence of a hop on the right, and the path marked in the physical view of a hybrid cloud](docs/img/readme-analysis.png)

*Trace path on `hybrid-cloud.yaml`: the question is on the left. The answer at
the bottom says what is established and what a static check can't establish. The
evidence for one hop is on the right. The path is marked in the diagram.*

**Simulation** runs the architecture over time. The network starts like a
freshly booted one, and you can watch protocol exchanges, adjacencies and
learned tables (ARP, MAC, DHCP leases, routes) as they form. Under
**Network events** you can then act on it:

| Action | What you can learn |
|---|---|
| **Send network packets** | Whether a ping, TCP or UDP exchange gets through, and where and why it doesn't |
| **Join / Leave multicast group**, **Start multicast stream** | How IGMP / MLD, snooping and PIM deliver a stream, and to whom |
| **Start application** | How an application's requests, periodic messages or MQTT publications travel |
| **Send illustrative data**, **Non-IP failures** | Where data may go over the non-IP interconnects under their roles, directions and transit, and where it stops |
| **Interface actions**, a device's **Power off** | How the network reacts to a failure, a shut port or a flapping link, and how it recovers |

Saved **experiments** repeat a sequence of such events from a clean start and
compare the runs. They can also take away, jam or spoof a satellite signal. An
**execution scope** runs one part of a larger model. Each message can be opened
in the **packet inspector**, layer by layer. Simulated packets exist only inside
NetAtlas: nothing is sent to your real network.

![A protocol simulation in the dark theme: the first of five pings from the laptop to the NAS on its way down the house's riser cable, labelled "Test · ICMP Echo → 192.168.10.20", the clock held at t = 30 s while it travels; the Simulation setup, the Network events form, the protocols' status and the event log around the diagram](docs/img/readme-simulation.png)

*A simulation of `private-house.yaml`: the first test ping is on its way, and
Readable pacing holds the clock until it arrives. The Actions panel, the status
of the sessions and the event log are around the diagram.*

### Protocols and services

The simulation covers a broad range of protocols, at different depths. Each
protocol, service and application profile states in the application what it
models and what it leaves out (its ⓘ note in the editor and in
**Start simulation…**). Representative examples:

| Area | Examples | Depth |
|---|---|---|
| Switching and discovery | ARP, NDP, STP/RSTP, LLDP, CDP, LACP, MLAG, VLANs, IGMP/MLD snooping | Exchanges, tables and port states |
| Addressing and network services | DHCP, DHCPv6, SLAAC, DNS, NAT, syslog, SNMP, RADIUS/TACACS+ | Requests, leases and answers; message contents simplified |
| Routing and redundancy | Static routes, OSPF, IS-IS, BGP, EIGRP, RIP and RIPng, BFD, VRRP, HSRP, GLBP, CARP | Sessions, timers and routes with standard default metrics, a bounded routing policy, BGP's one best path and route reflection; databases abstracted (no LSA fields, no BGP MED or communities) |
| Multicast | IGMP/MLD, PIM sparse, SSM and dense mode | Membership, queriers, joins and forwarding |
| Tunnels and overlays | IPsec, GRE, WireGuard, VXLAN, EVPN, MPLS L3VPN, SD-WAN | From full exchanges (IPsec) to session or encapsulation only |
| Applications, messaging and timing | TCP/UDP application profiles, MQTT 5.0, NTP, PTP (IEEE 1588 default profile), satellite time and position (GNSS references with holdover, NMEA 0183) | Messages and state; no measured clock accuracy |
| Non-IP interconnects | USB, serial lines, buses, backplanes, fabrics (technology as text) | Connectivity validated and drawn; illustrative data only, no technology protocol |

Some services are checked for consistency without being simulated, and a
protocol you define yourself is drawn only. Simulation timing follows the
model's parameters; it is not a measurement of real hardware.

## Get started

You need only the built file `netatlas.html`. Running it requires no build
tools.

1. **Get the file.** Download
   [`dist/netatlas.html`](https://github.com/hafnerst/netatlas/blob/main/dist/netatlas.html)
   from the default branch `main` (the latest release), or the same file at a
   [release](https://github.com/hafnerst/netatlas/releases) tag. Releases after
   0.1.3 also attach it as a download. A `SHA256SUMS` file lets you check it
   (`sha256sum -c SHA256SUMS`), and a small provenance file says how it was
   built. Use this built file, not `src/index.html`. How to check a copy against
   its source is in
   [CONTRIBUTING.md](CONTRIBUTING.md#is-the-checked-in-html-current).
2. **Open it** in a current Chrome, Edge, Firefox or Safari: double-click it or
   drag it into a browser window.
3. **Start a model**: **New model**, **Open model…** for a YAML file, or **Load
   example** for one of the built-in examples. New to NetAtlas? **New
   here? First steps** on the start screen opens a manual chapter that builds a
   small network step by step; *Private house* is a good example to begin with.
4. **Explore, analyze or simulate**: switch between **Physical** and **Logical**
   in the toolbar. Select an object to edit it. Press `V` for the **Device
   view** of a device. Use the **Analyze** and **Simulate** menus.
5. **Save, share or export**:
   - **File → Save model as…** writes the model as YAML.
   - **File → Copy link to this model** copies a link that opens it. The whole
     model is inside the link.
   - **Export → Export view as PNG…** (or **SVG…**) saves a picture.
   - **Export → Export as draw.io…** saves the whole model as a `.drawio` file
     for draw.io (diagrams.net).
   - **Export → Design report** and **Cable and port plan** save documents of
     the whole model, each as **HTML…** or **PDF…**.

Saving to a file you choose works in Chromium-based browsers; Firefox and
Safari download a copy instead.

The task-by-task guide is in the application: **Help → User Manual**. It is
part of the HTML file and works offline.

### Choose an example

The built-in examples are grouped by the kind of network they show, in
**File → Open example** and in the pickers of the start screen:

**Home and campus.** One building or site and the services its users need: Wi-Fi, VLANs, address assignment, name resolution.

- [`private-house.yaml`](examples/private-house.yaml): three floors, a DSL modem/router with PPPoE, Wi-Fi networks on VLANs
- [`small-office.yaml`](examples/small-office.yaml): one firewall, one switch, Wi-Fi, a NAS and phones; staff, voice and guests apart
- [`enterprise-campus.yaml`](examples/enterprise-campus.yaml): three tiers, controller-managed Wi-Fi, a forward proxy, the campus services
- [`dual-stack.yaml`](examples/dual-stack.yaml): IPv4 and IPv6 side by side, and one VLAN with IPv6 only
- [`multicast-video.yaml`](examples/multicast-video.yaml): live pictures in a concert hall by multicast, only where a receiver has joined

**WAN and remote sites.** Sites joined over networks someone else runs: tunnels, dynamic routing, the edge router and its rules.

- [`enterprise-wan.yaml`](examples/enterprise-wan.yaml): HQ and two branches over VPN tunnels, dynamic routing, two providers
- [`edge-router.yaml`](examples/edge-router.yaml): one branch router with everything a device configuration has; the model for *Export device configuration…*
- [`remote-sensor-site.yaml`](examples/remote-sensor-site.yaml): a flow sensor and a phone reach their control centre by GRE inside IPsec; only the VPN gateways are on the internet, with a router behind each; NTS time and a signed DNS zone from outside
- [`remote-access.yaml`](examples/remote-access.yaml): three home workers reach the company by WireGuard through one VPN gateway; a firewall decides what they reach

**Data center and cloud.** Where the servers run: a routed fabric, virtual machines and containers, public clouds.

- [`datacenter-evpn.yaml`](examples/datacenter-evpn.yaml): a spine/leaf fabric with EVPN/VXLAN
- [`virtualization.yaml`](examples/virtualization.yaml): a hypervisor cluster, virtual machines and containers
- [`hybrid-cloud.yaml`](examples/hybrid-cloud.yaml): a data centre joined to an AWS VPC and an Azure VNet
- [`two-datacenters.yaml`](examples/two-datacenters.yaml): an application in two sites, and what runs on when a site or a line is lost

**Security boundaries.** What may cross between networks of different trust, and what enforces it.

- [`dmz-services.yaml`](examples/dmz-services.yaml): a firewall with VPN and NAT, an IPS, a reverse proxy and a load balancer
- [`cross-domain.yaml`](examples/cross-domain.yaml): a Security gateway that breaks the protocol between two domains
- [`operations-center.yaml`](examples/operations-center.yaml): three separate networks joined by Security gateways, and a private cloud over IPsec

**Industrial and timing.** Control networks and the exact time and position they depend on.

- [`ot-network.yaml`](examples/ot-network.yaml): a PLC and an HMI behind a protocol gateway, a passive IDS, MQTT
- [`segmented-plant.yaml`](examples/segmented-plant.yaml): office, industrial DMZ, control level and two cells, separated by firewalls
- [`smart-building.yaml`](examples/smart-building.yaml): heating, doors, cameras and office on the same switches, kept apart by VLANs and a firewall
- [`timing-ptp.yaml`](examples/timing-ptp.yaml): PTP grandmasters, a boundary and a transparent clock
- [`gnss-timing-position.yaml`](examples/gnss-timing-position.yaml): civil GPS and MilGPS receivers, PTP and NTP, position data over serial and IP

**Embedded and lab systems.** Buses, serial lines, signals and power beside the IP network.

- [`vme-rack.yaml`](examples/vme-rack.yaml): a VME crate with its backplane, fabric, 1553, CAN, serial and USB beside Ethernet
- [`lab-setup.yaml`](examples/lab-setup.yaml): a motion test bench: signals, power and adapters around a small network

[examples/README.md](examples/README.md) describes each one in detail. Three good
places to start:

| Example | What it demonstrates | What you can inspect or try | Modeling boundary |
|---|---|---|---|
| [`enterprise-wan.yaml`](examples/enterprise-wan.yaml) (IP) | HQ and two branches: IPsec, GRE and OSPF over internet uplinks, eBGP to two ISPs, VRRP, LACP, a WireGuard backup through an LTE modem | Trace path (`T`) from `hq-fw` to `hq-log` (two equal-cost paths). In Analyze (`Shift+A`), turn `hq-core1` off and see what breaks. Start the simulation and watch the tunnels come up | Routing databases are abstracted; timing is modeled, not measured |
| [`ot-network.yaml`](examples/ot-network.yaml) (IP, industrial) | A PLC, HMI, MQTT broker, protocol gateway, TAP and passive IDS in an OT cell next to the IT side | Trace path from `hmi/poll` to the PLC; turn the broker off in Analyze and see which paths are lost; the saved experiment *Telemetry and polling while the cell cabinet is down* | Modbus TCP and other industrial protocols are application labels over TCP/UDP: their contents are not modeled |
| [`vme-rack.yaml`](examples/vme-rack.yaml) (non-IP and mixed) | A VME64x crate. Its boards share a VMEbus backplane and an SRIO fabric. It also has MIL-STD-1553, CAN, RS-232, USB and Ethernet | Filter the physical view to IP or non-IP. Start the simulation and watch the illustrative traffic. **Send illustrative data** from the 1553 bus controller. Fail an interconnect and see where data stops | Interconnects carry illustrative data only (no bus protocol, arbitration or timing), and the IP side never uses them |

### Open a model from a web server

`netatlas.html` itself loads nothing, so it cannot read a YAML file from a
URL. For a stable address that always opens the current version of a model
file (from a wiki, a ticket or a bookmark), use the small redirecter
[`tools/netatlas-open.html`](tools/netatlas-open.html). It fetches the file,
puts it into a `#model=` link (the same as **File → Copy link to this
model**) and forwards to NetAtlas.

**How to:**

1. Copy `dist/netatlas.html` and `tools/netatlas-open.html` into one folder
   on your web server. Put your model files in that folder or in subfolders
   below it (at any depth).
2. Copy `tools/models.json` into the same folder and edit it to list the
   models you want to share (see the landing page below). Without it the
   landing page has only a field to type a path.
3. Open `https://server/path/netatlas-open.html?model=mymodel.yaml`: the
   model opens at once, view only.
4. Variants: `&mode=edit` opens it for editing, `&view=logical` in the
   Logical view, `?model=models/laba/laba-part1.json&view=logical` a file in
   a subfolder, and `&app=` names a NetAtlas page elsewhere on the same
   server.
5. Bookmark the address or link it in a wiki: it always opens the file as
   it is now on the server.

**Only the redirecter's folder and below.** Every model and the list (`list=`)
must be a file in the folder of `netatlas-open.html` or in a subfolder. This
holds for `model=`, the entries of the list and a typed path. Write the path
from that folder: `models/laba/laba-part1.json`. Refused, with a notice: a `.`
or `..` part in any spelling (`%2e%2e`, `..\`), even one that would come back
into the folder (`models/../lab.yaml`); a path starting with `/` or `\` (and
`//host/…`); an encoded `/`, `\` or NUL (`%2F`, `%5C`, `%00`); a folder instead
of a file. A full address of the same server
(`https://server/path/models/lab.yaml`) is accepted if it is inside the folder.
The model's own query (`lab.yaml?token=…`) is kept.

**The landing page.** Without `model`, `netatlas-open.html` shows a small card.
Choose a model, Physical or Logical, View only or Edit, and press **Open
model**. The card also appears for a value it can't use, with a notice. What the
address gives is preselected: `netatlas-open.html?view=logical&mode=edit` opens
the card with Logical and Edit chosen. Back returns to the card. The models come
from a list file, `models.json` next to the redirecter (or
`&list=lists/other.json`, in the same folder or below). The repository has a
sample, [`tools/models.json`](tools/models.json): **copy it next to
`netatlas.html` and `netatlas-open.html` on your server and edit it** so it
lists the models you want to share. Its entries are samples; replace them:

```json
{
  "models": [
    { "title": "Lab bench", "model": "lab.yaml", "description": "Motion test bench", "group": "Labs" },
    { "title": "Lab A, part 1", "model": "models/laba/laba-part1.json", "group": "Labs" },
    { "title": "Plant", "model": "models/plant.yaml" }
  ]
}
```

`title` and `model` are required, `description` and `group` optional; a
plain array of entries works too. `model` is a path relative to the list
file, in the redirecter's folder or a subfolder, without `..`. Without a
list the card has a field for a path instead. At most 500 entries and
256 KiB; an entry with no title or model, or with a model outside the
folder, is left out and counted.

To try it on your own computer, serve the folder with any local web server,
for example `python3 -m http.server 8000`, and open
`http://localhost:8000/netatlas-open.html`.

**Security restrictions:**

- The redirecter fetches the model and the list only from its own server. It
  forwards only to a NetAtlas page on that server. It refuses other sites,
  `javascript:` and `data:` addresses, and addresses with a user name or
  password. It also refuses anything above its own folder (see above). This
  holds for the address and for the list. Its own checks enforce these rules.
  Its Content Security Policy (`connect-src 'self'`) also stops the browser from
  fetching from another site. The policy does not control where the page
  forwards to. It follows no redirect (link the file's final address) and sends
  no `Referer`.
- Its messages never repeat what the address says. The list's texts are shown as
  plain text. So a link or a list can't put its own markup on your server's
  page.
- A model is untrusted input, as a file is: open models only from sources you
  trust. It is validated like a file you open. The same holds for the list. A
  link can name any JSON file on your server with `&list=`; the card then shows
  its path ("List: …"). So trust only lists that you put on the server yourself,
  just as with the models.
- View only is a convenience, not protection. After the redirect, the whole
  model is in the address. Anyone can remove `&mode=view` or choose **Allow
  editing**. The files are as readable as your server makes them.
- `netatlas.html` itself still loads nothing (`connect-src 'none'`): only
  the redirecter fetches.
- The folder rule is a check in the page on the address, **not access control**.
  The web server still gives its files to anyone who asks it directly. A
  symbolic link, an alias or a rewrite rule inside the folder can point
  elsewhere. Restrict which files are readable on the server itself.

**Limitations:**

- The redirecter, `netatlas.html`, the list and the YAML files must be on the
  **same web server** (the same scheme, host and port). The list and the models
  must be in the redirecter's folder or below it. Another host, port or a folder
  above it is not possible.
- It needs a web server: opened from a local folder (`file://`), a page may
  not read other files, and the card says so.
- A model file of at most 2 MiB, in UTF-8.
- A browser from 2023 or later (with `CompressionStream`).

### Rules in a spreadsheet

The ruleset editor's **Export…** writes a device's communication matrix or NAT
rules as a file to edit in a spreadsheet. **Import…** reads it back. You see
what changes before anything is written. The import is one undo step (`Ctrl+Z`).

| Format | What it holds |
|---|---|
| `.xlsx` (recommended) | The rows as an Excel table: row 1 has the column groups, row 2 the exact column names. Optional columns have a lighter header. Dropdowns come from a `Defines` sheet. Formulas warn about missing, unknown or malformed values. A `Legend` sheet explains every column with an example. No macros; NetAtlas checks every cell again on import. |
| `.csv` | Only the values: one row per rule, the columns in order, UTF-8, comma-separated. Opening a CSV in Excel or LibreOffice can turn `80,443` or `1-12` into a number or a date (in LibreOffice choose *Text* for the columns when it asks); the `.xlsx` keeps them as typed. |

The last column, `netatlas-id`, is filled by NetAtlas: **you never need to fill
it**, or to have it at all. Leave it blank for new rows, and NetAtlas gives them
ids. With it, an import updates the right rows and notices rows changed in
NetAtlas since the export. Without it, or with a damaged cell (which only
warns), a row is matched by its content: the same addresses, ports, protocol,
direction, interfaces and filter group. A NAT rule without an original address
is matched by its hosts. If a row fits several rules, you decide. The columns
may be in any order; a workbook's header is row 1, or row 2 under NetAtlas's
column groups. A column named `id` (as the editor calls it) is read as the rows'
ids too. Rows are matched by it first. Changes made in NetAtlas since the export
are not noticed then, but the review shows every changed cell. An import deletes
a rule that is not in the file only when you choose so; **Replace all** is a
separate, confirmed choice. A file with an error, or a formula in a cell,
imports nothing. **Import…** reads `.csv`, `.xlsx` and `.xlsm` files; the macros
of an `.xlsm` are ignored (never opened or run), and only its cells are read.

## Documentation and limitations

- **Help → User Manual** in the application: how to do each task, offline.
- [docs/FORMAT.md](docs/FORMAT.md): the YAML model format and its rules,
  with every device type and its capabilities;
  [docs/YAML-SUBSET.md](docs/YAML-SUBSET.md): the YAML that is supported.
  [docs/DEVICE-CONFIG.md](docs/DEVICE-CONFIG.md): the file *Export device
  configuration…* writes for one device (its settings after the profiles,
  users, roles, rulesets and what is not stated). FORMAT.md's *Device
  settings* lists every setting and whether the simulation uses it.
- [examples/README.md](examples/README.md): the built-in examples.
- [docs/SUPPORT.md](docs/SUPPORT.md): what each protocol, service, analysis
  and non-IP interconnect implements and leaves out (generated from the
  application's own statements); [docs/LIMITATIONS.md](docs/LIMITATIONS.md):
  the simplifications and unsupported cases, area by area.
- [CHANGELOG.md](CHANGELOG.md): what changed in each release.
- [SECURITY.md](SECURITY.md): how to report a vulnerability privately.

Important boundaries:

- The simulation models architecture-level behaviour. It is not an emulator
  of vendor operating systems, and its fidelity varies by protocol.
- Non-IP interconnects are drawn, validated and carry illustrative data;
  no non-IP technology or protocol is emulated, and nothing converts between
  them and the IP side.
- Modeled timing does not predict the performance of real hardware or the
  accuracy of real time synchronization.
- Analysis and checks read the model, not device configurations: they find
  contradictions in what is written down.
- Most device settings are configuration only: they are validated and
  exported, not simulated (FORMAT.md's settings table says which are). The
  export is NetAtlas's own YAML, not a vendor's command syntax.
- Large models work, but drawing and simulating them gets slower as they grow.
- NetAtlas is still evolving. The model format is version 1 (`netatlas: 1`).
  NetAtlas is not in production yet, so the format can still change within that
  version, without backward compatibility. A file from an earlier release may
  need changes. They are listed in [docs/FORMAT.md](docs/FORMAT.md) and
  [CHANGELOG.md](CHANGELOG.md). The application version (0.1.17) and the model
  format version are independent.

## Development

Building from source needs Node.js 22 or later (CI uses 24); the only
dependency is the TypeScript compiler.

```sh
npm ci             # TypeScript only, as pinned in package-lock.json
npm run build      # writes dist/netatlas.html
npm test           # builds, then runs every test suite
npm run verify     # everything CI checks, from freshness to the browser suites
```

The browser tests need Chrome, Edge or Chromium. Branch rules, the release
procedure and the build in detail are in [CONTRIBUTING.md](CONTRIBUTING.md);
the code's structure is in [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md), the
tests in [docs/TESTING.md](docs/TESTING.md).

## Technical overview

A compact summary for readers who want to know how NetAtlas is built. Each
part links to the document with the details.

### Architecture

- **One offline file.** The TypeScript source in `src/` is compiled and
  bundled into `dist/netatlas.html`: one inline script, its styles, the
  examples and the manual. Nothing is loaded at runtime. The only
  development dependency is the TypeScript compiler, and the build refuses
  any third-party module.
- **Layers with enforced boundaries.** `model` → `analysis` → `validation`
  / `layout` → `diagram` / `editor` → `ui` → `app`, with `yaml` beside
  them. Each layer imports only those below it, and
  `test/architecture.test.mjs` fails on any other import. All network
  logic (routing, path tracing, failure impact, checks, the simulation) is
  in `src/analysis/` and never touches the page.
  ([docs/ARCHITECTURE.md](docs/ARCHITECTURE.md#layers))
- **The YAML tree is the document.** Edits change the parsed YAML in place, so a
  saved file keeps its comments, key order, quoting and unknown keys. The typed
  model is derived from the tree after every edit. One schema
  (`src/yaml/schema.ts`) defines every key for validation, the editor and the
  inspector.
  ([docs/ARCHITECTURE.md](docs/ARCHITECTURE.md#design-decisions-and-trade-offs),
  [docs/FORMAT.md](docs/FORMAT.md), [docs/YAML-SUBSET.md](docs/YAML-SUBSET.md))
- **Configured versus derived.** A fact is stored once. What follows from it,
  such as network members or a port's networks, is computed and only
  displayed, so it can't go stale.
- **Deterministic.** Layouts, analyses and the simulation depend only on the
  model and the user's actions, never on file order, time or machine. The
  simulation is a discrete-event engine on its own clock with a seeded
  random source, so a run is repeatable.
- **Analysis and simulation agree.** Each rule (routing, policy, the
  port grammar, listening ports) is written once in `analysis/`, and the
  static analysis and the simulation both import it. The UI reaches the
  simulation only through its facade (`analysis/sim/simulation.ts`).
- **Capabilities, not type names.** What a device does (bridge, route,
  filter, …) comes from one resolver, `model/capabilities.ts`. So a new
  device type is a registry entry, not a change spread through the code.
  ([docs/ARCHITECTURE.md](docs/ARCHITECTURE.md#extending))
- **Model format and application version are independent.** Files say
  `netatlas: 1`; the application has its own semantic version.

### Security and privacy

A model file is treated as untrusted input, and **the page sends no data
anywhere**:

- **No network access.** The page's Content Security Policy is
  `default-src 'none'` with `connect-src 'none'`, and it allows no external
  script, style, font, frame or image. The code uses no network API.
- **Proven three ways:** a static check of the built file, the release's own
  self-test inside the page, and `test/offline.test.mjs`. That test records
  every request the page makes. Only the page itself and `data:` / `blob:` URLs
  are allowed. ([docs/TESTING.md](docs/TESTING.md#offline))
- **Data leaves the page only when you ask.** Saving writes to a file you
  choose or downloads a copy; exports and **Copy** work the same way. A
  model's documentation links (`http:`, `https:` or `file:` only) open in a
  new tab when you click one, with no referrer and no access back to the
  page. The page reads no file you did not open.
- **Input can't become code.** Model text reaches the page only as text or
  validated attribute values. The bundle contains no `innerHTML`, `eval` or
  `Function`, and the scene drops `on*`, `href`, `src` and `style`
  attributes. CSV exports neutralize spreadsheet formulas.
- **Bounded input.** File size, YAML depth and nodes, entity counts, layout
  work and the undo history are all limited.
  ([docs/ARCHITECTURE.md](docs/ARCHITECTURE.md#security-model))
- **Releases are verifiable:** a `SHA256SUMS` file, a provenance file and a
  build provenance attestation. To report a vulnerability, see
  [SECURITY.md](SECURITY.md).

These guarantees cover the page itself. The browser, its extensions and the
operating system are outside its control.

### Tests

`npm test` runs four suites (`scripts/run-tests.mjs`), each test file in
exactly one of them ([docs/TESTING.md](docs/TESTING.md#suites)):

| Suite | What it tests |
|---|---|
| `unit` | Everything without a page: YAML, validation, analysis, layout, the simulation on its own clock (no real sleeps), the layer rules, the static audit of the built file, the build and workflow rules |
| `browser` | Real pointer and keyboard input in Chrome, both themes, and the full in-browser self-test of the test build. Its sections (`src/app/selftest/`) each start from a reset and can be run alone |
| `public` | The committed `dist/netatlas.html` exactly as shipped: the release package check, its own self-test, and the offline contract observed from outside |
| `viewport` | The layout at twelve window sizes, from narrow to wide, including the one-region layout of small windows |

Test design rules:

- No retries: a failure is reported as it happened.
- In CI the browser suites run in `--strict` mode: a missing browser is a
  failure.
- Static and simulated verdicts are tested in pairs.
- The release has a size budget.

`npm run check:dist` proves the committed generated files match the source, and
`check:repro` proves two builds are identical. A manual check covers Firefox,
Safari, real zoom and the file dialogs
([docs/TESTING.md](docs/TESTING.md#manual-check-any-browser-eg-firefox-or-safari)).

## CI/CD and the Git workflow

### Branches

```
feature/x ──PR──┐
fix/y ─────PR───┼──► dev ──release PR──► main ──tag──► Release workflow ──► draft release
docs/z ────PR───┘
```

- `main` is the release branch and `dev` the integration branch. Nobody
  pushes to either: every change arrives as a pull request. A release PR into
  `main` comes only from `dev`.
- Each task gets a short-lived `feature/`, `fix/`, `docs/` or `chore/`
  branch from the latest `dev`, deleted after its merge.
- The maintainer (@hafnerst) reviews and merges every PR. The author never
  approves their own, and nothing merges automatically (auto-merge is off).
  ([CONTRIBUTING.md](CONTRIBUTING.md))
- GitHub rulesets enforce this. Changes come only by pull request, with a code
  owner's approval, resolved conversations and passing CI checks. A push needs a
  new approval. Force pushes and deletion are blocked. Only the maintainer
  creates release tags.
  ([docs/REPOSITORY-SETTINGS.md](docs/REPOSITORY-SETTINGS.md))

### Checks on every pull request

`.github/workflows/ci.yml` runs on every PR into `dev` or `main` and on every
push to them. Its checks are **required** for a merge
([docs/TESTING.md](docs/TESTING.md#ci)):

| Check | What it verifies |
|---|---|
| Source and generated files | type check, the committed generated files match the source (`check:dist`), the build is reproducible (`check:repro`), the release package check and size budget |
| Model and analysis tests | the `unit` suite |
| Compatibility (Node 22 on Linux), (Node 24 on Windows) | the build and the `unit` suite on another Node version and operating system |
| Browser regression tests | the `browser` suite with a pinned Chrome for Testing |
| Public artifact | the `public` suite on the committed `dist/netatlas.html` |
| Viewport checks | the `viewport` suite |
| Workflow lint | actionlint, shellcheck and zizmor on the workflows |
| Release PR source | a PR into `main` must come from `dev` |

`.github/workflows/security.yml` adds **CodeQL** (on every PR, every push to
`dev` or `main`, and weekly) and a **dependency review** of PRs. Both are
advisory, but an open CodeQL review thread blocks the merge until it is
resolved. **Dependabot** proposes grouped updates of the npm lockfile and
the pinned GitHub Actions once a month, as PRs into `dev`
(`.github/dependabot.yml`). Every action is pinned to a full commit SHA, and
the workflows run with read-only permissions unless a job needs more.

### Releases

1. A release-preparation PR into `dev` sets the version and the CHANGELOG
   section. A release PR then merges `dev` into `main`.
2. The maintainer tags the merge commit (`vX.Y.Z`) and starts the **Release**
   workflow (`.github/workflows/release.yml`) by hand.
3. The workflow checks the tag, the versions and the CHANGELOG, verifies the
   committed file and runs every suite. It then builds `netatlas.html`,
   `SHA256SUMS`, `provenance.json` and an attestation.
4. After the maintainer approves the `release` environment, it re-checks that
   the tag still names the verified commit and attaches the files to a
   **draft** release.
5. The maintainer publishes the draft. Releases published from v0.1.7 on are
   immutable.

Details: [CONTRIBUTING.md](CONTRIBUTING.md#releasing).

## License

NetAtlas is licensed under the [Apache License, Version 2.0](LICENSE).
**Help → License** shows it in the application.
