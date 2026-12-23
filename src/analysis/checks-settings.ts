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
 *   management-acl-outside  an input / control-plane row that admits management (SSH, Telnet, HTTP(S), SNMP) from a
 *                           source outside management.allowed_networks;
 *   secure-off-not-stated   a feature whose hardened state is off (Telnet, HTTP, CDP …) that nobody states: the
 *                           device's own default decides, and it is often on (one finding per device);
 *   feature-incomplete      a feature that is on without what it needs (NTP without servers, SNMPv3 without users,
 *                           ARP inspection without DHCP snooping, 802.1X without a RADIUS server …);
 *   setting-no-effect       a detail the device itself writes for a feature that is written off;
 *   fips-algorithms         FIPS mode with an SSH algorithm that is not FIPS-approved;
 *   vpn-weak-crypto         a VPN's IKEv1, 3DES, SHA-1 or DH group 2 / 5 (services.vpn.ipsec).
 */
import { portL2 } from '../model/derive';
import { parsePrefix } from '../model/ip';
import { Lookup, SettingDef, SettingsDevice, SettingsModel, applicable, catalogSetting, effectiveSettings, effectiveUsers, gateOf, lookupFor, ruledOut, settingsClass, toggleState } from '../model/settings-catalog';
import { portsHold } from '../model/ruleset';
import { vpnPeerName, vpnWeak } from '../model/vpn-params';
import { Device, Model, deviceInterfaces } from '../model/types';
import { CheckDef } from './checks';
import { virtualGateways } from './identity';
import { authRefusal, routingProtocol } from './routing';
import { relationDevices } from '../model/types';
import { prefixCovers } from './ipmath';

/** Is a device configured with settings: it lists profiles or writes settings (on itself or a port)? */
export function configured(d: Device): boolean {
  return !!settingsClass(d) && (!!d.profiles || !!d.settings || !!d.users || deviceInterfaces(d).some((i) => !!i.profiles || !!i.settings));
}

const sd = (d: Device): SettingsDevice => ({ ...(d as unknown as SettingsDevice), interfaces: deviceInterfaces(d) as unknown as SettingsDevice['interfaces'] });
const MGMT_PORTS = [22, 23, 80, 443, 161, 830];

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
    reads: 'policy.filter_groups (input, control-plane), communication_matrix; settings: management.allowed_networks',
    run(model: Model, emit) {
      for (const d of model.devices) {
        const pol = d.policy;
        if (!pol || !configured(d)) continue;
        const allowed = effectiveSettings(model as unknown as SettingsModel, sd(d)).get('management.allowed_networks');
        if (!allowed || !Array.isArray(allowed.value)) continue;
        const nets = (allowed.value as string[]).map((x) => parsePrefix(x)).filter((x): x is NonNullable<typeof x> => !!x);
        const local = new Set(pol.filterGroups.filter((g) => g.kind === 'input' || g.kind === 'control-plane').map((g) => g.name));
        if (!local.size) continue;
        pol.rules.forEach((r, k) => {
          if (!r.group || !local.has(r.group) || !(r.action === 'ACCEPT' || r.action === 'ACCEPT_LOG')) return;
          if (r.ptype !== 'TCP' && r.ptype !== 'UDP') return;
          const dp = r.dport;
          const mgmt = !!dp && MGMT_PORTS.some((p) => portsHold(dp, p));
          if (!mgmt || r.src === undefined) return;
          const src = r.src;
          const inside = src !== 'any' && nets.some((n) => prefixCovers(n, src));
          if (!inside) emit({ message: `${d.id} ${r.id}: its input group ${r.group} admits management from ${r.src === 'any' ? 'ANY' : String(r.row['s-ip'])}, outside management.allowed_networks (${(allowed.value as string[]).join(', ')})`, refs: [`device:${d.id}`], at: { ref: `device:${d.id}`, field: `communication_matrix.${k}.s-ip` } });
        });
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
        const ports = d.interfaces.map((i) => effectiveSettings(sm(model), dev, i.id));
        const open = applicable(settingsClass(d)).filter((s) => s.secureOff && (s.scope === 'interface' ? ports.length > 0 && ports.some((p) => !p.has(s.id)) : look(s.id) === undefined));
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
    reads: 'services.vpn.ipsec.peers: ike_version, encryption, integrity, dh_group',
    run(model: Model, emit) {
      for (const d of model.devices) {
        const ps = d.vpn && d.vpn.params;
        if (!ps) continue;
        const weak = vpnWeak(ps);
        ps.peers.forEach((p, k) => {
          const what = weak.filter((w) => w.peer === k);
          if (what.length) emit({ message: `${d.id}: the VPN's ${vpnPeerName(p, k)} uses ${what.map((w) => w.what).join(', ')}, which hardening guides no longer accept`, refs: [`device:${d.id}`], at: { ref: `device:${d.id}`, field: `services.vpn.ipsec.peers[${k}].${what[0].key}` } });
        });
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
    title: 'The two ends of a routing relation or the members of a VRRP group authenticate differently',
    reads: 'relations (OSPF, IS-IS, BGP): attrs auth, auth-key, auth-key-id, ttl-security; interfaces: vrrp auth, auth-key',
    run(model: Model, emit) {
      for (const r of model.relations) {
        const p = routingProtocol(model, r);
        if (p !== 'ospf' && p !== 'isis' && p !== 'bgp') continue;
        const devs = relationDevices(r);
        if (devs.length !== 2) continue;
        const why = authRefusal(r, p, devs[0], devs[1]);
        if (why) emit({ message: `relation ${r.id}: ${why}`, refs: [`relation:${r.id}`], at: { ref: `relation:${r.id}`, field: 'attrs' } });
      }
      // a VRRP group whose members disagree: each side becomes master
      const groups = new Map<string, Array<{ device: string; auth: string }>>();
      for (const g of virtualGateways(model)) {
        if (g.service !== 'vrrp') continue;
        const k = `${g.group}|${g.text}`;
        const l = groups.get(k) || [];
        l.push({ device: g.device, auth: g.auth || 'none' });
        groups.set(k, l);
      }
      for (const [k, l] of groups) {
        const kinds = Array.from(new Set(l.map((x) => x.auth)));
        if (kinds.length > 1) emit({ message: `VRRP group ${k.split('|')[0]} (${k.split('|')[1]}): ${l.map((x) => `${x.device} ${x.auth.split('|')[0]}`).join(', ')} — members that authenticate differently each become master`, refs: l.map((x) => `device:${x.device}`), at: { ref: `device:${l[0].device}`, field: 'interfaces' } });
      }
    },
  },
];
