/**
 * The service registry: every service a device may run (`services:`), the
 * built-in functions of the appliances among them, and for each what it
 * needs. It is data, like the device types' registry: who may run a
 * service is a list of types with the capability conditions on top (a
 * routed firewall, a Layer 3 switch, a System that is a host), and a
 * reason when a device may not. Validation, the editor's Services card,
 * the badges, the simulation and docs/FORMAT.md's service matrix read it.
 *
 * Kinds of entries:
 *   built in   the appliance's own function: always there and not
 *              removable (a VPN gateway's VPN gateway, a Security
 *              gateway's Domain separation, an access point's Wireless
 *              access, a load balancer's Load balancing, an IDS/IPS's
 *              Inspection); `required` when its configuration must be
 *              written;
 *   optional   enabled on a device that may run it, with its parameters
 *              (none chosen for the user: a required one is an error until
 *              it is written).
 * A Security gateway runs nothing but its Domain separation: nothing is
 * allowed on it implicitly.
 */
import { Capabilities, DeviceLike, capabilities } from './capabilities';
import { DEVICE_TYPE_IDS, EQUIPMENT_TYPE_IDS, deviceTypeLabel } from './device-types';
import { PTP_DELAYS, PTP_PROFILES, PTP_TRANSPORTS } from './ptp';
import type { Support } from './support';
import { PPPOE_LIMIT_MAX } from './pppoe';
import { HOLDOVER_MAX, OSCILLATORS, REFERENCE_KINDS } from './gnss';

/** What a parameter holds, as written. */
export type SvcParamType =
  | 'text'
  | 'int'
  | 'port'
  | 'address'
  | 'prefix'
  | 'enum'
  | 'bool'
  | 'addresses'
  /** addresses or DNS names */
  | 'hosts'
  /** networks (CIDR) */
  | 'prefixes'
  | 'devices'
  | 'interface'
  | 'interfaces'
  /** one of the device's own opaque ports */
  | 'opaque_port'
  | 'secret'
  | 'portlist'
  | 'duration'
  | 'topics';

export interface SvcParam {
  key: string;
  label: string;
  type: SvcParamType;
  /** required always, or when the other values say so (a reverse proxy's upstream) */
  required?: boolean | ((v: SvcValues) => boolean);
  /** only when the other values say so (written otherwise: an error) */
  when?: (v: SvcValues) => boolean;
  options?: ReadonlyArray<{ id: string; label: string }>;
  suggestions?: readonly string[];
  min?: number;
  max?: number;
  help: string;
  placeholder?: string;
  /** written and checked, without an effect in the simulation: its label says so */
  unsimulated?: true;
  /** only the simulation reads it (a clock's initial error): no device has such a setting, so the device configuration export leaves it out and says so */
  simulationOnly?: true;
  /** shown in the collapsed Advanced section of its card (an infrequently changed setting, a modelling default) */
  advanced?: boolean;
  /** one of several parameters is enough: what the service needs, in words, said once at this one */
  either?: string;
  /** … and at the others, the key of the one that says it */
  saidAt?: string;
}

/** A list of entries of a service (a NAT's rules, a Wireless access's networks), each with its parameters. */
export interface SvcList {
  key: string;
  label: string;
  /** what one entry is called ("rule", "network") */
  item: string;
  required?: boolean;
  /** it applies only with these values of the service (a reverse proxy's published services) */
  when?: (v: SvcValues) => boolean;
  params: SvcParam[];
}

/** A placeholder for a secret: `<name>` or `${NAME}` (never the secret itself). Validation warns about anything else; an export prints only this. */
export const SECRET_RE = /^(<[^<>\s][^<>]*>|\$\{[A-Za-z_][A-Za-z0-9_]*\})$/;

/** What an export prints for a value of a secret parameter (or a passphrase): the placeholder as written, never anything else. */
export function secretShown(v: string): string {
  return SECRET_RE.test(v.trim()) ? v.trim() : '(set, not shown)';
}

/** The values of a service (or of one entry), by key, as read. */
export type SvcValues = { [key: string]: unknown };

export interface SvcDef {
  /** its key under `services:` */
  id: string;
  label: string;
  /** its badge in the diagram (at most 5 characters) */
  badge: string;
  help: string;
  /** the types that may run it (before the capability conditions) */
  types: readonly string[];
  /** a capability condition on top: its reason when it is not met */
  needs?: (c: Capabilities, d: DeviceLike) => string | null;
  /** the types it is built into (always there, not removable) */
  builtIn?: readonly string[];
  /** a built-in function whose configuration must be written */
  required?: boolean;
  params: SvcParam[];
  lists?: SvcList[];
  /** read and edited by its own code (DHCP, DNS, the Hypervisor, the Container engine, the VPN gateway, Domain separation, Wireless access) */
  custom?: boolean;
  /** what NetAtlas does with it: drawn, checked, or simulated, and what it leaves out (model/support.ts) */
  support: Support;
}

