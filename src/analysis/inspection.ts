/**
 * An IDS/IPS's Inspection (services.inspection.block): the protocols and
 * ports it blocks inline or alerts on passively. One matching for the
 * simulation (a frame crossing the device) and the static analysis (the
 * service of a trace), so the two cannot disagree. Pure.
 */
import { Model } from '../model/types';
import { parsePorts, portsMatch } from './sim/params';

/** The block list of a device's Inspection, as written ("tcp/23", "udp/161", "icmp"); empty when it has none. */
export function inspectionList(model: Model, dev: string): string[] {
  const d = model.index.devices.get(dev);
  const ins = d && d.appServices ? d.appServices.get('inspection') : undefined;
  // ("none" is how an empty list is written)
  return ins && Array.isArray(ins.values.block) ? (ins.values.block as string[]).filter((b) => String(b).trim().toLowerCase() !== 'none') : [];
}

/**
 * The entry of a device's block list that a packet matches ("tcp/23"), else null. Only TCP, UDP and ICMP are
 * matched, by protocol and destination port (ICMP: any); anything else passes.
 */
export function inspectionBlock(model: Model, dev: string, proto: string, dport: number | undefined): string | null {
  if (proto !== 'tcp' && proto !== 'udp' && proto !== 'icmp') return null;
  for (const b of inspectionList(model, dev)) {
    const r = parsePorts(b);
    if ('list' in r && portsMatch(r.list, proto, proto === 'icmp' ? 0 : (dport as number))) return b;
  }
  return null;
}
