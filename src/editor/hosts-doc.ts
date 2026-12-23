/**
 * The edits of the model's host list (`hosts:`, model/host-list.ts; DECISIONS-RS-UX D2, D3), each one undo step
 * through ModelDoc.change: add a host, change one (name, address, description) with or without the rules that use it
 * ("14 rules use WEB01. Update them too?"), delete one. The UI calls these through ModelDoc's methods and never
 * builds YAML. The rules are read and written in the YAML itself (every device's communication_matrix and nat_rules),
 * so a list item that is no mapping keeps its place.
 */
import type { ModelDoc } from './document';
import type { DraftHost, OtherChange, OtherRuleset } from '../model/host-draft';
import { HostCellChange, HostRowList, RuleHost, hostEditChanges, hostListProblems, hostUses, newHostListProblem } from '../model/host-list';
import { RULESET_KINDS, RulesetKind, RulesetRow, asciiLower, cellText } from '../model/ruleset';
import { YMap, YNode, mapNode, seqNode, strNode } from '../yaml/parse';
import { SCHEMA } from '../yaml/schema';
import { keepTrivia, setKey } from './tree';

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
    const a = n.entries.get('aliases')?.value;
    const aliases = a && a.kind === 'seq' ? a.items.map(text).filter((x) => x) : a && text(a) ? [text(a)] : [];
    out.push({ name, ip: text(n.entries.get('ip')?.value), ...(aliases.length ? { aliases } : {}), ...(d ? { description: d } : {}) });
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
  if (h.aliases && h.aliases.length) e.push(['aliases', seqNode(h.aliases.map((a) => strNode(a)), true)]);
  if (h.description) e.push(['description', strNode(h.description)]);
  return mapNode(e, true);
}

/** Why `next` in place of entry `at` (or added, at -1) would not be valid (its own fields, or a name taken); null when it is. */
export function hostEditProblem(doc: ModelDoc, at: number, next: RuleHost): string | null {
  const list = hostsOf(doc);
  const own = hostListProblems([next]);
  if (own.length) return own[0].message;
  const f = asciiLower(next.name);
  const rest = list.filter((_, i) => i !== at);
  const clash = hostListProblems(rest.concat([next])).find((p) => p.field === 'aliases' && (p.index === rest.length || (p.alias !== undefined && asciiLower(rest[p.index].aliases![p.alias]) === f)));
  if (clash) return clash.message;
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

/** Every ruleset of the model except the one at `except`, as a host draft takes them (model/host-draft.ts). */
export function otherRulesets(doc: ModelDoc, except: Path): OtherRuleset[] {
  const skip = except.join('.');
  return yamlRowLists(doc)
    .filter((l) => l.path.join('.') !== skip)
    .map((l) => ({ kind: l.kind, rows: l.rows, path: l.path, device: text(doc.get(l.path.slice(0, 2).concat('id'))) }));
}

/** Bring an entry's YAML in line with `h`: only the keys that differ change, so comments and unknown keys stay. */
function updateHost(m: YMap, h: RuleHost): void {
  const want = hostNode(h) as YMap;
  for (const key of SCHEMA.ruleHost) {
    const next = want.entries.get(key);
    const cur = m.entries.get(key);
    if (!next) m.entries.delete(key);
    else if (!cur || cur.value.kind !== next.value.kind || JSON.stringify(plain(cur.value)) !== JSON.stringify(plain(next.value))) setKey(m, key, next.value, SCHEMA.ruleHost);
  }
}
const plain = (n: YNode): unknown => (n.kind === 'seq' ? n.items.map(plain) : text(n));

/** Write the host list a draft ends with; `origin` ties an entry to the one it was in `hostsOf`. Call inside change(). */
function writeHosts(doc: ModelDoc, hosts: readonly DraftHost[]): void {
  const cur = doc.get(['hosts']);
  const items: YNode[] = [];
  const by = new Map(hosts.filter((h) => h.origin !== undefined).map((h) => [h.origin as number, h]));
  let k = -1;
  let above: string[] | undefined;
  for (const n of cur && cur.kind === 'seq' ? cur.items : []) {
    if (n.kind === 'map' && text(n.entries.get('name')?.value)) {
      const h = by.get(++k);
      if (!h) {
        // a section comment above a removed entry stays, above the next one
        above = above || n.before;
        continue;
      }
      updateHost(n, h);
    }
    if (above && !n.before) n.before = above;
    above = undefined;
    items.push(n);
  }
  for (const h of hosts) if (h.origin === undefined) items.push(hostNode(h));
  if (!items.length) {
    if (cur) doc.removeAt(['hosts']);
    return;
  }
  if (cur && cur.kind === 'seq') cur.items = items;
  else {
    const seq = seqNode(items, false);
    if (cur) keepTrivia(cur, seq);
    doc.setAt(['hosts'], seq);
  }
}

/** What a ruleset editor's Apply writes: its rows, the host list, and the cells that follow in other rulesets. */
export interface RulesetEdit {
  path: Path;
  rows: ReadonlyArray<ReadonlyArray<readonly [string, string]>>;
  hosts: readonly DraftHost[];
  others: readonly OtherChange[];
}

/**
 * Write an editor's rows, its host list and the other devices' cells as ONE undo step. Nothing is written, and the reason
 * is returned, when the list would get a problem it did not have, or a cell to change no longer holds what the draft saw.
 */
export function applyRuleset(doc: ModelDoc, e: RulesetEdit, label: string): string | null {
  const now = hostsOf(doc);
  const bad = newHostListProblem(now, e.hosts);
  if (bad) return bad;
  if (e.hosts.some((h) => h.origin !== undefined && !now[h.origin])) return 'the host list changed since the editor opened';
  const cells: Array<{ m: YMap; col: string; after: string; order: string[] }> = [];
  for (const o of e.others) {
    const l = doc.get(o.path as Path);
    for (const r of o.rows) {
      const m = l && l.kind === 'seq' ? l.items[r.index] : undefined;
      for (const c of r.cells) {
        if (!m || m.kind !== 'map' || cellText(text(m.entries.get(c.col)?.value)) !== c.before) return `${r.id || 'a rule'} of ${o.device} changed since the editor opened`;
        cells.push({ m, col: c.col, after: c.after, order: o.kind === 'communication_matrix' ? SCHEMA.cmRow : SCHEMA.natRow });
      }
    }
  }
  // (rows the draft did not change stay as written, with their comments: the edit may be of the host list only)
  const filled = (rows: RulesetEdit['rows']): string => JSON.stringify(rows.map((r) => r.filter(([, v]) => v !== '').sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))));
  const sameRows = filled(doc.rowsAt(e.path)) === filled(e.rows);
  doc.change(
    label,
    () => {
      if (!sameRows) doc.writeRowLists([{ path: e.path, rows: e.rows }]);
      for (const c of cells) setKey(c.m, c.col, strNode(c.after), c.order);
      writeHosts(doc, e.hosts);
    },
    { layout: false },
  );
  return null;
}
