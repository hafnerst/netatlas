/**
 * What a device's configuration takes from the fabric around it (device-config.ts writes it): the VNIs of its VLANs and
 * VRFs with their route distinguishers and targets, its MLAG, and which sessions carry EVPN or are watched by BFD.
 */
import { anyVtep, carriesVlan, vniDistinguisher, vniNetworks, vniTarget, vrfVniDevices, vtepOf } from '../model/fabric';
import { deviceNetworks } from '../model/derive';
import { protocolBase } from '../model/protocols';
import { hasService } from '../model/services';
import { Device, Model, Relation, relationDevices } from '../model/types';
import { VrfSettings, vrfSettings } from '../model/vrfs';
import type { DcFinding, DcObj, DcValue } from './device-config';
import { Fact, mlagOf } from './mlag';

const entry = (e: Array<[string, DcValue | undefined]>): DcObj => ({ entries: e.filter((x): x is [string, DcValue] => x[1] !== undefined) });
const list = (l: string[]): string[] | undefined => (l.length ? l : undefined);

/** The VRF rows of a device with what follows from a VNI (model/fabric.ts). */
export function vrfRows(model: Model, dev: Device, names: readonly string[]): DcValue[] {
  return vrfSettings(dev, names, (vni) => ({ rd: vniDistinguisher(dev, vni), target: vniTarget(dev, vni, vrfVniDevices(model, vni)) }))
    .map((v: VrfSettings) => entry([['name', v.name], ['vni', v.vni], ['rd', v.rd], ['import', v.import], ['export', v.export], ['not_stated', list(v.notStated)]]));
}

/** The VNIs of the VLANs a VTEP carries. A VLAN whose networks state different ones takes the one of the networks the device is in. */
export function vniRows(model: Model, dev: Device, vlans: readonly number[], notRep: DcFinding[]): DcValue[] {
  if (!anyVtep(model) || !vtepOf(dev)) return [];
  const mine = new Set(deviceNetworks(model, dev.id));
  const out: DcValue[] = [];
  for (const vlan of vlans) {
    let nets = vniNetworks(model, vlan);
    const several = (): boolean => new Set(nets.map((n) => n.vni)).size > 1;
    if (several()) nets = nets.filter((n) => mine.has(n.id));
    if (!nets.length || several()) {
      if (vniNetworks(model, vlan).length) notRep.push({ what: `vnis.${vlan}`, why: 'the networks with this VLAN state different VNIs, and which of them the device carries is not known: none is exported' });
      continue;
    }
    const vni = nets[0].vni as number;
    const written = Array.from(new Set(nets.map((n) => n.routeTarget).filter((t): t is string => t !== undefined)));
    const missing: string[] = [];
    const rd = vniDistinguisher(dev, vni);
    if (rd === undefined) missing.push('rd');
    let target: string | undefined = written[0];
    if (written.length > 1) {
      notRep.push({ what: `vnis.${vlan}.route_target`, why: 'its networks write different route targets; none is exported' });
      target = undefined;
    } else if (!written.length) {
      const sharers = model.devices.filter((d) => !!vtepOf(d) && model.networks.some((n) => n.vni === vni && n.vlan !== undefined && carriesVlan(model, d, n.vlan)));
      target = vniTarget(dev, vni, sharers);
      if (target === undefined) missing.push('route_target');
    }
    out.push(entry([['vlan', vlan], ['vni', vni], ['rd', rd], ['route_target', target], ['not_stated', list(missing)]]));
  }
  return out;
}

/** A device's MLAG as far as it follows from the model; what does not is reported. */
export function mlagBlock(model: Model, dev: Device, notRep: DcFinding[]): DcObj | undefined {
  const m = mlagOf(model, dev);
  if (!m) return undefined;
  const fact = (key: string, f: Fact): string | undefined => {
    if ('value' in f) return f.value;
    notRep.push({ what: 'mlag.' + key, why: f.why });
    return undefined;
  };
  const peer = fact('peer', m.peer);
  if (peer === undefined) return undefined;
  if (m.domainId === undefined) notRep.push({ what: 'relations.' + m.relation, why: 'the MLAG relation writes no valid domain-id: the file has the pair without its domain' });
  for (const a of m.aggregates) if (a.why !== undefined) notRep.push({ what: `mlag.interfaces.${a.id}`, why: a.why });
  return entry([
    ['domain_id', m.domainId],
    ['peer', peer],
    ['peer_link', fact('peer_link', m.peerLink)],
    ['peer_interface', fact('peer_interface', m.peerInterface)],
    ['peer_address', fact('peer_address', m.peerAddress)],
    ['reload_delay', m.reloadDelay],
    ['interfaces', list(m.aggregates.filter((a) => a.why === undefined).map((a) => a.id))],
  ]);
}

/** Do two relations join a device to the same other device, at the same interfaces where both name one? */
function sameEnds(a: Relation, b: Relation, dev: string): boolean {
  const others = relationDevices(a).filter((d) => d !== dev && relationDevices(b).indexOf(d) >= 0);
  const ifaces = (r: Relation, d: string): string[] => r.endpoints.filter((e) => e.device === d && e.iface !== undefined).map((e) => e.iface as string);
  const fit = (d: string): boolean => {
    const x = ifaces(a, d);
    const y = ifaces(b, d);
    return !x.length || !y.length || x.some((i) => y.indexOf(i) >= 0);
  };
  return fit(dev) && others.some(fit);
}

const ofBase = (model: Model, dev: string, base: string): Relation[] => model.relations.filter((r) => protocolBase(model.protocols, r.protocol) === base && relationDevices(r).indexOf(dev) >= 0);

/** Does a `bfd` relation watch the session of a relation from this device (which has to run BFD)? */
export function bfdOn(model: Model, r: Relation, dev: string): boolean {
  return hasService(model, dev, 'bfd') && ofBase(model, dev, 'bfd').some((b) => sameEnds(r, b, dev));
}

/** Does a BGP session carry EVPN: an `evpn` relation between the same ends? */
export const evpnOn = (model: Model, r: Relation, dev: string): boolean => ofBase(model, dev, 'evpn').some((e) => sameEnds(r, e, dev));

/** Is an `evpn` relation carried by one of the device's BGP sessions (and so written)? */
export const evpnWritten = (model: Model, e: Relation, dev: string): boolean => hasService(model, dev, 'bgp') && ofBase(model, dev, 'bgp').some((r) => sameEnds(r, e, dev));
