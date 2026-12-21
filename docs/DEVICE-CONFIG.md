# Device configuration export

*Export device configuration…* (the device's right-click menu) writes what the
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
* **Never exported:** labels, descriptions, free-form `attrs`, MAC addresses,
  documentation links, kind and role, the layout, `simulation` blocks, anything
  learned or observed, and **secrets**. A secret (an AAA secret, a Wi-Fi
  passphrase) is never written, whatever it holds; the file says only that one
  is set (`not_represented`).
* **Other devices** appear only as names or addresses the device itself uses
  (a next hop, an NTP upstream, a tunnel destination). A relation's neighbour is
  never written.
* **Deterministic.** The same model gives the same bytes, whatever the order of
  the model file: interfaces are in natural order (`Gi0/2` before `Gi0/10`,
  the physical ones first, then loopbacks, virtual and tunnel interfaces), routes
  by VRF, prefix, distance and next hop, protocols and services by id, protocol
  parameters in the registry's order. Lists whose order is their meaning (the
  rows of a ruleset, once they are part of the file) keep the order they were
  written in. There is no timestamp.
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
| `vrfs` | The VRF names the device's interfaces and routes use; a VRF has no other setting in the model. |
| `vlans` | The VLAN ids its interfaces carry, ascending, runs as `30-39`; no names (the model has none). |
| `interfaces` | One list: `type: physical`, then `loopback`, `virtual`, `tunnel`. See below. |
| `routes` | The static routes: `prefix`, `via`, `interface`, `blackhole`, `distance`, `metric`, `vrf`, `name`, as written. |
| `igmp_mld_snooping` | A switch's per-VLAN setting, `enabled` true or false. |
| `dns_servers` | The resolvers written on the device. |
| `protocols` | The routing protocols the device enables, with the parameters written on the device and the **bindings** (below). |
| `services` | The services of the registry the device runs, with their parameters and lists as written, plus `dhcp` and `dns`. |
| (features) | The ACL / firewall feature and the NAT feature with their rulesets: written by the rulesets part, see [Features](#features). |
| `not_represented` | What the file does not carry: `what` (a path) and `why`. |

### Interfaces

`id`, `type`, then only what is written: `parent` (a subinterface `Gi0/0.100`
on `Gi0/0`, from the format's naming rule), `admin_state` (`up` or `down`),
`mtu`, `speed` and `duplex`, `vrf`, `ipv4: dhcp`, `addresses`, `ipv6` (only a
method that is not static: static is what addresses mean), `dhcp_relay`, `vlans`,
`native`, `routed`, `vlan` (a VLAN interface), `members` and `min_links` (an
aggregate), `source` and `destination` (a tunnel), and `protocols` (the settings
of a VRRP group and the like on that interface).

**Speed and duplex belong to the port, not to the cable.** The model writes
them on the end of a link (`a: {device, interface, speed, duplex}`); the file
takes them from there. The link's own `speed` is the cable's and is never
exported as a port speed. A port that is on no link, or whose link end writes
neither, has neither key.

### Protocol bindings

The model keeps "OSPF area 0 on Gi0/0" on the **relation** (`attrs`, per
endpoint), not on the device. The file writes it where a device configuration
has it: `protocols.<id>.interfaces: [{id: Gi0/0, area: 0}]`, built from the
relations of that protocol that name this device's interface, only with keys
the relation writes. Two relations that write different values for one key on
one interface are reported and neither is written. A relation that names the
device and no interface has no binding to write (reported). The neighbour, a BGP
neighbour's address included, is never written.

## Blockers

The export is refused while any of these holds (each is listed in the dialog):

* the model has an error on this device;
* a reference the file would write does not resolve (a `router_id` loopback, a
  route's exit interface, an aggregate's member);
* the device has one of the **legacy rule keys** (`policy`, `services.nat`,
  `services.inspection.block`, `services.separation.rules`, the firewall
  `allow` list): they are policy and cannot be written yet;
* with rulesets: a feature that does not state `enabled`; an ACL / firewall
  feature with no `default_action`; rows without the feature that owns them; a
  row with an error (bad grammar, an unresolved interface, zone or filter group,
  `DENY_REDIRECT` without a physical `egress`); an id used twice; a converted row
  nobody has reviewed.

Everything else that cannot be written only goes to `not_represented`:
router advertisements, route policy lists, protocols the model defines
itself, VPN, Wi-Fi, virtualization and application instances, DNS names,
management interfaces, port pairs, and every secret that is set.

## Features

The ACL / firewall feature (`policy`), the NAT feature (`nat`) and the two
rulesets `communication_matrix` and `nat_rules` are written by
`src/analysis/device-config-rulesets.ts` from the rulesets contract
(`src/model/ruleset.ts`): the state of each feature (`enabled`, never
defaulted), its settings, and **every row in the order it was written**, each cell
in the contract's spelling; an empty cell is left out (empty is never `ANY`).
A row with an empty field is exported as written and reported as not
evaluated. The adapter that hands the model's rows to that function is added
with the rulesets.

Row text is exported **as written**, `Comment` and `description` included: do not
put a secret into one.

## Examples

A router. The model's `label`, its documentation and its attributes are not in
the file; `Gi0/1`'s speed and duplex come from its cable end:

```yaml
schema_version: 1
id: edge1
hostname: edge1.example.net
type: router
router_id: lo0
vrfs: [MGMT]
vlans: [10, 20, 30-39]
interfaces:
  - id: Gi0/0
    type: physical
    admin_state: up
    mtu: 1500
    vrf: MGMT
    addresses: [10.0.0.1/30]
  - id: Gi0/1
    type: physical
    admin_state: down
    speed: 1G
    duplex: full
    vlans: [10, 20, 30-39]
    native: 10
  - id: Gi0/2
    type: physical
    addresses: [10.0.2.1/24]
  - id: lo0
    type: loopback
    addresses: [10.255.0.1/32]
  - id: Vlan10
    type: virtual
    addresses: [10.10.0.1/24]
    vlan: 10
routes:
  - prefix: 0.0.0.0/0
    via: 10.0.0.2
    distance: 5
  - prefix: 192.0.2.0/24
    blackhole: true
    vrf: MGMT
protocols:
  ospf:
    process: 1
services:
  ntp:
    upstreams: [192.0.2.123]
```

A switch that states only its ports: nothing else is in the file, and nothing
is made up (no hostname, no admin state, no protocols).

```yaml
schema_version: 1
id: sw1
type: switch
vlans: [10, 20]
interfaces:
  - id: Gi1/0/1
    type: physical
    vlans: [10]
  - id: Gi1/0/2
    type: physical
    vlans: [10, 20]
```