const SERVERS = ['server', 'vm', 'container'];
const PORT = { min: 1, max: 65535 };
const routedFirewall = (c: Capabilities): string | null => (c.firewallPolicy && !c.l3Forward ? 'a transparent firewall forwards no IP of its own: make it routed' : null);
const l3Switch = (c: Capabilities): string | null => (c.switchFeatures && !c.l3Forward ? 'a Layer 2 switch routes nothing: make it a Layer 3 switch first' : routedFirewall(c));
const systemHost = (c: Capabilities, d: DeviceLike): string | null => (d.type === 'system' && !c.host ? 'only a System whose purpose is Host runs services' : null);
/** an application runs on a device with an IP stack of its own that is an end system (a host): never on a passive or forwarding-only one */
const hostOnly = (c: Capabilities, d: DeviceLike): string | null => (d.type === 'system' ? systemHost(c, d) : !c.host && !c.serviceHost ? 'it has no host IP stack of its own for applications' : null);

/** What disciplines a clock and how long it keeps time without it: the same of a PTP clock and an NTP server (analysis/reference.ts reads them). */
const clockParams = (when?: (v: SvcValues) => boolean): SvcParam[] => [
  { key: 'oscillator', label: 'Oscillator', type: 'enum', unsimulated: true, advanced: true, ...(when ? { when } : {}), options: OSCILLATORS, help: 'What keeps its time without a reference (configuration: no drift follows from it).' },
  { key: 'holdover', label: 'Holdover', type: 'duration', max: HOLDOVER_MAX, advanced: true, ...(when ? { when } : {}), help: 'How long it stays within its specification without its references, e.g. 4h.', placeholder: '4h' },
];
const REFERENCES: SvcList = {
  key: 'reference',
  label: 'References',
  item: 'reference',
  params: [
    { key: 'kind', label: 'Kind', type: 'enum', required: true, options: REFERENCE_KINDS, help: 'What gives it its time; the first usable one in the list is taken.' },
    { key: 'via', label: 'Port', type: 'opaque_port', help: 'Its own timing port the reference comes in at (none: its built-in receiver).' },
  ],
};

