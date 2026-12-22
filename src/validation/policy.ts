/**
 * A device's ACL / firewall feature (`policy:`, model/net-policy.ts) and its
 * two rulesets (`communication_matrix`, `nat_rules`, model/ruleset.ts): their
 * syntax as the device is read (readNetPolicy), their references once the
 * model is built (checkNetPolicies). Every cell is checked by the contract
 * module's rowProblems / refProblems — the same checks as the editors, the
 * spreadsheet import and the device export.
 *
 * The earlier forms (`policy.default`, `policy.rules`, a firewall's
 * `simulation.allow`, the NAT service's `rules`) are read through one
 * converter (model/ruleset-migrate.ts): exact items behave as before, items
 * to review are not evaluated, each earlier block is one warning, and an
 * earlier and a new form on one device is an error. Only a device that
 * forwards IP (a router, a Layer 3 switch, a firewall) has rules; a Security
 * gateway's Domain separation is its own.
 */
import { capabilities, deviceRoutingRole } from '../model/capabilities';
import { autoIpv6 } from '../model/ipv6';
import { parseAddress, parsePrefix, prefixContains } from '../model/ip';
import { FilterGroup, NetPolicy, compileRule } from '../model/net-policy';
import { HostRef, RulesetDeviceCtx, RulesetKind, RulesetRow, cellText, parseRowId, refProblems, rowKeys, rowProblems } from '../model/ruleset';
import { LEGACY_GROUP, LEGACY_GROUP_DEF, LegacyNatRule, LegacyRule, MigrateCtx, MigrationItem, migrateAllow, migrateNatRules, migratePolicyRules } from '../model/ruleset-migrate';
import { Device, Model, deviceInterfaces, ifaceKey } from '../model/types';
import { YMap, YNode } from '../yaml/parse';
import { SCHEMA } from '../yaml/schema';
import { Ctx, Reader, get, isNull, scalarText } from './reader';

/** A row as read, with the nodes of its cells (for issues at the cell). */
interface RowNodes {
  row: RulesetRow;
  map: YMap;
  path: string;
}

export interface PolicyNodes {
  dev: Device;
  /** the device's mapping */
  devNode: YMap;
  /** the `policy:` mapping and its path */
  node?: YMap;
  path: string;
  /** the earlier `policy.rules`, as read */
  legacyRules?: LegacyRule[];
  legacyRulesNode?: YNode;
  legacyDefaultNode?: YNode;
  cm: RowNodes[];
  cmNode?: YNode;
  nat: RowNodes[];
  natNode?: YNode;
}

/** A scalar or a list of scalars, as texts (empty values left out). */
function texts(r: Reader, n: YNode | undefined, path: string): Array<{ text: string; node: YNode }> {
  if (!n || isNull(n)) return [];
  if (n.kind === 'scalar') {
    const t = (scalarText(n) || '').trim();
    return t ? [{ text: t, node: n }] : [];
  }
  return r
    .list(n, path)
    .map((x) => ({ text: x.kind === 'scalar' ? (scalarText(x) || '').trim() : '', node: x }))
    .filter((x) => x.text);
}

/** Why a device can't hold rules, or null. */
function noRules(dev: Device): string | null {
  const caps = capabilities(dev);
  if (caps.securityGateway) return `"${dev.id}" is a Security gateway: its Domain separation is its policy (services.separation)`;
  if (deviceRoutingRole(dev) !== 'router' && !caps.firewallPolicy) return `"${dev.id}" forwards no IP: rules apply on a router, a Layer 3 switch or a firewall`;
  return null;
}

