/**
 * What a device's Edit form shows, decided in one place (EDIT-UX2): the categories in their order with their titles, the
 * services and routing protocols it can turn on, where its DNS names and resolvers stand, and the values its file has that
 * the device can't use. Built on the capability resolver (model/capabilities.ts) and the service registry; the
 * Inspector only draws it. Pure: it reads facts about the device as written (`FormFacts`, made by the editor), so it also
 * works while the model has errors.
 *
 * The rule: a part is shown when the device can use it (`yes`), or, folded down to what is written, while its file still
 * has something in it (`written-only`). What validation refuses on the device is not a part at all but a leftover:
 * listed under "Not used by this device", each with its Remove.
 */
import { Capabilities, DeviceLike, capabilities, deviceRoutingRole, layer3Option, natRulesApply, unmanagedOption } from './capabilities';
import type { RoutingRole } from './capabilities';
import { hasPurpose, isGnssAntennaKind, isGnssReceiverType, modesOf, purposeDef, typeDef } from './device-types';
import { SvcDef, builtInServices, eligibleServices, serviceDef, serviceEligibility } from './service-registry';
import { SNOOPING_KEY, hasSnooping } from './snooping';
import { isVendorKey } from './unmanaged';

/** How a part is shown: offered; only what the file has of it; not at all. */
export type Shown = 'yes' | 'written-only' | 'no';

/** What is written on a device, as far as the form's parts depend on it (`ModelDoc.formFacts`). */
export interface FormFacts {
  like: DeviceLike;
  /** the device's keys that hold something (an empty list or block of a feature counts: it is written) */
  keys: ReadonlySet<string>;
  /** the ids under `services:` and under `protocols:` */
  services: readonly string[];
  protocols: readonly string[];
  /** its physical ports with a network stack, its opaque ports, its logical interfaces (a guest's NICs among them) */
  networkPorts: number;
  opaquePorts: number;
  logical: number;
  /** an interface has an address (written, or by DHCP) */
  addressed: boolean;
  /** a port that may hold none (model/settings-catalog.ts `portHoldsSettings`) has `settings` or `profiles` */
  portSettings: boolean;
  /** settings (the device's own or a port's) that don't apply to the class of the device (`like`) */
  unfitSettings: boolean;
  /** an access point's `services.wireless.controller`, and a network of it with `forwarding` */
  wirelessController: boolean;
  wirelessForwarding: boolean;
}

/** The categories of the form, in the order they stand. */
export type PartKey =
  | 'identity'
  | 'guest'
  | 'wireless'
  | 'load_balancing'
  | 'proxy'
  | 'wireless_controller'
  | 'inspection'
  | 'vpn'
  | 'separation'
  | 'gnss'
  | 'antenna'
  | 'ifaces'
  | 'opaque-transit'
  | 'routing'
  | 'netservices'
  | 'policy'
  | 'nat'
  | 'config'
  | 'other'
  | 'unused';

export interface FormPart {
  key: PartKey;
  title: string;
  shown: Shown;
  /** the device's main function: right after Identity */
  main?: true;
  /** built into the device: a "Built in" chip instead of a switch */
  builtIn?: true;
}

/** A value of the file that the device can't use: validation refuses it (or it has no effect), and only Remove is offered. */
export interface Leftover {
  /** stable: `key`, `services.<id>`, `protocols.<id>`, `ports.settings`, `settings.unfit`, `wireless.controller`, `wireless.forwarding` */
  id: string;
  label: string;
}

export interface DeviceForm {
  parts: FormPart[];
  /** router: it routes (static routes, and routing protocols if `protocols`); host: static routes for itself only; null: no routing table */
  routes: RoutingRole | null;
  /** may it run routing protocols? Else none is offered, not even as an Off line */
  protocols: boolean;
  /** the optional services: those on, and those it can run and doesn't (each an Off line); never one with a category of its own (`ownCategory`) nor a built-in one */
  services: { on: SvcDef[]; off: SvcDef[] };
  /** its DNS names and the resolvers it asks, and the category that holds them */
  dns: { names: Shown; resolvers: Shown; at: 'netservices' | 'routing' | 'ifaces' };
  /** the parts inside the interfaces' category */
  ports: { logical: Shown; portPairs: Shown; management: Shown; assignVlans: boolean; /** Edit several ports… is offered */ several: boolean };
  /** has it a network port at all (one that is not opaque; a guest's NIC and any logical interface count)? */
  networkPort: boolean;
  leftovers: Leftover[];
}

