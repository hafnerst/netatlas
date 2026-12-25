/**
 * The routing services a Layer 3+ device can enable (its `protocols:`), as
 * data: for each protocol the parameters it has, of what type, whether they
 * are mandatory, where they are written, how they are validated and what is
 * suggested; which shared identity it uses (the router ID); and that its
 * relations are its sessions. Validation, the Inspector, the consistency
 * checks, the path tracer and the failure analysis read this registry and
 * never name a protocol's parameters themselves.
 *
 * Where a parameter is written (its scope):
 *   device     in the device's block: `protocols: {bgp: {asn: 65010}}`;
 *   interface  in an interface's block, for what applies per interface
 *              (a VRRP group): `protocols: {vrrp: {group: 10, …}}` on the
 *              interface; the device must enable the protocol;
 *   endpoint   in the `attrs` of the protocol's relations, per endpoint
 *              device (`area: {r1: 0, r2: 0}`) or one value for all
 *              (`area: 0`).
 *
 * Built-in services come from BUILTIN_SERVICES. A protocol defined in the
 * model's `protocols:` section becomes a service when it declares `params`
 * (a list, possibly empty) or `router_id`; its parameters are read the same
 * way (see serviceFromDefinition).
 */
import { IpAddr, parseAddress, parsePrefix } from './ip';
import { simProfile } from './sim-profiles';
import { isSecretRef } from './settings-catalog';
import { relationDevices } from './types';
import type { Device, Interface, Model, Relation, RouterIdValue, ServiceConfig } from './types';

/** (secret: a secret reference only, never the secret itself — model/settings-catalog.ts isSecretRef; a literal is an error and never exported) */
export type ParamType = 'int' | 'text' | 'ipv4' | 'address' | 'enum' | 'area' | 'net' | 'secret';
export const PARAM_TYPES: readonly ParamType[] = ['int', 'text', 'ipv4', 'address', 'enum', 'area', 'net', 'secret'];
export type ParamScope = 'device' | 'interface' | 'endpoint';
export const PARAM_SCOPES: readonly ParamScope[] = ['device', 'interface', 'endpoint'];

export interface ParamDef {
  /** the YAML key (device and interface: snake_case; endpoint: the relation attribute, e.g. "network-type") */
  key: string;
  label: string;
  type: ParamType;
  scope: ParamScope;
  required?: boolean;
  /** int: the range */
  min?: number;
  max?: number;
  /** enum: the allowed values */
  values?: string[];
  /** values offered with one click (never filled in by themselves): values that carry knowledge, never the default */
  suggest?: string[];
  /**
   * The value in effect while none is written (shown as the field's
   * placeholder, not as a chip). A timer's default comes from the protocol's
   * simulation profile (paramDefault), so it is not repeated here.
   */
  dflt?: string;
  help?: string;
  /**
   * endpoint: whether it applies to a relation (the session) at all; a
   * parameter that can't (route reflection on an eBGP session) is not
   * offered. Absent: it always applies. The consistency checks read the
   * same rule (bgpExternal), so the editor and the checks agree.
   */
  applies?: (model: Model, r: Relation) => boolean;
  /** endpoint: one of the protocol's essential parameters, always shown; the others fold under More parameters (none marked: all shown) */
  basic?: boolean;
  /** device and interface: a rare parameter, folded in the form (an endpoint's is folded unless `basic`) */
  advanced?: true;
  /** it goes into the device's configuration only: the simulation does not use it, and its label says so */
  unsimulated?: true;
  /** true / false, exported as a truth value (older ones of these are exported as the text) */
  flag?: true;
}

/** Does a service use a router ID: it must have one, it may have one, or it has none. */
export type RouterIdUse = 'required' | 'optional' | 'none';

export interface ServiceDef {
  /** the protocol id (its relations' base protocol) */
  id: string;
  label: string;
  routerId: RouterIdUse;
  params: ParamDef[];
  /** do relations of this protocol are its sessions (endpoints should enable it)? */
  sessions: boolean;
  builtin: boolean;
  description?: string;
}

const int = (key: string, label: string, scope: ParamScope, min: number, max: number, extra: Partial<ParamDef> = {}): ParamDef => ({ key, label, type: 'int', scope, min, max, ...extra });

/**
 * A protocol's authentication (decision of 2026-12-22): its mode, the key as a secret reference, the key id where the
 * protocol has one. Both ends must agree, compared by the reference text, never a value (analysis/routing.ts
 * authRefusal: an adjacency or session refused otherwise).
 */