/** A ruleset's rows as written: each cell's text (a scalar; anything else is an error). */
function readRows(r: Reader, c: Ctx, kind: RulesetKind, n: YNode, path: string): RowNodes[] {
  const out: RowNodes[] = [];
  const keys = rowKeys(kind);
  r.list(n, path).forEach((rn, k) => {
    const rp = `${path}[${k}]`;
    const rm = r.map(rn, rp);
    if (!rm) return;
    r.keys(rm, kind === 'communication_matrix' ? SCHEMA.cmRow : SCHEMA.natRow, rp);
    const row: RulesetRow = {};
    for (const key of keys) {
      const v = get(rm, key);
      if (isNull(v)) continue;
      if ((v as YNode).kind !== 'scalar') {
        c.error(v as YNode, `${rp}.${key}`, `${key} is one value (text), not ${(v as YNode).kind === 'seq' ? 'a list' : 'a mapping'}`);
        continue;
      }
      row[key] = scalarText(v as YNode) || '';
    }
    out.push({ row, map: rm, path: rp });
  });
  return out;
}

/** Read a device's `policy:` and its rulesets (syntax only). The policy, or undefined when none is written. */
export function readNetPolicy(r: Reader, c: Ctx, m: YMap, dpath: string, dev: Device, nodes: PolicyNodes[]): NetPolicy | undefined {
  const pn = get(m, 'policy');
  const cmn = get(m, 'communication_matrix');
  const natn = get(m, 'nat_rules');
  const entry: PolicyNodes = { dev, devNode: m, path: dpath + '.policy', cm: [], nat: [] };
  const why = noRules(dev);
  if (!isNull(cmn)) {
    if (why) c.error(cmn as YNode, dpath + '.communication_matrix', `${why}; delete "communication_matrix"`);
    else {
      entry.cm = readRows(r, c, 'communication_matrix', cmn as YNode, dpath + '.communication_matrix');
      entry.cmNode = cmn;
      dev.commMatrix = entry.cm.map((x) => x.row);
    }
  }
  if (!isNull(natn)) {
    if (why || !capabilities(dev).l3Forward) c.error(natn as YNode, dpath + '.nat_rules', `${why || `"${dev.id}" routes nothing: NAT rules apply on a device that routes`}; delete "nat_rules"`);
    else {
      entry.nat = readRows(r, c, 'nat_rules', natn as YNode, dpath + '.nat_rules');
      entry.natNode = natn;
      dev.natRules = entry.nat.map((x) => x.row);
    }
  }
  nodes.push(entry);
  if (!pn || isNull(pn)) return undefined;
  const path = dpath + '.policy';
  if (why) {
    c.error(pn, path, `${why}; delete "policy"`);
    return undefined;
  }
  const pm = r.map(pn, path);
  if (!pm) return undefined;
  entry.node = pm;
  r.keys(pm, SCHEMA.netPolicy, path);
  const out: NetPolicy = { zones: [], filterGroups: [], rules: [], line: pm.line };
  const bool = (key: string): boolean | undefined => {
    const n = get(pm, key);
    if (!n || isNull(n)) return undefined;
    const t = n.kind === 'scalar' ? scalarText(n) : undefined;
    if (t !== 'true' && t !== 'false') {
      c.error(n, `${path}.${key}`, `${key} is true or false`);
      return undefined;
    }
    return t === 'true';
  };
  const en = bool('enabled');
  if (en !== undefined) out.enabled = en;
  const st = bool('stateful');
  if (st !== undefined) out.stateful = st;
  const da = r.field(pm, 'default_action', path, 10);
  if (da !== undefined) {
    const v = da.trim().toLowerCase();
    if (v === 'allow' || v === 'deny') out.defaultAction = v;
    else c.error(get(pm, 'default_action') as YNode, path + '.default_action', `"${da}" is no default action: allow (a denylist: what no row decides passes) or deny (an allowlist)`);
  }
  // the earlier form: `default: permit | deny`
  const def = r.field(pm, 'default', path, 10);
  if (def !== undefined) {
    entry.legacyDefaultNode = get(pm, 'default');
    out.legacy = true;
    if (def !== 'permit' && def !== 'deny') c.error(get(pm, 'default') as YNode, path + '.default', `"${def}" is no default action: use permit or deny (or write default_action: allow or deny)`);
    else if (out.defaultAction === undefined) out.defaultAction = def === 'permit' ? 'allow' : 'deny';
  }
  r.list(get(pm, 'zones'), path + '.zones').forEach((zn, k) => {
    const zp = `${path}.zones[${k}]`;
    const zm = r.map(zn, zp);
    if (!zm) return;
    r.keys(zm, SCHEMA.policyZone, zp);
    const name = r.field(zm, 'name', zp, 64);
    if (!name || !name.trim()) {
      c.error(get(zm, 'name') || zm, zp + '.name', 'a zone needs its name', get(zm, 'name') ? {} : { key: 'name' });
      return;
    }
    if (out.zones.some((z) => z.name === name.trim())) c.error(get(zm, 'name') as YNode, zp + '.name', `zone "${name}" is defined twice`);
    out.zones.push({ name: name.trim(), interfaces: texts(r, get(zm, 'interfaces'), zp + '.interfaces').map((x) => x.text) });
  });
  r.list(get(pm, 'filter_groups'), path + '.filter_groups').forEach((gn, k) => {
    const gp = `${path}.filter_groups[${k}]`;
    const gm = r.map(gn, gp);
    if (!gm) return;
    r.keys(gm, SCHEMA.filterGroup, gp);
    const name = r.field(gm, 'name', gp, 64);
    if (!name || !name.trim()) {
      c.error(get(gm, 'name') || gm, gp + '.name', 'a filter group needs its name', get(gm, 'name') ? {} : { key: 'name' });
      return;
    }
    if (out.filterGroups.some((g) => g.name === name.trim())) c.error(get(gm, 'name') as YNode, gp + '.name', `filter group "${name}" is defined twice`);
    const g: FilterGroup = { name: name.trim(), bind: [] };
    r.list(get(gm, 'bind'), gp + '.bind').forEach((bn, j) => {
      const bp = `${gp}.bind[${j}]`;
      const bm = r.map(bn, bp);
      if (!bm) return;
      r.keys(bm, SCHEMA.filterBind, bp);
      const at = r.field(bm, 'at', bp, 64);
      const dir = r.field(bm, 'dir', bp, 8);
      if (!at || !at.trim()) c.error(get(bm, 'at') || bm, bp + '.at', 'a binding needs where it applies: an interface, a zone or ANY', get(bm, 'at') ? {} : { key: 'at' });
      else if (dir === undefined || (dir.trim().toLowerCase() !== 'in' && dir.trim().toLowerCase() !== 'out')) c.error(get(bm, 'dir') || bm, bp + '.dir', 'a binding needs its direction: in (traffic entering there) or out (leaving there)', get(bm, 'dir') ? {} : { key: 'dir' });
      else g.bind.push({ at: at.trim().toUpperCase() === 'ANY' ? 'ANY' : at.trim(), dir: dir.trim().toLowerCase() as 'in' | 'out' });
    });
    if (!g.bind.length) c.warn(gm, gp, `filter group "${g.name}" is bound nowhere: its rows apply nowhere (add a binding: at an interface, a zone or ANY, in or out)`, { key: 'bind' });
    out.filterGroups.push(g);
  });
  // the earlier form: `rules:` (first match, permit / deny)
  const rn = get(pm, 'rules');
  if (rn && !isNull(rn)) {
    out.legacy = true;
    entry.legacyRulesNode = rn;
    entry.legacyRules = [];
    r.list(rn, path + '.rules').forEach((x, k) => {
      const rp = `${path}.rules[${k}]`;
      const rm = r.map(x, rp);
      if (!rm) return;
      r.keys(rm, SCHEMA.policyRule, rp);
      const action = r.field(rm, 'action', rp, 10);
      const proto = (r.field(rm, 'proto', rp, 10) || 'any') as LegacyRule['proto'];
      if ((action !== 'permit' && action !== 'deny') || ['any', 'tcp', 'udp', 'icmp'].indexOf(proto) < 0) {
        c.error(rm, rp, 'an earlier rule needs action permit or deny and proto any, tcp, udp or icmp');
        return;
      }
      const lr: LegacyRule = { action, proto, source: texts(r, get(rm, 'source'), rp + '.source').map((y) => y.text), destination: texts(r, get(rm, 'destination'), rp + '.destination').map((y) => y.text), in: texts(r, get(rm, 'in'), rp + '.in').map((y) => y.text), out: texts(r, get(rm, 'out'), rp + '.out').map((y) => y.text), line: rm.line };
      const name = r.field(rm, 'name', rp, 80);
      if (name) lr.name = name.trim();
      const sp = r.field(rm, 'sport', rp, 80);
      if (sp) lr.sport = sp.trim();
      const dp = r.field(rm, 'dport', rp, 80);
      if (dp) lr.dport = dp.trim();
      const fz = r.field(rm, 'from_zone', rp, 64);
      if (fz) lr.fromZone = fz.trim();
      const tz = r.field(rm, 'to_zone', rp, 64);
      if (tz) lr.toZone = tz.trim();
      entry.legacyRules!.push(lr);
    });
  }
  return out;
}