/** Has the device something an IP stack can use: a port that is not opaque, a virtual NIC, a loopback …? */
export function hasNetworkPort(f: Pick<FormFacts, 'networkPorts' | 'logical'>): boolean {
  return f.networkPorts > 0 || f.logical > 0;
}

/** May the device hold an ACL / firewall policy and a communication matrix (validation refuses them elsewhere)? */
export function policyApplies(d: DeviceLike): boolean {
  const c = capabilities(d);
  return !c.securityGateway && (deviceRoutingRole(d) === 'router' || c.firewallPolicy || c.switchFeatures);
}

/** The title of the interfaces' category: by what they are on this device. */
export function interfacesTitle(d: DeviceLike): string {
  const c = capabilities(d);
  const behaviour = (typeDef(d.type) || { behaviour: '' }).behaviour;
  if (c.canBeGuest === 'vm') return 'Virtual NICs';
  if (c.canBeGuest === 'container') return 'Network attachments';
  if (c.externalTransit) return 'Attachments';
  if (d.unmanaged && unmanagedOption(d.type)) return 'Ports';
  if (c.inspection || c.needsPortPairs || behaviour === 'equipment') return 'Ports';
  // (VLANs matter where it switches or routes between networks of its own; not on an appliance that forwards one service)
  const vlans = c.switchFeatures || (c.settingsClass !== null && c.settingsClass !== 'appliance_l3' && c.settingsClass !== 'appliance' && c.l3Forward) || (behaviour === 'system' && (c.l2Forward || c.l3Forward));
  return vlans ? 'Interfaces & VLANs' : 'Interfaces';
}

/** The policy's title: a firewall's main function, a Layer 2 switch's and a VPN gateway's ACL. */
export function policyTitle(d: DeviceLike): string {
  const c = capabilities(d);
  if (c.firewallPolicy) return 'Firewall policy';
  return c.vpnOnlyTransit || (c.switchFeatures && !c.l3Forward) ? 'ACL' : 'ACL / firewall policy';
}

/** The main function's category and title, by its service id. */
const MAIN_TITLE: { readonly [id: string]: string } = { wireless: 'Wi-Fi networks', load_balancing: 'Load balancing', proxy: 'Proxy', wireless_controller: 'Access points', inspection: 'Inspection', vpn: 'VPN', separation: 'Domain separation' };

/** Has an optional service a category of its own on this device, instead of a card under Services: its NAT rules, a receiver's reception? */
export function ownCategory(service: string, d: DeviceLike): boolean {
  return (service === 'nat' && natRulesApply(d)) || (service === 'gnss' && isGnssReceiverType(d.type));
}

/** What Port placement holds: it stands at the top of the interfaces' category. */
const PLACEMENT_KEYS = ['port_sides', 'logical_side', 'tier'];

