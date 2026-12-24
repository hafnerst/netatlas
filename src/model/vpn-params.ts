/**
 * The configuration parameters of a VPN (docs/FORMAT.md, "VPN parameters"): what a WireGuard or IPsec configuration
 * needs beyond `services.vpn`'s operation, technology, tunnels and protected networks. Defined once here: the keys, their
 * values, what is required and when. Validation (validation/vpn.ts), the VPN card (ui/vpn-card.ts), the check
 * `vpn-weak-crypto` and the device configuration export read it; none of them knows a parameter on its own.
 *
 * Additive to `netatlas: 1`: a VPN without a `wireguard:` or `ipsec:` block means what it always did. Nothing is assumed:
 * what a configuration needs and nobody wrote is a warning at its key and is listed by the export, never filled in.
 * Every private key, pre-shared key and certificate is a secret REFERENCE (model/secret-ref.ts), never the secret.
 * Configuration only: the simulation doesn't use these. Pure, DOM-free; every check is linear, the length first.
 */
import { parseAddress, parsePrefix } from './ip';
import type { Device } from './types';

export type VpnBlock = 'wireguard' | 'ipsec';
/** The parameter block of a technology (OpenVPN has none yet). */
export const VPN_BLOCKS: readonly VpnBlock[] = ['wireguard', 'ipsec'];
export const VPN_BLOCK_LABEL: { readonly [b in VpnBlock]: string } = { wireguard: 'WireGuard', ipsec: 'IPsec' };

/** The most peers of a VPN, and the prefixes of one list. */
export const VPN_MAX_PEERS = 128;
export const VPN_MAX_PREFIXES = 64;

export type VpnParamType = 'name' | 'secret' | 'publicKey' | 'endpoint' | 'address' | 'prefixes' | 'tunnel' | 'int' | 'enum';

export interface VpnParam {
  key: string;
  label: string;
  type: VpnParamType;
  help: string;
  placeholder?: string;
  min?: number;
  max?: number;
  unit?: string;
  options?: ReadonlyArray<{ id: string; label: string }>;
  /** the values the hardening guides no longer accept (`vpn-weak-crypto`) */
  weak?: readonly string[];
}

const SECRET_PH = 'vault:<path>';

/** What the device itself has (`wireguard:`). */
export const WIREGUARD_PARAMS: readonly VpnParam[] = [
  { key: 'private_key', label: 'Private key', type: 'secret', help: 'The device’s WireGuard private key, as a reference to a vault: never the key itself.', placeholder: SECRET_PH },
  { key: 'address', label: 'Interface address', type: 'prefixes', help: 'The addresses of its WireGuard interface. Not needed when its tunnel interface has them.', placeholder: '10.250.0.1/24' },
  { key: 'listen_port', label: 'Listen port', type: 'int', min: 1, max: 65535, help: 'The UDP port it listens on.', placeholder: '51820' },
];

/** One peer (`wireguard.peers`). */
export const WIREGUARD_PEER: readonly VpnParam[] = [
  { key: 'name', label: 'Name', type: 'name', help: 'What the peer is called here.', placeholder: 'branch-1' },
  { key: 'public_key', label: 'Public key', type: 'publicKey', help: 'The peer’s public key: 44 characters of base64. Never its private key.' },
  { key: 'preshared_key', label: 'Pre-shared key', type: 'secret', help: 'An optional extra key shared with this peer, as a reference.', placeholder: SECRET_PH },
  { key: 'endpoint', label: 'Endpoint', type: 'endpoint', help: 'Where the peer is reached: address or name, and port. Empty: the peer connects to this device.', placeholder: '198.51.100.6:51820' },
  { key: 'allowed_ips', label: 'Allowed IPs', type: 'prefixes', help: 'The prefixes routed to this peer and accepted from it.', placeholder: '10.2.0.0/16' },
  { key: 'keepalive', label: 'Keepalive', type: 'int', min: 1, max: 65535, unit: 's', help: 'Seconds between keepalives (useful behind NAT). Empty: none stated.', placeholder: '25' },
];

