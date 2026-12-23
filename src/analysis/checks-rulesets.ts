/**
 * Consistency checks of the rulesets (model/ruleset.ts): where a DENY_REDIRECT row sends its traffic. Its egress is a
 * physical port of the device (validation); the traffic only gets somewhere if that port is cabled and the far end has
 * an address there to take it (the simulation's Engine.redirect and Trace path's redirectHops both stop otherwise).
 */
import { ACTIONS, cellText, parseEnum } from '../model/ruleset';
import { Device, Model, deviceInterfaces, ifaceKey } from '../model/types';
import { vlanIds } from '../model/derive';
import type { FilterGroup } from '../model/net-policy';
import { CheckDef } from './checks';

export const RULESET_CHECKS: CheckDef[] = [
  {
    id: 'redirect-port',
    severity: 'warning',
    title: 'A DENY_REDIRECT row sends its traffic out of a port that leads nowhere',
    reads: 'communication_matrix: action, egress; links; the far end interface’s addresses',
    run(model: Model, emit) {
      for (const d of model.devices) {
        (d.commMatrix || []).forEach((row, k) => {
          if (parseEnum(ACTIONS, row.action || '') !== 'DENY_REDIRECT') return;
          const port = cellText(row.egress);
          if (!port || !d.interfaces.some((i) => i.id === port)) return;
          const id = cellText(row.id) || `row ${k + 1}`;
          const at = { ref: `device:${d.id}`, field: `communication_matrix.${k}.egress` };
          const link = model.links.find((l) => (l.a.device === d.id && l.a.iface === port) || (l.b.device === d.id && l.b.iface === port));
          if (!link) {
            emit({ message: `${d.id} ${id}: DENY_REDIRECT sends its traffic out of ${port}, which has no cable: the traffic ends at ${d.id}`, refs: [`device:${d.id}`], at });
            return;
          }
          const far = link.a.device === d.id && link.a.iface === port ? link.b : link.a;
          const fi = far.iface ? model.index.interfaces.get(ifaceKey(far.device, far.iface)) : undefined;
          if (!fi || !fi.addresses.length) emit({ message: `${d.id} ${id}: DENY_REDIRECT sends its traffic out of ${port} to ${far.device}${far.iface ? ':' + far.iface : ''}, which has no address there to take it: the traffic ends there`, refs: [`device:${d.id}`, `link:${link.id}`], at });
        });
      }
    },
  },
  {
    id: 'filter-binding-unknown',
    severity: 'info',
    title: 'A filter-group binding names no port, interface, zone or VLAN of its device',
    reads: 'policy.filter_groups: kind, bind (at); the device’s interfaces, zones and VLANs',
    run(model: Model, emit) {
      for (const d of model.devices) {
        const pol = d.policy;
        if (!pol) continue;
        pol.filterGroups.forEach((g, k) => {
          for (const b of g.bind) if (!bindingExists(d, g, b.at)) emit({ message: `${d.id} filter group ${g.name}: no such ${g.kind === 'vlan' ? 'VLAN' : 'port, interface or zone'} "${b.at}" on ${d.id}: the binding matches nothing`, refs: [`device:${d.id}`], at: { ref: `device:${d.id}`, field: `policy.filter_groups.${k}.bind` } });
        });
      }
    },
  },
  {
    id: 'filter-group-nothing',
    severity: 'warning',
    title: 'A filter group whose bindings all name nothing: it filters nothing',
    reads: 'policy.filter_groups: kind, bind (at); the device’s interfaces, zones and VLANs',
    run(model: Model, emit) {
      for (const d of model.devices) {
        for (const x of groupsFilteringNothing(d)) emit({ message: `${d.id} filter group ${x.group.name}${x.group.kind ? ' (' + x.group.kind + ')' : ''} filters nothing on ${d.id}: none of its bindings (${x.group.bind.map((b) => b.at).join(', ')}) names ${x.group.kind === 'vlan' ? 'a VLAN' : 'a port, interface or zone'} of it`, refs: [`device:${d.id}`], at: { ref: `device:${d.id}`, field: `policy.filter_groups.${x.index}.bind` } });
      }
    },
  },
];

/** The VLANs a device's ports and interfaces carry or are (its access, trunk, native and SVI VLANs). */
export function deviceVlans(d: Device): Set<number> {
  const out = new Set<number>();
  for (const i of deviceInterfaces(d)) {
    for (const v of vlanIds(i.vlans)) out.add(v);
    if (i.native !== undefined) out.add(i.native);
    if (i.vlan !== undefined) out.add(i.vlan);
  }
  return out;
}

/** Does a binding name something of the device: ANY, an interface or a zone; for a vlan group a VLAN (or a range holding one) it has. */
export function bindingExists(d: Device, g: FilterGroup, at: string): boolean {
  if (at === 'ANY') return true;
  if (g.kind === 'vlan') {
    const m = /^([0-9]{1,4})(?:-([0-9]{1,4}))?$/.exec(at);
    if (!m) return false;
    const a = Number(m[1]);
    const b = m[2] === undefined ? a : Number(m[2]);
    for (const v of deviceVlans(d)) if (v >= a && v <= b) return true;
    return false;
  }
  return deviceInterfaces(d).some((i) => i.id === at) || (!!d.policy && d.policy.zones.some((z) => z.name === at));
}

/** The groups of a device that have bindings and none that names anything of it (it-security: a typo removes the protection). */
export function groupsFilteringNothing(d: Device): Array<{ group: FilterGroup; index: number }> {
  const out: Array<{ group: FilterGroup; index: number }> = [];
  if (!d.policy) return out;
  d.policy.filterGroups.forEach((g, index) => {
    if (g.kind === 'global' || !g.bind.length) return;
    if (!g.bind.some((b) => bindingExists(d, g, b.at))) out.push({ group: g, index });
  });
  return out;
}