/** The form of a device (see the module comment). */
export function deviceForm(f: FormFacts): DeviceForm {
  const d = f.like;
  const c = capabilities(d);
  const written = (k: string): boolean => f.keys.has(k);
  const orWritten = (yes: boolean, has: boolean): Shown => (yes ? 'yes' : has ? 'written-only' : 'no');
  const unmanaged = !!d.unmanaged && unmanagedOption(d.type);
  // a System without its purpose does nothing yet: only what its file has is shown besides Identity
  const undecided = hasPurpose(d.type) && !purposeDef(d.purpose);
  const networkPort = hasNetworkPort(f);
  // an end system needs a network port before anything of IP means something on it (a sensor with one opaque port)
  const ip = c.ipStack && (networkPort || !(c.host || c.opaqueTransit));
  const routes = deviceRoutingRole(d);

  // ---- services
  const builtIn = builtInServices(d).map((s) => s.id);
  const listable = unmanaged ? [] : eligibleServices(d).filter((s) => s.id !== 'nat' && !ownCategory(s.id, d) && builtIn.indexOf(s.id) < 0);
  const on = listable.filter((s) => f.services.indexOf(s.id) >= 0);
  const off = ip ? listable.filter((s) => f.services.indexOf(s.id) < 0) : [];
  const services = orWritten(off.length > 0 || (ip && on.length > 0), on.length > 0);

  // ---- routing: Routing where it routes, Management (its default gateway) where it doesn't
  const routing = orWritten(routes !== null && ip, routes !== null && written('routes'));

  // ---- DNS: its own names while something has an address, the resolvers a device that is a client asks
  const names = unmanaged ? 'no' : orWritten(f.addressed, written('dns_names'));
  const client = !c.l3Forward && !c.switchFeatures && !c.externalTransit && (c.ipStack ? ip : c.managementInterfaces && f.addressed);
  const resolvers = unmanaged ? 'no' : orWritten(client, written('dns_servers'));
  const at = services !== 'no' ? 'netservices' : routing !== 'no' ? 'routing' : 'ifaces';

  // ---- the interfaces' own parts
  const ports = {
    logical: orWritten(!unmanaged && !undecided && !c.externalTransit && !c.inspection && !c.needsPortPairs && (networkPort || !(c.host || c.opaqueTransit) || c.canBeGuest !== null), f.logical > 0),
    portPairs: (c.needsPortPairs ? 'yes' : 'no') as Shown,
    management: (c.managementInterfaces ? 'yes' : 'no') as Shown,
    // (an IDS/IPS switches no VLAN: its port cards show a VLAN only while one is written)
    assignVlans: !unmanaged && !c.externalTransit && !c.inspection && f.networkPorts > 0,
    several: !unmanaged && (f.networkPorts > 1 || (f.networkPorts > 0 && !c.externalTransit && !c.inspection)),
  };

  // ---- the categories
  const parts: FormPart[] = [];
  const add = (key: PartKey, title: string, shown: Shown, more: Partial<FormPart> = {}): void => {
    if (shown !== 'no') parts.push({ key, title, shown, ...more });
  };
  const policy: Shown = policyApplies(d) ? 'yes' : 'no';
  add('identity', 'Identity', 'yes');
  if (c.canBeGuest) add('guest', c.canBeGuest === 'vm' ? 'Virtual machine' : 'Container', 'yes');
  for (const id of builtIn) if (MAIN_TITLE[id]) add(id as PartKey, MAIN_TITLE[id], 'yes', { main: true, builtIn: true });
  if (ownCategory('gnss', d)) add('gnss', 'GNSS reception', 'yes', { main: true });
  if (isGnssAntennaKind(d.type, d.kind)) add('antenna', 'Antenna', 'yes', { main: true });
  if (c.firewallPolicy) add('policy', policyTitle(d), policy, { main: true });
  add('ifaces', interfacesTitle(d), orWritten(!undecided, f.networkPorts + f.opaquePorts + f.logical > 0 || PLACEMENT_KEYS.some(written)));
  // (two opaque ports make a group; an external network is one hop already)
  if (c.opaqueTransit) add('opaque-transit', c.externalTransit ? 'Opaque transit' : 'Transit', orWritten(f.opaquePorts > 1 && !c.externalTransit && !undecided, written('opaque_transit')));
  add('routing', routes === 'router' ? 'Routing' : 'Management', routing);
  add('netservices', 'Services', services);
  if (!c.firewallPolicy) add('policy', policyTitle(d), policy);
  add('nat', 'NAT rules', natRulesApply(d) ? 'yes' : 'no');
  add('config', 'Configuration', c.settingsClass ? 'yes' : 'no');
  add('other', 'Simulation & attributes', orWritten(!undecided, ['simulation', 'attrs'].some(written)));
  const leftovers = leftoversOf(f, c);
  add('unused', 'Not used by this device', leftovers.length ? 'yes' : 'no');
  return { parts, routes, protocols: c.routingProtocols, services: { on, off }, dns: { names, resolvers, at }, ports, networkPort, leftovers };
}

/** The categories of a device's form (deviceForm's parts). */
export function formParts(f: FormFacts): FormPart[] {
  return deviceForm(f).parts;
}

/** The part of a key, when it is shown at all. */
export function formPart(form: DeviceForm, key: PartKey): FormPart | undefined {
  return form.parts.find((p) => p.key === key);
}

