/**
 * Whether the written settings of a tunnel's two ends can agree (`services.vpn`: `ipsec.peers`, `wireguard`): one rule for the
 * check `vpn-peer-mismatch`, the path trace and the simulation's key exchange.
 *
 * Compared, never computed, and only what both ends write: a setting that one end leaves open refuses nothing. The two uses a
 * key has by the format count as written (`encryption` is the data's cipher too, unless `esp_encryption` says otherwise). Not
 * compared, because the model can't tell: keys and certificates (two references may name one secret), lifetimes and dead peer
 * detection (not negotiated), and a peer that the settings don't tie to the other end. No text quotes a reference, a key or an
 * identity. Pure.
 */
import { parseAddress, parsePrefix } from '../model/ip';
import { protocolBase } from '../model/protocols';
import { Device, Model, Relation, relationDevices } from '../model/types';
import { VpnBlock, VpnValues, isAead, vpnParamSets, vpnPeerParams } from '../model/vpn-params';
import { formatAddr, networkOf, prefixesOverlap } from './ipmath';
import { natOf } from './nat';
import { relationProfile } from './relation-profile';
import { addressSet, ipsecPeersFor } from './tunnel-opener';

/** What the ends don't agree on: when it shows, the answer IKE gives, the words, and the form fields that hold it. */
export interface TunnelMismatch {
  /**
   * `init`: the first exchange fails; `auth`: the second one; `rekey`: the tunnel comes up and fails when its traffic keys are
   * renewed (IKEv2 makes the first ones without the PFS group, RFC 7296 §1.2); `reach`: no end sends to the other's port.
   */
  when: 'init' | 'auth' | 'rekey' | 'reach';
  /** IKE's answer (RFC 7296 §3.10.1); '' without IKE */
  notify: string;
  text: string;
  at: Array<{ device: string; field: string }>;
}

/** More combinations of peers than this: the settings don't say which two belong together. */
const MAX_COMBINATIONS = 64;

interface End {
  dev: string;
  p: VpnValues;
  /** its place in the device's list */
  k: number;
}

const field = (b: VpnBlock, k: number, key: string): string => `services.vpn.${b}.peers[${k}].${key}`;
const str = (p: VpnValues, key: string): string | undefined => (typeof p.get(key) === 'string' ? String(p.get(key)) : undefined);
const label = (key: string, v: string): string => {
  const d = vpnPeerParams('ipsec').find((x) => x.key === key);
  const o = d && (d.options || []).find((x) => x.id === v);
  return (o ? o.label : v).replace(' (legacy)', '').replace(', legacy', '');
};

/** An IKE identity in one spelling, and its kind (an address, a certificate's subject, a name). */
function identity(t: string): { kind: 'address' | 'subject' | 'name'; text: string } {
  const a = parseAddress(t);
  if (a) return { kind: 'address', text: formatAddr(a) };
  if (t.indexOf('=') < 0) return { kind: 'name', text: t.toLowerCase() };
  // (a subject is written in either order, and tools differ in spaces and in E / emailAddress)
  const parts = t.split(',').map((x) => {
    const at = x.indexOf('=');
    const type = x.slice(0, at).trim().toLowerCase();
    return `${type === 'emailaddress' ? 'e' : type}=${x.slice(at + 1).trim().toLowerCase()}`;
  });
  return { kind: 'subject', text: parts.sort().join(',') };
}

/** The cipher and the integrity algorithm of the traffic: its own, else the key exchange's. */
function dataCipher(p: VpnValues): { enc?: string; encKey: string; int?: string; intKey: string } {
  const own = str(p, 'esp_encryption');
  const int = str(p, 'esp_integrity');
  // (a data cipher of its own needs an integrity of its own: the key exchange's is not meant)
  return { enc: own || str(p, 'encryption'), encKey: own ? 'esp_encryption' : 'encryption', int: int || (own ? undefined : str(p, 'integrity')), intKey: int ? 'esp_integrity' : 'integrity' };
}

