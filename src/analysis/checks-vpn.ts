/**
 * Consistency checks of the IPsec peers and of the filter and NAT rows around them (`services.vpn.ipsec`,
 * `communication_matrix`, `nat_rules`): where a tunnel, a row or an exemption lets in or out more than it looks like.
 * What nobody stated is quiet, except where a stated value depends on it (a CA without a word on revocation). No
 * message quotes a reference, a key or an identity.
 *
 *   vpn-pfs-off              perfect forward secrecy is switched off;
 *   vpn-cert-any-peer        a certificate peer with a CA and no peer identity: every certificate of the CA is accepted;
 *   vpn-cert-no-revocation   a certificate peer with a CA, and revocation off or not stated;
 *   vpn-psk-identity-open    IKEv1 with a pre-shared key and a name as identity (aggressive mode);
 *   vpn-peer-mismatch        the settings two ends of a tunnel write can't agree (tunnel-settings.ts);
 *   ipsec-row-wide           a permit row for what came through a tunnel, for sources the tunnel is not for;
 *   ipsec-row-clear-text     a permit row for a peer's networks that clear text matches as well (a hint);
 *   nat-exempt-wide          a NAT exemption that also holds for destinations on the internet;
 *   nat-exempt-unfiltered    a NAT exemption into a tunnel, which a row for every destination then permits.
 */
import { IpPrefix, parseAddress, parsePrefix } from '../model/ip';
import { LOCAL_KINDS, PolicyRule } from '../model/net-policy';
import { Device, Model, deviceInterfaces } from '../model/types';
import { VpnValues, vpnParamSets, vpnPeerName } from '../model/vpn-params';
import type { CheckDef } from './checks';
import { compareAddr, networkOf, prefixCovers, prefixesOverlap } from './ipmath';
import { NatRule, natOf } from './nat';
import { policyKind } from './policy';
import { ikeOpener, respondField } from './tunnel-opener';
import { comparablePairs, tunnelMismatches } from './tunnel-settings';
import { relationProfile } from './relation-profile';

type Emit = Parameters<CheckDef['run']>[1];

interface Peer {
  p: VpnValues;
  k: number;
  name: string;
}

/** The IPsec peers of a device, whichever of its two technologies IPsec is. */
function ipsecPeers(d: Device): Peer[] {
  const set = d.vpn ? vpnParamSets(d.vpn).find((s) => s.block === 'ipsec') : undefined;
  return set ? set.peers.map((p, k) => ({ p, k, name: vpnPeerName(p, k) })) : [];
}

const nets = (l: readonly string[]): IpPrefix[] => l.map((t) => parsePrefix(t)).filter((x): x is IpPrefix => !!x).map(networkOf);
const prefixes = (p: VpnValues, key: string): IpPrefix[] => nets((p.get(key) as string[] | undefined) || []);
const same = (a: IpPrefix, b: IpPrefix): boolean => a.version === b.version;
const covered = (x: IpPrefix, by: readonly IpPrefix[]): boolean => by.some((o) => same(o, x) && prefixCovers(o, x));
/** Do two lists of prefixes meet ([]: every address)? */
const meet = (a: readonly IpPrefix[], b: readonly IpPrefix[]): boolean => !a.length || !b.length || a.some((x) => b.some((y) => same(x, y) && prefixesOverlap(x, y)));

/** Address space that is no destination on the internet: private use, shared, link-local, unique local. */
const INTERNAL = nets(['10.0.0.0/8', '172.16.0.0/12', '192.168.0.0/16', '100.64.0.0/10', '169.254.0.0/16', 'fc00::/7', 'fe80::/10']);

const permits = (r: PolicyRule): boolean => r.action === 'ACCEPT' || r.action === 'ACCEPT_LOG' || r.action === 'INSPECT';

/** The kind of the group a row belongs to (undefined: none, or a group without a kind). */
const groupKind = (d: Device, r: PolicyRule): string | undefined => {
  const g = d.policy && r.group !== undefined ? d.policy.filterGroups.find((x) => x.name === r.group) : undefined;
  return g ? g.kind : undefined;
};

