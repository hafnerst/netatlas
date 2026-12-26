/**
 * Checks of unmanaged switches (`unmanaged: true`, model/capabilities.ts):
 * what only the switches around them could have prevented. DOM-free.
 */
import { CheckDef } from './checks';
import { unmanagedLoops } from './net';

export const UNMANAGED_CHECKS: CheckDef[] = [
  {
    id: 'unmanaged-loop',
    severity: 'warning',
    title: 'A loop made only of unmanaged switches: no spanning tree blocks it',
    reads: 'devices (switches): unmanaged; links',
    run(model, emit) {
      for (const g of unmanagedLoops(model)) {
        const one = g.links.length === 1;
        const where = g.devices.length === 1 ? `a cable of ${g.devices[0]} leads back to it` : `the unmanaged switches ${g.devices.join(', ')} are joined in a loop`;
        emit({
          message: `${where} (closed by cable${one ? '' : 's'} ${g.links.join(', ')}): they run no spanning tree, so the first broadcast circulates and fills the links (a broadcast storm) — remove the cable${one ? '' : 's'}, or use managed switches there`,
          refs: g.devices.map((d) => 'device:' + d).concat(g.links.map((l) => 'link:' + l)),
          at: { ref: 'link:' + g.links[0] },
        });
      }
    },
  },
];
