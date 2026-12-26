/**
 * The starter profiles (decision 12 of the device-settings plan): ready-made device and port profiles that a person
 * copies into the model ("Add profile from a template"). Only data: the ids and values come from the settings catalog
 * (`settings-catalog.ts`), nested by category as in the YAML (`settings: {management: {telnet: false}}`), and a test
 * checks each one against the catalog's grammar, scope and device classes.
 *
 * They state nothing that depends on a site: no addresses, no VLAN numbers, no names, no secrets (a secret is only a
 * reference, decision 7). A setting that does not apply to a device's class is skipped when the profile is resolved,
 * so Hardening serves routers and switches alike. The values are common hardening guidance (CIS, NSA, BSI NET.3.1 and
 * NET.3.2), a starting point to review, not a claim of compliance. Pure, DOM-free.
 */

export type StarterValue = boolean | number | string | readonly string[];

export interface StarterProfile {
  /** the id it gets in the model (a copy gets a free one) */
  id: string;
  label: string;
  /** which list it joins: config_profiles (device) or port_profiles (interface settings only) */
  kind: 'config' | 'port';
  /** one line for the template list: what it is for */
  purpose: string;
  /** the settings, nested by category */
  settings: { readonly [category: string]: { readonly [name: string]: StarterValue } };
}

export const STARTER_PROFILES: readonly StarterProfile[] = [
  {
    id: 'hardening',
    label: 'Hardening',
    kind: 'config',
    purpose: 'Encrypted management only, idle timeouts, logging, SNMPv3, strong crypto, no risky IP features',
    settings: {
      management: { ssh: true, ssh_version: '2', telnet: false, http: false, https: true, console_timeout: 10, vty_timeout: 10, session_limit: 4, ssh_auth_retries: 3, aux_port: false, tcp_keepalives: true },
      users: { password_min_length: 12, password_complexity: true, password_min_upper: 1, password_min_lower: 1, password_min_digits: 1, password_min_special: 1, password_hash: 'strongest', lockout_attempts: 5, lockout_time: 900 },
      logging: { config_changes: true, login_events: true, syslog_severity: 'informational', timestamps: 'datetime-ms' },
      snmp: { version: 'v3' },
      crypto: { ssh_host_key_type: 'ed25519', ssh_ciphers: ['aes256-gcm', 'chacha20-poly1305'], ssh_kex: ['curve25519-sha256'], ssh_macs: ['hmac-sha2-256-etm'], tls_min_version: '1.2' },
      security: { directed_broadcast: false, proxy_arp: false, icmp_redirects: false, source_routing: false, ip_options: 'drop', icmp_mask_reply: false, ipv6_rh0_drop: true, gratuitous_arp_accept: false },
      discovery: { cdp: false },
      l2: { trunk_negotiation: false },
    },
  },
  {
    id: 'campus-access-switch',
    label: 'Campus access switch',
    kind: 'config',
    purpose: 'A Layer 2 access switch: RSTP, never the root, unused ports parked and shut, LLDP',
    settings: {
      l2: { stp_mode: 'rstp', stp_priority: 61440, unused_ports_vlan: 999, unused_ports_shutdown: true, udld: 'normal' },
      discovery: { lldp: true },
    },
  },
  {
    id: 'core-router',
    label: 'Core router',
    kind: 'config',
    purpose: 'A routing core: IPv4 and IPv6 routing, equal-cost paths, loose reverse-path check',
    settings: {
      l3: { ip_routing: true, ipv6_unicast_routing: true, ecmp_max_paths: 4 },
      security: { urpf: 'loose', icmp_unreachables: true },
    },
  },
  {
    id: 'user-port',
    label: 'User port',
    kind: 'port',
    purpose: 'An edge port for people: PortFast with BPDU guard, 802.1X or MAC bypass, port security, storm control',
    settings: {
      l2: {
        portfast: true,
        bpdu_guard: true,
        port_auth: 'dot1x-mab',
        port_security: true,
        port_security_max_macs: 2,
        port_security_violation: 'restrict',
        storm_control: 5,
        ip_source_guard: true,
        trunk_negotiation: false,
        dhcp_snooping_trusted: false,
        arp_inspection_trusted: false,
      },
    },
  },
  {
    id: 'uplink',
    label: 'Uplink',
    kind: 'port',
    purpose: 'A trunk between switches: no PortFast, loop guard, UDLD, DHCP and ARP answers trusted',
    settings: {
      l2: { portfast: false, bpdu_guard: false, loop_guard: true, udld: 'aggressive', trunk_negotiation: false, dhcp_snooping_trusted: true, arp_inspection_trusted: true },
    },
  },
  {
    id: 'ap-port',
    label: 'AP port',
    kind: 'port',
    purpose: 'A port for a wireless access point: edge port with BPDU guard, storm control, LLDP, no trunk negotiation',
    settings: {
      l2: { portfast: true, bpdu_guard: true, storm_control: 5, trunk_negotiation: false, dhcp_snooping_trusted: false },
      discovery: { lldp: true },
    },
  },
  {
    id: 'server-port',
    label: 'Server port',
    kind: 'port',
    purpose: 'A port for a server: edge port with BPDU guard, a few MAC addresses, storm control',
    settings: {
      l2: { portfast: true, bpdu_guard: true, port_security: true, port_security_max_macs: 4, port_security_violation: 'restrict', storm_control: 2, trunk_negotiation: false, dhcp_snooping_trusted: false },
    },
  },
];