/** Does a row's place hold an interface (its id, its zone, ANY, or a place nobody wrote)? */
const placeHas = (d: Device, place: string | undefined, iface: string): boolean => place === undefined || place === 'ANY' || place === iface || (!!d.policy && d.policy.zones.some((z) => z.name === place && z.interfaces.indexOf(iface) >= 0));

/** The interface that has an address, or undefined. */
function holderOf(d: Device, address: unknown): string | undefined {
  const a = typeof address === 'string' ? parseAddress(address) : null;
  if (!a) return undefined;
  const i = deviceInterfaces(d).find((x) => x.addresses.some((t) => {
    const b = parseAddress(t.split('/')[0]);
    return !!b && b.version === a.version && compareAddr(a, b) === 0;
  }));
  return i && i.id;
}

function peerCheck(id: string, severity: CheckDef['severity'], title: string, reads: string, key: string, what: (p: VpnValues, d: Device) => string): CheckDef {
  return {
    id,
    severity,
    title,
    reads,
    run(model, emit) {
      for (const d of model.devices)
        for (const { p, k, name } of ipsecPeers(d)) {
          const text = what(p, d);
          if (text) emit({ message: `${d.id}: the VPN's ${name} ${text}`, refs: [`device:${d.id}`], at: { ref: `device:${d.id}`, field: `services.vpn.ipsec.peers[${k}].${key}` } });
        }
    },
  };
}

const rowAt = (d: Device, kind: 'communication_matrix' | 'nat_rules', k: number, column: string): { refs: string[]; at: { ref: string; field: string } } => ({ refs: [`device:${d.id}`], at: { ref: `device:${d.id}`, field: `${kind}.${k}.${column}` } });

/** The devices whose policy decides, with their rows. */
function eachRule(model: Model, f: (d: Device, r: PolicyRule, k: number) => void): void {
  for (const d of model.devices) if (d.policy && policyKind(model, d) === 'explicit') d.policy.rules.forEach((r, k) => f(d, r, k));
}

/** The NAT exemptions of a device whose NAT is on. */
function eachExemption(model: Model, f: (d: Device, r: NatRule, k: number, rules: NatRule[]) => void): void {
  for (const d of model.devices) {
    const nat = natOf(model, d.id);
    if (!nat || nat.state !== 'on') continue;
    nat.rules.forEach((r, k) => {
      if (r.type === 'NO_NAT' && !r.gaps.length) f(d, r, k, nat.rules);
    });
  }
}

const rowName = (id: string, k: number): string => id || `row ${k + 1}`;

/**
 * The first row that lets an exempted traffic pass without naming where it goes: null when a row that names the
 * destination (either way) or denies everything comes first, or no row permits it.
 */
function permittedUnnamed(d: Device, x: NatRule, dst: readonly IpPrefix[]): number | null {
  const rules = d.policy ? d.policy.rules : [];
  for (let k = 0; k < rules.length; k++) {
    const r = rules[k];
    const kind = groupKind(d, r);
    if (kind !== undefined && LOCAL_KINDS.some((l) => l === kind)) continue;
    if (x.iface !== undefined && !placeHas(d, r.ingress, x.iface)) continue;
    if (r.src === undefined || r.dst === undefined || r.gaps.length) return null;
    if (r.src !== 'any' && !meet([networkOf(r.src)], x.srcNets || [])) continue;
    if (r.dst !== 'any') {
      if (meet([networkOf(r.dst)], dst)) return null;
      continue;
    }
    if (permits(r)) return k;
    if (r.action !== 'LOG_ONLY' && r.ptype === 'IPV4') return null;
  }
  return null;
}