export const SERVICES: ReadonlyArray<SvcDef> = [
  {
    id: 'dhcp',
    label: 'DHCP server',
    badge: 'DHCP',
    help: 'Leases addresses to the clients of its scopes.',
    support: { level: 'modeled', does: 'IPv4 leases from its scopes (DISCOVER, OFFER, REQUEST and ACK, through relays too, renewal, rebinding and expiry); DHCPv6 from its IPv6 scopes on its own link, stateful (Solicit, Advertise, Request, Reply, renewal) and stateless (DNS servers only).', not: 'RELEASE, INFORM, option 82; DHCPv6 relays, prefix delegation, Rapid Commit.' },
    types: ['router', 'switch', 'firewall', ...SERVERS],
    needs: l3Switch,
    params: [],
    custom: true,
  },
  {
    id: 'pppoe',
    label: 'PPPoE server',
    badge: 'PPPOE',
    help: 'The provider’s side of a PPPoE access: gives each session an address.',
    support: { level: 'modeled', does: 'Sessions of the PPPoE clients on its access interfaces: discovery (PADI, PADO, PADR, PADS), the login and the address as one step each, a session limit, and another address for the next session.', not: 'the negotiation of PPP’s options (LCP, PAP or CHAP, IPCP) message by message, checking the credentials, RADIUS, IPv6 over PPP.' },
    types: ['router', 'firewall'],
    needs: routedFirewall,
    params: [
      { key: 'interfaces', label: 'Access interfaces', type: 'interfaces', required: true, help: 'Where its clients connect. They need no address of their own.' },
      { key: 'pool', label: 'Address pool', type: 'text', required: true, placeholder: '203.0.113.10-203.0.113.99', help: 'The IPv4 addresses it assigns, start-end.' },
      { key: 'gateway', label: 'Gateway address', type: 'address', required: true, placeholder: '203.0.113.1', help: 'Its own address: the clients’ default gateway.' },
      { key: 'dns', label: 'DNS servers', type: 'addresses', help: 'The DNS servers it gives its clients.' },
      { key: 'session_limit', label: 'Session limit', type: 'duration', max: PPPOE_LIMIT_MAX, placeholder: '24h', help: 'It ends a session after this long (empty: never).' },
      { key: 'new_address', label: 'New address each time', type: 'bool', help: 'Whether the next session gets another address (yes if empty).' },
      { key: 'service_name', label: 'Service name', type: 'text', advanced: true, help: 'Answers only clients that ask for this service or for any.' },
    ],
  },
  {
    id: 'dns',
    label: 'DNS server',
    badge: 'DNS',
    help: 'Answers queries for its zones; a router or firewall as a forwarder.',
    support: { level: 'modeled', does: 'Answers A and AAAA queries from its zones (the model’s DNS names and its own records), follows CNAMEs, asks its forwarders.', not: 'DNSSEC, zone transfers, TCP fallback.' },
    types: ['router', 'firewall', ...SERVERS],
    needs: routedFirewall,
    params: [],
    custom: true,
  },
  {
    id: 'ntp',
    label: 'NTP',
    badge: 'NTP',
    help: 'Serves time: its own stratum, or what it takes from its upstreams.',
    support: { level: 'modeled', does: 'Serves time on UDP 123 (its stratum, or one more than its upstream’s) and asks its upstreams at the poll interval; whether it is synchronized follows from their answers.', not: 'clock filtering, selection and discipline: no offset or accuracy is computed.' },
    types: ['router', 'switch', 'firewall', 'vpn_gateway', 'server', 'vm', 'system', 'gnss_receiver'],
    needs: systemHost,
    params: [
      { key: 'stratum', label: 'Stratum', type: 'int', min: 1, max: 15, required: (v) => v.upstreams === undefined, either: 'a stratum or an upstream server', help: 'Its own stratum (1: a reference clock), when it has no upstreams.' },
      { key: 'upstreams', label: 'Upstream servers', type: 'hosts', required: (v) => v.stratum === undefined, saidAt: 'stratum', help: 'The NTP servers it asks (addresses or names).' },
      ...clockParams(),
      { key: 'allowed_networks', label: 'Allowed clients', type: 'prefixes', unsimulated: true, placeholder: '10.0.0.0/8', help: 'The networks that may ask it for the time (not stated if empty).' },
      { key: 'listen', label: 'Listen addresses', type: 'addresses', unsimulated: true, advanced: true, help: 'Its own addresses it answers on (all of them if empty).' },
      { key: 'nts', label: 'Offers NTS', type: 'bool', advanced: true, help: 'Whether clients can authenticate it by NTS (a TLS key exchange on TCP 4460).' },
    ],
    lists: [REFERENCES],
  },
  {
    id: 'aaa',
    label: 'AAA',
    badge: 'AAA',
    help: 'Authenticates its clients by RADIUS or TACACS+.',
    support: { level: 'modeled', does: 'Its clients send authentication requests at a demonstration interval and get an answer (reachability and policy apply): RADIUS over UDP 1812, TACACS+ over a TCP connection to port 49.', not: 'credentials and the shared secret are not checked; no accounting; no failover to another server; RADIUS requests are sent again after 2 s and 4 s, TACACS+ has no session or authentication exchange of its own.' },
    types: SERVERS,
    params: [
      { key: 'protocol', label: 'Protocol', type: 'enum', required: true, options: [{ id: 'radius', label: 'RADIUS' }, { id: 'tacacs', label: 'TACACS+' }], help: 'RADIUS (UDP 1812) or TACACS+ (TCP 49).' },
      { key: 'secret', label: 'Shared secret', type: 'secret', required: true, help: 'A placeholder, never the secret itself.', placeholder: '<radius-secret>' },
      { key: 'clients', label: 'Clients', type: 'devices', help: 'Devices that authenticate against it, besides those whose settings name it.' },
    ],
  },
  {
    id: 'syslog',
    label: 'Syslog collector',
    badge: 'LOG',
    help: 'Collects log messages from its senders.',
    support: { level: 'modeled', does: 'Its senders send log messages at a demonstration interval (one way; reachability and policy apply), to the collector’s own port and transport (UDP 514 if empty; TLS as its TCP connection).', not: 'message contents, severities and facilities; TLS itself (certificates, encryption).' },
    types: [...SERVERS, 'system'],
    needs: systemHost,
    params: [
      { key: 'port', label: 'Port', type: 'port', ...PORT, help: 'The port it listens on (if empty: 514, with TLS 6514).', placeholder: '514' },
      { key: 'transport', label: 'Transport', type: 'enum', options: [{ id: 'udp', label: 'UDP' }, { id: 'tcp', label: 'TCP' }, { id: 'tls', label: 'TLS' }], help: 'UDP if empty.' },
      { key: 'senders', label: 'Senders', type: 'devices', help: 'Devices that log to it, besides its relations and those whose settings name it.' },
    ],
  },
  {
    id: 'monitoring',
    label: 'Monitoring',
    badge: 'MON',
    help: 'Probes its targets by ICMP and polls them by SNMP.',
    support: { level: 'modeled', does: 'ICMP probes and SNMP polls of its targets, with their intervals and timeouts, and each target’s up or down state.', not: 'MIB contents, traps, thresholds.' },
    types: [...SERVERS, 'system'],
    needs: systemHost,
    params: [
      { key: 'targets', label: 'Targets', type: 'devices', required: true, help: 'The devices it watches.' },
      { key: 'icmp_interval', label: 'ICMP probe interval', type: 'duration', help: 'How often it pings each target (the device attribute if empty).', placeholder: '10s' },
      { key: 'snmp_interval', label: 'SNMP polling interval', type: 'duration', help: 'How often it polls each target (the device attribute if empty).', placeholder: '1min' },
    ],
  },
  {
    id: 'proxy',
    label: 'Proxy',
    badge: 'PRX',
    help: 'Ends client connections and opens its own to the upstream.',
    support: { level: 'modeled', does: 'Ends each client connection and opens its own: a forward proxy to the address its client asks for (or to its parent), a reverse proxy to a server of the published service, by turns.', not: 'caching, HTTP semantics, logins at the proxy, TLS inspection.' },
    types: ['proxy', ...SERVERS, 'firewall'],
    builtIn: ['proxy'],
    required: true,
    needs: routedFirewall,
    params: [
      { key: 'mode', label: 'Mode', type: 'enum', required: true, options: [{ id: 'forward', label: 'Forward proxy' }, { id: 'reverse', label: 'Reverse proxy' }], help: 'Forward: clients reach out through it. Reverse: it fronts a server.' },
      { key: 'listener', label: 'Listener port', type: 'port', ...PORT, required: (v) => v.mode !== 'reverse' || v.upstream !== undefined, help: 'The port its clients connect to.', placeholder: '3128' },
      { key: 'clients', label: 'Clients', type: 'devices', when: (v) => v.mode === 'forward', help: 'Devices whose web connections (TCP 80, 443) go through it.' },
      { key: 'upstream', label: 'Upstream address', type: 'address', help: 'Forward: a parent proxy, if any. Reverse: the server of the listener port.' },
      { key: 'upstream_port', label: 'Upstream port', type: 'port', ...PORT, required: (v) => v.upstream !== undefined, when: (v) => v.upstream !== undefined, help: 'The upstream’s port.', placeholder: '443' },
    ],
    lists: [
      {
        key: 'published',
        label: 'Published services',
        item: 'published service',
        when: (v) => v.mode === 'reverse',
        params: [
          { key: 'name', label: 'Name', type: 'text', required: true, help: 'What it publishes.', placeholder: 'Web shop' },
          { key: 'port', label: 'Listener port', type: 'port', ...PORT, required: true, help: 'The port clients connect to.', placeholder: '443' },
          { key: 'servers', label: 'Servers', type: 'devices', required: true, help: 'The devices that answer, by turns.' },
          { key: 'server_port', label: 'Server port', type: 'port', ...PORT, help: 'The servers’ port (the listener’s if empty).', placeholder: '8443' },
        ],
      },
      {
        key: 'allowed',
        label: 'Allowed destinations',
        item: 'allowed destination',
        when: (v) => v.mode === 'forward',
        params: [
          { key: 'destination', label: 'Destination', type: 'prefix', required: true, help: 'An address, a network, or any.', placeholder: '203.0.113.0/24' },
          { key: 'port', label: 'Port', type: 'port', ...PORT, help: 'Only this port (every one if empty).', placeholder: '443' },
        ],
      },
    ],
  },
  {
    id: 'load_balancing',
    label: 'Load balancing',
    badge: 'LB',
    help: 'Spreads a virtual service over its healthy backends.',
    support: { level: 'modeled', does: 'Spreads connections over its healthy backends by its algorithm, with health checks and persistence; each backend sees the load balancer’s own address.', not: 'its virtual address (nothing answers at it: clients connect to an address of its interfaces) and the Source NAT choice, layer 7 rules, TLS offload.' },
    types: ['load_balancer', ...SERVERS],
    builtIn: ['load_balancer'],
    params: [
      { key: 'virtual_address', label: 'Virtual address', type: 'address', unsimulated: true, help: 'Not simulated: nothing answers at it. Clients connect to its own address.' },
      { key: 'port', label: 'Service port', type: 'port', ...PORT, help: 'The service’s port (its relations’ if empty).', placeholder: '443' },
      { key: 'backends', label: 'Backends', type: 'devices', help: 'Its pool (its service relations’ servers if empty).' },
      { key: 'algorithm', label: 'Algorithm', type: 'enum', options: [{ id: 'round-robin', label: 'Round robin' }, { id: 'least-connections', label: 'Least connections' }, { id: 'source-hash', label: 'Source hash' }], help: 'The simulation attribute’s if empty.' },
      { key: 'snat', label: 'Source NAT', type: 'bool', unsimulated: true, help: 'Not simulated: either way, backends see its address, not the client’s.' },
    ],
  },
  {
    id: 'vpn',
    label: 'VPN gateway',
    badge: 'VPN',
    help: 'Ends site-to-site tunnels or remote-access clients.',
    support: { level: 'configured', does: 'Its tunnels, remote-access pool and protected networks are checked; it forwards only to and from them. The tunnels’ own sessions are the IPsec / WireGuard / OpenVPN relations’.', not: 'remote-access client logins and their key exchange.' },
    types: ['vpn_gateway', 'router', 'firewall', 'server', 'vm'],
    needs: routedFirewall,
    builtIn: ['vpn_gateway'],
    required: true,
    params: [],
    custom: true,
  },
  {
    id: 'nat',
    label: 'NAT',
    badge: 'NAT',
    help: 'Translates addresses by the device’s NAT rules.',
    support: { level: 'modeled', does: 'The device’s NAT rules (nat_rules): source NAT (PAT when s-host names a network) and destination NAT (port forwarding) of the protocols the row names (TCP, UDP, both or ANY: every protocol), at the interface whose network holds the row’s outside address, with the translations for the replies; with hairpin, port forwards from the other interfaces too.', not: 'rows outside these semantics (they are marked not simulated), ALGs, port-block allocation.' },
    types: ['router', 'switch', 'firewall', 'load_balancer', 'vpn_gateway', 'vm', 'system'],
    needs: (c) => (!c.l3Forward ? 'NAT is a Layer 3 forwarder’s: it routes nothing' : null),
    params: [
      { key: 'enabled', label: 'Enabled', type: 'bool', help: 'Yes: its NAT rules are applied; no: nothing is translated (the rules are kept); empty: not stated, not simulated.' },
      { key: 'hairpin', label: 'Hairpin NAT', type: 'bool', help: 'Yes: inside clients reach a published server at its outside address too.' },
    ],
  },
  {
    id: 'wireless',
    label: 'Wireless access',
    badge: 'WIFI',
    help: 'Its Wi-Fi networks, each bridged to its VLAN.',
    support: { level: 'modeled', does: 'Each Wi-Fi network bridged to its VLAN, client association (its time), beacons and the idle timeout.', not: 'radio propagation, interference, roaming, the security handshake.' },
    types: ['ap', 'router'],
    builtIn: ['ap'],
    required: true,
    params: [],
    custom: true,
  },
  {
    id: 'wireless_controller',
    label: 'Wireless controller',
    badge: 'WLC',
    help: 'Manages the access points that name it as their controller (CAPWAP control).',
    support: { level: 'modeled', does: 'The CAPWAP control channel to its access points (echo requests at the RFC 5415 interval).', not: 'firmware and radio management (channels, power).' },
    types: ['wireless_controller', 'server', 'vm', 'system'],
    builtIn: ['wireless_controller'],
    needs: systemHost,
    params: [],
  },
  {
    id: 'hypervisor',
    label: 'Hypervisor',
    badge: 'HV',
    help: 'Runs VMs on its virtual switches.',
    support: { level: 'modeled', does: 'Its virtual switches with port groups and teaming, uplink failover, VMs powered with their host and restarted by HA.', not: 'live migration traffic, resource scheduling.' },
    types: ['server'],
    params: [],
    custom: true,
  },
  {
    id: 'container_engine',
    label: 'Container engine',
    badge: 'CTR',
    help: 'Runs containers on its container networks.',
    support: { level: 'modeled', does: 'Its container networks (bridge with NAT, host, macvlan, ipvlan, overlay), published ports and container start and restart.', not: 'orchestration, service discovery, overlay encapsulation details.' },
    types: ['server', 'vm'],
    params: [],
    custom: true,
  },
  {
    id: 'storage',
    label: 'Storage service',
    badge: 'STOR',
    help: 'Serves storage by NFS, SMB or iSCSI.',
    support: { level: 'configured', does: 'Its protocols are checked and their ports (NFS 2049, SMB 445, iSCSI 3260) are open in the simulation, so tests and applications reach them.', not: 'NFS, SMB and iSCSI themselves.' },
    types: ['storage', 'server', 'vm'],
    params: [
      {
        key: 'protocols',
        label: 'Protocols',
        type: 'portlist',
        required: true,
        options: [{ id: 'nfs', label: 'NFS (TCP 2049)' }, { id: 'smb', label: 'SMB (TCP 445)' }, { id: 'iscsi', label: 'iSCSI (TCP 3260)' }],
        help: 'What it serves: nfs, smb, iscsi.',
        placeholder: 'nfs, iscsi',
      },
    ],
  },
  {
    id: 'gnss',
    label: 'GNSS reception',
    badge: 'GNSS',
    help: 'What it receives (satellite systems, bands), whether it gives time or position, its military signal.',
    support: { level: 'configured', does: 'The receiver’s systems, bands, mode, fixed position and military signal, as stated. The static analysis follows a clock’s reference and a consumer’s position from the port over the receiver and the cable to the antenna and its power: which one is used, and what is left when a part of the way fails.', not: 'satellites, signals, coverage and accuracy; the cryptography of a military signal; resistance to jamming and spoofing is taken as stated, never verified.' },
    types: ['gnss_receiver'],
    params: [],
    custom: true,
  },
  {
    id: 'ptp',
    label: 'PTP',
    badge: 'PTP',
    help: 'Precision Time Protocol (IEEE 1588-2008): an ordinary, boundary or transparent clock.',
    support: { level: 'modeled', does: 'PTPv2 of IEEE 1588-2008, its Default delay request-response profile over UDP/IPv4 multicast, two-step: Announce and the best master clock algorithm, Sync and Follow_Up, Delay_Req and Delay_Resp, port states, boundary clocks, end-to-end transparent clocks (residence time), the offset and path delay from the modelled timestamps.', not: 'clock accuracy is not verified: the estimates follow the modelled timestamps; no one-step, peer delay, gPTP / IEEE 802.1AS, other profiles, TSN, management messages, holdover quality; IEEE 1588-2019 (PTP version 2.1, the edition that replaced 2008) is not modeled beyond what it shares with 2008: its High Accuracy profile, special ports and mixed unicast / multicast mode are missing, and the messages carry no minor version.' },
    types: ['endpoint', 'server', 'storage', 'system', 'switch', 'router', 'firewall', ...EQUIPMENT_TYPE_IDS],
    needs: (c, d) => (d.type === 'system' && !c.host && !c.l2Forward && !c.l3Forward ? 'only a System that is a host or a forwarder keeps a PTP clock' : !c.ipStack ? 'PTP over UDP/IPv4 needs an IP stack' : null),
    params: [
      { key: 'clock', label: 'Clock function', type: 'enum', required: true, options: [{ id: 'ordinary', label: 'Ordinary clock (one port)' }, { id: 'boundary', label: 'Boundary clock (several ports)' }, { id: 'transparent', label: 'Transparent clock (end-to-end)' }], help: 'Ordinary: one port. Boundary: synchronized on one port, a source on others. Transparent: corrects.' },
      { key: 'profile', label: 'Profile', type: 'enum', required: true, options: PTP_PROFILES.map((p) => ({ id: p.id, label: p.label })), help: 'Its defaults and message exchange. Only the first is simulated, over UDP/IPv4.' },
      { key: 'domain', label: 'Domain', type: 'int', min: 0, max: 127, required: (v) => v.clock !== 'transparent', when: (v) => v.clock !== 'transparent', help: 'Its PTP domain (0–127): only clocks of one domain and connected by the network sync.', placeholder: '0' },
      { key: 'interfaces', label: 'Interfaces', type: 'interfaces', required: true, help: 'Its PTP ports: an ordinary clock’s one, a boundary clock’s several, a transparent clock’s ports.' },
      { key: 'role', label: 'Role', type: 'enum', required: (v) => v.clock === 'ordinary', when: (v) => v.clock === 'ordinary', options: [{ id: 'source_capable', label: 'May become the grandmaster' }, { id: 'receiver_only', label: 'Receiver only (slave-only)' }], help: 'Whether it may become the time source, by the best master clock algorithm.' },
      { key: 'priority1', label: 'Priority 1', type: 'int', min: 0, max: 255, advanced: true, when: (v) => v.clock !== 'transparent', help: 'Lower wins the election first (the profile’s default: 128).', placeholder: '128' },
      { key: 'clock_class', label: 'Clock class', type: 'int', min: 0, max: 255, advanced: true, when: (v) => v.clock !== 'transparent', help: 'Its traceability (6: locked to a primary reference; 248: default; 255: receiver only).', placeholder: '248' },
      { key: 'clock_accuracy', label: 'Clock accuracy', type: 'int', min: 0, max: 255, advanced: true, when: (v) => v.clock !== 'transparent', help: 'The accuracy class it announces (0x20: 25 ns … 0xFE: unknown, the default 254).', placeholder: '254' },
      { key: 'variance', label: 'Offset scaled log variance', type: 'int', min: 0, max: 65535, advanced: true, when: (v) => v.clock !== 'transparent', help: 'Its stability as announced (the default 65535: not computed).', placeholder: '65535' },
      { key: 'priority2', label: 'Priority 2', type: 'int', min: 0, max: 255, advanced: true, when: (v) => v.clock !== 'transparent', help: 'The tie-break before the clock identity (default 128).', placeholder: '128' },
      ...clockParams((v) => v.clock !== 'transparent'),
      { key: 'announce_interval', label: 'Announce interval', type: 'duration', advanced: true, when: (v) => v.clock !== 'transparent', help: '1, 2, 4, 8 or 16 s (the profile’s default: 2 s).', placeholder: '2s' },
      { key: 'sync_interval', label: 'Sync interval', type: 'duration', advanced: true, when: (v) => v.clock !== 'transparent', help: '0.5, 1 or 2 s (default 1 s).', placeholder: '1s' },
      { key: 'delay_req_interval', label: 'Delay request interval', type: 'duration', advanced: true, when: (v) => v.clock !== 'transparent', help: '1, 2, 4 … 32 s (default 1 s, logMinDelayReqInterval 0).', placeholder: '1s' },
      { key: 'announce_receipt_timeout', label: 'Announce receipt timeout', type: 'int', min: 2, max: 10, advanced: true, when: (v) => v.clock !== 'transparent', help: 'Announce intervals without an Announce before a master is lost (default 3).', placeholder: '3' },
      { key: 'transport', label: 'Transport', type: 'enum', advanced: true, options: PTP_TRANSPORTS.map((t) => ({ id: t.id, label: t.label })), help: 'What carries its messages (the profile’s if empty). Only UDP/IPv4 is simulated.' },
      { key: 'delay_mechanism', label: 'Delay mechanism', type: 'enum', advanced: true, options: PTP_DELAYS.map((t) => ({ id: t.id, label: t.label })), help: 'How it measures the path (the profile’s if empty). Only end-to-end is simulated.' },
      { key: 'clock_step', label: 'Clock step', type: 'enum', unsimulated: true, advanced: true, options: [{ id: 'one-step', label: 'One-step' }, { id: 'two-step', label: 'Two-step' }], help: 'Whether the time is in Sync itself or in a Follow_Up (the device’s own if empty).' },
      { key: 'clock_offset', label: 'Initial clock offset', type: 'text', simulationOnly: true, advanced: true, when: (v) => v.clock !== 'transparent', help: 'Its clock against true time at the start, e.g. +250us, -3ms (empty: a modelling default).', placeholder: 'from the device (±500 µs)' },
      { key: 'drift', label: 'Clock drift', type: 'text', simulationOnly: true, advanced: true, when: (v) => v.clock !== 'transparent', help: 'Its oscillator’s frequency error, e.g. 20ppm, -5ppm (empty: a modelling default).', placeholder: 'from the device (±20 ppm)' },
      { key: 'timestamping', label: 'Timestamping', type: 'enum', simulationOnly: true, advanced: true, options: [{ id: 'hardware', label: 'Hardware (8 ns, on the wire)' }, { id: 'software', label: 'Software (1 µs, before queueing)' }], help: 'Where its timestamps are taken (a modelling assumption; empty: software).' },
    ],
    lists: [REFERENCES],
  },
  {
    id: 'mqtt_broker',
    label: 'MQTT broker',
    badge: 'MQTT',
    help: 'Takes its clients’ publications and passes each to the subscribers whose filters match (MQTT 5.0).',
    support: { level: 'modeled', does: 'MQTT 5.0: CONNECT / CONNACK (a second client with the same identifier is sent DISCONNECT 0x8E and taken over), SUBSCRIBE with + and # filters, the fan-out of each PUBLISH to the matching subscribers (QoS 0, QoS 1 with PUBACK, 0x10 when nobody matches; never resent while connected), UNSUBSCRIBE, PINGREQ and the keep alive (1.5 ×, then DISCONNECT 0x8D), DISCONNECT; its sessions, subscriptions and counters.', not: 'QoS 2, persistent sessions (every session is clean), retained messages, wills, authentication, TLS and payload contents; the 5.0 properties (user properties, topic aliases, shared subscriptions, flow control).' },
    types: [...SERVERS, 'system'],
    needs: systemHost,
    params: [
      { key: 'port', label: 'Listener port', type: 'port', ...PORT, help: 'The TCP port its clients connect to (1883, the IANA port without TLS, if empty).', placeholder: '1883' },
      { key: 'retry_interval', label: 'QoS 1 retry interval', type: 'duration', advanced: true, help: 'No effect: MQTT 5.0 never resends while connected. Kept so saved models load.', placeholder: '' },
    ],
  },
  {
    id: 'applications',
    label: 'Applications',
    badge: 'APP',
    help: 'Its applications: listeners, clients, periodic messages, MQTT clients.',
    support: { level: 'modeled', does: 'Each application’s profile: listeners, TCP and UDP clients, periodic messages, MQTT clients (see each profile); one that starts with the simulation starts once, when its device is operational; one outcome per original message, retries counted apart; Stop while its last message is on its way.', not: 'payload contents and application semantics: a name such as Modbus TCP labels it only.' },
    types: [...SERVERS, 'storage', 'system', 'endpoint', ...EQUIPMENT_TYPE_IDS],
    needs: hostOnly,
    params: [],
    custom: true,
  },
  {
    id: 'inspection',
    label: 'Inspection',
    badge: 'IPS',
    help: 'Inspects what passes: blocks inline, alerts passively.',
    support: { level: 'modeled', does: 'Traffic matching its block list is dropped inline or alerted on passively, with its inspection latency and fail-open or fail-closed.', not: 'signatures and protocol decoding beyond ports.' },
    types: ['ids_ips'],
    builtIn: ['ids_ips'],
    params: [{ key: 'block', label: 'Block / alert on', type: 'portlist', help: 'Traffic it acts on (tcp/23, udp/69, icmp): inline it drops it, passive it alerts.', placeholder: 'tcp/23' }],
  },
  {
    id: 'separation',
    label: 'Domain separation',
    badge: 'SEP',
    help: 'Transfers between its two domains only what its policy permits.',
    support: { level: 'modeled', does: 'Only permitted transfers cross, by its implementation: a filtering bridge, a filtering router, or a protocol break with its transfer profiles.', not: 'content inspection of what it transfers.' },
    types: ['security_gateway'],
    builtIn: ['security_gateway'],
    required: true,
    params: [],
    custom: true,
  },
];

