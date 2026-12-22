/**
 * Consistency checks of the rulesets (model/ruleset.ts): where a DENY_REDIRECT row sends its traffic. Its egress is a
 * physical port of the device (validation); the traffic only gets somewhere if that port is cabled and the far end has
 * an address there to take it (the simulation's Engine.redirect and Trace path's redirectHops both stop otherwise).
 */
import { ACTIONS, cellText, parseEnum } from '../model/ruleset';
import { Model, ifaceKey } from '../model/types';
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
];
