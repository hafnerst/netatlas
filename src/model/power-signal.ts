/**
 * What follows from the signal and power interconnects (`class: signal` /
 * `class: power`, model/interconnect.ts) for one device: what powers it,
 * what it supplies, and its signal inputs and outputs. The one place these
 * facts are derived; the details panel, the design report and the cable
 * plan read them from here.
 *
 *   A power line joins its supply to its loads. A device that passes power
 *   on through an `opaque_transit` group (a PDU, a breakout or junction
 *   box, a UPS) is followed: what powers a drive behind a breakout box is
 *   the supply feeding the box, reached "via" the box. A chain that ends at
 *   a pass-through device with nothing feeding it names that device.
 *   A load fed by two supplies has both (redundancy is allowed).
 *
 *   A signal goes from its outputs (data: send or both) to its inputs
 *   (receive or both; a monitor, a probe, is listed apart), through
 *   transit groups of signal ports in the same way.
 *
 * Nothing electrical is checked (voltages, currents, impedance); the walk
 * stops at every port it has seen, so a loop of PDUs ends. DOM-free.
 */
import { attachmentOf, OpaqueIndex, technologyText } from './interconnect';
import { IcAttachment, IcClass, Interconnect } from './types';

/** A far end reached from a device's port: its "device:port", the interconnect it is on, and the pass-through devices crossed on the way (nearest first). */
export interface FarEnd {
  device: string;
  port: string;
  /** the interconnect the far end is attached to (after a transit: not the device's own) */
  ic: string;
  via: string[];
}

/** One of a device's ports on a power or signal interconnect, with what it reaches. */
export interface PortFeed {
  /** the device's own port */
  port: string;
  /** its interconnect and that interconnect's technology ("24 V DC", "TTL trigger") */
  ic: string;
  technology: string;
  /** what it reaches: its supplies or loads, a signal's inputs or outputs */
  ends: FarEnd[];
}

const MAX_DEPTH = 64;
const cmpS = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);
const keyOf = (a: { device: string; port: string }): string => `${a.device}:${a.port}`;

/**
 * From one attachment along its interconnect of a class to the attachments `far` accepts, on through the
 * transit groups of the devices reached (from their ports `onward` accepts); a far end whose device passes
 * nothing on (or has nowhere to pass it) is a result. Each port is visited once: loops end.
 */
function walk(index: OpaqueIndex, start: { ic: Interconnect; a: IcAttachment }, cls: IcClass, far: (a: IcAttachment) => boolean, onward: (a: IcAttachment) => boolean): FarEnd[] {
  const out = new Map<string, FarEnd>();
  const seen = new Set<string>([keyOf(start.a)]);
  let layer: Array<{ ic: Interconnect; a: IcAttachment; via: string[] }> = [{ ...start, via: [] }];
  for (let depth = 0; depth < MAX_DEPTH && layer.length; depth++) {
    const next: typeof layer = [];
    for (const st of layer) {
      const ends = st.ic.endpoints.filter((b) => b !== st.a && far(b)).sort((x, y) => cmpS(keyOf(x), keyOf(y)));
      for (const b of ends) {
        const k = keyOf(b);
        if (seen.has(k)) continue;
        seen.add(k);
        const dev = index.devices.get(b.device);
        const group = dev ? dev.opaqueTransit.find((g) => g.ports.indexOf(b.port) >= 0) : undefined;
        const on: Array<{ ic: Interconnect; a: IcAttachment }> = [];
        let looped = false;
        if (group)
          for (const p of group.ports.slice().sort(cmpS)) {
            if (p === b.port) continue;
            const at = attachmentOf(index, `${b.device}:${p}`);
            if (!at || at.ic.class !== cls || !onward(at.a)) continue;
            // (a pass-through device reached again: a loop, not where it comes from)
            if (seen.has(keyOf(at.a))) looped = true;
            else on.push(at);
          }
        if (!on.length) {
          if (looped) continue;
          if (b.device !== start.a.device && !out.has(k)) out.set(k, { device: b.device, port: b.port, ic: st.ic.id, via: st.via });
          continue;
        }
        for (const at of on) {
          seen.add(keyOf(at.a));
          next.push({ ...at, via: st.via.concat([b.device]) });
        }
      }
    }
    layer = next;
  }
  return Array.from(out.values()).sort((x, y) => cmpS(keyOf(x), keyOf(y)));
}

