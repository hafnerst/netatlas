import { runtimeIpv4, runtimeIpv4Label } from '../model/pppoe';
import { IpPrefix, addrKey, hasHostBits, parseAddress, parsePrefix, prefixContains, prefixProblem } from '../model/ip';
import { bridgePorts, derive, interfaceAddresses, interfaceVlans, isBridgePort, isVlanInterface, portL2, subinterfaceParent } from '../model/derive';
import { CHECKS, CheckSetting, SEVERITIES, Target, runChecks } from '../analysis/checks';
import { CATEGORIES, Category, DIRECTIONS, DUPLEXES, Duplex, Device, Direction, DnsName, Group, Interface, InterfaceKind, LINE_STYLES, LOGICAL_IFACE_TYPES, LineStyle, Link, LinkEnd, Model, ModelIndex, ModelLayout, Network, RelEndpoint, RouterIdValue, ServiceConfig, Relation, Route, TunnelEnd, deviceInterfaces, ifaceKey, relationDevices, routeKey, CLOUD_GROUP_KINDS, IcAccess, IcAttachment, IcClass, IcData, IcRole, IcTopology, IcTraffic, Interconnect, OpaquePort, OpaqueTransit } from '../model/types';
import { CLASS_ROLES, CLASS_TEXT, IC_ACCESS, IC_CLASSES, IC_DATA, IC_ROLES, IC_TOPOLOGIES, opaqueIndex, receives, sends } from '../model/interconnect';
import { dnsNameKey, dnsNameProblem } from '../model/dns';
import { BUILTIN_SERVICES, PARAM_SCOPES, PARAM_TYPES, ParamDef, ParamScope, ParamType, ROUTER_ID_KEY, RouterIdUse, ServiceDef, ServiceRegistry, builtinServices, paramProblem, paramsAt, routerIdAddress, usesRouterId } from '../model/services';
import { DEVICE_TYPE_IDS, deviceTypeInText, deviceTypeLabel, isDeviceType, NO_DEVICE_TYPE, deviceTypeLine, typeHint, withArticle } from '../model/device-types';
import { checkRoutingSettings } from './routing-settings';
import { checkPortKeys, readPortKeys, readVni, readVrfs } from './ports-vrfs';
import { ROUTE_DEVICE_TYPES, ROUTING_PROTOCOL_TYPES, capabilities, deviceRoutingRole, isLayer2Switch, layer3Option, relationNeedsLayer3, unmanagedOption } from '../model/capabilities';
import { DeviceModelNodes, checkDeviceModel, readApplianceFunctions, readDeviceModel } from './device-model';
import { COLOR_RE, DEFAULT_STYLE, builtinProtocols, lookupProtocol, normalizeProtocol, protocolBase } from '../model/protocols';
import { YMap, YNode, YSeq, YamlError, YamlLimits, parseYaml } from '../yaml/parse';
import { FORMAT_VERSION, SCHEMA, formerNow } from '../yaml/schema';
import { readParts, readSplit } from './cable-parts';
import type { PartsBudget } from './cable-parts';
import { readDemands } from './demands';
import { readFailureDomains } from './failure-domains';
import { checkRelationSecrets, readDeviceSettings, readSettingsTop, withVendorKeys } from './settings';
import { readMulticast } from './multicast';
import { SimBlock, checkObjectBlocks, readDeviceSimulation, readLinkSimulation, readSimBlock } from './simulation';
import { NetServiceNodes, checkAddressScopes, checkNetServices, readAddressList, readNetServices } from './netservices';
import { readVlanRanges, vlanTextOf } from './vlans';
import { isForeignTunnel, onTheWay } from '../model/underlay';
import { UNMANAGED_PORT_KEYS } from '../model/unmanaged';
import { checkSnoopingVlans, readSnooping } from './snooping';
import { VirtNodes, checkVirtual, isGuestType, readGuestFields, readVirtIface, readVirtServices } from './virtual';
import { Ctx, DEFAULT_MODEL_LIMITS, ID_RE, IFACE_RE, Issue, ModelLimits, Reader, TooManyErrors, get, isNull, kindOf, noDevice, scalarText, suggest } from './reader';
import { isVm } from '../model/virtual';
import { docBaseProblem } from '../model/doc-link';
import { readServiceBlock, checkServices, ServiceNodes } from './services';
import { AppNodes, checkApplications } from './applications';
import { checkPppoe, readPppoeClient } from './pppoe';
import { architectureParts, isLinkLocal, joined, overlaysOf, segmentOf } from '../analysis/scope';
import { checkReferences, readAntenna, readDate, readSignalRole } from './gnss';
import { checkPtp } from './ptp';
import { checkRaPrefixes, readIpv6 } from './ipv6';
import { ipConfigured } from '../model/ipv6';
import { PolicyNodes, checkNetPolicies, readNetPolicy } from './policy';
import { readHosts } from './hosts';
import { readExperiments } from './experiments';
import { readViews } from './views';
import { readLogicalSide, readPortSides, readSide } from './port-sides';
import { LINK_STATE, POLICY_PROTOCOLS, REDISTRIBUTE_SOURCES, ROUTE_POLICY_KEYS, ROUTE_RULE_KEYS, RouteFilterRule, RoutingPolicy } from '../model/routing-policy';
import { parseValue } from '../analysis/sim/params';

export { DEFAULT_MODEL_LIMITS, ID_RE, IFACE_RE, scalarText, suggest };
export type { Issue, ModelLimits };
export { FORMAT_VERSION };

/** protocol ids: lower-case letters, digits and _ . + - */
export const PROTO_RE = /^[a-z0-9][a-z0-9_.+-]{0,39}$/;

export interface LoadResult {
  /**
   * The model built from everything that validated. Present whenever the
   * document is a mapping, even when there are errors, so drafts can be drawn.
   * Null only for YAML syntax errors or a non-mapping document.
   */
  model: Model | null;
  /** the parsed YAML tree (the editable document), null on syntax errors */
  root: YNode | null;
  errors: Issue[];
  warnings: Issue[];
  /**
   * Findings of the consistency checks (analysis/checks.ts), each attached
   * to the place it is about. They describe the network, not the format:
   * they never make a model invalid. Empty while the format has errors.
   */
  findings: Issue[];
}

/** largest accepted coordinate in the layout section */
export const MAX_COORD = 1000000;

// keys per mapping kind: the single definition is yaml/schema.ts
const TOP_KEYS = SCHEMA.top;
const GROUP_KEYS = SCHEMA.group;
const DEVICE_KEYS = SCHEMA.device;
const LINK_KEYS = SCHEMA.link;
const LINK_END_KEYS = SCHEMA.linkEnd;
const ROUTE_KEYS = SCHEMA.route;
const NET_KEYS = SCHEMA.network;
const REL_KEYS = SCHEMA.relation;
const EP_KEYS = SCHEMA.endpoint;
const PROTO_KEYS = SCHEMA.protocol;
const ATTRS_HINT = ' (custom data belongs under "attrs:")';
/** the keys an opaque port may have (the rest of an interface's belong to a network stack) */
const OPAQUE_KEYS = ['id', 'label', 'stack', 'signal_role', 'side', 'description', 'attrs'];

// ------------------------------------------------------------ main entry

/** An address as an interface writes it, to compare with the others when the model is complete. */
interface AddrWritten {
  device: string;
  iface: string;
  where: string;
  node: YNode;
  path: string;
  address: string;
  linkLocal: boolean;
  anycast: boolean;
  vrf: string;
}

/**
 * The same address on two interfaces, unless the model separates them: parts
 * it does not connect, or different links that are link-local or in two VRFs.
 * (An anycast gateway: every device has the address, and says so.)
 */
