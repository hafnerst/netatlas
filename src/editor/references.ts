/**
 * Where a model file names another object: one table of the places (RULES) that the editor follows for
 * renaming and for counting what a delete breaks. A key of the format that names a device, a cable, a
 * relation, a network, a group, an interconnect, a protocol or an interface gets a row here
 * (test/rename.test.mjs renames every id and interface of every example and fails on one that is left).
 *
 * A pattern is a path from the top of the file: `#` is a list item (the last `#` also matches a single value
 * written instead of the list), `*` any key, `{key}` (last) the mapping's key itself.
 */
import { PARAMS } from '../analysis/sim/params';
import { BUILTIN_SERVICES, ROUTER_ID_KEY } from '../model/services';
import { parseAddress } from '../model/ip';
import { scalarText } from '../validation/validate';
import { YMap, YNode, strNode } from '../yaml/parse';
import { keepTrivia, setKey } from './tree';
import type { EntityKind, Path } from './document';

/**
 * How a place writes what it names:
 *   id         an object's id
 *   end        "device" or "device:interface" (also the mapping {device, interface}); never an address
 *   object     as `end`, "device/application", "kind:id", or the id of a cable, relation, network …
 *   targets    test targets: "device[:interface] [tcp/443], …" (text or a list)
 *   iface      a bare interface id of the same device
 *   hostiface  a bare interface id of the guest's host
 *   key        a mapping's key that is an id (or ends in ".id")
 */
type Form = 'id' | 'end' | 'object' | 'targets' | 'iface' | 'hostiface' | 'key';

interface Rule {
  pattern: string;
  form: Form;
  kinds: readonly EntityKind[];
}

const R = (form: Form, kinds: EntityKind | EntityKind[], ...patterns: string[]): Rule[] => patterns.map((pattern) => ({ pattern, form, kinds: Array.isArray(kinds) ? kinds : [kinds] }));

const D = 'devices.#';
const S = 'devices.#.services';
const PROTOCOL_BLOCKS = [`${D}.protocols`, `${D}.interfaces.#.protocols`, `${D}.logical_interfaces.#.protocols`];
const RULESET_ROWS = [`${D}.communication_matrix.#`, `${D}.nat_rules.#`];

