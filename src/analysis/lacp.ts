/**
 * LACP mode (IEEE 802.1AX Actor_Activity), as the model writes it: the one
 * definition the static checks, the failure analysis and the simulation share.
 * An aggregate is passive when its device's
 * `simulation:` says `lacp_mode: passive` (of all its aggregates).
 * Two passive ends never bundle: neither sends the first LACPDU.
 */
import { Interface, Model } from '../model/types';
import { ifaceKey } from '../model/types';

/** Is the aggregate configured passive (the default is active)? */
export function lacpPassive(model: Model, agg: Interface): boolean {
  return model.index.devices.get(agg.device)?.simulation?.get('lacp-mode') === 'passive';
}

/** The aggregate at the far end of a member port's cable, when the model has it. */
export function farAggregate(model: Model, device: string, port: string): Interface | undefined {
  const lid = model.index.ifaceLink.get(ifaceKey(device, port));
  const l = lid ? model.index.links.get(lid) : undefined;
  if (!l) return undefined;
  const far = l.a.device === device && l.a.iface === port ? l.b : l.a;
  const d = model.devices.find((x) => x.id === far.device);
  return d && d.logical.find((i) => i.type === 'virtual' && far.iface !== undefined && i.members.indexOf(far.iface) >= 0);
}

/** The far aggregate when both ends of a member's cable are passive (the member never bundles), else undefined. */
export function passivePair(model: Model, agg: Interface, port: string): Interface | undefined {
  if (!lacpPassive(model, agg)) return undefined;
  const far = farAggregate(model, agg.device, port);
  return far && lacpPassive(model, far) ? far : undefined;
}

/** Does the aggregate never form: it has cabled members and every one of them has a passive partner? */
export function lacpNeverForms(model: Model, agg: Interface): boolean {
  const cabled = agg.members.filter((m) => model.index.ifaceLink.has(ifaceKey(agg.device, m)));
  return cabled.length > 0 && cabled.every((m) => !!passivePair(model, agg, m));
}
