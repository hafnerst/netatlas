/**
 * Reads a VPN's configuration parameters (`services.vpn.wireguard`, `services.vpn.ipsec`; model/vpn-params.ts). A wrong value
 * is an error at its key; a value a configuration needs and nobody wrote is a warning there, only while the block is
 * written at all. A secret written as text is an error, is not kept in the model and is never quoted.
 */
import { YMap, YNode } from '../yaml/parse';
import { SCHEMA } from '../yaml/schema';
import { SECRET_REF_HINT, isSecretRef } from '../model/secret-ref';
import { Device, Interface, VpnService } from '../model/types';
import { VPN_BLOCKS, VPN_BLOCK_LABEL, VPN_MAX_PEERS, VPN_MAX_PREFIXES, VpnParam, VpnParams, VpnValues, WIREGUARD_PARAMS, vpnMissing, vpnPeerName, vpnParamSets, vpnPeerParams, vpnTunnelAddress, vpnValueProblem } from '../model/vpn-params';
import { Ctx, Reader, get, isNull } from './reader';
import { parseAddress } from '../model/ip';

function readValues(r: Reader, c: Ctx, m: YMap, path: string, params: readonly VpnParam[]): VpnValues {
  const out: VpnValues = new Map();
  for (const p of params) {
    const n = get(m, p.key);
    if (isNull(n)) continue;
    const node = n as YNode;
    const at = `${path}.${p.key}`;
    if (p.type === 'int') {
      const v = r.int(node, at, p.min as number, p.max as number, p.label.toLowerCase());
      if (v !== undefined) out.set(p.key, v);
      continue;
    }
    if (p.type === 'prefixes') {
      const items = r.list(node, at, true);
      if (items.length > VPN_MAX_PREFIXES) c.error(node, at, `at most ${VPN_MAX_PREFIXES} prefixes, not ${items.length}`);
      const list: string[] = [];
      items.slice(0, VPN_MAX_PREFIXES).forEach((x, k) => {
        const t = r.str(x, `${at}[${k}]`, 64);
        if (t === undefined) return;
        const bad = vpnValueProblem(p, t);
        if (bad) c.error(x, `${at}[${k}]`, bad);
        else list.push(t);
      });
      if (list.length) out.set(p.key, list);
      continue;
    }
    if (node.kind !== 'scalar') {
      c.error(node, at, `${p.key} must be a single value`);
      continue;
    }
    if (p.type === 'secret') {
      const t = r.str(node, at, 300);
      if (t === undefined) continue;
      if (isSecretRef(t)) out.set(p.key, t);
      else c.error(node, at, `${p.key} must be a secret reference (${SECRET_REF_HINT}), never the secret itself: a literal is not stored or exported`);
      continue;
    }
    const t = r.str(node, at, 300);
    if (t === undefined) continue;
    const bad = vpnValueProblem(p, t);
    if (bad) c.error(node, at, bad.charAt(0) === '"' ? bad : `${p.key} ${bad}`);
    else out.set(p.key, t);
  }
  return out;
}

/** The parameter block of a VPN's technology; the other technology's block is an error (delete it). */
export function readVpnParams(r: Reader, c: Ctx, m: YMap, path: string, v: VpnService): void {
  for (const b of VPN_BLOCKS) {
    const n = get(m, b);
    if (isNull(n)) continue;
    const at = `${path}.${b}`;
    if (v.technology !== undefined && v.technology !== b && v.secondTechnology !== b) {
      c.error(n as YNode, at, `"${b}" holds the parameters of ${VPN_BLOCK_LABEL[b]}; this VPN's technology is ${v.technology} — delete it, or name ${b} as its second_technology`);
      continue;
    }
    const bm = r.map(n as YNode, at);
    if (!bm) continue;
    r.keys(bm, b === 'wireguard' ? SCHEMA.vpnWireguard : SCHEMA.vpnIpsec, at);
    const params: VpnParams = { block: b, own: b === 'wireguard' ? readValues(r, c, bm, at, WIREGUARD_PARAMS) : new Map(), peers: [] };
    const items = r.list(get(bm, 'peers'), at + '.peers');
    if (items.length > VPN_MAX_PEERS) c.error(get(bm, 'peers') as YNode, at + '.peers', `at most ${VPN_MAX_PEERS} peers, not ${items.length}`);
    const names = new Set<string>();
    const keys = new Set<string>();
    items.slice(0, VPN_MAX_PEERS).forEach((x, k) => {
      const pp = `${at}.peers[${k}]`;
      const pm = r.map(x, pp);
      if (!pm) {
        params.peers.push(new Map());
        return;
      }
      r.keys(pm, b === 'wireguard' ? SCHEMA.vpnWireguardPeer : SCHEMA.vpnIpsecPeer, pp);
      const vals = readValues(r, c, pm, pp, vpnPeerParams(b));
      const name = vals.get('name') as string | undefined;
      if (name !== undefined && names.has(name)) c.error(get(pm, 'name') as YNode, pp + '.name', `two peers are named "${name}"`);
      if (name !== undefined) names.add(name);
      const key = vals.get('public_key') as string | undefined;
      if (key !== undefined && keys.has(key)) c.error(get(pm, 'public_key') as YNode, pp + '.public_key', 'another peer has the same public key: WireGuard knows a peer by its key');
      if (key !== undefined) keys.add(key);
      params.peers.push(vals);
    });
    if (v.secondTechnology === b) v.secondParams = params;
    else v.params = params;
  }
}