/** One IPsec peer (`ipsec.peers`). */
export const IPSEC_PEER: readonly VpnParam[] = [
  { key: 'name', label: 'Name', type: 'name', help: 'What the connection is called here.', placeholder: 'branch-1' },
  { key: 'tunnel', label: 'Tunnel interface', type: 'tunnel', help: 'The tunnel interface this connection protects. Its source and destination are then the two peers.' },
  { key: 'ike_version', label: 'IKE version', type: 'enum', options: [{ id: '2', label: 'IKEv2' }, { id: '1', label: 'IKEv1 (legacy)' }], weak: ['1'], help: 'The version of the key exchange. Both ends need the same.' },
  { key: 'local', label: 'Local peer', type: 'address', help: 'The address this device uses. Not needed with a tunnel interface.', placeholder: '203.0.113.2' },
  { key: 'remote', label: 'Remote peer', type: 'endpoint', help: 'The other end’s address or name. Not needed with a tunnel interface.', placeholder: '198.51.100.2' },
  { key: 'auth', label: 'Authentication', type: 'enum', options: [{ id: 'psk', label: 'Pre-shared key' }, { id: 'certificate', label: 'Certificate' }], help: 'How the two ends prove who they are.' },
  { key: 'psk', label: 'Pre-shared key', type: 'secret', help: 'As a reference to a vault: never the key itself.', placeholder: SECRET_PH },
  { key: 'certificate', label: 'Certificate', type: 'secret', help: 'The device’s certificate with its key, as a reference to a vault.', placeholder: SECRET_PH },
  { key: 'local_subnets', label: 'Local subnets', type: 'prefixes', help: 'The networks behind this device that the tunnel carries.', placeholder: '10.1.0.0/16' },
  { key: 'remote_subnets', label: 'Remote subnets', type: 'prefixes', help: 'The networks behind the other end.', placeholder: '10.3.0.0/16' },
  {
    key: 'encryption',
    label: 'Encryption',
    type: 'enum',
    options: [
      { id: 'aes-256-gcm', label: 'AES-256-GCM' },
      { id: 'aes-128-gcm', label: 'AES-128-GCM' },
      { id: 'chacha20-poly1305', label: 'ChaCha20-Poly1305' },
      { id: 'aes-256-cbc', label: 'AES-256-CBC' },
      { id: 'aes-128-cbc', label: 'AES-128-CBC' },
      { id: '3des-cbc', label: '3DES-CBC (legacy)' },
    ],
    weak: ['3des-cbc'],
    help: 'For the key exchange and the traffic alike.',
  },
  {
    key: 'integrity',
    label: 'Integrity',
    type: 'enum',
    options: [
      { id: 'sha-256', label: 'SHA-256' },
      { id: 'sha-384', label: 'SHA-384' },
      { id: 'sha-512', label: 'SHA-512' },
      { id: 'sha-1', label: 'SHA-1 (legacy)' },
    ],
    weak: ['sha-1'],
    help: 'Needed with a CBC cipher; GCM and ChaCha20-Poly1305 bring their own (it is then the key exchange’s PRF).',
  },
  {
    key: 'dh_group',
    label: 'DH group',
    type: 'enum',
    options: [
      { id: '19', label: '19 (ECP-256)' },
      { id: '20', label: '20 (ECP-384)' },
      { id: '21', label: '21 (ECP-521)' },
      { id: '31', label: '31 (Curve25519)' },
      { id: '14', label: '14 (MODP-2048)' },
      { id: '15', label: '15 (MODP-3072)' },
      { id: '16', label: '16 (MODP-4096)' },
      { id: '5', label: '5 (MODP-1536, legacy)' },
      { id: '2', label: '2 (MODP-1024, legacy)' },
    ],
    weak: ['5', '2'],
    help: 'The Diffie-Hellman group of the key exchange (and of perfect forward secrecy).',
  },
  { key: 'ike_lifetime', label: 'IKE lifetime', type: 'int', min: 60, max: 604800, unit: 's', help: 'Seconds until the key exchange is renewed.', placeholder: '28800' },
  { key: 'ipsec_lifetime', label: 'IPsec lifetime', type: 'int', min: 60, max: 604800, unit: 's', help: 'Seconds until the traffic keys are renewed.', placeholder: '3600' },
];

export const vpnPeerParams = (b: VpnBlock): readonly VpnParam[] => (b === 'wireguard' ? WIREGUARD_PEER : IPSEC_PEER);

/** The parameter values of a block or a peer, by key (only what is written and valid). */
export type VpnValues = Map<string, string | number | string[]>;

export interface VpnParams {
  block: VpnBlock;
  /** the device's own values (WireGuard's key, address and port) */
  own: VpnValues;
  peers: VpnValues[];
}

/** A cipher that authenticates by itself: no integrity algorithm is needed. */
export const isAead = (encryption: unknown): boolean => encryption === 'aes-256-gcm' || encryption === 'aes-128-gcm' || encryption === 'chacha20-poly1305';