/** The service of a key. */
export function serviceDef(id: string): SvcDef | undefined {
  return SERVICES.find((s) => s.id === id);
}

/** Is a service built into a device (its appliance's function: always there, not removable)? */
export function isBuiltIn(s: SvcDef, d: DeviceLike): boolean {
  return !!s.builtIn && s.builtIn.indexOf(d.type) >= 0;
}

/** May a device run a service? Null when it may; else the reason, for the error and the disabled entry in the editor. */
export function serviceEligibility(s: SvcDef, d: DeviceLike): string | null {
  const c = capabilities(d);
  // a Security gateway runs nothing but its Domain separation: nothing passes its boundary by a service
  if (c.securityGateway && s.id !== 'separation') return 'a Security gateway runs no services: nothing may bypass its Domain separation';
  if (s.types.indexOf(d.type) < 0) {
    // (the equipment types, when all may, as one entry)
    const eq = EQUIPMENT_TYPE_IDS.every((t) => s.types.indexOf(t) >= 0);
    const who = s.types.filter((t) => !eq || EQUIPMENT_TYPE_IDS.indexOf(t) < 0).map((t) => deviceTypeLabel(t)).filter((x) => !!x).concat(eq ? ['equipment'] : []);
    return `${s.label} runs on ${listText(who)}${s.builtIn && s.builtIn.length ? ` (built into ${listText(s.builtIn.map((t) => deviceTypeLabel(t)))})` : ''}`;
  }
  return s.needs ? s.needs(c, d) : null;
}

