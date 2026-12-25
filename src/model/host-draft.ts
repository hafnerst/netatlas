/**
 * The host list's draft beside a ruleset editor's rows (model/grid-draft.ts): adding, editing, deleting and renaming
 * hosts, and choosing a name for a shared address, are draft steps like any edit of a row. One Undo takes a step back
 * from the rows, the host list and the other devices' rules together, and Apply hands all of it to ONE ModelDoc
 * operation (`ModelDoc.applyRuleset`). DOM-free, and it never touches the YAML.
 *
 *  - The rows' Draft keeps the history. A step that changes hosts is also a step of the rows (with the same rows when
 *    none changes) and carries a tag; the host state moves back and forth with that tag.
 *  - `others` are all other rulesets of the model (other devices', and this device's second one) as written in the YAML.
 *    Only host cells and the addresses beside them change there: renames, and addresses that follow a host.
 *  - The hosts the rules name are added at Apply when their address is clear (`fromRules`). They are no edit of the
 *    person: they don't count in `editCount`, and a name deleted in this draft is not added back.
 */
import { asRulesetRow } from './grid-columns';
import { Draft, GridRow, cellOf } from './grid-draft';
import {
  HOST_LIMITS,
  HostCellChange,
  HostChoice,
  HostIndex,
  HostListRow,
  HostRowList,
  RuleHost,
  SharedAddress,
  hostChoices,
  hostEditChanges,
  hostIndex,
  hostListRows,
  hostProblems,
  hostUses,
  hostsFromRules,
  listWithChoice,
  newHostListProblem,
  useNameChanges,
} from './host-list';
import { RulesetRow, asciiLower, cellText } from './ruleset';

/** Another ruleset of the model: whose it is, and where it is written. */
export interface OtherRuleset extends HostRowList {
  device: string;
  path: ReadonlyArray<string | number>;
}

/** An entry of the draft's list; `origin` is its position in the model's list (none: new in this draft). */
export interface DraftHost extends RuleHost {
  origin?: number;
}

/** What the model says about its objects (devices, interfaces, networks). */
export interface HostModelInfo {
  isReference(label: string): boolean;
  refAddresses(label: string): readonly string[];
  objects(): ReadonlyArray<{ name: string; addresses: readonly string[] }>;
}

interface HostDraftState {
  hosts: readonly DraftHost[];
  others: readonly OtherRuleset[];
  /** names deleted in this draft (lower case): Apply does not add them back from the rules */
  deleted: ReadonlySet<string>;
}

/** The rules of another ruleset that the draft changes. */
export interface OtherChange {
  device: string;
  kind: HostRowList['kind'];
  path: ReadonlyArray<string | number>;
  rows: Array<{ index: number; id: string; cells: Array<{ col: string; before: string; after: string }> }>;
}

export interface HostDiff {
  added: DraftHost[];
  removed: RuleHost[];
  changed: Array<{ before: RuleHost; after: DraftHost }>;
  /** the hosts Apply adds because the rules name them ("+N hosts from the rules") */
  fromRules: RuleHost[];
  others: OtherChange[];
}

const sameHost = (a: RuleHost, b: RuleHost): boolean => a.name === b.name && a.ip === b.ip && (a.description || '') === (b.description || '') && (a.aliases || []).join('\n') === (b.aliases || []).join('\n');

export class HostDraft {
  readonly base: readonly RuleHost[];
  private readonly baseOthers: readonly OtherRuleset[];
  private state: HostDraftState;
  private past: Array<{ state: HostDraftState; tag: object }> = [];
  private future: Array<{ state: HostDraftState; tag: object }> = [];
  private cache: { rows: readonly GridRow[]; state: HostDraftState; ix: HostIndex } | null = null;
  private choiceCache: { ix: HostIndex; list: HostChoice[] } | null = null;
  private asRow = new WeakMap<GridRow, RulesetRow>();

  /** `rules` gets its host marks from this draft from now on (its context's own host check is left out). */
  constructor(
    readonly rules: Draft,
    hosts: readonly RuleHost[],
    others: readonly OtherRuleset[],
    private readonly info: HostModelInfo,
  ) {
    this.base = hosts;
    this.baseOthers = others;
    this.state = { hosts: hosts.map((h, origin) => ({ ...h, origin })), others, deleted: new Set() };
    rules.useHostMarks({ index: () => this.index, problems: (r) => hostProblems(rules.spec.kind, this.rowOf(r), this.index, true) });
  }

