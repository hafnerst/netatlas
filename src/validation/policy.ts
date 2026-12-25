/**
 * A device's ACL / firewall feature (`policy:`, model/net-policy.ts) and its
 * two rulesets (`communication_matrix`, `nat_rules`, model/ruleset.ts): their
 * syntax as the device is read (readNetPolicy), their references once the
 * model is built (checkNetPolicies). Every cell is checked by the contract
 * module's rowProblems / refProblems — the same checks as the editors, the
 * spreadsheet import and the device export.
 *
 * The rule forms of 0.1.12 (`policy.default`, `policy.rules`, a firewall's
 * `simulation.allow`, the NAT service's `rules`) are removed keys (FORMER,
 * yaml/schema.ts): refused with what to write instead. Only a device that
 * forwards IP (a router, a Layer 3 switch, a firewall) has rules; a
 * Security gateway's Domain separation is its own.
 */
import { capabilities, deviceRoutingRole } from '../model/capabilities';
import { FilterGroup, GROUP_KINDS, GroupKind, LOCAL_KINDS, NetPolicy, compileRule } from '../model/net-policy';
import { textProblems } from '../model/settings-catalog';
import { RulesetKind, RulesetRow, cellText, parseRowId, refProblems, rowKeys, rowProblems } from '../model/ruleset';
import { hostRefOf, ipsecPlaces, rulesetCtx } from '../model/ruleset-ctx';
import { Device, Model, deviceInterfaces, ifaceKey } from '../model/types';

export { hostRefOf, rulesetCtx };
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
  if (deviceRoutingRole(dev) !== 'router' && !caps.firewallPolicy && !caps.switchFeatures) return `"${dev.id}" forwards no IP: rules apply on a router, a switch or a firewall`;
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
    if (why || !capabilities(dev).l3Forward) c.error(natn as YNode, dpath + '.nat_rules', `${why || (capabilities(dev).switchFeatures ? `"${dev.id}" is a Layer 2 switch: it translates nothing (NAT rules need a device that routes — make it a Layer 3 switch, or put the rules on the router)` : `"${dev.id}" routes nothing: NAT rules apply on a device that routes`)}; delete "nat_rules"`);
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
  r.keys(pm, SCHEMA.netPolicy, path, '', {}, 'policy');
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
    const kind = r.field(gm, 'kind', gp, 20);
    if (kind !== undefined) {
      const k = kind.trim().toLowerCase();
      if ((GROUP_KINDS as readonly string[]).indexOf(k) < 0) c.error(get(gm, 'kind') as YNode, gp + '.kind', `"${kind}" is no filter-group kind: ${GROUP_KINDS.join(', ')}`);
      else g.kind = k as GroupKind;
    }
    const gda = r.field(gm, 'default_action', gp, 8);
    if (gda !== undefined) {
      const v = gda.trim().toLowerCase();
      if (v !== 'allow' && v !== 'deny') c.error(get(gm, 'default_action') as YNode, gp + '.default_action', `"${gda}" is no default action: allow or deny`);
      else if (!g.kind || LOCAL_KINDS.indexOf(g.kind) < 0) c.error(get(gm, 'default_action') as YNode, gp + '.default_action', `only an input, output or control-plane group has its own default action: ${g.kind ? 'a ' + g.kind : 'this'} group's traffic is decided by the policy's default_action`);
      else g.defaultAction = v;
    } else if (g.kind && LOCAL_KINDS.indexOf(g.kind) >= 0) c.error(gm, gp + '.default_action', `a ${g.kind} group needs its own default action: allow or deny (traffic ${g.kind === 'output' ? 'the device sends' : 'to the device'} that no row decides) — never assumed`, { key: 'default_action' });
    r.list(get(gm, 'bind'), gp + '.bind').forEach((bn, j) => {
      const bp = `${gp}.bind[${j}]`;
      const bm = r.map(bn, bp);
      if (!bm) return;
      r.keys(bm, SCHEMA.filterBind, bp);
      const at = r.field(bm, 'at', bp, 64);
      const dir = r.field(bm, 'dir', bp, 8);
      const where = g.kind === 'vlan' ? 'a VLAN or range, or ANY' : 'an interface, a zone or ANY';
      if (!at || !at.trim()) {
        c.error(get(bm, 'at') || bm, bp + '.at', `a binding needs where it applies: ${where}`, get(bm, 'at') ? {} : { key: 'at' });
        return;
      }
      const bad = textProblems(at.trim(), 64).find((x) => x.severity === 'error');
      if (bad) {
        c.error(get(bm, 'at') as YNode, bp + '.at', `the binding ${bad.message}`);
        return;
      }
      const local = !!g.kind && LOCAL_KINDS.indexOf(g.kind) >= 0;
      const d = dir === undefined ? '' : dir.trim().toLowerCase();
      if (d && d !== 'in' && d !== 'out' && d !== 'both') {
        c.error(get(bm, 'dir') as YNode, bp + '.dir', `"${dir}" is no direction: in (traffic entering there), out (leaving there) or both`);
        return;
      }
      // (an input / control-plane binding is where it arrives, an output one where it leaves: the direction is implied)
      if (!d && !local) c.warn(bm, bp + '.dir', 'a binding needs its direction: in (traffic entering there), out (leaving there) or both — until then it matches nothing', { key: 'dir' });
      if (!d && !local) return;
      const fixed: 'in' | 'out' | 'both' = d ? (d as 'in' | 'out' | 'both') : g.kind === 'output' ? 'out' : 'in';
      if (local && ((g.kind === 'output' && fixed === 'in') || (g.kind !== 'output' && fixed === 'out'))) c.warn(get(bm, 'dir') as YNode, bp + '.dir', `a ${g.kind} group filters traffic ${g.kind === 'output' ? 'leaving' : 'arriving'} at its binding: dir ${fixed} matches nothing`);
      g.bind.push({ at: at.trim().toUpperCase() === 'ANY' ? 'ANY' : at.trim(), dir: fixed });
    });
    if (g.kind === 'global' && g.bind.length) c.warn(get(gm, 'bind') as YNode, gp + '.bind', `a global group filters everything the switch bridges: its bindings are not used`);
    const unbound = !g.kind || g.kind === 'vlan' || g.kind === 'port';
    if (!g.bind.length && unbound && isNull(get(gm, 'bind'))) c.warn(gm, gp, `filter group "${g.name}" is bound nowhere: its rows apply nowhere (add a binding: ${g.kind === 'vlan' ? 'a VLAN' : 'an interface, a zone or ANY'}, in, out or both)`, { key: 'bind' });
    out.filterGroups.push(g);
  });
  return out;
}