/** The written addresses of an interface as host prefixes. */
function hostPrefixes(addrs: string[]): string[] {
  const out: string[] = [];
  for (const t of addrs) {
    const a = parseAddress(t.split('/')[0]);
    if (a) out.push(`${t.split('/')[0]}/${a.version === 4 ? 32 : 128}`);
  }
  return out;
}

/** What a model reference in s-host / d-host is: a device, device:interface or network id. */
export function hostRefOf(model: Model, text: string): HostRef | null {
  const t = cellText(text);
  if (model.index.devices.has(t)) return { kind: 'device' };
  const n = model.index.networks.get(t);
  if (n) return n.cidr ? { kind: 'network', cidr: n.cidr } : { kind: 'network' };
  const k = t.indexOf(':');
  if (k > 0 && model.index.interfaces.has(ifaceKey(t.slice(0, k), t.slice(k + 1)))) return { kind: 'interface' };
  return null;
}

/** The device's context for the contract's reference checks. */
export function rulesetCtx(model: Model, dev: Device): RulesetDeviceCtx {
  const pol = dev.policy;
  return {
    device: dev.id,
    interfaces: deviceInterfaces(dev).map((i) => i.id),
    physical: dev.interfaces.map((i) => i.id),
    zones: pol ? pol.zones.map((z) => z.name) : [],
    groups: pol ? pol.filterGroups.map((g) => g.name) : [],
    host: (t) => hostRefOf(model, t),
  };
}