  // ------------------------------------------------------------- reading

  get hosts(): readonly DraftHost[] {
    return this.state.hosts;
  }

  private rowOf(r: GridRow): RulesetRow {
    return this.asRow.get(r) || this.asRow.set(r, asRulesetRow(r.id, r.cells)).get(r)!;
  }

  /** This draft's rows, then every other ruleset's as the draft leaves it. */
  private lists(): HostRowList[] {
    return [{ kind: this.rules.spec.kind, rows: this.rules.rows.map((r) => this.rowOf(r)) } as HostRowList].concat(this.state.others);
  }

  /** The host index of the draft (hosts, rows and the other rulesets as they are now); built again only after a change. */
  get index(): HostIndex {
    const c = this.cache;
    if (c && c.rows === this.rules.rows && c.state === this.state) return c.ix;
    const ix = hostIndex(this.state.hosts, this.lists(), (t) => this.info.isReference(t), (t) => this.info.refAddresses(t));
    this.cache = { rows: this.rules.rows, state: this.state, ix };
    return ix;
  }

  /** The Hosts panel's rows, each with whether this draft adds it to the list (the New filter; also hosts from the rules). */
  rows(): Array<HostListRow & { isNew: boolean }> {
    const fromRules = new Set(this.fromRules().map((h) => h.name));
    return hostListRows(this.index).map((r) => ({ ...r, isNew: r.host ? (r.host as DraftHost).origin === undefined : r.source === 'rules' && fromRules.has(r.name) }));
  }

  /** What the host and address cells offer while typing (give it to `suggestHosts`). */
  choices(): HostChoice[] {
    const ix = this.index;
    if (!this.choiceCache || this.choiceCache.ix !== ix) this.choiceCache = { ix, list: hostChoices(ix, this.info.objects()) };
    return this.choiceCache.list;
  }

  /** The hosts Apply adds from the rules. */
  fromRules(): RuleHost[] {
    const room = HOST_LIMITS.hosts - this.state.hosts.length;
    return hostsFromRules(this.index).filter((h) => !this.state.deleted.has(asciiLower(h.name))).slice(0, Math.max(0, room));
  }

  /** The rules (rows, over every device) that name a host, and those that are not in this editor's rows, per device. */
  uses(name: string): { rules: number; elsewhere: Array<{ device: string; rules: number }> } {
    const h = this.state.hosts.find((x) => x.name === name);
    const u = hostUses(name, this.lists(), (h && h.aliases) || []);
    return { rules: u.rules, elsewhere: this.perDevice(u.cells) };
  }

  private perDevice(cells: ReadonlyArray<{ list: number; row: number }>): Array<{ device: string; rules: number }> {
    const by = new Map<string, Set<string>>();
    for (const c of cells) {
      if (!c.list) continue;
      const d = this.state.others[c.list - 1].device;
      (by.get(d) || by.set(d, new Set()).get(d)!).add(`${c.list}:${c.row}`);
    }
    return Array.from(by, ([device, rows]) => ({ device, rules: rows.size }));
  }

  // ------------------------------------------------------------- steps

  private commit(state: HostDraftState, changes: readonly HostCellChange[] = []): void {
    const tag = {};
    const mine = changes.filter((c) => c.list === 0);
    let rows = this.rules.rows;
    if (mine.length) {
      rows = rows.slice();
      for (const c of mine) rows[c.row] = { id: rows[c.row].id, cells: { ...rows[c.row].cells, [c.column]: c.after } };
    }
    const touched = new Map<number, RulesetRow[]>();
    for (const c of changes) {
      if (!c.list) continue;
      const list = touched.get(c.list - 1) || touched.set(c.list - 1, state.others[c.list - 1].rows.slice()).get(c.list - 1)!;
      list[c.row] = { ...list[c.row], [c.column]: c.after };
    }
    const others = touched.size ? state.others.map((o, k) => (touched.has(k) ? { ...o, rows: touched.get(k)! } : o)) : state.others;
    this.past.push({ state: this.state, tag });
    if (this.past.length > 200) this.past.shift();
    this.future = [];
    this.state = { ...state, others };
    this.rules.replaceAll(rows, tag);
  }

