/**
 * Consistency checks of the device settings (model/settings-catalog.ts) from the hardening guides it-security compared
 * (HO-DS-HARDENING.md): only for devices that are configured with settings (they list profiles or write settings), so a
 * model that doesn't use them stays quiet.
 *
 *   vlan1-in-use            a switch port on VLAN 1 (an access port, a trunk's native VLAN) or the management interface
 *                           in VLAN 1, the default VLAN every port starts in (DISA L2S-000220/240/260/270);
 *   management-in-band      a device that uses VRFs, with users or remote management and no management VRF:
 *                           management shares the data plane (a hint, BSI NET.3.1.A13 / NET.3.2.A18; a device without
 *                           VRFs is not asked to add one);
 *   firewall-routing        a firewall that runs a routing protocol (a hint, BSI NET.3.2.A8);
 *   management-acl-outside  an input / control-plane row that admits logins (SSH, Telnet, HTTP(S), NETCONF) from a
 *                           source outside management.allowed_networks, or SNMP outside snmp.allowed_networks;
 *   management-admitted-nowhere  a login service or SNMP that is stated on, where an input / control-plane group that
 *                           applies everywhere (no bind, or one at ANY) and denies by default has no row that admits
 *                           its port: nobody can reach it (a group bound to some interfaces shuts it there on purpose);
 *   stp-on-aggregate-member  a spanning-tree port setting (PortFast, BPDU, root or loop guard, path cost, port priority)
 *                           written on a member of an aggregate or by its port profile: the aggregate is the bridge port,
 *                           so the member's value has no effect (a device-wide port default is not reported);
 *   secure-off-not-stated   a feature whose hardened state is off (Telnet, HTTP, CDP …) that nobody states: the
 *                           device's own default decides, and it is often on (one finding per device);
 *   feature-incomplete      a feature that is on without what it needs (NTP without servers, SNMPv3 without users,
 *                           ARP inspection without DHCP snooping, 802.1X without a RADIUS server …);
 *   server-setting-mismatch an AAA, syslog or NTP server its settings name that is a device of the model without that
 *                           service, or an AAA server that speaks the other protocol;
 *   relation-not-in-settings  a drawn syslog, NTP, AAA, SNMP trap, DNS, DHCP relay or CAPWAP relation to a server its
 *                           client's settings don't name, though they name others (every model);
 *   setting-no-effect       a detail the device itself writes for a feature that is written off;
 *   fips-algorithms         FIPS mode with an SSH algorithm that is not FIPS-approved;
 *   unmanaged-vlan-mix, unmanaged-behind-port-auth, unmanaged-behind-port-security
 *                           what an unmanaged switch undoes of the ports around it (every model);
 *   vpn-weak-crypto         a VPN's IKEv1, 3DES, SHA-1 or DH or PFS group 2 / 5 (services.vpn.ipsec).
 */
import { capabilities } from '../model/capabilities';
import { portL2, vlanRangesText } from '../model/derive';
import { compareNames } from '../model/order';
import { parsePrefix } from '../model/ip';
import { Lookup, SettingDef, SettingsDevice, SettingsModel, applicable, catalogSetting, effectiveSettings, effectiveUsers, gateOf, lookupFor, portHoldsSettings, ruledOut, settingsClass, toggleState } from '../model/settings-catalog';
import { portsHold } from '../model/ruleset';
import { vpnParamSets, vpnPeerName, vpnWeak } from '../model/vpn-params';
import { Device, Model, deviceInterfaces } from '../model/types';
import { CheckDef } from './checks';
import { ClientService, SERVER_SETTING, aaaProtocol, collectorAt, namedServers, offersNts, runsService, syslogRowFix, syslogText, targetFits } from './service-clients';
import { virtualGateways } from './identity';
import { authRefusal, routingProtocol } from './routing';
import { relationDevices } from '../model/types';
import { relationProfile } from './relation-profile';
import { contradictedRelation } from './implied';
import { prefixCovers } from './ipmath';

/** Is a device configured with settings: it lists profiles or writes settings (on itself or a port)? */
export function configured(d: Device): boolean {
  return !!settingsClass(d) && (!!d.profiles || !!d.settings || !!d.users || deviceInterfaces(d).some((i) => !!i.profiles || !!i.settings));
}

