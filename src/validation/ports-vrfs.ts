/** Reads an interface's configuration-only keys (`voice_vlan`, `lacp`, `tcp_mss`, `tunnel_mode`, `vtep_source`, `anycast`), `poe_powered` and a device's VRFs (`vrfs`). */
import { YMap, YNode } from '../yaml/parse';
import { SCHEMA } from '../yaml/schema';
import { capabilities } from '../model/capabilities';
import { ipConfigured } from '../model/ipv6';
import { literalSecretIn } from '../model/secret-ref';
import { textProblems } from '../model/settings-catalog';
import { mlagAttrProblem } from '../analysis/mlag';
import { mayBePoePowered } from '../model/poe';
import { protocolBase } from '../model/protocols';
import { Device, Interface, Model, TUNNEL_MODES, TunnelMode, deviceInterfaces } from '../model/types';
import { isVlanInterface, vlanIds } from '../model/derive';
import { vpnTunnelMode } from '../model/vpn-params';
import { VNI_MAX, vtepOf } from '../model/fabric';
import { VRF_LIMITS, VrfConfig, deviceVrfs, isRouteTarget } from '../model/vrfs';
import { Ctx, Reader, get, isNull, suggest } from './reader';
import { entryOf, ifaceEntryOf, under } from './nodes';

/** The keys of one interface, read after its VLANs, members and addresses. */
export function readPortKeys(r: Reader, c: Ctx, im: YMap, path: string, i: Interface, dev: Device): void {
  const node = (k: string): YNode => get(im, k) as YNode;
  const has = (k: string): boolean => !isNull(get(im, k));
  if (has('voice_vlan')) {
    const v = r.vlanId(node('voice_vlan'), path + '.voice_vlan');
    const ids = vlanIds(i.vlans);
    if (i.type !== 'physical' || !capabilities(dev).switchFeatures) c.error(node('voice_vlan'), path + '.voice_vlan', `"voice_vlan" is a switch port's setting (the VLAN its phone tags); "${i.id}" is none — delete it`);
    else if (i.routed) c.error(node('voice_vlan'), path + '.voice_vlan', `"${i.id}" is a routed port: it has no voice VLAN — delete one of the two`);
    else if (v !== undefined && ids.length === 1 && ids[0] === v) c.error(node('voice_vlan'), path + '.voice_vlan', `VLAN ${v} is the access VLAN of "${i.id}": the voice VLAN is another one`);
    else if (v !== undefined) i.voiceVlan = v;
  }
  if (has('tcp_mss')) {
    const n = node('tcp_mss');
    const v = n.kind === 'scalar' && n.value === 'pmtu' ? 'pmtu' : r.int(n, path + '.tcp_mss', 500, 9000, 'TCP segment size (or "pmtu": by the path MTU)');
    if (!ipConfigured(i) && i.type !== 'tunnel') c.error(n, path + '.tcp_mss', `"tcp_mss" limits the TCP connections an interface with an address routes; "${i.id}" has none — delete it`);
    else if (v !== undefined) i.tcpMss = v as number | 'pmtu';
  }
  if (has('lacp')) {
    const t = r.str(node('lacp'), path + '.lacp', 20);
    if (t !== undefined && t !== 'static') c.error(node('lacp'), path + '.lacp', `"${t}" can't be written here: "static" says that the aggregate runs without LACP; LACP itself is an LACP relation or the device's simulation keys lacp_mode and lacp_rate`);
    else if (t !== undefined && i.members.length === 0) c.error(node('lacp'), path + '.lacp', `"lacp" applies to an aggregate: "${i.id}" has no member ports`);
    else if (t !== undefined) i.lacpStatic = true;
  }
  if (has('vtep_source')) {
    const t = r.str(node('vtep_source'), path + '.vtep_source', 100);
    if (i.type !== 'virtual') c.error(node('vtep_source'), path + '.vtep_source', `"vtep_source" makes a virtual interface the device's VTEP; "${i.id}" is a ${i.type} interface — delete it`);
    else if (i.members.length || i.vlan !== undefined || i.vlans.length || ipConfigured(i)) c.error(node('vtep_source'), path + '.vtep_source', `"${i.id}" is the device's VTEP: it has no members, no VLAN and no address of its own; its address is the one of its source loopback`);
    else if (t !== undefined) i.vtepSource = t;
  }
  if (has('poe_powered')) {
    const b = r.bool(node('poe_powered'), path + '.poe_powered');
    if (b && !mayBePoePowered(dev)) c.error(node('poe_powered'), path + '.poe_powered', `"${dev.id}" takes no power over Ethernet: "poe_powered" belongs on the port of the device that the cable powers — delete it`);
    else if (b) i.poePowered = true;
  }
  if (has('anycast')) {
    const b = r.bool(node('anycast'), path + '.anycast');
    if (b === true) i.anycast = true;
  }
  if (has('tunnel_mode')) {
    const t = r.str(node('tunnel_mode'), path + '.tunnel_mode', 20);
    if (i.type !== 'tunnel') c.error(node('tunnel_mode'), path + '.tunnel_mode', `"tunnel_mode" applies to a tunnel interface; "${i.id}" is a ${i.type} interface — delete it`);
    else if (t !== undefined && TUNNEL_MODES.indexOf(t as TunnelMode) < 0) c.error(node('tunnel_mode'), path + '.tunnel_mode', `"${t}" is no tunnel mode: use ${TUNNEL_MODES.join(', ')}${suggest(t, TUNNEL_MODES)}`);
    else if (t !== undefined) i.tunnelMode = t as TunnelMode;
  }
}

