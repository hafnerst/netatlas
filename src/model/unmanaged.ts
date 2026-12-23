/**
 * What an unmanaged switch (`unmanaged: true`) cannot have, in one place: validation refuses these keys
 * (validation/validate.ts) and "make it unmanaged" removes them (editor/switch-doc.ts), so what the editor leaves
 * is always valid. The switch itself is described in model/capabilities.ts. Pure, DOM-free.
 */

/** Keys of the device, in the order the confirmation lists them. (`simulation` and the ports are looked into.) */
export const UNMANAGED_DEVICE_KEYS = ['layer3', 'logical_interfaces', 'router_id', 'protocols', 'routes', 'services', 'policy', 'communication_matrix', 'nat_rules', 'igmp_mld_snooping', 'dns_names', 'dns_servers', 'management', 'profiles', 'settings', 'users'] as const;

/** Keys of its ports: it is not VLAN-aware and configures nothing on them (speed, MTU, MAC, description stay facts of the port). */
export const UNMANAGED_PORT_KEYS = ['vlans', 'native', 'routed', 'ipv4', 'ip', 'ipv6', 'ipv6_ra', 'vrf', 'dhcp_relay', 'protocols', 'multicast', 'admin_state', 'profiles', 'settings'] as const;

/** A vendor passthrough block (`x-cisco-ios:`): configuration, so not an unmanaged switch's. */
export const isVendorKey = (key: string): boolean => key.indexOf('x-') === 0;
