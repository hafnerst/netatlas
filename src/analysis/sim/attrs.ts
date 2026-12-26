/**
 * Which simulation attributes a device of the model has (params.ts
 * deviceParams): what its type is, and what the model gives it (addresses,
 * aggregates, an IPsec relation, an SNMP relation it polls from, its
 * Hypervisor and Container engine services). Pure.
 */
import { capabilities, deviceRoutingRole } from '../../model/capabilities';
import { ipConfigured } from '../../model/ipv6';
import { protocolBase } from '../../model/protocols';
import { Device, Model, Relation, deviceInterfaces, relationDevices } from '../../model/types';
import { DeviceFacts, ParamDef, RelFacts, deviceParams, deviceParamByYaml, relationParams, vlanParams } from './params';

export function deviceFacts(model: Model, d: Device): DeviceFacts {
  const ifs = deviceInterfaces(d);
  const rels = model.relations.filter((r) => relationDevices(r).indexOf(d.id) >= 0);
  const base = (p: string): string => protocolBase(model.protocols, p);
  return {
    id: d.id,
    type: d.type,
    layer3: d.layer3,
    caps: capabilities(d),
    ip: ifs.some((i) => ipConfigured(i)),
    routes: deviceRoutingRole(d) === 'router',
    aggregate: d.logical.some((i) => i.type === 'virtual' && i.members.length > 0),
    ipsec: rels.some((r) => base(r.protocol) === 'ipsec'),
    snmpManager: rels.some((r) => base(r.protocol) === 'snmp' && relationDevices(r)[relationDevices(r).length - 1] === d.id),
    hypervisor: !!d.hypervisor,
    engine: !!d.containerEngine,
    dhcpServer: !!d.netServices && !!d.netServices.dhcp,
    dhcpClient: ifs.some((i) => i.dhcp),
    port: d.interfaces.some((i) => i.type === 'physical'),
  };
}

/** What the applicability of a relation attribute needs: its protocol, and whether it is a load balancer's pool or a server's service. */
export function relFacts(model: Model, r: Relation): RelFacts {
  const caps = relationDevices(r).map((id) => capabilities(model.index.devices.get(id) || { type: '' }));
  const service = r.category === 'service';
  return {
    base: protocolBase(model.protocols, r.protocol),
    lbService: service && caps.some((c) => c.loadBalancing),
    serverService: service && caps.some((c) => c.serviceHost),
  };
}

/** The attributes a relation's Simulation subsection lists. */
export function relationAttributes(model: Model, r: Relation, written: string[] = []): ParamDef[] {
  return withWritten(relationParams(relFacts(model, r)), written);
}

/** The attributes a network's Simulation subsection lists (a network with a VLAN). */
export function vlanAttributes(written: string[] = []): ParamDef[] {
  return withWritten(vlanParams(), written);
}

function withWritten(list: ParamDef[], written: string[]): ParamDef[] {
  for (const y of written) {
    const p = deviceParamByYaml(y);
    if (p && list.indexOf(p) < 0) list.push(p);
  }
  return list;
}

/** The attributes a device's Simulation section lists: those that apply to it, and any it has written although they don't. */
export function deviceAttributes(model: Model, d: Device, written: string[] = []): ParamDef[] {
  const list = deviceParams(deviceFacts(model, d));
  for (const y of written) {
    const p = deviceParamByYaml(y);
    if (p && list.indexOf(p) < 0) list.push(p);
  }
  return list;
}