  /** The rules start again from the model's rows (Draft.rebase): no step of before can be taken back. */
  rebase(rows: readonly GridRow[]): void {
    this.rules.rebase(rows);
    this.past = [];
    this.future = [];
  }

  /** Take the last step back, whatever it changed. The editor's Undo calls this instead of the rows' own. */
  undo(): boolean {
    const tag = this.rules.undoTag;
    if (!this.rules.undo()) return false;
    const p = this.past[this.past.length - 1];
    if (tag && p && p.tag === tag) {
      this.past.pop();
      this.future.push({ state: this.state, tag });
      this.state = p.state;
    }
    return true;
  }

  redo(): boolean {
    const tag = this.rules.redoTag;
    if (!this.rules.redo()) return false;
    const f = this.future[this.future.length - 1];
    if (tag && f && f.tag === tag) {
      this.future.pop();
      this.past.push({ state: this.state, tag });
      this.state = f.state;
    }
    return true;
  }

  /** Why the list as `next` can't be, compared with now (a problem the list already had doesn't count); null when it can. */
  private refuse(next: readonly RuleHost[]): string | null {
    return newHostListProblem(this.state.hosts, next);
  }

  /** Add hosts at the end of the list as one step, all or none. Returns why not, or null when done. */
  addHosts(add: readonly RuleHost[]): string | null {
    if (!add.length) return 'no host to add';
    const next = (this.state.hosts as readonly DraftHost[]).concat(add.map((h) => ({ ...h, ip: h.ip.trim() })));
    const why = this.refuse(next);
    if (why) return why;
    const deleted = new Set(this.state.deleted);
    for (const h of add) deleted.delete(asciiLower(h.name));
    this.commit({ ...this.state, hosts: next, deleted });
    return null;
  }

  /** The cells `setHost` with `updateRules` changes, with the rules of other devices ("also 6 rules on edge2"). */
  previewHost(name: string, next: RuleHost): { changes: HostCellChange[]; rules: number; elsewhere: Array<{ device: string; rules: number }> } {
    const changes = hostEditChanges(this.entry(name) || { name, ip: '' }, next, this.lists());
    return { changes, rules: new Set(changes.map((c) => `${c.list}:${c.row}`)).size, elsewhere: this.perDevice(changes) };
  }

  private entry(name: string): DraftHost | undefined {
    return this.state.hosts.find((h) => h.name === name);
  }

  /**
   * Change a host (name, address, aliases, description) as one step; a name only the rules use becomes an entry (its
   * inline address field). With `updateRules` the rules of every device follow. Returns why not, or null when done.
   */
  setHost(name: string, next: RuleHost, updateRules: boolean): string | null {
    const cur = this.entry(name);
    const f = asciiLower(next.name);
    const aliases = (next.aliases || []).filter((a) => asciiLower(a) !== f);
    const entry: DraftHost = { name: next.name, ip: next.ip.trim(), ...(aliases.length ? { aliases } : {}), ...(next.description ? { description: next.description } : {}), ...(cur && cur.origin !== undefined ? { origin: cur.origin } : {}) };
    const hosts = cur ? this.state.hosts.map((h) => (h === cur ? entry : h)) : this.state.hosts.concat([entry]);
    const why = this.refuse(hosts);
    if (why) return why;
    const changes = updateRules ? this.previewHost(name, entry).changes : [];
    if (cur && sameHost(cur, entry) && !changes.length) return null;
    const deleted = new Set(this.state.deleted);
    deleted.delete(f);
    this.commit({ ...this.state, hosts, deleted }, changes);
    return null;
  }

  /** Delete hosts from the list as one step; no rule changes. The number deleted. */
  removeHosts(names: readonly string[]): number {
    const gone = new Set(names);
    const hosts = this.state.hosts.filter((h) => !gone.has(h.name));
    const n = this.state.hosts.length - hosts.length;
    if (!n) return 0;
    const deleted = new Set(this.state.deleted);
    for (const h of names) deleted.add(asciiLower(h));
    this.commit({ ...this.state, hosts, deleted });
    return n;
  }