const RULES: Rule[] = [
  ...R('id', 'group', `${D}.group`, 'groups.#.parent', 'views.#.focus.group', 'views.#.collapse.#', 'experiments.#.scope.group'),
  ...R('id', 'device', `${D}.host`, `${S}.container_engine.networks.#.hosts.#`, `${S}.aaa.clients.#`, `${S}.proxy.clients.#`, `${S}.proxy.published.#.servers.#`, `${S}.syslog.senders.#`, `${S}.monitoring.targets.#`, `${S}.load_balancing.backends.#`, `${S}.wireless.controller`, `${S}.applications.#.broker`, `${D}.protocols.*.import.#.peer`, `${D}.protocols.*.export.#.peer`, 'expectations.#.boundary', 'views.#.devices.#', 'experiments.#.scope.device', 'relations.#.attrs.primary', 'relations.#.attrs.secondary'),
  ...R('id', 'network', `${S}.dhcp.scopes.#.network`),
  ...R('id', 'relation', ...RULESET_ROWS.map((r) => `${r}.relation`)),
  ...R('id', ['link', 'relation', 'network'], 'relations.#.over.#'),
  ...R('id', 'protocol', 'relations.#.protocol', 'views.#.hide_protocols.#'),
  ...R('object', 'device', `${S}.applications.#.peer`),
  ...R('object', ['device', 'network'], ...RULESET_ROWS.flatMap((r) => [`${r}.s-host.#`, `${r}.d-host.#`])),
  ...R('object', 'device', 'demands.#.source', 'demands.#.destination'),
  ...R('object', ['device', 'link', 'relation', 'group'], 'failure_domains.#.members.#'),
  ...R('object', 'device', 'expectations.#.from', 'expectations.#.to'),
  ...R('object', ['device', 'link', 'relation'], 'expectations.#.failure.#'),
  ...R('object', ['device', 'link', 'relation', 'interconnect'], 'experiments.#.actions.#.target', 'experiments.#.actions.#.to', 'experiments.#.observe.#.target', 'experiments.#.observe.#.to'),
  ...R('object', ['device', 'network', 'group', 'link', 'relation', 'interconnect'], 'views.#.focus.target'),
  ...R('end', 'device', 'links.#.a', 'links.#.b', 'relations.#.endpoints.#', 'interconnects.#.endpoints.#.port', 'interconnects.#.parts.#.legs.#.end', 'interconnects.#.traffic.#.initiator', 'interconnects.#.traffic.#.from', 'interconnects.#.traffic.#.to.#', `${D}.logical_interfaces.#.destination`),
  ...R('targets', 'device', `${D}.simulation.test_targets`),
  ...R('iface', 'device',
    `${D}.router_id`,
    ...PROTOCOL_BLOCKS.map((b) => `${b}.*.${ROUTER_ID_KEY}`),
    ...PROTOCOL_BLOCKS.map((b) => `${b}.*.track`),
    `${D}.management.#`,
    `${D}.routes.#.interface`,
    `${D}.port_pairs.#.a`, `${D}.port_pairs.#.b`, `${D}.port_pairs.#.copy.#`,
    `${D}.opaque_transit.#.ports.#`,
    `${D}.dns_names.#.interfaces.#`,
    `${D}.logical_interfaces.#.members.#`, `${D}.logical_interfaces.#.source`,
    `${D}.policy.zones.#.interfaces.#`, `${D}.policy.filter_groups.#.bind.#.at`,
    ...RULESET_ROWS.flatMap((r) => [`${r}.ingress.#`, `${r}.egress.#`, `${r}.network-interface.#`, `${r}.translation-ip`]),
    `${S}.applications.#.bind`,
    `${S}.wireless.networks.#.radio`,
    `${S}.vpn.listener`, `${S}.vpn.tunnels.#`, `${S}.vpn.wireguard.tunnel`, `${S}.vpn.ipsec.peers.#.tunnel`,
    `${S}.separation.domains.#.interfaces.#`, `${S}.separation.profiles.#.listen.interface`,
    `${S}.pppoe.interfaces.#`,
    `${S}.ptp.interfaces.#`, `${S}.ptp.reference.#.via`, `${S}.ntp.reference.#.via`,
    `${S}.hypervisor.vswitches.#.uplinks.#`,
    `${S}.container_engine.networks.#.parent`, `${S}.container_engine.networks.#.interface`,
    `${D}.settings.management.interface`, `${D}.settings.management.sources.#.interface`, `${D}.settings.aaa.servers.#.interface`, `${D}.settings.logging.source_interface`,
  ),
  ...R('hostiface', 'device', `${D}.logical_interfaces.#.passthrough`),
  ...R('key', 'device', 'relations.#.attrs.{key}', 'relations.#.attrs.*.{key}'),
  ...R('key', ['device', 'network', 'relation', 'interconnect'], 'layout.physical.{key}', 'layout.logical.{key}'),
  ...R('key', 'protocol', ...PROTOCOL_BLOCKS.map((b) => `${b}.{key}`)),
];

/** The names of relation attributes that are read (beside the protocols' parameters): such a key is never a device's id. */
const ATTR_NAMES: ReadonlySet<string> = new Set([
  'group', 'rp', 'type', 'service-proto', 'upstream', 'peer-address', 'domain-id', 'preempt', 'reload-delay', 'primary', 'secondary',
  ...BUILTIN_SERVICES.flatMap((x) => x.params.map((p) => p.key)),
  ...PARAMS.filter((p) => p.level === 'relation').map((p) => p.yaml),
]);

/** The parameter keys the file's own protocols declare. */
function ownParams(root: YMap): Set<string> {
  const out = new Set<string>();
  const list = root.entries.get('protocols')?.value;
  for (const proto of list && list.kind === 'seq' ? list.items : []) {
    const params = proto.kind === 'map' ? proto.entries.get('params')?.value : undefined;
    for (const p of params && params.kind === 'seq' ? params.items : []) {
      const key = p.kind === 'map' ? p.entries.get('key') : undefined;
      const t = key && scalarText(key.value);
      if (t) out.add(t);
    }
  }
  return out;
}

/** The table as a tree over the path's segments, so a walk of the file only follows what a rule can match. */
interface Trie {
  next: Map<string, Trie>;
  value: Rule[];
  key: Rule[];
}
const trie = (): Trie => ({ next: new Map(), value: [], key: [] });
const ROOT: Trie = (() => {
  const root = trie();
  const add = (segs: string[], rule: Rule): void => {
    let t = root;
    const key = segs[segs.length - 1] === '{key}';
    for (const s of key ? segs.slice(0, -1) : segs) {
      let n = t.next.get(s);
      if (!n) t.next.set(s, (n = trie()));
      t = n;
    }
    (key ? t.key : t.value).push(rule);
  };
  for (const r of RULES) {
    const segs = r.pattern.split('.');
    add(segs, r);
    if (segs[segs.length - 1] === '#') add(segs.slice(0, -1), r);
  }
  return root;
})();