const NAME = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/;
const KEY = /^[A-Za-z0-9+/]{42}[AEIMQUYcgkosw048]=$/;
const LABEL = /^[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?$/;

const isHostName = (t: string): boolean => t.length <= 253 && t.split('.').every((l) => LABEL.test(l)) && !/^[0-9.]+$/.test(t);

/** What is wrong with one value of a parameter ('' : nothing). A key's text is never quoted: it could be a private one. */
export function vpnValueProblem(p: VpnParam, t: string): string {
  if (t.length > 300) return `is ${t.length} characters long`;
  const q = `"${t.length > 60 ? t.slice(0, 60) + '…' : t}"`;
  switch (p.type) {
    case 'name':
      return NAME.test(t) ? '' : 'must be a name: letters, digits, ".", "_" and "-", at most 64';
    case 'publicKey':
      return KEY.test(t) ? '' : 'must be a WireGuard public key: 44 characters of base64, ending in "="';
    case 'address':
      return parseAddress(t) ? '' : `${q} is no IP address`;
    case 'prefixes':
      return parsePrefix(t) ? '' : `${q} is no prefix (write it with its length, e.g. 10.0.0.0/24)`;
    case 'endpoint': {
      if (p.key === 'remote') return parseAddress(t) || isHostName(t) ? '' : `${q} is no IP address or DNS name`;
      // host:port, with an IPv6 address in brackets
      const at = t.lastIndexOf(':');
      const host = t.slice(0, Math.max(0, at));
      const port = t.slice(at + 1);
      const okPort = at > 0 && /^[1-9][0-9]{0,4}$/.test(port) && Number(port) <= 65535;
      const v6 = host.charAt(0) === '[' && host.charAt(host.length - 1) === ']' ? parseAddress(host.slice(1, -1)) : null;
      const v4 = host.indexOf(':') < 0 ? parseAddress(host) : null;
      return okPort && ((v6 && v6.version === 6) || v4 || isHostName(host)) ? '' : `${q} is no endpoint: write address:port (an IPv6 address in brackets), e.g. 198.51.100.6:51820`;
    }
    case 'enum':
      return (p.options || []).some((o) => o.id === t) ? '' : `${q} is not one of ${(p.options || []).map((o) => o.id).join(', ')}`;
    default:
      return '';
  }
}

/**
 * What the configuration of a VPN needs and the model does not state, by key: '' is the block itself (its peers), a
 * number a peer. `tunnelAddress`: a tunnel interface of the VPN has an address (WireGuard's interface address then).
 */
export function vpnMissing(v: VpnParams, operation: string | undefined, tunnelAddress: boolean): Array<{ peer?: number; key: string; why: string }> {
  const out: Array<{ peer?: number; key: string; why: string }> = [];
  if (v.block === 'wireguard') {
    if (!v.own.has('private_key')) out.push({ key: 'private_key', why: 'the device’s private key (a secret reference)' });
    if (!v.own.has('address') && !tunnelAddress) out.push({ key: 'address', why: 'the address of its WireGuard interface' });
    if (operation === 'remote_access' && !v.own.has('listen_port')) out.push({ key: 'listen_port', why: 'the port its clients connect to' });
  }
  if (!v.peers.length) out.push({ key: 'peers', why: 'at least one peer' });
  v.peers.forEach((p, peer) => {
    const need = (key: string, why: string): void => {
      if (!p.has(key)) out.push({ peer, key, why });
    };
    if (v.block === 'wireguard') {
      need('public_key', 'the peer’s public key');
      need('allowed_ips', 'the prefixes routed to the peer');
      return;
    }
    need('ike_version', 'the IKE version');
    if (!p.has('tunnel')) {
      need('local', 'the local peer (or a tunnel interface)');
      if (operation !== 'remote_access') need('remote', 'the remote peer (or a tunnel interface)');
      need('local_subnets', 'the local subnets (or a tunnel interface, whose routes decide)');
      if (operation !== 'remote_access') need('remote_subnets', 'the remote subnets (or a tunnel interface, whose routes decide)');
    }
    need('auth', 'how the ends authenticate (psk or certificate)');
    if (p.get('auth') === 'psk') need('psk', 'the pre-shared key (a secret reference)');
    if (p.get('auth') === 'certificate') need('certificate', 'the certificate (a secret reference)');
    need('encryption', 'the encryption');
    if (p.has('encryption') && !isAead(p.get('encryption'))) need('integrity', 'the integrity algorithm (a CBC cipher has none of its own)');
    need('dh_group', 'the DH group');
  });
  return out;
}

/** Does a tunnel interface of the device's VPN have an address? */
export function vpnTunnelAddress(dev: Device): boolean {
  const v = dev.vpn;
  return !!v && dev.logical.some((i) => v.tunnels.indexOf(i.id) >= 0 && i.addresses.length > 0);
}

/** A peer's name for messages: its name, else its number (from 1). */
export const vpnPeerName = (p: VpnValues, k: number): string => (typeof p.get('name') === 'string' ? String(p.get('name')) : `peer ${k + 1}`);

/** The choices of a VPN that the hardening guides no longer accept, in words (IKEv1, 3DES, SHA-1, DH groups 2 and 5). */
export function vpnWeak(v: VpnParams): Array<{ peer: number; key: string; what: string }> {
  const out: Array<{ peer: number; key: string; what: string }> = [];
  v.peers.forEach((p, peer) => {
    for (const d of vpnPeerParams(v.block)) {
      const x = p.get(d.key);
      if (d.weak && typeof x === 'string' && d.weak.indexOf(x) >= 0) out.push({ peer, key: d.key, what: `${d.key === 'dh_group' ? 'DH group ' : ''}${((d.options || []).find((o) => o.id === x) || { label: x }).label.replace(' (legacy)', '').replace(', legacy', '')}` });
    }
  });
  return out;
}