export const AUTH_KEYS = ['auth', 'auth-key', 'auth-key-id'] as const;
const AUTH = (scope: ParamScope, modes: string[], keyIdMax: number | null, what: string): ParamDef[] => {
  const out: ParamDef[] = [
    { key: 'auth', label: 'Authentication', type: 'enum', scope, values: ['none'].concat(modes), help: `How ${what} are authenticated; both ends must use the same.` },
    { key: 'auth-key', label: 'Authentication key', type: 'secret', scope, help: 'A secret reference (vault:<path> …), never the key itself; both ends name the same.' },
  ];
  if (keyIdMax !== null) out.push(int('auth-key-id', 'Key ID', scope, keyIdMax === 255 ? 1 : 0, keyIdMax, { help: 'The key’s number; both ends must use the same.' }));
  return out;
};

/** Routing-protocol endpoint parameters the path tracer reads (per adjacency). */
const COST = (max: number, help: string): ParamDef => int('cost', 'Cost', 'endpoint', 1, max, { help, basic: true });
const DISTANCE: ParamDef = int('distance', 'Administrative distance', 'endpoint', 1, 255, { help: 'Of the routes learned over it (without it: the default).' });

/** What a first-hop group's priority drops by while its tracked interface is down, when nothing is written (Cisco's `standby track`). */
export const TRACK_DECREMENT = 10;

/** The groups of first-hop redundancy protocols: written at the interface. */
const fhrp = (id: string, label: string, groupMax: number, groupMin: number, prioMax: number): ServiceDef => ({
  id,
  label,
  routerId: 'none',
  sessions: true,
  builtin: true,
  params: [
    int('group', 'Group', 'interface', groupMin, groupMax, { required: true, help: `The ${label} group number on this segment (${groupMin}–${groupMax}).` }),
    { key: 'virtual_ip', label: 'Virtual IP', type: 'address', scope: 'interface', required: true, help: 'The gateway address the group shares, in the interface’s subnet.' },
    { key: 'virtual_ipv6', label: 'Virtual IPv6', type: 'address', scope: 'interface', help: 'A second virtual address, for a dual-stack group (VRRPv3).' },
    int('priority', 'Priority', 'interface', 0, prioMax, { dflt: '100', help: 'The member with the highest priority is active.' }),
    // (VRRPv2's authentication, RFC 2338: VRRPv3 has none; HSRP's, RFC 2281 §5.1, and GLBP's: a member ignores the messages that fail it)
    ...(id === 'carp' ? [] : AUTH('interface', ['text', 'md5'], null, id === 'vrrp' ? 'its advertisements' : 'its Hellos')),
    int('hello', id === 'hsrp' || id === 'glbp' ? 'Hello interval (s)' : 'Advertisement interval (s)', 'interface', 1, 254, { advanced: true, help: 'Seconds between its messages; every member uses the same.' }),
    ...(id === 'hsrp' || id === 'glbp' ? [int('hold', 'Hold time (s)', 'interface', 2, 255, { advanced: true, help: 'Seconds without a Hello until the active member counts as gone.' })] : []),
    int('preempt_delay', 'Preempt delay (s)', 'interface', 0, 3600, { advanced: true, unsimulated: true, help: 'Seconds it waits before it takes the address back.' }),
    { key: 'track', label: 'Tracked interface', type: 'text', scope: 'interface', advanced: true, help: 'While this interface of the device is down, its priority is lower.' },
    int('track_decrement', 'Lower the priority by', 'interface', 1, 255, { dflt: String(TRACK_DECREMENT), advanced: true, help: 'How much the priority drops while the tracked interface is down.' }),
  ],
});

