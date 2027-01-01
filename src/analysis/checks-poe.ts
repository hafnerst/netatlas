/** poe-no-supply: a port that says it is powered over Ethernet, on a cable that leads to nothing that supplies it (model/poe.ts). */
import { poeLines } from '../model/poe';
import type { CheckDef } from './checks';

export const POE_CHECKS: CheckDef[] = [
  {
    id: 'poe-no-supply',
    severity: 'warning',
    title: 'A port powered over Ethernet without a supply',
    reads: 'interfaces: poe_powered, admin_state; links: medium, parts; port_pairs',
    run(model, emit) {
      for (const l of poeLines(model).byLoad.values()) {
        if (l.supply) continue;
        const refs = [`iface:${l.device}:${l.port}`].concat(l.links.map((x) => `link:${x}`));
        emit({ message: `${l.device}:${l.port} is powered over Ethernet, but ${(l.problem || '').replace(`${l.device}:${l.port} has no cable`, 'it has no cable')}: ${l.device} counts as a device whose power the model doesn’t know`, refs, at: { ref: refs[0], field: 'poe_powered' } });
      }
    },
  },
];