/** One place that names what was asked for, and how to write another name there. */
export interface Ref {
  /** the value, or (form `key`) the mapping entry whose key names it */
  path: Path;
  /** write the new id (and interface) there; `map` is the YAML tree's accessor */
  write: (newId: string, newIf?: string) => void;
}

export interface RefQuery {
  kind: EntityKind;
  id: string;
  /** an interface of the device `id`: only the places that name it */
  iface?: string;
  /** also the keys of the layout section (a rename moves the stored positions; a delete breaks nothing there) */
  layout?: boolean;
}

/** A scalar with `text`, quoted as the one it replaces. */
function like(n: YNode, text: string): YNode {
  const s = keepTrivia(n, strNode(text));
  if (n.kind === 'scalar' && s.kind === 'scalar' && (n.style === 'double' || n.style === 'single')) {
    s.quoted = true;
    s.style = n.style;
  }
  return s;
}

/**
 * Every place of the file that names the object (or the interface). `hostOf` answers for a guest's passthrough:
 * the id of the device that hosts the device at that index.
 */
export function findRefs(root: YMap, q: RefQuery): Ref[] {
  const out: Ref[] = [];
  const { kind, id, iface } = q;
  const ci = kind === 'protocol' ? id.toLowerCase() : null;
  const same = (t: string): boolean => (ci !== null ? t.toLowerCase() === ci : t === id);
  const devices = root.entries.get('devices')?.value;
  const devAt = (i: number, key: string): string => {
    const d = devices && devices.kind === 'seq' ? devices.items[i] : undefined;
    const e = d && d.kind === 'map' ? d.entries.get(key) : undefined;
    return (e && scalarText(e.value)) || '';
  };

  const own = ownParams(root);
  /** an experiment's observation of a step (`of: send` or `app`): its bare target is an action's id, never an object's */
  const stepId = (path: Path, t: string): boolean => {
    if (path[0] !== 'experiments' || path[2] !== 'observe' || path[4] !== 'target' || t.indexOf('/') >= 0) return false;
    let n: YNode | undefined = root.entries.get('experiments')?.value;
    for (const k of path.slice(1, 4)) n = n && n.kind === 'seq' ? n.items[k as number] : n && n.kind === 'map' ? n.entries.get(k as string)?.value : undefined;
    const of = n && n.kind === 'map' ? n.entries.get('of') : undefined;
    const what = of && (scalarText(of.value) || '').trim().toLowerCase();
    return what === 'send' || what === 'app';
  };

  /** a binding of a VLAN filter group: its `at` is a VLAN number, never an interface */
  const atVlan = (path: Path): boolean => {
    if (path[3] !== 'filter_groups' || path[path.length - 1] !== 'at') return false;
    const d = devices && devices.kind === 'seq' ? devices.items[path[1] as number] : undefined;
    const pol = d && d.kind === 'map' ? d.entries.get('policy')?.value : undefined;
    const groups = pol && pol.kind === 'map' ? pol.entries.get('filter_groups')?.value : undefined;
    const g = groups && groups.kind === 'seq' ? groups.items[path[4] as number] : undefined;
    const k = g && g.kind === 'map' ? g.entries.get('kind') : undefined;
    return !!k && (scalarText(k.value) || '').trim().toLowerCase() === 'vlan';
  };

  /** the new text of one value, or null when it does not name what is asked for */
  const value = (form: Form, t: string, path: Path): ((newId: string, newIf?: string) => string) | null => {
    if (stepId(path, t)) return null;
    // a view's focus reads "link:l1" as the cable and "device:p1" as the device p1, whatever a device is called (model/views.ts focusRef)
    const k = t.indexOf(':');
    if (path[0] === 'views' && form === 'object' && k > 0 && ['network', 'group', 'link', 'relation', 'device'].indexOf(t.slice(0, k)) >= 0) {
      return iface === undefined && t.slice(0, k) === kind && t.slice(k + 1) === id ? (newId) => `${kind}:${newId}` : null;
    }
    // a bare interface id is no object's name, even when the two are written alike
    if (iface === undefined && (form === 'iface' || form === 'hostiface')) return null;
    if (iface !== undefined) {
      if (atVlan(path)) return null;
      if (form === 'iface') return path[0] === 'devices' && devAt(path[1] as number, 'id') === id && t === iface ? (_n, newIf) => newIf as string : null;
      if (form === 'hostiface') return path[0] === 'devices' && devAt(path[1] as number, 'host') === id && t === iface ? (_n, newIf) => newIf as string : null;
      if (form === 'end' || form === 'object') return t === `${id}:${iface}` ? (newId, newIf) => `${newId}:${newIf}` : null;
    }
    if (iface !== undefined && form !== 'targets') return null;
    if (form === 'targets') {
      const items = t.split(',');
      const hit = (tok: string): boolean => (iface !== undefined ? tok === `${id}:${iface}` : tok === id || tok.indexOf(id + ':') === 0);
      const tokenOf = (item: string): string => item.trim().split(/\s+/)[0] || '';
      if (!items.some((x) => hit(tokenOf(x)))) return null;
      return (newId, newIf) =>
        items
          .map((x) => {
            const tok = tokenOf(x);
            if (!hit(tok)) return x;
            const next = iface !== undefined ? `${newId}:${newIf}` : newId + tok.slice(id.length);
            return x.replace(tok, () => next);
          })
          .join(',');
    }
    if (form === 'id') return same(t) ? (newId) => newId : null;
    if (parseAddress(t)) return null;
    if (same(t)) return (newId) => newId;
    // "kind:id" (a saved view's focus), "device:interface", "device/application"
    const c = t.indexOf(':');
    if (form === 'object' && c > 0 && t.slice(0, c) === kind && t.slice(c + 1) === id) return (newId) => `${kind}:${newId}`;
    if (kind !== 'device') return null;
    const sep = form === 'object' ? /[:/]/.exec(t) : c > 0 ? { index: c } : null;
    return sep && t.slice(0, sep.index) === id ? (newId) => newId + t.slice(sep.index) : null;
  };

  const visitValue = (rules: Rule[], n: YNode, path: Path, parent: YMap | null, k: string | number, set: (v: YNode) => void): void => {
    for (const r of rules) {
      if (r.form === 'key' || (iface === undefined && r.kinds.indexOf(kind) < 0) || (iface !== undefined && (kind !== 'device' || r.kinds.indexOf('device') < 0))) continue;
      if (r.form === 'end' && n.kind === 'map') {
        // {device, interface}
        const d = n.entries.get('device');
        const f = n.entries.get('interface');
        if (!d || scalarText(d.value) !== id || (iface !== undefined && (!f || scalarText(f.value) !== iface))) continue;
        out.push({ path, write: (newId, newIf) => (iface !== undefined ? setKey(n, 'interface', strNode(newIf as string)) : setKey(n, 'device', strNode(newId))) });
        return;
      }
      if (n.kind !== 'scalar') continue;
      const t = scalarText(n);
      if (t === undefined) continue;
      const to = value(r.form, t, path);
      if (!to) continue;
      out.push({ path, write: (newId, newIf) => set(like(n, to(newId, newIf))) });
      return;
    }
  };

  const visitKey = (rules: Rule[], map: YMap, key: string, path: Path): void => {
    if (iface !== undefined) return;
    for (const r of rules) {
      if (r.kinds.indexOf(kind) < 0 || (!q.layout && r.pattern.indexOf('layout.') === 0)) continue;
      const suffix = key.length > id.length + 1 && key.endsWith('.' + id) && r.pattern.indexOf('relations.') === 0;
      if (!same(key) && !suffix) continue;
      // (an attribute of the relation, not a device's id that happens to be written like it)
      if (!suffix && r.pattern === 'relations.#.attrs.{key}' && (ATTR_NAMES.has(key) || own.has(key))) continue;
      out.push({
        path,
        write: (newId) => {
          const next = suffix ? key.slice(0, -id.length) + newId : newId;
          if (map.entries.has(next)) return;
          const entries = Array.from(map.entries);
          map.entries.clear();
          for (const [k, v] of entries) map.entries.set(k === key ? next : k, v);
        },
      });
      return;
    }
  };

  const walk = (n: YNode, t: Trie, path: Path): void => {
    if (n.kind === 'map') {
      for (const [k, e] of n.entries) {
        const p = path.concat(k);
        if (t.key.length) visitKey(t.key, n, k, p);
        for (const next of [t.next.get(k), t.next.get('*')]) {
          if (!next) continue;
          if (next.value.length) visitValue(next.value, e.value, p, n, k, (v) => (e.value = v));
          walk(e.value, next, p);
        }
      }
    } else if (n.kind === 'seq') {
      const next = t.next.get('#');
      if (!next) return;
      n.items.forEach((item, i) => {
        const p = path.concat(i);
        if (next.value.length) visitValue(next.value, item, p, null, i, (v) => (n.items[i] = v));
        walk(item, next, p);
      });
    }
  };
  walk(root, ROOT, []);
  return out;
}