/** The services a device may run, in the registry's order. */
export function eligibleServices(d: DeviceLike): SvcDef[] {
  return SERVICES.filter((s) => serviceEligibility(s, d) === null);
}

/** The built-in functions of a device. */
export function builtInServices(d: DeviceLike): SvcDef[] {
  return SERVICES.filter((s) => isBuiltIn(s, d));
}

/** The service matrix of docs/FORMAT.md: for each type, its built-in functions and the services it may run (with its default mode and purpose). */
export function serviceMatrix(): Array<{ type: string; builtIn: string[]; optional: string[] }> {
  return DEVICE_TYPE_IDS.map((type) => {
    const d: DeviceLike = { type, purpose: type === 'system' ? 'host' : undefined, layer3: true };
    return { type, builtIn: builtInServices(d).map((s) => s.id), optional: eligibleServices(d).filter((s) => !isBuiltIn(s, d)).map((s) => s.id) };
  });
}

function listText(xs: readonly string[]): string {
  if (xs.length <= 1) return xs.join('');
  return xs.slice(0, -1).join(', ') + ' or ' + xs[xs.length - 1];
}

/** What a device has of a service: configured (or, a built-in function, there in any case). */
interface HasServices {
  type: string;
  netServices?: { dhcp?: unknown; dns?: unknown };
  vpn?: unknown;
  separation?: unknown;
  wireless?: unknown;
  hypervisor?: unknown;
  containerEngine?: unknown;
  appServices?: Map<string, unknown>;
  /** its application instances (services.applications) */
  applications?: unknown[];
}

