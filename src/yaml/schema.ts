/**
 * The NetAtlas YAML format: which keys each kind of mapping may contain, in
 * canonical order. This is the single definition used by
 *   - validation (unknown keys are errors),
 *   - the editing core (new keys are inserted in this order),
 *   - the inspector (keys outside the schema are shown as "other properties").
 * Any other key is an error ("unknown key", with a suggestion).
 * The prose reference is docs/FORMAT.md.
 */

export const FORMAT_VERSION = 1;

export const SCHEMA = {
  top: ['netatlas', 'title', 'description', 'doc_base', 'show_attrs', 'as_of', 'protocols', 'groups', 'devices', 'links', 'networks', 'relations', 'interconnects', 'demands', 'failure_domains', 'expectations', 'experiments', 'views', 'checks', 'roles', 'config_profiles', 'port_profiles', 'custom_settings', 'hosts', 'layout'],
  protocol: ['id', 'label', 'category', 'color', 'style', 'router_id', 'params', 'description'],
  /** a parameter a protocol of the model declares: an entry of its `params` */
  param: ['key', 'label', 'type', 'scope', 'required', 'min', 'max', 'values', 'suggest', 'description'],
  group: ['id', 'label', 'kind', 'provider', 'parent', 'description', 'doc', 'attrs'],
  device: ['id', 'label', 'hostname', 'type', 'kind', 'kind_label', 'role', 'mode', 'purpose', 'icon', 'host', 'layer3', 'unmanaged', 'group', 'tier', 'guest_os', 'vcpu', 'ram', 'image', 'router_id', 'protocols', 'services', 'port_pairs', 'management', 'opaque_transit', 'antenna', 'igmp_mld_snooping', 'simulation', 'port_sides', 'logical_side', 'description', 'doc', 'attrs', 'interfaces', 'logical_interfaces', 'dns_names', 'dns_servers', 'vrfs', 'routes', 'policy', 'communication_matrix', 'nat_rules', 'profiles', 'settings', 'users'],
  /** a device's services (its `services:`): a DHCP server, a DNS server, the Hypervisor and the Container engine; a VPN gateway's VPN gateway, a Security gateway's Domain separation */
  netServices: ['vpn', 'separation', 'wireless', 'load_balancing', 'inspection', 'dhcp', 'pppoe', 'dns', 'ntp', 'aaa', 'syslog', 'monitoring', 'proxy', 'nat', 'wireless_controller', 'hypervisor', 'container_engine', 'storage', 'gnss', 'ptp', 'mqtt_broker', 'applications'],
  wireless: ['controller', 'networks'],
  wirelessNetwork: ['id', 'ssid', 'vlan', 'untagged', 'radio', 'security', 'passphrase', 'forwarding'],
  ntp: ['stratum', 'upstreams', 'oscillator', 'holdover', 'allowed_networks', 'listen', 'nts', 'reference'],
  /** what disciplines a clock: an entry of `reference` of the PTP and the NTP service */
  clockReference: ['kind', 'via'],
  /** a GNSS receiver's reception (`services.gnss`), its fixed position, its military signal; a GNSS antenna (`antenna`) */
  gnss: ['constellations', 'bands', 'mode', 'survey_in', 'position', 'rollover', 'secure'],
  gnssPosition: ['lat', 'lon', 'height_m'],
  gnssSecure: ['mode', 'signal', 'key', 'key_expires', 'anti_jam', 'anti_spoof'],
  antenna: ['type', 'gain_db', 'lna', 'powered_by', 'bands'],
  pppoe: ['interfaces', 'pool', 'gateway', 'dns', 'session_limit', 'new_address', 'service_name'],
  aaa: ['protocol', 'secret', 'clients'],
  syslog: ['port', 'transport', 'senders'],
  monitoring: ['targets', 'icmp_interval', 'snmp_interval'],
  proxy: ['mode', 'listener', 'clients', 'upstream', 'upstream_port', 'published', 'allowed'],
  proxyPublished: ['name', 'port', 'servers', 'server_port'],
  proxyAllowed: ['destination', 'port'],
  load_balancing: ['virtual_address', 'port', 'backends', 'algorithm', 'snat'],
  nat: ['enabled', 'hairpin'],
  wireless_controller: [],
  storage: ['protocols'],
  mqtt_broker: ['port', 'retry_interval'],
  ptp: ['clock', 'profile', 'domain', 'interfaces', 'role', 'priority1', 'clock_class', 'clock_accuracy', 'variance', 'priority2', 'oscillator', 'holdover', 'announce_interval', 'sync_interval', 'delay_req_interval', 'announce_receipt_timeout', 'transport', 'delay_mechanism', 'clock_step', 'clock_offset', 'drift', 'timestamping', 'reference'],
  /** an application instance: an entry of `services.applications` (the order of model/applications.ts APP_PARAMS) */
  application: ['id', 'name', 'profile', 'port', 'peer', 'broker', 'client_id', 'publish', 'subscribe', 'qos', 'interval', 'count', 'start', 'payload_size', 'request_size', 'response_size', 'response_delay', 'timeout', 'retries', 'ip_version', 'keepalive', 'retry_interval', 'bind', 'description'],
  inspection: ['block'],
  /** two ports a device passes traffic between: an entry of `port_pairs` */
  portPair: ['a', 'b', 'direction', 'copy'],
  /** a VPN gateway's VPN gateway function (`services.vpn`) */
  vpn: ['operation', 'technology', 'second_technology', 'tunnels', 'listener', 'pool', 'protected', 'wireguard', 'ipsec'],
  /** its configuration parameters (model/vpn-params.ts): WireGuard's, IPsec's, and a peer of each */
  vpnWireguard: ['private_key', 'address', 'tunnel', 'listen_port', 'peers'],
  vpnWireguardPeer: ['name', 'public_key', 'preshared_key', 'endpoint', 'allowed_ips', 'keepalive'],
  vpnIpsec: ['peers'],
  vpnIpsecPeer: ['name', 'tunnel', 'ike_version', 'local', 'remote', 'auth', 'psk', 'certificate', 'ca', 'revocation', 'local_id', 'remote_id', 'local_subnets', 'remote_subnets', 'encryption', 'integrity', 'dh_group', 'esp_encryption', 'esp_integrity', 'pfs', 'initiate', 'dpd_interval', 'dpd_retries', 'dpd_action', 'ike_lifetime', 'ipsec_lifetime'],
  /** a Security gateway's Domain separation (`services.separation`) */
  separation: ['implementation', 'domains', 'directions', 'rules', 'profiles', 'simulation'],
  /** a security domain: an entry of `services.separation.domains` */
  sepDomain: ['name', 'interfaces'],
  /** a permitted direction of transfer: an entry of `services.separation.directions` */
  sepDirection: ['from', 'to'],
  /** a permitted transfer: an entry of `services.separation.rules` */
  sepRule: ['id', 'description', 'from', 'to', 'source', 'destination', 'protocol', 'ports', 'profile'],
  /** a protocol break's transfer profile: an entry of `services.separation.profiles` */
  transferProfile: ['id', 'type', 'listen', 'forward'],
  /** where a transfer profile listens */
  profileListen: ['interface', 'port'],
  /** where a transfer profile sends the new transfer */
  profileForward: ['address', 'port'],
  /** a server's Hypervisor service */
  hypervisor: ['platform', 'cluster', 'cpu', 'ram', 'vswitches', 'simulation'],
  /** a virtual switch: an entry of `services.hypervisor.vswitches` */
  vswitch: ['name', 'type', 'uplinks', 'teaming', 'mtu', 'port_groups', 'simulation'],
  /** a port group: an entry of a virtual switch's `port_groups` */
  portGroup: ['name', 'vlans', 'native', 'guest_tagging'],
  /** a server's (or a VM's) Container engine service */
  containerEngine: ['engine', 'networks', 'simulation'],
  /** a container network: an entry of `services.container_engine.networks` */
  containerNetwork: ['name', 'driver', 'interface', 'subnet', 'gateway', 'nat', 'parent', 'mode', 'hosts', 'range'],
  /** a port a container publishes on its host: an entry of a veth's `publish` */
  published: ['host_ip', 'host_port', 'port', 'protocol'],
  dhcpService: ['scopes'],
  /** a DHCP scope: an entry of `services.dhcp.scopes` */
  /** one VRF of a device's `vrfs` */
  vrf: ['name', 'vni', 'rd', 'import', 'export'],
  dhcpScope: ['network', 'range', 'gateway', 'dns', 'ntp', 'lease', 'exclude', 'reservations', 'domain', 'simulation'],
  dhcpReservation: ['mac', 'ip'],
  dnsService: ['listen', 'zones', 'reverse_zones', 'forwarders'],
  /** a DNS zone: an entry of `services.dns.zones` */
  dnsZone: ['name', 'records', 'simulation'],
  dnsRecord: ['name', 'type', 'value'],
  /** a physical interface (a port): an entry of a device's `interfaces` */
  interface: ['id', 'label', 'admin_state', 'stack', 'signal_role', 'vlans', 'native', 'voice_vlan', 'routed', 'ipv4', 'pppoe', 'ip', 'ipv6', 'ipv6_ra', 'vrf', 'mac', 'mtu', 'tcp_mss', 'dhcp_relay', 'protocols', 'multicast', 'side', 'logical_side', 'description', 'attrs', 'profiles', 'settings'],
  /** the device settings (model/settings-catalog.ts): a device profile, a port profile, a custom setting, a custom role, a local user; x-<vendor> keys are allowed besides */
  configProfile: ['id', 'label', 'description', 'settings', 'users'],
  portProfile: ['id', 'label', 'description', 'settings'],
  ruleHost: ['name', 'ip', 'aliases', 'description'],
  customSetting: ['id', 'label', 'description', 'scope', 'type', 'values', 'min', 'max', 'applies'],
  role: ['id', 'label', 'description', 'base', 'add', 'remove', 'vendor_hints'],
  localUser: ['name', 'role', 'auth', 'secret', 'secret_form', 'ssh_keys', 'full_name'],
  /** a System's opaque transit group: an entry of its `opaque_transit` */
  opaqueTransit: ['ports'],
  /** a PPPoE client's login: an interface's `pppoe:` (beside `ipv4: pppoe`) */
  pppoeClient: ['username', 'password', 'service_name'],
  /** a loopback, virtual or tunnel interface: an entry of a device's `logical_interfaces` */
  logical: ['id', 'type', 'label', 'admin_state', 'port_group', 'passthrough', 'vf', 'role', 'network', 'aliases', 'ipv4', 'pppoe', 'ip', 'ipv6', 'ipv6_ra', 'vrf', 'mac', 'mtu', 'tcp_mss', 'dhcp_relay', 'members', 'min_links', 'lacp', 'vlans', 'native', 'routed', 'vlan', 'source', 'destination', 'tunnel_mode', 'vtep_source', 'anycast', 'publish', 'protocols', 'multicast', 'side', 'logical_side', 'description', 'attrs', 'profiles', 'settings'],
  /** a router interface's IPv6 router advertisements (`ipv6_ra:`) */
  ipv6Ra: ['prefixes', 'dns', 'managed', 'other', 'autonomous', 'router_lifetime', 'interval', 'preferred_lifetime', 'valid_lifetime', 'dns_lifetime'],
  /** an interface's `multicast:` block, a group it joins written as a mapping, a stream it sends */
  multicast: ['join', 'streams'],
  mcJoin: ['group', 'sources'],
  mcStream: ['group', 'port', 'interval', 'size'],
  /** a DNS name of a device: an entry of a device's `dns_names` */
  dnsName: ['name', 'interfaces'],
  /** a static route of a device: an entry of a device's `routes` */
  route: ['prefix', 'via', 'interface', 'blackhole', 'distance', 'metric', 'vrf', 'name', 'description', 'attrs'],
  /** a saved view (`views:`, model/views.ts) and its parts */
  savedView: ['id', 'name', 'view', 'focus', 'devices', 'collapse', 'hide_types', 'hide_protocols', 'options', 'viewport', 'description'],
  viewFocus: ['target', 'hops', 'context', 'vlan', 'vrf', 'group'],
  /** a saved experiment (`experiments:`, model/experiments.ts), its actions and observations */
  experiment: ['id', 'name', 'duration', 'start', 'settle', 'scope', 'params', 'actions', 'observe', 'description'],
  expScope: ['group', 'vlan', 'domain', 'device'],
  expAction: ['id', 'at', 'after', 'do', 'target', 'to', 'service', 'group', 'count', 'interval', 'port', 'size', 'for'],
  expObserve: ['id', 'at', 'after', 'within', 'of', 'target', 'to', 'service', 'group', 'family', 'protocol', 'topic', 'min', 'expect'],
  /** a device's network policy (`policy:`, model/net-policy.ts), its rules and zones */
  netPolicy: ['enabled', 'default_action', 'stateful', 'zones', 'filter_groups'],
  policyZone: ['name', 'interfaces'],
  /** a rule group of a policy (`filter_groups`) and where it applies */
  filterGroup: ['name', 'kind', 'default_action', 'bind'],
  filterBind: ['at', 'dir'],
  /** a row of a device's `communication_matrix` (model/ruleset.ts: id, the contract's columns, relation) */
  cmRow: ['id', 's-host', 's-ip', 's-port', 'd-host', 'd-ip', 'd-port', 'p-type', 'p-option-type', 'p-option-code', 'dir', 'action', 'ingress', 'egress', 'description', 'priority', 'filter-group', 'bandwith', 'max-latency', 'source', 'Comment', 'relation'],
  /** a row of a device's `nat_rules` */
  natRow: ['id', 'nat-type', 's-host', 'd-host', 'nat-ip', 'translation-ip', 'p-type', 'nat-port', 'translation-port', 'network-interface', 'Comment', 'relation'],
  link: ['id', 'a', 'b', 'medium', 'speed', 'label', 'cable', 'direction', 'wireless_network', 'simulation', 'parts', 'description', 'doc', 'attrs'],
  /** the split that ends a point-to-point interconnect's `parts` (model/cable-parts.ts), and one of its legs */
  cableSplit: ['split', 'label', 'description', 'attrs', 'legs'],
  cableLeg: ['end', 'label', 'description', 'parts'],
  /** a passive part of a cable: an entry of `parts` of a link or an interconnect (model/cable-parts.ts); exactly one of the four kind keys */
  cablePart: ['connector', 'segment', 'adapter', 'converter', 'label', 'length', 'speed', 'description', 'attrs'],
  /** one end of a link written as a mapping */
  linkEnd: ['device', 'interface', 'speed', 'duplex'],
  network: ['id', 'label', 'cidr', 'vlan', 'vni', 'route_target', 'simulation', 'description', 'doc', 'attrs'],
  relation: ['id', 'protocol', 'category', 'label', 'endpoints', 'over', 'direction', 'simulation', 'description', 'doc', 'attrs'],
  /** a non-IP physical interconnect (`interconnects:`, model/interconnect.ts): data, a signal or power (`class`) */
  interconnect: ['id', 'label', 'class', 'topology', 'technology', 'protocol', 'connector', 'access', 'endpoints', 'traffic', 'parts', 'description', 'doc', 'attrs'],
  /** an interconnect's technology, or the protocol it carries */
  icTechnology: ['name', 'version'],
  /** an attachment of a port to an interconnect: an entry of its `endpoints` */
  icEndpoint: ['port', 'role', 'data', 'system_controller'],
  /** illustrative data that runs with the simulation: an entry of an interconnect's `traffic` */
  icTraffic: ['initiator', 'from', 'to', 'interval', 'count', 'size'],
  /** a relation endpoint written as a mapping (the same as "device:interface") */
  endpoint: ['device', 'interface'],
  /** a traffic demand: an entry of `demands` */
  demand: ['id', 'label', 'source', 'destination', 'bandwidth', 'service', 'class', 'description'],
  /** a shared-failure domain: an entry of `failure_domains` */
  failureDomain: ['id', 'label', 'kind', 'members', 'description'],
  /** a saved architecture expectation: an entry of `expectations` */
  expectation: ['id', 'name', 'expect', 'from', 'to', 'service', 'vrf', 'family', 'enforce', 'boundary', 'method', 'failure', 'description'],
  /** the presentation-only layout section */
  layout: ['routing', 'physical', 'logical', 'manual'],
};