/** The keys validation refuses on some devices, what each is called, and whether this device may have it. */
const DEVICE_KEYS: ReadonlyArray<{ key: string; label: string; fits: (c: Capabilities, d: DeviceLike) => boolean }> = [
  { key: 'mode', label: 'Mode', fits: (_c, d) => modesOf(d.type).length > 0 },
  { key: 'purpose', label: 'Purpose (a System’s)', fits: (_c, d) => hasPurpose(d.type) },
  { key: 'icon', label: 'Icon (a System’s)', fits: (_c, d) => hasPurpose(d.type) },
  { key: 'layer3', label: 'Supports Layer 3', fits: (_c, d) => layer3Option(d.type) },
  { key: 'unmanaged', label: 'Unmanaged (a switch’s)', fits: (_c, d) => unmanagedOption(d.type) },
  { key: 'host', label: 'Host (a guest’s)', fits: (c) => c.canBeGuest !== null },
  { key: 'guest_os', label: 'Guest OS (a VM’s)', fits: (c) => c.canBeGuest === 'vm' },
  { key: 'vcpu', label: 'vCPUs (a VM’s)', fits: (c) => c.canBeGuest === 'vm' },
  { key: 'ram', label: 'Memory (a VM’s)', fits: (c) => c.canBeGuest === 'vm' },
  { key: 'image', label: 'Image (a container’s)', fits: (c) => c.canBeGuest === 'container' },
  { key: 'router_id', label: 'Router ID', fits: (c) => c.routingProtocols },
  { key: 'routes', label: 'Static routes', fits: (c) => c.routingTable },
  { key: 'policy', label: 'ACL / firewall policy', fits: (_c, d) => policyApplies(d) },
  { key: 'communication_matrix', label: 'Communication matrix', fits: (_c, d) => policyApplies(d) },
  { key: 'nat_rules', label: 'NAT rules', fits: (_c, d) => natRulesApply(d) },
  { key: 'port_pairs', label: 'Port pairs', fits: (c) => c.needsPortPairs },
  { key: 'management', label: 'Management interfaces', fits: (c) => c.managementInterfaces },
  { key: 'opaque_transit', label: 'Opaque transit', fits: (c) => c.opaqueTransit },
  { key: 'antenna', label: 'Antenna (a GNSS antenna’s)', fits: (_c, d) => isGnssAntennaKind(d.type, d.kind) },
  { key: SNOOPING_KEY, label: 'IGMP / MLD snooping', fits: (_c, d) => hasSnooping(d) },
  { key: 'dns_names', label: 'DNS names', fits: (c) => !c.vlanUnaware },
  { key: 'dns_servers', label: 'DNS servers', fits: (c) => !c.vlanUnaware },
  { key: 'profiles', label: 'Configuration profiles', fits: (c) => c.settingsClass !== null },
  { key: 'settings', label: 'Configuration settings', fits: (c) => c.settingsClass !== null },
  { key: 'users', label: 'Local users', fits: (c) => c.settingsClass !== null },
];

/** What the file has that the device can't use, in the format's order of the parts: see `Leftover`. */
function leftoversOf(f: FormFacts, c: Capabilities): Leftover[] {
  const d = f.like;
  const out: Leftover[] = [];
  for (const x of DEVICE_KEYS) if (f.keys.has(x.key) && !x.fits(c, d)) out.push({ id: x.key, label: x.label });
  if (!c.settingsClass) for (const k of Array.from(f.keys).filter(isVendorKey).sort()) out.push({ id: k, label: `Vendor block ${k}` });
  if (f.portSettings) out.push({ id: 'ports.settings', label: 'Port settings and profiles' });
  if (c.settingsClass && f.unfitSettings) out.push({ id: 'settings.unfit', label: 'Settings that do not apply' });
  if (!c.routingProtocols) for (const id of f.protocols) out.push({ id: `protocols.${id}`, label: `Protocol ${id}` });
  for (const id of f.services) {
    const def = serviceDef(id);
    if (def && (c.vlanUnaware || serviceEligibility(def, d) !== null)) out.push({ id: `services.${id}`, label: `Service ${def.label}` });
  }
  // a controller-managed access point's own choices, on one that isn't (a router's Wireless access never is)
  if (d.mode !== 'controller' && serviceEligibility(serviceDef('wireless') as SvcDef, d) === null) {
    if (f.wirelessController) out.push({ id: 'wireless.controller', label: 'Wi-Fi controller (a controller-managed access point’s)' });
    if (f.wirelessForwarding) out.push({ id: 'wireless.forwarding', label: 'Wi-Fi forwarding (a controller-managed access point’s)' });
  }
  return out;
}