export const VPN_CHECKS: CheckDef[] = [
  peerCheck('vpn-pfs-off', 'warning', 'IPsec without perfect forward secrecy', 'services.vpn.ipsec.peers: pfs', 'pfs', (p) => (p.get('pfs') === 'off' ? 'has perfect forward secrecy switched off: one stolen key opens every recorded session that was derived from it' : '')),
  peerCheck('vpn-cert-any-peer', 'warning', 'A certificate peer whose identity is not stated', 'services.vpn: operation; ipsec.peers: auth, ca, remote_id', 'remote_id', (p, d) =>
    // (remote-access clients are meant to be anyone with a certificate of the CA)
    p.get('auth') === 'certificate' && p.has('ca') && !p.has('remote_id') && d.vpn!.operation !== 'remote_access' ? 'names a CA and no peer identity: any certificate of that CA is accepted as this peer' : '',
  ),
  peerCheck('vpn-cert-no-revocation', 'warning', 'A certificate peer without a revocation check', 'services.vpn.ipsec.peers: auth, ca, revocation', 'revocation', (p) => {
    const r = p.get('revocation');
    if (p.get('auth') !== 'certificate' || !p.has('ca') || (r !== undefined && r !== 'off')) return '';
    return `${r === 'off' ? 'has the revocation check of certificates switched off' : 'authenticates by certificate and does not state how revoked ones are found'}: a stolen certificate is accepted until it expires`;
  }),
  peerCheck('vpn-psk-identity-open', 'warning', 'IKEv1 with a pre-shared key and a name as identity', 'services.vpn.ipsec.peers: ike_version, auth, local_id, remote_id', 'ike_version', (p) =>
    p.get('ike_version') === '1' && p.get('auth') === 'psk' && ['local_id', 'remote_id'].some((k) => p.has(k) && !parseAddress(String(p.get(k)))) ? 'uses IKEv1 with a pre-shared key and an identity that is no address. That needs aggressive mode, which sends the identity in clear text and lets a listener guess the key offline' : '',
  ),
  {
    id: 'vpn-peer-mismatch',
    severity: 'warning',
    title: 'The two ends of a tunnel have settings that don’t agree',
    reads: 'tunnel relations (IPsec, WireGuard): endpoints; services.vpn.ipsec.peers: ike_version, encryption, integrity, dh_group, esp_encryption, esp_integrity, pfs, auth, local_id, remote_id, local_subnets, remote_subnets, initiate; services.vpn.wireguard: listen_port, peers.endpoint',
    run(model: Model, emit: Emit) {
      for (const r of model.relations) {
        if (r.category !== 'tunnel' && r.category !== 'overlay') continue;
        const ike = relationProfile(model, r).behaviour === 'ike';
        for (const [a, b] of comparablePairs(model, r)) {
          const refs = [`relation:${r.id}`, `device:${a}`, `device:${b}`];
          for (const m of tunnelMismatches(model, r, a, b))
            emit({ message: `tunnel ${r.id}: ${m.text}${m.when === 'rekey' ? ': the tunnel comes up, and ends when its traffic keys are to be renewed' : ': the tunnel does not come up'}`, refs, at: { ref: `device:${m.at[0].device}`, field: m.at[0].field } });
          if (ike && ikeOpener(model, r, a, b) === null) emit({ message: `tunnel ${r.id}: ${a} and ${b} both wait for the other to start the connection (initiate: respond): the tunnel does not come up`, refs, at: { ref: `device:${a}`, field: respondField(model, r, a, b) || 'services.vpn' } });
        }
      }
    },
  },
  {
    id: 'ipsec-row-wide',
    severity: 'warning',
    title: 'A row permits sources that a tunnel is not for',
    reads: 'communication_matrix: ingress (ipsec:<peer>), s-ip, action; services.vpn.ipsec.peers: tunnel, remote_subnets',
    run(model: Model, emit: Emit) {
      eachRule(model, (d, r, k) => {
        if (!permits(r) || r.src === undefined || r.ingress === undefined || r.ingress.slice(0, 6) !== 'ipsec:') return;
        const name = r.ingress.slice(6);
        const peer = ipsecPeers(d).find((x) => x.p.get('name') === name);
        // (without a tunnel interface, the peer's subnets decide what its tunnel carries)
        if (!peer || !peer.p.has('tunnel')) return;
        const far = prefixes(peer.p, 'remote_subnets');
        if (r.src !== 'any' && (!far.length || covered(networkOf(r.src), far))) return;
        emit({ message: `${d.id} ${rowName(r.id, k)}: permits ${r.src === 'any' ? 'every source' : 'sources outside the remote subnets'} that comes through ${name}: the far end can send with an address of your own networks`, ...rowAt(d, 'communication_matrix', k, 's-ip') });
      });
    },
  },
  {
    id: 'ipsec-row-clear-text',
    severity: 'info',
    title: 'A row for the networks behind an IPsec peer that clear text matches as well',
    reads: 'communication_matrix: ingress, egress, dir, s-ip, d-ip, action; services.vpn.ipsec.peers: tunnel, local, remote_subnets',
    run(model: Model, emit: Emit) {
      eachRule(model, (d, r, k) => {
        if (!permits(r) || groupKind(d, r) === 'output') return;
        const ways: Array<[IpPrefix | 'any' | undefined, string | undefined, string, string]> = [[r.src, r.ingress, 's-ip', 'ingress']];
        if (r.dir === 'BI') ways.push([r.dst, r.egress, 'd-ip', 'egress']);
        for (const { p, name } of ipsecPeers(d)) {
          if (p.has('tunnel')) continue;
          const wan = holderOf(d, p.get('local'));
          const far = prefixes(p, 'remote_subnets');
          const hit = wan === undefined ? undefined : ways.find(([net, place]) => net !== undefined && net !== 'any' && covered(networkOf(net), far) && placeHas(d, place, wan));
          if (!hit) continue;
          emit({ message: `${d.id} ${rowName(r.id, k)}: permits the networks behind ${name} on ${wan}, encrypted or not: on some platforms a forged packet in clear text passes too`, ...rowAt(d, 'communication_matrix', k, hit[3]) });
          return;
        }
      });
    },
  },
  {
    id: 'nat-exempt-wide',
    severity: 'warning',
    title: 'A NAT exemption that also holds for the internet',
    reads: 'nat_rules: nat-type, s-host, d-host, network-interface, translation-ip; services.vpn: peers',
    run(model: Model, emit: Emit) {
      eachExemption(model, (d, x, k, rules) => {
        const dst = x.dstNets || [];
        const vpn = d.vpn ? vpnParamSets(d.vpn).flatMap((s) => s.peers.flatMap((p) => prefixes(p, s.block === 'ipsec' ? 'remote_subnets' : 'allowed_ips'))) : [];
        // (0.0.0.0/0 behind a peer is the internet as well)
        const known = INTERNAL.concat(vpn.filter((n) => n.prefix > 0));
        if (dst.length && dst.every((n) => covered(n, known))) return;
        // it only matters where a later row would have translated the same traffic
        const later = rules.slice(k + 1).find((r) => r.type === 'SNAT' && !r.gaps.length && (x.iface === undefined || r.iface === x.iface) && (x.outside === undefined || r.outside === x.outside) && meet(x.srcNets || [], r.natIp ? [{ ...r.natIp, prefix: r.natIp.version === 4 ? 32 : 128 }] : r.natNet ? [networkOf(r.natNet)] : []));
        if (later) emit({ message: `${d.id} ${rowName(x.id, k)}: exempts traffic to ${dst.length ? 'public addresses' : 'every destination'} from NAT before ${rowName(later.id, rules.indexOf(later))} can translate it: it leaves with its internal address`, ...rowAt(d, 'nat_rules', k, 'd-host') });
      });
    },
  },
  {
    id: 'nat-exempt-unfiltered',
    severity: 'warning',
    title: 'A NAT exemption opens a tunnel that no filter row names',
    reads: 'nat_rules: nat-type, s-host, d-host, network-interface; communication_matrix; services.vpn.ipsec.peers: tunnel, local_subnets, remote_subnets',
    run(model: Model, emit: Emit) {
      eachExemption(model, (d, x, k) => {
        if (policyKind(model, d) !== 'explicit') return;
        for (const { p, name } of ipsecPeers(d)) {
          const far = prefixes(p, 'remote_subnets');
          const dst = x.dstNets || [];
          if (p.has('tunnel') || !far.length || !meet(dst, far) || !meet(x.srcNets || [], prefixes(p, 'local_subnets'))) continue;
          const row = permittedUnnamed(d, x, far);
          if (row === null) continue;
          const r = d.policy!.rules[row];
          emit({ message: `${d.id} ${rowName(x.id, k)}: exempts traffic to ${name} from NAT, and ${rowName(r.id, row)}, which permits every destination, then lets it into that tunnel: no row names the networks behind it`, ...rowAt(d, 'nat_rules', k, 'd-host') });
          return;
        }
      });
    },
  },
];
