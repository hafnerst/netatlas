/**
 * The facts of a data-centre fabric that several places need: which device ends VXLAN tunnels (its VTEP), the network
 * that gives a VLAN its VNI, an interface's VLAN, and the route distinguishers and targets that follow from a VNI. Pure.
 */
import { interfaceVlans } from './derive';
import { Device, Interface, Model, Network, deviceInterfaces } from './types';
import { isRouteTarget } from './vrfs';

export const VNI_MAX = 16777215;

/** The device's VTEP: the virtual interface that names its source loopback (`vtep_source`). */
export function vtepOf(dev: Device): Interface | undefined {
  return dev.logical.find((i) => i.vtepSource !== undefined);
}

export const anyVtep = (model: Model): boolean => model.devices.some((d) => !!vtepOf(d));

/** The VLAN a virtual interface serves (its `vlan`, else the one of the networks its addresses are in), when it is one. */
export function vlanOfInterface(model: Model, i: Interface): number | undefined {
  const v = interfaceVlans(model, i);
  return v.length === 1 ? v[0] : undefined;
}

/** The device's own AS number (its BGP's). */
export function asnOf(dev: Device): number | undefined {
  const s = dev.services.find((x) => x.id === 'bgp');
  const v = s && s.values.get('asn');
  return v !== undefined && /^[0-9]+$/.test(v) ? Number(v) : undefined;
}

/** `<router id>:<vni>`, or undefined: no router ID, or a VNI above 65535, which has no room after an address (RFC 4364, type 1). */
export function vniDistinguisher(dev: Device, vni: number): string | undefined {
  const rid = dev.routerId && dev.routerId.address;
  const t = `${rid}:${vni}`;
  return rid && isRouteTarget(t) ? t : undefined;
}

/**
 * `<asn>:<vni>`, or undefined: no AS number, no room for the VNI after a 4-byte one, or another VTEP of the VNI (`others`)
 * is in another AS. Each leaf would then make up a target of its own, and none would import the other's.
 */
export function vniTarget(dev: Device, vni: number, others: readonly Device[]): string | undefined {
  const asn = asnOf(dev);
  const t = `${asn}:${vni}`;
  return asn !== undefined && isRouteTarget(t) && others.every((d) => asnOf(d) === asn) ? t : undefined;
}

/** The devices with a VTEP that have a VRF of this VNI. */
export function vrfVniDevices(model: Model, vni: number): Device[] {
  return model.devices.filter((d) => !!vtepOf(d) && (d.vrfs || []).some((v) => v.vni === vni));
}

/** Does the device carry a VLAN: on a port or an aggregate, or with a VLAN interface? */
export function carriesVlan(model: Model, dev: Device, vlan: number): boolean {
  return deviceInterfaces(dev).some((i) => i.vlans.some((r) => r.from <= vlan && vlan <= r.to) || vlanOfInterface(model, i) === vlan);
}

/** The networks with a VNI in a VLAN. */
export const vniNetworks = (model: Model, vlan: number): Network[] => model.networks.filter((n) => n.vlan === vlan && n.vni !== undefined);