/** The converter's view of a device and the model. */
function migrateCtx(model: Model, dev: Device): MigrateCtx {
  const nat = dev.appServices ? dev.appServices.get('nat') : undefined;
  const list = (v: unknown): string[] => (Array.isArray(v) ? (v as string[]) : []);
  const inside = nat ? list(nat.values.inside) : [];
  const outside = nat ? list(nat.values.outside) : [];
  const ifs = (d: Device, ids?: string[]) => deviceInterfaces(d).filter((i) => !ids || ids.indexOf(i.id) >= 0);
  const fwAct = dev.simulation ? dev.simulation.get('fw-action') : undefined;
  return {
    device: dev.id,
    reject: capabilities(dev).firewallPolicy && String(fwAct) === 'reject',
    resolve: (spec) => {
      const d = model.index.devices.get(spec);
      if (d) return { kind: 'device', prefixes: ifs(d).flatMap((i) => hostPrefixes(i.addresses)), runtime: ifs(d).some((i) => i.dhcp || autoIpv6(i.ipv6)) };
      const n = model.index.networks.get(spec);
      if (n) return { kind: 'network', prefixes: n.cidr ? [n.cidr] : [], runtime: false };
      const k = spec.indexOf(':');
      const i = k > 0 ? model.index.interfaces.get(ifaceKey(spec.slice(0, k), spec.slice(k + 1))) : undefined;
      if (i) return { kind: 'interface', prefixes: hostPrefixes(i.addresses), runtime: i.dhcp || autoIpv6(i.ipv6) };
      return null;
    },
    networkFor: (prefix) => {
      const p = parsePrefix(prefix, false);
      if (!p) return null;
      const n = model.networks.find((x) => {
        const q = x.cidr ? parsePrefix(x.cidr) : null;
        return !!q && q.version === p.version && q.prefix === p.prefix && prefixContains(q, p);
      });
      return n ? n.id : null;
    },
    ownerOf: (addr) => {
      const a = parseAddress(addr);
      if (!a) return null;
      const d = model.devices.find((x) => ifs(x).some((i) => i.addresses.some((t) => t.split('/')[0] === addr)));
      return d ? d.id : null;
    },
    outsideAddrs: ifs(dev, outside).flatMap((i) => i.addresses.map((t) => t.split('/')[0]).filter((t) => t.indexOf(':') < 0)),
    outsideRuntime: ifs(dev, outside).some((i) => i.dhcp),
    inside,
    insideFor: (addr) => {
      const a = parseAddress(addr);
      if (!a) return null;
      const i = ifs(dev, inside).find((x) => x.addresses.some((t) => {
        const p = parsePrefix(t);
        return !!p && prefixContains(p, a);
      }));
      return i ? i.id : null;
    },
  };
}