const sd = (d: Device): SettingsDevice => ({ ...(d as unknown as SettingsDevice), interfaces: deviceInterfaces(d) as unknown as SettingsDevice['interfaces'] });
/** The services the allowed networks limit: logins by management.allowed_networks, SNMP by snmp.allowed_networks. */
const LOGIN_PORTS = [22, 23, 80, 443, 830];
const SNMP_PORT = 161;

/** The spanning-tree settings of a port: on a member of an aggregate the aggregate holds them (the simulation reads its bridge port). */
const STP_PORT_SETTINGS = ['l2.portfast', 'l2.bpdu_guard', 'l2.root_guard', 'l2.loop_guard', 'l2.stp_cost', 'l2.stp_port_priority'];

/** The login services and SNMP a device states on, with the port each answers on (an SSH port it states moves SSH). */
function servicesOn(eff: Map<string, { value: unknown }>): Array<{ label: string; ptype: 'TCP' | 'UDP'; port: number }> {
  const on = (id: string) => { const v = eff.get(id); return !!v && v.value === true; };
  const sshPort = eff.get('management.ssh_port');
  const out: Array<{ label: string; ptype: 'TCP' | 'UDP'; port: number }> = [];
  if (on('management.ssh')) out.push({ label: 'SSH', ptype: 'TCP', port: sshPort && typeof sshPort.value === 'number' ? sshPort.value : 22 });
  if (on('management.telnet')) out.push({ label: 'Telnet', ptype: 'TCP', port: 23 });
  if (on('management.http')) out.push({ label: 'HTTP', ptype: 'TCP', port: 80 });
  if (on('management.https')) out.push({ label: 'HTTPS', ptype: 'TCP', port: 443 });
  if (on('snmp.enabled')) out.push({ label: 'SNMP', ptype: 'UDP', port: SNMP_PORT });
  return out;
}

const sm = (m: Model): SettingsModel => m as unknown as SettingsModel;

/** What a feature that is on needs, and what is missing without it ('' when nothing is). */
const NEEDS: ReadonlyArray<{ id: string; missing(look: Lookup): string }> = [
  { id: 'logging.ntp', missing: (l) => (l('logging.ntp_servers') === undefined ? 'no NTP server (logging.ntp_servers)' : '') },
  { id: 'logging.syslog', missing: (l) => (l('logging.syslog_servers') === undefined ? 'no syslog server (logging.syslog_servers)' : '') },
  { id: 'aaa.enabled', missing: (l) => (l('aaa.servers') === undefined ? 'no AAA server (aaa.servers)' : '') },
  {
    id: 'snmp.enabled',
    missing: (l) => {
      const v = l('snmp.version');
      const out: string[] = [];
      if ((v === 'v3' || v === 'v2c-v3') && l('snmp.v3_users') === undefined) out.push('no SNMPv3 user (snmp.v3_users)');
      if ((v === 'v2c' || v === 'v2c-v3') && l('snmp.communities') === undefined) out.push('no community (snmp.communities)');
      return out.join(' and ');
    },
  },
  { id: 'l2.dhcp_snooping', missing: (l) => (l('l2.dhcp_snooping_vlans') === undefined ? 'no VLAN (l2.dhcp_snooping_vlans)' : '') },
  {
    id: 'l2.arp_inspection',
    missing: (l) =>
      [l('l2.arp_inspection_vlans') === undefined ? 'no VLAN (l2.arp_inspection_vlans)' : '', toggleState(catalogSetting('l2.dhcp_snooping') as SettingDef, l).state !== 'on' ? 'DHCP snooping, whose table it checks against, is not on' : ''].filter((x) => x).join(' and '),
  },
];

/** SSH algorithms that are not FIPS-approved (Ed25519 is: FIPS 186-5). */
const NOT_FIPS = ['chacha20-poly1305', 'curve25519-sha256'];

