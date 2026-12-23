/**
 * The edits of the model's host list (`hosts:`, model/host-list.ts; DECISIONS-RS-UX D2, D3), each one undo step
 * through ModelDoc.change: add a host, change one (name, address, description) with or without the rules that use it
 * ("14 rules use WEB01. Update them too?"), delete one. The UI calls these through ModelDoc's methods and never
 * builds YAML. The rules are read and written in the YAML itself (every device's communication_matrix and nat_rules),
 * so a list item that is no mapping keeps its place.
 */
import type { ModelDoc } from './document';
import { HostCellChange, HostRowList, RuleHost, hostEditChanges, hostListProblems, hostUses } from '../model/host-list';
import { RULESET_KINDS, RulesetKind, RulesetRow, asciiLower } from '../model/ruleset';
import { YMap, YNode, mapNode, strNode } from '../yaml/parse';
import { SCHEMA } from '../yaml/schema';
import { setKey } from './tree';

type Path = Array<string | number>;

const text = (n: YNode | undefined): string => (n && n.kind === 'scalar' && n.value !== null ? String(n.value) : '');

/** The host list as written (entries without a name are left out). */
export function hostsOf(doc: ModelDoc): RuleHost[] {
  const l = doc.get(['hosts']);
  if (!l || l.kind !== 'seq') return [];
  const out: RuleHost[] = [];
  for (const n of l.items) {
    if (n.kind !== 'map') continue;
    const name = text(n.entries.get('name')?.value);
    if (!name) continue;
    const d = text(n.entries.get('description')?.value);
    out.push(d ? { name, ip: text(n.entries.get('ip')?.value), description: d } : { name, ip: text(n.entries.get('ip')?.value) });
  }
  return out;
}

/** Every device's rulesets as written in the YAML, with where each list is (for writing cells back). */
export function yamlRowLists(doc: ModelDoc): Array<HostRowList & { path: Path; maps: Array<YMap | null> }> {
  const out: Array<HostRowList & { path: Path; maps: Array<YMap | null> }> = [];
  const devs = doc.get(['devices']);
  if (!devs || devs.kind !== 'seq') return out;
  devs.items.forEach((dn, d) => {
    if (dn.kind !== 'map') return;
    for (const kind of RULESET_KINDS) {
      const l = dn.entries.get(kind);
      if (!l || l.value.kind !== 'seq') continue;
      const rows: RulesetRow[] = [];
      const maps: Array<YMap | null> = [];
      for (const it of l.value.items) {
        const row: RulesetRow = {};
        if (it.kind === 'map') it.entries.forEach((e, k) => {
          if (e.value.kind === 'scalar' && e.value.value !== null) row[k] = String(e.value.value);
        });
        rows.push(row);
        maps.push(it.kind === 'map' ? it : null);
      }
      out.push({ kind: kind as RulesetKind, rows, path: ['devices', d, kind], maps });
    }
  });
  return out;
}

/** How many rules use a host (host cells naming it, ignoring case): the number the Update-rules question names. */
export function hostRuleCount(doc: ModelDoc, name: string): number {
  return hostUses(name, yamlRowLists(doc)).rules;
}

/** The cells "Update rules too" would change (a preview); [] when the host is not in the list. */
export function hostEditPreview(doc: ModelDoc, name: string, next: RuleHost): HostCellChange[] {
  const cur = hostsOf(doc).find((h) => h.name === name);
  return cur ? hostEditChanges(cur, next, yamlRowLists(doc)) : [];
}

function hostNode(h: RuleHost): YNode {
  const e: Array<[string, YNode]> = [
    ['name', strNode(h.name)],
    ['ip', strNode(h.ip.trim())],
  ];
  if (h.description) e.push(['description', strNode(h.description)]);
  return mapNode(e, true);
}