function checkTwins(c: Ctx, model: Model, uses: Map<string, AddrWritten[]>): void {
  const parts = architectureParts(model);
  const segments = new Map<string, Set<string> | null>();
  const segment = (u: AddrWritten): Set<string> | null => {
    const k = u.device + ':' + u.iface;
    let s = segments.get(k);
    if (s === undefined) segments.set(k, (s = segmentOf(model, u.device, u.iface)));
    return s;
  };
  // (each address's earlier uses are looked up by what could make them meet, never compared pair by pair: a file
  // may write one address on thousands of interfaces)
  uses.forEach((list) => {
    if (list.length < 2) return;
    // the first use in each bucket, per part ('*': any part), and the first that is no anycast gateway
    const first = new Map<string, { any: number; plain: number }>();
    const put = (bucket: string, part: string, k: number): void => {
      for (const key of [bucket + '|' + part, bucket + '|*']) {
        const e = first.get(key) || first.set(key, { any: Infinity, plain: Infinity }).get(key)!;
        e.any = Math.min(e.any, k);
        if (!list[k].anycast) e.plain = Math.min(e.plain, k);
      }
    };
    const partOf = (u: AddrWritten): string => (joined(model, u.device) ? String(parts.get(u.device)) : 'loose');
    const find = (u: AddrWritten, bucket: string): number => {
      // (a device joined to nothing may be anywhere)
      const mine = partOf(u);
      let best = Infinity;
      for (const part of mine === 'loose' ? ['*'] : [mine, 'loose']) {
        const e = first.get(bucket + '|' + part);
        if (e) best = Math.min(best, u.anycast ? e.plain : e.any);
      }
      return best;
    };
    /** interface → the segment of an earlier use that reaches it */
    const reached = new Map<string, number>();
    const overlays = new Map<number, Set<string>>();
    let seen = 0;
    const takeSegments = (upTo: number): void => {
      for (; seen < upTo; seen++) {
        const o = list[seen];
        const part = partOf(o);
        const known = reached.get(o.device + ':' + o.iface);
        if (known !== undefined) {
          put('segment ' + known, part, seen);
          overlays.get(known)!.forEach((g) => put('overlay ' + g, part, seen));
          continue;
        }
        const s = segment(o);
        if (!s) {
          put('unknown', part, seen);
          continue;
        }
        put('segment ' + seen, part, seen);
        overlays.set(seen, overlaysOf(model, s));
        overlays.get(seen)!.forEach((g) => put('overlay ' + g, part, seen));
        for (const m of s) if (!reached.has(m)) reached.set(m, seen);
      }
    };
    for (let k = 0; k < list.length; k++) {
      const u = list[k];
      if (k) {
        let at = u.linkLocal ? Infinity : find(u, 'vrf ' + u.vrf);
        if (at === Infinity) {
          // another VRF, or link-local: they meet on one segment, or where a segment is not known
          takeSegments(k);
          const own = segment(u);
          const seg = reached.get(u.device + ':' + u.iface);
          at = own ? Math.min(find(u, 'unknown'), seg === undefined ? Infinity : find(u, 'segment ' + seg)) : find(u, 'all');
          // (a segment that reaches into an overlay may go on at its other ends)
          if (own) overlaysOf(model, own).forEach((g) => (at = Math.min(at, find(u, 'overlay ' + g))));
        }
        if (at !== Infinity) {
          const other = list[at];
          const silent = u.anycast ? other.where : u.where;
          c.warn(u.node, u.path, `address ${u.address} is also assigned to ${other.where}${u.anycast || other.anycast ? `, and ${silent} doesn't say that it is an anycast gateway (anycast: true)` : ''}`);
        }
      }
      put('vrf ' + u.vrf, partOf(u), k);
      put('all', partOf(u), k);
    }
  });
}

export function loadModel(
  text: string,
  yamlLimits: Partial<YamlLimits> = {},
  modelLimits: Partial<ModelLimits> = {},
): LoadResult {
  let root: YNode | null;
  try {
    root = parseYaml(text, yamlLimits);
  } catch (e) {
    if (e instanceof YamlError) {
      return { model: null, root: null, errors: [{ severity: 'error', line: e.line, path: '', message: 'YAML: ' + e.message }], warnings: [], findings: [] };
    }
    throw e;
  }
  return validate(root, modelLimits);
}

/**
 * YAML that is no NetAtlas model at all (a Kubernetes manifest, a playbook): neither the format's version nor any of its
 * sections. '' for anything that may be a model with mistakes.
 */
export function notAModel(root: YMap): string {
  if (!root.entries.size || root.entries.has('netatlas') || TOP_KEYS.some((k) => root.entries.has(k))) return '';
  return `this is YAML, but not a NetAtlas model: it has no "netatlas: ${FORMAT_VERSION}" line and none of a model's sections (devices, links, networks …)`;
}

export function validate(root: YNode | null, modelLimits: Partial<ModelLimits> = {}): LoadResult {
  const c = new Ctx({ ...DEFAULT_MODEL_LIMITS, ...modelLimits });
  let model: Model | null = null;
  try {
    model = build(root, c);
  } catch (e) {
    if (!(e instanceof TooManyErrors)) throw e;
    c.errors.push({ severity: 'error', line: 0, path: '', message: `stopped after ${c.errors.length} errors` });
    model = null;
  }
  return { model, root, errors: c.errors, warnings: c.warnings, findings: c.findings };
}

function build(root: YNode | null, c: Ctx): Model | null {
  const r = new Reader(c);
  const L = c.limits;
  if (!root) {
    const dummy: YNode = { kind: 'scalar', value: null, raw: '', quoted: false, line: 1, col: 1 };
    c.error(dummy, '', `the file is empty — a model starts with "netatlas: ${FORMAT_VERSION}"`);
    return null;
  }
  const top = r.map(root, '(document)');
  if (!top) return null;

  const verNode = get(top, 'netatlas');
  if (isNull(verNode)) {
    c.error(top, 'netatlas', `missing format version — add "netatlas: ${FORMAT_VERSION}" as the first line`, { key: 'netatlas', line: 1 });
  } else if (!(verNode!.kind === 'scalar' && verNode!.value === FORMAT_VERSION)) {
    c.error(verNode!, 'netatlas', `unsupported format version — the only supported model format is "netatlas: ${FORMAT_VERSION}"`);
  }
  // (after the version: a file that lacks it is better told so first)
  r.keys(top, TOP_KEYS, '', '', {}, 'top');
  const title = r.field(top, 'title', '', L.maxLabel) || 'Untitled network';
  const description = r.field(top, 'description', '', L.maxDescription);
  const docBaseNode = get(top, 'doc_base');
  let docBase = r.str(docBaseNode, 'doc_base', Number.MAX_SAFE_INTEGER); // whole: docBaseProblem refuses an overlong base
  if (docBase !== undefined) {
    const problem = docBaseProblem(docBase);
    if (problem) {
      c.error(docBaseNode as YNode, 'doc_base', `doc_base ${problem}`);
      docBase = undefined;
    } else docBase = docBase.trim();
  }
  const asOf = readDate(r, c, get(top, 'as_of'), 'as_of');
  // the attrs keys drawn on device boxes and cable labels: names, in their order (a key no object has draws nothing)
  let showAttrs: string[] | undefined;
  const showNode = get(top, 'show_attrs');
  if (showNode !== undefined) {
    showAttrs = [];
    r.list(showNode, 'show_attrs').forEach((n, i) => {
      const path = `show_attrs[${i}]`;
      if (i >= L.maxAttrs) {
        if (i === L.maxAttrs) c.error(n, 'show_attrs', `too many attribute keys: the limit is ${L.maxAttrs}`);
        return;
      }
      const k = isNull(n) ? '' : r.str(n, path, L.maxLabel);
      if (k === undefined) return;
      const key = k.trim();
      if (!key) c.error(n, path, 'an empty attribute key: write the key of an attribute (attrs), e.g. serial');
      else if ((showAttrs as string[]).indexOf(key) >= 0) c.warn(n, path, `"${key}" is listed twice in show_attrs`);
      else (showAttrs as string[]).push(key);
    });
  }

  // Every top-level entity shares one id namespace, so "over:" and selections are unambiguous.
  const ids = new Map<string, { kind: string; line: number }>();
  const claim = (id: string, kind: string, m: YMap, path: string): boolean => {
    const prev = ids.get(id);
    if (prev) {
      c.error(
        get(m, 'id') as YNode,
        path + '.id',
        `duplicate id "${id}" (already used by a ${prev.kind}${prev.line ? ' on line ' + prev.line : ''}; ids must be unique across all sections)`,
      );
      return false;
    }
    ids.set(id, { kind, line: m.line });
    return true;
  };

  const capped = (items: YNode[], max: number, path: string, what: string): YNode[] => {
    if (items.length > max) {
      c.error(items[max], path, `too many ${what}: ${items.length} (limit ${max})`);
      return items.slice(0, max);
    }
    return items;
  };

  // ---------------------------------------------------------- protocols
  const protocols = builtinProtocols();
  const services = builtinServices();
  const protoItems = capped(r.list(get(top, 'protocols'), 'protocols'), L.maxProtocols, 'protocols', 'protocol definitions');
  const seenProto = new Set<string>();
  protoItems.forEach((n, i) => {
    const path = `protocols[${i}]`;
    const m = r.map(n, path);
    if (!m) return;
    r.keys(m, PROTO_KEYS, path);
    const rawId = r.reqStr(m, 'id', path, 40);
    if (rawId === undefined) return;
    const id = normalizeProtocol(rawId);
    const idNode = get(m, 'id') as YNode;
    if (!PROTO_RE.test(id)) {
      c.error(idNode, path + '.id', `invalid protocol id "${rawId}": use lowercase letters, digits and _ . + -`);
      return;
    }
    if (seenProto.has(id)) {
      c.error(idNode, path + '.id', `protocol "${id}" is defined twice`);
      return;
    }
    seenProto.add(id);
    const base = protocols.get(id);
    const catS = r.field(m, 'category', path, 40);
    let category: Category = base ? base.category : 'other';
    if (catS !== undefined) {
      if (CATEGORIES.indexOf(catS as Category) < 0) {
        c.error(get(m, 'category') as YNode, path + '.category', `unknown category "${catS}"${suggest(catS, CATEGORIES)}`);
      } else category = catS as Category;
    } else if (!base) {
      c.warn(m, path, `protocol "${id}" has no category; using "other" (choose one of ${CATEGORIES.join(', ')})`, { key: 'category' });
    }
    const color = r.field(m, 'color', path, 20);
    if (color !== undefined && !COLOR_RE.test(color)) {
      c.error(get(m, 'color') as YNode, path + '.color', `invalid color "${color}": use #rgb or #rrggbb`);
    }
    const styleS = r.field(m, 'style', path, 20);
    let style: LineStyle = catS !== undefined || !base ? DEFAULT_STYLE[category] : base.style;
    if (styleS !== undefined) {
      if (LINE_STYLES.indexOf(styleS as LineStyle) < 0) {
        c.error(get(m, 'style') as YNode, path + '.style', `unknown style "${styleS}"${suggest(styleS, LINE_STYLES)}`);
      } else style = styleS as LineStyle;
    }
    const service = readServiceDefinition(r, c, m, path, id, rawId, r.field(m, 'label', path, 60) || (base ? base.label : rawId));
    if (service) {
      if (BUILTIN_SERVICE_IDS.indexOf(id) >= 0) c.error(get(m, get(m, 'params') ? 'params' : 'router_id') as YNode, path + '.params', `"${id}" is a built-in routing service: its parameters are fixed (define a protocol of your own to declare others)`);
      else services.set(id, service);
    }
    protocols.set(id, {
      id,
      label: r.field(m, 'label', path, 60) || (base ? base.label : rawId),
      category,
      color: color && COLOR_RE.test(color) ? color : base ? base.color : lookupProtocol(new Map(), id).color,
      style,
      description: r.field(m, 'description', path, L.maxDescription),
      custom: true,
    });
  });

  // ------------------------------------------------------------- groups
  const groups: Group[] = [];
  const groupNodes = new Map<string, YMap>();
  capped(r.list(get(top, 'groups'), 'groups'), L.maxGroups, 'groups', 'groups').forEach((n, i) => {
    const path = `groups[${i}]`;
    const m = r.map(n, path);
    if (!m) return;
    r.keys(m, GROUP_KEYS, path, ATTRS_HINT, {}, 'group');
    const id = r.id(m, path);
    if (!id || !claim(id, 'group', m, path)) return;
    const gpath = `groups.${id}`;
    groupNodes.set(id, m);
    const kind = (r.field(m, 'kind', gpath, 40) || '').toLowerCase();
    // a public cloud's group names its provider; no other group has one
    const provider = r.field(m, 'provider', gpath, 40);
    if (provider !== undefined && !CLOUD_GROUP_KINDS.some((k) => k.id === kind)) c.error(get(m, 'provider') as YNode, gpath + '.provider', `"provider" is a cloud group's (kind ${CLOUD_GROUP_KINDS.map((k) => k.id).join(', ')}); group "${id}" is ${kind ? `a ${kind}` : 'of no kind'} — delete it or set the kind`);
    groups.push({
      id,
      label: r.field(m, 'label', gpath, L.maxLabel) || id,
      kind,
      ...(provider !== undefined && CLOUD_GROUP_KINDS.some((k) => k.id === kind) ? { provider } : {}),
      parent: r.field(m, 'parent', gpath, 200),
      description: r.field(m, 'description', gpath, L.maxDescription),
      doc: r.doc(m, gpath),
      attrs: r.attrs(get(m, 'attrs'), gpath + '.attrs'),
      line: m.line,
    });
  });
  const groupMap = new Map(groups.map((g) => [g.id, g] as [string, Group]));
  for (const g of groups) {
    if (g.parent === undefined) continue;
    if (!groupMap.has(g.parent)) {
      const pn = get(groupNodes.get(g.id) as YMap, 'parent') as YNode;
      c.error(pn, `groups.${g.id}.parent`, `unknown parent group "${g.parent}"${suggest(g.parent, groupMap.keys())}`);
      g.parent = undefined;
    }
  }
  for (const g of groups) {
    const seen = new Set<string>([g.id]);
    let p = g.parent;
    let depth = 1;
    while (p !== undefined) {
      const pn = (get(groupNodes.get(g.id) as YMap, 'parent') as YNode) || (groupNodes.get(g.id) as YMap);
      if (seen.has(p)) {
        c.error(pn, `groups.${g.id}.parent`, `group parent chain forms a cycle (${Array.from(seen).join(' → ')} → ${p})`);
        g.parent = undefined;
        break;
      }
      seen.add(p);
      if (++depth > L.maxGroupDepth) {
        c.error(pn, `groups.${g.id}.parent`, `groups are nested deeper than ${L.maxGroupDepth} levels`);
        g.parent = undefined;
        break;
      }
      p = (groupMap.get(p) as Group).parent;
    }
  }

  // the objects' simulation: blocks, checked against the whole model at the end
  const simBlocks: Array<{ kind: 'network' | 'relation'; ref: string; block: SimBlock }> = [];
  // the servers' DHCP and DNS services, checked against the whole model at the end
  const svcNodes: NetServiceNodes[] = [];
  const svcBlocks: ServiceNodes[] = [];
  // where each device's virtualization is written (its host, its Hypervisor and Container engine services)
  const virtNodes = new Map<string, VirtNodes>();
  // where each device's kind, purpose, port pairs and appliance functions are written
  const modelNodes: Array<{ dev: Device; nodes: DeviceModelNodes }> = [];

  // ------------------------------------------------------------ devices
  const devices: Device[] = [];
  const interfaces = new Map<string, Interface>();
  /** "device:port" -> an opaque port (never an Interface: no network stack) */
  const opaquePorts = new Map<string, OpaquePort>();
  /** "device:iface" -> the YAML node of each address in Interface.addresses (same order) */
  const ifaceAddrNodes = new Map<string, YNode[]>();
  /** "device:iface" -> where the interface is declared, e.g. "devices.r1.logical_interfaces[1]" */
  const ifacePaths = new Map<string, string>();
  /** canonical address -> first "device:iface" using it */
  const addrOwner = new Map<string, { where: string; node: YNode; anycast: boolean }>();
  const addrUses = new Map<string, AddrWritten[]>();
  const isTrue = (n: YNode | undefined): boolean => !!n && n.kind === 'scalar' && n.value === true;
  /** "device:iface" -> the node of a virtual interface's "vlan" */
  const vlanNodes = new Map<string, YNode>();
  /** DNS name key -> the device that configures it first */
  const dnsOwner = new Map<string, string>();
  /** tunnel destinations: checked once every device is read */
  const destinations: Array<{ iface: Interface; node: YNode; path: string }> = [];
  /** where things are declared, for attaching check findings: device id / "device:iface" / "device:index" -> entry and path */
  const devNodes = new Map<string, { node: YMap; path: string }>();
  const ifaceNodes = new Map<string, YMap>();
  const routeNodes = new Map<string, { node: YMap; path: string }>();
  const policyNodes: PolicyNodes[] = [];
  capped(r.list(get(top, 'devices'), 'devices'), L.maxDevices, 'devices', 'devices').forEach((n, i) => {
    const path = `devices[${i}]`;
    const m = r.map(n, path);
    if (!m) return;
    r.keys(m, withVendorKeys(m, DEVICE_KEYS), path, ATTRS_HINT, {}, 'device');
    const id = r.id(m, path);
    if (!id) return;
    const dpath = `devices.${id}`;
    if (!claim(id, 'device', m, path)) return;
    const group = r.field(m, 'group', dpath, 200);
    if (group !== undefined && !groupMap.has(group)) {
      c.error(get(m, 'group') as YNode, dpath + '.group', `unknown group "${group}"${suggest(group, groupMap.keys())}`);
    }
    let tier: number | undefined;
    const tierN = get(m, 'tier');
    if (!isNull(tierN)) {
      const t = tierN as YNode;
      if (t.kind !== 'scalar' || typeof t.value !== 'number' || !Number.isInteger(t.value) || t.value < 0 || t.value > 9) {
        c.error(t, dpath + '.tier', 'tier must be an integer from 0 (top) to 9 (bottom)');
      } else tier = t.value;
    }
    const dtype = deviceType(r, m, dpath, c);
    // layer3 ("Supports Layer 3"): where it changes what the device does (a switch, a VM: a virtual router or firewall)
    const l3Node = get(m, 'layer3');
    const layer3 = r.bool(l3Node, dpath + '.layer3');
    const l3Type = layer3Option(dtype);
    if (layer3 !== undefined && !l3Type) {
      c.error(l3Node as YNode, dpath + '.layer3', `layer3 is for switches and VMs (a switch or a VM routes with layer3: true); "${id}" is ${dtype === NO_DEVICE_TYPE ? 'a device without a type' : withArticle(deviceTypeLabel(dtype) || dtype)}, whose layer follows from its type`);
    }
    // unmanaged: a switch without an IP stack, configuration or VLANs (a VLAN-unaware learning bridge); never with layer3
    const umNode = get(m, 'unmanaged');
    const unmanagedV = r.bool(umNode, dpath + '.unmanaged');
    const unmanaged = unmanagedV === true && unmanagedOption(dtype);
    if (unmanagedV !== undefined && !unmanagedOption(dtype)) {
      c.error(umNode as YNode, dpath + '.unmanaged', `unmanaged is for switches; "${id}" is ${dtype === NO_DEVICE_TYPE ? 'a device without a type' : withArticle(deviceTypeLabel(dtype) || dtype)}: delete "unmanaged"`);
    }
    if (unmanaged && layer3 === true) {
      c.error(l3Node as YNode, dpath + '.layer3', `"${id}" is an unmanaged switch: it routes nothing — delete "layer3" or "unmanaged"`);
    }
    const dev: Device = {
      id,
      label: r.field(m, 'label', dpath, L.maxLabel) || id,
      hostname: readHostname(r, c, m, dpath),
      type: dtype,
      layer3: l3Type && layer3 === true && !unmanaged ? true : undefined,
      unmanaged: unmanaged ? true : undefined,
      simulation: undefined,
      group: group !== undefined && groupMap.has(group) ? group : undefined,
      tier,
      description: r.field(m, 'description', dpath, L.maxDescription),
      doc: r.doc(m, dpath),
      attrs: r.attrs(get(m, 'attrs'), dpath + '.attrs'),
      interfaces: [],
      opaquePorts: [],
      opaqueTransit: [],
      logical: [],
      dnsNames: [],
      routes: [],
      services: [],
      portPairs: [],
      management: [],
      line: m.line,
    };
    // the edges its ports sit on (presentation only: a problem is a warning)
    const portSides = readPortSides(c, m, dpath);
    if (portSides) dev.portSides = portSides;
    const devLogicalSide = readLogicalSide(c, m, dpath);
    if (devLogicalSide) dev.logicalSide = devLogicalSide;
    // its kind, role, mode, a System's purpose and icon, its port pairs and management interfaces; the appliance functions
    const mnodes: DeviceModelNodes = { device: id, map: m, path: dpath };
    modelNodes.push({ dev, nodes: mnodes });
    readDeviceModel(r, c, m, dpath, dev, mnodes);
    readAntenna(r, c, m, dpath, dev);
    // a switch's IGMP / MLD snooping per VLAN (its own configuration, not a simulation attribute)
    dev.snooping = readSnooping(r, c, m, dpath, dev);
    // its services by the registry (which it may run, its built-in functions, the ones without a reader of their own), then the appliance functions
    svcBlocks.push(readServiceBlock(r, c, get(m, 'services'), dpath + '.services', dev, m));
    readApplianceFunctions(r, c, get(m, 'services'), dpath + '.services', dev, mnodes);
    // its simulation attributes: those of what it is (its type, layer, mode, purpose)
    dev.simulation = readDeviceSimulation(r, c, get(m, 'simulation'), dpath + '.simulation', id, dev);
    // a guest's host (and its location, the host's); a VM's and a container's own fields
    const vnodes: VirtNodes = { device: id };
    virtNodes.set(id, vnodes);
    readGuestFields(r, c, m, dpath, dev, vnodes, (gid) => inCloudGroup(groupMap, gid));
    // the routing services it enables (Layer 3+ devices only); the router IDs are resolved once its loopbacks are read
    const svcRids: Array<{ svc: ServiceConfig; text: string; node: YNode; path: string }> = [];
    const protoNode = get(m, 'protocols');
    if (!isNull(protoNode)) {
      if (isLayer2Switch(dev)) {
        c.error(protoNode as YNode, dpath + '.protocols', `"${id}" is a Layer 2 switch: it runs no routing protocols (set layer3: true to make it a Layer 3 switch)`);
      } else if (!capabilities(dev).routingProtocols) {
        const what = dev.type === NO_DEVICE_TYPE ? 'a device without a type' : `${withArticle(deviceTypeLabel(dev.type) || dev.type)} (${dev.type}${dev.mode ? ', ' + dev.mode : ''}${dev.purpose ? ', ' + dev.purpose : ''})`;
        c.error(protoNode as YNode, dpath + '.protocols', `"${id}" is ${what}: only Layer 3+ devices (${ROUTING_PROTOCOL_TYPES.join(', ')}; a switch or VM with layer3: true; a System that is a Layer 3 forwarder) run routing protocols`);
      } else dev.services = readServices(r, c, protoNode as YNode, dpath + '.protocols', services, 'device', id, svcRids);
    }
    // a server's DHCP and DNS servers; a host's static DNS servers
    const ns = readNetServices(r, c, get(m, 'services'), dpath + '.services', dev);
    if (ns) {
      dev.netServices = ns.services;
      svcNodes.push(ns.nodes);
    }
    // a server's Hypervisor and Container engine (a VM's Container engine)
    readVirtServices(r, c, get(m, 'services'), dpath + '.services', dev, vnodes);
    const dsN = get(m, 'dns_servers');
    if (!isNull(dsN)) dev.dnsServers = readAddressList(r, c, dsN, dpath + '.dns_servers');
    devNodes.set(id, { node: m, path: dpath });
    let count = 0;
    /** address -> id of the interface of this device that has it (first one) */
    const ownAddrs = new Map<string, string>();
    /** tunnel sources of this device that name an interface: checked once all its interfaces are read */
    const sources: Array<{ iface: Interface; node: YNode; path: string }> = [];
    /** physical interface id -> the aggregate that lists it as a member (first one) */
    const memberOf = new Map<string, string>();
    /**
     * One interface of this device. `interfaces` holds the physical ones,
     * `logical_interfaces` the loopback, virtual and tunnel interfaces. Both
     * lists share the device's id namespace, so "device:interface" names
     * exactly one interface.
     */
    const readIface = (inode: YNode, ipath: string, where: 'interface' | 'logical'): Interface | null => {
      let im: YMap | null;
      if (inode.kind === 'scalar' && where === 'interface') {
        // shorthand: "- eth0"
        im = { kind: 'map', entries: new Map([['id', { key: 'id', keyLine: inode.line, value: inode }]]), line: inode.line, col: inode.col };
      } else im = r.map(inode, ipath);
      if (!im) return null;
      r.keys(im, withVendorKeys(im, SCHEMA[where]), ipath, ATTRS_HINT, {}, 'interface');
      const iid = r.id(im, ipath, IFACE_RE, 'interface id');
      if (!iid) return null;
      const key = ifaceKey(id, iid);
      if (opaquePorts.has(key)) {
        c.error(get(im, 'id') as YNode, ipath + '.id', `duplicate interface "${iid}" on device "${id}" (already used by an opaque port; every port and interface of a device has its own id)`);
        return null;
      }
      const prev = interfaces.get(key);
      if (prev) {
        c.error(
          get(im, 'id') as YNode,
          ipath + '.id',
          `duplicate interface "${iid}" on device "${id}" (already used by ${describeIface(prev)}; physical and logical interfaces share one set of ids per device)`,
        );
        return null;
      }
      if (interfaces.size >= L.maxInterfaces) {
        c.error(im, ipath, `too many interfaces in total (limit ${L.maxInterfaces})`);
        return null;
      }
      if (++count > L.maxInterfacesPerDevice) {
        c.error(im, ipath, `too many interfaces on one device (limit ${L.maxInterfacesPerDevice}, physical and logical together)`);
        return null;
      }
      // an opaque port (`stack: opaque`): no network stack — none of a network port's keys; it is never an Interface
      const stackNode = get(im, 'stack');
      const stack = isNull(stackNode) ? undefined : r.str(stackNode as YNode, ipath + '.stack', 20);
      if (stack !== undefined && stack !== 'opaque' && stack !== 'network') c.error(stackNode as YNode, ipath + '.stack', `"${stack}" is not a stack: use opaque (a USB, serial, bus or backplane port without a network stack) or leave it out (a network port)`);
      if (stack === 'opaque') {
        if (isGuestType(dev.type) && !dev.cloudInstance) {
          c.error(im, ipath, `a ${isVm(dev) ? 'VM' : 'container'} has no ports of its own: an opaque port belongs to a physical device`);
          return null;
        }
        for (const [k, e] of im.entries) {
          if (OPAQUE_KEYS.indexOf(k) >= 0 || SCHEMA.interface.indexOf(k) < 0) continue;
          c.error(e.value, `${ipath}.${k}`, `an opaque port has no network stack: "${k}" belongs to a network port (remove it here, or remove "stack: opaque")`);
        }
        const op: OpaquePort = { id: iid, device: id, label: r.field(im, 'label', ipath, L.maxLabel), description: r.field(im, 'description', ipath, L.maxDescription), attrs: r.attrs(get(im, 'attrs'), ipath + '.attrs'), line: im.line };
        const opSide = readSide(c, im, ipath);
        if (opSide) op.side = opSide;
        const opRole = readSignalRole(r, c, im, ipath);
        if (opRole) op.signalRole = opRole;
        opaquePorts.set(key, op);
        dev.opaquePorts.push(op);
        return null;
      }
      if (where === 'interface' && !isNull(get(im, 'signal_role'))) c.error(get(im, 'signal_role') as YNode, `${ipath}.signal_role`, 'only an opaque port carries a timing or navigation signal: write stack: opaque, or delete "signal_role"');
      let type: InterfaceKind = 'physical';
      if (where === 'interface' && isGuestType(dev.type) && !dev.cloudInstance) {
        // a guest has no ports: it reaches the network through its host
        c.error(
          im,
          ipath,
          isVm(dev)
            ? `VM "${id}" has no physical interfaces: its network interfaces are virtual NICs (logical_interfaces with type: vnic, each on a port group of its host, or a host port by passthrough)`
            : `container "${id}" has no physical interfaces: its network interfaces are attachments to its host's container networks (logical_interfaces with type: veth)`,
        );
        return null;
      }
      if (where === 'logical') {
        // a draft without a (valid) type is kept as a virtual interface, the kind with the fewest rules
        type = 'virtual';
        const t = r.reqStr(im, 'type', ipath, 40);
        if (t !== undefined) {
          if (LOGICAL_IFACE_TYPES.indexOf(t as InterfaceKind) >= 0) type = t as InterfaceKind;
          else {
            c.error(
              get(im, 'type') as YNode,
              ipath + '.type',
              `"${t}" is not a logical interface type: use "loopback", "virtual", "tunnel", "vnic" (a VM's virtual NIC) or "veth" (a container's network attachment)` +
                (t === 'physical' ? ' (a physical interface belongs in the "interfaces:" list of the device)' : ' (an SVI, a VLAN interface, a bond or a subinterface is "virtual")'),
            );
          }
        }
      }
      const isLoop = type === 'loopback';
      const kind = isLoop ? 'loopback' : 'interface';
      // how it gets its IPv4 address: written (static, the default) or by DHCP (`ipv4: dhcp`), never an address
      const v4n = get(im, 'ipv4');
      const v4 = isNull(v4n) ? undefined : r.str(v4n as YNode, ipath + '.ipv4', 20);
      if (v4 !== undefined && v4 !== 'dhcp' && v4 !== 'pppoe' && v4 !== 'static') c.error(v4n as YNode, ipath + '.ipv4', `"${v4}" is not an IPv4 method: use dhcp (it obtains its IPv4 address by DHCP), pppoe (the provider assigns it with a PPPoE session) or static (its addresses are written under "ip:")`);
      const dhcp = v4 === 'dhcp';
      const pppoe = readPppoeClient(r, c, im, ipath, v4 === 'pppoe', type, iid);
      const ipNode = get(im, 'ip');
      const addrNodes = r.list(ipNode, ipath + '.ip', true);
      const addrs: string[] = [];
      const addrsAt: YNode[] = [];
      const written: AddrWritten[] = [];
      const seenHere = new Set<string>();
      addrNodes.forEach((an, j) => {
        const a = r.str(an, `${ipath}.ip[${j}]`, 64);
        if (a === undefined) {
          if (isLoop) c.error(an, `${ipath}.ip[${j}]`, 'empty address');
          return;
        }
        addrs.push(a);
        addrsAt.push(an);
        const p = parsePrefix(a, !isLoop ? false : true);
        if (!p) {
          const why =
            a.toLowerCase() === 'dhcp'
              ? isLoop
                ? '"dhcp" is not an address, and a loopback cannot obtain its address by DHCP: write its address with prefix length'
                : '"dhcp" is not an address: to say that the interface obtains its IPv4 address by DHCP, delete it here and set "ipv4: dhcp"'
              : prefixProblem(a) || `"${a}" is not a valid address`;
          if (isLoop) c.error(an, `${ipath}.ip[${j}]`, `invalid loopback address: ${why}`);
          else c.warn(an, `${ipath}.ip[${j}]`, `${why}; it is shown as written`);
          return;
        }
        const k2 = addrKey(p);
        if (seenHere.has(k2)) {
          c.error(an, `${ipath}.ip[${j}]`, `address ${a} is listed twice on ${kind} "${iid}"`);
          return;
        }
        seenHere.add(k2);
        if (!ownAddrs.has(k2)) ownAddrs.set(k2, iid);
        const use: AddrWritten = { device: id, iface: iid, where: key, node: an, path: `${ipath}.ip[${j}]`, address: a.split('/')[0], linkLocal: isLinkLocal(p.bytes, p.version), anycast: isTrue(get(im, 'anycast')), vrf: '' };
        (addrUses.get(k2) || addrUses.set(k2, []).get(k2)!).push(use);
        written.push(use);
        if (!addrOwner.has(k2)) addrOwner.set(k2, { where: key, node: an, anycast: use.anycast });
      });
      if (dhcp && isLoop) {
        // an address of the device itself is always configured; the flag is reported, not dropped
        c.error(
          v4n as YNode,
          ipath + '.ipv4',
          `loopback "${iid}" cannot obtain its address by DHCP: a loopback's addresses are always configured — delete "ipv4: dhcp" and write its address under "ip:"`,
        );
      } else if (v4 === 'pppoe' && addrs.some((a) => a.indexOf(':') < 0)) {
        c.error(ipNode as YNode, ipath + '.ip', `${kind} "${iid}" has "ipv4: pppoe" and manually configured IPv4 addresses; the provider assigns its IPv4 address — delete the IPv4 addresses under "ip:" or delete "ipv4: pppoe"`);
      } else if (dhcp && addrs.some((a) => a.indexOf(':') < 0)) {
        // both are kept as written and reported: neither the method nor the addresses are discarded
        c.error(
          ipNode as YNode,
          ipath + '.ip',
          `${kind} "${iid}" has "ipv4: dhcp" and manually configured IPv4 addresses; its IPv4 address either comes from DHCP or is written — delete the IPv4 addresses under "ip:" or delete "ipv4: dhcp"`,
        );
      }
      if (isLoop && !addrs.length) {
        c.error(ipNode && !isNull(ipNode) ? ipNode : im, ipath + '.ip', `loopback "${iid}" needs at least one IPv4 or IPv6 address with prefix length (e.g. 10.255.0.1/32 or 2001:db8::1/128)`, ipNode && !isNull(ipNode) ? {} : { key: 'ip' });
      }
      const iface: Interface = {
        id: iid,
        device: id,
        label: r.field(im, 'label', ipath, L.maxLabel),
        type,
        dhcp,
        ...(pppoe ? { pppoe } : {}),
        addresses: addrs,
        vrf: r.field(im, 'vrf', ipath, 100),
        mac: readMac(r, c, im, ipath),
        mtu: r.int(get(im, 'mtu'), ipath + '.mtu', 68, 65535, 'MTU'),
        adminState: readAdminState(r, c, im, ipath),
        vlans: [],
        members: [],
        services: [],
        description: r.field(im, 'description', ipath, L.maxDescription),
        attrs: r.attrs(get(im, 'attrs'), ipath + '.attrs'),
        line: im.line,
      };
      for (const u of written) u.vrf = iface.vrf || '';
      // the edges its port sits on in the two views (presentation only: a problem is a warning)
      const side = readSide(c, im, ipath);
      if (side) iface.side = side;
      const logicalSide = readLogicalSide(c, im, ipath);
      if (logicalSide) iface.logicalSide = logicalSide;
      // its IPv6 method and, a router's, its router advertisements
      readIpv6(r, c, im, ipath, iface, dev);
      checkRaPrefixes(c, iface, im, ipath);
      // settings per interface of services the device enables (a VRRP group …)
      const ip = get(im, 'protocols');
      if (!isNull(ip)) iface.services = readServices(r, c, ip as YNode, ipath + '.protocols', services, 'interface', id, [], dev);
      // the groups it joins and the streams it sends (the protocol simulation)
      // a DHCP relay (helper addresses): a routed interface with an address forwards its subnet's DHCP to them
      const relN = get(im, 'dhcp_relay');
      if (!isNull(relN)) {
        const list = readAddressList(r, c, relN, ipath + '.dhcp_relay', true);
        if (deviceRoutingRole(dev) !== 'router' || !addrs.length) c.error(relN as YNode, ipath + '.dhcp_relay', `a DHCP relay is a routed interface's (a router's, a Layer 3 switch's …) with an address; "${iid}" of "${id}" ${deviceRoutingRole(dev) !== 'router' ? 'is on a device that does not route' : 'has no address'}`);
        else if (list.length) iface.dhcpRelay = list;
      }
      // (its IGMP version is the device's)
      const igmpVer = dev.simulation && dev.simulation.get('igmp-version');
      const mn = get(im, 'multicast');
      if (!isNull(mn)) iface.multicast = readMulticast(r, c, mn as YNode, ipath + '.multicast', iid, addrs.length > 0, igmpVer === 'v2');
      // a port's (or an aggregate's) layer 2: its VLANs (access or trunk), a trunk's native VLAN, or routed
      if (type === 'physical' || type === 'virtual') readPortVlans(r, c, im, ipath, iface, dev);
      else for (const k of ['vlans', 'native', 'routed']) if (!isNull(get(im, k))) c.error(get(im, k) as YNode, `${ipath}.${k}`, `"${k}" applies to a port or an aggregate; "${iid}" is a ${type} interface — delete this key`);
      // a VM's virtual NIC (or a hypervisor's host interface), a container's network attachment
      if (type === 'vnic' || type === 'veth') readVirtIface(r, c, im, ipath, iface, dev);
      else if (where === 'logical') {
        for (const k of ['port_group', 'passthrough', 'vf', 'role']) if (!isNull(get(im, k))) c.error(get(im, k) as YNode, `${ipath}.${k}`, `"${k}" applies to a vnic (a VM's virtual NIC, a hypervisor's host interface); "${iid}" is a ${type} interface — delete this key or change the type`);
        for (const k of ['network', 'aliases', 'publish']) if (!isNull(get(im, k))) c.error(get(im, k) as YNode, `${ipath}.${k}`, `"${k}" applies to a veth (a container's network attachment); "${iid}" is a ${type} interface — delete this key or change the type`);
      }
      if (where === 'logical') {
        // Each association belongs to one type; on another type it is an error, not silently ignored.
        const only = (k: string, t: InterfaceKind, what: string): boolean => {
          const n = get(im as YMap, k);
          if (isNull(n)) return false;
          if (type === t) return true;
          c.error(n as YNode, `${ipath}.${k}`, `"${k}" applies to a ${t} interface only (${what}); "${iid}" is a ${type} interface — delete this key or change the type`);
          return false;
        };
        if (only('members', 'virtual', 'the member ports of a bond or aggregate')) {
          // member ports of an aggregate: physical interfaces of this device, each once
          r.list(get(im, 'members'), ipath + '.members', true).forEach((mn, j) => {
            const mp = `${ipath}.members[${j}]`;
            const mid = r.str(mn, mp, 200);
            if (mid === undefined) return;
            const target = interfaces.get(ifaceKey(id, mid));
            if (!target) {
              const ports = dev.interfaces.map((x) => x.id);
              c.error(mn, mp, `device "${id}" has no physical interface "${mid}"` + (ports.length ? suggest(mid, ports) : ' (the device declares no physical interfaces)'));
            } else if (target.type !== 'physical') {
              c.error(mn, mp, `"${mid}" is ${describeIface(target)}: the members of an aggregate are physical interfaces of the same device`);
            } else if (iface.members.indexOf(mid) >= 0) {
              c.error(mn, mp, `member port "${mid}" is listed twice`);
            } else {
              iface.members.push(mid);
              const other = memberOf.get(mid);
              if (other !== undefined) c.warn(mn, mp, `port "${mid}" is also a member of "${other}"; a port normally belongs to one aggregate`);
              else memberOf.set(mid, iid);
            }
          });
        }
        if (only('min_links', 'virtual', 'how many member links an aggregate needs')) {
          const ml = r.int(get(im, 'min_links'), ipath + '.min_links', 1, 64, 'minimum number of links');
          if (ml !== undefined && !iface.members.length) c.error(get(im, 'min_links') as YNode, ipath + '.min_links', `"min_links" applies to an aggregate: "${iid}" has no member ports`);
          else if (ml !== undefined) iface.minLinks = ml;
        }
        if (only('vlan', 'virtual', 'the VLAN a VLAN interface belongs to')) {
          iface.vlan = r.vlanId(get(im, 'vlan'), ipath + '.vlan');
          vlanNodes.set(key, get(im, 'vlan') as YNode);
          if (iface.members.length) c.error(get(im, 'vlan') as YNode, ipath + '.vlan', `"${iid}" is an aggregate (it has member ports): it carries VLANs with "vlans", it is not the interface of one VLAN — a VLAN interface binds to its bridge ports by itself`);
        }
        // an aggregate's VLANs (its members take them); on another virtual interface they mean nothing
        if (type === 'virtual' && !iface.members.length) {
          for (const k of ['vlans', 'native', 'routed']) {
            if (isNull(get(im, k))) continue;
            c.error(get(im, k) as YNode, `${ipath}.${k}`, `"${k}" applies to a port or an aggregate (with member ports); "${iid}" has no member ports — a VLAN interface's VLAN is "vlan", and it binds to the ports of that VLAN by itself`);
          }
          iface.vlans = [];
          iface.native = undefined;
          iface.routed = undefined;
        }
        for (const k of ['source', 'destination'] as Array<'source' | 'destination'>) {
          if (!only(k, 'tunnel', k === 'source' ? 'the local interface or address a tunnel is sourced from' : 'the remote end of a tunnel')) continue;
          const text = r.field(im, k, ipath, 200);
          if (text === undefined) continue;
          const end: TunnelEnd = { text };
          const addr = parsePrefix(text, false);
          if (addr) end.address = text;
          iface[k] = end;
          const node = get(im, k) as YNode;
          if (k === 'source') sources.push({ iface, node, path: `${ipath}.source` });
          else destinations.push({ iface, node, path: `${ipath}.destination` });
        }
      }
      readPortKeys(r, c, im, ipath, iface, dev);
      interfaces.set(key, iface);
      ifaceAddrNodes.set(key, addrsAt);
      ifacePaths.set(key, ipath);
      ifaceNodes.set(key, im);
      return iface;
    };
    r.list(get(m, 'interfaces'), dpath + '.interfaces').forEach((inode, k) => {
      const i = readIface(inode, `${dpath}.interfaces[${k}]`, 'interface');
      if (i) dev.interfaces.push(i);
    });
    r.list(get(m, 'logical_interfaces'), dpath + '.logical_interfaces').forEach((inode, k) => {
      const i = readIface(inode, `${dpath}.logical_interfaces[${k}]`, 'logical');
      if (i) dev.logical.push(i);
    });
    dev.opaqueTransit = readOpaqueTransit(r, c, m, dpath, dev);
    dev.dnsNames = readDnsNames(r, c, m, dpath, dev, dnsOwner);
    dev.routes = readRoutes(r, c, m, dpath, dev, routeNodes);
    readVrfs(r, c, m, dpath, dev);
    const pol = readNetPolicy(r, c, m, dpath, dev, policyNodes);
    if (pol) dev.policy = pol;
    // the router IDs: the device's (shared by its protocols) and a protocol's own; applicable only with a protocol that uses one
    const ridNode = get(m, 'router_id');
    const ridText = r.field(m, 'router_id', dpath, 64);
    if (ridText !== undefined) {
      const v = resolveRouterId(c, dev, ridText, ridNode as YNode, dpath + '.router_id');
      if (v) dev.routerId = v;
      const users = dev.services.filter((s) => {
        const def = services.get(s.id);
        return !!def && usesRouterId(def);
      });
      if (!users.length) {
        const which = Array.from(services.values()).filter(usesRouterId).map((s) => s.label);
        c.warn(ridNode as YNode, dpath + '.router_id', `router_id is not applicable: none of the protocols "${id}" enables uses a router ID (${which.join(', ')} do); enable one or remove it`);
      }
    }
    for (const s of svcRids) {
      const v = resolveRouterId(c, dev, s.text, s.node, s.path);
      if (v) s.svc.routerId = v;
    }
    // its ports' VLANs: members take their aggregate's, a switch says what every port carries, no address on a switch port
    const portNodes = new Map<string, { node: YMap; path: string }>();
    for (const i of deviceInterfaces(dev)) {
      const k = ifaceKey(id, i.id);
      portNodes.set(k, { node: ifaceNodes.get(k) as YMap, path: ifacePaths.get(k) as string });
    }
    portRules(c, dev, portNodes, memberOf);
    if (dev.unmanaged) unmanagedRules(c, m, dpath, dev, portNodes);
    checkSnoopingVlans(c, m, dpath, dev);
    if (isLayer2Switch(dev)) layer2SwitchRules(c, m, dpath, dev);
    for (const s of dev.services) {
      const def = services.get(s.id);
      if (!def || def.routerId !== 'required' || s.routerId || dev.routerId || svcRids.some((x) => x.svc === s) || ridText !== undefined) continue;
      const sn = protoNode && !isNull(protoNode) && (protoNode as YNode).kind === 'map' ? get(protoNode as YMap, s.id) : undefined;
      c.error(sn && !isNull(sn) ? (sn as YNode) : (protoNode as YNode), `${dpath}.protocols.${s.id}`, `${def.label} needs a router ID: set the device's router_id (a loopback or an IPv4 address), or ${def.label}'s own router_id`, sn && !isNull(sn) ? { key: ROUTER_ID_KEY } : {});
    }
    // tunnel sources: an address (its interface is then derived), or any other interface of this device
    for (const s of sources) {
      const end = s.iface.source as TunnelEnd;
      end.device = id;
      if (end.address !== undefined) {
        const own = ownAddrs.get(addrKey(parsePrefix(end.address, false) as IpPrefix));
        if (own !== undefined && own !== s.iface.id) end.iface = own;
        else c.warn(s.node, s.path, `source address ${end.address} is not an address of an interface of "${id}"; the tunnel's source interface can't be derived`);
        continue;
      }
      const target = interfaces.get(ifaceKey(id, end.text));
      if (!target) {
        const names = deviceInterfaces(dev).map((x) => x.id).filter((x) => x !== s.iface.id);
        c.error(s.node, s.path, `tunnel source "${end.text}" is neither an IP address nor an interface of "${id}"` + (names.length ? suggest(end.text, names) : ''));
        s.iface.source = undefined;
      } else if (target.id === s.iface.id) {
        c.error(s.node, s.path, 'a tunnel cannot be sourced from itself');
        s.iface.source = undefined;
      } else end.iface = target.id;
    }
    devices.push(dev);
  });
  checkHostnames(c, devices, devNodes);
  const deviceMap = new Map(devices.map((d) => [d.id, d] as [string, Device]));
  // guests and their hosts, virtual switches, container networks (the bridge networks' interfaces are added to their hosts)
  checkVirtual(c, { devices, devIndex: deviceMap, interfaces, ifaceNodes, ifacePaths, devNodes, virt: virtNodes });

  // tunnel destinations: an address (the device that has it is then derived), or a device / interface of the model
  for (const t of destinations) {
    const end = t.iface.destination as TunnelEnd;
    if (end.address !== undefined) {
      const owner = addrOwner.get(addrKey(parsePrefix(end.address, false) as IpPrefix));
      if (owner) {
        const colon = owner.where.indexOf(':');
        end.device = owner.where.slice(0, colon);
        end.iface = owner.where.slice(colon + 1);
      }
      continue;
    }
    const colon = end.text.indexOf(':');
    const dname = colon < 0 ? end.text : end.text.slice(0, colon);
    const iname = colon < 0 ? undefined : end.text.slice(colon + 1);
    const target = deviceMap.get(dname);
    if (!target) {
      c.error(t.node, t.path, `tunnel destination "${end.text}" is neither an IP address nor a device or "device:interface" of this model` + suggest(dname, deviceMap.keys()));
      t.iface.destination = undefined;
    } else if (iname !== undefined && !interfaces.has(ifaceKey(dname, iname))) {
      const names = deviceInterfaces(target).map((x) => x.id);
      c.error(t.node, t.path, `device "${dname}" has no interface "${iname}"` + (names.length ? suggest(iname, names) : ' (the device declares no interfaces)'));
      t.iface.destination = undefined;
    } else if (dname === t.iface.device && iname === t.iface.id) {
      c.error(t.node, t.path, 'a tunnel cannot have itself as its destination');
      t.iface.destination = undefined;
    } else {
      end.device = dname;
      end.iface = iname;
    }
  }

  /**
   * Parse "dev" / "dev:iface" / a mapping. A relation endpoint is nothing
   * more; a link end may also have the layer-2 tagging of its port.
   */
  const endpoint = (n: YNode, path: string, extended: boolean): (RelEndpoint & { tag: L2Tag }) | null => {
    let device: string | undefined;
    let iface: string | undefined;
    let tag: L2Tag = {};
    if (n.kind === 'scalar') {
      const s = r.str(n, path, 200);
      if (s === undefined) {
        c.error(n, path, 'endpoint is empty — use "device" or "device:interface"');
        return null;
      }
      const colon = s.indexOf(':');
      device = colon < 0 ? s : s.slice(0, colon);
      iface = colon < 0 ? undefined : s.slice(colon + 1);
    } else if (n.kind === 'map') {
      r.keys(n, extended ? EP_KEYS : LINK_END_KEYS, path, '', {}, extended ? 'relEndpoint' : 'linkEnd');
      device = r.reqStr(n, 'device', path, 200);
      iface = r.field(n, 'interface', path, 200);
      // what the port at this end is set to (speed, duplex); its VLANs are the port's
      if (!extended) tag = readEndSettings(r, c, n, path);
      if (device === undefined) return null;
    } else {
      c.error(n, path, `expected "device", "device:interface" or a mapping with "device:" but found ${kindOf(n)}`);
      return null;
    }
    const dev = deviceMap.get(device);
    const devNode = n.kind === 'map' ? (get(n, 'device') as YNode) : n;
    if (!dev) {
      c.error(devNode, path, noDevice(device, deviceMap, extended ? 'this relation' : 'this cable'));
      return null;
    }
    if (iface !== undefined && opaquePorts.has(ifaceKey(device, iface))) {
      c.error(
        n.kind === 'map' ? (get(n, 'interface') as YNode) : n,
        path,
        `"${device}:${iface}" is an opaque port (stack: opaque): it has no network stack and connects only through an interconnect (interconnects:), never by a cable or a relation`,
      );
      return null;
    }
    if (iface !== undefined && !interfaces.has(ifaceKey(device, iface))) {
      const names = deviceInterfaces(dev).map((x) => x.id);
      c.error(
        n.kind === 'map' ? (get(n, 'interface') as YNode) : n,
        path,
        `device "${device}" has no interface "${iface}"` + (names.length ? suggest(iface, names) : ' (the device declares no interfaces)'),
      );
      return null;
    }
    return { device, iface, tag };
  };

  // -------------------------------------------------------------- links
  const links: Link[] = [];
  const linkNodes = new Map<string, YMap>();
  const icNodes = new Map<string, YMap>();
  /** "<link id>.a" / ".b" -> the node of that end */
  const endNodes = new Map<string, YNode>();
  const ifaceLink = new Map<string, string>();
  const radioLinks = new Map<string, string[]>();
  capped(r.list(get(top, 'links'), 'links'), L.maxLinks, 'links', 'links').forEach((n, i) => {
    const path = `links[${i}]`;
    const m = r.map(n, path);
    if (!m) return;
    r.keys(m, LINK_KEYS, path, ATTRS_HINT, {}, 'link');
    const id = r.id(m, path);
    if (!id) return;
    const lpath = `links.${id}`;
    if (!claim(id, 'link', m, path)) return;
    const ends: Array<LinkEnd | null> = ['a', 'b'].map((side) => {
      const en = get(m, side);
      if (isNull(en)) {
        c.error(m, lpath, `missing required key "${side}" (a physical link joins two endpoints "a" and "b")`, { key: side });
        return null;
      }
      const ep = endpoint(en as YNode, `${lpath}.${side}`, false);
      if (!ep) return null;
      const gd = deviceMap.get(ep.device);
      if (gd && isGuestType(gd.type) && !gd.cloudInstance) {
        c.error(en as YNode, `${lpath}.${side}`, `"${ep.device}" is a ${isVm(gd) ? 'VM' : 'container'}: a guest has no cables — it reaches the network through its host${gd.host ? ` ("${gd.host}")` : ''} (cable the host's ports)`);
        return null;
      }
      if (ep.iface !== undefined) {
        const key = ifaceKey(ep.device, ep.iface);
        const inf = interfaces.get(key) as Interface;
        if (inf.type !== 'physical') {
          c.error(
            en as YNode,
            `${lpath}.${side}`,
            `"${key}" is ${describeIface(inf)}, not a physical interface — a physical link must end on a physical interface. ` +
              (inf.members.length ? `Cable its member ports (${inf.members.join(', ')}) instead; ` : inf.source && inf.source.iface ? `Its source is "${inf.source.iface}"; ` : '') +
              'Tunnels and sessions between logical interfaces are relations.',
          );
          return null;
        }
        const used = ifaceLink.get(key);
        // a radio of a Wireless access takes every wireless connection associated on it (each names its Wi-Fi network)
        const owner = deviceMap.get(ep.device);
        const radio = !!owner && !!owner.wireless && owner.wireless.networks.some((x) => x.radio === ep.iface) && (r.field(m, 'medium', lpath, 40) || '').toLowerCase() === 'wireless';
        if (used !== undefined && !(radio && (radioLinks.get(key) || []).length)) {
          c.error(en as YNode, `${lpath}.${side}`, `interface "${key}" is already cabled by link "${used}" (one cable per port${radio ? '' : '; a radio of a Wireless access takes several wireless connections'})`);
          return null;
        }
        if (used === undefined) ifaceLink.set(key, id);
        if (radio) radioLinks.set(key, (radioLinks.get(key) || []).concat([id]));
      }
      const end: LinkEnd = { device: ep.device, iface: ep.iface };
      if (ep.tag.speed !== undefined) end.speed = ep.tag.speed;
      if (ep.tag.duplex !== undefined) end.duplex = ep.tag.duplex;
      endNodes.set(`${id}.${side}`, en as YNode);
      return end;
    });
    const [a, b] = ends;
    if (!a || !b) return;
    if (a.device === b.device && a.iface === b.iface) {
      c.error(m, lpath, 'a link cannot connect an endpoint to itself');
      return;
    }
    linkNodes.set(id, m);
    links.push({
      id,
      a,
      b,
      medium: (r.field(m, 'medium', lpath, 40) || 'unspecified').toLowerCase(),
      speed: r.field(m, 'speed', lpath, 40),
      label: r.field(m, 'label', lpath, L.maxLabel),
      cable: r.field(m, 'cable', lpath, L.maxLabel),
      direction: directionField(r, c, m, lpath, 'from end a to end b'),
      simulation: readLinkSimulation(r, c, get(m, 'simulation'), lpath + '.simulation'),
      wirelessNetwork: r.field(m, 'wireless_network', lpath, 200),
      parts: readParts(r, c, get(m, 'parts'), lpath + '.parts', 'link'),
      description: r.field(m, 'description', lpath, L.maxDescription),
      doc: r.doc(m, lpath),
      attrs: r.attrs(get(m, 'attrs'), lpath + '.attrs'),
      line: m.line,
    });
  });

  // ----------------------------------------------------------- networks
  const networks: Network[] = [];
  const netNodes = new Map<string, YMap>();
  const seenPrefixes: Array<{ id: string; p: IpPrefix }> = [];
  capped(r.list(get(top, 'networks'), 'networks'), L.maxNetworks, 'networks', 'networks').forEach((n, i) => {
    const path = `networks[${i}]`;
    const m = r.map(n, path);
    if (!m) return;
    r.keys(m, NET_KEYS, path, ATTRS_HINT, {}, 'network');
    const id = r.id(m, path);
    if (!id) return;
    const npath = `networks.${id}`;
    if (!claim(id, 'network', m, path)) return;
    netNodes.set(id, m);
    // the one prefix is the authority for membership, so it must be a real prefix: exactly one, never a list
    const cidrNode = get(m, 'cidr');
    let cidr: string | undefined;
    if (isNull(cidrNode)) {
      c.error(m, npath + '.cidr', `network "${id}" needs its IP network: add "cidr:" with one prefix (e.g. 192.0.2.0/24 or 2001:db8::/64)`, { key: 'cidr' });
    } else if ((cidrNode as YNode).kind === 'seq') {
      const items = (cidrNode as YSeq).items;
      c.error(
        cidrNode as YNode,
        npath + '.cidr',
        items.length
          ? `"cidr" lists ${items.length} prefixes, but a network has exactly one: keep one here (written without brackets, e.g. cidr: 192.0.2.0/24) and make a separate network for each other prefix`
          : 'a network needs exactly one prefix, e.g. cidr: 192.0.2.0/24 (not an empty list)',
      );
    } else {
      const text = r.str(cidrNode, npath + '.cidr', 64);
      const p = text !== undefined ? parsePrefix(text) : null;
      if (text === undefined) {
        // (r.str reported a non-text value)
      } else if (!p) c.error(cidrNode as YNode, npath + '.cidr', `invalid network prefix: ${prefixProblem(text)}`);
      else {
        cidr = text;
        if (hasHostBits(p)) c.warn(cidrNode as YNode, npath + '.cidr', `${text} has bits set beyond /${p.prefix}; the network is the whole /${p.prefix} that contains it`);
        // the same prefix twice: two objects for one network, so membership would be listed twice
        const same = seenPrefixes.find((x) => prefixContains(x.p, p) && prefixContains(p, x.p));
        if (same) c.warn(cidrNode as YNode, npath + '.cidr', `network "${id}" has the same prefix as network "${same.id}"; both list the same members`);
        else seenPrefixes.push({ id, p });
      }
    }
    const nsb = readSimBlock(r, c, get(m, 'simulation'), npath + '.simulation', 'vlan');
    if (nsb) simBlocks.push({ kind: 'network', ref: id, block: nsb });
    const vlan = r.vlanId(get(m, 'vlan'), npath + '.vlan');
    networks.push({
      id,
      label: r.field(m, 'label', npath, L.maxLabel) || id,
      cidr,
      vlan,
      ...readVni(r, c, m, npath, vlan),
      simulation: nsb ? nsb.values : undefined,
      description: r.field(m, 'description', npath, L.maxDescription),
      doc: r.doc(m, npath),
      attrs: r.attrs(get(m, 'attrs'), npath + '.attrs'),
      line: m.line,
    });
  });
  const networkMap = new Map(networks.map((x) => [x.id, x] as [string, Network]));
  // what the devices' kinds, port pairs and appliance functions reference
  for (const x of modelNodes) checkDeviceModel(c, x.dev, x.nodes, networks, (iid) => interfaces.get(ifaceKey(x.dev.id, iid)));

  // ---------------------------------------------------------- relations
  const relations: Relation[] = [];
  const overNodes = new Map<string, YNode>();
  const relNodes = new Map<string, YMap>();
  capped(r.list(get(top, 'relations'), 'relations'), L.maxRelations, 'relations', 'relations').forEach((n, i) => {
    const path = `relations[${i}]`;
    const m = r.map(n, path);
    if (!m) return;
    r.keys(m, REL_KEYS, path, ATTRS_HINT, {}, 'relation');
    const id = r.id(m, path);
    if (!id) return;
    const rpath = `relations.${id}`;
    if (!claim(id, 'relation', m, path)) return;
    const protoRaw = r.reqStr(m, 'protocol', rpath, 40);
    if (protoRaw === undefined) {
      // report missing endpoints as well, so a new relation shows everything still to fill in
      const eps = get(m, 'endpoints');
      if (isNull(eps) || (eps!.kind === 'seq' && eps!.items.length < 2)) {
        c.error(eps && !isNull(eps) ? eps : m, rpath + '.endpoints', 'a relation needs at least 2 endpoints', eps && !isNull(eps) ? {} : { key: 'endpoints' });
      }
      return;
    }
    const proto = normalizeProtocol(protoRaw);
    if (!PROTO_RE.test(proto)) {
      c.error(get(m, 'protocol') as YNode, rpath + '.protocol', `invalid protocol name "${protoRaw}": use letters, digits and _ . + -`);
      return;
    }
    const catS = r.field(m, 'category', rpath, 40);
    let category: Category | undefined;
    if (catS !== undefined) {
      if (CATEGORIES.indexOf(catS as Category) < 0) {
        c.error(get(m, 'category') as YNode, rpath + '.category', `unknown category "${catS}"${suggest(catS, CATEGORIES)}`);
      } else category = catS as Category;
    }
    const def = lookupProtocol(protocols, proto, category);
    if (!protocols.has(proto) && catS === undefined && def.category === 'other') {
      c.warn(
        get(m, 'protocol') as YNode,
        rpath + '.protocol',
        `protocol "${proto}" is not built in; it is drawn as category "other". Add "category:" here or define it under "protocols:"`,
      );
    }
    const epNode = get(m, 'endpoints');
    const epNodes = r.list(epNode, rpath + '.endpoints');
    if (epNodes.length > L.maxEndpoints) c.error(epNode as YNode, rpath + '.endpoints', `too many endpoints (limit ${L.maxEndpoints})`);
    const endpoints = epNodes
      .slice(0, L.maxEndpoints)
      .map((x, k): RelEndpoint | null => {
        const e = endpoint(x, `${rpath}.endpoints[${k}]`, true);
        return e && { device: e.device, iface: e.iface };
      })
      .filter((x): x is RelEndpoint => x !== null);
    if (epNodes.length < 2) {
      c.error(epNode && !isNull(epNode) ? epNode : m, rpath + '.endpoints', 'a relation needs at least 2 endpoints', epNode && !isNull(epNode) ? {} : { key: 'endpoints' });
      return;
    }
    const overNode = get(m, 'over');
    const over = r.list(overNode, rpath + '.over', true)
      .map((x, k) => r.str(x, `${rpath}.over[${k}]`, 200))
      .filter((x): x is string => x !== undefined);
    if (overNode) overNodes.set(id, overNode);
    relNodes.set(id, m);
    const rel: Relation = {
      id,
      protocol: proto,
      category: category || def.category,
      label: r.field(m, 'label', rpath, L.maxLabel),
      endpoints,
      over,
      direction: directionField(r, c, m, rpath, 'from the first endpoint to the last'),
      simulation: undefined,
      description: r.field(m, 'description', rpath, L.maxDescription),
      doc: r.doc(m, rpath),
      attrs: r.attrs(get(m, 'attrs'), rpath + '.attrs'),
      line: m.line,
    };
    const rsb = readSimBlock(r, c, get(m, 'simulation'), rpath + '.simulation', 'relation');
    if (rsb) {
      rel.simulation = rsb.values;
      simBlocks.push({ kind: 'relation', ref: id, block: rsb });
    }
    if (endpoints.length === epNodes.length && relationDevices(rel).length < 2) {
      c.warn(epNode as YNode, rpath + '.endpoints', 'all endpoints are on the same device');
    }
    relations.push(rel);
  });
  const relationMap = new Map(relations.map((x) => [x.id, x] as [string, Relation]));
  const linkMap = new Map(links.map((x) => [x.id, x] as [string, Link]));

  // the devices an entry of "over" joins: a cable's two, a network's members, a relation's
  const memberMemo = new Map<string, string[]>();
  const joins = (o: string): string[] => {
    const l = linkMap.get(o);
    if (l) return [l.a.device, l.b.device];
    const x = relationMap.get(o);
    if (x) return relationDevices(x);
    let ds = memberMemo.get(o);
    if (!ds) {
      const n = networkMap.get(o);
      const p = n && n.cidr ? parsePrefix(n.cidr) : null;
      const on = new Set<string>();
      if (p) for (const i of interfaces.values()) if (i.addresses.some((a) => { const y = parsePrefix(a, false); return !!y && prefixContains(p, y); })) on.add(i.device);
      memberMemo.set(o, (ds = Array.from(on)));
    }
    return ds;
  };
  const foreign: Array<{ rel: Relation; carrier: Relation; at: YNode; text: string }> = [];

  // resolve "over"
  for (const rel of relations) {
    const on = overNodes.get(rel.id) || (relNodes.get(rel.id) as YMap);
    const items = on.kind === 'seq' ? on.items : [on];
    const ok: string[] = [];
    rel.over.forEach((o, k) => {
      const at = items[k] || on;
      if (o === rel.id) {
        c.error(at, `relations.${rel.id}.over`, 'a relation cannot be carried over itself');
      } else if (relationMap.has(o) || linkMap.has(o) || networkMap.has(o)) {
        if (ok.indexOf(o) < 0) ok.push(o);
        const carrier = relationMap.get(o);
        if (carrier) {
          const cd = relationDevices(carrier);
          const missing = relationDevices(rel).filter((d) => cd.indexOf(d) < 0);
          if (missing.length) {
            const text = `carried over "${o}", but ${missing.join(', ')} ${missing.length > 1 ? 'are' : 'is'} not an endpoint of "${o}"`;
            // (a tunnel other devices end may be on the way: decided below, once the whole list is known)
            if (isForeignTunnel(rel, carrier)) foreign.push({ rel, carrier, at, text });
            else c.warn(at, `relations.${rel.id}.over`, text);
          }
        }
      } else {
        const kind = ids.get(o);
        // suggest from every declared id of a carrying kind (even ones that failed validation)
        const known = Array.from(ids.entries())
          .filter(([, v]) => v.kind === 'link' || v.kind === 'relation' || v.kind === 'network')
          .map(([key]) => key)
          .filter((key) => key !== rel.id);
        c.error(
          at,
          `relations.${rel.id}.over`,
          kind && kind.kind !== 'link' && kind.kind !== 'relation' && kind.kind !== 'network'
            ? `"${o}" is a ${kind.kind}; "over" may only reference links, relations or networks`
            : kind
              ? `"${o}" has errors of its own, see there`
              : `unknown link, relation or network "${o}"${suggest(o, known)}`,
        );
      }
    });
    rel.over = ok;
  }
  for (const f of foreign) {
    if (onTheWay(f.rel, f.carrier, joins, (o) => relationMap.has(o))) continue;
    c.warn(f.at, `relations.${f.rel.id}.over`, `${f.text}, and it is not on the way between them: for a tunnel that other devices end, "over" also names the cables or networks from ${relationDevices(f.rel).join(' and ')} to its ends`);
  }
  // cycle detection among relation->relation "over" edges
  const state = new Map<string, number>();
  const visit = (id: string, stack: string[]): void => {
    const s = state.get(id);
    if (s === 2) return;
    if (s === 1) {
      c.error(overNodes.get(id) || (relNodes.get(id) as YMap), `relations.${id}.over`, `"over" forms a cycle: ${stack.concat(id).join(' → ')}`);
      return;
    }
    state.set(id, 1);
    const rel = relationMap.get(id) as Relation;
    for (const o of rel.over) if (relationMap.has(o)) visit(o, stack.concat(id));
    state.set(id, 2);
  };
  for (const rel of relations) visit(rel.id, []);
  // (cycles are reported above; renderers and highlighting are cycle-safe, so drafts still draw)

  // a Layer 2 switch is no endpoint of a routing, first-hop redundancy, BFD, LDP or PIM relation, nor of a tunnel or overlay
  for (const rel of relations) {
    // an unmanaged switch speaks no protocol at all (it passes the BPDUs of others, and sends none)
    for (const d of relationDevices(rel)) {
      const dev = deviceMap.get(d);
      if (dev && dev.unmanaged) c.error(relNodes.get(rel.id) as YMap, `relations.${rel.id}.endpoints`, `"${d}" is an unmanaged switch: it can't be an endpoint of ${lookupProtocol(protocols, rel.protocol).label} (it speaks no protocol) — name the device behind it, or delete the relation`);
    }
    const base = protocolBase(protocols, rel.protocol);
    const l3 = relationNeedsLayer3(base, rel.category);
    if (!l3) continue;
    for (const d of relationDevices(rel)) {
      const dev = deviceMap.get(d);
      if (!dev || !isLayer2Switch(dev)) continue;
      c.error(relNodes.get(rel.id) as YMap, `relations.${rel.id}.endpoints`, `"${d}" is a Layer 2 switch: it can't be an endpoint of ${lookupProtocol(protocols, rel.protocol).label} (that needs routing; set layer3: true on "${d}" to make it a Layer 3 switch)`);
    }
  }

  // ------------------------------------------------------- interconnects
  const interconnects = readInterconnects(r, c, capped(r.list(get(top, 'interconnects'), 'interconnects'), L.maxLinks, 'interconnects', 'interconnects'), claim, deviceMap, opaquePorts, icNodes);

  // ------------------------------------------------------------- layout
  // Presentation only: problems here are warnings and the entry is ignored,
  // so stored positions can never change what the model means.
  const layout: ModelLayout = { physical: new Map(), logical: new Map(), manual: { physical: new Set(), logical: new Set() }, routing: {} };
  const layoutNode = get(top, 'layout');
  if (!isNull(layoutNode)) {
    const ln = layoutNode as YNode;
    if (ln.kind !== 'map') c.warn(ln, 'layout', 'layout must be a mapping with "physical:" and/or "logical:"; it is ignored');
    else {
      ln.entries.forEach((e, view) => {
        if (view === 'manual') {
          // which nodes were placed by hand, per view (only used for the layout status)
          if (isNull(e.value)) return;
          if (e.value.kind !== 'map') {
            c.warn(e.value, 'layout.manual', 'expected "physical: [ids]" and/or "logical: [ids]"; ignored');
            return;
          }
          e.value.entries.forEach((me, mview) => {
            if ((mview !== 'physical' && mview !== 'logical') || me.value.kind !== 'seq') {
              c.warn(e.value, 'layout.manual.' + mview, 'expected "physical: [ids]" or "logical: [ids]"; ignored', { key: mview, line: me.keyLine });
              return;
            }
            for (const it of me.value.items) {
              const id = scalarText(it);
              if (id !== undefined) layout.manual[mview].add(id);
            }
          });
          return;
        }
        if (view === 'routing') {
          // how a view's lines are routed: "orthogonal" (the Structured arrangement); without an entry the standard routing
          if (isNull(e.value)) return;
          if (e.value.kind !== 'map') {
            c.warn(e.value, 'layout.routing', 'expected "physical: orthogonal" and/or "logical: orthogonal"; ignored');
            return;
          }
          e.value.entries.forEach((re, rview) => {
            const v = scalarText(re.value);
            if ((rview !== 'physical' && rview !== 'logical') || v !== 'orthogonal') {
              c.warn(re.value, 'layout.routing.' + rview, `"${rview}: ${v === undefined ? kindOf(re.value) : v}" is not a routing: use "physical: orthogonal" or "logical: orthogonal" (horizontal and vertical lines, the Structured arrangement), or no entry for the standard routing; ignored`, { key: rview, line: re.keyLine });
              return;
            }
            layout.routing[rview] = 'orthogonal';
          });
          return;
        }
        if (view !== 'physical' && view !== 'logical') {
          c.warn(ln, 'layout.' + view, `unknown layout view "${view}" (use physical, logical, manual or routing); it is ignored`, { key: view, line: e.keyLine });
          return;
        }
        if (isNull(e.value)) return;
        if (e.value.kind !== 'map') {
          c.warn(e.value, 'layout.' + view, 'expected a mapping of "id: [x, y]" entries; ignored');
          return;
        }
        e.value.entries.forEach((pe, id) => {
          const p = `layout.${view}.${id}`;
          // (in the logical view also a container network drawn as a network: "host/name")
          const cnet = (): boolean => {
            const k = id.indexOf('/');
            const owner = k > 0 ? deviceMap.get(id.slice(0, k)) : undefined;
            const name = id.slice(k + 1);
            return !!owner && !!owner.containerEngine && owner.containerEngine.networks.some((n) => n.name === name && !!n.subnet && (n.driver === 'bridge' || n.driver === 'overlay'));
          };
          // (in the physical view also a shared interconnect's bar, and the fork of a cable with a split: placed like a device)
          const known =
            view === 'physical'
              ? deviceMap.has(id) || interconnects.some((x) => x.id === id && (x.topology === 'shared' || !!x.split))
              : deviceMap.has(id) || networkMap.has(id) || (relationMap.has(id) && relationDevices(relationMap.get(id) as Relation).length >= 3) || cnet();
          if (!known) {
            const what = view === 'physical' ? 'device, shared interconnect or split cable' : 'device, network or multipoint relation';
            c.warn(e.value, p, `position for "${id}", which is not a ${what} in this model; it is ignored`, { key: id, line: pe.keyLine });
            return;
          }
          const v = pe.value;
          const nums = v.kind === 'seq' && v.items.length === 2 ? v.items.map((it) => (it.kind === 'scalar' && typeof it.value === 'number' ? it.value : NaN)) : [];
          if (nums.length !== 2 || !nums.every((x) => isFinite(x) && Math.abs(x) <= MAX_COORD)) {
            c.warn(v, p, `position must be [x, y] with numbers between -${MAX_COORD} and ${MAX_COORD}; ignored`);
            return;
          }
          layout[view].set(id, { x: nums[0], y: nums[1] });
        });
      });
    }
  }

  // ------------------------------------------------------------- checks
  // which consistency checks are switched off or have another severity in this model
  const checkSettings = new Map<string, CheckSetting>();
  const checksNode = get(top, 'checks');
  if (!isNull(checksNode)) {
    const cm = r.map(checksNode, 'checks');
    if (cm) {
      const ids = CHECKS.map((x) => x.id);
      const values = ['off'].concat(SEVERITIES as readonly string[]);
      cm.entries.forEach((e, id) => {
        const p = 'checks.' + id;
        if (ids.indexOf(id) < 0) {
          c.error(cm, p, `unknown check "${id}"${suggest(id, ids, 0)}`, { key: id, line: e.keyLine });
          return;
        }
        const v = r.str(e.value, p, 20);
        if (v === undefined) return;
        if (values.indexOf(v) < 0) c.error(e.value, p, `"${v}" is not a setting for a check: use "off", "error", "warning" or "info"${suggest(v, values)}`);
        else checkSettings.set(id, v as CheckSetting);
      });
    }
  }

  const routes = new Map<string, Route>();
  for (const d of devices) for (const rt of d.routes) routes.set(routeKey(d.id, rt.index), rt);
  const index: ModelIndex = {
    groups: groupMap,
    devices: deviceMap,
    interfaces,
    links: linkMap,
    networks: networkMap,
    relations: relationMap,
    ifaceLink,
    radioLinks,
    routes,
    ...opaqueIndex(devices, interconnects),
  };
  const model: Model = {
    version: FORMAT_VERSION,
    title,
    description,
    docBase,
    ...(asOf !== undefined ? { asOf } : {}),
    showAttrs,
    groups,
    devices,
    links,
    networks,
    relations,
    interconnects,
    protocols,
    services,
    layout,
    checks: checkSettings,
    demands: [],
    failureDomains: [],
    configProfiles: [],
    portProfiles: [],
    customSettings: [],
    roles: [],
    hosts: [],
    experiments: [],
    views: [],
    index,
  };
  readSettingsTop(r, c, top, model);
  readDeviceSettings(r, c, top, model);
  readHosts(r, c, top, model);
  checkRelationSecrets(r, c, top, model);
  model.demands = readDemands(r, c, top, model);
  model.failureDomains = readFailureDomains(r, c, top, model);
  model.experiments = readExperiments(r, c, top, model, model.failureDomains);
  model.views = readViews(r, c, top, model);
  // the objects' simulation attributes: does each apply to its object (with the whole model known)?
  checkObjectBlocks(c, model, simBlocks);
  // the servers' scopes and zones with the whole model (ranges, gateways, overlaps, records)
  const scopeUses = checkNetServices(c, model, svcNodes);
  // the network policies' interfaces, zones and objects
  checkNetPolicies(c, model, policyNodes);
  // the routing parameters that name an interface, an area or a peer's address
  checkRoutingSettings(c, model, top);
  checkPortKeys(c, model, top);
  // the services' references, the Wi-Fi networks against the uplinks, the wireless connections, the controllers
  checkServices(c, model, svcBlocks, linkNodes);
  checkApplications(c, model, svcBlocks.map((b) => b.apps).filter((x): x is AppNodes => !!x));
  checkPtp(c, model, svcBlocks);
  checkReferences(c, model, svcBlocks);
  checkPppoe(c, model, svcBlocks);
  // Derived VLANs are never chosen for the user: conflicting networks are reported.
  derive(model).addresses.forEach((assocs, key) => {
    assocs.forEach((a, j) => {
      if (a.vlan.state !== 'ambiguous') return;
      const at = (ifaceAddrNodes.get(key) as YNode[])[j];
      const nets = a.networks.filter((n) => (networkMap.get(n) as Network).vlan !== undefined).map((n) => `"${n}" (VLAN ${(networkMap.get(n) as Network).vlan})`);
      c.warn(at, `${ifacePaths.get(key)}.ip`, `the VLAN of ${a.address} on ${key} is ambiguous: it lies in ${nets.join(' and ')}; no VLAN is derived for it`);
    });
  });
  // A VLAN written on a virtual interface and the VLAN of the network its address lies in are two statements of one fact.
  for (const d of devices) {
    for (const i of d.logical) {
      if (i.vlan === undefined) continue;
      const other = interfaceAddresses(model, d.id, i.id).filter((a) => a.vlan.state === 'vlan' && a.vlan.vlan !== i.vlan)[0];
      if (!other || other.vlan.state !== 'vlan') continue;
      const key = ifaceKey(d.id, i.id);
      const vn = vlanNodes.get(key);
      if (vn) c.warn(vn, `${ifacePaths.get(key)}.vlan`, `"${i.id}" is the interface of VLAN ${i.vlan}, but its address ${other.address} lies in a network of VLAN ${other.vlan.vlan}`);
    }
  }
  // VLAN interfaces and subinterfaces against the ports' VLANs
  for (const d of devices) {
    const seen = new Map<number, string>();
    let first: Interface | null = null;
    for (const i of d.logical) {
      const key = ifaceKey(d.id, i.id);
      const node = (vlanNodes.get(key) || ifaceNodes.get(key)) as YNode;
      const path = `${ifacePaths.get(key)}${vlanNodes.has(key) ? '.vlan' : ''}`;
      const parent = subinterfaceParent(model, i);
      if (parent !== undefined) {
        // a subinterface tags its VLAN on its port: that port can't carry the same VLAN as a switch port
        const l = portL2(model, d.id, parent);
        const clash = interfaceVlans(model, i).filter((v) => !!l && isBridgePort(l) && l.vlans.indexOf(v) >= 0);
        if (clash.length) c.error(node, path, `"${i.id}" is a subinterface of "${parent}" in VLAN ${clash[0]}, but ${parent} is a switch port of VLAN ${clash[0]} itself: a port is either a bridge port of a VLAN or the parent of a subinterface for it — remove the VLAN from ${parent}, or use the VLAN interface of VLAN ${clash[0]} instead`);
        continue;
      }
      if (!isVlanInterface(model, i)) continue;
      for (const v of interfaceVlans(model, i)) {
        const twice = seen.get(v);
        if (twice !== undefined) c.error(node, path, `"${d.id}" has two VLAN interfaces for VLAN ${v} (${twice} and ${i.id}): a device has one interface per VLAN`);
        else seen.set(v, i.id);
        if (!bridgePorts(model, d.id, v).length) c.warn(node, path, `VLAN ${v} has no bridge port on "${d.id}": no port of the device carries it (in its "vlans"), so "${i.id}" reaches no one`);
      }
      if (isLayer2Switch(d)) {
        if (first) c.error(node, path, `"${d.id}" is a Layer 2 switch: it has one VLAN interface, its management interface (${first.id}); another one (${i.id}) would route between VLANs — set layer3: true to make it a Layer 3 switch`);
        else first = i;
      }
    }
  }

  // what may share an address is decided with the whole model: segments, relays and the parts it draws apart
  checkAddressScopes(c, model, scopeUses);
  checkTwins(c, model, addrUses);

  // ------------------------------------------------------ consistency checks
  // They describe the network, not the format, so they run on a model whose format is valid; each finding is
  // attached to the entry (and field) it is about.
  if (!c.errors.length) {
    const place = (t: Target): { node: YNode; path: string; key?: string } | null => {
      const colon = t.ref.indexOf(':');
      const kind = t.ref.slice(0, colon);
      const id = t.ref.slice(colon + 1);
      let base: { node: YNode; path: string } | null = null;
      let field = t.field;
      if (kind === 'device') base = devNodes.get(id) || null;
      else if (kind === 'iface') {
        const n = ifaceNodes.get(id);
        if (n) base = { node: n, path: ifacePaths.get(id) as string };
      } else if (kind === 'route') base = routeNodes.get(id) || null;
      else if (kind === 'link') {
        const n = linkNodes.get(id);
        if (n) base = { node: n, path: `links.${id}` };
        // a field of one end ("a.untagged"): the end, then its key
        const dot = field ? field.indexOf('.') : -1;
        if (field && dot > 0) {
          const side = field.slice(0, dot);
          const en = endNodes.get(`${id}.${side}`);
          if (en) {
            base = { node: en, path: `links.${id}.${side}` };
            field = field.slice(dot + 1);
          }
        }
      } else if (kind === 'interconnect') {
        const n = icNodes.get(id);
        if (n) base = { node: n, path: `interconnects.${id}` };
      } else if (kind === 'network') {
        const n = netNodes.get(id);
        if (n) base = { node: n, path: `networks.${id}` };
      } else if (kind === 'relation') {
        const n = relNodes.get(id);
        if (n) base = { node: n, path: `relations.${id}` };
      } else if (kind === 'group') {
        const n = groupNodes.get(id);
        if (n) base = { node: n, path: `groups.${id}` };
      } else if (kind === 'host') {
        // an entry of the host list, by its name
        const l = get(top, 'hosts');
        const i = l && l.kind === 'seq' ? l.items.findIndex((x) => x.kind === 'map' && scalarText(get(x, 'name') as YNode) === id) : -1;
        if (l && l.kind === 'seq' && i >= 0) base = { node: l.items[i], path: `hosts[${i}]` };
      }
      if (!base) return null;
      if (!field) return base;
      // a field inside a block ("protocols.bgp.asn"): as deep as it is written, then about the next key
      let at: { node: YNode; path: string } = base;
      for (const k of field.split('.')) {
        // (a list's item by its index: "services.hypervisor.vswitches.0.port_groups.1")
        const fv = at.node.kind === 'map' ? get(at.node, k) : at.node.kind === 'seq' && /^[0-9]+$/.test(k) ? at.node.items[Number(k)] : undefined;
        if (fv && !isNull(fv) && at.node.kind === 'seq') {
          at = { node: fv, path: `${at.path}[${k}]` };
          continue;
        }
        if (fv && !isNull(fv)) at = { node: fv, path: `${at.path}.${k}` };
        else return at.node.kind === 'map' ? { node: at.node, path: `${at.path}.${k}`, key: k } : at;
      }
      return at;
    };
    for (const f of runChecks(model, checkSettings)) {
      const at = place(f.at);
      if (!at) continue;
      c.finding(f.severity, at.node, at.path, f.message, at.key !== undefined ? { key: at.key } : {}, f.check, f.refs);
    }
  }
  return model;
}

/** The port settings written on a link end: speed and duplex. */
interface L2Tag {
  speed?: string;
  duplex?: Duplex;
}

/** The settings of a link end's port: its speed and duplex (both optional; nothing is assumed). */
function readEndSettings(r: Reader, c: Ctx, n: YMap, path: string): L2Tag {
  const out: L2Tag = {};
  // the port's configured speed and duplex (the connection's speed is the link's)
  out.speed = r.field(n, 'speed', path, 40);
  const duplex = r.field(n, 'duplex', path, 20);
  if (duplex !== undefined) {
    if ((DUPLEXES as readonly string[]).indexOf(duplex) >= 0) out.duplex = duplex as Duplex;
    else c.error(get(n, 'duplex') as YNode, path + '.duplex', `unknown duplex "${duplex}": use "full", "half" or "auto"${suggest(duplex, DUPLEXES)}`);
  }
  return out;
}

/**
 * A list of VLAN IDs and ranges as written ("10", "100-199", or a list of
 * both), each ID 1–4094, none twice; the ranges as written.
 */
/**
 * A port's (or an aggregate's) layer 2, as written on it:
 *   `vlans`   one VLAN (an access port, untagged) or several (a trunk);
 *   `native`  a trunk's untagged VLAN, one of its VLANs (without it, every
 *             VLAN of the trunk is tagged);
 *   `routed`  a Layer 3 switch's port that is a Layer 3 interface: no VLANs.
 * Whether a port must say it, and what an address on it means, is checked
 * once the whole device is read (portRules).
 */
function readPortVlans(r: Reader, c: Ctx, im: YMap, ipath: string, iface: Interface, dev: Device): void {
  const vn = get(im, 'vlans');
  if (!isNull(vn)) iface.vlans = readVlanRanges(r, c, vn as YNode, ipath + '.vlans', `"${iface.id}"`);
  const ids: number[] = [];
  for (const x of iface.vlans) for (let v = x.from; v <= x.to; v++) ids.push(v);
  const nn = get(im, 'native');
  const native = r.vlanId(nn, ipath + '.native');
  if (native !== undefined) {
    if (ids.length < 2) {
      c.error(nn as YNode, ipath + '.native', ids.length === 1 ? `"${iface.id}" is an access port (one VLAN, ${ids[0]}), and its frames are untagged anyway: "native" is a trunk's (several VLANs) — delete it` : `"native" is a trunk's untagged VLAN: "${iface.id}" has no VLANs — write its "vlans" first`);
    } else if (ids.indexOf(native) < 0) {
      c.error(nn as YNode, ipath + '.native', `the native VLAN ${native} is not one of the VLANs of "${iface.id}" (${vlanTextOf(iface.vlans)}): add it to "vlans" or choose one of them`);
    } else iface.native = native;
  }
  const rn = get(im, 'routed');
  const routed = r.bool(rn, ipath + '.routed');
  if (routed === true) {
    if (!capabilities(dev).switchFeatures) {
      const why = deviceRoutingRole(dev) === 'router' ? `${withArticle(deviceTypeLabel(dev.type) || dev.type)}'s port without VLANs is routed anyway — delete "routed"` : `${dev.type === NO_DEVICE_TYPE ? 'a device without a type' : withArticle(deviceTypeInText(dev.type))} routes nothing`;
      c.error(rn as YNode, ipath + '.routed', `"routed" is a Layer 3 switch's setting for a port: ${why}`);
    } else if (!dev.layer3) {
      c.error(rn as YNode, ipath + '.routed', `"${dev.id}" is a Layer 2 switch: its ports are switch ports (they need VLANs); set layer3: true on it to make a routed port`);
    } else if (iface.vlans.length) {
      c.error(rn as YNode, ipath + '.routed', `"${iface.id}" has VLANs (a switch port) and is set to routed: a routed port has no VLANs — delete one of them`);
    } else iface.routed = true;
  }
}


/**
 * The rules of a device's ports, once all of its interfaces are read:
 *   - an aggregate's member ports take its VLANs: a member with VLANs, a
 *     native VLAN or "routed" of its own is an error;
 *   - a switch says what each port carries: VLANs on every port or on its
 *     aggregate, or (a Layer 3 switch) routed; nothing is chosen for it;
 *   - a port with VLANs (or a member of an aggregate with VLANs) is a
 *     switch port: an address on it is an error (it belongs on the VLAN
 *     interface).
 */
function portRules(c: Ctx, dev: Device, nodes: Map<string, { node: YMap; path: string }>, memberOf: Map<string, string>): void {
  const at = (i: Interface): { node: YMap; path: string } => nodes.get(ifaceKey(dev.id, i.id)) as { node: YMap; path: string };
  const byId = new Map<string, Interface>();
  for (const i of deviceInterfaces(dev)) byId.set(i.id, i);
  const configured = (i: Interface): boolean => i.vlans.length > 0 || !!i.routed;
  for (const i of dev.interfaces) {
    const lagId = memberOf.get(i.id);
    const lag = lagId !== undefined ? byId.get(lagId) : undefined;
    const a = at(i);
    if (!a) continue;
    if (lag) {
      for (const k of ['vlans', 'native', 'routed']) {
        if (isNull(get(a.node, k))) continue;
        c.error(get(a.node, k) as YNode, `${a.path}.${k}`, `"${i.id}" is a member of the aggregate "${lag.id}": it takes the aggregate's VLANs — configure "${k}" on ${lag.id} and delete it here`);
      }
    }
    const cfg = lag || i;
    const oob = dev.management.indexOf(i.id) >= 0;
    if (oob && (i.vlans.length || i.routed || i.voiceVlan !== undefined)) c.error(a.node, a.path + '.vlans', `"${i.id}" is a management interface, kept apart from the switched ports: it has no VLANs — delete them, or take it out of "management"`);
    else if (oob && lag) c.error(a.node, a.path, `"${i.id}" is a management interface and a member of the aggregate "${lag.id}": take it out of one of them`);
    if (capabilities(dev).switchFeatures && !lag && !oob && !configured(i)) {
      c.error(a.node, a.path + '.vlans', `"${i.id}" of switch "${dev.id}" needs its VLANs: one VLAN (an access port) or several (a trunk)${dev.layer3 ? ', or "routed: true" for a routed port' : ''}`, { key: 'vlans' });
    }
    if (cfg.vlans.length && ipConfigured(i)) {
      const key = runtimeIpv4(i) ? 'ipv4' : i.addresses.length ? 'ip' : i.ra ? 'ipv6_ra' : 'ipv6';
      const ipN = get(a.node, key) as YNode;
      c.error(ipN, `${a.path}.${key}`, `"${i.id}" is a switch port (${lag ? `a member of ${lag.id}, ` : ''}VLANs ${vlanTextOf(cfg.vlans)}): it has no address of its own — put ${runtimeIpv4(i) ? runtimeIpv4Label(i) : key === 'ip' ? 'the address' : key === 'ipv6_ra' ? 'its router advertisements' : 'its IPv6 configuration'} on the VLAN interface of its VLAN${capabilities(dev).switchFeatures && dev.layer3 && !lag ? ', or make it a routed port' : ''}`);
    }
  }
  for (const g of dev.logical) {
    if (g.type !== 'virtual' || !g.members.length) continue;
    const a = at(g);
    if (!a) continue;
    if (capabilities(dev).switchFeatures && !configured(g)) c.error(a.node, a.path + '.vlans', `aggregate "${g.id}" of switch "${dev.id}" needs its VLANs (its members ${g.members.join(', ')} take them): one VLAN (access) or several (a trunk)${dev.layer3 ? ', or "routed: true"' : ''}`, { key: 'vlans' });
    if (g.vlans.length && (g.addresses.length || runtimeIpv4(g))) c.error(get(a.node, runtimeIpv4(g) ? 'ipv4' : 'ip') as YNode, `${a.path}.${runtimeIpv4(g) ? 'ipv4' : 'ip'}`, `aggregate "${g.id}" is a switch port (VLANs ${vlanTextOf(g.vlans)}): it has no address of its own — put it on the VLAN interface of its VLAN`);
  }
}

/**
 * An unmanaged switch (`unmanaged: true`): what it can't have that no other rule refuses — VLANs and addresses on its
 * ports and their configuration, logical interfaces, services, DNS. (Routes, protocols, policy, rulesets, snooping,
 * settings, profiles, users and management are refused by their own rules, from its capabilities.)
 */
/** Refused by rules of their own: the VLAN rules (native, routed) and validation/settings.ts. */
const OWN_PORT_RULES = ['native', 'routed', 'profiles', 'settings'];
function unmanagedRules(c: Ctx, m: YMap, dpath: string, dev: Device, nodes: Map<string, { node: YMap; path: string }>): void {
  const who = `"${dev.id}" is an unmanaged switch`;
  for (const i of dev.interfaces) {
    const a = nodes.get(ifaceKey(dev.id, i.id));
    if (!a || !a.node) continue;
    for (const k of UNMANAGED_PORT_KEYS) {
      if (OWN_PORT_RULES.indexOf(k) >= 0) continue;
      const n = get(a.node, k);
      if (isNull(n)) continue;
      const why = k === 'vlans' ? 'it is not VLAN-aware (a frame leaves as it came: untagged, or with its tag)' : k === 'admin_state' ? 'it has no configuration: its ports are always up' : 'its ports have no IP configuration';
      c.error(n as YNode, `${a.path}.${k}`, `${who}: ${why} — delete "${k}" on ${i.id}`);
    }
  }
  const one = (k: string, why: string): void => {
    const n = get(m, k);
    if (!isNull(n)) c.error(n as YNode, `${dpath}.${k}`, `${who}: ${why} — delete "${k}"`);
  };
  one('logical_interfaces', 'it has no VLAN interfaces, aggregates, loopbacks or tunnels');
  one('services', 'it runs no services');
  one('dns_names', 'it has no address to name');
  one('dns_servers', 'it asks no DNS server');
}

/**
 * The static routes of a device. Each has a destination prefix and a next
 * hop: an address (`via`), an exit interface of this device, both, or
 * `blackhole: true`. Only devices whose type routes may have them (see
 * model/device-types.ts routingRole). A route with errors is reported and
 * left out of the model; its entry stays in the file.
 */
function readRoutes(r: Reader, c: Ctx, m: YMap, dpath: string, dev: Device, nodes: Map<string, { node: YMap; path: string }>): Route[] {
  const out: Route[] = [];
  const listNode = get(m, 'routes');
  const items = r.list(listNode, dpath + '.routes');
  if (!items.length) return out;
  const role = deviceRoutingRole(dev);
  if (role === null) {
    const what = dev.type === NO_DEVICE_TYPE ? 'has no type' : `is ${typeArticle(deviceTypeLine(dev))}`;
    c.error(listNode as YNode, dpath + '.routes', `device "${dev.id}" ${what}, which has no routing table: static routes are allowed on ${ROUTE_DEVICE_TYPES.join(', ')} devices — set the type or delete the routes`);
    return out;
  }
  const L = c.limits;
  const ifaceIds = deviceInterfaces(dev).map((i) => i.id);
  items.forEach((n, k) => {
    const path = `${dpath}.routes[${k}]`;
    const rm = r.map(n, path);
    if (!rm) return;
    r.keys(rm, ROUTE_KEYS, path, ATTRS_HINT);
    let ok = true;
    const prefixText = r.reqStr(rm, 'prefix', path, 64);
    const p = prefixText !== undefined ? parsePrefix(prefixText) : null;
    if (prefixText === undefined) ok = false;
    else if (!p) {
      c.error(get(rm, 'prefix') as YNode, path + '.prefix', `invalid destination prefix: ${prefixProblem(prefixText)} (a default route is 0.0.0.0/0 or ::/0)`);
      ok = false;
    } else if (hasHostBits(p)) {
      c.warn(get(rm, 'prefix') as YNode, path + '.prefix', `${prefixText} has bits set beyond /${p.prefix}; the route is for the whole /${p.prefix} that contains it`);
    }
    const via = r.field(rm, 'via', path, 64);
    if (via !== undefined) {
      const a = parseAddress(via);
      if (!a) {
        c.error(get(rm, 'via') as YNode, path + '.via', via.indexOf('/') >= 0 && parseAddress(via.slice(0, via.indexOf('/'))) ? `write the next-hop address without a prefix length: ${via.slice(0, via.indexOf('/'))}` : `"${via}" is not an IPv4 or IPv6 address`);
        ok = false;
      } else if (p && a.version !== p.version) {
        c.error(get(rm, 'via') as YNode, path + '.via', `the next hop ${via} is an IPv${a.version} address, the destination ${prefixText} an IPv${p.version} prefix`);
        ok = false;
      }
    }
    const iface = r.field(rm, 'interface', path, 200);
    if (iface !== undefined && ifaceIds.indexOf(iface) < 0) {
      c.error(get(rm, 'interface') as YNode, path + '.interface', `device "${dev.id}" has no interface "${iface}"` + (ifaceIds.length ? suggest(iface, ifaceIds) : ' (the device declares no interfaces)'));
      ok = false;
    }
    const blackhole = r.bool(get(rm, 'blackhole'), path + '.blackhole') === true;
    if (blackhole && (via !== undefined || iface !== undefined)) {
      c.error(get(rm, 'blackhole') as YNode, path + '.blackhole', 'a blackhole route drops the traffic and has no next hop: delete "via" and "interface", or delete "blackhole: true"');
      ok = false;
    } else if (!blackhole && via === undefined && iface === undefined) {
      c.error(rm, path, `${prefixText ? 'route ' + prefixText : 'a route'} needs a next hop: "via" (an address), "interface" (an exit interface of "${dev.id}"), both, or "blackhole: true"`, { key: 'via' });
      ok = false;
    }
    const distance = r.int(get(rm, 'distance'), path + '.distance', 1, 255, 'administrative distance');
    if (!isNull(get(rm, 'distance')) && distance === undefined) ok = false;
    const metric = r.int(get(rm, 'metric'), path + '.metric', 0, 4294967295, 'metric');
    if (!isNull(get(rm, 'metric')) && metric === undefined) ok = false;
    const route: Route = {
      device: dev.id,
      index: k,
      prefix: prefixText || '',
      blackhole,
      vrf: r.field(rm, 'vrf', path, 100),
      name: r.field(rm, 'name', path, L.maxLabel),
      description: r.field(rm, 'description', path, L.maxDescription),
      attrs: r.attrs(get(rm, 'attrs'), path + '.attrs'),
      line: rm.line,
    };
    if (via !== undefined) route.via = via;
    if (iface !== undefined) route.iface = iface;
    if (distance !== undefined) route.distance = distance;
    if (metric !== undefined) route.metric = metric;
    nodes.set(routeKey(dev.id, k), { node: rm, path });
    if (ok) out.push(route);
  });
  return out;
}

/**
 * The DNS names of a device: each a valid name, configured once on the
 * device, associated with one or more of its interfaces that have DHCP off.
 * The association is to an interface, not to one of its addresses.
 */
function readDnsNames(r: Reader, c: Ctx, m: YMap, dpath: string, dev: Device, owner: Map<string, string>): DnsName[] {
  const out: DnsName[] = [];
  const seen = new Map<string, string>();
  const all = deviceInterfaces(dev);
  r.list(get(m, 'dns_names'), dpath + '.dns_names').forEach((n, k) => {
    const path = `${dpath}.dns_names[${k}]`;
    const nm = r.map(n, path);
    if (!nm) return;
    r.keys(nm, SCHEMA.dnsName, path);
    const name = r.reqStr(nm, 'name', path, 300);
    const nameNode = get(nm, 'name') as YNode;
    let ok = name !== undefined;
    if (name !== undefined) {
      const why = dnsNameProblem(name);
      const key = dnsNameKey(name);
      if (why) {
        c.error(nameNode, path + '.name', `invalid DNS name "${name}": ${why}`);
        ok = false;
      } else if (seen.has(key)) {
        c.error(nameNode, path + '.name', `DNS name "${name}" is listed twice on device "${dev.id}" (also as "${seen.get(key)}"); write it once and associate it with every interface it applies to`);
        ok = false;
      } else {
        seen.set(key, name);
        const prev = owner.get(key);
        if (prev !== undefined) c.warn(nameNode, path + '.name', `DNS name "${name}" is also configured on device "${prev}"`);
        else owner.set(key, dev.id);
      }
    }
    const ifNode = get(nm, 'interfaces');
    const ifaces: string[] = [];
    const items = r.list(ifNode, path + '.interfaces', true);
    items.forEach((x, j) => {
      const ip = `${path}.interfaces[${j}]`;
      const id = r.str(x, ip, 200);
      if (id === undefined) return;
      const target = all.find((i) => i.id === id);
      if (!target) {
        const names = all.map((i) => i.id);
        c.error(x, ip, `device "${dev.id}" has no interface "${id}"` + (names.length ? suggest(id, names) : ' (the device declares no interfaces)'));
      } else if (target.dhcp) {
        c.error(x, ip, `interface "${id}" obtains its address by DHCP, so a DNS name can't be associated with it; associate the name with an interface whose addresses are configured, or delete "ipv4: dhcp" on "${id}"`);
      } else if (ifaces.indexOf(id) >= 0) {
        c.error(x, ip, `interface "${id}" is listed twice for this DNS name`);
      } else {
        ifaces.push(id);
        return;
      }
      ok = false;
    });
    if (!items.length) {
      const has = ifNode && !isNull(ifNode);
      c.error(has ? (ifNode as YNode) : nm, path + '.interfaces', `DNS name "${name || '?'}" is associated with no interface — list one or more interfaces of "${dev.id}" under "interfaces:"`, has ? {} : { key: 'interfaces' });
      ok = false;
    }
    if (ok && name !== undefined) out.push({ name, interfaces: ifaces, line: nm.line });
  });
  return out;
}

/** A relation's or a link's direction: bidirectional unless "direction: unidirectional" is written. Anything else is an error. */
function directionField(r: Reader, c: Ctx, m: YMap, path: string, way: string): Direction {
  const d = r.field(m, 'direction', path, 40);
  if (d === undefined) return 'bidirectional';
  if ((DIRECTIONS as readonly string[]).indexOf(d) >= 0) return d as Direction;
  c.error(get(m, 'direction') as YNode, path + '.direction', `unknown direction "${d}": use "bidirectional" (the default) or "unidirectional" (${way})${suggest(d, DIRECTIONS)}`);
  return 'bidirectional';
}

/** An interface's MAC address, kept as written; text that is none is a warning (six pairs, or Cisco's three groups of four digits). */
function readMac(r: Reader, c: Ctx, im: YMap, ipath: string): string | undefined {
  const mac = r.field(im, 'mac', ipath, 40);
  if (mac !== undefined && !/^([0-9a-f]{2}(:[0-9a-f]{2}){5}|[0-9a-f]{2}(-[0-9a-f]{2}){5}|[0-9a-f]{4}(\.[0-9a-f]{4}){2})$/i.test(mac.trim())) {
    c.warn(get(im, 'mac') as YNode, ipath + '.mac', `"${mac}" is not a MAC address: write six pairs of hex digits, such as 02:00:00:00:00:01; it is shown as written`);
  }
  return mac;
}

/** "a loopback", "a tunnel interface of eth0" … for messages. */
function describeIface(i: Interface): string {
  if (i.type === 'loopback') return 'a loopback';
  if (i.type === 'physical') return 'a physical interface';
  return `a ${i.type} interface`;
}

/** A device's type: one of the format's device types, or none. Anything else is an error. */
function deviceType(r: Reader, m: YMap, dpath: string, c: Ctx): string {
  const t = r.field(m, 'type', dpath, 40);
  if (t === undefined) return NO_DEVICE_TYPE;
  if (isDeviceType(t)) return t;
  // a hypervisor or a gateway is no type of its own: say what models it
  const hints: { [t: string]: string } = {
    hypervisor: ' (a hypervisor is a server with the Hypervisor service: type: server, and services: hypervisor)',
    gateway: ' (a VPN endpoint is a vpn_gateway, a NAT or cloud gateway a router (kind: cloud_gateway), a protocol gateway a system with purpose: l3_forwarder, a boundary between security domains a security_gateway)',
  };
  const renamed = formerNow('deviceType', 'value', t);
  // equipment written by what it is ("stepper_driver", "psu", "scope"): its closest type and kind
  const close = typeHint(t).map((x) => (x.kind ? `"${x.type}" (kind: ${x.kind})` : `"${x.type}"`));
  const nearest = close.length ? ` — did you mean ${close.join(' or ')}?` : '';
  const why = renamed !== undefined ? ` (${renamed})` : hints[t.toLowerCase()] || nearest || suggest(t, DEVICE_TYPE_IDS, 40);
  c.error(get(m, 'type') as YNode, dpath + '.type', `unknown device type "${t}"${why}`);
  return NO_DEVICE_TYPE;
}

// ------------------------------------------------------------ routing services

/**
 * What a Layer 2 switch (a switch without layer3: true) may have of
 * layer 3: one management interface with addresses (a VLAN interface or a
 * management port), its VRF (a management VRF) and static routes in it or
 * in the default table (a default gateway towards management). Everything
 * else is Layer 3 configuration and an error: a second interface with
 * addresses (that would be inter-VLAN routing), a tunnel interface, a
 * VRRP / HSRP … group, a router ID, a VRF on an interface without
 * addresses, a route in another VRF. (Routing protocols are refused where
 * `protocols:` is read; relations of routing, tunnel and overlay protocols
 * at it are refused with the relations.)
 */
function layer2SwitchRules(c: Ctx, m: YMap, dpath: string, dev: Device): void {
  const fix = 'set layer3: true to make it a Layer 3 switch';
  const nodeOf = (i: Interface): { node: YNode; path: string } => {
    const lists: Array<['interfaces' | 'logical_interfaces', Interface[]]> = [['interfaces', dev.interfaces], ['logical_interfaces', dev.logical]];
    for (const [key, list] of lists) {
      const k = list.indexOf(i);
      if (k < 0) continue;
      const items = get(m, key) as YNode;
      // the interface's own entry (a mapping with its id, or the "- eth0" shorthand), else the list
      const idOf = (x: YNode): string => {
        const n = x.kind === 'map' ? get(x, 'id') : x;
        return n && n.kind === 'scalar' ? String(n.value) : '';
      };
      const found = items.kind === 'seq' ? items.items.find((x) => idOf(x) === i.id) : undefined;
      return { node: found || items, path: `${dpath}.${key}.${i.id}` };
    }
    return { node: m, path: dpath };
  };
  const ridNode = get(m, 'router_id');
  if (ridNode && !isNull(ridNode)) c.error(ridNode as YNode, dpath + '.router_id', `"${dev.id}" is a Layer 2 switch: it has no router ID (${fix})`);
  const all = deviceInterfaces(dev);
  // (an out-of-band port, listed under "management", is a host's port of its own: any address and VRF)
  const oob = (i: Interface): boolean => dev.management.indexOf(i.id) >= 0;
  const addressed = all.filter((i) => ipConfigured(i) && !oob(i));
  const mgmt = addressed[0];
  for (const i of addressed.slice(1)) {
    const at = nodeOf(i);
    c.error(at.node, at.path, `"${dev.id}" is a Layer 2 switch: it has one management interface with addresses (${mgmt.id}); ${i.id} with addresses too would route between subnets (${fix})`);
  }
  for (const i of all) {
    const at = nodeOf(i);
    if (i.type === 'tunnel') c.error(at.node, at.path, `"${dev.id}" is a Layer 2 switch: tunnel interface ${i.id} needs routing (${fix})`);
    if (i.services.length) c.error(at.node, at.path + '.protocols', `"${dev.id}" is a Layer 2 switch: ${i.id} can't be a member of a ${i.services.map((s) => s.id.toUpperCase()).join(', ')} group (${fix})`);
    if (i.vrf !== undefined && i !== mgmt && !oob(i)) c.error(at.node, at.path + '.vrf', `"${dev.id}" is a Layer 2 switch: only its management interface may be in a VRF (VRF ${i.vrf} on ${i.id}; ${fix})`);
  }
  const mvrf = mgmt ? mgmt.vrf : undefined;
  dev.routes.forEach((rt) => {
    if (rt.vrf === undefined || rt.vrf === mvrf || all.some((i) => oob(i) && i.vrf === rt.vrf)) return;
    c.error(m, `${dpath}.routes[${rt.index}].vrf`, `"${dev.id}" is a Layer 2 switch: its routes are for management, in ${mvrf ? 'VRF ' + mvrf + ' or ' : ''}the default table (VRF ${rt.vrf}; ${fix})`);
  });
}


const BUILTIN_SERVICE_IDS = BUILTIN_SERVICES.map((s) => s.id);

/**
 * A protocol of the model's `protocols:` section that declares `params` (a
 * list, possibly empty) or `router_id` is a routing service devices can
 * enable; its parameters are declared like the built-in ones.
 */
function readServiceDefinition(r: Reader, c: Ctx, m: YMap, path: string, id: string, rawId: string, label: string): ServiceDef | null {
  const pn = get(m, 'params');
  const rn = get(m, 'router_id');
  if (isNull(pn) && isNull(rn)) return null;
  let routerId: RouterIdUse = 'none';
  const ru = r.field(m, 'router_id', path, 20);
  if (ru !== undefined) {
    if (ru === 'required' || ru === 'optional' || ru === 'none') routerId = ru;
    else c.error(rn as YNode, path + '.router_id', `router_id of a protocol says whether it uses a router ID: "required", "optional" or "none"`);
  }
  const params: ParamDef[] = [];
  r.list(pn, path + '.params').forEach((n, i) => {
    const ppath = `${path}.params[${i}]`;
    const pm = r.map(n, ppath);
    if (!pm) return;
    r.keys(pm, SCHEMA.param, ppath);
    const key = r.reqStr(pm, 'key', ppath, 40);
    if (key === undefined) return;
    if (!/^[a-z][a-z0-9_-]{0,39}$/.test(key) || key === ROUTER_ID_KEY) {
      c.error(get(pm, 'key') as YNode, ppath + '.key', key === ROUTER_ID_KEY ? '"router_id" is the shared router ID: declare it with the protocol\'s router_id instead' : `invalid parameter key "${key}": use lowercase letters, digits, _ and -, starting with a letter`);
      return;
    }
    if (params.some((p) => p.key === key)) {
      c.error(get(pm, 'key') as YNode, ppath + '.key', `parameter "${key}" is declared twice`);
      return;
    }
    const typeS = r.field(pm, 'type', ppath, 20) || 'text';
    if (PARAM_TYPES.indexOf(typeS as ParamType) < 0) c.error(get(pm, 'type') as YNode, ppath + '.type', `unknown parameter type "${typeS}"${suggest(typeS, PARAM_TYPES)}`);
    const scopeS = r.field(pm, 'scope', ppath, 20) || 'device';
    if (PARAM_SCOPES.indexOf(scopeS as ParamScope) < 0) c.error(get(pm, 'scope') as YNode, ppath + '.scope', `unknown scope "${scopeS}": use device, interface or endpoint`);
    const p: ParamDef = { key, label: r.field(pm, 'label', ppath, 60) || key, type: (PARAM_TYPES.indexOf(typeS as ParamType) >= 0 ? typeS : 'text') as ParamType, scope: (PARAM_SCOPES.indexOf(scopeS as ParamScope) >= 0 ? scopeS : 'device') as ParamScope };
    if (r.bool(get(pm, 'required'), ppath + '.required')) p.required = true;
    if (p.type === 'int') {
      p.min = r.int(get(pm, 'min'), ppath + '.min', 0, 4294967295, 'minimum') ?? 0;
      p.max = r.int(get(pm, 'max'), ppath + '.max', 0, 4294967295, 'maximum') ?? 4294967295;
    }
    const vals = r.list(get(pm, 'values'), ppath + '.values', true).map((x, j) => r.str(x, `${ppath}.values[${j}]`, 60)).filter((x): x is string => x !== undefined);
    if (p.type === 'enum') {
      if (!vals.length) c.error(pm, ppath + '.values', `an enum parameter needs its values`, { key: 'values' });
      p.values = vals;
    }
    const sug = r.list(get(pm, 'suggest'), ppath + '.suggest', true).map((x, j) => r.str(x, `${ppath}.suggest[${j}]`, 60)).filter((x): x is string => x !== undefined);
    if (sug.length) p.suggest = sug;
    const help = r.field(pm, 'description', ppath, 300);
    if (help) p.help = help;
    params.push(p);
  });
  return { id, label: label || rawId, routerId, params, sessions: true, builtin: false };
}

/**
 * A `protocols:` block of a device (the services it enables, each a mapping
 * of parameters, `{}` without any) or of an interface (its settings of the
 * device's services that have interface parameters). Values are kept as
 * written when valid; a missing mandatory parameter is an error.
 */
function readServices(
  r: Reader,
  c: Ctx,
  node: YNode,
  path: string,
  services: ServiceRegistry,
  scope: 'device' | 'interface',
  device: string,
  rids: Array<{ svc: ServiceConfig; text: string; node: YNode; path: string }>,
  dev?: Device,
): ServiceConfig[] {
  const m = r.map(node, path);
  if (!m) return [];
  const out: ServiceConfig[] = [];
  m.entries.forEach((e, key) => {
    const spath = `${path}.${key}`;
    const def = services.get(key);
    if (!def) {
      c.error(m, spath, `"${key}" is not a routing service${suggest(key, services.keys(), 20)} (a protocol of the model becomes one when its definition declares params)`, { key, line: e.keyLine });
      return;
    }
    const svc: ServiceConfig = { id: key, values: new Map(), line: e.keyLine };
    const own = paramsAt(def, scope);
    if (scope === 'interface') {
      if (!own.length) {
        c.error(m, spath, `${def.label} has no settings per interface; enable it on the device (its protocols:)`, { key, line: e.keyLine });
        return;
      }
      if (dev && !dev.services.some((s) => s.id === key)) {
        c.error(m, spath, `${def.label} is not enabled on "${device}": enable it in the device's protocols: first`, { key, line: e.keyLine });
      }
    }
    const v = e.value;
    if (!isNull(v)) {
      const pm = r.map(v, spath);
      if (pm) {
        // a routing protocol's policy (model/routing-policy.ts) goes with it, on the device
        const policyKeys = scope === 'device' && POLICY_PROTOCOLS.indexOf(key) >= 0 ? ROUTE_POLICY_KEYS.slice() : [];
        const allowed = own.map((p) => p.key).concat(scope === 'device' && def.routerId !== 'none' ? [ROUTER_ID_KEY] : [], policyKeys);
        const where: { [k: string]: string } = {};
        for (const p of def.params) {
          if (p.scope === scope || where[p.key] !== undefined) continue;
          where[p.key] = p.scope === 'interface' ? `${p.label} is set per interface, in the interface's protocols:` : p.scope === 'endpoint' ? `${p.label} is set on ${def.label} relations, in their attrs (per device: ${p.key}: {${device}: …})` : `${p.label} is set on the device, in its protocols:`;
        }
        if (scope === 'interface' || def.routerId === 'none') where[ROUTER_ID_KEY] = `${def.label} uses no router ID`;
        r.keys(pm, allowed, spath, '', where);
        pm.entries.forEach((pe, pk) => {
          if (pk === ROUTER_ID_KEY && allowed.indexOf(pk) >= 0) {
            const t = r.str(pe.value, `${spath}.${pk}`, 64);
            if (t !== undefined) rids.push({ svc, text: t, node: pe.value, path: `${spath}.${pk}` });
            return;
          }
          if (policyKeys.indexOf(pk) >= 0) return;
          const p = own.find((x) => x.key === pk);
          if (!p) return;
          const pv = pe.value;
          if (isNull(pv) || pv.kind !== 'scalar') {
            c.error(pv && !isNull(pv) ? pv : pm, `${spath}.${pk}`, `${p.label} needs a single value`, isNull(pv) ? { key: pk } : {});
            return;
          }
          const t = scalarText(pv) || '';
          const why = paramProblem(p, t);
          if (why) c.error(pv, `${spath}.${pk}`, why);
          else svc.values.set(pk, t.trim());
        });
        if (policyKeys.length && policyKeys.some((k) => pm.entries.has(k))) svc.policy = readRoutingPolicy(r, c, pm, spath, key, def.label);
      }
    }
    // mandatory parameters: nothing is chosen for the user
    for (const p of own) {
      if (!p.required || svc.values.has(p.key)) continue;
      const pm = !isNull(v) && v.kind === 'map' ? (v as YMap) : null;
      if (pm && pm.entries.has(p.key)) continue;
      c.error(pm || m, spath, `${def.label} needs ${p.label.charAt(0).toLowerCase() + p.label.slice(1)} (${p.key})${p.help ? ': ' + p.help : ''}`, pm ? { key: p.key } : { key, line: e.keyLine });
    }
    out.push(svc);
  });
  return out.sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
}

/**
 * A routing protocol's policy (model/routing-policy.ts): advertised
 * prefixes, the default route, redistribution and the ordered filters (import,
 * export). Syntax only; what it does to the routes is the routing
 * analysis' (and its consistency check's).
 */
function readRoutingPolicy(r: Reader, c: Ctx, pm: YMap, spath: string, proto: string, label: string): RoutingPolicy {
  const out: RoutingPolicy = { redistribute: [], import: [], export: [] };
  const adv = pm.entries.get('advertise');
  if (adv) {
    out.advertise = [];
    for (const [k, n] of r.list(adv.value, spath + '.advertise').entries()) {
      const t = n.kind === 'scalar' ? (scalarText(n) || '').trim() : '';
      if (!parsePrefix(t)) c.error(n, `${spath}.advertise[${k}]`, `"${t}" is no prefix (an advertised prefix is written as 10.1.0.0/16)`);
      else out.advertise.push(t);
    }
  }
  const dr = pm.entries.get('default_route');
  if (dr) {
    const t = dr.value.kind === 'scalar' ? (scalarText(dr.value) || '').trim() : '';
    if (t === 'always' || t === 'if_installed') out.defaultRoute = t;
    else c.error(dr.value, spath + '.default_route', `"${t}" is no default-route origination: use always or if_installed`);
  }
  const red = pm.entries.get('redistribute');
  if (red) {
    for (const [k, n] of r.list(red.value, spath + '.redistribute').entries() as IterableIterator<[number, YNode]>) {
      const t = n.kind === 'scalar' ? (scalarText(n) || '').trim() : '';
      if (REDISTRIBUTE_SOURCES.indexOf(t) < 0) c.error(n, `${spath}.redistribute[${k}]`, `"${t}" can't be redistributed: use ${REDISTRIBUTE_SOURCES.join(', ')}`);
      else if (t === proto) c.error(n, `${spath}.redistribute[${k}]`, `${label} can't redistribute itself`);
      else if (out.redistribute.indexOf(t) < 0) out.redistribute.push(t);
    }
  }
  for (const dir of ['import', 'export'] as const) {
    const ln = pm.entries.get(dir);
    if (!ln) continue;
    if (dir === 'export' && LINK_STATE.indexOf(proto) >= 0) {
      c.error(ln.value, `${spath}.export`, `${label} floods what it learns: it has no export filter (its "import:" filter decides what a router installs; redistribution decides what enters it)`);
      continue;
    }
    const items = r.list(ln.value, `${spath}.${dir}`);
    items.forEach((n, k) => {
      const rp = `${spath}.${dir}[${k}]`;
      const rm = r.map(n, rp);
      if (!rm) return;
      r.keys(rm, ROUTE_RULE_KEYS.slice(), rp);
      const action = r.field(rm, 'action', rp, 10);
      if (action !== 'permit' && action !== 'deny') {
        c.error(get(rm, 'action') || rm, rp + '.action', action === undefined ? 'a filter rule needs its action: permit or deny' : `"${action}" is no action: use permit or deny`, get(rm, 'action') ? {} : { key: 'action' });
        return;
      }
      const rule: RouteFilterRule = { action, line: rm.line };
      const prefix = r.field(rm, 'prefix', rp, 64);
      if (prefix !== undefined) {
        const p = parsePrefix(prefix.trim());
        if (!p) {
          c.error(get(rm, 'prefix') as YNode, rp + '.prefix', `"${prefix}" is no prefix`);
          return;
        }
        rule.prefix = prefix.trim();
      }
      for (const lk of ['ge', 'le'] as const) {
        const v = r.field(rm, lk, rp, 4);
        if (v === undefined) continue;
        const n2 = Number(v);
        const p = rule.prefix ? parsePrefix(rule.prefix) : null;
        const max = p && p.version === 6 ? 128 : 32;
        if (!rule.prefix) c.error(get(rm, lk) as YNode, `${rp}.${lk}`, `${lk} goes with a prefix`);
        else if (!/^[0-9]+$/.test(v) || n2 < (p as IpPrefix).prefix || n2 > max) c.error(get(rm, lk) as YNode, `${rp}.${lk}`, `${lk} is a prefix length from ${(p as IpPrefix).prefix} to ${max}`);
        else rule[lk] = n2;
      }
      if (rule.ge !== undefined && rule.le !== undefined && rule.ge > rule.le) c.error(get(rm, 'ge') as YNode, rp + '.ge', 'ge is larger than le: the rule matches nothing');
      const peer = r.field(rm, 'peer', rp, 64);
      if (peer !== undefined) rule.peer = peer.trim();
      const lp = r.field(rm, 'local_pref', rp, 12);
      if (lp !== undefined) {
        if (proto !== 'bgp' || dir !== 'import') c.error(get(rm, 'local_pref') as YNode, rp + '.local_pref', 'local_pref is set by a BGP rule under `import:` only');
        else if (!/^[0-9]+$/.test(lp) || Number(lp) > 4294967295) c.error(get(rm, 'local_pref') as YNode, rp + '.local_pref', 'local_pref is a whole number (0–4294967295)');
        else rule.localPref = Number(lp);
      }
      const pre = r.field(rm, 'prepend', rp, 4);
      if (pre !== undefined) {
        if (proto !== 'bgp' || dir !== 'export') c.error(get(rm, 'prepend') as YNode, rp + '.prepend', 'prepend is set by a BGP export rule only');
        else if (!/^[0-9]+$/.test(pre) || Number(pre) < 1 || Number(pre) > 10) c.error(get(rm, 'prepend') as YNode, rp + '.prepend', 'prepend is how many more times the AS is added: 1 to 10');
        else rule.prepend = Number(pre);
      }
      if ((rule.localPref !== undefined || rule.prepend !== undefined) && rule.action === 'deny') c.error(rm, rp, 'a deny rule sets nothing: local_pref and prepend go with permit');
      out[dir].push(rule);
    });
  }
  return out;
}

/** A router ID as written: an IPv4 address, or a loopback of the device that has an IPv4 address. */
function resolveRouterId(c: Ctx, dev: Device, text: string, node: YNode, path: string): RouterIdValue | null {
  if (routerIdAddress(text)) return { text, address: text.trim() };
  const lo = dev.logical.find((i) => i.id === text);
  if (lo && lo.type === 'loopback') {
    const v4 = lo.addresses.map((a) => parsePrefix(a, true)).find((p) => !!p && p.version === 4);
    if (!v4) {
      c.error(node, path, `loopback "${text}" has no IPv4 address to be the router ID`);
      return { text, iface: text };
    }
    return { text, iface: text, address: (v4 as IpPrefix).bytes.join('.') };
  }
  const any = deviceInterfaces(dev).find((i) => i.id === text);
  const loops = dev.logical.filter((i) => i.type === 'loopback').map((i) => i.id);
  c.error(
    node,
    path,
    any
      ? `"${text}" is ${any.type === 'physical' ? 'a port' : 'not a loopback'}: a router ID is an IPv4 address or a loopback of "${dev.id}"`
      : `"${text}" is not a router ID: write an IPv4 address (e.g. 10.255.0.1) or the id of a loopback of "${dev.id}"${loops.length ? suggest(text, loops) : ''}`,
  );
  return null;
}

/** "a Cloud", "an IDS/IPS · Passive": a device's type line with its article. */
function typeArticle(line: string): string {
  return (/^[AEIOU]/i.test(line) ? 'an ' : 'a ') + line;
}

/** Is a group a public cloud's (a cloud_region, vpc or vnet), or inside one? */
function inCloudGroup(groups: Map<string, Group>, id: string): boolean {
  const seen = new Set<string>();
  for (let g = groups.get(id); g && !seen.has(g.id); g = g.parent !== undefined ? groups.get(g.parent) : undefined) {
    seen.add(g.id);
    if (CLOUD_GROUP_KINDS.some((k) => k.id === g!.kind)) return true;
  }
  return false;
}

// ------------------------------------------------------------ opaque ports and interconnects

/**
 * A System's opaque transit (`opaque_transit:`): groups of its opaque ports
 * that pass illustrative data between each other. Only a System (a fabric
 * switch module, an active hub, a backplane controller) has it; never
 * implied by being on one device. Each group names two or more of its
 * opaque ports, each port in one group at most.
 */
function readOpaqueTransit(r: Reader, c: Ctx, m: YMap, dpath: string, dev: Device): OpaqueTransit[] {
  const node = get(m, 'opaque_transit');
  if (isNull(node)) return [];
  if (!capabilities(dev).opaqueTransit) {
    c.error(node as YNode, dpath + '.opaque_transit', `opaque_transit is for a System (a fabric switch module, an active hub) or an equipment device (a PDU, a breakout box); "${dev.id}" is ${dev.type === NO_DEVICE_TYPE ? 'a device without a type' : withArticle(deviceTypeLabel(dev.type) || dev.type)}`);
    return [];
  }
  const own = new Set(dev.opaquePorts.map((p) => p.id));
  const used = new Map<string, number>();
  const out: OpaqueTransit[] = [];
  r.list(node, dpath + '.opaque_transit').forEach((gn, k) => {
    const gpath = `${dpath}.opaque_transit[${k}]`;
    const gm = r.map(gn, gpath);
    if (!gm) return;
    r.keys(gm, SCHEMA.opaqueTransit, gpath);
    const ports: string[] = [];
    r.list(get(gm, 'ports'), gpath + '.ports', true).forEach((pn, j) => {
      const p = r.str(pn, `${gpath}.ports[${j}]`, 64);
      if (p === undefined) return;
      if (!own.has(p)) {
        const names = Array.from(own);
        c.error(pn, `${gpath}.ports[${j}]`, `"${p}" is not an opaque port of "${dev.id}"` + (names.length ? suggest(p, names) : ' (it declares none: write stack: opaque on a port)'));
        return;
      }
      const prev = used.get(p);
      if (prev !== undefined) c.error(pn, `${gpath}.ports[${j}]`, `"${p}" is already in transit group ${prev + 1}: a port passes data within one group`);
      else used.set(p, k);
      if (ports.indexOf(p) < 0) ports.push(p);
    });
    if (ports.length < 2) c.error(gm, gpath, 'a transit group joins two or more of the device\'s opaque ports');
    else out.push({ ports, line: gm.line });
  });
  return out;
}

/**
 * The `interconnects:` section (model/interconnect.ts): each a topology, a
 * technology (name and version, as text), the protocol it carries if any,
 * a connector, an access model and its endpoints — opaque ports, each
 * attached to one interconnect at most, with a role and a data direction.
 * What may move where is checked here as far as the model alone says it.
 */
function readInterconnects(r: Reader, c: Ctx, items: YNode[], claim: (id: string, kind: string, m: YMap, path: string) => boolean, deviceMap: Map<string, Device>, opaquePorts: Map<string, OpaquePort>, icNodes: Map<string, YMap>): Interconnect[] {
  const out: Interconnect[] = [];
  const attached = new Map<string, string>();
  const L = c.limits;
  const nameVersion = (m: YMap, key: string, path: string, required: boolean): { name: string; version?: string } | undefined => {
    const n = get(m, key);
    if (isNull(n)) {
      if (required) c.error(m, path, `missing required key "${key}" (its name, and a version if it has one: {name: USB, version: "2.0"})`, { key });
      return undefined;
    }
    const nm = r.map(n as YNode, `${path}.${key}`);
    if (!nm) return undefined;
    r.keys(nm, SCHEMA.icTechnology, `${path}.${key}`);
    const name = r.reqStr(nm, 'name', `${path}.${key}`, 60);
    if (name === undefined) return undefined;
    const version = r.field(nm, 'version', `${path}.${key}`, 40);
    return version !== undefined ? { name, version } : { name };
  };
  items.forEach((n, i) => {
    const path = `interconnects[${i}]`;
    const m = r.map(n, path);
    if (!m) return;
    r.keys(m, SCHEMA.interconnect, path, ATTRS_HINT);
    const id = r.id(m, path);
    if (!id) return;
    const ipath = `interconnects.${id}`;
    if (!claim(id, 'interconnect', m, path)) return;
    const cls = r.field(m, 'class', ipath, 20);
    if (cls !== undefined && IC_CLASSES.indexOf(cls as IcClass) < 0) c.error(get(m, 'class') as YNode, ipath + '.class', `"${cls}" is not an interconnect class${suggest(cls, IC_CLASSES)}: use data (the default), signal (an analog or digital signal, a trigger, an encoder, motor phases) or power (a supply line)`);
    const klass: IcClass = cls === 'signal' || cls === 'power' ? cls : 'data';
    const topo = r.reqStr(m, 'topology', ipath, 40);
    if (topo !== undefined && IC_TOPOLOGIES.indexOf(topo as IcTopology) < 0) c.error(get(m, 'topology') as YNode, ipath + '.topology', `"${topo}" is not a topology: use point_to_point (two ports) or shared (one medium with several attachments: a bus)`);
    const topology: IcTopology = topo === 'shared' ? 'shared' : 'point_to_point';
    const technology = nameVersion(m, 'technology', ipath, true) || { name: '?' };
    const protocol = nameVersion(m, 'protocol', ipath, false);
    // a signal or a power line has no access model, carries no protocol and moves no illustrative data
    if (klass !== 'data')
      for (const k of ['access', 'protocol', 'traffic'])
        if (!isNull(get(m, k))) c.error(get(m, k) as YNode, `${ipath}.${k}`, `a ${klass} interconnect has no ${k}${k === 'traffic' ? ' (only data moves illustrative data)' : ''}: ${k} is for data (class: data, the default) — delete "${k}"`);
    const acc = r.field(m, 'access', ipath, 40);
    if (acc !== undefined && IC_ACCESS.indexOf(acc as IcAccess) < 0) c.error(get(m, 'access') as YNode, ipath + '.access', `"${acc}" is not an access model: use peer (the default) or controller_target (controllers initiate transfers with targets: Master / Slave)`);
    const access: IcAccess = acc === 'controller_target' ? 'controller_target' : 'peer';
    const endpoints: IcAttachment[] = [];
    const epNode = get(m, 'endpoints');
    if (isNull(epNode)) c.error(m, ipath, 'missing required key "endpoints" (its ports, each with its role: {port: device:port, role: …})', { key: 'endpoints' });
    r.list(epNode, ipath + '.endpoints').forEach((en, k) => {
      const epath = `${ipath}.endpoints[${k}]`;
      const em = r.map(en, epath);
      if (!em) return;
      r.keys(em, SCHEMA.icEndpoint, epath);
      const ref = r.reqStr(em, 'port', epath, 200);
      if (ref === undefined) return;
      const pn = get(em, 'port') as YNode;
      const colon = ref.indexOf(':');
      const device = colon < 0 ? ref : ref.slice(0, colon);
      const port = colon < 0 ? '' : ref.slice(colon + 1);
      const dev = deviceMap.get(device);
      if (!dev) {
        c.error(pn, epath + '.port', noDevice(device, deviceMap, 'this endpoint'));
        return;
      }
      if (!port) {
        c.error(pn, epath + '.port', `an endpoint is a port: "${device}:port" (one of its opaque ports)`);
        return;
      }
      const key = ifaceKey(device, port);
      if (!opaquePorts.has(key)) {
        const names = dev.opaquePorts.map((p) => p.id);
        const network = deviceInterfaces(dev).some((x) => x.id === port);
        c.error(pn, epath + '.port', network ? `"${key}" is a network port: an interconnect joins opaque ports (write stack: opaque on a port without a network stack)` : `device "${device}" has no opaque port "${port}"` + (names.length ? suggest(port, names) : ' (it declares none: write stack: opaque on a port)'));
        return;
      }
      const prev = attached.get(key);
      if (prev !== undefined) {
        c.error(pn, epath + '.port', `"${key}" is already attached to ${prev === id ? 'this interconnect' : `interconnect "${prev}"`} (a port is attached once)`);
        return;
      }
      attached.set(key, id);
      const rn = get(em, 'role');
      const rt = r.field(em, 'role', epath, 40);
      const dn = get(em, 'data');
      const dt = r.field(em, 'data', epath, 20);
      const sc = r.bool(get(em, 'system_controller'), epath + '.system_controller');
      if (klass !== 'data') {
        const ok = CLASS_ROLES[klass];
        if (sc !== undefined) c.error(get(em, 'system_controller') as YNode, epath + '.system_controller', `system_controller names a data bus's arbiter; on a ${klass} interconnect delete it`);
        if (klass === 'power') {
          // a supply line: each attachment is the supply or a load; no data direction
          let role: IcRole = 'load';
          if (rt === undefined) c.error(em, epath, 'missing required key "role": on a power interconnect each endpoint is the supply or a load', { key: 'role' });
          else if (ok.indexOf(rt as IcRole) < 0) c.error(rn as YNode, epath + '.role', `"${rt}" is not a role on a power interconnect: use supply or load`);
          else role = rt as IcRole;
          if (dt !== undefined) c.error(dn as YNode, epath + '.data', `a power interconnect has no data direction: its role (supply or load) says which way the power goes — delete "data"`);
          endpoints.push({ device, port, role, data: role === 'supply' ? 'send' : 'receive', systemController: false, line: em.line });
          return;
        }
        // a signal: a peer (with its direction: output, input or both) or a monitor (a probe: input only)
        let role: IcRole = 'peer';
        if (rt !== undefined) {
          if (ok.indexOf(rt as IcRole) < 0) c.error(rn as YNode, epath + '.role', `"${rt}" is not a role on a signal interconnect: use peer (the default) or monitor (a probe: it only receives)`);
          else role = rt as IcRole;
        }
        let data: IcData = role === 'monitor' ? 'receive' : 'both';
        if (dt !== undefined) {
          if (IC_DATA.indexOf(dt as IcData) < 0) c.error(dn as YNode, epath + '.data', `"${dt}" is not a signal direction: use send (an output), receive (an input) or both (the default)`);
          else if (role === 'monitor' && dt !== 'receive') c.error(dn as YNode, epath + '.data', 'a monitor only receives: its data is receive');
          else data = dt as IcData;
        }
        endpoints.push({ device, port, role, data, systemController: false, line: em.line });
        return;
      }
      let role: IcRole = access === 'peer' ? 'peer' : 'target';
      if (rt === undefined) {
        if (access === 'controller_target') c.error(em, epath, 'missing required key "role": with controller_target access each endpoint is a controller, a target, controller_target or a monitor', { key: 'role' });
      } else if (CLASS_ROLES.data.indexOf(rt as IcRole) < 0) c.error(rn as YNode, epath + '.role', IC_ROLES.indexOf(rt as IcRole) >= 0 ? `"${rt}" is a role on a power interconnect (class: power); on a data interconnect use ${CLASS_ROLES.data.join(', ')}` : `"${rt}" is not a role: use ${CLASS_ROLES.data.join(', ')}`);
      else if (access === 'peer' && rt !== 'peer' && rt !== 'monitor') c.error(rn as YNode, epath + '.role', `"${rt}" is a role of controller_target access; between peers a participant is a peer or a monitor (or set access: controller_target)`);
      else if (access === 'controller_target' && rt === 'peer') c.error(rn as YNode, epath + '.role', 'with controller_target access a participant is a controller, a target, controller_target or a monitor, not a peer');
      else role = rt as IcRole;
      let data: IcData = role === 'monitor' ? 'receive' : 'both';
      if (dt !== undefined) {
        if (IC_DATA.indexOf(dt as IcData) < 0) c.error(dn as YNode, epath + '.data', `"${dt}" is not a data direction: use both (the default), send or receive`);
        else if (role === 'monitor' && dt !== 'receive') c.error(dn as YNode, epath + '.data', 'a monitor only receives: its data is receive');
        else data = dt as IcData;
      }
      endpoints.push({ device, port, role, data, systemController: sc === true, line: em.line });
    });
    // the cable's passive parts: a point-to-point cable's, from its first endpoint to its second (or to its split: its
    // legs go to the other endpoints)
    icNodes.set(id, m);
    let parts: ReturnType<typeof readParts>;
    let split: Interconnect['split'];
    if (topology === 'shared' && !isNull(get(m, 'parts'))) c.error(get(m, 'parts') as YNode, ipath + '.parts', 'parts describe a point-to-point cable: a shared interconnect (a bus) has none — delete "parts"');
    else {
      const budget: PartsBudget = { used: 0 };
      parts = readParts(r, c, get(m, 'parts'), ipath + '.parts', 'interconnect', budget);
      if (budget.split) split = readSplit(r, c, budget, endpoints);
    }
    const legCount = split ? split.legs.length : 0;
    if (topology === 'point_to_point' && !isNull(epNode) && endpoints.length !== (split ? 1 + legCount : 2))
      c.error(epNode as YNode, ipath + '.endpoints', split ? `a split with ${legCount} legs joins ${1 + legCount} ports: the first and one per leg (here ${endpoints.length})` : `a point_to_point interconnect joins exactly two ports (here ${endpoints.length}); several on one medium are topology: shared (or one cable that divides: a split in its parts)`);
    if (topology === 'shared' && endpoints.length < 2 && !isNull(epNode)) c.error(epNode as YNode, ipath + '.endpoints', 'a shared interconnect has two or more attachments');
    // what moves is judged per channel: the whole cable, or with a split the first endpoint and one leg's end (never leg to leg)
    const sets: Array<{ eps: IcAttachment[]; where: string }> = [];
    if (split && endpoints.length >= 2) {
      for (const g of split.legs) {
        const far = endpoints.find((e) => `${e.device}:${e.port}` === g.end);
        if (far && far !== endpoints[0]) sets.push({ eps: [endpoints[0], far], where: ` on the leg to ${g.end}` });
      }
    } else if (endpoints.length >= 2) sets.push({ eps: endpoints, where: '' });
    for (const { eps, where } of sets) {
      if (klass === 'signal') {
        const outputs = eps.filter(sends);
        const inputs = eps.filter((e) => e.role !== 'monitor' && receives(e));
        if (!outputs.length) c.warn(m, ipath, `signal "${id}" has no output${where}: no endpoint sends it (data: send or both)`);
        else if (!inputs.some((e) => outputs.length > 1 || e !== outputs[0])) c.warn(m, ipath, `signal "${id}" has no input other than a monitor${where}: no endpoint receives it (data: receive or both)`);
      }
      if (klass === 'power') {
        if (!eps.some((e) => e.role === 'supply')) c.warn(m, ipath, `power line "${id}" has no supply${where}: no endpoint has role: supply`);
        if (!eps.some((e) => e.role === 'load')) c.warn(m, ipath, `power line "${id}" has no load${where}: no endpoint has role: load`);
      }
      if (klass === 'data') {
        const senders = eps.filter(sends);
        const receivers = eps.filter(receives);
        if (!senders.length || !receivers.length || (senders.length === 1 && receivers.length === 1 && senders[0] === receivers[0])) c.warn(m, ipath, `no data can move on interconnect "${id}"${where}: ${!senders.length ? 'no endpoint sends' : 'no other endpoint receives'}`);
        if (access === 'controller_target' && !eps.some((e) => e.role === 'controller' || e.role === 'controller_target')) c.warn(m, ipath, `interconnect "${id}" has controller_target access but no controller${where}: nothing can initiate a transfer`);
      }
    }
    // illustrative data that runs with the simulation: started on this interconnect, to recipients anywhere on the opaque side
    const traffic: IcTraffic[] = [];
    r.list(klass === 'data' ? get(m, 'traffic') : undefined, ipath + '.traffic').forEach((tn, k) => {
      const tpath = `${ipath}.traffic[${k}]`;
      const tm = r.map(tn, tpath);
      if (!tm) return;
      r.keys(tm, SCHEMA.icTraffic, tpath);
      const own = (key: string, node: YNode, p: string): boolean => {
        if (endpoints.some((e) => `${e.device}:${e.port}` === key)) return true;
        c.error(node, p, `"${key}" is not an endpoint of interconnect "${id}": a transfer is started on its own interconnect` + suggest(key, endpoints.map((e) => `${e.device}:${e.port}`)));
        return false;
      };
      const initiator = r.reqStr(tm, 'initiator', tpath, 200);
      if (initiator === undefined || !own(initiator, get(tm, 'initiator') as YNode, tpath + '.initiator')) return;
      const from = r.field(tm, 'from', tpath, 200) || initiator;
      if (!own(from, (get(tm, 'from') || get(tm, 'initiator')) as YNode, tpath + '.from')) return;
      const toNode = get(tm, 'to');
      const to: string[] = [];
      if (isNull(toNode)) c.error(tm, tpath, 'missing required key "to" (its recipients: device:port, one or a list)', { key: 'to' });
      else
        r.list(toNode, tpath + '.to', true).forEach((pn, j) => {
          const key = r.str(pn, `${tpath}.to[${j}]`, 200);
          if (key === undefined) return;
          if (!opaquePorts.has(key)) c.error(pn, `${tpath}.to`, `"${key}" is no opaque port of the model: a recipient is "device:port" of an opaque port`);
          else if (key === from) c.error(pn, `${tpath}.to`, `"${key}" is the data source itself`);
          else if (split && key !== endpoints[0].device + ':' + endpoints[0].port && from !== endpoints[0].device + ':' + endpoints[0].port && endpoints.some((e) => `${e.device}:${e.port}` === key) && endpoints.some((e) => `${e.device}:${e.port}` === from)) c.error(pn, `${tpath}.to`, `the legs of split ${split.label || id} are not joined: "${from}" and "${key}" are on different legs (data moves between the first endpoint and a leg's end)`);
          else if (to.indexOf(key) < 0) to.push(key);
        });
      const iText = r.field(tm, 'interval', tpath, 20);
      let interval: number | undefined;
      if (iText === undefined) c.error(tm, tpath, 'missing required key "interval" (between two transfers: 2s, 500ms)', { key: 'interval' });
      else {
        const pv = parseValue({ key: 'interval', yaml: 'interval', label: 'Interval', layer: 0, kind: 'duration', base: 's', dflt: 0, min: 100, max: 86400000, source: '', help: '' }, iText);
        if ('error' in pv) c.error(get(tm, 'interval') as YNode, tpath + '.interval', `Interval ${pv.error}`);
        else interval = pv.value as number;
      }
      const count = r.int(get(tm, 'count'), tpath + '.count', 1, 10000, 'count');
      const size = r.int(get(tm, 'size'), tpath + '.size', 0, 65536, 'size (bytes)');
      if (interval === undefined || !to.length) return;
      traffic.push({ initiator, from, to, interval, ...(count !== undefined ? { count } : {}), size: size !== undefined ? size : 64, line: tm.line });
    });
    out.push({
      id,
      class: klass,
      topology,
      technology,
      protocol,
      connector: r.field(m, 'connector', ipath, 60),
      access,
      endpoints,
      traffic,
      parts,
      ...(split ? { split } : {}),
      label: r.field(m, 'label', ipath, L.maxLabel),
      description: r.field(m, 'description', ipath, L.maxDescription),
      doc: r.doc(m, ipath),
      attrs: r.attrs(get(m, 'attrs'), ipath + '.attrs'),
      line: m.line,
    });
  });
  // a transit group passes on one class (data, a signal, power), never between them; data within one technology:
  // it converts nothing (a signal or power may change its technology on the way: a breakout, a converter, a PDU)
  for (const d of deviceMap.values()) {
    for (const g of d.opaqueTransit) {
      const techs = new Map<string, string>();
      const classes = new Set<IcClass>();
      for (const p of g.ports) {
        const ic = out.find((x) => x.id === attached.get(ifaceKey(d.id, p)));
        if (ic) classes.add(ic.class);
        if (ic && ic.class === 'data') techs.set(ic.technology.name.toLowerCase(), ic.technology.name);
      }
      const at = { kind: 'map', entries: new Map(), line: g.line, col: 1 } as YMap;
      if (classes.size > 1) c.error(at, `devices.${d.id}.opaque_transit`, `transit group of "${d.id}" joins ${IC_CLASSES.filter((k) => classes.has(k)).map((k) => CLASS_TEXT[k].toLowerCase()).join(' and ')} interconnects: a transit group passes on one class only — group the ports of data, of a signal or of power apart`);
      // (an adapter or an I/O module converts: USB to GPIB, a fieldbus to its terminal bus)
      else if (techs.size > 1 && !capabilities(d).opaqueConvert) c.error({ kind: 'map', entries: new Map(), line: g.line, col: 1 } as YMap, `devices.${d.id}.opaque_transit`, `transit group of "${d.id}" joins interconnects of different technologies (${Array.from(techs.values()).sort().join(', ')}): a transit group converts nothing — group ports of one technology (only an adapter or an I/O module converts: type adapter or io_module)`);
    }
  }
  return out;
}

/** A hostname (`hostname:`): DNS labels of letters, digits and hyphens (no leading or trailing hyphen), dots between them, 253 characters at most. */
export const HOSTNAME_RE = /^(?=.{1,253}$)[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?(?:\.[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?)*$/;

/** A device's `hostname` as written (an error and none when it is not a DNS-style name). */
function readHostname(r: Reader, c: Ctx, m: YMap, dpath: string): string | undefined {
  const t = r.field(m, 'hostname', dpath, 253);
  if (t === undefined) return undefined;
  const v = t.trim();
  if (!HOSTNAME_RE.test(v)) {
    c.error(get(m, 'hostname') as YNode, dpath + '.hostname', `"${v}" is no hostname: use letters, digits and hyphens, with dots between its labels (each at most 63 characters, none starting or ending with a hyphen)`);
    return undefined;
  }
  return v;
}

/** An interface's `admin_state`: up or down; anything else is an error and none (never read as up). */
function readAdminState(r: Reader, c: Ctx, im: YMap, ipath: string): 'up' | 'down' | undefined {
  const v = r.field(im, 'admin_state', ipath, 10);
  if (v === undefined) return undefined;
  if (v === 'up' || v === 'down') return v;
  c.error(get(im, 'admin_state') as YNode, ipath + '.admin_state', `"${v}" is no administrative state: use up or down (not written: not stated)`);
  return undefined;
}

/** Two devices with the same hostname (compared without case) are a warning on the later one: a hostname names one device. */
function checkHostnames(c: Ctx, devices: Device[], devNodes: Map<string, { node: YMap; path: string }>): void {
  const seen = new Map<string, string>();
  for (const d of devices) {
    if (d.hostname === undefined) continue;
    const k = d.hostname.toLowerCase();
    const first = seen.get(k);
    const n = devNodes.get(d.id);
    if (first !== undefined && n) c.warn(get(n.node, 'hostname') as YNode, n.path + '.hostname', `hostname "${d.hostname}" is also the hostname of "${first}"; a hostname names one device`);
    else seen.set(k, d.id);
  }
}