export const BUILTIN_SERVICES: readonly ServiceDef[] = [
  {
    id: 'bgp',
    label: 'BGP',
    routerId: 'optional',
    sessions: true,
    builtin: true,
    params: [
      int('asn', 'Local AS number', 'device', 1, 4294967295, { required: true, help: 'The device’s own AS (1–4294967295); iBGP or eBGP follows from both ends.' }),
      int('peer-as', 'Peer AS expected', 'endpoint', 1, 4294967295, { basic: true, help: 'The AS this device expects the other end to be in.' }),
      int('hold', 'Hold time (s)', 'endpoint', 0, 65535, { basic: true, help: 'The hold time this device proposes in its OPEN; the session uses the smaller of both. 0: no keepalives and no hold timer; 1 and 2 are refused by the peer.' }),
      int('keepalive', 'Keepalive (s)', 'endpoint', 1, 21845, { basic: true, help: 'At most a third of the negotiated hold time is used.' }),
      { key: 'rr-client', label: 'Route-reflector client', type: 'enum', scope: 'endpoint', values: ['true', 'false'], help: 'true on the reflector: the other end is its client (iBGP, RFC 4456).', applies: (m, r) => !bgpExternal(m, r) },
      { key: 'cluster-id', label: 'Cluster ID', type: 'text', scope: 'endpoint', help: 'On the reflector: its cluster, a dotted quad or a number (default: its router ID).', applies: (m, r) => !bgpExternal(m, r) },
      ...AUTH('endpoint', ['md5', 'tcp-ao'], 255, 'the session’s TCP segments (TCP MD5, RFC 2385; TCP-AO, RFC 5925)'),
      { key: 'peer-address', label: 'Peer address', type: 'address', scope: 'endpoint', help: 'Which address of the other end this device peers with, when it has several.' },
      int('max-prefix', 'Maximum prefixes', 'endpoint', 1, 4294967295, { unsimulated: true, help: 'The session is shut when the peer announces more prefixes.' }),
      { key: 'next-hop-self', label: 'Next hop self', type: 'enum', scope: 'endpoint', values: ['true', 'false'], flag: true, unsimulated: true, help: 'true: it announces itself as the next hop to this iBGP peer.', applies: (m, r) => !bgpExternal(m, r) },
      int('ttl-security', 'TTL security (GTSM)', 'endpoint', 1, 254, { help: 'RFC 5082: packets from further than this many hops are dropped; both ends set it.' }),
      DISTANCE,
    ],
  },
  {
    id: 'ospf',
    label: 'OSPF',
    routerId: 'required',
    sessions: true,
    builtin: true,
    params: [
      int('process', 'Process ID', 'device', 1, 65535, { suggest: ['1'], help: 'Only where the platform numbers its OSPF processes.' }),
      int('reference_bandwidth', 'Reference bandwidth (Mbit/s)', 'device', 1, 4294967, { advanced: true, dflt: '100', help: 'An interface’s cost is this divided by its speed; the same on every router.' }),
      { key: 'area', label: 'Area', type: 'area', scope: 'endpoint', dflt: '0', basic: true, help: 'A number or a dotted area id (0 and 0.0.0.0 are the backbone).' },
      { key: 'network-type', label: 'Network type', type: 'enum', scope: 'endpoint', basic: true, values: ['broadcast', 'point-to-point', 'non-broadcast', 'point-to-multipoint'], help: 'Broadcast unless written (a tunnel: point-to-point); broadcast and non-broadcast elect a DR and BDR.' },
      int('priority', 'Router priority', 'endpoint', 0, 255, { dflt: '1', help: 'DR / BDR election on broadcast and non-broadcast networks (default 1); 0: never DR or BDR.' }),
      int('hello', 'Hello interval (s)', 'endpoint', 1, 65535),
      int('dead', 'Dead interval (s)', 'endpoint', 1, 65535),
      COST(65535, 'The interface cost (without it: 100 Mbit/s ÷ the link speed, at least 1).'),
      ...AUTH('endpoint', ['simple', 'md5', 'hmac-sha-1', 'hmac-sha-256', 'hmac-sha-384', 'hmac-sha-512'], 255, 'its packets (RFC 2328 Appendix D, RFC 5709)'),
      DISTANCE,
      { key: 'area', label: 'Area', type: 'area', scope: 'interface', unsimulated: true, help: 'For an interface without an OSPF relation, such as a loopback or a user network.' },
      { key: 'passive', label: 'Passive', type: 'enum', scope: 'interface', values: ['true', 'false'], flag: true, help: 'true: OSPF announces its network and forms no adjacency on it.' },
    ],
  },
  {
    id: 'isis',
    label: 'IS-IS',
    routerId: 'none',
    sessions: true,
    builtin: true,
    params: [
      { key: 'net', label: 'NET (system ID)', type: 'net', scope: 'device', required: true, help: 'e.g. 49.0001.1921.6800.1001.00: area, system ID, selector 00.' },
      { key: 'level', label: 'Level', type: 'enum', scope: 'device', values: ['level-1', 'level-2', 'level-1-2'], dflt: 'level-2' },
      COST(16777215, 'The interface metric (without it: 10).'),
      ...AUTH('endpoint', ['simple', 'md5', 'hmac-sha-1', 'hmac-sha-256', 'hmac-sha-384', 'hmac-sha-512'], 65535, 'its Hellos (RFC 5304, RFC 5310)'),
      DISTANCE,
    ],
  },
  {
    id: 'eigrp',
    label: 'EIGRP',
    routerId: 'optional',
    sessions: true,
    builtin: true,
    params: [int('asn', 'EIGRP AS number', 'device', 1, 65535, { required: true, help: 'The autonomous system of the EIGRP process (1–65535).' }), COST(4294967295, 'The interface delay in tens of µs (without it: 1 at 1 Gbit/s, 10 at 100 Mbit/s).'), DISTANCE],
  },
  {
    id: 'rip',
    label: 'RIP',
    routerId: 'none',
    sessions: true,
    builtin: true,
    params: [{ key: 'version', label: 'Version', type: 'enum', scope: 'device', values: ['1', '2', 'ng'], suggest: ['2'] }, DISTANCE],
  },
  { id: 'ldp', label: 'LDP', routerId: 'optional', sessions: true, builtin: true, params: [] },
  {
    id: 'pim',
    label: 'PIM',
    routerId: 'none',
    sessions: true,
    builtin: true,
    params: [
      { key: 'mode', label: 'Mode', type: 'enum', scope: 'device', values: ['sparse', 'dense', 'ssm'], dflt: 'sparse' },
      { key: 'rp', label: 'Rendezvous point', type: 'address', scope: 'device', help: 'The static RP of the sparse-mode groups (an address of a router of the model).' },
      { key: 'candidate_rp', label: 'Candidate RP', type: 'enum', scope: 'device', values: ['yes', 'no'], help: 'It offers itself as RP (bootstrap router mechanism, RFC 5059).' },
      { key: 'candidate_bsr', label: 'Candidate BSR', type: 'enum', scope: 'device', values: ['yes', 'no'], help: 'It may become the bootstrap router that announces the RP.' },
    ],
  },
  {
    id: 'bfd',
    label: 'BFD',
    routerId: 'none',
    sessions: true,
    builtin: true,
    params: [{ key: 'interval', label: 'Interval', type: 'text', scope: 'endpoint', suggest: ['300ms'] }, int('multiplier', 'Multiplier', 'endpoint', 1, 255)],
  },
  fhrp('vrrp', 'VRRP', 255, 1, 254),
  fhrp('hsrp', 'HSRP', 4095, 0, 255),
  fhrp('glbp', 'GLBP', 1023, 0, 255),
  fhrp('carp', 'CARP', 255, 1, 254),
];

