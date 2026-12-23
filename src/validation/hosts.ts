/**
 * The model's host list `hosts:` (model/host-list.ts): `{name, ip, aliases?, description?}` entries, names
 * and aliases unique ignoring case, `ip` one IPv4 or IPv6 address or prefix. The rows' marks against it (listed, another address, another case) are
 * the contract's reference checks (model/ruleset-ctx.ts rulesetCtx → refProblems), reported with the rows; two names
 * for one address are the consistency check `host-address-shared` (analysis/checks-rulesets.ts).
 */
import { HOST_LIMITS, RuleHost, hostListProblems } from '../model/host-list';
import { Model } from '../model/types';
import { YMap, YNode } from '../yaml/parse';
import { SCHEMA } from '../yaml/schema';
import { Ctx, Reader, get } from './reader';

/**
 * Read `hosts:` into the model. A name that is also a model id (a device, an interface, a network) is allowed: a
 * rule's cell with it names the model object (kept as a link), and the list's marks leave it alone.
 */
export function readHosts(r: Reader, c: Ctx, top: YMap, model: Model): void {
  const out: RuleHost[] = [];
  const nodes: Array<{ m: YMap; path: string }> = [];
  const items = r.list(get(top, 'hosts'), 'hosts');
  items.forEach((n, i) => {
    const path = `hosts[${i}]`;
    const m = r.map(n, path);
    if (!m) return;
    r.keys(m, SCHEMA.ruleHost, path);
    const name = r.reqStr(m, 'name', path, HOST_LIMITS.name + 1);
    const ip = r.reqStr(m, 'ip', path, 64);
    const description = r.field(m, 'description', path, HOST_LIMITS.description + 1);
    const aliases: string[] = [];
    // (as written: a bad alias is reported by hostListProblems with its own place)
    r.list(get(m, 'aliases'), path + '.aliases', true).slice(0, HOST_LIMITS.aliases + 1).forEach((a, k) => aliases.push(r.str(a, `${path}.aliases[${k}]`, HOST_LIMITS.name + 1) || ''));
    if (name === undefined || ip === undefined) return;
    out.push({ name, ip: ip.trim(), ...(aliases.length ? { aliases } : {}), ...(description !== undefined ? { description } : {}) });
    nodes.push({ m, path });
  });
  const bad = new Set<number>();
  const badAliases = new Map<number, Set<number>>();
  for (const p of hostListProblems(out)) {
    const at = nodes[Math.min(p.index, nodes.length - 1)];
    if (!at) continue;
    const field = get(at.m, p.field);
    if (p.field === 'aliases' && p.alias !== undefined) {
      (badAliases.get(p.index) || badAliases.set(p.index, new Set()).get(p.index)!).add(p.alias);
      // (a value that is no text has its own error)
      if (out[p.index].aliases![p.alias] === '' && field && field.kind === 'seq' && field.items[p.alias].kind !== 'scalar') continue;
      c.error((field && field.kind === 'seq' ? field.items[p.alias] : field || at.m) as YNode, `${at.path}.aliases[${p.alias}]`, p.message);
      continue;
    }
    c.error((field || at.m) as YNode, `${at.path}.${p.field}`, p.message);
    if (p.field === 'name' || p.field === 'ip') bad.add(p.index);
  }
  for (const [i, gone] of badAliases) {
    const left = (out[i].aliases as string[]).filter((_, k) => !gone.has(k));
    if (left.length) out[i].aliases = left;
    else delete out[i].aliases;
  }
  model.hosts = out.filter((_, i) => !bad.has(i)).slice(0, HOST_LIMITS.hosts);
}
