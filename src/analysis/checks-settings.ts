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
 *                           source outside management.allowed_networks.
 */
import { portL2 } from '../model/derive';
import { parsePrefix } from '../model/ip';
import { SettingsDevice, SettingsModel, effectiveSettings, effectiveUsers, settingsClass } from '../model/settings-catalog';
import { portsHold } from '../model/ruleset';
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