function legacyNatRules(dev: Device): LegacyNatRule[] | undefined {
  const nat = dev.appServices ? dev.appServices.get('nat') : undefined;
  const rules = nat ? nat.lists.rules : undefined;
  if (!rules || !rules.length) return undefined;
  return rules.map((x) => ({ type: typeof x.type === 'string' ? x.type : undefined, source: typeof x.source === 'string' ? x.source : undefined, to: typeof x.to === 'string' ? x.to : undefined, port: typeof x.port === 'number' ? x.port : undefined, toPort: typeof x.to_port === 'number' ? x.to_port : undefined, protocol: typeof x.protocol === 'string' ? x.protocol : undefined, line: 0 }));
}

function countText(items: MigrationItem[]): string {
  const exact = items.filter((x) => x.status === 'exact').length;
  const review = items.length - exact;
  return `exact: ${exact}${review ? `; to review: ${review} (not evaluated until converted)` : ''}`;
}

/**
 * The rulesets once the model is built: each row's cells and references (the contract's checks), ids unique in the
 * model, the earlier forms converted (with their warnings), and the policy's rows compiled for the engine.
 */
export function checkNetPolicies(c: Ctx, model: Model, nodes: PolicyNodes[]): void {
  // every written id of the model first: the converter's ids come after the highest, in device order
  const ids: string[] = [];
  const seen = new Map<string, string>();
  for (const e of nodes)
    for (const [kind, rows] of [['communication_matrix', e.cm], ['nat_rules', e.nat]] as Array<[RulesetKind, RowNodes[]]>)
      for (const x of rows) {
        const id = cellText(x.row.id);
        if (!id || !parseRowId(id)) continue;
        const prev = seen.get(id);
        if (prev !== undefined) c.error(get(x.map, 'id') as YNode, x.path + '.id', `id "${id}" is used twice (also ${prev}): every row needs its own (re-id duplicates)`);
        else seen.set(id, `${e.dev.id}'s ${kind}`);
        ids.push(id);
        void kind;
      }
  for (const e of nodes) {
    const dev = e.dev;
    const pol = dev.policy;
    const hasIf = (i: string): boolean => model.index.interfaces.has(ifaceKey(dev.id, i));
    if (pol && e.node) {
      pol.zones.forEach((z, k) => {
        for (const i of z.interfaces) if (!hasIf(i)) c.error(e.node as YMap, `${e.path}.zones[${k}].interfaces`, `zone "${z.name}": "${dev.id}" has no interface "${i}"`);
        if (hasIf(z.name)) c.error(e.node as YMap, `${e.path}.zones[${k}].name`, `zone "${z.name}" has the name of an interface of "${dev.id}": a row's ingress or egress would be ambiguous`);
      });
      pol.filterGroups.forEach((g, k) => {
        for (const b of g.bind) if (b.at !== 'ANY' && !hasIf(b.at) && !pol.zones.some((z) => z.name === b.at)) c.error(e.node as YMap, `${e.path}.filter_groups[${k}].bind`, `filter group "${g.name}": "${b.at}" is no interface or zone of "${dev.id}" (or ANY)`);
      });
      if (pol.defaultAction === undefined && !e.legacyDefaultNode && !get(e.node, 'default_action')) c.error(e.node, e.path, 'a policy needs its default action: default_action: allow (a denylist) or deny (an allowlist) — never assumed', { key: 'default_action' });
      if (get(e.node, 'default') && get(e.node, 'default_action')) c.error(get(e.node, 'default') as YNode, e.path + '.default', '"default" is the earlier form of default_action: keep default_action and delete default');
      if (pol.enabled === undefined && !pol.legacy) c.warn(e.node, e.path, `${dev.id}'s policy doesn't say whether it is enabled: write enabled: true or false (until then its traffic is not evaluated)`, { key: 'enabled' });
    }
    // the earlier forms: one converter, one warning per block; never beside the new form
    const mctx = migrateCtx(model, dev);
    const cmItems: MigrationItem[] = [];
    if (e.legacyRules) {
      if (e.cm.length) c.error(e.legacyRulesNode as YNode, e.path + '.rules', `${dev.id} has rules in the earlier form (policy.rules) and a communication_matrix: two rule bases — rewrite the earlier rules as rows or delete them`);
      else {
        const items = migratePolicyRules(e.legacyRules, mctx, ids);
        cmItems.push(...items);
        c.warn(e.legacyRulesNode as YNode, e.path + '.rules', `${dev.id}'s policy is written in the earlier form (default, rules): it is still evaluated, but its rules can't be edited as a communication matrix — Convert to rulesets… in its ACL / firewall policy card (${countText(items)})`);
      }
    } else if (e.legacyDefaultNode) c.warn(e.legacyDefaultNode, e.path + '.default', `"default: permit | deny" is the earlier form: write default_action: allow or deny (Convert to rulesets… in its ACL / firewall policy card does it)`);
    const sub = (n: YNode | undefined, key: string): YNode | undefined => (n && n.kind === 'map' ? get(n, key) : undefined);
    const allowNode = sub(get(e.devNode, 'simulation'), 'allow') || e.devNode;
    const allow = dev.simulation ? dev.simulation.get('fw-allow') : undefined;
    if (allow !== undefined && String(allow).trim() !== '' && capabilities(dev).firewallPolicy) {
      const item = migrateAllow(String(allow), mctx, ids, allowNode.line);
      if (pol || e.cm.length) c.error(allowNode, `devices.${dev.id}.simulation.allow`, `${dev.id} has an allow list (the earlier form, simulation.allow) and a policy: two rule bases — rewrite the allow list as rows or delete it`);
      else c.warn(allowNode, `devices.${dev.id}.simulation.allow`, `${dev.id}'s allow list (simulation.allow) is the earlier form and no longer permits anything: ${dev.id} has no policy, so its traffic is not evaluated — Convert to rulesets… makes ${item.rows.length} row${item.rows.length === 1 ? '' : 's'} of it, and Propose rows from relations… the rows for its relations (its ACL / firewall policy card)`);
      // (kept for the Convert action: its rows only, never evaluated without a written policy)
      cmItems.push(item);
    }
    const natLegacy = legacyNatRules(dev);
    const natItems: MigrationItem[] = [];
    if (natLegacy) {
      const at = sub(sub(get(e.devNode, 'services'), 'nat'), 'rules') || e.devNode;
      if (e.nat.length) c.error(at, `devices.${dev.id}.services.nat.rules`, `${dev.id} has NAT rules in the earlier form (services.nat.rules) and nat_rules: two rule bases — rewrite the earlier rules as rows or delete them`);
      else {
        natItems.push(...migrateNatRules(natLegacy, mctx, ids));
        c.warn(at, `devices.${dev.id}.services.nat.rules`, `${dev.id}'s NAT rules are written in the earlier form (services.nat.rules): Convert to rulesets… in its ACL / firewall policy card (${countText(natItems)})`);
      }
    }
    if (cmItems.length || natItems.length) dev.legacy = { cm: cmItems, nat: natItems };
    // the rows: each cell, each reference
    const rctx = rulesetCtx(model, dev);
    const report = (x: RowNodes, kind: RulesetKind): string[] => {
      const gaps: string[] = [];
      for (const p of rowProblems(kind, x.row).concat(refProblems(kind, x.row, rctx))) {
        const node = (p.column !== 'id' && get(x.map, p.column)) || x.map;
        const at = get(x.map, p.column) ? {} : { key: p.column };
        if (p.severity === 'error') {
          c.error(node as YNode, `${x.path}.${p.column}`, p.message, at);
          gaps.push(`${p.column} is invalid`);
        } else c.warn(node as YNode, `${x.path}.${p.column}`, p.message, at);
      }
      return gaps;
    };
    const compiled = e.cm.map((x) => compileRule(x.row, x.map.line, report(x, 'communication_matrix')));
    for (const x of e.nat) report(x, 'nat_rules');
    if (pol) {
      if (e.cm.length) pol.rules = compiled;
      else if (e.legacyRules) {
        // the earlier rules: their rows, in the group every converted row belongs to; a review item is not evaluated
        if (!pol.filterGroups.some((g) => g.name === LEGACY_GROUP)) pol.filterGroups.push({ name: LEGACY_GROUP_DEF.name, bind: LEGACY_GROUP_DEF.bind.slice() });
        pol.rules = [];
        cmItems.forEach((it, k) => {
          if (it.from === 'simulation.allow') return;
          for (const row of it.rows) pol.rules.push(compileRule(row, it.line, it.status === 'review' ? [`a converted rule to review: ${it.why}`] : [], k + 1));
        });
        if (pol.enabled === undefined) pol.enabled = true;
      }
    } else if (e.cm.length && e.cmNode) c.warn(e.cmNode, `devices.${dev.id}.communication_matrix`, `${dev.id} has a communication matrix but no policy: block — enabled, default_action: until one is written its traffic is not evaluated`);
    if (e.nat.length && e.natNode) {
      const nat = dev.appServices ? dev.appServices.get('nat') : undefined;
      if (!nat) c.warn(e.natNode, `devices.${dev.id}.nat_rules`, `${dev.id} has NAT rules but no NAT service (services.nat: enabled, inside, outside): they are not simulated`);
      else if (nat.values.enabled === undefined) c.warn(e.natNode, `devices.${dev.id}.nat_rules`, `${dev.id}'s NAT service doesn't say whether it is enabled: write enabled: true or false in services.nat (until then its rules are not simulated)`);
    }
    // a firewall's multicast passthrough: with an enabled policy its rows decide routed multicast
    if (pol && pol.enabled && capabilities(dev).firewallPolicy) {
      const mc = dev.simulation ? dev.simulation.get('mc-passthrough') : undefined;
      const onIf = deviceInterfaces(dev).some((i) => i.simulation && i.simulation.get('mc-passthrough') !== undefined);
      if ((mc !== undefined || onIf) && e.node) c.warn(e.node, e.path, `${dev.id} has an enabled policy: its rows decide the multicast it routes, and multicast_passthrough is not used`);
    }
  }
}