/** Why `next` in place of entry `at` (or added, at -1) would not be valid (its own fields, or a name taken); null when it is. */
export function hostEditProblem(doc: ModelDoc, at: number, next: RuleHost): string | null {
  const list = hostsOf(doc);
  const own = hostListProblems([next]);
  if (own.length) return own[0].message;
  const f = asciiLower(next.name);
  const other = list.find((h, i) => i !== at && asciiLower(h.name) === f);
  return other ? (other.name === next.name ? `host "${next.name}" is in the list already` : `the list has "${other.name}": names are unique ignoring case`) : null;
}

/** Add a host at the end of the list (one undo step). Refused (false) when it is invalid or its name is taken. */
export function addHost(doc: ModelDoc, h: RuleHost): boolean {
  if (hostEditProblem(doc, -1, h)) return false;
  doc.change(`Add host ${h.name}`, () => doc.ensureSeq(['hosts']).items.push(hostNode(h)), { layout: false });
  return true;
}

/**
 * Add several hosts at the end of the list as ONE undo step (Edit hosts' "Add from the model"). All or nothing: refused (0)
 * when any is invalid, or its name is taken by the list or by another of them (ignoring case). Returns the number added.
 */
export function addHosts(doc: ModelDoc, hs: readonly RuleHost[]): number {
  if (!hs.length) return 0;
  const seen = new Set<string>();
  for (const h of hs) {
    const f = asciiLower(h.name);
    if (hostEditProblem(doc, -1, h) || seen.has(f)) return 0;
    seen.add(f);
  }
  const label = hs.length === 1 ? `Add host ${hs[0].name}` : `Add ${hs.length} hosts`;
  doc.change(label, () => {
    const seq = doc.ensureSeq(['hosts']);
    for (const h of hs) seq.items.push(hostNode(h));
  }, { layout: false });
  return hs.length;
}

/**
 * Change the host named `name` to `next` (its name, address or description), or delete it with null, as ONE undo
 * step. With `updateRules` the rules follow (hostEditChanges: host cells get the new name, address cells that held
 * the old address the new one); without it only the list changes. Deleting changes no rule. Returns the number of
 * rules changed, or null when refused (no such host, or the new entry is invalid or its name taken).
 */
export function setHost(doc: ModelDoc, name: string, next: RuleHost | null, updateRules: boolean): number | null {
  const list = hostsOf(doc);
  const at = list.findIndex((h) => h.name === name);
  if (at < 0) return null;
  if (next && hostEditProblem(doc, at, next)) return null;
  const lists = next && updateRules ? yamlRowLists(doc) : [];
  const changes = next && updateRules ? hostEditChanges(list[at], next, lists) : [];
  const rules = new Set(changes.map((c) => `${c.list}:${c.row}`)).size;
  const label = !next ? `Delete host ${name}` : next.name !== name ? `Rename host ${name} to ${next.name}` : `Edit host ${name}`;
  doc.change(
    label + (rules ? ` and ${rules === 1 ? '1 rule' : `${rules} rules`}` : ''),
    () => {
      const seq = doc.get(['hosts']);
      if (!seq || seq.kind !== 'seq') return;
      // the YAML index of the entry (entries without a name are skipped by hostsOf)
      let k = -1;
      for (let i = 0, seen = -1; i < seq.items.length; i++) {
        const n = seq.items[i];
        if (n.kind === 'map' && text(n.entries.get('name')?.value)) seen++;
        if (seen === at) {
          k = i;
          break;
        }
      }
      if (k < 0) return;
      if (!next) {
        doc.removeAt(['hosts', k]);
        const after = doc.get(['hosts']);
        if (after && after.kind === 'seq' && !after.items.length) doc.removeAt(['hosts']);
      } else seq.items[k] = hostNode(next);
      for (const c of changes) {
        const m = lists[c.list].maps[c.row];
        if (!m) continue;
        const order = lists[c.list].kind === 'communication_matrix' ? SCHEMA.cmRow : SCHEMA.natRow;
        setKey(m, c.column, strNode(c.after), order);
      }
    },
    { layout: false },
  );
  return rules;
}