/** What two IPsec peers don't agree on, in the order in which their exchange finds it. */
function ipsecMismatches(x: End, y: End): TunnelMismatch[] {
  const out: TunnelMismatch[] = [];
  const add = (when: TunnelMismatch['when'], notify: string, text: string, kx: string, ky: string): void => {
    out.push({ when, notify, text, at: [{ device: x.dev, field: field('ipsec', x.k, kx) }, { device: y.dev, field: field('ipsec', y.k, ky) }] });
  };
  const differ = (when: TunnelMismatch['when'], notify: string, what: string, vx: string | undefined, vy: string | undefined, kx: string, ky = kx): boolean => {
    if (vx === undefined || vy === undefined || vx === vy) return false;
    add(when, notify, `${what} ${label(kx, vx)} on ${x.dev}, ${label(ky, vy)} on ${y.dev}`, kx, ky);
    return true;
  };
  const same = (when: TunnelMismatch['when'], notify: string, what: string, key: string): boolean => differ(when, notify, what, str(x.p, key), str(y.p, key), key);
  same('init', 'INVALID_MAJOR_VERSION', 'the key exchange is', 'ike_version');
  const cipher = same('init', 'NO_PROPOSAL_CHOSEN', 'the key exchange’s encryption is', 'encryption');
  if (!cipher) same('init', 'NO_PROPOSAL_CHOSEN', 'the key exchange’s integrity is', 'integrity');
  same('init', 'NO_PROPOSAL_CHOSEN', 'the DH group is', 'dh_group');
  same('auth', 'AUTHENTICATION_FAILED', 'the authentication is', 'auth');
  const cert = str(x.p, 'auth') === 'certificate' || str(y.p, 'auth') === 'certificate';
  for (const [me, peer, swap] of [[x, y, false], [y, x, true]] as Array<[End, End, boolean]>) {
    const wants = str(me.p, 'remote_id');
    const says = str(peer.p, 'local_id');
    if (wants === undefined || says === undefined) continue;
    const [a, b] = [identity(wants), identity(says)];
    // (a device may look for the expected name in another field of the certificate)
    if (a.text === b.text || (cert && a.kind !== b.kind)) continue;
    add('auth', 'AUTHENTICATION_FAILED', `${me.dev} expects another identity (remote_id) than ${peer.dev} gives (local_id)`, swap ? 'local_id' : 'remote_id', swap ? 'remote_id' : 'local_id');
  }
  const [dx, dy] = [dataCipher(x.p), dataCipher(y.p)];
  // (both from `encryption`: said above)
  const both = dx.encKey === 'encryption' && dy.encKey === 'encryption';
  if (!both && differ('auth', 'NO_PROPOSAL_CHOSEN', 'the data’s encryption is', dx.enc, dy.enc, dx.encKey, dy.encKey)) {
    // (one cause is enough)
  } else if (dx.enc !== undefined && dx.enc === dy.enc && !isAead(dx.enc) && (dx.intKey !== 'integrity' || dy.intKey !== 'integrity')) differ('auth', 'NO_PROPOSAL_CHOSEN', 'the data’s integrity is', dx.int, dy.int, dx.intKey, dy.intKey);
  for (const [me, peer, swap] of [[x, y, false], [y, x, true]] as Array<[End, End, boolean]>) {
    const nets = (e: End, key: string) => ((e.p.get(key) as string[] | undefined) || []).map((t) => parsePrefix(t)).filter((n) => !!n).map((n) => networkOf(n!));
    const [mine, theirs] = [nets(me, 'local_subnets'), nets(peer, 'remote_subnets')];
    if (!mine.length || !theirs.length || mine.some((m) => theirs.some((t) => m.version === t.version && prefixesOverlap(m, t)))) continue;
    add('auth', 'TS_UNACCEPTABLE', `the local subnets of ${me.dev} and the remote subnets ${peer.dev} names for it have no address in common`, swap ? 'remote_subnets' : 'local_subnets', swap ? 'local_subnets' : 'remote_subnets');
  }
  // (IKEv1 agrees on the group in the exchange that opens the tunnel)
  const v1 = str(x.p, 'ike_version') === '1' && str(y.p, 'ike_version') === '1';
  same(v1 ? 'auth' : 'rekey', 'NO_PROPOSAL_CHOSEN', 'the PFS group is', 'pfs');
  return out;
}

/** The addresses that stand for their holder and nobody else: those of devices that translate nothing. */
const PLAIN = new WeakMap<Model, Set<string>>();
function plainAddresses(model: Model): Set<string> {
  let s = PLAIN.get(model);
  if (!s) {
    s = new Set();
    for (const d of model.devices) if (!natOf(model, d.id)) for (const a of addressSet(d)) s.add(a);
    PLAIN.set(model, s);
  }
  return s;
}

/** WireGuard: the endpoints each end writes for the other must name the port the other listens on; one that does is enough. */
function wireguardMismatch(model: Model, r: Relation, a: Device, b: Device): TunnelMismatch[] {
  const set = (d: Device) => {
    const s = d.vpn ? vpnParamSets(d.vpn).find((v) => v.block === 'wireguard') : undefined;
    const own = s && s.own.get('tunnel');
    return s && (own === undefined || r.endpoints.some((e) => e.device === d.id && e.iface === own)) ? s : undefined;
  };
  const [sa, sb] = [set(a), set(b)];
  if (!sa || !sb) return [];
  // how one end can open the tunnel: at a wrong port, not at all (every endpoint it writes is another device's), or maybe
  const way = (from: NonNullable<typeof sa>, to: Device, port: unknown): { k: number; port: number } | 'waits' | 'open' => {
    const theirs = addressSet(to);
    let wrong: { k: number; port: number } | undefined;
    for (let k = 0; k < from.peers.length; k++) {
      const t = str(from.peers[k], 'endpoint');
      if (t === undefined) continue;
      const at = t.lastIndexOf(':');
      const host = parseAddress(t.slice(0, at).replace(/^\[/, '').replace(/\]$/, ''));
      if (!host) return 'open';
      const h = formatAddr(host);
      if (!theirs.has(h)) {
        if (!plainAddresses(model).has(h)) return 'open';
        continue;
      }
      if (typeof port !== 'number' || Number(t.slice(at + 1)) === port) return 'open';
      wrong = wrong || { k, port: Number(t.slice(at + 1)) };
    }
    return wrong || 'waits';
  };
  const ab = way(sa, b, sb.own.get('listen_port'));
  const ba = way(sb, a, sa.own.get('listen_port'));
  if (ab === 'open' || ba === 'open' || (ab === 'waits' && ba === 'waits')) return [];
  const say = (x: Device, w: typeof ab, y: Device, port: unknown): string => (typeof w === 'object' ? `${x.id} sends to UDP ${w.port} of ${y.id}, which listens on ${port}` : `${x.id} has no endpoint for ${y.id}`);
  const at = ([[a, ab], [b, ba]] as Array<[Device, typeof ab]>).flatMap(([d, w]) => (typeof w === 'object' ? [{ device: d.id, field: field('wireguard', w.k, 'endpoint') }] : []));
  return [{ when: 'reach', notify: '', text: `${say(a, ab, b, sb.own.get('listen_port'))}, and ${say(b, ba, a, sa.own.get('listen_port'))}`, at }];
}