export type SchemaKind = keyof typeof SCHEMA;

/**
 * Keys and values that earlier releases accepted and the format no longer has. One table, read by the
 * validation (an unknown key or device type that is listed here says what replaced it, instead of a
 * spelling suggestion) and by test/former.test.mjs, which loads a file per entry. Built from the
 * "Upgrading" notes of CHANGELOG.md; the model format stays `netatlas: 1`, with no conversion of old files.
 *
 *   scope  where the key is: 'top', 'device', 'interface' (also logical interfaces), 'linkEnd', 'relation',
 *          'relEndpoint', a device's simulation attributes ('simulation'), its `policy` ('policy'), its NAT
 *          service ('nat'), its Wireless controller ('wireless_controller'), or the device's 'type' value ('deviceType')
 *   since  the release whose CHANGELOG section describes the removal
 *   now    what to write instead (shown in parentheses after the unknown key or type)
 *   severity  'warn': the key loads with a warning that says to delete it, and its value is ignored; an error otherwise
 */
export interface Former {
  scope: 'top' | 'device' | 'interface' | 'linkEnd' | 'relation' | 'relEndpoint' | 'deviceType' | 'simulation' | 'policy' | 'nat' | 'wireless_controller';
  kind: 'key' | 'value';
  old: string;
  now: string;
  since: string;
  severity?: 'warn';
}