export function readVrfs(r: Reader, c: Ctx, m: YMap, dpath: string, dev: Device): void {
  const n = get(m, 'vrfs');
  if (isNull(n)) return;
  const path = dpath + '.vrfs';
  if (!capabilities(dev).ipStack) {
    c.error(n as YNode, path, `"${dev.id}" has no routing table: it has no VRFs — delete "vrfs"`);
    return;
  }
  const items = r.list(n, path);
  if (items.length > VRF_LIMITS.vrfs) c.error(n as YNode, path, `at most ${VRF_LIMITS.vrfs} VRFs, not ${items.length}`);
  const out: VrfConfig[] = [];
  const rds = new Map<string, string>();
  const used = new Set(deviceVrfs(dev));
  const target = (x: YNode, at: string, what: string): string | undefined => {
    const t = r.str(x, at, 40);
    if (t === undefined || isRouteTarget(t)) return t;
    c.error(x, at, `"${t}" is no ${what}: write <asn>:<number> or <IPv4 address>:<number>, e.g. "65001:10"`);
    return undefined;
  };
  items.slice(0, VRF_LIMITS.vrfs).forEach((x, k) => {
    const at = `${path}[${k}]`;
    const vm = r.map(x, at);
    if (!vm) return;
    r.keys(vm, SCHEMA.vrf, at);
    const name = r.reqStr(vm, 'name', at, 100);
    if (name === undefined) return;
    // (the export writes the name, and a generator pastes it: no line break, nothing invisible, no secret; never quoted)
    const bad = textProblems(name, 100).find((p) => p.severity === 'error');
    const why = bad ? bad.message : /["'`\\\u00ad\u200b-\u200d\u2060-\u2064]/.test(name) ? 'may hold no quotes, backslashes or invisible characters' : literalSecretIn(name, 'prose').length ? 'looks like it holds a secret: give it a plain name' : '';
    if (why) {
      c.error(get(vm, 'name') as YNode, at + '.name', `the VRF's name ${why}`);
      return;
    }
    if (out.some((v) => v.name === name)) {
      c.error(get(vm, 'name') as YNode, at + '.name', `the VRF "${name}" is listed twice`);
      return;
    }
    const v: VrfConfig = { name, line: vm.line };
    if (!isNull(get(vm, 'vni'))) {
      const vni = r.int(get(vm, 'vni') as YNode, at + '.vni', 1, VNI_MAX, 'VNI');
      const other = vni === undefined ? undefined : out.find((x) => x.vni === vni);
      if (other) c.error(get(vm, 'vni') as YNode, at + '.vni', `the VRF "${other.name}" has the VNI ${vni} too: each VRF of a device needs its own`);
      else if (vni !== undefined) v.vni = vni;
    }
    if (!isNull(get(vm, 'rd'))) {
      const rd = target(get(vm, 'rd') as YNode, at + '.rd', 'route distinguisher');
      if (rd !== undefined) {
        v.rd = rd;
        const other = rds.get(rd);
        if (other !== undefined) c.error(get(vm, 'rd') as YNode, at + '.rd', `the VRF "${other}" has the route distinguisher ${rd} too: each VRF of a device needs its own`);
        else rds.set(rd, name);
      }
    }
    for (const key of ['import', 'export'] as const) {
      const ln = get(vm, key);
      if (isNull(ln)) continue;
      const list = r.list(ln, `${at}.${key}`, true);
      if (list.length > VRF_LIMITS.targets) c.error(ln as YNode, `${at}.${key}`, `at most ${VRF_LIMITS.targets} route targets, not ${list.length}`);
      const vals = list.slice(0, VRF_LIMITS.targets).map((y, j) => target(y, `${at}.${key}[${j}]`, 'route target')).filter((y): y is string => y !== undefined);
      v[key] = Array.from(new Set(vals));
    }
    if (!used.has(name)) c.warn(get(vm, 'name') as YNode, at + '.name', `no interface and no route of "${dev.id}" is in the VRF "${name}"${suggest(name, used)}`);
    out.push(v);
  });
  if (out.length) dev.vrfs = out;
}

/** A network's VNI and its route target. */
export function readVni(r: Reader, c: Ctx, m: YMap, path: string, vlan: number | undefined): { vni?: number; routeTarget?: string } {
  const out: { vni?: number; routeTarget?: string } = {};
  const n = get(m, 'vni');
  if (!isNull(n)) {
    const vni = r.int(n as YNode, path + '.vni', 1, VNI_MAX, 'VNI');
    if (isNull(get(m, 'vlan'))) c.error(n as YNode, path + '.vni', 'a VNI carries a VLAN between the VTEPs: write the network\'s "vlan" too, or delete the VNI');
    else if (vni !== undefined && vlan !== undefined) out.vni = vni;
  }
  const t = get(m, 'route_target');
  if (!isNull(t)) {
    const v = r.str(t as YNode, path + '.route_target', 40);
    if (v !== undefined && !isRouteTarget(v)) c.error(t as YNode, path + '.route_target', `"${v}" is no route target: write <asn>:<number> or <IPv4 address>:<number>, e.g. "65001:10110"`);
    else if (isNull(n)) c.warn(t as YNode, path + '.route_target', 'without "vni" the network is in no VXLAN: its route target is not used');
    else if (v !== undefined) out.routeTarget = v;
  }
  return out;
}

/** What needs the whole model: a VTEP's loopback, an anycast gateway's VLAN, one VNI used twice, a static aggregate with an LACP relation, a tunnel mode against the VPN, a tunnel's `tunnel_mode` never contradicting it. */
export function checkPortKeys(c: Ctx, model: Model, top: YMap): void {
  for (const d of model.devices) {
    const dm = entryOf(top, 'devices', d.id);
    for (const i of deviceInterfaces(d)) {
      const at = (k: string): YNode => under(ifaceEntryOf(dm, i.id) || dm || top, [k]);
      const path = `devices.${d.id}.interfaces.${i.id}`;
      if (i.lacpStatic) {
        const r = model.relations.find((x) => protocolBase(model.protocols, x.protocol) === 'lacp' && x.endpoints.some((e) => e.device === d.id && e.iface !== undefined && (e.iface === i.id || i.members.indexOf(e.iface) >= 0)));
        if (r) c.error(at('lacp'), path + '.lacp', `"${i.id}" is static here, but the LACP relation "${r.id}" names it: delete one of them`);
      }
      if (i.vtepSource !== undefined) {
        const lo = deviceInterfaces(d).find((x) => x.id === i.vtepSource);
        const first = vtepOf(d);
        if (!lo) c.error(at('vtep_source'), path + '.vtep_source', `"${d.id}" has no interface "${i.vtepSource}"${suggest(i.vtepSource, d.logical.filter((x) => x.type === 'loopback').map((x) => x.id))}`);
        else if (lo.type !== 'loopback') c.error(at('vtep_source'), path + '.vtep_source', `"${i.vtepSource}" is no loopback: a VTEP's tunnels start from one, which stays up whichever cable fails`);
        else if (!lo.addresses.length) c.warn(at('vtep_source'), path + '.vtep_source', `the loopback "${lo.id}" has no address: the VTEP has none either`);
        if (first && first !== i) c.error(at('vtep_source'), path + '.vtep_source', `"${first.id}" is the VTEP of "${d.id}" already: a device has one`);
      }
      if (i.anycast && !(isVlanInterface(model, i) && i.addresses.length)) c.error(at('anycast'), path + '.anycast', `"anycast" says that every device of the fabric has this gateway address: it needs a VLAN interface with an address, and "${i.id}" is none — delete it`);
      const by = i.type === 'tunnel' ? vpnTunnelMode(d, i.id) : '';
      if (i.tunnelMode !== undefined && by !== '' && by !== i.tunnelMode) c.error(at('tunnel_mode'), path + '.tunnel_mode', `by the device's VPN "${i.id}" is ${by === 'ipsec' ? 'an IPsec tunnel' : 'the WireGuard interface'}, not ${i.tunnelMode}: delete "tunnel_mode", or take the tunnel out of the VPN`);
    }
  }
  for (const r of model.relations) {
    if (protocolBase(model.protocols, r.protocol) !== 'mlag') continue;
    for (const [k, v] of r.attrs) {
      const key = k.split('.')[0];
      const why = mlagAttrProblem(key, v);
      if (why) c.warn(under(entryOf(top, 'relations', r.id) || top, ['attrs', key]), `relations.${r.id}.attrs.${key}`, `${why}: it is not exported`);
    }
  }
  // a Layer 2 VNI (a network's) and a Layer 3 VNI (a VRF's) are never the same
  for (const d of model.devices) for (const v of d.vrfs || []) {
    const n = v.vni === undefined ? undefined : model.networks.find((x) => x.vni === v.vni);
    if (n) c.error(under(entryOf(entryOf(top, 'devices', d.id), 'vrfs', v.name, 'name') || top, ['vni']), `devices.${d.id}.vrfs.${v.name}.vni`, `the network "${n.id}" has the VNI ${v.vni} too: a VRF is routed with a VNI of its own`);
  }
}