/** The services a device runs, in the registry's order (its built-in functions among them). */
export function deviceServices(d: HasServices): SvcDef[] {
  const on = (s: SvcDef): boolean => {
    switch (s.id) {
      case 'dhcp':
        return !!d.netServices && !!d.netServices.dhcp;
      case 'dns':
        return !!d.netServices && !!d.netServices.dns;
      case 'vpn':
        return !!d.vpn;
      case 'separation':
        return !!d.separation;
      case 'wireless':
        return !!d.wireless;
      case 'hypervisor':
        return !!d.hypervisor;
      case 'container_engine':
        return !!d.containerEngine;
      case 'applications':
        return !!d.applications && d.applications.length > 0;
    }
    return (!!d.appServices && d.appServices.has(s.id)) || (!!s.builtIn && s.builtIn.indexOf(d.type) >= 0 && !s.required);
  };
  return SERVICES.filter(on);
}

/** At most this many service badges are written under a device; the rest are counted ("+2"). */
export const MAX_BADGES = 3;

/** A device's service badges as its line in the diagram: "DHCP · DNS · VPN +2" ('' without services). */
export function serviceBadgesText(d: HasServices): string {
  const all = deviceServices(d);
  if (!all.length) return '';
  const n = d.applications ? d.applications.length : 0;
  // the applications are one badge, with their number ("APP×3"): never one per application
  const badge = (s: SvcDef): string => (s.id === 'applications' && n > 1 ? `APP×${n}` : s.badge);
  const shown = all.slice(0, MAX_BADGES).map(badge).join(' · ');
  return all.length > MAX_BADGES ? `${shown} +${all.length - MAX_BADGES}` : shown;
}

/** Every service of a device in words (the badges' tooltip, the details). */
export function serviceListText(d: HasServices): string {
  const n = d.applications ? d.applications.length : 0;
  return deviceServices(d).map((s) => (s.id === 'applications' ? `${n} application${n === 1 ? '' : 's'} (APP)` : `${s.label} (${s.badge})`)).join(', ');
}