export const SETTINGS_CHECKS: CheckDef[] = [
  {
    id: 'vlan1-in-use',
    severity: 'warning',
    title: 'A port or the management interface in VLAN 1, the default VLAN',
    reads: 'interfaces: vlans, native, vlan; settings: management.interface (devices with settings)',
    run(model: Model, emit) {
      for (const d of model.devices) {
        const cls = settingsClass(d);
        if ((cls !== 'l2switch' && cls !== 'l3switch') || !configured(d)) continue;
        for (const i of d.interfaces) {
          const p = portL2(model, d.id, i.id);
          if (!p) continue;
          const what = p.kind === 'access' && p.untagged === 1 ? 'is an access port in VLAN 1' : p.kind === 'trunk' && p.native === 1 ? 'is a trunk with native VLAN 1' : '';
          if (what) emit({ message: `${d.id}:${i.id} ${what}, the default VLAN every port starts in: use a VLAN of its own`, refs: [`device:${d.id}`], at: { ref: `device:${d.id}`, field: `interfaces.${i.id}.vlans` } });
        }
        const mi = effectiveSettings(model as unknown as SettingsModel, sd(d)).get('management.interface');
        const mif = mi ? deviceInterfaces(d).find((x) => x.id === mi.value) : undefined;
        if (mif && mif.vlan === 1) emit({ message: `${d.id}: the management interface ${mif.id} is in VLAN 1, the default VLAN: manage the switch in a VLAN of its own`, refs: [`device:${d.id}`], at: { ref: `device:${d.id}`, field: 'settings.management.interface' } });
      }
    },
  },
  {
    id: 'management-in-band',
    severity: 'info',
    title: 'Management shares the data plane of a device that uses VRFs (no management VRF)',
    reads: 'settings: management.vrf, management.ssh / https / telnet / http; users (devices with settings)',
    run(model: Model, emit) {
      for (const d of model.devices) {
        if (!configured(d) || !deviceInterfaces(d).some((i) => !!i.vrf)) continue;
        // (an IDS/IPS's or a Security gateway's management interfaces are kept out of the data path already)
        if (capabilities(d).settingsPorts === 'management' && d.management.length) continue;
        const eff = effectiveSettings(model as unknown as SettingsModel, sd(d));
        const remote = ['management.ssh', 'management.https', 'management.http', 'management.telnet'].some((id) => {
          const v = eff.get(id);
          return !!v && v.value === true;
        });
        if ((remote || effectiveUsers(model as unknown as SettingsModel, sd(d)).length) && !eff.has('management.vrf')) emit({ message: `${d.id} is managed in band: no management.vrf separates its management from the data it forwards`, refs: [`device:${d.id}`], at: { ref: `device:${d.id}`, field: 'settings.management.vrf' } });
      }
    },
  },
  {
    id: 'firewall-routing',
    severity: 'info',
    title: 'A firewall runs a routing protocol',
    reads: 'devices: type, protocols (firewalls with settings)',
    run(model: Model, emit) {
      for (const d of model.devices) {
        if (settingsClass(d) !== 'firewall' || !configured(d)) continue;
        const routing = d.services.filter((s) => ['ospf', 'ospfv3', 'bgp', 'rip', 'ripng', 'isis', 'eigrp'].indexOf(s.id) >= 0).map((s) => s.id);
        if (routing.length) emit({ message: `${d.id} is a firewall that runs ${routing.join(', ')}: the hardening guides keep routing protocols off firewalls (static routes, or routing on a router beside it)`, refs: [`device:${d.id}`], at: { ref: `device:${d.id}`, field: 'protocols' } });
      }
    },
  },
  {
    id: 'management-acl-outside',
    severity: 'warning',
    title: 'An input group admits management from outside the allowed management networks',
    reads: 'policy.filter_groups (input, control-plane), communication_matrix; settings: management.allowed_networks, snmp.allowed_networks',
    run(model: Model, emit) {
      for (const d of model.devices) {
        const pol = d.policy;
        if (!pol || !configured(d)) continue;
        const eff = effectiveSettings(model as unknown as SettingsModel, sd(d));
        const limit = (id: string) => {
          const v = eff.get(id);
          if (!v || !Array.isArray(v.value)) return null;
          const written = v.value as string[];
          return { id, written, nets: written.map((x) => parsePrefix(x)).filter((x): x is NonNullable<typeof x> => !!x) };
        };
        // logins are limited by management.allowed_networks, SNMP queries by snmp.allowed_networks (DEVICE-CONFIG.md)
        const limits = [
          { ptype: 'TCP', ports: LOGIN_PORTS, by: limit('management.allowed_networks') },
          { ptype: 'UDP', ports: [SNMP_PORT], by: limit('snmp.allowed_networks') },
        ];
        if (limits.every((l) => !l.by)) continue;
        const local = new Map(pol.filterGroups.filter((g) => g.kind === 'input' || g.kind === 'control-plane').map((g) => [g.name, g.kind as string]));
        if (!local.size) continue;
        pol.rules.forEach((r, k) => {
          if (!r.group || !local.has(r.group) || !(r.action === 'ACCEPT' || r.action === 'ACCEPT_LOG')) return;
          const dp = r.dport;
          if (!dp || r.src === undefined) return;
          const kind = local.get(r.group);
          const src = r.src;
          for (const l of limits) {
            if (!l.by || r.ptype !== l.ptype || !l.ports.some((p) => portsHold(dp, p))) continue;
            const inside = src !== 'any' && l.by.nets.some((n) => prefixCovers(n, src));
            if (!inside) emit({ message: `${d.id} ${r.id}: its ${kind} group ${r.group} admits ${l.ptype === 'UDP' ? 'SNMP' : 'management'} from ${src === 'any' ? 'ANY' : String(r.row['s-ip'])}, outside ${l.by.id} (${l.by.written.join(', ')})`, refs: [`device:${d.id}`], at: { ref: `device:${d.id}`, field: `communication_matrix.${k}.s-ip` } });
          }
        });
      }
    },
  },
  {
    id: 'management-admitted-nowhere',
    severity: 'warning',
    title: 'A management service is on, but an input group that denies by default admits it from nowhere',
    reads: 'policy (enabled, filter_groups: input, control-plane), communication_matrix; settings: management.ssh / ssh_port / telnet / http / https, snmp.enabled',
    run(model: Model, emit) {
      for (const d of model.devices) {
        const pol = d.policy;
        if (!pol || pol.enabled === false || !configured(d)) continue;
        // a group bound to some interfaces (the WAN) shuts management there on purpose; one that holds every way in shuts it
        const everywhere = (g: (typeof pol.filterGroups)[number]) => !g.bind.length || g.bind.some((b) => b.at === 'ANY' && b.dir !== 'out');
        const groups = pol.filterGroups.filter((g) => (g.kind === 'input' || g.kind === 'control-plane') && g.defaultAction === 'deny' && everywhere(g));
        if (!groups.length) continue;
        const services = servicesOn(effectiveSettings(model as unknown as SettingsModel, sd(d)));
        for (const g of groups) {
          // a row that can't be decided as written may admit it: only a group whose every row is known to miss is reported
          const accepts = pol.rules.filter((r) => r.group === g.name && (r.action === 'ACCEPT' || r.action === 'ACCEPT_LOG'));
          const admits = (s: { ptype: string; port: number }) => accepts.some((r) => r.gaps.length > 0 || r.ptype === undefined || r.ptype === 'IPV4' || r.ptype === 'IPV6' || (r.ptype === s.ptype && (!r.dport || portsHold(r.dport, s.port))));
          const shut = services.filter((s) => !admits(s));
          if (shut.length) emit({ message: `${d.id}: ${shut.map((s) => `${s.label} (${s.ptype} ${s.port})`).join(', ')} ${shut.length > 1 ? 'are' : 'is'} on, but its ${g.kind} group ${g.name} denies by default and no row admits ${shut.length > 1 ? 'them' : 'it'}: the group holds every way in, so nobody can reach ${shut.length > 1 ? 'them' : 'it'}. Add a row from the management network, or turn the service off`, refs: [`device:${d.id}`], at: { ref: `device:${d.id}`, field: 'policy.filter_groups' } });
        }
      }
    },
  },
  {
    id: 'stp-on-aggregate-member',
    severity: 'warning',
    title: 'A spanning-tree setting on a member of an aggregate: the aggregate is the spanning-tree port',
    reads: 'logical interfaces: members; settings: l2.portfast / bpdu_guard / root_guard / loop_guard / stp_cost / stp_port_priority of the members (switches with settings)',
    run(model: Model, emit) {
      for (const d of model.devices) {
        if (!configured(d)) continue;
        const cls = settingsClass(d);
        if (cls !== 'l2switch' && cls !== 'l3switch') continue;
        for (const agg of d.logical) {
          for (const m of agg.members) {
            const eff = effectiveSettings(sm(model), sd(d), m);
            // written for this port (its own value or its port profile); a device-wide default of every port is not its choice
            const own = STP_PORT_SETTINGS.filter((id) => {
              const v = eff.get(id);
              return !!v && (v.origin.kind === 'port' || v.origin.kind === 'port-profile');
            });
            if (!own.length) continue;
            const labels = own.map((id) => (catalogSetting(id) as SettingDef).label);
            emit({
              message: `${d.id}:${m} is a member of ${agg.id}, yet states ${labels.join(', ')}: the aggregate is the spanning-tree port, so the member’s value has no effect. Write it on ${agg.id}`,
              refs: [`iface:${d.id}:${agg.id}`, `iface:${d.id}:${m}`],
              at: { ref: `iface:${d.id}:${m}`, field: 'settings' },
            });
          }
        }
      }
    },
  },
  {
    id: 'secure-off-not-stated',
    severity: 'info',
    title: 'A feature that should be off is not stated: the device’s default decides',
    reads: 'settings: management.telnet / http / aux_port, discovery.cdp, security.*, l2.trunk_negotiation (devices with settings)',
    run(model: Model, emit) {
      for (const d of model.devices) {
        if (!configured(d)) continue;
        const dev = sd(d);
        const look = lookupFor(sm(model), dev);
        const ports = d.interfaces.filter((i) => portHoldsSettings(d, i.id)).map((i) => effectiveSettings(sm(model), dev, i.id));
        const open = applicable(settingsClass(d)).filter((s) => s.secureOff && !s.optional && (s.scope === 'interface' ? ports.length > 0 && ports.some((p) => !p.has(s.id)) : look(s.id) === undefined));
        if (open.length) emit({ message: `${d.id} does not state ${open.map((s) => s.label).join(', ')}: the device’s own default decides, and it can be on. Write them off, or list a hardening profile`, refs: [`device:${d.id}`], at: { ref: `device:${d.id}`, field: 'settings' } });
      }
    },
  },
  {
    id: 'feature-incomplete',
    severity: 'warning',
    title: 'A feature is on without what it needs',
    reads: 'settings: logging.ntp / syslog, aaa, snmp, l2.dhcp_snooping / arp_inspection, l2.port_auth and their details (devices with settings)',
    run(model: Model, emit) {
      for (const d of model.devices) {
        if (!configured(d)) continue;
        const dev = sd(d);
        const cls = settingsClass(d);
        const look = lookupFor(sm(model), dev);
        for (const n of NEEDS) {
          const def = catalogSetting(n.id) as SettingDef;
          if (!cls || def.applies.indexOf(cls) < 0 || toggleState(def, look).state !== 'on') continue;
          const why = n.missing(look);
          if (why) emit({ message: `${d.id}: ${def.label} is on, but ${why}`, refs: [`device:${d.id}`], at: { ref: `device:${d.id}`, field: `settings.${n.id}` } });
        }
        if (cls !== 'l2switch' && cls !== 'l3switch') continue;
        const srv = look('aaa.servers');
        const radius = toggleState(catalogSetting('aaa.enabled') as SettingDef, look).state === 'on' && Array.isArray(srv) && (srv as Array<Map<string, unknown>>).some((r) => r instanceof Map && r.get('protocol') === 'radius');
        if (radius) continue;
        const auth = d.interfaces.filter((i) => toggleState(catalogSetting('l2.port_auth') as SettingDef, lookupFor(sm(model), dev, i.id)).state === 'on').map((i) => i.id);
        if (auth.length) emit({ message: `${d.id}: port access control is on (${auth.slice(0, 5).join(', ')}${auth.length > 5 ? ` and ${auth.length - 5} more` : ''}), but no RADIUS server (aaa.servers) can authenticate anyone`, refs: [`device:${d.id}`], at: { ref: `device:${d.id}`, field: 'settings.aaa.servers' } });
      }
    },
  },
  {
    id: 'server-setting-mismatch',
    severity: 'warning',
    title: 'A server a device’s settings name does not serve it',
    reads: 'settings: aaa.servers, logging.syslog_servers, logging.ntp_servers; the named device’s services: aaa (protocol), syslog (transport, port), ntp (nts)',
    run(model: Model, emit) {
      const WHAT: { [k in ClientService]: string } = { aaa: 'AAA server', syslog: 'syslog collector', ntp: 'NTP server' };
      const PROTO: { [k: string]: string } = { radius: 'RADIUS', tacacs: 'TACACS+' };
      for (const d of model.devices) {
        for (const n of namedServers(model, d.id)) {
          if (!n.holders.length) continue;
          const setting = SERVER_SETTING[n.service].setting;
          const say = (text: string): void => emit({ message: `${d.id} (${setting}): ${text}`, refs: [`device:${d.id}`].concat(n.holders.filter((h) => h !== d.id).slice(0, 5).map((h) => `device:${h}`)), at: { ref: `device:${d.id}`, field: `settings.${setting}` } });
          const names = (h: string[]): string => (h.length > 5 ? `${h.slice(0, 5).join(', ')} and ${h.length - 5} more` : h.join(' and '));
          const runs = n.holders.filter((h) => runsService(model, h, n.service));
          if (!runs.length) say(`${n.host} is ${names(n.holders)}’s, which run${n.holders.length === 1 ? 's' : ''} no ${WHAT[n.service]}`);
          else if (n.service === 'aaa' && n.protocol !== undefined && runs.every((h) => aaaProtocol(model, h) !== n.protocol)) say(`it asks ${n.host} (${names(runs)}) by ${PROTO[n.protocol] || n.protocol}, but that server speaks ${PROTO[aaaProtocol(model, runs[0])]}`);
          else if (n.service === 'syslog' && runs.every((h) => !targetFits(model, n, h))) say(`it sends to ${n.host} (${names(runs)}) by ${syslogText(n.target)}, but that collector listens on ${syslogText(collectorAt(model, runs[0]))}: write ${syslogRowFix(model, n, runs[0])} in the server’s row, or change the collector`);
          else if (n.nts && runs.every((h) => !offersNts(model, h))) say(`it asks ${n.host} (${names(runs)}) by NTS, which that server doesn’t offer (services.ntp.nts)`);
        }
      }
    },
  },
  {
    id: 'relation-not-in-settings',
    severity: 'warning',
    title: 'A relation to a server that its client’s settings don’t name',
    reads: 'relations (syslog, ntp, radius / tacacs, snmp-trap, dns, dhcp, capwap: endpoints); settings: logging.syslog_servers, logging.ntp_servers, aaa.servers, snmp.trap_receivers; dns_servers; interfaces: dhcp_relay; services: ntp upstreams, wireless controller',
    run(model: Model, emit) {
      for (const r of model.relations) {
        const { behaviour } = relationProfile(model, r);
        if (behaviour !== 'service' && behaviour !== 'custom' && behaviour !== 'dhcp-server' && behaviour !== 'pppoe-server') continue;
        const devs = relationDevices(r);
        const server = devs[devs.length - 1];
        for (const client of devs.slice(0, -1)) {
          const x = contradictedRelation(model, r.protocol, client, server);
          if (!x) continue;
          const more = x.named.length > 5 ? ` and ${x.named.length - 5} more` : '';
          emit({
            message: `${r.id}: ${client} uses ${server} as its ${x.what}, but its settings name ${x.named.slice(0, 5).join(', ')}${more} (${x.source.text}): add ${server} there, or change the relation`,
            refs: ['relation:' + r.id, 'device:' + client, 'device:' + server],
            at: x.source.at,
          });
        }
      }
    },
  },
  {
    id: 'setting-no-effect',
    severity: 'info',
    title: 'A setting of a feature that is off',
    reads: 'settings: every detail with the feature it belongs to (devices with settings; values from a profile are left out)',
    run(model: Model, emit) {
      for (const d of model.devices) {
        if (!configured(d)) continue;
        const dev = sd(d);
        const cls = settingsClass(d);
        const say = (ids: Iterable<string>, look: Lookup, who: string, field: string): void => {
          const dead: string[] = [];
          let gate = '';
          for (const id of ids) {
            const s = catalogSetting(id);
            if (!s || !cls || s.applies.indexOf(cls) < 0 || !ruledOut(s, look, cls)) continue;
            dead.push(id);
            const g = s.requires && s.requires.label ? undefined : gateOf(s, cls);
            if (!gate) gate = g ? `${g.label} ${toggleState(g, look).state === 'off' ? 'is off' : 'does not use it'}` : 'every remote login is off';
          }
          if (dead.length) emit({ message: `${who}: ${dead.join(', ')} ${dead.length === 1 ? 'has' : 'have'} no effect (${gate})`, refs: [`device:${d.id}`], at: { ref: `device:${d.id}`, field } });
        };
        // the values the device writes itself; an interface setting on the device is judged with the port defaults
        if (d.settings) say(d.settings.keys(), lookupFor(sm(model), dev), d.id, 'settings');
        for (const i of d.interfaces) if (i.settings) say(i.settings.keys(), lookupFor(sm(model), dev, i.id), `${d.id}:${i.id}`, `interfaces.${i.id}.settings`);
      }
    },
  },
  {
    id: 'vpn-weak-crypto',
    severity: 'warning',
    title: 'VPN with a weak key exchange or cipher',
    reads: 'services.vpn.ipsec.peers: ike_version, encryption, integrity, dh_group, esp_encryption, esp_integrity, pfs',
    run(model: Model, emit) {
      for (const d of model.devices) {
        for (const ps of d.vpn ? vpnParamSets(d.vpn) : []) {
          const weak = vpnWeak(ps);
          ps.peers.forEach((p, k) => {
            const what = weak.filter((w) => w.peer === k);
            if (what.length) emit({ message: `${d.id}: the VPN's ${vpnPeerName(p, k)} uses ${what.map((w) => w.what).join(', ')}, which hardening guides no longer accept`, refs: [`device:${d.id}`], at: { ref: `device:${d.id}`, field: `services.vpn.ipsec.peers[${k}].${what[0].key}` } });
          });
        }
      }
    },
  },
  {
    id: 'fips-algorithms',
    severity: 'warning',
    title: 'FIPS mode with an algorithm that is not FIPS-approved',
    reads: 'settings: crypto.fips_mode, crypto.ssh_ciphers, crypto.ssh_kex (devices with settings)',
    run(model: Model, emit) {
      for (const d of model.devices) {
        if (!configured(d)) continue;
        const look = lookupFor(sm(model), sd(d));
        if (look('crypto.fips_mode') !== true) continue;
        for (const id of ['crypto.ssh_ciphers', 'crypto.ssh_kex']) {
          const v = look(id);
          const bad = Array.isArray(v) ? (v as string[]).filter((x) => NOT_FIPS.indexOf(x) >= 0) : [];
          if (bad.length) emit({ message: `${d.id} is in FIPS mode, but ${id} offers ${bad.join(', ')}, which ${bad.length === 1 ? 'is' : 'are'} not FIPS-approved: the device refuses or ignores ${bad.length === 1 ? 'it' : 'them'}`, refs: [`device:${d.id}`], at: { ref: `device:${d.id}`, field: `settings.${id}` } });
        }
      }
    },
  },
  {
    id: 'routing-auth-mismatch',
    severity: 'warning',
    title: 'The two ends of a routing relation or the members of a VRRP, HSRP or GLBP group authenticate differently',
    reads: 'relations (OSPF, IS-IS, BGP): attrs auth, auth-key, auth-key-id, ttl-security; interfaces: vrrp, hsrp, glbp auth, auth-key',
    run(model: Model, emit) {
      for (const r of model.relations) {
        const p = routingProtocol(model, r);
        if (p !== 'ospf' && p !== 'isis' && p !== 'bgp') continue;
        const devs = relationDevices(r);
        if (devs.length !== 2) continue;
        const why = authRefusal(r, p, devs[0], devs[1]);
        if (why) emit({ message: `relation ${r.id}: ${why}`, refs: [`relation:${r.id}`], at: { ref: `relation:${r.id}`, field: 'attrs' } });
      }
      // a group whose members disagree: each side elects its own
      const groups = new Map<string, Array<{ device: string; auth: string }>>();
      for (const g of virtualGateways(model)) {
        const k = `${g.service.toUpperCase()}|${g.group}|${g.text}`;
        const l = groups.get(k) || [];
        l.push({ device: g.device, auth: g.auth || 'none' });
        groups.set(k, l);
      }
      for (const [k, l] of groups) {
        const kinds = Array.from(new Set(l.map((x) => x.auth)));
        if (kinds.length > 1) emit({ message: `${k.split('|')[0]} group ${k.split('|')[1]} (${k.split('|')[2]}): ${l.map((x) => `${x.device} ${x.auth.split('|')[0]}`).join(', ')} — members that authenticate differently each become ${/^(HSRP|GLBP)/.test(k) ? 'active' : 'master'}`, refs: l.map((x) => `device:${x.device}`), at: { ref: `device:${l[0].device}`, field: 'interfaces' } });
      }
    },
  },
  {
    id: 'unmanaged-vlan-mix',
    severity: 'warning',
    title: 'Frames of several VLANs meet in an unmanaged switch',
    reads: 'devices (switches): unmanaged; links; the VLANs of the ports facing it',
    run(model: Model, emit) {
      for (const c of unmanagedClusters(model)) {
        const vlans = new Set<number>();
        const from: string[] = [];
        for (const e of c.ends) {
          const l2 = portL2(model, e.device, e.iface);
          if (!l2 || !l2.vlans.length) continue;
          for (const v of l2.vlans) vlans.add(v);
          from.push(`${e.device}:${e.iface}`);
        }
        if (vlans.size < 2) continue;
        emit({ message: `${c.devices.join(', ')} ${c.devices.length === 1 ? 'joins' : 'join'} VLANs ${vlanRangesText(Array.from(vlans).sort((a, b) => a - b))} (${from.join(', ')}): an unmanaged switch does not separate them, so a host on it can reach each of them`, refs: c.devices.map((d) => `device:${d}`), at: { ref: `device:${c.devices[0]}` } });
      }
    },
  },
  {
    id: 'unmanaged-behind-port-auth',
    severity: 'warning',
    title: 'An unmanaged switch behind a port that authenticates',
    reads: 'devices (switches): unmanaged; links; settings: l2.port_auth of the port facing it',
    run(model: Model, emit) {
      facingPorts(model, (d, port, c) => {
        const v = lookupFor(sm(model), sd(d), port)('l2.port_auth');
        if (typeof v !== 'string' || v === 'off') return;
        emit({ message: `${d.id}:${port} authenticates (${v}), but the unmanaged switch ${c.near} is behind it: where the port admits by its first host, that one opens it for every other host there`, refs: [`device:${d.id}`, `device:${c.near}`], at: { ref: `device:${d.id}`, field: `interfaces.${port}.settings` } });
      });
    },
  },
  {
    id: 'unmanaged-behind-port-security',
    severity: 'info',
    title: 'Several hosts on an unmanaged switch behind a port that learns one MAC address',
    reads: 'devices (switches): unmanaged; links; settings: l2.port_security, l2.port_security_max_macs of the port facing it',
    run(model: Model, emit) {
      facingPorts(model, (d, port, c) => {
        const look = lookupFor(sm(model), sd(d), port);
        if (look('l2.port_security_max_macs') !== 1 || toggleState(catalogSetting('l2.port_security') as SettingDef, look).state !== 'on') return;
        const hosts = Array.from(new Set(c.ends.map((e) => e.device))).filter((x) => x !== d.id);
        if (hosts.length < 2) return;
        emit({ message: `${d.id}:${port} learns one MAC address, but ${hosts.length} devices are behind it on the unmanaged switch ${c.near}: the port blocks all but the first`, refs: [`device:${d.id}`, `device:${c.near}`], at: { ref: `device:${d.id}`, field: `interfaces.${port}.settings` } });
      });
    },
  },
];