/** The checks that need the device's interfaces: what is missing, the tunnels the peers name, addresses written twice. */
export function checkVpnParams(c: Ctx, vm: YMap, path: string, dev: Device, ifaceOf: (id: string) => Interface | undefined): void {
  const v = dev.vpn as VpnService;
  for (const ps of vpnParamSets(v)) checkParamSet(c, vm, path, dev, ps, ifaceOf);
}

function checkParamSet(c: Ctx, vm: YMap, path: string, dev: Device, ps: VpnParams, ifaceOf: (id: string) => Interface | undefined): void {
  const v = dev.vpn as VpnService;
  const at = `${path}.${ps.block}`;
  const bm = get(vm, ps.block) as YMap;
  const list = get(bm, 'peers');
  const peerNode = (k: number): YMap => (list && list.kind === 'seq' && list.items[k] && list.items[k].kind === 'map' ? (list.items[k] as YMap) : bm);
  const nodeOf = (m: YMap, key: string): YNode => (get(m, key) as YNode) || m;
  for (const x of vpnMissing(ps, v.operation, vpnTunnelAddress(dev))) {
    const m = x.peer === undefined ? bm : peerNode(x.peer);
    // a value that is written but wrong has its error already
    if (!isNull(get(m, x.key))) continue;
    c.warn(m, x.peer === undefined ? `${at}.${x.key}` : `${at}.peers[${x.peer}].${x.key}`, `a ${VPN_BLOCK_LABEL[ps.block]} configuration needs ${x.why}`, { key: x.key });
  }
  if (ps.block === 'wireguard') {
    const wg = ps.own.get('tunnel') as string | undefined;
    if (wg !== undefined && v.tunnels.indexOf(wg) < 0) c.error(nodeOf(bm, 'tunnel'), at + '.tunnel', `"${wg}" is none of the VPN's tunnels${v.tunnels.length ? ` (${v.tunnels.join(', ')})` : ''}`);
    else if (wg === undefined && v.secondTechnology !== undefined && v.tunnels.length) c.warn(bm, at + '.tunnel', 'beside IPsec it has to say which of the VPN’s tunnels is the WireGuard interface', { key: 'tunnel' });
    if (wg === undefined && v.secondTechnology === undefined && v.tunnels.length > 1) c.warn(bm, at, `"wireguard" describes one interface, but the VPN has ${v.tunnels.length} tunnels: its key, port and peers are those of one of them`);
    // the interface address is the tunnel interface's own: written twice, the two must agree
    const own = (ps.own.get('address') as string[] | undefined) || [];
    const t = (wg !== undefined ? [wg] : v.tunnels).map(ifaceOf).filter((i): i is Interface => !!i && i.addresses.length > 0);
    if (own.length && t.length === 1) {
      const have = t[0].addresses;
      if (!own.some((a) => have.indexOf(a) >= 0)) c.warn(nodeOf(bm, 'address'), `${at}.address`, `its tunnel interface ${t[0].id} has ${have.join(', ')}: the two addresses differ`);
    }
    // one prefix goes to one peer
    const seen = new Map<string, number>();
    ps.peers.forEach((p, k) => {
      for (const x of (p.get('allowed_ips') as string[] | undefined) || []) {
        const first = seen.get(x);
        if (first !== undefined && first !== k) c.warn(nodeOf(peerNode(k), 'allowed_ips'), `${at}.peers[${k}].allowed_ips`, `${x} is also allowed for ${vpnPeerName(ps.peers[first], first)}: WireGuard routes a prefix to one peer only`);
        else seen.set(x, k);
      }
    });
    return;
  }
  ps.peers.forEach((p, k) => {
    const pp = `${at}.peers[${k}]`;
    const m = peerNode(k);
    const unused = p.get('auth') === 'psk' ? 'certificate' : p.get('auth') === 'certificate' ? 'psk' : '';
    if (unused && p.has(unused)) c.warn(nodeOf(m, unused), `${pp}.${unused}`, `it authenticates by ${p.get('auth') === 'psk' ? 'pre-shared key' : 'certificate'}: "${unused}" is not used`);
    if (p.get('auth') === 'psk') for (const k2 of ['ca', 'revocation']) if (p.has(k2)) c.warn(nodeOf(m, k2), `${pp}.${k2}`, `it authenticates by pre-shared key: "${k2}" is not used`);
    if (p.has('revocation') && !p.has('ca') && p.get('auth') !== 'psk') c.warn(nodeOf(m, 'revocation'), pp + '.revocation', 'without "ca" there is no authority whose list could be asked');
    if (p.get('dpd_interval') === 0) for (const k2 of ['dpd_retries', 'dpd_action']) if (p.has(k2)) c.warn(nodeOf(m, k2), `${pp}.${k2}`, `the dead peer check is off (dpd_interval: 0): "${k2}" is not used`);
    const id = p.get('tunnel') as string | undefined;
    if (id === undefined) return;
    if (v.tunnels.indexOf(id) < 0) {
      c.error(nodeOf(m, 'tunnel'), pp + '.tunnel', `"${id}" is none of the VPN's tunnels${v.tunnels.length ? ` (${v.tunnels.join(', ')})` : ''}`);
      return;
    }
    const i = ifaceOf(id);
    if (!i) return;
    for (const [key, end] of [['local', i.source], ['remote', i.destination]] as const) {
      const w = p.get(key) as string | undefined;
      const a = w === undefined ? null : parseAddress(w);
      const b = end && end.address ? parseAddress(end.address) : null;
      if (a && b && (a.version !== b.version || a.bytes.join() !== b.bytes.join())) c.warn(nodeOf(m, key), `${pp}.${key}`, `the tunnel interface ${id} says ${end!.address}: the two addresses differ`);
    }
  });
}
