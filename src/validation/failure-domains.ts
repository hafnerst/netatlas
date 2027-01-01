/**
 * The `failure_domains:` section of a model: components that fail together, by explicit membership. Its form is checked
 * like the rest of the model (unknown keys, missing or unreadable values are errors). A member must exist: it is the
 * domain's whole meaning.
 */
import { FAILURE_DOMAIN_KINDS, FailureDomain, FailureDomainKind, Model } from '../model/types';
import { YMap, YNode } from '../yaml/parse';
import { SCHEMA } from '../yaml/schema';
import { Ctx, ID_RE, Reader, get } from './reader';

const MAX_DOMAINS = 500;

/** What a member of a failure domain is (device, cable, relation, group), or null when it names nothing. */
export function domainMemberKind(model: Model, id: string): 'device' | 'link' | 'relation' | 'group' | null {
  if (model.index.devices.has(id)) return 'device';
  if (model.index.links.has(id)) return 'link';
  if (model.index.relations.has(id)) return 'relation';
  if (model.index.groups.has(id)) return 'group';
  return null;
}

/** A list of scalars (a single one is accepted as a list of one). */
function scalars(r: Reader, n: YNode | undefined, path: string, max: number): Array<{ value: string; node: YNode }> {
  const out: Array<{ value: string; node: YNode }> = [];
  r.list(n, path, true).forEach((it, k) => {
    const v = r.str(it, `${path}[${k}]`, max);
    if (v !== undefined && v.trim()) out.push({ value: v.trim(), node: it });
  });
  return out;
}

/** Read the failure domains (after the model is built: members are resolved against it). */
export function readFailureDomains(r: Reader, c: Ctx, top: YMap, model: Model): FailureDomain[] {
  const out: FailureDomain[] = [];
  const seen = new Map<string, number>();
  const items = r.list(get(top, 'failure_domains'), 'failure_domains');
  if (items.length > MAX_DOMAINS) c.error(items[MAX_DOMAINS], 'failure_domains', `too many failure domains: ${items.length} (limit ${MAX_DOMAINS})`);
  items.slice(0, MAX_DOMAINS).forEach((n, i) => {
    const path = `failure_domains[${i}]`;
    const m = r.map(n, path);
    if (!m) return;
    r.keys(m, SCHEMA.failureDomain, path);
    const id = r.id(m, path, ID_RE, 'failure domain id');
    if (!id) return;
    const dpath = 'failure_domains.' + id;
    if (seen.has(id)) {
      c.error(get(m, 'id') as YNode, dpath + '.id', `duplicate failure domain id "${id}" (already used on line ${seen.get(id)})`);
      return;
    }
    const clash = domainMemberKind(model, id) || (model.index.networks.has(id) ? 'network' : null);
    if (clash) {
      c.error(get(m, 'id') as YNode, dpath + '.id', `"${id}" is already the id of a ${clash === 'link' ? 'cable' : clash}: a failure condition names both, so a failure domain needs an id of its own`);
      return;
    }
    seen.set(id, m.line);
    const kind = r.field(m, 'kind', dpath, 40);
    if (kind === undefined) {
      c.error(m, dpath + '.kind', `a failure domain needs its kind: ${FAILURE_DOMAIN_KINDS.map((k) => k.id).join(', ')}`, { key: 'kind' });
      return;
    }
    if (!FAILURE_DOMAIN_KINDS.some((k) => k.id === kind)) {
      c.error(get(m, 'kind') as YNode, dpath + '.kind', `"${kind}" is no failure domain kind: use ${FAILURE_DOMAIN_KINDS.map((k) => k.id).join(', ')}`);
      return;
    }
    const mem = scalars(r, get(m, 'members'), dpath + '.members', 200);
    if (!mem.length) {
      c.error(get(m, 'members') || m, dpath + '.members', 'a failure domain needs its members: devices, cables, relations or groups that fail together', get(m, 'members') ? {} : { key: 'members' });
      return;
    }
    const members: string[] = [];
    for (const x of mem) {
      if (!domainMemberKind(model, x.value)) {
        c.error(x.node, dpath + '.members', `"${x.value}" is no device, cable, relation or group of the model`);
        continue;
      }
      if (members.indexOf(x.value) < 0) members.push(x.value);
    }
    const label = r.field(m, 'label', dpath, 200);
    const fd: FailureDomain = { id, label: label || id, kind: kind as FailureDomainKind, members, line: m.line };
    const desc = r.field(m, 'description', dpath, 2000);
    if (desc !== undefined) fd.description = desc;
    out.push(fd);
  });
  return out;
}