/**
 * The rulesets once the model is built: each row's cells and references (the contract's checks), ids unique in the
 * model, and the policy's rows compiled for the engine.
 */
export function checkNetPolicies(c: Ctx, model: Model, nodes: PolicyNodes[]): void {
  // every id of the model: unique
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
        else if (ipsecPlaces(dev).indexOf(z.name) >= 0) c.error(e.node as YMap, `${e.path}.zones[${k}].name`, `zone "${z.name}" is how a row's ingress names an IPsec peer of "${dev.id}": it would be ambiguous — give the zone another name`);
      });
      // a group's kind must fit the device (a binding naming nothing of it is a check's finding, never an error)
      const caps = capabilities(dev);
      pol.filterGroups.forEach((g, k) => {
        if (!g.kind) return;
        const sw = caps.switchFeatures;
        const routes = caps.l3Forward || caps.firewallPolicy;
        const fits = g.kind === 'input' || g.kind === 'control-plane' ? true : g.kind === 'global' || g.kind === 'vlan' || g.kind === 'port' ? sw : routes;
        if (!fits) c.error(e.node as YMap, `${e.path}.filter_groups[${k}].kind`, `a ${g.kind} group needs ${g.kind === 'global' || g.kind === 'vlan' || g.kind === 'port' ? 'a switch (it filters what a switch bridges)' : 'a device that routes (a router, a firewall or a Layer 3 switch)'}: ${dev.id} is no such device`);
      });
      // (a policy that is off filters nothing: it needs no default action until it is turned on)
      if (pol.enabled !== false && pol.defaultAction === undefined && !get(e.node, 'default_action')) c.error(e.node, e.path, 'a policy needs its default action: default_action: allow (a denylist) or deny (an allowlist) — never assumed', { key: 'default_action' });
      if (pol.enabled === undefined) c.warn(e.node, e.path, `${dev.id}'s policy doesn't say whether it is enabled: write enabled: true or false (until then its traffic is not evaluated)`, { key: 'enabled' });
    }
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
    } else if (e.cm.length && e.cmNode) c.warn(e.cmNode, `devices.${dev.id}.communication_matrix`, `${dev.id} has a communication matrix but no policy: block — enabled, default_action: until one is written its traffic is not evaluated`);
    if (e.nat.length && e.natNode) {
      const nat = dev.appServices ? dev.appServices.get('nat') : undefined;
      if (!nat) c.warn(e.natNode, `devices.${dev.id}.nat_rules`, `${dev.id} has NAT rules but no NAT service (services.nat: enabled): they are not simulated`);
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
