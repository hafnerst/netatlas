/**
 * Power in the simulation: a device whose modelled power lines all lose their supply goes off, and boots again when one
 * has it back. Which devices those are is `powerlessUnder` (analysis/reference.ts), the rule What breaks and the weak
 * spots use, asked about the simulated state: what is off for another reason, the non-IP side's failures, and the cables
 * and ports that supply over Ethernet.
 */
import { attachmentOf } from '../../model/interconnect';
import { poeLines } from '../../model/poe';
import { Model } from '../../model/types';
import { powerlessUnder } from '../reference';
import type { Engine } from './engine';
import type { OpaqueSim } from './opaque';

export class PowerSim {
  private readonly any: boolean;
  private busy = false;
  private again = false;

  constructor(
    private e: Engine,
    private m: Model,
    private opaque: OpaqueSim,
  ) {
    this.any = m.devices.some((d) => d.opaquePorts.some((p) => {
      const at = attachmentOf(m.index, `${d.id}:${p.id}`);
      return !!at && at.ic.class === 'power' && at.a.role === 'load';
    })) || poeLines(m).loads.size > 0;
    if (!this.any) return;
    e.onPower = () => this.sync();
    // (asked about one that is off: would it have power if it were on?)
    e.powerLack = (dev) => this.lacking(dev).get(dev) || null;
  }

  /** The devices without power now (why), from what is off for another reason; `asked` counts as on. */
  private lacking(asked?: string): Map<string, string> {
    const e = this.e;
    const devices = new Set(this.m.devices.map((d) => d.id).filter((d) => d !== asked && !e.deviceOn(d) && !e.unpowered.has(d)));
    const o = this.opaque;
    return powerlessUnder(this.m, { devices, interconnects: new Set(o.failed), detached: new Set(o.detached), ports: new Set([...o.shut, ...e.shutNow()]), links: new Set(e.failedLinks.keys()) });
  }

  /** Something went off or on, or the non-IP side changed: the devices that lost or got back their power follow. */
  sync(): void {
    if (!this.any) return;
    // (switching a device comes back here: one round after the other, never one inside the other)
    this.again = true;
    if (this.busy) return;
    this.busy = true;
    try {
      while (this.again) {
        this.again = false;
        const now = this.lacking();
        for (const d of Array.from(this.e.unpowered.keys())) if (!now.has(d)) this.e.powerBack(d);
        now.forEach((why, d) => this.e.losePower(d, why));
      }
    } finally {
      this.busy = false;
    }
  }
}