const PORT_VLANS = 'a port\'s VLANs are configured on the port: "vlans" on the device\'s interface';

export const FORMER: Former[] = [
  { scope: 'top', kind: 'key', old: 'scenarios', since: '0.1.3', now: 'the protocol simulation replaced the scenarios: delete this section' },
  { scope: 'top', kind: 'key', old: 'risk_groups', since: '0.1.3', now: 'risk groups are gone, shared failures are modeled under "failure_domains:": delete this section' },
  { scope: 'device', kind: 'key', old: 'asn', since: '0.1.3', now: 'the AS number belongs to BGP: enable it with protocols: {bgp: {asn: …}}' },
  { scope: 'interface', kind: 'key', old: 'dhcp', since: '0.1.4', now: 'write "ipv4: dhcp" instead: the IPv4 method replaced the earlier DHCP flag' },
  { scope: 'interface', kind: 'key', old: 'simulation', since: '0.1.13', severity: 'warn', now: 'the simulation attributes are the whole device\'s: write them in its own "simulation:"; stp_cost, stp_port_priority and stp_root_guard are the port\'s device settings l2.stp_cost, l2.stp_port_priority and l2.root_guard; flapping and stp have no replacement' },
  { scope: 'linkEnd', kind: 'key', old: 'mode', since: '0.1.3', now: PORT_VLANS + ' (one VLAN: access; several: trunk)' },
  { scope: 'linkEnd', kind: 'key', old: 'untagged', since: '0.1.3', now: 'a port\'s VLANs are configured on the port: "vlans" (an access port\'s VLAN) and "native" (a trunk\'s untagged VLAN) on the device\'s interface' },
  { scope: 'linkEnd', kind: 'key', old: 'tagged', since: '0.1.3', now: PORT_VLANS },
  { scope: 'linkEnd', kind: 'key', old: 'networks', since: '0.1.3', now: PORT_VLANS + '; a cable\'s networks follow from its two ports' },
  { scope: 'linkEnd', kind: 'key', old: 'vlans', since: '0.1.2', now: PORT_VLANS },
  { scope: 'relation', kind: 'key', old: 'directed', since: '0.1.2', now: 'write "direction: unidirectional" (or bidirectional, the default) instead of directed: true / false' },
  { scope: 'relation', kind: 'key', old: 'network', since: '0.1.2', now: 'a network the relation runs over goes into "over:"' },
  { scope: 'relEndpoint', kind: 'key', old: 'role', since: '0.1.2', now: 'a relation\'s endpoint is a device or "device:interface"; put other data in the relation\'s "attrs:"' },
  { scope: 'relEndpoint', kind: 'key', old: 'address', since: '0.1.2', now: 'a relation\'s endpoint is a device or "device:interface"; put other data in the relation\'s "attrs:"' },
  { scope: 'relEndpoint', kind: 'key', old: 'attrs', since: '0.1.2', now: 'a relation\'s endpoint is a device or "device:interface"; put other data in the relation\'s "attrs:"' },
  { scope: 'deviceType', kind: 'value', old: 'separation_gateway', since: '0.1.3', now: 'renamed "security_gateway" in 0.1.3' },
  { scope: 'simulation', kind: 'key', old: 'default_action', since: '0.1.13', now: 'renamed "deny_action" (drop or reject: how a firewall answers what its policy denies); default_action is now the policy\'s allow or deny' },
  { scope: 'policy', kind: 'key', old: 'default', since: '0.1.13', now: 'write default_action: allow or deny (permit is allow)' },
  { scope: 'policy', kind: 'key', old: 'rules', since: '0.1.13', now: 'the rules are rows of the device\'s communication_matrix (each with its id, s-ip, d-ip, ports, p-type, dir, action, ingress, egress, filter-group …): see FORMAT.md, Rulesets' },
  { scope: 'nat', kind: 'key', old: 'rules', since: '0.1.13', now: 'the NAT rules are rows of the device\'s nat_rules (nat-type SNAT or DNAT, nat-ip, translation-ip, p-type, ports, network-interface): see FORMAT.md, Rulesets' },
  { scope: 'simulation', kind: 'key', old: 'allow', since: '0.1.13', now: 'a firewall\'s allow list is gone: write a policy (enabled, default_action) with a communication_matrix row per permitted service' },
  { scope: 'nat', kind: 'key', old: 'inside', since: '0.1.13', severity: 'warn', now: 'NetAtlas works the inside and outside interfaces out from the NAT rows' },
  { scope: 'nat', kind: 'key', old: 'outside', since: '0.1.13', severity: 'warn', now: 'NetAtlas works the inside and outside interfaces out from the NAT rows' },
  { scope: 'wireless_controller', kind: 'key', old: 'aps', since: '0.1.13', severity: 'warn', now: 'the access points name their controller' },
];

/** The entry of a removed key or value (see FORMER), or undefined. */
export function formerOf(scope: string, kind: Former['kind'], old: string): Former | undefined {
  return FORMER.find((x) => x.scope === scope && x.kind === kind && x.old === old);
}

/** What replaced a removed key or value (see FORMER), or undefined. */
export function formerNow(scope: string, kind: Former['kind'], old: string): string | undefined {
  const f = formerOf(scope, kind, old);
  return f ? f.now : undefined;
}