const KNOWN = new WeakMap<Model, Map<string, TunnelMismatch[]>>();

/** What the written settings of two ends of a tunnel don't agree on ([]: nothing, or nothing that both write). */
export function tunnelMismatches(model: Model, r: Relation, dev: string, other: string): TunnelMismatch[] {
  const devs = relationDevices(r);
  // (the same words whichever end asks)
  const [a, b] = devs.indexOf(dev) <= devs.indexOf(other) ? [dev, other] : [other, dev];
  let known = KNOWN.get(model);
  if (!known) KNOWN.set(model, (known = new Map()));
  const key = [r.id, a, b].join('\n');
  const was = known.get(key);
  if (was) return was;
  const [x, y] = [model.index.devices.get(a), model.index.devices.get(b)];
  let out: TunnelMismatch[] = [];
  if (x && y && x.vpn && y.vpn && x !== y) {
    if (relationProfile(model, r).behaviour === 'ike') {
      const ends = (d: Device, o: Device): End[] => ipsecPeersFor(d, r, o, devs.length > 2).map(({ p, k }) => ({ dev: d.id, p, k }));
      const [px, py] = [ends(x, y), ends(y, x)];
      if (px.length * py.length <= MAX_COMBINATIONS) {
        // several peers for one end: two that agree are enough
        const all = px.flatMap((e) => py.map((f) => ipsecMismatches(e, f)));
        out = all.find((l) => l.every((m) => m.when === 'rekey')) || all[0] || [];
      }
    } else if (protocolBase(model.protocols, r.protocol) === 'wireguard') out = wireguardMismatch(model, r, x, y);
  }
  known.set(key, out);
  return out;
}

/** Why the tunnel between two ends does not come up by their written settings; null: they refuse nothing. */
export const tunnelRefusal = (model: Model, r: Relation, dev: string, other: string): TunnelMismatch | null => tunnelMismatches(model, r, dev, other).find((m) => m.when !== 'rekey') || null;

/** Why the traffic keys of a tunnel that came up can't be renewed; null: they can. */
export const rekeyRefusal = (model: Model, r: Relation, dev: string, other: string): TunnelMismatch | null => tunnelMismatches(model, r, dev, other).find((m) => m.when === 'rekey') || null;

/** The pairs of a tunnel's ends whose settings can be compared: its two ends, or in a relation of several, the peers named by address. */
export function comparablePairs(model: Model, r: Relation): Array<[string, string]> {
  const devs = relationDevices(r).filter((d) => {
    const x = model.index.devices.get(d);
    return !!x && !!x.vpn;
  });
  if (relationDevices(r).length === 2) return devs.length === 2 ? [[devs[0], devs[1]]] : [];
  const holder = new Map<string, string | null>();
  for (const d of devs) for (const a of addressSet(model.index.devices.get(d)!)) holder.set(a, holder.has(a) ? null : d);
  const rank = new Map(devs.map((d, k) => [d, k] as [string, number]));
  const out = new Map<string, [string, string]>();
  for (const d of devs)
    for (const s of vpnParamSets(model.index.devices.get(d)!.vpn!))
      for (const p of s.peers) {
        const t = str(p, s.block === 'ipsec' ? 'remote' : 'endpoint');
        const a = t === undefined ? null : parseAddress(s.block === 'ipsec' ? t : t.slice(0, t.lastIndexOf(':')).replace(/^\[/, '').replace(/\]$/, ''));
        const o = a ? holder.get(formatAddr(a)) : null;
        if (!o || o === d) continue;
        const pair: [string, string] = rank.get(d)! < rank.get(o)! ? [d, o] : [o, d];
        out.set(pair.join('\n'), pair);
      }
  return Array.from(out.values()).sort((x, y) => rank.get(x[0])! - rank.get(y[0])! || rank.get(x[1])! - rank.get(y[1])!);
}