/** The services of a model: the built-in ones and those its `protocols:` section defines (by id). */
export type ServiceRegistry = Map<string, ServiceDef>;

export function builtinServices(): ServiceRegistry {
  const m: ServiceRegistry = new Map();
  for (const s of BUILTIN_SERVICES) m.set(s.id, s);
  return m;
}

/** The parameters of a service written at one scope. */
export function paramsAt(s: ServiceDef, scope: ParamScope): ParamDef[] {
  return s.params.filter((p) => p.scope === scope);
}

/** A device-scope parameter key that a service also accepts: its own router ID (overriding the device's). */
export const ROUTER_ID_KEY = 'router_id';

/**
 * Check a parameter value; '' when it is valid, else what is wrong.
 * `text` is the value as written (numbers as their text).
 */
export function paramProblem(p: ParamDef, text: string): string {
  const t = text.trim();
  if (t === '') return `${p.label} is empty`;
  switch (p.type) {
    case 'int': {
      if (!/^[0-9]+$/.test(t)) return `${p.label} must be a whole number${p.min !== undefined ? ` from ${p.min} to ${p.max}` : ''}`;
      const n = Number(t);
      if ((p.min !== undefined && n < p.min) || (p.max !== undefined && n > p.max)) return `${p.label} must be from ${p.min} to ${p.max}`;
      return '';
    }
    case 'ipv4': {
      const a = parsePrefix(t, false);
      return a && a.version === 4 && t.indexOf('/') < 0 ? '' : `${p.label} must be an IPv4 address, e.g. 10.255.0.1`;
    }
    case 'address': {
      return parseAddress(t) ? '' : `${p.label} must be an IP address without a prefix length`;
    }
    case 'enum':
      return (p.values || []).indexOf(t) >= 0 ? '' : `${p.label} must be one of ${(p.values || []).join(', ')}`;
    case 'area':
      return /^[0-9]+$/.test(t) || (/^[0-9]+(\.[0-9]+){3}$/.test(t) && !!parseAddress(t)) ? '' : `${p.label} must be a number or a dotted area id such as 0.0.0.1`;
    case 'secret':
      return isSecretRef(t) ? '' : `${p.label} must be a secret reference (vault:<path>, env:<name> …), never the secret itself: a literal is not stored or exported`;
    case 'net':
      return NET_RE.test(t) ? '' : `${p.label} must be a NET such as 49.0001.1921.6800.1001.00 (area, a 6-byte system ID in three groups of four hex digits, selector 00)`;
    default:
      return '';
  }
}