interface UnmanagedCluster {
  /** the unmanaged switches that are cabled together, by id */
  devices: string[];
  /** the ports of every other device cabled to one of them (`near`: that unmanaged switch) */
  ends: Array<{ device: string; iface: string; near: string }>;
}

/** The groups of unmanaged switches cabled to each other: each is one segment to everything around it. */
function unmanagedClusters(model: Model): UnmanagedCluster[] {
  const of = new Map<string, UnmanagedCluster>();
  for (const d of model.devices) if (d.unmanaged) of.set(d.id, { devices: [d.id], ends: [] });
  if (!of.size) return [];
  const links = model.links.slice().sort((a, b) => compareNames(a.id, b.id));
  for (const l of links) {
    const a = of.get(l.a.device);
    const b = of.get(l.b.device);
    if (!a || !b || a === b) continue;
    a.devices.push(...b.devices);
    for (const x of b.devices) of.set(x, a);
  }
  for (const l of links) {
    const a = of.get(l.a.device);
    const b = of.get(l.b.device);
    if (a && !b && l.b.iface) a.ends.push({ device: l.b.device, iface: l.b.iface, near: l.a.device });
    else if (b && !a && l.a.iface) b.ends.push({ device: l.a.device, iface: l.a.iface, near: l.b.device });
  }
  const out = Array.from(new Set(of.values()));
  for (const c of out) {
    c.devices.sort(compareNames);
    c.ends.sort((x, y) => compareNames(x.device, y.device) || compareNames(x.iface, y.iface));
  }
  return out.sort((x, y) => compareNames(x.devices[0], y.devices[0]));
}

/** Every port of a configured device that faces an unmanaged switch. */
function facingPorts(model: Model, f: (d: Device, port: string, c: { near: string; ends: UnmanagedCluster['ends'] }) => void): void {
  for (const c of unmanagedClusters(model)) {
    for (const e of c.ends) {
      const d = model.index.devices.get(e.device);
      if (d && configured(d)) f(d, e.iface, { near: e.near, ends: c.ends });
    }
  }
}