/** A device's attachments on interconnects of a class (sorted by port). */
function ownAttachments(index: OpaqueIndex, device: string, cls: IcClass): Array<{ ic: Interconnect; a: IcAttachment }> {
  const dev = index.devices.get(device);
  if (!dev) return [];
  const out: Array<{ ic: Interconnect; a: IcAttachment }> = [];
  for (const p of dev.opaquePorts.slice().sort((x, y) => cmpS(x.id, y.id))) {
    const at = attachmentOf(index, `${device}:${p.id}`);
    if (at && at.ic.class === cls) out.push(at);
  }
  return out;
}

const feed = (at: { ic: Interconnect; a: IcAttachment }, ends: FarEnd[]): PortFeed => ({ port: at.a.port, ic: at.ic.id, technology: technologyText(at.ic), ends });

/** "Powered by": for each of its load ports, the supplies feeding it (through PDUs and connection boxes). */
export function poweredBy(index: OpaqueIndex, device: string): PortFeed[] {
  return ownAttachments(index, device, 'power')
    .filter((at) => at.a.role === 'load')
    .map((at) => feed(at, walk(index, at, 'power', (b) => b.role === 'supply', (b) => b.role === 'load')));
}

/** "Supplies": for each of its supply ports, the loads it feeds (through PDUs and connection boxes). */
export function suppliesOf(index: OpaqueIndex, device: string): PortFeed[] {
  return ownAttachments(index, device, 'power')
    .filter((at) => at.a.role === 'supply')
    .map((at) => feed(at, walk(index, at, 'power', (b) => b.role === 'load', (b) => b.role === 'supply')));
}

const isOutput = (a: IcAttachment): boolean => a.role !== 'monitor' && a.data !== 'receive';
const isInput = (a: IcAttachment): boolean => a.role !== 'monitor' && a.data !== 'send';

/**
 * A device's signals: its inputs (with the outputs that drive each), its outputs (with the inputs each
 * drives, and the monitors watching it apart) and its monitor ports (a probe: with the outputs it sees).
 * A port with data: both is an input and an output.
 */
export function signalsOf(index: OpaqueIndex, device: string): { inputs: PortFeed[]; outputs: Array<PortFeed & { monitors: FarEnd[] }>; monitors: PortFeed[] } {
  const own = ownAttachments(index, device, 'signal');
  const inputs = own.filter((at) => isInput(at.a)).map((at) => feed(at, walk(index, at, 'signal', isOutput, isInput)));
  const outputs = own
    .filter((at) => isOutput(at.a))
    .map((at) => ({ ...feed(at, walk(index, at, 'signal', isInput, isOutput)), monitors: walk(index, at, 'signal', (b) => b.role === 'monitor', isOutput) }));
  const monitors = own.filter((at) => at.a.role === 'monitor').map((at) => feed(at, walk(index, at, 'signal', isOutput, isInput)));
  return { inputs, outputs, monitors };
}

/** The devices that power a device, each once (sorted): the supplies of "Powered by". */
export function powerSources(index: OpaqueIndex, device: string): string[] {
  const out = new Set<string>();
  for (const f of poweredBy(index, device)) for (const e of f.ends) out.add(e.device);
  return Array.from(out).sort(cmpS);
}

/** The devices a device powers, each once (sorted): the loads of "Supplies". */
export function powerLoads(index: OpaqueIndex, device: string): string[] {
  const out = new Set<string>();
  for (const f of suppliesOf(index, device)) for (const e of f.ends) out.add(e.device);
  return Array.from(out).sort(cmpS);
}