/** A NET: AFI and area (1–13 bytes in dot groups), a 6-byte system ID as xxxx.xxxx.xxxx, the selector 00. */
const NET_RE = /^[0-9a-fA-F]{2}(\.[0-9a-fA-F]{4}){0,6}\.[0-9a-fA-F]{4}\.[0-9a-fA-F]{4}\.[0-9a-fA-F]{4}\.00$/;

/** The system ID of a NET ("1921.6800.1001"). */
export function netSystemId(net: string): string {
  const g = net.split('.');
  return g.slice(-4, -1).join('.').toLowerCase();
}

/** An IPv4 address as written for a router ID (no prefix length), or null. */
export function routerIdAddress(text: string): IpAddr | null {
  const a = parsePrefix(text.trim(), false);
  return a && a.version === 4 && text.indexOf('/') < 0 ? { version: 4, bytes: a.bytes } : null;
}

/** The services that use a router ID. */
export function usesRouterId(s: ServiceDef): boolean {
  return s.routerId !== 'none';
}

// ------------------------------------------------------------ reading a model

/** The settings of a service a device enables (none: it is not enabled). */
export function serviceOf(d: Device | undefined, id: string): ServiceConfig | undefined {
  return d ? d.services.find((s) => s.id === id) : undefined;
}

/** Does the device enable the service? */
export function hasService(model: Model, device: string, id: string): boolean {
  return !!serviceOf(model.index.devices.get(device), id);
}

/** The settings of a service on one interface. */
export function ifaceServiceOf(i: Interface | undefined, id: string): ServiceConfig | undefined {
  return i ? i.services.find((s) => s.id === id) : undefined;
}

/** The router ID a service of the device uses: its own, else the device's (an IPv4 address), when it has one. */
export function routerIdFor(d: Device | undefined, id: string): RouterIdValue | undefined {
  const s = serviceOf(d, id);
  if (!s || !d) return undefined;
  return s.routerId || d.routerId;
}

/** A device's local BGP AS number (only with BGP enabled). */
export function bgpAsn(d: Device | undefined): number | undefined {
  const s = serviceOf(d, 'bgp');
  const v = s ? s.values.get('asn') : undefined;
  return v !== undefined && /^[0-9]+$/.test(v) ? Number(v) : undefined;
}

/** A device's EIGRP AS number (only with EIGRP enabled). */
export function eigrpAsn(d: Device | undefined): number | undefined {
  const s = serviceOf(d, 'eigrp');
  const v = s ? s.values.get('asn') : undefined;
  return v !== undefined && /^[0-9]+$/.test(v) ? Number(v) : undefined;
}

/** The service a relation's protocol is (by its base protocol), when it is one. */
export function serviceOfProtocol(model: Model, base: string): ServiceDef | undefined {
  return model.services.get(base);
}

/** The services of the device that use a router ID (enabled ones only), by id. */
export function routerIdServices(model: Model, d: Device): string[] {
  return d.services.filter((s) => {
    const def = model.services.get(s.id);
    return !!def && usesRouterId(def);
  }).map((s) => s.id);
}

/**
 * The value a parameter has while none is written: its own default, else
 * the timer of the protocol's simulation profile that it sets (OSPF hello
 * 10, BGP hold 90 …), in the parameter's unit. Undefined: no default.
 */
export function paramDefault(service: string, p: ParamDef): string | undefined {
  if (p.dflt !== undefined) return p.dflt;
  const prof = simProfile(service);
  const t = prof ? prof.timers.find((x) => x.param === p.key) : undefined;
  if (!t) return undefined;
  return p.type === 'int' ? String(t.seconds) : `${t.seconds}s`;
}

/**
 * Is a BGP relation an eBGP session: written as "ebgp", or its two devices
 * in different ASes (RFC 4456 §2: route reflection is within one AS).
 */
export function bgpExternal(model: Model, r: Relation): boolean {
  const asns = relationDevices(r).map((d) => bgpAsn(model.index.devices.get(d)));
  return r.protocol === 'ebgp' || (asns.length === 2 && asns[0] !== undefined && asns[1] !== undefined && asns[0] !== asns[1]);
}

/** Does an endpoint parameter apply to a relation (see ParamDef.applies)? */
export function paramApplies(p: ParamDef, model: Model, r: Relation): boolean {
  return !p.applies || p.applies(model, r);
}