  /** What "Use X everywhere" would change: rules in all, and those of other devices. */
  previewUse(group: SharedAddress, keep: string): { changes: HostCellChange[]; rules: number; elsewhere: Array<{ device: string; rules: number }> } {
    const changes = useNameChanges(this.index, group, keep, this.lists());
    return { changes, rules: new Set(changes.map((c) => `${c.list}:${c.row}`)).size, elsewhere: this.perDevice(changes) };
  }

  /** "Use X everywhere": the group's other names become `keep` in every device's rules, their list entries go. One step. */
  useName(group: SharedAddress, keep: string): string | null {
    return this.choose(group, keep, false);
  }

  /** "Keep both names": the group's other names become aliases of `main`'s entry; no rule changes. One step. */
  keepNames(group: SharedAddress, main: string): string | null {
    return this.choose(group, main, true);
  }

  private choose(group: SharedAddress, keep: string, aliases: boolean): string | null {
    const now = this.index.usage().shared.find((g) => g.key === group.key);
    if (!now || !now.names.some((n) => n.name === keep)) return 'this address no longer has these names';
    const hosts: readonly DraftHost[] = listWithChoice(this.state.hosts, now, keep, aliases);
    const why = this.refuse(hosts);
    if (why) return why;
    this.commit({ ...this.state, hosts }, aliases ? [] : this.previewUse(now, keep).changes);
    return null;
  }

  // ------------------------------------------------------------- what Apply writes

  /** The other rulesets' rules this draft changes, cell by cell. */
  private otherChanges(): OtherChange[] {
    const out: OtherChange[] = [];
    this.state.others.forEach((o, k) => {
      const base = this.baseOthers[k];
      if (o === base) return;
      const rows: OtherChange['rows'] = [];
      o.rows.forEach((r, index) => {
        const b = base.rows[index];
        if (r === b) return;
        const cells = Object.keys(r).filter((col) => r[col] !== b[col]).map((col) => ({ col, before: cellText(b[col]), after: cellText(r[col]) }));
        if (cells.length) rows.push({ index, id: cellText(r.id), cells });
      });
      if (rows.length) out.push({ device: o.device, kind: o.kind, path: o.path, rows });
    });
    return out;
  }

  /** The Host list part of Review changes. */
  diff(): HostDiff {
    const kept = new Map<number, DraftHost>();
    const added: DraftHost[] = [];
    for (const h of this.state.hosts) {
      if (h.origin === undefined) added.push(h);
      else kept.set(h.origin, h);
    }
    const changed: HostDiff['changed'] = [];
    kept.forEach((after, origin) => {
      if (!sameHost(this.base[origin], after)) changed.push({ before: this.base[origin], after });
    });
    return { added, removed: this.base.filter((_, k) => !kept.has(k)), changed, fromRules: this.fromRules(), others: this.otherChanges() };
  }

  /** The edits of the host list and of other devices' rules, without the hosts Apply adds from the rules. */
  get hostEditCount(): number {
    const d = this.diff();
    return d.added.length + d.removed.length + d.changed.length + d.others.reduce((n, o) => n + o.rows.length, 0);
  }
  /** Every edit of the draft: the rows', and the hosts' (for "Apply 5 edits"). */
  get editCount(): number {
    return this.rules.editCount + this.hostEditCount;
  }

  /** What `ModelDoc.applyRuleset` writes beside the rows. */
  result(): { hosts: DraftHost[]; others: OtherChange[] } {
    return { hosts: this.state.hosts.concat(this.fromRules()), others: this.otherChanges() };
  }

  /** Fill a suggestion's cells (`suggestHosts`) into a row as one step. */
  fill(id: string, cells: ReadonlyArray<{ col: string; value: string }>): number {
    const r = this.rules.rows.find((x) => x.id === id);
    if (!r || cells.every((c) => cellOf(r, c.col) === c.value)) return 0;
    return this.rules.applyUpdates(cells.map((c) => ({ id, ...c })), []);
  }
}
