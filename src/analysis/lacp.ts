/**
 * LACP mode (IEEE 802.1AX Actor_Activity), as the model writes it: the one
 * definition the static checks, the failure analysis and the simulation share.
 * An aggregate is passive when its device's
 * `simulation:` says `lacp_mode: passive` (of all its aggregates).
 * Two passive ends never bundle: neither sends the first LACPDU. A member
 * whose cable ends on a port that is in no aggregate, or in a static one
 * (`lacp: static`), hears no LACPDU and is not bundled either (lacpHeld). A
 * static aggregate runs no LACP: its members carry traffic at once.
 */
import { Interface, Model } from '../model/types';
import { ifaceKey } from '../model/types';
import { capabilities } from '../model/capabilities';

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

/** Does LACP decide whether a member port is bundled: not on a static aggregate, and not towards a cloud, whose ports the model does not describe? */
export function runsLacp(model: Model, agg: Interface, port: string): boolean {
  if (agg.lacpStatic) return false;
  const lid = model.index.ifaceLink.get(ifaceKey(agg.device, port));
  const l = lid ? model.index.links.get(lid) : undefined;
  if (!l) return false;
  const far = model.index.devices.get(l.a.device === agg.device && l.a.iface === port ? l.b.device : l.a.device);
  return !!far && !capabilities(far).externalTransit;
}

/** Why a member of an aggregate hears no LACPDU of a partner ('' when it does, or needs none): both ends passive, or no aggregate that runs LACP at the far end. */
export function memberHeld(model: Model, agg: Interface, port: string): string {
  if (!runsLacp(model, agg, port)) return '';
  const l = model.index.links.get(model.index.ifaceLink.get(ifaceKey(agg.device, port)) as string);
  if (!l) return '';
  const far = l.a.device === agg.device && l.a.iface === port ? l.b : l.a;
  const other = farAggregate(model, agg.device, port);
  const at = far.device + (far.iface !== undefined ? ':' + far.iface : '');
  if (!other) return `${at} is in no aggregate`;
  if (other.lacpStatic) return `${at} is in the static aggregate ${other.id}, which runs no LACP`;
  return passivePair(model, agg, port) ? 'LACP passive on both ends' : '';
}

const HELD = new WeakMap<Model, Map<string, string>>();
/** The member ports LACP never bundles, and the aggregates that have no other (interface key → why): they carry nothing, whatever fails. */
export function lacpHeld(model: Model): Map<string, string> {
  let out = HELD.get(model);
  if (out) return out;
  out = new Map();
  for (const d of model.devices) {
    for (const agg of d.logical) {
      if (agg.type !== 'virtual' || !agg.members.length) continue;
      const cabled = agg.members.filter((m) => model.index.ifaceLink.has(ifaceKey(d.id, m)));
      const why = cabled.map((m) => memberHeld(model, agg, m));
      cabled.forEach((m, k) => why[k] && (out as Map<string, string>).set(ifaceKey(d.id, m), why[k]));
      if (cabled.length && why.every((w) => w !== '')) out.set(ifaceKey(d.id, agg.id), why[0]);
    }
  }
  HELD.set(model, out);
  return out;
}

/** Why an aggregate never forms ('' when a member can be bundled): every cabled member lacks a partner that runs LACP with it. */
export function lacpNeverForms(model: Model, agg: Interface): string {
  return lacpHeld(model).get(ifaceKey(agg.device, agg.id)) || '';
}
